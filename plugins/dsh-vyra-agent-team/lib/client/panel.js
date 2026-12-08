/**
 * 面板的**纯渲染层**：把一份快照收成"要画什么"，不碰 DOM、不碰 React、不发请求。
 *
 * ## 它只消费派生字段
 *
 * 服务端（`lib/snapshot.js`）已经把判定算完了：成员的 `badge` / `activity` / `progress` /
 * `counts` / `currentTask` / `unread`，任务的 `state` / `badge` / `depth` / `inCycle`，团队的
 * `phase` / `halted`，以及 `cycleTaskIds` / `inbox`。本模块**照抄**这些字段，理由（Task 16
 * §9.2、Task 23 报告 §3.10）：
 *
 * - 判定表只有一份，客户端再算一遍就会在某个空格上与服务端不一致，而用户看到的红色/黄色
 *   会随"哪个窗口在画"变化；
 * - 名册上的 `status`（事实，**可能落后**）不参与任何展示判定（`snapshot.js` 模块注释第 1 条：
 *   `status` / `activity` 同名不同义）。本文件**字面上**不读它（`test/client-panel.test.mjs`
 *   有一条正则用例钉住代码行）；唯一的例外路径是"服务端没给 `badge`"时 `badges.js` 的兜底
 *   判定会读它 —— 那是 Task 22 的规则，面板会把这类成员数如实报在 `notice.authoritative` 里
 *   （fix round 1 / I-2 问题 B：原文"本文件里没有读到它"说得太满）。
 *
 * 唯一"算"的东西是**展示层**的判断：徽标的 CSS 类、文案键、任务的展示顺序、证据折叠、
 * "这份快照是不是过期了"。这些都不是业务判定。
 *
 * 徽标本身走 `badges.js` 的 `memberView()` / `taskBadge()` —— 那是 Task 22 交付的同一套判定
 * （服务端 `badge` 在就用服务端的，没有才按同一张表兜底，并在 `authoritative:false` 里如实
 * 说出来）。
 *
 * ## 三种非正常态都有名字
 *
 * | 情况 | `kind` | 界面 |
 * |---|---|---|
 * | 还没有快照 | `loading` | "正在读取团队…" |
 * | 有快照但团队为空 | `empty` | "还没有团队" + 新建 |
 * | 有错误 | `error` | 原因（按 `code` 分文案）+ 能不能重试 |
 * | 其他 | `team` | 正常 |
 *
 * ## 关于 React
 *
 * 组件在 `index.js` 里，用宿主给的 `require('react')` 组装本模块返回的视图。React 不能在没有
 * 宿主的渲染器时单测（Task 24 报告 §5），所以本模块故意不含 JSX / hooks —— 视图是纯数据，
 * 用例可以逐字段钉。
 *
 * @module dsh-vyra-agent-team/client/panel
 */

import { taskBadge } from './badges.js'
import { memberView } from './badges.js'
import { translator } from './locales.js'

/** 一份快照超过这么久没更新，面板会说"已经 N 秒没更新了"（毫秒）。 */
export const STALE_AFTER_MS = 30_000

/** 一个任务的证据最多直接显示几条（Task 20 §8 第 6 条：`evidence` 可能到 50 条）。 */
export const EVIDENCE_SHOWN = 3

/**
 * 本模块用到的**全部**文案键（按用途分组）。用例逐条检查 zh / en 都有值；加一个 `t()` 却忘了
 * 加进这里，`locales` 那条用例就抓不到 —— 所以这个表也是"文案面"的清单。
 * @type {ReadonlyArray<string>}
 */
