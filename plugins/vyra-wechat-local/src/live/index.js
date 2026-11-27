// 微信 Live 的座位登记：侧栏一行 + 主面板 + 整屏覆盖层。
//
// 只登记这三个座位（设计稿 §2.1），**不碰** `root`、`sidebar`、`main.conversation`，
// 也不动 `shell.overlay` 上的既有登记。三个座位各自 `inject` + `track`，
// 任一个座位被移除其余仍可用：`main` 没了整块不可见，`shell.overlay` 没了就降级为面板内滚动。
import { LiveApp } from './shell/app.js'
import { LiveIcon } from './shell/icon.js'
import { LiveTheater } from './shell/theater.js'

/** 座位 id 与 `main` 的 key 必须是同一个值，否则点侧栏会选中另一块面板。 */
export const LIVE_ID = 'wechat-live'
export const THEATER_ID = 'wechat-live-theater'

/**
 * @param {object} ctx 宿主上下文（需要 `slots`）
 * @param {(dispose: unknown) => void} track 收下清理函数
 */
export function registerLive(ctx, track) {
  track(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
    { name: 'sidebar.panellist', id: LIVE_ID, order: 70, label: () => '微信 Live' },
    LiveIcon,
  )))

  track(() => ctx.slots.inject('main', () => ctx.slots.register(
    { name: 'main', key: LIVE_ID },
    LiveApp,
  )))

  // 平时渲染 `null`；内容由 `shell/theater.js` 的 `openTheater()` 挂上来。
  track(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register(
    { name: 'shell.overlay', id: THEATER_ID },
    LiveTheater,
  )))
}
