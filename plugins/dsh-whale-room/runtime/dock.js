/**
 * 沉浸模式底部 Dock（宿主层渲染，Apple 风玻璃条）。
 *
 * 交互（v0.7）：
 *   · 底栏永远单排：8 个 DSH 原生功能 + 右侧「更多」；
 *   · 点击「更多」不改变底栏宽高，直接从按钮正上方原地弹簧浮出毛玻璃托盘，
 *     托盘里放 4 个鲸屋自有项（房间设置 / 休息角 / 玻璃海 / 隐去界面）；
 *   · 再点「更多」/ 点外部 / Esc 收起；鼠标离开 Dock 区域向下收起；
 *   · 鼠标移到屏幕底部（或 Dock 上）自动滑出。
 */
import { DOCK_ITEMS } from './constants.js'
import { el, iconHtml } from './ui.js'

const REVEAL_EDGE_PX = 72
const HIDE_DELAY_MS = 140
// 指针停在原生可交互控件上时不呼出 Dock，避免展开后的 Dock 盖住输入 / 按钮。
const INPUT_ZONE_SELECTOR = '[data-composer-input], [contenteditable="true"], [contenteditable=""], textarea, input, select, button, a[href], [role="button"]'
const COMPOSER_INPUT_SELECTORS = ['[data-composer-input]', '[contenteditable="true"]', '[contenteditable=""]', 'textarea']
const COMPOSER_ZONE_MAX_HEIGHT = 260
const COMPOSER_ZONE_BOTTOM_GAP = 8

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

const MORE_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">' +
  '<circle cx="6" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="18" cy="12" r="1.7"/></svg>'

export function createDock({ icons = null, prefs, onSelect, onToggleExpand } = {}) {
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

  const panel = el('div', { class: 'whale-glass whale-dock-panel' }, [
    itemsEl,
    el('div', { class: 'whale-dock-tools' }, [moreBtn]),
  ])

  const extra = el('div', { id: 'whale-dock-extra', class: 'whale-glass whale-dock-extra', role: 'menu', 'aria-label': '更多鲸屋功能' }, [
    el('div', { class: 'whale-dock-extra-title', text: '鲸屋' }),
    extraItemsEl,
  ])

  const root = el('div', { id: 'whale-dock', class: 'whale-dock', 'data-show': 'false', 'data-expanded': 'false', 'aria-hidden': 'true' }, [extra, panel])

  let expanded = !!prefs?.dockExpanded
  let mode = prefs?.mode ?? 'immersive'
  let overDock = false
  let nearBottom = false
  let focused = false
  let visible = false
  let hideTimer = 0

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
    const shouldShow = mode === 'immersive' && (overDock || nearBottom || focused)
    if (shouldShow) {
      applyVisible(true)
      return
    }
    if (immediate) {
      applyVisible(false)
      return
    }
    hideTimer = setTimeout(() => {
      hideTimer = 0
      if (!overDock && !nearBottom && !focused) {
        applyVisible(false)
        collapse()
      }
    }, HIDE_DELAY_MS)
  }

  const isOverInput = (event) => {
    const target = event.target
    if (root.contains(target)) return false
    if (target instanceof Element && target.closest(INPUT_ZONE_SELECTOR)) return true
    const x = event.clientX
    const y = event.clientY
    for (const rect of composerZones()) {
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return true
    }
    return false
  }
  const onPointerMove = (event) => {
    if (mode !== 'immersive') {
      nearBottom = false
      recompute(true)
      return
    }
    const inRevealEdge = event.clientY >= window.innerHeight - REVEAL_EDGE_PX
    const overInput = inRevealEdge ? isOverInput(event) : false
    const next = inRevealEdge && !overInput
    if (next !== nearBottom) {
      nearBottom = next
      recompute()
    }
  }
  const onPointerLeaveWindow = () => {
    if (!overDock && !focused) {
      nearBottom = false
      recompute()
    }
  }
  const onEnter = () => {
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
    if (!expanded) return
    if (root.contains(event.target)) return
    collapse()
  }
  const onKeyDown = (event) => {
    if (event.key === 'Escape' && expanded) {
      collapse()
      moreBtn.focus()
    }
  }

  root.addEventListener('pointerenter', onEnter)
  root.addEventListener('pointerleave', onLeave)
  root.addEventListener('focusin', onFocusIn)
  root.addEventListener('focusout', onFocusOut)
  window.addEventListener('pointermove', onPointerMove, { passive: true })
  document.addEventListener('mouseleave', onPointerLeaveWindow)
  document.addEventListener('pointerdown', onDocPointerDown, true)
  window.addEventListener('keydown', onKeyDown, true)

  applyExpanded()
  applyVisible(false)

  return {
    el: root,
    moreBtn,
    extra,

    refresh(nextPrefs) {
      mode = nextPrefs.mode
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
        nearBottom = false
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
      nearBottom = false
      focused = false
      recompute(true)
      if (next) applyVisible(true)
      else applyVisible(false)
    },

    dispose() {
      if (hideTimer) clearTimeout(hideTimer)
      window.removeEventListener('pointermove', onPointerMove)
      document.removeEventListener('mouseleave', onPointerLeaveWindow)
      document.removeEventListener('pointerdown', onDocPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
      root.remove()
    },
  }
}