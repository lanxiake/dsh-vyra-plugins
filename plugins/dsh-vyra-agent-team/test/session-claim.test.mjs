/**
 * 会话认领（`lib/session/claim.js`）的测试 —— P1「普通会话 = 团队 Lead」。
 *
 * ## 要钉住的东西
 *
 * 1. **认领就是写名册**：认领之后 `rt.locate(sessionId)` 立刻答得出"我是 Lead"。
 * 2. **不跨团队**：一个会话同时只能驱动一支团队；第二支要么被拒（`session-busy`），要么显式解绑。
 * 3. **幂等**：同一条会话认领同一支团队两次，第二次是 `reused`，不重写、不报错。
 * 4. **只读窗口**：没有写权时拒绝，且名册一个字节都不变。
 * 5. **不抢别人的 Lead 会话**：某支团队的 Lead 会话已经绑在**另一个**活会话上时，
 *    直接改绑会让原来那条会话失去身份 —— 必须显式 `takeover: true`。
 *
 * ## 纪律
 *
 * 全部驱动真实导出（`lib/session/claim.js`），只有 `rt` 是夹具：数据根是真的临时目录，
 * 写权是真实的锁文件，`locate` 用的是与装配层同构的实现（读名册建索引）。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import {
  CLAIM_REASON,
  claimSession,
  findClaim,
  releaseSession,
} from '../lib/session/claim.js'
import { acquire, isHeld, release } from '../lib/state/lock.js'
import { __addAgent, emptyTeam, readTeam, writeTeam } from '../lib/state/team.js'

const TIMEOUT_MS = 5000

const TEAM_A = 't_000000aa'
const TEAM_B = 't_000000bb'
const LEAD_A = 'a_000000a1'
const LEAD_B = 'a_000000b1'
const ALICE = 'a_000000a2'

const SESSION_ONE = 'session-one-0001'
const SESSION_TWO = 'session-two-0002'

const dirs = []
async function tempRoot() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vyra-agent-team-claim-'))
  dirs.push(dir)
  return dir
}
after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

/**
 * 一个真实的 rt：真临时目录、真写权、真名册。
 *
 * `locate` 与装配层（`index.js` 的 `rebuildSessionIndex`）同构：按 `agents[*].sessionId` 建索引。
 * 这样"认领之后 locate 答得出来"是一条**真的**断言，而不是夹具自己编的。
 */
