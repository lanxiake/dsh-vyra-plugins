import { test } from 'node:test'
import assert from 'node:assert/strict'

import { ackDelivery, createAckHandler, keyOfUserMessage, splitDeliveryKey, userMessagesOf } from '../lib/ack-delivery.js'

/**
 * 入模确认（P2）：`acked_at` 是三个时间戳里**唯一**能证明"模型真的读到了"的那一个。
 *
 * 这些用例钉的都是"对不上就什么都不做"的那一侧 —— 而认错一条的后果是**把别人的投递
 * 记成已入模**，之后对账会认为原谅自己不必重投，那条活永远没人干。
 */

/** 一个够用的假账本：只实现本模块用到的四个方法，并把调用记下来。 */
function fakeDb({ work = null, inbox = null, calls = [] } = {}) {
  return {
    calls,
    async workByDeliveryKey(key) {
      calls.push(['workByDeliveryKey', key])
      return work
    },
    async inboxRow(id) {
      calls.push(['inboxRow', id])
      return inbox
    },
    async ackInbox(id) {
      calls.push(['ackInbox', id])
    },
  }
}

// ---------------------------------------------------------------------------
// 拆键
// ---------------------------------------------------------------------------

test('★ 拆键：从右往左找最后一个 # —— 调用方的 key 本身可能含 #', () => {
  assert.deepEqual(splitDeliveryKey('w_abc#12'), { base: 'w_abc', inboxId: 12 })
  assert.deepEqual(splitDeliveryKey('k_1#k_2#7'), { base: 'k_1#k_2', inboxId: 7 })
})

test('★ 拆键：后缀不是纯数字 ⇒ 不是我们投的（返回 null，不猜）', () => {
  assert.equal(splitDeliveryKey('w_abc'), null)
  assert.equal(splitDeliveryKey('w_abc#'), null)
  assert.equal(splitDeliveryKey('w_abc#x1'), null)
  assert.equal(splitDeliveryKey('#12'), null, '没有 base 也认不了')
  assert.equal(splitDeliveryKey(''), null)
  assert.equal(splitDeliveryKey(undefined), null)
  assert.equal(splitDeliveryKey('w_abc#0'), null, 'inbox id 从 1 开始')
})

// ---------------------------------------------------------------------------
// 从事件里取键
// ---------------------------------------------------------------------------

test('取键：host 现行形状 data.message.source', () => {
  const entry = { type: 'user/message', data: { message: { source: { idempotencyKey: 'w_1#3' } } } }
  assert.equal(keyOfUserMessage(entry), 'w_1#3')
})

test('取键：消息被摊平在 data 上、以及直接在 message 上，都认', () => {
  assert.equal(keyOfUserMessage({ data: { source: { idempotencyKey: 'a#1' } } }), 'a#1')
  assert.equal(keyOfUserMessage({ message: { source: { idempotencyKey: 'b#2' } } }), 'b#2')
})

test('取键：没有 source / 空键 ⇒ null（用户自己打的字就是这一档）', () => {
  assert.equal(keyOfUserMessage({ data: { message: { content: [] } } }), null)
  assert.equal(keyOfUserMessage({ data: { message: { source: { idempotencyKey: '' } } } }), null)
  assert.equal(keyOfUserMessage({ data: { message: { source: {} } } }), null)
  assert.equal(keyOfUserMessage(null), null)
})

test('取键：只认 user/message 这一种事件 —— 别的类型一个键都不给', () => {
  const log = [
    { type: 'turn/end', seq: 1, data: { message: { source: { idempotencyKey: 'x#1' } } } },
    { type: 'user/message', seq: 2, data: { message: { source: { idempotencyKey: 'y#2' } } } },
  ]
  const out = userMessagesOf({ surfaceManager: { log } }, new Map(), 's1')
  assert.deepEqual(out, [{ key: 'y#2', seq: 2 }])
})

// ---------------------------------------------------------------------------
// 增量：宿主每次推完整快照
// ---------------------------------------------------------------------------

test('★ 增量：同一份快照推两遍，第二遍一条都不给（按 seq 去重）', () => {
  const seen = new Map()
  const log = [{ type: 'user/message', seq: 5, data: { message: { source: { idempotencyKey: 'k#1' } } } }]
  assert.equal(userMessagesOf({ surfaceManager: { log } }, seen, 's1').length, 1)
  assert.equal(userMessagesOf({ surfaceManager: { log } }, seen, 's1').length, 0)
  assert.equal(seen.get('s1'), 5)
})

