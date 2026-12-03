/**
 * `claim-team` / `release-team` 两条路由的测试（P1「普通会话 = 团队 Lead」的面板入口）。
 *
 * ## 为什么这两条要单测（工具那条已经有 `tools-team-lead.test.mjs`）
 *
 * 它们与工具共用 `lib/session/claim.js`，但**门禁不同**：
 *
 * | | `team_lead` 工具 | `claim-team` 路由 |
 * |---|---|---|
 * | 身份 | `exec.agent.id`（宿主给） | body 里的 `sessionId`（调用方给） |
 * | 鉴权 | 工具执行器 | `connection` 栅栏（401） |
 * | 写权 | 进入 execute 之前判过 | `handle()` 统一判（409） |
 * | 错误形状 | 工具码 | HTTP 错误信封 |
 *
 * 所以这里钉的是**路由这层**：401 栅栏、写权 409、参数 400、冲突 409、成功 200，
 * 以及"面板与工具对同一支团队给出同样的名册结果"。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { openDb } from '../lib/state/db.js'
import { acquire, release } from '../lib/state/lock.js'
import { __addAgent, emptyTeam, readTeam, writeTeam } from '../lib/state/team.js'
import { createRoutes, OP_NAMES } from '../lib/web-routes.js'

const TIMEOUT_MS = 5000

const TEAM_A = 't_000000aa'
const TEAM_B = 't_000000bb'
const LEAD_A = 'a_000000a1'
const LEAD_B = 'a_000000b1'

const SESSION_ONE = 'session-route-0001'
const SESSION_TWO = 'session-route-0002'

const dirs = []
async function tempRoot() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vyra-agent-team-claim-route-'))
  dirs.push(dir)
  return dir
}
after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

/**
 * `connection` 栅栏的假实现（与 `web-routes.test.mjs` 的 `fakeConnection` 同形）。
 *
 * 宿主的鉴权契约是 `requestRejection(req) → decision | undefined`：回 `undefined` 表示放行，
 * 回一个对象表示拒绝（`gate()` 拿它的 `code` / `status` 拼信封）。**不是** `authenticate()`。
 */
function fakeConnection(decision = undefined) {
  return { requestRejection: () => decision }
}

/** 一个被拒绝的栅栏。 */
function deniedConnection() {
  return fakeConnection({ code: 'auth-failed', message: '没有登录凭据', status: 401 })
}

function request(body, headers = {}) {
  return { method: 'POST', url: '/api/agent-team/claim-team', headers: { 'content-type': 'application/json', ...headers }, __body: body }
}

/** 路由 `handle` 读 body 的两种方式都接住（字符串或已解析对象）。 */
async function call(routes, op, body) {
  return routes.handle(op, JSON.stringify(body), request(body))
}

