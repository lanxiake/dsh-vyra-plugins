/**
 * 本插件**唯一的 HTTP 面**：把快照与写操作暴露给面板（规格 §10.4 / §11.1 T-6）。
 *
 * ## 0. 一句话：这个模块是"本机网络上谁都能敲的门"的锁
 *
 * 原始 WebServer 路由**不继承** `Connection` 的鉴权栅栏（`[AT]` `web-routes.js:92`：
 * "Raw WebServer routes do not inherit Connection's authentication fence"）。所以本模块
 * 的结构不是"先干活，最后看一眼有没有身份"，而是一条**有顺序**的判决链：
 *
 * ```
 * handle(op, body, req)
 *  ① 鉴权栅栏      connection.requestRejection(req) —— 无服务 → 503；返回 401/403 → 原样回传
 *  ② op 认不认得
 *  ③ body          大小 → JSON → 形状 → 深度
 *  ④ 写权          isHeld(root) —— 只读窗口一律 read-only，**在参数校验之前**
 *  ⑤ 参数
 *  ⑥ 业务
 * ```
 *
 * 第 ① 步是**第一件事**：在任何参数校验、任何快照组装、任何磁盘读写之前。一条用例用
 * "所有业务依赖都是 spy"的 rt 钉住它（被拒的请求一个业务函数都不许碰）。
 *
 * 第 ④ 步的位置也有讲究：**只读是"环境"问题，不该被参数错误盖住**。面板上写着"只读"，
 * 用户点了一个填错的表单，最该告诉他的是"这个窗口只读"。
 *
 * ## 1. `handle` 返回判决，`respond` 翻成 HTTP
 *
 * 判决只有两种形状（{@link Decision}）：
 *
 * - `{ envelope }` —— 普通 op 与快照的业务拒绝；信封是 `{ ok:true, value }` /
 *   `{ ok:false, error }`；
 * - `{ status, headers, body }` —— 快照成功（200 与 304 都走这里，body 已经是字符串）。
 *
 * 好处：每一个判决（状态码、头、ETag 命中、**空的 304 body**）都能不开端口断言；304 的
 * 空 body 是 `respond` 的一条分支，不是"记得别写 body"；`registerRoutes` 只是翻译层 ——
 * 判定只有 `handle` 一处。
 *
 * `body` 既可以是路由收到的**原始字符串**，也可以是已解析的对象；两者走**同一套**检查，
 * 所以"字符串这条路"不会变成绕过大小的后门。超长的 body 由 `serve` 交成一个哨兵
 * （{@link TOO_LARGE}），`readBody` 认它并回 413。
 *
 * ## 2. 错误一律是判别式（`code` + `status`）
 *
 * ```
 * { ok: false, error: { code, message, status, ...附加字段 } }
 * ```
 *
 * `code` 是稳定契约，`message` 是给人看的中文整句。客户端按 `code` 分支，**不要匹配
 * 文案**。`status` 缺省 500（"我们没预料到"就应该是 500，不该伪装成 400）。
 *
 * | code | status | 什么时候 |
 * |---|---|---|
 * | `auth-unavailable` | 503 | 没有 `connection` 服务（装配错误 / 服务重装窗口） |
 * | `unauthorized` | 401 或 403 | `requestRejection` 拒绝了这个请求（宿主状态码原样） |
 * | `auth-failed` | 500 | 栅栏抛错或返回了非法值 —— **fail-closed**，不是放行 |
 * | `unknown-op` | 400 | op 不在 {@link OP} 里（含 `__proto__` 这类原型链上的名字） |
 * | `invalid` | 400 / 413 | 参数校验失败；`field` 指名字段 |
 * | `read-only` | 409 | 本窗口没有写权 |
 * | `conflict` | 409 | 团队 halted/staged、Lead 已离队、任务已是终态 |
 * | `not-found` | 404 | 团队 / 任务不存在 |
 * | `dispatch-failed` | 500 | 群发言一条活都没派出去（**可以带同一个幂等键重试**） |
 * | `internal` | 500 | 我们不认识的错 —— 详情只进日志，绝不进响应 |
 *
 * 名册模块自己的判别式错误（`team-not-found` / `broken-json` / `schema-too-new` /
 * `invalid-team` / `unsafe-id` / `no-data-root` / `events-unreadable`）**原样透传** code
 * 与 status（Task 16 §9.1），路由层不重新分类。
 *
 * ## 3. ETag 是 RFC 9110 的 entity-tag，不是字符串比较
 *
 * - 响应头 `ETag: "<64 hex>"` —— **加引号**。`snapshotRevision()` 给的是裸值（Task 16
 *   §3.9），拼引号是路由层的事。
 * - `If-None-Match` 是**列表**：逗号分隔、每项可带 `W/`；用**弱比较**（RFC 9110
 *   §13.1.2），所以 `W/"tag"` 命中。
 * - `*` 命中任何当前表示。
 * - 只有 `GET`/`HEAD` 才可能回 304（§13.1.2：其他方法忽略这个头）。
 * - 304 **必须**带同一个 ETag，且 body 为空。
 * - 格式坏的值（未闭合的引号、裸 token）**不匹配、也不抛错**：一个写坏的客户端头不该
 *   让面板拿不到数据（`[AT]` 的 `matchesEntityTagList` 同样整条不匹配）。
 *
 * ## 4. 群通道：一个 rt 一把，装配时造
 *
 * Task 15 §9.0：`createGroupChannel` **只允许 Task 17 调一次**。本模块按 `rt` 记一把
 * （`CHANNELS`，WeakMap）：`createRoutes(rt)` 时若这个 rt 还没有通道就造一把，否则复用。
 * 一把通道 = 一个"用户凭据"持有者；多造一把就是多一个能冒充用户的人，Task 15 也会告警。
 *
 * ## 5. `kick` 之后**不 await**（Task 14 §8）
 *
 * `scheduler.kick()` / `kickAgent()` 是 fire-and-forget（返回 `undefined`，内部自己接住
 * 失败）。而一次派单事务要物化会话（几百毫秒）还得排队 —— 等它等于把一个 10 ms 的写请求
 * 拖成秒级。所以落盘成功之后只**发起** kick，然后回客户端；"派出去没有"由客户端的
 * 1 Hz 轮询回答。
 *
 * @module dsh-vyra-agent-team/web-routes
 */
import { createHash } from 'node:crypto'

import { ROUTE_PREFIX, TERMINAL_TASK_STATUS } from './constants.js'
import { MAX_TEXT, createGroupChannel } from './group.js'
import { AGENT_ID_PREFIX, TASK_ID_PREFIX, TEAM_ID_PREFIX, isValidId, newAgentId, newTaskId, newTeamId } from './ids.js'
import { CAPABILITY_IDS, isCapabilityId } from './members/capabilities.js'
import { DEFAULT_MAX_CONCURRENT, HARD_CAP_CONCURRENT, newBot } from './bot/store.js'
import { linkBotToTeam } from './bot/migrate.js'
import { activeTasksOf } from './bot/tasks.js'
import { nameProblem } from './mentions.js'
import { claimSession, releaseSession } from './session/claim.js'
import { snapshot, snapshotRevision } from './snapshot.js'
import { isHeld } from './state/lock.js'
import { __addAgent, __addTask, emptyTeam, writeTeam } from './state/team.js'
import { haltTeam, wouldCycle } from './tasks.js'

/**
 * 路由的 op 表 —— **这就是 HTTP 面的全部能力**，多一个名字就多一条能驱动 Agent 团队的路。
 * @type {ReadonlyArray<string>}
 */
export const OP = Object.freeze([
  'snapshot',
  'list-teams',
  'create-team',
  'claim-team',
  'release-team',
  // ★ M5：Bot 的增删改（面板的"我的 Bots"要用）
  'create-bot',
  'save-bot',
  'delete-bot',
  'save-agent',
  'delete-agent',
  'halt',
  'resume',
  'create-task',
  'cancel-task',
  'send-user-message',
])

/**
 * op → 它自己名字的映射：`OP_NAMES.SNAPSHOT === 'snapshot'`。
 *
 * "有哪些 op"仍然只有 {@link OP} 一处（它才是事实），这里只是免去调用方硬编码字符串；
 * 一一对应由 `test/web-routes.test.mjs` 钉住。
 * @type {Readonly<Record<string, string>>}
 */
export const OP_NAMES = Object.freeze(
  Object.fromEntries(OP.map((op) => [op.toUpperCase().replaceAll('-', '_'), op])),
)

/** 只读 op：不需要写权。 */
const READ_OPS = new Set(['snapshot', 'list-teams'])

/** 不需要 `teamId` 的 op（其余都必须给，路由层统一先查一次形状）。 */
// ★ Bot 的 op 全部是"无需 teamId"：Bot 是 **profile 级**实体（`bots/<botId>.json`），
//   不随团队存亡。要求它带 teamId 会让"删掉最后一支团队之后就改不了 Bot"。
const TEAMLESS_OPS = new Set([
  'list-teams', 'create-team', 'claim-team', 'release-team',
  'create-bot', 'save-bot', 'delete-bot',
])

/**
 * 写操作落盘成功后要 kick 哪个团队（不在表里的 op 不 kick）。
 *
 * `send-user-message` 不在表里：群逻辑自己建了 work，由调度器的 status 边叫醒，路由层再
 * 踢一次是多余的。
 */
const KICK_AFTER = Object.freeze(new Set([
  'create-team',
  'save-agent',
  'delete-agent',
  'halt',
  'create-task',
  'cancel-task',
]))

/** `POST /api/agent-team/<op>` 的前缀（`constants.js` 的 `ROUTE_PREFIX`）。 */
export const ROUTE_PATH = ROUTE_PREFIX

/** `GET /api/agent-team/snapshot`（面板的轮询入口）。 */
export const SNAPSHOT_PATH = `${ROUTE_PREFIX}snapshot`

/** `GET /api/agent-team/snapshot/<teamId>` 的**注册前缀** —— 必须**不带**结尾斜杠。 */
export const SNAPSHOT_OF_REGISTER_PREFIX = SNAPSHOT_PATH

/** 兼容旧名：仍表示"带结尾斜杠"的那份（解析与用例里用它拼 `${...}${teamId}`）。 */
export const SNAPSHOT_OF_PATH = `${SNAPSHOT_PATH}/`

/** 路径式快照的团队 id 形状（读的时候先过一遍，进不了 `teamPath` 的就不去读盘）。 */
const TEAM_ID_IN_PATH = /^t_[0-9a-f]{8}$/

/**
 * 信封里的错误码（契约，客户端按它分支）。
 * @type {Readonly<Record<string, string>>}
 */
export const ROUTE_ERROR = Object.freeze({
  /** 没有 `connection` 服务：装配错误，**绝不**当作"免鉴权"。 */
  AUTH_UNAVAILABLE: 'auth-unavailable',
  /** 栅栏拒绝了请求；`status` 是栅栏给的 401/403。 */
  UNAUTHORIZED: 'unauthorized',
  /** 栅栏自己坏了（抛错 / 返回非法值）：fail-closed。 */
  AUTH_FAILED: 'auth-failed',
  /** op 不在 {@link OP} 里。 */
  UNKNOWN_OP: 'unknown-op',
  /** 参数校验失败（`field` 指名字段）；413 是 body 超限。 */
  INVALID: 'invalid',
  /** 本窗口没有写权（另一个 DSH 窗口持有 `state.lock`）。 */
  READ_ONLY: 'read-only',
  /** 团队 halted/staged、Lead 已离队、任务已是终态。 */
  CONFLICT: 'conflict',
  /** 团队 / 任务不存在。 */
  NOT_FOUND: 'not-found',
  /** 群发言一条活都没派出去（可带同一个幂等键重试）。 */
  DISPATCH_FAILED: 'dispatch-failed',
  /** 我们不认识的错：详情只进日志。 */
  INTERNAL: 'internal',
})

/**
 * 错误码 → HTTP 状态码（`unauthorized` 的 401/403 由栅栏决定，这里的 401 只是缺省值）。
 * @type {Readonly<Record<string, number>>}
 */
const STATUS = Object.freeze({
  [ROUTE_ERROR.AUTH_UNAVAILABLE]: 503,
  [ROUTE_ERROR.UNAUTHORIZED]: 401,
  [ROUTE_ERROR.AUTH_FAILED]: 500,
  [ROUTE_ERROR.UNKNOWN_OP]: 400,
  [ROUTE_ERROR.INVALID]: 400,
  [ROUTE_ERROR.READ_ONLY]: 409,
  [ROUTE_ERROR.CONFLICT]: 409,
  [ROUTE_ERROR.NOT_FOUND]: 404,
  [ROUTE_ERROR.DISPATCH_FAILED]: 500,
  [ROUTE_ERROR.INTERNAL]: 500,
})

/**
 * 群发言的 `reason → HTTP 状态码`（Task 15 §9.2 的表，逐字落地）。
 *
 * | reason | 状态码 | 码 | 备注 |
 * |---|---|---|---|
 * | `empty-text` / `text-too-long` | 400 | `invalid` | 不重试 |
 * | `team-not-found` | 404 | `not-found` | 不重试 |
 * | `team-halted` / `team-staged` / `lead-removed` | 409 | `conflict` | 不重试；附 `notices` |
 * | `broadcast-empty` | 409 | `conflict` | 「这句话只有 Lead 看得见」—— 要显示，不是吞掉 |
 * | `no-user-origin` | 500 | `internal` | 装配错误，不重试 |
 * | `dispatch-failed` | 500 | `dispatch-failed` | **可以重试**，但必须带同一个幂等键 |
 *
 * 下表之外还有一条**路由层自己**的拒绝（不来自 `group.js`，fix round 1 / M-1）：
 *
 * | reason | 状态码 | 码 | 备注 |
 * |---|---|---|---|
 * | `idempotency-key-reused` | 409 | `conflict` | 同一个键配了**另一句话**；换键重发，绝不回放 |
 *
 * @type {Readonly<Record<string, { code: string, status: number }>>}
 */
export const MESSAGE_REFUSAL = Object.freeze({
  'empty-text': Object.freeze({ code: ROUTE_ERROR.INVALID, status: 400 }),
  'text-too-long': Object.freeze({ code: ROUTE_ERROR.INVALID, status: 400 }),
  'team-not-found': Object.freeze({ code: ROUTE_ERROR.NOT_FOUND, status: 404 }),
  'team-halted': Object.freeze({ code: ROUTE_ERROR.CONFLICT, status: 409 }),
  'team-staged': Object.freeze({ code: ROUTE_ERROR.CONFLICT, status: 409 }),
  'lead-removed': Object.freeze({ code: ROUTE_ERROR.CONFLICT, status: 409 }),
  'broadcast-empty': Object.freeze({ code: ROUTE_ERROR.CONFLICT, status: 409 }),
  'no-user-origin': Object.freeze({ code: ROUTE_ERROR.INTERNAL, status: 500 }),
  'dispatch-failed': Object.freeze({ code: ROUTE_ERROR.DISPATCH_FAILED, status: 500 }),
})

