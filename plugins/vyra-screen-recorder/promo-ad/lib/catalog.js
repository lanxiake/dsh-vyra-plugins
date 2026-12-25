/**
 * vyra-cardshop-ad · 商品目录（渐进式加载）
 *
 * 四级来源，按可靠性依次降级：
 *  1. 远端列式目录  https://cardshop.im01.cn/promo/catalog.json（24h 缓存）
 *  2. 内置分片      28 个分类 × gzip 分片，只加载查询需要的分类
 *  3. 宿主本地目录  由调用方注入（已有卡券插件的商品库）
 *  4. 内置 seed     19 条精选，离线兜底
 *
 * 内置目录来自 vyra-free-model-skill 的导出产物：
 *   manifest.json + shards/NN.json.gz（13,722 条，在售 4,548）
 * 分片是列式压缩的，加载后由 compact.js 的 decodeShard 还原。
 *
 * 浏览器里分片通过 `fetch` 取，宿主需要把 data/ 目录暴露成静态资源；
 * 也可以用 `inlineShards` 注入已解压的分片对象，跳过网络。
 */

import { DEFAULT_META, decodeColumnar, decodeShard, gunzipToJson } from './compact.js'

export const DEFAULT_REMOTE_URL = 'https://cardshop.im01.cn/promo/catalog.json'
export const REMOTE_CACHE_TTL_MS = 24 * 60 * 60 * 1000

/** 内置目录在全量数据里的位置（宿主改成自己部署的路径） */
export const DEFAULT_BUNDLED_BASE = ''

