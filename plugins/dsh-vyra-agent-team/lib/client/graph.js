/**
 * 关系图布局：把名册摆成一张**自上而下的分层流程图**。
 *
 * ## 之前为什么"连线都不对"
 *
 * 旧版把三类节点摆成**三列**：Lead 在左、成员在中、任务按依赖深度往右铺。于是：
 *
 * ```
 * [Lead]        [成员 A]        [任务1 → (深)任务2 → (更深)任务3]
 *   ←───────────────────────────────────────────────────────────
 *      report 边：任务在最右列，Lead 在最左列 → 一条线横穿整张图
 * ```
 *
 * `report`（任务干完 → 结果回 Lead）从最右往最左画，`dispatch`（谁派给谁）在成员之间横着画，
 * `dependency` 在任务列之间横着画 —— 三种边**三个方向**，而且互相穿插。看起来就是"线全乱了"。
 *
 * ## 现在：一张有"层"的流程图
 *
 * ```
 *                    [ Lead ]
 *         ┌────────────┼────────────┐        dispatch：Lead → 成员
 *    [成员A]      [成员B]      [成员C]
 *         │            │            │        assign：成员 → 它接的活
 *      [任务1]      [任务2]      [任务3]
 *         │                         │        dependency：谁在等谁（同层向右/跨层向下）
 *      [任务4]                   [任务5]
 *         └────────────► Lead ◄────┘        report：干完的活回到 Lead（虚线，绕外圈）
 * ```
 *
 * 规则只有三条：
 *
 * 1. **层 = 角色**：0 层 Lead、1 层成员、2 层起按任务依赖深度。同层横向排开。
 * 2. **边只连相邻层**（或同层），且全部**从上往下**画（汇报边是唯一例外，见下）。
 * 3. **每列宽度由该层最宽的节点决定** —— 于是上下对齐，看起来是"流程图"而不是"散点图"。
 *
 * ## 汇报边为什么绕外圈
 *
 * `report` 是"活干完了，结果回到领队"，方向是**向上**的。如果它也走直线，就会和
 * `dispatch`/`assign` 那些向下的线**重叠**（同一对节点之间两条线，一上一下，糊成一团）。
 *
 * 所以汇报边沿**画布右侧外圈**折回 Lead：先向右出、再向上、最后进 Lead 的右边缘。
 * 视觉上它是一条独立的回边，与主干不相交。
 *
 * ## 纯函数
 *
 * 布局是**可以单测的东西**：同一个名册永远算出同一组坐标（节点按 id 排序，不用
 * `Object.keys` 的顺序）。DOM 由 `graph-view.js` 负责。
 *
 * @module dsh-vyra-agent-team/client/graph
 */

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const filled = (value) => typeof value === 'string' && value.trim() !== ''

/** 图里最多画多少个成员节点（超出的折成一张"还有 N 个"的提示，见 `overflow`）。 */
export const MAX_MEMBER_NODES = 24

/** 图里最多画多少个任务节点。 */
export const MAX_TASK_NODES = 60

/**
 * 节点尺寸与间距（SVG 用户单位）。
 *
 * 因为是**分层**布局，`columnGap` 与 `rowGap` 的含义变了：`columnGap` 是同层节点之间的
 * 横向间距，`rowGap` 是层与层之间的纵向间距（要留得出箭头和标签）。
 */
export const GRAPH_METRICS = Object.freeze({
  nodeWidth: 156,
  nodeHeight: 42,
  /** 同层节点之间的横向间距。 */
  columnGap: 28,
  /** 层与层之间的纵向间距（箭头 + 边标签要在里面）。 */
  rowGap: 74,
  padding: 28,
  /** 汇报边绕行的外圈宽度（画布右侧留出这么多）。 */
  reportLane: 56,
})

/**
 * 边的三种类型。
 * @type {Readonly<Record<string, { labelId: string, className: string }>>}
 */