/**
 * 请求体的字节上限。
 *
 * P0 里最大的合法 body 是一条 `MAX_TEXT`（20000 字）的群消息，转成 JSON 再算上转义最多
 * 约 120KB；1MB 留了 8 倍余量，同时把"谁来都能撑爆内存"关掉。与 `[AT]` 的
 * `readJsonRequest(maxBytes = 1_000_000)` 取同一个数。
 */
export const MAX_BODY_BYTES = 1_000_000

/**
 * JSON 的嵌套深度上限。
 *
 * 目的**不是**防解析器爆栈（`JSON.parse` 是迭代实现，5 万层也不炸），而是拒绝一种没有
 * 任何合法用途的输入：面板的 body 最深 3 层（`{ teamId, model: { provider } }`），
 * 26 层已经是 8 倍余量。
 */
export const MAX_BODY_DEPTH = 26

/** 团队名 / 角色名的上限（成员名另有 `mentions.js` 的 32 字上限）。 */
export const MAX_NAME_LENGTH = 64

/**
 * `idempotencyKey` 的上限（与 `group.js` 的 `MAX_TURN_KEY` 同值：那里超长会被**静默**当成
 * 没给，而"没给"在群逻辑里等于"不去重"）。
 */
export const MAX_TURN_KEY = 200

/**
 * 超长 body 的哨兵：`serve` 读到超出上限时交它给 `handle`，`readBody` 认它并回 413。
 * （不直接把超长字符串交出去是因为那样就得先把它拼出来 —— 正是要避免的事。）
 */
export const TOO_LARGE = Object.freeze({ tooLarge: true })

/** `rt` → 群通道（一个 rt 一把，见模块注释 §4）。 */
const CHANNELS = new WeakMap()

/**
 * 建团队时领队的人格。它是用户在团队里的默认应答者（群逻辑 §8.2 的 admin-first）。
 */
const LEAD_PERSONA = '你是这支团队的领队。用户会直接和你说话；需要分工时用团队工具把活派给成员，'
  + '并把结论汇总回群里。成员报回来的结果由你判断是否足够。'

// ---------------------------------------------------------------------------
// 错误对象与信封
// ---------------------------------------------------------------------------

/**
 * 造一个 `error` 对象（**不是信封**）。`status` 缺省按 {@link STATUS} 查，查不到就是 500。
 *
 * 只返回 `error` 本身是一条刻意的规矩：信封只有一种形状，`handle` 用 {@link failEnvelope}
 * 包一次。否则很容易写出"信封里再套一层信封"（`{ error: { ok:false, error } }`），
 * 而那种形状在线上仍然是一个 200 的 JSON —— 最坏的一类 bug。
 *
 * @param {string} code - {@link ROUTE_ERROR} 之一（或业务透传的 code）。
 * @param {string} message - 给人看的中文整句。
 * @param {object} [extra] - 附加字段（`status` / `field` / `notices` …；`undefined` 值被丢掉）。
 * @returns {{ code: string, message: string, status: number }}
 */
function fail(code, message, extra = {}) {
  const error = { code, message: String(message ?? code), status: STATUS[code] ?? 500 }
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined) continue
    if (key === 'status') {
      if (typeof value === 'number') error.status = value
      continue
    }
    error[key] = value
  }
  return error
}

/** `error` → 失败信封。 */
const failEnvelope = (error) => ({ ok: false, error })

/** 成功信封。 */
const okEnvelope = (value) => ({ ok: true, value })

/** 读函数与各 op 共用的"拒绝"形状：与 `{ ok: true, value }` 配对。 */
const refuse = (error) => ({ ok: false, error })

/** 参数校验失败：`field` 指名字段，`message` 是可以直接显示给用户的句子。 */
const invalid = (message, field) => fail(ROUTE_ERROR.INVALID, message, field === undefined ? {} : { field })

