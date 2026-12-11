/**
 * Bot 的持久化（M0 / 设计 2026-12-02-bot-first-class §2.2）。
 *
 * ## 为什么 Bot 单独一个文件、单独一个目录
 *
 * 旧模型里"成员"是 `teams/<teamId>.json` 里 `agents` 下的一个键。新模型里 **Bot 是 profile 级实体**：
 *
 * 1. **它比团队活得久**。删掉一支团队不该删掉 Bot 本身 —— 用户重建团队时还想用同一个 Bob。
 * 2. **它是身份**。每条会话都要问"我是哪个 Bot"，而这个问题与"我在哪个团队"是两回事
 *    （一个 Bot 可以属于多支团队，见 `teamIds`）。
 * 3. **它的写入频率与团队不同**。团队文件每次派单都整份重写；Bot 只在用户改它时才写。
 *
 * ## 错误码
 *
 * | code | 什么时候 |
 * |---|---|
 * | `bot-not-found` | 读一个不存在的 Bot |
 * | `invalid-bot` | 形状不合法（缺必需字段 / 类型不对） |
 * | `read-only` | 本窗口没有写权（另一个 DSH 窗口在写） |
 *
 * @module dsh-vyra-agent-team/bot/store
 */
import { mkdir, readFile, readdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'

import { writeFileAtomic } from '../state/atomic.js'
import { isHeld } from '../state/lock.js'
import { botPath, botsDir } from '../state/paths.js'

/** 读不到这个 Bot（文件不存在）。 */
export const BOT_NOT_FOUND = 'bot-not-found'
/** Bot 的形状不合法。 */
export const INVALID_BOT = 'invalid-bot'
/** 本窗口没有写权。 */
export const READ_ONLY = 'read-only'

/** 当前 schema 版本。加字段不改它；改字段语义才加。 */
export const BOT_SCHEMA_VERSION = 1

/** 并发上限的缺省值与硬顶（与设计 §3.4 一致）。 */
export const DEFAULT_MAX_CONCURRENT = 4
export const HARD_CAP_CONCURRENT = 16

/** 把一个错误码写进错误对象。 */
function withCode(error, code, extra) {
  return Object.assign(error, { code }, extra)
}

/** 普通对象（不是数组、不是 null）。 */
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/** 非空字符串（去掉首尾空白后仍非空）。 */
const filled = (value) => typeof value === 'string' && value.trim() !== ''

/**
 * 造一个新的 Bot 记录（带全部默认值）。
 *
 * @param {object} input
 * @param {string} input.id
 * @param {string} input.name
 * @param {string} [input.role]
 * @param {string} [input.persona]
 * @param {number} [input.createdAt]
 * @returns {object} 完整的 Bot 记录。
 */
export function newBot({ id, name, role = '', persona = '', createdAt = Date.now() }) {
  return {
    schemaVersion: BOT_SCHEMA_VERSION,
    id,
    name,
    role,
    persona,
    instructions: '',
    capabilities: [],
    denyTools: [],
    skills: [],
    model: null,
    reasoningEffort: null,
    maxConcurrentTasks: DEFAULT_MAX_CONCURRENT,
    isDefault: false,
    teamIds: [],
    foregroundSessionId: null,
    foregroundSegments: [],
    im: null,
    /**
     * 常驻岗位（2026-12-11）：有它这个 Bot 就会在没有用户消息时也定时醒来自查。
     * 形状见 `lib/duty.js` 的 `normalizeDuty`；`null` = 被动待命（默认）。
     */
    duty: null,
    createdAt,
  }
}

/**
 * 校验 Bot 的形状。
 *
 * 只查**必需字段与类型**，不做语义检查（比如 `isDefault` 全库只有一个）—— 那是上层的事。
 * 未知字段**允许存在**，这样加字段不用先改这里。
 *
 * @param {unknown} bot
 * @returns {void}
 * @throws {TypeError} 形状不合法，`code: 'invalid-bot'`。
 */
export function assertBotShape(bot) {
  const fail = (message) => {
    throw withCode(new TypeError(message), INVALID_BOT)
  }
  if (!isRecord(bot)) fail('Bot 必须是一个对象')
  if (!filled(bot.id)) fail('Bot 缺 id（非空字符串）')
  if (!filled(bot.name)) fail('Bot 缺 name（非空字符串；它是 @ 的键，不能为空）')

  const { maxConcurrentTasks } = bot
  if (maxConcurrentTasks !== undefined) {
    if (!Number.isInteger(maxConcurrentTasks) || maxConcurrentTasks < 1) {
      fail(`Bot 的 maxConcurrentTasks 必须是 ≥1 的整数：${JSON.stringify(maxConcurrentTasks)}`)
    }
  }
  if (bot.teamIds !== undefined) {
    if (!Array.isArray(bot.teamIds) || bot.teamIds.some((id) => !filled(id))) {
      fail('Bot 的 teamIds 必须是字符串数组')
    }
  }
  if (bot.capabilities !== undefined && !Array.isArray(bot.capabilities)) fail('Bot 的 capabilities 必须是数组')
  if (bot.denyTools !== undefined && !Array.isArray(bot.denyTools)) fail('Bot 的 denyTools 必须是数组')
  if (bot.skills !== undefined && !Array.isArray(bot.skills)) fail('Bot 的 skills 必须是数组')
  if (bot.foregroundSessionId !== undefined && bot.foregroundSessionId !== null
    && typeof bot.foregroundSessionId !== 'string') {
    fail('Bot 的 foregroundSessionId 必须是字符串或 null')
  }
}

/**
 * 把一个可能缺字段的 Bot 补齐成完整形状（读旧文件时用）。
 *
 * 不抛：缺什么补什么。`id` / `name` 缺了仍然由 {@link assertBotShape} 拒。
 *
 * @param {Record<string, unknown>} raw
 * @returns {Record<string, unknown>} 新对象。
 */
export function normalizeBot(raw) {
  const base = newBot({ id: String(raw?.id ?? ''), name: String(raw?.name ?? '') })
  const merged = { ...base, ...raw }
  merged.schemaVersion = BOT_SCHEMA_VERSION
  return merged
}

/**
 * 读一个 Bot。
 *
 * @param {string} root - 数据根目录。
 * @param {string} botId
 * @returns {Promise<Record<string, unknown>>}
 * @throws `bot-not-found` 文件不在；`invalid-bot` 形状不对。
 */
export async function readBot(root, botId) {
  const path = botPath(root, botId) // 顺带校验 id 安全
  let text
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw withCode(new Error(`没有 Bot ${JSON.stringify(botId)}`), BOT_NOT_FOUND, { path })
    }
    throw error
  }
  let raw
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw withCode(new Error(`Bot ${JSON.stringify(botId)} 的文件不是合法 JSON：${String(error?.message ?? error)}`), INVALID_BOT, { path })
  }
  const bot = normalizeBot(raw)
  assertBotShape(bot)
  return bot
}

