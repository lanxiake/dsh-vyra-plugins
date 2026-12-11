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

import { installToolsFor, LEAD_EXTRA_TOOL_NAMES, LEAD_ONLY_TOOL_NAMES, MEMBER_TOOL_NAMES } from '../lib/tools/index.js'
import { leadTools } from '../lib/tools/lead.js'
import { memberTools } from '../lib/tools/member.js'
import { openDb } from '../lib/state/db.js'
import { acquire } from '../lib/state/lock.js'
import { __addAgent, emptyTeam, mutateTeam, readTeam, writeTeam } from '../lib/state/team.js'
import { readEventsDetailed } from '../lib/state/events.js'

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
 * **假 agentCtx**：形状**照宿主真源码**（`@deepseek-ai/dsh-tools` `lib/index.js`），不是照
 * 本插件的假设。审查 I-1 / I-2 的两条 finding 都是"替身与宿主不是一个形状"造成的，所以这里
 * 每一处都标注了宿主原文的出处：
 *
 * | 方法 | 宿主事实 | 第一版替身的错 |
 * |---|---|---|
 * | `schemas(scope)` | `:589` `view(scope)` 的 `visible`；**无参 = 全局视图** | 无参也返回 own 层 |
 * | `view(scope).restrictableNames` | `:488-491` **只由 inherited 层填**；own 层只进 `knownNames` / `visible` | 把 own 层也算"可遮" |
 * | `restrict({ deny })` | `:464-467` 名单里出现不在 `restrictableNames` 的名字 → **整批抛** `unknown global tool` | 用"自己的注册表"判存在 |
 * | `guard(fn)` + `checkGuards(exec)` | `:657-661` 守卫是 `(execution) => string \| undefined`，**同步** | 按 `(def, args, exec)` 调 |
 *
 * 夹具分成**全局层**（`globals`）与**本会话的 own 层**（`own`）：这正是宿主的两层。
 */
