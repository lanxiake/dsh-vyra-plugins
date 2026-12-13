/**
 * What "ask AI to help search" means here.
 *
 * The page already has a search box and eight sources. What it lacks is the part
 * a person does in their head before typing: which words to use on which
 * platform, and — after the results land — which of them are worth keeping.
 * Those are two different jobs, so they are two functions here rather than one
 * vague "AI search" button.
 *
 *  - `plan` turns one sentence into search terms and suggests sources. It does
 *    not search; the caller does, so the network work stays visible and the user
 *    can edit the terms before anything runs.
 *  - `triage` reads the results and says which ones look relevant to the
 *    original question, in one line each. It never deletes anything: filtering
 *    is the user's call, and a model that silently drops rows is a model that
 *    hides its own mistakes.
 *
 * Both degrade honestly. A host without an `llm` service, a model that refuses,
 * or a reply that is not the JSON it promised all end as `ok: false` with the
 * reason — the page then falls back to a plain search rather than pretending an
 * "AI-assisted" run happened.
 *
 * Those two are the *asked* half of research. The *mined* half — the cross-tabs
 * the 研究 page puts at the top, "which hook actually earned the click" — lives
 * in `patterns.js` and is re-exported at the bottom of this file, so that
 * `pipeline.js` reaches 研究 through one module instead of two.
 *
 * @module dsh-vyra-media-studio/lib/research
 */

/** One planning call should not outlive a person's patience. */
const PLAN_TIMEOUT_MS = 45_000

/** Triage reads more text, so it gets more room. */
const TRIAGE_TIMEOUT_MS = 60_000

/** The sources the page can search, for the model to choose from. */
export const SEARCHABLE = ['bilibili', 'youtube', 'github', 'v2ex', 'web', 'xiaohongshu', 'twitter', 'reddit']

/**
 * Read the model route the agent itself is using.
 *
 * Following `agentDefaultModel` rather than hard-coding a provider means the
 * plugin uses whatever the user configured — including a switch they make
 * later — and never asks them to configure the same choice twice.
 *
 * @param {object} ctx
 * @returns {{ provider: string, model: string } | undefined}
 */
function routeOf(ctx) {
  const read = (name) => {
    try {
      return typeof ctx?.get === 'function' ? ctx.get(name) : undefined
    } catch {
      return undefined
    }
  }
  const selection = read('agentDefaultModel')?.currentSelection?.()
  const provider = String(selection?.provider ?? '').trim()
  const model = String(selection?.model ?? '').trim()
  return provider !== '' && model !== '' ? { provider, model } : undefined
}

/**
 * Run one prompt and collect the text.
 *
 * @param {object} ctx
 * @param {{ system: string, user: string, timeoutMs: number }} request
 * @returns {Promise<{ ok: true, text: string } | { ok: false, reason: string }>}
 */
export async function complete(ctx, { system, user, timeoutMs }) {
  let llm
  try {
    llm = typeof ctx?.get === 'function' ? ctx.get('llm') : undefined
  } catch {
    llm = undefined
  }
  if (!llm || typeof llm.stream !== 'function') {
    return { ok: false, reason: '这个宿主没有提供模型服务，先用普通搜索' }
  }
  const route = routeOf(ctx)
  if (!route) return { ok: false, reason: '还没选默认模型，先用普通搜索' }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let text = ''
  try {
    for await (const chunk of llm.stream({
      provider: route.provider,
      model: route.model,
      system,
      messages: [{ role: 'user', content: [{ type: 'text', text: user }] }],
      signal: controller.signal,
    })) {
      if (chunk?.type === 'text-delta') text += String(chunk.text ?? '')
      else if (chunk?.type === 'finish' && chunk.reason && chunk.reason.kind !== 'stop') {
        return { ok: false, reason: `模型没答完（${chunk.reason.kind}）` }
      }
    }
  } catch (error) {
    const message = String(error?.message ?? error)
    return { ok: false, reason: controller.signal.aborted ? '模型响应超时' : `模型报错：${message.slice(0, 80)}` }
  } finally {
    clearTimeout(timer)
  }
  return text.trim() === ''
    ? { ok: false, reason: '模型没有返回内容' }
    : { ok: true, text }
}

