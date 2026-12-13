import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  OVERLAY_FORM,
  OVERLAY_FORMS,
  activityOf,
  normalizeForm,
  overlayVisible,
  ownerSessionOf,
  pillSummary,
  resolveForm,
} from '../lib/client/overlay-model.js'

/**
 * `shell.overlay` 活动面板的纯逻辑（P1 / 设计 §10.1）。
 *
 * 这一层唯一有陷阱的地方是 **owner session 门控**：`shell.overlay` 挂在根作用域、
 * 不随路由重挂，所以"属于哪条会话"必须自己判。判错的两种后果都很糟：
 * 显示别人的团队（用户点进去跳走当前工作），或者该显示的不显示（用户以为团队停了）。
 */

const t = (key, vars) => (vars === undefined ? key : `${key}:${JSON.stringify(vars)}`)

const CURRENT = 'agent-team-task-abc'

/** 一份最小快照：Lead + 一个成员 + 两条任务。 */
const snapOf = (extra = {}) => ({
  team: { id: 't_1', name: '团队', phase: 'running', halted: false, leadId: 'a_lead' },
  agents: [
    { id: 'a_lead', name: 'Lead', sessionId: CURRENT, status: 'working', activity: 'working', badge: 'working' },
    { id: 'a_dev', name: 'Dev', sessionId: 'agent-team-dev', status: 'idle', activity: 'idle', badge: 'pending' },
  ],
  tasks: [
    { id: 'k_1', assignee: 'a_lead', status: 'in_progress', state: 'running' },
    { id: 'k_2', assignee: 'a_dev', status: 'pending', state: 'open' },
  ],
  ...extra,
})

// ---------------------------------------------------------------------------
// owner session：判据与 claim.js 同源
// ---------------------------------------------------------------------------

test('★ ownerSessionOf：取 Lead 名册记录的 sessionId（与 claim.js 同一条判据）', () => {
  assert.equal(ownerSessionOf(snapOf()), CURRENT)
})

test('★ ownerSessionOf：没有 leadId / Lead 不在名册 / Lead 还没会话 → null（不猜）', () => {
  // 三种"读不出来"，都必须回 null —— 猜一个会让浮层显示到不相干的会话上。
  assert.equal(ownerSessionOf({ team: { id: 't' }, agents: [], tasks: [] }), null, '缺 leadId')
  assert.equal(ownerSessionOf({
    team: { leadId: 'a_gone' },
    agents: [{ id: 'a_other', sessionId: CURRENT }],
    tasks: [],
  }), null, 'Lead 不在名册')
  assert.equal(ownerSessionOf({
    team: { leadId: 'a_lead' },
    agents: [{ id: 'a_lead', sessionId: null }],
    tasks: [],
  }), null, 'Lead 还没认领会话')
  for (const bad of [null, undefined, 42, 'x', []]) {
    assert.equal(ownerSessionOf(bad), null, JSON.stringify(bad))
  }
})

test('★ ownerSessionOf 读的是 `agents`，不是 `members`（读错字段会让浮层永远不显示）', () => {
  // 快照里成员列表叫 `agents`（`snapshot.js`: `agents: members`）。`members` 只存在于 plan。
  const wrongField = { team: { leadId: 'a_lead' }, members: [{ id: 'a_lead', sessionId: CURRENT }], tasks: [] }
  assert.equal(ownerSessionOf(wrongField), null, '★ 只有 members 时读不出归属 —— 这正是真机曾经的 bug')
  assert.equal(ownerSessionOf(snapOf()), CURRENT, '有 agents 时才读得出')
})

// ---------------------------------------------------------------------------
// 门控：设计 §10.1 那个"必抄的坑"
// ---------------------------------------------------------------------------

test('★ 门控：属于当前会话 + 有活在跑 → 显示', () => {
  assert.deepEqual(overlayVisible({ snapshot: snapOf(), currentSessionId: CURRENT }), { visible: true, reason: 'ok' })
})

test('★ 门控：属于**另一条**会话 → 绝不显示（否则用户点它会跳走当前工作）', () => {
  const verdict = overlayVisible({ snapshot: snapOf(), currentSessionId: 'agent-team-other' })
  assert.equal(verdict.visible, false)
  assert.equal(verdict.reason, 'other-session')
})

