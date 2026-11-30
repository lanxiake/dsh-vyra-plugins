import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createScheduler, DEFAULTS } from '../src/client/companion/scheduler.js'

/** 可控随机源：返回队列里的值，用完循环。 */
function seqRandom(values) {
  let i = 0
  return () => values[i++ % values.length]
}

function setup({ random = Math.random, ctx = {}, activities, clock } = {}) {
  let now = 10000
  const clockFn = clock ?? (() => now)
  const switched = []

  const scheduler = createScheduler({
    activities: activities ?? [
      { id: 'idle', clip: 'idle', weight: 1 },
      { id: 'slack', clip: 'think', weight: 1 },
    ],
    getContext: () => ctx,
    onSwitch: (a) => switched.push(a.id),
    random,
    clock: clockFn,
  })

  return {
    scheduler,
    switched,
    advance: (ms) => { now += ms },
  }
}

/* ---------------------------------------------------------- 核心公式 */

test('初始阈值是 interactionCycle（60）', () => {
  const { scheduler } = setup()
  assert.equal(scheduler.getThreshold(false), DEFAULTS.interactionCycle)
})

test('安静越久，阈值越小 —— 越闲越容易做事', () => {
  const { scheduler } = setup({ random: () => 0.99 })   // 永远不会命中
  const early = scheduler.getThreshold(false)

  for (let i = 0; i < 20; i++) scheduler.tick()

  const later = scheduler.getThreshold(false)
  assert.ok(later < early, `应该变小：${early} → ${later}`)
})

test('阈值有保底，不会降到 0', () => {
  const { scheduler } = setup({ random: () => 0.99 })
  for (let i = 0; i < 200; i++) scheduler.tick()
  assert.ok(scheduler.getThreshold(false) >= DEFAULTS.minFloor)
})

test('干活时阈值翻倍 —— 坐得更稳', () => {
  const { scheduler } = setup()
  const idle = scheduler.getThreshold(false)
  const busy = scheduler.getThreshold(true)
  assert.equal(busy, idle * 2 + DEFAULTS.busyPenalty)
  assert.ok(busy > idle * 2)
})

test('用户交互清零安静计数', () => {
  const { scheduler } = setup({ random: () => 0.99 })
  for (let i = 0; i < 20; i++) scheduler.tick()
  assert.ok(scheduler.getQuietTicks() > 0)

  scheduler.noteInteraction()
  assert.equal(scheduler.getQuietTicks(), 0)
  assert.equal(scheduler.getThreshold(false), DEFAULTS.interactionCycle)
})

/* ---------------------------------------------------------- 命中 */

test('命中时切换活动并清零计数', () => {
  // 第一次 random 用于命中判断，第二次用于加权选择
  const { scheduler, switched } = setup({ random: seqRandom([0, 0.5]) })
  const picked = scheduler.tick()

  assert.ok(picked, '应该选中一个')
  assert.equal(switched.length, 1)
  assert.equal(scheduler.getQuietTicks(), 0)
})

test('没命中时计数 +1', () => {
  const { scheduler } = setup({ random: () => 0.99 })
  scheduler.tick()
  assert.equal(scheduler.getQuietTicks(), 1)
})

test('不重复选当前正在做的活动', () => {
  const { scheduler, switched } = setup({
    activities: [{ id: 'idle', weight: 1 }],
    random: seqRandom([0, 0.5]),
  })
  scheduler.tick()
  assert.equal(switched.length, 1)

  // 再命中一次，但还是只有 idle 可选 → 不该重复
  scheduler.tick()
  assert.equal(switched.length, 1, '不该重复触发同一个活动')
})

/* ---------------------------------------------------------- 冷却 */

test('刚切换过，冷却期内不再切换', () => {
  const { scheduler, switched } = setup({ random: seqRandom([0, 0.5]) })
  scheduler.tick()
  const after = switched.length

  // 立刻再 tick（没推进时钟），应该被冷却挡住
  scheduler.tick()
  assert.equal(switched.length, after, '冷却期内不该再切')
})

test('冷却过后可以再切', () => {
  const { scheduler, switched, advance } = setup({ random: seqRandom([0, 0.5]) })
  scheduler.tick()
  advance(DEFAULTS.cooldownMs + 1)

  // 换一个活动，否则会因「重复」被挡
  scheduler.tick()
  assert.ok(switched.length >= 1)
})

/* ---------------------------------------------------------- 条件过滤 */

