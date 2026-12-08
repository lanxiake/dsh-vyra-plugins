import { test } from 'node:test'
import assert from 'node:assert/strict'

import { graphView, renderGraph } from '../lib/client/graph-view.js'
import { VIEW_IDS } from '../lib/client/bot-first.js'
import { VIEW_ICONS } from '../lib/client/icons.js'

/**
 * 关系图的**渲染层**（P1 / 设计 §10.2）。
 *
 * 布局在 `client-graph.test.mjs` 里钉。这一份钉的是"画出来的东西"：SVG 真的建了、
 * 三种边各自带类名、图例齐全、能点的节点才挂 onClick、溢出说得出话。
 *
 * 用一个最小的 `h` 替身 —— 它只记录 tag / props / children，不做 DOM。
 */

/** 最小的 `h`：返回 `{ tag, props, children }`，便于递归断言。 */
function makeH() {
  const h = (tag, props = {}, children) => ({
    tag,
    props: props ?? {},
    children: children === undefined ? [] : (Array.isArray(children) ? children : [children]).flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false),
  })
  return h
}

/** 递归收集某类 tag。 */
function collect(node, tag, out = []) {
  if (node === null || typeof node !== 'object') return out
  if (node.tag === tag) out.push(node)
  for (const child of node.children ?? []) collect(child, tag, out)
  return out
}

const t = (key, vars) => (vars === undefined ? key : `${key}:${JSON.stringify(vars)}`)

const TEAM = 't_00000001'
const LEAD = 'a_00000001'
const ALICE = 'a_00000002'

function makeTeam() {
  return {
    leadId: LEAD,
    agents: [
      { id: LEAD, name: 'Lead', sessionId: 's_lead' },
      { id: ALICE, name: 'Alice', role: '开发', sessionId: 's_alice' },
    ],
    tasks: [
      { id: 'k_1', subject: '改接口', state: 'completed', status: 'completed', assignee: ALICE, dispatchedBy: LEAD, depth: 0, sessionId: 's_t1' },
      { id: 'k_2', subject: '写测试', state: 'pending', status: 'pending', assignee: ALICE, dispatchedBy: LEAD, dependencies: ['k_1'], depth: 1 },
    ],
  }
}

test('★ 画出一张 SVG：节点数 = 成员 + 任务，路径数 = 边', () => {
  const h = makeH()
  const node = renderGraph(h, { team: makeTeam(), t })
  const svgs = collect(node, 'svg')
  assert.equal(svgs.length, 1, '恰好一个 <svg>')
  assert.equal(svgs[0].props.viewBox !== undefined, true, '带 viewBox（否则缩放会裁掉）')

  const groups = collect(node, 'g')
  // 2 个成员 + 2 个任务 = 4 个 <g> 节点（边是 <path>，不是 <g>）。
  assert.equal(groups.length, 4)
  const paths = collect(node, 'path')
  assert.ok(paths.length >= 2, `至少该有派活/依赖/汇报三条边中的两条，实际 ${paths.length}`)
  for (const path of paths) {
    assert.match(path.props.d, /^M[\d.]+,[\d.]+ C/u, '边是三次贝塞尔，不是直折线')
    assert.match(path.props.className, /^at-edge--/u)
  }
})

test('★ 三种边各自带自己的类名（能着色、能对图例）', () => {
  const h = makeH()
  const node = renderGraph(h, { team: makeTeam(), t })
  const classes = collect(node, 'path').map((path) => path.props.className)
  assert.ok(classes.includes('at-edge--dispatch'), '派活边')
  assert.ok(classes.includes('at-edge--dependency'), '依赖边')
  assert.ok(classes.includes('at-edge--report'), '汇报边（k_1 已完成）')
})