export const LOCALE_KEYS = Object.freeze([
  'app.title', 'app.refresh', 'app.readOnly',
  'badge.working', 'badge.failed', 'badge.blocked', 'badge.delivered', 'badge.pending', 'badge.unassigned', 'badge.removed', 'badge.unknown',
  'agent.lead', 'agent.member', 'agent.stillRunning', 'agent.progress', 'agent.counts', 'agent.currentTask', 'agent.unread', 'agent.unreadUnknown',
  'task.open', 'task.claimed', 'task.running', 'task.blocked', 'task.completed', 'task.failed', 'task.cancelled', 'task.unknown', 'task.inCycle', 'task.evidenceMore', 'task.unassigned',
  'empty.title', 'empty.body', 'empty.action',
  'loading.title', 'loading.body',
  'error.title', 'error.readOnly', 'error.network', 'error.auth', 'error.notFound', 'error.schema', 'error.retry', 'error.noRetry',
  'notice.inboxUnavailable', 'notice.halted', 'notice.staged', 'notice.cycle', 'notice.stale', 'notice.removedNearby', 'notice.authoritative',
  'tier.hot', 'tier.probe',
  // 表单（`index.js` 的 `renderForm` 用）。列在这里，`test/client-panel.test.mjs` 那一条
  // "每个键 zh/en 都有、且代码里用到的键都在表里"才会覆盖到它们。
  'form.agentAdd', 'form.agentEdit', 'form.taskAdd', 'form.name', 'form.nameHint', 'form.role', 'form.roleHint',
  'form.persona', 'form.capabilities', 'form.subject', 'form.description', 'form.assignee', 'form.assigneeAny',
  'form.submit', 'form.create', 'form.cancel', 'form.required', 'form.unknownField',
])

/** 错误码 → 标题文案键。按 `code` 分支（Task 20 §8 第 1 条），不匹配文案。 */
const ERROR_TITLE = Object.freeze({
  'read-only': 'error.readOnly',
  network: 'error.network',
  'http-401': 'error.auth',
  unauthorized: 'error.auth',
  'auth-unavailable': 'error.auth',
  'auth-failed': 'error.auth',
  'not-found': 'error.notFound',
  'team-not-found': 'error.notFound',
  'schema-too-new': 'error.schema',
})

/** 判定"有没有在跑的活"用的任务状态（与 `badges.js` 的 `ACTIVE_TASK_BADGES` 同义，展示层自己列）。 */
const LIVE_STATES = new Set(['open', 'blocked', 'claimed', 'running'])

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const listOf = (value) => (Array.isArray(value) ? value : [])

/**
 * 造一个本模块的 `t()`。
 * @param {unknown} locale
 * @param {object} [tables]
 * @returns {(key: string, params?: Record<string, unknown>) => string}
 */
export function makeT(locale, tables) {
  return translator(locale, tables)
}

/**
 * 徽标 → CSS 类。`unknown` 也有一类（灰的"状态未知"），不留白。
 * @param {string} badge
 * @returns {string}
 */
export function badgeClass(badge) {
  return `at-badge at-badge--${typeof badge === 'string' && badge !== '' ? badge : 'unknown'}`
}

/**
 * 徽标的文案键：`working` → `badge.working`。
 * @param {string} badge
 * @returns {string}
 */
export function badgeKey(badge) {
  // 与 `snapshot.js` 的 `AGENT_BADGE` 同一份：少一个就退化成“状态未知”。
  const known = ['needs-attention', 'working', 'failed', 'blocked', 'delivered', 'pending', 'unassigned', 'removed']
  return `badge.${known.includes(badge) ? badge : 'unknown'}`
}

/**
 * 一个成员的卡片视图。
 *
 * @param {unknown} agent - 快照里的成员（含服务端派生字段）。
 * @param {object} [options]
 * @param {string} [options.locale] - `'zh'` / `'en'`。
 * @param {object} [options.tables] - 语言表（测试注入）。
 * @param {Map<string, object>} [options.tasksById] - 用来把 `currentTask` 换成标题。
 * @returns {{
 *   id: string, name: string, role: string, isLead: boolean, badge: string, badgeTone: string,
 *   label: string, classes: string[], subtitle: string, progress: number, counts: object,
 *   currentTask: string | null, unread: number | null, unreadText: string, stillRunning: boolean,
 *   authoritative: boolean,
 * }}
 */