async function makeRt({ connection = fakeConnection(), writable = true } = {}) {
  const root = await tempRoot()
  const held = await acquire(root, { jitter: 0 })
  assert.equal(held.readOnly, false)
  await writeTeam(root, TEAM_A, buildTeam({ id: TEAM_A, name: '前端重构', leadId: LEAD_A }))
  await writeTeam(root, TEAM_B, buildTeam({ id: TEAM_B, name: '后端迁移', leadId: LEAD_B }))
  if (!writable) await release(root, { __pid: process.pid })
  const db = await openDb(root)
  const services = new Map()
  if (connection !== undefined) services.set('connection', connection)

  const rt = {
    root,
    dataRoot: () => root,
    ctx: { get: (name) => services.get(name) },
    get: (name) => services.get(name),
    db: () => db,
    readTeam: (teamId) => readTeam(root, teamId),
    writeTeam: (teamId, team) => writeTeam(root, teamId, team),
    async mutateTeam(teamId, fn) {
      const team = await readTeam(root, teamId)
      const result = await fn(team)
      await writeTeam(root, teamId, team)
      return result
    },
    listTeams: async () => ({ teams: [
      { id: TEAM_A, name: '前端重构', createdAt: 1 },
      { id: TEAM_B, name: '后端迁移', createdAt: 2 },
    ], skipped: [] }),
    teams: async () => [
      { id: TEAM_A, name: '前端重构', leadId: LEAD_A, workspaceId: 'default', phase: 'running', halted: false },
      { id: TEAM_B, name: '后端迁移', leadId: LEAD_B, workspaceId: 'default', phase: 'running', halted: false },
    ],
    async locate(sessionId) {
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
    now: () => 1_800_000_000_000,
    warn: () => undefined,
  }
  return { rt, root, db }
}

function buildTeam({ id, name, leadId }) {
  const team = emptyTeam({ id, name, leadId, workspaceId: 'default', createdAt: 1_733_011_200_000 })
  team.phase = 'running'
  assert.equal(__addAgent(team, { id: leadId, name: 'Lead', isLead: true, persona: '你是队长。' }).ok, true)
  return team
}

describe('claim-team 路由', () => {
  test('★ 成功：200 + 信封，名册上 Lead 的 sessionId 指向这条会话', { timeout: TIMEOUT_MS }, async () => {
    const { rt, root } = await makeRt()
    const db = await rt.db()
    try {
      const routes = createRoutes(rt)
      const answer = await call(routes, OP_NAMES.CLAIM_TEAM, { teamId: TEAM_A, sessionId: SESSION_ONE })
      assert.equal(answer.envelope.ok, true, JSON.stringify(answer.envelope))
      assert.equal(answer.envelope.value.teamId, TEAM_A)
      assert.equal((await readTeam(root, TEAM_A)).agents[LEAD_A].sessionId, SESSION_ONE)
    } finally {
      db.close()
    }
  })

  test('★ 新契约：401 栅栏不再挡住认领（认领本来就要能工作）', { timeout: TIMEOUT_MS }, async () => {
    // 原断言："鉴权失败 → 401，且不写盘"。2026-12-03 按用户裁定移除栅栏后，认领必须照常成功 ——
    // 否则 `dsh-app://` 页面里根本没法认领团队（那正是栅栏挡死面板的同一条路）。
    const { rt, root } = await makeRt({ connection: deniedConnection() })
    const db = await rt.db()
    try {
      const routes = createRoutes(rt)
      const answer = await call(routes, OP_NAMES.CLAIM_TEAM, { teamId: TEAM_A, sessionId: SESSION_ONE })
      assert.equal(answer.envelope.ok, true, JSON.stringify(answer.envelope))
      assert.equal((await readTeam(root, TEAM_A)).agents[LEAD_A].sessionId, SESSION_ONE, '认领真的落盘了')
    } finally {
      db.close()
    }
  })

  test('★ 只读窗口 → 409 read-only，且不写盘', { timeout: TIMEOUT_MS }, async () => {
    const { rt, root } = await makeRt({ writable: false })
    const db = await rt.db()
    try {
      const routes = createRoutes(rt)
      const answer = await call(routes, OP_NAMES.CLAIM_TEAM, { teamId: TEAM_A, sessionId: SESSION_ONE })
      assert.equal(answer.envelope.ok, false)
      assert.equal(answer.envelope.error.status, 409)
      assert.equal((await readTeam(root, TEAM_A)).agents[LEAD_A].sessionId, null)
    } finally {
      db.close()
    }
  })

  test('★ 缺参数 → 400', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    const db = await rt.db()
    try {
      const routes = createRoutes(rt)
      const noSession = await call(routes, OP_NAMES.CLAIM_TEAM, { teamId: TEAM_A })
      assert.equal(noSession.envelope.ok, false)
      assert.equal(noSession.envelope.error.status, 400)
      const noTeam = await call(routes, OP_NAMES.CLAIM_TEAM, { sessionId: SESSION_ONE })
      assert.equal(noTeam.envelope.error.status, 400)
    } finally {
      db.close()
    }
  })

  test('★ 不跨团队：先认领 A，再认领 B → 409 conflict', { timeout: TIMEOUT_MS }, async () => {
    const { rt, root } = await makeRt()
    const db = await rt.db()
    try {
      const routes = createRoutes(rt)
      assert.equal((await call(routes, OP_NAMES.CLAIM_TEAM, { teamId: TEAM_A, sessionId: SESSION_ONE })).envelope.ok, true)
      const second = await call(routes, OP_NAMES.CLAIM_TEAM, { teamId: TEAM_B, sessionId: SESSION_ONE })
      assert.equal(second.envelope.ok, false)
      assert.equal(second.envelope.error.status, 409)
      assert.equal(second.envelope.error.reason, 'session-busy')
      assert.equal((await readTeam(root, TEAM_A)).agents[LEAD_A].sessionId, SESSION_ONE)
      assert.equal((await readTeam(root, TEAM_B)).agents[LEAD_B].sessionId, null)
    } finally {
      db.close()
    }
  })

  test('★ 与工具路径一致：路由认领之后 rt.locate 答得出 Lead', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    const db = await rt.db()
    try {
      const routes = createRoutes(rt)
      await call(routes, OP_NAMES.CLAIM_TEAM, { teamId: TEAM_A, sessionId: SESSION_ONE })
      assert.deepEqual(await rt.locate(SESSION_ONE), { teamId: TEAM_A, agentId: LEAD_A, isLead: true })
    } finally {
      db.close()
    }
  })
})

describe('release-team 路由', () => {
  test('★ 解绑：200 + wasClaimed:true，locate 之后答不出来', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    const db = await rt.db()
    try {
      const routes = createRoutes(rt)
      await call(routes, OP_NAMES.CLAIM_TEAM, { teamId: TEAM_A, sessionId: SESSION_ONE })
      const released = await call(routes, OP_NAMES.RELEASE_TEAM, { sessionId: SESSION_ONE })
      assert.equal(released.envelope.ok, true, JSON.stringify(released.envelope))
      assert.equal(released.envelope.value.wasClaimed, true)
      assert.equal(await rt.locate(SESSION_ONE), null)
    } finally {
      db.close()
    }
  })

  test('★ 幂等：没认领过的会话 → 200 + wasClaimed:false（不是 404）', { timeout: TIMEOUT_MS }, async () => {
    const { rt } = await makeRt()
    const db = await rt.db()
    try {
      const routes = createRoutes(rt)
      const released = await call(routes, OP_NAMES.RELEASE_TEAM, { sessionId: SESSION_TWO })
      assert.equal(released.envelope.ok, true, JSON.stringify(released.envelope))
      assert.equal(released.envelope.value.wasClaimed, false)
    } finally {
      db.close()
    }
  })
})
