import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryStore, emptyMemory, MEMORY_KEY } from '../src/client/companion/memory/store.js'

/** 可控的内存后端。 */
function memBackend(initial = null) {
  const map = new Map()
  if (initial !== null) map.set(MEMORY_KEY, initial)
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
    removeItem: (k) => { map.delete(k) },
    _raw: () => map.get(MEMORY_KEY),
  }
}

function makeClock(start = 1_700_000_000_000) {
  let t = start
  return { now: () => t, advance: (ms) => { t += ms } }
}

function setup({ initial = null } = {}) {
  const clock = makeClock()
  const backend = memBackend(initial)
  const store = createMemoryStore(backend, () => {}, clock.now)
  store.load()
  return { store, clock, backend }
}

const DAY = 24 * 3600e3

/* ---------------------------------------------------------- 基础 */

test('空存储返回空记忆', () => {
  const { store } = setup()
  assert.deepEqual(store.get(), emptyMemory())
})

test('损坏的 JSON 不抛错', () => {
  const clock = makeClock()
  const warnings = []
  const store = createMemoryStore(memBackend('{ 坏掉的'), (m) => warnings.push(m), clock.now)
  assert.doesNotThrow(() => store.load())
  assert.deepEqual(store.get(), emptyMemory())
  assert.equal(warnings.length, 1)
})

test('缺字段时补齐', () => {
  const { store } = setup({ initial: JSON.stringify({ version: 1 }) })
  assert.deepEqual(store.get().events, [])
  assert.deepEqual(store.get().profiles, [])
})

/* ---------------------------------------------------------- 事件 */

test('加事件并持久化', () => {
  const { store, backend } = setup()
  store.addEvent({ text: '用户在赶 deadline', importance: 8 })
  assert.equal(store.get().events.length, 1)

  const saved = JSON.parse(backend._raw())
  assert.equal(saved.events[0].text, '用户在赶 deadline')
})

test('缺 text 的事件被拒绝', () => {
  const { store } = setup()
  assert.equal(store.addEvent({}), null)
  assert.equal(store.get().events.length, 0)
})

test('重要性被钳制在 1~10', () => {
  const { store } = setup()
  assert.equal(store.addEvent({ text: 'a', importance: 99 }).importance, 10)
  assert.equal(store.addEvent({ text: 'b', importance: -5 }).importance, 1)
  assert.equal(store.addEvent({ text: 'c', importance: 'abc' }).importance, 3)
})

test('默认 kind 是 event', () => {
  const { store } = setup()
  assert.equal(store.addEvent({ text: 'x' }).kind, 'event')
})

/* ---------------------------------------------------------- schedule 特有 */

test('schedule 带 resolvedAt 字段（初始为 null）', () => {
  const { store } = setup()
  const e = store.addEvent({ text: '明天要上线', kind: 'schedule', importance: 8 })
  assert.equal(e.resolvedAt, null)
})

test('非 schedule 的 resolvedAt 恒为 null', () => {
  const { store } = setup()
  const e = store.addEvent({ text: 'x', kind: 'event', resolvedAt: 123 })
  assert.equal(e.resolvedAt, null, '非 schedule 不该有解决时间')
})

test('resolveEvent 标记已解决', () => {
  const { store } = setup()
  const e = store.addEvent({ text: '明天上线', kind: 'schedule' })
  assert.equal(store.resolveEvent(e.id), true)
  assert.ok(store.get().events[0].resolvedAt !== null)
})

test('resolveEvent 对不存在的 id 返回 false', () => {
  const { store } = setup()
  assert.equal(store.resolveEvent('nope'), false)
})

/* ---------------------------------------------------------- 淘汰 */

test('30 天前的事件被清掉', () => {
  const { store, clock } = setup()
  store.addEvent({ text: '很久以前' })
  clock.advance(31 * DAY)
  // 触发一次 prune（通过新增）
  store.addEvent({ text: '新的' })
  assert.equal(store.get().events.length, 1)
  assert.equal(store.get().events[0].text, '新的')
})

test('★ 未解决的 schedule 不因时间淘汰', () => {
  const { store, clock } = setup()
  store.addEvent({ text: '三周前的承诺', kind: 'schedule', importance: 8 })
  clock.advance(31 * DAY)
  store.addEvent({ text: '新的' })

  const texts = store.get().events.map((e) => e.text)
  assert.ok(texts.includes('三周前的承诺'),
    '「三周前承诺的事还没做」恰恰是最该记住的')
})

