/**
 * 群会话逻辑（规格 §8.1–§8.5）：用户在团队群里说一句话，**谁来回**。
 *
 * 这是整个插件里最容易写出死循环的地方 —— Agent 说的话里带 `@名字`，如果被当成新指令
 * 就永远停不下来。所以本模块的每一条设计都围着"什么能开一条新边"写。
 *
 * ## 1. 两条边，没有第三条（§8.5）
 *
 * | 开新边的动作 | 入口 | 谁能做 |
 * |---|---|---|
 * | 用户说话并叫到某人 | {@link createGroupChannel}`.say()` | 用户（群会话的输入框） |
 * | 成员显式派活（`team_ask` 等工具） | 工具层（Task 20），**不经过本模块** | Agent |
 *
 * ### 零回声的两道锁（审查 I2 之后）
 *
 * **第一道：{@link postToGroup} 自己不走 {@link onUserMessage}。** 它读一次名册、写一条
 * `group`/`pass` 事件，结束；代码里既没有 `onUserMessage` 也没有 `createWork`。
 *
 * **第二道：{@link onUserMessage} 要出处凭据。** 第四个参数必须是一个只有
 * {@link createGroupChannel} 能造的令牌（模块私有的 `WeakSet` 成员）。**不给令牌就调不通**
 * —— Agent 侧代码即使 `import` 了本模块，也拿不到令牌，所以"成员说的话被当成用户指令"
 * 这条死循环在**入口条件**上就被挡掉了，而不是靠"记得别调"。
 *
 * ⚠️ **能力边界的实话**：Task 17（HTTP 路由）是用户那一侧，它**必须**拿到令牌。所以真正
 * 的边界是"**装配层把这个通道对象交给谁**"—— 交给群页面那一侧是设计，交给 Agent 侧工具
 * 就是漏洞。本模块能保证的是"没令牌就调不通"，保证不了"没人把令牌递错"。Task 19/20 的
 * 代码里**不得**持有 `GroupChannel`，这条写进了报告 §9 的契约。
 *
 * 两条用例把第一道钉住（正文含 `@Alice` / `@all` 时账本行数逐项相等；那条路径上的
 * **真调度器 + 会抛的 `__deliver`** 一次都没被调用），第三道由出口凭据的用例钉住
 * （不传令牌 → `no-user-origin`，一个 work 都不建）。
 *
 * ## 2. admin-first（§8.2）+ 四种广播（§8.3）的落地：{@link whoAnswers}
 *
 * 判定顺序（规格 §8.2 只写了两行，下面才是它在真实名册上的完整形态）：
 *
 * ```
 * ① 广播（@all / @所有人）        → 所有活着的非 Lead 成员（按 id 升序）
 * ② 否则被 @ 的成员（去重、保序）  → 排除 removed，排除"还有别人时"的 Lead
 * ③ 一个都没有                    → Lead（admin-first）
 * ④ 连 Lead 都不在（removed）     → 拒绝并说明，不制造"消息没人收"
 * ```
 *
 * ### 两个显式决定
 *
 * **(a) 只 `@Lead` → Lead 答；同批还有别人 → Lead 让位。**
 * Lead 在 admin-first 上本来就代表"这条消息由我接"，再给它建一条"群里 @ 出来的活"只会让
 * 它在**群会话**里自问自答，而那一路与"用户直接跟 Lead 说话"完全重复。但它**不算被忽略**
 * （`notices` 里明说"Lead 本来就在 admin-first 这一路上"），所以用户看得见为什么没派。
 *
 * **(b) 广播不把 Lead 排进应答者。** 理由与 (a) 同一条，另加一条成本上的：广播是
 * "一句话给所有人"，Lead 收到之后最可能的动作是再逐个派活 —— 而那正是用户已经说了的事。
 * **把 Lead 排除在广播之外，同时就解决了"N 个成员各建一条 work"的堵塞问题**：
 * 广播建的 work 数 = 活着的非 Lead 成员数，且**每个成员至多一条**（见下一条），所以
 * 一次广播不会把一个成员堵上两条活。
 *
 * ## 3. 同一条消息要建几条 work（Task 14 §2.4 的两条不变量）
 *
 * Task 14 的账本约束是**每个成员同一时刻最多一条未结算 work**（`claimReady` 规则 4 看的是
 * 该成员名下**所有** `running` 的 work）。所以本模块派活时：
 *
 * | 应答者手上的情况 | 本模块做什么 |
 * |---|---|
 * | 名下没有**真的占着它**的 work（{@link workHolds}） | 建一条 work + 一条任务（`pending`，指给他），随后 `kick` |
 * | 有 | **只建任务**（`pending`，指给他），**不建 work** —— 排进他的队列 |
 *
 * 排队的任务在该成员**下一轮闲置**时由 {@link onMemberIdle} 补上 work（一次只补一条），
 * 再由调度器派出去。这就是"排队等"的全部：用户的话一定进名册，但**不会**出现两条 work
 * 抢同一个成员。
 *
 * **为什么是排队而不是跳过**：跳过等于把用户刚说的那句话悄悄丢掉 —— 而用户是在群里对着
 * 那个人说的，沉默是这里最坏的失败形态。账本不会因此被堵：每个成员至多一条 work。
 *
 * ### 判忙的判据是 {@link workHolds}，不是"有任何非终态 work"（审查 I1）
 *
 * 任务可以被推成终态**而不结算 work**（`cancelled` 没人替它结算）。只要判据是"非终态
 * work"，那种 skew 出现一次就把这个成员**永久** `busy`，排队任务永远 `pending`，而每次
 * 闲置边都返回 `busy`。所以：
 *
 * - 判忙 = "有 `claimed`/`in_progress` 的任务指着这条 work" **且** "账上没结算"；
 * - 派活与闲置边都先跑一次 {@link reconcileOrphans}，把推不出活来的 work 收成 `stopped`。
 *
 * ## 4. 拒绝要有原因，而且原因要回到用户眼前（§12.3 的精神）
 *
 * 三种情况**不**派活，并且把原因放进返回值的 `notices`（不是只写日志）：
 * 团队被 halt、团队还在 staging、文本是空的。用户看得到"为什么这句话没人动"，
 * 而不是以为这条消息发丢了。
 *
 * ## 5. `isPass` 只作兜底（§8.4）
 *
 * 规格给成员的显式协议是 `team_post`：想说就调，不说就不调。`[PASS]` 是给"模型没用工具、
 * 但输出了 `[PASS]`"这类情况留的兜底，**P2 评估是否移除**。
 *
 * 判据（{@link isPass}）：归一化之后**整条正文就是一个沉默标记**。三条边界都是有理由的：
 *
 * - **必须独占一行**。"我建议不要用 [PASS]" 是一句**建议**，把它当成沉默会让用户看不到
 *   这句话 —— 这是整条规则最危险的方向，所以散文一律不算。
 * - **接受 `[PASS]` / `【PASS】` / `（PASS）`，大小写不敏感，允许首尾空白与零宽字符**。
 *   模型换个括号写法就是在说同一件事；零宽字符是宿主看不见、人眼也看不见的"空白"。
 * - **`[PASSPORT]` 不算**：标记后面必须立刻收尾，不能是更长的词。
 *
 * ## 6. 长度与空文本
 *
 * 空 / 只有空白 → 拒绝（`empty-text`）；超过 {@link MAX_TEXT} → 拒绝（`text-too-long`），
 * **不截断**：截断会悄悄改变用户说的话，而"这句话被改过"没人看得出来。上限与
 * `lib/delivery.js` 的 `TEXT_WARN_LENGTH` 同量级（那里只是投递层的一条告警）。
 *
 * @module dsh-vyra-agent-team/group
 */
import { registerAgentIds, resolveAudience } from './mentions.js'
import { newTaskId } from './ids.js'
import { activityDetailOf, mayWake } from './members/presence.js'
import { appendEvent, readEvents } from './state/events.js'
import { __addTask } from './state/team.js'
import { unsatisfiedDependencies, statusFromTasks } from './tasks.js'
import { RECONCILE_VERDICT, reconcileWork } from './reconcile.js'

/**
 * 一条群消息的长度上限。超过就拒绝而不是截断（见模块注释第 6 节）。
 * @type {number}
 */
export const MAX_TEXT = 20_000

/**
 * 幂等键的长度上限。更长的键当作"没给"（不回放、不去重，但也不报错）。
 * @type {number}
 */
export const MAX_TURN_KEY = 200

/**
 * 名册上最多记多少个幂等键（{@link MAX_SEEN_TURNS} 条之后按 key 的字典序淘汰最旧的）。
 * 这是去重，不是审计日志 —— 审计在事件账本里。
 * @type {number}
 */
export const MAX_SEEN_TURNS = 256

/**
 * 沉默标记（规格 §8.4 的兜底）。`team_post({ pass: true })` 落到这里就是
 * `postToGroup(text = PASS_TOKEN)`。
 *
 * 它**自带一层方括号**，所以 {@link isPass} 比较的是"外壳 + 单词"：`marker` 取它的内芯
 * （去掉首尾方括号），外壳由 `PASS_MARKERS` 给。形式化地把 `[PASS]` 与 `【PASS】` 归到
 * 同一条判据上，而不是把 `[PASS]` 也算成一种"外壳"。
 * @type {string}
 */
export const PASS_TOKEN = '[PASS]'

/** `PASS_TOKEN` 的内芯（`PASS`）：外壳与它分开比较。 */
const PASS_WORD = PASS_TOKEN.slice(1, -1).toLowerCase()

/**
 * `isPass` 认的四种括号写法。大小写不敏感（匹配前先 `toLowerCase`）。
 *
 * 用四种而不是一种：模型写中文时发 `【PASS】`、写口语时发 `（PASS）` 都是"没话说"，
 * 把它们判成散文会让群历史里多出一行"（PASS）"。**不收** `(PASS)` 之类半角圆括号与
 * 不带括号的 `pass`：前者容易出现在正文引用里（`if (pass) {...}`），后者是英语单词。
 * @type {ReadonlyArray<[string, string]>}
 */
const PASS_MARKERS = Object.freeze([
  ['[', ']'],
  ['【', '】'],
  ['（', '）'],
  ['〔', '〕'],
])

/**
 * 认作"空白"的字符：Unicode 空白 + 零宽空格 / 零宽非连接符 / 零宽连接符 / BOM。
 *
 * 零宽字符是**必须**的：宿主消息里偶尔会带它们（复制粘贴、富文本），而它们对人眼是空白。
 * 不忽略它们，模型发出来的 `[PASS]` 就会因为一个零宽字符被当成一句话显示在群里。
 *
 * 用**字符集合**而不是正则：见 {@link isPass} 里关于全局正则 `lastIndex` 的说明。
 * @type {ReadonlySet<string>}
 */
const TRIM_CHARS = new Set([
  ...'\u0009\u000a\u000b\u000c\u000d\u0020\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005'
    + '\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff',
  '\u200b',
  '\u200c',
  '\u200d',
])

/**
 * 一次路由的**稳定**结果码。调用方按码分支，不按文案分支。
 * @type {Readonly<Record<string, string>>}
 */
export const ROUTING = Object.freeze({
  /** 没有 @（或 @ 的全被排除）→ Lead 接（规格 §8.2）。 */
  ADMIN: 'admin-first',
  /** 被 @ 的成员直接接。 */
  MENTION: 'mention',
  /** `@all` / `@所有人`：所有活着的非 Lead 成员。 */
  BROADCAST: 'broadcast',
  /** 有 @ 但一个都没解析到 → 退回 Lead，并且**原因在 `notices` 里**。 */
  FALLBACK: 'fallback',
})

/**
 * {@link onUserMessage} 的拒绝原因码（稳定契约）。
 * @type {Readonly<Record<string, string>>}
 */
export const GROUP_REFUSAL = Object.freeze({
  /** 正文是空的 / 只有空白 / 不是字符串。 */
  EMPTY_TEXT: 'empty-text',
  /** 正文超过 {@link MAX_TEXT}。 */
  TEXT_TOO_LONG: 'text-too-long',
  /**
   * `@` 了一个名册里没有的人。
   *
   * 注意：这**不是**拒绝原因（不回绝整条消息）。既有行为是"回退给 Lead + 一条人话原因"，
   * 那本来就不静默；`@` 认不出来时只在 `notices` 里补一条 `unknown-mention`。
   * 见 {@link findUnknownMention}。
   */
  UNKNOWN_MENTION: 'unknown-mention',
  /** 团队读不出来（不存在 / 坏 JSON / 版本太新）。 */
  TEAM_UNKNOWN: 'team-not-found',
  /** 团队被 halt（`halted` 布尔或 `phase === 'halted'`）。 */
  TEAM_HALTED: 'team-halted',
  /** 团队还在 staging：计划没批准之前不派任何活（规格 §10.5）。 */
  TEAM_STAGED: 'team-staged',
  /** 没有 @ 而 Lead 已经 removed：拒绝，并让用户去 @ 一个成员。 */
  LEAD_REMOVED: 'lead-removed',
  /**
   * 调用方拿不出"这是人类用户发的话"的凭据（I2）。**只有群输入框那一侧**能拿到令牌，
   * Agent 侧的任何代码调进来都会落到这里。
   */
  NO_USER_ORIGIN: 'no-user-origin',
})

/**
 * `notices[*].code` 的取值（给人看的原因，`message` 是一句人话）。
 * @type {Readonly<Record<string, string>>}
 */
export const NOTICE = Object.freeze({
  /** 用户 @ 了一个名册里没有的名字。 */
  UNKNOWN_AGENT: 'unknown-agent',
  /** 用户 @ 了一个 `status === 'removed'` 的成员。 */
  AGENT_REMOVED: 'agent-removed',
  /** 同批里还有别人时，Lead 不再单独接一条活。 */
  LEAD_IS_NOT_A_TARGET: 'lead-is-not-a-target',
  /** 有 @ 但一个都没解析到，改由 Lead 答。 */
  FALLBACK_TO_LEAD: 'fallback-to-lead',
  /** 这条消息没人接（例如团队里一个能答的人都没有）。 */
  NOBODY_ANSWERS: 'nobody-answers',
  /** 团队被 halt。 */
  TEAM_HALTED: 'team-halted',
  /** 团队还在 staging。 */
  TEAM_STAGED: 'team-staged',
  /** Lead 已经 removed。 */
  LEAD_REMOVED: 'lead-removed',
  /** 正文是空的。 */
  EMPTY_TEXT: 'empty-text',
  /** 正文太长。 */
  TEXT_TOO_LONG: 'text-too-long',
  /** 团队读不出来。 */
  TEAM_UNKNOWN: 'team-unknown',
  /** 派单失败（调度器或账本回绝，看 `detail`）。 */
  DISPATCH_FAILED: 'dispatch-failed',
  /** 这条消息被折叠进该成员已有的队列（没有立刻开新的一轮）。 */
  QUEUED: 'queued',
  /**
   * 没有"由用户发出"的凭据：调用方不是群输入框那一侧（I2）。
   */
  NO_USER_ORIGIN: 'no-user-origin',
  /**
   * `@all` 但团队里**没有任何活着的非 Lead 成员**：没有人接。用户应当看到一句说明，
   * 而不是一条"已发送"。
   */
  BROADCAST_EMPTY: 'broadcast-empty',
  /** 这条消息是同一个幂等键的重放（没有第二次派活）。 */
  REPLAYED: 'replayed',
})

