// 面板内的媒体查看器：点开一张图 / 一段视频，在**插件面板内**放大显示。
//
// ## 用户第 5 条
//
//   「聊天和资源浏览、朋友圈浏览都支持图片和视频放大播放。播放的全屏只是右侧面板，
//     不要覆盖左侧菜单栏。」
//
// ## 为什么不能用 `shell.overlay`
//
// 宿主的 `shell.overlay` 是**整框（frame-wide）**的浮层，槽位文档原话：
//
//   "Frame-wide floating layer, above every column and outside their scroll containers."
//
// 也就是说：挂到那里的东西**必然**盖住左侧菜单栏——正是用户不要的效果。
// 它适合 toast / 全局提示，不适合"只在本面板里放大的媒体"。
//
// ## 所以用面板内绝对定位
//
// 查看器渲染在插件内容树的末尾，`position: absolute; inset: 0`，
// 相对最近的**已定位祖先**（插件面板的根，见 `.wl-root` 的 `position: relative`）。
// 于是它只占插件面板那一块，左侧菜单栏与顶部栏都不受影响。
//
// ## 交互
//
//   Esc / 点关闭按钮        关闭
//   ← →                     上一张 / 下一张（有列表时）
//   点遮罩空白处            关闭
import { h, useEffect, useState } from '../react.js'

// ── 模块级小 store ────────────────────────────────────────────────────────
//
// 为什么不走 props：点开大图这件事可能发生在页面树的**很深的地方**
// （聊天消息里的 `<img>`、朋友圈九宫格里的格子、资源页的瓦片），
// 一路把 `onOpen` 传下去要穿过十几层组件，每一层都得为一个自己不用的事件多一个参数。
//
// 这与 `shell/theater.js` 是同一个做法：模块作用域内的 store + 订阅。
// 查看器本体挂在页面根上渲染一次（`<MediaViewerHost />`），谁都可以 `openMediaViewer(...)`。

let viewerState = null
const viewerListeners = new Set()

/** 当前查看器状态（`null` = 没打开）。 */
export function mediaViewerState() {
  return viewerState
}

/**
 * 打开查看器。
 * @param {{ items: Array<{src: string, kind?: 'image'|'video', name?: string}>, index?: number, title?: string }} payload
 */
export function openMediaViewer(payload) {
  const items = (Array.isArray(payload?.items) ? payload.items : []).filter((item) => item?.src)
  if (items.length === 0) return
  viewerState = {
    items,
    index: Math.max(0, Math.min(Number(payload?.index) || 0, items.length - 1)),
    title: typeof payload?.title === 'string' ? payload.title : '',
  }
  for (const listener of viewerListeners) listener(viewerState)
}

/** 关闭查看器。 */
export function closeMediaViewer() {
  viewerState = null
  for (const listener of viewerListeners) listener(null)
}

/** 订阅（给 `useEffect` 用；返回 void 清理函数）。 */
function subscribeViewer(listener) {
  viewerListeners.add(listener)
  return () => {
    viewerListeners.delete(listener)
  }
}

/**
 * 在页面根上挂一个这个组件，页面里的任何地方都能 `openMediaViewer(...)` 打开大图。
 *
 * 它渲染在自己的位置上（`position: absolute`，相对 `.wl-root`），
 * 所以**只占插件面板**，不碰左侧菜单栏（用户第 5 条）。
 */
export function MediaViewerHost() {
  const [state, setState] = useState(() => viewerState)
  useEffect(() => subscribeViewer(setState), [])
  if (!state) return null
  return h(MediaViewer, {
    items: state.items,
    index: state.index,
    title: state.title,
    onIndex: (next) => {
      const clamped = Math.max(0, Math.min(next, state.items.length - 1))
      viewerState = { ...state, index: clamped }
      for (const listener of viewerListeners) listener(viewerState)
    },
    onClose: closeMediaViewer,
  })
}

/**
 * @param {{
 *   items: Array<{ src: string, kind?: 'image'|'video', name?: string }>,
 *   index: number,
 *   onIndex?: (next: number) => void,
 *   onClose: () => void,
 *   title?: string,
 * }} props
 */
export function MediaViewer({ items, index, onIndex, onClose, title }) {
  const list = Array.isArray(items) ? items.filter((item) => item && item.src) : []
  const at = Math.max(0, Math.min(index ?? 0, list.length - 1))
  const current = list[at] ?? null
  const hasPrev = at > 0
  const hasNext = at < list.length - 1

  // 键盘：Esc 关、左右翻。挂 window 而不是元素上——用户可能没先点一下查看器。
  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
        return
      }
      if (event.key === 'ArrowLeft' && hasPrev && typeof onIndex === 'function') {
        event.preventDefault()
        onIndex(at - 1)
      }
      if (event.key === 'ArrowRight' && hasNext && typeof onIndex === 'function') {
        event.preventDefault()
        onIndex(at + 1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [at, hasPrev, hasNext, onIndex, onClose])

  if (!current) return null

  const counter = list.length > 1 ? `${at + 1} / ${list.length}` : ''

  return h('div', {
    className: 'wl-viewer',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': title || '查看媒体',
    'data-media-viewer': '',
    // 点遮罩空白处关闭（点到内容上不算）。
    onClick: (event) => {
      if (event.target === event.currentTarget) onClose()
    },
  },
  // 顶栏：标题 + 计数 + 关闭
  h('div', { className: 'wl-viewer-bar' },
    h('span', { className: 'wl-viewer-title' }, title || current.name || ''),
    counter ? h('span', { className: 'wl-viewer-count' }, counter) : null,
    h('button', {
      type: 'button',
      className: 'wl-viewer-close',
      title: '关闭（Esc）',
      'aria-label': '关闭',
      onClick: onClose,
    }, '✕')),

  // 舞台：媒体本体
  h('div', { className: 'wl-viewer-stage' },
    current.kind === 'video'
      ? h('video', {
        className: 'wl-viewer-media',
        src: current.src,
        controls: true,
        autoPlay: true,
        playsInline: true,
      })
      : h('img', {
        className: 'wl-viewer-media',
        src: current.src,
        alt: current.name || title || '图片',
        // 点击图片本身不关闭（用户可能在拖拽或双击放大）。
        onClick: (event) => event.stopPropagation(),
      })),

  // 左右翻页
  hasPrev
    ? h('button', {
      type: 'button',
      className: 'wl-viewer-nav',
      'data-side': 'prev',
      'aria-label': '上一张',
      onClick: () => onIndex?.(at - 1),
    }, '‹')
    : null,
  hasNext
    ? h('button', {
      type: 'button',
      className: 'wl-viewer-nav',
      'data-side': 'next',
      'aria-label': '下一张',
      onClick: () => onIndex?.(at + 1),
    }, '›')
    : null)
}