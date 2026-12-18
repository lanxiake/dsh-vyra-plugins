// 决策留档与复盘（第 3 期）。
//
// - decisions.jsonl 只追加不改写：每次「做 / 观望 / 放弃」都留一条，带当时的指标快照，复盘时拿来跟现在比。
// - topics.json 的 decision 只放最近一条的引用（verdict / reason / at / score），列表筛选用。
// - 决策顺带定复采频率：做 = 每天，观望 = 每 3 天，放弃 = 停采。
// 本文件除 createDecisionLog 外都是纯函数。

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'

export const VERDICTS = Object.freeze(['go', 'watch', 'drop'])
export const VERDICT_LABELS = Object.freeze({ go: '做', watch: '观望', drop: '放弃' })
export const CADENCE_OF = Object.freeze({ go: 'daily', watch: 'every3d', drop: 'off' })
export const STATUS_OF = Object.freeze({ go: 'researching', watch: 'watching', drop: 'dropped' })
/** 决策后建议去的阶段：做 → 出方案；观望 / 放弃 → 跟踪 */
export const NEXT_STAGE_OF = Object.freeze({ go: 'plan', watch: 'track', drop: 'track' })
export const MAX_REASON = 200

/**
 * 复盘对比的指标。better = 'up' 表示数值变大对卖家是好事，'down' 表示变小是好事。
 * key 对应 analysis.kpis 的键；score 单独从 analysis.score 取。
 */
export const REVIEW_METRICS = Object.freeze([
  { key: 'dailyWant', label: '日均想要中位', unit: 'num', better: 'up', up: '需求在升温', down: '需求在降温' },
  { key: 'wantTotal', label: '想要合计', unit: 'int', better: 'up', up: '总需求在涨', down: '总需求在缩' },
  { key: 'conv', label: '转化率中位', unit: 'pct', better: 'up', up: '看了更愿意要', down: '看的多要的少' },
  { key: 'sellers', label: '卖家数', unit: 'int', better: 'down', up: '卖家变多，竞争在加剧', down: '卖家变少' },
  { key: 'top3', label: '头部 3 家集中度', unit: 'pct', better: 'down', up: '头部更集中，新人更难分流', down: '头部在被分流' },
  { key: 'newSellers', label: '近 30 天新进场卖家', unit: 'int', better: 'down', up: '新卖家进场加速', down: '进场放缓' },
  { key: 'price', label: '价格中位', unit: 'money', better: 'up', up: '价格在涨', down: '价格在下探' },
  { key: 'wantDelta', label: '单品想要增量', unit: 'num', better: 'up', up: '单品还在涨想要', down: '单品想要涨得慢了' },
  { key: 'score', label: '机会分', unit: 'int', better: 'up', up: '机会分上升', down: '机会分下降' },
])

/** 相对变化小于 5% 视为持平 */
export const FLAT_RATIO = 0.05

const isNum = (v) => typeof v === 'number' && Number.isFinite(v)

/**
 * 从课题分析里截一份决策快照（只存数，不存商品列表）。
 * @param {object} analysis analysisOf(topic) 的返回
 * @returns {{day:string|null, counts:object, kpis:Record<string, number|null>, score:number|null, partial:boolean, breakdown:Array<{key:string,label:string,score:number}>}}
 */
export function snapshotOf(analysis) {
  const a = analysis || {}
  const kpis = {}
  for (const [key, k] of Object.entries(a.kpis || {})) kpis[key] = k && isNum(k.value) ? k.value : null
  const score = a.score || {}
  return {
    day: (a.trend && a.trend.latest && a.trend.latest.day) || null,
    counts: { ...(a.counts || {}) },
    kpis,
    score: isNum(score.score) ? score.score : null,
    partial: Boolean(score.partial),
    breakdown: (score.breakdown || []).map((b) => ({ key: b.key, label: b.label, score: b.score })),
  }
}

/**
 * 生成一条决策记录（不落盘）。
 * @param {{topicId:string, verdict:string, reason:string, analysis:object, draft?:string|null, now?:number}} input
 * @throws verdict 不认识 / 理由为空
 */
