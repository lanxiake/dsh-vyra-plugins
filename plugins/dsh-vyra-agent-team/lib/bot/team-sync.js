/**
 * Bot 与团队名册的**双向同步**（M5 的收口）。
 *
 * ## 为什么必须有这一层
 *
 * Bot 存在两套真相里：
 *
 * | 存储 | 是什么 | 谁在读 |
 * |---|---|---|
 * | `bots/<botId>.json` | Bot 的身份 / 人设 / 并发上限 | 面板、`listBots`、`@` 名字 |
 * | `teams/<teamId>.json` 的 `agents[]` | 派单 / 群聊 / 调度真正认的名册 | `group.js` / `scheduler.js` / 工具层 |
 *
 * **群聊只认名册**：`onUserMessage` 解析 `@名字` 时读的是 `team.agents`，调度器派活也
 * 只派名册里的成员。所以在面板上新建一个 Bot、只写了 `bots/`、没写 `teams/agents`，
 * 效果就是"Bot 列表里有它，但 `@它` 永远没人接" —— 而且没有任何报错。
 *
 * 这一层把两套数据收敛：
 *
 * 1. **新建 Bot → 名册补一个成员**（同一个 id 形状：`b_xxx` ↔ `a_xxx`）；
 * 2. **改 Bot 的名字 / 角色 / 人设 / 默认 → 名册同步**（`@名字` 跟着变）；
 * 3. **删 Bot → 名册里标 removed**，不再被派活；
 * 4. **启动时反向补齐**：名册里有、`bots/` 里没有的老成员 → 生成 Bot 文件。
 *
 * 失败一律**不抛**：归属与同步是"让面板和群聊对得上"的方便，权威始终是名册。
 * 调用方拿到报告决定要不要提示用户。
 *
 * @module dsh-vyra-agent-team/bot/team-sync
 */
import { __addAgent } from '../state/team.js'
import { statusFromTasks } from '../tasks.js'
import { listBots, newBot, writeBot } from './store.js'
import { normalizeDuty } from '../duty.js'

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const filled = (value) => typeof value === 'string' && value.trim() !== ''

/**
 * 名册成员 id → Bot id。`a_xxx` ↔ `b_xxx`；其它形状原样加 `b_`。
 *
 * 与 `migrate.js` 的 `toBotId` 同一条规则（迁移过的团队里两者一一对应）。
 *
 * @param {string} agentId
 * @returns {string}
 */
export function botIdOfAgent(agentId) {
  if (!filled(agentId)) return ''
  return agentId.startsWith('a_') ? `b_${agentId.slice(2)}` : `b_${agentId}`
}

/**
 * Bot id → 名册成员 id。反向规则。
 * @param {string} botId
 * @returns {string}
 */
export function agentIdOfBot(botId) {
  if (!filled(botId)) return ''
  return botId.startsWith('b_') ? `a_${botId.slice(2)}` : `a_${botId}`
}

/** 新建 Bot 时人设为空的兜底：没有身份的人不许存在（`materialize` 会拒 `empty-persona`）。 */
export function defaultPersonaFor(name, role = '') {
  const who = filled(name) ? name.trim() : '这个 Bot'
  const job = filled(role) ? role.trim() : '团队里的一员'
  return `你是 ${who}，${job}。直接回答用户交给你的任务；做完后把结论说清楚。`
}

/**
 * 一个 Bot 记录 → 名册成员字段（只写名册认的那些）。
 * @param {object} bot
 * @param {string} agentId
 * @returns {object}
 */
function agentFieldsOf(bot, agentId) {
  return {
    id: agentId,
    name: String(bot.name),
    role: typeof bot.role === 'string' ? bot.role : '',
    persona: filled(bot.persona) ? bot.persona : defaultPersonaFor(bot.name, bot.role),
    capabilities: Array.isArray(bot.capabilities) ? [...bot.capabilities] : [],
    denyTools: Array.isArray(bot.denyTools) ? [...bot.denyTools] : [],
    skills: Array.isArray(bot.skills) ? [...bot.skills] : [],
    model: isRecord(bot.model) ? bot.model : null,
    reasoningEffort: typeof bot.reasoningEffort === 'string' ? bot.reasoningEffort : null,
    /**
     * 常驻岗位（2026-12-11）。`null` 也要显式写进名册 —— 成员把 duty 删掉时
     * 靠这个 `null` 把旧值覆盖掉，否则"取消岗位"永远生效不了。
     */
    duty: normalizeDuty(bot.duty),
  }
}

