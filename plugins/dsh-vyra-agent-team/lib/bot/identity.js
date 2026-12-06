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
export function identityFor({ bot, task, busyTasks = [], now = Date.now() } = {}) {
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
      /**
       * ★ 每条带三样（P2 / M2）：状态、**谁派的**、**多久没动**。
       *
       * 只有 id + 标题时，模型知道"我手上还有一条 k_x「拆接口」"，但答不出用户问的
       * "这三条分别是谁给我的、卡在哪一条"（用户 2026-12-05）。
       *
       * 派活人用名字而不是 id（模型要能对人说话）；读不到名字时退回 id，**不编**。
       * 时间只在 `updatedAt` 是有限数时显示 —— 没有就省略，不显示 "NaN 分钟前"。
       */
      const marks = []
      if (filled(item.status)) marks.push(item.status)
      if (filled(item.dispatchedBy)) marks.push(`由 ${oneLine(item.dispatchedBy, NAME_MAX)} 派`)
      const age = ageTextOf(item.updatedAt, now)
      if (age !== '') marks.push(age)
      const suffix = marks.length === 0 ? '' : `（${marks.join('，')}）`
      lines.push(`- ${item.id}「${oneLine(item.subject, SUBJECT_MAX)}」${suffix}`)
    }
    if (others.length > BUSY_LIMIT) lines.push(`- …还有 ${others.length - BUSY_LIMIT} 条`)
  }

  return lines.join('\n')
}

/** 派活人名字最多显示多少字（名字本身可能很长，截断比撑爆提示词好）。 */
const NAME_MAX = 24

/**
 * "多久没动了"的人话（`5 分钟前` / `2 小时前`）。
 *
 * 只在 `updatedAt` 是有限数时给；否则返回空串 —— 调用方据此**整段省略**，
 * 不显示 `NaN 分钟前` 或 `0 分钟前`（后者会让模型以为刚刚动过）。
 *
 * 纯函数：`now` 由调用方给，便于测试（与 `identityFor` 的"不掺时间"纪律的**例外**：
 * 这一句本来就是"多久没动"，不掺时间就没有意义。所以把 `now` 做成显式入参，
 * 同一个 now 仍然给出同一个答案）。
 *
 * @param {unknown} at
 * @param {number} [now]
 * @returns {string}
 */
export function ageTextOf(at, now = Date.now()) {
  if (typeof at !== 'number' || !Number.isFinite(at)) return ''
  if (!Number.isFinite(now) || now < at) return ''
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1) return ''
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours} 小时前`
  return `${Math.floor(hours / 24)} 天前`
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