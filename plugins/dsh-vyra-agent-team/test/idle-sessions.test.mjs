import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  DEFAULT_IDLE_MS,
  isTaskSession,
  pickReleasable,
  shouldReleaseSession,
} from '../lib/idle-sessions.js'

/**
 * 闲置会话释放（Q1 / R4）。
 *
 * ## 这个模块判错的代价是单向的
 *
 * 收掉一条**正在用**的会话 = 把用户看到的东西掐掉，且没有任何提示；漏收一条闲置会话 =
 * 多占一点内存。所以每一条"不该收"的理由都要有一条用例钉住，而"该收"只需要一条。
 *
 * 这里 7 条用例里 6 条在钉"不收"。
 */

const NOW = 1_800_000_000_000
const HOUR = 60 * 60 * 1000

/** 一条"足够老、可以收"的任务会话。 */
const stale = (extra = {}) => ({
  sessionId: 'agent-team-task-k_00000001',
  lastActiveAt: NOW - 2 * HOUR,
  now: NOW,
  openWork: false,
  blockedMember: false,
  ...extra,
})

test('★ 够老 + 没有开放的活 + 是任务会话 → 该收', () => {
  const verdict = shouldReleaseSession(stale())
  assert.equal(verdict.release, true)
  assert.equal(verdict.reason, 'idle')
  assert.equal(verdict.idleMs, 2 * HOUR)
})

test('★ 主对话会话永不释放（那是用户能看到的那条聊天记录）', () => {
  for (const sessionId of ['agent-team-t_1-a_2-old', 'session-1', 'agent-team-taskish', '']) {
    const verdict = shouldReleaseSession(stale({ sessionId }))
    assert.equal(verdict.release, false, `${sessionId} 不该被收`)
    assert.equal(verdict.reason, 'not-a-task-session')
  }
})

test('★ 还有未结算的 work → 绝不收（它可能正在跑）', () => {
  const verdict = shouldReleaseSession(stale({ openWork: true }))
  assert.equal(verdict.release, false)
  assert.equal(verdict.reason, 'has-open-work')
})

test('★ 成员被标 blocked / paused → 先留着（用户可能正要回来修）', () => {
  const verdict = shouldReleaseSession(stale({ blockedMember: true }))
  assert.equal(verdict.release, false)
  assert.equal(verdict.reason, 'member-blocked')
})

test('★ 拿不到"最后动静"就不猜（宁可少收）', () => {
  for (const lastActiveAt of [null, undefined, Number.NaN, 'yesterday']) {
    const verdict = shouldReleaseSession(stale({ lastActiveAt }))
    assert.equal(verdict.release, false, String(lastActiveAt))
    assert.equal(verdict.reason, 'no-activity-stamp')
  }
})

test('★ 还没到阈值 → 不收；时间戳在未来（时钟回拨）→ 也不收', () => {
  assert.equal(shouldReleaseSession(stale({ lastActiveAt: NOW - 60_000 })).reason, 'still-fresh')
  const future = shouldReleaseSession(stale({ lastActiveAt: NOW + HOUR }))
  assert.equal(future.release, false)
  assert.equal(future.reason, 'clock-skew')
})

test('★ 阈值可覆盖；默认是 30 分钟（Q1 的产品判断）', () => {
  assert.equal(DEFAULT_IDLE_MS, 30 * 60 * 1000)
  // 20 分钟：默认不收，但把阈值降到 10 分钟就该收。
  const twentyMin = NOW - 20 * 60 * 1000
  assert.equal(shouldReleaseSession(stale({ lastActiveAt: twentyMin })).release, false)
  assert.equal(shouldReleaseSession(stale({ lastActiveAt: twentyMin, idleMs: 10 * 60 * 1000 })).release, true)
})

test('pickReleasable：该收的进去、不该收的带理由留在 kept', () => {
  const { release, kept } = pickReleasable([
    stale({ sessionId: 'agent-team-task-k_a' }),
    stale({ sessionId: 'agent-team-task-k_b', openWork: true }),
    stale({ sessionId: 's_foreground' }),
    stale({ sessionId: 'agent-team-task-k_c', lastActiveAt: NOW - 1000 }),
    null,
    'nonsense',
  ], { now: NOW })
  assert.deepEqual(release.map((item) => item.sessionId), ['agent-team-task-k_a'])
  assert.deepEqual(kept.map((item) => item.reason).sort(), ['has-open-work', 'not-a-task-session', 'still-fresh'])
})

test('isTaskSession：只认前缀，且要不是空串', () => {
  assert.equal(isTaskSession('agent-team-task-k_1'), true)
  assert.equal(isTaskSession('agent-team-t_1-a_2'), false)
  assert.equal(isTaskSession(''), false)
  assert.equal(isTaskSession(null), false)
  assert.equal(isTaskSession(42), false)
})

test('畸形输入不抛错', () => {
  assert.equal(shouldReleaseSession(null).release, false)
  assert.equal(shouldReleaseSession(undefined).release, false)
  assert.equal(shouldReleaseSession('x').release, false)
  assert.deepEqual(pickReleasable(null), { release: [], kept: [] })
  assert.deepEqual(pickReleasable(42), { release: [], kept: [] })
})
