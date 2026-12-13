/**
 * 状态徽标的**纯函数**判定。
 *
 * 无 DOM、无浏览器 API、不 import 任何东西 —— 它是这一套客户端里唯一能脱离页面单测的
 * 一层，所以两件事都放在这里：判定顺序（哪一级先命中）与"未知输入怎么办"。
 *
 * ## 与服务端的关系（先说清楚，别把这层当权威）
 *
 * 快照里已经有服务端算好的 `agent.badge` / `task.badge` / `task.state`
 * （`lib/snapshot.js` 的 `agentBadge` / `visualState`），**面板只消费那些字段**，不要拿
 * 这里重算覆盖它们。本模块存在的原因是：
 *
 *   1. 它把规则写成可以逐条钉住的一级级短路，面板的文案键、图标、配色都从这里取；
 *   2. `bindSnapshot()` 是**乐观**的一半 —— 一个写操作已经被服务端确认（`ok:true`），
 *      但下一次轮询还没回来时，那一瞬间的 UI 该显示什么（见 `lib/client/data.js` 的
 *      `bind`）。它改的是那一次写的结果，而不是拿浏览器自己的规则覆盖服务端的结论。
 *
 * 两边的取值集合**同一组**：见 {@link AGENT_BADGE} / {@link TASK_BADGE}。若服务端改了
 * 判定（例如 Task 16 把"已离队"提到最前），这里必须一起改 —— `test/client-badges.test.mjs`
 * 的"跨模块一致"一节点钉住这件事。
 *
 * ## AGENT_BADGE 的顺序是规格 §10.3 的**表序**，不是判定顺序
 *
 * 规格表里 ⑦"已离队"排在最后。实测发现照字面执行会出一个错结论：一个刚离队、名下还挂着
 * 一条 `claimed` 任务的成员会先命中 ⑤"待执行"，面板于是给一个**已经不在队里**的人亮
 * "待执行"。Task 16 的报告（§3.4）把 ⑦ 提到了最前，理由有三条：
 *
 *   - 离队是关于**这个人**的事实（`status`），⑤⑥ 都是关于**它名下任务**的事实的推论；
 *   - 一个人还在不在队里，不应该被他曾经领过的活改写；
 *   - 正常流程里 `remove_member` 会把任务收回池子，"离队 + 名下还有活"只出现在手改名册或
 *     事务中途中止时 —— 而那正是最需要一个确定答案的时候。
 *
 * 代价（面板必须知道）：`removed` 与 `working` 的组合是**合法**的 —— 徽标说"人已经走了"，
 * 活体说"它的会话还在跑"。面板要**两个都显示**，不能只看徽标（`memberView()` 的
 * `stillRunning`）。
 *
 * @module dsh-vyra-agent-team/client/badges
 */

/**
 * Agent 徽标的全部取值，顺序即规格 §10.3 的表序（"已离队"写在最后）。
 * @type {ReadonlyArray<string>}
 */
export const AGENT_BADGE = Object.freeze([
  // `needs-attention` 与 `lib/snapshot.js` 的 `AGENT_BADGE` **逐项相同**：
  // 它是"这个 Bot 需要你去修东西"（`blocked` / `paused`），服务端会真的产出它。
  'needs-attention',
  'working',
  'failed',
  'blocked',
  'delivered',
  'pending',
  'unassigned',
  'removed',
])

/**
 * 真正参与判定的顺序：**已离队提到最前**（Task 16 §3.4 的显式偏离），其余照表序。
 *
 * `needs-attention` 紧跟 `removed`：人还在的时候，"要你去修东西"压过其它一切状态。
 * @type {ReadonlyArray<string>}
 */
export const AGENT_BADGE_ORDER = Object.freeze([
  'removed',
  'needs-attention',
  'working',
  'failed',
  'blocked',
  'delivered',
  'pending',
  'unassigned',
])

/**
 * 任务徽标（= 视觉状态）的全部取值，顺序即规格 §10.3 的那一行。
 *
 * 面板想显示"待执行 / 等待"那一级可以先看 `task.pending`：`pending` 是磁盘状态，
 * `open`/`blocked` 是它派生出来的视觉状态 —— 判定在服务端（`visualState`），客户端只按
 * 现成的 `state` 取值。
 * @type {ReadonlyArray<string>}
 */
