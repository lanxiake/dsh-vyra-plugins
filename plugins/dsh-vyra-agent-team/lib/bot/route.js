/**
 * @ 派发与零回声（M4 / 设计 2026-12-02-bot-first-class §3.6、附录 D.1）。
 *
 * ## 接入说明（主代理看这里）
 *
 * **本模块是纯函数，不碰磁盘、不 import fs。** 它只回答"这句话该给谁"，落盘与投递
 * 由调用方负责。**目前没有任何生产代码调用它** —— 群聊主流程（`lib/group.js`）的改造
 * 由主代理做，本文件只提供判据。
 *
 * ### 该在哪调
 *
 * 在**用户发言进入群聊的那一个入口**调，也就是 `lib/group.js` 的 `onUserMessage()`
 * 里、`resolveAudience(text, names)` 那一步（现为 `group.js:1118`）之后、
 * 为每个应答者建 work/任务之前。理由：那一处是插件里**唯一**会开新派发边的地方
 * （模块注释第 1 节），也是唯一拿得到"用户发言"凭据的地方。
 *
 * ```js
 * // lib/group.js  onUserMessage() 内，伪代码
 * const audience = resolveAudience(text, names)          // 现成的
 * const mentions = ...                                    // ★ 见下方"接入前必须知道"一节
 * const routed = routeMessage({
 *   text,
 *   bots: botsOf(team),          // 本团队的 Bot 记录（要有 id / name / isDefault）
 *   mentions,
 *   currentBotId: team.currentBotId, // 用户此刻正在看的那个 Bot；没有就传 null
 * })
 * if (!routed.ok) {
 *   // ★ 绝不能静默丢：把 routed.unknown 里的名字报给用户（"没有叫这个名字的 Bot：X"），
 *   //   然后**中止**本次派发。不能挑认识的那几个投出去 —— 那和静默丢一样会让
 *   //   用户以为"@Bob @Carol"两个都收到了。
 *   return refused(UNKNOWN_MENTION, [notice(routed.unknown)])
 * }
 * // routed.bots 即目标列表；routed.via 说明是 @ / 当前的 / 默认的（可用于提示文案）
 * ```
 *
 * ### 需要准备的上下文
 *
 * | 参数 | 从哪来 |
 * |---|---|
 * | `bots` | 本团队的 Bot 记录（`readBot` / `listBots` 的结果），`name` 必须是 `@` 的键 |
 * | `mentions` | 见下节 —— **不是**简单的 `audience.agents` 透传 |
 * | `currentBotId` | 用户当前正在看的那个 Bot（群聊里选中的/前台的那个）；没有就 `null` |
 *
 * ---
 *
 * ## ⚠️ 接入前必须知道：`parseMentions` 只回报**名册里有的**名字
 *
 * `botByName` 的精确匹配只有"用户写的拼写一路活着传下来"时才起作用，而
 * `parseMentions(text, names)` 有两处会把它改掉：
 *
 * | 用户写 | `parseMentions` 回报 | 到了 routeMessage 会怎样 |
 * |---|---|---|
 * | `@张三`（名册里没有） | **什么都不回** —— 这个人根本不在名单里 | 看不见 → 被当成"没 @ 谁" → **归了默认 Bot** |
 * | `@BOB`（名册里是 `Bob`） | `Bob`（大小写不敏感，回报名册的写法） | 精确匹配**成功** |
 * | `@Bob2` | 什么都不回（后边界不许） | 被当成"没 @ 谁" |
 *
 * 也就是说：**只把 `parseMentions` 的结果交进来，`@没这个人` 那句报错根本触发不到**，
 * 而 `@BOB` 反而不报错。这与"评审要求 `@没这个人` 必须报错"是同一个验收点。
 *
 * 所以接入时要再拿一眼原文，只为**补上解析器看不见的那些 `@名字`**：
 *
 * ```js
 * const audience = resolveAudience(text, botNames)   // 主判据：边界（代码/邮箱/标点）在这里
 * const mentions = Array.from(new Set([
 *   ...audience.agents,
 *   ...(audience.agents.length === 0 ? looseMentionLike(text) : []), // ← 兜底只在这时用
 * ]))
 * ```
 *
 * `looseMentionLike` 是一个**宽松**的"原文里 `@` 后面跟了啥"扫描（一个正则扫
 * `@` + 非空白非标点的串），它**不做**代码/邮箱边界：`` `@Bob` `` 会被当成提及，
 * `a@b.com` 会扫出 `b`。因此它只能在**解析器说"没人被 @"的时候**用来补全"用户到底
 * 喊了谁"，不能当主判据 —— 否则引用一段代码就会误报 unknown。
 *
 * 取舍说明：宁可偶尔把"引用代码里的 @Bob"误报成 unknown（用户能立刻看见并改），
 * 也不要让 `@张三` 静静交给默认 Bot（用户以为喊到了人，实际没有）。
 * **这条兜底仍是接入方要写的一行**（本模块不替它猜原文，因为它不做边界）。
 *
 * 另注：`@BOB` 在接入后仍然**不会**报 unknown —— 解析器把它回收成 `Bob` 了。
 * 想要"大小写不符也报错"就必须自己也扫原文；本期按设计 §3.6 只保证
 * **`botByName` 这一侧精确**（两个只差大小写的 Bot `@x` 没有唯一答案）。
 *
 * ### ⚠️ 两件必须一起处理的事
 *
 * 1. **广播**：`resolveAudience` 返回的 `everyone`（`@all` / `@所有人`）不是本模块的输出。
 *    本模块只管"点了名的"。广播要按 `mention` 之外的方式处理（现有 `whoAnswers` 的 ① 分支）。
 *    若整条消息只有 `@all`，`routeMessage` 会走到"没 @ 谁"的分支 —— **别拿它顶替广播**。
 * 2. **零回声**：只对**用户发言**调 `routeMessage`。Bot 自己说的话一律先过
 *    {@link shouldRoute}（`group.js` 的 `postToGroup` 就是不调派发的那条路）。
 *
 * @module dsh-vyra-agent-team/bot/route
 */

