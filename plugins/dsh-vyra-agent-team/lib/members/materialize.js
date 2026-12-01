/**
 * 物化（规格 §4.2）：把团队里的一条 Agent 定义变成一个**活的 root Session**。
 *
 * 这条链路上每一步都有个"看起来也行"的错误写法，所以每个决定都写在它旁边。
 *
 * ## 为什么是 `agents.create({ setup })`
 *
 * `sessionController.create()` 只回一个 sessionId，拿不到 `agentCtx`，人格只能靠预设文件；
 * `agents.create` 把 `agentCtx` 交给 `setup`，人格段与工具面就是**我们自己**挂上去的
 * （规格 §4.2 的表）。所以本模块是这条链路上唯一知道"这个成员是谁"的地方。
 *
 * ## 什么算"定义变了"（§4.3）
 *
 * `personaHash` 覆盖 persona + capabilities + denyTools + model + reasoningEffort。前四项是
 * 规格 §4.3 点名的；`reasoningEffort` 与 model 一起进 `agentOptions`，只改它而不重建就是
 * "按 A 模型建、按 B 模型跑"（`[S]` AgentTeams `members.js:590-592` 防的正是这个）。
 * name / role 是纯展示字段，不参与。
 *
 * `capabilities` / `denyTools` 在算 hash 之前先**规范化**（排序、去重）：声明顺序是噪音，
 * 否则有人在面板上把同一组能力拖了一下顺序，整个团队会全部重建会话。规范化只是
 * **同一性**的判据，真正注册时用的仍是目录顺序（`applyCapabilities` 自己会排）。
 *
 * ## 顺序：先判能不能，再建会话
 *
 * 一次物化在做任何 IO 之前就要能回答三个问题，否则会留下半个状态：
 *
 *   1. persona 是空的 → `empty-persona`（Review Focus #1：不允许存在"没有身份的 Agent"）；
 *   2. `capabilities ∩ denyTools` 非空 → `denied-declared-tools`。这一条**必须**在
 *      `agents.create` 之前判：`tools.restrict` 只遮继承来的全局工具，对本 scope 里
 *      `applyCapabilities` 刚注册的名字会接受但遮不住（Task 9 用真实 `ToolsService` 实测），
 *      结果是"用户写了 deny、模型照样看得见"，而且是静默的；
 *   3. 名册写不回去（别的窗口持有写权）→ `read-only`。先建会话再发现写不回去，就多了一条
 *      没人拥有的会话。
 *
 * ## 失败要交还会话
 *
 * `setup` 抛错、或者名册写不回去时，刚建出来的会话**在这里 dispose**：它是我们自己建的，
 * 而一个工具面/人格不对、或在名册里没有对应的会话，留着只会被当成"成员已经在了"。
 * 这与 §4.5 的"不 dispose 会话"不冲突 —— 那里说的是**正常物化出来的**会话交给宿主
 * 生命周期，这里说的是**失败的那一次**没有别人认识它。
 *
 * ## 并发：整个流程按**团队**串行
 *
 * 读名册 → 判定 → 建会话 → 写回，整条流程穿在一条按 `teamId` 串行的队列上。粒度是团队
 * 而不是成员，因为名册是**一整份 JSON**：每次落盘都是"读一遍 + 整份写回"，两个成员并发
 * 时后写的那次带着旧快照，会把对方刚写下的 `sessionId` 抹回 `null`（这是实测出来的，不是
 * 理论风险）。团队级串行让"读-改-写"成为一个整体，与名册的单写者锁粒度一致。
 *
 * 同一成员的两条并发调用也因此收敛：先到的建好并落盘，后到的读到它、判定为复用。没有
 * 这一条，一次 status 边加一次手动派活会各建一条会话，其中一条成为**没人拥有的孤儿**：
 * 它出现在 DSH 的会话列表里、用户能打开、却不是任何成员的。
 *
 * 这是进程内的队列，与 `[AT]` 的 `serializeMember` 同一套（`lib/keyed-queue.js`）；跨进程
 * 由名册的单写者锁负责，本模块不需要再发明一把。
 *
 * ## `resolveTool` 从哪来
 *
 * 宿主没有"按名字取一个可注册定义"的 API：`schemas()` 是剥掉 `execute` 的投影，
 * `register()` 要的是完整定义 + `output.render`，另一个 scope 里的注册也拿不到。所以定义
 * 由**注入**提供（`rt.resolveTool(name)`，或 `rt.tools` 这个容器）—— 这正是 Task 9 的接口，
 * 本模块不替它编一套，也不在这里假装"能力已经生效"。
 *
 * 没给提供方时，声明了的工具一个也放不上去。这时**不假装成功**：`applyCapabilities` 的
 * `failed` 让本次物化降级，`runtimeSetup.degraded` 里记下 `capability-tools`，逐个工具的
 * 原因记在 `failedTools`。降级仍然是 `ok: true` —— 人格挂上了，成员能干活，只是工具面比
 * 声明的小；把这个事实写进名册，UI 与下一次派活都看得见。
 *
 * ## `restrict` 那一层的结果照实记
 *
 * `restrictUnknownTools` 的四个桶里 `denied` / `unrestrictable` 是可依赖的，`unknown` 必须
 * 当成"仍然可见"。所以 `unknown` 非空时也降级（`unknown-tools`），并把 `deny.denied` /
 * `deny.unknown` 一起写进 `runtimeSetup`：用户在面板上写的 deny 有没有生效，是一个能查的
 * 事实，不是一个承诺。
 *
 * @module dsh-vyra-agent-team/members/materialize
 */
