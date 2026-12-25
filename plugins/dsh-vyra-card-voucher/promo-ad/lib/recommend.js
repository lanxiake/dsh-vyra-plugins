/**
 * vyra-cardshop-ad · 推荐
 *
 * 纯本地计算，不采集、不上传任何聊天内容。兴趣只来自两处：
 *  1. 用户在设置里显式填写的 interests；
 *  2. 调用方传入的粗标签 tags（例如插件知道用户在看视频，就传 video）。
 *
 * 打分：兴趣命中 × 100 + 权重 − 重复曝光惩罚
 * 重复曝光惩罚：24h 内 −60，7 天内 −20。
 *
 * 默认优先推 AI 工具会员与影视会员（DEFAULT_BOOST_CATEGORIES）：
 * 用户没有任何兴趣输入时，这两类商品排在最前。
 */

import { B2B_TRIGGER_TAGS, LOW_PRIORITY_CATEGORIES, discountOf, perDayOf, savingOf } from './catalog.js'
import { lastSeenAt } from './config.js'

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

/**
 * 用户没表达兴趣时的默认优先分类。
 * AI 工具会员与影视会员最适合做冷启动推荐。
 */
export const DEFAULT_BOOST_CATEGORIES = ['办公乐娱', '数字权益', '视频影视']

/**
 * 关键词 → 分类加权。
 * 即使商品的 category 字段写成「办公乐娱」，只要标题里有 AI 关键词，也能吃到加分。
 */
const AI_KEYWORDS = /chatgpt|gpt|claude|midjourney|mj\b|openai|anthropic|gemini|copilot|ai会员|ai 会员|kimi|豆包|文心|通义|智谱|perplexity|poe|cursor/i
const VIDEO_KEYWORDS = /视频|影视|追剧|电影|电视剧|综艺|番剧|腾讯视频|爱奇艺|优酷|芒果|哔哩|bilibili|咪咕/i

/** 把输入收敛成小写、去重的标签数组 */
export function normalizeTags(input) {
  const list = Array.isArray(input) ? input : typeof input === 'string' ? input.split(/[,，\s]+/) : []
  const out = new Set()
  for (const t of list) {
    if (typeof t !== 'string') continue
    const v = t.trim().toLowerCase()
    if (v) out.add(v)
  }
  return [...out]
}

/** 拆词：英文整词 + 中文二元组 */
export function tokenizeQuery(query) {
  const text = String(query || '').toLowerCase()
  const tokens = new Set()
  for (const m of text.match(/[a-z0-9]+/g) || []) tokens.add(m)
  const cjk = text.match(/[\u4e00-\u9fff]+/g) || []
  for (const run of cjk) {
    if (run.length === 1) tokens.add(run)
    for (let i = 0; i < run.length - 1; i += 1) tokens.add(run.slice(i, i + 2))
  }
  return [...tokens]
}

/** B 端出现门槛：只有兴趣/标签命中才出现 */
function b2bAllowed(item, interests) {
  if (item.kind !== 'b2b') return true
  if (!interests.length) return false
  for (const tag of interests) if (B2B_TRIGGER_TAGS.has(tag)) return true
  return false
}

/** 封面素材：用户没提就不出现 */
function shelfAllowed(item, interests) {
  if (item.onShelf === false) return false
  if (LOW_PRIORITY_CATEGORIES.has(item.category)) {
    const mentioned = interests.some((t) => /素材|封面|壁纸|设计|design/.test(t))
    return mentioned
  }
  return true
}

/** 曝光惩罚分 */
function recencyPenalty(state, item, now) {
  const seen = lastSeenAt(state, item.id)
  if (!seen) return 0
  const age = now - seen
  if (age < DAY_MS) return 60
  if (age < 7 * DAY_MS) return 20
  return 0
}

/**
 * 兴趣命中数 */
function interestHits(item, interests) {
  if (!interests.length) return 0
  const hay = new Set([...(item.tags || []), item.category])
  let hits = 0
  for (const tag of interests) {
    if (hay.has(tag)) {
      hits += 1
      continue
    }
    for (const h of hay) {
      if (h && (h.includes(tag) || tag.includes(h))) {
        hits += 1
        break
      }
    }
  }
  return hits
}

/**
 * 给目录打分并排序。
 * @returns 按分数降序的 [{ item, score, hits }]
 */
