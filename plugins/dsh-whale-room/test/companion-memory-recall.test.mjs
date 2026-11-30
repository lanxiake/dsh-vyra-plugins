import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  score, topN, pendingSchedules, buildGreetingContext, renderMemoryContext,
} from '../src/client/companion/memory/recall.js'

const NOW = 1_700_000_000_000
const HOUR = 3600e3
const DAY = 24 * HOUR

/* ---------------------------------------------------------- 打分 */

test('importance 越高分越高（其它条件相同时）', () => {
  const base = { text: 'x', ts: NOW, lastAccessed: NOW }
  const low = score({ ...base, importance: 1 }, { now: NOW })
  const high = score({ ...base, importance: 10 }, { now: NOW })
  assert.ok(high > low)
})

test('★ importance 的权重比 recency 高', () => {
  // 一条旧的但重要，一条新的但不重要
  const oldImportant = { text: 'x', ts: NOW, lastAccessed: NOW - 48 * HOUR, importance: 9 }
  const newTrivial = { text: 'x', ts: NOW, lastAccessed: NOW, importance: 1 }

  const a = score(oldImportant, { now: NOW })
  const b = score(newTrivial, { now: NOW })
  assert.ok(a > b,
    `「两天前的重要事」应该比「刚发生的琐事」分高：${a.toFixed(2)} vs ${b.toFixed(2)}`)
})

test('recency 随时间衰减', () => {
  const m = { text: 'x', importance: 5, lastAccessed: NOW }
  const fresh = score(m, { now: NOW })
  const day1 = score(m, { now: NOW + DAY })
  const week = score(m, { now: NOW + 7 * DAY })
  assert.ok(fresh > day1)
  assert.ok(day1 > week)
})

test('用 lastAccessed 而不是 ts 算 recency', () => {
  // 一年前发生但刚被想起的事，应该保持靠前
  const recentlyRecalled = {
    text: 'x', ts: NOW - 365 * DAY, lastAccessed: NOW, importance: 5,
  }
  const s = score(recentlyRecalled, { now: NOW })
  // recency 部分应该接近 1（满分 0.5）
  assert.ok(s > 1.5, `应该保持靠前，实际 ${s.toFixed(2)}`)
})

test('关键词命中的记忆分更高', () => {
  const ctx = { now: NOW, keywords: ['deadline', '上线'] }
  const related = { text: '我在赶 deadline', ts: NOW, lastAccessed: NOW, importance: 5 }
  const unrelated = { text: '今天吃了拉面', ts: NOW, lastAccessed: NOW, importance: 5 }

  assert.ok(
    score(related, ctx) > score(unrelated, ctx),
    '相关记忆应该分更高',
  )
})

test('没有关键词时不因 relevance 扣分', () => {
  const m = { text: 'x', ts: NOW, lastAccessed: NOW, importance: 5 }
  const a = score(m, { now: NOW, keywords: [] })
  const b = score(m, { now: NOW })
  assert.equal(a, b)
})

/* ---------------------------------------------------------- topN */

test('topN 取分数最高的 n 条', () => {
  const mems = [
    { text: '低', importance: 1, ts: NOW, lastAccessed: NOW },
    { text: '高', importance: 10, ts: NOW, lastAccessed: NOW },
    { text: '中', importance: 5, ts: NOW, lastAccessed: NOW },
  ]
  const out = topN(mems, { now: NOW }, 2)
  assert.equal(out.length, 2)
  assert.equal(out[0].text, '高')
  assert.equal(out[1].text, '中')
})

test('topN 对空输入返回空数组', () => {
  assert.deepEqual(topN([], { now: NOW }), [])
  assert.deepEqual(topN(null, { now: NOW }), [])
})

test('候选少于 n 时全部返回', () => {
  const out = topN([{ text: 'x', importance: 5 }], { now: NOW }, 3)
  assert.equal(out.length, 1)
})

/* ---------------------------------------------------------- 待跟进的 schedule */

test('★ 1~3 天前未解决的 schedule 会被挑出来', () => {
  const events = [
    { id: 'e1', kind: 'schedule', ts: NOW - 2 * DAY, resolvedAt: null, importance: 8, text: '明天上线' },
  ]
  const out = pendingSchedules(events, NOW)
  assert.equal(out.length, 1)
  assert.equal(out[0].id, 'e1')
})

