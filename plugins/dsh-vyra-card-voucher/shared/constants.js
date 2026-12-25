// 领域常量与公式（纯函数，无 IO）。host 与 client 共用同一套口径。
//
// 为什么单独放：售价/利润公式此前在 views/client.js 和 controllers/publisher.js
// 各写了一份，出现「站内价 − 拿货价」当利润的算错事故（已修）。现在唯一来源是这里。

export const API_VERSION = '3.0'
export const DEFAULT_API_BASE = 'https://cardshop.im01.cn'

export const ORDER_STATES = ['new', 'waiting', 'ordering', 'delivering', 'delivered', 'blocked', 'failed', 'refunded', 'cancelled']
export const DRAFT_STATUSES = ['draft', 'blocked', 'publishing', 'published', 'failed']

export const DEFAULT_MARKUP_RATE = 20
export const DEFAULT_MARKUP_FIXED = 0
export const DEFAULT_TEMPLATE = '卡号：{card_no}\n卡密：{card_pwd}'
/** 草稿/绑定级发货模板默认值：卡号/卡密占位符 + 商品详情（使用说明）占位符，可在编辑器里改。 */
export const DEFAULT_DELIVERY_TEMPLATE = '卡号：{card_no}\n卡密：{card_pwd}\n\n{goods_detail}'
export const DEFAULT_POLL_SECONDS = 60
export const DEFAULT_MAX_ORDERS_PER_TICK = 10

/** 卡易信商品类型：1 卡券（下单返回卡密）/ 3 直充（下单只回充值结果，无卡密）。 */
export const GOODS_TYPE_TEXT = { 1: '卡券', 3: '直充' }
/** 卡易信商品状态（API 3.0 goods.status / 调价页 State 归一）：1 在售 / 0 已下架 / 2 暂停 / 3 禁售；4 为本地推导：列表消失或详情返回「商品不存在」。 */
export const GOODS_STATE_TEXT = { 1: '在售', 0: '已下架', 2: '暂停', 3: '禁售', 4: '禁售/已删除' }

/** 卡易信对已删除/禁售隐藏商品时常见的返回文案（详情 1001 商品不存在、列表 1001 无商品数据）。 */
export function isUpstreamMissingError(err) {
  const s = String(err?.message || err || '')
  return /商品不存在|无商品数据|goods not found|does not exist/i.test(s)
}
/** 闲鱼发布可选的运费方式（与 worker.py publish 的 delivery 分支一一对应）。 */
export const DELIVERY_OPTIONS = ['无需邮寄', '包邮', '按距离计费', '一口价', '运费模板']
/** 定时同步（上游→本地）与自动改价（本地→闲鱼）默认值。自动改价默认关（会真实改闲鱼价）。 */
export const DEFAULT_AUTO_PRICE_SYNC = false
export const DEFAULT_PRICE_MIN_DIFF = 0
/** 定价策略：拿货价变动阈值（%）、最低利润（元）、最低毛利率（%）。 */
export const DEFAULT_COST_CHANGE_MIN_PCT = 1
export const DEFAULT_MIN_PROFIT = 0
export const DEFAULT_MIN_MARGIN_PCT = 0
/** 上游「调价信息」自动拉取间隔（秒，0=关，最小 60）。 */
export const DEFAULT_ADJUST_SYNC_SECONDS = 0
/** 商品状态一致性检测间隔（秒，0=关，默认 600=10 分钟）。 */
export const DEFAULT_STATUS_CHECK_SECONDS = 600
/** 状态异常时是否弹桌面系统通知（浏览器 Notification；面板内通知中心始终记录）。 */
export const DEFAULT_NOTIFY_DESKTOP = true
/** 下单后延迟发货（分钟，0=立即；从闲鱼下单时间起算，等待期间不采购卡密）。 */
export const DEFAULT_DELIVERY_DELAY_MINUTES = 0
export const MAX_DELIVERY_DELAY_MINUTES = 10080
/** 收到订单后是否通过闲鱼 IM 通知买家。默认关，避免未确认话术前自动发消息。 */
export const DEFAULT_ORDER_NOTIFY_ENABLED = false
export const DEFAULT_ORDER_NOTIFY_TEMPLATE = '亲，已收到您的订单 {order_no}（{goods_name}），我们会{delay_text}为您发货，请稍候～'
/** 卡券商城默认注册/登录入口。 */
export const CARDSHOP_SITE_URL = 'https://cardshop.im01.cn'

