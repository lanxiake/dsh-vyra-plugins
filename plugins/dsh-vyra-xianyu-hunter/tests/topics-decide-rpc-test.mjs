// 第 3 期 RPC：结论草稿 / 决策留档 / 复盘 / 按形态出方案 / 交付方式 AI 归类 / 课题级告警。
// 假采集器出数据；模型用可开关的假 llm（按系统提示词认出是哪种请求）。
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { apply } from '../lib/index.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const dataDir = mkdtempSync(join(tmpdir(), 'xianyu-hunter-decide-'))
writeFileSync(join(dataDir, 'fake-search.json'), JSON.stringify({
  微信小程序代发布: [
    { item_id: '3001', title: '微信小程序代上架 个人企业都可', price: '¥99', extra: '35人想要', seller_nick: '码上上架' },
    { item_id: '3002', title: '小程序上架全流程视频教程', price: '¥9.9', extra: '12人想要', seller_nick: '教程铺' },
  ],
  APP代发布: [
    { item_id: '3003', title: 'APP应用商店代上架 华为小米vivo', price: '¥199', extra: '26人想要', seller_nick: '安卓上架工作室' },
  ],
}))
writeFileSync(join(dataDir, 'fake-details.json'), JSON.stringify({
  3001: { browse: 700, want: 35, publishedAt: '2026-11-20T10:00:00', description: '资料齐当天提交，被拒免费改', sellerItemCount: 38 },
  3003: { browse: 520, want: 26, publishedAt: '2026-12-01T10:00:00', description: '华为小米vivo应用商店全包', sellerItemCount: 412 },
}))

/** 假模型：llmOn=false 时宿主没有 llm；回复按系统提示词区分 */
let llmOn = false
const replies = {
  draft: JSON.stringify({ 建议: 'go', 结论: '需求在，竞争不算挤，可以做', 依据: ['想要合计 61，2 个卖家', '价格中位 149 元，能赚 88 元'], 缺口: ['没有退款率'] }),
  plan: JSON.stringify({ 角度: [
    { 名: 'A', 主题: '功能流', 标题: '微信小程序代上架 流程透明', 介绍: '服务流程：① 发需求 ② 准备资料。交付周期 3 个工作日。你需要提供营业执照。被拒免费改。' },
    { 名: 'B', 主题: '痛点流', 标题: '小程序老被驳回？交给我', 介绍: '包过！拍下就行。' },
    { 名: 'C', 主题: '价格流', 标题: '89元 小程序代上架', 介绍: '到手 89，服务流程三步，3 个工作日，提供资料即可，没通过免费改。' },
  ] }),
  delivery: JSON.stringify({ 卖家: [{ 名: '码上上架', 交付方式: '远程代操作', 卖点: ['被拒免费改'] }] }),
}
const fakeLlm = {
  stream({ system }) {
    const key = system.includes('选品顾问') ? 'draft' : system.includes('闲鱼文案写手') ? 'plan' : system.includes('交付方式') ? 'delivery' : ''
    return (async function* gen() { yield { type: 'text-delta', text: replies[key] || '' } })()
  },
}

const routes = []
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  get(name) {
    if (!llmOn) return undefined
    if (name === 'llm') return fakeLlm
    if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'fake-1' }) }
    return undefined
  },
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

/* 0. 建一个「代办服务」课题并跑完一轮采集 */
const need = '微信小程序、APP代发布'
const understood = await rpc({ action: 'topics.understand', need, probe: false })
const { topic } = await rpc({
  action: 'topics.create',
  need,
  intent: { ...understood.intent, form: 'service' },
  keywords: understood.keywords.filter((k) => /小程序|APP/.test(k.word)),
})
assert.equal(topic.intent.form, 'service')
let job = (await rpc({ action: 'topics.collect', id: topic.id })).job
for (let i = 0; i < 100 && job.status === 'running'; i += 1) {
  await wait(100)
  job = (await rpc({ action: 'topics.collectStatus', jobId: job.id })).job
}
assert.equal(job.phase, 'done', job.error || '')

