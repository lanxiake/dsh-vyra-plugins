/**
 * 活体状态（`lib/members/presence.js`，规格 §6.1 / §7.3）的行为测试。
 *
 * 这个模块答的是**调度器唯一的唤醒依据**："这个 Agent 现在到底在不在跑"。它答错的两种
 * 方式都会让调度器彻底错掉 —— 把"不知道"答成"空闲" → 重复派活（Review Focus #3：两个
 * idle 边同时到达同一个 Agent，只能派一单）；把"空闲"答成"忙或不知道" → **永远不派活**。
 *
 * `'unknown'` 底下有五种工况，它们对"能不能叫醒"的答案不一样，所以本文件分两段：
 *
 * - **事实段**：`activityOf` / `activityDetailOf` 只回答三值与来路，逐条钉边界；
 * - **判定段**：`mayWake` 是唯一的硬币，逐 reason 钉"放行 / 拦下"，并与 `dispatchBlocker`
 *   交叉验证（两者必须是同一个答案的两种说法）。
 *
 * 全部用例只驱动产品导出，**没有任何一处重写被测逻辑**：假 `agents` 只记录调用，不做判定；
 * 测试里也没有第二份 `reason → mayWake` 的表（那是 `WAKE_BLOCKED_REASONS` 的职责）。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  ACTIVITY,
  HOST_AGENT_STATUS,
  activityDetailOf,
  activityOf,
  dispatchBlocker,
  isAvailable,
  isWorking,
  mayWake,
} from '../lib/members/presence.js'
import { assertTeamShape, emptyTeam, newAgent } from '../lib/state/team.js'

/**
 * 假的 `ctx.agents`：`value` 是 `get` 的返回值，也可以是一个**函数**（用来就地抛错）。
 * `calls` 记录每一次真正到达宿主的 `get` 调用 —— 用来断言"输入不合法时问都不问"。
 */
function fakeAgents(value, { exposeGet = true } = {}) {
  const calls = []
  const get = (id) => {
    calls.push(id)
    if (typeof value === 'function') return value(id)
    return value
  }
  return {
    calls,
    service: exposeGet ? { get } : {},
  }
}

/** 宿主 `Agent` 的一个最小替身：这个模块只读 `status`。 */
const agentWith = status => ({ id: 's1', status })

/** 规格 §3.2 的一条成员记录（名册写出来的形状；`stopping` 恒为 `false`）。 */
const member = (extra = {}) => ({ id: 'a_00000001', name: 'Alice', stopping: false, ...extra })

/** 取一次"来路"，是最常用的前置步骤。 */
const detailFor = (live, sessionId = 's1') => activityDetailOf(fakeAgents(live).service, sessionId)

// ---------------------------------------------------------------------------
// 事实段 · Step 1 的六条（任务书原文）
// ---------------------------------------------------------------------------

test('Step1 running → working', () => {
  const agents = fakeAgents(agentWith('running'))
  assert.equal(activityOf(agents.service, 's1'), ACTIVITY.WORKING)
  assert.deepEqual(agents.calls, ['s1'], '要按 sessionId 去问活体注册表')
})

test('Step1 idle → idle', () => {
  assert.equal(activityOf(fakeAgents(agentWith('idle')).service, 's1'), ACTIVITY.IDLE)
})

test('Step1 服务缺失 → unknown', () => {
  assert.equal(activityOf(undefined, 's1'), ACTIVITY.UNKNOWN)
  assert.equal(activityOf(null, 's1'), ACTIVITY.UNKNOWN)
})

test('Step1 会话不在了（get 返回 undefined / null）→ unknown', () => {
  assert.equal(activityOf(fakeAgents(undefined).service, 's1'), ACTIVITY.UNKNOWN)
  assert.equal(activityOf(fakeAgents(null).service, 's1'), ACTIVITY.UNKNOWN)
})

