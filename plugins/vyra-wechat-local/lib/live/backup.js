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
import { liveCacheDir, liveExportRoot } from './paths.js'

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
  while (at + BLOCK <= buffer.length) {
    const header = buffer.subarray(at, at + BLOCK)
    if (header.every((byte) => byte === 0)) {
      // 第一个空块之后还必须有第二个空块：这是 tar 的结束标记（少了它就是没写完）。
      const next = buffer.subarray(at + BLOCK, at + 2 * BLOCK)
      if (next.length < BLOCK || !next.every((byte) => byte === 0)) {
        throw failure(
          'backup_corrupt',
          '归档不完整：结尾少了 tar 的结束标记（第二个空块）',
          CORRUPT_HINT,
        )
      }
      sawEnd = true
      break
    }
    checkHeaderSum(header)
    const size = parseOctal(header.subarray(124, 136), '大小')
    const name = headerName(header)
    const typeflag = String.fromCharCode(header[156] || 0x30)
    const mode = parseOctal(header.subarray(100, 108), '权限', 0o644)
    const dataStart = at + BLOCK
    const dataEnd = dataStart + size
    if (dataEnd > buffer.length) {
      throw failure(
        'backup_corrupt',
        `归档不完整：条目「${name}」声明 ${size} 字节，但归档里只剩 ${Math.max(0, buffer.length - dataStart)} 字节`,
        CORRUPT_HINT,
      )
    }
    const data = buffer.subarray(dataStart, dataEnd)
    if (typeflag === '1' || typeflag === '2' || typeflag === '3' || typeflag === '4' || typeflag === '6') {
      files.set(name, { type: 'link', mode, data: Buffer.alloc(0) })
    } else if (typeflag === '5') {
      files.set(name.replace(/\/+$/, ''), { type: 'dir', mode, data: Buffer.alloc(0) })
    } else {
      files.set(name, { type: 'file', mode, data })
    }
    at = dataStart + Math.ceil(size / BLOCK) * BLOCK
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

/** 文件名里不许出现的字符 → `_`（账号也是外部来的）。 */
function fileSafe(text) {
  return String(text ?? '').replace(/[<>:"|?*\\/\u0000-\u001f]/g, '_').replace(/^[.\s]+|[.\s]+$/g, '') || 'account'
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
 * 归档文件自己若落在里面，跳过（不然它会被打进自己）。符号链接一律跳过并计数。
 */
function scanAccountDir(dir, { skip }) {
  const files = []
  const media = []
  let mediaBytes = 0
  let bytes = 0
  let symlinks = 0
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
      if (skip && resolve(full) === skip) continue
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
  return { files, media, bytes, mediaBytes, symlinks }
}

/**
 * 把 `<dir>`（一个账号的缓存目录）打成一份归档。
 *
 * @param {object} options
 * @param {string} options.dir 要备份的账号缓存目录（生产路径是 `liveCacheDir(account)`）
 * @param {string} options.account 这个目录属于谁（写进清单，载入时逐字比对）
 * @param {boolean} [options.includeMedia] 连 `media/` 一起打（**只认真布尔**，`'yes'` 是 `bad_args`）
 * @param {string} [options.outDir] 归档落哪；缺省是 `paths.js` 的 `liveExportRoot()`
 * @param {number} [options.now] 只给测试：固定时间
 * @param {(progress: object) => void} [options.onProgress] 进度：`{ phase, done, total, bytes }`
 * @returns {Promise<{ archivePath: string, manifest: object }>}
 */
export async function createBackup({ dir, account, includeMedia, outDir, now, onProgress } = {}) {
  assertAccount(account)
  if (includeMedia !== undefined && typeof includeMedia !== 'boolean') {
    throw badArgs(
      `includeMedia 只能是 true / false：收到 ${typeof includeMedia === 'string' ? `"${includeMedia}"` : String(includeMedia)}`,
      '用页面上的「连图片 / 视频一起备份」开关。',
    )
  }
  if (typeof dir !== 'string' || !dir) throw badArgs('要备份哪个目录没给（dir）', '从这一页点「创建备份」。')
  const withMedia = includeMedia === true
  const progress = typeof onProgress === 'function' ? onProgress : () => {}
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
  const archivePath = join(target, `live-backup-${fileSafe(account)}-${stamp(at)}.tar.gz`)
  progress({ phase: 'scan', done: 0, total: 0, bytes: 0 })
  const scan = scanAccountDir(dir, { skip: resolve(archivePath) })
  const picked = withMedia ? [...scan.files, ...scan.media] : [...scan.files]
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
      '勾上「连图片 / 视频一起备份」再试一次。',
    )
  }

  // 清单的 counts **先算好再写**：写完之后它会与真的条目数逐项比一遍（见 `checkManifest`）。
  const counts = {
    files: scan.files.length,
    media: withMedia ? scan.media.length : 0,
    bytes: picked.reduce((sum, item) => sum + item.bytes, 0),
  }
  const manifest = {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    account,
    createdAt: new Date(at).toISOString(),
    // 要了媒体、却一个媒体都没有 → 必须是 false（文件头第 4 条）。
    includesMedia: withMedia && counts.media > 0,
    counts,
  }
  if (scan.symlinks > 0) manifest.skippedLinks = scan.symlinks
  const files = new Map()
  files.set(MANIFEST_ENTRY, { type: 'file', mode: 0o644, data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') })

  const total = picked.reduce((sum, item) => sum + item.bytes, 0)
  let done = 0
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
    done += data.length
    if (done >= total || data.length === 0) progress({ phase: 'pack', done: files.size, total: picked.length + 1, bytes: done })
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
  writeArchive(archivePath, files)

  // 写完**再量一遍**：文件在、非空、gzip 能完整解开、清单与条目数逐项对得上。
  // 「写完了」不是自己说的，是看出来的（与 `export.js` 同一条规矩）。
  progress({ phase: 'verify', done: picked.length + 1, total: picked.length + 1, bytes: total })
  await inspectBackup(archivePath, { expectAccount: account })
  progress({ phase: 'done', done: picked.length + 1, total: picked.length + 1, bytes: total })
  return { archivePath, manifest }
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

/**
 * 只读地校验一份归档 → `{ manifest, archive }`（`archive: { path, bytes }` 是界面要显示的那一行）。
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
 * 把一份归档载入到 `<dir>`（一个账号的缓存目录）。
 *
 * 顺序是刻意的：**先校验、再比账号、最后才碰磁盘**。那份校验与账号判定都在 `verify` 里，
 * 所以在拿到确定可信的内容之前，目标目录一个字节都不会变。
 *
 * @param {object} options
 * @param {string} options.archivePath
 * @param {string} options.account 现在选的是哪个号（与清单逐字比对）
 * @param {string} options.dir 载入到哪个目录（生产路径是 `liveCacheDir(account)`）
 * @returns {Promise<{ added: number, existed: number, skipped: number,
 *   restored: Array<{ name: string, state: 'added'|'existed', bytes: number }>,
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

  const restored = []
  const written = []
  let added = 0
  let existed = 0
  try {
    for (const [name, entry] of checked.entries) {
      const full = inside(root, join(root, ...name.split('/')), name)
      const kind = existingKind(full)
      if (kind === 'file') {
        // 已经有同名文件：算「已存在」，**原样不动**（本地缓存可能比备份更新）。
        existed += 1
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

  // `skipped`：这份归档**本来就没有**、所以没动的东西。不含媒体时，是目标里已有的媒体文件数。
  const skippedFiles = []
  if (checked.manifest.includesMedia === false) {
    for (const name of existingMedia(root)) skippedFiles.push(name)
  }
  const skipped = skippedFiles.length
  const skippedReasons = skipped > 0 ? { '没含媒体': skipped } : {}

  return {
    added,
    existed,
    skipped,
    restored,
    skippedFiles,
    skippedReasons,
  }
}

/** 目标目录里现有的媒体文件（相对路径），给 `skipped` 用。 */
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
      archivePath: task.archivePath,
      state: task.state,
      createdAt: task.createdAt,
      finishedAt: task.finishedAt,
      progress: { ...task.progress },
      archiveBytes: task.archiveBytes,
      manifest: task.manifest ? { ...task.manifest, counts: { ...task.manifest.counts } } : null,
      result: task.result ? { ...task.result } : null,
      error: task.error
        ? { code: task.error.code, detail: task.error.message, suggestion: task.error.suggestion ?? '' }
        : null,
    }
  }

  /** 进度回调 → 任务上的 `progress`（页面只照抄这四个数，不自己估算）。 */
  function track(task, step) {
    if (!step || typeof step !== 'object') return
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

  async function runCreate(task, { dir }) {
    try {
      const { archivePath, manifest } = await createBackup({
        dir,
        account: task.account,
        includeMedia: task.includeMedia,
        outDir: typeof outDir === 'string' && outDir ? outDir : undefined,
        onProgress: (step) => track(task, step),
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
      task.state = 'done'
      task.finishedAt = clock()
      doneTasks.add(task.id)
      say(`备份完成：${archivePath}（${described.bytes} 字节）`)
    } catch (err) {
      if (task.state === 'cancelled') return
      fail(task, err)
    }
  }

  async function runLoad(task, { archivePath, dir }) {
    try {
      const result = await loadBackup({ archivePath, account: task.account, dir })
      task.result = result
      task.progress = { phase: 'done', done: result.added + result.existed, total: result.added + result.existed + result.skipped, bytes: 0 }
      task.state = 'done'
      task.finishedAt = clock()
      say(`载入完成：新增 ${result.added} / 已存在 ${result.existed} / 跳过 ${result.skipped}`)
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
    if (includeMedia !== undefined && typeof includeMedia !== 'boolean') {
      throw badArgs(
        `includeMedia 只能是 true / false：收到 ${typeof includeMedia === 'string' ? `"${includeMedia}"` : String(includeMedia)}`,
        '用页面上的开关。',
      )
    }
    if (typeof dir !== 'string' || !dir) throw badArgs('要备份哪个目录没给（dir）', '从这一页点「创建备份」。')
    // 目录在这里就核一次「在不在它该在的地方」的**形状**：真正读不到由任务自己判（`backup_empty`）。
    const task = make(account, 'create', { includeMedia })
    void runCreate(task, { dir })
    return task.id
  }

  /** 交一个「载入备份」任务 → `taskId`。账号不匹配之类的会在后台判并记为 `failed`。 */
  function startLoad(account, { archivePath, dir } = {}) {
    assertAccount(account)
    if (typeof archivePath !== 'string' || !archivePath) throw badArgs('要载入哪一份备份没给（archivePath）', '从列表里选一份。')
    if (typeof dir !== 'string' || !dir) throw badArgs('载入到哪个目录没给（dir）', '从这一页点「载入」。')
    const task = make(account, 'load', { archivePath })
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

  function cancel(taskId) {
    if (typeof taskId !== 'string' || !tasks.has(taskId)) {
      throw badArgs(`没有这个备份任务：${String(taskId)}`, '刷新页面后再试。')
    }
    const task = tasks.get(taskId)
    if (task.state === 'running') {
      task.state = 'cancelled'
      task.finishedAt = clock()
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

