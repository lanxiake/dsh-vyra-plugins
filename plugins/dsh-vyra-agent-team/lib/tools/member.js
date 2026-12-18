/**
 * 成员的 3 个工具（规格 §9.1；任务书 Task 20）。
 *
 * | 工具 | 参数 | 职责 |
 * |---|---|---|
 * | `team_update` | `task_id`, `[attempt_id]`, `[status]`, `[summary]` / `[error]`, `[note]` | 上报进度 / 追加证据 |
 * | `team_post` | `text`、`pass` | 在群里说一句（**零回声**）；`pass:true` = 沉默 |
 * | `team_ask` | `to`, `question` | 问另一个成员（建一条**子 work**，`from` 是提问者） |
 *
 * ## 三件事只有一处实现
 *
 * - **零回声**：`team_post` 走 `rt.postToGroup`（也就是 `group.js` 的 `postToGroup`），
 *   它既不调 `onUserMessage`、也不建 work。本模块**不**造群通道、**不**碰 `parseMentions`
 *   —— 见 Task 15 §9：`createGroupChannel` 只许 Task 17 造一次，工具层拿不到它，
 *   也不该拿到（它是一把"冒充用户"的凭据）。
 * - **沉默**：`pass:true` 发的就是 `group.js` 的 {@link PASS_TOKEN}，判据（`isPass`）只有
 *   那一处。这里**不**自己写 `'[PASS]'` 字面量，也不自己判"这句话算不算沉默"。
 * - **令牌**：`attempt_id` 必须与名册上那一代**逐字相等**。不等 = stale，**一个字段都不改**
 *   （`[AT]` `state.js:179` 的 `invalidateTaskAttempt` 语义：旧令牌什么都写不了）。
 *
 * ## 迟到错误不许改写任何人（`[AT]` `classifyMemberFailure` 的三条件）
 *
 * 一次上报要**同时**满足三条才允许写：
 *
 * 1. **令牌对**：`task.attemptId === args.attempt_id`（且非空）；
 * 2. **归属对**：`task.assignee === 我`；
 * 3. **状态可迁**：`transitionError(task, status) === null`。
 *
 * 任一条不满足就**只**返回拒绝：不写任务、不改成员状态、不写 `spawnError`。
 * `spawnError` 是**派单失败**的位置（`scheduler.js` 的 `rollbackByToken` 写它），
 * 一条迟到的执行错误不该占那个位置 —— 占了之后面板会把"上一次派单失败了"当成当前事实。
 *
 * ## 与 `[AT]` 有意不同的一处：追加证据也走令牌
 *
 * `[AT]` 的 `agent_teams_update_task` 允许对**终态**任务追加 `acceptanceResults` /
 * `evidence_note`（不重新开工）。这里照做 —— 但**仍然要令牌**：没有令牌的追加，等于允许
 * 一个已经过期的会话往别人的工作记录里写东西。代价是"上一代结束后想补一句"补不了，
 * 必须由当前持有人（或 Lead 的 `team_delegate` 新开一条）来写。
 *
 * @module dsh-vyra-agent-team/tools/member
 */
import { randomUUID } from 'node:crypto'
import { renderReply } from '../delivery.js'
import { PASS_TOKEN, postToGroup } from '../group.js'
import { stopLiveTask } from '../session/stop.js'
import { newTaskId } from '../ids.js'
import { appendEvent, readEvents } from '../state/events.js'
import { __addTask } from '../state/team.js'
import { transitionError, statusFromTasks } from '../tasks.js'

/**
 * 稳定原因码（工具结果的 `code`）。调用方按码分支，**不要**匹配文案。
 *
 * | code | 何时 | 调用方该做什么 |
 * |---|---|---|
 * | `ok` | 成功 | — |
 * | `stale` | `attempt_id` 与名册上的令牌不等 / 缺失；或任务已经结算（令牌已清空） | **不要重试**；等下一次派活 |
 * | `invalid-transition` | `status` 不在规格 §6.2 的迁移表里 | 先报 `in_progress` 再报终态 |
 * | `terminal` | 任务已在终态，`status` 改不动 | 用 `note` 追加证据 |
 * | `unknown-task` | 名册里没有这个任务 id | 检查 id |
 * | `not-assignee` | 这条活不在你名下 | 什么都别做 |
 * | `unknown-session` | 会话不属于任何团队 | 报告装配问题 |
 * | `unknown-agent` | `to` 不在名册 / 已离队 | 用名字重试 |
 * | `self` | `team_ask` 问自己 | 直接答 |
 * | `empty-text` | `team_post` 的正文是空 / 只有空白 | 补正文，或用 `pass:true` |
 * | `empty-question` | `team_ask` 的问题是空的 | 补问题 |
 * | `halted` | 团队 halted / staged | 不要再派 / 发 |
 * | `no-group` | 装配层没接群通道（`rt.postToGroup` 缺失） | 报告装配问题 |
 * | `ledger-unavailable` | `rt.db()` 回 `null` | 报告装配问题 |
 * | `write-failed` | 落盘失败 | 报告 |
 * | `internal` | 其它内部错误 | 报告 |
 *
 * @type {Readonly<Record<string, string>>}
 */
export const MEMBER_TOOL_CODE = Object.freeze({
  OK: 'ok',
  STALE: 'stale',
  INVALID_TRANSITION: 'invalid-transition',
  TERMINAL: 'terminal',
  UNKNOWN_TASK: 'unknown-task',
  NOT_ASSIGNEE: 'not-assignee',
  UNKNOWN_SESSION: 'unknown-session',
  UNKNOWN_AGENT: 'unknown-agent',
  SELF: 'self',
  EMPTY_TEXT: 'empty-text',
  EMPTY_QUESTION: 'empty-question',
  HALTED: 'halted',
  NO_GROUP: 'no-group',
  LEDGER_UNAVAILABLE: 'ledger-unavailable',
  WRITE_FAILED: 'write-failed',
  INTERNAL: 'internal',
})

/** 任务的终态（`constants.js` 的三个值；写成本模块自己的常量免得跨层）。 */
const TERMINAL_STATUS = new Set(['completed', 'failed', 'cancelled'])

/** 一次 `team_update` 最多保留多少条证据（`evidence` 只增不减，得有上限）。 */
const MAX_EVIDENCE = 50

/** 一次 `team_update` 里 `note` 最多多少字符。 */
const MAX_NOTE_CHARS = 4000

/** 渲染成宿主能显示的一段文本。 */
const renderText = (value) => [{ type: 'text', text: typeof value === 'string' ? value : String(value?.message ?? JSON.stringify(value)) }]

/** work 的终态（`constants.js` 的 `TERMINAL_WORK_STATUS`；本地常量，免得跨层）。 */
const TERMINAL_WORK_STATUS = new Set(['done', 'failed', 'stopped'])

/** "任务还开着"的三个状态（`group.js` 的 `OPEN_TASK_STATUS`：**含 `pending`**）。 */
const OPEN_TASK_STATUS = new Set(['pending', 'claimed', 'in_progress'])

/**
 * 同一会话里"同一工具 + 同一参数"连续重复了几次（熔断的计数）。
 *
 * ## 为什么需要它（这是 2026-12-07 事故的最后一道闸）
 *
 * 宿主自己有重复调用告警（`Repeated tool call detected`），但它有两个缺口：
 * ① 只提醒、不拦；② 第 3 次之后**告警本身也不再触发**。
 * 于是"模型发不出不同参数"这件事没有任何东西能止住它 —— 那次跑了 135 步、198 秒，
 * 直到人手动 abort。
 *
 * 这里按**会话 × 工具 × 参数指纹**计数，达到 {@link REPEAT_LIMIT} 就抛硬错误并要求
 * 换路线。计数放在 `rt` 上的一个 WeakMap 里（不落盘：它是一个进程内的看门狗，
 * 重启后重新计数是正确的）。
 *
 * ## 为什么按"连续"而不是"累计"
 *
 * 用户可能真的要对同一条任务追加两次同长度证据 —— 但那时中间会夹着别的调用。
 * 只有**连续**同一参数才说明"模型卡住了"。
 *
 * @param {object} rt
 * @param {string} sessionId
 * @param {string} toolName
 * @param {unknown} args
 * @returns {{ count: number, tripped: boolean }}
 */
function noteRepeat(rt, sessionId, toolName, args) {
  if (typeof sessionId !== 'string' || sessionId === '') return { count: 0, tripped: false }
  if (rt === null || typeof rt !== 'object') return { count: 0, tripped: false }
  // 每个 rt 一份表（Not a WeakMap 键：rt 可能是普通对象；用 Symbol 挂，避免与别处键冲突）。
  const table = rt[REPEAT_STATE] ?? (rt[REPEAT_STATE] = new Map())
  let fingerprint
  try {
    fingerprint = stableFingerprint(args)
  } catch {
    fingerprint = ''
  }
  const key = `${sessionId}\u0000${toolName}`
  const previous = table.get(key)
  const count = previous !== undefined && previous.fingerprint === fingerprint ? previous.count + 1 : 1
  /**
   * ★ 第二道闸：**窗口内同工具失败次数**（不要求逐字节相同）。
   *
   * 「开发」审查指出的漏洞：只按"连续同一参数"计数时，模型只要在 `task_id` / `note` 上
   * 做一点点噪声扰动（多一个空格、换个 note 文案），熔断就形同虚设 —— 每次都是"新参数"，
   * 计数永远回到 1。
   *
   * 所以除了「同一指纹连续 N 次」，再加「同一工具连续 N 次**都失败**」。
   * 后者由调用方在失败时通过 {@link noteToolFailure} 记；成功则清零
   * （成功的调用证明模型没卡住）。
   */
  const failures = previous !== undefined && Array.isArray(previous.failures) ? previous.failures : []
  table.set(key, { fingerprint, count, failures })
  return { count, tripped: count >= REPEAT_LIMIT, failures: failures.length }
}

/**
 * 记一次"同一工具失败"（不看参数是否相同）。
 *
 * 这是熔断的**第二道闸**（见 {@link noteRepeat}）：它防的是"模型每次微调参数但都失败"
 * 那种情况 —— 逐字节指纹判不出来，但"连续 N 次失败"判得出来。
 *
 * 成功时由 {@link clearToolFailures} 清零：一次成功就说明没卡住。
 *
 * @param {object} rt
 * @param {string} sessionId
 * @param {string} toolName
 * @returns {{ failures: number, tripped: boolean }}
 */
function noteToolFailure(rt, sessionId, toolName) {
  if (typeof sessionId !== 'string' || sessionId === '') return { failures: 0, tripped: false }
  if (rt === null || typeof rt !== 'object') return { failures: 0, tripped: false }
  const table = rt[REPEAT_STATE] ?? (rt[REPEAT_STATE] = new Map())
  const key = `${sessionId}\u0000${toolName}`
  const previous = table.get(key) ?? { fingerprint: '', count: 0, failures: [] }
  const failures = [...(Array.isArray(previous.failures) ? previous.failures : []), nowOf(rt)]
  // 只留最近 `FAILURE_WINDOW` 条：这个闸看的是"最近连续几次"，不是历史总量。
  while (failures.length > FAILURE_WINDOW) failures.shift()
  table.set(key, { ...previous, failures })
  return { failures: failures.length, tripped: failures.length >= FAILURE_WINDOW }
}

/** 同一工具连续失败多少次算"卡住了"（比逐字节熔断宽一档：噪声扰动也算）。 */
const FAILURE_WINDOW = 4

