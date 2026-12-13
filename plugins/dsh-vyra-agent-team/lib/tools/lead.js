/**
 * Lead 的 4 个工具（规格 §9.1 / §9.2 / §9.3；Review Focus #5）。
 *
 * | 工具 | 参数 | 职责 |
 * |---|---|---|
 * | `team_list` | — | 列出 Agent、它们的状态、未完成任务 |
 * | `team_delegate` | `to`, `goal` | 派一个任务给某个 Agent，返回 work id；**派完就结束轮次** |
 * | `team_status` | `[tasks]`, `[limit]`, `[offset]` | 团队摘要（服务端组装，**有硬上限**） |
 * | `team_halt` | `[reason]` | 停团队（单向）；未完成任务标 `cancelled` |
 *
 * ## 这个模块只做三件事，别的一律推给 `rt`
 *
 * 1. **认人**：`rt.locate(sessionId)` → `{ teamId, agentId, isLead }`（Task 18 §8 的裁定：
 *    "我是谁"一律经它，工具层**不**读 `exec.agent`，也不自己扫名册）。
 * 2. **校验**：目标存在且不是自己、不成环、团队没停 —— 三项都在**动账之前**判完。
 * 3. **派活**：建任务 + work，**同一轮**用 `rt.scheduler.dispatchTo(teamId, target, { byAgentId })`
 *    拿"派出去没有"（`kickAgent` 是 fire-and-forget，**不能**用它回答这个问题）。
 *
 * **不碰**：不 `openDb`、不 `acquire`、不造群通道、不 import 兄弟模块的私有状态。全部经 `rt`。
 *
 * ## 两条硬约束（上游契约）
 *
 * - **`byAgentId` 必须传**（Task 13 §G4 / Task 14 §8-3）：它是 `wouldCycle` 的第二条件边
 *   **唯一**的写入点（`claimTicket` 里 `task.dispatchedBy = fromAgentId`）。不传 = 这条活将来
 *   无法参与判环，而**不会**报错。
 * - **回执文案照规格 §9.2**（ds-bot `tools.js:543,546` 的语义）：它把"结束轮次"这个架构
 *   事实教给模型。原件在 `lib/delivery.js` 的 `renderDispatch`，本模块**复用**它而不是
 *   再写一份 —— 两份文案一定会漂。
 *
 * ## 为什么 `team_delegate` **自己**建任务与 work，而不是调 `postToGroup` 或 `onUserMessage`
 *
 * - 走 `onUserMessage` 需要"用户凭据"（Task 15 的 I2），而 Lead 派活是 **Agent 派活**，
 *   不是用户说话 —— 结构上就不该拿用户的令牌，也拿不到。
 * - 走 `postToGroup` 是"在群里说一句话"（零回声），不会建 work。
 * - 所以工具层**自己**在一次 `mutateTeam` 里落任务 + 建 work + 挂 `outgoing.workId`，理由与
 *   `group.js` 的 `dispatchTo` 逐字相同：拆成两次落盘时，中间那个窗口里存在"有可派任务、
 *   却没有 work 指着它"的成员，调度器会把那一代白耗掉（`no-work` + 回滚）。
 *
 * ## 与规格的一处显式裁定：`team_delegate` 也建**排队**的任务
 *
 * 目标成员手上已经有一条未结算 work 时（Task 14 §2.4 不变量 ②：同一成员同一时刻最多一条），
 * 本模块**仍然建任务**、但**不建 work**，并如实回"排队了，它下一轮才看得到"。
 * 不做成拒绝，理由：拒绝会让 Lead 丢掉这条指令（模型不会自己记录待办），而排队正是群逻辑
 * 对"同一成员两条消息"用的同一条路 —— 下一轮闲置边（`onMemberIdle`）会把 work 补上。
 *
 * @module dsh-vyra-agent-team/tools/lead
 */
import { renderDispatch } from '../delivery.js'
import { HARD_CAP_CONCURRENT } from '../bot/store.js'
import { newTaskId } from '../ids.js'
import { PASS_TOKEN } from '../group.js'
import { CLAIM_REASON, claimSession, releaseSession } from '../session/claim.js'
import { appendEvent } from '../state/events.js'
import { __addTask } from '../state/team.js'
import { delegationDepthOf, haltTeam, MAX_DELEGATION_DEPTH, wouldCycle } from '../tasks.js'
import { approvePlan, newPlan } from '../staging.js'

/**
 * 稳定原因码（工具结果的 `code`）。调用方（模型、端到端测试、客户端）按码分支，**不要按文案**。
 *
 * | code | 什么时候 | 调用方该做什么 |
 * |---|---|---|
 * | `ok` | 成功了（`ok: true` 时 `code` 恒为 `ok`） | — |
 * | `unknown-session` | 这个会话不属于任何团队 | 报告装配问题 |
 * | `not-lead` | 会话是成员，不是 Lead | 用成员工具 |
 * | `no-team` | 数据目录里还没有团队 | 先建团队 |
 * | `team-not-found` | 团队读不出来（不存在 / 坏 JSON） | 报告 |
 * | `halted` | 团队 halted / staged | **不要再派**；halt 是单向的（P2 才有 resume） |
 * | `unknown-agent` | 名册里没有这个名字，或它已离队 | 用 `team_list` 查名字 |
 * | `self` | 目标是自己 | 自己干 |
 * | `cycle` | 派下去会绕成环 | 换人，或让对方直接回话 |
 * | `empty-goal` | `goal` 是空的 | 补上目标 |
 * | `bad-target` | `to` 缺失 / 不是字符串 | 补上名字 |
 * | `ledger-unavailable` | 账本取不到（`rt.db()` 回 null） | 报告装配问题 |
 * | `write-failed` | 落盘失败（只读窗口 / 磁盘错误） | 报告 |
 * | `internal` | 其它内部错误 | 报告 |
 * @type {Readonly<Record<string, string>>}
 */
export const LEAD_TOOL_CODE = Object.freeze({
  OK: 'ok',
  UNKNOWN_SESSION: 'unknown-session',
  NOT_LEAD: 'not-lead',
  NO_TEAM: 'no-team',
  TEAM_NOT_FOUND: 'team-not-found',
  HALTED: 'halted',
  UNKNOWN_AGENT: 'unknown-agent',
  SELF: 'self',
  CYCLE: 'cycle',
  EMPTY_GOAL: 'empty-goal',
  BAD_TARGET: 'bad-target',
  LEDGER_UNAVAILABLE: 'ledger-unavailable',
  WRITE_FAILED: 'write-failed',
  INTERNAL: 'internal',
  /**
   * 改动类操作缺二次确认（用户裁定：停团队 / 删成员 / 改人设都要 `confirm`）。
   * 调用方该做的是**把要发生的事写成一句话问用户**，得到明确同意后再带 `confirm: true` 重调。
   */
  NEEDS_CONFIRM: 'needs-confirm',
  /** `team_lead` 认领被拒：会话已经在驱动另一支团队（"不能跨团队"）。 */
  SESSION_BUSY: 'session-busy',
  /** `team_lead` 认领被拒：Lead 位置被另一条会话占着，需要 `takeover: true`。 */
  SESSION_TAKEN: 'session-taken',
  /** 只读窗口（另一个 DSH 窗口持着写权）。 */
  READ_ONLY: 'read-only',
})

/**
 * `team_status` 摘要的**硬上限**（JSON 字节数，UTF-8）。
 *
 * 为什么要有这个数：`snapshot()` 是给**面板**用的（1 Hz 拉、带 ETag、要能画每一张卡片），
 * 它把名册上每个字段都带出来（`persona` / `runtimeSetup` / 全部任务原文）。一个 12 人、
 * 几百条任务的团队是几十 KB。**工具的结果会整段进模型上下文**，一次 `team_status` 吐 40 KB
 * 就等于把对话预算烧光，而且模型读不完。
 *
 * 所以摘要只带"能一眼判断现状"的东西：计数、每个成员一行、每个状态一个数字。要逐条任务，
 * 显式传 `tasks: true` 走分页（`limit` ≤ {@link STATUS_PAGE_LIMIT}），每格再截断标题。
 *
 * 16 KB 是**实测**定的：12 人 + 200 条任务的典型团队，摘要实测 ~2.4 KB；留 6 倍余量给
 * "成员多、名字长、错误信息长"的极端形状。
 */
export const MAX_STATUS_BYTES = 16_384

/** `team_status({tasks: true})` 一页最多几条任务。 */
export const STATUS_PAGE_LIMIT = 20

/** 分页里每个任务标题最多保留多少字符（超出截断并标 `truncated`）。 */
export const STATUS_TASK_TITLE_CHARS = 80

/** 任务状态集合（与 `constants.js` 的 `TASK_STATUS` 顺序一致，写成本模块自己的常量免得跨层）。 */
const TASK_STATUSES = Object.freeze(['pending', 'claimed', 'in_progress', 'completed', 'failed', 'cancelled'])

/** work 的终态（`constants.js` 的 `TERMINAL_WORK_STATUS`；本地常量，免得跨层）。 */
const TERMINAL_WORK_STATUS = new Set(['done', 'failed', 'stopped'])

/** "任务还开着"的三个状态（`group.js` 的 `OPEN_TASK_STATUS`：**含 `pending`**）。 */
const OPEN_TASK_STATUS = new Set(['pending', 'claimed', 'in_progress'])

/**
 * 把一个工具的结果渲染成宿主能显示的一段文本。
 *
 * `output.render` 的返回形状是 `[{ type: 'text', text }]`（与 `[DSB]`/`[AM]` 一致）。
 * `team_halt` / `team_delegate` 这类"一句话就说完"的结果，正文就是那句话；其余用结构化的几行。
 *
 * @param {unknown} value
 * @returns {Array<{ type: 'text', text: string }>}
 */
const renderText = (value) => [{ type: 'text', text: typeof value === 'string' ? value : String(value?.message ?? JSON.stringify(value)) }]

