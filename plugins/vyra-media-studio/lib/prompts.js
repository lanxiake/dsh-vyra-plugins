/**
 * 提示词的构造和模型输出的解析。
 *
 * 全部是纯函数：给定输入就得到固定的提示词，方便测试，也方便以后调整措辞时
 * 一眼看到改了什么。
 *
 * @module dsh-vyra-media-studio/lib/prompts
 */

import { extractJson } from './research.js'

/** 每段提示词末尾统一的语气要求。 */
const VOICE = '用大白话，开头第一句就说人话，别用「在当今」「随着」开头，少用破折号。'

/** 复盘数据项的中文名。 */
const METRIC_NAMES = { views: '阅读/播放', likes: '点赞', saves: '收藏', comments: '评论', shares: '转发' }

/**
 * 把模型给的数组规整成干净的字符串列表。
 * @param {unknown} value
 * @param {number} limit
 * @returns {string[]}
 */
function listOf(value, limit) {
  return (Array.isArray(value) ? value : [])
    .map((entry) => String(entry ?? '').trim())
    .filter(Boolean)
    .slice(0, limit)
    .map((entry) => entry.slice(0, 300))
}

/**
 * 作者设定转成提示词行，没填的项不出现。
 * @param {object} [profile]
 * @returns {string[]}
 */
export function profileLines(profile = {}) {
  const lines = []
  if (profile?.who) lines.push(`我是谁：${profile.who}`)
  if (profile?.audience) lines.push(`写给谁：${profile.audience}`)
  if (profile?.style) lines.push(`风格偏好：${profile.style}`)
  if (profile?.platforms?.length) lines.push(`常发平台：${profile.platforms.join('、')}`)
  if (profile?.redLines?.length) lines.push(`红线（绝对不写）：${profile.redLines.join('；')}`)
  return lines
}

/**
 * 经验转成提示词行。
 * @param {Array<{ text: string, kind: string }>} [lessons]
 * @returns {string[]}
 */
export function lessonLines(lessons = []) {
  return lessons.map((lesson) => `${lesson.kind === 'avoid' ? '避免' : '有效'}：${lesson.text}`)
}

/**
 * 相关历史转成提示词行。
 * @param {{ works?: object[], inspirations?: object[] }} [history]
 * @returns {string[]}
 */
export function historyLines(history = {}) {
  const lines = []
  for (const work of history.works ?? []) {
    lines.push(`- 写过：${work.title || work.topic}${work.summary ? `（复盘：${work.summary.slice(0, 120)}）` : ''}`)
  }
  for (const idea of history.inspirations ?? []) lines.push(`- 记过的相关灵感：${idea.text.slice(0, 80)}`)
  return lines
}

const RESEARCH_SYSTEM = [
  '你是一个帮自媒体作者做选题研究的助手。',
  '根据作者的灵感、参考文章、历史记录和经验，给出能直接动笔的写作思路。',
  '只输出 JSON，不要解释。格式：',
  '{"summary":"三到五句话总结同类内容在讲什么、还缺什么","references":[{"i":0,"takeaway":"这篇的核心观点","highlight":"值得借鉴的写法"}],"angles":["切入角度"],"outline":["第一段写什么"],"titles":["标题"],"hooks":["开头第一句"]}',
  'references 里的 i 是参考编号，从 0 开始；没有参考就给空数组。',
  'angles 给 3 个，outline 给 4 到 7 段，titles 给 5 个，hooks 给 3 个。',
  '角度要避开参考文章已经写烂的说法，优先用作者的经验和真实经历。',
].join('\n')

/**
 * 研究这一步的提示词。
 * @param {{ topic: string, profile?: object, references?: object[], history?: object }} input
 * @returns {{ system: string, user: string }}
 */
export function researchMessages({ topic, profile, references = [], history }) {
  const parts = [`灵感：${topic}`]
  const me = profileLines(profile)
  if (me.length) parts.push(`\n作者设定：\n${me.join('\n')}`)
  if (references.length) {
    const rows = references.map((reference, index) => {
      const excerpt = String(reference.excerpt ?? '').replace(/\s+/gu, ' ').slice(0, 300)
      return `${index}. [${reference.source || reference.origin}] ${reference.title}${excerpt ? `\n   ${excerpt}` : ''}`
    })
    parts.push(`\n参考文章：\n${rows.join('\n')}`)
  } else {
    parts.push('\n参考文章：没有搜到，靠经验和常识给思路。')
  }
  const past = historyLines(history)
  if (past.length) parts.push(`\n历史记录：\n${past.join('\n')}`)
  const lessons = lessonLines(history?.lessons ?? [])
  if (lessons.length) parts.push(`\n作者的经验：\n${lessons.join('\n')}`)
  return { system: RESEARCH_SYSTEM, user: parts.join('\n') }
}

/**
 * 解析研究结果。
 * @param {string} text - 模型原文。
 * @param {number} referenceCount - 传给模型的参考条数，用来丢掉越界编号。
 */
export function parseResearch(text, referenceCount) {
  const parsed = extractJson(text)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: '模型没按格式回答，参考已保存，可以点「重新研究」再试' }
  }
  const plan = {
    angles: listOf(parsed.angles, 6),
    outline: listOf(parsed.outline, 12),
    titles: listOf(parsed.titles, 8),
    hooks: listOf(parsed.hooks, 6),
  }
  const summary = String(parsed.summary ?? '').trim().slice(0, 1200)
  if (!summary && plan.outline.length === 0 && plan.angles.length === 0) {
    return { ok: false, reason: '模型没给出可用的思路，参考已保存，可以点「重新研究」再试' }
  }
  const notes = (Array.isArray(parsed.references) ? parsed.references : [])
    .map((entry) => ({
      index: Number(entry?.i),
      takeaway: String(entry?.takeaway ?? '').trim().slice(0, 300),
      highlight: String(entry?.highlight ?? '').trim().slice(0, 300),
    }))
    .filter((entry) => Number.isInteger(entry.index) && entry.index >= 0 && entry.index < referenceCount)
  return { ok: true, summary, plan, notes }
}

