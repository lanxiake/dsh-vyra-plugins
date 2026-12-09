import { test } from 'node:test'
import assert from 'node:assert/strict'

import { EDGE_KIND, GRAPH_METRICS, buildGraph, hitTest, targetOf } from '../lib/client/graph.js'

/**
 * 关系图的**布局**（P1 / 设计 §10.2）。
 *
 * 这一层是纯函数，所以能钉住三件在真机上很难查的事：
 *
 * 1. **稳定性**：同一份数据算两次，坐标一个像素都不差 —— 否则每次刷新图都在跳。
 * 2. **三种边各自成立**，而且都只连图里存在的节点（指向画布外的线比不画更糟）。
 * 3. **点中之后去哪**：没有会话的节点不该假装能跳。
 */

const TEAM = 't_00000001'
const LEAD = 'a_00000001'
const ALICE = 'a_00000002'
const BOB = 'a_00000003'

/** 一份够用的名册。 */
function makeTeam(extra = {}) {
  return {
    id: TEAM,
    leadId: LEAD,
    agents: {
      [LEAD]: { id: LEAD, name: 'Lead', status: 'idle', sessionId: 's_lead' },
      [ALICE]: { id: ALICE, name: 'Alice', role: '开发', status: 'working', sessionId: 's_alice' },
      [BOB]: { id: BOB, name: 'Bob', role: '测试', status: 'idle', sessionId: null },
    },
    tasks: {},
    ...extra,
  }
}

const task = (id, extra = {}) => ({ id, subject: `任务 ${id}`, status: 'pending', assignee: ALICE, ...extra })

test('★ 稳定：同一份名册算两次，坐标完全一样（不然每次刷新图都在跳）', () => {
  const team = makeTeam({
    tasks: {
      k_2: task('k_2', { depth: 0 }),
      k_1: task('k_1', { depth: 1, dependencies: ['k_2'] }),
      k_3: task('k_3', { depth: 0, assignee: BOB }),
    },
  })
  const a = buildGraph({ team })
  const b = buildGraph({ team })
  assert.deepEqual(a, b)
})

/**
 * ★ 分层（2026-12-08 重做）：**纵向**是层，不是"左中右三列"。
 *
 * 旧版把 Lead 放最左、成员中间、任务往右，于是 `report`（任务 → Lead）要从最右横穿到最左，
 * 三种边三个方向互相穿插 —— 用户的原话是"连线都不太对"。现在纵向分层：
 *
 * ```
 * 第 0 层    Lead
 * 第 1 层    成员
 * 第 2 层+   任务（按依赖深度往下）
 * ```
 *
 * 判据从"x 递增"变成"**y 递增**"。这是这一版唯一改掉的布局契约。
 */
test('★ 纵向分层：Lead 在最上，成员第二层，任务按 depth 往下', () => {
  const team = makeTeam({
    tasks: {
      k_1: task('k_1', { depth: 0 }),
      k_2: task('k_2', { depth: 1, dependencies: ['k_1'] }),
    },
  })
  const { nodes, layers } = buildGraph({ team })
  const lead = nodes.find((node) => node.kind === 'lead')
  const alice = nodes.find((node) => node.kind === 'member' && node.agentId === ALICE)
  const k1 = nodes.find((node) => node.taskId === 'k_1')
  const k2 = nodes.find((node) => node.taskId === 'k_2')

  assert.ok(lead !== undefined && alice !== undefined && k1 !== undefined && k2 !== undefined)
  assert.ok(lead.y < alice.y, '★ Lead 在成员上面')
  assert.ok(alice.y < k1.y, '★ 任务在成员下面')
  assert.ok(k1.y < k2.y, '★ depth 大的任务再往下一层')
  // 层间距 = 节点高 + rowGap（k1 与 k2 之间正好隔着一层）。
  assert.equal(k2.y - k1.y, GRAPH_METRICS.nodeHeight + GRAPH_METRICS.rowGap, '层与层之间就是一个 rowGap')

  // 层带：Lead / 成员 / 任务(depth 0) / 任务(depth 1) —— 一共四层，y 递增。
  assert.equal(layers.length, 4, '四层：Lead / 成员 / 任务 depth0 / 任务 depth1')
  assert.deepEqual(layers.map((layer) => layer.kind), ['lead', 'member', 'task', 'task'])
  for (let index = 1; index < layers.length; index += 1) {
    assert.ok(layers[index].y > layers[index - 1].y, '层带自上而下排')
  }
})

