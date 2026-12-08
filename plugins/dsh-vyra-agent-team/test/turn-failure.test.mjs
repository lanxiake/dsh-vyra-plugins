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

import { clearMemberBlock, failOpenTasksOf, failedTurnsOf, healthyTurnOf, turnFailureOf } from '../lib/turn-failure.js'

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
  assert.deepEqual(out, [{ turn: 1, message: 'agent "x" has no provider/model', code: 'NO_ADAPTER', stack: null }])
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
  // 第三条 `stack: null`（宿主没给栈）—— 逐字段断言，别把"多了个排查字段"当成行为变化。
  assert.deepEqual(third, [{ turn: 2, message: '第二次失败', code: 'NO_ADAPTER', stack: null }])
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

test('★ 没有栈时**不写这个键**（`stack: undefined` 会让宿主的 lossless JSON 校验整条非法）', async () => {
  const rt = makeRt({ k_a: task('k_a') })
  await failOpenTasksOf(rt, { teamId: TEAM, agentId: AGENT, sessionId: SESSION, message: 'x', code: null })
  const failure = rt.team.tasks.k_a.failure
  assert.equal('stack' in failure, false, '★ 没有栈时不能出现这个键（真机踩过：undefined 会让整条工具结果非法）')
})

test('★ 有栈时落进 `failure.stack`（面板与日志都能看到"在哪炸的"）', async () => {
  const rt = makeRt({ k_a: task('k_a') })
  await failOpenTasksOf(rt, {
    teamId: TEAM, agentId: AGENT, sessionId: SESSION,
    message: "Cannot read properties of undefined (reading 'kind')", code: null,
    stack: '    at group (/app/dsh/session.js:120:9)',
  })
  assert.match(String(rt.team.tasks.k_a.failure.stack), /session\.js:120/)
})

/**
 * ★ 这条会话上的 in_progress / claimed → failed，并结算它那条 work
 */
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
  // `stack: null` = 宿主这一轮没给栈。栈只是排查用的附加信息，不是判据。
  assert.deepEqual(failure, { turn: 3, message: 'agent "x" has no provider/model', code: 'NO_ADAPTER', stack: null })
})

/**
 * ★ 宿主给的栈要留下来（真机 e2e t02 抖动逼出来的）。
 *
 * 那一轮 `failure.message` 是 `Cannot read properties of undefined (reading 'kind')`
 * —— 只知道结果、不知道位置。本插件里所有 `.kind` 读点都有 `isRecord` 护栏，光看代码
 * 推不出来是谁读的；而宿主的 `reason.error` 里一直带着 `stack`，丢掉它等于把唯一的
 * 证据扔了。
 */
test('★ 宿主给了 stack 就留下来（message 说不了"在哪炸的"，栈能）', () => {
  const stack = [
    'TypeError: Cannot read properties of undefined (reading \'kind\')',
    '    at group (/app/dsh/session.js:120:9)',
    '    at next (/app/dsh/run.js:44:5)',
  ].join('\n')
  const failure = turnFailureOf({
    type: 'turn/end',
    seq: 9,
    data: { turn: 1, reason: { kind: 'error', error: { message: 'boom', code: null, stack } } },
  })
  assert.ok(failure !== null)
  assert.match(String(failure.stack), /session\.js:120/, '★ 调用帧要在（那是唯一能定位的东西）')
  // 第一行 `Error: message` 不重复留（它已经单独存在 `failure.message` 里）。
  assert.doesNotMatch(String(failure.stack), /^TypeError:/u, '错误标题行不重复')
})

test('★ 栈太长只留前几行（不撑大名册、不刷屏日志）', () => {
  const frames = Array.from({ length: 40 }, (_, i) => `    at f${i} (/app/x.js:${i}:1)`)
  const failure = turnFailureOf({
    type: 'turn/end',
    seq: 9,
    data: { turn: 1, reason: { kind: 'error', error: { message: 'boom', stack: ['Error: boom', ...frames].join('\n') } } },
  })
  const lines = String(failure.stack).split('\n')
  assert.equal(lines.length, 8, `最多 8 行，实际 ${lines.length}`)
  assert.match(lines[0], /f0/, '留的是**最早**的帧（最靠近出错点）')
})

test('★ turnFailureOf：正常结束 / 用户中止 / 别的事件类型都不算失败', () => {
  for (const kind of ['stop', 'tool-calls', 'aborted']) {
    assert.equal(turnFailureOf({ type: 'turn/end', seq: 1, data: { turn: 1, reason: { kind } } }), null, kind)
  }
  assert.equal(turnFailureOf({ type: 'step/end', seq: 1, data: {} }), null)
  assert.equal(turnFailureOf({ type: 'turn/end', seq: 1, data: { reason: { kind: 'error' } } })?.message, '模型这一轮报错退出（宿主没有给出原因）')
  for (const bad of [null, undefined, 42, 'x', []]) assert.equal(turnFailureOf(bad), null)
})

// ---------------------------------------------------------------------------
// P2 / §12.1 失败分类 → 成员状态
// ---------------------------------------------------------------------------

