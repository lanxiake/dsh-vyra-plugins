import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCharacterState, PRIORITY } from '../src/client/companion/state.js'

/** 可控时钟。 */
function makeClock(start = 0) {
  let t = start
  return {
    now: () => t,
    advance: (ms) => { t += ms },
  }
}

function setup() {
  const clock = makeClock()
  const state = createCharacterState({ clock: clock.now })
  return { clock, state }
}

/* ---------------------------------------------------------- 基础 */

test('初始状态是 idle + neutral', () => {
  const { state } = setup()
  const r = state.resolve()
  assert.equal(r.clip, 'idle')
  assert.equal(r.mood, 'neutral')
})

test('setBase 改指定字段，不动其它', () => {
  const { state } = setup()
  state.setBase({ clip: 'slack', mood: 'happy', stand: { x: -5, z: 1 } })
  const r = state.resolve()
  assert.equal(r.clip, 'slack')
  assert.equal(r.mood, 'happy')
  assert.deepEqual(state.snapshot().base.stand, { x: -5, z: 1 })
})

test('setBase 只换 clip 时才刷新 since', () => {
  const { clock, state } = setup()
  const t0 = state.snapshot().base.since
  clock.advance(1000)
  state.setBase({ mood: 'happy' })            // 只改情绪
  assert.equal(state.snapshot().base.since, t0, '没换 clip 不该刷新 since')

  clock.advance(1000)
  state.setBase({ clip: 'talk' })             // 换了 clip
  assert.equal(state.snapshot().base.since, 2000, '换了 clip 应该刷新')
})

/* ---------------------------------------------------------- 一次性反应 */

test('setReaction 覆盖 base 的 clip', () => {
  const { state } = setup()
  state.setBase({ clip: 'idle' })
  state.setReaction({ clip: 'surprised', ms: 1000 })
  assert.equal(state.resolve().clip, 'surprised')
})

test('setReaction 不给 clip 时只换情绪，动作保持', () => {
  const { state } = setup()
  state.setBase({ clip: 'slack' })
  state.setReaction({ mood: 'surprised', ms: 1000 })
  const r = state.resolve()
  assert.equal(r.clip, 'slack', '不该改变动作')
  assert.equal(r.mood, 'surprised')
})

test('反应到期自动消失，base 恢复', () => {
  const { clock, state } = setup()
  state.setBase({ clip: 'idle' })
  state.setReaction({ clip: 'surprised', ms: 1000 })

  assert.equal(state.resolve().clip, 'surprised')
  clock.advance(999)
  assert.equal(state.resolve().clip, 'surprised', '还没到期')

  clock.advance(2)
  assert.equal(state.resolve().clip, 'idle', '到期了应该回到 base')
})

test('这是「特效不卡住」的核心保证 —— 没有任何清理代码也自动恢复', () => {
  const { clock, state } = setup()
  state.setBase({ clip: 'idle' })
  state.setReaction({ clip: 'laugh', ms: 500 })

  clock.advance(10_000)
  // 注意：这里**没有调用任何 clear**，只有 resolve()
  assert.equal(state.resolve().clip, 'idle')
})

test('新反应直接顶掉旧的', () => {
  const { state } = setup()
  state.setBase({ clip: 'idle' })
  state.setReaction({ clip: 'surprised', ms: 5000 })
  state.setReaction({ clip: 'laugh', ms: 5000 })
  assert.equal(state.resolve().clip, 'laugh')
})

test('minDisplay 保证最短展示时长', () => {
  const { clock, state } = setup()
  state.setBase({ clip: 'idle' })
  // 总时长 300 但最短要 800 → 实际应该是 800
  state.setReaction({ clip: 'burst', ms: 300, minDisplay: 800 })

  clock.advance(700)
  assert.equal(state.resolve().clip, 'burst', 'minDisplay 被尊重了')

  clock.advance(200)
  assert.equal(state.resolve().clip, 'idle', '800ms 后消失了')
})

test('isReacting 反映是否在播反应', () => {
  const { clock, state } = setup()
  assert.equal(state.isReacting(), false)
  state.setReaction({ clip: 'x', ms: 1000 })
  assert.equal(state.isReacting(), true)
  clock.advance(1001)
  assert.equal(state.isReacting(), false)
})