/**
 * 一次工具调用的结果对象（判别式，不抛）。
 * @param {string} code
 * @param {string} message
 * @param {object} [extra]
 * @returns {object}
 */
function refusal(code, message, extra = {}) {
  return { ok: false, code, message, ...extra }
}

/**
 * 从宿主的 `exec` 里取会话 id。
 *
 * 只读 `exec.agent.id` / `exec.agent.session.id` 两处 —— 与 Task 18 §8 记录的宿主事实一致
 * （`agent.id === agent.session.id`）。**不读** `exec.agent.session.header` 之类"看起来那里
 * 也有一个 id"的位置：T-5 的探针只证明了前两者，别的都是猜。
 *
 * @param {unknown} exec
 * @returns {string | null}
 */
function sessionIdOf(exec) {
  const agent = exec?.agent
  const id = agent?.id ?? agent?.session?.id
  return typeof id === 'string' && id !== '' ? id : null
}

/** 现在（`rt.now` 是测试接缝）。 */
/**
 * 用户最后一次在这个团队里说话的时刻（毫秒）。
 *
 * ## 为什么要从 `seenTurns` 里找，而不是问宿主
 *
 * `seenTurns` 是群逻辑自己记的“用户对这个团队说过的话”。它里面每条都带 `at`，
 * 而且只有**用户**说的话会进来（成员之间的派活不走这个表，它们是工作的 `key`）。
 * 问宿主“人最后说了什么”没有可靠接口，而这张表是我们自己写的。
 *
 * @param {object} team
 * @returns {number | null} 没有就 `null`（→ 批准会被拒）。
 */
function lastHumanTurnAt(team) {
  const seen = isRecord(team?.seenTurns) ? team.seenTurns : null
  if (seen === null) return null
  let latest = null
  for (const entry of Object.values(seen)) {
    if (!isRecord(entry)) continue
    const at = Number.isFinite(entry.at) ? entry.at : null
    if (at === null) continue
    if (latest === null || at > latest) latest = at
  }
  return latest
}

function nowOf(rt) {
  const value = typeof rt?.now === 'function' ? rt.now() : Date.now()
  return typeof value === 'number' && Number.isFinite(value) ? value : Date.now()
}

/** 一个非空字符串。 */
const filled = (value) => typeof value === 'string' && value !== ''

/** 普通对象（不是数组、不是 null）。 */
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/** 名册里这条记录可用吗。 */
const isAgent = (record) => isRecord(record) && typeof record.id === 'string' && typeof record.name === 'string'

/**
 * 名册里**还活着**的成员（不是 `removed`），按 id 升序。
 * @param {object} team
 * @returns {object[]}
 */
function liveAgents(team) {
  return Object.values(isRecord(team?.agents) ? team.agents : {})
    .filter(isAgent)
    .filter((record) => record.status !== 'removed')
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
}

/** 名册里全部成员（含 `removed`），按 id 升序。 */
function allAgents(team) {
  return Object.values(isRecord(team?.agents) ? team.agents : {})
    .filter(isAgent)
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
}

/** 名册里的任务，按 id 升序。 */
function allTasks(team) {
  return Object.values(isRecord(team?.tasks) ? team.tasks : {})
    .filter((task) => isRecord(task) && typeof task.id === 'string')
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
}

/**
 * 按名字找成员（**精确匹配，不折叠大小写**）。
 *
 * 不折叠是 Task 4/8 的裁定：`Alice` 与 `alice` 是两个 Agent（`sanitizeKey` 折叠会让它们撞同一
 * 信箱）。也接受 agent id —— `team_list` 的输出里两边都有，模型抄哪一个都行。
 *
 * @param {object} team
 * @param {string} to
 * @returns {object | undefined}
 */
function resolveAgent(team, to) {
  const agents = allAgents(team)
  return agents.find((record) => record.name === to) ?? agents.find((record) => record.id === to)
}

/**
 * 团队不能接活的原因（`null` = 可以）。
 *
 * 与 `group.js` 的 `teamRefusal` 同判据（halted 或 stage 都拒），但文案不同：工具要告诉
 * **模型**它该怎么办（"不要再派，等用户 resume"而不是"群里说的话不会派给成员"）。
 *
 * @param {object} team
 * @returns {{ code: string, message: string } | null}
 */
function teamRefusal(team) {
  if (team?.halted === true || team?.phase === 'halted') {
    const why = filled(team?.haltReason) ? `原因：${team.haltReason}` : '没有给出原因'
    return {
      code: LEAD_TOOL_CODE.HALTED,
      message: `团队已经停止（halted），不再接受新的派活。${why}。`
        + 'halt 是单向的：P0 没有 resume，需要用户在面板上重新建立团队。'
        + '现在不要再调用 team_delegate，直接把结论写进你的回答。',
    }
  }
  if (team?.phase === 'staged') {
    return {
      code: LEAD_TOOL_CODE.HALTED,
      message: '团队还在计划审阅阶段（staged）：计划被用户批准之前不派任何活。',
    }
  }
  return null
}

/**
 * 读名册（不抛：失败归成判别式结果）。
 * @returns {Promise<{ team: object | null, refusal: object | null }>}
 */
async function readTeamOrRefuse(rt, teamId) {
  try {
    return { team: await rt.readTeam(teamId), refusal: null }
  } catch (error) {
    return {
      team: null,
      refusal: refusal(LEAD_TOOL_CODE.TEAM_NOT_FOUND, `读不出团队 ${teamId}（${String(error?.message ?? error)}）。`, { teamId }),
    }
  }
}

/**
 * 账本（`rt.db()` 回 `null` 时给一个判别式结果）。
 * @returns {Promise<{ db: object | null, refusal: object | null }>}
 */
async function ledgerOrRefuse(rt) {
  let db
  try {
    db = typeof rt.db === 'function' ? await rt.db() : rt.db
  } catch (error) {
    return { db: null, refusal: refusal(LEAD_TOOL_CODE.LEDGER_UNAVAILABLE, `账本读不出来：${String(error?.message ?? error)}。`) }
  }
  if (db === null || typeof db !== 'object') {
    return { db: null, refusal: refusal(LEAD_TOOL_CODE.LEDGER_UNAVAILABLE, '账本不可用（rt.db() 没有给出账本）：派活需要一个账本记"谁欠谁什么"。') }
  }
  return { db, refusal: null }
}

/**
 * "我是谁"：会话 → `{ teamId, agentId, isLead }`（Task 18 §8：**只经 `rt.locate`**）。
 * @returns {Promise<{ where: object | null, refusal: object | null }>}
 */
async function locateCaller(rt, exec) {
  const sessionId = sessionIdOf(exec)
  if (sessionId === null) {
    return { where: null, refusal: refusal(LEAD_TOOL_CODE.UNKNOWN_SESSION, '这个调用没有会话 id：工具拿不到"我是谁"。') }
  }
  let where
  try {
    where = await rt.locate(sessionId)
  } catch (error) {
    return { where: null, refusal: refusal(LEAD_TOOL_CODE.UNKNOWN_SESSION, `查找会话 ${sessionId} 失败：${String(error?.message ?? error)}。`) }
  }
  if (where === null || typeof where !== 'object' || !filled(where.teamId)) {
    return {
      where: null,
      refusal: refusal(LEAD_TOOL_CODE.UNKNOWN_SESSION, `会话 ${sessionId} 不属于任何团队的成员（rt.locate 回 null）。`),
    }
  }
  return { where, refusal: null }
}

/**
 * "我是 Lead 吗"。不是就拒绝 —— 成员会话**不该**拿到 Lead 工具（Task 21 的两层隔离），
 * 但执行层再判一次：隔离的第一层靠"不注册"，而"不注册"不防得住"通过别的路径拿到定义"。
 * @returns {object | null}
 */
function requireLead(where) {
  if (where?.isLead === true) return null
  return refusal(
    LEAD_TOOL_CODE.NOT_LEAD,
    `你不是这个团队的 Lead（你是 ${where?.agentId ?? '一个成员'}）：派活与停团队是 Lead 的职责。`
      + '成员用 team_update 上报进度、team_post 在群里发言、team_ask 问队友。',
  )
}

/**
 * `team_delegate` 的准入（2026-12-11 用户裁定：**成员也能往下派**）。
 *
 * ## 与 {@link requireLead} 的区别
 *
 * 其余 Lead 工具（halt / resume / plan / approve）仍然只给 Lead —— 它们改的是**团队**
 * 的状态，成员不该有。但"把一件活交给别人"是**工作本身**，一个常驻成员发现
 * "这件事得找审核看"，它应该能直接派，而不是等 Lead 转一遍。
 *
 * ## 两层上限（用户选的 2 层）
 *
 * ```
 * 用户 → 成员 A（第 1 层）→ 成员 B（第 2 层）→ ✗
 * ```
 *
 * Lead 不占层。第 2 层的成员再派就被拒 —— 这是防"A 找 B、B 找 C、C 找 D"一条链
 * 无限往下开。`wouldCycle` 只防环，不防链，所以这道闸是必需的。
 *
 * 拒绝文案要说清"为什么不行、你该怎么办"，否则模型会当成临时故障重试
 * （`attempt_id` 那次的教训）。
 *
 * @param {object} where - `rt.locate` 的结果。
 * @param {object} team - 名册（算深度用）。
 * @returns {object | null}
 */
function requireDelegateAllowed(where, team) {
  // Lead 不占层，也不受深度限制。
  if (where?.isLead === true) return null
  const agentId = where?.agentId
  const depth = delegationDepthOf(team, agentId)
  if (depth < MAX_DELEGATION_DEPTH) return null
  return refusal(
    LEAD_TOOL_CODE.NOT_LEAD,
    `你已经处在派活的第 ${depth} 层（上限 ${MAX_DELEGATION_DEPTH} 层），不能再往下派。`
      + '这一层请你**自己把活干完**：它有自己的任务会话，不会和别人抢上下文。'
      + '真的需要别人配合时，用 team_ask 提问，或用 team_post 说明你需要什么。',
    { depth, limit: MAX_DELEGATION_DEPTH },
  )
}