async function makeRt({ writable = true } = {}) {
  const root = await tempRoot()
  // 种子数据必须先写：`writeTeam` 的门禁读的是锁文件，没有写权时一个字节都写不进去。
  // 所以"只读窗口"这个夹具的做法是：**先**持锁写好种子，**再把写权交给另一个活着的进程**
  // （父进程 pid 一定活着），本进程之后的重试就会一直退让 —— 这才叫"另一个窗口在写"。
  const held = await acquire(root, { jitter: 0 })
  assert.equal(held.readOnly, false, '前置条件：本进程应拿到写权')
  await writeTeam(root, TEAM_A, buildTeam({ id: TEAM_A, name: '前端重构', leadId: LEAD_A, extra: [
    { id: ALICE, name: 'Alice', persona: '你是 Alice。' },
  ] }))
  await writeTeam(root, TEAM_B, buildTeam({ id: TEAM_B, name: '后端迁移', leadId: LEAD_B }))
  if (!writable) {
    await release(root, { __pid: process.pid })
    await writeFile(join(root, 'state.lock'), JSON.stringify({ pid: process.ppid, at: Date.now() }), 'utf8')
  }

  const rt = {
    root,
    readTeam: (teamId) => readTeam(root, teamId),
    async writeTeam(teamId, team) {
      await writeTeam(root, teamId, team)
    },
    async mutateTeam(teamId, fn) {
      // 与装配层同一个写入口；这里不引 `mutateTeam` 是为了让"没写权时抛错"照原样冒出来。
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
    warn: () => undefined,
    now: () => 1_800_000_000_000,
    // 装配层的 `rt.isHeld` 就是 `isHeld(root, process.pid)`（`index.js:431-440` 包了一层重试）。
    isHeld: () => isHeld(root, process.pid),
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

// ===========================================================================
// 1. 认领 = 写名册
// ===========================================================================

describe('claimSession：认领把会话写进名册，locate 立刻认得出', () => {
  test('★ 认领之后 rt.locate 答「我是这支团队的 Lead」', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    const result = await claimSession(rt, { sessionId: SESSION_ONE, teamId: TEAM_A })
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(result.teamId, TEAM_A)
    assert.equal(result.leadId, LEAD_A)
    assert.equal(result.reused, false)

    assert.deepEqual(await rt.locate(SESSION_ONE), { teamId: TEAM_A, agentId: LEAD_A, isLead: true })
  })

  test('★ 认领写的是名册上的那个 Lead 记录（agents[leadId].sessionId）', { timeout: TIMEOUT_MS }, async () => {
    const { rt, root } = await makeRt()
    await claimSession(rt, { sessionId: SESSION_ONE, teamId: TEAM_A })
    const team = await readTeam(root, TEAM_A)
    assert.equal(team.agents[LEAD_A].sessionId, SESSION_ONE)
    assert.equal(team.leadId, LEAD_A)
    // 成员记录不受影响：认领不是物化，它不改别人的会话。
    assert.equal(team.agents[ALICE].sessionId, null)
  })

  test('认领记一笔 claimedSessions（谁、什么时候）', { timeout: TIMEOUT_MS }, async () => {
    const { rt, root } = await makeRt()
    await claimSession(rt, { sessionId: SESSION_ONE, teamId: TEAM_A })
    const team = await readTeam(root, TEAM_A)
    assert.ok(team.claimedSessions !== undefined, 'claimedSessions 必须存在')
    const claim = team.claimedSessions[SESSION_ONE]
    assert.ok(claim !== undefined, `claimedSessions 里要有 ${SESSION_ONE}`)
    assert.equal(claim.at, 1_800_000_000_000)
    assert.equal(typeof claim.by, 'string')
  })

  test('★ 幂等：同一条会话认领同一支团队两次 → 第二次 reused:true，名册不重写', { timeout: TIMEOUT_MS }, async () => {
    const { rt, root } = await makeRt()
    const first = await claimSession(rt, { sessionId: SESSION_ONE, teamId: TEAM_A })
    assert.equal(first.reused, false)
    const before = await readFile(join(root, 'teams', `${TEAM_A}.json`), 'utf8')
    const second = await claimSession(rt, { sessionId: SESSION_ONE, teamId: TEAM_A })
    assert.equal(second.ok, true)
    assert.equal(second.reused, true)
    const after = await readFile(join(root, 'teams', `${TEAM_A}.json`), 'utf8')
    assert.equal(after, before, '重复认领不该改写名册文件')
  })
})

// ===========================================================================
// 2. 不跨团队
// ===========================================================================

describe('不跨团队：一条会话同一时刻只驱动一支团队', () => {
  test('★ 已认领 A 之后再认领 B → session-busy，名册两边都不动', { timeout: TIMEOUT_MS }, async () => {
    const { rt, root } = await makeRt()
    await claimSession(rt, { sessionId: SESSION_ONE, teamId: TEAM_A })
    const beforeA = await readFile(join(root, 'teams', `${TEAM_A}.json`), 'utf8')
    const beforeB = await readFile(join(root, 'teams', `${TEAM_B}.json`), 'utf8')

    const second = await claimSession(rt, { sessionId: SESSION_ONE, teamId: TEAM_B })
    assert.equal(second.ok, false)
    assert.equal(second.code, CLAIM_REASON.SESSION_BUSY)
    assert.equal(second.teamId, TEAM_A, '拒绝时要告诉调用方"你已经在这支团队里"')

    assert.equal(await readFile(join(root, 'teams', `${TEAM_A}.json`), 'utf8'), beforeA)
    assert.equal(await readFile(join(root, 'teams', `${TEAM_B}.json`), 'utf8'), beforeB)
  })

  test('★ 解绑之后可以认领另一支（release → claim）', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    await claimSession(rt, { sessionId: SESSION_ONE, teamId: TEAM_A })
    const released = await releaseSession(rt, { sessionId: SESSION_ONE })
    assert.equal(released.ok, true, JSON.stringify(released))
    assert.equal(released.teamId, TEAM_A)
    assert.equal(await rt.locate(SESSION_ONE), null, '解绑之后 locate 必须答不出来')

    const again = await claimSession(rt, { sessionId: SESSION_ONE, teamId: TEAM_B })
    assert.equal(again.ok, true, JSON.stringify(again))
    assert.deepEqual(await rt.locate(SESSION_ONE), { teamId: TEAM_B, agentId: LEAD_B, isLead: true })
  })

  test('release 一条没认领过的会话 → 幂等成功（wasClaimed:false）', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    const released = await releaseSession(rt, { sessionId: SESSION_TWO })
    assert.equal(released.ok, true)
    assert.equal(released.wasClaimed, false)
  })
})

// ===========================================================================
// 3. 抢别的会话的 Lead 位置
// ===========================================================================

