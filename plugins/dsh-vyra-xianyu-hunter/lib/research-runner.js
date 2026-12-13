/**
 * AI 深度研究在 Host 侧的编排：串起 AI 理解 → 多轮搜索 → 去重 → AI 汇总。
 * 与 research.js 的分工：research.js 只有纯函数（prompt 构造 / 解析 / 去重），
 * 这里负责调用 llm 和搜索，方便单测拿假通道跑。
 */
import { runCollect } from './collect.js'
import {
  MAX_KEYWORDS,
  buildUnderstandMessages,
  buildReportMessages,
  parseJsonBlock,
  normalizeKeywords,
  dedupeItems,
  renderReportMarkdown,
} from './research.js'
import { summarizeSnapshot } from './metrics.js'

const AI_TIMEOUT_MS = 60_000

/** 调一次模型拿纯文本；失败抛错，由上层写入 job.error */
export async function askOnce(llm, route, { system, user, timeoutMs = AI_TIMEOUT_MS }) {
  const controller = new AbortController()
  let timer = null
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      try { controller.abort() } catch { /* 已结束 */ }
      resolve(null)
    }, timeoutMs)
    if (typeof timer?.unref === 'function') timer.unref()
  })

  const collect = (async () => {
    let text = ''
    const stream = llm.stream({
      provider: route.provider,
      model: route.model,
      messages: [{ role: 'user', content: [{ type: 'text', text: user }] }],
      system,
      signal: controller.signal,
    })
    for await (const chunk of stream) {
      if (chunk && chunk.type === 'text-delta') text += String(chunk.text ?? '')
    }
    return text
  })()

  const result = await Promise.race([collect, timeout])
  if (timer) clearTimeout(timer)
  collect.catch(() => {})
  if (result === null) throw new Error('模型响应超时')
  return result
}

/**
 * 执行一次完整研究。全程通过 onStep 回报进度。
 *
 * @param {object} deps { llm, route, collect: (keyword)=>Promise<{items,supply}>, onStep }
 *   collect 由 index.js 注入，内部包着 runCollect + 读快照，测试时可替换成假的。
 */
export async function runResearch(need, deps, onStep = () => {}) {
  const { llm, route, collect } = deps

  /* ---- 第 1 步：理解需求 ---- */
  onStep('understand', 'running')
  const { system, user } = buildUnderstandMessages(need)
  const rawUnderstand = await askOnce(llm, route, { system, user })
  const parsed = parseJsonBlock(rawUnderstand)
  if (!parsed) throw new Error('模型没有返回可解析的需求理解结果')
  const keywords = normalizeKeywords(parsed.搜索词 || parsed.keywords)
  if (!keywords.length) throw new Error('模型没能给出可用的搜索词')
  const understood = {
    core: String(parsed.核心需求 || parsed.core || '').trim(),
    buyer: String(parsed.目标买家 || parsed.buyer || '').trim(),
    exclude: Array.isArray(parsed.排除项 || parsed.exclude) ? (parsed.排除项 || parsed.exclude) : [],
  }
  onStep('understand', 'done', `「${understood.core || need}」· ${keywords.length} 个词`)

  /* ---- 第 2 步：逐个搜索 ---- */
  const searched = []
  for (let i = 0; i < keywords.length; i += 1) {
    const kw = keywords[i]
    onStep('search', 'running', `${i + 1}/${keywords.length} · ${kw.word}`)
    try {
      const got = await collect(kw.word)
      searched.push({
        keyword: kw.word,
        reason: kw.reason,
        items: got.items || [],
        supply: got.supply ?? null,
        ok: true,
      })
      onStep('search', 'done', `${keywords.length} 个词完成 · ${searched.reduce((n, s) => n + s.items.length, 0)} 条样本`)
    } catch (err) {
      // 单个词失败不中断整体流程，记录下来继续
      searched.push({ keyword: kw.word, reason: kw.reason, items: [], supply: null, ok: false, error: String(err?.message || err) })
      onStep('search', 'done', `${i + 1}/${keywords.length} 完成（${kw.word} 失败）`)
    }
  }
  if (!searched.some((s) => s.items.length)) throw new Error('所有搜索词都没有返回商品')

  /* ---- 第 3 步：去重 ---- */
  onStep('dedupe', 'running')
  const items = dedupeItems(searched.map((s) => ({ keyword: s.keyword, items: s.items })))
  onStep('dedupe', 'done', `${searched.reduce((n, s) => n + s.items.length, 0)} 条 → 去重后 ${items.length} 条`)

  /* ---- 第 4 步：AI 汇总 ---- */
  onStep('analyze', 'running')
  const comparisons = searched.map((s) => {
    const sum = summarizeSnapshot({ items: s.items, supply: s.supply })
    return {
      word: s.keyword,
      reason: s.reason,
      supply: s.supply,
      sampled: s.items.length,
      priceMedian: sum.priceMedian,
      wantDensity: sum.wantDensity,
      ok: s.ok,
    }
  })
  const rep = buildReportMessages(need, understood, keywords, items, comparisons)
  const aiText = await askOnce(llm, route, { system: rep.system, user: rep.user })
  onStep('analyze', 'done', `报告已生成（${aiText.length} 字）`)

  return {
    need,
    understood,
    keywords,
    items,
    comparisons,
    aiText,
    markdown: renderReportMarkdown({
      need,
      understood,
      keywords,
      items,
      comparisons,
      aiText,
      at: new Date().toISOString().slice(0, 19).replace('T', ' '),
    }),
  }
}

export { MAX_KEYWORDS }
