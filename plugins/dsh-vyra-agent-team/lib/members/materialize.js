/**
 * 物化（规格 §4.2）：把团队里的一条 Agent 定义变成一个**活的 root Session**。
 *
 * ## 为什么是 `agents.create({ setup })`
 *
 * `sessionController.create()` 只回一个 sessionId，拿不到 `agentCtx`，人格只能靠预设文件；
 * `agents.create` 把 `agentCtx` 交给 `setup`，人格段与工具面就是**我们自己**挂上去的
 * （规格 §4.2 的表）。所以本模块是这条链路上唯一知道"这个成员是谁"的地方。
 *
 * ## 什么算"定义变了"（§4.3）
 *
 * 判据是 {@link needsRematerialize}：`personaHash` **或** `capabilityIds` 不一致就重建
 * （规格 §4.3 的原话是这两个）。`personaHash` 覆盖的是**宿主真的会读的那份 `agentOptions`**
 * —— `provider` / `model` / `reasoningEffort` / `maxTokens`（`dsh-agent/src/runtime-types.ts`
 * 的 `AgentOptions` 只有这四个），加上 persona / capabilities / denyTools。
 *
 * 这一点是被审查抓出来的：早先版本把成员记录的 `model` 对象整个展开成 `agentOptions`，
 * 于是 `model.reasoningEffort` / `model.maxTokens` 落在**顶层之外**，宿主读不到；更要紧的是
 * `personaHash` 只看 `provider`/`model` 两个键，用户改了 `reasoningEffort` 也**不会**重建，
 * 面板上改了、跑的还是老配置，而且一声不响。现在 {@link agentOptionsOf} 是唯一的来源：
 * hash 从它算，`create` 用它，`runtimeSetup.agentOptions` 记下**实际传出去的那份**。
 *
 * `capabilities` / `denyTools` 在算 hash 之前先**规范化**（排序、去重）：声明顺序是噪音，
 * 否则有人在面板上把同一组能力拖了一下顺序，整个团队会全部重建会话。规范化只是
 * **同一性**的判据，真正注册时用的仍是目录顺序（`applyCapabilities` 自己会排）。
 *
 * ## 顺序：先判能不能，再建会话
 *
 * 一次物化在做任何 IO 之前就要能回答，否则会留下半个状态：
 *
 *   1. persona 为空 → `empty-persona`（Review Focus #1：不允许存在"没有身份的 Agent"）。
 *      判据是"**没有任何字母/数字/emoji**"，不是 `trim() === ''`：零宽空格 `\u200b` 用
 *      `trim()` 去不掉，那样一个人格只有一个不可见字符的成员就会被当成有人格。
 *   2. `capabilities ∩ denyTools` 非空 → `denied-declared-tools`。这一条**必须**在
 *      `agents.create` 之前判：`tools.restrict` 只遮继承来的全局工具，对本 scope 里
 *      `applyCapabilities` 刚注册的名字会接受但遮不住（Task 9 用真实 `ToolsService` 实测），
 *      结果是"用户写了 deny、模型照样看得见"，而且是静默的。
 *   3. 名册写不回去 → `read-only`。先建会话再发现写不回去，就多了一条没人拥有的会话。
 *
 * `capabilities: []` **不是错误**，是"这个成员先不给工具"（新建成员、或用户暂时收起了
 * 它的能力）。但它也**不是一次普通的成功**：会话的工具面是空的，而用户最可能想问的是
 * "它怎么什么都不会"。所以它不拒绝，但进 `degraded: ['no-capabilities']` 并落盘。
 *
 * ## 落盘走 `mutateTeam`（进程内唯一的读-改-写入口）
 *
 * 早先版本用 `writeTeam` 整份写回，落盘前重读一次，然后把这称作"并发防线"。它**不是**：
 * `writeTeam` 是整份替换，而 `mutateTeam`（Task 14 调度器、Task 19/20 工具、Task 16/17
 * 快照都用它）走的是 `withTeamLock` + 读 + 改 + 写。两条路径没有任何共享的锁，所以重读
 * 只是把窗口从"几百毫秒的 create"缩到"几毫秒的写"，并没有消除丢写。
 *
 * 现在物化的每一次落盘都是**一次** `rt.mutateTeam`：读、判、写都在 `withTeamLock` 里，
 * 与其它模块共用同一把进程内锁。这同时解决了三件事：
 *
 *   - 跨模块丢写（别的模块在 `create` 期间改名册，不会被我们覆盖）；
 *   - `runtimeSetup.personaHash` 与**落盘那一刻**的记录对不上（审查 M-4）；
 *   - 探写要多写一次盘（审查 M-5）：`mutateTeam` 里 `fn` 什么都不改 + 写失败即抛，
 *     一次调用就把"写得回去吗"答了，而且失败时名册一个字节都不变。
 *
 * `rt.writeTeam` 仍然被接受（**只读诊断用途**）；`rt.mutateTeam` 缺失而只有 `writeTeam`
 * 时，物化会降级为 `writeTeam` 并把这件事记进 `degraded: ['no-transaction']` —— 那是
 * 一个精确的降级，而不是假装事务成立。
 *
 * ## 并发：整个流程按团队串行
 *
 * 读名册 → 判定 → 建会话 → 落盘，整条流程穿在一条按 `teamId` 串行的队列上。粒度是团队
 * 而不是成员，因为名册是**一整份 JSON**：两个成员并发时后写的那次带着旧快照，会把对方
 * 刚写下的 `sessionId` 抹掉（实测出来的，不是理论风险）。这把队列与 `mutateTeam` 的
 * `withTeamLock` 是**两层**：前者管"我们自己的两条物化不互相覆盖快照"，后者管"我们与
 * 别的模块不互相覆盖"。键带命名空间前缀，避免与 `withTeamLock` 的键撞名被判成重入。
 *
 * ## 失败要交还会话 —— 而且**只在真拿到了 handle 的时候**
 *
 * 会话建好、落盘失败 → 交还。但 `agents.create` 抛错时**调用方拿不到 handle**：
 * 宿主在 `createAgent` 里已经把 Session `prepare`/`enter` 出来了（早于 setup），setup
 * 抛错时它自己 `dispose()` 回滚整个 Agent，然后 reject（`dsh-agent-loop/src/index.ts`
 * 的 `createAgent` / `initializeAgent`）。这条路径上本模块**没有可交还的东西**，所以
 * `detail` 必须说出这个事实，而不是写一句"宿主自行回滚它"就完事。
 *
 * ## 旧会话的 note：只在**新会话确实建成并落盘之后**发
 *
 * 这是审查的 Critical：早先版本在 `create` 失败时也可能走到发 note 的位置，于是一条
 * "已按新定义重启"发给了一个根本没被替换掉的会话。现在 note 在**落盘成功之后**才发，
 * 且措辞只说本模块能保证的事：
 *
 *   - 保证：这条会话**不再是名册里该成员的会话**（名册已指向新会话），因此不会再被派活；
 *   - 不保证：它的 `stopping` 标记、从可派单集合里摘除 —— 那是 Task 14 的事，措辞里
 *     **不承诺**，只写"名册已经指向新会话"。
 *
 * @module dsh-vyra-agent-team/members/materialize
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'

import { IDENTITY_SECTION } from '../constants.js'
import { REPLY_RULE } from '../bot/identity.js'
import { createKeyedQueue } from '../keyed-queue.js'
import { applyCapabilities, CAPABILITIES, restrictUnknownTools, toolsFor } from './capabilities.js'
// Task 21：**按角色**注册团队工具（Lead 4+3 / 成员 3 + 执行层 guard）。
// 从 `tools/index.js` 进来而不是直接拿 `lead.js` / `member.js` 的角色 → 名字表自律处。
// Task 26 A-1：`toolInstallationReport` 是"报告 → 名册那一格"的**唯一**翻译（不再手抄字段）。
import { installToolsFor, toolInstallationReport } from '../tools/index.js'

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
  /** persona 不含任何字母/数字/emoji。没有身份的 Agent 不许存在（Review Focus #1）。 */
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
  /** `agents.create`（含它 await 的 `setup`）抛错。宿主回滚，本模块拿不到 handle。 */
  CREATE_FAILED: 'create-failed',
  /** 会话建好了，但写回名册失败。会话已交还宿主。 */
  WRITE_FAILED: 'write-failed',
  /** `agents.get` 抛错：**没法确认**那条会话还在不在（不等于它不在）。 */
  LIVE_UNKNOWN: 'live-unknown',
  /** 物化期间成员被从名册里删除了（不复活它，交还会话）。 */
  AGENT_REMOVED: 'agent-removed',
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
  /** `denyTools` 里有名字在本平台/本目录里根本不存在，永远不可能生效（看 `deny.ignored`）。 */
  IGNORED_DENY: 'ignored-deny',
  /** 成员一个能力都没声明：会话工具面是空的（合法，但必须看得见）。 */
  NO_CAPABILITIES: 'no-capabilities',
  /** 成员记录里有宿主不认识、因而被丢弃的字段（看 `droppedFields`）。 */
  DROPPED_FIELDS: 'dropped-fields',
  /** 没有 `rt.mutateTeam`，落盘退化成整份 `writeTeam`（跨模块丢写保护消失）。 */
  NO_TRANSACTION: 'no-transaction',
  /** 团队工具（`team_*`）一个都没装上：会话连上报都做不了（看 `runtimeSetup.tools`）。 */
  TEAM_TOOLS: 'team-tools',
  /** 宿主没有在 `create` 里跑 `setup`：人格段 / 能力工具 / 团队工具一个都没挂上。 */
  SETUP_SKIPPED: 'setup-skipped',
  /** 旧会话的 note 没发出去（看 `warnings`）。 */
  NOTE_UNDELIVERED: 'note-undelivered',
  /** 复用了一条**没有活体证据**的会话（宿主没有 `agents.get`）。 */
  NO_LIVE_REGISTRY: 'no-live-registry',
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

/** 消息来源标记。与 `task-12` 的投递同用一个 kind（`MessageSourceMap` 的合并扩展点）。 */
export const NOTE_SOURCE = Object.freeze({ kind: 'agent-team' })

/** 宿主 `AgentOptions` 认得的键（`dsh-agent/src/runtime-types.ts`）。 */
const HOST_OPTION_KEYS = Object.freeze(['provider', 'model', 'reasoningEffort', 'maxTokens'])

/**
 * 冲突的措辞（导出给测试与 UI 共用同一句）。必须把两条出路都说出来：把能力里这一项拿掉，
 * 或者把 denyTools 里这一条拿掉 —— 替用户猜一个是不对的。
 */
export const denyConflictsDetail = names =>
  `denyTools 与 capabilities 撞了：${names.join(', ')}。声明了要给它这项能力、又明确屏蔽了它的工具，`
  + '这不是可猜的取舍：把能力里的这一项拿掉，或者把 denyTools 里这一条拿掉。'

