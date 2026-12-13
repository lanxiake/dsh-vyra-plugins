/**
 * 关系图的**视角**（2026-12-08 用户要求："多些视角，比如只展示已经在运行的"）。
 *
 * ## 为什么视角是"过滤 + 分组"，而不是另画几张图
 *
 * 一张大图里元素很多时，用户真正想问的往往只有三个：
 *
 * | 问题 | 视角 |
 * |---|---|
 * | 现在到底谁在干活？ | `running` |
 * | 还有什么没开始？ | `pending` |
 * | 有没有卡住/失败的？ | `attention` |
 *
 * 这三个都能用**同一套节点**回答（过滤出子集即可），不需要三份布局代码。所以视角只是
 * 一个谓词 + 一句说明，布局层不知道视角的存在。
 *
 * ## 一个刻意的取舍：不隐藏"孤立"的成员
 *
 * 只看"在跑"时，一个此刻空闲的成员会被过滤掉。如果他名下还有排队任务，那就会让人以为
 * "这个人不在队里" —— 所以 `running` 视角**保留有排队的成员**，把他画成"待派"。
 * 只有真正什么都没接、也不是 Lead 的空气成员才会消失。
 *
 * @module dsh-vyra-agent-team/client/graph-view-mode
 */

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const filled = (value) => typeof value === 'string' && value.trim() !== ''

/** 任务"在跑"的三个状态（与 `tasks.js` 的 ACTIVE_STATUSES 同口径）。 */
const ACTIVE_STATES = Object.freeze(['claimed', 'running', 'in_progress'])

/** 任务"还没开始"的状态。 */
const PENDING_STATES = Object.freeze(['pending', 'open'])

/** 需要人看一眼的状态。 */
const ATTENTION_STATES = Object.freeze(['blocked', 'failed'])

/**
 * 全部视角。顺序即界面上的顺序 —— 从"最大"到"最聚焦"。
 *
 * `labelKey` / `hintKey` 走 locale 表（写死中文会让英文界面里出现一句中文）。
 *
 * @type {ReadonlyArray<{ id: string, labelKey: string, hintKey: string }>}
 */
export const GRAPH_VIEWS = Object.freeze([
  /**
   * ★ **默认视角**（用户 2026-12-08）。
   *
   * 原话："关系图似乎没什么用。我需要的关系图是**跑起来后可以看到的**"。
   *
   * 旧默认是 `all`：真机上 30 条任务里 26 条已完成、4 条需要处理、0 条在跑 —— 一屏
   * 密密麻麻的已完成节点，把真正在发生的事埋掉了。图的价值是"此刻谁在干什么"，
   * 不是"历史上干过多少"。
   *
   * 所以默认改成 `live`：**只留没结束的**（在跑 / 待办 / 需处理），已完成的收起来。
   * 想看全量点「全部」。
   */
  Object.freeze({ id: 'live', labelKey: 'graph.view.live', hintKey: 'graph.view.liveHint' }),
  Object.freeze({ id: 'running', labelKey: 'graph.view.running', hintKey: 'graph.view.runningHint' }),
  Object.freeze({ id: 'pending', labelKey: 'graph.view.pending', hintKey: 'graph.view.pendingHint' }),
  Object.freeze({ id: 'attention', labelKey: 'graph.view.attention', hintKey: 'graph.view.attentionHint' }),
  Object.freeze({ id: 'all', labelKey: 'graph.view.all', hintKey: 'graph.view.allHint' }),
  Object.freeze({ id: 'members', labelKey: 'graph.view.members', hintKey: 'graph.view.membersHint' }),
])

/** 默认视角（页面打开就是它）。 */
export const DEFAULT_GRAPH_VIEW = 'live'

/** 合法的视角 id（认不出来的回落到默认）。 */
const VIEW_IDS = new Set(GRAPH_VIEWS.map((view) => view.id))

/**
 * 规范化视角 id。
 *
 * @param {unknown} id
 * @returns {string} 一定是 `GRAPH_VIEWS` 里的某一个
 */
export function normalizeGraphView(id) {
  return typeof id === 'string' && VIEW_IDS.has(id) ? id : DEFAULT_GRAPH_VIEW
}

/**
 * 一条任务属于哪个"桶"。
 *
 * @param {object} task
 * @returns {'running' | 'pending' | 'attention' | 'done' | 'other'}
 */
