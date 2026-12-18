// 课题分析纯函数：派生字段、5.4 指标、分组、卖家卡片、环比、5 维机会分。
import assert from 'node:assert/strict'
import { buildTopicAnalysis, deliveryOf, deriveItem, pitchOf, scoreTopic } from '../lib/analysis.js'

const NOW = Date.parse('2026-12-18T12:00:00')
/** 造一条带详情的直接竞品 */
const det = (publishedAt, browse, want, extra = {}) => ({ publishedAt, browse, want, ...extra })

/* 1. 派生字段 */
assert.deepEqual(deriveItem({ want: 45, detail: det('2026-11-25T19:51:22', 712, 45) }, NOW), { ageDays: 22, dailyWant: 2.05, conv: 0.0632 })
assert.deepEqual(deriveItem({ want: 3, detail: det('2026-12-18T08:00:00', 0, 3) }, NOW), { ageDays: 1, dailyWant: 3, conv: null }, '当天上架按 1 天；浏览 0 不算转化率')
assert.deepEqual(deriveItem({ want: 3, detail: null }, NOW), { ageDays: null, dailyWant: null, conv: null })

/* 2. 规则归类与卖点 */
assert.equal(deliveryOf('小程序代上架 资料齐当天提交'), '远程代操作')
assert.equal(deliveryOf('企业主体资质出租'), '提供账号资质')
assert.equal(deliveryOf('上架全流程视频教程'), '教程指导')
assert.equal(deliveryOf('随便什么'), '其他')
assert.deepEqual(pitchOf('【审核不过不收费】小程序代上架「当天提交」[类目咨询]【审核不过不收费】'), ['审核不过不收费', '当天提交', '类目咨询'])

/* 3. 主入口 */
const items = [
  { itemId: '1', title: '【被拒免费改】小程序代上架', price: 99, want: 300, seller: '码上上架', keywords: ['小程序代上架'], class: 'direct',
    detail: det('2026-10-01T00:00:00', 6000, 300, { soldNum: 200, sold: '200+', rating: '99%', sellerItemCount: 38, sellerSoldTotal: 1260, sellerGood: 412, sellerBad: 3, sellerRegisterAt: '2021-04-01', description: '远程代操作，当天提交' }) },
  { itemId: '2', title: '小程序代提审', price: 39, want: 40, seller: '码上上架', keywords: ['小程序代上架', 'APP代上架'], class: 'direct',
    detail: det('2026-12-13T00:00:00', 400, 40) },
  { itemId: '3', title: 'APP代上架 全渠道', price: 299, want: 180, seller: '安卓上架工作室', keywords: ['APP代上架'], class: 'direct',
    detail: det('2026-12-10T00:00:00', 3600, 180, { soldNum: 100, sellerItemCount: 412 }) },
  { itemId: '4', title: '网站代部署', price: 30, want: 20, seller: '运维老王', keywords: ['网站代部署'], class: 'direct', detail: null },
  { itemId: '5', title: 'iOS 代上架', price: null, want: null, seller: '', keywords: ['APP代上架'], class: 'direct', detail: null },
  { itemId: '6', title: '小程序上架教程', price: 9.9, want: 420, seller: '阿杰', keywords: ['小程序代上架'], class: 'alternative', detail: null },
  { itemId: '7', title: '小程序源码', price: 19, want: 230, seller: '源码超市', keywords: ['小程序代上架'], class: 'irrelevant', detail: null },
]
const history = new Map([
  ['1', [{ day: '2026-12-17', want: 290 }, { day: '2026-12-18', want: 300 }]],
  ['3', [{ day: '2026-12-17', want: 176 }, { day: '2026-12-18', want: 180 }]],
  ['4', [{ day: '2026-12-18', want: 20 }]],
])
const days = [
  { day: '2026-12-17', items: items.slice(0, 3) },
  { day: '2026-12-18', items: items.slice(0, 4) },
]
const a = buildTopicAnalysis({
  items,
  keywords: [{ word: '小程序代上架', role: 'core' }, { word: 'APP代上架', role: 'core' }, { word: '网站代部署', role: 'adjacent' }],
  history,
  days,
  now: NOW,
})
assert.deepEqual(a.counts, { direct: 5, alternative: 1, detail: 3 })
assert.equal(a.kpis.wantTotal.value, 540, '想要合计只算直接竞品、跳过缺想要的')
assert.equal(a.kpis.wantTotal.cover, '4 / 5 条有想要数')
assert.deepEqual(a.kpis.wantTotal.itemIds, ['1', '2', '3', '4'])
// 上架天数 78 / 5 / 8 → 日均 3.85 / 8 / 22.5，中位 8
assert.equal(a.kpis.dailyWant.value, 8)
assert.equal(a.kpis.dailyWant.cover, '详情覆盖 3 / 5 条')
assert.equal(a.kpis.conv.value, 0.05, '转化率 0.05 / 0.1 / 0.05 → 中位 0.05')
assert.equal(a.kpis.sellers.value, 3, '空昵称不算卖家')
assert.equal(a.kpis.top3.value, 1)
assert.equal(a.kpis.top3.cover, '码上上架 63% · 安卓上架工作室 33% · 运维老王 4%')
assert.equal(a.kpis.price.value, 69)
assert.equal(a.kpis.price.sub, 'P25 36.75 · P75 149')
assert.equal(a.kpis.newSellers.value, 1, '只有安卓上架工作室最早商品在 30 天内')
assert.deepEqual(a.kpis.newSellers.itemIds, ['3'])
assert.equal(a.kpis.newItems.value, 2)
assert.equal(a.kpis.newItems.sub, '其中 2 条已有想要')
assert.equal(a.kpis.wantDelta.value, 7, '增量 10 与 4 → 中位 7；只有一次采集的不参与')
assert.deepEqual(a.kpis.wantDelta.itemIds, ['1', '3'])
assert.equal(a.kpis.alt.value, 1)
assert.equal(a.kpis.alt.sub, '想要合计 420')

