/**
 * 闲置任务会话的**收集与释放**（P2 / Q1 · R4）。
 *
 * 判据是纯函数（`lib/idle-sessions.js`），这里只做两件事：
 *
 * 1. **收集**：从名册、`tasks/` 与账本里凑出"每一条任务会话的最后动静"；
 * 2. **释放**：调宿主句柄的 `dispose()`，并把名册里那条任务的 `sessionId` 清掉。
 *
 * ## 为什么"清掉 sessionId"与"dispose 句柄"必须一起做
 *
 * - 只 dispose 不清 sessionId → 名册还指着一个死会话。下次派活 `claimTicket` 会把它当
 *   冷恢复（`recovery !== null`），拿一个**已经不在**的会话去投递，`openSessionFor` 的
 *   `live` 查不到就回落前台会话 —— 那条活跑进成员的主对话里，用户看到的是"任务跑到聊天里了"。
 * - 只清 sessionId 不 dispose → 会话继续在宿主里占着内存，等于没做。
 *
 * 两件事的顺序是：**先 dispose，再清名册**。反过来的话，中间那一刻名册说"没有会话"、
 * 而旧会话还在跑，下一次派活会新开一条，两条同时在跑。
 *
 * ## 为什么"最后动静"取三者最大
 *
 * 一条任务会话的动静可能出现在三个地方：任务文件被写（`task.updatedAt`）、名册里那条
 * 任务被改（`task.updatedAt`）、账本里那条 work 最后动过（`work.updatedAt`）。只取一个
 * 都会偏早 —— 偏早就是误收。
 *
 * @module dsh-vyra-agent-team/idle-release
 */

import { listTasks, writeTask } from './bot/tasks.js'
import { isTaskSession, pickReleasable, DEFAULT_IDLE_MS } from './idle-sessions.js'

const filled = (value) => typeof value === 'string' && value.trim() !== ''
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/** 任务处于这些状态时，它的会话一定不能收。 */
const LIVE_TASK_STATUS = Object.freeze(['claimed', 'in_progress', 'pending'])

/**
 * 收集候选：每一条**任务会话**一条记录。
 *
 * @param {object} input
 * @param {object} input.rt
 * @param {string} input.teamId
 * @param {object} input.team - 名册。
 * @param {string} [input.root] - 数据根（读 `tasks/` 用）。
 * @returns {Promise<Array<object>>} 给 `pickReleasable` 的候选。
 */
export async function collectIdleCandidates({ rt, teamId, team, root }) {
  const out = []
  const agents = isRecord(team?.agents) ? team.agents : {}
  const rosterTasks = isRecord(team?.tasks) ? team.tasks : {}

  // ① 名册里每条任务：它可能有自己的任务会话。
  for (const task of Object.values(rosterTasks)) {
    if (!isRecord(task)) continue
    const sessionId = typeof task.sessionId === 'string' ? task.sessionId : null
    if (!isTaskSession(sessionId)) continue
    const member = isRecord(agents[task.assignee]) ? agents[task.assignee] : null
    out.push({
      sessionId,
      teamTaskId: typeof task.id === 'string' ? task.id : null,
      botTaskId: null,
      lastActiveAt: lastActiveOf(task, null, null),
      openWork: LIVE_TASK_STATUS.includes(task.status),
      blockedMember: isRecord(member?.blocked) || isRecord(member?.paused),
    })
  }

  // ② `tasks/` 里那些**只有 Bot 侧记录**的任务（群聊派出来的不写名册）。
  let botTasks = []
  if (filled(root) && typeof listTasks === 'function') {
    try {
      botTasks = (await listTasks(root)).tasks
    } catch {
      botTasks = []
    }
  }
  const seen = new Set(out.map((item) => item.sessionId))
  for (const task of Array.isArray(botTasks) ? botTasks : []) {
    if (!isRecord(task)) continue
    const sessionId = typeof task.sessionId === 'string' ? task.sessionId : null
    if (!isTaskSession(sessionId) || seen.has(sessionId)) continue
    const member = isRecord(agents[task.assignee]) ? agents[task.assignee] : null
    out.push({
      sessionId,
      teamTaskId: null,
      botTaskId: typeof task.id === 'string' ? task.id : null,
      lastActiveAt: lastActiveOf(null, task, null),
      openWork: LIVE_TASK_STATUS.includes(task.status),
      blockedMember: isRecord(member?.blocked) || isRecord(member?.paused),
    })
  }

  // ③ 账本里还开着的 work：把它们的 `updatedAt` 当成这条会话的最后动静。
  //    这一步很关键：一条"派出去但账上仍在跑"的会话，名册可能已经写成 completed，
  //    账本却还是 running —— 那正是不能收的时刻。
  let openWorks = []
  try {
    const db = typeof rt?.db === 'function' ? await rt.db() : null
    if (db !== null && typeof db.listOpenWorks === 'function') openWorks = await db.listOpenWorks(teamId)
  } catch {
    openWorks = []
  }
  const workBySession = new Map()
  for (const work of Array.isArray(openWorks) ? openWorks : []) {
    if (!isRecord(work)) continue
    // work 上没有会话 id，但要拿它的 `updatedAt` 去抬高对应任务的"最后动静"。
    const owner = Object.values(rosterTasks).find((task) => isRecord(task)
      && isRecord(task.outgoing) && task.outgoing.workId === work.id)
    if (!isRecord(owner) || !isTaskSession(owner.sessionId)) continue
    workBySession.set(owner.sessionId, {
      updatedAt: Number.isFinite(work.updatedAt) ? work.updatedAt : null,
      open: true,
    })
  }
  for (const item of out) {
    const work = workBySession.get(item.sessionId)
    if (work === undefined) continue
    item.openWork = true
    if (work.updatedAt !== null) {
      item.lastActiveAt = Math.max(item.lastActiveAt ?? 0, work.updatedAt)
    }
  }
  return out
}