/**
 * 一次成功 → 清零失败计数。
 *
 * 不清的话，一次长会话里零散的正常失败（stale / terminal）会累积到窗口上限，
 * 把一条**正常工作**的会话误熔断。
 *
 * @param {object} rt
 * @param {string} sessionId
 * @param {string} toolName
 */
function clearToolFailures(rt, sessionId, toolName) {
  if (typeof sessionId !== 'string' || sessionId === '' || rt === null || typeof rt !== 'object') return
  const table = rt[REPEAT_STATE]
  if (table === undefined) return
  const key = `${sessionId}\u0000${toolName}`
  const previous = table.get(key)
  if (previous === undefined) return
  table.set(key, { ...previous, failures: [] })
}

/**
 * 参数的稳定指纹：键排序后序列化。
 *
 * 为什么不用 `JSON.stringify(args)`：同一个参数集在不同轮次里键序可能不同
 * （模型生成 JSON 的键序并不稳定），那样"逐字节相同"就判不出来，熔断会漏。
 *
 * @param {unknown} value
 * @returns {string}
 */
function stableFingerprint(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(stableFingerprint).join(',')}]`
  const keys = Object.keys(value).sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableFingerprint(value[key])}`).join(',')}}`
}

/**
 * 连续同一参数多少次算"卡住了"。
 *
 * ## ⚠️ 内存计数在重启后归零（「开发」审查指出的高风险项，2026-12-07）
 *
 * 这个计数器挂在 `rt` 的 Symbol 上 —— **进程内**。重启就归零，于是长会话 / 多次重启时
 * "132 次同样的调用"照样可能复发（每次重启又白送 3 次）。
 *
 * 所以 {@link noteRepeat} 之外还有一道**持久**闸：熔断一旦触发，就把
 * `agent.blocked` 标在名册上（走 `lib/failure-class.js` 已有的那条路径），
 * 重启后仍然拦着 —— 那种状态只有"下一轮健康 `turn/end`"或用户手动解除才会清掉。
 */
const REPEAT_LIMIT = 3

/** 挂在 `rt` 上的熔断状态（Symbol 键，不与装配层别的字段抢名字）。 */
const REPEAT_STATE = Symbol.for('dsh-vyra-agent-team.repeat-state')

/**
 * 熔断触发后**落盘**的那条阻塞标记的原因码。
 *
 * 用 `failure-class.js` 认得的 `needs-user` 族：它要求"人来处理"，正好对应
 * "这个成员在打转，需要人看一眼"。
 */
const REPEAT_BLOCK_REASON = 'tool-loop'

/**
 * 熔断触发时把"这个成员在打转"**落盘**（跨重启的持久闸）。
 *
 * ## 为什么内存计数不够
 *
 * `noteRepeat` 的表挂在 `rt` 的 Symbol 上，进程内、重启即归零。于是"每次重启又白送
 * 3 次同样的死循环"—— 长会话 / 频繁重启下，那次 132 次的事故照样可能复发。
 *
 * `agent.blocked` 是**名册上的持久标记**：`lib/failure-class.js` 的
 * `shouldBlockMember` 认它，调度器据此不再给这个成员派活；面板的 `needs-attention`
 * 徽标也会亮。清它只有两条路：下一轮健康 `turn/end`，或用户手动解除
 *（`clear-member-block`）。这正是"需要人看一眼"该有的语义。
 *
 * ## 失败不挡熔断
 *
 * 写名册可能失败（只读窗口 / 锁冲突）。那时**仍然抛熔断错误**（主作用），
 * 只留一行 warn —— 内存计数这一轮还是有效的，下次重启后才会失去保护。
 *
 * @param {object} rt
 * @param {object} exec - 工具执行上下文（取会话 id 定位成员）
 * @param {number} count
 * @returns {Promise<void>}
 */
async function markRepeatBlocked(rt, exec, count) {
  const sessionId = sessionIdOf(exec)
  if (sessionId === null) return
  if (typeof rt?.locate !== 'function' || typeof rt?.mutateTeam !== 'function') return
  let where
  try {
    where = await rt.locate(sessionId)
  } catch {
    return
  }
  if (where === null || typeof where !== 'object' || !filled(where.teamId) || !filled(where.agentId)) return
  try {
    await rt.mutateTeam(where.teamId, (fresh) => {
      const record = isRecord(fresh?.agents?.[where.agentId]) ? fresh.agents[where.agentId] : undefined
      if (record === undefined || record.status === 'removed') return
      // 已经有标记时**不覆盖**（保住最初那条原因 —— 它是排查的线索）。
      if (isRecord(record.blocked)) return
      fresh.agents[where.agentId] = {
        ...record,
        blocked: {
          reason: REPEAT_BLOCK_REASON,
          message: `连续 ${count} 次用完全相同的参数调用 team_update：模型很可能卡在工具参数上，`
            + '需要人看一眼（通常是工具契约太松，或这次的任务描述让它无从下手）。',
          at: nowOf(rt),
          by: 'tool-loop-breaker',
        },
      }
    })
    logLine(rt, `熔断已落盘：成员 ${where.agentId} 标成 blocked（reason=${REPEAT_BLOCK_REASON}）`)
  } catch (error) {
    if (typeof rt?.warn === 'function') {
      rt.warn(`agent-team: 熔断的持久标记写不进去（不影响本次熔断）：${String(error?.message ?? error)}`)
    }
  }
}

/**
 * 一行工具级日志（用户 2026-12-07 第 2 条：「需要尽量打印运行日志，好进行排查和判断」）。
 *
 * ## 为什么死循环那次只能靠人肉解析 851KB 的 jsonl
 *
 * 因为**成功的调用不留痕、失败的调用只回给模型、日志里什么都没有**。排查的人只能看结果，
 * 看不到"它在反复调同一个东西"。
 *
 * 现在每次 `team_update` 都至少留一行（工具名 + 参数 + 结果 + 连续重复次数）。一个正在打转
 * 的会话会在日志里变成十几行一模一样的东西 —— 那是**最容易看懂**的信号。
 *
 * ## 为什么只是控制台，不写事件账本
 *
 * 事件账本是**业务历史**（群消息、任务变更），往里面塞调试日志会污染 `log-tail` 与快照的
 * 事件流。控制台 + `rt.log` 是宿主本来就有的观察面，够了。
 *
 * @param {object} rt
 * @param {string} message
 */
function logLine(rt, message) {
  // ① 结构化通道优先（与 `group.js` 的 `logAt` 同一个出口）：`rt.log.log(level, event, ctx)`。
  //    宿主日志面板按 level 过滤，结构化那条才能被正确归类。
  try {
    if (rt?.log && typeof rt.log.log === 'function') {
      rt.log.log('info', message, { scope: 'tool', tool: 'team_update' })
      return
    }
  } catch {
    // 落到下面。
  }
  if (typeof rt?.log === 'function') {
    try {
      rt.log(`agent-team: ${message}`)
      return
    } catch {
      // 落到下面的 warn。
    }
  }
  if (typeof rt?.warn === 'function') {
    try {
      rt.warn(`agent-team: ${message}`)
    } catch {
      // 日志失败绝不冒泡 —— 它是观察工具，不是功能的一部分。
    }
  }
}

/** 判别式拒绝（不抛）。 */
function refusal(code, message, extra = {}) {
  return { ok: false, code, message, ...extra }
}

/**
 * **硬**拒绝：抛出去，让宿主把它变成 `isError: true` 的工具错误。
 *
 * ## 为什么需要它（2026-12-07 的真机事故）
 *
 * `refusal()` 返回的是 `{ ok: false, message }` —— 宿主认为「工具**成功执行**了，
 * 结果里 `ok` 是 false」。模型收到的是 `isError: false` 的一条**普通文本**，于是它的
 * 合理决策是"我少了个字段，补上再试一次"。
 *
 * 真机后果：一个 Lead 会话为了收尾一条问句任务，**132 次**重复 `team_update({task_id})`，
 * 参数逐字节相同，198 秒后被用户手动 abort。模型每一轮 reasoning 都在写"这次一定带
 * status"，但约束解码让它稳定输出最短合法 JSON —— 它**发不出**不同参数。
 *
 * 软错误 + 无熔断 = 一个稳定的死循环。所以凡是**「参数与意图明显不符、且重试同一个调用
 * 必然同样失败」**的那一类，都必须用硬错误：让模型看到"这是一次失败"，走错误分支
 * （换工具 / 换路线 / 止损），而不是"再试一次"。
 *
 * ## 判据（只有这几类用硬错误，其余仍走 `refusal`）
 *
 * | 情况 | 硬错误？ | 理由 |
 * |---|---|---|
 * | `task_id` / `status` / `note` 全给不全，什么也做不了 | **是** | 重试同一个参数必然同样失败 |
 * | 参数本身合法、只是业务状态不许（stale / terminal / 不是你的活） | 否 | 模型读文案能改（换任务 / 等下一次派活） |
 *
 * @param {string} code
 * @param {string} message
 * @param {object} [extra]
 * @returns {never}
 */
function hardRefusal(code, message, extra = {}) {
  const error = new Error(message)
  error.name = 'AgentTeamToolError'
  // 宿主只看"抛没抛"，但把结构化字段挂上去便于日志与测试断言。
  error.code = code
  error.detail = { ok: false, code, message, ...extra }
  throw error
}

/** 非空字符串。 */
const filled = (value) => typeof value === 'string' && value !== ''

/** 普通对象。 */
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/** 记录像不像一个成员。 */
const isAgent = (record) => isRecord(record) && typeof record.id === 'string' && typeof record.name === 'string'

/** 现在（`rt.now` 是测试接缝）。 */
function nowOf(rt) {
  const value = typeof rt?.now === 'function' ? rt.now() : Date.now()
  return typeof value === 'number' && Number.isFinite(value) ? value : Date.now()
}

/**
 * 一条 work **是不是真的还占着这个成员** —— `group.js` 的 `workHolds` 的**同构实现**。
 *
 * 判据：名册上有**一条没结束的任务**（`pending` / `claimed` / `in_progress`）指着这条
 * work，**并且**这条 work 在账上还没结算（`done` / `failed` / `stopped`）。
 *
 * ⚠️ 这是**第二份**判据。`group.js` 的 `workHolds` 是模块私有的，工具层拿不到
 * （改 `lib/group.js` 去导出它不在本次允许的文件里）。所以这里照抄同一个式子，并配一条
 * **一致性探针**（`test/tools-member.test.mjs` 的"判忙口径与群逻辑同构"）——
 * 用同一批固定输入分别喂给两边，只要有一边改了式子就会变红。
 *
 * 为什么不写 `listOpenWorks(teamId).some(work => work.to === 目标)`：
 * 那把 `waiting` 等**一切非终态**都算成"忙"。群逻辑早就修正过这一点（Task 15 的 I1）：
 * "任务被取消、work 没结算"会让这个成员**永久** `busy`，一单也排不进去。
 *
 * @param {object} team 名册
 * @param {{ id: string, status?: string } | null} work
 * @returns {boolean}
 */
function workHolds(team, work) {
  if (work === null || work === undefined) return false
  if (TERMINAL_WORK_STATUS.has(work.status)) return false
  const tasks = isRecord(team?.tasks) ? team.tasks : {}
  return Object.values(tasks).some((task) => isRecord(task)
    && OPEN_TASK_STATUS.has(task.status)
    && isRecord(task.outgoing)
    && task.outgoing.workId === work.id)
}

/** 从 `exec` 取会话 id（只读两处宿主事实：`agent.id` / `agent.session.id`）。 */
function sessionIdOf(exec) {
  const agent = exec?.agent
  const id = agent?.id ?? agent?.session?.id
  return typeof id === 'string' && id !== '' ? id : null
}

/** 名册里全部成员（含 `removed`），按 id 升序。 */
function allAgents(team) {
  return Object.values(isRecord(team?.agents) ? team.agents : {})
    .filter(isAgent)
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
}

/** 名册里还活着的成员。 */
const liveAgents = (team) => allAgents(team).filter((record) => record.status !== 'removed')

/** 按名字（精确）/ id 找成员。 */
function resolveAgent(team, to) {
  const agents = allAgents(team)
  return agents.find((record) => record.name === to) ?? agents.find((record) => record.id === to)
}

/** 团队不能接活的原因（与 Lead 工具同判据；文案面向成员）。 */
function teamRefusal(team) {
  if (team?.halted === true || team?.phase === 'halted') {
    const why = filled(team?.haltReason) ? `原因：${team.haltReason}` : '没有给出原因'
    return {
      code: MEMBER_TOOL_CODE.HALTED,
      message: `团队已经停止（halted），不再接新的活。${why}。`
        + 'halt 是单向的（P0 没有 resume）。你已经拿到手的活照常做完、照常上报；不要再问人、不要再派人。',
    }
  }
  if (team?.phase === 'staged') {
    return { code: MEMBER_TOOL_CODE.HALTED, message: '团队还在计划审阅阶段（staged）：计划被用户批准之前不接活。' }
  }
  return null
}

/** "我是谁"：只经 `rt.locate`。 */
async function locateCaller(rt, exec) {
  const sessionId = sessionIdOf(exec)
  if (sessionId === null) {
    return { where: null, refusal: refusal(MEMBER_TOOL_CODE.UNKNOWN_SESSION, '这个调用没有会话 id：工具拿不到"我是谁"。') }
  }
  let where
  try {
    where = await rt.locate(sessionId)
  } catch (error) {
    return { where: null, refusal: refusal(MEMBER_TOOL_CODE.UNKNOWN_SESSION, `查找会话 ${sessionId} 失败：${String(error?.message ?? error)}。`) }
  }
  if (where === null || typeof where !== 'object' || !filled(where.teamId) || !filled(where.agentId)) {
    return { where: null, refusal: refusal(MEMBER_TOOL_CODE.UNKNOWN_SESSION, `会话 ${sessionId} 不属于任何团队的成员（rt.locate 回 null）。`) }
  }
  return { where, refusal: null }
}

/** 账本。 */
async function ledgerOrRefuse(rt) {
  let db
  try {
    db = typeof rt.db === 'function' ? await rt.db() : rt.db
  } catch (error) {
    return { db: null, refusal: refusal(MEMBER_TOOL_CODE.LEDGER_UNAVAILABLE, `账本读不出来：${String(error?.message ?? error)}。`) }
  }
  if (db === null || typeof db !== 'object') {
    return { db: null, refusal: refusal(MEMBER_TOOL_CODE.LEDGER_UNAVAILABLE, '账本不可用（rt.db() 没有给出账本）。') }
  }
  return { db, refusal: null }
}

/** 写一条事件（失败不打断业务）。 */
async function noteEvent(rt, teamId, event) {
  const root = typeof rt?.root === 'string' && rt.root !== ''
    ? rt.root
    : await Promise.resolve(typeof rt?.dataRoot === 'function' ? rt.dataRoot() : '').catch(() => '')
  if (!filled(root)) return null
  try {
    await appendEvent(root, teamId, { t: nowOf(rt), ...event })
    return null
  } catch (error) {
    const detail = String(error?.message ?? error)
    if (typeof rt?.warn === 'function') rt.warn(`agent-team: 写事件失败（不影响工具结果）：${detail}`)
    // ★ 返回值是给**调用方**的：事件是群历史 / 面板的依据，写失败必须让用户看见，
    //   不能只进日志（fix round 8）。调用方负责把它并进 `warnings`。
    return `写事件失败：${detail}`
  }
}

// ---------------------------------------------------------------------------
// team_update
// ---------------------------------------------------------------------------

/** `team_update` 定义。 */
function teamUpdateTool(rt) {
  return {
    name: 'team_update',
    description:
      '上报你手上这条活的进度。status 只能按 pending → claimed → in_progress → completed/failed 走'
      + '（不能从 claimed 直达 completed）。必须带上你收到的那枚 attempt_id（过期了就报不进去）。'
      + '任务已经结束后，仍然可以用 note 追加一条证据（不会重新开工）。'
      + '**status 与 note 至少给一个**，只给 task_id 会被直接拒绝。',
    parameters: {
      type: 'object',
      properties: {
        task_id: { type: 'string', description: '任务 id（派活消息里给的那条）' },
        attempt_id: { type: 'string', description: '这一代的令牌（派活消息里给的）；追加证据时也要' },
        // `status` 是**硬必填**（见下方说明）。`'note'` 是哨兵值：语义为"只追加证据、
        // 不改任务状态"，用来替代原先 `anyOf` 里那条"只给 note"的分支 —— 约束解码对
        // `anyOf` 不可靠，而 enum 里的一个值一定可靠。
        status: { type: 'string', enum: ['claimed', 'in_progress', 'completed', 'failed', 'cancelled', 'note'], description: '目标状态；只想追加证据、不改状态时填 note' },
        summary: { type: 'string', description: '完成时的一句话结论（父亲会话会读它）' },
        error: { type: 'string', description: '失败时的原因' },
        note: { type: 'string', description: '追加一条证据 / 备注（任务结束后也能写）' },
      },
      // ★ `task_id` 之外**必须**再给一个能落地的东西，否则这次调用什么也做不了。
      //
      //   曾经 `required` 只有 `task_id`，于是约束解码下模型稳定生成"最短合法参数" =
      //   `{"task_id":"k_xxx"}`，而工具回一句软错误"既没有 status 也没有 note"。
      //   真机后果（2026-12-07，会话 v4.jsonl）：一个 Lead 会话 135 步里 **132 步**在重复
      //   这同一个调用，参数逐字节相同，198 秒后被用户手动 abort，任务卡永远停在 working。
      //
      //   约束解码（constrained decoding）会收敛到"满足 schema 的最短输出"，所以
      //   **schema 是唯一可靠的约束点**：模型不必"想起来"带 status，schema 逼它带。
      //
      //   ⚠️ **2026-12-09 实测：`anyOf` 这层约束没有生效。**
      //
      //   上一版用的是
      //       anyOf: [ { required: ['status'] }, { required: ['note'] } ]
      //   注释当时写"这是标准写法，且各家解码器都支持" —— 那句话是**错的**，至少在本宿主上不成立。
      //   真机日志（member.js 自己的 noteRepeat 计数）：
      //       team_update 拒绝（缺 status/note）task_id=k_ae6aa466 参数={"task_id":"k_ae6aa466"} 连续第 1 次
      //   `JSON.stringify` 是逐字回显，所以那不是"钩子把字段丢了"，是模型**真的只生成了 task_id**。
      //   连发 4 次 → 触发熔断 → 成员 a_f37a89c1 被标 blocked（reason=tool-loop），
      //   Lead 在群里报"team_update 连续报参数不合格，钩子似乎把我的 status/note 丢掉了"。
      //   用户看到的则是"团队卡住了"，而根因是 schema 层没约束住。
      //
      //   修法：把"至少一个"改成**两个互相独立的必填**里挑一个不可能被省掉的形式 ——
      //   直接用 `required: ['task_id', 'status']` 把 status 变成硬必填。
      //
      //   代价与取舍：`status` 的 enum 里补上 `'note'` 这个哨兵值，语义是"我只追加证据、
      //   不改状态"。这样"只写 note"的场景仍然走得通，而 schema 里没有任何可选分支，
      //   约束解码没有"省略"的空间。
      // ★ `attempt_id` 也必须是**硬必填**（2026-12-10 真机第二次根因）。
      //
      //   上面那段注释把机制说透了：约束解码会收敛到"满足 schema 的最短输出"，
      //   而只有 `required` 里的字段才不会被省掉。`status` 修好之后，模型稳定生成的是
      //
      //       {"task_id":"k_...","status":"completed"}      ← 没有 attempt_id
      //
      //   于是它在"缺 attempt_id"上打转：文案越清楚（我把令牌值、照抄样例都写进去了），
      //   它越明白自己缺一个字段，但**它的输出通道里那个字段根本不存在**。
      //   真机表现：成员在 summary 里写"我的工具参数里没有 attempt_id 这个字段可填"。
      //
      //   所以把它加进 required。空串是合法值，留给"任务已结算、令牌已清空"时
      //   纯追加证据（只传 note）那条路 —— 那条路本来就不校验令牌。
      required: ['task_id', 'attempt_id', 'status'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          code: { type: 'string' },
          message: { type: 'string' },
          taskId: { type: 'string' },
          status: { type: 'string' },
          evidence: { type: 'integer' },
        },
        required: ['ok'],
      },
      render: (args, value) => {
        void args
        return renderText(value?.message ?? value)
      },
    },
    async execute(args, exec) {
      const sessionKey = sessionIdOf(exec)
      // ★ 熔断（第一道）：同一会话、同一工具、同一参数连续第 N 次 → 硬错误 + 明确出口。
      //   宿主自带的重复告警只提醒、不拦，而且第 3 次之后连提醒也没有（见 `noteRepeat`）。
      const repeats = noteRepeat(rt, sessionKey, 'team_update', args)
      // ★ 熔断（第二道）：同一工具**连续失败** N 次（不看参数是否相同）。
      //   防的是"模型每次微调参数但都失败"—— 逐字节指纹判不出来，失败计数判得出来。
      const failures = noteToolFailure(rt, sessionKey, 'team_update')
      if (repeats.count > 1) {
        // 每次重复都留痕：这是排查死循环**最直接**的那条线索（132 次同样的调用）。
        // 这里还不知道 teamId（要 locate），所以事件留给后面的失败路径写；
        // 控制台这一行不带 teamId 也够定位。
        logLine(rt, `team_update 第 ${repeats.count} 次连续相同参数 task_id=${String(args?.task_id ?? '')}（连续失败 ${failures.failures} 次）`)
      }
      if (failures.tripped) {
        logLine(rt, `team_update 熔断（失败窗口）：连续 ${failures.failures} 次失败，参数一直在变`)
        await markRepeatBlocked(rt, exec, failures.failures)
        hardRefusal(
          MEMBER_TOOL_CODE.INVALID_TRANSITION,
          `【已熔断】你已经连续 ${failures.failures} 次调用 team_update 都失败了（参数虽然不同，但没有一次成功）。`
            + '继续试下去不会好转。请改用 team_post 把当前进展说明到群里并结束本回合；'
            + '如果你判断这条任务本来就不需要改状态，直接结束即可。',
          { failures: failures.failures },
        )
      }
      if (repeats.tripped) {
        logLine(rt, `team_update 熔断：连续 ${repeats.count} 次相同参数 task_id=${String(args?.task_id ?? '')}，已要求模型换路线`)
        // ★ **落盘**再抛（「开发」审查的高风险项）：内存计数重启就归零，落盘的
        //   `agent.blocked` 才跨重启。写失败不挡熔断本身 —— 抛错才是主作用。
        await markRepeatBlocked(rt, exec, repeats.count)
        hardRefusal(
          MEMBER_TOOL_CODE.INVALID_TRANSITION,
          `【已熔断】你连续第 ${repeats.count} 次用**完全相同的参数**调用 team_update，`
            + '继续这样调用不会得到不同结果。请立刻改用 team_post 把当前进展说明到群里并结束本回合；'
            + '如果这条任务本来就不需要改状态，直接结束即可。不要再调用 team_update。',
          { repeats: repeats.count },
        )
      }

      const taskId = typeof args?.task_id === 'string' ? args.task_id.trim() : ''
      if (taskId === '') return refusal(MEMBER_TOOL_CODE.UNKNOWN_TASK, 'task_id 缺失：要上报哪一条？')

      const located = await locateCaller(rt, exec)
      if (located.refusal !== null) return located.refusal
      const { teamId, agentId } = located.where

      const team = await rt.readTeam(teamId).catch((error) => ({ __error: error }))
      if (isRecord(team?.__error)) {
        return refusal(MEMBER_TOOL_CODE.UNKNOWN_TASK, `读不出团队 ${teamId}：${String(team.__error?.message ?? team.__error)}。`, { teamId })
      }
      const task = isRecord(team?.tasks) ? team.tasks[taskId] : undefined
      if (!isRecord(task)) return refusal(MEMBER_TOOL_CODE.UNKNOWN_TASK, `名册里没有任务 ${taskId}。`, { taskId })

      // ① 归属。先判这一条：别人的活，令牌对不对都不关你的事。
      if (task.assignee !== agentId) {
        return refusal(
          MEMBER_TOOL_CODE.NOT_ASSIGNEE,
          `任务 ${taskId} 不在你名下（它属于 ${task.assignee === null || task.assignee === undefined ? '无主' : task.assignee}）。`,
          { taskId },
        )
      }

      // ② 令牌。`attemptId` 为 `null` = 这一代已经结算过（终态）或还没派 —— 两种都不是"你的这一代"。
      //
      //    ⚠️ **纯追加证据（只有 `note`、没有 `status`）不要求令牌是"当前那一代"**：终态任务
      //    结算时令牌会被清空，而"给已完成的任务补一句证据"正是 `[AT]` 允许的事。所以纯追加只
      //    要求**令牌非空且在这条任务出现过**（当前令牌，或它自己的某条证据记录里记着的旧令牌），
      //    这样"上一代的那个人"补得进去，"谁都不知道令牌的人"补不进去。
      //    带 `status` 的上报必须与**当前**令牌逐字相等。
      const attemptId = typeof args?.attempt_id === 'string' ? args.attempt_id : ''
      /**
       * `'note'` 是 schema 里的**哨兵值**，不是真状态（见该工具 `parameters` 的注释）。
       *
       * 它存在的唯一理由：`status` 变成硬必填之后，"只想追加一条证据、不改状态"
       * 这个场景仍然需要一条合法路径。在这里就把它抹成"没有给 status"，
       * 后面所有状态机逻辑（终态判定、`transitionError`）都不必知道它存在。
       */
      const rawStatus = typeof args?.status === 'string' ? args.status : ''
      const status = rawStatus === 'note' ? '' : rawStatus
      const note = typeof args?.note === 'string' ? args.note.trim() : ''
      const summary = typeof args?.summary === 'string' ? args.summary : ''
      const error = typeof args?.error === 'string' ? args.error : ''
      const appendOnly = status === '' && note !== ''

      if (status === '' && note === '') {
        // ★ 硬错误（见 `hardRefusal` 的注释）。而且**把收到的参数原样回显** —— 模型
        //   反复重试时的核心错觉是"我明明带了 status"。回显它实际收到的 JSON，模型
        //   才可能意识到"我发出去的就是没有"，而不是继续相信自己带了。
        //
        // 回显必须**逐字**（`JSON.stringify` 收到的对象），不要做任何美化或补全：
        //   一旦补上"缺 status"，就正好强化了那个错觉。
        logLine(rt, `team_update 拒绝（缺 status/note）task_id=${taskId} 参数=${JSON.stringify(args ?? {})} 连续第 ${repeats.count} 次`)
        hardRefusal(
          MEMBER_TOOL_CODE.INVALID_TRANSITION,
          `【参数不合格】你这次发来的参数是 ${JSON.stringify(args ?? {})}，只有 task_id，`
            + '既没有 status 也没有 note —— 这样的调用什么也做不了。'
            + '请重新调用一次，并在同一个 JSON 里**同时**写入 status（改状态）或 note（追加证据）之一。'
            + '例：' + JSON.stringify({ task_id: taskId || 'k_xxx', attempt_id: '<你收到的令牌>', status: 'completed', summary: '一句话结论' })
            + '。如果你已经连续两次发出同样的参数，说明你无法生成额外字段 —— 那时请改用 team_post 说明情况并结束本回合，不要继续重试。',
          { taskId, received: args ?? {} },
        )
      }

      if (attemptId === '') {
        /**
         * 空串的两种情形要分开：
         *
         * 1. **纯追加证据（只传 note、不改状态）** —— 这是模块注释里承诺过的能力：
         *    "终态任务补得进去"。任务结算时 `attemptId` 会被清空（`scheduler` 的结算路径），
         *    那条任务自己的会话此后**拿不出任何令牌**。要求令牌就等于让这条能力永不可达
         *    （2026-12-02 评审 B-2 点过这个自相矛盾：能力承诺了，判据把它锁死）。
         *    纯追加不改变状态，方向安全，所以不校验令牌 —— 与 `team_cancel` 同理。
         *
         * 2. **带 status 的上报** —— 仍然必须带令牌，否则任何人都能改任何任务的状态。
         *    这里回一句能照抄的完整参数。
         */
        if (appendOnly) {
          // 走到下面共用落盘路径即可；`nextStatus` 会是 null，只追加 evidence。
        } else {
          // ★ 2026-12-10 真机：模型漏带 attempt_id 时会**原样重发**到熔断。
          //
          //   会话日志里它连发三次 `{"status":"in_progress","task_id":"k_..."}`
          //   —— 令牌字段整个没有。只描述"令牌是哪一个"不够，模型（弱模型尤其）
          //   读不出「必须由我把它填进参数里」；后来 `attempt_id` 进了 `required`
          //   才从输出层根治，这段文案是第二道保险：给一条改一个字就能用的样例。
          const tokenHint = task.attemptId ?? ''
          const example = JSON.stringify({
            task_id: taskId || 'k_xxx',
            attempt_id: tokenHint === '' ? '<派活消息里给你的那枚令牌>' : tokenHint,
            status: 'completed',
            summary: '一句话结论',
          })
          return refusal(
            MEMBER_TOOL_CODE.STALE,
            `【缺参数】你这次发来的参数里 attempt_id 是空的 —— 这不是"令牌过期"，是**少填了一个必填字段**，重发同样的参数永远还是这个结果。`
              + `这一单当前的令牌是 ${tokenHint === '' ? '（任务已结算，没有令牌；要补话请只传 note）' : tokenHint}。`
              + '请**原样照抄**下面这一行，只改 status 与 summary 里的内容：'
              + example
              + '。如果你已经连续两次发出同样的参数，说明你无法生成额外字段 —— 那时请改用 team_post 说明情况并结束本回合，不要继续重试。',
            { taskId, currentAttemptId: task.attemptId ?? null, received: args ?? {} },
          )
        }
      }
      // ★ 纯追加证据（只 note、不改状态）在**令牌为空**时放行，但**带了错误令牌仍拒绝**。
      //
      //   为什么区分"空"与"错"：
      //   - 空 = "我这条会话拿不到令牌"（终态结算后令牌被清空），这正是
      //     模块注释承诺过的"终态任务补得进去"。方向安全（不改状态），放行。
      //   - 错 = "我给了一个不属于这一代的令牌"。这不是缺信息，是**主张错误**：
      //     它可能是别的任务/别人那一代的令牌，放行就等于让 stale 的调用往这条
      //     工作记录里写东西（`tools-member.test.mjs` 有专门的用例钉这一点）。
      const known = attemptId === ''
        || task.attemptId === attemptId
        || (Array.isArray(task.evidence) && task.evidence.some((item) => isRecord(item) && item.attemptId === attemptId))
      const appendWithNoToken = appendOnly && attemptId === ''
      if (!known && !appendWithNoToken) {
        return refusal(
          MEMBER_TOOL_CODE.STALE,
          `stale：你带的 attempt_id 不是任务 ${taskId} 当前的这一代。`
            + '这一单已经过期（被重派 / 已经结算 / 你拿的是旧的令牌）：不要重试，等下一次派活。',
          { taskId, currentAttemptId: task.attemptId ?? null },
        )
      }
      if (status !== '' && task.attemptId !== attemptId) {
        return refusal(
          MEMBER_TOOL_CODE.STALE,
          `stale：你带的 attempt_id 不是任务 ${taskId} 当前的这一代。`
            + '这一单已经过期（被重派 / 已经结算 / 你拿的是旧的令牌）：不要重试，等下一次派活。',
          { taskId, currentAttemptId: task.attemptId ?? null },
        )
      }

      // ③ 状态迁移。终态单独给一个 code（`terminal`），因为"追加证据"那条路是给它的。
      let nextStatus = null
      if (status !== '') {
        if (TERMINAL_STATUS.has(task.status) && status !== task.status) {
          return refusal(
            MEMBER_TOOL_CODE.TERMINAL,
            `「${task.status}」是终态，不能再改成「${status}」（终态没有出边）。要补一句话就用 note。`,
            { taskId, status: task.status },
          )
        }
        const why = transitionError(task, status)
        if (why !== null) return refusal(MEMBER_TOOL_CODE.INVALID_TRANSITION, why, { taskId, status: task.status })
        nextStatus = status === task.status ? null : status
      }

      if (note.length > MAX_NOTE_CHARS) {
        return refusal(MEMBER_TOOL_CODE.INVALID_TRANSITION, `note 太长（${note.length} 字，上限 ${MAX_NOTE_CHARS}）。`, { taskId })
      }

      // ④ 一次落盘。锁内重判令牌 —— 锁外那次只是"给人话"，权威在这里。
      //    **不写 `spawnError`、不改成员状态**：见模块注释的"迟到错误"。
      let evidenceCount = 0
      let applied = null
      let stale = false
      try {
        await rt.mutateTeam(teamId, (fresh) => {
          const current = isRecord(fresh?.tasks) ? fresh.tasks[taskId] : undefined
          if (!isRecord(current) || current.assignee !== agentId) {
            stale = true
            return
          }
          // 锁内重判令牌（判据必须与锁外**逐字同源**，否则锁外放行、锁内判 stale，
          // 用户看到的是"它说成功了但没生效"）：
          //   - 带状态的上报 → 必须对当前令牌；
          //   - 纯追加 + 令牌为空 → 放行（终态结算后令牌已清空，方向安全）；
          //   - 纯追加 + 令牌非空 → 仍要认得（对当前这一代，或这条任务记录过的旧令牌）。
          const stillKnown = nextStatus === null
            ? (attemptId === ''
                || current.attemptId === attemptId
                || (Array.isArray(current.evidence) && current.evidence.some((item) => isRecord(item) && item.attemptId === attemptId)))
            : current.attemptId === attemptId
          if (!stillKnown) {
            stale = true
            return
          }
          const at = nowOf(rt)
          if (note !== '') {
            const list = Array.isArray(current.evidence) ? current.evidence.slice() : []
            list.push({ at, by: agentId, text: note, attemptId: nextStatus === null ? null : attemptId })
            // 只增不减，但有上限：丢掉最旧的。
            while (list.length > MAX_EVIDENCE) list.shift()
            current.evidence = list
            evidenceCount = list.length
            current.updatedAt = at
          }
          if (nextStatus !== null) {
            current.status = nextStatus
            current.updatedAt = at
            if (nextStatus === 'completed') {
              current.result = { summary: summary === '' ? '' : summary, at, by: agentId }
            } else if (nextStatus === 'failed') {
              current.failure = { code: 'member-reported', message: error === '' ? '（没有给原因）' : error, at, by: agentId, attemptId }
            }
            // 结算 = 这一代结束：令牌清空（之后任何**带状态**的旧令牌上报都会 stale）。
            // 注意：证据里记着的令牌仍然允许"纯追加"（见上面的判据），结算时追加的那一条
            // 故意不带令牌（`attemptId: null`），所以它不会反过来给旧令牌续命。
            if (TERMINAL_STATUS.has(nextStatus)) current.attemptId = null
          }
          // ★ 成员状态跟着名下任务走（用户 2026-12-04：架构师没活却报"正在干活"）。
          //
          //   `status` 曾经只在派单时写成 `working`，**没有任何路径写回 `idle`**：
          //   `settleAndReply` 结算了 work、任务也进了终态，成员却挂着 `working` ——
          //   Lead 的 `team_list` 据此回答"他正在干活"，而事实是他手上一件事都没有。
          //
          //   这里不直接写 `idle`，而是**按名下任务回算**：并发 > 1 时，这个人可能刚
          //   交掉一条、另一条还在跑 —— 一刀切成 `idle` 会让 `team_list` 反过来撒谎。
          //   判据与派单闸门同源（`statusFromTasks`），不引进第二套"在不在忙"的定义。
          const member = isRecord(fresh?.agents?.[agentId]) ? fresh.agents[agentId] : undefined
          if (member !== undefined && member.status !== 'removed') {
            const next = statusFromTasks(fresh, agentId)
            if (member.status !== next) fresh.agents[agentId] = { ...member, status: next }
          }
          applied = current.status
        })
      } catch (error2) {
        return refusal(
          MEMBER_TOOL_CODE.WRITE_FAILED,
          `上报失败（写名册被拒）：${String(error2?.message ?? error2)}。`,
          { taskId },
        )
      }

      if (stale) {
        return refusal(
          MEMBER_TOOL_CODE.STALE,
          `stale：任务 ${taskId} 这一代在你上报的过程中被改掉了（重派 / 结算）。不要重试，等下一次派活。`,
          { taskId },
        )
      }

      const eventWarning = await noteEvent(rt, teamId, {
        kind: 'task-update',
        task: taskId,
        by: agentId,
        attemptId,
        status: nextStatus,
        ...(note === '' ? {} : { note }),
        ...(nextStatus === 'failed' ? { error } : {}),
      })
      const parts = []
      if (nextStatus !== null) parts.push(`任务 ${taskId} → ${nextStatus}`)
      if (note !== '') parts.push(`追加了第 ${evidenceCount} 条证据`)
      // ★ 成功路径也留一行。死循环排查最缺的就是"它在反复调同一个东西"这个信号 ——
      //   而那个信号只有把**每一次**调用都记下来才看得出来。
      logLine(rt, `team_update 成功 task_id=${taskId} status=${nextStatus ?? '(无)'} note=${note === '' ? 0 : note.length}字 证据=${evidenceCount}`)
      // 成功 → 清零"连续失败"计数（见 `clearToolFailures`：不清会把正常会话误熔断）。
      clearToolFailures(rt, sessionKey, 'team_update')

      // ★ 进了终态就**必须**把这一单收干净：结算 work + 把结果交回派活人。
      //   第一版没有这一步 —— work 永远 `running`，成员被永久判成 busy，Lead 也永远看不到结果。
      let work = null
      let reply = null
      if (nextStatus !== null && TERMINAL_STATUS.has(nextStatus)) {
        const report = nextStatus === 'completed' ? summary : (error === '' ? '' : error)
        const settled = await settleAndReply(rt, { teamId, taskId, agentId, status: nextStatus, summary: report })
        work = settled.work
        reply = settled.reply
        if (work !== null) parts.push(`work ${work.id} → ${work.status}`)
        if (reply.delivered === true) parts.push('结果已交回')
        else if (reply.reason !== REPLY_REASON.NO_WORK) parts.push(`结果没交回去（${reply.reason}）`)
      }

      return {
        ok: true,
        code: MEMBER_TOOL_CODE.OK,
        taskId,
        status: applied,
        evidence: evidenceCount,
        message: `${parts.join('；')}。`,
        ...(work === null ? {} : { work: { id: work.id, status: work.status } }),
        ...(reply === null ? {} : { reply }),
        // ★ 事件写失败**不影响**结果（群历史 / 面板少一条记录），但用户必须能看见
        //   （fix round 8：以前只进日志，工具照样回 `ok:true`）。
        ...(eventWarning === null ? {} : { warnings: [eventWarning] }),
      }
    },
  }
}

// ---------------------------------------------------------------------------
// 收尾：任务进终态 → 结算它的 work → 回递 Lead
// ---------------------------------------------------------------------------

/**
 * 任务终态 → 对应的 work 该落到哪个状态。
 *
 * 三个终态各有各的语义，**不能**都写成 `stopped`：
 *   - `completed` → `done`（活干完了，work 的结果就是成员交的那句话）；
 *   - `failed`    → `failed`（干过、没干成）；
 *   - `cancelled` → `stopped`（没干完就停了，与 `team_halt` 同一个词）。
 */
const TERMINAL_WORK_STATUS_OF = Object.freeze({
  completed: 'done',
  failed: 'failed',
  cancelled: 'stopped',
})

/**
 * 收尾时的**错误分类**（fix round 7）。
 *
 * ## 判据
 *
 * 收尾要写两个地方（账本里的 work、名册外的 Lead 会话）。两处都可能出错，但错误分两种，
 * 处理方式**必须不同**：
 *
 * | 种类 | 例子 | 处理 |
 * |---|---|---|
 * | **调用形状 / 编程错误** | `db` 是 Promise（漏 `await`）、`db.getWork` 不是函数、`followup` 不存在 | **直接抛** |
 * | **运行期可重试** | `SQLITE_BUSY`、`SQLITE_LOCKED`、`work_not_found` | warn 一行，交给对账 |
 *
 * 为什么要分：fix round 6 的真凶就是这两类被一视同仁了 —— `rt.db()` 漏了 `await`，
 * `Promise.getWork` 是 `undefined`，抛出来的 `TypeError` 落进宽 catch，只 warn 一行，
 * **收尾照常返回 `ok:true`**，work 永远 running。功能静默失效，而记录里只有一句"交给对账"。
 *
 * 反过来的错误（把"数据库忙"也抛出去）同样不对：成员已经做完了活，逼他因为一次锁冲突重做一遍，
 * 损失比"晚一点结算"大得多。
 *
 * ## 为什么形状检查放在 try 之外
 *
 * {@link assertLedgerShape} 在进 `try` 之前就判 —— 形状不对是**装配期**就该炸的事，
 * 不该等到"碰巧用到了某个方法"才炸（那样还会被记成运行期错误）。
 */
const RETRYABLE_LEDGER_CODES = Object.freeze(new Set([
  'SQLITE_BUSY',
  'SQLITE_LOCKED',
  'SQLITE_BUSY_SNAPSHOT',
  'SQLITE_PROTOCOL',
  // 账本里没有这一行：交给对账（它手里有全量重算的口径），不是编程错误。
  'not_found',
]))

/**
 * 这个账本错误是不是**运行期、可重试**的那种？
 * @param {unknown} error
 * @returns {boolean}
 */
function isRetryableLedgerError(error) {
  const code = typeof error?.code === 'string' ? error.code : null
  if (code !== null && RETRYABLE_LEDGER_CODES.has(code)) return true
  // 驱动把 `SQLITE_BUSY` 包了一层时，`code` 可能不在顶层，只能看 message。
  const message = String(error?.message ?? error)
  return /\bSQLITE_(BUSY|LOCKED)\b|database is locked|database table is locked/i.test(message)
}

/**
 * 账本必须长这样。形状不对就**抛**（`TypeError`），不返回 `false` —— 调用方不该有能力
 * "看见了却继续往下跑"。
 *
 * @param {unknown} db
 * @returns {void}
 */
function assertLedgerShape(db) {
  if (db === null || db === undefined) return   // 没有账本：`settleAndReply` 自己会跳过结算
  if (typeof db !== 'object' || typeof db.then === 'function') {
    throw new TypeError(
      'agent-team: 账本形状不对（拿到了 Promise 或非对象）。`rt.db()` 是 async 的，必须 `await` 它 ——'
      + ' 这正是 fix round 6 的缺陷形态，不许静默降级。',
    )
  }
  for (const method of ['getWork', 'settleWork']) {
    if (typeof db[method] !== 'function') {
      throw new TypeError(`agent-team: 账本上 ${method} 不是函数（账本形状不对）—— 这是装配/编程错误，不是数据库忙。`)
    }
  }
}

/** 回递结果的原因码（`reply.reason`）。 */
const REPLY_REASON = Object.freeze({
  /** 回递了。 */
  OK: 'delivered',
  /** 这条任务没有对应的 work（不是派活来的，或者边已经丢了）—— 没人可回递。 */
  NO_WORK: 'no-work',
  /** 名册里找不到派活人，或者他自己就是收尾人（Lead 给自己的活）。 */
  NO_TARGET: 'no-target',
  /** 宿主注册表里没有派活人的活体会话（他用另一个窗口跑的，或者已经关了）。 */
  NO_SESSION: 'no-session',
  /** `agent.followup` 抛错。 */
  FOLLOWUP_FAILED: 'followup-failed',
})

/**
 * 收尾这一刻要做的两件外部动作：**结算 work**，**回递 Lead**。
 *
 * ## 为什么是这里
 *
 * "任务进了终态"与"它的 work 该结束了"是同一件事的两面，但第一版里**没有任何代码**
 * 把后者做了：`settleWork` 只出现在 `stopped` / `failed` 那些**异常**分支上，
 * 正常收尾（`completed`）一条都没有。于是 work 永远 `running`、名册 `completed`，
 * 状态分叉；而且 `workHolds` 会认为"这个成员还占着"，把它**永久判成 busy**
 * （Task 15 I-1 修过一次的同一类问题，这次出现在成功路径上）。
 *
 * 所以终结者就指派给"把任务推到终态的那一次上报"本身 —— 见 {@link teamUpdateTool}。
 *
 * ## 与名册写入的关系（允许的中间态）
 *
 * 名册的终态写在 `rt.mutateTeam` 里（团队锁内，原子）；`settleWork` 写在**账本**里
 * （另一个 SQLite 连接，不在团队锁内）。两者**没有**跨存储的分布式事务，所以可能出现
 * "名册已 completed、账上还 running"这一小段窗口。这是**允许**的，理由三条：
 *
 * 1. 它不会**永久**存在：本函数在名册写成功之后**立刻**执行，失败也只 warn 不抛（收尾本身
 *    必须成功 —— 成员已经做完了活，不该因为记账失败被逼着重报）。
 * 2. 它偏向安全的一侧：`workHolds` 读到"还没结算"只会让成员**多忙一会儿**，
 *    对账（`group.js` 的 `reconcile`）会发现"任务终态但 work 未结算"并把它收掉。
 * 3. 反过来的顺序（先结算 work 再写名册）更糟：work 已经 `done` 而任务还 `in_progress`，
 *    成员会被判成 idle 而**重新接活**，同一单干两遍。
 *
 * @param {object} rt
 * @param {object} input
 * @param {string} input.teamId
 * @param {string} input.taskId
 * @param {string} input.agentId 收尾的人
 * @param {'completed' | 'failed' | 'cancelled'} input.status
 * @param {string} input.summary 交给 Lead 的那句话（completed 用 `result.summary`，别的用原因）
 * @returns {Promise<{ work: object | null, reply: object }>} 写进工具结果，便于对账与面板展示
 */
async function settleAndReply(rt, { teamId, taskId, agentId, status, summary }) {
  // ★ `rt.db()` 是 **async** 的（`index.js` 的 `db: async () => { await ledgerSettled; ... }`）。
  // 漏一个 `await` 拿到的是 **Promise**：`Promise.getWork` 是 `undefined`，下面那句
  // `db.getWork(...)` 抛 `is not a function`，被本函数的 try/catch 吞掉 → 只 warn 一行，
  // 收尾照常成功。**单测全绿、真宿主全红**的根因就是这个（fix round 6）。
  // 全仓其余 6 处都写的是 `await rt.db()`（`lead.js:268`、`member.js:220`、
  // `group.js:645`、`scheduler.js:1061`、`snapshot.js:449`），只有这里漏了。
  const db = typeof rt.db === 'function' ? await rt.db() : rt.db
  // 形状检查放在 try 之外：`rt.db()` 交回来一个形状不对的账本，是**装配/编程错误**，
  // 必须直接抛（见下面 §错误分类）。
  assertLedgerShape(db)
  const team = await rt.readTeam(teamId)
  const task = isRecord(team?.tasks) ? team.tasks[taskId] : undefined
  const workId = isRecord(task?.outgoing) && typeof task.outgoing.workId === 'string' ? task.outgoing.workId : null

  // ① 结算 work。已经终态的（比如被 `team_halt` 先收掉）不是错误：跳过。
  let work = null
  let workError = null
  if (workId !== null && db !== null) {
    const target = TERMINAL_WORK_STATUS_OF[status]
    try {
      const current = await db.getWork(workId)
      if (current !== null && !TERMINAL_WORK_STATUS.has(current.status)) {
        await db.settleWork(workId, {
          status: target,
          summary: summary === '' ? `任务 ${taskId} → ${status}` : summary,
        })
      }
      work = await db.getWork(workId)
    } catch (error) {
      // ★ 只有**运行期可重试**的错误才降级成 warn（判据见 §错误分类）。编程错误原样抛。
      if (!isRetryableLedgerError(error)) throw error
      workError = String(error?.message ?? error)
      if (typeof rt.warn === 'function') {
        rt.warn(`agent-team: 任务 ${taskId} 已经 ${status}，但结算 work ${workId} 失败（${workError}）；交给对账`)
      }
    }
  }

  // ② 回递 Lead。**零回声**：直接 `agent.followup`，不经 `onUserMessage`、不建 work、不发群消息。
  const reply = await replyToLead(rt, { team, taskId, agentId, status, summary, workId })

  // ③ ★ 主对话（`kind: 'chat'`）的结论**必须进群**。
  //
  //   用户是在群里说的话，他看的地方也是群。模型即使忘了调 `team_post`（常见），
  //   `team_update` 的 summary 也已经是他给出的回答 —— 这里把它补发进群，用户才不会
  //   "发了没反应"。模型自己已经发过同一句时不重复（按最近一条群事件比正文）。
  let posted = false
  if (task?.kind === 'chat' && typeof summary === 'string' && summary.trim() !== '') {
    // 模型自己已经 `team_post` 过同一句时不重复（`postChatResult` 里按最近一条群事件比正文）。
    posted = await postChatResult(rt, { teamId, agentId, text: summary })
  }
  return { work, reply, posted }
}

/**
 * 把主对话的结论补发进群，**同一条不重复**。
 *
 * @param {object} rt
 * @param {{ teamId: string, agentId: string, text: string }} input
 * @returns {Promise<boolean>} 真的写了一条事件？
 */
async function postChatResult(rt, { teamId, agentId, text }) {
  const body = String(text).trim()
  if (body === '') return false
  const root = typeof rt?.root === 'string' ? rt.root : ''
  if (root !== '') {
    try {
      const events = await readEvents(root, teamId)
      const last = [...events].reverse().find((event) => event?.kind === 'group' && event?.by === agentId)
      if (last !== undefined && String(last.text ?? '').trim() === body) return false
    } catch {
      // 读不出账本就照常发 —— 重复一句比丢掉回答轻。
    }
  }
  try {
    const result = await postToGroup(rt, teamId, agentId, body)
    return result?.ok === true
  } catch {
    return false
  }
}

/**
 * 用注册表问"这个代理此刻的前台会话是哪条"（M2-2.3）。
 *
 * ## 为什么要试两种 id
 *
 * 名册里的成员 id 是 `a_xxx`（团队 `agents` 的键），注册表里的 Bot id 是 `b_xxx`（`bots/`
 * 文件名）。迁移时两者一一对应但**不是同一个字符串**，而 `deliveryTargetOf` 只认 Bot id ——
 * 直接拿 `a_xxx` 去问会静默拿到 `undefined`，然后退回陈旧的 `sessionId`，白改一场。
 *
 * ## 为什么读不出来就当没有
 *
 * 注册表可能还没建过索引（宿主刚起来、`bots/` 为空的老数据）。那时这里返回 `undefined`，
 * 调用方退回名册 —— **老行为原样保留**，不会因为新代码路径就投不出去。
 *
 * @param {object} rt
 * @param {string} agentId - 名册里的成员 id（`a_xxx`）
 * @returns {string | undefined}
 */
function foregroundSessionViaRegistry(rt, agentId) {
  if (typeof agentId !== 'string' || agentId === '') return undefined
  let reg
  try {
    reg = typeof rt?.registry === 'function' ? rt.registry() : rt?.registry
  } catch {
    return undefined
  }
  if (reg === null || typeof reg?.deliveryTargetOf !== 'function') return undefined
  for (const botId of botIdCandidatesOf(agentId)) {
    try {
      const sessionId = reg.deliveryTargetOf({ kind: 'foreground', botId })
      if (typeof sessionId === 'string' && sessionId !== '') return sessionId
    } catch {
      // 换下一个候选；两个都炸就等于注册表答不上来，退回名册。
    }
  }
  return undefined
}

/**
 * 名册 id → 可能的 Bot id 列表（按优先级）。
 *
 * `a_xxx` ↔ `b_xxx` 是迁移时的对应关系；不是 `a_` 开头的（比如已经是 `b_`）原样也试一次，
 * 让这个方法在两种命名共存的过渡期都能用。
 *
 * @param {string} agentId
 * @returns {string[]}
 */
function botIdCandidatesOf(agentId) {
  const list = []
  if (agentId.startsWith('a_')) list.push(`b_${agentId.slice(2)}`)
  list.push(agentId)
  return list
}

/**
 * 把结果交回派活人（通常是 Lead）。
 *
 * 规格 §9.2 的派活文案里有半句承诺："它的结果会自动回来并关闭这个 work"——这一支就是
 * 那个"回来"。它**同时**结算 work（见 {@link settleAndReply}），两件事一起才算兑现。
 *
 * ## 为什么只传一个实参
 *
 * `followup(message)` 的宿主实现是 `send(input, 'next-turn', true)`；第二个实参不是幂等键
 * （T-1 已证）。传了只会让后来读代码的人以为它有去重。
 *
 * ## 为什么失败不算收尾失败
 *
 * 成员已经把活做完了。回递失败（Lead 的会话不在了、宿主拒了）是**装配/会话**的问题，
 * 不能反过来把一次合法的收尾判成失败 —— 那会让成员重做一遍。结果里带 `reason`，面板可展示。
 *
 * @returns {Promise<{ delivered: boolean, reason: string, to?: string, detail?: string }>}
 */
export async function replyToLead(rt, { team, taskId, agentId, status, summary, workId }) {
  if (workId === null) return { delivered: false, reason: REPLY_REASON.NO_WORK }
  // 回给派活人：边上的 `dispatchedBy`。找不到就用 Lead。
  const dispatcher = isRecord(team?.tasks?.[taskId]) && typeof team.tasks[taskId].dispatchedBy === 'string'
    ? team.tasks[taskId].dispatchedBy
    : null
  const target = dispatcher ?? team?.leadId ?? null
  if (target === null || target === agentId) return { delivered: false, reason: REPLY_REASON.NO_TARGET }
  const targetRecord = isRecord(team?.agents) ? team.agents[target] : undefined
  // ★ 先问注册表（M2-2.3）：`deliveryTargetOf({kind:'foreground'})` 是**按 Bot 当前前台会话**
  //   算的，会话搬家之后它立刻指向新会话；而名册里的 `sessionId` 是上一次物化时写下的快照，
  //   搬完家到下次物化之间是陈旧的 —— 那段时间用名册投递会「投进一条已经不在人眼前的话」。
  //   注册表答不出来（没建索引 / 这个 id 不是 Bot）才退回名册，并以连续时兼容。
  const viaRegistry = foregroundSessionViaRegistry(rt, target)
  const sessionId = viaRegistry ?? (typeof targetRecord?.sessionId === 'string' ? targetRecord.sessionId : null)
  if (sessionId === null) return { delivered: false, reason: REPLY_REASON.NO_SESSION, to: target }

  const agents = rt.agents
  if (agents === null || typeof agents?.get !== 'function') return { delivered: false, reason: REPLY_REASON.NO_SESSION, to: target }
  let handle
  try {
    handle = agents.get(sessionId)
  } catch {
    return { delivered: false, reason: REPLY_REASON.NO_SESSION, to: target }
  }
  // 注册表可能把 handle 包了一层（`{ agent }` 或裸 agent）。
  const agent = handle?.agent ?? handle
  if (agent === null || typeof agent !== 'object' || typeof agent.followup !== 'function') {
    return { delivered: false, reason: REPLY_REASON.NO_SESSION, to: target }
  }

  const fromName = nameOf(team, agentId) ?? agentId
  const text = renderReply({ fromName, workRef: `#${workId}`, text: summary === '' ? `任务 ${taskId} → ${status}。` : summary })
  try {
    // ★ 一个实参，且必须是完整的 UserMessage 形状：DSH v4 会话日志要求每条消息带
    //   非空 id 与非空 source.kind，缺一个都会让整条会话在下次加载时报
    //   「format v4 message requires a producer-owned source kind」而无法打开。
    agent.followup({
      id: randomUUID(),
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: 'agent-team', form: 'relay' },
    })
    return { delivered: true, reason: REPLY_REASON.OK, to: target }
  } catch (error) {
    return { delivered: false, reason: REPLY_REASON.FOLLOWUP_FAILED, to: target, detail: String(error?.message ?? error) }
  }
}

