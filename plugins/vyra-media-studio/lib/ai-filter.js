/**
 * Let the model decide what a search is actually about.
 *
 * The rules in `lib/bridge/agent-reach.js` only remove things that are *never*
 * content — an unfilled URL template, a company footer. They cannot tell that
 * searching 「微信自动回复」 should not return a note about WeChat stickers. That
 * is a judgement about intent, and it is the one thing a keyword cannot make.
 *
 * So the search makes one extra call: here are the results, here is what the
 * person asked for, say which ones answer it. The verdict is **enforced** —
 * a rejected row is not stored — unlike `research.triage`, which attaches a
 * suggestion and leaves the filtering to the reader. A page that already
 * claimed to filter and did not would be worse than no filter at all.
 *
 * Three rules that keep this honest:
 *
 *  - **Silence is not rejection.** A result the model did not mention is kept,
 *    because a model that read eight of ten rows should not delete the two it
 *    skipped.
 *  - **A failed call changes nothing.** If the host has no model, or it times
 *    out, the search returns what it found and says the filter did not run.
 *    Silently dropping everything because a model call failed would be a
 *    search that mysteriously returns nothing.
 *  - **The reason travels with the row.** "这个跟你要找的没关系" is a fact the
 *    reader can disagree with; "0 条" is not.
 *
 * @module dsh-vyra-media-studio/lib/ai-filter
 */

import { complete, extractJson } from './research.js'

/** How many results one call judges. Same bound as `research.triage`. */
const MAX_JUDGED = 10

/** The model gets this long before the search goes ahead unfiltered. */
const FILTER_TIMEOUT_MS = 25_000

const SYSTEM = [
  '你在帮一个人筛搜索结果。',
  '只输出 JSON，不要解释。格式：',
  '{"keep":[{"i":0,"why":"一句话"}],"drop":[{"i":2,"why":"一句话"}]}',
  'i 是结果编号，从 0 开始。',
  '判断标准只有一条：这条能不能帮到「我想找」那件事。',
  '标题和摘要里只是碰巧出现同一个词、实际在讲别的事，放进 drop。',
  '拿不准就放进 keep，不要因为标题不带原词就丢掉。',
].join('\n')

/** How much of a result the model sees. Enough to judge, short enough to fit ten. */
function describe(item) {
  const source = item.platform || item.channel || ''
  const body = String(item.body ?? item.excerpt ?? '').replace(/\s+/gu, ' ').trim().slice(0, 160)
  return `${source ? `[${source}] ` : ''}${item.title}${body ? `\n   ${body}` : ''}`
}

/**
 * Ask the model which results answer the query.
 *
 * @param {object} ctx - the host context (`ctx.get('llm')`).
 * @param {string} query - what the person typed.
 * @param {object[]} items - results with `title` and optionally `body`/`platform`.
 * @returns {Promise<{ ok: true, items: object[], dropped: object[], why: string }
 *   | { ok: false, reason: string }>}
 */
export async function filterByQuery(ctx, query, items) {
  const asked = String(query ?? '').trim()
  const list = Array.isArray(items) ? items : []
  if (asked === '' || list.length === 0) return { ok: true, items: list, dropped: [], why: '' }

  const judged = list.slice(0, MAX_JUDGED)
  const answer = await complete(ctx, {
    system: SYSTEM,
    user: `我想找：${asked}\n\n搜索结果：\n${judged.map((item, index) => `${index}. ${describe(item)}`).join('\n\n')}`,
    timeoutMs: FILTER_TIMEOUT_MS,
  })
  if (!answer.ok) return { ok: false, reason: answer.reason }

  const parsed = extractJson(answer.text)
  const entries = (value) => (Array.isArray(value) ? value : [])
    .map((entry) => ({ index: Number(entry?.i), why: String(entry?.why ?? '').slice(0, 80) }))
    .filter((entry) => Number.isInteger(entry.index) && entry.index >= 0 && entry.index < judged.length)

  const keep = entries(parsed?.keep)
  const drop = entries(parsed?.drop)
  if (keep.length === 0 && drop.length === 0) {
    return { ok: false, reason: '模型没给出判断' }
  }

  // Silence is not rejection: anything the model did not mention stays.
  const rejected = new Set(drop.map((entry) => entry.index))
  const reasonOf = new Map(drop.map((entry) => [entry.index, entry.why]))
  const kept = []
  const dropped = []
  for (let index = 0; index < list.length; index += 1) {
    const row = judged[index]
    if (!row) {
      // Past what the model saw: keep it, and say the filter did not cover it.
      kept.push(list[index])
      continue
    }
    if (rejected.has(index)) dropped.push({ ...list[index], why: reasonOf.get(index) ?? '' })
    else kept.push(list[index])
  }
  return { ok: true, items: kept, dropped, why: String(parsed?.why ?? '').slice(0, 120) }
}