export const EDGE_KIND = Object.freeze({
  DISPATCH: Object.freeze({ labelId: 'graph.edge.dispatch', className: 'at-edge--dispatch' }),
  DEPENDENCY: Object.freeze({ labelId: 'graph.edge.dependency', className: 'at-edge--dependency' }),
  REPORT: Object.freeze({ labelId: 'graph.edge.report', className: 'at-edge--report' }),
  /** 成员 → 它接的活（新增：让"谁在做哪件事"在图上连起来）。 */
  ASSIGN: Object.freeze({ labelId: 'graph.edge.assign', className: 'at-edge--assign' }),
})

/**
 * 把名册统一成 `id → 记录` 的表。
 *
 * 快照里的 `agents` 是**数组**，名册文件里是**对象**，两种都要能上图。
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

/**
 * 把一层节点横向排开，返回每个节点的 x。
 *
 * ## 为什么要"居中"
 *
 * 如果每层都从左边开始排，层数少的层会堆在左上角，整张图看起来是斜的。以**最宽那层**的
 * 宽度为基准居中，视觉上才像一张图。
 *
 * @param {number} count - 这一层几个节点
 * @param {number} widest - 最宽那层几个节点
 * @param {object} metrics
 * @returns {number[]} 每个节点的 x（相对于最左）
 */
function rowXs(count, widest, metrics) {
  const { nodeWidth: W, columnGap: CG } = metrics
  const rowWidth = count * W + Math.max(0, count - 1) * CG
  const widestWidth = widest * W + Math.max(0, widest - 1) * CG
  const start = (widestWidth - rowWidth) / 2
  return Array.from({ length: count }, (_, index) => start + index * (W + CG))
}

/**
 * 算一张图。
 *
 * @param {object} input
 * @param {object} [input.team] - 名册（`agents` / `tasks` / `leadId`）。
 * @param {{ has: (kind: string) => boolean } | string[]} [input.collapsed]
 *   要折叠的层种类（`'member'` / `'task'`）。数组或 `Set` 都行。
 *   折 `member` 会连带折 `task`（成员没了，任务无处安放）。
 * @returns {{
 *   nodes: Array<object>,
 *   edges: Array<object>,
 *   width: number,
 *   height: number,
 *   layers: Array<{ index: number, kind: 'lead'|'member'|'task', count: number, y: number, height: number, collapsed: boolean }>,
 *   overflow: { members: number, tasks: number },
 *   collapsed: { member: boolean, task: boolean },
 * }}
 */
