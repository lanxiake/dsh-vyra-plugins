/**
 * 沉浸模式底部 Dock（宿主层渲染，Apple 风玻璃条）。
 *
 * 行为：
 *   · 默认收起在屏幕下方；鼠标移到屏幕底部（或 Dock 上）自动滑出，离开向下收起；
 *   · 菜单顺序固定：DSH 原生菜单在前，鲸屋自有菜单在后（中间分隔线）；
 *   · 右侧小按钮可切换「单排 / 多排（6 列网格）」展开态（写入偏好持久化）；
 *   · 点击菜单项调用 `onSelect(item, event)`，由入口统一分发。
 */
import { DOCK_ITEMS } from './constants.js'
import { el, iconHtml } from './ui.js'

const REVEAL_EDGE_PX = 72
const HIDE_DELAY_MS = 140
// 指针停在原生可交互控件上时不呼出 Dock，避免展开后的 Dock 盖住输入 / 按钮。
// 注意：不能直接用 [data-composer-seat]——真实 DSH 里它铺满底部整列（高度约 130px），
// 会把整个底部热区都判成输入区，导致 Dock 永远呼不出来；composer 的实际卡片范围由 composerZones() 按几何识别。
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

const CHEVRON_ICON =
  '<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" ' +
  'stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 9.8 8 5.3l4.5 4.5"/></svg>'

export function createDock({ icons = null, prefs, onSelect, onToggleExpand } = {}) {
  const itemsEl = el('div', { class: 'whale-dock-items' })
  const buttons = new Map()
  const badges = new Map()

  let lastKind = null
  for (const item of DOCK_ITEMS) {
    const kind = item.native ? 'native' : 'own'
    if (lastKind !== null && kind !== lastKind) {
      itemsEl.appendChild(el('span', { class: 'whale-dock-sep', role: 'separator' }))
    }
    lastKind = kind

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
    itemsEl.appendChild(button)
  }

  const toggleBtn = el('button', {
    type: 'button',
    class: 'whale-dock-toggle',
    'aria-label': '展开多排菜单',
    'aria-expanded': 'false',
    title: '展开 / 收起菜单',
    html: CHEVRON_ICON,
    onClick: () => onToggleExpand?.(),
  })
  const panel = el('div', { class: 'whale-glass whale-dock-panel' }, [itemsEl, el('div', { class: 'whale-dock-tools' }, [toggleBtn])])
  const root = el('div', { id: 'whale-dock', class: 'whale-dock', 'data-show': 'false', 'aria-hidden': 'true' }, [panel])

  let expanded = !!prefs?.dockExpanded
  let mode = prefs?.mode ?? 'immersive'
  let overDock = false
  let nearBottom = false
  let focused = false
  let visible = false
  let hideTimer = 0

  const applyExpanded = () => {
    root.dataset.expanded = expanded ? 'true' : 'false'
    toggleBtn.setAttribute('aria-expanded', String(expanded))
    toggleBtn.setAttribute('aria-label', expanded ? '收起为单排' : '展开多排菜单')
    toggleBtn.title = expanded ? '收起为单排' : '展开为多排'
  }

  const applyVisible = (next) => {
    if (visible === next) return
    visible = next
    root.dataset.show = next ? 'true' : 'false'
    root.setAttribute('aria-hidden', next ? 'false' : 'true')
  }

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
      if (!overDock && !nearBottom && !focused) applyVisible(false)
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
    // 只有键盘聚焦（:focus-visible）才保持显示；鼠标点完按钮的残留焦点不应阻止鼠标离开后收起
    const target = event.target
    focused = !!(target && typeof target.matches === 'function' && target.matches(':focus-visible'))
    if (focused) recompute(true)
  }
  const onFocusOut = (event) => {
    if (root.contains(event.relatedTarget)) return
    focused = false
    recompute()
  }

  root.addEventListener('pointerenter', onEnter)
  root.addEventListener('pointerleave', onLeave)
  root.addEventListener('focusin', onFocusIn)
  root.addEventListener('focusout', onFocusOut)
  window.addEventListener('pointermove', onPointerMove, { passive: true })
  document.addEventListener('mouseleave', onPointerLeaveWindow)

  applyExpanded()
  applyVisible(false)

  return {
    el: root,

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
      if (nextPrefs.dockExpanded !== expanded) {
        expanded = !!nextPrefs.dockExpanded
        applyExpanded()
      }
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
      root.remove()
    },
  }
}