/**
 * ★ 同一**层**的节点横向排开、互不重叠（换轴之后，原来越靠下越挤的判据要把 x/y 调过来）。
 */
test('★ 同一层的节点横向排开，不重叠', () => {
  const team = makeTeam({
    tasks: {
      a: task('a', { depth: 0 }),
      b: task('b', { depth: 0 }),
      c: task('c', { depth: 0 }),
    },
  })
  const { nodes } = buildGraph({ team })
  const row = nodes.filter((node) => node.kind === 'task').sort((left, right) => left.x - right.x)
  assert.equal(row.length, 3)
  // 同一层：y 全一样，x 逐个让开。
  for (const node of row) assert.equal(node.y, row[0].y, '同一层的任务 y 必须一致')
  for (let index = 1; index < row.length; index += 1) {
    assert.ok(row[index].x >= row[index - 1].x + row[index - 1].w, '★ 横向间距必须够，不能压在一起')
  }
})

test('★ 四种边都画得出来，且每条两端都在图里', () => {
  const team = makeTeam({
    tasks: {
      k_1: task('k_1', { depth: 0, dispatchedBy: LEAD, status: 'completed' }),
      k_2: task('k_2', { depth: 1, dispatchedBy: LEAD, dependencies: ['k_1'] }),
    },
  })
  const graph = buildGraph({ team })
  const kinds = new Set(graph.edges.map((edge) => edge.kind))
  assert.ok(kinds.has('DISPATCH'), '★ 派活边')
  assert.ok(kinds.has('ASSIGN'), '★「在做」边（成员 → 他接的活）')
  assert.ok(kinds.has('DEPENDENCY'), '★ 依赖边')
  assert.ok(kinds.has('REPORT'), '★ 汇报边（完成的任务回到 Lead）')

  const ids = new Set(graph.nodes.map((node) => node.id))
  for (const edge of graph.edges) {
    assert.ok(ids.has(edge.from), `边的起点 ${edge.from} 必须在图里`)
    assert.ok(ids.has(edge.to), `边的终点 ${edge.to} 必须在图里`)
    // 几何字段因边而异：汇报边走折线（fromX/laneX），其余走贝塞尔（x1..y2）。
    if (edge.kind === 'REPORT') {
      assert.ok(Number.isFinite(edge.fromX) && Number.isFinite(edge.laneX), '汇报边有折线坐标与外圈 laneX')
    } else {
      assert.ok(Number.isFinite(edge.x1) && Number.isFinite(edge.y2), '其余边有起止坐标')
    }
  }
  assert.equal(new Set(graph.edges.map((edge) => edge.id)).size, graph.edges.length, '边 id 不重复')
})

test('★ 每条边带 className 与 labelId（能着色、能出图例）', () => {
  const team = makeTeam({ tasks: { k_1: task('k_1', { dispatchedBy: LEAD }) } })
  const { edges } = buildGraph({ team })
  assert.ok(edges.length > 0)
  for (const edge of edges) {
    assert.equal(edge.className, EDGE_KIND[edge.kind].className)
    assert.equal(edge.labelId, EDGE_KIND[edge.kind].labelId)
  }
})

test('★ 不画自己连自己：派给自己不算一条边', () => {
  const team = makeTeam({ tasks: { k_1: task('k_1', { dispatchedBy: ALICE, assignee: ALICE }) } })
  const { edges } = buildGraph({ team })
  assert.equal(edges.some((edge) => edge.kind === 'DISPATCH'), false)
})

test('已离队的成员不进图', () => {
  const team = makeTeam()
  team.agents[BOB] = { ...team.agents[BOB], status: 'removed' }
  const { nodes } = buildGraph({ team })
  assert.equal(nodes.some((node) => node.agentId === BOB && node.kind === 'member'), false)
})

