/**
 * 沉浸模式 Dock 菜单（宿主层渲染，Apple 风玻璃条）。
 *
 * 交互（v0.17）：
 *   · 底栏单排：8 个 DSH 原生功能 + 右侧「更多」；
 *   · 点击「更多」不改变底栏宽高，从按钮正上方（侧边布局时朝屏幕内侧）原地弹簧浮出毛玻璃托盘，
 *     托盘里放 4 个鲸屋自有项（房间设置 / 休息角 / 玻璃海 / 隐去界面）；
 *   · 再点「更多」/ 点外部 / Esc 收起；鼠标离开 Dock 区域自动收起；
 *   · 鼠标移到屏幕对应边缘（底部 72px / 左侧 72px / 右侧 72px）自动滑出；
 *   · 按住面板空白处或顶部/侧边拖柄可拖动到屏幕任意边缘：松手吸附到最近的底部 / 左侧 / 右侧，
 *     位置由宿主写入偏好（dockPlacement / dockOffset）并跨重启记住；
 *   · 输入框弹层（触发菜单 / 输入浮层选项 / listbox 等）打开时立即让位隐藏并禁用指针事件，
 *     弹层关闭后恢复呼出，避免挡住输入框弹出的选项卡。
 */
import { DOCK_ITEMS, DOCK_PLACEMENTS } from './constants.js'
import { el, iconHtml } from './ui.js'

const REVEAL_EDGE_PX = 72
const HIDE_DELAY_MS = 140
const DRAG_THRESHOLD_PX = 5
// 拖动松手时距离某条边不超过该值才吸附过去；落在中间则回到底部并保留横向位置
const SNAP_EDGE_PX = 120
const EDGE_MARGIN_PX = 12
const VIEWPORT_MARGIN_PX = 8
// 指针停在原生可交互控件上时不呼出 Dock，避免展开后的 Dock 盖住输入 / 按钮。
const INPUT_ZONE_SELECTOR = '[data-composer-input], [contenteditable="true"], [contenteditable=""], textarea, input, select, button, a[href], [role="button"]'
const COMPOSER_INPUT_SELECTORS = ['[data-composer-input]', '[contenteditable="true"]', '[contenteditable=""]', 'textarea']
const COMPOSER_ZONE_MAX_HEIGHT = 260
const COMPOSER_ZONE_BOTTOM_GAP = 8
// 原生弹层 / 输入框卡片区域：指针落在这些区域上不呼出 Dock。
const BLOCKING_UI_SELECTOR = [
  INPUT_ZONE_SELECTOR,
  '[data-composer-card]',
  '[data-trigger-menu]',
  '[data-composer-overlay]',
  '[role="listbox"]',
  '[role="menu"]',
  '[role="dialog"]',
  '[class*="_sidebarCol"]',
  '[class*="_rightbarCol"]',
].join(', ')
// 输入框相关弹层：出现时 Dock 立即让位（隐藏 + pointer-events:none），避免挡住选项。
const POPUP_SELECTORS = [
  '[data-trigger-menu]',
  '[data-composer-overlay] > *',
  '[data-composer-card] [role="listbox"]',
  '[data-composer-card] [role="menu"]',
  '[data-composer-card] [role="dialog"]',
  '[data-composer-card] [aria-haspopup][aria-expanded="true"]',
  '[role="listbox"]',
  '[role="menu"]',
  '[role="dialog"]',
  '[aria-modal="true"]',
]

const clamp = (n, min, max) => Math.min(max, Math.max(min, n))
const raf = (fn) =>
  typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : setTimeout(fn, 16)

/** composer 真实卡片区域（输入框向上找到的、不贴屏幕底的最外层祖先）；用于避让输入框/工具条但不吞掉底部边缘热区。 */
function composerZones() {
  if (typeof document === 'undefined' || typeof window === 'undefined') return []
  let input = null
  for (const selector of COMPOSER_INPUT_SELECTORS) {
    input = document.querySelector(selector)
    if (input) break
  }
  if (!input || typeof input.getBoundingClientRect !== 'function' || input.closest?.('#whale-room-ui')) return []
  const limitBottom = window.innerHeight - COMPOSER_ZONE_BOTTOM_GAP
  let zone = null
  let node = input
  while (node && node !== document.body && node !== document.documentElement) {
    const rect = node.getBoundingClientRect()
    if (!rect || rect.height <= 0) break
    if (rect.height > COMPOSER_ZONE_MAX_HEIGHT || rect.bottom > limitBottom) break
    zone = rect
    node = node.parentElement
  }
  return zone ? [zone] : []
}

