// 本文件是纯函数，禁止 IO：不读文件、不写文件、不发网络、不 import 其它 lib。
// 责任：Subject 的规范化（补默认值、校验 type）与「这种对象能算什么指标 / 数据够不够用」。
//
// 这两个问题都在纯函数层回答，因为它们决定 UI 该画哪几个指标卡、哪些卡要显示「—」，
// 一旦混进 IO 就没法在测试里固定下来。

/** 契约允许的对象类型 */
export const TYPES = Object.freeze(['keyword', 'item', 'seller'])

/**
 * 采样门槛。与 lib/metrics.js 里的同名常量各存一份（契约要求 lib 之间不得互相 import），
 * 改动必须两处同步：trendDays = 出趋势最少天数，perDay = 每天最少样本条数，sellerItems = 卖家最少商品数。
 */
export const MIN_SAMPLE = Object.freeze({ trendDays: 2, perDay: 10, sellerItems: 5 })

const CADENCES = Object.freeze(['manual', 'daily', 'every3d', '6h'])

const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0

/**
 * 按类型给出参数骨架。
 * 判据：每类对象只需要一个标识参数——关键词对象要 keyword，商品要 itemId，卖家要 sellerId。
 * 其它参数不预置，避免读代码时误以为「item 对象也能带 keyword」。
 */
export function defaultParams(type, name) {
  const text = typeof name === 'string' ? name.trim() : ''
  if (type === 'item') return { itemId: text }
  if (type === 'seller') return { sellerId: text }
  if (type === 'keyword') return { keyword: text }
  return {}
}

/**
 * 某个类型可算的指标键（顺序即 UI 指标卡顺序）。键名与 Report.latest / Report.opportunity 的字段一一对应，
 * 这样 UI 拿 metricsFor(type) 就能直接下钻，不必再写类型分支。
 *
 * 判据：
 * - keyword 有搜索匹配数（supply），item/seller 没有 → 不给 supply（契约 3.5）
 * - item 只有一个商品，分位退化成同一个值，但仍给 priceMedian，保持下钻键一致
 * - seller 看的是在售商品池，用 sampled（在售商品数）代替供给量
 * - 所有类型都能算机会分 score——只是缺项时 partial
 */
export function metricsFor(type) {
  if (type === 'item') return ['priceMedian', 'wantDensity', 'wantTotal', 'sampled', 'score']
  if (type === 'seller') return ['sampled', 'priceMedian', 'wantDensity', 'wantTotal', 'score']
  if (type === 'keyword') {
    return ['supply', 'priceMin', 'priceP25', 'priceMedian', 'priceP75', 'priceMax', 'wantDensity', 'wantTotal', 'sampled', 'score']
  }
  return []
}

/** 从名字里派生一个稳定 id：拉丁字符转小写，非拉丁字符保留（中文关键词直接当 id 更可读） */
function slugOf(name) {
  return String(name)
    .trim()
    .toLowerCase()
    .replace(/[\s/\\]+/g, '-')
    .replace(/[^\p{L}\p{N}-]+/gu, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '')
}

function defaultName(type, params) {
  if (type === 'item') return params.itemId || ''
  if (type === 'seller') return params.sellerId || ''
  return params.keyword || ''
}

/**
 * 把外部传进来的对象补成合法 Subject（契约 1）。
 *
 * 判据：
 * - type 不在 TYPES 里 → 抛错（静默降级成 keyword 会让卖家对象被当成搜索关键词去采集）
 * - 缺 name 但有 params 标识 → 用标识当 name；两者都没有 → 抛错
 * - 缺 id → 按 type 前缀生成：keyword 用 kw-<名字>，item 用 item-<id>，seller 用 seller-<id>
 * - 缺 params 或不完整 → 用 name 补齐；cadence 非法回落 manual；pinned 只认 true
 * - createdAt 缺失时**不生成时间戳**（那会引入不确定性，破坏纯函数与测试可重复性），留空由调用方填
 */
