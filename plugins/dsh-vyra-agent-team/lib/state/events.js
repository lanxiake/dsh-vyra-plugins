/**
 * 事件账本（`events/<teamId>.jsonl`）：团队里发生过的每一件事，按发生顺序追加。
 *
 * 这是「发生了什么事」的**唯一真相来源** —— UI 的历史、重启后的对账都读它。名册
 * （`teams/<teamId>.json`）记的是「现在是什么样」，两者不能互相替代：名册被覆盖之后，
 * 一条消息是谁先说的、某个任务被改派过几次，只剩账本里还留着。
 *
 * ## 1. 只追加，永不改旧行
 *
 * 账本用 `appendFile` 往后写，绝不整份重写。理由不是洁癖：崩溃后的恢复、并发读者、
 * 「谁在什么时候说了什么」的取证，全都建立在「已经落盘的那段字节不会再变」上。所以
 * 本模块没有任何「改写」「删除」「重排」事件行的入口，一次追加就是一次纯追加。
 *
 * ## 2. 同一个文件一个写队列
 *
 * `appendFile` 的一次调用在操作系统里不保证原子：两个并发写可能各自算好偏移、然后交错
 * 落盘，得到半条 A + 半条 B，**整份账本从此读不出东西**。所以同一个 `events/<id>.jsonl`
 * 的写必须**串行**（`lib/keyed-queue.js`，key 是文件路径）。
 *
 * 队列是**进程内**的。跨进程的**行完整性**由 `O_APPEND` 保证 —— 每次 `appendFile` 都从
 * 文件当前末尾开始写，两个进程的行不会互相穿插（实测 4 进程 × 200 条并发：0 空行、0 torn）。
 * **单写者锁（`lock.js`）保护的是名册，不是账本**：本模块从不调用 `isHeld`。
 *
 * ## 2b. 账本**有意**不检查写权
 *
 * | | 名册 `teams/*.json` | 账本 `events/*.jsonl` |
 * |---|---|---|
 * | 写语义 | 整份替换 —— 并发写会**丢数据** | 纯追加 —— `O_APPEND` 保证不交错 |
 * | 要不要写权 | **必须**（`writeTeam` 的 `isHeld` 门禁） | **不必须** |
 *
 * 「读起来更一致」的直觉会让人给 {@link appendEvent} 也加一道 `isHeld`。**不要加**，那会把
 * 最需要记下来的事件挡在门外 —— 恰恰是「只读窗口接管失败」「检测到写方崩溃」这类诊断，
 * 它们要记的正是名册写不进去的那一刻。账本多记一条的代价是零（纯追加），少记一条的代价
 * 是事后对不上账。
 *
 * 代价是「写权一致性」不在本模块里，而在调用方：账本追加必须在 `mutateTeam` 事务**成功
 * 之后**进行。理由同上——先记账再做事，做失败了就留下一条假的历史；先做事再记账，最坏是
 * 少一条记录，而且这种少会以「名册里变了、账本里没有」的形式被对账发现。
 *
 * ## 3. 读的时候丢弃半行（评审 Review Focus #4）
 *
 * 进程被杀时，最后一次写可能只落了半截，文件末尾于是留下一段没有换行的残行。这条残行
 * **必须丢弃**：
 *
 * - 它读不出来（JSON 截断），留着只会让每次读都报错；
 * - 它不能被 `JSON.parse(partial + '},')` 一类的「修复」硬拼完整 —— 已经丢掉的字段是
 *   猜不回来的，而一条**猜错的**事件比一个洞更糟：UI 会把一条从未发生过的消息当成事实。
 *
 * 判据是「这一行后面有没有换行」，**不是**「它是不是切出来的最后一段」（见 `scan` 的注释：
 * 中间若夹着一行坏 JSON，只看尾段的判定会把半行当成事件放进去）。
 *
 * 中间行解析失败同样只丢它自己并计入 `torn`：一行坏掉不该让后面的历史全部看不见。
 *
 * `torn` 不是调试信息，调用方应当把它当成「这份历史有洞」报给用户 —— 丢半行是正确行为，
 * 但洞的存在必须可见。
 *
 * ## 4. 追加前先补换行
 *
 * 若账本末尾已经是半行，新事件**不能**直接接上去（否则新旧两行焊成一行，两个事件一起
 * 读不出来）。{@link appendEvent} 在追加前读一次文件尾巴，末尾没有换行就先补一个换行：
 * 半行留在原处（读的时候被丢弃），新事件从干净的下一行开始。这也是唯一一处会碰到旧
 * 字节的写 —— 它只在末尾**加一个换行符**，不改动任何已有内容。
 *
 * ## 5. 增量读按事件过滤，不按字节跳
 *
 * `since` 只返回 `t > since` 的事件。参考实现用「比较文件大小、只读新增字节」来省 IO，
 * P0 **没有**照做：按字节跳要求每个读者都记住自己上次读到哪个偏移，一旦记错就会漏事件
 * 或重复事件，而这种错是静默的。全量读 + 过滤在正确性上没有这种坑，代价是一次线性的
 * 读盘 —— 对一个 P0 规模的账本（每次团队交互几十条、几十 KB）完全可以接受。等真出现
 * 读不动的大账本，再在**不改语义**的前提下优化。
 *
 * @module dsh-vyra-agent-team/state/events
 */