/** 名册里某个 agent 的显示名（没有就用 id）。 */
function nameOf(team, agentId) {
  const record = isRecord(team?.agents) ? team.agents[agentId] : undefined
  return typeof record?.name === 'string' && record.name !== '' ? record.name : null
}

// ---------------------------------------------------------------------------
// team_post
// ---------------------------------------------------------------------------

/** `team_post` 定义。 */
function teamPostTool(rt) {
  return {
    name: 'team_post',
    description:
      '在团队群里说一句话（所有人看得到）。正文里的 @名字 **不会** 触发任何人干活 —— 要分配任务请用 Lead 的 team_delegate。'
      + '没什么可说的时候用 pass:true 表示沉默（不会在群里留下一条消息）。',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '要说的话' },
        pass: { type: 'boolean', description: '为 true 时表示"我没什么可说"（沉默）' },
      },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          code: { type: 'string' },
          message: { type: 'string' },
          kind: { type: 'string' },
          by: { type: 'string' },
          token: { type: 'string' },
        },
        required: ['ok'],
      },
      render: (args, value) => {
        void args
        return renderText(value?.message ?? value)
      },
    },
    async execute(args, exec) {
      const located = await locateCaller(rt, exec)
      if (located.refusal !== null) return located.refusal
      const { teamId, agentId } = located.where

      // ★ 群通道就是 `group.js` 导出的 `postToGroup` —— **直接调它**，不找 `rt.postToGroup`。
      //
      //   `group.js:1542-1554` 的 JSDoc 与 `index.js` 的 rt 表都写明"Agent 侧（Task 19/20 的
      //   工具）只该调 `postToGroup`"；`rt` 上**没有**、按设计也**不该有** `rt.postToGroup`
      //   （通道对象 `createGroupChannel` 只许 Task 17 造一次，那是一把"冒充用户"的凭据）。
      //   第一版把它当成了装配层要接的键，于是 `team_post` 在**任何**装配下都回 `no-group`。
      //
      //   模块在、就没有"没接上"这回事：这个函数是 import 进来的，缺失只可能是模块坏了
      //   （`no-group` 保留成"配置错误"档，那时**不**是装配层的事）。
      const channel = typeof postToGroup === 'function' ? postToGroup : null
      if (channel === null) {
        return refusal(
          MEMBER_TOOL_CODE.NO_GROUP,
          '群模块不可用（group.js 没导出 postToGroup）：这条发言发不出去。这是插件本身的问题，不是装配问题。',
        )
      }

      const pass = args?.pass === true
      const raw = typeof args?.text === 'string' ? args.text : ''
      if (!pass && raw.trim() === '') {
        return refusal(
          MEMBER_TOOL_CODE.EMPTY_TEXT,
          '正文是空的：要发言就写正文；不想说话就传 pass: true。',
        )
      }

      // 团队停了就不再往群里说话（与 Lead 工具同判据）。`postToGroup` 自己**不**看 halted
      // （它只写群历史），所以这道闸在工具层。
      //
      // ⚠️ **已知且接受的窗口**：这是锁外读一次名册，在"读完之后、写群历史之前"团队被 halt
      // 的那一小段里，这条发言仍然会进群历史。代价只有一条历史记录；为此加锁不值得
      // （`postToGroup` 自己不持锁，外面再套一把只会让群历史与名册互相等）。
      const team = await rt.readTeam(teamId).catch(() => null)
      const stopped = team === null ? null : teamRefusal(team)
      if (stopped !== null) return refusal(stopped.code, stopped.message, { teamId })
      // 沉默发的就是 `group.js` 的令牌（判据只有 `isPass` 一处，这里**不**自己写字面量）。
      const text = pass ? PASS_TOKEN : raw

      let outcome
      try {
        outcome = await channel(rt, teamId, agentId, text)
      } catch (error) {
        return refusal(MEMBER_TOOL_CODE.WRITE_FAILED, `发言失败：${String(error?.message ?? error)}。`)
      }
      if (outcome === null || typeof outcome !== 'object' || outcome.ok !== true) {
        const reason = typeof outcome?.reason === 'string' ? outcome.reason : 'unknown'
        // 原因码直接透传（`group.js` 的 `GROUP_REFUSAL`）：调用方按码分支，文案这里补一句人话。
        const code = reason === 'team-halted' || reason === 'team-staged'
          ? MEMBER_TOOL_CODE.HALTED
          : reason === 'empty-text' ? MEMBER_TOOL_CODE.EMPTY_TEXT
            : reason === 'text-too-long' ? MEMBER_TOOL_CODE.INVALID_TRANSITION
              : MEMBER_TOOL_CODE.WRITE_FAILED
        const notices = Array.isArray(outcome?.notices) ? outcome.notices.map((item) => item?.message).filter(filled) : []
        return refusal(code, notices[0] ?? `群通道拒绝了这条发言（${reason}）。`, { reason })
      }

      return {
        ok: true,
        code: MEMBER_TOOL_CODE.OK,
        kind: outcome.kind,
        by: agentId,
        // ★ **不要**写 `token: undefined`。宿主的工具结果要过"lossless JSON"校验：
        //   一个值为 `undefined` 的键会把整条结果判成非法，模型收到的是
        //   `tool "team_post" returned invalid output: value is not lossless JSON`，
        //   于是它在同一轮里反复重试、反复发言（真机 e2e 实测：一次对话刷出上千条群消息）。
        //   只有沉默时才带 token。
        ...(pass ? { token: PASS_TOKEN } : {}),
        message: pass
          ? '沉默已记录（群里不会出现这条消息）。'
          : `已在群里发言（${raw.length} 字）。正文里的 @ 不会叫醒任何人。`,
      }
    },
  }
}

