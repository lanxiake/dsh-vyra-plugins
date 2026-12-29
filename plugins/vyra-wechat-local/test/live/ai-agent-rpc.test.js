// AI Agent 页的 op（`lib/live/rpc.js` 的 `agent.conversation.*` / `agent.session.*` / `agent.memory`）：
// 分发与信封形状。
//
// 与 `agent-rpc.test.js` 同一条顾虑：**失败必须还原成顶层信封**，不能把 `{ ok: false }` 当数据交出去；
// 而「没接上」要说 `not_available`，不是「成功了但什么都没发生」。
//
// 这里不碰磁盘：`aiStore` 塞一份内存里的假实现（与真实现同一个接口：`readConversations` /
// `writeConversations` / `normalizeConversation` / `readMemory` / `writeMemory`）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createLiveRpc } from '../../lib/live/rpc.js'
import { normalizeConversation } from '../../lib/live/ai-agent-store.js'

/** 一份在内存里的对话表 / 记忆（形状与真的一样）。 */
function memoryStore() {
  let table = { conversations: [], activeId: '' }
  const memory = new Map()
  const writes = []
  return {
    writes,
    readConversations: () => table,
    // 与真实现同一个契约：`activeId` 给了且在表里就用它，否则落回**表里第一条**；
    // 表空了才是空串。假的实现也必须守这条，否则这一层测的就是一个假契约。
    writeConversations: (next) => {
      writes.push(next)
      const rows = Array.isArray(next?.conversations) ? next.conversations : []
      const wanted = typeof next?.activeId === 'string' ? next.activeId : ''
      const activeId = rows.some((row) => row.id === wanted) ? wanted : rows[0]?.id ?? ''
      table = { conversations: rows, activeId }
      return table
    },
    normalizeConversation,
    readMemory: (account) => memory.get(account) ?? { entries: [], updatedAt: 0 },
    writeMemory: (account, entries) => {
      const value = { entries: Array.isArray(entries) ? entries : [], updatedAt: 1_700_000_000_000 }
      memory.set(account, value)
      return value
    },
  }
}

/** 假的会话桥（只需要页面用到的那几个方法）。 */
function fakeBridge(overrides = {}) {
  const calls = []
  return {
    calls,
    async createConversation(args) {
      calls.push(['createConversation', args])
      return { sessionId: 's-1' }
    },
    async sendToSession(sessionId, message, options) {
      calls.push(['sendToSession', sessionId, message, options])
      return { requestId: 'r-1', sessionId }
    },
    readSession(sessionId) {
      calls.push(['readSession', sessionId])
      return { sessionId, status: 'idle', attached: true, messages: [], cursor: 0, turnEndedAt: 0 }
    },
    async cancelSession(sessionId) {
      calls.push(['cancelSession', sessionId])
      return { supported: true, stopped: true, attached: true }
    },
    ...overrides,
  }
}

/** 直接调 op（与 `agent-rpc.test.js` 的 `callOp` 同一个做法：走 `handle` 的请求 / 响应，但不起 HTTP）。 */
async function callOp(rpc, op, args) {
  const body = JSON.stringify({ op, args })
  const req = {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)) },
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(body)
    },
  }
  let payload
  const res = {
    writeHead() {},
    end(text) {
      payload = JSON.parse(text)
    },
  }
  await rpc.handle(req, res)
  return payload
}

const makeRpc = ({ bridge, store } = {}) => createLiveRpc({
  log: () => {},
  agentBridge: () => bridge ?? null,
  aiStore: store ?? memoryStore(),
})

test('agent.conversation.save：存完之后回整张表（含刚存的那一份）', async () => {
  const store = memoryStore()
  const result = await callOp(makeRpc({ store }), 'agent.conversation.save', {
    conversation: { id: 'c-1', title: '问一句', messages: [{ role: 'user', blocks: [{ type: 'text', text: 'hi' }] }] },
  })
  assert.equal(result.ok, true)
  assert.equal(result.data.conversations.length, 1)
  assert.equal(result.data.conversations[0].title, '问一句')
  assert.equal(result.data.activeId, 'c-1')
  assert.equal(store.writes.length, 1)
})

