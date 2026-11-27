// 微信 Live 的落地路径，全插件只从这里取。
//
// 侧车与设置页的既有文件都用 `~/.dsh/wechat-local/…`（见 `index.js` 的
// `distillPrefs`、`lib/watch.js` 的 `stateFile`）；Live 的缓存与界面状态也放在
// 同一目录下，避免同一份用户数据散落在两个地方。
import { homedir } from 'node:os'
import { join } from 'node:path'
import { safeSegment } from './cache.js'

/** DSH 的 profile 目录；`DSH_PROFILE_DIR` 覆盖时以它为准。 */
export function profileDir() {
  return process.env.DSH_PROFILE_DIR || join(homedir(), '.dsh')
}

/** Live 缓存根目录：`<profile>/wechat-local/live-cache/`，按账号再分子目录。 */
export function liveRoot() {
  return join(profileDir(), 'wechat-local', 'live-cache')
}

/**
 * 某个账号的缓存目录：`<缓存根>/<中和后的账号>`。
 *
 * 走 `cache.js` 的 `safeSegment`，与 `createCache` 的 `dirFor` 同一套规则：
 * 空串、`.`、`..` 会 join 回缓存根本身（`liveCacheDir('')` 曾直接返回缓存根），
 * 那等于把「删掉整棵缓存」做成合法操作，所以这里一律拒绝。
 */
export function liveCacheDir(account) {
  return join(liveRoot(), safeSegment('账号', account))
}

/** 界面状态（上次打开的页等），与 `liveRoot()` 同级。 */
export function liveUiFile() {
  return join(profileDir(), 'wechat-local', 'live-ui.json')
}

// 暂定值：设计文档 §5.8 要求导出与报告落到 `~/Documents/微信 Live/`，
// 由 Task 14 改成那个位置——只改这一处，调用方别自己拼路径。
/** 导出与报告落盘的默认根目录（暂定，见上方注释）。 */
export function liveExportRoot() {
  return join(profileDir(), 'wechat-local', 'live-export')
}

/**
 * 把用户可控的片段（账号、wxid、文件名）中和成单个安全的路径分量：
 * 只留 `A-Za-z0-9_.@-`，其余一律换成 `_`。
 *
 * 注意：**不是单射**——`wxid_a` 与 `wxid/a` 都会变成同一段（真实 wxid 不含 `/`，故实践上安全）。
 */
export function sanitizeSegment(value) {
  return String(value ?? '').replace(/[^A-Za-z0-9_.@-]/g, '_')
}
