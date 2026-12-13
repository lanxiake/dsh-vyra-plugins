/**
 * 团队名册（`teams/<teamId>.json`）的读写、迁移与写入门禁。
 *
 * 一个团队 = 一个 JSON 文件：名册（`agents`）与任务表（`tasks`）都在里面，任何一处
 * 变化都整份重写。这份文件是**整个插件的状态真相**：读错一次，调度器就按错的名册
 * 派活；写错一次，用户的任务记录就没了。所以本模块的纪律都不是可选项：
 *
 * ## 1. 写之前必须仍然持有写权（{@link writeTeam}）
 *
 * `acquire()` 返回的 `readOnly: true` 只是调用那一刻的一个返回值。之后另一个 DSH
 * 窗口可能已经接管、本窗口自己也可能已经退让。若写的时候只凭「启动时抢到过」就写，
 * 两个窗口照样互相覆盖。所以**每个写点**（本模块只此一个）在落盘前都重新问一次
 * {@link isHeld}，不是就抛 `code: 'read-only'`。
 *
 * ## 2. 读到坏 JSON 先重读，不要一次就转只读（{@link readTeam}）
 *
 * 规格 §13 的实测：Windows 上目标被任何句柄打开着时 `rename` 会 `EPERM`，所以正常
 * 负载下写会频繁退到**降级覆写**，而降级覆写会撕裂 —— 并发读者读到半截 JSON 是
 * **正常工况**，不是数据损坏。一次 `broken-json` 就备份 + 锁成只读，会把一次正常的
 * 并发写变成「团队被锁死」。正确语义：重读 {@link BROKEN_JSON_RETRIES} 次 ×
 * {@link BROKEN_JSON_RETRY_DELAY_MS}，仍坏才备份 + 抛错（由上层降级为只读）。
 *
 * ## 3. 读-改-写是一个事务，不是一个约定（{@link mutateTeam}）
 *
 * 「先 `readTeam`、改内存、再 `writeTeam`」如果靠调用方记得套 {@link withTeamLock}，
 * 二十几个任务里迟早有一个忘掉 —— 而 `writeTeam` 无法分辨手上那份是不是已经过期。
 * 所以**完整的修改入口只有一个**：{@link mutateTeam} 自己加锁、读、改、写。半套的
 * `addAgent` / `addTask` 只作为 `__` 前缀的内部接缝导出，给测试与 `mutateTeam` 用。
 *
 * ## 4. 进程内串行 ≠ 跨进程锁
 *
 * {@link withTeamLock} 是**本进程内**按 `root\0teamId` 串行的异步队列：它防的是
 * 「同一进程里两次并发把同一个团队读-改-写、后写的盖掉先写的」。它**看不见**另一个
 * DSH 窗口 —— 那一道由 `lock.js` 的单写者锁负责，本模块通过 {@link writeTeam} 里的
 * `isHeld` 门禁接入。两者是不同的东西，不能互相替代：没有 `withTeamLock`，一个进程
 * 自己就能踩自己；没有 `isHeld`，两个进程会互相踩。
 *
 * 名字的比较用 `toLowerCase()` 之后全等（{@link __isNameTaken}），**不用**「折叠成驼峰」
 * 一类的 key 化处理：那会让 `Alice` 和 `alice` 撞成同一个身份，而用户在群里 `@` 的是
 * 名字，两个名字必须能指向两个人。
 *
 * @module dsh-vyra-agent-team/state/team
 */
import { mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'

import { AGENT_STATUS, TASK_STATUS } from '../constants.js'
import { AGENT_ID_PREFIX, isValidId, newAgentId, newTaskId, TASK_ID_PREFIX, TEAM_ID_PREFIX } from '../ids.js'
import { createKeyedQueue } from '../keyed-queue.js'
import { backupBroken, readJsonOr, writeFileAtomic } from './atomic.js'
import { isHeld } from './lock.js'
import { teamPath } from './paths.js'
// `duty.js` 不 import 本模块，所以这里的依赖是单向的，不成环。
import { normalizeDuty } from '../duty.js'

/**
 * 当前名册格式的版本号（规格 §3.2 `schemaVersion`）。
 *
 * 只在**结构**变化时 +1，而不是在加字段时：{@link migrateTeam} 的迁移链按它挑选要跑的
 * 步骤，认不出来的值必须报错而不是猜。
 */
export const SCHEMA_VERSION = 1

/**
 * 读到 `broken-json` 之后的重读次数（不含第一次读）。
 *
 * 3 × 20ms ≈ 60ms：够覆盖一次降级覆写撕开的窗口（覆写是毫秒级），又短到不会让一次
 * 面板轮询（规格 §10.4 是 1s / 5s）看起来卡住。
 */
export const BROKEN_JSON_RETRIES = 3

/**
 * 两次重读之间的退避。见 {@link BROKEN_JSON_RETRIES}。
 */
export const BROKEN_JSON_RETRY_DELAY_MS = 20

/** 群聊模式（规格 §3.2 `mode`）。MVP 只有这一种。 */
export const TEAM_MODES = Object.freeze(['admin'])

/** 团队所处的阶段（规格 §3.2 `phase`）。 */
export const TEAM_PHASES = Object.freeze(['staged', 'running', 'halted'])

/** 计划审阅状态（规格 §3.2 `planReview`）。 */
export const PLAN_REVIEW_STATES = Object.freeze(['awaiting_review', 'awaiting_feedback'])

/**
 * 这个模块产出/转发的错误码。
 *
 * 调用方靠 `code` 分支（不存在 → 提示刷新；坏 JSON / 只读 → 转只读；读不懂的文件 →
 * 告诉用户），所以它们和 `atomic.js` 的 `broken-json`、`lock.js` 的只有 `ESRCH` 一样，
 * 是**契约**而不是调试信息。`schema-too-new` 与 `invalid-team` 由 `migrateTeam` 抛，
 * 这里列出来是为了让「在哪些文件之间流转」只有一处可查。
 */
export const TEAM_NOT_FOUND = 'team-not-found'
export const READ_ONLY = 'read-only'
export const UNSAFE_ID = 'unsafe-id'
export const SCHEMA_TOO_NEW = 'schema-too-new'
export const INVALID_TEAM = 'invalid-team'
export const ID_MISMATCH = 'id-mismatch'

/**
 * `listTeams` 的 `skipped[*].reason`：每个值都对应一句能告诉用户的话。
 */
export const SKIP_REASONS = Object.freeze(['bad-filename', 'broken-json', SCHEMA_TOO_NEW, INVALID_TEAM])

/**
 * 把错误码写进错误对象。
 *
 * @param {Error} error - 要装饰的错误。
 * @param {string} code - 错误码。
 * @param {Record<string, unknown>} [extra] - 附加字段（`path`、`reason` 等）。
 * @returns {Error} 同一个错误对象。
 */
function withCode(error, code, extra) {
  return Object.assign(error, { code }, extra)
}

/** 等 `ms`。独立出来，重读的退避才能在测试里被接缝替换掉。 */
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms) })