export function makeDecision({ topicId, verdict, reason, analysis, draft = null, now = Date.now() }) {
  if (!VERDICTS.includes(verdict)) throw new Error(`决策只能是 做 / 观望 / 放弃（收到 ${verdict}）`)
  const text = String(reason || '').trim()
  if (!text) throw new Error('写一句理由再保存，复盘时要看当时为什么这么判')
  const snapshot = snapshotOf(analysis)
  return {
    id: `d-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    topicId: String(topicId || ''),
    verdict,
    reason: text.slice(0, MAX_REASON),
    at: new Date(now).toISOString(),
    score: snapshot.score,
    partial: snapshot.partial,
    snapshot,
    draft: draft ? String(draft).slice(0, 2000) : null,
  }
}

/** topics.json 里只存最近一条决策的引用 */
export function decisionRef(record) {
  return { id: record.id, verdict: record.verdict, reason: record.reason, at: record.at, score: record.score }
}

/** 快照里取某个指标的值 */
function metricValue(snapshot, key) {
  if (!snapshot) return null
  if (key === 'score') return isNum(snapshot.score) ? snapshot.score : null
  const v = snapshot.kpis && snapshot.kpis[key]
  return isNum(v) ? v : null
}

/**
 * 决策时 vs 现在，逐指标对比并解读。
 * @returns {Array<{key:string,label:string,unit:string,then:number|null,now:number|null,delta:number|null,ratio:number|null,trend:'up'|'down'|'flat'|null,tone:'better'|'worse'|'same'|null,note:string}>}
 */
export function compareSnapshots(then, now) {
  return REVIEW_METRICS.map((m) => {
    const a = metricValue(then, m.key)
    const b = metricValue(now, m.key)
    const base = { key: m.key, label: m.label, unit: m.unit, then: a, now: b }
    if (a === null || b === null) return { ...base, delta: null, ratio: null, trend: null, tone: null, note: '缺数据，没法比' }
    const delta = Number((b - a).toFixed(4))
    const ratio = a !== 0 ? Number((delta / Math.abs(a)).toFixed(4)) : null
    const flat = ratio !== null ? Math.abs(ratio) < FLAT_RATIO : delta === 0
    if (flat) return { ...base, delta, ratio, trend: 'flat', tone: 'same', note: '基本持平' }
    const trend = delta > 0 ? 'up' : 'down'
    return { ...base, delta, ratio, trend, tone: trend === m.better ? 'better' : 'worse', note: m[trend] }
  })
}

/**
 * 当初的判断还成立吗：数变好 / 变差的指标个数，结合当时的决策给一句提示。
 * @param {Array} rows compareSnapshots 的结果
 * @param {string} verdict 当时的决策
 * @returns {{better:number, worse:number, same:number, missing:number, holds:boolean|null, text:string}}
 */
export function reviewSummary(rows, verdict) {
  const count = (tone) => rows.filter((r) => r.tone === tone).length
  const better = count('better')
  const worse = count('worse')
  const same = count('same')
  const missing = rows.filter((r) => r.tone === null).length
  const base = { better, worse, same, missing }
  if (better + worse + same === 0) return { ...base, holds: null, text: '决策后还没有可比的数据，等下一轮采集。' }
  if (verdict === 'drop') {
    return better > worse
      ? { ...base, holds: false, text: `${better} 项指标好转、${worse} 项变差：放弃的理由可能不成立了，值得重新看一眼。` }
      : { ...base, holds: true, text: `${better} 项好转、${worse} 项变差：放弃的判断仍然成立。` }
  }
  if (worse > better) {
    return { ...base, holds: false, text: `${worse} 项指标变差、${better} 项好转：当初「${VERDICT_LABELS[verdict] || '决策'}」的依据在松动，建议重新评估。` }
  }
  return { ...base, holds: true, text: `${better} 项好转、${worse} 项变差、${same} 项持平：当初的判断仍然成立。` }
}

/**
 * decisions.jsonl 读写。一行一条，坏行跳过；只追加。
 * @param {{file:string}} opts
 */
export function createDecisionLog({ file }) {
  /** 全部记录（文件顺序 = 时间顺序） */
  function all() {
    if (!existsSync(file)) return []
    const out = []
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue
      try {
        const rec = JSON.parse(line)
        if (rec && rec.topicId && VERDICTS.includes(rec.verdict)) out.push(rec)
      } catch {
        /* 坏行跳过 */
      }
    }
    return out
  }
  return {
    file,
    all,
    /** 追加一条 */
    append(record) {
      mkdirSync(dirname(file), { recursive: true })
      appendFileSync(file, `${JSON.stringify(record)}\n`, 'utf8')
      return record
    },
    /** 某课题的决策历史，最新在前 */
    forTopic(topicId) {
      return all().filter((r) => r.topicId === topicId).reverse()
    },
    /** 某课题最近一条决策；没有返回 null */
    latest(topicId) {
      return this.forTopic(topicId)[0] || null
    },
  }
}
