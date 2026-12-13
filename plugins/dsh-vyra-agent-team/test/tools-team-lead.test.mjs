/**
 * `team_lead` 工具的测试 —— 普通会话认领团队、解绑、以及"改动要二次确认"。
 *
 * ## 要钉住的东西
 *
 * 1. **认领之后工具面出现**：`team_lead` 把这条会话登记成 Lead，并**当场**把七个
 *    `team_*` 注册到 `exec.agent.ctx`（不用等下一轮）。
 * 2. **认领之前看不到**：没认领的会话调用 `team_list` 一律 `unknown-session`。
 * 3. **不跨团队**：认领 A 之后再认领 B 被拒（`session-busy`）。
 * 4. **解绑**：`release: true` 把会话摘掉，工具不再可用。
 * 5. **改动要二次确认**：`team_halt` 没有 `confirm: true` 时拒绝，且**不写名册**。
 *
 * ## 纪律
 *
 * `exec` 是**假**的，但形状照宿主：`exec.agent` 是活体会话对象（`id` + `ctx.tools`），
 * `exec.agent.ctx` 是 agent 作用域 ctx。rt 是真的（真临时目录、真锁、真名册）。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { LEAD_TOOL_CODE } from '../lib/tools/lead.js'
import { leadTools } from '../lib/tools/lead.js'
import { installToolsFor } from '../lib/tools/index.js'
import { __addAgent, emptyTeam, readTeam, writeTeam } from '../lib/state/team.js'
import { acquire, isHeld, release } from '../lib/state/lock.js'

const TIMEOUT_MS = 5000

const TEAM_A = 't_000000aa'
const TEAM_B = 't_000000bb'
const LEAD_A = 'a_000000a1'
const LEAD_B = 'a_000000b1'
const ALICE = 'a_000000a2'

const dirs = []
async function tempRoot() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vyra-agent-team-teamlead-'))
  dirs.push(dir)
  return dir
}
after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

/** 一个 agent 作用域 ctx（宿主 `agent.ctx`）：只需 `tools.register` 与 `tools.schemas`。 */
function fakeAgentCtx() {
  const own = new Map()
  return {
    ctx: {},
    tools: {
      register(def) {
        own.set(def.name, def)
        return () => { own.delete(def.name) }
      },
      schemas() {
        return [...own.keys()].map((name) => ({ name }))
      },
      view: () => ({ visible: new Map([...own]), restrictableNames: new Set() }),
    },
    systemPrompt: { section: () => undefined },
    __own: own,
  }
}

/** 一个假的活体会话：`exec.agent`（宿主 `Agent`）的最小形状。 */
function fakeAgent(sessionId) {
  const ctx = fakeAgentCtx()
  return {
    id: sessionId,
    session: { id: sessionId },
    ctx,
    __ctx: ctx,
    /** 宿主 `checkGuards` 的同构（用不上，但工具不该因为缺它而崩）。 */
  }
}

async function makeRt() {
  const root = await tempRoot()
  const held = await acquire(root, { jitter: 0 })
  assert.equal(held.readOnly, false)
  await writeTeam(root, TEAM_A, buildTeam({ id: TEAM_A, name: '前端重构', leadId: LEAD_A, extra: [
    { id: ALICE, name: 'Alice', persona: '你是 Alice。' },
  ] }))
  await writeTeam(root, TEAM_B, buildTeam({ id: TEAM_B, name: '后端迁移', leadId: LEAD_B }))

  const rt = {
    root,
    readTeam: (teamId) => readTeam(root, teamId),
    async writeTeam(teamId, team) { await writeTeam(root, teamId, team) },
    async mutateTeam(teamId, fn) {
      const team = await readTeam(root, teamId)
      const result = await fn(team)
      await writeTeam(root, teamId, team)
      return result
    },
    listTeams: async () => ({
      teams: [
        { id: TEAM_A, name: '前端重构', createdAt: 1 },
        { id: TEAM_B, name: '后端迁移', createdAt: 2 },
      ],
      skipped: [],
    }),
    teams: async () => ([
      { id: TEAM_A, name: '前端重构', leadId: LEAD_A, workspaceId: 'default', phase: 'running', halted: false },
      { id: TEAM_B, name: '后端迁移', leadId: LEAD_B, workspaceId: 'default', phase: 'running', halted: false },
    ]),
    async locate(sessionId) {
      if (typeof sessionId !== 'string' || sessionId === '') return null
      for (const teamId of [TEAM_A, TEAM_B]) {
        const team = await readTeam(root, teamId).catch(() => null)
        if (team === null) continue
        for (const record of Object.values(team.agents ?? {})) {
          if (record?.sessionId === sessionId) {
            return { teamId: team.id, agentId: record.id, isLead: record.id === team.leadId }
          }
        }
      }
      return null
    },
    isHeld: () => isHeld(root, process.pid),
    db: async () => null,
    warn: () => undefined,
    now: () => 1_800_000_000_000,
  }
  return { rt, root }
}

function buildTeam({ id, name, leadId, extra = [] }) {
  const team = emptyTeam({ id, name, leadId, workspaceId: 'default', createdAt: 1_733_011_200_000 })
  team.phase = 'running'
  assert.equal(__addAgent(team, { id: leadId, name: 'Lead', isLead: true, persona: '你是队长。' }).ok, true)
  for (const spec of extra) assert.equal(__addAgent(team, spec).ok, true)
  return team
}

/** 找到某个工具定义并执行它。 */
function toolByName(rt, name) {
  const def = leadTools(rt).find((entry) => entry.name === name)
  assert.ok(def !== undefined, `没有 ${name} 定义`)
  return def
}

// ===========================================================================
// 1. 认领
// ===========================================================================

