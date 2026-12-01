// 挂到 `shell.overlay` 的整屏覆盖层（年度报告全屏、大图预览、媒体播放）。
//
// 平时渲染 `null`。后续任务（年度报告、媒体预览）通过这里的 `theaterSlot` 挂内容：
// 视图调用 `openTheater(node)`，`LiveTheater` 订阅后把它渲染成整屏层，`Esc` 关闭。
//
// 为什么用模块级小 store 而不是 props：这个座位与 `main` 是两个独立的注册，
// 宿主不会把面板的状态传过来。同一次插件加载内它们共享一个模块作用域，正好够用。
import { h, useEffect, useState } from '../react.js'

const listeners = new Set()
let current = null

/** 当前要显示的内容（`null` = 不显示）。 */
export function theaterContent() {
  return current
}

/** 换内容并通知覆盖层重渲染。传 `null` 关闭。 */
export function openTheater(node) {
  current = node ?? null
  for (const listener of listeners) listener(current)
}

/** 订阅变化，返回退订函数（直接给 `useEffect` 用）。 */
export function subscribeTheater(listener) {
  listeners.add(listener)
  // 必须返回 void：返回 `Set.delete` 的布尔值会让 effect 的清理函数「有返回值」，
  // React 会把非函数返回值当成写错的清理函数。
  return () => {
    listeners.delete(listener)
  }
}

/** `Esc` 关闭。 */
function onKeyDown(event) {
  if (event.key === 'Escape') openTheater(null)
}

/**
 * 整屏覆盖层。
 *
 * ⚠️ 用户第 6 条报的「点击分析后弹窗无法退回」，根因有两条：
 *
 *   1. **只有 Esc 能关**——而 Esc 在很多状态（输入框聚焦、焦点在 iframe/图片上）
 *      不会到达 document。必须有一个**看得见、点得到的关闭按钮**；
 *   2. 覆盖层本身没有定位样式（见 `.wl-theater` 的注释），于是它不是"浮在上面"，
 *      而是插进文档流——用户根本分不清它在哪，也就不知道怎么退。
 *
 * 现在：右上角固定一个关闭按钮 + Esc + 点遮罩空白处（只在整屏模式下）。
 *
 * @param {{ panelOnly?: boolean }} [options]
 *   `panelOnly` = 只铺满**右侧面板**，不盖住左侧菜单（媒体预览用，用户第 5 条）。
 */
export function LiveTheater({ panelOnly = false } = {}) {
  const [node, setNode] = useState(() => current)

  useEffect(() => subscribeTheater(setNode), [])

  useEffect(() => {
    if (node === null) return undefined
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [node])

  if (node === null) return null
  // 挂进来的可以是元素，也可以是组件（`openTheater(TheReport)`）。
  const body = typeof node === 'function' ? h(node) : node

  const close = () => openTheater(null)

  return h('div', {
    // `wl-root` 必须带上：整套 `--wl-*` 变量都定义在它上面，
    // 少这一个类，覆盖层里所有 `var(--wl-*)` 都会失效——那就是"样式全丢"的样子。
    className: `wl-root ${panelOnly ? 'wl-theater-panel' : 'wl-theater-rest'}`,
    role: 'dialog',
    'aria-modal': true,
    'data-wechat-live-theater': '',
    // 点**遮罩空白处**关闭。判断 `target === currentTarget` 是为了不误伤内容里的点击。
    onClick: (event) => {
      if (event.target === event.currentTarget) close()
    },
  },
  h('button', {
    type: 'button',
    className: 'wl-theater-close',
    title: '关闭（Esc）',
    'aria-label': '关闭',
    onClick: close,
  }, '✕'),
  body)
}
