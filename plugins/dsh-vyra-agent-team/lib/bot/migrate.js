/**
 * 老数据迁移（M0 / 设计 2026-12-02-bot-first-class §6）。
 *
 * ## 一次迁移把三件事一起做完
 *
 * | 从 | 到 |
 * |---|---|
 * | `teams/*.json` 的 `agents[*]` | `bots/<botId>.json` |
 * | `teams/*.json` 的 `tasks[*]` | `tasks/<taskId>.json` + `tasks/by-bot/<botId>/` |
 * | 无 | `teams/*.json` 的 `botIds`（与 `bots[*].teamIds` 双向可查） |
 *
 * 三份存储是**一个原子变更**：只做一半（比如只写 `bots/` 不写 `tasks/`），
 * `registry.index({bots, tasks, teams})` 就会缺东西，身份恒为 `''`。
 *
 * ## 四条纪律
 *
 * 1. **在途任务一律重置**为 `pending`（评审 H-5）：老任务没有自己的会话，
 *    留在途只会变成"占着名额、永远不结算"的死任务。
 * 2. **备份先于写入**：整目录复制成 `agent-team.backup-<ts>/`。回滚 = 删掉 `bots/` 与 `tasks/`。
 * 3. **幂等**：`bots/` 已有文件就跳过，不覆盖用户后来改过的 Bot。
 * 4. **失败不阻断**：调用方负责 `try/catch` 并 `warn`，插件照常启动。
 *
 * ## 为什么 `a_xxx` → `b_xxx`
 *
 * 不是必须的（id 只要唯一），但**可读**：排查问题时一眼能对上"这是原来那个 Alice"。
 *
 * @module dsh-vyra-agent-team/bot/migrate
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { listBots, newBot, writeBot } from './store.js'
import { newTask, writeTask } from './tasks.js'
import { listTeams, readTeam } from '../state/team.js'

/** `claimed` / `in_progress` 的老任务会被重置。 */
const RESET_TO_PENDING = new Set(['claimed', 'in_progress'])

/** Bot 缺省并发上限（与 `store.js` 的 `DEFAULT_MAX_CONCURRENT` 同值；这里独立写一份避免循环依赖）。 */
const DEFAULT_CONCURRENT = 4

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const filled = (value) => typeof value === 'string' && value.trim() !== ''

/**
 * `a_00000002` → `b_00000002`；形状不对时原样加 `b_` 前缀。
 * @param {string} agentId
 * @returns {string}
 */
/**
 * 这个会话 id 像不像**本插件**建的（`agent-team-…`）。
 *
 * 迁移时用来挡掉宿主早期的临时会话号（`session-1` 这类）—— 见 `planMigration` 里的注释。
 *
 * @param {unknown} sessionId
 * @returns {boolean}
 */
function isOwnSessionId(sessionId) {
  return typeof sessionId === 'string' && sessionId.startsWith('agent-team-')
}

function toBotId(agentId) {
  if (typeof agentId !== 'string' || agentId === '') return ''
  return agentId.startsWith('a_') ? `b_${agentId.slice(2)}` : `b_${agentId}`
}

/**
 * 纯函数：老团队 → `{ bots, tasks, teams, report }`。**不碰磁盘。**
 *
 * @param {object} team - 老模型的团队对象（`agents` + `tasks`）。
 * @returns {{ bots: object[], tasks: object[], teams: object[], report: object }}
 */
