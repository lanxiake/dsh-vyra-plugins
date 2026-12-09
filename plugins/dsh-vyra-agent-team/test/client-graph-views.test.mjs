/**
 * 关系图的**视角**与**折叠**（2026-12-08 用户要求）。
 *
 * 用户原话：「关系和元素很多，直接展开看着不方便，需要可以收起和展开」+
 * 「视图还需要优化，比如只展示已经在运行的」。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { buildGraph } from '../lib/client/graph.js'
import {
  GRAPH_VIEWS,
  keepAgent,
  keepTask,
  normalizeGraphView,
  scopeNote,
  scopeTeam,
  taskBucketOf,
  viewCounts,
} from '../lib/client/graph-view-mode.js'

const LEAD = 'a_00000001'
const ALICE = 'a_00000002'
const BOB = 'a_00000003'

/**
 * 一份名册：Lead + 两个成员，任务覆盖 在跑 / 待办 / 需处理 / 完成。
 *
 * ⚠️ 用**数组**形状（真机快照就是数组）—— 这一版第一版只处理对象形状，
 *    结果数组名册被裁成空表、整张图空白。
 */
function makeTeam() {
  return {
    leadId: LEAD,
    agents: [
      { id: LEAD, name: 'Lead', status: 'idle' },
      { id: ALICE, name: 'Alice', status: 'working' },
      { id: BOB, name: 'Bob', status: 'idle' },
    ],
    tasks: [
      { id: 'k_1', subject: '在跑的', status: 'in_progress', state: 'running', assignee: ALICE, depth: 0 },
      { id: 'k_2', subject: '排队的', status: 'pending', state: 'pending', assignee: BOB, depth: 0 },
      { id: 'k_3', subject: '卡住的', status: 'pending', state: 'blocked', assignee: ALICE, depth: 0 },
      { id: 'k_4', subject: '完成的', status: 'completed', state: 'completed', assignee: BOB, depth: 0 },
    ],
  }
}

// ---------------------------------------------------------------------------
// 分桶
// ---------------------------------------------------------------------------

test('★ taskBucketOf：四种桶分得清（在跑 / 待办 / 需处理 / 完成）', () => {
  assert.equal(taskBucketOf({ state: 'running' }), 'running')
  assert.equal(taskBucketOf({ status: 'in_progress' }), 'running', 'state 缺时读 status')
  assert.equal(taskBucketOf({ state: 'claimed' }), 'running')
  assert.equal(taskBucketOf({ state: 'pending' }), 'pending')
  assert.equal(taskBucketOf({ state: 'blocked' }), 'attention')
  assert.equal(taskBucketOf({ state: 'failed' }), 'attention')
  assert.equal(taskBucketOf({ state: 'completed' }), 'done')
  assert.equal(taskBucketOf({}), 'other')
  assert.equal(taskBucketOf(null), 'other')
})

test('★ normalizeGraphView：认不出来的回落到**默认**（live，不是 all）', () => {
  for (const view of GRAPH_VIEWS) assert.equal(normalizeGraphView(view.id), view.id)
  assert.equal(normalizeGraphView('nonsense'), 'live', '★ 认不出来 → 默认视角（只看进行中）')
  assert.equal(normalizeGraphView(undefined), 'live')
  assert.equal(normalizeGraphView(42), 'live')
})

// ---------------------------------------------------------------------------
// 过滤
// ---------------------------------------------------------------------------

test('★ 视角 running：只留正在跑的 + 有排队的人（空闲的收起来）', () => {
  const team = makeTeam()
  const scoped = scopeTeam(team, 'running')
  const ids = Object.keys(scoped.team.agents).sort()
  // Alice 有在跑 → 留；Bob 有排队 → 也留（隐藏他会让人以为他不在队里）；Lead 永远留。
  assert.deepEqual(ids, [LEAD, ALICE, BOB].sort())
  // `scopeTeam` 产出的是**名册形状**（tasks 是对象，键即 id），不是数组。
  // ★ 只画**真的在跑**的那条（k_1）。k_3 是 blocked，归「需处理」视角 —— 见下一条用例。
  assert.deepEqual(Object.keys(scoped.team.tasks), ['k_1'])
})

