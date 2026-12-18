// 第 3 期纯函数：决策留档 / 复盘对比 / 结论草稿 / 交付方式 AI 归类 / 课题级告警 / 自动采集选课题。
import assert from 'node:assert/strict'
import { mkdtempSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CADENCE_OF, NEXT_STAGE_OF, STATUS_OF, compareSnapshots, createDecisionLog, decisionRef, makeDecision, reviewSummary, snapshotOf,
} from '../lib/decisions.js'
import { buildDraftMessages, draftText, factsOf, parseDraft, unverifiedNumbers } from '../lib/decide-ai.js'
import { DELIVERY_LABELS, buildDeliveryMessages, parseDelivery, sellerTexts } from '../lib/delivery-ai.js'
import { buildTopicAnalysis } from '../lib/analysis.js'
import { TOPIC_METRICS, dueAlerts, metricLabel, migrateLegacyWatches, topicReport } from '../lib/watch.js'
import { pickAutoRun } from '../lib/topic-jobs.js'

/** 造一份课题分析（只关心 kpis / score / trend / counts） */
function analysis(values, extra = {}) {
  const kpis = {}
  for (const [key, value] of Object.entries(values)) kpis[key] = { key, value, sub: key === 'price' ? 'P25 80 · P75 150' : '' }
  return {
    counts: { direct: 24, alternative: 3, detail: 18 },
    kpis,
    score: { score: values.score ?? 62, partial: false, breakdown: [{ key: 'demand', label: '需求强度', weight: 30, score: 70, evidence: '日均想要中位 1.2' }] },
    trend: { latest: { day: '2026-12-18' }, days: 2, changes: { sellers: 12.5, priceMedian: -18.2, wantTotal: 8 } },
    quality: { partial: false, notes: [] },
    sellers: [{ name: '码上上架', count: 3, share: 0.31, delivery: '远程代操作', itemIds: ['1', '2'] }],
    ...extra,
  }
}

/* 1. 快照与决策记录 */
const then = analysis({ sellers: 40, dailyWant: 1.2, top3: 0.42, price: 99, wantTotal: 800, conv: 0.05, newSellers: 6, wantDelta: 3 })
const snap = snapshotOf(then)
assert.equal(snap.day, '2026-12-18')
assert.equal(snap.kpis.sellers, 40)
assert.equal(snap.score, 62)
assert.deepEqual(snap.breakdown, [{ key: 'demand', label: '需求强度', score: 70 }])
assert.throws(() => makeDecision({ topicId: 't1', verdict: 'maybe', reason: 'x', analysis: then }), /做 \/ 观望 \/ 放弃/)
assert.throws(() => makeDecision({ topicId: 't1', verdict: 'go', reason: '  ', analysis: then }), /理由/)
const rec = makeDecision({ topicId: 't1', verdict: 'go', reason: ' 需求稳、头部不垄断 ', analysis: then, draft: '建议做', now: Date.parse('2026-12-18T10:00:00Z') })
assert.equal(rec.reason, '需求稳、头部不垄断')
assert.equal(rec.at, '2026-12-18T10:00:00.000Z')
assert.equal(rec.score, 62)
assert.equal(rec.draft, '建议做')
assert.deepEqual(Object.keys(decisionRef(rec)), ['id', 'verdict', 'reason', 'at', 'score'])
assert.deepEqual([CADENCE_OF.go, CADENCE_OF.watch, CADENCE_OF.drop], ['daily', 'every3d', 'off'])
assert.deepEqual([STATUS_OF.go, STATUS_OF.watch, STATUS_OF.drop], ['researching', 'watching', 'dropped'])
assert.deepEqual([NEXT_STAGE_OF.go, NEXT_STAGE_OF.drop], ['plan', 'track'])