export function taskBucketOf(task) {
  if (!isRecord(task)) return 'other'
  const state = filled(task.state) ? String(task.state) : String(task.status ?? '')
  if (ATTENTION_STATES.includes(state)) return 'attention'
  if (ACTIVE_STATES.includes(state)) return 'running'
  if (PENDING_STATES.includes(state)) return 'pending'
  if (state === 'completed' || state === 'delivered' || state === 'cancelled' || state === 'stopped') return 'done'
  return 'other'
}

/**
 * 一个成员在某个视角下要不要保留。
 *
 * @param {object} agent
 * @param {object[]} tasks - 这个成员名下的任务
 * @param {string} viewId
 * @param {{ leadId?: string | null }} [options]
 * @returns {boolean}
 */
export function keepAgent(agent, tasks, viewId, options = {}) {
  if (!isRecord(agent)) return false
  const buckets = (Array.isArray(tasks) ? tasks : []).map(taskBucketOf)
  const leadId = filled(options.leadId) ? String(options.leadId) : null
  const isLead = leadId !== null && String(agent.id) === leadId
  switch (normalizeGraphView(viewId)) {
    case 'live':
      // ★ 默认视角：只留**没结束**的活。完成的（`done`）不算 —— 那正是"图看着没用"的来源。
      return buckets.includes('running') || buckets.includes('pending') || buckets.includes('attention')
    case 'running':
      // ★ 有在跑的、或者有排队的都留下 —— 后者画成"待派"，隐藏他会让人以为他不在队里。
      return buckets.includes('running') || buckets.includes('pending')
    case 'pending':
      return buckets.includes('pending')
    case 'attention':
      return buckets.includes('attention')
    case 'members':
      // "只看成员"：所有活人，不管有没有活（Lead 总要留下，他是图的锚）。
      return true
    default:
      return true
  }
}

/**
 * 一条任务在某个视角下要不要保留。
 *
 * @param {object} task
 * @param {string} viewId
 * @returns {boolean}
 */
export function keepTask(task, viewId) {
  const bucket = taskBucketOf(task)
  switch (normalizeGraphView(viewId)) {
    case 'live':
      // ★ 只留没结束的：在跑 / 待办 / 需处理。完成的与"其他"都收起。
      return bucket === 'running' || bucket === 'pending' || bucket === 'attention'
    case 'running':
      return bucket === 'running'
    case 'pending':
      return bucket === 'pending'
    case 'attention':
      return bucket === 'attention'
    case 'members':
      // "只看成员"：不画任务节点（成员之间靠派活边相连）。
      return false
    default:
      return true
  }
}

/**
 * 把名册的成员/任务统一成 `id → 记录` 的表。
 *
 * ⚠️ **两种形状都要认**：快照里 `agents` / `tasks` 是**数组**（服务端按 id 排好序），
 * 而名册文件里是**对象**。
 *
 * 这是本轮踩到的真实 bug：`scopeTeam` 第一版只处理对象，而 `graph.js` 的
 * `buildGraph` 两种都认（`agentsTableOf`）。于是数组形状进 `scopeTeam` 时被当成"空表"，
 * 所有节点都被裁掉 —— 图整个空白，而 `buildGraph` 自己的用例还是绿的（它们不经过裁剪）。
 * 这类"只有一条链路错了"的 bug 只能靠端到端用例抓。
 *
 * @param {unknown} value
 * @returns {Record<string, object>}
 */
function tableOf(value) {
  if (Array.isArray(value)) {
    const out = {}
    for (const record of value) {
      if (isRecord(record) && filled(record.id)) out[record.id] = record
    }
    return out
  }
  return isRecord(value) ? value : {}
}

/**
 * 按视角裁剪一份名册，返回**可以直接喂给 `buildGraph`** 的新名册。
 *
 * ## 为什么产出"名册"而不是"节点列表"
 *
 * 布局层（`graph.js`）吃的是名册形状（`agents` / `tasks` / `leadId`）。在**上游**裁剪，
 * 布局、命中、点击都用同一份数据，不需要让每个下游函数都知道"现在是什么视角"。
 *
 * ## 连带清理
 *
 * 被过滤掉的成员，他名下的任务也一并去掉 —— 否则会出现"任务节点连着一个不存在的成员"
 * 的悬空边（`link()` 会在两端都存在时才连，所以不会崩，但图会少一条本该有的线）。
 *
 * @param {object} team
 * @param {string} viewId
 * @returns {{ team: object, kept: { agents: number, tasks: number }, total: { agents: number, tasks: number } }}
 */