export function planMigration(team) {
  const teamId = filled(team?.id) ? team.id : ''
  const bots = []
  const tasks = []
  /** agentId → botId（任务要用它换算 assignee） */
  const map = new Map()

  for (const [agentId, record] of Object.entries(isRecord(team?.agents) ? team.agents : {})) {
    if (!isRecord(record)) continue
    if (record.status === 'removed') continue
    const botId = toBotId(agentId)
    map.set(agentId, botId)
    const bot = newBot({
      id: botId,
      name: filled(record.name) ? record.name : agentId,
      role: filled(record.role) ? record.role : '',
      persona: filled(record.persona) ? record.persona : '',
      createdAt: typeof record.createdAt === 'number' ? record.createdAt : team?.createdAt,
    })
    bot.isDefault = record.isLead === true
    bot.capabilities = Array.isArray(record.capabilities) ? [...record.capabilities] : []
    bot.denyTools = Array.isArray(record.denyTools) ? [...record.denyTools] : []
    bot.skills = Array.isArray(record.skills) ? [...record.skills] : []
    bot.model = record.model ?? null
    bot.reasoningEffort = record.reasoningEffort ?? null
    bot.maxConcurrentTasks = DEFAULT_CONCURRENT
    bot.teamIds = teamId === '' ? [] : [teamId]
    /**
     * ★ 老成员的会话变"前台会话"。注意：它同时可能是在途任务正在用的会话，
     *   所以在途任务一律重置（见下），不会出现"一条会话挂两个身份"。
     *
     * ⚠️ **只认我们起的名字**。老数据里出现过 `session-1` 这种值（真机实测：迁移把宿主
     * 早期的临时会话号原样搬了过来），它在新进程里**根本不存在**；照搬到前台会话上会得到
     * "名字册说它有会话、其实那条会话不在"，于是 `mayWake` 说能派、物化却撞
     * `session "session-1" already exists`，任务永远停在排队。
     * 认不出来的 id 一律置空 —— 下一次派单会**建一条新的**，比带着假 id 一路错下去好。
     */
    bot.foregroundSessionId = filled(record.sessionId) && isOwnSessionId(record.sessionId)
      ? record.sessionId
      : null
    bots.push(bot)
  }

  let resetInFlight = 0
  for (const [taskId, record] of Object.entries(isRecord(team?.tasks) ? team.tasks : {})) {
    if (!isRecord(record)) continue
    const assignee = filled(record.assignee) ? record.assignee : null
    const botId = assignee === null ? null : (map.get(assignee) ?? toBotId(assignee))
    const task = newTask({
      id: taskId,
      teamId,
      botId,
      subject: filled(record.subject) ? record.subject : taskId,
      description: filled(record.description) ? record.description : '',
      dependencies: Array.isArray(record.dependencies) ? [...record.dependencies] : [],
      createdAt: typeof record.createdAt === 'number' ? record.createdAt : team?.createdAt,
    })
    const wasInFlight = RESET_TO_PENDING.has(record.status)
    if (wasInFlight) resetInFlight += 1
    task.status = wasInFlight ? 'pending' : (filled(record.status) ? record.status : 'pending')
    task.attempt = wasInFlight ? 0 : (Number.isInteger(record.attempt) ? record.attempt : 0)
    task.attemptId = wasInFlight ? null : (filled(record.attemptId) ? record.attemptId : null)
    task.dispatchedBy = filled(record.dispatchedBy) ? (map.get(record.dispatchedBy) ?? toBotId(record.dispatchedBy)) : null
    task.parentTaskId = filled(record.parentTaskId) ? record.parentTaskId : null
    task.result = record.result ?? null
    task.failure = record.failure ?? null
    // 老任务没有自己的会话 → 保持 null，第一次派单时新建
    task.sessionId = null
    tasks.push(task)
  }

  const teams = teamId === '' ? [] : [{
    id: teamId,
    leadBotId: map.get(team?.leadId) ?? null,
    botIds: [...map.values()],
  }]

  return {
    bots,
    tasks,
    teams,
    report: { botCount: bots.length, taskCount: tasks.length, resetInFlight, teamId },
  }
}

/**
 * 把老团队数据迁到新模型。
 *
 * @param {string} root - 数据根目录（`$DSH_HOME/agent-team`）。
 * @param {{ now?: number }} [options]
 * @returns {Promise<{
 *   migrated: boolean,
 *   reason?: string,
 *   backupPath?: string,
 *   report?: object,
 * }>}
 */
