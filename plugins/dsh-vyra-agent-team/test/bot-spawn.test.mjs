/**
 * M2 · 任务会话生成（`lib/bot/spawn.js`）与回执判活（`lib/bot/mail.js`）的测试。
 *
 * ## 要钉住的东西
 *
 * **spawn**
 * 1. **一条任务一条会话**：两次 spawn 得到两个不同 sessionId（这是"并发"的物理前提）。
 * 2. **会话 id 自带任务号**：`agent-team-task-<taskId>`，于是身份第一轮就查得出来。
 * 3. **不复用**：即便名册里那个成员已有 `sessionId`，也新建（`forceNew`）。
 * 4. **失败要说清楚**：宿主没有 `agents.create` → `no-host`，不假装成功。
 *
 * **mail**
 * 5. **同代 + 在跑 → 成立**；**换代 / 已结算 / 不存在 → 不成立**。
 *    这是"Bot 被叫醒去做一件已经没了的事"的唯一防线。
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { isCurrentDelivery, deliveryHeader } from '../lib/bot/mail.js'
import { SESSION_PREFIX, spawnTaskSession, taskSessionIdFor, taskIdFromSessionId } from '../lib/bot/spawn.js'

const TIMEOUT_MS = 5000

// ===========================================================================
// 会话 id 的命名（纯函数）
// ===========================================================================

describe('spawn：会话 id 的命名', () => {
  test('★ id 带任务号，且能反查回来', () => {
    const id = taskSessionIdFor('k_00000001')
    assert.equal(id, `${SESSION_PREFIX}k_00000001`)
    assert.equal(taskIdFromSessionId(id), 'k_00000001')
  })

  test('不是本插件命名的会话 → undefined（不猜）', () => {
    assert.equal(taskIdFromSessionId('session-1'), undefined)
    assert.equal(taskIdFromSessionId(''), undefined)
    assert.equal(taskIdFromSessionId(undefined), undefined)
    assert.equal(taskIdFromSessionId(SESSION_PREFIX), undefined, '只有前缀、没有任务号 → 不认')
  })

  test('幂等：已经是这个形状的不再加工', () => {
    const once = taskSessionIdFor('k_1')
    assert.equal(taskSessionIdFor(once), once)
  })
})

// ===========================================================================
// spawnTaskSession（假 rt）
// ===========================================================================

/** 一个会记账的假 rt：`materialize` 被替换成记录调用并返回可控结果。 */
function fakeRt({ result } = {}) {
  const calls = []
  return {
    calls,
    readTeam: async (teamId) => ({ id: teamId, agents: { a_00000001: { id: 'a_00000001', name: 'Bob', persona: '你是 Bob。' } } }),
    mutateTeam: async () => undefined,
    writeTeam: async () => undefined,
    agents: { create: async () => ({ agent: { id: 'session-x' } }) },
    __spawnCalls: calls,
    __setSpawnResult(next) { this.__result = next },
    ...(result === undefined ? {} : { __result: result }),
  }
}

describe('spawn：一条任务一条会话', () => {
  test('★ 两次 spawn 得到两个不同的会话 id（不同任务）', { timeout: TIMEOUT_MS }, async () => {
    const rt = fakeRt()
    const seen = []
    const fakeMaterialize = (_teamId, _agentId, options) => {
      seen.push(options.sessionId)
      return { ok: true, sessionId: options.sessionId }
    }
    const a = await spawnTaskSession(rt, { teamId: 't_1', agentId: 'a_00000001', task: { id: 'k_a' }, __materialize: fakeMaterialize })
    const b = await spawnTaskSession(rt, { teamId: 't_1', agentId: 'a_00000001', task: { id: 'k_b' }, __materialize: fakeMaterialize })
    assert.equal(a.ok, true, JSON.stringify(a))
    assert.equal(b.ok, true, JSON.stringify(b))
    assert.notEqual(a.sessionId, b.sessionId, '★ 两条任务必须是两条会话')
    assert.equal(a.sessionId, `${SESSION_PREFIX}k_a`)
    assert.equal(b.sessionId, `${SESSION_PREFIX}k_b`)
    assert.deepEqual(seen, [`${SESSION_PREFIX}k_a`, `${SESSION_PREFIX}k_b`])
  })

  test('★ 新建的会话 id 能从里面反查出任务号（身份第一轮可用）', { timeout: TIMEOUT_MS }, async () => {
    const rt = fakeRt()
    const result = await spawnTaskSession(rt, {
      teamId: 't_1', agentId: 'a_00000001', task: { id: 'k_x' },
      __materialize: (_t, _a, options) => ({ ok: true, sessionId: options.sessionId }),
    })
    assert.equal(taskIdFromSessionId(result.sessionId), 'k_x')
  })

  test('★ 传的是 forceNew：不会复用成员已有的会话', { timeout: TIMEOUT_MS }, async () => {
    const rt = fakeRt()
    // 用真实的 materialize 路径验证选项被透传：这里只断言"我们传了 forceNew"
    const captured = []
    const spy = { ...rt, __materialize: (teamId, agentId, options) => { captured.push({ teamId, agentId, options }); return { ok: true, sessionId: options.sessionId } } }
    await spawnTaskSession(spy, { teamId: 't_1', agentId: 'a_00000001', task: { id: 'k_a' }, __materialize: spy.__materialize })
    assert.equal(captured.length, 1)
    assert.equal(captured[0].options.forceNew, true, '★ 必须强制新建')
    assert.equal(captured[0].options.sessionId, `${SESSION_PREFIX}k_a`)
  })

  test('缺 task.id → 拒绝 invalid，不建会话', { timeout: TIMEOUT_MS }, async () => {
    const rt = fakeRt()
    const result = await spawnTaskSession(rt, { teamId: 't_1', agentId: 'a_00000001', task: {} })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'invalid')
  })

  test('缺 teamId / agentId → 拒绝 invalid', { timeout: TIMEOUT_MS }, async () => {
    const rt = fakeRt()
    assert.equal((await spawnTaskSession(rt, { agentId: 'a_1', task: { id: 'k_1' } })).code, 'invalid')
    assert.equal((await spawnTaskSession(rt, { teamId: 't_1', task: { id: 'k_1' } })).code, 'invalid')
  })
})