/** 元素是否真的可见（挂载、有布局、非隐藏/禁用指针）。 */
function isVisibleNode(node) {
  if (!(node instanceof Element)) return false
  if (node.closest?.('#whale-room-ui')) return false
  if (node.hidden) return false
  if (node.getAttribute('aria-hidden') === 'true') return false
  if (node.getClientRects().length === 0) return false
  const cs = getComputedStyle(node)
  if (cs.display === 'none' || cs.visibility === 'hidden' || cs.pointerEvents === 'none') return false
  return true
}

/** 输入框是否弹出了选项 / 菜单 / 对话框（DSH 原生层级在 Dock 之下，需要 Dock 让位）。 */
export function scanComposerPopup() {
  if (typeof document === 'undefined') return false
  for (const selector of POPUP_SELECTORS) {
    let nodes
    try {
      nodes = document.querySelectorAll(selector)
    } catch {
      continue
    }
    for (const node of nodes) {
      if (isVisibleNode(node)) return true
    }
  }
  return false
}

const MORE_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">' +
  '<circle cx="6" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="18" cy="12" r="1.7"/></svg>'

export function createDock({ icons = null, prefs, onSelect, onToggleExpand, onPlacementChange } = {}) {
  const itemsEl = el('div', { class: 'whale-dock-items' })
  const extraItemsEl = el('div', { class: 'whale-dock-extra-items' })
  const buttons = new Map()
  const badges = new Map()

  const buildButton = (item) => {
    const kind = item.native ? 'native' : 'own'
    const badge = el('i', { class: 'whale-dock-badge', hidden: true })
    const button = el(
      'button',
      {
        type: 'button',
        class: 'whale-dock-item',
        title: item.label,
        'aria-label': item.label,
        'data-id': item.id,
        'data-kind': kind,
        'data-action': item.action,
        onClick: (event) => onSelect?.(item, event),
      },
      [
        el('span', { class: 'whale-dock-ico', html: iconHtml(icons, item.icon) }),
        el('span', { class: 'whale-dock-name', text: item.label }),
        badge,
      ],
    )
    buttons.set(item.id, button)
    badges.set(item.id, badge)
    return button
  }

  for (const item of DOCK_ITEMS) {
    if (item.native) itemsEl.appendChild(buildButton(item))
    else extraItemsEl.appendChild(buildButton(item))
  }

  const moreBtn = el(
    'button',
    {
      type: 'button',
      class: 'whale-dock-more whale-dock-toggle',
      'aria-label': '更多功能',
      'aria-expanded': 'false',
      'aria-controls': 'whale-dock-extra',
      title: '更多鲸屋功能',
      onClick: (event) => {
        event.stopPropagation()
        setExpanded(!expanded)
      },
    },
    [
      el('span', { class: 'whale-dock-ico whale-dock-more-ico', html: MORE_ICON }),
      el('span', { class: 'whale-dock-name', text: '更多' }),
    ],
  )

  const grip = el('span', {
    class: 'whale-dock-grip',
    title: '按住拖动移动菜单位置（松手吸附到最近边缘）',
    'aria-hidden': 'true',
  })

  const panel = el('div', { class: 'whale-glass whale-dock-panel' }, [
    grip,
    itemsEl,
    el('div', { class: 'whale-dock-tools' }, [moreBtn]),
  ])

  const extra = el('div', { id: 'whale-dock-extra', class: 'whale-glass whale-dock-extra', role: 'menu', 'aria-label': '更多鲸屋功能' }, [
    el('div', { class: 'whale-dock-extra-title', text: '鲸屋' }),
    extraItemsEl,
  ])

  const root = el(
    'div',
    { id: 'whale-dock', class: 'whale-dock', 'data-show': 'false', 'data-expanded': 'false', 'data-placement': 'bottom', 'data-yield': 'false', 'aria-hidden': 'true' },
    [extra, panel],
  )

  let expanded = !!prefs?.dockExpanded
  let mode = prefs?.mode ?? 'immersive'
  let placement = DOCK_PLACEMENTS.includes(prefs?.dockPlacement) ? prefs.dockPlacement : 'bottom'
  let offset = typeof prefs?.dockOffset === 'number' && Number.isFinite(prefs.dockOffset) ? clamp(prefs.dockOffset, 0, 1) : 0.5
  let overDock = false
  let nearEdge = false
  let focused = false
  let visible = false
  let popupOpen = false
  let popupCheckRaf = 0
  let hideTimer = 0
  let drag = null
  let suppressClick = false
  let suppressClickTimer = 0
  let popupObserver = null

  const applyExpanded = () => {
    root.dataset.expanded = expanded ? 'true' : 'false'
    moreBtn.setAttribute('aria-expanded', String(expanded))
    moreBtn.setAttribute('aria-label', expanded ? '收起更多功能' : '展开更多功能')
    moreBtn.title = expanded ? '收起鲸屋功能' : '更多鲸屋功能'
    extra.setAttribute('aria-hidden', expanded ? 'false' : 'true')
  }

  /** 同步本地展开态并通知宿主写回偏好（点外部 / Esc / 鼠标离开收起时不会与 store 脱节）。 */
  const setExpanded = (next, { notify = true } = {}) => {
    const value = !!next
    if (value === expanded) return
    expanded = value
    applyExpanded()
    if (notify) onToggleExpand?.(expanded)
  }

  const applyVisible = (next) => {
    if (visible === next) return
    visible = next
    root.dataset.show = next ? 'true' : 'false'
    root.setAttribute('aria-hidden', next ? 'false' : 'true')
  }

  const collapse = () => setExpanded(false)

  const recompute = (immediate = false) => {
    if (hideTimer) {
      clearTimeout(hideTimer)
      hideTimer = 0
    }
    if (drag && drag.moved) {
      applyVisible(true)
      return
    }
    const shouldShow = mode === 'immersive' && !popupOpen && (overDock || nearEdge || focused)
    if (shouldShow) {
      applyVisible(true)
      return
    }
    if (visible && popupOpen) {
      // 弹层出现：不等延迟，立刻让位
      applyVisible(false)
      collapse()
      return
    }
    if (immediate) {
      applyVisible(false)
      return
    }
    hideTimer = setTimeout(() => {
      hideTimer = 0
      if (!overDock && !nearEdge && !focused) {
        applyVisible(false)
        collapse()
      }
    }, HIDE_DELAY_MS)
  }

  /* ---------- 输入框弹层让位 ---------- */

  const syncPopupState = () => {
    const open = scanComposerPopup()
    if (open === popupOpen) return
    popupOpen = open
    root.dataset.yield = open ? 'true' : 'false'
    if (open) {
      overDock = false
      nearEdge = false
      focused = false
      if (hideTimer) {
        clearTimeout(hideTimer)
        hideTimer = 0
      }
      applyVisible(false)
      collapse()
    } else {
      recompute()
    }
  }
  const schedulePopupSync = () => {
    if (popupCheckRaf) return
    popupCheckRaf = raf(() => {
      popupCheckRaf = 0
      syncPopupState()
    })
  }

  /* ---------- 定位 ---------- */

  const clearInlinePosition = () => {
    root.style.left = ''
    root.style.top = ''
    root.style.right = ''
    root.style.bottom = ''
    root.style.transform = ''
  }

  /** 按当前 placement + offset 算固定定位；offset 为沿边中心比例（0..1）。 */
  const applyPlacement = () => {
    if (typeof window === 'undefined') return
    root.dataset.placement = placement
    if (drag && drag.moved) return
    clearInlinePosition()
    const width = root.offsetWidth || 420
    const height = root.offsetHeight || 80
    if (placement === 'left' || placement === 'right') {
      const minY = height / 2 + EDGE_MARGIN_PX
      const maxY = Math.max(minY, window.innerHeight - height / 2 - EDGE_MARGIN_PX)
      const y = Math.round(clamp(offset * window.innerHeight, minY, maxY))
      root.style.top = `${y}px`
      if (placement === 'left') root.style.left = `${EDGE_MARGIN_PX}px`
      else root.style.right = `${EDGE_MARGIN_PX}px`
    } else {
      const minX = width / 2 + EDGE_MARGIN_PX
      const maxX = Math.max(minX, window.innerWidth - width / 2 - EDGE_MARGIN_PX)
      const x = Math.round(clamp(offset * window.innerWidth, minX, maxX))
      root.style.left = `${x}px`
      if (placement === 'top') root.style.top = `${EDGE_MARGIN_PX}px`
      else root.style.bottom = `${EDGE_MARGIN_PX}px`
    }
  }

  /* ---------- 指针 / 悬停 ---------- */

  const inRect = (rect, x, y) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom

  const isOverBlockingUi = (event) => {
    const target = event.target
    if (target instanceof Element && target.closest('#whale-room-ui')) return false
    if (target instanceof Element && target.closest(INPUT_ZONE_SELECTOR)) return true
    const x = event.clientX
    const y = event.clientY
    for (const rect of composerZones()) {
      if (inRect(rect, x, y)) return true
    }
    // 命中最上层非鲸屋元素：若是原生输入卡片 / 弹层 / 交互控件则让位
    if (typeof document.elementsFromPoint === 'function') {
      const stack = document.elementsFromPoint(x, y)
      for (const node of stack) {
        if (!(node instanceof Element)) continue
        if (node.closest('#whale-room-ui')) continue
        if (node.closest('#whale-backdrop')) continue
        if (node === document.body || node === document.documentElement) break
        return !!node.closest(BLOCKING_UI_SELECTOR)
      }
    }
    return false
  }

  const inRevealEdge = (event) => {
    // 底部边缘始终是呼出入口：即使菜单被拖到顶部 / 侧边，鼠标回到桌面底部也能再次滑出
    if (event.clientY >= window.innerHeight - REVEAL_EDGE_PX) return true
    if (placement === 'left') return event.clientX <= REVEAL_EDGE_PX
    if (placement === 'right') return event.clientX >= window.innerWidth - REVEAL_EDGE_PX
    if (placement === 'top') return event.clientY <= REVEAL_EDGE_PX
    return false
  }

  const onPointerMove = (event) => {
    if (drag && drag.moved) return
    if (mode !== 'immersive') {
      nearEdge = false
      recompute(true)
      return
    }
    if (popupOpen) {
      if (nearEdge) {
        nearEdge = false
        recompute()
      }
      return
    }
    const edge = inRevealEdge(event)
    const next = edge && !isOverBlockingUi(event)
    if (next !== nearEdge) {
      nearEdge = next
      recompute()
    }
  }
  const onPointerLeaveWindow = () => {
    if (!overDock && !focused) {
      nearEdge = false
      recompute()
    }
  }
  const onEnter = () => {
    if (popupOpen) return
    overDock = true
    recompute(true)
  }
  const onLeave = () => {
    overDock = false
    recompute()
  }
  const onFocusIn = (event) => {
    const target = event.target
    focused = !!(target && typeof target.matches === 'function' && target.matches(':focus-visible'))
    if (focused) recompute(true)
  }
  const onFocusOut = (event) => {
    if (root.contains(event.relatedTarget)) return
    focused = false
    recompute()
  }
  const onDocPointerDown = (event) => {
    if (expanded && !root.contains(event.target)) collapse()
    if (!visible || root.contains(event.target)) return
    const target = event.target
    if (
      target instanceof Element &&
      target.closest('[data-composer-card], [data-trigger-menu], [data-composer-overlay], input, textarea, [contenteditable="true"], [contenteditable=""], [role="listbox"], [role="menu"]')
    ) {
      overDock = false
      nearEdge = false
      focused = false
      recompute(true)
    }
  }
  const onKeyDown = (event) => {
    if (event.key === 'Escape' && expanded) {
      collapse()
      moreBtn.focus()
    }
  }

  /* ---------- 拖动移动位置 + 吸附边缘 ---------- */

  const isDragHandleTarget = (target) => {
    if (!(target instanceof Element)) return false
    if (!root.contains(target)) return false
    if (target.closest('button, a, input, select, textarea, [role="button"]')) return false
    return true
  }

  const finishDrag = (event, { cancelled = false } = {}) => {
    if (!drag) return
    const state = drag
    drag = null
    try {
      if (panel.hasPointerCapture?.(state.pointerId)) panel.releasePointerCapture(state.pointerId)
    } catch {
      /* 指针已失效时忽略 */
    }
    root.dataset.dragging = 'false'
    delete document.documentElement.dataset.whaleDockDragging
    if (!state.moved) return
    suppressClick = true
    if (suppressClickTimer) clearTimeout(suppressClickTimer)
    suppressClickTimer = setTimeout(() => {
      suppressClickTimer = 0
      suppressClick = false
    }, 400)
    if (cancelled) {
      applyPlacement()
      return
    }
    const rect = root.getBoundingClientRect()
    const cx = rect.left + rect.width / 2
    const cy = rect.top + rect.height / 2
    const candidates = [
      ['top', rect.top],
      ['bottom', window.innerHeight - rect.bottom],
      ['left', rect.left],
      ['right', window.innerWidth - rect.right],
    ].sort((a, b) => a[1] - b[1])
    const nextPlacement = candidates[0][1] <= SNAP_EDGE_PX ? candidates[0][0] : 'bottom'
    const nextOffset =
      nextPlacement === 'left' || nextPlacement === 'right'
        ? clamp(cy / window.innerHeight, 0, 1)
        : clamp(cx / window.innerWidth, 0, 1)
    placement = nextPlacement
    offset = Math.round(nextOffset * 10000) / 10000
    applyPlacement()
    onPlacementChange?.({ placement, offset })
    recompute()
  }

  const onRootPointerDown = (event) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return
    if (drag || !visible || popupOpen) return
    if (!isDragHandleTarget(event.target)) return
    event.preventDefault()
    const rect = root.getBoundingClientRect()
    drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      baseLeft: rect.left,
      baseTop: rect.top,
      width: rect.width,
      height: rect.height,
      moved: false,
    }
    try {
      panel.setPointerCapture?.(event.pointerId)
    } catch {
      /* ignore */
    }
  }

  const onRootPointerMove = (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return
    if (!drag.moved) {
      drag.moved = true
      if (hideTimer) {
        clearTimeout(hideTimer)
        hideTimer = 0
      }
      root.dataset.dragging = 'true'
      document.documentElement.dataset.whaleDockDragging = 'on'
      applyVisible(true)
    }
    event.preventDefault()
    const maxLeft = Math.max(VIEWPORT_MARGIN_PX, window.innerWidth - drag.width - VIEWPORT_MARGIN_PX)
    const maxTop = Math.max(VIEWPORT_MARGIN_PX, window.innerHeight - drag.height - VIEWPORT_MARGIN_PX)
    const left = clamp(drag.baseLeft + dx, VIEWPORT_MARGIN_PX, maxLeft)
    const top = clamp(drag.baseTop + dy, VIEWPORT_MARGIN_PX, maxTop)
    root.style.left = `${Math.round(left)}px`
    root.style.top = `${Math.round(top)}px`
    root.style.right = 'auto'
    root.style.bottom = 'auto'
    root.style.transform = 'none'
  }

  const onRootPointerUp = (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return
    finishDrag(event)
  }

  const onRootPointerCancel = (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return
    finishDrag(event, { cancelled: true })
  }

  const onClickCapture = (event) => {
    if (!suppressClick) return
    event.preventDefault()
    event.stopPropagation()
  }

  const onResize = () => {
    if (!drag || !drag.moved) applyPlacement()
  }

  root.addEventListener('pointerenter', onEnter)
  root.addEventListener('pointerleave', onLeave)
  root.addEventListener('focusin', onFocusIn)
  root.addEventListener('focusout', onFocusOut)
  panel.addEventListener('pointerdown', onRootPointerDown)
  panel.addEventListener('pointermove', onRootPointerMove)
  panel.addEventListener('pointerup', onRootPointerUp)
  panel.addEventListener('pointercancel', onRootPointerCancel)
  root.addEventListener('click', onClickCapture, true)
  window.addEventListener('pointermove', onPointerMove, { passive: true })
  window.addEventListener('resize', onResize)
  document.addEventListener('mouseleave', onPointerLeaveWindow)
  document.addEventListener('pointerdown', onDocPointerDown, true)
  window.addEventListener('keydown', onKeyDown, true)

  // 监听原生弹层出现/消失（过滤鲸屋自身 DOM 变更），触发让位 / 恢复
  try {
    popupObserver = new MutationObserver((records) => {
      if (records.every((record) => record.target instanceof Node && root.contains(record.target))) return
      schedulePopupSync()
    })
    popupObserver.observe(document.body || document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['hidden', 'aria-hidden', 'aria-expanded', 'aria-modal', 'style'],
    })
  } catch {
    popupObserver = null
  }

  applyExpanded()
  applyVisible(false)
  applyPlacement()
  popupOpen = scanComposerPopup()
  root.dataset.yield = popupOpen ? 'true' : 'false'

  return {
    el: root,
    moreBtn,
    extra,
    get placement() {
      return placement
    },
    get offset() {
      return offset
    },

    refresh(nextPrefs) {
      mode = nextPrefs.mode
      const nextPlacement = DOCK_PLACEMENTS.includes(nextPrefs.dockPlacement) ? nextPrefs.dockPlacement : 'bottom'
      const nextOffset =
        typeof nextPrefs.dockOffset === 'number' && Number.isFinite(nextPrefs.dockOffset)
          ? clamp(nextPrefs.dockOffset, 0, 1)
          : 0.5
      if (nextPlacement !== placement || nextOffset !== offset) {
        placement = nextPlacement
        offset = nextOffset
      }
      applyPlacement()
      const focusBtn = buttons.get('focus')
      if (focusBtn) {
        const hidden = !!nextPrefs.sceneOnly
        const label = hidden ? '返回界面' : '隐去界面'
        focusBtn.title = label
        focusBtn.setAttribute('aria-label', label)
        focusBtn.dataset.active = hidden ? 'true' : 'false'
        const name = focusBtn.querySelector('.whale-dock-name')
        if (name) name.textContent = label
      }
      if (!!nextPrefs.dockExpanded !== expanded) setExpanded(!!nextPrefs.dockExpanded, { notify: false })
      if (mode !== 'immersive') {
        overDock = false
        focused = false
        nearEdge = false
      }
      recompute(true)
    },

    /** 徽标：fishtank 显示运行中 Agent 数，memo 显示进行中任务数。 */
    setBadges({ agentsRunning = 0, tasksDoing = 0 } = {}) {
      const set = (id, value) => {
        const badge = badges.get(id)
        if (!badge) return
        if (value > 0) {
          badge.textContent = String(value)
          badge.hidden = false
        } else {
          badge.hidden = true
        }
      }
      set('fishtank', agentsRunning)
      set('memo', tasksDoing)
    },

    /** 测试 / 调试：强制显示或收起。 */
    forceVisible(next) {
      overDock = false
      nearEdge = false
      focused = false
      recompute(true)
      if (next) applyVisible(true)
      else applyVisible(false)
    },

    dispose() {
      if (hideTimer) clearTimeout(hideTimer)
      if (suppressClickTimer) clearTimeout(suppressClickTimer)
      if (popupCheckRaf) {
        if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(popupCheckRaf)
        popupCheckRaf = 0
      }
      popupObserver?.disconnect()
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('resize', onResize)
      document.removeEventListener('mouseleave', onPointerLeaveWindow)
      document.removeEventListener('pointerdown', onDocPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
      delete document.documentElement.dataset.whaleDockDragging
      root.remove()
    },
  }
}