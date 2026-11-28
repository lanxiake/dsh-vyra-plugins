// 微信 Live 的落地路径，全插件只从这里取。
//
// 侧车与设置页的既有文件都用 `~/.dsh/wechat-local/…`（见 `index.js` 的
// `distillPrefs`、`lib/watch.js` 的 `stateFile`）；Live 的缓存与界面状态也放在
// 同一目录下，避免同一份用户数据散落在两个地方。
import { homedir } from 'node:os'
import { join } from 'node:path'
import { safeSegment } from './segment.js'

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

/**
 * 导出与报告落盘的根目录：`~/Documents/微信 Live/`（设计文档 §5.8 定稿）。
 *
 * 为什么**不在** profile 里：这里的东西是**用户要拿走的**——导出的聊天记录、年度报告长图，
 * 都要能在资源管理器里翻到、发给别人。放进 `~/.dsh/` 那种隐藏目录里，用户就得先知道
 * 它藏在哪。profile 里的（`live-cache` / `live-ui.json`）是插件自己用的中间状态，不在此列。
 *
 * 全插件**只此一处**定这个位置：`export-file.js`（长图落盘）与 `lib/live/export.js`
 * （导出页）都调它，谁都不自己拼。只给测试用 `DSH_PROFILE_DIR` 之类覆盖是覆盖不了的——
 * 它们各自接受一个 `root` 参数（只给测试），生产路径永远走这里。
 */
export function liveExportRoot() {
  return join(homedir(), 'Documents', '微信 Live')
}

// 中和规则本身在叶子模块 `segment.js`（`cache.js` 也用它）。这里转发一份，
// 老的 `import { sanitizeSegment } from './paths.js'` 不必改。
export { sanitizeSegment, safeSegment } from './segment.js'
