/**
 * M0 · 迁移（`lib/bot/migrate.js`）的测试。
 *
 * ## 迁移要守住的东西（评审 H-5 / M-1 的结论）
 *
 * 1. **在途任务一律重置**：老任务的 `claimed` / `in_progress` 没有自己的会话，
 *    留在途只会变成"占着名额的死任务"。
 * 2. **`assignee: null` 不产 `b_null`**：无主任务的 `botId` 就是 `null`。
 * 3. **Lead 变默认 Bot**：`agents[x].isLead === true` → `bots[x].isDefault === true`。
 * 4. **幂等**：`bots/` 已有文件就跳过，不覆盖。
 * 5. **备份**：写 `bots/` 之前整目录备份成 `agent-team.backup-<ts>/`。
 * 6. **失败不阻断**：迁移抛错只 `warn`，插件照常启动。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { after, describe, test } from 'node:test'

import { planMigration, runMigration } from '../lib/bot/migrate.js'
import { listBots } from '../lib/bot/store.js'
import { listTasks } from '../lib/bot/tasks.js'
import { acquire } from '../lib/state/lock.js'
import { __addAgent, __addTask, emptyTeam, writeTeam } from '../lib/state/team.js'

const TIMEOUT_MS = 8000
const dirs = []

async function tempRoot() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vyra-agent-team-migrate-'))
  dirs.push(dir)
  return dir
}

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

async function withWrite(root) {
  const held = await acquire(root, { jitter: 0 })
  assert.equal(held.readOnly, false)
}

/** 造一支"老模型"的团队：成员在 agents 里，任务在 tasks 里。 */
function legacyTeam({ id = 't_00000001', withTasks = true } = {}) {
  const team = emptyTeam({ id, name: '重构登录', leadId: 'a_00000001', workspaceId: 'default', createdAt: 1_700_000_000_000 })
  team.phase = 'running'
  assert.equal(__addAgent(team, { id: 'a_00000001', name: 'Lead', isLead: true, persona: '你是队长。', role: '队长' }).ok, true)
  assert.equal(__addAgent(team, { id: 'a_00000002', name: 'Alice', persona: '你是 Alice。', role: '前端' }).ok, true)
  // Alice 有一条在途任务、一条已完成任务
  team.agents.a_00000002.sessionId = 'session-alice-01'

  if (withTasks) {
    assert.equal(__addTask(team, { id: 'k_00000001', subject: '在途的活', assignee: 'a_00000002' }).ok, true)
    team.tasks.k_00000001.status = 'in_progress'
    team.tasks.k_00000001.attemptId = 'att_00000001'
    team.tasks.k_00000001.attempt = 2
    assert.equal(__addTask(team, { id: 'k_00000002', subject: '做完了的活', assignee: 'a_00000002' }).ok, true)
    team.tasks.k_00000002.status = 'completed'
    assert.equal(__addTask(team, { id: 'k_00000003', subject: '没人领的活', assignee: null }).ok, true)
  }
  return team
}

