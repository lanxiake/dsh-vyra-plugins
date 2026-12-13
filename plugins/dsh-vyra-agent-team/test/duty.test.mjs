/**
 * 常驻岗位（2026-12-11 用户要求）：让成员在没有用户消息时也持续工作。
 *
 * ## 用户原话
 *
 * > 设计里面是都是常驻的 AGENT…比如我专门用一个 AGENT 来管理闲鱼客服插件，
 * > 它可以一直工作替我管理闲鱼，也可以随时接收我的消息，执行任务，
 * > 还可以自行发送消息给我，和我交流
 *
 * ## 这个文件钉什么
 *
 * 主要是**三道闸**。少任何一道都会出真问题，而且都是烧钱的那种：
 *
 * | 闸 | 少了它会发生什么 |
 * |---|---|
 * | 只在 `idle` 时叫醒 | 上一次巡检没跑完又叫一次 → 两个 turn 并行，上下文互相踩 |
 * | `blocked` / `paused` 不叫醒 | 熔断的成员被每 5 分钟叫一次、每次失败烧钱，且永远好不了 |
 * | staged / 只读不跑 | 没批准的团队自己在跑活；只读窗口写盘失败 |
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  DEFAULT_DUTY_EVERY_MS,
  MAX_DUTY_EVERY_MS,
  MIN_DUTY_EVERY_MS,
  dueMembers,
  dutyMessage,
  normalizeDuty,
  shouldWake,
} from '../lib/duty.js'

const idleAgent = (duty = { prompt: '检查闲鱼新订单' }) => ({ id: 'a_1', name: '闲鱼管家', status: 'idle', duty })
const DUTY = normalizeDuty({ prompt: '检查闲鱼新订单' })

// ---------------------------------------------------------------------------
// normalizeDuty
// ---------------------------------------------------------------------------

test('字符串形态视为"有个岗位"（用户手写名册时最容易只给一句任务）', () => {
  const duty = normalizeDuty('检查闲鱼新订单')
  assert.equal(duty.everyMs, DEFAULT_DUTY_EVERY_MS)
  assert.equal(duty.prompt, '检查闲鱼新订单')
  assert.equal(duty.quiet, true, '默认安静：没事不要说话')
})

test('★ 没有 prompt 的 duty 一律无效（叫醒了它也不知道干什么，白烧一次）', () => {
  for (const bad of [null, undefined, false, '', '   ', {}, { every: 60000 }, { prompt: '' }, { prompt: '  ' }]) {
    assert.equal(normalizeDuty(bad), null, `${JSON.stringify(bad)} 应当判无效`)
  }
})

test('间隔夹到 [1 分钟, 24 小时]：太密是烧钱机器，太疏就不叫"在岗"', () => {
  assert.equal(normalizeDuty({ prompt: 'x', everyMs: 1 }).everyMs, MIN_DUTY_EVERY_MS)
  assert.equal(normalizeDuty({ prompt: 'x', every: 1 }).everyMs, MIN_DUTY_EVERY_MS)
  assert.equal(normalizeDuty({ prompt: 'x', everyMs: 999 * 60 * 60 * 1000 }).everyMs, MAX_DUTY_EVERY_MS)
  assert.equal(normalizeDuty({ prompt: 'x', everyMs: 10 * 60 * 1000 }).everyMs, 10 * 60 * 1000)
})

test('quiet 可以显式关掉（"我就是要它定期汇报"）', () => {
  assert.equal(normalizeDuty({ prompt: 'x', quiet: false }).quiet, false)
  assert.equal(normalizeDuty({ prompt: 'x' }).quiet, true)
})

// ---------------------------------------------------------------------------
// shouldWake —— 三道闸
// ---------------------------------------------------------------------------

test('★ 闸一：只有 idle 才叫醒（否则上一轮还没跑完就再叫，两个 turn 并行）', () => {
  const now = 1_000_000
  for (const status of ['working', 'removed']) {
    const verdict = shouldWake({ agent: { ...idleAgent(), status }, duty: DUTY, lastBeatAt: null, now })
    assert.equal(verdict.wake, false, `status=${status} 不该被叫醒`)
  }
  assert.equal(shouldWake({ agent: idleAgent(), duty: DUTY, lastBeatAt: null, now }).wake, true)
})

test('★ 闸二：blocked / paused / stopping 一律不叫醒（否则反复失败反复烧钱）', () => {
  const now = 1_000_000
  const blocked = { ...idleAgent(), blocked: { reason: 'tool-loop', by: 'tool-loop-breaker' } }
  const paused = { ...idleAgent(), paused: { reason: 'user' } }
  const stopping = { ...idleAgent(), stopping: true }
  for (const [label, agent] of [['blocked', blocked], ['paused', paused], ['stopping', stopping]]) {
    const verdict = shouldWake({ agent, duty: DUTY, lastBeatAt: null, now })
    assert.equal(verdict.wake, false, `${label} 不该被叫醒`)
    assert.match(verdict.reason, new RegExp(label === 'stopping' ? 'stopping' : label, 'u'))
  }
})

test('★ 闸三：staged 团队与只读窗口都不跑', () => {
  const now = 1_000_000
  const staged = shouldWake({ agent: idleAgent(), duty: DUTY, lastBeatAt: null, now, team: { phase: 'staged' } })
  assert.equal(staged.wake, false)
  assert.equal(staged.reason, 'team-staged')

  const readOnly = shouldWake({ agent: idleAgent(), duty: DUTY, lastBeatAt: null, now, team: { phase: 'running', readOnly: true } })
  assert.equal(readOnly.wake, false)
  assert.equal(readOnly.reason, 'read-only')
})

test('节拍：没到点不叫；到点叫；从没跑过立刻算到期', () => {
  const now = 1_000_000
  const every = 5 * 60 * 1000
  const duty = normalizeDuty({ prompt: 'x', everyMs: every })

  assert.equal(shouldWake({ agent: idleAgent(), duty, lastBeatAt: now - every + 1000, now }).wake, false, '差 1 秒不叫')
  assert.equal(shouldWake({ agent: idleAgent(), duty, lastBeatAt: now - every, now }).wake, true, '正好到点叫')
  assert.equal(shouldWake({ agent: idleAgent(), duty, lastBeatAt: null, now }).wake, true, '从没跑过 → 立刻到期')
})

test('没有 duty 的成员永远不会被叫醒（被动待命是默认状态）', () => {
  const verdict = shouldWake({ agent: { ...idleAgent(), duty: null }, duty: null, lastBeatAt: null, now: 1 })
  assert.equal(verdict.wake, false)
  assert.equal(verdict.reason, 'no-duty')
})

// ---------------------------------------------------------------------------
// dueMembers
// ---------------------------------------------------------------------------

test('dueMembers 只挑出到期的岗位，并带上归一后的 duty', () => {
  const now = 10 * 60 * 1000
  const team = {
    phase: 'running',
    agents: {
      a_1: { id: 'a_1', name: '闲鱼管家', status: 'idle', duty: { prompt: '看订单', everyMs: 5 * 60 * 1000 } },
      a_2: { id: 'a_2', name: '闲职', status: 'idle', duty: null },
      a_3: { id: 'a_3', name: '忙人', status: 'working', duty: { prompt: '看订单' } },
      a_4: { id: 'a_4', name: '慢岗', status: 'idle', duty: { prompt: '看订单', everyMs: 60 * 60 * 1000 } },
    },
  }
  const lastBeat = { a_4: now }  // 刚跑过，没到点
  const due = dueMembers({ team, now, lastBeat })
  assert.deepEqual(due.map((d) => d.agentId), ['a_1'])
  assert.equal(due[0].name, '闲鱼管家')
  assert.equal(due[0].duty.prompt, '看订单')
})

test('dueMembers 在只读窗口返回空（不写盘也就没活可干）', () => {
  const team = { phase: 'running', agents: { a_1: { status: 'idle', duty: { prompt: 'x' } } } }
  assert.deepEqual(dueMembers({ team, now: 1, lastBeat: {}, readOnly: true }), [])
})

test('dueMembers 容忍畸形名册（字段缺失、非对象成员）', () => {
  for (const team of [null, undefined, {}, { agents: null }, { agents: { a_1: null, a_2: 'x' } }]) {
    assert.doesNotThrow(() => dueMembers({ team, now: 1, lastBeat: {}, readOnly: false }))
  }
  assert.deepEqual(dueMembers({ team: null, now: 1, lastBeat: {} }), [])
})

// ---------------------------------------------------------------------------
// dutyMessage
// ---------------------------------------------------------------------------

test('★ 心跳正文必须写明"没事就别说话"（否则每 5 分钟多一条"我在，一切正常"）', () => {
  const text = dutyMessage(DUTY, { teamName: '智能团队' })
  assert.match(text, /常驻巡检/u)
  assert.match(text, /智能团队/u)
  assert.match(text, /检查闲鱼新订单/u, '要把岗位职责原样带进去')
  assert.match(text, /不要说话|沉默/u, '★ quiet 时必须明确允许沉默')
  assert.match(text, /team_post/u, '有事时要说清往哪说')
})

test('quiet=false 时反过来要求汇报', () => {
  const duty = normalizeDuty({ prompt: '巡检', quiet: false })
  const text = dutyMessage(duty)
  assert.match(text, /汇报/u)
  assert.doesNotMatch(text, /不要说话/u)
})

test('心跳正文告诉它 IM 主动通知的入口（用户要在聊天软件里收到）', () => {
  const text = dutyMessage(DUTY)
  assert.match(text, /dsh_im_send_message/u)
  assert.match(text, /只有真正需要|只用于真正需要/u, '要写明"别为证明自己在跑而发消息"')
})

test('间隔会换算成分钟写进正文（让模型知道自己多久醒一次）', () => {
  assert.match(dutyMessage(normalizeDuty({ prompt: 'x', everyMs: 5 * 60 * 1000 })), /每 5 分钟/u)
  assert.match(dutyMessage(normalizeDuty({ prompt: 'x', everyMs: 60 * 60 * 1000 })), /每 60 分钟/u)
})
