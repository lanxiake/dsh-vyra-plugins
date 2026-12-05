/**
 * 「进行中的任务失败了要自己停止并报错」：`lib/turn-failure.js` 的两段。
 *
 * ## 为什么这两段要单独钉
 *
 * 真机踩到的现象是"发消息没反应"：Bot 的模型不存在 → 宿主回
 * `turn/end { reason: { kind: 'error', message: 'agent "…" has no provider/model' } }`
 * → 任务永远 `in_progress`、work 永远 `running` → 那个 Bot 的并发名额永久占住。
 *
 * 这段逻辑在真宿主里只能事后看见结果，看不见"哪些 should-NOT 发生"：
 * - 正常结束（`stop` / `tool-calls`）**不许**把任务判失败；
 * - 用户主动中止（`aborted`）**不许**判失败（那是"停"，不是"错"）；
 * - 同一条 `turn/end` 被推很多遍（宿主每次都推完整快照）**只处理一次**；
 * - 另一条会话上的任务**不许**被这条会话的错误带走。
 *
 * 这些都是纯判断，所以在这里钉死。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { failOpenTasksOf, failedTurnsOf, turnFailureOf } from '../lib/turn-failure.js'

const TEAM = 't_00000001'
const AGENT = 'a_00000001'
const SESSION = 'agent-team-1-2'

/** 一条 `turn/end`。`kind` 默认 `error`（这是本模块唯一关心的一类）。 */
function turnEnd(seq, kind = 'error', message = 'agent "x" has no provider/model', turn = 1) {
  return {
    type: 'turn/end',
    seq,
    data: { turn, reason: kind === 'error' ? { kind, error: { message, code: 'NO_ADAPTER' } } : { kind } },
  }
}

/** 一条与轮次无关的事件（必须被忽略）。 */
const noise = (seq) => ({ type: 'assistant/chunk', seq, data: { text: '…' } })

const payloadOf = (log) => ({ surfaceManager: { log } })

// ---------------------------------------------------------------------------
// failedTurnsOf：从 session/event 里挑出"报错结束"的那几轮
// ---------------------------------------------------------------------------

test('★ 只认 turn/end 且 reason.kind=error；带出 message 与 code', () => {
  const seen = new Map()
  const out = failedTurnsOf(payloadOf([noise(1), turnEnd(2)]), seen, SESSION)
  assert.deepEqual(out, [{ turn: 1, message: 'agent "x" has no provider/model', code: 'NO_ADAPTER' }])
  assert.equal(seen.get(SESSION), 2)
})

test('★ stop / tool-calls / aborted 都不算失败（用户主动停 ≠ 出错）', () => {
  const seen = new Map()
  for (const kind of ['stop', 'tool-calls', 'aborted']) {
    assert.deepEqual(failedTurnsOf(payloadOf([turnEnd(1, kind)]), seen, SESSION), [], kind)
  }
})

test('★ 同一个快照推两遍：只处理一次（按 seq 去重）', () => {
  const seen = new Map()
  const first = failedTurnsOf(payloadOf([turnEnd(5)]), seen, SESSION)
  assert.equal(first.length, 1)

  // 宿主在无事可报时也会推**完整** log：再来一次不能又收一条。
  const second = failedTurnsOf(payloadOf([turnEnd(5)]), seen, SESSION)
  assert.deepEqual(second, [])

  // 快照里同时有旧的和新的：只交新的。
  const third = failedTurnsOf(payloadOf([turnEnd(5), turnEnd(7, 'error', '第二次失败', 2)]), seen, SESSION)
  assert.deepEqual(third, [{ turn: 2, message: '第二次失败', code: 'NO_ADAPTER' }])
})

test('★ 去重按会话分开：另一个会话的同一个 seq 仍然要处理', () => {
  const seen = new Map()
  failedTurnsOf(payloadOf([turnEnd(3)]), seen, 's_a')
  const other = failedTurnsOf(payloadOf([turnEnd(3)]), seen, 's_b')
  assert.equal(other.length, 1, 'seq 是每个会话各自的')
})

test('★ 宿主没给 message：给一句能读的兜底，而不是空字符串', () => {
  const seen = new Map()
  const out = failedTurnsOf(payloadOf([{ type: 'turn/end', seq: 1, data: { turn: 1, reason: { kind: 'error' } } }]), seen, SESSION)
  assert.equal(out.length, 1)
  assert.match(out[0].message, /报错退出/u)
  assert.equal(out[0].code, null)
})

test('★ 丑陋输入不抛：没有 log / 不是数组 / 条目不是对象', () => {
  for (const payload of [undefined, null, {}, { surfaceManager: {} }, { surfaceManager: { log: 'x' } }, { log: [null, 42, []] }]) {
    assert.doesNotThrow(() => failedTurnsOf(payload, new Map(), SESSION))
  }
  // `payload.log` 这条退路（实测有些载荷把它放在顶层）。
  const seen = new Map()
  assert.equal(failedTurnsOf({ log: [turnEnd(1)] }, seen, SESSION).length, 1)
})

// ---------------------------------------------------------------------------
// failOpenTasksOf：把这条会话上的开放任务判失败
// ---------------------------------------------------------------------------

/**
 * 一个最小 rt：名册是内存对象，`mutateTeam` 直接改它；账本记下 `settleWork` 的调用。
 */
function makeRt(tasks, works = {}) {
  const team = { agents: { [AGENT]: { id: AGENT } }, tasks }
  const settled = []
  return {
    team,
    settled,
    mutateTeam: async (teamId, fn) => {
      assert.equal(teamId, TEAM)
      fn(team)
    },
    db: async () => ({
      getWork: async (id) => works[id] ?? null,
      settleWork: async (id, patch) => {
        settled.push([id, patch])
      },
    }),
  }
}

