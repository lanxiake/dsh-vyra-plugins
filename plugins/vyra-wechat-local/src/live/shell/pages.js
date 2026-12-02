// 微信 Live 的 11 个页面：`PAGES = [{ id, label, zone, order, Component }]`。
//
// **顺序、id、标签的唯一来源是 `lib/live/pages.js`**（Host 侧的 `ui.set` 也认同一份），
// 这里只按 id 去注册表取 `Component`。别在本文件里另抄一遍 id 或标签——导航、`ui.set` 的
// 校验、刷新后恢复的那一页一旦各写各的，就会以「切不过去 / 刷新跳回首页」的形式出错。
//
// 页面组件怎么加，见 `registry.js` 顶部的说明：**建一个 `src/live/pages/<id>/index.js`
// 就够了，不用回来改这个文件**。扫目录那一步在 `scripts/build-client.mjs`（构建期），
// 所以建完要跑一次 `npm run build:client`。还没建目录的页面显示占位「<页面名> 建设中」。
//
// ⚠️ 两个坑（都真的发生过，见 `test/live/*-page.mjs` 的源码门禁）：
//   - 块注释紧贴一个非导出的 `function`，会让**整个组件**变成一句静默的表达式调用；
//   - 页面组件与 import 进来的助手同名，会在闭包里把 import **遮住**。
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
 * `Component` 是一个**薄壳**：渲染时才向注册表要真正的组件。注册表本身是静态导入的
 * （见 `registry.js` 顶部），薄壳在这里的作用是把「没有实现」的兜底也留在渲染期，
 * 让占位与真页面走同一条路径。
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

/**
 * 全部页面（**含** `hidden: true` 的）。
 *
 * 用户 2026-12-02 要求把「年度报告」「我的足迹」从导航里隐藏。
 * 隐藏只影响**导航**，不影响路由：`BY_ID` 用它建，所以 `#/footprint` 这类深链
 * 仍然能打开那一页——页面代码、测试都还在，只是不再出现在菜单上。
 *
 * 导航请用 `NAV_PAGES` / `pagesOf()`，它们已经过滤掉了隐藏项。
 */
export const PAGES = [
  ...pageDefs('top'),
  ...pageDefs('bottom'),
].map((page) => ({ ...page, Component: lazyPage(page.id, page.label) }))

/**
 * 导航里要画的页面（`hidden` 的不要）。
 *
 * 与 `PAGES` 分开的理由：`pagesOf('all')` 若直接给 `PAGES`，隐藏页仍会占一个位置，
 * 方向键会停在一个看不见的项上。
 */
export const NAV_PAGES = PAGES.filter((page) => page.hidden !== true)

/**
 * 某一栏的页面（已按 `order` 排好）：`NAV_PAGES` 本来就是「顶在前、各自按 order」。
 * `'all'` = 不分栏、一把列出全部**可见**项。
 *
 * 顶栏与底栏**共用这一份**：两栏各写一套过滤，就是「顶栏 5 项、底栏 6 项」这类错位的来源。
 * `nav.js` 从这里转发出去，面板与测试照旧 `import { pagesOf } from './nav.js'`。
 */
export function pagesOf(zone) {
  return zone === 'all' ? NAV_PAGES : NAV_PAGES.filter((page) => page.zone === zone)
}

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