export function buildGraph(input) {
  const team = isRecord(input) && isRecord(input.team) ? input.team : {}
  const agents = agentsTableOf(team.agents)
  const tasks = agentsTableOf(team.tasks)
  const leadId = filled(team.leadId) ? team.leadId : null

  /**
   * 折叠判据。**三种形状都接受**：数组、`Set`、以及 `{ member?: true, task?: true }` 这样的
   * 普通对象（React state 就是这种）。
   *
   * ⚠️ 第一版这里写错了：先判 `isRecord(raw)`，于是普通对象落进 `raw.has(...)` 分支 ——
   * 而 `{}` 没有 `has`，直接 `TypeError`。判据必须是"**真的有 `has` 方法**"才走那条路。
   *
   * ★ 折成员必然折任务：任务节点靠 `assign` 边挂在成员上，成员一没，那些边全悬空。
   *   把这个连带关系在这里定死，调用方不需要知道。
   */
  const raw = input !== null && typeof input === 'object' ? input.collapsed : undefined
  const has = (kind) => {
    if (raw === null || typeof raw !== 'object') return false
    if (Array.isArray(raw)) return raw.includes(kind)
    if (typeof raw.has === 'function') return raw.has(kind) === true
    // 普通对象（`{ member: true }`）。
    return raw[kind] === true
  }
  const collapsedMember = has('member')
  const collapsedTask = has('task') || collapsedMember
  const collapsed = { member: collapsedMember, task: collapsedTask }

  const M = GRAPH_METRICS
  const { nodeWidth: W, nodeHeight: H, rowGap: RG, padding: P } = M

  // ① 成员：Lead 单独一层，其余按 id 升序（**稳定**：同一份数据永远同一个顺序）。
  const memberIds = Object.keys(agents)
    .filter((id) => isRecord(agents[id]) && agents[id].status !== 'removed')
    .sort()
  const leadIds = leadId !== null && memberIds.includes(leadId) ? [leadId] : []
  const otherIds = memberIds.filter((id) => !leadIds.includes(id))
  // 预算**只给普通成员**：Lead 占自己那一层，不该偷掉一个成员的位置。
  const shownMembers = collapsedMember ? [] : otherIds.slice(0, MAX_MEMBER_NODES)
  const overflowMembers = collapsedMember ? 0 : otherIds.length - Math.min(otherIds.length, MAX_MEMBER_NODES)

  // ② 任务：按依赖深度分层。
  const taskRows = collapsedTask
    ? []
    : Object.values(tasks)
      .filter((task) => isRecord(task) && filled(task.id))
      .sort((left, right) => (Number(left.depth) || 0) - (Number(right.depth) || 0)
        || String(left.id).localeCompare(String(right.id)))
  const shownTasks = taskRows.slice(0, MAX_TASK_NODES)
  const overflowTasks = taskRows.length - shownTasks.length

  /** 按 depth 分组（0 起，缺的层留空行也一样占高度 —— 但空层不画，见下）。 */
  const byDepth = new Map()
  for (const task of shownTasks) {
    const depth = Number.isInteger(task.depth) && task.depth >= 0 ? task.depth : 0
    if (!byDepth.has(depth)) byDepth.set(depth, [])
    byDepth.get(depth).push(task)
  }
  // 只保留**真的有任务**的深度（空层不占高度，否则 Lead 与第一层任务之间会空一大片）。
  const depths = [...byDepth.keys()].sort((left, right) => left - right)

  /**
   * 每层的"格子数"。
   *
   * Lead 层强制 1 格（没有 Lead 时这一层整层不画）；成员层是成员数；任务层是那一层最多
   * 几个任务。取最大值作为"最宽"，用来居中。
   */
  const leadCount = leadIds.length
  const memberCount = shownMembers.length
  const taskCounts = depths.map((depth) => byDepth.get(depth).length)
  const widest = Math.max(1, leadCount, memberCount, ...(taskCounts.length > 0 ? taskCounts : [0]))

  const nodes = []
  /** 节点 id → 它的几何（连边用）。 */
  const box = new Map()
  /** 每一层的 y 与高度（画层背景 / 分隔用）。 */
  const layers = []
  let cursorY = P

  const pushLayer = (kind, count) => {
    const y = cursorY
    cursorY += H + RG
    layers.push({ index: layers.length, kind, count, y, height: H })
    return y
  }

  const pushNode = (node) => {
    nodes.push(node)
    box.set(node.id, node)
  }

  // ---- 第 0 层：Lead ----
  if (leadCount > 0) {
    const y = pushLayer('lead', leadCount)
    const xs = rowXs(leadCount, widest, M)
    leadIds.forEach((id, index) => {
      const record = agents[id]
      pushNode({
        id: `agent:${id}`,
        kind: 'lead',
        x: P + xs[index],
        y,
        w: W,
        h: H,
        label: String(record.name ?? id),
        sub: 'Lead',
        badge: typeof record.badge === 'string' ? record.badge : null,
        sessionId: filled(record.sessionId) ? record.sessionId : null,
        taskId: null,
        agentId: id,
        layer: 0,
      })
    })
  }

  // ---- 第 1 层：成员 ----
  let memberLayer = -1
  if (memberCount > 0) {
    memberLayer = layers.length
    const y = pushLayer('member', memberCount)
    const xs = rowXs(memberCount, widest, M)
    shownMembers.forEach((id, index) => {
      const record = agents[id]
      pushNode({
        id: `agent:${id}`,
        kind: 'member',
        x: P + xs[index],
        y,
        w: W,
        h: H,
        label: String(record.name ?? id),
        sub: filled(record.role) ? String(record.role) : '',
        badge: typeof record.badge === 'string' ? record.badge : null,
        sessionId: filled(record.sessionId) ? record.sessionId : null,
        taskId: null,
        agentId: id,
        layer: memberLayer,
      })
    })
  }

  // ---- 第 2 层起：任务按深度 ----
  /** 任务 id → 它所在层（连边判"同层还是跨层"用）。 */
  const taskLayer = new Map()
  for (const depth of depths) {
    const column = byDepth.get(depth)
    const layerIndex = layers.length
    const y = pushLayer('task', column.length)
    const xs = rowXs(column.length, widest, M)
    column.forEach((task, index) => {
      pushNode({
        id: `task:${task.id}`,
        kind: 'task',
        x: P + xs[index],
        y,
        w: W,
        h: H,
        label: String(task.subject ?? task.id),
        sub: String(task.state ?? task.status ?? ''),
        badge: typeof task.badge === 'string' ? task.badge : (typeof task.state === 'string' ? task.state : null),
        sessionId: filled(task.sessionId) ? task.sessionId : null,
        taskId: String(task.id),
        agentId: filled(task.assignee) ? String(task.assignee) : null,
        layer: layerIndex,
      })
      taskLayer.set(String(task.id), layerIndex)
    })
  }

  /**
   * 连一条边。**方向与折线都由这里决定**，渲染层只照着画。
   *
   * 三种几何：
   *
   * | 情形 | 画法 |
   * |---|---|
   * | 跨层向下（`from.layer < to.layer`） | 下边缘中点 → 上边缘中点，中间一条 S 曲线 |
   * | 同层（`from.layer === to.layer`） | 从右边缘 → 左边缘（横向），中间一条短曲线 |
   * | 汇报（向上，唯一例外） | 右边缘 → 沿外圈向上 → 回到 Lead 的右边缘（三段折线） |
   */
  const edges = []
  const link = (kind, fromNodeId, toNodeId, idSuffix) => {
    const from = box.get(fromNodeId)
    const to = box.get(toNodeId)
    if (from === undefined || to === undefined || from.id === to.id) return
    const spec = EDGE_KIND[kind]
    if (spec === undefined) return

    // 汇报边：绕外圈向上（它总是"任务/成员 → Lead"）。
    if (kind === 'REPORT') {
      const laneX = null // 由下面统一算（需要知道整张图多宽）；先记相对量。
      edges.push({
        id: `${kind}:${idSuffix}`,
        kind,
        className: spec.className,
        labelId: spec.labelId,
        from: fromNodeId,
        to: toNodeId,
        // 折线：源右边缘 → 外圈 → Lead 右边缘（`laneX` 在算完宽度后回填）。
        orthogonal: true,
        fromX: from.x + from.w,
        fromY: from.y + from.h / 2,
        toX: to.x + to.w,
        toY: to.y + to.h / 2,
        laneRelative: true,
      })
      return
    }

    if (from.layer === to.layer) {
      // 同层：横向短连（从右往左读）。
      edges.push({
        id: `${kind}:${idSuffix}`,
        kind,
        className: spec.className,
        labelId: spec.labelId,
        from: fromNodeId,
        to: toNodeId,
        x1: from.x + from.w,
        y1: from.y + from.h / 2,
        x2: to.x,
        y2: to.y + to.h / 2,
        sameRow: true,
      })
      return
    }

    // 跨层向下：上边缘中点 → 下边缘中点（若方向相反则交换，保证线从上往下）。
    const down = from.layer < to.layer
    const top = down ? from : to
    const bottom = down ? to : from
    edges.push({
      id: `${kind}:${idSuffix}`,
      kind,
      className: spec.className,
      labelId: spec.labelId,
      from: fromNodeId,
      to: toNodeId,
      // 从"上方那个"的下边缘中点，到"下方那个"的上边缘中点。
      x1: top.x + top.w / 2,
      y1: top.y + top.h,
      x2: bottom.x + bottom.w / 2,
      y2: bottom.y,
      vertical: true,
    })
  }

  // ③ 边。
  for (const task of shownTasks) {
    const taskNode = `task:${task.id}`
    // assign：接活的成员 → 这条活（让"谁在做哪件事"在图上连起来）。
    if (filled(task.assignee) && box.has(`agent:${task.assignee}`)) {
      link('ASSIGN', `agent:${task.assignee}`, taskNode, task.id)
    }
    // dispatch：谁派的 → 接活的（只在**两端都是成员**时画；派活人往往是 Lead）。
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
    if (finished && leadId !== null && box.has(`agent:${leadId}`)) {
      link('REPORT', taskNode, `agent:${leadId}`, `${task.id}->lead`)
    }
  }

  // ④ 画布尺寸。汇报边要走外圈，所以右侧多留一条 `reportLane`。
  const contentWidth = widest * W + Math.max(0, widest - 1) * M.columnGap
  const hasReport = edges.some((edge) => edge.kind === 'REPORT')
  const laneX = P + contentWidth + M.reportLane
  const width = P + contentWidth + (hasReport ? M.reportLane + P : P)
  const height = Math.max(...nodes.map((node) => node.y + node.h), P) + P

  // 回填汇报边的外圈 x（现在才知道画布多宽）。
  for (const edge of edges) {
    if (edge.kind !== 'REPORT') continue
    edge.laneX = laneX
    delete edge.laneRelative
  }

  return {
    nodes,
    edges,
    width,
    height,
    layers,
    overflow: { members: overflowMembers, tasks: overflowTasks },
    collapsed,
  }
}