import { createHash } from 'node:crypto'

import { IDENTITY_SECTION } from '../constants.js'
import { createKeyedQueue } from '../keyed-queue.js'
import { applyCapabilities, restrictUnknownTools, toolsFor } from './capabilities.js'

/**
 * 人格段的 `order`（规格 §4.2 写死的那一个）。宿主的系统提示词是**按序拼接**、不存在覆盖
 * 语义（T-3），所以这个数字只需要与"我们自己的其它段"保持距离。
 */
export const IDENTITY_ORDER = 10100

/**
 * 失败的**稳定**原因码。调用方（调度器、面板）按码分支，所以它们是接口的一部分。
 * @type {Readonly<Record<string, string>>}
 */
export const MATERIALIZE_FAILURE = Object.freeze({
  /** persona 不是非空字符串。没有身份的 Agent 不许存在（Review Focus #1）。 */
  EMPTY_PERSONA: 'empty-persona',
  /** 声明的能力与 denyTools 撞了，建会话之前就拒绝（见模块注释）。 */
  DENIED_DECLARED_TOOLS: 'denied-declared-tools',
  /** `rt` 没有 `agents.create`（宿主服务缺失/未就绪）。 */
  NO_HOST: 'no-host',
  /** 团队不在磁盘上。 */
  TEAM_NOT_FOUND: 'team-not-found',
  /** 名册里没有这个 id 的成员。 */
  AGENT_NOT_FOUND: 'agent-not-found',
  /** 名册写不回去：本窗口没有写权（另一个 DSH 窗口持有）。 */
  READ_ONLY: 'read-only',
  /** `agents.create`（含它 await 的 `setup`）抛错。 */
  CREATE_FAILED: 'create-failed',
  /** 会话建好了，但写回名册失败。会话已交还宿主。 */
  WRITE_FAILED: 'write-failed',
})

/**
 * 降级码 —— 物化**成立**，但有一件事没做到，且这个事实必须被记住。
 * @type {Readonly<Record<string, string>>}
 */
export const DEGRADED = Object.freeze({
  /** 声明了的能力工具里至少有一个没放上去（看 `failedTools`）。 */
  CAPABILITY_TOOLS: 'capability-tools',
  /** 用户写的 deny 里至少有一个没被证实遮住（看 `deny.unknown`）。 */
  UNKNOWN_TOOLS: 'unknown-tools',
})

/**
 * 工具定义的来源，写进 `runtimeSetup.toolSource`。
 * @type {Readonly<Record<string, string>>}
 */
export const TOOL_SOURCE = Object.freeze({
  /** 调用方注入了 `resolveTool`（或 `tools` 容器）。 */
  INJECTED: 'injected',
  /** 没注入：能力工具一个都放不上去。 */
  NONE: 'none',
})

/**
 * 冲突的措辞（导出给测试与 UI 共用同一句）。必须把两条出路都说出来：把能力里这一项拿掉，
 * 或者把 denyTools 里这一条拿掉 —— 替用户猜一个是不对的。
 */
