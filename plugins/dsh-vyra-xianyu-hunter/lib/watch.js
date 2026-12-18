// 闲鱼猎手 · 告警求值与分发（运行时层）
//
// 这个文件只做三件事：把 report.latest 里的指标和阈值比一下、按 6 小时节流产出 Alert、
// 把 Alert 分到面板与 IM 两个通道。指标本身怎么算不在这里（lib/metrics.js 负责），
// 本文件只消费已经算好的数值——拿不到值就是 null，不补 0、不猜。

/** 同一条规则在 6 小时内最多触发一次。 */
export const SIX_HOURS_MS = 6 * 60 * 60 * 1000

/** 指标键 → 给人看的中文名。未知键回落成键名本身。 */
export const METRIC_LABELS = Object.freeze({
  supply: '供给量',
  priceMedian: '价格中位',
  wantDensity: '想要密度',
  wantTotal: '想要总数',
  score: '机会分',
  // 课题级（第 3 期）：口径同课题分析 5.4，环比是百分数
  direct: '直接竞品数',
  sellers: '卖家数',
  dailyWant: '日均想要中位',
  conv: '转化率中位',
  top3: '头部 3 家集中度',
  newSellers: '近 30 天新进场卖家',
  newItems: '近 30 天上架',
  wantDelta: '单品想要增量',
  sellersChange: '卖家数环比 %',
  priceMedianChange: '价格中位环比 %',
  wantTotalChange: '想要合计环比 %',
})

/** 课题级规则可选的指标（面板下拉用，顺序即展示顺序） */
export const TOPIC_METRICS = Object.freeze([
  'sellers', 'sellersChange', 'newSellers', 'dailyWant', 'wantTotal', 'wantTotalChange', 'wantDelta',
  'priceMedian', 'priceMedianChange', 'top3', 'conv', 'direct', 'newItems', 'score',
])

/**
 * 旧逐词指标 → 课题指标的同名映射。
 * 口径变化：原对象（该词全部样本）→ 课题直接竞品；供给量、想要密度没有对应课题指标，不迁移。
 */
export const LEGACY_TO_TOPIC_METRIC = Object.freeze({
  priceMedian: 'priceMedian',
  wantTotal: 'wantTotal',
  score: 'score',
})

const OPERATORS = new Set(['>=', '<=', '>', '<', '=='])
const CHANNELS = new Set(['panel', 'im'])
const PEER_METRICS = ['supply', 'priceMedian', 'wantDensity', 'wantTotal', 'score']
const TOPIC_PEERS = ['direct', 'sellers', 'dailyWant', 'priceMedian', 'wantTotal', 'score']

/** 数字或数字字符串 → 有限数；null/undefined/''/NaN/Infinity 一律 null。 */
function toFinite(value) {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'boolean') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** 数值转展示文本：整数原样，小数最多两位且去掉尾随 0；非数字给「—」。 */
function fmtNumber(value) {
  const number = toFinite(value)
  if (number === null) return '—'
  if (Number.isInteger(number)) return String(number)
  return String(Math.round(number * 100) / 100)
}

function signedPct(value) {
  const number = toFinite(value)
  if (number === null) return '—'
  return `${number > 0 ? '+' : ''}${fmtNumber(number)}%`
}

/** 指标中文名，未知键回落键名。 */
export function metricLabel(metric) {
  const key = String(metric ?? '')
  return METRIC_LABELS[key] || key || '指标'
}

/** 取本次要比较的值；只读 report.latest，score 允许回落到 opportunity.score。 */
function valueOf(watch, report) {
  const latest = report?.latest
  if (!latest || typeof latest !== 'object') return null
  const key = String(watch?.metric ?? '')
  if (!key) return null
  const direct = toFinite(latest[key])
  if (direct !== null) return direct
  // score 在 buildReport 里通常落在 opportunity.score；latest 有就用 latest，没有才回落。
  if (key === 'score') return toFinite(report?.opportunity?.score)
  return null
}

function compare(value, op, threshold) {
  if (op === '>=') return value >= threshold
  if (op === '<=') return value <= threshold
  if (op === '>') return value > threshold
  if (op === '<') return value < threshold
  if (op === '==') return value === threshold
  return false
}