/** 一条任务；默认是这条会话上的 `in_progress`。 */
function task(id, patch = {}) {
  return {
    id,
    assignee: AGENT,
    status: 'in_progress',
    sessionId: SESSION,
    attemptId: 'k_1',
    outgoing: { workId: `w_${id}` },
    ...patch,
  }
}

test('★ 这条会话上的 in_progress / claimed → failed，并结算它那条 work', async () => {
  const rt = makeRt({
    k_a: task('k_a'),
    k_b: task('k_b', { status: 'claimed' }),
    k_c: task('k_c', { status: 'pending' }),
  })
  const out = await failOpenTasksOf(rt, { teamId: TEAM, agentId: AGENT, sessionId: SESSION, message: '模型没配', code: 'NO_ADAPTER' })

  assert.deepEqual(out.failed.sort(), ['k_a', 'k_b'])
  assert.equal(rt.team.tasks.k_a.status, 'failed')
  assert.equal(rt.team.tasks.k_a.failure.code, 'turn-error')
  assert.equal(rt.team.tasks.k_a.failure.message, '模型没配')
  assert.equal(rt.team.tasks.k_a.failure.hostCode, 'NO_ADAPTER')
  assert.equal(rt.team.tasks.k_a.attemptId, null, '清掉令牌：迟到的 team_update 会被判 stale')
  assert.equal(rt.team.tasks.k_c.status, 'pending', '还没派出去的任务不动')

  assert.deepEqual(rt.settled.map(([id]) => id).sort(), ['w_k_a', 'w_k_b'])
  for (const [, patch] of rt.settled) assert.equal(patch.status, 'failed')
})

test('★ 别的会话上的任务不动（同一成员可能同时有另一条会话在正常跑）', async () => {
  const rt = makeRt({
    mine: task('mine'),
    theirs: task('theirs', { sessionId: 'agent-team-9-9' }),
  })
  const out = await failOpenTasksOf(rt, { teamId: TEAM, agentId: AGENT, sessionId: SESSION, message: 'x', code: null })
  assert.deepEqual(out.failed, ['mine'])
  assert.equal(rt.team.tasks.theirs.status, 'in_progress')
})

test('★ 没记会话的老任务也收（派了但没写 sessionId 的半截态）', async () => {
  const rt = makeRt({ legacy: task('legacy', { sessionId: null }) })
  const out = await failOpenTasksOf(rt, { teamId: TEAM, agentId: AGENT, sessionId: SESSION, message: 'x', code: null })
  assert.deepEqual(out.failed, ['legacy'])
})

test('★ 别的成员的任务不动', async () => {
  const rt = makeRt({ other: task('other', { assignee: 'a_00000002' }) })
  const out = await failOpenTasksOf(rt, { teamId: TEAM, agentId: AGENT, sessionId: SESSION, message: 'x', code: null })
  assert.deepEqual(out.failed, [])
  assert.equal(rt.team.tasks.other.status, 'in_progress')
})

test('★ 已经是终态的任务不覆盖（迟到的一条失败推送不许改写结果）', async () => {
  const rt = makeRt({ done: task('done', { status: 'completed' }), failed: task('failed', { status: 'failed' }) })
  const out = await failOpenTasksOf(rt, { teamId: TEAM, agentId: AGENT, sessionId: SESSION, message: 'x', code: null })
  assert.deepEqual(out.failed, [])
  assert.equal(rt.team.tasks.done.status, 'completed')
})

test('★ 已经 failed/stopped 的 work 不再结算（重复收尾是幂等的）', async () => {
  const rt = makeRt({ k_a: task('k_a') }, { w_k_a: { id: 'w_k_a', status: 'failed' } })
  await failOpenTasksOf(rt, { teamId: TEAM, agentId: AGENT, sessionId: SESSION, message: 'x', code: null })
  assert.deepEqual(rt.settled, [])
  assert.equal(rt.team.tasks.k_a.status, 'failed')
})

test('★ mutateTeam 抛错 → 不崩，返回 skipped（调用方只记日志）', async () => {
  const rt = makeRt({})
  rt.mutateTeam = async () => {
    throw new Error('锁没了')
  }
  const out = await failOpenTasksOf(rt, { teamId: TEAM, agentId: AGENT, sessionId: SESSION, message: 'x', code: null })
  assert.deepEqual(out.failed, [])
  assert.match(out.skipped, /锁没了/u)
})

// ---------------------------------------------------------------------------
// 宿主现行的 `(session, event)` 形状：单条事件
// ---------------------------------------------------------------------------

test('★ turnFailureOf：单条 turn/end 事件（宿主 `session/event` 的真实形状）', () => {
  const failure = turnFailureOf({
    type: 'turn/end',
    seq: 42,
    data: { turn: 3, reason: { kind: 'error', error: { message: 'agent "x" has no provider/model', code: 'NO_ADAPTER' } } },
  })
  assert.deepEqual(failure, { turn: 3, message: 'agent "x" has no provider/model', code: 'NO_ADAPTER' })
})

test('★ turnFailureOf：正常结束 / 用户中止 / 别的事件类型都不算失败', () => {
  for (const kind of ['stop', 'tool-calls', 'aborted']) {
    assert.equal(turnFailureOf({ type: 'turn/end', seq: 1, data: { turn: 1, reason: { kind } } }), null, kind)
  }
  assert.equal(turnFailureOf({ type: 'step/end', seq: 1, data: {} }), null)
  assert.equal(turnFailureOf({ type: 'turn/end', seq: 1, data: { reason: { kind: 'error' } } })?.message, '模型这一轮报错退出（宿主没有给出原因）')
  for (const bad of [null, undefined, 42, 'x', []]) assert.equal(turnFailureOf(bad), null)
})