test('Step1 mayWake：任务书的四条（`isAvailable` 已改名，旧名是 deprecated 别名）', () => {
  assert.equal(mayWake(member(), detailFor(undefined)), true, 'live === undefined 也算可用（冷恢复）')
  assert.equal(mayWake(member(), detailFor(agentWith('idle'))), true)
  assert.equal(mayWake(member(), detailFor(agentWith('running'))), false)
  assert.equal(mayWake(member({ stopping: true }), detailFor(agentWith('idle'))), false)
  // 旧名必须给出同一个答案（它只是别名，不是第二套逻辑）
  assert.equal(isAvailable(member(), detailFor(undefined)), true)
  assert.equal(isAvailable(member(), detailFor(agentWith('running'))), false)
})

test('Step1 六条合起来：产品代码在真实输入上真的产出三个不同的值', () => {
  // **不拿常量表自比**：这五个输入走产品代码，断言产出的值集合恰为三值。若 `activityOf`
  // 把 `'unknown'` 折叠成 `'idle'`，集合就只剩两个，这条立刻红（审查 M-3）。
  const produced = [
    agentWith('running'), // working
    agentWith('idle'), // idle
    undefined, // unknown（absent）
    {}, // unknown（no-registry）
    agentWith('stopping'), // unknown（unknown-status）
  ].map(live => activityOf(fakeAgents(live).service, 's1'))
  assert.deepEqual(new Set(produced), new Set([ACTIVITY.WORKING, ACTIVITY.IDLE, ACTIVITY.UNKNOWN]))
  // 判定端把这三个值分成两档，划分依据是**来路**而不是值本身：absent 可派、no-registry
  // 与 unknown-status 不可派。若这里退化成"unknown 一律可派"，最后一档就会变红。
  const wake = [
    agentWith('running'),
    agentWith('idle'),
    undefined,
    {},
    agentWith('stopping'),
  ].map(live => mayWake(member(), activityDetailOf(fakeAgents(live).service, 's1')))
  assert.deepEqual(wake, [false, true, true, false, false])
})

// ---------------------------------------------------------------------------
// 事实段 · 第 2 条：查询失败 ≠ 会话不在了
// ---------------------------------------------------------------------------

test('agents.get 抛错 → unknown（不是"会话不在"，也不能把异常抛给调度器）', () => {
  const agents = fakeAgents(() => { throw new Error('registry is closing') })
  assert.doesNotThrow(() => activityOf(agents.service, 's1'), '调用方是事件泵里的回调，不许让一次查询把泵打崩')
  assert.equal(activityOf(agents.service, 's1'), ACTIVITY.UNKNOWN)
  assert.deepEqual(agents.calls, ['s1', 's1'], '确实去问了两次（不是短路成 unknown）')
})

test('agents.get 抛一个非 Error 的值也照样归成 unknown', () => {
  assert.equal(activityOf(fakeAgents(() => { throw 'boom' }).service, 's1'), ACTIVITY.UNKNOWN)
  assert.equal(activityOf(fakeAgents(() => { throw undefined }).service, 's1'), ACTIVITY.UNKNOWN)
})

test('抛错和"会话不在"的返回值相同，但**来路**必须分得开', () => {
  const thrown = detailFor(() => { throw new Error('x') })
  const absent = detailFor(undefined)
  assert.equal(thrown.activity, absent.activity, '两者对 UI 都是"没有活体"')
  assert.notEqual(thrown.reason, absent.reason, '"没问成"与"确实不在"不许被合并（断言端也不许）')
  assert.equal(thrown.reason, 'query-failed')
  assert.equal(absent.reason, 'absent')
})

// ---------------------------------------------------------------------------
// 事实段 · 第 3 条：服务对象在，但形状不对
// ---------------------------------------------------------------------------

test('agents 服务存在但没有 get 方法 → unknown', () => {
  assert.equal(activityOf({}, 's1'), ACTIVITY.UNKNOWN)
  assert.equal(activityOf({ list: () => [] }, 's1'), ACTIVITY.UNKNOWN)
})

test('agents.get 不是函数（脏装配）→ unknown，且不会因此抛错', () => {
  // 真实实现若直接 `agents.get(id)` 而不先查形状，这里会是 TypeError（用例变红）。
  assert.equal(activityOf({ get: 'not-a-function' }, 's1'), ACTIVITY.UNKNOWN)
  assert.equal(activityOf({ get: 42 }, 's1'), ACTIVITY.UNKNOWN)
  assert.equal(activityOf({ get: null }, 's1'), ACTIVITY.UNKNOWN)
})

