import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from '../lib/db.js'

const fresh = () => createStore(join(mkdtempSync(join(tmpdir(), 'xianyu-vis-')), 'data.sqlite'))

/**
 * 两个账号各一单 + 一条历史迁移遗留的「共享行」（account_id = ''）。
 * 数据必须混合，否则空库下「通配」和「精确匹配」结果一样，测不出通配缺陷。
 */
function seed(s) {
  s.beginOrder({ order_no: 'O-A', account_id: 'unbA', item_id: 'I1', buyer_id: 'B1', amount: '1.99' })
  s.beginOrder({ order_no: 'O-B', account_id: 'unbB', item_id: 'I2', buyer_id: 'B2', amount: '2.99' })
  s.beginOrder({ order_no: 'O-shared', account_id: '', item_id: 'I1', buyer_id: 'B0', amount: '1' })
}

test('退出登录后读不到任何账号的数据', () => {
  const s = fresh()
  seed(s)
  // 共享行（account_id = ''）也不能在退出态可见——退出就是全部不可见。
  assert.deepEqual(s.recentOrders(50, ''), [])
})

test('退出登录后聊天正文不可见', () => {
  const s = fresh()
  s.upsertMessage({ cid: 'C1', messageId: 'M1', accountId: 'unbA', text: '买家秘密', createdAt: Date.now() })
  // messagesAscending 早先没有 account 守卫，退出后仍能按 cid 读出全文。
  assert.deepEqual(s.messagesAscending('C1', 50, ''), [])
  assert.deepEqual(s.messagesAscending('C1', 50, 'unbB'), [], '别的账号也读不到')
  assert.equal(s.messagesAscending('C1', 50, 'unbA').length, 1, '本账号仍能读')
})

test('退出登录后导出配置拿不到任何卡券内容', () => {
  const s = fresh()
  s.addCard({ accountId: 'unbA', itemId: 'I1', name: 'c', content: '链接：https://pan.quark.cn/s/secret?pwd=AB12' })
  // exportBundle 直接查 q.listSources/q.listCards，绕过了 bound() 守卫；
  // 退出后仍能导出（旧库上还会带出 account_id='' 的共享行）。
  const bundle = s.exportBundle({ accountId: '' })
  assert.deepEqual(bundle.cards, [])
  assert.deepEqual(bundle.sources, [])
  assert.deepEqual(bundle.items, [])
  assert.deepEqual(bundle.deliveries, [])
})

test('通知日志会被定期清理（pruneNotify 必须导出去）', () => {
  const s = fresh()
  s.recordNotify({ kind: 'send_failed', ref: 'O1', text: 'x', state: 'sent' })
  // index.js 用的是 store.pruneNotify?.(90)：没导出时 `?.` 静默跳过，日志永不清理。
  assert.equal(typeof s.pruneNotify, 'function', 'pruneNotify 必须挂在 store 上')
  assert.equal(typeof s.pruneNotify(90), 'number')
})

test('已发货的订单不会被重试逻辑重置成可重发', () => {
  const s = fresh()
  s.beginOrder({ order_no: 'O-sent', account_id: 'unbA', item_id: 'I1', buyer_id: 'B1', amount: '1' })
  s.finishOrder('O-sent', 'sent', { delivered: 1 })
  // 旧 retryPending 无条件 finishOrder(..., { delivered: 0 })，把发货份数清零；
  // 之后 beginOrder 看到 blocked+delivered:0 就判「可重试」，同一张卡券再发一遍。
  // 现在由 canRetryOrder 守住，UI 与 dispatcher 共用这个判据。
  assert.equal(s.canRetryOrder('O-sent'), false)
  // 真正没发出去的单仍然可以重试。
  s.beginOrder({ order_no: 'O-blocked', account_id: 'unbA', item_id: 'I1', buyer_id: 'B1', amount: '1' })
  s.finishOrder('O-blocked', 'blocked', { failReason: 'no_card', delivered: 0 })
  assert.equal(s.canRetryOrder('O-blocked'), true)
})

test('指定账号时只看到自己的订单加共享行', () => {
  const s = fresh()
  seed(s)
  assert.deepEqual(s.recentOrders(50, 'unbA').map((o) => o.order_no).sort(), ['O-A', 'O-shared'])
  assert.deepEqual(s.recentOrders(50, 'unbB').map((o) => o.order_no).sort(), ['O-B', 'O-shared'])
})

test('退出登录后卡券与会话不可见', () => {
  const s = fresh()
  s.addCard({ accountId: 'unbA', itemId: 'I1', name: 'c', content: 'x' })
  s.addCard({ accountId: '', itemId: 'I0', name: 'legacy', content: 'y' })
  s.upsertChatMeta({ cid: 'C1', accountId: 'unbA', peerNick: 'p', ts: 1 })
  assert.deepEqual(s.listCards(''), [])
  assert.deepEqual(s.listChatsFromDb('', 50), [])
  // 登录态下仍然能看到自己的 + 共享的
  assert.equal(s.listCards('unbA').length, 2)
  assert.equal(s.listChatsFromDb('unbA', 50).length, 1)
})
