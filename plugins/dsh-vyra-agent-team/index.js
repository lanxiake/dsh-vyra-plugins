/**
 * `dsh-vyra-agent-team` 的宿主入口：把所有模块装成一个能跑的 Cordis 插件（计划 Task 18）。
 *
 * ## 一张装配图
 *
 * ```
 * apply(ctx, config)                                    ← Cordis 调它（在 inject 的 5 个服务齐了之后）
 *  │
 *  ├─ ① 数据根目录      resolveDataRoot(config)             $DSH_HOME/agent-team，或 config.dataRoot
 *  ├─ ② 写权（快照）    acquire(root, { jitter: 0 })        ← 一次；之后由写操作前重试 + 定时重试维持
 *  ├─ ③ 账本            openDb(root)                        ← 失败不拒载：降级成"没有账本"
 *  ├─ ④ rt              getRuntime() 的形状见 §2            ← 全部模块只经它调用彼此（模块间互不 import）
 *  ├─ ⑤ 模块装配（顺序即依赖方向，每个模块的 install 只往 rt 上放函数、不订阅事件）
 *  │      scheduler  createScheduler(rt)         → rt.scheduler
 *  │      group      createGroup(rt)             → onIdleEdge（**不**在这里造 group channel）
 *  │      routes     createRoutes(rt)            → rt.routes（Task 17 在它里面造唯一那把群通道）
 *  │      tools      registerTools(ctx, rt)      → rt.tools（Task 19/20/21 填入；P0 的空实现）
 *  ├─ ⑥ 卸载钩子        ctx.effect(disposer)      ← 解绑监听、dispose 调度器、关账本、**不** dispose 会话
 *  └─ ⑦ 事件接线        ctx.on('agent/status')    ← idle 边 → onIdleEdge →（action==='kick'）→ kickAgent
 *       + 定时重试      setInterval(ensureWriteAccess)  ← 对方退出后本窗口恢复写权
 * ```
 *
 * 事件接线放在最后：`createScheduler(rt)` 一建好，`rt.scheduler` 就是最终对象（`dispose`
 * 关的就是它），所以任何时刻到达的边都指向同一个调度器。
 *
 * ## 1. 必失败 / 降级可跑（判据）
 *
 * 判据只有一条：**缺了它，插件装上了也一条活都派不出去，且用户看不出为什么** → 必须失败；
 * **缺了它只让某个面变窄**（面板少一块、某个 op 回 503/500），而派活闭环仍然能跑 → 降级。
 *
 * | 缺什么 | 处置 | 为什么 |
 * |---|---|---|
 * | `tools`（顶层 inject） | **必失败** | 能力目录（Task 9）要从 `ctx.tools` 取定义再注册进成员会话；没有它，每个成员的工具面都是空的 —— agent 建出来了、人格也挂上了，可它什么都干不了，而面板上看起来一切正常。Cordis 的 `inject` 本来就是硬依赖（缺了插件根本不 apply），这里只是把判据写清楚 |
 * | `systemPrompt`（顶层 inject） | **必失败** | 同上，人格段挂在 `agentCtx.systemPrompt.section` 上；没有它，成员没有身份（Task 10 明写"没有身份的 Agent 不许存在"） |
 * | `sessions` / `sessionController` / `workspaceRegistry`（顶层 inject） | **必失败**（由 Cordis 判定） | 契约面（任务书接口）就这 5 个。它们缺失时宿主根本不会 apply，本文件不需要额外分支 |
 * | `agents`（`ctx.get`，可选） | **降级可跑** | 缺了 → 活体一律 `unknown`（`presence.js` 的 `no-service`）：`mayWake` 对 `unknown` 答"可以派"（规格 §6.1），所以派活仍然走得通，只是面板上看不出谁在跑；物化会回 `no-host`（Task 10 的判别式），任务回 `pending` 并写 `spawnError` —— 这是可见的失败，不是静默 |
 * | `connection`（`ctx.get`，可选） | **降级可跑** | 路由的鉴权栅栏取不到 → 每个请求回 **503**（Task 17 的 fail-closed）。这是**正确**的方向：宁可不服务，也不免鉴权 |
 * | `webServer`（内层 `ctx.inject`） | **降级可跑** | 服务晚于插件就绪是常态；`ctx.inject` 的语义是"现在就试、出现时再试"。一直没有就一直没有 HTTP 面，工具与调度不受影响 |
 * | 账本（`openDb`） | **降级可跑** | 账本打不开（`node:sqlite` 在个别构建上没有、或目录不可写）时 `rt.db()` 回 `null`：调度器一律 `ledger-unavailable`（不派单，但**不崩**），群逻辑与路由的 `unread` 降级为 `null`。日志里有那一行原因 |
 * | 写权（`state.lock`） | **降级可跑** | 规格 §13 的"只读不是故障，是这个产品的正常形态"：读面照常，写面回 `read-only`（路由）、`read-only`（物化）。用户看到的是 409，不是崩溃 |
 * | `config.dataRoot` 非法 | 回落 `$DSH_HOME/agent-team` + `warn` | 不让一个配置笔误把整个插件拒载；数据根目录只有一个确定答案（`paths.js`） |
 *
 * 所以 `apply` 本身**不抛**：上面"必失败"的那几条由 Cordis 的 `inject` 保证，走到函数体时
 * 它们一定在。函数体里的失败一律降级 + 一行 `warn`。
 *
 * ## 2. `getRuntime()` 的形状（`rt`）
 *
 * 全部模块共用**一个** `rt`（`[DSB]` `index.js:95,105-124` 的装配模式）。它是"谁是 lead、
 * 团队在哪、调度器/路由/工具在哪"的唯一答案：
 *
 * | 键 | 形状 | 谁写 | 谁读 | 缺了会怎样 |
 * |---|---|---|---|---|
 * | `ctx` | Cordis 插件 ctx | 装配层 | 路由（`ctx.get('connection')`） | 路由每请求 503 |
 * | `get(name)` | `(name) => service \| undefined` | 装配层（转 `ctx.get`） | 快照（`get('agents')`） | 活体全员 `unknown` |
 * | `root` | `string`（绝对路径） | 装配层 | 全部（数据根） | 一律降级 |
 * | `dataRoot()` | `() => Promise<string>` | 装配层 | 调度器/群逻辑（事件账本） | 通道 key 退化 |
 * | `db()` | `() => Promise<object \| null>` | 装配层 | 调度器/群逻辑/快照 | `ledger-unavailable` |
 * | `warn(message)` | `(string) => void` | 装配层（转 `ctx.logger`） | 全部模块 | 告警静默 |
 * | `now()` | `() => number` | 装配层（`Date.now`） | 全部模块 | 时间戳 |
 * | `isHeld()` | `() => Promise<boolean>` | 装配层（**写操作前重试一次写权**） | 路由（写权门禁） | 写面回 `read-only` |
 * | `canWrite(teamId)` | `(teamId) => Promise<boolean>` | 装配层（同 `isHeld`） | 物化（Task 10 的 `probeWritable`） | 同上 |
 * | `acquire()` | `() => Promise<{readOnly, reason}>` | 装配层 | 诊断 / Task 19 的"为什么不能写" | — |
 * | `readTeam(teamId)` | `(id) => Promise<Team>` | 装配层（`team.js`） | 调度器/群逻辑/路由/快照 | 全部 `team-unknown` |
 * | `writeTeam(teamId, team)` | 同上（**不**经团队锁） | 装配层（`team.js`） | 路由的 `create-team` | 只有 `create-team` 不可用 |
 * | `mutateTeam(teamId, fn)` | `(id, fn) => Promise<T>` | 装配层（`team.js` 的 `withTeamLock`） | 调度器/群逻辑/物化 | **一条单都派不出去**（`internal`） |
 * | `listTeams()` | `() => Promise<{teams, skipped}>` | 装配层（`team.js`） | 路由（`list-teams`） | 那个 op 500 |
 * | `agents` | `ctx.get('agents')`（**惰性**） | 装配层 | 调度器（`mayWake`）、群逻辑 | 活体 `unknown` |
 * | `sessions` | `ctx.sessions` | 装配层 | 投递层（`flush`） | 投递降级 |
 * | `scheduler` | `{ kick, kickAgent, dispatchTo, idle, dispose, __stats }`（Task 14） | 装配层 | 群逻辑（`kickAgent`）、路由（`kick`）、工具层 | 建了 work 不叫醒 |
 * | `routes` | `{ handle, respond, __state }`（Task 17） | 装配层 | 测试 / 诊断 | — |
 * | `tools` | `{ defs: [], lead: [], member: [], install() }`（Task 19/20/21 填） | 装配层建壳，工具任务填 | 工具任务 | P0 没有工具 |
 * | `group` | `{ onIdleEdge, postToGroup, whoAnswers }` | 装配层 | 事件接线、Task 19/20 | 排队任务补不 work |
 * | `workspacePathOf(teamId)` | `(id) => string` | 装配层 | 物化（`meta.cwd`） | 物化没有 cwd |
 * | `teams()` | `() => Promise<Array<{id, name, leadId, workspaceId, phase, halted}>>` | 装配层 | **Task 19/20**（"谁是 lead"、"团队在哪"） | — |
 * | `leadOf(teamId)` | `(id) => Promise<{teamId, leadId, name, agentId} \| null>` | 装配层 | **Task 19/20/21**（"谁是 lead"） | — |
 * | `locate(sessionId)` | `(sid) => Promise<{teamId, agentId, isLead} \| null>` | 装配层 | **Task 19/20/21**（工具要知道"我是谁"） | — |
 * | `turnKey()` | `() => string` | 装配层 | 工具层 / 路由（幂等键前缀） | — |
 * | `platform` | `string` | 装配层 | 能力目录（Task 9） | — |
 * | `installError` | `{ where, message } \| null` | 装配层 | 诊断 | — |
 *
 * 惰性读 `agents` 是有意的（Task 16 §3.2）：`agents` 是 `Service`，它的提供者 fiber 重启
 * 期间 `ctx.get('agents')` 是 `undefined`；在 `apply` 时取一次就会永久拿到 `undefined`。
 *
 * ## 3. 锁恢复（"对方退出后本窗口恢复写权"）
 *
 * `lock.js` 的 `acquire()` 是**快照**，导出里没有 `refresh`。本文件用**两条**路：
 *
 * 1. **写操作前重试一次**（`rt.isHeld` / `rt.canWrite`）—— 这是主路径，覆盖"用户想动一下
 *    面板"的全部场景，且没有延迟：路由的写权门禁与物化的写前探针都走它。
 * 2. **定时重试**（`WRITE_RETRY_MS`，默认 15s）—— 覆盖"用户什么都没点、但另一个窗口已经
 *    退出"的场景：下一个闲置边（或任何写）进来时不至于还卡在只读上。
 *
 * 为什么两条都要、且为什么口径是"写操作**前**"（而不是"写操作**中**"）：
 *
 * - `acquire()` 只在 `claimOnce` 里"读 → 判 → 写 → 复核"，**不持有**任何东西。两个窗口同时
 *   写名册时，`state/team.js` 的 `isHeld` 门禁才是真正的单写者保证（它在**落盘那一刻**读）。
 *   所以写前重试一次就足够：真到落盘那一步，门禁自己会再读一次；写了之后才知道对方进来，
 *   那一步会以 `read-only` 失败 —— 这正是想要的（不丢写、不覆盖）。
 * - 只在 `acquire()` 那一刻重试（启动一次）是不够的：持有者退出是一个**时间事件**，不是
 *   一个用户动作。只靠写前重试会让"纯粹在读的人"永远停在只读上（他永远不触发写）。
 * - 定时重试**只在当前仍只读时**才真的调 `acquire()`：写权在手时每个 tick 只读一次内存里的
 *   状态，不碰磁盘（也就不会和 `isHeld` 门禁抢锁文件）。
 * - 定时器与写前重试**共用同一段串行**（`settle` 链）：两次 `acquire()` 并发会让"读-判-写-复核"
 *   互相打断，把两边都判成只读（`lock.js` 的抖动就是为并发窗口准备的，这里再收一道）。
 *
 * 恢复之后**不发** `kick({ teamId })`：`acquire` 只影响写权，不改变"有没有活"，而闲置边与
 * 工具调用都会自己触发派单。只在 `restored: true` 时打一行 info。
 *
 * ## 4. 与上游契约的对照
 *
 * - Task 14 §8-4/§8-5：**不 await** `kickAgent` / `kick`；`dispose` 在解绑之前/之后都行，
 *   这里先解绑再 dispose（dispose 之后到达的边会被丢弃**并留痕** → `__stats().suppressed`）。
 * - Task 14 §8-6：`warn` 接到 `ctx.logger.warn`（缺省 `console.warn`）。
 * - Task 14 §8-7：`keysDoNotCollide(root, teamId, agentId)` 装配期自检一次（拿团队 id 的形状
 *   与一个合法的成员 id 形状各试一次；撞了只 `warn` —— 它是一道防线，不是装配条件）。
 * - Task 15 §9.0/§9.1：`createGroupChannel` **只**由 Task 17 的 `createRoutes` 造一次；
 *   本文件只 `createGroup(rt)`。
 * - Task 15 §9.1：闲置边先 `onIdleEdge`、**再** `kickAgent`，且只在 `action === 'kick'` 时。
 * - Task 16 F.5：`rt.db` **必须**是 `openDb(root)` 的结果（快照不会自己开库）。
 * - Task 17 §11.4：`checkRuntime(rt)` 的 `ok:false` **不阻止**挂路由（只 `warn`）。
 *
 * @module dsh-vyra-agent-team/index
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { createGroup } from './lib/group.js'
import { createScheduler, keysDoNotCollide } from './lib/scheduler.js'
import { openDb } from './lib/state/db.js'
import { acquire, isHeld } from './lib/state/lock.js'
import { dataRoot as defaultDataRoot } from './lib/state/paths.js'
import { listTeams, mutateTeam, readTeam, writeTeam } from './lib/state/team.js'
import { checkRuntime, createRoutes, registerRoutes } from './lib/web-routes.js'

/**
 * 包名（`package.json` 的 `name`）。`inject` 与 `apply` 由 Cordis 按包名挂载，名字写错
 * 会让 `cordis.patch.yml` 那一行指向一个不存在的包（`scripts/check-installable.mjs` 查它）。
 */