/**
 * 旧会话收到的说明（规格 §4.3："在旧会话上留一条 note 说明已按新定义重启"）。
 *
 * 措辞只包含本模块**确实做到**的事，逐句对应代码：
 *
 * - "新会话已经按新定义建好" → 只有 `commit()` 成功之后才会调到这里；
 * - "名册也已指向它" → 同一次事务写回；
 * - "这条会话不会再被派新的活" → **前提是派活只看名册**（Task 14 的调度器按名册的
 *   `sessionId` 派活）。这句话的保证由 Task 14 的派活规则兑现，不是本模块写了 `stopping`
 *   标记 —— 本模块**不写** `stopping`，也不把旧会话从任何可派单集合里摘除。
 * - "请到 <新会话> 那边" → 指明去向；若 Task 14 将来做旧会话的 `sessionId` 回滚/转发，
 *   这句的语义仍成立（两边指向同一条会话），所以它**不依赖**那个未来的实现。
 *
 * @param {string} newSessionId
 * @returns {string}
 */
export const RESTART_NOTE = newSessionId =>
  '你的定义（人格/能力/模型）已经更新，新会话已经按新定义建好，名册也已指向它。'
  + `这条会话不会再被派新的活；要接着做，请到 ${newSessionId} 那边。`

/**
 * 发 note 用的 `UserMessage`。
 *
 * 形状必须与 `createUserMessage` 的产物一致：inbox 按 `message.id` 去重
 * （`dsh-agent-loop/src/inbox.ts`），缺 `id` 的消息会在第二次投递时被当成"重复"拒掉。
 * 这里**每次生成新 id**，不用确定性 id：同一个旧会话被两轮重建时应当收到两条说明
 * （它被替换了两次），确定性 id 会让第二条被丢掉。
 *
 * 插件不能从宿主 `import` `createUserMessage`（宿主 ABI 不保证，且本插件的测试跑在
 * 没有宿主的环境里），所以这里就地造一个**同形**的对象，并把字段来源写清楚。
 *
 * @param {string} text
 * @returns {{ id: string, role: 'user', content: Array<{ type: 'text', text: string }>, source: { kind: string } }}
 */
export function noteMessage(text) {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: NOTE_SOURCE,
  }
}

/**
 * 造一个带稳定 `code` 的错误（模块私有）。
 *
 * ★ Task 26 A-1：这个方法**曾经导出**为 `MaterializeError`，但全仓**没有任何调用方** ——
 * `materialize` 的出口是判别式结果对象（模块注释明写"永远不抛"），调度器拿到的失败是
 * `{ ok:false, reason }`，从不经过异常。留一个"看起来能用"的导出就是留一个假接口（本项目
 * 已经因为「导出但零调用」吃过一次：`renderReply`）。判据：**有消费者才导出**；这一条没有。
 * @param {string} code
 * @param {string} message
 * @param {{ cause?: unknown }} [options]
 * @returns {Error}
 */
function codedError(code, message, { cause } = {}) {
  const error = new Error(message)
  error.code = code
  if (cause !== undefined) error.cause = cause
  return error
}

/** 错误的可读文本（写进结果的 `detail` / 告警）。 */
function messageOf(error) {
  return String(error?.message ?? error)
}

/**
 * 把"这个团队当前哪些会话是 Lead"写进 `rt.leadSessions`（一个 `Set<sessionId>`）。
 *
 * ## 为什么需要它
 *
 * 执行层守卫（`tools.guard`）被宿主**同步**调用（`dsh-tools/lib/index.js:657`），而判
 * "是不是 Lead"的正式判据 `rt.locate` 是**异步**的（要读名册）。一个 `async` 守卫返回的
 * Promise 会被宿主当成拒绝 —— 那会把 Lead 自己锁死。
 *
 * 所以守卫读的是**同步镜像**。它不是判据：真正的判据仍是 `rt.locate`（`lead.js` /
 * `member.js` 都在用它）；镜像只是"物化时顺手写下的缓存"，唯一的用途是让执行层那道
 * 闸能在同一个 tick 里答出来。
 *
 * 每次物化都刷新它：名册是真相，物化一定会读一次名册。
 *
 * @param {object} rt
 * @param {object} team 名册（`leadId` + `agents[*].sessionId`）
 * @returns {void}
 */
function installLeadMirror(rt, team) {
  const lead = isRecord(team?.agents) ? team.agents[team?.leadId] : undefined
  const sessionId = isRecord(lead) && filled(lead.sessionId) ? String(lead.sessionId) : null
  const mirror = ensureLeadMirror(rt)
  const teamId = filled(team?.id) ? String(team.id) : null
  // 一个团队同一时刻只有一条 Lead 会话：先删掉这个团队的旧值，再写新的。
  if (teamId !== null) for (const [id, owner] of mirror) if (owner === teamId) mirror.delete(id)
  if (sessionId !== null) mirror.set(sessionId, teamId ?? '')
}

/**
 * 取（必要时建）Lead 会话镜像。
 *
 * ⚠️ 必须是 **Map**（`sessionId → teamId`），不能只是 Set：守卫问的是"这条会话是不是
 * Lead"，而 `Set.has` 只能答"是不是某个 Lead 会话"。用 Map 还能在重物化时把同一团队的
 * **旧**会话删掉（否则退役的 Lead 会话仍然能调 Lead 工具）。
 *
 * @param {object} rt
 * @returns {Map<string, string>}
 */
function ensureLeadMirror(rt) {
  let mirror = rt.leadSessions
  if (mirror instanceof Map) return mirror
  // 兼容旧装配：把 Set / 函数换掉，统一成 Map。
  mirror = new Map()
  rt.leadSessions = mirror
  return mirror
}

/**
 * 物化**落盘之后**再写一次镜像。
 *
 * ★ 为什么必须补这一笔：创建会话那一刻，名册上这个成员的 `sessionId` 还是 `null`
 * （会话 id 是 create 之后才有的），所以 `installLeadMirror` 在 setup 里读到的是**空的**。
 * 结果 Lead 第一次物化后，`leadSessions` 里没有它自己的会话 → 执行层守卫对
 * `team_list` / `team_delegate` 一律拒绝。真机症状：Lead 说"我这边看不到任何成员"
 * （2026-12-04）。
 *
 * @param {object} rt
 * @param {object} team 落盘时的名册（含 `leadId`）
 * @param {string} agentId
 * @param {string} sessionId
 */
function recordLeadSession(rt, team, agentId, sessionId) {
  if (!isRecord(team) || !filled(agentId) || !filled(sessionId)) return
  if (team.leadId !== agentId) return
  const mirror = ensureLeadMirror(rt)
  const teamId = filled(team.id) ? String(team.id) : ''
  for (const [id, owner] of mirror) if (owner === teamId) mirror.delete(id)
  mirror.set(String(sessionId), teamId)
}

/**
 * 这段文字里有"身份"吗？
 *
 * 判据是**至少一个字母、数字或 emoji**。`trim()` 不够：它去掉的空白不含零宽空格
 * `\u200b`、零宽连接符 `\u200d`，所以一个人格只有一个不可见字符的成员会被当成有人格。
 * 反过来，emoji 是内容（"🤖"是一个身份），必须放行。
 * @param {unknown} value
 * @returns {boolean}
 */
