/**
 * **普通会话里的 `@Agent`**：把它真的派给团队（2026-12-08 用户报的真问题）。
 *
 * ## 现象
 *
 * 在**普通会话**输入框里打 `@Lead 完成上述插件新增功能设计`，回车 —— 任务**没有**进团队，
 * 是当前会话的普通 Agent 自己答完的。
 *
 * ## 根因（不是漏了一个分支，是整条链路没接）
 *
 * `@` 在普通会话里走的是宿主的**引用/提及**系统（`inputTriggers`）：客户端把
 * `@Lead` 序列化成一段文本塞进 prompt，然后**照常发出去**。而插件的派活入口只有两个：
 *
 * | 入口 | 谁在用 |
 * |---|---|
 * | `createGroupChannel(rt).say()` | **面板**的群聊输入框（`web-routes.js`） |
 * | `onUserMessage()` | 上面的通道内部（它要"出处凭据"，防止成员冒充用户） |
 *
 * 两条都在**面板**那一侧。普通会话的输入框谁都不认识 —— 插件的 `apply()` 订阅了
 * `session/event`、`agent/status`、`system-prompt/assemble` 三种事件（全是"已经开跑之后"
 * 的通知），**从来没有在"消息进入模型之前"看过一眼**。
 *
 * ## 修法：`agent/pre-step`
 *
 * 宿主提供了 `agent/pre-step`（waterfall，描述是"Reject a proposed step **or replace the
 * messages that enter it**"）—— 正好是"消息即将进模型之前"唯一的可介入点。
 *
 * 这里在它上面做三件事，缺一条就会重演旧 bug：
 *
 * 1. **认出"这是普通会话，不是团队自己的会话"**：成员的会话必须放行，否则成员说了 `@别人`
 *    会被当成用户指令（`group.js` 的第一道/第二道防线就是防这个）。
 * 2. **认出正文里真的有 `@Agent`**：纯文本没有 `@` 就直接 `next()`，零开销。
 * 3. **派活并阻止这一轮**：`onUserMessage` 建 work、叫醒成员；然后**不让这句话再进模型** ——
 *    否则当前会话的 Agent 会**再答一遍**（那正是用户看到"还是当前会话完成的"）。
 *
 * ## 为什么用 `reject` 而不是"清空 messages"
 *
 * `PreStepDecision` 的 `reject` 语义是"这一步不跑"，正好表达"这句话已经被团队接走了，
 * 你（当前会话）不用管"。清空 messages 会让模型收到一个空轮次，行为取决于宿主实现 ——
 * 那是猜。`reject` 是契约里写明的。
 *
 * @module dsh-vyra-agent-team/mention-dispatch
 */

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const filled = (value) => typeof value === 'string' && value.trim() !== ''

/**
 * 一句正文里被 `@` 点到的名字。
 *
 * 与 `mentions.js` 的 `parseMentions` **同一个语法**（`@名字`，名字里可以有中文），但这里
 * 只做"有没有人"和"点了谁"的最低限度解析：真正的受众裁定（`@all`、离队成员、Lead 兜底）
 * 是 `resolveAudience` 的事，不在这里重复。
 *
 * @param {string} text
 * @returns {string[]} 去重后的名字，按出现顺序
 */