test('agent.conversation.save：认不出的对话是 bad_args（不往磁盘写半份）', async () => {
  const store = memoryStore()
  const result = await callOp(makeRpc({ store }), 'agent.conversation.save', { conversation: { title: '没有 id' } })
  assert.equal(result.ok, false)
  assert.equal(result.error_code, 'bad_args')
  assert.equal(store.writes.length, 0)
})

test('agent.conversation.delete：删完 activeId 落到剩下的那份；删光了就是空串', async () => {
  const store = memoryStore()
  const live = makeRpc({ store })
  await callOp(live, 'agent.conversation.save', { conversation: { id: 'c-1', messages: [] } })
  await callOp(live, 'agent.conversation.save', { conversation: { id: 'c-2', messages: [] } })
  const removed = await callOp(live, 'agent.conversation.delete', { id: 'c-2' })
  assert.equal(removed.ok, true)
  assert.deepEqual(removed.data.conversations.map((row) => row.id), ['c-1'])
  assert.equal(removed.data.activeId, 'c-1')
  const all = await callOp(live, 'agent.conversation.delete', { id: 'c-1' })
  assert.equal(all.data.activeId, '')
})

test('agent.conversation.delete：缺 id 是 bad_args', async () => {
  const result = await callOp(makeRpc(), 'agent.conversation.delete', {})
  assert.equal(result.ok, false)
  assert.equal(result.error_code, 'bad_args')
})

test('agent.conversation.select：换成给的那份；不认识的 id 不动', async () => {
  const store = memoryStore()
  const live = makeRpc({ store })
  await callOp(live, 'agent.conversation.save', { conversation: { id: 'c-1', messages: [] } })
  await callOp(live, 'agent.conversation.save', { conversation: { id: 'c-2', messages: [] } })
  const picked = await callOp(live, 'agent.conversation.select', { id: 'c-1' })
  assert.equal(picked.data.activeId, 'c-1')
  const unknown = await callOp(live, 'agent.conversation.select', { id: 'nope' })
  assert.equal(unknown.data.activeId, 'c-1', '不认识的 id 不把「当前」清空')
})

test('agent.memory：读 / 写都按账号；缺账号是 bad_args', async () => {
  const store = memoryStore()
  const live = makeRpc({ store })
  const read = await callOp(live, 'agent.memory', { account: 'wxid_me' })
  assert.deepEqual(read.data, { entries: [], updatedAt: 0 })
  const written = await callOp(live, 'agent.memory', {
    account: 'wxid_me',
    action: 'set',
    entries: [{ title: '称呼', body: '叫我老王' }],
  })
  assert.equal(written.ok, true)
  assert.equal(written.data.entries[0].title, '称呼')
  const missing = await callOp(live, 'agent.memory', {})
  assert.equal(missing.ok, false)
  assert.equal(missing.error_code, 'bad_args')
})

test('agent.conversation.create：交给桥，回 sessionId', async () => {
  const bridge = fakeBridge()
  const result = await callOp(makeRpc({ bridge }), 'agent.conversation.create', { title: 't' })
  assert.deepEqual(result, { ok: true, data: { sessionId: 's-1' } })
  // `system` 现在也会传给桥（用户第 2 条：系统提示词要在建会话时交出去）。
  // 没给的时候是空串——传空串而不是 `undefined`，是为了让桥那边判断"有没有系统提示词"
  // 只有一种写法（`if (system)`），不用同时处理 undefined / null / ''。
  assert.deepEqual(bridge.calls[0], ['createConversation', { title: 't', system: '' }])
})