/**
 * 写一条事件（失败不打断业务：账本是历史，名册才是真相）。
 * @returns {Promise<void>}
 */
async function noteEvent(rt, teamId, event) {
  const root = typeof rt?.root === 'string' && rt.root !== ''
    ? rt.root
    : await Promise.resolve(typeof rt?.dataRoot === 'function' ? rt.dataRoot() : '').catch(() => '')
  if (!filled(root)) return
  try {
    await appendEvent(root, teamId, { t: nowOf(rt), ...event })
  } catch (error) {
    if (typeof rt?.warn === 'function') rt.warn(`agent-team: 写事件失败（不影响工具结果）：${String(error?.message ?? error)}`)
  }
}

// ---------------------------------------------------------------------------
// team_lead（认领当前会话）
// ---------------------------------------------------------------------------

/**
 * 从 `exec` 里取**这个会话自己的** agent 作用域 ctx（宿主 `Agent.ctx`）。
 *
 * ## 为什么这是唯一能"当场"装工具的地方
 *
 * 宿主的工具注册是**按 scope** 的：`agent.ctx.tools.register(def)` 注册到那条会话自己的
 * 作用域，会话释放时自动回收（`dsh-agent/src/runtime-types.ts:202-203`）。普通会话的
 * 钩子（`system-prompt/assemble`）每轮都能拿到 `context.agent`，但它是**异步**的、
 * 而且注册进去的定义**下一轮**才进工具表。认领那一刻用户就在等结果，所以这里直接装。
 *
 * 拿不到（老宿主 / 形状变了）不是错误：认领仍然成功，只是工具面要等下一轮的钩子兜底，
 * 结果里如实写 `toolsInstalled: false` + `toolsNote`。
 *
 * @param {unknown} exec
 * @returns {{ tools: object } | null}
 */
function agentScopeOf(exec) {
  const ctx = exec?.agent?.ctx
  if (ctx === null || typeof ctx !== 'object') return null
  const tools = ctx.tools
  if (tools === null || typeof tools !== 'object' || typeof tools.register !== 'function') return null
  return { tools }
}

/** `team_lead` 定义。 */
function teamLeadTool(rt) {
  return {
    name: 'team_lead',
    description:
      '让**当前这个会话**成为某支团队的 Lead：之后你会看到并使用 team_list / team_delegate / '
      + 'team_status / team_halt / team_update / team_post / team_ask。'
      + '一个会话同一时刻只能驱动一支团队；要换团队先带 release: true 释放。'
      + '用户说"用团队做 X"、"建个团队"时用它。',
    parameters: {
      type: 'object',
      properties: {
        teamId: { type: 'string', description: '要驱动的团队 id（见团队的 id，形如 t_xxxxxxxx）；省略则挑一支还没有会话的团队' },
        release: { type: 'boolean', description: '为 true 时改为**释放**当前会话（不再驱动任何团队）' },
        takeover: { type: 'boolean', description: 'Lead 位置被另一个会话占着时，为 true 才改绑（会让那个会话失去身份）' },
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
          teamId: {},
          leadId: { type: 'string' },
          reused: { type: 'boolean' },
          released: { type: 'boolean' },
          toolsInstalled: { type: 'boolean' },
          toolsNote: { type: 'string' },
        },
        required: ['ok'],
      },
      render: (args, value) => {
        void args
        return renderText(value?.message ?? value)
      },
    },
    async execute(args, exec) {
      const sessionId = sessionIdOf(exec)
      if (sessionId === null) {
        return refusal(LEAD_TOOL_CODE.UNKNOWN_SESSION, '这个调用没有会话 id：认领需要知道"是哪条会话"。')
      }

      // ① 释放。
      if (args?.release === true) {
        const released = await releaseSession(rt, { sessionId, now: nowOf(rt) })
        if (released.ok !== true) return mapClaimRefusal(released)
        return {
          ok: true,
          code: LEAD_TOOL_CODE.OK,
          released: true,
          teamId: released.teamId,
          wasClaimed: released.wasClaimed,
          message: released.wasClaimed
            ? `已经释放：这个会话不再驱动任何团队了（原团队 ${released.teamId}）。`
            : '这个会话本来就没有驱动任何团队，什么都没改。',
        }
      }

      // ② 选团队。没给 teamId 时：优先挑"Lead 还没有会话"的那一支 —— 这正是面板建完团队后
      //    最自然的下一步；全都被占了就新建一支，而不是把用户挡在门外。
      let teamId = typeof args?.teamId === 'string' && args.teamId.trim() !== '' ? args.teamId.trim() : ''
      let created = null
      if (teamId === '') {
        const picked = await pickClaimableTeam(rt)
        if (picked.teamId !== null) teamId = picked.teamId
        else {
          const made = await createTeamForSession(rt)
          if (made.ok !== true) return made
          teamId = made.teamId
          created = made
        }
      }

      // ③ 认领。
      const claimed = await claimSession(rt, { sessionId, teamId, takeover: args?.takeover === true, now: nowOf(rt) })
      if (claimed.ok !== true) return mapClaimRefusal(claimed)

      // ④ 当场装工具（拿不到就交给下一轮的钩子兜底，并如实说明）。
      const scope = agentScopeOf(exec)
      let toolsInstalled = false
      let toolsNote = ''
      if (scope === null) {
        toolsNote = '认领成功了，但宿主没有交出 agent.ctx（或它的 tools.register 不可用）：'
          + '工具会在下一轮由 system-prompt 钩子补上。'
      } else {
        try {
          // 延迟导入：`tools/index.js` 本来就 import 本模块（它要 `leadTools`），静态互相引用
          // 在 ESM 下靠"函数提升"才勉强能跑 —— 换成动态导入，环从结构上就不存在。
          const { installToolsFor } = await import('./index.js')
          const report = installToolsFor({ ...scope, ctx: exec?.agent?.ctx?.ctx ?? exec?.agent?.ctx }, 'lead', rt)
          toolsInstalled = report.installed === true
          if (!toolsInstalled) toolsNote = `认领成功了，但工具没装上：${(report.warnings ?? []).join('；')}`
        } catch (error) {
          toolsNote = `认领成功了，但装工具时出错（下一轮钩子会再试）：${String(error?.message ?? error)}`
        }
      }

      const teamName = created?.name ?? claimed.teamId
      return {
        ok: true,
        code: LEAD_TOOL_CODE.OK,
        teamId: claimed.teamId,
        leadId: claimed.leadId,
        reused: claimed.reused === true,
        created: created !== null,
        toolsInstalled,
        ...(toolsNote === '' ? {} : { toolsNote }),
        message: [
          claimed.reused === true
            ? `这个会话已经是团队「${teamName}」的 Lead 了。`
            : created !== null
              ? `建好了团队「${created.name}」（${claimed.teamId}），这个会话就是它的 Lead。`
              : `这个会话现在是团队「${teamName}」的 Lead 了。`,
          toolsInstalled
            ? '现在你可以用 team_list 看成员、用 team_delegate 派活。'
            : '工具会在下一轮出现；如果一直看不到，说明宿主没有把 agent 作用域的工具面交给插件。',
        ].join(''),
      }
    },
  }
}

/**
 * 挑一支"Lead 还没有会话"的团队。全都绑着就回 `teamId: null`（调用方新建）。
 * @returns {Promise<{ teamId: string | null, name: string | null }>}
 */
async function pickClaimableTeam(rt) {
  const summaries = typeof rt.teams === 'function' ? await rt.teams().catch(() => []) : []
  for (const summary of Array.isArray(summaries) ? summaries : []) {
    if (typeof summary?.id !== 'string') continue
    if (summary.halted === true || summary.phase === 'halted') continue
    let team
    try {
      team = await rt.readTeam(summary.id)
    } catch {
      continue
    }
    const lead = isRecord(team?.agents) ? team.agents[team.leadId] : undefined
    const bound = isRecord(lead) && filled(lead.sessionId)
    if (!bound) return { teamId: summary.id, name: typeof team.name === 'string' ? team.name : summary.id }
  }
  return { teamId: null, name: null }
}

/**
 * 新建一支团队（Lead 还没有会话）。走 `web-routes.js` 的 `createTeam` —— 与面板**同一份**
 * 实现，免得"会话里建的团队"和"面板上建的团队"长得不一样。
 * @returns {Promise<{ ok: true, teamId: string, leadId: string, name: string } | { ok: false, code: string, message: string }>}
 */
async function createTeamForSession(rt) {
  const { createTeamForClaim } = await import('../web-routes.js')
  if (typeof createTeamForClaim !== 'function') {
    return refusal(LEAD_TOOL_CODE.INTERNAL, '这个版本没有提供"自动建团队"的入口：请先在面板上建一支团队，再带 teamId 认领。')
  }
  const made = await createTeamForClaim(rt, { name: undefined })
  if (made.ok !== true) {
    return refusal(LEAD_TOOL_CODE.INTERNAL, `自动建团队失败：${made.message ?? made.code}`)
  }
  return made
}

/**
 * 认领模块的拒绝 → 工具码。
 *
 * 两个模块的分工是"认领管名册、工具管说话"，所以码表要显式对上；`session-busy` /
 * `session-taken` 在两边**同名**（模型看到的是同一个词），其余按语义映射。
 * @returns {object}
 */