/** 把任意值渲染成一句能放进错误消息里的东西。 */
function describe(value) {
  if (typeof value === 'string') return JSON.stringify(value)
  if (value === undefined) return 'undefined'
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (typeof value === 'symbol' || typeof value === 'function') return String(value)
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

// ---------------------------------------------------------------------------
// 请求体
// ---------------------------------------------------------------------------

/**
 * 原始 body → 普通对象。
 *
 * @param {unknown} body - 字符串 / Buffer / 已解析对象 / {@link TOO_LARGE}。
 * @returns {{ ok: true, value: object } | { ok: false, error: object }}
 */
function readBody(body) {
  if (body === TOO_LARGE || (body !== null && typeof body === 'object' && body.tooLarge === true)) {
    return refuse(fail(ROUTE_ERROR.INVALID, `请求体太大（上限 ${MAX_BODY_BYTES} 字节）`, { status: 413, field: 'body' }))
  }
  let value = body
  if (Buffer.isBuffer(body) || body instanceof Uint8Array) value = Buffer.from(body).toString('utf8')
  if (typeof value === 'string') {
    const bytes = Buffer.byteLength(value, 'utf8')
    if (bytes > MAX_BODY_BYTES) {
      return refuse(fail(ROUTE_ERROR.INVALID, `请求体太大（${bytes} 字节，上限 ${MAX_BODY_BYTES} 字节）`, { status: 413, field: 'body' }))
    }
    if (value.trim() === '') return { ok: true, value: {} }
    try {
      value = JSON.parse(value)
    } catch {
      return refuse(invalid('请求体不是合法的 JSON', 'body'))
    }
  }
  if (value === undefined || value === null) return { ok: true, value: {} }
  if (typeof value !== 'object' || Array.isArray(value)) return refuse(invalid('请求体必须是一个 JSON 对象', 'body'))
  const depth = depthOf(value)
  if (depth > MAX_BODY_DEPTH) {
    return refuse(invalid(`请求体嵌套太深（${depth} 层，上限 ${MAX_BODY_DEPTH} 层）`, 'body'))
  }
  // 原型污染：`JSON.parse` 会把 `"__proto__"` 造成**自有**数据属性（不改原型），但一个手搓的
  // 或别处传进来的对象可以把它设成访问器。这里只留自有可枚举、且键名正常的字段。
  return { ok: true, value: plainCopy(value) }
}

/** 只复制自有可枚举字段；`__proto__` / `constructor` / `prototype` 这类键丢掉。 */
function plainCopy(value) {
  const out = {}
  for (const [key, item] of Object.entries(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue
    Object.defineProperty(out, key, { value: item, enumerable: true, writable: true, configurable: true })
  }
  return out
}

/**
 * 一个 JSON 值的嵌套深度（根对象是 1）。显式栈，不看值只看结构。
 * @param {unknown} value
 * @returns {number}
 */
function depthOf(value) {
  let max = 0
  const stack = [{ node: value, depth: 1 }]
  while (stack.length > 0) {
    const { node, depth } = stack.pop()
    if (depth > max) max = depth
    if (node === null || typeof node !== 'object') continue
    for (const child of Array.isArray(node) ? node : Object.values(node)) {
      if (child !== null && typeof child === 'object') stack.push({ node: child, depth: depth + 1 })
    }
  }
  return max
}

/**
 * 读一个字符串字段（`undefined` 用 `''`，值做 trim）。
 * @param {object} body
 * @param {string} name
 * @param {{ max?: number, required?: boolean }} [options]
 * @returns {{ ok: true, value: string } | { ok: false, error: object }}
 */
function stringField(body, name, { max, required = false } = {}) {
  const value = body[name]
  if (value === undefined) {
    if (required) return refuse(invalid(`缺少 ${name}`, name))
    return { ok: true, value: '' }
  }
  if (typeof value !== 'string') return refuse(invalid(`${name} 必须是字符串，收到 ${describe(value)}`, name))
  const trimmed = value.trim()
  // 成员名的判据全在 `mentions.nameProblem`（它给的是"名字不能为空"这种面向用户的整句）；
  // 路由层再各说一套只会让同一种输入有两条不同的文案。其它字段空串就是空串的问题。
  if (required && trimmed === '' && name !== 'name') return refuse(invalid(`${name} 不能为空`, name))
  // 团队名不走 `nameProblem`，所以空串在这里就要拦住 —— 否则会建出一个没有名字的团队。
  if (required && trimmed === '' && name === 'name') return refuse(invalid('团队名称不能为空', name))
  if (max !== undefined && trimmed.length > max) {
    return refuse(invalid(`${name} 最长 ${max} 个字符（收到 ${trimmed.length} 个）`, name))
  }
  return { ok: true, value: trimmed }
}

/**
 * 读一个可选的字符串数组（`undefined` → `[]`，去重保序）。
 * @returns {{ ok: true, value: string[] } | { ok: false, error: object }}
 */
function stringArrayField(body, name, { max } = {}) {
  const value = body[name]
  if (value === undefined) return { ok: true, value: [] }
  if (!Array.isArray(value)) return refuse(invalid(`${name} 必须是字符串数组，收到 ${describe(value)}`, name))
  const out = []
  for (const item of value) {
    if (typeof item !== 'string' || item.trim() === '') {
      return refuse(invalid(`${name} 里的每一项都必须是非空字符串，收到 ${describe(item)}`, name))
    }
    if (!out.includes(item.trim())) out.push(item.trim())
  }
  if (max !== undefined && out.length > max) return refuse(invalid(`${name} 最多 ${max} 项（收到 ${out.length} 项）`, name))
  return { ok: true, value: out }
}

/**
 * 团队 id：形状不合法 → invalid（400），不让它走到 `teamPath` 的去路径闸。
 * @returns {{ ok: true, value: string } | { ok: false, error: object }}
 */
function teamIdOf(body) {
  const value = body.teamId
  if (value === undefined || value === null || value === '') {
    return refuse(invalid('缺少 teamId（团队 id，形如 t_1a2b3c4d）', 'teamId'))
  }
  if (typeof value !== 'string') return refuse(invalid(`teamId 必须是字符串，收到 ${describe(value)}`, 'teamId'))
  if (!isValidId(value, TEAM_ID_PREFIX)) {
    return refuse(invalid(`teamId 形状不合法（应形如 t_1a2b3c4d）：${describe(value)}`, 'teamId'))
  }
  return { ok: true, value }
}

/**
 * 成员 id（必须在名册里）。
 * @returns {{ ok: true, value: string, record: object } | { ok: false, error: object }}
 */
function agentOf(team, body, field = 'agentId') {
  const value = body[field]
  if (typeof value !== 'string' || value === '') {
    return refuse(invalid(`缺少 ${field}（成员 id，形如 a_1a2b3c4d）`, field))
  }
  if (!isValidId(value, AGENT_ID_PREFIX)) return refuse(invalid(`${field} 形状不合法：${describe(value)}`, field))
  const record = team?.agents?.[value]
  if (record === undefined || record === null) {
    // 文案里必须带上字段名：同一个 id 形状在 `agentId` / `assignee` / `dispatchedBy` 三处都
    // 会用到，只说"名册里没有成员"会让用户不知道是哪一格填错了。
    return refuse(invalid(`${field} 指向的成员 ${value} 不在名册里`, field))
  }
  return { ok: true, value, record }
}

/**
 * 任务 id。
 * @returns {{ ok: true, value: string } | { ok: false, error: object }}
 */
function taskIdOf(body) {
  const value = body.taskId
  if (typeof value !== 'string' || value === '') return refuse(invalid('缺少 taskId（任务 id，形如 k_1a2b3c4d）', 'taskId'))
  if (!isValidId(value, TASK_ID_PREFIX)) return refuse(invalid(`taskId 形状不合法：${describe(value)}`, 'taskId'))
  return { ok: true, value }
}

/** 成员记录是不是"活着"（`removed` 不算；与 `__isNameTaken` 同一个判据）。 */
const alive = (record) => record !== null && typeof record === 'object' && record.status !== 'removed'

/** 名册里"当前在用"的名字（`removed` 的人不占名字）。 */
function namesInUse(team) {
  return Object.values(team?.agents ?? {})
    .filter(alive)
    .map((record) => record.name)
    .filter((name) => typeof name === 'string')
}

// ---------------------------------------------------------------------------
// ETag（RFC 9110 §8.8.3 / §13.1.2）
// ---------------------------------------------------------------------------

/**
 * 裸 revision → 线上的 entity-tag：`"<值>"`。
 * @param {string} revision - `snapshotRevision()` 的裸十六进制。
 * @returns {string}
 */
export function entityTag(revision) {
  const text = String(revision ?? '')
  // etagc = %x21 / %x23-7E / %x80-FF（§8.8.3.4）。混进了引号或控制字符的 revision 是上游
  // 在编 ETag，直接拒绝，而不是拼出一个线上语义会变的头。
  if (!/^[\x21\x23-\x7e]+$/.test(text)) throw new TypeError(`ETag 的值不合法：${describe(text)}`)
  return `"${text}"`
}

/** 一个 entity-tag 字面量（强或弱）的比较**值**：去掉可选的 `W/` 与两侧引号。 */
const tagValue = (literal) => literal.replace(/^W\//, '').slice(1, -1)

/**
 * `If-None-Match` 是否命中当前 ETag（弱比较）。
 *
 * 逐项消费整个列表而不是 `split(',')`：`etagc` 里可以有逗号。语法坏时**整条不匹配**。
 *
 * @param {string | string[] | undefined} header - `req.headers['if-none-match']`。
 * @param {string} tag - {@link entityTag} 的输出（`"<hex>"`）。
 * @returns {boolean}
 */
export function ifNoneMatchHits(header, tag) {
  const raw = Array.isArray(header) ? header.join(',') : header
  if (typeof raw !== 'string') return false
  if (raw.trim() === '*') return true
  const want = tagValue(tag)
  const entry = /[ \t]*(?:(?:W\/)?("[\x21\x23-\x7e\x80-\xff]*"))?[ \t]*(?:,|$)/y
  let matched = false
  while (entry.lastIndex < raw.length) {
    const parsed = entry.exec(raw)
    if (parsed === null) return false
    if (parsed[0] === '') break
    if (parsed[1] !== undefined && tagValue(parsed[1]) === want) matched = true
  }
  return matched
}

// ---------------------------------------------------------------------------
// 鉴权栅栏
// ---------------------------------------------------------------------------

/**
 * 宿主 `connection` 的取法：**只走 `ctx.get('connection')`**（`rt.get` 是给最小 rt 的同一
 * 件事的另一种写法）。不读 `rt.connection` 字段：服务在不在是运行时的事实，缓存成字段会
 * 让"它已经没了"过期。
 * @param {object} rt
 * @returns {unknown}
 */
function connectionOf(rt) {
  try {
    if (typeof rt?.ctx?.get === 'function') return rt.ctx.get('connection')
    if (typeof rt?.get === 'function') return rt.get('connection')
  } catch {
    return undefined
  }
  return undefined
}

/**
 * 栅栏的判决（fail-closed）。
 *
 * ⚠️ **本函数当前不再被 `handle` 调用**（见 `handle` 里 ① 的注释：`dsh-app://` 页面拿不到
 * 凭据，栅栏把面板整个挡死了，已按用户裁定移除）。但它**仍然导出**：判定规则本身是对的，
 * 用例仍在钉它，将来恢复鉴权（或把它用在别的入口上）时不用重写。
 *
 * `requestRejection` 返回 `undefined` = 放行；`401` / `403` = 拒绝（**原样**回传 —— 宿主
 * 同一个调用还覆盖 Host/Origin 栅栏，见 Task 0 T-6，不要自己另写一套判定）。返回别的
 * 东西（`0` / `200` / `true` / 字符串 / `999`）= 契约被破坏：既不能当放行，也不能当状态码。
 *
 * @param {object} rt
 * @param {object} req
 * @returns {{ ok: true } | { ok: false, error: object }}
 */
export function gate(rt, req) {
  const connection = connectionOf(rt)
  if (connection === null || connection === undefined || typeof connection.requestRejection !== 'function') {
    return refuse(fail(
      ROUTE_ERROR.AUTH_UNAVAILABLE,
      '鉴权服务不可用：本插件的 HTTP 接口在鉴权就绪之前一律拒绝（503）。这不是"本机所以免鉴权"，是装配错误。',
    ))
  }
  let rejection
  try {
    rejection = connection.requestRejection(req)
  } catch (error) {
    return refuse(fail(ROUTE_ERROR.AUTH_FAILED, `鉴权栅栏抛错，已按拒绝处理：${String(error?.message ?? error)}`))
  }
  // 放行的**唯一**值是 `undefined`（宿主契约是 `401 | 403 | undefined`，见 Task 0 T-6）。
  // `null` **不放行**（fix round 1 / M-2）：它不是契约里的值，而一个返回 `null` 的栅栏说明
  // 调用方实现错了 —— 这种情况下"放行"和"拒绝"之间，只能选拒绝。
  if (rejection === undefined) return { ok: true }
  if (rejection === 401 || rejection === 403) {
    return refuse(fail(
      ROUTE_ERROR.UNAUTHORIZED,
      rejection === 401 ? '未登录或凭据失效（401）' : '跨源或被禁止的请求（403）',
      { status: rejection },
    ))
  }
  return refuse(fail(
    ROUTE_ERROR.AUTH_FAILED,
    `鉴权栅栏返回了非法值 ${describe(rejection)}（只接受 401 / 403 / undefined），已按拒绝处理`,
  ))
}

// ---------------------------------------------------------------------------
// 错误透传 / 写权 / 名册
// ---------------------------------------------------------------------------

/**
 * 领域错误码 → HTTP 状态（没列出的走 500）。只收"客户端能据此行动"的码。
 * @param {string} code
 * @returns {number | undefined}
 */
function domainStatus(code) {
  switch (code) {
    case 'team-not-found': return 404
    case 'read-only': return 409
    case 'broken-json':
    case 'schema-too-new':
    case 'invalid-team':
    case 'id-mismatch': return 409
    case 'unsafe-id': return 400
    case 'no-data-root':
    case 'events-unreadable': return 500
    default: return undefined
  }
}

/**
 * 抛出来的错 → 失败信封。
 *
 * 带 `code` 的领域错误透传；其余一律 `internal`，**原始错误不进 HTTP 响应**（一次磁盘
 * 错误的消息里可能有绝对路径 `C:\Users\…`，而这条路由面向本机网络）。详情进 `rt.warn`
 * （= 宿主日志）。
 *
 * @param {unknown} error
 * @returns {{ ok: false, error: object }}
 */
function fromThrown(error) {
  const code = typeof error?.code === 'string' ? error.code : null
  const status = typeof error?.status === 'number' ? error.status : null
  if (code !== null && status !== null && code !== 'ERR_INVALID_ARG_TYPE') {
    return failEnvelope({ code, message: String(error?.message ?? code), status })
  }
  if (code !== null) {
    const mapped = domainStatus(code)
    if (mapped !== undefined) return failEnvelope({ code, message: String(error?.message ?? code), status: mapped })
  }
  return failEnvelope({ code: ROUTE_ERROR.INTERNAL, message: '服务内部错误：详情见宿主日志', status: 500 })
}

/** `rt` 上的数据根目录（同步那一条）。 */
function rootOf(rt) {
  if (typeof rt?.root === 'string' && rt.root !== '') return rt.root
  return ''
}

/** `rt.now()`（测试接缝），非法时退回 `Date.now`。 */
function nowOf(rt) {
  if (typeof rt?.now === 'function') {
    const value = rt.now()
    if (typeof value === 'number' && Number.isFinite(value)) return value
  }
  return Date.now()
}

/**
 * 本窗口现在能不能写（`state.lock` 是否仍由本进程持有）。
 *
 * `acquire()` 的结果是**快照**：另一个窗口可能在这之后接管了锁。所以每一个写请求都要
 * 重新问一次 `isHeld` —— 它与 `writeTeam` 内部的写入门禁是**两道**闸：这里管"在任何参数
 * 校验与任何业务之前"，那里管"落盘那一刻"。
 *
 * `rt.isHeld(root)` 的契约是**同步 `boolean`**（`state/lock.js` 的 `isHeld`）。另外认两种
 * 兼容形态：`Promise<boolean>`（可以 await），以及 `acquire()` 的返回值
 * `{ readOnly: boolean }`（`readOnly === false` 才算可写）。**其余一律按只读处理**
 * （fail-closed），包括 `undefined` / `null` / 数字 / 字符串 —— 一个返回了怪东西的写权
 * 判据不该被读成"能写"。
 *
 * 返回 `undefined`（或读锁失败）时是 **409 `read-only`**，不是 500（fix round 1 / M-3）：
 * "这个窗口不能写"是客户端能据此行动的业务拒绝（切只读态），与"依赖挂了"（500）不同。
 *
 * @param {object} rt
 * @returns {Promise<{ ok: true } | { ok: false, error: object }>}
 */
async function writable(rt) {
  try {
    const root = rootOf(rt)
    if (root === '') return refuse(fail(ROUTE_ERROR.INTERNAL, 'rt 没有给出数据根目录，无法判断写权'))
    const held = typeof rt.isHeld === 'function' ? await rt.isHeld(root) : await isHeld(root)
    const writableNow = held === true || (held !== null && typeof held === 'object' && held.readOnly === false)
    if (writableNow) return { ok: true }
    return refuse(fail(ROUTE_ERROR.READ_ONLY, '另一个 DSH 窗口正在管理 Agent 团队，此窗口只读。'))
  } catch (error) {
    // 读锁文件失败（权限之类）也是"现在写不了"：`isHeld` 的异常不是业务错误，把它降级成
    // 只读，而不是 500 —— 500 会让面板以为"重试一下也许就好了"，而它并不会。原因是
    // `state/lock.js` 的 `isHeld` 在**文件不存在**时也返回 `false`，抛错只可能来自 I/O。
    if (typeof rt.warn === 'function') {
      rt.warn(`agent-team: isHeld 抛错，按只读处理：${String(error?.message ?? error)}`)
    }
    return refuse(fail(ROUTE_ERROR.READ_ONLY, '无法确认本窗口是否持有写权（读锁失败），已按只读处理。'))
  }
}

/**
 * 读名册（错误变成 `refuse` 形状）。
 * @returns {Promise<{ ok: true, value: object } | { ok: false, error: object }>}
 */
async function readTeamOf(rt, teamId) {
  try {
    return { ok: true, value: await rt.readTeam(teamId) }
  } catch (error) {
    return fromThrown(error)
  }
}

/**
 * 读-改-写名册（错误变成 `refuse` 形状；`fn` 的返回值放在 `value` 里）。
 * @returns {Promise<{ ok: true, value: unknown } | { ok: false, error: object }>}
 */
async function mutateOf(rt, teamId, fn) {
  try {
    return { ok: true, value: await rt.mutateTeam(teamId, fn) }
  } catch (error) {
    return fromThrown(error)
  }
}

// ---------------------------------------------------------------------------
// 调度：只发起，不等待
// ---------------------------------------------------------------------------

/**
 * 发起一次调度（**不 await**，Task 14 §8）。
 *
 * - 没有调度器（装配层还没装 / 只读诊断）→ 什么都不做；
 * - 有整队 `kick` → `kick({ teamId })` 一次；
 * - 只有 `kickAgent` → 按名册里活着的成员逐个发起。
 *
 * 返回值（如果某个实现给了 promise）被**刻意丢弃**：`kick` / `kickAgent` 契约上自己接住
 * 失败（记 `warn`），而 HTTP 请求不该等一次几百毫秒的物化。
 *
 * @param {object} rt
 * @param {string} teamId
 * @returns {void}
 */
function kick(rt, teamId) {
  const scheduler = rt?.scheduler
  if (scheduler === null || typeof scheduler !== 'object') return
  const note = (error) => {
    if (typeof rt.warn === 'function') rt.warn(`agent-team: kick 失败（不影响已落盘的结果）：${String(error?.message ?? error)}`)
  }
  try {
    if (typeof scheduler.kick === 'function') {
      void Promise.resolve(scheduler.kick({ teamId })).catch(note)
      return
    }
    if (typeof scheduler.kickAgent === 'function') {
      void (async () => {
        const team = await rt.readTeam(teamId)
        for (const agent of Object.values(team?.agents ?? {})) {
          if (alive(agent) && typeof agent.id === 'string') void Promise.resolve(scheduler.kickAgent(teamId, agent.id)).catch(note)
        }
      })().catch(note)
    }
  } catch (error) {
    note(error)
  }
}

// ---------------------------------------------------------------------------
// 业务：快照
// ---------------------------------------------------------------------------

/**
 * 快照：直接交给 Task 16 的 `snapshot()`，**不缓存、不重算派生字段**。
 *
 * 服务端缓存在这里是有害的：`revision` 本身就是缓存机制（内容没变 → 同一个 ETag →
 * 304），再缓存一层会让 304 永远命中，面板从此不更新（A-3 直接失败）。
 *
 * @returns {Promise<object>} `{ status, headers, body }` 或 `{ envelope }`
 */
async function opSnapshot(rt, body, req) {
  const teamId = teamIdOf(body)
  if (!teamId.ok) return { envelope: failEnvelope(teamId.error) }
  let snap
  try {
    snap = await snapshot(rt, teamId.value)
  } catch (error) {
    return { envelope: fromThrown(error) }
  }
  const tag = entityTag(snapshotRevision(snap))
  const text = JSON.stringify(snap)
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    etag: tag,
  }
  const method = String(req?.method ?? 'GET').toUpperCase()
  const conditional = method === 'GET' || method === 'HEAD'
  if (conditional && ifNoneMatchHits(headerOf(req, 'if-none-match'), tag)) {
    return { status: 304, headers, body: '' }
  }
  return { status: 200, headers, body: text }
}

/** 读一个请求头（`node:http` 全部小写；这里再兜一层，免得手搓的 req 用大写键）。 */
function headerOf(req, name) {
  const headers = req?.headers
  if (headers === null || typeof headers !== 'object') return undefined
  if (headers[name] !== undefined) return headers[name]
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === name.toLowerCase()) return value
  }
  return undefined
}

// ---------------------------------------------------------------------------
// 业务：list-teams / create-team
// ---------------------------------------------------------------------------

/**
 * 团队摘要列表（`listTeams()` 的形状），外加**窗口**属性 `writable` 与能力目录。
 *
 * `teamId` 是**可选**的过滤器（面板有时只关心一个团队）；不给就是全量。
 *
 * @returns {Promise<object>}
 */
async function opListTeams(rt, body) {
  let only = null
  if (body.teamId !== undefined && body.teamId !== null && body.teamId !== '') {
    const filtered = teamIdOf(body)
    if (!filtered.ok) return { envelope: failEnvelope(filtered.error) }
    only = filtered.value
  }
  let listing
  try {
    listing = await rt.listTeams()
  } catch (error) {
    return { envelope: fromThrown(error) }
  }
  const teams = (listing?.teams ?? []).filter((team) => only === null || team.id === only)
  return {
    envelope: okEnvelope({
      teams,
      skipped: listing?.skipped ?? [],
      writable: (await writable(rt)).ok,
      capabilities: CAPABILITY_IDS,
    }),
  }
}

/**
 * 建一个团队。
 *
 * **唯一性只有 id**：团队名可以重复（`nameDuplicate: true` 显式告诉客户端"这名字已经
 * 有人在用了"）。id 才是身份 —— 拒绝重名会让用户在一次误操作之后永远建不出团队。
 * id 由 `newTeamId()` 生成（`t_<8hex>`），撞上了就换一个（最多 8 次）。
 *
 * `workspaceId` 缺省 `default`：P0 的物化用它当 `/workspace` 的 key，"没给"不等于"没有
 * 工作区"。
 *
 * @returns {Promise<object>}
 */
async function opCreateTeam(rt, body) {
  if (body.name === undefined) return { envelope: failEnvelope(invalid('缺少 name（团队名称）', 'name')) }
  const name = stringField(body, 'name', { max: MAX_NAME_LENGTH, required: true })
  if (!name.ok) return { envelope: failEnvelope(name.error) }
  const workspace = stringField(body, 'workspaceId', { max: MAX_NAME_LENGTH })
  if (!workspace.ok) return { envelope: failEnvelope(workspace.error) }
  // `writeTeam` 是唯一只给 `create-team` 用的依赖（见 `checkRuntime` 的注释）：缺了只让这一个
  // op 回 internal，不让整个路由面挂掉。
  if (typeof rt.writeTeam !== 'function') {
    return { envelope: failEnvelope(fail(ROUTE_ERROR.INTERNAL, 'rt 没有 writeTeam：create-team 不可用（其余 op 不受影响）')) }
  }

  // ★ 与 `team_lead` 共用 `createTeamForClaim`：面板建的与会话里建的必须逐字段相同。
  //   调用方（路由）已经校验过 name / workspaceId，这里原样转交。
  const made = await createTeamForClaim(rt, { name: name.value, workspaceId: workspace.value })
  if (made.ok !== true) {
    return { envelope: failEnvelope(fail(made.code ?? ROUTE_ERROR.INTERNAL, made.message ?? '建团队失败')) }
  }
  return { envelope: okEnvelope({ teamId: made.teamId, leadId: made.leadId, name: made.name, workspaceId: made.workspaceId, nameDuplicate: made.nameDuplicate }) }
}