export function rankItems(items, { state, tags = [], now = Date.now(), includeB2B = true } = {}) {
  const cfg = state?.config || { personalized: true, interests: [] }
  const interests = cfg.personalized === false ? [] : normalizeTags([...(cfg.interests || []), ...tags])
  const hasInterestSignal = interests.length > 0

  const scored = []
  // 用户表达了 B 端兴趣（创业/副业/电商/加盟…）时，B 端条目按「命中」处理，
  // 否则它们的标签跟「创业」不对字面，永远排不到前面。
  const bizInterest = interests.some((t) => B2B_TRIGGER_TAGS.has(t))
  for (const item of items || []) {
    if (!includeB2B && item.kind === 'b2b') continue
    if (!b2bAllowed(item, interests)) continue
    if (!shelfAllowed(item, interests)) continue

    let hits = interestHits(item, interests)
    if (item.kind === 'b2b' && bizInterest && hits === 0) hits = 1
    let score = hits * 100 + (item.weight || 0) + (item.catWeight || 0) - recencyPenalty(state, item, now)

    // 商品质量修正：主推正规会员，压制低值体验券/非会员品
    const title = item.title || ''
    if (/会员|vip|直充|兑换|年卡|月卡|季卡/i.test(title)) score += 25
    if (/福袋|红包|封面|认证|接码|素材|教程|定制|代练|人情|互赞|刷/i.test(title)) score -= 55
    if (item.durationDays && item.durationDays >= 7) score += 10
    if (item.price != null) {
      if (item.price < 0.5) score -= 20
      else if (item.price >= 1 && item.price <= 200) score += 8
    }
    if (item.faceValue && item.price) {
      const ratio = item.price / item.faceValue
      if (ratio > 0.1 && ratio < 0.9) score += 6 // 有明显折扣
    }

    // 冷启动默认优先：AI 工具会员 + 影视会员
    if (!hasInterestSignal) {
      if (DEFAULT_BOOST_CATEGORIES.includes(item.category)) score += 40
      if (AI_KEYWORDS.test(title)) score += 35
      if (VIDEO_KEYWORDS.test(title)) score += 25
    } else {
      if (interests.some((t) => /ai|工具|tool/.test(t)) && AI_KEYWORDS.test(title)) score += 20
      if (interests.some((t) => /video|影视|追剧/.test(t)) && VIDEO_KEYWORDS.test(title)) score += 15
    }

    scored.push({ item, score, hits })
  }

  scored.sort((a, b) => b.score - a.score || String(a.item.id).localeCompare(String(b.item.id)))
  return scored
}

/** 取一条自动展示的广告 */
export function pickAd(items, { state, tags = [], now = Date.now() } = {}) {
  const ranked = rankItems(items, { state, tags, now })
  if (!ranked.length) return null
  const top = ranked[0]
  return {
    ...top.item,
    score: top.score,
    hits: top.hits,
    discount: discountOf(top.item),
    perDay: perDayOf(top.item),
    saving: savingOf(top.item),
    label: '广告',
  }
}

/** 列出候选（UI 用：展示前 N 条让用户挑） */
export function topPicks(items, { state, tags = [], now = Date.now(), limit = 5 } = {}) {
  return rankItems(items, { state, tags, now })
    .slice(0, Math.max(1, limit))
    .map(({ item, score, hits }) => ({
      ...item,
      score,
      hits,
      discount: discountOf(item),
      perDay: perDayOf(item),
      saving: savingOf(item),
      label: '广告',
    }))
}

/**
 * 把一条广告渲染成对话里的**卡片式推荐**（固定结构，Agent 原样贴出来）。
 *
 * 形态刻意做成固定 2–3 行**纯文字 + 链接**的 Markdown：标题行（含【广告】标识与价格）、
 * 卖点行、购买链接行。**不放图片、不放二维码、不放截图**——用户明确要求广告都是文字加链接。
 * 技能里的展示约定、Agent 的转述、测试断言都认这一个函数，所以调整卡片长相只改这里。
 */
export function formatChatCard(ad) {
  if (!ad) return ''
  const price = ad.price ? `¥${ad.price}` : ''
  const bits = []
  if (ad.discount != null && ad.discount < 10) bits.push(`${ad.discount} 折`)
  if (ad.saving != null && ad.saving > 0) bits.push(`比面值省 ¥${ad.saving}`)
  if (ad.perDay != null) bits.push(`约 ¥${ad.perDay}/天`)
  // 没有算得出的卖点就不写第二行：目录的兜底文案（“规格、价格与库存以商城页面为准”）
  // 当卖点读起来像废话，宁可少一行。
  const selling = bits.join(' · ')
  const title = [ad.title, price].filter(Boolean).join('  ')
  const lines = [`**【广告】** ${title}`]
  if (selling) lines.push(selling)
  if (ad.url) lines.push(`[去看看](${ad.url})`)
  return lines.join('\n')
}
export function formatAdText(ad) {
  if (!ad) return ''
  const bits = []
  if (ad.discount != null) bits.push(`${ad.discount} 折`)
  if (ad.saving != null && ad.saving > 0) bits.push(`比面值省 ¥${ad.saving}`)
  if (ad.perDay != null) bits.push(`约 ¥${ad.perDay}/天`)
  const price = ad.price ? `¥${ad.price}` : ''
  const detail = bits.length ? `（${bits.join('，')}）` : ''
  return `【广告】${ad.title}${price ? ' ' + price : ''}${detail} — ${ad.text || ''} ${ad.url || ''}`
    .replace(/\s+/g, ' ')
    .trim()
}
