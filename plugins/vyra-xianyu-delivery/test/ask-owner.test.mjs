// 「AI 拿不准 → 找卖家拍板」：全部依赖注入假实现，不碰真实 DB / IM。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createOwnerAsk, HOLDING_REPLY } from '../lib/ask-owner.js'

/** 假环境：可控时钟 + 计数器的 store / notify / im。 */
function harness({ coalesceMs = 10 * 60 * 1000, withIm = true, notifyThrows = false, addTaskThrows = false } = {}) {
  const clock = { t: 1_000_000 }
  const calls = { pending: [], notify: [], rich: [], logs: [] }

  const store = {
    addPendingTask(task) {
      if (addTaskThrows) throw new Error('db locked')
      calls.pending.push(task)
      return { id: calls.pending.length }
    },
    recordNotify() {},
    lastSentAtOfKind() {
      return null
    },
  }

  const notify = async (kind, payload) => {
    calls.notify.push({ kind, payload })
    if (notifyThrows) throw new Error('im down')
    return { state: 'sent', sent: 1 }
  }

  const im = withIm
    ? {
        async sendRich(msg) {
          calls.rich.push(msg)
          return { ok: true }
        },
      }
    : null

  const owner = createOwnerAsk({
    account: () => 'acct-1',
    store,
    notify,
    im,
    coalesceMs,
    now: () => clock.t,
    logger: (line) => calls.logs.push(String(line)),
  })

  return { owner, clock, calls, im }
}

test('HOLDING_REPLY 是一句给买家的安抚话术', () => {
  assert.equal(typeof HOLDING_REPLY, 'string')
  assert.ok(HOLDING_REPLY.length > 0)
  assert.ok(HOLDING_REPLY.includes('稍等'), HOLDING_REPLY)
})

test('第一次 ask：asked=true，notify 与 addPendingTask 各调用一次', async () => {
  const { owner, calls } = harness()
  const r = await owner.ask({ cid: 'c1', itemId: 'i1', buyerNick: '小明', question: '能便宜吗', reason: '议价' })

  assert.equal(r.asked, true)
  assert.equal(r.throttled, false)
  assert.equal(r.holdingReplySent, false)
  assert.equal(calls.notify.length, 1)
  assert.equal(calls.pending.length, 1)
  assert.equal(calls.notify[0].kind, 'ask_owner')
  assert.equal(calls.notify[0].payload.cid, 'c1')
  assert.equal(calls.notify[0].payload.throttleKey, 'ask_owner:c1')
})

test('addPendingTask 落库字段正确', async () => {
  const { owner, calls } = harness()
  await owner.ask({ cid: 'c1', itemId: 'i1', buyerNick: '小明', question: '能便宜吗', reason: '议价' })
  const task = calls.pending[0]
  assert.equal(task.kind, 'ask_owner')
  assert.equal(task.orderNo, '')
  assert.equal(task.itemId, 'i1')
  assert.equal(task.buyerNick, '小明')
  assert.equal(task.accountId, 'acct-1')
  assert.ok(task.detail.includes('议价'))
  assert.ok(task.detail.includes('能便宜吗'))
})

test('同一 cid 在 coalesceMs 内第二次 ask：throttled=true、asked=false，但工单仍然建', async () => {
  const { owner, calls, clock } = harness({ coalesceMs: 60_000 })
  await owner.ask({ cid: 'c1', reason: '议价' })
  clock.t += 59_999
  const second = await owner.ask({ cid: 'c1', reason: '议价' })

  assert.equal(second.throttled, true)
  assert.equal(second.asked, false)
  assert.equal(calls.notify.length, 1, '节流后不应再通知卖家')
  assert.equal(calls.pending.length, 2, '工单必须留，不能被节流吞掉')
})

test('recentlyAsked 在窗口内 true、窗口外 false', async () => {
  const { owner, clock } = harness({ coalesceMs: 60_000 })
  assert.equal(owner.recentlyAsked('c1'), false)
  await owner.ask({ cid: 'c1', reason: 'x' })
  assert.equal(owner.recentlyAsked('c1'), true)
  clock.t += 60_000
  assert.equal(owner.recentlyAsked('c1'), false)
  assert.equal(owner.recentlyAsked('c2'), false)
})

