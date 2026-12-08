/**
 * 计划审阅（staging / 决策 D7，规格 §10.5）。
 *
 * ## 这一层解决什么
 *
 * 用户说"帮我做一个 X"，Lead 要先把**打算怎么分工**摆出来让人看，而不是直接开五个 Bot
 * 各干各的。所以有三个工具与一个状态：
 *
 * ```
 * team_plan({ members, tasks })   → phase='staged'，落 plan，**不 spawn、不派单**
 * 用户看面板 →  [确认并启动] / [返回对话修改] / [放弃本次计划]
 * team_approve()                  → phase='running'，approvedAt，开始调度
 * ```
 *
 * ## 六条硬性规则（规格 §10.5 抄自 AgentTeams §9.2a）
 *
 * | # | 规则 | 落在这里的哪一处 |
 * |---|---|---|
 * | 1 | `staged` 时**不建会话、不派单** | 三处 guard 已在位（`group.js` / `scheduler.js` / `snapshot.js`） |
 * | 2 | **模型不得在规划那一轮自己批准** | `team_plan` 只写 `staged`；批准是**另一次调用**，且要在人类说过话之后 |
 * | 3 | 批准要让模型知道 → steer 一条控制消息 | `approvePlan` 返回 `steer` 文案，由工具层投递 |
 * | 4 | **批准通知失败不回滚** | `approvePlan` 先落盘再投递；投递失败只记 `deliveryError` |
 * | 5 | 有未保存编辑时禁止批准 | 面板侧判据（`blockedBy === 'dirty-editor'`） |
 * | 6 | Discard 两段确认 | 面板侧（与删除成员同一套两段式） |
 *
 * ## 为什么规则 2 要单独落实
 *
 * 这是这一族设计里最容易写错的一条：工具描述里写一句"不要自己批准"是**不够的** ——
 * 模型完全可以在同一轮里先 `team_plan` 再 `team_approve`。所以判据要能被代码检查：
 * **`plan.approvedAt` 必须由一个"人说过话"的时刻之后才允许写**。
 *
 * 这里用 `plan.stagedAt` 与调用方给的 `humanSpokeAt` 比：人还没说话（或说话早于这次规划）
 * → 拒绝，并明确告诉模型"先把计划给用户看"。
 *
 * @module dsh-vyra-agent-team/staging
 */

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const filled = (value) => typeof value === 'string' && value.trim() !== ''

/** 计划审阅的生命周期。 */
export const PLAN_STATE = Object.freeze({
  /** 等用户看。 */
  AWAITING_APPROVAL: 'awaiting-approval',
  /** 用户说"改一下"，Lead 要先问改什么。 */
  AWAITING_FEEDBACK: 'awaiting-feedback',
  /** 已批准，团队开跑。 */
  APPROVED: 'approved',
  /** 放弃（两段确认之后）。 */
  DISCARDED: 'discarded',
})

/** 允许的迁移：只能往前走，不能从终态回来。 */
const TRANSITIONS = Object.freeze({
  [PLAN_STATE.AWAITING_APPROVAL]: [PLAN_STATE.AWAITING_FEEDBACK, PLAN_STATE.APPROVED, PLAN_STATE.DISCARDED],
  [PLAN_STATE.AWAITING_FEEDBACK]: [PLAN_STATE.AWAITING_APPROVAL, PLAN_STATE.DISCARDED],
  [PLAN_STATE.APPROVED]: [],
  [PLAN_STATE.DISCARDED]: [],
})

