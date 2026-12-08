/**
 * 「计划审阅」卡片（P1 staging / 设计 §10.5）。
 *
 * ## 它回答的唯一问题
 *
 * 「领队想这么分工 —— 你批不批？」
 *
 * 这不是一个"设置页"，而是**一道闸**：`team_plan` 之后团队停在 `staged`，一条活都还没派；
 * 用户看到这份计划、按「批准」才开跑。所以这块界面的首要职责是**把计划说清楚到能拍板**：
 * 谁做什么、几件事、一句话目标。
 *
 * ## 三条纪律
 *
 * 1. **只读快照**：`plan` 是服务端（`snapshot.js` 的 `planOfTeam`）已经裁剪好的展示形状。
 *    本模块不读名册、不读任务表，也不重算"这份计划合不合法"。
 * 2. **能不能批不归它判**：`canApprove` 的判据在服务端（模型不能自己批自己的计划，
 *    用户也得在计划之后说过话）。这里只**照抄** `approvable`，不自己再判一次 ——
 *    两份判据迟早会分叉，而分叉的后果是"用户点了批准，服务端回 409"。
 * 3. **不抛错**：`plan` 可能来自旧快照（没有这个字段）、手改过的文件（字段类型怪）。
 *    任何畸形输入都给出一张"没有计划"的空态，而不是让整块面板变成错误页。
 *
 * @module dsh-vyra-agent-team/client/plan-view
 */

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const listOf = (value) => (Array.isArray(value) ? value.filter(isRecord) : [])
const strOf = (value) => (typeof value === 'string' ? value : '')

/**
 * 计划状态（与服务端 `lib/staging.js` 的 `PLAN_STATE` **逐字相同**）。
 *
 * ⚠️ 是连字符，不是下划线（`awaiting-approval`）—— 服务端就是这么写的，
 * `test/client-plan-view.test.mjs` 有一条用例钉住这份副本没漂。
 */
export const PLAN_STATE = Object.freeze({
  AWAITING_APPROVAL: 'awaiting-approval',
  AWAITING_FEEDBACK: 'awaiting-feedback',
  APPROVED: 'approved',
  DISCARDED: 'discarded',
})

/**
 * 这份计划此刻该画成什么。
 *
 * @param {unknown} plan - 快照的 `plan`。
 * @param {object} [options]
 * @param {(key: string, vars?: object) => string} [options.t]
 * @param {number} [options.now] - 当前时间（算"等了你多久"；调用方给，便于测试）。
 * @returns {{
 *   visible: boolean,
 *   state: string,
 *   title: string,
 *   summary: string,
 *   members: Array<{ name: string, role: string }>,
 *   tasks: Array<{ subject: string, assignee: string, description: string }>,
 *   memberCount: number,
 *   taskCount: number,
 *   waitedText: string,
 *   canApprove: boolean,
 *   canFeedback: boolean,
 *   approveLabel: string,
 *   feedbackLabel: string,
 *   discardLabel: string,
 *   footNote: string,
 * }}
 */
export function planView(plan, { t, now } = {}) {
  const translate = typeof t === 'function' ? t : (key) => key
  const entry = isRecord(plan) ? plan : null
  const empty = {
    visible: false,
    state: '',
    title: translate('plan.title'),
    summary: '',
    members: [],
    tasks: [],
    memberCount: 0,
    taskCount: 0,
    waitedText: '',
    canApprove: false,
    canFeedback: false,
    approveLabel: translate('plan.approve'),
    feedbackLabel: translate('plan.feedback'),
    discardLabel: translate('plan.discard'),
    footNote: '',
  }
  if (entry === null) return empty
  const state = strOf(entry.state)
  // 没有 `state` 的对象不是一份计划（服务端 `planOfTeam` 一定带这个字段）。认**不出**的状态
  // 仍然画出来 —— 那说明是别的版本写的，藏起来只会让人以为"计划没了"；但**空**状态不是
  // 一个状态，它是一个畸形记录，按"没有计划"处理。
  if (state === '') return empty
  // 认不出的状态也画出来：那说明磁盘上是别的东西写的，藏起来只会让人以为"计划没了"。
  const members = listOf(entry.members).map((member) => ({
    name: strOf(member.name),
    role: strOf(member.role),
  }))
  const tasks = listOf(entry.tasks).map((task) => ({
    subject: strOf(task.subject),
    assignee: strOf(task.assignee),
    description: strOf(task.description),
  }))
  const stagedAt = Number.isFinite(entry.stagedAt) ? entry.stagedAt : null
  const at = typeof now === 'number' && Number.isFinite(now) ? now : Date.now()
  const waited = stagedAt === null ? null : Math.max(0, Math.round((at - stagedAt) / 1000))
  const awaiting = state === PLAN_STATE.AWAITING_APPROVAL
  const feedback = state === PLAN_STATE.AWAITING_FEEDBACK
  return {
    visible: true,
    state,
    title: translate('plan.title'),
    summary: strOf(entry.summary),
    members,
    tasks,
    memberCount: members.length,
    taskCount: tasks.length,
    // 「等了你 N 秒」只对**还在等你**的那两种状态有意义：已批准/已放弃的再报等待是噪音。
    waitedText: (awaiting || feedback) && waited !== null
      ? translate('plan.waited', { s: waited })
      : '',
    // 只有 `awaiting_approval` 能批 —— 与服务端 `canTransition` 的迁移表一致。
    // `awaiting_feedback` 要等模型改完再回到 `awaiting_approval`。
    canApprove: awaiting,
    canFeedback: awaiting,
    approveLabel: translate('plan.approve'),
    feedbackLabel: translate('plan.feedback'),
    discardLabel: translate('plan.discard'),
    // 页脚：说明"批准之后会发生什么"，因为这是用户唯一可能误判的一步。
    footNote: state === PLAN_STATE.APPROVED
      ? translate('plan.note.approved')
      : state === PLAN_STATE.DISCARDED
        ? translate('plan.note.discarded')
        : feedback
          ? translate('plan.note.feedback')
          : translate('plan.note.awaiting'),
  }
}
