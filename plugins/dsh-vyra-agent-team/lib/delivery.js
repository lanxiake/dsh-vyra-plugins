/**
 * 投递层（规格 §5.1 / §5.2 / §5.3）：把一个字符串真正送进某个 Agent 的会话。
 *
 * 这是整个插件里最危险的一段代码 —— 它决定 Agent 之间的话**会不会丢、会不会说两遍**。
 * 所以本模块的每条设计都围绕两个失败模式写：
 *
 * | 失败模式 | 症状 | 本模块怎么防 |
 * |---|---|---|
 * | **丢信** | 成员再也不会被叫醒，而账本上还有一条 `queued` | 领了就必须有出口：投递失败 → `releaseInbox`；`delivered_at` 只在投递 API 返回之后才写 |
 * | **说两遍** | 同一个任务被做两次，副作用翻倍 | 只投**自己领到租约**的那一行；已 `delivered_at` 的行永远不再进候选 |
 *
 * ## 车道：只有 `followup` 与 `steer`
 *
 * 规格 §5.1：`followup` 进 `nextTurn` 队列（当前 turn 结束后开新 turn），`steer` 进
 * `nextStep` 队列（下一个模型步就插入）。**默认派活、结果回传、叫醒一律走 `followup`**；
 * `steer` 只给"用户插话、正在跑的这一轮要改方向"用。
 *
 * 由此得到一条容易被写错的结论：**"Agent 正在跑"不是失败条件**。`followup` 的全部语义就是
 * "排到下一 turn"，所以正在跑的成员收到派活时本该排队 —— 会丢信、会并发两个 turn 的写法
 * 恰恰是"看到 running 就改用 steer 或报错"。本模块因此**不读活体状态**（`agent.status`
 * 一次都不看），`members/presence.js` 的 `isAvailable` 是调度器的判据，不是投递的。
 *
 * ## 幂等：**降级分支**，以及为什么必须降级
 *
 * 规格 §5.3 写的是"投递时带幂等键，由宿主去重"。**宿主没有这个能力**：
 *
 * - `followup` / `steer` 的类型是 `followup(message: UserMessage): void`
 *   （`dsh-agent/src/runtime-types.ts:252`），只有一个形参；
 * - `dsh-agent-loop` 的实现是 `followup(input) { this.send(input, 'next-turn', true) }`，
 *   第二个实参被**丢掉**；
 * - 去重只发生在 inbox，且认的是 `message.id`，而 `createUserMessage` 每次都生成新 uuid。
 *
 * T-1 探针实测（规格 附 B）：同 key 连发两次 = 两条 `user/message`。所以本模块：
 *
 * 1. **只给 `followup` / `steer` 传一个实参**。传第二个不会去重，只会让后来读代码的人以为
 *    我们会去重 —— 一个"看起来更安全"的假象比没有更危险。测试里钉了实参个数。
 * 2. 把 `key` 写进 `message.source.idempotencyKey` —— 那是**我们自己的账键**：入模确认
 *    （P2）与重启对账扫事件时靠它认领是哪一次投递。
 * 3. 去重的真正依据是**账**：`inbox` 的 `claimed_at`（谁领走了、什么时候）/ `delivered_at`
 *    （投出去了没有）/ `acked_at`（模型看见了没有）。三列都在 `state/db.js`，本模块只按
 *    "只在投递 API 返回后写 delivered" 这一条使用它们。
 * 4. 每次投递的 key 都**追加 inbox 行号**（`<调用方的 key>#<inboxId>`），于是同一个调用方
 *    的 key 在两次不同投递里一定是两个不同的值 —— 否则 source 里会出现"看起来是同一个请求"
 *    的两个 id，而宿主照样投两条。
 *
 * ## 投递成功，`flush` 失败：算**成功**
 *
 * `ctx.sessions.flush(agent.session)` 是 ds-bot 投递后的最后一步（`delivery.js:378,389`）：
 * 把驻留的会话真正推起来。它**不是**投递本身 —— `followup` 返回时消息已经在会话队列里了。
 *
 * 所以：
 *
 * - 判成**失败**会 `releaseInbox`，60 秒后同一封信被再投一次 → **说两遍**；
 * - 判成**成功**最坏是"消息在队列里，但下一个 `agent/status` 边才被推起来" —— 慢，不丢。
 *
 * 我们选后者，并把这次 flush 失败记进结果的 `warnings`（`flush-failed`），同时**释放租约**
 * 而不是留着：租约只保护"投递尚未成立"的那一段，投递已成立还留着它，只会让对账把一条
 * 已投递的行误读成"投递中断"。**不重试 flush**：重试会把"投递"与"唤醒"耦合死，而唤醒由
 * 调度器的 status 边负责。
 *
 * ## 结果形状：判别式对象，不用异常表达正常分支
 *
 * ```
 * { ok: true,  key, inboxId, inboxIds, deliveredAt, warnings, flushError? }
 * { ok: false, reason, detail?, inboxIds, error? }
 * ```
 *
 * `reason` 是稳定的原因码（{@link DELIVERY_FAILURE}），调用方按码分支、不匹配文案。
 * `deliver` **只在编程错误**（例如 `db` 都没有）时可能抛，其余一律回对象。
 *
 * @module dsh-vyra-agent-team/delivery
 */