/** 计划的形状（落进名册的 `plan` 字段）。 */
export function newPlan({ members = [], tasks = [], now = Date.now(), by = null, summary = '' } = {}) {
  return {
    state: PLAN_STATE.AWAITING_APPROVAL,
    stagedAt: now,
    approvedAt: null,
    discardedAt: null,
    feedbackAt: null,
    by: filled(by) ? by : null,
    summary: typeof summary === 'string' ? summary : '',
    // 只留**要展示的**那几格：计划是给人看的，不是第二份名册。
    members: (Array.isArray(members) ? members : [])
      .filter((member) => isRecord(member) && filled(member.name))
      .map((member) => ({
        name: String(member.name),
        role: typeof member.role === 'string' ? member.role : '',
        persona: typeof member.persona === 'string' ? member.persona : '',
      })),
    tasks: (Array.isArray(tasks) ? tasks : [])
      .filter((task) => isRecord(task) && filled(task.subject))
      .map((task) => ({
        subject: String(task.subject),
        assignee: typeof task.assignee === 'string' ? task.assignee : '',
        description: typeof task.description === 'string' ? task.description : '',
      })),
  }
}

/**
 * 能不能迁移到 `next`。
 *
 * @param {object | null} plan
 * @param {string} next
 * @returns {{ ok: boolean, reason: string, detail: string }}
 */
export function canTransition(plan, next) {
  if (!isRecord(plan)) return { ok: false, reason: 'no-plan', detail: '还没有计划：先调 team_plan。' }
  const current = typeof plan.state === 'string' ? plan.state : ''
  if (!Object.values(PLAN_STATE).includes(current)) {
    return { ok: false, reason: 'bad-state', detail: `计划状态是 ${JSON.stringify(current)}，认不出来。` }
  }
  if (!Object.values(PLAN_STATE).includes(next)) {
    return { ok: false, reason: 'bad-target', detail: `目标状态 ${JSON.stringify(next)} 认不出来。` }
  }
  if (current === next) return { ok: true, reason: 'noop', detail: '已经是这个状态。' }
  const allowed = TRANSITIONS[current] ?? []
  if (!allowed.includes(next)) {
    return { ok: false, reason: 'illegal', detail: `${current} → ${next} 不是合法迁移。` }
  }
  return { ok: true, reason: 'ok', detail: '' }
}

/**
 * 模型能不能在这次调用里**批准**这份计划（硬性规则 2）。
 *
 * 判据：`humanSpokeAt` 必须**晚于** `plan.stagedAt`。
 *
 * 为什么不是"人说过任意一句话就行"：模型可能在同一轮里先 `team_plan` 再拿一句更早的
 * 用户发言当"批准"。要求"晚于"就把"规划之后人还说过话"变成硬条件 —— 而同一轮里模型
 * 不可能既规划又让人说话。
 *
 * @param {object} input
 * @param {object | null} input.plan
 * @param {number} input.now
 * @param {number | null} input.humanSpokeAt - 最近一次**用户**说话的时刻（不是模型的）。
 * @returns {{ ok: boolean, reason: string, detail: string }}
 */
export function canApprove({ plan, now, humanSpokeAt } = {}) {
  const verdict = canTransition(plan, PLAN_STATE.APPROVED)
  if (!verdict.ok) return verdict
  if (verdict.reason === 'noop') return { ok: true, reason: 'already', detail: '这份计划已经批准过了。' }
  const stagedAt = Number.isFinite(plan?.stagedAt) ? plan.stagedAt : null
  if (stagedAt === null) {
    return { ok: false, reason: 'no-staged-at', detail: '计划上没有落盘时间：不敢批。' }
  }
  if (!Number.isFinite(humanSpokeAt)) {
    return {
      ok: false,
      reason: 'no-human',
      detail: '还没看到用户对这份计划的回话：先把计划给他看，等他确认。'
        + '（模型不能自己批准自己的计划 —— 规格 §10.5 硬性规则 2。）',
    }
  }
  if (Number(humanSpokeAt) <= stagedAt) {
    return {
      ok: false,
      reason: 'human-silent-since-plan',
      detail: '用户在你规划之后还没说过话：不能把一句更早的话当成"批准"。先把计划给他看。',
    }
  }
  void now
  return { ok: true, reason: 'ok', detail: '' }
}