/** Pull the first JSON object or array out of a reply that may wrap it in prose. */
export function extractJson(text) {
  const raw = String(text ?? '').trim()
  if (raw === '') return undefined
  // Models like to wrap JSON in a fenced block; strip the fence but keep the body.
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/u)
  const body = fenced ? fenced[1].trim() : raw
  try {
    return JSON.parse(body)
  } catch {
    // Fall back to the outermost object/array in the text.
  }
  const start = body.search(/[[{]/u)
  if (start === -1) return undefined
  const end = Math.max(body.lastIndexOf('}'), body.lastIndexOf(']'))
  if (end <= start) return undefined
  try {
    return JSON.parse(body.slice(start, end + 1))
  } catch {
    return undefined
  }
}

/** Keep only what a source list may contain, and say why when it is empty. */
function cleanSources(value) {
  const wanted = Array.isArray(value) ? value.map((entry) => String(entry).trim().toLowerCase()) : []
  const kept = [...new Set(wanted.filter((name) => SEARCHABLE.includes(name)))]
  return kept.length > 0 ? kept : ['bilibili', 'web']
}

/** Keep only non-empty strings, trimmed, capped. */
function cleanTerms(value, limit = 4) {
  const list = Array.isArray(value) ? value : []
  const seen = new Set()
  const kept = []
  for (const entry of list) {
    const term = String(entry ?? '').trim()
    if (term === '' || seen.has(term)) continue
    seen.add(term)
    kept.push(term.slice(0, 40))
    if (kept.length >= limit) break
  }
  return kept
}

const PLAN_SYSTEM = [
  '你在帮一个做自媒体的人把一句话变成能用的搜索词。',
  '只输出 JSON，不要解释。格式：',
  '{"terms":["搜索词1","搜索词2"],"sources":["bilibili","web"],"why":"一句话说明为什么这样搜"}',
  `sources 只能从这个列表里选：${SEARCHABLE.join(', ')}。`,
  'terms 给 2 到 4 个，要短（不超过 12 个字），彼此不要只是同义替换：一个宽一点，一个具体一点。',
  '不要编造平台没有的东西。',
].join('\n')

/**
 * Turn one sentence into search terms and sources.
 *
 * @param {object} ctx
 * @param {{ question: string, sources?: string[] }} request
 * @returns {Promise<object>}
 */
export async function plan(ctx, { question, sources } = {}) {
  const asked = String(question ?? '').trim()
  if (asked === '') return { ok: false, reason: '先写一句你想找什么' }

  const allowed = Array.isArray(sources) && sources.length > 0 ? sources : SEARCHABLE
  const answer = await complete(ctx, {
    system: PLAN_SYSTEM,
    user: `我想找：${asked}\n我打算在这些平台搜：${allowed.join(', ')}`,
    timeoutMs: PLAN_TIMEOUT_MS,
  })
  if (!answer.ok) return answer

  const parsed = extractJson(answer.text)
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, reason: '模型没按格式回答，先用普通搜索', raw: answer.text.slice(0, 200) }
  }
  const terms = cleanTerms(parsed.terms)
  // A plan with no terms is worse than no plan: the caller would run an empty
  // search and blame the platforms.
  if (terms.length === 0) {
    return { ok: false, reason: '模型没给出可用的搜索词', raw: answer.text.slice(0, 200) }
  }
  return {
    ok: true,
    terms,
    sources: cleanSources(parsed.sources).filter((name) => allowed.includes(name) || allowed === SEARCHABLE),
    why: String(parsed.why ?? '').slice(0, 120),
  }
}

const TRIAGE_SYSTEM = [
  '你在帮一个人从一堆搜索结果里挑出值得看的。',
  '只输出 JSON，不要解释。格式：',
  '{"keep":[{"i":0,"why":"一句话"}],"drop":[{"i":2,"why":"一句话"}]}',
  'i 是结果编号。判断标准只有一条：这条东西能不能帮到「我想找」那件事。',
  '标题看不出相关就放进 drop，并说明为什么；不要因为标题里有相同字就放进 keep。',
].join('\n')

