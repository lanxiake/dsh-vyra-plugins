/**
 * 协调账本 `work.sqlite`（规格 §3.3 / §6.3 / §7.5）。
 *
 * 账本记的是**谁欠谁什么**：
 *
 * | 表 | 一行是什么 |
 * |---|---|
 * | `work` | 一次派活（`queued → running → waiting → done/failed/stopped`） |
 * | `call` | 「谁在等谁」——A 派给 B 就有一条 A→B 的 call，B 结算时它变 closed |
 * | `wait` | 「在等什么」——blocking 的 call / 审批 / 后台 job |
 * | `inbox` | 待投递的消息，带 60 秒投递租约 |
 *
 * ## 为什么它是「同一个任务绝不派两次」的第二道锁
 *
 * 第一道锁是进程内的按成员串行队列（`lib/keyed-queue.js`）：同一个 Agent 的派单事务
 * 不会并发。但队列只管得住一个进程内的调用顺序，管不住「两个调用方同时觉得某条 work
 * 该派了」。第二道锁就是 {@link Db.claimReady}：**选路和改状态在同一个
 * `BEGIN IMMEDIATE` 事务里**，写锁在读到候选的那一刻就拿到了，于是两个并发调用方必然
 * 一前一后地跑完「读—判—写」，后到的那个读到的已经是 `running`，选不出东西。
 *
 * 拆成「先查有哪些 queued，再改其中一条」就会重新打开这条缝 —— 而它的症状是同一个活
 * 被派给两个人各跑一遍，没有报错。
 *
 * ⚠️ 「并发」在这里指的是**跨连接**：`DatabaseSync` 是同步 API，同一连接上的多次调用
 * 是严格顺序的，事务防的是另一个连接（另一个进程）同时进来，互斥由 SQLite 的写锁给出。
 *
 * ## 信箱租约（规格 §7.5）
 *
 * ```
 * pendingInbox  ← delivered_at IS NULL AND (claimed_at IS NULL OR claimed_at + 60s < now)
 * claimInbox    → claimed_at = now()
 * markDelivered → delivered_at = now()       投递成功才写
 * release       → claimed_at = NULL          投递失败，下一轮可重投
 * ```
 *
 * 只有 `claimed_at` 而没有 `delivered_at` 的行，在租约过期后重新可见 —— 这是「投递中
 * 进程崩溃不会永久丢信」的唯一保障。所以**不能**在 claim 的时候顺手写
 * `delivered_at`，那等于把这条保障关掉。
 *
 * ## `now` 为什么是注入的
 *
 * 租约是 60 秒，真等一遍会让测试慢一个量级，而且那 60 秒里什么也没验证。`now` 默认
 * `Date.now`，测试注入假时钟把时间往前挪 —— 被测的仍然是产品代码里的比较，不是测试
 * 里重抄一份。
 *
 * ## 同步 API
 *
 * `node:sqlite` 的 `DatabaseSync` 是同步的。对外方法仍然返回 Promise（调用方统一
 * `await`），但函数体是同步执行完的：中间不会让出事件循环，所以即使没有队列，单次调用
 * 内部的「读—判—写」也不可能被别的调用插进来。
 *
 * @module dsh-vyra-agent-team/state/db
 */
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { MAILBOX_LEASE_MS, TERMINAL_WORK_STATUS, WORK_STATUS } from '../constants.js'
import { newWorkId } from '../ids.js'
import { workDbPath } from './paths.js'

/**
 * 四张表的建表语句。**字段名逐字照抄规格 §3.3**，改一个名字就是改规格。
 *
 * `IF NOT EXISTS` 让重复打开同一个库是幂等的；额外加的索引都不改变语义，只是让
 * 调度器每个 status 边都要跑的那两条查询不用全表扫。
 * @type {string}
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS work (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL,
  parent_work_id TEXT,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  from_agent TEXT NOT NULL,
  to_agent TEXT NOT NULL,
  priority INTEGER NOT NULL,
  delivery_key TEXT,
  active_turn INTEGER,
  summary TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS call (
  work_id TEXT PRIMARY KEY,
  parent_work_id TEXT,
  caller_agent TEXT NOT NULL,
  callee_agent TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  closed_at INTEGER
);

CREATE TABLE IF NOT EXISTS wait (
  work_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  ref TEXT,
  required INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
-- wait 表 P0 只建表、不写：这张表属于 P1 的「父结束轮次但还在等东西」
-- （规格 §6.3 的 running → waiting）。P0 做单层，没有任何代码路径插它，
-- 测试「wait 表 P0 只建表不写：任何操作之后都恒空」钉着这一条。
-- 提前建表是为了让 §3.3 的 schema 一次成型，不需要 P1 再做迁移。

CREATE TABLE IF NOT EXISTS inbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  claimed_at INTEGER,
  delivered_at INTEGER,
  acked_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS work_team_status ON work (team_id, status, priority, created_at);
CREATE INDEX IF NOT EXISTS work_to_agent_status ON work (team_id, to_agent, status);
CREATE INDEX IF NOT EXISTS inbox_pending ON inbox (work_id, delivered_at, claimed_at);
`

/** `call.status` 的取值。 */
const CALL_STATUS = Object.freeze(['open', 'closed', 'stopped'])

