import { test } from 'node:test'
import assert from 'node:assert/strict'

import { DOMAIN_VERSION, TABLES, defaultSettings, emptyPlan, emptyResearch } from '../lib/domain.js'
import { validate } from '../lib/schema.js'
import { cleanList, cleanText, fail } from '../lib/outcome.js'

const base = () => ({ id: 'w1', topic: '主题', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' })

test('domain · v3 声明了四张新表', () => {
  assert.equal(DOMAIN_VERSION, 3)
  for (const table of ['inspirations', 'works', 'lessons', 'settings']) assert.ok(TABLES[table], table)
})

test('domain · 只有主题的作品会补齐研究、思路和空字段', () => {
  const work = base()
  assert.deepEqual(validate(TABLES.works, work), [])
  assert.equal(work.stage, 'idea')
  assert.deepEqual(work.research, emptyResearch())
  assert.deepEqual(work.plan, emptyPlan())
  assert.deepEqual(work.references, [])
  assert.equal(work.review, null)
  assert.equal(work.bodyBackup, '')
})

test('domain · 作品拒绝未知阶段', () => {
  const issues = validate(TABLES.works, { ...base(), stage: 'shipped' })
  assert.ok(issues.some((issue) => issue.path === 'stage'))
})

test('domain · 复盘数据可选，但必须是非负整数', () => {
  const ok = { ...base(), review: { metrics: { views: 10 } } }
  assert.deepEqual(validate(TABLES.works, ok), [])
  assert.equal(ok.review.url, '')
  assert.equal(ok.review.publishedAt, null)
  assert.ok(validate(TABLES.works, { ...base(), review: { metrics: { views: -1 } } }).length > 0)
})

test('domain · 默认设置可以直接入库', () => {
  const settings = defaultSettings()
  assert.deepEqual(validate(TABLES.settings, settings), [])
  assert.equal(settings.id, 'default')
  assert.deepEqual(settings.research, { autoDefault: false, maxTerms: 2, sources: ['web'] })
})

test('outcome · fail 永远返回列表', () => {
  assert.deepEqual(fail('坏了'), { ok: false, errors: ['坏了'] })
  assert.deepEqual(fail(['a', 'b']), { ok: false, errors: ['a', 'b'] })
})

test('outcome · cleanList 拆逗号、去空、去重、限量', () => {
  assert.deepEqual(cleanList(' a，b, a ,, c', { limit: 2 }), ['a', 'b'])
  assert.deepEqual(cleanList([null, ' x ', undefined, 'x']), ['x'])
  assert.deepEqual(cleanList(['很长的一段'], { max: 2 }), ['很长'])
  assert.deepEqual(cleanList(42), [])
})

test('outcome · cleanText 去空白并截断', () => {
  assert.equal(cleanText('  abc  ', 2), 'ab')
  assert.equal(cleanText(undefined, 5), '')
})
