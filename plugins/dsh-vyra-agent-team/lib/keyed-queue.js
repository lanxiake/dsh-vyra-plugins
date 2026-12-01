/**
 * 按 key 串行的队列。
 *
 * 同一个 key 上的操作严格串行，不同 key 之间互不阻塞。调度器用它把「一个 Agent 的
 * 派单事务」串起来：读状态 → 判可用 → 占任务 → 派发，这几步之间只要有一次让出
 * 事件循环，两次并发派单就可能各自读到同一份未变更的状态、把同一个任务派两次。
 * 这是防重复派单的第一道锁（规格 §7.2 / [RPT-AT] §5.2 机制①），团队状态锁（Task 4）
 * 负责跨进程的那一道。
 *
 * @module dsh-vyra-agent-team/keyed-queue
 */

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
   * @param key - 串行通道；同一 key 的操作永不并发。
   * @param fn - 要执行的操作，可以是同步函数或返回 promise 的函数。
   * @returns fn 的结果。
   */
  async function run(key, fn) {
    const previous = tails.get(key) ?? Promise.resolve()
    let release
    const gate = new Promise((resolve) => { release = resolve })
    const tail = previous.then(() => gate)
    tails.set(key, tail)
    await previous
    try {
      return await fn()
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