export const name = 'dsh-vyra-agent-team'

/**
 * 顶层硬依赖（任务书接口，**不许**加 `agents` / `agentPresets` / `connection` /
 * `pluginManager` / `webServer` —— 它们是可选的、或在服务就绪之后才存在）。
 *
 * 缺任何一项，插件根本不会 `apply`：这是"必失败"那几条的落地方式（见模块注释 §1）。
 */
export const inject = ['tools', 'systemPrompt', 'sessions', 'sessionController', 'workspaceRegistry']

/** 只读时多久重试一次写权（毫秒）。也可用 `config.writeRetryMs` 覆盖。 */
export const WRITE_RETRY_MS = 15_000

/** `config.writeRetryMs` 的下限：再小就是在和 `isHeld` 门禁抢锁文件。 */
const MIN_WRITE_RETRY_MS = 1_000

/** 定时重试的默认间隔上限：一小时（测试传入极小值，装配不设上限）。 */
const MAX_WRITE_RETRY_MS = 3_600_000

/**
 * 读 `package.json` 的版本（`rt.version`，诊断用）。读不出来就是 `null`，不影响装配。
 * 用同步读：`apply` 是同步的，版本号只给诊断看，不值得为它把一个 async 带进装配面。
 * @returns {string | null}
 */
function packageVersion(warn) {
  try {
    const text = readFileSync(new URL('./package.json', import.meta.url), 'utf8')
    const version = JSON.parse(text.replace(/^\uFEFF/u, '')).version
    return typeof version === 'string' ? version : null
  } catch {
    warn('读不到 package.json 的版本号（只影响诊断显示）')
    return null
  }
}