/* ---------------------------------------------------------- 睡觉免疫 */

test('睡觉中低优先级事件打断不了', () => {
  const { state } = setup()
  state.setBase({ clip: 'sleep' })
  const ok = state.setReaction({ clip: 'surprised', priority: PRIORITY.activity })
  assert.equal(ok, false)
  assert.equal(state.resolve().clip, 'sleep')
})

test('睡觉中用户直接交互能打断', () => {
  const { state } = setup()
  state.setBase({ clip: 'sleep' })
  const ok = state.setReaction({ clip: 'surprised', priority: PRIORITY.reaction })
  assert.notEqual(ok, false)
  assert.equal(state.resolve().clip, 'surprised')
})

test('不睡觉时低优先级也能打断（只是演出，不是规则）', () => {
  const { state } = setup()
  state.setBase({ clip: 'phone' })
  const ok = state.setReaction({ clip: 'surprised', priority: PRIORITY.activity })
  assert.notEqual(ok, false)
})

/* ---------------------------------------------------------- props 并集 */

test('props 是 base 和 override 的并集', () => {
  const { state } = setup()
  state.setBase({ clip: 'work', props: ['clipboard'] })
  state.setReaction({ clip: 'wave', props: ['phone'], ms: 1000 })

  const props = [...state.resolve().props]
  assert.ok(props.includes('clipboard'), 'base 的道具还在')
  assert.ok(props.includes('phone'), 'override 的道具加上了')
})

test('exclusive 的 override 不带 base 道具', () => {
  const { state } = setup()
  state.setBase({ clip: 'work', props: ['clipboard'] })
  state.setReaction({ clip: 'sleep', props: ['pillow'], exclusive: true, ms: 1000 })

  const props = [...state.resolve().props]
  assert.ok(!props.includes('clipboard'), 'base 的道具被排除了')
  assert.ok(props.includes('pillow'))
})

/* ---------------------------------------------------------- 用户层 */

test('用户层在 base 之上、override 之下', () => {
  const { state } = setup()
  state.setBase({ clip: 'idle' })
  state.setUser('happy', 5000)
  assert.equal(state.resolve().clip, 'happy')

  state.setReaction({ clip: 'surprised', ms: 500 })
  assert.equal(state.resolve().clip, 'surprised', 'override 优先于 user')
})

test('用户层也会过期', () => {
  const { clock, state } = setup()
  state.setBase({ clip: 'idle' })
  state.setUser('happy', 1000)
  clock.advance(1001)
  assert.equal(state.resolve().clip, 'idle')
})

/* ---------------------------------------------------------- 兜底复位 */

test('ensureSettled 在空闲时把状态拉回平常', () => {
  const { state } = setup()
  state.setBase({ clip: 'phone', mood: 'happy' })
  const changed = state.ensureSettled('idle')
  assert.equal(changed, true)
  assert.equal(state.resolve().clip, 'idle')
  assert.equal(state.resolve().mood, 'neutral')
})

test('ensureSettled 不打断正在播的反应', () => {
  const { state } = setup()
  state.setBase({ clip: 'idle' })
  state.setReaction({ clip: 'laugh', ms: 3000 })
  const changed = state.ensureSettled('idle')
  assert.equal(changed, false)
  assert.equal(state.resolve().clip, 'laugh')
})

test('ensureSettled 已经是平常状态时什么都不做', () => {
  const { state } = setup()
  assert.equal(state.ensureSettled('idle'), false)
})

/* ---------------------------------------------------------- 清理 */

test('clearReaction 立即清掉', () => {
  const { state } = setup()
  state.setBase({ clip: 'idle' })
  state.setReaction({ clip: 'laugh', ms: 5000 })
  state.clearReaction()
  assert.equal(state.resolve().clip, 'idle')
})

test('clearUser 立即清掉', () => {
  const { state } = setup()
  state.setBase({ clip: 'idle' })
  state.setUser('happy', 5000)
  state.clearUser()
  assert.equal(state.resolve().clip, 'idle')
})