import { randomUUID } from 'node:crypto'

/**
 * inbox 的 `kind` 与投递车道的对应：`deliver` 不自己发明 kind。
 *
 * `db.js` 的 `inbox.kind` 是 `request | reply | note | control`（规格 §3.3），而**车道**
 * 是 `followup | steer`（规格 §5.1）。两者正交：一条 `request` 可以是 `followup`（默认
 * 派活）也可以是 `steer`（用户要求立刻改方向）。本模块只关心车道。
 */

/** 两条车道的名字。字符串值就是给调用方用的枚举。 */
export const DELIVERY_KIND = Object.freeze({
  /** 进 `nextTurn` 队列：当前 turn 结束之后开新 turn。默认派活 / 结果回传 / 群消息 / 叫醒。 */
  FOLLOWUP: 'followup',
  /** 进 `nextStep` 队列：下一个模型步就插入。只给用户插话。 */
  STEER: 'steer',
})

/**
 * 失败原因码 —— **接口的一部分**，调度器（Task 14）按它分支，所以值不能随手改。
 * @type {Readonly<Record<string, string>>}
 */
export const DELIVERY_FAILURE = Object.freeze({
  /** 参数不合法（kind 不认识、key 是空串、text 不是字符串…）。什么都没做。 */
  BAD_INPUT: 'bad-input',
  /** 领不到可投递的信：没有 pending 的行，或它们都还在别人的租约里。什么都没投。 */
  NO_CLAIM: 'no-claim',
  /** 宿主对象上没有 `followup` / `steer`（宿主版本不对，或注册表交回了一个形状不对的对象）。 */
  UNSUPPORTED: 'unsupported',
  /** `agent.followup` 抛错。租约已释放，下一轮可重投。 */
  FOLLOWUP_FAILED: 'followup-failed',
  /** `agent.steer` 抛错。租约已释放，下一轮可重投。 */
  STEER_FAILED: 'steer-failed',
  /**
   * `markInboxDelivered` 写不进去。**信已经进了会话**，但账上没记 —— 所以必须在 `detail`
   * 里说清楚，并且照样释放租约（宁可对账时可能重投一次，也不静默丢一次）。
   */
  RECORD_FAILED: 'record-failed',
})

/**
 * 结果里的警告码：投递**成立**了，但有一件事没做到。
 * @type {Readonly<Record<string, string>>}
 */
export const DELIVERY_WARN = Object.freeze({
  /** `sessions.flush` 抛错：消息在队列里，但要等下一个 status 边才被推起来。 */
  FLUSH_FAILED: 'flush-failed',
  /** `rt.sessions` 不存在：本模块没 flush，必须让调用方知道。 */
  SESSIONS_MISSING: 'sessions-missing',
  /**
   * `followup` 返回之后 `released` 那一步也失败了：租约没清掉，但 `delivered_at` 已写，
   * 所以不会被重投。记下来是为了让对账知道"这一行的 claimed_at 是残留"。
   */
  RELEASE_FAILED: 'release-failed',
})

/** 投递进会话的消息 `source.kind`。入模确认（P2）与事件扫描靠它认领。 */
export const MESSAGE_SOURCE_KIND = 'agent-team'

