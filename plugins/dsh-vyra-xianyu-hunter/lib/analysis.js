/**
 * 课题分析（纯函数，禁止 IO）：课题样本 + 详情 + 想要历史 → 设计文档 5.4 的全部指标与 5.5 的机会分。
 *
 * 口径约定：
 *   - 核心指标只算「直接竞品」；替代形态单独一张卡，不混入。
 *   - 想要合计、价格、卖家数用搜索页数据（每条都有）；日均想要、转化率、上架时间用详情（抓过才有），
 *     并在 cover 里写明覆盖率。
 *   - 算不出就是 null，绝不补 0。
 *   - 每个指标都带 itemIds，界面据此列出「参与计算的商品」。
 */

import { changeRate, median, percentile } from './metrics.js'

const DAY_MS = 86_400_000

/** 机会分权重（设计文档 5.5，初版待用真实课题校准） */
export const TOPIC_WEIGHTS = Object.freeze({ demand: 30, momentum: 20, competition: 25, price: 15, entry: 10 })

/** 样本不足阈值：直接竞品 < 10 或详情 < 5 → partial */
export const MIN_TOPIC_SAMPLE = Object.freeze({ direct: 10, detail: 5 })

/**
 * 机会分归一化参考值（初版，待用真实课题校准）：
 * 达到参考值记 1 分；进入门槛按「头部已售达到参考值记 0 分」反向折算。
 */
export const SCORE_NORM = Object.freeze({
  dailyWantFull: 1,
  convFull: 0.08,
  demandWantWeight: 0.6,
  demandConvWeight: 0.4,
  momentumUpScore: 0.5,
  momentumRatioScore: 0.5,
  competitionTop3Weight: 0.5,
  competitionSellerWeight: 0.5,
  sellerLogFull: 3, // log10(卖家数) = 3，即 1000 家
  priceMedianFull: 50,
  headSoldZero: 500,
})

/** 上架时长分组（天，闭区间） */
export const AGE_GROUPS = Object.freeze([
  { key: '0-7', label: '7 天内', lo: 0, hi: 7 },
  { key: '8-30', label: '8–30 天', lo: 8, hi: 30 },
  { key: '31-90', label: '31–90 天', lo: 31, hi: 90 },
  { key: '91-', label: '90 天以上', lo: 91, hi: Infinity },
])

/** 价格带（元，左闭右开）；key 与界面 lib/ui/30-analysis.js 的 A_PRICE_LABEL 一一对应 */
export const PRICE_BANDS = Object.freeze([
  { key: '<30', lo: 0, hi: 30 },
  { key: '30-80', lo: 30, hi: 80 },
  { key: '80-150', lo: 80, hi: 150 },
  { key: '150-300', lo: 150, hi: 300 },
  { key: '300-600', lo: 300, hi: 600 },
  { key: '>600', lo: 600, hi: Infinity },
])

/** 铺货型卖家：在售超过这个数 */
export const BULK_SELLER_ITEMS = 200

const isNum = (v) => typeof v === 'number' && Number.isFinite(v)
const toNum = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
const round = (v, d = 2) => (isNum(v) ? Number(v.toFixed(d)) : null)
const sum = (list) => list.reduce((a, b) => a + b, 0)
const ids = (list) => list.map((it) => it.itemId)

/**
 * 单条商品的派生字段（详情抽屉与指标共用）。
 * 上架天数 = max(1, 今天 − 发布日)；日均想要与转化率都用详情里同一时刻的想要 / 浏览。
 * @param {{want?:number|null, detail?:object|null}} item
 * @param {number} now 毫秒时间戳
 * @returns {{ageDays:number|null, dailyWant:number|null, conv:number|null}}
 */
export function deriveItem(item, now) {
  const d = item && item.detail
  if (!d) return { ageDays: null, dailyWant: null, conv: null }
  const published = Date.parse(String(d.publishedAt || ''))
  const ageDays = Number.isFinite(published) ? Math.max(1, Math.floor((now - published) / DAY_MS)) : null
  const want = toNum(d.want) ?? toNum(item.want)
  const browse = toNum(d.browse)
  return {
    ageDays,
    dailyWant: ageDays !== null && want !== null ? round(want / ageDays) : null,
    conv: browse && browse > 0 && want !== null ? round(want / browse, 4) : null,
  }
}