/**
 * 进程内按团队串行的队列，整个插件共用一条。
 *
 * 与调度器的「单成员串行」（规格 §7.2 的 `serializeMember`）是**同一套实现**
 * （`lib/keyed-queue.js`），只是 key 不同：那里是「团队 + 成员」，这里是「团队」。
 * 两条队列各自串行、互不阻塞，因为粒度不同 —— 派单事务按成员串行，名册读-改-写按
 * 团队串行。
 */
const teamQueue = createKeyedQueue()

/**
 * {@link withTeamLock} 的 key：团队文件在哪个目录下 + 团队 id。
 *
 * `\0` 分隔是必要的：`root` 以 `/` 或 `\` 结尾时，`root + teamId` 会和另一个目录下的
 * 同名团队拼出同一个字符串（`a/` + `t_1` 与 `a` + `/t_1`），两个无关团队就被错误地
 * 串行在一起（或更糟：以为串行却没有）。`\0` 不可能出现在路径或 id 里。
 *
 * @param {string} root - 数据根目录。
 * @param {string} teamId - 团队 id。
 * @returns {string} 队列 key。
 */
export function teamLockKey(root, teamId) {
  return `${root}\0${teamId}`
}

/**
 * 在本进程内按团队串行地执行 `fn`。
 *
 * 这是**进程内**的串行队列，不是跨进程锁 —— 另一个 DSH 窗口不在这个队列里，它由
 * `lock.js` 的单写者锁 + {@link writeTeam} 的 `isHeld` 门禁负责。两者一起才构成
 * 「同一份名册不被并发覆盖」。
 *
 * `fn` 抛错只影响它自己那次调用；后面的任务照常执行（队列的 promise 通道用的是 gate，
 * 见 `lib/keyed-queue.js`）。
 *
 * ⚠️ **同 key 重入会死锁，因此被显式拒绝**：在 `fn` 内部（同步或异步）再对同一个 key
 * 调用 `withTeamLock`，`fn` 永远等不到前一个结算，整个团队静默挂住。规格 §7.3 的回滚
 * 步骤正是「失败后重新加锁」—— 把它内联进锁内就会踩到这里。现在它会立刻抛
 * `code: 'lock-reentered'`（`lib/keyed-queue.js`）。并行（不嵌套）地调用同一个 key 是
 * 正常用法，不受影响。已经持有锁时要做第二次读-改-写，就在同一次回调里做完。
 *
 * **不要在 `fn` 里 `await` 投递/物化这类几百毫秒的活**（规格 §7.3）：锁住整个团队会
 * 阻塞该团队所有 status 边。锁内只读、判、落盘。
 *
 * @template T
 * @param {string} key - {@link teamLockKey} 的返回值。
 * @param {() => Promise<T> | T} fn - 要串行执行的操作。
 * @returns {Promise<T>} `fn` 的返回值（或它抛出的错误）。
 */
export function withTeamLock(key, fn) {
  return teamQueue.run(key, fn)
}

/**
 * 迁移链：把旧版的原始对象升到 {@link SCHEMA_VERSION}。
 *
 * 每一步接收前一版的对象、返回后一版的对象。**目前只有一步 identity**（版本 0 → 1 的
 * 结构没有变化，只是补上 `schemaVersion` 字段），保留这个数组是因为下一版要加迁移时
 * 应该往里**追加**一步，而不是在 `migrateTeam` 里加 if。
 *
 * @type {ReadonlyArray<(raw: Record<string, unknown>) => Record<string, unknown>>}
 */
const MIGRATIONS = Object.freeze([
  // 0 → 1：identity。v0 的文件没有 schemaVersion，字段形状与 v1 相同。
  (raw) => ({ ...raw }),
])

/**
 * 补字段迁移的执行者：给缺 `dispatchedBy` 的任务补 `null`，**返回一份新的任务表**。
 *
 * ## 为什么不升 `schemaVersion`（理由曾经写错过，这里写对的那个）
 *
 * 升版唯一会伤到的是**降级**，不是升级。`migrateTeam` 只在
 * `rawVersion > SCHEMA_VERSION` 时抛 `schema-too-new`，方向是**新版拒读旧文件**；升到 2
 * 时已落盘的 v1 文件（1 > 2 为假）照常读、照常迁移，不会被拒。
 * 真正的风险在另一边：一旦把 `SCHEMA_VERSION` 改成 2，**旧插件**读到这些文件就会以
 * `schema-too-new` 拒读并转只读 —— 用户的团队列表变成一片「请升级插件」。
 * 不升版则旧插件完全照常读写：它的 `TASK_KEYS` 不含 `dispatchedBy`，`missingKeys` 只看
 * 「缺」不看「多」，形状校验也允许未知字段（见 {@link assertTeamShape}），所以它能读、
 * 能写回，`dispatchedBy` 写回后还在。
 *
 * 所以这里选**幂等补齐**：对任何版本的文件都跑一次，只碰真的缺字段的记录。
 *
 * ## 它为什么不能省
 *
 * `assertTeamShape` 要求每个任务都有 `dispatchedBy`，而没有这一步，所有 v1 之前的任务
 * 都会在下一次回写时被拒（`test/team.test.mjs` 里有反证用例）。
 *
 * 补 `null` 而不是从别的字段推：v1 的任务**没有记录过**派出人，推不出来 —— 猜一个
 * 或拿 `assignee` 凑一个，会让 `wouldCycle` 沿一条不存在的边判环。
 *
 * ## 它不碰入参
 *
 * 返回**新表**，被补的那条是新记录、没被碰的那些是原记录（迁移只增字段，不必深拷贝
 * 整棵树）。这一点是硬要求，不是风格：`migrateTeam` 只做一层 `{ ...raw }`，`tasks` 表
 * 与入参共享引用，所以在这里就地写 `tasks[key] = …` 会**改写调用方的对象** —— 与
 * {@link migrateTeam} 和 {@link writeTeam} 两处「不改入参」的承诺直接矛盾（审查 I-2 就是
 * 这么发现的）。
 *
 * `tasks` 不是对象时原样放过，让 {@link assertTeamShape} 去报它该报的错。
 *
 * @param {Record<string, unknown>} team - 迁移路径上的团队对象（`migrateTeam` 的浅拷贝）。
 * @returns {Record<string, unknown>} 如果补过东西，是一个新团队对象；否则原样返回。
 */