export const TASK_BADGE = Object.freeze(['open', 'blocked', 'claimed', 'running', 'completed', 'failed', 'cancelled'])

/** 徽标配色键（`tone`）。面板把它们映射成 CSS 变量，不在这里写颜色。 */
export const TONE = Object.freeze({
  removed: 'muted',
  // 要你去修东西：warn 而不是 danger —— 它不是"失败了"，是"卡住了，等你处理"。
  'needs-attention': 'warn',
  working: 'active',
  failed: 'danger',
  blocked: 'warn',
  delivered: 'success',
  pending: 'info',
  unassigned: 'muted',
  open: 'info',
  claimed: 'warn',
  running: 'active',
  completed: 'success',
  cancelled: 'muted',
})

/** `pending` 这一级按任务 `status` 分三档（面板给它不同的图标，不改 order）。 */
const PENDING_DETAIL = Object.freeze({ open: 'open', claimed: 'claimed', running: 'running', delivered: 'delivered' })

/** 任务徽标里算"还在跑"的那几个。 */
const ACTIVE_TASK_BADGES = new Set(['open', 'blocked', 'claimed', 'running'])

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const isClaim = (value) => isObject(value) && typeof value.id === 'string'

/**
 * 读一个普通对象上的一个字段；读不到（getter 抛错）→ `undefined`。
 *
 * 判别函数**不抛**是硬约束：一个抛错的 `catch` 会把面板整块变成错误态，而"这条事实读不
 * 出来"最多只该让那一条变成 `unknown`。快照与绑定都是 `JSON.parse` 出来的纯数据，这里
 * 收的只是手搓的怪对象。
 * @param {unknown} object - 待读对象。
 * @param {string} key - 字段名。
 * @returns {unknown}
 */
function isRecordValue(object, key) {
  try {
    return object[key]
  } catch {
    return undefined
  }
}

/**
 * 取一份「普通对象」副本。快照与绑定都是 `JSON.parse` 出来的，本来就没有 getter；这里再
 * 收一次，是让**判别函数**对手搓的怪对象也不抛（一个抛错的 `catch` 比一个 `unknown`
 * 糟得多）。取不到副本 → `ok:false`，调用方按"没有这条事实"处理。
 * @param {unknown} value - 待收的值。
 * @returns {{ ok: true, value: Record<string, unknown> } | { ok: false }}
 */
function asMember(value) {
  if (!isObject(value)) return { ok: false }
  try {
    const copy = { ...value }
    return { ok: true, value: copy }
  } catch {
    return { ok: false }
  }
}

/**
 * 把一个未知值收成指定集合里的一个成员；不认识的 → `fallback`。
 * "不猜"：它不抛错，也不把近似值当成对的值。
 * @param {ReadonlyArray<string>} allowed - 取值集合。
 * @param {unknown} value - 待收的值。
 * @param {string} fallback - 集合里一定存在的兜底值。
 * @returns {string}
 */
function oneOf(allowed, value, fallback) {
  return typeof value === 'string' && allowed.includes(value) ? value : fallback
}

/**
 * 取一个任务的**视觉状态**：优先 `state`（服务端派生），没有 `state` 时退回 `status`。
 *
 * `pending` 与 `claimed` / `running` 的名字在两边（`status` 与 `state`）不一致，所以
 * `status === 'pending'` 不能直接当"待执行"用 —— 那种情况下退回 `open`（面板文案是
 * "待执行"）。两边都没有 → `null`（判不出就不判）。
 *
 * @param {unknown} task - 任务记录。
 * @returns {string | null}
 */
export function taskStateOf(task) {
  if (!isObject(task)) return null
  const state = isRecordValue(task, 'state')
  const status = isRecordValue(task, 'status')
  if (typeof state === 'string' && TASK_BADGE.includes(state)) return state
  if (status === 'pending') return 'open'
  if (status === 'in_progress') return 'running'
  if (typeof status === 'string' && TASK_BADGE.includes(status)) return status
  return null
}