/** 规则归类交付方式（AI 归类见 delivery-ai.js，有 AI 结果时优先用） */
export function deliveryOf(text) {
  const t = String(text || '')
  if (/远程|代操作|代提交|代上架|代发布|代上线|代部署|代办|代做|帮你/.test(t)) return '远程代操作'
  if (/账号|资质|主体|执照|企业认证/.test(t)) return '提供账号资质'
  if (/教程|指导|教学|手把手|课程/.test(t)) return '教程指导'
  return '其他'
}

/** 卖点原句：标题与正文里【】「」[] 包起来的短句，最多 3 条 */
export function pitchOf(text) {
  const out = []
  for (const m of String(text || '').matchAll(/[【「\[]([^】」\]\n]{2,16})[】」\]]/g)) {
    const s = m[1].trim()
    if (s && !out.includes(s)) out.push(s)
    if (out.length >= 3) break
  }
  return out
}

/** 一组商品的想要合计（只算有想要数的） */
function wantSum(items) {
  return sum(items.map((it) => toNum(it.want)).filter(isNum))
}

/**
 * 按卖家昵称分组（空昵称不计）→ 按想要合计降序的卖家列表
 * @param {Record<string, {delivery:string, pitch:string[]}>} deliveryAi 卖家名 → AI 归类结果
 */
function groupSellers(direct, totalWant, now, deliveryAi = {}) {
  const map = new Map()
  for (const it of direct) {
    const name = String(it.seller || '').trim()
    if (!name) continue
    if (!map.has(name)) map.set(name, [])
    map.get(name).push(it)
  }
  const list = [...map.entries()].map(([name, items]) => {
    const withDetail = items.filter((it) => it.detail)
    const profile = withDetail[0] ? withDetail[0].detail : null
    const soldNums = withDetail.map((it) => toNum(it.detail.soldNum)).filter(isNum)
    const soldBest = withDetail
      .filter((it) => isNum(toNum(it.detail.soldNum)))
      .sort((a, b) => toNum(b.detail.soldNum) - toNum(a.detail.soldNum))[0]
    const published = withDetail.map((it) => Date.parse(String(it.detail.publishedAt || ''))).filter(Number.isFinite)
    const stock = profile ? toNum(profile.sellerItemCount) : null
    const texts = items.map((it) => `${it.title || ''}\n${(it.detail && it.detail.description) || ''}`).join('\n')
    const ws = wantSum(items)
    const ai = deliveryAi[name] || null
    return {
      name,
      itemIds: ids(items),
      count: items.length,
      wantSum: ws,
      share: totalWant > 0 ? round(ws / totalWant, 4) : null,
      priceMedian: median(items.map((it) => toNum(it.price)).filter(isNum)),
      type: stock === null ? null : stock > BULK_SELLER_ITEMS ? '铺货' : '专营',
      stock,
      soldTotal: profile ? toNum(profile.sellerSoldTotal) : null,
      good: profile ? toNum(profile.sellerGood) : null,
      bad: profile ? toNum(profile.sellerBad) : null,
      registerAt: profile ? String(profile.sellerRegisterAt || '') : '',
      sold: soldBest ? String(soldBest.detail.sold || '') : '',
      soldNum: soldNums.length ? Math.max(...soldNums) : null,
      rating: soldBest ? String(soldBest.detail.rating || '') : '',
      firstPublishedAt: published.length ? new Date(Math.min(...published)).toISOString().slice(0, 10) : '',
      isNew: published.length ? now - Math.min(...published) <= 30 * DAY_MS : null,
      delivery: ai ? ai.delivery : deliveryOf(texts),
      deliverySource: ai ? 'ai' : 'rule',
      pitch: ai && ai.pitch.length ? ai.pitch : pitchOf(texts),
      topTitle: String(([...items].sort((a, b) => (toNum(b.want) || 0) - (toNum(a.want) || 0))[0] || {}).title || ''),
    }
  })
  return list.sort((a, b) => b.wantSum - a.wantSum || b.count - a.count)
}

/** 指标卡：value 是原始数值，unit 告诉前端怎么格式化（int / money / pct / num） */
function kpi(key, label, value, unit, formula, cover, itemIds, sub = '') {
  return { key, label, value: isNum(value) ? value : null, unit, formula, cover, itemIds, sub }
}