function fillMissingTaskFields(team) {
  const tasks = team.tasks
  if (tasks === null || typeof tasks !== 'object' || Array.isArray(tasks)) return team
  let patched
  for (const [key, task] of Object.entries(tasks)) {
    if (task === null || typeof task !== 'object' || Array.isArray(task)) continue
    // 每一项是「字段名 → 缺了补什么」。补的值都是**空值**（`null` / `[]`），从不从别的
    // 字段推断 —— 见上面那一节为什么"猜一个"比"留空"更糟。
    const patch = {}
    if (!Object.hasOwn(task, 'dispatchedBy')) patch.dispatchedBy = null
    // fix round 8 / I-2：`evidence` 与 `dispatchedBy` 同一种"纯追加的可空字段"。
    if (!Object.hasOwn(task, 'evidence')) patch.evidence = []
    if (Object.keys(patch).length === 0) continue
    patched ??= { ...tasks }
    patched[key] = { ...task, ...patch }
  }
  // 一条都不用补时连表都不复制：常规路径（新文件）保持零分配。
  return patched === undefined ? team : { ...team, tasks: patched }
}

/**
 * 把磁盘上的原始对象迁移到当前版本，**不丢字段**。
 *
 * 原则：
 * - 未知字段原样保留。用户可能手工补过字段，或者这是更新的插件写下的文件被更旧的
 *   插件读到 —— 丢掉它们意味着下一次写盘就把它们永久抹掉。
 * - `schemaVersion` 缺失按 0 处理（这是 `SCHEMA_VERSION` 引入前的文件）。
 * - **版本高于本插件认识的，报错**。那时的字段语义我们不知道，猜一个结构比拒绝更危险。
 * - **不碰入参**：整个过程只写新对象 —— 顶层是新对象，`tasks` 表在需要补字段时也是新
 *   对象，被补的记录同样是新记录。共享引用的只有「不会去写」的那些（`agents`、
 *   未补的任务记录），因此入参逐字段保持原样（`test/team.test.mjs` 用 JSON 快照钉住）。
 * - 迁移链之外还有一步**补字段**（{@link fillMissingTaskFields}），它跑在任何版本
 *   的文件上：`dispatchedBy` 这类纯追加的可空字段靠它补齐，而不是靠升
 *   `schemaVersion`（为什么不能升版、升版伤的是降级，见那一节的长注释）。
 *
 * @param {unknown} raw - `JSON.parse` 的结果。
 * @returns {Record<string, unknown>} 迁移后的对象（新对象；`raw` 及其成员不被修改）。
 * @throws `raw` 不是普通对象、`schemaVersion` 不合法（{@link INVALID_TEAM}），
 *   或版本高于 {@link SCHEMA_VERSION}（{@link SCHEMA_TOO_NEW}）时。
 */
export function migrateTeam(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw withCode(new Error(`团队数据必须是 JSON 对象，收到 ${Array.isArray(raw) ? 'array' : typeof raw}`), INVALID_TEAM)
  }
  const rawVersion = raw.schemaVersion ?? 0
  if (typeof rawVersion !== 'number' || !Number.isInteger(rawVersion) || rawVersion < 0) {
    throw withCode(new Error(`团队的 schemaVersion 不合法：${JSON.stringify(raw.schemaVersion)}`), INVALID_TEAM)
  }
  if (rawVersion > SCHEMA_VERSION) {
    throw withCode(
      new Error(`团队数据的 schemaVersion 是 ${rawVersion}，高于本插件认识的 ${SCHEMA_VERSION}；请升级插件`),
      SCHEMA_TOO_NEW,
      { schemaVersion: rawVersion },
    )
  }
  let migrated = { ...raw }
  // 缺失的 0 也要跑 0 → 1，否则 v0 文件不会得到任何补充；先把它显式补成 0。
  let version = rawVersion
  while (version < SCHEMA_VERSION) {
    migrated = MIGRATIONS[version](migrated)
    version += 1
  }
  migrated.schemaVersion = version
  return fillMissingTaskFields(fillMissingAgentFields(migrated))
}

/**
 * 给老名册里的每个成员补上 `duty: null`（2026-12-11）。
 *
 * ## 为什么必须有这一步
 *
 * `duty` 进了 `AGENT_KEYS` 之后，`assertTeamShape` 会要求每个成员都有这个键。
 * 而 0.3.0 之前落盘的名册**没有**它 —— 不补的话，老团队一写盘就撞
 * `团队数据形状不合法：agents[xxx]: 缺 duty`，用户看到的是"我的团队打不开了"。
 *
 * 取值是 `null`（被动待命），语义上就是"这个成员本来就没有岗位"，不改任何行为。
 *
 * @param {object} team
 * @returns {object} 同一个对象（就地补键，与 `fillMissingTaskFields` 一致）。
 */
function fillMissingAgentFields(team) {
  const agents = isRecord(team?.agents) ? team.agents : null
  if (agents === null) return team
  for (const record of Object.values(agents)) {
    if (!isRecord(record)) continue
    // 老名册缺哪些"Bot → 名册"字段就补哪些 —— 判据同样来自 `AGENT_FIELDS`，
    // 所以下一次加字段不必再记得改这里（`duty` 当初就是漏在这一步）。
    for (const field of AGENT_FIELDS) {
      if (field.from !== 'bot') continue
      if (record[field.key] === undefined) record[field.key] = field.def()
    }
  }
  return team
}

/** 规格 §3.2 的 Team 顶层字段。缺任何一个，落盘的名册就不再是这份格式。 */
const TEAM_KEYS = Object.freeze([
  'schemaVersion',
  'id',
  'name',
  'createdAt',
  'workspaceId',
  'leadId',
  'mode',
  'phase',
  'planReview',
  'agents',
  'tasks',
  'halted',
  'haltReason',
])

/** 规格 §3.2 的 `agents[*]` 字段。 */
const AGENT_KEYS = Object.freeze([
  'id',
  'name',
  'role',
  'isLead',
  'persona',
  'model',
  'reasoningEffort',
  'capabilities',
  'denyTools',
  'skills',
  /**
   * ⚠️ `duty` **故意不在这里**（2026-12-11）。
   *
   * `AGENT_KEYS` 是 `assertTeamShape` 的**必需**清单：在里面的键"缺了就报非法"。
   * 而 `duty` 是**可选**能力 —— 老名册没有它、测试里手工拼的名册也没有它，
   * 把它们全判成非法，等于"加一个可选功能把人家的团队锁死"。
   *
   * 真机踩过：`duty` 加进这份清单后有 6 条用例报
   * `团队数据形状不合法：agents[x]: 缺 duty`。
   *
   * 所以职责这样分：
   *   - `migrateTeam` → `fillMissingAgentFields` 负责**补齐** `duty: null`（旧数据变新形状）
   *   - `newAgent` 负责**构造**时带上它（新成员天生就有）
   *   - `assertTeamShape` **不**要求它存在（可选字段不该成为硬约束）
   */
  'status',
  'stopping',
  'spawnError',
  'sessionId',
  'segments',
  'runtimeSetup',
  'createdAt',
])

/** 规格 §3.2 的 `tasks[*]` 字段。 */
const TASK_KEYS = Object.freeze([
  'id',
  'parentTaskId',
  'dispatchedBy',
  'subject',
  'description',
  'status',
  'assignee',
  'dependencies',
  'attempt',
  'attemptId',
  'handoffId',
  'reassigning',
  'result',
  'failure',
  'evidence',
  'createdAt',
  'updatedAt',
])