/** `inbox.kind` 的取值。 */
const INBOX_KIND = Object.freeze(['request', 'reply', 'note', 'control'])

/** `work.kind` 的取值（规格 §3.3 的注释）。 */
const WORK_KIND = Object.freeze(['delegation', 'group_post', 'foreground'])

/** 终态集合：进来之后不再接受任何转移。 */
const TERMINAL = TERMINAL_WORK_STATUS

/**
 * 「谁是用户」。`user` 不是 agent id，所以 `from === 'user'` 的派活不给用户建 call
 * —— 用户不通过账本等结果。
 */
const USER = 'user'

/**
 * 把毫秒时间戳变成绑定时用的 **BIGINT**。
 *
 * ## 为什么用 BigInt
 *
 * 实测（Node 24.19）：`SELECT typeof(?)` 对 JS number `1800000060000` 返回 `'real'`，
 * 对 `BigInt(1800000060000)` 返回 `'integer'`。而 `claimed_at` 这类列声明的是
 * `INTEGER`，绑成 `real` 就让比较走进了跨类型路径。
 *
 * **这并不修一个已经存在的精度 bug**：13 位毫秒 ≈ 1.7e12，远小于 2^53 ≈ 9e15，
 * double 表示是精确的；实测在租约边界上用 number 和 BigInt 绑定的查询结果一致。
 * 用 BigInt 的理由是三条，都不是「已存在的 bug」：
 *
 * 1. 写入类型与 `INTEGER` 列声明一致，不靠 SQLite 的隐式转换；
 * 2. 比较全程走整数路径，不依赖跨类型转换的规则；
 * 3. 消除「时间戳将来逼近 2^53（比如换成微秒/纳秒）才出问题」这一类隐患。
 *
 * 一个具体的反例，说明为什么值得讲究：本模块第一版曾误判租约「永不到期」，
 * 排查时一度归因于这里的浮点精度 —— **那个归因是错的**（真正的原因在测试里把
 * 时钟一次推进了整整 60 000ms，使边界两侧的值相等）。把理由写准，比留一条
 * 似是而非的因果链更安全：后者会让后来的人去修一个不存在的问题。
 * @param {number} ms - 毫秒时间戳。
 * @returns {bigint}
 */
function epoch(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) {
    throw fail('invalid_argument', `时钟必须返回有限数，收到 ${JSON.stringify(ms)}`)
  }
  return BigInt(Math.trunc(ms))
}

/**
 * 抛一个带 `code` 的错误，调用方靠 code 分支而不是匹配文案。
 * @param {string} code - 稳定的错误码。
 * @param {string} message - 给人看的说明。
 * @returns {Error}
 */
function fail(code, message) {
  return Object.assign(new Error(message), { code })
}

/**
 * 断言一个值属于闭集合。
 * @param {unknown} value - 待检查的值。
 * @param {ReadonlyArray<string>} allowed - 允许的取值。
 * @param {string} what - 出错信息里的名字。
 * @returns {string} 原值。
 */
function oneOf(value, allowed, what) {
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw fail('invalid_argument', `${what} 必须是 ${allowed.join(' / ')} 之一，收到 ${JSON.stringify(value)}`)
  }
  return value
}

/**
 * 把 agent id / 角色名归一成一段 JSON 载荷里的稳定字符串。
 * @param {unknown} value - 来自调用方的 id。
 * @param {string} what - 出错信息里的名字。
 * @returns {string}
 */
function requireAgent(value, what) {
  if (typeof value !== 'string' || value === '') {
    throw fail('invalid_argument', `${what} 必须是非空字符串，收到 ${JSON.stringify(value)}`)
  }
  return value
}

/**
 * 把一行 `work` 映射成对外的形状（camelCase，与规格 §3.3 的列一一对应）。
 * @param {Record<string, unknown>} row - `SELECT` 出来的一行。
 * @returns {object}
 */