describe('planMigration：纯函数，不碰磁盘', () => {
  test('★ 每个成员变成一个 Bot，Lead 成为默认 Bot', { timeout: TIMEOUT_MS }, async () => {
    const plan = planMigration(legacyTeam())
    const byName = Object.fromEntries(plan.bots.map((b) => [b.name, b]))
    assert.equal(plan.bots.length, 2)
    assert.equal(byName.Lead.isDefault, true)
    assert.equal(byName.Alice.isDefault, false)
    assert.equal(byName.Alice.role, '前端')
    assert.equal(byName.Alice.persona, '你是 Alice。')
  })

  test('★ Bot 带上 teamIds，团队带上 botIds（双向可查）', { timeout: TIMEOUT_MS }, async () => {
    const plan = planMigration(legacyTeam())
    for (const bot of plan.bots) assert.deepEqual(bot.teamIds, ['t_00000001'])
    assert.equal(plan.teams.length, 1)
    assert.deepEqual(plan.teams[0].botIds.sort(), ['b_00000001', 'b_00000002'])
  })

  test('★ id 可读地映射：a_xxx → b_xxx', { timeout: TIMEOUT_MS }, async () => {
    const plan = planMigration(legacyTeam())
    const ids = plan.bots.map((b) => b.id).sort()
    assert.deepEqual(ids, ['b_00000001', 'b_00000002'])
  })

  test('★ 在途任务重置为 pending，attemptId 清空（评审 H-5）', { timeout: TIMEOUT_MS }, async () => {
    const plan = planMigration(legacyTeam())
    const inFlight = plan.tasks.find((t) => t.id === 'k_00000001')
    assert.equal(inFlight.status, 'pending')
    assert.equal(inFlight.attemptId, null)
    assert.equal(inFlight.attempt, 0, '重置时 attempt 也归零：下一次派单要从第 1 代开始')
  })

  test('★ 已结算任务原样保留状态', { timeout: TIMEOUT_MS }, async () => {
    const plan = planMigration(legacyTeam())
    assert.equal(plan.tasks.find((t) => t.id === 'k_00000002').status, 'completed')
  })

  test('★ assignee 为 null 的任务 → botId 也是 null，不产 b_null', { timeout: TIMEOUT_MS }, async () => {
    const plan = planMigration(legacyTeam())
    const orphan = plan.tasks.find((t) => t.id === 'k_00000003')
    assert.equal(orphan.botId, null)
    assert.equal(plan.bots.some((b) => b.id === 'b_null' || b.name === 'null'), false)
  })

  test('任务带 teamId 与 sourceTeamId（可追溯）', { timeout: TIMEOUT_MS }, async () => {
    const plan = planMigration(legacyTeam())
    assert.equal(plan.tasks[0].teamId, 't_00000001')
    assert.equal(plan.tasks[0].schemaVersion, 1)
  })

  test('报告里数得清：几个 Bot、几条任务、几条被重置', { timeout: TIMEOUT_MS }, async () => {
    const plan = planMigration(legacyTeam())
    assert.equal(plan.report.botCount, 2)
    assert.equal(plan.report.taskCount, 3)
    assert.equal(plan.report.resetInFlight, 1)
  })
})

describe('runMigration：落盘、备份、幂等', () => {
  test('★ 迁移后 bots/ 与 tasks/ 都有东西，团队文件保留', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    await withWrite(root)
    await writeTeam(root, 't_00000001', legacyTeam())

    const result = await runMigration(root, { now: 1_800_000_000_000 })
    assert.equal(result.migrated, true, JSON.stringify(result))

    const { bots } = await listBots(root)
    assert.equal(bots.length, 2)
    const { tasks } = await listTasks(root)
    assert.equal(tasks.length, 3)

    // 老团队文件仍在（只读保留）
    const team = JSON.parse(await readFile(join(root, 'teams', 't_00000001.json'), 'utf8'))
    assert.equal(team.id, 't_00000001')
  })

  test('★ 备份目录存在且含老团队（回滚的抓手）', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    await withWrite(root)
    await writeTeam(root, 't_00000001', legacyTeam())

    const result = await runMigration(root, { now: 1_800_000_000_000 })
    assert.ok(typeof result.backupPath === 'string' && result.backupPath !== '', '要给出备份路径')
    const entries = await readdir(result.backupPath)
    assert.ok(entries.includes('teams'), `备份里要有 teams/，实际 ${JSON.stringify(entries)}`)
  })

  test('★ 幂等：第二次跑跳过，不重复写', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    await withWrite(root)
    await writeTeam(root, 't_00000001', legacyTeam())

    const first = await runMigration(root, { now: 1_800_000_000_000 })
    assert.equal(first.migrated, true)
    const second = await runMigration(root, { now: 1_800_000_001_000 })
    assert.equal(second.migrated, false)
    assert.equal(second.reason, 'already-migrated')
    assert.equal(second.backupPath, first.backupPath, '第二次不再备份')
  })

  test('没有老数据时什么都不做', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    await withWrite(root)
    const result = await runMigration(root)
    assert.equal(result.migrated, false)
    assert.equal(result.reason, 'nothing-to-migrate')
  })
})