/** `typeof` 能分辨的标量类型检查；`null` 单独处理（`typeof null === 'object'`）。 */
const isScalar = (value, type) => typeof value === type
const isStringOrNull = (value) => value === null || typeof value === 'string'
const isArrayOfStrings = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string')

/**
 * 收集一个对象缺失的 key。
 * @param {Record<string, unknown>} value - 待检查的对象。
 * @param {ReadonlyArray<string>} keys - 必需字段。
 * @returns {string[]} 缺的字段名。
 */
const missingKeys = (value, keys) => keys.filter((key) => !Object.hasOwn(value, key))

/**
 * 校验一份团队数据的形状，不合格抛 {@link INVALID_TEAM}。
 *
 * **为什么必须有**：`writeTeam` 是唯一写点，而 `JSON.stringify` 会把缺的字段直接省略。
 * 一次 `writeTeam(root, id, {})` 原本会「成功」写出一份只剩几个字段的文件，下一次
 * `readTeam` 拿到的 Team 里 `halted` 从 `false` 变成 `undefined` —— 之后所有
 * `if (team.halted)` 都判错，而错误会一路沉默到调度器。文件格式是插件自己的契约，
 * 在这里挡住比在二十个下游里追查便宜得多。
 *
 * 校验的是**规格 §3.2 的必需字段与类型**，不做额外语义检查（例如状态机、leadId 是否
 * 在名册里）—— 那些属于各自模块。未知的额外字段允许存在：更旧的插件读到更新的文件时
 * 不该因为多一个字段就写不回去。
 *
 * 导出的原因是它是 `writeTeam` 的守卫，而测试要能直接断言它拦住了什么。
 *
 * @param {unknown} team - 待校验的团队。
 * @returns {Record<string, unknown>} 同一个对象（链式用）。
 * @throws `code: 'invalid-team'`，`reason` 形如 `agents[a_1]: 缺 status`。
 */
export function assertTeamShape(team) {
  const fail = (reason) => {
    throw withCode(new Error(`团队数据形状不合法：${reason}`), INVALID_TEAM, { reason })
  }
  if (team === null || typeof team !== 'object' || Array.isArray(team)) fail('不是对象')
  const missing = missingKeys(team, TEAM_KEYS)
  if (missing.length > 0) fail(`缺字段 ${missing.join(', ')}`)

  if (!isStringOrNull(team.id) || team.id === null) fail('id 必须是字符串')
  if (!isScalar(team.name, 'string')) fail('name 必须是字符串')
  if (!isScalar(team.createdAt, 'number')) fail('createdAt 必须是数字')
  if (!isScalar(team.leadId, 'string')) fail('leadId 必须是字符串')
  if (!isScalar(team.workspaceId, 'string')) fail('workspaceId 必须是字符串')
  if (!TEAM_MODES.includes(team.mode)) fail(`mode 必须是 ${TEAM_MODES.join('/')}`)
  if (!TEAM_PHASES.includes(team.phase)) fail(`phase 必须是 ${TEAM_PHASES.join('/')}`)
  if (team.planReview !== null && !PLAN_REVIEW_STATES.includes(team.planReview)) fail('planReview 取值不合法')
  if (!isScalar(team.halted, 'boolean')) fail('halted 必须是布尔')
  if (!isStringOrNull(team.haltReason)) fail('haltReason 必须是字符串或 null')

  for (const [table, keys] of [['agents', AGENT_KEYS], ['tasks', TASK_KEYS]]) {
    const entries = team[table]
    if (entries === null || typeof entries !== 'object' || Array.isArray(entries)) fail(`${table} 必须是对象`)
    for (const [key, record] of Object.entries(entries)) {
      if (record === null || typeof record !== 'object' || Array.isArray(record)) fail(`${table}[${key}] 不是对象`)
      const absent = missingKeys(record, keys)
      if (absent.length > 0) fail(`${table}[${key}]: 缺 ${absent.join(', ')}`)
      if (record.id !== key) fail(`${table}[${key}].id 是 ${JSON.stringify(record.id)}，与键名不一致`)
    }
  }
  for (const [key, record] of Object.entries(team.agents)) {
    if (!isScalar(record.name, 'string')) fail(`agents[${key}].name 必须是字符串`)
    if (!AGENT_STATUS.includes(record.status)) fail(`agents[${key}].status 取值不合法`)
    if (!isScalar(record.stopping, 'boolean')) fail(`agents[${key}].stopping 必须是布尔`)
    if (!isStringOrNull(record.sessionId)) fail(`agents[${key}].sessionId 必须是字符串或 null`)
    if (!isArrayOfStrings(record.capabilities)) fail(`agents[${key}].capabilities 必须是字符串数组`)
  }
  for (const [key, record] of Object.entries(team.tasks)) {
    if (!TASK_STATUS.includes(record.status)) fail(`tasks[${key}].status 取值不合法`)
    if (!isScalar(record.attempt, 'number')) fail(`tasks[${key}].attempt 必须是数字`)
    if (!isStringOrNull(record.attemptId)) fail(`tasks[${key}].attemptId 必须是字符串或 null`)
    if (!isScalar(record.reassigning, 'boolean')) fail(`tasks[${key}].reassigning 必须是布尔`)
    if (!isArrayOfStrings(record.dependencies)) fail(`tasks[${key}].dependencies 必须是字符串数组`)
    // `evidence` 的**元素**形状宽松（成员上报时写入，字段随版本演进）；这里只钉"是数组"，
    // 因为 `member.js` 的判据正是 `Array.isArray(task.evidence)`。
    if (!Array.isArray(record.evidence)) fail(`tasks[${key}].evidence 必须是数组`)
    // **只查类型，不查指向**：`dispatchedBy` 指向名册里不存在的 agent 是合法数据。
    // 删成员（`status: 'removed'` 之后可能被清出名册）、任务先于派出人入册、用户手工
    // 改文件，都会留下悬空 id；若在这里拒绝，一次删人就能让整个团队再也写不回去。
    // 悬空引用不会造成「看不见的坏」：`wouldCycle` 遇到它只是少了一跳（链断在派出人
    // 那一层，与悬空 `parentTaskId` 同一个方向），与 `dependencies` 的悬空不同 ——
    // 那个会让任务永远 `blocked`，所以它才在 `__addTask` 里被拒。
    if (!isStringOrNull(record.dispatchedBy)) fail(`tasks[${key}].dispatchedBy 必须是字符串或 null`)
  }
  return team
}

/**
 * 一个新的空团队（规格 §3.2 的全部字段，缺一不可）。
 *
 * 名册与任务表都是**空对象**，lead 由调用方随后用 {@link __addAgent} 加入 —— 这样
 * 「leadId 指向一个不存在的 Agent」不可能从构造函数里产生。
 *
 * @param {object} init - 团队的身份。
 * @param {string} init.id - 团队 id（`t_<8hex>`）。
 * @param {string} init.name - 团队名（展示用，可重名）。
 * @param {string} init.leadId - lead 的 Agent id。
 * @param {string} init.workspaceId - 团队工作区 id。
 * @param {number} [init.createdAt] - 创建时间戳（毫秒），默认现在。
 * @returns {Record<string, unknown>} 空团队。
 */
