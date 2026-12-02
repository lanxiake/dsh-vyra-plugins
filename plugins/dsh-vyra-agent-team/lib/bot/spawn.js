/**
 * 为**一条任务**建一条会话（M2 / 设计 2026-12-02-bot-first-class §3.0）。
 *
 * ## 为什么不能直接用 `materialize`
 *
 * `materialize(rt, teamId, agentId)`（`materialize.js:636`）的键里**没有任务这一维**，
 * 它的默认行为就是"有活体会话就复用"（`:689-709` 的 `reused: true`）。并发要求
 * "每条任务一条新会话"，语义**相反**。
 *
 * 真宿主探针（`test/probes/p-bot-concurrency.mjs`）已证实两件事：
 * - 宿主**支持**同一账号并行多条会话（`overlapTicks: 1`）；
 * - 宿主**接受调用方指定的 `sessionId`**（`p-session-id.mjs` 的 S1）。
 *
 * 于是障碍只剩我们自己的复用逻辑 —— 解法不是重写 `materialize`（它的 `compose` 里
 * 有人格段、能力目录、团队工具、deny 一整套），而是给它加两个可选参数：
 *
 * | 参数 | 作用 |
 * |---|---|
 * | `forceNew` | 跳过"复用"那条短路 |
 * | `sessionId` | 调用方自己命名会话 |
 *
 * **两个参数都不改默认行为**：不传时与改造前逐字一致，老的成员物化路径不受影响。
 *
 * ## 为什么会话 id 要带任务号
 *
 * `agents.create` 之后、`tasks/<taskId>.json` 落盘之前有一个窗口，那时注册表里还没有
 * 这条会话。把任务号编进 id，身份在第一轮就能算出来（`identityOfSession` 的兜底解析）。
 *
 * 这与 DS-BOT `parts.js:4953` 的 `createSession(\`${bot.name} · ${task.title}\`)` 同义 ——
 * 都是"建会话时就把任务带进去"。
 *
 * @module dsh-vyra-agent-team/bot/spawn
 */

/** 本插件给任务会话的命名前缀。改它会让已经存在的会话失去身份，**不要改**。 */
export const SESSION_PREFIX = 'agent-team-task-'

const filled = (value) => typeof value === 'string' && value.trim() !== ''

/**
 * 一条任务该用的会话 id。
 *
 * 幂等：已经带前缀的不再加工（调用方偶尔会把 id 和"已经命名的 id"混着传）。
 *
 * @param {string} taskId
 * @returns {string}
 */
export function taskSessionIdFor(taskId) {
  if (!filled(taskId)) return ''
  return taskId.startsWith(SESSION_PREFIX) ? taskId : `${SESSION_PREFIX}${taskId}`
}

/**
 * 从会话 id 反查任务号。不是本插件命名的一律 `undefined`（**不猜**）。
 *
 * @param {unknown} sessionId
 * @returns {string | undefined}
 */
export function taskIdFromSessionId(sessionId) {
  if (!filled(sessionId) || !sessionId.startsWith(SESSION_PREFIX)) return undefined
  const taskId = sessionId.slice(SESSION_PREFIX.length)
  return filled(taskId) ? taskId : undefined
}

/**
 * 为一条任务建一条**新**会话。
 *
 * 走 `materialize` 的 `forceNew + sessionId` 分支 —— 复用它的 `compose`（人格段、能力目录、
 * 团队工具、deny），不重写。`materialize` 找不到定义时回 `no-host`，本函数如实转述。
 *
 * @param {object} rt
 * @param {object} input
 * @param {string} input.teamId
 * @param {string} input.agentId - 名册里的成员 id（`a_xxx`）
 * @param {{ id: string, subject?: string }} input.task
 * @param {(teamId: string, agentId: string, options: object) => Promise<object>} [input.__materialize]
 *   测试接缝：替换 `materialize` 的实现
 * @returns {Promise<
 *   | { ok: true, sessionId: string }
 *   | { ok: false, code: string, message: string }
 * >} 永远不抛。
 */
export async function spawnTaskSession(rt, { teamId, agentId, task, __materialize } = {}) {
  if (!filled(teamId)) return { ok: false, code: 'invalid', message: '建任务会话需要 teamId' }
  if (!filled(agentId)) return { ok: false, code: 'invalid', message: '建任务会话需要 agentId（名册里的成员 id）' }
  if (!filled(task?.id)) return { ok: false, code: 'invalid', message: '建任务会话需要 task.id' }

  const sessionId = taskSessionIdFor(task.id)

  let run = __materialize
  if (typeof run !== 'function') {
    // 延迟导入：`materialize` 会连着一整套成员物化模块进来，不该在这个模块加载时就拉起来
    const mod = await import('../members/materialize.js')
    run = (t, a, options) => mod.materialize(rt, t, a, options)
  }

  let result
  try {
    result = await run(teamId, agentId, { forceNew: true, sessionId })
  } catch (error) {
    return { ok: false, code: 'create-failed', message: `建任务会话时抛错：${String(error?.message ?? error)}` }
  }

  if (result?.ok !== true) {
    return {
      ok: false,
      code: String(result?.reason ?? 'create-failed'),
      message: String(result?.detail ?? '宿主没有交出会话'),
    }
  }
  if (!filled(result.sessionId)) {
    return { ok: false, code: 'no-session', message: '宿主没有交出会话 id' }
  }
  return { ok: true, sessionId: String(result.sessionId) }
}