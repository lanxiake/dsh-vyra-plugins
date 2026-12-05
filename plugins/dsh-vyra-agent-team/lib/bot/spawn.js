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

import { createHash } from 'node:crypto'

/** 本插件给任务会话的命名前缀。改它会让已经存在的会话失去身份，**不要改**。 */
export const SESSION_PREFIX = 'agent-team-task-'

const filled = (value) => typeof value === 'string' && value.trim() !== ''

/**
 * 一条任务该用的会话 id。
 *
 * 幂等：已经带前缀的不再加工（调用方偶尔会把 id 和"已经命名的 id"混着传）。
 *
 * ## 为什么后缀是 `taskId` + 一个**稳定**的短哈希，而不是纯任务号
 *
 * 用户 2026-12-04 的要求是「任务会话的名称 = AGENT名称 + 任务名称」。宿主只接受
 * **会话 id**（`CreateAgentOptions.sessionId`；探针 S1），没有"另设显示名"的入参 ——
 * 会话列表里显示的就是这个 id（`sessionTitle.rename` 只在会话还活着时可用，且需要
 * 拿到活体 `Session` 对象，见 `index.js` 的 `registerTeamWorkspace`）。
 *
 * 于是把名字编进 id：`agent-team-task-<taskId>-<hash>`，其中 `hash` 由
 * `<成员名> · <任务名>` 算出（见 {@link taskSessionLabel}）。
 *
 * **哈希必须来自任务本身、不能掺时间或随机数**：重试 / 重新物化同一条任务时，必须
 * 落回**同一个** id —— `agents.create` 对重复 id 是拒绝的（探针 S3），换成随机后缀就会
 * 变成"每次重试都建一条新会话"。
 *
 * `taskId` 保留在**前缀**里、`hash` 放在后面，是为了让 {@link taskIdFromSessionId}
 * 仍然能从 id 反查出任务（身份解析的兜底路径依赖它）。
 *
 * @param {string} taskId
 * @param {{ agentName?: string, subject?: string }} [label] - 会话显示用的名字（成员 · 任务）
 * @returns {string}
 */
export function taskSessionIdFor(taskId, label = {}) {
  if (!filled(taskId)) return ''
  if (taskId.startsWith(SESSION_PREFIX)) return taskId
  const text = taskSessionLabel(label)
  const tail = text === ''
    ? ''
    : `-${createHash('sha1').update(text, 'utf8').digest('hex').slice(0, 8)}`
  return `${SESSION_PREFIX}${taskId}${tail}`
}

/**
 * 「AGENT名称 + 任务名称」这段可读前缀（用户 2026-12-04）。
 *
 * 用 ` · ` 连接，两侧都截断到 {@link LABEL_MAX}：会话 id 会出现在宿主的会话列表与
 * 工作区里，太长会被截成没法认的样子。
 *
 * @param {{ agentName?: unknown, subject?: unknown }} label
 * @returns {string} 两者都没有时是空串（调用方据此不加哈希后缀）
 */
export function taskSessionLabel(label = {}) {
  const agent = oneLine(label?.agentName, LABEL_MAX)
  const task = oneLine(label?.subject, LABEL_MAX)
  return [agent, task].filter((part) => part !== '').join(' · ')
}

/** 名字每一段最多多少字（够认人，又不会把会话列表撑坏）。 */
export const LABEL_MAX = 24

/** 单行化 + 截断：任务名是用户写的，可能带换行。 */
function oneLine(value, max) {
  const text = String(value ?? '').replace(/\s+/gu, ' ').trim()
  if (text === '') return ''
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

/**
 * 从会话 id 反查任务号。不是本插件命名的一律 `undefined`（**不猜**）。
 *
 * 新形状尾部带 `-<8 hex>` 哈希；老形状（以及没给名字时）没有 —— 两种都认。
 *
 * @param {unknown} sessionId
 * @returns {string | undefined}
 */
export function taskIdFromSessionId(sessionId) {
  if (!filled(sessionId) || !sessionId.startsWith(SESSION_PREFIX)) return undefined
  const tail = sessionId.slice(SESSION_PREFIX.length).replace(/-[0-9a-f]{8}$/u, '')
  return filled(tail) ? tail : undefined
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
export async function spawnTaskSession(rt, { teamId, agentId, task, agentName, __materialize } = {}) {
  if (!filled(teamId)) return { ok: false, code: 'invalid', message: '建任务会话需要 teamId' }
  if (!filled(agentId)) return { ok: false, code: 'invalid', message: '建任务会话需要 agentId（名册里的成员 id）' }
  if (!filled(task?.id)) return { ok: false, code: 'invalid', message: '建任务会话需要 task.id' }

  const sessionId = taskSessionIdFor(task.id, { agentName, subject: task.subject })

  let run = __materialize
  if (typeof run !== 'function') {
    // 延迟导入：`materialize` 会连着一整套成员物化模块进来，不该在这个模块加载时就拉起来
    const mod = await import('../members/materialize.js')
    run = (t, a, options) => mod.materialize(rt, t, a, options)
  }

  let result
  try {
    // ★ `keepSession`：这条会话属于**一条任务**，不是成员的前台会话。不传它的话，
    //   用户下一句日常对话会漂到这一单的上下文里（用户 2026-12-04 要求日常对话共用一个会话）。
    result = await run(teamId, agentId, { forceNew: true, keepSession: true, sessionId })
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
  // 宿主在 `agents.create` 的返回值里给了活体 agent（`{ agent }` / `{ handle: { agent } }`）
  // 时原样带回去：投递层要的是带 `followup` 的那个对象，不是再去注册表查一次。
  // 查不到也不算失败 —— 那是调用方的判断（`scheduler.js` 会退回前台会话）。
  const handle = result.handle ?? (result.agent === undefined ? undefined : { agent: result.agent })
  return { ok: true, sessionId: String(result.sessionId), ...(handle === undefined ? {} : { handle }) }
}