test('增量：新事件（更大的 seq）照常给；更旧的不给', () => {
  const seen = new Map([['s1', 5]])
  const log = [
    { type: 'user/message', seq: 4, data: { message: { source: { idempotencyKey: 'old#1' } } } },
    { type: 'user/message', seq: 6, data: { message: { source: { idempotencyKey: 'new#2' } } } },
  ]
  assert.deepEqual(userMessagesOf({ surfaceManager: { log } }, seen, 's1').map((m) => m.key), ['new#2'])
})

test('增量：两个会话各记各的水位（不共用一个 Map 位置）', () => {
  const seen = new Map()
  const log = [{ type: 'user/message', seq: 9, data: { message: { source: { idempotencyKey: 'k#1' } } } }]
  assert.equal(userMessagesOf({ surfaceManager: { log } }, seen, 'a').length, 1)
  assert.equal(userMessagesOf({ surfaceManager: { log } }, seen, 'b').length, 1, 'b 有自己的水位')
})

test('增量：单条事件（host 现发的是 (session, event) 两个位置参数）', () => {
  const seen = new Map()
  const event = { type: 'user/message', seq: 1, data: { message: { source: { idempotencyKey: 'k#1' } } } }
  assert.equal(userMessagesOf(event, seen, 's1').length, 1)
})

// ---------------------------------------------------------------------------
// ackDelivery：认领
// ---------------------------------------------------------------------------

test('★ 认领：键、work、inbox 三者对上 ⇒ 写 acked_at', async () => {
  const calls = []
  const db = fakeDb({
    work: { id: 'w_1' },
    inbox: { id: 7, workId: 'w_1', ackedAt: null },
    calls,
  })
  const acked = await ackDelivery({ db, key: 'w_1#7' })
  assert.deepEqual(acked, { workId: 'w_1', inboxId: 7 })
  assert.deepEqual(calls, [['workByDeliveryKey', 'w_1#7'], ['inboxRow', 7], ['ackInbox', 7]])
})

test('★ 认领：账上没有这条 delivery_key ⇒ 什么都不写（不是我们的消息）', async () => {
  const calls = []
  const db = fakeDb({ work: null, calls })
  assert.equal(await ackDelivery({ db, key: 'w_x#7' }), null)
  assert.deepEqual(calls, [['workByDeliveryKey', 'w_x#7']], '不去读 inbox，更不写 ack')
})

test('★ 认领：后缀那行 inbox 不属于这条 work ⇒ 不写（键对上、行对不上）', async () => {
  const calls = []
  const db = fakeDb({ work: { id: 'w_1' }, inbox: { id: 7, workId: 'w_OTHER', ackedAt: null }, calls })
  assert.equal(await ackDelivery({ db, key: 'w_1#7' }), null)
  assert.equal(calls.some(([name]) => name === 'ackInbox'), false)
})

test('★ 认领：inbox 行不存在 ⇒ 不写', async () => {
  const db = fakeDb({ work: { id: 'w_1' }, inbox: null })
  assert.equal(await ackDelivery({ db, key: 'w_1#7' }), null)
})

test('★ 认领：已经 acked 过 ⇒ 报告 alreadyAcked，不重复写', async () => {
  const calls = []
  const db = fakeDb({ work: { id: 'w_1' }, inbox: { id: 7, workId: 'w_1', ackedAt: 1700000000000 }, calls })
  const acked = await ackDelivery({ db, key: 'w_1#7' })
  assert.equal(acked.alreadyAcked, true)
  assert.equal(calls.some(([name]) => name === 'ackInbox'), false, '第二个时间戳不该被覆盖')
})

test('★ 认领：账本为 null（降级）⇒ 静默跳过，不抛', async () => {
  assert.equal(await ackDelivery({ db: null, key: 'w_1#7' }), null)
})

test('★ 认领：账本缺方法（旧实现 / 替身）⇒ 跳过而不是 TypeError', async () => {
  assert.equal(await ackDelivery({ db: {}, key: 'w_1#7' }), null)
})