// ---------------------------------------------------------------------------
// 业务：claim-team / release-team（P1「普通会话 = 团队 Lead」）
// ---------------------------------------------------------------------------

/**
 * 把一条**普通会话**登记成某支团队的 Lead（面板 / 调试用；模型那边走 `team_lead` 工具）。
 *
 * 与工具共用 `lib/session/claim.js` 的同一份实现 —— "不跨团队"、"不抢别人的 Lead 位置"、
 * 只读窗口这三条判据只有一处，不会出现"面板能绕过、会话不能"这种两套规则。
 *
 * 路由侧多出来的一件事：读权门禁。`claim-team` 是写操作，`handle()` 已经先过了
 * `writable(rt)`，所以这里只管参数与业务。
 *
 * @returns {Promise<object>}
 */
async function opClaimTeam(rt, body) {
  const sessionId = stringField(body, 'sessionId', { max: MAX_NAME_LENGTH * 4, required: true })
  if (!sessionId.ok) return { envelope: failEnvelope(sessionId.error) }
  const teamId = stringField(body, 'teamId', { max: MAX_NAME_LENGTH, required: true })
  if (!teamId.ok) return { envelope: failEnvelope(teamId.error) }
  const claimed = await claimSession(rt, {
    sessionId: sessionId.value,
    teamId: teamId.value,
    takeover: body.takeover === true,
    now: nowOf(rt),
  })
  if (claimed.ok !== true) return { envelope: failEnvelope(claimFailure(claimed)) }
  return {
    envelope: okEnvelope({
      teamId: claimed.teamId,
      leadId: claimed.leadId,
      sessionId: sessionId.value,
      reused: claimed.reused === true,
      previousSessionId: claimed.previousSessionId ?? null,
    }),
  }
}

/**
 * 解除认领（会话不再驱动任何团队）。
 *
 * 幂等：没认领过的会话回 `wasClaimed: false` 而不是 404 —— 面板点"解绑"两次是常见操作。
 * @returns {Promise<object>}
 */
async function opReleaseTeam(rt, body) {
  const sessionId = stringField(body, 'sessionId', { max: MAX_NAME_LENGTH * 4, required: true })
  if (!sessionId.ok) return { envelope: failEnvelope(sessionId.error) }
  const released = await releaseSession(rt, { sessionId: sessionId.value, now: nowOf(rt) })
  if (released.ok !== true) return { envelope: failEnvelope(claimFailure(released)) }
  return { envelope: okEnvelope({ teamId: released.teamId, sessionId: sessionId.value, wasClaimed: released.wasClaimed === true }) }
}

/**
 * 认领模块的拒绝 → 路由错误信封。
 *
 * 状态码的判据是"调用方该不该改请求"：参数错 400、团队不存在 404、会话/位置冲突 409、
 * 只读 409（`ROUTE_ERROR.READ_ONLY` 就是这个状态码）、其余 500。
 * @param {object} result `lib/session/claim.js` 的拒绝结果
 * @returns {object}
 */
function claimFailure(result) {
  const message = String(result?.message ?? `认领失败（${result?.code ?? 'unknown'}）`)
  switch (result?.code) {
    case 'team-not-found': return fail(ROUTE_ERROR.NOT_FOUND, message, { reason: result.code })
    case 'session-busy':
    case 'session-taken': return fail(ROUTE_ERROR.CONFLICT, message, { reason: result.code, teamId: result.teamId, holder: result.holder })
    case 'read-only': return fail(ROUTE_ERROR.READ_ONLY, message, { reason: result.code })
    case 'invalid': return invalid(message, 'sessionId')
    case 'lead-missing': return fail(ROUTE_ERROR.INTERNAL, message, { reason: result.code })
    default: return fail(ROUTE_ERROR.INTERNAL, message, { reason: result?.code ?? null })
  }
}

// ---------------------------------------------------------------------------
// 业务：Bot 的增删改（M5 / 设计 2026-12-02-bot-first-class §2.2）
// ---------------------------------------------------------------------------
//
// 为什么 Bot 单独一组 op 而不是复用 `save-agent`：
//   `save-agent` 写的是 `teams/<teamId>.json` 里的 `agents`（老模型，一条会话一个成员）；
//   Bot 是 `bots/<botId>.json`（profile 级、可多渠道、可多任务）。两者字段不同、归属不同，
//   合成一个 op 会让"我到底改了哪一份"变成需要猜的事。

/**
 * 新建一个 Bot。
 *
 * 名字是 `@` 的键，所以**必须唯一**（精确匹配，不折叠大小写）：两个 Bot 同名会让
 * "`@Bob` 找谁"没有唯一答案。重名明确拒绝，不自动改名（静默改名用户下次 @ 不到）。
 *
 * @returns {Promise<object>}
 */
async function opCreateBot(rt, body) {
  const name = stringField(body, 'name', { max: MAX_NAME_LENGTH, required: true })
  if (!name.ok) return { envelope: failEnvelope(name.error) }
  const role = stringField(body, 'role', { max: MAX_NAME_LENGTH })
  if (!role.ok) return { envelope: failEnvelope(role.error) }
  const persona = stringField(body, 'persona', { max: MAX_TEXT })
  if (!persona.ok) return { envelope: failEnvelope(persona.error) }

  const listed = await listBotsOf(rt)
  const taken = listed.bots.some((bot) => bot.name === name.value.trim())
  if (taken) {
    return { envelope: failEnvelope(fail(ROUTE_ERROR.INVALID, `已经有叫「${name.value.trim()}」的 Bot 了`, { field: 'name' })) }
  }

  const botId = newAgentId().replace(/^a_/u, 'b_')
  const bot = newBot({ id: botId, name: name.value.trim(), role: role.value ?? '', persona: persona.value ?? '' })
  const concurrency = readConcurrency(body)
  // ★ 超范围**直接拒绝**，不静默夹紧：夹紧会让用户以为"我设的 99 生效了"（设计 §5A.6）
  if (!concurrency.ok) return { envelope: failEnvelope(concurrency.error) }
  bot.maxConcurrentTasks = concurrency.value
  if (body?.isDefault === true) bot.isDefault = true

  try {
    await writeBotOf(rt, botId, bot)
  } catch (error) {
    return { envelope: failEnvelope(botWriteFailure(error)) }
  }
  // ★ 归属双向可查（M0-0.3）：新建的 Bot 也要让团队文件的 `botIds` 认得它，并把 `teamIds`
  //   写回 Bot。只写一边的话，`registry` 定位前台会话会"迁移来的 Bot 找得到、新建的找不到"。
  //   失败不拦：归属是方便，不是权威（权威是团队 `agents[]` 里有没有这个人）。
  const teamId = stringField(body, 'teamId', { max: MAX_NAME_LENGTH })
  if (teamId.ok && teamId.value !== '') {
    await linkBotToTeam(rt.root, { teamId: teamId.value, botId })
  }
  return { envelope: okEnvelope({ botId, bot }) }
}

/**
 * 改一个已存在的 Bot（整份替换，但只认白名单里的字段）。
 *
 * @returns {Promise<object>}
 */
async function opSaveBot(rt, body) {
  const botId = stringField(body, 'botId', { max: MAX_NAME_LENGTH, required: true })
  if (!botId.ok) return { envelope: failEnvelope(botId.error) }

  let current
  try {
    current = await readBotOf(rt, botId.value)
  } catch (error) {
    return { envelope: failEnvelope(botWriteFailure(error)) }
  }

  const next = { ...current }
  if (body?.name !== undefined) {
    const name = stringField(body, 'name', { max: MAX_NAME_LENGTH, required: true })
    if (!name.ok) return { envelope: failEnvelope(name.error) }
    const listed = await listBotsOf(rt)
    if (listed.bots.some((bot) => bot.id !== botId.value && bot.name === name.value.trim())) {
      return { envelope: failEnvelope(fail(ROUTE_ERROR.INVALID, `已经有叫「${name.value.trim()}」的 Bot 了`, { field: 'name' })) }
    }
    next.name = name.value.trim()
  }
  for (const field of ['role', 'persona', 'instructions']) {
    if (body?.[field] !== undefined) {
      const value = stringField(body, field, { max: MAX_TEXT })
      if (!value.ok) return { envelope: failEnvelope(value.error) }
      next[field] = value.value ?? ''
    }
  }
  if (body?.maxConcurrentTasks !== undefined) {
    const concurrency = readConcurrency(body)
    if (!concurrency.ok) return { envelope: failEnvelope(concurrency.error) }
    next.maxConcurrentTasks = concurrency.value
  }
  if (body?.isDefault !== undefined) next.isDefault = body.isDefault === true

  try {
    await writeBotOf(rt, botId.value, next)
  } catch (error) {
    return { envelope: failEnvelope(botWriteFailure(error)) }
  }
  return { envelope: okEnvelope({ botId: botId.value, bot: next }) }
}

/**
 * 删一个 Bot。
 *
 * **有在跑的任务就拒绝**：删掉之后那些任务的 `botId` 会指向一个不存在的 Bot
 * （孤儿任务，设计 §D.4 的删除顺序第 2 步）。要求先停任务，是让用户看见代价。
 *
 * @returns {Promise<object>}
 */
async function opDeleteBot(rt, body) {
  const botId = stringField(body, 'botId', { max: MAX_NAME_LENGTH, required: true })
  if (!botId.ok) return { envelope: failEnvelope(botId.error) }

  const root = rootOf(rt)
  let active = []
  try {
    active = await activeTasksOf(root, botId.value)
  } catch {
    active = []
  }
  if (active.length > 0) {
    return {
      envelope: failEnvelope(fail(
        ROUTE_ERROR.CONFLICT,
        `这个 Bot 还有 ${active.length} 条在跑的任务（${active[0].id}）：先把它们停掉或改派，再删它`,
        { activeTaskIds: active.map((task) => task.id) },
      )),
    }
  }

  try {
    const removed = await deleteBotOf(rt, botId.value)
    return { envelope: okEnvelope({ botId: botId.value, removed }) }
  } catch (error) {
    return { envelope: failEnvelope(botWriteFailure(error)) }
  }
}

/**
 * 读并发上限。**超范围不夹紧，直接拒绝** —— 夹紧会让用户以为"我设的 99 生效了"。
 *
 * @returns {{ ok: true, value: number } | { ok: false, error: object }}
 */
function readConcurrency(body) {
  const raw = body?.maxConcurrentTasks
  if (raw === undefined || raw === null) return { ok: true, value: DEFAULT_MAX_CONCURRENT }
  if (!Number.isInteger(raw) || raw < 1 || raw > HARD_CAP_CONCURRENT) {
    return {
      ok: false,
      error: fail(
        ROUTE_ERROR.INVALID,
        `并发上限必须是 ${1}–${HARD_CAP_CONCURRENT} 之间的整数（收到 ${JSON.stringify(raw)}）`,
        { field: 'maxConcurrentTasks' },
      ),
    }
  }
  return { ok: true, value: raw }
}

/** Bot 存储的异常 → 路由错误。 */
function botWriteFailure(error) {
  const code = error?.code
  if (code === 'bot-not-found') return fail(ROUTE_ERROR.NOT_FOUND, String(error?.message ?? '没有这个 Bot'))
  if (code === 'read-only') return fail(ROUTE_ERROR.READ_ONLY, String(error?.message ?? '本窗口没有写权'))
  if (code === 'invalid-bot') return fail(ROUTE_ERROR.INVALID, String(error?.message ?? 'Bot 的形状不合法'))
  return fail(ROUTE_ERROR.INTERNAL, String(error?.message ?? error))
}

// —— 存储适配：路由只通过 rt 拿能力（测试可以不带真目录） ——

const listBotsOf = (rt) => (typeof rt.listBots === 'function' ? rt.listBots() : { bots: [], skipped: [] })
const readBotOf = (rt, botId) => rt.readBot(botId)
const writeBotOf = (rt, botId, bot) => rt.writeBot(botId, bot)
const deleteBotOf = (rt, botId) => rt.deleteBot(botId)

// ---------------------------------------------------------------------------
// 业务：save-agent / delete-agent
// ---------------------------------------------------------------------------

/**
 * 新建成员，或改名 / 改配置（`agentId` 给了就是覆盖）。
 *
 * 要钉住的是"用户手填的四样东西"各自的**具体**拒绝理由，不是整批 `invalid`：
 *
 * | 字段 | 判据 | 出处 |
 * |---|---|---|
 * | `name` | `mentions.nameProblem(name, 活着的名字)`：保留词 / `@` / 反引号 / 换行 / 32 字 / 重名 | Task 8 |
 * | `capabilities[]` | `capabilities.isCapabilityId`：未知 id **点名**，并列出合法值 | Task 9 |
 * | `denyTools[]` | 非空字符串数组、去重 | 本模块 |
 * | `persona` | 字符串；空串允许（物化时由 Task 10 拒绝"没有身份的人"） | 本模块 |
 *
 * **排开自己**：`nameProblem` 对名册里已有的名字也会报重名���`nameKey` 归一之后"同一个
 * 名字重提"与"另一个拼法"无法区分），所以校验用的名册先滤掉**恰好一条**自己的名字 ——
 * 重存一个不改名的成员是日常操作。
 *
 * @returns {Promise<object>}
 */