export function emptyTeam({ id, name, leadId, workspaceId, createdAt = Date.now() }) {
  return {
    schemaVersion: SCHEMA_VERSION,
    id,
    name,
    createdAt,
    workspaceId,
    leadId,
    mode: 'admin',
    phase: 'staged',
    planReview: null,
    agents: {},
    tasks: {},
    halted: false,
    haltReason: null,
  }
}

/**
 * **成员的唯一字段表**（2026-12-11 重构）。
 *
 * ## 为什么要有它
 *
 * 加 `duty` 这一个字段，我踩了四处坑，返工三个 commit：
 *
 * | 表 | 漏的症状 |
 * |---|---|
 * | `newAgent` 的硬编码字段 | 名册里恒为 `duty: null`，心跳永远扫不到 |
 * | `agentFieldsOf` 的桥接 | Bot 上配了岗位，名册里没有 |
 * | `opCreateBot` 的字段分支 | 建 Bot 时带的 duty 静默丢失 |
 * | `opSaveBot` 的字段分支 | 改 Bot 时设的 duty 存不进 |
 *
 * 四次都是**同一类错误**：新增一个"从 Bot 流进名册"的字段，要记得改四个地方。
 * 这张表把"改四个地方"变成"加一行"。
 *
 * ## 三种字段，三个含义
 *
 * - `copy`：从 Bot 直接抄进名册，`null` 也照抄（`duty` 撤岗位必须能覆盖旧值）
 * - `array`：抄成新数组（成员不该共享 Bot 的数组引用）
 * - `def`：名册侧的默认值（`status` / `sessionId` 这些只属于名册，Bot 上没有）
 *
 * @type {ReadonlyArray<{ key: string, from: 'bot' | 'local', shape?: 'copy' | 'array', def: () => unknown }>}
 */
const AGENT_FIELDS = Object.freeze([
  { key: 'id', from: 'local' },
  { key: 'name', from: 'local' },
  { key: 'role', from: 'bot', shape: 'copy', def: () => '' },
  { key: 'isLead', from: 'local' },
  { key: 'persona', from: 'bot', shape: 'copy', def: () => '' },
  { key: 'model', from: 'bot', shape: 'copy', def: () => null },
  { key: 'reasoningEffort', from: 'bot', shape: 'copy', def: () => null },
  { key: 'capabilities', from: 'bot', shape: 'array', def: () => [] },
  { key: 'denyTools', from: 'bot', shape: 'array', def: () => [] },
  { key: 'skills', from: 'bot', shape: 'array', def: () => [] },
  // 常驻岗位：`null` 也是有效值，撤销岗位靠它覆盖旧值。存进名册前必须归一
  // （`"检查闲鱼"` 这种字符串形态也要成立），否则心跳那边读不出 `everyMs`。
  { key: 'duty', from: 'bot', shape: 'copy', def: () => null, normalize: (value) => normalizeDuty(value) },
  { key: 'status', from: 'local' },
  { key: 'stopping', from: 'local' },
  { key: 'spawnError', from: 'local' },
  { key: 'sessionId', from: 'local' },
  { key: 'segments', from: 'local' },
  { key: 'runtimeSetup', from: 'local' },
  { key: 'createdAt', from: 'local' },
])

/** 从 Bot 抄进名册的那些字段名（`bridgeBotToTeam` 用）。 */
const AGENT_KEYS_FROM_BOT = Object.freeze(
  AGENT_FIELDS.filter((field) => field.from === 'bot').map((field) => field.key),
)

/**
 * 把 Bot 记录里的字段抄成名册字段。
 *
 * 只抄 `AGENT_FIELDS` 里 `from: 'bot'` 的那些 —— **这是唯一的事实来源**。
 * 新增一个"Bot → 名册"的字段只需在上面加一行，这里自动跟进。
 *
 * `null` 也照抄（`duty` 撤销岗位必须能覆盖旧值）；`undefined` 用默认值。
 *
 * @param {object} bot
 * @returns {Record<string, unknown>}
 */
export function agentFieldsFromBot(bot) {
  const out = {}
  for (const field of AGENT_FIELDS) {
    if (field.from !== 'bot') continue
    const raw = bot?.[field.key]
    if (field.shape === 'array') {
      out[field.key] = Array.isArray(raw) ? [...raw] : []
      continue
    }
    const picked = raw === undefined ? field.def() : raw
    out[field.key] = typeof field.normalize === 'function' ? field.normalize(picked) : picked
  }
  return out
}

export { AGENT_KEYS_FROM_BOT }

/**
 * 一条新的 Agent 记录（规格 §3.2 的 `agents[*]`）。
 *
 * 默认值是「刚加进名册、还没物化」：`status: 'idle'`、`sessionId: null`、
 * `runtimeSetup: null`。这与规格 §6.1 的「`live === undefined` 也算可用」一致 —— 没有
 * 会话的成员仍然可以被派单，派单本身就是冷恢复。
 *
 * @param {object} init - 成员定义。
 * @param {string} init.id - Agent id（`a_<8hex>`）。
 * @param {string} init.name - 展示名（团队内大小写不敏感唯一）。
 * @param {string} [init.role] - 角色。
 * @param {boolean} [init.isLead] - 是否队长。
 * @param {string} [init.persona] - 人格。
 * @param {{ provider?: string, model?: string } | null} [init.model] - 模型。
 * @param {string | null} [init.reasoningEffort] - 推理强度。
 * @param {string[]} [init.capabilities] - 能力 id 列表。
 * @param {string[]} [init.denyTools] - 明确屏蔽的全局工具名。
 * @param {string[]} [init.skills] - 挂载的技能。
 * @param {number} [init.createdAt] - 加入时间，默认现在。
 * @returns {Record<string, unknown>} Agent 记录。
 */
export function newAgent(init) {
  // 名册侧字段（`from: 'bot'` 的由 `agentFieldsFromBot` 统一抄，见这张表的注释）
  return {
    id: init.id,
    name: init.name,
    isLead: init.isLead === true,
    ...agentFieldsFromBot(init),
    status: 'idle',
    stopping: false,
    spawnError: null,
    sessionId: null,
    segments: [],
    runtimeSetup: null,
    createdAt: init.createdAt ?? Date.now(),
  }
}