// ---------------------------------------------------------------------------
// team_ask
// ---------------------------------------------------------------------------

/** 挑一个没被占用的任务 id。 */
function freshTaskId(team) {
  const taken = new Set(Object.keys(isRecord(team?.tasks) ? team.tasks : {}))
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const id = newTaskId()
    if (!taken.has(id)) return id
  }
  return newTaskId()
}

/** `team_ask` 定义。 */
function teamAskTool(rt) {
  return {
    name: 'team_ask',
    description:
      '向团队里的另一个 Agent 提一个具体问题。它的回答会自动回来（作为一条新活的成果），'
      + '不需要等待或轮询。目标必须在团队里；不能问自己；目标手上还有活时你的问题会排队。',
    parameters: {
      type: 'object',
      properties: {
        to: { type: 'string', description: '问谁：团队里的名字或 agent id' },
        question: { type: 'string', description: '自成一体、可独立回答的问题（对方看不到你的上下文）' },
      },
      required: ['to', 'question'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          code: { type: 'string' },
          message: { type: 'string' },
          workRef: { type: 'string' },
          workId: { type: 'string' },
          taskId: { type: 'string' },
          to: { type: 'string' },
          queued: { type: 'boolean' },
          delivered: { type: 'boolean' },
        },
        required: ['ok'],
      },
      render: (args, value) => {
        void args
        return renderText(value?.message ?? value)
      },
    },
    async execute(args, exec) {
      const question = typeof args?.question === 'string' ? args.question.trim() : ''
      if (question === '') return refusal(MEMBER_TOOL_CODE.EMPTY_QUESTION, 'question 是空的：要说清你问什么。')
      if (!filled(args?.to)) return refusal(MEMBER_TOOL_CODE.UNKNOWN_AGENT, 'to 缺失：要问谁？')

      const located = await locateCaller(rt, exec)
      if (located.refusal !== null) return located.refusal
      const { teamId, agentId: fromAgentId } = located.where

      const team = await rt.readTeam(teamId).catch((error) => ({ __error: error }))
      if (isRecord(team?.__error)) {
        return refusal(MEMBER_TOOL_CODE.UNKNOWN_AGENT, `读不出团队 ${teamId}：${String(team.__error?.message ?? team.__error)}。`, { teamId })
      }
      const stopped = teamRefusal(team)
      if (stopped !== null) return refusal(stopped.code, stopped.message, { teamId })

      const target = resolveAgent(team, String(args.to).trim())
      if (target === undefined) {
        const names = liveAgents(team).map((record) => record.name).join(', ') || '（没有活着的成员）'
        return refusal(MEMBER_TOOL_CODE.UNKNOWN_AGENT, `没有叫 ${args.to} 的 Agent。团队里有：${names}。`, { to: args.to })
      }
      if (target.status === 'removed') {
        return refusal(MEMBER_TOOL_CODE.UNKNOWN_AGENT, `「${target.name}」已经离队，问不了。`, { to: args.to })
      }
      if (target.id === fromAgentId) {
        return refusal(MEMBER_TOOL_CODE.SELF, '不能问自己：这个问题直接写在你的回答里。', { to: args.to })
      }

      const ledger = await ledgerOrRefuse(rt)
      if (ledger.refusal !== null) return ledger.refusal
      const db = ledger.db

      // ★ **一次** `mutateTeam`（async 回调）：判忙 → 建 work → 落任务 → 挂 `outgoing`。
      //
      //   第一版把它拆成"落任务"与"锁外建 work + 再落一次"两步，理由是"`mutateTeam` 的回调
      //   必须同步"。**那个前提是错的**：`state/team.js:679` 的契约是
      //   `(team) => T | Promise<T>`，`group.js:914` / `:1402` 都在锁内 `await createWork`。
      //   拆开之后，两步之间那个"有可派任务、却没有 work 指着它"的窗口正是 Task 15 明确
      //   消灭过的形状（`scheduler.js` 的 `no-work` 会白耗一代；并发的 `onMemberIdle` 还会
      //   抢先补一条 `from: 'user'` 的第二条 work）。
      //
      //   判忙改用 {@link workHolds} 口径（`pending` 也算占），不用 `listOpenWorks.some(to)`：
      //   后者把 `waiting` 等一切非终态都算成"忙"，与群逻辑的判据不一致，会白多一次往返。
      const taskId = freshTaskId(team)
      let workId = null
      let gone = null
      let queued = false
      try {
        await rt.mutateTeam(teamId, async (fresh) => {
          const live = fresh?.agents?.[target.id]
          if (!isRecord(live) || live.status === 'removed') {
            gone = refusal(MEMBER_TOOL_CODE.UNKNOWN_AGENT, `「${target.name}」在提问之前离队了。`, { teamId, to: target.name })
            throw Object.assign(new Error('locked'), { __toolRefusal: gone })
          }
          const blockedNow = teamRefusal(fresh)
          if (blockedNow !== null) {
            gone = refusal(blockedNow.code, blockedNow.message, { teamId })
            throw Object.assign(new Error('locked'), { __toolRefusal: gone })
          }
          const added = __addTask(fresh, { id: taskId, subject: question, assignee: target.id })
          if (added.ok !== true) {
            gone = refusal(MEMBER_TOOL_CODE.INTERNAL, `__addTask 拒绝：${added.reason}`, { teamId })
            throw Object.assign(new Error('locked'), { __toolRefusal: gone })
          }
          fresh.tasks[taskId].updatedAt = nowOf(rt)
          // 不变量 ②：目标已经有一条**真的占着它**的 work → 只建任务、不建第二条 work
          // （下一轮闲置边补上）。`pending` 算忙（WorkHolds 的口径）。
          const open = typeof db.listOpenWorks === 'function' ? await db.listOpenWorks(teamId) : []
          if (open.some((work) => work.to === target.id && workHolds(fresh, work))) {
            queued = true
            return
          }
          workId = await db.createWork({
            teamId,
            // `kind` 的取值是**账本**的枚举（`state/db.js`：`delegation` / `group_post` / `foreground`），
            // 不是本模块自己的词表。问人是一种派活 → `delegation`；"这是一个问题"由
            // `payload.origin === 'ask'` 记（账本的枚举是契约，不能为了语义好听去改它）。
            kind: 'delegation',
            from: fromAgentId,
            to: target.id,
            priority: 0,
            payload: { text: question, taskId, by: fromAgentId, origin: 'ask' },
          })
          fresh.tasks[taskId].outgoing = { workId }
          fresh.tasks[taskId].updatedAt = nowOf(rt)
        })
      } catch (error) {
        if (gone !== null) {
          if (workId !== null) {
            try { await db.settleWork(workId, { status: 'stopped', summary: `提问被拒：${gone.code}` }) } catch { /* 交给对账 */ }
          }
          return gone
        }
        if (workId !== null) {
          try { await db.settleWork(workId, { status: 'stopped', summary: '写名册失败' }) } catch { /* 交给对账 */ }
        }
        return refusal(MEMBER_TOOL_CODE.WRITE_FAILED, `问「${target.name}」时写名册失败：${String(error?.message ?? error)}。`, { teamId })
      }

      // 排队：目标忙。任务留着，下一轮闲置边会给它补 work。
      if (queued || workId === null) {
        await noteEvent(rt, teamId, { kind: 'ask', task: taskId, work: null, from: fromAgentId, to: target.id, queued: true, text: question })
        return {
          ok: true,
          code: MEMBER_TOOL_CODE.OK,
          queued: true,
          taskId,
          workId: null,
          workRef: `#${taskId}`,
          to: target.name,
          delivered: false,
          message: `「${target.name}」手上还有一条没结束的活，你的问题已经排进它的队列（工作 ${taskId}）。`
            + '结果回来时你会被带回这个会话——不要等待或轮询。',
        }
      }

      // 同一轮派出（与 Lead 工具同一形状：`dispatchTo` 有返回值，`kickAgent` 没有）。
      // ★ `byAgentId` 必须传 —— 它是 `wouldCycle` 第二条件边唯一的写入点（Task 13 §G4）。
      const workRef = `#${workId}`
      let dispatched
      if (typeof rt?.scheduler?.dispatchTo === 'function') {
        try {
          dispatched = await rt.scheduler.dispatchTo(teamId, target.id, { byAgentId: fromAgentId })
        } catch (error) {
          dispatched = { ok: false, reason: 'internal', detail: String(error?.message ?? error) }
        }
      } else {
        dispatched = { ok: false, reason: 'no-scheduler', detail: 'rt.scheduler 缺失' }
      }

      await noteEvent(rt, teamId, {
        kind: 'ask',
        task: taskId,
        work: workId,
        from: fromAgentId,
        to: target.id,
        queued: false,
        delivered: dispatched?.ok === true,
        reason: dispatched?.reason ?? null,
        text: question,
      })
      return {
        ok: true,
        code: MEMBER_TOOL_CODE.OK,
        queued: false,
        taskId,
        workId,
        workRef,
        to: target.name,
        delivered: dispatched?.ok === true,
        dispatchReason: dispatched?.reason ?? null,
        message: `已把问题 ${workRef} 交给「${target.name}」。它的回答会自动回来；不要等待或轮询。`
          + (dispatched?.ok === true ? '' : `（现在还投不出去：${dispatched?.reason ?? 'unknown'}；下一次成员状态变化时会自动重试。）`),
      }
    },
  }
}

