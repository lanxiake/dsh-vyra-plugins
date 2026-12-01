/**
 * 按 key 串行的队列。
 *
 * 同一个 key 上的操作严格串行，不同 key 之间互不阻塞。调度器用它把「一个 Agent 的
 * 派单事务」串起来：读状态 → 判可用 → 占任务 → 派发，这几步之间只要有一次让出
 * 事件循环，两次并发派单就可能各自读到同一份未变更的状态、把同一个任务派两次。
 * 这是防重复派单的第一道锁（规格 §7.2 / [RPT-AT] §5.2 机制①），团队状态锁（Task 4）
 * 负责跨进程的那一道。
 *
 * ## 同 key 重入 = 死锁，必须报出来
 *
 * 排在同一 key 上的任务要等**前一个**结算，所以如果在通道上再排一个自己 —— 内联
 * `await q.run(key, …)`，或把回调交给别的函数而那个函数又对同一个 key 调用 `run` ——
 * 内层永远等外层结算，外层永远等内层返回，整个通道静默挂死。规格 §7.3 的回滚步骤
 * 正是「失败后**重新加锁**」：把它误写进锁内，表现就是「某次派单后这个 Agent 再也不
 * 动了」，而且没有报错可查。
 *
 * 因此 `run` 用 {@link AsyncLocalStorage} 记住「当前异步上下文已持有哪些 key」，同一
 * key 的重入直接抛 `code: 'lock-reentered'`。用异步上下文而不是「当前有没有在跑」
 * 的布尔量：两个**并行**的调用（`Promise.all`）拿到的是同一条队尾，它们等的是对方
 * 前面那个任务，不是对方，必须允许；只有**嵌套**才是死锁。
 *
 * @module dsh-vyra-agent-team/keyed-queue
 */
import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * 同 key 重入的错误码。调用方靠它区分「写错了锁的范围」（不可重试，是 bug）与
 * 「前一个任务失败」（可重试）。
 */
export const LOCK_REENTERED = 'lock-reentered'

/**
 * 当前异步上下文持有的 key 集合。
 *
 * 顺带给出了 `run` 回调的**串行身份**：回调执行期间，`set` 进去的就是它自己，不并入
 * 外层 —— 于是嵌套的不同 key 是**各自**的通道，内层没有外层叠加的上下文，语义与不加
 * 这道守卫时一致。
 */
const held = new AsyncLocalStorage()

/**
 * 创建一个按 key 串行的队列。
 *
 * 内部每个 key 只保留一条「队尾」promise：新任务等这条队尾结算后才开始执行，然后
 * 把自己变成新的队尾。队尾用 gate 而不是上一个任务本身的 promise 来串联，因为
 * 上一个任务的 promise 可能被调用方以 rejection 结算，直接链上去会把错误漏给下一个
 * 任务；gate 只会 resolve，错误只经 `run` 的返回值传给该次调用的调用方。
 * @returns {{run: <T>(key: string, fn: () => Promise<T> | T) => Promise<T>, size: () => number}}
 */
export function createKeyedQueue() {
  /** @type {Map<string, Promise<void>>} key → 该 key 当前队尾 */
  const tails = new Map()

  /**
   * 在 key 的串行通道上执行 fn。
   *
   * fn 的结果（或错误）原样传给本次调用的调用方；前一个任务失败也不会让后续任务
   * 卡死，因为通道只依赖 gate 的 resolve。
   *
   * 在 fn 内部（同步或异步）再对**同一个 key** 调用 `run` 会抛 `code: 'lock-reentered'`
   * 而不是挂死：见模块注释。
   * @param key - 串行通道；同一 key 的操作永不并发。
   * @param fn - 要执行的操作，可以是同步函数或返回 promise 的函数。
   * @returns fn 的结果。
   * @throws fn 在同一个异步上下文里对同一个 key 重入时，且先于入队抛出。
   */
  async function run(key, fn) {
    if (held.getStore()?.has(key)) {
      throw Object.assign(
        new Error(`keyed-queue: key ${JSON.stringify(key)} 在不结算的情况下重入，会死锁；不要在持有该通道时再对它调用 run`),
        { code: LOCK_REENTERED, key },
      )
    }
    const previous = tails.get(key) ?? Promise.resolve()
    let release
    const gate = new Promise((resolve) => { release = resolve })
    const tail = previous.then(() => gate)
    tails.set(key, tail)
    await previous
    try {
      return await held.run(new Set([key]), fn)
    }
    finally {
      release()
      // 只有在没有后来者接手时才能删：此时可能已经有下一个任务把 tails 换成了
      // 自己的队尾，无条件 delete 会把那条通道一起抹掉，后来的任务读到 undefined
      // 就会越过已在排队的任务。
      if (tails.get(key) === tail) tails.delete(key)
    }
  }

  /**
   * 当前仍有在途操作的 key 数；全部结算后回到 0。
   *
   * 仅诊断用，不可作为「是否排空」的判据：同一个 key 上排着多个任务时它仍然是 1，
   * 所以 `size() === 0` 只能证明没有 key 在途，不能证明队列里没有别的任务。
   * @returns key 数。
   */
  function size() {
    return tails.size
  }

  return { run, size }
}