test('★ 图例三种齐全，且文案走 locale（不是写死中文）', () => {
  const h = makeH()
  const node = renderGraph(h, { team: makeTeam(), t })
  const legend = collect(node, 'div').find((div) => div.props.className === 'at-glegend')
  assert.ok(legend !== undefined, '有图例容器')
  const labels = legend.children.map((span) => span.children?.[1]?.children?.[0] ?? '')
  assert.deepEqual(labels, ['graph.edge.dispatch', 'graph.edge.dependency', 'graph.edge.report'])
})

test('★ 可点的节点挂 onClick，不可点的不挂（不假装能跳）', () => {
  const h = makeH()
  const opened = []
  const node = renderGraph(h, { team: makeTeam(), t, onOpenSession: (id) => opened.push(id) })
  const clickable = collect(node, 'g').filter((g) => typeof g.props.onClick === 'function')
  assert.ok(clickable.length > 0, '有会话的节点应当可点')
  // 点第一个可点节点 → 回调拿到会话 id。
  clickable[0].props.onClick()
  assert.equal(opened.length, 1)
  assert.equal(typeof opened[0], 'string')

  // 没有会话的成员节点不挂 onClick。
  const noSession = makeTeam()
  noSession.agents = [{ id: LEAD, name: 'Lead', sessionId: null }]
  noSession.tasks = []
  const bare = renderGraph(h, { team: noSession, t, onOpenSession: () => {} })
  const bareClickable = collect(bare, 'g').filter((g) => typeof g.props.onClick === 'function')
  assert.equal(bareClickable.length, 0, '★ 没有会话就不该可点')
})

test('★ 空名册：给一句话，不画空 SVG', () => {
  const h = makeH()
  const node = renderGraph(h, { team: { leadId: LEAD, agents: [], tasks: [] }, t })
  assert.equal(collect(node, 'svg').length, 0, '空的时候不画图')
  assert.equal(graphView({ team: { agents: [], tasks: [] }, t }).empty, true)
})

test('★ 溢出会说出来（否则用户以为图里就是全部）', () => {
  const agents = [{ id: LEAD, name: 'Lead' }]
  for (let i = 0; i < 40; i += 1) agents.push({ id: `a_x${i}`, name: `M${i}` })
  const h = makeH()
  const node = renderGraph(h, { team: { leadId: LEAD, agents, tasks: [] }, t })
  const note = collect(node, 'span').find((span) => span.props.className === 'at-graphnote')
  assert.ok(note !== undefined, '要有溢出提示')
  assert.match(String(note.children[0]), /graph\.overflow\.members/u)
})

test('graph 是注册过的视图，且有图标', () => {
  assert.ok(VIEW_IDS.includes('graph'), '★ VIEW_IDS 里要有 graph')
  assert.equal(typeof VIEW_ICONS.graph, 'function', '★ 侧栏要有图标（否则那一行会缺一块）')
})

test('★ 链路：快照的成员字段叫 `agents`，不是 `members`（读错就一个节点都画不出来）', async () => {
  // ⚠️ 这是**链路**用例，不是渲染用例。`buildGraph` / `renderGraph` 自己的用例直接喂一份
  //    `{agents:[...]}`，所以永远绿；而装配层曾经按 `snapshot.snap.members` 取成员 ——
  //    那个字段只存在于 `plan` 里，于是真机上关系图**一个成员节点都画不出来**，而且不报错。
  //
  //    这里从"快照模块自己的字段名"出发钉住它。快照一旦改名，这条会红。
  const { readFile } = await import('node:fs/promises')
  const source = await readFile(new URL('../lib/snapshot.js', import.meta.url), 'utf8')
  assert.match(source, /^\s{4}agents: members,$/mu, '★ 快照的成员字段必须叫 agents')
})

test('★ 链路：`leadId` 必须下发（没有它关系图没法把 Lead 放中间）', async () => {
  const { readFile } = await import('node:fs/promises')
  const source = await readFile(new URL('../lib/snapshot.js', import.meta.url), 'utf8')
  assert.match(source, /leadId: typeof team\.leadId === 'string' \? team\.leadId : null/u, '★ team.leadId 必须进快照')
})
