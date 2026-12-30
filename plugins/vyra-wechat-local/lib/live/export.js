// `lib/live/export.js` —— 导出页（`/export`）那一半：**任务中心**。
//
// 形状（简报钉死的）：`exportTask({ sidecar, cache, log })` →
// `{ start(account, { talkers, format, media }) → taskId, status(taskId), cancel(taskId), list() }`。
//
// ## 「做完了」不是自己说的，是**看出来的**
//
// 这个项目被「什么都没写、却报成功」咬过一次。所以侧车回来说 `ok: true` 在这里**不算完**：
// 每一份产物都要落到磁盘上再**量一遍**——文件在不在、是不是一个真文件、字节数是不是大于 0、
// 是不是等于侧车自报的那个数。量不过就是 `failed`，带着能看懂的 `detail`，不是 `done`。
// 证据留在任务的 `files` 里（每一份的路径 / 字节数 / 会话名），页面与这份报告都看它。
//
// 侧车那一半见过的两种「看起来成功」的坑，这一层都得兜住：
//   - `format` 认不出时 `exportcore.export_chat` **悄悄退回 md**（`fmt = format if format in
//     _FORMATS else "md"`）→ 先按白名单拦下，`:format` 对不上就判失败；
//   - PDF 找不到浏览器时它**不报错**，而是落一份同内容的 `chat.html` 并把原因塞在
//     `pdf_error` 里 → 交付文件是 `chat.html` 就判失败，原因原话带上。
//
// ## 取消：迟到的那一份产物不留
//
// `sidecar.js` 的取消只是不再等回包，**侧车那边还在写**。所以取消之后侧车的回包若还是来了，
// 我们把这次写出来的东西**量完再删掉**（量了才知道删什么），任务停在 `cancelled`，
// 不会出现「取消了，但目录里躺着一份看着完整的文件」。
//
// ## 重启：任务表在内存里，会消失
//
// 简报没有要求持久化，所以**不落盘**：插件/侧车重启后 `list()` 是空的。
// 这不是静默的坑：已经导出的文件还在 `<导出目录>/<会话名>/` 里，页面会明说这一点。
// 要持久化等于给「重启后还能接着取消一个已经不存在的进程」造一份假账，这一期不做。
//
// ## 路径：永远自己拼，且拼完再验一次
//
// 输出目录的**父目录**永远来自 `paths.js` 的 `liveExportRoot()`（Task 14 定稿为
// `~/Documents/微信 Live/`）。会话名 / 关键词来自微信库，谁都能起，所以：
//   1. 只留最后一段（`../../evil` → `evil`）；
//   2. 换掉 Windows 保留字符与控制字符、去掉开头的点与结尾的点/空格、封顶 60 字；
//   3. 保留设备名（`CON` / `NUL` / `COM1` …）加前缀——**不退回时间戳**：退回会让
//      「找不到那次导出」变成 `~导出 20261128` 这种谁也认不出来的名字；
//   4. 交给侧车前用 `inside()` 再核一次：解析后的绝对路径必须**恰好**在导出根里、只多一段；
//   5. 侧车回包里的路径同样过 `inside()`——它指向别处就判失败。
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { SidecarError } from '../sidecar.js'
import { liveExportRoot } from './paths.js'
import { LAYOUT_IDS, readExportSettings } from './export-settings.js'

/** 侧车真认的格式（`exportcore._RENDER` 的键）。白名单只有这一份。 */
export const EXPORT_FORMATS = ['md', 'html', 'json', 'csv', 'pdf']

/** 界面上要列出来的格式：**认与不认都在这里**，不认的标「暂不支持」，不给一个点了会失败的按钮。 */
export const FORMAT_CHOICES = [
  { id: 'md', label: 'Markdown（.md）', supported: true },
  { id: 'html', label: '网页（.html）', supported: true },
  { id: 'json', label: 'JSON（.json）', supported: true },
  { id: 'csv', label: 'CSV（表格）', supported: true },
  { id: 'pdf', label: 'PDF', supported: true },
  { id: 'xlsx', label: 'Excel（.xlsx）', supported: false },
  { id: 'txt', label: '纯文本（.txt）', supported: false },
  { id: 'pgsql', label: 'PGSQL（.sql）', supported: false },
  { id: 'chatlab', label: 'ChatLab', supported: false },
  { id: 'weclone', label: 'WeClone', supported: false },
]

/**
 * 侧车的 `media` 档位（`exportcore.MEDIA_*`）。页面只有两个开关：
 * `includeMedia`（图片）与 `includeFiles`（文件附件），由 `mediaMode()` 折成一个值。
 */
export const MEDIA_MODES = ['none', 'images', 'files', 'all']

/** 一次最多导多少个会话。侧车那边没有上限，这里给一个，免得一次点下去写满磁盘。 */
export const MAX_TALKERS = 200

/** 一个任务记住多少条结果。再多，任务中心的每一行都长成一篇日志。 */
const MAX_RESULTS = 500

/** 导出目录里的两个产出子目录（设计文档 §5.10 的产物结构）。 */
const ASSET_DIR = 'assets'
const FILE_DIR = 'files'

// ---------------------------------------------------------------------------
// 校验：都是「请求方给错了」，抛 `bad_args`
// ---------------------------------------------------------------------------

/** 请求方的问题：`envelopeFromError` 会得 `bad_args`。 */
function badArgs(detail, suggestion) {
  const err = new Error(detail)
  err.code = 'bad_args'
  if (suggestion) err.suggestion = suggestion
  return err
}