function mapClaimRefusal(result) {
  const code = result?.code
  if (code === CLAIM_REASON.SESSION_BUSY) {
    return refusal(LEAD_TOOL_CODE.SESSION_BUSY, String(result?.message ?? '这个会话已经在驱动另一支团队了。'), { teamId: result?.teamId })
  }
  if (code === CLAIM_REASON.SESSION_TAKEN) {
    return refusal(LEAD_TOOL_CODE.SESSION_TAKEN, String(result?.message ?? 'Lead 位置已被另一个会话占着。'), { holder: result?.holder })
  }
  if (code === CLAIM_REASON.READ_ONLY) {
    return refusal(LEAD_TOOL_CODE.READ_ONLY, String(result?.message ?? '本窗口只读。'))
  }
  if (code === CLAIM_REASON.TEAM_NOT_FOUND) {
    return refusal(LEAD_TOOL_CODE.TEAM_NOT_FOUND, String(result?.message ?? '没有这支团队。'), { teamId: result?.teamId })
  }
  if (code === CLAIM_REASON.INVALID) {
    return refusal(LEAD_TOOL_CODE.INTERNAL, String(result?.message ?? '认领参数不对。'))
  }
  return refusal(LEAD_TOOL_CODE.WRITE_FAILED, String(result?.message ?? `认领失败（${code}）。`))
}

// ---------------------------------------------------------------------------
// team_list
// ---------------------------------------------------------------------------

/** `team_list` 定义。 */
function teamListTool(rt) {
  return {
    name: 'team_list',
    description:
      '列出**这支团队**里的 Agent：名字、角色、活体状态、名下未完成的任务。派活之前用它确认名字（team_delegate 的 to 必须是这里列出的名字或 id）。'
      + '注意：宿主自带的 `list_agents` 只列 DSH 子 Agent（通常只有你自己），**团队同事要看这里**。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          code: { type: 'string' },
          message: { type: 'string' },
          team: {},
          agents: { type: 'array' },
        },
        required: ['ok'],
      },
      render: (args, value) => {
        void args
        if (value?.ok !== true) return renderText(value)
        const head = `团队「${value.team.name}」（${value.team.id}）${value.team.halted ? '［已停止］' : ''}`
        const lines = value.agents.map((row) => {
          const marks = [row.isLead ? 'Lead' : null, row.removed ? '已离队' : null].filter(Boolean).join('，')
          const titles = Array.isArray(row.openSubjects) ? row.openSubjects.filter((item) => typeof item === 'string' && item !== '') : []
          // ★ 空闲就说空闲，别把 `idle／idle` 这种内部枚举原样丢给模型（用户 2026-12-04：
          //   Lead 读懂 `working／working` 之后回答"他正在干活"，而那个人手上一件事都没有）。
          //   两个字段本来是同义重复：`activity` 是活体、`status` 是名册，空闲时都没信息量。
          const state = row.openTasks === 0 && (row.activity === 'idle' || row.activity === 'unknown') && row.status !== 'working'
            ? '目前空闲'
            : `${row.activity}／${row.status}`
          const open = row.openTasks === 0
            ? '没有未完成的任务'
            : `${row.openTasks} 条未完成${titles.length === 0 ? '' : `（${titles.join('；')}）`}`
          return `- ${row.name}（${row.id}）${marks === '' ? '' : `［${marks}］`}：${state}，${open}`
        })
        return renderText([head, ...lines].join('\n'))
      },
    },
    async execute(args, exec) {
      void args
      const located = await locateCaller(rt, exec)
      if (located.refusal !== null) return located.refusal
      const denied = requireLead(located.where)
      if (denied !== null) return denied
      const found = await readTeamOrRefuse(rt, located.where.teamId)
      if (found.refusal !== null) return found.refusal
      const team = found.team
      const teamId = team.id
      const tasks = allTasks(team)
      // 活体状态**只**从 `snapshot()` 拿（规格 §10.3「持久 + 活体」由快照层合成，
      // 与面板看的是同一份）。工具层不自己调 `activityOf` —— 那就是第二套判据。
      const live = new Map()
      try {
        const { snapshot } = await import('../snapshot.js')
        const snap = await snapshot(rt, teamId)
        for (const agent of Array.isArray(snap?.agents) ? snap.agents : []) live.set(agent.id, agent)
      } catch (error) {
        // 活体读不到不阻断：持久层已经能回答"有谁、在手上有几条活"。
        // 但**必须留痕** —— 否则"全员的 activity 都是 unknown"看起来像"所有会话都不见了"，
        // 而其实是这里吞了一个异常（写错测试接缝时正是这种形状）。
        if (typeof rt.warn === 'function') {
          rt.warn(`agent-team: team_list 读不到快照（activity 会退成 unknown）：${String(error?.message ?? error)}`)
        }
      }
      const agents = allAgents(team).map((record) => {
        const mine = tasks.filter((task) => task.assignee === record.id)
        const open = mine.filter((task) => task.status !== 'completed' && task.status !== 'failed' && task.status !== 'cancelled')
        const row = live.get(record.id)
        return {
          id: record.id,
          name: record.name,
          role: typeof record.role === 'string' ? record.role : '',
          isLead: record.id === team.leadId,
          status: record.status,
          // 活体状态优先（规格 §10.3）：`snapshot()` 已经做了"活体覆盖持久"的合成；
          // 快照读不出这个成员（已移除 / 刚建）时退成 `'unknown'` —— **不是** `'idle'`
          // （`unknown` 是"没有证据"，`idle` 是"确实闲着"，两者不能混）。
          activity: row?.activity ?? 'unknown',
          badge: row?.badge ?? null,
          removed: record.status === 'removed',
          openTasks: open.length,
          openTaskIds: open.map((task) => task.id),
          // ★ 名下的真任务标题（用户 2026-12-04：Lead 要答"他在干什么"，只给 id 它只能猜）。
          //   只给前三条：`team_list` 的结果整段进模型上下文，一个人 20 条任务会把上下文撑坏。
          openSubjects: open
            .filter((task) => task.kind !== 'chat')
            .slice(0, 3)
            .map((task) => (typeof task.subject === 'string' ? task.subject.slice(0, 60) : '')),
        }
      })
      return {
        ok: true,
        code: LEAD_TOOL_CODE.OK,
        message: `${agents.length} 个 Agent`,
        team: { id: team.id, name: team.name, leadId: team.leadId, phase: team.phase, halted: team.halted === true },
        agents,
      }
    },
  }
}

// ---------------------------------------------------------------------------
// team_delegate
// ---------------------------------------------------------------------------

/**
 * 挑一个没被占用的任务 id。
 * @param {object} team
 * @returns {string}
 */
function freshTaskId(team) {
  const taken = new Set(Object.keys(isRecord(team?.tasks) ? team.tasks : {}))
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const id = newTaskId()
    if (!taken.has(id)) return id
  }
  // 8 次都撞上：交给 `__addTask` 去判（它会把重复 id 拒掉，不会静默覆盖）。
  return newTaskId()
}