/**
 * 命中：坐标（图内用户单位）落在哪个节点上。
 *
 * 从后往前找：后画的在上层（与 SVG 的叠放顺序一致）。
 *
 * @param {object} graph
 * @param {number} x
 * @param {number} y
 * @returns {object | null}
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
 * 一个节点的**关系邻域**：与它直接相连的边、以及这些边另一端的节点。
 *
 * ## 为什么要有它（用户 2026-12-08）
 *
 * 「点击其他地方使用特效展示相关连线」—— 元素多起来之后，一个节点周围可能有十几条线，
 * 光看整张图分不出"哪些线是它的"。点一下它，把它的线**高亮**、其余的**淡下去**，
 * 关系立刻可读。
 *
 * ## 为什么不是"只看它的子图"
 *
 * 子图会把上下文一起裁掉（你不知道这条线通向的节点在整张图里处于什么位置）。
 * 淡出（`dimmed`）保留了空间记忆：位置不变，只是视觉权重降下来。
 *
 * @param {object} graph
 * @param {string | null} nodeId
 * @returns {{ node: string | null, nodes: Set<string>, edges: Set<string> }}
 *   `node` 为 `null` 表示没有选中（调用方据此不淡出任何东西）。
 */
export function neighborhoodOf(graph, nodeId) {
  const nodes = new Set()
  const edges = new Set()
  if (typeof nodeId !== 'string' || nodeId === '') return { node: null, nodes, edges }
  const allNodes = isRecord(graph) && Array.isArray(graph.nodes) ? graph.nodes : []
  const allEdges = isRecord(graph) && Array.isArray(graph.edges) ? graph.edges : []
  if (!allNodes.some((node) => isRecord(node) && node.id === nodeId)) {
    return { node: null, nodes, edges }
  }
  nodes.add(nodeId)
  for (const edge of allEdges) {
    if (!isRecord(edge)) continue
    if (edge.from !== nodeId && edge.to !== nodeId) continue
    edges.add(edge.id)
    // 另一端也点亮：亮点是"谁跟谁有关"，只亮自己就没有"关系"可言。
    if (edge.from !== nodeId) nodes.add(String(edge.from))
    if (edge.to !== nodeId) nodes.add(String(edge.to))
  }
  return { node: nodeId, nodes, edges }
}

/**
 * 一个节点被点中之后该跳到哪。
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
