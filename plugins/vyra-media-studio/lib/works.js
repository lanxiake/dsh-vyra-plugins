/**
 * 作品：一篇内容从研究到复盘的全部东西都在这一条记录里。
 *
 * 阶段可以自由切换，不做逐级限制；AI 覆盖正文之前，旧正文会存进 `bodyBackup`，
 * 所以每一次 AI 修改都能撤销。
 *
 * @module dsh-vyra-media-studio/lib/works
 */

import { emptyPlan, emptyResearch } from './domain.js'
import { cleanList, cleanText, fail } from './outcome.js'

/** 作品的四个阶段。 */
export const WORK_STAGES = ['idea', 'researched', 'drafting', 'published']

/** 复盘数据项的中文名。 */
export const METRIC_LABELS = { views: '阅读/播放', likes: '点赞', saves: '收藏', comments: '评论', shares: '转发' }

/** 写作思路的四个字段。 */
const PLAN_KEYS = ['angles', 'outline', 'titles', 'hooks']

/**
 * 从链接里取出域名。
 * @param {string} url
 * @returns {string} 去掉 `www.` 的域名；不是合法链接时返回空串。
 */
export function hostOf(url) {
  try {
    return new URL(String(url)).hostname.replace(/^www\./u, '')
  } catch {
    return ''
  }
}

/**
 * 规整复盘数据：空值丢掉，其余必须是非负数，四舍五入成整数。
 * @param {Record<string, unknown> | undefined} input
 * @returns {{ ok: true, metrics: Record<string, number> } | { ok: false, field: string }}
 */
export function normalizeMetrics(input) {
  const metrics = {}
  for (const key of Object.keys(METRIC_LABELS)) {
    const raw = input?.[key]
    if (raw === undefined || raw === null || String(raw).trim() === '') continue
    if (typeof raw !== 'number' && typeof raw !== 'string') return { ok: false, field: key }
    const value = Number(raw)
    if (!Number.isFinite(value) || value < 0) return { ok: false, field: key }
    metrics[key] = Math.round(value)
  }
  return { ok: true, metrics }
}

/**
 * 合并写作思路：只替换补丁里给出的字段。
 * @param {object} base - 原来的思路。
 * @param {object} [patch] - 要替换的字段，值是字符串数组。
 * @returns {{ angles: string[], outline: string[], titles: string[], hooks: string[] }}
 */
export function mergePlan(base, patch) {
  const out = { ...emptyPlan(), ...(base ?? {}) }
  for (const key of PLAN_KEYS) {
    if (patch && Object.hasOwn(patch, key)) out[key] = cleanList(patch[key], { limit: 12, max: 300 })
  }
  return out
}

/** 正文非空且还在前两个阶段时，自动进入「写作中」。 */
function advanceForBody(work) {
  if (work.body.trim() && (work.stage === 'idea' || work.stage === 'researched')) return { ...work, stage: 'drafting' }
  return work
}

/**
 * 创建作品服务。
 * @param {object} store - `openStore` 返回的 store。
 * @param {{ inspirations: object }} deps - 灵感服务，用来维护双向关联。
 */