/** 课题级每日对比：最近两天的直接竞品数、卖家数、价格中位、想要合计 */
function buildTrend(days) {
  const list = (Array.isArray(days) ? days : []).filter((d) => d && d.day).sort((a, b) => (a.day < b.day ? -1 : 1))
  const view = (d) => {
    const items = d.items || []
    return {
      day: d.day,
      direct: items.length,
      sellers: new Set(items.map((it) => String(it.seller || '').trim()).filter(Boolean)).size,
      priceMedian: median(items.map((it) => toNum(it.price)).filter(isNum)),
      wantTotal: wantSum(items),
    }
  }
  if (list.length < 2) return { latest: list.length ? view(list[list.length - 1]) : null, previous: null, changes: null, days: list.length }
  const latest = view(list[list.length - 1])
  const previous = view(list[list.length - 2])
  const changes = Object.fromEntries(['direct', 'sellers', 'priceMedian', 'wantTotal'].map((k) => [k, changeRate(latest[k], previous[k])]))
  return { latest, previous, changes, days: list.length }
}

/** 按月统计发布时间：最近 12 个月逐月，更早的并成一根柱 */
function publishMonths(withPub, now) {
  const end = new Date(now)
  const months = []
  for (let i = 11; i >= 0; i -= 1) {
    const d = new Date(end.getFullYear(), end.getMonth() - i, 1)
    months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`)
  }
  const buckets = new Map([['更早', []], ...months.map((m) => [m, []])])
  for (const it of withPub) {
    const m = String(it.detail.publishedAt).slice(0, 7)
    buckets.get(buckets.has(m) ? m : '更早').push(it)
  }
  return [...buckets.entries()].map(([label, list]) => ({ label, count: list.length, itemIds: ids(list) }))
}

/**
 * 5 维机会分（0–100）。缺数据的维度不参与，权重和 < 100 或样本不足时 partial。
 * @returns {{score:number|null, partial:boolean, calibrating:true, breakdown:Array}}
 */
export function scoreTopic(m) {
  const breakdown = []
  const add = (key, label, normalized, evidence) => {
    breakdown.push({ key, label, weight: TOPIC_WEIGHTS[key], score: Math.round(Math.min(1, Math.max(0, normalized)) * 100), evidence })
  }
  const parts = []
  if (isNum(m.dailyWant)) parts.push([Math.min(1, m.dailyWant / SCORE_NORM.dailyWantFull), SCORE_NORM.demandWantWeight])
  if (isNum(m.conv)) parts.push([Math.min(1, m.conv / SCORE_NORM.convFull), SCORE_NORM.demandConvWeight])
  if (parts.length) {
    const w = sum(parts.map((p) => p[1]))
    add('demand', '需求强度', sum(parts.map(([v, k]) => v * k)) / w,
      `日均想要中位 ${isNum(m.dailyWant) ? m.dailyWant : '—'} · 转化率 ${isNum(m.conv) ? `${round(m.conv * 100, 1)}%` : '—'}`)
  }
  const ratio = m.newItems > 0 ? m.newItemsWithWant / m.newItems : m.detailCount > 0 ? 0 : null
  if (isNum(m.wantDelta)) {
    add('momentum', '需求走势', (m.wantDelta > 0 ? SCORE_NORM.momentumUpScore : 0) + (ratio ?? 0) * SCORE_NORM.momentumRatioScore,
      `单品想要增量中位 ${m.wantDelta} · 近 30 天上架 ${m.newItems} 条，${m.newItemsWithWant} 条已有想要`)
  } else if (ratio !== null) {
    add('momentum', '需求走势', ratio, `近 30 天上架 ${m.newItems} 条，${m.newItemsWithWant} 条已有想要（暂无单品增量）`)
  }
  if (m.sellers > 0 && isNum(m.top3)) {
    add('competition', '竞争格局',
      (1 - m.top3) * SCORE_NORM.competitionTop3Weight
        + (1 - Math.min(1, Math.log10(m.sellers) / SCORE_NORM.sellerLogFull)) * SCORE_NORM.competitionSellerWeight,
      `${m.sellers} 个卖家 · 头部 3 家占 ${round(m.top3 * 100, 0)}%`)
  }
  if (isNum(m.priceMedian)) add('price', '价格空间', Math.min(1, m.priceMedian / SCORE_NORM.priceMedianFull), `价格中位 ¥${m.priceMedian}`)
  if (isNum(m.headSold)) add('entry', '进入门槛', 1 - Math.min(1, m.headSold / SCORE_NORM.headSoldZero), `头部 3 家已售中位 ${m.headSold}`)
  const weightSum = sum(breakdown.map((b) => b.weight))
  const earned = sum(breakdown.map((b) => (b.score / 100) * b.weight))
  return {
    score: weightSum ? Math.round((earned / weightSum) * 100) : null,
    partial: weightSum < 100 || Boolean(m.samplePartial),
    calibrating: true,
    breakdown,
  }
}

/**
 * 课题分析主入口。
 * @param {object} input
 * @param {Array} input.items 课题样本（已判定）：{ itemId, title, price, want, seller, keywords[], class, detail|null }
 * @param {Array<{word:string, role:string}>} input.keywords 启用的搜索词
 * @param {Map<string, Array<{day:string, want:number|null}>>} input.history itemId → 按天升序的想要数
 * @param {Array<{day:string, items:Array}>} input.days 课题级每日直接竞品（环比用）
 * @param {number} input.now 毫秒时间戳
 * @param {Record<string, {delivery:string, pitch:string[]}>} [input.deliveryAi] 卖家名 → AI 归类的交付方式与卖点
 */
export function buildTopicAnalysis({ items = [], keywords = [], history = new Map(), days = [], now = Date.now(), deliveryAi = {} } = {}) {
  const all = items.map((it) => ({ ...it, ...deriveItem(it, now) }))
  const direct = all.filter((it) => it.class === 'direct')
  const alternative = all.filter((it) => it.class === 'alternative')
  const withDetail = direct.filter((it) => it.detail)
  const withPub = withDetail.filter((it) => it.ageDays !== null)
  const withWant = direct.filter((it) => isNum(toNum(it.want)))
  const withPrice = direct.filter((it) => isNum(toNum(it.price)))
  const withConv = direct.filter((it) => isNum(it.conv))
  const totalWant = wantSum(direct)
  const sellers = groupSellers(direct, totalWant, now, deliveryAi)
  const top3 = sellers.slice(0, 3)
  const top3Share = totalWant > 0 && top3.length ? round(sum(top3.map((s) => s.wantSum)) / totalWant, 4) : null
  const prices = withPrice.map((it) => toNum(it.price))
  const newItems = withPub.filter((it) => it.ageDays <= 30)
  const newItemsWithWant = newItems.filter((it) => (toNum(it.want) || 0) > 0)
  const newSellers = sellers.filter((s) => s.isNew === true)
  const sellersWithPub = sellers.filter((s) => s.isNew !== null)
  const deltas = []
  const deltaItems = []
  for (const it of direct) {
    const rows = (history.get(it.itemId) || []).filter((r) => isNum(toNum(r.want)))
    if (rows.length < 2) continue
    deltas.push(toNum(rows[rows.length - 1].want) - toNum(rows[rows.length - 2].want))
    deltaItems.push(it)
  }
  const headSoldList = top3.map((s) => s.soldNum).filter(isNum)
  const dailyWant = median(withPub.map((it) => it.dailyWant).filter(isNum))
  const conv = median(withConv.map((it) => it.conv))
  const wantDelta = deltas.length ? median(deltas) : null
  const priceMedian = median(prices)
  const detailCover = `详情覆盖 ${withDetail.length} / ${direct.length} 条`

  const kpis = {
    wantTotal: kpi('wantTotal', '想要合计（直接竞品）', withWant.length ? totalWant : null, 'int',
      '直接竞品「N人想要」求和；解析不出想要数的不计入', `${withWant.length} / ${direct.length} 条有想要数`, ids(withWant), `${direct.length} 条样本`),
    dailyWant: kpi('dailyWant', '日均想要中位数', dailyWant, 'num',
      '每条：想要 ÷ max(1, 今天 − 发布日)，再取中位数；只算抓过详情的商品', detailCover, ids(withPub), `按发布时间折算 · 详情 ${withPub.length}/${direct.length}`),
    conv: kpi('conv', '想要转化率中位数', conv, 'pct',
      '每条：想要 ÷ 浏览量（浏览量为 0 不参与），再取中位数', detailCover, ids(withConv), '想要 ÷ 浏览量'),
    sellers: kpi('sellers', '去重卖家数', sellers.length, 'int',
      '直接竞品按卖家昵称去重', `${direct.length} 条商品 → ${sellers.length} 个卖家`, ids(direct), `${direct.length} 条商品来自 ${sellers.length} 个卖家`),
    top3: kpi('top3', '头部 3 家集中度', top3Share, 'pct',
      '想要最多的 3 个卖家的想要之和 ÷ 想要合计', top3.map((s) => `${s.name} ${round((s.share || 0) * 100, 0)}%`).join(' · ') || '—',
      top3.flatMap((s) => s.itemIds), '头部 3 家占全部想要的比例'),
    price: kpi('price', '价格中位', priceMedian, 'money',
      '直接竞品价格的 P50（线性插值），同时给 P25 / P75', `${withPrice.length} / ${direct.length} 条有价格`, ids(withPrice),
      `P25 ${percentile(prices, 0.25) ?? '—'} · P75 ${percentile(prices, 0.75) ?? '—'}`),
    newSellers: kpi('newSellers', '近 30 天新进场卖家', sellersWithPub.length ? newSellers.length : null, 'int',
      '卖家在本课题里最早的商品发布于 30 天内', `依赖发布时间：${sellersWithPub.length} / ${sellers.length} 个卖家有详情`,
      newSellers.flatMap((s) => s.itemIds), sellers.length ? `占卖家数 ${round((newSellers.length / sellers.length) * 100, 0)}%` : ''),
    newItems: kpi('newItems', '近 30 天上架商品', withPub.length ? newItems.length : null, 'int',
      '发布时间在 30 天内的直接竞品', detailCover, ids(newItems), `其中 ${newItemsWithWant.length} 条已有想要`),
    wantDelta: kpi('wantDelta', '单品想要增量', wantDelta, 'num',
      '同一商品相邻两次采集的想要数之差，取中位数', deltaItems.length ? `${deltaItems.length} 条有两次以上采集` : '需要第 2 次采集',
      ids(deltaItems), deltaItems.length ? `${deltaItems.length} 条可比` : '需要第 2 次采集'),
    alt: kpi('alt', '替代形态', alternative.length, 'int',
      '判为替代形态的商品（教程、开发一条龙、模板等），不计入核心指标', `${alternative.length} 条`, ids(alternative),
      `想要合计 ${wantSum(alternative)}`),
  }

  const ageGroups = AGE_GROUPS.map((g) => {
    const list = withPub.filter((it) => it.ageDays >= g.lo && it.ageDays <= g.hi)
    return {
      key: g.key,
      label: g.label,
      count: list.length,
      wantMedian: median(list.map((it) => toNum(it.want)).filter(isNum)),
      dailyWantMedian: median(list.map((it) => it.dailyWant).filter(isNum)),
      itemIds: ids(list),
    }
  })
  const priceBands = PRICE_BANDS.map((b) => {
    const list = withPrice.filter((it) => toNum(it.price) >= b.lo && toNum(it.price) < b.hi)
    return { key: b.key, count: list.length, itemIds: ids(list) }
  })
  const keywordRows = keywords.map((k) => {
    const hit = direct.filter((it) => (it.keywords || []).includes(k.word))
    const unique = hit.filter((it) => (it.keywords || []).length === 1)
    return { word: k.word, role: k.role || 'core', direct: hit.length, unique: unique.length, wantTotal: wantSum(hit), itemIds: ids(hit) }
  })

  const notes = []
  if (direct.length < MIN_TOPIC_SAMPLE.direct) notes.push(`直接竞品只有 ${direct.length} 条（少于 ${MIN_TOPIC_SAMPLE.direct}），指标照算但不稳。`)
  if (withDetail.length < MIN_TOPIC_SAMPLE.detail) notes.push(`抓过详情的直接竞品只有 ${withDetail.length} 条（少于 ${MIN_TOPIC_SAMPLE.detail}），日均想要、转化率、上架时间仅供参考。`)
  if (!deltaItems.length) notes.push('还没有两次以上的采集，单品想要增量与环比要等下一轮。')
  const quality = {
    direct: direct.length,
    detail: withDetail.length,
    partial: direct.length < MIN_TOPIC_SAMPLE.direct || withDetail.length < MIN_TOPIC_SAMPLE.detail,
    notes,
  }

  const score = scoreTopic({
    dailyWant,
    conv,
    wantDelta,
    newItems: newItems.length,
    newItemsWithWant: newItemsWithWant.length,
    detailCount: withDetail.length,
    sellers: sellers.length,
    top3: top3Share,
    priceMedian,
    headSold: headSoldList.length ? median(headSoldList) : null,
    samplePartial: quality.partial,
  })

  return {
    counts: { direct: direct.length, alternative: alternative.length, detail: withDetail.length },
    kpis,
    ageGroups,
    publishMonths: publishMonths(withPub, now),
    priceBands,
    keywords: keywordRows,
    sellers,
    trend: buildTrend(days),
    quality,
    score,
    items: all.filter((it) => it.class === 'direct' || it.class === 'alternative'),
  }
}
