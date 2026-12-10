// 价格的硬底线。
//
// prompt 里写「不要低于底线」是没有约束力的：模型看得到那个数字，照样可能
// 回一句「给你 80 吧」。所以真正的底线必须在**输出侧**校验——这是唯一能防住
// 「AI 自作主张让价」的地方。
//
// 纯函数，不依赖 IO。

const RANGE = /(?:¥|￥)\s*(\d+(?:\.\d+)?)(?:\s*[-~～至到]\s*(?:¥|￥)\s*(\d+(?:\.\d+)?))?|(\d+(?:\.\d+)?)\s*(?:元|块)(?:\s*[-~～至到]\s*(\d+(?:\.\d+)?)\s*(?:元|块))?/g

// 「85」「最低 85」这种没有 ¥ 也没有「元/块」的数字：价格语境下同样是报价，
// 中文口语里最常见（「给你 85」）。只在该数字**紧挨价格语气词**时才算，
// 以免把「3 天发货」「2 份」当成价格。
const BARE_IN_PRICE_CONTEXT = /(?:最低|给你|给你算|就算|便宜|少|让|去|减|¥|￥)\s*(\d+(?:\.\d+)?)(?!\s*(?:天|小时|分钟|份|个|张|条|m|g|kg|cm|mm|寸|码|%))/g

/** 紧贴数字前面的「原价/标价/定价/售价」这类词：提到它不算报价。 */
const ORIGINAL_HINTS = ['原价', '标价', '定价', '官方价', '市场价', '京东', '淘宝', '官网']
/** 提到数字前面出现这些词，说明是在说「已付/订单金额」，也不是在让价。 */
const NEUTRAL_HINTS = ['已支付', '已付', '付款', '拍了', '订单金额', '余额']

function contextBefore(text, index, span = 8) {
  return text.slice(Math.max(0, index - span), index)
}

function roleOf(before) {
  if (ORIGINAL_HINTS.some((word) => before.includes(word))) return 'original'
  if (NEUTRAL_HINTS.some((word) => before.includes(word))) return 'neutral'
  return 'quote'
}

/**
 * 抽出一段文本里所有「涉及钱」的数字，并标注每个数字的角色。
 *
 * role：
 *   quote    —— 我们给出的价/让价，低于底线即违规
 *   original —— 原价/标价/参考价，比底线低不算违规（「原价 100，现在 90」）
 *   neutral  —— 已支付/订单金额之类的陈述，不算报价
 *
 * @param {string} text
 * @returns {Array<{ amount: number, role: string, raw: string }>}
 */
export function extractAmounts(text) {
  const body = String(text ?? '')
  const out = []
  RANGE.lastIndex = 0
  let match
  while ((match = RANGE.exec(body)) !== null) {
    const raw = match[0]
    const before = contextBefore(body, match.index)
    const role = roleOf(before)
    const nums = [match[1], match[2], match[3], match[4]]
      .filter((value) => value !== undefined && value !== null && value !== '')
      .map(Number)
      .filter((value) => Number.isFinite(value))
    if (!nums.length) continue
    // 区间「80-90」取更低的那个判：卖家用区间时，最低那个才是真实让步。
    const amount = Math.min(...nums)
    out.push({ amount, role, raw })
  }
  // 没有单位、但明显处在价格语境里的裸数字（「最低 85」「给你 85」）。
  BARE_IN_PRICE_CONTEXT.lastIndex = 0
  while ((match = BARE_IN_PRICE_CONTEXT.exec(body)) !== null) {
    const amount = Number(match[1])
    if (!Number.isFinite(amount)) continue
    // 已经作为带单位/带 ¥ 的报价被抽过的位置就不重复算。
    if (out.some((item) => item.raw.includes(match[1]) && item.amount === amount)) continue
    out.push({ amount, role: 'quote', raw: match[1] })
  }
  return out
}

/**
 * 这轮回复有没有击穿底线。
 *
 * @param {string} text 准备发给买家的回复
 * @param {{ minPrice?: number }} options minPrice <= 0 表示没设底线，一律放行
 * @returns {{ ok: boolean, hits: Array<{ amount: number, role: string, raw: string }> }}
 */
export function checkPriceFloor(text, { minPrice = 0 } = {}) {
  const floor = Number(minPrice)
  if (!Number.isFinite(floor) || floor <= 0) return { ok: true, hits: [] }
  const hits = extractAmounts(text).filter((item) => item.role === 'quote' && item.amount < floor)
  return { ok: hits.length === 0, hits }
}

/** 把违规的数字拼成给模型看的一句纠正提示。 */
export function priceCorrectionPrompt(hits, minPrice) {
  const amounts = [...new Set((hits || []).map((hit) => String(hit.raw).trim()).filter(Boolean))]
  return `你刚才的回复里出现了 ${amounts.join('、')}，低于本商品底线 ¥${minPrice}。请改写：不得低于 ¥${minPrice}，也不要暗示可以再降。`
}