// ---------------------------------------------------------------------------
// 导出面
// ---------------------------------------------------------------------------

/**
 * 成员的 3 个工具定义（完整定义：`parameters` + `output.schema` + `output.render` + `execute`）。
 *
 * Lead 的会话也拿这一组（它能 `team_post` 进群、能 `team_ask` 问人、能回报自己手上的活），
 * 只是**不**拿 `lib/tools/lead.js` 的那 4 个（Task 21 的 `installToolsFor` 负责分发）。
 *
 * @param {object} rt
 * @returns {Array<{ name: string, description: string, parameters: object, output: object, execute: Function }>}
 */
/**
 * `team_cancel` 定义（P2 / M3）。
 *
 * ## 与 `team_update({status:'cancelled'})` 的分工
 *
 * | | `team_update({status:'cancelled'})` | `team_cancel` |
 * |---|---|---|
 * | 对象 | **当前这一代**（必须带对令牌） | **任意一条自己名下的**任务（不必带令牌） |
 * | 前提 | 任务处于 `claimed`/`in_progress` | 任意未终态 |
 * | 用途 | 模型自己决定不干了 | 用户/Lead 要求停某一条 |
 *
 * ## 为什么不必带 `attempt_id`
 *
 * 取消是**方向安全**的动作（只会让活停下来，不会让它继续），而令牌只出现在**那一条**任务
 * 的会话上下文里。要求令牌会让"我发现 a 跑偏了，但 a 的令牌不在我这个会话里"变成死局 ——
 * 而用户问的正是"在 B 里让 A 停掉第 3 条"。
 *
 * 代价用**归属校验**补上：只能取消 `assignee === 调用者` 的任务。别人的任务一律拒绝。
 */