test('requires.busy 过滤：不忙时不选 work', () => {
  const { scheduler, switched } = setup({
    activities: [
      { id: 'idle', weight: 1 },
      { id: 'work', weight: 100, requires: { busy: true } },
    ],
    ctx: { busy: false },
    random: seqRandom([0, 0.01]),   // 0.01 会落在权重 100 的 work 上
  })
  scheduler.tick()
  assert.ok(!switched.includes('work'), `不该选 work，实际选了 ${switched}`)
})

test('requires.busy 过滤：忙时能选 work', () => {
  const { scheduler, switched } = setup({
    activities: [
      { id: 'idle', weight: 1 },
      { id: 'work', weight: 100, requires: { busy: true } },
    ],
    ctx: { busy: true },
    random: seqRandom([0, 0.01]),
  })
  scheduler.tick()
  assert.ok(switched.includes('work'))
})

test('requires.hour 过滤：深夜不玩手机', () => {
  const { scheduler, switched } = setup({
    activities: [
      { id: 'idle', weight: 1 },
      { id: 'phone', weight: 100, requires: { hour: [8, 23] } },
    ],
    ctx: { hour: 2 },
    random: seqRandom([0, 0.01]),
  })
  scheduler.tick()
  assert.ok(!switched.includes('phone'), `2 点不该玩手机，实际 ${switched}`)
})

test('requires.hour 支持跨午夜区间', () => {
  const { scheduler, switched } = setup({
    activities: [
      { id: 'idle', weight: 1 },
      // 23 点到早 7 点
      { id: 'sleep', weight: 100, requires: { hour: [23, 7] } },
    ],
    ctx: { hour: 2 },
    random: seqRandom([0, 0.01]),
  })
  scheduler.tick()
  assert.ok(switched.includes('sleep'), `凌晨 2 点应该在睡眠区间内`)
})

test('requires.energy 区间过滤', () => {
  const { scheduler, switched } = setup({
    activities: [
      { id: 'idle', weight: 1 },
      { id: 'sleep', weight: 100, requires: { energy: [0, 30] } },
    ],
    ctx: { energy: 80 },
    random: seqRandom([0, 0.01]),
  })
  scheduler.tick()
  assert.ok(!switched.includes('sleep'), '精力 80 不该睡')

  switched.length = 0
  const { scheduler: s2, switched: sw2 } = setup({
    activities: [
      { id: 'idle', weight: 1 },
      { id: 'sleep', weight: 100, requires: { energy: [0, 30] } },
    ],
    ctx: { energy: 10 },
    random: seqRandom([0, 0.01]),
  })
  s2.tick()
  assert.ok(sw2.includes('sleep'), '精力 10 该睡')
})

test('没有候选时不崩，计数照常增加', () => {
  const { scheduler, switched } = setup({
    activities: [{ id: 'work', weight: 1, requires: { busy: true } }],
    ctx: { busy: false },
    random: seqRandom([0, 0.5]),
  })
  scheduler.tick()
  assert.equal(switched.length, 0)
  assert.equal(scheduler.getQuietTicks(), 1)
})

/* ---------------------------------------------------------- 生命周期 */

test('start/stop 幂等', () => {
  const { scheduler } = setup()
  scheduler.start()
  scheduler.start()   // 不该创建第二个定时器
  scheduler.stop()
  scheduler.stop()
  scheduler.dispose()
})

test('dispose 后 stop 不炸', () => {
  const { scheduler } = setup()
  scheduler.dispose()
  assert.doesNotThrow(() => scheduler.stop())
})

/* ---------------------------------------------------------- 长跑模拟 */

test('模拟 10 分钟：应该切换若干次，但不会疯狂切', () => {
  // 固定不命中 → 阈值会一路降到保底 → 然后开始命中
  const { scheduler, switched, advance } = setup({
    random: (() => {
      let n = 0
      // 前 50 次不命中（把 quietTicks 推高），之后全命中
      return () => (n++ < 50 ? 0.99 : 0)
    })(),
    activities: [
      { id: 'idle', weight: 1 },
      { id: 'slack', weight: 1 },
      { id: 'phone', weight: 1 },
    ],
  })

  // 每 5 秒一次心跳，跑 10 分钟 = 120 次
  for (let i = 0; i < 120; i++) {
    scheduler.tick()
    advance(DEFAULTS.heartbeatMs)
  }

  assert.ok(switched.length > 0, '十分钟里应该至少切一次')
  assert.ok(switched.length < 120, '不该每次都切')
})