/**
 * 告警落点：`ctx.logger.warn`，没有就 `console.warn`。
 *
 * Task 14 §8-6：`warn` 不接日志 = 所有"不致命但要说一声"的事都看不见。这里接上。
 * @param {object} ctx
 * @returns {(message: string) => void}
 */
function makeWarn(ctx) {
  return (message) => {
    try {
      if (typeof ctx?.logger?.warn === 'function') ctx.logger.warn(`agent-team: ${message}`)
      else console.warn(`[agent-team] ${message}`)
    } catch {
      // 日志本身失败不影响业务。
    }
  }
}

/**
 * 信息日志（`ctx.logger.info`，没有就静默）。
 * @param {object} ctx
 * @returns {(message: string) => void}
 */
function makeInfo(ctx) {
  return (message) => {
    try {
      if (typeof ctx?.logger?.info === 'function') ctx.logger.info(`agent-team: ${message}`)
    } catch {
      // 同上。
    }
  }
}

/**
 * 数据根目录：`config.dataRoot` 优先，其次 `paths.dataRoot()`。
 *
 * 配置里给了但不是非空字符串时**回落**（并 `warn`）：一个配置笔误不该让插件拒载，而数据
 * 根目录只能有一个确定答案（`paths.js` 的 `dataRoot()` 对空 `DSH_HOME` 也是同一个判据）。
 * @param {object} [config]
 * @param {(message: string) => void} [warn]
 * @returns {string}
 */
