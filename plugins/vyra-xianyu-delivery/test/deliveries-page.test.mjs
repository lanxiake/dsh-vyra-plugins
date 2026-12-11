// 发货记录页的买家/商品/金额：这三列不来自 deliveries 表，而是联查 orders。
// 这条覆盖「分页版和非分页版口径一致」，以及「订单没落库时不能崩」。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from '../lib/db.js'

const dir = mkdtempSync(join(tmpdir(), 'xianyu-deliveries-'))
const file = join(dir, 'data.sqlite')
const ACC = 'acct-A'

test('分页版也要带上买家 / 商品 / 金额', () => {
  const s = createStore(file)
  s.upsertPlatformOrder({
    order_no: 'O1', item_id: 'I1', buyer_id: 'buyer-1', buyer_nick: '买家一',
    amount: '128', quantity: 1, status: '交易成功',
  }, ACC)
  s.setItem({ itemId: 'I1', accountId: ACC, title: '表情包合集' })
  s.addDelivery({ orderNo: 'O1', accountId: ACC, seq: 1, content: '卡密 A', state: 'success' })

  const paged = s.pageDeliveries(1, 20, ACC)
  assert.equal(paged.total, 1)
  const row = paged.rows[0]
  assert.equal(row.buyer_id, 'buyer-1', '分页结果缺买家')
  assert.equal(row.item_title, '表情包合集', '分页结果缺商品')
  assert.equal(row.amount, '128', '分页结果缺金额')
})

test('分页版与非分页版字段一致（同一份数据）', () => {
  const s = createStore(file)
  const a = s.pageDeliveries(1, 20, ACC).rows[0]
  const b = s.recentDeliveries(20, ACC)[0]
  for (const key of ['buyer_id', 'item_title', 'amount', 'content', 'send_state']) {
    assert.equal(a[key], b[key], `${key} 两个视图不一致`)
  }
})

test('订单没落库时只返回发货记录本身，不抛错', () => {
  const s = createStore(file)
  s.addDelivery({ orderNo: 'GHOST-1', accountId: ACC, seq: 1, content: '孤儿记录', state: 'success' })
  const page = s.pageDeliveries(1, 20, ACC)
  const ghost = page.rows.find((r) => r.order_no === 'GHOST-1')
  assert.ok(ghost, '孤儿记录应当仍在列表里')
  assert.equal(ghost.buyer_id, null)
  assert.equal(ghost.item_title, null)
  assert.equal(ghost.amount, null)
})

test('另一账号的记录不会串进来', () => {
  const s = createStore(file)
  s.upsertPlatformOrder({ order_no: 'O2', item_id: 'I2', buyer_id: 'buyer-2', buyer_nick: 'B', amount: '9', quantity: 1 }, 'acct-B')
  s.addDelivery({ orderNo: 'O2', accountId: 'acct-B', seq: 1, content: 'B 的卡密', state: 'success' })
  const mine = s.pageDeliveries(1, 50, ACC)
  assert.ok(!mine.rows.some((r) => r.order_no === 'O2'), '别的账号的发货记录串进来了')
})