test('已解决的 schedule 会正常淘汰', () => {
  const { store, clock } = setup()
  const e = store.addEvent({ text: '已经做完的事', kind: 'schedule' })
  store.resolveEvent(e.id)
  clock.advance(31 * DAY)
  store.addEvent({ text: '新的' })

  const texts = store.get().events.map((e) => e.text)
  assert.ok(!texts.includes('已经做完的事'))
})

test('超过 500 条时按重要性淘汰', () => {
  const { store } = setup()
  // 先放一条高重要性的
  store.addEvent({ text: '重要的事', importance: 10 })
  // 再灌满
  for (let i = 0; i < 600; i++) {
    store.addEvent({ text: `普通 ${i}`, importance: 1 })
  }
  assert.equal(store.get().events.length, 500)
  const texts = store.get().events.map((e) => e.text)
  assert.ok(texts.includes('重要的事'), '重要性 10 应该留下')
})

/* ---------------------------------------------------------- 画像 */

test('加画像', () => {
  const { store } = setup()
  store.upsertProfile({ topic: '作息', subTopic: '工作时间', content: '用户偏深夜工作' })
  assert.equal(store.get().profiles.length, 1)
})

test('同 topic+subTopic 覆盖而不是新增', () => {
  const { store } = setup()
  store.upsertProfile({ topic: '作息', subTopic: '工作时间', content: '旧内容' })
  store.upsertProfile({ topic: '作息', subTopic: '工作时间', content: '新内容' })

  assert.equal(store.get().profiles.length, 1)
  assert.equal(store.get().profiles[0].content, '新内容')
})

test('不同 subTopic 算不同画像', () => {
  const { store } = setup()
  store.upsertProfile({ topic: '作息', subTopic: '工作时间', content: 'a' })
  store.upsertProfile({ topic: '作息', subTopic: '起床时间', content: 'b' })
  assert.equal(store.get().profiles.length, 2)
})

test('覆盖时不解除 pinned —— 用户钉住的不该因为更新而丢', () => {
  const { store } = setup()
  store.upsertProfile({ topic: 't', subTopic: 's', content: 'a', pinned: true })
  store.upsertProfile({ topic: 't', subTopic: 's', content: 'b' })
  assert.equal(store.get().profiles[0].pinned, true)
})

/* ---------------------------------------------------------- 反思 */

test('加反思', () => {
  const { store } = setup()
  const r = store.addReflection({ text: '用户是个夜猫子', derivedFrom: ['e_1'] })
  assert.ok(r.id)
  assert.deepEqual(r.derivedFrom, ['e_1'])
})

/* ---------------------------------------------------------- touch */

test('touch 更新访问时间', () => {
  const { store, clock } = setup()
  const e = store.addEvent({ text: 'x' })
  const before = e.lastAccessed
  clock.advance(1000)
  store.touch([e.id])
  assert.ok(store.get().events[0].lastAccessed > before)
})

/* ---------------------------------------------------------- 统计 */

test('stats 返回三类数量', () => {
  const { store } = setup()
  store.addEvent({ text: 'a' })
  store.addEvent({ text: 'b' })
  store.upsertProfile({ topic: 't', subTopic: 's', content: 'c' })
  assert.deepEqual(store.stats(), { profiles: 1, events: 2, reflections: 0 })
})

/* ---------------------------------------------------------- clear */

test('clear 清空并删 key', () => {
  const { store, backend } = setup()
  store.addEvent({ text: 'a' })
  store.clear()
  assert.deepEqual(store.get(), emptyMemory())
  assert.equal(backend._raw(), undefined)
})

/* ---------------------------------------------------------- 写入失败 */

test('后端写入失败不抛错', () => {
  const broken = {
    getItem: () => null,
    setItem: () => { throw new Error('quota exceeded') },
    removeItem: () => {},
  }
  const warnings = []
  const store = createMemoryStore(broken, (m) => warnings.push(m), () => Date.now())
  store.load()
  assert.doesNotThrow(() => store.addEvent({ text: 'x' }))
  assert.ok(warnings.some((w) => w.includes('保存记忆失败')))
})