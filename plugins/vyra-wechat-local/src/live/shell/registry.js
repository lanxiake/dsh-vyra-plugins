// 页面组件的注册表：**页面的界面代码按 id 自动挂到 `PAGES` 上**。
//
// ## 下一个实现者怎么加一页（只建文件，不改这个目录里的任何外壳）
//
//   1. 在 `src/live/pages/<id>/index.js` 里导出 `Component`（React 组件）：
//
//        // src/live/pages/chat/index.js
//        import { h } from '../../react.js'
//        export function Component() { return h('div', null, '聊天') }
//
//      `<id>` 必须与 `lib/live/pages.js` 里已经存在的页面 id 完全一致
//      （`profile` / `chat` / `ai` / `sns` / `contacts` / `resources` /
//       `analytics` / `annual-report` / `footprint` / `export` / `backup`）。
//
//   2. 就这么多。`pages.js` 构建时会扫这个目录，按目录名把组件挂到对应页面；
//      还没建目录的页面继续显示占位「<页面名> 建设中」。
//
// 想加一页**新**页面（不在上面 11 个里），要改的是 `lib/live/pages.js` 的 `PAGES`
// ——那是 id/标签/顺序的唯一来源，Host 的 `ui.set` 也认它。本目录只负责「id -> 组件」。
//
// ## 为什么用构建期扫描而不是一张手写的 import 表
//
// 手写表意味着每加一页都要回来编辑 `pages.js`，两个任务同时加页必然冲突；
// 而 esbuild 的静态分析不能扫目录，所以这一步放在 `scripts/build-client.mjs` 里：
// 先把这个目录扫成一张「id -> 相对路径」的表，注入成 `__PAGE_COMPONENTS__`，
// 再用 esbuild 的虚拟模块 `PAGE_COMPONENTS_ID` 提供它。**构建产物里仍然是静态 import**，
// 浏览器端没有任何动态加载。
//
// 在本仓库里直接 `node` 跑（不经过构建）时这个虚拟模块不存在，注册表为空、全部页面走占位——
// 这正是单元测试期望的形态（它们只验注册结构，不验页面内容）。

// 虚拟模块 id：由 `scripts/build-client.mjs` 提供，内容形如
//   export const components = { chat: () => import('../pages/chat/index.js'), … }
// 它不是一个文件路径；用这个看着不像路径的字符串，才不会与真实文件撞名。
//
// 用**静态** import：esbuild 在构建期把它解析成静态的 `import()`（懒加载，但仍是静态分析，
// 浏览器端没有运行时拼路径）。不经过构建（直接 `node` 跑测试）时解析不到这个虚拟模块，
// 注册表就是空的，所有页面走占位——这正是单元测试期望的形态。
import { components } from 'wechat-live:page-components'

/** 页面 id -> 组件模块。 */
const registry = components ?? {}

/**
 * 把注册表里的一项收敛成组件函数；认不出就当这页还没实现。
 *
 * 注册表由构建脚本生成，每一项是一个**模块命名空间**（`import * as page_chat from '...'`），
 * 所以组件在 `Component` 或 `default` 上。这里**不做任何异步**：页面组件要在同步渲染里取，
 * 一旦拿到 Promise，React 画出来的就是空树。
 */
function toComponent(entry) {
  if (typeof entry === 'function') return entry
  if (entry && typeof entry.Component === 'function') return entry.Component
  if (entry && typeof entry.default === 'function') return entry.default
  return undefined
}

/**
 * 按页面 id 取组件；没有注册就返回 `undefined`（调用方决定要不要用占位）。
 * @param {string} id
 */
export function pageComponent(id) {
  return toComponent(Object.hasOwn(registry, id) ? registry[id] : undefined)
}

/** 已经实现了的页面 id（给测试与调试用）。 */
export function implementedPages() {
  return Object.keys(registry).filter((id) => pageComponent(id) !== undefined)
}
