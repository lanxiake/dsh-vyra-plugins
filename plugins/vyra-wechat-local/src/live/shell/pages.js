// 微信 Live 的 11 个页面：`PAGES = [{ id, label, zone, order, Component }]`。
//
// **顺序、id、标签的唯一来源是 `lib/live/pages.js`**（Host 侧的 `ui.set` 也认同一份），
// 这里只给它挂上 `Component`。别在本文件里另抄一遍 id 或标签——导航、`ui.set` 的校验、
// 刷新后恢复的那一页一旦各写各的，就会以「切不过去 / 刷新跳回首页」的形式出错。
//
// 页面本体按任务逐个替换：现在每个都是占位，居中一行「<页面名> 建设中」。
import { DEFAULT_PAGE, PAGES as PAGE_DEFS } from '../../../lib/live/pages.js'
import { h } from '../react.js'

/** 顶栏（看微信）与底栏（算数据、产出文件）各自按 `order` 排好。 */
function pageDefs(zone) {
  return PAGE_DEFS.filter((page) => page.zone === zone).sort((a, b) => a.order - b.order)
}

/** 占位页：后续任务换成本任务的真实页面。 */
function placeholder(label) {
  function Placeholder() {
    return h('div', { className: 'wl-placeholder' },
      h('p', { className: 'wl-placeholder-text' }, `${label} 建设中`))
  }
  Placeholder.displayName = `WechatLivePlaceholder(${label})`
  return Placeholder
}

/** 11 个页面，按顶/底两栏排好顺序（顶在前）。 */
export const PAGES = [
  ...pageDefs('top'),
  ...pageDefs('bottom'),
].map((page) => ({ ...page, Component: placeholder(page.label) }))

const BY_ID = new Map(PAGES.map((page) => [page.id, page]))

/** 按 id 取页面；不认识的 id 回缺省页（`ui.get` 已经归一过了，这里只是兜底）。 */
export function pageById(id) {
  return BY_ID.get(id) ?? BY_ID.get(DEFAULT_PAGE)
}

export { DEFAULT_PAGE }
