/**
 * 客户端包的**组装层**：把 `data.js`（数据）、`panel.js`（视图）与宿主给的 React 接成两个
 * slot 组件，并导出 `apply(ctx)`。
 *
 * 这个文件只被 `client.js` 的 factory 用到，而且**只**通过内联的模块表取自己的模块 —— 原因见
 * task-24 报告 §3：`client.js` 是宿主直接加载的浏览器脚本，没有打包器，裸 `import` 在线上
 * 就是一个 404。
 *
 * ## 挂载点（规格 §10.1）
 *
 * | slot | 负载 |
 * |---|---|
 * | `sidebar.panellist`（`id: 'agent-team'`） | 侧栏图标 + 名字 |
 * | `main`（`key: 'agent-team'`） | 主面板 |
 *
 * ## 团队从哪来（fix round 1 / C-1）
 *
 * 面板**自己不猜** teamId，也不读 URL：宿主契约里没有给插件的"当前团队"，而 `/snapshot/<id>`
 * 必须要一个。挂载时按这个顺序：
 *
 * 1. `POST /api/agent-team/list-teams` 拿列表（顺带拿到 `writable` —— 这是**服务端**给的写权
 *    信号，也是"只读窗口"徽标的唯一来源，见 I-4）；
 * 2. 列表为空 → `empty` 态（"还没有团队" + 新建按钮）。**这是真实可达的**：以前 `empty` 分支只在
 *    "快照里没有成员"时成立，而快照永远带 Lead，所以它名存实亡（I-2）；
 * 3. 列表非空 → 取第一个（列表顺序即服务端给的顺序），`poll({ teamId })` 开始取它的快照；
 * 4. 用户点"新建团队"或顶部下拉换团队 → `setTeam()`：`data.js` 的 `poll({ teamId })` 支持在
 *    跑着的时候换团队，换完立刻重读一次；
 * 5. 每 `TEAMS_REFRESH_MS` 重新列一次团队（新建 / 删除 / 改名都会体现在这里）。
 *
 * ## 语言（I-3）
 *
 * 宿主 `ctx.locale` 的真实面（asar 核实）：`getSnapshot() → { active, locales, revision }`、
 * `subscribe(fn: () => void)` —— **回调不带参数**。所以首帧与每次通知都去读
 * `getSnapshot().active`，不再假设 `language()` 存在，也不再读那个恒为 `undefined` 的参数。
 *
 * ## 只读（I-4）
 *
 * 宿主 ctx 上**没有** `readOnly` 字段（全 asar 无）。唯一可信的信号是 `list-teams` 的
 * `writable`（`web-routes.js` 的 `writable()` 与写请求的 409 `read-only` 是同一判据）。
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

/** 多久重新列一次团队（新建 / 删除 / 改名都能在这里看到）。 */
export const TEAMS_REFRESH_MS = 15_000

/**
 * 读宿主的当前语言。**不碰不存在的成员**：没有 `getSnapshot()` 才回落 `'zh'`。
 *
 * @param {object} locale - `ctx.locale`（可能缺）。
 * @returns {string} `'zh'` 或 `'en'`
 */
export function languageOf(locale) {
  try {
    const snapshot = typeof locale?.getSnapshot === 'function' ? locale.getSnapshot() : undefined
    return normalizeLocale(snapshot?.active)
  } catch {
    return normalizeLocale(undefined)
  }
}

