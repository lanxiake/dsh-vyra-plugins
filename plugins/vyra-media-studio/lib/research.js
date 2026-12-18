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
