/**
 * vyra-cardshop-ad · 列式编解码（浏览器兼容版）
 *
 * 移植自 vyra-free-model-skill 的 compact.mjs，去掉 Node 专属依赖
 * （fs / zlib），改成纯数据变换，供浏览器端直接使用。
 * gzip 解压由调用方负责（分片在网络层用 Content-Encoding，或由宿主注入 DecompressionStream）。
 *
 * 两种磁盘形状：
 *  - 单文件列式（decodeColumnar）：远端 /promo/catalog.json 与本地缓存
 *    列名：id, t(标题), c(分类下标), p(价格), f(面值), d(天数), m(标签位掩码), w(权重), s(在售)
 *    金额存 0.000001 元整数，权重存 0.1 精度
 *  - 分类分片（decodeShard）：内置目录按分类切片，只加载查询需要的分类
 */

export const COMPACT_VERSION = 2
export const PRICE_SCALE = 1000000 // 0.000001 元
export const WEIGHT_SCALE = 10 // 0.1 权重

export const DEFAULT_META = Object.freeze({
  text: '数字权益卡券，规格、价格与库存以商城页面为准。',
  cta: '去看看',
  priceNote: '价格与库存以商城页面为准',
  urlPrefix: 'https://cardshop.im01.cn/inside/buyGoods?goodId=',
  urlFallback: 'https://cardshop.im01.cn/inside/goodsList',
})

const str = (value, max = 400) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
const num = (value) => {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
}
const metaOf = (defaults) => ({ ...DEFAULT_META, ...(defaults && typeof defaults === 'object' ? defaults : {}) })

/** 从商品标题猜时长：'1个月' / '7天' / '年卡' → 天数，猜不到返回 null */
export function parseDurationDays(title) {
  const text = String(title ?? '').toLowerCase().replace(/\s+/g, '')
  if (text === '') return null
  if (/左右完成|天后到|天到账|天发货/.test(text)) return null
  let m = text.match(/(\d+(?:\.\d+)?)(?:个)?月/)
  if (m) {
    const months = Number(m[1])
    if (months === 12) return 365
    if (months === 24) return 730
    const days = Math.round(months * 30)
    return days > 0 ? days : null
  }
  m = text.match(/(\d+(?:\.\d+)?)年/)
  if (m) {
    const days = Math.round(Number(m[1]) * 365)
    return days > 0 ? days : null
  }
  m = text.match(/(\d+)周/)
  if (m) return Number(m[1]) > 0 ? Number(m[1]) * 7 : null
  m = text.match(/(\d+)(?:天|日)/)
  if (m) return Number(m[1]) > 0 ? Number(m[1]) : null
  if (/半年/.test(text)) return 180
  if (/年卡|一年|包年/.test(text)) return 365
  if (/季卡|季度|一季/.test(text)) return 90
  if (/月卡|一个月|包月/.test(text)) return 30
  if (/周卡|一周|包周/.test(text)) return 7
  return null
}

function safeUrl(url, fallback) {
  const raw = str(url, 300)
  return raw !== '' && /^https?:\/\//i.test(raw) ? raw : fallback
}

/** 把一条完整条目规范化（列表式目录用） */
function fullItem(raw, source, defaults) {
  const id = str(raw?.id, 80)
  const title = str(raw?.title, 80)
  if (id === '' || title === '') return null
  const tags = Array.isArray(raw?.tags)
    ? [...new Set(raw.tags.map((t) => str(t, 24).toLowerCase()).filter(Boolean))]
    : []
  return {
    id,
    kind: raw?.kind === 'b2b' ? 'b2b' : 'c2c',
    category: str(raw?.category, 30) || '数字权益',
    title,
    text: str(raw?.text, 240) || defaults.text,
    cta: str(raw?.cta, 12) || defaults.cta,
    url: safeUrl(raw?.url, defaults.urlFallback),
    tags,
    faceValue: num(raw?.faceValue),
    price: num(raw?.price),
    durationDays:
      Number.isFinite(Number(raw?.durationDays)) && Number(raw?.durationDays) > 0
        ? Math.floor(Number(raw.durationDays))
        : null,
    weight: Number.isFinite(Number(raw?.weight)) ? Math.max(0, Math.min(100, Number(raw.weight))) : 5,
    priceNote: str(raw?.priceNote, 60) || defaults.priceNote,
    onShelf: raw?.onShelf !== false && Number(raw?.status ?? 1) !== 0,
    source: str(raw?.source, 20) || source || undefined,
  }
}

/**
 * 解码单文件列式目录（远端 / 缓存形状）。
 * 输入不合规时抛错，由调用方降级。
 */