function mapWork(row) {
  return {
    id: row.id,
    teamId: row.team_id,
    parentWorkId: row.parent_work_id ?? null,
    kind: row.kind,
    status: row.status,
    from: row.from_agent,
    to: row.to_agent,
    priority: row.priority,
    deliveryKey: row.delivery_key ?? null,
    activeTurn: row.active_turn ?? null,
    summary: row.summary ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/**
 * 把一行 `call` 映射成对外的形状。
 * @param {Record<string, unknown>} row - `SELECT` 出来的一行。
 * @returns {object}
 */
function mapCall(row) {
  return {
    workId: row.work_id,
    parentWorkId: row.parent_work_id ?? null,
    callerAgent: row.caller_agent,
    calleeAgent: row.callee_agent,
    status: row.status,
    createdAt: row.created_at,
    closedAt: row.closed_at ?? null,
  }
}

/**
 * 把一行 `inbox` 映射成对外的形状。`payload` 解成对象（写进去时是 JSON）。
 * @param {Record<string, unknown>} row - `SELECT` 出来的一行。
 * @returns {object}
 */
function mapInbox(row) {
  return {
    id: row.id,
    workId: row.work_id,
    kind: row.kind,
    payload: JSON.parse(row.payload),
    claimedAt: row.claimed_at ?? null,
    deliveredAt: row.delivered_at ?? null,
    ackedAt: row.acked_at ?? null,
    createdAt: row.created_at,
  }
}

/**
 * 打开（必要时创建）根目录下的 `work.sqlite`。
 *
 * @param {string} root - `paths.dataRoot()` 的返回值。
 * @param {object} [options] - 可选项。
 * @param {() => number} [options.now] - 时钟，默认 `Date.now`；测试注入假时钟来验租约。
 * @param {string} [options.file] - 库文件路径，默认 `workDbPath(root)`；`':memory:'` 给单元测试用。
 * @returns {Promise<object>} 见下方注释里列出的方法。
 */
export async function openDb(root, { now: clock = Date.now, file } = {}) {
  if (typeof clock !== 'function') throw fail('invalid_argument', 'now 必须是返回毫秒数的函数')

  /**
   * 当前时刻，**已经是绑定时用的 BIGINT**（见 {@link epoch}）。
   *
   * 所有写时间戳的语句都经过它，于是「用 number 绑成 real」这个问题只需要在一处
   * 掐掉。读取方向不需要转换：`node:sqlite` 把 SQLite 的 `INTEGER` 读回来仍是 JS
   * number，对外的 `createdAt` 等字段因此保持 number 类型不变。
   * @returns {bigint}
   */
  const now = () => epoch(clock())

  const path = file ?? workDbPath(root)
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })

  const db = new DatabaseSync(path)
  // WAL 让读写不互相阻塞；busy_timeout 是在单写者锁（§13）之外的最后一道保险 ——
  // 万一真的有两个进程撞上，宁可等 5 秒也不要立刻 SQLITE_BUSY。它在个别构建上可能
  // 不被支持，所以失败只降级不抛：主流程（单进程 + 锁）不依赖它。
  db.exec('PRAGMA journal_mode = WAL')
  try {
    db.exec('PRAGMA busy_timeout = 5000')
  } catch {
    // 忽略：见上。
  }
  db.exec(SCHEMA)

  /**
   * 开一个 `BEGIN IMMEDIATE`，并拒绝嵌套。
   * @returns {void}
   * @throws 已经在事务里时抛 `transaction_nested`。
   */
  function transactionBegin() {
    if (db.isTransaction) {
      throw fail('transaction_nested', '已经在事务里，不能再开一个事务：把这段逻辑并入外层事务，或等外层提交后再调用')
    }
    db.exec('BEGIN IMMEDIATE')
  }

  /**
   * 在**一个** `BEGIN IMMEDIATE` 事务里跑 fn，任何抛错都整体回滚。
   *
   * `IMMEDIATE` 而不是默认的 `DEFERRED`：写锁在 BEGIN 那一刻就拿到，于是事务里的第一
   * 条读就已经在保护之下。`DEFERRED` 会读一把共享锁、写的时候再升级，升级可能失败
   * （`SQLITE_BUSY`）或者让两个事务都读到同一份旧状态。
   *
   * ## 嵌套：明确拒绝，而不是悄悄复用外层
   *
   * `node:sqlite` 不支持嵌套事务（再发一次 `BEGIN` 抛 "cannot start a transaction
   * within a transaction"）。两种处理都不对：
   *
   * - **悄悄复用外层事务**：调用方以为自己的写已经提交了，其实还在外层事务里悬着，
   *   外层一回滚就跟着没了 —— 静默的语义改变。
   * - **把 SQLite 的原始报错漏出去**：调用方看到的是别处的错误，不知道是自己写错了
   *   嵌套。
   *
   * 所以这里显式抛 `code: 'transaction_nested'`。**这也顺带堵上一个更坏的坑**：
   * 若把 `BEGIN` 放在 `try` 外面而 `BEGIN` 自己失败，`catch` 里的 `ROLLBACK` 不会
   * 执行，`isTransaction` 的残留状态会让后续每次调用都走进「已在事务里」的分支。
   * 因此 `BEGIN` 与事务体**在同一个 try 里**，且 `ROLLBACK` 只在确实开出了事务时执行。
   * @template T
   * @param {() => T} fn - 事务体。
   * @returns {T}
   */
  function transaction(fn) {
    transactionBegin()
    let committed = false
    try {
      const result = fn()
      db.exec('COMMIT')
      committed = true
      return result
    } catch (error) {
      // 只有真的还开着事务才回滚；COMMIT 本身失败时 SQLite 可能已经自己回滚了。
      if (!committed && db.isTransaction) {
        try {
          db.exec('ROLLBACK')
        } catch {
          // 回滚也失败时保留原始错误，它比「回滚失败」更说明问题。
        }
      }
      throw error
    }
  }

  const stmt = {
    insertWork: db.prepare(`
      INSERT INTO work (id, team_id, parent_work_id, kind, status, from_agent, to_agent, priority, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    insertCall: db.prepare(`
      INSERT INTO call (work_id, parent_work_id, caller_agent, callee_agent, status, created_at, closed_at)
      VALUES (?, ?, ?, ?, ?, ?, NULL)
    `),
    insertInbox: db.prepare(`
      INSERT INTO inbox (work_id, kind, payload, claimed_at, delivered_at, acked_at, created_at)
      VALUES (?, ?, ?, NULL, NULL, NULL, ?)
    `),
    getWork: db.prepare('SELECT * FROM work WHERE id = ?'),
    getCall: db.prepare('SELECT * FROM call WHERE work_id = ?'),
    listOpen: db.prepare(`
      SELECT * FROM work WHERE team_id = ? AND status NOT IN ('done', 'failed', 'stopped')
      ORDER BY priority ASC, created_at ASC, id ASC
    `),
    // 候选：本团队 queued、**且有未投递的信可投**、目标 agent 没被排除。
    //
    // `EXISTS (… delivered_at IS NULL)` 是必需的，不是优化：领到一条没有信可投的
    // work 会让投递层无话可说 → 成员永不唤醒 → 而同一 agent 的其它 work 又被
    // 「同 agent 已有 running」挡住 → 整条链**卡死**，且没有任何报错。
    //
    // 这里判「有没有信」用的是 `delivered_at IS NULL`，**不看租约**：租约只决定
    // 「现在能不能重投」，一封被别的进程短暂领走、稍后会释放的信仍然是「有信」。
    // 如果这里也叠加租约条件，那么投递层刚 claim 完的一瞬间这条 work 就会被误判成
    // 「没信」而被跳过 —— 那才是真正会丢派单的写法。
    listCandidates: db.prepare(`
      SELECT w.* FROM work w
      WHERE w.team_id = ? AND w.status = 'queued'
        AND EXISTS (SELECT 1 FROM inbox i WHERE i.work_id = w.id AND i.delivered_at IS NULL)
      ORDER BY w.priority ASC, w.created_at ASC, w.id ASC
    `),
    agentRunning: db.prepare(`
      SELECT COUNT(*) AS n FROM work WHERE team_id = ? AND to_agent = ? AND status = 'running'
    `),
    // 条件更新：只有仍是 queued 才算领到。事务里已经保证互斥，这一句让「领」本身
    // 也不会把正在被别人改的状态覆盖掉。
    markRunning: db.prepare(`
      UPDATE work SET status = 'running', updated_at = ? WHERE id = ? AND status = 'queued'
    `),
    setStatus: db.prepare('UPDATE work SET status = ?, summary = COALESCE(?, summary), updated_at = ? WHERE id = ?'),
    // 让出只改 status，**不**碰 updated_at：updated_at 的含义是「账本上这条记录最后
    // 一次实质变化」。让出再领回（waiting → queued → running）是调度器每轮都做的事，
    // 若它也算一次变化，任何「多久没动」的判据（停滞检测、UI 的陈旧标记）都永远不成立。
    setStatusOnly: db.prepare('UPDATE work SET status = ? WHERE id = ?'),
    setDeliveryKey: db.prepare('UPDATE work SET delivery_key = ?, updated_at = ? WHERE id = ?'),
    closeCall: db.prepare("UPDATE call SET status = ?, closed_at = ? WHERE work_id = ? AND status = 'open'"),
    claimInbox: db.prepare('UPDATE inbox SET claimed_at = ? WHERE id = ?'),
    releaseInbox: db.prepare('UPDATE inbox SET claimed_at = NULL WHERE id = ?'),
    deliverInbox: db.prepare('UPDATE inbox SET delivered_at = ? WHERE id = ?'),
    ackInbox: db.prepare('UPDATE inbox SET acked_at = ? WHERE id = ?'),
    // 入模确认的反查：`user/message` 只带 `source.idempotencyKey`（= `<调用方 key>#<inboxId>`），
    // 要由它找回**这一行 inbox**。先按 `work.delivery_key` 定位 work（那是逐字相等的那一列），
    // 再用后缀认行 —— 不走「按 id 猜」是因为后缀 id 在不同 work 之间会重复。
    workByDeliveryKey: db.prepare('SELECT * FROM work WHERE delivery_key = ?'),
    inboxRow: db.prepare('SELECT * FROM inbox WHERE id = ?'),
    pendingInbox: db.prepare(`
      SELECT * FROM inbox
      WHERE work_id = ? AND delivered_at IS NULL AND (claimed_at IS NULL OR claimed_at + ? < ?)
      ORDER BY id ASC
    `),
    inboxRows: db.prepare('SELECT * FROM inbox WHERE work_id = ? ORDER BY id ASC'),
    /**
     * 「投递成立、但**从没入模**」的信：`delivered_at` 在、`acked_at` 空。
     *
     * 这是重启对账要用的那一列。`delivered_at` 只证明宿主接受了（进了 next-turn），
     * 而进程可能死在这之后、`user/message` 落盘之前 —— 那条消息永远不会进模型上下文，
     * 而账上看起来"已送达"。第三条判据 `acked_at` 就是为这一段存在的。
     */
    unackedInbox: db.prepare(`
      SELECT i.id AS inbox_id, i.work_id, i.delivered_at, i.acked_at, i.payload,
             w.team_id, w.to_agent, w.status AS work_status, w.kind AS work_kind
      FROM inbox i JOIN work w ON w.id = i.work_id
      WHERE w.team_id = ?
        AND w.status IN ('queued', 'running', 'waiting')
        AND i.delivered_at IS NOT NULL
        AND i.acked_at IS NULL
        AND i.kind = 'request'
      ORDER BY i.delivered_at ASC
    `),
  }

  /** @returns {string[]} 库里的表名（不含 `sqlite_*` 内部表）。 */
  function tableNames() {
    return db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all()
      .map((row) => row.name)
  }

  /**
   * 直接数一张表的行数。只给测试做「半条记录一条都不留」这类断言用。
   * @param {'work' | 'call' | 'wait' | 'inbox'} table - 表名。
   * @returns {number}
   */
  function countRows(table) {
    if (!['work', 'call', 'wait', 'inbox'].includes(table)) throw fail('invalid_argument', `未知的表：${table}`)
    return db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n
  }

  /**
   * 建一次派活：work + call + 首条 inbox(`request`)，**在同一个事务里**。
   *
   * 三件事必须一起成功或一起失败：只有 work 没有 inbox，这条活永远投不出去；只有
   * inbox 没有 work，投递之后没有东西可以结算 —— 无论哪种，恢复路径都会把它再派一遍。
   *
   * `from === to`（或 `from === 'user'`）时不建 call：call 的含义是「谁在等谁」，而
   * 用户不通过账本等结果，自己的 foreground work 也不等自己。
   *
   * @param {object} input - 见下。
   * @returns {Promise<string>} 新 work 的 id。
   */
  async function createWork({
    teamId,
    parentWorkId = null,
    kind = 'delegation',
    from,
    to,
    priority = 0,
    payload = {},
    // —— 接缝：只给测试制造「事务中途失败」。生产路径永远不传，传了也只是抛错。
    __failAfterWork = false,
    __failInCall = false,
  }) {
    requireAgent(teamId, 'teamId')
    requireAgent(from, 'from')
    requireAgent(to, 'to')
    oneOf(kind, WORK_KIND, 'kind')
    if (!Number.isInteger(priority)) throw fail('invalid_argument', `priority 必须是整数，收到 ${JSON.stringify(priority)}`)
    // 先序列化再进事务：不可序列化的 payload 连 BEGIN 都不该开始。
    const body = JSON.stringify(payload ?? {})

    const id = newWorkId()
    const at = now()
    transaction(() => {
      stmt.insertWork.run(id, teamId, parentWorkId, kind, 'queued', from, to, priority, at, at)
      if (__failAfterWork === true) throw fail('injected', '中途失败：work 已插入，call/inbox 尚未插入')
      if (from !== to && from !== USER) {
        if (__failInCall === true) throw fail('injected', '中途失败：call 插入时失败')
        stmt.insertCall.run(id, parentWorkId, from, to, 'open', at)
      }
      stmt.insertInbox.run(id, 'request', body, at)
    })
    return id
  }

  /**
   * 往一条已有的 work 追加一条信（`reply` / `note` / `control`；`request` 由
   * `createWork` 负责首条）。
   *
   * 这是「一条已经投递完的 work 又被追加了内容」的入口：追加之后这条 work 重新变得
   * 「有信可投」，于是可以再次进入 `claimReady`。`claimReady` 的候选判定因此必须看
   * 「有没有未投递的信」而不是「建 work 时插过信没有」—— 后者在建 work 那一瞬间总是
   * 成立，等于没判。
   * @param {string} workId - work id。
   * @param {string} kind - `request` / `reply` / `note` / `control`。
   * @param {object} [payload] - 消息正文（任意可 JSON 化的值）。
   * @returns {Promise<number>} 新 inbox 行的 id。
   */
  async function appendInbox(workId, kind, payload = {}) {
    requireAgent(workId, 'workId')
    oneOf(kind, INBOX_KIND, 'kind')
    const body = JSON.stringify(payload ?? {})
    return transaction(() => {
      if (stmt.getWork.get(workId) === undefined) throw fail('not_found', `找不到 work ${workId}`)
      const { lastInsertRowid } = stmt.insertInbox.run(workId, kind, body, now())
      return Number(lastInsertRowid)
    })
  }

  /**
   * 领一条可派活的 work，返回它并把它改成 `running`；没有可领的返回 `null`。
   *
   * 选路规则（brief Step 3 + 评审 Critical 的补充）：
   * 1. 本团队、`status = 'queued'`；
   * 2. **有未投递的信可投** —— 没有信可投的 work 不能领（见 `listCandidates` 的注释：
   *    领了会把成员挂死，而且没有任何报错）；
   * 3. 目标 agent 不在 `excludeAgentIds` 里 —— halt 的团队由调用方传全量名册实现
   *    「一律不派」，db 层不感知 `halted` 这个团队字段；
   * 4. 目标 agent 名下没有另一条 `running` 的 work（一个成员一次只跑一轮）；
   * 5. 按 `priority ASC, created_at ASC, id ASC` 取最早一条。
   *
   * **整个「读—判—写」在一个 `BEGIN IMMEDIATE` 事务里**：并发调用必然串行，后到的
   * 那个看到的已经是 `running`。这条就是「同一个 work 绝不被派两次」的保障。
   *
   * ⚠️ 注意「并发」的边界：`DatabaseSync` 是同步 API，函数体在调用那一刻就执行完，
   * Promise 只是包装。所以同一连接上的多次调用是**严格顺序**的，这里的事务防的是
   * **另一个连接**（另一个进程 / 另一个 DatabaseSync）同时进来；跨连接的互斥由
   * SQLite 的写锁给出（`BEGIN IMMEDIATE` 撞上就是 `database is locked`）。
   *
   * @param {object} input - `{ teamId, excludeAgentIds, limitOf }`。
   *   `limitOf(agentId) => number | null`：该目标**同时**能挂几条 `running` work。
   *   不给 / 返回 `null` → **1 条**（与改造前逐字一致）。P2 的并发一期由调度器按
   *   Bot 的 `maxConcurrentTasks` 传进来。
   * @returns {Promise<object|null>}
   */
  async function claimReady({ teamId, excludeAgentIds = [], limitOf = null } = {}) {
    requireAgent(teamId, 'teamId')
    if (!Array.isArray(excludeAgentIds)) throw fail('invalid_argument', 'excludeAgentIds 必须是数组')
    if (limitOf !== null && typeof limitOf !== 'function') {
      throw fail('invalid_argument', 'limitOf 必须是函数或 null')
    }
    const excluded = new Set(excludeAgentIds)

    /**
     * 这个目标现在还能不能再挂一条 `running`。
     *
     * ★ 默认上限是 **1**，不是"不限"（P2 / M1 的关键取舍）。
     *
     * 账本**不知道** Bot 的配置（`maxConcurrentTasks` 在 `bots/<botId>.json` 里，另一套
     * 存储）。让它猜一个上限，等于把两套配置的一致性押在一次隐式约定上。所以：
     * 调用方明确传 `limitOf` 才放开；不传就维持"一个成员一次只跑一轮"的旧契约 ——
     * `test/db.test.mjs` 有一条用例钉的正是这个默认。
     */
    const limitFor = (agentId) => {
      if (typeof limitOf !== 'function') return 1
      let wanted
      try {
        wanted = limitOf(agentId)
      } catch {
        // 上限读不出来：按最保守的 1 处理（宁可少派一条，也不要一次开出一串）。
        return 1
      }
      if (wanted === null || wanted === undefined) return 1
      if (!Number.isInteger(wanted) || wanted < 1) return 1
      return wanted
    }

    return transaction(() => {
      const candidates = stmt.listCandidates.all(teamId)
      for (const row of candidates) {
        if (excluded.has(row.to_agent)) continue
        const running = stmt.agentRunning.get(teamId, row.to_agent).n
        if (running >= limitFor(row.to_agent)) continue
        const at = now()
        const { changes } = stmt.markRunning.run(at, row.id)
        if (changes !== 1) continue // 理论上到不了：事务里没人能改它
        return mapWork(stmt.getWork.get(row.id))
      }
      return null
    })
  }

  /**
   * 记下这次投递用的幂等键（规格 §5.3：`work.delivery_key = key`）。
   * @param {string} workId - work id。
   * @param {string} deliveryKey - 投递键。
   * @returns {Promise<void>}
   */
  async function deliverWork(workId, deliveryKey) {
    requireAgent(workId, 'workId')
    requireAgent(deliveryKey, 'deliveryKey')
    transaction(() => {
      const { changes } = stmt.setDeliveryKey.run(deliveryKey, now(), workId)
      if (changes !== 1) throw fail('not_found', `找不到 work ${workId}`)
    })
  }

  /**
   * 按投递时的幂等键找回那条 work（入模确认用）。
   *
   * `work.delivery_key` 与宿主 `user/message` 的 `source.idempotencyKey` **逐字相等**，
   * 所以这条路不靠猜：键对不上就是没有，回 `null`。
   *
   * @param {string} deliveryKey - `<调用方 key>#<inboxId>`。
   * @returns {Promise<object | null>}
   */
  async function workByDeliveryKey(deliveryKey) {
    if (typeof deliveryKey !== 'string' || deliveryKey === '') return null
    const row = stmt.workByDeliveryKey.get(deliveryKey)
    return row === undefined ? null : mapWork(row)
  }

  /**
   * 按 id 读一行 inbox（入模确认要把键的后缀 `#<inboxId>` 认成具体那一行）。
   * @param {number | string} id
   * @returns {object | null}
   */
  async function inboxRow(id) {
    const row = stmt.inboxRow.get(Number(id))
    return row === undefined ? null : mapInbox(row)
  }

  /**
   * 潜在重投的候选（重启对账用）：`delivered_at` 在、`acked_at` 空，且 work 还没结算。
   *
   * 只在 team 维度查：跨团队本就不该互相对账。
   *
   * @param {string} teamId
   * @returns {Promise<Array<{ inboxId: number, workId: string, deliveredAt: number, workStatus: string, to: string, kind: string }>>}
   */
  async function unackedInbox(teamId) {
    requireAgent(teamId, 'teamId')
    return stmt.unackedInbox.all(teamId).map((row) => ({
      inboxId: row.inbox_id,
      workId: row.work_id,
      deliveredAt: row.delivered_at,
      ackedAt: row.acked_at ?? null,
      workStatus: row.work_status,
      workKind: row.work_kind,
      to: row.to_agent,
    }))
  }

  /**
   * 结算一条 work 到终态，并把它的 call 关掉。
   *
   * 已经终态的 work **不再改写**（迟到的结果不许复活它），一个事务里改 status +
   * 写 summary + 关 call，避免「work 已 done 但 call 还 open」—— 那样父 work 会
   * 永远在等一个已经结束的子 work。
   *
   * @param {string} workId - work id。
   * @param {{status: string, summary?: string|null}} input - 目标终态。
   * @returns {Promise<void>}
   */
  async function settleWork(workId, { status, summary = null } = {}) {
    requireAgent(workId, 'workId')
    oneOf(status, WORK_STATUS, 'status')
    if (!TERMINAL.has(status)) {
      throw fail('invalid_argument', `settleWork 的 status 必须是终态（${[...TERMINAL].join(' / ')}），收到 ${JSON.stringify(status)}`)
    }
    transaction(() => {
      const existing = stmt.getWork.get(workId)
      if (existing === undefined) throw fail('not_found', `找不到 work ${workId}`)
      if (TERMINAL.has(existing.status)) return
      const at = now()
      stmt.setStatus.run(status, summary === null ? null : String(summary), at, workId)
      stmt.closeCall.run(status === 'stopped' ? 'stopped' : 'closed', at, workId)
    })
  }

  /**
   * 让出这条 work：改成给定状态（`waiting` / `queued` / `stopped` 等），不写 summary。
   * 与 {@link settleWork} 的区别是它**不要求终态**，用于「父结束轮次但还在等东西」。
   * @param {string} workId - work id。
   * @param {string} status - 目标状态。
   * @returns {Promise<void>}
   */
  async function yieldWork(workId, status) {
    requireAgent(workId, 'workId')
    oneOf(status, WORK_STATUS, 'status')
    transaction(() => {
      const existing = stmt.getWork.get(workId)
      if (existing === undefined) throw fail('not_found', `找不到 work ${workId}`)
      if (TERMINAL.has(existing.status)) {
        throw fail('work_terminal', `work ${workId} 已经是终态 ${existing.status}，不能再改成 ${status}`)
      }
      const at = now()
      stmt.setStatusOnly.run(status, workId)
      if (TERMINAL.has(status)) stmt.closeCall.run(status === 'stopped' ? 'stopped' : 'closed', at, workId)
    })
  }

  /**
   * 本团队所有非终态的 work，按「该先派谁」排序。
   * @param {string} teamId - 团队 id。
   * @returns {Promise<object[]>}
   */
  async function listOpenWorks(teamId) {
    requireAgent(teamId, 'teamId')
    return stmt.listOpen.all(teamId).map(mapWork)
  }

  /**
   * 读一条 work；不存在返回 `null`。
   * @param {string} workId - work id。
   * @returns {Promise<object|null>}
   */
  async function getWork(workId) {
    requireAgent(workId, 'workId')
    const row = stmt.getWork.get(workId)
    return row === undefined ? null : mapWork(row)
  }

  /**
   * 读一条 work 的 call；没有（foreground / 自己派给自己）返回 `null`。
   * @param {string} workId - work id。
   * @returns {Promise<object|null>}
   */
  async function getCall(workId) {
    requireAgent(workId, 'workId')
    const row = stmt.getCall.get(workId)
    return row === undefined ? null : mapCall(row)
  }

  /**
   * 这封信该不该现在投：没投递过，且没有**仍然有效**的租约。
   * @param {string} workId - work id。
   * @returns {Promise<object[]>} 按 id 升序、按投递顺序排列。
   */
  async function pendingInbox(workId) {
    requireAgent(workId, 'workId')
    // 严格小于（半开区间 `[claimed_at, claimed_at + 60s)`）：满 60s 的那一毫秒仍在
    // 租约内，过了一毫秒才可重投。这与宿主 `lib/state.js:448` 的 `>=` 有意不同，
    // 理由见规格 §7.5 与 db.test.mjs 里那条用例的注释。
    //
    // ## 时钟回拨为什么不会延长租约
    //
    // 租约判定涉及**两个**时钟读数：写 `claimed_at` 时那个、和现在这个。系统时钟
    // （NTP 回拨、用户改时间）不单调，所以门槛有两种写法：
    //
    // - ❌ `claimed_at < now - 60s`：门槛是一个**外部算出来的数**。若 `now` 曾被回拨
    //   到 `claimed_at` 之前、然后再追回来，重新算出的门槛会比应有的位置更靠前，
    //   于是「租约被延长」—— 最坏情况信被永久扣住。
    // - ✅ `claimed_at + 60s < now`：把租约的到期时刻**钉在这一行自己的 claimed_at
    //   上**。回拨只能让比较结果「更不易过期」（安全方向：最多推迟到时钟追上为止），
    //   而不能让到期时刻本身移动。这是一个**恒等重写**（两边同减 60s），零额外开销，
    //   也不需要额外的列或单调时钟。
    //
    // 两种写法在时钟单调时完全等价 —— 所以它防的不是一个已存在的 bug，而是让
    // 正确性不依赖「系统时钟单调」这个我们控制不了的前提。
    const lease = BigInt(MAILBOX_LEASE_MS)
    return stmt.pendingInbox.all(workId, lease, now()).map(mapInbox)
  }

  /**
   * 给这些行写上投递租约（60 秒）。租约过期仍然没 `delivered_at` 就会重新可见。
   * @param {Array<number | string>} ids - inbox 行 id。
   * @returns {Promise<void>}
   */
  async function claimInbox(ids) {
    if (!Array.isArray(ids)) throw fail('invalid_argument', 'claimInbox 需要 inbox id 数组')
    transaction(() => {
      const at = now()
      for (const id of ids) stmt.claimInbox.run(at, Number(id))
    })
  }

  /**
   * 释放租约，让这些行下一轮立刻可重投（投递失败时用）。
   * @param {Array<number | string>} ids - inbox 行 id。
   * @returns {Promise<void>}
   */
  async function releaseInbox(ids) {
    if (!Array.isArray(ids)) throw fail('invalid_argument', 'releaseInbox 需要 inbox id 数组')
    transaction(() => {
      for (const id of ids) stmt.releaseInbox.run(Number(id))
    })
  }

  /**
   * 投递 API 返回成功之后才调用。写了它就再也不会被重投（规格 §5.3）。
   * @param {number | string} id - inbox 行 id。
   * @returns {Promise<void>}
   */
  async function markInboxDelivered(id) {
    transaction(() => {
      stmt.deliverInbox.run(now(), Number(id))
    })
  }

  /**
   * 入模确认（`session/event` 的 `user/message` 与投递键对上时调用）。
   * @param {number | string} id - inbox 行 id。
   * @returns {Promise<void>}
   */
  async function ackInbox(id) {
    transaction(() => {
      stmt.ackInbox.run(now(), Number(id))
    })
  }

  /**
   * 读一条 work 的全部 inbox 行（含已投递的），只给测试与重启对账用。
   * @param {string} workId - work id。
   * @returns {object[]}
   */
  function inboxRows(workId) {
    return stmt.inboxRows.all(workId).map(mapInbox)
  }

  return {
    createWork,
    appendInbox,
    claimReady,
    deliverWork,
    settleWork,
    yieldWork,
    listOpenWorks,
    getWork,
    getCall,
    pendingInbox,
    claimInbox,
    releaseInbox,
    markInboxDelivered,
    ackInbox,
    workByDeliveryKey,
    inboxRow,
    unackedInbox,
    /** 关闭底层句柄。之后任何调用都会抛 `database is not open`。 */
    close: () => db.close(),
    // —— 接缝：只给测试表达「半条记录一条都不留」这类判据，业务代码用不到。 ——
    __tableNames: tableNames,
    __countRows: countRows,
    __inboxRows: inboxRows,
    /** 当前是否在事务里。测试用它断言「拒绝嵌套之后外层事务还在」。 */
    __isInTransaction: () => db.isTransaction === true,
    /** 手动开一个事务。给测试制造「外层事务已存在」的场景。 */
    __beginForTest: () => transactionBegin(),
    /** 手动提交（只给测试的 `__beginForTest` 配对）。 */
    __commitForTest: () => {
      if (!db.isTransaction) throw fail('invalid_argument', '没有开着的事务可提交')
      db.exec('COMMIT')
    },
    /** 手动回滚（同上）。 */
    __rollbackForTest: () => {
      if (!db.isTransaction) throw fail('invalid_argument', '没有开着的事务可回滚')
      db.exec('ROLLBACK')
    },
    /**
     * 调 busy_timeout。跨连接互斥的用例里必须把它调成 0：默认 5 秒会让
     * 「第二个连接撞上写锁」这条断言白等 5 秒。
     */
    __setBusyTimeoutForTest: (ms) => {
      db.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.trunc(Number(ms) || 0))}`)
    },
  }
}

/** `call.status` 的取值，导出给上层断言用。 */
export { CALL_STATUS, INBOX_KIND, WORK_KIND }

/**
 * 账本文件的位置。这里再导出一次，是为了让「账本在哪」只有 `paths.js` 一个答案，而
 * 摸这个账本的模块不必同时 import 两个文件。
 */
export { workDbPath }