export function hasIdentityContent(value) {
  return typeof value === 'string' && /[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(value)
}

/** 一个非空字符串？（用于 id 之类的"字段在不在"判断，不用于身份判断） */
const filled = value => typeof value === 'string' && value.trim() !== ''

// ---------------------------------------------------------------------------
// 定义：规范化与指纹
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
 * 成员声明的能力 id（只留合法形状的）。
 * @param {object} agent
 * @returns {string[]}
 */
export function declaredCapabilityIds(agent) {
  const ids = agent?.capabilities
  if (!Array.isArray(ids)) return []
  return [...new Set(ids.filter(id => typeof id === 'string' && id !== ''))]
}

/**
 * 能力 id 的**规范形式**：去重 + 按码位排序。
 *
 * 这是能力"同一性"的**唯一**判据：{@link personaHash} 与 {@link needsRematerialize} 都用它。
 * 早先两者各写一份（hash 用 `normalizedNames`、比较用 `declaredCapabilityIds` 的原序），
 * 于是名册里记的顺序与声明顺序不同时 `needsRematerialize` 永远为真 —— **每次派活都重建一条
 * 会话**。同一件事只能有一个真相源，所以这里把它导出，比较与 hash 都从这里取。
 *
 * 排序用默认的码位比较而不是 `localeCompare`：后者依赖本机 locale，同一份定义在两台机器上
 * 会算出两个 hash。
 * @param {unknown} values
 * @returns {string[]}
 */
export function canonicalCapabilityIds(values) {
  if (!Array.isArray(values)) return []
  return [...new Set(values.filter(value => typeof value === 'string' && value !== ''))].sort()
}

/**
 * 把成员记录翻译成宿主的 `AgentOptions`，并报告被丢弃的字段。
 *
 * 宿主只认 `provider` / `model` / `reasoningEffort` / `maxTokens`。规格 §3.2 的成员记录是
 * `model: { provider, model }` + 顶层 `reasoningEffort`，所以：
 *
 * - `provider` / `model` 从 `agent.model` 的对应键取；
 * - `reasoningEffort` / `maxTokens` 从**顶层**取，并**兼容** `model` 里同名键（规格 §3.2 没
 *   规定它们放哪，而用户最自然的写法是把它们和 provider 放一起）。两者都给了就以顶层为准
 *   —— 顶层是名册明确的字段，`model` 里的同名字段是简写。
 * - `model` 里其余键（宿主读不到）**丢弃并报告**，绝不塞进 `agentOptions` 假装生效。
 *
 * @param {object} agent
 * @returns {{ options: { provider?: string, model?: string, reasoningEffort?: string, maxTokens?: number }, dropped: string[] }}
 */
export function agentOptionsOf(agent) {
  const model = agent?.model
  const source = model !== null && typeof model === 'object' && !Array.isArray(model) ? model : {}
  const options = {}
  const dropped = []

  const provider = scalarString(source.provider)
  const modelId = scalarString(source.model)
  if (provider !== null) options.provider = provider
  if (modelId !== null) options.model = modelId
  const effort = firstDefined(scalarString(agent?.reasoningEffort), scalarString(source.reasoningEffort))
  if (effort !== null) options.reasoningEffort = effort
  const maxTokens = firstDefined(safePositiveInt(agent?.maxTokens), safePositiveInt(source.maxTokens))
  if (maxTokens !== null) options.maxTokens = maxTokens

  for (const key of Object.keys(source)) {
    if (HOST_OPTION_KEYS.includes(key)) continue
    dropped.push(`model.${key}`)
  }
  // 顶层只认 `reasoningEffort` / `maxTokens` 这两个"与模型路由绑定"的字段；其它顶层键属于
  // 成员记录本身（capabilities 等），不在这里做丢弃判断。
  for (const key of ['reasoningEffort', 'maxTokens']) {
    const raw = agent?.[key]
    if (raw === undefined || raw === null) continue
    // 顶层给了且**形状合法**：已经在 `options` 里了，不是丢弃。
    if (options[key] !== undefined) continue
    // 顶层给了但形状不对（`maxTokens: 0` 之类）：宿主要么不认、要么会抛，记成丢弃。
    // 若 `model` 里同一键给了合法值，`options[key]` 已存在，这一支走不到。
    dropped.push(key)
  }
  return { options, dropped: dropped.sort() }
}

/** 第一个不是 null 的值（`??` 不够用：`0` 之类的 falsy 是"给了但不合法"，这里已归一成 null）。 */
function firstDefined(primary, fallback) {
  return primary !== null ? primary : fallback
}

/** 一个"像样的字符串"：非空、且不是纯空白。 */
function scalarString(value) {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

/** 宿主只接受**正的安全整数**（`assertAgentOptions`），别的形状一律当没给并报告。 */
function safePositiveInt(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : null
}

/**
 * 一份定义的身份指纹（规格 §4.3）。
 *
 * 覆盖：persona、capabilities、denyTools、**以及整个 `agentOptions`**。后者的每一项都是
 * 宿主会采纳的运行时配置，改了就必须重建 —— 早先版本只把 provider/model 算进去，于是
 * `reasoningEffort` 改了不重建（审查 I-1）。
 *
 * 拼的是**规范 JSON 数组**，不是字符串连接：`['files','shell']` 与 `['filesshell']` 拼起来
 * 是同一串字符，但它们是两份不同的定义。
 * @param {object} agent - 成员记录（`capabilities` / `denyTools` 允许是任意值）。
 * @returns {string} 64 位十六进制 sha256。
 */
export function personaHash(agent) {
  const { options } = agentOptionsOf(agent)
  const payload = JSON.stringify([
    'agent-team/persona/2',
    typeof agent?.persona === 'string' ? agent.persona : null,
    canonicalCapabilityIds(agent?.capabilities),
    normalizedNames(agent?.denyTools),
    [
      options.provider ?? null,
      options.model ?? null,
      options.reasoningEffort ?? null,
      options.maxTokens ?? null,
    ],
  ])
  return createHash('sha256').update(payload, 'utf8').digest('hex')
}

/**
 * 这个成员现在这条会话还能不能接着用（规格 §4.3）。
 *
 * 三个条件全部成立才复用：
 *
 *   1. `runtimeSetup` 在；
 *   2. `personaHash` 一致；
 *   3. `capabilityIds` 一致（规格 §4.3 原话点名的第二条）—— 它在"同一份声明按本平台解析成
 *      不同工具集"时才会分叉（`shell` → `pwsh`/`bash`），但也是"有人手改了名册里的
 *      `capabilityIds`"唯一能被发现的地方。
 *
 * `runtimeSetup` 缺失即"从来没物化过、或上一次物化失败了" —— 规格 §12.2 第 1 条：**宁可
 * 重建，也不要无工具限制地恢复**。
 * @param {object} agent
 * @returns {boolean}
 */
export function needsRematerialize(agent) {
  const runtimeSetup = agent?.runtimeSetup
  if (runtimeSetup === null || typeof runtimeSetup !== 'object') return true
  if (!filled(runtimeSetup.personaHash)) return true
  if (runtimeSetup.personaHash !== personaHash(agent)) return true
  if (!Array.isArray(runtimeSetup.capabilityIds)) return true
  // **与 hash 用同一个规范化**（`canonicalCapabilityIds`）：顺序不是定义的一部分。
  // 这里若用声明原序比较，名册里记的顺序与声明顺序不同时会永远判定需要重建。
  const recorded = canonicalCapabilityIds(runtimeSetup.capabilityIds)
  const declared = canonicalCapabilityIds(agent?.capabilities)
  if (recorded.length !== declared.length) return true
  return recorded.some((id, index) => id !== declared[index])
}

/**
 * 这条会话是不是"按旧定义建的"（物化期间成员被编辑过）。
 *
 * 由 {@link materialize} 在**结果**里返回 `raced: true`，并落进 `runtimeSetup.raced`：
 * 两条出口都是给上层用的（调度器据此决定下次派活前要不要重建、面板据此提示"这条会话的
 * 人格是改之前的"）。
 *
 * **不**让它影响 {@link needsRematerialize}：`runtimeSetup.personaHash` 记的是**落盘那一刻**
 * 的定义，所以它一定与当前定义一致 —— 此时不需要马上重建，否则"编辑一次"会变成"建两条会话"
 * （物化期间那条 + 下一次物化那条）。所以 `materialize` 是这件事的出口，而不是
 * `needsRematerialize`。
 */

/**
 * 声明了的能力工具里，哪些被 `denyTools` 明确屏蔽了。
 *
 * 逐能力看它在**本平台**上的工具集（`toolsFor` 已经处理了 `shell` 的 pwsh/bash 分支），
 * 结果按目录顺序报出来，让同一份冲突每次报出来都一样。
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

/**
 * `denyTools` 里**在本平台/本目录里根本不存在**的名字。
 *
 * 用户写 `denyTools: ['plugin_managr', 'bash']`（打错字，或在 Windows 上写 `bash`）时，
 * `restrictUnknownTools` 会把它当成"没被服务的名字"直接跳过，四个桶全空 —— 用户以为
 * 屏蔽了，实际什么都没发生，而且**没有任何可见面**。所以准备阶段先把这类名字算出来。
 *
 * 判据是"不在**能力目录**里、也不是本平台解析出来的工具"。注意这里**不**判断"宿主当前
 * 可见的全局名"：那要到 `agentCtx` 里才看得到，而这一条必须在建会话之前答得了。
 *
 * 因此对一个**不在目录里、但宿主确实注册了**的名字（例如 `plugin_manager`），这一条会
 * 把它报成 `ignored` —— 这是有意选择的保守方向：我们拿不到"宿主此刻到底有哪些工具"的
 * 清单，所以只能在建会话**之后**由 `restrictUnknownTools` 给出确定答案。于是：
 *
 *   - 声明了却遮不住的（宿主没这个工具）→ `deny.unknown`（真结论，由 restrict 给出）；
 *   - 目录里压根没有这个名字 → `deny.ignored`（准备阶段就能下的结论）。
 *
 * 调用方若想消掉误报，只需让这个工具名出现在某个能力的工具集里（目录才是事实来源）。
 * @param {object} agent
 * @param {string} [platform]
 * @returns {string[]}
 */
export function ignoredDenyNames(agent, platform = process.platform) {
  const denied = normalizedNames(agent?.denyTools)
  if (denied.length === 0) return []
  const known = new Set()
  for (const id of catalogIds()) for (const name of toolsFor(id, platform)) known.add(name)
  // N-8：`denyTools` 里写**能力 id**（`denyTools: ['files']`）在规格 §3.5 的语境里是自然写法
  // （"屏蔽这一项能力"），不是"名字不存在"。它由 `capabilityDenyIds` 单独处理，这里必须
  // 排除掉 —— 否则用户写对了的东西会被报成错误。
  const capabilityIds = new Set(catalogIds())
  return denied.filter(name => !known.has(name) && !capabilityIds.has(name))
}

/**
 * `denyTools` 里写成了**能力 id** 的那些名字（`['files']` 而不是 `['read','write',…]`）。
 *
 * 规格 §3.5 的模型是"删行 + deny 兜底"：要屏蔽一项能力，正确做法是从 `capabilities` 里
 * 删掉它，而不是在 `denyTools` 里写它的 id —— 服务端没有"能力"这个可屏蔽对象，所以按 id
 * 写**不会生效**。这是用户最容易犯的、且看起来最合理的一次误写，所以要给一条明确的指引，
 * 而不是把它当成"名字不存在"的错字，也不静默放行。
 * @param {object} agent
 * @returns {string[]}
 */
export function capabilityDenyIds(agent) {
  const denied = normalizedNames(agent?.denyTools)
  const capabilityIds = new Set(catalogIds())
  return denied.filter(name => capabilityIds.has(name))
}

/** 目录里的全部能力 id（`toolsFor` 对未知 id 会抛，所以先问目录）。 */
function catalogIds() {
  return CAPABILITIES.map(capability => capability.id)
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
  degraded: [],
  warnings: [],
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

/**
 * `agents.resume` 报的"这条会话不存在"（历史被删/从未落盘）。
 *
 * 只有这一种失败才允许回落到新建：写成别的错误（写权被占、日志损坏）说明会话
 * 可能还在，新建会把用户的历史顶掉。
 * @param {unknown} error
 * @returns {boolean}
 */
function isMissingSessionError(error) {
  const code = error?.code
  if (code === 'session/not-found' || code === 'SESSION_QUERY_SESSION_NOT_FOUND' || code === 'ENOENT') return true
  const message = String(error?.message ?? error ?? '')
  return /not found|does not exist|no such session|ENOENT/i.test(message)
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
 * @property {(sessionId: string) => object | null | undefined} [agents.get] 活体注册表。
 * @property {(teamId: string) => string} [workspacePathOf] 团队工作区目录（给 `meta.cwd`）。
 * @property {(teamId: string, fn: (team: object) => unknown) => Promise<unknown>} [mutateTeam]
 *   **首选**落盘入口（`state/team.js` 的 `mutateTeam`：`withTeamLock` + 读 + 改 + 写）。
 * @property {(teamId: string) => Promise<object>} readTeam 读名册（`team-not-found` 时抛错）。
 * @property {(teamId: string, team: object) => Promise<void>} [writeTeam]
 *   **只读诊断/降级**用途：`mutateTeam` 缺失时才会被拿来落盘，并记 `no-transaction`。
 * @property {(name: string) => unknown} [resolveTool] 工具定义提供方（Task 9 的接口）。
 * @property {unknown} [tools] 定义容器（Map / 数组 / 按名字键的对象），`resolveTool` 的替补。
 * @property {string} [platform] 平台（测试接缝），默认 `process.platform`。
 * @property {(message: string) => void} [warn] 告警落点，缺省降级到 `console.warn` 一次。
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
 *   | { ok: true, sessionId: string, reused: boolean, verified: boolean, handle: object,
 *       degraded: string[], warnings: string[], unknownTools: string[] }
 *   | { ok: false, reason: string, detail: string, sessionId: null, reused: false, handle: null,
 *       degraded: string[], warnings: string[], conflicts?: string[], ignoredDeny?: string[] }
 * >}
 *   永远不抛（正常分支不靠异常表达）。`degraded` 非空时请看名册里的 `runtimeSetup`：
 *   那里有逐工具的原因。
 */
export function materialize(rt, teamId, agentId, options = {}) {
  // ① 宿主服务：没有它就没有会话可建，也就不用读名册了。
  if (typeof rt?.agents?.create !== 'function') {
    return Promise.resolve(failed(MATERIALIZE_FAILURE.NO_HOST, 'rt.agents.create 不可用（宿主服务缺失或尚未就绪）'))
  }
  if (typeof rt.readTeam !== 'function') {
    return Promise.resolve(failed(MATERIALIZE_FAILURE.NO_HOST, 'rt 缺少 readTeam'))
  }
  if (typeof rt.mutateTeam !== 'function' && typeof rt.writeTeam !== 'function') {
    return Promise.resolve(failed(MATERIALIZE_FAILURE.NO_HOST, 'rt 缺少 mutateTeam / writeTeam（名册写不回去）'))
  }
  // ★ M2：一任务一会话（设计 2026-12-02-bot-first-class §3.0）
  //
  //   `forceNew` 让"有活体会话就复用"那条短路失效 —— 并发派单要求**每条任务一条新会话**，
  //   而默认行为恰恰相反（`materialize.js:689-709` 的 `reused: true`）。
  //   `sessionId` 让调用方**自己命名**会话（探针 S1 实测宿主接受），于是身份可以从会话 id
  //   直接反查任务，不必等 `tasks/` 落盘。
  //
  //   两个选项都**不改默认行为**：不传时与改造前逐字一致，老路径（成员物化）不受影响。
  const key = options.forceNew === true
    // 强制新建时不能与普通物化共用通道：否则一条并发派单会排在成员物化后面白等
    ? `agent-team:materialize:${String(teamId)}:new:${String(options.sessionId ?? '')}`
    : `agent-team:materialize:${String(teamId)}`
  return materializeQueue.run(key, () => materializeNow(rt, teamId, agentId, options))
}

/**
 * 物化队列：同一团队的整条流程不并发。见模块注释的并发一节。
 *
 * 队列在**模块级**而不是每次调用新建：两条并发调用必须落在同一个通道上才谈得上"串行"。
 *
 * ## 键：为什么不与 `withTeamLock` 重名
 *
 * `lib/keyed-queue.js` 的重入判据是**沿异步链累积的持有集合**（`AsyncLocalStorage`），而
 * `mutateTeam` 落盘时走 `withTeamLock(teamLockKey(root, teamId))`。物化现在**就在**这条
 * 异步链上，所以两边的键必须不同；否则 `mutateTeam` 里的 `withTeamLock` 会被判成重入抛
 * `lock-reentered`，而那条错会被当成"写不进去"，于是物化静默失败。
 */
const materializeQueue = createKeyedQueue()

/**
 * {@link materialize} 的本体（此刻同一团队没有别的物化在路上）。
 * @returns {Promise<object>}
 */
/**
 * 为一次**新建**会话造一个全局唯一的 sessionId。
 *
 * ## 为什么不能让宿主自己 mint（真机踩到的 P0）
 *
 * 宿主在调用方不指定 id 时会用内建的 `session-N` 计数器（真机日志：
 * `物化失败（create-failed）：session "session-1" already exists`）。计数器在进程重启后
 * 从头开始，而磁盘上上一次运行建出来的 `session-1` 还在 —— 于是第二个团队（或重启之后
 * 第一次）物化必然撞名，派单回滚，表现就是"在面板里说话，Bot 永远不回"。
 *
 * 所以新建一律由**我们**起名。形状与 `bot/spawn.js` 的 `agent-team-task-<taskId>` 同族，
 * 便于在会话列表里认出来；内容只需唯一，不承载语义。
 *
 * @param {string} teamId
 * @param {string} agentId
 * @returns {string}
 */
export function freshSessionIdFor(teamId, agentId) {
  const tail = randomUUID().replace(/-/gu, '').slice(0, 12)
  return `agent-team-${String(teamId)}-${String(agentId)}-${Date.now().toString(36)}-${tail}`
}

/**
 * 记一条运行日志（`rt.log` 缺失时静默）。
 * @param {object} rt
 * @param {'error'|'warn'|'info'|'debug'} level
 * @param {string} event
 * @param {object} [context]
 */
function logAt(rt, level, event, context) {
  try {
    if (rt?.log && typeof rt.log.log === 'function') rt.log.log(level, event, context)
  } catch {
    // 日志失败不影响物化。
  }
}

async function materializeNow(rt, teamId, agentId, options = {}) {
  const forceNew = options.forceNew === true
  /**
   * ★ 只为**一条任务**建会话时不要改成员的前台会话（用户 2026-12-04）。
   *
   * 前台会话是"日常对话那一条"：用户和这个 Bot 说话永远落在同一条会话里（用户明确要求
   * 日常对话不要每次都新建会话）。`spawnTaskSession` 走的是 `forceNew`，它的会话属于
   * **一条任务**；如果 `commit` 照旧把 `agents[agentId].sessionId` 改成任务会话，
   * 用户的下一句日常对话就会漂到上一单的上下文里。
   *
   * `keepSession` 让落盘只更新 `runtimeSetup`（这次用哪份定义建的），不动
   * `agents[agentId].sessionId`；任务会话 id 由调用方写进 `task.sessionId`。
   */
  const keepSession = options.keepSession === true
  // ★ 调用方给了就用调用方的；没给也**不让宿主 mint** —— 见 {@link freshSessionIdFor}。
  const preferredSessionId = typeof options.sessionId === 'string' && options.sessionId !== ''
    ? options.sessionId
    : freshSessionIdFor(teamId, agentId)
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
  const prepared = prepare(agent, rt.platform)
  if (prepared.failed !== undefined) return prepared.failed
  /**
   * ★ Bot 没配模型时，回落到**宿主的默认模型**。
   *
   * ## 为什么必须这么做
   *
   * 真机实测：新建的 Bot `model: null`，物化照样成功（会话建出来了、消息也投进去了），
   * 但那一轮一启动就 `turn/end { kind: 'error', message: 'agent "…" has no provider/model' }`
   * —— 会话日志里的原话。用户看到的是「发了消息没有任何回复」，而我们的日志里
   * `dispatch.delivered` 是成功的：**投递成功 ≠ 模型能跑**。
   *
   * 宿主提供了 `agentDefaultModel.currentSelection()`（`dsh-agent-default-model` 服务），
   * 用户的常规会话用的就是它。Bot 既然也是"用户的常驻 Agent"，没有理由不继承这个选择。
   *
   * 只回落到**选择器给出的完整一对**（provider + model 都有）：
   * 缺一个就等于没配，硬塞进去只会在宿主侧变成另一个更难的报错。
   */
  const defaultModel = missingModel(agent) ? resolveDefaultModel(rt) : null
  if (defaultModel !== null) {
    prepared.agentOptions = {
      ...prepared.agentOptions,
      provider: defaultModel.provider,
      model: defaultModel.model,
      ...(typeof defaultModel.reasoningEffort === 'string' && prepared.agentOptions.reasoningEffort === undefined
        ? { reasoningEffort: defaultModel.reasoningEffort }
        : {}),
    }
    prepared.warnings = [...prepared.warnings, `Bot 没有配置模型：已回落到宿主的默认模型 ${defaultModel.provider}/${defaultModel.model}`]
    prepared.usedDefaultModel = defaultModel
  }

  // ③ 活着的、定义没变的会话 → 复用。
  //
  // "活着"要有活体证据：`agents.get` 在而它说没有 → 不复用（重建）。`agents.get` **不存在**
  // 时拿不到证据，降级为"按名册信任"，并把这件事**说出来**（`verified: false` /
  // `warnings`）—— 不能一边没有证据、一边报一个普通的成功。
  if (!forceNew && !needsRematerialize(agent)) {
    const live = liveHandle(rt, agent.sessionId, agent.name)
    if (live.handle !== null) {
      const degraded = [...prepared.degraded]
      const warnings = [...prepared.warnings]
      if (!live.verified) {
        degraded.push(DEGRADED.NO_LIVE_REGISTRY)
        warnings.push('复用的会话没有活体证据（宿主没有 agents.get）：名册说它在，本窗口无法确认。')
      }
      logAt(rt, 'debug', 'materialize.reused', { team: teamId, agent: agentId, session: agent.sessionId, verified: live.verified })
      return {
        ok: true,
        sessionId: agent.sessionId,
        reused: true,
        verified: live.verified,
        handle: live.handle,
        raced: false,
        degraded: [...new Set(degraded)],
        warnings,
        unknownTools: [],
      }
    }
    // N-2：`unavailable`（查询失败）与 `absent`（确实不在）是两件事。前者不要静默当作
    // "会话死了"去重建 —— 重建会丢掉一个可能还活着的会话的上下文，而且用户会莫名其妙。
    if (live.reason === 'unavailable') {
      logAt(rt, 'error', 'materialize.live-unknown', { team: teamId, agent: agentId, session: agent.sessionId })
      return failed(
        MATERIALIZE_FAILURE.LIVE_UNKNOWN,
        `无法确认会话 ${String(agent.sessionId)} 是否还活着：${messageOf(live.error)}`,
      )
    }
  }

  // ④ 先确认名册写得回去，再建会话。"另一个窗口持有写权"是启动期的常态（规格 §13），而
  //    `agents.create` 要几百毫秒；先建会话再发现写不回去，就会留下一条没人拥有的会话。
  //
  //    判法：`rt.canWrite(teamId)`（装配层给的薄包装，通常就是 `isHeld`）优先；没有就
  //    `mutateTeam(team => undefined)` —— 它自己加锁、读、跑形状校验、写回一个字节都没改
  //    的名册，一次调用就把"写得回去吗"答了，且失败时名册不变。
  const probe = await probeWritable(rt, teamId, team, agentId, agent)
  if (probe.error !== null) {
    const reason = probe.error.code === 'live-unknown' || probe.error.code === 'read-only'
      ? (probe.error.code === 'read-only' ? MATERIALIZE_FAILURE.READ_ONLY : MATERIALIZE_FAILURE.LIVE_UNKNOWN)
      : writeFailure(probe.error)
    return failed(reason, messageOf(probe.error), { cause: probe.error })
  }

  // ⑤ 建会话。setup 里发生的一切由 `outcome` 带回来 —— setup 可能在 await 之后才跑完，
  //    所以在 create resolve 之前不能假设它做过任何事。
  const outcome = {
    persona: agent.persona,
    capabilityIds: prepared.capabilityIds,
    // 实际交给宿主的 agentOptions（含"回落到默认模型"那一份）——
    // `runtimeSetupOf` 用它落盘，别让面板看到一个空的 `{}` 而模型跑在别的 provider 上。
    agentOptions: { ...prepared.agentOptions },
  }
  const workspacePath = typeof rt.workspacePathOf === 'function' ? rt.workspacePathOf(teamId) : undefined

  /** setup 的全部内容：人格段、能力目录、团队工具、deny。 */
  // ★ 第二个形参是宿主交回的 **agent**（作用域键）：`setup?.(agent.ctx, agent)`。
  //   它必须一路传到能力工具的解析里（`definitionOptions` 的 `scope`），否则在 preset
  //   作用域里注册的工具（read/write/edit/glob/grep/web_*/skill/todo_write）一个都找不到。
  const compose = async (agentCtx, liveAgent) => {
    outcome.composed = true
    // ① ★ 先把宿主预设挂到这个会话上（**成员能不能用文件工具就靠这一步**）。
    //
    //   真机上 `read` / `write` / `edit` / `glob` / `grep` / `web_*` / `skill` / `todo_write`
    //   全部挂在 **agent preset 作用域**里（客户端开一条会话时先选预设，`dsh-agent-preset-registry`
    //   在那一刻把整棵 preset 挂上去）。而 `agents.create()` **不会**自动绑定任何预设 ——
    //   `CreateAgentOptions.meta.agentPreset` 只是写进会话头的一个字段，registry 不读它来挂载。
    //
    //   后果（2026-12-05 真机复现）：成员声明了 `capabilities: ['files']`，但
    //   `tools.get('read', agent)` 恒为 `undefined`，九个工具全部 `no-definition`，
    //   模型在群里回"我这个会话没有文件工具"。
    //
    //   所以这里在 setup 里显式挂一次：`agentPresets.mount(agentCtx, 默认预设)`。它把整棵
    //   preset（含 fs / web / skill / todo 工具、人格前缀、指令文件）挂进**这个 Agent 的
    //   作用域**，之后 `applyCapabilities` 的 `resolveTool(name, scope)` 才查得到定义。
    //   挂不上不影响物化：能力目录会按 `no-definition` 逐条记下来，团队工具照常可装。
    await mountAgentPreset(rt, agentCtx, outcome, options.preset)
    // 人格段：`text` 是函数，每次装配读的是**这一次**的定义（规格 §4.2 / §9.3：
    // 提示词前缀不在团队生命周期里改写，所以只有新会话才看得到新人格）。
    agentCtx.systemPrompt.section({
      name: IDENTITY_SECTION,
      order: IDENTITY_ORDER,
      text: () => (outcome.persona.trim() === ''
        ? REPLY_RULE
        : `${outcome.persona.trim()}\n\n${REPLY_RULE}`),
    })
    // 能力目录：按目录在**这个 scope** 里注册（"删行"而非"deny"，规格 §3.5）。
    //
    // ⚠️ **必须包起来**。`applyCapabilities` 在 `agentCtx.tools` 形状不对时**会抛**
    //   （`no-tools-service` / `context-unavailable`），而这个函数处在宿主
    //   `agents.create({ setup })` 的调用链上 —— 抛出去就是整个物化失败、会话建不出来，
    //   用户看到的是"Bot 建了但不回话"。能力装不上 **不等于** 这个 Bot 不能干活：
    //   人格段与团队工具都已经挂好了。所以降级成 `capability-tools` 并如实记原因。
    let applied
    try {
      applied = applyCapabilities(agentCtx, outcome.capabilityIds, definitionOptions(rt, agent, liveAgent))
    } catch (error) {
      outcome.applyError = messageOf(error)
      outcome.applyOk = false
      outcome.registeredTools = []
      outcome.skippedTools = []
      outcome.failedTools = []
      applied = null
      if (typeof rt.warn === 'function') {
        rt.warn(`agent-team: 成员「${agent?.name ?? agentId}」的能力目录没装上（${messageOf(error)}）；它只有团队工具`)
      }
    }
    if (applied !== null) {
      outcome.registeredTools = [...applied.registered]
      outcome.skippedTools = applied.skipped.map(entry => ({ name: entry.name, reason: entry.reason }))
      outcome.failedTools = applied.failed.map(entry => ({ name: entry.name, reason: entry.reason, detail: entry.detail }))
    }
    // `applyCapabilities` 的 `ok` 是"声明了的工具是否全部落地" —— Task 9 契约明写它可用来
    // fail-closed。这里不拒绝物化（人格挂上了、成员能干活），但**必须读它**：`ok: false`
    // 意味着工具面比声明的小，我们已经把逐工具原因记进 `failedTools` 并降级，现在再记一笔
    // "这条链路上确实看到了失败"，不让它只是一个恰好非空的数组。
    outcome.applyOk = applied.ok !== false
    // "有没有定义提供方"与"提供方给了几个定义"是两件事：前者看 `rt`，后者看结果。
    outcome.toolSource = hasDefinitionProvider(rt) ? TOOL_SOURCE.INJECTED : TOOL_SOURCE.NONE
    // ★ Task 21：**按角色**注册团队工具。Lead 拿 4 个 Lead 工具 + 3 个成员工具；
    //   成员只拿 3 个（`team_delegate` / `team_halt` / `team_list` 的定义**根本不注册** ——
    //   这是隔离的第一层，最强的那一层）。执行层 guard 由 `installToolsFor` 在
    //   `agentCtx.tools.guard` 存在时接上；宿主没给就如实记 `unavailable`。
    //
    //   失败**不**中断物化（人格挂上了、成员能干活）：`installToolsFor` 不抛，返回
    //   `installed:false` + `warnings`，两样都落进 `runtimeSetup.tools` 与结果的 `warnings`。
    try {
      // ★ 执行层守卫（`tools.guard`）是**同步**调用的（宿主 `checkGuards`），所以它需要一个
      //    同步可得"谁是 Lead"的镜像。这里在物化时把**这个团队当前**的 Lead 会话写进
      //    `rt.leadSessions`（一个 Set）—— 下一次会话创建时守卫就能读到。它不是判据
      //    （判据仍是 `rt.locate`），只是"哪个会话是 Lead"的缓存，物化时刷新。
      installLeadMirror(rt, team)
    } catch (error) {
      if (typeof rt.warn === 'function') rt.warn(`agent-team: 写 Lead 会话镜像失败（执行层守卫会 fail-closed）：${messageOf(error)}`)
    }
    try {
      outcome.teamTools = installToolsFor(agentCtx, agent?.id === team.leadId ? 'lead' : 'member', rt, liveAgent)
    } catch (error) {
      outcome.teamTools = { installed: false, registered: [], deny: [], denyApplied: [], guard: 'unavailable', warnings: [messageOf(error)] }
    }
    // deny：遮得住的遮，遮不住的照实记（Task 9 的契约表）。
    const denied = restrictUnknownTools(agentCtx, prepared.denyNames, {
      ...warnLogger(rt),
      ...(typeof liveAgent === 'object' && liveAgent !== null ? { scope: liveAgent } : {}),
    })
    outcome.deny = {
      denied: [...denied.denied],
      unrestrictable: [...denied.unrestrictable],
      unknown: [...denied.unknown],
      failed: [...denied.failed],
    }
    // `restrictUnknownTools` 的 `ok === false` = 用户写的 deny 仍有名字对模型可见。
    // Task 9 契约第二条：**记进 `runtimeSetup` 并告警，而不是当作成功**。这里两者都做。
    outcome.denyOk = denied.ok !== false
  }

  // ★ 工作区目录**必须真的存在**（真机踩过：Agent 一条消息都不回）。
  //
  //   `workspacePathOf` 的契约是"同步、不落盘"，注释里写着"目录由宿主的会话创建过程
  //   按需建立"—— 但宿主**并不会**建它。于是 `agents.create({ meta: { cwd } })` 拿到一个
  //   不存在的 cwd，物化在宿主内部失败：session 建不出来、`activity` 永远是 `unknown`、
  //   群里发的话只能排队或丢弃。表现就是"发了消息没人回"，而账本上看不出任何错误。
  //
  //   在这里 mkdir -p：幂等，已存在就是 no-op。
  if (typeof workspacePath === 'string' && workspacePath !== '') {
    try {
      await mkdir(workspacePath, { recursive: true })
    } catch (error) {
      // 建不出来就照实失败，不要带着一个假 cwd 去 create —— 那会得到一个"看起来在跑、
      // 其实永远不动"的 Agent，比直接报错难查得多。
      return failed(
        writeFailure(error),
        `无法创建团队工作区 ${workspacePath}：${messageOf(error)}`,
        { cause: error },
      )
    }
  }

  let handle
  // ★ 恢复优先于新建（2026-12-17 真机：重启后每拍心跳都换新会话）。
  //
  //   `agents.resume({ resumeSessionId, ... })` 会加载**名册里那条已有会话**的持久化日志，
  //   在其上重建 Agent —— 同一条会话、同一段历史，只是从"盘上的日志"变回"活体"。
  //   以前这里只会 `agents.create`（新 id、新会话），于是宿主每次重启、心跳第一次
  //   `no-live-agent` 就换来一条新会话：侧栏里"闲鱼管家"越攒越多，全是空的。
  //
  //   只有两种情况下才走新建：
  //   - 没有可恢复的 sessionId（新成员、或名册里是空）；
  //   - resume 明确说"这条会话不存在"（历史被删/从未落盘）。
  //   resume 因为别的错误失败（写权被占、日志损坏）时**不**新建 —— 新建只会把
  //   活得好好的历史顶掉，让用户更难查。
  //   resume 只在「复用分支没命中」时才有意义：会话不在了（典型是宿主重启），但
  //   名册里的 sessionId 指向的持久化日志还在 —— 恢复它，而不是换一条新会话。
  //   定义变了（needsRematerialize 为真）是另一回事：那要求按新定义重建，不能 resume。
  const resumable = !forceNew && !needsRematerialize(agent)
    && typeof agent.sessionId === 'string' && agent.sessionId !== ''
    && typeof rt.agents.resume === 'function'
  let resumed = null
  if (resumable) {
    try {
      handle = await rt.agents.resume({
        resumeSessionId: agent.sessionId,
        ...(Object.keys(prepared.agentOptions).length === 0 ? {} : { agentOptions: { ...prepared.agentOptions } }),
        setup: compose,
      })
      resumed = true
    } catch (error) {
      if (isMissingSessionError(error)) {
        resumed = false
      } else {
        logAt(rt, 'error', 'materialize.resume-failed', { team: teamId, agent: agentId, session: agent.sessionId, detail: messageOf(error) })
        return failed(MATERIALIZE_FAILURE.CREATE_FAILED, `无法恢复已有会话 ${String(agent.sessionId)}：${messageOf(error)}`, { cause: error })
      }
    }
  }
  if (handle === undefined) {
    try {
      handle = await rt.agents.create({
        // ★ 调用方指定 id 时用它（探针 S1：宿主原样接受）；不传则宿主自己 mint
        ...(preferredSessionId === null ? {} : { sessionId: preferredSessionId }),
        meta: workspacePath === undefined ? {} : { cwd: workspacePath },
        ...(Object.keys(prepared.agentOptions).length === 0 ? {} : { agentOptions: { ...prepared.agentOptions } }),
        setup: compose,
      })
    } catch (error) {
      // create 与它 await 的 setup 是同一条链路：哪一步抛都是"这次没建成"。
      //
      // 宿主在 `createAgent` 里**先** `sessions.prepare`/`enter`（所以 Session 确实建过），
      // setup 抛错时它自己 `dispose()` 回滚整个 Agent 然后 reject —— **调用方拿不到 handle**。
      // 本模块因此没有可交还的东西；把这一点写进 detail，而不是含糊地说"宿主自行回滚"。
      if (probe.error !== null) return failed(writeFailure(probe.error), messageOf(probe.error), { cause: probe.error })
      const partial = outcome.composed === true
        ? '（会话已在 setup 之前建出；宿主在 setup 失败时自行回滚它，但本模块拿不到 handle，无法代为交还）'
        : ''
      logAt(rt, 'error', 'materialize.create-failed', { team: teamId, agent: agentId, detail: messageOf(error) })
      return failed(MATERIALIZE_FAILURE.CREATE_FAILED, `${messageOf(error)}${partial}`, { cause: error })
    }
  }
  const sessionId = sessionIdOf(handle)
  if (!filled(sessionId)) {
    await disposeHandle(handle)
    return failed(MATERIALIZE_FAILURE.CREATE_FAILED, 'agents.create 没有交出 sessionId')
  }
  if (probe.error !== null) {
    // 会话建出来了，但名册本来就写不回去：交还宿主，然后如实说写不进去。
    await disposeHandle(handle)
    return failed(writeFailure(probe.error), messageOf(probe.error), { cause: probe.error })
  }

  // ⑥ 落盘：**一次 `mutateTeam`**，读-判-写都在 `withTeamLock` 里。
  //
  //    `runtimeSetup` 的 hash 按**落盘那一刻**的记录算（审查 M-4）：如果用户在 create 的
  //    几百毫秒里改了 persona，名册里是新 persona、hash 却是旧的，下一次物化会白白再重建
  //    一次，而且这条记录永远对不上事实。现在两者出自同一次事务读。
  //
  //    落盘用的是**新建时拿到的** handle（不是从 `agents.get` 重新取的对象）：那个对象上
  //    有 `dispose`，复用分支与说明都用它的 `agent`。§4.5 的"以 `agents.get` 为准"说的是
  //    **拿不到 create 的实例时**的兜底，不是每次都重新取 —— 重新取会丢掉 `dispose`。
  const written = await commit(rt, { teamId, agentId, agent, sessionId, outcome, prepared, keepSession })
  logAt(rt, written.error === null ? 'info' : 'error', 'materialize.commit', {
    team: teamId,
    agent: agentId,
    session: sessionId,
    reused: resumed === true,
    error: written.error === null ? null : messageOf(written.error),
    registeredTools: outcome.registeredTools?.length ?? 0,
    failedTools: outcome.failedTools?.length ?? 0,
    // ★ 逐工具原因要能看见（只记个数等于没说）：`glob` / `pwsh` 这类在本宿主没有定义的，
    //   面板上只会表现为"这个 Bot 不会用工具"，而这行日志直接给出原因码。
    failed: (outcome.failedTools ?? []).map((entry) => `${entry.name}:${entry.reason}`),
    capabilityError: outcome.applyError ?? null,
    toolSource: outcome.toolSource ?? null,
    model: prepared.usedDefaultModel ?? null,
    degraded: outcome.degraded ?? [],
  })
  if (written.error !== null) {
    await disposeHandle(handle)
    // N-6：成员在物化期间被删掉，不是"写坏了" —— 用独立的原因码，且会话已经交还。
    const reason = written.error.code === 'agent-team/agent-removed'
      ? MATERIALIZE_FAILURE.AGENT_REMOVED
      : writeFailure(written.error)
    return failed(reason, messageOf(written.error), { cause: written.error })
  }
  // ★ 落盘之后补写 Lead 镜像（理由见 `recordLeadSession`）：setup 那一刻名册里还没有
  //   sessionId，光靠 setup 里的那一次写入等于**没写**，Lead 的 `team_list` 会被守卫拒。
  //   `keepSession` 时这条会话**不是** Lead 的前台会话，不该进镜像（那会让任务会话拿到
  //   Lead 身份）；Lead 的身份由它的前台会话承担。
  if (!keepSession) {
    try {
      recordLeadSession(rt, written.team ?? team, agentId, sessionId)
    } catch (error) {
      if (typeof rt.warn === 'function') rt.warn(`agent-team: 写 Lead 会话镜像失败（执行层守卫会 fail-closed）：${messageOf(error)}`)
    }
  }

  // ⑦ 旧会话那条说明（规格 §4.3）：**落盘成功之后**才发，而且只发给"名册里原来指向、
  //    现在仍然活着"的那条会话。create 失败时走不到这里，所以不会出现"说要重启、其实没重启"。
  const degraded = [...new Set([...prepared.degraded, ...degradedOf(outcome)])]
  const warnings = [...prepared.warnings]
  const previous = written.previousSessionId
  // `keepSession` 时名册上的 `sessionId` 根本没变（任务会话只刷新 `runtimeSetup`），
  // 所以"旧会话"不存在 —— 不能说"你的会话换到别处去了"，那是假消息。
  if (!keepSession && previous !== null && previous !== sessionId) {
    const old = liveHandle(rt, previous, agent.name)
    if (old.handle !== null) {
      const delivered = deliverNote(rt, old, sessionId)
      if (!delivered.ok) {
        degraded.push(DEGRADED.NOTE_UNDELIVERED)
        warnings.push(`旧会话 ${previous} 的说明没有投出去：${delivered.detail}`)
      }
    } else if (old.reason === 'unavailable') {
      // N-2：没查成 ≠ 不在。不发（拿不到投递对象），但要说清是"查不到"而不是"没了"。
      degraded.push(DEGRADED.NOTE_UNDELIVERED)
      warnings.push(`旧会话 ${previous} 的说明没有投出去：查询活体注册表失败（${messageOf(old.error)}）`)
    } else {
      // 旧会话确实不在了（宿主重启过）。没有听众，不发 —— 这不是"发失败"。
      warnings.push(`旧会话 ${previous} 已经不在活体注册表里，按规格 §4.3 不发重启说明。`)
    }
  }
  // ⚠️ **`outcome.deny` 只在 `setup` 跑过之后才存在**（`compose` 里填的）。而 `setup` 是否跑、
  // 何时跑完**不由本模块决定**：宿主可以在 create 里 await 它，也可以延后。第一版这里写
  // `!outcome.denyOk` → `outcome.deny.unknown`，于是"setup 没跑"直接变成一次
  // `Cannot read properties of undefined (reading 'unknown')`，整个物化被判 create-failed
  // （Task 25 的真机 D2 就是这一条，但它的根因是**两个**：`rt.agents` 形态 + 这里）。
  // 现在的判据：**只有 setup 真的跑过**（`outcome.composed === true`）才谈"deny 有没有核实"。
  if (outcome.composed === true && !outcome.denyOk) {
    warnings.push(`用户写的 deny 没能全部核实：${(outcome.deny?.unknown ?? []).join(', ') || '(见 deny.failed)'}`)
  }
  if (outcome.composed === true && !outcome.applyOk) {
    warnings.push(`能力工具没有全部落地：${outcome.failedTools.map(entry => entry.name).join(', ')}`)
  }
  // setup 一次都没跑：会话建出来了，但人格 / 能力 / 团队工具**一个都没挂上**。这必须是一条
  // 看得见的降级，不能只是一句"ok:true"。
  if (outcome.composed !== true) {
    degraded.push(DEGRADED.SETUP_SKIPPED)
    warnings.push('宿主没有在 create 里跑 setup：这条会话没有挂上人格段、能力工具与团队工具（工具面是空的）。')
  }
  // Task 21：团队工具没装上（或只装上一部分）同样是"工具面比预期小"，必须能看见。
  for (const message of outcome.teamTools?.warnings ?? []) warnings.push(message)
  if (outcome.teamTools?.installed === false) degraded.push(DEGRADED.TEAM_TOOLS)

  return {
    ok: true,
    sessionId,
    // resume 成功 = 沿用了名册里那条已有会话（同一 id、同一段历史），语义上就是"复用"。
    reused: resumed === true,
    verified: true,
    handle,
    // N-5：`raced` 是"这条会话是按**旧**定义建的"这一事实，必须有一条真的出口；
    // 只写进名册、不交回调用方，等于没人知道。两条出口：这里 + `runtimeSetup.raced`。
    raced: written.raced === true,
    degraded: [...new Set([...degraded, ...(written.transactional ? [] : [DEGRADED.NO_TRANSACTION])])],
    warnings,
    // 同样只在 setup 跑过之后才有意义（见上面 `outcome.composed` 那段）。
    unknownTools: [...(outcome.deny?.unknown ?? [])],
  }
}

// ---------------------------------------------------------------------------
// 准备阶段（不碰 IO）
// ---------------------------------------------------------------------------

/**
 * 把所有"建会话之前就该说清楚"的判定做完。
 *
 * 纯函数：只读成员记录 + 平台，不碰名册、不碰宿主 —— 这样"拒绝发生在建房之前"是一个可以
 * 用代码阅读确认的事实，而不是靠调用顺序的巧合。
 *
 * @param {object} agent
 * @param {string} [platform]
 * @returns {{
 *   failed?: object,
 *   capabilityIds: string[],
 *   denyNames: string[],
 *   agentOptions: object,
 *   degraded: string[],
 *   warnings: string[],
 * }}
 */
/**
 * 这个成员记录里**没有**可用的模型配置（`provider` 与 `model` 至少要有一个缺）。
 *
 * @param {object} agent
 * @returns {boolean}
 */
function missingModel(agent) {
  const model = agent?.model
  const source = isRecord(model) ? model : {}
  const provider = typeof source.provider === 'string' ? source.provider.trim() : ''
  const modelId = typeof source.model === 'string' ? source.model.trim() : ''
  return provider === '' || modelId === ''
}

/**
 * 宿主的默认模型选择（`agentDefaultModel.currentSelection()`）。
 *
 * 服务可能不在（老宿主 / 精简装配），`currentSelection` 也可能抛 —— 一律返回 `null`，
 * 调用方按"没有默认模型"处理（那就不加 agentOptions，让宿主的报错原样露出来）。
 *
 * @param {object} rt
 * @returns {{ provider: string, model: string, reasoningEffort?: string } | null}
 */
function resolveDefaultModel(rt) {
  let service
  try {
    service = typeof rt?.get === 'function' ? rt.get('agentDefaultModel') : rt?.agentDefaultModel
  } catch {
    return null
  }
  if (service === null || service === undefined || typeof service.currentSelection !== 'function') return null
  let picked
  try {
    picked = service.currentSelection()
  } catch {
    return null
  }
  if (!isRecord(picked)) return null
  const provider = typeof picked.provider === 'string' ? picked.provider.trim() : ''
  const model = typeof picked.model === 'string' ? picked.model.trim() : ''
  if (provider === '' || model === '') return null
  return {
    provider,
    model,
    ...(typeof picked.reasoningEffort === 'string' && picked.reasoningEffort !== ''
      ? { reasoningEffort: picked.reasoningEffort }
      : {}),
  }
}

function prepare(agent, platform) {
  // 1. 身份（Review Focus #1）。判据见 `hasIdentityContent`：不可见字符不算身份。
  if (!hasIdentityContent(agent.persona)) {
    return {
      failed: failed(MATERIALIZE_FAILURE.EMPTY_PERSONA, 'persona 里没有任何字母/数字/emoji：没有身份的 Agent 不许存在'),
      capabilityIds: [],
      denyNames: [],
      agentOptions: {},
      degraded: [],
      warnings: [],
    }
  }

  // 2. 能力 ∩ deny：声明了又明确屏蔽，是用户自己还没决定，替它猜一个方向是错的。
  const conflicts = declaredToolConflicts(agent, platform)
  if (conflicts.length > 0) {
    return {
      failed: failed(MATERIALIZE_FAILURE.DENIED_DECLARED_TOOLS, denyConflictsDetail(conflicts), { conflicts }),
      capabilityIds: [],
      denyNames: [],
      agentOptions: {},
      degraded: [],
      warnings: [],
    }
  }

  const capabilityIds = declaredCapabilityIds(agent)
  const denyNames = normalizedNames(agent.denyTools)
  const { options, dropped } = agentOptionsOf(agent)
  const degraded = []
  const warnings = []

  // 3. 一个能力都没有：合法，但会话的工具面是空的，这件事必须看得见。
  if (capabilityIds.length === 0) {
    degraded.push(DEGRADED.NO_CAPABILITIES)
    warnings.push('这个成员没有声明任何能力：会话建出来了，但它一个能力工具都没有。')
  }

  // 4. deny 里不可能生效的名字（打错字、或本平台上不存在，例如 Windows 上写 bash）：
  //    它们连"宿主有没有这个工具"都谈不上 —— 目录里就没有这个名字。
  //
  //    注意 `capabilities` 是**目录**的镜像：一个目录外的全局工具（例如 `plugin_manager`）
  //    同样会落进这里。这是有意的保守方向：物化在建会话之前拿不到"宿主此刻有哪些工具"的
  //    清单，所以只能在建完之后由 `restrictUnknownTools` 给出确定答案（见 `deny.unknown`）。
  //    措辞据此写成"不在能力目录里"，而不是断言"一定不生效"。
  const ignored = ignoredDenyNames(agent, platform)
  if (ignored.length > 0) {
    degraded.push(DEGRADED.IGNORED_DENY)
    warnings.push(`denyTools 里有名字不在能力目录里（本插件无法确认宿主是否真的有它）：${ignored.join(', ')}`)
  }

  // 4b. 把**能力 id** 写进 denyTools：看起来最合理，实际不会生效（服务端没有"能力"这个
  //     可屏蔽对象）。给出明确指引，而不是当成错字、也不静默放行。
  const byCapability = capabilityDenyIds(agent)
  if (byCapability.length > 0) {
    degraded.push(DEGRADED.IGNORED_DENY)
    warnings.push(
      `denyTools 里写的是能力 id（${byCapability.join(', ')}）：要屏蔽一项能力，请从 capabilities 里删掉它`
      + '（规格 §3.5 的"删行"）；按 id 写不会生效。',
    )
  }

  // 5. 宿主读不到的字段：丢弃并报告，绝不塞进 agentOptions 假装生效。
  if (dropped.length > 0) {
    degraded.push(DEGRADED.DROPPED_FIELDS)
    warnings.push(`这些字段宿主读不到，已经丢弃：${dropped.join(', ')}`)
  }

  return { capabilityIds, denyNames, agentOptions: options, degraded, warnings, ignoredDeny: ignored }
}

// ---------------------------------------------------------------------------
// 落盘
// ---------------------------------------------------------------------------

/**
 * 探一次写权：**优先问，不动盘**。
 *
 * 三级（每一级都真的实现，没有空壳分支）：
 *
 *   1. `rt.canWrite(teamId)` —— 装配层给的薄包装（通常就是 `lib/state/lock.js` 的 `isHeld`）。
 *      不写盘、不落任何字节，这是**最便宜**的判法（审查 M-5 要的就是这一条）；
 *   2. `rt.mutateTeam(teamId, () => undefined)` —— 读 + 加锁 + 形状校验 + 写回原样。
 *      一次调用就把"写得回去吗"答了，且失败时名册一个字节都没变；
 *   3. 只有 `rt.writeTeam`（老装配）—— 整份写一遍再读回来判，**明确降级**
 *      （`transactional: false` → 结果里记 `no-transaction`）。
 *
 * @returns {Promise<{ error: object | null, checked: 'can-write'|'mutate'|'write' }>}
 *   `checked` 记录**哪一级**给出了答案；`'write'` 意味着这一次探针真的写了盘。
 */
async function probeWritable(rt, teamId, team, agentId, agent) {
  if (typeof rt.canWrite === 'function') {
    let writable
    try {
      writable = await rt.canWrite(teamId)
    } catch (error) {
      // N-7：`canWrite` 自己抛错 = **没问成**，不是"写不进去"。用独立原因码，
      // 否则一次锁文件读失败会被报成 write-failed，用户会去查磁盘。
      return { error: codedError('live-unknown', `无法确认团队 ${JSON.stringify(teamId)} 是否可写：${messageOf(error)}`, { cause: error }), checked: 'can-write' }
    }
    if (writable === false) {
      return { error: codedError('read-only', `本窗口没有写权，拒绝物化团队 ${JSON.stringify(teamId)}`), checked: 'can-write' }
    }
    return { error: null, checked: 'can-write' }
  }
  if (typeof rt.mutateTeam === 'function') {
    try {
      await rt.mutateTeam(teamId, () => undefined)
      return { error: null, checked: 'mutate' }
    } catch (error) {
      return { error, checked: 'mutate' }
    }
  }
  try {
    await rt.writeTeam(teamId, withAgent(team, agentId, agent))
    return { error: null, checked: 'write' }
  } catch (error) {
    return { error, checked: 'write' }
  }
}

/**
 * 落盘：一次 `mutateTeam` 里完成"重读 → 只改这一个成员 → 写回"。
 *
 * 事务内重新算 hash（`personaHash(current)`），所以 `runtimeSetup` 记录的永远是**落盘那
 * 一刻**的定义。若事务读到的记录已经与开始时不同（用户在 create 期间编辑过），结果照写
 * —— 但 `runtimeSetup.raced` 会标出来，下一次派活就知道"这条会话是按旧定义建的"，而不必
 * 等到下次物化才发现。
 *
 * @returns {Promise<{ error: object | null, transactional: boolean, previousSessionId: string | null, raced: boolean }>}
 */
async function commit(rt, { teamId, agentId, agent, sessionId, outcome, prepared, keepSession = false }) {
  const apply = (team) => {
    const current = team?.agents?.[agentId]
    // 成员在 create 的几百毫秒里被删掉了：不复活它（早先版本 `?? agent` 会把别人刚删的
    // 成员写回去）。会话交给调用方处理 —— 名册里已经没有人认领它了。
    if (!isRecord(current)) {
      return { error: codedError('agent-team/agent-removed', `成员 ${agentId} 在物化期间从名册里被删除了`), previousSessionId: null, raced: false }
    }
    const raced = current.persona !== agent.persona
      || personaHash(current) !== personaHash(agent)
      || declaredCapabilityIds(current).join('\u0000') !== declaredCapabilityIds(agent).join('\u0000')
    const previousSessionId = filled(current.sessionId) ? String(current.sessionId) : null
    const patch = runtimeSetupOf(outcome, current, sessionId, raced, prepared.degraded, prepared.usedDefaultModel)
    // ★ `keepSession`：这是**一条任务**的会话，不是这个成员的前台会话（见 `materializeNow`）。
    //   只刷新"用哪份定义建的"那一格，`sessionId` 原样留给日常对话。
    team.agents[agentId] = keepSession
      ? { ...current, runtimeSetup: patch }
      : { ...current, sessionId, runtimeSetup: patch }
    return { error: null, previousSessionId, raced }
  }

  if (typeof rt.mutateTeam === 'function') {
    try {
      const result = await rt.mutateTeam(teamId, apply)
      if (!isRecord(result)) {
        // 调用方的 `mutateTeam` 没把 `fn` 的返回值交出来：仍然成功的写，但拿不到
        // "旧会话是谁"。按不可知处理，不猜。
        return { error: null, transactional: true, previousSessionId: null, raced: false }
      }
      return { ...result, transactional: true }
    } catch (error) {
      return { error, transactional: true, previousSessionId: null, raced: false }
    }
  }

  // 降级：只有 `writeTeam`。整份替换，跨模块丢写保护消失 —— 结果里记 `no-transaction`。
  try {
    const team = await rt.readTeam(teamId)
    const result = apply(team)
    if (result.error !== null) return { ...result, transactional: false }
    await rt.writeTeam(teamId, team)
    return { ...result, transactional: false }
  } catch (error) {
    return { error, transactional: false, previousSessionId: null, raced: false }
  }
}

/** 一份团队的浅拷贝，其中 `agentId` 那条换成 `record`。调用方传进来的团队不被就地改。 */
function withAgent(team, agentId, record) {
  return { ...team, agents: { ...team.agents, [agentId]: record } }
}

/** 名册里这条记录可用吗（对象、且不是数组）。 */
function isRecord(record) {
  return record !== null && typeof record === 'object' && !Array.isArray(record)
}

/** 有没有工具定义提供方（`resolveTool` 或 `tools` 容器）。 */
function hasDefinitionProvider(rt) {
  return typeof rt?.resolveTool === 'function' || (rt?.tools !== undefined && rt?.tools !== null)
}

/**
 * 把宿主的**默认 agent preset** 挂到这个会话的作用域上。
 *
 * ## 为什么必须做（2026-12-05 真机复现）
 *
 * 真机 profile 里 `read` / `write` / `edit` / `glob` / `grep` / `web_*` / `skill` /
 * `todo_write` 都不在部署级全局层，而在 **agent preset 作用域**。客户端开一条会话时
 * 先选预设，`dsh-agent-preset-registry` 把整棵 preset 挂到那条会话的 scope 上；而本插件用
 * `agents.create()` 建成员时**从来不挂预设** —— `meta.agentPreset` 只是写进会话头的字符串，
 * registry 不读它。结果就是：成员声明了 `capabilities: ['files']`，一个文件工具都解析不到
 * （`failedTools` 九条 `no-definition`），模型只能回"我没有文件工具"。
 *
 * ## 为什么不直接读 `rt.agentPresets` 的 `defaultId` 再 `mount`
 *
 * registry 的 `default` 是**配置里的静态值**（`standard`），而用户实际选中的预设可能是
 * 另一个（`selectedDefault`，桌面 profile 里是 `cordis`）。会话头里的 `agentPreset` 才是
 * "这条会话该用哪套"的权威 —— 但 readings 它需要它在创建时就传进 `meta`。
 * 所以顺序是：调用方（`index.js` 的 `spawnTaskSession` / `materialize` 路径）把想要的
 * 预设名放进 `options.preset`，这里挂它；没给时退到 registry 的 `defaultId`。
 *
 * ## 失败不拦
 *
 * 挂载失败（宿主没有 registry、预设不存在、挂载器抛错）**不**让物化失败：能力目录会按
 * `no-definition` 逐条记进 `failedTools`，团队工具照常装。把原因记进 `outcome` 以便排查。
 *
 * @param {object} rt
 * @param {object} agentCtx `setup` 收到的会话作用域 ctx
 * @param {object} outcome 物化结果累加器（写入 `preset` 一格）
 * @param {string} [wanted] 调用方指定的预设 id
 * @returns {Promise<void>}
 */
async function mountAgentPreset(rt, agentCtx, outcome, wanted) {
  if (agentCtx === null || typeof agentCtx !== 'object') return
  let registry
  try {
    registry = typeof rt?.get === 'function' ? rt.get('agentPresets') : undefined
  } catch {
    registry = undefined
  }
  if (registry === null || registry === undefined || typeof registry.mount !== 'function') {
    outcome.preset = { mounted: false, reason: 'no-registry' }
    return
  }
  const id = typeof wanted === 'string' && wanted !== '' ? wanted : registry.defaultId
  if (typeof id !== 'string' || id === '') {
    outcome.preset = { mounted: false, reason: 'no-default' }
    return
  }
  try {
    const mounted = await registry.mount(agentCtx, id)
    outcome.preset = { mounted: true, id: typeof mounted?.id === 'string' ? mounted.id : id }
  } catch (error) {
    outcome.preset = { mounted: false, id, reason: messageOf(error) }
    if (typeof rt.warn === 'function') {
      rt.warn(`agent-team: 会话没能挂上预设「${id}」（${messageOf(error)}），能力工具可能解析不到`)
    }
  }
}

/** `setup` 交给 `applyCapabilities` 的选项：定义提供方与平台，原样转发。 */
function definitionOptions(rt, agent, scope) {
  return {
    // `scope` 是**这个 Agent 的作用域键**（宿主 `setup(agentCtx, agent)` 的第二个参数）。
    // 解析与列举都必须带它：真机上 fs / web / skill / todo 这些工具挂在 agent preset
    // 作用域里，不带 scope 只能看到部署级全局（只有 `pwsh`），其余全被判 no-definition。
    ...(typeof scope === 'object' && scope !== null ? { scope } : {}),
    ...(typeof rt?.resolveTool === 'function'
      ? { resolveTool: (name) => rt.resolveTool(name, scope) }
      : {}),
    ...(rt?.tools === undefined || rt?.tools === null ? {} : { tools: rt.tools }),
    ...(typeof rt?.platform === 'string' ? { platform: rt.platform } : {}),
    skillDirs: normalizedNames(agent?.skills),
  }
}

/**
 * `restrictUnknownTools` 的告警落点。
 *
 * 缺省**不再是空函数**：`rt.warn` 没接时降级到 `console.warn`，且每个进程只抱怨一次
 * （审查 I-9：`ok:false` 的告警"在真机上不存在"）。
 */
let warnedAboutLogger = false
function warnLogger(rt) {
  if (typeof rt?.warn === 'function') return { warn: rt.warn }
  return {
    warn: (message) => {
      if (warnedAboutLogger) return
      warnedAboutLogger = true
      console.warn(`[agent-team] ${message}（rt.warn 未接入，后续同类告警不再打印）`)
    },
  }
}

// ---------------------------------------------------------------------------
// 活体句柄
// ---------------------------------------------------------------------------

/**
 * 一条会话的活体句柄。
 *
 * 四种答案（N-2：**"查询失败"与"确实不在"必须分开**，否则一次注册表抖动会被说成
 * "会话已经不在了"，用户会去做一次没必要的重建）：
 *
 *   - `agents.get` 在且返回对象 → `{ handle, verified: true, reason: null }`；
 *   - `agents.get` 在且返回空 → `{ handle: null, verified: true, reason: 'absent' }`（确实不在）；
 *   - `agents.get` 抛错 → `{ handle: null, verified: false, reason: 'unavailable', error }`
 *     （**没查成**，不等于不在）；
 *   - `agents.get` 不存在 → `{ handle: <只有 id 的壳>, verified: false, reason: 'no-registry' }`。
 *
 * 后两种都 `verified: false`，但 `reason` 不同：前者应当重试/告警，后者是"宿主这个版本
 * 没有注册表"。调用方据此决定是重建、还是先确认。
 *
 * @returns {{ handle: object | null, verified: boolean, reason: 'live'|'absent'|'unavailable'|'no-registry'|null, error?: object }}
 */
function liveHandle(rt, sessionId, agentName) {
  if (!filled(sessionId)) return { handle: null, verified: true, reason: 'absent' }
  const get = rt?.agents?.get
  if (typeof get !== 'function') {
    return { handle: { agent: { id: sessionId, name: agentName } }, verified: false, reason: 'no-registry' }
  }
  let live
  try {
    live = get(sessionId)
  } catch (error) {
    // N-2：查询失败 ≠ 会话不在。不复用（拿不到证据就不能赌），但原因要分开报。
    return { handle: null, verified: false, reason: 'unavailable', error }
  }
  if (live === null || typeof live !== 'object') return { handle: null, verified: true, reason: 'absent' }
  // §4.5：`agents.get` 与 create 返回的是同一个实例（`AgentRegistry.get` 返回 `entry.agent`），
  // 所以拿它的结果不会丢能力面。
  return { handle: { agent: live }, verified: true, reason: 'live' }
}

/**
 * 从 handle 里取 sessionId。
 *
 * 宿主 `AgentHandle` 是 `{ agent, dispose }`，而 `agent.id` **就是** session id
 * （`AgentRegistry.enter` 校验 `agent.id === agent.session.id`）。`handle.sessionId` 在宿主
 * 形状里**不存在**（审查 M-1），所以只留 `agent.id` 一臂，并把旁证写成注释而不是死代码。
 * @returns {string | null}
 */
function sessionIdOf(handle) {
  const candidate = handle?.agent?.id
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
 * 给旧会话发一条说明。
 *
 * 走 `followup`（规格 §5.1：note 也是投递）。消息形状与 `createUserMessage` 一致、带新
 * `id`（见 `noteMessage`）。
 *
 * **事实更正（fix round 2）**：早先这里的注释写"`followup` 不在 `Agent` 类型上"——**这是错的**。
 * 宿主 `Agent` 接口就声明了 `followup(message: UserMessage): void`
 * （`dsh-agent/src/runtime-types.ts:252`，与 `send`/`steer`/`inject` 同组）。`typeof` 检查
 * 保留，但它防的是"活体注册表交回了一个形状不对的对象"，不是在补一个类型缺口。
 *
 * 不传幂等键：T-1 的结论是幂等键在 API 层不被支持（`followup` 只收一个实参）。
 * @param {object} rt
 * @param {object} live - `liveHandle()` 交出的 `{ handle }`。
 * @param {string} newSessionId
 * @returns {{ ok: true } | { ok: false, detail: string }}
 */
function deliverNote(rt, live, newSessionId) {
  const target = live?.handle?.agent
  if (typeof target?.followup !== 'function') {
    return { ok: false, detail: '活体会话对象上没有 followup（注册表交回的形状不对）' }
  }
  try {
    target.followup(noteMessage(RESTART_NOTE(newSessionId)))
    return { ok: true }
  } catch (error) {
    if (typeof rt?.warn === 'function') {
      rt.warn(`agent-team: 旧会话的说明没有投出去：${messageOf(error)}`)
    }
    return { ok: false, detail: messageOf(error) }
  }
}

/** 这一次物化降级成了什么样（`runtimeSetup.degraded` 的来源，也是结果的 `degraded`）。 */
function degradedOf(outcome) {
  const degraded = []
  // ① 逐工具失败（声明了没装上的）。
  if ((outcome?.failedTools ?? []).length > 0) degraded.push(DEGRADED.CAPABILITY_TOOLS)
  // ② 整段能力目录就没跑起来（`applyCapabilities` 抛错，见 setup 里的 try/catch）。
  if (typeof outcome?.applyError === 'string' && outcome.applyError !== '') degraded.push(DEGRADED.CAPABILITY_TOOLS)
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
 * | `sessionId` | 排查"名册说它有会话" | 与 `agent.sessionId` 同一时刻写的 |
 * | `agentOptions` | 面板对照 | **实际传给宿主的那份**：用户以为的与宿主拿到的可能不同 |
 * | `registeredTools` / `skippedTools` / `failedTools` | 面板、下一次交接 | "声明了但它其实没有这个工具"必须能查 |
 * | `deny` | 面板 | 用户写的 deny 里哪些真的被遮住了、哪些没有、哪些根本不存在 |
 * | `degraded` | 派活 / UI | 一句话能扫的降级标记；**没有降级就不写这个键** |
 * | `raced` | 下一次派活 | 落盘时发现定义在 create 期间被改过：这条会话按旧定义建的 |
 *
 * @returns {object}
 */
function runtimeSetupOf(outcome, current, sessionId, raced, preparedDegraded = [], usedDefaultModel = null) {
  /**
   * ★ 记的是**实际传给宿主的那份**，不是从名册重算的一份。
   *
   * 名册里 `model: null` 时我们会回落到宿主的默认模型（见 `resolveDefaultModel`），
   * 那份只活在 `prepared.agentOptions` 里。以前这一格用 `agentOptionsOf(current)` 重算，
   * 回落**永远不显示** —— 面板看到 `agentOptions: {}`，而模型其实跑在 cli-claude 上。
   */
  const effectiveOptions = { ...agentOptionsOf(current).options, ...(isRecord(outcome?.agentOptions) ? outcome.agentOptions : {}) }
  const setup = {
    personaHash: personaHash(current),
    capabilityIds: declaredCapabilityIds(current),
    identitySection: IDENTITY_SECTION,
    sessionId,
    agentOptions: effectiveOptions,
    // 记下"这份模型是从宿主的默认值回落的"，排查时一眼能看出不是用户显式配的。
    ...(usedDefaultModel === null ? {} : { defaultModel: usedDefaultModel }),
    toolSource: outcome.toolSource,
    // 这个会话挂的是哪个 agent preset（`read` / `write` / `web_*` 这些工具挂在哪一层，
    // 排查"能力工具为什么没装上"时第一眼看它）。挂载失败的原因也在这里。
    ...(isRecord(outcome.preset) ? { preset: { ...outcome.preset } } : {}),
    registeredTools: [...(outcome.registeredTools ?? [])],
    skippedTools: [...(outcome.skippedTools ?? [])],
    failedTools: [...(outcome.failedTools ?? [])],
    // ★ 能力目录**整段**没跑起来时的原因（`applyCapabilities` 抛错）。有它才算"查得出
    //   为什么这个成员一个能力工具都没有"—— 以前那种情况只表现为 `degraded` 里一个标记。
    ...(typeof outcome.applyError === 'string' && outcome.applyError !== ''
      ? { capabilityError: outcome.applyError }
      : {}),
    deny: { ...(outcome.deny ?? {}) },
    // ★ Task 21：这个会话的工具面（角色、装了哪几个、guard 接没接上、deny 结果）。
    //   面板与排查都要它 —— "成员到底有没有 team_delegate" 必须能查，而不是靠猜。
    //   `deny` 是**想要遮的**（名字表），`denyApplied` 是**真的送去且没被证伪**的（生效的）。
    //   面板要判断"第二层到底有没有起作用"请看 `denyApplied`（审查 M-6）。
    //   ★ Task 26 A-1：这一格**不再手抄字段** —— 它走 `toolInstallationReport`（`tools/index.js`），
    //   与 `installToolsFor` 的返回、`installReport` 共用一个键表。早先这里是照报告逐字抄的
    //   一份，报告改了名字这一格就开始说谎，且没有任何用例会红。
    ...(isRecord(outcome.teamTools) ? {
      tools: {
        ...toolInstallationReport(outcome.teamTools),
        // 名字列表仍是 `installToolsFor` 的 `registered`（"装上了哪几个"），只是名字叫 `installed`。
        installed: [...(outcome.teamTools.registered ?? [])],
      },
    } : {}),
  }
  // 准备阶段的降级（空能力 / 目录外的 deny / 被丢弃的字段）与会话阶段的降级**必须一起落盘**：
  // 前者是"建会话之前就知道的事实"，不写进 `runtimeSetup` 的话，面板只能看到一个 `ok:true`。
  const degraded = [...new Set([...preparedDegraded, ...degradedOf(outcome)])]
  if (degraded.length > 0) setup.degraded = degraded
  if (raced === true) setup.raced = true
  return setup
}
