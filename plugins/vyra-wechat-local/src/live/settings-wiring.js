// 「微信 Live」侧栏那一行**装不装**：浏览器里读 `live-ui.json` 的那一小块。
//
// ## 为什么客户端都要读一遍那个文件
//
// 侧栏是否出现那一行，要在**登记座位**的时候就决定（见 `index.js`：关掉 = 不登记
// `sidebar.panellist`）。座位登记发生在插件 `apply` 里，早于任何渲染，所以这里要在那一刻
// 知道开关的值——也就是要读一次 `~/.dsh/wechat-local/live-ui.json`。
//
// 浏览器读不到磁盘，但 RPC 已经有一条现成的读法：`ui.settings` 现在会把 `sidebar` / `notify`
// 一起带回来（`lib/live/rpc.js` 的 `readUiPage` / `lib/live/ui-state.js`）。于是这里**第一次**
// 问一次就够，刷新页面时自然重来。
//
// ## 那「改完立刻生效」是怎么做到的
//
// 第一次问过之后**不再**每轮询一次：多开几个面板不该一直打 RPC。设置页那边存好开关后打一次
// `ui.set`（不进设置页的那条通道），面板这一侧的 `ui.set` 打出去时**顺带**把 `sidebar` 的值
// 再问一遍——于是关掉开关之后再切一次页，侧栏那一行就没了。要是宿主根本没给 `slots` 之外
// 的上下文、连 `fetch` 都不在（Node 里的单元测试），这里就按缺省值「显示」走，绝不因此抛错。
//
// ## 失败一律按「显示」处理
//
// 读不到就**不藏**：藏掉一个能用的入口，比多显示一行糟得多；用户关开关的意图失败了，
// 下次设置页会再写一次。同样的原则见 `shell/app.js` 对 `ui.settings` 的处理。
import { liveRpc } from './rpc.js'

/** 只有一次请求在飞：座位登记、切页、设置页存完，三处都值得重问，但只该问一次。 */
let inflight = null
/** 读到的值（`null` = 还没读到过）。 */
let known = null
/** 订阅者（`index.js` 重登记侧栏时收通知）。 */
const listeners = new Set()

/**
 * 最近一次读到的开关值；**还没读到过**就按缺省值「显示」。
 * @returns {boolean}
 */
export function sidebarEnabled() {
  return known === null ? true : known === true
}

/** 订阅变化，返回退订函数（给 `track` 用；**必须**返回 void 语义的清理函数）。 */
function subscribe(listener) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function publish(next) {
  const value = next === true
  const changed = known !== value
  known = value
  for (const listener of listeners) listener(value)
  return changed
}

/**
 * 重读一次开关（同一时刻只有一次请求在飞）。
 *
 * @returns {Promise<boolean>} 读到的值（读不到时为当前已知值 / 缺省值）
 */
export function refreshLiveUi() {
  if (inflight !== null) return inflight
  if (typeof fetch !== 'function') {
    // 不是浏览器（单元测试直接 `node` 跑）：没有 RPC 可问，按缺省值走，不抛。
    return Promise.resolve(sidebarEnabled())
  }
  inflight = (async () => {
    try {
      const data = await liveRpc('ui.settings')
      if (typeof data?.sidebar === 'boolean') publish(data.sidebar)
      return sidebarEnabled()
    } catch {
      // 读不到就保持现状（开始时是缺省值「显示」）：藏一个能用的入口比多显示一行糟。
      return sidebarEnabled()
    } finally {
      inflight = null
    }
  })()
  return inflight
}

/**
 * 订阅侧栏开关：`apply` 立刻拿到**当前已知值**（还没读到过时是缺省「显示」），之后每次**真的
 * 变化**再拿一次；返回退订函数。
 *
 * 两次调用的契约故意一样（`apply(enabled)`），因为 `index.js` 里它要做的事也一样：`true` 挂
 * 那一行、`false` 是本就有的状态。重复登记同样的座位会叠两行，所以 `publish` 只在值变化时
 * 通知（见那里）。
 *
 * 为什么不在 `apply()` 里 `await` 一次读值：座位登记必须是同步的——宿主收下 `apply` 就认为
 * 插件已经挂好了，晚一拍登记等于「装好了但没有面板」。
 *
 * `refresh` 注入只是为了测试（Node 里没有 `fetch`，用假的替换掉真实的一次）。
 *
 * @param {(enabled: boolean) => void} apply
 * @param {{ refresh?: () => Promise<boolean> }} [options]
 */
export function subscribeSidebar(apply, options = {}) {
  const read = typeof options.refresh === 'function' ? options.refresh : refreshLiveUi
  const off = subscribe(apply)
  // 同步的那一次：先按当前位置说一声。
  apply(sidebarEnabled())
  // 异步的那一次：读到 `.dsh/wechat-live/live-ui.json` 里的真值，变了再叫醒。
  void read().then((value) => {
    if (listeners.has(apply)) apply(value)
  })
  return off
}

/**
 * 测试与调试用（产物是闭包，只有从里面问得到）。
 *
 * `reset()` 让每个用例从「还没读到」开始，与 `navigate.js` 的 `resetNavigation` 同一条；
 * `set(value)` 直接换值并广播，`registerLive` 的 `watchLiveUi` 会照着它登记 / 撤销。
 */
export const SETTINGS_WIRING_TEST_HOOKS = Object.freeze({
  known: () => known,
  refresh: refreshLiveUi,
  set: (value) => {
    publish(value)
  },
  reset: () => {
    inflight = null
    known = null
    listeners.clear()
  },
})