/** 给报错用的一句话（`JSON.stringify(NaN)` 是 `"null"`，不能直接拿来当 `detail`）。 */
function describe(value) {
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  if (typeof value === 'number') return Number.isNaN(value) ? 'NaN' : String(value)
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

/**
 * 格式白名单：五个之一原样返回，其余抛 `bad_args`（那句「暂不支持」是给用户看的）。
 *
 * 注意要**先判类型**：`String(null)` 是 `"null"`，不拦的话它会被当成「一个不认识的格式」，
 * 报错里于是出现「null 暂不支持」而不是「没选格式」。
 */
export function assertFormat(format) {
  if (typeof format === 'string' && EXPORT_FORMATS.includes(format)) return format
  const shown = typeof format === 'string' && format ? format : `（没给：${typeof format}）`
  throw badArgs(
    `暂不支持的导出格式：${shown}（现在只支持 ${EXPORT_FORMATS.join(' / ')}）`,
    '从导出页的格式里选一个；标着「暂不支持」的那些要等后续版本。',
  )
}

/**
 * 会话列表：`string[]`，去重、去空、保序；空 / 不是数组 / 超上限一律 `bad_args`。
 * **不猜**「没给就导全部」——那一次点下去可能写几十个目录。
 */
export function assertTalkers(talkers) {
  if (!Array.isArray(talkers)) {
    throw badArgs(
      `要导出哪些会话必须是一个列表：收到 ${describe(talkers)}`,
      '在导出页勾选会话后再点导出。',
    )
  }
  const seen = new Set()
  const out = []
  for (const raw of talkers) {
    if (typeof raw !== 'string') {
      throw badArgs(`会话列表里有不是字符串的项：${describe(raw)}`, '重新勾选一次会话。')
    }
    const talker = raw.trim()
    if (!talker) continue
    if (seen.has(talker)) continue
    seen.add(talker)
    out.push(talker)
  }
  if (out.length === 0) {
    throw badArgs('一个会话都没有选', '先在导出页勾上要导出的会话（或一整类联系人），再点导出。')
  }
  if (out.length > MAX_TALKERS) {
    throw badArgs(
      `一次最多导出 ${MAX_TALKERS} 个会话：收到 ${out.length} 个`,
      '分几次导；任务中心会一笔一笔记着。',
    )
  }
  return out
}

/**
 * 时间范围：`{ since, until }`（Unix 秒，两边都给才算一个范围）→ 归一化后的同一形状。
 *
 * **必须原样交给侧车**：`export_chat` 收 `since` / `until`（`create_time >= since`、
 * `create_time <= until`，闭区间）。以前这一层收下了却不往下传，于是页面上选「今天」
 * 导出的却是全部历史，而量磁盘全过、任务照报 `done`——**文件是真的，只是不是要的那一份**。
 * 所以这里宁可 `bad_args` 也不「当作没给」。
 *
 * 一个都没给 = 导出全部历史（`{ since: null, until: null }`）。只给一半也是 `bad_args`：
 * 半截范围多半是页面算错了，静默当成「全部」正是要被杜绝的那一种。
 */
export function assertRange({ since, until } = {}) {
  const empty = (value) => value === undefined || value === null
  if (empty(since) && empty(until)) return { since: null, until: null }
  if (empty(since) || empty(until)) {
    throw badArgs(
      `时间范围要两端一起给：since=${describe(since)}，until=${describe(until)}`,
      '在导出页选一个时间范围（或选「全部」），再点导出。',
    )
  }
  for (const [name, value] of [['since', since], ['until', until]]) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw badArgs(
        `${name} 必须是正的 Unix 秒（整数）：收到 ${describe(value)}`,
        '重新选一次时间范围；若反复出现，把这一步反馈给开发者。',
      )
    }
  }
  if (since >= until) {
    throw badArgs(
      `时间范围的起点不能晚于终点：since=${since}，until=${until}`,
      '重新选一次时间范围。',
    )
  }
  return { since, until }
}

/**
 * 媒体档位：认 `media` 字符串（`none` / `images` / `files` / `all`），
 * 也认页面那两个开关（`includeMedia` / `includeFiles`）。认不出就 `bad_args`，
 * **不悄悄降成 `none`**——那会导出一份「图都没了」的文件却没人知道。
 */
export function mediaMode({ media, includeMedia, includeFiles } = {}) {
  if (media !== undefined && media !== null) {
    if (typeof media === 'string' && MEDIA_MODES.includes(media)) return media
    throw badArgs(
      `media 只能是 ${MEDIA_MODES.join(' / ')}：收到 ${describe(media)}`,
      '用页面上的「连图片一起导出」「连文件一起导出」两个开关。',
    )
  }
  const images = includeMedia === true
  const files = includeFiles === true
  if (includeMedia !== undefined && includeMedia !== null && typeof includeMedia !== 'boolean') {
    throw badArgs(`includeMedia 必须是 true / false：收到 ${describe(includeMedia)}`, '用页面上的开关。')
  }
  if (includeFiles !== undefined && includeFiles !== null && typeof includeFiles !== 'boolean') {
    throw badArgs(`includeFiles 必须是 true / false：收到 ${describe(includeFiles)}`, '用页面上的开关。')
  }
  if (images && files) return 'all'
  if (images) return 'images'
  if (files) return 'files'
  return 'none'
}

// ---------------------------------------------------------------------------
// 路径：会话名 → 目录名，且**一定**在导出根里面
// ---------------------------------------------------------------------------

/** Windows 保留设备名：`CON`、`PRN`、`AUX`、`NUL`、`COM1`–`COM9`、`LPT1`–`LPT9`（不分大小写）。 */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

/** 会话名最多多长（整条路径还要给 `<导出根>` 与 `chat.<格式>` 留余量）。 */
const NAME_MAX = 60

/**
 * 微信库里的显示名 → 导出目录下的一段目录名。
 *
 * 规则见文件头。这里**不**用 `segment.js` 的 `sanitizeSegment`：那个会把中文压成 `_`，
 * 而目录名是给人看的（「项目群」要还是「项目群」）。
 *
 * 返回空串是**不可能**的（最差也有「未命名」兜底），但调用方仍要用 `inside()` 核一遍——
 * 中和规则与 `inside()` 是两道门，不互相担保。
 */
