// `lib/live/export-file.js` —— 把长图**落到磁盘**的那一半（`lib/live/rpc.js` 的 `export.save` op）。
//
// 浏览器那一半（`src/live/pages/annual-report/export-image.js`）只负责画：
// 它把 PNG 字节交回来，由这里决定**落在哪、叫什么名字**。
//
// ## 为什么不相信调用方给的文件名
//
// 名字里带着用户名 / 群名（「2025-和小李.png」），那串东西来自微信库，谁都能起。
// 路径**永远**由 `paths.js` 的 `liveExportRoot()` 拼，名字按自己的规则中和一次
// （见 `exportName`：挡住路径分隔符 / 保留设备名 / 结尾的点，但**不**把中文压成 `_`），
// 并把扩展名钉成 `.png`。
//
// ## 导出根：只调 `liveExportRoot()`，不拼路径
//
// 设计文档 §5.8 要求落到 `~/Documents/微信 Live/`，Task 14 已经把它改到那儿（`paths.js`）。
// 这里**只调那个函数、不拼路径**，所以换位置时这一层一个字都不用动。
//
// ## 大小上限
//
// 一张 1080 宽的长图通常是几百 KB，几十 MB 已是上限。超过就拒（`bad_args`）：
// 接受任意大的请求体等于把主进程的内存交给页面。
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { liveExportRoot } from './paths.js'

/** 一张长图最多多大（字节）。1080 × 两万像素的 PNG 也远不到这个数。 */
export const MAX_EXPORT_BYTES = 32 * 1024 * 1024

/** 扩展名钉死：调用方给 `.jpg` / `.exe` 都不改这件事——我们交回来的一定是 PNG 字节。 */
const EXPORT_EXT = '.png'

/** 请求方的问题：`envelopeFromError` 会得 `bad_args`。 */
function badArgs(detail, suggestion) {
  const err = new Error(detail)
  err.code = 'bad_args'
  if (suggestion) err.suggestion = suggestion
  return err
}

/**
 * 一份字节 → 落在导出目录里的 PNG 文件。
 *
 * @param {Uint8Array|Buffer|string} data PNG 字节（`rpc.js` 从 base64 解出来）或 base64 串
 * @param {string} name 调用方建议的文件名（**只取文件名部分**，扩展名一律 `.png`）
 * @param {{ root?: string, now?: () => number }} [options] `root` 只给测试：固定一个目录
 * @returns {{ path: string, bytes: number, fileName: string }}
 */
export function saveExport(data, name, { root, now } = {}) {
  const bytes = toBytes(data)
  if (bytes.length === 0) {
    throw badArgs('导出的图片是空的（0 字节）', '点「导出长图」重新导出一次。')
  }
  if (bytes.length > MAX_EXPORT_BYTES) {
    throw badArgs(
      `导出的图片太大（${Math.round(bytes.length / 1024 / 1024)} MB，上限 ${MAX_EXPORT_BYTES / 1024 / 1024} MB）`,
      '换一年再试；或把窗口调窄一点让长图短一些。',
    )
  }
  const dir = typeof root === 'string' && root ? root : liveExportRoot()
  const fileName = exportName(name, typeof now === 'function' ? now() : Date.now())
  try {
    mkdirSync(dir, { recursive: true })
  } catch (err) {
    throw writeFailure(dir, err)
  }
  const file = join(dir, fileName)
  // 先写临时文件再改名：中途失败不会留下半截 PNG（与 `cache.js` / `rpc.js` 的写盘同一套）。
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    writeFileSync(tmp, bytes)
    renameSync(tmp, file)
  } catch (err) {
    rmSync(tmp, { force: true })
    throw writeFailure(dir, err)
  }
  return { path: file, bytes: bytes.length, fileName }
}