/**
 * 一条新的任务记录（规格 §3.2 的 `tasks[*]`）。
 *
 * 新任务一定是 `pending`、`attempt: 0`、`attemptId: null`：代数从 0 起，第一次派单由
 * 调度器把它推到 1 并写入令牌（规格 §7.3）。
 *
 * `dispatchedBy` 与 `parentTaskId` 是同一个位置上的**两条边**（规格 §6.3）：前者是
 * 「谁派的这条活」，后者是「它挂在哪个父任务下」。P0 的 `parentTaskId` 恒为 `null`，
 * 所以派活链实际只由 `dispatchedBy` 撑着 —— 它默认 `null`（人建的任务没有派出人），
 * 由派单方显式传入（Task 14 的派单事务）。与 `assignee` 一样，**不校验它是否在名册里**。
 *
 * @param {object} init - 任务定义。
 * @param {string} init.id - 任务 id（`k_<8hex>`）。
 * @param {string} [init.subject] - 标题。
 * @param {string} [init.description] - 描述。
 * @param {string | null} [init.assignee] - 指定执行者；`null` = 谁有空谁领。
 * @param {string[]} [init.dependencies] - 前置任务 id。
 * @param {string | null} [init.parentTaskId] - 父任务（P0 恒为 `null`）。
 * @param {string | null} [init.dispatchedBy] - 派活人的 agent id；`null` = 不是 agent 派的。
 * @param {number} [init.createdAt] - 创建时间，默认现在。
 * @returns {Record<string, unknown>} 任务记录。
 */
export function newTask(init) {
  const now = init.createdAt ?? Date.now()
  return {
    id: init.id,
    parentTaskId: init.parentTaskId ?? null,
    dispatchedBy: init.dispatchedBy ?? null,
    subject: init.subject ?? '',
    description: init.description ?? '',
    status: 'pending',
    assignee: init.assignee ?? null,
    dependencies: [...(init.dependencies ?? [])],
    attempt: 0,
    attemptId: null,
    handoffId: null,
    reassigning: false,
    result: null,
    failure: null,
    // ★ `evidence` 必须**从出生就存在**（fix round 8 / I-2）。
    //
    //   `tools/member.js` 的 `team_update` 有一条承诺："纯追加证据（只传 `note`）不要求
    //   当前令牌 —— 这一代已经结算过也允许补一句话"，判据是
    //   `Array.isArray(task.evidence) && task.evidence.some(…)`。而 `newTask` 从来不写这个
    //   字段，`assertTeamShape` 也不要求它，于是那个析取项在**任何**真实任务上都为假：
    //   承诺写在注释里、永远走不到。审查者用真 `team_delegate` 建出的任务探针确认过
    //   `evidence=ABSENT`。
    //
    //   补 `[]` 而不是从别处推：新任务当然没有证据。老文件由
    //   {@link fillMissingTaskFields} 幂等补齐（不升 `schemaVersion`，理由见那一节）。
    evidence: [],
    createdAt: now,
    updatedAt: now,
  }
}

/**
 * 读一个团队并迁移到当前版本。
 *
 * 几种结局泾渭分明，因为它们对应完全不同的用户可见行为：
 *
 * | 情况 | 结果 |
 * |---|---|
 * | 文件不存在 | 抛 `code: 'team-not-found'`（列表里可能还留着它，说明被手工删了） |
 * | 读得到、能解析 | 返回迁移后的团队 |
 * | 一直读到坏 JSON | 备份成 `.broken-<ts>`，抛 `code: 'broken-json'`（上层转只读） |
 * | 版本高于本插件 | 抛 `code: 'schema-too-new'`（上层提示升级插件） |
 *
 * 坏 JSON 先**重读**：见模块注释纪律 2。重读之间退避
 * {@link BROKEN_JSON_RETRY_DELAY_MS}；只有全部重读都失败才备份与抛错。备份走
 * `atomic.js` 的 {@link backupBroken}（复制，原件留着），这样用户还能看到坏文件、修它。
 *
 * @param {string} root - 数据根目录。
 * @param {string} teamId - 团队 id。
 * @param {object} [options] - 测试接缝。
 * @param {(ms: number) => Promise<unknown>} [options.delay] - 重读之间的等待，默认真定时器。
 * @param {number} [options.retries] - 重读次数，默认 {@link BROKEN_JSON_RETRIES}。
 * @returns {Promise<Record<string, unknown>>} 迁移后的团队。
 */
export async function readTeam(root, teamId, options = {}) {
  const path = teamPath(root, teamId)
  const delay = options.delay ?? sleep
  const retries = options.retries ?? BROKEN_JSON_RETRIES
  const missing = new Error(`团队不存在：${JSON.stringify(teamId)}`)
  withCode(missing, TEAM_NOT_FOUND, { path })

  for (let attempt = 0; ; attempt += 1) {
    let raw
    try {
      raw = await readJsonOr(path, missing)
    } catch (error) {
      if (error?.code !== 'broken-json') throw error
      if (attempt < retries) {
        await delay(BROKEN_JSON_RETRY_DELAY_MS)
        continue
      }
      // 备份失败不掩盖真正的错误：坏 JSON 本身才是用户要处理的东西。
      const backup = await backupBroken(path).catch(() => undefined)
      throw withCode(error, 'broken-json', { path, backup, attempts: attempt + 1 })
    }
    // `readJsonOr` 的 fallback 原样返回，所以 `missing` 对象从这条路径出来 —— 用它把
    // 「团队不存在」与「读到了 team-not-found 字样的错误」分开。
    if (raw === missing) throw missing
    return migrateTeam(raw)
  }
}

/**
 * 写一个团队；写之前必须仍然持有写权，且形状必须完整。
 *
 * 唯一的写点，也是唯一的门禁：`isHeld(root)` 为假就抛 `code: 'read-only'`。这道门
 * 是**必须**的 —— `acquire()` 只是一个快照，本次运行开始时抢到过写权，不代表现在还是
 * 写者（另一个窗口可能接管了）。只读窗口若仍落盘，两个窗口就会互相覆盖用户的任务。
 *
 * **"唯一的门禁"指的是名册，不包含事件账本**：账本是纯追加（`O_APPEND`），两个窗口并发
 * 追加语义安全、不会互相覆盖，所以 {@link module:dsh-vyra-agent-team/events} 有意**不**查
 * `isHeld` —— 否则连"只读窗口接管失败""检测到写方崩溃"这类最需要记账的诊断事件都记不进去。
 * 别为了"一致性"给 `appendEvent` 补门禁；账本与名册之间的一致性由调用方保证：
 * **先在 `mutateTeam` 事务里改名册，成功后**再追加对应事件。
 *
 * 落盘前跑 {@link assertTeamShape}：缺字段的对象会抛 `invalid-team`，而不是写出一份
 * 「看起来成功、下一次读到就少了几个字段」的文件。校验看的是**调用方给的这份**，不先
 * 迁移 —— 迁移只补 `dispatchedBy` 这类可空字段，若先迁移再校验，一份只缺这一项的对象
 * 就会被悄悄「修好」后写下，而 `test/team.test.mjs` 的反证用例要的正是「没迁移就写不
 * 进去」这个可见的拒绝。
 *
 * ⚠️ 这条顺序的已知代价：一个**只缺 `schemaVersion`** 的 v0 形状对象会被 `invalid-team`
 * 拒掉，哪怕其余字段齐全（以前 `mutateTeam` 从磁盘读到 v0 文件后也写不回去）。要不要
 * 让它自动迁移是产品决定，不在这里顺手改 —— 现在没有写 v0 文件的代码路径（唯一会写的
 * 是本模块，它总是带 `schemaVersion`），所以这只影响手工造 v0 文件的场景。
 *
 * 传入的 `team` 不会被就地修改：`migrateTeam` 与 `JSON.stringify` 都作用在拷贝上
 * （`migrateTeam` 连它补字段时改的那层任务表都会换成新对象，见那里的注释）。
 * 这句是**契约**，不是描述 —— `test/team.test.mjs` 用 JSON 快照逐字段钉住。
 *
 * 直接调用它是「整份替换」，不会读回来合并。要在现有名册上改东西请用
 * {@link mutateTeam}（它负责加锁与读-改-写）。
 *
 * @param {string} root - 数据根目录。
 * @param {string} teamId - 团队 id（与 `team.id` 不一致时抛错）。
 * @param {Record<string, unknown>} team - 要写的团队。
 * @returns {Promise<void>} 落盘完成。
 */
