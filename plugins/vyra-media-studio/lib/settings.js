/**
 * 设置：个人设定和研究偏好，全部可选。
 *
 * 没保存过时 `get` 返回默认值但不写库，所以第一次打开插件什么都不用填。
 *
 * @module dsh-vyra-media-studio/lib/settings
 */

import { SETTINGS_ID, defaultSettings } from './domain.js'
import { SEARCHABLE } from './research.js'
import { cleanList, cleanText, fail } from './outcome.js'

/** 判断补丁里是否显式给了某个字段。 */
const has = (object, key) => Boolean(object) && Object.hasOwn(object, key) && object[key] !== undefined

/**
 * 创建设置服务。
 * @param {object} store - `openStore` 返回的 store。
 */
export function createSettingsService(store) {
  /**
   * 读取当前设置。
   * @returns {object} 已保存的设置，或默认值。
   */
  function get() {
    return store.get('settings', SETTINGS_ID) ?? defaultSettings()
  }

  /**
   * 合并保存设置；没给的字段保持原样。
   * @param {{ profile?: object, research?: object }} [patch]
   * @returns {Promise<{ ok: true, settings: object } | { ok: false, errors: string[] }>}
   */
  async function save(patch = {}) {
    const current = get()
    const profileIn = patch?.profile ?? {}
    const researchIn = patch?.research ?? {}

    const profile = {
      who: has(profileIn, 'who') ? cleanText(profileIn.who, 200) : current.profile.who,
      audience: has(profileIn, 'audience') ? cleanText(profileIn.audience, 300) : current.profile.audience,
      style: has(profileIn, 'style') ? cleanText(profileIn.style, 300) : current.profile.style,
      platforms: has(profileIn, 'platforms') ? cleanList(profileIn.platforms, { limit: 8, max: 20 }) : current.profile.platforms,
      redLines: has(profileIn, 'redLines') ? cleanList(profileIn.redLines, { limit: 20, max: 60 }) : current.profile.redLines,
    }

    const terms = Math.round(Number(researchIn.maxTerms))
    const maxTerms = has(researchIn, 'maxTerms')
      ? Math.min(3, Math.max(1, Number.isFinite(terms) ? terms : 2))
      : current.research.maxTerms
    const sources = has(researchIn, 'sources')
      ? cleanList(researchIn.sources, { limit: 8, max: 20 })
        .map((name) => name.toLowerCase())
        .filter((name) => SEARCHABLE.includes(name))
      : current.research.sources
    if (sources.length === 0) return fail('至少选一个搜索源，不确定就选「全网」')

    const record = {
      ...current,
      id: SETTINGS_ID,
      profile,
      research: {
        autoDefault: has(researchIn, 'autoDefault') ? researchIn.autoDefault === true : current.research.autoDefault,
        maxTerms,
        sources,
      },
    }
    await store.put('settings', record)
    return { ok: true, settings: record }
  }

  /**
   * 记录旧数据迁移完成的时间。
   * @param {string} at - ISO 时间。
   */
  async function markMigrated(at) {
    await store.put('settings', { ...get(), id: SETTINGS_ID, migratedAt: at })
  }

  return { get, save, markMigrated }
}