test('★ 溢出：成员与任务都超过上限时折成计数，且不画出指向画布外的边', () => {
  const agents = {}
  for (let i = 0; i < 40; i += 1) {
    const id = `a_${String(i).padStart(8, '0')}`
    agents[id] = { id, name: `M${i}`, status: 'idle' }
  }
  agents[LEAD] = { id: LEAD, name: 'Lead', status: 'idle' }
  const tasks = {}
  for (let i = 0; i < 80; i += 1) {
    const id = `k_${String(i).padStart(8, '0')}`
    tasks[id] = { id, subject: `T${i}`, status: 'pending', assignee: `a_${String(i % 40).padStart(8, '0')}`, depth: i % 5 }
  }
  const graph = buildGraph({ team: { leadId: LEAD, agents, tasks } })
  // ★ 40 个里有一个就是 Lead（LEAD 不在那 40 个里，但 `agents[LEAD]` 是额外加的）。
  //   普通成员 = 40−1 = 39；画 24 个，溢出 15。
  assert.equal(graph.overflow.members, 15, '多出来的成员要报数')
  assert.equal(graph.overflow.tasks, 80 - 60, '多出来的任务要报数')
  const ids = new Set(graph.nodes.map((node) => node.id))
  for (const edge of graph.edges) {
    assert.ok(ids.has(edge.from) && ids.has(edge.to), '★ 折掉的节点不配边')
  }
})

test('空团队 / 畸形输入不抛错', () => {
  for (const input of [null, undefined, {}, { team: null }, { team: { agents: null, tasks: null } }]) {
    const graph = buildGraph(input)
    assert.ok(Array.isArray(graph.nodes))
    assert.ok(Array.isArray(graph.edges))
    assert.ok(graph.width >= 0 && graph.height >= 0)
  }
})

// ---------------------------------------------------------------------------
// 命中与跳转
// ---------------------------------------------------------------------------

test('★ hitTest：落在节点里就命中，落在空白就 null', () => {
  const team = makeTeam({ tasks: { k_1: task('k_1', { depth: 0 }) } })
  const graph = buildGraph({ team })
  const target = graph.nodes[0]
  const inside = hitTest(graph, target.x + 2, target.y + 2)
  assert.equal(inside?.id, target.id)
  assert.equal(hitTest(graph, -100, -100), null)
  assert.equal(hitTest(graph, Number.NaN, 0), null)
})

test('★ hitTest：重叠时取后画的那个（与 SVG 叠放顺序一致）', () => {
  const graph = {
    nodes: [
      { id: 'a', x: 0, y: 0, w: 10, h: 10 },
      { id: 'b', x: 0, y: 0, w: 10, h: 10 },
    ],
  }
  assert.equal(hitTest(graph, 5, 5)?.id, 'b')
})

test('★ targetOf：成员有会话 → 跳会话；没会话 → 什么都不跳（不假装能跳）', () => {
  assert.deepEqual(targetOf({ kind: 'member', sessionId: 's_1' }), { kind: 'session', sessionId: 's_1' })
  assert.equal(targetOf({ kind: 'member', sessionId: null }), null)
  assert.equal(targetOf({ kind: 'lead', sessionId: '' }), null)
})

test('★ targetOf：任务优先跳它的会话，没有会话才回落到任务本身', () => {
  assert.deepEqual(
    targetOf({ kind: 'task', sessionId: 's_task', taskId: 'k_1' }),
    { kind: 'session', sessionId: 's_task' },
  )
  assert.deepEqual(
    targetOf({ kind: 'task', sessionId: null, taskId: 'k_1' }),
    { kind: 'task', taskId: 'k_1' },
  )
  assert.equal(targetOf({ kind: 'task' }), null)
  assert.equal(targetOf(null), null)
})

test('GRAPH_METRICS：节点宽度与列间距都为正（布局算不出来会是负数）', () => {
  for (const [key, value] of Object.entries(GRAPH_METRICS)) {
    assert.ok(Number.isFinite(value) && value > 0, `${key} 必须是正数`)
  }
})
