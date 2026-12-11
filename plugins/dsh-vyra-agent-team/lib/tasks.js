/**
 * 任务状态机与调度器的判活纯函数（规格 §6.2 / §6.3 / §10.3）。
 *
 * 这个模块回答调度器要问的五个问题，全部是**纯函数、无 IO、不改入参**：
 *
 * | 问题 | 出口 |
 * |---|---|
 * | 这次状态变化合不合法 | {@link transitionError} |
 * | 该给这个人派哪一条任务 | {@link pickTask} |
 * | 这个人手上还有没有没结束的活 | {@link ownedOpenTask} |
 * | 这条任务在面板上该亮什么灯 | {@link visualState} |
 * | 这样派会不会绕成环 | {@link wouldCycle} |
 * | 还差哪些前置任务 | {@link unsatisfiedDependencies} |
 *
 * ## 1. 状态集合只从 `constants.js` 读
 *
 * `TASK_STATUS` / `VISUAL_TASK_STATE` / `TERMINAL_TASK_STATUS` 都是规格的转写，已经在
 * `constants.js` 里（Task 1）。本模块**不重造**它们：{@link TRANSITIONS} 的每一行都以
 * `TASK_STATUS` 里的名字为键，终态判定一律 `TERMINAL_TASK_STATUS.has(...)`。要加一个
 * 状态是规格变更，不是这里的局部决定。
 *
 * ## 2. 迁移表是数据，判定要认得出坏数据
 *
 * 规格 §6.2 的迁移表原文：
 *
 * ```
 * pending     → claimed | cancelled
 * claimed     → in_progress | failed | cancelled
 * in_progress → completed | failed | cancelled
 * completed / failed / cancelled  → []      (终态)
 * ```
 *
 * `[AT]` `state.js:129-136` 的写法是 `TASK_TRANSITIONS[current].includes(next)` ——
 * `current` 不在表里时它直接 `TypeError`。我们**不照抄这个**：调度器手里拿的是磁盘真相，
 * 一个手改坏了的状态值不该让整个泵崩掉，也不该被当成"合法"放行。所以未知状态一律
 * **拒绝**并给出一句能回给模型的人话（fail-closed，与规格 §12.2 同向）。
 *
 * "原地不动"（`pending → pending`）是**允许**的：`team_update` 用同一个状态上报进度是
 * 正常操作，不该报错。终态例外 —— 终态没有任何出边，连原地不动都不放行。
 *
 * 门禁顺序也是有意排的：**先认出"状态串"这种放宽的入参形态**（只用于恰好在表里的
 * 状态），再判未知状态，最后才看当前与目标是否相同。反过来的话，`{ status: 'x' } → 'x'`
 * 会被"原地不动"放过去 —— 那是在给坏数据开后门。
 *
 * ## 3. `pickTask` 的排序是显式决定的：任务 id 升序
 *
 * `[AT]` `scheduler.js:118-124` 的 `nextReadyTask` 用 `tasks.filter(...).find(...)`，
 * 顺序完全取决于 `team.tasks` 在数组里的先后（也就是磁盘 JSON 的键序）。而本插件的
 * 任务表是**以 id 为键的对象**（规格 §3.2），键序只保证"字符串键按插入顺序"，任何一次
 * 读-改-写（删一条再加回来）都可能让它变，于是"谁先被派"会随一次无关的写操作漂移。
 *
 * 所以这里**显式排序：按任务 id 升序**。理由：
 *
 * - `newTaskId()` 是 `k_<8 hex>`，随机 32 位。它不是时间序，但它是**稳定**且**与写入
 *   历史无关**的 —— 同一份任务表，无论键序怎么变，答案都一样。
 * - 不用 `createdAt`：它是毫秒时间戳，同一次事务里创建的多条任务经常撞同一个值，撞了就
 *   要靠 id 兜底，等于还是按 id 排；直接用 id 少一层。
 *
 * 依赖**不**参与排序，只做过滤 —— 这正是"无主 + 依赖未满足 → 跳过，看下一个"的落点。
 *
 * ## 4. `ownedOpenTask` 多选一取"最早的"
 *
 * Review Focus #3 的那条：两个 idle 边同时到达同一个 Agent，只能派一单。第二单能不能被
 * 拦住，全看 {@link ownedOpenTask} 答不答得出"他手上还有 claimed / in_progress 的活"。
 * 一个人可能同时挂着多条（重派、接管留下的历史），此时按 `(createdAt, id)` 升序取
 * **最早**的一条：
 *
 * - `claimed` 是"已派但模型还没回应"（规格 §10.3），它才是"派单卡住"的信号；最新的那条
 *   通常刚刚才动过，不构成看不见的挂起。取最早的那条，盯的正是最可能已经卡死的那一条。
 * - `(createdAt, id)` 是全序：两个字段都是持久字段，答案与磁盘键序无关。
 *
 * ## 5. `wouldCycle` 的链怎么走，以及它**证明不了**什么
 *
 * 规格 §6.3 的原话是"派活前沿 `parent_work_id` 向上走，若目标 agent 已在链上 → 拒绝"，
 * 对应 `[DSB]` `room-message.js:118-139` 的 `detectWaitCycle`（work 级）。本模块是 **task
 * 级**的同一条判据，链有两个来源，都要走：
 *
 * 1. `parentTaskId`：子任务的父任务，沿"父任务 → 它的 assignee"上溯。这就是
 *    `[AT]` `taskDepthsById` 用的那根边（规格 §10.4 的 `depth` 也从它算）。
 * 2. `dispatchedBy`：派这条活的人（规格 §3.2 / §6.3）。P0 的 `parentTaskId` 恒为 `null`
 *    （规格 §11 "P0 明确不做多层级"），只走第 1 条的话每一条链都在第一跳就断了 ——
 *    **P0 的循环检测实际只由这一条边撑着**，由 Task 14 的派单事务写入。
 *
 * 两条边都走完之后还没撞上目标，就答"不成环"。
 *
 * ⚠️ **"不成环"不等于"安全"，它可能只是"没有证据"。** 若团队里所有的 `dispatchedBy` 都是
 * `null`（`newTask` 的默认值就是 `null`，`assertTeamShape` 也只要求 `string | null`，
 * 所以"没写"在数据上完全合法、无法与"人建的任务本来就没有派出人"区分），本函数**恒返回
 * `false`** —— 包括本来一眼可见的 `Lead → Alice → Lead`。这不是一个安全的 `false`，而是
 * 一次静默漏检：P0 唯一的活锁防护会整体失效，且没有任何报错。
 *
 * 本模块是**纯函数**，看不到"谁是调用方、它该不该写这个字段"，所以它**不能**自己把这件事
 * 变成异常（那会让一个本来正确的人建任务也报错）。责任被显式钉在两处：
 *
 * - 写入方：派单事务在把任务从 `pending` 推成 `claimed` 时**必须**同时写下
 *   `task.dispatchedBy = 派活的人`。
 * - 验证方：`test/tasks.test.mjs` 里那条"用真实 `newTask` 造任务、走真实派单语义"的用例 ——
 *   加上 `dispatchedBy` 是环，去掉它就不是环。这条例外地把"没写就漏检"写成断言，
 *   而不是只写在注释里。
 *
 * **不用递归**：`[AT]` 的 `taskDepthsById` 是递归 + `visiting` 集合的写法，深链会逐层吃
 * 栈。这里用显式栈 + `seen` 集合，1000 层也只占内存不占栈（测试里有 1000 层的用例）。
 *
 * **被取消的任务不参与成环判定**：它已经结束了，不会再把任何人"挂住"。但**终态里只有
 * `cancelled` 这样豁免** —— 一条 `completed` 的父任务仍然是"Alice 曾经从 Lead 那里接过
 * 活"的事实，把它从链上抹掉会让重复派活变得看不见。
 *
 * **悬空引用 = 链断了**：`parentTaskId` 指向一个不存在的任务时，没有更上游可走，按
 * "到此为止"处理并返回 `false`（没有环可围）。这**不**意味着这种情况是健康的 ——
 * `__addTask` 本来就拒绝未知依赖，悬空父任务只可能来自手改文件。
 *
 * ## 6. 畸形输入一律"不派活"，绝不抛错
 *
 * 七个导出的函数，`team` 缺失、`tasks` 不是数组/对象、任务没有 `status`、id 不是字符串
 * 时都**不抛错**，各自退化成一个安全的答案：
 *
 * | 函数 | 畸形输入下的答案 |
 * |---|---|
 * | `transitionError` | 一句中文拒绝（不放行） |
 * | `pickTask` | `null` |
 * | `ownedOpenTask` | `undefined` |
 * | `visualState` | `null`（`pending` 且带依赖 → `blocked`） |
 * | `unsatisfiedDependencies` | 带依赖时原样全部报出来（任务表读不出来 = 一条都确认不了） |
 * | `wouldCycle` | `false`（见第 5 节：这个 `false` 不构成"安全"的证据） |
 *
 * 为什么是"退化"而不是"抛错"：这些都跑在派单事务与快照组装里，一次抛错会让整个调度泵
 * 或整个面板停摆；而"派不出去"最多是一次待办不推进，用户看得见、能修数据。
 *
 * @module dsh-vyra-agent-team/tasks
 */