export function resolveDataRoot(config = {}, warn = () => undefined) {
  const wanted = config?.dataRoot
  if (typeof wanted === 'string' && wanted.trim() !== '') return resolve(wanted)
  if (wanted !== undefined && wanted !== null) {
    warn(`config.dataRoot 不是一个非空字符串（收到 ${JSON.stringify(wanted)}），改用默认数据目录`)
  }
  return defaultDataRoot()
}

/**
 * 把 `ctx.get` 包成 `rt.get`：**每次调用都现取**（Task 16 §3.2 —— 服务会在 fiber 重启窗口里
 * 变成 `undefined`，缓存成字段就永远回不来了）。
 * @param {object} ctx
 * @returns {(name: string) => unknown}
 */
function makeGet(ctx) {
  return (serviceName) => {
    try {
      return typeof ctx?.get === 'function' ? ctx.get(serviceName) : undefined
    } catch {
      return undefined
    }
  }
}

/**
 * 开工：造 `rt`、装模块、接事件、挂卸载钩子。
 *
 * **不抛**：所有失败都降级 + `warn`（见模块注释 §1 的判据）。宿主 `inject` 已经保证了
 * 5 个硬依赖在，走到这里的失败都只让某个面变窄。
 *
 * @param {object} ctx - Cordis 插件 ctx。
 * @param {object} [config] - `dataRoot` / `writeRetryMs` / `now`（测试接缝）。
 * @returns {object} `rt`（形状见模块注释 §2）。
 */
