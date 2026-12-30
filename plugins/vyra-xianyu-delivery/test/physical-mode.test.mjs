import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from '../lib/db.js'
import { createDispatcher } from '../lib/dispatch.js'
import { createGuard } from '../lib/guard.js'
import { aiEligibility, isVirtualItem, normalizeGoodsType } from '../lib/goods-type.js'
import { precheckItem } from '../lib/precheck.js'
import { mapVirtualAsset, unmapVirtualAsset } from '../lib/virtual-assets.js'

const ACC = 'physicalModeTest'
const store = () => createStore(join(mkdtempSync(join(tmpdir(), 'xianyu-physical-')), 'd.sqlite'))

test('未配置的商品默认按实物处理', () => {
  assert.equal(normalizeGoodsType(undefined), 'physical')
  assert.equal(isVirtualItem({}), false)
  assert.equal(isVirtualItem({ goods_type: 'virtual' }), true)
})

test('AI 硬闸：实物、关闭、未绑客服、未开单商品都拒绝', () => {
  const service = { id: 1, enabled: 1 }
  assert.equal(aiEligibility({ item: { goods_type: 'physical', ai_enabled: 1, service_id: 1 }, autoReply: true, service }).reason, 'physical')
  assert.equal(aiEligibility({ item: { goods_type: 'virtual', ai_enabled: 1, service_id: 1 }, autoReply: false, service }).reason, 'ai-off')
  assert.equal(aiEligibility({ item: { goods_type: 'virtual', ai_enabled: 0, service_id: 1 }, autoReply: true, service }).reason, 'item-ai-off')
  assert.equal(aiEligibility({ item: { goods_type: 'virtual', ai_enabled: 1, service_id: 0 }, autoReply: true }).reason, 'no-service')
  assert.equal(aiEligibility({ item: { goods_type: 'virtual', ai_enabled: 1, service_id: 1 }, autoReply: true, service: { enabled: 0 } }).reason, 'service-disabled')
  assert.equal(aiEligibility({ item: { goods_type: 'virtual', ai_enabled: 1, service_id: 1 }, autoReply: true, service }).ok, true)
})

test('商品准备度：实物只检查商品资料，不因缺卡券报错', () => {
  const s = store()
  s.updateItem({ itemId: 'P1', accountId: ACC, patch: { title: '实物', knowledge: '九成新，S 码' } })
  const health = precheckItem({ store: s, itemId: 'P1', accountId: ACC })
  assert.equal(health.goodsType, 'physical')
  assert.deepEqual(health.missing, [])
  assert.equal(health.level, 'g')
  assert.equal(health.checks.knowledge, true)
  s.updateItem({ itemId: 'P2', accountId: ACC, patch: { title: '实物缺资料' } })
  const missing = precheckItem({ store: s, itemId: 'P2', accountId: ACC })
  assert.deepEqual(missing.missing, ['knowledge'])
  assert.equal(missing.level, 'y')
})

test('卡券/网盘登记会自动把商品归为虚拟商品', () => {
  const s = store()
  s.addCard({ accountId: ACC, itemId: 'V1', name: '池', content: '卡密' })
  assert.equal(s.getItem('V1', ACC).goods_type, 'virtual')
  const s2 = store()
  s2.upsertCardSource({ accountId: ACC, itemId: 'V2', provider: 'quark', path: 'a/b.zip' })
  assert.equal(s2.getItem('V2', ACC).goods_type, 'virtual')
})

test('虚拟商品准备度：缺商品资料或虚拟发货映射时给出对应缺项', () => {
  const s = store()
  s.updateItem({ itemId: 'V1', accountId: ACC, patch: { title: '虚拟', goodsType: 'virtual' } })
  const empty = precheckItem({ store: s, itemId: 'V1', accountId: ACC })
  assert.ok(empty.missing.includes('delivery'))
  assert.ok(empty.missing.includes('knowledge'))
  assert.equal(empty.level, 'r')

  s.updateItem({ itemId: 'V1', accountId: ACC, patch: { knowledge: '网盘交付说明' } })
  const src = s.upsertCardSource({ accountId: ACC, itemId: 'V1', provider: 'quark', path: '虚拟商品/a.zip' })
  s.addCard({ accountId: ACC, itemId: 'V1', name: '虚拟商品', content: '', mode: 'generate', sourceId: src.id })
  const ready = precheckItem({ store: s, itemId: 'V1', accountId: ACC })
  assert.deepEqual(ready.missing, [])
  assert.equal(ready.checks.delivery, true)
  assert.equal(ready.level, 'g')
})

