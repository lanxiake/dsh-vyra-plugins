// `lib/live/backup.js` —— 数据库备份页（`/backup`）那一半：打包 → 校验 → 载入。
//
// ## 备份的**是**什么、**不是**什么
//
// 对象是**微信 Live 自己的数据**：`live-cache/<账号>/` 里的索引（`*.json`）与（可选）
// 我们解密落盘的媒体（`media/`）。**它一次都不碰微信自己的库**，所以它不是「微信数据库的
// 恢复源」——这一点页面必须原话写出来（设计文档 §5.11）：一个把它读成「能把微信聊回来」的
// 用户，是这一页唯一真正的失败方式。
//
// ## 格式与版本
//
// 一份归档 = 一个 gzip 包着的 **ustar** 字节流（后缀 `.tar.gz`；含媒体时也还是 `.tar.gz`，
// 因为里面的图片本身已经压过、而且这一层只用 Node 的 `zlib`，不依赖外部命令）。
//
//   manifest.json     第一项。`{ format, schemaVersion, account, createdAt, includesMedia, counts }`
//   <相对路径>        账号目录里的文件，**原样保留相对路径**（`media/<会话>-<哈希>/<文件>`）
//
// `format` 是 `'wechat-live-backup'`：认不出这个串的一律不是我们的备份。`schemaVersion` 只有
// 一个方向的要求——**比本插件新的，一律拒**（不拿旧代码去解释新格式）；旧的可以先不做迁移，
// 但同样要**说出来**（`backup_version`），而不是猜着读。
//
// ## 四种真实坏法，各自怎么挡
//
// 1. **写出来了但截断了**：tar 的结尾是两个 512 字节的空块。少了它们、或者某个条目声明的
//    大小超出了剩余字节、或者头部校验和对不上 —— `inspect` 都判 `backup_corrupt` 并说清是
//    「不完整 / 读不下去 / 对不上」，**不是**崩一个 `readSync`，也**不是**当作空备份。
//    另外清单里的 `counts` 要与真的数出来的条目数**逐项相等**：写一半的归档不许冒充完整。
// 2. **载入到别人的账号里**：`loadBackup` 先比清单的 `account` 与调用方给的 `account`，
//    不等就 `backup_account_mismatch`（报错里两个号都写出来），**一个字都不写**。这条是最
//    容易把用户的缓存悄悄弄脏的那一条，所以它排在「创建目标目录」之前。
// 3. **zip-slip**：每一条条目路径都要过 `safeEntryPath`——绝对路径、盘符、`\`、空段、
//    `.` / `..` 段、控制字符、以 `/` 结尾的目录项、指向目录的符号链接，一律
//    `backup_path_escape`；**一条坏 = 整份不载入**（不是「跳过这一条继续」）。载入落盘前
//    再用 `resolve` 核一次「解析后的绝对路径确实在目标目录里」，两道门互不担保。
// 4. **说好含媒体、其实一个都没有**：清单的 `includesMedia` 与 `counts.media` **互相印证**，
//    并与归档里真的数到的媒体条目数对齐；任一不符即 `backup_corrupt`。创建时则是先数再写：
//    一个媒体都没有就不许写 `true`。
//
// ## 载入：「已存在」不覆盖
//
// 目标里已经有同名文件 → 算 `existed`，**原样不动**（本地缓存可能比备份更新）。`added` 是
// 真的写进去的，`skipped` 是这份归档里本来就没有的东西（不含媒体时，账号目录里原有的媒体
// 文件数）。`added + existed + skipped` 等于归档条目数 + 媒体那一项——测试直接比这个和。
// 写盘一律「临时文件 + 改名」（与 `cache.js` / `export-file.js` 同一套）：中途失败不会留下
// 半截 JSON；失败时把这一次**已经**写进去的新文件删掉，目标目录回到载入之前的样子。
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { TASK_STATES as EXPORT_TASK_STATES } from './export.js'
import { liveCacheDir, liveExportRoot } from './paths.js'
import { sanitizeSegment } from './segment.js'

/** 本插件认的归档格式标识。 */
export const BACKUP_FORMAT = 'wechat-live-backup'

/** 归档结构版本；改了 `manifest` 的形状或里面放什么就加一，旧备份会被判「版本对不上」。 */
export const BACKUP_SCHEMA_VERSION = 1

/** 归档里清单那一项的名字（永远第一项）。 */
export const MANIFEST_ENTRY = 'manifest.json'

/** 账号目录里属于「媒体」的那一层（`media.js` 的 `MEDIA_DIR` 同一条）。 */
const MEDIA_DIR = 'media'

/**
 * 分块读写的粒度，也是进度的粒度。一次读 64 KiB：既是磁盘的合理块，也让「进度」不会在
 * 一个大文件上卡着不动。
 */
export const CHUNK_BYTES = 64 * 1024

/** tar 的块大小。 */
const BLOCK = 512

/**
 * 任务状态：跑起来了 / 真的做完了 / 被取消 / 失败。**没有第五种**。
 *
 * 这里**转发** `export.js` 那一份，而不是另写一套：备份页与导出页的任务中心本来就是一个形状，
 * 两处各写一份数组，迟早会多出一种只有一边认的状态（评审 C3 点名的「四种状态只写在注释里」）。
 */
export const TASK_STATES = EXPORT_TASK_STATES

// ---------------------------------------------------------------------------
// 错误
// ---------------------------------------------------------------------------

/** 请求方的问题：`envelopeFromError` 会得 `bad_args`。 */
function badArgs(detail, suggestion) {
  const err = new Error(detail)
  err.code = 'bad_args'
  if (suggestion) err.suggestion = suggestion
  return err
}

/** 归档本身有问题：码要能让人知道该重做一份、换一份、还是去反馈。 */
function failure(code, detail, suggestion) {
  const err = new Error(detail)
  err.code = code
  if (suggestion) err.suggestion = suggestion
  return err
}

const CORRUPT_HINT = '这个文件可能没写完（磁盘满 / 中途关掉了 DSH）。重新做一份备份，或换一份试试。'
const ESCAPE_HINT = '这份归档里有一条路径指向了包装外面——它不该出现。别载入它，把它反馈给开发者。'

/** 「被叫停了」不是失败：`runCreate` 看到这个码就当取消处理（不记 `error`）。 */
function cancelled() {
  const err = new Error('备份已取消')
  err.code = 'backup_cancelled'
  return err
}

// ---------------------------------------------------------------------------
// tar：读、写。只做我们自己的归档会用到的形状（普通文件 / 目录 / 符号链接头）。
// ---------------------------------------------------------------------------

/**
 * 八进制字段：`width` 字节 = (width-1) 位八进制数字 + 一个 `\0` 收尾。
 *
 * 以前写的 `toString(8).padStart(digits, '0')` **不截断**：小于 8 的值是 1 位八进制，
 * `padStart` 于是补成 `width-1` 位——而 `slice(-digits)` 只在**超过**时才生效。结果大小
 * 字段是 `00000000005\0`（11 位数字 + `\0` = 13 字节，字段只有 12）：`copy` 截掉的正是
 * 最后那个 `\0`，正规 tar 读这个字段会读出 `00000000005 ` → 格式错。大文件（≥ 8 字节）
 * 恰好 `width-1` 位，所以整份归档平时都没事，只有 `{}` 这种**两字节的 JSON** 会中招——
 * 一个 21 个用例全绿的件里，被「名字、大小、校验和」那一条单独抓出来的。
 */
function octal(value, width) {
  const digits = width - 1
  const text = Math.max(0, Math.floor(value)).toString(8).padStart(digits, '0').slice(-digits)
  // `padEnd` 一次：latin1 里 1 个字符 = 1 字节，字段宽度由这里钉死（不再靠 `copy` 去截）。
  return Buffer.from(`${text}\0`.padEnd(width, '\0'), 'latin1')
}

/**
 * 一个文件 → 一个 512 字节的 ustar 头。
 *
 * 名字超过 100 字节（中文按 UTF-8 是 3 字节一个字）时用 ustar 的 `prefix` 字段拆开：
 * 前面一段进 prefix（155 字节），最后一段进 name。拆不开就抛 `bad_args`——改成一个
 * **谁**都读不了的名字，比直接说「这个名字太长」更糟。
 */
export function packEntry(name, data, { mode = 0o644 } = {}) {
  const header = Buffer.alloc(BLOCK, 0)
  const encoding = Buffer.byteLength(name, 'utf8') === name.length ? 'latin1' : 'utf8'
  const bytes = Buffer.from(name, encoding)
  let prefix = ''
  let local = name
  if (bytes.length > 100) {
    // 从右往左切：最后一段（含）不超过 100 字节，剩下的进 prefix。
    const parts = name.split('/')
    const leaf = parts.pop() ?? ''
    const pre = parts.join('/')
    if (Buffer.byteLength(leaf, encoding) > 100 || Buffer.byteLength(pre, encoding) > 155) {
      throw badArgs(
        `备份里的文件名太长，装不进归档的头：${name}`,
        '把它改短一点（整条路径 100 字节以内）再做备份。',
      )
    }
    prefix = pre
    local = leaf
  }
  header.write(local, 0, 100, encoding)
  octal(mode, 8).copy(header, 100) // mode
  octal(0, 8).copy(header, 108) // uid
  octal(0, 8).copy(header, 116) // gid
  octal(data.length, 12).copy(header, 124) // size
  octal(0, 12).copy(header, 136) // mtime：固定 0，让同一份内容打出来的头逐字节相同
  header.write('        ', 148, 8, 'latin1') // 校验和先填空格
  header.write('0', 156, 1, 'latin1') // typeflag：普通文件
  header.write('ustar\0', 257, 6, 'latin1')
  header.write('00', 263, 2, 'latin1')
  if (prefix) header.write(prefix, 345, 155, encoding)
  let sum = 0
  for (const byte of header) sum += byte
  octal(sum, 8).copy(header, 148)
  return header
}

