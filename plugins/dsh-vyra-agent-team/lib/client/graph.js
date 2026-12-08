/**
 * 关系图（P1 / 设计 §10.2）：把名册摆成一张可读的图。
 *
 * ## 这一层为什么是纯函数
 *
 * 布局（谁在哪、坐标多少、哪条边连谁）是**可以单测的东西**；DOM 不是。把两者分开，
 * 就能在不建 DOM 的前提下钉住"同一个团队算出来的坐标永远一样"—— 那正是用户抱怨过的
 * "每次刷新图都跳一下"的根因（随机抖动 / 按对象顺序摆列）。
 *
 * ## 三种边（设计 §10.2）
 *
 * | 边 | 含义 | 从哪读 |
 * |---|---|---|
 * | `dispatch` | 派活：谁派的谁 | `task.dispatchedBy` → `task.assignee` |
 * | `dependency` | 依赖：这条活等那条 | `task.dependencies`（任务之间） |
 * | `report` | 汇报：任务 → 团队（Lead） | 已完成任务的 `assignee` → `leadId` |
 *
 * 前两种是"人 → 人"与"任务 → 任务"，第三种是"活干完了，结果回到领队"。它们回答的是
 * 三个不同的问题，所以颜色与形状都分开（设计 §10.2 的三色）。
 *
 * ## 节点位置：三列，按角色分
 *
 * ```
 * 左列：Lead（1 个）
 * 中列：成员（按 id 排序，稳定）
 * 右列：任务（按依赖深度分列，最多 DRAW_COLUMNS 列）
 * ```
 *
 * 为什么 Lead 单独一列：他是所有边的汇聚点，放在中间会把边全糊成一团。
 *
 * @module dsh-vyra-agent-team/client/graph
 */

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const filled = (value) => typeof value === 'string' && value.trim() !== ''

/** 图里最多画多少个成员节点（超出的折成一张"还有 N 个"的提示，见 `overflow`）。 */
export const MAX_MEMBER_NODES = 24

/** 图里最多画多少个任务节点。 */
export const MAX_TASK_NODES = 60

/** 节点尺寸与间距（SVG 用户单位）。客户端只读这些常量，不自己算。 */
export const GRAPH_METRICS = Object.freeze({
  nodeWidth: 132,
  nodeHeight: 46,
  columnGap: 96,
  rowGap: 64,
  padding: 24,
})

/**
 * 边的三种类型。
 * @type {Readonly<Record<string, { labelId: string, className: string }>>}
 */
export const EDGE_KIND = Object.freeze({
  DISPATCH: Object.freeze({ labelId: 'graph.edge.dispatch', className: 'at-edge--dispatch' }),
  DEPENDENCY: Object.freeze({ labelId: 'graph.edge.dependency', className: 'at-edge--dependency' }),
  REPORT: Object.freeze({ labelId: 'graph.edge.report', className: 'at-edge--report' }),
})

/**
 * 算一张图。
 *
 * @param {object} input
 * @param {object} [input.team] - 名册（`agents` / `tasks` / `leadId`）。
 * @param {number} [input.now] - 现在（保留给"活的那些要高亮"，当前不参与坐标）。
 * @returns {{
 *   nodes: Array<{ id: string, kind: 'lead'|'member'|'task', x: number, y: number,
 *                  w: number, h: number, label: string, sub: string,
 *                  badge: string|null, sessionId: string|null, taskId: string|null,
 *                  agentId: string|null }>,
 *   edges: Array<{ id: string, kind: string, className: string, from: string, to: string,
 *                  x1: number, y1: number, x2: number, y2: number, labelId: string }>,
 *   width: number,
 *   height: number,
 *   overflow: { members: number, tasks: number },
 * }}
 */
/**
 * 把名册统一成 `id → 成员` 的表。
 *
 * 快照里的 `members` 是**数组**（服务端按 id 排好了序），而名册文件里的 `agents` 是**对象**。
 * 两种形状都要能上图 —— 否则这个纯函数就只能给名册文件用，面板叫不动它。
 *
 * @param {unknown} agents
 * @returns {Record<string, object>}
 */
