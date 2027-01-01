// 整体自检：用假 shop / 假 cli 跑通 创建草稿 → 发布 → 自动发货 → 改价 → 自动下架，
// 以及合规拦截、幂等回查、存储持久化。不碰真实闲鱼/卡易信。
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createVoucherStore, formatCards } from '../models/store.js'
import { createPublisher } from '../controllers/publisher.js'
import { createFulfill, usageFromGoods, htmlToText, renderOrderNotify, delayNoticeText, extractOrderTime, parseOrderTimeMs } from '../controllers/fulfill.js'
import { checkCompliance, syncComplianceDocs, buildCopyPrompt, BASELINE_RULES } from '../controllers/compliance.js'
import { priceFor, suggestedPrice, floorPrice, evaluatePriceChange, normalizeMarkupTiers, markupTierFor, pricingExplain, DEFAULT_MARKUP_TIERS, RECOMMENDED_POLICY } from '../shared/constants.js'
import { createStatusMonitor } from '../controllers/status.js'
import { createXianyuSync, parseXianyuSnapshot } from '../controllers/xianyu-sync.js'
import { installBuiltinSkills, uninstallBuiltinSkills, BUILTIN_SKILL_OWNER } from '../lib/skills-install.js'
import { createSync } from '../controllers/sync.js'
import { createVoucherTools } from '../controllers/tools.js'
import { sign } from '../models/cardshop.js'
import { encryptCards, decryptCards } from '../models/notify-crypto.js'

// 0. DSH 0.4.0-rc.1 适配基线：包声明与客户端注入不得退回已移除的 dsh-client-runtime。
{
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/)
  assert.equal(manifest.engines.dsh, '^0.4.0-rc.1')
  assert.equal(manifest.dsh.compatibility.dsh, '0.4.0-rc.1')
  assert.equal(manifest.dsh.compatibility.dshReleases['0.4.0-rc.1'], 'compatible')
  assert.ok(manifest.dsh.compatibility.profiles.includes('desktop'))
  assert.ok(!manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-runtime'))
  assert.deepEqual(manifest.dsh.client.inject, [
    '@deepseek-ai/dsh-client-ui-conversation',
    '@deepseek-ai/dsh-client-ui-session',
    '@deepseek-ai/dsh-api-session-controller',
  ])
}

const dir = mkdtempSync(join(tmpdir(), 'voucher-test-'))
const dbFile = join(dir, 'data.sqlite')
const store = createVoucherStore(dbFile)

let shopCalls = 0
const fakeShop = {
  goodsDetail: async (gid) => ({ goodsId: gid, goodsType: 1, name: '测试商品', stockCount: 10 }),
  orderCreate: async (body) => {
    shopCalls += 1
    assert.equal(body.goodsId, 69165)
    assert.equal(body.outerNumber, 'XY001')
    return { orderNumber: 'CS001', cards: [{ cardId: '1', cardNo: 'ABC', cardPwd: 'DEF', cancelRequest: 1 }] }
  },
  orderDetail: async () => ({ orderNumber: 'CS001', cards: [{ cardId: '1', cardNo: 'ABC', cardPwd: 'DEF' }] }),
  orderRefund: async () => ({ status: 5 }),
  cardVoid: async () => ({ status: 2 }),
  goodsList: async () => ({ allCount: 1, allPage: 1, items: [] }),
}

const calls = []
const fakeCli = {
  soldList: async () => ({ orders: [] }),
  orderDetail: async () => ({ order: {} }),
  confirm: async (no) => { calls.push(['confirm', no]); return { ok: true } },
  send: async (a) => { calls.push(['send', a.text]); return { ok: true } },
  publishItem: async (a) => { calls.push(['publish', a]); return { item_id: 'XY001' } },
  itemUpdate: async (id, patch) => { calls.push(['update', id, patch]); return { ok: true } },
  itemOffline: async (id) => { calls.push(['offline', id]); return { ok: true } },
}

const cfg = { markupRate: 20, markupFixed: 0, template: '卡号：{card_no}\n卡密：{card_pwd}' }
const publisher = createPublisher({ store, cli: fakeCli, shop: fakeShop, cfg, downloadImage: async () => '/tmp/x.png' })
const fulfill = createFulfill({ store, cli: fakeCli, shop: fakeShop, cfg: { ...cfg, confirmOnSend: true } })

// 1. 合规
assert.equal(checkCompliance({ title: '豆包会员', desc: '虚拟商品，发出后不退不换' }).ok, true)
assert.equal(checkCompliance({ title: '破解版外挂' }).ok, false)
assert.equal(checkCompliance({ title: '豆包会员', desc: '加微信联系' }).ok, false)

// 2. 商品快照 + 草稿
store.upsertGoods([{
  goodsId: 69165, name: '六个月豆包会员', salesPrice: 75.1, stockPrice: 75.1, goodsType: 1, skuType: 0,
  status: 1, imgUrl: 'http://x/y.png', category: '会员充值',
}])
const g = store.getGoods('69165')
assert.equal(g.gid, '69165')
assert.equal(g.category, '会员充值')
const draft = publisher.createDraft('69165').draft
assert.equal(draft.status, 'draft')
assert.equal(draft.price, 90.12) // 75.1 * 1.2
assert.equal(publisher.createDraft('69165').existing, true) // 不重复

// 合规拦截：不合规商品
store.upsertGoods([{ goodsId: 70000, name: '破解版外挂', salesPrice: 1, stockPrice: 1, goodsType: 1, status: 1 }])
const badDraft = publisher.createDraft('70000').draft
assert.equal(badDraft.status, 'blocked')
await assert.rejects(() => publisher.publish(badDraft.id, { confirm: true }), /合规/)

// 3. 发布（需 confirm）
assert.equal((await publisher.publish(draft.id, {})).needsConfirm, true)
const pub = await publisher.publish(draft.id, { confirm: true })
assert.equal(pub.itemId, 'XY001')
assert.equal(store.getDraft(draft.id).status, 'published')
const binding = store.getBinding('XY001')
assert.equal(binding.gid, '69165')
assert.equal(binding.sale_price, 90.12)
assert.equal(binding.on_sale, 1)

// 4. 自动发货
const order = { order_no: 'XY001', item_id: 'XY001', buyer_id: 'B1', buyer_nick: '买', quantity: 1, amount: 90.12 }
const r = await fulfill.processOrder(order)
assert.equal(r.state, 'delivered')
assert.equal(shopCalls, 1)
assert.equal(calls.filter((c) => c[0] === 'send').length, 1)
assert.ok(calls.find((c) => c[0] === 'send')[1].includes('ABC'))
assert.ok(calls.find((c) => c[0] === 'confirm'))
assert.equal(store.getOrder('XY001').state, 'delivered')
assert.equal(store.getOrder('XY001').cardshop_no, 'CS001')
assert.equal(store.getOrder('XY001').profit, 15.02) // 90.12 - 75.1
assert.equal(store.salesSummary().orders, 1)

// 再次处理同订单 → 跳过（幂等）
const r2 = await fulfill.processOrder(order)
assert.equal(r2.skip, 'done')
assert.equal(shopCalls, 1)

// 5. 改价预览 + 应用
store.upsertGoods([{ goodsId: 69165, name: '六个月豆包会员', salesPrice: 78, stockPrice: 78, goodsType: 1, status: 1, category: '会员充值' }])
const pv = publisher.pricePreview()
assert.equal(pv.length, 1)
assert.equal(pv[0].newSale, 93.6) // 78 * 1.2
const applied = await publisher.priceApply({ confirm: true })
assert.equal(applied.applied, 1)
assert.equal(store.getBinding('XY001').sale_price, 93.6)
assert.equal(store.listPriceHistory().length, 1)

// 6. 自动下架
store.upsertGoods([{ goodsId: 69165, name: '六个月豆包会员', salesPrice: 78, stockPrice: 78, goodsType: 1, status: 0 }])
const off = await publisher.syncOffline({ confirm: true })
assert.deepEqual(off.offlined, ['XY001'])
assert.equal(store.getBinding('XY001').on_sale, 0)

// 7. 签名与文档示例一致
assert.equal(
  sign({ appId: '10000', appSecret: '652fbdd2f637606a2afbb2fe0ca72419', version: '3.0', timestamp: '1760767397', bodyJson: '{"orderNumber":"20251016165825069","outerNumber":""}' }),
  '6a414e658265ff3ca665cee3b161c4e9',
)

// 7b. 选品筛选（上架状态 / 分类 / 价格 / 销量）
const st2 = createVoucherStore(':memory:')
st2.upsertGoods([
  { goodsId: 1, name: 'A', salesPrice: 10, stockPrice: 8, goodsType: 1, status: 1, category: 'C1', salesCount: 5 },
  { goodsId: 2, name: 'B', salesPrice: 20, stockPrice: 15, goodsType: 3, status: 0, salesCount: 1 },
])
assert.deepEqual(st2.listGoods({ bind: 'none' }).map((x) => x.gid), ['1', '2'])
assert.deepEqual(st2.listGoods({ category: 'C1' }).map((x) => x.gid), ['1'])
assert.deepEqual(st2.listGoods({ priceMin: 12 }).map((x) => x.gid), ['2'])
assert.deepEqual(st2.listGoods({ salesMin: 3 }).map((x) => x.gid), ['1'])
st2.upsertBinding({ xianyuItemId: 'X1', gid: '1', goodsName: 'A', costPrice: 8, salePrice: 12 })
assert.deepEqual(st2.listGoods({ bind: 'listed' }).map((x) => x.gid), ['1'])
st2.addDraft({ gid: '2', title: 'B', price: 25 })
assert.deepEqual(st2.listGoods({ bind: 'draft' }).map((x) => x.gid), ['2'])
st2.close()

// 7c. 拿货价兜底：卡易信 v3 不返回 stockPrice，按 salesPrice 兜底，否则拿货价恒 0
{
  const st3 = createVoucherStore(':memory:')
  st3.upsertGoods([{ goodsId: 3, name: '无 stockPrice 的商品', salesPrice: 12.5, goodsType: 1, status: 1 }])
  assert.equal(st3.getGoods('3').stock_price, 12.5)
  // 显式给了 stockPrice 时仍以它为准
  st3.upsertGoods([{ goodsId: 4, name: '有 stockPrice', salesPrice: 20, stockPrice: 15, goodsType: 1, status: 1 }])
  assert.equal(st3.getGoods('4').stock_price, 15)
  st3.close()
}

// 8. 持久化：重新打开库
store.close()
const store2 = createVoucherStore(dbFile)
assert.equal(store2.getOrder('XY001').state, 'delivered')
assert.equal(store2.listBindings().length, 1)
assert.equal(store2.getGoods('69165').state, 0)
store2.close()