test('★ 视角 running：一个什么都不接的成员**会**被收起来', () => {
  const team = makeTeam()
  team.agents.push({ id: 'a_00000009', name: '空转', status: 'idle' })
  const scoped = scopeTeam(team, 'running')
  assert.equal(Object.keys(scoped.team.agents).includes('a_00000009'), false, '★ 手上没活的成员不进 running 视角')
})

test('★ 视角 attention：只留卡住的，且留下的成员是"有问题的那个"', () => {
  const scoped = scopeTeam(makeTeam(), 'attention')
  assert.deepEqual(Object.keys(scoped.team.tasks), ['k_3'])
  assert.equal(Object.keys(scoped.team.agents).includes(ALICE), true, 'Alice 有卡住的活')
  assert.equal(Object.keys(scoped.team.agents).includes(BOB), false, 'Bob 没有卡住的活')
  assert.equal(Object.keys(scoped.team.agents).includes(LEAD), true, '★ Lead 永远留（他是图的锚）')
})

test('★ 视角 members：任务一个都不画，成员全留', () => {
  const scoped = scopeTeam(makeTeam(), 'members')
  assert.deepEqual(Object.keys(scoped.team.tasks), [])
  assert.equal(Object.keys(scoped.team.agents).length, 3)
})

test('★ 视角 all：原样（一个都不裁）', () => {
  const scoped = scopeTeam(makeTeam(), 'all')
  assert.equal(Object.keys(scoped.team.agents).length, 3)
  assert.equal(Object.keys(scoped.team.tasks).length, 4)
  assert.deepEqual(scoped.kept, scoped.total)
})

test('★ 裁掉成员时，他名下的任务也一起走（不留悬空边）', () => {
  const team = makeTeam()
  // Bob 只有排队 + 完成；attention 视角下他会被裁掉。
  const scoped = scopeTeam(team, 'attention')
  const orphan = Object.values(scoped.team.tasks).filter(
    (task) => task.assignee !== undefined && scoped.team.agents[task.assignee] === undefined,
  )
  assert.deepEqual(orphan, [], '★ 不许出现"任务挂在不存在的成员上"')
})

test('★ 两种名册形状都认：数组（快照）与对象（名册文件）结果一致', () => {
  const asArray = makeTeam()
  const asObject = {
    leadId: asArray.leadId,
    agents: Object.fromEntries(asArray.agents.map((agent) => [agent.id, agent])),
    tasks: Object.fromEntries(asArray.tasks.map((task) => [task.id, task])),
  }
  const fromArray = scopeTeam(asArray, 'running')
  const fromObject = scopeTeam(asObject, 'running')
  assert.deepEqual(Object.keys(fromArray.team.agents).sort(), Object.keys(fromObject.team.agents).sort())
  assert.deepEqual(Object.keys(fromArray.team.tasks).sort(), Object.keys(fromObject.team.tasks).sort())
})

// ---------------------------------------------------------------------------
// 计数与说明
// ---------------------------------------------------------------------------

test('★ viewCounts：每个视角的计数（按钮上标数字，不用点进去就知道有没有东西看）', () => {
  const counts = viewCounts(makeTeam())
  assert.equal(counts.all, 4)
  assert.equal(counts.running, 1, '只有 k_1 真的在跑（k_3 是 blocked，归「需处理」）')
  assert.equal(counts.pending, 1)
  assert.equal(counts.attention, 1)
  assert.equal(counts.members, 0, '只看成员时没有任务节点')
})

test('★ viewCounts：计数不能因为当前视角变化而变（它读的是原始名册）', () => {
  const team = makeTeam()
  const scoped = scopeTeam(team, 'attention').team
  // 用户切到 attention 之后，按钮上的计数仍应基于**全量**名册。
  assert.equal(viewCounts(team).running, 1)
  assert.equal(viewCounts(team).all, 4)
  assert.equal(viewCounts(scoped).all, 1, '（而裁过的名册自然只剩 1 条 —— 用来证明两者确实不同）')
})