describe('takeover：不改绑别人正在用的 Lead 会话', () => {
  test('★ Lead 位置已被另一条会话占着 → 无 takeover 拒绝', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    await claimSession(rt, { sessionId: SESSION_ONE, teamId: TEAM_A })
    const second = await claimSession(rt, { sessionId: SESSION_TWO, teamId: TEAM_A })
    assert.equal(second.ok, false)
    assert.equal(second.code, CLAIM_REASON.SESSION_TAKEN)
    assert.equal(second.holder, SESSION_ONE)
    // 原来那条会话身份没变。
    assert.deepEqual(await rt.locate(SESSION_ONE), { teamId: TEAM_A, agentId: LEAD_A, isLead: true })
    assert.equal(await rt.locate(SESSION_TWO), null)
  })

  test('takeover:true → 改绑成功，旧会话失去身份', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    await claimSession(rt, { sessionId: SESSION_ONE, teamId: TEAM_A })
    const second = await claimSession(rt, { sessionId: SESSION_TWO, teamId: TEAM_A, takeover: true })
    assert.equal(second.ok, true, JSON.stringify(second))
    assert.equal(second.previousSessionId, SESSION_ONE)
    assert.equal(await rt.locate(SESSION_ONE), null)
    assert.deepEqual(await rt.locate(SESSION_TWO), { teamId: TEAM_A, agentId: LEAD_A, isLead: true })
  })
})

// ===========================================================================
// 4. 只读窗口
// ===========================================================================

describe('写权：没有写权时认领被拒，名册不变', () => {
  test('★ 只读窗口 → read-only，且 locate 仍然答不出来', { timeout: TIMEOUT_MS }, async () => {
    const { rt, root } = await makeRt({ writable: false })
    const before = await readFile(join(root, 'teams', `${TEAM_A}.json`), 'utf8')
    const result = await claimSession(rt, { sessionId: SESSION_ONE, teamId: TEAM_A })
    assert.equal(result.ok, false)
    assert.equal(result.code, CLAIM_REASON.READ_ONLY)
    assert.equal(await readFile(join(root, 'teams', `${TEAM_A}.json`), 'utf8'), before)
    assert.equal(await rt.locate(SESSION_ONE), null)
  })
})

// ===========================================================================
// 5. 参数校验与查找
// ===========================================================================

describe('参数与查找', () => {
  test('缺 sessionId / teamId → invalid，不读盘', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    assert.equal((await claimSession(rt, { teamId: TEAM_A })).code, CLAIM_REASON.INVALID)
    assert.equal((await claimSession(rt, { sessionId: SESSION_ONE })).code, CLAIM_REASON.INVALID)
  })

  test('不存在的团队 → team-not-found', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    const result = await claimSession(rt, { sessionId: SESSION_ONE, teamId: 't_0000dead' })
    assert.equal(result.ok, false)
    assert.equal(result.code, CLAIM_REASON.TEAM_NOT_FOUND)
  })

  test('findClaim：答得出"这条会话属于哪支团队"，没认领过答 null', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    await claimSession(rt, { sessionId: SESSION_ONE, teamId: TEAM_A })
    const found = await findClaim(rt, SESSION_ONE)
    assert.ok(found !== null)
    assert.equal(found.teamId, TEAM_A)
    assert.equal(found.leadId, LEAD_A)
    assert.equal(await findClaim(rt, SESSION_TWO), null)
  })
})

// ---------------------------------------------------------------------------
// 2026-12-04：认领 / 解绑要同步维护 Lead 会话镜像（执行层守卫读它）
// ---------------------------------------------------------------------------

describe('Lead 会话镜像', () => {
  test('★ 认领把会话写进 rt.leadSessions；解绑把它摘掉', { timeout: 5000 }, async () => {
    const { rt } = await makeRt()
    rt.leadSessions = new Map()

    const claimed = await claimSession(rt, { sessionId: SESSION_ONE, teamId: TEAM_A })
    assert.equal(claimed.ok, true, JSON.stringify(claimed))
    assert.equal(rt.leadSessions.has(SESSION_ONE), true, '认领之后守卫要认得出这条会话')
    assert.equal(rt.leadSessions.get(SESSION_ONE), TEAM_A)

    const released = await releaseSession(rt, { sessionId: SESSION_ONE })
    assert.equal(released.ok, true, JSON.stringify(released))
    assert.equal(rt.leadSessions.has(SESSION_ONE), false, '解绑之后不能再被当成 Lead')
  })

  test('★ 换绑（takeover）时旧会话从镜像里摘掉，只留新的', { timeout: 5000 }, async () => {
    const { rt } = await makeRt()
    rt.leadSessions = new Map()
    await claimSession(rt, { sessionId: SESSION_ONE, teamId: TEAM_A })
    const taken = await claimSession(rt, { sessionId: SESSION_TWO, teamId: TEAM_A, takeover: true })
    assert.equal(taken.ok, true, JSON.stringify(taken))
    assert.equal(rt.leadSessions.has(SESSION_TWO), true)
    assert.equal(rt.leadSessions.has(SESSION_ONE), false, '被接管的那条会话不再是 Lead')
  })
})