export function renderAgentCard(agent, options = {}) {
  const t = makeT(options.locale, options.tables)
  const entry = isObject(agent) ? agent : {}
  // `memberView` 是 Task 22 的同一个判定：服务端给了 `badge` 就用它（`authoritative: true`），
  // 没给才按同一张表兜底（`authoritative: false`，面板会说出来）。
  const view = memberView(entry)
  const counts = isObject(entry.counts) ? entry.counts : {}
  const unread = typeof entry.unread === 'number' ? entry.unread : null
  const taskId = typeof entry.currentTask === 'string' ? entry.currentTask : null
  const task = taskId !== null && options.tasksById instanceof Map ? options.tasksById.get(taskId) : undefined
  const progress = typeof entry.progress === 'number' && Number.isFinite(entry.progress) ? Math.max(0, Math.min(100, Math.round(entry.progress))) : 0
  const parts = [
    entry.isLead === true ? t('agent.lead') : t('agent.member'),
    t('agent.progress', { n: progress }),
    t('agent.counts', {
      total: typeof counts.total === 'number' ? counts.total : 0,
      completed: typeof counts.completed === 'number' ? counts.completed : 0,
      failed: typeof counts.failed === 'number' ? counts.failed : 0,
    }),
  ]
  if (view.stillRunning) parts.push(t('agent.stillRunning'))
  if (task !== undefined && isObject(task) && typeof task.subject === 'string') parts.push(t('agent.currentTask', { subject: task.subject }))
  return {
    id: typeof entry.id === 'string' ? entry.id : '',
    name: typeof entry.name === 'string' && entry.name !== '' ? entry.name : t('agent.member'),
    role: typeof entry.role === 'string' ? entry.role : '',
    isLead: entry.isLead === true,
    badge: view.badge,
    badgeTone: view.badgeTone,
    label: t(badgeKey(view.badge)),
    classes: [badgeClass(view.badge), ...(view.stillRunning ? ['at-card--still-running'] : []), ...(entry.isLead === true ? ['at-card--lead'] : [])],
    subtitle: parts.join(' · '),
    progress,
    counts: { total: counts.total ?? 0, completed: counts.completed ?? 0, failed: counts.failed ?? 0, cancelled: counts.cancelled ?? 0 },
    currentTask: taskId,
    unread,
    unreadText: unread === null ? t('agent.unreadUnknown') : t('agent.unread', { n: unread }),
    stillRunning: view.stillRunning,
    authoritative: view.authoritative,
  }
}

/**
 * 一个任务的视图。
 *
 * `inCycle` 是**服务端给的**（`snapshot.js` 明确要求客户端不要用 `depth === 0` 判环）。
 * `evidence` 只显示前 {@link EVIDENCE_SHOWN} 条，其余折叠成一句"还有 N 条"。
 *
 * @param {unknown} task
 * @param {object} [options]
 * @param {string} [options.locale]
 * @param {object} [options.tables]
 * @param {Map<string, string>} [options.agentNames] - `assignee` → 名字。
 * @returns {object}
 */
export function renderTaskRow(task, options = {}) {
  const t = makeT(options.locale, options.tables)
  const entry = isObject(task) ? task : {}
  const badge = taskBadge(entry)
  const id = badge.id === 'unknown' ? 'unknown' : badge.id
  const evidence = listOf(entry.evidence)
  const assignee = typeof entry.assignee === 'string' ? entry.assignee : null
  const agentNames = options.agentNames instanceof Map ? options.agentNames : null
  const assigneeName = assignee === null ? null : (agentNames?.get(assignee) ?? assignee)
  return {
    id: typeof entry.id === 'string' ? entry.id : '',
    subject: typeof entry.subject === 'string' && entry.subject !== '' ? entry.subject : t('task.unknown'),
    badge: id,
    badgeTone: badge.tone,
    label: t(`task.${id}`),
    classes: [badgeClass(id), ...(entry.inCycle === true ? ['at-task--in-cycle'] : []), ...(entry.reassigning === true ? ['at-task--reassigning'] : [])],
    assignee,
    assigneeName: assigneeName ?? t('task.unassigned'),
    inCycle: entry.inCycle === true,
    /** 还能被取消吗：终态（完成/失败/已取消）不能再取消。**只做展示，服务端仍会再判一次**。 */
    cancellable: !['completed', 'failed', 'cancelled'].includes(id),
    depth: typeof entry.depth === 'number' && Number.isFinite(entry.depth) ? entry.depth : 0,
    evidenceShown: evidence.slice(0, EVIDENCE_SHOWN),
    evidenceHidden: Math.max(0, evidence.length - EVIDENCE_SHOWN),
    evidenceMoreText: evidence.length > EVIDENCE_SHOWN ? t('task.evidenceMore', { n: evidence.length - EVIDENCE_SHOWN }) : '',
  }
}

/**
 * 错误 → 视图。按 `code` 分支（Task 20 §8 第 1 条：**UI 分支请按 `code`**）。
 *
 * `retryable` 直接取数据层算好的那个；没有（例如宿主抛来的一个裸 Error）就缺省 `false` ——
 * 宁可少给一个"再试一次"，也不让用户对着一个永远失败的重试按钮点。
 *
 * @param {unknown} error
 * @param {object} [options]
 * @param {string} [options.locale]
 * @param {object} [options.tables]
 * @returns {{ code: string, title: string, detail: string, retryable: boolean, transient: boolean }}
 */