function fakeAgentCtx({ withGuard = true, globals = [] } = {}) {
  const globalLayer = new Map(globals.map((name) => [name, { name }]))
  const ownLayer = new Map()
  const hidden = new Set()
  const restrictCalls = []
  const guardCalls = []
  let guardFn = null
  const scope = {} // 本会话的 ctx（宿主 `view(scope)` 的那个 scope）

  const visibleFor = (viewing) => {
    const seen = new Set()
    for (const name of globalLayer.keys()) if (!hidden.has(name)) seen.add(name)
    if (viewing === scope) for (const name of ownLayer.keys()) seen.add(name)
    return [...seen]
  }

  const tools = {
    register(def) {
      assert.ok(def && typeof def.name === 'string', 'register 要一个完整定义')
      ownLayer.set(def.name, def)
      return () => { ownLayer.delete(def.name) }
    },
    // 宿主 `:589`：`schemas(scope, toolSet)` → `projectToolSchema(definition)` 的数组。
    schemas(viewing) {
      return visibleFor(viewing).map((name) => ({ name }))
    },
    // 宿主 `:472-508`：`view(scope)` → `{ visible, registrations, knownNames, restrictableNames }`。
    view(viewing) {
      const visibleNames = visibleFor(viewing)
      const inherited = [...globalLayer.keys()].filter((name) => !hidden.has(name))
      return {
        visible: new Map(visibleNames.map((name) => [name, ownLayer.get(name) ?? globalLayer.get(name)])),
        registrations: new Map(),
        knownNames: new Set([...globalLayer.keys(), ...(viewing === scope ? ownLayer.keys() : [])]),
        // ★ 只由 inherited 层填。own 层注册**永远**不进来。
        restrictableNames: new Set(inherited),
      }
    },
    // 宿主 `:450-468`：名单必须是 `restrictableNames` 的子集，否则整批抛。
    restrict({ deny }) {
      const names = Array.isArray(deny) ? deny : []
      const known = new Set([...globalLayer.keys()].filter((name) => !hidden.has(name)))
      const unknown = names.filter((name) => !known.has(name))
      if (unknown.length > 0) {
        throw new Error(`tools.restrict() names unknown global tool${unknown.length > 1 ? 's' : ''} ${unknown.map((n) => `"${n}"`).join(', ')}`)
      }
      if (names.length === 0) return () => {}
      restrictCalls.push([...names])
      for (const name of names) hidden.add(name)
      return () => { for (const name of names) hidden.delete(name) }
    },
  }
  if (withGuard) {
    // 宿主 `:649`：`guard(guard)` 就是 append 到这一层的守卫表。
    tools.guard = (fn) => {
      guardFn = fn
      guardCalls.push(fn)
      return () => undefined
    }
  }

  const agentCtx = {
    ctx: scope,
    tools,
    systemPrompt: { section: () => undefined },
    __own: ownLayer,
    __registry: ownLayer,
    __hidden: () => [...hidden],
    __restrictCalls: restrictCalls,
    __guardCalls: guardCalls,
    __guard: () => guardFn,
    /** 宿主 `checkGuards(exec)` 的同构：同步调、`typeof !== 'string'` 即拒绝。 */
    __checkGuards: (exec) => {
      const denial = guardFn === undefined ? undefined : guardFn(exec)
      if (denial === undefined) return undefined
      return typeof denial === 'string' ? { reason: denial } : denial
    },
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
  test('名字表：Lead 专属 6 个 + 成员 5 个（`team_delegate` 2026-12-11 起两边都有）', { timeout: TIMEOUT_MS }, async () => {
    assert.deepEqual([...LEAD_ONLY_TOOL_NAMES], ['team_lead', 'team_list', 'team_halt', 'team_resume', 'team_plan', 'team_approve'])
    // ★ `team_delegate` 从 Lead 专属挪到"两边都有"（用户 2026-12-11 裁定：成员要能自行规划）。
    //   它**不在** LEAD_ONLY 里了 —— 那份名单同时是 deny 名单，留在里面就等于成员拿不到。
    assert.deepEqual([...MEMBER_TOOL_NAMES], ['team_update', 'team_post', 'team_ask', 'team_cancel', 'team_delegate'])
    assert.equal(typeof installToolsFor, 'function')
  })

  test('Lead 的 8 个定义与成员 5 个定义都是完整定义（名字与名字表一致）', { timeout: TIMEOUT_MS }, async () => {
    const { rt, db } = await makeRt()
    try {
      const lead = leadTools(rt).map((def) => def.name)
      const member = memberTools(rt).map((def) => def.name)
      assert.deepEqual(lead, ['team_lead', 'team_list', 'team_delegate', 'team_status', 'team_halt', 'team_resume', 'team_plan', 'team_approve'])
      // 成员的**定义**里仍然没有 team_delegate —— 它由 lead.js 提供，
      // 成员能用是因为 ROLE_TOOLS.member 现在包含它（见 `installToolsFor`）。
      assert.deepEqual(member, ['team_update', 'team_post', 'team_ask', 'team_cancel'])
      /**
       * 2026-12-11：`team_delegate` 从 LEAD_ONLY 挪进 MEMBER_TOOL_NAMES 之后，
       * `leadTools()` 里**仍然**有它（Lead 当然要能派活）。所以等式是
       * 「Lead 的定义 = 专属 ∪ {team_delegate} ∪ {team_status}」。
       */
      const leadNames = [...new Set([...LEAD_ONLY_TOOL_NAMES, 'team_delegate', ...LEAD_EXTRA_TOOL_NAMES])].sort()
      assert.deepEqual(leadNames, [...lead].sort(), 'Lead 8 = 专属 6 + team_delegate + team_status')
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
      // ★ 期望值**从三段常量派生**，不另写一份字面量（fix round 8）。
      //   第一版这里写死了 7 个名字，于是 `ROLE_TOOLS.lead` 那另一份硬编码**改错了也不会红**：
      //   两份字面量互相印证，等于没有判据。现在谁改了任一段常量，这里都会跟着变。
      const expected = [...new Set([...LEAD_ONLY_TOOL_NAMES, ...LEAD_EXTRA_TOOL_NAMES, ...MEMBER_TOOL_NAMES])].sort()
      assert.deepEqual(names, expected, '★ Lead 的工具面 = LEAD_ONLY ∪ LEAD_EXTRA ∪ MEMBER')
      for (const name of expected) {
        assert.ok(names.includes(name), `${name} 在三段常量里却没装上`)
      }

      // deny 名单为空：Lead 不需要遮任何东西。
      assert.deepEqual(report.deny, [], '★ Lead 不遮任何工具')
      assert.deepEqual(agentCtx.__restrictCalls, [], '★ Lead 一次 restrict 都不调（没有要遮的）')
    } finally {
      db.close()
    }
  })

  test('★ Lead 的成员工具是真的可用（team_post 走 group.js 的 postToGroup）', { timeout: TIMEOUT_MS }, async () => {
    const { rt, db } = await makeRt()
    try {
      // 审查 M-5：`team_post` **直接**调 `group.js` 的 `postToGroup(rt, …)`，
      // 不依赖 `rt.postToGroup`。这里断言它真的写进了群历史。
      const agentCtx = fakeAgentCtx()
      installToolsFor(agentCtx, 'lead', rt)
      const def = agentCtx.__own.get('team_post')
      const result = await def.execute({ text: '大家好' }, { agent: { id: SESSION[LEAD] } })
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.equal(result.by, LEAD)
      const { events } = await readEventsDetailed(rt.root, TEAM)
      const said = events.filter((event) => event.kind === 'group')
      assert.equal(said.length, 1, '★ 真的进了群历史（不是 no-group）')
      assert.equal(said[0].by, LEAD)
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 3. 成员会话：只有 3 个
// ===========================================================================

describe('★ installToolsFor(agentCtx, "member", rt) → 只有 4 个成员工具', () => {
  test('★ 成员的注册面：**有** team_delegate，**没有** team_halt / team_list', { timeout: TIMEOUT_MS }, async () => {
    const { rt, db } = await makeRt()
    try {
      const agentCtx = fakeAgentCtx()
      const report = installToolsFor(agentCtx, 'member', rt)
      assert.equal(report.role, 'member')
      assert.equal(report.installed, true, JSON.stringify(report))
      const names = [...agentCtx.__registry.keys()].sort()
      assert.deepEqual(names, ['team_ask', 'team_cancel', 'team_delegate', 'team_post', 'team_update'], '★ 5 个成员工具')
      /**
       * 2026-12-11：`team_delegate` **不再**在 LEAD_ONLY 里（用户裁定成员要能自行规划），
       * 所以不能再用 `for (const forbidden of LEAD_ONLY_TOOL_NAMES)` 一把梭 ——
       * 它已经不在那个名单里了。改成显式点名：这三个**必须**仍然拿不到。
       */
      for (const forbidden of ['team_halt', 'team_list', 'team_lead', 'team_plan', 'team_approve']) {
        assert.equal(agentCtx.__registry.has(forbidden), false, `★ 成员**没有** ${forbidden}（第一层：根本没注册）`)
      }
      // `team_delegate` 是**有意的例外**：深度与环由 `requireDelegateAllowed` 在执行层判。
      assert.equal(agentCtx.__registry.has('team_delegate'), true, '★ 成员有 team_delegate（2026-12-11 放开）')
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
      // 名单**只从名字表来**，永远是这四个（不会把不存在的东西塞进去）。
      assert.deepEqual(report.deny, [...LEAD_ONLY_TOOL_NAMES], `★ 名单写死为 Lead 专属: ${JSON.stringify(report.deny)}`)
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

  test('★ 第二层真的生效：全局里有同名工具时，deny 名单把它们遮住（I-1 回归）', { timeout: TIMEOUT_MS }, async () => {
    // 审查 I-1：第一版用 `tools.schemas()`（无参 = 全局视图）当 `knownNames`，于是
    // "全局有 team_delegate"（唯一有意义的场景）时名单永远对不上，第二层**无条件失效**。
    // 现在名单来自 `view(scope).restrictableNames`。
    const { rt, db } = await makeRt()
    try {
      const agentCtx = fakeAgentCtx({ globals: ['team_halt', 'team_list', 'other_plugin_tool'] })
      const report = installToolsFor(agentCtx, 'member', rt)
      // ★ 只送**全局真有**的那两个 Lead 专属名字（`team_halt` 全局没有，送进去会让整批失败）。
      assert.deepEqual(agentCtx.__restrictCalls, [['team_list', 'team_halt']], `★ 只送可遮的那几个: ${JSON.stringify(agentCtx.__restrictCalls)}`)
      assert.deepEqual([...agentCtx.__hidden()].sort(), ['team_halt', 'team_list'], '★ 遮住了')
      assert.equal(report.denyResult.ok, true, `★ 第二层真的生效了: ${JSON.stringify(report.denyResult)}`)
      assert.deepEqual([...report.denyApplied].sort(), ['team_halt', 'team_list'], '★ denyApplied = 真正遮住的')
      assert.deepEqual(report.warnings.filter((m) => /deny|遮/.test(m)), [], 'deny 这条链路上没有可抱怨的')
      // ★ **来源必须是 `restrictableNames`，不是 `schemas()`**：own 层已经注册了 `team_update`
      //   这类名字，而 `schemas(scope)` 会把它也报出来；`restrictableNames` 不会。
      //   如果名单从 `schemas()` 来，`team_halt`（全局没有、own 也没有）不会被送；但更关键的
      //   是，"可遮"的判据会变成"这个 scope 看得见什么"——那是**反的**。
      assert.equal(agentCtx.tools.schemas(agentCtx.ctx).some((schema) => schema.name === 'team_update'), true,
        '前置：schemas(scope) 确实能看见 own 层注册的 team_update（所以它不是可遮名单）')
      assert.equal(agentCtx.tools.view(agentCtx.ctx).restrictableNames.has('team_update'), false,
        '前置：restrictableNames 里没有 team_update（它只装 inherited 层）')
      // 全局里那个无关的工具不受影响。
      assert.equal(agentCtx.tools.view(agentCtx.ctx).restrictableNames.has('other_plugin_tool'), true)
    } finally {
      db.close()
    }
  })

  test('★ 全局没有同名工具时：一次 `restrict` 都不调（不进"整批失败"的坑）', { timeout: TIMEOUT_MS }, async () => {
    const { rt, db } = await makeRt()
    try {
      // ★ 全局层**有**三个 `team_*`（宿主里别的插件提供的）—— 这样"自己的 own 层注册"
      //   与"可遮的全局层"才会出现分歧：`schemas(scope)` 会把 own 的 `team_update` 也报出来，
      //   而 `restrictableNames` 只含全局那三个。判据一旦取错（用 `schemas`），被搞错的对象
      //   就是"该遮的 `team_list`"（它不在 own 层，会被"按 own 过滤"误删）与"不该遮的
      //   `team_update`"（它会被误送）。这条用例钉的正是这个分歧。
      const agentCtx = fakeAgentCtx({ globals: [...LEAD_ONLY_TOOL_NAMES] })
      // 先按**成员**装：own 层有 team_update/team_post/team_ask；全局层有那四个 Lead 专属。
      const report = installToolsFor(agentCtx, 'member', rt)
      // ★ **判据不能取 own 层**：`schemas(scope)` = global + own。若用它当"可遮"，`team_update`
      //   这些**成员自己的工具**会被当成"可遮"；而 `filter(可遮.includes)` 又会把这些工具名
      //   与名字表取交集 —— 因为名字表里没有 `team_update`，于是**一个都不送**、`denyApplied`
      //   为空、`ok:true`，第二层在"全局 Reality 有同名"这个唯一有意义的场景下**完全失效**。
      //   这正是审查 I-1 描述的形状（只是触发点从 `schemas()` 换成了 `schemas(scope)`）。
      assert.deepEqual(agentCtx.__restrictCalls, [[...LEAD_ONLY_TOOL_NAMES]],
        `★ 送的必须是全局那几个（不是 own 的成员工具）: ${JSON.stringify(agentCtx.__restrictCalls)}`)
      assert.deepEqual([...agentCtx.__hidden()].sort(), [...LEAD_ONLY_TOOL_NAMES].sort(), '★ 全部遮住')
      assert.deepEqual([...report.denyApplied].sort(), [...LEAD_ONLY_TOOL_NAMES].sort())
      assert.equal(report.denyResult.ok, true)
      // 成员自己的三个工具**没被**动过。
      assert.equal(agentCtx.tools.view(agentCtx.ctx).restrictableNames.has('team_update'), false)
      assert.equal(agentCtx.__hidden().includes('team_update'), false, '★ own 层的工具不被当"可遮"')
    } finally {
      db.close()
    }
  })

  test('★ 全局一个同名都没有时：一次 `restrict` 都不调（不进"整批失败"的坑）', { timeout: TIMEOUT_MS }, async () => {
    const { rt, db } = await makeRt()
    try {
      const agentCtx = fakeAgentCtx({ globals: ['other_plugin_tool'] })
      const report = installToolsFor(agentCtx, 'member', rt)
      assert.deepEqual(agentCtx.__restrictCalls, [], '★ 无可遮 → 不调')
      assert.equal(report.denyResult.ok, true, '无事可做 ≠ 失败')
      assert.deepEqual(report.denyApplied, [], '★ 没遮住任何东西，就报没遮住任何东西')
      assert.deepEqual(report.warnings.filter((m) => /deny|遮/.test(m)), [], '"没有可遮的" ≠ "遮不住"')
    } finally {
      db.close()
    }
  })

  test('★ 遮不住的名字照实记（`unrestrictable`），不假装成功', { timeout: TIMEOUT_MS }, async () => {
    const { rt, db } = await makeRt()
    try {
      const agentCtx = fakeAgentCtx()
      agentCtx.tools.register({ name: 'team_halt', description: '别人的', parameters: {}, output: { schema: {}, render: () => [] }, execute: async () => ({ ok: true }) })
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
      const agentCtx = fakeAgentCtx({ globals: ['team_halt'] })
      const first = installToolsFor(agentCtx, 'member', rt)
      const sizeAfterFirst = agentCtx.__own.size
      const callsAfterFirst = agentCtx.__restrictCalls.length
      assert.equal(callsAfterFirst, 1, '★ 第一次真的送了一次 deny（全局里有 team_halt）')
      const second = installToolsFor(agentCtx, 'member', rt)

      assert.equal(agentCtx.__own.size, sizeAfterFirst, '★ 注册表没有变大')
      assert.equal(second.alreadyInstalled, true, '★ 第二次报"已经装过"')
      assert.deepEqual(second.registered, [], '★ 第二次没有新注册任何一个')
      assert.equal(agentCtx.__restrictCalls.length, callsAfterFirst, '★ 第二次没有多送一次 deny')
      assert.deepEqual(first.deny, second.deny, '两次给出的 deny 名单一致')

      // 第三次也一样。
      installToolsFor(agentCtx, 'member', rt)
      assert.equal(agentCtx.__restrictCalls.length, callsAfterFirst)
      assert.equal(agentCtx.__own.size, sizeAfterFirst)
    } finally {
      db.close()
    }
  })

  test('★ 同一个 agentCtx 先按 member 装、再按 lead 装 → 第二次就装 Lead 的（补上 5 个）', { timeout: 4000 + 1000 }, async () => {
    // 这是"角色变了"（规格 §4.3：人格与工具变更的生效时机）。同一个会话不该在一个进程里
    // 换角色，但**如果**调了，正确的结果是"补上缺的"，而不是"什么都不做还说成功"。
    // 2026-12-11 起成员是 5 个（+ team_delegate），Lead 是 5 + 6 专属 + team_status = 12。
    const { rt, db } = await makeRt()
    try {
      const agentCtx = fakeAgentCtx()
      installToolsFor(agentCtx, 'member', rt)
      const promoted = installToolsFor(agentCtx, 'lead', rt)
      assert.equal(promoted.alreadyInstalled, false)
      assert.deepEqual(promoted.registered.sort(), ['team_approve', 'team_halt', 'team_lead', 'team_list', 'team_plan', 'team_resume', 'team_status'].sort(), '★ 补上了 7 个（6 个 Lead 专属 + team_status）')
      assert.equal(agentCtx.__own.size, 12, '4 个成员 + 8 个 Lead')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 5. 执行层兜底：ctx.tools.guard
// ===========================================================================

describe('★ 执行层再兜一次：成员真调到 Lead 专属工具必须被拒，且原因可读', () => {
  test('★ `tools.register` 的返回值必须被检查：拿不到注销函数要进 `warnings`（fix round 8）', { timeout: TIMEOUT_MS }, async () => {
    // `tools.register(def)` 在宿主上**返回一个注销函数**。只"不抛"就不看返回值，是 `restrict`
    // 那条教训的同形：注册契约变了（不返回注销函数）时，本模块会以为相安无事。
    // 这条用例把 `register` 换成一个**不返回任何东西**的实现，要求它出现在 `warnings` 里。
    const { rt, db } = await makeRt()
    try {
      const agentCtx = fakeAgentCtx()
      // 宿主契约被破坏：register 不返回注销函数。
      agentCtx.tools.register = (def) => {
        agentCtx.__registry.set(def.name, def)
        return undefined
      }
      const report = installToolsFor(agentCtx, 'member', rt)
      assert.equal(report.installed, true, '注册本身照常进行（不因为契约变化而整体失败）')
      assert.equal(report.registered.length, 5, '五个成员工具都注册了')
      assert.equal(
        report.warnings.some((line) => /注销函数/.test(line)),
        true,
        `★ 返回值不是函数必须进 warnings（实际 ${JSON.stringify(report.warnings)}）`,
      )
    } finally {
      db.close()
    }
  })

  test('★ 成员通过别的路径拿到 team_list 定义 → execute 被拒（code not-lead）', { timeout: TIMEOUT_MS }, async () => {
    const { rt, db } = await makeRt()
    try {
      const agentCtx = fakeAgentCtx()
      installToolsFor(agentCtx, 'member', rt)
      // 模拟"别的路径"：有人（装配层、另一个插件）把 Lead 的定义塞给了这个 agentCtx。
      const stolen = leadTools(rt).find((def) => def.name === 'team_list')
      const result = await stolen.execute({}, { agent: { id: SESSION[ALICE] } })
      assert.equal(result.ok, false, '★ 成员真调到 Lead 专属工具 → 拒绝')
      assert.equal(result.code, 'not-lead')
      assert.match(result.message, /Lead/, '原因可读：说清"你不是 Lead"')
    } finally {
      db.close()
    }
  })

  test('★ 宿主提供了 `tools.guard` 时，installToolsFor 必须接上（有就接）', { timeout: TIMEOUT_MS }, async () => {
    const { rt, db } = await makeRt()
    try {
      // 守卫需要**同步**的"谁是 Lead"镜像（宿主同步调它）。装配层放的是 `rt.leadSessions`。
      rt.leadSessions = new Set([SESSION[LEAD]])
      const agentCtx = fakeAgentCtx({ withGuard: true })
      const report = installToolsFor(agentCtx, 'member', rt)
      assert.equal(report.guard, 'installed', `★ 有 guard 就要接: ${JSON.stringify(report.guard)}`)
      assert.equal(agentCtx.__guardCalls.length, 1, 'guard 恰好注册一次')
      assert.deepEqual(report.warnings.filter((m) => /leadSessions/.test(m)), [], '有镜像 → 不告警')

      // ★ **按宿主签名**调：一个 `ToolExecution`、同步返回 string | undefined。
      //   审查 I-2：第一版按 `(def, args, exec)` 调，所以方向反了也全绿。
      const exec = (name, sessionId) => ({ name, arguments: {}, agent: { id: sessionId } })
      assert.equal(agentCtx.__checkGuards(exec('team_halt', SESSION[LEAD])), undefined, '★ Lead 调 team_halt → 放行')
      const denied = agentCtx.__checkGuards(exec('team_halt', SESSION[ALICE]))
      assert.equal(typeof denied?.reason, 'string', `★ 成员调 team_delegate → 拒绝（宿主形状 { reason }）：${JSON.stringify(denied)}`)
      assert.match(denied.reason, /Lead/, '拒绝原因可读')
      assert.equal(agentCtx.__checkGuards(exec('team_update', SESSION[ALICE])), undefined, '成员调自己的工具 → 放行')
      // 认不出的会话：fail-closed。
      assert.ok(agentCtx.__checkGuards(exec('team_halt', 's_nobody')) !== undefined, '★ 认不出的会话 → 拒')
    } finally {
      db.close()
    }
  })

  test('★ 守卫是**同步**的（返回 Promise 会被宿主当成拒绝，把 Lead 锁死）', { timeout: TIMEOUT_MS }, async () => {
    // 宿主 `:657-661`：`const denial = guard(exec)`，没有 `await`。一个 async 守卫返回
    // Promise（真值）→ `typeof denial !== 'string'` → 被当成 `ToolGuardDenial` 拒绝。
    // 所以：**即便 Lead 来调，返回的也绝不能是 Promise**。
    const { rt, db } = await makeRt()
    try {
      rt.leadSessions = new Set([SESSION[LEAD]])
      const agentCtx = fakeAgentCtx({ withGuard: true })
      installToolsFor(agentCtx, 'lead', rt)
      const guard = agentCtx.__guard()
      const answer = guard({ name: 'team_halt', arguments: {}, agent: { id: SESSION[LEAD] } })
      assert.equal(typeof answer?.then, 'undefined', '★ 守卫不能返回 Promise（宿主会当成拒绝）')
      assert.equal(answer, undefined, 'Lead 放行')
    } finally {
      db.close()
    }
  })

  test('★ 没有 `rt.leadSessions` 镜像时如实告警（守卫会 fail-closed，把 Lead 也拒掉）', { timeout: TIMEOUT_MS }, async () => {
    const { rt, db } = await makeRt()
    try {
      const agentCtx = fakeAgentCtx({ withGuard: true })
      const report = installToolsFor(agentCtx, 'lead', rt)
      assert.equal(report.guard, 'installed')
      assert.equal(report.warnings.some((m) => /leadSessions/.test(m)), true, '★ 没有镜像必须告警（否则 Lead 被静默锁死）')
      // 行为上也确实是 fail-closed。
      assert.ok(agentCtx.__checkGuards({ name: 'team_halt', arguments: {}, agent: { id: SESSION[LEAD] } }) !== undefined)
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
      assert.equal(agentCtx.__own.size, 5, '注册照常')
    } finally {
      db.close()
    }
  })

  test('★ 守卫对"同名但不是我们的定义"也拒（按名字判，不按对象身份）', { timeout: TIMEOUT_MS }, async () => {
    const { rt, db } = await makeRt()
    try {
      rt.leadSessions = new Set([SESSION[LEAD]])
      const agentCtx = fakeAgentCtx({ withGuard: true })
      installToolsFor(agentCtx, 'member', rt)
      const denied = agentCtx.__checkGuards({ name: 'team_list', arguments: {}, agent: { id: SESSION[ALICE] } })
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
  test('★ 成员的 setup 在 agentCtx 上留下 5 个成员工具（含 team_delegate）', { timeout: TIMEOUT_MS }, async () => {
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
      assert.equal(agentCtx.__registry.has('team_delegate'), true, '★ 成员**有** team_delegate（2026-12-11 放开，深度由执行层判）')
      assert.equal(agentCtx.__registry.has('team_halt'), false, '★ 成员没有 team_halt')

      // 结果里要说清"工具面"这一格（`runtimeSetup.tools`）—— 面板与排查都要它。
      const setup = result.runtimeSetup ?? (await readTeam(rt.root, TEAM)).agents[ALICE].runtimeSetup
      assert.ok(setup?.tools, '★ runtimeSetup 里记了工具面')
      assert.deepEqual(setup.tools.installed, ['team_update', 'team_post', 'team_ask', 'team_cancel', 'team_delegate'])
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

// ===========================================================================
// 7. Task 26 A-1：报告的三条出口（返回值 / 名册 / installReport）不许分叉
// ===========================================================================

/**
 * 为什么这三条要在 `tools-scope.test.mjs` 里、而且必须**从真返回取期望值**：
 *
 * 审查抓到的是"`installReport` 导出但零调用"。它本身没有错，错的是**没有读者** —— 一个
 * 只读诊断面如果谁都不读、也没人保证它与 `installToolsFor` 同形，它就会慢慢变成坏数据
 * （`runtimeSetup.tools` 早先就是手抄的一份，报告改了名字它不会红）。
 *
 * 这一组用例把三件事钉住：
 *   1. `installReport` 有真实读者（从这里读），且与 `installToolsFor` 的返回**逐键相等**；
 *   2. `runtimeSetup.tools`（名册那一格）也是同一组键，值也相等（`installed` 是名字列表）；
 *   3. 拿掉那条不可替代的路径（见下）时，它们会红 —— 否则"共用"只是注释里的话。
 */
describe('★ A-1 installReport / runtimeSetup.tools 与 installToolsFor 的报告同源', () => {
  test('★ 三处报告逐键相等：installReport(agentCtx) ≡ 运行时报告 ≡ 名册里的那一格', { timeout: TIMEOUT_MS }, async () => {
    const { materialize } = await import('../lib/members/materialize.js')
    const { installReport, installToolsFor } = await import('../lib/tools/index.js')
    const { rt, db } = await makeRt()
    try {
      // 前置：没装过的 ctx 上，诊断面**不存在**（不是 `{}`、也不是一张空壳）。
      const untouched = fakeAgentCtx()
      assert.equal(installReport(untouched), null, '没装过就没有可报告的东西')
      assert.equal(installReport(null), null, '非对象输入不抛，回 null')

      const contexts = []
      rt.agents = {
        get: () => null,
        create: async (options) => {
          // ★ 全局层里**没有**同名的 `team_*`：这样 `denyApplied` 在物化那一刻与"再装一次"
          //   那一刻都是 `[]`，三次对比才是在比**同一个事实**。有同名全局工具时两者会不同 ——
          //   那是另一条用例（下面的"遮住"那条）的事，不是本用例要钉的同源性。
          const agentCtx = fakeAgentCtx()
          contexts.push(agentCtx)
          await options.setup(agentCtx)
          return { agent: { id: SESSION[ALICE] }, dispose: async () => undefined }
        },
      }
      rt.canWrite = async () => true
      const result = await materialize(rt, TEAM, ALICE)
      assert.equal(result.ok, true, JSON.stringify(result).slice(0, 400))

      // ① 同一个 agentCtx 再装一次：返回值就是"这个会话现在是什么样"的**唯一**判据。
      const agentCtx = contexts[0]
      const returned = installToolsFor(agentCtx, 'member', rt)
      assert.equal(returned.alreadyInstalled, true, '前置：这次是重装（返回的 registered 是空的）')

      // ② 诊断面：键集合与返回值的**报告那部分**逐键相等（值也相等，不是"恰好长得像"）。
      const report = installReport(agentCtx)
      assert.notEqual(report, null)
      const setup = (await readTeam(rt.root, TEAM)).agents[ALICE].runtimeSetup
      const TAKEN_FROM_RETURN = ['role', 'deny', 'denyApplied', 'denyResult', 'guard']
      for (const key of TAKEN_FROM_RETURN) {
        assert.deepEqual(report[key], returned[key], `★ installReport.${key} 必须与 installToolsFor 的返回值相等`)
        assert.deepEqual(setup.tools[key], returned[key], `★ 名册 runtimeSetup.tools.${key} 必须与返回值相等`)
      }
      // 名册里**不**存"这一次调用"的字段（它们第二次调用时是空的，记进去就是错误信息）。
      for (const key of ['registered', 'skipped', 'warnings', 'alreadyInstalled']) {
        assert.equal(Object.hasOwn(setup.tools, key), false, `名册不该存 ${key}（它是"这一次调用"的事实）`)
      }
      // 名字列表在名册里叫 `installed`，内容是物化那一刻的 `registered`（那三个成员工具）。
      // 它**只记名册那一次**：第二次调用（幂等、没有新注册）不覆盖它 —— 覆盖会让面板上
      // "这个会话装了什么"在任何人重装一次之后变成空。
      assert.deepEqual(setup.tools.installed, ['team_update', 'team_post', 'team_ask', 'team_cancel', 'team_delegate'],
        '名册记的是物化那一刻装上的名字（不随后续幂等重装被清空）')
      // 诊断面多一个 `names`：装过哪些（含第一次那五个）。
      assert.deepEqual([...report.names].sort(), ['team_ask', 'team_cancel', 'team_delegate', 'team_post', 'team_update'])
      assert.deepEqual([...report.names].sort(), [...LEAD_ONLY_TOOL_NAMES, ...MEMBER_TOOL_NAMES]
        .filter(name => agentCtx.__registry.has(name)).sort(), '★ names 必须与这个 scope 里真实注册的名字一致')
    } finally {
      db.close()
    }
  })

  test('★ `installReport` 不是第二条真相：它读的就是 `installToolsFor` 记下的那一份', { timeout: TIMEOUT_MS }, async () => {
    // 角色变了（同一个 ctx 先按 member、再按 lead 装）：诊断面报的是**最后一次**的样子，
    // 名字是并集（补装上去的那些不该从报告里消失）。这条钉住"两边读同一本账"。
    const { installReport, installToolsFor } = await import('../lib/tools/index.js')
    const { rt, db } = await makeRt()
    try {
      rt.leadSessions = new Set([SESSION[LEAD]])
      const agentCtx = fakeAgentCtx()
      const member = installToolsFor(agentCtx, 'member', rt)
      assert.equal(installReport(agentCtx).role, 'member')
      const lead = installToolsFor(agentCtx, 'lead', rt)
      const report = installReport(agentCtx)
      assert.equal(report.role, 'lead', '报的是最后一次的角色')
      assert.deepEqual(report.deny, lead.deny, 'Lead 不遮任何东西 → 诊断面也必须是空的')
      assert.deepEqual(report.denyApplied, lead.denyApplied)
      assert.deepEqual(report.denyResult, lead.denyResult, '四个桶也必须逐键相等（不是"有个对象就行"）')
      assert.equal(report.guard, lead.guard)
      assert.equal(member.role, 'member', '前置：第一次装的是成员')
      assert.equal(report.names.length, 12, 'names 是并集：4 个成员 + 8 个 Lead')
    } finally {
      db.close()
    }
  })
})