async function opSaveAgent(rt, body) {
  const teamId = teamIdOf(body)
  if (!teamId.ok) return { envelope: failEnvelope(teamId.error) }
  const found = await readTeamOf(rt, teamId.value)
  if (!found.ok) return { envelope: failEnvelope(found.error) }
  const team = found.value

  // ① 编辑还是新建。
  let agentId = null
  if (body.agentId !== undefined) {
    const target = agentOf(team, body)
    if (!target.ok) return { envelope: failEnvelope(target.error) }
    if (!alive(target.record)) {
      return {
        envelope: failEnvelope(invalid(`成员 ${target.value} 已经离队，不能再编辑（用一个不同的名字新建它）`, 'agentId')),
      }
    }
    agentId = target.value
  }

  // ② 名字（排开自己）。
  const roster = namesInUse(team)
  if (agentId !== null) {
    const index = roster.indexOf(team.agents[agentId].name)
    if (index !== -1) roster.splice(index, 1)
  }
  const name = stringField(body, 'name', { required: true })
  if (!name.ok) return { envelope: failEnvelope(name.error) }
  const problem = nameProblem(name.value, roster)
  if (problem !== null) return { envelope: failEnvelope(invalid(problem, 'name')) }

  // ③ 能力：逐个点名。
  const capabilities = stringArrayField(body, 'capabilities', { max: 64 })
  if (!capabilities.ok) return { envelope: failEnvelope(capabilities.error) }
  const unknown = capabilities.value.filter((id) => !isCapabilityId(id))
  if (unknown.length > 0) {
    return {
      envelope: failEnvelope(invalid(
        `不认识的能力：${unknown.map((id) => describe(id)).join('、')}；可用的能力是 ${CAPABILITY_IDS.join(' / ')}`,
        'capabilities',
      )),
    }
  }

  // ★ 没传 capabilities 时给**全套能力**。
  //
  //   不这么做的话，新建出来的成员 `capabilities: []` → 一个能力工具都没有
  //   （连群聊的 team_post 之外的活都干不了），在界面上就是"它怎么什么都不会"。
  //   显式传了（哪怕是空数组）就照用户的来，不覆盖。
  const capabilitiesOrDefault = body.capabilities === undefined
    ? [...CAPABILITY_IDS]
    : capabilities.value

  // ④ 其余字段。
  const denyTools = stringArrayField(body, 'denyTools', { max: 200 })
  if (!denyTools.ok) return { envelope: failEnvelope(denyTools.error) }
  const skills = stringArrayField(body, 'skills', { max: 64 })
  if (!skills.ok) return { envelope: failEnvelope(skills.error) }
  const role = stringField(body, 'role', { max: MAX_NAME_LENGTH })
  if (!role.ok) return { envelope: failEnvelope(role.error) }
  const persona = stringField(body, 'persona')
  if (!persona.ok) return { envelope: failEnvelope(persona.error) }
  const model = modelField(body)
  if (!model.ok) return { envelope: failEnvelope(model.error) }
  const effort = effortField(body.reasoningEffort)
  if (!effort.ok) return { envelope: failEnvelope(effort.error) }

  const spec = {
    name: name.value,
    role: role.value,
    persona: persona.value,
    capabilities: capabilitiesOrDefault,
    denyTools: denyTools.value,
    skills: skills.value,
    model: model.value,
    reasoningEffort: effort.value,
  }

  // ⑤ 新建。`__addAgent` 自己再查一次重名（与上面是两道闸：上面给人话，这里防并发）。
  if (agentId === null) {
    const id = newAgentId()
    let created = null
    const written = await mutateOf(rt, teamId.value, (fresh) => {
      const leadId = typeof fresh.leadId === 'string' ? fresh.leadId : ''
      const hasLead = alive(fresh.agents?.[leadId])
      const added = __addAgent(fresh, { ...spec, id, isLead: !hasLead })
      if (added.ok !== true) {
        created = added.reason
        return false
      }
      // 团队没有领队时，第一个加入的成员就是领队（群逻辑 §8.2 需要它）。
      if (!hasLead) fresh.leadId = id
      return true
    })
    if (!written.ok) return { envelope: failEnvelope(written.error) }
    if (written.value !== true) {
      const message = created === 'name-taken'
        ? `这个名字刚刚被别的成员占用了（${describe(name.value)}），请换一个`
        : created === 'invalid-name'
          ? '成员名字不合法'
          : `成员没能加进名册（${created}）`
      return { envelope: failEnvelope(invalid(message, created === 'invalid-id' ? 'agentId' : 'name')) }
    }
    return { envelope: okEnvelope({ agentId: id, created: true }) }
  }

  // ⑥ 编辑：只写 body 里出现过的字段。
  const patch = {}
  for (const [field, value] of [
    ['name', spec.name],
    ['role', spec.role],
    ['persona', spec.persona],
    ['capabilities', spec.capabilities],
    ['denyTools', spec.denyTools],
    ['skills', spec.skills],
    ['model', spec.model],
    ['reasoningEffort', spec.reasoningEffort],
  ]) {
    if (body[field] !== undefined) patch[field] = value
  }
  const written = await mutateOf(rt, teamId.value, (fresh) => {
    const record = fresh.agents?.[agentId]
    if (record === undefined) throw Object.assign(new Error(`名册里没有成员 ${agentId}`), { code: 'team-not-found', status: 404 })
    Object.assign(record, patch)
  })
  if (!written.ok) return { envelope: failEnvelope(written.error) }
  return { envelope: okEnvelope({ agentId, created: false, changed: Object.keys(patch) }) }
}

/** `model`：`null` 或 `{ provider?, model? }`（两个非空字符串字段，不许多字段）。 */
function modelField(body) {
  if (body.model === undefined || body.model === null) return { ok: true, value: null }
  const value = body.model
  if (typeof value !== 'object' || Array.isArray(value)) {
    return refuse(invalid(`model 必须是 { provider, model } 或 null，收到 ${describe(value)}`, 'model'))
  }
  const out = {}
  for (const [key, item] of Object.entries(value)) {
    if (key !== 'provider' && key !== 'model') {
      return refuse(invalid(`model 只能有 provider / model 两个字段，收到 ${describe(key)}`, 'model'))
    }
    if (typeof item !== 'string' || item.trim() === '') {
      return refuse(invalid(`model.${key} 必须是非空字符串，收到 ${describe(item)}`, 'model'))
    }
    out[key] = item.trim()
  }
  return { ok: true, value: out }
}

/** `reasoningEffort`：`null` 或非空字符串。 */
function effortField(value) {
  if (value === undefined || value === null) return { ok: true, value: null }
  if (typeof value !== 'string' || value.trim() === '') {
    return refuse(invalid(`reasoningEffort 必须是非空字符串或 null，收到 ${describe(value)}`, 'reasoningEffort'))
  }
  return { ok: true, value: value.trim() }
}

/**
 * 删一个成员：状态转 `removed`（**不是**从名册里删掉）。
 *
 * 名册是历史（任务上还指着它、事件账本里还有它的发言）；`removed` 的成员不再占名字、
 * 不再被群唤醒、不再被调度器派活 —— 语义上就是"离队"，而历史还在。
 *
 * **不能删 Lead**：群逻辑的默认应答者就是它（admin-first），删掉之后用户不带 `@` 说话
 * 就会被拒（`lead-removed`）。P0 没有"换领队"的入口，所以直接拒绝并说清楚。
 *
 * @returns {Promise<object>}
 */
async function opDeleteAgent(rt, body) {
  const teamId = teamIdOf(body)
  if (!teamId.ok) return { envelope: failEnvelope(teamId.error) }
  const found = await readTeamOf(rt, teamId.value)
  if (!found.ok) return { envelope: failEnvelope(found.error) }
  const team = found.value
  const target = agentOf(team, body)
  if (!target.ok) return { envelope: failEnvelope(target.error) }
  if (target.value === team.leadId) {
    return {
      envelope: failEnvelope(invalid('不能删除领队（Lead）：群里的默认应答者就是它。要换人得先指定新的领队。', 'agentId')),
    }
  }
  if (!alive(target.record)) return { envelope: okEnvelope({ agentId: target.value, alreadyRemoved: true }) }
  const written = await mutateOf(rt, teamId.value, (fresh) => {
    const record = fresh.agents?.[target.value]
    if (record === undefined) return
    record.status = 'removed'
    // 离队的人不再"正在跑"。`stopping` 在 P0 恒为 false（Task 14 §7 P-1），这里仍然显式写
    // 一遍：它是"暂停"标记，而"离队"不是"暂停"。
    record.stopping = false
  })
  if (!written.ok) return { envelope: failEnvelope(written.error) }
  return { envelope: okEnvelope({ agentId: target.value, alreadyRemoved: false }) }
}

// ---------------------------------------------------------------------------
// 业务：halt / create-task / cancel-task
// ---------------------------------------------------------------------------

/**
 * 叫停一个团队。
 *
 * **只改团队级三个字段**（`phase` / `halted` / `haltReason`），**不改**任务与成员：
 *
 * - `stopping: true` 一旦写下就没有地方清回 `false`，那个成员会永久不可派（Task 14 §8-9）。
 *   `halt` 不是"暂停某成员"，是"这个团队不再接活"。
 * - 把任务批量改成 `cancelled` 会让用户丢掉"停之前干到哪了"。
 *
 * 幂等：已经 halted 再 halt 返回 `alreadyHalted: true`；**没给 reason 的第二次不抹掉第
 * 一次的理由**（理由是一条事实，不该被一次无参数的重复点击清空）。
 *
 * @returns {Promise<object>}
 */
async function opHalt(rt, body) {
  const teamId = teamIdOf(body)
  if (!teamId.ok) return { envelope: failEnvelope(teamId.error) }
  const found = await readTeamOf(rt, teamId.value)
  if (!found.ok) return { envelope: failEnvelope(found.error) }
  const team = found.value
  const reason = stringField(body, 'reason', { max: 500 })
  if (!reason.ok) return { envelope: failEnvelope(reason.error) }
  const alreadyHalted = team.halted === true || team.phase === 'halted'
  // ★ 与 `team_halt` 工具**同一份实现**（`tasks.js` 的 `haltTeam`，fix round 8 / I-3）。
  //   第一版这里只改三个字段、"别让用户丢掉干到哪了"—— 但那是**一半的 halt**：未完成的
  //   任务仍是 `in_progress`、`waiting` 的 work 永远停在账上，而 halt 之后对账再也不跑，
  //   没人替它们收尾。同一个动作从面板按和从模型按得到不同状态，是更难接受的事。
  const ledger = await (async () => {
    try {
      return typeof rt.db === 'function' ? await rt.db() : rt.db
    } catch {
      return null
    }
  })()
  let halted
  try {
    halted = await haltTeam({
      // 路由侧的写名册：`mutateOf` 已经处理了只读/冲突的判别式结果，这里让它在失败时抛出，
      // 由下面的 catch 统一成 `failEnvelope`。
      mutate: async (fn) => {
        const written = await mutateOf(rt, teamId.value, (fresh) => { fn(fresh) })
        if (!written.ok) throw Object.assign(new Error(String(written.error?.message ?? '写名册失败')), { routeError: written.error })
      },
      db: ledger,
      teamId: teamId.value,
      reason: reason.value,
      readTeam: (id) => readTeamOf(rt, id).then((found) => (found.ok ? found.value : null)),
      warn: typeof rt.warn === 'function' ? (line) => rt.warn(line) : undefined,
    })
  } catch (error) {
    // 只读窗口 / 冲突：沿用 `mutateOf` 给出的那条判别式错误（状态码与 reason 都不改）。
    if (error?.routeError !== undefined) return { envelope: failEnvelope(error.routeError) }
    throw error
  }
  return {
    envelope: okEnvelope({
      teamId: teamId.value,
      alreadyHalted,
      haltReason: reason.value,
      // 两条入口的返回值现在也是同一套事实（审查要求"两条入口行为一致"）。
      cancelled: halted.cancelled,
      worksStopped: halted.worksStopped,
    }),
  }
}

/**
 * 建一条任务。
 *
 * P0 **不建 work**：群派活会建 work；面板建的任务只是"记下来派给某人"，而调度器**只派
 * 有 work 的任务**（Task 14 §2.4 ①）。返回值里 `workId: null` 把这件事说清楚，而不是悄悄
 * 建一条没人投递的 work（那会让任务看起来"已派但没动"）。
 *
 * 依赖与环检测走 `tasks.js` / `__addTask` 的判据，不在路由层重写一份。
 *
 * @returns {Promise<object>}
 */
/**
 * 恢复一个被 `halt` 停掉的团队。
 *
 * 与 `halt` 对称：只改团队级三个字段（`phase` / `halted` / `haltReason`），
 * **不动**任务与成员。被 `halt` 取消的任务已经是终态，恢复不会让它们重新跑 ——
 * 要重跑就重新派活（这是有意的：静默复活一堆半截任务比"没恢复"更糟）。
 *
 * 幂等：没在 halted 的团队上调它返回 `alreadyRunning: true`，不报错。
 *
 * @returns {Promise<object>}
 */
async function opResume(rt, body) {
  const teamId = teamIdOf(body)
  if (!teamId.ok) return { envelope: failEnvelope(teamId.error) }

  let alreadyRunning = false
  try {
    await rt.mutateTeam(teamId.value, (team) => {
      const wasHalted = team.halted === true || team.phase === 'halted'
      alreadyRunning = !wasHalted
      if (!wasHalted) return
      team.halted = false
      team.haltReason = null
      team.phase = 'running'
    }, { readTeam: (id) => readTeamOf(rt, id).then((found) => (found.ok ? found.value : null)) })
  } catch (error) {
    if (error?.routeError !== undefined) return { envelope: failEnvelope(error.routeError) }
    throw error
  }

  return { envelope: okEnvelope({ teamId: teamId.value, alreadyRunning }) }
}