// ---------------------------------------------------------------------------
// 渲染（规格 §9.2 的回执文案）
// ---------------------------------------------------------------------------

/**
 * 名字的包裹符号。用「」而不是引号：
 *
 * - 名字里可以有空格（Review Focus #1 的 `小 王`），所以**不能**用空格分隔出名字边界；
 * - 名字里可以有引号、括号、emoji，所以包裹符必须是模型与人都不会误读的一种；
 * - 「」是中文的引号，本插件的所有文案都是中文，「」读起来是一句话的一部分而不是噪音。
 *
 * **只包裹，不归一化**：不改大小写、不折叠空格、不截断。名字是身份，改一个字符就是另一个
 * Agent（`mentions.js` 的重名判定就是这么定的）。名字主要供人看；`mentions.js` 解析的是
 * 群消息里的 `@Name`，与本模块的消息头无关，所以这里不调它的规范化。
 */
const wrap = (name) => `「${name}」`

/**
 * 断言一个必填的、非空的字符串参数。
 * @param {unknown} value
 * @param {string} what - 出错信息里的名字（必须是调用方能照着改的那个参数名）。
 * @returns {string}
 */
function required(value, what) {
  if (typeof value !== 'string' || value === '') {
    throw new TypeError(`${what} 必须是非空字符串，收到 ${JSON.stringify(value)}`)
  }
  return value
}

/**
 * 派活消息（规格 §9.2）：消息头 + 正文。
 *
 * 文案逐句对应一个**架构事实**，不是客套话：
 *
 * - "已把 #W12 派给「后端」" → 有工作编号，模型能引用它；父 work 靠它结算。
 * - "它的结果会自动回来并关闭这个 work；不要等待或轮询" → ds-bot `tools.js:543` 的原话
 *   （"Its result returns automatically and closes the work when done; do not wait or poll"）。
 *   **为什么要教**：DSH 里子结果回来会开一个新 turn；模型若不知道，会一直空转轮询 ——
 *   这是 P0 最贵的浪费。
 * - "你把所有事情都交出去之后，结束你的轮次——每完成一个子任务都会把你带回来"
 *   → `tools.js:546` 的语义。**只在有父 work 时出现**：那是"结果会回来"成立的前提。
 *   用户直接派给成员的没有父，结果不会自动回来，教它结束轮次就是把它晾在那里。
 * - 第二行 `[工作 #W12]` 是机器可读的标记：即使模型只读正文，`workRef` 也还在。
 *
 * @param {{ fromName: string, toName: string, workRef?: string | null, goal: string }} input
 * @returns {string}
 */
export function renderDispatch({ fromName, toName, workRef, goal }) {
  const from = required(fromName, 'fromName')
  const to = required(toName, 'toName')
  const body = required(goal, 'goal')
  const ref = typeof workRef === 'string' && workRef !== '' ? workRef : null

  const head = ref === null
    ? `「${from}」派给你一个任务`
    : `已把 ${ref} 派给 ${wrap(to)}`
  const tail = ref === null
    ? '它没有父工作：做完之后在你的回答里写清楚结果。不要等待或轮询。'
    : `它的结果会自动回来并关闭这个 work；不要等待或轮询。\n`
      + `你把所有事情都交出去之后，结束你的轮次——每完成一个子任务都会把你带回来。`

  return [head, `来自：${wrap(from)}　交给：${wrap(to)}　工作：${ref ?? '（无编号）'}`, tail, '', body].join('\n')
}

/**
 * 结果回传消息：一个成员把某个 work 的结果交给调用方。
 *
 * 结构标记：**第一行以工作编号开头**。父会话靠它把结果对回 work（模型也会先读第一行），
 * 所以它必须排在最前面，且不允许被"来自某某"之类的前缀挤下去。
 *
 * @param {{ fromName: string, workRef: string, text: string }} input
 * @returns {string}
 */
export function renderReply({ fromName, workRef, text }) {
  const from = required(fromName, 'fromName')
  const ref = required(workRef, 'workRef')
  if (typeof text !== 'string') throw new TypeError(`text 必须是字符串，收到 ${typeof text}`)
  return `${ref} ${wrap(from)} 交回了结果。\n\n${text}`
}