export async function writeTeam(root, teamId, team) {
  if (team !== null && typeof team === 'object' && team.id !== undefined && team.id !== teamId) {
    throw withCode(new Error(`团队 id 不一致：参数是 ${JSON.stringify(teamId)}，数据里是 ${JSON.stringify(team.id)}`), ID_MISMATCH)
  }
  if (!isValidId(teamId, TEAM_ID_PREFIX)) {
    throw withCode(new TypeError(`团队 id 形状不合法：${JSON.stringify(teamId)}`), UNSAFE_ID)
  }
  assertTeamShape(team)
  const path = teamPath(root, teamId)

  const held = await isHeld(root)
  if (!held) {
    throw withCode(
      new Error(`本窗口没有写权，拒绝写团队 ${JSON.stringify(teamId)}（另一个 DSH 窗口持有写权）`),
      READ_ONLY,
      { path },
    )
  }

  // 迁移只作用于拷贝（`migrateTeam` 不碰入参，见那里的注释），落盘的是这份。
  const payload = { ...migrateTeam(team), id: teamId }
  // 父目录只在真的要写的时候建：`teams/` 不存在时上面的 `isHeld` 已经决定了结果，
  // 不该由一次失败的写留下一串空目录。
  await mkdir(join(path, '..'), { recursive: true })
  await writeFileAtomic(path, `${JSON.stringify(payload, null, 2)}\n`)
}

/**
 * 在一个团队上执行一次**完整**的读-改-写事务。
 *
 * 这是修改团队的唯一入口（`addAgent` / `addTask` 这类半套 API 只作为 `__` 内部接缝
 * 存在）。它替调用方做三件容易忘的事：
 *
 * 1. `withTeamLock(teamLockKey(root, teamId))` —— 进程内同一团队的修改不并发；
 * 2. `readTeam` —— 每次都从磁盘读最新的名册，不信任任何手上缓存的那份；
 * 3. `writeTeam` —— 落盘，写权门禁与形状校验都在里面。
 *
 * `fn(team)` 就地修改传入的团队对象；它的返回值原样作为 `mutateTeam` 的返回值。任何
 * 一步抛错都原样上抛，且**不会落盘**（文件保持调用前的样子）。
 *
 * ⚠️ `fn` 里不要 `await` 投递/物化（规格 §7.3），也不要再对同一个 key 调
 * {@link withTeamLock}（会抛 `lock-reentered`）。要读第二个团队，就在 `fn` 之外用
 * `readTeam` 读出来再传进去。
 *
 * @template T
 * @param {string} root - 数据根目录。
 * @param {string} teamId - 团队 id。
 * @param {(team: Record<string, unknown>) => T | Promise<T>} fn - 修改逻辑。
 * @returns {Promise<T>} `fn` 的返回值。
 */
export async function mutateTeam(root, teamId, fn) {
  return withTeamLock(teamLockKey(root, teamId), async () => {
    const team = await readTeam(root, teamId)
    const result = await fn(team)
    await writeTeam(root, teamId, team)
    return result
  })
}

/**
 * 列出数据目录下的全部团队摘要，按创建时间升序。
 *
 * 摘要只够画一个团队列表；要名册/任务就 {@link readTeam}。
 *
 * **读不懂的文件不会让团队凭空消失**（评审 Critical）：每个读不出来的文件都进
 * `skipped`，并带上 `reason`；其中 `schema-too-new`（插件被降级后读到更高版本写的
 * 文件）的团队**仍然出现在 `teams` 里**，标 `readOnly: true`、`reason: 'schema-too-new'`
 * —— 用户看得见「这里有 N 个团队，但要用新版本插件」而不是一面空白面板。
 *
 * `teams` 里每条的 `readOnly` / `reason`：能正常读的是 `false` / `null`。`name` 与
 * `createdAt` 直接取自原始 JSON，任何版本的团队文件都读得出来。
 *
 * 解析失败**不**在这里备份或抛错（只读浏览不该有副作用），也不做重读退避：列表是
 * 背景操作，用户随时可以再刷一次 —— 但**每一次失败都在 `skipped` 里可见**。
 *
 * @param {string} root - 数据根目录。
 * @returns {Promise<{
 *   teams: Array<{ id: string, name: string, createdAt: number | null, phase: string | null, readOnly: boolean, reason: string | null }>,
 *   skipped: Array<{ id: string, reason: string }>
 * }>}
 *   目录不存在时 `{ teams: [], skipped: [] }`。
 */
/** 一个"普通的对象"（不是数组、不是 null）。本文件里判 JSON 记录只用它一处。 */
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * 这支团队还有几条**真任务**没完成（主对话不算活）。
 *
 * 归档看的是“还有没有人要干的活”。把 `chat` 算进来会让每个聊过天的团队都归不了档。
 *
 * @param {object} team
 * @returns {number}
 */
function openTaskCountOf(team) {
  const tasks = isRecord(team?.tasks) ? team.tasks : {}
  let count = 0
  for (const task of Object.values(tasks)) {
    if (!isRecord(task)) continue
    if (task.kind === 'chat') continue
    if (task.status === 'pending' || task.status === 'claimed' || task.status === 'in_progress') count += 1
  }
  return count
}

