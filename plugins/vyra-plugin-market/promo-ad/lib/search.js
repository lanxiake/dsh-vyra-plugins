/**
 * vyra-cardshop-ad · 查询理解 + 渐进式搜索
 *
 * 移植自 vyra-free-model-skill 的 search.mjs，精简为浏览器可用版本。
 *
 * 流程：
 *   1. parseQuery() 从自然语言里抽出品牌（含别名）、粗标签、时长、价格区间、排序意图
 *   2. searchPromo() 只加载这些信号提示的分类分片；召回不足时才扩到全量
 *
 * 所有结果都是推广行，永远带 `广告` 标识，且不消耗自动展示的频控额度。
 */

import { B2B_TRIGGER_TAGS, LOW_PRIORITY_CATEGORIES, discountOf, perDayOf, savingOf } from './catalog.js'

export const BUSINESS_WORDS = [
  'business', '创业', '副业', '电商', '闲鱼', '分站', '加盟', '代理', '货源', '对接', 'api', 'b2b', '开店', '变现', '自动发货',
]

const norm = (value) => String(value ?? '').toLowerCase().trim()

/** 品牌别名表（内置精简版；完整版见 data/search-aliases.json） */
export const DEFAULT_ALIASES = {
  brands: [
    { n: '腾讯视频', aliases: ['txsp', '腾讯影音', '腾讯'], cats: ['视频影视'], tags: ['video'] },
    { n: '爱奇艺', aliases: ['iqiyi', '爱奇艺会员'], cats: ['视频影视'], tags: ['video'] },
    { n: '优酷', aliases: ['youku', '优酷视频'], cats: ['视频影视'], tags: ['video'] },
    { n: '芒果TV', aliases: ['芒果', 'mgtv', '芒果视频', '芒果tv'], cats: ['视频影视'], tags: ['video'] },
    { n: '哔哩哔哩', aliases: ['b站', 'bilibili', 'b li'], cats: ['视频影视'], tags: ['video'] },
    { n: '咪咕视频', aliases: ['咪咕'], cats: ['视频影视'], tags: ['video'] },
    { n: 'QQ音乐', aliases: ['qqqy', 'qq 音乐', '腾讯音乐'], cats: ['音乐会员'], tags: ['music'] },
    { n: '网易云音乐', aliases: ['网易云', 'net ease'], cats: ['音乐会员'], tags: ['music'] },
    { n: '酷狗音乐', aliases: ['酷狗'], cats: ['音乐会员'], tags: ['music'] },
    { n: '喜马拉雅', aliases: ['xmly', '喜马'], cats: ['音乐会员'], tags: ['music'] },
    { n: '百度网盘', aliases: ['bdwp', '百度云'], cats: ['存储下载'], tags: ['cloud'] },
    { n: 'WPS', aliases: ['wps会员', '金山文档'], cats: ['办公乐娱'], tags: ['office'] },
    { n: '剪映', aliases: ['jy', '剪映会员'], cats: ['办公乐娱'], tags: ['design', 'tool'] },
    { n: 'ChatGPT', aliases: ['gpt', 'chat gpt', 'openai'], cats: ['办公乐娱', '数字权益'], tags: ['tool', 'ai'] },
    { n: 'Claude', aliases: ['claude ai', 'anthropic'], cats: ['办公乐娱', '数字权益'], tags: ['tool', 'ai'] },
    { n: 'Midjourney', aliases: ['mj', 'mid journey'], cats: ['办公乐娱', '数字权益'], tags: ['tool', 'ai'] },
    { n: '麦当劳', aliases: ['mcd', '麦当劳券'], cats: ['餐饮美食'], tags: ['food'] },
    { n: '肯德基', aliases: ['kfc', '肯德基券'], cats: ['餐饮美食'], tags: ['food'] },
    { n: '星巴克', aliases: ['starbucks', '星巴克券'], cats: ['餐饮美食'], tags: ['food'] },
    { n: '瑞幸', aliases: ['luckin', '瑞幸咖啡'], cats: ['餐饮美食'], tags: ['food'] },
    { n: '王者荣耀', aliases: ['王者', 'wyry'], cats: ['游戏专区', '游戏充值'], tags: ['game'] },
    { n: '和平精英', aliases: ['吃鸡', 'hpjy'], cats: ['游戏专区', '游戏充值'], tags: ['game'] },
    { n: 'Steam', aliases: ['蒸汽平台'], cats: ['游戏专区', '游戏充值'], tags: ['game'] },
    { n: '电费', aliases: ['电费充值', '国网'], cats: ['生活缴费'], tags: ['power'] },
    { n: '话费', aliases: ['手机话费', '流量'], cats: ['生活缴费', '生活服务'], tags: ['mobile'] },
  ],
  tagWords: {
    video: ['视频', '影视', '追剧', '电影', '电视剧', '综艺', '番剧'],
    music: ['音乐', '听歌', '歌曲', '无损'],
    cloud: ['网盘', '云盘', '存储', '下载'],
    office: ['办公', '文档', '表格', '演示'],
    game: ['游戏', '点券', '皮肤', '道具', '代练'],
    power: ['电费', '水费', '燃气', '缴费'],
    mobile: ['话费', '流量', '手机'],
    food: ['餐饮', '美食', '外卖', '奶茶', '咖啡', '汉堡'],
    travel: ['出行', '打车', '加油', '机票', '酒店'],
    edu: ['教育', '课程', '学习', '网课'],
    business: ['创业', '副业', '分站', '加盟', '代理', '货源', '对接'],
    design: ['封面', '壁纸', '素材', '模板', '设计', '修图'],
    shopping: ['购物', '礼品卡', '超市', '电商'],
    reading: ['阅读', '小说', '听书', '电子书'],
    fitness: ['健身', '运动', '瑜伽'],
    tool: ['工具', '软件', 'ai', '助手', '加速器'],
    marketing: ['营销', '引流', '推广', '涨粉', '投流'],
    ai: ['ai', 'gpt', 'claude', 'mj', '模型', '智能'],
  },
  sortWords: {
    cheap: ['便宜', '最便宜', '低价', '省钱', '划算'],
    discount: ['折扣', '几折', '打折'],
    perday: ['每天', '日均', '一天多少钱'],
    hot: ['热门', '销量', '火'],
  },
  weakWords: ['会员', '卡', '券', '充值', '兑换', '激活', '码', '链接', '直充', '年卡', '月卡', '季卡', '天卡'],
}