import { TERMINAL_TASK_STATUS, VISUAL_TASK_STATE } from './constants.js'

/**
 * 任务状态的合法迁移表（规格 §6.2 原文），键 = 当前状态，值 = 允许的下一跳。
 *
 * 终态的三个值是**空数组**，不是 `undefined`：`TRANSITIONS[current]` 永远是一个数组，
 * 调用方不需要先判空。
 *
 * 这是**数据**：行为由 {@link transitionError} 决定，改这里等于改协议。
 *
 * @type {Readonly<Record<string, ReadonlyArray<string>>>}
 */
export const TRANSITIONS = Object.freeze({
  pending: Object.freeze(['claimed', 'cancelled']),
  claimed: Object.freeze(['in_progress', 'failed', 'cancelled']),
  in_progress: Object.freeze(['completed', 'failed', 'cancelled']),
  completed: Object.freeze([]),
  failed: Object.freeze([]),
  cancelled: Object.freeze([]),
})

/** `pending` 的唯一正路：经 `claimed`、`in_progress`，不能跳到 `completed`。 */
const CLAIMED_CANNOT_REACH = 'completed'
/** 这条错因要单独点名，因为它是最常被模型搞错的一条（规格 §6.2 明文）。 */
const VIA = 'in_progress'

/** 视觉状态集合的只读副本，`visualState` 用它当 chokepoint 断言。 */
const VISUAL = new Set(VISUAL_TASK_STATE)

/** 开放（未结束、还没到终态）的任务状态：`claimed` 与 `in_progress`。 */
const OPEN_TASK_STATUS = Object.freeze(['claimed', 'in_progress'])

/**
 * 读出任务的当前状态。
 *
 * 允许调用方直接传一个**裸状态串**（`transitionError('pending', 'claimed')`），但那只是
 * 给"恰好在表里"的状态留的便道：字符串仍要过下面那道"未知状态"的闸，所以
 * `transitionError('pausing', 'claimed')` 照样被拒。
 *
 * @param {unknown} task - 任务对象，或一个裸状态串。
 * @returns {string | undefined} 状态串；读不出来时 `undefined`。
 */
function statusOf(task) {
  if (task === null || typeof task !== 'object' || Array.isArray(task)) return undefined
  const status = task.status
  return typeof status === 'string' ? status : undefined
}

/**
 * 校验一次任务状态迁移，返回**人话原因**（`null` = 允许）。
 *
 * 返回字符串而不是抛异常，是因为它的调用方是要把结果回给模型的工具（`team_update`）：
 * 「不能这样改，因为……」是一次正常的业务拒绝，不是故障。
 *
 * | 情况 | 结果 |
 * |---|---|
 * | 当前状态未知（坏数据 / 拼错） | 拒绝，点名那个值 |
 * | 目标状态未知 | 拒绝，点名那个值 |
 * | 终态 | 一律拒绝（终态没有出边，含原地不动） |
 * | 同一状态（非终态） | 允许 |
 * | 规格 §6.2 表里有的 | 允许 |
 * | `claimed → completed` | 拒绝，并指明要先 `in_progress` |
 * | 其余 | 拒绝 |
 *
 * @param {unknown} task - 当前任务（读 `task.status`）；也接受一个恰好在表里的裸状态串。
 * @param {unknown} next - 目标状态。
 * @returns {string | null} 拒绝原因（中文），允许时 `null`。
 */