/* 1. 结论草稿：没模型不出草稿；有模型出草稿并挑出清单外的数字 */
const none = await rpc({ action: 'topics.draft', id: topic.id })
assert.equal(none.mode, 'none')
assert.ok(none.facts.length > 3)
llmOn = true
const drafted = await rpc({ action: 'topics.draft', id: topic.id })
llmOn = false
assert.equal(drafted.mode, 'ai')
assert.equal(drafted.draft.suggest, 'go')
assert.ok(drafted.unverified.includes('88'), `编出来的 88 元要被挑出来：${drafted.unverified}`)

/* 2. 决策：校验；保存后留档、课题记引用、频率与阶段跟着变 */
assert.match((await call({ action: 'topics.decide', id: topic.id, verdict: 'maybe', reason: 'x' })).error, /做 \/ 观望 \/ 放弃/)
assert.match((await call({ action: 'topics.decide', id: topic.id, verdict: 'go', reason: '' })).error, /理由/)
const decided = await rpc({ action: 'topics.decide', id: topic.id, verdict: 'go', reason: '需求在，头部不垄断', draft: '建议做' })
assert.equal(decided.topic.decision.verdict, 'go')
assert.equal(decided.topic.cadence, 'daily')
assert.equal(decided.topic.stage, 'plan')
assert.equal(decided.decision.snapshot.kpis.wantTotal, 61)
assert.equal(decided.decision.draft, '建议做')
assert.ok(existsSync(join(dataDir, 'decisions.jsonl')))
const watched = await rpc({ action: 'topics.decide', id: topic.id, verdict: 'watch', reason: '先看两轮' })
assert.equal(watched.topic.cadence, 'every3d')
assert.equal(watched.topic.status, 'watching')
assert.equal(watched.topic.stage, 'track')
const subjectsFile = JSON.parse(readFileSync(join(dataDir, 'subjects.json'), 'utf8')).items
const kwIds = watched.topic.keywords.map((k) => k.subjectId).filter(Boolean)
assert.ok(kwIds.length && kwIds.every((id) => subjectsFile.find((s) => s.id === id).cadence === 'every3d'), '课题频率同步到搜索词对象')
assert.deepEqual((await rpc({ action: 'topics.decisions', id: topic.id })).items.map((d) => d.verdict), ['watch', 'go'])
const listed = (await rpc({ action: 'topics.list' })).topics.find((t) => t.id === topic.id)
assert.equal(listed.decision.verdict, 'watch')

/* 3. 复盘：数据没变 → 都持平，判断成立；带决策历史与下次复采时间 */
const review = await rpc({ action: 'topics.review', id: topic.id })
assert.equal(review.decision.verdict, 'watch')
assert.equal(review.history.length, 2)
assert.ok(review.rows.length >= 8)
assert.equal(review.rows.find((r) => r.key === 'wantTotal').tone, 'same')
assert.equal(review.summary.holds, true)
assert.equal(review.cadence, 'every3d')
assert.ok(Number.isFinite(review.nextDueAt))

