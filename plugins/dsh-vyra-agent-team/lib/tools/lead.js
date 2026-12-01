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
import { newTaskId } from '../ids.js'
import { PASS_TOKEN } from '../group.js'
import { appendEvent } from '../state/events.js'
import { __addTask } from '../state/team.js'
import { wouldCycle } from '../tasks.js'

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
// team_list
// ---------------------------------------------------------------------------

/** `team_list` 定义。 */
function teamListTool(rt) {
  return {
    name: 'team_list',
    description:
      '列出团队里的 Agent：名字、角色、活体状态、名下未完成的任务。派活之前用它确认名字（team_delegate 的 to 必须是这里列出的名字或 id）。',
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
          const open = row.openTasks === 0 ? '没有未完成的任务' : `${row.openTasks} 条未完成（${row.openTaskIds.join(', ')}）`
          return `- ${row.name}（${row.id}）${marks === '' ? '' : `［${marks}］`}：${row.activity}／${row.status}，${open}`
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
      const denied = requireLead(located.where)
      if (denied !== null) return denied
      const { teamId, agentId: fromAgentId } = located.where

      const found = await readTeamOrRefuse(rt, teamId)
      if (found.refusal !== null) return found.refusal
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
          const open = typeof db.listOpenWorks === 'function' ? await db.listOpenWorks(teamId) : []
          const busy = open.some((work) => work.to === target.id && workHolds(fresh, work))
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
            `${target.name} 手上还有一条没结束的活，这条已经排进它的队列（工作 ${taskRef}）。`
            + '它下一轮结束时会看到；不要等待或轮询。\n'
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
 * ## 调用前提（**由调用方保证**，本函数不重判）
 *
 * 只在**目标不忙**时调用（`team_delegate` 先判 `workHolds`，不忙才问环）。目标名下没有
 * 我派的未结束活时，它的链上不会有"我"；真的绕回（Alice 派给 Bob 之后 Bob 派回 Alice）
 * 仍然会被这个镜像拦住 —— 那正是它该拦的形状。
 *
 * ## 与调度器（权威）的关系
 *
 * `scheduler.js:375` 在**它自己读到的、锁内的**名册上问 `wouldCycle(byAgentId, agentId)`；
 * 那一刻"本单"的 `dispatchedBy` 还没写（`:390` 在判环之后），所以首派不会撞自己。本函数
 * 是"早一点、给人话"的版本：**同一条边、同一个 `wouldCycle`**，只是换了起点。
 *
 * @param {object} team 名册
 * @param {string} fromAgentId 派活人
 * @param {string} toAgentId 接活人（必须**不忙**才调）
 * @returns {boolean} 会绕成环
 */
function delegationWouldCycle(team, fromAgentId, toAgentId) {
  return wouldCycle(team, toAgentId, fromAgentId)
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

      const tasks = Array.isArray(snap.tasks) ? snap.tasks : []
      const counts = { total: tasks.length }
      for (const status of TASK_STATUSES) counts[status] = tasks.filter((task) => task.status === status).length

      const rows = (Array.isArray(snap.agents) ? snap.agents : []).map((agent) => ({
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
      + '只在该做的事都做完、或者用户明确要求停的时候用。',
    parameters: {
      type: 'object',
      properties: { reason: { type: 'string', description: '为什么停（用户会看到；再停一次时不给则会保留上一次的理由）' } },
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
      const located = await locateCaller(rt, exec)
      if (located.refusal !== null) return located.refusal
      const denied = requireLead(located.where)
      if (denied !== null) return denied
      const { teamId, agentId: byAgentId } = located.where

      const found = await readTeamOrRefuse(rt, teamId)
      if (found.refusal !== null) return found.refusal
      const alreadyHalted = found.team.halted === true || found.team.phase === 'halted'

      let cancelled = 0
      const cancelledTaskIds = []
      try {
        await rt.mutateTeam(teamId, (fresh) => {
          fresh.halted = true
          fresh.phase = 'halted'
          // 理由是一条事实：没给理由的重复调用**不抹掉**第一次的理由（路由 `opHalt` 同裁定）。
          if (reason !== '') fresh.haltReason = reason
          else if (typeof fresh.haltReason !== 'string') fresh.haltReason = null

          // 未完成的任务标 `cancelled`（任务书 Step 1 第 5 条）。
          //
          // **只动三种未完成态**，终态原样：把一条 `completed` 的活"取消"掉等于把用户的成果
          // 改写成"没做"（路由 `opCancelTask` 同裁定）。`attemptId` 一并清空 —— 之后任何拿着
          // 旧令牌的 `team_update` 都会以 `stale` 被拒（Task 20 的 fail-closed）。
          //
          // **不写 `stopping`**：它在 `lib/**` 里没有任何清回 `false` 的写者（Task 11/14 的裁定）。
          for (const task of Object.values(isRecord(fresh.tasks) ? fresh.tasks : {})) {
            if (!isRecord(task)) continue
            if (task.status !== 'pending' && task.status !== 'claimed' && task.status !== 'in_progress') continue
            task.status = 'cancelled'
            task.attemptId = null
            task.updatedAt = nowOf(rt)
            cancelled += 1
            if (isRecord(task.outgoing) && filled(task.outgoing.workId)) cancelledTaskIds.push(task.outgoing.workId)
          }
        })
      } catch (error) {
        return refusal(
          LEAD_TOOL_CODE.WRITE_FAILED,
          `停团队失败（写名册被拒）：${String(error?.message ?? error)}。`,
          { teamId },
        )
      }

      // ★ work 侧的收敛（审查 M-3 / M-4 / Review Focus #5 的后半句："已投递的必须能收敛到
      //   终态"）。任务侧已经在上面收敛了；work 侧**不收敛**的话会留下永久 `queued` /
      //   `waiting` 的记录 —— 而 halt 之后 `onMemberIdle` 与 `claimTicket` 都在第一行
      //   返回，对账**永远不会再跑**，没人会替它们收尾。
      //
      //   收的是**哪几条**（判据写死，不盲结算）：
      //     a) 其任务**刚刚被这次 halt 标成 cancelled** 的（M-4：halt 那一刻刚建的 work）；
      //     b) 账上还在 `waiting` 的（M-3：`waiting` 不在对账的 open 集合里，永远进不了终态）。
      //
      //   收了之后如果**又**被 spring 回来（task 回 pending，work 回 queued），那条会在
      //   下面按 `workHolds` 再收一次 —— 幂等（`settleWork` 对终态是 no-op）。
      let workConverged = 0
      const ledger = await ledgerOrRefuse(rt)
      if (ledger.refusal === null) {
        const db = ledger.db
        try {
          const open = typeof db.listOpenWorks === 'function' ? await db.listOpenWorks(teamId) : []
          const after = await rt.readTeam(teamId)
          for (const work of open) {
            if (!isRecord(work) || !filled(work.id)) continue
            const targeted = cancelledTaskIds.includes(work.id)
            const waiting = work.status === 'waiting'
            // 还有一条**未取消**的任务指着它 → 那条活还有归属，交给正常路径；只收"没人要的"。
            const stillWanted = workHolds(after, work)
            if (!targeted && !waiting) continue
            if (stillWanted && !waiting) continue
            if (typeof db.settleWork === 'function') {
              await db.settleWork(work.id, { status: 'stopped', summary: `团队已停止（${reason === '' ? '未给原因' : reason}）` })
              workConverged += 1
            }
          }
        } catch (error) {
          // 账本收尾失败不改变 halt 的结果（名册已经是 halted），但要留痕：会有人看见 work 卡着。
          if (typeof rt.warn === 'function') rt.warn(`agent-team: halt 之后收尾 work 失败（会留在账上）：${String(error?.message ?? error)}`)
        }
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
          + (reason === '' ? '' : `原因：${reason}。`),
      }
    },
  }
}

// ---------------------------------------------------------------------------
// 导出面
// ---------------------------------------------------------------------------

/**
 * Lead 的 4 个工具定义（完整定义：`parameters` + `output.schema` + `output.render` + `execute`）。
 *
 * 定义是**每次调用现造的**：它们闭包住 `rt`，而 `rt` 是每个装配一份的。注册由
 * `lib/tools/index.js` 的 `installToolsFor` 负责（Task 21）。
 *
 * @param {object} rt - 运行时（用到的键见模块注释；缺任一键的行为在 {@link LEAD_TOOL_CODE} 的表里）。
 * @returns {Array<{ name: string, description: string, parameters: object, output: object, execute: Function }>}
 */
export function leadTools(rt) {
  if (rt === null || typeof rt !== 'object') throw new TypeError('leadTools 需要 rt 对象')
  return [teamListTool(rt), teamDelegateTool(rt), teamStatusTool(rt), teamHaltTool(rt)]
}

/**
 * `PASS_TOKEN` 的再导出：成员工具（Task 20）要它。
 *
 * **不要**在这里重写一份语义 —— 沉默的判据只有 `group.js` 的 `isPass` 一处
 * （`[PASS]` 必须独占一行）。本模块只是把它交出去，免得 Task 20 自己抄一个字面量。
 */
export { PASS_TOKEN }