import { botByName } from './store.js'

/** @ 了名册上没有的 Bot：**必须报出去**，不能静默丢。 */
export const UNKNOWN_MENTION = 'unknown-mention'

/** 派发判据的来源码（稳定契约，UI 可以据此写提示）。 */
export const VIA = Object.freeze({
  /** 用户 @ 了人。 */
  MENTION: 'mention',
  /** 没 @，落给"当前正在对话的那个"。 */
  CURRENT: 'current',
  /** 没 @，也没有当前 → 落给默认 Bot。 */
  DEFAULT: 'default',
  /** 没 @，也没有默认 → 空（不猜）。 */
  NONE: 'none',
})

const filled = (value) => typeof value === 'string' && value.trim() !== ''

/**
 * 一句话该给谁。
 *
 * 规则（设计 §3.6，按优先级）：
 *   1. @ 了谁 → 谁（可以有多个，按出现顺序，去重）
 *   2. @ 了但一个都不认识 → **报错** `unknown-mention`，绝不静默丢消息
 *   3. 没 @ + 有 currentBotId → 当前这个
 *   4. 没 @ + 没有当前 + 有默认 Bot → 默认 Bot
 *   5. 都没有 → 空数组（不猜）
 *
 * **为什么第 2 条要整体报错、而不是"投给认识的那几个"**：评审明确要求。`@Bob @没这人`
 * 若只投给 Bob，用户看到"发出去了"，而 Carol/没这人 那半边悄悄没了 —— 与静默丢弃
 * 同一种伤害。宁可让用户改一个字重发。
 *
 * **为什么 `ok:false` 时不带 `bots`**：调用方拿不到"部分结果"，就不会误投。
 *
 * @param {object} input
 * @param {string} input.text - 用户原话（本模块不用它做匹配，只留给调用方对齐/日志）
 * @param {object[]} input.bots - Bot 记录（`id` / `name` / `isDefault`）
 * @param {string[]} input.mentions - `parseMentions` / `resolveAudience().agents` 的结果
 * @param {string|null} [input.currentBotId] - 用户此刻正在对话的 Bot
 * @returns {{ ok: true, bots: object[], via: 'mention'|'current'|'default'|'none' }
 *   | { ok: false, code: 'unknown-mention', unknown: string[] }}
 */
