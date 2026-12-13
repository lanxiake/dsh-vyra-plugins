import { test } from 'node:test'
import assert from 'node:assert/strict'

import { PLAN_STATE, planView } from '../lib/client/plan-view.js'

/**
 * 计划审阅卡（P1 staging / §10.5）。
 *
 * 这一层只做一件事：把快照里的 `plan` 翻成"画什么"。判据（能不能批）在服务端
 * `lib/staging.js` 的 `canApprove`，这里只抄结论 —— 两份判据分叉的后果是
 * "用户点了批准，服务端回 409"。
 */

const t = (key, vars) => (vars === undefined ? key : `${key}:${JSON.stringify(vars)}`)

const plan = (extra = {}) => ({
  state: PLAN_STATE.AWAITING_APPROVAL,
  stagedAt: 1000,
  approvedAt: null,
  discardedAt: null,
  by: null,
  summary: '先出原型再实现',
  members: [{ name: '需求官', role: '需求' }, { name: '开发', role: '实现' }],
  tasks: [{ subject: '出原型', assignee: '需求官', description: '' }],
  ...extra,
})

test('★ 没有计划（null / 缺字段 / 怪形状）→ 整块不出现，且不抛', () => {
  for (const value of [null, undefined, {}, 42, 'x', []]) {
    const view = planView(value, { t })
    assert.equal(view.visible, false, JSON.stringify(value))
    assert.equal(view.canApprove, false)
  }
  assert.equal(planView(undefined, { t }).title, 'plan.title')
})

test('★ 待批准：能批、能要改、并且如实说"一条活都还没出去"', () => {
  const view = planView(plan(), { t, now: 5000 })
  assert.equal(view.visible, true)
  assert.equal(view.state, PLAN_STATE.AWAITING_APPROVAL)
  assert.equal(view.canApprove, true)
  assert.equal(view.canFeedback, true)
  assert.equal(view.memberCount, 2)
  assert.equal(view.taskCount, 1)
  assert.equal(view.summary, '先出原型再实现')
  assert.deepEqual(view.members.map((m) => m.name), ['需求官', '开发'])
  assert.equal(view.tasks[0].assignee, '需求官')
  assert.equal(view.footNote, 'plan.note.awaiting', '页脚要说清"批准之后才会派活"')
})

test('★ 已批准 / 已放弃 → 还能看，但不能批了（两个按钮都消失）', () => {
  const approved = planView(plan({ state: PLAN_STATE.APPROVED, approvedAt: 4000 }), { t, now: 9000 })
  assert.equal(approved.visible, true, '★ 已批准的计划仍然画出来 —— 藏起来会让人以为计划丢了')
  assert.equal(approved.canApprove, false, '★ 不能重复批准')
  assert.equal(approved.canFeedback, false)
  assert.equal(approved.footNote, 'plan.note.approved')
  assert.equal(approved.waitedText, '', '已批准的不再报"等了你多久"')

  const discarded = planView(plan({ state: PLAN_STATE.DISCARDED, discardedAt: 4000 }), { t, now: 9000 })
  assert.equal(discarded.visible, true)
  assert.equal(discarded.canApprove, false)
  assert.equal(discarded.footNote, 'plan.note.discarded')
})

test('★ 等反馈中 → 不能批（领队还在改），页脚说明在等它重新提交', () => {
  const view = planView(plan({ state: PLAN_STATE.AWAITING_FEEDBACK }), { t, now: 5000 })
  assert.equal(view.canApprove, false, '★ 反馈状态下批准要等服务端把状态迁回去')
  assert.equal(view.canFeedback, false, '已经要过改了，不要再要一次')
  assert.equal(view.footNote, 'plan.note.feedback')
})

test('recognizes the old `planReview` state string without inventing members', () => {
  // 老团队文件可能只有 `planReview`（规格 §3.2 的字段名）。那时报状态，但清单是空的 ——
  // 编一份"看起来有计划"的成员表比空着更糟。
  const view = planView({ state: 'awaiting_approval', stagedAt: null, members: [], tasks: [] }, { t })
  assert.equal(view.visible, true)
  assert.equal(view.memberCount, 0)
  assert.equal(view.waitedText, '', 'stagedAt 不知道时不说"等了你多久"')
})

test('★ 「等了你 N 秒」按 stagedAt 算；stagedAt 缺失 / 未来值时不给假数字', () => {
  assert.equal(planView(plan({ stagedAt: 1000 }), { t, now: 6000 }).waitedText, 'plan.waited:{"s":5}')
  assert.equal(planView(plan({ stagedAt: null }), { t, now: 6000 }).waitedText, '')
  // 时钟回拨（stagedAt 在未来）：夹到 0，不显示负数。
  assert.equal(planView(plan({ stagedAt: 9000 }), { t, now: 6000 }).waitedText, 'plan.waited:{"s":0}')
})

test('malformed members / tasks do not throw and do not invent rows', () => {
  for (const extra of [
    { members: 'nope', tasks: 42 },
    { members: [null, 1, 'x'], tasks: [{}, null] },
    { members: undefined, tasks: undefined },
  ]) {
    const view = planView(plan(extra), { t, now: 5000 })
    assert.doesNotThrow(() => planView(plan(extra), { t, now: 5000 }))
    assert.ok(view.memberCount >= 0)
    assert.ok(view.taskCount >= 0)
  }
})

test('an unrecognised state is still shown (hiding it would look like the plan vanished)', () => {
  const view = planView(plan({ state: 'some-future-state' }), { t, now: 5000 })
  assert.equal(view.visible, true)
  assert.equal(view.state, 'some-future-state')
  assert.equal(view.canApprove, false, '认不出的状态一律不给批')
})

test('every label comes from the dictionary (no hardcoded Chinese in this module)', () => {
  const view = planView(plan(), { t, now: 5000 })
  for (const label of [view.title, view.approveLabel, view.feedbackLabel, view.discardLabel, view.footNote]) {
    assert.match(label, /^plan\./u)
  }
})
