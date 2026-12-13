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

// 2026-12-08：默认视角变成 `live`（只留没结束的），这几条用例验的是"整张图"的形状，
// 所以显式传 `viewId: 'all'`，不受默认值影响。
const ALL = { viewId: 'all' }

test('★ 画出一张 SVG：节点数 = 成员 + 任务，边数 = 路径数（不含箭头定义）', () => {
  const h = makeH()
  const node = renderGraph(h, { team: makeTeam(), t, ...ALL })
  const svgs = collect(node, 'svg')
  assert.equal(svgs.length, 1, '恰好一个 <svg>')
  assert.equal(svgs[0].props.viewBox !== undefined, true, '带 viewBox（否则缩放会裁掉）')

  const groups = collect(node, 'g')
  /**
   * 节点是 `.at-gnode--*` 那些 `<g>`。
   *
   * ⚠️ 不能直接数所有 `<g>`：2026-12-08 起每个可跳转节点内部还有一个 `.at-gjump` 的 `<g>`
   * （那个 ↗ 按钮），直接数会得到两倍。
   */
  const nodeGroups = groups.filter((group) => /(^|\s)at-gnode--/u.test(String(group.props.className ?? '')))
  // 2 个成员 + 2 个任务 = 4 个节点（边是 <path>，不是 <g>）。
  assert.equal(nodeGroups.length, 4, `节点 4 个，实际 ${nodeGroups.length}`)

  /**
   * ⚠️ 只挑**边**的 path。
   *
   * 箭头是 `marker` 里的 `<path d="M0,0 L8,4 L0,8 z">`，它也是 `<path>` —— 一把抓会把箭头
   * 当成边，于是"边必须是贝塞尔"那条断言在箭头身上失败（真机踩过）。
   * 边的判据是**类名** `at-edge--*`：那是我们给边挂的，箭头挂的是 `at-garrowhead`。
   */
  const paths = collect(node, 'path').filter((path) => /^at-edge--/u.test(String(path.props.className ?? '')))
  assert.ok(paths.length >= 2, `至少该有派活/依赖/汇报三条边中的两条，实际 ${paths.length}`)
  for (const path of paths) {
    // 汇报边是折线（`M… L… Q…`），其余是三次贝塞尔 —— 两种都是"有方向的曲线"，
    // 不再是旧版那种一条直斜线。
    assert.match(path.props.d, /^M[\d.]+,[\d.]+ /u, '边从 M 起点开始')
    assert.match(path.props.d, /[CLQ]/u, '边是曲线或折线，不是一条直线段')
    // 每条边都带箭头：没有箭头就看不出谁指向谁，而这张图的全部意义就是方向。
    assert.match(String(path.props['marker-end'] ?? ''), /^url\(#at-arrow/u, '★ 边必须带箭头')
  }
})

test('★ 三种边各自带自己的类名（能着色、能对图例）', () => {
  const h = makeH()
  const node = renderGraph(h, { team: makeTeam(), t, ...ALL })
  const classes = collect(node, 'path').map((path) => path.props.className)
  assert.ok(classes.includes('at-edge--dispatch'), '派活边')
  assert.ok(classes.includes('at-edge--dependency'), '依赖边')
  assert.ok(classes.includes('at-edge--report'), '汇报边（k_1 已完成）')
})

test('★ 图例四种齐全，且文案走 locale（不是写死中文）', () => {
  const h = makeH()
  const node = renderGraph(h, { team: makeTeam(), t, ...ALL })
  const legend = collect(node, 'div').find((div) => div.props.className === 'at-glegend')
  assert.ok(legend !== undefined, '有图例容器')
  const labels = legend.children.map((span) => span.children?.[1]?.children?.[0] ?? '')
  assert.deepEqual(labels, ['graph.edge.dispatch', 'graph.edge.assign', 'graph.edge.dependency', 'graph.edge.report'])
})

/**
 * ★ 交互（2026-12-08 按用户要求改过）：
 *
 * | 点哪里 | 发生什么 |
 * |---|---|
 * | 卡片本身 | `onSelectNode`（高亮相关连线，**不**离开这张图） |
 * | 卡片右上角的 ↗ | `onOpenSession` / `onOpenAgent`（才真的跳走） |
 *
 * 旧版整卡就是跳转，于是"想看一眼关系"和"想跳过去"抢同一个手势 —— 用户点一下就被带走了。
 */
test('★ 点卡片 = 选中（看关系），点 ↗ = 跳转；没有目标的节点不画 ↗', () => {
  const h = makeH()
  const selected = []
  const opened = []
  const node = renderGraph(h, {
    team: makeTeam(),
    t,
    selectedNodeId: null,
    onSelectNode: (id) => selected.push(id),
    onOpenSession: (id) => opened.push(id),
  })

  const cards = collect(node, 'g').filter((g) => /(^|\s)at-gnode--/u.test(String(g.props.className ?? '')))
  assert.ok(cards.length > 0, '有节点')

  // ① 点卡片 → 选中，不是跳转。
  cards[0].props.onClick()
  assert.equal(selected.length, 1, '★ 点卡片要选中')
  assert.equal(opened.length, 0, '★ 点卡片**不能**跳走（否则没法只是看一眼关系）')

  // ② 有会话的节点才有 ↗。
  const jumps = collect(node, 'g').filter((g) => String(g.props.className ?? '') === 'at-gjump')
  assert.ok(jumps.length > 0, '有会话的节点应当有 ↗ 跳转按钮')
  jumps[0].props.onClick()
  assert.equal(opened.length, 1, '★ 点 ↗ 才跳')
  assert.equal(typeof opened[0], 'string')

  // ③ 没有会话也没有任务的成员：不画 ↗（不假装能跳）。
  const noSession = makeTeam()
  noSession.agents = [{ id: LEAD, name: 'Lead', sessionId: null }]
  noSession.tasks = []
  const bare = renderGraph(h, { team: noSession, t, onSelectNode: () => {}, onOpenSession: () => {} })
  const bareJumps = collect(bare, 'g').filter((g) => String(g.props.className ?? '') === 'at-gjump')
  assert.equal(bareJumps.length, 0, '★ 不能跳就不要画 ↗')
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
  // ⚠️ 必须显式 `all`：默认视角是 `live`（只留没结束的），而这 40 个成员**没有任何任务**
  //    → 全被"手上没活"这条过滤掉，溢出提示就不会出现（第一版就是这么红的）。
  const node = renderGraph(h, { team: { leadId: LEAD, agents, tasks: [] }, t, ...ALL })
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