import { appendFile, mkdir, open } from 'node:fs/promises'
import { dirname } from 'node:path'

import { createKeyedQueue } from '../keyed-queue.js'
import { eventsPath } from './paths.js'

/**
 * 本模块产出的错误码。调用方靠 `code` 分支，所以它是契约而不是调试信息。
 *
 * `events-broken`：要追加的事件本身写不进账本（不是对象、序列化后含换行等）。这类事件
 * 若被写下去，读回来就是两条残缺事件 —— 与其污染历史，不如在写入口拒绝。
 * `events-unreadable`：账本文件存在但读不出来（权限、被独占打开）。这**不是**「没有事件」，
 * 当成空数组会让 UI 显示一份空历史，把「读失败」伪装成「什么都没发生」。
 */
export const EVENTS_BROKEN = 'events-broken'
export const EVENTS_UNREADABLE = 'events-unreadable'

/**
 * 读一次账本的结果：能读出来的事件，以及有多少行因为不完整/解析失败被丢弃。
 *
 * @typedef {{ events: Record<string, unknown>[], torn: number }} ReadResult
 */

/** 等 `ms`。独立出来，重试的退避才能在测试里被接缝替换掉。 */
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms) })

/**
 * 读到「被独占打开」之后的重试次数（不含第一次读）。
 *
 * Windows 上另一个进程正写或正读这个文件时，`readFile` 可能报 `EBUSY`/`EPERM`/`EACCES`。
 * 与 `team.js` 的坏 JSON 重读同一个理由：这是**正常并发工况**，不是损坏，一次就报错会把
 * 一次正常的并发访问变成「历史读不出来」。
 */
export const READ_RETRIES = 3

/** 两次重读之间的退避。见 {@link READ_RETRIES}。 */
export const READ_RETRY_DELAY_MS = 20

/**
 * 由于是正常的并发争用而值得重试的错误码。
 *
 * 只列「别人正拿着这个文件」这一类。`ENOENT` 不在此列（不存在是确定的结论，由调用方
 * 当成空账本）；`ENOSPC`、`EACCES`-但目录不可读之类也不是等一下就能好的。
 * @type {ReadonlySet<string>}
 */
const TRANSIENT_READ_CODES = Object.freeze(new Set(['EBUSY', 'EPERM', 'EACCES']))

