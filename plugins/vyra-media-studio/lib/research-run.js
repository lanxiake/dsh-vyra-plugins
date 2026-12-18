/**
 * 自动研究：拆词 → 联网搜索 → AI 筛选 → 读手动链接 → 翻历史 → AI 写思路 → 落库。
 *
 * 研究在后台跑，`start` 只负责把状态改成「研究中」并立刻返回，页面靠轮询看进度。
 * 每一步失败都尽量降级而不是中断：搜不到就靠历史和手动链接，筛选失败就不筛，
 * 只有最后「写思路」失败才把研究标为失败，而且已经搜到的参考照样保存。
 *
 * @module dsh-vyra-media-studio/lib/research-run
 */

import { complete as defaultComplete, plan as defaultPlan } from './research.js'
import { filterByQuery } from './ai-filter.js'
import { historyFor } from './history.js'
import { parseResearch, researchMessages } from './prompts.js'
import { hostOf } from './works.js'
import { cleanText, fail } from './outcome.js'

/** 一次研究最多保留几条搜索结果。 */
export const MAX_REFERENCES = 8

/** 最多带几篇自己写过的作品当参考。 */
const MAX_HISTORY_REFERENCES = 2

/** 一次研究最多读几条手动链接。 */
const MAX_MANUAL_READS = 5

/** 写思路这一步的超时。 */
const SYNTH_TIMEOUT_MS = 120_000

/**
 * 创建研究引擎。
 * @param {object} deps
 * @param {object} deps.store - `openStore` 返回的 store。
 * @param {object} deps.works - 作品服务。
 * @param {object} deps.settings - 设置服务。
 * @param {object | null} deps.reach - 搜索适配器（`search`、`read`），为空表示没有联网搜索能力。
 * @param {object} deps.ctx - 宿主上下文，用来调用模型。
 * @param {{ complete?: Function, plan?: Function, filter?: Function }} [deps.ai] - 测试时注入的模型调用。
 */