/**
 * 控制消息：面板上的写操作、取消、halt、审批结果等**不由模型发起**的通知（规格 §12.3）。
 *
 * 结构标记：第一行是 `[控制]`。它与派活、结果共用同一个会话，模型必须一眼能分清"这是系统
 * 在告诉我一件事"而不是"又派了一个活"—— 否则一个取消通知会被当成新任务。
 *
 * @param {{ what: string, reason?: string | null }} input
 * @returns {string}
 */
export function renderControl({ what, reason }) {
  const headline = required(what, 'what')
  const why = typeof reason === 'string' && reason !== '' ? reason : null
  // 没有原因时明说没有，而不是留一行空的"原因："（那种行模型会当成"原因被吃掉了"）。
  // 行序固定：① `[控制]` 标记行 ② 事件本身 ③ 原因。测试按行号钉这个结构。
  return `[控制]\n${headline}\n${why === null ? '（没有给出原因）' : `原因：${why}`}`}

// ---------------------------------------------------------------------------
// 消息体
// ---------------------------------------------------------------------------

/**
 * 造一条进会话的 `UserMessage`。
 *
 * ## 为什么不调宿主的 `createUserMessage`
 *
 * 它来自 `@deepseek-ai/dsh-llm`，而本插件的测试跑在**没有宿主**的环境里（与
 * `members/materialize.js` 的 `noteMessage` 同一个理由：插件不 import 宿主包，宿主 ABI
 * 不保证）。所以这里就地造成**同形**的对象，并把两个关键字段的来源写清楚：
 *
 * - `id`：**每条消息一个新 uuid**。宿主 inbox 按 `message.id` 去重（`dsh-agent-loop`
 *   `if (ids.has(message.id)) throw`），所以复用 id 会让第二条投递被当成"重复"**拒掉**
 *   —— 那是**丢信**的另一种写法。也因此 id 不能由 `key` 推出。
 * - `role: 'user'`：Agent 之间的消息在 DSH 里就是 user 消息（`followup` 收的就是它）。
 * - `source`：带 `kind` 与这次的 `key`，供入模确认与重启对账认领。
 *
 * @param {object} input
 * @returns {{ id: string, role: 'user', content: Array<{type: 'text', text: string}>, source: object }}
 */
export function deliveryMessage({ text, key, workId, kind, fromName, toName, workRef }) {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: {
      kind: MESSAGE_SOURCE_KIND,
      // 我们自己账上的键 —— **不是**给宿主去重用的（宿主根本不读它，见模块注释）。
      idempotencyKey: key,
      workId,
      lane: kind,
      ...(typeof fromName === 'string' && fromName !== '' ? { senderName: fromName } : {}),
      ...(typeof toName === 'string' && toName !== '' ? { recipientName: toName } : {}),
      ...(typeof workRef === 'string' && workRef !== '' ? { workRef } : {}),
    },
  }
}

// ---------------------------------------------------------------------------
// 投递
// ---------------------------------------------------------------------------

/** 文本长度上限：与 ds-bot 的 `TEXT_SHOW_MAX` 同一量级。超长的正文由工具层截成附件。 */
const TEXT_WARN_LENGTH = 20_000

/** 某个车道在 agent 上的方法名。 */
const LANE_METHOD = Object.freeze({
  [DELIVERY_KIND.FOLLOWUP]: 'followup',
  [DELIVERY_KIND.STEER]: 'steer',
})

/** 车道对应的失败原因码。 */
const LANE_FAILURE = Object.freeze({
  [DELIVERY_KIND.FOLLOWUP]: DELIVERY_FAILURE.FOLLOWUP_FAILED,
  [DELIVERY_KIND.STEER]: DELIVERY_FAILURE.STEER_FAILED,
})

/** 错误的可读文本。 */
const messageOf = (error) => String(error?.message ?? error)

/** 一个失败结果（判别式，永远带上"影响的是哪几行"）。 */
const failed = (reason, extra = {}) => ({ ok: false, reason, inboxIds: [], ...extra })

/**
 * 调一次 `releaseInbox`，失败**不掩盖**原来的结果，但要记一笔。
 * @returns {Promise<string | null>} 失败时返回一句人话，成功返回 null。
 */
