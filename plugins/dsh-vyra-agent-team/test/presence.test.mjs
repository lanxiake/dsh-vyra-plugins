/**
 * 活体状态（`lib/members/presence.js`，规格 §6.1 / §7.3）的行为测试。
 *
 * 这个模块答的是**调度器唯一的唤醒依据**："这个 Agent 现在到底在不在跑"。它答错的两种
 * 方式都会让调度器彻底错掉 —— 把"不知道"答成"空闲" → 重复派活（Review Focus #3：两个
 * idle 边同时到达同一个 Agent，只能派一单）；把"空闲"答成"忙或不知道" → **永远不派活**。
 *
 * 所以这里逐条钉的是"三值各自的边界"，而不是"函数能返回三个值"：
 *
 *   - 查询失败 ≠ 会话不在了（Task 10 刚为此修过 `materialize` 的 N-2）；
 *   - 输入不合法时**不去问宿主**（不用垃圾参数探一个比我们的测试更重要的注册表）；
 *   - 宿主将来新增的 status 值**不许**落进 `idle`（那是"重复派活"的入口）。
 *
 * 全部用例只驱动产品导出（`activityOf` / `isAvailable` / `isWorking` / 常量表），**没有任何
 * 一处重写被测逻辑**：假 `agents` 只记录调用，不做判定。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  ACTIVITY,
  HOST_AGENT_STATUS,
  activityDetailOf,
  activityOf,
  isAvailable,
  isWorking,
} from '../lib/members/presence.js'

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

// ---------------------------------------------------------------------------
// Step 1 的六条（任务书原文）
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

test('Step1 isAvailable：任务书的四条', () => {
  assert.equal(isAvailable({ stopping: false }, ACTIVITY.UNKNOWN), true, 'live === undefined 也算可用')
  assert.equal(isAvailable({ stopping: false }, ACTIVITY.IDLE), true)
  assert.equal(isAvailable({ stopping: false }, ACTIVITY.WORKING), false)
  assert.equal(isAvailable({ stopping: true }, ACTIVITY.IDLE), false)
})

test('Step1 六条合起来：未知不等于空闲、也不等于忙', () => {
  // 三个值两两不同 —— 如果实现里 `unknown` 被折叠成 `idle` 或 `working`，这里就分不出来了。
  const distinct = new Set([ACTIVITY.WORKING, ACTIVITY.IDLE, ACTIVITY.UNKNOWN])
  assert.equal(distinct.size, 3)
  // 同样的输入，只有 `idle` 与"没有活体答案"能派单。
  const dispatchable = [ACTIVITY.WORKING, ACTIVITY.IDLE, ACTIVITY.UNKNOWN]
    .filter(activity => isAvailable({ stopping: false }, activity))
  assert.deepEqual(dispatchable, [ACTIVITY.IDLE, ACTIVITY.UNKNOWN])
})

// ---------------------------------------------------------------------------
// 第 2 条：查询失败 ≠ 会话不在了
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

test('抛错和"会话不在"都必须落在 unknown，且都不许把异常抛给调用方', () => {
  // 对调度器而言两者都是"没有活体证据"（→ 冷恢复通道）；这里钉的是"两条路都不炸"。
  // 实现侧把它们分成两个分支（见模块头注释），区别在**注释与可观测性**上，不在返回值上。
  const thrown = activityOf(fakeAgents(() => { throw new Error('x') }).service, 's1')
  const absent = activityOf(fakeAgents(undefined).service, 's1')
  assert.equal(thrown, ACTIVITY.UNKNOWN)
  assert.equal(absent, ACTIVITY.UNKNOWN)
})

// ---------------------------------------------------------------------------
// 第 3 条：服务对象在，但形状不对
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
// 第 4 条：输入不合法 → 根本不去问宿主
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
// 第 5 条：宿主未来新增的 status 值不许落进 idle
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

test('宿主真的只有这两个 status：映射表不许比宿主多，也不许比宿主少', () => {
  // 这不是"猜"，而是把本模块对宿主的一处**假设**钉在台面上：asar 里
  //   dsh-agent-loop/lib/index.js  get status() { return phase.kind === 'idle' || phase.kind === 'maintenance' ? 'idle' : 'running' }
  // 宿主升版时如果这条变了，这里应当变红，而不是让 unknown 悄悄变多/变少。
  assert.deepEqual([...HOST_AGENT_STATUS].sort(), ['idle', 'running'])
  // 映射表认得这两个值，除此之外一个都不认（那条表在上面的"未知 status"用例里逐值钉住）。
  assert.equal(activityOf(fakeAgents(agentWith('running')).service, 's1'), ACTIVITY.WORKING)
  assert.equal(activityOf(fakeAgents(agentWith('idle')).service, 's1'), ACTIVITY.IDLE)
})

test('维护期也是 idle：宿主 runMaintenance 期间 status 就是 idle（已知边界，不是本模块能消除的）', () => {
  // 模块**不能**识别 maintenance（宿主没有第三种 status），所以这里钉住"它确实被答成 idle"，
  // 让这条边界是**写在测试里的事实**，而不是读者脑子里的假设。调度器若要区分，得自己看
  // `agent.phase`（宿主内部状态）或在投递失败后回滚 —— 那是 Task 14 的事。
  const maintenanceAgent = { id: 's1', status: 'idle', phase: { kind: 'maintenance' } }
  assert.equal(activityOf(fakeAgents(maintenanceAgent).service, 's1'), ACTIVITY.IDLE)
})

// ---------------------------------------------------------------------------
// 第 6 条：isAvailable 的组合
// ---------------------------------------------------------------------------

test('isAvailable：unknown 可用、working 不可用（live === undefined 就是冷恢复通道）', () => {
  assert.equal(isAvailable({}, ACTIVITY.UNKNOWN), true)
  assert.equal(isAvailable({}, ACTIVITY.WORKING), false)
  assert.equal(isAvailable({}, ACTIVITY.IDLE), true)
})

test('isAvailable：stopping 为 undefined（老数据）→ 与 `[AT]` 一致，算**可**用', () => {
  // 判定是 `stopping !== true`：只有**明确**说了正在停才不可派单。
  // 理由（与 `[AT]` scheduler.js:108-113 一致）：`stopping` 是旁路布尔，老记录里没有这个
  // 字段；把"字段缺失"读成"正在停"会让一份迁移过来的团队**永远派不出活**，而且没有任何
  // 报错。反过来读成"没在停"最坏只是多投一次 —— 而多投一次由 attempt 令牌 + 信箱租约兜住。
  for (const record of [{}, { stopping: undefined }, { stopping: null }, { stopping: 0 }, { stopping: '' }, { stopping: 'false' }]) {
    assert.equal(isAvailable(record, ACTIVITY.IDLE), true, `stopping=${String(record.stopping)} 应当可用`)
    assert.equal(isAvailable(record, ACTIVITY.UNKNOWN), true, `stopping=${String(record.stopping)} 应当可用（冷恢复）`)
  }
})

test('isAvailable：stopping 恒为 false 时只剩 activity 说话', () => {
  const table = [
    [ACTIVITY.IDLE, true],
    [ACTIVITY.UNKNOWN, true],
    [ACTIVITY.WORKING, false],
  ]
  for (const [activity, expected] of table) {
    assert.equal(isAvailable({ stopping: false }, activity), expected, `activity=${activity}`)
    assert.equal(isAvailable({ stopping: true }, activity), false, `stopping=true + ${activity} 一律不可用`)
  }
})

test('isAvailable：stopping 为真值时 working/unknown/idle 都不许派单', () => {
  for (const activity of [ACTIVITY.WORKING, ACTIVITY.IDLE, ACTIVITY.UNKNOWN]) {
    assert.equal(isAvailable({ stopping: true }, activity), false, `${activity} 在 stopping 期间不可用`)
  }
})

test('isAvailable：参数不合法时保守到"不可派单"', () => {
  // 这里与"缺服务 → unknown 可派"不冲突：那一条说的是**活体证据缺失**（合法工况，冷恢复）；
  // 这一条说的是**调用错了**。一个假值 activity 说明调用方没拿到三值，此时放行等于猜。
  assert.equal(isAvailable({ stopping: false }, undefined), false)
  assert.equal(isAvailable({ stopping: false }, null), false)
  assert.equal(isAvailable({ stopping: false }, 'stopping'), false)
  assert.equal(isAvailable({ stopping: false }, 'RUNNING'), false)
  // 记录本身不是对象：连 `stopping` 都读不出来。`[AT]` 的形状是 `record.stopping !== true`，
  // 它会让 `isAvailable(undefined, 'idle')` 抛 TypeError；这里选择不抛，并且**不可**派单。
  assert.equal(isAvailable(undefined, ACTIVITY.IDLE), false)
  assert.equal(isAvailable(null, ACTIVITY.IDLE), false)
})

// ---------------------------------------------------------------------------
// 给 Task 14 的"一条边只能派一单"用的谓词
// ---------------------------------------------------------------------------

test('isWorking：只对 working 为真', () => {
  assert.equal(isWorking(ACTIVITY.WORKING), true)
  assert.equal(isWorking(ACTIVITY.IDLE), false)
  assert.equal(isWorking(ACTIVITY.UNKNOWN), false, 'unknown 不是"在跑"，别拿它当已占用')
  assert.equal(isWorking(undefined), false)
})

// ---------------------------------------------------------------------------
// 纯函数：同一输入同一答案（调度器会在同一条边的不同阶段问很多次）
// ---------------------------------------------------------------------------

test('同一个活体对象连问五次，答案不变且每次都问', () => {
  const agents = fakeAgents(agentWith('running'))
  const answers = Array.from({ length: 5 }, () => activityOf(agents.service, 's1'))
  assert.deepEqual(answers, ['working', 'working', 'working', 'working', 'working'])
  assert.equal(agents.calls.length, 5, '不做缓存：活体状态是"现在"，缓存过的答案会把调度器钉在上一刻')
})

// ---------------------------------------------------------------------------
// 来路（`activityDetailOf`）：五种 unknown 必须分得开
// ---------------------------------------------------------------------------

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
    }
  }
})