export function apply(ctx, config = {}) {
  const warn = makeWarn(ctx)
  const info = makeInfo(ctx)
  const get = makeGet(ctx)
  const now = typeof config.now === 'function' ? config.now : () => Date.now()
  const root = resolveDataRoot(config, warn)
  /**
   * 团队 id → `workspaceId` 的缓存。唯一读者是 `rt.workspacePathOf`（**同步**契约，见下），
   * 唯一写者是 `rt.readTeam`（每读一次刷新一次）与 `rt.teams()`。
   * @type {Map<string, string>}
   */
  const teamWorkspaceCache = new Map()

  /**
   * 身份：`config.pid` 是**测试接缝**（同一进程里模拟两个窗口，见 `state/lock.js` 的 `release`）。
   *
   * 生产路径不传它 —— 那就永远是 `process.pid`，`acquire()` 写进锁文件的 pid 与
   * `isHeld(root, pid)` 问的 pid 是同一个数，行为与没有这个键时逐字节一致。
   */
  const selfPid = Number.isInteger(config.pid) ? config.pid : process.pid

  // 同步的 `acquire()` 抢锁（模块注释 §3）在**读锁之前**有一段 0–50ms 的抖动；装配期没有
  // 别人能和它抢，所以关掉（测试也可以经 `config.acquireOptions` 注入 `kill` / `locks` 接缝）。
  // `__pid` 只给测试：同一进程里模拟"两个窗口"（见 `state/lock.js` 的 `release`）。
  const writeOptions = {
    jitter: 0,
    __pid: selfPid,
    ...(typeof config.acquireOptions === 'object' && config.acquireOptions !== null ? config.acquireOptions : {}),
  }

  // ── ② 写权：启动时的**快照**。之后由 isHeld（写前重试）与定时器维持。 ─────────────
  /** 最近一次 acquire/重试的结论（`{ readOnly, reason }`）。 */
  let writeState = { readOnly: true, reason: '写权尚未确认（启动中）' }
  /** 串行化所有 acquire：两次并发会让两边都判成只读（见模块注释 §3）。 */
  let settleTail = Promise.resolve()
  /** 卸载之后不再做任何 acquire（回调会看到 disposed）。 */
  let disposed = false

  /**
   * 串行地跑一次 `acquire()`，把结论记进 `writeState`。
   *
   * `acquire` 自己会抛（读锁 I/O 失败）—— 那按"不能写"处理，**不**上抛：写权是环境事实，
   * 不是装配错误。
   * @param {'startup' | 'write' | 'timer'} why
   * @returns {Promise<{ readOnly: boolean, reason?: string, changed: boolean }>}
   */
  function ensureWriteAccess(why) {
    const run = settleTail.then(async () => {
      if (disposed) return { ...writeState, changed: false }
      let next
      try {
        next = await acquire(root, writeOptions)
      } catch (error) {
        next = { readOnly: true, reason: `读锁失败：${String(error?.message ?? error)}` }
      }
      const wasReadOnly = writeState.readOnly
      writeState = next
      if (next.readOnly === true && wasReadOnly !== true) {
        warn(`本窗口只读：${next.reason}（写操作会在拒绝前再试一次写权）`)
      }
      if (next.readOnly !== true && wasReadOnly === true && why !== 'startup') {
        info(`另一个窗口已经退出，本窗口恢复了写权（${why}）`)
      }
      return { ...next, changed: wasReadOnly !== next.readOnly }
    })
    // 尾巴只用来串行，不承载结果；失败不留在链上。
    settleTail = run.then(() => undefined, () => undefined)
    return run
  }

  /**
   * **写操作前重试一次写权**（模块注释 §3 的主路径）。
   *
   * 名字叫 `isHeld` 是因为 Task 17 的路由把 `rt.isHeld(root)` 当作写权门禁、Task 10 的物化
   * 把 `rt.canWrite(teamId)` 当作写前探针 —— 这里对接它们：**先**重试一次 `acquire()`，
   * **再**用 `state/lock.js` 的 `isHeld(root)` 回答"此刻锁是不是写着本进程的 pid"。
   *
   * 不用 `writeState.readOnly` 直接回答：那是"上一次 acquire 的结论"，而在"重试 → 回答"
   * 之间对方可能刚好进来。`isHeld` 是落盘门禁用的**同一个**判据，所以两边不会打架。
   *
   * @returns {Promise<boolean>}
   */
  async function isHeldNow() {
    if (disposed) return false
    await ensureWriteAccess('write')
    try {
      return (await isHeld(root, selfPid)) === true
    } catch (error) {
      warn(`读锁失败，按只读处理：${String(error?.message ?? error)}`)
      return false
    }
  }

  // ── ③ 账本：打开的结论可能晚到（`openDb` 是 async），先用一个 promise 占位。 ─────
  /** 交给 `rt.db()` 的那一个 promise（只在装配期算一次）。 */
  const ledgerPromise = openLedger(root, warn)
  /** 已经交出去的账本（卸载时 `close` 它；`openDb` 是异步的，可能还没到）。 */
  let ledger = null
  ledgerPromise.then((db) => {
    ledger = db
  }, () => undefined)

  // ── ④ rt ───────────────────────────────────────────────────────────────────────
  /** 工具面：Task 19/20 往里 push 定义，Task 21 用 `install` 把它们装进各自的会话 scope。 */
  const tools = {
    /** 所有工具定义（Lead + 成员）。 */
    defs: [],
    /** Lead 会话专属（Task 19）。 */
    lead: [],
    /** 成员会话（Task 20）。 */
    member: [],
    /**
     * Task 21 的落点：把 `role` 对应的定义注册进 `agentCtx`（在 `agents.create({ setup })` 里调）。
     * P0 的骨架只把定义摆在 `defs` 上，真正的注册由 Task 21 填。
     * @param {object} agentCtx
     * @param {'lead' | 'member'} role
     * @returns {string[]} 注册了哪些名字。
     */
    install(agentCtx, role) {
      void agentCtx
      void role
      return []
    },
  }

  /**
   * `sessionId → { teamId, agentId, isLead }` 的索引（每次闲置边都要问一次"这是谁的会话"）。
   *
   * 有效期 `SESSION_INDEX_TTL_MS` 内**只读缓存**（命中）；未命中当场重建（见 `rt.locate`）。
   * 索引过期太久会把一条边送到错的成员名下；而每读一次名册建索引的成本是"团队数 × 读一个
   * JSON"，一条闲置边不该每次都付这个成本（12 个成员的团队 = 12 个会话，每个会话每轮结束
   * 一条边）。
   * @type {Map<string, { teamId: string, agentId: string, isLead: boolean }>}
   */
  const sessionIndex = new Map()
  /** 上一次重建 `sessionIndex` 的时间（`rt.now()`）；`NaN` 表示还没建过。 */
  let sessionIndexAt = Number.NaN
  /**
   * 索引寿命（毫秒）。`config.sessionIndexTtlMs` 是测试接缝。
   *
   * 判据显式：**给了有限非负数字才用**，否则用 2000。不要去写
   * `Number.isFinite(Number(config.sessionIndexTtlMs))` —— `Number(undefined)` 是 NaN 但
   * `Number(null)` 是 0，一个"没给"会被悄悄当成"TTL=0"。
   */
  const ttl = config.sessionIndexTtlMs
  const SESSION_INDEX_TTL_MS = typeof ttl === 'number' && Number.isFinite(ttl) && ttl >= 0 ? Math.trunc(ttl) : 2_000

  /**
   * 重建 `sessionId → 成员` 的索引（代价 = 读每个团队一次，见 `rt.locate` 的注释）。
   * @returns {Promise<Map<string, { teamId: string, agentId: string, isLead: boolean }>>}
   */
  async function rebuildSessionIndex() {
    sessionIndex.clear()
    sessionIndexAt = Number.NaN
    // 先 `listTeams` 拿到"目录里有哪些团队"，再逐个读名册 —— 只读目录不行：`listTeams` 的
    // 摘要里没有 `agents`。**再读一次完整名册**而不是用摘要：摘要可能比某个团队的新写入晚
    // 一拍（它在别的团队写完之前就读了目录），用摘要当"团队还在"的判据会让新团队漏掉。
    const listed = await listTeams(root)
    for (const summary of Array.isArray(listed?.teams) ? listed.teams : []) {
      try {
        const team = await readTeam(root, summary.id)
        if (typeof team?.workspaceId === 'string') teamWorkspaceCache.set(team.id, team.workspaceId)
        for (const record of Object.values(team?.agents ?? {})) {
          if (typeof record?.sessionId === 'string' && record.sessionId !== '') {
            sessionIndex.set(record.sessionId, { teamId: team.id, agentId: record.id, isLead: record.id === team.leadId })
          }
        }
      } catch {
        // 一个团队读坏了不该让"我是谁"整体答不出来。
      }
    }
    sessionIndexAt = now()
    return sessionIndex
  }

  const rt = {
    ctx,
    get,
    root,
    version: packageVersion(warn),
    platform: process.platform,
    installError: null,

    // —— 数据面 ——
    dataRoot: async () => root,
    db: async () => ledgerPromise,
    readTeam: async (teamId) => {
      const team = await readTeam(root, teamId)
      // 顺手刷新工作区缓存：`workspacePathOf` 是同步契约，只能读缓存（见下）。
      if (typeof team?.workspaceId === 'string') teamWorkspaceCache.set(teamId, team.workspaceId)
      return team
    },
    writeTeam: (teamId, team) => writeTeam(root, teamId, team),
    mutateTeam: (teamId, fn) => mutateTeam(root, teamId, fn),
    listTeams: () => listTeams(root),

    // —— 宿主服务（惰性） ——
    get agents() {
      return get('agents')
    },
    sessions: ctx?.sessions,

    // —— 写权（§3） ——
    isHeld: isHeldNow,
    canWrite: () => isHeldNow(),
    acquire: () => ensureWriteAccess('write'),
    /** 上一次写权结论的只读快照（**不**触发重试；诊断与 `acquire()` 的返回值同形）。 */
    writeState: () => ({ ...writeState }),

    // —— 别的模块（占位，装配期填） ——
    scheduler: null,
    routes: null,
    tools,
    group: null,

    // —— 落盘 ——
    warn,
    now,

    // —— 给 Task 19/20/21 的问询面（模块注释 §2） ——
    teams: async () => {
      const listed = await listTeams(root)
      const teams = Array.isArray(listed?.teams) ? listed.teams : []
      const out = []
      for (const summary of teams) {
        try {
          const team = await readTeam(root, summary.id)
          if (typeof team?.workspaceId === 'string') teamWorkspaceCache.set(team.id, team.workspaceId)
          out.push({
            id: team.id,
            name: team.name,
            leadId: team.leadId,
            workspaceId: team.workspaceId,
            phase: team.phase,
            halted: team.halted === true,
          })
        } catch {
          // 读不出来的团队不出现在这个"能干活"的清单里（`listTeams` 的 `skipped` 有它）。
        }
      }
      return out
    },
    leadOf: async (teamId) => {
      try {
        const team = await readTeam(root, teamId)
        const lead = team?.agents?.[team.leadId]
        return {
          teamId: team.id,
          leadId: team.leadId,
          agentId: team.leadId,
          name: typeof lead?.name === 'string' ? lead.name : null,
          sessionId: typeof lead?.sessionId === 'string' ? lead.sessionId : null,
        }
      } catch {
        return null
      }
    },
    locate: async (sessionId) => {
      if (typeof sessionId !== 'string' || sessionId === '') return null
      // 快路径：一条 `agent/status` 边只该读**一次**名册 —— 12 个成员的团队就是 12 个会话，
      // 每个会话每轮结束一条边，每条边都整份读一遍所有团队是浪费。
      //
      // 命中即答；**未命中就当场重建索引再答一次**：新会话（刚物化出来的成员）的边如果被
      // "2 秒前的旧索引"挡回去，用户看到的就是"派了没动"。重建的代价只在真正的新会话上付。
      const fresh = Number.isFinite(sessionIndexAt) && now() - sessionIndexAt <= SESSION_INDEX_TTL_MS
      let hit = fresh ? sessionIndex.get(sessionId) : undefined
      if (hit === undefined) {
        const index = await rebuildSessionIndex()
        hit = index.get(sessionId)
      }
      // 未命中 → 重建。**重建失败也要答"不知道"**，不能让异常沿着事件回调冒到宿主。
      if (hit === undefined) return null
      return { teamId: hit.teamId, agentId: hit.agentId, isLead: hit.isLead }
    },
    turnKey: () => `agent-team:${now().toString(36)}:${Math.random().toString(36).slice(2, 10)}`,
  }

  /**
   * 工作区路径：P0 用团队的 `workspaceId` 落一层目录（`workspaceRegistry` 的登记在 Task 10）。
   *
   * `workspacePathOf` 的契约是**同步**取值（`materialize` 直接把它塞进 `meta.cwd`），所以
   * 这里只能读缓存：`teamWorkspaceCache` 由装配期与每次 `readTeam` 之后的刷新填。缓存为空
   * 时回落到 `<root>/workspaces/default` —— 不猜团队在哪个盘上。
   */
  rt.workspacePathOf = (teamId) => workspacePath(root, teamId, teamWorkspaceCache.get(teamId))

  // ── ⑤ 模块装配（顺序即依赖方向） ───────────────────────────────────────────────
  let scheduler = null
  try {
    scheduler = createScheduler(rt)
    rt.scheduler = scheduler
    // 装配期自检（Task 14 §8-7）：串行通道 key 不能撞团队锁 key。拿一个合法的成员 id 形状试一次。
    const probeAgent = 'a_00000000'
    const probeTeam = 't_00000000'
    if (!keysDoNotCollide(root, probeTeam, probeAgent)) {
      warn(`调度器的串行通道 key 与团队锁 key 撞了（root=${root}）：派单事务会被判成 lock-reentered`)
    }
  } catch (error) {
    rt.installError = { where: 'scheduler', message: String(error?.message ?? error) }
    warn(`调度器装不起来（派活全部不可用）：${rt.installError.message}`)
  }

  try {
    const onIdleEdge = createGroup(rt)
    /**
     * 闲置边的**唯一**入口：每次现取 `rt.group`（读不到才用装配期那一把）。
     *
     * 入口持有的是这个 `rt`，工具层（Task 19/20）或测试会把 `rt.group` 换成包装层（记录、
     * 转调）—— 事件泵必须调到**新**那个，而不是闭包里的旧引用。`rt.group` 还是这个函数本身
     * （没人包装）时直接转调 `createGroup` 的真实现。
     */
    rt.group = function group(...args) {
      const current = rt.group
      if (typeof current === 'function' && current !== group) return current.apply(rt, args)
      return onIdleEdge.apply(rt, args)
    }
    // 装配期那一把真实现，摊在 `rt` 上给诊断 / 包装用（`rt.group` 在没人包装时就是它）。
    rt.onIdleEdge = onIdleEdge
  } catch (error) {
    rt.installError = { where: 'group', message: String(error?.message ?? error) }
    warn(`群逻辑装不起来（排队任务补不上 work）：${rt.installError.message}`)
  }

  // 路由：`createRoutes` 在这里造**唯一那把**群通道（Task 15 §9.0 把这件事交给 Task 17）。
  try {
    // `config.checkRuntime` 是**测试接缝**：真装配的 rt 总能通过自检，"自检不 ok 也照挂"这条
    // 规则只有换成一个永远不 ok 的判据才测得到。生产不传 —— 就用 Task 17 的 `checkRuntime`。
    const check = typeof config.checkRuntime === 'function' ? config.checkRuntime : checkRuntime
    const report = check(rt)
    // Task 17 §11.4：`ok:false` **不**阻止挂路由（缺件会以 500 的形式出现在那一个 op 上）。
    if (report.ok !== true) warn(`路由自检：ok=false（缺少 ${(report.missing ?? []).join(', ') || '（未点名）'}）—— 照样挂路由，缺的那几个 op 自己回 500`)
    for (const line of report.warnings ?? []) warn(line)
    rt.routes = createRoutes(rt)
    registerRoutes(ctx, rt)
  } catch (error) {
    rt.routes = null
    rt.installError = { where: 'routes', message: String(error?.message ?? error) }
    warn(`HTTP 路由装不起来（面板没有数据通道）：${rt.installError.message}`)
  }

  // ── ⑥ 事件接线 + 卸载 ─────────────────────────────────────────────────────────
  /**
   * 一个 `agent/status` 边。
   *
   * 顺序不可换（Task 15 §9.1，以它为准而不是计划 Task 18 Step 1 第 3 条）：先 `onIdleEdge`
   * 补 work，`action === 'kick'` 时再 `kickAgent`。只 kick 不补 work，在"这个成员还有排队
   * 任务"时什么都不派（`pickTask` 挑到没 work 的那条，`claimTicket` 回 `no-work`）。
   *
   * `running` 边与"不是本团队的会话"一律不动。**每次闲置只补一条** —— 由 `onMemberIdle`
   * 保证；本函数**不写循环**。
   * @param {object} event - `{ agent, status }`（宿主 `runtime-types.ts:311`）。
   */
  function onAgentStatus(event) {
    if (disposed) return
    const status = event?.status
    // `running` 边什么都不要做：调度器只在"它空了"的时候关心它。
    if (status !== 'idle') return
    if (scheduler === null || rt.group === null) return
    const sessionId = event?.agent?.id
    if (typeof sessionId !== 'string' || sessionId === '') return
    // 不同步等：事件回调不许把一个 turn 拖住（`kickAgent` 本身也是 fire-and-forget）。
    void (async () => {
      try {
        const where = await rt.locate(sessionId)
        if (where === null) return
        const edge = await rt.group(where.teamId, where.agentId)
        if (edge?.action === 'kick') scheduler.kickAgent(where.teamId, where.agentId)
      } catch (error) {
        // `createGroup` 的回调不抛；走到这里说明 `locate` 或 `kickAgent` 抛了。
        warn(`闲置边处理失败（${sessionId}）：${String(error?.message ?? error)}`)
      }
    })()
  }

  /** 定时重试写权的间隔：`config.writeRetryMs`，夹在 [1s, 1h]。 */
  const retryMs = clampInterval(config.writeRetryMs)
  /** 定时器替身（`config.setInterval`）。 */
  const hooks = {
    setInterval: typeof config.setInterval === 'function' ? config.setInterval : null,
  }
  /** 定时器句柄（`setInterval`，或测试注入的 `config.setInterval` 替身）。 */
  let timer = null
  /** `agent/status` 监听解绑函数（由 {@link subscribeStatus} 给出，**总会**是可调用的）。 */
  let offStatus = () => undefined

  ctx.effect(() => {
    // 订阅在最前面：`disposed` 一置位，后面到达的边一律不处理（不 await、不写盘）。
    offStatus = subscribeStatus(ctx, onAgentStatus, warn)
    // 启动时的那次 acquire 不阻塞 apply（它要读盘）：在 effect 里发起，结论写进 writeState。
    void ensureWriteAccess('startup').catch(() => undefined)
    // 定时重试（§3 的第二条路）。测试可以注入 `config.setInterval` 拿一个可手摇的替身。
    const every = hooks.setInterval ?? setInterval
    timer = every(() => {
      if (disposed) return
      // 写权在手时不碰磁盘：每个 tick 只在"当前只读"时才真的重试。
      if (writeState.readOnly !== true) return
      void ensureWriteAccess('timer').catch(() => undefined)
    }, retryMs)
    if (timer !== null && typeof timer.unref === 'function') timer.unref()

    return () => {
      disposed = true
      if (timer !== null && typeof timer.clear === 'function') timer.clear()
      else if (timer !== null) clearInterval(timer)
      timer = null
      offStatus()
      offStatus = () => undefined
      // Task 14 §8-4：dispose 之后到达的边被忽略**并留痕**（`__stats().suppressed`）。
      // 这里在解绑之后 dispose —— 解绑干净的话那个计数就该一直是 0。
      if (scheduler !== null) {
        try {
          scheduler.dispose()
        } catch (error) {
          warn(`scheduler.dispose 抛错：${String(error?.message ?? error)}`)
        }
      }
      // 账本是我们打开的（Task 16 F.5：装配层把 `openDb(root)` 放进 `rt.db`），所以由我们关。
      if (ledger !== null && typeof ledger.close === 'function') {
        try {
          ledger.close()
        } catch {
          // 关不上不影响退出。
        }
      }
      // **不** dispose 任何会话（规格 §4.5）：会话的生命周期归宿主。
    }
  }, 'agent-team: host entry')

  return rt
}