async function releaseQuietly(db, ids) {
  try {
    await db.releaseInbox(ids)
    return null
  } catch (error) {
    return `releaseInbox 失败：${messageOf(error)}（delivered_at 未写，租约到期后可重投）`
  }
}

/**
 * 把一个字符串送进某个 Agent 的会话。**失败时信回到可投递状态**。
 *
 * ## 顺序（每一步为什么必须在这一位）
 *
 * ```
 * ① 校验参数                       ← 拒绝要发生在碰账之前，否则会留下租约
 * ② pendingInbox → claimInbox       ← 只投自己领到租约的那一行（防重复）
 * ③ agent.followup(msg) / steer(msg) ← 一个实参，见模块注释
 * ④ markInboxDelivered              ← 投递 API 返回之后才写（防丢信）
 * ⑤ claimInbox 清租约（1）           ← 账已终局，租约不该再挂着
 * ⑥ sessions.flush                  ← 唤醒；失败只警告（见模块注释的裁定）
 * ```
 *
 * `markInboxDelivered` 在**同步调用返回之后**才写：`followup` 是同步的（返回 `void`），
 * 它一返回，消息就已经进了会话队列。所以在它之前写 `delivered_at` 会把"投递中崩溃"的
 * 唯一保障（租约到期后可重投）关掉。
 *
 * @param {object} rt - 宿主侧的服务（只用到 `sessions.flush`；`sessionController` **绝不用**）。
 * @param {object} input
 * @param {object} input.db - `state/db.js` 的 `openDb` 返回值。
 * @param {string} input.workId - 这条投递属于哪个 work。
 * @param {'followup'|'steer'} input.kind - 车道。
 * @param {string} input.text - 已经被 `render*` 渲染好的完整消息文本。
 * @param {string} input.key - **我们自己的账键**（不是给宿主的幂等键）。
 * @param {object} input.agent - 宿主的 Agent（要有 `session`，以及 `followup` 或 `steer`）。
 * @param {string} [input.fromName] - 写进 `source.senderName`（只用于对账与 UI）。
 * @param {string} [input.toName] - 写进 `source.recipientName`。
 * @param {string} [input.workRef] - 写进 `source.workRef`。
 * @returns {Promise<object>} 见模块注释的"结果形状"。
 */
