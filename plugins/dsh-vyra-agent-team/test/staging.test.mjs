import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  PLAN_STATE,
  approvalSteerText,
  approvePlan,
  canApprove,
  canTransition,
  discardPlan,
  isStaged,
  newPlan,
  requestFeedback,
} from '../lib/staging.js'

/**
 * 计划审阅（staging / 设计 §10.5 的六条硬性规则）。
 *
 * 这一族设计的核心不是"能建计划"，而是**模型不能自己批准自己**（规则 2）。
 * 所以这一份里一半用例在钉"不该批的时候批不动"。
 */

const NOW = 1_800_000_000_000
const plan = () => newPlan({
  now: NOW,
  by: 'a_00000001',
  members: [{ name: 'Alice', role: '开发' }, { name: 'Bob' }],
  tasks: [{ subject: '改接口', assignee: 'Alice' }],
})

test('★ newPlan：默认 awaiting-approval，且只留下要展示的几格', () => {
  const made = plan()
  assert.equal(made.state, PLAN_STATE.AWAITING_APPROVAL)
  assert.equal(made.approvedAt, null)
  assert.equal(made.members.length, 2)
  assert.equal(made.tasks.length, 1)
  // 多余字段不进计划（计划是给人看的，不是第二份名册）。
  assert.equal('id' in made.members[0], false)
  assert.equal('persona' in made.members[0], true)
})

test('newPlan：缺名字的成员 / 缺标题的任务被剔掉', () => {
  const made = newPlan({ members: [{ role: 'x' }, { name: 'A' }, null], tasks: [{ assignee: 'A' }, { subject: 'T' }] })
  assert.deepEqual(made.members.map((member) => member.name), ['A'])
  assert.deepEqual(made.tasks.map((task) => task.subject), ['T'])
})

test('★ 规则 2：规划之后人没说过话 → **不能批准**', () => {
  const made = plan()
  // 没人说话
  const silent = canApprove({ plan: made, now: NOW + 1000, humanSpokeAt: null })
  assert.equal(silent.ok, false)
  assert.equal(silent.reason, 'no-human')

  // 人说话在规划**之前** —— 也不能当成批准（模型可能拿旧话充数）
  const stale = canApprove({ plan: made, now: NOW + 1000, humanSpokeAt: NOW - 5000 })
  assert.equal(stale.ok, false)
  assert.equal(stale.reason, 'human-silent-since-plan')
  assert.match(stale.detail, /更早/u)
})

test('★ 规则 2（正例）：规划之后人说了一句 → 可以批准', () => {
  const verdict = canApprove({ plan: plan(), now: NOW + 1000, humanSpokeAt: NOW + 500 })
  assert.equal(verdict.ok, true)
})

test('★ approvePlan：批准之后 state/approvedAt 都落上，并给出一条 steer 文案', () => {
  const result = approvePlan({ plan: plan(), now: NOW + 1000, humanSpokeAt: NOW + 500 })
  assert.equal(result.ok, true)
  assert.equal(result.plan.state, PLAN_STATE.APPROVED)
  assert.equal(result.plan.approvedAt, NOW + 1000)
  // 规则 3：浏览器拿到 HTTP 结果，模型要靠这条 steer 才知道。
  assert.match(result.steer, /已由用户批准/u)
  assert.match(result.steer, /2 名成员/u)
  assert.match(result.steer, /1 条任务/u)
  assert.equal(approvalSteerText(result.plan), result.steer)
})

test('★ 规则 4：批准之后再批一次 → 不重复通知（already），也不改 approvedAt', () => {
  const first = approvePlan({ plan: plan(), now: NOW + 1000, humanSpokeAt: NOW + 500 })
  const second = approvePlan({ plan: first.plan, now: NOW + 9999, humanSpokeAt: NOW + 5000 })
  assert.equal(second.ok, true)
  assert.equal(second.reason, 'already')
  assert.equal(second.steer, '', '★ 不能重复弹提示')
  assert.equal(second.plan.approvedAt, NOW + 1000, '★ 第一次的时间戳不被覆盖（否则日志里会出现两次批准）')
})

test('★ 终态不可回退：批准之后不能改回"等反馈"，也不能放弃', () => {
  const approved = approvePlan({ plan: plan(), now: NOW + 1000, humanSpokeAt: NOW + 500 }).plan
  assert.equal(requestFeedback(approved).ok, false)
  assert.equal(discardPlan(approved).ok, false)
  assert.equal(canTransition(approved, PLAN_STATE.AWAITING_FEEDBACK).reason, 'illegal')
})

test('★ 放弃的计划也不能再批准', () => {
  const discarded = discardPlan(plan(), NOW + 10).plan
  assert.equal(discarded.state, PLAN_STATE.DISCARDED)
  assert.equal(approvePlan({ plan: discarded, now: NOW + 20, humanSpokeAt: NOW + 15 }).ok, false)
})

test('awaiting-feedback 可以回到 awaiting-approval（用户说完了"就按这个来"）', () => {
  const feedback = requestFeedback(plan(), NOW + 10)
  assert.equal(feedback.ok, true)
  assert.equal(feedback.plan.state, PLAN_STATE.AWAITING_FEEDBACK)
  assert.equal(canTransition(feedback.plan, PLAN_STATE.AWAITING_APPROVAL).ok, true)
})

test('畸形输入：没有计划 / 坏状态 → 明确拒绝，不抛错', () => {
  assert.equal(canTransition(null, PLAN_STATE.APPROVED).reason, 'no-plan')
  assert.equal(canTransition({ state: 'nonsense' }, PLAN_STATE.APPROVED).reason, 'bad-state')
  assert.equal(canTransition(plan(), 'nonsense').reason, 'bad-target')
  assert.equal(canApprove({}).ok, false)
  assert.equal(discardPlan(null).ok, false)
})

test('isStaged：phase=staged 或计划还在等批准，都算"停在审阅"', () => {
  assert.equal(isStaged({ phase: 'staged' }), true)
  assert.equal(isStaged({ phase: 'running', plan: { state: PLAN_STATE.AWAITING_APPROVAL } }), true)
  assert.equal(isStaged({ phase: 'running', plan: { state: PLAN_STATE.APPROVED } }), false)
  assert.equal(isStaged({ phase: 'running' }), false)
  assert.equal(isStaged(null), false)
})