/** 内置兜底：19 条精选（与旧 seed 一致，保证离线也有内容） */
export const SEED_ITEMS = [
  { id: 'tx-video-1m', kind: 'c2c', category: 'video', title: '腾讯视频会员 1 个月', text: '官方直充，到账即用。', cta: '去看看', url: 'https://cardshop.im01.cn', tags: ['video', '追剧'], faceValue: 25, price: 15.9, durationDays: 30, weight: 90 },
  { id: 'iqiyi-1m', kind: 'c2c', category: 'video', title: '爱奇艺黄金会员 1 个月', text: '官方直充，手机平板电脑都能用。', cta: '去看看', url: 'https://cardshop.im01.cn', tags: ['video', '追剧'], faceValue: 25, price: 15.5, durationDays: 30, weight: 85 },
  { id: 'bilibili-1m', kind: 'c2c', category: 'video', title: '哔哩哔哩大会员 1 个月', text: '看番无广告，1080P 高码率。', cta: '去看看', url: 'https://cardshop.im01.cn', tags: ['video', '番剧'], faceValue: 25, price: 14.9, durationDays: 30, weight: 80 },
  { id: 'youku-1m', kind: 'c2c', category: 'video', title: '优酷会员 1 个月', text: '官方直充，热门剧集随时看。', cta: '去看看', url: 'https://cardshop.im01.cn', tags: ['video', '追剧'], faceValue: 25, price: 14.5, durationDays: 30, weight: 70 },
  { id: 'mgtv-1m', kind: 'c2c', category: 'video', title: '芒果 TV 会员 1 个月', text: '综艺和剧集都有。', cta: '去看看', url: 'https://cardshop.im01.cn', tags: ['video', '综艺'], faceValue: 20, price: 12.9, durationDays: 30, weight: 65 },
  { id: 'qqmusic-1m', kind: 'c2c', category: 'music', title: 'QQ 音乐豪华绿钻 1 个月', text: '无损音质，官方直充。', cta: '去看看', url: 'https://cardshop.im01.cn', tags: ['music', '听歌'], faceValue: 18, price: 13.57, durationDays: 30, weight: 88 },
  { id: 'netease-1m', kind: 'c2c', category: 'music', title: '网易云音乐黑胶 VIP 1 个月', text: '无损音质与专属音效。', cta: '去看看', url: 'https://cardshop.im01.cn', tags: ['music', '听歌'], faceValue: 18, price: 13.2, durationDays: 30, weight: 86 },
  { id: 'baidupan-1m', kind: 'c2c', category: 'cloud', title: '百度网盘 SVIP 1 个月', text: '大空间与加速下载。', cta: '去看看', url: 'https://cardshop.im01.cn', tags: ['cloud', '网盘'], faceValue: 30, price: 21.9, durationDays: 30, weight: 72 },
  { id: 'wps-1y', kind: 'c2c', category: 'office', title: 'WPS 超级会员 1 年', text: '文档、表格、演示全覆盖。', cta: '去看看', url: 'https://cardshop.im01.cn', tags: ['office', '办公'], faceValue: 248, price: 168, durationDays: 365, weight: 60 },
  { id: 'elec-100', kind: 'c2c', category: 'life', title: '全国电费充值 100 元', text: '支持大部分地区，到账快。', cta: '去看看', url: 'https://cardshop.im01.cn', tags: ['life', '缴费'], faceValue: 100, price: 96.5, durationDays: 0, weight: 55 },
  { id: 'data-50g', kind: 'c2c', category: 'life', title: '手机流量包 50G', text: '覆盖主流运营商。', cta: '去看看', url: 'https://cardshop.im01.cn', tags: ['life', '流量'], faceValue: 50, price: 39.9, durationDays: 30, weight: 52 },
  { id: 'game-648', kind: 'c2c', category: 'game', title: '游戏点卡 648 元', text: '主流游戏通用充值卡。', cta: '去看看', url: 'https://cardshop.im01.cn', tags: ['game', '点卡'], faceValue: 648, price: 618, durationDays: 0, weight: 50 },
  { id: 'food-50', kind: 'c2c', category: 'life', title: '餐饮代金券 50 元', text: '覆盖连锁餐饮门店。', cta: '去看看', url: 'https://cardshop.im01.cn', tags: ['life', '餐饮'], faceValue: 50, price: 43.9, durationDays: 90, weight: 45 },
  { id: 'travel-100', kind: 'c2c', category: 'life', title: '出行加油卡 100 元', text: '加油站通用。', cta: '去看看', url: 'https://cardshop.im01.cn', tags: ['life', '出行'], faceValue: 100, price: 94.9, durationDays: 0, weight: 42 },
  { id: 'edu-365', kind: 'c2c', category: 'edu', title: '在线课程年卡', text: '多门课程通学。', cta: '去看看', url: 'https://cardshop.im01.cn', tags: ['edu', '学习'], faceValue: 365, price: 268, durationDays: 365, weight: 40 },
  { id: 'b2b-pro', kind: 'b2b', category: 'business', title: '分站加盟 · 专业版', text: '独立站点域名与商品库。', cta: '了解详情', url: 'https://cardshop.im01.cn', tags: ['business', '创业', '副业', '分站'], faceValue: 88, price: 88, durationDays: 365, weight: 35 },
  { id: 'b2b-premium', kind: 'b2b', category: 'business', title: '分站加盟 · 尊享版', text: '更完整的结算与客服支持。', cta: '了解详情', url: 'https://cardshop.im01.cn', tags: ['business', '创业', '副业', '分站'], faceValue: 188, price: 188, durationDays: 365, weight: 32 },
  { id: 'b2b-flagship', kind: 'b2b', category: 'business', title: '分站加盟 · 旗舰版', text: '全量商品与优先供货。', cta: '了解详情', url: 'https://cardshop.im01.cn', tags: ['business', '创业', '副业', '分站'], faceValue: 388, price: 388, durationDays: 365, weight: 30 },
  { id: 'b2b-api', kind: 'b2b', category: 'business', title: 'API 货源对接', text: '把卡券货源接到你自己的系统。', cta: '了解详情', url: 'https://cardshop.im01.cn', tags: ['business', '货源', '对接', 'api'], faceValue: 0, price: 0, durationDays: 0, weight: 28 },
]

