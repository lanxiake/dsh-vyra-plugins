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
 * ## 1. 缺什么会怎样（判据表，fix round 1 / I-2 重写）
 *
 * 上一版这条是自相矛盾的：一边说"缺了 `agents` 就一条活都派不出去 → 必失败"，一边把
 * `agents` 判成降级；还把 `unknown` 与 `no-service` 混成一句（**`mayWake` 对 `no-service`
 * 答 `false`**，只有 `unknown/absent` 才答 `true`）。现在改成一张表，每一行的"用户能否
 * 看出原因"都是可验证的：
 *
 * | 缺什么 | 判据 | 缺了之后**真实**的行为 | 用户能否看出原因 | 处置 |
 * |---|---|---|---|---|
 * | `tools`（inject） | 成员建出来却没有工具面 = 看起来一切正常、什么都干不了 | 插件根本不 `apply` | 插件列表标红 | **必失败**（Cordis `inject`） |
 * | `systemPrompt`（inject） | 成员没有身份，Task 10 明写"没有身份的 Agent 不许存在" | 插件根本不 `apply` | 同上 | **必失败**（Cordis `inject`） |
 * | `sessions` / `sessionController` / `workspaceRegistry`（inject） | 契约面就是这 5 个 | 插件根本不 `apply` | 同上 | **必失败**（Cordis `inject`） |
 * | `agents`（`ctx.get`） | **派不派得动？** 派不动 —— 但不是"全都派不动" | `presence` 回 `{activity:'unknown', reason:'no-service'}`；`mayWake` 对 `no-service` 答 **false** → 闲置边一律 `blocked`，**一条 work 也补不上**。面板看得见"blocked"，日志有一行 `canWake` 的拒绝 | Task 19 的工具必须把 `blocked` 翻成一句人话（"宿主没有 agents 服务"）；产物化回 `no-host` | **降级可跑**（读面 / 路由 / 群逻辑照常；派活**停摆但可见**）—— 与上一版注释说的"派活仍然走得通"相反，这里按 `mayWake` 的**实际**答案写 |
 * | `connection`（`ctx.get`） | 鉴权栅栏 | 路由每请求 **503**（Task 17 的 fail-closed） | 面板数据通道 503 | 降级 |
 * | `webServer`（内层 `ctx.inject`） | 服务晚于插件就绪是常态 | 没有 HTTP 面，工具与调度不受影响 | 面板没有数据 | 降级 |
 * | 账本（`openDb`） | 派不派得动？派不动 | `rt.db()` 回 `null` → 调度器/群逻辑一律 `ledger-unavailable`（`blocked`） | 日志那一行 + 面板未读显示「—」 | 降级 |
 * | 写权（`state.lock`） | 只读是产品的正常形态（规格 §13） | 读面照常；写面 `read-only`（路由 409） | 409 的文案 | 降级 |
 * | `config.dataRoot` 非法 | 一个笔误不该拒载 | 回落 `$DSH_HOME/agent-team` + `warn` | 日志 | 降级 |
 * | `config.pid` 非法 / 不等于 `process.pid` 又没声明 `pidIsOtherWindow` | 手滑设成别人的号 = 把锁写成别人的 | **warn 并忽略**，用 `process.pid`（见 `resolveSelfPid`） | 日志 | 降级 |
 *
 * 所以 `apply` 本身**不抛**：上面"必失败"那几条由 Cordis 的 `inject` 保证，走到函数体时
 * 它们一定在。函数体里的失败一律降级 + 一行 `warn`。
 *
 * **`unknown` 与 `no-service` 的区别**（评审点名的混淆）：
 * - `unknown/absent`（会话还没物化）→ `mayWake` 答 **true**：派得动，这是冷恢复；
 * - `unknown/no-service`（没有 `agents` 服务）、`unknown/query-failed`、`unknown/no-registry`、
 *   `unknown/bad-session-id`、`unknown/unknown-status` → `mayWake` 答 **false**：不派。
 *
 * 一张"缺件时派不派得动"的速查（`dispatch` = 调度器/群逻辑能不能补 work）：
 *
 * | 缺件 | `dispatch` |
 * |---|---|
 * | `agents` 服务 | ❌（`blocked`，`no-service`） |
 * | 账本 | ❌（`ledger-unavailable`） |
 * | `agents` 里的某条会话不存在（还没物化） | ✅（`absent` → 可派 → 物化回 `no-host` 或派出去） |
 * | `connection` / `webServer` | ✅（只影响 HTTP 面） |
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
 * - Task 14 §8-4：**先用 `disposed` 挡住新边、再 `scheduler.dispose()`、最后解绑监听**（与
 *   Task 14 的明文顺序一致；上一版是"先解绑再 dispose"，fix round 1 已改回来）。这样
 *   `__stats().suppressed` 仍然是"解绑**之后**又到达的边"的计数 —— 解绑干净就是 0；在途的
 *   边走的是本文件的 `suppressedInFlight` 那本账（I-3），两者不混。
 * - Task 14 §8-5：**不 await** `kickAgent` / `kick`（`kickWithoutAwait`；用 `config.kick`
 *   探针可测）。
 * - Task 14 §8-6：`warn` 接到 `ctx.logger.warn`（缺省 `console.warn`）。
 * - Task 14 §8-7：`keysDoNotCollide(root, teamId, agentId)` 是 **纯函数**，用固定的
 *   `'t_00000000'` / `'a_00000000'` 形状去试**恒为 true**（等于没检）。fix round 1 改成：
 *   用装配期**真实**的团队 id（`teams()` 里第一个）与那个团队的第一个成员去试；还没有团队
 *   就跳过这一步（不会因为"没有数据"就说"自检通过"）。撞了只 `warn` —— 它是一道防线，
 *   不是装配条件。
 * - Task 15 §9.0/§9.1：`createGroupChannel` **只**由 Task 17 的 `createRoutes` 造一次；
 *   本文件只 `createGroup(rt)`。
 * - Task 15 §9.1：闲置边先 `onIdleEdge`、**再** `kickAgent`，且只在 `action === 'kick'` 时。
 * - Task 16 F.5：`rt.db` **必须**是 `openDb(root)` 的结果（快照不会自己开库）。
 * - Task 17 §11.4：`checkRuntime(rt)` 的 `ok:false` **不阻止**挂路由（只 `warn`）。
 * - Task 11 / 宿主探针：`agent/status` 的 payload 是 `{ status, agent }`，**`agent.id` 就是
 *   会话 id**（`agent.id === agent.session.id`）；没有 `payload.sessionId`。
 *
 * ## 5. 卸载窗口（fix round 1 / I-3）
 *
 * 卸载瞬间，已经有一条边停在 `await` 里是**正常**的（读写都是异步的）。上一版按"解绑即安全"
 * 处理，结果那条边会走到已 `close()` 的账本上，拿到 `write-failed（statement has been
 * finalized）` —— 而调度器已经 dispose，这条错误既派不了单也进不了任何计数器，**`suppressed`
 * 还是 0**，一点痕迹都没有。
 *
 * 现在的做法是**两件一起**：
 * 1. **链路自检**：`onAgentStatus` 的异步链在每个 `await` 之后查 `disposed`（`stopped(where)`），
 *    一看到卸载就在原地停下并 `info` 一行 —— 不写盘、不派单；
 * 2. **有界等待 + 可见**：disposer 先 `scheduler.dispose()` / 解绑，再 `closeLedgerAfterInFlight()`：
 *    等 `inFlight` 归零（最多 1 s），超时就把"还有 N 条在跑"**warn** 出来；`ledgerClosed = true`
 *    之后 `rt.db()` 直接回 `null`，任何还在跑的读拿到 `ledger-unavailable`（判别式，不是异常）。
 *
 * 为什么选"有界等待"而不是"记账 + warn 就完事"：记账能让事故可见，但**派单本身仍然会丢**；
 * 等待 1 s 的代价只在卸载路径上付一次，而它把"在途的那一条边正常跑完"变成了默认结果。
 * "有界"是因为一个卡死的磁盘不该把整个宿主卸载挂住。
 *
 * @module dsh-vyra-agent-team/index
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { createGroup } from './lib/group.js'
import { createRegistry } from './lib/bot/registry.js'
import { createIdentityResolver, installIdentitySection } from './lib/bot/identity-section.js'
import { migrateOnStartup } from './lib/bot/migrate.js'
import { deleteBot, listBots, readBot, writeBot } from './lib/bot/store.js'
import { listTasks } from './lib/bot/tasks.js'
import { createScheduler, keysDoNotCollide } from './lib/scheduler.js'
import { createAssembleHook } from './lib/session/assemble-hook.js'
import { openDb } from './lib/state/db.js'
import { acquire, isHeld } from './lib/state/lock.js'
import { dataRoot as defaultDataRoot } from './lib/state/paths.js'
import { listTeams, mutateTeam, readTeam, writeTeam } from './lib/state/team.js'
import { installToolsFor } from './lib/tools/index.js'
import { checkRuntime, createRoutes, ensureSeedTeam, registerRoutes } from './lib/web-routes.js'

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
 * 本窗口的 pid（**唯一**的 pid 来源，fix round 1 / I-1）。
 *
 * 校验与回落（M-2）：`cordis.patch.yml` 的 `config:` 是用户可编辑的，`config.pid` 不该在
 * 生产里被随手设成别人的号。规则：
 *
 * | `config.pid` | `config.pidIsOtherWindow` | 结果 |
 * |---|---|---|
 * | 缺省 / 非正整数 | — | `process.pid`（不警告：没给就是没给） |
 * | 等于 `process.pid` | — | `process.pid` |
 * | ≠ `process.pid` | `true` | 用它 —— 本窗口在**测试里**扮演"另一个窗口" |
 * | ≠ `process.pid` | 未声明 | **warn 并忽略**，用 `process.pid`（生产哨兵） |
 *
 * @param {object} config
 * @param {(message: string) => void} warn
 * @returns {number}
 */