/**
 * 定时重试的间隔：默认 {@link WRITE_RETRY_MS}，夹在 [1s, 1h]。
 * @param {unknown} value - `config.writeRetryMs`
 * @returns {number}
 */
function clampInterval(value) {
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0) return WRITE_RETRY_MS
  return Math.min(MAX_WRITE_RETRY_MS, Math.max(MIN_WRITE_RETRY_MS, Math.trunc(number)))
}

/**
 * 订阅 `agent/status`，**总是**返回一个可调用的解绑函数（即使只订阅了一半、或 `ctx.on`
 * 抛错）—— 卸载时要无条件能解绑。
 *
 * 两种取消方式都接住：Cordis 的 `ctx.on` 返回 disposer；若宿主返回的是一张"事件名 → 监听
 * 集合"的表（个别版本），那就再问一次 `ctx.off`。两条都试，谁在就用谁。
 *
 * @param {object} ctx
 * @param {(event: object) => void} handler
 * @param {(message: string) => void} warn
 * @returns {() => void}
 */
function subscribeStatus(ctx, handler, warn) {
  let off = null
  try {
    if (typeof ctx?.on === 'function') {
      const returned = ctx.on('agent/status', handler)
      if (typeof returned === 'function') off = returned
    }
  } catch (error) {
    warn(`订阅 agent/status 失败（闲置边不会触发补 work）：${String(error?.message ?? error)}`)
  }
  return () => {
    if (off !== null) {
      try {
        off()
      } catch {
        // 已经解绑过了。
      }
      off = null
      return
    }
    try {
      if (typeof ctx?.off === 'function') ctx.off('agent/status', handler)
    } catch {
      // 同上。
    }
  }
}

