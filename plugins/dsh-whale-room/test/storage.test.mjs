import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createBindingStorage, STORAGE_KEY } from '../src/client/config/storage.js'

/** 一个可控的内存后端。 */
function memBackend(initial = null) {
  const map = new Map()
  if (initial !== null) map.set(STORAGE_KEY, initial)
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
    removeItem: (k) => { map.delete(k) },
    _raw: () => map.get(STORAGE_KEY),
  }
}

test('空存储返回空对象', () => {
  const s = createBindingStorage(memBackend())
  assert.deepEqual(s.load(), {})
})

test('写入后能读回来', () => {
  const s = createBindingStorage(memBackend())
  const bindings = { bookshelf: { capability: 'sessions.list' } }
  assert.equal(s.save(bindings), true)
  assert.deepEqual(s.load(), bindings)
})

test('损坏的 JSON 不会抛错，返回空对象并告警', () => {
  const warnings = []
  const s = createBindingStorage(memBackend('{ 这不是 json'), (m) => warnings.push(m))
  assert.deepEqual(s.load(), {})
  assert.equal(warnings.length, 1)
})

test('存的是数组时被拒绝（应该是对象）', () => {
  const warnings = []
  const s = createBindingStorage(memBackend('[1,2,3]'), (m) => warnings.push(m))
  assert.deepEqual(s.load(), {})
  assert.ok(warnings.some((w) => w.includes('不是一个对象')))
})

test('存的是 null 时返回空对象', () => {
  const s = createBindingStorage(memBackend('null'))
  assert.deepEqual(s.load(), {})
})

test('后端写入失败时 save 返回 false，不抛错', () => {
  const warnings = []
  const broken = {
    getItem: () => null,
    setItem: () => { throw new Error('quota exceeded') },
    removeItem: () => {},
  }
  const s = createBindingStorage(broken, (m) => warnings.push(m))
  assert.equal(s.save({ a: 1 }), false)
  assert.ok(warnings.some((w) => w.includes('保存配置失败')))
})

test('clear 之后读回空对象', () => {
  const backend = memBackend()
  const s = createBindingStorage(backend)
  s.save({ a: { capability: 'x' } })
  assert.notDeepEqual(s.load(), {})
  assert.equal(s.clear(), true)
  assert.deepEqual(s.load(), {})
})

test('未知字段原样保留 —— 前向兼容', () => {
  // 将来加了新字段，旧版本不该把它删掉
  const s = createBindingStorage(memBackend())
  s.save({ bookshelf: { capability: 'a', futureField: 'keep me' } })
  assert.equal(s.load().bookshelf.futureField, 'keep me')
})

test('存储 key 带版本号，避免读到不兼容的旧结构', () => {
  assert.match(STORAGE_KEY, /:v\d+$/)
})