test('已解决的 schedule 不挑', () => {
  const events = [
    { id: 'e1', kind: 'schedule', ts: NOW - 2 * DAY, resolvedAt: NOW - DAY, text: 'x' },
  ]
  assert.equal(pendingSchedules(events, NOW).length, 0)
})

test('太新的 schedule 不挑（像催）', () => {
  const events = [
    { id: 'e1', kind: 'schedule', ts: NOW - 2 * HOUR, resolvedAt: null, text: 'x' },
  ]
  assert.equal(pendingSchedules(events, NOW).length, 0)
})

test('太旧的 schedule 不挑（像失忆）', () => {
  const events = [
    { id: 'e1', kind: 'schedule', ts: NOW - 5 * DAY, resolvedAt: null, text: 'x' },
  ]
  assert.equal(pendingSchedules(events, NOW).length, 0,
    '五天前的事记着还问，会显得奇怪')
})

test('非 schedule 类型不挑', () => {
  const events = [
    { id: 'e1', kind: 'event', ts: NOW - 2 * DAY, resolvedAt: null, text: 'x' },
  ]
  assert.equal(pendingSchedules(events, NOW).length, 0)
})

/* ---------------------------------------------------------- 主动问候的上下文 */

test('★ 「昨天在赶 deadline」的完整场景', () => {
  const events = [
    {
      id: 'e1', kind: 'schedule', ts: NOW - 1.5 * DAY, resolvedAt: null,
      importance: 9, text: '用户在赶一个 deadline，说今天要提交',
      lastAccessed: NOW - 1.5 * DAY,
    },
    {
      id: 'e2', kind: 'event', ts: NOW - 3 * HOUR, resolvedAt: null,
      importance: 2, text: '用户吃了拉面',
      lastAccessed: NOW - 3 * HOUR,
    },
  ]

  const ctx = buildGreetingContext({ events }, { now: NOW })
  assert.equal(ctx.hasFollowUp, true, '应该识别出有待跟进的事')
  assert.equal(ctx.memories[0].id, 'e1', '应该优先挑出未解决的 schedule')
})

test('没有待跟进时 hasFollowUp 为 false', () => {
  const events = [
    { id: 'e1', kind: 'event', ts: NOW - HOUR, importance: 5, text: 'x', lastAccessed: NOW },
  ]
  const ctx = buildGreetingContext({ events }, { now: NOW })
  assert.equal(ctx.hasFollowUp, false)
})

test('待跟进的 schedule 不够时用高分记忆补', () => {
  const events = [
    { id: 'e1', kind: 'schedule', ts: NOW - 2 * DAY, resolvedAt: null, importance: 8, text: 'a', lastAccessed: NOW - 2 * DAY },
    { id: 'e2', kind: 'event', ts: NOW, resolvedAt: null, importance: 6, text: 'b', lastAccessed: NOW },
    { id: 'e3', kind: 'event', ts: NOW, resolvedAt: null, importance: 4, text: 'c', lastAccessed: NOW },
  ]
  const ctx = buildGreetingContext({ events }, { now: NOW }, 3)
  assert.equal(ctx.memories.length, 3)
  assert.equal(ctx.memories[0].id, 'e1', 'schedule 排第一')
})

test('完全空的记忆库不炸', () => {
  const ctx = buildGreetingContext({}, { now: NOW })
  assert.deepEqual(ctx.memories, [])
  assert.equal(ctx.hasFollowUp, false)
})

/* ---------------------------------------------------------- 渲染 */

test('渲染成 prompt 片段', () => {
  const out = renderMemoryContext([
    { text: '用户在赶 deadline' },
    { content: '用户偏深夜工作' },
  ])
  assert.ok(out.includes('你记得的事'))
  assert.ok(out.includes('用户在赶 deadline'))
  assert.ok(out.includes('用户偏深夜工作'))
})

test('空记忆返回空字符串', () => {
  assert.equal(renderMemoryContext([]), '')
  assert.equal(renderMemoryContext(null), '')
})

test('超出字符预算时截断', () => {
  const many = Array.from({ length: 20 }, (_, i) => ({ text: `第 ${i} 条比较长的记忆内容` }))
  const out = renderMemoryContext(many, { maxChars: 60 })
  assert.ok(out.length < 200, `应该在预算内，实际 ${out.length}`)
})

test('渲染结果不含「不要主动提到」——我们要的恰恰是主动提', () => {
  const out = renderMemoryContext([{ text: 'x' }])
  assert.ok(!out.includes('不要主动'))
})