/**
 * 把一个 Bot 挂进一支团队：团队 `botIds` 加它，名册 `agents` 补/改它，Bot `teamIds` 加团队。
 *
 * **幂等**：重复调用只收敛，不重复添加。名册里已经有同名但不同 id 的成员时**不覆盖**
 * （改 id 会丢会话），返回 `{ ok:false, reason:'name-taken' }` 让调用方决定是否拒绝。
 *
 * @param {object} rt
 * @param {string} teamId
 * @param {object} bot
 * @returns {Promise<{ ok: boolean, reason?: string, botId: string, teamId: string }>}
 */
export async function bridgeBotToTeam(rt, teamId, bot) {
  const botId = filled(bot?.id) ? bot.id : ''
  if (!filled(teamId) || botId === '') return { ok: false, reason: 'bad-input', botId, teamId }
  const agentId = agentIdOfBot(botId)

  let team
  try {
    team = await rt.readTeam(teamId)
  } catch {
    return { ok: false, reason: 'team-not-found', botId, teamId }
  }
  if (!isRecord(team)) return { ok: false, reason: 'invalid-team', botId, teamId }

  const existing = isRecord(team.agents?.[agentId]) ? team.agents[agentId] : undefined
  const clash = !team.agents?.[agentId] && Object.values(isRecord(team.agents) ? team.agents : {})
    .find((member) => isRecord(member) && member.status !== 'removed' && member.name === bot.name)
  if (existing === undefined && clash !== undefined) {
    return { ok: false, reason: 'name-taken', botId, teamId }
  }

  let modified = false
  try {
    // 生产装配有 `mutateTeam`（团队锁内读-改-写）。老测试装配只给 `readTeam` + `writeTeam`：
    // 退化成同一把读-改-写，行为一致（少了进程内锁，那份锁本来也只有生产装配才有）。
    const mutate = typeof rt.mutateTeam === 'function'
      ? (fn) => rt.mutateTeam(teamId, fn)
      : async (fn) => {
        const fresh = await rt.readTeam(teamId)
        await fn(fresh)
        await rt.writeTeam(teamId, fresh)
      }
    await mutate((fresh) => {
      fresh.botIds = Array.isArray(fresh.botIds) ? [...new Set([...fresh.botIds, botId])] : [botId]
      const fields = agentFieldsOf(bot, agentId)
      const current = isRecord(fresh.agents?.[agentId]) ? fresh.agents[agentId] : undefined
      if (current === undefined) {
        const added = __addAgent(fresh, { ...fields, isLead: fresh.leadId === agentId || bot.isDefault === true })
        if (added.ok !== true) throw Object.assign(new Error(`名册拒绝新增 ${agentId}：${added.reason}`), { code: added.reason })
      } else if (current.status !== 'removed') {
        /**
         * 只覆盖"用户可编辑"的字段；`sessionId` / `status` / `runtimeSetup` 是运行态，不能碰。
         *
         * ★ 能力 / 技能 / 屏蔽工具也要比（用户 2026-12-05）。
         *
         * 以前这里只比 name/role/persona/model —— 用户在面板上勾了「文件读写」，Bot 文件
         * 改了、名册没改，而 `materialize` 读的是**名册**，于是"勾了也不生效"，而且
         * `needsRematerialize` 拿名册的旧 `capabilityIds` 比，永远判"没变"，连重建都不触发。
         *
         * 比较用集合（排序后拼串）：声明顺序不是定义的一部分，拖一下勾选顺序不该算改动。
         */
        const sameList = (left, right) => {
          const a = [...new Set(Array.isArray(left) ? left : [])].sort()
          const b = [...new Set(Array.isArray(right) ? right : [])].sort()
          return a.length === b.length && a.every((item, index) => item === b[index])
        }
        if (current.name !== fields.name || current.role !== fields.role || current.persona !== fields.persona
          || current.model !== fields.model || current.reasoningEffort !== fields.reasoningEffort
          || !sameList(current.capabilities, fields.capabilities)
          || !sameList(current.skills, fields.skills)
          || !sameList(current.denyTools, fields.denyTools)) {
          fresh.agents[agentId] = {
            ...current,
            name: fields.name,
            role: fields.role,
            persona: fields.persona,
            model: fields.model,
            reasoningEffort: fields.reasoningEffort,
            capabilities: [...fields.capabilities],
            skills: [...fields.skills],
            denyTools: [...fields.denyTools],
          }
        }
      } else {
        // 之前删过：恢复它（用户重新建了同名 Bot）。
        fresh.agents[agentId] = { ...current, ...fields, status: 'idle', spawnError: null }
      }
      modified = true
    })
  } catch (error) {
    return { ok: false, reason: String(error?.code ?? 'write-failed'), botId, teamId }
  }

  // Bot 侧补 `teamIds`（双向可查）。失败不拦：团队侧已经写进去了。
  if (!Array.isArray(bot.teamIds) || !bot.teamIds.includes(teamId)) {
    try {
      /**
       * ★ 用**调用方给的那一份**（`bot`）作底，不要用刚读出来的旧记录。
       *
       * `bridgeBotToTeam(rt, teamId, bot)` 的第三个参数常常是调用方刚改过、还没落盘的一份
       * （`e2e-multi-task` / 真机都是"`writeBot` 设完模型与并发上限 → 立刻 bridge"）。
       * 如果这里用 `readBot` 读到的那份当底，`...bot` 展开的就是旧值，会把刚设好的
       * `maxConcurrentTasks` 一起盖回去 —— 表现是"上限设了 4，调度器永远按 1 判"，
       * 第二条活开始全部停在 `pending`。
       */
      const latest = await rt.readBot(botId).catch(() => null)
      const base = latest !== null && typeof latest === 'object' ? latest : bot
      const merged = { ...base, ...bot, teamIds: [...new Set([...(Array.isArray(bot.teamIds) ? bot.teamIds : []), teamId])] }
      await rt.writeBot(botId, merged)
    } catch {
      // 归属是方便，不是权威。
    }
  }
  return { ok: modified, botId, teamId }
}

