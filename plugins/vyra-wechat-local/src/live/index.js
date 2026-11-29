// 微信 Live 的座位登记：侧栏一行 + 主面板 + 整屏覆盖层。
//
// 只登记这三个座位（设计稿 §2.1），**不碰** `root`、`sidebar`、`main.conversation`，
// 也不动 `shell.overlay` 上的既有登记。三个座位各自 `inject` + `track`，
// 任一个座位被移除其余仍可用：`main` 没了整块不可见，`shell.overlay` 没了就降级为面板内滚动。
//
// ## 侧栏那一行是可关的，`main` 不是
//
// 「PC微信 → Live 设置 → 在左侧菜单显示微信 Live」关掉之后，侧栏里不再有那一行，但
// **`main` 面板照旧**（`ctx.layout.selectPanel('wechat-live')` 仍然把它打开）。这两件事是
// **两个座位**，关掉这一行 = **不登记** `sidebar.panellist`。
//
// 为什么不是「登记一个看不见的组件」：宿主的侧栏是按登记列表画的
// （`panels.filter(({ id }) => id === 'plugins' || !hasEntryActions || !unpinned.includes(id))`），
// 组件的返回值管不到那一列的行本身；宿主自己的「取消固定」也是把它从这张单子里摘掉。
// 状态存在哪、怎么读，见 `src/live/settings-wiring.js`。
import { LiveApp } from './shell/app.js'
import { LiveIcon } from './shell/icon.js'
import { LiveTheater } from './shell/theater.js'
import { serviceOf } from './service-of.js'
import { subscribeSidebar } from './settings-wiring.js'

/** 座位 id 与 `main` 的 key 必须是同一个值，否则点侧栏会选中另一块面板。 */
export const LIVE_ID = 'wechat-live'
export const THEATER_ID = 'wechat-live-theater'

/**
 * @param {object} ctx 宿主上下文（需要 `slots`）
 * @param {(dispose: unknown) => void} track 收下清理函数
 *
 * **同步**登记三个座位：`apply()` 返回之前它们就必须都挂上。开关的值是异步读回来的
 * （`watchLiveUi` 第一次问一次 `ui.get`），但它只决定**那一行**在不在，不耽误 `main` 与
 * `shell.overlay` 先挂好——读回来是关，再把那一行撤掉。
 */
export function registerLive(ctx, track) {
  // 先拿到 `slots` 服务本身，**不要**在每个座位上反复做 `ctx.slots` 属性访问。
  //
  // 为什么：宿主的 ctx 是反射代理，属性没被注入过就抛
  // `cannot get property "slots" without inject`（宿主里 `ReflectService.handler.get`
  // 就是这么写的）。`ctx.get('slots')` 走的是服务解析，不经过那道拦截。
  //
  // 属性面那一步必须包在 try 里：`?? ctx.slots` 在代理上是**会抛的**，`??` 挡不住异常。
  // 这条以前写成 `ctx.get('slots') ?? ctx.slots`，只要 `get` 返回空就当场炸。
  const slots = serviceOf(ctx, 'slots')
  if (!slots || typeof slots.inject !== 'function' || typeof slots.register !== 'function') {
    console.error('[wechat-live] 宿主没有可用的 slots 服务，三个座位都没挂上')
    return
  }

  // 侧栏那一行：先按缺省「显示」挂上；读到 `sidebar: false` 就**撤掉**（不是「不再新挂」）。
  //
  // 为什么必须真的撤：`sidebar.panellist` 的登记是**已经交出去**的，宿主那一列就按它画。开关
  // 关掉之后只说「以后别挂」没有用——已经挂着的那一行还在。所以这里自己管一个 `disposeSeat`：
  // 开 → 挂、关 → 撤，重复同一个值不动它（叠两行 / 撤两次都不对）。
  let disposeSeat = null
  const sidebarSeat = (enabled) => {
    if (enabled && disposeSeat === null) {
      // 这个回调是**异步**来的（设置读回来才叫），不在 `apply` 的栈上：这里一抛，
      // 用户看到的就是「设置里开关是开的，侧栏却没有那一行」，控制台不会指出是谁。
      // 所以自己接住并说清楚失败的是哪一行；`main` / `shell.overlay` 在 `apply` 里已经挂好，不受影响。
      try {
        disposeSeat = slots.inject('sidebar.panellist', () => slots.register(
          { name: 'sidebar.panellist', id: LIVE_ID, order: 70, label: () => '微信 Live' },
          LiveIcon,
        ))
      } catch (err) {
        disposeSeat = null
        console.error('[wechat-live] 侧栏那一行挂不上:', err?.message ?? err)
      }
    } else if (!enabled && disposeSeat !== null) {
      const dispose = disposeSeat
      disposeSeat = null
      if (typeof dispose === 'function') dispose()
    }
  }
  // 退出时把那一行也收掉（宿主重载插件时不会替我们撤）。
  track(() => () => sidebarSeat(false))
  track(() => subscribeSidebar(sidebarSeat))

  track(() => slots.inject('main', () => slots.register(
    { name: 'main', key: LIVE_ID },
    LiveApp,
  )), 'main')

  // 平时渲染 `null`；内容由 `shell/theater.js` 的 `openTheater()` 挂上来。
  track(() => slots.inject('shell.overlay', () => slots.register(
    { name: 'shell.overlay', id: THEATER_ID },
    LiveTheater,
  )), 'shell.overlay')
}
