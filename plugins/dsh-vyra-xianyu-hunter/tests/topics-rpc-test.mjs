// 商机课题 RPC：迁移、立题（规则模式）、建课题、三分类、改判、详情、改意图、删除。
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { apply } from '../lib/index.js'

const dataDir = mkdtempSync(join(tmpdir(), 'xianyu-hunter-topics-'))

// 旧版数据：一个关键词对象 + 一个卖家对象，用来验证迁移
writeFileSync(join(dataDir, 'subjects.json'), JSON.stringify({ items: [
  { id: 'kw-old', type: 'keyword', name: '小红书下载', cadence: 'daily', params: { keyword: '小红书下载' } },
  { id: 'seller-x', type: 'seller', name: '卖家「码上上架」', cadence: 'manual', params: { sellerId: '码上上架' } },
] }))

/** 造一行快照 */
const snap = (keyword, day, items) => JSON.stringify({ _keyword: keyword, _ts: `${day}T08:00:00Z`, reported_match_count: 100, items })
const I1001 = { item_id: '1001', title: '微信小程序代上架 个人企业都可', price: '¥99', extra: '35人想要', seller_nick: '码上上架' }
writeFileSync(join(dataDir, 'snapshots-2026-12-17.jsonl'), [
  snap('微信小程序代发布', '2026-12-17', [
    I1001,
    { item_id: '1002', title: '小程序上架全流程视频教程', price: '¥9.9', extra: '12人想要', seller_nick: '教程铺' },
    { item_id: '1003', title: '【直充】新浪微博vip会员月卡', price: '¥6', extra: '300人想要', seller_nick: '充值号' },
  ]),
  snap('APP代发布', '2026-12-17', [
    { item_id: '1004', title: 'APP应用商店代上架 华为小米vivo', price: '¥199', extra: '20人想要', seller_nick: '安卓上架工作室' },
  ]),
].join('\n') + '\n')
writeFileSync(join(dataDir, 'snapshots-2026-12-18.jsonl'), snap('APP代发布', '2026-12-18', [
  I1001,
  { item_id: '1004', title: 'APP应用商店代上架 华为小米vivo', price: '¥199', extra: '26人想要', seller_nick: '安卓上架工作室' },
]) + '\n')

const routes = []
const disposers = []
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  get: () => undefined, // 没有 llm：全程走规则
  effect(factory, key) {
    if (key === 'xianyu-hunter.auto-collect') return () => {} // 测试里不能真去采集
    const dispose = factory()
    if (typeof dispose === 'function') disposers.push(dispose)
    return dispose
  },
  inject(_names, callback) { callback(this) },
  tools: { register: () => () => {} },
  webServer: { register(route) { routes.push(route); return async () => {} } },
}
apply(ctx, { dataDir, snapshotDir: dataDir, inventoryFile: join(dataDir, 'inventory.json') })
const route = routes.find((r) => r.path === '/api/xianyu-hunter/rpc')

/** 调一次 RPC，断言成功并返回 data */
async function rpc(body) {
  const stream = Readable.from([Buffer.from(JSON.stringify(body))])
  stream.socket = { remoteAddress: '127.0.0.1' }
  const out = { status: 0, body: '' }
  await route.handler(stream, { writeHead(status) { out.status = status }, end(text) { out.body = text } })
  const payload = JSON.parse(out.body)
  assert.equal(payload.ok, true, `${body.action}: ${payload.error}`)
  return payload.data
}
const subjectsOnDisk = () => JSON.parse(readFileSync(join(dataDir, 'subjects.json'), 'utf8')).items

/* 1. 迁移：一次、幂等 */
const listed = await rpc({ action: 'topics.list' })
const migrated = listed.topics.find((t) => t.migratedFrom === 'kw-old')
assert.ok(migrated, '旧关键词对象迁成课题')
assert.equal(migrated.need, '小红书下载')
assert.equal(migrated.keywords[0].subjectId, 'kw-old')
assert.equal(migrated.intent.core, '下载')
const watchTopic = listed.topics.find((t) => t.watchTargets.length)
assert.equal(watchTopic.watchTargets[0].subjectId, 'seller-x')
assert.equal((await rpc({ action: 'topics.list' })).topics.length, listed.topics.length, '再读不重复迁移')

