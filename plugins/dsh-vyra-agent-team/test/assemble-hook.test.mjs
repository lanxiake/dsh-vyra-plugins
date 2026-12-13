/**
 * `system-prompt/assemble` 钩子的测试 —— 普通会话的**兜底**注入点。
 *
 * ## 为什么需要钩子（而不是只靠 `team_lead` 里的当场注册）
 *
 * `team_lead` 的 execute 已经能把工具装到 `exec.agent.ctx` 上，但有三条路走不到那里：
 *
 * 1. 宿主没把 `agent.ctx` 交给工具调用（`exec.agent.ctx` 缺失）；
 * 2. 插件重载 / 宿主重装之后，原来注册的定义跟着作用域一起没了；
 * 3. 会话在**另一个** DSH 窗口认领过，这个窗口第一次跑它时工具面是空的。
 *
 * 钩子在每一轮系统提示词装配时都会被调到（`context.agent` 是公开契约：
 * `dsh-agent/src/runtime-types.ts:18-25`），拿 `agent.ctx.tools.register` 补一次即可。
 *
 * ## 要钉住的东西
 *
 * 1. **契约**：`context.agent` 缺席（诊断装配）时不做事、不抛。
 * 2. **只给 Lead 装**：没认领的会话**不**装任何 `team_*`（用户选了"显式认领"，不许隐式常驻）。
 * 3. **幂等**：同一轮被调多次只注册一次（`installToolsFor` 的 WeakMap 记账）。
 * 4. **成员不重复装**：物化出来的成员会话已经装过了，钩子不该重复注册。
 * 5. **出错不打断装配**：注册抛错时钩子必须照常 `next()` —— 一个工具装不上不能把整轮对话弄死。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { createAssembleHook } from '../lib/session/assemble-hook.js'
import { claimSession } from '../lib/session/claim.js'
import { __addAgent, emptyTeam, readTeam, writeTeam } from '../lib/state/team.js'
import { acquire } from '../lib/state/lock.js'

const TIMEOUT_MS = 5000

const TEAM = 't_000000aa'
const LEAD = 'a_000000a1'
const ALICE = 'a_000000a2'
const SESSION_ONE = 'session-hook-0001'
const SESSION_MEMBER = 'session-hook-0002'

const dirs = []
async function tempRoot() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vyra-agent-team-hook-'))
  dirs.push(dir)
  return dir
}
after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

/** 一条假会话的 agent 作用域 ctx。 */
function fakeAgent(sessionId) {
  const own = new Map()
  const ctx = {
    ctx: {},
    tools: {
      register(def) {
        own.set(def.name, def)
        return () => { own.delete(def.name) }
      },
      schemas() { return [...own.keys()].map((name) => ({ name })) },
      view: () => ({ visible: new Map([...own]), restrictableNames: new Set() }),
    },
    systemPrompt: { section: () => undefined },
    __own: own,
  }
  return { id: sessionId, session: { id: sessionId }, ctx }
}