export async function runMigration(root, options = {}) {
  const now = typeof options.now === 'number' ? options.now : Date.now()

  // ① 已经迁过就跳过（幂等）
  const existing = await listBots(root)
  if (existing.bots.length > 0) {
    // 把上次的备份路径也交出去：调用方（面板 / 启动日志）要能告诉用户"备份在哪"。
    return { migrated: false, reason: 'already-migrated', backupPath: await findBackup(root) }
  }

  // ② 读全部老团队
  //
  // ★ `listTeams` 只回**摘要**（id / name / phase / readOnly），**不含** agents 与 tasks
  //   （`team.js` 的注释明写它是给面板列表用的）。迁移要的是全文，所以这里按 id 逐个 `readTeam`。
  let listed
  try {
    listed = await listTeams(root)
  } catch {
    return { migrated: false, reason: 'no-teams' }
  }
  const summaries = Array.isArray(listed?.teams) ? listed.teams : []
  if (summaries.length === 0) return { migrated: false, reason: 'nothing-to-migrate' }

  const teams = []
  for (const summary of summaries) {
    if (!filled(summary?.id)) continue
    try {
      teams.push(await readTeam(root, summary.id))
    } catch {
      // 单个团队读不出来不阻断其余团队的迁移
    }
  }
  if (teams.length === 0) return { migrated: false, reason: 'nothing-to-migrate' }

  const plans = teams.map((team) => planMigration(team))
  const totalBots = plans.reduce((n, p) => n + p.bots.length, 0)
  if (totalBots === 0) return { migrated: false, reason: 'nothing-to-migrate' }

  // ③ 备份先于任何写入
  const backupPath = await backupRoot(root, now)

  // ④ 写 Bot 与任务（三份存储一起做完）
  for (const plan of plans) {
    for (const bot of plan.bots) await writeBot(root, bot.id, bot)
    for (const task of plan.tasks) await writeTask(root, task.id, task)
    // 团队侧补 `botIds`（老文件只读保留，这里只加一个字段，不删任何东西）
    if (plan.teams.length > 0) {
      await stampTeamBotIds(root, plan.teams[0].id, plan.teams[0].botIds)
    }
  }

  const report = plans.reduce((acc, plan) => ({
    botCount: acc.botCount + plan.report.botCount,
    taskCount: acc.taskCount + plan.report.taskCount,
    resetInFlight: acc.resetInFlight + plan.report.resetInFlight,
  }), { botCount: 0, taskCount: 0, resetInFlight: 0 })

  return { migrated: true, backupPath, report }
}

/**
 * 找最近一次备份目录（`<root 同级>/<name>.backup-<ts>`）。找不到回 `undefined`。
 *
 * @param {string} root
 * @returns {Promise<string | undefined>}
 */
async function findBackup(root) {
  const name = root.split(/[/\\]/u).pop()
  let entries
  try {
    entries = await readdir(join(root, '..'))
  } catch {
    return undefined
  }
  const matches = entries
    .filter((entry) => entry.startsWith(`${name}.backup-`))
    .sort()                                   // 时间戳是 13 位定宽数字，字典序即时间序
  const last = matches.at(-1)
  return last === undefined ? undefined : join(root, '..', last)
}

/**
 * 把整个数据目录复制一份到 `<root>.backup-<ts>`。
 *
 * 复制的是**同级目录**（`agent-team.backup-…`），不是 `agent-team/` 的子目录 ——
 * 否则备份会被下次扫描当成数据读进来。
 *
 * @param {string} root
 * @param {number} now
 * @returns {Promise<string>} 备份目录路径
 */
async function backupRoot(root, now) {
  const parent = join(root, '..')
  const name = `${root.split(/[/\\]/u).pop()}.backup-${now}`
  const target = join(parent, name)
  await copyDir(root, target)
  return target
}

/**
 * 递归复制目录（只复制普通文件；跳过备份目录自身）。
 * @param {string} from
 * @param {string} to
 */
