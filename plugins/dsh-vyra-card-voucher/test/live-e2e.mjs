// 真实端到端验证（卡易信 API 层）：用测试商品 68903（¥0）走
// 商品快照 → 合规草稿 → 真实 order/create 取卡密 → orderDetail 回查幂等。
// 不碰闲鱼（不发布、不发消息）；用独立临时库，不污染正式数据。
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createVoucherStore } from '../models/store.js'
import { createCardshop } from '../models/cardshop.js'
import { createPublisher } from '../controllers/publisher.js'
import { createFulfill } from '../controllers/fulfill.js'
import { checkCompliance } from '../controllers/compliance.js'

const APP_ID = process.env.CARDVOUCHER_APP_ID || ''
const APP_SECRET = process.env.CARDVOUCHER_APP_SECRET || ''
const BASE = process.env.CARDVOUCHER_API_BASE || 'https://cardshop.im01.cn'
if (!APP_ID || !APP_SECRET) {
  console.error('live-e2e: 请先设置 CARDVOUCHER_APP_ID / CARDVOUCHER_APP_SECRET 环境变量')
  process.exit(1)
}
const GID = '57386' // 神话（原正版微云客测试卡 ）¥0.10 —— 卡密测试卡，真实下单验证

const dir = mkdtempSync(join(tmpdir(), 'voucher-live-'))
const store = createVoucherStore(join(dir, 'data.sqlite'))
const shop = createCardshop({ appId: APP_ID, appSecret: APP_SECRET, apiBase: BASE })
const cfg = { markupRate: 20, markupFixed: 0, template: '卡号：{card_no}\n卡密：{card_pwd}' }

const cli = {
  publishItem: async () => { throw new Error('本测试不发布闲鱼') },
  send: async () => { throw new Error('本测试不发消息') },
  confirm: async () => ({ ok: true }),
  soldList: async () => ({ orders: [] }),
  orderDetail: async () => ({ order: {} }),
  itemUpdate: async () => ({}),
  itemOffline: async () => ({}),
}

const log = (...a) => console.log(...a)

// 1. 真实余额
const acct = await shop.account()
log('1. balance =', acct.balance)

// 2. 商品快照：真实 goodsDetail → 入库
const detail = await shop.goodsDetail(Number(GID))
store.upsertGoods([{
  goodsId: detail.goodsId, name: detail.name, salesPrice: detail.salesPrice, stockPrice: detail.salesPrice,
  goodsType: detail.goodsType, skuType: detail.skuType, status: detail.status, imgUrl: detail.imgUrl,
}])
const g = store.getGoods(GID)
log('2. goods saved:', g.name, '| stock_price', g.stock_price, '| state', g.state)

// 3. 合规检查
const comp = checkCompliance({ title: g.name.slice(0, 30), desc: '' })
log('3. compliance.ok =', comp.ok, 'errors =', comp.errors)

// 4. 生成草稿（不发布）
const pub = createPublisher({ store, cli, shop, cfg, downloadImage: async () => '/tmp/x.png' })
const draft = pub.createDraft(GID).draft
log('4. draft:', draft.id, 'status', draft.status, 'price', draft.price)

// 5. 真实下单（order/create），goodsId = GID(=API goodsId)
const orderNo = 'LIVE-TEST-' + Date.now()
const res = await shop.orderCreate({
  goodsId: Number(GID), count: 1, notifyUrl: '', outerNumber: orderNo,
  safePrice: Number(draft.price) || 0, sku: '', attach: [],
})
log('5. orderCreate ok. orderNumber =', res.orderNumber, '| cards =', (res.cards || []).length)
log('   card sample =', JSON.stringify((res.cards || [])[0]?.cardNo || ''), JSON.stringify((res.cards || [])[0]?.cardPwd || ''))

// 6. 幂等：同 outerNumber 再下 → 应报已存在；回查 orderDetail 拿到同一卡
let dup = null
try {
  await shop.orderCreate({ goodsId: Number(GID), count: 1, notifyUrl: '', outerNumber: orderNo, safePrice: Number(draft.price) || 0, sku: '', attach: [] })
} catch (e) { dup = String(e.message || e) }
log('6. duplicate orderCreate ->', JSON.stringify(dup))
const back = await shop.orderDetail({ outerNumber: orderNo })
log('   orderDetail by outerNumber -> orderNumber =', back.orderNumber, '| cards =', (back.cards || []).length)

// 7. 用 fulfill 走一遍（用 fake cli 的 send/confirm，真 shop）
const sent = []
const liveCli = {
  ...cli,
  send: async (a) => { sent.push(a.text); return { ok: true } },
  confirm: async (n) => { log('   confirm', n); return { ok: true } },
}
const ff = createFulfill({ store, cli: liveCli, shop, cfg })
store.createOrder({ orderNo: 'LIVE2', buyerId: 'B', buyerNick: '测试买家', itemId: 'FAKE', quantity: 1, amount: draft.price, gid: GID })
store.upsertBinding({ xianyuItemId: 'FAKE', gid: GID, goodsName: g.name, costPrice: g.stock_price, salePrice: draft.price })
const r = await ff.processOrder({ order_no: 'LIVE2', item_id: 'FAKE', buyer_id: 'B', buyer_nick: '测试买家', quantity: 1, amount: draft.price })
log('7. fulfill ->', JSON.stringify(r), '| sent =', sent.length, '| text:', JSON.stringify(sent[0] || '').slice(0, 80))

rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
log('done')