export const denyConflictsDetail = names =>
  `denyTools 与 capabilities 撞了：${names.join(', ')}。声明了要给它这项能力、又明确屏蔽了它的工具，`
  + '这不是可以猜的取舍：把能力里的这一项拿掉，或者把 denyTools 里这一条拿掉。'

/**
 * 旧会话收到的说明（规格 §4.3："在旧会话上留一条 note 说明已按新定义重启"）。
 *
 * 先说**发生了什么**，再说**接下来去哪儿**：这个会话不会再被派活，结果也不该发到这里来
 * —— 否则旧会话会在拿到一条 note 之后继续回话，而那一轮没有人在听。
 * @param {string} oldSessionId
 * @param {string} newSessionId
 * @returns {string}
 */
export const RESTART_NOTE = (oldSessionId, newSessionId) =>
  '你的定义（人格/能力/模型）已经更新，已按新定义重启：本会话不再接新活，之后的工作在新的会话里继续。'
  + `\n（本会话 ${oldSessionId} 保留阅读；新的会话是 ${newSessionId}，不必在这里回话。）`

/**
 * 申请单的有效期。一个进程在 `create` 中途被杀，名册里会留一张没人兑现的申请单；过了
 * 这个时间，下一次物化就当它不存在、正常重建 —— 没有这一条，那个成员就永远物化不出来。
 */
export const BOOKING_TTL_MS = 120_000

/** 造一个带稳定 `code` 的错误。 */
function codedError(code, message, { cause } = {}) {
  const error = new Error(message)
  error.code = code
  if (cause !== undefined) error.cause = cause
  return error
}

/**
 * 造一个带稳定 `code` 的错误，供调用方（调度器）在回滚一次派单时与这里判的用同一套码。
 * 本模块自己**不抛**它 —— 结果对象是唯一出口。
 * @param {string} code
 * @param {string} message
 * @param {{ cause?: unknown }} [options]
 * @returns {Error}
 */
export function MaterializeError(code, message, { cause } = {}) {
  return codedError(code, message, { cause })
}

/** 错误的可读文本（写进结果的 `detail` / 告警）。 */
function messageOf(error) {
  return String(error?.message ?? error)
}

/** 一个非空字符串？ */
const filled = value => typeof value === 'string' && value.trim() !== ''

// ---------------------------------------------------------------------------
// 定义指纹
// ---------------------------------------------------------------------------

/**
 * 规范化一组名字：去重、丢掉空串与非字符串、按**码位**排序。
 *
 * 排序是为了**同一性**（顺序不是定义的一部分），不是为了注册顺序 —— 注册时由
 * `applyCapabilities` 按目录顺序走。用默认的码位比较而不是 `localeCompare`：后者依赖本机
 * locale，同一份定义在两台机器上会算出两个 hash，于是同一份团队配置在一台机器上正常、
 * 在另一台上每次派活都重建会话。
 * @param {unknown} values
 * @returns {string[]}
 */
function normalizedNames(values) {
  if (!Array.isArray(values)) return []
  return [...new Set(values.filter(value => typeof value === 'string' && value !== ''))].sort()
}

/**
 * 一份定义的身份指纹（规格 §4.3）。
 *
 * 拼的是**带长度信息的规范 JSON**，不是字符串连接：`['files','shell']` 与
 * `['filesshell']` 拼起来是同一串字符，但它们是两份不同的定义。
 * @param {object} agent - 成员记录（`capabilities` / `denyTools` 允许是任意值）。
 * @returns {string} 64 位十六进制 sha256。
 */
export function personaHash(agent) {
  const model = agent?.model ?? null
  const payload = JSON.stringify([
    'agent-team/persona/1',
    typeof agent?.persona === 'string' ? agent.persona : null,
    normalizedNames(agent?.capabilities),
    normalizedNames(agent?.denyTools),
    model === null || typeof model !== 'object'
      ? null
      : [typeof model.provider === 'string' ? model.provider : null, typeof model.model === 'string' ? model.model : null],
    typeof agent?.reasoningEffort === 'string' && agent.reasoningEffort !== '' ? agent.reasoningEffort : null,
  ])
  return createHash('sha256').update(payload, 'utf8').digest('hex')
}

/**
 * 这个成员现在这条会话还能不能接着用（规格 §4.3）。
 *
 * `runtimeSetup` 缺失即"从来没物化过、或上一次物化失败了" —— 规格 §12.2 第 1 条：**宁可
 * 重建，也不要无工具限制地恢复**。hash 不一致即定义变过。
 * @param {object} agent
 * @returns {boolean}
 */