/**
 * 把一个 Bot 从所有团队名册里摘掉（标 `removed`，保留历史任务与会话引用）。
 *
 * 不物理删除成员：任务 / 事件里还引用着它的 id。`removed` 之后群聊不再派活给它。
 *
 * @param {object} rt
 * @param {string} botId
 * @returns {Promise<{ teams: string[], failed: string[] }>}
 */
export async function removeBotFromTeams(rt, botId, knownTeamIds = null) {
  const agentId = agentIdOfBot(botId)
  const touched = []
  const failed = []
  /** 删 Bot 时文件已经不在了：调用方把之前读到的 `teamIds` 传进来。 */
  let teamIds = Array.isArray(knownTeamIds) ? knownTeamIds.filter(filled) : []
  if (teamIds.length === 0) {
    let bots = []
    try {
      bots = (await rt.listBots()).bots
    } catch {
      bots = []
    }
    const bot = bots.find((item) => item.id === botId)
    teamIds = Array.isArray(bot?.teamIds) ? bot.teamIds : []
  }
  for (const teamId of teamIds) {
    try {
      const mutate = typeof rt.mutateTeam === 'function'
        ? (fn) => rt.mutateTeam(teamId, fn)
        : async (fn) => {
          const fresh = await rt.readTeam(teamId)
          await fn(fresh)
          await rt.writeTeam(teamId, fresh)
        }
      await mutate((fresh) => {
        if (isRecord(fresh.agents?.[agentId])) {
          fresh.agents[agentId] = { ...fresh.agents[agentId], status: 'removed', stopping: true }
        }
        if (Array.isArray(fresh.botIds)) fresh.botIds = fresh.botIds.filter((id) => id !== botId)
      })
      touched.push(teamId)
    } catch {
      failed.push(teamId)
    }
  }
  return { teams: touched, failed }
}

/**
 * **反向补齐**：扫全部团队，把名册里没有对应 Bot 的成员补成 `bots/<id>.json`。
 *
 * 这是"面板看不到 Bot、但群聊里 @ 得到人"的修复路径。启动时跑一次，新建团队后跑一次。
 * 已经存在的 Bot 不动（用户的编辑优先）。
 *
 * @param {object} rt
 * @param {{ warn?: (message: string) => void }} [options]
 * @returns {Promise<{ created: string[], skipped: { botId: string, reason: string }[] }>}
 */
