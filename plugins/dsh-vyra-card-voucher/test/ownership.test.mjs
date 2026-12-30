import test from 'node:test'
import assert from 'node:assert/strict'
import { createFulfill } from '../controllers/fulfill.js'

test('未绑定订单不入库、不占用发货额度，停用绑定仍提示', async () => {
  const created = []
  const store = {
    getBinding: id => id === 'own' ? { enabled: 0, gid: '1' } : null,
    ordersDueForRetry: () => [],
    getOrder: () => null,
    createOrder: row => created.push(row.orderNo),
    updateOrder() {}, addEvent() {},
  }
  const orders = ['other', 'own'].map(id => ({ item_id: id, order_no: id }))
  const cli = { soldList: async () => ({ orders }) }
  const f = createFulfill({ store, cli, cfg: { maxOrdersPerTick: 1 } })
  const r = await f.tick()
  assert.deepEqual(created, ['own'])
  assert.equal(r.results[0].reason, 'binding_disabled')
})
