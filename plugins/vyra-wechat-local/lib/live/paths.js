// 微信 Live 的落地路径，全插件只从这里取。
//
// 侧车与设置页的既有文件都用 `~/.dsh/wechat-local/…`（见 `index.js` 的
// `distillPrefs`、`lib/watch.js` 的 `stateFile`）；Live 的缓存与界面状态也放在
// 同一目录下，避免同一份用户数据散落在两个地方。
import { homedir } from 'node:os'
import { join } from 'node:path'

/** DSH 的 profile 目录；`DSH_PROFILE_DIR` 覆盖时以它为准。 */
export function profileDir() {
  return process.env.DSH_PROFILE_DIR || join(homedir(), '.dsh')
}

/** 本插件在 profile 下的数据目录。 */
export function pluginDataDir() {
  return join(profileDir(), 'wechat-local')
}

/** Live 缓存根目录：`<profile>/wechat-local/live-cache/`，按账号再分子目录。 */
export function liveRoot() {
  return join(pluginDataDir(), 'live-cache')
}

/** 某个账号的缓存目录；账号名由 `cache.js` 的 `dirFor` 消毒后再拼进来。 */
export function liveCacheDir(account) {
  return join(liveRoot(), sanitizeSegment(account))
}

/** 界面状态（上次打开的页等），与 `liveRoot()` 同级。 */
export function liveUiFile() {
  return join(pluginDataDir(), 'live-ui.json')
}

/** 导出与报告落盘的默认根目录。 */
export function liveExportRoot() {
  return join(pluginDataDir(), 'live-export')
}

/**
 * 把用户可控的片段（账号、wxid、文件名）中和成单个安全的路径分量：
 * 只留 `A-Za-z0-9_.@-`，其余一律换成 `_`。
 */
export function sanitizeSegment(value) {
  return String(value ?? '').replace(/[^A-Za-z0-9_.@-]/g, '_')
}