/* 4. 方案：没模型走服务类模板（不写网盘、必答项齐）；默认读缓存；有模型 refresh 后逐套查风险 */
const tpl = await rpc({ action: 'topics.plan', id: topic.id })
assert.equal(tpl.mode, 'template')
assert.equal(tpl.form, 'service')
assert.deepEqual(tpl.must, ['服务流程', '交付周期', '买家需提供什么', '不成功怎么办'])
assert.deepEqual(tpl.slots.map((s) => s.title), ['服务流程图', '案例截图', '价格表'])
assert.equal(tpl.plans.length, 3)
assert.ok(tpl.plans.every((p) => p.check.missing.length === 0 && !/网盘/.test(p.desc)))
assert.ok(tpl.samples.length >= 1 && tpl.samples.every((s) => ['3001', '3003'].includes(s.itemId)), '样本只来自直接竞品')
assert.equal(tpl.price.p50, 149)
assert.ok(tpl.price.main > 0)
assert.equal((await rpc({ action: 'topics.plan', id: topic.id })).cached, true)
llmOn = true
const ai = await rpc({ action: 'topics.plan', id: topic.id, refresh: true })
llmOn = false
assert.equal(ai.mode, 'ai')
assert.deepEqual(ai.plans[0].check.missing, [])
assert.ok(ai.plans[1].check.risks.some((r) => r.includes('包过')))
assert.ok(ai.plans[1].check.missing.includes('服务流程'))
const exported = await rpc({ action: 'topics.planExport', id: topic.id, key: 'C' })
assert.match(exported.content, /^# 89元 小程序代上架/)
assert.match(exported.content, /## 必答项\n- \[x\] 服务流程/)

/* 5. 旧逐词方案：搜索词属于服务课题 → 按服务口径，不查许可 */
const legacyPlan = await rpc({ action: 'plan', id: kwIds[0] })
assert.equal(legacyPlan.form, 'service')
assert.equal(legacyPlan.compliance.licenseWarning, null)

/* 6. 交付方式 AI 归类：写缓存，分析页优先用 */
assert.equal((await rpc({ action: 'topics.classifyDelivery', id: topic.id })).mode, 'none')
llmOn = true
const cls = await rpc({ action: 'topics.classifyDelivery', id: topic.id })
llmOn = false
assert.deepEqual([cls.mode, cls.classified], ['ai', 1])
const ana = await rpc({ action: 'topics.analysis', id: topic.id })
const seller = ana.sellers.find((s) => s.name === '码上上架')
assert.deepEqual([seller.delivery, seller.deliverySource, seller.pitch], ['远程代操作', 'ai', ['被拒免费改']])

/* 7. 课题级告警：规则校验；求值按课题指标触发，告警带 topicId；跟踪页拿到规则、告警、指标当前值 */
assert.match((await call({ action: 'watch.upsert', watch: { topicId: topic.id, metric: 'supply', op: '>=', threshold: 1 } })).error, /不支持指标/)
assert.match((await call({ action: 'watch.upsert', watch: { topicId: topic.id, metric: 'sellers', op: '>=', threshold: '' } })).error, /阈值/)
const rule = (await rpc({ action: 'watch.upsert', watch: { topicId: topic.id, metric: 'sellers', op: '>=', threshold: '2', level: 'warn', channels: ['panel'] } })).watch
assert.equal(rule.threshold, 2)
const ev = await rpc({ action: 'watch.evaluate' })
assert.equal(ev.created, 1)
assert.equal(ev.alerts[0].topicId, topic.id)
assert.equal((await rpc({ action: 'watch.evaluate' })).created, 0, '6 小时节流：lastFiredAt 已保存')
const tw = await rpc({ action: 'topics.watches', id: topic.id })
assert.deepEqual(tw.rules.map((r) => r.id), [rule.id])
assert.equal(tw.alerts.length, 1)
assert.equal(tw.metrics.find((m) => m.key === 'sellers').value, 2)
assert.equal(tw.metrics.find((m) => m.key === 'sellers').label, '卖家数')
assert.equal(tw.cadence, 'every3d')

/* 8. 盯梢对象：新增商品 / 卖家、去重、删除并清理孤立 subject */
assert.match((await call({ action: 'topics.watchAdd', id: topic.id, type: 'keyword', value: 'x' })).error, /商品或卖家/)
assert.match((await call({ action: 'topics.watchAdd', id: topic.id, type: 'item', value: '不是链接' })).error, /看不懂这个链接/)
const addSeller = await rpc({ action: 'topics.watchAdd', id: topic.id, type: 'seller', value: '码上上架' })
assert.equal(addSeller.target.type, 'seller')
assert.equal(addSeller.target.name, '码上上架')
assert.equal(addSeller.target.wantTotal, 35)
assert.equal(addSeller.target.priceMedian, 99)
const sellerId = addSeller.target.subjectId
assert.match((await call({ action: 'topics.watchAdd', id: topic.id, type: 'seller', value: '码上上架' })).error, /已经在盯梢/)
const subjAfterAdd = JSON.parse(readFileSync(join(dataDir, 'subjects.json'), 'utf8')).items
const sellerSub = subjAfterAdd.find((s) => s.id === sellerId)
assert.equal(sellerSub.type, 'seller')
assert.equal(sellerSub.cadence, 'manual')
const addItem = await rpc({ action: 'topics.watchAdd', id: topic.id, type: 'item', value: 'https://www.goofish.com/item?id=1029631392052' })
assert.equal(addItem.target.type, 'item')
assert.equal(addItem.target.name, '商品 1029631392052')
assert.equal(addItem.target.wantTotal, null)
const itemSub = JSON.parse(readFileSync(join(dataDir, 'subjects.json'), 'utf8')).items.find((s) => s.id === addItem.target.subjectId)
assert.equal(itemSub.type, 'item')
assert.equal(itemSub.params.itemId, '1029631392052')
const review2 = await rpc({ action: 'topics.review', id: topic.id })
assert.deepEqual(review2.watchTargets.map((w) => w.subjectId).sort(), [sellerId, addItem.target.subjectId].sort())
const rmSeller = await rpc({ action: 'topics.watchRemove', id: topic.id, subjectId: sellerId })
assert.equal(rmSeller.droppedSubject, true)
assert.ok(!JSON.parse(readFileSync(join(dataDir, 'subjects.json'), 'utf8')).items.some((s) => s.id === sellerId))
assert.match((await call({ action: 'topics.watchRemove', id: topic.id, subjectId: sellerId })).error, /不在当前课题/)
const rmItem = await rpc({ action: 'topics.watchRemove', id: topic.id, subjectId: addItem.target.subjectId })
assert.equal(rmItem.droppedSubject, true)
assert.equal((await rpc({ action: 'topics.review', id: topic.id })).watchTargets.length, 0)

/* 9. 旧逐词告警规则迁成课题规则：同名指标替换，无对应口径与重复的跳过 */
const legacyKw = kwIds[0]
for (const watch of [
  { id: 'w-old-price', subjectId: legacyKw, metric: 'priceMedian', op: '>=', threshold: 60, level: 'warn', channels: ['panel'] },
  { id: 'w-old-want', subjectId: legacyKw, metric: 'wantTotal', op: '>=', threshold: 100, level: 'warn', channels: ['panel', 'im'] },
  { id: 'w-old-supply', subjectId: legacyKw, metric: 'supply', op: '>=', threshold: 1000, level: 'warn', channels: ['panel'] },
  { id: 'w-old-density', subjectId: legacyKw, metric: 'wantDensity', op: '>=', threshold: 5, level: 'warn', channels: ['panel'] },
]) await rpc({ action: 'watch.upsert', watch })
const beforeMigrate = await rpc({ action: 'topics.watches', id: topic.id })
assert.equal(beforeMigrate.legacyRules, 4)
const migrated = await rpc({ action: 'topics.migrateWatches', id: topic.id })
assert.equal(migrated.added, 2)
assert.equal(migrated.removed, 2)
assert.deepEqual(migrated.skipped.map((s) => s.metric).sort(), ['supply', 'wantDensity'])
assert.equal(migrated.legacyRules, 2)
assert.deepEqual(migrated.rules.filter((r) => r.legacyFrom).map((r) => [r.metric, r.op, r.threshold, r.legacyFrom]).sort(), [
  ['priceMedian', '>=', 60, 'w-old-price'],
  ['wantTotal', '>=', 100, 'w-old-want'],
])
const migratedWant = migrated.rules.find((r) => r.legacyFrom === 'w-old-want')
assert.deepEqual(migratedWant.channels, ['panel', 'im'])
assert.equal('subjectId' in migratedWant, false)
const watchFile = JSON.parse(readFileSync(join(dataDir, 'watches.json'), 'utf8')).items
assert.ok(watchFile.some((w) => w.id === 'w-old-supply' && w.subjectId === legacyKw), '无对应口径的旧规则保留')
assert.ok(watchFile.some((w) => w.id === 'w-old-density' && w.subjectId === legacyKw))
assert.ok(!watchFile.some((w) => w.id === 'w-old-price' || w.id === 'w-old-want'))
assert.ok(watchFile.filter((w) => w.topicId === topic.id).every((w) => w.metric !== 'priceMedian' || w.threshold === 60))
const again = await rpc({ action: 'topics.migrateWatches', id: topic.id })
assert.equal(again.added, 0)
assert.equal(again.removed, 0)
assert.equal(again.skipped.length, 2)

console.log('topics-decide-rpc-test ok')