/** `team_delegate` 定义。 */
function teamDelegateTool(rt) {
  return {
    name: 'team_delegate',
    description:
      '把一个具体任务派给团队里的另一个 Agent，返回工作编号（#w…）。它的结果会自动回来，'
      + '并把所有事情都交出去之后**结束你的轮次**——不要等待或轮询。'
      + '目标必须在 team_list 里（名字或 id）；不能派给自己；会造成环的派活会被拒绝。',
    parameters: {
      type: 'object',
      properties: {
        to: { type: 'string', description: '接活的人：team_list 里的名字或 agent id' },
        goal: { type: 'string', description: '自成一体、可独立执行的任务或问题（对方看不到这段对话）' },
      },
      required: ['to', 'goal'],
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
        },
        required: ['ok'],
      },
      render: (args, value) => {
        void args
        return renderText(value?.message ?? value)
      },
    },
    async execute(args, exec) {
      const goal = typeof args?.goal === 'string' ? args.goal.trim() : ''
      if (goal === '') return refusal(LEAD_TOOL_CODE.EMPTY_GOAL, 'goal 是空的：说清楚要对方做什么（或问什么）。')
      if (typeof args?.to !== 'string' || args.to.trim() === '') {
        return refusal(LEAD_TOOL_CODE.BAD_TARGET, 'to 缺失：要给谁派活？名字见 team_list。')
      }
      const to = args.to.trim()

      const located = await locateCaller(rt, exec)
      if (located.refusal !== null) return located.refusal
      const { teamId, agentId: fromAgentId } = located.where

      const found = await readTeamOrRefuse(rt, teamId)
      if (found.refusal !== null) return found.refusal
      /**
       * ★ 准入放在读名册**之后**：成员也能派活（2026-12-11），但要看它处在第几层，
       *   而层数得从名册的 `dispatchedBy` 链上算。原来这里是 `requireLead(...)`，
       *   一读 `located.where` 就判，拿不到 team。
       */
      const denied = requireDelegateAllowed(located.where, found.team)
      if (denied !== null) return denied
      const team = found.team

      // ① 团队状态。**先于**任何一次落盘（Review Focus #5：halt 之后不能再有新派活）。
      const blocked = teamRefusal(team)
      if (blocked !== null) return refusal(blocked.code, blocked.message, { teamId })

      // ② 目标。自己 / 不存在 / 已离队 三种都必须说清。
      const target = resolveAgent(team, to)
      if (target === undefined) {
        const names = liveAgents(team).map((record) => record.name).join(', ') || '（没有活着的成员）'
        return refusal(LEAD_TOOL_CODE.UNKNOWN_AGENT, `没有叫 ${to} 的 Agent。团队里有：${names}。`, { to })
      }
      if (target.status === 'removed') {
        return refusal(LEAD_TOOL_CODE.UNKNOWN_AGENT, `「${target.name}」已经离队（status=removed），不能再接活。请用 team_list 确认还在的人。`, { to, agentId: target.id })
      }
      if (target.id === fromAgentId) {
        return refusal(LEAD_TOOL_CODE.SELF, '不能把活派给自己：自己那一份直接写在回答里。', { to })
      }

      // ③ **判忙先于判环**（审查 M-1）。理由：环判定问的是"目标的那条链上有没有我"，
      //    而对一个**已经有一条我派的活**的成员，那条链本来就含我；把它判成 `cycle` 会让
      //    "给同一个人再派一件"永远失败，而规格 §7 / Task 15 的意图是**排队**。
      //    所以顺序是：先看它忙不忙 → 忙就**只落任务、不建 work**（排队，下一轮闲置边补）；
      //    不忙才问环。
      //
      //    判据用 {@link workHolds} 的口径（`pending` 也算占），不是
      //    `listOpenWorks.some(to)`：后者把 `waiting` 等一切非终态都算忙，与群逻辑不一致。
      const ledger = await ledgerOrRefuse(rt)
      if (ledger.refusal !== null) return ledger.refusal
      const db = ledger.db

      // ④ **一次** `mutateTeam`（async 回调）：锁内重判 → 判忙 → 建 work → 落任务 → 挂
      //    `outgoing`。判忙、建 work、挂指针必须在**同一把团队锁**里：拆开就会留下
      //    "有可派任务、却没有 work 指着它"的窗口（`scheduler.js` 的 `no-work` 白耗一代；
      //    并发的 `onMemberIdle` 会抢先补一条 `from:'user'` 的第二条 work）——这正是 Task 15
      //    明确消灭过的形状（`group.js:1402` 也是这么写的，`mutateTeam` 的回调**可以** async）。
      //
      //    ⚠️ **本条任务不写 `dispatchedBy`**：那条边由 `scheduler.js` 的派单事务写
      //    （Task 13 §G4：唯一写入点），而且它是在锁内**先读名册、再判环、再落盘**的，
      //    所以"我 → 目标"这条边在判环时还看不见 —— 首派不会撞上自己。
      const taskId = freshTaskId(team)
      let workId = null
      let gone = null
      let queued = false
      /** 判忙那一刻的"在跑 / 名额"（P2 / M4：文案要说名额，不是"手上有活"）。 */
      let busyAtDispatch = { active: 0, limit: 1 }

      /**
       * 目标成员的名额上限。
       *
       * 吃 `rt.botOf` —— 它现在**写时更新**（见 `index.js` 的 `botsKnown`），所以刚
       * `create-bot` / `save-bot` 完就派活也能读到新上限，不必在这里再各读一次盘。
       * 拿不到就按 1（旧契续：一个成员同时只跑一轮）。
       */
      const botForLimit = typeof rt?.botOf === 'function' ? rt.botOf(teamId, target.id) : undefined
      const limit = Number.isInteger(botForLimit?.maxConcurrentTasks) && botForLimit.maxConcurrentTasks >= 1
        ? Math.min(botForLimit.maxConcurrentTasks, HARD_CAP_CONCURRENT)
        : 1
      busyAtDispatch = { active: 0, limit }

      try {
        await rt.mutateTeam(teamId, async (fresh) => {
          const inLock = teamRefusal(fresh)
          if (inLock !== null) {
            gone = refusal(inLock.code, inLock.message, { teamId, to })
            throw Object.assign(new Error('locked'), { __toolRefusal: gone })
          }
          const targetNow = fresh?.agents?.[target.id]
          if (!isRecord(targetNow) || targetNow.status === 'removed') {
            gone = refusal(LEAD_TOOL_CODE.UNKNOWN_AGENT, `成员「${target.name}」在派活之前离队了。`, { teamId, to })
            throw Object.assign(new Error('locked'), { __toolRefusal: gone })
          }
          // ① 忙 → 只落任务（排队）。
          //
          // ★ P2 / M1：这里的"忙"**按名额**判，不是"手上有一条活"。
          //
          //   历史：原来是 `open.some(...)` —— 目标名下只要有一条未结算 work 就算忙。
          //   那在"一个成员同时只跑一轮"的时代是对的，但并发放开之后它就错了：
          //   一个 `maxConcurrentTasks: 4` 的 Bot 连派 3 条，第 2、3 条会被判"忙"而
          //   **只落任务、不建 work**。结果这两条永远停在 `pending`，等一个永远不来的
          //   闲置边（`onMemberIdle` 只在成员**空闲**时触发，而它一直有名额却从没被派满）。
          //
          //   真机症状（`e2e-multi-task` 偶发红）：3 条任务只有 2 条 work，
          //   `["k_1:in_progress","k_2:pending","k_3:pending"]`。
          //
          //   所以判据改成「已占名额数 >= 名额上限」。默认上限仍是 1（Bot 没配时），
          //   于是单槽语义原样保留 —— `tools-lead.test.mjs` 那条"目标忙 → 排队"不受影响。
          const open = typeof db.listOpenWorks === 'function' ? await db.listOpenWorks(teamId) : []
          const active = open.filter((work) => work.to === target.id && workHolds(fresh, work)).length
          const busy = active >= limit
          if (busy) busyAtDispatch = { active, limit }
          // ② 不忙才问环（此时"目标名下没有我派的未结束活"，镜像论元不会被自己的边命中）。
          if (!busy && delegationWouldCycle(fresh, fromAgentId, target.id)) {
            gone = refusal(
              LEAD_TOOL_CODE.CYCLE,
              `${nameOrId(fresh, fromAgentId)} → ${target.name} 会绕成环：换一个人派。`,
              { teamId, to },
            )
            throw Object.assign(new Error('locked'), { __toolRefusal: gone })
          }
          const added = __addTask(fresh, {
            id: taskId,
            subject: goal,
            assignee: target.id,
          })
          if (added.ok !== true) {
            gone = refusal(LEAD_TOOL_CODE.INTERNAL, `__addTask 拒绝：${added.reason}`, { teamId, to })
            throw Object.assign(new Error('locked'), { __toolRefusal: gone })
          }
          fresh.tasks[taskId].updatedAt = nowOf(rt)
          if (busy) {
            queued = true
            return
          }
          workId = await db.createWork({
            teamId,
            kind: 'delegation',
            from: fromAgentId,
            to: target.id,
            priority: 0,
            payload: { text: goal, taskId, by: fromAgentId, origin: 'delegate' },
          })
          fresh.tasks[taskId].outgoing = { workId }
          fresh.tasks[taskId].updatedAt = nowOf(rt)
        })
      } catch (error) {
        if (gone !== null) {
          if (workId !== null) {
            try { await db.settleWork(workId, { status: 'stopped', summary: `派活被拒：${gone.code}` }) } catch { /* 交给对账 */ }
          }
          return gone
        }
        if (workId !== null) {
          try { await db.settleWork(workId, { status: 'stopped', summary: '写名册失败' }) } catch { /* 交给对账 */ }
        }
        return refusal(
          LEAD_TOOL_CODE.WRITE_FAILED,
          `给「${target.name}」派活时写名册失败：${String(error?.message ?? error)}。`,
          { teamId, to },
        )
      }

      const taskRef = taskId
      // ⑤ 排队：任务留着，下一轮闲置边（`onMemberIdle`）会给它补 work。
      //    回执**也要**有工作编号（父会话靠它找到这条活）—— 没有 work 时用任务 id。
      if (queued || workId === null) {
        await noteEvent(rt, teamId, { kind: 'dispatch', task: taskRef, work: null, from: fromAgentId, to: target.id, queued: true, text: goal })
        return {
          ok: true,
          code: LEAD_TOOL_CODE.OK,
          queued: true,
          taskId,
          workId: null,
          workRef: `#${taskId}`,
          to: target.name,
          delivered: false,
          message:
            // ★ 文案说**名额**，不是"手上有活"（P2 / M4）：并发放开之后，"忙"的含义
            //   从"手上有一条"变成了"名额用满"。模型看到 "4/4 条在跑" 才知道该等多久。
            `${target.name} 手上 ${busyAtDispatch.active}/${busyAtDispatch.limit} 条在跑，这条已排进队列（工作 ${taskRef}）。`
            + '他空出名额就会看到；不要等待或轮询。\n'
            + '你把所有事情都交出去之后，结束你的轮次——每完成一个子任务都会把你带回来。',
        }
      }

      // ⑥ 同一轮派出：`dispatchTo` 有返回值，`kickAgent` 没有（Task 14 §8-5）。
      //    ★ `byAgentId` 必须传（Task 14 §8-3）：那是 `wouldCycle` 第二条件边的唯一写入点。
      const workRef = `#${workId}`
      let dispatched
      if (typeof rt?.scheduler?.dispatchTo === 'function') {
        try {
          dispatched = await rt.scheduler.dispatchTo(teamId, target.id, { byAgentId: fromAgentId })
        } catch (error) {
          dispatched = { ok: false, reason: 'internal', detail: String(error?.message ?? error) }
        }
      } else {
        dispatched = { ok: false, reason: 'no-scheduler', detail: 'rt.scheduler 缺失：信已进账，但没有被叫醒' }
      }

      // ⑦ 回执文案：规格 §9.2 的三句**复用** `renderDispatch`（不要在这里再写一份）。
      const message = renderDispatch({ fromName: nameOrId(team, fromAgentId), toName: target.name, workRef, goal })
      await noteEvent(rt, teamId, {
        kind: 'dispatch',
        task: taskRef,
        work: workId,
        from: fromAgentId,
        to: target.id,
        queued: false,
        delivered: dispatched?.ok === true,
        reason: dispatched?.reason ?? null,
        text: goal,
      })
      return {
        ok: true,
        code: LEAD_TOOL_CODE.OK,
        queued: false,
        taskId,
        workId,
        workRef,
        to: target.name,
        delivered: dispatched?.ok === true,
        dispatchReason: dispatched?.reason ?? null,
        // 回执里**明确带上"派出去没有"**：`ok:true` 是"活建好了"，`delivered:false` 是
        // "现在还投不出去（等下一次 status 边）"—— 两者不能混成一个布尔。
        message: dispatched?.ok === true
          ? message
          : `${message}\n\n（现在还没投出去：${dispatched?.reason ?? 'unknown'}。它会在下一次成员状态变化时自动重试；不要等待或轮询。）`,
      }
    },
  }
}

/** 显示用的名字（找不到就回 id）。 */
function nameOrId(team, agentId) {
  const record = isRecord(team?.agents) ? team.agents[agentId] : undefined
  return isAgent(record) ? record.name : String(agentId ?? '')
}