// ---------------------------------------------------------------------------
// 事实段 · 第 4 条：输入不合法 → 根本不去问宿主
// ---------------------------------------------------------------------------

test('sessionId 为空 / undefined / 非字符串 → unknown，且**一次都不调用 get**', () => {
  const bad = ['', '   ', '  \t\n ', undefined, null, 42, 0, true, {}, [], () => {}, Symbol('s1'), 10n]
  for (const sessionId of bad) {
    const agents = fakeAgents(agentWith('running'))
    assert.equal(
      activityOf(agents.service, sessionId),
      ACTIVITY.UNKNOWN,
      `sessionId=${String(sessionId)} 应该是 unknown`,
    )
    assert.deepEqual(
      agents.calls,
      [],
      `sessionId=${String(sessionId)} 不该拿去问宿主（会污染注册表的查询日志、也让"服务缺失"与"参数不对"混在一起）`,
    )
  }
})

test('合法的 sessionId 原样传给宿主（不 trim、不改写）', () => {
  const agents = fakeAgents(agentWith('idle'))
  activityOf(agents.service, ' sess-1 ')
  assert.deepEqual(agents.calls, [' sess-1 '])
})

// ---------------------------------------------------------------------------
// 事实段 · 第 5 条：宿主未来新增的 status 值不许落进 idle
// ---------------------------------------------------------------------------

test('未知 status 一律 unknown —— 尤其不许落进 idle（Review Focus #3 的入口）', () => {
  const future = ['stopping', 'error', 'paused', 'starting', 'cancelled', 'disposed', 'waiting', 'RUNNING', 'Idle', ' idle']
  for (const status of future) {
    // 每次新建一个假服务：断言的是"这一次查询"的回答，不是上一次的残留。
    const answer = activityOf(fakeAgents(agentWith(status)).service, 's1')
    assert.equal(answer, ACTIVITY.UNKNOWN, `status=${status} 必须归 unknown：落进 idle 会让调度器以为它空闲而重复派活`)
    assert.notEqual(answer, ACTIVITY.IDLE, `status=${status} 落在了 idle`)
    assert.notEqual(answer, ACTIVITY.WORKING, `status=${status} 落在了 working`)
  }
})

test('status 缺失或不是字符串 → unknown（不是 idle）', () => {
  // 第一项是"活体对象上根本没有 status 字段"（老宿主 / 替身），其余是"有，但形状不对"。
  const lives = [
    { id: 's1' },
    { id: 's1', status: undefined },
    { id: 's1', status: null },
    { id: 's1', status: 42 },
    { id: 's1', status: {} },
    { id: 's1', status: [] },
    { id: 's1', status: true },
  ]
  for (const live of lives) {
    assert.equal(
      activityOf(fakeAgents(live).service, 's1'),
      ACTIVITY.UNKNOWN,
      `status=${String(live.status)} 应该是 unknown`,
    )
  }
})

test('活体交回来的不是对象（字符串 / 数字 / true）→ unknown', () => {
  for (const live of ['running', 1, true, 0, '']) {
    assert.equal(activityOf(fakeAgents(live).service, 's1'), ACTIVITY.UNKNOWN, `live=${String(live)}`)
  }
})

test('HOST_AGENT_STATUS 是本版转录，不是真相源：表里每个值产品代码都必须认', () => {
  // 这条**不是**自比：它断言"我们写进常量表的每个值，产品代码都必须能映射"，是两张表
  // 之间的一致性（审查重点 5 的建议）。它**不**能发现宿主新增第三个值 —— 那要靠 Task 0
  // 的 T-5 探针在宿主升级后重跑（模块 JSDoc 已写明这一点）。
  assert.deepEqual([...HOST_AGENT_STATUS].sort(), ['idle', 'running'], '本版转录的字面量')
  for (const status of HOST_AGENT_STATUS) {
    const answer = activityOf(fakeAgents(agentWith(status)).service, 's1')
    assert.notEqual(answer, ACTIVITY.UNKNOWN, `HOST_AGENT_STATUS 说 ${status} 认得，但产品代码不认`)
  }
})