export function renderError(error, options = {}) {
  const t = makeT(options.locale, options.tables)
  const entry = isObject(error) ? error : {}
  const code = typeof entry.code === 'string' && entry.code !== '' ? entry.code : 'internal'
  const titleKey = ERROR_TITLE[code]
  return {
    code,
    title: titleKey === undefined ? t('error.title') : t(titleKey),
    detail: typeof entry.message === 'string' && entry.message !== '' ? entry.message : t('error.title'),
    retryable: entry.retryable === true,
    transient: entry.transient === true,
  }
}

/**
 * 通知条：不阻塞主视图、但**必须说出来**的事。
 *
 * - `inbox-unavailable`：未读计数读不到（数据是真的缺了，不是 0）；
 * - `halted`：团队暂停，派活会被拒；
 * - `staged`：计划审阅，不是运行状态；
 * - `cycle`：任务图降级成列表（看 `cycleTaskIds`，**不是** `depth`）；
 * - `stale`：这份快照多久没变了；
 * - `removedNearby`：几名成员已经离队；
 * - `authoritative`：有几名成员的徽标是客户端兜底的（服务端没给）。
 *
 * @param {{ snap: object, now: number, receivedAt: number | null, locale: string, tables?: object }} input
 * @returns {Array<{ id: string, tone: string, text: string }>}
 */
export function renderNotices(input) {
  const t = makeT(input.locale, input.tables)
  const snap = isObject(input.snap) ? input.snap : {}
  const team = isObject(snap.team) ? snap.team : {}
  const agents = listOf(snap.agents)
  const notices = []

  if (snap.inbox === 'unavailable') notices.push({ id: 'inbox-unavailable', tone: 'warn', text: t('notice.inboxUnavailable') })
  if (team.halted === true || team.phase === 'halted') notices.push({ id: 'halted', tone: 'warn', text: t('notice.halted') })
  if (team.phase === 'staged') notices.push({ id: 'staged', tone: 'info', text: t('notice.staged') })
  const cycle = listOf(snap.cycleTaskIds)
  if (cycle.length > 0) notices.push({ id: 'cycle', tone: 'warn', text: t('notice.cycle', { n: cycle.length }) })

  if (input.receivedAt !== null && input.receivedAt !== undefined && typeof input.now === 'number') {
    const age = Math.max(0, Math.round((input.now - input.receivedAt) / 1000))
    if (age >= STALE_AFTER_MS / 1000) notices.push({ id: 'stale', tone: 'warn', text: t('notice.stale', { n: age }) })
  }

  const removed = agents.filter((agent) => isObject(agent) && (agent.badge === 'removed' || memberView(agent).badge === 'removed')).length
  if (removed > 0) notices.push({ id: 'removedNearby', tone: 'info', text: t('notice.removedNearby', { n: removed }) })

  const computed = agents.filter((agent) => isObject(agent) && !memberView(agent).authoritative).length
  if (computed > 0) notices.push({ id: 'authoritative', tone: 'info', text: t('notice.authoritative', { n: computed }) })

  return notices
}

/**
 * 整个面板的视图。
 *
 * 四种形态（fix round 1 / I-2：`empty` 以前在真实数据下不可达 —— 快照永远带 Lead，所以
 * "快照里没有成员"几乎不成立；现在它由 **`list-teams` 为空** 判定，那是真实的首屏情形）：
 *
 * | kind | 判据 | 界面 |
 * |---|---|---|
 * | `error` | 有 `error` | 原因（按 `code`）+ 能否重试 |
 * | `loading` | 还没有快照（且团队列表还未知/有一个待读的团队） | "正在读取团队…" |
 * | `empty` | `teams` 已读、且为空数组 | "还没有团队" + 新建按钮 |
 * | `team` | 其他 | 通知条 + 成员 + 任务 |
 *
 * `teams: null` = **还不知道**（还没读过 `list-teams`）；`teams: []` = 读过了、没有团队。
 * 两者不能混：前者是加载中，后者才是"还没有团队"。
 *
 * @param {object} input
 * @param {object | null} input.snap - 最近一次快照（没有 → `null`）。
 * @param {unknown} [input.error] - 最近一次失败（若有）。
 * @param {string} [input.locale]
 * @param {object} [input.tables]
 * @param {number} [input.receivedAt] - 快照到达的时刻（`Date.now()` 的口径）。
 * @param {number} [input.now] - 现在（测试注入；缺省 `Date.now()`）。
 * @param {boolean} [input.hot]
 * @param {Array<{ id: string, name: string }> | null} [input.teams] - `list-teams` 的结果，见上。
 * @param {string | null} [input.teamId] - 当前选中的团队。
 * @returns {object} `{ kind, title, body, actions, notices, agents, tasks, … }`
 */