/**
 * 一条 work **是不是真的还占着这个成员** —— `group.js` 的 `workHolds` 的同构实现。
 *
 * 判据：名册上有**一条没结束的任务**（`pending` / `claimed` / `in_progress`）指着这条
 * work，**并且**这条 work 在账上还没结算。
 *
 * ⚠️ 这是**第二份**判据（`member.js` 里有同样的一份）：`group.js` 的 `workHolds` 是模块
 * 私有的，工具层拿不到。两份都配了**一致性探针**（`tools-lead` / `tools-member` 各有
 * 固定的输入表），任一边改了式子都会变红。
 *
 * 为什么不写 `listOpenWorks(teamId).some(work => work.to === 目标)`：那把 `waiting` 等
 * 一切非终态都算"忙"，于是"任务被取消、work 没结算"会让成员**永久** busy（Task 15 的 I1
 * 修过同一个坑）。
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

/**
 * 环的**前置**检查：从**接活人**出发，会不会绕回**派活人**。
 *
 * ## `wouldCycle` 到底命中什么（读源码 + 实测，不是猜）
 *
 * `wouldCycle(team, from, to)` 的语义是"**从 `from` 出发**的链上有没有 `to`"；`from` 的起点
 * 包含"from 名下的任务"与"from 派出去的任务"，而**途中把 `assignee` 与 `dispatchedBy`
 * 都当成命中 `to`**（`tasks.js`）。也就是说命中的对象**是 `to`**，不是 `from`。
 *
 * 所以直接问 `wouldCycle(我, 目标)` 有三个问题（实测，见 `test/tools-lead.test.mjs` 的
 * "权威判据与工具层镜像"那一组）：
 *
 * 1. "我 → 目标"这条**已经存在的边**（目标名下那条活的 `dispatchedBy` 就是我）它的
 *    `assignee` 恰好等于目标 → 一撞就中 → **给同一个人派第二单恒判环**。
 * 2. 因此"忙 → 排队"分支永远走不到。
 *
 * ## 这里问的是它的镜像
 *
 * "我派给目标会不会绕回去" ≡ "**从目标往上走**，会不会走回我"：
 * `wouldCycle(team, 目标, 我)`。它只在"目标那条链上真的出现了我"时才为真。
 *
 * ## 还要先剔掉"我自己已经派给他的那条边"（P2 / M1）
 *
 * 镜像方向对了，但它**仍把「目标名下那条我派给他的任务」算成目标的链**：那条任务的
 * `dispatchedBy` 就是我，于是走一步就撞上"我"。结果是「同一对成员派第二单」恒判环。
 *
 * 在"一个成员同时只跑一轮"的时代看不出来：第一单派完目标就忙了，判忙先于判环，根本
 * 走不到这里。并发放开之后（P2 / M1 按**名额**判忙）第二单真的会走到判环，于是立刻回
 * `Lead → Worker 会绕成环` —— `e2e-multi-task` 的红就是这么来的（3 条任务只跑 1 条）。
 *
 * 正确的问法是「**加**这条新边会不会成环」：先把与这一条**完全相同**的已有边剔掉再问。
 * 重复添加同一条边不改变任何可达性，不可能因此新造出环；而 `Alice → Bob` 之后
 * `Bob → Alice` 是另一对方向，不在剔除之列，仍然会被拦住。
 *
 * ## 与调度器（权威）的关系
 *
 * `scheduler.js` 在**它自己读到的、锁内的**名册上问同一个问题（`cycleAfterAddingEdge`
 * 做了同样的剔除）。本函数是"早一点、给人话"的版本：**同一条边、同一个判据**。
 *
 * @param {object} team 名册
 * @param {string} fromAgentId 派活人
 * @param {string} toAgentId 接活人
 * @returns {boolean} 加这条边会成环时为 `true`
 */
function delegationWouldCycle(team, fromAgentId, toAgentId) {
  const withoutExistingEdge = {
    ...team,
    tasks: Object.fromEntries(
      Object.entries(isRecord(team?.tasks) ? team.tasks : {})
        .filter(([, task]) => !(isRecord(task) && task.assignee === toAgentId && task.dispatchedBy === fromAgentId)),
    ),
  }
  return wouldCycle(withoutExistingEdge, toAgentId, fromAgentId)
}

// ---------------------------------------------------------------------------
// team_status
// ---------------------------------------------------------------------------

/**
 * 穿过硬上限：按"最省"的顺序丢字段，直到装得下。
 *
 * 丢的顺序是显式写死的（**①** 丢掉任务分页 → **②** 成员行只留能一眼判断的几格），
 * 这样"超限时看到的是什么"是**确定的**，而不是"看运气"。两者的取舍理由：
 *
 * - ① 分页是"显式要来的增量信息"，摘要的骨架（计数 + 每个成员一行）不能因为它被挤掉。
 * - ② 剩下的只有成员行本身。此时丢的是 `currentTask` / `progress` 这类派生格；
 *   计数与活体状态（`activity` / `badge` / `unread`）必须留着 —— 没有它们这就不叫摘要了。
 *
 * 若连②都装不下（比如上千个成员），返回的结果仍然会被 `_oversize: true` 标出来，
 * 让调用方知道"这次看到的不是全貌"，而不是静默截断。
 *
 * @param {object} value
 * @returns {{ value: object, bytes: number, truncated: boolean }}
 */
function fitStatus(value) {
  let current = value
  let bytes = Buffer.byteLength(JSON.stringify(current), 'utf8')
  if (bytes <= MAX_STATUS_BYTES) return { value: current, bytes, truncated: false }
  // ① 丢掉任务分页。
  if (Array.isArray(current.tasks) && current.tasks.length > 0) {
    current = { ...current, tasks: [], tasksTruncated: true }
    bytes = Buffer.byteLength(JSON.stringify(current), 'utf8')
    if (bytes <= MAX_STATUS_BYTES) return { value: current, bytes, truncated: true }
  }
  // ② 成员行收窄到判断现状所必需的几格。
  if (Array.isArray(current.agents)) {
    current = {
      ...current,
      agents: current.agents.map((row) => ({
        id: row.id,
        name: row.name,
        isLead: row.isLead,
        removed: row.removed,
        activity: row.activity,
        badge: row.badge,
        counts: row.counts,
        unread: row.unread,
      })),
    }
    bytes = Buffer.byteLength(JSON.stringify(current), 'utf8')
  }
  return { value: current, bytes, truncated: true }
}