/**
 * 批准之后要**投给模型的**那条控制消息（硬性规则 3）。
 *
 * `[S] index.js:299-318` 的原话：浏览器收到了 HTTP 结果，但**模型需要自己的控制消息**
 * 才知道"计划过了、可以开干"。没有它，模型会一直等着。
 *
 * @param {object} plan
 * @returns {string}
 */
export function approvalSteerText(plan) {
  const members = Array.isArray(plan?.members) ? plan.members.length : 0
  const tasks = Array.isArray(plan?.tasks) ? plan.tasks.length : 0
  return `计划已由用户批准（${members} 名成员 / ${tasks} 条任务）。`
    + '团队已进入运行状态：按计划建会话、派任务。'
    + '在建之前如果发现计划与实际不符，先说清偏差再动。'
}

/**
 * 批准一份计划（纯数据改动；投递由工具层做）。
 *
 * **先落盘、再投递**（硬性规则 4）：投递失败不回滚 —— 否则用户重试一次就会**重复批准**。
 *
 * @param {object} input
 * @param {object} plan
 * @param {number} now
 * @param {number | null} humanSpokeAt
 * @returns {{ ok: boolean, plan: object, steer: string, reason: string, detail: string }}
 */
export function approvePlan({ plan, now = Date.now(), humanSpokeAt = null } = {}) {
  const verdict = canApprove({ plan, now, humanSpokeAt })
  if (!verdict.ok) {
    return { ok: false, plan, steer: '', reason: verdict.reason, detail: verdict.detail }
  }
  if (verdict.reason === 'already') {
    return { ok: true, plan, steer: '', reason: 'already', detail: '已经批准过了，不重复通知。' }
  }
  const next = { ...plan, state: PLAN_STATE.APPROVED, approvedAt: now }
  return { ok: true, plan: next, steer: approvalSteerText(next), reason: 'ok', detail: '' }
}

/**
 * 把计划判成"等用户说改什么"（`awaiting-feedback`）。
 *
 * 规格里这一档的要求：**Lead 必须先问"改什么"再改**，不能自己猜着改。
 *
 * @param {object} plan
 * @param {number} now
 * @returns {{ ok: boolean, plan: object, reason: string, detail: string }}
 */
export function requestFeedback(plan, now = Date.now()) {
  const verdict = canTransition(plan, PLAN_STATE.AWAITING_FEEDBACK)
  if (!verdict.ok) return { ok: false, plan, reason: verdict.reason, detail: verdict.detail }
  if (verdict.reason === 'noop') return { ok: true, plan, reason: 'noop', detail: '' }
  return {
    ok: true,
    plan: { ...plan, state: PLAN_STATE.AWAITING_FEEDBACK, feedbackAt: now },
    reason: 'ok',
    detail: '',
  }
}

/**
 * 放弃计划。**调用方必须先做过两段确认**（硬性规则 6）—— 这里只做状态迁移。
 *
 * @param {object} plan
 * @param {number} now
 * @returns {{ ok: boolean, plan: object, reason: string, detail: string }}
 */
export function discardPlan(plan, now = Date.now()) {
  const verdict = canTransition(plan, PLAN_STATE.DISCARDED)
  if (!verdict.ok) return { ok: false, plan, reason: verdict.reason, detail: verdict.detail }
  if (verdict.reason === 'noop') return { ok: true, plan, reason: 'noop', detail: '' }
  return {
    ok: true,
    plan: { ...plan, state: PLAN_STATE.DISCARDED, discardedAt: now },
    reason: 'ok',
    detail: '',
  }
}

/**
 * 团队现在是不是**停在计划审阅阶段**（三处 guard 的共同判据）。
 *
 * @param {object} team
 * @returns {boolean}
 */
export function isStaged(team) {
  return isRecord(team) && (team.phase === 'staged' || (isRecord(team.plan) && team.plan.state === PLAN_STATE.AWAITING_APPROVAL))
}