test('维护期也是 idle：宿主 runMaintenance 期间 status 就是 idle（已知边界，不是本模块能消除的）', () => {
  // 模块**不能**识别 maintenance（宿主没有第三种 status），所以这里钉住"它确实被答成 idle"，
  // 让这条边界是**写在测试里的事实**，而不是读者脑子里的假设。调度器若要区分，得自己看
  // `agent.phase`（宿主内部状态）或在投递失败后回滚 —— 那是 Task 14 的事。
  const maintenanceAgent = { id: 's1', status: 'idle', phase: { kind: 'maintenance' } }
  assert.equal(activityOf(fakeAgents(maintenanceAgent).service, 's1'), ACTIVITY.IDLE)
})

// ---------------------------------------------------------------------------
// 判定段 · mayWake 的判定矩阵（逐 reason）
// ---------------------------------------------------------------------------

/**
 * 每一种来路 → 能不能叫醒。行名就是 `reason` 本身（不是描述文字）：矩阵要断言"我们真的走到了
 * 那一行"，所以行名必须与产品返回的 `reason` 逐字可比。
 *
 * 这张表是**判定契约**，不是实现：产品侧的判决在 `WAKE_BLOCKED_REASONS` 里（一份），这里写的
 * 是"我们希望它是什么"。它红了只有两种可能：产品逻辑变了，或这份契约该变。
 */
const WAKE_MATRIX = [
  ['working', agentWith('running'), false],
  ['idle', agentWith('idle'), true],
  ['absent', undefined, true],
  ['unknown-status', agentWith('stopping'), false],
  ['query-failed', () => { throw new Error('x') }, false],
  ['no-service', Symbol.for('no-service'), false],
  // `no-registry` 用**像服务、但少一个 get** 的形状（真实宿主的 AgentRegistry 有 get/list/
  // create/…，它"没有 get"时不会长成 `{}`），而不是空对象。
  ['no-registry', Symbol.for('no-registry'), false],
  ['no-registry', Symbol.for('no-registry-noncallable-get'), false],
  ['bad-session-id', Symbol.for('bad-session-id'), false],
]

/** 把矩阵里的一行翻译成"一个假服务 + 一个 sessionId"。 */
function scenario(live) {
  if (live === Symbol.for('no-service')) return { agents: undefined, sessionId: 's1' }
  if (live === Symbol.for('no-registry')) return { agents: { list: () => [] }, sessionId: 's1' }
  if (live === Symbol.for('no-registry-noncallable-get')) return { agents: { get: 'x' }, sessionId: 's1' }
  // sessionId 在这里**合法**：这一档测的是"成员还没物化"，不是"服务缺失"（矩阵另外两行管那个）。
  if (live === Symbol.for('bad-session-id')) return { agents: fakeAgents(agentWith('idle')).service, sessionId: null }
  return { agents: fakeAgents(live).service, sessionId: 's1' }
}

test('mayWake 判定矩阵：每种来路都对，且 dispatchBlocker 与它一致', () => {
  for (const [reason, live, expectWake] of WAKE_MATRIX) {
    const { agents, sessionId } = scenario(live)
    const detail = activityDetailOf(agents, sessionId)
    // reason 是这张矩阵的行名 —— 先确认我们真的走到了那一行（否则下面的断言测的是别的东西）。
    assert.equal(detail.reason, reason, `实际来路是 ${detail.reason}`)
    // 冷进程里的成员（`stopping: false`）：
    assert.equal(mayWake(member(), detail), expectWake, `${reason}: mayWake`)
    // 被标记为 stopping 的成员一律不能叫醒，不论活体怎么说：
    assert.equal(mayWake(member({ stopping: true }), detail), false, `${reason}: mayWake + stopping:true`)
    // 两种说法必须是同一个答案（`dispatchBlocker === null` ⟺ `mayWake`）。
    assert.equal(dispatchBlocker(member(), detail) === null, expectWake, `${reason}: dispatchBlocker`)
  }
})