export async function syncTeamBotLinks(rt, options = {}) {
  const warn = typeof options.warn === 'function' ? options.warn : () => {}
  let teams = []
  try {
    teams = typeof rt.teams === 'function' ? await rt.teams() : []
  } catch {
    teams = []
  }
  let existing = []
  try {
    existing = (await listBots(rt.root)).bots
  } catch {
    existing = []
  }
  const known = new Map(existing.map((bot) => [bot.id, bot]))
  const created = []
  const skipped = []
  const bridged = []
  const claimedDefaults = new Set(existing.filter((bot) => bot.isDefault === true).map((bot) => bot.id))
  for (const summary of teams) {
    let team
    try {
      team = await rt.readTeam(summary.id)
    } catch {
      continue
    }
    for (const record of Object.values(isRecord(team?.agents) ? team.agents : {})) {
      if (!isRecord(record) || record.status === 'removed' || !filled(record.id)) continue
      const botId = botIdOfAgent(record.id)
      let bot = known.get(botId)
      if (bot === undefined) {
        const isLead = record.id === team.leadId
        bot = newBot({
          id: botId,
          name: filled(record.name) ? record.name : botId,
          role: filled(record.role) ? record.role : '',
          persona: filled(record.persona) ? record.persona : defaultPersonaFor(record.name, record.role),
          createdAt: typeof record.createdAt === 'number' ? record.createdAt : Date.now(),
        })
        bot.capabilities = Array.isArray(record.capabilities) ? [...record.capabilities] : []
        bot.denyTools = Array.isArray(record.denyTools) ? [...record.denyTools] : []
        bot.skills = Array.isArray(record.skills) ? [...record.skills] : []
        bot.model = record.model ?? null
        bot.reasoningEffort = record.reasoningEffort ?? null
        bot.teamIds = [team.id]
        bot.foregroundSessionId = filled(record.sessionId) ? record.sessionId : null
        // 默认 Bot 全库唯一：已有默认时，后来补出来的 Lead 不抢。
        if (isLead && claimedDefaults.size === 0) {
          bot.isDefault = true
          claimedDefaults.add(botId)
        }
        try {
          await writeBot(rt.root, botId, bot)
          known.set(botId, bot)
          created.push(botId)
        } catch (error) {
          skipped.push({ botId, reason: String(error?.code ?? error?.message ?? error) })
          continue
        }
      }
      // ★ 名册里人设是空的（老团队常见）→ 用 Bot 侧的默认人设补进名册。
      //   不补的话 `materialize` 会以 `empty-persona` 拒绝它，用户看到"Bot 从不回话"。
      if (!filled(record.persona)) {
        const result = await bridgeBotToTeam(rt, team.id, bot)
        if (result.ok === true) bridged.push(botId)
      }
    }
  }
  if (skipped.length > 0) warn(`Bot 反向补齐有 ${skipped.length} 个没写成：${skipped.map((item) => item.botId).join(', ')}`)
  if (bridged.length > 0) warn(`给名册里 ${bridged.length} 个空人设成员补了默认人设：${bridged.join(', ')}`)
  return { created, skipped, bridged }
}

/**
 * 给**一支**团队补齐 Bot（新建团队之后立刻调用，不等下一次启动）。
 *
 * @param {object} rt
 * @param {string} teamId
 * @returns {Promise<{ created: string[] }>}
 */
export async function ensureBotsForTeam(rt, teamId) {
  if (typeof rt?.readTeam !== 'function' || !filled(rt?.root)) return { created: [] }
  let team
  try {
    team = await rt.readTeam(teamId)
  } catch {
    return { created: [] }
  }
  let listed = { bots: [] }
  try {
    listed = await listBots(rt.root)
  } catch {
    listed = { bots: [] }
  }
  const existing = new Set((Array.isArray(listed.bots) ? listed.bots : []).map((bot) => bot.id))
  const created = []
  let hasDefault = (Array.isArray(listed.bots) ? listed.bots : []).some((bot) => bot.isDefault === true)
  for (const record of Object.values(isRecord(team?.agents) ? team.agents : {})) {
    if (!isRecord(record) || record.status === 'removed' || !filled(record.id)) continue
    const botId = botIdOfAgent(record.id)
    if (existing.has(botId)) continue
    const bot = newBot({
      id: botId,
      name: filled(record.name) ? record.name : botId,
      role: filled(record.role) ? record.role : '',
      persona: filled(record.persona) ? record.persona : defaultPersonaFor(record.name, record.role),
    })
    bot.teamIds = [team.id]
    bot.foregroundSessionId = filled(record.sessionId) ? record.sessionId : null
    if (record.id === team.leadId && !hasDefault) {
      bot.isDefault = true
      hasDefault = true
    }
    try {
      await rt.writeBot(botId, bot)
      existing.add(botId)
      created.push(botId)
      if (!filled(record.persona)) await bridgeBotToTeam(rt, teamId, bot)
    } catch {
      // 下一次启动的 sync 会再试。
    }
  }
  return { created }
}

