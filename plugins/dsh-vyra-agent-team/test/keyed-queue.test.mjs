/**
 * 按 key 串行的队列（`lib/keyed-queue.js`）的行为测试。
 *
 * 这是调度器「同一 Agent 的派单事务永不并发」的第一道锁（规格 §7.2 / [RPT-AT] §5.2
 * 机制①）。测试只断言产品代码的对外行为：入队顺序、同 key 串行与不同 key 并行、
 * 错误传播方向、以及队尾清理的时机。测试里不重抄队列逻辑。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createKeyedQueue, LOCK_REENTERED } from '../lib/keyed-queue.js'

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

/** 一个手动 resolve 的 gate，用于由测试精确决定某个任务何时收尾。 */
function manualGate() {
  let open
  const promise = new Promise((resolve) => { open = resolve })
  return { promise, open }
}

/**
 * 以微任务为步长轮询，直到 predicate 成立；到 tick 预算仍未成立即报错（不静默假绿）。
 *
 * 只让出微任务而不是 sleep(0)：宏任务边界会把整条 promise 链一口气跑完，
 * 那样观察不到「第一个任务在跑、后续任务还没开始」这个中间状态。
 */
async function waitForTicks(predicate, label = '条件', ticks = 500) {
  for (let tick = 0; tick < ticks; tick += 1) {
    if (predicate()) return tick
    await Promise.resolve()
  }
  if (predicate()) return ticks
  throw new Error(`等待超时：${label}`)
}

test('队尾清理时机：插队者不得越过已在排队的任务', async () => {
  // 回归用例。若 finally 无条件 tails.delete(key)，被抹掉的是「别人登记的队尾」，
  // 危害是滞后的：已登记的 promise 不受影响（每一棒都握着自己的 tail），
  // 受损的是「清理之后第一个读 tails 的入队者」—— 它读到 undefined，以为通道空闲，
  // 于是排到了已在排队者的前面。
  //
  // 实测出的确定性交错（不是并发，是顺序错乱）：
  //   第 1 棒收尾（'1-end' 已打印）但 finally 尚未执行的那个窗口里入队第 4 棒 ——
  //   正确实现：1,2,3,4；M2 实现：1,4,2,3（第 4 棒越过第 2、3 棒）。
  // 因此断言「全部按入队顺序完成」，而不依赖并发计数。
  const q = createKeyedQueue()
  const events = []
  const job = (label, gate) => async () => {
    events.push(`${label}-start`)
    if (gate !== undefined) await gate.promise
    events.push(`${label}-end`)
    return label
  }

  const gate1 = manualGate()
  const first = q.run('a', job('1', gate1))
  // 第 1 棒仍阻塞在 gate 上时，第 2、3 棒入队，各自登记自己的队尾
  const second = q.run('a', job('2'))
  const third = q.run('a', job('3'))

  gate1.open()
  // 推进到第 1 棒阻塞在 gate 上（数微任务 tick 是必须的：run 先 await 队尾才进 fn）
  await waitForTicks(() => events.includes('1-start'))
  assert.ok(!events.includes('2-start'), `第 1 棒未收尾，第 2 棒就开始了：${events.join(',')}`)

  // 推进到第 1 棒打印 '1-end'，但停在它的 finally 执行之前：这是唯一的交错窗口
  await waitForTicks(() => events.includes('1-end'))

  // 在这个窗口里入队第 4 棒：它是「第 1 棒清理之后第一个读 tails 的任务」
  const fourth = q.run('a', job('4'))

  assert.deepEqual(await Promise.all([first, second, third, fourth]), ['1', '2', '3', '4'])
  assert.deepEqual(
    events,
    ['1-start', '1-end', '2-start', '2-end', '3-start', '3-end', '4-start', '4-end'],
    `同 key 的任务必须按入队顺序完成：${events.join(',')}`,
  )
  assert.equal(q.size(), 0)
})