export function createWorkService(store, { inspirations }) {
  /** 正在把灵感转成作品的调用；同一条灵感的并发请求共用一次创建。 */
  const converting = new Map()

  /** 读取一篇作品。 */
  const get = (id) => store.get('works', id)

  /** 写入并刷新 `updatedAt`。 */
  async function save(record) {
    const next = { ...record, updatedAt: store.now() }
    await store.put('works', next)
    return next
  }

  /**
   * 按阶段和关键词列出作品，最近更新的在前。
   * @param {{ stage?: string, q?: string }} [filter]
   */
  function list({ stage, q } = {}) {
    const needle = String(q ?? '').trim().toLowerCase()
    return store.rows('works')
      .filter((work) => (!stage || work.stage === stage)
        && (!needle || `${work.topic} ${work.title}`.toLowerCase().includes(needle)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  /**
   * 新建作品。
   * @param {{ topic: string, title?: string, inspirationId?: string | null, legacyRef?: string }} input
   */
  async function create({ topic, title, inspirationId = null, legacyRef } = {}) {
    const value = cleanText(topic, 2000)
    if (!value) return fail('先写一句想写什么')
    const at = store.now()
    const record = {
      id: store.newId(),
      inspirationId: inspirationId || null,
      topic: value,
      title: cleanText(title, 120),
      stage: 'idea',
      research: emptyResearch(),
      references: [],
      plan: emptyPlan(),
      body: '',
      bodyBackup: '',
      deskTag: null,
      review: null,
      createdAt: at,
      updatedAt: at,
    }
    if (legacyRef) record.legacyRef = legacyRef
    await store.put('works', record)
    if (record.inspirationId && inspirations.get(record.inspirationId)) {
      await inspirations.linkWork(record.inspirationId, record.id)
    }
    return { ok: true, item: record }
  }

  /**
   * 把灵感转成作品；已经转过的直接返回原作品。
   * @param {string} inspirationId
   */
  async function fromInspiration(inspirationId) {
    const pending = converting.get(inspirationId)
    if (pending) return pending
    const task = (async () => {
      const source = inspirations.get(inspirationId)
      if (!source) return fail('这条灵感不存在，可能已经删过了')
      const existing = source.workId ? get(source.workId) : undefined
      if (existing) return { ok: true, item: existing, existed: true }
      const created = await create({ topic: source.text, inspirationId })
      if (!created.ok || !source.link) return created
      const withLink = await addReference(created.item.id, { url: source.link })
      return withLink.ok ? { ok: true, item: withLink.item } : created
    })()
    converting.set(inspirationId, task)
    try {
      return await task
    } finally {
      if (converting.get(inspirationId) === task) converting.delete(inspirationId)
    }
  }

  /**
   * 修改主题、标题、正文、思路或阶段。
   * @param {string} id
   * @param {{ topic?: string, title?: string, body?: string, plan?: object, stage?: string }} patch
   */
  async function update(id, patch = {}) {
    const existing = get(id)
    if (!existing) return fail('作品不存在，可能已经删过了')
    let next = { ...existing }
    if (patch.topic !== undefined) {
      const value = cleanText(patch.topic, 2000)
      if (!value) return fail('研究主题不能为空')
      next.topic = value
    }
    if (patch.title !== undefined) next.title = cleanText(patch.title, 120)
    if (patch.body !== undefined) next.body = String(patch.body ?? '')
    if (patch.plan !== undefined) next.plan = mergePlan(existing.plan, patch.plan)
    if (patch.stage !== undefined) {
      if (!WORK_STAGES.includes(patch.stage)) return fail('阶段只能是 待研究、已研究、写作中、已发布 之一')
      next.stage = patch.stage
    } else {
      next = advanceForBody(next)
    }
    return { ok: true, item: await save(next) }
  }

  /**
   * 用新正文替换旧正文，旧正文进入备份。
   * @param {string} id
   * @param {string} body
   * @param {{ title?: string }} [options] - 给了标题就一起替换。
   */
  async function replaceBody(id, body, { title = '' } = {}) {
    const existing = get(id)
    if (!existing) return fail('作品不存在，可能已经删过了')
    const next = advanceForBody({
      ...existing,
      bodyBackup: existing.body,
      body: String(body ?? ''),
      title: title ? cleanText(title, 120) : existing.title,
    })
    return { ok: true, item: await save(next) }
  }

  /**
   * 在当前正文和备份之间切换。
   * @param {string} id
   */
  async function undoBody(id) {
    const existing = get(id)
    if (!existing) return fail('作品不存在，可能已经删过了')
    if (!existing.bodyBackup) return fail('还没有可以回去的版本，AI 改过一次之后才能撤销')
    return { ok: true, item: await save({ ...existing, body: existing.bodyBackup, bodyBackup: existing.body }) }
  }

  /**
   * 手动加一条参考。
   * @param {string} id
   * @param {{ url?: string, title?: string, note?: string }} input
   */
  async function addReference(id, { url, title, note } = {}) {
    const existing = get(id)
    if (!existing) return fail('作品不存在，可能已经删过了')
    const link = cleanText(url, 1000)
    const name = cleanText(title, 200) || link
    if (!name) return fail('参考至少要有链接或标题')
    if (link && existing.references.some((entry) => entry.url === link)) return fail('这条链接已经在参考库里了')
    const reference = {
      id: store.newId(),
      origin: 'manual',
      title: name,
      url: link,
      source: hostOf(link),
      excerpt: cleanText(note, 2000),
      takeaway: '',
      highlight: '',
    }
    const item = await save({ ...existing, references: [reference, ...existing.references] })
    return { ok: true, item, reference }
  }

  /**
   * 从参考库移除一条。
   * @param {string} id
   * @param {string} refId
   */
  async function removeReference(id, refId) {
    const existing = get(id)
    if (!existing) return fail('作品不存在，可能已经删过了')
    if (!existing.references.some((entry) => entry.id === refId)) return fail('这条参考不存在，可能已经移除了')
    return { ok: true, item: await save({ ...existing, references: existing.references.filter((entry) => entry.id !== refId) }) }
  }

  /**
   * 记录交给自媒体工作台时用的回链标签。
   * @param {string} id
   * @param {string} tag
   */
  async function setDeskTag(id, tag) {
    const existing = get(id)
    if (!existing) return fail('作品不存在，可能已经删过了')
    return { ok: true, item: await save({ ...existing, deskTag: tag }) }
  }

  /**
   * 局部更新研究状态（研究进行中使用）。
   * @param {string} id
   * @param {object} patch - `research` 里要改的字段。
   */
  async function setResearch(id, patch) {
    const existing = get(id)
    if (!existing) return fail('作品不存在，可能已经删过了')
    return { ok: true, item: await save({ ...existing, research: { ...existing.research, ...patch } }) }
  }

  /**
   * 研究结束时落库。
   *
   * 成功时写入思路和总结，阶段从「待研究」推进到「已研究」；失败时只更新参考和说明，
   * 保留上一次成功的思路，用户不会因为一次失败丢掉已有内容。
   *
   * @param {string} id
   * @param {{ references: object[], plan?: object, summary?: string, terms?: string[], notices?: string[], error?: string }} result
   */
  async function finishResearch(id, { references, plan, summary = '', terms = [], notices = [], error = '' }) {
    const existing = get(id)
    if (!existing) return fail('作品不存在，可能已经删过了')
    const research = {
      ...existing.research,
      status: error ? 'failed' : 'done',
      step: '',
      error,
      terms,
      notices,
      finishedAt: store.now(),
    }
    const next = { ...existing, references, research }
    if (!error) {
      research.summary = summary
      next.plan = mergePlan(emptyPlan(), plan)
      if (existing.stage === 'idea') next.stage = 'researched'
    }
    return { ok: true, item: await save(next) }
  }

  /**
   * 保存复盘信息，并把作品标为已发布；没给的字段保持原值。
   * @param {string} id
   * @param {{ url?: string, platform?: string, publishedAt?: string, metrics?: object, notes?: string, summary?: string }} input
   */
  async function saveReview(id, input = {}) {
    const existing = get(id)
    if (!existing) return fail('作品不存在，可能已经删过了')
    const previous = existing.review ?? {}
    const checked = normalizeMetrics(input.metrics === undefined ? previous.metrics : input.metrics)
    if (!checked.ok) return fail(`${METRIC_LABELS[checked.field]}要填不小于 0 的数字`)
    const pick = (key, max) => (input[key] === undefined ? (previous[key] ?? '') : cleanText(input[key], max))
    let publishedAt = previous.publishedAt ?? store.now()
    if (input.publishedAt === null) publishedAt = null
    else if (typeof input.publishedAt === 'string' && input.publishedAt.trim()) {
      const at = input.publishedAt.trim()
      if (!Number.isFinite(Date.parse(at))) return fail('发布时间写成 2026-01-01 这样的日期')
      publishedAt = at
    }
    const review = {
      url: pick('url', 1000),
      platform: pick('platform', 40),
      publishedAt,
      metrics: checked.metrics,
      notes: input.notes === undefined ? (previous.notes ?? '') : String(input.notes ?? '').slice(0, 4000),
      summary: input.summary === undefined ? (previous.summary ?? '') : String(input.summary ?? '').slice(0, 1200),
    }
    return { ok: true, item: await save({ ...existing, review, stage: 'published' }) }
  }

  /**
   * 删除作品，并解除来源灵感上的关联。
   * @param {string} id
   */
  async function remove(id) {
    const existing = get(id)
    if (!existing) return fail('作品不存在，可能已经删过了')
    await store.remove('works', id)
    const source = existing.inspirationId ? inspirations.get(existing.inspirationId) : undefined
    if (source?.workId === id) await inspirations.linkWork(source.id, null)
    return { ok: true }
  }

  return {
    get,
    list,
    create,
    fromInspiration,
    update,
    replaceBody,
    undoBody,
    addReference,
    removeReference,
    setDeskTag,
    setResearch,
    finishResearch,
    saveReview,
    remove,
  }
}
