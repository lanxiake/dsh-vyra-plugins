// AI 结论草稿（第 3 期）：把课题分析里的数整理成「事实清单」交给模型，让它写一段决策建议。
//
// 硬约束：草稿只能引用事实清单里的数。模型照样可能编数，所以 unverifiedNumbers 再过一遍，
// 把清单里没有的数字挑出来给人看（不悄悄删）。没有模型时不出草稿，只给机会分。

import { VERDICTS } from './decisions.js'

const isNum = (v) => typeof v === 'number' && Number.isFinite(v)
const fmt = (v, d = 2) => (isNum(v) ? String(Number(v.toFixed(d))) : null)
const pctText = (v) => (isNum(v) ? `${fmt(v * 100, 1)}%` : null)

/**
 * 课题分析 → 事实清单（每条一句，带数）。缺数据的指标不进清单。
 * @param {{need:string, intent?:{form?:string}}} topic
 * @param {object} analysis analysisOf 的返回
 * @returns {string[]}
 */
export function factsOf(topic, analysis) {
  const a = analysis || {}
  const k = a.kpis || {}
  const v = (key) => (k[key] && isNum(k[key].value) ? k[key].value : null)
  const facts = []
  const push = (text, ok) => { if (ok) facts.push(text) }
  const counts = a.counts || {}
  push(`直接竞品 ${counts.direct} 条，抓过详情 ${counts.detail} 条，替代形态 ${counts.alternative} 条`, isNum(counts.direct))
  push(`想要合计 ${v('wantTotal')}`, v('wantTotal') !== null)
  push(`日均想要中位 ${fmt(v('dailyWant'))}`, v('dailyWant') !== null)
  push(`想要转化率中位 ${pctText(v('conv'))}`, v('conv') !== null)
  push(`去重卖家 ${v('sellers')} 个`, v('sellers') !== null)
  push(`头部 3 家占全部想要的 ${pctText(v('top3'))}`, v('top3') !== null)
  push(`价格中位 ${fmt(v('price'))} 元（${(k.price && k.price.sub) || ''}）`, v('price') !== null)
  push(`近 30 天新进场卖家 ${v('newSellers')} 个`, v('newSellers') !== null)
  push(`近 30 天上架 ${v('newItems')} 条`, v('newItems') !== null)
  push(`单品想要增量中位 ${fmt(v('wantDelta'))}`, v('wantDelta') !== null)
  const score = a.score || {}
  push(`机会分 ${score.score}（满分 100，口径待校准${score.partial ? '，部分维度数据不足' : ''}）`, isNum(score.score))
  for (const b of score.breakdown || []) facts.push(`${b.label} ${b.score} 分（权重 ${b.weight}）：${b.evidence}`)
  const ch = a.trend && a.trend.changes
  if (ch) {
    const moves = [['sellers', '卖家数'], ['priceMedian', '价格中位'], ['wantTotal', '想要合计']]
      .filter(([key]) => isNum(ch[key]))
      .map(([key, label]) => `${label} ${ch[key] > 0 ? '+' : ''}${ch[key]}%`)
    push(`最近两次采集环比：${moves.join('、')}`, moves.length > 0)
  }
  for (const s of (a.sellers || []).slice(0, 3)) {
    facts.push(`头部卖家「${s.name}」：${s.count} 条商品，想要占 ${pctText(s.share) || '—'}，交付方式 ${s.delivery || '未知'}`)
  }
  for (const n of (a.quality && a.quality.notes) || []) facts.push(`数据提示：${n}`)
  return facts
}

/**
 * 结论草稿提示词。
 * @param {object} topic
 * @param {string[]} facts factsOf 的结果
 */
export function buildDraftMessages(topic, facts) {
  const system = [
    '你是闲鱼卖家的选品顾问。根据下面的「事实清单」，给出做 / 观望 / 放弃的建议。',
    '',
    '【硬性要求】',
    '1. 只能引用事实清单里出现过的数字，不许估算、换算或编造任何新数字。',
    '2. 清单里没有的信息，写进「缺口」，不要猜。',
    '3. 依据 2–4 条，每条一句话，必须带清单里的数。',
    '4. 结论一句话，说清建议和最主要的理由。',
    '5. 机会分的公式还没校准，不能只凭机会分下结论。',
    '',
    '只输出 JSON：{"建议":"go|watch|drop","结论":"...","依据":["..."],"缺口":["..."]}',
  ].join('\n')
  const user = [
    `需求：${topic && topic.need}`,
    `商品形态：${(topic && topic.intent && topic.intent.form) || 'other'}`,
    '',
    '======= 事实清单 =======',
    ...facts.map((f, i) => `${i + 1}. ${f}`),
  ].join('\n')
  return { system, user }
}

/**
 * 解析模型输出；不合规返回 null。
 * @returns {{suggest:string, summary:string, bullets:string[], gaps:string[]}|null}
 */
export function parseDraft(raw) {
  const text = String(raw || '').replace(/```json|```/g, '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let obj
  try {
    obj = JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
  const suggest = String(obj.建议 || obj.suggest || '').trim()
  const summary = String(obj.结论 || obj.summary || '').trim()
  if (!VERDICTS.includes(suggest) || !summary) return null
  const list = (v) => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean).slice(0, 6) : [])
  return { suggest, summary, bullets: list(obj.依据 || obj.bullets), gaps: list(obj.缺口 || obj.gaps) }
}

/** 文本里的数字（去掉千分位逗号）；0–10 的整数太常见（「3 家」「第 2 次」），不检查 */
function numbersIn(text) {
  return [...String(text || '').replace(/(\d),(\d{3})/g, '$1$2').matchAll(/\d+(?:\.\d+)?/g)]
    .map((m) => m[0])
    .filter((n) => n.includes('.') || Number(n) > 10)
}

/**
 * 草稿里出现、但事实清单里没有的数字。
 * @param {{summary:string, bullets:string[], gaps:string[]}} draft
 * @param {string[]} facts
 * @returns {string[]} 去重后的可疑数字
 */
export function unverifiedNumbers(draft, facts) {
  const allowed = new Set(numbersIn(facts.join('\n')).map((n) => String(Number(n))))
  const text = [draft.summary, ...(draft.bullets || []), ...(draft.gaps || [])].join('\n')
  return [...new Set(numbersIn(text).map((n) => String(Number(n))))].filter((n) => !allowed.has(n))
}

/** 草稿 → 留档用的纯文本 */
export function draftText(draft) {
  if (!draft) return ''
  return [draft.summary, ...draft.bullets.map((b) => `- ${b}`)].join('\n')
}
