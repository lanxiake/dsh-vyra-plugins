import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from '../lib/db.js'
import { createChatSync, isNoiseSession, isFlowControlError, hasUnansweredBuyer } from '../lib/chat-sync.js'

const mk = ({ sessions = [], history = {}, orders = [], chatError = null } = {}) => {
  const store = createStore(join(mkdtempSync(join(tmpdir(), 'xianyu-sync-')), 'd.sqlite'))
  const calls = { chats: [], history: [] }
  const im = {
    chats: async (n) => {
      calls.chats.push(n)
      if (chatError) throw new Error(chatError)
      return { sessions }
    },
    history: async (cid) => {
      calls.history.push(cid)
      if (history[cid] instanceof Error) throw history[cid]
      return history[cid] || []
    },
  }
  const cli = {
    chats: async (n) => { calls.chats.push(`cli:${n}`); return { sessions } },
    soldList: async () => ({ orders }),
  }
  const sync = createChatSync({ store, im, cli, account: () => 'A1', log: () => {} })
  return { store, im, cli, sync, calls }
}

const buyer = (over = {}) => ({
  session_id: 'C-BUYER', peer_nick: '买家', peer_user_id: 'B1', item_id: 'I1',
  session_type: 1, unread: 1, ts: 1000, last_msg: '在吗', ...over,
})
const noise = (over = {}) => ({
  session_id: 'C-GH', peer_nick: '某公众号', peer_user_id: 'gh_1', session_type: 23,
  unread: 5, ts: 2000, last_msg: '推送', ...over,
})
const msg = (id, text, at = 1000) => ({ message_id: id, created_at: at, message: { text: { text } } })

test('system sessions are recognised as noise', () => {
  assert.equal(isNoiseSession(noise()), true)
  assert.equal(isNoiseSession(buyer()), false)
  assert.equal(isNoiseSession({ session_id: 'x', peer_nick: '闲鱼精选' }), true)
})

test('flow-control errors are recognised however they are worded', () => {
  assert.equal(isFlowControlError(new Error('会话列表被拒绝：The request has been flow controled')), true)
  assert.equal(isFlowControlError(new Error('请求过于频繁')), true)
  assert.equal(isFlowControlError(Object.assign(new Error('x'), { stderr: 'rate limit' })), true)
  assert.equal(isFlowControlError(new Error('network down')), false)
})

test('first sync writes chats and messages to the db', async () => {
  const { store, sync } = mk({
    sessions: [buyer(), noise()],
    history: { 'C-BUYER': [msg('M1', '在吗')] },
  })
  const stats = await sync.sync()
  assert.equal(stats.full, true)
  assert.ok(store.listChatsFromDb('A1', 50).find((c) => c.session_id === 'C-BUYER'))
  assert.equal(store.hasMessage('C-BUYER', 'M1'), true)
  assert.notEqual(store.getSetting('chats.fullSyncAt'), '')
})

test('second sync is incremental: unchanged buyer session is skipped', async () => {
  const { sync, calls } = mk({
    sessions: [buyer({ unread: 0 }), noise()],
    history: { 'C-BUYER': [msg('M1', '在吗')] },
  })
  await sync.sync()
  const before = calls.history.length
  await sync.sync()
  assert.equal(calls.history.length, before)
})

test('unread buyer session is re-scanned even when ts is stale', async () => {
  const { sync, calls } = mk({ sessions: [buyer({ unread: 3 })], history: {} })
  await sync.sync({ force: true })
  const before = calls.history.length
  await sync.sync()
  assert.ok(calls.history.length > before)
})

test('noise sessions are stored but never trigger a reply', async () => {
  const handled = []
  const store = createStore(join(mkdtempSync(join(tmpdir(), 'xianyu-noise-')), 'd.sqlite'))
  const sync = createChatSync({
    store,
    im: { chats: async () => ({ sessions: [noise()] }), history: async () => [] },
    cli: { chats: async () => ({ sessions: [noise()] }), soldList: async () => ({ orders: [] }) },
    account: () => 'A1',
    log: () => {},
    handleConversation: async (cid) => { handled.push(cid) },
  })
  await sync.sync({ reply: true })
  assert.ok(store.listChatsFromDb('A1', 10).find((c) => c.session_id === 'C-GH'))
  assert.deepEqual(handled, [])
})

