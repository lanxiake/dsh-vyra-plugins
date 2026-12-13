import { test } from 'node:test'
import assert from 'node:assert/strict'

import { collectIdleCandidates, releaseIdleSessions } from '../lib/idle-release.js'

/**
 * 释放的**执行**部分（判定部分是 `idle-sessions.test.mjs`）。
 *
 * ## 这里钉的唯一要紧事：顺序
 *
 * 「先 dispose，再清名册」。反过来会出现一个**两条会话同时在跑**的窗口：
 * 名册说"没有会话" → 下一次派活新开一条 → 旧会话还在宿主里跑着。
 *
 * 所以最要紧的两条用例是：
 * - dispose 失败 → 名册**一个字都不许改**；
 * - dispose 成功、名册写失败 → 必须如实报 `roster-not-cleared`，不能假装成功。
 */

const TEAM = 't_00000001'
const AGENT = 'a_00000002'
const TASK_SESSION = 'agent-team-task-k_00000001'

/** 一个只有名册的 rt 替身。 */
function makeRt({ tasks = {}, agents = {}, handles = {} } = {}) {
  const team = { agents, tasks }
  const disposed = []
  return {
    team,
    disposed,
    mutateTeam: async (teamId, fn) => {
      assert.equal(teamId, TEAM)
      fn(team)
    },
    agents: {
      get: (sessionId) => handles[sessionId] ?? null,
    },
    __markDisposed: (id) => disposed.push(id),
  }
}

/** 一个会被记录 dispose 的句柄。 */
function handle(rt, id) {
  return {
    agent: { id },
    dispose: async () => {
      rt.__markDisposed(id)
    },
  }
}

test('★ 正常释放：先 dispose、再清名册（任务还在，只是没有会话了）', async () => {
  const rt = makeRt({
    tasks: { k_1: { id: 'k_1', assignee: AGENT, status: 'completed', sessionId: TASK_SESSION } },
    agents: { [AGENT]: { id: AGENT, sessionId: 'agent-team-t_1-a_2' } },
    handles: { [TASK_SESSION]: null },
  })
  rt.agents.get = () => handle(rt, TASK_SESSION)

  const out = await releaseIdleSessions({ rt, teamId: TEAM, sessions: [{ sessionId: TASK_SESSION }] })
  assert.deepEqual(out.released, [TASK_SESSION])
  assert.deepEqual(out.failed, [])
  assert.deepEqual(rt.disposed, [TASK_SESSION], '★ dispose 真的被调了')
  assert.equal(rt.team.tasks.k_1.sessionId, null, '★ 名册里那条任务不再指着它')
  assert.equal(rt.team.tasks.k_1.status, 'completed', '★ 任务本身还在（历史不能删）')
  assert.equal(rt.team.agents[AGENT].sessionId, 'agent-team-t_1-a_2', '★ 前台会话不受影响')
})

test('★ dispose 抛错 → 名册**一个字节都不改**，如实报失败', async () => {
  const rt = makeRt({
    tasks: { k_1: { id: 'k_1', assignee: AGENT, status: 'completed', sessionId: TASK_SESSION } },
  })
  rt.agents.get = () => ({ dispose: async () => { throw new Error('busy') } })

  const out = await releaseIdleSessions({ rt, teamId: TEAM, sessions: [{ sessionId: TASK_SESSION }] })
  assert.deepEqual(out.released, [])
  assert.equal(out.failed.length, 1)
  assert.match(out.failed[0].reason, /dispose-failed/u)
  assert.equal(rt.team.tasks.k_1.sessionId, TASK_SESSION, '★ 会话没停掉时不能先清名册（否则两条同时在跑）')
})

test('★ dispose 成功但名册写失败 → 报 roster-not-cleared，不假装成功', async () => {
  const rt = makeRt({
    tasks: { k_1: { id: 'k_1', assignee: AGENT, status: 'completed', sessionId: TASK_SESSION } },
  })
  rt.agents.get = () => handle(rt, TASK_SESSION)
  rt.mutateTeam = async () => { throw new Error('read-only window') }

  const out = await releaseIdleSessions({ rt, teamId: TEAM, sessions: [{ sessionId: TASK_SESSION }] })
  assert.deepEqual(out.released, [], '★ 清不掉名册就不算释放成功')
  assert.equal(out.failed[0].reason, 'roster-not-cleared')
  assert.deepEqual(rt.disposed, [TASK_SESSION], 'dispose 这一步确实做了')
})