export function routeMessage({ text, bots, mentions, currentBotId } = {}) {
  const roster = Array.isArray(bots) ? bots : []
  const named = Array.isArray(mentions) ? mentions : []

  // —— ① / ② 点了名：**先全部解析完再决定**，不留"投一半"的中间态。
  if (named.length > 0) {
    const targets = []
    const unknown = []
    for (const name of named) {
      // ⚠️ 匹配是 `store.botByName` 的**精确**相等，而 `mentions.js` 的匹配是
      // 大小写**不敏感**的、且回报名册的写法（"@BOB" → "Bob"）。所以这里真正拦住的
      // 是"名册里根本没有这个名字"，而不是"大小写写错了"。两条口径为什么不同：
      // 设计 §3.6 要精确，附录 D.1 建 Bot 时也按精确判重 —— 两个只差大小写的 Bot
      // `@x` 就没有唯一答案。大小写不符要不要报错，见模块开头的接入说明。
      const bot = botByName(roster, name)
      if (bot === undefined) {
        if (!unknown.includes(name)) unknown.push(name)
        continue
      }
      if (!targets.includes(bot)) targets.push(bot)
    }
    if (unknown.length > 0) return { ok: false, code: UNKNOWN_MENTION, unknown }
    return { ok: true, bots: targets, via: VIA.MENTION }
  }

  // —— ③ 没点人：用户正在跟谁说话就归谁。
  if (filled(currentBotId)) {
    const current = roster.find((bot) => bot?.id === currentBotId)
    if (current !== undefined) return { ok: true, bots: [current], via: VIA.CURRENT }
  }

  // —— ④ 没点人也没当前：默认 Bot 接（它是唯一"没被叫也叫得应"的那个）。
  const fallback = roster.find((bot) => bot?.isDefault === true)
  if (fallback !== undefined) return { ok: true, bots: [fallback], via: VIA.DEFAULT }

  // —— ⑤ 一个都没有：空着，把"要不要建第一个 Bot"的决定留给 UI。
  // 设计原文这里写的是 `bots.slice(0, 1)`（第一个 Bot 兜底），MVP 计划改了判据：
  // "什么都没有 → 空（不猜）"。两者只在"有 Bot 但既没当前也没有默认"时冲突，
  // 按计划取"不猜" —— 把消息投给一个用户没指过的人，用户无从预测谁回了话。
  return { ok: true, bots: [], via: VIA.NONE }
}

/**
 * 这条消息要不要走派发。
 *
 * 零回声（设计 §3.6）：Bot 自己说的话里出现 `@Name` **不**触发新派发，否则两个 Bot
 * 互相 @ 就是死循环。只有用户发言才进 {@link routeMessage}。
 *
 * `group.js` 已经有同一判据（`postToGroup` 不走 `onUserMessage`，外加模块私有的回合
 * 凭据）。这里再做一次是**便宜的冗余**：将来若有新的入口忘了带凭据，这一道还能拦住。
 *
 * @param {{ fromBotId?: string|null, text?: string }} input
 *   `fromBotId` —— 发这句话的 Bot id 或成员 id。**空串 / null / 缺省 = 用户**。
 * @returns {boolean} `true` 才允许调 {@link routeMessage}
 */
export function shouldRoute({ fromBotId } = {}) {
  // 「不是用户发的」= 有出处且出处是一个非空 id。空串与 null 都按用户处理：
  // 那两种多半来自"拿不到出处"的旧路径，此时**宁可当用户**——把 Bot 的话当成用户的话，
  // 最坏是多派一次；反过来把用户的话当成 Bot 的话，就是消息彻底没人收到、且无报错。
  return !filled(fromBotId)
}

/**
 * 这条消息被零回声吞掉了没有。给 UI 解释"为什么我 @ 了它却没人回"。
 *
 * 与 {@link shouldRoute} 是互补的两面：`suppressed === true` ⟺ `shouldRoute() === false`。
 *
 * @param {{ fromBotId?: string|null }} input
 * @returns {{ suppressed: boolean, reason: 'bot-echo'|null }}
 */
export function echoSuppressed({ fromBotId } = {}) {
  return filled(fromBotId)
    ? { suppressed: true, reason: 'bot-echo' }
    : { suppressed: false, reason: null }
}
