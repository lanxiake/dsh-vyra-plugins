// 卡券站 API 3.0 客户端（卡易信 / 云鲲卡券站）。
//
// 签名：X-Signature = MD5(X-App-Id + appSecret + X-Version + X-Timestamp + bodyJson)
// bodyJson 必须是实际发送的 UTF-8 字符串。成功唯一码 = 1000。
// 文档：https://7qsaa0ye9g.apifox.cn（卡易信-商家客户API 3.0）
import { createHash } from 'node:crypto'
import { API_VERSION, DEFAULT_API_BASE } from '../shared/constants.js'

export { API_VERSION, DEFAULT_API_BASE }

export class CardshopError extends Error {
  constructor(message, { code, path, payload } = {}) {
    super(message)
    this.name = 'CardshopError'
    this.code = code
    this.path = path
    this.payload = payload
  }
}

export function sign({ appId, appSecret, version = API_VERSION, timestamp, bodyJson }) {
  return createHash('md5')
    .update(String(appId) + String(appSecret) + String(version) + String(timestamp) + String(bodyJson), 'utf8')
    .digest('hex')
}

export function createCardshop({ appId, appSecret, apiBase = DEFAULT_API_BASE, timeoutMs = 20000, fetchImpl = fetch } = {}) {
  if (!appId) throw new CardshopError('缺少商户 ID（appId）')
  if (!appSecret) throw new CardshopError('缺少商户 KEY（appSecret）')
  const base = String(apiBase || DEFAULT_API_BASE).replace(/\/+$/, '')

  /**
   * 调一个 POST JSON 接口。返回 code === 1000 的 data；其余一律抛 CardshopError。
   * body 传对象或原样字符串都行——签名必须用实际发送的字符串，不能重新序列化。
   */
  async function call(path, body = {}, { timeout = timeoutMs } = {}) {
    const bodyJson = typeof body === 'string' ? body : JSON.stringify(body ?? {})
    const timestamp = String(Math.floor(Date.now() / 1000))
    const signature = sign({ appId, appSecret, version: API_VERSION, timestamp, bodyJson })
    const res = await fetchImpl(base + path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-app-id': String(appId),
        'x-version': API_VERSION,
        'x-timestamp': timestamp,
        'x-signature': signature,
      },
      body: bodyJson,
    })
    const text = await res.text()
    let json
    try {
      json = JSON.parse(text)
    } catch {
      throw new CardshopError(`接口返回不是 JSON（HTTP ${res.status}）：${text.slice(0, 200)}`, { path })
    }
    if (!json || typeof json !== 'object') throw new CardshopError('接口返回为空', { path })
    if (Number(json.code) !== 1000) {
      throw new CardshopError(String(json.msg || `接口错误 code=${json.code}`), {
        code: json.code, path, payload: json,
      })
    }
    return json.data
  }

  const account = () => call('/api/v3/user/getAccount')
  const goodsList = (body = {}) => call('/api/v3/goods/getList', {
    page: 1, goodsType: '', keyWord: '', skuType: '', showDirId: '', dirId: '', brandId: '', ...body,
  })
  const goodsDetail = (goodsId) => call('/api/v3/goods/getDetail', { goodsId: Number(goodsId) })
  const goodsDirs = () => call('/api/v3/goods/getDirs')
  const orderCreate = (body) => call('/api/v3/order/create', body)
  const orderDetail = (body) => call('/api/v3/order/getDetail', body)
  const orderRefund = (body) => call('/api/v3/order/refunds', body)
  const cardDetail = (cardId) => call('/api/v3/card/getDetail', { cardId: String(cardId) })
  const cardVoid = (cardId) => call('/api/v3/card/void', { cardId: String(cardId) })
  const complaintCreate = (body) => call('/api/v3/complaint/create', body)
  const cdkeyCreate = (goodsId) => call('/api/v3/cdkey/create', { goodsId: Number(goodsId) })

  /**
   * 卡易信「调价信息」页面（/inside/adjustPrice）背后的接口：POST /inside/getAdjustPrice
   * 无需商户签名（站内公开页面接口），返回 { cutPage:{AllCount,AllPage,...}, data:[...] }。
   * 字段：Gid / Name / OldSalePrice(调价前) / SalePrice(调价后=拿货价) / StockPrice / State(1销售 2暂停 3禁售) / OldUpdateTime。
   * 按 OldUpdateTime 倒序（最新调价在前）。
   */
  async function adjustPricePage({ nowPage = 1, everyPage = 20, keyWord = '', timeout = timeoutMs } = {}) {
    // 注意：调价页接口每页最多返回 20 条（传 100 也只回 20 条，allPage 按 20 条计算）。
    const res = await fetchImpl(base + '/inside/getAdjustPrice', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ nowPage: Number(nowPage) || 1, everyPage: Number(everyPage) || 100, keyWord: String(keyWord || '') }),
      signal: AbortSignal.timeout(timeout),
    })
    const text = await res.text()
    let json
    try { json = JSON.parse(text) } catch { throw new CardshopError(`调价接口返回不是 JSON（HTTP ${res.status}）：${text.slice(0, 200)}`, { path: '/inside/getAdjustPrice' }) }
    if (!json || typeof json !== 'object') throw new CardshopError('调价接口返回为空', { path: '/inside/getAdjustPrice' })
    if (Number(json.code) !== 1000) {
      throw new CardshopError(String(json.msg || `调价接口错误 code=${json.code}`), { code: json.code, path: '/inside/getAdjustPrice', payload: json })
    }
    const list = Array.isArray(json.data) ? json.data : []
    const items = list.map((it) => ({
      gid: String(it.Gid ?? it.gid ?? ''),
      name: String(it.Name ?? it.name ?? ''),
      oldPrice: Number(it.OldSalePrice ?? 0) || 0,
      newPrice: Number(it.SalePrice ?? 0) || 0,
      stockPrice: Number(it.StockPrice ?? 0) || 0,
      state: Number(it.State ?? 0) || 0,
      changedAt: String(it.OldUpdateTime ?? it.UpdateTime ?? ''),
    }))
    const cut = json.cutPage || {}
    return {
      items,
      allCount: Number(cut.AllCount ?? items.length) || 0,
      allPage: Number(cut.AllPage ?? 1) || 1,
      page: Number(cut.NowPage ?? nowPage) || Number(nowPage) || 1,
      everyPage: Number(cut.EveryPage ?? everyPage) || Number(everyPage) || 100,
    }
  }

  return {
    base, account, goodsList, goodsDetail, goodsDirs, orderCreate, orderDetail, orderRefund,
    cardDetail, cardVoid, complaintCreate, cdkeyCreate, adjustPricePage, call, sign,
  }
}

/**
 * 卡券站「下单接口」里的商城自营商品号：/inside/getGoods 返回的 Gid，
 * 与商家 API 的 goodsId 不同（实测：69165 ↔ 67302）。本插件统一按「商品名称」匹配，
 * 找不到唯一匹配就拒绝下单，绝不乱买。
 */
export function pickCards(list) {
  const cards = Array.isArray(list) ? list : []
  return cards.map((c) => ({
    cardId: String(c?.cardId ?? ''),
    cardNo: String(c?.cardNo ?? ''),
    cardPwd: String(c?.cardPwd ?? ''),
    cancelRequest: Number(c?.cancelRequest ?? 0),
  }))
}

export function renderCard(card) {
  const parts = []
  if (card.cardNo) parts.push(card.cardNo)
  if (card.cardPwd) parts.push(card.cardPwd)
  return parts.join(' / ') || JSON.stringify(card)
}
