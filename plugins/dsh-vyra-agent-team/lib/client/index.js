/**
 * 客户端包的**组装层**：把 `data.js`（数据）、`panel.js`（视图）与宿主给的 React 接成两个
 * slot 组件，并导出 `apply(ctx)`。
 *
 * 这个文件只被 `client.js` 的 factory 用到，而且**只**通过 `window.__DSH_TEAM_CLIENT__` 这个
 * 全局取自己的模块 —— 原因见 task-24 报告 §3：`client.js` 是宿主直接加载的浏览器脚本，没有
 * 打包器，裸 `import` 在线上就是一个 404。
 *
 * ## 挂载点（规格 §10.1）
 *
 * | slot | 负载 |
 * |---|---|
 * | `sidebar.panellist`（`id: 'agent-team'`） | 侧栏图标 + 名字 |
 * | `main`（`key: 'agent-team'`） | 主面板 |
 *
 * ## 组件只做三件事
 *
 * 1. 订阅 `data.js` 的快照（`subscribe`）/ 错误 / 备注；
 * 2. 把订阅到的东西交给 `panel.js` 的纯函数，拿到视图；
 * 3. 把视图画成 DOM。**任何判定都不在这里**：这里没有一个 `if (badge === ...)`。
 *
 * @module dsh-vyra-agent-team/client/index
 */

import { createTeamClient } from './data.js'
import { renderPanel } from './panel.js'
import { LOCALE_KEYS, badgeClass } from './panel.js'
import { LOCALES, NS, dictionaryOf, normalizeLocale, translator } from './locales.js'

/** 挂载点常量（`client.js` 与用例都从这里取，避免两处写字面量）。 */
export const SLOT_SIDEBAR = 'sidebar.panellist'
export const SLOT_MAIN = 'main'
export const PANEL_ID = 'agent-team'
export const PANEL_KEY = 'agent-team'

/** 宿主需要先解析的服务。`slots` 与 `locale` 缺了面板就不该装。 */
export const inject = Object.freeze(['slots', 'locale'])

/**
 * 建面板要用的两个数据源底座（**不碰 React**）：一个团队客户端 + 一个"当前选中的团队"。
 *
 * 面板组件与用例共用它；没有浏览器时用例也能驱动它。
 *
 * @param {object} options
 * @param {Function} options.fetchImpl - `window.fetch` 的绑定版。
 * @param {string} [options.teamId] - 初始团队。
 * @param {number} [options.intervalMs] - 覆盖轮询档位（测试用）。
 * @param {Function} [options.setTimer]
 * @param {Function} [options.clearTimer]
 * @returns {object} `{ client, start, stop, setTeam, subscribe }`
 */
export function createTeamSource(options) {
  const client = createTeamClient({
    fetchImpl: options.fetchImpl,
    teamId: options.teamId,
    intervalMs: options.intervalMs,
    setTimer: options.setTimer,
    clearTimer: options.clearTimer,
  })
  const listeners = new Set()
  const state = { snap: null, error: null, notes: [], receivedAt: null }
  const emit = () => {
    for (const listener of [...listeners]) {
      try {
        listener(state)
      } catch {
        // 一个订阅者抛错不该让其余订阅者收不到。
      }
    }
  }
  const unsubscribeData = client.subscribe((snap) => {
    state.snap = snap
    state.error = null
    state.receivedAt = Date.now()
    emit()
  })
  return {
    client,
    /** 当前状态（快照 / 错误 / 备注 / 到达时间）。 */
    state: () => ({ ...state, notes: [...state.notes] }),
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    /** 开始轮询（`poll` 的监听器负责把失败与备注记进 state）。 */
    async start() {
      await client.poll({
        onError: (error) => {
          state.error = error
          emit()
        },
        onNote: (note) => {
          state.notes = [...state.notes.slice(-4), note]
          emit()
        },
      })
    },
    /** 卸载：等那一跳收尾再返回（见 data.js §3.6）。 */
    async stop() {
      unsubscribeData()
      await client.stop()
    },
    /** 侧栏点另一个团队。 */
    async setTeam(teamId) {
      await client.stop()
      state.snap = null
      state.error = null
      state.receivedAt = null
      emit()
      await client.poll({ teamId })
    },
  }
}

/**
 * 渲染函数：视图 → React 元素树。
 *
 * 单独导出（而不是写死在组件里）是为了让"视图数据 → DOM 结构"这一层也能在不带渲染器的
 * 情况下检查：`renderTree(view, stubs)` 只调用 `h()`，不碰 hooks。
 *
 * @param {Function} h - `React.createElement`。
 * @param {object} view - `renderPanel()` 的结果。
 * @param {object} [options]
 * @param {(key: string, params?: object) => string} [options.t] - 文案。
 * @param {Function} [options.onAction] - `(action) => void`。
 * @param {boolean} [options.readOnly]
 * @returns {object} React 元素树（对用例来说是一个纯对象：`{ type, props }`）。
 */