async function makeRt() {
  const root = await tempRoot()
  const held = await acquire(root, { jitter: 0 })
  assert.equal(held.readOnly, false)
  const team = emptyTeam({ id: TEAM, name: '前端重构', leadId: LEAD, workspaceId: 'default', createdAt: 1_733_011_200_000 })
  team.phase = 'running'
  assert.equal(__addAgent(team, { id: LEAD, name: 'Lead', isLead: true, persona: '你是队长。' }).ok, true)
  assert.equal(__addAgent(team, { id: ALICE, name: 'Alice', persona: '你是 Alice。' }).ok, true)
  await writeTeam(root, TEAM, team)

  const rt = {
    root,
    readTeam: (teamId) => readTeam(root, teamId),
    async writeTeam(teamId, t) { await writeTeam(root, teamId, t) },
    async mutateTeam(teamId, fn) {
      const t = await readTeam(root, teamId)
      const result = await fn(t)
      await writeTeam(root, teamId, t)
      return result
    },
    teams: async () => ([{ id: TEAM, name: '前端重构', leadId: LEAD, workspaceId: 'default', phase: 'running', halted: false }]),
    listTeams: async () => ({ teams: [{ id: TEAM, name: '前端重构', createdAt: 1 }], skipped: [] }),
    async locate(sessionId) {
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
  return { rt, root }
}

/** 跑一次钩子；返回 `next()` 被调了几次。 */
async function runHook(hook, context) {
  let nextCalls = 0
  const assembly = { sections: [], contexts: [], variables: {} }
  const result = await hook(assembly, context, async () => {
    nextCalls += 1
    return assembly
  })
  return { result, nextCalls }
}

describe('system-prompt/assemble 钩子', () => {
  test('★ context.agent 缺席（诊断装配）→ 直接 next()，不做事不抛', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    const hook = createAssembleHook(rt)
    const { nextCalls } = await runHook(hook, {})
    assert.equal(nextCalls, 1)
  })

  test('★ 没认领的会话：一个 team_* 都不装（显式认领，不许隐式常驻）', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    const hook = createAssembleHook(rt)
    const agent = fakeAgent('session-not-claimed')
    await runHook(hook, { agent })
    assert.deepEqual([...agent.ctx.__own.keys()], [])
  })

  test('★ 认领过的会话：钩子把 Lead 工具补上（兜底那条路）', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    await claimSession(rt, { sessionId: SESSION_ONE, teamId: TEAM })
    const hook = createAssembleHook(rt)
    const agent = fakeAgent(SESSION_ONE)
    await runHook(hook, { agent })
    const names = [...agent.ctx.__own.keys()].sort()
    assert.deepEqual(names, [
      'team_approve', 'team_ask', 'team_cancel', 'team_delegate', 'team_halt', 'team_lead', 'team_list',
      'team_plan', 'team_post', 'team_resume', 'team_status', 'team_update',
    ])
  })

  test('★ 幂等：连跑三轮，注册的还是那几个（不重复注册、不报 already registered）', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    await claimSession(rt, { sessionId: SESSION_ONE, teamId: TEAM })
    const hook = createAssembleHook(rt)
    const agent = fakeAgent(SESSION_ONE)
    for (let round = 0; round < 3; round += 1) await runHook(hook, { agent })
    assert.equal(agent.ctx.__own.size, 12)
  })

  test('★ 成员会话：钩子不重复装（物化时已经装过 4 个）', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    // 模拟"物化出来的成员会话"：名册上 Alice 的 sessionId，工具面已有 4 个成员工具。
    await rt.mutateTeam(TEAM, (team) => { team.agents[ALICE].sessionId = SESSION_MEMBER })
    const agent = fakeAgent(SESSION_MEMBER)
    for (const name of ['team_update', 'team_post', 'team_ask', 'team_cancel']) {
      agent.ctx.tools.register({ name, description: '', parameters: {}, output: { schema: {}, render: () => [] }, execute: async () => ({ ok: true }) })
    }
    const hook = createAssembleHook(rt)
    await runHook(hook, { agent })
    // 成员会话**不该**长出 Lead 工具（那是隔离的第一层）。
    assert.deepEqual([...agent.ctx.__own.keys()].sort(), ['team_ask', 'team_cancel', 'team_post', 'team_update'])
  })

  test('★ 注册抛错时照常 next()：一个工具装不上不能把整轮对话弄死', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    await claimSession(rt, { sessionId: SESSION_ONE, teamId: TEAM })
    const hook = createAssembleHook(rt)
    const agent = fakeAgent(SESSION_ONE)
    agent.ctx.tools.register = () => { throw new Error('boom') }
    const { nextCalls } = await runHook(hook, { agent })
    assert.equal(nextCalls, 1)
  })

  test('★ context.agent 没有 ctx（形状不对）→ 也照常 next()', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    await claimSession(rt, { sessionId: SESSION_ONE, teamId: TEAM })
    const hook = createAssembleHook(rt)
    const { nextCalls } = await runHook(hook, { agent: { id: SESSION_ONE } })
    assert.equal(nextCalls, 1)
  })
})