async function copyDir(from, to) {
  await mkdir(to, { recursive: true })
  let entries
  try {
    entries = await readdir(from, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    const src = join(from, entry.name)
    const dst = join(to, entry.name)
    if (entry.isDirectory()) {
      await copyDir(src, dst)
    } else if (entry.isFile()) {
      const bytes = await readFile(src)
      await writeFile(dst, bytes)
    }
  }
}

/**
 * 让 `bots[*].teamIds` 与 `teams/*.json` 的 `botIds` **两边一致**（M0-0.3 的"归属双向可查"）。
 *
 * 两条记录各写各的，中间没有事务，所以这里刻意做成**可重入的收敛操作**：把两边读出来、
 * 求并集、再各写一遍。任何时候跑一次都能把偏掉的一侧拉回来，重复跑不会产生重复 id。
 *
 * 为什么要它：`registry.js` 定位 Bot 的前台会话时两条线索都用（先看团队文件的 `botIds`，
 * 团队缺这个字段时才退回 `bot.teamIds`）。只写一边 → 迁移出来的老数据能定位，新建的 Bot
 * 却定位不到，而这个差异只会在真机上暴露（单元测试各自造数据，两边都齐）。
 *
 * 写失败**不抛**：归属是方便，不是权威；权威始终是"团队的 `agents[]` 里有没有这个人"。
 *
 * @param {string} root - 数据根目录
 * @param {{ teamId: string, botId: string }} input
 * @returns {Promise<{ bot: boolean, team: boolean }>} 两边各自是否真的写成功了
 */
export async function linkBotToTeam(root, { teamId, botId }) {
  if (!filled(teamId) || !filled(botId)) return { bot: false, team: false }
  const botPath = join(root, 'bots', `${botId}.json`)
  const teamPath = join(root, 'teams', `${teamId}.json`)

  // 先读两边，缺文件就记 null —— 缺的那一边不写（绝不凭空建文件）。
  const readJson = async (path) => {
    try {
      return JSON.parse(await readFile(path, 'utf8'))
    } catch {
      return null
    }
  }
  const rawBot = await readJson(botPath)
  const rawTeam = await readJson(teamPath)

  // 团队侧：`botIds` 加进这个 Bot（幂等），不改别的。
  let teamOk = true
  if (rawTeam !== null) {
    const current = Array.isArray(rawTeam.botIds) ? rawTeam.botIds.filter(filled) : []
    if (!current.includes(botId)) {
      try {
        rawTeam.botIds = [...current, botId]
        await writeFile(teamPath, `${JSON.stringify(rawTeam, null, 2)}\n`, 'utf8')
      } catch {
        teamOk = false
      }
    }
  }

  // Bot 侧：`teamIds` 加进这支团队（幂等）。同样的 `filled` 过滤，避免写进空串。
  let botOk = true
  if (rawBot !== null) {
    const current = Array.isArray(rawBot.teamIds) ? rawBot.teamIds.filter(filled) : []
    if (!current.includes(teamId)) {
      try {
        rawBot.teamIds = [...current, teamId]
        await writeFile(botPath, `${JSON.stringify(rawBot, null, 2)}\n`, 'utf8')
      } catch {
        botOk = false
      }
    }
  }

  return { bot: botOk, team: teamOk }
}

/**
 * 给老团队文件补 `botIds`（只加字段，不删任何东西）。
 *
 * 写失败**不抛**：团队侧的这个字段只是"双向可查"的方便，权威在 `bots[*].teamIds`。
 *
 * @param {string} root
 * @param {string} teamId
 * @param {string[]} botIds
 */
async function stampTeamBotIds(root, teamId, botIds) {
  const path = join(root, 'teams', `${teamId}.json`)
  try {
    const raw = JSON.parse(await readFile(path, 'utf8'))
    if (Array.isArray(raw.botIds) && raw.botIds.length === botIds.length) return
    raw.botIds = botIds
    await writeFile(path, `${JSON.stringify(raw, null, 2)}\n`, 'utf8')
  } catch {
    // 补字段失败不影响迁移本身
  }
}

/**
 * 启动时的迁移入口：**永不抛**，把结果整理成一句可以 `warn` 的文本。
 *
 * @param {string} root
 * @param {(message: string) => void} warn
 * @returns {Promise<{ migrated: boolean, reason?: string, message: string }>}
 */
export async function migrateOnStartup(root, warn) {
  try {
    const result = await runMigration(root)
    if (result.migrated) {
      const r = result.report ?? {}
      const message = `已把老数据迁到 Bot 模型：${r.botCount ?? 0} 个 Bot、${r.taskCount ?? 0} 条任务`
        + (r.resetInFlight > 0 ? `（其中 ${r.resetInFlight} 条在途任务已重置为待派）` : '')
        + `；备份在 ${basename(result.backupPath ?? '')}`
      warn(message)
      return { migrated: true, message }
    }
    return { migrated: false, reason: result.reason, message: '' }
  } catch (error) {
    const message = `迁移老数据失败（不影响启动，团队暂以旧模型显示）：${String(error?.message ?? error)}`
    warn(message)
    return { migrated: false, reason: 'error', message }
  }
}

/** `basename` 的本地实现（避免为一个函数引入 `node:path` 的另一个导入点）。 */
function basename(path) {
  return String(path ?? '').split(/[/\\]/u).pop() ?? ''
}