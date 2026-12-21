/**
 * 沉浸模式右上角透明 HUD：时间（HH:MM + 秒 + 日期星期 + 今日进度）+ 今日待办。
 *
 * 与旧原型 hud.js 一致的交互：点击待办切换 完成 / 待办，状态由入口写入偏好并同步给
 * 背景 iframe（3D 场景里的待办道具也会跟着变）。
 */
import { el } from './ui.js'

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
const STATE_TAG = { doing: '进行中', todo: '待办', done: '完成' }
const pad2 = (n) => String(n).padStart(2, '0')

export function createHud({ onToggleTodo } = {}) {
  const timeEl = el('span', { class: 'whale-hud-time', text: '--:--' })
  const secEl = el('span', { class: 'whale-hud-sec', text: '--' })
  const dateEl = el('div', { class: 'whale-hud-date', text: '加载中…' })
  const barEl = el('i')
  const countsEl = el('span', { class: 'whale-hud-counts', text: '…' })
  const listEl = el('div', { class: 'whale-hud-list' })

  const clockCard = el('section', { class: 'whale-glass whale-hud-card', 'aria-label': '时间' }, [
    el('div', { class: 'whale-hud-clock-main' }, [timeEl, secEl]),
    dateEl,
    el('div', { class: 'whale-hud-progress', title: '今日进度' }, [barEl]),
  ])

  const todosCard = el('section', { class: 'whale-glass whale-hud-card', 'aria-label': '今日待办' }, [
    el('header', { class: 'whale-hud-head' }, [el('b', { text: '今日待办' }), countsEl]),
    listEl,
  ])

  const root = el('aside', { id: 'whale-hud', 'aria-label': '鲸屋浮窗' }, [clockCard, todosCard])

  function tick() {
    const now = new Date()
    timeEl.textContent = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`
    secEl.textContent = pad2(now.getSeconds())
    dateEl.textContent = `${now.getMonth() + 1} 月 ${now.getDate()} 日 · ${WEEKDAYS[now.getDay()]}`
    const secOfDay = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds()
    barEl.style.width = `${((secOfDay / 86400) * 100).toFixed(2)}%`
  }

  function renderTodos(todos = []) {
    const counts = { doing: 0, todo: 0, done: 0 }
    for (const t of todos) counts[t.state] = (counts[t.state] ?? 0) + 1
    countsEl.textContent = `${counts.doing} 进行中 · ${counts.todo} 待办 · ${counts.done} 完成`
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
    refresh(prefs) {
      renderTodos(prefs?.todos ?? [])
    },
    tick,
    dispose() {
      clearInterval(timer)
      root.remove()
    },
  }
}