export function needsRematerialize(agent) {
  const runtimeSetup = agent?.runtimeSetup
  if (runtimeSetup === null || typeof runtimeSetup !== 'object') return true
  if (!filled(runtimeSetup.personaHash)) return true
  return runtimeSetup.personaHash !== personaHash(agent)
}

/**
 * 成员声明的能力 id（`capabilities` 里不是字符串的条目丢掉，不猜它是什么意思）。
 * @param {object} agent
 * @returns {string[]}
 */
function declaredCapabilityIds(agent) {
  const ids = agent?.capabilities
  if (!Array.isArray(ids)) return []
  return [...new Set(ids.filter(id => typeof id === 'string' && id !== ''))]
}

/**
 * 声明了的能力工具里，哪些被 `denyTools` 明确屏蔽了。
 *
 * 逐能力看它在**本平台**上的工具集（`toolsFor` 已经处理了 `shell` 的 pwsh/bash 分支），
 * 结果按目录顺序报出，让同一份冲突每次报出来都一样。
 * @param {object} agent
 * @param {string} [platform]
 * @returns {string[]}
 */
export function declaredToolConflicts(agent, platform = process.platform) {
  const denied = new Set(normalizedNames(agent?.denyTools))
  if (denied.size === 0) return []
  const conflicts = []
  for (const id of declaredCapabilityIds(agent)) {
    for (const name of toolsFor(id, platform)) {
      if (denied.has(name) && !conflicts.includes(name)) conflicts.push(name)
    }
  }
  return conflicts
}

// ---------------------------------------------------------------------------
// 结果形状
// ---------------------------------------------------------------------------

/** 一个失败结果。判别式对象，不抛异常表达正常分支。 */
const failed = (reason, detail, extra = {}) => ({
  ok: false,
  reason,
  detail,
  sessionId: null,
  reused: false,
  handle: null,
  ...extra,
})

/**
 * 读名册的失败 → 稳定的原因码。
 *
 * `read-only` 出现在**读**的时候，是"另一个窗口持有写权"（写入面降级为只读，读面正常）——
 * 那确实物化不了，但要说得出与"团队没了"不同的那一句。
 * @param {object} error
 * @returns {string}
 */
function readFailure(error) {
  return error?.code === 'read-only' ? MATERIALIZE_FAILURE.READ_ONLY : MATERIALIZE_FAILURE.TEAM_NOT_FOUND
}

/** 写回名册的失败 → 稳定的原因码。 */
function writeFailure(error) {
  if (error?.code === 'read-only') return MATERIALIZE_FAILURE.READ_ONLY
  if (error?.code === 'team-not-found') return MATERIALIZE_FAILURE.TEAM_NOT_FOUND
  return MATERIALIZE_FAILURE.WRITE_FAILED
}

// ---------------------------------------------------------------------------
// 入口
// ---------------------------------------------------------------------------

/**
 * `rt` 上被本模块用到的部分（规格 §4.2 的调用方契约）。
 *
 * @typedef {object} MaterializeRuntime
 * @property {(options: object) => Promise<{ agent: object, dispose?: () => Promise<void> }>} agents.create
 *   宿主 `ctx.agents`。`agents.get` 可选，用来问"那条会话还在不在"。
 * @property {() => object|null} [agents.get] 活体注册表（`ctx.agents.get(sessionId)`）。
 * @property {(teamId: string) => string} [workspacePathOf] 团队工作区目录（给 `meta.cwd`）。
 * @property {(teamId: string) => Promise<object>} readTeam 读名册（`team-not-found` 时抛错）。
 * @property {(teamId: string, team: object) => Promise<void>} writeTeam 整份写回名册。
 * @property {(name: string) => unknown} [resolveTool] 工具定义提供方（Task 9 的接口）。
 * @property {unknown} [tools] 定义容器（Map / 数组 / 按名字键的对象），`resolveTool` 的替补。
 * @property {string} [platform] 平台（测试接缝），默认 `process.platform`。
 * @property {(message: string) => void} [warn] 告警落点，缺省不写控制台。
 */

