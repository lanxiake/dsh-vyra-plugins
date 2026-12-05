/**
 * 身份文本（M1 / 设计 2026-12-02-bot-first-class §3.3）。
 *
 * ## 为什么是"每轮现算"而不是"建会话时写死"
 *
 * DS-BOT 的做法（`prompt.js:64-104`）：
 *
 * ```js
 * ctx.systemPrompt.section({
 *   name: 'bot-identity',
 *   order: 10300,
 *   interpolate: false,
 *   text: context => identityFor(context?.agent?.id),   // ← 函数，每轮按会话算
 * })
 * ```
 *
 * 会话可能在四个地方被建（普通对话、@ 提及、IM 转发、派活），挂创建点必然漏。
 * `system-prompt/assemble` 是唯一必经之路。
 *
 * ## 与现有 `materialize.js` 的关系（评审 IH-7）
 *
 * `materialize.js:744-748` 已经在用 `IDENTITY_SECTION`（`agent-team:identity`，order 10100）
 * 挂一个**静态 persona 段**。**宿主没有覆盖语义，同名 section 会追加** —— 本仓库自己的
 * `test/probes/t3-section-probe.mjs:10-12` 明写这一点。
 *
 * 所以本模块**不是**第二个 section，它是同一个 section 的**新实现**：
 * `materialize` 那边改成不挂 persona 段（改由这里每轮算），否则人格会出现两次。
 *
 * ## `order: 10100` 与 DS-BOT 的 10300
 *
 * DS-BOT 用 10300 是为了排在 DSH 静态段（>10200）之后、不打碎共享前缀 cache。
 * 我们已经有一个 10100 在跑，**换成 10300 会让现有 section 顺序变化**，
 * 属于一个没有收益的破坏性改动。保持 10100。
 *
 * @module dsh-vyra-agent-team/bot/identity
 */

/** 与 `lib/constants.js:92` 同一个名字 —— 不是新 section，是同一个。 */
export const IDENTITY_SECTION = 'agent-team:identity'

/** 与 `materialize.js:105` 同值。 */
export const IDENTITY_ORDER = 10100

/** 「其它在忙的任务」最多列几条（超出的折叠成一句）。 */
export const BUSY_LIMIT = 5

/** 任务标题截断长度：标题是用户写的，可能很长，不能让身份段撑爆提示词。 */
const SUBJECT_MAX = 60

/** 默认 Bot 的职责说明（没有 @ 任何人时由它回话）。 */
export const DEFAULT_BOT_RULE =
  'You are the default Bot: when the user addresses the team without naming anyone, you answer.'

/**
 * 回答用户的**唯一可见通道**。
 *
 * ## 为什么必须写进身份段
 *
 * 模型在自己的会话里说的每一句话，**用户都看不见**：面板读的是群事件账本，只有
 * `team_post` 会往账本里写一条 `group` 事件。真机症状就是"发出去没人回"——
 * 模型其实回了，只是回在了自己的会话里。
 *
 * 所以这条不是可选的礼貌提示，是"怎么被看见"的操作说明。派活消息里也有一份
 * （`delivery.renderDispatch`），两处都在，因为模型看到的上下文来自两条不同的路。
 */
export const REPLY_RULE =
  'Your plain replies are NOT visible to the user. To answer in the chat, call team_post with your text. '
  + 'Use team_update only to report this task\'s status/summary.'

/** 在忙清单的开场白：说清"这是清单，不是对话"。 */
const BUSY_HINT =
  'These are separate tasks, each with its own conversation that you cannot read from here. '
  + 'Use this list only to stay aware of what you owe the user.'

const filled = (value) => typeof value === 'string' && value.trim() !== ''

/**
 * 一行化 + 截断（标题里可能有多行空白，会把清单排版弄乱）。
 * @param {unknown} value
 * @param {number} max
 * @returns {string}
 */
function oneLine(value, max) {
  const text = String(value ?? '').replace(/\s+/gu, ' ').trim()
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

/**
 * 这一轮的身份文本。
 *
 * **纯函数**：同样的输入永远同样的输出（不掺时间、不掺随机）—— 否则每轮都会打碎
 * prompt cache。
 *
 * @param {object} input
 * @param {object} [input.bot] - Bot 记录（`name` / `role` / `persona` / `instructions` / `isDefault`）
 * @param {object} [input.task] - 当前会话承载的任务（`id` / `subject` / `kind`）
 * @param {object[]} [input.busyTasks] - 这个 Bot **其它**正在跑的任务
 * @returns {string} 身份文本；拿不到 Bot 时返回**空串**（宁可不说话，也不编一个身份）
 */
export function identityFor({ bot, task, busyTasks = [] } = {}) {
  if (bot === null || typeof bot !== 'object' || !filled(bot.name)) return ''

  const lines = ['# Your identity']
  lines.push(`You are ${bot.name}, a Bot on the user's team.${filled(bot.role) ? ` Your role: ${bot.role}.` : ''}`)

  // persona 只在这里出现一次（下方 section 不再重复）
  if (filled(bot.persona)) lines.push('', bot.persona.trim())
  if (filled(bot.instructions)) lines.push('', bot.instructions.trim())
  if (bot.isDefault === true) lines.push('', DEFAULT_BOT_RULE)
  lines.push('', '# How to answer', REPLY_RULE)

  if (filled(task?.id) && task?.kind === 'task') {
    lines.push('', taskSection(task))
  }

  // ★ 用户明确要求：任务之间上下文不共享，但要知道**自己手上还有什么**
  const others = Array.isArray(busyTasks) ? busyTasks.filter((item) => filled(item?.id) && item.id !== task?.id) : []
  if (others.length > 0) {
    lines.push('', '## Other work you have in flight right now', BUSY_HINT)
    for (const item of others.slice(0, BUSY_LIMIT)) {
      const status = filled(item.status) ? `（${item.status}）` : ''
      lines.push(`- ${item.id}「${oneLine(item.subject, SUBJECT_MAX)}」${status}`)
    }
    if (others.length > BUSY_LIMIT) lines.push(`- …还有 ${others.length - BUSY_LIMIT} 条`)
  }

  return lines.join('\n')
}

/**
 * 任务会话那一段：说清"这条会话在干哪条活、干完怎么办"。
 * @param {{ id: string, subject?: unknown }} task
 * @returns {string}
 */
function taskSection(task) {
  return [
    '# This conversation',
    `This session carries task ${task.id}「${oneLine(task.subject, SUBJECT_MAX)}」.`,
    'Finish it, report with team_update, then end your turn. Your result goes back to the user automatically.',
  ].join('\n')
}

/**
 * 主对话（用户在群聊里直接对它说的话）那一段。
 *
 * 这是"和 Bot 说话"的会话：用户期待的是**回复**，不是一个被结算的任务。所以：
 * 用 `team_post` 回答（用户看得见的那条路），再把这一轮当主对话任务收掉。
 *
 * @param {{ id: string, subject?: unknown }} task
 * @returns {string}
 */
function chatSection(task) {
  return [
    '# This conversation',
    `The user said「${oneLine(task.subject, SUBJECT_MAX)}」.`,
    'Answer them with team_post (that is the only place they can see it), then call team_update '
    + 'with status "completed" so this turn is settled.',
  ].join('\n')
}