export function renderTree(h, view, options = {}) {
  const t = options.t ?? ((key) => `{${key}}`)
  const children = []
  children.push(h('header', { key: 'head', className: 'at-head' }, h('h2', { className: 'at-title' }, view.title)))
  if (options.readOnly === true) children.push(h('span', { key: 'ro', className: 'at-readonly' }, t('app.readOnly')))
  for (const notice of view.notices ?? []) {
    children.push(h('p', { key: `notice-${notice.id}`, className: `at-notice at-notice--${notice.tone}` }, notice.text))
  }
  if (view.kind === 'loading' || view.kind === 'empty' || view.kind === 'error') {
    children.push(h('p', { key: 'body', className: 'at-body' }, view.body))
  }
  if (view.kind === 'error' && view.retryable === true) {
    children.push(h('button', { key: 'retry', type: 'button', className: 'at-btn', onClick: () => options.onAction?.({ id: 'retry' }) }, view.retryLabel))
  }
  if (view.kind === 'empty') {
    for (const action of view.actions ?? []) {
      children.push(h('button', { key: action.id, type: 'button', className: 'at-btn at-btn--primary', onClick: () => options.onAction?.(action) }, action.label))
    }
  }
  if (view.kind === 'team') {
    children.push(h('ul', { key: 'agents', className: 'at-agents' },
      (view.agents ?? []).map((agent) => h('li', { key: agent.id, className: `at-card ${agent.classes.join(' ')}` },
        h('span', { className: 'at-card-name' }, agent.name),
        h('span', { className: agent.classes[0] }, agent.label),
        h('span', { className: 'at-card-sub' }, agent.subtitle)))))
    children.push(h('ul', { key: 'tasks', className: 'at-tasks' },
      (view.tasks ?? []).map((task) => h('li', { key: task.id, className: `at-task ${task.classes.join(' ')}` },
        h('span', { className: task.classes[0] }, task.label),
        h('span', { className: 'at-task-subject' }, task.subject),
        task.evidenceHidden > 0 ? h('span', { className: 'at-task-more' }, task.evidenceMoreText) : null))))
  }
  return h('section', { className: `at-panel at-panel--${view.kind}` }, children)
}

/**
 * 装一个面板到宿主。
 *
 * @param {object} ctx - 宿主给的上下文（`ctx.slots` / `ctx.locale` / `ctx.effect`）。
 * @param {object} options
 * @param {Function} options.h - `React.createElement`。
 * @param {Function} options.useState
 * @param {Function} options.useEffect
 * @param {Function} options.useRef
 * @param {Function} options.useCallback
 * @param {Function} options.useMemo
 * @param {Function} options.fetchImpl - `window.fetch` 的绑定版（缺省 `window.fetch`）。
 * @param {Function} [options.setTimer]
 * @param {Function} [options.clearTimer]
 * @param {string} [options.teamId]
 * @param {string[]} [options.teams] - 侧栏可选团队（P1 从 `list-teams` 拿；现在由调用方给）。
 * @param {(event: object) => void} [options.onAction] - 面板里点的按钮。
 * @returns {{ Panel: Function, PanelIcon: Function }}
 */
export function apply(ctx, options) {
  const h = options.h
  const fetchImpl = options.fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined)
  const tAt = (language) => translator(normalizeLocale(language), LOCALES)

  const PanelIcon = function PanelIcon() {
    return h('span', { className: 'at-icon', 'aria-hidden': 'true' }, '👥')
  }

  const Panel = function TeamPanel() {
    const [language, setLanguage] = options.useState(() => normalizeLocale(ctx.locale?.language?.() ?? 'zh'))
    const [state, setState] = options.useState({ snap: null, error: null, notes: [], receivedAt: null })
    const sourceRef = options.useRef(null)
    if (sourceRef.current === null) sourceRef.current = createTeamSource({ fetchImpl, setTimer: options.setTimer, clearTimer: options.clearTimer, teamId: options.teamId })

    options.useEffect(() => {
      const source = sourceRef.current
      const unsubscribe = source.subscribe(setState)
      void source.start()
      return () => {
        unsubscribe()
        void source.stop()
      }
    }, [])

    options.useEffect(() => {
      if (typeof ctx.locale?.subscribe === 'function') {
        return ctx.locale.subscribe((next) => setLanguage(normalizeLocale(next)))
      }
      return undefined
    }, [])

    const t = options.useMemo(() => tAt(language), [language])
    const view = options.useMemo(
      () => renderPanel({ snap: state.snap, error: state.error, locale: language, receivedAt: state.receivedAt }),
      [state, language],
    )
    const onAction = options.useCallback((action) => {
      if (action.id === 'retry') {
        void sourceRef.current?.start()
        return
      }
      options.onAction?.(action)
    }, [])
    return renderTree(h, view, { t, onAction, readOnly: ctx.readOnly === true || state.error?.code === 'read-only' })
  }

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => ctx.locale.register(NS, { zh: LOCALES.zh, en: LOCALES.en }), 'agent-team: dictionaries')
  }
  return { Panel, PanelIcon }
}

/** 面板导出的杂项（用例用；宿主不用）。 */
export const __internal = Object.freeze({
  SLOT_SIDEBAR,
  SLOT_MAIN,
  PANEL_ID,
  PANEL_KEY,
  badgeClass,
  LOCALE_KEYS,
  dictionaryOf,
})
