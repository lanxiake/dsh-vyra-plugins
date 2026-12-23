import { createVoucherStore } from '../models/store.js'
import { createCardshop } from '../models/cardshop.js'
const store = createVoucherStore(':memory:')
const APP_ID = process.env.CARDVOUCHER_APP_ID || ''
const APP_SECRET = process.env.CARDVOUCHER_APP_SECRET || ''
const BASE = process.env.CARDVOUCHER_API_BASE || 'https://cardshop.im01.cn'
if (!APP_ID || !APP_SECRET) {
  console.error('smoke-live: 请先设置 CARDVOUCHER_APP_ID / CARDVOUCHER_APP_SECRET 环境变量')
  process.exit(1)
}
const shop = createCardshop({ appId: APP_ID, appSecret: APP_SECRET, apiBase: BASE })
const acct = await shop.account()
console.log('balance', acct.balance)
const list = await shop.goodsList({ page: 1, goodsType: '1', keyWord: '豆包' })
console.log('allCount', list.allCount, 'items', list.items.length)
store.upsertGoods(list.items)
console.log('saved', store.listGoods({ q: '豆包' }).length)
const cats = await shop.goodsDirs()
console.log('dirs', Array.isArray(cats) ? cats.length : 0, 'first', cats && cats[0] && cats[0].name)
