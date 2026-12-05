/**
 * 会话 → 任务 → Bot 的反查表（M1 / 设计 2026-12-02-bot-first-class §3.2）。
 *
 * ## 两个问句，两个答案（评审 B-3）
 *
 * 这是本模块最重要的设计。同一个会话，两个问题要的答案**相反**：
 *
 * | 问题 | 方法 | 已结算的任务会话 |
 * |---|---|---|
 * | "这条会话是谁在跑？" | {@link Registry.ownerOf} | **照答**（`settled: true`） |
 * | "往哪个会话投递？" | {@link Registry.deliveryTargetOf} | **`undefined`** |
 *
 * 为什么不能合成一个：
 *
 * - 投递（`deliveryTargetOf`）必须**绝不回退**——往死掉的任务发消息落进 Bot 的私聊是最隐蔽的
 *   bug。DS-BOT `threads.js:217-218` 把这条标成 `HARD INVARIANT`。
 * - 身份（`ownerOf`）必须**照答**——任务结算那一刻 Agent 的 turn 还在收尾，尾巴上的
 *   `team_update`（`member.js:317-320` 明确允许"终态任务补一句话"）就发生在**结算之后**。
 *   收成 `undefined` 会让这条现有能力**永久不可达**。
 *
 * ## 为什么索引要带 `active`
 *
 * `ownerOf` 与 `deliveryTargetOf` 被**同步**调用（`agent/status` 边、每次工具调用），
 * 不能每条再读一次任务文件。`index()` 时就把 `active` 算好。
 *
 * @module dsh-vyra-agent-team/bot/registry
 */

/** 占名额的状态（与 `tasks.js` 的 `ACTIVE_STATUSES` 同集合；这里独立写一份避免循环依赖）。 */
const ACTIVE_STATUSES = new Set(['claimed', 'in_progress'])

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const filled = (value) => typeof value === 'string' && value.trim() !== ''
/** 名册成员 id → Bot id（迁移的对应规则；已是 `b_` 的原样）。 */
const botIdOf = (agentId) => (typeof agentId === 'string' && agentId.startsWith('a_') ? `b_${agentId.slice(2)}` : agentId)

/**
 * 造一个空的注册表。
 *
 * @returns {Registry}
 */