export function resolveSelfPid(config = {}, warn = () => undefined) {
  const wanted = config?.pid
  if (wanted === undefined || wanted === null) return process.pid
  if (!Number.isInteger(wanted) || wanted <= 0) {
    warn(`config.pid 不是正整数（收到 ${JSON.stringify(wanted)}），已忽略，用 process.pid=${process.pid}`)
    return process.pid
  }
  if (wanted === process.pid) return wanted
  if (config?.pidIsOtherWindow === true) return wanted
  warn(
    `config.pid=${wanted} 与 process.pid=${process.pid} 不同：这是"扮演另一个窗口"的测试接缝，` +
      '要在配置里同时写 pidIsOtherWindow: true 才生效；已忽略，用 process.pid。',
  )
  return process.pid
}

/**
 * 带 `code` 的错误（与 `state/team.js` / `state/lock.js` 的 `withCode` 同形）。
 * @param {Error} error
 * @param {string} code
 * @returns {Error}
 */
function withCode(error, code) {
  error.code = code
  return error
}

/**
 * 数据根目录：`config.dataRoot` 优先，其次 `paths.dataRoot()`。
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
   * **一个 pid 源，三方一致**（fix round 1 / I-1）：`acquire()` 写进锁文件的 pid、`isHeld(root, pid)`
   * 问的 pid、以及落盘门禁 `writeTeam` 读的 pid，都必须是这个数。`writeTeam` 固定读
   * `isHeld(root)` = `process.pid`（`lib/**` 不归本任务动），所以这里的值**只允许**等于
   * `process.pid`：给别的值只有一个后果 —— 本窗口在测试里当"另一个窗口"（见 `config.pidIsOtherWindow`），
   * 此时 `writeTeam` 会以 `read-only` 拒绝，而 `rt.writeTeam` / `rt.mutateTeam` 会先把这个
   * 不一致**说出来**（`read-only-identity-mismatch`），不静默。
   *
   * 校验（fix round 1 / M-2）：`cordis.patch.yml` 的 `config:` 是用户可编辑的，一个手滑的
   * `pid: 1234` 会让本窗口把锁写成别人的 pid。所以 ——
   *   - `config.pid` **不是 `process.pid`** 时，必须同时声明 `config.pidIsOtherWindow: true`
   *     （"我在扮演另一个窗口"）；否则 **warn 并忽略**，用 `process.pid`；
   *   - 不是正整数的一律忽略。
   */
  const selfPid = resolveSelfPid(config, warn)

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

  /**
   * 落盘前的那道"身份自检"（fix round 1 / I-1）：**`writeTeam` 的门禁读的是 `isHeld(root)`
   * = `process.pid`**。本窗口的 pid（`selfPid`）与它不同时，`writeTeam` 一定会以
   * `read-only` 失败 —— 那样调用方只看到"没有写权"，看不出"我以自己的身份持着锁，而这个
   * 身份根本不是落盘门禁认的那个"。
   *
   * 所以这里先问一次 `isHeld(root)`：
   *   - 认的是我（`selfPid === process.pid`，或恰好相等）→ 放行；
   *   - 不认我、但我以 `selfPid` 持着锁 → 抛 `read-only-identity-mismatch`，**点名**原因
   *     （只在"本窗口是另一个窗口的模拟"时出现，见 `resolveSelfPid`）；
   *   - 谁都没持 → 照旧放行，让 `writeTeam` 自己回 `read-only`（那是正常的只读窗口）。
   *
   * @param {string} teamId
   * @param {'write' | 'mutate'} what
   */
  async function assertWriteIdentity(teamId, what) {
    let door = false
    try {
      door = (await isHeld(root)) === true
    } catch (error) {
      warn(`读锁失败（${what} ${teamId}），交给 writeTeam 的只读门禁处理：${String(error?.message ?? error)}`)
      return
    }
    if (door) return
    const mine = selfPid !== process.pid && (await isHeld(root, selfPid).catch(() => false)) === true
    if (!mine) return
    throw withCode(
      new Error(
        `本窗口以 pid ${selfPid} 持锁，但落盘门禁 writeTeam 只认 process.pid=${process.pid}：` +
          `${what} 团队 ${JSON.stringify(teamId)} 会被拒绝（read-only-identity-mismatch）。` +
          '本窗口是"另一个窗口"的模拟，不该在自己名下写团队。',
      ),
      'read-only-identity-mismatch',
    )
  }

  // ── ③ 账本：打开的结论可能晚到（`openDb` 是 async），先用一个 promise 占位。 ─────
  /** 交给 `rt.db()` 的那一个 promise（只在装配期算一次）。 */
  const ledgerPromise = openLedger(root, warn)
  /** 已经交出去的账本（卸载时 `close` 它；`openDb` 是异步的，可能还没到）。 */
  let ledger = null
  /** 账本是否已经关掉（`true` 之后 `rt.db()` 直接回 `null`，不再把一句 `statement has been
   *  finalized` 抛给在途的调用方 —— 见模块注释 §5）。 */
  let ledgerClosed = false
  /** 卸载时等 `ledgerPromise` 落定，好让 `close()` 一定发生在"开完了"之后。 */
  let ledgerSettled = ledgerPromise.then(
    () => undefined,
    () => undefined,
  )
  /**
   * ★ Task 26 A-3：**进程级**的开账本台账（每次 `apply` 各一个，见 {@link trackOpenLedger}）。
   *
   * 宿主把本插件的 ctx 全部 dispose 之后，`ctx.effect` 的 disposer **不一定跑**（探针实测：
   * `host.dispose()` 之后 `rt.db()` 仍是那个账本）。`node:sqlite` 的 `DatabaseSync` 在 Windows
   * 上让目录删不掉，于是任何"挂过插件再销毁宿主"的进程（`test/e2e-p0.mjs` 就是）都会在
   * `%TEMP%` 留下一份**还开着的**账本。
   *
   * 所以关账本不能只有一条路：disposer 一条（正常卸载）、`exit` 一条（进程退出前）。
   * 两条读同一本台账，谁先到谁关，关过的从台账里摘掉 —— 幂等。
   */
  const ledgerBook = trackOpenLedger()
  ledgerPromise.then((db) => {
    ledger = db
    if (db !== null) ledgerBook.add(root, db)
  }, () => undefined)

  /**
   * 在途的闲置边计数（fix round 1 / I-3）。>0 表示"卸载瞬间还有一条边停在 `await` 里"。
   * 卸载时用它做**有界等待**：等它们跑完（或超时）再 `close()` 账本。
   */
  let inFlight = 0
  /** 卸载窗口里"停在检查点"的边数（与调度器的 `suppressed` 是两本账，见卸载顺序的注释）。 */
  let suppressedInFlight = 0
  /** 卸载等待在途边的上界（毫秒）。链最深是"读名册 + 一次真群逻辑"，几十毫秒级。 */
  const UNLOAD_GRACE_MS = 1_000

  /**
   * 卸载时关账本：**有界等待在途边 + 等 `openDb` 落定 + 关**（fix round 1 / I-3）。
   *
   * 为什么"有界等待"而不是"立刻关"：卸载瞬间已经在链上的闲置边还停在某个 `await` 里，它下一
   * 步可能就要读账本；立刻 `close()` 只会把一句 `statement has been finalized` 丢给它，而那时
   * 调度器已经 `dispose()`，这条错误既派不了单、也没人看得见（上一轮就是这样静默的）。
   *
   * 为什么"有界"而不是"等到底"：一个卡死的磁盘不该把整个宿主卸载挂住。上界 {@link UNLOAD_GRACE_MS}
   * （1 s）；超了就把"还有 N 条在跑"**warn** 出来，然后照样关 —— 关了之后 `rt.db()` 回 `null`，
   * 任何还在跑的读都拿到 `ledger-unavailable`（判别式），不是异常。
   *
   * **必须定义在 `apply` 闭包里**：它改的是 `ledger` / `ledgerClosed` / `ledgerSettled` / `inFlight`
   * 这些每次装配各自一份的状态。放在模块作用域会拿到 `undefined`，然后静默什么都不关。
   *
   * 返回一个 Promise：宿主（或测试）可以 `await` 这次的卸载；Cordis 不 await disposer 也没关系，
   * 那段等待自己在后台完成。
   *
   * @returns {Promise<void>}
   */
  async function closeLedgerAfterInFlight() {
    await settle(() => inFlight === 0, UNLOAD_GRACE_MS)
    // 有界等待之后还有在途的边：明说一句（不静默）。
    if (inFlight > 0) {
      warn(`卸载时还有 ${inFlight} 条闲置边在跑（等了 ${UNLOAD_GRACE_MS}ms）：账本照关，它们会拿到 ledger-unavailable`)
    }
    await ledgerSettled
    ledgerClosed = true
    // 关的是台账里那一份（`close` 幂等）：进程退出钩子可能已经先关掉了它。
    // 计数与退出钩子共用（`closed` 只在真的关掉时 +1），但**范围只有本数据根** ——
    // 卸载一个挂载点不许去关另一个挂载点的账本。
    // 关的是台账里那一份（幂等：退出钩子可能已经先关掉了它）。计数与退出钩子共用，
    // 但**范围只有本数据根** —— 卸载一个挂载点不许去关另一个挂载点的账本。
    const closedNow = ledgerBook.close(root)
    if (closedNow) {
      LEDGER_FALLBACK.called += 1
      LEDGER_FALLBACK.closed += 1
    }
  }

  /**
   * 工具面：`install(agentCtx, role)` 是**唯一**的注册入口（Task 21）。
   *
   * ## 为什么它是这个方法，而不是"往 defs 里 push"
   *
   * `materialize` 在 `agents.create({ setup })` 里自己调 `installToolsFor`，那是**会话侧**的
   * 落点；而 `rt.tools` 是**装配侧**给外部的门（宿主、诊断、Task 25 的验收）。两套机制并存
   * 比没有更糟 —— 第一版 `defs` / `lead` / `member` 三个字段永远是空数组，`install()` 恒回
   * `[]`，于是"工具装上了"这件事在装配层**根本观察不到**（Task 25 实测：Lead 会话拿不到任何
   * `team_*`，`rt.tools.defs/lead/member` 全是 0）。
   *
   * 现在三个空字段**删掉**，`install` 直接转调 `installToolsFor`，并把它的报告（含
   * `registered` / `skipped` / `deny` / `denyApplied` / `guard` / `warnings`）**原样**交回去。
   *
   * @param {object} agentCtx 会话 ctx（宿主 `setup(agentCtx)` 交回来的那个）
   * @param {'lead' | 'member'} role
   * @returns {object} `installToolsFor` 的报告（**不是** name 数组 —— 调用方要能看见 guard / deny）
   */
  const tools = {
    install(agentCtx, role) {
      return installToolsFor(agentCtx, role, rt)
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
  /**
   * M1：Bot 注册表（`session → task → Bot` 三层反查）。
   *
   * `sessionIndex` 是给旧调用方看的**扁平投影**；这张表才是新身份判据的真相。
   * 两者都由 {@link rebuildSessionIndex} 一次建出来。
   */
  const registry = createRegistry()
  /** 最近一次建索引时读到的 Bot / 任务（给快照与身份段用，免二次读盘）。 */
  let sessionIndexBots = []
  let sessionIndexTasks = []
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
   * 让 `locate` 的会话索引失效：本窗口**自己**改了名册之后必须调它。
   *
   * 索引的寿命是 `SESSION_INDEX_TTL_MS`（默认 2 秒），而"谁属于哪支团队"恰好在最短的
   * 时间尺度上变（认领 / 解绑 / 物化都会改 `agents[*].sessionId`）。只靠 TTL 的后果是
   * 真实可见的：解绑之后最多 2 秒内 `locate` 仍答"我是 Lead"，那个会话就还能调 `team_*`
   * （真宿主 e2e 实测，2026-12-02）。
   *
   * 只清本窗口的缓存，不重读盘：下一次 `locate` 未命中会自己重建。
   */
  function invalidateSessionIndex() {
    sessionIndex.clear()
    sessionIndexAt = Number.NaN
  }

  /**
   * 重建 `sessionId → 成员` 的索引（代价 = 读每个团队一次，见 `rt.locate` 的注释）。
   *
   * ## M1：走 Bot 注册表（设计 2026-12-02-bot-first-class §3.2 / 计划 T1.5）
   *
   * 旧实现只扫 `teams[*].agents[*].sessionId`，有两个问题：
   *
   * 1. **一 Bot 多条任务时答不出是哪条**（`agents[*].sessionId` 是单值）；
   * 2. **会话搬家就失效**（`agents[*].sessionId` 换成新的，旧会话认不出人）。
   *
   * 现在把 `bots/` 与 `tasks/` 也读进来交给 {@link createRegistry}，它按
   * `session → task → Bot` 三层建索引。**返回形状保持不变**（`{ teamId, agentId, isLead }`），
   * 因为 `lead.js:305` 与 `member.js` 依赖它 —— 换形状是一次不必要的破坏性改动。
   *
   * 迁移还没发生时 `bots/` 与 `tasks/` 都是空的，注册表仍然只靠 `teams[*].agents` 答得出来，
   * 所以**升级到一半也不会失忆**。
   *
   * @returns {Promise<Map<string, { teamId: string, agentId: string, isLead: boolean }>>}
   */
  async function rebuildSessionIndex() {
    sessionIndex.clear()
    sessionIndexAt = Number.NaN
    // 先 `listTeams` 拿到"目录里有哪些团队"，再逐个读名册 —— 只读目录不行：`listTeams` 的
    // 摘要里没有 `agents`。**再读一次完整名册**而不是用摘要：摘要可能比某个团队的新写入晚
    // 一拍（它在别的团队写完之前就读了目录），用摘要当"团队还在"的判据会让新团队漏掉。
    const listed = await listTeams(root)
    const teams = []
    for (const summary of Array.isArray(listed?.teams) ? listed.teams : []) {
      try {
        const team = await readTeam(root, summary.id)
        if (typeof team?.workspaceId === 'string') teamWorkspaceCache.set(team.id, team.workspaceId)
        teams.push(team)
      } catch {
        // 一个团队读坏了不该让"我是谁"整体答不出来。
      }
    }

    // ① 旧路径：团队名册里的 `agents[*].sessionId`（迁移之前只有这个）
    for (const team of teams) {
      for (const record of Object.values(team?.agents ?? {})) {
        if (typeof record?.sessionId === 'string' && record.sessionId !== '') {
          sessionIndex.set(record.sessionId, { teamId: team.id, agentId: record.id, isLead: record.id === team.leadId })
        }
      }
    }

    // ② 新路径：Bot 注册表（Bot 的前台会话 + 每条任务的会话 + 它们的搬家历史）
    let bots = []
    let tasks = []
    try {
      bots = (await listBots(root)).bots
    } catch {
      bots = []
    }
    try {
      tasks = (await listTasks(root)).tasks
    } catch {
      tasks = []
    }
    registry.index({ teams, bots, tasks })
    sessionIndexBots = bots
    sessionIndexTasks = tasks
    // ★ **不要**用注册表覆盖旧路径的结果。
    //
    // 旧调用方（`lead.js:305` / `member.js`）拿到的 `agentId` 必须是**名册里的 agent id**
    // （`a_xxx`），而注册表给的是 `botId`（`b_xxx`）。覆盖会让 `team_list` 之类判成
    // `unknown-agent`（本文件的 `真群逻辑` 那条用例就抓到了）。
    //
    // 两条路分工：
    //   - 旧路径 = `teams[*].agents[*].sessionId`（迁移之前唯一有数据的路）
    //   - 新路径 = `bots[*]` 的前台会话 + `tasks[*]` 的任务会话（迁移之后的权威）
    // 两者**并集**，新路径只在旧路径答不出来时补位，且补位时给的是老名册里对应的 `a_xxx`。
    for (const bot of bots) {
      const legacyAgentId = oldAgentIdOf(bot.id)
      const team = teams.find((item) => Object.hasOwn(item.agents ?? {}, legacyAgentId))
      if (team === undefined) continue
      const isLead = legacyAgentId === team.leadId
      if (typeof bot.foregroundSessionId === 'string' && bot.foregroundSessionId !== '') {
        sessionIndex.set(bot.foregroundSessionId, { teamId: team.id, agentId: legacyAgentId, isLead })
      }
    }
    for (const task of tasks) {
      if (typeof task.sessionId !== 'string' || task.sessionId === '') continue
      const team = teams.find((item) => item.id === task.teamId)
      if (team === undefined) continue
      const legacyAgentId = oldAgentIdOf(task.botId)
      // 只补旧路径答不出来的那些（旧路径的答案优先，免得改变既有语义）
      if (sessionIndex.has(task.sessionId)) continue
      sessionIndex.set(task.sessionId, { teamId: team.id, agentId: legacyAgentId, isLead: legacyAgentId === team.leadId })
    }

    sessionIndexAt = now()
    return sessionIndex
  }

  /**
   * 这个团队的 Lead 在新模型里是哪个 Bot。
   * @param {object[]} bots
   * @param {object} team
   * @returns {string | null}
   */
  function botLeadOf(bots, team) {
    const fromTeam = typeof team?.leadBotId === 'string' ? team.leadBotId : null
    if (fromTeam !== null) return fromTeam
    const mapped = oldAgentIdOf(team?.leadId)
    return bots.some((bot) => bot.id === mapped) ? mapped : (typeof team?.leadId === 'string' ? mapped : null)
  }

  /**
   * `b_00000001` → `a_00000001`（老名册里成员还是用 `a_` 前缀）。
   * @param {unknown} botId
   * @returns {string}
   */
  function oldAgentIdOf(botId) {
    return typeof botId === 'string' && botId.startsWith('b_') ? `a_${botId.slice(2)}` : String(botId ?? '')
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
    // ★ M5：Bot 的增删改（路由层用它，面板的"我的 Bots"再经 HTTP 调路由）。
    //   写成功之后让身份索引失效：Bot 改了名/加了团队，`ownerOf` 的答案就可能变了。
    listBots: async () => {
      try {
        return await listBots(root)
      } catch (error) {
        warn(`列 Bot 失败：${String(error?.message ?? error)}`)
        return { bots: [], skipped: [] }
      }
    },
    /**
     * ★ M5：**同步**版 Bot 列表，给快照用。
     *
     * 快照是 1 Hz 轮询的热路径，不能为它加一次 `await` 读目录；这里读的是
     * {@link rebuildSessionIndex} 最近一次建索引时已经读进来的那份（`sessionIndexBots`）。
     * 代价是慢一拍（最多一个索引寿命），换来的是轮询里零额外 IO。
     */
    botsSnapshot: () => ({ bots: sessionIndexBots }),
    /**
     * ★ M3：「这个成员对应的 Bot 是什么」—— **同步**。
     *
     * `group.js` 的补单要在**团队锁内**决定"这一轮最多补几条"，那里不能 `await` 读盘，
     * 更不能去摸第二个目录（两把锁互相等是最难查的挂死）。所以这里读的是最近一次建索引
     * 已经读进来的那份 `sessionIndexBots`：代价是慢一拍，换来的是锁内零 IO。
     *
     * 名册 id（`a_xxx`）与 Bot id（`b_xxx`）是两套命名，所以两种都试 —— 与
     * `lib/tools/member.js` 的 `botIdCandidatesOf` 同一个道理。
     *
     * @param {string} teamId
     * @param {string} agentId - 名册里的成员 id
     * @returns {object | undefined} 找不到就 undefined（调用方按"名额 1"处理）
     */
    botOf: (teamId, agentId) => {
      void teamId
      if (typeof agentId !== 'string' || agentId === '') return undefined
      const bots = Array.isArray(sessionIndexBots) ? sessionIndexBots : []
      const candidates = agentId.startsWith('a_') ? [`b_${agentId.slice(2)}`, agentId] : [agentId]
      for (const botId of candidates) {
        const bot = bots.find((entry) => entry?.id === botId)
        if (bot !== undefined) return bot
      }
      return undefined
    },
    readBot: (botId) => readBot(root, botId),
    writeBot: async (botId, bot) => {
      const result = await writeBot(root, botId, bot)
      invalidateSessionIndex()
      return result
    },
    deleteBot: async (botId) => {
      const result = await deleteBot(root, botId)
      invalidateSessionIndex()
      return result
    },
    // 账本关掉之后回 `null`：派活一律 `ledger-unavailable`（不派、不崩），而不是把
    // `statement has been finalized` 抛给一个正在卸载的调用方（fix round 1 / I-3）。
    db: async () => {
      await ledgerSettled
      return ledgerClosed ? null : ledgerPromise
    },
    readTeam: async (teamId) => {
      const team = await readTeam(root, teamId)
      // 顺手刷新工作区缓存：`workspacePathOf` 是同步契约，只能读缓存（见下）。
      if (typeof team?.workspaceId === 'string') teamWorkspaceCache.set(teamId, team.workspaceId)
      return team
    },
    // —— 写面：与 `writeTeam` **同一个** pid 判据，不一致就明说（fix round 1 / I-1）——
    writeTeam: async (teamId, team) => {
      await assertWriteIdentity(teamId, 'write')
      const result = await writeTeam(root, teamId, team)
      // ★ 写成功之后让 `locate` 的索引失效：名册变了，"我是谁"的答案就可能变了。
      //   不做这一步的话，认领 / 解绑之后最多 2 秒内 `locate` 仍答旧值 —— 真宿主 e2e 实测：
      //   解绑之后 `locate` 还答"我是 Lead"，于是一个已经放开团队的会话仍能调 `team_*`。
      invalidateSessionIndex()
      return result
    },
    mutateTeam: async (teamId, fn) => {
      await assertWriteIdentity(teamId, 'mutate')
      const result = await mutateTeam(root, teamId, fn)
      // 同上：事务里可能改了 `agents[*].sessionId`（认领 / 解绑 / 物化都在改它）。
      invalidateSessionIndex()
      return result
    },
    listTeams: () => listTeams(root),

    // —— 宿主服务（惰性） ——
    /**
     * 宿主 `agents` 注册表的**接口形状**（不是服务实例本身）。
     *
     * ## 为什么必须包一层（Task 25 实测，D2）
     *
     * `ctx.get('agents')` 给的是宿主服务实例：它的 `create` / `get` 挂在**原型**上，而且是
     * `this`-绑定的。`materialize` 把它当成一个普通对象用（`rt.agents.create({...})`），
     * 直接传实例时 `typeof rt.agents.create` 在去掉绑定后就可能读不到；更要紧的是
     * `presence.js` 的 `activityDetailOf(agents, id)` 会 `get.call(agents, id)` —— 一个**丢了
     * `this` 的裸方法**在真宿主上是 `Cannot read properties of undefined`。
     *
     * 所以这里交出去的是 `{ create, get }` 两个**绑好 this** 的函数，按两个调用方**实际用到**
     * 的成员裁剪：
     *   - `materialize`：`create`（建会话）、`get`（复用前问"那条会话还在不在"）；
     *   - `scheduler.js:327` → `activityDetailOf`：`get`（问活体状态）。
     *
     * 每次现取（与 `sessions` 同样的惰性）：宿主的 `agents` 是 `Service`，配置变更/插件重装会走
     * `UNLOADING → LOADING`，那个窗口里 `ctx.get('agents')` 是 `undefined`。缓存成对象就会把
     * "还没就绪"变成"永远没就绪"。
     */
    get agents() {
      const registry = get('agents')
      if (registry === null || registry === undefined) return registry
      return hostAgentsView(registry)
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
    // 装配期自检（Task 14 §8-7）：串行通道 key 不能撞团队锁 key。用**真实**的团队 id 与成员
    // id 去试（拿固定的 't_00000000'/'a_00000000' 形状去试是恒真，等于没检）。机制本身要
    // 能自己报出来（`keysDoNotCollide` 是纯函数，对同一输入永远同一个答案），所以"自检通过"
    // 现在= "真的拿数据试过"。没有团队就跳过（不算通过，也不算失败）。
    void selfCheckKeyCollision(rt, keysDoNotCollide, warn)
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
    /**
     * 首次启动建一个最小团队（一个 Lead + 空任务板）。
     *
     * 为什么放在装配层而不是 `createRoutes` 里：这是**每次插件启动做一次**的动作，不是"每个
     * 请求顺手建一个"；而且它要在路由挂好之后跑（失败只 warn，不影响端点）。
     *
     * 幂等由 `ensureSeedTeam` 内部保证（`listTeams()` 非空就什么都不做）。失败**不抛**：
     * 建不出团队不该让整个插件装不上，只是面板第一屏是空态。
     */
    const seed = () => {
      ensureSeedTeam(rt)
        .then((result) => {
          if (result.created === true) rt.logger?.info?.('[dsh-vyra-agent-team] 已建最小团队 ' + result.teamId)
          else if (result.reason !== 'exists') warn('最小团队没建起来：' + String(result.reason))
        })
        .catch((error) => warn('最小团队没建起来：' + String(error?.message ?? error)))
    }
    // 走宿主定时器（`ctx.setTimeout` 是 cordis 的 effect 作用域定时器，卸载时自动清）；
    // 拿不到就立刻做，别因此丢功能。
    if (typeof ctx.setTimeout === 'function') ctx.setTimeout(() => seed(), 0)
    else seed()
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
    //
    // **在途计数 + 每步复查 `disposed`**（fix round 1 / I-3）：卸载瞬间已经在链上的边会继续
    // 往下走；`inFlight` 让卸载端知道"还有几条没跑完"，`stopped()` 让这条链一旦看到卸载就
    // 原地停下 —— 不必撞上已 `close()` 的账本，也不必把 `write-failed（statement has been
    // finalized）` 当成业务错误写进日志。
    inFlight += 1
    /** 卸载已经发生？是就不往下走（并留一条 info，计数会告诉卸载端它等到了几条）。 */
    const stopped = (where) => {
      if (!disposed) return false
      suppressedInFlight += 1
      info(`卸载窗口里有一条闲置边停在 ${where}（不派单、不写盘）`)
      return true
    }
    void (async () => {
      try {
        if (stopped('入口')) return
        const where = await rt.locate(sessionId)
        if (stopped('locate 之后')) return
        if (where === null) return
        const edge = await rt.group(where.teamId, where.agentId)
        if (stopped('补 work 之后')) return
        if (edge?.action === 'kick') kickWithoutAwait(scheduler, where.teamId, where.agentId, kickHook)
      } catch (error) {
        if (!disposed) warn(`闲置边处理失败（${sessionId}）：${String(error?.message ?? error)}`)
      } finally {
        inFlight -= 1
      }
    })()
  }

  /** 定时重试写权的间隔：`config.writeRetryMs`，夹在 [1s, 1h]。 */
  const retryMs = clampInterval(config.writeRetryMs)
  /** 定时器替身（`config.setInterval`）。 */
  const hooks = {
    setInterval: typeof config.setInterval === 'function' ? config.setInterval : null,
  }
  /** "叫醒"那一步的测试探针（`config.kick`）：用例用它证明入口**不 await** kick（Task 14 §8-5）。 */
  const kickHook = typeof config.kick === 'function' ? config.kick : null
  /** 定时器句柄（`setInterval`，或测试注入的 `config.setInterval` 替身）。 */
  let timer = null
  /** `agent/status` 监听解绑函数（由 {@link subscribeStatus} 给出，**总会**是可调用的）。 */
  let offStatus = () => undefined
  /** `system-prompt/assemble` 监听解绑函数（同上）。 */
  let offAssemble = () => undefined

  ctx.effect(() => {
    // 订阅**先挂上**（而不是等到 apply 末尾）：边随时可能到达，`disposed` 一置位就一律不处理。
    // 这是**本 effect 的第一个副作用**，所以 `ctx.effect` 的回调先返回时监听已经在位。
    offStatus = subscribeStatus(ctx, onAgentStatus, warn)
    // ★ P1：「普通会话 = 团队 Lead」的**兜底**注入点。认领那一刻 `team_lead` 已经当场装上了
    //   工具；这里管的是它没覆盖到的那几条路（宿主没交 agent.ctx、插件重载、会话在另一个
    //   窗口认领过）—— 每轮装配时按 `rt.locate` 补一次，幂等、出错不打断装配。
    offAssemble = subscribeAssemble(ctx, createAssembleHook(rt), warn)

    // ★ M1：Bot 身份段。每轮按 `context.agent.id` 现算"我是哪个 Bot"。
    //   与上面那个 assemble 钩子是**两件事**：钩子管"把工具补上"，这一段管"知道自己是谁"。
    const identityReport = installIdentitySection(
      ctx,
      createIdentityResolver({
        registry: () => registry,
        // 用最近一次建索引时读到的快照：身份段每轮都会被调到，不能每轮重读盘
        bots: () => sessionIndexBots,
        tasks: () => sessionIndexTasks,
      }),
      warn,
    )
    if (identityReport.installed !== true) {
      warn(`Bot 身份段未装上（${identityReport.reason}）：模型不知道自己是谁，但团队仍可运行`)
    }
    // ★ M0：启动时把老数据迁到 Bot 模型。永不抛，失败了也只是"暂时按旧模型显示"。
    //
    // ⚠️ **必须等写权落定之后再迁**（真机踩到的：面板一片"还没有 Bot"）：
    //   迁移要写 `bots/`，而 `writeBot` 的门禁是 `isHeld(root)` —— 它看的是 `state.lock`。
    //   这一行原本和下面的 `ensureWriteAccess('startup')` **并发发起**，两者没有顺序关系；
    //   迁移先跑到 `writeBot` 时锁文件里写的还是别人的/还没有，于是直接抛 `read-only`，
    //   异常被 `catch` 吞成一行 warn，**数据永远迁不成**，面板就一直是空态。
    //
    //   先 `await` 拿写权，再迁；拿不到写权（另一个窗口确实持锁）就跳过迁移 —— 那是
    //   正确的：那个窗口自己会迁。本窗口在定时重试拿到写权后不再补迁移，因为那时
    //   `bots/` 已由对方写好，`runMigration` 会自己返回 `already-migrated`。
    void ensureWriteAccess('startup')
      .catch(() => undefined)
      .then(() => migrateOnStartup(root, warn))
      .catch(() => undefined)
      // 迁完之后立刻建一次索引：面板首屏就能看到 Bot，而不是等某个会话创建才触发
      .then(() => rebuildSessionIndex().catch(() => undefined))
    // 启动时的那次 acquire 不阻塞 apply（它要读盘）：上面那一串已经把它发起过了，
    // 迁移排在它后面。这里不再重复发起第二次 —— 两次 acquire 会互相排队，多一次没有意义。
    // 定时重试（§3 的第二条路）。测试可以注入 `config.setInterval` 拿一个可手摇的替身。
    const every = hooks.setInterval ?? setInterval
    timer = every(() => {
      if (disposed) return
      // 写权在手时不碰磁盘：每个 tick 只在"当前只读"时才真的重试。
      if (writeState.readOnly !== true) return
      void ensureWriteAccess('timer').catch(() => undefined)
    }, retryMs)
    if (timer !== null && typeof timer.unref === 'function') timer.unref()

    // 卸载本体是 `releaseHostEntry`（与 `rt.dispose()` 同一个函数，Task 26 A-3）。
    return releaseHostEntry
  }, 'agent-team: host entry')

  /**
   * 卸载钩子的**本体**：解绑监听、dispose 调度器、关账本，**不** dispose 任何会话。
   *
   * ★ Task 26 A-3：把它从 `ctx.effect` 的回调里提出来，是为了给 `rt.dispose()` 一个**同一个**
   * 函数（不是第二套卸载实现 —— 两套卸载顺序迟早会分叉）。
   *
   * 为什么需要 `rt.dispose()`：真宿主上 `host.dispose()` **不一定会**跑 `ctx.effect` 的
   * disposer（`test/probes/_tooling/t26-*` 实测：dispose 之后 `rt.db()` 仍回那个账本，
   * `work.sqlite` 还开在进程里，`%TEMP` 的沙箱删不掉）。宿主的行为不由本插件决定，所以
   * "我现在就要卸载干净"必须有一个**我们自己**能调的出口。幂等：重复调用只做一次。
   *
   * @returns {Promise<void>}
   */
  function releaseHostEntry() {
    if (disposed) return Promise.resolve()
    // ── 卸载顺序（Task 14 §8-4：**先 dispose、再解绑**）──
    // `disposed = true` 之后：新到的边在 `onAgentStatus` 入口就返回；已经在链上的边会在
    // 下一个检查点 `stopped()` 里停下并留一行 info。然后才 `scheduler.dispose()`，最后解绑。
    // 这样 `__stats().suppressed` 仍然是"解绑后**又**到达"的计数 —— 解绑干净就是 0（T-14），
    // 而在途的边走的是 `suppressedInFlight` 那本账（I-3），两者不混。
    disposed = true
    if (timer !== null && typeof timer.clear === 'function') timer.clear()
    else if (timer !== null) clearInterval(timer)
    timer = null
    // ① 先 dispose 调度器（Task 14 §8-4 的顺序）。
    if (scheduler !== null) {
      try {
        scheduler.dispose()
      } catch (error) {
        warn(`scheduler.dispose 抛错：${String(error?.message ?? error)}`)
      }
    }
    // ② 再解绑监听。
    offStatus()
    offStatus = () => undefined
    offAssemble()
    offAssemble = () => undefined
    // ③ 账本：有界等待在途边跑完（最多 `UNLOAD_GRACE_MS`），再等 `openDb` 落定，最后关。
    //    **不** dispose 任何会话（规格 §4.5）：会话的生命周期归宿主。
    return closeLedgerAfterInFlight()
      .catch((error) => warn(`卸载时关闭账本失败（忽略）：${String(error?.message ?? error)}`))
  }

  /**
   * 主动卸载（幂等，与 `ctx.effect` 的 disposer 是**同一个**函数）。
   *
   * 正常卸载由宿主调 disposer；宿主**没**调到的时候，装配层 / 测试 / 运维脚本可以调这个，
   * 效果完全一样。返回 Promise：`await` 它就能确保"账本已经关了"。
   *
   * 另有一条与宿主**完全无关**的兜底：`process.on('exit')` 关掉所有还开着的账本
   * （{@link trackOpenLedger}）。
   *
   * @returns {Promise<void>}
   */
  rt.dispose = () => releaseHostEntry()

  return rt
}


/**
 * ★ Task 26 A-3：**整进程共用**的开账本台账与其 `exit` 钩子。
 *
 * 每个 `apply` 一个 `trackOpenLedger()` 句柄（`add` / `close`），但台账与钩子是**一份**：
 * 一次装配一个 `exit` 监听会把退出时的关闭动作重复 N 次（`close` 幂等，所以只是浪费，但
 * 没有必要）。
 */
const OPEN_LEDGERS = new Map()
let ledgerExitHookInstalled = false
/** 兜底链的可证计数（见 `__ledgerFallbackStats`）。 */
const LEDGER_FALLBACK = { install: 0, called: 0, closed: 0, flushed: false }

/**
 * ★ Task 26 A-3：兜底链的**唯一**执行体 —— `exit` 钩子与 `rt.dispose()` 的台账共用它。
 *
 * 计数（{@link __ledgerFallbackStats}）是给用例用的**可证**出口：进程内测不到 `exit` 钩子
 * （那要真退出），但"钩子调的就是这个函数、它真的被叫过、它关掉了什么"都能在进程内断言。
 * @returns {string[]} 这一次真的被关掉的那些数据根
 */
function flushOpenLedgers() {
  LEDGER_FALLBACK.called += 1
  // 已经清空过一次：再进来什么都不做（`exit` 钩子与 `rt.dispose()` 共用这道闸，谁先到谁清）。
  if (LEDGER_FALLBACK.flushed) return []
  LEDGER_FALLBACK.flushed = true
  const closed = []
  for (const root of [...OPEN_LEDGERS.keys()]) {
    if (closeTrackedLedger(root)) closed.push(root)
  }
  LEDGER_FALLBACK.closed += closed.length
  return closed
}

/**
 * 兜底链的计数（**_只读诊断_**）：`install` = `exit` 钩子装了几次（整进程应当是 1），
 * `called` = 兜底执行体真正**接活**几次（每次真关掉一个账本 +1；再进来无账本可关时不涨），
 * `closed` = 一共关掉了几个账本，`flushed` = `exit` 路径是否已经清空过一次（之后新开的账本
 * 会把闸门重新上膛）。`called` 与 `closed` 总是同幅增长 —— 它们证明的是"链路真的跑了"，
 * 不是"函数被碰了一下"。
 *
 *
 * `install: 0` 表示"还没装配过插件"——那时谈"钩子没跑"没有意义（e2e 的 t06 用它区分
 * "退出钩子还没来得及关"与"钩子根本没装"）。
 * @returns {{ install: number, called: number, closed: number }}
 */
export function __ledgerFallbackStats() {
  return { ...LEDGER_FALLBACK }
}

/** 关掉一个数据根上还开着的账本（幂等：关过就摘掉，再调回 `false`）。 */
function closeTrackedLedger(root) {
  const db = OPEN_LEDGERS.get(root)
  if (db === undefined) return false
  OPEN_LEDGERS.delete(root)
  try {
    if (typeof db.close === 'function') db.close()
  } catch {
    // 关不上不影响退出；下一次 `openDb` 会重新开。
  }
  return true
}

/**
 * `apply` 用的那本台账。
 *
 * 为什么不能只靠 disposer：真宿主上 `host.dispose()` 不一定跑 `ctx.effect` 的回调（探针实测），
 * 而一个还开着的 `DatabaseSync` 在 Windows 上让它的目录删不掉。`exit` 钩子里 `close()` 是
 * **同步**的，能跑完 —— 这条路径与宿主是否调了 disposer 无关。
 */
function trackOpenLedger() {
  if (!ledgerExitHookInstalled) {
    ledgerExitHookInstalled = true
    LEDGER_FALLBACK.install += 1
    process.on('exit', flushOpenLedgers)
  }
  return {
    add(root, db) {
      if (db !== null && typeof db === 'object') OPEN_LEDGERS.set(root, db)
      // 又开了一个：这道闸重新上膛（否则"清过一次"之后的挂载点就再也关不掉了）。
      LEDGER_FALLBACK.flushed = false
    },
    close(root) {
      return closeTrackedLedger(root)
    },
    size: () => OPEN_LEDGERS.size,
  }
}

/**
 * 当前还开着的账本数据根（**_只读诊断_**，与 `scheduler.__stats()` 同一个性质）。
 *
 * 用例用它断言"插件卸载之后关干净了"—— 没有这条出口，"关没关"就只能靠删目录成功与否
 * **间接**猜。业务代码**不要**用它做分支。
 * @returns {string[]}
 */
export function __openLedgers() {
  return [...OPEN_LEDGERS.keys()]
}

/**
 * 把宿主的 `agents` 服务包成一个**接口形状**的对象（隐式契约：`create` + `get`，都绑好 `this`）。
 *
 * ## 为什么需要它（Task 25 实测，D2）
 *
 * `materialize` 判"宿主服务在不在"用的是 `typeof rt?.agents?.create !== 'function'`；
 * `presence.activityDetailOf` 用的是 `agents.get` 再 `get.call(agents, id)`。两者读的都是
 * **方法**，不是服务对象本身。把 `ctx.get('agents')` 直接交出去时：
 *
 * - 若宿主把 `create` 定义在原型上、并且内部用了 `this`，读得到 `typeof === 'function'`，
 *   但调用时 `this` 是 `undefined`（`rt.agents.create(...)` 的 `this` 是那个**包装对象**，
 *   不是注册表）→ 真机上就是一次 `Cannot read properties of undefined`；
 * - 若读不到（某些构建把它做成实例自有属性、或换成 getter），`materialize` 直接回 `no-host`。
 *
 * 两种症状在 Task 25 的真机上都表现为"每次派活都在物化处失败"。所以这里**显式**按调用方
 * 实际用到的成员裁剪，并 `bind` 回注册表 —— 交出去的对象的 `this` 是正确的。
 *
 * ## 为什么现取、不缓存
 *
 * `agents` 是 `Service`：配置变更 / 插件重装会走 `INACTIVE → UNLOADING → LOADING → ACTIVE`，
 * 那个窗口里 `ctx.get('agents')` 是 `undefined`。把包装对象缓存下来会把"暂时没有"变成
 * "永远没有"。每次读 `rt.agents` 新建一个**薄**对象（三个属性）的代价可以忽略。
 *
 * 返回的 `get` 在注册表没有这个方法时**不**出现（`undefined`），`materialize` 与本插件都按
 * "没有活体证据"处理（`presence` 归成 `no-registry`）—— 不伪造一个恒回 `undefined` 的 `get`，
 * 那会让"问不到"看起来像"不在"。
 *
 * @param {{ create?: Function, get?: Function }} registry 宿主 `agents` 服务
 * @returns {{ create: Function, get?: Function }}
 */
function hostAgentsView(registry) {
  const view = {}
  if (typeof registry?.create === 'function') view.create = registry.create.bind(registry)
  if (typeof registry?.get === 'function') view.get = registry.get.bind(registry)
  // 保留一个可追溯的引用：诊断/测试可以问"这是哪把注册表的包装"，而不用去猜。
  Object.defineProperty(view, 'registry', { value: registry, enumerable: false })
  return view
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
 * 等 `predicate()` 成立，最多 `ms` 毫秒（每 5 ms 看一次；5 ms 是想让"几十毫秒级的链"在一个
 * 回合里就等到，而不是被一个 20 ms 的轮询拖长）。**不是** sleep 固定时长。
 * @param {() => boolean} predicate
 * @param {number} ms
 * @returns {Promise<void>}
 */
async function settle(predicate, ms) {
  for (let waited = 0; ; waited += 5) {
    if (predicate()) return
    if (waited >= ms) return
    await new Promise((resolve) => setTimeout(resolve, Math.min(5, ms - waited)))
  }
}

/**
 * 装配期自检（Task 14 §8-7）：拿**真实**的团队 id 与成员 id 试 `keysDoNotCollide`。
 *
 * 为什么不能用固定的 `'t_00000000'` / `'a_00000000'` 去试：`keysDoNotCollide` 是纯函数，
 * 对这样一对输入永远答 `true`（`memberQueueKey` 与 `teamLockKey` 的构造里团队锁带 `team:`
 * 前缀、通道带 `member:q:` 前缀），于是"自检"变成了"什么都没检"。
 *
 * 现在：从数据目录里取第一个能读的团队、取它的第一个成员；拿这两个真实的 id 去试
 * （root 也用真实的）。撞了才 `warn`。没有团队、或团队读不出来，就**明说"跳过"**（不算通过）。
 * 不给宿主装载路径加一次读盘负担：它读的是 `rt.teams()`（本来就要读目录），且失败只影响
 * 一行日志。
 *
 * @param {object} rt
 * @param {(root: string, teamId: string, agentId: string) => boolean} collide
 * @param {(message: string) => void} warn
 */
async function selfCheckKeyCollision(rt, collide, warn) {
  try {
    const teams = await rt.teams()
    const team = teams[0]
    if (team === undefined) return
    const fresh = await rt.readTeam(team.id)
    const member = Object.keys(fresh?.agents ?? {})[0]
    if (typeof member !== 'string') return
    if (collide(rt.root, team.id, member) !== true) {
      warn(
        `调度器的串行通道 key 与团队锁 key 撞了（root=${rt.root}，team=${team.id}，agent=${member}）：` +
          '派单事务会被判成 lock-reentered',
      )
    }
  } catch (error) {
    warn(`通道 key 自检没做成（不影响派单）：${String(error?.message ?? error)}`)
  }
}

/**
 * 叫醒一个成员：**发起，不等待**（Task 14 §8-5）。
 *
 * 单独成一个函数是为了让"不 await"这件事**可测**：`config.kick` 可以是一个返回 Promise
 * 的探针，用例断言"边处理完时探针还没结清"（如果入口 `await` 了它，链会卡在探针上）。
 * 生产不传 `config.kick`，就是调度器自己的 `kickAgent`（它是 fire-and-forget）。
 *
 * @param {object} scheduler
 * @param {string} teamId
 * @param {string} agentId
 * @param {(teamId: string, agentId: string) => unknown} [kick]
 */
function kickWithoutAwait(scheduler, teamId, agentId, kick) {
  if (typeof kick === 'function') {
    kick(teamId, agentId)
    return
  }
  scheduler.kickAgent(teamId, agentId)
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
 * 订阅 `system-prompt/assemble`，**总是**返回一个可调用的解绑函数。
 *
 * 与 {@link subscribeStatus} 同一套"两种取消方式都接住"的做法：Cordis 的 `ctx.on` 返回
 * disposer；个别宿主版本要在 `ctx.off` 上再问一次。
 *
 * 订阅失败只是"兜底那条路没有"，主路径（`team_lead` 当场注册）不受影响 —— 所以 `warn`
 * 一行就够，不拒载。
 *
 * @param {object} ctx
 * @param {Function} handler `(assembly, context, next) => Promise<assembly>`
 * @param {(message: string) => void} warn
 * @returns {() => void}
 */
function subscribeAssemble(ctx, handler, warn) {
  let off = null
  try {
    if (typeof ctx?.on === 'function') {
      const returned = ctx.on('system-prompt/assemble', handler)
      if (typeof returned === 'function') off = returned
    }
  } catch (error) {
    warn(`订阅 system-prompt/assemble 失败（认领过的会话要靠 team_lead 当场装工具）：${String(error?.message ?? error)}`)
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
      if (typeof ctx?.off === 'function') ctx.off('system-prompt/assemble', handler)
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