export function scopeTeam(team, viewId) {
  const source = isRecord(team) ? team : {}
  const view = normalizeGraphView(viewId)
  // ★ 两种形状都归一（见 `tableOf` 的注释：只认对象会让数组名册整张图变空）。
  const agents = tableOf(source.agents)
  const tasks = tableOf(source.tasks)
  const leadId = filled(source.leadId) ? String(source.leadId) : null

  /** 成员 id → 他名下的任务（建一次，下面按视角判两次都要用）。 */
  const tasksOf = new Map()
  for (const task of Object.values(tasks)) {
    if (!isRecord(task) || !filled(task.assignee)) continue
    const owner = String(task.assignee)
    if (!tasksOf.has(owner)) tasksOf.set(owner, [])
    tasksOf.get(owner).push(task)
  }

  const keptAgents = {}
  for (const [id, agent] of Object.entries(agents)) {
    if (!isRecord(agent) || agent.status === 'removed') continue
    // Lead 永远留下：他是所有边的汇聚点，去掉整张图就没形状了。
    const isLead = leadId !== null && id === leadId
    if (!isLead && !keepAgent(agent, tasksOf.get(id) ?? [], view, { leadId })) continue
    keptAgents[id] = agent
  }

  const keptTasks = {}
  for (const [id, task] of Object.entries(tasks)) {
    if (!isRecord(task)) continue
    // 归属被裁掉的成员 → 这条任务也不再画。
    if (filled(task.assignee) && keptAgents[String(task.assignee)] === undefined) continue
    if (!keepTask(task, view)) continue
    keptTasks[id] = task
  }

  return {
    team: { ...source, agents: keptAgents, tasks: keptTasks },
    kept: { agents: Object.keys(keptAgents).length, tasks: Object.keys(keptTasks).length },
    total: {
      agents: Object.values(agents).filter((agent) => isRecord(agent) && agent.status !== 'removed').length,
      tasks: Object.values(tasks).filter((task) => isRecord(task)).length,
    },
  }
}

/**
 * 一个视角的**计数**：界面在按钮上标数字（"在跑 3"），用户不用点进去就知道有没有东西看。
 *
 * @param {object} team
 * @returns {Record<string, number>} 视角 id → 该视角下会画几个任务节点
 */
export function viewCounts(team) {
  const source = isRecord(team) ? team : {}
  // 两种形状都认（同 `tableOf`：数组形状在真机上才是常态）。
  const tasks = Object.values(tableOf(source.tasks)).filter((task) => isRecord(task))
  const counts = {}
  for (const view of GRAPH_VIEWS) {
    counts[view.id] = view.id === 'members' ? 0 : tasks.filter((task) => keepTask(task, view.id)).length
  }
  return counts
}

/**
 * 视角的**一句说明**（"只看到 3 条在跑的，另有 5 条不显示"）。
 *
 * 不显示的数量必须说出来 —— 否则用户会以为"就这么多"，而实际上被他自己的筛选挡住了。
 * 这是筛选类界面最常见的误导。
 *
 * @param {object} input
 * @param {string} input.viewId
 * @param {{ agents: number, tasks: number }} input.kept
 * @param {{ agents: number, tasks: number }} input.total
 * @param {(key: string, vars?: object) => string} input.t
 * @returns {string} 空串 = 不用说明（全都在图里）
 */
export function scopeNote({ viewId, kept, total, t }) {
  const translate = typeof t === 'function' ? t : (key) => key
  if (normalizeGraphView(viewId) === 'all') return ''
  const hiddenTasks = Math.max(0, (total?.tasks ?? 0) - (kept?.tasks ?? 0))
  const hiddenAgents = Math.max(0, (total?.agents ?? 0) - (kept?.agents ?? 0))
  if (hiddenTasks === 0 && hiddenAgents === 0) return ''
  return translate('graph.view.hidden', { tasks: hiddenTasks, agents: hiddenAgents })
}
