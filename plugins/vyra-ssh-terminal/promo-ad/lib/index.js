/**
 * vyra-cardshop-ad · 统一入口
 *
 * 插件侧三行接入：
 *
 *   import { createPromo } from '@vyra/cardshop-ad'
 *   const promo = createPromo({ pluginId: 'dsh-music-panel' })
 *   const ad = await promo.next({ tags: ['music'] })
 *
 * 目录是渐进式加载的：打开时只读 manifest（28 个分类，10KB），
 * 取广告时只加载最相关的分类分片，搜索召回不足才扩到全量。
 *
 * 所有状态落在 `vyra-cardshop-ad:state` 一个 storage 键里，
 * 同一台机器上的多个插件共享频控与曝光历史。
 */

import {
  DEFAULT_CONFIG,
  canAutoShow,
  commitExposure,
  createMemoryStorage,
  loadState,
  normalizeConfig,
  normalizeSurface,
  recordExposure,
  releaseExposure,
  reserveExposure,
  saveState,
  todayCount,
  updateConfig,
} from './config.js'
import { SEED_ITEMS, createCatalogStore, loadRemoteCatalog, normalizeCatalog } from './catalog.js'
import { formatAdText, formatChatCard, pickAd, rankItems, topPicks } from './recommend.js'
import { parseQuery, searchPromo } from './search.js'

export { DEFAULT_CONFIG, normalizeConfig, canAutoShow, loadState, updateConfig, reserveExposure, commitExposure, releaseExposure, normalizeSurface, todayCount, SURFACES } from './config.js'
export { SEED_ITEMS, normalizeCatalog, discountOf, perDayOf, savingOf } from './catalog.js'
export { rankItems, topPicks, formatAdText, formatChatCard, tokenizeQuery, DEFAULT_BOOST_CATEGORIES } from './recommend.js'
export { parseQuery, searchPromo, setAliases } from './search.js'
export { createCatalogStore } from './catalog.js'
export { decodeColumnar, decodeShard, formatPrice, formatDuration, parseDurationDays } from './compact.js'

function pickStorage(storage) {
  if (storage) return storage
  try {
    if (typeof globalThis.localStorage !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage
    }
  } catch {
    /* 隐私模式下访问 localStorage 会抛错 */
  }
  return createMemoryStorage()
}

/**
 * 按需加载分片的默认实现：从 base 目录取 gzip 分片并解压。
 * 宿主可用 `loadShard` 覆盖（例如改成 HTTP 接口或内置对象）。
 */
function createShardLoader(base, fetchImpl) {
  return async (file) => {
    if (typeof fetchImpl !== 'function') return null
    const url = `${base.replace(/\/$/, '')}/${file}`
    const res = await fetchImpl(url)
    if (!res || !res.ok) return null
    // 服务器已按 Content-Encoding 解压时直接 json；否则自己解 gzip
    const buf = await res.arrayBuffer()
    const bytes = new Uint8Array(buf)
    // gzip magic: 1f 8b
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
      if (typeof DecompressionStream === 'undefined') return null
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
      return JSON.parse(await new Response(stream).text())
    }
    return JSON.parse(new TextDecoder().decode(bytes))
  }
}

/**
 * 兴趣标签提示的分类。
 * 分类的 tags 是英文大类，中文兴趣（创业/追剧/网盘…）要靠分类名和关键词命中，
 * 否则「创业」永远等不到「创业服务」这一片被加载。
 */
function hintCategories(store, interests) {
  const hinted = new Set()
  const cats = store.categories()
  for (const cat of cats) {
    const hay = `${cat.name || ''} ${(cat.tags || []).join(' ')} ${cat.kw || ''}`.toLowerCase()
    if (!hay.trim()) continue
    if (interests.some((t) => t && hay.includes(t))) hinted.add(cat.name)
  }
  // 冷启动：优先加载 AI/办公 与 视频 分类
  for (const name of ['办公乐娱', '数字权益', '视频影视']) {
    if (cats.some((c) => c.name === name)) hinted.add(name)
  }
  return [...hinted]
}

/**
 * 创建推广位实例。
 *
 * @param {object} options
 * @param {string} [options.pluginId]
 * @param {object} [options.storage]
 * @param {object} [options.manifest]     目录索引（否则从 base 取 manifest.json）
 * @param {string} [options.bundledBase]  内置目录的 URL 前缀
 * @param {Function} [options.loadShard]  自定义分片加载
 * @param {Function} [options.loadManifest] 自定义 manifest 加载
 * @param {string} [options.remoteUrl]    远端列式目录
 * @param {Function} [options.fetchImpl]
 * @param {Array} [options.localItems]    宿主本地目录
 */