function agentsTableOf(agents) {
  const table = {}
  if (Array.isArray(agents)) {
    for (const record of agents) {
      if (isRecord(record) && filled(record.id)) table[record.id] = record
    }
    return table
  }
  return isRecord(agents) ? agents : table
}

export function buildGraph(input) {
  const team = isRecord(input) && isRecord(input.team) ? input.team : {}
  const agents = agentsTableOf(team.agents)
  const tasks = agentsTableOf(team.tasks)
  const leadId = filled(team.leadId) ? team.leadId : null

  // ① 成员：Lead 单独一列，其余按 id 升序（**稳定**：同一份数据永远同一个顺序）。
  const memberIds = Object.keys(agents)
    .filter((id) => isRecord(agents[id]) && agents[id].status !== 'removed')
    .sort()
  const leadIds = leadId !== null && memberIds.includes(leadId) ? [leadId] : []
  const otherIds = memberIds.filter((id) => !leadIds.includes(id))
  // ★ 预算**只给普通成员**：Lead 占的是左列，不该偷掉一个成员的位置。
  //   （第一版就是那么写的，于是 `40 个成员` 只画出 24 个、报“多出 15”—— 数对不上。）
  const shownMembers = otherIds.slice(0, MAX_MEMBER_NODES)
  const overflowMembers = otherIds.length - shownMembers.length

  // ② 任务：按依赖深度分列（`depth` 已由服务端算好；这里不重算）。
  const taskRows = Object.values(tasks)
    .filter((task) => isRecord(task) && filled(task.id))
    .sort((left, right) => (Number(left.depth) || 0) - (Number(right.depth) || 0) || String(left.id).localeCompare(String(right.id)))
  const shownTasks = taskRows.slice(0, MAX_TASK_NODES)
  const overflowTasks = taskRows.length - shownTasks.length

  const { nodeWidth: W, nodeHeight: H, columnGap: CG, rowGap: RG, padding: P } = GRAPH_METRICS
  const nodes = []
  /** 节点 id → 它的几何（连边用）。 */
  const box = new Map()

  const pushNode = (node) => {
    nodes.push(node)
    box.set(node.id, node)
  }

  // 左列：Lead。
  leadIds.forEach((id, index) => {
    const record = agents[id]
    pushNode({
      id: `agent:${id}`,
      kind: 'lead',
      x: P,
      y: P + index * (H + RG),
      w: W,
      h: H,
      label: String(record.name ?? id),
      sub: 'Lead',
      badge: typeof record.badge === 'string' ? record.badge : null,
      sessionId: filled(record.sessionId) ? record.sessionId : null,
      taskId: null,
      agentId: id,
    })
  })

  // 中列：成员。
  const memberX = P + (leadIds.length > 0 ? W + CG : 0)
  shownMembers.forEach((id, index) => {
    const record = agents[id]
    pushNode({
      id: `agent:${id}`,
      kind: 'member',
      x: memberX,
      y: P + index * (H + RG),
      w: W,
      h: H,
      label: String(record.name ?? id),
      sub: filled(record.role) ? String(record.role) : '',
      badge: typeof record.badge === 'string' ? record.badge : null,
      sessionId: filled(record.sessionId) ? record.sessionId : null,
      taskId: null,
      agentId: id,
    })
  })

  // 右列起：任务按深度分组，每组一列。
  const taskStartX = memberX + (shownMembers.length > 0 || leadIds.length > 0 ? W + CG : 0)
  const byDepth = new Map()
  for (const task of shownTasks) {
    const depth = Number.isInteger(task.depth) && task.depth >= 0 ? task.depth : 0
    if (!byDepth.has(depth)) byDepth.set(depth, [])
    byDepth.get(depth).push(task)
  }
  for (const depth of [...byDepth.keys()].sort((left, right) => left - right)) {
    const column = byDepth.get(depth)
    column.forEach((task, index) => {
      pushNode({
        id: `task:${task.id}`,
        kind: 'task',
        x: taskStartX + depth * (W + CG),
        y: P + index * (H + RG),
        w: W,
        h: H,
        label: String(task.subject ?? task.id),
        sub: String(task.state ?? task.status ?? ''),
        badge: typeof task.badge === 'string' ? task.badge : (typeof task.state === 'string' ? task.state : null),
        sessionId: filled(task.sessionId) ? task.sessionId : null,
        taskId: String(task.id),
        agentId: filled(task.assignee) ? String(task.assignee) : null,
      })
    })
  }

  // ③ 边。**只连两端都在图里的**（被 overflow 折掉的节点不画边 —— 画一条指向画布外的线
  //    比不画更糟）。
  const edges = []
  const link = (kind, fromNodeId, toNodeId, idSuffix) => {
    const from = box.get(fromNodeId)
    const to = box.get(toNodeId)
    if (from === undefined || to === undefined || from === to) return
    const spec = EDGE_KIND[kind]
    edges.push({
      id: `${kind}:${idSuffix}`,
      kind,
      className: spec.className,
      labelId: spec.labelId,
      from: fromNodeId,
      to: toNodeId,
      // 从源节点的右边中点到目标节点的左边中点（左→右的读法）。
      x1: from.x + from.w,
      y1: from.y + from.h / 2,
      x2: to.x,
      y2: to.y + to.h / 2,
    })
  }

  for (const task of shownTasks) {
    const taskNode = `task:${task.id}`
    // dispatch：谁派的 → 接活的。
    if (filled(task.dispatchedBy) && filled(task.assignee)) {
      link('DISPATCH', `agent:${task.dispatchedBy}`, `agent:${task.assignee}`, task.id)
    }
    // dependency：这条活等哪条。
    for (const dep of Array.isArray(task.dependencies) ? task.dependencies : []) {
      if (!filled(dep)) continue
      link('DEPENDENCY', `task:${dep}`, taskNode, `${dep}->${task.id}`)
    }
    // report：任务干完了，结果回到 Lead。
    const finished = ['completed', 'delivered'].includes(String(task.state ?? task.status ?? ''))
    if (finished && leadId !== null && filled(task.assignee)) {
      link('REPORT', taskNode, `agent:${leadId}`, `${task.id}->lead`)
    }
  }

  const width = nodes.reduce((max, node) => Math.max(max, node.x + node.w), 0) + P
  const height = nodes.reduce((max, node) => Math.max(max, node.y + node.h), 0) + P
  return {
    nodes,
    edges,
    width,
    height,
    overflow: { members: overflowMembers, tasks: overflowTasks },
  }
}