test('★ scopeNote：被筛掉多少必须说出来（否则用户以为"就这么多"）', () => {
  const t = (key, vars) => `${key}:${vars?.tasks ?? ''}/${vars?.agents ?? ''}`
  const note = scopeNote({
    viewId: 'attention',
    kept: { agents: 2, tasks: 1 },
    total: { agents: 3, tasks: 4 },
    t,
  })
  assert.match(note, /graph\.view\.hidden/u, '走 locale 键，不写死中文')
  assert.match(note, /3\/1/u, 'tasks 的差值（4 − 1 = 3）与 agents 的差值（3 − 2 = 1）')
})

test('scopeNote：all 视角不说明（全都在图里）', () => {
  const note = scopeNote({ viewId: 'all', kept: { agents: 1, tasks: 1 }, total: { agents: 1, tasks: 1 }, t: (key) => key })
  assert.equal(note, '')
})

// ---------------------------------------------------------------------------
// 折叠
// ---------------------------------------------------------------------------

test('★ 折叠「成员」层：成员节点消失，任务层连带折叠（任务到处悬空就没法画）', () => {
  const graph = buildGraph({ team: makeTeam(), collapsed: ['member'] })
  const kinds = graph.nodes.map((node) => node.kind)
  assert.equal(kinds.includes('member'), false, '★ 成员层被收起')
  assert.equal(kinds.includes('task'), false, '★ 连带收起任务层')
  assert.equal(kinds.includes('lead'), true, 'Lead 永远在')
  assert.deepEqual(graph.collapsed, { member: true, task: true })
})

test('★ 折叠「任务」层：只留 Lead + 成员（这才是"看队里有谁"）', () => {
  const graph = buildGraph({ team: makeTeam(), collapsed: ['task'] })
  const kinds = graph.nodes.map((node) => node.kind)
  assert.equal(kinds.includes('task'), false)
  assert.equal(kinds.includes('member'), true)
  assert.equal(kinds.includes('lead'), true)
  assert.deepEqual(graph.collapsed, { member: false, task: true })
})

test('★ 折叠受理数组、Set 与**普通对象**（React state 传的就是对象）', () => {
  const fromArray = buildGraph({ team: makeTeam(), collapsed: ['task'] })
  const fromSet = buildGraph({ team: makeTeam(), collapsed: new Set(['task']) })
  // ★ 普通对象：真机上 `setGraphCollapsed` 维护的就是 `{ task: true }`。
  //   第一版判据先看 `isRecord`，于是普通对象落进 `raw.has(...)` —— `{}` 没有 `has`，
  //   直接 TypeError，整个面板崩在按钮 onClick 里。
  const fromObject = buildGraph({ team: makeTeam(), collapsed: { task: true } })
  assert.equal(fromSet.nodes.length, fromArray.nodes.length)
  assert.deepEqual(fromSet.collapsed, fromArray.collapsed)
  assert.deepEqual(fromObject.collapsed, fromArray.collapsed)
  assert.equal(fromObject.nodes.length, fromArray.nodes.length)
  // 空对象 = 什么都不折（这是最常见的一次渲染）。
  assert.deepEqual(buildGraph({ team: makeTeam(), collapsed: {} }).collapsed, { member: false, task: false })
})

test('★ 折叠之后**不再画**指向不存在节点的边（悬空线比不画更糟）', () => {
  const graph = buildGraph({ team: makeTeam(), collapsed: ['member'] })
  const ids = new Set(graph.nodes.map((node) => node.id))
  for (const edge of graph.edges) {
    assert.ok(ids.has(edge.from) && ids.has(edge.to), `边的两端都要在图里：${edge.id}`)
  }
})

test('★ 折叠不传时一切照旧（默认全展开）', () => {
  const graph = buildGraph({ team: makeTeam() })
  assert.deepEqual(graph.collapsed, { member: false, task: false })
  assert.ok(graph.nodes.some((node) => node.kind === 'task'))
})

test('★ keepAgent / keepTask 单独可用（判据与 scopeTeam 同源）', () => {
  const running = { id: 'k', state: 'running' }
  assert.equal(keepTask(running, 'all'), true)
  assert.equal(keepTask(running, 'running'), true)
  assert.equal(keepTask(running, 'pending'), false)
  assert.equal(keepAgent({ id: 'a' }, [running], 'running', {}), true)
  assert.equal(keepAgent({ id: 'a' }, [], 'running', {}), false)
})