test('agent.conversation.create：系统提示词原样交给桥（不是拼进用户消息）', async () => {
  const bridge = fakeBridge()
  const result = await callOp(makeRpc({ bridge }), 'agent.conversation.create', {
    title: 't',
    system: '## 你在哪里\n你是微信助手。',
  })
  assert.equal(result.ok, true)
  assert.equal(bridge.calls[0][1].system, '## 你在哪里\n你是微信助手。')
})

test('agent.conversation.create：桥没接上是 not_available（不假装建了）', async () => {
  const result = await callOp(makeRpc({ bridge: null }), 'agent.conversation.create', { title: 't' })
  assert.equal(result.ok, false)
  assert.equal(result.error_code, 'not_available')
})

test('agent.session.send：消息原样交给桥，回 requestId；缺 sessionId 是 bad_args', async () => {
  const bridge = fakeBridge()
  const live = makeRpc({ bridge })
  const sent = await callOp(live, 'agent.session.send', {
    sessionId: 's-1',
    message: { text: '问一句' },
    title: '新对话',
    system: '## 你在哪里',
  })
  assert.equal(sent.ok, true)
  assert.deepEqual(sent.data, { requestId: 'r-1', sessionId: 's-1' })
  assert.deepEqual(bridge.calls[0][1], 's-1')
  assert.deepEqual(bridge.calls[0][2], { text: '问一句' })
  assert.equal(bridge.calls[0][3].resume, true)
  assert.equal(bridge.calls[0][3].title, '新对话')
  assert.equal(bridge.calls[0][3].system, '## 你在哪里', 'resume 时也要把系统提示词带上')

  const missing = await callOp(live, 'agent.session.send', { message: { text: 'x' } })
  assert.equal(missing.ok, false)
  assert.equal(missing.error_code, 'bad_args')
  assert.equal(bridge.calls.length, 1, '缺 sessionId 时一个请求都不发')
})

test('agent.session.send：没给 system 时传空串（与建会话那一条同一个口径）', async () => {
  const bridge = fakeBridge()
  const result = await callOp(makeRpc({ bridge }), 'agent.session.send', {
    sessionId: 's-1',
    message: { text: '问一句' },
  })
  assert.equal(result.ok, true)
  assert.equal(bridge.calls[0][3].system, '')
})

test('agent.session.send：桥抛的失败还原成顶层信封（带 sessionId）', async () => {
  const bridge = fakeBridge({
    async sendToSession() {
      const err = new Error('会话建好了，但这一句没投进去')
      err.code = 'prompt_failed'
      err.sessionId = 's-1'
      throw err
    },
  })
  const result = await callOp(makeRpc({ bridge }), 'agent.session.send', { sessionId: 's-1', message: { text: 'x' } })
  assert.equal(result.ok, false)
  assert.equal(result.error_code, 'prompt_failed')
  assert.equal(result.sessionId, 's-1')
})

test('agent.session.read：把桥的快照原样交出去；没接上是 not_available', async () => {
  const bridge = fakeBridge()
  const result = await callOp(makeRpc({ bridge }), 'agent.session.read', { sessionId: 's-1' })
  assert.equal(result.ok, true)
  assert.equal(result.data.sessionId, 's-1')
  assert.deepEqual(bridge.calls[0], ['readSession', 's-1'])

  const none = await callOp(makeRpc({ bridge: null }), 'agent.session.read', { sessionId: 's-1' })
  assert.equal(none.ok, false)
  assert.equal(none.error_code, 'not_available')
})

test('agent.session.cancel：停下这一轮；桥不支持时如实回 supported: false', async () => {
  const result = await callOp(makeRpc({ bridge: fakeBridge() }), 'agent.session.cancel', { sessionId: 's-1' })
  assert.deepEqual(result.data, { supported: true, stopped: true, attached: true })

  const unsupported = makeRpc({
    bridge: fakeBridge({ async cancelSession() { return { supported: false, stopped: false, attached: true } } }),
  })
  const answer = await callOp(unsupported, 'agent.session.cancel', { sessionId: 's-1' })
  assert.equal(answer.data.supported, false)
})
