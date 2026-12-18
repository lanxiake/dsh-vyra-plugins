/**
 * 商机课题（Topic）：一句需求 + 结构化意图 + 最多 5 个搜索词，贯穿立题到跟踪七个阶段。
 *
 * 第 1 期约定：subjects.json 仍是「每个搜索词的采集单元」，课题用 keywords[].subjectId 引用它，
 * 这样旧的报告、方案、监控按词照常工作；课题只负责把词串起来并做三分类。
 */

import { CLASSES, intentHash, normalizeIntent, normalizeKeywordPlan, ruleIntent } from './intent.js'

export const STAGES = ['intake', 'collect', 'filter', 'analyze', 'decide', 'plan', 'track']
export const STATUSES = ['researching', 'watching', 'dropped', 'done']
export const CADENCES = ['daily', 'every3d', 'off']

/** 生成课题 id */
export function newTopicId(now = Date.now()) {
  return `topic-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

/**
 * 课题规范化（写入前调用）：补默认值、规范意图与搜索词、重算 intentHash。
 * @throws 需求原话为空
 */
export function normalizeTopic(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const need = String(r.need || '').trim()
  if (!need) throw new Error('课题缺少需求原话')
  const intent = normalizeIntent(r.intent || ruleIntent(need), need, 'rule')
  const rawKeywords = Array.isArray(r.keywords) ? r.keywords : []
  const sidOf = new Map(rawKeywords.map((k) => [String(k?.word || '').trim(), String(k?.subjectId || '')]))
  return {
    id: String(r.id || '') || newTopicId(),
    need,
    intent,
    intentHash: intentHash(intent),
    keywords: normalizeKeywordPlan(rawKeywords).map((k) => ({ ...k, subjectId: sidOf.get(k.word) || '' })),
    stage: STAGES.includes(r.stage) ? r.stage : 'intake',
    status: STATUSES.includes(r.status) ? r.status : 'researching',
    cadence: CADENCES.includes(r.cadence) ? r.cadence : 'daily',
    decision: r.decision || null,
    watchTargets: (Array.isArray(r.watchTargets) ? r.watchTargets : [])
      .map((w) => ({ type: String(w?.type || ''), subjectId: String(w?.subjectId || ''), name: String(w?.name || '') }))
      .filter((w) => w.subjectId),
    migratedFrom: r.migratedFrom ? String(r.migratedFrom) : null,
    createdAt: r.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
}

/**
 * 旧 subjects → 课题（只在 topics.json 不存在时调用一次）。
 * keyword 对象 → 单词课题（id = topic-<旧 id>，历史快照按词关联，趋势不断）；
 * item / seller 对象 → 统一挂到一个「盯梢对象」课题的 watchTargets。
 */
export function migrateFromSubjects(subjects) {
  const list = Array.isArray(subjects) ? subjects : []
  const topics = list
    .filter((s) => s && s.type === 'keyword' && String(s.name || '').trim())
    .map((s) => normalizeTopic({
      id: `topic-${s.id}`,
      need: s.name,
      intent: ruleIntent(s.name),
      keywords: [{ word: s.name, role: 'core', subjectId: s.id }],
      stage: 'analyze',
      cadence: s.cadence === 'manual' ? 'off' : 'daily',
      migratedFrom: s.id,
      createdAt: s.createdAt,
    }))
  const targets = list.filter((s) => s && (s.type === 'item' || s.type === 'seller'))
  if (targets.length) {
    topics.push(normalizeTopic({
      id: 'topic-watch-targets',
      need: '盯梢对象（从旧版迁移）',
      keywords: [],
      stage: 'track',
      cadence: 'off',
      watchTargets: targets.map((s) => ({ type: s.type, subjectId: s.id, name: s.name })),
      migratedFrom: 'item/seller',
    }))
  }
  return topics
}

/**
 * 各搜索词的样本合并去重：同一 itemId 只留第一次出现的那条，keywords 记录被哪些词搜到。
 * @param {Array<{word:string, items:Array}>} groups
 */
export function mergeTopicItems(groups) {
  const byId = new Map()
  for (const g of Array.isArray(groups) ? groups : []) {
    for (const it of g.items || []) {
      const id = String(it.itemId || it.item_id || '')
      if (!id) continue
      const prev = byId.get(id)
      if (prev) {
        if (!prev.keywords.includes(g.word)) prev.keywords.push(g.word)
        continue
      }
      byId.set(id, { ...it, itemId: id, keywords: [g.word] })
    }
  }
  return [...byId.values()]
}

/** 三分类计数（未知分类不计） */
export function countClasses(items) {
  const counts = Object.fromEntries(CLASSES.map((c) => [c, 0]))
  for (const it of items || []) if (it && counts[it.class] !== undefined) counts[it.class] += 1
  return counts
}

/** 判定缓存键：意图一变（intentHash 变）旧缓存自然失效 */
export function judgeKey(topic, itemId) {
  return `${topic.id}::${topic.intentHash}::${itemId}`
}