/** `team_status` 定义。 */
function teamStatusTool(rt) {
  return {
    name: 'team_status',
    description:
      '团队快照的**摘要**：计数、每个成员一行（活体状态 + 徽标 + 进度）、每个任务状态各多少条。'
      + '要逐条看任务就传 tasks: true（分页，limit 最多 ' + STATUS_PAGE_LIMIT + '）。'
      + '派活之后**不要**反复轮询它：结果回来时你会被带回这个会话。',
    parameters: {
      type: 'object',
      properties: {
        tasks: { type: 'boolean', description: '为 true 时额外返回一页任务明细（标题截断）' },
        limit: { type: 'integer', description: `一页几条（默认且最多 ${STATUS_PAGE_LIMIT}）` },
        offset: { type: 'integer', description: '从第几条开始（默认 0）' },
        agent: { type: 'string', description: '只看这一个人（名字或 agent id）。答"他在干什么"时用它，不用拉整个团队' },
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
          team: {},
          summary: {},
          agents: { type: 'array' },
          tasks: { type: 'array' },
        },
        required: ['ok'],
      },
      render: (args, value) => {
        void args
        if (value?.ok !== true) return renderText(value)
        const head = `团队「${value.team.name}」（${value.team.id}，${value.team.phase}${value.team.halted ? '，已停止' : ''}）`
        const counts = value.summary.tasks
        const countsLine = `任务 ${counts.total} 条：` + TASK_STATUSES.filter((status) => counts[status] > 0).map((status) => `${status} ${counts[status]}`).join('，')
        const lines = value.agents.map((row) => `- ${row.name}（${row.id}）：${row.activity}／${row.badge}，进度 ${row.progress}%（${row.counts.completed}/${row.counts.total}）`)
        const tail = Array.isArray(value.tasks)
          ? ['', `任务（${value.tasksOffset + 1}–${value.tasksOffset + value.tasks.length} / ${value.tasksTotal}）：`, ...value.tasks.map((task) => `  - ${task.id} ${task.subject}${task.truncated ? '…' : ''}（${task.status}，${task.assignee ?? '无主'}）`)]
          : []
        return renderText([head, `${value.summary.agents} 个 Agent`, countsLine, ...lines, ...tail].join('\n'))
      },
    },
    async execute(args, exec) {
      // `rt.teams()` 是装配层给的"团队在哪"（Task 18 §3 的一行）—— 空列表 = 还没有团队。
      // **不用 `rt.locate` 判断"有没有团队"**：没有团队时任何会话都查不到归属，用 `locate`
      // 会把"还没建团队"误报成"这个会话不属于任何团队"（两种原因的修法完全不同）。
      const summaries = typeof rt.teams === 'function' ? await rt.teams().catch(() => null) : null
      const teamIds = (Array.isArray(summaries) ? summaries : []).map((summary) => summary?.id).filter(filled)
      if (teamIds.length === 0) {
        return refusal(LEAD_TOOL_CODE.NO_TEAM, '数据目录里还没有团队：先让用户建一个团队（面板或 create-team），再调用 team_status。')
      }
      // 有多个团队时按调用者的会话定位；定位不到就用第一个（P0 单团队是常态）。
      const located = await locateCaller(rt, exec)
      const teamId = located.where?.teamId !== undefined && teamIds.includes(located.where.teamId)
        ? located.where.teamId
        : teamIds[0]

      // 复用 `snapshot()`（规格 §10.4：磁盘真相 + 活体补丁 + 派生徽标，**服务端组装**），
      // 然后把它的原文收窄成摘要。收窄是**本模块**的事：快照给面板用，摘要给模型用。
      let snap
      try {
        const { snapshot } = await import('../snapshot.js')
        snap = await snapshot(rt, teamId)
      } catch (error) {
        return refusal(LEAD_TOOL_CODE.TEAM_NOT_FOUND, `读不出团队 ${teamId} 的快照：${String(error?.message ?? error)}。`, { teamId })
      }

      /**
       * ★ `agent` 过滤（P2 / M2）：只看一个人。
       *
       * 用户问"架构师手上三条进度如何"时，拉整个团队的任务明细既慢又吵。按人过滤之后
       * 返回的就是他那几条。**认不出这个名字就拒绝**，不静默返回全团队 —— 那会让模型
       * 以为"这些就是他名下的"。
       */
      const wantedAgent = typeof args?.agent === 'string' ? args.agent.trim() : ''
      let filterAgentId = null
      if (wantedAgent !== '') {
        const target = resolveAgent(await rt.readTeam(teamId).catch(() => null), wantedAgent)
        if (target === undefined) {
          const names = (Array.isArray(snap.agents) ? snap.agents : []).map((row) => row.name).join(', ')
          return refusal(LEAD_TOOL_CODE.UNKNOWN_AGENT, `没有叫「${wantedAgent}」的 Agent。团队里有：${names || '（没有活着的成员）'}。`, { agent: wantedAgent })
        }
        filterAgentId = target.id
      }

      const allTasks = Array.isArray(snap.tasks) ? snap.tasks : []
      const tasks = filterAgentId === null ? allTasks : allTasks.filter((task) => task.assignee === filterAgentId)
      const counts = { total: tasks.length }
      for (const status of TASK_STATUSES) counts[status] = tasks.filter((task) => task.status === status).length

      const rows = (Array.isArray(snap.agents) ? snap.agents : [])
        .filter((agent) => filterAgentId === null || agent.id === filterAgentId)
        .map((agent) => ({
        id: agent.id,
        name: agent.name,
        isLead: agent.isLead === true,
        removed: agent.status === 'removed',
        activity: agent.activity,
        badge: agent.badge,
        progress: agent.progress,
        counts: agent.counts,
        currentTask: agent.currentTask ?? null,
        unread: agent.unread ?? null,
      }))

      const value = {
        ok: true,
        code: LEAD_TOOL_CODE.OK,
        team: snap.team,
        haltReason: null,
        summary: { agents: rows.length, tasks: counts, messageCount: snap.messageCount, inbox: snap.inbox },
        agents: rows,
        ...(filterAgentId === null ? {} : { filteredAgent: filterAgentId }),
      }

      // 分页（显式要才给）。标题截断是为了"一格一行、一眼能读"。
      if (args?.tasks === true) {
        const limit = Math.max(1, Math.min(STATUS_PAGE_LIMIT, Number.isInteger(args?.limit) ? args.limit : STATUS_PAGE_LIMIT))
        const offset = Math.max(0, Number.isInteger(args?.offset) ? args.offset : 0)
        const page = tasks.slice(offset, offset + limit).map((task) => {
          const subject = typeof task.subject === 'string' ? task.subject : ''
          const truncated = subject.length > STATUS_TASK_TITLE_CHARS
          return {
            id: task.id,
            subject: truncated ? subject.slice(0, STATUS_TASK_TITLE_CHARS) : subject,
            truncated,
            status: task.status,
            state: task.state ?? null,
            assignee: task.assignee ?? null,
          }
        })
        value.tasks = page
        value.tasksTotal = tasks.length
        value.tasksOffset = offset
        value.tasksMore = offset + page.length < tasks.length
      }

      // halt 的理由不在快照里（`snap.team` 只带 id/name/phase/halted，规格 §10.4 的形状）——
      // 但它恰恰是"为什么不能派活了"的答案，模型必须看得到。所以从名册补一次。
      if (value.team?.halted === true) {
        try {
          const team = await rt.readTeam(teamId)
          if (filled(team?.haltReason)) value.haltReason = team.haltReason
        } catch {
          // 读不出来就算了：`halted: true` 已经是结论。
        }
      }

      const fitted = fitStatus(value)
      const out = fitted.value
      out.statusTruncated = fitted.truncated
      out.bytes = fitted.bytes
      return out
    },
  }
}

// ---------------------------------------------------------------------------
// team_halt
// ---------------------------------------------------------------------------

/** `team_halt` 定义。 */
function teamHaltTool(rt) {
  return {
    name: 'team_halt',
    description:
      '停掉团队（单向）。未完成的任务会被标成 cancelled，之后不再接受任何派活。'
      + '**改动不可逆，所以必须带 confirm: true** —— 在拿到用户明确同意之前不要带它：'
      + '先把"要停掉哪支团队、会取消多少条任务"说给用户听，得到同意再调。'
      + '只在该做的事都做完、或者用户明确要求停的时候用。',
    parameters: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: '为什么停（用户会看到；再停一次时不给则会保留上一次的理由）' },
        confirm: { type: 'boolean', description: '必须显式为 true：这是不可逆操作，模型要先把影响说给用户听' },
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
          halted: { type: 'boolean' },
          alreadyHalted: { type: 'boolean' },
          cancelled: { type: 'number' },
        },
        required: ['ok'],
      },
      render: (args, value) => {
        void args
        return renderText(value?.message ?? value)
      },
    },
    async execute(args, exec) {
      const reason = typeof args?.reason === 'string' ? args.reason.trim() : ''
      // ★ 二次确认（用户裁定）：停团队是不可逆的，缺了 `confirm: true` 就在**读名册之前**拒绝。
      //   判据用 `=== true`（严格布尔）：`"true"` 这种字符串不算确认 —— 模型偶尔会把布尔写成
      //   字符串，那正好是"还没真的想清楚"的形状。
      if (args?.confirm !== true) {
        return refusal(
          LEAD_TOOL_CODE.NEEDS_CONFIRM,
          '停团队是不可逆的（未完成的任务会被标成 cancelled，且没有 resume）：'
            + '先把"要停掉哪支团队、会取消多少条任务"告诉用户，得到明确同意后再带 confirm: true 重新调用。',
          { needsConfirm: 'halt' },
        )
      }
      const located = await locateCaller(rt, exec)
      if (located.refusal !== null) return located.refusal
      const denied = requireLead(located.where)
      if (denied !== null) return denied
      const { teamId, agentId: byAgentId } = located.where

      const found = await readTeamOrRefuse(rt, teamId)
      if (found.refusal !== null) return found.refusal
      const alreadyHalted = found.team.halted === true || found.team.phase === 'halted'

      // ★ 名册 + work 的收敛走 `tasks.js` 的 **`haltTeam`** —— 与面板那条路由
      //   （`web-routes.js` 的 `opHalt`）**同一份实现**（fix round 8 / I-3）。第一版两边各写
      //   一套：工具取消未完成任务并收敛 work，路由只改三个字段，于是"同一个按钮，Lead 按
      //   和用户按，得到的团队状态不一样"。
      let cancelled = 0
      let workConverged = 0
      const ledger = await ledgerOrRefuse(rt)
      try {
        const halted = await haltTeam({
          mutate: (fn) => rt.mutateTeam(teamId, (fresh) => { fn(fresh) }),
          db: ledger.refusal === null ? ledger.db : null,
          teamId,
          reason,
          readTeam: (id) => rt.readTeam(id),
          warn: typeof rt.warn === 'function' ? (line) => rt.warn(line) : undefined,
        })
        cancelled = halted.cancelled
        workConverged = halted.worksStopped
      } catch (error) {
        return refusal(
          LEAD_TOOL_CODE.WRITE_FAILED,
          `停团队失败（写名册被拒）：${String(error?.message ?? error)}。`,
          { teamId },
        )
      }

      await noteEvent(rt, teamId, { kind: 'control', what: 'halt', by: byAgentId, reason: reason === '' ? null : reason, cancelled, works: workConverged })
      return {
        ok: true,
        code: LEAD_TOOL_CODE.OK,
        halted: true,
        alreadyHalted,
        cancelled,
        worksStopped: workConverged,
        haltReason: reason === '' ? (found.team.haltReason ?? null) : reason,
        message: (alreadyHalted
          ? `团队已经是停止状态（又确认了一次）；这次把 ${cancelled} 条未完成的任务标成了 cancelled。`
          : `团队已停止，${cancelled} 条未完成的任务标成了 cancelled。之后不再接受派活。`)
          + (workConverged > 0 ? `另有 ${workConverged} 条 work 收成 stopped（不会有活被永久卡在账上）。` : '')
          + (reason === '' ? '' : `原因：${reason}。`)
          + '需要团队重新接活时，用户可以让 Lead 调 team_resume —— 但那不会把这次取消的任务捡回来。',
      }
    },
  }
}

/**
 * `team_resume`：把 halted 团队恢复成 running（P2）。
 *
 * ## 它能恢复什么、不能恢复什么
 *
 * 恢复的是**团队级**的三个字段（`halted` / `haltReason` / `phase`）：之后又能派新活了。
 *
 * **恢复不了**被 halt 取消掉的任务 —— 那一步是不可逆的（`haltTeam` 把未完成任务的
 * `cancelled` 写死，`TRANSITIONS` 里终态没有出边）。所以工具的回执必须把这件事说清楚，
 * 否则模型会以为"resume 之后原来那些活会自己回来"，而用户看到的是团队空了。
 *
 * ## 为什么不是 `confirm: true` 那种危险动作
 *
 * halt 危险（丢活）；resume 只是重新打开接单，不改变任何已有数据。所以不带确认门槛。
 *
 * @param {object} rt
 * @returns {object} 工具定义
 */