/**
 * 命中：坐标（图内用户单位）落在哪个节点上。
 *
 * 这是"点节点跳详情"的那一步。**从后往前**找：后画的在上层（与 SVG 的叠放顺序一致）。
 *
 * @param {object} graph - {@link buildGraph} 的结果。
 * @param {number} x
 * @param {number} y
 * @returns {object | null} 命中的节点；没命中回 `null`。
 */
export function hitTest(graph, x, y) {
  const nodes = isRecord(graph) && Array.isArray(graph.nodes) ? graph.nodes : []
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    const node = nodes[index]
    if (!isRecord(node)) continue
    if (x >= node.x && x <= node.x + node.w && y >= node.y && y <= node.y + node.h) return node
  }
  return null
}

/**
 * 一个节点被点中之后该跳到哪。
 *
 * 三类节点三种去处，且**只在有去处时给**（没有会话就不该假装能跳）：
 *
 * | 节点 | 去处 |
 * |---|---|
 * | 成员 / Lead | 它的会话（有 `sessionId` 才给） |
 * | 任务 | 它的会话（有才给），否则回落到任务所在 Bot |
 *
 * @param {object | null} node
 * @returns {{ kind: 'session', sessionId: string } | { kind: 'task', taskId: string } | null}
 */
export function targetOf(node) {
  if (!isRecord(node)) return null
  if (node.kind === 'task') {
    if (filled(node.sessionId)) return { kind: 'session', sessionId: node.sessionId }
    if (filled(node.taskId)) return { kind: 'task', taskId: node.taskId }
    return null
  }
  if (filled(node.sessionId)) return { kind: 'session', sessionId: node.sessionId }
  return null
}
