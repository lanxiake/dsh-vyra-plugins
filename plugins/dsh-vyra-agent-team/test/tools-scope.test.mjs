/**
 * 工具注册与作用域隔离的测试（任务书 Task 21 Step 1 + 硬约束）。
 *
 * ## 要钉住的东西
 *
 * 1. **Lead 会话**：拿到 4 个 Lead 工具 + 3 个成员工具。
 * 2. **成员会话**：**没有** `team_delegate` / `team_halt`（也没有 `team_list`）。
 * 3. **两层**：第一层是"不注册"（定义根本没交给 `tools.register`）；第二层是
 *    `restrict` 的 deny 名单，**而且只含存在的名字**（宿主对未知名字整批失败）。
 * 4. **执行层再兜一次**：成员要是通过别的路径拿到了 `team_delegate` 的定义，真调 `execute`
 *    必须被拒，且原因可读（`ctx.tools.guard` 是宿主提供的执行层兜底 —— 本插件**不假装**
 *    它一定存在：有就接，没有就不接，并且在返回值里说清楚接没接）。
 * 5. **`installToolsFor` 幂等**：同一个 `agentCtx` 调两次不重复注册。
 *
 * ## 纪律
 *
 * 每条用例 `{ timeout: 5000 }`；驱动的全部是真实导出；`agentCtx` 是**假**的，
 * 但形状照宿主：`tools.register(def)` 收下完整定义、`tools.schemas()` 列名字、
 * `tools.restrict({deny})` 只接受"已存在的名字"（未知名字**整批失败**），`tools.guard(fn)` 可选。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { installToolsFor, LEAD_ONLY_TOOL_NAMES, MEMBER_TOOL_NAMES } from '../lib/tools/index.js'
import { leadTools } from '../lib/tools/lead.js'
import { memberTools } from '../lib/tools/member.js'
import { openDb } from '../lib/state/db.js'
import { acquire } from '../lib/state/lock.js'
import { __addAgent, emptyTeam, mutateTeam, readTeam, writeTeam } from '../lib/state/team.js'

const TIMEOUT_MS = 5000

const TEAM = 't_00000001'
const LEAD = 'a_00000001'
const ALICE = 'a_00000002'
const SESSION = { [LEAD]: 's_lead_00000001', [ALICE]: 's_alice_0000001' }

const dirs = []
async function tempRoot() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vyra-agent-team-tools-scope-'))
  dirs.push(dir)
  return dir
}
after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

/**
 * **假 agentCtx**（形状照宿主 `tools` 服务）。
 *
 * - `register(def)` 收下完整定义，返回一个注销函数；
 * - `schemas()` 列出**已注册**的工具名（宿主用它回答"有哪些工具"）；
 * - `restrict({ deny })`：改名见不到；**未知名字整批失败**（宿主事实，见
 *   `lib/members/capabilities.js` 头注释与 T-4 探针）；
 * - `guard(fn)`：**可选**。宿主给了它时，执行任何工具前先跑 `fn(def, args, exec)`，
 *   返回非 `undefined` 的值就是拒绝（照 `[DSB]` `tools.js:2290-2308` 的形状）。
 */
function fakeAgentCtx({ withGuard = true } = {}) {
  const registry = new Map()
  const restrictCalls = []
  const guardCalls = []
  let hidden = new Set()
  let guardFn = null

  const tools = {
    register(def) {
      assert.ok(def && typeof def.name === 'string', 'register 要一个完整定义')
      registry.set(def.name, def)
      return () => { registry.delete(def.name) }
    },
    schemas() {
      // 宿主形状：`tools.schemas()` 给的是**名字的数组**（字符串），不是 `{ name }` 对象
      // —— `restrictUnknownTools` 用 `(schemas ?? []).map(s => s?.name)` 读它，给对象会让
      // "宿主提供了哪些名字"永远为空，于是**一次 `restrict` 都不会被调用**（第一版踩过）。
      return [...registry.keys()]
    },
    // ⚠️ `restrictableNames` 是**属性**（一个数组），不是方法：`restrictUnknownTools` 用
    // `view()?.restrictableNames` 直接读它（读函数会拿到一个真值但没用）。
    get restrictableNames() {
      return [...registry.keys()].filter((name) => !hidden.has(name))
    },
    restrict({ deny }) {
      const names = Array.isArray(deny) ? deny : []
      // 宿主事实：未知名字**整批失败**。
      const unknown = names.filter((name) => !registry.has(name))
      if (unknown.length > 0) {
        const error = new Error(`restrict: 未知工具 ${unknown.join(', ')}（整批失败）`)
        error.code = 'unknown-tool'
        throw error
      }
      restrictCalls.push([...names])
      hidden = new Set([...hidden, ...names])
      return () => { hidden = new Set([...hidden].filter((name) => !names.includes(name))) }
    },
  }
  if (withGuard) {
    tools.guard = (fn) => {
      guardFn = fn
      guardCalls.push(fn)
    }
  }

  const agentCtx = {
    tools,
    systemPrompt: { section: () => undefined },
    __registry: registry,
    __hidden: () => [...hidden],
    __restrictCalls: restrictCalls,
    __guardCalls: guardCalls,
    __guard: () => guardFn,
  }
  return agentCtx
}

