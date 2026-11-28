// 页面组件的注册表：**页面的界面代码按 id 自动挂到 `PAGES` 上**。
//
// ## 下一个实现者怎么加一页（只建文件，不改这个目录里的任何外壳）
//
//   1. 建目录 `src/live/pages/<id>/`，在里面放 `index.js`，导出 `Component`（React 组件）：
//
//        // src/live/pages/chat/index.js
//        import { h } from '../../react.js'
//        export function Component() { return h('div', null, '聊天') }
//
//      `<id>` 必须与 `lib/live/pages.js` 的 `PAGES` 里已经存在的 id 完全一致
//      （`profile` / `chat` / `ai` / `sns` / `contacts` / `resources` /
//       `analytics` / `annual-report` / `footprint` / `export` / `backup`）。
//
//   2. 目录建好之后，`npm run build:client` 重新生成 `client.js`。扫描器在
//      `scripts/build-client.mjs`（`pageComponentsModule()`）里——**不是**这个文件，
//      也**不是** `lib/live/pages.js`（那里只有 id 表）。还没建目录的页面显示占位
//      「<页面名> 建设中」。
//
// 想加一页**新**页面（不在上面 11 个里），要改的是 `lib/live/pages.js` 的 `PAGES`
// ——那是 id/标签/顺序的唯一来源，Host 的 `ui.set` 也认它。本目录只负责「id -> 组件」。
//
// 判定的唯一规则同样是 `lib/live/pages.js` 的 `isPageId`：`pageComponent(id)` 认不出的
// id **当场返回 `undefined`**，不悄悄落到某个缺省页——`pages.js` 的薄壳据此画占位，
// 调用要不要兜底由调用方决定（与 Host 的 `ui.set` 对同一个 id 给出同一个答案）。
//
// ## 为什么用构建期扫描而不是一张手写的 import 表
//
// 手写表意味着每加一页都要回来编辑这个文件，两个任务同时加页必然冲突；
// 而 esbuild 的静态分析不能扫目录，所以这一步放在 `scripts/build-client.mjs` 里：
// 先把这个目录扫成一张「id -> 相对路径」的表，注入成 `wechat-live:page-components`
// 这个虚拟模块。**构建产物里仍然是静态 import**，浏览器端没有任何动态加载。
//
// 在本仓库里直接 `node` 跑（不经过构建）时这个虚拟模块不存在，注册表为空、全部页面走占位——
// 这正是单元测试期望的形态（它们只验注册结构，不验页面内容）。

// 虚拟模块 id：由 `scripts/build-client.mjs` 提供。内容是**静态 import 的命名空间**，
// 每个页面一条，形如：
//
//   import * as page_chat from "../pages/chat/index.js"
//   export const components = { "chat": page_chat, … }
//
// 它不是一个文件路径；用这个看着不像路径的字符串，才不会与真实文件撞名。
//
// **为什么必须是静态 `import * as`、而不是 `() => import(...)` 懒加载包装**：
// 页面组件要在**同步渲染**里取到（`shell/pages.js` 的薄壳在渲染时调 `pageComponent(id)`），
// 而 `() => import(...)` 返回的是 Promise（thenable）。同步渲染拿不到「已经加载完」的组件，
// 只能把一个 thenable 当组件交给 React——React 会把它当**函数组件**渲染，画出来一片空。
// 这个坑真的发生过（当时 11 页全部空白）。构建期一次性 `import * as` 就不存在这个窗口：
// 模块在加载时就已经求值完，注册表里永远是**模块命名空间对象**，不是 Promise。
//
// 不经过构建（直接 `node` 跑测试）时解析不到这个虚拟模块，注册表就是空的，所有页面走占位。
import { components } from 'wechat-live:page-components'
import { isPageId } from '../../../lib/live/pages.js'

/** 页面 id -> 组件模块（命名空间对象）。 */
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
 *
 * ⚠️ 先过 `isPageId`：目录名写错（例如 `annul-report`）在构建期照样能打进注册表，
 * 但那个 id 永远不会被导航点到——以前它**静默**变成一张没人访问的页面，谁也不知道。
 * 现在这类 id 在这里就被拒：`implementedPages()` 里看不到它，测试拿它一照就知道。
 *
 * @param {string} id
 */
export function pageComponent(id) {
  if (!isPageId(id)) return undefined
  return toComponent(Object.hasOwn(registry, id) ? registry[id] : undefined)
}

/** 已经实现了的页面 id（给测试与调试用）。 */
export function implementedPages() {
  return Object.keys(registry).filter((id) => pageComponent(id) !== undefined)
}

/** 注册表里**有目录、但 id 不在 `PAGES` 里**的条目（构建脚本写错时的信号，测试据此报警）。 */
export function unknownPages() {
  return Object.keys(registry).filter((id) => !isPageId(id)).sort()
}