/* 2. 留档文件只追加，坏行跳过，最新在前 */
const dir = mkdtempSync(join(tmpdir(), 'xh-decisions-'))
const log = createDecisionLog({ file: join(dir, 'decisions.jsonl') })
assert.deepEqual(log.forTopic('t1'), [])
assert.equal(log.latest('t1'), null)
log.append(rec)
appendFileSync(log.file, '{坏行\n')
const rec2 = makeDecision({ topicId: 't1', verdict: 'watch', reason: '等第二轮', analysis: then, now: Date.parse('2026-12-19T10:00:00Z') })
log.append(rec2)
log.append(makeDecision({ topicId: 't2', verdict: 'drop', reason: '别的课题', analysis: then }))
assert.deepEqual(log.forTopic('t1').map((r) => r.verdict), ['watch', 'go'])
assert.equal(log.latest('t1').id, rec2.id)
assert.equal(log.all().length, 3)

/* 3. 复盘：卖家变多 = 变差，日均想要上升 = 变好，变化 < 5% = 持平，缺数据单列 */
const now = analysis({ sellers: 52, dailyWant: 1.5, top3: 0.43, price: 79, wantTotal: 790, conv: null, newSellers: 11, wantDelta: 3 }, { score: { score: 58, partial: false, breakdown: [] } })
const rows = compareSnapshots(snap, snapshotOf(now))
const row = (key) => rows.find((r) => r.key === key)
assert.deepEqual([row('sellers').then, row('sellers').now, row('sellers').delta, row('sellers').trend, row('sellers').tone], [40, 52, 12, 'up', 'worse'])
assert.equal(row('sellers').note, '卖家变多，竞争在加剧')
assert.equal(row('dailyWant').tone, 'better')
assert.equal(row('top3').tone, 'same', '0.42 → 0.43 不到 5%')
assert.equal(row('price').note, '价格在下探')
assert.equal(row('conv').tone, null)
assert.equal(row('conv').note, '缺数据，没法比')
assert.equal(row('score').tone, 'worse')
const sum = reviewSummary(rows, 'go')
assert.deepEqual([sum.better, sum.worse, sum.missing], [1, 4, 1])
assert.equal(sum.holds, false)
assert.match(sum.text, /当初「做」的依据在松动/)
assert.equal(reviewSummary(rows, 'drop').holds, true, '放弃后指标变差 → 放弃仍成立')
assert.equal(reviewSummary(compareSnapshots(snap, null), 'go').holds, null)

/* 4. 结论草稿：事实清单带数；解析校验建议值；清单外的数字被挑出来 */
const topic = { id: 't1', need: '微信小程序、APP、网站代发布', intent: { form: 'service' } }
const facts = factsOf(topic, then)
assert.ok(facts.includes('去重卖家 40 个'))
assert.ok(facts.includes('头部 3 家占全部想要的 42%'))
assert.ok(facts.some((f) => f.startsWith('价格中位 99 元')))
assert.ok(facts.some((f) => f.includes('卖家数 +12.5%') && f.includes('价格中位 -18.2%')))
assert.ok(facts.some((f) => f.includes('码上上架')))
assert.ok(!facts.some((f) => f.includes('null')), '缺数据的指标不进清单')
const msgs = buildDraftMessages(topic, facts)
assert.ok(msgs.system.includes('只能引用事实清单里出现过的数字'))
assert.ok(msgs.user.includes('去重卖家 40 个'))
assert.equal(parseDraft('胡说'), null)
assert.equal(parseDraft('{"建议":"maybe","结论":"x"}'), null)
const draft = parseDraft('```json\n{"建议":"go","结论":"需求稳，可以做","依据":["40 个卖家，头部占 42%","价格中位 99 元，有 35 元利润"],"缺口":["没有退款率"]}\n```')
assert.equal(draft.suggest, 'go')
assert.deepEqual(draft.gaps, ['没有退款率'])
assert.deepEqual(unverifiedNumbers(draft, facts), ['35'], '35 元利润是编的')
assert.equal(draftText(draft), '需求稳，可以做\n- 40 个卖家，头部占 42%\n- 价格中位 99 元，有 35 元利润')

