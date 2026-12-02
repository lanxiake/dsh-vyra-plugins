// 微信 Live 的 11 个页面：**id 与判定的唯一来源**。
//
// 客户端（`src/live/shell/pages.js`）要 `id + label + zone + order + Component`；
// Host 侧（`rpc.js` 的 `ui.set`）只需要判断「这个 id 是不是一个真的页面」。
// 两边共用这一个文件，别在任一侧另抄一份字符串——`ui.set` 与顶/底导航一旦各写各的，
// 存进去的页就会变成「刷新后跳回首页」这一类难查的 bug。
//
// **判定只有一条规则：`isPageId()`**。`pageById()`、客户端的 `pageComponent()`（它在
// `src/live/shell/registry.js` 里，同样 import 本文件）都走它，认不出就返回 `undefined`，
// **不替调用方决定回哪一页**——「不认识时回缺省页」只写在需要兜底的那一处调用点里
// （`ui.get` 读坏文件、面板恢复失效页），Host 与页面因此不可能给出互相矛盾的答案。
//
// 这里**只有数据**，没有 React：Host 侧 import 它时不该把界面代码拖进来（`registry.js`
// 也在浏览器产物里 import 它——它只有数据，两边都安全）。
//
// 注意：`pageComponent()` 在浏览器产物里也认这一份判定；单测里若没有构建期的注册表，
// 它仍然会先过 `isPageId` 再查表，所以「写错目录名」的页面是**显式不可达**，不是静默可用。

/**
 * 顶栏（看微信）在前，底栏（算数据、产出文件）在后；`order` 决定各自栏内的先后。
 * `id` 也用作设计文档 §5 里的路由名（如 `/profile`）。
 *
 * **聊天排第一**（用户第二轮反馈第 3 条：「用户画像和聊天位置换一下，默认进入聊天界面」）：
 * 打开面板最常做的是看聊天，画像是要专门去生成/编辑的东西，放在第二位。
 * `DEFAULT_PAGE` 跟着「排在最前的顶页面」走，所以这一处换序同时决定了缺省页。
 */
export const PAGES = [
  { id: 'chat', zone: 'top', order: 10, label: '聊天' },
  { id: 'profile', zone: 'top', order: 20, label: '用户画像' },
  { id: 'ai', zone: 'top', order: 30, label: 'AI Agent' },
  { id: 'sns', zone: 'top', order: 40, label: '朋友圈' },
  { id: 'contacts', zone: 'top', order: 50, label: '通讯录' },
  { id: 'resources', zone: 'top', order: 60, label: '资源浏览' },
  { id: 'analytics', zone: 'bottom', order: 10, label: '聊天分析' },
  // 「年度报告」与「我的足迹」按用户要求（2026-12-02）**从导航里隐藏**。
  //
  // `hidden: true` 而不是删掉这一条，因为：
  //   - 页面代码、路由、测试都还在（删了它们会变成"孤儿"）；
  //   - `isPageId()` 仍然认这两个 id，深链（`#/footprint`）还能打开；
  //   - 想恢复只改这一个标记，不用把整条加回来。
  //
  // 导航只画 `!hidden` 的（见 `visiblePages()`）。
  { id: 'annual-report', zone: 'bottom', order: 20, label: '年度报告', hidden: true },
  { id: 'footprint', zone: 'bottom', order: 30, label: '我的足迹', hidden: true },
  { id: 'export', zone: 'bottom', order: 40, label: '导出' },
  { id: 'backup', zone: 'bottom', order: 50, label: '数据库备份' },
]

/**
 * 导航里要画出来的页面（过滤掉 `hidden`）。
 *
 * 顶栏/底栏、方向键、`ui.get` 的缺省页都应该走这个，不能直接用 `PAGES`——
 * 否则隐藏的页面还会占一个位置（方向键会停在一个看不见的项上）。
 */
export function visiblePages() {
  return PAGES.filter((page) => page.hidden !== true)
}

/** 缺省页：`PAGES` 里排在最前的顶页面（当前是聊天）。 */
export const DEFAULT_PAGE = [...PAGES]
  .filter((page) => page.zone === 'top')
  .sort((a, b) => a.order - b.order)[0].id

/** 全部页面 id。 */
export const PAGE_IDS = PAGES.map((page) => page.id)

// ---------------------------------------------------------------------------
// 「新开了哪些页面」——给没配过 `/profile` 的宿主用的那一栏
//
// 面板的缺省页是 `DEFAULT_PAGE`（聊天）。用户从设置页点「去用户画像」时，宿主要能把
// 面板**停在那一页**；但宿主的句柄 `/profile` 是给旧的「用户画像」插件留的，**新装的人
// 没有它**（点了会落到「找不到这一页」）。所以下面这一小段会话内存里记下「本次要停在
// 哪一页」：面板挂载时取走一次（`shell/app.js` 的 `takeRequestedPage`），取走即清。
//
// **为什么这一段住在这里**：设置页（`src/settings/distill-link.js`）与面板（`shell/app.js`）
// 是两个模块实例，而 `lib/live/pages.js` 两边**共用同一份**（判定 `isPageId` 就是这么来的）。
// 别在任一侧另造一份——那正是「设置页说要停在 A、面板停在 B」的来源。
//
// 它只存一个页面 id、不落盘、不碰 DOM：`lib` 侧 import 它时也不会拖进任何界面代码。
let requestedPage = null

function rememberRequested(page) {
  // 认不出的 id **不记**：记下去只会在面板里变出一个「页面不在这个版本里」。
  requestedPage = isPageId(page) ? page : null
  return requestedPage
}

/** 记下「下次打开面板停在那一页」（认不出的 id 不记）。返回真正记下的那个 id（或 `null`）。 */
export function requestPage(page) {
  return rememberRequested(page)
}

/**
 * 取走「要停在哪一页」：**取走即清**（只该被用一次，否则用户下次自己切页会被它拽回去）。
 * 没有请求时回 `null`，调用方走自己的兜底（`ui.get` 读回来的那一页）。
 */
export function takeRequestedPage() {
  const page = requestedPage
  requestedPage = null
  return page
}

/** 只读一眼（测试与调试用）：不会清掉它。 */
export function peekRequestedPage() {
  return requestedPage
}

/** 是不是一个真的页面 id —— **全插件唯一的判定**。 */
export function isPageId(value) {
  return typeof value === 'string' && PAGE_IDS.includes(value)
}

/**
 * 按 id 取页面定义；认不出返回 `undefined`。
 *
 * 这里**不做**「回缺省页」的兜底：那是调用方的策略（外来的输入可以兜底，用户自己点的 id
 * 不该悄悄换成别的页）。底下同样只走 `isPageId`，不另写一套比较。
 */
export function pageById(value) {
  if (!isPageId(value)) return undefined
  return PAGES.find((page) => page.id === value)
}

/** 归一：认识的 id 原样返回，其余一律回到缺省页（坏文件、旧版本存下的已下线页）。 */
export function normalizePage(value) {
  return isPageId(value) ? value : DEFAULT_PAGE
}
