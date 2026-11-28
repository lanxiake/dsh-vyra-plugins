// 「PC微信」设置页 → 微信 Live 面板的**唯一**一条通道。
//
// ## 为什么设置页不自己画那些页面
//
// 设置页只留**控制与初始化**（侧栏、系统通知、回复策略、账号与状态）。画像蒸馏这类东西
// 整页都在 Live 的「用户画像」里，设置页再画一份就是两套真相：改了一份，另一份还在。
// 所以「画像蒸馏」页签只留一个**跳转**：打开 Live，并停在某一页。
//
// ## 为什么不是 `import` Live 的面板
//
// 设置页与 Live 是同一个产物里的两块（`src/live/entry.js` 一起注册），互相 import 会绕出
// 循环：`shell/app.js` → `pages.js` → `registry.js` → 页面 → …。而且设置页里也没有「Live 面板」
// 这个东西——它挂成宿主的 `main` 面板。所以要跳过去，只能走宿主。
//
// ## 宿主有哪条路
//
// DSH 的 `main` 面板由 `ctx.layout.selectPanel(id)` 打开（未注册的 id 会抛错、当前选中不变），
// 但那是**客户端服务**，而 `client.js` 的 `apply(ctx)` 拿到的 `ctx` 是 seats 上下文
// （`ctx.slots`），没有 `layout`。于是这里只**登记**「用户想去看哪一页」，由 `entry.js` 在
// 拿到 `layout` 时把按钮接上去（`registerOpenLive`）。
//
// 没登记（宿主没给 `layout`，例如浏览器里的旧版本）时，`openLive` 回 `false`——调用方据此
// 说出「还没接上」，**不假装打开了**。产物里留一个假按钮，比不给按钮更糟。
import { isPageId, requestPage, takeRequestedPage } from '../../lib/live/pages.js'

/**
 * Live 的 `main` key —— 宿主按它选面板，必须与 `index.js` 的 `LIVE_ID` **同一个值**。
 *
 * ⚠️ **不 import `LIVE_ID`**：`open-live.js` 要 `index.js` 的 id，`index.js` 的壳（`entry.js`）
 * 又要 `open-live.js` 的函数，两者一互相 import，打包顺序就把 `LIVE_ID` 排到了后面。以前这里是
 * `const LIVE_PANEL_KEY = LIVE_ID` —— 一个**顶层快照**，执行时 `LIVE_ID` 还没初始化，于是
 * `LIVE_PANEL_KEY` 恒为 `undefined`：点「打开微信 Live」不报错，面板也打不开（静默失败）。
 *
 * 所以这里只**声明这个值是什么**，不去别的模块里取：它是宿主认的座位 id，本来就是一个固定
 * 字符串。两处若真的分叉，`test/live/sidebar-switch.test.js` 的「id 与 main 的 key 一致」
 * 那一条会当场红。
 */
export const LIVE_PANEL_KEY = 'wechat-live'

// 面板的缺省页就是「用户画像」，所以这一份「请停在那一页」跟着页面表走（`lib/live/pages.js`
// 的 `DEFAULT_PAGE`）。**不存进面板**——它只记 id，不落盘；take 即清。
//
// 注意：目标**不**存在这个文件里，而是记在 `lib/live/pages.js` 的 `requestPage`。理由见那里的
// 说明：设置页与面板是两个模块实例，只有 `lib/live/pages.js` 是两边共用的一份。
// 本文件只留「宿主那一侧的打开方式」一个变量。

/** 当前登记的打开方式（`null` = 宿主还没给）。 */
let opener = null

/**
 * 登记「打开 Live 并停在哪一页」。
 *
 * @param {(pageId: string) => void | Promise<void>} fn 宿主那一侧的实现（`layout.selectPanel`）
 * @returns {() => void} 撤销登记（插件卸载时用）
 */
export function registerOpenLive(fn) {
  opener = typeof fn === 'function' ? fn : null
  return () => {
    if (opener === fn) opener = null
  }
}

/**
 * 请宿主打开微信 Live，并停在 `pageId`。
 *
 * 顺序是刻意的：**先留目标，再请宿主打开面板**。`layout.selectPanel` 让面板挂载时，主面板
 * 的恢复 effect 会去要 `ui.get`；那一页正好在 `takeLivePage()` 里取（见 `shell/app.js`）。
 *
 * @param {string} [pageId] 页面 id（`lib/live/pages.js` 那 11 个；缺省就停在它上次那一页）
 * @returns {Promise<boolean>} 真的交给宿主了才算 `true`
 */
export async function openLive(pageId) {
  if (pageId !== undefined && !isPageId(pageId)) return false
  if (typeof opener !== 'function') return false
  // 目标记在**设置页与面板共用的那一份** `lib/live/pages.js` 里（`requestPage`）：设置页与
  // 面板是两个模块实例，记在本文件只会被面板那边的另一份 `takeLivePage` 读到。
  requestPage(pageId === undefined ? null : pageId)
  try {
    await opener(LIVE_PANEL_KEY)
  } catch (err) {
    requestPage(null)
    throw err
  }
  return true
}

/**
 * 取走「面板该停在哪一页」并清空；没有就 `null`。
 *
 * 只取一次：用户自己再点导航离开，不该又被拽回去（与 `navigate.js` 的 `takeTarget` 同一条）。
 */
export function takeLivePage() {
  return takeRequestedPage()
}

/** Live 的 `main` key（与座位 id 同一个值）——宿主按它选面板。 */
/**
 * 测试与调试用：想不到的只有产物里那一个闭包能答。
 *
 * 与 `navigate.js` 的 `NAVIGATION_TEST_HOOKS` 同一条理由——页面用的是打包进来的那一份模块，
 * 测试 import 源码拿到的是另一份实例。
 */
export const OPEN_LIVE_TEST_HOOKS = Object.freeze({
  registered: () => typeof opener === 'function',
  // 与 `NAVIGATION_TEST_HOOKS` 同一条：真实入口也要露出来，否则测试只能「猜」它的形状。
  open: openLive,
  take: takeLivePage,
  reset: () => {
    opener = null
    takeRequestedPage()
  },
})
