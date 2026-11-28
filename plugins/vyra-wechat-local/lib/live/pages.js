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
 */
export const PAGES = [
  { id: 'profile', zone: 'top', order: 10, label: '用户画像' },
  { id: 'chat', zone: 'top', order: 20, label: '聊天' },
  { id: 'ai', zone: 'top', order: 30, label: 'AI Agent' },
  { id: 'sns', zone: 'top', order: 40, label: '朋友圈' },
  { id: 'contacts', zone: 'top', order: 50, label: '通讯录' },
  { id: 'resources', zone: 'top', order: 60, label: '资源浏览' },
  { id: 'analytics', zone: 'bottom', order: 10, label: '聊天分析' },
  { id: 'annual-report', zone: 'bottom', order: 20, label: '年度报告' },
  { id: 'footprint', zone: 'bottom', order: 30, label: '我的足迹' },
  { id: 'export', zone: 'bottom', order: 40, label: '导出' },
  { id: 'backup', zone: 'bottom', order: 50, label: '数据库备份' },
]

/** 缺省页：`PAGES` 里排在最前的顶页面（当前是用户画像）。 */
export const DEFAULT_PAGE = [...PAGES]
  .filter((page) => page.zone === 'top')
  .sort((a, b) => a.order - b.order)[0].id

/** 全部页面 id。 */
export const PAGE_IDS = PAGES.map((page) => page.id)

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
