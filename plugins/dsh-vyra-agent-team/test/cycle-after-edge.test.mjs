import { test } from 'node:test'
import assert from 'node:assert/strict'

import { wouldCycle } from '../lib/tasks.js'

/**
 * 「**加**这条边会不会成环」 vs 「图里现在有没有环」。
 *
 * 这是 `e2e-multi-task` 长期红的真因，而且它被读了两遍才看清：
 *
 * `wouldCycle(team, from, to)` 问的是「从 `from` 出发的链上有没有 `to`」。它把**同一对
 * 成员的已有边**也算进去了：`Lead → Worker` 派过一次之后，Worker 名下那条任务写着
 * `dispatchedBy: Lead`，于是从 `Lead` 出发走一步就撞上 `Worker` —— 而明明加的正是这条边。
 *
 * 于是「同一个 Lead 连派 3 条给同一个 Worker」在第 3 次被判 `cycle`（第 1、2 次派完目标就
 * 忙了，名额闸在判环之前挡住，所以走不到这里 —— 这解释了为什么单槽时代看不出来）。
 *
 * `scheduler.js` 的 `cycleAfterAddingEdge` 修的就是这一条：先把与"这一条新边**完全相同**"
 * 的已有边剔掉再问，因为重复添加同一条边不改变任何可达性，**不可能**因此新造出环。
 *
 * 这里把那个纯逻辑按同一条判据重写一遍钉住，并钉住它的反例（真环仍然必须检出）。
 */

const TEAM = 't_0000abcd'
const LEAD = 'a_00000001'
const ALICE = 'a_00000002'
const BOB = 'a_00000003'
const CAROL = 'a_00000004'

/** 造一条任务记录：`from` 派给 `assignee`。 */
function edge(id, from, assignee, extra = {}) {
  return { id, assignee, dispatchedBy: from, status: 'pending', ...extra }
}

/** `scheduler.js` 的 `cycleAfterAddingEdge` 的同一条判据（纯逻辑，无 IO）。 */
function cycleAfterAddingEdge(team, task, fromAgentId, toAgentId) {
  const tasks = team?.tasks ?? {}
  const without = {}
  for (const [id, item] of Object.entries(tasks)) {
    if (id === task?.id) continue
    if (item?.assignee === toAgentId && item?.dispatchedBy === fromAgentId) continue
    without[id] = item
  }
  return wouldCycle({ ...team, tasks: without }, fromAgentId, toAgentId)
}

test('★ 同一对成员连派第二次：不是环（重复边不改变可达性）', () => {
  const team = { tasks: { k_1: edge('k_1', LEAD, BOB, { status: 'in_progress' }) } }
  const second = { id: 'k_2' }
  // 原始 wouldCycle 会答 true（那是这个 bug 的现场）。
  assert.equal(wouldCycle(team, LEAD, BOB), true, '前置：裸判据确实会误判成环')
  assert.equal(cycleAfterAddingEdge(team, second, LEAD, BOB), false, '★ 加第二条同向边不该是环')
})

test('★ 连派第三次也一样：两条已有同向边都剔掉', () => {
  const team = {
    tasks: {
      k_1: edge('k_1', LEAD, BOB, { status: 'in_progress' }),
      k_2: edge('k_2', LEAD, BOB, { status: 'in_progress' }),
    },
  }
  assert.equal(cycleAfterAddingEdge(team, { id: 'k_3' }, LEAD, BOB), false, '★ 第 3 条仍不该是环')
})

test('★ 真环仍然必须检出：Alice→Bob 之后 Bob→Alice 是环', () => {
  const team = { tasks: { k_1: edge('k_1', ALICE, BOB, { status: 'in_progress' }) } }
  // 这次我要派 BOB → ALICE。剔掉的只是「BOB 派给 ALICE」的边（没有），
  // `ALICE → BOB` 那条仍在图里，所以从 BOB 出发能走回 ALICE。
  assert.equal(cycleAfterAddingEdge(team, { id: 'k_2' }, BOB, ALICE), true, '★ 反向回派必须拦住')
})

test('★ 三节点环仍然必须检出：A→B、B→C 之后 C→A 是环', () => {
  const team = {
    tasks: {
      k_1: edge('k_1', ALICE, BOB, { status: 'in_progress' }),
      k_2: edge('k_2', BOB, CAROL, { status: 'in_progress' }),
    },
  }
  assert.equal(cycleAfterAddingEdge(team, { id: 'k_3' }, CAROL, ALICE), true, '★ 三节点闭合要拦住')
})

test('★ 剔掉自己那条：同一条任务重派不会被自己的边判成环', () => {
  const team = { tasks: { k_1: edge('k_1', LEAD, BOB, { status: 'claimed' }) } }
  // 重派 k_1 自己给 BOB：它的边已经写在自己身上了。
  assert.equal(cycleAfterAddingEdge(team, { id: 'k_1' }, LEAD, BOB), false, '★ 自己的边不算环')
})

test('★ 不该误伤：不同的人派给同一目标不是环', () => {
  const team = { tasks: { k_1: edge('k_1', LEAD, CAROL, { status: 'in_progress' }) } }
  assert.equal(cycleAfterAddingEdge(team, { id: 'k_2' }, ALICE, CAROL), false, '★ 另一条入边不构成环')
})

test('空团队 / 畸形输入：说"不成环"而不是抛错', () => {
  assert.equal(cycleAfterAddingEdge({ tasks: {} }, { id: 'k_1' }, LEAD, BOB), false)
  assert.equal(cycleAfterAddingEdge(null, { id: 'k_1' }, LEAD, BOB), false)
  assert.equal(cycleAfterAddingEdge({ tasks: null }, null, LEAD, BOB), false)
})
