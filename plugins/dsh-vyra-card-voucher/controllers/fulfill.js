// 自动发货编排：待发货订单 → 绑定 → 卡密（缺则下单）→ 发送 → 确认 → 记利润。
//
// 铁律：
//   1. 卡密为空绝不发送/确认；
//   2. 同一闲鱼订单只下一次卡券站单（outerNumber=order_no 唯一，重复则回查）；
//   3. 任何失败都留痕（voucher_orders.error + voucher_events），不静默吞。
import { formatCards } from '../models/store.js'
import {
  profitFor, DEFAULT_DELIVERY_DELAY_MINUTES, MAX_DELIVERY_DELAY_MINUTES, DEFAULT_ORDER_NOTIFY_TEMPLATE,
} from '../shared/constants.js'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 上游商品详情里的使用说明是富文本 HTML，转成适合闲鱼聊天发送的纯文本（保留换行与链接）。 */
export function htmlToText(html) {
  let s = String(html || '')
    .replace(/\r\n?/g, '\n')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
  s = s.replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, label) => {
    const text = String(label || '').replace(/<[^>]+>/g, '').trim()
    return text && text !== href ? `${text} ${href}` : String(href || '').trim()
  })
  s = s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
  return s
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** 从上游 goods/getDetail 提取使用说明：goodsDetail 为主，附带 buyNotice / goodsDescribe（去重）。 */
export function usageFromGoods(goods) {
  const g = goods || {}
  const parts = []
  for (const raw of [g.goodsDetail, g.goodsDescribe, g.buyNotice]) {
    const text = htmlToText(raw)
    if (text && !parts.includes(text)) parts.push(text)
  }
  return parts.join('\n\n').slice(0, 4000)
}

/** 解析闲鱼订单时间（兼容 "YYYY-MM-DD HH:mm:ss"、ISO、秒/毫秒时间戳）。 */
export function parseOrderTimeMs(raw) {
  const s = String(raw || '').trim()
  if (!s) return 0
  if (/^\d{10,13}$/.test(s)) {
    const n = Number(s)
    return n < 1e12 ? n * 1000 : n
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(s)
  if (m && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) {
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] || 0)).getTime()
  }
  const t = Date.parse(s)
  return Number.isFinite(t) ? t : 0
}

