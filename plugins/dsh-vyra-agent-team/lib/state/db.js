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
 * ## 信箱租约（规格 §7.5）
 *
 * ```
 * pendingInbox  ← delivered_at IS NULL AND (claimed_at IS NULL OR claimed_at < now-60s)
 * claimInbox    → claimed_at = now()
 * markDelivered → delivered_at = now()       投递成功才写
 * release       → claimed_at = NULL          投递失败，下一轮可重投
 * ```
 *
 * 只有 `claimed_at` 而没有 `delivered_at` 的行，在租约到期后重新可见 —— 这是「投递中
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
 * ## 为什么必须用 BigInt：`node:sqlite` 会把 JS number 绑成 `real`
 *
 * 实测（Node 24.19）：`SELECT typeof(?)` 对 `1800000060000` 返回 `'real'`。而
 * `claimed_at` 这类列是 `INTEGER`，于是 `claimed_at < ?` 成了 `integer < real` 的
 * 跨类型比较，SQLite 会把两边都转成浮点。13 位毫秒时间戳虽然小于 2^53，但**浮点转
 * 回整数后与边界值可能落在同一侧**，租约的 `严格小于` 就在边界那一毫秒上判错 ——
 * 表现是「租约明明到期了，信却一直不可见」，也就是本模块要防的那种丢信。
 *
 * 用 BigInt 绑定则 `typeof` 为 `'integer'`，比较全程是整数比较，边界精确。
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
   * 在**一个** `BEGIN IMMEDIATE` 事务里跑 fn，任何抛错都整体回滚。
   *
   * `IMMEDIATE` 而不是默认的 `DEFERRED`：写锁在 BEGIN 那一刻就拿到，于是事务里的第一
   * 条读就已经在保护之下。`DEFERRED` 会读一把共享锁、写的时候再升级，升级可能失败
   * （`SQLITE_BUSY`）或者让两个事务都读到同一份旧状态。
   *
   * 已经在事务里（`db.isTransaction`）时直接跑 fn：`node:sqlite` 不支持嵌套 BEGIN
   * （再发一次 `BEGIN` 会抛 "cannot start a transaction within a transaction"），
   * 而嵌套调用的外层事务已经提供了同样的原子性。
   * @template T
   * @param {() => T} fn - 事务体。
   * @returns {T}
   */
  function transaction(fn) {
    if (db.isTransaction) return fn()
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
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
    // 候选：本团队 queued 且目标 agent 没被排除。
    listCandidates: db.prepare(`
      SELECT * FROM work WHERE team_id = ? AND status = 'queued'
      ORDER BY priority ASC, created_at ASC, id ASC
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
    pendingInbox: db.prepare(`
      SELECT * FROM inbox
      WHERE work_id = ? AND delivered_at IS NULL AND (claimed_at IS NULL OR claimed_at < ?)
      ORDER BY id ASC
    `),
    inboxRows: db.prepare('SELECT * FROM inbox WHERE work_id = ? ORDER BY id ASC'),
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
   * 领一条可派活的 work，返回它并把它改成 `running`；没有可领的返回 `null`。
   *
   * 选路规则（brief Step 3）：
   * 1. 本团队、`status = 'queued'`；
   * 2. 目标 agent 不在 `excludeAgentIds` 里 —— halt 的团队由调用方传全量名册实现
   *    「一律不派」，db 层不感知 `halted` 这个团队字段；
   * 3. 目标 agent 名下没有另一条 `running` 的 work（一个成员一次只跑一轮）；
   * 4. 按 `priority ASC, created_at ASC, id ASC` 取最早一条。
   *
   * **整个「读—判—写」在一个 `BEGIN IMMEDIATE` 事务里**：并发调用必然串行，后到的
   * 那个看到的已经是 `running`。这条就是「同一个 work 绝不被派两次」的保障。
   *
   * @param {object} input - `{ teamId, excludeAgentIds }`。
   * @returns {Promise<object|null>}
   */
  async function claimReady({ teamId, excludeAgentIds = [] } = {}) {
    requireAgent(teamId, 'teamId')
    if (!Array.isArray(excludeAgentIds)) throw fail('invalid_argument', 'excludeAgentIds 必须是数组')
    const excluded = new Set(excludeAgentIds)

    return transaction(() => {
      const candidates = stmt.listCandidates.all(teamId)
      for (const row of candidates) {
        if (excluded.has(row.to_agent)) continue
        if (stmt.agentRunning.get(teamId, row.to_agent).n > 0) continue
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
    // 严格小于：租约恰好满 60s 的那一毫秒就该能重投，否则崩溃正好发生在边界上会
    // 多等一轮。两边都是 BigInt，整数比较，没有浮点容差。
    const staleBefore = now() - BigInt(MAILBOX_LEASE_MS)
    return stmt.pendingInbox.all(workId, staleBefore).map(mapInbox)
  }

  /**
   * 给这些行写上投递租约（60 秒）。租约到期仍然没 `delivered_at` 就会重新可见。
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
    /** 关闭底层句柄。之后任何调用都会抛 `database is not open`。 */
    close: () => db.close(),
    // —— 接缝：只给测试表达「半条记录一条都不留」这类判据，业务代码用不到。 ——
    __tableNames: tableNames,
    __countRows: countRows,
    __inboxRows: inboxRows,
    __isInTransaction: () => db.isTransaction === true,
  }
}

/** `call.status` 的取值，导出给上层断言用。 */
export { CALL_STATUS, INBOX_KIND, WORK_KIND }

/**
 * 账本文件的位置。这里再导出一次，是为了让「账本在哪」只有 `paths.js` 一个答案，而
 * 摸这个账本的模块不必同时 import 两个文件。
 */
export { workDbPath }