test('认领：读账抛错 ⇒ 返回 null，让事件泵继续跑', async () => {
  const db = {
    async workByDeliveryKey() { throw new Error('database is closed') },
    async inboxRow() { return null },
    async ackInbox() {},
  }
  assert.equal(await ackDelivery({ db, key: 'w_1#7' }), null)
})

test('认领：写 acked_at 抛错 ⇒ 返回 null（不把异常抛给事件订阅）', async () => {
  const db = {
    async workByDeliveryKey() { return { id: 'w_1' } },
    async inboxRow() { return { id: 7, workId: 'w_1', ackedAt: null } },
    async ackInbox() { throw new Error('boom') },
  }
  assert.equal(await ackDelivery({ db, key: 'w_1#7' }), null)
})

// ---------------------------------------------------------------------------
// 处理函数：从 (session, event) 到 acked_at
// ---------------------------------------------------------------------------

/** 等到 `predicate` 成立（本模块的写库是 fire-and-forget）。 */
async function until(predicate, { ms = 2000 } = {}) {
  const started = Date.now()
  for (;;) {
    if (predicate()) return
    if (Date.now() - started > ms) throw new Error('condition not met')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

test('★ 端到端：一条 user/message 打进来 ⇒ acked_at 被写上', async () => {
  const calls = []
  const db = fakeDb({ work: { id: 'w_1' }, inbox: { id: 7, workId: 'w_1', ackedAt: null }, calls })
  const acked = []
  const handler = createAckHandler({
    db: async () => db,
    sessionIdOf: (payload) => payload?.sessionId ?? null,
    onAcked: (info) => acked.push(info),
  })

  handler({ sessionId: 's1' }, { type: 'user/message', seq: 3, data: { message: { source: { idempotencyKey: 'w_1#7' } } } })
  await until(() => calls.some(([name]) => name === 'ackInbox'))

  assert.deepEqual(calls.at(-1), ['ackInbox', 7])
  assert.equal(acked.length, 1)
  assert.equal(acked[0].workId, 'w_1')
  assert.equal(acked[0].inboxId, 7)
  assert.equal(acked[0].sessionId, 's1')
})

test('★ 端到端：认不出来的键（用户自己打的字）⇒ 一条都不写', async () => {
  const calls = []
  const db = fakeDb({ work: null, calls })
  const handler = createAckHandler({ db: async () => db, sessionIdOf: (p) => p?.sessionId ?? null })
  handler({ sessionId: 's1' }, { type: 'user/message', seq: 1, data: { message: { content: [{ type: 'text', text: '你好' }] } } })
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.deepEqual(calls, [], '没有幂等键就根本不该去问账本')
})

test('端到端：拿不到会话 id ⇒ 直接返回（不去写）', async () => {
  const calls = []
  const db = fakeDb({ work: { id: 'w_1' }, inbox: { id: 7, workId: 'w_1' }, calls })
  const handler = createAckHandler({ db: async () => db, sessionIdOf: () => null })
  handler({}, { type: 'user/message', seq: 1, data: { message: { source: { idempotencyKey: 'w_1#7' } } } })
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.deepEqual(calls, [])
})

test('端到端：账本为 null（没装 sqlite）⇒ 跳过，不抛', async () => {
  const handler = createAckHandler({ db: async () => null, sessionIdOf: (p) => p?.sessionId ?? null })
  handler({ sessionId: 's1' }, { type: 'user/message', seq: 1, data: { message: { source: { idempotencyKey: 'w_1#7' } } } })
  await new Promise((resolve) => setTimeout(resolve, 30))
})

test('端到端：旧形状（整快照一个参数）也认', async () => {
  const calls = []
  const db = fakeDb({ work: { id: 'w_1' }, inbox: { id: 7, workId: 'w_1', ackedAt: null }, calls })
  const handler = createAckHandler({ db: async () => db, sessionIdOf: (p) => p?.id ?? p?.sessionId ?? null })
  handler({
    id: 's1',
    surfaceManager: {
      log: [{ type: 'user/message', seq: 4, data: { message: { source: { idempotencyKey: 'w_1#7' } } } }],
    },
  })
  await until(() => calls.some(([name]) => name === 'ackInbox'))
  assert.deepEqual(calls.at(-1), ['ackInbox', 7])
})