/** 构建别名索引 */
function buildAliasIndex(aliases = DEFAULT_ALIASES) {
  const brands = Array.isArray(aliases.brands) ? aliases.brands : []
  const byName = new Map()
  const entries = []
  for (const brand of brands) {
    const name = String(brand?.n ?? '').trim()
    if (!name) continue
    const entry = {
      name,
      aliases: (Array.isArray(brand.aliases) ? brand.aliases : []).map(norm).filter(Boolean),
      cats: Array.isArray(brand.cats) ? brand.cats.map(String) : [],
      tags: (Array.isArray(brand.tags) ? brand.tags : []).map(norm).filter(Boolean),
    }
    byName.set(norm(name), entry)
    for (const a of entry.aliases) entries.push({ alias: a, name: entry.name })
    if (!entry.aliases.includes(norm(name))) entries.push({ alias: norm(name), name: entry.name })
  }
  entries.sort((a, b) => b.alias.length - a.alias.length || a.alias.localeCompare(b.alias))

  const tagWords = Object.entries(aliases.tagWords ?? {}).map(([tag, words]) => ({
    tag,
    words: (Array.isArray(words) ? words : []).map(norm).filter(Boolean).sort((a, b) => b.length - a.length),
  }))
  const sortWords = []
  for (const [sort, words] of Object.entries(aliases.sortWords ?? {})) {
    for (const w of Array.isArray(words) ? words : []) sortWords.push({ word: norm(w), sort })
  }
  sortWords.sort((a, b) => b.word.length - a.word.length)
  const weakWords = (aliases.weakWords ?? []).map(norm).filter(Boolean).sort((a, b) => b.length - a.length)

  return { byName, entries, tagWords, sortWords, weakWords }
}

let aliasIndexCache = null
function aliasIndex() {
  if (!aliasIndexCache) aliasIndexCache = buildAliasIndex()
  return aliasIndexCache
}

/** 允许宿主注入自己的别名表 */
export function setAliases(aliases) {
  aliasIndexCache = buildAliasIndex(aliases || DEFAULT_ALIASES)
}

/**
 * 解析自然语言查询。
 * @returns {{ brands: string[], tags: string[], cats: string[], duration: number|null,
 *             priceMin: number|null, priceMax: number|null, sort: string|null, rest: string }}
 */