async function opCreateTask(rt, body) {
  const teamId = teamIdOf(body)
  if (!teamId.ok) return { envelope: failEnvelope(teamId.error) }
  const found = await readTeamOf(rt, teamId.value)
  if (!found.ok) return { envelope: failEnvelope(found.error) }
  const team = found.value
  if (team.halted === true || team.phase === 'halted') {
    return { envelope: failEnvelope(fail(ROUTE_ERROR.CONFLICT, `团队 ${team.id} 已经停止（halted），不再接受新任务`)) }
  }

  const subject = stringField(body, 'subject', { max: MAX_TEXT, required: true })
  if (!subject.ok) return { envelope: failEnvelope(subject.error) }
  const description = stringField(body, 'description')
  if (!description.ok) return { envelope: failEnvelope(description.error) }

  let assignee = null
  if (body.assignee !== undefined && body.assignee !== null) {
    const target = agentOf(team, body, 'assignee')
    if (!target.ok) return { envelope: failEnvelope(target.error) }
    if (!alive(target.record)) {
      return { envelope: failEnvelope(invalid(`成员 ${target.value} 已经离队，不能派活`, 'assignee')) }
    }
    assignee = target.value
  }

  const dependencies = stringArrayField(body, 'dependencies', { max: 200 })
  if (!dependencies.ok) return { envelope: failEnvelope(dependencies.error) }
  const badDependency = dependencies.value.find((id) => !isValidId(id, TASK_ID_PREFIX))
  if (badDependency !== undefined) {
    return { envelope: failEnvelope(invalid(`dependencies 里的任务 id 形状不合法：${describe(badDependency)}`, 'dependencies')) }
  }
  const missing = dependencies.value.find((id) => team.tasks?.[id] === undefined)
  if (missing !== undefined) {
    return { envelope: failEnvelope(invalid(`依赖的任务 ${missing} 不存在（新任务不能依赖一个还不存在的任务）`, 'dependencies')) }
  }

  let dispatchedBy = null
  if (body.dispatchedBy !== undefined && body.dispatchedBy !== null) {
    const target = agentOf(team, body, 'dispatchedBy')
    if (!target.ok) return { envelope: failEnvelope(target.error) }
    dispatchedBy = target.value
    if (assignee !== null && wouldCycle(team, dispatchedBy, assignee)) {
      return {
        envelope: failEnvelope(invalid(`${dispatchedBy} → ${assignee} 会绕成环（接活的人反过来派人给它），已拒绝`, 'dispatchedBy')),
      }
    }
  }

  const id = newTaskIdSafe(team)
  if (!id.ok) return { envelope: failEnvelope(id.error) }
  const written = await mutateOf(rt, teamId.value, (fresh) => {
    const added = __addTask(fresh, {
      id: id.value,
      subject: subject.value,
      description: description.value,
      assignee,
      dependencies: dependencies.value,
      dispatchedBy,
      createdAt: nowOf(rt),
    })
    if (added.ok !== true) {
      // `__addTask` 的两种拒绝都映射成 400：上面已各查过一次（悬空依赖、id 形状），走到这里
      // 说明名册在并发窗口里刚变 —— 同样是"你的这次请求不成立"，不是服务器故障。
      const field = added.reason === 'unknown-dependency' ? 'dependencies' : 'taskId'
      const message = added.reason === 'unknown-dependency'
        ? '依赖的任务不存在（名册刚被改过）'
        : `任务没能加进名册（${added.reason}）`
      throw Object.assign(new Error(message), { code: ROUTE_ERROR.INVALID, status: 400, field })
    }
    return true
  })
  if (!written.ok) {
    if (written.error.code === ROUTE_ERROR.INVALID) {
      return { envelope: failEnvelope(invalid(written.error.message, written.error.field ?? 'dependencies')) }
    }
    return { envelope: failEnvelope(written.error) }
  }
  return {
    envelope: okEnvelope({ teamId: teamId.value, taskId: id.value, status: 'pending', workId: null }),
  }
}

/**
 * 生成一个不与名册里现有任务相撞的任务 id。
 * @returns {{ ok: true, value: string } | { ok: false, error: object }}
 */
function newTaskIdSafe(team) {
  const taken = new Set(Object.keys(team?.tasks ?? {}))
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const id = newTaskId()
    if (!taken.has(id)) return { ok: true, value: id }
  }
  return refuse(fail(ROUTE_ERROR.INTERNAL, '连续 8 次生成的任务 id 都已存在'))
}

/**
 * 叫停一条任务：`pending / claimed / in_progress → cancelled`（规格 §6.2 的表）。
 *
 * 已经是终态 → `conflict`（409）并**不改写**：一条 `completed` 的活被面板"取消"，等于把
 * 用户的成果改写成"没做"。
 *
 * @returns {Promise<object>}
 */
async function opCancelTask(rt, body) {
  const teamId = teamIdOf(body)
  if (!teamId.ok) return { envelope: failEnvelope(teamId.error) }
  const found = await readTeamOf(rt, teamId.value)
  if (!found.ok) return { envelope: failEnvelope(found.error) }
  const team = found.value
  const taskId = taskIdOf(body)
  if (!taskId.ok) return { envelope: failEnvelope(taskId.error) }
  const task = team.tasks?.[taskId.value]
  if (task === undefined || task === null) {
    return {
      envelope: failEnvelope(fail(ROUTE_ERROR.NOT_FOUND, `团队里没有任务 ${taskId.value}`, { taskId: taskId.value })),
    }
  }
  if (TERMINAL_TASK_STATUS.has(task.status)) {
    return {
      envelope: failEnvelope(fail(ROUTE_ERROR.CONFLICT, `任务 ${taskId.value} 已经是终态「${task.status}」，不能再取消`, {
        taskId: taskId.value,
        state: task.status,
      })),
    }
  }
  const before = task.status
  const written = await mutateOf(rt, teamId.value, (fresh) => {
    const record = fresh.tasks?.[taskId.value]
    if (record === undefined) {
      throw Object.assign(new Error(`任务 ${taskId.value} 不见了`), { code: 'team-not-found', status: 404 })
    }
    if (TERMINAL_TASK_STATUS.has(record.status)) {
      throw Object.assign(new Error(`任务 ${taskId.value} 已经是终态「${record.status}」`), {
        code: ROUTE_ERROR.CONFLICT,
        status: 409,
      })
    }
    record.status = 'cancelled'
    record.updatedAt = nowOf(rt)
    return true
  })
  if (!written.ok) return { envelope: failEnvelope(written.error) }
  return { envelope: okEnvelope({ teamId: teamId.value, taskId: taskId.value, status: 'cancelled', from: before }) }
}

// ---------------------------------------------------------------------------
// 业务：send-user-message
// ---------------------------------------------------------------------------

/**
 * 人类在群输入框里说的话。**只经**本模块手里的那把群通道（Task 15 §9.0）。
 *
 * ### 幂等键必填
 *
 * Task 15 §9.2 第 3 条要求调用方**必须**给 `idempotencyKey`；本模块把它变成 HTTP 层的硬
 * 要求（缺了 400），因为不传键时 `onUserMessage` 退回"不去重"，而"500 之后客户端重试 →
 * 同一句话被回答两次"是这条路由最现实的故障。上限与 `group.js` 的 `MAX_TURN_KEY`（200）
 * 一致：**超长的键在那里会被静默当成"没给"**，所以这里先拒。
 *
 * ### 失败
 *
 * `reason → 状态码` 见 {@link MESSAGE_REFUSAL}，`notices` 原样回给用户（「这句话没人接」
 * 「团队已停」这类原因必须能显示出来，不能只给一个 `ok:false`）。
 *
 * @returns {Promise<object>}
 */
async function opSendUserMessage(rt, body) {
  const teamId = teamIdOf(body)
  if (!teamId.ok) return { envelope: failEnvelope(teamId.error) }
  if (body.text === undefined) return { envelope: failEnvelope(invalid('缺少 text（要发到群里的话）', 'text')) }
  if (typeof body.text !== 'string') {
    return { envelope: failEnvelope(invalid(`text 必须是字符串，收到 ${describe(body.text)}`, 'text')) }
  }
  const key = body.idempotencyKey
  if (typeof key !== 'string' || key.trim() === '') {
    return {
      envelope: failEnvelope(invalid('缺少 idempotencyKey：群消息必须带幂等键，重试时才不会把同一句话说两遍', 'idempotencyKey')),
    }
  }
  if (key.trim().length > MAX_TURN_KEY) {
    return {
      envelope: failEnvelope(invalid(`idempotencyKey 最长 ${MAX_TURN_KEY} 个字符（收到 ${key.trim().length} 个）`, 'idempotencyKey')),
    }
  }

  // **同一个键 + 不同的话 → 拒绝**（fix round 1 / M-1）。放在 `say` **之前**：一旦派出去，
  // 第二件事就已经建了任务/work，再"回滚"就晚了。
  const slot = slotOf(key.trim(), teamId.value)
  const stored = await slotOfTeam(rt, teamId.value, slot)
  if (stored !== null && stored.text !== body.text) {
    return {
      envelope: failEnvelope(fail(
        ROUTE_ERROR.CONFLICT,
        `这个幂等键（${describe(key.trim())}）已经用在了另一条群消息上：同键只能重发同一句话。`
        + '如果这是一条新的消息，请换一个 idempotencyKey（通常每次发送生成一个新的；只有重试时才复用）。',
        { status: 409, reason: 'idempotency-key-reused', field: 'idempotencyKey' },
      )),
    }
  }

  let result
  try {
    // 交给 `group.js` 的是**槽位键**（`sha256(key + teamId)` 的前缀，与内容无关）：同一个键
    // 永远落到同一个槽位，于是同键同内容照常回放；同键不同内容在上一步已经被拒。
    result = await channelOf(rt).say(teamId.value, body.text, { idempotencyKey: slot })
  } catch (error) {
    return { envelope: fromThrown(error) }
  }
  if (result !== null && typeof result === 'object' && result.ok === true) {
    return { envelope: okEnvelope({ ...result, replayed: result.replayed === true }) }
  }
  const reason = typeof result?.reason === 'string' ? result.reason : 'dispatch-failed'
  const shape = MESSAGE_REFUSAL[reason] ?? { code: ROUTE_ERROR.DISPATCH_FAILED, status: 500 }
  return {
    envelope: failEnvelope(fail(shape.code, messageForReason(reason, result), {
      status: shape.status,
      reason,
      notices: Array.isArray(result?.notices) ? result.notices : [],
      replayed: result?.replayed === true,
    })),
  }
}

/**
 * 幂等键 → **槽位**：`rt:` + `sha256(key + '\0' + teamId)` 的前 32 位十六进制。
 *
 * ## 为什么不能把用户的裸键直接交给 `group.js`（fix round 1 / M-1）
 *
 * `group.js` 的幂等表以**键**为索引、回放时**不看内容**：同一个键配一段完全不同的话，
 * 第二次会**静默回放第一次的结果**并回 `ok:true` —— 用户说了两件事，第二件被吃掉，而面板
 * 显示"已发送"。这是最坏的一类失败：**它看起来成功了**。
 *
 * ## 为什么槽位**不能**掺内容（第一版错在这里）
 *
 * 第一版把 `text` 也哈希进去了。结果同键不同内容落到**不同槽位**，`group.js` 把它当成一个
 * 全新的回合、**原样派出去** —— 第二件事不但没被吃掉，还被**执行**了（"同键只能重发同一句"
 * 于是形同虚设）。掺内容只能让"查得出内容不同"变成"查不出来"。
 *
 * 所以槽位只由**键 + 团队**决定：同一个键永远落在同一个格子里，格子里记着上一次的**原文**
 * （见 {@link slotOfTeam}），由路由层比内容、在派活之前决定"回放 / 拒绝 / 派发"。
 *
 * 团队也进哈希：不同团队里的同一个键是两条不同的消息（各自回放各自的）。
 *
 * 以 `rt:` 开头是**命名空间**：槽位键与"别人直接给 `onUserMessage` 的键"在名册里同一个表
 * （`team.seenTurns`），加前缀就不会互相撞。长度 `rt:` + 32 = 35 字符，远小于
 * `group.MAX_TURN_KEY`（200）—— 传输中被截断就会变成"没给键"，那是静默去重失效。
 *
 * 这里只依赖 `node:crypto`，不改 `group.js`（Task 15 的契约）。
 *
 * @param {string} key - 用户给的幂等键（已 trim、已校验长度）。
 * @param {string} teamId
 * @returns {string} 交给 `channel.say` 的槽位键。
 */
function slotOf(key, teamId) {
  const digest = createHash('sha256').update(`${key}\0${teamId}`, 'utf8').digest('hex')
  return `${SLOT_PREFIX}${digest.slice(0, SLOT_HEX)}`
}

/** 槽位键的命名空间（见 {@link slotOf}）。 */
const SLOT_PREFIX = 'rt:'
/** 槽位键取 sha256 的前多少个十六进制字符（128 bit）。 */
const SLOT_HEX = 32

/**
 * 从名册里读回这个团队里**这个槽位**上一次记下的内容。
 *
 * ## 谁能写 `seenTurns`、这条判据为什么可信
 *
 * `team.seenTurns[槽位键]` 是 `group.js` 的 `recordTurn` 在**一个成功回合**结束时写下的：
 * `{ at, result, tasks: Object.values(taskIds) }`。`tasks` 是**任务 id**（不是标题），任务本身
 * 在同一个名册里，所以它的 `subject` 就是当初派活写进去的**原文**（`__addTask({ subject: text })`）。
 * 拿一组的 `subject` 里出现最多的那个作为"槽位当时的内容"：广播给 N 个人时 N 条任务的
 * 标题本该完全一样，取众数对"手改过其中一条"是稳健的。
 *
 * ## 判定
 *
 * | 槽位里有什么 | 返回 | 路由层据此 |
 * |---|---|---|
 * | 没有 / 不是 `recordTurn` 的形状 | `null` | 派发 |
 * | 记录了任务，但一把都读不出标题 | `unknown` | 派发（证明不了是"另一句话"，不冤枉用户） |
 * | 标题众数 === 这次的话 | `{ text }` | 派发 → `group.js` 命中并回放（`replayed:true`） |
 * | 标题众数 !== 这次的话 | `{ text }` | **拒绝**（`idempotency-key-reused`） |
 *
 * 自从 `seenTurns` 的键改由 `group.js` 自己写之后，这里只会看到旧数据（更早的版本把裸键
 * 写进过表里），那时槽位键对不上，上面第一行就已经返回 `null` —— 旧数据不会把任何一条
 * **新**消息误判成"键复用"。
 *
 * 名册读不出来 → `null`（放行）：`group.js` 紧接着也会读名册，读不出来它自己会拒绝
 * （`team-not-found`），这里不必抢先报一个不同颜色的错。
 *
 * @param {object} rt
 * @param {string} teamId
 * @param {string} slot - {@link slotOf} 的输出。
 * @returns {Promise<{ text: string } | { text: null } | null>}
 */
async function slotOfTeam(rt, teamId, slot) {
  let team
  try {
    team = await rt.readTeam(teamId)
  } catch {
    return null
  }
  const table = team?.seenTurns
  if (table === null || typeof table !== 'object') return null
  const seen = Object.prototype.hasOwnProperty.call(table, slot) ? table[slot] : undefined
  if (seen === null || typeof seen !== 'object') return null
  const shaped = Object.hasOwn(seen, 'at') && seen.result !== null && typeof seen.result === 'object' && Array.isArray(seen.tasks)
  if (!shaped) return null
  const subjects = seen.tasks
    .map((taskId) => team?.tasks?.[taskId]?.subject)
    .filter((subject) => typeof subject === 'string')
  if (subjects.length === 0) return { text: null }
  return { text: modeOf(subjects) }
}

