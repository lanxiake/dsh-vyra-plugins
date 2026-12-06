/**
 * 任务的持久化（M0 / 设计 2026-12-02-bot-first-class §2.3）。
 *
 * ## 一条任务一个文件
 *
 * 旧模型把任务塞在 `teams/<teamId>.json` 的 `tasks` 里。新模型把任务拆出来，原因与拆 Bot 不同：
 *
 * 1. **任务会持续增长**。团队文件每派一次单就整份重写；任务一多，那个"小而热"的文件
 *    就变成"大而热"。
 * 2. **同一 Bot 的多条任务要能被单独读写**。并发派单时，两条任务的写入不该互相覆盖。
 *
 * ## 索引目录 `tasks/by-bot/<botId>/`
 *
 * `activeTasksOf(botId)` 是**同步调用**（被 agent/status 边与每次工具调用打到），
 * 不能每次都把所有任务读一遍。索引目录让"这个 Bot 名下有哪几条任务"变成一次目录列举。
 *
 * **索引只存文件名，真相永远是 `tasks/<taskId>.json`。** 索引与真相不一致时以真相为准：
 * 索引里有但任务文件不在 → 跳过；任务的 `botId` 与索引目录不符 → 修索引。
 *
 * @module dsh-vyra-agent-team/bot/tasks
 */
import { mkdir, readFile, readdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'

import { writeFileAtomic } from '../state/atomic.js'
import { isHeld } from '../state/lock.js'
import { taskIndexPath, taskPath, tasksByBotDir, tasksDir } from '../state/paths.js'

/** 任务在"占名额"意义上的活跃状态。`pending` **不**算：它还没建会话（设计 §D.3）。 */
export const ACTIVE_STATUSES = Object.freeze(new Set(['claimed', 'in_progress']))

/** 全部合法状态（与 `lib/constants.js` 的 `TASK_STATUS` 同集合）。 */
const TASK_STATUSES = new Set(['pending', 'claimed', 'in_progress', 'completed', 'failed', 'cancelled'])

/** 任务种类：`chat` = 与用户的主对话；`task` = 派出去的活。 */
const TASK_KINDS = new Set(['chat', 'task'])

/** 工作种类（反思 C.1：本期只存不判，为将来的质量门留位）。 */
const WORK_KINDS = new Set(['work', 'requirements', 'implementation', 'verification', 'review', 'repair', 'integration'])

export const TASK_NOT_FOUND = 'task-not-found'
export const INVALID_TASK = 'invalid-task'
export const READ_ONLY = 'read-only'

export const TASK_SCHEMA_VERSION = 1

function withCode(error, code, extra) {
  return Object.assign(error, { code }, extra)
}

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const filled = (value) => typeof value === 'string' && value.trim() !== ''
/** 字符串或 null；**字段缺省（undefined）也算合法**——调用方传半套对象时不该被拒。 */
const isStringOrNullOrAbsent = (value) => value === undefined || value === null || typeof value === 'string'

/**
 * 造一条新任务。
 *
 * @param {object} input
 * @param {string} input.id
 * @param {string} input.teamId
 * @param {string|null} input.botId
 * @param {string} input.subject
 * @param {string} [input.description]
 * @param {'task'|'chat'} [input.kind]
 * @param {string[]} [input.dependencies]
 * @param {number} [input.createdAt]
 * @returns {object}
 */
export function newTask({
  id, teamId, botId, subject, description = '', kind = 'task',
  dependencies = [], createdAt = Date.now(),
}) {
  return {
    schemaVersion: TASK_SCHEMA_VERSION,
    id,
    teamId,
    botId,
    sessionId: null,
    kind,
    subject,
    description,
    dispatchedBy: null,
    parentTaskId: null,
    dependencies: [...dependencies],
    workKind: 'work',
    status: 'pending',
    attempt: 0,
    attemptId: null,
    result: null,
    failure: null,
    segments: [],
    createdAt,
    updatedAt: createdAt,
  }
}

/**
 * 校验任务的形状。只查必需字段与类型；未知字段允许。
 *
 * @param {unknown} task
 * @returns {void}
 * @throws {TypeError} `code: 'invalid-task'`
 */
export function assertTaskShape(task) {
  const fail = (message) => {
    throw withCode(new TypeError(message), INVALID_TASK)
  }
  if (!isRecord(task)) fail('任务必须是一个对象')
  if (!filled(task.id)) fail('任务缺 id')
  if (!filled(task.teamId)) fail('任务缺 teamId')
  // ★ botId 允许为 null（无主任务），但不允许"缺这个字段"—— 缺了说明数据没迁干净
  if (task.botId === undefined) fail('任务缺 botId（可以是 null，但不能没有这个字段）')
  if (!isStringOrNullOrAbsent(task.botId)) fail('任务的 botId 必须是字符串或 null')
  if (!filled(task.subject)) fail('任务缺 subject')
  if (task.status !== undefined && !TASK_STATUSES.has(task.status)) fail(`任务的 status 不合法：${JSON.stringify(task.status)}`)
  if (task.kind !== undefined && !TASK_KINDS.has(task.kind)) fail(`任务的 kind 不合法：${JSON.stringify(task.kind)}`)
  if (task.workKind !== undefined && !WORK_KINDS.has(task.workKind)) fail(`任务的 workKind 不合法：${JSON.stringify(task.workKind)}`)
  if (task.dependencies !== undefined
    && (!Array.isArray(task.dependencies) || task.dependencies.some((d) => !filled(d)))) {
    fail('任务的 dependencies 必须是字符串数组')
  }
  if (!isStringOrNullOrAbsent(task.sessionId)) fail('任务的 sessionId 必须是字符串或 null')
  if (!isStringOrNullOrAbsent(task.attemptId)) fail('任务的 attemptId 必须是字符串或 null')
}

/**
 * 补齐一个可能缺字段的任务。
 * @param {Record<string, unknown>} raw
 * @returns {Record<string, unknown>}
 */
export function normalizeTask(raw) {
  const base = newTask({
    id: String(raw?.id ?? ''),
    teamId: String(raw?.teamId ?? ''),
    botId: raw?.botId ?? null,
    subject: String(raw?.subject ?? ''),
  })
  return { ...base, ...raw, schemaVersion: TASK_SCHEMA_VERSION }
}

/**
 * 读一条任务。
 * @param {string} root
 * @param {string} taskId
 * @returns {Promise<Record<string, unknown>>}
 */
export async function readTask(root, taskId) {
  const path = taskPath(root, taskId)
  let text
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw withCode(new Error(`没有任务 ${JSON.stringify(taskId)}`), TASK_NOT_FOUND, { path })
    }
    throw error
  }
  let raw
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw withCode(new Error(`任务 ${JSON.stringify(taskId)} 的文件不是合法 JSON`), INVALID_TASK, { path })
  }
  const task = normalizeTask(raw)
  assertTaskShape(task)
  return task
}

