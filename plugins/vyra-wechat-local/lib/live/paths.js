// 微信 Live 的落地路径，全插件只从这里取。
//
// 侧车与设置页的既有文件都用 `~/.dsh/wechat-local/…`（见 `index.js` 的
// `distillPrefs`、`lib/watch.js` 的 `stateFile`）；Live 的缓存与界面状态也放在
// 同一目录下，避免同一份用户数据散落在两个地方。
import { homedir } from 'node:os'
import { join } from 'node:path'
import { safeSegment } from './segment.js'
// 导出根现在由用户配置（`export-settings.json`）。这个 import 不成环：
// `export-settings.js` 自己拼 profile 路径，不 import 本文件（见那边的注释）。
import { readExportSettings } from './export-settings.js'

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
 * 走 `segment.js` 的 `safeSegment`，与 `createCache` 的 `dirFor`、`backup.js` 的归档文件名
 * **同一套规则**：空串、`.`、`..` 会 join 回缓存根本身（`liveCacheDir('')` 曾直接返回缓存根，
 * `liveCacheDir('..')` 会指到缓存根的**上一层**），那等于把「删掉整棵缓存」做成合法操作，所以
 * 这里一律拒绝。
 *
 * 和 `sanitizeSegment` 的区别值得写在这儿：`sanitizeSegment` 只管「中和」，**放行** `.` 与 `..`
 * ——它对这两个值是原样返回的（`.` / `..` 里没有需要替换的字符），而 `join(root, '..')` 就是
 * 父目录。`safeSegment` = `sanitizeSegment` + 把「等于根」的那几个值拒掉。所以凡是拼路径分量
 * 的地方都用 `safeSegment`，只有「本来就不该出现这些值、空串另有含义」的地方才直接用
 * `sanitizeSegment`（例如 `media.js` 的 `safeName`，它把空串落成 `_` 而不是抛）。
 */
export function liveCacheDir(account) {
  return join(liveRoot(), safeSegment('账号', account))
}

/** 界面状态（上次打开的页等），与 `liveRoot()` 同级。 */
export function liveUiFile() {
  return join(profileDir(), 'wechat-local', 'live-ui.json')
}

/**
 * AI Agent 页自己的状态根：`<profile>/wechat-local/ai-agent/`。
 *
 * 里面两样（都由 `lib/live/ai-agent-store.js` 管，这里只定位置）：
 *   conversations.json  对话（每一轮的消息、当前是哪一份）
 *   memory.json         记忆（按微信账号分）
 *
 * 为什么**不**放进 `live-cache/`：那里是「从微信读来的、随时可以重新生成」的缓存（会话、
 * 历史、媒体索引），而对话是**用户与 Agent 说过的话**——丢了找不回来，不该和可丢弃的缓存
 * 挤在一起、也不该被「清缓存」顺手带走。
 */
export function liveAiRoot() {
  return join(profileDir(), 'wechat-local', 'ai-agent')
}

/**
 * 导出与报告落盘的根目录。
 *
 * ## 现在是**用户可配置的**（2026-12-02 改）
 *
 * 用户要求导出页的"导出路径"可改。设置存在
 * `<profile>/wechat-local/export-settings.json`（见 `export-settings.js`），
 * 这里读它；没设过就是默认的 `~/Documents/微信 Live/`。
 *
 * 为什么仍然**只此一处**：`export-file.js`（长图落盘）、`lib/live/export.js`
 * （导出页）、`backup.js`（归档）都调它，谁都不自己拼路径——这样"改路径"
 * 只需要改这一个函数，不会漏掉某个出口。
 *
 * 读设置**永不抛**（`readExportSettings` 内部兜底），所以这里不会因为
 * 设置文件坏了而让导出功能整个不可用。
 *
 * 测试仍然走 `root` 参数覆盖（各调用点自己接受 `root`），不影响下面这一句。
 */
export function liveExportRoot() {
  return readExportSettings().root || join(homedir(), 'Documents', '微信 Live')
}

// 中和规则本身在叶子模块 `segment.js`（`cache.js`、`backup.js` 也都用它）。这里转发一份，
// 老调用点上的 `import { sanitizeSegment } from './paths.js'` 不必改。**新代码请直接从
// `segment.js` 取**：转发的目的只是不打断既有 import，不是在 `paths.js` 另开一个入口。
export { sanitizeSegment, safeSegment } from './segment.js'