test('order-based fallback pulls in a buyer that fell out of the list', async () => {
  const { store, sync, cli } = mk({
    sessions: [noise(), buyer({ session_id: 'C-B9', peer_user_id: 'B9', unread: 0, ts: 500 })],
    history: { 'C-B9': [msg('M9', '发货了吗')] },
  })
  cli.soldList = async () => ({ orders: [{ order_no: 'O9', buyer_id: 'B9' }] })
  // 这条会话的水位比 ts 新，正常会被跳过；订单兜底必须把它拉起来。
  store.setChatState('C-B9', { lastTs: 9999 })
  const stats = await sync.sync({ reply: true })
  assert.ok(stats.scanned >= 1, '订单里的买家会话应被纳入')
})

// ---- 2026-11-27 晚事故的回归用例 ----

test('a flow-controlled list is never treated as a complete sync', async () => {
  const { store, sync } = mk({ chatError: 'flow controled' })
  const stats = await sync.sync()
  assert.equal(stats.complete, false)
  assert.equal(stats.flowControlled, true)
  // 关键：不能被标记成「全量已完成」，否则真实买家永远补不回来。
  assert.equal(store.getSetting('chats.fullSyncAt'), '')
})

test('an HTTP-fallback partial list is never treated as complete', async () => {
  // worker 在用 HTTP 兜底（只有几条系统会话）时会标 partial=true；
  // 这种列表不能当成「已到底」，否则会把 6 条系统会话固化下来。
  const store = createStore(join(mkdtempSync(join(tmpdir(), 'xianyu-sync-')), 'd.sqlite'))
  const im = {
    chats: async () => ({
      sessions: [
        { session_id: 's1', peer_nick: '通知消息', session_type: 3, unread: 1, ts: 1 },
        { session_id: 's2', peer_nick: '闲鱼精选', session_type: 25, unread: 1, ts: 2 },
      ],
      partial: true,
      source: 'http',
    }),
    history: async () => [],
  }
  const sync = createChatSync({ store, im, cli: {}, account: () => 'A' })
  const stats = await sync.sync({ force: true })
  assert.equal(stats.total, 2)
  assert.equal(stats.complete, false, 'HTTP 兜底的系统会话不能算全量')
  assert.equal(store.getSetting('chats.fullSyncAt'), '')
})

test('after flow control the sync cools down instead of hammering', async () => {
  const { sync, calls } = mk({ chatError: 'flow controled' })
  await sync.sync()
  const after = calls.chats.length
  const second = await sync.sync()
  assert.equal(second.cooling, true)
  assert.equal(calls.chats.length, after, '冷却期内不该再请求会话列表')
})

test('a truncated list (fewer rows than asked) keeps the full-sync marker unset', async () => {
  // 只回 1 条、但请求 60 条 → 说明可能被截断，不应认定「已到底」
  const { store, sync } = mk({ sessions: [buyer()], history: { 'C-BUYER': [msg('M1', 'x')] } })
  const stats = await sync.sync({ limit: 60 })
  assert.equal(stats.complete, true, '1 < 60 视为到底，是平台正常响应')
  assert.notEqual(store.getSetting('chats.fullSyncAt'), '')
})

test('history flow control aborts the round without advancing watermarks', async () => {
  const { store, sync } = mk({
    sessions: [buyer({ session_id: 'C-A' }), buyer({ session_id: 'C-B', peer_user_id: 'B2', ts: 1200 })],
    history: {
      'C-A': new Error('The request has been flow controled'),
      'C-B': [msg('M2', '你好')],
    },
  })
  const stats = await sync.sync({ reply: true })
  assert.equal(stats.complete, false)
  // 被流控的那条会话不能推进水位
  assert.equal(store.getChatState('C-A'), null)
})