/**
 * 面板的数据底座（**不碰 React**）：一个团队客户端 + "当前团队 / 团队列表 / 写权"。
 *
 * @param {object} options
 * @param {Function} options.fetchImpl - `window.fetch` 的绑定版。
 * @param {string} [options.teamId] - 初始团队（没有就靠 `list-teams` 发现）。
 * @param {number} [options.intervalMs] - 覆盖轮询档位（测试用）。
 * @param {Function} [options.setTimer]
 * @param {Function} [options.clearTimer]
 * @returns {object} 见返回值的键。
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
  const state = {
    snap: null,
    error: null,
    notes: [],
    receivedAt: null,
    /** `list-teams` 的结果；`listed:false` 表示**还没读过**（首帧的"加载中"用它）。 */
    teams: [],
    listed: false,
    teamId: typeof options.teamId === 'string' && options.teamId !== '' ? options.teamId : null,
    writable: true,
    hot: false,
  }
  let started = false
  let teamsTimer = null
  let unsubscribeData = null

  const emit = () => {
    const view = { ...state, notes: [...state.notes] }
    for (const listener of [...listeners]) {
      try {
        listener(view)
      } catch {
        // 一个订阅者抛错不该让其余订阅者收不到。
      }
    }
  }

  /**
   * 订阅 `data.js` 的快照通道。**每次 `start()` 都重新订阅**（fix round 1 / I-1：以前订阅在
   * 首次 `start()` 建、在 `stop()` 退，退掉之后不可逆 —— 卸载再挂载就再也不更新）。
   */
  const subscribeData = () => {
    if (unsubscribeData !== null) return
    unsubscribeData = client.subscribe((snap) => {
      state.snap = snap
      state.error = null
      state.receivedAt = Date.now()
      state.hot = client.isHot()
      if (state.teamId === null && typeof snap?.team?.id === 'string') state.teamId = snap.team.id
      emit()
    })
  }

  /** 读团队列表。失败不抛：列表读不到时面板仍可凭已有 `teamId` 工作。 */
  async function refreshTeams() {
    const result = await client.call('list-teams', {})
    state.listed = true
    if (result.ok === true) {
      const value = result.value ?? {}
      state.teams = Array.isArray(value.teams) ? value.teams : []
      state.writable = value.writable !== false
    } else if (state.snap === null) {
      state.error = result.error
    }
    emit()
    return state.teams
  }

  /** 选一个团队：换轮询目标 + 立刻重读一次（不等下一跳）。 */
  async function setTeam(teamId) {
    const next = typeof teamId === 'string' && teamId !== '' ? teamId : null
    if (next === state.teamId) return state.snap
    state.teamId = next
    state.snap = null
    state.receivedAt = null
    emit()
    if (next === null) return null
    if (started) await client.poll({ teamId: next })
    return client.bump(next)
  }

  const scheduleTeams = () => {
    if (!started || typeof options.setTimer !== 'function') return
    if (teamsTimer !== null && typeof options.clearTimer === 'function') options.clearTimer(teamsTimer)
    teamsTimer = options.setTimer(() => {
      teamsTimer = null
      void refreshTeams().finally(() => {
        scheduleTeams()
      })
    }, TEAMS_REFRESH_MS)
  }

  return {
    client,
    /** 当前状态（只读副本；订阅者拿到的是同一形状）。 */
    state: () => ({ ...state, notes: [...state.notes] }),
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    /**
     * 开始：先列团队定下 teamId，再开始轮询。
     *
     * **可重复调用**（fix round 1 / I-1）：每次都会重新拿到 `client` 的订阅；`data.js` 侧
     * 的 `poll()` 在跑着时只会换监听器/团队，不会开第二只轮子。
     *
     * @returns {Promise<void>}
     */
    async start() {
      started = true
      subscribeData()
      if (state.teamId === null) {
        const teams = await refreshTeams()
        if (state.teamId === null && teams.length > 0 && typeof teams[0]?.id === 'string') state.teamId = teams[0].id
      }
      // 一个团队都没有 → 不轮询（轮询需要一个 teamId，而 `data.js` 会把缺它报成 `no-team`，
      // 那会把"还没有团队"这张引导页盖成错误页）。等 `setTeam()` 给了 id 再开始。
      if (state.teamId === null) return
      await client.poll({
        teamId: state.teamId,
        onError: (error) => {
          state.error = error
          emit()
        },
        onNote: (note) => {
          state.notes = [...state.notes.slice(-4), note]
          emit()
        },
      })
      state.hot = client.isHot()
      scheduleTeams()
    },
    /** 卸载：退订阅、停轮询（等那一跳收尾）。之后可以再次 `start()`。 */
    async stop() {
      started = false
      if (teamsTimer !== null) {
        if (typeof options.clearTimer === 'function') options.clearTimer(teamsTimer)
        teamsTimer = null
      }
      if (unsubscribeData !== null) {
        unsubscribeData()
        unsubscribeData = null
      }
      await client.stop()
    },
    /** 再看一次团队列表（探测 / 建完团队）。 */
    refreshTeams,
    /** 换团队。 */
    setTeam,
  }
}

/**
 * 渲染函数：视图 → React 元素树。
 *
 * 单独导出（而不是写死在组件里）是为了让"视图数据 → DOM 结构"这一层也能在不带渲染器的
 * 情况下检查：`renderTree(h, view, stubs)` 只调用 `h()`，不碰 hooks。
 *
 * @param {Function} h - `React.createElement`。
 * @param {object} view - `renderPanel()` 的结果。
 * @param {object} [options]
 * @param {(key: string, params?: object) => string} [options.t] - 文案。
 * @param {Function} [options.onAction] - `(action) => void`。
 * @param {boolean} [options.readOnly]
 * @param {Array<{ id: string, name: string }>} [options.teams]
 * @param {string | null} [options.teamId]
 * @param {Function} [options.onSelectTeam] - `(teamId) => void`
 * @returns {object} React 元素树（对用例来说是一个纯对象：`{ type, props }`）。
 */