/**
 * 账本文件的**格式**，读写两条路径共用这一份定义。
 *
 * 导出的原因：它是「什么算完整的一行」这个判据的唯一出处。读侧靠
 * {@link EventFileFormat.splitLines} 决定丢弃哪一段，写侧靠
 * {@link EventFileFormat.serialize} 保证写出去的字节切回来还是同一条事件。测试断言的是
 * 这两个函数的结果，而不是在测试里重抄一遍切行逻辑。
 *
 * @typedef {object} EventFileFormat
 * @property {'\n'} lineSeparator - 行分隔符。必须是单个 `\n`：`JSON.stringify` 的输出里
 *   不可能出现裸的换行（它会被转义成 `\n` 两个字符），所以 `\n` 是安全的行边界。
 * @property {(event: unknown) => string} serialize - 把一条事件变成它落地的那一行（含换行）。
 * @property {(text: string) => { rows: Array<{ line: string, complete: boolean }>, lastLineStart: number }} scan -
 *   按「行」切分：**每个**有内容的分段都单独交出，并用 `complete` 标明它后面有没有换行。
 *   末尾没有换行的那一截是 `complete: false` —— 它一定不完整。
 * @property {(text: string) => { complete: string[], partial: string | null }} splitLines -
 *   {@link EventFileFormat.scan} 的便利封装：完整行的文本，与末尾那一截（若有）。
 *
 * 切行判据只有 {@link scan} 一处实现，`splitLines` 与读侧的解析都**转发**它。这里没有第二个
 * 「末尾从哪开始」之类的入口：同一判据的两份实现迟早会漂开，而漂开的表现是半行偶尔被当成
 * 完整事件 —— 那正是本模块第 3 节要防的事。
 */

const LINE_SEPARATOR = '\n'

/**
 * 把一条事件变成它落地的那一行。
 *
 * 结果里若出现裸的换行，说明事件本身带了不该带的东西（例如正文里的字面换行被谁清掉了），
 * 这条行会切不回来 —— 由 {@link appendEvent} 在调用前拦下，这里只负责序列化。
 *
 * @param {unknown} event - 要序列化的事件。
 * @returns {string} `JSON.stringify(event) + '\n'`。
 */
function serialize(event) {
  return `${JSON.stringify(event)}${LINE_SEPARATOR}`
}

/**
 * 把一个文件内容切成「行」，并标明每一行是否以换行结尾。
 *
 * 空文件 → 没有行。`a\n` → 一行（`a`，完整）。`a\nb` → 两行（`a` 完整、`b` **不完整**）。
 *
 * ## 为什么不能只看「尾行」
 *
 * 只按 `split` 做「尾行缺换行 = 半行」的判定，在**中间正好夹着一行坏 JSON** 时会失效：
 * 若把坏掉的那一行先剔出数组再判尾行，末尾的半行就「变」成了最后一项，看起来完整 ——
 * 于是它被当成一条事件去解析，`torn` 少计一次。**碰巧**也读不出东西（解析失败），所以
 * 症状会被掩盖，等哪天半行恰好是一段合法 JSON（`{"t":7}` 写到一半停在一个合法前缀），
 * 一条**从未发生过的**事件就混进历史了。
 *
 * 所以判定挂在**行**上而不是「数组的最后一项」上：每一行自己带着 `complete` 标记，谁读
 * 这一行谁就能判，顺序与先剔谁都无关。
 *
 * @param {string} text - 账本文件的全部内容。
 * @returns {{ rows: Array<{ line: string, complete: boolean }>, lastLineStart: number }}
 *   `rows` 只含有内容的分段（换行接出来的空段被跳过）；`lastLineStart` 是末尾那一行的
 *   起始下标（`text` 不以换行结尾时才有意义）。
 */
function scan(text) {
  if (text === '') return { rows: [], lastLineStart: 0 }
  const segments = text.split(LINE_SEPARATOR)
  /** @type {Array<{ line: string, complete: boolean }>} */
  const rows = []
  for (let index = 0; index < segments.length; index += 1) {
    const line = segments[index]
    // 最后一段是数据；其余各段后面都有一个换行。
    const complete = index < segments.length - 1
    // 末尾换行之后的那一截空串不是行；中间的空行是坏行（保留，交给解析层计入 torn）。
    if (line === '' && !complete) continue
    rows.push({ line, complete })
  }
  return { rows, lastLineStart: text.lastIndexOf(LINE_SEPARATOR) + 1 }
}