export function renderPanel(input = {}) {
  const t = makeT(input.locale, input.tables)
  const snap = isObject(input.snap) ? input.snap : null
  const now = typeof input.now === 'number' ? input.now : Date.now()
  const teams = Array.isArray(input.teams) ? input.teams : null

  if (input.error !== undefined && input.error !== null) {
    const view = renderError(input.error, { locale: input.locale, tables: input.tables })
    return {
      kind: 'error',
      title: view.title,
      body: view.detail,
      detail: view.detail,
      code: view.code,
      retryable: view.retryable,
      retryLabel: view.retryable ? t('error.retry') : t('error.noRetry'),
      actions: view.retryable ? [{ id: 'retry', label: t('error.retry') }] : [],
      notices: [],
      agents: [],
      tasks: [],
    }
  }

  // 团队列表读过了、而且一个都没有 —— 这是唯一真正"还没有团队"的状态。
  if (snap === null && teams !== null && teams.length === 0) {
    return {
      kind: 'empty',
      title: t('empty.title'),
      body: t('empty.body'),
      teams,
      actions: [{ id: 'create-team', op: 'create-team', label: t('empty.action') }],
      notices: [],
      agents: [],
      tasks: [],
    }
  }

  if (snap === null) {
    return {
      kind: 'loading',
      title: t('loading.title'),
      body: t('loading.body'),
      teams,
      actions: [],
      notices: [],
      agents: [],
      tasks: [],
    }
  }

  const agents = listOf(snap.agents)
  const tasks = listOf(snap.tasks)
  const team = isObject(snap.team) ? snap.team : {}
  // 安全网：一个团队存在但**没有任何成员**（服务端的 `create-team` 必然带 Lead，正常走不到这里；
  // 名册被手工改坏时会）。它不是"还没有团队"，所以给的是同一句话的另一种触发器 —— 但仍然给出
  // 下一步（重新读一次），而不是一张空卡片。
  if (agents.length === 0 && tasks.length === 0 && (teams !== null && teams.length === 0)) {
    return {
      kind: 'empty',
      title: t('empty.title'),
      body: t('empty.body'),
      teams,
      actions: [{ id: 'create-team', op: 'create-team', label: t('empty.action') }],
      notices: renderNotices({ snap, locale: input.locale, tables: input.tables, now, receivedAt: input.receivedAt }),
      agents: [],
      tasks: [],
    }
  }

  const agentNames = new Map(agents.filter(isObject).map((agent) => [agent.id, typeof agent.name === 'string' ? agent.name : String(agent.id ?? '')]))
  const tasksById = new Map(tasks.filter(isObject).map((task) => [task.id, task]))
  const taskViews = tasks.filter(isObject).map((task) => renderTaskRow(task, { locale: input.locale, tables: input.tables, agentNames }))
  // 还在动的任务排前面（`LIVE_STATES`），其余保持服务端给的 id 序（稳定排序）。
  taskViews.sort((left, right) => Number(LIVE_STATES.has(right.badge)) - Number(LIVE_STATES.has(left.badge)))
  const liveCount = taskViews.filter((task) => LIVE_STATES.has(task.badge)).length
  return {
    kind: 'team',
    title: typeof team.name === 'string' && team.name !== '' ? team.name : t('app.title'),
    body: '',
    teams,
    teamId: typeof input.teamId === 'string' ? input.teamId : null,
    phase: typeof team.phase === 'string' ? team.phase : 'running',
    halted: team.halted === true,
    messageCount: typeof snap.messageCount === 'number' ? snap.messageCount : 0,
    tier: t(input.hot === true ? 'tier.hot' : 'tier.probe'),
    notices: renderNotices({ snap, locale: input.locale, tables: input.tables, now, receivedAt: input.receivedAt }),
    agents: agents.filter(isObject).map((agent) => renderAgentCard(agent, { locale: input.locale, tables: input.tables, tasksById })),
    tasks: taskViews,
    liveCount,
    actions: [],
  }
}
