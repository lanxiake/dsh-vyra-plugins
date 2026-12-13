/**
 * 客户端的**数据通道**：轮询快照（ETag / 304 / `stillPublished` 守卫）+ 写操作（`call`）。
 *
 * 这一层是**纯逻辑**：不 import 任何 DOM、不读 `window`、不 import 本插件的任何服务端模块
 * （`client.js` 是浏览器里的经典脚本，没有打包步骤，一个 `import '../web-routes.js'` 在线上
 * 就是一次 404）。所有与外界打交道的东西都从参数进来：`fetchImpl`、`setTimer`、`clearTimer`。
 * 所以 `test/client-data.test.mjs` 能用一台脚本化的假服务器把整个循环跑一遍。
 *
 * ## 1. 为什么是轮询而不是推送
 *
 * 服务端（Task 17）只提供两样东西：`GET /api/agent-team/snapshot/<teamId>`（带 ETag）与
 * `POST /api/agent-team/<op>`。没有 WebSocket / SSE。`[AM]` 的面板是"操作后重载 + 窗口聚焦
 * 重载"，别的窗口改了东西这个面板永远不知道 —— 本模块补上那个缺口（规格 §10.4）。
 *
 * ## 2. 拉取循环（照 `[AT]` `activity-monitor.js:170-307` 的形状，重写而不是搬）
 *
 * ```
 * tick()
 *   tag = stillPublished() ? published.tag : undefined     ← 守卫的第一半：只拿"还在屏幕上"的 tag
 *   GET snapshot/<teamId>  { if-none-match: tag }
 *   304 && 请求时带过 tag：
 *       stillPublished() ? 什么都不做（304 就是数据） : 丢弃（stale-304）
 *   200：解析 → schema 不认识就拒 → publish
 *   finally：排下一次（按热/冷档位）
 * ```
 *
 * ### `stillPublished()` 守卫是规格 §10.4 点名"最容易被漏"的那个竞态
 *
 * 时间线（两个写者：轮询循环、以及"一次写成功后立刻重读"的 `bump()`）：
 *
 * ```
 * t0  面板显示 tag="one"
 * t1  轮询发条件请求  if-none-match: "one"          ← 它在为"one"做条件
 * t2  bump() 拿到 tag="two" 并 publish()            ← 屏幕上已经是 "two"
 * t3  轮询的 304 到了："自 one 以来没变"            ← 真话，但已经过期
 * ```
 *
 * 少了这道守卫，t3 的 304 会被当成"当前内容有效"，而当前内容根本不是它验证过的那一份。
 * 对 304 来说这**看起来没事**（什么都不做），真正的问题是：**同一个 200 也会这样出错**。
 * 一个在 t1 发出、在 t2 之后才到的 200 描述的是 t1 那一刻的世界，它会把 t2 的新快照盖回旧
 * 状态 —— 面板闪回、ETag 倒退，下一次条件请求又对着一个过期 tag 做条件。所以守卫的判据只有
 * 一条：**请求带上 tag `T` 时，只有 `published.tag === T` 才允许这次答案落地**。两种情况一
 * 起钉在 `test/client-data.test.mjs`（304 与"丢弃后 onNote 里有 `stale-304`"）以及变异表
 * 的 G1 / G2。
 *
 * 若一次请求根本没带 tag（第一次拉取，或上一次被丢弃），就没有"过期的条件"可言，答案直接
 * 落地。`[AT]` 的写法是"带过 tag 且 304 才过守卫"；这里推广到 200 也过守卫，理由就是上面
 * 那段：**一次 200 同样可能在一次更新之后才到**。
 *
 * ## 3. 热/冷档位
 *
 * `POLL_HOT_MS`（1000，有在跑的活）与 `POLL_PROBE_MS`（5000，全员静止），判据直接用
 * `badges.isHot(snap)` —— 与服务端同一套"什么算在跑"。失败的一跳退到探针档：对着一台挂掉
 * 的宿主 1 Hz 敲门没有任何好处。
 *
 * ## 4. 错误不是空数据
 *
 * 网络错误、5xx、401/403、非 JSON 的响应、`{ ok:false }` 信封、读不懂的 `schemaVersion`——
 * 全部走 `onError`，**不** publish 任何东西，**不** 清掉上一份快照。每一条都带
 * `{ code, status, message, retryable, transient }`：面板据此决定"重试"按钮要不要给。
 *
 * ## 5. `call(op, body)`：幂等键只在一处换新
 *
 * - `send-user-message` 每次调用生成一个 `idempotencyKey`（`crypto.randomUUID()`，宿主不一定
 *   给 `window.crypto`，所以有降级）；
 * - **同一个 call 对象重试时复用**它（Task 17 §8.5：失败后带同一个键重试是安全的）；
 * - 服务端回 `409 conflict` + `reason: 'idempotency-key-reused'` 时（Task 17 §11.4：这一句是
 *   **新消息**却复用了旧键），**换一个新键如实重发一次**，并在结果上带 `keyRotated: true` 与
 *   一句 `note`，让面板说出来 —— 服务端明确要求"不要静默替换"。**只换一次**：第二次还是
 *   `reused` 就如实返回失败，绝不进重试环。
 *
 * 写成功后**不**乐观地改本地快照（Task 16 §9.2：徽标与状态只由服务端算）。需要立刻看到结果
 * 的地方调 `bump()`，它把服务端说的东西原样 publish。
 *
 * @module dsh-vyra-agent-team/client/data
 */

import { isHot } from './badges.js'
import { POLL_HOT_MS, POLL_PROBE_MS, ROUTE_PREFIX } from '../constants.js'

// 转发给调用方（面板的文案、测试）—— 不改一个数，只是让使用方不必知道它们住在这里还是
// `constants.js`。
export { POLL_HOT_MS, POLL_PROBE_MS }