/**
 * 列出全部任务（面板用；热路径请用 {@link activeTasksOf}）。
 * @param {string} root
 * @returns {Promise<{ tasks: object[], skipped: { file: string, reason: string }[] }>}
 */
export async function listTasks(root) {
  const dir = tasksDir(root)
  let names
  try {
    names = await readdir(dir)
  } catch (error) {
    if (error?.code === 'ENOENT') return { tasks: [], skipped: [] }
    throw error
  }
  const tasks = []
  const skipped = []
  for (const file of names.sort()) {
    if (!file.endsWith('.json')) continue
    const taskId = file.slice(0, -'.json'.length)
    try {
      tasks.push(await readTask(root, taskId))
    } catch (error) {
      skipped.push({ file, reason: String(error?.code ?? 'error') })
    }
  }
  return { tasks, skipped }
}

/**
 * 一个 Bot 名下**占名额**的任务（`claimed` / `in_progress`）。
 *
 * 走索引目录，只读这个 Bot 的。索引与真相不一致时以真相为准。
 *
 * @param {string} root
 * @param {string} botId
 * @returns {Promise<object[]>}
 */
export async function activeTasksOf(root, botId) {
  const dir = tasksByBotDir(root, botId)
  let names
  try {
    names = await readdir(dir)
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
  const out = []
  for (const file of names.sort()) {
    if (!file.endsWith('.json')) continue
    const taskId = file.slice(0, -'.json'.length)
    let task
    try {
      task = await readTask(root, taskId)
    } catch {
      continue // 索引里有、真相不在 → 跳过（索引会被下一次写修正）
    }
    // ★ 改派之后旧索引可能还在：以任务自己的 botId 为准
    if (task.botId !== botId) continue
    if (!ACTIVE_STATUSES.has(task.status)) continue
    out.push(task)
  }
  return out
}

/**
 * 一个 Bot 名下**全部**任务（含已结算）。
 * @param {string} root
 * @param {string} botId
 * @returns {Promise<object[]>}
 */
export async function allTasksOf(root, botId) {
  const dir = tasksByBotDir(root, botId)
  let names
  try {
    names = await readdir(dir)
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
  const out = []
  for (const file of names.sort()) {
    if (!file.endsWith('.json')) continue
    try {
      const task = await readTask(root, file.slice(0, -'.json'.length))
      if (task.botId === botId) out.push(task)
    } catch {
      // 跳过坏的
    }
  }
  return out
}

/**
 * 写一条任务（整份替换），并同步按 Bot 的索引目录。
 *
 * 改派（`botId` 变了）时**删除旧索引**，否则旧 Bot 的 `activeTasksOf` 会继续看到它。
 *
 * @param {string} root
 * @param {string} taskId
 * @param {object} task
 * @returns {Promise<void>}
 */
export async function writeTask(root, taskId, task) {
  const path = taskPath(root, taskId)
  if (isRecord(task) && task.id !== undefined && task.id !== taskId) {
    throw withCode(new Error(`任务 id 不一致：参数是 ${JSON.stringify(taskId)}，数据里是 ${JSON.stringify(task.id)}`), INVALID_TASK)
  }
  // botId 为空串时先校验，避免拼出空目录
  if (isRecord(task) && filled(task.botId)) {
    taskIndexPath(root, task.botId, taskId) // 顺带校验 botId 安全
  }
  const payload = { ...normalizeTask(task), id: taskId, updatedAt: Date.now() }
  assertTaskShape(payload)

  let held = false
  try {
    held = await isHeld(root)
  } catch {
    held = false
  }
  if (!held) {
    throw withCode(new Error(`本窗口没有写权，拒绝写任务 ${JSON.stringify(taskId)}`), READ_ONLY, { path })
  }

  // 先找出旧索引（改派时旧 Bot 名下还有这个文件名）
  const previousBotIds = await indexedBotsOf(root, taskId)

  await mkdir(join(path, '..'), { recursive: true })
  await writeFileAtomic(path, `${JSON.stringify(payload, null, 2)}\n`)

  // 同步索引：新 Bot 加、旧 Bot 删
  if (filled(payload.botId)) {
    const indexPath = taskIndexPath(root, payload.botId, taskId)
    await mkdir(join(indexPath, '..'), { recursive: true })
    await writeFileAtomic(indexPath, '{}\n')
  }
  for (const oldBot of previousBotIds) {
    if (oldBot === payload.botId) continue
    try {
      await unlink(taskIndexPath(root, oldBot, taskId))
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
  }
}

/**
 * 这条任务当前被哪些 Bot 的索引目录收录着。
 * @param {string} root
 * @param {string} taskId
 * @returns {Promise<string[]>}
 */
async function indexedBotsOf(root, taskId) {
  const byBot = join(tasksDir(root), 'by-bot')
  let bots
  try {
    bots = await readdir(byBot)
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
  const out = []
  for (const botId of bots) {
    try {
      const entries = await readdir(join(byBot, botId))
      if (entries.includes(`${taskId}.json`)) out.push(botId)
    } catch {
      // 跳过读不到的目录
    }
  }
  return out
}

/**
 * 删一条任务（连索引一起）。
 * @param {string} root
 * @param {string} taskId
 * @returns {Promise<boolean>} 真的删掉了？
 */
export async function deleteTask(root, taskId) {
  const path = taskPath(root, taskId)
  let held = false
  try {
    held = await isHeld(root)
  } catch {
    held = false
  }
  if (!held) {
    throw withCode(new Error(`本窗口没有写权，拒绝删任务 ${JSON.stringify(taskId)}`), READ_ONLY, { path })
  }
  const bots = await indexedBotsOf(root, taskId)
  let removed = false
  try {
    await unlink(path)
    removed = true
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  for (const botId of bots) {
    try {
      await unlink(taskIndexPath(root, botId, taskId))
    } catch {
      // 已经不在
    }
  }
  return removed
}