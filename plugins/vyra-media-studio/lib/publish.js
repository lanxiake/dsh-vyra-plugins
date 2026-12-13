/**
 * Slice 6: publishing.
 *
 * Three gates stand between a finished draft and a published one, and each of
 * them exists because the cost of skipping it is paid later:
 *
 * - a **pre-publish check** catches wording that a platform penalises, before
 *   the piece is live rather than after it is taken down;
 * - a **schedule** turns "I should post more" into a date, and shows the week
 *   honestly when the days are empty;
 * - **two readings** (first hour, 24 hours) are recorded without judgement, so
 *   what the piece actually did survives the mood of the evening it was posted.
 *
 * @module dsh-vyra-media-studio/lib/publish
 */

import { now } from './domain.js'

/**
 * Words that trip a platform's review, grouped by why.
 *
 * This is the built-in short list: enough to catch the mistakes this product's
 * own advice produces (guarantees, absolutes, miracle claims). It is not a
 * compliance database — a caller with a real dictionary passes `extra` and gets
 * the same shape back.
 */
export const SENSITIVE_WORDS = {
  absolute: ['最好', '最优', '第一', '唯一', '顶级', '极致', '史上', '全网最'],
  guarantee: ['保证', '必定', '一定能', '100%', '百分百', '绝不', '零风险', '稳赚', '包治'],
  miracle: ['根治', '治愈', '特效', '秒杀', '速成', '三天学会', '小白变大神', '一键暴富'],
  misleading: ['限时免费', '最后一天', '仅此一次', '不转不是', '震惊'],
}

/** Flattened list, so a check is one pass over one array. */
export const ALL_SENSITIVE = Object.entries(SENSITIVE_WORDS)
  .flatMap(([category, words]) => words.map((word) => ({ word, category })))

/** The six steps a publish record carries. */
export const STEPS = [
  { id: 'title', label: '标题' },
  { id: 'cover', label: '封面' },
  { id: 'body', label: '正文' },
  { id: 'tags', label: '标签与话题' },
  { id: 'timing', label: '首发时段' },
  { id: 'after', label: '发布后' },
]

/**
 * Check text against the word list.
 *
 * @param {string} text - the title and body together.
 * @param {{ extra?: string[] }} [options] - an additional dictionary.
 * @returns {Array<{ word: string, category: string }>} every hit, in list order.
 */
export function checkSensitive(text, { extra = [] } = {}) {
  const value = String(text ?? '')
  const dictionary = [...ALL_SENSITIVE, ...extra.map((word) => ({ word, category: 'custom' }))]
  // A hit is reported once even when the same word appears twice.
  const seen = new Set()
  const hits = []
  for (const entry of dictionary) {
    if (!value.includes(entry.word) || seen.has(entry.word)) continue
    seen.add(entry.word)
    hits.push({ word: entry.word, category: entry.category })
  }
  return hits
}

/**
 * Whether the three tag tiers are each represented exactly once.
 *
 * A post labelled only by topic reaches people browsing that topic; the tier
 * that names the problem is what reaches someone who *has* the problem.
 *
 * @param {{ topic?: string, problem?: string, audience?: string } | null} tags
 */
export function validateTags(tags) {
  const errors = {}
  if (!tags) return { ok: false, errors: { tags: '还没有填标签' } }
  if (!String(tags.topic ?? '').trim()) errors.topic = '缺主题标签'
  if (!String(tags.problem ?? '').trim()) errors.problem = '缺问题标签（用户会搜的那个词）'
  if (!String(tags.audience ?? '').trim()) errors.audience = '缺人群标签'
  return { ok: Object.keys(errors).length === 0, errors }
}

/**
 * The funnel ratios for one round of metrics.
 * @param {{ exposure: number, clicks: number, completions: number, interactions: number }} metrics
 * @returns {{ ctr: number, completion: number, engagement: number }}
 */
export function funnelOf(metrics) {
  const exposure = Number(metrics?.exposure ?? 0)
  const clicks = Number(metrics?.clicks ?? 0)
  const completions = Number(metrics?.completions ?? 0)
  const interactions = Number(metrics?.interactions ?? 0)
  return {
    // A zero denominator yields zero rather than NaN, so a half-filled record
    // still renders as a number the reader can compare.
    ctr: exposure > 0 ? clicks / exposure : 0,
    completion: clicks > 0 ? completions / clicks : 0,
    engagement: completions > 0 ? interactions / completions : 0,
  }
}

/**
 * Build the publishing operations over one store.
 * @param {object} store
 */
