/**
 * 记忆检索：从几百条里挑出「现在最该想起的三条」。
 *
 * ## 打分公式（来自 Generative Agents 源码）
 *
 *   score = 0.5 * recency + 3 * importance + 2 * relevance
 *
 * **这是源码里的实际权重**（`retrieve.py` 的 `gw = [0.5, 3, 2]`），
 * 不是网上很多文章写的 1:1:1。作者留了句注释说 `[1,1,1]` 也「work decently」，
 * 但实际用的是这个。
 *
 * 为什么 importance 最高：如果昨天说了「下周要上线」，今天说了「吃了拉面」，
 * 显然该记住前者，哪怕后者更新。
 *
 * ## relevance 用关键词重叠代替 embedding
 *
 * 这是「不用向量库」的关键。Generative Agents 用 OpenAI embedding，
 * 我们用关键词交集——粗糙很多，但在「几百条、话题集中」的场景下够用，
 * 而且不需要任何外部依赖或模型调用。
 */

import { keywordsOf } from './extract.js'

/**
 * 计算一条记忆的分数。
 *
 * @param memory   事件或画像
 * @param ctx.now  当前时间
 * @param ctx.keywords 当前语境的关键词（通常是最近几条对话抽出来的）
 */
export function score(memory, ctx = {}) {
  const now = ctx.now ?? Date.now()

  // ① recency：0.99 的幂次，按小时衰减。
  //    24 小时后约 0.78，一周后约 0.19。
  //    用 lastAccessed（被想起的时间）而不是 ts（发生的时间）——
  //    经常被想起的事应该保持靠前，这是 Generative Agents 的做法。
  const last = memory.lastAccessed ?? memory.ts ?? memory.updatedAt ?? now
  const hours = Math.max(0, (now - last) / 3600e3)
  const recency = Math.pow(0.99, hours)

  // ② importance：归一化到 0~1
  const importance = (memory.importance ?? 3) / 10

  // ③ relevance：关键词重叠率
  const relevance = overlap(memory.text ?? memory.content ?? '', ctx.keywords)

  return 0.5 * recency + 3 * importance + 2 * relevance
}

/**
 * 关键词重叠率。
 *
 * 用「命中的关键词数 / 查询关键词数」而不是 Jaccard——
 * 记忆文本通常比查询长得多，Jaccard 会把它压得很低。
 */
function overlap(text, queryKeywords) {
  if (!queryKeywords?.length) return 0
  const memKw = new Set(keywordsOf(text))
  let hit = 0
  for (const k of queryKeywords) {
    if (memKw.has(k)) hit += 1
  }
  return Math.min(1, hit / queryKeywords.length)
}

/**
 * 取 topN。
 *
 * @param memories 候选（事件 + 画像 + 反思，混合也行）
 * @param ctx      { now, keywords }
 * @param n        取几条，默认 3
 */
export function topN(memories, ctx = {}, n = 3) {
  if (!Array.isArray(memories) || !memories.length) return []
  return memories
    .map((m) => ({ memory: m, s: score(m, ctx) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, n)
    .map((x) => x.memory)
}

/**
 * 挑「她可以主动问」的 schedule。
 *
 * 这是「她记得你昨天在赶 deadline，今天问结果」的核心实现——
 * **纯字段筛选，不需要任何语义理解**。
 *
 * 条件：
 *   · kind === 'schedule'
 *   · resolvedAt === null（还没解决）
 *   · 发生在 1~3 天前（太新像催，太旧像失忆）
 */
export function pendingSchedules(events, now = Date.now()) {
  const DAY = 24 * 3600e3
  return (events ?? [])
    .filter((e) => (
      e.kind === 'schedule'
      && e.resolvedAt == null
      && now - e.ts > DAY          // 至少隔一天
      && now - e.ts < 3 * DAY      // 不超过三天
    ))
    .sort((a, b) => (b.importance ?? 0) - (a.importance ?? 0))
}

/**
 * 组装「主动问候」要用的上下文。
 *
 * 优先挑未解决的 schedule，不够再用高分记忆补。
 *
 * @returns { memories, hasFollowUp }
 *   hasFollowUp 表示有没有「上次说的事还没结果」——
 *   有的话问候语应该带一句跟进，那是养成感最强的地方。
 */
export function buildGreetingContext({ events = [], profiles = [], reflections = [] }, ctx = {}, n = 3) {
  const now = ctx.now ?? Date.now()

  const pending = pendingSchedules(events, now)
  const picked = []
  const used = new Set()

  // ① 先放未解决的 schedule
  for (const e of pending) {
    if (picked.length >= n) break
    picked.push(e)
    used.add(e.id)
  }

  // ② 不够就用高分补
  if (picked.length < n) {
    const rest = [
      ...events.filter((e) => !used.has(e.id)),
      ...profiles,
      ...reflections,
    ]
    for (const m of topN(rest, ctx, n - picked.length)) picked.push(m)
  }

  return {
    memories: picked,
    hasFollowUp: pending.length > 0,
  }
}

/**
 * 把记忆渲染成 prompt 片段。
 *
 * 格式参考 Memobase 的 `zh_context_prompt`：
 *   ## 用户当前状态：（画像）
 *   ## 过去事件：（事件）
 *
 * 但**去掉了它那句「除非用户有相关的需求，否则不要主动提到」**——
 * 我们要的恰恰是她主动提。这是两份文档里唯一反过来的地方。
 */
export function renderMemoryContext(memories, { maxChars = 400 } = {}) {
  if (!memories?.length) return ''

  const lines = []
  let used = 0
  for (const m of memories) {
    const text = m.text ?? m.content ?? ''
    if (!text) continue
    // token 预算：几百条场景下 300~500 字符足够，不需要 1000
    if (used + text.length > maxChars) break
    lines.push(`- ${text}`)
    used += text.length
  }

  if (!lines.length) return ''
  return `## 你记得的事：\n${lines.join('\n')}`
}