test('**query-failed 不许当成可派**（审查 I-1：这是重复派活的入口）', () => {
  const detail = detailFor(() => { throw new Error('registry closing') })
  assert.equal(detail.reason, 'query-failed')
  assert.equal(detail.activity, ACTIVITY.UNKNOWN)
  assert.equal(mayWake(member(), detail), false, '注册表抽风时，它手上那个 agent 很可能正跑着')
  assert.match(dispatchBlocker(member(), detail), /registry closing/, '要把原始错误说出来')
})

test('**unknown-status 不许当成可派**（宿主加第三个值的真实形态）', () => {
  for (const status of ['stopping', 'error', 'paused']) {
    const detail = detailFor(agentWith(status))
    assert.equal(mayWake(member(), detail), false, `status=${status} 不该被叫醒`)
    assert.match(dispatchBlocker(member(), detail), /stopping|error|paused/, '要说清宿主给了什么')
  }
})

test('**no-service 不许叫醒**（宿主重装 agents 时，那些 Agent 很可能正跑着）', () => {
  // `ctx.get('agents')` 为 undefined 不只是装配早期：`AgentRegistry extends Service` 挂在
  // 提供者 fiber 上，fiber 重启/配置更新窗口里 `ctx.get()` 返回 undefined（cordis
  // reflect.ts:251-256 只认 ACTIVE 提供者）。那时问不了任何东西。
  const detail = activityDetailOf(undefined, 's1')
  assert.equal(detail.reason, 'no-service')
  assert.equal(mayWake(member(), detail), false, '读不到活体 ≠ 没有 turn driver')
  assert.match(dispatchBlocker(member(), detail), /agents 服务/)
})

test('**absent 才是冷恢复通道**：服务在、会话不在 → 可派（规格 §6.1 的 live === undefined）', () => {
  // 冷启动走的是这一档，不是 no-service：`agents` 服务是装着的，只是 `get()` 返回 undefined。
  const detail = activityDetailOf(fakeAgents(undefined).service, 's1')
  assert.equal(detail.reason, 'absent')
  assert.equal(mayWake(member(), detail), true, '冷进程里没有驻留 Agent 的成员仍可被派单')
})

test('**no-registry 不许叫醒**（形状漂移会让每一次 idle 边都投一单，且没有证据能停住它）', () => {
  for (const [label, service] of [['只有 list 的服务', { list: () => [] }], ['get 不可调用', { get: 'x' }]]) {
    const detail = activityDetailOf(service, 's1')
    assert.equal(detail.reason, 'no-registry', label)
    assert.equal(mayWake(member(), detail), false, label)
    assert.match(dispatchBlocker(member(), detail), /get\(\)/, label)
  }
})

// ---------------------------------------------------------------------------
// 判定段 · mayWake 的第二半：成员记录上的 stopping
// ---------------------------------------------------------------------------

test('mayWake：stopping 为 undefined / null / 0 / \'\' / \'false\' 与 `[AT]` 一致，算**可**用', () => {
  // 判定是 `flag !== true`。注意：`stopping` 是 `AGENT_KEYS` 的必需字段，`assertTeamShape`
  // 要求它是布尔（`state/team.js:257 / :348`），`newAgent` 写 `false`（`:428`）—— 所以在
  // **名册这条路径上** `undefined` 不可达。这些输入测的是防御面：手写 JSON、替身、以及
  // 将来形状放宽后的样子；`!== true` 与规格 §6.1 / `[AT] scheduler.js:109` 逐字一致。
  const idle = detailFor(agentWith('idle'))
  for (const record of [{}, { stopping: undefined }, { stopping: null }, { stopping: 0 }, { stopping: '' }, { stopping: 'false' }]) {
    assert.equal(mayWake(record, idle), true, `stopping=${String(record.stopping)} 应当可用`)
  }
})

test('mayWake：只有明确的 stopping:true 才拦下，三个 activity 都一样', () => {
  for (const live of [agentWith('running'), agentWith('idle'), undefined]) {
    const detail = detailFor(live)
    assert.equal(mayWake(member({ stopping: true }), detail), false, `stopping:true 拦下 ${detail.reason}`)
    // 同一来路、只把 stopping 从 true 改成 false：判定必须回到"只看来路"的答案。
    assert.equal(mayWake(member({ stopping: false }), detail), mayWake(member(), detail), `stopping:false 不该改变 ${detail.reason} 的结论`)
  }
})