const DRAFT_SYSTEM = [
  '你是作者本人，在写一篇要发出去的内容。',
  VOICE,
  '直接输出正文（Markdown），第一行用「# 」写标题，不要任何解释。',
].join('\n')

/**
 * 生成初稿的提示词。
 * @param {{ work: object, profile?: object, lessons?: object[] }} input
 * @returns {{ system: string, user: string }}
 */
export function draftMessages({ work, profile, lessons = [] }) {
  const parts = [`主题：${work.topic}`]
  if (work.title) parts.push(`标题：${work.title}`)
  if (work.research?.summary) parts.push(`\n研究总结：${work.research.summary}`)
  if (work.plan?.angles?.length) parts.push(`\n切入角度（挑最合适的一个）：\n${work.plan.angles.map((angle) => `- ${angle}`).join('\n')}`)
  if (work.plan?.outline?.length) parts.push(`\n大纲：\n${work.plan.outline.map((line, index) => `${index + 1}. ${line}`).join('\n')}`)
  if (work.plan?.hooks?.length) parts.push(`\n开头可以用：${work.plan.hooks[0]}`)
  const notes = (work.references ?? []).filter((entry) => entry.takeaway || entry.highlight).slice(0, 6)
  if (notes.length) {
    const rows = notes.map((entry) => `- ${entry.title}：${entry.takeaway}${entry.highlight ? `；写法：${entry.highlight}` : ''}`)
    parts.push(`\n参考要点（只借鉴思路，不要照抄）：\n${rows.join('\n')}`)
  }
  const me = profileLines(profile)
  if (me.length) parts.push(`\n作者设定：\n${me.join('\n')}`)
  const learned = lessonLines(lessons)
  if (learned.length) parts.push(`\n作者的经验：\n${learned.join('\n')}`)
  return { system: DRAFT_SYSTEM, user: parts.join('\n') }
}

const REVISE_SYSTEM = [
  '你在帮作者改稿。',
  '只按作者的要求改，没提到的地方尽量保持原样。',
  VOICE,
  '直接输出改好的完整正文（Markdown），不要任何解释。',
].join('\n')

/**
 * 一句话改写的提示词。
 * @param {{ work: object, instruction: string, profile?: object }} input
 * @returns {{ system: string, user: string }}
 */
export function reviseMessages({ work, instruction, profile }) {
  const me = profileLines(profile)
  const parts = [`修改要求：${instruction}`]
  if (me.length) parts.push(`\n作者设定：\n${me.join('\n')}`)
  parts.push(`\n原文：\n${work.body}`)
  return { system: REVISE_SYSTEM, user: parts.join('\n') }
}

const REVIEW_SYSTEM = [
  '你在帮作者复盘一篇已经发出去的内容。',
  '只输出 JSON，不要解释。格式：',
  '{"summary":"两三句话说清这篇表现怎么样、主要原因是什么","keep":["下次继续这么做的一条经验"],"avoid":["下次要避免的一条经验"]}',
  '每条经验不超过 60 字，要具体到能照着做；keep 和 avoid 各给 0 到 3 条。',
  '数据缺失时不要编数字，只根据已有信息判断。',
].join('\n')

/**
 * AI 复盘的提示词。
 * @param {{ work: object, profile?: object, lessons?: object[] }} input
 * @returns {{ system: string, user: string }}
 */
export function reviewMessages({ work, profile, lessons = [] }) {
  const review = work.review ?? {}
  const metrics = Object.entries(review.metrics ?? {})
    .map(([key, value]) => `${METRIC_NAMES[key] ?? key} ${value}`)
    .join('，') || '没有填数据'
  const parts = [`标题：${work.title || work.topic}`, `平台：${review.platform || '没填'}`, `数据：${metrics}`]
  if (review.notes) parts.push(`作者的观察：${review.notes}`)
  if (work.body) parts.push(`\n正文开头：\n${work.body.slice(0, 600)}`)
  const learned = lessonLines(lessons)
  if (learned.length) parts.push(`\n已有经验（不要重复）：\n${learned.join('\n')}`)
  const me = profileLines(profile)
  if (me.length) parts.push(`\n作者设定：\n${me.join('\n')}`)
  return { system: REVIEW_SYSTEM, user: parts.join('\n') }
}

/**
 * 解析 AI 复盘结果。
 * @param {string} text - 模型原文。
 */
export function parseReview(text) {
  const parsed = extractJson(text)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: '模型没按格式回答，再点一次试试' }
  }
  const summary = String(parsed.summary ?? '').trim().slice(0, 600)
  if (!summary) return { ok: false, reason: '模型没给出复盘结论，再点一次试试' }
  return { ok: true, summary, keep: listOf(parsed.keep, 3), avoid: listOf(parsed.avoid, 3) }
}

/**
 * 去掉模型给正文包上的代码围栏。
 * @param {string} text
 * @returns {string}
 */
export function cleanBody(text) {
  const raw = String(text ?? '').trim()
  const fenced = raw.match(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/u)
  return (fenced ? fenced[1] : raw).trim()
}

/**
 * 读出正文里的一级标题。
 * @param {string} body
 * @returns {string} 没有标题时返回空串。
 */
export function titleOf(body) {
  return String(body ?? '').match(/^#\s+(.+)$/mu)?.[1]?.trim().slice(0, 120) ?? ''
}