export function renderTree(h, view, options = {}) {
  const t = options.t ?? ((key) => `{${key}}`)
  const children = []
  children.push(h('header', { key: 'head', className: 'at-head' }, h('h2', { className: 'at-title' }, view.title)))
  if (options.readOnly === true) children.push(h('span', { key: 'ro', className: 'at-readonly' }, t('app.readOnly')))
  const teams = Array.isArray(options.teams) ? options.teams : []
  if (teams.length > 1) {
    children.push(h('label', { key: 'team-select', className: 'at-team-select' },
      h('span', { className: 'at-team-select-label' }, t('app.teamPick')),
      h('select', {
        value: options.teamId ?? '',
        onChange: (event) => {
          const value = event?.target?.value
          if (typeof value === 'string' && value !== '') options.onSelectTeam?.(value)
        },
      }, teams.map((team) => h('option', { key: team.id, value: team.id }, String(team.name ?? team.id))))))
  }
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
 * @param {Function} [options.fetchImpl] - `window.fetch` 的绑定版。
 * @param {Function} [options.setTimer]
 * @param {Function} [options.clearTimer]
 * @param {string} [options.teamId]
 * @returns {{ Panel: Function, PanelIcon: Function, source: object }}
 */
export function apply(ctx, options) {
  const h = options.h
  const fetchImpl = options.fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined)
  /**
   * 数据源**懒建**：`apply()` 跑在宿主装配阶段，那里还没有组件、也不该因为拿不到 `fetch` 就炸
   * （`client.js` 的 `require('react')` 才是它的依赖）。第一次渲染时才建。
   */
  let source = null
  const sourceOf = () => {
    if (source === null) source = createTeamSource({ fetchImpl, setTimer: options.setTimer, clearTimer: options.clearTimer, teamId: options.teamId })
    return source
  }

  const PanelIcon = function PanelIcon() {
    return h('span', { className: 'at-icon', 'aria-hidden': 'true' }, '👥')
  }

  const Panel = function TeamPanel() {
    const data = sourceOf()
    const [language, setLanguage] = options.useState(() => languageOf(ctx.locale))
    const [snapshot, setSnapshot] = options.useState(() => data.state())
    const alive = options.useRef(null)

    options.useEffect(() => {
      alive.current = true
      const unsubscribe = data.subscribe((next) => {
        if (alive.current === true) setSnapshot(next)
      })
      void data.start()
      return () => {
        alive.current = false
        unsubscribe()
        void data.stop()
      }
    }, [])

    options.useEffect(() => {
      if (typeof ctx.locale?.subscribe !== 'function') return undefined
      // 宿主契约：`subscribe(fn: () => void)` —— 回调**不带参数**，语言去快照里读。
      return ctx.locale.subscribe(() => {
        if (alive.current === true) setLanguage(languageOf(ctx.locale))
      })
    }, [])

    const t = options.useMemo(() => translator(normalizeLocale(language), LOCALES), [language])
    const view = options.useMemo(
      () => renderPanel({
        snap: snapshot.snap,
        error: snapshot.error,
        locale: language,
        receivedAt: snapshot.receivedAt,
        hot: snapshot.hot === true,
        // 还没读过 `list-teams` → 交给 `renderPanel` 判"加载中"；读过且为空 → "还没有团队"。
        teams: snapshot.listed === true ? snapshot.teams : null,
        teamId: snapshot.teamId,
      }),
      [snapshot.snap, snapshot.error, snapshot.receivedAt, snapshot.listed, snapshot.teams, snapshot.teamId, language],
    )

    const onAction = options.useCallback((action) => {
      if (action.id === 'retry') {
        void data.start()
        return
      }
      if (action.op === 'create-team') {
        void (async () => {
          const created = await data.client.call('create-team', { name: t('empty.defaultName') })
          if (created.ok !== true) return
          const teamId = created.value?.teamId
          if (typeof teamId !== 'string') return
          await data.refreshTeams()
          await data.setTeam(teamId)
        })()
        return
      }
      options.onAction?.(action)
    }, [t])

    const onSelectTeam = options.useCallback((teamId) => {
      void data.setTeam(teamId)
    }, [])

    return renderTree(h, view, {
      t,
      onAction,
      onSelectTeam,
      readOnly: snapshot.writable === false,
      teams: snapshot.teams,
      teamId: snapshot.teamId,
    })
  }

  if (typeof ctx.effect === 'function' && typeof ctx.locale?.register === 'function') {
    ctx.effect(() => ctx.locale.register(NS, { zh: LOCALES.zh, en: LOCALES.en }), 'agent-team: dictionaries')
  }
  return { Panel, PanelIcon, source }
}

/** 面板导出的杂项（用例用；宿主不用）。 */
export const __internal = Object.freeze({
  SLOT_SIDEBAR,
  SLOT_MAIN,
  PANEL_ID,
  PANEL_KEY,
  TEAMS_REFRESH_MS,
  badgeClass,
  LOCALE_KEYS,
  dictionaryOf,
  languageOf,
})
