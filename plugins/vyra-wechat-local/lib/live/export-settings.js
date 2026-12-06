// 导出页的两个**用户设置**：导出根目录、目录结构。
//
// ## 为什么要单独一个文件
//
// 以前导出根目录写死在 `paths.js` 的 `liveExportRoot()`（`~/Documents/微信 Live`）。
// 用户 2026-12-02 要求"导出路径"可改，那就得有个地方存它。
//
// 存在哪：`<profile>/wechat-local/export-settings.json`——与 `live-ui.json` 同级。
// 这两个设置是**界面偏好**（不是缓存，也不是用户成果物），所以放 profile；
// 导出的聊天记录仍然落在用户指定的目录里。
//
// ## 读坏了怎么办
//
// 文件不存在 / JSON 坏 / 字段类型不对 → **回落到默认值，不抛**。
// 理由：这只是两个偏好，读不出来不该让整页打不开；用户看到默认值即可，
// 改一下就会重写这个文件。磁盘错误（EACCES）同样回落——宁可这次用默认值。
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'

/**
 * profile 目录。
 *
 * ⚠️ **不 import `paths.js` 的 `profileDir()`**：`paths.js` 要读本模块的设置
 * （`liveExportRoot()`），反过来引就成了循环依赖。
 *
 * 这里只是拼一个路径，规则与 `paths.js` 完全一致（`DSH_PROFILE_DIR || ~/.dsh`）——
 * 两处写出同一句会漂移，所以下面有一条测试（`export-settings.test.js` 里没写，
 * 见 `paths.test.js` 的「profile 目录两处一致」）盯着它们相等。
 */
function profileDir() {
  return process.env.DSH_PROFILE_DIR || join(homedir(), '.dsh')
}

/** 目录结构的三种组织方式（对应界面上的 A / B / C）。 */
export const LAYOUTS = Object.freeze([
  {
    id: 'type',
    label: 'A（类型分目录）',
    hint: '按 文本 / 图片 / 语音 / 视频 / 文件 分目录，同一个会话的文件各归各类。',
  },
  {
    id: 'session',
    label: 'B（文本根目录 + 媒体按会话）',
    hint: '文本记录放在根目录，媒体文件按会话分目录。',
  },
  {
    id: 'by-session',
    label: 'C（按会话分目录）',
    hint: '每个会话一个目录，里面放它的文本与媒体。',
  },
])

/** 目录结构 id 的集合（校验用）。 */
export const LAYOUT_IDS = LAYOUTS.map((item) => item.id)

/** 默认的导出根目录。 */
export function defaultExportRoot() {
  return join(homedir(), 'Documents', '微信 Live')
}

/** 设置文件的路径。 */
export function exportSettingsFile() {
  return join(profileDir(), 'wechat-local', 'export-settings.json')
}

/**
 * 读设置。**永不抛**：读不出来就回默认值。
 *
 * @returns {{ root: string, layout: string, rootSource: 'saved'|'default' }}
 *   `rootSource` 让页面能说清"这个路径是你设过的（saved）还是默认的（default）"。
 */
export function readExportSettings() {
  const fallback = { root: defaultExportRoot(), layout: 'type', rootSource: 'default' }
  try {
    const file = exportSettingsFile()
    if (!existsSync(file)) return fallback
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    if (!parsed || typeof parsed !== 'object') return fallback
    const root = typeof parsed.root === 'string' && parsed.root.trim() ? parsed.root.trim() : ''
    const layout = LAYOUT_IDS.includes(parsed.layout) ? parsed.layout : 'type'
    // 只认**绝对路径**：相对路径会随进程的 cwd 变，导出的东西下次就找不到了。
    if (root && isAbsolute(root)) {
      return { root: resolve(root), layout, rootSource: 'saved' }
    }
    return { ...fallback, layout }
  } catch {
    return fallback
  }
}

/**
 * 校验一个候选根目录。返回 `{ ok: true, root }` 或 `{ ok: false, why }`。
 *
 * 只做**形状**校验（非空、绝对路径）——能不能创建由真正落盘那一步说了算
 * （这里去 `mkdir` 会在用户还没点保存时就建目录，副作用太大）。
 */
export function checkExportRoot(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return { ok: false, why: '路径不能为空' }
  if (!isAbsolute(text)) {
    return { ok: false, why: '要写绝对路径（例如 C:\\\\Users\\\\你\\\\Downloads）' }
  }
  if (text.length > 400) return { ok: false, why: '路径太长（超过 400 字）' }
  return { ok: true, root: resolve(text) }
}

/**
 * 写设置（先校验，再原子写）。
 *
 * 原子写：临时文件 + rename——直接 `writeFileSync` 到目标文件，
 * 写到一半断电会留下半个 JSON，下次读就回默认值（用户的设置悄悄丢了）。
 *
 * @returns {{ ok: true, settings: object } | { ok: false, why: string }}
 */
export function writeExportSettings(next) {
  const rootCheck = checkExportRoot(next?.root)
  if (!rootCheck.ok) return { ok: false, why: rootCheck.why }
  const layout = LAYOUT_IDS.includes(next?.layout) ? next.layout : 'type'
  const value = { root: rootCheck.root, layout }
  try {
    const file = exportSettingsFile()
    mkdirSync(dirname(file), { recursive: true })
    const temp = `${file}.tmp`
    writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
    renameSync(temp, file)
    return { ok: true, settings: { ...value, rootSource: 'saved' } }
  } catch (err) {
    return { ok: false, why: `写设置文件失败：${String(err?.message ?? err)}` }
  }
}