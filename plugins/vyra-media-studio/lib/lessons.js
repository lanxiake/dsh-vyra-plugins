/**
 * 经验库：复盘时沉淀下来的「有效」和「避免」两类经验。
 *
 * 经验会被带进之后的研究和写作提示词里，所以要求写成一条能照着做的话。
 *
 * @module dsh-vyra-media-studio/lib/lessons
 */

import { cleanText, fail } from './outcome.js'

/** 经验的两种类型。 */
export const LESSON_KINDS = ['keep', 'avoid']

/**
 * 创建经验服务。
 * @param {object} store - `openStore` 返回的 store。
 */
export function createLessonService(store) {
  /**
   * 列出经验，最新的在前。
   * @param {{ kind?: string }} [filter] - 只看某一类。
   * @returns {object[]}
   */
  function list({ kind } = {}) {
    return store.rows('lessons')
      .filter((row) => !kind || row.kind === kind)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  /**
   * 新增一条经验；原文完全相同的不会重复保存。
   * @param {{ text: string, kind?: string, fromWorkId?: string | null, legacyRef?: string }} input
   * @returns {Promise<{ ok: true, item: object, duplicate?: boolean } | { ok: false, errors: string[] }>}
   */
  async function add({ text, kind = 'keep', fromWorkId = null, legacyRef } = {}) {
    const value = cleanText(text, 400)
    if (value.length < 4) return fail('经验写清楚一点，至少 4 个字')
    if (value.length > 200) return fail('经验控制在 200 字以内，写成一条能照着做的话')
    if (!LESSON_KINDS.includes(kind)) return fail('经验类型只能是「有效」或「避免」')
    const duplicate = list().find((row) => row.text === value)
    if (duplicate) return { ok: true, item: duplicate, duplicate: true }
    const record = { id: store.newId(), text: value, kind, fromWorkId: fromWorkId || null, createdAt: store.now() }
    if (legacyRef) record.legacyRef = legacyRef
    await store.put('lessons', record)
    return { ok: true, item: record }
  }

  /**
   * 删除一条经验。
   * @param {string} id
   */
  async function remove(id) {
    if (!store.get('lessons', id)) return fail('这条经验不存在，可能已经删过了')
    await store.remove('lessons', id)
    return { ok: true }
  }

  /**
   * 最近的几条经验，用来拼提示词。
   * @param {number} [limit]
   * @returns {object[]}
   */
  function recent(limit = 8) {
    return list().slice(0, limit)
  }

  return { list, add, remove, recent }
}