export function createPromo(options = {}) {
  const {
    pluginId = 'unknown',
    storage: customStorage,
    manifest: providedManifest,
    bundledBase = 'data/catalog',
    loadShard: customLoadShard,
    loadManifest: customLoadManifest,
    remoteUrl,
    fetchImpl = typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined,
    localItems,
  } = options

  const storage = pickStorage(customStorage)
  let catalogPromise = null

  /** 取目录存储（单例，按需初始化） */
  function getCatalog() {
    if (catalogPromise) return catalogPromise
    catalogPromise = (async () => {
      // 1) 远端优先
      const remote = await loadRemoteCatalog({ url: remoteUrl, fetchImpl })
      if (remote.items && remote.items.length) {
        const store = createCatalogStore({ remoteItems: remote.items, manifest: null })
        return store
      }

      // 2) 内置分片
      let manifest = providedManifest || null
      if (!manifest && typeof customLoadManifest === 'function') {
        manifest = await customLoadManifest()
      }
      if (!manifest && typeof fetchImpl === 'function') {
        try {
          const res = await fetchImpl(`${bundledBase.replace(/\/$/, '')}/manifest.json`)
          if (res && res.ok) manifest = await res.json()
        } catch {
          /* 取不到就降级 */
        }
      }

      if (manifest) {
        const loader = typeof customLoadShard === 'function'
          ? customLoadShard
          : createShardLoader(bundledBase, fetchImpl)
        const store = createCatalogStore({ manifest, loadShard: loader, localItems })
        return store
      }

      // 3) 宿主本地目录
      if (Array.isArray(localItems) && localItems.length) {
        const store = createCatalogStore({ remoteItems: normalizeCatalog(localItems) })
        return store
      }

      // 4) seed
      const store = createCatalogStore({ remoteItems: normalizeCatalog(SEED_ITEMS) })
      return store
    })()
    return catalogPromise
  }

  function config() {
    return loadState(storage).config
  }

  function configure(patch) {
    return updateConfig(storage, patch)
  }

  function setOff(off) {
    return updateConfig(storage, { off: !!off })
  }

  /**
   * 取一条自动展示的广告。
   * 只加载兴趣提示的分类，避免拉全量。
   *
   * 名额在 await 之前就同步占掉：两个插件同时 next() 时只有一个能弹。
   *
   * @param {object} [options]
   * @param {string[]} [options.tags]
   * @param {'market'|'chat'} [options.surface] 曝光位置，两边额度互不占用
   */
  async function next({ tags = [], surface = 'market' } = {}) {
    const place = normalizeSurface(surface)
    const claim = reserveExposure(storage, { source: 'auto', surface: place })
    if (!claim.allowed) return { ad: null, reason: claim.reason }

    try {
      const store = await getCatalog()
      // 挑候选分类：兴趣标签提示的分类 + 默认优先分类
      const state = loadState(storage)
      const cfg = state.config
      const interests = cfg.personalized === false ? [] : [...(cfg.interests || []), ...tags]

      let pool = await store.loadCategories(hintCategories(store, interests))
      if (pool.length < 3) {
        pool = pool.concat(await store.loadAll())
      }

      const ad = pickAd(pool, { state, tags })
      if (!ad) {
        releaseExposure(storage, claim.token)
        return { ad: null, reason: 'empty' }
      }

      commitExposure(storage, claim.token, ad)
      return { ad, reason: 'ok', surface: place, card: formatChatCard(ad) }
    } catch (err) {
      releaseExposure(storage, claim.token)
      throw err
    }
  }

  /**
   * 用户主动搜索比价。不受频控与关闭影响。
   */
  async function search(query, { tags = [], limit = 10 } = {}) {
    const state = loadState(storage)
    const store = await getCatalog()
    const interests = state.config.personalized === false ? [] : [...(state.config.interests || []), ...tags]
    const results = await searchPromo(store, query, { interests, limit })
    for (const r of results) recordExposure(storage, r, { source: 'search' })
    return results
  }

  /** 候选列表（UI 用） */
  async function picks({ tags = [], limit = 5 } = {}) {
    const state = loadState(storage)
    const store = await getCatalog()
    const cfg = state.config
    const interests = cfg.personalized === false ? [] : [...(cfg.interests || []), ...tags]
    const pool = await store.loadCategories(hintCategories(store, interests))
    return topPicks(pool, { state, tags, limit })
  }

  /** 分类索引（UI 浏览用） */
  async function categories() {
    const store = await getCatalog()
    return store.categories()
  }

  /** 浏览某个分类的商品 */
  async function browse(category, { limit = 50 } = {}) {
    const store = await getCatalog()
    const items = await store.loadCategory(category)
    return items
      .filter((i) => i.onShelf !== false)
      .sort((a, b) => (b.weight || 0) - (a.weight || 0))
      .slice(0, limit)
  }

  async function status() {
    const state = loadState(storage)
    const store = await getCatalog()
    return {
      pluginId,
      config: state.config,
      historyCount: state.history.length,
      today: { market: todayCount(state, new Date(), 'market'), chat: todayCount(state, new Date(), 'chat') },
      // 市场横幅常驻（limits.market === null 表示不限次数），对话收尾每天最多 limits.chat 条
      limits: { market: null, chat: state.config.frequency.chat },
      catalogSource: store.source,
      catalogTotal: store.total(),
      catalogLoaded: store.size(),
      categories: store.categories().length,
    }
  }

  function resetHistory() {
    const state = loadState(storage)
    return saveState(storage, { ...state, history: [] })
  }

  return {
    pluginId,
    config,
    configure,
    setOff,
    next,
    search,
    picks,
    categories,
    browse,
    status,
    resetHistory,
    formatAdText,
    formatChatCard,
    parseQuery,
  }
}