// 9. M2：直充拦截 / 确认失败重试 / 分类表
{
  const st = createVoucherStore(':memory:')
  const pub = createPublisher({
    store: st, cli: fakeCli, shop: fakeShop, cfg, downloadImage: async () => '/tmp/x.png',
  })
  const ff = createFulfill({ store: st, cli: fakeCli, shop: fakeShop, cfg: { ...cfg, confirmOnSend: true } })

  // 直充商品在草稿阶段就被拦截
  st.upsertGoods([{ goodsId: 90001, name: '直充商品', salesPrice: 1, stockPrice: 1, goodsType: 3, status: 1 }])
  assert.throws(() => pub.createDraft('90001'), /直充/)

  // 分类目录落库
  st.saveCategories([{ dirId: '1', name: '会员充值' }, { dirId: '2', name: '账号检测' }])
  assert.equal(st.listCategories().length, 2)

  // 确认失败 → 保持 delivering；再次处理只重试 confirm，不重复 send
  // 用独立 mock：每次 publish 返回不同 itemId，避免复用 XY001 触发「已交付」短路。
  st.upsertGoods([{ goodsId: 69167, name: '确认失败测试', salesPrice: 7, stockPrice: 7, goodsType: 1, status: 1, imgUrl: 'http://x/y.png' }])
  let pubSeqCount = 0
  const seqCli = { ...fakeCli, publishItem: async (a) => { pubSeqCount += 1; calls.push(['publish', a]); return { item_id: 'SY' + pubSeqCount } } }
  const pubSeq = createPublisher({ store: st, cli: seqCli, shop: fakeShop, cfg, downloadImage: async () => '/tmp/x.png' })
  const pub2 = await pubSeq.publish((pubSeq.createDraft('69167').draft).id, { confirm: true })
  const o = { order_no: 'XY002', item_id: pub2.itemId, buyer_id: 'B2', buyer_nick: '买2', quantity: 1, amount: 12 }
  await st.createOrder({ orderNo: 'XY002', buyerId: 'B2', buyerNick: '买2', itemId: pub2.itemId, quantity: 1, amount: 12, gid: '69167' })
  let failConfirm = true
  const seqShop = {
    ...fakeShop,
    orderCreate: async (body) => ({ orderNumber: 'CS1', cards: [{ cardNo: 'A', cardPwd: 'B' }] }),
  }
  const flakyCli = {
    ...seqCli,
    confirm: async (no) => {
      if (failConfirm) { failConfirm = false; throw new Error('confirm boom') }
      calls.push(['confirm', no])
      return { ok: true }
    },
  }
  const ff2 = createFulfill({ store: st, cli: flakyCli, shop: seqShop, cfg: { ...cfg, confirmOnSend: true } })
  const r1 = await ff2.processOrder(o)
  assert.equal(r1.state, 'delivering')
  assert.equal(st.getOrder('XY002').state, 'delivering')
  const r2 = await ff2.processOrder(o)
  assert.equal(r2.state, 'delivered')
  assert.equal(st.getOrder('XY002').state, 'delivered')
  const retry = await ff2.retryPendingConfirm()
  assert.equal(retry.length, 0)
  st.close()
}

// 10. 退款/作废幂等（store 层状态流转）
{
  const st = createVoucherStore(':memory:')
  st.createOrder({ orderNo: 'RF1', itemId: 'X', amount: 5, gid: '1' })
  st.updateOrder('RF1', { state: 'delivered', cardshop_no: 'CS9' })
  assert.equal(st.getOrder('RF1').state, 'delivered')
  st.updateOrder('RF1', { state: 'refunded' })
  assert.equal(st.getOrder('RF1').state, 'refunded')
  // 再次读取不重复记录
  assert.equal(st.getOrder('RF1').state, 'refunded')
  st.close()
}

// 11. 回调解密（AES-256-ECB + PKCS7，appSecret=32 字节）
{
  const key = '0123456789abcdef0123456789abcdef' // 32 bytes
  const cards = [{ cardId: 'c1', cardNo: '', cardPwd: 'PWD123' }, { cardId: 'c2', cardNo: 'NO2', cardPwd: 'PWD456' }]
  const enc = encryptCards(cards, key)
  const dec = decryptCards(enc, key)
  assert.deepEqual(dec.map((c) => c.cardPwd), ['PWD123', 'PWD456'])
  assert.equal(dec[0].cardNo, '')
  // 错密钥 → 解密失败
  assert.throws(() => decryptCards(enc, 'ffffffffffffffffffffffffffffffff'), /PKCS7|JSON/)
  // 空 cards → 报错
  assert.throws(() => decryptCards('', key), /为空/)
  // 短密钥 → 报错
  assert.throws(() => decryptCards(enc, 'short'), /32 字节/)
}

// 12. 入参校验：直充 / 退款 / 绑定合规
{
  const st = createVoucherStore(':memory:')
  st.upsertGoods([{ goodsId: 1, name: 'A', salesPrice: 1, stockPrice: 1, goodsType: 1, status: 1 }])
  st.upsertBinding({ xianyuItemId: 'X1', gid: '1', goodsName: 'A', costPrice: 1, salePrice: 2 })
  assert.equal(st.getBinding('X1').enabled, 1)
  st.deleteBinding('X1')
  assert.equal(st.getBinding('X1'), null)
  st.close()
}

// 13. 工具层：shop 传工厂函数也能工作（index 传的就是 getShop）
{
  const st = createVoucherStore(':memory:')
  const fakeShopFn = () => ({
    account: async () => ({ balance: 0.5 }),
    goodsList: async () => ({ allCount: 1, allPage: 1, items: [{ goodsId: 1, name: 'X', salesPrice: 1, stockPrice: 1, goodsType: 1, status: 1 }] }),
  })
  const pubFake = createPublisher({ store: st, cli: fakeCli, shop: fakeShopFn, cfg: { markupRate: 20, markupFixed: 0 }, downloadImage: async () => '/tmp/x.png' })
  const syncFake = createSync({ store: st, shop: fakeShopFn, publisher: pubFake, cfg: { markupRate: 20, markupFixed: 0 } })
  const tools = createVoucherTools({
    store: st, shop: fakeShopFn, cli: fakeCli, publisher: pubFake, fulfill, sync: syncFake, cfg: { markupRate: 20, markupFixed: 0 },
  })
  const byName = Object.fromEntries(tools.map((t) => [t.name, t]))
  const acc = await byName.voucher_account.execute({})
  assert.equal(acc.ok, true)
  assert.equal(acc.data.balance, 0.5)
  const refresh = await byName.voucher_goods_refresh.execute({ page: 1 })
  assert.equal(refresh.ok, true)
  assert.equal(refresh.data.saved, 1)
  const list = await byName.voucher_goods_list.execute({})
  assert.equal(list.ok, true)
  assert.equal(list.data.items.length, 1)
  assert.equal(list.data.total, 1)
  assert.equal(list.data.pageSize, 20)
  st.close()
}

// 14. fulfill / sync 也要能吃 shop 工厂函数（index 传的都是 getShop）
{
  const st = createVoucherStore(':memory:')
  st.upsertGoods([{ goodsId: 69165, name: '六个月豆包会员', salesPrice: 75.1, stockPrice: 75.1, goodsType: 1, status: 1 }])
  st.upsertBinding({ xianyuItemId: 'F1', gid: '69165', goodsName: '六个月豆包会员', costPrice: 75.1, salePrice: 90.12 })
  const shopFn = () => ({
    goodsDetail: async () => ({ goodsId: 69165, name: '六个月豆包会员', salesPrice: 80, goodsType: 1, status: 1, stockCount: 9 }),
    orderCreate: async () => ({ orderNumber: 'CS-F1', cards: [{ cardNo: '', cardPwd: 'PWD-F1' }] }),
    orderDetail: async () => ({ orderNumber: 'CS-F1', cards: [{ cardNo: '', cardPwd: 'PWD-F1' }] }),
    goodsList: async () => ({ allCount: 1, allPage: 1, items: [{ goodsId: 69165, name: '六个月豆包会员', salesPrice: 80, goodsType: 1, status: 1 }] }),
  })
  const ffFn = createFulfill({ store: st, shop: shopFn, cli: fakeCli, cfg: { ...cfg, confirmOnSend: true } })
  const r = await ffFn.processOrder({ order_no: 'F1', item_id: 'F1', buyer_id: 'B9', buyer_nick: '买9', quantity: 1, amount: 90.12 })
  assert.equal(r.state, 'delivered', 'fulfill 传工厂函数应能发货')
  assert.ok(calls.some((c) => c[0] === 'send' && c[1].includes('PWD-F1')))
  const syncFn = createSync({ store: st, shop: shopFn, publisher: { pricePreview: () => [] }, cfg })
  const sr = await syncFn.refreshPricesAndSales({ page: 1 })
  assert.equal(sr.detailsFetched, 1, 'sync 传工厂函数应能刷新绑定商品的详情')
  assert.equal(st.getGoods('69165').stock_price, 80)
  assert.equal(st.getBinding('F1').cost_price, 80)
  st.close()
}

// 15. 两级分类 + 商品分类映射 + 按一级/二级分类筛选
{
  const st = createVoucherStore(':memory:')
  const n = st.saveCategories([
    { id: 10, name: '数字权益', children: [{ id: 11, name: '视频会员' }, { id: 12, name: '音乐会员' }] },
    { id: 20, name: '游戏充值', children: [{ id: 21, name: '点卡' }] },
    { id: 30, name: '无子类一级' },
  ])
  assert.equal(n, 6, '一级 3 条 + 二级 3 条 = 6')
  const tree = st.categoryTree()
  assert.equal(tree.length, 3)
  assert.equal(tree[0].children.length, 2)
  assert.equal(tree[0].children[0].name, '视频会员')
  st.upsertGoods([
    { goodsId: 'g1', name: '腾讯视频月卡', salesPrice: 10, goodsType: 1, status: 1, showDirId: 1, dirIds: [11] },
    { goodsId: 'g2', name: 'QQ音乐月卡', salesPrice: 8, goodsType: 1, status: 1, dirIds: [12] },
    { goodsId: 'g3', name: '无分类', salesPrice: 5, goodsType: 1, status: 1 },
  ])
  const a = st.getGoods('g1')
  assert.equal(a.category, '视频会员')
  assert.equal(a.parent_category, '数字权益')
  assert.equal(a.dir_id, '11')
  assert.equal(a.parent_dir_id, '10')
  assert.equal(st.listGoods({ dirId: '11' }).length, 1)
  assert.equal(st.listGoods({ dirId: '10' }).length, 2, '按一级分类应命中两个二级')
  assert.equal(st.listGoods({ category: '数字权益' }).length, 2)
  // 拿货价变化写上游调价记录
  st.upsertGoods([{ goodsId: 'g1', name: '腾讯视频月卡', salesPrice: 12, goodsType: 1, status: 1, dirIds: [11] }])
  const logs = st.listGoodsPriceLog({ gid: 'g1' })
  assert.equal(logs.length, 1, '调价应记 1 条')
  assert.equal(logs[0].old_cost, 10)
  assert.equal(logs[0].new_cost, 12)
  // 商品变更通知 patch
  const pt = st.patchGoodsFromNotify({ goodsId: 'g1', money: 9.5, status: 0 })
  assert.equal(pt.changed, true)
  assert.equal(st.getGoods('g1').stock_price, 9.5)
  assert.equal(st.getGoods('g1').state, 0)
  assert.equal(st.listGoodsPriceLog({ gid: 'g1' }).length, 2)
  st.close()
}

// 16. 商品详情落库（HTML→文本、库存/面值/买前须知）
{
  const st = createVoucherStore(':memory:')
  st.upsertGoods([{ goodsId: 'd1', name: '详情商品', salesPrice: 5, goodsType: 1, status: 1 }])
  st.saveGoodsDetail('d1', {
    goodsId: 'd1', name: '详情商品', salesPrice: 6, goodsType: 1, status: 1, stockCount: 88, faceValue: 10,
    goodsDetail: '<p>第一段</p><p>第二段&nbsp;说明</p><script>bad()</script>', buyNotice: '<b>须知</b>内容',
  })
  const g = st.getGoods('d1')
  assert.equal(g.stock_count, 88)
  assert.equal(g.face_value, 10)
  assert.equal(g.goods_desc, '第一段\n第二段 说明')
  assert.equal(g.buy_notice, '须知内容')
  assert.equal(g.stock_price, 6)
  assert.ok(g.detail_synced_at, '应记录详情同步时间')
  assert.equal(st.listGoodsPriceLog({ gid: 'd1' }).length, 1, '详情里价格 5→6 应记调价')
  st.close()
}