/**
 * 分段加价模板（按拿货价区间选费率）。默认六段与卡易信后台「加价模板」一一对应：
 *   472 分段1·超低价 50%（< ¥1）、473 分段2·低价 15%（¥1–5）、474 分段3·中低 10%（¥5–20）、
 *   475 分段4·中 8%（¥20–50）、476 分段5·中高 6%（¥50–100）、477 分段6·高价 5%（¥100+）。
 * 区间边界约定：左闭右开 [minCost, maxCost)，最后一段 maxCost=null 表示无上限。
 * 成本恰好为 1 / 5 / 20 / 50 / 100 时落入下一段（与「¥1–5」「¥100+」的写法一致）。
 */
export const DEFAULT_MARKUP_MODE = 'tiered'
export const DEFAULT_MARKUP_TIERS = [
  { templateId: 472, name: '分段1·超低价', rate: 50, minCost: 0, maxCost: 1 },
  { templateId: 473, name: '分段2·低价', rate: 15, minCost: 1, maxCost: 5 },
  { templateId: 474, name: '分段3·中低', rate: 10, minCost: 5, maxCost: 20 },
  { templateId: 475, name: '分段4·中', rate: 8, minCost: 20, maxCost: 50 },
  { templateId: 476, name: '分段5·中高', rate: 6, minCost: 50, maxCost: 100 },
  { templateId: 477, name: '分段6·高价', rate: 5, minCost: 100, maxCost: null },
]

/**
 * 推荐策略（面板「填入推荐值」与服务端默认建议）：
 * - 分段模板见 DEFAULT_MARKUP_TIERS；
 * - 拿货价变动 ≥ 3% 且 建议售价与当前售价差额 ≥ ¥0.10 才改闲鱼价（过滤上游小幅调价噪声）；
 * - 最低单件利润 ¥0.10、最低毛利率 3% 兜底（3% 低于最低档费率 5%，不覆盖分段模板）；
 * - 上游调价 900s 拉一次、状态一致性 600s 查一次；状态异常默认自动下架闲鱼并通知；
 * - 自动改价 autoPriceSync 先保持关闭：先看「改价预览」确认几天，再打开自动执行。
 */
export const RECOMMENDED_POLICY = {
  markupMode: DEFAULT_MARKUP_MODE,
  costChangeMinPct: 3,
  autoPriceMinDiff: 0.1,
  minProfit: 0.1,
  minMarginPct: 3,
  adjustSyncSeconds: 900,
  syncSeconds: 0,
  statusCheckSeconds: DEFAULT_STATUS_CHECK_SECONDS,
  autoOffline: true,
  autoPriceSync: false,
  notifyDesktop: DEFAULT_NOTIFY_DESKTOP,
}
/** 列表分页：默认 20 条/页，可选 20 / 50 / 100。 */
export const DEFAULT_PAGE_SIZE = 20
export const PAGE_SIZES = [20, 50, 100]

/**
 * 多规格：把「规格名: 值1, 值2」文本解析成 specs，并生成规格组合（笛卡尔积）。
 * 返回 { specs, combos }；specs = [{ name, values: string[] }]，combos = [{ specs: {name:value} }]。
 * 空文本 → { specs: [], combos: [] }（单规格）。
 */