/** 一个文件 → `头 + 数据 + 补齐到 512 的倍数`。 */
function packFile(name, data, options) {
  const header = packEntry(name, data, options)
  const pad = (BLOCK - (data.length % BLOCK)) % BLOCK
  return Buffer.concat([header, data, Buffer.alloc(pad, 0)])
}

/**
 * `Map<名字, { type: 'file', mode?, data: Buffer }>` → tar 字节流（两个空块收尾）。
 *
 * 顺序就是 `Map` 的顺序：调用方把 `manifest.json` 放第一项。
 */
export function packTar(files) {
  const chunks = []
  for (const [name, entry] of files) {
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data ?? [])
    chunks.push(packFile(name, data, { mode: entry.mode }))
  }
  chunks.push(Buffer.alloc(2 * BLOCK, 0))
  return Buffer.concat(chunks)
}

/**
 * tar 字节流 → `Map<名字, entry>`；**完整性问题一律抛**（见文件头第 1 条）。
 *
 * 认的 typeflag：`'0'` / `'\0'`（普通文件）、`'5'`（目录）、`'2'`（符号链接，只允许指向
 * 归档内的相对路径——载入时仍然拒，见 `safeEntryPath`）。
 *
 * ## 为什么按「块」走，而不是「头 + 声明的大小」
 *
 * 旧实现下一个条目的位置是 `at + 512 + ceil(size/512)*512`，而这个 `size` 来自**头里那一串
 * ASCII**——它没有校验和，数据块里一个字节被改坏，解析器就会在**错的位置**接着读「头」：
 *
 * - 大多数情况会撞上一块校验和不对的字节 → 拒（拒得对，但理由是「头部校验和」，不是「数据坏了」）；
 * - 运气不好（被改的位置恰好让下一个「头」的残余字节凑成了合法校验和）→ 解析器**重新对上**
 *   后面真的头，条目数与清单仍然相等，于是 `inspectBackup` 报**健康**。
 *   实测：一份三文件的归档，在 manifest 数据块的 `N - 1536` 处翻一位，旧实现 `ACCEPTED`。
 *
 * 所以这里不信任 `size`：**按 512 逐块走**，遇到空块就到归档末尾（第一个空块之后必须全是空块），
 * 数据区里有非零字节 → 这个条目「整块」不可能是合法头（代码写得再巧也改不出合法校验和）→ 拒。
 * 同样地，条目之间、结束标记之前的非零块也不再被静默跳过——**任何不属于头的非零块都是坏归档**。
 *
 * 代价：本实现不认 ustar 的「数据区里的填充块」（GNU tar 用 `-b` 才会写），
 * 而这种填充块里的字节与我们的数据混在一起本来就无法区分；本插件的归档（`packTar`）从不写它。
 */
export function unpackTar(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw failure('backup_corrupt', '归档是空的（0 字节）', CORRUPT_HINT)
  }
  if (buffer.length % BLOCK !== 0) {
    throw failure(
      'backup_corrupt',
      `归档不完整：总共 ${buffer.length} 字节，不是 512 的整数倍（少了结尾的补齐块）`,
      CORRUPT_HINT,
    )
  }
  const files = new Map()
  let at = 0
  let sawEnd = false
  /**
   * 一个条目占的块：头 + 数据补齐到 512（返回下一个头的位置）。
   *
   * 数据区里**除这一条的数据之外**的字节必须全是 0（`packTar` 就是这么写的）。有非零字节就说明
   * 这个条目的「大小」与字节流对不上——它是坏归档，不是可解释的东西（也正是上面那段说明里的
   * 「数据块翻一位 → 解析重同步」）。
   */
  const skipDataBlocks = (headerStart, dataEnd) => {
    // 数据区里**只有** [headerStart+512, dataEnd) 是这一条的数据，其余一直到 512 对齐的位置都必须
    // 是 0。注意 `data` 可能本来就占满整块（那就没有「其余」）：所以这里从头对到尾，
    // 而不是「从第二个块开始」——一块里前后两段各自判断。
    let next = headerStart + BLOCK
    while (next < dataEnd) {
      const from = Math.max(next, dataEnd)
      const to = next + BLOCK
      if (!buffer.subarray(from, to).every((byte) => byte === 0)) {
        throw failure(
          'backup_corrupt',
          '归档对不上：有条目的数据区里出现了不属于这一条的数据（多半是被截断过或内容被改坏了）',
          CORRUPT_HINT,
        )
      }
      next += BLOCK
    }
    return next
  }
  while (at + BLOCK <= buffer.length) {
    const header = buffer.subarray(at, at + BLOCK)
    if (header.every((byte) => byte === 0)) {
      // 第一个空块就是结束标记：它之后必须**全是**空块（tar 的规矩），否则说明写到一半就停了。
      for (let next = at + BLOCK; next + BLOCK <= buffer.length; next += BLOCK) {
        if (!buffer.subarray(next, next + BLOCK).every((byte) => byte === 0)) {
          throw failure(
            'backup_corrupt',
            '归档不完整：结束标记之后还有别的数据（多半是复制 / 下载时被拼坏了）',
            CORRUPT_HINT,
          )
        }
      }
      sawEnd = true
      break
    }
    checkHeaderSum(header)
    const size = parseOctal(header.subarray(124, 136), '大小')
    const name = headerName(header)
    const typeflag = String.fromCharCode(header[156] || 0x30)
    const mode = parseOctal(header.subarray(100, 108), '权限', 0o644)
    const dataEnd = at + BLOCK + size
    const next = at + BLOCK + Math.ceil(size / BLOCK) * BLOCK
    if (dataEnd > buffer.length || next > buffer.length) {
      throw failure(
        'backup_corrupt',
        `归档不完整：条目「${name}」声明 ${size} 字节，但归档里只剩 ${Math.max(0, buffer.length - at - BLOCK)} 字节`,
        CORRUPT_HINT,
      )
    }
    // 0 字节的文件只占一个头：没有数据区可核。
    if (size > 0) skipDataBlocks(at, dataEnd)
    const data = buffer.subarray(at + BLOCK, dataEnd)
    if (typeflag === '1' || typeflag === '2' || typeflag === '3' || typeflag === '4' || typeflag === '6') {
      files.set(name, { type: 'link', mode, data: Buffer.alloc(0) })
    } else if (typeflag === '5') {
      files.set(name.replace(/\/+$/, ''), { type: 'dir', mode, data: Buffer.alloc(0) })
    } else {
      files.set(name, { type: 'file', mode, data })
    }
    at = next
  }
  if (!sawEnd) {
    throw failure(
      'backup_corrupt',
      '归档不完整：读到底也没见到 tar 的结束标记（多半是复制 / 下载时被截断了）',
      CORRUPT_HINT,
    )
  }
  return files
}

/** 头部校验和：不通过就拒（字节被改坏 / 内容与头对不上）。 */
function checkHeaderSum(header) {
  const stored = parseOctal(header.subarray(148, 156), '校验和', null)
  if (stored === null) {
    throw failure('backup_corrupt', '归档不完整：有个条目的头部校验和读不出来', CORRUPT_HINT)
  }
  const clone = Buffer.from(header)
  clone.fill(0x20, 148, 156)
  let sum = 0
  for (const byte of clone) sum += byte
  if (sum !== stored) {
    throw failure(
      'backup_corrupt',
      `归档对不上：有个条目的头部校验和是 ${stored}，按内容算出来是 ${sum}（文件被改坏了，或者不是我们写的）`,
      CORRUPT_HINT,
    )
  }
}

/** 头部里的八进制字段 → 数字；`fallback` 为 `null` 时读不出就返回 `null`。 */
function parseOctal(bytes, what, fallback = 0) {
  const text = bytes.toString('latin1').replace(/\0.*$/s, '').replace(/\0+$/, '').trim()
  if (!text) return fallback
  if (!/^[0-7]+$/.test(text)) {
    if (fallback === null) return null
    throw failure('backup_corrupt', `归档不完整：有条目的${what}不是八进制：${JSON.stringify(text)}`, CORRUPT_HINT)
  }
  return parseInt(text, 8)
}

/** 头部里的名字：`prefix + '/' + name`；认 UTF-8（ustar 没有规定，Python 的 tarfile 也这么读）。 */
function headerName(header) {
  const read = (start, length) => {
    const end = header.indexOf(0, start)
    const stop = end === -1 || end > start + length ? start + length : end
    return header.subarray(start, stop).toString('utf8')
  }
  const local = read(0, 100)
  const prefix = read(345, 155)
  return prefix ? `${prefix}/${local}` : local
}

// ---------------------------------------------------------------------------
// 条目路径：一道门，判「能不能进目标目录」
// ---------------------------------------------------------------------------

