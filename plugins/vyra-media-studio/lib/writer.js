/**
 * 作品上的三个 AI 动作：生成初稿、一句话改写、AI 复盘。
 *
 * 前两个写正文之前都经过 `works.replaceBody`，旧正文自动进入备份，随时能撤销。
 *
 * @module dsh-vyra-media-studio/lib/writer
 */

import { complete as defaultComplete } from './research.js'
import {
  cleanBody, draftMessages, parseReview, reviewMessages, reviseMessages, titleOf,
} from './prompts.js'
import { cleanText, fail } from './outcome.js'

/** 写正文给的时间更长：一篇文章比一段 JSON 长得多。 */
const DRAFT_TIMEOUT_MS = 150_000

/** 复盘只要一小段 JSON。 */
const REVIEW_TIMEOUT_MS = 60_000

/**
 * 创建写作服务。
 * @param {object} deps
 * @param {object} deps.works - 作品服务。
 * @param {object} deps.settings - 设置服务。
 * @param {object} deps.lessons - 经验服务。
 * @param {object} deps.ctx - 宿主上下文，用来调用模型。
 * @param {{ complete?: Function }} [deps.ai] - 测试时注入的模型调用。
 */
export function createWriter({ works, settings, lessons, ctx, ai = {} }) {
  const complete = ai.complete ?? defaultComplete

  /**
   * 生成初稿；作品还没有标题时，用正文里的一级标题补上。
   * @param {string} id
   */
  async function draft(id) {
    const work = works.get(id)
    if (!work) return fail('作品不存在，可能已经删过了')
    const answer = await complete(ctx, {
      ...draftMessages({ work, profile: settings.get().profile, lessons: lessons.recent() }),
      timeoutMs: DRAFT_TIMEOUT_MS,
    })
    if (!answer?.ok) return fail(`初稿没写出来：${answer?.reason ?? '模型没有返回'}`)
    const body = cleanBody(answer.text)
    if (!body) return fail('模型返回的正文是空的，再试一次')
    return works.replaceBody(id, body, { title: work.title ? '' : titleOf(body) })
  }

  /**
   * 按一句话指令改写正文。
   * @param {string} id
   * @param {string} instruction - 比如「开头更直接」。
   */
  async function revise(id, instruction) {
    const work = works.get(id)
    if (!work) return fail('作品不存在，可能已经删过了')
    const wanted = cleanText(instruction, 500)
    if (!wanted) return fail('写一句想怎么改，比如「开头更直接」')
    if (!work.body.trim()) return fail('正文还是空的，先生成初稿或者自己写几句')
    const answer = await complete(ctx, {
      ...reviseMessages({ work, instruction: wanted, profile: settings.get().profile }),
      timeoutMs: DRAFT_TIMEOUT_MS,
    })
    if (!answer?.ok) return fail(`没改成：${answer?.reason ?? '模型没有返回'}`)
    const body = cleanBody(answer.text)
    if (!body) return fail('模型返回的正文是空的，再试一次')
    return works.replaceBody(id, body)
  }

  /**
   * AI 复盘：写入总结，并返回可以采纳的经验建议（不会自动写进经验库）。
   * @param {string} id
   */
  async function review(id) {
    const work = works.get(id)
    if (!work) return fail('作品不存在，可能已经删过了')
    if (!work.review) return fail('先在「复盘」里保存发布信息，再让 AI 复盘')
    const answer = await complete(ctx, {
      ...reviewMessages({ work, profile: settings.get().profile, lessons: lessons.recent() }),
      timeoutMs: REVIEW_TIMEOUT_MS,
    })
    if (!answer?.ok) return fail(`复盘没做成：${answer?.reason ?? '模型没有返回'}`)
    const parsed = parseReview(answer.text)
    if (!parsed.ok) return fail(parsed.reason)
    const saved = await works.saveReview(id, { summary: parsed.summary })
    if (!saved.ok) return saved
    return { ok: true, item: saved.item, suggestions: { keep: parsed.keep, avoid: parsed.avoid } }
  }

  return { draft, revise, review }
}