test('后入队的任务在前一个结束前不会开始执行', async () => {
  // 用**闸门**而不是 `sleep(20)`：`node --test` 会并发跑多个文件，机器一忙，
  // "睡 5ms 时它一定还没开始"就变成了赌时序（实测偶发红）。
  const q = createKeyedQueue()
  let started = 0
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const blocking = q.run('a', async () => { started += 1; await gate; return 'first' })
  const queued = q.run('a', async () => { started += 1; return 'second' })

  await sleep(0)
  assert.equal(started, 1, '排队中的任务不应提前开始')
  assert.equal(await settleState(queued), 'pending', '排队中的 promise 不应提前结算')

  release()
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

test('前一棒异步 reject 且后一棒已在排队：后一棒拿到自己的结果', async () => {
  // 这条用例覆盖 gate 存在的理由。上一棒「同步抛错」时，错误在下一棒用到队尾之前
  // 就已结算并清理，测不到污染；这里让第 1 棒异步地晚一点才 reject，而第 2 棒在它
  // 还在跑的时候就已经入队、已经把它的 promise 当成了要等的队尾。
  // 若把队尾直接链在任务本身的 promise 上（不用只会 resolve 的 gate），第 1 棒的
  // rejection 就会漏给第 2 棒，第 2 棒会复读 boom-1 而不是返回自己的结果。
  const q = createKeyedQueue()
  let secondStarted = false
  const first = q.run('c', async () => { await sleep(5); throw new Error('boom-1') })
  const second = q.run('c', async () => { secondStarted = true; return 'second-own-result' })

  await assert.rejects(first, /boom-1/)
  assert.equal(await second, 'second-own-result')
  assert.equal(secondStarted, true)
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

// ---------------------------------------------------------------------------
// 重入守卫（评审 M-3）
//
// 每条都带超时兜底：守卫的存在意义就是「坏掉时**报错**而不是挂死」，所以测试也不能
// 因为实现退化而自己卡住 —— 将来把它改规避了，结果是 fail，不是 timeout。
// ---------------------------------------------------------------------------

/**
 * 给一个可能永不结算的 promise 兜底超时。
 *
 * 超时值远大于任何被测路径的正常耗时（这些路径要么同步完成，要么一个 tick 内完成），
 * 所以「超时」只可能意味着真的挂住了，而不是机器慢。
 */
function withDeadline(promise, ms = 2000) {
  return Promise.race([
    promise.then(
      (value) => ({ outcome: 'resolved', value }),
      (error) => ({ outcome: 'rejected', code: error?.code, value: error }),
    ),
    sleep(ms).then(() => ({ outcome: 'HUNG' })),
  ])
}

test('重入守卫：a → a 抛 lock-reentered，而不是挂死', async () => {
  const q = createKeyedQueue()
  // `run` 是 async 函数，拒绝以 rejected promise 的形式出现；用 withDeadline 兜底，
  // 坏掉时是「HUNG」而不是测试卡死。
  const result = await withDeadline(q.run('a', () => q.run('a', () => 'inner')))
  assert.equal(result.outcome, 'rejected', `内层应当被拒绝，实际：${JSON.stringify({ outcome: result.outcome })}`)
  assert.equal(result.code, LOCK_REENTERED)
  // 通道随后可用。
  assert.equal(await q.run('a', () => 'after'), 'after')
})

test('重入守卫：跨层 a → b → a 抛 lock-reentered，而不是挂死', async () => {
  const q = createKeyedQueue()
  // a 已由最外层持有；隔着 b 再取 a —— 只记一层的实现会在这里静默挂住。
  const outer = q.run('a', () => q.run('b', () => q.run('a', () => 'inner-a')))
  assert.equal((await withDeadline(outer)).outcome, 'rejected', 'a → b → a 必须被拒绝')
  assert.equal((await withDeadline(q.run('a', () => 'fresh'))).outcome, 'resolved', '通道仍然可用')
})

test('重入守卫不误伤：a → b 嵌套不同 key 正常完成', async () => {
  const q = createKeyedQueue()
  const result = await withDeadline(q.run('a', () => q.run('b', () => 'b-ok')))
  assert.deepEqual(result, { outcome: 'resolved', value: 'b-ok' })
  assert.equal(q.size(), 0)
})

test('重入守卫不误伤：临界区里逃逸的回调，在外层结算后取同 key 正常排队', async () => {
  const q = createKeyedQueue()

  // (1) 同步段里登记一个回调，稍后（另一个 tick）才调用 —— 那时外层已结算。
  let invoker
  await q.run('a', () => {
    invoker = () => q.run('a', () => 'later-ok')
  })
  assert.deepEqual(await withDeadline(invoker()), { outcome: 'resolved', value: 'later-ok' })

  // (2) 用 setTimeout 逃逸：回调会继承当时的持有集合，必须按「已释放」处理。
  let viaTimer
  await q.run('a', () => {
    setTimeout(() => { viaTimer = q.run('a', () => 'timer-ok') }, 0)
  })
  // 等回调登记（一个 tick 足够）。
  await sleep(10)
  assert.ok(viaTimer, 'setTimeout 回调应当已执行')
  assert.deepEqual(await withDeadline(viaTimer), { outcome: 'resolved', value: 'timer-ok' })
  assert.equal(q.size(), 0)
})

