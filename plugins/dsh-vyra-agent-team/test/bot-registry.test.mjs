/**
 * M1 · 逻辑地址（`lib/bot/address.js`）与注册表的测试。
 *
 * ## 要钉住的东西
 *
 * 1. **地址往返**：构造 → 解析 → 拿回同一个对象。
 * 2. **畸形输入一律 undefined**，不抛。
 * 3. **`ownerOf` 照答已结算的任务**（I-3b），`deliveryTargetOf` 对它回 undefined（I-3）。
 * 4. **`ownerOf` 必带 `teamId` 与 `isLead`**（评审 IB-1：`lead.js:305` 硬校验）。
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { foregroundAddress, parseAddress, taskAddress } from '../lib/bot/address.js'
import { createRegistry } from '../lib/bot/registry.js'

const TIMEOUT_MS = 5000

describe('address：构造与解析', () => {
  test('foreground 往返', () => {
    const address = foregroundAddress('b_00000001')
    assert.equal(address, 'foreground:b_00000001')
    assert.deepEqual(parseAddress(address), { kind: 'foreground', botId: 'b_00000001' })
  })

  test('task 往返', () => {
    const address = taskAddress('k_00000001')
    assert.equal(address, 'task:k_00000001')
    assert.deepEqual(parseAddress(address), { kind: 'task', taskId: 'k_00000001' })
  })

  test('taskAddress 幂等：已带前缀不再加（DS-BOT 同款防御）', () => {
    assert.equal(taskAddress('task:k_1'), 'task:k_1')
    assert.equal(taskAddress(taskAddress('k_1')), 'task:k_1')
  })

  test('畸形输入一律 undefined，不抛', () => {
    for (const bad of [undefined, null, '', 'foreground:', 'task:', 'room:x:y', 42, {}, []]) {
      assert.equal(parseAddress(bad), undefined, `应拒 ${JSON.stringify(bad)}`)
    }
    assert.equal(foregroundAddress(''), undefined)
    assert.equal(taskAddress(''), undefined)
  })
})

// ---------------------------------------------------------------------------

/** 一个最小但真实形状的索引输入。 */
function fixture() {
  const teams = [
    { id: 't_00000001', leadBotId: 'b_00000001', botIds: ['b_00000001', 'b_00000002'] },
  ]
  const bots = [
    { id: 'b_00000001', name: 'Lead', isDefault: true, teamIds: ['t_00000001'], foregroundSessionId: 's_lead', foregroundSegments: [{ sessionId: 's_lead_old' }] },
    { id: 'b_00000002', name: 'Bob', isDefault: false, teamIds: ['t_00000001'], foregroundSessionId: 's_bob', foregroundSegments: [] },
  ]
  const tasks = [
    // 活跃任务
    { id: 'k_active', teamId: 't_00000001', botId: 'b_00000002', sessionId: 's_task_active', status: 'in_progress', segments: [] },
    // 已结算任务（带一段搬家历史）
    { id: 'k_done', teamId: 't_00000001', botId: 'b_00000002', sessionId: 's_task_done', status: 'completed', segments: [{ sessionId: 's_task_done_old' }] },
    // 无主任务
    { id: 'k_orphan', teamId: 't_00000001', botId: null, sessionId: null, status: 'pending', segments: [] },
  ]
  return { teams, bots, tasks }
}

function build() {
  const registry = createRegistry()
  registry.index(fixture())
  return registry
}