/**
 * 归档里的一条相对路径 → 通过则原样返回；不通过抛 `backup_path_escape`。
 *
 * 拒的六种（测试逐条钉住）：绝对路径（含盘符）、反斜杠、空段（`a//b`）、`.` / `..` 段、
 * 控制字符、以 `/` 结尾（目录项）。
 *
 * `..` 只在**整段**等于 `..` 时才算逃逸：`a..b.txt` 是一个合法的怪名字，误伤它同样是 bug。
 */
export function safeEntryPath(name) {
  const shown = typeof name === 'string' ? name : String(name)
  if (!shown) throw failure('backup_path_escape', '归档里有一条空路径', ESCAPE_HINT)
  if (/[\u0000-\u001f]/u.test(shown)) {
    throw failure('backup_path_escape', `归档里有控制字符的路径：${JSON.stringify(shown)}`, ESCAPE_HINT)
  }
  if (shown.includes('\\')) {
    throw failure('backup_path_escape', `归档里有反斜杠路径：${shown}`, ESCAPE_HINT)
  }
  if (shown.startsWith('/') || isAbsolute(shown) || /^[A-Za-z]:/.test(shown)) {
    throw failure('backup_path_escape', `归档里有绝对路径：${shown}`, ESCAPE_HINT)
  }
  if (shown.endsWith('/')) {
    throw failure('backup_path_escape', `归档里有目录项（以 / 结尾）：${shown}`, ESCAPE_HINT)
  }
  const parts = shown.split('/')
  if (parts.some((part) => part === '')) {
    throw failure('backup_path_escape', `归档里有空段（//）的路径：${shown}`, ESCAPE_HINT)
  }
  if (parts.some((part) => part === '.')) {
    throw failure('backup_path_escape', `归档里有「.」段的路径：${shown}`, ESCAPE_HINT)
  }
  if (parts.some((part) => part === '..')) {
    throw failure('backup_path_escape', `归档里有「..」段的路径（要逃出目标目录）：${shown}`, ESCAPE_HINT)
  }
  return shown
}

/**
 * 第二道门的**公开测试入口**：一条条目名 → 它在 `root` 里的绝对路径，出界就 `backup_path_escape`。
 *
 * 为什么露出来：`loadBackup` 走的是 `safeEntryPath` 那道门，喂到 `inside()` 的永远已经是
 * 干净的名字——于是「写盘前再核一次」这一段**走不到**，拆掉也没人发现（评审在 `export.js`
 * 的 `outputDirFor` 上见过一次）。这里让测试直接拿一条已经解析过的坏名字去打它。
 */
export function assertEntryInside(root, name) {
  return inside(root, join(root, ...String(name).split('/')), name)
}

/** 解析后的绝对路径 → 必须在 `root` 里面（第二道门，与 `safeEntryPath` 互不担保）。 */
function inside(root, target, shown) {
  const base = resolve(root)
  const full = resolve(target)
  if (full === base) return full
  const rel = relative(base, full)
  if (!rel || isAbsolute(rel) || rel.split(sep).some((part) => part === '..')) {
    throw failure('backup_path_escape', `归档条目算不出目标目录里的位置：${shown}`, ESCAPE_HINT)
  }
  return full
}

/** 账号 → 归档 / 目标目录名里的一段（与 `paths.js` 的 `safeSegment` 同一套）。 */
function assertAccount(account, what = '账号') {
  if (typeof account !== 'string' || !account.trim()) {
    throw badArgs(
      `${what}是必填的：收到 ${typeof account === 'string' ? (account || '（空）') : String(account)}`,
      '先在页面上选一个微信账号，再做这一步。',
    )
  }
  return account
}

/** 时间戳：`20261128-204500`（归档文件名用）。 */
function stamp(ms) {
  const date = new Date(Number.isFinite(ms) ? ms : Date.now())
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
  + `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

/**
 * 归档文件名里那一段账号：**用全项目同一条中和规则**（`segment.js` 的 `sanitizeSegment`）。
 *
 * 以前这里有自己的一套 `fileSafe()`，只滤 `<>:"|?*\` 与控制字符——于是账号里的空格、引号、
 * 全角字符**原样**进了 `~/Documents/微信 Live/`：`小李/王 五"引"` 会写成
 * `live-backup-小李_王 五_引_-….tar.gz`。中文账号在那台机器上每个备份都长这样。
 *
 * 而 `segment.js` 的规则是「只留 `A-Za-z0-9_.@-`」——与 `liveCacheDir`、缓存文件名同一套。
 * 归档名是**出现在用户目录里**的东西，更该守这一条：不好看不要紧，混进引号、空格、
 * 前后缀的点都可能在别的系统上出问题。
 *
 * 空串 / `.` / `..` 的兜底仍留在这里：`isBackupArchiveName` 靠「`live-backup-` 后面还有东西」
 * 认自己的文件，账号段为空会让那个判据失效。
 */
function fileSafe(text) {
  return sanitizeSegment(String(text ?? '').trim().replace(/^\.+|\.+$/g, '')) || 'account'
}

/**
 * 归档文件名：`live-backup-<账号段>-<yyyyMMdd-HHmmss>.tar.gz`。
 *
 * **只有这一处拼这个形状**：`createBackup` 用它写盘，`isBackupArchiveName` 认它（「缓存目录里
 * 那几份是我们自己写的归档，不算内容」）。两处各写一套正则，迟早会有一部分归档被当成用户文件。
 */
function backupArchiveName(account, ms) {
  return `live-backup-${fileSafe(account)}-${stamp(ms ?? Date.now())}.tar.gz`
}

/**
 * 一条**缓存目录里**的相对路径看起来是不是我们自己写出来的归档（`live-backup-…-<时间>.tar.gz`）。
 *
 * 只用来「不算内容」：归档落在缓存目录里时，它（以及**上一份**归档）都不该被打进下一份里。
 * 认的是本插件自己的命名（`backupArchiveName` 同一套形状），不是「凡是 .tar.gz 都不算」——
 * 用户自己放在缓存目录里的压缩包是用户的东西，不许替他认定成「我们的」。
 */
export function isBackupArchiveName(name) {
  const leaf = String(name).split('/').pop() ?? ''
  // 账号段**只能**是 `sanitizeSegment` 会产出的那套字符（`A-Za-z0-9_.@-`）：`fileSafe` 换了规则
  // 之后，这里跟着收紧，两边才是同一个形状。以前写 `.+-`，一个叫 `a>b.tar.gz` 的文件也能认成
  // 「我们的归档」，于是它会被静默跳过、不进任何一份备份。
  return /^live-backup-[A-Za-z0-9_.@-]+-\d{8}-\d{6}\.tar\.gz$/u.test(leaf)
}

// ---------------------------------------------------------------------------
// 创建
// ---------------------------------------------------------------------------

/**
 * 把「已经收集好的文件」写成一份归档：先写临时文件，再改名（中途失败不留半截）。
 *
 * @param {string} archivePath
 * @param {Map<string, {type: string, data: Buffer}>} files `manifest.json` 第一项
 */
function writeArchive(archivePath, files) {
  const gz = gzipSync(packTar(files), { level: 6 })
  const tmp = `${archivePath}.${process.pid}.${Date.now()}.tmp`
  try {
    writeFileSync(tmp, gz)
    renameSync(tmp, archivePath)
  } catch (err) {
    rmSync(tmp, { force: true })
    throw failure(
      'backup_write_failed',
      `备份写不下来（${err?.code ?? '未知原因'}）：${String(err?.message ?? err)}`,
      '检查磁盘剩余空间与目录权限，再试一次。',
    )
  }
  return gz.length
}

/**
 * 列一个账号缓存目录里的东西：`{ files: [...], media: [...] }`（相对路径，`/` 分隔）。
 *
 * 归档文件自己若落在里面，**跳过并计数**（`skippedSelf`）：不然它会被打进自己。
 * 为什么「跳过」这件事要数出来：它跳过了却又不在清单里，`counts.files` 与「目录里真的有几个
 * 文件」就对不上——而 `added + existed + leftAlone` 是页面要加得起来的三个数（评审 C6）。
 * 符号链接同样跳过并计数（`symlinks`）。
 */
function scanAccountDir(dir, { skip }) {
  const files = []
  const media = []
  let mediaBytes = 0
  let bytes = 0
  let symlinks = 0
  let skippedSelf = 0
  const walk = (current, prefix) => {
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch (err) {
      throw failure(
        'backup_read_failed',
        `读不了缓存目录（${err?.code ?? '未知原因'}）：${String(err?.message ?? err)}`,
        '确认这个目录没有被别的程序锁住，再试一次。',
      )
    }
    for (const entry of entries) {
      const full = join(current, entry.name)
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isSymbolicLink()) {
        symlinks += 1
        continue
      }
      if (entry.isDirectory()) {
        walk(full, rel)
        continue
      }
      if (!entry.isFile()) continue
      // `skip` 是**这次要写出来的那份归档**的绝对路径：它落在缓存目录里时不许被自己打进去。
      if (skip && resolve(full) === skip) {
        skippedSelf += 1
        continue
      }
      const size = Number(statSync(full).size) || 0
      bytes += size
      if (rel.startsWith(`${MEDIA_DIR}/`)) {
        media.push({ name: rel, bytes: size })
        mediaBytes += size
      } else {
        files.push({ name: rel, bytes: size })
      }
    }
  }
  walk(dir, '')
  files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  media.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  return { files, media, bytes, mediaBytes, symlinks, skippedSelf }
}