export async function listTeams(root) {
  const dir = join(root, 'teams')
  let names
  try {
    names = await readdir(dir)
  } catch (error) {
    if (error?.code === 'ENOENT') return { teams: [], skipped: [] }
    throw error
  }
  const teams = []
  const skipped = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const teamId = name.slice(0, -'.json'.length)
    // 只认能作为团队 id 的文件名：`teams/` 里可能有人手工放了别的东西。
    if (!isValidId(teamId, TEAM_ID_PREFIX)) {
      skipped.push({ id: teamId, reason: 'bad-filename' })
      continue
    }
    let raw
    try {
      raw = await readJsonOr(teamPath(root, teamId), undefined)
    } catch {
      // `readJsonOr` 只有「存在但解析不了」会抛；其它 I/O 错误（权限、编码）同样让
      // 这个团队此刻不可读，一并记成 broken-json 而不是吞掉。
      skipped.push({ id: teamId, reason: 'broken-json' })
      continue
    }
    if (raw === undefined) continue
    const summary = {
      id: teamId,
      name: typeof raw?.name === 'string' ? raw.name : '',
      createdAt: typeof raw?.createdAt === 'number' ? raw.createdAt : null,
      phase: typeof raw?.phase === 'string' ? raw.phase : null,
    }
    try {
      const team = migrateTeam(raw)
      teams.push({
        ...summary,
        phase: typeof team.phase === 'string' ? team.phase : null,
        // P1：已归档的团队仍在列表里（面板要能把它拉回来），但带上时间戳。
        archivedAt: Number.isFinite(team.archivedAt) ? team.archivedAt : null,
        // P1：归档判据要用它。只数**真任务**（主对话不算活）。
        openTaskCount: openTaskCountOf(team),
        readOnly: false,
        reason: null,
      })
    } catch (error) {
      const reason = error?.code === SCHEMA_TOO_NEW ? SCHEMA_TOO_NEW : INVALID_TEAM
      // 更高版本写的团队是一个**可识别的**团队：留在列表里，标只读。
      if (reason === SCHEMA_TOO_NEW) teams.push({ ...summary, readOnly: true, reason })
      skipped.push({ id: teamId, reason })
    }
  }
  teams.sort((left, right) => (left.createdAt ?? 0) - (right.createdAt ?? 0) || left.id.localeCompare(right.id))
  skipped.sort((left, right) => left.id.localeCompare(right.id))
  return { teams, skipped }
}

/**
 * 名字是否已经被名册里某个**活着的** Agent 占用。
 *
 * 比较方式是 `toLowerCase()` 之后全等 —— 即**大小写不敏感**，这是产品要求：群里
 * `@alice` 和 `@Alice` 若指向两个不同的人，用户永远分不清；`@` 解析（规格 §8.3）也
 * 需要名字能当唯一标识。
 *
 * 已离队（`status === 'removed'`）的 Agent 不占名字：它不再出现在群里，用户加一个
 * 同名的新人是合理操作。
 *
 * 导出成 `__` 前缀的接缝：它是 {@link __addAgent} 的判据，测试断言的是**它的返回值**，
 * 不在测试里重抄一遍比较逻辑。要改团队请走 {@link mutateTeam}。
 *
 * @param {Record<string, unknown>} team - 团队。
 * @param {string} name - 待检查的名字。
 * @param {string} [exceptId] - 排除的 Agent id（改名时把自己排除掉）。
 * @returns {boolean} 已被占用时 true。
 */
export function __isNameTaken(team, name, exceptId) {
  if (typeof name !== 'string' || name.trim() === '') return false
  const wanted = name.toLowerCase()
  for (const agent of Object.values(team.agents ?? {})) {
    if (agent === null || typeof agent !== 'object') continue
    if (agent.id === exceptId) continue
    if (agent.status === 'removed') continue
    if (typeof agent.name === 'string' && agent.name.toLowerCase() === wanted) return true
  }
  return false
}

/**
 * 往名册里加一个 Agent；重名等业务拒绝返回**结果对象**而不是抛错。
 *
 * 返回 `{ ok: false, reason }` 而不是抛异常，是因为调用方是需要把结果告诉模型的工具
 * （「这个名字已经有人用了，换一个」），那是一次正常的业务拒绝，不是一个故障。
 *
 * | reason | 含义 |
 * |---|---|
 * | `name-taken` | 名字已被占用（**大小写不敏感**） |
 * | `invalid-name` | 名字为空或不是字符串 |
 * | `invalid-id` | 给的 id 形状不对，或该 id 已在名册里 |
 *
 * **不检查人数上限**：规格 §17 Q7 未裁定团队规模，`constants.js` 的
 * `MAX_AGENTS_PER_TEAM` 只是一个预留值（P0 不强制）。在没有依据时拒绝第 13 个人，用户
 * 看到的是插件的 bug 而不是一条规则。
 *
 * 只改内存里的 `team` —— 调用方必须用 {@link mutateTeam} 把它圈进事务里。
 * 导出成 `__` 前缀是为了表达这一点：它不是「加一个人」这个业务动作，而是事务内部的
 * 一步。
 *
 * @param {Record<string, unknown>} team - 团队（会被就地修改）。
 * @param {object} spec - 成员定义，见 {@link newAgent}；`id` 省略时自动生成。
 * @returns {{ ok: true, agent: Record<string, unknown> } | { ok: false, reason: string }}
 */
export function __addAgent(team, spec) {
  const name = spec?.name
  if (typeof name !== 'string' || name.trim() === '') return { ok: false, reason: 'invalid-name' }
  const id = spec.id ?? newAgentId()
  if (!isValidId(id, AGENT_ID_PREFIX)) return { ok: false, reason: 'invalid-id' }
  team.agents ??= {}
  if (team.agents[id] !== undefined) return { ok: false, reason: 'invalid-id' }
  if (__isNameTaken(team, name)) return { ok: false, reason: 'name-taken' }
  const agent = newAgent({ ...spec, id, name })
  team.agents[id] = agent
  return { ok: true, agent }
}

/**
 * 往任务表里加一个任务；与 {@link __addAgent} 同一套「结果对象」约定。
 *
 * 依赖必须指向**已存在**的任务：一个指向未知 id 的依赖永远不是 `completed`，该任务
 * 就永远 `blocked`（规格 §6.2 的视觉派生），而且用户看不出为什么。
 *
 * | reason | 含义 |
 * |---|---|
 * | `invalid-id` | 给的 id 形状不对，或已在任务表里 |
 * | `unknown-dependency` | `dependencies` 里有任务表里没有的 id |
 *
 * 只改内存里的 `team` —— 调用方必须用 {@link mutateTeam} 把它圈进事务里。
 *
 * @param {Record<string, unknown>} team - 团队（会被就地修改）。
 * @param {object} spec - 任务定义，见 {@link newTask}；`id` 省略时自动生成。
 * @returns {{ ok: true, task: Record<string, unknown> } | { ok: false, reason: string }}
 */
export function __addTask(team, spec) {
  const id = spec?.id ?? newTaskId()
  if (!isValidId(id, TASK_ID_PREFIX)) return { ok: false, reason: 'invalid-id' }
  team.tasks ??= {}
  if (team.tasks[id] !== undefined) return { ok: false, reason: 'invalid-id' }
  const dependencies = spec.dependencies ?? []
  if (dependencies.some((dependency) => team.tasks[dependency] === undefined)) {
    return { ok: false, reason: 'unknown-dependency' }
  }
  team.tasks[id] = newTask({ ...spec, id })
  return { ok: true, task: team.tasks[id] }
}