/**
 * 物化一个成员：复用、重建，或者判别式地失败。
 *
 * 同一成员的两次调用严格串行（见模块注释的并发一节），所以**只建一条会话**：先到的那个
 * 建好并落盘，后到的那个读到它、判定为复用。
 *
 * @param {MaterializeRuntime} rt
 * @param {string} teamId
 * @param {string} agentId
 * @returns {Promise<
 *   | { ok: true, sessionId: string, reused: boolean, handle: object, degraded: string[], unknownTools: string[] }
 *   | { ok: false, reason: string, detail: string, sessionId: null, reused: false, handle: null, conflicts?: string[] }
 * >}
 *   永远不抛（正常分支不靠异常表达）。`degraded` 非空时请看名册里的 `runtimeSetup`：
 *   那里有逐工具的原因。
 */
export function materialize(rt, teamId, agentId) {
  // ① 宿主服务：没有它就没有会话可建，也就不用读名册了。
  if (typeof rt?.agents?.create !== 'function') {
    return Promise.resolve(failed(MATERIALIZE_FAILURE.NO_HOST, 'rt.agents.create 不可用（宿主服务缺失或尚未就绪）'))
  }
  if (typeof rt.readTeam !== 'function' || typeof rt.writeTeam !== 'function') {
    return Promise.resolve(failed(MATERIALIZE_FAILURE.NO_HOST, 'rt 缺少 readTeam / writeTeam'))
  }
  // 键用**团队**而不是成员：每次落盘都是"读名册 + 整份写回"，两个成员并发时后写的那次会
  // 拿旧快照把对方的 sessionId 抹回 null。团队级串行让"读-改-写"成为一个整体，与名册
  // 单写者锁的粒度也一致。不用 `teamLockKey(root, teamId)`：那是 `withTeamLock` 的键，
  // 与它重名会被判成重入（见 `materializeQueue` 的说明）。
  const key = `agent-team:materialize:${String(teamId)}`
  return materializeQueue.run(key, () => materializeNow(rt, teamId, agentId))
}

/**
 * 物化队列：同一团队的整条流程不并发。见模块注释的并发一节。
 *
 * 队列在**模块级**而不是每次调用新建：两条并发调用必须落在同一个通道上才谈得上"串行"。
 *
 * ## 键：为什么不与 `withTeamLock` 重名
 *
 * `lib/keyed-queue.js` 的重入判据是**沿异步链累积的持有集合**（`AsyncLocalStorage`），而
 * 名册读写走的是 `team.js` 的 `withTeamLock(teamLockKey(root, teamId))`。只要物化在跑，
 * 它下面每一次 `readTeam` / `writeTeam` 都在这条链上 —— 如果这里的键与那个键相同，
 * `writeTeam` 里的 `withTeamLock` 会被判成"重入"抛 `lock-reentered`，而那条错会被当成
 * "写不进去"，于是物化静默失败。用带命名空间前缀的键是最简单的解法。
 */
const materializeQueue = createKeyedQueue()

/**
 * {@link materialize} 的本体（此刻同一成员没有别的物化在路上）。
 * @returns {Promise<object>}
 */