export async function deliver(rt, { db, workId, kind, text, key, agent, fromName, toName, workRef }) {
  // ① 参数。全部在碰账之前：一个被拒绝的请求不许留下 60 秒的租约。
  if (db === null || typeof db !== 'object' || typeof db.pendingInbox !== 'function') {
    return failed(DELIVERY_FAILURE.BAD_INPUT, { detail: 'db 必须是 state/db.js 的 openDb 返回值' })
  }
  if (kind !== DELIVERY_KIND.FOLLOWUP && kind !== DELIVERY_KIND.STEER) {
    return failed(DELIVERY_FAILURE.BAD_INPUT, { detail: 'kind 必须是 followup / steer 之一' })
  }
  if (typeof workId !== 'string' || workId === '') {
    return failed(DELIVERY_FAILURE.BAD_INPUT, { detail: 'workId 必须是非空字符串' })
  }
  if (typeof key !== 'string' || key === '') {
    return failed(DELIVERY_FAILURE.BAD_INPUT, { detail: 'key 必须是非空字符串（没有账键的投递没法事后对账）' })
  }
  if (typeof text !== 'string' || text === '') {
    return failed(DELIVERY_FAILURE.BAD_INPUT, { detail: 'text 必须是非空字符串' })
  }
  const method = LANE_METHOD[kind]
  if (agent === null || typeof agent !== 'object' || typeof agent[method] !== 'function') {
    return failed(DELIVERY_FAILURE.UNSUPPORTED, { detail: `agent 上没有 ${method}（宿主版本不对，或注册表交回的形状不对）` })
  }
  if (agent.session === undefined || agent.session === null) {
    return failed(DELIVERY_FAILURE.BAD_INPUT, { detail: 'agent.session 缺失：投递之后没法 flush' })
  }

  // ② 领信。`pendingInbox` 已经把"已投递"和"别人还持有的租约"排除掉了，所以这里看到的
  //    第一行就是**现在**能投的那一封。一次只投一封：多封一起投时，失败之后哪几封进了会话
  //    就说不清了，而重复投递正是从"说不清"开始的。
  let pending
  try {
    pending = await db.pendingInbox(workId)
  } catch (error) {
    return failed(DELIVERY_FAILURE.NO_CLAIM, { detail: `读 pendingInbox 失败：${messageOf(error)}`, error })
  }
  const row = pending?.[0]
  if (row === undefined) return { ok: false, reason: DELIVERY_FAILURE.NO_CLAIM, inboxIds: [] }

  const inboxId = row.id
  const ids = [inboxId]
  try {
    await db.claimInbox(ids)
  } catch (error) {
    return failed(DELIVERY_FAILURE.NO_CLAIM, { detail: `claimInbox 失败：${messageOf(error)}`, error })
  }

  // 每次投递一个唯一的账键（见模块注释第 4 条）。
  const uniqueKey = `${key}#${inboxId}`
  const warnings = []

  // ③ 投递。**一个实参**。
  const call = ({
    followup: (message) => agent.followup(message),
    steer: (message) => agent.steer(message),
  }[kind])
  let message
  try {
    message = deliveryMessage({ text, key: uniqueKey, workId, kind, fromName, toName, workRef })
    call(message)
  } catch (error) {
    const released = await releaseQuietly(db, ids)
    if (released !== null) warnings.push(DELIVERY_WARN.RELEASE_FAILED)
    return failed(LANE_FAILURE[kind], {
      detail: messageOf(error),
      inboxIds: ids,
      error,
      ...(released === null ? {} : { warnings }),
    })
  }

  // ④ 记账。投递 API 已经返回，所以这一步写失败**意味着信已经进去了**。
  let deliveredAt
  try {
    await db.markInboxDelivered(inboxId)
  } catch (error) {
    const released = await releaseQuietly(db, ids)
    if (released !== null) warnings.push(DELIVERY_WARN.RELEASE_FAILED)
    return failed(DELIVERY_FAILURE.RECORD_FAILED, {
      detail: `消息已经进了会话，但 delivered_at 写不进去：${messageOf(error)}`,
      inboxIds: ids,
      error,
      ...(released === null ? {} : { warnings }),
    })
  }
  deliveredAt = (await safeRows(db, workId)).find((item) => item.id === inboxId)?.deliveredAt ?? null

  // ⑤ 清租约。账已终局（`delivered_at` 在），租约继续挂着只会让对账把这一行误读成
  //    "投递中断"。失败不影响结果 —— 它不会被重投。
  if ((await releaseQuietly(db, ids)) !== null) warnings.push(DELIVERY_WARN.RELEASE_FAILED)

  // ⑥ 唤醒。失败**只警告**：见模块注释的裁定（判失败会导致重投 = 说两遍）。
  let flushError
  if (text.length > TEXT_WARN_LENGTH) {
    // 超长正文仍然投（截断比丢信更糟），但这是调用方该改的事，记一笔。
    warnings.push('text-too-long')
  }
  const sessions = rt?.sessions
  if (sessions === null || typeof sessions !== 'object' || typeof sessions.flush !== 'function') {
    warnings.push(DELIVERY_WARN.SESSIONS_MISSING)
  } else {
    try {
      await sessions.flush(agent.session)
    } catch (error) {
      warnings.push(DELIVERY_WARN.FLUSH_FAILED)
      flushError = messageOf(error)
    }
  }

  return {
    ok: true,
    key: uniqueKey,
    inboxId,
    inboxIds: ids,
    deliveredAt,
    messageId: message.id,
    warnings,
    ...(flushError === undefined ? {} : { flushError }),
  }
}

/**
 * 读这一条 work 的全部 inbox 行。读失败返回空数组（结果里的 `deliveredAt` 只是**回执**
 * 的附带信息，不是判据 —— 判据永远是 `ok`）。
 * @returns {Promise<object[]>}
 */
async function safeRows(db, workId) {
  try {
    return typeof db.__inboxRows === 'function' ? db.__inboxRows(workId) : []
  } catch {
    return []
  }
}