function teamResumeTool(rt) {
  return {
    name: 'team_resume',
    description:
      '恢复一个已停止（halted）的团队，让它重新接受派活。'
      + '**不会**把 halt 时被取消的任务捡回来 —— 那些任务要重新派。',
    parameters: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: '恢复的原因（可选，写进事件账本）。' },
      },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          code: { type: 'string' },
          teamId: { type: 'string' },
          alreadyRunning: { type: 'boolean' },
          message: { type: 'string' },
        },
        required: ['ok'],
      },
      render: (args, value) => {
        void args
        return renderText(value?.message ?? (value?.ok === true ? '已恢复。' : '没有恢复。'), value)
      },
    },
    async execute(args = {}, exec) {
      const reason = typeof args?.reason === 'string' ? args.reason.trim() : ''
      const located = await locateCaller(rt, exec)
      if (located.refusal !== null) return located.refusal
      const denied = requireLead(located.where)
      if (denied !== null) return denied
      const { teamId, agentId: byAgentId } = located.where

      const found = await readTeamOrRefuse(rt, teamId)
      if (found.refusal !== null) return found.refusal
      const wasHalted = found.team.halted === true || found.team.phase === 'halted'

      if (!wasHalted) {
        return {
          ok: true,
          code: LEAD_TOOL_CODE.OK,
          teamId,
          alreadyRunning: true,
          message: `团队本来就接活（没有 halted），什么都不用做。`,
        }
      }

      try {
        await rt.mutateTeam(teamId, (team) => {
          const stillHalted = team.halted === true || team.phase === 'halted'
          if (!stillHalted) return
          team.halted = false
          team.haltReason = null
          team.phase = 'running'
        })
      } catch (error) {
        return refusal(
          LEAD_TOOL_CODE.WRITE_FAILED,
          `恢复团队失败（写名册被拒）：${String(error?.message ?? error)}。`,
          { teamId },
        )
      }

      await noteEvent(rt, teamId, { kind: 'control', what: 'resumed', by: byAgentId, reason: reason === '' ? null : reason })
      return {
        ok: true,
        code: LEAD_TOOL_CODE.OK,
        teamId,
        alreadyRunning: false,
        message: '团队已恢复，重新接受派活。'
          + '注意：halt 时被取消的任务**没有**自动捡回来 —— 需要重新派。'
          + (reason === '' ? '' : `原因：${reason}。`),
      }
    },
  }
}


/**
 * `team_plan`：把打算怎么分工摆出来（staging / §10.5）。
 *
 * **不建会话、不派单**：只把 `phase` 改成 `staged` 并落一份 `plan`。三处 guard
 * （`group.js` / `scheduler.js` / `snapshot.js`）已经把 `staged` 当成“不派”。
 *
 * 模型**不得在这一轮自己批准**（规格§10.5 硬性规则 2）—— 那是另一个工具 `team_approve`，
 * 而它要求“用户在规划之后还说过话”。
 *
 * @param {object} rt
 * @returns {object}
 */
function teamPlanTool(rt) {
  return {
    name: 'team_plan',
    description:
      '把你打算怎么分工摆给用户看（成员 + 任务），然后等他确认。'
      + '调用之后团队会停在「计划审阅」：**不建会话、不派活**。'
      + '不要自己批准 —— 用户看完并回话之后再调 team_approve。',
    parameters: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: '一句话说明这个计划要做什么。' },
        members: {
          type: 'array',
          description: '打算用哪些成员。已存在的写名字即可；新的需要 name。',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              role: { type: 'string' },
              persona: { type: 'string' },
            },
            required: ['name'],
          },
        },
        tasks: {
          type: 'array',
          description: '计划里的任务（按执行顺序）。',
          items: {
            type: 'object',
            properties: {
              subject: { type: 'string' },
              assignee: { type: 'string' },
              description: { type: 'string' },
            },
            required: ['subject'],
          },
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          code: { type: 'string' },
          teamId: { type: 'string' },
          state: { type: 'string' },
          members: { type: 'number' },
          tasks: { type: 'number' },
          message: { type: 'string' },
        },
        required: ['ok'],
      },
      render: (args, value) => {
        void args
        return renderText(value?.message ?? (value?.ok === true ? '计划已提交。' : '没有提交。'), value)
      },
    },
    async execute(args = {}, exec) {
      const located = await locateCaller(rt, exec)
      if (located.refusal !== null) return located.refusal
      const denied = requireLead(located.where)
      if (denied !== null) return denied
      const { teamId, agentId: byAgentId } = located.where

      const members = Array.isArray(args?.members) ? args.members : []
      const tasks = Array.isArray(args?.tasks) ? args.tasks : []
      if (members.length === 0 && tasks.length === 0) {
        return refusal(LEAD_TOOL_CODE.BAD_INPUT, '计划里至少要有一个成员或一条任务。', { teamId })
      }

      const made = newPlan({
        members,
        tasks,
        now: nowOf(rt),
        by: byAgentId,
        summary: typeof args?.summary === 'string' ? args.summary : '',
      })

      try {
        await rt.mutateTeam(teamId, (team) => {
          team.phase = 'staged'
          team.plan = made
        })
      } catch (error) {
        return refusal(LEAD_TOOL_CODE.WRITE_FAILED, `写计划失败：${String(error?.message ?? error)}。`, { teamId })
      }

      await noteEvent(rt, teamId, { kind: 'control', what: 'planned', by: byAgentId, members: made.members.length, tasks: made.tasks.length })
      return {
        ok: true,
        code: LEAD_TOOL_CODE.OK,
        teamId,
        state: made.state,
        members: made.members.length,
        tasks: made.tasks.length,
        message: `计划已提交：${made.members.length} 名成员 / ${made.tasks.length} 条任务。`
          + '团队现在停在「计划审阅」：**不会建会话、不会派活**。'
          + '把它告诉用户，等他确认（他回话之后你才能调 team_approve）。',
      }
    },
  }
}

/**
 * `team_approve`：用户看完计划、回话确认之后，把团队开起来（§10.5 硬性规则 2/3/4）。
 *
 * @param {object} rt
 * @returns {object}
 */
function teamApproveTool(rt) {
  return {
    name: 'team_approve',
    description:
      '批准上一次 team_plan 的计划并开始调度。'
      + '**只能在用户看完计划并回话之后调** —— 你不能替他批准。',
    parameters: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          code: { type: 'string' },
          teamId: { type: 'string' },
          state: { type: 'string' },
          message: { type: 'string' },
        },
        required: ['ok'],
      },
      render: (args, value) => {
        void args
        return renderText(value?.message ?? (value?.ok === true ? '已批准。' : '没有批准。'), value)
      },
    },
    async execute(_args = {}, exec) {
      const located = await locateCaller(rt, exec)
      if (located.refusal !== null) return located.refusal
      const denied = requireLead(located.where)
      if (denied !== null) return denied
      const { teamId } = located.where

      const found = await readTeamOrRefuse(rt, teamId)
      if (found.refusal !== null) return found.refusal
      // 人最后一次说话的时刻：`seenTurns` 里带 `user` 来源的那些。
      const humanSpokeAt = lastHumanTurnAt(found.team)

      const result = approvePlan({ plan: found.team.plan, now: nowOf(rt), humanSpokeAt })
      if (!result.ok) {
        return refusal(LEAD_TOOL_CODE.NEEDS_CONFIRM, result.detail, { teamId, reason: result.reason })
      }

      try {
        await rt.mutateTeam(teamId, (team) => {
          // ★ 先落盘（硬性规则 4：通知失败不回滚 —— 否则用户重试会重复批准）。
          team.plan = result.plan
          team.phase = 'running'
        })
      } catch (error) {
        return refusal(LEAD_TOOL_CODE.WRITE_FAILED, `批准落盘失败：${String(error?.message ?? error)}。`, { teamId })
      }

      await noteEvent(rt, teamId, { kind: 'control', what: 'approved' })

      // 规则 3：模型需要自己的控制消息才知道“可以开干”。投递失败只记录，不回滚。
      let deliveryError = null
      if (filled(result.steer) && typeof rt.scheduler?.kickAgent === 'function') {
        try {
          rt.scheduler.kickAgent(teamId, located.where.agentId)
        } catch (error) {
          deliveryError = String(error?.message ?? error)
        }
      }

      return {
        ok: true,
        code: LEAD_TOOL_CODE.OK,
        teamId,
        state: result.plan.state,
        message: result.reason === 'already'
          ? '这份计划已经批准过了，不重复通知。'
          : `计划已批准，团队开始调度。${deliveryError === null ? '' : `（通知模型时出了一点问题，不影响已批准：${deliveryError}）`}`
          + '开始建会话并派活。',
      }
    },
  }
}

// ---------------------------------------------------------------------------
// 导出面
// ---------------------------------------------------------------------------

/**
 * Lead 的全部工具定义（完整定义：`parameters` + `output.schema` + `output.render` + `execute`）。
 *
 * 现在是 **5 个**：`team_lead` 在前（它是进入团队的唯一门），后面是原来的 4 个。
 * `team_lead` 单独放第一位的第二个理由：模型的工具选择是从上往下读描述，第一个看到的
 * 应该是"怎么进来"，而不是"进来之后能做什么"。
 *
 * 定义是**每次调用现造的**：它们闭包住 `rt`，而 `rt` 是每个装配一份的。注册由
 * `lib/tools/index.js` 的 `installToolsFor` 负责（Task 21）。
 *
 * @param {object} rt - 运行时（用到的键见模块注释；缺任一键的行为在 {@link LEAD_TOOL_CODE} 的表里）。
 * @returns {Array<{ name: string, description: string, parameters: object, output: object, execute: Function }>}
 */
export function leadTools(rt) {
  if (rt === null || typeof rt !== 'object') throw new TypeError('leadTools 需要 rt 对象')
  return [
    teamLeadTool(rt),
    teamListTool(rt),
    teamDelegateTool(rt),
    teamStatusTool(rt),
    teamHaltTool(rt),
    teamResumeTool(rt),
    teamPlanTool(rt),
    teamApproveTool(rt),
  ]
}

/**
 * `PASS_TOKEN` 的再导出：成员工具（Task 20）要它。
 *
 * **不要**在这里重写一份语义 —— 沉默的判据只有 `group.js` 的 `isPass` 一处
 * （`[PASS]` 必须独占一行）。本模块只是把它交出去，免得 Task 20 自己抄一个字面量。
 */
export { PASS_TOKEN }