export function sessionDirName(name) {
  const raw = typeof name === 'string' ? name : ''
  const last = raw.split(/[\\/]/).pop() ?? ''
  let clean = last
    // 控制字符（含换行、制表）与 Windows 保留字符一起换掉：文件名里它们要么非法、要么会让一行日志断成两行。
    .replace(/[<>:"|?*\u0000-\u001f]/g, '_')
    .replace(/^[.\s]+/, '')
    .replace(/[.\s]+$/, '')
    .slice(0, NAME_MAX)
    .replace(/[.\s]+$/, '')
  // 盘符的冒号已经换成 `_`，这里再兜一次「整段只剩个盘符」的形状（`C:` → `C`）。
  clean = clean.replace(/^([A-Za-z])_$/, '$1')
  if (!clean) clean = '未命名'
  if (RESERVED.test(clean)) clean = `_${clean}`
  // 这里**只做中和**，不判路径：把这一段变成了根里的哪一段，由 `outputDirFor()` 调
  // `inside()` 去核（中和规则与那一道门是两道门，不互相担保）。
  return clean
}

/**
 * 导出根里的一段目录 → 绝对路径。解析后必须**恰好**在根里、且只多一段。
 *
 * 这是防「会话名逃出导出目录」的那道门（`../../evil`、`C:\evil`、`a/b` 都过不去）。
 * 测试里用 `root` 固定一个目录；生产路径**只**调 `liveExportRoot()`。
 */
export function outputDirFor(name, { root } = {}) {
  const base = typeof root === 'string' && root ? root : liveExportRoot()
  return inside(base, sessionDirName(name))
}

/**
 * `/a/b` 与 `/a/b/c`：`c` 在 `b` 里面。解析过的绝对路径，`..` 拦不住就炸。
 *
 * 导出成 `assertInside` 是**故意的**：`outputDirFor()` 是它唯一的调用方，而 `sessionDirName()`
 * 已经把 `..`、分隔符、绝对路径全中和掉了——所以从 `outputDirFor()` 那一侧**永远**喂不到
 * 「逃出根」的形状，这一道门也就永远走不到。没有直接测试的话，整条判定删掉都没人发现
 * （评审的 M4 就是这么活下来的）。这里把它露出来，让测试**直接**拿一段已经解析过的路径来打。
 */
export function assertInside(root, segment) {
  return inside(root, segment)
}

function inside(root, segment) {
  const base = resolve(root)
  const full = resolve(join(base, segment))
  const rel = relative(base, full)
  if (!rel || isAbsolute(rel) || rel.split(/[\\/]/).some((part) => part === '..' || part === '.')) {
    throw badArgs(
      `导出目录名算不出一个安全的位置：${describe(segment)}`,
      '换一个会话名或关键词再导；若反复出现，说明这个名字里有不能进路径的字符。',
    )
  }
  return full
}

/** `child` 是不是 `parent`（或它下面）。两边都先 `resolve`，`..` 就骗不过去。 */
function isInside(parent, child) {
  const base = resolve(parent)
  const full = resolve(child)
  if (base === full) return true
  const rel = relative(base, full)
  return !!rel && !isAbsolute(rel) && !rel.split(/[\\/]/).some((part) => part === '..')
}

// ---------------------------------------------------------------------------
// 任务
// ---------------------------------------------------------------------------

/** 任务状态：跑起来了 / 真的做完了 / 被取消 / 失败。没有第五种。 */
export const TASK_STATES = ['running', 'done', 'cancelled', 'failed']

/** 一份产物的体积：不存在 / 不是文件 / 0 字节都如实说。 */
function measure(file) {
  try {
    const info = statSync(file)
    if (!info.isFile()) return { exists: true, isFile: false, bytes: 0 }
    return { exists: true, isFile: true, bytes: Number(info.size) }
  } catch {
    return { exists: false, isFile: false, bytes: 0 }
  }
}

/** 侧车回包的两种形状：文本块数组（`rawCall`）或一条 JSON（`callJson`）。 */
function payloadOf(reply) {
  if (Array.isArray(reply)) {
    const text = reply
      .filter((block) => block && block.type === 'text')
      .map((block) => String(block.text ?? ''))
      .join('\n')
    if (!text.trim()) throw new Error('侧车回了空结果（没有文本块）')
    try {
      return JSON.parse(text)
    } catch {
      throw new Error(`侧车回的导出结果不是 JSON：${text.slice(0, 200)}`)
    }
  }
  if (reply && typeof reply === 'object') return reply
  throw new Error(`侧车回的导出结果认不出：${describe(reply)}`)
}

/**
 * 侧车的失败信封 → 异常（码原样带到 `err.error_code`，`envelope.js` 会还原成顶层信封）。
 * 与 `data.js` / `analytics-data.js` 的 `failureError` 同一形状。
 */
function failureError(envelope, what) {
  const detail = typeof envelope.detail === 'string' && envelope.detail.trim()
    ? envelope.detail
    : `${what}失败（${envelope.error_code || '未知原因'}）`
  const err = new SidecarError(detail, { code: 'tool_error' })
  err.error_code = envelope.error_code || 'internal_error'
  if (envelope.suggestion !== undefined) err.suggestion = envelope.suggestion
  if (envelope.stage !== undefined) err.stage = envelope.stage
  return err
}

/** 任务失败：码与建议都要能让人知道下一步做什么。 */
function taskFailure(code, detail, suggestion) {
  const err = new Error(detail)
  err.code = code
  if (suggestion) err.suggestion = suggestion
  return err
}

/**
 * 侧车的一次导出。
 *
 * `catch` 必须在**这一层**：侧车「有一次什么都没写却回了成功」，所以这里的回包要经过
 * `inspectExport` 重新量一遍磁盘，量不过就抛——失败绝不能变成一句 `ok: true`。
 *
 * `since` / `until`（Unix 秒）**只在有值时才发**：不给 = 侧车导出全部历史，而发了 `0`
 * 会被侧车当成「没给」。页面选的时间范围就是靠这两个键走到 `export_chat` 的。
 *
 * @returns {Promise<object>} 量过的那一份结果（`body` 是正文文件的绝对路径）
 */
function exportOne({ sidecar, account, talker, dir, format, media, since, until }) {
  const args = {
    account,
    talker,
    out_dir: dir,
    format,
    media,
  }
  if (Number.isSafeInteger(since) && since > 0 && Number.isSafeInteger(until) && until > 0) {
    args.since = since
    args.until = until
  }
  return Promise.resolve()
    .then(() => sidecar.rawCall('export_chat', args))
    .then(payloadOf)
    .then((payload) => {
      if (payload && payload.ok === false) throw failureError(payload, '导出')
      return inspectExport(payload, { dir, format })
    })
}

/** 侧车 `files_written` 里的正文那一行：`chat.<格式>`（可能是 `会话/chat.md` 这种相对路径）。 */
const CHAT_FILE = /^chat\.[a-z0-9]+$/i

/**
 * 侧车回包里的一个相对路径 → 绝对路径。
 *
 * 侧车的 `files_written` 是 `os.path.relpath(path, out_dir)`，而**它自己又会在 `out_dir`
 * 下面再套一层会话目录**（`exportcore.session_subdir`，`<out_dir>/<会话名>/`）。所以一条
 * `会话/chat.md` 实际是 `<out_dir>/会话/会话/chat.md`；而 `chat.md` 是 `<out_dir>/chat.md`。
 * 这里两种都认：先按**绝对路径**接（相对路径于是落在 `out_dir` 里），落不到再按 `out_dir`
 * **之上**接（去掉重复的那一层，与侧车拼路径的写法对齐）。
 */
function candidatePaths(dir, item) {
  const parts = String(item).split(/[/\\]/).filter(Boolean)
  const base = resolve(dir)
  const out = [resolve(base, ...parts)]
  if (parts.length > 1 && parts[0] === basename(base)) out.push(resolve(base, '..', ...parts))
  return [...new Set(out)]
}

/**
 * 侧车把媒体放在哪一层：**真实布局**是 `<out_dir>/<会话名>/assets/`（`exportcore._write_session`
 * 先 `session_subdir()` 再在它下面建 `assets` / `files`），而回包里报的是一个相对路径
 * （`会话/assets`、`assets`，或者 `<out_dir>/会话/assets` 这种绝对路径）。两种都认：
 * 一条在报出的位置上量，一条在 `<out_dir>/<会话名>/` 下量（与 `candidatePaths` 同一套做法）。
 */
function mediaSizes(dir, result) {
  const parts = []
  const listed = Array.isArray(result?.files_written) ? result.files_written.slice() : []
  for (const item of listed) {
    if (typeof item === 'string' && item) parts.push(...String(item).replace(/\\/g, '/').split('/').filter(Boolean))
  }
  const near = parts.find((part) => part === ASSET_DIR || part === FILE_DIR) ?? ''
  const session = typeof result?.session === 'string' && result.session ? result.session : ''
  const sessionName = session ? sessionDirName(session) : ''
  const sizes = {}
  for (const sub of [ASSET_DIR, FILE_DIR]) {
    const relative = near === sub ? sub : (sessionName ? `${sessionName}/${sub}` : '')
    const atRoot = resolve(dir, sub)
    const inSession = relative ? resolve(dir, ...relative.split('/')) : atRoot
    const rootSize = sizeOf(atRoot)
    const sessionSize = sizeOf(inSession)
    const bytes = Math.max(rootSize?.bytes ?? 0, sessionSize?.bytes ?? 0)
    sizes[sub] = bytes > 0 ? { bytes } : null
  }
  return sizes
}

/**
 * 侧车回包 → 量过的结果。**「做完了」的全部证据在这里**：正文文件在、是个真文件、
 * 字节数 > 0、侧车自报的大小时对得上、扩展名是要的那个格式、没有 `pdf_error`。
 *
 * @throws {Error} 码是 `export_empty` / `export_format`，带一句 `suggestion`
 */
export function inspectExport(result, { dir, format }) {
  const claimed = Number(result?.bytes)
  const listed = Array.isArray(result?.files_written) ? result.files_written : []
  // 侧车回包里的每条路径都先过一道：写到导出目录外面的，直接判失败（不接受）。
  for (const item of listed) {
    if (typeof item !== 'string' || !item) continue
    if (!candidatePaths(dir, item).some((candidate) => isInside(dir, candidate))) {
      throw taskFailure(
        'export_empty',
        '侧车把文件写到了导出目录外面：' + String(item),
        '这不该发生。先别打开那个文件，把这句话反馈给开发者。',
      )
    }
  }
  const body = listed.find((item) => typeof item === 'string' && CHAT_FILE.test(basename(item.replace(/\\/g, '/'))))
  if (!body) {
    throw taskFailure(
      'export_empty',
      `侧车说导出成功了，但没有报出任何正文文件（chat.<格式>）：${dir}`,
      '点「重试」再导一次；若反复出现，把这个会话名反馈给开发者。',
    )
  }
  const candidates = candidatePaths(dir, body)
  // 侧车那条相对路径到底落在哪：先按它自己的写法，再按我们拼 out_dir 的写法。
  const path = candidates.find((candidate) => measure(candidate).exists) ?? candidates[0]

  if (!isInside(dir, path)) {
    throw taskFailure(
      'export_empty',
      `侧车把文件写到了导出目录外面：${path}`,
      '这不该发生。先别打开那个文件，把这句话反馈给开发者。',
    )
  }
  const size = measure(path)
  if (!size.exists) {
    throw taskFailure(
      'export_empty',
      `侧车说导出好了，但磁盘上没有这个文件：${path}`,
      '点「重试」再导一次；若反复出现，检查导出目录是否被同步盘 / 杀毒软件锁住。',
    )
  }
  if (size.isFile !== true) {
    throw taskFailure(
      'export_empty',
      `导出路径不是一个文件（可能是同名目录）：${path}`,
      '把那个同名目录改名后再导一次。',
    )
  }
  if (size.bytes <= 0) {
    throw taskFailure(
      'export_empty',
      `导出的文件是空的（0 字节）：${path}`,
      '这个会话可能没有可导的消息；换一个会话或有消息的时间段再试。',
    )
  }
  // `exportcore._write_session` 自报的 `bytes` 是**整份会话产物**（正文 + stats.json + 媒体），
  // 所以除了「等于正文」之外，也认「等于会话目录里那些文件的总和」。
  if (Number.isFinite(claimed) && claimed > 0 && claimed !== size.bytes && claimed !== sessionBytes(path, size.bytes)) {
    throw taskFailure(
      'export_empty',
      `侧车说写了 ${claimed} 字节，磁盘上是 ${size.bytes} 字节：${path}`,
      '导出可能被中断了。删掉那个目录再导一次。',
    )
  }
  // 格式钉死：侧车认不出格式时会悄悄退回 md，这里把那一下抓住。
  if (!path.toLowerCase().endsWith(`.${format}`)) {
    throw taskFailure(
      'export_format',
      `要导出 ${format}，落盘的却是 ${basename(path)}（侧车没能按这个格式做出来）`,
      format === 'pdf'
        ? 'PDF 要本机有 Edge / Chrome 才能生成；也可以先导「网页」，再在浏览器里打印成 PDF。'
        : '换一个格式再导一次。',
    )
  }
  const pdfError = typeof result?.pdf_error === 'string' && result.pdf_error.trim() ? result.pdf_error.trim() : ''
  if (pdfError) {
    throw taskFailure(
      'export_format',
      `PDF 没生成成：${pdfError}`,
      '装好 Edge 或 Chrome 后再导一次；或者改导「网页」再自己打印成 PDF。',
    )
  }
  // 媒体体积**最后才量**：上面每一条不过都会 `throw`，在失败路径上去走目录树既慢又没意义
  // （`<会话名>/assets` 这类候选目录还可能很大）。到这儿了，这一份已经确认是好产物。
  const media = mediaSizes(dir, result)
  return {
    ...result,
    body: path,
    bytes: size.bytes,
    assets: media[ASSET_DIR],
    files: media[FILE_DIR],
  }
}

/**
 * 真侧车 `bytes` 的口径：正文 + 会话目录下所有不以 `chat.` 开头的文件。
 */
function sessionBytes(body, bodyBytes) {
  let total = bodyBytes
  for (const file of filesUnder(dirname(body))) {
    if (basename(file.path).startsWith('chat.')) continue
    total += file.bytes
  }
  return total
}

/** 列出一个目录下的全部普通文件（不跟随符号链接）。 */
function filesUnder(root) {
  const out = []
  const walk = (current) => {
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const child = resolve(current, entry.name)
      if (entry.isDirectory()) walk(child)
      else if (entry.isFile()) out.push({ path: child, bytes: measure(child).bytes })
    }
  }
  walk(root)
  return out
}

/** 目录结构里按类型分开的子目录名。 */
const LAYOUT_DIRS = Object.freeze({
  text: '聊天文本',
  stats: '统计',
  image: '图片',
  voice: '语音',
  file: '文件',
  other: '其他',
})

/** 一份附件属于哪一类。 */
function attachmentKind(rel) {
  if (rel === 'stats.json') return 'stats'
  if (rel.startsWith(`${FILE_DIR}/`)) return 'file'
  if (rel.startsWith(`${ASSET_DIR}/`)) return basename(rel).startsWith('voice') ? 'voice' : 'image'
  return 'other'
}

/**
 * 按目录结构把一份已经量过的会话产物搬到最终位置。
 *
 * A（`type`）：聊天文本 / 统计 / 图片 / 语音 / 文件各一个目录，文件名带会话名。
 * B（`session`）：正文放在导出根，媒体按「类型 / 会话」分目录。
 * C（`by-session`）：保持 `<导出根>/<会话>/` 不动。
 *
 * 搬运之后改写正文里的相对链接，保证图片与附件仍然点得开。
 *
 * @returns {{ path: string, dir: string, bytes: number, assets: object|null, files: object|null }}
 */
export function applyLayout({ body, staging, root, format, layout, name }) {
  const source = dirname(body)
  const attachments = filesUnder(source)
    .filter((file) => file.path !== resolve(body))
    .map((file) => ({ ...file, rel: relative(source, file.path).split(sep).join('/') }))
  const byType = layout === 'type'
  /** 给定文件名前缀，算出每一份的落点。 */
  const plan = (stem) => {
    const target = inside(byType ? inside(root, LAYOUT_DIRS.text) : root, `${stem}.${format}`)
    const moves = attachments.map((file) => {
      const kind = attachmentKind(file.rel)
      const leaf = basename(file.path)
      let dest
      if (kind === 'stats') dest = inside(inside(root, LAYOUT_DIRS.stats), `${stem}.json`)
      else if (byType) dest = inside(inside(root, LAYOUT_DIRS[kind]), `${stem}_${leaf}`)
      else dest = inside(inside(inside(root, LAYOUT_DIRS[kind]), stem), leaf)
      return { ...file, kind, dest }
    })
    return { target, moves }
  }
  let planned = plan(name)
  for (let n = 2; [planned.target, ...planned.moves.map((m) => m.dest)]
    .some((p) => existsSync(p)); n += 1) {
    planned = plan(`${name}-${n}`)
  }
  const { target, moves } = planned
  const dir = dirname(target)
  let text = format === 'pdf' ? null : readFileSync(body, 'utf8')
  for (const move of moves) {
    if (text === null || move.kind === 'stats') continue
    const next = relative(dir, move.dest).split(sep).join('/')
    text = relink(text, format, move.rel, next)
  }
  for (const move of moves) {
    mkdirSync(dirname(move.dest), { recursive: true })
    renameSync(move.path, move.dest)
  }
  mkdirSync(dir, { recursive: true })
  if (text === null) renameSync(body, target)
  else writeFileSync(target, text, 'utf8')
  rmSync(staging, { recursive: true, force: true })
  /** 某一类附件的总体积。 */
  const sum = (kinds) => {
    const bytes = moves.filter((m) => kinds.includes(m.kind)).reduce((acc, m) => acc + m.bytes, 0)
    return bytes > 0 ? { bytes } : null
  }
  return { path: target, dir, bytes: measure(target).bytes, assets: sum(['image', 'voice']), files: sum(['file']) }
}

/** 把正文里某个附件的旧相对路径换成新路径。 */
function relink(text, format, from, to) {
  if (format === 'md') return text.split(`](${from})`).join(`](${to})`)
  if (format === 'json') return text.split(JSON.stringify(from)).join(JSON.stringify(to))
  if (format === 'html') {
    const esc = (value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#x27;')
    return text.split(`"${esc(from)}"`).join(`"${esc(to)}"`)
  }
  if (format === 'csv') return text.split(`,${from},`).join(`,${to},`)
  return text
}

/** 一个目录**里面**总共多少字节；不存在给 `null`（不是 0——0 会像「有个空目录」）。 */
function sizeOf(target) {
  const size = measure(target)
  if (!size.exists) return null
  if (size.isFile === true) return { bytes: size.bytes }
  let bytes = 0
  const walk = (current) => {
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const child = resolve(current, entry.name)
      if (entry.isDirectory()) walk(child)
      else {
        const one = measure(child)
        if (one.exists && one.isFile === true) bytes += one.bytes
      }
    }
  }
  walk(target)
  return { bytes }
}

/**
 * 这个目录里已经有谁导出的东西了吗？——判重用的，所以**宁可多算**：
 * 只要目录里除了点文件之外还有**任何一样东西**（上一次的 `chat.md`、导成别的格式留下的
 * `chat.json`、或者 `assets/`），就算占了位置——侧车会往里 `os.replace`，那不是我们的东西。
 *
 * 读不动（不存在 / 没权限）一律当作「没占」，让真正的写入去报原因。
 * 注意**不要**按 `chat.<格式>` 白名单去查：白名单会漏掉用户自己放的、或者将来别的格式留下的
 * 文件；「目录非空」这一条更宽，也正是我们要的（宁可多让一次 `-2`，也不覆盖别人的东西）。
 */
function holdsExport(dir) {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return false
  }
  return entries.some((entry) => !entry.name.startsWith('.'))
}