/** 资源分类：与页面上「图片 / 视频 / 文件」三个勾选一一对应。 */
export const RESOURCE_KINDS = Object.freeze(['images', 'videos', 'files'])

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'heic', 'svg'])
const VIDEO_EXTS = new Set(['mp4', 'mov', 'm4v', 'avi', 'mkv', 'webm'])

/**
 * 媒体缓存里的一条相对路径 → 资源分类。
 * 先认 `media.js` 缓存键末尾的 `-<kind>`（图片认不出 mime 时会落成 `.bin`），再看扩展名。
 */
export function resourceKindOf(name) {
  const leaf = String(name).split('/').pop() ?? ''
  const dot = leaf.lastIndexOf('.')
  const stem = (dot > 0 ? leaf.slice(0, dot) : leaf).toLowerCase()
  const ext = dot > 0 ? leaf.slice(dot + 1).toLowerCase() : ''
  if (stem.endsWith('-image')) return 'images'
  if (stem.endsWith('-video')) return 'videos'
  if (stem.endsWith('-file')) return 'files'
  if (IMAGE_EXTS.has(ext)) return 'images'
  if (VIDEO_EXTS.has(ext)) return 'videos'
  return 'files'
}

/**
 * 校验并规整 `includeMedia`：布尔照旧；对象 `{ images, videos, files }` 表示按类挑选。
 * 对象走同一个字段，是因为现有 `backup.create` 会把它原样透传过来。
 * @returns {{ images: boolean, videos: boolean, files: boolean }}
 */
function mediaChoice(includeMedia) {
  if (includeMedia === undefined || typeof includeMedia === 'boolean') {
    const on = includeMedia === true
    return { images: on, videos: on, files: on }
  }
  if (includeMedia && typeof includeMedia === 'object' && !Array.isArray(includeMedia)) {
    const keys = Object.keys(includeMedia)
    const valid = keys.length > 0
      && keys.every((key) => RESOURCE_KINDS.includes(key) && typeof includeMedia[key] === 'boolean')
    if (valid) {
      return Object.fromEntries(RESOURCE_KINDS.map((kind) => [kind, includeMedia[kind] === true]))
    }
    throw badArgs(
      `includeMedia 按类选择时只能是 { images, videos, files } 三个布尔值：收到 ${JSON.stringify(includeMedia)}`,
      '用页面上的「图片」「视频」「文件」勾选。',
    )
  }
  throw badArgs(
    `includeMedia 只能是 true / false：收到 ${typeof includeMedia === 'string' ? `"${includeMedia}"` : String(includeMedia)}`,
    '用页面上的「图片」「视频」「文件」勾选。',
  )
}

/** 按类挑出要打包的媒体。 */
function pickMedia(media, choice) {
  return media.filter((item) => choice[resourceKindOf(item.name)] === true)
}

/**
 * 把 `<dir>`（一个账号的缓存目录）打成一份归档。
 *
 * @param {object} options
 * @param {string} options.dir 要备份的账号缓存目录（生产路径是 `liveCacheDir(account)`）
 * @param {string} options.account 这个目录属于谁（写进清单，载入时逐字比对）
 * @param {boolean|{images?: boolean, videos?: boolean, files?: boolean}} [options.includeMedia]
 *   连 `media/` 一起打（真布尔或按类的布尔对象，`'yes'` 是 `bad_args`）
 * @param {string} [options.outDir] 归档落哪；缺省是 `paths.js` 的 `liveExportRoot()`
 * @param {number} [options.now] 只给测试：固定时间
 * @param {(progress: object) => void} [options.onProgress] 进度：`{ phase, done, total, bytes }`
 * @param {() => boolean} [options.shouldStop] 取消信号：每次让出之前问一次，`true` 就**立刻停手**
 * @returns {Promise<{ archivePath: string, manifest: object }>}
 */