/* 5. 交付方式 AI 归类：选项外改「其他」，卖点必须是原文；分析里 AI 结果优先 */
const items = [
  { itemId: '1', title: '小程序代上架', class: 'direct', seller: '码上上架', want: 30, price: 99, detail: { description: '资料齐当天提交，被拒免费改' } },
  { itemId: '2', title: '上架教程', class: 'direct', seller: '教程铺', want: 10, price: 9.9, detail: null },
]
const base = buildTopicAnalysis({ items, now: Date.parse('2026-12-18T00:00:00Z') })
const list = sellerTexts(base.sellers, base.items)
assert.equal(list.length, 2)
assert.ok(list[0].text.includes('被拒免费改'))
assert.ok(buildDeliveryMessages(list).system.includes(DELIVERY_LABELS.join(' / ')))
const parsed = parseDelivery(JSON.stringify({ 卖家: [
  { 名: '码上上架', 交付方式: '远程代操作', 卖点: ['被拒免费改', '编出来的卖点'] },
  { 名: '教程铺', 交付方式: '直播带教' },
  { 名: '不存在的卖家', 交付方式: '其他' },
] }), list)
assert.deepEqual(parsed, { 码上上架: { delivery: '远程代操作', pitch: ['被拒免费改'] }, 教程铺: { delivery: '其他', pitch: [] } })
assert.equal(parseDelivery('{}', list), null)
const withAi = buildTopicAnalysis({ items, now: Date.parse('2026-12-18T00:00:00Z'), deliveryAi: parsed })
const s1 = withAi.sellers.find((s) => s.name === '码上上架')
assert.deepEqual([s1.delivery, s1.deliverySource, s1.pitch], ['远程代操作', 'ai', ['被拒免费改']])
assert.equal(base.sellers.find((s) => s.name === '教程铺').deliverySource, 'rule')

/* 6. 课题级告警：按 topicId 找课题 report；环比指标是百分数；旧逐词规则不受影响 */
const rep = topicReport(topic, now)
assert.equal(rep.subjectId, 't1')
assert.deepEqual([rep.latest.sellers, rep.latest.priceMedian, rep.latest.priceMedianChange, rep.latest.score], [52, 79, -18.2, 58])
assert.ok(TOPIC_METRICS.every((m) => metricLabel(m) !== m), '每个课题指标都有中文名')
const watches = [
  { id: 'w1', topicId: 't1', metric: 'sellersChange', op: '>=', threshold: 10, level: 'warn', channels: ['panel', 'im'] },
  { id: 'w2', topicId: 't1', metric: 'priceMedianChange', op: '<', threshold: -15, level: 'error' },
  { id: 'w3', topicId: 't1', metric: 'dailyWant', op: '<', threshold: 1 },
  { id: 'w4', subjectId: 'kw-1', metric: 'supply', op: '>=', threshold: 100 },
]
const fired = dueAlerts(watches, new Map([['t1', rep], ['kw-1', { subjectId: 'kw-1', latest: { supply: 120 } }]]), Date.parse('2026-12-18T12:00:00Z'))
assert.deepEqual(fired.map((a) => a.watchId), ['w1', 'w2', 'w4'])
assert.equal(fired[0].topicId, 't1')
assert.equal(fired[0].subjectName, topic.need)
assert.match(fired[0].title, /卖家数环比 % 12\.5 >= 10/)
assert.match(fired[0].detail, /卖家数 52/)
assert.match(fired[0].detail, /环比 价格 -18\.2%、卖家 \+12\.5%/)
assert.equal(fired[2].topicId, null)