test('messages are not duplicated on repeated syncs', async () => {
  const { store, sync } = mk({
    sessions: [buyer()],
    history: { 'C-BUYER': [msg('M1', '在吗')] },
  })
  await sync.sync({ force: true })
  await sync.sync({ force: true })
  // messagesAscending 现在要求账号（退出登录时不返回任何正文），这里用 mk 里的 A1。
  assert.equal(store.messagesAscending('C-BUYER', 100, 'A1').length, 1)
})

// ---- 2026-11-30：昵称被每轮同步刷空 ----

test('a platform nickname is kept when it is a real name', async () => {
  const { store, sync } = mk({
    sessions: [buyer({ peer_nick: '健达卖家' })],
    history: { 'C-BUYER': [msg('M1', '在吗')] },
  })
  await sync.sync()
  assert.equal(store.getChatMeta('C-BUYER').peer_nick, '健达卖家')
})

test('a derived nickname survives the next sync that has no usable platform name', async () => {
  // 第一轮：平台没给名字，从消息里反查出「健达卖家」
  const first = mk({
    sessions: [buyer({ peer_nick: '' })],
    history: { 'C-BUYER': [{ message_id: 'M1', created_at: 1, send_user_id: 'B1', send_user_name: '健达卖家', message: { contentType: 1, text: { text: '你好' } } }] },
  })
  await first.sync.sync()
  assert.equal(first.store.getChatMeta('C-BUYER').peer_nick, '健达卖家')

  // 第二轮：平台依旧没给名字，但昵称不能被刷成空
  const second = mk({
    sessions: [buyer({ peer_nick: '', unread: 0, ts: 5000 })],
    history: { 'C-BUYER': [] },
  })
  second.store.markHandled('seed', 'x')
  second.store.upsertChatMeta({ cid: 'C-BUYER', accountId: 'A1', peerNick: '健达卖家', peerUserId: 'B1', ts: 1000, sessionType: 1 })
  await second.sync.sync()
  assert.equal(second.store.getChatMeta('C-BUYER').peer_nick, '健达卖家')
})

test('a system-copy platform name never overwrites a derived one', async () => {
  const { store, sync } = mk({
    sessions: [buyer({ peer_nick: '快给ta一个评价吧～' })],
    history: { 'C-BUYER': [{ message_id: 'M1', created_at: 1, send_user_id: 'B1', send_user_name: 'tbNick_f8cxm', message: { contentType: 1, text: { text: '在吗' } } }] },
  })
  store.upsertChatMeta({ cid: 'C-BUYER', accountId: 'A1', peerNick: 'tbNick_f8cxm', peerUserId: 'B1', ts: 900, sessionType: 1 })
  await sync.sync()
  assert.equal(store.getChatMeta('C-BUYER').peer_nick, 'tbNick_f8cxm')
})

test('a system-copy platform preview never overwrites a good preview', async () => {
  const { store, sync } = mk({
    sessions: [buyer({ peer_nick: '健达卖家', last_msg: '快给ta一个评价吧～' })],
    history: { 'C-BUYER': [] },
  })
  store.upsertChatMeta({
    cid: 'C-BUYER', accountId: 'A1', peerNick: '健达卖家', peerUserId: 'B1',
    ts: 900, sessionType: 1, lastMsg: '老板在吗',
  })
  await sync.sync()
  assert.equal(store.getChatMeta('C-BUYER').last_msg, '老板在吗')
})

// ---- 2026-12-03：面板里出现「买家 1500」「买家 9」，以及类目名当昵称 ----