/**
 * Say which results look worth reading.
 *
 * @param {object} ctx
 * @param {{ question: string, items: Array<{ index: number, title: string, platform?: string, stats?: object }> }} request
 * @returns {Promise<object>}
 */
export async function triage(ctx, { question, items } = {}) {
  const asked = String(question ?? '').trim()
  const list = Array.isArray(items) ? items : []
  if (list.length === 0) return { ok: true, keep: [], drop: [], reason: '没有结果可判断' }

  // Ten titles is enough to judge a batch and short enough that the reply stays
  // in the budget; a longer list would be a survey, not a triage.
  const rows = list.slice(0, 10).map((item, index) => {
    const stats = item.stats ? Object.entries(item.stats).map(([k, v]) => `${k}${v}`).join(' ') : ''
    return `${index}. [${item.platform ?? '未知'}] ${item.title}${stats ? ` (${stats})` : ''}`
  })

  const answer = await complete(ctx, {
    system: TRIAGE_SYSTEM,
    user: `我想找：${asked}\n\n搜索结果：\n${rows.join('\n')}`,
    timeoutMs: TRIAGE_TIMEOUT_MS,
  })
  if (!answer.ok) return answer

  const parsed = extractJson(answer.text)
  const pick = (value) => (Array.isArray(value) ? value : [])
    .map((entry) => ({
      index: Number(entry?.i),
      why: String(entry?.why ?? '').slice(0, 80),
    }))
    .filter((entry) => Number.isInteger(entry.index) && entry.index >= 0 && entry.index < list.length)

  const keep = pick(parsed?.keep)
  const drop = pick(parsed?.drop)
  if (keep.length === 0 && drop.length === 0) {
    return { ok: false, reason: '模型没给出判断', raw: answer.text.slice(0, 200) }
  }
  // A result the model did not mention is kept: silence is not a rejection, and
  // dropping unmentioned rows would quietly hide results it did not read.
  const mentioned = new Set([...keep, ...drop].map((entry) => entry.index))
  for (let index = 0; index < Math.min(list.length, 10); index += 1) {
    if (!mentioned.has(index)) keep.push({ index, why: '模型没提到，先留着' })
  }
  keep.sort((a, b) => a.index - b.index)
  return { ok: true, keep, drop, why: String(parsed?.why ?? '').slice(0, 120) }
}

/**
 * 把 hook 的 `attention` 枚举换成可以直接当话题标签用的中文词。
 *
 * 取值来自 domain.js 的 `hookAttention = oneOf(['situation','gap','verdict'])`。
 * 注意：本模块只负责「研究页的问答」这条路，挖规律的那一半在 `patterns.js`，
 * 两者的 label 表各自独立——下面是给 packaging 拼标签用的短词。
 */
const ATTENTION_LABELS = {
  situation: '情境共鸣',
  gap: '认知缺口',
  verdict: '结论先行',
}

/** 未知/空值返回空串，调用方会用 `if (word)` 过滤掉。 */
export function labelOf(attention) {
  const key = String(attention ?? '').trim()
  return ATTENTION_LABELS[key] ?? ''
}

/**
 * 重新导出挖掘层的两个入口。
 *
 * `pipeline.js` 从本模块 `import { minePatterns, topFinding }`，而实现一直在
 * `patterns.js` 里。少这一行 import，整个插件加载时就是一个没有命中的具名导入，
 * 采集/研究整条链路都起不来。这里保留 research.js 作为「研究」这一步唯一的
 * import 入口，内部实现留在 patterns.js，循环依赖不会绕回来。
 */
export { MIN_SAMPLE, minePatterns, ratiosOf, topFinding } from './patterns.js'

/**
 * 这些名字的**真实所有者**已经是 `patterns.js`：`pipeline.js`、`packaging.js`
 * 和 `test/pipeline.test.mjs` 现在都从 `./patterns.js` 直接 import。
 *
 * 上面那行只是为了不让「从 research.js 拿研究能力」的旧调用方突然拿到 undefined，
 * 它不是新的归属地——别再往这里加东西，要加就加到 patterns.js。
 */