test('mayWake 拦下的每个旁路标记都必须真的被名册要求（行为断言，不是常量自比）', () => {
  // 这条防的是"本模块多认了一个 `state/team.js` 不要求、因此名册写不进来（或迁移时被丢掉）
  // 的标记"。它**不**断言"我们写下的数组等于 ['stopping']"（那种自比什么都防不住），而是
  // 让**另一个模块**的校验函数回答：把标记从一条合法成员记录上删掉，`assertTeamShape` 必须
  // 拒绝；把它换成非布尔，也必须拒绝。用一个假标记做对照，证明这条判据不是无脑通过。
  const team = emptyTeam({ id: 't_00000001', name: 'T', leadId: 'a_00000001', workspaceId: 'w' })
  team.agents = { a_00000001: newAgent({ id: 'a_00000001', name: 'Alice' }) }
  assert.doesNotThrow(() => assertTeamShape(team), '这条成员记录本身必须合法')

  const missing = { ...team, agents: { a_00000001: { ...team.agents.a_00000001 } } }
  delete missing.agents.a_00000001.stopping
  assert.throws(() => assertTeamShape(missing), /stopping/, 'stopping 缺了，名册必须拒绝写入')

  const notBoolean = { ...team, agents: { a_00000001: { ...team.agents.a_00000001, stopping: 'false' } } }
  assert.throws(() => assertTeamShape(notBoolean), /stopping/, 'stopping 不是布尔，名册必须拒绝写入')

  // 对照：本模块**不认**的假标记既拦不住派单，也不被名册要求 —— 两边都不知道它。
  const idle = detailFor(agentWith('idle'))
  assert.equal(mayWake({ stopping: false, draining: true }, idle), true, 'mayWake 只认 stopping，不认臆造的标记')
})

test('mayWake：被拦截时 dispatchBlocker 说得出是哪一条', () => {
  assert.match(dispatchBlocker(member({ stopping: true }), detailFor(agentWith('idle'))), /stopping/)
  assert.match(dispatchBlocker(member(), detailFor(agentWith('running'))), /turn driver/)
  assert.match(dispatchBlocker(member(), detailFor(agentWith('nope'))), /nope/)
  assert.equal(dispatchBlocker(member(), detailFor(agentWith('idle'))), null, '能叫醒时没有理由')
  assert.equal(dispatchBlocker(member(), detailFor(undefined)), null)
})

// ---------------------------------------------------------------------------
// 判定段 · 调用约定：detail 必须是 activityDetailOf 的结果
// ---------------------------------------------------------------------------

test('mayWake 只接受 activityDetailOf 的结果：其余形状一律 false（不抛，就是不派）', () => {
  for (const value of [undefined, null, 0, '', [], 'idle ', {}, { reason: 1 }, { reason: '' }]) {
    assert.equal(mayWake(member(), value), false, `detail=${String(value)}`)
  }
})

test('**isAvailable 收到旧签名的字符串会抛 TypeError**（"你调错了" ≠ "它现在不该派"）', () => {
  // 这是行为变更，不是收紧：旧实现下 isAvailable(m, 'unknown') 是 true（冷恢复通道开着）。
  // 若这里返回 false，一个签名写错的调用点会被读成"这个成员现在不该派活"，然后没人去查签名。
  for (const legacy of [ACTIVITY.WORKING, ACTIVITY.IDLE, ACTIVITY.UNKNOWN]) {
    assert.throws(
      () => isAvailable(member(), legacy),
      (error) => error instanceof TypeError && /mayWake/.test(error.message) && /activityDetailOf/.test(error.message),
      `isAvailable(member(), ${legacy}) 必须抛 TypeError 并指向 mayWake`,
    )
  }
  // 新签名照常工作（别名不是废的）。
  assert.equal(isAvailable(member(), detailFor(agentWith('idle'))), true)
  assert.equal(isAvailable(member(), detailFor(agentWith('running'))), false)
  // 非字符串的坏输入仍走 mayWake 的"不派"，不抛 —— 只有**旧签名**才值得炸掉。
  assert.equal(isAvailable(member()), false)
  assert.equal(isAvailable(member(), undefined), false)
})