async function materializeNow(rt, teamId, agentId) {
  // ② 读名册，并做"能不能物化"的三项判定 —— 全在建会话之前。
  let team
  try {
    team = await rt.readTeam(teamId)
  } catch (error) {
    return failed(readFailure(error), messageOf(error))
  }
  const agent = team?.agents?.[agentId]
  if (!isRecord(agent)) {
    return failed(MATERIALIZE_FAILURE.AGENT_NOT_FOUND, `团队 ${JSON.stringify(teamId)} 的名册里没有 ${JSON.stringify(agentId)}`)
  }
  if (!filled(agent.persona)) {
    return failed(MATERIALIZE_FAILURE.EMPTY_PERSONA, 'persona 为空：没有身份的 Agent 不许存在（Review Focus #1）')
  }
  const conflicts = declaredToolConflicts(agent, rt.platform)
  if (conflicts.length > 0) {
    return failed(MATERIALIZE_FAILURE.DENIED_DECLARED_TOOLS, denyConflictsDetail(conflicts), { conflicts })
  }

  // ③ 活着的、定义没变的会话 → 复用。
  if (!needsRematerialize(agent)) {
    const live = liveHandle(rt, agent.sessionId, agent)
    if (live !== null) {
      return { ok: true, sessionId: agent.sessionId, reused: true, handle: live.handle, degraded: [], unknownTools: [] }
    }
  }

  // ④ 先确认名册写得回去，再建会话。"另一个窗口持有写权"是启动期的常态（规格 §13），而
  //    `agents.create` 要几百毫秒；先建会话再发现写不回去，就会留下一条没人拥有的会话
  //    （它出现在 DSH 的会话列表里、用户能打开、却不是任何成员的）。探法是把**一个字节
  //    都没改的**那份名册写回去：写权由 `writeTeam` 自己判（`isHeld(root)`），本模块不必
  //    知道锁在哪，也不必猜它是哪种失败。
  //
  //    写不进去就先别建；**此刻的根因本来就是"写不了"**，所以报写失败的原因，而不是
  //    绕去报会话建不成。
  let writable = true
  try {
    await rt.writeTeam(teamId, withAgent(team, agentId, agent))
  } catch (error) {
    writable = error
  }
  // 写不进去就不建会话：这条路径上一条会话都不该建（详见上面的注释）。
  if (writable !== true) return failed(writeFailure(writable), messageOf(writable), { cause: writable })

  // ⑤ 建会话。setup 里发生的一切由 `outcome` 带回来 —— setup 可能在 await 之后才跑完，
  //    所以在 create resolve 之前不能假设它做过任何事。
  const outcome = { persona: agent.persona, capabilityIds: declaredCapabilityIds(agent) }
  const workspacePath = typeof rt.workspacePathOf === 'function' ? rt.workspacePathOf(teamId) : undefined

  /** setup 的全部内容：人格段、能力目录、deny。 */
  const compose = agentCtx => {
    outcome.composed = true
    // 人格段：`text` 是函数，每次装配读的是**这一次**的定义（规格 §4.2 / §9.3：
    // 提示词前缀不在团队生命周期里改写，所以只有新会话才看得到新人格）。
    agentCtx.systemPrompt.section({
      name: IDENTITY_SECTION,
      order: IDENTITY_ORDER,
      text: () => outcome.persona,
    })
    // 能力目录：按目录在**这个 scope** 里注册（"删行"而非"deny"，规格 §3.5）。
    const applied = applyCapabilities(agentCtx, outcome.capabilityIds, definitionOptions(rt, agent))
    outcome.registeredTools = [...applied.registered]
    outcome.skippedTools = applied.skipped.map(entry => ({ name: entry.name, reason: entry.reason }))
    outcome.failedTools = applied.failed.map(entry => ({ name: entry.name, reason: entry.reason, detail: entry.detail }))
    // "有没有定义提供方"与"提供方给了几个定义"是两件事：前者看 `rt`，后者看结果。
    outcome.toolSource = hasDefinitionProvider(rt) ? TOOL_SOURCE.INJECTED : TOOL_SOURCE.NONE
    // deny：遮得住的遮，遮不住的照实记（Task 9 的契约表）。
    const denied = restrictUnknownTools(agentCtx, normalizedNames(agent.denyTools), warnLogger(rt))
    outcome.deny = {
      denied: [...denied.denied],
      unrestrictable: [...denied.unrestrictable],
      unknown: [...denied.unknown],
      failed: [...denied.failed],
    }
  }

  let handle
  try {
    handle = await rt.agents.create({
      meta: workspacePath === undefined ? {} : { cwd: workspacePath },
      ...(agent.model === null || typeof agent.model !== 'object' ? {} : { agentOptions: { ...agent.model } }),
      setup: compose,
    })
  } catch (error) {
    // create 与它 await 的 setup 是同一条链路：哪一步抛都是"这次没建成"。
    //
    // `setup` 已经跑过（`compose` 起过头）说明会话是**建出来之后**才失败的：宿主会自己
    // 回滚这条没发布的 Agent，但那条 Session 可能已经进了会话列表。拿不到 handle 就没法
    // 交还，所以只能把这件事记进 detail —— 不假装"什么都没建"。
    if (writable !== true) return failed(writeFailure(writable), messageOf(writable), { cause: writable })
    const partial = outcome.composed === true ? '（会话已经建出，宿主在建失败时自行回滚它）' : ''
    return failed(MATERIALIZE_FAILURE.CREATE_FAILED, `${messageOf(error)}${partial}`, { cause: error })
  }
  const sessionId = sessionIdOf(handle)
  if (writable !== true) {
    // 会话建出来了，但名册本来就写不回去：交还宿主，然后如实说写不进去。
    await disposeHandle(handle)
    return failed(writeFailure(writable), messageOf(writable), { cause: writable })
  }
  if (!filled(sessionId)) {
    await disposeHandle(handle)
    return failed(MATERIALIZE_FAILURE.CREATE_FAILED, 'agents.create 没有交出 sessionId')
  }

  // ⑤ 写回。**重新读一遍名册**再落盘：建会话花掉了几百毫秒，这段时间里名册可能已经变了
  //    （另一个成员物化完、用户改了另一个人的角色、任务被加了）。拿开始时那份快照整份写回
  //    会把别人的 sessionId 抹回 null —— 那正是"两个成员同时物化时其中一个的会话丢失"的
  //    成因。所以：用最新的名册，只替换**这个成员**那一条。
  const patch = runtimeSetupOf(outcome, personaHash(agent), sessionId)
  let current
  try {
    current = await rt.readTeam(teamId)
  } catch (error) {
    await disposeHandle(handle)
    return failed(readFailure(error), messageOf(error), { cause: error })
  }
  const latest = current?.agents?.[agentId] ?? agent
  try {
    await rt.writeTeam(teamId, withAgent(current, agentId, { ...latest, sessionId, runtimeSetup: patch }))
  } catch (error) {
    // 会话已经建好了，但名册里没有它：交还宿主，别留一条没人认识的会话。
    await disposeHandle(handle)
    return failed(writeFailure(error), messageOf(error), { cause: error })
  }

  // ⑥ 旧会话那条说明（规格 §4.3）：只在"我们换掉了一条**活着**的会话"时发。
  const previous = filled(agent.sessionId) ? String(agent.sessionId) : null
  if (previous !== null && previous !== sessionId) {
    const old = liveHandle(rt, previous, agent)
    if (old !== null) notifyRestarted(rt, old, previous, sessionId)
  }

  return {
    ok: true,
    sessionId,
    reused: false,
    handle,
    degraded: degradedOf(outcome),
    unknownTools: [...(outcome.deny?.unknown ?? [])],
  }
}