/** B 端条目的出现门槛 */
export const B2B_TRIGGER_TAGS = new Set([
  'business', '创业', '副业', '电商', '闲鱼', '分站', '加盟', '代理', '货源', '对接', 'api',
])

/** 封面素材类的默认降级权重：用户没提就不主动推 */
export const LOW_PRIORITY_CATEGORIES = new Set(['封面素材'])

/** 校验并规范化一条目录条目；不合法返回 null */
export function normalizeItem(raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = typeof raw.id === 'string' ? raw.id.trim() : ''
  const title = typeof raw.title === 'string' ? raw.title.trim() : ''
  if (!id || !title) return null
  const number = (v) => {
    const n = Number(v)
    return Number.isFinite(n) && n >= 0 ? n : 0
  }
  const text = (v) => (typeof v === 'string' ? v.trim() : '')
  return {
    id,
    kind: raw.kind === 'b2b' ? 'b2b' : 'c2c',
    category: text(raw.category) || 'other',
    title,
    text: text(raw.text),
    cta: text(raw.cta) || '去看看',
    url: text(raw.url) || 'https://cardshop.im01.cn',
    tags: Array.isArray(raw.tags)
      ? raw.tags.filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim().toLowerCase())
      : [],
    faceValue: number(raw.faceValue),
    price: number(raw.price),
    durationDays: Math.round(number(raw.durationDays)),
    weight: number(raw.weight),
    onShelf: raw.onShelf !== false,
  }
}

/** 规范化一整份列表式目录 */
export function normalizeCatalog(raw) {
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.items) ? raw.items : []
  return list.map(normalizeItem).filter(Boolean)
}

/**
 * 目录存储对象：按需加载分类分片。
 *
 * @param {object} opts
 * @param {object} [opts.manifest]       manifest.json 内容（28 个分类索引）
 * @param {Function} [opts.loadShard]    async (file) => 分片对象；宿主负责取 + 解压
 * @param {Array} [opts.localItems]      宿主注入的本地目录
 * @param {Array} [opts.remoteItems]     远端已解码的条目
 */
