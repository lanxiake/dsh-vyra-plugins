import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from '../lib/db.js'

const dir = mkdtempSync(join(tmpdir(), 'xianyu-reply-log-'))
const file = join(dir, 'data.sqlite')

test('reply_log：pending → sent 的完整链路', () => {
  const s = createStore(file)
  const id = s.startReplyLog({ cid: 'c1', itemId: 'I1', mode: 'reply', question: '这个多少钱' })
  assert.ok(id > 0)
  let row = s.recentReplyLog('c1', 5)[0]
  assert.equal(row.state, 'pending')
  assert.equal(row.question, '这个多少钱')

  s.finishReplyLog(id, { state: 'sent', answer: '90 元包邮', messageId: 'mid-1', ms: 1234 })
  row = s.recentReplyLog('c1', 5)[0]
  assert.equal(row.state, 'sent')
  assert.equal(row.answer, '90 元包邮')
  assert.equal(row.message_id, 'mid-1')
  assert.equal(row.ms, 1234)
})

test('reply_log：五种终态都能落库', () => {
  const s = createStore(file)
  const states = ['sent', 'failed', 'silent', 'ask_owner', 'blocked']
  for (const state of states) {
    const id = s.startReplyLog({ cid: 'c2', mode: state })
    s.finishReplyLog(id, { state, answer: '', error: state === 'sent' ? '' : state })
  }
  const rows = s.recentReplyLog('c2', 10)
  assert.equal(rows.length, states.length)
  assert.deepEqual(new Set(rows.map((r) => r.state)), new Set(states))
})

test('reply_log：统计按 state 分组', () => {
  const s = createStore(file)
  for (let i = 0; i < 3; i += 1) {
    const id = s.startReplyLog({ cid: 'c3' })
    s.finishReplyLog(id, { state: 'silent' })
  }
  const stats = s.replyLogStats(24)
  assert.ok(stats.silent >= 3, JSON.stringify(stats))
})

test('chat_control：只更新传入字段，不冲掉别的列', () => {
  const s = createStore(file)
  s.setChatControl('cc', { accountId: 'acc', mode: 'manual', manualUntil: 999, manualAt: 111, manualReason: '卖家回复过' })
  let row = s.getChatControl('cc')
  assert.equal(row.mode, 'manual')
  assert.equal(row.manual_until, 999)

  // 只改议价轮次：接管状态必须原样保留
  s.setChatControl('cc', { bargainCount: 2 })
  row = s.getChatControl('cc')
  assert.equal(row.bargain_count, 2)
  assert.equal(row.mode, 'manual')
  assert.equal(row.manual_reason, '卖家回复过')
})

test('items：议价底线按商品落库，未传时不覆盖', () => {
  const s = createStore(file)
  s.setItem({ itemId: 'P1', accountId: 'acc', title: 't', minPrice: 88, maxDiscount: 12 })
  let item = s.getItem('P1', 'acc')
  assert.equal(item.min_price, 88)
  assert.equal(item.max_discount, 12)

  // 只改标题：底线两列不应被清零
  s.setItem({ itemId: 'P1', accountId: 'acc', title: 't2' })
  item = s.getItem('P1', 'acc')
  assert.equal(item.title, 't2')
  assert.equal(item.min_price, 88)
  assert.equal(item.max_discount, 12)
})