test('★ 门控：会话 id 必须全等，不做前缀 / 大小写之类的"聪明"匹配', () => {
  // 会话 id 是身份。前缀匹配会让 `agent-team-task-abc` 的团队出现在 `agent-team-task-abcd` 上。
  for (const other of [CURRENT.toUpperCase(), CURRENT + 'd', CURRENT.slice(0, -1), ' ' + CURRENT]) {
    assert.equal(overlayVisible({ snapshot: snapOf(), currentSessionId: other }).visible, false, other)
  }
})

test('★ 已归档 → 不显示（归档就是"挪走"，再飘在屏幕上等于没归档）', () => {
  const verdict = overlayVisible({ snapshot: snapOf(), currentSessionId: CURRENT, archived: true })
  assert.equal(verdict.visible, false)
  assert.equal(verdict.reason, 'archived')
})

test('★ 一条活都没有 → 不显示（空团队飘着只会让人以为坏了）', () => {
  const idle = snapOf({
    agents: [{ id: 'a_lead', name: 'Lead', sessionId: CURRENT, activity: 'idle', status: 'idle' }],
    tasks: [{ id: 'k_1', assignee: 'a_lead', status: 'completed', state: 'completed' }],
  })
  const verdict = overlayVisible({ snapshot: idle, currentSessionId: CURRENT })
  assert.equal(verdict.visible, false)
  assert.equal(verdict.reason, 'idle')
})

test('★ 没有当前会话（用户还没打开任何会话）→ 不显示，且理由分得开', () => {
  for (const value of [null, undefined, '', 42]) {
    const verdict = overlayVisible({ snapshot: snapOf(), currentSessionId: value })
    assert.equal(verdict.visible, false)
    assert.equal(verdict.reason, 'no-current-session', JSON.stringify(value))
  }
})

test('归属读不出来的团队不显示（理由与"别的会话"分开，便于排查）', () => {
  const orphan = { team: { leadId: null }, agents: [], tasks: [{ id: 'k', assignee: 'a', status: 'in_progress' }] }
  assert.equal(overlayVisible({ snapshot: orphan, currentSessionId: CURRENT }).reason, 'unknown-owner')
})

test('门控对畸形输入不抛错', () => {
  for (const snapshot of [null, undefined, 42, 'x', [], {}]) {
    assert.doesNotThrow(() => overlayVisible({ snapshot, currentSessionId: CURRENT }))
    assert.equal(overlayVisible({ snapshot, currentSessionId: CURRENT }).visible, false)
  }
})

// ---------------------------------------------------------------------------
// 活动读数
// ---------------------------------------------------------------------------

test('★ activityOf：任务 in_progress 或活体 working，任一成立就算"在跑"', () => {
  // 两方可能一瞬间不同步：任务刚派下去活体还没转 working；活体转 idle 时任务还没结算。
  const activity = activityOf(snapOf())
  assert.equal(activity.running, 1, 'Lead 在跑（活体 working + 有 in_progress）')
  assert.equal(activity.queued, 1, 'Dev 有一条 pending')
  assert.equal(activity.total, 2)

  // 活体说在跑、任务还没开始 → 也算（宁可多显示一秒）。
  const liveOnly = activityOf({
    agents: [{ id: 'a', sessionId: 's', activity: 'working', status: 'working' }],
    tasks: [{ id: 'k', assignee: 'a', status: 'pending' }],
  })
  assert.equal(liveOnly.running, 1, '只有活体 working 也算在跑')

  // 任务在跑、活体说 idle（结算滞后）→ 也算。
  const taskOnly = activityOf({
    agents: [{ id: 'a', sessionId: 's', activity: 'idle', status: 'idle' }],
    tasks: [{ id: 'k', assignee: 'a', status: 'in_progress' }],
  })
  assert.equal(taskOnly.running, 1, '只有任务 in_progress 也算在跑')
})

test('★ activityOf：离队的人不算在跑（它名下残留任务不该让浮层一直亮着）', () => {
  const activity = activityOf({
    agents: [{ id: 'a', sessionId: 's', activity: 'working', status: 'removed' }],
    tasks: [{ id: 'k', assignee: 'a', status: 'in_progress' }],
  })
  assert.equal(activity.running, 0)
})