/**
 * 列出全部 Bot。
 *
 * **坏文件不连坐**：一个文件坏了，它进 `skipped`，其余照常返回。
 * 这是面板能打开的前提 —— 一条坏数据不该让整个 Bot 列表 500。
 *
 * @param {string} root
 * @returns {Promise<{ bots: object[], skipped: { file: string, reason: string }[] }>}
 */
export async function listBots(root) {
  const dir = botsDir(root)
  let names
  try {
    names = await readdir(dir)
  } catch (error) {
    if (error?.code === 'ENOENT') return { bots: [], skipped: [] } // 还没建过，不是错误
    throw error
  }
  const bots = []
  const skipped = []
  for (const file of names.sort()) {
    if (!file.endsWith('.json')) continue
    const botId = file.slice(0, -'.json'.length)
    try {
      bots.push(await readBot(root, botId))
    } catch (error) {
      skipped.push({ file, reason: error?.code === INVALID_BOT ? 'broken-json' : String(error?.code ?? 'error') })
    }
  }
  return { bots, skipped }
}

/**
 * 写一个 Bot（整份替换）。
 *
 * 写权门禁与形状校验都在这里；失败时文件保持原样（{@link writeFileAtomic} 保证）。
 *
 * @param {string} root
 * @param {string} botId
 * @param {object} bot
 * @returns {Promise<void>}
 * @throws `read-only` 没有写权；`invalid-bot` 形状不对。
 */
export async function writeBot(root, botId, bot) {
  const path = botPath(root, botId) // 顺带校验 id 安全
  if (isRecord(bot) && bot.id !== undefined && bot.id !== botId) {
    throw withCode(new Error(`Bot id 不一致：参数是 ${JSON.stringify(botId)}，数据里是 ${JSON.stringify(bot.id)}`), INVALID_BOT)
  }
  const payload = { ...normalizeBot(bot), id: botId }
  assertBotShape(payload)

  let held = false
  try {
    held = await isHeld(root)
  } catch {
    held = false
  }
  if (!held) {
    throw withCode(
      new Error(`本窗口没有写权，拒绝写 Bot ${JSON.stringify(botId)}（另一个 DSH 窗口持有写权）`),
      READ_ONLY,
      { path },
    )
  }

  // 父目录只在真的要写时建：一次被拒的写不该留下一串空目录。
  await mkdir(join(path, '..'), { recursive: true })
  await writeFileAtomic(path, `${JSON.stringify(payload, null, 2)}\n`)
}

/**
 * 删一个 Bot。
 *
 * 幂等：不存在时回 `false` 而不是抛 —— 面板点两次删除是常见操作。
 *
 * @param {string} root
 * @param {string} botId
 * @returns {Promise<boolean>} 真的删掉了一个文件？
 * @throws `read-only` 没有写权。
 */
export async function deleteBot(root, botId) {
  const path = botPath(root, botId)
  let held = false
  try {
    held = await isHeld(root)
  } catch {
    held = false
  }
  if (!held) {
    throw withCode(new Error(`本窗口没有写权，拒绝删 Bot ${JSON.stringify(botId)}`), READ_ONLY, { path })
  }
  try {
    await unlink(path)
    return true
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

/**
 * 按名字找 Bot（精确匹配，不折叠大小写）。
 *
 * 名字是 `@` 的键，两个 Bot 同名会让"@Bob"没有唯一答案，所以判据是**精确相等**。
 *
 * @param {object[]} bots
 * @param {string} name
 * @returns {object | undefined}
 */
export function botByName(bots, name) {
  if (typeof name !== 'string' || name === '') return undefined
  return bots.find((bot) => bot.name === name)
}

/**
 * 一个 Bot 的并发上限（非法值回落缺省，超过硬顶夹到硬顶）。
 *
 * @param {object} [bot]
 * @returns {number}
 */
export function maxConcurrentTasksOf(bot) {
  const wanted = bot?.maxConcurrentTasks
  if (!Number.isInteger(wanted) || wanted < 1) return DEFAULT_MAX_CONCURRENT
  return Math.min(wanted, HARD_CAP_CONCURRENT)
}