/** 名册里这条记录可用吗（对象、且不是数组）。 */
function isRecord(record) {
  return record !== null && typeof record === 'object' && !Array.isArray(record)
}

/** 一份团队的浅拷贝，其中 `agentId` 那条换成 `record`。调用方传进来的团队不被就地改。 */
function withAgent(team, agentId, record) {
  return { ...team, agents: { ...team.agents, [agentId]: record } }
}

/** 有没有工具定义提供方（`resolveTool` 或 `tools` 容器）。 */
function hasDefinitionProvider(rt) {
  return typeof rt?.resolveTool === 'function' || (rt?.tools !== undefined && rt?.tools !== null)
}

/** `setup` 交给 `applyCapabilities` 的选项：定义提供方与平台，原样转发。 */
function definitionOptions(rt, agent) {
  return {
    ...(typeof rt?.resolveTool === 'function' ? { resolveTool: rt.resolveTool } : {}),
    ...(rt?.tools === undefined || rt?.tools === null ? {} : { tools: rt.tools }),
    ...(typeof rt?.platform === 'string' ? { platform: rt.platform } : {}),
    skillDirs: normalizedNames(agent?.skills),
  }
}

/** `restrictUnknownTools` 的告警落点：调用方的 logger，缺省静默（不写别处进程的控制台）。 */
function warnLogger(rt) {
  const warn = rt?.warn
  return typeof warn === 'function' ? { warn } : {}
}

/**
 * 一条会话的活体 handle；拿不到就是 `null`。
 *
 * `agents.get` 不存在时返回一个只有 `agent.id` 的 handle —— 那是"名册说有"的水平，不是
 * "确认活着"。名册里的 `runtimeSetup` 与当前定义一致，这一点仍然成立，所以复用是安全的；
 * 一旦某次投递失败，调度器会走重建。
 * @returns {{ handle: object } | null}
 */
function liveHandle(rt, sessionId, agent) {
  if (!filled(sessionId)) return null
  const get = rt?.agents?.get
  if (typeof get !== 'function') return { handle: { agent: { id: sessionId, name: agent?.name } } }
  let live
  try {
    live = get(sessionId)
  } catch {
    // 注册表读不了：按"不确定"处理，也就是不能证明它在 → 不复用。
    return null
  }
  if (live === null || typeof live !== 'object') return null
  // §4.5：拿 `agents.get` 的结果，不拿 create 那次返回的实例。
  return { handle: { agent: live } }
}