/** 一组字符串里出现最多的那个（并列时取先出现的）；空数组返回 `''`。 */
function modeOf(values) {
  const counts = new Map()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  let best = ''
  let bestCount = 0
  for (const [value, count] of counts) {
    if (count > bestCount) {
      best = value
      bestCount = count
    }
  }
  return best
}
/** 一个 `reason` 的中文整句（`notices` 里通常已经有更具体的一句，优先用它）。 */
function messageForReason(reason, result) {
  const first = Array.isArray(result?.notices)
    ? result.notices.find((notice) => typeof notice?.message === 'string' && notice.message !== '')
    : undefined
  if (first !== undefined) return first.message
  switch (reason) {
    case 'empty-text': return '这句话是空的，没有发出去'
    case 'text-too-long': return `这句话太长了（上限 ${MAX_TEXT} 个字符）`
    case 'team-not-found': return '找不到这个团队'
    case 'team-halted': return '团队已经停止，不再接受新的指令'
    case 'team-staged': return '团队还在计划审阅阶段，群里说的话暂时不会派给成员'
    case 'lead-removed': return '领队已经离队，请 @ 一个还活着的成员'
    case 'broadcast-empty': return '这句话没有活着的成员能收到（只有领队会看到）'
    case 'no-user-origin': return '装配错误：群通道没有拿到用户凭据（这是插件的 bug，请报告）'
    case 'dispatch-failed': return '这句话没有被任何人接走，可以带同一个幂等键重试'
    default: return `这句话没能发出去（${reason}）`
  }
}

/**
 * 这个 rt 的群通道：已经造过就复用，否则造一把并记住（一个 rt 一把）。
 * @param {object} rt
 * @returns {object}
 */
function channelOf(rt) {
  const existing = CHANNELS.get(rt)
  if (existing !== undefined) return existing
  const channel = createGroupChannel(rt)
  CHANNELS.set(rt, channel)
  return channel
}

// ---------------------------------------------------------------------------
// 装配自检
// ---------------------------------------------------------------------------

/**
 * 304 响应允许带的头：去掉一切描述"这条响应的内容"的字段（见 `respond` 的注释）。
 *
 * 头名按小写比较（`node:http` 给的是小写，但手搓的判决里可能不是）。
 *
 * @param {Record<string, string> | undefined} headers - 原判决的头。
 * @returns {Record<string, string>}
 */
function headersFor304(headers) {
  const out = {}
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (REPRESENTATION_HEADERS.has(name.toLowerCase())) continue
    out[name] = value
  }
  return out
}

/** 304 上必须丢掉的头（RFC 9110 §15.4.5）。 */
const REPRESENTATION_HEADERS = new Set(['content-type', 'content-length', 'content-encoding', 'content-range'])

/**
 * 检查 `rt` 是否具备本模块要的全部能力，缺什么就点名（**只查形状，不调用任何函数**）。
 *
 * 装配层（Task 18）可以把它当成启动期的一行自检：少了 `listTeams` 的 rt 会让"团队列表"
 * 永远 500，而那条 500 的 `message` 是"服务内部错误"—— 看不出是装配问题。
 *
 * `ctx.get` 缺失不作硬性失败：它的缺席会让本模块的每个请求都回 503（这正是要的），自检
 * 只负责把"为什么"提前说出来。
 *
 * ## 哪些算 `missing`、为什么（fix round 1 / M-4）
 *
 * `missing` 只收**每个请求都会用到**的东西：`readTeam` / `mutateTeam` / `listTeams` 与
 * 数据根目录。`writeTeam` **不在其中**：它只被 `create-team` 用，而 `create-team` 自带
 * 守卫 —— `typeof rt.writeTeam === 'function'` 不成立时直接回 `internal`（"rt 没有
 * writeTeam，create-team 不可用"），**不抛**、也不影响其他 8 个 op。
 *
 * 上一版把 `writeTeam` 列成 `missing`，后果是：一个只读诊断用的 rt（只要快照与列表）会被
 * 自检判成 `ok:false`，装配层若按 `ok` 决定"要不要装路由"，就会**整条路由都不挂** ——
 * 面板连快照都没有。那是把一个 op 的缺件放大成整个功能不可用。`ok` 的语义因此收紧成
 * "任一请求都不会因为缺件而 500"。
 *
 * @param {object} rt
 * @returns {{ ok: boolean, missing: string[], warnings: string[] }}
 */
export function checkRuntime(rt) {
  const missing = []
  const warnings = []
  if (rt === null || typeof rt !== 'object') return { ok: false, missing: ['rt（必须是一个对象）'], warnings }
  for (const name of ['readTeam', 'mutateTeam', 'listTeams']) {
    if (typeof rt[name] !== 'function') missing.push(name)
  }
  if (rootOf(rt) === '' && typeof rt.dataRoot !== 'function') missing.push('root | dataRoot()')
  if (typeof rt.writeTeam !== 'function') {
    warnings.push('rt.writeTeam 缺失：只有 create-team 不可用（其余 8 个 op 不受影响），自检不把它算作 ok:false')
  }
  if (typeof rt.ctx?.get !== 'function' && typeof rt.get !== 'function') {
    warnings.push('ctx.get 缺失：每个请求都会回 503（鉴权服务取不到 —— 这是正确的 fail-closed）')
  }
  if (rt.db === undefined || rt.db === null) warnings.push('rt.db 缺失：快照的 unread 会一直是 null（Task 16 §9.1）')
  if (rt.scheduler === undefined || rt.scheduler === null) {
    warnings.push('rt.scheduler 缺失：写操作不会触发调度（面板建的任务会停在 pending）')
  }
  return { ok: missing.length === 0, missing, warnings }
}

// ---------------------------------------------------------------------------
// 路由
// ---------------------------------------------------------------------------

/**
 * 建一套路由（装配层只调一次）。
 *
 * `rt` 上要用的东西：
 *
 * | 字段 | 必需 | 用途 |
 * |---|---|---|
 * | `ctx.get('connection')` | **是** | 鉴权栅栏。取不到 → 每个请求 503 |
 * | `ctx.get('agents')` | 否 | 快照的活体补丁（`snapshot.js` 自己会取） |
 * | `root` | 是 | 数据根目录（写权与 `writeTeam` 都读它） |
 * | `readTeam` / `mutateTeam` / `listTeams` | 是 | 名册 |
 * | `writeTeam` | 是（create-team 用） | 新建团队 |
 * | `scheduler` | 否 | `kick({ teamId })` / `kickAgent(teamId, agentId)`，**只发起不等待** |
 * | `warn` | 否 | 告警落点（缺省静默） |
 * | `now` | 否 | 时钟（测试接缝） |
 * | `isHeld` | 否 | 写权判据（缺省 `state/lock.js` 的 `isHeld(root)`） |
 *
 * @param {object} rt
 * @returns {{ handle: Function, respond: Function, __state: Function }}
 */
export function createRoutes(rt) {
  if (rt === null || typeof rt !== 'object') throw new TypeError('createRoutes 需要 rt 对象')

  /**
   * 一次请求的完整判决 —— **唯一的判定处**。
   *
   * @param {string} op - {@link OP} 之一。
   * @param {unknown} body - 原始字符串 / 已解析对象 / {@link TOO_LARGE}。
   * @param {object} req - 宿主 `IncomingMessage`（**只**用 `method` / `headers` / `url`）。
   * @returns {Promise<object>} 见模块注释 §1 的 {@link Decision}
   */
  async function handle(op, body, req) {
    // ① 鉴权栅栏 —— **已按用户裁定移除**（与 `vyra-xianyu-delivery` 的 rpc 一致）。
    //
    //    ⚠️ 为什么去掉（真机实测，2026-12-03）：宿主 Web 界面在 Electron 里跑在
    //    `dsh-app://app` 这个**自定义协议**下，页面发出的 `/api/agent-team/*` 请求**不带**
    //    `connection.requestRejection` 认的凭据，于是栅栏一律回 401；宿主兜底路由再把它变成
    //    纯文本 `not found`，面板看到的就是「HTTP 404 返回的是纯文本而不是 JSON」——
    //    而磁盘上 `bots/` 明明有数据。同一个宿主里 `vyra-xianyu-delivery` 没有这道栅栏，
    //    它的 `/api/xianyu-delivery/rpc` 直接回 200，面板一切正常。
    //
    //    代价（已向用户确认过）：本机任何进程都能访问这几个接口。**写权保护仍在** ——
    //    见 ④，写 op 依旧要求 `state.lock` 在本进程手里（只读窗口一律拒绝），
    //    所以"另一个 DSH 窗口正在用"时数据仍不会被并发写坏。
    //
    //    保留 `gate()` 函数本身与其用例：将来要恢复鉴权，把下面两行换回来即可。
    //    `const gated = gate(rt, req)` / `if (!gated.ok) return { envelope: failEnvelope(gated.error) }`
    void gate
    void req

    // ② op。
    if (typeof op !== 'string' || !OP.includes(op)) {
      return { envelope: failEnvelope(fail(ROUTE_ERROR.UNKNOWN_OP, `未知操作 ${describe(op)}；可用的是 ${OP.join(' / ')}`)) }
    }

    // ③ body。
    const parsed = readBody(body)
    if (!parsed.ok) return { envelope: failEnvelope(parsed.error) }
    const payload = parsed.value

    // ④ 写权：只读窗口下，写请求在**参数校验之前**就被拒绝。
    if (!READ_OPS.has(op)) {
      const writableNow = await writable(rt)
      if (!writableNow.ok) return { envelope: failEnvelope(writableNow.error) }
    }

    // ⑤ 共同参数：除 list-teams / create-team 之外都要 teamId，先查一次形状。
    if (!TEAMLESS_OPS.has(op)) {
      const teamId = teamIdOf(payload)
      if (!teamId.ok) return { envelope: failEnvelope(teamId.error) }
    }

    // ⑥ 业务。
    try {
      let answer
      switch (op) {
        case 'snapshot': return await opSnapshot(rt, payload, req)
        case 'list-teams': answer = await opListTeams(rt, payload); break
        case 'create-team': answer = await opCreateTeam(rt, payload); break
        case 'claim-team': answer = await opClaimTeam(rt, payload); break
        case 'release-team': answer = await opReleaseTeam(rt, payload); break
        case 'create-bot': answer = await opCreateBot(rt, payload); break
        case 'save-bot': answer = await opSaveBot(rt, payload); break
        case 'delete-bot': answer = await opDeleteBot(rt, payload); break
        case 'save-agent': answer = await opSaveAgent(rt, payload); break
        case 'delete-agent': answer = await opDeleteAgent(rt, payload); break
        case 'halt': answer = await opHalt(rt, payload); break
        case 'resume': answer = await opResume(rt, payload); break
        case 'create-task': answer = await opCreateTask(rt, payload); break
        case 'cancel-task': answer = await opCancelTask(rt, payload); break
        case 'send-user-message': answer = await opSendUserMessage(rt, payload); break
        default: return { envelope: failEnvelope(fail(ROUTE_ERROR.UNKNOWN_OP, `未知操作 ${describe(op)}`)) }
      }
      // 落盘成功之后**只发起** kick（Task 14 §8）：`kick` 返回的 promise 被刻意丢弃。
      const envelope = answer?.envelope
      if (envelope?.ok === true && KICK_AFTER.has(op)) kick(rt, payload.teamId ?? envelope.value?.teamId)
      return answer
    } catch (error) {
      if (typeof rt.warn === 'function') rt.warn(`agent-team: ${op} 失败：${String(error?.message ?? error)}`)
      return { envelope: fromThrown(error) }
    }
  }

  /**
   * 判决 → HTTP 形状 `{ status, headers, body }`。
   *
   * **304 是本函数唯一会写空 body 的分支**（RFC 9110 §15.4.5），调用方不需要记得"304 别写
   * body"。快照成功时把 `handle` 已经算好的 body 原样带出去（再 `stringify` 一遍会让 ETag
   * 与 body 有两处来源，迟早对不上）。
   *
   * **304 上不该带表示（representation）的元数据**（fix round 1 / M-5，RFC 9110 §15.4.5：
   * "生成 304 响应的服务器 MUST NOT 生成除…之外的消息内容"）：`Content-Type`、
   * `Content-Length`、`Content-Encoding`、`Content-Range` 一律**去掉** —— 这条响应没有
   * 内容，说它是 JSON、或给出一个属于 200 那次的长度，会让中间层/客户端按错误的前提缓存。
   * 保留的是 `ETag` 与 `Cache-Control`（§15.4.5 明确允许并要求前者）。
   *
   * @param {object} answer - {@link handle} 的返回值。
   * @param {object} [req]
   * @returns {{ status: number, headers: Record<string, string>, body: string }}
   */
  function respond(answer, req) {
    void req
    if (answer !== null && typeof answer === 'object' && typeof answer.status === 'number') {
      if (answer.status === 304) return { status: 304, headers: headersFor304(answer.headers), body: '' }
      return { status: answer.status, headers: { ...(answer.headers ?? {}) }, body: String(answer.body ?? '') }
    }
    const envelope = answer?.envelope ?? answer
    const status = envelope?.ok === true ? 200 : (envelope?.error?.status ?? 500)
    return {
      status,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      body: JSON.stringify(envelope),
    }
  }

  /** 只读诊断：群通道造了没有（不含凭据本身）。 */
  const __state = () => ({ channelOpened: CHANNELS.has(rt) })

  // 装配即造通道：正常装配只调一次 `createRoutes`，所以这正好是"一把通道"。同一个 rt 第二次
  // `createRoutes` 会走到 `channelOf` 的复用分支，**不**再造（fix round 1：M-1 与"一把通道"
  // 是同一件事的两面 —— 多造一把通道就多一个能冒充用户的人）。
  channelOf(rt)

  return { handle, respond, __state }
}

/**
 * 首次启动时建一个最小团队（一个 Lead、空任务板），让面板第一屏有东西可看。
 *
 * **幂等**：已经有任何团队就原样返回，什么都不写。**只建一次**：判据是 `listTeams()`
 * 为空，不是"读不到就建"——`listTeams` 抛错时**不建**（那时我们并不知道目录里有什么，
 * 见模块头对 `broken-json` 的纪律：读不出来不等于没有）。
 *
 * 团队形状与 `create-team` **完全一致**（同一个 `emptyTeam` + `__addAgent` + `LEAD_PERSONA`），
 * 免得引导出来的团队和被用户手点出来的长得不一样。
 *
 * @param {object} rt - 运行时（只要 `listTeams` / `writeTeam`）。
 * @param {{ name?: string }} [options]
 * @returns {Promise<{ created: boolean, teamId?: string, leadId?: string, reason?: string }>}
 */
