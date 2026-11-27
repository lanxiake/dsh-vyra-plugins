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

export function LiveTheater() {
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
  return h('div', {
    className: 'wl-root wl-theater',
    role: 'dialog',
    'aria-modal': true,
    'data-wechat-live-theater': '',
  }, body)
}