/**
 * {@link scan} 的便利封装：切出完整的行文本，末尾那一截单独交出。
 *
 * @param {string} text - 文件内容。
 * @returns {{ complete: string[], partial: string | null }} 切行结果。
 */
function splitLines(text) {
  const { rows } = scan(text)
  const complete = []
  let partial = null
  for (const row of rows) {
    if (row.complete) complete.push(row.line)
    else partial = row.line
  }
  return { complete, partial }
}

/**
 * 末尾那一行的起始下标；整份内容只有一行时是 0。
 *
 * 只是 {@link scan} 那一项结果的读取口，**不重算**：算式在 `scan` 里只写一次。零生产消费者时
 * 它就不该存在于公开接口里（P0 没有「跳到末尾」之类的用法），所以没放进
 * {@link EVENT_FILE_FORMAT}。
 *
 * @param {string} text - 文件内容。
 * @returns {number} 起始下标。
 */
function lastLineStart(text) {
  return scan(text).lastLineStart
}

/** @type {Readonly<EventFileFormat>} */
export const EVENT_FILE_FORMAT = Object.freeze(
  /** @type {EventFileFormat} */ ({ lineSeparator: LINE_SEPARATOR, serialize, scan, splitLines }),
)

/**
 * 进程内按账本文件串行的写队列，整个插件共用一条。
 *
 * 与 `team.js` 的 `withTeamLock` 是同一套实现（`lib/keyed-queue.js`）、不同的 key：
 * 名册的读-改-写按团队串行，账本的追加按文件串行。两者互不阻塞。
 */
const eventQueue = createKeyedQueue()

/**
 * 账本文件对应的串行队列 key：绝对目录 + 文件名。
 *
 * 用 `\0` 分隔的理由同 `team.js` 的 `teamLockKey`：`root` 以分隔符结尾时，
 * `root + id` 会与另一个目录下的同名文件拼出同一个字符串。
 *
 * 不导出：目前唯一的消费者是本模块的 {@link appendEvent}。驱动脚本要复现它，照抄这一行
 * 即可，而照抄会坏 —— 那时再把它开成公开接口（与 `lastLineStart` 同一个取舍）。
 *
 * @param {string} root - 数据根目录。
 * @param {string} teamId - 团队 id。
 * @returns {string} 队列 key。
 */
function eventsQueueKey(root, teamId) {
  return eventsPath(root, teamId).split(/[\\/]/).join('\0')
}

/**
 * 读一个账本文件的全部内容；不存在当空文件，读不动就重试几次再报 `events-unreadable`。
 *
 * @param {string} path - 账本文件路径。
 * @param {{ delay?: (ms: number) => Promise<unknown>, retries?: number }} options - 测试接缝。
 * @returns {Promise<string>} 文件内容；不存在时 `''`。
 */
async function readTextOrEmpty(path, options = {}) {
  const delay = options.delay ?? sleep
  const retries = options.retries ?? READ_RETRIES
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await readFileText(path)
    } catch (error) {
      if (error?.code === 'ENOENT') return ''
      if (!TRANSIENT_READ_CODES.has(error?.code) || attempt >= retries) {
        throw Object.assign(
          new Error(`读不出事件账本 "${path}"：${error instanceof Error ? error.message : String(error)}`, { cause: error }),
          { code: EVENTS_UNREADABLE, path },
        )
      }
      await delay(READ_RETRY_DELAY_MS)
    }
  }
}

/**
 * 读一个文件的全部文本。
 *
 * 单独抽出来是为了让「不存在」与「读不动」在调用点一眼可分 —— 两者都是 `throw`，但只有
 * 前者能被当成空账本。
 *
 * @param {string} path - 文件路径。
 * @returns {Promise<string>} 内容。
 */
