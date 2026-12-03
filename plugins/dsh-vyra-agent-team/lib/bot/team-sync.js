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
import { listBots, newBot, writeBot } from './store.js'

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
    await rt.mutateTeam(teamId, (fresh) => {
      fresh.botIds = Array.isArray(fresh.botIds) ? [...new Set([...fresh.botIds, botId])] : [botId]
      const fields = agentFieldsOf(bot, agentId)
      const current = isRecord(fresh.agents?.[agentId]) ? fresh.agents[agentId] : undefined
      if (current === undefined) {
        const added = __addAgent(fresh, { ...fields, isLead: fresh.leadId === agentId || bot.isDefault === true })
        if (added.ok !== true) throw Object.assign(new Error(`名册拒绝新增 ${agentId}：${added.reason}`), { code: added.reason })
      } else if (current.status !== 'removed') {
        // 只覆盖"用户可编辑"的字段；`sessionId` / `status` / `runtimeSetup` 是运行态，不能碰。
        if (current.name !== fields.name || current.role !== fields.role || current.persona !== fields.persona
          || current.model !== fields.model || current.reasoningEffort !== fields.reasoningEffort) {
          fresh.agents[agentId] = {
            ...current,
            name: fields.name,
            role: fields.role,
            persona: fields.persona,
            model: fields.model,
            reasoningEffort: fields.reasoningEffort,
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
      await rt.writeBot(botId, { ...bot, teamIds: [...new Set([...(Array.isArray(bot.teamIds) ? bot.teamIds : []), teamId])] })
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
export async function removeBotFromTeams(rt, botId) {
  const agentId = agentIdOfBot(botId)
  const touched = []
  const failed = []
  let bots = []
  try {
    bots = (await rt.listBots()).bots
  } catch {
    bots = []
  }
  const bot = bots.find((item) => item.id === botId)
  const teamIds = Array.isArray(bot?.teamIds) ? bot.teamIds : []
  for (const teamId of teamIds) {
    try {
      await rt.mutateTeam(teamId, (fresh) => {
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
  const known = new Set(existing.map((bot) => bot.id))
  const created = []
  const skipped = []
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
      if (known.has(botId)) continue
      const isLead = record.id === team.leadId
      const bot = newBot({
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
      bot.teamIds = Array.isArray(team.botIds) && team.botIds.includes(botId) ? [team.id] : [team.id]
      bot.foregroundSessionId = filled(record.sessionId) ? record.sessionId : null
      // 默认 Bot 全库唯一：已有默认时，后来补出来的 Lead 不抢。
      if (isLead && claimedDefaults.size === 0) {
        bot.isDefault = true
        claimedDefaults.add(botId)
      }
      try {
        await writeBot(rt.root, botId, bot)
        known.add(botId)
        created.push(botId)
      } catch (error) {
        skipped.push({ botId, reason: String(error?.code ?? error?.message ?? error) })
      }
    }
  }
  if (skipped.length > 0) warn(`Bot 反向补齐有 ${skipped.length} 个没写成：${skipped.map((item) => item.botId).join(', ')}`)
  return { created, skipped }
}

/**
 * 给**一支**团队补齐 Bot（新建团队之后立刻调用，不等下一次启动）。
 *
 * @param {object} rt
 * @param {string} teamId
 * @returns {Promise<{ created: string[] }>}
 */
export async function ensureBotsForTeam(rt, teamId) {
  let team
  try {
    team = await rt.readTeam(teamId)
  } catch {
    return { created: [] }
  }
  const existing = new Set(((await listBots(rt.root).catch(() => ({ bots: [] }))).bots).map((bot) => bot.id))
  const created = []
  let hasDefault = false
  try {
    hasDefault = (await listBots(rt.root)).bots.some((bot) => bot.isDefault === true)
  } catch {
    hasDefault = false
  }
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
    } catch {
      // 下一次启动的 sync 会再试。
    }
  }
  return { created }
}
