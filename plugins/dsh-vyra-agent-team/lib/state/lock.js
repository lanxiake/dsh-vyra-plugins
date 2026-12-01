/**
 * 单写者锁与只读降级（规格 §13）。
 *
 * 两个 DSH 窗口（Web 与 Desktop）共用 `$DSH_HOME/agent-team/`。两边都拿着内存里的
 * 团队、都整份重写 `teams/<id>.json`，同时开就会互相覆盖对方的改动。所以谁先拿到
 * `state.lock` 谁写，另一个只读**并继续正常读** —— 只读不是故障，是这个产品的正常
 * 形态，所以给用户的理由必须是一句人话。
 *
 * 锁文件内容是 `{ pid, at }`：
 *
 * | 情况 | 结果 |
 * |---|---|
 * | 没有锁文件 | 写自己的 → 可写 |
 * | `pid === process.pid` | 自己已持有 → 可写 |
 * | `kill(pid, 0)` 抛 `ESRCH` | 持有者已退出 → 接管 → 可写 |
 * | 其它一切（含 `EPERM`） | 只读 + 一句人话 |
 *
 * ## 已知限制：pid 复用
 *
 * **进程退出后，同一个 pid 号可以被一个毫不相干的新进程拿走。** 那时锁文件里记的
 * 仍是那个号，`kill(pid, 0)` 照样成功，于是本模块会认为「另一个窗口还活着」——
 * 明明是持有者崩了，团队却要一直只读下去。
 *
 * `at` 时间戳是本模块对它的**部分缓解，不是修复**：读不懂锁文件时，只有 `at`（实际取
 * 文件修改时间）旧到超过 {@link BROKEN_LOCK_STALE_MS} 才敢接管。但对**能读懂**的
 * 锁，本模块**不看时间**：一个真的活着、开着窗口一上午的 DSH 同样会让时间变旧，用
 * 时间戳判死会直接把正在写入的窗口踢掉，那比只读更糟。
 *
 * 因此这条限制今天没有真正被关掉：要关掉它，锁文件里得写入一个**属于这次进程生命
 * 周期**的标识（随机 token）并配心跳，而不只是一个会被平台复用的 pid —— 那也是
 * ds-bot `home-lock.js` 用 token + 心跳的原因。本任务按 brief 只落 `{ pid, at }`，
 * 所以这里不假装已经解决。**用户能看到的表现**是：持有者异常退出、且 pid 恰好被复用
 * 时，另一个窗口会一直只读，直到那个复用的进程自己退出 —— 关掉那个进程，或删掉
 * `state.lock` 即可恢复；`at` 让运维一眼看出这份锁是什么时候写的。
 *
 * @module dsh-vyra-agent-team/state/lock
 */