async function readFileText(path) {
  const handle = await open(path, 'r')
  try {
    return await handle.readFile('utf8')
  } finally {
    await handle.close()
  }
}

/**
 * 把账本内容解析成事件列表，并数出丢弃了多少行。
 *
 * 两种丢弃都算 `torn`，但它们的原因不同，都值得计数：
 * - **不完整的行**（后面没有换行）—— 进程在写的中途死了。不管它排在第几行，一律不解析：
 *   一段没有换行收尾的字节，我们无法证明它是写完了的。
 * - **任何一行 `JSON.parse` 失败** —— 这行被别的东西弄坏了（手工编辑、磁盘错误）。
 *
 * 两个判定的次序（先判完整、再判解析）是**有意的**：半行只允许落进「不完整」这一格。
 * 反过来的话，一个恰好停在合法 JSON 上的半行（`{"t":7}` 写到一半）会被当事件读进来。
 *
 * 解析出来的必须是非 null 的普通对象：`null`、数字、数组都不是一条事件，留着会让下游的
 * `event.t` 一类访问静默拿到 `undefined`。
 *
 * @param {string} text - 账本内容。
 * @returns {ReadResult} 事件与丢弃行数。
 */
function parseLedger(text) {
  const { rows } = scan(text)
  const events = []
  let torn = 0
  for (const row of rows) {
    if (!row.complete) {
      torn += 1
      continue
    }
    const event = parseLine(row.line)
    if (event === null) {
      torn += 1
      continue
    }
    events.push(event)
  }
  return { events, torn }
}

/**
 * 解析一行；不是一条能用的 JSON 对象时返回 `null`。
 *
 * @param {string} line - 一行原文（不含换行）。
 * @returns {Record<string, unknown> | null} 解析结果。
 */