/**
 * 判断一条 watch 在报告上是否达标。
 * 值为 null（没这个指标 / 还没快照）→ false，绝不把缺失当成 0 去比。
 */
export function evaluate(watch, report) {
  if (!watch || typeof watch !== 'object') return false
  const value = valueOf(watch, report)
  if (value === null) return false
  const threshold = toFinite(watch.threshold)
  if (threshold === null) return false
  const op = String(watch.op ?? '>=')
  if (!OPERATORS.has(op)) return false
  return compare(value, op, threshold)
}

/** lastFiredAt 允许是毫秒数或 ISO 字符串；读不出来就当没触发过。 */
function lastFiredMs(value) {
  if (value === null || value === undefined || value === '') return null
  const numeric = toFinite(value)
  if (numeric !== null) return numeric
  const parsed = Date.parse(String(value))
  return Number.isFinite(parsed) ? parsed : null
}

/**
 * 课题分析 → 告警用的 report 形状（latest / changes / dataQuality），键是课题 id。
 * 课题规则带 topicId，求值时按 topicId 找这份 report；指标口径与分析页一致。
 * @param {{id:string, need:string}} topic
 * @param {object} analysis analysisOf(topic) 的返回
 */
export function topicReport(topic, analysis) {
  const a = analysis || {}
  const k = a.kpis || {}
  const v = (key) => toFinite(k[key] && k[key].value)
  const trend = a.trend || {}
  const ch = trend.changes || {}
  return {
    subjectId: topic.id,
    topicId: topic.id,
    subject: { name: topic.need },
    peers: TOPIC_PEERS,
    latest: {
      day: (trend.latest && trend.latest.day) || null,
      sampled: toFinite(a.counts && a.counts.direct),
      direct: toFinite(a.counts && a.counts.direct),
      sellers: v('sellers'),
      dailyWant: v('dailyWant'),
      conv: v('conv'),
      top3: v('top3'),
      priceMedian: v('price'),
      wantTotal: v('wantTotal'),
      newSellers: v('newSellers'),
      newItems: v('newItems'),
      wantDelta: v('wantDelta'),
      score: toFinite(a.score && a.score.score),
      sellersChange: toFinite(ch.sellers),
      priceMedianChange: toFinite(ch.priceMedian),
      wantTotalChange: toFinite(ch.wantTotal),
    },
    changes: { priceMedian: toFinite(ch.priceMedian), sellers: toFinite(ch.sellers), wantTotal: toFinite(ch.wantTotal) },
    dataQuality: { trendOk: (trend.days || 0) >= 2, minSampleOk: !(a.quality && a.quality.partial) },
  }
}

/**
 * 把属于课题关键词的旧逐词规则迁成课题规则（同口径指标：价格中位 / 想要合计 / 机会分）。
 * 已有相同 topicId + 指标 + 比较符 + 阈值的课题规则时，旧规则直接移除，避免重复告警。
 * @param {Array<object>} watches 现有全部规则
 * @param {string} topicId 目标课题 id
 * @param {Set<string>|Array<string>} subjectIds 课题关键词的 subjectId
 * @param {string} [now] 迁移时间戳（ISO）
 * @returns {{add: Array<object>, removeIds: Array<string>, skipped: Array<object>}}
 */
export function migrateLegacyWatches(watches, topicId, subjectIds, now = new Date().toISOString()) {
  const list = Array.isArray(watches) ? watches : []
  const scoped = subjectIds instanceof Set ? subjectIds : new Set(subjectIds || [])
  const existing = list.filter((w) => w && typeof w === 'object')
  const existingKeys = new Set(
    existing
      .filter((w) => w.topicId === topicId)
      .map((w) => `${String(w.metric)}|${String(w.op ?? '>=')}|${Number(w.threshold)}`),
  )
  const usedIds = new Set(existing.map((w) => String(w.id || '')))
  const add = []
  const removeIds = []
  const skipped = []
  for (const w of existing) {
    if (w.topicId || !scoped.has(String(w.subjectId || ''))) continue
    const metric = LEGACY_TO_TOPIC_METRIC[String(w.metric || '')]
    if (!metric) {
      skipped.push({ id: w.id, metric: w.metric, label: metricLabel(w.metric), reason: '课题口径没有对应指标' })
      continue
    }
    const op = String(w.op ?? '>=')
    const threshold = Number(w.threshold)
    const key = `${metric}|${op}|${threshold}`
    if (!Number.isFinite(threshold)) {
      skipped.push({ id: w.id, metric: w.metric, label: metricLabel(w.metric), reason: '阈值不是数字' })
      continue
    }
    if (!existingKeys.has(key)) {
      let id = `w-mig-${w.id || Date.now().toString(36)}`
      let n = 1
      while (usedIds.has(id)) {
        id = `w-mig-${w.id || Date.now().toString(36)}-${n}`
        n += 1
      }
      usedIds.add(id)
      existingKeys.add(key)
      const next = { ...w, id, topicId, metric, op, threshold, legacyFrom: w.id || null, migratedAt: now }
      delete next.subjectId
      delete next.subjectName
      delete next.lastFiredAt
      add.push(next)
    }
    removeIds.push(w.id)
  }
  return { add, removeIds, skipped }
}