export function mentionedNames(text) {
  if (!filled(text)) return []
  const out = []
  const seen = new Set()
  /**
   * `@` 前面必须是**行首或空白**（`(?:^|[\s(\[【「，。;；:：!！?？])`）。
   *
   * 没有这个约束时 `a@b.com` 会把 `b.com` 当成一个被 @ 的 Agent 名 —— 真机上一封邮件
   * 地址就会触发一次"派给不存在的成员"。这类误判的后果不是报错，而是**用户没说话却被派活**。
   *
   * 名字本体允许中文、字母、数字、`_`、`-`（团队成员的命名范围），到空白或标点为止。
   */
  for (const match of text.matchAll(/(?:^|[\s(\[【「"'，。;；:：!！?？])@([^\s@,，。;；:：!！?？()（）[\]【】"'`]+)/gu)) {
    const name = String(match[1] ?? '').trim()
    if (name === '' || seen.has(name)) continue
    seen.add(name)
    out.push(name)
  }
  return out
}

/**
 * 一条 `UserMessage` 的纯文本正文。
 *
 * 宿主的消息体形状不止一种（真机 + 各版本差异）：
 *
 * | 形状 | 例子 |
 * |---|---|
 * | 字符串 | `'@Lead 做这个'` |
 * | `{ text }` | `{ source, text: '@Lead …' }` |
 * | `{ content: [{ type:'text', text }] }` | 标准 content 块 |
 * | `{ content: '字符串' }` | 有的版本把 content 直接给字符串 |
 * | `{ message: { … } }` | 有的版本包一层 `message` |
 *
 * **五种都认**。认不出来的后果不是"报错"，而是这条链在这一版宿主上**静默失效** ——
 * 用户喊了团队，团队永远收不到。那正是本次要修的那个 bug 的形态，所以宁可多认几种。
 *
 * @param {unknown} message
 * @returns {string}
 */
export function textOfMessage(message) {
  if (typeof message === 'string') return message
  if (!isRecord(message)) return ''
  if (typeof message.text === 'string') return message.text
  // 某些版本把真正的消息体包在 `message` 里。
  if (isRecord(message.message)) {
    const inner = textOfMessage(message.message)
    if (inner !== '') return inner
  }
  const content = message.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part) => {
      if (typeof part === 'string') return part
      if (!isRecord(part)) return ''
      // 只取文本块；图片/工具块不算正文。
      return typeof part.text === 'string' ? part.text : ''
    })
    .join('\n')
}

/**
 * 把"这句话是在哪儿说的"拼进派给团队的正文（2026-12-08 用户要求）。
 *
 * ## 为什么必须带上下文
 *
 * 用户在会话里说 `@Lead 完成上述插件新增功能设计` —— **"上述"指什么，只有那个会话知道**。
 * 只把这一句转发过去，成员看到的是一个没有前文的祈使句，只能反问或猜。
 *
 * 这不是理论问题：真实会话 `session-db664350` 里正是这么失败的 —— 用户连着说了
 * "输出原型设计" / "业务逻辑似乎没有闭环" / "@Lead 根据上述已有设计…"，而 `@` 只把
 * 最后一句发过去，"上述已有设计" 对成员来说是不存在的。
 *
 * ## 带什么、不带什么
 *
 * | 带 | 为什么 |
 * |---|---|
 * | 会话 id | 成员要能回到原会话看全文（`read_history` / 面板跳转） |
 * | 工作目录 | "插件""这个项目"指的是哪一份源码 |
 * | 最近几条**用户**说的话 | "上述"的指代对象 —— 这是最关键的 |
 * | 被 `@` 的名字 | 团队据此决定谁接 |
 *
 * **不带**：助手说过的话、工具调用、历史消息里的系统提示。理由是它们体量大且是"二手解读"，
 * 成员该看的是**用户原话**，而不是上一个模型的总结（那会把错误的理解一起继承过去）。
 *
 * ## 形状
 *
 * 用一段带标题的引用块，而不是把上下文混进正文 —— 成员能一眼分清"哪句是要我做事的、
 * 哪段是背景"。
 *
 * @param {object} input
 * @param {string} input.text - 用户原话（要派出去的那一句）。
 * @param {string[]} input.names - 被 @ 到的名字。
 * @param {string} [input.sessionId] - 这条会话的 id。
 * @param {string} [input.cwd] - 会话的工作目录。
 * @param {Array<{ text: string, seq?: number }>} [input.history] - 最近的用户原话（**不含**当前这句）。
 * @param {number} [input.historyLimit] - 最多带几条历史（默认 4）。
 * @returns {string}
 */
export function withContext({ text, names = [], sessionId = '', cwd = '', history = [], historyLimit = 4 } = {}) {
  const body = typeof text === 'string' ? text : ''
  const facts = []
  if (filled(sessionId)) facts.push(`会话：${sessionId}`)
  if (filled(cwd)) facts.push(`工作目录：${cwd}`)
  if (Array.isArray(names) && names.length > 0) facts.push(`点名：${names.map((name) => `@${name}`).join(' ')}`)

  const recent = (Array.isArray(history) ? history : [])
    .filter((entry) => isRecord(entry) && filled(entry.text))
    .slice(-Math.max(0, historyLimit))

  // 什么都没有 → 原样返回（不为"完整"而编一段空壳）。
  if (facts.length === 0 && recent.length === 0) return body

  const parts = []
  if (facts.length > 0) parts.push(`【这次派活的上下文】\n${facts.join('\n')}`)
  if (recent.length > 0) {
    const quoted = recent.map((entry) => `> ${String(entry.text).replace(/\s+/gu, ' ').trim()}`).join('\n')
    parts.push(`【这位用户在这个会话里最近说的】\n${quoted}`)
  }
  parts.push(`【要你做的事】\n${body}`)
  return parts.join('\n\n')
}

/**
 * 这条消息**是不是用户亲手打的**。
 *
 * ## 为什么必须判这个
 *
 * `agent/pre-step` 会看到**所有**进入模型的消息：用户的、成员汇报的、子 Agent 结果的、
 * 系统提示的。如果不过滤，成员在会话里说一句 `@Lead 帮我看看` 就会被当成"用户派活"，
 * 于是**成员的内部对话会污染团队的待办列表**，而且用户根本没说过那句话。
 *
 * ## 判据：先排除，再承认
 *
 * 反面清单（**明确不是用户**）比正面清单可靠 —— 各宿主版本的"用户"标记写法不一
 * （`user` / `human` / 干脆没有 `source`），但**成员与系统的标记是稳定且少数**的：
 *
 * | 排除 | 为什么 |
 * |---|---|
 * | `source.kind` 是 `agent` / `assistant` / `member` / `bot` / `system` | 成员或系统注入 |
 * | `role` 是 `assistant` / `system` / `tool` | 同上 |
 * | 正文以 `<system-reminder>` 开头 | 宿主注入的运行时说明 |
 *
 * 排除之后剩下的才算用户。这样 `source: { kind: 'human' }`、没有 `source` 但有
 * `role: 'user'`、纯字符串 —— 都能正常工作。
 *
 * ⚠️ 放宽的代价必须说清：它可能把"来源不明的消息"也当成用户。这个方向的错是"多派一次活"；
 * 另一个方向的错是"用户喊了团队，团队永远收不到"。**后者才是本次要修的那个 bug**，
 * 所以这里选前者。
 *
 * @param {unknown} message
 * @returns {boolean}
 */
export function isUserAuthored(message) {
  if (typeof message === 'string') return message.trim() !== ''
  if (!isRecord(message)) return false

  const NOT_USER_KINDS = new Set(['agent', 'assistant', 'member', 'bot', 'system', 'tool', 'runtime'])
  const NOT_USER_ROLES = new Set(['assistant', 'system', 'tool'])

  const source = isRecord(message.source) ? message.source : null
  const kind = typeof source?.kind === 'string' ? source.kind : ''
  if (NOT_USER_KINDS.has(kind)) return false

  const role = typeof message.role === 'string' ? message.role : ''
  if (NOT_USER_ROLES.has(role)) return false

  // 宿主注入的运行时说明：正文以它开头的一律不算用户输入。
  const body = textOfMessage(message)
  if (body.trimStart().startsWith('<system-reminder>')) return false
  if (body.trimStart().startsWith('Time sampled while')) return false

  // 排除完了。正文为空的消息也没意义。
  return body.trim() !== ''
}

/**
 * 在一个 `agent/pre-step` 回调里做"`@` 派活"。
 *
 * @param {object} input
 * @param {object} input.rt
 * @param {object} input.payload - `agent/pre-step` 的 payload（`{ agent, messages, ... }`）。
 * @param {(teamId: string, text: string, options?: object) => Promise<object>} input.say
 *   派活函数（装配层注入 `createGroupChannel(rt).say`，这样"出处凭据"仍然成立）。
 * @param {(sessionId: string) => string | null} input.teamOfSession
 *   这条会话属于哪支团队（团队自己的会话要**放行**）。
 * @param {string | (() => (string | Promise<string>))} input.teamId
 *   默认团队（会话没归属时用它）。
 *
 *   ★ **可以是一个函数**：装配层传函数时，它只在**真的要派活**（第 ④ 步）才被求值。
 *   这一步很要紧：`agent/pre-step` 是**每个 step 都跑**的热路径（一轮里可能十几次），
 *   而挑团队要读盘。早先的写法在函数入口就 `await` 一次，于是"用户随手说一句话"
 *   也会触发一遍目录扫描 —— 派不派活都付这个代价。
 * @param {(message: string) => void} [input.log]
 * @returns {Promise<{ handled: boolean, reason: string, dispatched?: object }>}
 */
export async function dispatchMentionedInStep({ rt, payload, say, teamOfSession, teamId, log = () => undefined }) {
  const messages = isRecord(payload) && Array.isArray(payload.messages) ? payload.messages : []
  if (messages.length === 0) return { handled: false, reason: 'no-messages' }

  // ① 这条会话是不是**团队自己的**（成员会话）。是 → 放行：成员之间的 `@` 不是用户指令。
  const sessionId = String(
    payload?.agent?.sessionId
    ?? payload?.agent?.session?.id
    ?? payload?.agent?.session?.sessionId
    ?? payload?.agent?.id
    ?? payload?.sessionId
    ?? '',
  )
  const owner = filled(sessionId) && typeof teamOfSession === 'function' ? teamOfSession(sessionId) : null
  if (filled(owner)) {
    log(`@ 跳过：这是团队自己的会话（${sessionId}）`)
    return { handled: false, reason: 'team-owned-session' }
  }

  // ② 只看**这一轮新进来的用户消息**。历史消息早就处理过了，再看一遍会重复派活。
  const fresh = messages.filter((message) => isUserAuthored(message))
  if (fresh.length === 0) {
    log(`@ 跳过：这一轮没有用户亲手发的消息（共 ${messages.length} 条）`)
    return { handled: false, reason: 'not-user-authored' }
  }

  // ③ 找带 `@` 的那一条（通常就是最后一条）。
  let hit = null
  let names = []
  for (const message of fresh) {
    const candidate = mentionedNames(textOfMessage(message))
    if (candidate.length > 0) {
      hit = message
      names = candidate
    }
  }
  if (hit === null) {
    log(`@ 跳过：正文里没有可识别的 @（用户消息 ${fresh.length} 条）`)
    return { handled: false, reason: 'no-mention' }
  }

  // ④ 派活。`say` 拿着"用户凭据"，所以这条路径与面板群输入框**完全等价**。
  const text = textOfMessage(hit)
  /**
   * ★ 把"这句话是在哪儿说的"一起带过去（用户 2026-12-08 明确要求）。
   *
   * 只发那一句祈使句，成员看不懂"上述"指什么 —— 真实翻车现场见 `withContext` 的注释。
   * 历史取的是**同一批 messages 里更早的那几条用户原话**（不含当前这句），
   * 这样不需要额外读盘，也不会把助手的话混进去。
   */
  const history = messages
    .filter((message) => message !== hit && isUserAuthored(message))
    .map((message) => ({ text: textOfMessage(message) }))
    .filter((entry) => filled(entry.text) && !entry.text.startsWith('<system-reminder>')
      && !entry.text.startsWith('Time sampled while'))
  const enriched = withContext({
    text,
    names,
    sessionId,
    cwd: String(payload?.agent?.cwd ?? payload?.cwd ?? ''),
    history,
  })
  try {
    /**
     * 到这一步才解析目标团队：只有真的命中 `@` 时，读盘才是值得付的代价。
     *
     * 解析不出来（一支能干的团队都没有）就**放行** —— 用户那句话得有个回答，
     * 而不是被一个"没人接"的判定拦住。
     */
    const resolved = typeof teamId === 'function' ? await teamId() : teamId
    if (!filled(resolved)) {
      log('@ 跳过：当前没有任何可用的团队')
      return { handled: false, reason: 'no-team' }
    }
    const outcome = await say(resolved, enriched, { via: 'mention', names, sessionId, originalText: text })
    const dispatched = isRecord(outcome) ? outcome : { raw: outcome }
    log(`@ 派活：${names.join(', ')} → ${JSON.stringify(dispatched).slice(0, 200)}`)
    /**
     * ⑤ **只在真的被应答之后**才拦住这一轮。
     *
     * 派活失败（团队停了 / 名字不认识 / 没有成员可接）时**必须放行** —— 那句话得有个
     * 回答，否则用户打了字、屏幕上一个字都不出，他会以为输入丢了。
     *
     * ## ⚠️ `ok: true` 不等于"有人回答了"（2026-12-09 真机）
     *
     * 用户 `@Lead 你好`，而 Lead 手上有活，`say()` 返回的是：
     *
     *     { ok: true, reason: 'ok', answeredBy: ['a_f37a89c1'],
     *       notices: [{ code: 'queued', message: '「Lead」手上还有一条活，这句话排进了它的队列' }],
     *       queued: { a_f37a89c1: 1 } }
     *
     * 这是**排队**，不是应答：团队这一轮什么都不会说。旧代码只看 `ok === true` 就
     * `reject` 整个 turn，宿主把 turn 标成 `blocked`。
     *
     * 真机会话日志（session-0de26d4e）：
     *
     *     {"type":"agent/inbox/spliced","seq":8,..."inserted":[{"text":"@Lead 你好"}]}
     *     {"type":"turn/start","seq":9,"data":{"turn":2}}
     *     {"type":"turn/end","seq":11,"data":{"turn":2,"reason":{"kind":"blocked"}}}
     *
     * 结果是**用户消息在界面完全消失，团队也没有任何回应** —— 用户看到的是
     * "发了条消息，什么都没发生"，最容易理解成"插件坏了"。
     *
     * 所以判据要收紧到"**没人会因为排队而白屏**"：只要有 `queued` 之类的未落地通知，
     * 就放行给当前会话回答（团队那边排着队，稍后仍会处理）。
     */
    const ok = dispatched.ok === true
    /**
     * 派发"落地"了吗？
     *
     * 落地 = 这句话真的被某个成员接走、会在本轮产生回应。判据取自 `group.js` 的真实返回：
     *
     *     // 有活可干、已叫醒
     *     return { ok: true, taskId, workId, queued: false }
     *     // 全员忙，只排队
     *     if (workId === null) return { ok: true, taskId, workId: null, queued: true }
     *
     * 另外 `web-routes` 那条路径还会带 `queued: { <agentId>: n }` 与
     * `notices: [{ code: 'queued', … }]`。三种形态都要认，因为调用方可能走其中任一条。
     *
     * 未落地时**不能拦 turn**：拦了宿主会把 turn 标 `blocked`，用户消息在界面上
     * 直接消失、团队也没有任何立即回应。
     */
    const queuedMap = isRecord(dispatched.queued) ? dispatched.queued : null
    const queuedSomeone = queuedMap !== null && Object.keys(queuedMap).length > 0
    const queuedFlag = dispatched.queued === true
    const queuedNotice = Array.isArray(dispatched.notices)
      && dispatched.notices.some((notice) => String(notice?.code ?? '') === 'queued')
    if (queuedFlag || queuedSomeone || queuedNotice) {
      log('@ 派活：目标全忙，消息已排队；本轮放行给当前会话回答（否则用户看到的是白屏）')
      return { handled: false, reason: 'queued', dispatched }
    }
    return { handled: ok, reason: ok ? 'dispatched' : 'dispatch-refused', dispatched }
  } catch (error) {
    // 抛错也放行：让当前会话照常答，比"什么都不发生"好。
    log(`@ 派活抛错（放行给当前会话）：${String(error?.message ?? error)}`)
    return { handled: false, reason: 'dispatch-threw' }
  }
}
