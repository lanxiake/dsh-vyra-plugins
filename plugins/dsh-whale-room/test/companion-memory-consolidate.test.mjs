import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  topicOf, deriveProfiles, deriveReflections, consolidate,
} from '../src/client/companion/memory/consolidate.js'
import { createMemoryStore, MEMORY_KEY } from '../src/client/companion/memory/store.js'

const NOW = 1_700_000_000_000
const DAY = 24 * 3600e3

function memBackend() {
  const map = new Map()
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
    removeItem: (k) => { map.delete(k) },
  }
}

function makeStore() {
  const store = createMemoryStore(memBackend(), () => {}, () => NOW)
  store.load()
  return store
}

const ev = (text, importance, daysAgo = 0) => ({
  id: `e_${Math.random().toString(36).slice(2, 8)}`,
  text,
  importance,
  ts: NOW - daysAgo * DAY,
  kind: 'event',
  resolvedAt: null,
})

/* ---------------------------------------------------------- 主题分类 */

test('识别作息', () => {
  assert.equal(topicOf('我经常熬夜到凌晨三点'), '作息')
})

test('识别工作', () => {
  assert.equal(topicOf('明天要交 deadline'), '工作')
})

test('识别技术', () => {
  assert.equal(topicOf('这个 bug 在数据库层'), '技术')
})

test('识别饮食', () => {
  assert.equal(topicOf('今天中午吃了拉面'), '饮食')
})

test('无关的话没有主题', () => {
  assert.equal(topicOf('哈哈哈哈'), null)
  assert.equal(topicOf(''), null)
})

/* ---------------------------------------------------------- 画像提炼 */

test('同主题出现两次 → 建画像', () => {
  const events = [
    ev('我经常熬夜', 7),
    ev('今天又熬到凌晨', 6),
  ]
  const profiles = deriveProfiles(events, { now: NOW })
  assert.equal(profiles.length, 1)
  assert.equal(profiles[0].topic, '作息')
})

test('只出现一次不建画像', () => {
  const events = [ev('我经常熬夜', 8)]
  assert.equal(deriveProfiles(events, { now: NOW }).length, 0,
    '说一次是状态，不是特征')
})

test('两次但都不重要 → 不建画像', () => {
  const events = [
    ev('今天有点累', 2),
    ev('还是有点累', 3),
  ]
  assert.equal(deriveProfiles(events, { now: NOW }).length, 0)
})

test('一次重要 + 一次普通 → 建画像', () => {
  const events = [
    ev('在赶 deadline', 9),
    ev('又在加班', 4),
  ]
  assert.equal(deriveProfiles(events, { now: NOW }).length, 1)
})

test('★ 三次都重要 → 钉住（不被淘汰）', () => {
  const events = [
    ev('在赶 deadline', 8),
    ev('又要上线', 7),
    ev('项目很急', 6),
  ]
  const profiles = deriveProfiles(events, { now: NOW })
  assert.equal(profiles[0].pinned, true)
})

test('画像用最新的那条事件内容', () => {
  const events = [
    ev('在赶旧的项目', 7, 5),
    ev('在赶新的上线', 7, 1),
  ]
  const profiles = deriveProfiles(events, { now: NOW })
  assert.equal(profiles[0].content, '在赶新的上线')
})

test('两周前的事件不参与画像', () => {
  const events = [
    ev('我经常熬夜', 8, 20),
    ev('今天又熬到凌晨', 8, 21),
  ]
  assert.equal(deriveProfiles(events, { now: NOW }).length, 0)
})

/* ---------------------------------------------------------- 反思提炼 */

test('同主题三次 → 提炼成反思', () => {
  const events = [
    ev('在赶 deadline', 7),
    ev('又要上线', 6),
    ev('项目很急', 5),
  ]
  const reflections = deriveReflections(events, { now: NOW })
  assert.equal(reflections.length, 1)
  assert.ok(reflections[0].text.includes('工作'))
  assert.equal(reflections[0].derivedFrom.length, 3)
})

test('只有两次 → 还不够提炼反思', () => {
  const events = [
    ev('在赶 deadline', 7),
    ev('又要上线', 6),
  ]
  assert.equal(deriveReflections(events, { now: NOW }).length, 0,
    '规律比事实要更谨慎')
})

test('反思文本是自然语言', () => {
  const events = [
    ev('昨天熬夜了', 6),
    ev('今天又熬夜', 6),
    ev('经常凌晨还在写东西', 7),
  ]
  const r = deriveReflections(events, { now: NOW })
  assert.ok(r[0].text.includes('用户'), `实际: ${r[0].text}`)
  assert.ok(r[0].text.includes('3 次'))
})

/* ---------------------------------------------------------- 完整提炼 */

test('consolidate 写画像和反思', () => {
  const store = makeStore()
  store.addEvent({ text: '在赶 deadline', importance: 8 })
  store.addEvent({ text: '又要上线', importance: 7 })
  store.addEvent({ text: '项目很急', importance: 6 })

  const r = consolidate(store, { now: NOW })
  assert.ok(r.profiles >= 1, '应该写了画像')
  assert.ok(r.reflections >= 1, '应该写了反思')
  assert.equal(store.stats().profiles, 1)
  assert.equal(store.stats().reflections, 1)
})

test('重复 consolidate 不产生重复条目', () => {
  const store = makeStore()
  store.addEvent({ text: '在赶 deadline', importance: 8 })
  store.addEvent({ text: '又要上线', importance: 7 })
  store.addEvent({ text: '项目很急', importance: 6 })

  consolidate(store, { now: NOW })
  const after1 = store.stats()
  consolidate(store, { now: NOW })
  const after2 = store.stats()

  assert.equal(after2.profiles, after1.profiles, '画像不该重复')
  assert.equal(after2.reflections, after1.reflections, '反思不该重复')
})

test('空记忆库 consolidate 不炸', () => {
  const store = makeStore()
  assert.doesNotThrow(() => consolidate(store, { now: NOW }))
  assert.equal(store.stats().profiles, 0)
})

test('★ 画像是长期层 —— 事件被淘汰了画像还在', () => {
  const store = makeStore()
  store.addEvent({ text: '在赶 deadline', importance: 8 })
  store.addEvent({ text: '又要上线', importance: 7 })
  consolidate(store, { now: NOW })

  // 模拟 40 天后（事件会过期，画像不会）
  const later = NOW + 40 * DAY
  store.addEvent({ text: '新的事情', importance: 5, ts: later })

  // 事件被清了一部分，但画像还在
  assert.equal(store.stats().profiles, 1, '画像是长期记忆，不该跟着事件消失')
})