import { mkdir, readFile, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'

import { writeFileAtomic } from './atomic.js'
import { lockPath } from './paths.js'

/**
 * 锁文件的路径（`<root>/state.lock`），从 `paths.js` 原样再导出。
 *
 * 调用方不必同时 import 两个模块才能问「锁在哪」；这里只转发，不在本模块另写一份
 * `join(root, 'state.lock')`，否则改目录布局时要改两处。
 */
export { lockPath }

/**
 * 读不懂的锁文件（写到一半、或被杀在半路）多久之内仍按「有人正在写」处理。
 *
 * 锁文件只有几十字节、`writeFileAtomic` 的暂存 + 改名在毫秒级完成，所以一份读不懂的
 * 锁文件几乎只能来自**正在进行**的替换。等它超过一分钟还读不懂，就只可能是持有者死
 * 在了写锁的中途。
 */
export const BROKEN_LOCK_STALE_MS = 60_000

/**
 * 给用户看的只读原因。必须是句子，不能是错误码（规格 §13；ds-bot `store.js` 的
 * `readOnly()` 是同一个道理）。
 */
export const READ_ONLY_REASON = '另一个 DSH 窗口正在管理 Agent 团队，此窗口只读。'

/**
 * 读不懂锁文件时的只读原因。与 {@link READ_ONLY_REASON} 分开，因为用户能做的事不一样：
 * 这一句的出路是「等一会儿」，那一句是「关掉另一个窗口」。
 */
export const READ_ONLY_REASON_UNREADABLE
  = '团队数据目录里的锁文件读不懂（可能另一个窗口正在写），此窗口暂时只读。'

/** 只读结果。共享同一个冻结对象，调用方改不动它。 */
const READ_ONLY = Object.freeze({ readOnly: true, reason: READ_ONLY_REASON })
const READ_ONLY_UNREADABLE = Object.freeze({ readOnly: true, reason: READ_ONLY_REASON_UNREADABLE })

/** 自己持有写权。每次返回新对象，调用方随便改都不会影响别人。 */
const writable = () => ({ readOnly: false })

/**
 * 判断一个 pid 对应的进程现在是否还在。
 *
 * `process.kill(pid, 0)` 不发信号，只做存在性检查：三种结局各不相同 ——
 *
 * - **不抛**：进程在。
 * - **`ESRCH`**：没有这个进程。这是唯一能证明「持有者已退出」的信号。
 * - **`EPERM`**：进程**在**，只是本进程没权限对它发信号。Windows 上别人的进程、
 *   受保护的系统进程都是这样。把它当成「已退出」会直接抢走一个正在写入的窗口的锁。
 *
 * 除 `ESRCH` 以外的任何失败（`EACCES`、`EINVAL`、没有 `code` 的异常……）都按「还在」
 * 处理：**fail-closed** —— 判错的两种代价分别是「一个窗口只读」和「两份数据互相覆盖」，
 * 后者不可接受。
 *
 * 导出成 `__` 前缀的接缝，是因为测试没法真的造出 `EPERM` 或 `ESRCH`（那需要一个属于
 * 别人的进程 / 一个不存在的进程）；接缝让这两条分支由产品代码自己判、由测试断言结果。
 *
 * @param {number} pid - 待检查的进程号。
 * @param {(pid: number, signal: number) => unknown} [kill] - 检查方式，默认 `process.kill`。
 * @returns {boolean} 只要无法证明它已退出，就是 true。
 */
export function __isAlive(pid, kill = process.kill) {
  try {
    kill(pid, 0)
    return true
  } catch (error) {
    return error?.code !== 'ESRCH'
  }
}

/**
 * 锁文件的读与写。默认就是真实文件系统；测试用来固定「读到无锁之后、写之前别人插了
 * 进来」这个瞬时竞态。
 *
 * @typedef {object} LockIo
 * @property {(path: string) => Promise<string | undefined>} read - 锁文件的文本；文件不存在时
 *   返回 `undefined`。**其它失败照常抛** —— 「读不了」与「没有锁」是两件事。
 * @property {(path: string, text: string) => Promise<void>} claim - 写入锁文件（原子替换）。
 * @property {(path: string) => Promise<number | undefined>} [mtime] - 锁文件的修改时间（毫秒）；
 *   拿不到时 `undefined`。
 */

/**
 * 真实文件系统上的锁文件读写。`claim` 走 {@link writeFileAtomic}：进程在写锁的中途被
 * 杀掉时，不能留下半截锁文件。
 * @returns {LockIo}
 */
function fileSystemIo() {
  return {
    async read(path) {
      try {
        return await readFile(path, 'utf8')
      } catch (error) {
        if (error?.code === 'ENOENT') return undefined
        throw error
      }
    },
    claim: async (path, text) => {
      // 首次启动、或用户删过 `agent-team/` 时父目录还不存在。这一行的 ENOENT 只可能是
      // 「目录不存在」，所以顺手恢复它；其它写错误照常上抛 —— 磁盘满、目录只读不是
      // 「另一个窗口在写」，伪装成只读会把用户引到错的出路。
      await mkdir(join(path, '..'), { recursive: true })
      await writeFileAtomic(path, text)
    },
    async mtime(path) {
      try {
        return (await stat(path)).mtimeMs
      } catch {
        return undefined
      }
    },
  }
}

/**
 * 解析锁文件的内容。
 *
 * 三种结局：「有 pid」「是 JSON 但没有可用的 pid」「根本解析不了」。它们不能合并：
 * 前两者是**确定**的 —— 一份能解析的 JSON 里没有合法 pid，说明写它的不是本插件（或
 * brief 之前的格式），这种残留可以直接接管；只有解析失败才可能是另一个窗口正在替换
 * 文件，必须看时间戳。
 *
 * @param {string} text - 锁文件文本。
 * @returns {{ state: 'held', pid: number } | { state: 'stale' } | { state: 'unreadable' }}
 */
function parseLock(text) {
  let value
  try {
    value = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
  } catch {
    return { state: 'unreadable' }
  }
  const pid = value !== null && typeof value === 'object' ? value.pid : undefined
  // 0、负数、小数、字符串都不是能交给 kill 的进程号。`1.5` 会被 Node 取整成 1 而误判
  // 成 init，所以这里要求的是整数。
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return { state: 'stale' }
  return { state: 'held', pid }
}

/**
 * 读锁文件并解码。
 *
 * 「没有锁文件」「有锁」「读不懂」分开：新窗口正常启动的样子是第一种；第四种（读锁
 * 本身失败）既不知道谁持有，也不能当成没有锁 —— 两种都按只读处理，但理由不同。
 *
 * @param {string} path - 锁文件路径。
 * @param {LockIo} io - 文件系统。
 * @returns {Promise<{ state: 'absent' } | { state: 'held', pid: number } | { state: 'stale' } | { state: 'unreadable' }>}
 */
async function readLock(path, io) {
  let text
  try {
    text = await io.read(path)
  } catch {
    // 读不了锁文件（权限、磁盘、编码）不能当作「没有锁」。不知道谁持有，就只读。
    return { state: 'unreadable' }
  }
  if (text === undefined) return { state: 'absent' }
  return parseLock(text)
}

/**
 * 尝试取得写权；拿不到就降级为只读并说明原因。
 *
 * 流程是「读 → 判断 → 写 → 复核」，全程 async。两个窗口同时启动、同时读到「没有锁
 * 文件」时，后写的一方会盖掉先写的一方。锁文件本身用原子替换写入，所以文件永远是完整
 * 的，但**谁持有**只能靠写完后的复核：
 *
 * ```
 * 读锁 → 判定「可以接管」→ 写自己的 → 再读一次
 *   复核到的 pid 不是自己 → 别人比我晚写，他赢了 → 改回只读
 * ```
 *
 * 复核只能让一方留在写权上：两次写入必有先后，读到自己 pid 的那方一定是最后一次
 * 写入者，而它之后不会再有人写（后来者复核时会看到它的 pid，按「别人持有」退让）。
 * 「自己的 pid」这件事没有歧义 —— 本模块只认 `process.pid`，同一进程内的多次调用本来
 * 就共享同一把锁。作为额外的保险，{@link __settle} 让整段抢锁在 0–50ms 的随机抖动
 * 之后才开始：抖动比一次锁读写的往返长得多，所以「两边都写了一遍」这一步几乎走不到。
 *
 * **抖动必须在读锁之前**（所以它包住了整段，而不是只包住最后的复核）。若先读、再抖、
 * 拿那次读的结果当复核，复核的时点就被提前到了抖动之前 —— 对方在抖动期间写下的锁会
 * 被漏掉，两边都以为自己是写者。写出这条来时遇到的正是这个错误。
 *
 * @param {string} root - 数据根目录（`$DSH_HOME/agent-team`）。
 * @param {object} [options]
 * @param {(pid: number, signal: number) => unknown} [options.kill] - 判活方式，见 {@link __isAlive}。
 * @param {(path: string) => LockIo} [options.locks] - 锁文件读写的构造方式（测试接缝）。
 * @param {() => number} [options.now] - 时钟（测试接缝）。
 * @param {number} [options.jitter] - 抖动上限毫秒数，默认 50（测试接缝）。
 * @param {() => number} [options.random] - 抖动的随机源（测试接缝）。
 * @returns {Promise<{ readOnly: false } | { readOnly: true, reason: string }>}
 */
export function acquire(root, options = {}) {
  const path = lockPath(root)
  return __settle(() => claimOnce(path, root, options), options)
}

/**
 * 「读 → 判断 → 写 → 复核」一轮。见 {@link acquire}。
 *
 * @param {string} path - 锁文件路径。
 * @param {string} root - 数据根目录。
 * @param {object} options - {@link acquire} 的选项。
 * @returns {Promise<{ readOnly: false } | { readOnly: true, reason: string }>}
 */
async function claimOnce(path, root, options) {
  const io = (options.locks ?? fileSystemIo)(path)
  const isAlive = (pid) => __isAlive(pid, options.kill ?? process.kill)
  const now = options.now ?? Date.now
  const self = ownPid(options)

  const current = await readLock(path, io)

  if (current.state === 'held' && current.pid === self) return writable()

  // 「读不懂」可能是正在写的锁（看时间戳）；「有 JSON 但没合法 pid」是确定没人能持有
  // 的残留（直接接管）；「读锁失败」则是不知道谁持有（只读）。
  if (current.state === 'unreadable') {
    // 只有在它已经旧到「不可能是正在写的锁」时才接管。
    const mtime = await io.mtime?.(path)
    if (typeof mtime !== 'number' || !(now() - mtime > BROKEN_LOCK_STALE_MS)) return READ_ONLY_UNREADABLE
  } else if (current.state === 'held' && isAlive(current.pid)) {
    // 另一个活着的窗口持有。绝不改写锁文件 —— 只读的一方若把自己的 pid 写进去，
    // 它一退出，这份锁就成了「死锁」，下一个窗口会把真正的持有者挤掉。
    return READ_ONLY
  }

  await io.claim(path, JSON.stringify({ pid: self, at: now() }))

  // 复核：刚才那次读之后，可能已经有别人写下了他的锁。
  const after = await readLock(path, io)
  return after.state === 'held' && after.pid === self ? writable() : READ_ONLY
}

/**
 * "本进程"是谁。生产路径就是 `process.pid`；`options.__pid` 只给测试在同一进程里
 * 模拟两个窗口（见 {@link release} 的说明）。
 * @param {{ __pid?: unknown }} [options]
 * @returns {number}
 */
function ownPid(options) {
  const pid = options?.__pid
  return typeof pid === 'number' && Number.isInteger(pid) && pid > 0 ? pid : process.pid
}

/**
 * 写权成立前的抖动。见 {@link acquire} 的说明。
 *
 * 导出成 `__` 前缀的接缝：`jitter` 注入成 0 让「写入后被别人盖掉」这一支在测试里可
 * 复现，而不必真起两个并发进程去赌时序。
 *
 * @template T
 * @param {() => Promise<T>} attempt - 抖动之后要执行的一轮抢锁。
 * @param {{ jitter?: number, random?: () => number }} [options]
 * @returns {Promise<T>} `attempt` 的结果。
 */
export async function __settle(attempt, options = {}) {
  const jitter = options.jitter ?? 50
  const random = options.random ?? Math.random
  const wait = Math.floor(random() * jitter)
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
  return attempt()
}

/**
 * 只删自己持有的锁。
 *
 * 不是自己的锁一概不碰：另一个窗口持有写权时，它随时可能回退到只读并重读这里的判断，
 * 删掉它的锁等于把写权让给下一个敲门的人。
 *
 * ## 跨进程的"本进程"是什么（Task 18 的装配需要它）
 *
 * 默认判据是 `pid === process.pid`：同一进程内的多次 `acquire` 共享一把锁，所以"删自己的锁"
 * 就是"锁里写着 `process.pid`"。宿主里一个窗口只有一个进程，这正是要的语义。
 *
 * 但测试（以及将来可能出现的"一个宿主进程跑两个数据根"的诊断脚本）会在**同一个进程**里
 * 模拟两个窗口：两边都按 `process.pid` 写锁，于是"A 退出、B 恢复写权"这件事没法造出来
 * （见 `test/index.test.mjs` 的锁恢复用例）。为此留一个测试接缝 `__pid`：它**只**改"本进程
 * 是谁"，不改任何判据；生产代码不传，行为与之前逐字节一致。
 *
 * @param {string} root - 数据根目录。
 * @param {{ __pid?: number }} [options] - `__pid` 是测试接缝。
 * @returns {Promise<boolean>} 是否真的删了一份属于自己的锁。
 */
export async function release(root, options = {}) {
  const self = ownPid(options)
  const path = lockPath(root)
  const current = await readLock(path, fileSystemIo())
  if (current.state !== 'held' || current.pid !== self) return false
  try {
    await unlink(path)
    return true
  } catch (error) {
    // 已经在别处被删掉了：结果一样，不算失败。
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

/**
 * 锁文件此刻是否写着 `pid`。
 *
 * 这是「我方仍是唯一写者」的**唯一**判据（Task 4 的写入门禁读它）：`acquire` 的结果
 * 是调用那一刻的快照，之后对方可能接管，也可能自己退出。
 *
 * @param {string} root - 数据根目录。
 * @param {number} [pid] - 要核对的进程号，默认 `process.pid`。
 * @returns {Promise<boolean>}
 */
export async function isHeld(root, pid = process.pid) {
  const current = await readLock(lockPath(root), fileSystemIo())
  return current.state === 'held' && current.pid === pid
}