/**
 * 三者取最大：名册任务 / Bot 任务 / 显式给的时刻。
 *
 * 任何一个是 `null` 就跳过它；全是 `null` 就回 `null`（→ 不释放）。
 *
 * @param {object | null} rosterTask
 * @param {object | null} botTask
 * @param {number | null} explicit
 * @returns {number | null}
 */
function lastActiveOf(rosterTask, botTask, explicit) {
  const stamps = []
  for (const value of [
    isRecord(rosterTask) ? rosterTask.updatedAt : null,
    isRecord(botTask) ? botTask.updatedAt : null,
    explicit,
  ]) {
    if (Number.isFinite(value)) stamps.push(value)
  }
  if (stamps.length === 0) return null
  return Math.max(...stamps)
}

/**
 * 释放一批任务会话。
 *
 * ## 顺序：先 dispose，后清名册（见模块注释）
 *
 * 每一步失败都不影响其它会话：收不掉一条就留着它，下一轮再试。**不抛错**。
 *
 * @param {object} input
 * @param {object} input.rt
 * @param {string} input.teamId
 * @param {Array<{ sessionId: string }>} input.sessions - 已经判过"该收"的那些。
 * @returns {Promise<{ released: string[], failed: Array<{ sessionId: string, reason: string }> }>}
 */
export async function releaseIdleSessions({ rt, teamId, sessions }) {
  const released = []
  const failed = []
  const list = Array.isArray(sessions) ? sessions : []
  if (list.length === 0) return { released, failed }

  for (const item of list) {
    const sessionId = isRecord(item) && typeof item.sessionId === 'string' ? item.sessionId : ''
    if (sessionId === '') continue

    // ① 拿到句柄：`rt.agents.get` 能给就拿，给不了就不收 —— 没有句柄就没有 dispose。
    let handle = null
    try {
      handle = typeof rt?.agents?.get === 'function' ? rt.agents.get(sessionId) : null
    } catch {
      handle = null
    }
    if (handle === null || handle === undefined) {
      // 已经不在宿主里了（上一次释放成功 / 宿主重建过）：名册还指着它，清掉即可。
      const cleared = await forgetSessionInRoster(rt, teamId, sessionId)
      if (cleared) released.push(sessionId)
      else failed.push({ sessionId, reason: 'no-handle' })
      continue
    }

    // ② 先 dispose。
    let disposed = false
    try {
      if (typeof handle.dispose === 'function') {
        await handle.dispose()
        disposed = true
      }
    } catch (error) {
      failed.push({ sessionId, reason: `dispose-failed: ${String(error?.message ?? error)}` })
      continue
    }
    if (!disposed) {
      failed.push({ sessionId, reason: 'no-dispose' })
      continue
    }

    // ③ 再清名册。清不掉也算"已释放"吗？**不**：留着一个指向死会话的 sessionId
    //    比留着一个活会话更糟（下一次派活会拿它去冷恢复）。所以清不掉时如实报失败。
    const cleared = await forgetSessionInRoster(rt, teamId, sessionId)
    if (cleared) released.push(sessionId)
    else failed.push({ sessionId, reason: 'roster-not-cleared' })
  }
  return { released, failed }
}

/**
 * 把名册与 `tasks/` 里指向这条会话的记录清掉（**只清 `sessionId`**）。
 *
 * 为什么不删任务：任务的标题、结果、时间线都是历史，用户可能还要看。会话没了不等于
 * 任务没发生过 —— 下次派活它会重新建一条会话。
 *
 * @param {object} rt
 * @param {string} teamId
 * @param {string} sessionId
 * @returns {Promise<boolean>} 真的清到了东西就 `true`
 */
async function forgetSessionInRoster(rt, teamId, sessionId) {
  let touched = false
  try {
    if (typeof rt?.mutateTeam === 'function') {
      await rt.mutateTeam(teamId, (team) => {
        const tasks = isRecord(team?.tasks) ? team.tasks : {}
        for (const task of Object.values(tasks)) {
          if (!isRecord(task) || task.sessionId !== sessionId) continue
          task.sessionId = null
          task.updatedAt = Date.now()
          touched = true
        }
        const agents = isRecord(team?.agents) ? team.agents : {}
        for (const agent of Object.values(agents)) {
          // 前台会话**不归这里管**：只有任务会话会走到这个函数，但防御一下。
          if (!isRecord(agent) || agent.sessionId !== sessionId) continue
          if (!isTaskSession(agent.sessionId)) continue
          agent.sessionId = null
          touched = true
        }
      })
    }
  } catch {
    // 名册写不进去：如实回落 false，调用方会报 failed。
  }

  // `tasks/` 那侧（Bot 任务文件）。读不到就跳过 —— 它只是副本，名册才是权威。
  try {
    const root = typeof rt?.root === 'string' ? rt.root : null
    if (root !== null && typeof listTasks === 'function' && typeof writeTask === 'function') {
      const found = await listTasks(root)
      for (const task of Array.isArray(found?.tasks) ? found.tasks : []) {
        if (!isRecord(task) || task.sessionId !== sessionId) continue
        await writeTask(root, task.id, { ...task, sessionId: null })
        touched = true
      }
    }
  } catch {
    // 同上。
  }
  return touched
}

/** 把默认阈值也转出去，给装配层用。 */
export { DEFAULT_IDLE_MS }