/**
 * 打开账本；失败**不拒载**，回 `null` 并说明后果（模块注释 §1）。
 *
 * 账本是 `rt.db()` 的唯一来源（Task 16 F.5：快照**不会**自己开库，装配层不给就等于
 * `unread` 恒为 `null`）。打不开的典型原因：`node:sqlite` 在这个构建上没有、数据目录
 * 不可写。两种情况下派活都会一律 `ledger-unavailable`（调度器不派单，但**不崩**），
 * 面板的未读角标显示"—"，其余读面照常 —— 所以是降级，不是失败。
 *
 * @param {string} root
 * @param {(message: string) => void} warn
 * @returns {Promise<object | null>}
 */
function openLedger(root, warn) {
  const failed = (error) => {
    warn(`账本打不开（派活会一律 ledger-unavailable，面板未读显示"—"）：${String(error?.message ?? error)}`)
    return null
  }
  try {
    return Promise.resolve(openDb(root)).catch(failed)
  } catch (error) {
    // `openDb` 是 async 函数，正常情况下不会同步抛；这里兜的是"它被换成了同步实现"。
    return Promise.resolve(failed(error))
  }
}

/**
 * 团队工作区目录（物化的 `meta.cwd`）。
 *
 * P0 的约定：`<root>/workspaces/<workspaceId>`。团队记录里的 `workspaceId` 是**工作区 id
 * 不是路径**（`web-routes.js` 的 `create-team` 缺省给 `'default'`），把它落成数据根目录
 * 下面的一层目录，至少保证"两个团队不共用一个 cwd"，且一定在 `$DSH_HOME` 里（不会因为
 * 用户给了一个离谱的 `workspaceId` 就把会话的根目录指到磁盘别处）。
 *
 * 同步、不落盘：`rt.workspacePathOf` 的契约是同步取值（`materialize` 直接把它塞进
 * `meta.cwd`）。目录由宿主的会话创建过程按需建立。
 *
 * @param {string} root
 * @param {string} teamId
 * @param {string} [workspaceId]
 * @returns {string}
 */
function workspacePath(root, teamId, workspaceId) {
  const segment = safeSegment(typeof workspaceId === 'string' && workspaceId !== '' ? workspaceId : teamId)
  return join(root, 'workspaces', segment)
}

/** 把任意 id 变成一个安全的目录名（去掉路径分隔符、冒号、NUL、`..`）。 */
function safeSegment(value) {
  const text = typeof value === 'string' ? value : ''
  const cleaned = text.replace(/[/\\:\0]/gu, '_').replaceAll('..', '_').trim()
  return cleaned === '' || cleaned === '.' ? 'default' : cleaned
}