export function transitionError(task, next) {
  // 裸状态串只是放宽的入参形态：它必须先是表里的状态，否则落到下面那道"未知状态"的闸。
  const current =
    typeof task === 'string' && Object.hasOwn(TRANSITIONS, task) ? task : statusOf(task)
  if (current === undefined) {
    // 裸状态串读不出来时，把那个值本身点到名上 —— 否则调用方只看到"缺 status"，
    // 而它给的是一个拼错的状态名。
    const hint = typeof task === 'string' ? `（收到的是状态串 ${JSON.stringify(task)}）` : ''
    return `任务数据没有合法的 status 字段${hint}，拒绝任何状态变更（请检查名册文件是否被手工改坏）`
  }
  const target = typeof next === 'string' ? next : undefined
  if (target === undefined) {
    return `目标状态必须是字符串，收到 ${describe(next)}`
  }
  if (!Object.hasOwn(TRANSITIONS, current)) {
    return `未知的任务状态 ${JSON.stringify(current)}，拒绝任何状态变更（请检查名册文件是否被手工改坏）`
  }
  if (!Object.hasOwn(TRANSITIONS, target)) {
    return `未知的目标状态 ${JSON.stringify(target)}，只接受 ${Object.keys(TRANSITIONS).join(' / ')}`
  }
  if (TERMINAL_TASK_STATUS.has(current)) {
    return `「${current}」是终态，不能改成「${target}」（终态没有出边）`
  }
  // 原地不动：非终态允许（幂等上报）。
  if (current === target) return null
  const allowed = TRANSITIONS[current]
  if (allowed.includes(target)) return null
  if (current === 'claimed' && target === CLAIMED_CANNOT_REACH) {
    return `「claimed」不能直接改成「completed」，必须经「${VIA}」（先报 in_progress 再报 completed）`
  }
  if (allowed.length === 0) {
    return `「${current}」不能改成「${target}」`
  }
  return `「${current}」不能改成「${target}」，只允许 ${allowed.map((value) => `「${value}」`).join(' 或 ')}`
}

/**
 * 把一个团队的任务表摊平成数组，跳过任何不是对象的条目。
 *
 * 兼容两种形状：规格 §3.2 的**对象**（`{ [id]: Task }`，磁盘真相）与数组（`[AT]` 的
 * 内部形状，也用来让调用方在内存里临时拼一份）。对象形状下**不**按键序做任何事 ——
 * 需要顺序的调用方自己排序。
 *
 * @param {unknown} team - 团队，或直接一个任务表 / 任务数组。
 * @returns {Array<Record<string, unknown>>} 任务对象数组（可能为空）。
 */
function taskList(team) {
  const table = isRecord(team) && isRecord(team.tasks) ? team.tasks : isRecord(team) ? team : undefined
  if (table === undefined) {
    return Array.isArray(team) ? team.filter(isTaskLike) : []
  }
  if (Array.isArray(table)) return table.filter(isTaskLike)
  return Object.values(table).filter(isTaskLike)
}

/**
 * 从任务表里读一个任务的状态（兼容以 id 为键的对象与数组两种形状）。
 * 读不出来（没有这个任务、记录不是对象）→ `undefined`，于是"未满足"。
 *
 * @param {Record<string, unknown> | ReadonlyArray<unknown>} table - 任务表。
 * @param {string} id - 任务 id。
 * @returns {string | undefined} 状态。
 */
function taskStatusOf(table, id) {
  const record = Array.isArray(table) ? table.find((item) => isTaskLike(item) && item.id === id) : table[id]
  return isRecord(record) ? record.status : undefined
}

/** 普通对象（不是数组、不是 `null`）。 */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** 形如任务的记录：是普通对象且带一个字符串 id。 */
function isTaskLike(value) {
  return isRecord(value) && typeof value.id === 'string'
}

/**
 * 一个"指向某个 Agent 的 id"：非空字符串。
 *
 * `pickTask`（谁是接活人）与 `wouldCycle`（谁在链上）必须用**同一套**判据，否则
 * `assignee: ''` 这类坏数据会在一个函数里是"无主"、在另一个函数里是"链断了"，两处各自
 * 沉默。这里统一成"非空字符串才算指到人"，空串既不是"我"也不是"无主"，也不是链上的
 * 任何一跳 —— 它只能在生产数据被手工改坏时出现（`newTask` 用 `?? null` 归一）。
 *
 * @param {unknown} value - 候选 id。
 * @returns {boolean} 是否是有效的 agent id 形状。
 */
function isAgentId(value) {
  return typeof value === 'string' && value !== ''
}

