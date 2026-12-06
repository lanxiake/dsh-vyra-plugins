/**
 * Bot ↔ 团队名册的双向同步（本次修复的核心回归）。
 *
 * 真机症状：面板里建了 Bot，群聊 `@它` 永远没人接；或者名册里明明有人，面板却列不出来。
 * 两边各写各的是根因，这一层把两边收敛。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { newBot, readBot, writeBot } from '../lib/bot/store.js'
import {
  agentIdOfBot,
  botIdOfAgent,
  bridgeBotToTeam,
  ensureBotsForTeam,
  clearStaleSessions,
  removeBotFromTeams,
  syncTeamBotLinks,
} from '../lib/bot/team-sync.js'
import { acquire, release } from '../lib/state/lock.js'
import { __addAgent, emptyTeam, newTask, readTeam, writeTeam } from '../lib/state/team.js'

const TIMEOUT_MS = 5000
const dirs = []

async function tempRoot() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vyra-agent-team-sync-'))
  dirs.push(dir)
  return dir
}

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

async function makeRt() {
  const root = await tempRoot()
  const held = await acquire(root, { jitter: 0 })
  assert.equal(held.readOnly, false)
  return {
    root,
    readTeam: (teamId) => readTeam(root, teamId),
    writeTeam: (teamId, team) => writeTeam(root, teamId, team),
    readBot: (botId) => readBot(root, botId),
    writeBot: (botId, bot) => writeBot(root, botId, bot),
    listBots: async () => {
      const { listBots } = await import('../lib/bot/store.js')
      return listBots(root)
    },
    teams: async () => [{ id: TEAM }],
    warn: () => undefined,
  }
}

const TEAM = 't_0000000a'
const LEAD = 'a_0000000b'

async function seedTeam(root) {
  const team = emptyTeam({ id: TEAM, name: 'seed', leadId: LEAD, workspaceId: 'w_0000000c', createdAt: 1 })
  team.phase = 'running'
  const added = __addAgent(team, { id: LEAD, name: 'Lead', isLead: true, persona: '你是队长。' })
  assert.equal(added.ok, true)
  await writeTeam(root, TEAM, team)
}

describe('id 映射', () => {
  test('a_ ↔ b_ 两个方向都可逆，非该前缀原样加前缀', () => {
    assert.equal(botIdOfAgent('a_0000000b'), 'b_0000000b')
    assert.equal(agentIdOfBot('b_0000000b'), 'a_0000000b')
    assert.equal(botIdOfAgent('b_0000000b'), 'b_b_0000000b')
    assert.equal(agentIdOfBot(''), '')
  })
})

describe('bridgeBotToTeam：面板建的 Bot 必须进得了群聊', () => {
  test('★ 新 Bot 写进团队名册，团队 botIds 与 Bot teamIds 双向可查', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    await seedTeam(rt.root)
    const bot = newBot({ id: 'b_0000000e', name: 'Bob', role: '后端' })
    const result = await bridgeBotToTeam(rt, TEAM, bot)
    assert.equal(result.ok, true, JSON.stringify(result))

    const team = await readTeam(rt.root, TEAM)
    const member = team.agents[agentIdOfBot(bot.id)]
    assert.ok(member !== undefined, '★ 名册里必须有它，否则群聊 @ 不到')
    assert.equal(member.name, 'Bob')
    assert.equal(member.role, '后端')
    assert.ok(member.persona.trim().length > 0, '空人设会被默认人设补上，否则物化拒绝')
    assert.deepEqual(team.botIds, [bot.id])

    assert.deepEqual((await readBot(rt.root, bot.id)).teamIds, [TEAM])
  })

  test('幂等：同一 Bot 再挂一次不重复、不报错', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    await seedTeam(rt.root)
    const bot = newBot({ id: 'b_0000000e', name: 'Bob' })
    assert.equal((await bridgeBotToTeam(rt, TEAM, bot)).ok, true)
    assert.equal((await bridgeBotToTeam(rt, TEAM, bot)).ok, true)
    const team = await readTeam(rt.root, TEAM)
    assert.equal(Object.keys(team.agents).length, 2)
    assert.deepEqual(team.botIds, [bot.id])
  })

  test('★ 改名字会同步进名册（群里按旧名字 @ 会失联）', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    await seedTeam(rt.root)
    const bot = newBot({ id: 'b_0000000e', name: 'Bob' })
    await bridgeBotToTeam(rt, TEAM, bot)
    await bridgeBotToTeam(rt, TEAM, { ...bot, name: 'Robert', role: '架构' })
    const member = (await readTeam(rt.root, TEAM)).agents[agentIdOfBot(bot.id)]
    assert.equal(member.name, 'Robert')
    assert.equal(member.role, '架构')
  })

  test('★ 名册已有同名成员 → 拒绝，不制造两个同名的人', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    await seedTeam(rt.root)
    await bridgeBotToTeam(rt, TEAM, newBot({ id: 'b_0000000e', name: 'Bob' }))
    const clash = await bridgeBotToTeam(rt, TEAM, newBot({ id: 'b_0000000f', name: 'Bob' }))
    assert.equal(clash.ok, false)
    assert.equal(clash.reason, 'name-taken')
  })
})

describe('removeBotFromTeams：删 Bot 也要从群聊里摘掉', () => {
  test('★ 名册里标 removed，之后 @ 不到它', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    await seedTeam(rt.root)
    const bot = newBot({ id: 'b_0000000e', name: 'Bob' })
    await bridgeBotToTeam(rt, TEAM, bot)
    const removed = await removeBotFromTeams(rt, bot.id, [TEAM])
    assert.deepEqual(removed.teams, [TEAM])
    const team = await readTeam(rt.root, TEAM)
    assert.equal(team.agents[agentIdOfBot(bot.id)].status, 'removed')
    assert.deepEqual(team.botIds, [])
  })
})

describe('反向补齐：名册里有人、bots/ 里没文件', () => {
  test('★ 启动同步给名册成员建出 Bot 文件，Lead 成为默认', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    await seedTeam(rt.root)
    const result = await syncTeamBotLinks(rt, { warn: () => undefined })
    assert.deepEqual(result.created, ['b_0000000b'])
    const bot = await readBot(rt.root, 'b_0000000b')
    assert.equal(bot.name, 'Lead')
    assert.equal(bot.isDefault, true)
    assert.deepEqual(bot.teamIds, [TEAM])
  })

  test('★ 名册人设是空的成员：补默认人设，不让它 forever 不回话', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    const team = emptyTeam({ id: TEAM, name: 'seed', leadId: LEAD, workspaceId: 'w_0000000c', createdAt: 1 })
    __addAgent(team, { id: LEAD, name: 'Lead', isLead: true, persona: '' })
    await writeTeam(rt.root, TEAM, team)
    await syncTeamBotLinks(rt, { warn: () => undefined })
    const member = (await readTeam(rt.root, TEAM)).agents[LEAD]
    assert.ok(member.persona.trim().length > 0, '★ 空人设必须补上')
  })

  test('ensureBotsForTeam：新建团队后立刻有 Bot 文件', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    await seedTeam(rt.root)
    const result = await ensureBotsForTeam(rt, TEAM)
    assert.deepEqual(result.created, ['b_0000000b'])
    assert.equal((await readBot(rt.root, 'b_0000000b')).name, 'Lead')
    assert.deepEqual((await ensureBotsForTeam(rt, TEAM)).created, [], '第二次不再重复建')
  })
})


// ---------------------------------------------------------------------------
// 重启自愈：卡在 working、名下却没有开放的活 → 写回 idle（用户 2026-12-04）
// ---------------------------------------------------------------------------

describe('clearStaleSessions 顺带把卡在 working 的成员写回 idle', () => {
  test('★ 名下没有开放的活 → idle；还有 in_progress → 不动', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    await seedTeam(rt.root)
    await mutateTeamOf(rt, (team) => {
      team.agents[LEAD].status = 'working'
      const added = __addAgent(team, { id: 'a_0000000d', name: '架构师', persona: '你是架构师。' })
      assert.equal(added.ok, true)
      team.agents.a_0000000d.status = 'working'
      // 架构师名下还有一条在跑：它是真的在干活，不能改。
      // 走 `__addTask` 保证形状合规（`assertTeamShape` 会逐字段校验）。
      const task = newTask({ id: 'k_00000001', subject: '拆接口', assignee: 'a_0000000d' })
      task.status = 'in_progress'
      task.attempt = 1
      task.attemptId = 'att_00000001'
      team.tasks = { k_00000001: task }
    })

    const outcome = await clearStaleSessions(rt)
    assert.deepEqual(outcome.cleared, [], '没有假会话可清')
    const fresh = await readTeam(rt.root, TEAM)
    assert.equal(fresh.agents[LEAD].status, 'idle', '★ Lead 卡住的 working 被写回 idle')
    assert.equal(fresh.agents.a_0000000d.status, 'working', '名下还有 in_progress → 仍然在干活')
  })
})

/** 用 `readTeam` + `writeTeam` 改名册（`makeRt` 的降级形状与生产 `mutateTeam` 同义）。 */
async function mutateTeamOf(rt, fn) {
  const team = await rt.readTeam(TEAM)
  await fn(team)
  await rt.writeTeam(TEAM, team)
}
