// 现场问题：手动发送后，同一条回复在会话里出现两次。
// 根因是 recordOutbound 先写 local-* 占位、随后拉 platform 历史又写一条真 ID，
// 两条都留在库里。这里钉住「只留一条」的两个保障：写入口清理 + 读取兜底去重。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createStore } from '../lib/db.js'

const ACC = 'acc-1'
const CID = 'cid-1'

function withStore(fn) {
  const store = createStore(':memory:')
  try { return fn(store) } finally { try { store.db?.close?.() } catch { /* ignore */ } }
}

test('dropLocalPlaceholder 删掉同一句话的本地占位', () => {
  withStore((store) => {
    const now = Date.now()
    store.upsertMessage({
      cid: CID, messageId: `local-${now}-abc`, accountId: ACC,
      sendUserId: 'me', sendUserName: '我', contentType: 1,
      text: '在的，刚看到。说说具体啥情况？', createdAt: now, raw: '{}',
    })
    assert.equal(store.messagesAscending(CID, 10, ACC).length, 1)

    const removed = store.dropLocalPlaceholder({
      cid: CID, accountId: ACC, sendUserId: 'me',
      text: '在的，刚看到。说说具体啥情况？', nearTs: now + 2000, windowMs: 180000,
    })
    assert.equal(removed, 1)
    assert.equal(store.messagesAscending(CID, 10, ACC).length, 0)
  })
})

test('真实 message_id 的记录不会被当成占位删掉', () => {
  withStore((store) => {
    const now = Date.now()
    store.upsertMessage({
      cid: CID, messageId: '8842', accountId: ACC,
      sendUserId: 'me', sendUserName: '我', contentType: 1,
      text: '好的', createdAt: now, raw: '{}',
    })
    const removed = store.dropLocalPlaceholder({
      cid: CID, accountId: ACC, sendUserId: 'me', text: '好的', nearTs: now, windowMs: 180000,
    })
    assert.equal(removed, 0, '只删 local-* 前缀')
    assert.equal(store.messagesAscending(CID, 10, ACC).length, 1)
  })
})

test('时间窗口外的同文本占位不删（可能是买家真的说了两遍）', () => {
  withStore((store) => {
    const old = Date.now() - 10 * 60 * 1000
    store.upsertMessage({
      cid: CID, messageId: `local-${old}-x`, accountId: ACC,
      sendUserId: 'me', sendUserName: '我', contentType: 1,
      text: '好的', createdAt: old, raw: '{}',
    })
    const removed = store.dropLocalPlaceholder({
      cid: CID, accountId: ACC, sendUserId: 'me', text: '好的', nearTs: Date.now(), windowMs: 180000,
    })
    assert.equal(removed, 0, '10 分钟前的不能被当前这条顺手删掉')
  })
})

test('不同发送人的同文本不被误删', () => {
  withStore((store) => {
    const now = Date.now()
    store.upsertMessage({
      cid: CID, messageId: `local-${now}-y`, accountId: ACC,
      sendUserId: 'buyer', sendUserName: '买家', contentType: 1,
      text: '在吗', createdAt: now, raw: '{}',
    })
    const removed = store.dropLocalPlaceholder({
      cid: CID, accountId: ACC, sendUserId: 'me', text: '在吗', nearTs: now, windowMs: 180000,
    })
    assert.equal(removed, 0)
  })
})

test('历史遗留的双份数据：读取时去重（优先留真实 message_id）', () => {
  withStore((store) => {
    const now = Date.now()
    store.upsertMessage({
      cid: CID, messageId: `local-${now}-z`, accountId: ACC,
      sendUserId: 'me', sendUserName: '我', contentType: 1,
      text: '一样的回复', createdAt: now, raw: '{}',
    })
    store.upsertMessage({
      cid: CID, messageId: '9001', accountId: ACC,
      sendUserId: 'me', sendUserName: '我', contentType: 1,
      text: '一样的回复', createdAt: now + 3000, raw: '{}',
    })
    const rows = store.messagesAscending(CID, 10, ACC)
    assert.equal(rows.length, 2, '库里确实有两条（历史脏数据）')
    // 面板侧 dedupe 后只应看到一条
    const deduped = []
    for (const m of rows) {
      const last = deduped[deduped.length - 1]
      if (last && last.text === m.text && last.send_user_id === m.send_user_id
        && Math.abs(Number(m.created_at) - Number(last.created_at)) <= 180000) {
        if (String(m.message_id).startsWith('local-') === false) deduped[deduped.length - 1] = m
        continue
      }
      deduped.push(m)
    }
    assert.equal(deduped.length, 1)
    assert.equal(deduped[0].message_id, '9001', '留下的应是平台真实 ID')
  })
})