/** 把任意值渲染成一句能在错误信息里看的东西。 */
function describe(value) {
  if (typeof value === 'string') return JSON.stringify(value)
  if (value === undefined) return 'undefined'
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

/**
 * 比较两个任务 id 的次序（`pickTask` 的公平性判据）。
 *
 * 用 `<` / `>` 而不是 `localeCompare`：后者受 locale 影响（某些 locale 下数字与大小写的
 * 相对次序不同），而 id 是 ASCII 的 `k_<8 hex>`，只要一个确定的次序就够了。平局按码元
 * 比较是**确定**的，这就够。
 *
 * @param {string} left - 任务 id。
 * @param {string} right - 任务 id。
 * @returns {number} 负数表示 `left` 在前。
 */
function compareTaskIds(left, right) {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

/**
 * 比较两个任务"谁更早"：先 `createdAt`，再 id（全序，与键序无关）。
 * @param {Record<string, unknown>} left - 任务。
 * @param {Record<string, unknown>} right - 任务。
 * @returns {number} 负数表示 `left` 更早。
 */
function compareTaskAge(left, right) {
  const leftAt = typeof left.createdAt === 'number' && Number.isFinite(left.createdAt) ? left.createdAt : Infinity
  const rightAt = typeof right.createdAt === 'number' && Number.isFinite(right.createdAt) ? right.createdAt : Infinity
  if (leftAt !== rightAt) return leftAt < rightAt ? -1 : 1
  return compareTaskIds(left.id, right.id)
}

/**
 * 列出这条任务**没满足**的依赖 id。
 *
 * 判据只有一条：依赖任务必须存在**且** `status === 'completed'`。于是
 * `in_progress` / `claimed` / `pending` / `failed` / `cancelled` / **不存在** 全都算没满足。
 * 「不存在也算没满足」是显式的：一个指向未知 id 的依赖永远不会有 `completed` 的那一天，
 * 把它当满足就等于凭空放行。
 *
 * 保留**声明顺序**，并且**重复一次报一次**：这个返回值最终会贴回给模型（"你还有 k_xxx、
 * k_yyy 没完成"），原样回给它能让人一眼对上自己写的依赖列表。
 *
 * **团队读不出来时（`team` 缺失 / `tasks` 不是对象）全部依赖都算没满足**：一条都确认
 * 不了，就不能说"可以派了"。这与 `[AT]` 的 `unsatisfiedDependencies` 不同 —— 它收的是
 * 一个已经摊平好的数组，没有"团队坏了"这一态。
 *
 * "带依赖但读不出任务表 → 全部算没满足"这一条让 {@link visualState} 里那条 `pending`
 * 也自然落到 `blocked`：面板不会对一个团队读不出来的任务说"可以派"。
 *
 * **零依赖是例外，而且是有意的**：依赖列表为空时这里直接返回 `[]`（在查团队之前），
 * 所以团队读不出来也不会把一条"没有前置"的 `pending` 刷成 `blocked`。理由见
 * {@link visualState} 的 JSDoc。
 *
 * @param {unknown} team - 团队（读 `team.tasks`）。
 * @param {unknown} task - 待检查的任务（读 `task.dependencies`）。
 * @returns {string[]} 未满足的依赖 id；任务畸形或没有依赖时 `[]`。
 */
export function unsatisfiedDependencies(team, task) {
  if (!isRecord(task) || !Array.isArray(task.dependencies)) return []
  const ids = task.dependencies.filter((id) => typeof id === 'string')
  if (ids.length === 0) return []
  const table = isRecord(team) && isRecord(team.tasks) ? team.tasks : team
  // 任务表读不出来 → 全部算没满足（fail-closed）：一条都确认不了，就不能说"可以派了"。
  if (!isRecord(table)) return ids
  return ids.filter((id) => taskStatusOf(table, id) !== 'completed')
}

/**
 * 挑一条现在可以派给 `agentId` 的任务（规格 §7.3 派单事务的第 ② 步）。
 *
 * 规则，按顺序：
 *
 * 1. 候选只取 `pending` 的（`claimed` / `in_progress` / 终态一概不看）。
 * 2. 候选必须依赖已满足（{@link unsatisfiedDependencies} 为空）；不满足的**跳过并继续
 *    往下看**，不是直接放弃。
 * 3. **指名优先**：`assignee === agentId` 的候选里取 id 最小的（{@link compareTaskIds}）。
 * 4. 否则在**无主**（`assignee === null`）候选里取 id 最小的。
 * 5. 指给我的那条依赖未满足时**不退回给无主的**：被指名的人此刻被前置任务挡住，
 *    把别人的无主活塞给他，等于调度器替他改主意。这时返回 `null`，等下一次 status 边。
 * 6. 一个候选都没有 → `null`（不是 `undefined`：契约是 `Task | null`）。
 *
 * 顺序显式按任务 id 升序，不按磁盘键序（理由见模块注释第 3 节）。
 *
 * ⚠️ **本函数不保证"只派一单"，它只是个选择器。** 它对入参是只读的，不看
 * `ownedOpenTask`，也不写任何东西。所以对**同一份** team 连调两次、中间不加任何落盘，会拿到
 * **两条不同的任务**（第一次那条在内存里被标成 `claimed` 之后才算数，见
 * `test/tasks.test.mjs` 里"连调两次会双派"那条）。真正保证"两个 idle 边只派一单"的是
 * {@link ownedOpenTask}：派单事务必须**在锁内**先问它、有值就直接返回。
 *
 * 对 `assignee: ''` 这类坏数据：它不是"指派给某人"（`isAgentId` 判否），因此会被当成
 * **无主**候选 —— 与 `wouldCycle` 用同一个判据（坏数据不该让一条任务凭空消失）。
 *
 * @param {unknown} team - 团队（读 `team.tasks`）。
 * @param {string} agentId - 谁在问。
 * @returns {Record<string, unknown> | null} 可派的任务（表里那个对象本身，不是拷贝），
 *   或 `null`。
 */
export function pickTask(team, agentId, options = {}) {
  if (!isAgentId(agentId)) return null
  /**
   * ★ 跳过"账上没有 work"的任务（2026-12-07 真机：一条死卡把整个成员堵死）。
   *
   * ## 现场
   *
   * 团队里同时有一条**修复前建的**任务（`k_000eccc1`，没有 `outgoing.workId`）和一条
   * 新任务（`k_fda069e7`，有 work）。两条都派给同一个成员。调度器每轮都 `pickTask` 挑中
   * id 更小的那条死卡 → 第 ⑤ 道闸 `taskHasWork` 判 `no-work` → **整个 claim 退出**
   * （不是"跳过它看下一条"）→ 有 work 的那条永远排不上去。
   *
   * 日志现场：同一个成员反复 `{"ev":"dispatch.no-work","task":"k_000eccc1"}`，
   * 而 `k_fda069e7` 一次都没被领过。用户看到的是"任务永远 pending"。
   *
   * ## 判据只能在这里
   *
   * `taskHasWork` 的检查在 `scheduler.claimTicket` 里（落盘前），那里退出是**对的**
   *（派一条没有信的空任务会让它被误标 `in_progress`）。所以"跳过它、继续找下一条"
   * 只能在**选择阶段**做 —— 也就是这里。
   *
   * ## 可选性
   *
   * `options.skipWithoutWork` 由调用方给（调度器给 `true`）。默认 `false` 保持
   * 既有语义不变：`pickTask` 的历史契约是"挑一条能派的任务"，而"有没有 work"
   * 是调度器的知识，不该由这个纯函数自己猜。
   *
   * @param {object} team
   * @param {string} agentId
   * @param {{ skipWithoutWork?: boolean }} [options]
   * @returns {object | null}
   */
  const skipWithoutWork = options?.skipWithoutWork === true
  const hasWork = (item) => {
    if (skipWithoutWork !== true) return true
    return typeof item?.outgoing?.workId === 'string' && item.outgoing.workId !== ''
  }
  const candidates = taskList(team)
    .filter((item) => item.status === 'pending')
    .filter((item) => unsatisfiedDependencies(team, item).length === 0)
    // 过滤在**选择之前**：跳过死卡，让后面的活卡有机会被挑中。
    .filter(hasWork)

  const mine = candidates.filter((item) => item.assignee === agentId).sort(byId)
  if (mine.length > 0) return mine[0]
  // 指名给我、但被依赖挡住时不再往无主的池子里找（规则 5）。
  //
  // ⚠️ 这里的判据要跟着 `skipWithoutWork` 一起走：否则"我名下有一条没 work 的死卡"
  // 会命中 `blockedForMe`，把整个选择也堵死（那就等于没修）。
  const blockedForMe = taskList(team).some(
    (item) => item.status === 'pending' && item.assignee === agentId && hasWork(item),
  )
  if (blockedForMe) return null

  const unowned = candidates
    .filter((item) => !isAgentId(item.assignee))
    .sort(byId)
  return unowned[0] ?? null
}

/** `Array#sort` 的比较器：按任务 id 升序。 */
function byId(left, right) {
  return compareTaskIds(left.id, right.id)
}

/**
 * 这个人手上还没结束的任务（`claimed` 或 `in_progress`）。
 *
 * **这就是 Review Focus #3 的那道闸**：规格 §7.3 的派单事务在锁内先问这一句，
 * 有答案就直接返回、不领新活。两个 idle 边同时到达同一个 Agent 时，第二单会看见第一单
 * 刚写下的 `claimed`，于是派不出去 —— 前提是第一单真的在锁内把它落了盘。
 *
 * 多条同时挂着时按 `(createdAt, id)` 升序取**最早**的一条（理由见模块注释第 4 节）。
 *
 * 注意它**只看 assignee**，不看 `parentTaskId`：一条任务的归属是"谁在干"，不是"谁派的"。
 *
 * @param {unknown} team - 团队（读 `team.tasks`）。
 * @param {string} agentId - 谁在问。
 * @returns {Record<string, unknown> | undefined} 最早的未结束任务；没有则 `undefined`。
 */
export function ownedOpenTask(team, agentId) {
  if (!isAgentId(agentId)) return undefined
  const open = taskList(team)
    .filter((item) => item.assignee === agentId && OPEN_TASK_STATUS.includes(item.status))
    .sort(compareTaskAge)
  return open[0]
}

/**
 * 这个人名下**占名额的**全部任务（`claimed` / `in_progress`），按 `(createdAt, id)` 升序。
 *
 * 与 {@link ownedOpenTask} 的区别只有一处：**返回全部**而不是第一条。
 *
 * ## 为什么两个都留
 *
 * `ownedOpenTask` 回答的是"他手上还有没有活"（Review Focus #3 的单条闸），
 * 本函数回答的是"他手上有几条活"（并发闸门要拿它和 `maxConcurrentTasks` 比）。
 *
 * 并发一期（P2 / M1）把调度器的判据从前者换成后者，但**不删前者**：
 * - `test/tasks.test.mjs` 有 25 处引用它，删掉要动一大批用例；
 * - 它是"单条模式"的语义，老装配（没有 `rt.botOf`）仍然要用。
 *
 * ## 口径
 *
 * 只认 `claimed` / `in_progress`（`OPEN_TASK_STATUS`）—— **`pending` 不算**：
 * 它还没建会话、没占名额，只影响"排队数"。这与 `group.js` 的 `workHolds`（多认 `pending`）
 * 是**两种语义**，不要合并成一个常量（计划 §T1.1 的老坑）。
 *
 * @param {unknown} team - 团队（读 `team.tasks`）。
 * @param {string} agentId - 谁在问。
 * @returns {Array<Record<string, unknown>>} 空数组 = 手上没有占名额的活。
 */
export function openTasksOf(team, agentId) {
  if (!isAgentId(agentId)) return []
  return taskList(team)
    .filter((item) => item.assignee === agentId && OPEN_TASK_STATUS.includes(item.status))
    .sort(compareTaskAge)
}

/**
 * 这条任务在面板上该亮什么灯（规格 §6.2 的派生规则 / §10.3 的任务徽标）。
 *
 * | 持久状态 | 视觉状态 |
 * |---|---|
 * | `completed` | `completed` |
 * | `failed` | `failed` |
 * | `cancelled` | `cancelled` |
 * | `in_progress` | `running` |
 * | `claimed` | `claimed` |
 * | `pending` 且任一依赖未完成 | `blocked` |
 * | `pending` 且依赖全完成 | `open` |
 * | `pending` 且**零依赖** | `open`（**有意的**：它不需要查任务表，团队读不出来也算 `open`） |
 * | 未知状态 / 畸形任务 | `null` |
 *
 * **`claimed` 与 `running` 必须分开**（规格 §10.3 / `[AT]` `release-notes/v0.1.26.md`）：
 * `claimed` = "已派但模型还没回应"，是"派单卡住"的唯一可观测信号。
 *
 * ### 悬空依赖 → `blocked`。**这是对的，不要改回 `open`。**
 *
 * 「依赖指向一个不存在的任务」时返回 `blocked`，而 `[AT]` 的 `taskVisualState`
 * （`state.js:1209-1226`）返回 `open`。**偏离的是 `[AT]`，不是这里**，三条理由：
 *
 * 1. **规格的字面读法就是 `blocked`**：§6.2 写的是"任一依赖未 completed → `blocked`"，
 *    而一个不存在的任务**不是** `completed`。`open` 需要额外一条"不存在的依赖不算数"
 *    的豁免，规格里没有这条。
 * 2. **`open` 是面板对用户撒谎**：这种任务永远派不出去（{@link unsatisfiedDependencies}
 *    判它没满足，{@link pickTask} 因此永远跳过它）。画 `open` 意味着"等一下就好"，
 *    而它其实不会自己好；`blocked` 才看得见"这条卡住了，去修数据"。
 * 3. **两个函数的判据必须同源**：本模块里 `visualState` 的 `blocked`/`open` 与
 *    `pickTask` 的"能不能派"共用同一个 {@link unsatisfiedDependencies}。让它们对同一条
 *    任务给出互相矛盾的答案（面板说能派、调度器永不派），是比"和 `[AT]` 不一致"更糟的错。
 *
 * 后果是 Task 16 在写 `snapshot.js` 对齐 `[AT]` 时**会看到差异**：那是刻意的，不要
 * "修正"回去。若规格 §6.2 尚未写明这一点，应当补写，而不是在代码里回退（见报告 S3）。
 *
 * ### 零依赖的 `pending` 是 `open`，这也是有意的
 *
 * {@link unsatisfiedDependencies} 在"团队读不出来"时把**带依赖**的任务全判未满足
 * （fail-closed），但**零依赖**的任务在那一步之前就返回 `[]` —— 它本来就不需要查任务表，
 * 所以团队坏了也不影响它能不能派。若把零依赖也判成 `blocked`，一个"读任务表失败"的
 * 瞬间就会把整个面板的任务全刷成灰的，而那些任务其实一个前置都没有。
 *
 * 一句话：**"确认不了就不能说可以派"只对需要确认的东西成立**；零依赖不需要确认。
 *
 * 返回值未知时是 `null`，不编一个假徽标：面板据此可以只画持久状态。
 *
 * @param {unknown} team - 团队（读 `team.tasks` 查依赖）。
 * @param {unknown} task - 待派生的任务。
 * @returns {string | null} {@link VISUAL_TASK_STATE} 之一，或 `null`。
 */
export function visualState(team, task) {
  const status = statusOf(task)
  if (status === undefined) return null
  const derived = deriveVisual(team, status, task)
  if (derived === null) return null
  // chokepoint：派生结果必须落在规格 §10.3 的七值里，否则就是本函数自己错了。
  if (!VISUAL.has(derived)) {
    throw new Error(`visualState 派生出了规格外的视觉状态 ${JSON.stringify(derived)}`)
  }
  return derived
}

/**
 * 纯映射部分：持久状态 → 视觉状态，不做任何断言。
 * @param {unknown} team - 团队。
 * @param {string} status - 持久状态。
 * @param {unknown} task - 任务。
 * @returns {string | null} 视觉状态或 `null`。
 */
function deriveVisual(team, status, task) {
  if (status === 'completed') return 'completed'
  if (status === 'failed') return 'failed'
  if (status === 'cancelled') return 'cancelled'
  if (status === 'in_progress') return 'running'
  if (status === 'claimed') return 'claimed'
  if (status !== 'pending') return null
  const unmet = unsatisfiedDependencies(team, task).length > 0
  return unmet ? 'blocked' : 'open'
}

/**
 * 从 `fromAgentId` 派活给 `toAgentId` 会不会成环（规格 §6.3 的循环检测，task 级）。
 *
 * 从 `fromAgentId` 出发，沿两条边向上游走。**起点也是两条边**（这一点最容易写漏）：
 *
 * - 起点：他名下的任务**以及**他派出去的任务（`dispatchedBy === from`）。只取名下任务
 *   会漏掉"Lead 名下没有自己的任务、但已经派过活给 Alice"这种最常见的形状；
 * - 每跨一跳：`dispatchedBy` → 派活的人；`parentTaskId` → 那个父任务 → 它的 `assignee`。
 *
 * 走的路上只要碰到 `toAgentId`（作为 `assignee` 或 `dispatchedBy`），就说明"目标已经在
 * 链上"，派下去会绕成环。
 *
 * | 情况 | 结果 |
 * |---|---|
 * | `fromAgentId === toAgentId` | `true`（自环，不查数据） |
 * | 任一 id 不是非空字符串 | `false` |
 * | **所有 `dispatchedBy` 都是 `null`（派单事务漏写）** | **恒 `false` —— 静默漏检，不是"安全"**（见下） |
 * | 链上有悬空 `parentTaskId` | 那一跳停住（断了的链没有环可围） |
 * | 1000 层深 | 不出栈溢出（显式栈，不递归） |
 * | 数据里有环但目标不在环上 | `false`（`seen` 集合保证能停下来） |
 * | `dispatchedBy` 自指（`k` 的派出人是它自己的 `assignee`） | 该边不推进链（畸形数据，不造成跨人环） |
 *
 * ⚠️ **`false` 有两种含义，调用方必须分清**：
 *
 * - "看过链，目标不在上面" —— 这是安全的那一种；
 * - "**链上一个边都没有**" —— 团队里没有任何一条 `dispatchedBy` 时，本函数看不见任何
 *   派活史，于是对**所有**环都答 `false`。`newTask` 的默认 `dispatchedBy` 就是 `null`，
 *   `assertTeamShape` 只要求 `string | null`，所以"Task 14 忘了写"在数据上**完全合法、
 *   无法与"人建任务本来就没有派出人"区分**。这不是安全，这是**没有证据**。
 *
 * 本模块是纯函数层，无法可靠区分这两种情况（也**不能**靠"链为空就报错"来兜底：人建的
 * 首条任务本来就没有派出人，那会让合法的数据一律报错）。所以这条责任被显式钉在：
 * **派单事务写入 `dispatchedBy`**（Task 14 的硬性验收用例）—— 不是靠注释，也不是靠这里。
 *
 * @param {unknown} team - 团队（读 `team.tasks`）。
 * @param {string} fromAgentId - 派活的人。
 * @param {string} toAgentId - 接活的人。
 * @returns {boolean} 会成环时 `true`；`false` 见上面的两义性。
 */
export function wouldCycle(team, fromAgentId, toAgentId) {
  if (!isAgentId(fromAgentId)) return false
  if (!isAgentId(toAgentId)) return false
  if (fromAgentId === toAgentId) return true

  const tasks = taskList(team).filter((item) => item.status !== 'cancelled')
  const tasksByAssignee = new Map()
  const dispatchedBy = new Map()
  for (const item of tasks) {
    if (isAgentId(item.assignee)) {
      const owned = tasksByAssignee.get(item.assignee) ?? []
      owned.push(item)
      tasksByAssignee.set(item.assignee, owned)
    }
    if (isAgentId(item.dispatchedBy)) {
      const sent = dispatchedBy.get(item.dispatchedBy) ?? []
      sent.push(item)
      dispatchedBy.set(item.dispatchedBy, sent)
    }
  }
  const tasksById = new Map()
  for (const item of tasks) tasksById.set(item.id, item)

  /**
   * 一个 Agent 在链路上出现过的任务：他名下的**和**他派出去的。
   *
   * 两半都必须有：只有"名下"→ 一个从没给自己建过任务的 Lead 永远没有起点（起点半边，
   * 变异 M8b 专门钉这条）；只有"派出"→ 一个被派了活但还没派过活的人走不出第一步。
   */
  const tasksTouching = (agentId) => [
    ...(tasksByAssignee.get(agentId) ?? []),
    ...(dispatchedBy.get(agentId) ?? []),
  ]

  const seenTasks = new Set()
  const stack = tasksTouching(fromAgentId)
  while (stack.length > 0) {
    const current = stack.pop()
    if (seenTasks.has(current.id)) continue
    seenTasks.add(current.id)

    // 每跨一跳先看"这一跳指向谁"：目标出现在链上的任何位置都算成环。
    if (current.assignee === toAgentId) return true
    if (current.dispatchedBy === toAgentId) return true

    const upstream = []
    if (isAgentId(current.parentTaskId)) {
      const parent = tasksById.get(current.parentTaskId)
      // 悬空父任务：链到此为止。自指父任务靠 tasksById 命中自己、靠 seenTasks 停下。
      if (parent !== undefined) upstream.push(parent)
    }
    if (isAgentId(current.dispatchedBy)) {
      upstream.push(...tasksTouching(current.dispatchedBy))
    }
    stack.push(...upstream)
  }

  // 链上一个人都没撞上：不构成环。注意这可能只是"没有派活史"（见 JSDoc 的两义性）。
  return false
}

/**
 * 成员之间最多能往下派几层（2026-12-11 用户裁定：**2 层**）。
 *
 * ## 层数怎么数
 *
 * ```
 * 用户 → 成员 A（第 1 层）→ 成员 B（第 2 层）→ ✗ 不能再派
 * ```
 *
 * 也就是说：A 派给 B 是允许的；B 想再派给 C 就被拒。Lead 不占层（它是用户那一侧）。
 *
 * ## 为什么必须有上限
 *
 * `wouldCycle` 只防**环**（A→B→A），不防**链**（A→B→C→D→…）。放开成员派活之后，
 * 一条"D 觉得还得找人"的活可以一路往下开，每层都是一次真实的 LLM turn。
 * 2 层是用户选的值：够用（一件活最多经手两个人），又不会让成本失控。
 */
export const MAX_DELEGATION_DEPTH = 2

/**
 * 某个成员派活时"已经处在第几层"。
 *
 * 沿 `dispatchedBy` 上溯：他自己被谁派的、那个人又被谁派的……数到顶。
 * **没有派活史 = 第 1 层**（用户或 Lead 直接找他）。
 *
 * 与 {@link wouldCycle} 一样用显式栈（不递归）和 `seen` 集合（数据里有环也能停）。
 *
 * @param {unknown} team
 * @param {string} agentId
 * @returns {number} 1 起算。
 */
export function delegationDepthOf(team, agentId) {
  if (!isAgentId(agentId)) return 1
  const tasks = taskList(team).filter((item) => item.status !== 'cancelled')
  const tasksByAssignee = new Map()
  for (const item of tasks) {
    if (!isAgentId(item.assignee)) continue
    const owned = tasksByAssignee.get(item.assignee) ?? []
    owned.push(item)
    tasksByAssignee.set(item.assignee, owned)
  }
  // ★ Lead **不占层**（用户裁定：`用户 → 成员 A（1 层）→ 成员 B（2 层）`）。
  //   所以上溯到 Lead 就停：A 是被 Lead 派的，A 仍是第 1 层。
  //   漏掉这一条会把 Lead 直属的成员算成第 2 层 —— 他们一个活都派不出去。
  const leadId = isAgentId(team?.leadAgentId) ? team.leadAgentId : null

  let depth = 1
  let cursor = agentId
  const seen = new Set([agentId])
  for (;;) {
    const owned = tasksByAssignee.get(cursor) ?? []
    // 他身上所有任务里"最上游的那个派出人"决定他属于哪一层。
    let upstream = null
    for (const item of owned) {
      if (!isAgentId(item.dispatchedBy)) continue
      if (seen.has(item.dispatchedBy)) continue
      upstream = item.dispatchedBy
      break
    }
    if (upstream === null) return depth
    // 上游是 Lead（或是自认 Lead 的那个人）→ 到此为止，当前层数就是答案。
    if (upstream === leadId || team?.agents?.[upstream]?.isLead === true) return depth
    seen.add(upstream)
    cursor = upstream
    depth += 1
    // 防御：链长超过任务总数就一定有环，停在这里（不该发生，但不能死循环）。
    if (depth > tasks.length + 1) return depth
  }
}

/**
 * 停一个团队 —— **两条入口共用这一份**（fix round 8 / I-3）。
 *
 * ## 为什么必须收敛到一处
 *
 * 同一个动作有两个入口：模型走 `team_halt` 工具，面板走 `POST …/halt` 路由。第一版两边
 * 各写一套：
 *
 * | | 工具（`team_halt`） | 路由（`opHalt`） |
 * |---|---|---|
 * | `halted` / `phase` / `haltReason` | 写 | 写 |
 * | 未完成任务 | 标 `cancelled` + 清令牌 | **不动**（理由是"别让用户丢掉干到哪了"） |
 * | work 收敛 | 收成 `stopped` | **不做** |
 *
 * 于是"同一个按钮，Lead 按和用户按，得到的团队状态不一样"。审查用真名册 + 真账本实测过：
 * 路由侧 halt 之后 `in_progress` 的任务仍是 `in_progress`，`waiting` 的 work 永远停在
 * `waiting` —— 而 halt 之后 `onMemberIdle` 与 `claimTicket` 都在第一行返回，**对账永远不会
 * 再跑**，没人替它们收尾。
 *
 * 现在两边都调这一个函数。语义取**工具那一侧**（更完整的那一套）：halt 之后不能有新的
 * 投递，已被投递的必须能收敛到终态（Review Focus #5）。
 *
 * ## 判据（写死，不盲结算）
 *
 * 1. 任务：只把 `pending` / `claimed` / `in_progress` 标成 `cancelled` 并清 `attemptId`
 *    （之后任何旧令牌的 `team_update` 都以 `stale` 被拒）。**终态原样** —— 把一条
 *    `completed` 的活"取消"掉等于把用户的成果改写成"没做"。
 * 2. work：只收两类 —— (a) 其任务刚被这次 halt 标掉的；(b) 账上还在 `waiting` 的
 *    （`waiting` 不在对账的 open 集合里，永远进不了终态）。还**有人要**的（有未取消的
 *    任务指着它）交给正常路径。
 * 3. 重复 halt 是幂等的：`settleWork` 对终态是 no-op，任务已经是 `cancelled` 的不再计数。
 *
 * ## 它不改名册
 *
 * 名册那一半（`halted` / `phase` / `haltReason` / 任务状态）必须在调用方的
 * `mutateTeam` **事务里**做 —— 本函数只接收一个已经写好的 `mutate` 回调。这样两条入口
 * 各自持锁、各自写名册，但**写的是同一份逻辑**。
 *
 * @param {object} input
 * @param {(team: object) => void} input.mutate 在调用方的团队事务里改名册（见 {@link haltRosterPatch}）
 * @param {object} input.db 账本（`null` 表示没有账本，work 侧跳过）
 * @param {string} input.teamId
 * @param {string} input.reason 停的理由（空字符串 = 没给）
 * @param {(teamId: string) => Promise<object>} input.readTeam 读名册（work 收敛要读 halt 之后的样子）
 * @param {(message: string) => void} [input.warn]
 * @returns {Promise<{ cancelled: number, worksStopped: number, cancelledTaskIds: string[] }>}
 */
export async function haltTeam({ mutate, db, teamId, reason, readTeam, warn }) {
  const cancelledTaskIds = []
  let cancelled = 0
  await mutate((fresh) => {
    const counted = haltRosterPatch(fresh, { reason, now: Date.now() })
    cancelled = counted.cancelled
    cancelledTaskIds.push(...counted.cancelledTaskIds)
  })

  let worksStopped = 0
  if (db !== null && db !== undefined) {
    try {
      const open = typeof db.listOpenWorks === 'function' ? await db.listOpenWorks(teamId) : []
      const after = await readTeam(teamId)
      for (const work of open) {
        if (work === null || typeof work !== 'object' || typeof work.id !== 'string' || work.id === '') continue
        const targeted = cancelledTaskIds.includes(work.id)
        const waiting = work.status === 'waiting'
        if (!targeted && !waiting) continue
        // 还有一条**未取消**的任务指着它 → 那条活还有归属，交给正常路径；只收"没人要的"。
        if (stillWantedByHalt(after, work) && !waiting) continue
        if (typeof db.settleWork === 'function') {
          await db.settleWork(work.id, { status: 'stopped', summary: `团队已停止（${reason === '' ? '未给原因' : reason}）` })
          worksStopped += 1
        }
      }
    } catch (error) {
      // 账本收尾失败不改变 halt 的结果（名册已经是 halted），但要留痕：会有人看见 work 卡着。
      if (typeof warn === 'function') warn(`agent-team: halt 之后收尾 work 失败（会留在账上）：${String(error?.message ?? error)}`)
    }
  }
  return { cancelled, worksStopped, cancelledTaskIds }
}

/**
 * 从名下的任务**回算**一个成员该有的持久 `status`（`idle` / `working`）。
 *
 * ## 为什么需要它（用户 2026-12-04）
 *
 * `agents[x].status` 只在派单事务里写成 `working`，之后**没有任何收尾路径把它写回
 * `idle`**：`team_update` 明确不碰成员状态（那是"迟到错误不许改写任何人"的纪律）、
 * 主对话的自动收尾（`group.js` 的 `settleAnsweredChatTasks`）也只改任务。于是模型只要
 * 有一次没按协议收尾，那个成员的 `status` 就永远是 `working`，Lead 的 `team_list` 据此
 * 回答"架构师正在干活"—— 而它的任务其实早就 `completed` 了（真机上就是这样）。
 *
 * 判据与派单闸门**同源**：一个成员"在干活" ⟺ 名下还有 `claimed` / `in_progress` 的任务
 * （{@link ownedOpenTask} 用的也是这两个状态）。用名下的任务回算，比再维护一个计数器可靠：
 * 任务状态是全仓唯一有收尾路径的那份数据。
 *
 * **只降不升**：已经 `in_progress` 的任务还在、而 `status` 被别处写成 `idle` 时，本函数
 * 会把它改回 `working` —— 这是同一个判据的两端，不是两套规则。
 *
 * 不适用 `removed`：被删的成员不该被"复活"成 `idle`，由调用方跳过。
 *
 * @param {unknown} team - 团队（读 `team.tasks`）。
 * @param {string} agentId - 名册里的成员 id。
 * @returns {'idle' | 'working'} 该有的状态。
 */
export function statusFromTasks(team, agentId) {
  return ownedOpenTask(team, agentId) === undefined ? 'idle' : 'working'
}

/** halt 期间"还算开着"的任务状态（终态一概不动）。 */
const HALT_CANCELLABLE = Object.freeze(['pending', 'claimed', 'in_progress'])

/**
 * halt 对**名册**的那一半：置 `halted` / `phase`，按需写 `haltReason`，取消未完成任务。
 *
 * 提取出来是因为两条入口都要在**自己的** `mutateTeam` 事务里跑它 —— 逻辑一份，锁各自持。
 *
 * @param {object} fresh 名册（就地修改）
 * @param {{ reason: string, now: number }} options
 * @returns {{ cancelled: number, cancelledTaskIds: string[] }}
 */
export function haltRosterPatch(fresh, { reason, now }) {
  fresh.halted = true
  fresh.phase = 'halted'
  // 没给理由的重复调用**不抹掉**第一次的理由。
  if (reason !== '') fresh.haltReason = reason
  else if (typeof fresh.haltReason !== 'string') fresh.haltReason = null

  let cancelled = 0
  const cancelledTaskIds = []
  const tasks = fresh.tasks !== null && typeof fresh.tasks === 'object' && !Array.isArray(fresh.tasks) ? fresh.tasks : {}
  for (const task of Object.values(tasks)) {
    if (task === null || typeof task !== 'object' || Array.isArray(task)) continue
    if (!HALT_CANCELLABLE.includes(task.status)) continue
    task.status = 'cancelled'
    task.attemptId = null
    task.updatedAt = now
    cancelled += 1
    if (task.outgoing !== null && typeof task.outgoing === 'object' && typeof task.outgoing.workId === 'string' && task.outgoing.workId !== '') {
      cancelledTaskIds.push(task.outgoing.workId)
    }
  }
  return { cancelled, cancelledTaskIds }
}

/** `workHolds` 的 halt 版：还有**未取消**的任务指着这条 work 吗（{@link haltRosterPatch} 之后）。 */
function stillWantedByHalt(team, work) {
  const tasks = team?.tasks !== null && typeof team?.tasks === 'object' ? team.tasks : {}
  for (const task of Object.values(tasks)) {
    if (task === null || typeof task !== 'object') continue
    if (!HALT_CANCELLABLE.includes(task.status)) continue
    const outgoing = task.outgoing
    if (outgoing !== null && typeof outgoing === 'object' && outgoing.workId === work.id) return true
  }
  return false
}