test('mayWake：成员记录不是对象时不可叫醒、也不抛（回滚路径可能拿着已消失的成员）', () => {
  const idle = detailFor(agentWith('idle'))
  for (const agent of [undefined, null, 'agent', 0, false]) {
    assert.doesNotThrow(() => mayWake(agent, idle), '一次 TypeError 会把调度器的回滚吞掉')
    assert.equal(mayWake(agent, idle), false, `agent=${String(agent)}`)
  }
})

test('mayWake 与 isWorking 不重叠：unknown 不是"在跑"', () => {
  assert.equal(isWorking(ACTIVITY.WORKING), true)
  assert.equal(isWorking(ACTIVITY.IDLE), false)
  assert.equal(isWorking(ACTIVITY.UNKNOWN), false, 'unknown 不是"在跑"，别拿它当已占用')
  assert.equal(isWorking(undefined), false)
  // 判"在跑"用 isWorking，判"能不能叫醒"用 mayWake：两者对 idle / absent 的答案相反。
  assert.equal(isWorking(detailFor(agentWith('idle')).activity), false)
  assert.equal(mayWake(member(), detailFor(agentWith('idle'))), true)
})

// ---------------------------------------------------------------------------
// 来路表 · 五种 unknown 各分得开
// ---------------------------------------------------------------------------

test('分支顺序：服务读不到时，即使 sessionId 也不合法，报的是服务而不是"参数不对"', () => {
  // 两个问题同时成立时（整台宿主的 agents 在重装 + 这个成员还没物化），真正值得报的是前者：
  // 那是全局故障；后者只是"还没物化"这一帧的常态。反过来报 bad-session-id 会让人一路查错方向。
  for (const sessionId of [undefined, null, '', '   ', 42]) {
    assert.equal(activityDetailOf(undefined, sessionId).reason, 'no-service', `服务缺失 + sessionId=${String(sessionId)}`)
    assert.equal(activityDetailOf({ list: () => [] }, sessionId).reason, 'no-registry', `服务无 get + sessionId=${String(sessionId)}`)
  }
  // 反过来：服务可读、只是 sessionId 不合法 → 仍然是 bad-session-id，且**不去问宿主**。
  const agents = fakeAgents(agentWith('idle'))
  assert.equal(activityDetailOf(agents.service, null).reason, 'bad-session-id', '名册里 sessionId: null 的那些成员走这一档')
  assert.deepEqual(agents.calls, [], '没有会话就别去探注册表')
})

test('activityDetailOf：五种 unknown 各有各的 reason，两个 known 值的 reason 就是它自己', () => {
  const cases = [
    [undefined, 's1', 'no-service（服务缺失）', { activity: 'unknown', reason: 'no-service' }, undefined],
    [{}, 's1', 'no-registry（服务在但没有 get）', { activity: 'unknown', reason: 'no-registry' }, undefined],
    [fakeAgents(agentWith('running')).service, '  ', 'bad-session-id（输入不合法）', { activity: 'unknown', reason: 'bad-session-id' }, undefined],
    [fakeAgents(undefined).service, 's1', 'absent（查到了，但没有这条会话）', { activity: 'unknown', reason: 'absent' }, undefined],
    [fakeAgents(() => { throw new Error('registry closing') }).service, 's1', 'query-failed（没问成）', { activity: 'unknown', reason: 'query-failed' }, Error],
    [fakeAgents(agentWith('stopping')).service, 's1', 'unknown-status（宿主给的值我们不认识）', { activity: 'unknown', reason: 'unknown-status' }, undefined],
    [fakeAgents(agentWith('running')).service, 's1', 'working', { activity: 'working', reason: 'working' }, undefined],
    [fakeAgents(agentWith('idle')).service, 's1', 'idle', { activity: 'idle', reason: 'idle' }, undefined],
  ]
  for (const [agents, sessionId, label, expected, errorKind] of cases) {
    const detail = activityDetailOf(agents, sessionId)
    assert.equal(detail.activity, expected.activity, `${label} 的 activity`)
    assert.equal(detail.reason, expected.reason, `${label} 的 reason`)
    if (errorKind !== undefined) assert.ok(detail.error instanceof errorKind, `${label} 必须把原始错误交出来`)
  }
  // `'absent'` 与 `'query-failed'` 的区别就在这条断言里：两者都是 unknown，但来路不同。
  assert.notEqual(
    activityDetailOf(fakeAgents(null).service, 's1').reason,
    activityDetailOf(fakeAgents(() => { throw new Error('x') }).service, 's1').reason,
    '"会话不在"与"没问成"不许被合并成同一个 reason',
  )
})