/**
 * 一个任务的徽标：`{ id, tone }`。
 *
 * 缺字段 / 未知状态 → `id: 'unknown'`、`tone: 'muted'`，**不抛错也不猜**。`claimed` 与
 * `running` 是两个 `id`：前者是"已派单但模型还没回应"，是派单卡住的唯一可观测信号
 * （§10.3），把它并进 `running` 就等于把这个信号抹掉。
 *
 * @param {unknown} task - 任务记录（`{ status, state }`）。
 * @returns {{ id: string, tone: string }}
 */
export function taskBadge(task) {
  const state = taskStateOf(task)
  if (state === null) return { id: 'unknown', tone: 'muted' }
  return { id: state, tone: TONE[state] }
}

/**
 * 挑出判徽标要的那几项事实。`null` → 判不出（调用方决定是 `unknown` 还是与服务端对齐）。
 *
 * | 字段 | 取法 |
 * |---|---|
 * | `activity` | 只认 `'working'` / `'idle'` / `'unknown'`；其他值一律 `'unknown'` |
 * | `status` | 只认 `'removed'`（`'idle'` / `'working'` 与活动无关，**不参与判定**） |
 * | `authoritative` | 这个 agent 带没带服务端算好的 `badge` |
 * | `states` | 名下任务的视觉状态；没有任务数组 → `[]`（= 名下没有任务） |
 *
 * @param {unknown} agent - 名册上的成员记录。
 * @param {unknown} tasks - 它名下的任务。
 * @returns {{ activity: string, removed: boolean, authoritative: boolean, states: Array<string> } | null}
 */
export function badgeFactsOf(agent, tasks) {
  if (!isObject(agent)) return null
  let states = []
  if (Array.isArray(tasks)) {
    states = tasks.map(taskStateOf).filter((state) => state !== null)
  } else if (isObject(tasks)) {
    // 直接的映射（`{ taskId: state }`）也收：快照把它按 id 展开过一层的情形。
    states = Object.values(tasks)
      .map((value) => (typeof value === 'string' ? oneOf(TASK_BADGE, value, '') : null))
      .filter((state) => state !== null && state !== '')
  }
  return {
    activity: oneOf(['working', 'idle', 'unknown'], agent.activity, 'unknown'),
    removed: agent.status === 'removed',
    // 与服务端同一条判据：`blocked` / `paused` 是"这个 Bot 需要你去修东西"。
    needsAttention: isRecordValue(agent, 'blocked') !== null && isRecordValue(agent, 'blocked') !== undefined
      || isRecordValue(agent, 'paused') !== null && isRecordValue(agent, 'paused') !== undefined,
    authoritative: typeof agent.badge === 'string' && AGENT_BADGE.includes(agent.badge),
    states,
  }
}

/**
 * 一个成员的徽标：`{ id, tone, pending }`。
 *
 * 判定顺序见模块注释（⑦ 在最前）。`pending` 只在 ⑤ 命中时给出，告诉面板这一级是哪一种
 * 待执行（`open` / `claimed` / `running` / `delivered`），其余时候是 `null` —— 面板据此
 * 挑图标，而不是自己再判一遍。
 *
 * 输入判不出（`agent` 不是对象）→ `id: 'unknown'`；名下没有任务（`tasks` 不是数组）→
 * 按"名下无任务"判 `unassigned`。
 *
 * @param {unknown} agent - 名册上的成员记录（`activity` / `status`）。
 * @param {unknown} tasks - 它名下的任务。
 * @returns {{ id: string, tone: string, pending: string | null }}
 */
