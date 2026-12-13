// 发布前的规则闸门。
//
// 现场最贵的错误不是「发不出去」，是「发出去了但是错的」：类目猜到「电子资料」
// 却卖耳机、原价标 1 元售价 100、编辑已下架商品把它静默重新上架。
// 这里把能本地判断的都判一遍，返回**结构化 issue 列表**而不是抛第一个异常——
// 面板要一次把「还差什么」全摆出来，而不是让用户改一条跑一趟。
//
// 纯函数：不读库、不发网络、不写任何东西。

/** 标题兜底上限。正常路径应传权威值（平台 prepublish.check 的 maxTextLength）。 */
export const TITLE_MAX_FALLBACK = 30
/** 平台发布表单的硬上限（网页端描述框 0/1500）。 */
export const DESC_MAX_PUBLISH = 1500
/** 编辑已有商品时放宽：平台存的描述可能早就超 1500，沿用发布上限会卡死老商品。 */
export const DESC_MAX_EDIT = 5000
export const IMAGES_MAX = 9
export const IMAGES_MIN = 1

const MONEY = /^\d+(?:\.\d{1,2})?$/
const IMAGE_EXTS = /\.(png|jpe?g|webp)$/i

export function toYuan(value) {
  const n = Number(String(value ?? '').replace(/[^\d.]/g, ''))
  return Number.isFinite(n) ? n : 0
}

/**
 * @param {object} args
 * @param {object} args.draft           草稿行（item_drafts）
 * @param {string[]} [args.images]      本地图片路径（未给则读 draft.images）
 * @param {boolean} [args.editing]      是否编辑已存在商品（决定描述上限）
 * @param {number|null} [args.titleMax] 权威标题上限；取不到传 null
 * @param {object} [args.account]       { capabilityKnown, isFishShop, supportSku }
 * @returns {{ ok: boolean, blocking: Array, warning: Array }}
 */