function localDateTime(ms) {
  const d = new Date(ms)
  const p = (x) => String(x).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

/** 从列表项或 order-detail 返回里取闲鱼下单时间（用于按真实下单时间计算延迟发货）。 */
export function extractOrderTime(order) {
  const o = order?.order || order || {}
  const fromInfo = Array.isArray(o.orderInfoList)
    ? (o.orderInfoList.find((x) => /下单时间/.test(String(x?.title || '')))?.value || '')
    : ''
  return o.commonInfo?.createTime || o.createTime || o.create_time || o.order_time || o.orderTime
    || fromInfo || o.created_at || o.createdAt || ''
}

/** 延迟发货的人类可读文案：0 → “立即”，5 → “在 5 分钟内”。 */
export function delayNoticeText(minutes) {
  const m = Math.max(0, Math.min(MAX_DELIVERY_DELAY_MINUTES, Math.round(Number(minutes) || 0)))
  if (!m) return '立即'
  if (m < 60) return `在 ${m} 分钟内`
  const h = Math.floor(m / 60)
  const rest = m % 60
  return rest ? `在 ${h} 小时 ${rest} 分钟内` : `在 ${h} 小时内`
}

/** 渲染“订单已收到”IM 通知模板；未知占位符原样保留，漏填的已知占位符为空。 */
export function renderOrderNotify(template, vars = {}) {
  const minutes = Math.max(0, Math.min(MAX_DELIVERY_DELAY_MINUTES, Math.round(Number(vars.delay_minutes) || 0)))
  const map = {
    order_no: vars.order_no || '',
    order_id: vars.order_no || '',
    item_id: vars.item_id || '',
    buyer: vars.buyer || '',
    goods_name: vars.goods_name || '',
    quantity: vars.quantity ?? 1,
    amount: vars.amount ?? 0,
    delay_minutes: minutes,
    delay_text: vars.delay_text || delayNoticeText(minutes),
  }
  const source = String(template || DEFAULT_ORDER_NOTIFY_TEMPLATE)
  return source
    .replace(/\{(\w+)\}/g, (raw, key) => (Object.prototype.hasOwnProperty.call(map, key) ? String(map[key] ?? '') : raw))
    .trim()
    .slice(0, 1000)
}

function cardListText(cards, opts) {
  const text = formatCards(cards, opts)
  if (!text || !text.trim()) throw new Error('empty_cards')
  return text
}

/** cli.send 返回值里挑出服务端拒收原因（code=200 但被限流/风控拦下，买家并没有收到）。 */
function sendRejectOf(sent) {
  const list = Array.isArray(sent?.results) ? sent.results : (sent ? [sent] : [])
  for (const item of list) {
    const ack = item?.ack || item
    if (!ack) continue
    if (ack.flow) return 'flow_controlled'
    if (ack.reject) return String(ack.reject)
  }
  return ''
}

/** 确认发货：worker 在业务失败时可能返回 {ok:false} 而不抛错，必须显式校验。 */
async function confirmOrThrow(cli, orderNo) {
  const res = await cli.confirm(orderNo)
  if (res && res.ok === false) throw new Error(res.message || 'confirm rejected')
  return res
}

export function createFulfill({ store, shop, cli, cfg = {}, logger = () => {}, getAccount = () => '', accountId = '' }) {
  const log = (m) => { try { logger(m) } catch { /* 日志失败不影响 */ } }
  // shop 可能是实例，也可能是工厂（index 传 getShop：每次按最新设置重建客户端）。
  const shopOf = () => (typeof shop === 'function' ? shop() : shop)
  let ticking = false
  let currentAccount = String(accountId || '')
  const tickBackoff = new Map()
  const account = () => String(getAccount() || currentAccount || '')

  async function ensureCards(order, binding) {
    const existing = store.getOrder(order.order_no)
    if (existing?.cards_json) {
      try {
        const cards = JSON.parse(existing.cards_json)
        if (Array.isArray(cards) && cards.length) return { cards, cardshopNo: existing.cardshop_no || '' }
      } catch { /* 继续走下单 */ }
    }
    const gid = binding.gid
    const goods = store.getGoods(gid)
    const detail = await shopOf().goodsDetail(Number(gid)).catch(() => null)
    if (detail && Number(detail.goodsType) === 3) {
      throw Object.assign(new Error('直充商品不支持自动发货'), { code: 'goods_type_not_supported' })
    }
    const body = {
      goodsId: Number(gid),
      count: Math.max(1, Number(order.quantity) || 1),
      notifyUrl: String(cfg.notifyUrl || ''),
      outerNumber: String(order.order_no),
      safePrice: Number(order.amount) || 0,
      sku: String(binding.sku || ''),
      attach: [],
    }
    try {
      const res = await shopOf().orderCreate(body)
      const cards = Array.isArray(res?.cards) ? res.cards : []
      if (!cards.length) throw Object.assign(new Error('empty_cards'), { code: 'empty_cards' })
      return { cards, cardshopNo: String(res?.orderNumber || '') }
    } catch (err) {
      // 幂等：该 outerNumber 已下单过 → 回查订单详情拿卡密。
      const msg = String(err?.message || err)
      if (/已存在|重复|已下过|duplicate|exists/i.test(msg)) {
        const detailRes = await shopOf().orderDetail({ outerNumber: String(order.order_no) }).catch(() => null)
        const d = detailRes?.data || detailRes
        const cards = Array.isArray(d?.cards) ? d.cards : []
        if (cards.length) return { cards, cardshopNo: String(d.orderNumber || '') }
      }
      throw err
    }
  }

  async function sendDeliveryText({ toid, itemId, text }) {
    let lastErr = null
    for (let i = 0; i < 3; i += 1) {
      try {
        const sentRes = await cli.send({ toid, itemId: itemId || '', text })
        const rejected = sendRejectOf(sentRes)
        if (rejected) throw Object.assign(new Error(`send_rejected:${rejected}`), { code: 'send_rejected' })
        return sentRes
      } catch (err) {
        lastErr = err
        // 被风控/限流拒收时不要立刻重发，避免越打越死；交给后续失败重试退避。
        if (err?.code === 'send_rejected') break
        if (i < 2) await sleep(500 * (i + 1))
      }
    }
    throw new Error(`send_failed:${String(lastErr?.message || lastErr)}`)
  }

  /** 下单后延迟分钟数（每次实时读最新设置，改设置后立即生效；0=立即）。 */
  const delayMinutes = () => Math.max(0, Math.min(MAX_DELIVERY_DELAY_MINUTES, Math.round(Number(cfg.deliveryDelayMinutes ?? DEFAULT_DELIVERY_DELAY_MINUTES) || 0)))

  /**
   * 收到订单后给买家发一条 IM 通知；每个订单只成功发一次（arrival_notified_at 幂等）。
   * 这里只尝试一次，失败不阻塞发货，下一轮轮询会重试；避免像卡密发货那样连续重试触发风控。
   */
  async function notifyOrderArrival(order, binding, delay) {
    if (!cfg.orderNotifyEnabled) return false
    const orderNo = String(order.order_no || '')
    if (!orderNo || !String(order.buyer_id || '').trim()) return false
    const cur = store.getOrder(orderNo)
    if (!cur || cur.arrival_notified_at) return false
    const text = renderOrderNotify(cfg.orderNotifyTemplate, {
      order_no: orderNo,
      item_id: order.item_id || '',
      buyer: order.buyer_nick || '',
      goods_name: binding?.title || binding?.goods_name || order.item_id || '',
      quantity: Number(order.quantity) || 1,
      amount: Number(order.amount) || 0,
      delay_minutes: delay,
    })
    if (!text) return false
    try {
      const sent = await cli.send({ toid: order.buyer_id, itemId: order.item_id || '', text })
      const rejected = sendRejectOf(sent)
      if (rejected) throw Object.assign(new Error(`send_rejected:${rejected}`), { code: 'send_rejected' })
      store.updateOrder(orderNo, { arrival_notified_at: new Date().toISOString(), arrival_notify_text: text })
      store.addEvent({ kind: 'order_notified', orderNo, gid: binding?.gid || '', message: `订单 ${orderNo} 已通过闲鱼 IM 通知买家（订单已收到）` })
      return true
    } catch (err) {
      const msg = String(err?.message || err)
      store.addEvent({ kind: 'order_notify_failed', orderNo, gid: binding?.gid || '', message: `订单 ${orderNo} 订单已收到通知发送失败：${msg}` })
      log(`order ${orderNo} arrival notify failed: ${msg}`)
      return false
    }
  }

  /** 拼发货全文：卡密文案 + 上游商品详情里的使用/激活说明（失败退回绑定描述）。 */
  async function buildDeliveryText({ orderNo, binding, cardRow, cards, quantity, amount, buyer }) {
    const gid = binding?.gid || cardRow?.gid || ''
    let usageText = ''
    if (gid) {
      try {
        const goodsDetail = await shopOf().goodsDetail(Number(gid) || gid)
        usageText = usageFromGoods(goodsDetail)
      } catch (err) {
        log(`goods detail for usage failed (${gid}): ${err?.message || err}`)
      }
    }
    if (!usageText) usageText = String(binding?.description || '').trim()
    return cardListText(cards, {
      template: binding?.template || cfg.template || '',
      orderNo, gid, goods: binding?.goods_name || binding?.title || '',
      quantity: quantity || 1, amount: amount || 0, buyer: buyer || '',
      useTips: usageText, goodsDetail: usageText,
    })
  }

  async function processOrder(order) {
    const orderNo = String(order.order_no)
    if (!orderNo) return null
    const binding = store.getBinding(order.item_id)
    if (!binding || !binding.enabled) {
      const reason = binding ? 'binding_disabled' : 'no_binding'
      const curBlocked = store.getOrder(orderNo)
      store.createOrder({ orderNo, accountId: account(), buyerId: order.buyer_id || '', buyerNick: order.buyer_nick || '',
        itemId: order.item_id || '', quantity: order.quantity || 1, amount: order.amount || 0, gid: binding?.gid || '' })
      if (!curBlocked || curBlocked.state !== 'blocked' || curBlocked.error !== reason) {
        store.updateOrder(orderNo, { state: 'blocked', error: reason })
        store.addEvent({
          kind: reason === 'binding_disabled' ? 'binding_disabled' : 'no_binding',
          orderNo, gid: binding?.gid || '',
          message: reason === 'binding_disabled'
            ? `订单 ${orderNo} 商品 ${order.item_id} 绑定已停用，暂停自动发货`
            : `订单 ${orderNo} 商品 ${order.item_id} 未绑定卡券站商品`,
        })
      }
      return { order: orderNo, state: 'blocked', reason }
    }
    const cur = store.getOrder(orderNo)
    if (cur && ['delivered', 'refunded', 'cancelled'].includes(cur.state)) {
      return { order: orderNo, skip: 'done' }
    }
    if (!cur) {
      store.createOrder({ orderNo, accountId: account(), buyerId: order.buyer_id || '', buyerNick: order.buyer_nick || '',
        itemId: order.item_id || '', quantity: order.quantity || 1, amount: order.amount || 0, gid: binding.gid })
    } else if (!cur.gid) {
      // 早期 blocked 订单可能没写 gid；绑定恢复后补上，便于订单按上游商品追溯。
      store.updateOrder(orderNo, { gid: String(binding.gid || '') })
    }
    // 下单前先拦住「买了卡密却发不出去」的情况，避免白花钱。
    if (order.in_refund) {
      store.updateOrder(orderNo, { state: 'blocked', error: 'in_refund' })
      store.addEvent({ kind: 'blocked', orderNo, gid: binding.gid, message: `订单 ${orderNo} 买家正在退款中，已暂停自动发货` })
      return { order: orderNo, state: 'blocked', reason: 'in_refund' }
    }
    if (!String(order.buyer_id || '').trim()) {
      store.updateOrder(orderNo, { state: 'blocked', error: 'missing_buyer' })
      store.addEvent({ kind: 'blocked', orderNo, gid: binding.gid, message: `订单 ${orderNo} 缺少买家 ID，已停止自动发货（未购买卡密）` })
      return { order: orderNo, state: 'blocked', reason: 'missing_buyer' }
    }
    const prev = store.getOrder(orderNo)
    try {
      // 延迟发货：按闲鱼真实下单时间计算（列表没有下单时间时，仅在开启延迟后拉一次 order-detail 补齐）。
      let orderTimeMs = parseOrderTimeMs(prev?.order_created_at || extractOrderTime(order))
      const delay = delayMinutes()
      if (!orderTimeMs && delay > 0 && typeof cli.orderDetail === 'function') {
        try {
          const detail = await cli.orderDetail(orderNo)
          orderTimeMs = parseOrderTimeMs(extractOrderTime(detail))
        } catch (err) { log(`order ${orderNo} fetch order time failed: ${err?.message || err}`) }
      }
      if (!orderTimeMs) orderTimeMs = parseOrderTimeMs(prev?.created_at) || Date.now()
      const createdIso = new Date(orderTimeMs).toISOString()
      if (!prev?.order_created_at || Math.abs(parseOrderTimeMs(prev.order_created_at) - orderTimeMs) > 1000) {
        store.updateOrder(orderNo, { order_created_at: createdIso })
      }
      // 收到订单后给买家发 IM 通知（配置开启时；每个订单只发一次，失败不阻塞发货）。
      await notifyOrderArrival(order, binding, delay)
      const scheduledMs = orderTimeMs + delay * 60_000
      if (delay > 0 && Date.now() < scheduledMs) {
        const until = new Date(scheduledMs).toISOString()
        if (prev?.state !== 'waiting' || prev?.delayed_until !== until) {
          store.updateOrder(orderNo, { state: 'waiting', error: '', delayed_until: until })
          store.addEvent({
            kind: 'order_waiting', orderNo, gid: binding.gid,
            message: `订单 ${orderNo} 已收到，按延迟发货设置将在 ${localDateTime(scheduledMs)} 自动处理（延迟 ${delay} 分钟）`,
          })
        }
        return {
          order: orderNo, state: 'waiting', delayedUntil: until,
          waitSeconds: Math.max(1, Math.ceil((scheduledMs - Date.now()) / 1000)),
        }
      }
      store.updateOrder(orderNo, { state: 'ordering', error: '', delayed_until: '' })
      const { cards, cardshopNo } = await ensureCards(order, binding)
      store.updateOrder(orderNo, {
        state: 'delivering', cardshop_no: cardshopNo || prev?.cardshop_no || '',
        cards_json: JSON.stringify(cards),
      })
      // 发送（重试 3 次）；已发送过就不重复发（上次 confirm 失败，或发送后确认前中断）。
      const alreadySent = Boolean(prev && prev.state === 'delivering'
        && (prev.error === 'sent_pending_confirm' || (prev.error && prev.error.startsWith('confirm_failed'))))
      if (!alreadySent) {
        const text = await buildDeliveryText({
          orderNo, binding, cardRow: store.getOrder(orderNo), cards,
          quantity: order.quantity || 1, amount: order.amount || 0, buyer: order.buyer_nick || '',
        })
        await sendDeliveryText({ toid: order.buyer_id, itemId: order.item_id || '', text })
        // 落「已发送、待确认」标记 + 完整发货文案：确认前中断时只补确认，订单详情可直接查看已发内容。
        store.updateOrder(orderNo, { state: 'delivering', error: 'sent_pending_confirm', delivery_text: text })
      }
      // 确认发货（失败保持 delivering，下次只重试 confirm）
      try {
        await confirmOrThrow(cli, orderNo)
      } catch (err) {
        const fails = Number(prev?.attempts || 0) + 1
        store.updateOrder(orderNo, {
          state: 'delivering', error: `confirm_failed:${String(err?.message || err)}`,
          attempts: fails, last_attempt_at: new Date().toISOString(),
        })
        if (fails === 5) {
          store.addEvent({ kind: 'confirm_failed', orderNo, gid: binding.gid, message: `订单 ${orderNo} 连续确认发货失败 5 次，需人工处理` })
        }
        return { order: orderNo, state: 'delivering', reason: 'confirm_failed' }
      }
      const cost = Number(binding.cost_price) || 0
      const profit = profitFor(order.amount, cost, order.quantity || 1)
      store.updateOrder(orderNo, { state: 'delivered', error: '', profit })
      store.recordSale({ gid: binding.gid, itemId: binding.xianyu_item_id, amount: Number(order.amount) || 0, profit })
      store.updateBinding(binding.xianyu_item_id, { salesCount: (Number(binding.sales_count) || 0) + 1 })
      return { order: orderNo, state: 'delivered', profit }
    } catch (err) {
      const msg = String(err?.message || err)
      const attempts = Number(prev?.attempts || 0) + 1
      store.updateOrder(orderNo, { state: 'failed', error: msg, attempts, last_attempt_at: new Date().toISOString() })
      store.addEvent({ kind: 'fulfill_failed', orderNo, gid: binding.gid, message: `订单 ${orderNo} 发货失败：${msg}` })
      log(`order ${orderNo} failed: ${msg}`)
      return { order: orderNo, state: 'failed', reason: msg }
    }
  }

  return {
    processOrder,
    /** 设置当前账号（多账号时订单按账号隔离）。 */
    setAccountId(id) { currentAccount = String(id || '') },

    /** 轮询待发货订单（NOT_SHIP）并处理。 */
    async tick() {
      if (ticking) return { skipped: true }
      ticking = true
      try {
        if (typeof getAccount === 'function') {
          try { const a = getAccount(); if (a) currentAccount = String(a) } catch { /* 忽略 */ }
        }
        // 限流：同一账号连续失败后暂停一段时间（30s 起，指数退避，最长 10 分钟）
        const backoff = currentAccount ? tickBackoff.get(currentAccount) : null
        if (backoff && Date.now() < backoff.until) {
          return { skipped: true, backoff: true }
        }
        // 先重试失败的订单（退避）
        const due = store.ordersDueForRetry()
        const retried = []
        for (const row of due) {
          const detail = await cli.orderDetail(row.order_no).catch(() => null)
          const o = detail?.order || detail
          if (o && (o.buyer_id || o.buyerId)) {
            const r = await processOrder({
              order_no: row.order_no, item_id: row.item_id || o.item_id || o.itemId || '',
              buyer_id: row.buyer_id || o.buyer_id || o.buyerId || '', buyer_nick: row.buyer_nick || o.buyer_nick || '',
              quantity: row.quantity || 1, amount: row.amount || 0,
            })
            retried.push(r)
          }
        }
        const page = await cli.soldList(1, 'NOT_SHIP')
        const list = Array.isArray(page?.orders) ? page.orders : []
        const results = []
        const max = Math.max(1, Number(cfg.maxOrdersPerTick) || 10)
        for (const order of list.slice(0, max)) {
          const r = await processOrder(order)
          if (r) results.push(r)
        }
        // 成功一次就清掉该账号的退避
        if (currentAccount) tickBackoff.delete(currentAccount)
        return { results, retried }
      } catch (err) {
        if (currentAccount) {
          const prev = tickBackoff.get(currentAccount)
          const streak = Number(prev?.streak || 0)
          const wait = Math.min(30_000 * Math.pow(2, Math.min(streak, 4)), 600_000)
          tickBackoff.set(currentAccount, { until: Date.now() + wait, streak: streak + 1 })
        }
        throw err
      } finally {
        ticking = false
      }
    },
    /**
     * 给已处理订单补发完整发货信息（卡密 + 最新上游使用说明），不重新采购、不重复确认。
     * 用于历史订单漏说明或买家反馈没看到激活方式；同步更新 delivery_text 供订单详情查看。
     */
    async resendText(orderNo, { confirm = false } = {}) {
      const row = store.getOrder(String(orderNo || ''))
      if (!row) throw new Error('订单不存在')
      if (!confirm) throw new Error('补发发货信息需要确认（confirm:true）')
      if (!['delivered', 'delivering'].includes(row.state)) throw new Error(`当前订单状态不支持补发：${row.state}`)
      if (!String(row.buyer_id || '').trim()) throw new Error('订单缺少买家 ID，无法补发')
      let cards = []
      try { cards = JSON.parse(row.cards_json || '[]') } catch { cards = [] }
      if (!Array.isArray(cards) || !cards.length) throw new Error('订单没有已发货卡密，无法补发')
      const binding = store.getBinding(row.item_id)
      const text = await buildDeliveryText({
        orderNo: row.order_no, binding, cardRow: row, cards,
        quantity: row.quantity || 1, amount: row.amount || 0, buyer: row.buyer_nick || '',
      })
      await sendDeliveryText({ toid: row.buyer_id, itemId: row.item_id || '', text })
      const patch = { delivery_text: text }
      if (!row.gid && binding?.gid) patch.gid = String(binding.gid)
      store.updateOrder(row.order_no, patch)
      store.addEvent({ kind: 'delivery_resent', orderNo: row.order_no, gid: binding?.gid || row.gid,
        message: `已向买家补发完整发货信息（卡密 + 使用说明）` })
      return { order: row.order_no, sent: true, text }
    },
    async retryPendingConfirm() {
      const rows = store.listOrders({ limit: 200, state: 'delivering' })
        .filter((r) => r.cards_json && r.error
          && (r.error.startsWith('confirm_failed') || r.error === 'sent_pending_confirm'))
      const out = []
      for (const row of rows) {
        try {
          await confirmOrThrow(cli, row.order_no)
          const b = store.getBinding(row.item_id)
          const cost = Number(b?.cost_price) || 0
          const profit = profitFor(row.amount, cost, row.quantity || 1)
          store.updateOrder(row.order_no, { state: 'delivered', error: '', profit })
          store.recordSale({ gid: row.gid, itemId: row.item_id, amount: Number(row.amount) || 0, profit })
          if (b) store.updateBinding(b.xianyu_item_id, { salesCount: (Number(b.sales_count) || 0) + 1 })
          out.push({ order: row.order_no, state: 'delivered' })
        } catch (err) {
          const fails = Number(row.attempts || 0) + 1
          store.updateOrder(row.order_no, { error: `confirm_failed:${String(err?.message || err)}`,
            attempts: fails, last_attempt_at: new Date().toISOString() })
          if (fails === 5) {
            store.addEvent({ kind: 'confirm_failed', orderNo: row.order_no, gid: row.gid,
              message: `订单 ${row.order_no} 连续确认发货失败 ${fails} 次，需人工处理` })
          }
          out.push({ order: row.order_no, state: 'delivering', reason: 'confirm_failed' })
        }
      }
      return out
    },
  }
}