test('★ “没配模型”的报错 → 成员被标 blocked（不是死了，是待修）', async () => {
  const rt = makeRt({ k_a: task('k_a') })
  const outcome = await failOpenTasksOf(rt, {
    teamId: TEAM, agentId: AGENT, sessionId: SESSION,
    message: 'agent "x" has no provider/model', code: 'NO_ADAPTER',
  })
  assert.deepEqual(outcome.failed, ['k_a'])
  assert.equal(outcome.verdict.class, 'needs-user')
  assert.equal(outcome.memberBlocked, true, '★ 这类错要标阻塞')
  const record = rt.team.agents[AGENT]
  assert.ok(record.blocked !== undefined && record.blocked !== null, '★ blocked 标记要落盘')
  assert.match(record.blocked.reason, /用户|设置/u, '原因要能告诉人去哪修')
  assert.equal(rt.team.tasks.k_a.status, 'failed')
  assert.equal(rt.team.tasks.k_a.failure.code, 'needs-user', '★ 任务上也要带上分类')
  assert.equal(rt.team.tasks.k_a.failure.failureClass, 'needs-user')
})

test('★ 限流 / 超时 → 只让这一轮失败，**绝不锁成员**', async () => {
  const rt = makeRt({ k_a: task('k_a') })
  const outcome = await failOpenTasksOf(rt, {
    teamId: TEAM, agentId: AGENT, sessionId: SESSION,
    message: 'Rate limit exceeded, please retry', code: '429',
  })
  assert.deepEqual(outcome.failed, ['k_a'])
  assert.equal(outcome.verdict.class, 'transient')
  assert.equal(outcome.memberBlocked, false, '★ 限流不能把成员锁上')
  const record = rt.team.agents[AGENT]
  assert.equal(record.blocked, undefined, '★ 不该有 blocked')
  assert.equal(rt.team.tasks.k_a.failure.code, 'transient')
})

test('★ 跑飞（连续错步）→ 标 paused，但**不**阻塞', async () => {
  const rt = makeRt({ k_a: task('k_a') })
  const outcome = await failOpenTasksOf(rt, {
    teamId: TEAM, agentId: AGENT, sessionId: SESSION,
    message: 'Maximum number of steps exceeded', code: null,
  })
  assert.equal(outcome.verdict.class, 'runaway')
  assert.equal(outcome.memberPaused, true)
  assert.equal(outcome.memberBlocked, false)
  const record = rt.team.agents[AGENT]
  assert.ok(record.paused !== undefined && record.paused !== null, '★ paused 标记要落盘')
  assert.equal(record.blocked, undefined, 'paused 不是 blocked：它不是用户没配东西')
})

test('★ 认不出来的报错 → 什么标记都不加（不该因为认不出就惩罚一个正常成员）', async () => {
  const rt = makeRt({ k_a: task('k_a') })
  const outcome = await failOpenTasksOf(rt, {
    teamId: TEAM, agentId: AGENT, sessionId: SESSION,
    message: 'TypeError: cannot read properties of undefined', code: null,
  })
  assert.equal(outcome.verdict.class, 'unknown')
  assert.equal(outcome.memberBlocked, false)
  assert.equal(outcome.memberPaused, false)
  const record = rt.team.agents[AGENT]
  assert.equal(record.blocked, undefined)
  assert.equal(record.paused, undefined)
})

test('★ 自愈：一轮正常结束 → blocked / paused 都被清掉', async () => {
  const rt = makeRt({ k_a: task('k_a', { status: 'completed' }) })
  rt.team.agents[AGENT] = {
    id: AGENT,
    blocked: { reason: '需要填 key', at: 1 },
    paused: { reason: '跑飞', at: 2 },
  }
  const cleared = await clearMemberBlock(rt, { teamId: TEAM, agentId: AGENT })
  assert.equal(cleared, 'blocked+paused')
  assert.equal(rt.team.agents[AGENT].blocked, undefined, '★ 修好了就该自己解开')
  assert.equal(rt.team.agents[AGENT].paused, undefined)
})

test('clearMemberBlock：没有标记时什么都不做（返 null）', async () => {
  const rt = makeRt({ k_a: task('k_a') })
  assert.equal(await clearMemberBlock(rt, { teamId: TEAM, agentId: AGENT }), null)
  assert.equal(await clearMemberBlock(rt, { teamId: TEAM, agentId: 'a_nobody' }), null)
  assert.equal(await clearMemberBlock(rt, null), null)
})

test('★ healthyTurnOf：只有 stop / tool-calls 算“正常跑完”', () => {
  assert.equal(healthyTurnOf(turnEnd(1, 'stop')), true)
  assert.equal(healthyTurnOf(turnEnd(1, 'tool-calls')), true)
  assert.equal(healthyTurnOf(turnEnd(1, 'error')), false, '★ 报错结束不算证据')
  assert.equal(healthyTurnOf(turnEnd(1, 'aborted')), false, '用户中断不算跑完')
  assert.equal(healthyTurnOf(null), false)
  assert.equal(healthyTurnOf({ type: 'turn/end' }), false)
})