describe('team_lead：普通会话认领团队', () => {
  test('★ 认领之后 locate 认得出，并且八个团队工具当场注册到 agent.ctx', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    const agent = fakeAgent('session-normal-01')
    const result = await toolByName(rt, 'team_lead').execute({ teamId: TEAM_A }, { agent })

    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(result.teamId, TEAM_A)
    assert.deepEqual(await rt.locate('session-normal-01'), { teamId: TEAM_A, agentId: LEAD_A, isLead: true })

    const names = [...agent.__ctx.__own.keys()].sort()
    assert.deepEqual(names, [
      'team_approve', 'team_ask', 'team_cancel', 'team_delegate', 'team_halt', 'team_lead', 'team_list',
      'team_plan', 'team_post', 'team_resume', 'team_status', 'team_update',
    ])
  })

  test('★ 认领之前调用 team_list → unknown-session（一个团队工具都没有）', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    const agent = fakeAgent('session-normal-02')
    const result = await toolByName(rt, 'team_list').execute({}, { agent })
    assert.equal(result.ok, false)
    assert.equal(result.code, LEAD_TOOL_CODE.UNKNOWN_SESSION)
  })

  test('★ 不跨团队：认领 A 之后再认领 B → session-busy', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    const agent = fakeAgent('session-normal-03')
    assert.equal((await toolByName(rt, 'team_lead').execute({ teamId: TEAM_A }, { agent })).ok, true)
    const second = await toolByName(rt, 'team_lead').execute({ teamId: TEAM_B }, { agent })
    assert.equal(second.ok, false)
    assert.equal(second.code, 'session-busy')
    assert.deepEqual(await rt.locate('session-normal-03'), { teamId: TEAM_A, agentId: LEAD_A, isLead: true })
  })

  test('★ release:true → 解绑，team_list 又回到 unknown-session', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    const agent = fakeAgent('session-normal-04')
    await toolByName(rt, 'team_lead').execute({ teamId: TEAM_A }, { agent })
    const released = await toolByName(rt, 'team_lead').execute({ release: true }, { agent })
    assert.equal(released.ok, true, JSON.stringify(released))
    assert.equal(await rt.locate('session-normal-04'), null)
    const after = await toolByName(rt, 'team_list').execute({}, { agent })
    assert.equal(after.code, LEAD_TOOL_CODE.UNKNOWN_SESSION)
  })

  test('认领时宿主没给 agent.ctx → 认领成功但如实报 no-scope', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    const result = await toolByName(rt, 'team_lead').execute({ teamId: TEAM_A }, { agent: { id: 'session-normal-05' } })
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(result.toolsInstalled, false)
    assert.equal(typeof result.toolsNote, 'string')
  })

  test('takeover 也要显式：别的会话占着 Lead 位置 → session-taken', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    await toolByName(rt, 'team_lead').execute({ teamId: TEAM_A }, { agent: fakeAgent('session-normal-06') })
    const result = await toolByName(rt, 'team_lead').execute({ teamId: TEAM_A }, { agent: fakeAgent('session-normal-07') })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'session-taken')
  })
})

// ===========================================================================
// 2. 二次确认
// ===========================================================================

describe('改动类操作要二次确认', () => {
  test('★ team_halt 不带 confirm → 拒绝，且名册一个字节都没变', { timeout: TIMEOUT_MS }, async () => {
    const { rt, root } = await makeRt()
    const agent = fakeAgent('session-normal-10')
    await toolByName(rt, 'team_lead').execute({ teamId: TEAM_A }, { agent })
    const before = await readFile(join(root, 'teams', `${TEAM_A}.json`), 'utf8')

    const refused = await toolByName(rt, 'team_halt').execute({ reason: '收工' }, { agent })
    assert.equal(refused.ok, false)
    assert.equal(refused.code, LEAD_TOOL_CODE.NEEDS_CONFIRM)
    assert.equal(await readFile(join(root, 'teams', `${TEAM_A}.json`), 'utf8'), before)
  })

  test('★ team_halt 带 confirm:true → 真的停', { timeout: TIMEOUT_MS }, async () => {
    const { rt, root } = await makeRt()
    const agent = fakeAgent('session-normal-11')
    await toolByName(rt, 'team_lead').execute({ teamId: TEAM_A }, { agent })
    const halted = await toolByName(rt, 'team_halt').execute({ reason: '收工', confirm: true }, { agent })
    assert.equal(halted.ok, true, JSON.stringify(halted))
    assert.equal((await readTeam(root, TEAM_A)).halted, true)
  })

  test('confirm 必须是布尔 true：字符串 "true" 不算', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    const agent = fakeAgent('session-normal-12')
    await toolByName(rt, 'team_lead').execute({ teamId: TEAM_A }, { agent })
    const refused = await toolByName(rt, 'team_halt').execute({ confirm: 'true' }, { agent })
    assert.equal(refused.ok, false)
    assert.equal(refused.code, LEAD_TOOL_CODE.NEEDS_CONFIRM)
  })
})

// ===========================================================================
// 3. 与 installToolsFor 的关系
// ===========================================================================

describe('工具面一致性', () => {
  test('★ 认领装上的名字与 installToolsFor("lead") 的注册表逐字相同', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    const claimed = fakeAgent('session-normal-20')
    await toolByName(rt, 'team_lead').execute({ teamId: TEAM_A }, { agent: claimed })

    const direct = fakeAgentCtx()
    const report = installToolsFor(direct, 'lead', rt)

    assert.deepEqual([...claimed.__ctx.__own.keys()].sort(), [...direct.__own.keys()].sort())
    assert.deepEqual([...claimed.__ctx.__own.keys()].sort(), [...report.registered].sort())
  })
})