export function decodeColumnar(payload, { source } = {}) {
  if (!payload || payload.v !== COMPACT_VERSION || !Array.isArray(payload.id) || !Array.isArray(payload.t)) {
    throw new Error('不是压缩列式目录（v2）')
  }
  const defaults = metaOf(payload.defaults)
  const tagsDict = Array.isArray(payload.tags) ? payload.tags : []
  const cats = Array.isArray(payload.cats) ? payload.cats : []
  const src = source ?? (str(payload.source, 40) || 'remote')
  const cell = (name, i) => (Array.isArray(payload[name]) ? payload[name][i] : 0)
  const sCol = Array.isArray(payload.s) ? payload.s : null
  const items = []
  const n = payload.id.length
  for (let i = 0; i < n; i += 1) {
    const id = str(payload.id[i], 80)
    const title = str(payload.t[i], 80)
    if (id === '' || title === '') continue
    const cat = cats[Number(cell('c', i))] ?? {}
    const category = str(cat.n, 30) || '数字权益'
    const priceRaw = Number(cell('p', i))
    const faceRaw = Number(cell('f', i))
    const daysRaw = Number(cell('d', i))
    const mask = Number(cell('m', i)) >>> 0
    const weightRaw = Number(cell('w', i))
    const tags = []
    for (let bit = 0; bit < tagsDict.length; bit += 1) {
      if ((mask & (1 << bit)) !== 0) tags.push(tagsDict[bit])
    }
    const gid = id.startsWith('cv:') ? id.slice(3) : ''
    items.push({
      id,
      kind: 'c2c',
      category,
      title,
      text: defaults.text,
      cta: defaults.cta,
      url: gid !== '' ? `${defaults.urlPrefix}${encodeURIComponent(gid)}` : defaults.urlFallback,
      tags,
      faceValue: faceRaw > 0 ? faceRaw / PRICE_SCALE : null,
      price: priceRaw > 0 ? priceRaw / PRICE_SCALE : null,
      durationDays: daysRaw > 0 ? Math.floor(daysRaw) : null,
      weight: Number.isFinite(weightRaw) ? weightRaw / WEIGHT_SCALE : 5,
      priceNote: defaults.priceNote,
      onShelf: sCol ? Number(sCol[i] ?? 1) !== 0 : true,
      source: src,
    })
  }
  for (const raw of Array.isArray(payload.b2b) ? payload.b2b : []) {
    const item = fullItem(raw, src, defaults)
    if (item) items.push(item)
  }
  return items
}

/**
 * 解码单个分类分片。
 * shard 形状：{ gid[], t[], p[], f[], d[], m[], w[], s[] }
 */
export function decodeShard(shard, { category = '数字权益', tagsDict = [], defaults = {}, source = 'bundled' } = {}) {
  if (!shard || !Array.isArray(shard.gid)) return []
  const meta = metaOf(defaults)
  const tags = Array.isArray(tagsDict) ? tagsDict : []
  const sCol = Array.isArray(shard.s) ? shard.s : null
  const items = []
  for (let i = 0; i < shard.gid.length; i += 1) {
    const title = str(shard.t?.[i], 80)
    const gid = Number(shard.gid[i])
    if (title === '' || !Number.isFinite(gid)) continue
    const mask = Number(shard.m?.[i]) >>> 0
    const itemTags = []
    for (let bit = 0; bit < tags.length; bit += 1) {
      if ((mask & (1 << bit)) !== 0) itemTags.push(tags[bit])
    }
    const priceRaw = Number(shard.p?.[i] ?? 0)
    const faceRaw = Number(shard.f?.[i] ?? 0)
    const daysRaw = Number(shard.d?.[i] ?? 0)
    const weightRaw = Number(shard.w?.[i] ?? 50)
    items.push({
      id: `cv:${gid}`,
      kind: 'c2c',
      category,
      title,
      text: meta.text,
      cta: meta.cta,
      url: `${meta.urlPrefix}${encodeURIComponent(String(gid))}`,
      tags: itemTags,
      faceValue: faceRaw > 0 ? faceRaw / PRICE_SCALE : null,
      price: priceRaw > 0 ? priceRaw / PRICE_SCALE : null,
      durationDays: daysRaw > 0 ? Math.floor(daysRaw) : null,
      weight: Number.isFinite(weightRaw) ? weightRaw / WEIGHT_SCALE : 5,
      priceNote: meta.priceNote,
      onShelf: sCol ? Number(sCol[i] ?? 1) !== 0 : true,
      source,
    })
  }
  return items
}

/**
 * 把 gzip 字节解成对象。
 * 浏览器用 DecompressionStream（Chrome 80+ / Safari 16.4+），不可用时返回 null 由调用方降级。
 */
export async function gunzipToJson(bytes) {
  if (!bytes) return null
  try {
    if (typeof DecompressionStream === 'undefined') return null
    const ds = new DecompressionStream('gzip')
    const stream = new Blob([bytes]).stream().pipeThrough(ds)
    const text = await new Response(stream).text()
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** 价格 → 展示文案 */
export function formatPrice(price) {
  if (!Number.isFinite(price) || price <= 0) return ''
  if (price < 0.01) return `¥${price.toFixed(4)}`
  if (price < 1) return `¥${price.toFixed(2)}`
  if (price < 100) return `¥${price.toFixed(2).replace(/\.?0+$/, '')}`
  return `¥${Math.round(price)}`
}

/** 时长 → 展示文案 */
export function formatDuration(days) {
  if (!Number.isFinite(days) || days <= 0) return ''
  if (days % 365 === 0) return `${days / 365} 年`
  if (days >= 300 && days < 400) return '1 年'
  if (days % 30 === 0) return `${days / 30} 个月`
  if (days % 7 === 0) return `${days / 7} 周`
  return `${days} 天`
}