/**
 * 客户端认识的快照形状版本（`snapshot.js` 的 `SNAPSHOT_SCHEMA`）。
 *
 * 复制一个数字而不是 import：`client.js` 跑在浏览器里，没有构建步骤，`import '../snapshot.js'`
 * 会去拉一个不存在的模块（它自己还要 import `node:crypto`）。`test/client-data.test.mjs` 有一条
 * 用例钉住两者相等 —— 服务端升了版本而客户端没升，那条用例先红。
 * @type {number}
 */
export const CLIENT_SNAPSHOT_SCHEMA = 1

/** 轮询入口（`GET`，带 ETag）。与 `web-routes.js` 的 `SNAPSHOT_OF_PATH` 同值，同一条用例钉住。 */
export const SNAPSHOT_OF_PATH = `${ROUTE_PREFIX}snapshot/`

/** 不带团队 id 的快照入口（`POST /snapshot`，团队 id 在 body 里）—— 与上面那条同一个 op。 */
export const SNAPSHOT_PATH = `${ROUTE_PREFIX}snapshot`

/** 写操作的入口前缀。 */
export const CALL_PATH = ROUTE_PREFIX

/**
 * 服务端错误码的**副本**（契约，客户端按它分支；`web-routes.js` 的 `ROUTE_ERROR` 同值）。
 *
 * 复制而不是 import，理由与 {@link CLIENT_SNAPSHOT_SCHEMA} 相同；`test/client-data.test.mjs`
 * 有一条用例逐键钉住两者相等 —— 服务端加了一个码而客户端没加，那条用例会先红。
 * @type {Readonly<Record<string, string>>}
 */
export const ROUTE_ERROR = Object.freeze({
  AUTH_UNAVAILABLE: 'auth-unavailable',
  UNAUTHORIZED: 'unauthorized',
  AUTH_FAILED: 'auth-failed',
  UNKNOWN_OP: 'unknown-op',
  INVALID: 'invalid',
  READ_ONLY: 'read-only',
  CONFLICT: 'conflict',
  NOT_FOUND: 'not-found',
  DISPATCH_FAILED: 'dispatch-failed',
  INTERNAL: 'internal',
})

/**
 * 客户端会发出去的 op 名（`web-routes.js` 的 `OP` 的副本，同样由测试钉住相等）。
 *
 * 复制的理由同上；**另一个作用**是：面板拼错一个 op 时在本地就拒绝，而不是让服务端回一个
 * `unknown-op` 而用户看到的是一次莫名其妙的失败。
 * @type {ReadonlyArray<string>}
 */
export const CLIENT_OPS = Object.freeze([
  'snapshot',
  'list-teams',
  'create-team',
  'claim-team',
  'release-team',
  'save-agent',
  'delete-agent',
  'halt',
  'resume',
  'create-task',
  'cancel-task',
  'send-user-message',
  // 团队工作区（只读）：面板用它回答"会话产物落在哪、里面有什么"。
  'team-workspace',
  // 运行日志尾部（只读）：面板「诊断」用。
  'log-tail',
  // 模型目录（只读）与宿主默认模型（写）：「跟随宿主」的 Bot 实际就跑在它上面。
  'model-catalog',
  'save-default-model',
  // Bot 的增删改（M2 之后宿主 `web-routes.js` 的 op 表里已经有了）。客户端这份副本必须跟上：
  // 「先列 Bot」的侧栏要新建 Bot、设置抽屉要把 `maxConcurrentTasks` 存回去，两者都走这三个 op。
  // `test/client-data.test.mjs` 的那条"没漂移"用例就是让两边对齐的唯一闸门。
  'create-bot',
  'save-bot',
  'delete-bot',
  // P1：历史团队归档 / 拉回。归档**不删数据**，只是让 `list-teams` 的那一支进"历史"栏。
  // 与宿主 `web-routes.js` 的 OP 表逐个对齐（同一道闸门，见上）。
  'archive-team',
  'unarchive-team',
  // P1 staging：计划审阅的三个用户动作（批准 / 要改 / 放弃）。
  'approve-plan',
  'request-plan-feedback',
  'discard-plan',
  // P2 §12.1：用户修好之后手动清掉 blocked / paused 标记。
  'clear-member-block',
])

/** 需要幂等键的 op（只有群发言）。 */
const KEYED_OPS = new Set(['send-user-message'])

/**
 * 这些码**不值得重试**（重试只会得到同一个答案）。`auth-unavailable` 也在其中：它是装配
 * 错误，"等一下再来"不会让它好，循环重试只是把日志刷满（Task 17 §8.4 原话"不要重试成环"）。
 */
const NOT_RETRYABLE = new Set([
  'auth-unavailable',
  'auth-failed',
  'unknown-op',
  'invalid',
  'read-only',
  'not-found',
  'team-not-found',
  'broken-json',
  'schema-too-new',
  'invalid-team',
  'no-data-root',
  'schema-too-new-client',
  'conflict',
])

/** 幂等键被服务端判成"复用了旧键"的那个 `reason`（Task 17 §11.4）。 */
const KEY_REUSED = 'idempotency-key-reused'

/**
 * 失败退避的上限。宿主的 `snapshot()` 在 10 万条事件的团队上要 ~100ms，一次网络抖动不该让
 * 面板等 30 秒 —— 这个数是"退到 5 秒档之后最多再翻两番"。
 */
const MAX_FAILURE_DELAY_MS = 20_000