export function parseSpecText(text) {
  const specs = []
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const idx = line.search(/[:：]/)
    if (idx <= 0) throw new Error(`规格格式应为「规格名: 值1, 值2」：${line}`)
    const name = line.slice(0, idx).trim()
    const values = line.slice(idx + 1).split(/[,，、]/).map((s) => s.trim()).filter(Boolean)
    if (!name) throw new Error(`规格名不能为空：${line}`)
    if (!values.length) throw new Error(`规格「${name}」至少要有一个值`)
    if (specs.some((s) => s.name === name)) throw new Error(`规格名重复：${name}`)
    specs.push({ name, values })
  }
  let combos = [{}]
  for (const sp of specs) {
    const next = []
    for (const combo of combos) for (const v of sp.values) next.push({ ...combo, [sp.name]: v })
    combos = next
  }
  if (combos.length > 100) throw new Error(`规格组合过多（${combos.length} 个，上限 100）`)
  return { specs, combos: combos.map((c) => ({ specs: c })) }
}

/** 规格组合的稳定 key（用于编辑时保留已有 skuRows 的价格/库存）。 */
export function comboKey(names, values) {
  return (names || []).map((n) => `${n}=${values?.[n] ?? ''}`).join('|')
}

export const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100

/** 规范化分段模板（兼容 DB 字段 template_id/min_cost/max_cost 与 JS 字段 templateId/minCost/maxCost）。 */
export function normalizeMarkupTiers(tiers) {
  const list = Array.isArray(tiers) ? tiers : []
  return list.map((t, i) => {
    const rawMax = t?.maxCost ?? t?.max_cost ?? t?.max
    const maxCost = rawMax === null || rawMax === undefined || rawMax === '' ? null : Number(rawMax)
    return {
      templateId: Number(t?.templateId ?? t?.template_id ?? t?.id ?? 0) || 0,
      name: String(t?.name || `分段${i + 1}`),
      rate: Number(t?.rate) || 0,
      minCost: Number(t?.minCost ?? t?.min_cost ?? t?.min) || 0,
      maxCost: maxCost === null || Number.isNaN(maxCost) ? null : maxCost,
    }
  }).filter((t) => t.rate >= 0 && t.minCost >= 0 && (t.maxCost === null || t.maxCost > t.minCost)).sort((a, b) => a.minCost - b.minCost)
}

/** 按拿货价找到命中的分段模板（左闭右开）；markupMode='flat' 或无有效模板时返回 null（走统一加价率）。 */
export function markupTierFor(cost, settings = {}) {
  if (settings && settings.markupMode === 'flat') return null
  const tiers = normalizeMarkupTiers(settings && settings.markupTiers)
  if (!tiers.length) return null
  const c = Number(cost) || 0
  const hit = tiers.find((t) => c >= t.minCost && (t.maxCost === null || c < t.maxCost))
  if (hit) return hit
  return c < tiers[0].minCost ? tiers[0] : tiers[tiers.length - 1]
}

/**
 * 闲鱼售价：
 * - 分段模板模式（默认，settings.markupTiers 有值且 markupMode !== 'flat'）：拿货价 × (1 + 命中分段费率%) + 固定加价；
 * - 统一加价率模式（markupMode='flat' 或未提供模板）：拿货价 × (1 + markupRate%) + 固定加价。
 */
export function priceFor(stockPrice, settings = {}) {
  const cost = Number(stockPrice) || 0
  const fixed = Number(settings.markupFixed) || 0
  const tier = markupTierFor(cost, settings)
  const rate = tier ? Number(tier.rate) || 0 : (Number(settings.markupRate) || 0)
  return round2(cost * (1 + rate / 100) + fixed)
}

/** 单笔利润 = 成交额 − 拿货价 × 数量 */
export function profitFor(amount, stockPrice, quantity = 1) {
  return round2(Number(amount) - Number(stockPrice) * Math.max(1, Number(quantity) || 1))
}

/** 最低售价（保底）= max(拿货价 + 最低利润元, 拿货价 × (1 + 最低毛利率%)) */
export function floorPrice(cost, settings = {}) {
  const c = Number(cost) || 0
  const minProfit = Number(settings.minProfit) || 0
  const minMargin = Number(settings.minMarginPct) || 0
  return round2(Math.max(c + minProfit, c * (1 + minMargin / 100)))
}