export async function ensureSeedTeam(rt, options = {}) {
  if (rt === null || typeof rt !== 'object') return { created: false, reason: 'no-rt' }
  if (typeof rt.listTeams !== 'function' || typeof rt.writeTeam !== 'function') {
    return { created: false, reason: 'no-io' }
  }
  let listed
  try {
    listed = await rt.listTeams()
  } catch (error) {
    return { created: false, reason: `list-failed: ${String(error?.message ?? error)}` }
  }
  const known = Array.isArray(listed?.teams) ? listed.teams : []
  if (known.length > 0) return { created: false, reason: 'exists' }

  const name = typeof options.name === 'string' && options.name.trim() !== '' ? options.name.trim() : '默认团队'
  const taken = new Set(known.map((team) => team.id))
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const teamId = newTeamId()
    if (taken.has(teamId)) continue
    const leadId = newAgentId()
    const team = emptyTeam({
      id: teamId,
      name,
      leadId,
      workspaceId: 'default',
      createdAt: nowOf(rt),
    })
    team.phase = 'running'
    const added = __addAgent(team, { id: leadId, name: 'Lead', role: '队长', isLead: true, persona: LEAD_PERSONA })
    if (added.ok !== true) return { created: false, reason: 'lead-refused' }
    try {
      await rt.writeTeam(teamId, team)
    } catch (error) {
      return { created: false, reason: `write-failed: ${String(error?.message ?? error)}` }
    }
    return { created: true, teamId, leadId }
  }
  return { created: false, reason: 'id-collision' }
}

/**
 * 建一支团队，**给 `team_lead` 用**（会话里说"建个团队"时走这里）。
 *
 * ## 为什么不复用 `opCreateTeam`
 *
 * `opCreateTeam` 是**路由**：它接收 HTTP body、把错误包成信封、还要过鉴权与写权门禁。
 * `team_lead` 已经在工具层做过这些判断（它在一次工具调用里），需要的是"给我一支新团队"，
 * 不是"帮我解析一个 HTTP 请求"。所以这里把**建团队那一段**单独抽出来，两边共用：
 * `opCreateTeam` 也调它 —— 这样"面板上建的团队"和"会话里建的团队"**逐字段相同**
 * （同一个 `emptyTeam` + `__addAgent` + `LEAD_PERSONA`），不会长出两种形状。
 *
 * @param {object} rt
 * @param {{ name?: string, workspaceId?: string }} [request]
 * @returns {Promise<{ ok: true, teamId: string, leadId: string, name: string, workspaceId: string, nameDuplicate: boolean }
 *   | { ok: false, code: string, message: string }>}
 */
export async function createTeamForClaim(rt, request = {}) {
  if (typeof rt?.writeTeam !== 'function') {
    return { ok: false, code: ROUTE_ERROR.INTERNAL, message: 'rt 没有 writeTeam：建不了团队' }
  }
  let existing
  try {
    existing = await rt.listTeams()
  } catch (error) {
    return { ok: false, code: ROUTE_ERROR.INTERNAL, message: `读不到团队列表：${String(error?.message ?? error)}` }
  }
  const known = Array.isArray(existing?.teams) ? existing.teams : []
  const taken = new Set(known.map((team) => team.id))
  const wanted = typeof request?.name === 'string' && request.name.trim() !== '' ? request.name.trim() : ''
  // 没给名字就起一个能看懂的：`团队 3`（取"现有团队数 + 1"，撞了就顺延）。
  let name = wanted === '' ? defaultTeamName(known) : wanted
  const nameDuplicate = wanted !== '' && known.some((team) => team.name === name)
  const workspaceId = typeof request?.workspaceId === 'string' && request.workspaceId.trim() !== ''
    ? request.workspaceId.trim()
    : 'default'

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const teamId = newTeamId()
    if (taken.has(teamId)) continue
    const leadId = newAgentId()
    const team = emptyTeam({ id: teamId, name, leadId, workspaceId, createdAt: nowOf(rt) })
    team.phase = 'running'
    const added = __addAgent(team, { id: leadId, name: 'Lead', role: '队长', isLead: true, persona: LEAD_PERSONA })
    if (added.ok !== true) {
      return { ok: false, code: ROUTE_ERROR.INTERNAL, message: '建团队时领队没能加进名册' }
    }
    try {
      await rt.writeTeam(teamId, team)
    } catch (error) {
      return { ok: false, code: (error?.code === 'read-only' ? ROUTE_ERROR.READ_ONLY : ROUTE_ERROR.INTERNAL), message: String(error?.message ?? error) }
    }
    return { ok: true, teamId, leadId, name, workspaceId, nameDuplicate }
  }
  return { ok: false, code: ROUTE_ERROR.INTERNAL, message: '连续 8 次生成的团队 id 都已存在，请清理数据目录后再试' }
}

/**
 * 默认团队名：`团队 N`，N 从"现有数量 + 1"起，撞名就 +1。
 *
 * @param {Array<{ name?: unknown }>} known
 * @returns {string}
 */
function defaultTeamName(known) {
  const taken = new Set(known.map((team) => (typeof team?.name === 'string' ? team.name : '')))
  for (let n = known.length + 1; n < known.length + 100; n += 1) {
    const candidate = `团队 ${n}`
    if (!taken.has(candidate)) return candidate
  }
  return `团队 ${Date.now().toString(36)}`
}

/** `rt` → 已经建好的路由（`registerRoutes` 重复调用时复用，**不**再走一遍装配）。 */
const ROUTES = new WeakMap()

// ---------------------------------------------------------------------------
// 注册
// ---------------------------------------------------------------------------

/**
 * 把两条路由挂到宿主 Web 服务器上。
 *
 * **为什么必须 `ctx.inject(['webServer'], …)` 而不是 `ctx.get('webServer')`**（`[AM]`
 * `index.js:71-91` 的原话）：`webServer` 在它自己的 init 里绑端口，本插件完全可能先
 * `apply`；此刻 `ctx.get('webServer')` 是 `undefined`，**如果当场判定"没有服务、不注册"
 * 就返回**，那么进程余下的全部时间里面板都没有端点 —— 它的第一次 RPC 会落到 Connection
 * 的前缀路由上，拿回一个 "not found" 而不是 JSON。`inject` 的语义是"现在就试、服务出现
 * 时再试一次"，正好是这里要的。
 *
 * 注册的**只有两条**路由：
 *
 * | 方法 | 路径 | op |
 * |---|---|---|
 * | GET / HEAD | `/api/agent-team/snapshot` | `snapshot`（带 ETag / 304） |
 * | POST | `/api/agent-team/<op>` | 其余 op（`snapshot` 也可以 POST，只是没有 304） |
 *
 * 两条路由共用同一个 {@link createRoutes}：**一切判定都在那里**，注册只做"读 body →
 * 写响应"。注销交给 `owner.effect` 的 disposer。
 *
 * @param {object} ctx - Cordis 插件上下文。
 * @param {object} rt - 运行时。
 * @returns {void}
 */
export function registerRoutes(ctx, rt) {
  let routes = ROUTES.get(rt)
  if (routes === undefined) {
    routes = createRoutes(rt)
    ROUTES.set(rt, routes)
  }
  let off = null
  // ★ 诊断（真机排查用）：`ctx.inject` 的回调要等 `webServer` 服务就绪才会跑。它**没跑**时
  //   路由一条都不存在，宿主对 `/api/agent-team/*` 回的是兜底纯文本 `not found` ——
  //   面板看到「HTTP 404 返回的是纯文本而不是 JSON」，而磁盘上明明有 Bot。
  //   这一行让"回调没跑"与"注册失败"在日志里分得开。
  const trace = (message, error) => {
    try {
      if (error === undefined) console.info(`[dsh-vyra-agent-team] ${message}`)
      else console.warn(`[dsh-vyra-agent-team] ${message}`, error?.message ?? error)
    } catch {
      // console 不可用就算了：诊断不该反过来影响装配。
    }
  }
  trace('路由：等待 webServer 服务')
  ctx.inject(['webServer'], (owner) => {
    trace('路由：webServer 就绪，开始注册')
    // Cordis 在服务重装时会再次调用这个回调；先把上一份摘掉，再挂新的。
    if (off !== null) {
      off()
      off = null
    }
    owner.effect(() => {
      /**
       * **每个 op 一条 `exact` 路由**，不是一条前缀统吃。
       *
       * 宿主 `dsh-host-webserver` 的 `match(pathname)` 是：
       * ```js
       * const exact = this.exact.get(pathname)          // Map 全等
       * for (const [prefix, route] of this.prefixes) {   // pathname === prefix || startsWith(prefix + '/')
       * ```
       * 所以 `exact` 只认**完全相等**的路径。之前把 `ROUTE_PATH`（`/api/agent-team/`，带结尾斜杠）
       * 当 exact 挂上去，`POST /api/agent-team/list-teams` 在 exact 表里查不到、在 prefix 表里
       * 也没有 —— 宿主直接回兜底 404（纯文本 `not found`），面板看到的就是
       * 「HTTP 404 返回的不是 JSON：not found」（真机实测，2026-12-02）。
       *
       * 快照的两条路径同理：`/snapshot` 是 exact；`/snapshot/<teamId>` 用 prefix，且前缀必须是
       * **不带结尾斜杠**的 `SNAPSHOT_PATH` —— 宿主拼的是 `${prefix}/`，带斜杠会拼成 `//`。
       */
      const disposers = []
      for (const op of OP) {
        // ★ 单条失败**不中断**其余 op：`webServer.register` 对重复 `(kind, path)` 会抛
        //   （宿主契约原文："Duplicate (kind, path) throws"）。插件被宿主重装、或上一份路由
        //   还没被摘掉时，这里会抛 —— 以前整批停在第 2 条，结果**一条都没挂上**，
        //   面板对所有 op 看到兜底 404。现在逐条 try，能挂几条挂几条，并在日志里点名哪条失败。
        try {
          disposers.push(owner.webServer.register({
            kind: 'exact',
            path: `${ROUTE_PREFIX}${op}`,
            handler: (req, res) => serve(routes, op, req, res),
          }))
        } catch (error) {
          trace(`路由注册失败：${ROUTE_PREFIX}${op}`, error)
        }
      }
      trace(`路由已注册 ${disposers.length}/${OP.length} 条`)
      // 路径式快照：`/api/agent-team/snapshot/<teamId>`。
      //
      // 前缀**必须不带**结尾斜杠：宿主 `match()` 的判据是
      // `pathname === prefix || pathname.startsWith(`${prefix}/`)`，它自己会补一个 `/`。
      // 注册成 `/api/agent-team/snapshot/` 时它拼出的是 `…/snapshot//`，于是
      // `GET /api/agent-team/snapshot/t_x` **永远匹配不上**、直接落兜底 404 —— 真机实测
      // （2026-12-02）。exact 表里没有这条（那是 `/snapshot` 本身），所以只能走前缀。
      try {
        disposers.push(owner.webServer.register({
          kind: 'prefix',
          path: SNAPSHOT_OF_REGISTER_PREFIX,
          handler: (req, res) => serve(routes, 'snapshot', req, res, teamIdFromSnapshotPath(req?.url)),
        }))
      } catch (error) {
        // 同上：重复注册会抛，不能让它把前面挂好的 op 一起废掉。
        trace(`路由注册失败：${SNAPSHOT_OF_REGISTER_PREFIX}`, error)
      }
      const dispose = () => {
        off = null
        for (const remove of disposers) if (typeof remove === 'function') remove()
      }
      off = dispose
      return dispose
    }, 'agent-team: http routes')
  })
}

/**
 * `/api/agent-team/snapshot/<teamId>` 的团队 id；形状不对或路径不匹配 → `undefined`（于是
 * 路由回 `invalid`，且**不会**去读盘）。
 *
 * **两种写法都认**（`/snapshot/t_x` 与 `/snapshot//t_x`）：宿主 `match()` 用
 * `pathname.startsWith(`${prefix}/`)` 判前缀，前缀带不带结尾斜杠会决定它拼出几个斜杠；
 * 注册时用不带斜杠的那份，但解析这里不该因为多一个斜杠就把合法请求判成 `invalid`。
 *
 * @param {string} url - 请求行里的路径（可能带 `?query`）。
 * @returns {string | undefined}
 */
function teamIdFromSnapshotPath(url) {
  const path = String(url ?? '')
  const cut = path.indexOf('?')
  const pathname = cut === -1 ? path : path.slice(0, cut)
  if (!pathname.startsWith(SNAPSHOT_PATH)) return undefined
  const rest = pathname.slice(SNAPSHOT_PATH.length)
  // 去掉开头的一个或多个 `/`：`/snapshot/t_x` 与 `/snapshot//t_x` 都成立。
  const teamId = rest.replace(/^\/+/u, '')
  return TEAM_ID_IN_PATH.test(teamId) ? teamId : undefined
}

/**
 * 一条路由的完整处理：读 body → `handle` → 写响应。
 *
 * 读 body 时**先量上限**：超过 {@link MAX_BODY_BYTES} 立刻不再缓存，但继续把流读完
 * （keep-alive 连接上剩下的字节否则会被当成下一条请求的开头），然后交给 `handle` 的
 * {@link TOO_LARGE} 分支回 413。
 *
 * @param {object} routes - {@link createRoutes} 的返回值。
 * @param {string} op
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @returns {Promise<void>}
 */
async function serve(routes, op, req, res, teamId) {
  let answer
  try {
    // 路径式的团队 id **覆盖** body 里的 `teamId`：路径是 URL 的一部分，它才是那条请求的
    // 身份（body 为空时尤其明显 —— `GET /snapshot/<id>` 没有 body）。
    const body = teamId === undefined ? await readRaw(req) : { teamId }
    answer = await routes.handle(op, body, req)
  } catch (error) {
    // `handle` 内部已经兜过一层；走到这里说明连信封都没拼出来 —— 仍然是一个 500，不是断开。
    void error
    answer = {
      envelope: { ok: false, error: { code: ROUTE_ERROR.INTERNAL, message: '服务内部错误：详情见宿主日志', status: 500 } },
    }
  }
  const { status, headers, body } = routes.respond(answer, req)
  res.writeHead(status, headers)
  res.end(body)
}

/**
 * 把请求体读成一个有上限的字符串；超限返回 {@link TOO_LARGE}。
 * @param {object} req
 * @returns {Promise<string | object>}
 */
async function readRaw(req) {
  const chunks = []
  let size = 0
  let overflow = false
  for await (const chunk of req) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += part.length
    if (overflow) continue
    if (size > MAX_BODY_BYTES) {
      overflow = true
      chunks.length = 0
      continue
    }
    chunks.push(part)
  }
  return overflow ? TOO_LARGE : Buffer.concat(chunks).toString('utf8')
}

// 导出读函数，让测试能在不构造 1 MB 字符串的前提下断言边界值。
export { readBody as __readBody, depthOf as __depthOf }