function teamCancelTool(rt) {
  return {
    name: 'team_cancel',
    description:
      '把一条**你名下**的任务标记为取消，并真的中断它的会话（释放并发名额）。'
      + '只能取消归你名下的；取消别人的会被拒 —— 用 team_ask 让他自己取消，或让 Lead 处理。'
      + '任务结束后仍可重复调用（幂等，不会重复结算）。',
    parameters: {
      type: 'object',
      properties: {
        task_id: { type: 'string', description: '要取消的任务 id（team_list / team_status / 身份段里能看到）' },
        reason: { type: 'string', description: '为什么取消（会写进任务失败原因，给 Lead 看）' },
      },
      required: ['task_id'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          code: { type: 'string' },
          message: { type: 'string' },
          taskId: { type: 'string' },
          status: { type: 'string' },
          alreadyTerminal: { type: 'boolean' },
          stoppedSession: { type: 'boolean' },
          settledWork: { type: 'boolean' },
        },
        required: ['ok'],
      },
      render: (args, value) => {
        void args
        return renderText(value?.message ?? value)
      },
    },
    async execute(args, exec) {
      const taskId = typeof args?.task_id === 'string' ? args.task_id.trim() : ''
      if (taskId === '') return refusal(MEMBER_TOOL_CODE.UNKNOWN_TASK, 'task_id 缺失：要取消哪一条？')
      const reason = typeof args?.reason === 'string' ? args.reason.trim() : ''

      const located = await locateCaller(rt, exec)
      if (located.refusal !== null) return located.refusal
      const { teamId, agentId } = located.where

      const team = await rt.readTeam(teamId).catch((error) => ({ __error: error }))
      if (isRecord(team?.__error)) {
        return refusal(MEMBER_TOOL_CODE.UNKNOWN_TASK, `读不出团队 ${teamId}：${String(team.__error?.message ?? team.__error)}。`, { teamId })
      }
      const task = isRecord(team?.tasks) ? team.tasks[taskId] : undefined
      if (!isRecord(task)) return refusal(MEMBER_TOOL_CODE.UNKNOWN_TASK, `名册里没有任务 ${taskId}。`, { taskId })

      // ① 归属。先判这一条：别人的活，说什么都不该由你来停。
      if (task.assignee !== agentId) {
        return refusal(
          MEMBER_TOOL_CODE.NOT_ASSIGNEE,
          `任务 ${taskId} 不在你名下（它属于 ${task.assignee === null || task.assignee === undefined ? '无主' : task.assignee}）。`
            + '取消别人的任务请用 team_ask 让他自己停，或者让 Lead 处理。',
          { taskId },
        )
      }

      // ② 已经终态：幂等返回成功。`cancelled` 重复取消不该报错（用户连点两次是常态）。
      if (TERMINAL_STATUS.has(task.status)) {
        return {
          ok: true,
          code: MEMBER_TOOL_CODE.OK,
          taskId,
          status: task.status,
          alreadyTerminal: true,
          stoppedSession: false,
          settledWork: false,
          message: `任务 ${taskId} 已经是「${task.status}」，不需要再取消。`,
        }
      }

      // ③ 落盘：改成 `cancelled`，清掉令牌（迟到的 `team_update` 不许把它改回去）。
      let live = null
      try {
        await rt.mutateTeam(teamId, (fresh) => {
          const record = isRecord(fresh?.tasks) ? fresh.tasks[taskId] : undefined
          if (!isRecord(record)) return
          // 锁内复核归属与终态：锁外的判断可能已经过期。
          if (record.assignee !== agentId || TERMINAL_STATUS.has(record.status)) return
          live = {
            sessionId: typeof record.sessionId === 'string' && record.sessionId !== '' ? record.sessionId : null,
            workId: isRecord(record.outgoing) && typeof record.outgoing.workId === 'string' ? record.outgoing.workId : null,
            agentId,
          }
          record.status = 'cancelled'
          record.attemptId = null
          record.failure = {
            code: 'cancelled',
            message: reason === '' ? '成员取消了这条任务' : reason,
            at: nowOf(rt),
            by: agentId,
          }
          record.updatedAt = nowOf(rt)
        })
      } catch (error) {
        return refusal(MEMBER_TOOL_CODE.WRITE_FAILED, `取消失败（写名册被拒）：${String(error?.message ?? error)}。`, { taskId })
      }

      if (live === null) {
        // 锁内发现已经终态 / 归属变了：重读一次给出准确答案。
        const fresh = await rt.readTeam(teamId).catch(() => null)
        const now = isRecord(fresh?.tasks) ? fresh.tasks[taskId] : undefined
        return {
          ok: true,
          code: MEMBER_TOOL_CODE.OK,
          taskId,
          status: isRecord(now) ? now.status : 'cancelled',
          alreadyTerminal: isRecord(now) && TERMINAL_STATUS.has(now.status),
          stoppedSession: false,
          settledWork: false,
          message: `任务 ${taskId} 现在不是可以取消的状态（可能刚被结算）。`,
        }
      }

      // ④ 真的停：中断会话 + 结算 work（与面板的「停止」同一个实现）。
      const stopped = await stopLiveTask(rt, live, { summary: reason === '' ? '成员取消了这条任务' : reason })
      const eventWarning = await noteEvent(rt, teamId, {
        kind: 'task-update',
        task: taskId,
        by: agentId,
        status: 'cancelled',
        ...(reason === '' ? {} : { note: reason }),
      })

      return {
        ok: true,
        code: MEMBER_TOOL_CODE.OK,
        taskId,
        status: 'cancelled',
        alreadyTerminal: false,
        stoppedSession: stopped.session,
        settledWork: stopped.work,
        message: `已取消任务 ${taskId}`
          + (stopped.session ? '，那一轮会话已中断' : '（这条任务没有在跑的会话）')
          + (stopped.work ? '，并发名额已释放' : '') + '。'
          + (reason === '' ? '' : `原因：${reason}。`),
        ...(eventWarning === null ? {} : { warnings: [eventWarning] }),
      }
    },
  }
}

export function memberTools(rt) {
  if (rt === null || typeof rt !== 'object') throw new TypeError('memberTools 需要 rt 对象')
  return [teamUpdateTool(rt), teamPostTool(rt), teamAskTool(rt), teamCancelTool(rt)]
}

export { PASS_TOKEN }

/**
 * 只给测试的一致性探针：{@link workHolds} 的本模块实现。
 *
 * `group.js` 的 `workHolds` 是模块私有的（改它不在本次允许的文件里），所以工具层照抄了
 * 同一个式子。这条导出让测试能把**同一批固定输入**同时喂给两边，只要有一边改了式子就会
 * 变红 —— 两份判据漂移是这类"照抄"最常见的失败方式。
 *
 * **不要**在业务代码里 import 它。
 */
export { workHolds as __workHolds }