test('★ activityOf：members 只列有动静的人，且最多 6 个（浮层不是名册）', () => {
  const many = {
    agents: Array.from({ length: 20 }, (_, index) => ({
      id: `a_${index}`, sessionId: `s_${index}`, activity: 'working', status: 'working', badge: 'working',
    })),
    tasks: [],
  }
  const activity = activityOf(many)
  assert.equal(activity.running, 20, '数字要如实（20 个都在跑）')
  assert.equal(activity.members.length, 6, '但列表只列 6 个')
})

test('activityOf 对畸形输入不抛错，且给一份完整的零值', () => {
  for (const value of [null, undefined, 42, 'x', [], {}]) {
    const activity = activityOf(value)
    assert.deepEqual(
      { running: activity.running, queued: activity.queued, failed: activity.failed, total: activity.total },
      { running: 0, queued: 0, failed: 0, total: 0 },
    )
    assert.ok(Array.isArray(activity.members))
  }
})

// ---------------------------------------------------------------------------
// 三形态
// ---------------------------------------------------------------------------

test('★ normalizeForm：认不出的偏好回落到 docked（不是 pill）', () => {
  // 回落到 pill 会让一个坏掉的偏好值看起来像"功能没做"。默认就该是展开的。
  assert.equal(normalizeForm(OVERLAY_FORM.DOCKED), 'docked')
  assert.equal(normalizeForm(OVERLAY_FORM.PILL), 'pill')
  assert.equal(normalizeForm(OVERLAY_FORM.FLOATING), 'floating')
  for (const bad of [null, undefined, '', 'DOCKED', 'folded', 42, {}]) {
    assert.equal(normalizeForm(bad), OVERLAY_FORM.DOCKED, JSON.stringify(bad))
  }
  assert.deepEqual([...OVERLAY_FORMS], ['pill', 'docked', 'floating'])
})

test('★ resolveForm：用户收起过 → pill，有活动也不自动展开', () => {
  // 这是用户明确表达过的意图。自动展开等于跟用户顶着干。
  assert.equal(resolveForm({ collapsed: true, prefForm: 'docked' }), 'pill')
  assert.equal(resolveForm({ collapsed: true, moved: true, prefForm: 'floating' }), 'pill', '收起优先于拖动过')
})

test('★ resolveForm：拖动过 → floating（拖动本身就是"我要它在这儿"）', () => {
  assert.equal(resolveForm({ moved: true, prefForm: 'docked' }), 'floating')
  assert.equal(resolveForm({ moved: true }), 'floating')
})

test('resolveForm：既没收起也没拖动 → 用户选的形态，没选过就 docked', () => {
  assert.equal(resolveForm({ prefForm: 'floating' }), 'floating')
  assert.equal(resolveForm({}), 'docked')
  assert.equal(resolveForm(), 'docked')
  assert.equal(resolveForm({ prefForm: 'garbage' }), 'docked')
})

// ---------------------------------------------------------------------------
// 药丸文案
// ---------------------------------------------------------------------------

test('★ pillSummary：有失败先报失败（那是用户唯一可能动手的信号）', () => {
  const failed = snapOf({ tasks: [{ id: 'k', assignee: 'a_lead', status: 'failed' }] })
  const summary = pillSummary(failed, { t })
  assert.equal(summary.tone, 'error')
  assert.equal(summary.failed, 1)
  assert.match(summary.text, /^overlay\.pill\.failed/u)
})

test('★ pillSummary：在跑就报数字；都闲就报空闲', () => {
  assert.equal(pillSummary(snapOf(), { t }).tone, 'active')
  assert.match(pillSummary(snapOf(), { t }).text, /^overlay\.pill\.running/u)

  const idle = { agents: [], tasks: [] }
  assert.equal(pillSummary(idle, { t }).tone, 'idle')
  assert.equal(pillSummary(idle, { t }).text, 'overlay.pill.idle')
})

test('pillSummary 对畸形输入不抛错', () => {
  for (const value of [null, undefined, 42, 'x', []]) {
    assert.doesNotThrow(() => pillSummary(value, { t }))
    assert.equal(pillSummary(value, { t }).tone, 'idle')
  }
})