/* 7. 自动采集：到期词属于课题 → 跑课题；停采课题不跑；不属于课题的词走旧逐词采集 */
const topics = [
  { id: 'off', cadence: 'off', keywords: [{ subjectId: 'kw-a' }] },
  { id: 'daily', cadence: 'daily', keywords: [{ subjectId: 'kw-b' }, { subjectId: 'kw-c' }] },
]
const due = [{ id: 'kw-a' }, { id: 'kw-x' }, { id: 'kw-c' }]
const plan = pickAutoRun(due, topics)
assert.equal(plan.topic.id, 'daily')
assert.deepEqual(plan.loose.map((s) => s.id), ['kw-x'])
assert.deepEqual(pickAutoRun([{ id: 'kw-a' }], topics), { topic: null, loose: [] })

/* 8. 旧逐词规则迁成课题规则：同口径迁移、重复去重、无对应口径跳过 */
const legacyRules = [
  { id: 'l1', subjectId: 'kw-1', subjectName: '词', metric: 'priceMedian', op: '>=', threshold: 60, level: 'warn', channels: ['panel', 'im'], lastFiredAt: '2026-12-18T00:00:00Z' },
  { id: 'l2', subjectId: 'kw-1', subjectName: '词', metric: 'wantTotal', op: '>=', threshold: '100', level: 'warn', channels: ['panel'] },
  { id: 'l3', subjectId: 'kw-1', metric: 'score', op: '<=', threshold: 40, level: 'warn', channels: ['panel'] },
  { id: 'l4', subjectId: 'kw-1', metric: 'supply', op: '>=', threshold: 1000, level: 'warn', channels: ['panel'] },
  { id: 'l5', subjectId: 'kw-1', metric: 'wantDensity', op: '>=', threshold: 5, level: 'warn', channels: ['panel'] },
  { id: 'l6', subjectId: 'kw-1', metric: 'priceMedian', op: '>=', threshold: 'abc', level: 'warn', channels: ['panel'] },
  { id: 'l7', subjectId: 'kw-2', metric: 'priceMedian', op: '>=', threshold: 1, level: 'warn', channels: ['panel'] },
  { id: 'w-existing', topicId: 't1', metric: 'priceMedian', op: '>=', threshold: 60, level: 'warn', channels: ['panel'] },
]
const migration = migrateLegacyWatches(legacyRules, 't1', new Set(['kw-1']), '2026-12-19T00:00:00.000Z')
assert.deepEqual(migration.add.map((w) => w.metric).sort(), ['score', 'wantTotal'])
assert.deepEqual(migration.removeIds.sort(), ['l1', 'l2', 'l3'])
assert.deepEqual(migration.skipped.map((w) => w.id).sort(), ['l4', 'l5', 'l6'])
assert.deepEqual(migration.skipped.map((w) => w.reason), ['课题口径没有对应指标', '课题口径没有对应指标', '阈值不是数字'])
const migratedWant = migration.add.find((w) => w.metric === 'wantTotal')
assert.equal(migratedWant.id, 'w-mig-l2')
assert.equal(migratedWant.topicId, 't1')
assert.equal(migratedWant.threshold, 100)
assert.equal(migratedWant.legacyFrom, 'l2')
assert.equal(migratedWant.migratedAt, '2026-12-19T00:00:00.000Z')
assert.equal('subjectId' in migratedWant, false)
assert.equal('lastFiredAt' in migratedWant, false)
const migratedScore = migration.add.find((w) => w.metric === 'score')
assert.equal(migratedScore.op, '<=')
assert.deepEqual(migratedScore.channels, ['panel'])
assert.ok(!migration.removeIds.includes('l7'), '别的关键词的规则不动')
const secondPass = migrateLegacyWatches(legacyRules.filter((w) => !migration.removeIds.includes(w.id)), 't1', new Set(['kw-1']))
assert.equal(secondPass.add.length, 0)
assert.equal(secondPass.removeIds.length, 0)
assert.equal(migrateLegacyWatches(null, 't1', []).add.length, 0)

console.log('decide-track-test ok')