export function parseQuery(input) {
  const raw = String(input ?? '').trim()
  const text = norm(raw)
  const result = {
    brands: [],
    tags: [],
    cats: [],
    duration: null,
    priceMin: null,
    priceMax: null,
    sort: null,
    rest: raw,
  }
  if (!text) return result

  let working = text
  const { byName, entries, tagWords, sortWords, weakWords } = aliasIndex()

  // 1) 品牌（长别名优先，命中即摘掉）
  for (const { alias, name } of entries) {
    if (working.includes(alias)) {
      const brand = byName.get(norm(name))
      if (brand) {
        if (!result.brands.includes(brand.name)) result.brands.push(brand.name)
        for (const t of brand.tags) if (!result.tags.includes(t)) result.tags.push(t)
        for (const c of brand.cats) if (!result.cats.includes(c)) result.cats.push(c)
      }
      working = working.split(alias).join(' ')
    }
  }

  // 2) 排序意图
  for (const { word, sort } of sortWords) {
    if (working.includes(word)) {
      result.sort = result.sort || sort
      working = working.split(word).join(' ')
    }
  }

  // 3) 时长
  const durationMatch = working.match(/(\d+(?:\.\d+)?)\s*(个)?(月|天|日|年|周)/)
  if (durationMatch) {
    const n = Number(durationMatch[1])
    const unit = durationMatch[3]
    const map = { 月: 30, 天: 1, 日: 1, 年: 365, 周: 7 }
    if (Number.isFinite(n) && map[unit]) result.duration = Math.round(n * map[unit])
  } else if (/半年/.test(working)) result.duration = 180
  else if (/年卡|包年/.test(working)) result.duration = 365
  else if (/季卡|季度/.test(working)) result.duration = 90
  else if (/月卡|包月/.test(working)) result.duration = 30
  else if (/周卡|包周/.test(working)) result.duration = 7

  // 4) 价格区间
  const priceMatch = working.match(/(\d+(?:\.\d+)?)\s*(?:元|块|¥|￥)?\s*(?:以内|以下|之内)/)
  if (priceMatch) {
    const n = Number(priceMatch[1])
    if (Number.isFinite(n) && n > 0) result.priceMax = n
  }
  const aboveMatch = working.match(/(\d+(?:\.\d+)?)\s*(?:元|块)\s*(?:以上|起)/)
  if (aboveMatch) {
    const n = Number(aboveMatch[1])
    if (Number.isFinite(n) && n > 0) result.priceMin = n
  }

  // 5) 粗标签（命中即加）
  for (const { tag, words } of tagWords) {
    for (const w of words) {
      if (working.includes(w)) {
        if (!result.tags.includes(tag)) result.tags.push(tag)
        working = working.split(w).join(' ')
        break
      }
    }
  }

  // 6) 剩余词（去掉弱词后保留，用于名称包含匹配）
  let leftover = working
  for (const w of weakWords) leftover = leftover.split(w).join(' ')
  result.rest = leftover.replace(/\s+/g, ' ').trim()

  return result
}

/** 商品是否值得在自动推荐里出现（封面素材默认降权） */
export function autoEligible(item, interests = []) {
  if (!item) return false
  if (item.onShelf === false) return false
  if (LOW_PRIORITY_CATEGORIES.has(item.category)) {
    // 用户提到素材类关键词才允许自动推
    const mentioned = interests.some((t) => /素材|封面|壁纸|设计|design/.test(t))
    if (!mentioned) return false
  }
  if (item.kind === 'b2b') {
    const hay = [...(item.tags || []), item.category, item.title].join(' ').toLowerCase()
    for (const t of interests) if (B2B_TRIGGER_TAGS.has(t)) return true
    for (const trigger of B2B_TRIGGER_TAGS) if (hay.includes(trigger) && interests.length > 0) return true
    return false
  }
  return true
}

/** 给条目补上展示字段 */
export function decorate(item) {
  return {
    ...item,
    discount: discountOf(item),
    perDay: perDayOf(item),
    saving: savingOf(item),
    label: '广告',
  }
}

/**
 * 渐进式搜索。
 * @param {object} store     createCatalogStore() 的产物
 * @param {string} query     用户查询
 * @param {object} [opts]
 * @param {string[]} [opts.interests] 用户兴趣标签
 * @param {number} [opts.limit]       返回条数
 * @param {boolean} [opts.includeB2B]
 */