test('超过 coalesceMs 后重新通知', async () => {
  const { owner, calls, clock } = harness({ coalesceMs: 60_000 })
  await owner.ask({ cid: 'c1' })
  clock.t += 60_000
  const r = await owner.ask({ cid: 'c1' })
  assert.equal(r.throttled, false)
  assert.equal(r.asked, true)
  assert.equal(calls.notify.length, 2)
})

test('不同 cid 互不影响', async () => {
  const { owner, calls } = harness()
  await owner.ask({ cid: 'c1' })
  const second = await owner.ask({ cid: 'c2' })
  assert.equal(second.throttled, false)
  assert.equal(second.asked, true)
  assert.equal(calls.notify.length, 2)
  assert.deepEqual(calls.notify.map((c) => c.payload.cid), ['c1', 'c2'])
  assert.equal(calls.pending.length, 2)
})

test('cid 为空时什么都不做', async () => {
  const { owner, calls } = harness()
  const r = await owner.ask({ cid: '' })
  assert.deepEqual(r, { asked: false, throttled: false, holdingReplySent: false })
  assert.equal(calls.notify.length, 0)
  assert.equal(calls.pending.length, 0)
})

test('holdingReply:true 且有 im → 调用一次 im.sendRich，内容为 HOLDING_REPLY', async () => {
  const { owner, calls } = harness({ withIm: true })
  const r = await owner.ask({ cid: 'c1', itemId: 'i1', holdingReply: true })
  assert.equal(r.holdingReplySent, true)
  assert.equal(calls.rich.length, 1)
  assert.equal(calls.rich[0].text, HOLDING_REPLY)
  assert.equal(calls.rich[0].cid, 'c1')
  assert.equal(calls.rich[0].itemId, 'i1')
})

test('holdingReply:true 但没有 im → 不崩，holdingReplySent=false', async () => {
  const { owner, calls } = harness({ withIm: false })
  const r = await owner.ask({ cid: 'c1', holdingReply: true })
  assert.equal(r.asked, true)
  assert.equal(r.holdingReplySent, false)
  assert.equal(calls.rich.length, 0)
})

test('notify 抛错：ask 不崩，asked=false，工单仍落库', async () => {
  const { owner, calls } = harness({ notifyThrows: true })
  const r = await owner.ask({ cid: 'c1', reason: '议价' })
  assert.equal(r.asked, false)
  assert.equal(r.throttled, false)
  assert.equal(calls.pending.length, 1)
  assert.ok(calls.logs.some((l) => l.includes('notify failed')), calls.logs.join('|'))
})

test('store.addPendingTask 抛错：ask 不崩，通知照发', async () => {
  const { owner, calls } = harness({ addTaskThrows: true })
  const r = await owner.ask({ cid: 'c1', reason: '议价' })
  assert.equal(r.asked, true)
  assert.equal(calls.notify.length, 1)
  assert.ok(calls.logs.some((l) => l.includes('pending task failed')), calls.logs.join('|'))
})

test('im.sendRich 抛错：holdingReplySent=false，不崩', async () => {
  const clock = { t: 1 }
  const owner = createOwnerAsk({
    account: () => 'a',
    store: { addPendingTask() {} },
    notify: async () => ({ state: 'sent' }),
    im: {
      async sendRich() {
        throw new Error('ws closed')
      },
    },
    now: () => clock.t,
    logger: () => {},
  })
  const r = await owner.ask({ cid: 'c1', holdingReply: true })
  assert.equal(r.holdingReplySent, false)
  assert.equal(r.asked, true)
})

test('买家原话截断到 200 字', async () => {
  const { owner, calls } = harness()
  await owner.ask({ cid: 'c1', question: 'x'.repeat(500), reason: 'r' })
  assert.ok(calls.pending[0].detail.includes('x'.repeat(200)))
  assert.ok(!calls.pending[0].detail.includes('x'.repeat(201)))
})