// 17. 全量同步：3 页 × 分类树 + 调价记录
{
  const st = createVoucherStore(':memory:')
  const pages = {
    1: { allCount: 5, allPage: 3, items: [{ goodsId: 'p1', name: 'A', salesPrice: 1, goodsType: 1, status: 1, dirIds: [11] }, { goodsId: 'p2', name: 'B', salesPrice: 2, goodsType: 3, status: 1 }] },
    2: { allCount: 5, allPage: 3, items: [{ goodsId: 'p3', name: 'C', salesPrice: 3, goodsType: 1, status: 1 }] },
    3: { allCount: 5, allPage: 3, items: [{ goodsId: 'p4', name: 'D', salesPrice: 4, goodsType: 1, status: 1 }, { goodsId: 'p5', name: 'E', salesPrice: 5, goodsType: 1, status: 1 }] },
  }
  let listCalls = 0
  const shop = {
    goodsDirs: async () => [{ id: 10, name: '数字权益', children: [{ id: 11, name: '视频会员' }] }],
    goodsList: async (q) => { listCalls += 1; assert.equal(q.showDirId, 1); return pages[q.page] || { items: [] } },
  }
  const sync = createSync({ store: st, shop, publisher: { pricePreview: () => [] }, cfg: {} })
  const prog = []
  const out = await sync.syncAllGoods({ onProgress: (p) => prog.push(p.page) })
  assert.equal(out.saved, 5)
  assert.equal(out.pages, 3)
  assert.equal(out.allCount, 5)
  assert.equal(out.categories, 2, '1 个一级 + 1 个二级')
  assert.equal(listCalls, 3)
  assert.equal(st.listGoods({}).length, 5)
  assert.equal(st.getGoods('p1').category, '视频会员')
  assert.equal(st.getGoods('p1').parent_category, '数字权益')
  assert.ok(prog.includes(3), '应汇报到第 3 页')
  // 再次全量：p1 涨价 1→1.5，应记 1 条上游调价
  pages[1].items[0].salesPrice = 1.5
  const out2 = await sync.syncAllGoods({ refreshCats: false })
  assert.equal(out2.priceChanges, 1)
  assert.equal(st.getGoods('p1').stock_price, 1.5)
  // 详情同步：单商品
  const dshop = { goodsDetail: async () => ({ goodsId: 'p3', name: 'C', salesPrice: 3.5, goodsType: 1, status: 1, stockCount: 7, goodsDetail: '<p>OK</p>' }) }
  const sync2 = createSync({ store: st, shop: dshop, publisher: {}, cfg: {} })
  const dr = await sync2.refreshGoodsDetail('p3')
  assert.equal(dr.goods.stock_count, 7)
  assert.equal(dr.goods.stock_price, 3.5)
  st.close()
}

// 18. 草稿全字段（标题/内容/售价/原价/库存/规格/图片/运费）：校验 + 发布载荷
{
  const st = createVoucherStore(':memory:')
  st.upsertGoods([{ goodsId: 'm1', name: '多规格测试商品', salesPrice: 10, goodsType: 1, status: 1, imgUrl: 'http://x/a.png' }])
  const sees = []
  const cli = {
    publishItem: async (a) => { sees.push(a); return { item_id: `XY-${sees.length}`, cat_name: '虚拟商品 > 会员' } },
    itemUpdate: async () => ({}),
  }
  const pub = createPublisher({ store: st, cli, shop: {}, cfg: { markupRate: 20, markupFixed: 0 }, downloadImage: async (u) => `/tmp/${String(u).split('/').pop()}` })
  const d = pub.createDraft('m1').draft
  assert.equal(d.original_price, 0)
  assert.equal(d.stock, 1)
  assert.deepEqual(d.specs, [])
  // 单规格：全字段编辑
  const u1 = pub.updateDraft(d.id, {
    title: '测试标题 30 字以内', desc: '这是商品内容\n支持自动发货', price: 19.9, originalPrice: 29.9, stock: 5,
    delivery: '包邮', images: ['http://x/a.png', 'http://x/b.png'], specs: [], skuRows: [],
  })
  assert.equal(u1.title, '测试标题 30 字以内')
  assert.equal(u1.original_price, 29.9)
  assert.equal(u1.stock, 5)
  assert.equal(u1.delivery, '包邮')
  assert.equal(u1.images.length, 2)
  const p1 = await pub.publish(d.id, { confirm: true })
  assert.equal(p1.itemId, 'XY-1')
  assert.equal(st.getBinding('XY-1').xianyu_category, '虚拟商品 > 会员')
  assert.equal(st.getDraft(d.id).xianyu_category, '虚拟商品 > 会员')
  const sent = sees[0]
  assert.equal(sent.quantity, 5, '单规格库存传给 worker publish.quantity')
  assert.equal(sent.price, 19.9)
  assert.equal(sent.originalPrice, 29.9)
  assert.equal(sent.delivery, '包邮')
  assert.deepEqual(sent.images, ['/tmp/a.png', '/tmp/b.png'])
  assert.equal(sent.specs, undefined, '单规格不传 specs')
  // 多规格
  st.upsertGoods([{ goodsId: 'm2', name: '多规格商品2', salesPrice: 10, goodsType: 1, status: 1, imgUrl: 'http://x/a.png' }])
  const d2 = pub.createDraft('m2').draft
  assert.throws(() => pub.updateDraft(d2.id, { specs: [{ name: '版本', values: ['1天', '7天'] }], skuRows: [] }), /规格组合/)
  assert.throws(() => pub.updateDraft(d2.id, { stock: 0 }), /库存/)
  const u2 = pub.updateDraft(d2.id, {
    specs: [{ name: '版本', values: ['1天', '7天'] }],
    skuRows: [
      { specs: { 版本: '1天' }, price: 12, stock: 10 },
      { specs: { 版本: '7天' }, price: 50, stock: 3 },
    ],
  })
  assert.equal(u2.specs.length, 1)
  assert.equal(u2.sku_rows.length, 2)
  await pub.publish(d2.id, { confirm: true })
  const sent2 = sees[1]
  assert.equal(sent2.specs[0].name, '版本')
  assert.equal(sent2.skuRows.length, 2)
  assert.equal(sent2.skuRows[1].stock, 3)
  // 已发布草稿不能再改
  assert.throws(() => pub.updateDraft(d.id, { title: 'x' }), /已发布/)
  // pricePreview 只针对 enabled && on_sale
  st.updateBinding('XY-1', { onSale: 0 })
  st.upsertGoods([{ goodsId: 'm2', name: '多规格商品2', salesPrice: 12, goodsType: 1, status: 1 }])
  const pv = pub.pricePreview()
  assert.equal(pv.length, 1, '已下架的 XY-1 不参与改价预览，仅在售的 XY-2 参与')
  assert.equal(pv[0].itemId, 'XY-2')
  st.close()
}

// 19. 定时/全量工具：voucher_draft_update / voucher_categories / voucher_price_changes / voucher_goods_sync_all / voucher_goods_detail_sync
{
  const st = createVoucherStore(':memory:')
  st.saveCategories([{ id: 1, name: '一级', children: [{ id: 2, name: '二级' }] }])
  st.upsertGoods([{ goodsId: 't1', name: '工具测试卡', salesPrice: 2, goodsType: 1, status: 1, dirIds: [2], imgUrl: 'http://x/a.png' }])
  const shop = {
    goodsDirs: async () => [{ id: 1, name: '一级', children: [{ id: 2, name: '二级' }] }],
    goodsDetail: async () => ({ goodsId: 't1', name: '工具测试卡', salesPrice: 2.5, goodsType: 1, status: 1, stockCount: 3 }),
    goodsList: async () => ({ allCount: 1, allPage: 1, items: [{ goodsId: 't1', name: '工具测试卡', salesPrice: 2.5, goodsType: 1, status: 1, dirIds: [2] }] }),
  }
  const pub = createPublisher({ store: st, cli: { publishItem: async () => ({ item_id: 'X' }) }, shop, cfg: { markupRate: 20 }, downloadImage: async () => '/tmp/x.png' })
  const sy = createSync({ store: st, shop, publisher: pub, cfg: { markupRate: 20 } })
  const tools = createVoucherTools({ store: st, shop, cli: fakeCli, publisher: pub, fulfill, sync: sy, cfg: { markupRate: 20 } })
  assert.equal(tools.length, 42, '工具总数应为 40（第 4 轮新增 status_check / notifications；第 13 轮新增 data_export / data_import）')
  const by = Object.fromEntries(tools.map((t) => [t.name, t]))
  const cats = await by.voucher_categories.execute({})
  assert.equal(cats.data.length, 1)
  assert.equal(cats.data[0].children[0].name, '二级')
  const sa = await by.voucher_goods_sync_all.execute({})
  assert.equal(sa.data.saved, 1)
  assert.equal(st.getGoods('t1').stock_price, 2.5)
  const changes = await by.voucher_price_changes.execute({})
  assert.ok(changes.data.items.length >= 1, '全量同步应记录上游调价 2→2.5')
  assert.ok(typeof changes.data.total === 'number')
  const ds = await by.voucher_goods_detail_sync.execute({ gid: 't1' })
  assert.equal(ds.data.goods.stock_count, 3)
  const dr = pub.createDraft('t1')
  const up = await by.voucher_draft_update.execute({ draftId: dr.draft.id, title: '工具改的标题', stock: 7, images: ['http://x/a.png'] })
  assert.equal(up.ok, true)
  assert.equal(up.data.stock, 7)
  assert.equal(up.data.title, '工具改的标题')
  st.close()
}

