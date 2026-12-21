/**
 * 沉浸模式透明 HUD：默认折叠为一枚小胶囊（时间 + 未完成待办数）。
 *
 * 交互（Apple 通知中心式）：
 *   · 默认折叠，只占一小枚胶囊；可按住自由拖动到屏幕任意位置（避开原生按钮），
 *     位置由宿主写入偏好并跨重启记住；双击胶囊复位到默认右上角；
 *   · 鼠标移入自动展开；移出自动收起（点击胶囊可固定展开，再点 / 点外部 / Esc 收起）；
 *   · 展开后显示：完整时间（时:分:秒）+ 日期星期 + 今日进度 + 今日待办列表；
 *     面板绝对定位跟随胶囊，靠近边缘时自动翻转，不超出视口；
 *   · 点击待办切换 完成 / 待办，状态由入口写入偏好并同步给背景 iframe；
 *   · 房间设置里可整体隐藏（html[data-whale-hud="off"]）。
 */
import { el } from './ui.js'

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
const STATE_TAG = { doing: '进行中', todo: '待办', done: '完成' }
const HOVER_CLOSE_DELAY_MS = 160
const DRAG_THRESHOLD_PX = 4
const VIEWPORT_MARGIN_PX = 8
const PANEL_WIDTH_PX = 222
const PANEL_FALLBACK_HEIGHT_PX = 250
const pad2 = (n) => String(n).padStart(2, '0')
const clamp = (n, min, max) => Math.min(max, Math.max(min, n))