/** 一个短语（`Notices` 用）：稳定码 + 一句人话，可选带结构字段。 */
const notice = (code, message, extra = {}) => ({ code, message, ...extra })

/** 普通对象（不是数组、不是 `null`）。 */
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * 一条 work 是否**已经结算**（`done` / `failed` / `stopped` 是账本的三个终态，见
 * `state/db.js` 的 `TERMINAL_WORK_STATUS`）。读不出来按"已结算"处理：宁可多建一条 work，
 * 也不要因为读不出来就把用户的话永远挂在那里。
 *
 * @param {unknown} work
 * @returns {boolean}
 */
const isSettledWork = (work) => work === null || work === undefined
  || ['done', 'failed', 'stopped'].includes(work?.status)

/**
 * 一条工作**是不是真的还占着这个成员** —— 判忙的唯一判据（修正 I1）。
 *
 * 「事情还活着」= 名册上有**一条没结束的任务**指着这条 work，**并且**这条 work 在账上
 * 还没结算。
 *
 * 「没结束」= `pending` / `claimed` / `in_progress` —— 即"`tasks.js` 的 `TRANSITIONS` 里
 * 还有出度的所有状态"。
 *
 * ⚠️ **这套判据比调度器的忙判据宽一档，这是有意的，不是笔误。**
 *
 * | 判据 | 在哪 | 认哪些状态 | 看 work 吗 |
 * |---|---|---|---|
 * | `ownedOpenTask`（调度器 `claimTicket` 第 ④ 步） | `tasks.js` | **只认 `claimed` / `in_progress`** | **不看**，只看 assignee |
 * | {@link workHolds}（群逻辑） | 本模块 | `pending` / `claimed` / `in_progress` | 看：`task.outgoing.workId === work.id` |
 *
 * 于是"任务 `pending`、work `queued`"这一档在调度器眼里**不忙**（它会去挑那条任务），
 * 在群逻辑眼里**忙**。两个答案不一致，是因为两边守的东西不同：群逻辑守 Task 14 §2.4 的
 * 不变量 ②（同一成员同时最多一条未结算 work），所以**只要还挂着一条活的 work 就不再加**；
 * 调度器只守"这个成员现在有没有在跑的一轮"。
 *
 * **下游别指望调度器替它等**：`pending` 这一档拦得住群逻辑，拦不住调度器 ——
 * Task 19/20 若自己建 work，步群逻辑的后尘（判忙要含 `pending`），否则同一成员会拿到两条。
 *
 * ## 为什么不能用"该成员名下有任何非终态 work"
 *
 * 任务可以被推成终态**而不结算 work**（`cancelled` 是规格 §6.2 里唯一的人为结束态，
 * 而取消任务的入口不在本模块）。那种 skew 一旦出现，只要判据是"非终态 work"，该成员就
 * **永久** `busy`：{@link dispatchTo} 不再建 work、{@link onMemberIdle} 不再补 work，排队
 * 任务永远是 `pending`，而每次闲置边都返回 `busy` —— 用户看到的是"已排队"，之后什么都不动。
 *
 * 所以判据的两半都必须满足：
 * - **有任务指着它、且那条任务没结束**：任务进终态（哪怕 work 还 `running`）就不再占人；
 * - **work 没结算**：work 结算了（哪怕任务还在）也不再占人。
 * 任何一半不成立，这条 work 就已经"推不出活来"了，它由 {@link reconcileOrphans} 收掉。
 *
 * ⚠️ 现在只看"这条 work 结算了没有"：用户发言不建任务，所以没有任务可查。
 *
 * @param {object} team - 名册。
 * @param {object} work - 账本上的一条 work。
 * @returns {boolean}
 */
function workHolds(team, work) {
  if (isSettledWork(work)) return false
  const tasks = isRecord(team?.tasks) ? team.tasks : {}
  return Object.values(tasks).some((task) => isRecord(task)
    && OPEN_TASK_STATUS.includes(task.status)
    && isRecord(task.outgoing)
    && task.outgoing.workId === work.id)
}

/**
 * "任务还没结束"的三个状态（与 `tasks.js` 的 `TRANSITIONS` 同源：还有出度的那些）。
 *
 * ⚠️ 比调度器的忙判据（`ownedOpenTask`，只认 `claimed` / `in_progress`）**宽一档**：
 * 这里多认 `pending`。理由见 {@link workHolds}。
 * @type {ReadonlyArray<string>}
 */
const OPEN_TASK_STATUS = Object.freeze(['pending', 'claimed', 'in_progress'])

/** 名册里一条成员记录是不是"能用"。 */
const isAgent = (record) => isRecord(record) && typeof record.id === 'string'

/** 成员还活着（不是 `removed`）。 */
const isAlive = (record) => isAgent(record) && record.status !== 'removed'

/** 成员名（读不出来时退回 id，**绝不**编一个名字）。 */
const nameOf = (record) => (typeof record?.name === 'string' && record.name !== '' ? record.name : record?.id)

/**
 * 队长是否**已经离开**这个团队。
 *
 * **只有** `agents[leadId].status === 'removed'` 才算离开。名册里**没有** Lead 的记录时
 * 不算（见 {@link whoAnswers} 的最后一段：那是 `emptyTeam` 的形状，`leadId` 仍然是
 * admin-first 的落点）。
 *
 * @param {object} team
 * @returns {boolean}
 */
function leadGone(team) {
  const leadId = team?.leadId
  if (typeof leadId !== 'string' || leadId === '') return false
  const record = isRecord(team?.agents) ? team.agents[leadId] : undefined
  return isRecord(record) && record.status === 'removed'
}

/**
 * 判一次沉默（见模块注释第 5 节）。**只作兜底。**
 *
 * **不用全局正则**：带 `g` 标志的正则在 `String#replace` 里会推进 `lastIndex`，同一份
 * 正则被连续调用时第二次可能从半截开始匹配 —— 「第一次判对了、第二次判错」是最难查的
 * 一类 bug（本模块最早一版正是这样，`isPass('[PASS]')` 在整套测试里返回过 `false`）。
 *
 * @param {unknown} text - 成员说的话。
 * @returns {boolean} 整条正文只有一个沉默标记时为 `true`。
 */
export function isPass(text) {
  if (typeof text !== 'string') return false
  // 只需知道两端有多少个"看不见的字符"：逐段剥，剥不动就停（不用 replace + g）。
  let start = 0
  let end = text.length
  while (start < end && TRIM_CHARS.has(text[start])) start += 1
  while (end > start && TRIM_CHARS.has(text[end - 1])) end -= 1
  if (start >= end) return false
  const body = text.slice(start, end).toLowerCase()
  return PASS_MARKERS.some(([open, close]) => body === `${open}${PASS_WORD}${close}`)
}

/**
 * 名册里"能接话的成员"，按 id 升序（顺序稳定，断言与 UI 都可读）。
 *
 * @param {object} team - 名册。
 * @returns {Array<{ id: string, name: string }>}
 */
function liveMembers(team) {
  const agents = isRecord(team?.agents) ? team.agents : {}
  return Object.values(agents)
    .filter(isAlive)
    .map((record) => ({ ...record }))
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
}

/**
 * 名字 → 成员记录。比较方式**与 `mentions.js` 完全一致**：`parseMentions` 不区分大小写，
 * 并且返回**花名册的写法**，所以这里也用大小写不敏感的比较去找它 —— 两边若不一致，
 * 就会出现"解析到了名字、却查不到人"的静默丢消息。
 *
 * @param {object} team - 名册。
 * @param {string} name - `parseMentions` 返回的名字（花名册的写法）。
 * @returns {object | undefined}
 */
function findByName(team, name) {
  if (typeof name !== 'string' || name === '') return undefined
  const wanted = name.trim().toLowerCase()
  const agents = isRecord(team?.agents) ? team.agents : {}
  return Object.values(agents)
    .filter(isAgent)
    .find((record) => typeof record.name === 'string' && record.name.trim().toLowerCase() === wanted)
}

/**
 * 谁该答这句话（规格 §8.2 的 admin-first，加上 §8.3 的广播）。
 *
 * **纯函数**：只读 `team` 与 `mentions`，不碰磁盘、不碰账本。返回的是一个"判定"而不是
 * 一个"人来接话的副作用"，所以它可以在 UI 预览里用（"这句话会叫到谁"）。
 *
 * @param {object} team - 名册（`leadId` + `agents`）。
 * @param {string[]} mentions - 用户 @ 到的**名字**（`mentions.parseMentions` 的返回值）。
 * @param {{ broadcast?: boolean }} [options] - `broadcast: true` 表示这句话还带了
 *   `@all` / `@所有人`（`mentions.mentionsEveryone` 的返回值）。
 * @returns {{
 *   answers: string[],               // 应答者的 agent id，去重、顺序见下
 *   notices: object[],               // 每一个"为什么没叫他"的原因（人话）
 *   ignored: string[],               // 被排除的名字（用户写的顺序）
 *   routing: string,                 // {@link ROUTING} 之一
 *   refusal: string | null,          // {@link GROUP_REFUSAL} 之一，或 null
 *   fallbackReason: string | null,   // 有 @ 但一个都没解析到时为 'nobody-resolved'
 * }}
 *
 /**
 * 原文里有没有"@了一个名册里没有的人"。
 *
 * ## 为什么需要这个宽松扫描
 *
 * `parseMentions` 是**以名册为准**的：它只回报名册里有的名字。于是：
 *
 * | 用户写 | `parseMentions` 回 | 只看它会怎样 |
 * |---|---|---|
 * | `@张三`（名册没有） | `[]` | 被当成"没 @ 谁" → 交给默认 Bot，**用户找错了人还不知道** |
 * | `@Bob2`（名册只有 Bob） | `[]` | 同上 |
 *
 * 所以这里补一眼原文：**只在解析器说"没人被 @"时才用**，避免把 `@Bob @没这人`
 * 这种（解析器已经认出 Bob）误判成整体失败。
 *
 * ## 扫描的边界
 *
 * 这里**不做**行内代码/邮箱的边界判断（那由 `parseMentions` 负责）。宽松扫描的唯一职责
 * 是"解析器什么都没认出来，但原文看起来确实在 @ 人"。宁可偶尔把 `` `@Bob` `` 报成
 * unknown，也不要让 `@张三` 静静交给别人回答 —— 前者用户能立刻发现，后者不能。
 *
 * @param {unknown} text
 * @param {string[]} names - 名册里的名字（作为"认识的"）
 * @returns {string | null} 第一个认不出的名字；没有就 `null`
 */