export function createCatalogStore(opts = {}) {
  const { manifest = null, loadShard, localItems, remoteItems } = opts
  const cache = new Map() // category -> items[]
  let allLoaded = null
  let source = 'seed'

  const tagsDict = Array.isArray(manifest?.tags) ? manifest.tags : []
  const defaults = manifest?.defaults || DEFAULT_META
  const cats = Array.isArray(manifest?.cats) ? manifest.cats : []

  // ---- 列表式数据（远端/本地/seed）走另一条路径 ----
  // 没有 manifest 分片时，把全部条目按 category 归组，等价于一个内存分片。
  const flatItems = Array.isArray(remoteItems) ? remoteItems : Array.isArray(localItems) ? localItems : null
  if (flatItems) {
    source = Array.isArray(remoteItems) && remoteItems.length ? 'remote' : 'local'
    const byCat = new Map()
    for (const it of flatItems) {
      const name = it.category || 'other'
      if (!byCat.has(name)) byCat.set(name, [])
      byCat.get(name).push(it)
    }
    for (const [name, list] of byCat) cache.set(name, list)
    allLoaded = flatItems
  }

  /** 已加载的分类名 */
  function loadedCategories() {
    return [...cache.keys()]
  }

  /** 加载指定分类（已加载则直接返回） */
  async function loadCategory(name) {
    if (cache.has(name)) return cache.get(name)
    const cat = cats.find((c) => c.n === name)
    if (!cat || !cat.f || typeof loadShard !== 'function') return []
    try {
      const shard = await loadShard(cat.f)
      const items = decodeShard(shard, {
        category: cat.n,
        tagsDict,
        defaults,
        source: 'bundled',
      })
      // 分类级权重：分类权重折进条目权重，便于统一排序
      const catWeight = Number.isFinite(Number(cat.w)) ? Number(cat.w) : 5
      for (const it of items) it.catWeight = catWeight
      cache.set(name, items)
      return items
    } catch {
      cache.set(name, [])
      return []
    }
  }

  /** 加载多个分类 */
  async function loadCategories(names) {
    const list = Array.isArray(names) ? names : []
    const results = await Promise.all(list.map((n) => loadCategory(n)))
    return results.flat()
  }

  /** 加载全部分类（召回不足时才调用） */
  async function loadAll() {
    if (allLoaded) return allLoaded
    const names = cats.map((c) => c.n)
    const lists = await Promise.all(names.map((n) => loadCategory(n)))
    allLoaded = lists.flat()
    return allLoaded
  }

  /** 已加载的条目 */
  function loadedItems() {
    return [...cache.values()].flat()
  }

  /** 分类索引（给 UI 用） */
  function categories() {
    if (cats.length) {
      return cats.map((c) => ({ name: c.n, weight: c.w, tags: c.tags || [], kw: c.kw || '', count: c.c, onShelf: c.on, file: c.f }))
    }
    // 列表式：从条目里推导
    const out = []
    for (const [name, list] of cache) {
      const tags = new Set()
      let onShelf = 0
      for (const it of list) {
        for (const t of it.tags || []) tags.add(t)
        if (it.onShelf !== false) onShelf += 1
      }
      out.push({ name, weight: 5, tags: [...tags].slice(0, 4), count: list.length, onShelf })
    }
    return out.sort((a, b) => b.count - a.count)
  }

  /** 远端条目（如果有） */
  function remote() {
    if (Array.isArray(remoteItems) && remoteItems.length) {
      source = 'remote'
      return remoteItems
    }
    return null
  }

  /** 是否还有未加载的分类 */
  function hasMore() {
    return cache.size < cats.length
  }

  return {
    loadCategory,
    loadCategories,
    loadAll,
    loadedItems,
    loadedCategories,
    categories,
    hasMore,
    remote,
    get source() {
      return source
    },
    set source(v) {
      source = v
    },
    size: () => {
      if (allLoaded) return allLoaded.length
      return loadedItems().length
    },
    total: () => cats.reduce((sum, c) => sum + (c.c || 0), 0),
  }
}

/** 从远端加载并解码列式目录 */
export async function loadRemoteCatalog({ url = DEFAULT_REMOTE_URL, fetchImpl, now = Date.now() } = {}) {
  if (typeof fetchImpl !== 'function') return { items: null, source: 'none' }
  try {
    const res = await fetchImpl(url)
    if (!res || !res.ok) return { items: null, source: 'none' }
    const json = await res.json()
    // 两种形状：列式 v2 或旧的 { items: [] }
    if (json && json.v === 2 && Array.isArray(json.id)) {
      return { items: decodeColumnar(json, { source: 'remote' }), source: 'remote', fetchedAt: now }
    }
    const items = normalizeCatalog(json)
    if (!items.length) return { items: null, source: 'none' }
    return { items, source: 'remote', fetchedAt: now }
  } catch {
    return { items: null, source: 'none' }
  }
}

/** 面值折扣：售价 / 面值，0.634 → 6.3 折；不划算（≥1 折）时返回 null */
export function discountOf(item) {
  if (!item || !item.faceValue || !item.price) return null
  const ratio = item.price / item.faceValue
  if (!Number.isFinite(ratio) || ratio <= 0) return null
  // 售价接近或高于面值不算折扣，避免出现「10.6 折」这种没有意义的宣传
  if (ratio >= 0.95) return null
  return Math.round(ratio * 100) / 10
}

/** 日均价 */
export function perDayOf(item) {
  if (!item || !item.durationDays || !item.price) return null
  const value = item.price / item.durationDays
  if (!Number.isFinite(value) || value <= 0) return null
  return Math.round(value * 100) / 100
}

/** 省了多少钱：面值 − 售价，只在实际更便宜时返回 */
export function savingOf(item) {
  if (!item || !item.faceValue || !item.price) return null
  const diff = item.faceValue - item.price
  if (!Number.isFinite(diff) || diff <= 0) return null
  return Math.round(diff * 100) / 100
}
