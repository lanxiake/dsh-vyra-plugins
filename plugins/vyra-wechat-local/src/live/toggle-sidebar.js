// 「收起 / 展开 DSH 左侧菜单」——面板顶栏左上角那一颗图标。
//
// ## 为什么又是「登记回调」
//
// 收起宿主侧栏是 `ctx.layout.toggleSidebar()`（见宿主 `dsh-client-ui-layout` 的
// `ILayout`：`toggle the sidebar panel (closed ⟷ contract default width)`）。它**只存在于
// `apply(ctx)` 那个作用域里**，而面板组件（`shell/app.js`）拿不到 `ctx`——与「打开设置」
// （`open-settings.js`）、「打开 Live」（`open-live.js`）是同一条约束。所以照那两个文件的既有
// 模式：`entry.js` 在 `apply` 里把 `layout.toggleSidebar` 登记进本模块的模块级回调，面板
// 按钮点击时调它。
//
// ## 拿不到时不假装
//
// 宿主没给 `layout`（旧版本 / 单测里没有），或者 `layout` 上没有 `toggleSidebar`
// （宿主换了一版实现）：`toggleDshSidebar()` 回 `false`，`canToggleDshSidebar()` 回 `false`，
// 面板上那一颗按钮**变灰 + `title` 写清原因**——绝不静默返回 `true`，也绝不把「没反应」
// 说成「已经收起了」。
//
// ## 不自己猜「现在是收起还是展开」
//
// `layout` 的公开面只有 `toggleSidebar()`，**没有**「侧栏当前是开还是关」的读法
// （`ILayout` 里只有 `panelInfo` 与几个动作）。面板里再存一份「收起了没有」就是第二套真相：
// 用户按 `Ctrl+B`（宿主命令 `sidebar.left.toggle` 也走同一个 `toggleSidebar`）、或者宿主的
// 抽屉/窄屏自己收起时，面板记的那一份立刻是错的，按钮文案会说反。所以按钮只承诺「点一下
// 切换一次」，文案也照实写「收起 / 展开」——不显示一个可能说反的状态。

/** 当前登记的切换方式（`null` = 宿主还没给）。 */
let toggler = null

/**
 * 登记「收起 / 展开 DSH 左侧菜单」的实现。由 `entry.js` 在 `apply` 里调用。
 *
 * @param {() => void | Promise<void>} fn 宿主那一侧的实现（`layout.toggleSidebar`）
 * @returns {() => void} 撤销登记（插件卸载时用）
 */
export function registerToggleDshSidebar(fn) {
  toggler = typeof fn === 'function' ? fn : null
  return () => {
    if (toggler === fn) toggler = null
  }
}

/** 宿主接上了没有（面板据此决定按钮能不能点、`title` 说什么）。 */
export function canToggleDshSidebar() {
  return typeof toggler === 'function'
}

/**
 * 切换一次 DSH 左侧菜单。
 *
 * @returns {Promise<boolean>} 真的交给宿主了才算 `true`；没登记或宿主那一下抛了都回 `false`
 */
export async function toggleDshSidebar() {
  if (typeof toggler !== 'function') return false
  try {
    await toggler()
    return true
  } catch {
    return false
  }
}

/**
 * 测试与调试用：与 `OPEN_LIVE_TEST_HOOKS` 同一条理由——面板用的是打包进产物的那一份模块，
 * 测试 `import` 源码拿到的是**另一个实例**。所以这几个钩子要经 `entry.js` 挂到插件对象上
 * （`liveSettings.sidebar`），从那里摆出「宿主给了 / 没给」两种状态才验得准。
 * 宿主不认识这个字段，也不会用它。
 */
export const TOGGLE_SIDEBAR_TEST_HOOKS = Object.freeze({
  registered: canToggleDshSidebar,
  toggle: toggleDshSidebar,
  register: registerToggleDshSidebar,
  reset: () => {
    toggler = null
  },
})