/** 一个能回答 locate 的最小 `rt`（成员工具要它；Lead 工具要 readTeam / db / teams）。 */
async function makeRt() {
  const root = await tempRoot()
  const held = await acquire(root, { jitter: 0 })
  assert.equal(held.readOnly, false, '前置条件：本进程应拿到写权')
  const team = emptyTeam({ id: TEAM, name: '重构前端', leadId: LEAD, workspaceId: 'ws_x', createdAt: 1_733_011_200_000 })
  team.phase = 'running'
  assert.equal(__addAgent(team, { id: LEAD, name: 'Lead', isLead: true, persona: '你是队长。' }).ok, true)
  assert.equal(__addAgent(team, { id: ALICE, name: 'Alice', persona: '你是 Alice。' }).ok, true)
  team.agents[LEAD].sessionId = SESSION[LEAD]
  team.agents[ALICE].sessionId = SESSION[ALICE]
  await writeTeam(root, TEAM, team)
  const db = await openDb(root)

  const rt = {
    root,
    db: () => db,
    readTeam: (teamId) => readTeam(root, teamId),
    mutateTeam: (teamId, fn) => mutateTeam(root, teamId, fn),
    teams: async () => [{ id: TEAM, name: '重构前端', leadId: LEAD }],
    locate: async (sessionId) => {
      const t = await readTeam(root, TEAM).catch(() => null)
      if (t === null) return null
      for (const record of Object.values(t.agents ?? {})) {
        if (record?.sessionId === sessionId) return { teamId: t.id, agentId: record.id, isLead: record.id === t.leadId }
      }
      return null
    },
    warn: () => undefined,
    now: () => 1_800_000_000_000,
  }
  return { rt, db }
}

// ===========================================================================
// 1. 导出面
// ===========================================================================

