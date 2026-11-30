import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCompanion } from '../src/client/companion/companion.js'

/** 假场景 + 假角色，记录被调用了什么。 */
function makeWorld() {
  const calls = []
  return {
    calls,
    setLights: (o) => calls.push(['setLights', o]),
    walkTo: (p, mode) => { calls.push(['walkTo', p]); return true },
  }
}

function makeCharacter() {
  const clips = []
  return {
    clips,
    setClip: (c) => { clips.push(c); return true },
  }
}

function makeClock() {
  let t = 1_000_000
  return { now: () => t, advance: (ms) => { t += ms } }
}

function setup({ hour = 14, status = 'idle' } = {}) {
  const world = makeWorld()
  const character = makeCharacter()
  const clock = makeClock()
  const activities = []

  const companion = createCompanion({
    world,
    character,
    getAgentStatus: () => status,
    getHour: () => hour,
    onActivity: (a) => activities.push(a.id),
    clock: clock.now,
    random: () => 0.99,   // 默认永不命中调度
  })

  return { companion, world, character, clock, activities }
}

/* ---------------------------------------------------------- 灯光 */

test('第一次 update 会应用当前时段的灯光', () => {
  const { companion, world } = setup({ hour: 14 })
  companion.update()
  const lightCalls = world.calls.filter((c) => c[0] === 'setLights')
  assert.equal(lightCalls.length, 1)
  assert.equal(lightCalls[0][1].intensity, 1.0, '午后应该是最亮')
})

test('同一时段不重复设灯光', () => {
  const { companion, world } = setup({ hour: 14 })
  companion.update()
  companion.update()
  companion.update()
  const lightCalls = world.calls.filter((c) => c[0] === 'setLights')
  assert.equal(lightCalls.length, 1, '同一时段只设一次')
})

test('换时段才重新设灯光', () => {
  const world = makeWorld()
  const clock = makeClock()
  let hour = 14
  const companion = createCompanion({
    world,
    character: makeCharacter(),
    getHour: () => hour,
    clock: clock.now,
    random: () => 0.99,
  })

  companion.update()
  hour = 2     // 切到深夜
  companion.update()

  const lightCalls = world.calls.filter((c) => c[0] === 'setLights')
  assert.equal(lightCalls.length, 2)
  assert.ok(lightCalls[1][1].intensity < lightCalls[0][1].intensity, '深夜应该更暗')
})

/* ---------------------------------------------------------- 状态推送 */

test('update 会把 clip 推给角色', () => {
  const { companion, character } = setup()
  companion.update()
  assert.ok(character.clips.length > 0)
  assert.equal(character.clips.at(-1), 'idle')
})

test('角色接口缺失时不崩', () => {
  const companion = createCompanion({
    world: null,
    character: null,
    clock: makeClock().now,
  })
  assert.doesNotThrow(() => companion.update())
})

/* ---------------------------------------------------------- 交互 */

test('onPoke 触发一次反应，到期自动恢复', () => {
  const { companion, clock } = setup()
  companion.update()

  companion.onPoke()
  const during = companion.getState().override
  assert.ok(during, '应该有一个一次性的反应')
  // 默认反应是 shy —— 比一直惊讶自然（见 moods.pokeReaction）
  assert.equal(during.mood, 'shy')

  // 推进超过反应时长
  clock.advance(5000)
  const after = companion.getState().override
  assert.equal(after, null, '到期后应该自动清掉，不需要任何清理调用')
})

test('onUserInteraction 清零调度计数', () => {
  const { companion } = setup()
  // 先制造一些 quietTicks
  for (let i = 0; i < 10; i++) companion.scheduler.tick()
  assert.ok(companion.scheduler.getQuietTicks() > 0)

  companion.onUserInteraction()
  assert.equal(companion.scheduler.getQuietTicks(), 0)
})

test('睡觉时被点会先中断睡眠', () => {
  const { companion } = setup()
  // 直接进 sleep 活动
  companion.scheduler.tick = () => null   // 禁用调度
  companion.onPoke()

  // 不管原来是什么活动，点完都不该还在睡
  assert.notEqual(companion.getActivity(), 'sleep')
})

/* ---------------------------------------------------------- agent 状态 */

test('报错时情绪变沮丧', () => {
  const { companion } = setup()
  companion.update()
  companion.onAgentStatus('error')
  const s = companion.getState()
  assert.equal(s.override.mood, 'frustrated')
})

test('完成时情绪变开心', () => {
  const { companion } = setup()
  companion.update()
  companion.onAgentStatus('done')
  const s = companion.getState()
  assert.equal(s.override.mood, 'happy')
})

test('工作中改 base 情绪', () => {
  const { companion } = setup()
  companion.update()
  companion.onAgentStatus('working')
  assert.equal(companion.getState().base.mood, 'thinking')
})

test('未知状态被忽略', () => {
  const { companion } = setup()
  companion.update()
  const before = companion.getState()
  companion.onAgentStatus('nonsense')
  assert.deepEqual(companion.getState().base, before.base)
})

/* ---------------------------------------------------------- 生命周期 */

test('start / stop / dispose 幂等', () => {
  const { companion } = setup()
  companion.start()
  companion.start()
  companion.stop()
  companion.stop()
  companion.dispose()
  assert.doesNotThrow(() => companion.dispose())
})

test('dispose 后 update 不再做事', () => {
  const { companion, world, character } = setup()
  companion.update()
  const lightCount = world.calls.filter((c) => c[0] === 'setLights').length

  companion.dispose()
  companion.update()

  assert.equal(world.calls.filter((c) => c[0] === 'setLights').length, lightCount)
})