/**
 * 从 handle 里取 sessionId。
 *
 * 宿主 `AgentHandle.agent.id` 就是 session id（`AgentRegistry.enter` 会校验两者相同），
 * `handle.sessionId` 与 `agent.session.id` 是两条独立的旁证；都不给就取不到，取不到就
 * 不能拿去投递。
 * @returns {string | null}
 */
function sessionIdOf(handle) {
  const candidate = handle?.agent?.id ?? handle?.sessionId ?? handle?.agent?.session?.id
  return typeof candidate === 'string' && candidate !== '' ? candidate : null
}

/** 交还一条会话（失败路径的唯一出口）。交还失败不掩盖原来的错误。 */
async function disposeHandle(handle) {
  try {
    await handle?.dispose?.()
  } catch {
    // 已经没有了 / 宿主拒绝了：这条会话无论如何都不属于名册，原错误更重要。
  }
}

/**
 * 旧会话上的那条说明。
 *
 * 走 `followup`（规格 §5.1：note 也是投递）。T-1 的结论是**幂等键在 API 层不被支持**
 * （`followup` 只收一个实参），所以这里不传第二个 —— 传了没用，还会让后来人以为重复在
 * 这里被挡住了。
 *
 * 发不出去不是物化失败：新会话已经建好并落盘了。这里只记一条 warn，不改结果。
 */
function notifyRestarted(rt, live, oldSessionId, newSessionId) {
  const agent = live.handle?.agent
  if (typeof agent?.followup !== 'function') return
  try {
    agent.followup({
      role: 'user',
      content: [{ type: 'text', text: RESTART_NOTE(oldSessionId, newSessionId) }],
      source: { kind: 'agent-team' },
    })
  } catch (error) {
    if (typeof rt?.warn === 'function') rt.warn(`agent-team: 旧会话 ${oldSessionId} 的说明没有投出去：${messageOf(error)}`)
  }
}

/** 这一次物化降级成了什么样（`runtimeSetup.degraded` 的来源，也是结果的 `degraded`）。 */
function degradedOf(outcome) {
  const degraded = []
  if ((outcome?.failedTools ?? []).length > 0) degraded.push(DEGRADED.CAPABILITY_TOOLS)
  if ((outcome?.deny?.unknown ?? []).length > 0) degraded.push(DEGRADED.UNKNOWN_TOOLS)
  return degraded
}

/**
 * `runtimeSetup`：这个会话是**用哪一份定义**物化的，以及那份定义的实况。
 *
 * 规格 §3.2 只规定了 `{ personaHash, capabilityIds }`；这里加上的是"下一次派活与面板需要
 * 知道的事实"，不是装饰：
 *
 * | 字段 | 谁看 | 为什么 |
 * |---|---|---|
 * | `identitySection` | 排查人格没挂上 | 段名是我们与 `constants.js` 的约定（T-3 用它做装配探针） |
 * | `sessionId` | 排查"名册说它有会话" | 与 `agent.sessionId` 同一时刻写的，两者不一致就说明有人只改了其中一处 |
 * | `registeredTools` / `skippedTools` / `failedTools` | 面板、下一次交接 | "声明了但它其实没有这个工具"是一个必须能查的事实 |
 * | `toolSource` | 面板 | 没有定义提供方时 `failedTools` 会全是 `no-definition`，看名字就懂了 |
 * | `deny` | 面板 | 用户写的 deny 里哪些真的被遮住了、哪些没有 |
 * | `degraded` | 派活 / UI | 一句话能扫的降级标记；**没有降级就不写这个键** |
 *
 * @returns {object}
 */
function runtimeSetupOf(outcome, hash, sessionId) {
  const setup = {
    personaHash: hash,
    capabilityIds: [...outcome.capabilityIds],
    identitySection: IDENTITY_SECTION,
    sessionId,
    toolSource: outcome.toolSource,
    registeredTools: [...(outcome.registeredTools ?? [])],
    skippedTools: [...(outcome.skippedTools ?? [])],
    failedTools: [...(outcome.failedTools ?? [])],
    deny: { ...outcome.deny },
  }
  const degraded = degradedOf(outcome)
  if (degraded.length > 0) setup.degraded = degraded
  return setup
}