assert.deepEqual(a.ageGroups.map((g) => [g.key, g.count, g.dailyWantMedian]), [['0-7', 1, 8], ['8-30', 1, 22.5], ['31-90', 1, 3.85], ['91-', 0, null]])
assert.deepEqual(a.priceBands.map((b) => b.count), [0, 2, 1, 1, 0, 0], '价格带左闭右开，缺价格的不计')
assert.deepEqual(a.priceBands.map((b) => b.key), ['<30', '30-80', '80-150', '150-300', '300-600', '>600'], '价格带 key 与界面 A_PRICE_LABEL 的连字符键一一对应')
assert.deepEqual(a.keywords.map((k) => [k.word, k.direct, k.unique, k.wantTotal]), [['小程序代上架', 2, 1, 340], ['APP代上架', 3, 2, 220], ['网站代部署', 1, 1, 20]])
assert.deepEqual(a.publishMonths.filter((m) => m.count).map((m) => [m.label, m.count]), [['2026-10', 1], ['2026-12', 2]])

const [s1, s2] = a.sellers
assert.equal(s1.name, '码上上架')
assert.deepEqual([s1.count, s1.wantSum, s1.share, s1.type, s1.soldNum, s1.isNew], [2, 340, 0.6296, '专营', 200, false])
assert.equal(s1.delivery, '远程代操作')
assert.deepEqual(s1.pitch, ['被拒免费改'])
assert.deepEqual([s2.name, s2.type, s2.isNew], ['安卓上架工作室', '铺货', true], '在售 > 200 件是铺货型')

assert.deepEqual(a.trend.changes, { direct: 33.3, sellers: 50, priceMedian: -30.3, wantTotal: 3.8 })
assert.equal(a.quality.partial, true, '直接竞品 < 10 → 样本不足')
assert.equal(a.quality.notes.length, 2)
assert.equal(a.items.length, 6, '返回直接竞品 + 替代形态（带派生字段），无关不返回')

/* 4. 机会分：85×30 + 100×20 + 42×25 + 100×15 + 70×10 = 78 */
assert.equal(a.score.score, 78)
assert.equal(a.score.partial, true)
assert.equal(a.score.calibrating, true)
assert.deepEqual(a.score.breakdown.map((b) => [b.key, b.score]), [['demand', 85], ['momentum', 100], ['competition', 42], ['price', 100], ['entry', 70]])

/* 5. 缺数据的维度不参与：只有价格时按 15 分权重折算 */
const thin = scoreTopic({ priceMedian: 25, newItems: 0, newItemsWithWant: 0, detailCount: 0, sellers: 0 })
assert.deepEqual(thin.breakdown.map((b) => b.key), ['price'])
assert.equal(thin.score, 50)
assert.equal(thin.partial, true)
assert.equal(scoreTopic({ newItems: 0, newItemsWithWant: 0, detailCount: 0, sellers: 0 }).score, null)

/* 6. 空课题不抛 */
const empty = buildTopicAnalysis({ now: NOW })
assert.equal(empty.kpis.wantTotal.value, null)
assert.equal(empty.score.score, null)
assert.equal(empty.trend.previous, null)

console.log('analysis-test ok')
