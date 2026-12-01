/**
 * 按 key 串行的队列（`lib/keyed-queue.js`）的行为测试。
 *
 * 这是调度器「同一 Agent 的派单事务永不并发」的第一道锁（规格 §7.2 / [RPT-AT] §5.2
 * 机制①）。测试只断言产品代码的对外行为：入队顺序、同 key 串行与不同 key 并行、
 * 错误传播方向、以及队尾清理的时机。测试里不重抄队列逻辑。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createKeyedQueue } from '../lib/keyed-queue.js'

/** 真实定时器等待；20ms 级别足够观察到事件循环让出后的交错。 */
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms) })

/** 把一个 Promise 的结果折成「已结算 / 未结算」，用于断言排队中的任务尚未开始执行。 */
async function settleState(promise) {
  let value
  let settled = false
  promise.then(
    (result) => { value = `fulfilled:${result}`; settled = true },
    (error) => { value = `rejected:${error.message}`; settled = true },
  )
  await sleep(0)
  return settled ? value : 'pending'
}

test('同 key 严格串行，不同 key 并行', async () => {
  const q = createKeyedQueue()
  const order = []
  await Promise.all([
    q.run('a', async () => { order.push('a1-start'); await sleep(20); order.push('a1-end') }),
    q.run('a', async () => { order.push('a2') }),
    q.run('b', async () => { order.push('b1') }),
  ])
  // 同一 key 的第二个任务必须等第一个跑完
  assert.ok(order.indexOf('a1-end') < order.indexOf('a2'), `顺序错误：${order.join(',')}`)
  // 不同 key 不受 a 的串行影响
  assert.ok(order.indexOf('b1') < order.indexOf('a1-end'), `顺序错误：${order.join(',')}`)
  assert.equal(q.size(), 0)
})

test('连续入队三个同 key 任务并穿插 await，仍然严格串行（队尾清理时机）', async () => {
  // 回归用例：若 finally 里无条件 queues.delete(key)，第三个任务会在前一个的
  // 清理把队列条目删掉后读到 undefined，从而与前一个并发。
  const q = createKeyedQueue()
  const events = []
  let running = 0
  let maxConcurrent = 0
  const job = (label, ms) => async () => {
    running += 1
    maxConcurrent = Math.max(maxConcurrent, running)
    events.push(`${label}-start`)
    await sleep(ms)
    events.push(`${label}-end`)
    running -= 1
    return label
  }

  const first = q.run('a', job('1', 20))
  // 每两次入队之间让出事件循环，制造「前一个正在收尾、后一个已经入队」的交错
  await sleep(5)
  const second = q.run('a', job('2', 20))
  await sleep(5)
  const third = q.run('a', job('3', 20))

  assert.deepEqual(await Promise.all([first, second, third]), ['1', '2', '3'])
  assert.deepEqual(events, ['1-start', '1-end', '2-start', '2-end', '3-start', '3-end'])
  assert.equal(maxConcurrent, 1, `同 key 出现并发：${maxConcurrent}`)
  assert.equal(q.size(), 0)
})

test('后入队的任务在前一个结束前不会开始执行', async () => {
  const q = createKeyedQueue()
  let started = 0
  const blocking = q.run('a', async () => { started += 1; await sleep(20); return 'first' })
  const queued = q.run('a', async () => { started += 1; return 'second' })

  await sleep(5)
  assert.equal(started, 1, '排队中的任务不应提前开始')
  assert.equal(await settleState(queued), 'pending', '排队中的 promise 不应提前结算')

  assert.equal(await blocking, 'first')
  assert.equal(await queued, 'second')
  assert.equal(started, 2)
  assert.equal(q.size(), 0)
})

test('前一个任务抛错：错误传给该次调用方，后续任务照常执行', async () => {
  const q = createKeyedQueue()
  const seen = []
  let followThrough = false

  const failing = q.run('c', async () => { throw new Error('boom') })
  await assert.rejects(failing, /boom/)
  seen.push('rejected-delivered')

  assert.equal(await q.run('c', async () => { followThrough = true; return 'ok' }), 'ok')
  assert.equal(followThrough, true)
  assert.deepEqual(seen, ['rejected-delivered'])
  assert.equal(q.size(), 0)
})

test('前一个抛错时已排队的后续任务不被拖死，且不会被同一错误污染', async () => {
  const q = createKeyedQueue()
  const order = []
  const first = q.run('c', async () => { order.push('first'); throw new Error('x') })
  const second = q.run('c', async () => { order.push('second'); await sleep(5); return 'survived' })

  await assert.rejects(first, /x/)
  // 后续任务必须能跑完并返回自己的结果，而不是复读前一个任务的错误
  assert.equal(await second, 'survived')
  assert.deepEqual(order, ['first', 'second'])
  assert.equal(q.size(), 0)
})

test('同步抛错同样被收敛为 rejection 并释放队列', async () => {
  const q = createKeyedQueue()
  await assert.rejects(q.run('a', () => { throw new Error('sync') }), /sync/)
  assert.equal(await q.run('a', async () => 'after'), 'after')
  assert.equal(q.size(), 0)
})

test('键值互不干扰：一个 key 抛错不影响另一个 key', async () => {
  const q = createKeyedQueue()
  const [failed, ok] = await Promise.all([
    q.run('a', async () => { throw new Error('a-failed') }).catch((error) => error.message),
    q.run('b', async () => { await sleep(5); return 'b-ok' }),
  ])
  assert.equal(failed, 'a-failed')
  assert.equal(ok, 'b-ok')
  assert.equal(q.size(), 0)
})

test('size() 反映在途的 key 数，全部结算后回到 0（不泄漏）', async () => {
  const q = createKeyedQueue()
  assert.equal(q.size(), 0)

  const a1 = q.run('a', async () => { await sleep(20); return 'a1' })
  const b1 = q.run('b', async () => { await sleep(20); return 'b1' })
  assert.equal(q.size(), 2, '两个不同 key 在途应为 2')

  const a2 = q.run('a', async () => 'a2')
  assert.equal(q.size(), 2, '同一 key 的后续任务复用同一条队尾，不新增条目')

  await Promise.all([a1, b1, a2])
  assert.equal(q.size(), 0)
})

test('并发大量同 key 任务：串行且全部按入队顺序完成', async () => {
  const q = createKeyedQueue()
  const seen = []
  let running = 0
  let maxConcurrent = 0
  const tops = Array.from({ length: 20 }, (_, index) => q.run('same', async () => {
    running += 1
    maxConcurrent = Math.max(maxConcurrent, running)
    seen.push(index)
    await sleep(1)
    running -= 1
    return index
  }))

  assert.deepEqual(await Promise.all(tops), Array.from({ length: 20 }, (_, index) => index))
  assert.deepEqual(seen, Array.from({ length: 20 }, (_, index) => index))
  assert.equal(maxConcurrent, 1)
  assert.equal(q.size(), 0)
})

test('run 返回被调函数的返回值（含 undefined 与 falsy）', async () => {
  const q = createKeyedQueue()
  assert.equal(await q.run('a', async () => 0), 0)
  assert.equal(await q.run('a', async () => undefined), undefined)
  assert.equal(await q.run('a', async () => false), false)
  assert.equal(q.size(), 0)
})