test('activityDetailOf：未知 status 会把那个值原样交出来（排障要能看见宿主给了什么）', () => {
  const detail = activityDetailOf(fakeAgents(agentWith('stopping')).service, 's1')
  assert.equal(detail.status, 'stopping')
})

test('`get` 以别的方式调用（剪断 this 也不炸）', () => {
  // 宿主 `ctx.agents.get` 是原型方法，直接解构出来调用会丢 `this`。假服务里 `get` 依赖 `this`，
  // 用来确认实现是 `get.call(agents, id)` 而不是裸 `get(id)`。
  // 注意：这条区分的是 **activity**（`working` vs `unknown`），不是 `reason`（审查 M-4）。
  const service = {
    seen: [],
    get(id) {
      this.seen.push(id)
      return { id, status: 'idle' }
    },
  }
  assert.equal(activityOf(service, 's1'), 'idle')
  assert.deepEqual(service.seen, ['s1'])
})

test('`agents` 是函数（Cordis 的 `Service.get` 之类可调用对象）也算服务存在', () => {
  // 宿主服务在 Cordis 里是供 `ctx.get(name)` 取的对象。形状判断若写死成"必须是 `{}` 这种对象"，
  // 一个可调用的服务会被当成"服务缺失"而走冷恢复 —— 看上去只是多建了一条会话，实际是
  // 把"性能问题"伪装成"正常降级"。所以只认两条：有 `get` 就行。
  const callable = Object.assign(() => undefined, { get: (id) => ({ id, status: 'running' }) })
  assert.equal(activityOf(callable, 's1'), ACTIVITY.WORKING)
})

test('activityOf 的返回**永远**是三值之一（表驱动全输入空间）', () => {
  const services = [
    undefined, null, {}, { get: 'x' }, { get: () => undefined }, { get: () => null },
    { get: () => ({ status: 'running' }) }, { get: () => ({ status: 'idle' }) },
    { get: () => ({ status: 'stopping' }) }, { get: () => ({}) },
    { get: () => { throw new Error('x') } }, { get: () => { throw undefined } },
    { get: () => 'running' }, { get: () => [] }, Object.assign(() => {}, { get: () => ({ status: 'idle' }) }),
  ]
  const ids = ['s1', '', ' ', undefined, null, 0, false, {}, []]
  const legal = new Set([ACTIVITY.WORKING, ACTIVITY.IDLE, ACTIVITY.UNKNOWN])
  for (const service of services) {
    for (const id of ids) {
      const answer = activityOf(service, id)
      assert.ok(legal.has(answer), `服务=${String(service)} id=${String(id)} 给出了三值之外：${String(answer)}`)
      // 同一对输入，判定端不许抛错（调度器在每一个 idle 边都会调它）。
      const detail = activityDetailOf(service, id)
      assert.doesNotThrow(() => mayWake(member(), detail))
      assert.equal(typeof mayWake(member(), detail), 'boolean')
    }
  }
})

// ---------------------------------------------------------------------------
// 不会误导下一个消费者的那几条
// ---------------------------------------------------------------------------

test('mayWake 对同一对输入连问五次答案不变（不做缓存）', () => {
  const detail = detailFor(agentWith('idle'))
  const answers = Array.from({ length: 5 }, () => mayWake(member(), detail))
  assert.deepEqual(answers, [true, true, true, true, true])
})