describe('导出面：名字表与 installToolsFor', () => {
  test('名字表：Lead 专属 3 个 + 成员 3 个（team_status 两边都有）', { timeout: TIMEOUT_MS }, async () => {
    assert.deepEqual([...LEAD_ONLY_TOOL_NAMES], ['team_list', 'team_delegate', 'team_halt'])
    assert.deepEqual([...MEMBER_TOOL_NAMES], ['team_update', 'team_post', 'team_ask'])
    assert.equal(typeof installToolsFor, 'function')
  })

  test('Lead 的 4 个定义与成员 3 个定义都是完整定义（名字与名字表一致）', { timeout: TIMEOUT_MS }, async () => {
    const { rt, db } = await makeRt()
    try {
      const lead = leadTools(rt).map((def) => def.name)
      const member = memberTools(rt).map((def) => def.name)
      assert.deepEqual(lead, ['team_list', 'team_delegate', 'team_status', 'team_halt'])
      assert.deepEqual(member, ['team_update', 'team_post', 'team_ask'])
      assert.deepEqual([...LEAD_ONLY_TOOL_NAMES, 'team_status'].sort(), [...lead].sort(), 'Lead 4 = 专属 3 + team_status')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 2. Lead 会话：4 + 3
// ===========================================================================

describe('★ installToolsFor(agentCtx, "lead", rt) → 4 个 Lead 工具 + 3 个成员工具', () => {
  test('★ Lead 注册了 team_delegate / team_halt / team_list，**也**注册了成员工具', { timeout: TIMEOUT_MS }, async () => {
    const { rt, db } = await makeRt()
    try {
      const agentCtx = fakeAgentCtx()
      const report = installToolsFor(agentCtx, 'lead', rt)
      assert.equal(report.role, 'lead')
      assert.equal(report.installed, true, JSON.stringify(report))
      const names = agentCtx.schemasNames ?? [...agentCtx.__registry.keys()].sort()
      assert.deepEqual(names, ['team_ask', 'team_delegate', 'team_halt', 'team_list', 'team_post', 'team_status', 'team_update'])

      // deny 名单为空：Lead 不需要遮任何东西。
      assert.deepEqual(report.deny, [], '★ Lead 不遮任何工具')
      assert.deepEqual(agentCtx.__restrictCalls, [], '★ Lead 一次 restrict 都不调（没有要遮的）')
    } finally {
      db.close()
    }
  })

  test('★ Lead 的成员工具是真的可用（team_post 走群通道）', { timeout: TIMEOUT_MS }, async () => {
    const { rt, db } = await makeRt()
    try {
      const posted = []
      // 群通道挂在 rt 上（装配层接的），这里给一个记录式替身 —— 本文件测的是**注册面**，
      // 成员工具的语义由 tools-member.test.mjs 钉。
      rt.postToGroup = async (teamId, agentId, text) => { posted.push({ teamId, agentId, text }); return { ok: true, kind: 'group', reason: null, notices: [] } }
      const agentCtx = fakeAgentCtx()
      installToolsFor(agentCtx, 'lead', rt)
      const def = agentCtx.__registry.get('team_post')
      const result = await def.execute({ text: '大家好' }, { agent: { id: SESSION[LEAD] } })
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.deepEqual(posted, [{ teamId: TEAM, agentId: LEAD, text: '大家好' }])
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 3. 成员会话：只有 3 个
// ===========================================================================

describe('★ installToolsFor(agentCtx, "member", rt) → 只有 3 个成员工具', () => {
  test('★ 成员的注册面里**没有** team_delegate / team_halt / team_list', { timeout: TIMEOUT_MS }, async () => {
    const { rt, db } = await makeRt()
    try {
      const agentCtx = fakeAgentCtx()
      const report = installToolsFor(agentCtx, 'member', rt)
      assert.equal(report.role, 'member')
      assert.equal(report.installed, true, JSON.stringify(report))
      const names = [...agentCtx.__registry.keys()].sort()
      assert.deepEqual(names, ['team_ask', 'team_post', 'team_update'], '★ 只有 3 个')
      for (const forbidden of LEAD_ONLY_TOOL_NAMES) {
        assert.equal(agentCtx.__registry.has(forbidden), false, `★ 成员**没有** ${forbidden}（第一层：根本没注册）`)
      }
      // 成员**有** team_status 吗？规格 §9.1 的成员表里没有它；本插件给 Lead 专属里也**不含**它，
      // 所以成员**没有**。这一条显式断言，免得"没想过"被当成"有"。
      assert.equal(agentCtx.__registry.has('team_status'), false, '成员没有 team_status（见报告 D2）')
    } finally {
      db.close()
    }
  })

  test('★ 第二层：deny 名单含 Lead 专属名字，且**只含真的存在的名字**', { timeout: TIMEOUT_MS }, async () => {
    const { rt, db } = await makeRt()
    try {
      const agentCtx = fakeAgentCtx()
      const report = installToolsFor(agentCtx, 'member', rt)
      // 名单**只从名字表来**，永远是这三个（不会把不存在的东西塞进去）。
      assert.deepEqual(report.deny, ['team_list', 'team_delegate', 'team_halt'], `★ 名单写死为三个 Lead 专属: ${JSON.stringify(report.deny)}`)
      // 送进 `restrict` 的**永远**是这个名单的子集；宿主没提供的名字不会被硬塞进去
      // （那会让整批失败 —— `capabilities.js` 头注释的已知行为）。
      for (const call of agentCtx.__restrictCalls) {
        for (const name of call) assert.ok(report.deny.includes(name), `★ 只送名单里的名字：${name}`)
      }
      // `denyResult.unknown` 是"遮不住 / 核实不了"的名单；它与 `denyApplied` 不相交。
      for (const name of report.denyApplied) {
        assert.equal(report.denyResult.unknown.includes(name), false, `${name} 不能同时是"生效"与"遮不住"`)
      }
    } finally {
      db.close()
    }
  })

  test('★ 第二层真的生效：全局里有同名工具时，deny 名单把它们遮住', { timeout: TIMEOUT_MS }, async () => {
    const { rt, db } = await makeRt()
    try {
      const agentCtx = fakeAgentCtx({ withGuard: true })
      // 模拟"宿主全局里本来就有同名工具"：先注册一个**不是**我们给的定义（比如别的插件）。
      // ⚠️ 真实的 `tools.restrict`（宿主那侧）对这些名字的行为**只能在真宿主里观察**
      // （`test/probes/t4-restrict-scope.mjs` 是那个探针）。本文件只断言**插件这一侧**的契约：
      //   · 名单来自名字表（三个 Lead 专属），不掺别的；
      //   · `restrictUnknownTools` 的结论照实落进报告（不把"遮不住"说成"遮住了"）；
      //   · 遮不住的名字一定在执行层 guard 那里被拒（下一条用例）。
      agentCtx.tools.register({ name: 'team_delegate', description: '别人的', parameters: {}, output: { schema: {}, render: () => [] }, execute: async () => ({ ok: true }) })
      const report = installToolsFor(agentCtx, 'member', rt)
      assert.deepEqual(report.deny, ['team_list', 'team_delegate', 'team_halt'], `★ 名单只含三个 Lead 专属: ${JSON.stringify(report.deny)}`)
      assert.equal(typeof report.denyResult.ok, 'boolean', '★ 结论照实落进 `denyResult.ok`')
      assert.ok(Array.isArray(report.denyResult.unknown), '★ 遮不住的名单是一个可读的列表')
      assert.ok(Array.isArray(report.denyApplied), '★ denyApplied 是"真正生效"的那一截')
      for (const name of report.denyApplied) {
        assert.ok(report.deny.includes(name), 'denyApplied ⊆ deny')
        assert.equal(report.denyResult.unknown.includes(name), false, '生效的名字不在"遮不住"里')
      }
    } finally {
      db.close()
    }
  })

  test('★ 遮不住的名字照实记（`unrestrictable`），不假装成功', { timeout: TIMEOUT_MS }, async () => {
    const { rt, db } = await makeRt()
    try {
      const agentCtx = fakeAgentCtx()
      agentCtx.tools.register({ name: 'team_delegate', description: '别人的', parameters: {}, output: { schema: {}, render: () => [] }, execute: async () => ({ ok: true }) })
      const report = installToolsFor(agentCtx, 'member', rt)
      // 报告里**必须**有一个位置能说"遮不住"这件事，而不是永远 `ok: true` 一句话带过。
      assert.ok(Array.isArray(report.denyResult.unrestrictable), 'unrestrictable 是一个可读的列表')
      assert.ok(Array.isArray(report.warnings), 'warnings 是一个可读的列表')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 4. installToolsFor 幂等
// ===========================================================================

describe('★ installToolsFor 幂等：同一个 agentCtx 调两次不重复注册', () => {
  test('★ 两次调用：注册表大小不变、deny 不重复送', { timeout: TIMEOUT_MS }, async () => {
    const { rt, db } = await makeRt()
    try {
      const agentCtx = fakeAgentCtx()
      agentCtx.tools.register({ name: 'team_delegate', description: '别人的', parameters: {}, output: { schema: {}, render: () => [] }, execute: async () => ({ ok: true }) })
      const first = installToolsFor(agentCtx, 'member', rt)
      const sizeAfterFirst = agentCtx.__registry.size
      const callsAfterFirst = agentCtx.__restrictCalls.length
      const second = installToolsFor(agentCtx, 'member', rt)

      assert.equal(agentCtx.__registry.size, sizeAfterFirst, '★ 注册表没有变大')
      assert.equal(second.alreadyInstalled, true, '★ 第二次报"已经装过"')
      assert.deepEqual(second.registered, [], '★ 第二次没有新注册任何一个')
      assert.equal(agentCtx.__restrictCalls.length, callsAfterFirst, '★ 第二次没有多送一次 deny')
      assert.deepEqual(first.deny, second.deny, '两次给出的 deny 名单一致')

      // 第三次也一样。
      installToolsFor(agentCtx, 'member', rt)
      assert.equal(agentCtx.__restrictCalls.length, 1)
      assert.equal(agentCtx.__registry.size, sizeAfterFirst)
    } finally {
      db.close()
    }
  })

  test('★ 同一个 agentCtx 先按 member 装、再按 lead 装 → 第二次就装 Lead 的（补上 4 个）', { timeout: 4000 + 1000 }, async () => {
    // 这是"角色变了"（规格 §4.3：人格与工具变更的生效时机）。同一个会话不该在一个进程里
    // 换角色，但**如果**调了，正确的结果是"补上缺的"，而不是"什么都不做还说成功"。
    const { rt, db } = await makeRt()
    try {
      const agentCtx = fakeAgentCtx()
      installToolsFor(agentCtx, 'member', rt)
      const promoted = installToolsFor(agentCtx, 'lead', rt)
      assert.equal(promoted.alreadyInstalled, false)
      assert.deepEqual(promoted.registered.sort(), ['team_delegate', 'team_halt', 'team_list', 'team_status'].sort(), '★ 补上了 4 个（3 个 Lead 专属 + team_status）')
      assert.equal(agentCtx.__registry.size, 7, '3 个成员 + 4 个 Lead')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 5. 执行层兜底：ctx.tools.guard
// ===========================================================================

describe('★ 执行层再兜一次：成员真调到 team_delegate 必须被拒，且原因可读', () => {
  test('★ 成员通过别的路径拿到 team_delegate 定义 → execute 被拒（code not-lead）', { timeout: TIMEOUT_MS }, async () => {
    const { rt, db } = await makeRt()
    try {
      const agentCtx = fakeAgentCtx()
      installToolsFor(agentCtx, 'member', rt)
      // 模拟"别的路径"：有人（装配层、另一个插件）把 Lead 的定义塞给了这个 agentCtx。
      const stolen = leadTools(rt).find((def) => def.name === 'team_delegate')
      const result = await stolen.execute({ to: 'Alice', goal: '偷派一单' }, { agent: { id: SESSION[ALICE] } })
      assert.equal(result.ok, false, '★ 成员真调到 Lead 工具 → 拒绝')
      assert.equal(result.code, 'not-lead')
      assert.match(result.message, /Lead/, '原因可读：说清"你不是 Lead"')
    } finally {
      db.close()
    }
  })

  test('★ 宿主提供了 `tools.guard` 时，installToolsFor 必须接上（有就接）', { timeout: TIMEOUT_MS }, async () => {
    const { rt, db } = await makeRt()
    try {
      const agentCtx = fakeAgentCtx({ withGuard: true })
      const report = installToolsFor(agentCtx, 'member', rt)
      assert.equal(report.guard, 'installed', `★ 有 guard 就要接: ${JSON.stringify(report.guard)}`)
      assert.equal(agentCtx.__guardCalls.length, 1, 'guard 恰好注册一次')

      // 守卫的判定：成员身份调 Led 专属工具 → 拒绝（返回一个可读的拒绝对象）。
      const guard = agentCtx.__guard()
      const leadDef = leadTools(rt).find((def) => def.name === 'team_halt')
      // 守卫是 **async** 的（它要经 `rt.locate` 认人），所以每处都 `await`。
      const denied = await guard(leadDef, {}, { agent: { id: SESSION[ALICE] } })
      assert.ok(denied !== undefined, '★ 守卫要拒（返回非 undefined）')
      assert.match(String(denied?.message ?? denied), /Lead|成员/, '拒绝原因可读')

      // 成员调自己的工具 → 放行。
      const ownDef = leadTools(rt).find((def) => def.name === 'team_status')
      assert.equal(await guard(ownDef, {}, { agent: { id: SESSION[ALICE] } }), undefined, '成员调 team_status 放行')
      // Lead 调 Lead 工具 → 放行。
      assert.equal(await guard(leadDef, {}, { agent: { id: SESSION[LEAD] } }), undefined, 'Lead 调 team_halt 放行')
      // 认不出的会话：**不**按"看不见"放行 Lead 专属工具（fail-closed）。
      const stranger = await guard(leadDef, {}, { agent: { id: 's_nobody' } })
      assert.ok(stranger !== undefined, '★ 认不出的会话 → 拒（而不是放行）')
    } finally {
      db.close()
    }
  })

  test('★ 宿主没提供 `tools.guard` 时不假装（报告里说清 `unavailable`）', { timeout: TIMEOUT_MS }, async () => {
    const { rt, db } = await makeRt()
    try {
      const agentCtx = fakeAgentCtx({ withGuard: false })
      const report = installToolsFor(agentCtx, 'member', rt)
      assert.equal(report.guard, 'unavailable', '★ 没有就说没有，不要说"已安装"')
      assert.equal(agentCtx.__registry.size, 3, '注册照常')
    } finally {
      db.close()
    }
  })

  test('★ 守卫对"同名但不是我们的定义"也拒（按名字判，不按对象身份）', { timeout: TIMEOUT_MS }, async () => {
    const { rt, db } = await makeRt()
    try {
      const agentCtx = fakeAgentCtx({ withGuard: true })
      installToolsFor(agentCtx, 'member', rt)
      const guard = agentCtx.__guard()
      const impostor = { name: 'team_delegate', execute: async () => ({ ok: true }) }
      const denied = await guard(impostor, {}, { agent: { id: SESSION[ALICE] } })
      assert.ok(denied !== undefined, '★ 名字是 Lead 专属 → 拒（哪怕定义是别人的）')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 6. materialize 的 setup 真的把工具挂上去了
// ===========================================================================

describe('★ materialize 的 setup：按角色注册（Task 21 改的那一行）', () => {
  test('★ 成员的 setup 在 agentCtx 上留下 3 个工具，且没有 team_delegate', { timeout: TIMEOUT_MS }, async () => {
    const { materialize } = await import('../lib/members/materialize.js')
    const { rt, db } = await makeRt()
    try {
      // `agents.create` 的替身：真的跑一遍 setup（这是"角色注册"唯一的落点）。
      const contexts = []
      rt.agents = {
        get: () => null,
        create: async (options) => {
          const agentCtx = fakeAgentCtx()
          contexts.push(agentCtx)
          await options.setup(agentCtx)
          return { agent: { id: SESSION[ALICE] }, dispose: async () => undefined }
        },
      }
      rt.canWrite = async () => true
      const result = await materialize(rt, TEAM, ALICE)
      assert.equal(result.ok, true, JSON.stringify(result).slice(0, 400))
      const agentCtx = contexts[0]
      assert.ok(agentCtx.__registry.has('team_update'), '★ setup 里注册了成员工具')
      assert.ok(agentCtx.__registry.has('team_post'))
      assert.ok(agentCtx.__registry.has('team_ask'))
      assert.equal(agentCtx.__registry.has('team_delegate'), false, '★ 成员没有 team_delegate')
      assert.equal(agentCtx.__registry.has('team_halt'), false, '★ 成员没有 team_halt')

      // 结果里要说清"工具面"这一格（`runtimeSetup.tools`）—— 面板与排查都要它。
      const setup = result.runtimeSetup ?? (await readTeam(rt.root, TEAM)).agents[ALICE].runtimeSetup
      assert.ok(setup?.tools, '★ runtimeSetup 里记了工具面')
      assert.deepEqual(setup.tools.installed, ['team_update', 'team_post', 'team_ask'])
      assert.equal(setup.tools.guard, 'installed', '本用例的 agentCtx 有 guard → 记 installed')
    } finally {
      db.close()
    }
  })

  test('★ Lead 的会话按 lead 角色装（4 + 3）', { timeout: TIMEOUT_MS }, async () => {
    const { materialize } = await import('../lib/members/materialize.js')
    const { rt, db } = await makeRt()
    try {
      const contexts = []
      rt.agents = {
        get: () => null,
        create: async (options) => {
          const agentCtx = fakeAgentCtx()
          contexts.push(agentCtx)
          await options.setup(agentCtx)
          return { agent: { id: SESSION[LEAD] }, dispose: async () => undefined }
        },
      }
      rt.canWrite = async () => true
      const result = await materialize(rt, TEAM, LEAD)
      assert.equal(result.ok, true, JSON.stringify(result).slice(0, 400))
      const agentCtx = contexts[0]
      for (const name of ['team_list', 'team_delegate', 'team_status', 'team_halt', 'team_update', 'team_post', 'team_ask']) {
        assert.ok(agentCtx.__registry.has(name), `★ Lead 要有 ${name}`)
      }
    } finally {
      db.close()
    }
  })
})