/**
 * 清掉名册里的**假会话 id**（不是本插件起的名字，或宿主已经确认不存在的）。
 *
 * ## 为什么需要它
 *
 * 真机上出现过一条 Lead 记录：`sessionId: "session-1"`。它是早期迁移把宿主的临时会话号
 * 原样搬过来的产物，**在新进程里不存在**。后果是连锁的：
 *
 * 1. `claimTicket` 的 `mayWake` 看到"有会话"就放行；
 * 2. `materialize` 真的去建，宿主回 `session "session-1" already exists`（或直接用这个 id）；
 * 3. 派单回滚，任务回到 `pending` —— 用户看到的是**一直排队、没有任何回复**。
 *
 * 更糟的是，如果那条 `in_progress` 的任务也带着同一个假会话，它会**永久占住并发名额**。
 *
 * ## 判据
 *
 * 只动"明确是坏的"：**不是 `agent-team-` 前缀**的会话 id，一律视为不可信并清空。
 * 真正的会话 id 都由本插件命名（`agent-team-…`，见 `spawn.js` / `materialize.js`），
 * 别人的会话不会被误清。
 *
 * 清空之后下一次派单会建一条新的 —— 这正是我们想要的"自愈"。
 *
 * @param {object} rt
 * @param {{ warn?: (message: string) => void }} [options]
 * @returns {Promise<{ cleared: { teamId: string, agentId: string, sessionId: string }[] }>}
 */
/**
 * 这个会话 id 是不是**宿主早期的临时会话号**（`session-1` 这类）。
 *
 * ## 判据必须窄，只有一条
 *
 * `session-<数字>` —— 宿主在调用方不指定 id 时用的内建计数器格式
 * （真机数据里就是 `session-1`，它在新进程里不存在，却让 `materialize` 撞
 * `session "session-1" already exists`，任务永远排队）。
 *
 * ## 为什么**不**用"不是 `agent-team-` 前缀就清"
 *
 * 第一版就是那么写的，跑测试时把夹具里的 `s_alice_0001` 一起清了 —— D2 用例因此偶发失败
 * （它依赖那条会话存在）。真实环境里更糟：别的插件 / 宿主自己起的会话 id 只要当时没在
 * 注册表里，就会被误判成"假的"。
 *
 * **名字不像我们的，不等于它是坏的。** 只有能确定是宿主临时号的那一种才动。
 *
 * @param {string} sessionId
 * @returns {boolean}
 */
/**
 * 重启时把"卡在 `working`、名下却一件开放的活都没有"的成员状态写回 `idle`。
 *
 * ## 为什么需要（用户 2026-12-04）
 *
 * 旧版本没有任何收尾路径把 `agents[x].status` 写回 `idle`：模型只要漏了一次
 * `team_update`，那个成员就永远显示"正在干活"。收尾路径已经补上（`tools/member.js`、
 * `group.js`、`turn-failure.js`），但**进程重启之前留下的数据**不会自己好 —— Lead 还会
 * 回答"架构师正在干活"。
 *
 * 判据与派单闸门同源：`statusFromTasks`（名下还有 `claimed` / `in_progress` 才算在忙）。
 * 只动 `working → idle` 这一个方向，`removed` 跳过。
 *
 * @param {object} rt
 * @param {(message: string) => void} warn
 * @param {Array<{ id: string }>} teams
 * @returns {Promise<{ reset: { teamId: string, agentId: string }[] }>}
 */