export async function searchPromo(store, query, { interests = [], limit = 10, includeB2B = true } = {}) {
  const q = parseQuery(query)
  if (!q.brands.length && !q.tags.length && !q.rest && !q.duration && q.priceMax == null) return []

  // 1) 先加载品牌提示的分类；没有提示就按标签匹配分类
  const catIndex = store.categories()
  const hinted = new Set(q.cats)
  if (!hinted.size && q.tags.length) {
    for (const cat of catIndex) {
      if ((cat.tags || []).some((t) => q.tags.includes(t))) hinted.add(cat.name)
    }
  }
  // 兴趣也提示分类
  for (const cat of catIndex) {
    if ((cat.tags || []).some((t) => interests.includes(t))) hinted.add(cat.name)
  }

  let pool = hinted.size ? await store.loadCategories([...hinted]) : []

  // 2) 查询词直接匹配分类名（例如「视频影视」）
  if (!pool.length) {
    const byName = catIndex.filter((c) => q.rest && (c.name.includes(q.rest) || q.rest.includes(c.name)))
    if (byName.length) pool = await store.loadCategories(byName.map((c) => c.name))
  }

  // 3) 召回不足 → 扩到全量
  const score = (item) => scoreItem(item, q, interests)
  let scored = pool.map((it) => ({ item: it, s: score(it) })).filter((x) => x.s > 0)

  if (scored.length < limit) {
    const all = await store.loadAll()
    const seen = new Set(pool.map((i) => i.id))
    const extra = all.filter((i) => !seen.has(i.id))
    scored = scored.concat(extra.map((it) => ({ item: it, s: score(it) })).filter((x) => x.s > 0))
  }

  // 4) 过滤与排序
  const filtered = scored
    .filter(({ item }) => {
      if (!includeB2B && item.kind === 'b2b') return false
      if (item.onShelf === false) return false
      if (q.priceMax != null && item.price != null && item.price > q.priceMax) return false
      if (q.priceMin != null && item.price != null && item.price < q.priceMin) return false
      if (q.duration != null && item.durationDays) {
        // 时长允许 ±50% 容差
        if (item.durationDays < q.duration * 0.5 || item.durationDays > q.duration * 1.5) return false
      }
      return true
    })
    .sort((a, b) => {
      if (q.sort === 'cheap') return (a.item.price ?? Infinity) - (b.item.price ?? Infinity)
      if (q.sort === 'perday') {
        const pa = perDayOf(a.item) ?? Infinity
        const pb = perDayOf(b.item) ?? Infinity
        return pa - pb
      }
      if (q.sort === 'discount') {
        const da = discountOf(a.item) ?? Infinity
        const db = discountOf(b.item) ?? Infinity
        return da - db
      }
      return b.s - a.s
    })
    .slice(0, Math.max(1, limit))

  return filtered.map(({ item, s }) => ({
    ...item,
    score: Math.round(s * 100) / 100,
    discount: discountOf(item),
    perDay: perDayOf(item),
    saving: savingOf(item),
    label: '广告',
  }))
}

/** 单条打分 */
function scoreItem(item, q, interests) {
  if (item.onShelf === false) return 0
  let s = 0
  const title = norm(item.title)
  const cat = norm(item.category)

  // 品牌名必须出现在标题里，否则直接排除
  if (q.brands.length) {
    const hit = q.brands.some((b) => title.includes(norm(b)))
    if (!hit) return 0
    s += 100
  }

  // 标签命中
  for (const t of q.tags) {
    if ((item.tags || []).includes(t)) s += 20
    if (cat.includes(t)) s += 10
  }

  // 兴趣命中
  for (const t of interests) {
    if ((item.tags || []).includes(t)) s += 8
    if (cat.includes(t)) s += 4
  }

  // 剩余词出现在标题
  if (q.rest) {
    for (const token of q.rest.split(/\s+/).filter(Boolean)) {
      if (title.includes(token)) s += 15
      if (cat.includes(token)) s += 8
    }
  }

  // ---- 商品质量加分 ----
  // 1) 主推「会员 / VIP / 直充 / 兑换」类，排除红包/福袋/认证等低值商品
  if (/会员|vip|直充|兑换|年卡|月卡|季卡/i.test(title)) s += 30
  // 2) 排除明显不是目标商品的品类
  if (/福袋|红包封面|认证|接码|素材|教程|定制|代练|人情|互赞|刷/i.test(title)) s -= 60
  // 3) 有明确时长的更像正规会员
  if (item.durationDays && item.durationDays >= 7) s += 12
  // 4) 价格合理性：￥0.5 以下的多为体验券，降权
  if (item.price != null) {
    if (item.price < 0.5) s -= 25
    else if (item.price >= 1 && item.price <= 200) s += 10
  }

  // 基础权重（条目权重 + 分类权重）
  s += (item.weight ?? 0) * 0.3
  s += (item.catWeight ?? 0) * 0.5

  // 有折扣的轻微加分
  const d = discountOf(item)
  if (d != null) s += Math.max(0, (10 - d)) * 0.5

  return s
}