test('实物订单跳过自动发货，只发一次新订单提醒', async () => {
  const s = store()
  s.updateItem({ itemId: 'P1', accountId: ACC, patch: { title: '实物', goodsType: 'physical', knowledge: 'k' } })
  const notes = []
  const sent = []
  const d = createDispatcher({
    store: s,
    cli: {
      soldList: async () => ({ orders: [{ order_no: 'O-PHYS', item_id: 'P1', buyer_id: 'B1', amount: '100', quantity: 1 }] }),
      confirm: async () => ({ ok: true }),
      send: async (m) => { sent.push(m); return { ok: true } },
    },
    guard: createGuard({ minIntervalMs: 0 }),
    config: {},
    getAccount: () => ACC,
    notify: (kind, payload) => notes.push({ kind, payload }),
  })
  const first = await d.tick()
  assert.deepEqual(first.results[0], { order: 'O-PHYS', skip: 'not-virtual' })
  assert.equal(sent.length, 0)
  assert.equal(s.listPendingTasks().length, 0)
  assert.equal(s.getOrder('O-PHYS'), null)
  assert.equal(notes.filter((n) => n.kind === 'new_order').length, 1)
  assert.equal(notes[0].payload.throttleKey, 'new_order:O-PHYS')
  // 第二轮仍跳过，但同一个订单不再重复提醒。
  await d.tick()
  assert.equal(notes.filter((n) => n.kind === 'new_order').length, 1)
})

test('转人工按会话合并，保留最新买家原话和 cid', () => {
  const s = store()
  s.addPendingTask({ kind: 'ask_owner', accountId: ACC, cid: 'C1', itemId: 'V1', buyerNick: '买家', buyerText: '能便宜吗', detail: '议价' })
  s.addPendingTask({ kind: 'ask_owner', accountId: ACC, cid: 'C1', itemId: 'V1', buyerNick: '买家', buyerText: '80 可以吗', detail: '二次议价' })
  const rows = s.listHandoffTasks(ACC)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].cid, 'C1')
  assert.equal(rows[0].buyer_text, '80 可以吗')
  assert.equal(rows[0].detail, '二次议价')
  assert.equal(s.countHandoffTasks(ACC), 1)
  assert.equal(s.listHandoffTasks('another-account').length, 0)
  s.resolvePendingTask(rows[0].id)
  assert.equal(s.listHandoffTasks(ACC).length, 0)
})

test('网盘映射自动把商品转虚拟并创建生成型卡券', () => {
  const s = store()
  s.updateItem({ itemId: 'V9', accountId: ACC, patch: { title: '资料包', knowledge: '交付说明' } })
  const out = mapVirtualAsset({
    store: s, accountId: ACC, provider: 'quark', path: '虚拟商品/资料包',
    fid: 'F1', itemId: 'V9', title: '资料包', strategy: 'reuse', expireDays: 7,
  })
  assert.equal(out.ok, true)
  assert.equal(out.cardCreated, true)
  assert.equal(s.getItem('V9', ACC).goods_type, 'virtual')
  assert.equal(s.getItem('V9', ACC).title, '资料包')
  const cards = s.listCards(ACC)
  assert.equal(cards.length, 1)
  assert.equal(cards[0].mode, 'generate')
  assert.equal(cards[0].source_id, out.sourceId)
  const health = precheckItem({ store: s, itemId: 'V9', accountId: ACC })
  assert.deepEqual(health.missing, [])
  assert.equal(health.checks.delivery, true)
})

test('改映射复用同一张生成型卡券，不重复建卡', () => {
  const s = store()
  s.updateItem({ itemId: 'V9', accountId: ACC, patch: { title: '资料包', knowledge: '交付说明' } })
  mapVirtualAsset({ store: s, accountId: ACC, provider: 'quark', path: '旧路径', fid: 'F1', itemId: 'V9', title: '资料包' })
  const out = mapVirtualAsset({ store: s, accountId: ACC, provider: 'baidu', path: '新路径', fid: 'F2', itemId: 'V9', title: '资料包', strategy: 'fresh', expireDays: 30 })
  assert.equal(out.cardCreated, false)
  const cards = s.listCards(ACC)
  assert.equal(cards.length, 1)
  assert.equal(cards[0].source_id, out.sourceId)
  assert.equal(cards[0].strategy, 'fresh')
  assert.equal(cards[0].expire_days, 30)
  assert.equal(s.listCardSourcesForItem('V9', ACC, '').length, 2)
})

test('已有非网盘卡券时拒绝映射；解除映射时停用对应生成型卡券', () => {
  const s = store()
  s.addCard({ accountId: ACC, itemId: 'V10', name: '池', content: '卡密', mode: 'pool' })
  assert.throws(() => mapVirtualAsset({ store: s, accountId: ACC, provider: 'quark', path: 'x', itemId: 'V10' }), /非网盘发货卡券/)
  s.updateItem({ itemId: 'V11', accountId: ACC, patch: { goodsType: 'virtual', knowledge: 'k' } })
  const mapped = mapVirtualAsset({ store: s, accountId: ACC, provider: 'quark', path: 'y', itemId: 'V11' })
  assert.equal(s.listCards(ACC).filter((c) => c.item_id === 'V11')[0].enabled, 1)
  const out = unmapVirtualAsset({ store: s, accountId: ACC, provider: 'quark', path: 'y', itemId: 'V11' })
  assert.equal(out.removed, 1)
  assert.equal(s.listCardSourcesForItem('V11', ACC, '').length, 0)
  const card = s.listCards(ACC).filter((c) => c.item_id === 'V11')[0]
  assert.equal(card.enabled, 0)
  assert.equal(card.source_id, 0)
  assert.ok(mapped.sourceId > 0)
})