export function createPublishService(store) {
  const fail = (errors, extra) => ({ ok: false, errors: Array.isArray(errors) ? errors : [errors], ...extra })

  /** Attach the funnel a page renders. */
  function withDerived(publish) {
    return {
      ...publish,
      funnel: publish.day24 ? funnelOf(publish.day24) : (publish.firstHour ? funnelOf(publish.firstHour) : null),
    }
  }

  /** Every publish record of one account, newest schedule first. */
  function list(accountId) {
    const rows = store.rows('publishes')
      .filter((row) => row.accountId === accountId)
      .map(withDerived)
    rows.sort((a, b) => String(b.scheduledAt || b.publishedAt || '').localeCompare(String(a.scheduledAt || a.publishedAt || '')))
    return { ok: true, items: rows }
  }

  /**
   * Run the pre-publish check without writing anything.
   * @param {string} accountId
   * @param {string} draftId
   */
  function check(accountId, draftId) {
    const draft = store.get('drafts', draftId)
    if (!draft || draft.accountId !== accountId) return fail('工单不存在')
    const hits = checkSensitive(`${draft.title}\n${draft.body ?? ''}`)
    return {
      ok: hits.length === 0,
      hits,
      blocked: hits.length > 0,
      errors: hits.length > 0
        ? [`发布前检查没通过：出现「${hits.map((hit) => hit.word).join('、')}」，改掉再发`]
        : [],
    }
  }

  /**
   * Put a draft on a date.
   *
   * Scheduling is separate from publishing: a date is a promise to yourself,
   * and moving it must not look like the piece went out.
   */
  async function schedule(accountId, draftId, day) {
    const draft = store.get('drafts', draftId)
    if (!draft || draft.accountId !== accountId) return fail('工单不存在')
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(String(day ?? ''))) return fail('日期要写成 YYYY-MM-DD')

    const existing = store.rows('publishes')
    // Only an unpublished row may be reused. Matching on `draftId` alone meant a
    // second platform's package silently took over the first platform's
    // published record: same id, new url, old numbers gone.
    .find((row) => row.draftId === draftId && !row.publishedAt)
    if (existing) {
      const next = { ...existing, scheduledAt: day }
      await store.put('publishes', next)
      return { ok: true, item: withDerived(next), existing: true }
    }

    const record = {
      id: store.newId(),
      accountId,
      draftId,
      url: '',
      abId: null,
      scheduledAt: day,
      steps: [],
      tags: null,
      firstHour: null,
      day24: null,
      variable: null,
      comments: [],
      publishedAt: null,
    }
    await store.put('publishes', record)
    if (draft.status !== 'published') {
      // Scheduling means the piece is ready; walk it to 待发 through the same
      // one-step rule everything else obeys.
      let current = draft
      while (current.status !== 'ready' && current.status !== 'published') {
        const order = ['idea', 'outline', 'draft', 'ready', 'published']
        const next = order[order.indexOf(current.status) + 1]
        current = { ...current, status: next, updatedAt: now() }
      }
      await store.put('drafts', current)
    }
    return { ok: true, item: withDerived(record), existing: false }
  }

  /**
   * Record the six steps and the tags.
   * @param {string} accountId
   * @param {string} publishId
   * @param {{ steps?: object[], tags?: object }} patch
   */
  async function setPlan(accountId, publishId, patch) {
    const existing = store.get('publishes', publishId)
    if (!existing || existing.accountId !== accountId) return fail('发布记录不存在')
    const next = { ...existing }
    if (patch?.tags !== undefined) {
      const check = validateTags(patch.tags)
      if (!check.ok) return fail(Object.values(check.errors), { fields: check.errors })
      next.tags = patch.tags
    }
    if (patch?.steps !== undefined) {
      const allowed = new Set(STEPS.map((step) => step.id))
      next.steps = (Array.isArray(patch.steps) ? patch.steps : [])
        .filter((step) => allowed.has(step?.step))
        .map((step) => ({ step: step.step, did: String(step.did ?? ''), effect: step.effect ?? 'pool' }))
    }
    await store.put('publishes', next)
    return { ok: true, item: withDerived(next) }
  }

  /**
   * Register that the piece went out.
   *
   * The pre-publish check runs here rather than only in the page, so an agent
   * cannot publish around it.
   */
  async function publish(accountId, publishId, { url } = {}) {
    const existing = store.get('publishes', publishId)
    if (!existing || existing.accountId !== accountId) return fail('发布记录不存在')
    const draft = store.get('drafts', existing.draftId)
    if (!draft) return fail('这条发布记录对应的工单不见了')

    const gate = check(accountId, draft.id)
    if (!gate.ok) return { ...gate, ok: false }

    const tags = validateTags(existing.tags)
    if (!tags.ok) return fail(Object.values(tags.errors), { fields: tags.errors })

    const stamp = now()
    const next = { ...existing, url: String(url ?? existing.url ?? ''), publishedAt: stamp }
    await store.put('publishes', next)
    await store.put('drafts', { ...draft, status: 'published', updatedAt: stamp })
    const idea = store.get('ideas', draft.ideaId)
    if (idea) await store.put('ideas', { ...idea, status: 'published' })
    return { ok: true, item: withDerived(next) }
  }

  /**
   * Record one round of metrics.
   * @param {string} accountId
   * @param {string} publishId
   * @param {{ round: 'firstHour'|'day24', metrics: object }} input
   */
  async function setMetrics(accountId, publishId, { round, metrics } = {}) {
    const existing = store.get('publishes', publishId)
    if (!existing || existing.accountId !== accountId) return fail('发布记录不存在')
    if (round !== 'firstHour' && round !== 'day24') return fail('round 只能是 firstHour 或 day24')
    if (!metrics) return fail('没有数据')

    const clean = {}
    for (const key of ['exposure', 'clicks', 'completions', 'interactions']) {
      const value = Number(metrics[key])
      if (!Number.isFinite(value) || value < 0) return fail(`${key} 要是一个非负数`)
      clean[key] = Math.trunc(value)
    }
    // Completions cannot exceed clicks, and clicks cannot exceed exposure: a
    // record that breaks this would make the funnel lie about where it broke.
    if (clean.clicks > clean.exposure) return fail('点击数不能大于曝光数')
    if (clean.completions > clean.clicks) return fail('完读数不能大于点击数')
    if (clean.interactions > clean.completions) return fail('互动数不能大于完读数')

    const next = { ...existing, [round]: clean }
    await store.put('publishes', next)
    return { ok: true, item: withDerived(next) }
  }

  /** Add or remove one comment recorded against a post. */
  async function addComment(accountId, publishId, { text, kind } = {}) {
    const existing = store.get('publishes', publishId)
    if (!existing || existing.accountId !== accountId) return fail('发布记录不存在')
    const value = String(text ?? '').trim()
    if (!value) return fail('评论不能为空')
    const next = { ...existing, comments: [...existing.comments, { text: value, kind: String(kind ?? '追问细节') }] }
    await store.put('publishes', next)
    return { ok: true, item: withDerived(next), index: next.comments.length - 1 }
  }

  /** Delete a publish record and its attribution. */
  async function remove(accountId, publishId) {
    const existing = store.get('publishes', publishId)
    if (!existing || existing.accountId !== accountId) return fail('发布记录不存在')
    const attribution = store.rows('attributions').find((row) => row.publishId === publishId)
    if (attribution) await store.remove('attributions', attribution.id)
    await store.remove('publishes', publishId)
    return { ok: true, attributionRemoved: Boolean(attribution) }
  }

  /**
   * A stretch of days a page renders: every publish whose schedule falls inside.
   *
   * The span is a parameter rather than a constant because a week is enough to
   * plan the next few posts but not enough to see a month's cadence, and that
   * cadence is the thing this product exists to protect. Capped at 92 days so a
   * caller cannot ask for a decade and get an unbounded payload.
   */
  function week(accountId, startDay, days = 7) {
    const start = new Date(`${startDay}T00:00:00`)
    if (Number.isNaN(start.getTime())) return fail('startDay 要写成 YYYY-MM-DD')
    const span = Number(days)
    if (!Number.isInteger(span) || span < 1 || span > 92) return fail('天数要在 1 到 92 之间')
    const keys = []
    for (let offset = 0; offset < span; offset += 1) {
      const day = new Date(start)
      day.setDate(start.getDate() + offset)
      keys.push(`${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`)
    }
    const rows = store.rows('publishes').filter((row) => row.accountId === accountId)
    const byDay = {}
    for (const key of keys) byDay[key] = []
    // A publish outside the window is not dropped silently: it is counted, so
    // the page can say "还有 3 条在这段之外" instead of looking empty.
    const outside = []
    for (const row of rows) {
      if (byDay[row.scheduledAt]) byDay[row.scheduledAt].push(withDerived(row))
      else outside.push(withDerived(row))
    }
    const ready = store.rows('drafts')
      .filter((row) => row.accountId === accountId && row.status === 'ready')
      .filter((row) => !rows.some((publish) => publish.draftId === row.id))
    return { ok: true, days: keys, byDay, ready, outside }
  }

  return { list, check, schedule, setPlan, publish, setMetrics, addComment, remove, week }
}