export function normalizeSubject(input) {
  if (!input || typeof input !== 'object') throw new Error('normalizeSubject: 需要对象')

  const source = { ...input }
  const type = isNonEmptyString(source.type) ? source.type.trim() : 'keyword'
  if (!TYPES.includes(type)) {
    throw new Error(`normalizeSubject: 未知 type「${source.type}」，只支持 ${TYPES.join(' / ')}`)
  }

  const rawParams = source.params && typeof source.params === 'object' ? source.params : {}
  const params = { ...rawParams }
  for (const key of ['keyword', 'itemId', 'sellerId']) {
    if (params[key] === undefined || params[key] === null) continue
    params[key] = String(params[key]).trim()
    if (!params[key]) delete params[key]
  }

  const name = isNonEmptyString(source.name) ? source.name.trim() : defaultName(type, params)
  if (!name) {
    throw new Error('normalizeSubject: 缺少 name（keyword 需要名字，item/seller 需要 itemId/sellerId）')
  }

  // 参数缺失时用 name 补齐；已经有的参数一个都不丢
  const mergedParams = { ...defaultParams(type, name), ...params }
  for (const key of Object.keys(mergedParams)) {
    if (mergedParams[key] === undefined || mergedParams[key] === '') delete mergedParams[key]
  }

  const cadence = isNonEmptyString(source.cadence) && CADENCES.includes(source.cadence.trim())
    ? source.cadence.trim()
    : 'manual'

  // id 的种子：item/seller 用采集标识（契约示例 item-<itemId>），keyword 用名字
  const idSeed =
    type === 'item'
      ? mergedParams.itemId || name
      : type === 'seller'
        ? mergedParams.sellerId || name
        : name
  const id = isNonEmptyString(source.id)
    ? source.id.trim()
    : `${type === 'keyword' ? 'kw' : type}-${slugOf(idSeed) || 'untitled'}`

  const tags = Array.isArray(source.tags)
    ? [...new Set(source.tags.filter(isNonEmptyString).map((tag) => tag.trim()))]
    : []

  return {
    id,
    type,
    name,
    cadence,
    note: typeof source.note === 'string' ? source.note : '',
    tags,
    pinned: source.pinned === true,
    params: mergedParams,
    createdAt: typeof source.createdAt === 'string' ? source.createdAt : '',
  }
}

/**
 * 通用的报告数据质量判定（契约 3），与类型无关的那一半：
 * - trendOk：趋势点数 ≥ trendDays，且每一天样本量 ≥ perDay
 * - minSampleOk：报告 daily 样本量；report.type === 'seller' 或 subjectId 以 seller- 开头时按 sellerItems 判，
 *   其它类型没有每日样本门槛，恒为 true（样本不足由 trendOk 表达）
 * - notes：中文原因，可直接显示
 *
 * 注意：允许调用方传入尚未带 dataQuality 的报告；已带的会被重新判定而不是沿用。
 */
export function subjectDataQuality(report) {
  const notes = []
  const source = report && typeof report === 'object' ? report : {}
  const trend = Array.isArray(source.trend) ? source.trend : []
  const latest = source.latest || null
  const type = source.type || (String(source.subjectId || '').startsWith('seller-') ? 'seller' : 'keyword')

  let trendOk = true
  if (!trend.length) {
    trendOk = false
    notes.push('没有可用快照，趋势无从谈起；先采集至少一轮。')
  } else if (trend.length < MIN_SAMPLE.trendDays) {
    trendOk = false
    notes.push(`只有 ${trend.length} 天快照，少于 ${MIN_SAMPLE.trendDays} 天，不出趋势线也不出环比。`)
  }

  const thin = trend.filter((row) => !Number.isFinite(row?.sampled) || row.sampled < MIN_SAMPLE.perDay)
  if (trend.length && thin.length) {
    trendOk = false
    notes.push(
      `以下日期样本不足 ${MIN_SAMPLE.perDay} 条：${thin
        .map((row) => `${row?.day || '未知日期'}（${Number.isFinite(row?.sampled) ? row.sampled : 0} 条）`)
        .join('、')}，趋势线不出。`,
    )
  }

  let minSampleOk = true
  if (type === 'seller') {
    const sampled = Number.isFinite(latest?.sampled) ? latest.sampled : 0
    if (sampled < MIN_SAMPLE.sellerItems) {
      minSampleOk = false
      notes.push(`该卖家最新只采到 ${sampled} 个在售商品，少于 ${MIN_SAMPLE.sellerItems} 个，排序时置底。`)
    }
  }

  const changes = source.changes && typeof source.changes === 'object' ? source.changes : {}
  for (const [key, label] of [['supply', '供给量'], ['priceMedian', '价格中位'], ['wantDensity', '需求密度']]) {
    if (trend.length >= MIN_SAMPLE.trendDays && changes[key] === null) {
      notes.push(`上一期或本期的${label}缺失，环比为空（不补 0）。`)
    }
  }

  return { trendOk, minSampleOk, notes }
}