test('★ 句柄已经不在（宿主重建过）→ 只清名册，也算释放', async () => {
  const rt = makeRt({
    tasks: { k_1: { id: 'k_1', assignee: AGENT, status: 'completed', sessionId: TASK_SESSION } },
    handles: { [TASK_SESSION]: null },
  })
  const out = await releaseIdleSessions({ rt, teamId: TEAM, sessions: [{ sessionId: TASK_SESSION }] })
  assert.deepEqual(out.released, [TASK_SESSION])
  assert.equal(rt.team.tasks.k_1.sessionId, null)
})

test('★ 没有 dispose 方法的句柄 → 不收（报了 no-dispose，名册不动）', async () => {
  const rt = makeRt({
    tasks: { k_1: { id: 'k_1', assignee: AGENT, status: 'completed', sessionId: TASK_SESSION } },
  })
  rt.agents.get = () => ({ agent: { id: TASK_SESSION } })
  const out = await releaseIdleSessions({ rt, teamId: TEAM, sessions: [{ sessionId: TASK_SESSION }] })
  assert.deepEqual(out.released, [])
  assert.equal(out.failed[0].reason, 'no-dispose')
  assert.equal(rt.team.tasks.k_1.sessionId, TASK_SESSION)
})

test('空列表 / 畸形输入不抛错', async () => {
  const rt = makeRt()
  assert.deepEqual(await releaseIdleSessions({ rt, teamId: TEAM, sessions: [] }), { released: [], failed: [] })
  assert.deepEqual(await releaseIdleSessions({ rt, teamId: TEAM, sessions: null }), { released: [], failed: [] })
  assert.deepEqual(await releaseIdleSessions({ rt, teamId: TEAM, sessions: [null, 42, {}] }), { released: [], failed: [] })
})

// ---------------------------------------------------------------------------
// collectIdleCandidates
// ---------------------------------------------------------------------------

test('★ 收集：只收任务会话；名册里那条活的任务带 openWork', async () => {
  const rt = makeRt({
    tasks: {
      k_done: { id: 'k_done', assignee: AGENT, status: 'completed', sessionId: 'agent-team-task-k_done', updatedAt: 1000 },
      k_live: { id: 'k_live', assignee: AGENT, status: 'in_progress', sessionId: 'agent-team-task-k_live', updatedAt: 1000 },
      k_chat: { id: 'k_chat', assignee: AGENT, status: 'completed', sessionId: 'agent-team-t_1-a_2', updatedAt: 1000 },
    },
    agents: { [AGENT]: { id: AGENT, sessionId: 'agent-team-t_1-a_2' } },
  })
  const out = await collectIdleCandidates({ rt, teamId: TEAM, team: rt.team })
  const byId = Object.fromEntries(out.map((item) => [item.sessionId, item]))
  assert.ok(byId['agent-team-task-k_done'] !== undefined)
  assert.equal(byId['agent-team-task-k_done'].openWork, false)
  assert.equal(byId['agent-team-task-k_live'].openWork, true, '★ 还在跑的活要标 openWork')
  assert.equal(byId['agent-team-t_1-a_2'], undefined, '★ 主对话不进候选')
})

test('★ 收集：成员被 blocked / paused 时如实标上（判据会因此不释放）', async () => {
  const rt = makeRt({
    tasks: { k_1: { id: 'k_1', assignee: AGENT, status: 'completed', sessionId: TASK_SESSION, updatedAt: 1 } },
    agents: { [AGENT]: { id: AGENT, blocked: { reason: 'need key', at: 1 } } },
  })
  const out = await collectIdleCandidates({ rt, teamId: TEAM, team: rt.team })
  assert.equal(out.length, 1)
  assert.equal(out[0].blockedMember, true)
})

test('收集：账本里还开着的 work 会把 lastActiveAt 抬高、并标 openWork', async () => {
  const rt = makeRt({
    tasks: {
      k_1: {
        id: 'k_1',
        assignee: AGENT,
        status: 'completed',
        sessionId: TASK_SESSION,
        updatedAt: 1000,
        outgoing: { workId: 'w_1' },
      },
    },
  })
  rt.db = async () => ({
    listOpenWorks: async () => [{ id: 'w_1', status: 'running', updatedAt: 9000 }],
  })
  const out = await collectIdleCandidates({ rt, teamId: TEAM, team: rt.team })
  assert.equal(out[0].openWork, true, '★ 账上还在跑 → 绝不收')
  assert.equal(out[0].lastActiveAt, 9000, '★ 最后动静取账本那一个（更晚）')
})

test('收集：畸形名册不抛错', async () => {
  const rt = makeRt()
  assert.deepEqual(await collectIdleCandidates({ rt, teamId: TEAM, team: null }), [])
  assert.deepEqual(await collectIdleCandidates({ rt, teamId: TEAM, team: { tasks: null, agents: null } }), [])
})