/* 2. 立题（规则模式，不预检） */
const need = '微信小程序、APP、网站代发布'
const understood = await rpc({ action: 'topics.understand', need, probe: false })
assert.equal(understood.mode, 'rule')
assert.equal(understood.intent.core, '代发布')
assert.deepEqual(understood.intent.objects, ['微信小程序', 'APP', '网站'])
assert.deepEqual(understood.keywords.map((k) => k.word), ['微信小程序代发布', 'APP代发布', '网站代发布'])

/* 3. 建课题：没勾的词不建采集对象 */
const created = await rpc({
  action: 'topics.create',
  need,
  intent: { ...understood.intent, exclude: ['源码'] },
  keywords: understood.keywords.map((k) => ({ ...k, enabled: k.word !== '网站代发布' })),
})
const topic = created.topic
assert.equal(topic.stage, 'collect')
assert.ok(topic.keywords.filter((k) => k.enabled).every((k) => k.subjectId), '启用的词都有采集对象')
assert.ok(subjectsOnDisk().some((s) => s.type === 'keyword' && s.name === 'APP代发布'))
assert.ok(!subjectsOnDisk().some((s) => s.name === '网站代发布'), '没勾的词不建对象')
assert.equal(topic.latestDay, '2026-12-18')

/* 4. 三分类：跨词去重 + 规则判定 */
const pool = await rpc({ action: 'topics.items', id: topic.id })
assert.equal(pool.mode, 'rule')
assert.equal(pool.items.length, 4, '跨词去重后 4 条')
const byId = Object.fromEntries(pool.items.map((it) => [it.itemId, it]))
assert.equal(byId['1001'].class, 'direct')
assert.deepEqual(byId['1001'].keywords, ['微信小程序代发布', 'APP代发布'])
assert.equal(byId['1002'].class, 'alternative')
assert.equal(byId['1003'].class, 'irrelevant')
assert.equal(byId['1004'].class, 'direct')
assert.deepEqual(pool.counts, { direct: 2, alternative: 1, irrelevant: 1 })
assert.equal(pool.items[0].itemId, '1003', '按想要数降序')

/* 5. 改判 + 详情 */
await rpc({ action: 'topics.judge', id: topic.id, itemId: '1002', class: 'direct', reason: '一条龙含代上架' })
const d2 = await rpc({ action: 'topics.item', id: topic.id, itemId: '1002' })
assert.equal(d2.judge.class, 'direct')
assert.equal(d2.judge.mode, 'manual')
assert.equal(d2.judge.auto.class, 'alternative', '保留自动判定可对照')
const d4 = await rpc({ action: 'topics.item', id: topic.id, itemId: '1004' })
assert.deepEqual(d4.history.map((r) => [r.day, r.want]), [['2026-12-17', 20], ['2026-12-18', 26]])

/* 6. 报告按课题判定过滤：微信小程序代发布那天 3 条里剔除 1 条（微博会员） */
const wxSubject = topic.keywords.find((k) => k.word === '微信小程序代发布').subjectId
const rep = await rpc({ action: 'report', id: wxSubject })
assert.equal(rep.latest.dropped, 1)

/* 7. 改意图：intentHash 变；手动改判保留；清除改判后按新意图重判 */
const updated = await rpc({ action: 'topics.update', id: topic.id, intent: { ...topic.intent, exclude: ['源码', '教程'] } })
assert.equal(updated.intentChanged, true)
assert.equal(updated.topic.intent.source, 'manual')
const pool2 = await rpc({ action: 'topics.items', id: topic.id })
assert.equal(pool2.items.find((it) => it.itemId === '1002').class, 'direct', '手动改判跨意图保留')
await rpc({ action: 'topics.judge', id: topic.id, itemId: '1002', class: '' })
const pool3 = await rpc({ action: 'topics.items', id: topic.id })
assert.equal(pool3.items.find((it) => it.itemId === '1002').class, 'irrelevant', '新意图排除了教程')

/* 8. 删除：课题独占的搜索词对象一并删，别的不动 */
const removed = await rpc({ action: 'topics.delete', id: topic.id })
assert.equal(removed.removed, true)
assert.ok(!(await rpc({ action: 'topics.list' })).topics.some((t) => t.id === topic.id))
assert.ok(!subjectsOnDisk().some((s) => s.name === 'APP代发布'))
assert.ok(subjectsOnDisk().some((s) => s.id === 'kw-old'))

for (const dispose of disposers) {
  try { dispose() } catch { /* 清理 */ }
}
console.log('topics-rpc-test ok')