export function findUnknownMention(text, names) {
  if (typeof text !== 'string' || text === '') return null
  const known = new Set(
    (Array.isArray(names) ? names : [])
      .filter((name) => typeof name === 'string' && name !== '')
      .map((name) => name.toLowerCase()),
  )
  // `@` 后面跟一串非空白、非标点的字符：名字里不会有空格（`@小 王` 那种由 parseMentions 处理）
  //
  // ★ `@` 前必须是**行首或空白**（`(^|\s)@`）。否则「没@谁啊」里的 `谁` 会被当成人名 ——
  //   中文正文里 `@` 常常紧贴前一个字（"发@他一下"），那不是 @ 提及。
  const pattern = /(?:^|\s)@([^\s@,，。！？；：、"'（）()\[\]{}<>《》「」【】]+)/gu
  let match
  while ((match = pattern.exec(text)) !== null) {
    const name = match[1]
    if (name === '' || known.has(name.toLowerCase())) continue
    if (name.toLowerCase() === 'all' || name === '所有人' || name === '全体') continue
    return name
  }
  return null
}

/**
 * 谁回答这句话
 *
 * @example
 * whoAnswers({ leadId: 'a_1', agents: {} }, [])                 // 答 a_1（admin-first）
 * whoAnswers(team, ['Alice'])                                   // 答 Alice
 * whoAnswers(team, ['Nobody'])                                  // 答 Lead + 一条原因
 * whoAnswers(team, [], { broadcast: true })                     // 所有活着的非 Lead 成员
 */
export function whoAnswers(team, mentions, { broadcast = false } = {}) {
  const notices = []
  const ignored = []
  const members = liveMembers(team)
  const lead = team?.agents?.[team?.leadId]
  const leadName = nameOf(lead) ?? 'Lead'

  // —— ② 被 @ 的名字先解析成 id（保序、去重）。
  const requested = []
  const seen = new Set()
  for (const name of Array.isArray(mentions) ? mentions : []) {
    const record = findByName(team, name)
    if (record === undefined) {
      ignored.push(name)
      notices.push(notice(
        NOTICE.UNKNOWN_AGENT,
        `群里没有叫「${name}」的成员：${broadcast ? '它被广播接手了' : `这句话改由「${leadName}」接`}。`,
        { name },
      ))
      continue
    }
    if (record.status === 'removed') {
      ignored.push(name)
      notices.push(notice(
        NOTICE.AGENT_REMOVED,
        `「${name}」已经离队（removed），不再接话：${broadcast ? '它被广播接手了' : '这句话没有派给它'}。`,
        { name, agentId: record.id },
      ))
      continue
    }
    if (seen.has(record.id)) continue
    seen.add(record.id)
    requested.push(record.id)
  }

  // —— ① 广播：所有活着的非 Lead 成员（按 id 升序），再补上被点名但不在广播里的。
  if (broadcast) {
    const answers = members.filter((record) => record.id !== team?.leadId).map((record) => record.id)
    for (const id of requested) {
      if (id === team?.leadId) {
        if (!ignored.includes(leadName)) ignored.push(leadName)
        notices.push(notice(
          NOTICE.LEAD_IS_NOT_A_TARGET,
          `「${leadName}」是队长：广播时它不单独接一条活（它本来就在 admin-first 这一路上）。`,
          { agentId: id },
        ))
        continue
      }
      if (!answers.includes(id)) answers.push(id)
    }
    if (answers.length === 0) {
      // `@all` 但团队里**没有活着的非 Lead 成员**。没有人能接 —— 这是真实输入
      // （刚建好的团队、成员全离队），用户必须看到一句说明，而不是"已发送"。
      // 正确的下一步是走 admin-first 让 Lead 接（见报告 §9 给 Task 17 的那条）。
      notices.push(notice(
        NOTICE.BROADCAST_EMPTY,
        `广播没有送达任何人：团队里没有活着的成员。这句话只有「${leadName}」能看到（它有 admin-first）。`,
        { leadId: team?.leadId ?? null },
      ))
    }

    return {
      answers,
      notices,
      ignored,
      routing: answers.length === 0 ? ROUTING.ADMIN : ROUTING.BROADCAST,
      refusal: null,
      fallbackReason: null,
    }
  }

  // —— ② 有 @：**被 @ 的每一个人都答**，Lead 也不例外。
  //
  //   ★ 用户 2026-12-04：`@架构师 @Lead 现在手上有什么活？` 只有第一个（架构师）回话。
  //     旧规则是"Lead 和别人一起被 @ 时让位"（它自称在 admin-first 这条路上），可用户
  //     **明确点名**了它 —— 那就不该沉默。`@Lead` 单独出现时本来就答，混在别人中间
  //     反而被吞掉，是最违反直觉的一种。
  //
  //   admin-first（不 @ 任何人时由 Lead 接）不变；变的只有"点名了就得到"。
  const others = requested.filter((id) => id !== team?.leadId)
  if (others.length > 0) {
    const answers = []
    for (const id of requested) {
      // 保序：用户写的顺序就是回答顺序（`team_ask` 的既有约定）。
      if (!answers.includes(id)) answers.push(id)
    }
    return { answers, notices, ignored, routing: ROUTING.MENTION, refusal: null, fallbackReason: null }
  }
  // 只 @ 了 Lead：这就是 admin-first 的正路，不是"被排除"。
  //
  // ⚠️ 这里的 `notices` **不是空的**：`@Lead @Carol`（Carol 已离队）走到这里时，
  // `requested` 只剩 Lead，但上面已经为 Carol 记过一条 `agent-removed`。那一条**必须**
  // 带出去 —— 否则用户以为"我 @ 了两个人"，而实际只叫到了一个，且没人告诉他为什么。
  if (requested.includes(team?.leadId)) {
    return { answers: [team.leadId], notices, ignored, routing: ROUTING.MENTION, refusal: null, fallbackReason: null }
  }


  // —— ③ 一个应答者都没有：Lead 接；Lead 已经离开就拒绝。
  //
  //    **判据是"离开"而不是"名册里有它"**：`emptyTeam` 造出来的团队 `leadId` 有值、`agents`
  //    是空的（Lead 的记录要由调用方随后加），任务书 Step 1 的第一条正是这个形状
  //    —— `whoAnswers({ leadId: 'a_lead', agents: {} }, [])` 必须答 `a_lead`。
  //    只有 `<leadId>.status === 'removed'` 才算"离开"，那时派活一定会失败，
  //    所以要拒绝并说清楚（不制造"消息没人收"）。
  const nobodyResolved = Array.isArray(mentions) && mentions.length > 0
  if (leadGone(team)) {
    notices.push(notice(
      NOTICE.LEAD_REMOVED,
      `队长「${nameOf(lead) ?? team.leadId}」已经离队，这句话没有人接：请 @ 一个还活着的成员。`,
      { leadId: team?.leadId ?? null },
    ))
    notices.push(notice(NOTICE.NOBODY_ANSWERS, '这句话没有被任何人接走。'))
    return {
      answers: [],
      notices,
      ignored,
      routing: ROUTING.ADMIN,
      refusal: GROUP_REFUSAL.LEAD_REMOVED,
      fallbackReason: nobodyResolved ? 'nobody-resolved' : null,
    }
  }
  if (typeof team?.leadId === 'string' && team.leadId !== '') {
    if (nobodyResolved) {
      notices.push(notice(
        NOTICE.FALLBACK_TO_LEAD,
        `这条消息里被 @ 的人都不在名册上，已改由「${leadName}」接。`,
        { leadId: team.leadId },
      ))
    }
    return {
      answers: [team.leadId],
      notices,
      ignored,
      routing: nobodyResolved ? ROUTING.FALLBACK : ROUTING.ADMIN,
      refusal: null,
      fallbackReason: nobodyResolved ? 'nobody-resolved' : null,
    }
  }

  // 连 `leadId` 都没有：名册坏了，没有一个可以派活的对象。
  notices.push(notice(NOTICE.NOBODY_ANSWERS, '这个团队没有队长（leadId 为空），这句话没有被任何人接走。'))
  return {
    answers: [],
    notices,
    ignored,
    routing: ROUTING.ADMIN,
    refusal: GROUP_REFUSAL.LEAD_REMOVED,
    fallbackReason: nobodyResolved ? 'nobody-resolved' : null,
  }
}

// ---------------------------------------------------------------------------
// rt
// ---------------------------------------------------------------------------

/**
 * 群模块用到的安装面（给 Task 18 装配，也给学生 Task 17/19/20 的调用契约）。
 *
 * 与调度器的 `rt` 是**同一个对象**（装配层只造一个 `rt`）：本模块用到的键都是那边已经
 * 要求的，没有新增必需项。
 *
 * @typedef {object} GroupRuntime
 * @property {string} [root] 数据根目录（事件账本要用）。
 * @property {() => Promise<string>|string} [dataRoot] `root` 的异步版本。
 * @property {() => Promise<object>|object} db 账本（`state/db.js` 的 `openDb` 结果）。
 * @property {(teamId: string) => Promise<object>} readTeam 名册读。
 * @property {(teamId: string, fn: (team: object) => unknown) => Promise<unknown>} mutateTeam
 *   **唯一的写入口**。
 * @property {object} [agents] 宿主 `ctx.agents`（只经 `activityDetailOf` / `mayWake` 读）。
 * @property {object} [scheduler] 调度器（`createScheduler(rt)` 的返回值）。
 *   没有它也能用（只建 work，不叫醒），但会少一次 `kickAgent`，见 {@link onUserMessage}。
 * @property {(message: string) => void} [warn] 告警落点。
 * @property {() => number} [now] 时钟（测试接缝）。
 * @property {(rt: object, request: object) => Promise<object>} [__deliver] 投递接缝
 *   （**只在给排队任务补 work 时**可能用到；`postToGroup` 一次都不碰它）。
 */

/**
 * 数据根目录。与调度器的 `dataRootOf` 同一个判据（`root` 优先，其次 `dataRoot()`），
 * 不知道时返回 `''` —— 不猜一个目录。
 * @returns {Promise<string>}
 */
async function dataRootOf(rt) {
  if (typeof rt?.root === 'string' && rt.root !== '') return rt.root
  if (typeof rt?.dataRoot === 'function') {
    try {
      const root = await rt.dataRoot()
      if (typeof root === 'string') return root
    } catch {
      // 读不出根目录：事件不写（见 `noteEvent`），但派活照常。
    }
  }
  return ''
}

/** 账本。读不出来返回 `null`。 */
async function ledgerOf(rt) {
  try {
    const db = typeof rt?.db === 'function' ? await rt.db() : rt?.db
    // 判据是"对象或函数"，与调度器 `ledgerOf` 逐字一致：Cordis 的服务可能是可调用对象，
    // 把它判成"没有账本"会让派活整条路静默失败。
    return db !== null && (typeof db === 'object' || typeof db === 'function') ? db : null
  } catch {
    return null
  }
}

/** 时钟。 */
function nowOf(rt) {
  const value = typeof rt?.now === 'function' ? rt.now() : Date.now()
  return typeof value === 'number' && Number.isFinite(value) ? value : Date.now()
}

/** 告警（缺省静默：群里每个动作都告警会刷屏，装配层应接日志）。 */
function warn(rtt, message) {
  if (typeof rtt?.warn === 'function') rtt.warn(`agent-team: ${message}`)
}

/**
 * 记一条运行日志（`rt.log` 缺失时静默）。
 *
 * 群聊是用户唯一能看见的通道，所以这里打点最密：**收到什么、判给谁、有没有排队、
 * 为什么被拒**。用户报"发了没回复"时，这四行就能定位到具体是哪一步断的。
 *
 * @param {object} rt
 * @param {'error'|'warn'|'info'|'debug'} level
 * @param {string} event
 * @param {object} [context]
 */
function logAt(rt, level, event, context) {
  try {
    if (rt?.log && typeof rt.log.log === 'function') rt.log.log(level, event, context)
  } catch {
    // 日志失败不影响群聊。
  }
}

/**
 * 写一条事件。**失败不打断业务**：账本是历史，名册才是真相（`state/events.js` §2b）。
 * 根目录不知道时也跳过 —— 不猜路径。
 *
 * @param {GroupRuntime} rt
 * @param {string} teamId
 * @param {Record<string, unknown>} event
 * @returns {Promise<boolean>} 是否写成功（失败时调用方可以把它记进 `warnings`）。
 */
async function noteEvent(rt, teamId, event) {
  const root = await dataRootOf(rt)
  if (root === '') {
    warn(rt, `不知道数据根目录，事件未写：${JSON.stringify(event)}`)
    return false
  }
  try {
    await appendEvent(root, teamId, { t: nowOf(rt), ...event })
    return true
  } catch (error) {
    warn(rt, `写事件失败（不影响业务）：${String(error?.message ?? error)}`)
    return false
  }
}

// ---------------------------------------------------------------------------
// 拒绝 / 结果形状
// ---------------------------------------------------------------------------

/**
 * 一次 {@link onUserMessage} 的结果。**判别式对象**：正常分支不用异常表达。
 *
 * @typedef {object} UserMessageResult
 * @property {boolean} ok
 * @property {string} reason `'ok'`，或 {@link GROUP_REFUSAL} 之一
 * @property {string[]} answeredBy 应答者的 agent id（去重、顺序稳定）
 * @property {number} broadcast 这句话是不是广播（`1` / `0`；与 `mentions` 的 `everyone` 同源）
 * @property {string} routing {@link ROUTING} 之一
 * @property {object[]} notices 给人看的原因（{@link NOTICE} 的码 + 一句人话）
 * @property {Record<string, number>} queued 每个成员"排队"了几条（= 没立刻开新轮的条数）
 * @property {Record<string, string>} workIds 每个成员对应的 work id（排队时为 `null`→键不存在）
 * @property {Record<string, string>} taskIds 每个成员对应的任务 id
 */

/** 一个拒绝结果。 */
function refused(reason, notices) {
  return {
    ok: false,
    reason,
    answeredBy: [],
    broadcast: 0,
    routing: ROUTING.ADMIN,
    notices,
    queued: {},
    workIds: {},
    taskIds: {},
  }
}

/**
 * 团队为什么现在不能接一条新指令（`null` = 可以）。**纯函数**，只读名册。
 *
 * @param {object} team - 名册。
 * @returns {{ reason: string, notice: object } | null}
 */
function teamRefusal(team) {
  if (team?.halted === true || team?.phase === 'halted') {
    const why = typeof team?.haltReason === 'string' && team.haltReason !== '' ? `原因：${team.haltReason}` : '没有给出原因'
    return {
      reason: GROUP_REFUSAL.TEAM_HALTED,
      notice: notice(NOTICE.TEAM_HALTED, `团队已停止（halted），不接受新的指令。${why}`, { haltReason: team?.haltReason ?? null }),
    }
  }
  if (team?.phase === 'staged') {
    return {
      reason: GROUP_REFUSAL.TEAM_STAGED,
      notice: notice(NOTICE.TEAM_STAGED, '团队还在计划审阅阶段（staged）：计划被批准之前，群里说的话不会派给任何成员。'),
    }
  }
  return null
}

/** 文本的合法性判定（空 / 超长）。**不截断**。 */
function textRefusal(text) {
  if (typeof text !== 'string') {
    return {
      reason: GROUP_REFUSAL.EMPTY_TEXT,
      notice: notice(NOTICE.EMPTY_TEXT, '这条消息不是一段文字，已经忽略。'),
    }
  }
  if (text.trim() === '') {
    return {
      reason: GROUP_REFUSAL.EMPTY_TEXT,
      notice: notice(NOTICE.EMPTY_TEXT, '这条消息是空的（或只有空白），没有派给任何人。'),
    }
  }
  if (text.length > MAX_TEXT) {
    return {
      reason: GROUP_REFUSAL.TEXT_TOO_LONG,
      notice: notice(
        NOTICE.TEXT_TOO_LONG,
        `这条消息有 ${text.length} 个字符，超过了 ${MAX_TEXT} 的上限。请拆成几条发：截断会悄悄改变你说的话。`,
        { length: text.length, max: MAX_TEXT },
      ),
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// 派活
// ---------------------------------------------------------------------------

/**
 * 这条 work 现在还能不能算"未结算"。读不出来时按**已结算**处理（保守方向：
 * 宁可多建一条 work，也不要因为读不出来就把用户的话永远挂在那里）。
 * @returns {Promise<boolean>}
 */
function isSettled(work) {
  return isSettledWork(work)
}

/** 任务的终态集合（`tasks.js` 的 `TRANSITIONS` 里出度为空的三个）。 */
const FINAL_TASK_STATUS = Object.freeze(['completed', 'failed', 'cancelled'])

/**
 * 群派活的 `dispatchedBy` 哨兵：`null`。
 *
 * ## 为什么是 `null`，不是 `'user'`（审查 M4 的建议**没有**采纳）
 *
 * `tasks.js` 的 `isAgentId` 是 `typeof value === 'string' && value !== ''` —— 它**不是**
 * "形状像 `a_<8hex>`"，而是"非空字符串"。于是写 `'user'` 会让它被当成一个**真的 Agent
 * id**：`wouldCycle` 会把 `fromAgentId = 'user'` 拿去走链，`user → 成员` 这条边就进了环
 * 检测，群派活会以 `reason: 'cycle'` 被**拒绝**（本任务的第一版就踩了：真调度器用例立刻
 * 失败在 `{"reason":"cycle","fromAgentId":"user"}`）。所以 `null` 是唯一安全的值。
 *
 * ## 代价（也是 M4 要的那个说明）
 *
 * **群派活不产生派活边，`wouldCycle` 对群派活完全无感。** A →（群）→ B →（工具 `team_ask`）
 * → A 这种活锁，只有在 B 用工具把活派回去、且工具层如实传 `byAgentId` 时才拦得住；
 * "用户 → 成员"这一段本来就是**根**，它不可能是某条 Agent 链条的下一跳。
 * 用户是人，不是 Agent —— 这一点由 `payload.by === 'user'` 与 `dispatch` 事件的 `from`
 * 记录，**不**由 `dispatchedBy` 记录。
 *
 * @type {null}
 */
const USER_SENTINEL = null

/**
 * **把账本和名册对齐**：把"推不出活来"的 work 收掉（修正 I1 的第二半）。
 *
 * 一条 work 推不出活来，只有两种形状：
 *
 * | 形状 | 怎么会发生 | 收成 |
 * |---|---|---|
 * | 任务已终态（`completed`/`failed`/`cancelled`），work 还 `running`/`queued` | 取消任务、或结算任务的那条路没结算 work | `stopped`（"这条活已经结束了"） |
 * | 任务还在（或已消失），work 早已结算 | 投递层或对账先结了 work | 什么都不做（work 已经是终态） |
 *
 * 不收的话，`running` 的孤儿 work 会永久占住一个成员的 `claimReady` 规则 4，并且让
 * {@link workHolds} 之外的任何"非终态即忙碌"判据把该成员永久锁死 —— 那正是审查 I1 复现的
 * 形状（连跑 5 轮闲置边、5 条任务全 `pending`、一条 `running` 的 work 永远没人收）。
 *
 * **只收自己名下的**（`work.to === agentId`）：别人的 work 由别人在它自己那条闲置边上收，
 * 本函数不越界。
 *
 * @param {object} db 账本。
 * @param {string} teamId
 * @param {object} team 名册（调用方刚读到的那份）。
 * @param {string} agentId
 * @returns {Promise<{ settled: string[], detail: string }>} 收了哪些 work。
 */
/**
 * 收掉"用户已经看到回答、却没有 `team_update` 收尾"的任务。
 *
 * 2026-12-05 起**主对话与真任务都收**：真机证明派出去的活同样会"说了话但没上报"，
 * 而后果更严重（名额被永久占住，Bot 再也不接新活）。判据三条同时成立：
 *
 *   1. 任务 `in_progress`，且有对应的 work；
 *   2. work 只在 `running`（已被领走、投递过），信箱已空（没有下一轮要跑）；
 *   3. 这个成员**在这个团队里发过言**（账本里有 `group` 事件，且时间不早于任务创建）。
 *
 * 三条都成立时：work → `done`、任务 → `completed`（结果的 summary 用它的最后一句发言）。
 * 任何一步失败都**不抛** —— 收尾失败不该让闲置边挂掉；下一轮还会再试。
 *
 * @param {object} db
 * @param {object} rt
 * @param {string} teamId
 * @param {object} team 名册（会被就地修改）
 * @param {string} agentId
 * @returns {Promise<string[]>} 被收掉的任务 id
 */
async function settleAnsweredChatTasks(db, rt, teamId, team, agentId) {
  if (typeof db?.getWork !== 'function' || typeof db?.settleWork !== 'function') return []
  const tasks = isRecord(team?.tasks) ? team.tasks : {}
  const done = []
  for (const task of Object.values(tasks)) {
    if (!isRecord(task) || task.assignee !== agentId) continue
    /**
     * ★ 主对话**和真任务**都要收（2026-12-05 真机复现）。
     *
     * 原来这里只认 `kind === 'chat'`，理由是"派出去的活有明确产出，不能靠猜"。真机证明了
     * 这个假设不成立：三个工人被派活、各自在群里发了「我是工人。」（任务的全部产出），
     * 但**都没有调 `team_update`** —— 它们的 work 永远 `running`、任务永远 `in_progress`，
     * 并发名额被永久占住。用户看到的是"派出去的活永远不结束，Bot 再也不接新活"。
     *
     * 收尾判据没有放宽，反而更严：**必须在这个团队里发过言、且信箱已空**。
     * 一个从没说过话的任务不会被收（那是"还在跑"）；信箱里还有下一轮也不会被收。
     *
     * 结果用它的最后一句发言——那正是用户已经看到的那句，不是我编的。
     */
    if (task.status !== 'in_progress') continue
    const workId = isRecord(task.outgoing) && typeof task.outgoing.workId === 'string' ? task.outgoing.workId : null
    if (workId === null) continue
    let work
    try {
      work = await db.getWork(workId)
    } catch {
      continue
    }
    if (work === null || work.status !== 'running') continue
    let pending = []
    try {
      pending = typeof db.pendingInbox === 'function' ? await db.pendingInbox(workId) : []
    } catch {
      continue
    }
    if (pending.length > 0) continue
    /**
     * 判据是"信箱空 + 发过言"，**不用时间比**（2026-12-05 的取舍）。
     *
     * 试过"发言必须晚于最后一次投递"，两个方向都不成立：
     * - 投递与发言常常落在**同一毫秒**（`>=` 会把"投递前那一句"也算进去）；
     * - 改成 `>` 之后同毫秒的组合**永远收不掉** —— 那让整条修复失效。
     *
     * 真正要防的是"先说一句开始干活、然后继续调工具"。这个场景里模型**还会再发言**
     * （工具结果回来之后），所以"最后一次发言"仍是它真正说完的那句 —— 不需要时间护栏。
     * 信箱非空时也照样不收（下一轮还没跑）。
     */
    const said = await lastGroupLineOf(rt, teamId, agentId, task.createdAt)
    if (said === null) continue
    const at = nowOf(rt)
    try {
      await db.settleWork(workId, { status: 'done', summary: said })
    } catch {
      continue
    }
    task.status = 'completed'
    task.result = { summary: said, at, by: agentId, autoSettled: true }
    task.attemptId = null
    task.updatedAt = at
    // ★ 收尾之后成员状态要跟着回落（用户 2026-12-04：架构师没活却报"正在干活"）。
    //   主对话是最常见的一条"模型只 team_post、不 team_update"的路 —— 这一支不写，
    //   那个成员的 `status` 就永远停在派单时写下的 `working`。
    //   按名下任务回算（并发 > 1 时可能还有别的活在跑），与 `team_update` 的收尾同一个判据。
    const record = isRecord(team?.agents?.[agentId]) ? team.agents[agentId] : undefined
    if (record !== undefined && record.status !== 'removed') {
      const next = statusFromTasks(team, agentId)
      if (record.status !== next) team.agents[agentId] = { ...record, status: next }
    }
    done.push(task.id)
  }
  return done
}

/**
 * 这个成员在团队里**最近一句**发言（时间不早于 `since`）；没有就 `null`。
 *
 * 读的是事件账本 —— 群发言是用户唯一看得见的东西，它也是"这一轮答完了"的证据。
 *
 * @param {string} teamId
 * @param {string} agentId
 * @param {number} since
 * @returns {Promise<string | null>}
 */
async function lastGroupLineOf(rt, teamId, agentId, since) {
  try {
    const root = typeof rt?.root === 'string' ? rt.root : ''
    if (root === '') return null
    const events = await readEvents(root, teamId)
    const last = [...events].reverse().find((event) =>
      event?.kind === 'group' && event?.by === agentId && (typeof since !== 'number' || event?.t >= since))
    const text = last === undefined ? '' : String(last.text ?? '').trim()
    return text === '' ? null : text
  } catch {
    return null
  }
}

async function reconcileOrphans(db, teamId, team, agentId) {
  const settled = []
  if (typeof db.settleWork !== 'function' || typeof db.listOpenWorks !== 'function') {
    return { settled, detail: '账本没有 listOpenWorks / settleWork，跳过对账' }
  }
  const open = await db.listOpenWorks(teamId)
  const tasks = isRecord(team?.tasks) ? team.tasks : {}
  for (const work of open) {
    if (work.to !== agentId || isSettledWork(work)) continue
    if (workHolds(team, work)) continue
    // 找出这条 work 指向的任务（没有就是彻底孤儿）。
    const owner = Object.values(tasks).find((task) => isRecord(task)
      && isRecord(task.outgoing) && task.outgoing.workId === work.id)
    const why = owner === undefined
      ? '没有任务指着它'
      : (FINAL_TASK_STATUS.includes(owner.status)
        ? `任务 ${owner.id} 已经是 ${owner.status}`
        : `任务 ${owner.id} 是 ${owner.status}，不该由 work 占位`)
    try {
      await db.settleWork(work.id, { status: 'stopped', summary: `对账：${why}，这条 work 推不出活来了` })
      settled.push(work.id)
    } catch (error) {
      settled.push(`${work.id}:failed:${String(error?.message ?? error)}`)
    }
  }
  return { settled, detail: settled.length === 0 ? '' : `收了 ${settled.length} 条孤儿 work` }
}

/**
 * 重启对账的**第二条**路：work 还"活着"（有任务指着它），但账上可能卡在一个假象里。
 *
 * `reconcileOrphans` 只收"推不出活来"的孤儿；它**不看时间戳**，所以「投递了但模型从没
 * 读到」这一类它完全不知道 —— 那条 work 会永远 `running`，成员的名额被它永久占住。
 *
 * 这里按规格 §5.3 的三条判据逐条处置（实现在 `lib/reconcile.js`，纯函数、可单测）：
 *
 * | 账上 | 判 | 动作 |
 * |---|---|---|
 * | `acked_at` 有 + 会话活着 | `adopt_live` | **不动**（它真的在读/在跑） |
 * | `acked_at` 有 + 会话没了/问不出 | `needs_verification` | 判失败，把名额还回来 |
 * | `delivered_at` 有、`acked_at` 无 | `needs_verification` | **不重投**，只留痕 |
 * | `claimed_at` 有、`delivered_at` 无 | `requeue` | 退回队列（这条信从没到过宿主） |
 *
 * ## 为什么只处理"有任务指着它、且任务还在跑"的那几条
 *
 * 已经结算的 work 由 `settleWork` 的幂等兜住；推不出活来的由 `reconcileOrphans` 收掉。
 * 这里补的是中间那一档 —— 任务仍是 `in_progress`、work 仍是 `running`，但投递那一环
 * 从来没成立。**只有这一档需要判**，也只该由这里判。
 *
 * @param {object} db - 账本。
 * @param {string} teamId
 * @param {object} team - 名册（用来找任务的 `sessionId` 与状态）。
 * @param {string} agentId
 * @param {object} rt - 只为读活体会话（`rt.agents.get`）。
 * @returns {Promise<{ adopted: string[], requeued: string[], flagged: string[], detail: string }>}
 */
async function reconcileDeliveries(db, teamId, team, agentId, rt) {
  const adopted = []
  const requeued = []
  const flagged = []
  if (typeof db.listOpenWorks !== 'function' || typeof db.__inboxRows !== 'function') {
    return { adopted, requeued, flagged, detail: '账本没有 listOpenWorks / __inboxRows，跳过投递对账' }
  }
  let open = []
  try {
    open = await db.listOpenWorks(teamId)
  } catch (error) {
    return { adopted, requeued, flagged, detail: `读 openWorks 失败：${String(error?.message ?? error)}` }
  }
  const tasks = isRecord(team?.tasks) ? team.tasks : {}

  for (const work of open) {
    if (!isRecord(work) || work.to !== agentId || isSettledWork(work)) continue
    // 只处理"任务还在跑"的那一档：别的一律交给 reconcileOrphans 或 settleWork。
    const owner = Object.values(tasks).find((task) => isRecord(task)
      && isRecord(task.outgoing) && task.outgoing.workId === work.id)
    if (owner === undefined || !['claimed', 'in_progress'].includes(owner.status)) continue

    let rows = []
    try {
      rows = db.__inboxRows(work.id)
    } catch {
      continue
    }
    const verdict = reconcileWork({
      work,
      inboxRows: rows,
      sessionId: typeof owner.sessionId === 'string' ? owner.sessionId : null,
      // "问不出来"必须与"不在"区分开：`activityDetailOf` 的 `absent` 才是明确的"这一条会话没了"。
      liveOf: (sessionId) => {
        const live = typeof rt?.agents?.get === 'function' ? rt.agents.get(sessionId) : undefined
        return live ?? null
      },
    })

    if (verdict.verdict === RECONCILE_VERDICT.ADOPT_LIVE) {
      adopted.push(work.id)
      continue
    }
    if (verdict.verdict === RECONCILE_VERDICT.REQUEUE) {
      try {
        if (typeof db.yieldWork === 'function') await db.yieldWork(work.id, 'queued')
        requeued.push(work.id)
      } catch {
        flagged.push(work.id)
      }
      continue
    }
    if (verdict.verdict === RECONCILE_VERDICT.NEEDS_VERIFICATION) flagged.push(work.id)
  }

  const bits = []
  if (adopted.length > 0) bits.push(`接管 ${adopted.length} 条仍在跑的活`)
  if (requeued.length > 0) bits.push(`退回队列 ${requeued.length} 条（投递从没成立）`)
  if (flagged.length > 0) bits.push(`待核实 ${flagged.length} 条（投递成立、入模未证实，不重投）`)
  return { adopted, requeued, flagged, detail: bits.join('；') }
}

/**
 * 给一个应答者建一条任务；必要时同时建一条 work。
 *
 * ## 为什么建 work 在 `mutateTeam` 的**回调里**
 *
 * 这不是风格问题，是"静默卡死"的唯一有效防线。调度器
 * （`scheduler.js` `claimTicket` 第 ⑤ 步）**不派没有 work 的任务**；它在**同一个团队锁里**
 * 判"这个成员手上有没有可派的任务"。如果建 work 与"把 workId 挂回任务"被拆成两次落盘，
 * 中间那个窗口里就存在一条**没有任何 work 指向、却有可派任务**的成员：调度器这时会去派
 * 排队的那条（`pickTask` 按 id 升序拿到先建的那条任务），把这一代**消耗掉并回滚**
 * （`blockedBy: 'no-work'`）。窗口有几十毫秒，只在机器负载上来时才踩到 —— 本任务的
 * 集成用例在全量跑里每隔几次就踩一次，单跑却必然通过。
 *
 * 所以：**一次 `mutateTeam` 里既落任务、又调 `createWork`、又把 `outgoing.workId` 写进任务**。
 * `mutateTeam` 的回调允许返回 promise，而调度器的 `claimTicket` 自己也是 `mutateTeam` ——
 * 两者抢的是**同一把**团队锁（`withTeamLock`），所以它绝不可能看见那个中间态。
 *
 * 代价（照实写在这里）：账本写入了但名册这次落盘失败时，会留下一条没有任务指向的
 * `queued` work。它不会被无限重派（`claimReady` 会领它、投出去、然后因为任务不存在而
 * 无处结算 —— 交对账），而**不这么做**的代价是随机地把用户的活静默吃掉。两害相权取
 * 前者：宁可留下一条能被看见的孤儿 work，也不能在某个负载下丢一句话。
 *
 * ## 顺序（与 Task 14 §2.4 的两条不变量一一对应）
 *
 * 1. **先看这个成员有没有未结算 work** —— 有就只建任务（排队）。
 * 2. 一次 `mutateTeam`：落任务 → 建 work → 挂 `outgoing.workId`。
 * 3. `kickAgent` **不 await**（Task 14 §8 第 5 条：它是 fire-and-forget）。
 *
 * 名册的 `agent.status` 在这里**不写 `working`**：它是"它现在在不在跑"的持久视图，而
 * "它开始跑了"是调度器把 work 领走那一刻的事（Task 14 的 `claimTicket`）。提前写会让面板
 * 在活还没投出去时就亮"工作中"。
 *
 * @returns {Promise<{ ok: boolean, taskId: string | null, workId: string | null, queued: boolean, detail?: string }>}
 */
async function dispatchTo(rt, teamId, agentId, text, notices) {
  const db = await ledgerOf(rt)
  if (db === null) {
    return { ok: false, taskId: null, workId: null, queued: false, detail: '账本不可用（rt.db 没有给出账本）' }
  }

  // ① 一次落盘：对账 → 判忙 → 落任务 → （不忙时）建 work + 挂 `outgoing`。
  //
  //    判忙与建 work 必须在**同一个团队锁**里（修正）：在锁外判忙、锁内建 work 的话，两次
  //    之间调度器可能刚好把上一代领走，于是"不忙"这个结论过期，而锁内又没再确认 ——
  //    `claimReady` 规则 4 会挡住第二条，那条 work 就成了没人收的孤儿。锁内判、锁内建，
  //    结论与动作之间没有窗口。
  const taskId = newTaskId()
  // 这个成员名下已有几条开放的主对话（`kind: 'chat'`、未终态）。
  //
  // ★ 主对话共用一条会话，所以并发上限对它**只能是 1**（用户 2026-12-04：日常对话不要
  //   每次都新建会话）。以前判忙用的是 work 级的口径 —— 一条 work 结算了就算"不忙"，于是
  //   用户连发两句话会投两次、模型同时看见两条指令（真机 e2e 复现过）。判据换成"名下还有
  //   没答完的主对话就排队"，队列里那两句按顺序、在同一条会话里一句一句被答。
  const openChatsIn = (team) => (isRecord(team?.tasks) ? Object.values(team.tasks) : [])
    .filter((task) => isRecord(task) && task.assignee === agentId && task.kind === 'chat'
      && (task.status === 'pending' || task.status === 'claimed' || task.status === 'in_progress'))
    .length
  let workId = null
  let gone = false
  let queued = false
  try {
    await rt.mutateTeam(teamId, async (team) => {
      if (!isRecord(team?.agents?.[agentId]) || team.agents[agentId].status === 'removed') {
        gone = true
        throw Object.assign(new Error(`成员 ${agentId} 在派活之前已经离队`), { code: 'agent-gone' })
      }
      /**
       * ★ 用户再说一次话，就解开 `tool-loop` 熔断（2026-12-10 真机修复）。
       *
       * ## 那个自锁
       *
       * 熔断（`member.js` 的 tool-loop-breaker）会把成员标成 `blocked`。而
       * `claimTicket` 的第一道闸就是"`blocked` 一律不派活"，自动解除却要求
       * "这个成员又健康地跑完一轮"（`shouldClearBlock`）。于是：
       *
       *     blocked → 不派活 → 跑不了一轮 → 解除条件永不满足 → 永久 blocked
       *
       * 真机后果：昨天一次 `team_update` 熔断把 Lead 标 blocked，之后**所有** `@Lead`
       * 都被判"排队"，用户等了 24249 秒没有任何回应 —— 而且那个 `team_update` 的
       * 契约问题当天就修掉了（0.2.3），这个标记却还在，等于修复发不出去。
       *
       * ## 为什么是"用户发话"这个时点
       *
       * `tool-loop` 与"没配 key / 余额不足"不同：它不是用户去设置里改点什么才能解决的
       * 事，而是**这一次的调用卡住了**。用户再次对它说话，本身就是"再试一次"的意图 ——
       * 和 `NEEDS_USER` 那类必须让用户确认的情况不是一回事。
       *
       * 所以这里只解 `by === 'tool-loop-breaker'` 的那一种；其他 `blocked`（凭据/模型/
       * 余额）仍然拦住，等用户真正修好。
       */
      const blockedNow = isRecord(team.agents[agentId].blocked) ? team.agents[agentId].blocked : null
      if (blockedNow !== null && blockedNow.by === 'tool-loop-breaker') {
        const next = { ...team.agents[agentId] }
        delete next.blocked
        team.agents[agentId] = next
        logAt(rt, 'info', 'block.cleared-by-message', {
          team: teamId,
          agent: agentId,
          reason: String(blockedNow.reason ?? ''),
          since: blockedNow.at ?? null,
        })
      }
      // 先把推不出活来的 work 收掉，否则它会把这个成员永久占住（I1）。
      const reconciled = await reconcileOrphans(db, teamId, team, agentId)
      if (reconciled.settled.length > 0) {
        warn(rt, `对账：${teamId}/${agentId} 收了 ${reconciled.settled.join(', ')}（${reconciled.detail}）`)
      }
      // ★ 用户发言不是「任务」，但**仍然要有一条记录**。
      //
      //   原型把这件事分清了（`taskRow` 里的 `t.kind === 'chat'`）：
      //   - `kind: 'chat'` → 主对话，显示成「主对话（不 @ 时进来）」；
      //   - 其余 → Bot 自己 delegate 出来的**真任务**。
      //
      //   调度器只能派"挂着任务的 work"（`claimReady` 的规则），所以这条记录必须存在；
      //   但它**不是派活**，界面上要能一眼分开。
      const added = __addTask(team, {
        id: taskId,
        subject: text,
        assignee: agentId,
        dispatchedBy: USER_SENTINEL,
      })
      if (added.ok !== true) throw Object.assign(new Error(`__addTask 拒绝：${added.reason}`), { code: added.reason })
      // 标记来源。**不在 `newTask` 里加**：那会改掉快照里任务的固定字段集
      // （`test/snapshot.test.mjs` 的「完整形状」与 `KEY_FIELDS` 都钉着它）。
      // 名册允许额外字段，这里补一个就够。
      team.tasks[taskId].kind = 'chat'
      // 这条刚建出来的主对话本身也算一条（它总要被派出去）—— 所以判据是"> 1"。
      if (openChatsIn(team) > 1) {
        queued = true
        return
      }
      const open = typeof db.listOpenWorks === 'function' ? await db.listOpenWorks(teamId) : []
      if (open.some((work) => work.to === agentId && workHolds(team, work))) {
        queued = true
        return
      }
      workId = await db.createWork({
        teamId,
        kind: 'group_post',
        from: 'user',
        to: agentId,
        priority: 0,
        payload: { text, taskId, by: 'user', origin: 'group' },
      })
      team.tasks[taskId].outgoing = { workId }
    })
  } catch (error) {
    const detail = String(error?.message ?? error)
    if (!gone) {
      notices.push(notice(NOTICE.DISPATCH_FAILED, `把这句话发给「${agentId}」时写名册失败：${detail}`, { agentId }))
    }
    if (workId !== null && typeof db.settleWork === 'function') {
      // 账上有、名册没落盘：把这条 work 收掉，别留一条没人能结算的活。
      try {
        await db.settleWork(workId, { status: 'stopped', summary: `派活失败：${detail}` })
      } catch {
        // 连结算都失败：留给对账（它看得见 work 没有对应的任务）。
      }
    }
    return { ok: false, taskId: gone ? null : taskId, workId: null, queued: false, detail }
  }

  // ② 排队：该成员手上还有一条**真的占着它**的 work，任务留着，等下一轮闲置。
  if (workId === null) return { ok: true, taskId, workId: null, queued: true }

  // ③ 叫醒它。**不 await**（`kickAgent` 是 fire-and-forget，Task 14 §8 第 5 条）。
  if (typeof rt?.scheduler?.kickAgent === 'function') {
    try {
      rt.scheduler.kickAgent(teamId, agentId)
    } catch (error) {
      warn(rt, `kickAgent(${teamId}, ${agentId}) 抛错：${String(error?.message ?? error)}`)
    }
  } else {
    warn(rt, 'rt.scheduler 缺失：这条 work 已经进账，但没有被叫醒（下一次 agent/status 边会带走它）')
  }

  return { ok: true, taskId, workId, queued: false }
}

// ---------------------------------------------------------------------------
// 入口 1：用户在群里说话（带出处凭据）
// ---------------------------------------------------------------------------

/**
 * 「这是**人类用户**在群输入框里说的话」这件事的凭据。
 *
 * ## 为什么需要一个令牌（修正 I2）
 *
 * 上一版 `onUserMessage(rt, teamId, text)` 只有三个参数 —— **没有出处、没有发起者**。任何
 * 调用方（包括 Agent 侧的工具层）都能拿它当"有人说话了"用，于是"零回声"只剩
 * "目前没人这么写"这条纪律在守，而不是结构。审查把这条点成 Important：`team_post`
 * 被要求"正文照原样进群"，而 `onUserMessage` 又是公共导出 —— 把前者实现成调后者，就是
 * **成员说的话 → parseMentions → 建 work**，也就是死循环。
 *
 * 现在这条边由**能力**把守：{@link userTurnToken} 返回的对象是一个 `WeakSet` 的成员，
 * 只有本模块能往里加。它是**模块私有**的，唯一的生产者就是这里 —— 一个 Agent 侧文件
 * （Task 19/20 的工具、Task 17 之外任何东西）即使 `import` 本模块，**也拿不到**它：
 * `userTurnToken` 不导出，构造出来的对象也不会被 `WeakSet` 认。
 *
 * ⚠️ **能力边界照实写**：Task 17（HTTP 路由）是用户那一侧，它**必须**拿得到这个令牌
 * （见 §9：`createGroupChannel(rt)`）。所以真正的边界是"**装配层把令牌交给谁**"，
 * 不是"这个文件永远不会被 import"。本模块保证的是：**不给令牌就调不通**，而不是
 * "谁都不可能拿到令牌"。Task 19/20 的代码里**不得**持有 `GroupChannel` 对象。
 *
 * @type {WeakSet<object>}
 */
const USER_TURNS = new WeakSet()

/**
 * 造一个**人类用户**的回合凭据。只在本模块内部用；对外只经 {@link createGroupChannel}。
 *
 * 带一个 `kind: 'user-turn'` 的自述字段只为排障（`console.log` 时认得出是谁），**不是**判据
 * —— 判据是 `WeakSet` 的成员资格，伪造一个同形状的对象进不来。
 *
 * @returns {{ readonly kind: 'user-turn' }}
 */
function userTurnToken() {
  const token = Object.freeze({ kind: 'user-turn' })
  USER_TURNS.add(token)
  return token
}

/** 这个凭据是不是真的用户回合。 */
const isUserTurn = (token) => typeof token === 'object' && token !== null && USER_TURNS.has(token)

/**
 * 迄今造出了几个通道（模块级计数，**不导出**）。只为告警用：第 2 个起在 `rt.warn` 里说一声。
 * @see createGroupChannel
 */
let CHANNEL_OPENED = 0

/**
 * 令牌 → 第几号（模块私有）。只用于 {@link channelDiagnostics} 的比较，不暴露令牌本身。
 * @type {Map<object, number>}
 */
const CHANNEL_TOKENS = new Map()

/**
 * 通道对象 → 它的令牌（模块私有）。同样只给 {@link channelDiagnostics} 用。
 * @type {WeakMap<object, object>}
 */
const CHANNEL_TURN = new WeakMap()

/**
 * 用户在团队群里说了一句话：解析 @ → 判定谁答 → 为每个应答者建任务（必要时建 work）。
 *
 * **这是唯一会开新边的地方**（模块注释第 1 节）。成员发言走 {@link postToGroup}。
 *
 * ## 出处（I2）
 *
 * 第四个参数 `turn` **必须是** {@link userTurnToken} 造出来的凭据，否则一律拒绝
 * （`reason: 'no-user-origin'`）。它只能经 {@link createGroupChannel} 拿到，而那个对象
 * 只该交给"群输入框"那一侧（Task 17）。**Agent 侧代码调不动它** —— 这不是纪律，
 * 是入口条件。
 *
 * 为了不把上一版的调用方（与本任务同批的 Task 17/19 文档）**炸在运行期**，缺令牌时
 * 仍返回一个判别式结果（`ok:false`）并 `warn` 一声，而不是 `throw`：一个会抛的公共函数
 * 在 HTTP 层会被包成 500，看不出真正的原因。
 *
 * ## 幂等（I2 的 Minor 6）
 *
 * `options.idempotencyKey` 给出时，同一个键 + 同一个团队只会被受理一次：第二次直接返回
 * 第一次的结果（`replayed: true`），**不建**第二条任务/work。键存在 `team.seenTurns` 里
 * （名册上的一个小表，`assertTeamShape` 允许多余字段），所以跨重启也有效。
 *
 * @param {GroupRuntime} rt
 * @param {string} teamId
 * @param {string} text - 用户那句话（原样，不 trim：任务标题就是他说的话）。
 * @param {object} turn - {@link createGroupChannel} 给出的凭据。
 * @param {{ idempotencyKey?: string }} [options]
 * @returns {Promise<UserMessageResult>}
 */
export async function onUserMessage(rt, teamId, text, turn, options = {}) {
  // ⓪ 出处。没有凭据就没有用户 —— 这是本模块对"零回声"的结构性保证（见 I2）。
  if (!isUserTurn(turn)) {
    warn(rt, `拒绝了没有出处凭据的 onUserMessage（${String(teamId)}）：成员/Agent 侧不能冒充用户说话`)
    return {
      ...refused(GROUP_REFUSAL.NO_USER_ORIGIN, [notice(
        NOTICE.NO_USER_ORIGIN,
        '这条消息没有"由用户发出"的凭据，已丢弃（Agent 说的话不能当成用户指令）。',
      )]),
      replayed: false,
    }
  }

  // ① 文本。空 / 非字符串 / 超长：拒绝并说明（不派活）。
  const badText = textRefusal(text)
  if (badText !== null) return refused(badText.reason, [badText.notice])

  // ② 名册。
  let team
  try {
    team = await rt.readTeam(teamId)
  } catch (error) {
    return refused(GROUP_REFUSAL.TEAM_UNKNOWN, [notice(
      NOTICE.TEAM_UNKNOWN,
      `读不出团队 ${teamId}：${String(error?.message ?? error)}`,
      { teamId, cause: error?.code ?? null },
    )])
  }

  // ③ 团队状态：halt / staged 一律拒绝（Review Focus #5 的群侧）。
  const blocked = teamRefusal(team)
  if (blocked !== null) return refused(blocked.reason, [blocked.notice])

  // ③′ 幂等：同一个键只受理一次（I2 的 Minor 6 —— §9 让 Task 17 在 `dispatch-failed` 时
  //     重试，没有这一条，同一条消息会被回答两次）。
  const turnKey = normalizeTurnKey(options?.idempotencyKey)
  if (turnKey !== null) {
    const seen = isRecord(team?.seenTurns) ? team.seenTurns[turnKey] : undefined
    if (isRecord(seen)) {
      // 原样回放第一次的结果 —— **不再**建任务、不再建 work、不再写事件。
      return { ...seen.result, ok: seen.result?.ok === true, replayed: true }
    }
  }

  // ④ 判定。广播与 agents **一起取用**（Task 8 的裁定：只读 `parseMentions` 会让
  //    `@all` 静默地无人应答）。
  const roster = Object.values(isRecord(team?.agents) ? team.agents : {})
    .filter(isAgent)
  const names = roster
    .map((record) => record.name)
    .filter((name) => typeof name === 'string')
  // ★ 让解析器也认 `@agentId`（2026-12-07，「需求官」审查出来的静默失败面）。
  //
  //   引用 chip 的 `ref` 是 agentId；我们的 codec 把它序列化成 `@名字`（这条对），
  //   但宿主某些路径（剪贴板 / 草稿恢复 / markdown 化）可能让正文里出现 `@a_6d1fcec1`。
  //   只按名字匹配时那种正文会**静默回退给 Lead** —— 用户以为叫了架构师。
  //
  //   `names` 是这里现造的数组，所以把 id 表登记在**它**上面（解析时传的同一个容器）。
  registerAgentIds(names, roster)
  const audience = resolveAudience(text, names)

  // ★ M4：@ 了一个名册里没有的人。
  //
  //   为什么不能只看 `audience.agents`：`parseMentions` 只回报名册里有的名字，
  //   `@张三`（名册没有）在它那里是 `[]` —— 于是会被当成"没 @ 谁"。
  //
  //   **但这里不回绝整条消息**：既有产品行为是"回退给 Lead 并附一条人话原因"
  //   （`whoAnswers` 的 admin-first 回退，`group.test.mjs` 专门钉过它）。
  //   设计要的是"不能**静默**丢"，而回退 + 原因本来就不静默。
  //
  //   所以这里只做一件事：把认不出的名字**补进 notices**，让用户看到"张三没找到、
  //   改由 Lead 回答"。消息照常派给回退目标。
  const unknownMention = audience.agents.length === 0 && audience.everyone !== true
    ? findUnknownMention(text, names)
    : null

  const verdict = whoAnswers(team, audience.agents, { broadcast: audience.everyone })
  logAt(rt, 'info', 'group.message', {
    team: teamId,
    text,
    mentions: audience.agents,
    broadcast: audience.everyone === true,
    answers: verdict.answers,
    routing: verdict.routing,
    refusal: verdict.refusal ?? null,
    unknownMention: unknownMention ?? null,
  })
  const notices = [...verdict.notices]
  if (unknownMention !== null) {
    notices.push({
      code: 'unknown-mention',
      message: `没有叫「${unknownMention}」的成员：这条消息改由 ${verdict.answers[0]?.name ?? '默认成员'} 回答。`,
    })
  }

  // ⑤ 用户消息进账本（在派活之前：群历史里"用户说了什么"必须排在"派给了谁"前面）。
  await noteEvent(rt, teamId, { kind: 'user', by: 'user', text })

  if (verdict.refusal !== null || verdict.answers.length === 0) {
    return {
      ok: false,
      reason: verdict.refusal ?? GROUP_REFUSAL.LEAD_REMOVED,
      answeredBy: [],
      broadcast: audience.everyone ? 1 : 0,
      routing: verdict.routing,
      notices,
      queued: {},
      workIds: {},
      taskIds: {},
    }
  }

  // ⑥ 每个应答者一条任务（必要时一条 work）。**顺序执行**：`mutateTeam` 是读-改-写，
  //    同一团队并发写会互相覆盖（`withTeamLock` 只为它自己串行），而这里一次要接受
  //    最多 N 个成员的落盘 —— 顺序做，代价是 N 次毫秒级写，换来"广播不会丢任务"。
  const queued = {}
  const workIds = {}
  const taskIds = {}
  const answered = []
  for (const agentId of verdict.answers) {
    const outcome = await dispatchTo(rt, teamId, agentId, text, notices)
    if (!outcome.ok) {
      logAt(rt, 'error', 'group.dispatch-failed', { team: teamId, agent: agentId, detail: outcome.detail ?? null })
      continue
    }
    answered.push(agentId)
    taskIds[agentId] = outcome.taskId
    if (outcome.workId !== null) workIds[agentId] = outcome.workId
    if (outcome.queued) {
      // 用户看到"排队中"时，真正的原因在这里：这个成员手上还有一条没跑完的 work。
      logAt(rt, 'warn', 'group.queued', { team: teamId, agent: agentId, task: outcome.taskId })
      queued[agentId] = 1
      notices.push(notice(
        NOTICE.QUEUED,
        `「${nameOf(team?.agents?.[agentId])}」手上还有一条活，这句话排进了它的队列（它下一轮结束时才会看到）。`,
        { agentId, taskId: outcome.taskId },
      ))
    }
    // ⑦ 派活事件（A-1 要能看出"这句话派给了谁"）。`from` 是 `user` —— 派活的发起者。
    await noteEvent(rt, teamId, {
      kind: 'dispatch',
      task: outcome.taskId,
      work: outcome.workId,
      from: 'user',
      to: agentId,
      queued: outcome.queued,
      text,
    })
  }

  // ⑧ 幂等背书：**只背 ok 的**结果。失败的消息必须能被重试 —— 把一次 `dispatch-failed`
  //    记成"已受理"，等于让用户的这句话永远没有第二次机会（而那正是 HTTP 500 重试的语义）。
  const final = async (result) => {
    if (turnKey !== null && result.ok === true) {
      const recorded = await recordTurn(rt, teamId, turnKey, result, taskIds)
      if (recorded !== true) warn(rt, `幂等键 ${turnKey} 未记进名册：同一键再来一次会重复派活`)
    }
    return { ...result, replayed: false }
  }

  if (answered.length === 0) {
    notices.push(notice(NOTICE.NOBODY_ANSWERS, '这句话没有被任何人接走：派活全部失败了，原因见上一条。'))
    return await final({
      ok: false,
      reason: 'dispatch-failed',
      answeredBy: [],
      broadcast: audience.everyone ? 1 : 0,
      routing: verdict.routing,
      notices,
      queued,
      workIds,
      taskIds,
    })
  }

  return await final({
    ok: true,
    reason: 'ok',
    answeredBy: answered,
    broadcast: audience.everyone ? 1 : 0,
    routing: verdict.routing,
    notices,
    queued,
    workIds,
    taskIds,
  })
}

/**
 * 幂等键的规范化：非空字符串、长度 ≤ {@link MAX_TURN_KEY}。其余一律当成"没给键"。
 *
 * 不接受的键**不报错**（拒绝一次用户输入不如退回"不去重"），但也不静默 —— 调用方
 * 传了个 4000 字的键说明它想用它，那就有必要知道它没生效；这里的处理是当作没给，
 * 并在 `replayed` 上如实返回 `false`（调用方从返回值的形状就能看出它没被记住）。
 *
 * @param {unknown} key
 * @returns {string | null}
 */
function normalizeTurnKey(key) {
  if (typeof key !== 'string') return null
  const trimmed = key.trim()
  if (trimmed === '' || trimmed.length > MAX_TURN_KEY) return null
  return trimmed
}

/**
 * 把一个**成功**的回合记进名册，供下一次同键请求回放。
 *
 * 存在 `team.seenTurns`（`assertTeamShape` 允许多余字段，所以不用升 `schemaVersion` ——
 * 升版会伤降级，见 `state/team.js` 的那段长注释）。只留最近
 * {@link MAX_SEEN_TURNS} 条：这是去重，不是审计日志（审计在事件账本里）。
 *
 * @returns {Promise<boolean>} 是否记进去了。
 */
async function recordTurn(rt, teamId, key, result, taskIds) {
  try {
    await rt.mutateTeam(teamId, (team) => {
      const table = isRecord(team.seenTurns) ? team.seenTurns : {}
      table[key] = { at: nowOf(rt), result, tasks: Object.values(taskIds) }
      const keys = Object.keys(table).sort()
      while (keys.length > MAX_SEEN_TURNS) {
        delete table[keys.shift()]
      }
      team.seenTurns = table
    })
    return true
  } catch {
    return false
  }
}


// ---------------------------------------------------------------------------
// 入口 2：成员发言（零回声）
// ---------------------------------------------------------------------------

/**
 * 一个成员在群里说了一句话。
 *
 * **零回声（§8.5）：正文里的 `@名字` 绝不触发任何唤醒。** 这里既不调 `onUserMessage`、
 * 也不建 work —— 代码里根本没有那两步（`group.test.mjs` 用"投递替身会抛"证明它）。
 *
 * `[PASS]`（且只有 `[PASS]`）写一条 `pass` 事件、不写 `group` 事件：沉默是一件事，
 * 不是一句话（§8.4 的兜底，判据见 {@link isPass}）。
 *
 * @param {GroupRuntime} rt
 * @param {string} teamId
 * @param {string} agentId - 说话的成员。
 * @param {string} text - 它说的话。
 * @returns {Promise<{ ok: boolean, kind: 'group' | 'pass' | null, reason: string | null, notices: object[] }>}
 */
export async function postToGroup(rt, teamId, agentId, text) {
  const badText = textRefusal(text)
  if (badText !== null) return { ok: false, kind: null, reason: badText.reason, notices: [badText.notice] }
  if (typeof agentId !== 'string' || agentId === '') {
    return { ok: false, kind: null, reason: 'unknown-agent', notices: [notice(NOTICE.UNKNOWN_AGENT, '成员 id 是空的：这条发言没有作者，已经丢弃。')] }
  }

  let team
  try {
    team = await rt.readTeam(teamId)
  } catch (error) {
    return {
      ok: false,
      kind: null,
      reason: GROUP_REFUSAL.TEAM_UNKNOWN,
      notices: [notice(NOTICE.TEAM_UNKNOWN, `读不出团队 ${teamId}：${String(error?.message ?? error)}`, { teamId })],
    }
  }
  const record = team?.agents?.[agentId]
  if (!isAgent(record) || record.status === 'removed') {
    return {
      ok: false,
      kind: null,
      reason: 'unknown-agent',
      notices: [notice(NOTICE.UNKNOWN_AGENT, `「${agentId}」不在名册里（或已经离队）：它说的话没有收进群历史。`, { agentId })],
    }
  }

  const pass = isPass(text)
  // 成员在群里说的话是"用户能看到的唯一回复"，所以每一条都记（正文按 logBodies 截断）。
  logAt(rt, 'info', 'group.post', { team: teamId, agent: agentId, pass, text })
  const written = pass
    ? await noteEvent(rt, teamId, { kind: 'pass', by: agentId })
    : await noteEvent(rt, teamId, { kind: 'group', by: agentId, text })
  if (!written) {
    return {
      ok: false,
      kind: null,
      reason: 'events-unwritten',
      notices: [notice(NOTICE.DISPATCH_FAILED, '群历史写不进去（数据根目录不可用或磁盘拒绝）：这条发言没有留下记录。')],
    }
  }
  return { ok: true, kind: pass ? 'pass' : 'group', reason: null, notices: [] }
}

// ---------------------------------------------------------------------------
// 入口 3：给排队的任务补 work
// ---------------------------------------------------------------------------

/**
 * 该成员现在能不能接活（`mayWake` 的唯一出口）。
 *
 * @param {GroupRuntime} rt
 * @param {object} record 成员记录
 * @returns {boolean}
 */
function canWake(rt, record) {
  const sessionId = record?.sessionId
  const detail = typeof sessionId === 'string' && sessionId !== ''
    ? activityDetailOf(rt?.agents, sessionId)
    : { activity: 'unknown', reason: 'absent' }
  return mayWake(record, detail)
}

/**
 * 一个成员闲置了：把它**排队中**的那条任务挂上 work，好让调度器在下一轮派出去
 * （模块注释第 3 节的"排队等"的后半截）。
 *
 * ## 返回值是**契约**（M14）
 *
 * | `reason` | 含义 | 调用方该做什么 |
 * |---|---|---|
 * | `queued-promoted` + `ok:true` | 补上了一条 work | 接着 `kickAgent` |
 * | `nothing-queued` | 这个成员名下没有排队任务 | 什么都不用做（正常） |
 * | `already-has-work` | 名下那条已经挂着 work，等调度器派 | 什么都不用做（正常） |
 * | `busy` | 名下有一条**真的占着它**的 work（{@link workHolds}：一条 `pending` / `claimed` / `in_progress` 的任务指着它）。⚠️ `pending` **算在内** —— 群派活刚建的 work 对应的任务就是 `pending`，这是最常见的 `busy` | 什么都不用做（正常） |
 * | `reconciled` | 收掉了孤儿 work，**但这一轮没补成**（见 `detail`） | 下一轮闲置边会再试 |
 * | `blocked` / `team-halted` / `team-staged` | 环境不允许 | 显示给用户 |
 * | `unknown-agent` / `team-not-found` / `ledger-unavailable` / `write-failed` | 故障 | 告警 |
 *
 * ## 两处修正（审查 I1 / M1）
 *
 * 1. **判忙收窄成 {@link workHolds}**：只看"有开放任务指着它、且账上没结算"的 work。
 *    上一版用"名下任何非终态 work"，于是"任务被取消、work 没结算"会让这个成员**永久**
 *    `busy`（连跑 5 轮闲置边全是 `busy`，5 条任务全 `pending`）。现在：
 *    - 先 {@link reconcileOrphans} 把推不出活来的 work 收成 `stopped`；
 *    - 再用 {@link workHolds} 判忙。
 *
 * 2. **只补 `assignee === agentId` 的任务**（M1）。`pickTask` 的第 4 条规则是"无主候选里
 *    取 id 最小的" —— 直接用它，一个**手上什么都没排**的成员闲置时就会去抓一条无主任务、
 *    给它建一条指向自己的 work。群逻辑不该替用户分配工作，所以这里显式只看指名给他的。
 *
 * ## 补到名额满（并发模型，设计 §3.4f / 评审 H-2）
 *
 * 单任务时"一次闲置边最多补一条"是对的（成员只能跑一轮）。并发之后它变成**饿死**：
 * 上限 4、队列里 4 条指名的活，却只补 1 条，剩下 3 条要等三次闲置边 —— 而闲置边不是定时
 * 发的，它由"上一轮跑完"触发。于是"上限 4"永远只跑 1 条。
 *
 * 现在**循环补到名额满**。上界就是名额本身（{@link concurrencyLimitOf}），所以
 * 老注释担心的"一次事件开出一串活"仍然被守住，只是上界从 1 变成 Bot 的配置。
 * 老装配没有 `rt.botOf` → 名额算 1 → 与改造前逐字一致。
 *
 * **不叫醒**：调用它的是"闲置边"，成员此刻本来就是空闲的；建完 work 之后请调用方
 * `scheduler.kickAgent(teamId, agentId)`。
 *
 * @param {GroupRuntime} rt
 * @param {string} teamId
 * @param {string} agentId
 * @returns {Promise<{ ok: boolean, reason: string, workId?: string | null, taskId?: string | null,
 *   reconciled?: string[], detail?: string }>}
 */
export async function onMemberIdle(rt, teamId, agentId) {
  if (typeof agentId !== 'string' || agentId === '') return { ok: false, reason: 'unknown-agent' }
  const db = await ledgerOf(rt)
  if (db === null) return { ok: false, reason: 'ledger-unavailable' }

  let team
  try {
    team = await rt.readTeam(teamId)
  } catch {
    return { ok: false, reason: 'team-not-found' }
  }
  const record = team?.agents?.[agentId]
  if (!isAgent(record) || record.status === 'removed') return { ok: false, reason: 'unknown-agent' }
  const blocked = teamRefusal(team)
  if (blocked !== null) return { ok: false, reason: blocked.reason }
  if (!canWake(rt, record)) return { ok: false, reason: 'blocked' }

  // 建 work 与"把它挂进任务"必须在**同一个团队锁**里（理由见 {@link dispatchTo}）；
  // 锁内再判名册、再对账、再判忙 —— 读-判-写之间没有窗口。
  let workId = null
  let cancelled = null
  let promoted = null
  let blockedNote = null
  let reconciled = []
  /**
   * "名下有 work 挂着、但那 work 还在 `queued`" —— 需要**叫醒一次**调度器。
   * 在锁内判定（`needsKick` 的局部变量），锁外统一出口。
   * @type {{ taskId: string | null, workId: string, attempt: number } | null}
   */
  let kick = null
  try {
    await rt.mutateTeam(teamId, async (fresh) => {
      const current = fresh?.agents?.[agentId]
      if (!isRecord(current) || current.status === 'removed') {
        cancelled = { reason: 'unknown-agent' }
        return
      }
      const blockedNow = teamRefusal(fresh)
      if (blockedNow !== null) {
        cancelled = { reason: blockedNow.reason }
        return
      }
      // ⓪ ★ 收掉"已经答完、却没人收尾"的主对话任务。
      //
      //   用户在群里说话 → 建一条 `kind: 'chat'` 的任务 → Bot 回话。**回话的方式是
      //   `team_post`**，而收尾要另调 `team_update`；真实模型经常只做前者。于是那条任务
      //   永远停在 `in_progress`、它的 work 永远 `running`，这个 Bot 的并发名额被越占越满，
      //   几轮之后所有新消息都只能排队 —— 用户看到的就是"Bot 不理我了"（真机 e2e 复现）。
      //
      //   判据只有一条：**它已经在这个团队里发过言**（`group` 事件里有它的正文），
      //   且这一单的信箱已经空了。满足就当作"这一轮对话答完了"收尾，并把回答写进结果。
      await settleAnsweredChatTasks(db, rt, teamId, fresh, agentId)
      // ① 对账：先把自己名下推不出活来的 work 收掉（I1）。
      const swept = await reconcileOrphans(db, teamId, fresh, agentId)
      reconciled = swept.settled
      // ①b 投递对账（P2 规格 §5.3）：adopt_live / requeue / needs_verification。
      //     顺序在孤儿对账**之后**：先收掉"推不出活来"的那一批，剩下的才谈投递那一环。
      //     `requeue` 只改**账本**（`db.yieldWork`），名册一个字节都不动，所以这里不需要重读。
      const deliveries = await reconcileDeliveries(db, teamId, fresh, agentId, rt)
      if (deliveries.detail !== '') warn(rt, `投递对账：${teamId}/${agentId} ${deliveries.detail}`)
      // ② 判忙：只有"真的占着它"的 work 才算忙（I1）。
      const open = typeof db.listOpenWorks === 'function' ? await db.listOpenWorks(teamId) : []
      const held = open.filter((work) => work.to === agentId && workHolds(fresh, work))
      // ★ 主对话共用一条会话（用户 2026-12-04）：**同一时刻只放一条** `kind: 'chat'`。
      //
      //   并发名额（`limit`）是给**任务**的：真任务各有一条自己的会话，可以并行。主对话
      //   只有一条会话，两条同时投进去，模型会在同一轮里看到两句指令（而且两句都在
      //   "自己"的会话里，它分不清哪句是回答哪句的）。
      //
      //   队列里等待的那句不丢：它的任务仍在 `pending`，这一轮答完之后的下一条闲置边
      //   会把它补上（下面的 `pickQueuedFor` 按 id 升序挑，顺序即用户说话的先后）。
      // ★ 把名下挂着 work 的分成两类，它们对"名额"的意义**完全不同**：
      //
      //   | 类别 | 含义 | 占名额？ |
      //   |---|---|---|
      //   | `queued` | 建出来了、但**调度器还没领**（那次派单失败回滚了） | **不占** |
      //   | `running` 等 | 已经在投 / 模型正在跑 | 占 |
      //
      //   旧代码把两者混在 `held` 里，于是 `held.length >= limit` 会被 `queued` 的 work
      //   顶满 —— 一个明明空闲的 Bot 被判成"已满"。以前看不出来只是因为
      //   `queuedWorks` 分支无条件先 return 了；那**不是正确**，是两层 bug 互相掩盖。
      const queuedWorks = []
      const holdingWorks = []
      for (const work of held) {
        const status = await workStatusOf(db, work.id)
        if (status === 'queued') {
          queuedWorks.push(work)
        } else {
          holdingWorks.push(work)
          // 状态前进了（已经不在队列里）→ 它的"白试次数"清零（见 kickDecisionOf）。
          forgetKick(rt, work.id)
        }
      }
      /**
       * 主对话是否**真的**在占着这条会话。
       *
       * ⚠️ 只数 `holdingWorks`（已经在投 / 在跑的那些）：`queued` 的 chat work **还没投出去**，
       * 主对话根本没有"正在进行的一轮"。第一版用 `held` 判，于是刚 `say` 出来的那条 chat
       * work（那时必然是 `queued`）被当成"主对话正在答" → 回 `busy` → 永远没人叫醒 → 死路。
       */
      const chatHeld = holdingWorks.some((work) => {
        const owner = Object.values(isRecord(fresh?.tasks) ? fresh.tasks : {})
          .find((task) => isRecord(task) && isRecord(task.outgoing) && task.outgoing.workId === work.id)
        return isRecord(owner) && owner.kind === 'chat'
      })
      /**
       * ★ 挑一条**还值得叫醒**的 queued work。
       *
       * 一条 queued 的 work 反复 kick 却还躺在队列里，说明它根本派不出去（物化一直失败 /
       * 投递一直失败 / 那条 work 的信箱已经空了）。没有上限就是活锁："kick → 派不出去 →
       * 闲置边 → 再 kick"，每次都真的去建会话、去投递、刷日志，结果永远是「待派工」。
       *
       * ⚠️ **超限的 work 只是"不再为它 kick"，绝不能让整个成员跟着停下**。
       * 这是本轮真实团队审查抓出来的高危缺陷：第一版在超限时直接 `return`，而那条 work
       * 仍然躺在 `held` 里，于是 —— 每次闲置边都在这里返回，后面的名额闸与补单循环
       * **永远走不到**，该成员名下所有其它排队任务一起冻死。那就是把"一条卡死"放大成
       * "全队卡死"，恰好是要消灭的那个东西。
       *
       * 所以：超限的 work 从 `holdingWorks` / `queuedWorks` 里**摘掉**，继续往下走。
       */
      let needsKick = null
      let exhausted = null
      for (const work of queuedWorks) {
        const decision = kickDecisionOf(rt, work.id)
        if (decision.kick) {
          const owner = Object.values(isRecord(fresh?.tasks) ? fresh.tasks : {})
            .find((task) => isRecord(task) && isRecord(task.outgoing) && task.outgoing.workId === work.id)
          needsKick = {
            taskId: isRecord(owner) && typeof owner.id === 'string' ? owner.id : null,
            workId: work.id,
            attempt: decision.attempt,
          }
          break
        }
        // 超限：记下来（只告警一次），但**继续看下一条**、并且不挡住补单。
        exhausted = exhausted ?? { workId: work.id, attempts: decision.attempt, firstWarn: decision.firstWarn }
      }
      // ★ 并发闸门（设计 §3.4f / 评审 H-2）：名额按 **Bot** 算，不再是"有活就不接"。
      //   上限从 `rt.botOf` 读；老装配没给这个入口 → 1 条，与改造前逐字一致。
      //   ⚠️ 只数 `holdingWorks`：`queued` 的 work 还没被调度器领走，不占名额。
      const limit = concurrencyLimitOf(rt, teamId, agentId)
      if (holdingWorks.length >= limit) {
        cancelled = { reason: 'busy', detail: `名下已满 ${holdingWorks.length}/${limit}（${holdingWorks[0].id}）` }
        return
      }
      if (chatHeld) {
        cancelled = { reason: 'busy', detail: '主对话那条还没答完：下一条闲置边再放下一句' }
        return
      }
      // ③ 补单：循环到名额满为止（设计 §3.4f）。
      //   **名额就是上界** —— 这里不是无界循环，`held.length + promoted.length` 一顶到
      //   `limit` 就停。老注释担心的"一次事件开出一串活"仍然被守住，只是上界从"1"变成"Bot 的配置"。
      const promotedIds = []
      let blockedBy = null
      while (holdingWorks.length + promotedIds.length < limit) {
        const target = pickQueuedFor(fresh, agentId, { exclude: [...promotedIds, ...(blockedBy === null ? [] : [blockedBy.taskId])] })
        if (target === null) break
        if (isRecord(target.outgoing) && typeof target.outgoing.workId === 'string') {
          // 已经挂着 work（调度器还没派出去）：不要建第二条（不变量 ②）。
          // 记下来、跳过它看下一条 —— 不能因为排在最前面那条挂住了就整队不通。
          blockedBy = blockedBy ?? { taskId: target.id, workId: target.outgoing.workId }
          continue
        }
        const workIdNow = await db.createWork({
          teamId,
          kind: 'group_post',
          from: 'user',
          to: agentId,
          priority: 0,
          payload: { text: typeof target.subject === 'string' ? target.subject : '', taskId: target.id, by: 'user', origin: 'group' },
        })
        fresh.tasks[target.id].outgoing = { workId: workIdNow }
        fresh.tasks[target.id].updatedAt = nowOf(rt)
        workId = workId === null ? workIdNow : workId
        promotedIds.push(target.id)
      }
      if (promotedIds.length === 0 && needsKick === null) {
        if (exhausted !== null) {
          // 名下只有那条派不出去的 work：如实说出"我放弃了自动重试"，但**不假装成
          // `already-has-work`**（那会让人以为它在正常跑）。
          cancelled = { reason: 'kick-exhausted', workId: exhausted.workId, attempts: exhausted.attempts, firstWarn: exhausted.firstWarn }
          return
        }
        if (blockedBy !== null) {
          // 走到这里说明这条 work **不是** `queued`（那在上面已经返回了）：它在跑，或在投。
          cancelled = { reason: 'already-has-work', taskId: blockedBy.taskId, workId: blockedBy.workId }
          return
        }
        cancelled = { reason: 'nothing-queued' }
        return
      }
      promoted = promotedIds
      if (blockedBy !== null) blockedNote = blockedBy
      // 把"要叫醒"这件事带出锁外（锁内只判定，真正 kick 由装配层按 action 做）。
      if (needsKick !== null) kick = needsKick
    })
  } catch (error) {
    const detail = String(error?.message ?? error)
    if (workId !== null && typeof db.settleWork === 'function') {
      try {
        await db.settleWork(workId, { status: 'stopped', summary: `补派失败：${detail}` })
      } catch {
        // 交给对账。
      }
    }
    return { ok: false, reason: 'write-failed', detail }
  }

  // ★「名下挂着还没被调度器领走的 work」：这不是"什么都不用做"，而是**必须叫醒一次**。
  //
  //   这是本模块最容易漏掉的一条死路，真机 e2e（t04）抓到的正是它：
  //
  //   1. 群里 `@Bob 一句话` → `dispatchTo` 建 work + 任务，然后 `kickAgent`；
  //   2. 那次派单**失败**（物化 / 投递 / `no-work` 都行）→ `rollbackByToken` 把任务退回
  //      `pending`、work 退回 `queued`、成员回 `idle`；
  //   3. 之后**再也没有事件**：成员本来就是 `idle`，再写一次 `idle` 不产生新的状态边。
  //
  //   于是"下一次闲置边"就是最后一次机会。返回 `NOTHING`（"等调度器派"）是**错的**：
  //   调度器不是守护进程，它只在被 `kickAgent` 叫醒时才动作 —— 没人叫醒就永远不派。
  //   用户看到的是「Bot 明明空闲、任务却一直待派工」，而且**永远不会自己好**。
  //
  //   `ok: true` 是**故意**的：契约里 `ok: true` 只表示"调用方应当 kick"，不代表新建了 work
  //   （`promoted: 0` 已经把这件事说清楚）。
  if (kick !== null) {
    logAt(rt, 'info', 'group.idle-kick-queued', {
      team: teamId,
      agent: agentId,
      task: kick.taskId,
      work: kick.workId,
      attempt: kick.attempt,
      // 顺手把这一轮对账收掉的东西记进来（以前只塞进返回值，日志里看不见）。
      reconciled: reconciled.length === 0 ? 0 : reconciled.length,
    })
    return {
      ok: true,
      reason: 'work-queued',
      taskId: kick.taskId,
      workId: kick.workId,
      promoted: 0,
      attempt: kick.attempt,
      reconciled,
    }
  }

  if (cancelled !== null) {
    if (reconciled.length > 0) warn(rt, `对账：${teamId}/${agentId} 收了 ${reconciled.join(', ')}`)
    // ★ 放弃自动重试：**必须让人看得见**（悄悄停掉就是修复前那个"永远不自愈且没有原因"
    //   的坑）。但只在这一条 work **第一次**超限时告警 —— 否则每条闲置边都刷一行。
    if (cancelled.reason === 'kick-exhausted') {
      if (cancelled.firstWarn === true) {
        warn(rt, `agent-team: work ${cancelled.workId} 已经叫醒过 ${cancelled.attempts} 次仍派不出去，`
          + `不再为它自动重试（团队 ${teamId} / 成员 ${agentId}）。去看日志里的 `
          + 'dispatch.materialize-failed / dispatch.delivery-failed / dispatch.no-work 找原因。')
      }
      return {
        ok: false,
        reason: 'kick-exhausted',
        workId: cancelled.workId,
        taskId: null,
        attempts: cancelled.attempts,
        detail: `叫醒 ${cancelled.attempts} 次仍派不出去：这条 work 不再自动重试`,
        reconciled,
      }
    }
    // 对账收到了东西、但这一轮没补成：如实告诉调用方"账清了、没补"，别把两件事混成
    // 一个 `nothing-queued` —— 排障时"收掉了 3 条孤儿 work"是很有用的信息。
    if (reconciled.length > 0 && cancelled.reason === 'nothing-queued') {
      return { ok: false, reason: 'reconciled', reconciled, taskId: null, workId: null, detail: `收了 ${reconciled.length} 条孤儿 work，没有排队任务` }
    }
    return { ok: false, ...cancelled, reconciled }
  }

  logAt(rt, 'info', 'group.idle-promoted', { team: teamId, agent: agentId, tasks: promoted, work: workId })
  await noteEvent(rt, teamId, { kind: 'dispatch', task: promoted, work: workId, from: 'user', to: agentId, queued: true })
  return { ok: true, reason: 'queued-promoted', taskId: promoted[0] ?? null, promoted: promoted.length, workId, reconciled, ...(blockedNote === null ? {} : { blockedBy: blockedNote }) }
}

/**
 * 同一条 `queued` 的 work 最多白试几次（见 {@link kickDecisionOf}）。
 *
 * 为什么是 3：真实的一次性抖动（并发建会话被拒、投递瞬断）一两次就过去了；超过 3 次仍
 * 躺在队列里，基本就是**结构性**派不出去（模型没配 → 物化一直失败、work 的信箱空了 →
 * 永远 `no-work`），继续自动重试只会刷日志。
 */
const KICK_ATTEMPTS = 3

/**
 * "白试次数"的表。
 *
 * ## 为什么是模块私有 Map，而不是挂在 `rt` 的 Symbol 上
 *
 * 第一版挂在 `rt[Symbol.for(...)]` 上。真实团队的架构审查指出两点：`Symbol.for` 是**全局
 * 注册表**（别的装配也拿得到这张表），而且这张表**永不清理**。
 *
 * 现在改成模块私有 + 按 `root` 分片，并在两种情况下删条目：
 * - work 的状态前进了（不在 `queued` 了 → {@link forgetKick}）；
 * - 表超过 {@link KICK_TABLE_LIMIT} 条（长活进程的兜底）。
 *
 * 它不是业务判据（重启归零可以接受：重启本来会走一遍重启对账），所以不落盘、不进名册。
 * @type {Map<string, Map<string, { attempt: number, warned: boolean }>>}
 */
const KICK_STATE = new Map()

/** 这张表最多记多少条 work（超了从最早的开始丢，避免长活进程无界增长）。 */
const KICK_TABLE_LIMIT = 512

/** 取（或建）某个数据根的分片。 */
function kickTableOf(rt) {
  const root = typeof rt?.root === 'string' && rt.root !== '' ? rt.root : '(default)'
  let table = KICK_STATE.get(root)
  if (!(table instanceof Map)) {
    table = new Map()
    KICK_STATE.set(root, table)
  }
  // 无界兜底：Map 保持插入顺序，最早插入的那条就是"最久没动"的。
  while (table.size > KICK_TABLE_LIMIT) {
    const oldest = table.keys().next()
    if (oldest.done === true) break
    table.delete(oldest.value)
  }
  return table
}

/** 这条 work 的状态前进了：忘掉它的白试次数。 */
function forgetKick(rt, workId) {
  if (typeof workId !== 'string' || workId === '') return
  kickTableOf(rt).delete(workId)
}

/**
 * 这条 `queued` 的 work **现在该不该为它叫醒一次**。
 *
 * ## 计数什么时候加
 *
 * 真实团队的实现审查指出第一版的记账时机错了：它按"闲置边命中一次"就 +1，于是
 * "一次派单成功前先来了 3 条闲置边"就会把预算吃光。这里的规则收窄成两条：
 *
 * 1. **状态前进了就清零**（由调用方的 {@link forgetKick} 做）；
 * 2. 同一条 work 每次判定只 +1 —— 也就是"叫醒一次、它还没动，算一次白试"。
 *
 * 这样"叫醒 → work 变成 running → 下次它不在 queued 里 → 清零"是自洽的：只有**真的没动**
 * 的才累积。
 *
 * ## 超限之后
 *
 * 返回 `kick: false` + `firstWarn: true`（只在**第一次**超限时为真）。调用方据此：
 * - 不再为这条 work 叫醒；
 * - 只告警一次（不是每条闲置边刷一行）；
 * - **继续往下走**，绝不因此冻住这个成员的其它排队任务。
 *
 * @param {object} rt
 * @param {string} workId
 * @returns {{ kick: boolean, attempt: number, firstWarn: boolean }}
 */
function kickDecisionOf(rt, workId) {
  if (typeof workId !== 'string' || workId === '') return { kick: false, attempt: 0, firstWarn: false }
  const table = kickTableOf(rt)
  const previous = table.get(workId)
  const attempt = (previous?.attempt ?? 0) + 1
  const exceeded = attempt > KICK_ATTEMPTS
  const firstWarn = exceeded && previous?.warned !== true
  table.set(workId, { attempt, warned: exceeded })
  return { kick: !exceeded, attempt, firstWarn }
}

/**
 * 一条 work 现在是什么状态（读不出来回 `null`）。
 *
 * 只用来回答一个问题："这条已经挂在任务上的 work，是不是还在队列里等人派？"
 * 读不出来时**不当成 `queued`** —— 那会让每次闲置边都白 kick 一次。
 *
 * @param {object} db 账本
 * @param {string} workId
 * @returns {Promise<string | null>}
 */
async function workStatusOf(db, workId) {
  if (typeof workId !== 'string' || workId === '') return null
  try {
    if (typeof db?.getWork !== 'function') return null
    const work = await db.getWork(workId)
    return isRecord(work) && typeof work.status === 'string' ? work.status : null
  } catch {
    return null
  }
}

/**
 * 挑一条**明确指给这个成员**的、可以派的任务。
 *
 * 与 `tasks.js` 的 `pickTask` 的第 1–3 条规则同构，但**去掉**第 4 条（无主退路）：
 * 群逻辑只负责把它替用户排队的那条补上 work，不替用户把无主的活分配给人。
 *
 * @param {object} team - 名册。
 * @param {string} agentId
 * @returns {object | null}
 */
function pickQueuedFor(team, agentId, options = {}) {
  const exclude = new Set(Array.isArray(options.exclude) ? options.exclude : [])
  const tasks = isRecord(team?.tasks) ? team.tasks : {}
  const mine = Object.values(tasks)
    .filter((task) => isRecord(task) && task.status === 'pending' && task.assignee === agentId)
    .filter((task) => !exclude.has(task.id))
    .filter((task) => unsatisfiedDependencies(team, task).length === 0)
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
  return mine[0] ?? null
}

/**
 * 这个成员一次闲置边最多能补几条 work（设计 §3.4f / 评审 H-2）。
 *
 * ## 为什么从 `rt.botOf` 读，而不是在 `group.js` 里读 `bots/`
 *
 * 补单发生在**团队锁内**（`rt.mutateTeam` 的回调里）。锁内再去读 `bots/` 是第二次 IO，
 * 而且是另一个目录的锁 —— 两把锁互相等是最难查的一类挂死。`rt.botOf` 由装配层给，
 * 它读一次内存快照就够。
 *
 * ## 老装配上没有这个入口
 *
 * 返回 1 —— 与改造前"一次只补一条"逐字一致。这一步不能让老装配**更快**或**更慢**，
 * 只能让它**不变**。
 *
 * @returns {number} 正整数上限
 */
function concurrencyLimitOf(rt, teamId, agentId) {
  let bot
  try {
    bot = typeof rt?.botOf === 'function' ? rt.botOf(teamId, agentId) : undefined
  } catch {
    bot = undefined
  }
  if (!isRecord(bot)) return 1
  const wanted = bot.maxConcurrentTasks
  if (!Number.isInteger(wanted) || wanted < 1) return 1
  return Math.min(wanted, 16)
}

/** 闲置边回调的返回（Task 18 用它决定要不要 kick，也用它显示"为什么没动"）。 */
export const IDLE_ACTION = Object.freeze({
  /** 补上了一条 work —— 调用方应当 `kickAgent`。 */
  KICK: 'kick',
  /** 什么都不用做（正常）。 */
  NOTHING: 'nothing',
  /** 环境不允许 / 故障 —— 应当显示或告警。 */
  BLOCKED: 'blocked',
})

/**
 * 把"闲置边 → 补派排队任务"接成一条事件回调（给 Task 18 装配用）。
 *
 * 返回值多一个 **`action`**，让装配层不用自己按 `reason` 分支：
 *
 * | `action` | `outcome.reason` | 装配层该做什么 |
 * |---|---|---|
 * | `kick` | `queued-promoted` / **`work-queued`** | `scheduler.kickAgent(teamId, agentId)` |
 * | `nothing` | `nothing-queued` / `already-has-work` / `busy` / `reconciled` | 不动 |
 * | `blocked` | `blocked` / `team-halted` / `team-staged` / **`kick-exhausted`** / 故障类 | 显示给用户 / 告警 |
 *
 * `work-queued` 与 `queued-promoted` 都回 `kick`，但含义不同：前者**没有新建** work
 * （那条本来就在队列里，只是没人叫醒过），后者新建了。`promoted` 字段区分它们。
 *
 * **不抛**：它是事件回调，一次失败不该把泵打崩。失败原因走 `warn`。
 *
 * @param {GroupRuntime} rt
 * @returns {(teamId: string, agentId: string) => Promise<object>} **不抛**的回调。
 */
export function createGroup(rt) {
  /**
   * @returns {Promise<{ action: string, outcome: object | null, error?: string }>}
   */
  return async function onIdleEdge(teamId, agentId) {
    try {
      const outcome = await onMemberIdle(rt, teamId, agentId)
      if (outcome.ok === true) {
        return { action: IDLE_ACTION.KICK, outcome }
      }
      const blocked = ['blocked', 'team-halted', 'team-staged', 'unknown-agent', 'team-not-found',
        'ledger-unavailable', 'write-failed', 'kick-exhausted']
      const action = blocked.includes(outcome.reason) ? IDLE_ACTION.BLOCKED : IDLE_ACTION.NOTHING
      if (action === IDLE_ACTION.BLOCKED) {
        warn(rt, `闲置边 ${teamId}/${agentId}：${outcome.reason}${outcome.detail === undefined ? '' : `（${outcome.detail}）`}`)
      }
      return { action, outcome }
    } catch (error) {
      const detail = String(error?.message ?? error)
      warn(rt, `闲置边回调抛错（已吞掉，不影响调度）：${detail}`)
      return { action: IDLE_ACTION.BLOCKED, outcome: null, error: detail }
    }
  }
}

/**
 * **群通道**：唯一能把"这是用户说的话"交给 {@link onUserMessage} 的入口。
 *
 * 造出来的对象持有 {@link userTurnToken} 凭据，把它交给**用户那一侧**（Task 17 的 HTTP
 * 路由）；Agent 侧（Task 19/20 的工具）拿不到它 —— 它们只该调 {@link postToGroup}。
 *
 * @example
 * // Task 17（HTTP）：人类在群页面里发的消息
 * const channel = createGroupChannel(rt)
 * const result = await channel.say(teamId, text, { idempotencyKey: requestId })
 *
 * // Task 19/20（工具）：成员/Lead 说话 —— 永远走这里，不进 parseMentions
 * await postToGroup(rt, teamId, agentId, text)
 *
 * @param {GroupRuntime} rt
 * @returns {{
 *   say: (teamId: string, text: string, options?: { idempotencyKey?: string }) => Promise<object>,
 *   readonly kind: 'user-channel',
 * }}
 */
export function createGroupChannel(rt) {
  const turn = userTurnToken()
  // 每造一个通道都记一笔（诊断表，模块私有、不出导出面）。它不是判据 ——
  // 判据是 `USER_TURNS` 的成员资格 —— 它只是让"有人多造了一个通道"这件事**看得见**：
  // `createGroupChannel` 的任何持有者都能在 `rt.warn` 里看到这一行，而 `rt.warn` 是装配层
  // 接的日志。契约（§9.2）是"只允许 Task 17 调一次"，所以第二次之后就是一条告警。
  CHANNEL_OPENED += 1
  CHANNEL_TOKENS.set(turn, CHANNEL_OPENED)
  if (CHANNEL_OPENED > 1) {
    warn(rt, `createGroupChannel 第 ${CHANNEL_OPENED} 次被调用：契约要求只有 Task 17（群输入框那一侧）调用一次；`
      + '每一把通道都是一个独立的"用户凭据"持有者，多造一把就是多一个能冒充用户的人')
  }
  const channel = Object.freeze({
    kind: 'user-channel',
    /**
     * 用户在群里说了一句话。语义与 {@link onUserMessage} 完全一致（它就是它）。
     * @returns {Promise<object>}
     */
    say(teamId, text, options = {}) {
      return onUserMessage(rt, teamId, text, turn, options)
    },
  })
  CHANNEL_TURN.set(channel, turn)
  return channel
}

/**
 * 只读诊断：这套模块造了几把通道、每把绑的是第几号令牌。
 *
 * 令牌**本身**不出导出面。它存在的唯一理由是让"两把通道是不是共用一个令牌"这件事
 * **可以被断言**（审查的变异 X3 正是"多个通道共用一个令牌"）：
 *
 * ```js
 * const a = createGroupChannel(rt)
 * const b = createGroupChannel(rt)
 * channelDiagnostics(a).tokenId !== channelDiagnostics(b).tokenId   // 必须是两个
 * ```
 *
 * @param {object} [channel] - 某个通道；给了就额外报它自己的 `tokenId`。
 * @returns {{ opened: number, tokens: number[], tokenId?: number }}
 */
export function channelDiagnostics(channel) {
  const tokens = [...CHANNEL_TOKENS.values()].sort((left, right) => left - right)
  if (channel === undefined) return { opened: CHANNEL_OPENED, tokens }
  const turn = CHANNEL_TURN.get(channel)
  return {
    opened: CHANNEL_OPENED,
    tokens,
    tokenId: turn === undefined ? -1 : (CHANNEL_TOKENS.get(turn) ?? -1),
  }
}