export function agentBadge(agent, tasks) {
  const facts = badgeFactsOf(agent, tasks)
  if (facts === null) return { id: 'unknown', tone: 'muted', pending: null }
  const { activity, removed, states } = facts
  // ⑦ 已离队（规格写在最后，这里提到最前 —— 理由见模块注释）。
  if (removed) return { id: 'removed', tone: TONE.removed, pending: null }
  // ⓪ 要你去修东西（`blocked` / `paused`）：压过工作中与有失败 —— 用户要知道的不是
  //    "哪条活失败了"，而是"这个 Bot 需要我去处理"。
  if (facts.needsAttention === true) return { id: 'needs-attention', tone: TONE['needs-attention'], pending: null }
  // ① 工作中：只认活体的 `'working'`。`'unknown'` 不是 `'working'`（没有证据不等于在跑）。
  if (activity === 'working') return { id: 'working', tone: TONE.working, pending: null }
  // ② 有失败：压过"已交付"（既交付了一条又失败了一条，用户要知道后者）。
  if (states.includes('failed')) return { id: 'failed', tone: TONE.failed, pending: null }
  // ③ 等待：名下有任务被依赖挡住。
  if (states.includes('blocked')) return { id: 'blocked', tone: TONE.blocked, pending: null }
  // ④ 已交付：有任务且**全部**完成。
  if (states.length > 0 && states.every((state) => state === 'completed')) {
    return { id: 'delivered', tone: TONE.delivered, pending: 'delivered' }
  }
  // ⑤ 待执行 / ⑥ 待派工。
  if (states.length > 0) {
    const pending = states.includes('running') ? 'running' : states.includes('claimed') ? 'claimed' : 'open'
    return { id: 'pending', tone: TONE.pending, pending: PENDING_DETAIL[pending] }
  }
  return { id: 'unassigned', tone: TONE.unassigned, pending: null }
}
/**
 * 跨模块一致的按**值**判定（同一份判定表，入参是一份快照）。
 *
 * 服务端同步调它（`lib/snapshot.js` 的 `agentBadge({ activity, status, taskStates })`），
 * 客户端在乐观更新时也调它 —— 两边跑的是同一张表、同一条短路，答案必然一致。区别只在于
 * 服务端**以自己算出的值为准写进快照**，客户端**只在有未落地的写操作时**用它。
 *
 * @param {{ activity?: unknown, status?: unknown, taskStates?: unknown, blocked?: unknown, paused?: unknown }} input
 * @returns {string} {@link AGENT_BADGE} 之一；畸形输入 → `'unassigned'`（服务端契约）。
 */
export function agentBadgeValue(input) {
  const activity = isObject(input) ? input.activity : undefined
  const status = isObject(input) ? input.status : undefined
  const states = isObject(input) && Array.isArray(input.taskStates)
    ? input.taskStates.map((state) => oneOf(TASK_BADGE, state, '')).filter((state) => state !== '')
    : []
  if (status === 'removed') return 'removed'
  // ⚠️ 这一条必须与服务端 `lib/snapshot.js` 的 `agentBadge` **同序同判**：它是同一张表。
  if (isObject(input) && (isObject(input.blocked) || isObject(input.paused))) return 'needs-attention'
  if (activity === 'working') return 'working'
  if (states.includes('failed')) return 'failed'
  if (states.includes('blocked')) return 'blocked'
  if (states.length > 0 && states.every((state) => state === 'completed')) return 'delivered'
  return states.length > 0 ? 'pending' : 'unassigned'
}

/**
 * 一次**还有未落地写操作**时的乐观徽标。
 *
 * 非 prompt 的写（建任务、加成员、指派、取消、halt）不改 `activity` —— 那些只有 Agent
 * 的会话才能改；prompt 只能改 `pending` / `unassigned` / `delivered` 三项里的，
 * `working` / `failed` / `blocked` 都是活体或任务事实，浏览器猜不出来。
 *
 * 具体做法：在那个成员上**追加**一条假定为 `open`（或写入方声明的状态）的任务，然后跑
 * {@link agentBadgeValue}。没有新增任务时（prompt 两态互换）直接用声明的 activity 去判。
 *
 * @param {{ activity?: unknown, status?: unknown, taskStates?: unknown }} entry - 当前（已落地的）事实。
 * @param {{ activity?: string, addState?: string } | null} claim - 未落地的写操作。
 *   活动只能是 `'working'` / `'idle'`；不给 → 按"没有新增任务"处理。
 * @returns {{ value: string, states: Array<string>, activity: string }}
 */