/**
 * **整个任务中心**已经占下的目录（小写路径）。
 *
 * 为什么必须在模块这一层、而不是每个任务自己一份（终审 C1）：`holdsExport` 量的是**现在**
 * 磁盘上有没有东西，而一个刚交出去的任务还什么都没写——同一个会话连点两次「开始导出」，
 * 两个任务都会算出同一个目录，两个都量 `done`，后一个的 `sidecar` 把前一个的 `chat.md`
 * `os.replace` 掉。前一个任务仍然 `done`，它的 `path` 却已经是别人的文件——正是
 * `holdsExport` 那段注释要防的事，只是防不住「两个都在飞」。
 *
 * 这是一个进程级的表（同一个 Host 里只有一个导出任务中心）：多开两个 Worker 走两个进程时
 * 它挡不住，但那种情况下两个进程本来就各写各的，不属于同一份任务表。
 */
const claimedDirs = new Set()

/**
 * 建一个任务中心。
 *
 * @param {object} options
 * @param {{ rawCall: (tool: string, args?: object) => Promise<unknown> }} options.sidecar
 * @param {object} [options.cache] 预留（导出不缓存：页面要的就是**这一次真的写一遍**）
 * @param {(line: string) => void} [options.log]
 * @param {string} [options.root] 只给测试：固定导出根
 * @param {() => number} [options.now] 只给测试：固定时钟（毫秒）
 */