// ===========================================================================
// mail：回执判活
// ===========================================================================

describe('mail：回执是不是还该投', () => {
  const active = { id: 'k_1', status: 'in_progress', attemptId: 'att_1' }

  test('★ 同代 + 在跑 → 成立', () => {
    assert.equal(isCurrentDelivery(active, { attemptId: 'att_1' }), true)
  })

  test('★ 换代 → 不成立（这条活已经被重新派过了）', () => {
    assert.equal(isCurrentDelivery(active, { attemptId: 'att_old' }), false)
  })

  test('★ 已结算 → 不成立（这条活做完了，别再叫醒人去做）', () => {
    for (const status of ['completed', 'failed', 'cancelled']) {
      assert.equal(isCurrentDelivery({ ...active, status }, { attemptId: 'att_1' }), false, `status=${status}`)
    }
  })

  test('★ 任务不存在 → 不成立', () => {
    assert.equal(isCurrentDelivery(undefined, { attemptId: 'att_1' }), false)
    assert.equal(isCurrentDelivery(null, { attemptId: 'att_1' }), false)
  })

  test('claimed 也成立（投递中，还没确认）', () => {
    assert.equal(isCurrentDelivery({ ...active, status: 'claimed' }, { attemptId: 'att_1' }), true)
  })

  test('任务没有 attemptId、回执也没有 → 成立（都不是代号化派单）', () => {
    assert.equal(isCurrentDelivery({ id: 'k_1', status: 'in_progress', attemptId: null }, { attemptId: undefined }), true)
  })
})

describe('mail：溯源头', () => {
  test('★ 正文带上任务号与代次，便于模型认出"这是哪件事"', () => {
    const header = deliveryHeader({ taskId: 'k_00000001', attemptId: 'att_91c' })
    assert.match(header, /k_00000001/u)
    assert.match(header, /att_91c/u)
  })

  test('没有代次时只写任务号', () => {
    const header = deliveryHeader({ taskId: 'k_1' })
    assert.match(header, /k_1/u)
    assert.equal(header.includes('att_'), false)
  })
})
// ===========================================================================
// 会话名字 = Agent 名 + 任务名（用户 2026-12-04）
// ===========================================================================

describe('spawn：任务会话的名字 = Agent 名 + 任务名', () => {
  test('★ 会话 id 里带可读的名字哈希，且能反查任务号', () => {
    const id = taskSessionIdFor('k_00000001', { agentName: '架构师', subject: '拆接口' })
    assert.match(id, /^agent-team-task-k_00000001-[0-9a-f]{8}$/u, `实际 ${id}`)
    assert.equal(taskIdFromSessionId(id), 'k_00000001')
  })

  test('★ 同一个名字 → 同一个 id（重试不会每试一次就建一条新会话）', () => {
    const label = { agentName: '架构师', subject: '拆接口' }
    assert.equal(taskSessionIdFor('k_1', label), taskSessionIdFor('k_1', { ...label }))
  })

  test('★ 名字不同 → 哈希不同（两个人领同一条活，会话名不该一样）', () => {
    const a = taskSessionIdFor('k_1', { agentName: '架构师', subject: '拆接口' })
    const b = taskSessionIdFor('k_1', { agentName: '开发', subject: '拆接口' })
    assert.notEqual(a, b)
  })

  test('没给名字 → 老形状（不带哈希），反查照样成立', () => {
    assert.equal(taskSessionIdFor('k_1'), `${SESSION_PREFIX}k_1`)
    assert.equal(taskIdFromSessionId(`${SESSION_PREFIX}k_1`), 'k_1')
  })

  test('spawnTaskSession 把 agentName / subject 带进会话名，并要求 keepSession', { timeout: TIMEOUT_MS }, async () => {
    const captured = []
    const rt = fakeRt()
    const result = await spawnTaskSession(rt, {
      teamId: 't_1',
      agentId: 'a_00000001',
      agentName: '架构师',
      task: { id: 'k_a', subject: '拆接口' },
      __materialize: (_t, _a, options) => {
        captured.push(options)
        return { ok: true, sessionId: options.sessionId, handle: { agent: { id: options.sessionId } } }
      },
    })
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.match(captured[0].sessionId, /^agent-team-task-k_a-[0-9a-f]{8}$/u, '名字进了会话 id')
    assert.equal(captured[0].keepSession, true, '★ 任务会话不许覆盖成员的前台会话')
    assert.equal(result.handle?.agent?.id, captured[0].sessionId, 'create 交回的 handle 原样带回来')
  })
})