export function optimisticBadge(entry, claim) {
  const states = isObject(entry) && Array.isArray(entry.taskStates)
    ? entry.taskStates.map((state) => oneOf(TASK_BADGE, state, '')).filter((state) => state !== '')
    : []
  const extra = claim !== null && isObject(claim) && typeof claim.addState === 'string' ? oneOf(TASK_BADGE, claim.addState, '') : ''
  if (extra !== '') states.push(extra)
  // 已有 `working` 的人不会被 prompt 改回 `idle`（会话没跑完），所以只往 `working` 方向升级。
  let activity = isObject(entry) && typeof entry.activity === 'string' ? oneOf(['working', 'idle', 'unknown'], entry.activity, 'unknown') : 'unknown'
  if (claim !== null && isObject(claim) && claim.activity === 'working') activity = 'working'
  const value = agentBadgeValue({
    activity,
    status: isObject(entry) ? entry.status : undefined,
    taskStates: states,
  })
  return { value, states, activity }
}

/**
 * 把一次已确认的写操作落进一份本地事实（`data.js` 的 `bind` 维护的 `bindings`）。
 *
 * 写操作**不让**本地事实变出新的 agent 或任务：`create-task` 的 `taskId` 那一条会变，
 * 但任务归属要等快照说。`bumpRev` 每次都 +1 —— 这就是乐观层需要的"第几次写"，快照回来
 * 时按它丢弃过期的绑定。
 *
 * @param {object} state - `bindings`（`{ rev, tasks, agents }` 的普通对象）。
 * @param {string} op - 写过的 op 名（`create-task` / `save-agent` / …；只影响 `bumpRev`）。
 * @param {object} body - 那次请求的 body。
 * @param {object | null} result - 服务端 `data`（可能没有）。
 * @returns {{ rev: number }}
 */
function bumpDecision(state) {
  const rev = (typeof state.rev === 'number' ? state.rev : 0) + 1
  state.rev = rev
  return rev
}

/**
 * `save-agent` 的乐观落点：成员改名 / 改角色 / 改 persona / 改配置。
 *
 * 新增成员**不**在本地伪造：它有没有物化成会话、领队是谁，只有服务端知道；伪造一个
 * 卡片再被快照换掉，是 `[RPT-AM] §6` 点名的"闪一下"问题。
 *
 * @param {object} state - `bindings`。
 * @param {object} body - 请求 body。
 * @returns {object | null} 被改过的那条成员事实；没有可改的目标 → `null`。
 */
export function bindSaveAgent(state, body) {
  const agentId = isObject(body) ? body.agentId : undefined
  if (typeof agentId !== 'string') return null
  if (!isObject(state?.agents)) return null
  if (!isObject(state.agents[agentId])) state.agents[agentId] = {}
  const entry = state.agents[agentId]
  for (const key of ['name', 'role', 'persona']) {
    if (typeof body[key] === 'string') entry[key] = body[key]
  }
  return entry
}

/**
 * `create-task` 的乐观落点：那条新任务先按 `open` 记在心里（`pending` 的第几种），
 * 服务端回来之后按快照的真实 `state` 走。
 *
 * @param {object} state - `bindings`。
 * @param {object} body - 请求 body。
 * @param {object | null} result - 服务端 `data`（`{ taskId }`）。
 * @returns {string | null} 记住的任务 id。
 */
export function bindCreateTask(state, body, result) {
  const taskId = isObject(result) && typeof result.taskId === 'string' ? result.taskId : null
  if (taskId === null || !isObject(state)) return null
  if (!isObject(state.createdTasks)) state.createdTasks = {}
  state.createdTasks[taskId] = {
    state: 'open',
    assignee: isObject(body) && typeof body.assignee === 'string' ? body.assignee : null,
  }
  return taskId
}

/**
 * `cancel-task` 的乐观落点。
 * @param {object} state - `bindings`。
 * @param {object} body - 请求 body。
 * @returns {string | null}
 */