describe('registry.ownerOf：身份问句（照答已结算）', () => {
  test('★ 前台会话 → kind=foreground，带 teamId 与 isLead', { timeout: TIMEOUT_MS }, async () => {
    const { ownerOf } = build()
    const owner = ownerOf('s_lead')
    assert.equal(owner.kind, 'foreground')
    assert.equal(owner.botId, 'b_00000001')
    assert.equal(owner.teamId, 't_00000001', '★ lead.js:305 硬校验这个字段')
    assert.equal(owner.isLead, true, '★ requireLead 看这个')
    assert.equal(owner.settled, false)
  })

  test('★ 活跃任务会话 → kind=task，带 taskId / teamId / isLead', { timeout: TIMEOUT_MS }, async () => {
    const { ownerOf } = build()
    const owner = ownerOf('s_task_active')
    assert.equal(owner.kind, 'task')
    assert.equal(owner.taskId, 'k_active')
    assert.equal(owner.botId, 'b_00000002')
    assert.equal(owner.teamId, 't_00000001')
    assert.equal(owner.isLead, false)
    assert.equal(owner.settled, false)
  })

  test('★ 已结算的任务会话：ownerOf 仍然答得出（I-3b）', { timeout: TIMEOUT_MS }, async () => {
    const { ownerOf } = build()
    const owner = ownerOf('s_task_done')
    assert.ok(owner !== undefined, '已结算不等于"不认识"：结算后的 team_update 还要用这条会话')
    assert.equal(owner.kind, 'task')
    assert.equal(owner.taskId, 'k_done')
    assert.equal(owner.botId, 'b_00000002')
    assert.equal(owner.settled, true)
  })

  test('★ 搬家前的旧会话：ownerOf 也答得出', { timeout: TIMEOUT_MS }, async () => {
    const { ownerOf } = build()
    assert.equal(ownerOf('s_task_done_old')?.taskId, 'k_done')
    assert.equal(ownerOf('s_lead_old')?.botId, 'b_00000001')
  })

  test('不认识的会话 → undefined', { timeout: TIMEOUT_MS }, async () => {
    const { ownerOf } = build()
    assert.equal(ownerOf('s_nobody'), undefined)
    assert.equal(ownerOf(undefined), undefined)
    assert.equal(ownerOf(''), undefined)
  })
})

describe('registry.deliveryTargetOf：投递问句（不回退）', () => {
  test('★ 活跃任务 → 它的会话', { timeout: TIMEOUT_MS }, async () => {
    const { deliveryTargetOf } = build()
    assert.equal(deliveryTargetOf({ kind: 'task', taskId: 'k_active' }), 's_task_active')
  })

  test('★ 已结算任务 → undefined（绝不回退到前台）', { timeout: TIMEOUT_MS }, async () => {
    const { deliveryTargetOf } = build()
    assert.equal(deliveryTargetOf({ kind: 'task', taskId: 'k_done' }), undefined,
      '★ 这是 I-3：往死掉的任务发消息不能落进 Bot 的私聊')
  })

  test('前台 → 该 Bot 当前的 foregroundSessionId（搬家后也答得对）', { timeout: TIMEOUT_MS }, async () => {
    const { deliveryTargetOf } = build()
    assert.equal(deliveryTargetOf({ kind: 'foreground', botId: 'b_00000001' }), 's_lead')
    assert.equal(deliveryTargetOf({ kind: 'foreground', botId: 'b_00000002' }), 's_bob')
  })

  test('不认识的任务 / Bot → undefined', { timeout: TIMEOUT_MS }, async () => {
    const { deliveryTargetOf } = build()
    assert.equal(deliveryTargetOf({ kind: 'task', taskId: 'k_nobody' }), undefined)
    assert.equal(deliveryTargetOf({ kind: 'foreground', botId: 'b_nobody' }), undefined)
    assert.equal(deliveryTargetOf(undefined), undefined)
  })
})

describe('registry：重建与一致性', () => {
  test('index 可重复调用，旧的条目不会残留', { timeout: TIMEOUT_MS }, async () => {
    const registry = createRegistry()
    registry.index(fixture())
    assert.ok(registry.ownerOf('s_task_active') !== undefined)
    registry.index({ teams: [], bots: [], tasks: [] })
    assert.equal(registry.ownerOf('s_task_active'), undefined)
  })

  test('无主任务（botId: null）不挂到任何 Bot 名下', { timeout: TIMEOUT_MS }, async () => {
    const { ownerOf } = build()
    // 它没有 sessionId，所以本来也查不到；这条钉的是"不会因为 botId 是 null 就崩"
    assert.equal(ownerOf(null), undefined)
  })
})