// 20. 第三轮：定价策略 / 上游调价拉取 / 分页 / 绑定改价同步 / 规范落库 + AI 提示词
{
  // 20a. 定价策略纯函数：建议价保底、阈值判定
  const s = { markupRate: 20, markupFixed: 0, costChangeMinPct: 1, autoPriceMinDiff: 0, minProfit: 0, minMarginPct: 0 }
  assert.equal(priceFor(10, s), 12)
  assert.equal(floorPrice(10, { minProfit: 3 }), 13)
  assert.equal(suggestedPrice(10, { ...s, minProfit: 3 }), 13, '最低利润保底应高于加价规则')
  assert.equal(suggestedPrice(10, { ...s, minMarginPct: 40 }), 14, '最低毛利率保底应生效')
  const small = evaluatePriceChange({ oldCost: 10, newCost: 10.05, oldSale: 12, settings: s })
  assert.equal(small.action, 'skip')
  assert.match(small.reason, /未达阈值/)
  const big = evaluatePriceChange({ oldCost: 10, newCost: 11, oldSale: 12, settings: s })
  assert.equal(big.action, 'apply')
  assert.equal(big.newSale, 13.2)
  const diffSkip = evaluatePriceChange({ oldCost: 10, newCost: 11, oldSale: 13.2, settings: { ...s, autoPriceMinDiff: 1 } })
  assert.equal(diffSkip.action, 'skip')
  assert.match(diffSkip.reason, /最小价差/)

  const st = createVoucherStore(':memory:')
  st.upsertGoods([{ goodsId: 'a1', name: '策略测试卡', salesPrice: 10, goodsType: 1, status: 1, imgUrl: 'http://x/a.png' }])
  const seen = []
  const cli = {
    publishItem: async () => ({ item_id: 'P1', cat_name: '虚拟 > 卡券' }),
    itemUpdate: async (id, patch) => { seen.push([id, patch]); return { ok: true } },
  }
  const pub = createPublisher({ store: st, cli, shop: {}, cfg: s, downloadImage: async () => '/tmp/a.png' })
  const d = pub.createDraft('a1').draft
  assert.equal(d.price, 12)
  await pub.publish(d.id, { confirm: true })
  assert.equal(st.getBinding('P1').applied_cost, 10, '发布绑定应记录 applied_cost')

  // 上游涨到 10.05（+0.5% 未达 1%）→ 预览/应用都不改
  st.upsertGoods([{ goodsId: 'a1', name: '策略测试卡', salesPrice: 10.05, goodsType: 1, status: 1 }])
  let pv = pub.pricePreview()
  assert.equal(pv.length, 1)
  assert.equal(pv[0].action, 'skip')
  const skipRes = await pub.priceApply({ confirm: true })
  assert.equal(skipRes.applied, 0)
  assert.equal(skipRes.skipped, 1)
  assert.equal(seen.length, 0)
  // 上游涨到 11（+10%）→ 触发，应用后更新闲鱼价并写历史
  st.upsertGoods([{ goodsId: 'a1', name: '策略测试卡', salesPrice: 11, goodsType: 1, status: 1 }])
  pv = pub.pricePreview()
  assert.equal(pv[0].action, 'apply')
  assert.equal(pv[0].newSale, 13.2)
  const apRes = await pub.priceApply({ confirm: true })
  assert.equal(apRes.applied, 1)
  assert.deepEqual(seen[seen.length - 1], ['P1', { price: '13.2' }])
  assert.equal(st.getBinding('P1').sale_price, 13.2)
  assert.equal(st.getBinding('P1').applied_cost, 11)

  // 20b. 手动改绑定售价：需 confirm、真实调用闲鱼改价、写历史；下架不可改
  const noConfirm = await pub.saveBindingPrice('P1', { salePrice: 15, syncPrice: true })
  assert.equal(noConfirm.needsConfirm, true)
  const same = await pub.saveBindingPrice('P1', { salePrice: 13.2, syncPrice: true, confirm: true })
  assert.equal(same.changed, false)
  const saved = await pub.saveBindingPrice('P1', { salePrice: 15, syncPrice: true, confirm: true })
  assert.equal(saved.synced, true)
  assert.equal(st.getBinding('P1').sale_price, 15)
  assert.deepEqual(seen[seen.length - 1], ['P1', { price: '15' }])
  assert.equal(st.listPriceHistory()[0].reason, 'manual')
  st.updateBinding('P1', { onSale: 0 })
  await assert.rejects(() => pub.saveBindingPrice('P1', { salePrice: 16, syncPrice: true, confirm: true }), /已下架/)
  assert.equal(st.getBinding('P1').sale_price, 15, '下架改价失败不应改本地')

  // 20c. 分页：默认 20、可选 20/50/100，pageSlice 元信息
  const stp = createVoucherStore(':memory:')
  const many = Array.from({ length: 45 }, (_, i) => ({ goodsId: `pg${i}`, name: `分页商品${String(i).padStart(2, '0')}`, salesPrice: 1, goodsType: 1, status: 1 }))
  stp.upsertGoods(many)
  const p1 = stp.queryGoods({ page: 1, pageSize: 20 })
  assert.equal(p1.items.length, 20)
  assert.equal(p1.total, 45)
  assert.equal(p1.pages, 3)
  const p3 = stp.queryGoods({ page: 3, pageSize: 20 })
  assert.equal(p3.items.length, 5)
  const p50 = stp.queryGoods({ page: 1, pageSize: 50 })
  assert.equal(p50.items.length, 45)
  assert.equal(p50.pages, 1)
  stp.close()

  // 20d. 上游调价拉取：分页 + 去重 + 回写本地拿货价 + 提前停止
  const st2 = createVoucherStore(':memory:')
  st2.upsertGoods([
    { goodsId: 'g1', name: '甲', salesPrice: 10, goodsType: 1, status: 1 },
    { goodsId: 'g2', name: '乙', salesPrice: 20, goodsType: 1, status: 1 },
  ])
  const adjustCalls = []
  const adjustShop = {
    adjustPricePage: async ({ nowPage }) => {
      adjustCalls.push(nowPage)
      if (nowPage === 1) {
        return {
          allCount: 3, allPage: 2,
          items: [
            { gid: 'g1', name: '甲', oldPrice: 8, newPrice: 11, state: 1, changedAt: '2026-12-22 10:00:00' },
            { gid: 'g2', name: '乙', oldPrice: 20, newPrice: 19.5, state: 2, changedAt: '2026-12-22 09:00:00' },
          ],
        }
      }
      return { allCount: 3, allPage: 2, items: [{ gid: 'g3', name: '未收录', oldPrice: 1, newPrice: 1.2, state: 1, changedAt: '2026-12-21 09:00:00' }] }
    },
  }
  const sy2 = createSync({ store: st2, shop: adjustShop, publisher: { pricePreview: () => [] }, cfg: s })
  const ar = await sy2.refreshAdjustPrices({ maxPages: 5, everyPage: 20 })
  assert.equal(ar.pages, 2)
  assert.equal(ar.fetched, 3)
  assert.equal(ar.inserted, 3)
  assert.equal(ar.goodsUpdated, 2, '本地只有 g1/g2，g3 不存在不更新')
  assert.equal(st2.getGoods('g1').stock_price, 11)
  assert.equal(st2.getGoods('g2').stock_price, 19.5)
  assert.equal(st2.getGoods('g2').state, 0, '调价页 State=2 暂停 → 本地下架')
  assert.equal(ar.priceChanges, 2)
  const listAdjust = st2.listUpstreamPriceChanges({ page: 1, pageSize: 20 })
  assert.equal(listAdjust.total, 3)
  assert.equal(listAdjust.items[0].gid, 'g1')
  // 再拉一次：全重复，非 full 时第 2 页无新增 → 提前停（第 1 页仍拉，第 2 页发现 inserted=0 后停）
  const ar2 = await sy2.refreshAdjustPrices({ maxPages: 5 })
  assert.equal(ar2.inserted, 0)
  assert.equal(ar2.goodsUpdated, 0)
  assert.equal(ar2.pages, 2)

  // 20e. 规范落库：拉取文档 + 基线规则 + 自定义规则参与校验 + AI 提示词注入
  const st3 = createVoucherStore(':memory:')
  const html = '<html><head><title>闲鱼社区卖家服务协议</title></head><body><p>最新版本日期：2026年5月27日 生效日期：2026年6月15日</p><p>卖家不得发布夸大宣传信息。</p></body></html>'
  const fakeFetch = async (url) => ({ ok: true, status: 200, text: async () => html, url })
  const sr = await syncComplianceDocs({ store: st3, fetchImpl: fakeFetch, extraSources: [{ key: 'extra-rule', title: '社区信息发布规范', url: 'https://example.com/rules' }] })
  assert.equal(sr.docs.length, 5)
  assert.ok(sr.docs.every((x) => x.ok))
  assert.equal(sr.rules, BASELINE_RULES.length)
  assert.match(sr.docs[0].version, /2026年5月27日/)
  assert.equal(st3.listComplianceDocs().length, 5)
  assert.equal(st3.complianceMeta().ruleCount, BASELINE_RULES.length)
  st3.saveComplianceRules([{ code: 'custom-test', category: '测试', title: '测试禁用词', content: '测试', level: 'block', keywords: ['测试禁词XYZ'], source: '测试表' }])
  const rules = st3.listComplianceRules()
  const hit = checkCompliance({ title: '正常标题', desc: '包含测试禁词XYZ' }, { rules })
  assert.equal(hit.ok, false)
  assert.ok(hit.errors.some((x) => x.includes('测试禁用词')))
  assert.ok(hit.hits.some((x) => x.source === '测试表'))
  const pass = checkCompliance({ title: '豆包会员月卡', desc: '虚拟商品，自动发货，发出后不退不换' }, { rules })
  assert.equal(pass.ok, true)
  const prompt = buildCopyPrompt({ store: st3, goods: { name: '豆包会员月卡', stock_price: 10, category: '会员' }, draft: { title: '旧标题', desc: '旧正文', price: 12 } })
  assert.match(prompt.prompt, /测试禁用词/)
  assert.match(prompt.prompt, /闲鱼社区卖家服务协议/)
  assert.match(prompt.prompt, /二次验证/)
  assert.ok(prompt.prompt.length > 1000)
  assert.ok(prompt.ruleCount >= BASELINE_RULES.length + 1)

  // 20f. 新工具：调价同步/列表、规范/提示词、分页商品列表
  const shopFn = () => adjustShop
  const sy3 = createSync({ store: st2, shop: shopFn, publisher: { pricePreview: () => [] }, cfg: s })
  const pub3 = createPublisher({ store: st2, cli, shop: shopFn, cfg: s, downloadImage: async () => '/tmp/a.png' })
  const tools = createVoucherTools({ store: st2, shop: shopFn, cli, publisher: pub3, fulfill, sync: sy3, cfg: s })
  assert.equal(tools.length, 42)
  const by = Object.fromEntries(tools.map((t) => [t.name, t]))
  const gl = await by.voucher_goods_list.execute({ page: 1, pageSize: 20 })
  assert.equal(gl.ok, true)
  assert.equal(gl.data.total, 2)
  assert.ok(gl.data.items.every((x) => typeof x.sale_price === 'number'))
  const as = await by.voucher_price_adjust_sync.execute({ maxPages: 2 })
  assert.equal(as.ok, true)
  assert.equal(as.data.pages, 2)
  const al = await by.voucher_price_adjust_list.execute({ page: 1, pageSize: 20 })
  assert.equal(al.ok, true)
  assert.equal(al.data.total, 3)
  const cr = await by.voucher_compliance_rules.execute({})
  assert.equal(cr.ok, true)
  assert.deepEqual(cr.data.rules, [])
  st3.saveComplianceRules(BASELINE_RULES)
  const tools3 = createVoucherTools({ store: st3, shop: shopFn, cli, publisher: pub3, fulfill, sync: sy3, cfg: s })
  const by3 = Object.fromEntries(tools3.map((t) => [t.name, t]))
  const cr3 = await by3.voucher_compliance_rules.execute({})
  assert.equal(cr3.data.rules.length, BASELINE_RULES.length + 1, '基线规则 + 前面写入的 custom-test')
  assert.equal(cr3.data.meta.ruleCount, BASELINE_RULES.length + 1)
  const cp = await by3.voucher_compliance_prompt.execute({ title: '测试标题', desc: '测试正文', price: 9.9 })
  assert.equal(cp.ok, true)
  assert.match(cp.data.prompt, /测试标题/)
  const cc = await by3.voucher_compliance_check.execute({ title: '微信加我', desc: '站外' })
  assert.equal(cc.ok, true)
  assert.equal(cc.data.ok, false)
  st.close(); st2.close(); st3.close()
}

