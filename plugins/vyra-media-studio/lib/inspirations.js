/**
 * 灵感：一句话就够，链接和标签都可选。
 *
 * @module dsh-vyra-media-studio/lib/inspirations
 */

import { rankRelated } from './keywords.js'
import { cleanList, cleanText, fail } from './outcome.js'

/** 一条灵感最多多少字。 */
const MAX_TEXT = 2000

const TOO_LONG = '灵感太长了，2000 字以内；长内容可以先记要点，正文放到作品里写'

/**
 * 规整标签：去掉开头的 #，去重，最多 8 个。
 * @param {unknown} value - 逗号分隔的字符串或数组。
 * @returns {string[]}
 */
export function normalizeTags(value) {
  const stripped = cleanList(value, { limit: 16, max: 30 })
    .map((tag) => tag.replace(/^#+/u, '').trim().slice(0, 20))
    .filter(Boolean)
  return [...new Set(stripped)].slice(0, 8)
}

/** 一条灵感用于比较相关度的文字。 */
const textOf = (row) => `${row.text} ${row.tags.join(' ')}`

/**
 * 创建灵感服务。
 * @param {object} store - `openStore` 返回的 store。
 */
export function createInspirationService(store) {
  /** 读取一条灵感。 */
  const get = (id) => store.get('inspirations', id)

  /** 所有灵感，最新的在前。 */
  const sorted = () => store.rows('inspirations').sort((a, b) => b.createdAt.localeCompare(a.createdAt))

  /**
   * 按关键词或标签筛选灵感。
   * @param {{ q?: string, tag?: string }} [filter]
   * @returns {object[]}
   */
  function list({ q, tag } = {}) {
    const needle = String(q ?? '').trim().toLowerCase()
    const wanted = String(tag ?? '').trim()
    return sorted().filter((row) => (!wanted || row.tags.includes(wanted))
      && (!needle || row.text.toLowerCase().includes(needle)
        || row.tags.some((entry) => entry.toLowerCase().includes(needle))))
  }

  /**
   * 所有标签及使用次数，次数多的在前。
   * @returns {Array<{ tag: string, count: number }>}
   */
  function tags() {
    const counts = new Map()
    for (const row of store.rows('inspirations')) {
      for (const tag of row.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
    }
    return [...counts.entries()]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
  }

  /**
   * 记下一条灵感。
   * @param {{ text: string, link?: string, tags?: unknown, legacyRef?: string }} input
   */
  async function add({ text, link, tags: rawTags, legacyRef } = {}) {
    const value = String(text ?? '').trim()
    if (!value) return fail('先写一句灵感')
    if (value.length > MAX_TEXT) return fail(TOO_LONG)
    const at = store.now()
    const record = {
      id: store.newId(),
      text: value,
      link: cleanText(link, 1000),
      tags: normalizeTags(rawTags),
      workId: null,
      createdAt: at,
      updatedAt: at,
    }
    if (legacyRef) record.legacyRef = legacyRef
    await store.put('inspirations', record)
    return { ok: true, item: record }
  }

  /**
   * 修改灵感的内容、链接或标签。
   * @param {string} id
   * @param {{ text?: string, link?: string, tags?: unknown }} patch
   */
  async function update(id, patch = {}) {
    const existing = get(id)
    if (!existing) return fail('这条灵感不存在，可能已经删过了')
    const next = { ...existing, updatedAt: store.now() }
    if (patch.text !== undefined) {
      const value = String(patch.text ?? '').trim()
      if (!value) return fail('灵感不能为空')
      if (value.length > MAX_TEXT) return fail(TOO_LONG)
      next.text = value
    }
    if (patch.link !== undefined) next.link = cleanText(patch.link, 1000)
    if (patch.tags !== undefined) next.tags = normalizeTags(patch.tags)
    await store.put('inspirations', next)
    return { ok: true, item: next }
  }

  /**
   * 删除灵感；已经转成的作品不受影响。
   * @param {string} id
   */
  async function remove(id) {
    if (!get(id)) return fail('这条灵感不存在，可能已经删过了')
    await store.remove('inspirations', id)
    return { ok: true }
  }

  /**
   * 记录灵感转成了哪篇作品。
   * @param {string} id
   * @param {string | null} workId - 传 `null` 表示解除关联。
   */
  async function linkWork(id, workId) {
    const existing = get(id)
    if (!existing) return fail('这条灵感不存在，可能已经删过了')
    const next = { ...existing, workId: workId ?? null, updatedAt: store.now() }
    await store.put('inspirations', next)
    return { ok: true, item: next }
  }

  /**
   * 和某条灵感相关的其他灵感。
   * @param {string} id
   * @param {number} [limit]
   */
  function related(id, limit = 5) {
    const me = get(id)
    if (!me) return fail('这条灵感不存在，可能已经删过了')
    const others = sorted().filter((row) => row.id !== id)
    const items = rankRelated(textOf(me), others, textOf, { limit })
      .map(({ item, score }) => ({ ...item, score: Math.round(score * 100) / 100 }))
    return { ok: true, items }
  }

  return { get, list, tags, add, update, remove, linkWork, related }
}
