// 第 2 期 RPC：topics.collect 任务轮询（假采集器）、topics.analysis、topics.item 详情字段、topics.fetchDetail。
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { apply } from '../lib/index.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const dataDir = mkdtempSync(join(tmpdir(), 'xianyu-hunter-analysis-'))
const I2001 = { item_id: '2001', title: '微信小程序代上架 个人企业都可', price: '¥99', extra: '35人想要', seller_nick: '码上上架' }

// 假采集器的数据：两个词，2001 被两个词同时搜到
writeFileSync(join(dataDir, 'fake-search.json'), JSON.stringify({
  微信小程序代发布: [I2001, { item_id: '2002', title: '小程序上架全流程视频教程', price: '¥9.9', extra: '12人想要', seller_nick: '教程铺' }],
  APP代发布: [I2001, { item_id: '2003', title: 'APP应用商店代上架 华为小米vivo', price: '¥199', extra: '26人想要', seller_nick: '安卓上架工作室' }],
}))
writeFileSync(join(dataDir, 'fake-details.json'), JSON.stringify({
  2001: { title: '微信小程序代上架 个人企业都可 被拒免费改', browse: 700, want: 35, publishedAt: '2026-11-20T10:00:00', sold: '20+', soldNum: 20, sellerItemCount: 38, sellerNick: '码上上架' },
  2003: { browse: 520, want: 26, publishedAt: '2026-12-01T10:00:00', sellerItemCount: 412, sellerNick: '安卓上架工作室' },
}))
// 更早一天的快照：2001 当时 30 想要 → 单品想要增量 5
writeFileSync(join(dataDir, 'snapshots-2026-12-01.jsonl'), JSON.stringify({
  _keyword: '微信小程序代发布', _ts: '2026-12-01T08:00:00', reported_match_count: 20, items: [{ ...I2001, extra: '30人想要' }],
}) + '\n')

const routes = []
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  get: () => undefined, // 没有 llm：判定走规则
  effect(factory, key) {
    if (key === 'xianyu-hunter.auto-collect') return () => {}
    return factory()
  },
  inject(_names, callback) { callback(this) },
  tools: { register: () => () => {} },
  webServer: { register(route) { routes.push(route); return async () => {} } },
}
apply(ctx, {
  dataDir,
  snapshotDir: dataDir,
  inventoryFile: join(dataDir, 'inventory.json'),
  collectScript: resolve(HERE, 'fixtures', 'fake-collect.mjs'),
  collectCommand: process.execPath,
  collectPrefix: ['--no-warnings'],
})
const route = routes.find((r) => r.path === '/api/xianyu-hunter/rpc')

/** 调一次 RPC，返回原始 { ok, data, error } */
async function call(body) {
  const stream = Readable.from([Buffer.from(JSON.stringify(body))])
  stream.socket = { remoteAddress: '127.0.0.1' }
  const out = { body: '' }
  await route.handler(stream, { writeHead() {}, end(text) { out.body = text } })
  return JSON.parse(out.body)
}
/** 调一次 RPC，断言成功并返回 data */
async function rpc(body) {
  const payload = await call(body)
  assert.equal(payload.ok, true, `${body.action}: ${payload.error}`)
  return payload.data
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/* 1. 建课题（规则立题，不预检） */
const need = '微信小程序、APP、网站代发布'
const understood = await rpc({ action: 'topics.understand', need, probe: false })
const { topic } = await rpc({
  action: 'topics.create',
  need,
  intent: understood.intent,
  keywords: understood.keywords.map((k) => ({ ...k, enabled: k.word !== '网站代发布' })),
})

/* 2. topics.collect 立即返回任务，轮询到结束 */
const { job } = await rpc({ action: 'topics.collect', id: topic.id })
assert.equal(job.status, 'running')
let status = job
for (let i = 0; i < 100 && status.status === 'running'; i += 1) {
  await wait(100)
  status = (await rpc({ action: 'topics.collectStatus', jobId: job.id })).job
}
assert.equal(status.phase, 'done', status.error || '')
assert.equal(status.status, 'partial', '2002 没有假详情 → 有一条失败')
assert.deepEqual(status.judge.counts, { direct: 2, alternative: 1, irrelevant: 0 })
assert.equal(status.detail.round, 'first')
assert.deepEqual([status.detail.planned, status.detail.fetched, status.detail.failed], [3, 2, 1], '首轮：2 条直接竞品 + 1 条替代形态补位')
assert.equal((await rpc({ action: 'topics.collectStatus', id: topic.id })).job.id, job.id, '按课题取最近任务')

/* 3. 冷却：刚采完再采被拒 */
const again = await call({ action: 'topics.collect', id: topic.id })
assert.equal(again.ok, false)
assert.match(again.error, /采集冷却中/)

/* 4. topics.analysis */
const a = await rpc({ action: 'topics.analysis', id: topic.id })
assert.deepEqual(a.counts, { direct: 2, alternative: 1, detail: 2 })
assert.equal(a.unjudged, 0)
assert.equal(a.kpis.wantTotal.value, 61)
assert.equal(a.kpis.sellers.value, 2)
assert.equal(a.kpis.conv.value, 0.05, '35/700 与 26/520 都是 0.05')
assert.equal(a.kpis.wantDelta.value, 5, '2001：30 → 35')
assert.deepEqual(a.keywords.map((k) => [k.word, k.direct, k.unique]), [['微信小程序代发布', 1, 0], ['APP代发布', 2, 1]])
assert.equal(a.sellers[1].type, '铺货')
assert.equal(a.score.calibrating, true)
assert.ok(Number.isFinite(a.score.score))
assert.equal(a.quality.partial, true, '直接竞品只有 2 条')

/* 5. 课题摘要用新口径机会分，详情数来自 details 文件 */
const listed = (await rpc({ action: 'topics.list' })).topics.find((t) => t.id === topic.id)
assert.equal(listed.score, a.score.score)
assert.equal(listed.scorePartial, true)
assert.equal(listed.detailCount, 2)

/* 6. 商品抽屉：详情字段 + 派生字段 */
const d1 = await rpc({ action: 'topics.item', id: topic.id, itemId: '2001' })
assert.equal(d1.item.detail.browse, 700)
assert.equal(d1.item.title, '微信小程序代上架 个人企业都可 被拒免费改', '有详情时用详情接口的精确标题')
assert.equal(d1.item.detail.sold, '20+')
assert.equal(d1.item.conv, 0.05)
assert.ok(d1.item.ageDays >= 1)
assert.deepEqual(d1.history.map((r) => r.want), [30, 35])

/* 7. 抓取详情：失败给出原因；补上数据后成功并返回刷新后的抽屉 */
const miss = await call({ action: 'topics.fetchDetail', id: topic.id, itemId: '2002' })
assert.equal(miss.ok, false)
assert.match(miss.error, /详情为空/)
writeFileSync(join(dataDir, 'fake-details.json'), JSON.stringify({ 2002: { browse: 9800, want: 12, publishedAt: '2025-11-08T10:00:00' } }))
const d2 = await rpc({ action: 'topics.fetchDetail', id: topic.id, itemId: '2002' })
assert.equal(d2.item.detail.browse, 9800)
assert.equal(d2.item.detailFetched, true)
assert.equal((await call({ action: 'topics.fetchDetail', id: topic.id, itemId: 'abc' })).error, '商品 ID 不对')

console.log('topics-analysis-rpc-test ok')
