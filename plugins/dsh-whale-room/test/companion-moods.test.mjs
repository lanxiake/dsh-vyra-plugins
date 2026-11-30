import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decideMood, pokeReaction, eventReaction, MOOD, MOOD_FACE } from '../src/client/companion/moods.js'

const NOW = 1_700_000_000_000
const minutesAgo = (n) => NOW - n * 60_000

/* ---------------------------------------------------------- 基础裁决 */

test('没有事件时是 neutral', () => {
  assert.equal(decideMood([], { now: NOW, hour: 14 }), MOOD.NEUTRAL)
})

test('有成功 → 开心', () => {
  const ev = [{ type: 'success', ts: minutesAgo(1) }]
  assert.equal(decideMood(ev, { now: NOW, hour: 14 }), MOOD.HAPPY)
})

test('深夜 → 困', () => {
  assert.equal(decideMood([], { now: NOW, hour: 2 }), MOOD.SLEEPY)
  assert.equal(decideMood([], { now: NOW, hour: 23 }), MOOD.SLEEPY)
})

test('白天不困', () => {
  assert.equal(decideMood([], { now: NOW, hour: 14 }), MOOD.NEUTRAL)
  assert.equal(decideMood([], { now: NOW, hour: 9 }), MOOD.NEUTRAL)
})

test('单次报错 → 困惑', () => {
  const ev = [{ type: 'error', ts: minutesAgo(1) }]
  assert.equal(decideMood(ev, { now: NOW, hour: 14 }), MOOD.CONFUSED)
})

test('三次报错 → 沮丧', () => {
  const ev = [
    { type: 'error', ts: minutesAgo(1) },
    { type: 'error', ts: minutesAgo(2) },
    { type: 'error', ts: minutesAgo(3) },
  ]
  assert.equal(decideMood(ev, { now: NOW, hour: 14 }), MOOD.FRUSTRATED)
})

/* ---------------------------------------------------------- 正向覆盖（核心） */

test('★ 三次报错但有成功 → 担心，不是生气', () => {
  const ev = [
    { type: 'error', ts: minutesAgo(1) },
    { type: 'error', ts: minutesAgo(2) },
    { type: 'error', ts: minutesAgo(3) },
    { type: 'success', ts: minutesAgo(5) },
  ]
  const mood = decideMood(ev, { now: NOW, hour: 14 })
  assert.equal(mood, MOOD.WORRIED, '正向覆盖：有成功时不该生气')
  assert.notEqual(mood, MOOD.FRUSTRATED)
})

test('三次报错且完全没有成功 → 才沮丧', () => {
  const ev = [
    { type: 'error', ts: minutesAgo(1) },
    { type: 'error', ts: minutesAgo(2) },
    { type: 'error', ts: minutesAgo(3) },
  ]
  assert.equal(decideMood(ev, { now: NOW, hour: 14 }), MOOD.FRUSTRATED)
})

/* ---------------------------------------------------------- 时效 */

test('超过 30 分钟的事件不再影响情绪', () => {
  const ev = [
    { type: 'error', ts: minutesAgo(31) },
    { type: 'error', ts: minutesAgo(32) },
    { type: 'error', ts: minutesAgo(33) },
  ]
  assert.equal(decideMood(ev, { now: NOW, hour: 14 }), MOOD.NEUTRAL)
})

test('混合新旧事件时只看新的', () => {
  const ev = [
    { type: 'error', ts: minutesAgo(31) },   // 过期
    { type: 'error', ts: minutesAgo(32) },   // 过期
    { type: 'error', ts: minutesAgo(33) },   // 过期
    { type: 'success', ts: minutesAgo(1) },  // 新鲜
  ]
  assert.equal(decideMood(ev, { now: NOW, hour: 14 }), MOOD.HAPPY)
})

test('脏数据不炸', () => {
  assert.doesNotThrow(() => decideMood(null, { now: NOW }))
  assert.doesNotThrow(() => decideMood([null, undefined, {}], { now: NOW }))
  assert.doesNotThrow(() => decideMood([{ type: 'error' }], { now: NOW }))
})

test('没有 now 时用当前时间', () => {
  // 不传 now → 用 Date.now()，这条只验证不崩
  assert.doesNotThrow(() => decideMood([{ type: 'success', ts: Date.now() }], {}))
})

/* ---------------------------------------------------------- 点击反应 */

test('点睡觉中的她会懵（被吵醒）', () => {
  const r = pokeReaction({ activity: 'sleep', pokeCount: 1 })
  assert.equal(r.mood, MOOD.CONFUSED)
  assert.equal(r.clip, 'rub-eyes', '用揉眼睛的素材，比直接惊讶自然')
  assert.equal(r.priority, 5, '要能打断睡眠')
})

test('点工作中的她是短暂惊讶，不打断', () => {
  const r = pokeReaction({ activity: 'work', pokeCount: 1 })
  assert.equal(r.mood, MOOD.SURPRISED)
  assert.ok(r.ms < 1000, '时间短，不打断手上的事')
})

test('默认反应是害羞（比一直惊讶自然）', () => {
  const r = pokeReaction({ activity: 'idle', pokeCount: 1 })
  assert.equal(r.mood, MOOD.SHY)
})

test('点三次开始嗔怪', () => {
  const r = pokeReaction({ activity: 'idle', pokeCount: 3 })
  assert.equal(r.mood, MOOD.FRUSTRATED)
  assert.equal(r.clip, 'angry')
})

test('点五次情绪升级（换素材）', () => {
  const three = pokeReaction({ activity: 'idle', pokeCount: 3 })
  const five = pokeReaction({ activity: 'idle', pokeCount: 5 })
  assert.equal(five.mood, MOOD.FRUSTRATED)
  assert.notEqual(five.clip, three.clip, '应该换一个素材，让用户感觉到升级')
})

test('点六次开始无视', () => {
  const r = pokeReaction({ activity: 'idle', pokeCount: 6 })
  assert.equal(r.ignore, true)
})

test('点五次还没到无视', () => {
  const r = pokeReaction({ activity: 'idle', pokeCount: 5 })
  assert.notEqual(r.ignore, true)
})

/* ---------------------------------------------------------- 系统事件 */

test('成功 → 开心 + 播 laugh', () => {
  const r = eventReaction('success')
  assert.equal(r.mood, MOOD.HAPPY)
  assert.equal(r.clip, 'laugh')
})

test('报错 → 沮丧，优先级最高', () => {
  const r = eventReaction('error')
  assert.equal(r.mood, MOOD.FRUSTRATED)
  assert.equal(r.priority, 8)
})

test('未知事件返回 null', () => {
  assert.equal(eventReaction('nonsense'), null)
})

/* ---------------------------------------------------------- 映射表 */

test('neutral 不压表情 —— 关键设计', () => {
  assert.equal(MOOD_FACE[MOOD.NEUTRAL], null,
    'neutral 必须是 null，否则「摸鱼时被夸」会跳回待机')
})

test('每个情绪都有映射', () => {
  for (const m of Object.values(MOOD)) {
    assert.ok(m in MOOD_FACE, `缺少映射: ${m}`)
  }
})

test('非 neutral 的映射都有值', () => {
  for (const [mood, face] of Object.entries(MOOD_FACE)) {
    if (mood === MOOD.NEUTRAL) continue
    assert.ok(face, `${mood} 应该有对应的片段`)
  }
})