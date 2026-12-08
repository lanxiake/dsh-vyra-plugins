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

test('★ 左中右三列：Lead 在最左，成员在中间，任务按 depth 往右', () => {
  const team = makeTeam({
    tasks: {
      k_1: task('k_1', { depth: 0 }),
      k_2: task('k_2', { depth: 1, dependencies: ['k_1'] }),
    },
  })
  const { nodes } = buildGraph({ team })
  const lead = nodes.find((node) => node.kind === 'lead')
  const alice = nodes.find((node) => node.kind === 'member' && node.agentId === ALICE)
  const k1 = nodes.find((node) => node.taskId === 'k_1')
  const k2 = nodes.find((node) => node.taskId === 'k_2')

  assert.ok(lead !== undefined && alice !== undefined && k1 !== undefined && k2 !== undefined)
  assert.ok(lead.x < alice.x, '★ Lead 在成员左边')
  assert.ok(alice.x < k1.x, '★ 任务在成员右边')
  assert.ok(k1.x < k2.x, '★ depth 大的任务再往右一列')
  assert.equal(k1.y, k2.y, '同一列的两个节点不重叠：depth 不同 → 不同列，行都从顶部起')
})

test('★ 同一列里的节点纵向排开，不重叠', () => {
  const team = makeTeam({
    tasks: {
      a: task('a', { depth: 0 }),
      b: task('b', { depth: 0 }),
      c: task('c', { depth: 0 }),
    },
  })
  const { nodes } = buildGraph({ team })
  const column = nodes.filter((node) => node.kind === 'task').sort((l, r) => l.y - r.y)
  assert.equal(column.length, 3)
  for (let i = 1; i < column.length; i += 1) {
    assert.ok(column[i].y >= column[i - 1].y + column[i - 1].h, '★ 行距必须够，不能压在一起')
  }
})

test('★ 三种边都画得出来，且每条两端都在图里', () => {
  const team = makeTeam({
    tasks: {
      k_1: task('k_1', { depth: 0, dispatchedBy: LEAD, status: 'completed' }),
      k_2: task('k_2', { depth: 1, dispatchedBy: LEAD, dependencies: ['k_1'] }),
    },
  })
  const graph = buildGraph({ team })
  const kinds = new Set(graph.edges.map((edge) => edge.kind))
  assert.ok(kinds.has('DISPATCH'), '★ 派活边')
  assert.ok(kinds.has('DEPENDENCY'), '★ 依赖边')
  assert.ok(kinds.has('REPORT'), '★ 汇报边（完成的任务回到 Lead）')

  const ids = new Set(graph.nodes.map((node) => node.id))
  for (const edge of graph.edges) {
    assert.ok(ids.has(edge.from), `边的起点 ${edge.from} 必须在图里`)
    assert.ok(ids.has(edge.to), `边的终点 ${edge.to} 必须在图里`)
    assert.ok(Number.isFinite(edge.x1) && Number.isFinite(edge.y2))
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
