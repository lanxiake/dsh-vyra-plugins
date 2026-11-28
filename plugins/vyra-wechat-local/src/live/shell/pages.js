// 微信 Live 的 11 个页面：`PAGES = [{ id, label, zone, order, Component }]`。
//
// **顺序、id、标签的唯一来源是 `lib/live/pages.js`**（Host 侧的 `ui.set` 也认同一份），
// 这里只按 id 去注册表取 `Component`。别在本文件里另抄一遍 id 或标签——导航、`ui.set` 的
// 校验、刷新后恢复的那一页一旦各写各的，就会以「切不过去 / 刷新跳回首页」的形式出错。
//
// 页面组件怎么加，见 `registry.js` 顶部的说明：**建一个 `src/live/pages/<id>/index.js`
// 就够了，不用回来改这个文件**。还没建目录的页面显示占位「<页面名> 建设中」。
import { PAGES as PAGE_DEFS, isPageId } from '../../../lib/live/pages.js'
import { h } from '../react.js'
import { pageComponent } from './registry.js'

/** 顶栏（看微信）与底栏（算数据、产出文件）各自按 `order` 排好。 */
function pageDefs(zone) {
  return PAGE_DEFS.filter((page) => page.zone === zone).sort((a, b) => a.order - b.order)
}

/** 占位页：这页还没实现时显示一行「<页面名> 建设中」。 */
function placeholder(label) {
  function Placeholder() {
    return h('div', { className: 'wl-placeholder' },
      h('p', { className: 'wl-placeholder-text' }, `${label} 建设中`))
  }
  Placeholder.displayName = `WechatLivePlaceholder(${label})`
  return Placeholder
}

/**
 * 11 个页面，按顶/底两栏排好顺序（顶在前）。
 *
 * **`Component` 必须是「渲染时才解析」的薄壳，不能在模块加载时把真正的组件固化下来。**
 * 注册表里的每一项是懒加载包装（`() => import('../pages/<id>/index.js')`），模块初始化
 * 那一刻它只返回一个 Promise；在这里同步调 `toComponent` 会把它判成「没有实现」，
 * 于是 11 页全部退回占位，页面看起来永远「建设中」。
 *
 * 薄壳在**渲染**时调用一次 `pageComponent(id)`，那时产物里那次 `import()` 早已完成。
 */
function lazyPage(id, label) {
  function Page() {
    const Component = pageComponent(id) ?? placeholderFor(id, label)
    return h(Component, null)
  }
  Page.displayName = `WechatLivePage(${id})`
  return Page
}

/** 每页一个稳定的占位组件（同一个 id 每次拿到同一个函数）。 */
const placeholders = new Map()
function placeholderFor(id, label) {
  if (!placeholders.has(id)) placeholders.set(id, placeholder(label))
  return placeholders.get(id)
}

export const PAGES = [
  ...pageDefs('top'),
  ...pageDefs('bottom'),
].map((page) => ({ ...page, Component: lazyPage(page.id, page.label) }))

const BY_ID = new Map(PAGES.map((page) => [page.id, page]))

/**
 * 按 id 取页面；认不出返回 `undefined`。
 *
 * 判定只用 `lib/live/pages.js` 的 `isPageId`（与 Host 的 `ui.set` 同一条规则），
 * 这里**不**再自带一套「不认识就回缺省页」的软规则——要不要兜底由调用方决定。
 */
export function pageById(id) {
  if (!isPageId(id)) return undefined
  return BY_ID.get(id)
}
