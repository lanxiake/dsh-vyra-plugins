// 商品页筛选口径与 chips 计数必须同源，否则会出现「有数量、点进去却空」。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { platformStatus, productFilters, productCounts } from '../lib/product-filter.js'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const item = (over = {}) => ({
  kind: 'item', orphan: false, statusCode: '', statusText: '', health: { level: 'g' }, ...over,
})
const draft = (over = {}) => ({ kind: 'draft', status: 'draft', ...over })
const listed = (rows, key) => rows.filter((r) => key === 'all' || r.filters[key])
const decorate = (rows) => rows.map((r) => ({ ...r, filters: productFilters(r) }))

test('现场 bug：平台列表只有中文 status、status_code 为空时，在售有数量也有列表', () => {
  const rows = decorate([
    item({ itemId: 'online-a', title: '在售 A', statusText: '在售' }),
    item({ itemId: 'online-b', title: '在售 B', statusText: '在售' }),
    item({ itemId: 'offline-c', title: '已下架 C', statusText: '已下架' }),
  ])
  const counts = productCounts(rows)
  assert.equal(counts.all, 3)
  assert.equal(counts.online, 2)
  assert.equal(counts.offline, 1)
  assert.deepEqual(listed(rows, 'online').map((r) => r.itemId), ['online-a', 'online-b'])
  assert.deepEqual(listed(rows, 'offline').map((r) => r.itemId), ['offline-c'])
})

test('中文状态优先，缺失或无法识别时才用 status_code 兜底', () => {
  assert.equal(platformStatus({ statusText: '在售', statusCode: '' }), 'online')
  assert.equal(platformStatus({ statusText: '已下架', statusCode: '' }), 'offline')
  assert.equal(platformStatus({ statusText: '已下架', statusCode: '0' }), 'offline')
  assert.equal(platformStatus({ statusText: '', statusCode: '0' }), 'online')
  assert.equal(platformStatus({ statusText: '', statusCode: '1' }), 'offline')
  assert.equal(platformStatus({ statusText: '审核中', statusCode: '0' }), 'online')
  assert.equal(platformStatus({ statusText: '', statusCode: '' }), '')
})

test('每个筛选的数量都与实际能筛出的行数一致', () => {
  const rows = decorate([
    item({ itemId: 'ok-online', statusText: '在售', health: { level: 'g' } }),
    item({ itemId: 'risk-online', statusText: '在售', health: { level: 'r' } }),
    item({ itemId: 'offline', statusText: '已下架', health: { level: 'y' } }),
    item({ itemId: 'orphan', orphan: true, statusText: '平台上已找不到', statusCode: '1', health: { level: 'n' } }),
    draft({ itemId: 'draft', status: 'draft' }),
    draft({ itemId: 'publishing', status: 'publishing' }),
    draft({ itemId: 'unknown', status: 'unknown' }),
    draft({ itemId: 'failed', status: 'failed' }),
    draft({ itemId: 'submitted', status: 'submitted' }),
  ])
  const counts = productCounts(rows)
  assert.deepEqual(counts, { all: 9, online: 2, risk: 2, offline: 2, draft: 3, failed: 1 })
  for (const key of ['all', 'online', 'risk', 'offline', 'draft', 'failed']) {
    assert.equal(listed(rows, key).length, counts[key], `${key} 数量与列表不一致`)
  }
})

test('孤儿只算已下架，不算在售和有风险', () => {
  const row = item({ orphan: true, statusText: '平台上已找不到', statusCode: '1', health: { level: 'n' } })
  assert.deepEqual(productFilters(row), {
    online: false, risk: false, offline: true, draft: false, failed: false,
  })
})

test('健康度齐全不算风险，缺项才算', () => {
  assert.equal(productFilters(item({ statusText: '在售', health: { level: 'g' } })).risk, false)
  assert.equal(productFilters(item({ statusText: '在售', health: { level: 'y' } })).risk, true)
  assert.equal(productFilters(item({ statusText: '在售', health: { level: 'r' } })).risk, true)
  assert.equal(productFilters(item({ statusText: '在售', health: null })).risk, false)
})

test('前端只吃服务端下发的 filters，服务端用同一份函数计数', () => {
  const clientSrc = readFileSync(`${ROOT}client.js`, 'utf8')
  const body = clientSrc.slice(clientSrc.indexOf('function ProductsTab'), clientSrc.indexOf('function ProductDialog'))
  assert.ok(body.includes('r.filters[filter]'), '前端筛选必须用服务端下发的 filters')
  assert.ok(!body.includes("r.statusCode === '0'"), '前端不能再看 statusCode 判在售')
  assert.ok(!body.includes("r.statusText === '在售'"), '前端不能再自己用中文状态判在售')

  const indexSrc = readFileSync(`${ROOT}index.js`, 'utf8')
  assert.ok(indexSrc.includes("from './lib/product-filter.js'"), 'products 必须用统一判定')
  assert.ok(indexSrc.includes('row.filters = productFilters(row)'), '每行必须带 filters')
  assert.ok(indexSrc.includes('const counts = productCounts(rows)'), 'counts 必须用同一份函数')
})