export function bindCancelTask(state, body) {
  const taskId = isObject(body) && typeof body.taskId === 'string' ? body.taskId : null
  if (taskId === null) return null
  if (!isObject(state.cancelledTasks)) state.cancelledTasks = {}
  state.cancelledTasks[taskId] = 'cancelled'
  return taskId
}

/**
 * `delete-agent` 的乐观落点：徽标立即显示"已离队"（这条不依赖任何活体证据）。
 * @param {object} state - `bindings`。
 * @param {object} body - 请求 body。
 * @returns {string | null}
 */
export function bindDeleteAgent(state, body) {
  const agentId = isObject(body) ? body.agentId : undefined
  if (typeof agentId !== 'string' || !isObject(state?.agents) || !isObject(state.agents[agentId])) return null
  state.agents[agentId].status = 'removed'
  return agentId
}

/**
 * `halt` 的乐观落点（团队级）。
 * @param {object} state - `bindings`。
 * @returns {boolean}
 */
export function bindHalt(state) {
  if (!isObject(state.team)) state.team = {}
  state.team.halted = true
  return true
}

/**
 * `send-user-message` / `team_delegate` 类的乐观落点：声明这条消息会让**谁**开始干活。
 *
 * - `to`（单发）→ 那个人 `working`；
 * - `assignee`（派一条新活）→ 那个人 `working`，**并且**名下多一条 `open` 任务（于是他从
 *   "待派工"变成"待执行"，而不是一个没有任务支撑的"工作中"）；
 * - `broadcast: true`（群发）→ **谁也不声明**：收件人由服务端解析（活着的成员里谁回答），
 *   浏览器猜一个就等于编造。
 *
 * @param {object} state - `bindings`。
 * @param {object} body - 请求 body。
 * @returns {{ activity?: string, addState?: string } | null} 交给 {@link optimisticBadge} 的声明。
 */
export function bindPrompt(state, body) {
  if (!isObject(state) || !isObject(body)) return null
  const broadcast = body.broadcast === true
  const to = typeof body.to === 'string' && body.to !== '' ? body.to : null
  const assignee = typeof body.assignee === 'string' && body.assignee !== '' ? body.assignee : null
  if (broadcast === true || (to === null && assignee === null)) return null
  const agentId = assignee ?? to
  if (!isObject(state.prompts)) state.prompts = {}
  state.prompts[agentId] = assignee === null ? { activity: 'working' } : { activity: 'working', addState: 'open' }
  return state.prompts[agentId]
}

/**
 * 写操作 → 它的乐观落点。**只列认识的 op**：不认识的 op 不改本地任何东西（也就不该
 * 让 {@link optimisticBadge} 报"在跑"）—— 猜错一个"工作中"比晚一秒更新更糟。
 * @type {Readonly<Record<string, (state: object, body: object, result: object | null, op: string) => unknown>>}
 */
export const BINDERS = Object.freeze({
  'save-agent': (state, body) => bindSaveAgent(state, body),
  'delete-agent': (state, body) => bindDeleteAgent(state, body),
  halt: (state) => bindHalt(state),
  'create-task': (state, body, result) => bindCreateTask(state, body, result),
  'cancel-task': (state, body) => bindCancelTask(state, body),
  'send-user-message': (state, body) => bindPrompt(state, body),
})

/**
 * 把一次服务端确认过的写操作落进 `bindings`，并推进 `rev`。
 *
 * "确认过"是前提：**失败**的写不调它（`data.js` 的 `call()` 只在 `ok:true` 时落绑定）。
 * `rev` 也只在真的落下了一个点时 +1 —— 一个没有目标的 `save-agent` 不算。
 *
 * @param {object} state - `bindings`。
 * @param {string} op - op 名。
 * @param {object | null} body - 请求 body。
 * @param {object | null} result - 服务端 `data`。
 * @returns {number | null} 新的 `rev`；这个 op 没有本地落点 → `null`（`rev` 不动）。
 */
export function applyBinding(state, op, body, result) {
  const binder = typeof op === 'string' && Object.hasOwn(BINDERS, op) ? BINDERS[op] : undefined
  if (binder === undefined) return null
  const landed = binder(state, isObject(body) ? body : {}, isObject(result) ? result : null, op)
  if (landed === null) return null
  return bumpDecision(state)
}