/**
 * 建议售价 = max(priceFor(拿货价), 最低售价保底)。
 * 在价区模板/统一加价的基础上加入「最低利润 / 最低毛利率」约束。
 */
export function suggestedPrice(stockPrice, settings = {}) {
  return round2(Math.max(priceFor(stockPrice, settings), floorPrice(stockPrice, settings)))
}

/** 定价解释（面板试算/调价记录用）：返回命中分段、费率、公式价、保底价、建议售价。 */
export function pricingExplain(stockPrice, settings = {}) {
  const cost = Number(stockPrice) || 0
  const tier = markupTierFor(cost, settings)
  const rate = tier ? tier.rate : (Number(settings.markupRate) || 0)
  const fixed = Number(settings.markupFixed) || 0
  return {
    cost,
    mode: tier ? 'tiered' : 'flat',
    tier: tier ? { templateId: tier.templateId, name: tier.name, rate: tier.rate, minCost: tier.minCost, maxCost: tier.maxCost } : null,
    rate,
    fixed,
    formulaPrice: priceFor(cost, settings),
    floorPrice: floorPrice(cost, settings),
    suggestedPrice: suggestedPrice(cost, settings),
  }
}

/**
 * 定价策略判定：不是上游每次调价都改闲鱼价，要同时满足
 *   1) 拿货价变动幅度 ≥ costChangeMinPct（%）
 *   2) 建议售价与当前闲鱼售价差额 ≥ autoPriceMinDiff（元）
 *   3) 建议售价 ≥ 成本 + 最低利润 且 ≥ 成本 × (1 + 最低毛利率%)（由 suggestedPrice 保底保证）
 * 返回 { action: 'apply'|'skip', reason, oldCost, newCost, delta, deltaPct, oldSale, newSale, saleDiff, profit, profitRate }。
 */
export function evaluatePriceChange({ oldCost, newCost, oldSale, settings = {} } = {}) {
  const oc = Number(oldCost) || 0
  const nc = Number(newCost) || 0
  const os = Number(oldSale) || 0
  const delta = round2(nc - oc)
  const deltaPct = oc > 0 ? round2((delta / oc) * 100) : (nc > 0 ? 100 : 0)
  const minPct = Number(settings.costChangeMinPct ?? DEFAULT_COST_CHANGE_MIN_PCT) || 0
  const minDiff = Number(settings.autoPriceMinDiff ?? DEFAULT_PRICE_MIN_DIFF) || 0
  const newSale = suggestedPrice(nc, settings)
  const tier = markupTierFor(nc, settings)
  const tierText = tier ? `（${tier.name} ${tier.rate}%）` : '（统一加价）'
  const saleDiff = round2(newSale - os)
  const profit = round2(newSale - nc)
  const profitRate = newSale > 0 ? round2((profit / newSale) * 100) : 0
  let action = 'apply'
  let reason = `拿货价变动 ${deltaPct}%，建议售价 ${saleDiff >= 0 ? '+' : ''}${saleDiff} 元${tierText}`
  if (!(nc > 0)) {
    action = 'skip'; reason = '拿货价无效（≤0）'
  } else if (Math.abs(deltaPct) < minPct) {
    action = 'skip'; reason = `拿货价变动 ${deltaPct}% 未达阈值 ${minPct}%`
  } else if (Math.abs(saleDiff) < minDiff) {
    action = 'skip'; reason = `售价变动 ${saleDiff} 元 未达最小价差 ${minDiff} 元`
  } else if (Math.abs(saleDiff) < 0.005) {
    action = 'skip'; reason = '建议售价与当前售价一致'
  }
  return { action, reason, oldCost: oc, newCost: nc, delta, deltaPct, oldSale: os, newSale, saleDiff, profit, profitRate, tier: tier ? tier.name : '', markupRate: tier ? tier.rate : (Number(settings.markupRate) || 0) }
}