// 21. 第四轮：分段加价模板 / 推荐策略 / 状态一致性检测 / 通知 / 技能安装
{
  // 21a. 分段模板公式与区间边界（左闭右开）
  const ts = { ...RECOMMENDED_POLICY, markupRate: 20, markupFixed: 0, markupTiers: DEFAULT_MARKUP_TIERS }
  assert.equal(markupTierFor(0.6, ts).templateId, 472)
  assert.equal(markupTierFor(0.99, ts).templateId, 472)
  assert.equal(markupTierFor(1, ts).templateId, 473, '成本=1 落入第二段')
  assert.equal(markupTierFor(5, ts).templateId, 474, '成本=5 落入第三段')
  assert.equal(markupTierFor(20, ts).templateId, 475)
  assert.equal(markupTierFor(50, ts).templateId, 476)
  assert.equal(markupTierFor(100, ts).templateId, 477)
  assert.equal(markupTierFor(500, ts).templateId, 477)
  assert.equal(priceFor(0.6, ts), 0.9, '0.6 × 1.5')
  assert.equal(priceFor(0.99, ts), 1.49)
  assert.equal(priceFor(1, ts), 1.15)
  assert.equal(priceFor(4.99, ts), 5.74)
  assert.equal(priceFor(5, ts), 5.5)
  assert.equal(priceFor(20, ts), 21.6)
  assert.equal(priceFor(50, ts), 53)
  assert.equal(priceFor(100, ts), 105)
  assert.equal(priceFor(200, ts), 210)
  const ex = pricingExplain(0.6, ts)
  assert.equal(ex.mode, 'tiered')
  assert.equal(ex.tier.templateId, 472)
  assert.equal(ex.rate, 50)
  assert.equal(ex.suggestedPrice, 0.9)
  assert.equal(suggestedPrice(0.1, ts), 0.2, '最低利润 ¥0.10 兜底：0.1×1.5=0.15 < 0.2')
  assert.equal(priceFor(10, { ...ts, markupMode: 'flat' }), 12, 'flat 模式走统一加价率 20%')
  assert.equal(pricingExplain(10, { ...ts, markupMode: 'flat' }).tier, null)
  const norm = normalizeMarkupTiers([{ template_id: 472, name: '超低', rate: 50, min_cost: 0, max_cost: 1 }])
  assert.equal(norm[0].templateId, 472)
  assert.equal(norm[0].maxCost, 1)
  // 推荐策略阈值：拿货价 0.6→0.62(+3.33%) 但建议价差 0.03 < 0.10 → 不改；0.6→0.70 建议价差 0.15 → 改
  const smallTier = evaluatePriceChange({ oldCost: 0.6, newCost: 0.62, oldSale: 0.9, settings: ts })
  assert.equal(smallTier.action, 'skip')
  assert.match(smallTier.reason, /最小价差/)
  const bigTier = evaluatePriceChange({ oldCost: 0.6, newCost: 0.7, oldSale: 0.9, settings: ts })
  assert.equal(bigTier.action, 'apply')
  assert.equal(bigTier.newSale, 1.05)
  assert.equal(bigTier.tier, '分段1·超低价')
  assert.equal(bigTier.markupRate, 50)

  // 21b. 模板落库：首次 seed 默认 6 段，保存覆盖，重启不丢
  const stT = createVoucherStore(':memory:')
  assert.equal(stT.seedMarkupTiers().length, 6)
  assert.equal(stT.listMarkupTiers().length, 6)
  assert.equal(stT.listMarkupTiers()[0].templateId, 472)
  stT.saveMarkupTiers([{ templateId: 472, name: '改过', rate: 60, minCost: 0, maxCost: 2 }])
  assert.equal(stT.listMarkupTiers().length, 1)
  assert.equal(stT.listMarkupTiers()[0].rate, 60)
  assert.throws(() => stT.saveMarkupTiers([]), /至少需要一个加价分段/)
  // seed 不覆盖已有
  assert.equal(stT.seedMarkupTiers().length, 1)
  stT.close()

  // 21c. 状态一致性检测：预览 / 自动下架 / 去重 / 恢复提醒 / 仅通知 / 拉取失败不误下架
  const st = createVoucherStore(':memory:')
  st.upsertGoods([
    { goodsId: 's1', name: '状态测试卡', salesPrice: 10, goodsType: 1, status: 1 },
    { goodsId: 's2', name: '通知测试卡', salesPrice: 20, goodsType: 1, status: 1 },
  ])
  st.upsertBinding({ xianyuItemId: 'ITEM1', title: '闲鱼状态卡', gid: 's1', costPrice: 10, salePrice: 12, enabled: 1, onSale: 1 })
  st.upsertBinding({ xianyuItemId: 'ITEM2', title: '闲鱼通知卡', gid: 's2', costPrice: 20, salePrice: 24, enabled: 1, onSale: 1 })
  const details = {
    s1: { goodsId: 's1', name: '状态测试卡', salesPrice: 10, goodsType: 1, status: 1 },
    s2: { goodsId: 's2', name: '通知测试卡', salesPrice: 20, goodsType: 1, status: 1 },
  }
  const offlineCalls = []
  const cli = { itemOffline: async (id) => { offlineCalls.push(id); return { ok: true } } }
  const shop = { goodsDetail: async (gid) => { const d = details[gid]; if (d instanceof Error) throw d; return d } }
  const mon = createStatusMonitor({ store: st, shop, cli, cfg: { autoOffline: true }, logger: () => {} })
  // 基线：都在售 → 无问题
  let r = await mon.check({ confirm: false })
  assert.equal(r.items.length, 0)
  assert.equal(r.total, 2)
  // s1 禁售、s2 在售；预览不写库不下架
  details.s1.status = 3
  r = await mon.check({ confirm: false })
  assert.equal(r.items.length, 1)
  assert.equal(r.items[0].action, 'offline')
  assert.equal(offlineCalls.length, 0)
  assert.equal(st.getBinding('ITEM1').on_sale, 1)
  assert.equal(st.getGoods('s1').state, 1)
  assert.equal(st.queryNotifications({}).total, 0)
  // 确认执行：自动下架 s1 + 写通知事件
  r = await mon.check({ confirm: true })
  assert.deepEqual(r.offlined, ['ITEM1'])
  assert.deepEqual(offlineCalls, ['ITEM1'])
  assert.equal(st.getBinding('ITEM1').on_sale, 0)
  assert.equal(st.getGoods('s1').state, 3)
  assert.equal(st.queryNotifications({}).total, 1)
  assert.equal(st.queryNotifications({}).items[0].kind, 'upstream_offline')
  assert.equal(st.unreadNotificationCount(), 1)
  // 再跑：已下架 → action=none，不重复通知
  r = await mon.check({ confirm: true })
  assert.equal(r.offlined.length, 0)
  assert.equal(r.items.length, 0)
  assert.equal(st.queryNotifications({}).total, 1)
  // 上游恢复在售：提醒一次手动上架，不自动上架
  details.s1.status = 1
  r = await mon.check({ confirm: true })
  assert.equal(r.items.length, 1)
  assert.equal(r.items[0].action, 'restored')
  assert.equal(r.items[0].notified, true)
  assert.equal(st.getGoods('s1').state, 1)
  assert.equal(st.getBinding('ITEM1').on_sale, 0)
  assert.equal(st.queryNotifications({}).total, 2)
  assert.equal(st.queryNotifications({}).items[0].kind, 'upstream_restored')
  r = await mon.check({ confirm: true })
  assert.equal(r.items.length, 0, '恢复提醒去重/状态已归一后不再提醒')
  // s2 暂停 + autoOffline=false：只通知，不下架
  details.s2.status = 2
  r = await mon.check({ confirm: true, autoOffline: false })
  assert.equal(r.items.length, 1)
  assert.equal(r.items[0].action, 'notify')
  assert.equal(r.offlined.length, 0)
  assert.deepEqual(offlineCalls, ['ITEM1'])
  assert.equal(st.getBinding('ITEM2').on_sale, 1)
  assert.equal(st.queryNotifications({}).total, 3)
  assert.equal(st.queryNotifications({}).items[0].kind, 'upstream_down')
  r = await mon.check({ confirm: true, autoOffline: false })
  assert.equal(r.items.length, 1)
  assert.equal(r.items[0].notified, false, '同商品同异常状态去重')
  assert.equal(st.queryNotifications({}).total, 3)
  // 详情拉取抛错：记 errors，不误下架
  details.s2 = new Error('上游超时')
  r = await mon.check({ confirm: true })
  assert.equal(r.errors.length, 1)
  assert.match(r.errors[0].error, /上游超时/)
  assert.equal(st.getBinding('ITEM2').on_sale, 1)
  // 通知查询与全部已读
  const nt = st.queryNotifications({ state: 'unread', page: 1, pageSize: 20 })
  assert.equal(nt.total, 3)
  assert.equal(nt.pages, 1)
  assert.equal(st.markAllNotificationsRead(), 3)
  assert.equal(st.unreadNotificationCount(), 0)
  // 工具层：voucher_status_check（确认）+ voucher_notifications
  details.s2 = { goodsId: 's2', name: '通知测试卡', salesPrice: 20, goodsType: 1, status: 1 }
  const pubT = createPublisher({ store: st, cli, shop, cfg: ts, downloadImage: async () => '/tmp/a.png' })
  const syT = createSync({ store: st, shop, publisher: pubT, cfg: ts })
  const toolsT = createVoucherTools({ store: st, shop, cli, publisher: pubT, fulfill, sync: syT, cfg: ts, statusMonitor: mon })
  const byT = Object.fromEntries(toolsT.map((t) => [t.name, t]))
  const sc = await byT.voucher_status_check.execute({ confirm: false })
  assert.equal(sc.ok, true)
  assert.equal(sc.data.total, 2)
  const nl = await byT.voucher_notifications.execute({ page: 1, pageSize: 20 })
  assert.equal(nl.ok, true)
  assert.equal(nl.data.total, 3)
  assert.equal(nl.data.unread, 0)
  const sg = await byT.voucher_settings_get.execute({})
  assert.equal(sg.data.markupMode, 'tiered')
  assert.equal(sg.data.statusCheckSeconds, 600)
  assert.equal(sg.data.recommended.costChangeMinPct, 3)
  // 模板/状态设置通过设置工具写入
  await byT.voucher_settings_set.execute({ markupTiers: DEFAULT_MARKUP_TIERS, markupMode: 'tiered', statusCheckSeconds: 30, notifyDesktop: false })
  assert.equal(st.listMarkupTiers().length, 6)
  assert.equal(st.getSetting('statusCheckSeconds'), '60', '最小 60 秒')
  assert.equal(st.getSetting('notifyDesktop'), '0')
  // 延迟发货与订单 IM 通知设置
  await byT.voucher_settings_set.execute({ deliveryDelayMinutes: 5, orderNotifyEnabled: true, orderNotifyTemplate: '已收到 {order_no}' })
  assert.equal(st.getSetting('deliveryDelayMinutes'), '5')
  assert.equal(st.getSetting('orderNotifyEnabled'), '1')
  assert.equal(st.getSetting('orderNotifyTemplate'), '已收到 {order_no}')
  const sg2 = await byT.voucher_settings_get.execute({})
  assert.equal(sg2.data.deliveryDelayMinutes, 5)
  assert.equal(sg2.data.orderNotifyEnabled, true)
  assert.equal(sg2.data.orderNotifyTemplate, '已收到 {order_no}')
  st.close()

  // 21d. 技能安装：安装到目标目录 + .builtin.json 标记；用户同名目录跳过；重复版本跳过；卸载只删自己的
  const target = mkdtempSync(join(tmpdir(), 'voucher-skills-'))
  const builtin = new URL('../builtin-skills', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
  const r1 = installBuiltinSkills({ builtinDir: builtin, targetDir: target, version: '9.9.9', log: () => {} })
  assert.deepEqual([...r1.installed].sort(), ['card-voucher', 'vyra-ad-guide'])
  const r2 = installBuiltinSkills({ builtinDir: builtin, targetDir: target, version: '9.9.9', log: () => {} })
  assert.deepEqual(r2.installed, [])
  assert.deepEqual([...r2.skipped].sort(), ['card-voucher', 'vyra-ad-guide'])
  const marker = JSON.parse(readFileSync(join(target, 'card-voucher', '.builtin.json'), 'utf8'))
  assert.equal(marker.from, BUILTIN_SKILL_OWNER)
  const skillText = readFileSync(join(target, 'card-voucher', 'SKILL.md'), 'utf8')
  assert.match(skillText, /name:\s*card-voucher/)
  assert.match(skillText, /voucher_status_check/)
  assert.match(skillText, /472/)
  // 用户自装同名目录：不覆盖
  rmSync(join(target, 'card-voucher'), { recursive: true, force: true })
  mkdirSync(join(target, 'card-voucher'), { recursive: true })
  writeFileSync(join(target, 'card-voucher', 'SKILL.md'), 'user own skill')
  const r3 = installBuiltinSkills({ builtinDir: builtin, targetDir: target, version: '9.9.9', log: () => {} })
  assert.deepEqual([...r3.skipped].sort(), ['card-voucher', 'vyra-ad-guide'])
  assert.equal(readFileSync(join(target, 'card-voucher', 'SKILL.md'), 'utf8'), 'user own skill')
  // 卸载：只删带本插件标记的目录
  assert.deepEqual(uninstallBuiltinSkills({ targetDir: target, log: () => {} }), [])
  rmSync(join(target, 'card-voucher'), { recursive: true, force: true })
  installBuiltinSkills({ builtinDir: builtin, targetDir: target, version: '9.9.8', log: () => {} })
  assert.deepEqual(uninstallBuiltinSkills({ targetDir: target, log: () => {} }), ['card-voucher'])
  assert.equal(existsSync(join(target, 'vyra-ad-guide', 'SKILL.md')), true, '共享广告技能卸载时保留')
  rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

// 22. 第五轮：草稿移出 + 绑定全字段草稿/同步 + 上下架/批量 + 新工具
{
  const st = createVoucherStore(':memory:')
  // 22a. 草稿默认排除已发布；published 过滤可查，drop 仅删本地草稿记录
  const da = st.addDraft({ gid: 'g1', title: '待处理草稿', desc: '自动发货', images: ['http://x/a.png'], price: 3, stock: 1, status: 'draft' })
  const dp = st.addDraft({ gid: 'g2', title: '已发布草稿', desc: '自动发货', images: ['http://x/a.png'], price: 4, stock: 1, status: 'published', itemId: 'OLD1' })
  assert.equal(st.listDrafts().length, 1, '默认草稿列表不含已发布')
  assert.equal(st.listDrafts()[0].id, da.id)
  assert.equal(st.queryDrafts({ status: 'published' }).total, 1)
  assert.equal(st.queryDrafts({ status: 'published' }).items[0].id, dp.id)
  assert.equal(st.queryDrafts({}).total, 1)
  st.deleteDraft(dp.id)
  assert.equal(st.getDraft(dp.id), null)

  // 22b. 绑定全字段 + 本地编辑草稿 + 同步闲鱼
  st.upsertGoods([{ goodsId: 'g1', name: '测试卡', salesPrice: 2, goodsType: 1, status: 1 }])
  st.upsertBinding({
    xianyuItemId: 'B1', gid: 'g1', title: '旧标题', goodsName: '测试卡', costPrice: 2, salePrice: 3,
    description: '自动发货，卡密发出不退不换。', images: ['http://x/a.png'], originalPrice: 5, stock: 1,
    delivery: '无需邮寄', postPrice: 0, specs: [], skuRows: [], onSale: 1,
  })
  let b = st.getBinding('B1')
  assert.deepEqual(b.images, ['http://x/a.png'])
  assert.equal(b.stock, 1)
  assert.equal(b.edit_draft, null)
  const cliCalls = []
  const fakeCli2 = {
    itemUpdate: async (id, patch) => { cliCalls.push(['update', id, patch]); return { ok: true } },
    itemOnline: async (id) => { cliCalls.push(['online', id]); return { ok: true, already: false } },
    itemOffline: async (id) => { cliCalls.push(['offline', id]); return { ok: true } },
  }
  const pub2 = createPublisher({ store: st, cli: fakeCli2, shop: fakeShop, cfg: { markupRate: 20 }, downloadImage: async () => '/tmp/a.png' })
  const dr = pub2.saveBindingDraft('B1', { title: '新标题（草稿）', stock: 5, price: 4.5 })
  assert.equal(dr.saved, true)
  assert.equal(dr.synced, false)
  assert.equal(st.getBinding('B1').title, '旧标题', '保存草稿不改线上绑定字段')
  assert.equal(st.getBinding('B1').edit_draft.title, '新标题（草稿）')
  assert.equal(st.getBinding('B1').edit_draft.stock, 5)
  assert.equal(cliCalls.length, 0, '保存草稿不调用闲鱼')
  const noConfirm = await pub2.syncBindingEdit('B1', {}, { confirm: false })
  assert.equal(noConfirm.needsConfirm, true)
  const sy = await pub2.syncBindingEdit('B1', {}, { confirm: true })
  assert.equal(sy.synced, true)
  assert.equal(sy.changed, true)
  assert.deepEqual(cliCalls.map((x) => x[0]), ['update'])
  assert.equal(cliCalls[0][2].title, '新标题（草稿）')
  assert.equal(cliCalls[0][2].price, '4.5')
  const afterSync = st.getBinding('B1')
  assert.equal(afterSync.title, '新标题（草稿）')
  assert.equal(afterSync.sale_price, 4.5)
  assert.equal(afterSync.stock, 5)
  assert.equal(afterSync.edit_draft, null, '同步成功后清空本地编辑草稿')

  // 22c. 上下架与批量
  const off = await pub2.offline('B1', { confirm: true })
  assert.equal(off.onSale, 0)
  assert.equal(st.getBinding('B1').on_sale, 0)
  const offAgain = await pub2.offline('B1', { confirm: true })
  assert.equal(offAgain.already, true)
  await assert.rejects(() => pub2.syncBindingEdit('B1', { title: '下架也能改标题' }, { confirm: true }), /已下架/)
  // 下架也能保存本地草稿
  const draftOff = pub2.saveBindingDraft('B1', { title: '下架保存草稿' })
  assert.equal(draftOff.saved, true)
  const onNoConfirm = await pub2.online('B1', { confirm: false })
  assert.equal(onNoConfirm.needsConfirm, true)
  const on = await pub2.online('B1', { confirm: true })
  assert.equal(on.onSale, 1)
  assert.equal(on.already, false)
  assert.equal(st.getBinding('B1').on_sale, 1)
  const onAgain = await pub2.online('B1', { confirm: true })
  assert.equal(onAgain.already, true)
  // 上游失效禁止上架
  st.patchGoodsFromNotify({ goodsId: 'g1', status: 0 })
  await pub2.offline('B1', { confirm: true })
  await assert.rejects(() => pub2.online('B1', { confirm: true }), /上游商品当前已下架/)
  st.patchGoodsFromNotify({ goodsId: 'g1', status: 1 })
  const batchNoConfirm = await pub2.batchStatus('online', ['B1'], { confirm: false })
  assert.equal(batchNoConfirm.needsConfirm, true)
  const batchOn = await pub2.batchStatus('online', ['B1', 'NOPE'], { confirm: true })
  assert.equal(batchOn.done.length, 1)
  assert.equal(batchOn.failed.length, 1)
  assert.equal(batchOn.failed[0].itemId, 'NOPE')
  const batchOff = await pub2.batchStatus('offline', ['B1'], { confirm: true })
  assert.equal(batchOff.done.length, 1)
  const batchOffSkip = await pub2.batchStatus('offline', ['B1'], { confirm: true })
  assert.equal(batchOffSkip.skipped.length, 1)

  // 22d. 新工具：40 个且存在 listing_online/offline/edit/batch + draft_list 可过滤 published
  const tools = createVoucherTools({ store: st, shop: fakeShop, cli: fakeCli2, publisher: pub2, fulfill, cfg: { markupRate: 20 } })
  assert.equal(tools.length, 42)
  const names = tools.map((t) => t.name)
  for (const n of ['voucher_listing_online', 'voucher_listing_offline', 'voucher_listings_batch_status', 'voucher_listing_edit']) assert.ok(names.includes(n), `缺少工具 ${n}`)
  const by = Object.fromEntries(tools.map((t) => [t.name, t]))
  const edDraft = await by.voucher_listing_edit.execute({ xianyuItemId: 'B1', title: '工具草稿', stock: 9 })
  assert.equal(edDraft.ok, true)
  assert.equal(edDraft.data.saved, true)
  assert.equal(edDraft.data.synced, false)
  assert.equal(st.getBinding('B1').edit_draft.title, '工具草稿')
  const toolOnlineNoConfirm = await by.voucher_listing_online.execute({ xianyuItemId: 'B1' })
  assert.equal(toolOnlineNoConfirm.data.needsConfirm, true)
  const dl = await by.voucher_draft_list.execute({ status: 'published' })
  assert.equal(dl.ok, true)
  st.close()
}

// 23. 自动发货链路防线：风控拒收、confirm 返回 ok:false、发送后确认前中断不重发、缺少买家/退款不采购
{
  const setup = () => {
    const st = createVoucherStore(':memory:')
    st.upsertGoods([{ goodsId: 'f1', name: '发货防线卡', salesPrice: 1, goodsType: 1, status: 1 }])
    st.upsertBinding({ xianyuItemId: 'F1', gid: 'f1', goodsName: '发货防线卡', costPrice: 1, salePrice: 2, enabled: 1, onSale: 1 })
    return st
  }
  const shopWith = (calls) => ({
    goodsDetail: async () => ({ goodsId: 'f1', goodsType: 1 }),
    orderCreate: async () => { calls.push('orderCreate'); return { orderNumber: 'CS-F', cards: [{ cardNo: '', cardPwd: 'PWD-F' }] } },
    orderDetail: async () => ({ orderNumber: 'CS-F', cards: [{ cardNo: '', cardPwd: 'PWD-F' }] }),
  })
  const baseOrder = { order_no: 'F-REJECT', item_id: 'F1', buyer_id: 'B-F', buyer_nick: '买家', quantity: 1, amount: 2 }

  // 23a. 服务端 code=200 但拒收/限流 → 不能当成功，不确认发货
  {
    const st = setup(); const calls = []
    const cli = { send: async () => { calls.push('send'); return { ok: true, ack: { code: 200, reject: 'flow_control', flow: true } } }, confirm: async () => { calls.push('confirm'); return { ok: true } } }
    const ff = createFulfill({ store: st, cli, shop: shopWith(calls), cfg: { ...cfg } })
    const r = await ff.processOrder(baseOrder)
    assert.equal(r.state, 'failed')
    assert.match(st.getOrder('F-REJECT').error, /send_failed:.*send_rejected/)
    assert.ok(calls.includes('orderCreate') && calls.includes('send'))
    assert.ok(!calls.includes('confirm'), '拒收时绝不能确认发货')
    st.close()
  }

  // 23b. confirm 业务失败返回 {ok:false}（不抛错）→ 保持 delivering，不能记 delivered / 记销售
  {
    const st = setup(); const calls = []
    let confirmOk = false
    const cli = { send: async () => { calls.push('send'); return { ok: true } }, confirm: async () => { calls.push('confirm'); return confirmOk ? { ok: true } : { ok: false, message: 'RISK' } } }
    const ff = createFulfill({ store: st, cli, shop: shopWith(calls), cfg: { ...cfg } })
    const r = await ff.processOrder(baseOrder)
    assert.equal(r.state, 'delivering')
    assert.match(st.getOrder('F-REJECT').error, /confirm_failed:RISK/)
    assert.equal(st.getOrder('F-REJECT').state, 'delivering')
    assert.equal(st.salesSummary().orders, 0)
    // 再次处理（仍在 NOT_SHIP）：只重试确认，不重发
    confirmOk = true
    const r2 = await ff.processOrder(baseOrder)
    assert.equal(r2.state, 'delivered')
    assert.equal(calls.filter((x) => x === 'send').length, 1, '确认重试不应重复发卡密')
    assert.equal(st.salesSummary().orders, 1)
    st.close()
  }

  // 23c. 发送成功后、确认前进程中断（sent_pending_confirm）→ 下一轮只确认不重发
  {
    const st = setup(); const calls = []
    const cli = { send: async () => { calls.push('send'); return { ok: true } }, confirm: async () => { calls.push('confirm'); return { ok: true } } }
    const ff = createFulfill({ store: st, cli, shop: shopWith(calls), cfg: { ...cfg } })
    st.createOrder({ orderNo: 'F-CRASH', accountId: '', buyerId: 'B-F', buyerNick: '买家', itemId: 'F1', quantity: 1, amount: 2, gid: 'f1' })
    st.updateOrder('F-CRASH', { state: 'delivering', error: 'sent_pending_confirm', cardshop_no: 'CS-F', cards_json: JSON.stringify([{ cardNo: '', cardPwd: 'PWD-F' }]) })
    const r = await ff.processOrder({ ...baseOrder, order_no: 'F-CRASH' })
    assert.equal(r.state, 'delivered')
    assert.equal(calls.filter((x) => x === 'send').length, 0, '已有 sent_pending_confirm 标记时不得重发')
    assert.equal(calls.filter((x) => x === 'confirm').length, 1)
    st.close()
  }

  // 23d. 缺少买家 ID / 退款中：不采购卡密
  {
    const st = setup(); const calls = []
    const cli = { send: async () => { calls.push('send'); return { ok: true } }, confirm: async () => { calls.push('confirm'); return { ok: true } } }
    const ff = createFulfill({ store: st, cli, shop: shopWith(calls), cfg: { ...cfg } })
    const r1 = await ff.processOrder({ ...baseOrder, order_no: 'F-NOBUYER', buyer_id: '' })
    assert.equal(r1.reason, 'missing_buyer')
    assert.equal(st.getOrder('F-NOBUYER').state, 'blocked')
    const r2 = await ff.processOrder({ ...baseOrder, order_no: 'F-REFUND', in_refund: true })
    assert.equal(r2.reason, 'in_refund')
    assert.equal(st.getOrder('F-REFUND').state, 'blocked')
    assert.equal(calls.length, 0, '缺少买家或退款中时不应下单/发送/确认')
    st.close()
  }

  // 23e. retryPendingConfirm 也要校验 confirm 返回值
  {
    const st = setup(); const calls = []
    let ok = false
    const cli = { send: async () => ({ ok: true }), confirm: async () => { calls.push('confirm'); return ok ? { ok: true } : { ok: false, message: 'BUSY' } } }
    const ff = createFulfill({ store: st, cli, shop: shopWith(calls), cfg: { ...cfg } })
    st.createOrder({ orderNo: 'F-CONF', accountId: '', buyerId: 'B-F', buyerNick: '买家', itemId: 'F1', quantity: 1, amount: 2, gid: 'f1' })
    st.updateOrder('F-CONF', { state: 'delivering', error: 'confirm_failed:old', cards_json: JSON.stringify([{ cardNo: '', cardPwd: 'PWD-F' }]) })
    const a = await ff.retryPendingConfirm()
    assert.equal(a[0].state, 'delivering')
    assert.equal(st.getOrder('F-CONF').state, 'delivering')
    ok = true
    const b = await ff.retryPendingConfirm()
    assert.equal(b[0].state, 'delivered')
    assert.equal(st.salesSummary().orders, 1)
    st.close()
  }

  // 23f. 发货文案附带上游商品详情的使用说明（HTML→纯文本，保留链接）
  {
    const st = setup()
    const calls = []
    const sent = []
    const shop = {
      goodsDetail: async () => ({
        goodsId: 'f1', goodsType: 1,
        goodsDetail: '<p>仅支持电脑端，输入卡密一键激活。</p><p>教程链接：<a href="https://x.test/guide">点这里</a><br>下载：https://d.test/app</p>',
        buyNotice: '非质量问题不退不换',
      }),
      orderCreate: async () => ({ orderNumber: 'CS-U', cards: [{ cardNo: 'CARD-U', cardPwd: '' }] }),
    }
    const cli = {
      send: async (msg) => { calls.push('send'); sent.push(msg.text); return { ok: true } },
      confirm: async () => { calls.push('confirm'); return { ok: true } },
    }
    const ff = createFulfill({ store: st, cli, shop, cfg: { ...cfg } })
    const r = await ff.processOrder({ ...baseOrder, order_no: 'F-USAGE' })
    assert.equal(r.state, 'delivered')
    assert.equal(sent.length, 1)
    const text = sent[0]
    assert.match(text, /CARD-U/)
    assert.match(text, /【使用说明】/)
    assert.match(text, /仅支持电脑端，输入卡密一键激活。/)
    assert.match(text, /点这里 https:\/\/x\.test\/guide/)
    assert.match(text, /下载：https:\/\/d\.test\/app/)
    assert.match(text, /非质量问题不退不换/)
    assert.equal(st.getOrder('F-USAGE').delivery_text, text)
    // 补发：不重新采购、不重复确认，发送全文并回写 delivery_text
    const beforeConfirm = calls.filter((x) => x === 'confirm').length
    const beforeCreate = calls.length
    const rr = await ff.resendText('F-USAGE', { confirm: true })
    assert.equal(rr.sent, true)
    assert.equal(sent.length, 2)
    assert.equal(sent[1], text)
    assert.equal(calls.filter((x) => x === 'confirm').length, beforeConfirm)
    assert.equal(calls.length, beforeCreate + 1)
    await assert.rejects(() => ff.resendText('F-USAGE', {}), /confirm:true/)
    assert.equal(htmlToText('<p>A &amp; B</p><p>C</p>'), 'A & B\nC')
    assert.equal(usageFromGoods({ goodsDetail: '<p>x</p>', goodsDescribe: 'x' }), 'x')
    st.close()
  }
}

// 24. 商品列表同步详情/上游库存 + 草稿/绑定发货模板 + 原始详情与闲鱼内容分离
{
  const st = createVoucherStore(':memory:')
  const shop = {
    goodsDirs: async () => [{ id: 1, name: '权益', children: [{ id: 2, name: '会员' }] }],
    goodsList: async () => ({ allCount: 1, allPage: 1, items: [{ goodsId: 's1', name: '商品S', salesPrice: 2, goodsType: 1, status: 1, dirIds: [2], imgUrl: 'http://x/s1.png' }] }),
    goodsDetail: async (gid) => ({ goodsId: gid, name: '商品S', salesPrice: 2, goodsType: 1, status: 1, stockCount: 88, imgUrl: 'http://x/s1.png', goodsDetail: '<p>原始详情A</p>', buyNotice: '须知B' }),
  }
  const sync = createSync({ store: st, shop, publisher: {}, cfg: {} })
  // 默认只同步商品快照，不再批量拉详情（避免数千条详情同步卡住）
  const r0 = await sync.syncAllGoods({ refreshCats: false })
  assert.equal(r0.detailsSynced, 0)
  assert.equal(st.getGoods('s1').stock_count ?? 0, 0)
  // 单页刷新同样默认不拉详情
  const gr0 = await sync.refreshGoods({ maxPages: 1 })
  assert.equal(gr0.detailsSynced, 0)
  const r = await sync.syncAllGoods({ refreshCats: false, syncDetails: true })
  assert.equal(r.detailsSynced, 1)
  const g = st.getGoods('s1')
  assert.equal(g.stock_count, 88)
  assert.equal(g.goods_desc, '原始详情A')
  // TTL 内再次全量不重复拉详情
  const r2 = await sync.syncAllGoods({ refreshCats: false, syncDetails: true })
  assert.equal(r2.detailsSynced, 0)
  assert.equal(r2.detailsSkipped, 1)
  // 强制刷新可拉取最新库存
  shop.goodsDetail = async (gid) => ({ goodsId: gid, name: '商品S', salesPrice: 2, goodsType: 1, status: 1, stockCount: 5, imgUrl: 'http://x/s1.png', goodsDetail: '<p>原始详情A2</p>' })
  await sync.syncAllGoods({ refreshCats: false, syncDetails: true, forceDetails: true })
  assert.equal(st.getGoods('s1').stock_count, 5)

  const cli = { publishItem: async () => ({ item_id: 'XY-T', cat_name: '虚拟' }), itemUpdate: async () => ({}) }
  const pub = createPublisher({ store: st, cli, shop: {}, cfg: { markupRate: 20, markupFixed: 0 }, downloadImage: async (u) => u })
  const d = pub.createDraft('s1').draft
  assert.equal(d.raw_detail, '原始详情A2')
  assert.equal(d.upstream_stock, 5)
  assert.match(d.delivery_template, /\{card_no\}/)
  assert.match(d.delivery_template, /\{goods_detail\}/)
  const customTpl = '卡号：{card_no}\n卡密：{card_pwd}\n激活地址：https://a.test\n{goods_detail}'
  const u = pub.updateDraft(d.id, { desc: '闲鱼专用内容', deliveryTemplate: customTpl })
  assert.equal(u.desc, '闲鱼专用内容')
  assert.equal(u.delivery_template, customTpl)
  const p = await pub.publish(d.id, { confirm: true })
  assert.equal(st.getBinding('XY-T').template, customTpl)
  assert.equal(st.getBinding('XY-T').description, '闲鱼专用内容')
  assert.equal(st.getBinding('XY-T').raw_detail, '原始详情A2')
  const b = st.getBinding('XY-T')
  // 已上架编辑：保存草稿/同步都保留发货模板
  const saved = pub.saveBindingDraft('XY-T', { title: '新标题', deliveryTemplate: '新模板 {card}\n{goods_detail}' })
  assert.equal(saved.draft.deliveryTemplate, '新模板 {card}\n{goods_detail}')
  const synced = await pub.syncBindingEdit('XY-T', { title: '新标题', deliveryTemplate: '同步模板 {card}\n{goods_detail}' }, { confirm: true })
  assert.equal(synced.binding.template, '同步模板 {card}\n{goods_detail}')
  // 模板占位符渲染：{goods_detail} 不重复追加【使用说明】；无占位符时才追加
  const withDetail = formatCards([{ cardNo: 'N1', cardPwd: 'P1' }], { template: '卡密：{card_pwd}\n{goods_detail}', goodsDetail: '打开 https://x.test 激活' })
  assert.match(withDetail, /P1\n打开 https:\/\/x\.test 激活/)
  assert.ok(!withDetail.includes('【使用说明】'))
  assert.ok(!withDetail.includes('{goods_detail}'))
  const legacy = formatCards([{ cardNo: 'N1', cardPwd: 'P1' }], { template: '卡密：{card_pwd}', useTips: '说明C' })
  assert.match(legacy, /【使用说明】\n说明C/)
  assert.ok(legacy.indexOf('P1') < legacy.indexOf('【使用说明】'), '说明应追加在卡密之后')
  assert.equal(b.template.startsWith('同步模板'), false, '旧引用对象快照不被后续修改')
  st.close()
}

import { createXianyuSession } from '../models/xianyu-session.js'
import { workerError } from '../models/worker.js'
// 25b. worker 错误分类：类目发布认证与登录过期区分；限流带 retryAfter
{
  const authErr = workerError('publish', { error: '[mtop.idle.pc.idleitem.publish] 调用失败：FAIL_BIZ_NEED_PUBLISH_AUTH::请前往闲鱼App完成当前类目要求的认证后再发布' })
  assert.equal(authErr.code, 'publish_auth_required')
  assert.match(authErr.message, /发布认证/)
  assert.match(authErr.message, /不是登录过期/)
  const rateErr = workerError('publish', { error: '限流：bucket=item.write 每 60s 上限 1，再等 15.4s', type: 'RateLimitedError' })
  assert.equal(rateErr.code, 'rate_limited')
  assert.equal(rateErr.retryAfter, 15.4)
  const rateErr2 = workerError('publish', { error: '限流：bucket=item.write 每 60s 上限 1，再等 9.6s', retryAfter: 9.6 })
  assert.equal(rateErr2.retryAfter, 9.6)
}
// 25. 闲鱼多账号会话：归档当前账号、列表、切换账号覆盖 cookies.json、清 IM token、强制刷新
{
  const cliHome = join(dir, 'goofish-cli')
  mkdirSync(join(cliHome, 'accounts'), { recursive: true })
  writeFileSync(join(cliHome, 'cookies.json'), JSON.stringify({ unb: 'U1' }), 'utf8')
  writeFileSync(join(cliHome, 'im_token.json'), '{"tok":"old"}', 'utf8')
  writeFileSync(join(cliHome, 'accounts', 'U2.json'), JSON.stringify({ unb: 'U2' }), 'utf8')
  writeFileSync(join(cliHome, 'accounts', 'U2.meta.json'), JSON.stringify({ unb: 'U2', tracknick: '小号B' }), 'utf8')
  let changed = null
  const cli = {
    status: async () => {
      const cur = JSON.parse(readFileSync(join(cliHome, 'cookies.json'), 'utf8'))
      return cur.unb === 'U1'
        ? { valid: true, state: 'ok', unb: 'U1', tracknick: '主号A', token_expired: false }
        : { valid: true, state: 'ok', unb: cur.unb, tracknick: '小号B', token_expired: false }
    },
  }
  const sess = createXianyuSession({ cfg: { cliHome }, cli, onAuthChanged: (a) => { changed = a } })
  const a1 = await sess.authSnapshot({ force: true })
  assert.equal(a1.valid, true)
  assert.equal(a1.unb, 'U1')
  assert.equal(changed.unb, 'U1')
  // 当前有效账号自动归档进 accounts/，切换列表里能看到
  const list1 = await sess.listAccounts()
  assert.deepEqual(list1.map((x) => x.unb).sort(), ['U1', 'U2'])
  assert.equal(list1.find((x) => x.unb === 'U2').tracknick, '小号B')
  assert.equal(JSON.parse(readFileSync(join(cliHome, 'accounts', 'U1.meta.json'), 'utf8')).tracknick, '主号A')
  // 30 秒缓存不重复跑 worker.status；force 才刷新
  let calls = 0
  const origStatus = cli.status
  cli.status = async () => { calls += 1; return origStatus() }
  await sess.authSnapshot()
  assert.equal(calls, 0)
  await sess.authSnapshot({ force: true })
  assert.equal(calls, 1)
  // 切到小号：cookies.json 被覆盖、IM token 被丢、状态更新
  const sw = await sess.switchAccount('U2')
  assert.equal(sw.unb, 'U2')
  assert.equal(JSON.parse(readFileSync(join(cliHome, 'cookies.json'), 'utf8')).unb, 'U2')
  assert.equal(readFileSync(join(cliHome, 'accounts', 'U1.json'), 'utf8'), JSON.stringify({ unb: 'U1' }))
  let imGone = false
  try { readFileSync(join(cliHome, 'im_token.json')); } catch { imGone = true }
  assert.equal(imGone, true, '切换账号后应删除旧账号的 im_token.json')
  assert.equal(changed.unb, 'U2')
  assert.equal(changed.tracknick, '小号B')
  await assert.rejects(() => sess.switchAccount('NO_SUCH'), /不存在/)
}
// 27. 闲鱼 → 本地反向同步：手机修改标题/描述/价格/图片与下架状态回写
{
  const st = createVoucherStore(':memory:')
  st.upsertBinding({ xianyuItemId: 'XY-R1', title: '旧标题', gid: 'g1', description: '旧描述', salePrice: 10, originalPrice: 0, stock: 1, onSale: 1, enabled: 1 })
  const snap = parseXianyuSnapshot({
    itemTextDTO: { title: '新标题', desc: '新标题\n手机改的新描述' },
    itemPriceDTO: { priceInCent: '1250', origPriceInCent: '2000' },
    imageInfoDOList: [{ url: 'http://img.alicdn.com/a.jpg' }],
    quantity: 3, itemStatus: 1, itemCatDTO: { catName: '工具会员充值' },
  }, { status: '已下架', title: '新标题', price: '¥12.50' })
  assert.equal(snap.title, '新标题')
  assert.equal(snap.desc, '手机改的新描述')
  assert.equal(snap.salePrice, 12.5)
  assert.equal(snap.originalPrice, 20)
  assert.deepEqual(snap.images, ['https://img.alicdn.com/a.jpg'])
  assert.equal(snap.onSale, false)
  const cli = {
    items: async () => ({ items: [{ item_id: 'XY-R1', title: '新标题', price: '¥12.50', status: '已下架' }], total: 1 }),
    itemEditDetail: async () => ({
      itemTextDTO: { title: '新标题', desc: '新标题\n手机改的新描述' },
      itemPriceDTO: { priceInCent: '1250', origPriceInCent: '2000' },
      imageInfoDOList: [{ url: 'http://img.alicdn.com/a.jpg' }],
      quantity: 3, itemStatus: 1, itemCatDTO: { catName: '工具会员充值' },
    }),
  }
  const xs = createXianyuSync({ store: st, cli })
  const r = await xs.syncItems({ source: 'test' })
  assert.equal(r.updated, 1)
  assert.equal(r.offlined, 1)
  const b = st.getBinding('XY-R1')
  assert.equal(b.title, '新标题')
  assert.equal(b.description, '手机改的新描述')
  assert.equal(b.sale_price, 12.5)
  assert.equal(b.original_price, 20)
  assert.equal(b.on_sale, 0)
  assert.equal(b.stock, 3)
  assert.equal(b.xianyu_category, '工具会员充值')
  assert.equal(b.images[0], 'https://img.alicdn.com/a.jpg')
  // 再次同步无变化不重复写/通知
  const r2 = await xs.syncItems({ source: 'test' })
  assert.equal(r2.updated, 0)
  st.close()
}
// 26. 存闲鱼商品草稿箱：新建 / 更新同一闲鱼草稿 / 校验与确认
{
  const st = createVoucherStore(':memory:')
  const img = join(dir, 'draft-box.png'); writeFileSync(img, 'fake-png')
  const calls = []
  const cli = {
    saveXianyuDraft: async (a) => {
      calls.push(a)
      return { draft_id: a.draftId || 'D-1001', updated: !!a.draftId, cat_name: '工具会员充值' }
    },
  }
  const pub = createPublisher({ store: st, cli, shop: {}, cfg: { markupRate: 20 }, downloadImage: async () => img })
  const d = st.addDraft({
    gid: 'G26', title: '六个月豆包标准会员-医生权益', desc: '测试内容', images: [img],
    price: 38.88, originalPrice: 408, stock: 10, delivery: '无需邮寄', postPrice: 0,
    specs: [], skuRows: [], category: '引流福利', compliance: { ok: true, errors: [] },
  })
  const noConfirm = await pub.saveXianyuDraft(d.id, {})
  assert.equal(noConfirm.needsConfirm, true)
  assert.equal(calls.length, 0, '未确认不得调用 worker 写接口')
  const first = await pub.saveXianyuDraft(d.id, { confirm: true })
  assert.equal(first.draftId, 'D-1001')
  assert.equal(first.updated, false)
  assert.equal(calls[0].draftId, '')
  assert.equal(calls[0].price, 38.88)
  assert.equal(calls[0].quantity, 10)
  assert.equal(st.getDraft(d.id).xianyu_draft_id, 'D-1001')
  assert.equal(st.getDraft(d.id).xianyu_category, '工具会员充值')
  assert.ok(st.getDraft(d.id).draft_synced_at)
  const second = await pub.saveXianyuDraft(d.id, { confirm: true })
  assert.equal(second.updated, true)
  assert.equal(calls[1].draftId, 'D-1001', '重复保存应更新同一闲鱼草稿，不重复新建')
  st.updateDraft(d.id, { status: 'published', item_id: 'XY9' })
  await assert.rejects(() => pub.saveXianyuDraft(d.id, { confirm: true }), /已正式发布/)
  st.close()
}
// 28. 延迟发货 + 收到订单 IM 通知 + 订单时间解析
{
  const fmtLocal = (ms) => {
    const d = new Date(ms)
    const p = (x) => String(x).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
  }
  assert.equal(delayNoticeText(0), '立即')
  assert.equal(delayNoticeText(5), '在 5 分钟内')
  assert.equal(delayNoticeText(90), '在 1 小时 30 分钟内')
  const preview = renderOrderNotify('已收到 {order_no}（{goods_name}），{delay_text}发货，{unknown}', { order_no: 'XY9', goods_name: '测试卡', delay_minutes: 5 })
  assert.equal(preview, '已收到 XY9（测试卡），在 5 分钟内发货，{unknown}')
  assert.match(renderOrderNotify('', { order_no: 'XY9', goods_name: '卡', delay_minutes: 0 }), /立即为您发货/)
  // 兼容闲鱼 order-detail 的 commonInfo.createTime / orderInfoList 下单时间 / 时间戳
  const t0 = new Date(2026, 11, 25, 10, 0, 0).getTime()
  assert.equal(parseOrderTimeMs('2026-12-25 10:00:00'), t0)
  assert.equal(parseOrderTimeMs(Math.floor(t0 / 1000)), t0)
  assert.equal(extractOrderTime({ commonInfo: { createTime: '2026-12-25 10:00:00' } }), '2026-12-25 10:00:00')
  assert.equal(extractOrderTime({ orderInfoList: [{ title: '下单时间', value: '2026-12-25 10:00:00' }] }), '2026-12-25 10:00:00')

  const st = createVoucherStore(':memory:')
  st.upsertGoods([{ goodsId: 'f1', name: '延迟测试卡', salesPrice: 1, goodsType: 1, status: 1 }])
  st.upsertBinding({ xianyuItemId: 'F1', title: '延迟测试卡-闲鱼', gid: 'f1', goodsName: '延迟测试卡', costPrice: 1, salePrice: 2, enabled: 1, onSale: 1 })
  const calls = []
  let sendShouldFail = false
  const shop = {
    goodsDetail: async () => ({ goodsId: 'f1', goodsType: 1, goodsDetail: '<p>使用说明</p>' }),
    orderCreate: async () => { calls.push(['orderCreate']); return { orderNumber: 'CS-D', cards: [{ cardNo: 'D', cardPwd: 'P' }] } },
  }
  const cli = {
    send: async (msg) => {
      if (sendShouldFail) { sendShouldFail = false; throw new Error('send boom') }
      calls.push(['send', msg.text, msg.toid])
      return { ok: true }
    },
    confirm: async (no) => { calls.push(['confirm', no]); return { ok: true } },
    orderDetail: async () => ({ commonInfo: { createTime: fmtLocal(Date.now() - 60_000) } }),
  }
  const ffCfg = {
    ...cfg, confirmOnSend: true, deliveryDelayMinutes: 5, orderNotifyEnabled: true,
    orderNotifyTemplate: '亲，已收到 {order_no}（{goods_name}），{delay_text}发货',
  }
  const ff = createFulfill({ store: st, shop, cli, cfg: ffCfg })
  const created = fmtLocal(Date.now() - 60_000)
  const o = { order_no: 'F-DELAY', item_id: 'F1', buyer_id: 'B-D', buyer_nick: '买家D', quantity: 1, amount: 2, created_at: created }
  const r1 = await ff.processOrder(o)
  assert.equal(r1.state, 'waiting')
  assert.equal(st.getOrder('F-DELAY').state, 'waiting')
  assert.ok(st.getOrder('F-DELAY').order_created_at)
  assert.ok(st.getOrder('F-DELAY').delayed_until)
  assert.equal(st.getOrder('F-DELAY').arrival_notified_at !== '', true)
  assert.equal(calls.filter((c) => c[0] === 'orderCreate').length, 0, '延迟等待期间不采购卡密')
  assert.equal(calls.filter((c) => c[0] === 'send').length, 1)
  assert.equal(calls.find((c) => c[0] === 'send')[1], '亲，已收到 F-DELAY（延迟测试卡-闲鱼），在 5 分钟内发货')
  // 再次轮询仍在等待：不重复通知、不采购
  const r2 = await ff.processOrder(o)
  assert.equal(r2.state, 'waiting')
  assert.equal(calls.filter((c) => c[0] === 'send').length, 1)
  assert.equal(calls.filter((c) => c[0] === 'orderCreate').length, 0)
  // 到点后（把本地记录的下单时间改早）自动发货并确认，不再重复通知
  st.updateOrder('F-DELAY', { order_created_at: new Date(Date.now() - 10 * 60_000).toISOString(), delayed_until: new Date(Date.now() - 1000).toISOString() })
  const r3 = await ff.processOrder(o)
  assert.equal(r3.state, 'delivered')
  assert.equal(calls.filter((c) => c[0] === 'orderCreate').length, 1)
  assert.equal(calls.filter((c) => c[0] === 'send').length, 2, '一条订单已收到通知 + 一条卡密发货消息')
  assert.equal(calls.filter((c) => c[0] === 'confirm').length, 1)
  assert.equal(st.getOrder('F-DELAY').delayed_until, '')

  // 列表没有下单时间时：开启延迟会拉一次 order-detail 取真实下单时间；通知失败不阻塞等待，下轮重试成功只发一次
  const st2 = createVoucherStore(':memory:')
  st2.upsertGoods([{ goodsId: 'f1', name: '延迟测试卡', salesPrice: 1, goodsType: 1, status: 1 }])
  st2.upsertBinding({ xianyuItemId: 'F1', title: '延迟测试卡-闲鱼', gid: 'f1', goodsName: '延迟测试卡', costPrice: 1, salePrice: 2, enabled: 1, onSale: 1 })
  const calls2 = []
  let detailCalls = 0
  let failNotify = true
  const cli2 = {
    orderDetail: async () => { detailCalls += 1; return { commonInfo: { createTime: fmtLocal(Date.now() - 60_000) } } },
    send: async (msg) => {
      if (failNotify) { failNotify = false; throw new Error('notify down') }
      calls2.push(['send', msg.text]); return { ok: true }
    },
    confirm: async () => ({ ok: true }),
  }
  const ff2 = createFulfill({ store: st2, shop, cli: cli2, cfg: { ...ffCfg } })
  const o2 = { order_no: 'F-DETAILTIME', item_id: 'F1', buyer_id: 'B-E', buyer_nick: '买家E', quantity: 1, amount: 2 }
  const d1 = await ff2.processOrder(o2)
  assert.equal(d1.state, 'waiting')
  assert.equal(detailCalls, 1, '没有下单时间且开启延迟时拉一次 order-detail')
  assert.ok(st2.getOrder('F-DETAILTIME').order_created_at)
  assert.equal(st2.getOrder('F-DETAILTIME').arrival_notified_at, '', '通知失败不标记已通知')
  assert.ok(st2.listEvents({ limit: 20 }).some((e) => e.kind === 'order_notify_failed'))
  const d2 = await ff2.processOrder(o2)
  assert.equal(d2.state, 'waiting')
  assert.equal(calls2.filter((c) => c[0] === 'send').length, 1, '下一轮重试通知成功')
  const d3 = await ff2.processOrder(o2)
  assert.equal(d3.state, 'waiting')
  assert.equal(calls2.filter((c) => c[0] === 'send').length, 1, '通知成功后不再重复')
  st.close(); st2.close()
}

rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
console.log('selfcheck OK')