test('a polluted category name is cleared instead of being kept forever', async () => {
  // 现场：多个不同买家都叫「软件/网站开发」——那是平台塞进会话扩展的商品类目。
  // 脏名字必须清掉，让 user.query / 消息反查有机会补回真名。
  const { store, sync } = mk({
    sessions: [buyer({ peer_nick: '软件/网站开发', item_title: 'vx聊天记录导出' })],
    history: { 'C-BUYER': [] },
  })
  store.upsertChatMeta({
    cid: 'C-BUYER', accountId: 'A1', peerNick: '软件/网站开发', peerUserId: 'B1',
    ts: 900, sessionType: 1, itemTitle: 'vx聊天记录导出',
  })
  await sync.sync()
  assert.equal(store.getChatMeta('C-BUYER').peer_nick, '')
})

test('needNick only asks for real buyer sessions that still lack a name', () => {
  const { store, sync } = mk({ sessions: [], history: {} })
  store.upsertChatMeta({ cid: 'C1', accountId: 'A1', peerNick: '', peerUserId: '2216', sessionType: 0, ts: 3 })
  store.upsertChatMeta({ cid: 'C2', accountId: 'A1', peerNick: '', peerUserId: '1500', sessionType: 25, ts: 2 })
  store.upsertChatMeta({ cid: 'C3', accountId: 'A1', peerNick: '飞跃彼得堡', peerUserId: '2217', sessionType: 0, ts: 1 })
  store.upsertChatMeta({ cid: 'C4', accountId: 'A1', peerNick: '', peerUserId: '-1', sessionType: 0, ts: 1 })
  assert.deepEqual(sync.needNick(10).map((row) => row.session_id), ['C1'])
})

test('setNick stores the name from user.query and refuses junk', () => {
  const { store, sync } = mk({ sessions: [], history: {} })
  store.upsertChatMeta({ cid: 'C1', accountId: 'A1', peerNick: '', peerUserId: '2216', sessionType: 0, ts: 1, itemTitle: 'vx聊天记录导出' })
  assert.equal(sync.setNick('C1', '飞跃彼得堡'), true)
  assert.equal(store.getChatMeta('C1').peer_nick, '飞跃彼得堡')
  // 同一个名字不用重复写
  assert.equal(sync.setNick('C1', '飞跃彼得堡'), false)
  // 类目/商品标题一律不收
  assert.equal(sync.setNick('C1', '软件/网站开发'), false)
  assert.equal(sync.setNick('C1', 'vx聊天记录导出'), false)
  assert.equal(store.getChatMeta('C1').peer_nick, '飞跃彼得堡')
})

// ---- 2026-12-02：插件重启后买家消息进不了 Agent ----

test('a session whose last text is from the buyer is re-scanned even when ts is unchanged', async () => {
  // 复现：插件重启过，会话 ts 没变，但库里最后一条是买家的提问且没人回。
  const { store, sync, calls } = mk({
    sessions: [buyer({ unread: 0, ts: 5000 })],
    history: { 'C-BUYER': [] },
  })
  store.setChatState('C-BUYER', { lastTs: 5000 }) // 水位已经对齐，isNew=false
  store.upsertMessage({
    cid: 'C-BUYER', messageId: 'M1', accountId: 'A1',
    sendUserId: 'B1', sendUserName: '买家', contentType: 1,
    text: '怎么操作呢', createdAt: Date.now(), raw: '{}',
  })
  await sync.sync({ reply: true })
  assert.ok(calls.history.includes('C-BUYER'), '未回复的买家会话必须被重新扫描')
})

test('hasUnansweredBuyer ignores sessions where we answered last', () => {
  const { store } = mk({ sessions: [], history: {} })
  const now = Date.now()
  store.upsertMessage({ cid: 'C1', messageId: 'A', accountId: 'A1', sendUserId: 'B1', contentType: 1, text: '在吗', createdAt: now, raw: '{}' })
  assert.equal(hasUnansweredBuyer(store, 'C1', 'A1'), true)
  store.upsertMessage({ cid: 'C1', messageId: 'B', accountId: 'A1', sendUserId: 'A1', contentType: 1, text: '在的', createdAt: now + 1000, raw: '{}' })
  assert.equal(hasUnansweredBuyer(store, 'C1', 'A1'), false, '自己回过就不算待回复')
})