export function createResearchRunner({ store, works, settings, reach, ctx, ai = {} }) {
  const complete = ai.complete ?? defaultComplete
  const plan = ai.plan ?? defaultPlan
  const filter = ai.filter ?? filterByQuery
  /** 正在研究的作品 id → 研究结束时兑现的 Promise。 */
  const running = new Map()

  /** 更新研究进度。 */
  const step = (workId, patch) => works.setResearch(workId, patch)

  /**
   * 对每个「搜索词 × 搜索源」并发搜索，按链接去重。
   * @returns {Promise<object[]>}
   */
  async function searchAll(terms, sources, notices) {
    if (typeof reach?.search !== 'function') {
      notices.push('没装 Agent Reach，跳过了联网搜索，只用历史记录和手动链接')
      return []
    }
    const pairs = terms.flatMap((term) => sources.map((source) => [term, source]))
    const answers = await Promise.all(pairs.map(async ([term, source]) => {
      try {
        return { term, source, answer: await reach.search(source, term) }
      } catch (error) {
        return { term, source, answer: { ok: false, blocked: String(error?.message ?? error) } }
      }
    }))
    const seen = new Set()
    const leads = []
    for (const { term, source, answer } of answers) {
      if (!answer?.ok) {
        notices.push(`在 ${source} 搜「${term}」没结果：${answer?.blocked ?? '没有返回原因'}`)
        continue
      }
      for (const lead of answer.leads ?? []) {
        const title = String(lead?.title ?? '').trim()
        if (!title) continue
        const key = String(lead.url || title)
        if (seen.has(key)) continue
        seen.add(key)
        leads.push({ ...lead, title, platform: lead.platform || source })
      }
    }
    return leads
  }

  /**
   * 给还没有摘要的手动链接读正文。
   * @returns {Promise<object[]>}
   */
  async function readManual(references, notices) {
    let budget = MAX_MANUAL_READS
    return Promise.all(references.map(async (reference) => {
      if (reference.excerpt || !reference.url || typeof reach?.read !== 'function' || budget <= 0) return reference
      budget -= 1
      try {
        const answer = await reach.read(reference.url)
        if (!answer?.ok) {
          notices.push(`读不了 ${reference.source || reference.url}：${answer?.blocked ?? '没有返回原因'}`)
          return reference
        }
        return {
          ...reference,
          title: reference.title === reference.url && answer.title ? cleanText(answer.title, 200) : reference.title,
          excerpt: cleanText(answer.body || answer.excerpt, 2000),
        }
      } catch (error) {
        notices.push(`读不了 ${reference.source || reference.url}：${String(error?.message ?? error).slice(0, 80)}`)
        return reference
      }
    }))
  }

  /** 搜索结果转成参考。 */
  function toReference(lead) {
    return {
      id: store.newId(),
      origin: 'search',
      title: cleanText(lead.title, 200),
      url: cleanText(lead.url, 1000),
      source: cleanText(lead.platform || hostOf(lead.url), 40),
      excerpt: cleanText(lead.body || lead.excerpt, 2000),
      takeaway: '',
      highlight: '',
    }
  }

  /** 写过且有复盘总结的相关作品转成参考。 */
  function historyReferences(history) {
    return history.works
      .filter((work) => work.summary)
      .slice(0, MAX_HISTORY_REFERENCES)
      .map((work) => ({
        id: store.newId(),
        origin: 'history',
        title: cleanText(work.title || work.topic, 200),
        url: '',
        source: '我的作品',
        excerpt: cleanText(work.summary, 2000),
        takeaway: '',
        highlight: '',
      }))
  }

  /**
   * 研究的完整流程。
   * @param {string} workId
   */
  async function run(workId) {
    const notices = []
    const work = store.get('works', workId)
    if (!work) return
    const config = settings.get()
    const knownRefIds = new Set((work.references ?? []).map((entry) => entry.id))

    /**
     * 研究期间用户手动加进来的参考要保留，期间被删掉的旧参考不要再写回去。
     * @param {object[]} list - 这次研究得到的参考。
     * @returns {object[]}
     */
    const mergeLatest = (list) => {
      const latest = store.get('works', workId)
      if (!latest) return list
      const currentIds = new Set(latest.references.map((entry) => entry.id))
      const added = latest.references.filter((entry) => !knownRefIds.has(entry.id))
      const kept = list.filter((entry) => !knownRefIds.has(entry.id) || currentIds.has(entry.id))
      return [...added, ...kept]
    }

    await step(workId, { step: '拆搜索词' })
    let terms = [cleanText(work.topic, 40)]
    const planned = await plan(ctx, { question: work.topic, sources: config.research.sources })
    if (planned?.ok && planned.terms?.length) terms = planned.terms.slice(0, config.research.maxTerms)
    else notices.push(`没让 AI 拆词，直接用原话搜：${planned?.reason ?? '没有返回原因'}`)

    await step(workId, { step: '联网搜索', terms })
    const found = await searchAll(terms, config.research.sources, notices)
    let kept = found
    if (found.length > 0) {
      const judged = await filter(ctx, work.topic, found)
      if (judged?.ok) kept = judged.items
      else notices.push(`AI 筛选没跑，结果没过滤：${judged?.reason ?? '没有返回原因'}`)
    }
    const searchRefs = kept.slice(0, MAX_REFERENCES).map(toReference)

    await step(workId, { step: '读手动链接' })
    const current = store.get('works', workId)
    if (!current) return
    const manual = await readManual(current.references.filter((entry) => entry.origin === 'manual'), notices)

    await step(workId, { step: '翻历史记录' })
    const history = historyFor(store, work.topic, { excludeWorkId: workId, excludeInspirationId: work.inspirationId })
    const references = [...manual, ...searchRefs, ...historyReferences(history)]

    await step(workId, { step: 'AI 写思路' })
    const answer = await complete(ctx, {
      ...researchMessages({ topic: work.topic, profile: config.profile, references, history }),
      timeoutMs: SYNTH_TIMEOUT_MS,
    })
    if (!answer?.ok) {
      await works.finishResearch(workId, { references: mergeLatest(references), terms, notices, error: `写思路这一步没成：${answer?.reason ?? '模型没有返回'}` })
      return
    }
    const parsed = parseResearch(answer.text, references.length)
    if (!parsed.ok) {
      await works.finishResearch(workId, { references: mergeLatest(references), terms, notices, error: parsed.reason })
      return
    }
    for (const note of parsed.notes) {
      references[note.index] = { ...references[note.index], takeaway: note.takeaway, highlight: note.highlight }
    }
    await works.finishResearch(workId, { references: mergeLatest(references), plan: parsed.plan, summary: parsed.summary, terms, notices })
  }

  /**
   * 开始研究：先把状态改成「研究中」，再在后台跑完整流程。
   * @param {string} workId
   */
  async function start(workId) {
    if (!store.get('works', workId)) return fail('作品不存在，可能已经删过了')
    if (running.has(workId)) return { ok: true, status: 'running', already: true }
    let release
    running.set(workId, new Promise((resolve) => { release = resolve }))
    try {
      await works.setResearch(workId, {
        status: 'running', step: '准备中', error: '', notices: [], terms: [], startedAt: store.now(), finishedAt: null,
      })
    } catch (error) {
      running.delete(workId)
      release()
      throw error
    }
    run(workId)
      .catch(async (error) => {
        try {
          await works.setResearch(workId, {
            status: 'failed',
            step: '',
            error: `研究中途出错：${String(error?.message ?? error).slice(0, 160)}`,
            finishedAt: store.now(),
          })
        } catch (writeError) {
          ctx?.logger?.warn?.('media-studio: could not record a failed research run', writeError)
        }
      })
      .finally(() => {
        running.delete(workId)
        release()
      })
      .catch(() => {
        // 后台研究不能把未处理的 rejection 留给进程。
      })
    return { ok: true, status: 'running' }
  }

  /**
   * 把上次没跑完（插件重启打断）的研究标为中断。
   * @returns {Promise<number>} 标记了几篇。
   */
  async function recoverInterrupted() {
    let count = 0
    for (const work of store.rows('works')) {
      if (work.research.status !== 'running' || running.has(work.id)) continue
      await works.setResearch(work.id, {
        status: 'interrupted',
        step: '',
        error: '上次研究没跑完就被打断了（插件重启过），点「重新研究」再来一次',
      })
      count += 1
    }
    return count
  }

  return {
    start,
    isRunning: (workId) => running.has(workId),
    wait: (workId) => running.get(workId) ?? Promise.resolve(),
    recoverInterrupted,
  }
}