export function createRegistry() {
  /** sessionId → botId（前台会话） */
  const chatOwners = new Map()
  /** sessionId → { taskId, botId, teamId, active } */
  const taskOwners = new Map()
  /** sessionId → { taskId? , botId, teamId, active }（搬家前的旧会话） */
  const pastOwners = new Map()
  /** botId → teamId */
  const botTeam = new Map()
  /** teamId → leadBotId */
  const teamLead = new Map()
  /** botId → foregroundSessionId */
  const foreground = new Map()
  /** taskId → { sessionId, active } */
  const taskById = new Map()

  /**
   * 重建全部索引。**可重复调用**：每次都先清空，不会残留上一次的条目。
   *
   * @param {{ teams?: object[], bots?: object[], tasks?: object[] }} input
   * @returns {void}
   */
  function index({ teams = [], bots = [], tasks = [] } = {}) {
    chatOwners.clear()
    taskOwners.clear()
    pastOwners.clear()
    botTeam.clear()
    teamLead.clear()
    foreground.clear()
    taskById.clear()

    // ① 团队 → Bot 归属（`ownerOf` 的 teamId / isLead 从这里来）
    for (const team of teams) {
      if (!isRecord(team) || !filled(team.id)) continue
      teamLead.set(team.id, filled(team.leadBotId) ? team.leadBotId : (filled(team.leadId) ? team.leadId : null))
      const members = Array.isArray(team.botIds)
        ? team.botIds
        : Object.keys(isRecord(team.agents) ? team.agents : {})
      for (const botId of members) {
        if (filled(botId)) botTeam.set(botId, team.id)
      }
      // ★ 名册上的 `agents[*].sessionId` 也是**前台会话**的证据（迁移前后都是）。
      //
      //   以前这里只认 `bots[*].foregroundSessionId`，于是"名册已指向 session、Bot 文件还
      //   没写"那段窗口里 `ownerOf` 答不出"我是谁"，身份段为空 —— 模型不知道自己是哪个 Bot。
      //   名册是派单的权威，它指向的会话必须能被反查。
      for (const [agentId, record] of Object.entries(isRecord(team.agents) ? team.agents : {})) {
        if (!isRecord(record) || record.status === 'removed' || !filled(record.sessionId)) continue
        const botId = botIdOf(agentId)
        if (filled(botId) && !chatOwners.has(record.sessionId)) {
          chatOwners.set(record.sessionId, botId)
          if (!foreground.has(botId)) foreground.set(botId, record.sessionId)
          if (!botTeam.has(botId)) botTeam.set(botId, team.id)
        }
      }
    }

    // ② Bot 的前台会话（`bots[*].teamIds` 是兜底：团队文件缺 botIds 时也能定位）
    for (const bot of bots) {
      if (!isRecord(bot) || !filled(bot.id)) continue
      if (!botTeam.has(bot.id) && Array.isArray(bot.teamIds) && filled(bot.teamIds[0])) {
        botTeam.set(bot.id, bot.teamIds[0])
      }
      if (filled(bot.foregroundSessionId)) {
        chatOwners.set(bot.foregroundSessionId, bot.id)
        foreground.set(bot.id, bot.foregroundSessionId)
      }
      for (const seg of Array.isArray(bot.foregroundSegments) ? bot.foregroundSegments : []) {
        if (filled(seg?.sessionId)) pastOwners.set(seg.sessionId, { botId: bot.id, teamId: botTeam.get(bot.id) ?? null })
      }
    }

    // ③ 任务 → 会话
    for (const task of tasks) {
      if (!isRecord(task) || !filled(task.id)) continue
      const active = ACTIVE_STATUSES.has(task.status)
      const teamId = filled(task.teamId) ? task.teamId : (botTeam.get(task.botId) ?? null)
      taskById.set(task.id, { sessionId: filled(task.sessionId) ? task.sessionId : null, active, botId: task.botId ?? null, teamId })
      if (filled(task.sessionId)) {
        taskOwners.set(task.sessionId, { taskId: task.id, botId: task.botId ?? null, teamId, active })
      }
      for (const seg of Array.isArray(task.segments) ? task.segments : []) {
        if (filled(seg?.sessionId)) {
          pastOwners.set(seg.sessionId, { taskId: task.id, botId: task.botId ?? null, teamId, active })
        }
      }
    }
  }

  /**
   * `botId → { teamId, isLead }`。
   * @param {string} botId
   * @returns {{ teamId: string | null, isLead: boolean }}
   */
  function teamBitsOf(botId) {
    const teamId = botTeam.get(botId) ?? null
    return { teamId, isLead: teamId !== null && botId === teamLead.get(teamId) }
  }

  /**
   * **身份**问句：这条会话属于哪个 Bot？
   *
   * 已结算的任务**照样答得出**（I-3b），只是 `settled: true`。
   *
   * @param {unknown} sessionId
   * @returns {{
   *   kind: 'foreground' | 'task',
   *   botId: string | null,
   *   teamId: string | null,
   *   isLead: boolean,
   *   taskId?: string,
   *   settled: boolean,
   * } | undefined}
   */
  function ownerOf(sessionId) {
    if (!filled(sessionId)) return undefined

    const task = taskOwners.get(sessionId)
    if (task !== undefined) {
      return {
        kind: 'task',
        botId: task.botId,
        teamId: task.teamId,
        isLead: task.botId !== null && task.botId === teamLead.get(task.teamId),
        taskId: task.taskId,
        settled: !task.active,
      }
    }

    const botId = chatOwners.get(sessionId)
    if (botId !== undefined) {
      return { kind: 'foreground', botId, ...teamBitsOf(botId), settled: false }
    }

    const past = pastOwners.get(sessionId)
    if (past !== undefined) {
      if (filled(past.taskId)) {
        return {
          kind: 'task',
          botId: past.botId,
          teamId: past.teamId,
          isLead: past.botId !== null && past.botId === teamLead.get(past.teamId),
          taskId: past.taskId,
          settled: !past.active,
        }
      }
      return { kind: 'foreground', botId: past.botId, ...teamBitsOf(past.botId), settled: false }
    }

    return undefined
  }

  /**
   * **投递**问句：往哪个会话发？
   *
   * 已结算 / 不存在的任务 → `undefined`，**绝不回退到 Bot 的前台会话**（I-3）。
   *
   * @param {{ kind: 'foreground', botId: string } | { kind: 'task', taskId: string } | undefined} address
   * @returns {string | undefined}
   */
  function deliveryTargetOf(address) {
    if (!isRecord(address)) return undefined
    if (address.kind === 'foreground') {
      const sessionId = foreground.get(address.botId)
      return filled(sessionId) ? sessionId : undefined
    }
    if (address.kind === 'task') {
      const task = taskById.get(address.taskId)
      // ★ 硬不变量：任务结算后这条会话不再是投递目标，且不回退
      return task !== undefined && task.active && filled(task.sessionId) ? task.sessionId : undefined
    }
    return undefined
  }

  /**
   * 一个 Bot 当前的前台会话（没有就 `undefined`）。
   * @param {string} botId
   * @returns {string | undefined}
   */
  function foregroundSessionOf(botId) {
    const sessionId = foreground.get(botId)
    return filled(sessionId) ? sessionId : undefined
  }

  /** 只读快照（测试与诊断用；**不要**拿它改写）。 */
  function snapshot() {
    return {
      chatOwners: new Map(chatOwners),
      taskOwners: new Map(taskOwners),
      pastOwners: new Map(pastOwners),
      botTeam: new Map(botTeam),
      teamLead: new Map(teamLead),
    }
  }

  return { index, ownerOf, deliveryTargetOf, foregroundSessionOf, snapshot }
}

/**
 * @typedef {object} Registry
 * @property {(input: { teams?: object[], bots?: object[], tasks?: object[] }) => void} index
 * @property {(sessionId: unknown) => object | undefined} ownerOf
 * @property {(address: object | undefined) => string | undefined} deliveryTargetOf
 * @property {(botId: string) => string | undefined} foregroundSessionOf
 * @property {() => object} snapshot
 */