/**
 * 建议的文件名 → 真的文件名：只留最后一段、过 `safeSegment`、扩展名钉成 `.png`。
 *
 * `safeSegment` 只留 `A-Za-z0-9_.@-`，中文名（「2025-和小李.png」）会被压成一串 `_`——
 * 那不是我们想要的：文件名是给人看的。所以这里用**另一套**中和规则，只拦真正危险的东西：
 *
 *   - 路径分隔符（`/` `\`）与盘符的冒号——已经按最后一段切过，这里再兜一次；
 *   - Windows 保留字符 `< > : " | ? *` 与控制字符 → 换成 `_`；
 *   - 保留设备名（`CON` / `NUL` / `COM1` …）；
 *   - 结尾的点与空格（Windows 会把它们吃掉，`a.` 与 `a` 就撞名了）；
 *   - 长度上限 80 字（整条路径要给目录留余量）。
 *
 * 中和之后**还是**空 / `.` / `..` 的（`..`、`//`、空白）退回按时间戳命名：它至少能落盘，
 * 而不是让人对着一句「文件名不合法」去猜该改什么。
 */
export function exportName(name, now = Date.now()) {
  const raw = typeof name === 'string' ? name.split(/[\\/]/).pop() ?? '' : ''
  const stem = raw.replace(/\.[^.]*$/, '').trim()
  const safe = neutralize(stem)
  return `${safe || `报告-${stamp(now)}`}${EXPORT_EXT}`
}

/** Windows 保留设备名：`CON`、`PRN`、`AUX`、`NUL`、`COM1`–`COM9`、`LPT1`–`LPT9`（不分大小写）。 */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

/** 文件名的那套中和（见 `exportName` 的说明）。 */
function neutralize(stem) {
  const clean = stem
    .replace(/[<>:"|?*\u0000-\u001f]/g, '_')
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '')
    .slice(0, 80)
    .trim()
  if (!clean || RESERVED.test(clean)) return ''
  return clean
}

/**
 * `20261128-172045`：撞名时让每个文件名都不同（同一秒导出两次也会覆盖同一个名字）。
 *
 * **仅兜底，生产不可达**（终审 C8）：只有 `neutralize()` 把那一段清成空（`..`、`//`、空白、
 * 保留设备名）时才会走到这里，而今天唯一的调用方 `annual-report` 页永远带着
 * `exportFileName(view)` 那句「2025-年度报告」（`export-image.js`），它过完中和一定非空。
 * `Number.isFinite(ms) ? ms : Date.now()` 里那一支「没给时间」同理，也不再可达。
 * 留着它是因为 `exportName()` 是导出面（别处 / 以后别的页也会用），不是死代码可以随手删的；
 * 用例写的是这条兜底的**行为**，不是「生产上会发生」。
 */
function stamp(ms) {
  const date = new Date(Number.isFinite(ms) ? ms : Date.now())
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
  + `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

/** 字节的几种来路：`Buffer` / `Uint8Array` / base64 串。别的形状一律拒（不猜）。 */
function toBytes(data) {
  if (Buffer.isBuffer(data)) return data
  if (data instanceof Uint8Array) return Buffer.from(data)
  if (typeof data === 'string') {
    // 页面交回来的是 base64（JSON 里放不下二进制）；不认得的串直接拒。
    // **先判空再判格式**：空串不是「base64 不合法」，它是「什么都没画出来」——
    // 两句话对用户的下一步不一样（前者去点重试，后者要查画布）。
    const text = data.trim()
    if (!text) {
      throw badArgs('导出的图片是空的（没有数据）', '点「导出长图」重新导出一次。')
    }
    if (!/^[A-Za-z0-9+/=\s]+$/.test(text)) {
      throw badArgs('导出的图片不是合法的 base64', '点「导出长图」重新导出一次。')
    }
    return Buffer.from(text, 'base64')
  }
  throw badArgs('导出的图片数据认不出（要 Uint8Array 或 base64 串）', '点「导出长图」重新导出一次。')
}

/** 写盘失败 → 一句用户能处理的话（盘满 / 没权限），带上目录。 */
function writeFailure(dir, err) {
  const code = err?.code ? `（${err.code}）` : ''
  const failure = new Error(`导出的图存不下来${code}：${String(err?.message ?? err)}（目录：${dir}）`)
  failure.code = 'export_write_failed'
  failure.suggestion = '检查磁盘剩余空间，或在「PC微信」设置里换一个导出目录后重试。'
  return failure
}