export function preflightDraft({
  draft = {},
  images,
  editing = false,
  titleMax = null,
  account = {},
} = {}) {
  const blocking = []
  const warning = []
  const block = (code, message, fix = '') => blocking.push({ code, message, fix })
  const warn = (code, message, fix = '') => warning.push({ code, message, fix })

  // ---- 文案 ----
  const title = String(draft.title ?? '').trim()
  const desc = String(draft.desc ?? '')
  const max = Number(titleMax) > 0 ? Number(titleMax) : TITLE_MAX_FALLBACK
  if (!title) block('title.empty', '标题不能为空', 'title')
  else if (title.length > max) block('title.too_long', `标题 ${title.length} 字，上限 ${max} 字`, 'title')

  const descMax = editing ? DESC_MAX_EDIT : DESC_MAX_PUBLISH
  if (!desc.trim()) block('desc.empty', '描述不能为空', 'desc')
  else if (desc.length > descMax) block('desc.too_long', `描述 ${desc.length} 字，上限 ${descMax} 字`, 'desc')

  // ---- 图片 ----
  const list = Array.isArray(images) ? images : safeJson(draft.images, [])
  if (list.length < IMAGES_MIN) block('images.none', '至少需要一张图片', 'images')
  else if (list.length > IMAGES_MAX) block('images.too_many', `${list.length} 张图，最多 ${IMAGES_MAX} 张`, 'images')
  for (const p of list) {
    const path = String(p ?? '')
    if (!path) block('images.unreadable', '有一张图的路径是空的', 'images')
    else if (!IMAGE_EXTS.test(path)) block('images.unreadable', `不支持的图片格式：${path}`, 'images')
  }

  // ---- 价格 ----
  const priceRaw = String(draft.price ?? '').trim()
  const price = toYuan(priceRaw)
  const negotiable = price <= 0
  if (!priceRaw) block('price.empty', '价格不能为空（面议请填 0）', 'price')
  else if (!MONEY.test(priceRaw)) block('price.invalid', '价格必须是数字，最多两位小数', 'price')
  if (!negotiable) {
    const origRaw = String(draft.original_price ?? '').trim()
    if (origRaw) {
      if (!MONEY.test(origRaw)) block('price.original_invalid', '原价必须是数字，最多两位小数', 'original_price')
      else if (toYuan(origRaw) < price) {
        // 两家参考实现都漏了这条：原价低于售价发出去很难看。
        block('price.original_below', `原价 ¥${toYuan(origRaw)} 低于售价 ¥${price}`, 'original_price')
      }
    }
  }

  // ---- 分类：绝不静默兜底 ----
  if (!String(draft.cat_id ?? '').trim() || !String(draft.cat_name ?? '').trim()
    || !String(draft.channel_cat_id ?? '').trim()) {
    block('cat.unresolved', '商品分类还没确定', 'category')
  }

  // ---- 物流 ----
  const delivery = String(draft.delivery || '无需邮寄')
  if (delivery === '一口价') {
    const post = String(draft.post_price ?? '').trim()
    if (!post) block('delivery.post_missing', '一口价模式必须填写运费', 'post_price')
    else if (!MONEY.test(post) || toYuan(post) > 1000) block('delivery.post_invalid', '运费必须是 0–1000 元', 'post_price')
  }
  if (delivery === '运费模板' && account?.isFishShop === false) {
    block('delivery.template_unsupported', '当前账号不支持运费模板，请换一种发货方式', 'delivery')
  }

  // ---- 所在地 ----
  const loc = safeJson(draft.addr_json, {})
  if (loc && Object.keys(loc).length) {
    const gps = String(loc.gps || '')
    if (gps) {
      const [lat, lng] = gps.split(',').map((x) => Number(x))
      // gps 是「纬度,经度」——顺序反了在平台上会定位到海里。
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        block('location.invalid', '宝贝所在地坐标不合法', 'location')
      }
    }
  }

  // ---- 账号能力 ----
  if (account?.capabilityKnown === false) {
    block('capability.unknown', '账号发布能力还没确认（preget 失败）', 'retry-capability')
  }

  // ---- 不拦、但要说 ----
  const minPrice = Number(draft.min_price ?? 0)
  if (!minPrice) warn('trade.floor_missing', '没有设置议价底线，AI 会直接按买家说的价降', 'floor')
  if (!Number(draft.service_id ?? 0)) warn('service.unbound', '没有绑定客服，发布后买家问话没人回', 'service')
  if (!Number(draft.cardCount ?? 0)) warn('card.none', '没有配置卡券，下单后发不出货', 'cards')

  return { ok: blocking.length === 0, blocking, warning }
}

/** 缺项的人话说明，面板与工具共用。 */
export const PREFLIGHT_LABELS = {
  'title.empty': '标题为空',
  'title.too_long': '标题过长',
  'desc.empty': '描述为空',
  'desc.too_long': '描述过长',
  'images.none': '没有图片',
  'images.too_many': '图片过多',
  'images.unreadable': '图片文件不可用',
  'price.empty': '价格为空',
  'price.invalid': '价格格式错误',
  'price.original_invalid': '原价格式错误',
  'price.original_below': '原价低于售价',
  'cat.unresolved': '分类未确定',
  'delivery.post_missing': '一口价缺运费',
  'delivery.post_invalid': '运费不合法',
  'delivery.template_unsupported': '账号不支持运费模板',
  'location.invalid': '所在地不合法',
  'capability.unknown': '账号能力未确认',
  'trade.floor_missing': '没有议价底线',
  'service.unbound': '没有绑定客服',
  'card.none': '没有配置卡券',
}

function safeJson(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback
  if (typeof value !== 'string') return value
  try {
    const parsed = JSON.parse(value)
    return parsed ?? fallback
  } catch {
    return fallback
  }
}

/**
 * 平台服务费与到手价。费率**不写死**：优先用账套返回的 percent，
 * 读不到才退回 0.6%（抓包 preget.commissionConfig 的默认值）。
 */
export function estimateFee({ price, postage = 0, percent = 0.006, maxCommission = 60 } = {}) {
  const amount = Math.max(0, toYuan(price) + toYuan(postage))
  const rate = Number(percent) > 0 ? Number(percent) : 0.006
  const cap = Number(maxCommission) > 0 ? Number(maxCommission) : 60
  const fee = Math.min(amount * rate, cap)
  return {
    amount: round2(amount),
    rate,
    fee: round2(fee),
    net: round2(amount - fee),
  }
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100
}
