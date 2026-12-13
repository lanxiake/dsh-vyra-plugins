import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from '../lib/db.js'

const file = join(mkdtempSync(join(tmpdir(), 'xianyu-v2-')), 'data.sqlite')

test('handled events survive a reopen', () => {
  const a = createStore(file)
  a.markHandled('message', 'M1', { cid: 'C1', action: 'replied' })
  const b = createStore(file)
  assert.equal(b.isHandled('message', 'M1'), true)
  assert.equal(b.isHandled('message', 'M2'), false)
})

test('chat messages are stored and pruned by age', () => {
  const s = createStore(file)
  s.upsertMessage({ cid: 'C1', messageId: 'M1', text: '你好', createdAt: Date.now() - 40 * 86400000 })
  s.upsertMessage({ cid: 'C1', messageId: 'M2', text: '在吗', createdAt: Date.now() })
  s.pruneChatMessages(30)
  const rows = s.messages('C1', 10)
  assert.deepEqual(rows.map((r) => r.message_id), ['M2'])
})

test('pending tasks round-trip and dedupe per order', () => {
  const s = createStore(file)
  const id = s.addPendingTask({ kind: 'generate_failed', orderNo: 'O1', detail: 'no path' })
  assert.ok(id)
  // 同一单同一类失败不重复入队，避免每轮轮询堆一条。
  assert.equal(s.addPendingTask({ kind: 'generate_failed', orderNo: 'O1', detail: 'no path' }), null)
  assert.equal(s.listPendingTasks().length, 1)
  s.resolvePendingTask(id)
  assert.equal(s.listPendingTasks().length, 0)
})

test('reuse share is found only while unexpired', () => {
  const s = createStore(file)
  s.addShare({
    itemId: 'I1', provider: 'quark', shareUrl: 'https://pan.quark.cn/s/live1',
    passcode: 'ABCD', expiredAt: new Date(Date.now() + 3 * 86400000).toISOString(), verified: 1,
  })
  s.addShare({
    itemId: 'I1', provider: 'quark', shareUrl: 'https://pan.quark.cn/s/dead1',
    passcode: 'EFGH', expiredAt: new Date(Date.now() - 86400000).toISOString(), verified: 1,
  })
  const hit = s.lastShare({ itemId: 'I1', provider: 'quark' })
  assert.equal(hit.share_url, 'https://pan.quark.cn/s/live1')
})

// 复用链接必须跟着「规格」和「剩余有效期」走：
// 以前只按 (商品, 网盘) 找并取最新一条，两个规格会串链接，快过期的也会被复用。
test('reuse share respects spec and remaining lifetime', () => {
  const s = createStore(file)
  const item = 'I-spec'
  const now = Date.now()
  s.addShare({
    itemId: item, provider: 'quark', specValue: '安装包', shareUrl: 'https://pan.quark.cn/s/pkg',
    passcode: 'AAAA', expiredAt: new Date(now + 5 * 86400000).toISOString(), verified: 1,
  })
  s.addShare({
    itemId: item, provider: 'quark', specValue: '分析版', shareUrl: 'https://pan.quark.cn/s/ana',
    passcode: 'BBBB', expiredAt: new Date(now + 5 * 86400000).toISOString(), verified: 1,
  })
  // 规格自己的那条
  assert.equal(s.lastShare({ itemId: item, provider: 'quark', specValue: '分析版' }).share_url,
    'https://pan.quark.cn/s/ana')
  // 该规格没有历史时，先退到「无规格通用分享」，再退到按商品取一条。
  // 关键是**不会**在没有通用分享的情况下凭空串到别人规格上——
  // 有通用分享时它就是正确兜底，没有时下面的商品级兜底才生效。
  s.addShare({
    itemId: item, provider: 'quark', specValue: '', shareUrl: 'https://pan.quark.cn/s/generic',
    passcode: 'DDDD', expiredAt: new Date(now + 5 * 86400000).toISOString(), verified: 1,
  })
  assert.equal(s.lastShare({ itemId: item, provider: 'quark', specValue: '不存在的规格' }).share_url,
    'https://pan.quark.cn/s/generic')

  // 只剩一天半的链接不该被复用：买家还没下完就失效，而文案承诺 7 天。
  s.addShare({
    itemId: 'I-soon', provider: 'quark', shareUrl: 'https://pan.quark.cn/s/soon',
    passcode: 'CCCC', expiredAt: new Date(now + 1.5 * 86400000).toISOString(), verified: 1,
  })
  assert.equal(s.lastShare({ itemId: 'I-soon', provider: 'quark' }), null)
  // 但只要调用方把门槛放低到 1 天，它还是可用的。
  assert.equal(s.lastShare({ itemId: 'I-soon', provider: 'quark', minRemainingDays: 1 }).share_url,
    'https://pan.quark.cn/s/soon')
})

test('channels and notifications are recorded', () => {
  const s = createStore(file)
  const ch = s.addChannel({ botId: 'B1', targetId: 'T1', channel: 'weixin', label: '我' })
  assert.equal(s.listChannels().length, 1)
  s.setChannelEnabled(ch.id, false)
  assert.equal(s.listChannels()[0].enabled, 0)
  s.recordNotify({ kind: 'send_failed', ref: 'O9', text: 'x', state: 'failed', error: 'bot-not-connected' })
  assert.equal(s.unsentNotifyCount(), 1)
})

test('card sources upsert per item and spec', () => {
  const s = createStore(file)
  // 必须绑定账号：未绑定（退出登录）时所有账号级数据一律不可见。
  const ACC = 'unbTest'
  s.upsertCardSource({ accountId: ACC, itemId: 'I1', specValue: '安装包', path: 'a/b.zip' })
  s.upsertCardSource({ accountId: ACC, itemId: 'I1', specValue: '安装包', path: 'a/c.zip' })
  assert.equal(s.listCardSources(ACC).length, 1)
  assert.equal(s.getCardSource('I1', '安装包', ACC).path, 'a/c.zip')
})

// 长会话打开时应该显示「最近的」n 条，而不是最旧的 n 条。
test('messagesAscending returns the most recent n in ascending order', () => {
  const s = createStore(file)
  const ACC = 'unbAscending'
  const base = Date.now()
  for (let i = 0; i < 12; i += 1) {
    s.upsertMessage({ cid: 'C-LONG', messageId: `L${String(i).padStart(2, '0')}`, accountId: ACC, text: `m${i}`, createdAt: base + i * 1000 })
  }
  // 必须带账号：未绑定账号时一律返回空（退出登录后聊天正文不可见）。
  const rows = s.messagesAscending('C-LONG', 5, ACC)
  assert.deepEqual(rows.map((r) => r.message_id), ['L07', 'L08', 'L09', 'L10', 'L11'])
})