/**
 * `bindings` 的初始形状。`rev` 从 0 开始；每次确认过的写 +1（见 {@link applyBinding}）。
 * @returns {{ rev: number, team: object, agents: object, tasks: object, createdTasks: object, cancelledTasks: object, prompts: object }}
 */
export function emptyBindings() {
  return { rev: 0, team: {}, agents: {}, tasks: {}, createdTasks: {}, cancelledTasks: {}, prompts: {} }
}

/**
 * 把一个成员在**绑定之后**的样子收成 {@link badgeFactsOf} 认识的那几条事实。
 *
 * 服务端算了 `badge` 就原样用；没算（或这是绑定伪造出来的）就按同一张判定表算。这里
 * 是"乐观"唯一能进人的地方 —— 面板自己不判，只读这份结果。
 *
 * @param {object} entry - 快照里的成员，与 `bindings.agents[id]` 合并之后的那条。
 * @param {unknown} tasks - 它名下的任务（已经算上绑定过的新任务）。
 * @returns {{ activity: string, status: unknown, taskStates: Array<string>, badge: string | null }}
 */
export function factsOf(entry, tasks) {
  const view = asMember(entry)
  if (!view.ok) return { activity: 'unknown', status: undefined, taskStates: [], badge: null }
  const facts = badgeFactsOf(view.value, tasks)
  const taskStates = facts === null ? [] : facts.states
  return {
    activity: facts === null ? 'unknown' : facts.activity,
    status: view.value.status,
    taskStates,
    badge: facts !== null && facts.authoritative ? oneOf(AGENT_BADGE, view.value.badge, null) : null,
  }
}

/**
 * 成员视图里的那部分派生事实（面板**只读**它，不自己判）。
 *
 * `stillRunning` 就是 `removed + working` 的双显示：徽标 `removed`、活体 `working` 时
 * 它是 `true`，面板要同时显示"已离队"和"会话仍在收尾"。其余情况 `false`。
 *
 * @param {object} entry - 快照里的成员（可带名下任务，或与 `bindings.agents[id]` 合并过）。
 * @param {unknown} [tasks] - 名下的任务；不给就用 `entry.tasks`（数组或映射）。
 * @returns {{ badge: string, badgeTone: string, activity: string, stillRunning: boolean, authoritative: boolean }}
 */
export function memberView(entry, tasks) {
  const view = asMember(entry)
  const owned = tasks !== undefined ? tasks : (view.ok ? view.value.tasks : undefined)
  const facts = factsOf(entry, owned)
  const derived = facts.badge ?? agentBadge(
    { activity: facts.activity, status: facts.status },
    Array.isArray(owned) || isObject(owned) ? owned : [],
  ).id
  return {
    badge: derived,
    badgeTone: TONE[derived] ?? 'muted',
    activity: facts.activity,
    stillRunning: derived === 'removed' && facts.activity === 'working',
    authoritative: facts.badge !== null,
  }
}

/**
 * 一个团队还要不要"热轮询"（1 Hz）。
 *
 * 有在跑的活就热：任一成员的活体是 `working`、任一任务在 `open` / `blocked` / `claimed` /
 * `running` 里。全静止 → 降到探针档（5 s）。
 *
 * 判的是"**可能还有变化**"，所以它偏向热：一次误判热的代价是多一次 304（几毫秒），
 * 一次误判冷的代价是用户盯着一个已经结束的面板看 5 秒。
 *
 * @param {unknown} snap - 快照。
 * @returns {boolean}
 */
export function isHot(snap) {
  const view = asMember(snap)
  if (!view.ok) return false
  const { agents, tasks } = view.value
  if (Array.isArray(agents)) {
    for (const agent of agents) {
      const member = asMember(agent)
      if (member.ok && member.value.activity === 'working') return true
    }
  }
  if (!Array.isArray(tasks)) return false
  for (const task of tasks) {
    if (ACTIVE_TASK_BADGES.has(taskBadge(task).id)) return true
  }
  return false
}