/** reports 可以是 Map、以 subjectId 为键的对象、数组，或单个 report。 */
function findReport(reports, subjectId) {
  if (!reports || !subjectId) return null
  if (Array.isArray(reports)) {
    return reports.find((item) => item && item.subjectId === subjectId) || null
  }
  if (reports instanceof Map) return reports.get(subjectId) || null
  if (typeof reports !== 'object') return null
  if (reports.subjectId === subjectId) return reports
  return reports[subjectId] || null
}

function channelsOf(target) {
  const raw = Array.isArray(target?.channels) ? target.channels : []
  const picked = []
  for (const channel of raw) {
    const key = String(channel ?? '').toLowerCase()
    if (CHANNELS.has(key) && !picked.includes(key)) picked.push(key)
  }
  return picked.length ? picked : ['panel']
}

/** 依据文案：同口径的邻居指标 + 环比 + 数据质量提示，全部来自 report，不造数。 */
function describeDetail(watch, report) {
  const latest = report?.latest
  if (!latest) return '没有可用的最新快照'
  const bits = []
  if (latest.day) bits.push(`最新 ${latest.day}`)
  const sampled = toFinite(latest.sampled)
  if (sampled !== null) bits.push(`样本 ${fmtNumber(sampled)} 条`)

  const peers = []
  for (const key of report?.peers || PEER_METRICS) {
    if (key === watch?.metric) continue
    const value = toFinite(latest[key] ?? (key === 'score' ? report?.opportunity?.score : null))
    if (value === null) continue
    peers.push(`${metricLabel(key)} ${fmtNumber(value)}`)
  }
  if (peers.length) bits.push(peers.join('、'))

  const changes = report?.changes || {}
  const moves = []
  if (toFinite(changes.supply) !== null) moves.push(`供给 ${signedPct(changes.supply)}`)
  if (toFinite(changes.priceMedian) !== null) moves.push(`价格 ${signedPct(changes.priceMedian)}`)
  if (toFinite(changes.wantDensity) !== null) moves.push(`想要密度 ${signedPct(changes.wantDensity)}`)
  if (toFinite(changes.sellers) !== null) moves.push(`卖家 ${signedPct(changes.sellers)}`)
  if (toFinite(changes.wantTotal) !== null) moves.push(`想要合计 ${signedPct(changes.wantTotal)}`)
  if (moves.length) bits.push(`环比 ${moves.join('、')}`)

  const quality = report?.dataQuality
  const flags = []
  if (quality?.trendOk === false) flags.push('趋势不足')
  if (quality?.minSampleOk === false) flags.push('样本偏少')
  if (flags.length) bits.push(`提示 ${flags.join('、')}`)

  return bits.length ? bits.join('；') : '达到阈值'
}

function subjectNameOf(watch, report) {
  const name = report?.subject?.name || watch?.subjectName || watch?.subjectId || ''
  return String(name || '监控对象')
}