async function resetStuckWorking(rt, warn, teams) {
  const reset = []
  for (const summary of teams) {
    let team
    try {
      team = await rt.readTeam(summary.id)
    } catch {
      continue
    }
    const stuck = Object.values(isRecord(team?.agents) ? team.agents : {})
      .filter((record) => isRecord(record) && record.status === 'working')
      .map((record) => record.id)
      .filter((id) => statusFromTasks(team, id) === 'idle')
    if (stuck.length === 0) continue
    try {
      // 老测试装配只给 `readTeam` + `writeTeam`（与 `bridgeBotToTeam` 同一个降级，见本文件
      // 上面那段注释）：生产走 `mutateTeam`（团队锁内读-改-写），替身走整份读改写。
      const mutate = typeof rt.mutateTeam === 'function'
        ? (fn) => rt.mutateTeam(summary.id, fn)
        : async (fn) => {
          const fresh = await rt.readTeam(summary.id)
          await fn(fresh)
          await rt.writeTeam(summary.id, fresh)
        }
      await mutate((fresh) => {
        for (const agentId of stuck) {
          const record = isRecord(fresh.agents?.[agentId]) ? fresh.agents[agentId] : undefined
          if (record === undefined || record.status !== 'working') continue
          if (statusFromTasks(fresh, agentId) !== 'idle') continue
          fresh.agents[agentId] = { ...record, status: 'idle' }
        }
      })
      for (const agentId of stuck) reset.push({ teamId: summary.id, agentId })
    } catch (error) {
      warn(`重置 ${summary.id} 里卡在 working 的成员失败：${String(error?.message ?? error)}`)
    }
  }
  return { reset }
}

function isStaleSessionId(sessionId) {
  return typeof sessionId === 'string' && /^session-\d+$/u.test(sessionId)
}

export async function clearStaleSessions(rt, options = {}) {
  const warn = typeof options.warn === 'function' ? options.warn : () => {}
  const cleared = []
  let teams = []
  try {
    teams = typeof rt.teams === 'function' ? await rt.teams() : []
  } catch {
    return { cleared }
  }
  await resetStuckWorking(rt, warn, teams)
  for (const summary of teams) {
    let team
    try {
      team = await rt.readTeam(summary.id)
    } catch {
      continue
    }
    const targets = []
    for (const record of Object.values(isRecord(team?.agents) ? team.agents : {})) {
      if (!isRecord(record) || record.status === 'removed') continue
      const sessionId = typeof record.sessionId === 'string' ? record.sessionId : ''
      if (sessionId === '') continue
      if (!isStaleSessionId(sessionId)) continue
      targets.push({ agentId: record.id, sessionId })
    }
    // 这些假会话上还挂着的在途任务：它们是**永远不会再有结果**的，必须一起复位
    // （否则名额被永久占死，正是"一直排队"的另一半原因）。
    const staleIds = new Set(targets.map((target) => target.sessionId))
    const orphanTasks = []
    for (const task of Object.values(isRecord(team?.tasks) ? team.tasks : {})) {
      if (!isRecord(task)) continue
      if (task.status !== 'claimed' && task.status !== 'in_progress') continue
      const taskSession = typeof task.sessionId === 'string' ? task.sessionId : ''
      if (taskSession === '' || !staleIds.has(taskSession)) continue
      orphanTasks.push(task.id)
    }

    if (targets.length === 0 && orphanTasks.length === 0) continue
    try {
      await rt.mutateTeam(summary.id, (fresh) => {
        for (const { agentId, sessionId } of targets) {
          const record = isRecord(fresh.agents?.[agentId]) ? fresh.agents[agentId] : undefined
          if (record === undefined || record.sessionId !== sessionId) continue
          fresh.agents[agentId] = {
            ...record,
            sessionId: null,
            runtimeSetup: null,
            status: 'idle',
            spawnError: null,
            stopping: false,
          }
        }
        for (const taskId of orphanTasks) {          const task = isRecord(fresh.tasks?.[taskId]) ? fresh.tasks[taskId] : undefined
          if (task === undefined) continue
          task.status = 'failed'
          task.failure = {
            code: 'session-gone',
            message: '这条任务用的会话已经不存在（迁移遗留）：已标记失败以释放名额。',
            at: Date.now(),
          }
          task.attemptId = null
          task.updatedAt = Date.now()
        }
      })
      for (const target of targets) cleared.push({ teamId: summary.id, ...target })
      if (orphanTasks.length > 0) {
        warn(`团队 ${summary.id} 有 ${orphanTasks.length} 条任务挂在已消失的会话上，已标记失败：${orphanTasks.join(', ')}`)
      }
    } catch (error) {
      warn(`清理 ${summary.id} 的假会话失败：${String(error?.message ?? error)}`)
    }
  }
  if (cleared.length > 0) {
    warn(`清掉了 ${cleared.length} 个不可信的会话 id（下一次派单会新建会话）：${cleared.map((item) => `${item.teamId}/${item.agentId}`).join(', ')}`)
  }
  return { cleared }
}