export function createExport(options = {}) {
  return exportTask(options)
}

/** 建一个任务中心（createExport 的老名字，别处已经在用；行为一样）。 */
export function exportTask({ sidecar, cache, log, root, now, layout } = {}) {
  void cache
  if (!sidecar || typeof sidecar.rawCall !== 'function') {
    throw new TypeError('exportTask 需要 sidecar（含 rawCall）')
  }
  const say = typeof log === 'function' ? log : () => {}
  const clock = typeof now === 'function' ? now : () => Date.now()

  /** 任务表：插入顺序即「先来后到」，`list()` 给它倒过来（最新的在最上面）。 */
  const tasks = new Map()
  let nextId = 1
  /**
   * 已经报过 `done` 的任务 id：`status()` / `list()` 每次查它们都把盘上那一份重量一遍。
   * （用集合而不是逐个 `task.state === 'done'` 判断，是为了不在查询路径上把 `done` 的快照
   * 当成「已复核」——降级一次之后这个 id 会被移出集合，任务就按普通失败记录走。）
   */
  const doneTasks = new Set()

  /** 一份任务对外的那一版（**按值**，别把内部对象交出去让页面改）。 */
  function view(task) {
    return {
      id: task.id,
      account: task.account,
      layout: task.layout,
      format: task.format,
      media: task.media,
      since: task.since,
      until: task.until,
      state: task.state,
      createdAt: task.createdAt,
      finishedAt: task.finishedAt,
      total: task.talkers.length,
      finished: task.finished,
      talkers: [...task.talkers],
      results: task.results.map((row) => ({ ...row })),
      files: task.files.map((row) => ({ ...row })),
      dirs: [...task.dirs],
      current: task.current,
      error: task.error
        ? { code: task.error.code, detail: task.error.message, suggestion: task.error.suggestion ?? '' }
        : null,
    }
  }

  /**
   * 取消之后迟到的产物：量一遍再删掉（只删这个任务的目录下面的东西）。
   *
   * 删的是**侧车回的路径 + 那个会话的子目录**：`files_written` 里只有正文，
   * `assets/` 与 `files/` 在 `session_subdir` 下面（显示名与 talker 不一样时它就是一层子目录）。
   * 先量后删：量不到的东西不假装删过。
   */
  function discardLate(result, dir) {
    const listed = Array.isArray(result?.files_written) ? result.files_written : []
    /** 一组「可能是它」的路径：侧车的相对写法 + 我们拼 out_dir 的写法，都过一遍。 */
    const expand = (item) => {
      const parts = String(item).split(/[\/\\\\]/).filter(Boolean)
      const base = resolve(dir)
      const out = [resolve(base, ...parts)]
      if (parts.length > 1 && parts[0] === basename(base)) out.push(resolve(base, "..", ...parts))
      return out
    }
    const paths = []
    for (const item of listed) if (typeof item === "string" && item) paths.push(...expand(item))
    const session = typeof result?.session === "string" && result.session ? result.session : ""
    const sessionName = sessionDirName(session || basename(dir))
    paths.push(resolve(dir, sessionName))
    for (const sub of [ASSET_DIR, FILE_DIR]) paths.push(resolve(dir, sub), resolve(dir, sessionName, sub))
    let removed = 0
    for (const path of new Set(paths)) {
      if (!isInside(dir, path)) continue
      try {
        const size = measure(path)
        if (!size.exists) continue
        rmSync(path, { recursive: size.isFile !== true, force: true })
        removed += 1
      } catch (err) {
        say(`取消后的清理失败（${path}）：${String(err?.message ?? err)}`)
      }
    }
    return removed
  }

  /** 一个会话导完：量一遍，量不过就抛。 */
  function collect(task, talker) {
    const dir = task.dirsByTalker.get(talker)
    return exportOne({
      sidecar,
      account: task.account,
      talker,
      dir,
      format: task.format,
      media: task.media,
      since: task.since,
      until: task.until,
    }).then((result) => {
      if (task.state === 'cancelled') {
        // 取消之后侧车才回来的那一份：量完删掉，任务停在 cancelled。
        const removed = discardLate(result, dir)
        say(`导出任务 ${task.id} 已取消，丢弃迟到的产物：${dir}（${removed} 项）`)
        return null
      }
      const placed = task.layout === 'by-session'
        ? { path: result.body, dir, bytes: result.bytes, assets: result.assets, files: result.files }
        : applyLayout({
          body: result.body,
          staging: dir,
          root: task.root,
          format: task.format,
          layout: task.layout,
          name: task.stems.get(talker),
        })
      const at = task.dirs.indexOf(dir)
      if (at >= 0) task.dirs[at] = placed.dir
      const row = {
        talker,
        name: typeof result?.session === 'string' && result.session ? result.session : talker,
        dir: placed.dir,
        // 侧车在 `<out_dir>/<会话名>/` 下面写东西（`exportcore.session_subdir`）；显示名与 talker
        // 不一样时，删迟到产物要删那个子目录，不能只删 `<out_dir>` 里认得的那两个文件名。
        sessionDir: task.layout === 'by-session'
          ? resolve(dir, sessionDirName(typeof result?.session === 'string' ? result.session : talker))
          : placed.dir,
        path: placed.path,
        format: task.format,
        bytes: placed.bytes,
        messages: Number.isFinite(Number(result?.messages)) ? Number(result.messages) : null,
        media: task.media,
        assets: placed.assets,
        files: placed.files,
        state: 'done',
      }
      task.results.push(row)
      if (task.results.length > MAX_RESULTS) task.results.shift()
      task.files.push({
        talker,
        kind: 'body',
        dir: placed.dir,
        path: placed.path,
        bytes: placed.bytes,
        format: task.format,
      })
      say(`导出完成：${result.body}（${result.bytes} 字节）`)
      return row
    })
  }

  /**
   * 把任务占下的目录还回去：它已经决定不再写了（`settle` 或 `cancel`）。
   *
   * 还回去之后目录里已经有导出好的文件，同一个会话下一次导出会由 `holdsExport` 让到 `-2`——
   * 占位只在「两个任务同时在飞」那段时间有意义。
   */
  function release(task) {
    for (const dir of task.dirsByTalker?.values() ?? []) claimedDirs.delete(String(dir).toLowerCase())
  }

  /** 任务收尾：全部成功 → done；有人失败 → failed（失败的那几条带着原因）。 */
  function settle(task) {
    task.current = null
    task.finishedAt = clock()
    release(task)
    if (task.state === 'cancelled') return
    if (task.layout !== 'by-session') {
      // 暂存目录里什么都没留下的，收掉，别在导出根里留一排空目录。
      for (const dir of task.dirsByTalker.values()) {
        if (existsSync(dir) && !holdsExport(dir)) rmSync(dir, { recursive: true, force: true })
      }
    }
    const bad = task.results.filter((row) => row.state === 'failed')
    if (bad.length > 0) {
      task.state = 'failed'
      const first = bad[0]
      task.error = taskFailure(first.code ?? 'export_failed', first.detail ?? '导出失败', first.suggestion)
      // 没走到的那几个会话也要在 `results` 里看得见——「3 个里只导了 1 个」不能只剩一行。
      const done = new Set(task.results.map((row) => row.talker))
      for (const talker of task.talkers) {
        if (done.has(talker)) continue
        task.results.push({
          talker,
          name: talker,
          dir: task.dirsByTalker.get(talker),
          state: 'skipped',
          code: 'export_failed',
          detail: '前面的会话导出失败，这一个没有开始',
        })
      }
      return
    }
    if (task.results.length !== task.talkers.length) {
      task.state = 'failed'
      task.error = taskFailure(
        'export_empty',
        `说好导 ${task.talkers.length} 个会话，实际只导了 ${task.results.length} 个`,
        '点「重试」再导一次；若反复出现，把这个情况反馈给开发者。',
      )
      return
    }
    // 最后一道：每一份产物都还在、还是非空。**没有这一步就不叫做完。**
    for (const row of task.results) {
      const size = measure(row.path)
      if (!size.exists || size.isFile !== true || size.bytes <= 0) {
        task.state = 'failed'
        task.results.push({ ...row, state: 'failed', code: 'export_empty', detail: `收尾时这份文件不见了或空了：${row.path}` })
        task.error = taskFailure(
          'export_empty',
          `收尾时这份文件不见了或空了：${row.path}`,
          '点「重试」再导一次。',
        )
        return
      }
    }
    task.state = 'done'
    doneTasks.add(task.id)
  }

  /**
   * `done` 不是「当时量过就算数」。文件事后被删 / 被截成 0 字节，`status()` 不能再报 `done`——
   * 那就是「对着一份已经不存在的导出说完成」。
   *
   * 判定与 `settle()` 收尾时**同一套**（在、是真文件、`bytes > 0`），对不上就把任务降为 `failed`
   * （`export_empty`），`detail` 说明是事后变的。
   *
   * **每次查都重量一遍**，不是查一次就收工：页面每 1.2 s 轮询一次 `list()`，判完的那一刻文件
   * 当然还在；要紧的是「之后再被删」也要被发现。降级之后任务不再是 `done`，自带收尾。
   */
  function confirmDone(task) {
    if (!doneTasks.has(task.id) || task.state !== 'done') return
    for (const row of task.results) {
      const size = measure(row.path)
      if (size.exists && size.isFile === true && size.bytes > 0) continue
      doneTasks.delete(task.id)
      task.state = 'failed'
      task.finishedAt = clock()
      task.error = taskFailure(
        'export_empty',
        `导出后这份文件不见了或空了：${row.path}`,
        '导出目录可能被清理或被同步盘挪走了。点「重试」再导一次。',
      )
      return
    }
  }

  /** 后台跑一个任务：一个会话接一个会话（侧车是一个进程，串行才看得懂进度）。 */
  async function drain(task) {
    for (const talker of task.talkers) {
      if (task.state === 'cancelled') break
      task.current = talker
      try {
        const row = await collect(task, talker)
        if (row === null) break
        task.finished += 1
      } catch (err) {
        const code = typeof err?.error_code === 'string' && err.error_code ? err.error_code : (err?.code ?? 'export_failed')
        task.results.push({
          talker,
          name: talker,
          dir: task.dirsByTalker.get(talker),
          state: 'failed',
          code,
          detail: String(err?.message ?? err),
          suggestion: String(err?.suggestion ?? ''),
        })
        task.finished += 1
        say(`导出失败（${talker}）：${String(err?.message ?? err)}`)
        break
      }
    }
    settle(task)
  }

  /**
   * 交一个导出任务。**立刻**返回 `taskId`（页面拿它去任务中心看进度）。
   *
   * @param {string} account
   * @param {{ talkers: string[], format: string, media?: string, includeMedia?: boolean,
   *   includeFiles?: boolean, since?: number, until?: number, names?: Record<string, string> }} options
   *   `names` 是 `talker → 显示名`：目录名用**显示名**，调用方不给就退回 talker。
   *   `since` / `until` 是 Unix 秒（闭区间），**原样**交给侧车的 `export_chat`；见 `assertRange`。
   */
  function start(account, options = {}) {
    if (typeof account !== 'string' || !account.trim()) {
      throw badArgs(`缺少账号：收到 ${describe(account)}`, '先在页面上选一个微信账号，再开始导出。')
    }
    const talkers = assertTalkers(options?.talkers)
    const format = assertFormat(options?.format)
    const media = mediaMode(options ?? {})
    const { since, until } = assertRange(options ?? {})
    const base = typeof root === 'string' && root ? root : liveExportRoot()
    // 目录**在这里**一次算好：同名的会话（或者两家的显示名撞在一起）要各自落到自己的目录里。
    const dirsByTalker = new Map()
    const dirs = []
    /** 本任务里已经分出去的目录（两个 talker 的显示名撞在一起时用；跨任务的那份见 `claimedDirs`）。 */
    const taken = new Set()
    const names = options?.names && typeof options.names === 'object' ? options.names : {}
    // 目录结构：固定了根的调用方（测试）默认保持 C；生产路径读导出设置。
    const fixedRoot = typeof root === 'string' && root
    const chosen = LAYOUT_IDS.includes(layout) ? layout : (fixedRoot ? 'by-session' : readExportSettings().layout)
    const stems = new Map()
    for (const talker of talkers) {
      const label = typeof names[talker] === 'string' && names[talker] ? names[talker] : talker
      stems.set(talker, sessionDirName(label))
      const folder = chosen === 'by-session' ? sessionDirName(label) : `.导出中-${sessionDirName(label)}`
      let dir = inside(base, folder)
      let n = 2
      // 唯一性要在**导出根这一层**保证，不能只看本任务：`微信团队` 与 `微信团队.` 中和成同一个
      // 目录名，分两次导出（或分别从「最近会话」「按联系人批量」勾）时，侧车会在同一个目录里
      // `os.replace` 掉上一次的 `chat.md`——前一个任务还是 `done`，它的 `path` 却已经是别人的文件。
      //
      // 三条都要查（终审 C1）：
      //   - `claimedDirs`：**别的任务此刻正占着**（刚交出去、还什么都没写，`holdsExport` 看不见）；
      //   - `taken`：本任务里已经分出去的（两个 talker 的显示名撞在一起）；
      //   - `holdsExport`：盘上已经有的（以前导出的东西）。
      while (claimedDirs.has(dir.toLowerCase()) || taken.has(dir.toLowerCase()) || holdsExport(dir)) {
        dir = inside(base, `${folder}-${n}`)
        n += 1
      }
      claimedDirs.add(dir.toLowerCase())
      taken.add(dir.toLowerCase())
      dirsByTalker.set(talker, dir)
      dirs.push(dir)
    }
    const task = {
      id: `export-${nextId}`,
      account,
      talkers,
      format,
      media,
      since,
      until,
      state: 'running',
      createdAt: clock(),
      finishedAt: null,
      finished: 0,
      current: null,
      results: [],
      files: [],
      dirs,
      dirsByTalker,
      layout: chosen,
      root: resolve(base),
      stems,
      error: null,
    }
    nextId += 1
    tasks.set(task.id, task)
    say(`导出任务 ${task.id}：${talkers.length} 个会话 → ${format}，根目录 ${base}`)
    // 不 await：任务中心要的是「立刻拿到 id，慢慢看进度」。
    void drain(task)
    return task.id
  }

  /** 一次任务的当前样子；不认识的 id 返回 `null`（页面据此说「任务不在了」）。 */
  function status(taskId) {
    if (typeof taskId !== 'string' || !tasks.has(taskId)) return null
    const task = tasks.get(taskId)
    // `done` 是**现在**还在，不是「收尾那一刻在过」。见 `confirmDone`。
    confirmDone(task)
    return view(task)
  }

  /**
   * 取消。**已经做完的不改结论**（返回那一份）；没做完的停在 `cancelled`——
   * `cancel()` 之后这里是 `cancelled`，**不会**过一会儿悄悄变成 `done`。
   * 侧车那边还在写的那一份，由 `collect` 在回包到达时量完再删。
   */
  function cancel(taskId) {
    if (typeof taskId !== 'string' || !tasks.has(taskId)) {
      throw badArgs(`没有这个导出任务：${describe(taskId)}`, '刷新任务中心后再试。')
    }
    const task = tasks.get(taskId)
    if (task.state === 'running') {
      task.state = 'cancelled'
      task.finishedAt = clock()
      task.current = null
      // 取消之后 `drain` 还会走一遍 `settle`（那里也会还），这里先还一次：用户取消之后
      // 立刻再点一次「开始导出」不该因为一个已经不写的任务而让到 `-2`。
      release(task)
      say(`导出任务 ${task.id} 已取消（已完成的 ${task.finished}/${task.talkers.length} 个会话留着）`)
    }
    return view(task)
  }

  /** 所有任务，**最新的在最前面**。重启后是空的（见文件头）。 */
  function list() {
    for (const task of tasks.values()) confirmDone(task)
    return [...tasks.values()].reverse().map(view)
  }

  /**
   * 「打开目录」的前一步：导出根（或它下面某个任务的目录）里真的有什么。
   * 不存在就如实说 `exists: false`——不先 mkdir 再打开一个空文件夹。
   */
  function reveal(directory) {
    const base = typeof root === 'string' && root ? root : liveExportRoot()
    let target = resolve(base)
    if (typeof directory === 'string' && directory) {
      const candidate = resolve(directory)
      if (!isInside(base, candidate) && candidate !== resolve(base)) {
        throw badArgs(
          `只能打开导出目录里面的位置：${candidate}`,
          '任务中心每一行都有「打开所在文件夹」，点那个。',
        )
      }
      target = candidate
    }
    const size = measure(target)
    return {
      path: target,
      root: resolve(base),
      exists: size.exists,
      isFile: size.exists && size.isFile === true,
    }
  }

  /** 任务一开始就把导出根建出来：写不进去要**现在**就说，而不是等轮到它才失败。 */
  function ensureRoot() {
    const base = typeof root === 'string' && root ? root : liveExportRoot()
    try {
      mkdirSync(base, { recursive: true })
    } catch (err) {
      throw taskFailure(
        'export_write_failed',
        `导出目录建不出来：${String(err?.message ?? err)}（目录：${base}）`,
        '检查磁盘剩余空间与文件夹权限，再重试。',
      )
    }
    return base
  }

  /**
   * 对外的 `start`：**先建导出根，再校验参数**。建不出来要当场说（那是不管勾了什么都注定
   * 写不进去的事），而不是交一个注定失败的任务让用户去任务中心里发现。
   */
  function startChecked(account, options) {
    ensureRoot()
    return start(account, options)
  }

  return { start: startChecked, status, cancel, list, reveal }
}
