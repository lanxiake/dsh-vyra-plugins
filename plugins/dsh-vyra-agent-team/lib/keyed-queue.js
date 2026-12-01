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
 * ## 判据：沿异步链累积的持有集合
 *
 * 每个 key 有一个「持有记号」（`token`），`run` 在**调用那个同步帧**里检查继承来的
 * 集合，然后把「继承集合 + 自己」作为新的集合交给 fn。集合记录的是 `key → token`，
 * 而 token 在通道释放时被置为已释放 —— 于是：
 *
 * | 写法 | 结果 |
 * |---|---|
 * | `run('a', () => run('a', …))` | 抛 `lock-reentered` |
 * | `run('a', () => run('b', () => run('a', …)))` | 抛 `lock-reentered`（跨层） |
 * | `run('a', () => run('b', …))` | 正常入队 |
 * | 临界区里 `.then` / `setTimeout` 逃逸、外层已结算后再取 `a` | 正常排队（token 已释放） |
 *
 * 「token 已释放」这一条是必需的：逃逸出去的回调会**继承**当时的集合，若只看 key
 * 是否存在，外层早就结束的正常排队也会被误判成重入。
 *
 * @module dsh-vyra-agent-team/keyed-queue
 */
import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * 同 key 重入的错误码。调用方靠它区分「写错了锁的范围」（不可重试，是 bug）与
 * 「前一个任务失败」（可重试）。
 */
export const LOCK_REENTERED = 'lock-reentered'

/** 没有继承任何持有关系时的空集合（只读；`Object.freeze` 拦不住 Map 的写入，所以从不当它可写用）。 */
const EMPTY_HELD = Object.freeze(new Map())

/**
 * 当前异步上下文持有的通道。
 * @type {AsyncLocalStorage<Map<string, { released: boolean }>>}
 */
const held = new AsyncLocalStorage()

/**
 * 继承集合里是否仍有一个**未释放**的持有者占着 `key`。
 *
 * 判据必须是 `token.released === false`（未释放），不能用 `!== false` —— 后者在
 * 「已释放」时才为真，意思正好反过来，会让重入检测永远不触发。
 *
 * @param {Map<string, { released: boolean }>} inherited - 继承来的持有集合。
 * @param {string} key - 要取的 key。
 * @returns {boolean} 重入时为 true。
 */
function heldByLiveAncestor(inherited, key) {
  const token = inherited.get(key)
  return token !== undefined && token.released === false
}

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
   * 在当前异步链上已经持有 `key` 时**先于入队**抛 `code: 'lock-reentered'`。
   * @param key - 串行通道；同一 key 的操作永不并发。
   * @param fn - 要执行的操作，可以是同步函数或返回 promise 的函数。
   * @returns fn 的结果。
   * @throws 在当前异步链上已持有 `key` 时（{@link LOCK_REENTERED}），否则是 fn 的错误。
   */
  async function run(key, fn) {
    const inherited = held.getStore() ?? EMPTY_HELD
    if (heldByLiveAncestor(inherited, key)) {
      throw Object.assign(
        new Error(`keyed-queue: key ${JSON.stringify(key)} 在当前异步链上仍被持有，重入会死锁；不要在持有该通道时再对它调用 run`),
        { code: LOCK_REENTERED, key },
      )
    }

    // 这一层的持有记号。通道释放时置 released，逃逸到更晚的上下文里的继承集合随之失效。
    const token = { released: false }
    // 累积而不是替换：跨层重入（a → b → a）靠它才看得见 `a`。
    const owner = new Map([...inherited, [key, token]])

    const previous = tails.get(key) ?? Promise.resolve()
    let release
    const gate = new Promise((resolve) => { release = resolve })
    const tail = previous.then(() => gate)
    tails.set(key, tail)

    try {
      await previous
      // ⚠️ fn 必须在这里（同一个同步帧）被 held.run 包住调用。ALS 上下文只在同步栈
      // 内可见；若先 await 再调用，fn 会从一个后继微任务开始，外层的上下文早已退出 ——
      // 实测那样任何祖先都看不到（连 `a → a` 都检测不到）。
      return await held.run(owner, fn)
    } finally {
      token.released = true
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
