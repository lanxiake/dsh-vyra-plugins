/**
 * 沉浸模式右上角透明 HUD：默认折叠为一枚小胶囊（时间 + 未完成待办数）。
 *
 * 交互（Apple 通知中心式）：
 *   · 默认折叠，只占右上角一小枚胶囊，不挡 DSH 原生按钮；
 *   · 鼠标移入自动展开；移出自动收起（点击胶囊可固定展开，再点 / 点外部 / Esc 收起）；
 *   · 展开后显示：完整时间（时:分:秒）+ 日期星期 + 今日进度 + 今日待办列表；
 *   · 点击待办切换 完成 / 待办，状态由入口写入偏好并同步给背景 iframe；
 *   · 房间设置里可整体隐藏（html[data-whale-hud="off"]）。
 */
import { el } from './ui.js'

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
const STATE_TAG = { doing: '进行中', todo: '待办', done: '完成' }
const HOVER_CLOSE_DELAY_MS = 160
const pad2 = (n) => String(n).padStart(2, '0')

export function createHud({ onToggleTodo } = {}) {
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
      title: '时钟与今日待办',
      onClick: () => {
        if (!expanded) open(true)
        else if (!pinned) {
          // 悬停展开后点一下：固定展开（鼠标移开也不收起）
          pinned = true
          clearCloseTimer()
        } else collapse()
      },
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

  const root = el('aside', { id: 'whale-hud', 'data-expanded': 'false', 'aria-label': '鲸屋时钟与待办' }, [capsule, panel])

  let expanded = false
  let pinned = false
  let closeTimer = 0

  const clearCloseTimer = () => {
    if (closeTimer) {
      clearTimeout(closeTimer)
      closeTimer = 0
    }
  }

  function applyExpanded() {
    root.dataset.expanded = expanded ? 'true' : 'false'
    panel.hidden = !expanded
    capsule.setAttribute('aria-expanded', String(expanded))
    capsule.setAttribute('aria-label', expanded ? '收起时钟与待办' : '展开时钟与待办')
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
    if (!expanded || pinned) return
    clearCloseTimer()
    closeTimer = setTimeout(() => {
      closeTimer = 0
      if (!pinned) collapse()
    }, HOVER_CLOSE_DELAY_MS)
  }

  const onPointerEnter = () => {
    clearCloseTimer()
    if (!expanded) open(false)
  }
  const onPointerLeave = () => scheduleClose()
  const onFocusIn = () => {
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

  root.addEventListener('pointerenter', onPointerEnter)
  root.addEventListener('pointerleave', onPointerLeave)
  root.addEventListener('focusin', onFocusIn)
  root.addEventListener('focusout', onFocusOut)
  document.addEventListener('pointerdown', onDocPointerDown, true)
  document.addEventListener('keydown', onKeyDown)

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
    open,
    collapse,
    refresh(prefs) {
      renderTodos(prefs?.todos ?? [])
    },
    tick,
    dispose() {
      clearInterval(timer)
      clearCloseTimer()
      document.removeEventListener('pointerdown', onDocPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
      root.remove()
    },
  }
}