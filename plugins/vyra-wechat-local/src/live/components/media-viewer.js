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
import { useRefState } from '../state.js'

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

  /**
   * 缩放状态（用户：「图片预览可以放大缩小图片呀，不然预览什么呢」）。
   *
   * 第一版只做了"铺满显示"，不能放大——那确实称不上预览。现在支持：
   *   滚轮：以光标为中心缩放
   *   + / - 按钮：缩放
   *   双击：在 100% 与 200% 之间切换
   *   拖拽：放大后平移
   *   0 / 「适应」按钮：回到适应窗口
   *
   * 用 `useState` 存 `{ scale, x, y }`，换图时重置（否则看第二张还是上一张的缩放位置）。
   */
  const [view, setView] = useState(() => ({ scale: 1, x: 0, y: 0 }))
  const stageRef = useRefState(null)
  const dragRef = useRefState(null)

  const MIN_SCALE = 0.25
  const MAX_SCALE = 8

  // 换图：重置缩放与位置
  useEffect(() => {
    setView({ scale: 1, x: 0, y: 0 })
  }, [at])

  const clamp = (value) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, value))

  /** 缩放（`factor` 为倍数）。超过 1 时才有平移的意义。 */
  const zoomBy = (factor) => {
    setView((previous) => {
      const scale = clamp(previous.scale * factor)
      // 缩小回适应大小时，把平移也归零（否则图会飘在角落）
      return scale <= 1 ? { scale, x: 0, y: 0 } : { ...previous, scale }
    })
  }

  /** 以某个点为中心缩放（滚轮用）。 */
  const zoomAt = (clientX, clientY, factor) => {
    const stage = stageRef.current
    if (!stage) {
      zoomBy(factor)
      return
    }
    const rect = stage.getBoundingClientRect()
    const originX = clientX - rect.left - rect.width / 2
    const originY = clientY - rect.top - rect.height / 2
    setView((previous) => {
      const scale = clamp(previous.scale * factor)
      if (scale <= 1) return { scale, x: 0, y: 0 }
      const ratio = scale / previous.scale
      return {
        scale,
        x: originX - (originX - previous.x) * ratio,
        y: originY - (originY - previous.y) * ratio,
      }
    })
  }

  // 滚轮缩放：必须 `passive: false` 才能 preventDefault（否则会把整页滚走）。
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return undefined
    const onWheel = (event) => {
      event.preventDefault()
      zoomAt(event.clientX, event.clientY, event.deltaY < 0 ? 1.15 : 1 / 1.15)
    }
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => stage.removeEventListener('wheel', onWheel)
  })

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

  // 舞台：媒体本体 + 缩放平移
  h('div', {
    className: 'wl-viewer-stage',
    ref: (node) => {
      stageRef.current = node
    },
    // 拖拽平移（只在放大后生效）
    onPointerDown: (event) => {
      if (view.scale <= 1) return
      event.preventDefault()
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originX: view.x,
        originY: view.y,
      }
      event.currentTarget.setPointerCapture?.(event.pointerId)
    },
    onPointerMove: (event) => {
      const drag = dragRef.current
      if (!drag || drag.pointerId !== event.pointerId) return
      setView((previous) => ({
        ...previous,
        x: drag.originX + (event.clientX - drag.startX),
        y: drag.originY + (event.clientY - drag.startY),
      }))
    },
    onPointerUp: (event) => {
      dragRef.current = null
      event.currentTarget.releasePointerCapture?.(event.pointerId)
    },
    onPointerCancel: () => {
      dragRef.current = null
    },
  },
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
      // 缩放与平移：用 transform（GPU 加速，不会让图片重新解码）
      style: {
        transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
        cursor: view.scale > 1 ? 'grab' : 'zoom-in',
        transition: view.scale <= 1 ? 'transform 0.15s ease' : 'none',
      },
      // 双击：在适应与 200% 之间切换
      onDoubleClick: (event) => {
        event.stopPropagation()
        const stage = stageRef.current
        if (view.scale > 1) {
          setView({ scale: 1, x: 0, y: 0 })
          return
        }
        if (stage) {
          const rect = stage.getBoundingClientRect()
          zoomAt(event.clientX, event.clientY, 2)
        } else {
          setView({ scale: 2, x: 0, y: 0 })
        }
      },
      // 点击图片本身不关闭（用户可能在拖拽或双击）
      onClick: (event) => event.stopPropagation(),
      draggable: false,
    })),

  // 缩放工具条：左下角，显示当前倍率
  h('div', { className: 'wl-viewer-zoom' },
    h('button', {
      type: 'button',
      className: 'wl-viewer-zoom-btn',
      title: '缩小（滚轮向下）',
      'aria-label': '缩小',
      onClick: () => zoomBy(1 / 1.25),
    }, '−'),
    h('button', {
      type: 'button',
      className: 'wl-viewer-zoom-value',
      title: '点一下回到适应窗口',
      onClick: () => setView({ scale: 1, x: 0, y: 0 }),
    }, `${Math.round(view.scale * 100)}%`),
    h('button', {
      type: 'button',
      className: 'wl-viewer-zoom-btn',
      title: '放大（滚轮向上）',
      'aria-label': '放大',
      onClick: () => zoomBy(1.25),
    }, '+')),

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