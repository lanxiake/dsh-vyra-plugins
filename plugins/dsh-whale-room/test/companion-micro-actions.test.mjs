import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MICRO_ACTIONS, pickMicroAction, allowsMicroActions, createMicroActionScheduler,
} from '../src/client/companion/micro-actions.js'

/* ---------------------------------------------------------- 素材表 */

test('微动作表非空', () => {
  assert.ok(MICRO_ACTIONS.length > 0)
})

test('每条微动作都有 clip / weight / ms', () => {
  for (const a of MICRO_ACTIONS) {
    assert.ok(a.clip, `缺 clip: ${JSON.stringify(a)}`)
    assert.ok(a.weight > 0, `weight 必须 > 0: ${a.clip}`)
    assert.ok(a.ms > 0, `ms 必须 > 0: ${a.clip}`)
  }
})

test('微动作都不超过 3 秒（太长的会打乱节奏）', () => {
  for (const a of MICRO_ACTIONS) {
    assert.ok(a.ms <= 3000, `${a.clip} 是 ${a.ms}ms，太长了`)
  }
})

/* ---------------------------------------------------------- 加权选择 */

test('pickMicroAction 返回表里的某一项', () => {
  const a = pickMicroAction(() => 0.5)
  assert.ok(MICRO_ACTIONS.includes(a))
})

test('random=0 时返回第一个', () => {
  assert.equal(pickMicroAction(() => 0).clip, MICRO_ACTIONS[0].clip)
})

test('random 接近 1 时返回最后一个', () => {
  assert.equal(pickMicroAction(() => 0.999).clip, MICRO_ACTIONS.at(-1).clip)
})

test('★ 权重高的出现得更频繁', () => {
  // 用确定性随机采样，统计分布
  const counts = new Map()
  const N = 1000
  for (let i = 0; i < N; i++) {
    const a = pickMicroAction(() => i / N)
    counts.set(a.clip, (counts.get(a.clip) ?? 0) + 1)
  }
  const blink = counts.get('blink-slow') ?? 0
  const sneeze = counts.get('sneeze') ?? 0
  assert.ok(blink > sneeze, `眨眼(${blink}) 应该比打喷嚏(${sneeze}) 多`)
})

/* ---------------------------------------------------------- 活动过滤 */

test('平静的活动允许微动作', () => {
  for (const id of ['idle', 'sit', 'daydream', 'music', 'hum']) {
    assert.equal(allowsMicroActions(id), true, `${id} 应该允许`)
  }
})

test('★ 走路和干活不允许 —— 那时候她本来就在做事', () => {
  for (const id of ['work', 'read', 'wait', 'sleep']) {
    assert.equal(allowsMicroActions(id), false, `${id} 不该插微动作`)
  }
})

test('未知活动按不允许处理', () => {
  assert.equal(allowsMicroActions('nonexistent'), false)
  assert.equal(allowsMicroActions(undefined), false)
})

/* ---------------------------------------------------------- 调度器 */

function makeClock() {
  let t = 1_000_000
  return { now: () => t, advance: (ms) => { t += ms } }
}

function setup({ calm = true, busy = false, random = () => 0.5 } = {}) {
  const clock = makeClock()
  const fired = []
  const sched = createMicroActionScheduler({
    isCalm: () => calm,
    isBusy: () => busy,
    onMicro: (clip, ms) => fired.push({ clip, ms, at: clock.now() }),
    random,
    clock: clock.now,
  })
  return { sched, clock, fired }
}

test('第一次 tick 还不到时间，不触发', () => {
  const { sched, clock, fired } = setup()
  sched.start()
  assert.equal(fired.length, 0)
  clock.advance(1000)
  sched.tick()
  assert.equal(fired.length, 0, '间隔是 12~25 秒，1 秒还早')
  sched.dispose()
})

test('★ 到时间后会触发', () => {
  const { sched, clock, fired } = setup({ random: () => 0.5 })
  sched.start()
  clock.advance(30000)   // 超过上限
  sched.tick()
  assert.equal(fired.length, 1)
  sched.dispose()
})

test('触发后重置计时', () => {
  const { sched, clock, fired } = setup({ random: () => 0.5 })
  sched.start()
  clock.advance(30000)
  sched.tick()
  assert.equal(fired.length, 1)

  // 立刻再 tick，不该再触发
  clock.advance(1000)
  sched.tick()
  assert.equal(fired.length, 1, '刚触发过，不该立刻再来')
  sched.dispose()
})

test('★ 忙的时候不触发，但也不重置计时', () => {
  const clock = makeClock()
  const fired = []
  let busy = true
  const sched = createMicroActionScheduler({
    isBusy: () => busy,
    onMicro: (c) => fired.push(c),
    random: () => 0.5,
    clock: clock.now,
  })
  sched.start()
  clock.advance(30000)
  sched.tick()
  assert.equal(fired.length, 0, '忙的时候不该插微动作')

  // 忙完了
  busy = false
  sched.tick()
  assert.equal(fired.length, 1, '忙完应该立刻可以触发')
  sched.dispose()
})

test('不平静的活动不触发', () => {
  const { sched, clock, fired } = setup({ calm: false })
  sched.start()
  clock.advance(30000)
  sched.tick()
  assert.equal(fired.length, 0)
  sched.dispose()
})

test('reset 推迟下一次', () => {
  const { sched, clock, fired } = setup()
  sched.start()
  clock.advance(30000)
  sched.reset()
  sched.tick()
  assert.equal(fired.length, 0, 'reset 后应该重新等')
  sched.dispose()
})

test('start / stop / dispose 幂等', () => {
  const { sched } = setup()
  sched.start()
  sched.start()
  sched.stop()
  sched.stop()
  sched.dispose()
  assert.doesNotThrow(() => sched.dispose())
})

test('dispose 后 tick 不再触发', () => {
  const { sched, clock, fired } = setup()
  sched.start()
  sched.dispose()
  clock.advance(30000)
  sched.tick()
  assert.equal(fired.length, 0)
})