/**
 * 一个可判别的失败。字段与 `web-routes.js` 的错误信封同名（`code` / `status` / `field` /
 * `reason`），多两个给界面用的判据：`retryable`（点了重试有没有意义）与 `transient`
 * （是不是"等一下自己会好"，用来决定要不要在标题栏亮红灯）。
 *
 * @param {string} code
 * @param {string} message
 * @param {object} [extra]
 * @returns {Error & { code: string, status: number, retryable: boolean, transient: boolean }}
 */
function failure(code, message, extra = {}) {
  const status = typeof extra.status === 'number' ? extra.status : 0
  const error = Object.assign(new Error(message), {
    code,
    status,
    retryable: !NOT_RETRYABLE.has(code),
    transient: code === 'network' || (status >= 500 && code !== 'auth-unavailable' && code !== 'auth-failed'),
  })
  for (const [key, value] of Object.entries(extra)) {
    if (key === 'status' || value === undefined) continue
    error[key] = value
  }
  return error
}

/**
 * 把任意值渲染成一句短消息（错误链上拼人话用）。
 * @param {unknown} value
 * @returns {string}
 */
function messageOf(value) {
  if (value instanceof Error) return value.message
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

/**
 * 读一个响应头（不依赖 `Headers` 的实现形态：`get()`、普通对象、`Map` 都认）。
 * @param {unknown} headers
 * @param {string} name
 * @returns {string | null}
 */
export function readHeader(headers, name) {
  if (headers === null || headers === undefined) return null
  try {
    if (typeof headers.get === 'function') {
      const value = headers.get(name)
      return typeof value === 'string' && value !== '' ? value : null
    }
    if (headers instanceof Map) {
      const value = headers.get(name)
      return typeof value === 'string' && value !== '' ? value : null
    }
    if (typeof headers === 'object') {
      for (const [key, value] of Object.entries(headers)) {
        if (key.toLowerCase() === name.toLowerCase() && typeof value === 'string' && value !== '') return value
      }
    }
  } catch {
    return null
  }
  return null
}

/**
 * 生成一个幂等键。`crypto.randomUUID` 在宿主的 webview 里有，但不去假设：
 * `test/` 与一些老 webview 没有，降级到一个"时间 + 随机"的串。**只要唯一就够**——它只是
 * 服务端幂等表里的一把槽位钥匙。
 * @returns {string}
 */
export function newKey() {
  try {
    const crypto = globalThis?.crypto
    if (crypto !== null && typeof crypto === 'object' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
    if (crypto !== null && typeof crypto === 'object' && typeof crypto.getRandomValues === 'function') {
      const bytes = crypto.getRandomValues(new Uint8Array(16))
      return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
    }
  } catch {
    // 落下去走降级分支。
  }
  return `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

/**
 * 响应体 → JSON 值。空串 → `undefined`（304 与 204 都是空体）；不是 JSON → 抛 `not-json`。
 *
 * 为什么手写而不是直接 `response.json()`：`[AM] client.js:10-31` 的教训 —— 半启动的路由会回
 * **纯文本**（"not found"），直接 `json()` 只会得到一句 `Unexpected token`，把 HTTP 状态丢掉。
 */
async function readJson(response, urlForMessage = '') {
  let text
  try {
    text = await response.text()
  } catch (cause) {
    throw failure('network', `读响应体失败：${messageOf(cause)}`, { cause })
  }
  const status = typeof response?.status === 'number' ? response.status : 0
  if (typeof text !== 'string' || text.trim() === '') return undefined
  try {
    return JSON.parse(text)
  } catch {
    // **非 2xx 优先报状态码**（2026-12-02 真机教训）：宿主的兜底路由回纯文本 `not found`，
    // 而"不是 JSON"这句会把它盖成一句和 HTTP 无关的话，用户与我们都会去查错地方。状态码 +
    // URL 才是"哪一段断了"的唯一线索。
    const where = urlForMessage === '' ? '' : `（${urlForMessage}）`
    if (status !== 0 && (status < 200 || status >= 300)) {
      throw failure(`http-${status}`, `HTTP ${status} 返回的是纯文本而不是 JSON${where}：${text.replace(/\s+/gu, ' ').slice(0, 120)}`, {
        status,
        body: text.slice(0, 400),
      })
    }
    throw failure('not-json', `HTTP ${status || '?'} 返回的不是 JSON${where}：${text.replace(/\s+/gu, ' ').slice(0, 160)}`, {
      status,
      body: text.slice(0, 400),
    })
  }
}

/**
 * 一个失败信封 → 可判别的失败。
 *
 * `{ ok:false, error:{ code, message, status, ... } }` 的 `code` 是契约（Task 17 §2），
 * `message` 是可以直接显示的中文整句；`field` / `reason` / `notices` 原样带过去。
 * @param {unknown} envelope
 * @param {number} fallbackStatus - 信封里没写状态时用的 HTTP 状态。
 * @returns {Error}
 */
function errorFromEnvelope(envelope, fallbackStatus) {
  const error = envelope !== null && typeof envelope === 'object' ? envelope.error : undefined
  const code = typeof error?.code === 'string' ? error.code : 'internal'
  const message = typeof error?.message === 'string' && error.message !== '' ? error.message : `请求失败（${code}）`
  return failure(code, message, {
    status: typeof error?.status === 'number' ? error.status : fallbackStatus,
    field: error?.field,
    reason: error?.reason,
    notices: error?.notices,
    envelope: true,
  })
}

/** 判"这是一个普通对象"。 */
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * 一个 2xx 的快照响应体 → 快照。不认识的东西**拒绝**，不猜。
 *
 * 三种拒绝：不是对象（`not-a-snapshot`）、带 `ok:false` 的信封（按信封的码）、
 * `schemaVersion` 不是本客户端认识的那个（`schema-too-new`，带 `snapshotSchema`）。
 *
 * @param {unknown} body
 * @returns {object}
 */
export function acceptSnapshot(body) {
  if (isRecord(body) && body.ok === false) throw errorFromEnvelope(body, 200)
  if (!isRecord(body)) throw failure('not-a-snapshot', '快照不是 JSON 对象', { status: 200 })
  if (body.schemaVersion !== CLIENT_SNAPSHOT_SCHEMA) {
    throw failure('schema-too-new', `快照的形状版本是 ${messageOf(body.schemaVersion)}，本客户端只认识 ${CLIENT_SNAPSHOT_SCHEMA}：请升级插件`, {
      status: 200,
      snapshotSchema: body.schemaVersion,
    })
  }
  return body
}

/**
 * 建一个团队客户端。
 *
 * @param {object} options
 * @param {Function} options.fetchImpl - `(url, init) => Promise<Response>`。**必须**注入：
 *   生产装配传 `window.fetch` 的绑定版，测试传假服务器。
 * @param {string} [options.baseUrl] - 例如 `http://127.0.0.1:61290`；缺省用同源相对路径。
 * @param {string} [options.teamId] - 要看哪个团队。`poll({ teamId })` 另给会换掉它。
 * @param {number} [options.intervalMs] - 固定周期（覆盖热/冷两档**与**失败退避；测试与
 *   "只想慢一点"用）。
 * @param {boolean} [options.hot] - 第一次快照落地**之前**用哪一档（缺省热：面板刚打开，用户
 *   正在看）。那之后的档位由快照自己决定（`badges.isHot`），这个选项不再干预。
 * @param {Function} [options.setTimer] - `(callback, ms) => handle`（缺省 `setTimeout`）。
 * @param {Function} [options.clearTimer] - `(handle) => void`（缺省 `clearTimeout`）。
 * @param {(snap: object) => void} [options.onCreate] - 每 publish 一次就通知一次（面板的
 *   `useState` 挂在这里，`poll` 的 `onData` 只是其中一个订阅者）。
 * @returns {object} 公开面见返回值的键。
 */
export function createTeamClient(options = {}) {
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch?.bind(globalThis)
  if (typeof fetchImpl !== 'function') throw new TypeError('createTeamClient 需要一个 fetchImpl（浏览器里是 window.fetch 的绑定版）')
  const baseUrl = typeof options.baseUrl === 'string' ? options.baseUrl.replace(/\/+$/u, '') : ''
  /** 当前团队 id（`poll({ teamId })` 可以换掉它）。 */
  let defaultTeamId = typeof options.teamId === 'string' && options.teamId !== '' ? options.teamId : null
  const fixedInterval = Number.isFinite(options.intervalMs) && options.intervalMs > 0 ? options.intervalMs : null
  const setTimer = typeof options.setTimer === 'function' ? options.setTimer : (callback, ms) => setTimeout(callback, ms)
  const clearTimer = typeof options.clearTimer === 'function' ? options.clearTimer : (handle) => clearTimeout(handle)
  const subscribers = []
  if (typeof options.onCreate === 'function') subscribers.push(options.onCreate)

  /** 已经 publish 的 `{ snap, tag }`。`tag` 可能是 `null`（服务端没给 ETag）。 */
  let published = null
  /**
   * 发布序号：每 publish 一份 +1。**守卫的判据**（见 `stillPublished`）：它同时覆盖
   * "ETag 变了"与"ETag 没变但内容变了"两种情况 —— 后者是 fix round 1 / C-2 的根因。
   */
  let publishedSeq = 0
  /**
   * 轮询状态。
   *
   * - `listeners`：**只留最近一次** `poll()` 给的那一组。让 `stop()` 之后还能 `poll()` 续上，
   *   而不用调用方再传一遍监听器。
   * - `running`：循环是不是在跑（`stop()` 之后为 false）。
   * - `timer`：下一跳的定时器句柄。
   * - `inFlight`：正在跑的那一跳。两件事靠它：`stop()` 中途落地的那一跳能看到 `running` 已
   *   经是 false，以及重复的 `poll()` 不会开第二只轮子。
   */
  let listeners = { onData: undefined, onError: undefined, onNote: undefined }
  let running = false
  let timer = null
  let inFlight = null
  /** 当前档位：第一份快照落地之后只由 `isHot(snap)` 决定（`options.hot` 只管落地之前）。 */
  let hot = options.hot !== false

  /**
   * **失败之后的档位**（见 `schedule`）：`null` = 没有失败，按 `hot` 走；一个毫秒数 = 这一跳
   * 失败了，下一跳等这么久。下一次**成功**就清回 `null`。
   */
  let failureDelay = null

  const notify = (snap) => {
    for (const listener of [...subscribers]) {
      try {
        listener(snap)
      } catch {
        // 一个订阅者抛错不该让轮询停下，也不该影响别的订阅者。
      }
    }
  }

  /** 完整 URL：`baseUrl + path`。 */
  const urlOf = (path) => `${baseUrl}${path}`

  /** 当前团队 id（调用参数优先）。 */
  const teamIdOf = (teamId) => (typeof teamId === 'string' && teamId !== '' ? teamId : defaultTeamId)

  /**
   * 守卫：**这次答案所依据的条件，是不是屏幕上那一份**。见模块注释 §2。
   *
   * 判据是**发布的序号**（发布时单调递增），不是 ETag 字符串：
   *
   * - `issuedWith` 是发请求**之前**记下的 `publishedSeq`；
   * - `publish()` 每落地一份就 `publishedSeq += 1`；
   * - 序号相等 ⇔ 这期间没有任何一份新快照上过屏幕 ⇔ 屏幕上那份正是当初做条件的那一份。
   *
   * 为什么**不能**用 tag 相等（fix round 1 / C-2）：服务端 `snapshotRevision()` 只对
   * `KEY_FIELDS` 求哈希，**同 tag、不同内容**是合法状态（某个不在表里的字段变了）。那时
   * 迟到的 200 描述的是旧内容、tag 却与屏幕上那份相同 —— "tag 相等"放行它，把新数据盖回旧数据
   * （审查者实测 `keptNewer:false`）。序号对"tag 变"与"tag 不变内容变"两种情况都成立。
   *
   * @param {string | null} issuedWith - 这次请求的 ETag 条件（`null` = 没带条件）。
   * @param {number} issuedSeq - 发请求**之前**的 `publishedSeq`（`null` = 不需要守卫）。
   * @returns {boolean}
   */
  const stillPublished = (issuedWith, issuedSeq) => issuedSeq === null || issuedSeq === publishedSeq

  /**
   * publish 一份快照。同步调用订阅者，并把发布序号 +1。
   *
   * 档位在这里自动切换：`hot = isHot(snap)` —— 与服务端"什么算在跑"同一套判据。
   *
   * @param {object} snap
   * @param {string | null} tag
   * @returns {object} `snap`
   */
  function publish(snap, tag) {
    published = { snap, tag: typeof tag === 'string' && tag !== '' ? tag : null }
    publishedSeq += 1
    hot = isHot(snap)
    notify(snap)
    return snap
  }

  /**
   * 一次快照请求。**不 publish**，只回答"服务器说了什么"—— 守卫与 publish 在调用方
   * （`tick` / `bump` 语义不同：一个是循环的一跳，一个是"我现在就要"）。
   *
   * @param {object} input
   * @param {string} input.teamId
   * @param {string | null} input.tag - `null` = 不加条件。
   * @returns {Promise<{ notModified: boolean, snap?: object, tag?: string | null, issuedWith: string | null, issuedSeq: number }>}
   */
  async function fetchSnapshot({ teamId, tag }) {
    const issuedSeq = publishedSeq
    const headers = tag === null ? {} : { 'if-none-match': tag }
    let response
    try {
      response = await fetchImpl(urlOf(`${SNAPSHOT_OF_PATH}${encodeURIComponent(teamId)}`), {
        method: 'GET',
        headers,
        cache: 'no-store',
        // ★ **不要**加 `credentials: 'same-origin'`。在 Electron 的 `dsh-app://` 自定义协议页里
        //   它会让请求被协议处理器拒掉（真机现象：`GET dsh-app://app/api/agent-team/... 404`,
        //   控制台 `net::ERR_ABORTED`），面板永远拿不到数据、只能显示空态。
        //   同仓库工作正常的插件（`vyra-xianyu-delivery` 的 rpc）也不带这个字段。
      })
    } catch (cause) {
      if (cause?.name === 'AbortError') throw cause
      throw failure('network', `连不上宿主：${messageOf(cause)}`, { cause })
    }
    if (response?.status === 304) {
      // 304 没有 body（`respond` 强制写空，Task 17 §11.1 M-5）。带上的 tag 就是本次条件。
      return { notModified: true, tag, issuedWith: tag, issuedSeq }
    }
    const status = typeof response?.status === 'number' ? response.status : 0
    const body = await readJson(response, urlOf(`${SNAPSHOT_OF_PATH}${encodeURIComponent(teamId)}`))
    if (status < 200 || status >= 300) {
      if (isRecord(body) && body.ok === false) throw errorFromEnvelope(body, status)
      throw failure(`http-${status}`, `HTTP ${status}${typeof response?.statusText === 'string' && response.statusText !== '' ? ` ${response.statusText}` : ''}`, { status })
    }
    return {
      notModified: false,
      snap: acceptSnapshot(body),
      tag: readHeader(response?.headers, 'etag'),
      issuedWith: tag,
      issuedSeq,
    }
  }

  /**
   * 循环的一跳。`stillPublished` 的**判据只有一处**（下面那个 `if`），304 与 200 都过它。
   *
   * 监听器从**当前**的 `listeners` 读（而不是当参数传下来）：`poll()` 可以在一次跳之间换掉
   * 它们，而 `bump()` 也可能在跳之间改 `published` —— 守卫看的永远是"现在"。
   *
   * @returns {Promise<{ ok: boolean, note?: object }>}
   */
  async function tick() {
    const teamId = teamIdOf()
    // 没有团队 = **正常状态**（面板刚挂载、或团队全被删了）。不抛、不发请求，只把这件事记进
    // `onError` 的 `no-team` 里（面板据此画"还没有团队"）；这一跳按"成功"处理，档位不因它退避。
    if (teamId === null) {
      safeCall(listeners.onError, failure('no-team', '还没有选中的团队：先去 `list-teams` 挑一个（或建一个）', { retryable: false }))
      return { ok: true, noTeam: true }
    }
    // 守卫的第一半：只有"屏幕上的那一份"才值得拿它的 tag 去问"有没有变"。
    const tag = published !== null ? published.tag : null
    let answer
    try {
      answer = await fetchSnapshot({ teamId, tag })
    } catch (error) {
      if (!running || error?.name === 'AbortError') return { ok: false, cancelled: true }
      // 一个失败不是一份空数据：不 publish，不动 `published`，只把判据交给 onError。
      safeCall(listeners.onError, error)
      return { ok: false, error }
    }
    // `stop()` 可能在这一跳落地**之前**发生：那之后的答案一律不落地，也不通知任何人
    // （面板已经卸了）。`runTick` 仍会为它排下一跳 —— `schedule()` 看见 `!running` 会自己停下。
    if (!running) return { ok: false, cancelled: true }
    // 守卫的第二半（**唯一的判据**）：发请求之前屏幕上是第几份 —— 现在还是第几份吗。
    // 序号变了就丢弃，304 与 200 走同一条路（理由见模块注释 §2 与 C-2 的修复）。
    if (!stillPublished(answer.issuedWith, answer.issuedSeq)) {
      const note = {
        reason: answer.notModified ? 'stale-304' : 'stale-response',
        inFlight: answer.issuedWith,
        published: published?.tag ?? null,
      }
      safeCall(listeners.onNote, note)
      return { ok: false, note }
    }
    if (answer.notModified) {
      // 304 = 内容没变。它**不是**数据：不调 onData，也不改任何东西。
      return { ok: true, notModified: true }
    }
    publish(answer.snap, answer.tag)
    safeCall(listeners.onData, answer.snap)
    return { ok: true, snap: answer.snap }
  }

  /**
   * 调一个订阅者，吞掉它的异常（面板里一个抛错的渲染不该让轮询死掉）。
   * @param {Function | undefined} fn
   * @param {unknown} value
   */
  function safeCall(fn, value) {
    if (typeof fn !== 'function') return
    try {
      fn(value)
    } catch {
      // 见上。
    }
  }

  /**
   * 排下一次。
   *
   * 周期按这个优先次序：
   *
   * 1. 固定 `intervalMs`（测试 / "只想慢一点"）—— 它就是节流本身，**不再**叠加失败退避，
   *    否则"固定"挡不住一个会变成 30 秒的退避；
   * 2. 上一次失败了 → `failureDelay`：对着一台挂掉的宿主 1 Hz 敲门没有任何好处，
   *    但也不能永远退下去（用户可能刚刚把宿主叫起来），所以有上限 `MAX_FAILURE_DELAY_MS`；
   * 3. 否则按快照自适应：有在跑的活 `POLL_HOT_MS`，全静止 `POLL_PROBE_MS`。
   *
   * `stop()` 之后不再排。
   */
  function schedule() {
    if (!running) return
    let ms
    if (fixedInterval !== null) ms = fixedInterval
    else if (failureDelay !== null) ms = failureDelay
    else ms = hot ? POLL_HOT_MS : POLL_PROBE_MS
    timer = setTimer(() => {
      timer = null
      void runTick()
    }, ms)
  }

  /**
   * 一跳 + 排下一跳。
   *
   * 不叠：一次只跑一跳。定时器只会排一个，但"刚 `poll()` 完、定时器恰好到点"这种窗口是存在
   * 的，所以执行体里再挡一次 —— 两个重叠的请求会让守卫的"在途"语义变得没法推理。
   *
   * @returns {Promise<object>}
   */
  function runTick() {
    // `inFlight` 非空 = 已经有一跳在跑，**复用**它（绝不开第二个请求）：
    //   - 还是同一个循环（`running` 为真）：`poll()` / 定时器撞在一起；
    //   - 前一任循环刚被 `stop()`、它那一跳还没回来：那一跳会在落地时因 `running === false`
    //     静默收尾（不 publish、不调监听器），**但它仍然负责排下一跳** —— `stop()` 之后重新
    //     `poll()`（面板重挂载）要的正是"接上那个旧请求之后的下一跳"，而不是再发一个与它并发的
    //     请求。这样任何时刻都只有一个带条件的请求在飞，守卫才只有一个交点。
    if (inFlight !== null) return inFlight
    inFlight = (async () => {
      try {
        const result = await tick()
        // 这里没有早退：stop() 之后重新 poll() 这一跳仍然要排下一跳（见 runTick 开头）。
        if (result.ok || result.note !== undefined) {
          // 落地了（200 或 304）或者被守卫丢弃了：这一跳没有失败，档位回到快照自己的判断。
          failureDelay = null
        } else {
          // 失败一次就退一档。`retryable: false` 的那些（只读、未登录、装配错误）不是"等一下
          // 会好"，退到探针档就够了；可重试的（网络、5xx）翻倍退避，封顶 `MAX_FAILURE_DELAY_MS`。
          const retryable = result.error?.retryable !== false
          failureDelay = retryable
            ? Math.min(MAX_FAILURE_DELAY_MS, Math.max(POLL_HOT_MS, (failureDelay ?? POLL_HOT_MS / 2) * 2))
            : POLL_PROBE_MS
        }
        schedule()
        return result
      } finally {
        inFlight = null
      }
    })()
    return inFlight
  }

  /**
   * 开始（或续上）轮询。**第一跳立刻发**，之后按档位排。
   *
   * 已在跑时再调：只更新监听器 / 团队，**不**再开一只定时器、也不重复发请求（`runTick` 挡住）。
   *
   * `teamId` 可以**任意时刻**换：面板发现"这个团队没了 / 刚建好一个 / 用户点了另一个"时调
   * `poll({ teamId })` —— 已经在跑的那只循环的**下一跳**就改用新团队（fix round 1 / C-1、I-1：
   * 以前 `poll` 在跑着时直接复用旧循环，传进来的 `teamId` 被静默丢掉，穷一辈子还是"No team"）。
   *
   * **没有 teamId 不抛**（fix round 1 / C-1）：面板刚挂载时本来就没有团队，那是**正常状态**
   * （"还没有团队"），不是异常。这里只记一条 `no-team` 到监听器、然后**照常按探测档轮询** ——
   * 等 `setTeam()` 给了 id，下一跳就开始取。
   *
   * @param {{ onData?: Function, onError?: Function, onNote?: Function, teamId?: string }} [view]
   * @returns {Promise<void>} 第一跳结束（不论成败）。
   */
  async function poll(view = {}) {
    listeners = {
      onData: typeof view.onData === 'function' ? view.onData : listeners.onData,
      onError: typeof view.onError === 'function' ? view.onError : listeners.onError,
      onNote: typeof view.onNote === 'function' ? view.onNote : listeners.onNote,
    }
    if (typeof view.teamId === 'string' && view.teamId !== '') defaultTeamId = view.teamId
    if (running) {
      // 已经在跑：换了团队就在**当前这一跳之后**接着跑（`runTick` 是幂等的，正在飞的那一跳
      // 复用了就复用了；它用的旧团队 id 会在守卫之外被 `tick()` 的 `teamIdOf()` 现取 —— 见 `tick`）。
      if (inFlight !== null) await inFlight
      if (running) return runTick()
      return undefined
    }
    running = true
    failureDelay = null
    // `inFlight` 非空只可能是"上一任循环留下的、`stop()` 时 carried over 的那一跳"。在新循环里
    // **复用它是错的**：它落地时会因 `stop()` 判为取消，本轮会有一次请求没做、一次轮询没排，
    // `poll()` 回来后什么都没变。所以新循环总是发自己的一跳 —— 旧的与新的没有共享的可变状态，
    // 它们在 `published` 上的交点由守卫处理。
    inFlight = null
    await runTick()
  }

  /**
   * 手动重读一次（一次写成功后、或用户点"刷新"）。**不带条件**（`If-None-Match` 省略）：
   * 用户要的是"现在是什么样"，而不是"自上次以来变没变"。
   *
   * 落地仍然过守卫 —— 这次请求没带 tag，所以守卫恒真（没有过期的条件），它总会 publish。
   * 它同时把那一刻之前发出、那一刻之后才到的旧答案挡在外面（见模块注释 §2）。
   *
   * @param {string} [teamId]
   * @returns {Promise<object | null>} 新的快照。
   */
  async function bump(teamId) {
    const id = teamIdOf(teamId)
    // 没有团队 → 没有可读的，返回"现在屏幕上那份"（多半是 null）。不抛：`commit()` 的成功
    // 重读、`setTeam()` 之后的重读都会经过这里，而"面板刚打开"不该是一次异常。
    if (id === null) return published?.snap ?? null
    let answer
    try {
      answer = await fetchSnapshot({ teamId: id, tag: null })
    } catch (error) {
      safeCall(listeners.onError, error)
      throw error
    }
    if (answer.notModified) return published?.snap ?? null
    return publish(answer.snap, answer.tag)
  }

  /**
   * 停止轮询（面板卸载时调）。
   *
   * 已经发出的请求**不**中断（`fetchImpl` 不保证有 `AbortController`），但它回来时
   * `running` 已经是 false：不 publish、不调任何监听器。
   *
   * **返回的 promise 等到那一跳收尾**（它不排下一跳：`schedule()` 看见 `!running` 就停）。
   * 为什么是异步：面板"卸载 → 立刻重挂载"时，新循环必须在旧请求回来**之后**才发自己的一跳，
   * 否则同一时刻会有两个带条件的请求在飞，守卫的"在途"语义就没法推理。调用方可以不等
   * （卸载路径上等一次网络没有意义），等的人得到的是确定的状态。
   *
   * @returns {Promise<void>}
   */
  async function stop() {
    running = false
    if (timer !== null) {
      clearTimer(timer)
      timer = null
    }
    if (inFlight !== null) {
      try {
        await inFlight
      } catch {
        // 那一跳自己会吞掉错误；这里只等它结束。
      }
    }
    // 那一跳收尾时调过 schedule()（它不知道循环已经停了）；若它抢在我们等完之后、running 仍
    // 是 false 时排上了定时器，这里必须再清一次 —— 否则会留下一个没人等的定时器，下次它到点还会
    // 发一个请求。running === false 只有 stop() 会写，所以走到这里一定没有别的循环在跑。
    if (timer !== null) {
      clearTimer(timer)
      timer = null
    }
  }

  /**
   * 发一个写操作。见模块注释 §5。
   *
   * @param {string} op - {@link CLIENT_OPS} 之一（`snapshot` 走 GET，其余走 POST）。
   * @param {object} [body]
   * @returns {Promise<object>} `{ ok: true, value, keyRotated?, note? }` 或
   *   `{ ok: false, error, call }`（后者可以交给 `retry()`）。
   */
  async function call(op, body = {}) {
    if (typeof op !== 'string' || !CLIENT_OPS.includes(op)) {
      return { ok: false, error: failure('unknown-op', `未知操作 ${messageOf(op)}；可用的是 ${CLIENT_OPS.join(' / ')}`, { retryable: false }) }
    }
    const payload = { ...(isRecord(body) ? body : {}) }
    const teamId = teamIdOf(payload.teamId)
    if (teamId !== null) payload.teamId = teamId
    const request = {
      op,
      payload,
      key: KEYED_OPS.has(op) ? newKey() : null,
      // 换过键之后的那个键：重试同一份 call 用它。
      rotated: false,
    }
    return send(request)
  }

  /**
   * 发一次（`call` 与 `retry` 共用）。
   * @param {{ op: string, payload: object, key: string | null, rotated: boolean }} request
   * @returns {Promise<object>}
   */
  async function send(request) {
    if (request.op === 'snapshot') {
      const teamId = teamIdOf(request.payload.teamId)
      if (teamId === null) return { ok: false, error: failure('no-team', '没有 teamId：无法读快照', { retryable: false }), call: request }
      const tag = published !== null ? published.tag : null
      try {
        const answer = await fetchSnapshot({ teamId, tag })
        // 与 `tick()` **同一条闸**（fix round 1 / C-2 问题三）：在请求期间有更新的快照上屏就丢弃。
        // 304 不再被当成"值"返回 —— 它只说明"条件仍然成立"，调用方要的是数据，就重读一次。
        if (!stillPublished(answer.issuedWith, answer.issuedSeq)) {
          return { ok: false, error: failure('stale-response', '读快照期间面板已经换了一份更新的：这一次的答案作废，请重读', { retryable: true }), call: request, stale: true }
        }
        if (answer.notModified) {
          // 304：条件成立，但**不把 `published` 当成这次请求的结果**（它可能是别的请求写的）。
          const value = await bump(teamId)
          return { ok: true, value, notModified: true }
        }
        return { ok: true, value: publish(answer.snap, answer.tag), notModified: false }
      } catch (error) {
        return { ok: false, error, call: request }
      }
    }

    const body = { ...request.payload }
    if (request.key !== null) body.idempotencyKey = request.key

    let response
    try {
      response = await fetchImpl(urlOf(`${CALL_PATH}${request.op}`), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
        cache: 'no-store',
        // ★ 同 `fetchSnapshot`：`credentials: 'same-origin'` 在 `dsh-app://` 下会被协议处理器拒掉。
      })
    } catch (cause) {
      return { ok: false, error: failure('network', `连不上宿主：${messageOf(cause)}`, { cause }), call: request }
    }

    const status = typeof response?.status === 'number' ? response.status : 0
    let parsed
    try {
      parsed = await readJson(response, urlOf(`${CALL_PATH}${request.op}`))
    } catch (error) {
      return { ok: false, error, call: request }
    }

    if (isRecord(parsed) && parsed.ok === true) {
      return request.rotated
        ? { ok: true, value: parsed.value, keyRotated: true, note: ROTATED_NOTE }
        : { ok: true, value: parsed.value }
    }
    if (isRecord(parsed) && parsed.ok === false) {
      const error = errorFromEnvelope(parsed, status)
      // 服务端说"这个键配过另一句话"：这是**新**消息，换键如实重发一次（Task 17 §11.4）。
      // 只换一次 —— 第二次还是 reused 说明键生成出了系统性问题，再转就成环了。
      if (error.reason === KEY_REUSED && request.key !== null && !request.rotated) {
        const rotated = { ...request, key: newKey(), rotated: true }
        const again = await send(rotated)
        if (again.ok === true) return { ...again, keyRotated: true, note: ROTATED_NOTE }
        return { ...again, triedKeyRotation: true }
      }
      return { ok: false, error, call: request }
    }
    return {
      ok: false,
      error: failure(status >= 200 && status < 300 ? 'not-an-envelope' : `http-${status}`, isRecord(parsed) ? '响应不是 { ok } 信封' : `HTTP ${status} 返回的不是 JSON 信封`, { status }),
      call: request,
    }
  }

  /** 换键重发之后面板要说的一句话（**不要静默替换**，Task 17 §11.4 的原话）。 */
  const ROTATED_NOTE = '这个幂等键已经用在了另一条消息上，已用新的幂等键重发了一次（这次发的是这条新消息）。'

  /**
   * 重试一个失败的 `call`。**复用同一个幂等键**（同一条消息，服务端据此去重），除非那次
   * 调用已经换过一次键。
   * @param {{ op: string, payload: object, key: string | null, rotated: boolean }} request - `result.call`
   * @returns {Promise<object>}
   */
  async function retry(request) {
    if (!isRecord(request) || typeof request.op !== 'string') {
      return { ok: false, error: failure('invalid', 'retry() 需要一次 call() 失败结果里的 `call` 字段', { retryable: false }) }
    }
    return send({ ...request })
  }

  /**
   * 发一个写操作，**成功后立刻重读一次**（`bump`）。这是面板按的按钮用的一步：
   *
   * ```
   * commit(op, body) = call(op, body) + (ok ? bump() : 不重读)
   * ```
   *
   * 为什么不重读就"看来没变"：`create-task` 在 P0 **不建 work**（Task 17 §1），服务端落盘之后
   * 面板上的任务列表要等下一次轮询才出现；1 Hz 热档下那是"最多 1 秒"，冷档下是 5 秒 ——
   * 用户点完一个按钮盯着一个没动的列表，会点第二次。重读一次是一趟 GET（几十毫秒），
   * 换来"点完就看到"。
   *
   * **失败不重读**：一次被拒绝的写没有改变任何东西，重读只会让面板闪一下。
   *
   * @param {string} op
   * @param {object} [body]
   * @returns {Promise<object>} 与 `call` 同形；成功时多一个 `snapshot`（重读到的快照）。
   */
  async function commit(op, body = {}) {
    const result = await call(op, body)
    if (result.ok !== true) return result
    try {
      const snap = await bump()
      return { ...result, snapshot: snap }
    } catch (error) {
      // 写已经成功了，重读失败不该把结果说成失败 —— 只是这一次没看到新的它。下一次轮询会补上。
      return { ...result, snapshot: null, refreshError: error }
    }
  }

  return {
    poll,
    stop,
    bump,
    call,
    commit,
    retry,
    /** 最近一次 publish 的快照（没有 → `null`）。 */
    snapshot: () => published?.snap ?? null,
    /** 最近一次 publish 的 ETag（`"…"` 带引号；服务端没给 → `null`）。 */
    etag: () => published?.tag ?? null,
    /** 现在是不是热档（测试与诊断用）。 */
    isHot: () => hot,
    /** 直接 publish 一份快照（测试接缝：模拟"另一个窗口"把新内容推上屏幕）。 */
    publish,
    /** 订阅（面板的 `useState`）；返回退订函数。 */
    subscribe(listener) {
      if (typeof listener !== 'function') return () => {}
      subscribers.push(listener)
      return () => {
        const index = subscribers.indexOf(listener)
        if (index !== -1) subscribers.splice(index, 1)
      }
    },
  }
}

export const __internal = Object.freeze({
  failure,
  errorFromEnvelope,
  readJson,
  readHeader,
  KEY_REUSED,
  NOT_RETRYABLE,
  POLL_HOT_MS,
  POLL_PROBE_MS,
})