function makeAlert(watch, report, nowMs, seq) {
  const value = valueOf(watch, report)
  const label = metricLabel(watch.metric)
  const op = String(watch.op ?? '>=')
  const threshold = toFinite(watch.threshold)
  const name = subjectNameOf(watch, report)
  const firedAt = new Date(nowMs).toISOString()
  return {
    id: `alert-${watch.id || 'watch'}-${nowMs}-${seq}`,
    watchId: watch.id ?? null,
    subjectId: watch.subjectId ?? null,
    topicId: watch.topicId ?? null,
    level: watch.level === 'info' || watch.level === 'error' ? watch.level : 'warn',
    title: `${name}｜${label} ${fmtNumber(value)} ${op} ${fmtNumber(threshold)}`,
    detail: describeDetail(watch, report),
    channels: channelsOf(watch),
    firedAt,
    readAt: null,
    // 下面这些字段是给 formatImText 用的（模板需要中文名、原值和阈值）。
    subjectName: name,
    metric: watch.metric,
    label,
    value,
    op,
    threshold,
    lastFiredAt: firedAt,
  }
}

/**
 * 本轮到期的 Alert。
 * 节流：同一规则 6 小时内只触发一次；触发时就地回写 watch.lastFiredAt（对象不可写时不改，
 * 但 Alert 里仍带 lastFiredAt，调用方据此持久化）。
 */
export function dueAlerts(watches, reports, nowMs, throttleMinutes = 360) {
  const now = toFinite(nowMs) ?? Date.now()
  const list = Array.isArray(watches) ? watches : []
  const alerts = []
  let seq = 0
  for (const watch of list) {
    if (!watch || typeof watch !== 'object') continue
    if (watch.enabled === false) continue
    // 课题规则按 topicId 找课题 report；旧的逐词规则按 subjectId
    const report = findReport(reports, watch.topicId || watch.subjectId)
    if (!report) continue
    if (!evaluate(watch, report)) continue
    const lastFired = lastFiredMs(watch.lastFiredAt)
    if (lastFired !== null && now - lastFired < (throttleMinutes * 60 * 1000)) continue

    const firedAt = new Date(now).toISOString()
    try {
      watch.lastFiredAt = firedAt
    } catch {
      /* 冻结的 watch 对象：不改它，Alert 里仍然带 lastFiredAt */
    }
    alerts.push(makeAlert(watch, report, now, seq))
    seq += 1
  }
  return alerts
}

const pad2 = (value) => String(value).padStart(2, '0')

/** 本地时间 yyyy-MM-dd HH:mm。 */
function formatMinute(ms) {
  const date = new Date(ms)
  return [
    date.getFullYear(),
    pad2(date.getMonth() + 1),
    pad2(date.getDate()),
  ].join('-') + ` ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

function alertTimeMs(alert) {
  const numeric = toFinite(alert?.firedAt)
  if (numeric !== null) return numeric
  const parsed = Date.parse(String(alert?.firedAt ?? ''))
  return Number.isFinite(parsed) ? parsed : Date.now()
}

/**
 * IM 文案：固定四段模板，不经过模型。
 * 名称优先取入参 subject.name，其次 alert.subjectName，最后 subjectId。
 */
export function formatImText(alert, subject) {
  const item = alert && typeof alert === 'object' ? alert : {}
  const name = String(subject?.name || item.subjectName || item.subjectId || '监控对象')
  const label = item.label || metricLabel(item.metric)
  const op = String(item.op ?? '>=')
  const lines = [
    `【闲鱼猎手】${name} 触发监控`,
    `指标：${label} ${fmtNumber(item.value)}（阈值 ${op}${fmtNumber(item.threshold)}）`,
    `依据：${item.detail || '—'}`,
    `时间：${formatMinute(alertTimeMs(item))}`,
  ]
  return lines.join('\n')
}

/**
 * 分发：panel 只计数（真正落到界面由上层读 alerts），im 逐条调 sendIm。
 * sendIm 缺失或抛错都算 failed，且不阻断其他告警。
 * nowMs 由调用方注入以保持时钟一致；这里不用它做任何判断。
 */
export async function dispatch({ alerts, sendIm, nowMs } = {}) {
  void nowMs
  const list = Array.isArray(alerts) ? alerts : []
  const hasSender = typeof sendIm === 'function'
  let panel = 0
  let im = 0
  let failed = 0
  for (const alert of list) {
    if (!alert || typeof alert !== 'object') continue
    for (const channel of channelsOf(alert)) {
      if (channel === 'panel') {
        panel += 1
        continue
      }
      if (!hasSender) {
        failed += 1
        continue
      }
      try {
        await sendIm(alert)
        im += 1
      } catch {
        failed += 1
      }
    }
  }
  return { panel, im, failed }
}