export async function createBackup({ dir, account, includeMedia, outDir, now, onProgress, shouldStop } = {}) {
  assertAccount(account)
  const choice = mediaChoice(includeMedia)
  if (typeof dir !== 'string' || !dir) throw badArgs('要备份哪个目录没给（dir）', '从这一页点「创建备份」。')
  const progress = typeof onProgress === 'function' ? onProgress : () => {}
  const stopRequested = () => {
    try {
      return typeof shouldStop === 'function' && shouldStop() === true
    } catch {
      return false
    }
  }
  /**
   * 让出一次事件循环，顺便看一眼「要不要停」。
   *
   * 为什么要有它：以前整个 `createBackup` 是**一口气同步跑完**的（全是 `readFileSync` /
   * `gzipSync`），`startCreate` 返回时任务已经 `done`——页面那颗「取消」（只在 `running` 时画）
   * 在真实时序里**永远按不到**（评审 C2）。现在**读第一个文件之前**先让出一次：HTTP 轮询、
   * `cancel()` 于是在打包刚开始时就有机会发生；打包中途每读完一块再让一次。
   */
  const breathe = async () => {
    await new Promise((done) => setImmediate(done))
    if (stopRequested()) throw cancelled()
  }
  const at = typeof now === 'function' ? now() : Date.now()

  let info
  try {
    info = statSync(dir)
  } catch {
    throw failure(
      'backup_empty',
      `没有可备份的缓存目录：${dir}`,
      '这个账号还没有产生过缓存（先去看看聊天分析、通讯录），再回来做备份。',
    )
  }
  if (!info.isDirectory()) {
    throw failure('bad_args', `不是目录：${dir}`, '从这一页点「创建备份」。')
  }

  const target = typeof outDir === 'string' && outDir ? resolve(outDir) : liveExportRoot()
  const archivePath = join(target, backupArchiveName(account, at))
  progress({ phase: 'scan', done: 0, total: 0, bytes: 0 })
  // 读扫时就把「这份归档自己」跳掉：它写在缓存目录里时不许被当成缓存文件（也不许被打进去，
  // 否则下一次备份会把上一份归档打进去——一份归档里套着另一份归档）。
  const scan = scanAccountDir(dir, { skip: resolve(archivePath) })
  // 「跳过自己」按**文件名**再数一次：第一次备份时这份归档还不存在（`skip` 什么也没拦住），
  // 但缓存里已经躺着**上一份**归档了——它同样不算内容。按名字认，比「恰好等于本次路径」宽一档，
  // 而宽的这一档正是「上一次的归档」（评审 M13 说的那条没人走到的分支，就在这里被真的走到）。
  const priorSelf = scan.files.filter((item) => isBackupArchiveName(item.name))
  if (priorSelf.length > 0) {
    const drop = new Set(priorSelf.map((item) => item.name))
    scan.files = scan.files.filter((item) => !drop.has(item.name))
    scan.bytes -= priorSelf.reduce((sum, item) => sum + item.bytes, 0)
    scan.skippedSelf += priorSelf.length
  }
  const media = pickMedia(scan.media, choice)
  const picked = [...scan.files, ...media]
  if (scan.files.length === 0 && scan.media.length === 0) {
    throw failure(
      'backup_empty',
      `这个账号的缓存目录是空的：${dir}`,
      '先去看看聊天分析 / 通讯录让插件产生一些缓存，再回来做备份。',
    )
  }
  if (picked.length === 0) {
    throw failure(
      'backup_empty',
      `这个账号的缓存目录里除了媒体没有别的东西（${scan.media.length} 个媒体文件被排除在外）：${dir}`,
      '勾上「图片」「视频」或「文件」再试一次。',
    )
  }

  // 清单的 counts **先算好再写**：写完之后它会与真的条目数逐项比一遍（见 `checkManifest`）。
  const counts = {
    files: scan.files.length,
    media: media.length,
    bytes: picked.reduce((sum, item) => sum + item.bytes, 0),
  }
  const manifest = {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    account,
    createdAt: new Date(at).toISOString(),
    // 要了媒体、却一个媒体都没有 → 必须是 false（文件头第 4 条）。
    includesMedia: counts.media > 0,
    counts,
  }
  // 按类挑选时把选了哪几类记下来：载入时没选的那几类要算进 `leftAlone`。
  if (typeof includeMedia === 'object') {
    manifest.resourceKinds = RESOURCE_KINDS.filter((kind) => choice[kind])
  }
  if (scan.symlinks > 0) manifest.skippedLinks = scan.symlinks
  // 跳过了什么也要写清：`includesMedia` 里没有它们，清单自己就得能解释这个缺口
  // （否则「清单里的数」与「目录里的数」对不上，谁也说不清少的是什么）。
  if (scan.skippedSelf > 0) manifest.skippedSelf = scan.skippedSelf
  const files = new Map()
  files.set(MANIFEST_ENTRY, { type: 'file', mode: 0o644, data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') })
  /** 每个条目读出来的**大小**：收尾核对时按目录里**现在**的大小重算一遍清单，用得上。 */
  const sizes = new Map()

  const total = picked.reduce((sum, item) => sum + item.bytes, 0)
  let done = 0
  // 一上来先让一次：调用方刚交出去的那一瞬间，别人（HTTP 轮询、`cancel()`）得有机会看到
  // 这个任务「还在跑」——否则它会在同一个 tick 里一路跑到底，取消永远来不及（评审 C2）。
  await breathe()
  for (const item of picked) {
    const full = join(dir, ...item.name.split('/'))
    // 名字进归档前先过同一道门：`..` 之类的怪名字宁可在这里拒，也不写进一份「载入时会被拒」的归档。
    safeEntryPath(item.name)
    let data
    try {
      data = readFileSync(full)
    } catch (err) {
      throw failure(
        'backup_read_failed',
        `读不了缓存文件：${item.name}（${err?.code ?? '未知原因'}）`,
        '这个文件可能正被别的程序占用；关掉预览 / 播放后再试一次。',
      )
    }
    files.set(item.name, { type: 'file', mode: 0o644, data })
    sizes.set(item.name, data.length)
    done += data.length
    if (done >= total || data.length === 0) progress({ phase: 'pack', done: files.size, total: picked.length + 1, bytes: done })
    // 每读完一个文件让出一次（让「打包中」这一屏真的能被画出来）。
    await breathe()
  }

  try {
    mkdirSync(target, { recursive: true })
  } catch (err) {
    throw failure(
      'backup_write_failed',
      `备份目录建不出来（${err?.code ?? '未知原因'}）：${target}`,
      '检查磁盘剩余空间与文件夹权限，再试一次。',
    )
  }
  progress({ phase: 'write', done: 0, total: picked.length + 1, bytes: total })
  // 写盘之前最后问一次：取消之后**不许**在归档目录里留下任何东西。
  if (stopRequested()) throw cancelled()
  writeArchive(archivePath, files)

  // 写完**再量一遍**：文件在、非空、gzip 能完整解开、清单与条目数逐项对得上。
  // 「写完了」不是自己说的，是看出来的（与 `export.js` 同一条规矩）。
  progress({ phase: 'verify', done: picked.length + 1, total: picked.length + 1, bytes: total })
  const { contents } = await inspectBackup(archivePath, { expectAccount: account })
  assertCacheUnchanged(dir, scan, picked, sizes, archivePath)
  progress({ phase: 'done', done: picked.length + 1, total: picked.length + 1, bytes: total })
  return { archivePath, manifest, contents }
}

/**
 * 收尾的第二问：**缓存目录在打包期间没变吗**？
 *
 * `inspectBackup` 只能证明「归档与它自己的清单一致」——而清单是**打包开始时**数的。
 * 如果缓存目录在读到最后一个文件之后、写盘之前又变了（别的页面正往同一条缓存里写，
 * 这是**没有锁**的现实），归档本身完全自洽，却已经**不是**用户以为的那一份：清单说 3 个、
 * 内容只有 2 个，`loadBackup` 会照单全收——用户以为自己备份了全部，其实少了一页。
 *
 * 所以这里按**现在**的目录重算一遍，与「清单 + 这次实际读到的字节」逐项比：
 * 数量、字节数、每个条目的大小。任何一项不同就是 `backup_changed`（不是 `backup_corrupt`：
 * 归档没坏，是**那一刻不该被打包**），页面按码说「重做一份」，而不是给一份看着完整的旧快照。
 */
function assertCacheUnchanged(dir, scan, picked, sizes, archivePath) {
  // 重扫时同样把**这份归档自己**跳掉：它可能就写在缓存目录里（`outDir === dir`），
  // 否则刚写出来的那一份会让「目录变了」永远成立。
  const now = scanAccountDir(dir, { skip: resolve(archivePath) })
  const prior = now.files.filter((item) => isBackupArchiveName(item.name))
  const nowFiles = new Map(now.files.map((item) => [item.name, item.bytes]))
  for (const item of now.media) nowFiles.set(item.name, item.bytes)

  // 打包开始时目录里有什么（`scan`**加上**当时跳掉的那几份归档），与现在逐条比名字 + 大小。
  const before = new Map()
  for (const item of [...scan.files, ...scan.media]) before.set(item.name, item.bytes)
  for (const item of prior) before.set(item.name, item.bytes)
  for (const item of picked) before.set(item.name, sizes.get(item.name) ?? item.bytes)

  const missing = []
  for (const [name, bytes] of before) {
    if (!nowFiles.has(name)) missing.push(name)
    else if (nowFiles.get(name) !== bytes) missing.push(name)
  }
  const added = [...nowFiles.keys()].filter((name) => !before.has(name))
  if (missing.length === 0 && added.length === 0) return
  const detail = [
    missing.length > 0 ? `变了或没了：${missing.slice(0, 5).join('、')}` : '',
    added.length > 0 ? `新出现：${added.slice(0, 5).join('、')}` : '',
  ].filter(Boolean).join('；')
  throw failure(
    'backup_changed',
    `打包期间缓存变过了（${detail}），这份归档已经不是刚才那一份`,
    '这一页正好有别的操作在写缓存。等几秒再做一次备份。',
  )
}

// ---------------------------------------------------------------------------
// 校验
// ---------------------------------------------------------------------------

/** gzip → tar；解不开就说「读不下去」，不把 zlib 的内码当成用户能处理的话。 */
function readArchive(archivePath) {
  if (typeof archivePath !== 'string' || !archivePath) {
    throw badArgs(`备份文件路径没给：收到 ${String(archivePath)}`, '从备份列表里选一份。')
  }
  const file = resolve(archivePath)
  let stat
  try {
    stat = statSync(file)
  } catch {
    throw badArgs(
      `找不到这份备份：${file}`,
      '它可能被移走或删掉了；刷新备份目录再选一次。',
    )
  }
  if (!stat.isFile()) throw badArgs(`这不是一个文件：${file}`, '从备份列表里选一份。')
  if (stat.size <= 0) {
    throw failure('backup_corrupt', `备份文件是空的（0 字节）：${file}`, CORRUPT_HINT)
  }
  let tar
  try {
    tar = gunzipSync(readFileSync(file))
  } catch (err) {
    // 截断的 gzip 有时能解出一段、但流本身报错；任何一种都算「读下去」失败。
    if (/unexpected end|premature|Z_BUF_ERROR|incorrect header|not in gzip/i.test(String(err?.message ?? ''))) {
      throw failure(
        'backup_corrupt',
        `归档不完整、读不下去：${basename(file)} 不是一份完整的备份（${String(err?.message ?? err)}）`,
        CORRUPT_HINT,
      )
    }
    throw failure(
      'backup_corrupt',
      `归档读不下去：${basename(file)} 不是一份完整的备份（${String(err?.message ?? err)}）`,
      CORRUPT_HINT,
    )
  }
  return { file, size: Number(stat.size), tar }
}

/**
 * 清单与条目对账：任何一项不符都是 `backup_corrupt`（文件头第 1、4 条）。
 *
 * @returns {{ manifest: object, entries: Map<string, object>, archive: object }}
 */
function verify(file, size, tar, { expectAccount } = {}) {
  const entries = unpackTar(tar)
  const raw = entries.get(MANIFEST_ENTRY)
  if (!raw || raw.type !== 'file') {
    throw failure(
      'backup_corrupt',
      `这不是微信 Live 的备份：归档里没有清单（${MANIFEST_ENTRY}）（${basename(file)}）`,
      '选一份本插件做出来的 .tar.gz 备份。',
    )
  }
  let manifest
  try {
    manifest = JSON.parse(raw.data.toString('utf8'))
  } catch {
    throw failure(
      'backup_corrupt',
      `备份的清单读不出来（不是 JSON）：${basename(file)}`,
      CORRUPT_HINT,
    )
  }
  if (!manifest || typeof manifest !== 'object' || manifest.format !== BACKUP_FORMAT) {
    throw failure(
      'backup_corrupt',
      `这不是微信 Live 的备份（清单里的 format 是 ${JSON.stringify(manifest?.format)}）：${basename(file)}`,
      '选一份本插件做出来的 .tar.gz 备份。',
    )
  }
  const version = Number(manifest.schemaVersion)
  if (!Number.isSafeInteger(version) || version <= 0) {
    throw failure('backup_corrupt', `备份清单里没有可用的 schemaVersion：${JSON.stringify(manifest.schemaVersion)}`, CORRUPT_HINT)
  }
  if (version > BACKUP_SCHEMA_VERSION) {
    throw failure(
      'backup_version',
      `这份备份是更新的插件做的（格式 ${version}，这个版本只认到 ${BACKUP_SCHEMA_VERSION}）`,
      '升级插件后再载入；或换一份这个版本做的备份。',
    )
  }
  if (typeof manifest.account !== 'string' || !manifest.account) {
    throw failure('backup_corrupt', `备份清单里没有账号（不知道这是谁的备份）：${basename(file)}`, CORRUPT_HINT)
  }
  if (typeof manifest.includesMedia !== 'boolean') {
    throw failure('backup_corrupt', `备份清单里的 includesMedia 不是 true / false：${JSON.stringify(manifest.includesMedia)}`, CORRUPT_HINT)
  }

  // 每一条路径都过门；一条坏 = 整份不载入。
  const content = new Map()
  for (const [name, entry] of entries) {
    if (name === MANIFEST_ENTRY) continue
    safeEntryPath(name)
    if (entry.type !== 'file') {
      throw failure(
        'backup_path_escape',
        `归档里有不是普通文件的条目（${entry.type}）：${name}`,
        ESCAPE_HINT,
      )
    }
    content.set(name, entry)
  }
  const mediaEntries = [...content.keys()].filter((name) => name.startsWith(`${MEDIA_DIR}/`))
  const fileEntries = content.size - mediaEntries.length

  const counts = manifest.counts
  if (!counts || typeof counts !== 'object') {
    throw failure('backup_corrupt', '备份清单里没有 counts（不知道里面有多少东西）', CORRUPT_HINT)
  }
  const claimedFiles = Number(counts.files)
  const claimedMedia = Number(counts.media)
  if (!Number.isSafeInteger(claimedFiles) || !Number.isSafeInteger(claimedMedia)) {
    throw failure('backup_corrupt', `备份清单里的 counts 不是整数：${JSON.stringify(counts)}`, CORRUPT_HINT)
  }
  if (fileEntries !== claimedFiles || mediaEntries.length !== claimedMedia) {
    throw failure(
      'backup_corrupt',
      `备份与清单对不上：清单说 ${claimedFiles} 个文件 + ${claimedMedia} 个媒体，归档里实际是 `
      + `${fileEntries} + ${mediaEntries.length}（这份备份多半没写完）`,
      CORRUPT_HINT,
    )
  }
  if (manifest.includesMedia === true && mediaEntries.length === 0) {
    throw failure(
      'backup_corrupt',
      '清单说含媒体，归档里却一个媒体都没有',
      CORRUPT_HINT,
    )
  }
  if (manifest.includesMedia === false && mediaEntries.length > 0) {
    throw failure(
      'backup_corrupt',
      `清单说不含媒体，归档里却有 ${mediaEntries.length} 个媒体文件`,
      CORRUPT_HINT,
    )
  }
  if (expectAccount !== undefined && expectAccount !== manifest.account) {
    throw failure(
      'backup_account_mismatch',
      `这份备份是「${manifest.account}」的，不是「${expectAccount}」的`,
      '换回那个账号再载入；或者换一份属于当前账号的备份。',
    )
  }
  return { manifest, entries: content, archive: { path: file, bytes: size } }
}

/** 已知缓存文件：显示名与记录所在的数组字段（`null` 表示整份算一条汇总记录）。 */
const KNOWN_TABLES = {
  'contacts.json': { label: '通讯录', field: 'contacts' },
  'reports-years.json': { label: '报告年份', field: 'rows' },
  'analytics.json': { label: '聊天分析', field: null },
}

/**
 * 数一份缓存 JSON 里的记录条数。
 * `cache.js` 的外壳 `{ schemaVersion, savedAt, value }` 先剥掉；已知缓存按固定字段，
 * 其余按顶层数组长度求和；没有数组的非空对象算一条汇总记录。
 * @returns {number|null} 解析不了返回 `null`
 */
function countRecords(name, data) {
  let parsed
  try {
    parsed = JSON.parse(data.toString('utf8'))
  } catch {
    return null
  }
  const wrapped = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    && 'schemaVersion' in parsed && 'savedAt' in parsed && 'value' in parsed
  const value = wrapped ? parsed.value : parsed
  if (Array.isArray(value)) return value.length
  if (!value || typeof value !== 'object') return value === null || value === undefined ? 0 : 1
  const known = KNOWN_TABLES[name]
  if (known) {
    if (known.field === null) return Object.keys(value).length > 0 ? 1 : 0
    if (Array.isArray(value[known.field])) return value[known.field].length
  }
  const lists = Object.values(value).filter(Array.isArray)
  if (lists.length > 0) return lists.reduce((sum, list) => sum + list.length, 0)
  return Object.keys(value).length > 0 ? 1 : 0
}

/**
 * 从归档里**实际的条目**算出内容统计（不依赖清单扩展字段，旧备份也能用）。
 * 一个账号的缓存目录算一个缓存库，每个非媒体文件算一张缓存表，媒体按类计数。
 */
export function describeContents(entries) {
  const resources = { images: 0, videos: 0, files: 0 }
  const tables = []
  for (const [name, entry] of entries) {
    if (name.startsWith(`${MEDIA_DIR}/`)) {
      resources[resourceKindOf(name)] += 1
      continue
    }
    const records = name.toLowerCase().endsWith('.json') ? countRecords(name, entry.data) : null
    tables.push({
      path: name,
      label: KNOWN_TABLES[name]?.label ?? '缓存',
      records,
      bytes: entry.data.length,
    })
  }
  return {
    stores: entries.size > 0 ? 1 : 0,
    tables: tables.length,
    records: tables.reduce((sum, table) => sum + (table.records ?? 0), 0),
    uncounted: tables.filter((table) => table.records === null).length,
    resources: { ...resources, total: resources.images + resources.videos + resources.files },
    tableList: tables,
  }
}

/**
 * 只读地校验一份归档 → `{ manifest, archive, counts, contents }`（`archive: { path, bytes }` 是界面要显示的那一行）。
 *
 * @param {string} archivePath
 * @param {{ expectAccount?: string }} [options]
 */
export async function inspectBackup(archivePath, { expectAccount } = {}) {
  const { file, size, tar } = readArchive(archivePath)
  const checked = verify(file, size, tar, { expectAccount })
  return {
    manifest: checked.manifest,
    archive: checked.archive,
    counts: { ...checked.manifest.counts },
    contents: describeContents(checked.entries),
  }
}

// ---------------------------------------------------------------------------
// 载入
// ---------------------------------------------------------------------------

/** 目标里那份文件的形状：不存在 / 普通文件 / 别的东西（目录、符号链接）。 */
function existingKind(file) {
  try {
    const info = lstatSync(file)
    if (info.isSymbolicLink()) return 'link'
    if (info.isFile()) return 'file'
    return 'other'
  } catch {
    return 'none'
  }
}

/** 写一个文件：临时文件 + 改名；目录按需建出来。 */
function writeInto(root, name, data) {
  const full = inside(root, join(root, ...name.split('/')), name)
  mkdirSync(resolve(full, '..'), { recursive: true })
  const tmp = `${full}.${process.pid}.${Date.now()}.tmp`
  try {
    writeFileSync(tmp, data)
    renameSync(tmp, full)
  } catch (err) {
    rmSync(tmp, { force: true })
    throw failure(
      'backup_write_failed',
      `写不进目标目录（${err?.code ?? '未知原因'}）：${full}`,
      '检查磁盘剩余空间与目录权限，再试一次。',
    )
  }
  return full
}

/**
 * 载入一份归档，**结论自己说得清**（评审 C1）。
 *
 * 生产路径上「载入」的目标目录（`backupDirFor(account)`）与「创建」的来源目录是**同一个**，
 * 于是「今天做的备份 → 现在载回当前账号」每个文件都是 `existed`，`added: 0`——什么都没发生。
 * 更糟的是「清掉缓存、再载一份旧备份」：新写进去几个，没被删的那些**留在旧版本上**，也没人说。
 * 所以这里不只回三个数，还回：
 *
 * - `outcome`：`restored`（真写进去东西）/ `unchanged`（一个都没新增——这句话必须说出来）/
 *   `noop`（归档里什么也没有）；
 * - `message`：一句中文，页面**原样**画上去，不自己拼；
 * - `newer`：目标里比这份备份**新**的文件数（按 mtime 与 `manifest.createdAt` 比）——
 *   那些文件不会被覆盖（语义仍然是「不覆盖」），但「你手里这份比本地旧」这件事要数出来；
 * - `leftAlone`：这次**没碰**的东西（这份备份不含媒体时，目标里现有的媒体）。
 *
 * @param {object} options
 * @param {string} options.archivePath
 * @param {string} options.account 现在选的是哪个号（与清单逐字比对）
 * @param {string} options.dir 载入到哪个目录（生产路径是 `liveCacheDir(account)`）
 * @returns {Promise<{ outcome: string, message: string, added: number, existed: number,
 *   newer: number, leftAlone: number, skipped: number,
 *   restored: Array<{ name: string, state: 'added'|'existed', bytes: number }>,
 *   leftAloneFiles: string[], leftAloneReasons: Record<string, number>,
 *   skippedFiles: string[], skippedReasons: Record<string, number> }>}
 */
export async function loadBackup({ archivePath, account, dir } = {}) {
  const who = assertAccount(account)
  if (typeof dir !== 'string' || !dir) {
    throw badArgs(`载入到哪个目录没给（dir）：收到 ${String(dir)}`, '从这一页点「载入」。')
  }
  const { file, size, tar } = readArchive(archivePath)
  // `expectAccount` 在这里就是那一道：别的号的备份**在动磁盘之前**就拒。
  const checked = verify(file, size, tar, { expectAccount: who })
  const root = resolve(dir)

  let targetKind = 'none'
  try {
    targetKind = statSync(root).isDirectory() ? 'dir' : 'other'
  } catch {
    targetKind = 'none'
  }
  if (targetKind === 'other') {
    throw failure('bad_args', `目标不是目录：${root}`, '这个位置被一个同名的文件占着；换一个目录。')
  }

  /**
   * 这份备份是什么时候做的（毫秒）；清单里没有可用时间就是 `null`（不假装知道）。
   *
   * 目标里那份文件的 mtime **严格晚于**这个时刻，才算「比备份新」。为什么不用「留一点余量」：
   * 「创建 → 立刻载回自己」这个最常见的路径里，文件的 mtime 比 `createdAt` 晚几毫秒，
   * 而那**根本不是**「后来改过的更新版本」——它就是我们刚刚打进所以一份一模一样的文件。
   * 要求「严格更晚」正好也把这一种排除掉。
   */
  const madeAt = Date.parse(String(checked.manifest.createdAt ?? ''))
  const madeMs = Number.isFinite(madeAt) ? madeAt : null

  const restored = []
  const written = []
  let added = 0
  let existed = 0
  let newer = 0
  try {
    for (const [name, entry] of checked.entries) {
      const full = inside(root, join(root, ...name.split('/')), name)
      const kind = existingKind(full)
      if (kind === 'file') {
        // 已经有同名文件：算「已存在」，**原样不动**（本地缓存可能比备份更新）。
        existed += 1
        // 「比这份备份新」要数出来：用户以为自己回到了备份那一刻，其实这几个文件还停在后来。
        if (madeMs !== null && mtimeOf(full) > madeMs) newer += 1
        restored.push({ name, state: 'existed', bytes: entry.data.length })
        continue
      }
      if (kind === 'link') {
        throw failure(
          'backup_path_escape',
          `目标目录里「${name}」是一个符号链接，载入不会穿过它写文件`,
          '把那个链接删掉（或者换成真的目录）再载入。',
        )
      }
      if (kind === 'other') {
        throw failure(
          'backup_write_failed',
          `目标目录里「${name}」被一个同名的目录占着，写不进去`,
          '把那个目录改名或删掉，再载入一次。',
        )
      }
      writeInto(root, name, entry.data)
      written.push(full)
      added += 1
      restored.push({ name, state: 'added', bytes: entry.data.length })
    }
  } catch (err) {
    // 半截载入比没载入更糟：把这一次**已经**写进去的新文件删掉，目标回到载入之前。
    for (const full of written) {
      try {
        rmSync(full, { force: true })
      } catch {
        // 删不掉就留着；错误里已经说了这份载入失败，不会假装成功。
      }
    }
    throw err
  }

  // `leftAlone`：这次**没碰**的东西——这份备份不含媒体时，目标里现有的那些媒体。
  // （以前这里叫 `skipped`，但 `skipped` 的口径是「归档里跳过了几条」，两件事被一个数借去
  // 用，`added + existed + skipped` 就加不出条目数了——评审 C6。）
  const leftAloneFiles = []
  const partial = Array.isArray(checked.manifest.resourceKinds)
    ? RESOURCE_KINDS.filter((kind) => !checked.manifest.resourceKinds.includes(kind))
    : []
  const partialMedia = checked.manifest.includesMedia === true && partial.length > 0
  if (checked.manifest.includesMedia === false) {
    for (const name of existingMedia(root)) leftAloneFiles.push(name)
  } else if (partialMedia) {
    for (const name of existingMedia(root)) {
      if (!checked.entries.has(name) && partial.includes(resourceKindOf(name))) leftAloneFiles.push(name)
    }
  }
  const leftAlone = leftAloneFiles.length
  const leftReason = partialMedia ? '这份备份不含这几类媒体' : '这份备份不含媒体'
  const leftAloneReasons = leftAlone > 0 ? { [leftReason]: leftAlone } : {}

  // 这份归档**本来就没有**、所以什么也没动的东西：我们的归档不跳条目，所以这里恒为 0；
  // 字段留着（页面照抄，口径与 `leftAlone` 分开）。
  const skippedFiles = []
  const skipped = skippedFiles.length
  const skippedReasons = {}

  const outcome = added > 0 ? 'restored' : (restored.length > 0 ? 'unchanged' : 'noop')
  return {
    outcome,
    message: loadMessage({ outcome, added, existed, newer, leftAlone, leftReason, madeAt: checked.manifest.createdAt }),
    added,
    existed,
    newer,
    leftAlone,
    skipped,
    restored,
    leftAloneFiles,
    leftAloneReasons,
    skippedFiles,
    skippedReasons,
  }
}

/** 一个文件的 mtime（毫秒）；读不到就算 0（不把「读不出」当成「更新」）。 */
function mtimeOf(file) {
  try {
    return Number(statSync(file).mtimeMs) || 0
  } catch {
    return 0
  }
}

/** 载入结论的那一句话（页面原样画，不自己拼）。 */
function loadMessage({ outcome, added, existed, newer, leftAlone, leftReason, madeAt }) {
  const when = typeof madeAt === 'string' && !Number.isNaN(Date.parse(madeAt)) ? madeAt : ''
  const parts = []
  if (outcome === 'noop') {
    parts.push('这份备份里没有可载入的文件。')
  } else if (outcome === 'unchanged') {
    // **added: 0 必须说出来**：以前这里静默「成功」，载入什么也没做。
    parts.push(`什么都没变：这份备份里的 ${existed} 个文件已经在里面了（载入不覆盖本地文件，`
      + '本地可能比备份新）。')
  } else {
    parts.push(`载入了 ${added} 个文件${existed > 0 ? `；另外 ${existed} 个已经在里面、原样没动` : ''}。`)
  }
  if (newer > 0) {
    parts.push(`有 ${newer} 个文件比这份备份新，按规矩没有覆盖——它们还是后来的版本${when ? `（这份备份是 ${when} 做的）` : ''}。`)
  }
  if (leftAlone > 0) {
    parts.push(`${leftReason}：目标里现有的 ${leftAlone} 个媒体文件这次没动，也还在。`)
  }
  return parts.join('')
}

/** 目标目录里现有的媒体文件（相对路径），给 `leftAlone` 用。 */
function existingMedia(root) {
  const dir = join(root, MEDIA_DIR)
  if (!existsSync(dir)) return []
  const out = []
  const walk = (current, prefix) => {
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const rel = `${prefix}/${entry.name}`
      if (entry.isDirectory()) walk(join(current, entry.name), rel)
      else if (entry.isFile()) out.push(`${MEDIA_DIR}${rel}`)
    }
  }
  walk(dir, '')
  return out.sort()
}

/** 供界面显示：归档文件本身多大、在哪。 */
export function describeArchive(archivePath) {
  try {
    const info = statSync(resolve(String(archivePath)))
    return { path: resolve(String(archivePath)), bytes: Number(info.size), exists: info.isFile() }
  } catch {
    return { path: String(archivePath ?? ''), bytes: 0, exists: false }
  }
}

// ---------------------------------------------------------------------------
// 任务：与 `export.js` 的任务中心**同一个形状**（跑着 / 做完 / 取消 / 失败，没有第五种）
// ---------------------------------------------------------------------------

/**
 * 建一个备份任务中心。
 *
 * 为什么不是「一条 op 等它跑完」：含媒体的备份要写几百 MB，HTTP 那边会超时，页面也看不到
 * 任何东西。所以与导出页同一条分工——`start()` **立刻**返回 `taskId`，真干活在后台，
 * 页面轮询 `status` / `list`。
 *
 * 「做完」同样不是自己说的：`createBackup` 在收尾时**重量一遍**磁盘（见上面 `createBackup`
 * 的注释），这里再登记 `archiveBytes`——页面照抄，不自己编。
 *
 * @param {object} [options]
 * @param {string} [options.outDir] 只给测试：固定归档落哪
 * @param {() => number} [options.now] 只给测试：固定时钟
 * @param {(line: string) => void} [options.log]
 */
export function backupTask({ outDir, now, log } = {}) {
  const say = typeof log === 'function' ? log : () => {}
  const clock = typeof now === 'function' ? now : () => Date.now()
  const tasks = new Map()
  let nextId = 1
  /** 做完之后还要复核的任务（与 `export.js` 的 `doneTasks` 同一条理由）。 */
  const doneTasks = new Set()

  function view(task) {
    return {
      id: task.id,
      account: task.account,
      kind: task.kind,
      includeMedia: task.includeMedia === true,
      resourceKinds: task.resourceKinds,
      archivePath: task.archivePath,
      sourceDir: task.sourceDir,
      state: task.state,
      createdAt: task.createdAt,
      finishedAt: task.finishedAt,
      progress: { ...task.progress },
      archiveBytes: task.archiveBytes,
      manifest: task.manifest ? { ...task.manifest, counts: { ...task.manifest.counts } } : null,
      contents: task.contents ?? null,
      result: task.result ? { ...task.result } : null,
      error: task.error
        ? { code: task.error.code, detail: task.error.message, suggestion: task.error.suggestion ?? '' }
        : null,
    }
  }

  /**
   * 进度回调 → 任务上的 `progress`（页面只照抄这四个数，不自己估算）。
   *
   * **取消之后一次都不许再写**：`state` 说「已取消」、`progress.phase` 却还在 `verify` / `done`，
   * 就是界面自己跟自己打架（评审 C3 实测到过）。
   *
   * 这里有两道闸，**各自就够用**，留着是因为它们防的是不同的东西：
   *  1. `createBackup` 的 `shouldStop()`：取消之后它**根本不再发回调**（取消之后就不会有迟到的那次）；
   *  2. 这个 `state !== 'running'` 判断：万一还有回调从别的路径进来（`load` 的任务、
   *     将来新增的阶段），也不会把已取消任务的那一格改回去。
   * 单看「拆掉第 2 道」所有用例仍然全绿——**那是诚实的**：在这一版里第 1 道已经把回调拦死了。
   * 留着它不是因为有用例盯着，是因为它是一句「不变量」的兜底，而不是随手写的多余判断。
   */
  function track(task, step) {
    if (!step || typeof step !== 'object') return
    if (task.state !== 'running') return
    task.progress = {
      phase: String(step.phase ?? task.progress.phase),
      done: Number(step.done) || 0,
      total: Number(step.total) || 0,
      bytes: Number(step.bytes) || 0,
    }
  }

  /** 失败：码与建议都要能让人知道下一步做什么。 */
  function fail(task, err) {
    task.state = 'failed'
    task.finishedAt = clock()
    task.error = {
      code: typeof err?.code === 'string' && err.code ? err.code : 'backup_failed',
      message: String(err?.message ?? err),
      suggestion: typeof err?.suggestion === 'string' ? err.suggestion : '',
    }
    say(`备份任务 ${task.id} 失败（${task.error.code}）：${task.error.message}`)
  }

  async function runCreate(task, { dir, includeMedia }) {
    try {
      const { archivePath, manifest, contents } = await createBackup({
        dir,
        account: task.account,
        includeMedia,
        outDir: typeof outDir === 'string' && outDir ? outDir : undefined,
        onProgress: (step) => track(task, step),
        // 取消信号：`createBackup` 每块让出之前问一次，`true` 就当场停手（不写盘、不留归档）。
        shouldStop: () => task.state === 'cancelled',
      })
      if (task.state === 'cancelled') {
        // 取消之后才写完的那一份：删掉。不留一份「看着完整」的归档在目录里。
        rmSync(archivePath, { force: true })
        say(`备份任务 ${task.id} 已取消，丢弃迟到的归档：${archivePath}`)
        return
      }
      const described = describeArchive(archivePath)
      if (!described.exists || described.bytes <= 0) {
        throw failure('backup_write_failed', `收尾时这份归档不见了或空了：${archivePath}`, '重新做一份备份。')
      }
      task.archivePath = archivePath
      task.archiveBytes = described.bytes
      task.manifest = manifest
      task.contents = contents
      task.state = 'done'
      task.finishedAt = clock()
      doneTasks.add(task.id)
      say(`备份完成：${archivePath}（${described.bytes} 字节）`)
    } catch (err) {
      // 取消是「用户让停」，不是失败：结论留在 `cancelled`，不写 `error`。
      if (task.state === 'cancelled' || err?.code === 'backup_cancelled') return
      fail(task, err)
    }
  }

  async function runLoad(task, { archivePath, dir }) {
    try {
      const result = await loadBackup({ archivePath, account: task.account, dir })
      task.result = result
      const handled = result.added + result.existed
      const phase = result.outcome === 'unchanged' ? 'unchanged' : 'done'
      task.progress = { phase, done: handled, total: handled, bytes: 0 }
      task.state = 'done'
      task.finishedAt = clock()
      say(`载入完成：新增 ${result.added} / 已存在 ${result.existed} / 留下没动 ${result.leftAlone}`
        + `${result.outcome === 'unchanged' ? '（什么都没变）' : ''}`)
    } catch (err) {
      fail(task, err)
    }
  }

  function make(account, kind, fields) {
    const task = {
      id: `backup-${nextId}`,
      account,
      kind,
      includeMedia: fields.includeMedia === true,
      resourceKinds: fields.resourceKinds ?? [],
      sourceDir: fields.sourceDir ?? null,
      archivePath: fields.archivePath ?? null,
      state: 'running',
      createdAt: clock(),
      finishedAt: null,
      progress: { phase: 'queued', done: 0, total: 0, bytes: 0 },
      archiveBytes: null,
      manifest: null,
      result: null,
      error: null,
    }
    nextId += 1
    tasks.set(task.id, task)
    return task
  }

  /**
   * 交一个「创建备份」任务 → `taskId`。
   * **参数在这里就校验**（账号必填、`includeMedia` 只认真布尔）：一条注定失败的活不该
   * 交出去再让用户在任务中心里发现——那一步在 `createBackup` 里抛，这里先同步跑一遍。
   */
  function startCreate(account, { dir, includeMedia } = {}) {
    assertAccount(account)
    const choice = mediaChoice(includeMedia)
    if (typeof dir !== 'string' || !dir) throw badArgs('要备份哪个目录没给（dir）', '从这一页点「创建备份」。')
    const resourceKinds = RESOURCE_KINDS.filter((kind) => choice[kind])
    // 目录在这里就核一次「在不在它该在的地方」的**形状**：真正读不到由任务自己判（`backup_empty`）。
    const task = make(account, 'create', {
      includeMedia: resourceKinds.length > 0,
      resourceKinds,
      sourceDir: resolve(dir),
    })
    // `runCreate` 的第一件事就是 `await createBackup(...)`：它在读第一个文件之前先让出一次
    // （见 `createBackup` 的 `breathe`），所以这里返回时任务**一定**还是 `running`。
    void runCreate(task, { dir, includeMedia: typeof includeMedia === 'object' ? choice : task.includeMedia })
    return task.id
  }

  /** 交一个「载入备份」任务 → `taskId`。账号不匹配之类的会在后台判并记为 `failed`。 */
  function startLoad(account, { archivePath, dir } = {}) {
    assertAccount(account)
    if (typeof archivePath !== 'string' || !archivePath) throw badArgs('要载入哪一份备份没给（archivePath）', '从列表里选一份。')
    if (typeof dir !== 'string' || !dir) throw badArgs('载入到哪个目录没给（dir）', '从这一页点「载入」。')
    const task = make(account, 'load', { archivePath, sourceDir: resolve(dir) })
    void runLoad(task, { archivePath, dir })
    return task.id
  }

  /**
   * `done` 是**现在**还在：归档事后被删 / 被截成 0 字节，这里不能再报 `done`——那就是对着
   * 一份已经不在的备份说完成（与 `export.js` 的 `confirmDone` 同一条规矩）。
   */
  function confirmDone(task) {
    if (!doneTasks.has(task.id) || task.state !== 'done' || task.kind !== 'create') return
    const size = describeArchive(task.archivePath)
    if (size.exists && size.bytes > 0) return
    doneTasks.delete(task.id)
    task.state = 'failed'
    task.finishedAt = clock()
    task.error = {
      code: 'backup_write_failed',
      message: `备份之后这份归档不见了或空了：${task.archivePath}`,
      suggestion: '备份目录可能被清理或被同步盘挪走了。重新做一份备份。',
    }
  }

  function status(taskId) {
    if (typeof taskId !== 'string' || !tasks.has(taskId)) return null
    const task = tasks.get(taskId)
    confirmDone(task)
    return view(task)
  }

  /**
   * 取消。**已经做完的不改结论**（返回那一份）；没做完的停在 `cancelled`——
   * `cancel()` 之后这里是 `cancelled`，**不会**过一会儿悄悄变成 `done`（与 `export.js` 同一条）。
   *
   * 取消那一刻把 `progress.phase` 钉成 `cancelled`：后台哪怕还有一两个回调在飞，`track()` 也会
   * 直接丢掉（见那里），于是 `state` 与 `progress` 不再互相打架。
   */
  function cancel(taskId) {
    if (typeof taskId !== 'string' || !tasks.has(taskId)) {
      throw badArgs(`没有这个备份任务：${String(taskId)}`, '刷新页面后再试。')
    }
    const task = tasks.get(taskId)
    if (task.state === 'running') {
      task.state = 'cancelled'
      task.finishedAt = clock()
      // 已经读到的进度留着（不是抹掉），只把「正在做什么」那一格换成取消。
      task.progress = { ...task.progress, phase: 'cancelled' }
      say(`备份任务 ${task.id} 已取消`)
    }
    return view(task)
  }

  function list() {
    const all = [...tasks.values()]
    for (const task of all) confirmDone(task)
    return all.reverse().map(view)
  }

  return { startCreate, startLoad, status, cancel, list }
}

/** 这个账号的缓存目录（生产路径**只**在这里拼一次，与 `cache.js` 的 `dirFor` 同一个位置）。 */
export function backupDirFor(account) {
  return liveCacheDir(assertAccount(account))
}

/**
 * 备份页的目录清单：数据源（该账号的缓存目录）与备份目录里已有的该账号归档（最新在前）。
 * 只看文件名与大小，不解包；真正的校验留给 `inspectBackup`。
 */
export function backupCatalog(account, { outDir } = {}) {
  const sourceDir = backupDirFor(account)
  const archiveDir = typeof outDir === 'string' && outDir ? resolve(outDir) : liveExportRoot()
  let names = []
  try {
    names = readdirSync(archiveDir)
  } catch (err) {
    if (err?.code !== 'ENOENT') {
      throw failure('backup_read_failed', `读不了备份目录（${err?.code ?? '未知原因'}）：${archiveDir}`, '确认这个目录可以访问，再试一次。')
    }
  }
  const prefix = `live-backup-${fileSafe(account)}-`
  const archives = names
    .filter((name) => isBackupArchiveName(name) && name.startsWith(prefix) && name.length === prefix.length + 22)
    .map((name) => {
      const path = join(archiveDir, name)
      try {
        const info = lstatSync(path)
        if (!info.isFile()) return null
        return { name, path, bytes: Number(info.size) || 0, modifiedAt: new Date(info.mtimeMs).toISOString() }
      } catch {
        return null
      }
    })
    .filter(Boolean)
    .sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0))
  return { account, sourceDir, archiveDir, archives }
}

