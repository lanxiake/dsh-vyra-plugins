// 页间跳转的**唯一**通道：`goTo(page, target)`。
//
// ## 为什么不是全局事件总线
//
// 「从通讯录点『看聊天』→ 切到聊天页 → 聊天页选中那个会话」要跨两个页面组件，而页面之间
// 没有共同的父组件（`shell/app.js` 只渲染 `PAGES` 里当前这一个），宿主也不传状态。
// 三条路：
//
//   1. **宿主路由**：`shell/app.js` 的 `select(id)` 只切页，参数进不去（`ui.set` 只认 `page`
//      一个字段）。要扩它就得动外壳与 `lib/live/pages.js`——而那是「页面 id 的唯一来源」，
//      不该为一个跳转参数改它。
//   2. **事件总线**：`emit('open-conversation', …)` + 聊天页订阅。能用，但订阅方要在
//      **挂载之后**才收得到：目标页还没挂载时（用户此刻在通讯录）事件就丢了，于是又得配一套
//      「补发 / 重放」，最后长成一个有生命周期隐患的小框架。
//   3. **模块级的一次性目标（本文件）**：切走之前把「要打开什么」写在一个模块变量里，
//      目标页挂载时**取一次**（`takeTarget()`）。同一次插件加载内所有页面共享一个模块作用域
//      （`shell/theater.js` 已经是这个做法）。没有订阅、没有重放：目标页是**因为这次跳转才被
//      挂载**的，它挂载时读一定读得到。
//
// 选了 3。代价是「目标只能被消费一次」，而这正是跳转的语义：用户自己点导航栏离开再回来，
// 不该又被拽回上次那个会话。
//
// ## 谁负责切页
//
// 切页只有 `shell/app.js` 的 `select(id)` 一个入口（它同时负责 `ui.set` 落盘）。页面拿不到它，
// 所以主面板在渲染期用 `setPageNavigator` 把**当前那个** `select` 登记进来。
// 用登记而不是让页面直接 import 外壳：外壳经 `pages.js` → `registry.js` 也 import 页面，
// 反过来再 import 就成了循环依赖，esbuild 打包时谁先求值会变成一个说不清的问题。
//
// ## 目标形状
//
//   goTo('chat', { talker, name })     → 聊天页打开这个会话（`talker` 是会话 id，不是名字）
//   goTo('sns',  { author, name })     → 朋友圈页只看这个人的动态（`author` 同 `talker`）
//
// 目标**只是页面自己认识的字段**：本文件不解释 `talker`，也不决定「找不到会话怎么办」——
// 那要目标页自己说。

/** 当前主面板提供的切页函数（主面板每次渲染都登记一次，幂等）。 */
let navigate = null

/** 还没被目标页消费的跳转目标。 */
let pending = null

/** 主面板是不是已经登记好了切页入口（页面据此决定「看聊天」能不能点）。 */
export function canNavigate() {
  return typeof navigate === 'function'
}

/**
 * 登记主面板的切页入口。由 `shell/app.js` 在渲染期调用（每次渲染都一样，幂等）。
 * @param {(pageId: string) => void} fn
 */
export function setPageNavigator(fn) {
  navigate = typeof fn === 'function' ? fn : null
}

/**
 * 跳到某一页，并给那一页留一个目标。
 *
 * @param {string} pageId 页面 id（`lib/live/pages.js` 里那 11 个之一）
 * @param {object} [target] 目标页挂载时用 `takeTarget()` 取走；不给就不留
 * @returns {boolean} 主面板还没登记切页入口时返回 `false`（此时什么都没发生）
 */
export function goTo(pageId, target) {
  if (typeof navigate !== 'function') return false
  pending = target && typeof target === 'object'
    ? { page: pageId, ...target }
    : null
  navigate(pageId)
  return true
}

/**
 * 取走留给**本页**的目标并清空。目标属于别的页、或根本没有，返回 `null`。
 *
 * 只取一次：看到之后再渲染（换号、重试、点别的行）不会再拿到旧目标——否则用户关掉会话、
 * 换个账号，页面又会自己打开上一个会话。
 *
 * @param {string} pageId 调用方自己的页面 id
 */
export function takeTarget(pageId) {
  if (!pending || pending.page !== pageId) return null
  const target = pending
  pending = null
  return target
}

/** 还没被消费的目标（调试与测试用；页面别拿它代替 `takeTarget`）。 */
export function peekTarget() {
  return pending
}

/**
 * 清掉遗留的目标并忘记切页入口。
 *
 * **测试用**（每个用例从一个干净的状态开始）。为什么这个钩子要出现在产物里：插件的产物是
 * 一个闭包，测试只能从外面调函数；而 `test/live/*.mjs` 直接 `import('src/live/navigate.js')`
 * 拿到的是**另一个模块实例**（产物是打包进来的一份），改不到页面真正用的那个。
 */
export function resetNavigation() {
  pending = null
  navigate = null
}

/**
 * 挂到插件对象上的**测试钩子**（`entry.js` 的 `apply` 已经把它挂好了）。
 *
 * 为什么需要它而在产物里而不是只在源码里：页面用的是打包进产物的那一份模块，测试
 * `import('src/live/navigate.js')` 拿到的是**另一份**实例——改不到、也看不到页面用的那份。
 * 要"看页面到底留下了什么目标 / 替页面发起一次跳转"，唯一的办法是经由产物对象问。
 * 三个函数都不改变运行时行为（宿主不认识这个字段，也不会用它）。
 */
export const NAVIGATION_TEST_HOOKS = Object.freeze({
  peek: peekTarget,
  reset: resetNavigation,
  goTo,
  takeTarget,
})