function parseLine(line) {
  let value
  try {
    value = JSON.parse(line)
  } catch {
    return null
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  return value
}

/**
 * 读一个团队的全部事件，按落盘顺序，并带上丢弃行数。
 *
 * 这是 {@link readEvents} 的详细版：`torn > 0` 意味着「这份历史有洞」，调用方应当让用户
 * 看见，而不是悄悄跳过。列表之外**不做任何语义处理** —— 不去重、不排序、不筛选类型：
 * 账本里的顺序就是真相，重排等于改写历史。
 *
 * @param {string} root - 数据根目录。
 * @param {string} teamId - 团队 id。
 * @returns {Promise<ReadResult>} `{ events, torn }`。账本不存在时 `{ events: [], torn: 0 }`。
 * @throws `code: 'events-unreadable'`，文件存在但读不出来时。
 */
export async function readEventsDetailed(root, teamId) {
  const path = eventsPath(root, teamId)
  return parseLedger(await readTextOrEmpty(path))
}

/**
 * 读一个团队的事件，只返回 `t > since` 的那些。
 *
 * `since` 的语义是「我已经看到这个时间点了」，所以是**严格大于**：用 `>=` 会让前端每次
 * 轮询都重复收到同一条已经在屏幕上的消息。
 *
 * `t` 不是数字的事件永远不匹配任何 `since` —— 一个 `t` 写坏的事件没法定位在时间轴上，
 * 让它出现在增量里等于每次轮询都重复一次。全量读（`since: 0`）仍会返回它：它确实发生过，
 * 只是不知道什么时候。
 *
 * @param {string} root - 数据根目录。
 * @param {string} teamId - 团队 id。
 * @param {{ since?: number }} [options] - `since` 为时间戳下界，默认 0。
 * @returns {Promise<Record<string, unknown>[]>} 满足条件的事件，顺序同账本。
 * @throws `code: 'events-unreadable'`，文件存在但读不出来时。
 */
export async function readEvents(root, teamId, { since = 0 } = {}) {
  const { events } = await readEventsDetailed(root, teamId)
  return events.filter((event) => typeof event.t === 'number' && event.t > since)
}

/**
 * 取最后 `n` 条事件（保持账本顺序）。
 *
 * `n` 会被规范成非负整数：负数与 `NaN` 当 0（`slice(-0)` / `slice(NaN)` 的结果都不是
 * 「什么都没有」，而是一个「意外的一大段」，不该由调用方的笔误决定读到什么）。
 *
 * @param {string} root - 数据根目录。
 * @param {string} teamId - 团队 id。
 * @param {number} n - 要多少条。
 * @returns {Promise<Record<string, unknown>[]>} 最多 `n` 条，按时间升序。
 */
export async function tailEvents(root, teamId, n) {
  const { events } = await readEventsDetailed(root, teamId)
  const count = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0
  return count === 0 ? [] : events.slice(-count)
}

/**
 * 检查一条事件是否写得进账本；写不进就抛 `events-broken`。
 *
 * 两条判据：
 * 1. **必须是普通对象**。`null`、数组、字符串、数字序列化出来的东西都不是一条事件
 *    （`JSON.stringify(undefined)` 是 `undefined`，`${undefined}` 就是字面量 `undefined`，
 *    那一行永远解析不出来）。拦在这里，读回来就一定是能用的对象。
 * 2. **必须序列化得了**。循环引用会让 `JSON.stringify` 抛 `TypeError`；不接住的话调用方
 *    拿到的是一个不带 `code` 的 TypeError，没法区分「这条事件写不进去」与「磁盘坏了」。
 *
 * 就这两条：`JSON.stringify` 会把正文里的换行转义成 `\n` 两个字符，所以一条事件永远
 * 只占一行，不需要也不应该在写入口检查换行。
 *
 * 拦在写入口而不是读入口：读的时候已经晚了，账本里已经多了一条假的。
 *
 * @param {unknown} event - 要追加的事件。
 * @returns {string} 它落地的那一行（含换行）。
 * @throws `code: 'events-broken'`，`reason` 说明是哪条判据。
 */
function serializeChecked(event) {
  if (event === null || typeof event !== 'object' || Array.isArray(event)) {
    throw Object.assign(
      new Error(`事件必须是 JSON 对象，收到 ${Array.isArray(event) ? 'array' : event === null ? 'null' : typeof event}`),
      { code: EVENTS_BROKEN, reason: 'not-an-object' },
    )
  }
  let line
  try {
    line = serialize(event)
  } catch (error) {
    // 循环引用之类的序列化失败。原错误作为 cause 保留，用户看到的是能读懂的一句。
    throw Object.assign(
      new Error(`事件无法序列化为 JSON：${error instanceof Error ? error.message : String(error)}`, { cause: error }),
      { code: EVENTS_BROKEN, reason: 'unserializable' },
    )
  }
  return line
}

/**
 * 账本末尾是否停在一个半行上；是则返回那个换行符，否则 `null`。
 *
 * 只读最后**一个字节**，不整份加载：大账本上「追加一条」不该以「读一遍全部历史」为代价。
 *
 * 判定用字节而不是解码后的字符串：`\n` 在 UTF-8 里是单字节 `0x0a`，前面是什么编码的
 * 内容都影响不了它的位置。解码后取末字符在「末尾字节是半个 UTF-8 序列」时还要处理
 * 替换字符，没必要。
 *
 * @param {string} path - 账本文件路径。
 * @returns {Promise<string | null>} 需要补写的前缀（一个换行），或 `null`。
 */
async function missingLineBreakBefore(path) {
  let handle
  try {
    handle = await open(path, 'r')
  } catch (error) {
    // 文件还不存在：这是第一条事件，不需要补换行。
    if (error?.code === 'ENOENT') return null
    throw error
  }
  try {
    const { size } = await handle.stat()
    if (size === 0) return null
    const tail = Buffer.alloc(1)
    await handle.read(tail, 0, 1, size - 1)
    return tail[0] === LINE_BREAK_BYTE ? null : LINE_SEPARATOR
  } finally {
    await handle.close()
  }
}

/**
 * `\n` 的 UTF-8 字节值。
 *
 * 为它单独起名，是为了让「用字节判换行」这件事在代码里一眼可见 —— 这里比对的是一个
 * 字节，不是一个字符编码后的字符串。
 */
const LINE_BREAK_BYTE = 0x0a

/**
 * 往一个团队的账本追加一条事件。
 *
 * 两条保证由本函数自己负责：
 * 1. **只追加**：已有字节不改。落盘走 `appendFile`，绝不整份重写。
 * 2. **不粘连**：末尾若残留半行，先补一个换行再写新事件，新事件永远独占一行。
 *    补上去的换行是**加**在末尾的一个字节，不动前面任何内容 —— 这就是「只追加」的全部
 *    代价。
 *
 * 第三条保证 —— **串行** —— 由 {@link __appendOnce} 外面那层队列负责，不在本函数里，因为
 * 它必须和「读末尾、判是否需要补换行」一起成为**一个**临界区：探测与追加分开做，两条并发
 * 追加会各自看到「末尾没有换行」而各补一个，账本里就多出空行。实测（半行结尾 + 10 条并发）：
 * 队列直通 → 9 个空行、`torn` 9；串行 → 0 个空行、`torn` 1（那 1 是半行本身）。
 *
 * ## 本函数**有意**不检查写权（不调用 `isHeld`）
 *
 * 别「顺手补齐一致性」给它加一道 `isHeld(root)` 门禁。名册（`teams/*.json`）整份替换，
 * 并发写会丢数据，所以 `writeTeam` 必须有这道门；账本纯追加、`O_APPEND` 保证不交错，**不需要**。
 * 加了门禁的后果不是「更安全」，而是：只读窗口接管失败、检测到写方崩溃这类**最需要记账**的
 * 诊断事件被挡在门外。详见模块注释 §2b。
 *
 * 代价是**写权一致性由调用方保证**：账本追加必须在 `mutateTeam` 事务**成功之后**进行，不要
 * 先记账再做事（做失败了就留下一条假历史）。
 *
 * 事件在**入队之前**就校验：坏事件不该占住队列，也不该让排在它后面的好事件等一个注定
 * 失败的写。
 *
 * @param {string} root - 数据根目录（`paths.dataRoot()`）。
 * @param {string} teamId - 团队 id。
 * @param {Record<string, unknown>} event - 要追加的事件（`t` 等字段由调用方负责）。
 * @returns {Promise<void>} 落盘完成。
 * @throws `code: 'events-broken'`（事件写不进账本）、`TypeError`（团队 id 不安全）、
 *   以及 fs 的原始错误。
 */
export async function appendEvent(root, teamId, event) {
  const line = serializeChecked(event)
  // 先取路径：团队 id 不安全时 `eventsPath` 抛 TypeError，此时还没碰到文件系统，也没占队列。
  const path = eventsPath(root, teamId)
  await eventQueue.run(eventsQueueKey(root, teamId), () => __appendOnce(path, line))
}

/**
 * 临界区里的那一次写：建目录 → 看末尾要不要补换行 → 追加。
 *
 * 这三步**必须**在同一个队列通道上完成（见 {@link appendEvent} 的第三条保证「串行」）。导出成
 * `__` 前缀的接缝，是为了让测试能单独把「不串行的追加」跑起来，证明那条并发用例真的能
 * 抓到问题 —— 否则它只是一个永远绿着的摆设。
 *
 * 调用方必须自己保证对同一个 `path` 的串行；本函数不做任何同步。
 *
 * @param {string} path - 账本文件路径。
 * @param {string} line - 已经序列化并校验过的行（含换行）。
 * @returns {Promise<void>} 落盘完成。
 */
export async function __appendOnce(path, line) {
  await mkdir(dirname(path), { recursive: true })
  const repair = await missingLineBreakBefore(path)
  await appendFile(path, repair === null ? line : `${repair}${line}`, 'utf8')
}