export function createHud({ onToggleTodo, onPositionChange } = {}) {
  const timeEl = el('span', { class: 'whale-hud-time', text: '--:--' })
  const panelTimeEl = el('span', { class: 'whale-hud-time whale-hud-time-lg', text: '--:--' })
  const secEl = el('span', { class: 'whale-hud-sec', text: '--' })
  const dateEl = el('div', { class: 'whale-hud-date', text: '加载中…' })
  const barEl = el('i')
  const countsEl = el('span', { class: 'whale-hud-counts', text: '…' })
  const listEl = el('div', { class: 'whale-hud-list' })
  const badgeEl = el('span', { class: 'whale-hud-badge', text: '0', title: '未完成待办' })

  const capsule = el(
    'button',
    {
      type: 'button',
      class: 'whale-glass whale-hud-capsule',
      'aria-expanded': 'false',
      'aria-controls': 'whale-hud-panel',
      'aria-label': '展开时钟与待办',
      title: '时钟与今日待办 · 按住拖动位置，双击复位',
    },
    [el('span', { class: 'whale-hud-dot', 'aria-hidden': 'true' }), timeEl, badgeEl],
  )

  const collapseBtn = el('button', {
    type: 'button',
    class: 'whale-hud-collapse',
    'aria-label': '收起 HUD',
    title: '收起',
    text: '⌃',
    onClick: () => collapse(),
  })

  const panel = el(
    'section',
    { id: 'whale-hud-panel', class: 'whale-glass whale-hud-panel', 'aria-label': '今日', hidden: true },
    [
      el('header', { class: 'whale-hud-top' }, [
        el('div', { class: 'whale-hud-clock-main' }, [panelTimeEl, secEl, collapseBtn]),
        dateEl,
        el('div', { class: 'whale-hud-progress', title: '今日进度' }, [barEl]),
      ]),
      el('footer', { class: 'whale-hud-todos' }, [
        el('header', { class: 'whale-hud-head' }, [el('b', { text: '今日待办' }), countsEl]),
        listEl,
      ]),
    ],
  )

  const root = el(
    'aside',
    {
      id: 'whale-hud',
      'data-expanded': 'false',
      'data-positioned': 'default',
      'data-placement-x': 'end',
      'data-placement-y': 'below',
      'aria-label': '鲸屋时钟与待办',
    },
    [capsule, panel],
  )

  let expanded = false
  let pinned = false
  let closeTimer = 0
  let position = null // { x, y } | null（null = 默认右上角）
  let currentLeft = null
  let currentTop = null
  let drag = null
  let suppressClick = false
  let suppressTimer = 0

  const clearCloseTimer = () => {
    if (closeTimer) {
      clearTimeout(closeTimer)
      closeTimer = 0
    }
  }

  /* ---------- 定位 / 面板翻转 ---------- */

  function updatePlacement() {
    const rect = capsule.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const fitsEnd = rect.right - PANEL_WIDTH_PX >= VIEWPORT_MARGIN_PX
    root.dataset.placementX = fitsEnd ? 'end' : 'start'
    const panelHeight = expanded && panel.offsetHeight > 0 ? panel.offsetHeight : PANEL_FALLBACK_HEIGHT_PX
    const spaceBelow = window.innerHeight - rect.bottom - VIEWPORT_MARGIN_PX
    const spaceAbove = rect.top - VIEWPORT_MARGIN_PX
    root.dataset.placementY = spaceBelow < panelHeight + 8 && spaceAbove >= panelHeight + 8 ? 'above' : 'below'
  }

  function applyRawPosition(x, y) {
    const rect = root.getBoundingClientRect()
    const width = rect.width || capsule.offsetWidth || 88
    const height = rect.height || capsule.offsetHeight || 30
    const left = clamp(x, VIEWPORT_MARGIN_PX, Math.max(VIEWPORT_MARGIN_PX, window.innerWidth - width - VIEWPORT_MARGIN_PX))
    const top = clamp(y, VIEWPORT_MARGIN_PX, Math.max(VIEWPORT_MARGIN_PX, window.innerHeight - height - VIEWPORT_MARGIN_PX))
    currentLeft = Math.round(left)
    currentTop = Math.round(top)
    root.style.left = `${currentLeft}px`
    root.style.top = `${currentTop}px`
    root.style.right = 'auto'
    root.dataset.positioned = 'custom'
    updatePlacement()
  }

  /** 应用偏好里的位置；null 回退默认右上角（CSS 默认 top/right）。 */
  function applyPosition(pos) {
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) {
      currentLeft = null
      currentTop = null
      root.style.left = ''
      root.style.top = ''
      root.style.right = ''
      root.dataset.positioned = 'default'
      updatePlacement()
      return
    }
    applyRawPosition(pos.x, pos.y)
  }

  /* ---------- 展开 / 收起 ---------- */

  function applyExpanded() {
    root.dataset.expanded = expanded ? 'true' : 'false'
    panel.hidden = !expanded
    capsule.setAttribute('aria-expanded', String(expanded))
    const pending = badgeEl.hidden ? 0 : Number(badgeEl.textContent) || 0
    capsule.setAttribute(
      'aria-label',
      `${expanded ? '收起' : '展开'}时钟与待办${pending > 0 ? `（${pending} 项未完成）` : ''}`,
    )
    updatePlacement()
  }

  function open(pin = false) {
    clearCloseTimer()
    if (pin) pinned = true
    if (expanded) return
    expanded = true
    applyExpanded()
  }

  function collapse() {
    clearCloseTimer()
    pinned = false
    if (!expanded) return
    expanded = false
    applyExpanded()
  }

  function scheduleClose() {
    if (!expanded || pinned || drag?.moved) return
    clearCloseTimer()
    closeTimer = setTimeout(() => {
      closeTimer = 0
      if (!pinned) collapse()
    }, HOVER_CLOSE_DELAY_MS)
  }

  /* ---------- 胶囊拖动 ---------- */

  function clearDragVisual() {
    drag = null
    root.dataset.dragging = 'false'
    delete document.documentElement.dataset.whaleHudDragging
  }

  function endDrag(event, { cancelled = false } = {}) {
    if (!drag) return
    const state = drag
    if (event && capsule.hasPointerCapture?.(state.pointerId)) {
      try {
        capsule.releasePointerCapture(state.pointerId)
      } catch {
        /* 指针已失效时忽略 */
      }
    }
    clearDragVisual()
    if (!state.moved) return
    if (cancelled) {
      applyPosition(position)
      return
    }
    position = { x: currentLeft ?? state.left, y: currentTop ?? state.top }
    suppressClick = true
    if (suppressTimer) clearTimeout(suppressTimer)
    suppressTimer = setTimeout(() => {
      suppressTimer = 0
      suppressClick = false
    }, 400)
    updatePlacement()
    onPositionChange?.({ ...position }, { reset: false })
    // 松手后指针通常仍停在胶囊上：补一次「悬停展开」，避免必须移出再移入才响应
    if (capsule.matches?.(':hover')) open(false)
  }

  const onCapsuleClick = () => {
    if (suppressClick) {
      suppressClick = false
      return
    }
    if (!expanded) open(true)
    else if (!pinned) {
      // 悬停展开后点一下：固定展开（鼠标移开也不收起）
      pinned = true
      clearCloseTimer()
    } else collapse()
  }

  const onCapsulePointerDown = (event) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return
    if (drag) return
    clearCloseTimer()
    const rect = root.getBoundingClientRect()
    drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      left: rect.left,
      top: rect.top,
      moved: false,
    }
    try {
      capsule.setPointerCapture?.(event.pointerId)
    } catch {
      /* ignore */
    }
  }

  const onCapsulePointerMove = (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return
    if (!drag.moved) {
      drag.moved = true
      root.dataset.dragging = 'true'
      document.documentElement.dataset.whaleHudDragging = 'on'
      collapse()
    }
    event.preventDefault()
    applyRawPosition(drag.left + dx, drag.top + dy)
  }

  const onCapsulePointerUp = (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return
    endDrag(event)
  }

  const onCapsulePointerCancel = (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return
    endDrag(event, { cancelled: true })
  }

  const onCapsuleDoubleClick = (event) => {
    event.preventDefault()
    if (suppressTimer) clearTimeout(suppressTimer)
    suppressTimer = 0
    suppressClick = false
    position = null
    collapse()
    applyPosition(null)
    onPositionChange?.(null, { reset: true })
  }

  /* ---------- 悬停 / 焦点 / 外部点击 ---------- */

  const onPointerEnter = () => {
    clearCloseTimer()
    if (drag?.moved) return
    if (!expanded) open(false)
  }
  const onPointerLeave = () => scheduleClose()
  const onFocusIn = () => {
    if (drag?.moved) return
    if (!expanded) open(false)
  }
  const onFocusOut = (event) => {
    if (root.contains(event.relatedTarget)) return
    scheduleClose()
  }
  const onDocPointerDown = (event) => {
    if (!expanded) return
    if (root.contains(event.target)) return
    collapse()
  }
  const onKeyDown = (event) => {
    if (event.key === 'Escape' && expanded) collapse()
  }
  const onResize = () => {
    applyPosition(position)
  }

  capsule.addEventListener('click', onCapsuleClick)
  capsule.addEventListener('pointerdown', onCapsulePointerDown)
  capsule.addEventListener('pointermove', onCapsulePointerMove)
  capsule.addEventListener('pointerup', onCapsulePointerUp)
  capsule.addEventListener('pointercancel', onCapsulePointerCancel)
  capsule.addEventListener('dblclick', onCapsuleDoubleClick)
  root.addEventListener('pointerenter', onPointerEnter)
  root.addEventListener('pointerleave', onPointerLeave)
  root.addEventListener('focusin', onFocusIn)
  root.addEventListener('focusout', onFocusOut)
  document.addEventListener('pointerdown', onDocPointerDown, true)
  document.addEventListener('keydown', onKeyDown)
  window.addEventListener('resize', onResize)

  /* ---------- 时钟 / 待办渲染 ---------- */

  function tick() {
    const now = new Date()
    const hm = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`
    timeEl.textContent = hm
    panelTimeEl.textContent = hm
    secEl.textContent = pad2(now.getSeconds())
    dateEl.textContent = `${now.getMonth() + 1} 月 ${now.getDate()} 日 · ${WEEKDAYS[now.getDay()]}`
    const secOfDay = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds()
    barEl.style.width = `${((secOfDay / 86400) * 100).toFixed(2)}%`
  }

  function renderTodos(todos = []) {
    const counts = { doing: 0, todo: 0, done: 0 }
    for (const t of todos) counts[t.state] = (counts[t.state] ?? 0) + 1
    countsEl.textContent = `${counts.doing} 进行中 · ${counts.todo} 待办 · ${counts.done} 完成`
    const pending = counts.doing + counts.todo
    badgeEl.textContent = String(pending)
    badgeEl.hidden = pending === 0
    capsule.setAttribute(
      'aria-label',
      `${expanded ? '收起' : '展开'}时钟与待办${pending > 0 ? `（${pending} 项未完成）` : ''}`,
    )
    listEl.replaceChildren()
    if (todos.length === 0) {
      listEl.appendChild(el('p', { class: 'whale-hud-empty', text: '今天还没有待办，去看海吧～' }))
      return
    }
    todos.forEach((t, index) => {
      const row = el(
        'button',
        {
          type: 'button',
          class: 'whale-hud-todo',
          'data-index': String(index),
          'data-state': t.state,
          title: '点击标记完成 / 取消完成',
          onClick: () => onToggleTodo?.(index),
        },
        [
          el('span', { class: 'whale-hud-check', text: t.state === 'done' ? '✓' : '' }),
          el('span', { class: 'whale-hud-todo-text', text: t.text }),
          el('span', { class: 'whale-hud-tag', text: STATE_TAG[t.state] ?? '待办' }),
        ],
      )
      listEl.appendChild(row)
    })
  }

  tick()
  const timer = setInterval(tick, 500)

  return {
    el: root,
    capsule,
    panel,
    get expanded() {
      return expanded
    },
    get dragging() {
      return !!drag?.moved
    },
    open,
    collapse,
    refresh(prefs) {
      renderTodos(prefs?.todos ?? [])
      position = prefs?.hudPosition ?? null
      if (!drag?.moved) applyPosition(position)
    },
    tick,
    dispose() {
      clearInterval(timer)
      clearCloseTimer()
      if (suppressTimer) clearTimeout(suppressTimer)
      document.removeEventListener('pointerdown', onDocPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', onResize)
      delete document.documentElement.dataset.whaleHudDragging
      root.remove()
    },
  }
}