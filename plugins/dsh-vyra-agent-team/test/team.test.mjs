/**
 * 团队名册（`lib/state/team.js`）的行为测试。
 *
 * 三条从 Task 3 评审带入的硬约束各有专门用例，且每条都能被一条具体的实现退化弄红：
 *
 * 1. **每个写点先查 `isHeld`** → 「没有写权时 `writeTeam` 拒绝且不落盘」。
 * 2. **`broken-json` 先重读 3 次 × 20ms，仍坏才备份 + 抛错** → 「前两次坏、第三次好」
 *    与「一直坏才备份」两条。
 * 3. **`isHeld` 的 pid 默认值是 `process.pid`** → 这里不重测 `lock.js`（它有自己的
 *    用例），只断言 `team.js` 的写法在「锁被别人持有」时有正确的对外表现。
 *
 * 所有文件都落在各自的临时目录里，不碰 `~/.dsh/agent-team`。
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { MAX_AGENTS_PER_TEAM } from '../lib/constants.js'
import { AGENT_ID_PREFIX, isValidId, TEAM_ID_PREFIX } from '../lib/ids.js'
import { acquire } from '../lib/state/lock.js'
import { teamPath } from '../lib/state/paths.js'
import {
  BROKEN_JSON_RETRY_DELAY_MS,
  addAgent,
  addTask,
  emptyTeam,
  isNameTaken,
  listTeams,
  migrateTeam,
  newAgent,
  newTask,
  readTeam,
  teamLockKey,
  withTeamLock,
  writeTeam,
} from '../lib/state/team.js'

/** 每个用例一个独立临时目录；全部跑完统一清理。 */
const dirs = []
async function tempRoot() {
  const dir = await mkdtemp(join(process.env.TEMP ?? process.env.TMP ?? '/tmp', 'dsh-vyra-agent-team-team-'))
  dirs.push(dir)
  return dir
}

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

/** 一个此刻绝不存在的 pid，用来扮演「另一个窗口」。 */
function deadPid() {
  for (let pid = 2 ** 30; pid > 2 ** 30 - 1000; pid -= 1) {
    try {
      process.kill(pid, 0)
    } catch (error) {
      if (error?.code === 'ESRCH') return pid
    }
  }
  throw new Error('找不到一个确定已退出的 pid，测试环境异常')
}

/** 固定 id，让断言与随机 id 无关（id 的形状由 `ids.test.mjs` 负责）。 */
const TEAM = 't_00000001'
const LEAD = 'a_00000001'
const MEMBER = 'a_00000002'

/**
 * 建一个「本进程持有写权」的数据根目录。
 *
 * 走产品代码 {@link acquire} 而不是手工写 `state.lock`：写入门禁读的是 `isHeld`，而
 * 锁文件的形状是 `lock.js` 的契约 —— 测试里手搓一份，换个格式就会全部假绿。
 */
async function writableRoot() {
  const root = await tempRoot()
  await mkdir(join(root, 'teams'), { recursive: true })
  const result = await acquire(root, { jitter: 0 })
  assert.equal(result.readOnly, false, '测试前置条件：本进程应拿到写权')
  return root
}

/** 一个全新的空团队，带一个 lead。`createdAt` 固定，便于断言「+N 次」这类计数。 */
const BASE_AGENT_CREATED_AT = 1_733_011_200_000
function teamWithLead() {
  const team = emptyTeam({ id: TEAM, name: '重构前端', leadId: LEAD, workspaceId: 'ws_x', createdAt: 1_733_011_200_000 })
  const added = addAgent(team, { id: LEAD, name: 'Lead', role: '队长', isLead: true, createdAt: BASE_AGENT_CREATED_AT })
  assert.equal(added.ok, true)
  return team
}

const sha256 = (text) => createHash('sha256').update(text).digest('hex')

// ---------------------------------------------------------------------------
// 形状：规格 §3.2 逐字对齐
// ---------------------------------------------------------------------------

test('emptyTeam 的字段与规格 §3.2 的骨架逐字一致', () => {
  const team = emptyTeam({ id: TEAM, name: 'n', leadId: LEAD, workspaceId: 'ws_x', createdAt: 1 })
  assert.deepEqual(Object.keys(team).sort(), [
    'agents',
    'createdAt',
    'haltReason',
    'halted',
    'id',
    'leadId',
    'mode',
    'name',
    'phase',
    'planReview',
    'schemaVersion',
    'tasks',
    'workspaceId',
  ])
  assert.equal(team.schemaVersion, 1)
  assert.equal(team.mode, 'admin')
  assert.equal(team.phase, 'staged')
  assert.equal(team.planReview, null)
  assert.equal(team.halted, false)
  assert.equal(team.haltReason, null)
  assert.deepEqual(team.agents, {})
  assert.deepEqual(team.tasks, {})
})

test('newAgent / newTask 的字段名与规格 §3.2 逐字一致（attemptId、runtimeSetup、personaHash…）', () => {
  const agent = newAgent({ id: MEMBER, name: 'Alice' })
  assert.deepEqual(Object.keys(agent).sort(), [
    'capabilities',
    'createdAt',
    'denyTools',
    'id',
    'isLead',
    'model',
    'name',
    'persona',
    'reasoningEffort',
    'role',
    'runtimeSetup',
    'segments',
    'sessionId',
    'skills',
    'spawnError',
    'status',
    'stopping',
  ])
  assert.equal(agent.sessionId, null)
  assert.equal(agent.runtimeSetup, null)
  assert.deepEqual(agent.segments, [])
  assert.equal(agent.status, 'idle')

  // 规格 §3.2 的 runtimeSetup 形状是 { personaHash, capabilityIds }。
  const setup = { personaHash: 'h1', capabilityIds: ['files'] }
  const withSetup = newAgent({ id: MEMBER, name: 'Alice', runtimeSetup: undefined })
  withSetup.runtimeSetup = setup
  assert.deepEqual(Object.keys(withSetup.runtimeSetup).sort(), ['capabilityIds', 'personaHash'])

  const task = newTask({ id: 'k_00000001' })
  assert.deepEqual(Object.keys(task).sort(), [
    'assignee',
    'attempt',
    'attemptId',
    'createdAt',
    'dependencies',
    'description',
    'failure',
    'handoffId',
    'id',
    'parentTaskId',
    'reassigning',
    'result',
    'status',
    'subject',
    'updatedAt',
  ])
  assert.equal(task.attempt, 0)
  assert.equal(task.attemptId, null)
  assert.equal(task.parentTaskId, null)
  assert.equal(task.reassigning, false)
  assert.equal(task.status, 'pending')
})

// ---------------------------------------------------------------------------
// 往返与不存在
// ---------------------------------------------------------------------------

test('空团队往返：写进去什么，读出来就是什么（含全部嵌套字段）', async () => {
  const root = await writableRoot()
  const team = teamWithLead()
  const added = addTask(team, { id: 'k_00000001', subject: '把 auth 模块拆出来', dependencies: [] })
  assert.equal(added.ok, true)
  const withSetup = addAgent(team, { id: MEMBER, name: 'Alice' })
  assert.equal(withSetup.ok, true)
  team.agents[MEMBER].runtimeSetup = { personaHash: 'h1', capabilityIds: ['files'] }
  team.tasks.k_00000001.attemptId = 'att_00000001'
  team.tasks.k_00000001.attempt = 3
  team.tasks.k_00000001.reassigning = true

  await writeTeam(root, TEAM, team)
  const back = await readTeam(root, TEAM)

  assert.deepEqual(back, JSON.parse(JSON.stringify(team)))
  assert.equal(back.schemaVersion, 1)
})

test('未知 teamId → code === "team-not-found"（不是返回空团队）', async () => {
  const root = await writableRoot()
  await assert.rejects(readTeam(root, 't_deadbeef'), (error) => error.code === 'team-not-found')
})

test('写不存在的目录也能落盘（teams/ 不存在时自动建）', async () => {
  const root = await writableRoot()
  await rm(join(root, 'teams'), { recursive: true, force: true })
  await writeTeam(root, TEAM, teamWithLead())
  assert.equal((await readTeam(root, TEAM)).id, TEAM)
})

test('writeTeam 拒绝与参数不一致的团队 id', async () => {
  const root = await writableRoot()
  await assert.rejects(writeTeam(root, TEAM, { ...teamWithLead(), id: 't_000000ff' }), (error) => error.code === 'id-mismatch')
})

// ---------------------------------------------------------------------------
// 硬约束 1：每个写点先查 isHeld
// ---------------------------------------------------------------------------

test('没有写权时 writeTeam 抛 code:"read-only"，且一个字节都没写', async () => {
  const root = await writableRoot()
  const path = teamPath(root, TEAM)

  // 另一个窗口（一个仍然存在的 pid）接管了锁。
  await writeFile(join(root, 'state.lock'), JSON.stringify({ pid: heldByAnotherLivePid(), at: 0 }))

  await assert.rejects(writeTeam(root, TEAM, teamWithLead()), (error) => error.code === 'read-only')
  await assert.rejects(readFile(path, 'utf8'), (error) => error.code === 'ENOENT')
})

test('已落盘的团队在失去写权后仍可读、但不可写（只读不是故障）', async () => {
  const root = await writableRoot()
  await writeTeam(root, TEAM, teamWithLead())
  const before = sha256(await readFile(teamPath(root, TEAM), 'utf8'))

  await writeFile(join(root, 'state.lock'), JSON.stringify({ pid: heldByAnotherLivePid(), at: 0 }))

  assert.equal((await readTeam(root, TEAM)).id, TEAM, '只读窗口必须能继续读')
  await assert.rejects(writeTeam(root, TEAM, { ...teamWithLead(), name: '改过' }), (error) => error.code === 'read-only')
  assert.equal(sha256(await readFile(teamPath(root, TEAM), 'utf8')), before, '被拒绝的写不能改动文件')
})

/** 一个**活着**且不是本进程的 pid：`process.ppid` 存在时最合要求。 */
function heldByAnotherLivePid() {
  const candidate = process.ppid
  if (typeof candidate === 'number' && candidate > 0 && candidate !== process.pid) return candidate
  return deadPid() + 1 // 走不到这里：测试进程总有父进程
}

// ---------------------------------------------------------------------------
// 硬约束 2：broken-json 先重读 3 次 × 20ms
// ---------------------------------------------------------------------------

test('读到 broken-json 时重读：前两次坏、第三次好 → 直接拿到正确团队，不备份', async () => {
  const root = await writableRoot()
  const team = teamWithLead()
  const good = JSON.stringify(team, null, 2)
  const torn = good.slice(0, good.length >> 1)
  const path = teamPath(root, TEAM)
  await writeFile(path, torn)

  // 每退避一次记一次；第三次退避时文件已经写完（模拟降级覆写结束）。
  const delays = []
  const delay = async (ms) => {
    delays.push(ms)
    if (delays.length === 3) await writeFile(path, good)
  }

  const back = await readTeam(root, TEAM, { delay })
  assert.equal(back.id, TEAM, '重读后应拿到完整团队')
  assert.deepEqual(delays, [BROKEN_JSON_RETRY_DELAY_MS, BROKEN_JSON_RETRY_DELAY_MS, BROKEN_JSON_RETRY_DELAY_MS])
  assert.equal(BROKEN_JSON_RETRY_DELAY_MS, 20)
  assert.deepEqual(back.agents[LEAD].name, 'Lead')
  const names = await readdir(join(root, 'teams'))
  assert.deepEqual(names.filter((name) => name.includes('.broken-')), [], '恢复成功就不该留下备份')
})

test('前两次坏、第三次好：用真实退避也成立（不靠接缝的假等待）', async () => {
  const root = await writableRoot()
  const path = teamPath(root, TEAM)
  const good = JSON.stringify(teamWithLead(), null, 2)
  await writeFile(path, good.slice(0, 10))
  // 15ms 之后写完整文件：第 1 次重读（20ms 后）拿到的已是完整的，但那之前是坏的。
  // 关键断言是「没有接缝时 readTeam 也能自己恢复」，即真实等待真的发生过。
  const healing = (async () => {
    await new Promise((resolve) => { setTimeout(resolve, BROKEN_JSON_RETRY_DELAY_MS * 0.75) })
    await writeFile(path, good)
  })()
  const back = await readTeam(root, TEAM)
  await healing
  assert.equal(back.id, TEAM)
  assert.deepEqual((await readdir(join(root, 'teams'))).filter((name) => name.includes('.broken-')), [])
})

test('一直坏才备份 + 抛 code:"broken-json"，备份内容与坏文件一字不差', async () => {
  const root = await writableRoot()
  const path = teamPath(root, TEAM)
  const torn = '{"id": "t_00000001", "agents": {'
  await writeFile(path, torn)

  const delays = []
  let error
  try {
    await readTeam(root, TEAM, { delay: async (ms) => { delays.push(ms) } })
  } catch (caught) {
    error = caught
  }

  assert.ok(error, '一直坏就必须抛错，不能返回空团队')
  assert.equal(error.code, 'broken-json')
  assert.equal(delays.length, 3, '重读次数必须是 3')
  assert.equal(error.attempts, 4, '共读了 1 + 3 次')

  const names = await readdir(join(root, 'teams'))
  const backups = names.filter((name) => name.includes('.broken-'))
  assert.equal(backups.length, 1, `应恰好留下一个备份，实际：${names.join(',')}`)
  assert.equal(await readFile(join(root, 'teams', backups[0]), 'utf8'), torn)
  assert.equal(await readFile(path, 'utf8'), torn, '原件留在原处，用户才能看到坏文件并修它')
})

// ---------------------------------------------------------------------------
// withTeamLock：进程内按团队串行
// ---------------------------------------------------------------------------

test('withTeamLock 串行：并发 10 次 +1，结果正好 +10', async () => {
  const root = await writableRoot()
  await writeTeam(root, TEAM, teamWithLead())
  const key = teamLockKey(root, TEAM)

  await Promise.all(Array.from({ length: 10 }, () => withTeamLock(key, async () => {
    const team = await readTeam(root, TEAM)
    team.agents[LEAD].createdAt += 1
    // 故意在「读」和「写」之间让出事件循环：没有串行的话，10 次会读到同一份快照，
    // 结果只会 +1。等待放在写之前、读之后，才真的围住那个竞态。
    await new Promise((resolve) => { setTimeout(resolve, 2) })
    await writeTeam(root, TEAM, team)
  })))

  const back = await readTeam(root, TEAM)
  assert.equal(back.agents[LEAD].createdAt, BASE_AGENT_CREATED_AT + 10)
})

test('withTeamLock 按 root\\0teamId 分 key：不同团队互不阻塞', async () => {
  const root = await writableRoot()
  assert.notEqual(teamLockKey(root, 't_00000001'), teamLockKey(root, 't_00000002'))
  // 同一个团队，root 结尾带分隔符也不能与另一个目录撞 key。
  assert.notEqual(teamLockKey(`${root}/`, 't_00000001'), teamLockKey(root, '/t_00000001'))
  assert.ok(teamLockKey(root, TEAM).includes('\0'))

  const order = []
  let releaseFirst
  const gate = new Promise((resolve) => { releaseFirst = resolve })
  const first = withTeamLock(teamLockKey(root, 't_00000001'), async () => {
    order.push('a-start')
    await gate
    order.push('a-end')
  })
  await withTeamLock(teamLockKey(root, 't_00000002'), async () => { order.push('b') })
  assert.deepEqual(order, ['a-start', 'b'], '另一个团队不能在 a 上排队')
  releaseFirst()
  await first
})

test('withTeamLock 里抛错不影响队列后续任务', async () => {
  const root = await writableRoot()
  const key = teamLockKey(root, TEAM)
  await assert.rejects(withTeamLock(key, async () => { throw new Error('boom') }), /boom/)
  assert.equal(await withTeamLock(key, async () => 'ok'), 'ok')
})

// ---------------------------------------------------------------------------
// 迁移
// ---------------------------------------------------------------------------

test('迁移：schemaVersion 缺失的旧文件被补成 1，且一个字段都不丢', () => {
  const legacy = {
    id: TEAM,
    name: '旧团队',
    leadId: LEAD,
    agents: {},
    tasks: {},
    someFutureField: { keep: 'me' },
    nested: [1, 2, 3],
  }
  const migrated = migrateTeam(legacy)
  assert.equal(migrated.schemaVersion, 1)
  for (const [key, value] of Object.entries(legacy)) {
    assert.deepEqual(migrated[key], value, `字段 ${key} 丢失或被改写`)
  }
  assert.ok(Object.hasOwn(migrated, 'someFutureField'))
  assert.equal(legacy.schemaVersion, undefined, '迁移不能就地改输入对象')
})

test('迁移后的旧文件可以正常读到（磁盘上的 v0 文件）', async () => {
  const root = await writableRoot()
  const legacy = { id: TEAM, name: '旧团队', leadId: LEAD, mode: 'admin', phase: 'running', agents: {}, tasks: {}, extra: 42 }
  await writeFile(teamPath(root, TEAM), JSON.stringify(legacy))
  const back = await readTeam(root, TEAM)
  assert.equal(back.schemaVersion, 1)
  assert.equal(back.extra, 42)
  assert.equal(back.phase, 'running')
})

test('迁移：版本高于本插件认识的 → 抛 schema-too-new，不猜结构', () => {
  assert.throws(
    () => migrateTeam({ id: TEAM, schemaVersion: 2, agents: {} }),
    (error) => error.code === 'schema-too-new' && error.schemaVersion === 2,
  )
})

test('迁移：不是对象或版本号不合法 → invalid-team', () => {
  for (const bad of [null, [], 'x', 42, { schemaVersion: '1' }, { schemaVersion: -1 }, { schemaVersion: 1.5 }]) {
    assert.throws(() => migrateTeam(bad), (error) => error.code === 'invalid-team', `应拒绝 ${JSON.stringify(bad)}`)
  }
})

// ---------------------------------------------------------------------------
// Review Focus #1：重名拒绝（大小写不敏感）
// ---------------------------------------------------------------------------

test('重名拒绝：addAgent 大小写不同的同名返回 { ok:false, reason }', () => {
  const team = teamWithLead()
  for (const name of ['Lead', 'lead', 'LEAD', 'LeAd']) {
    assert.deepEqual(addAgent(team, { name }), { ok: false, reason: 'name-taken' }, `应拒绝 ${name}`)
  }
  assert.equal(Object.keys(team.agents).length, 1, '被拒绝的成员不能进名册')

  const added = addAgent(team, { name: 'Alice' })
  assert.equal(added.ok, true)
  assert.deepEqual(addAgent(team, { name: 'alice' }), { ok: false, reason: 'name-taken' })
  assert.deepEqual(addAgent(team, { name: 'ALICE' }), { ok: false, reason: 'name-taken' })
})

test('isNameTaken 是唯一判据：离队的成员不占名字，改名时能排除自己', () => {
  const team = teamWithLead()
  assert.equal(isNameTaken(team, 'lead'), true)
  assert.equal(isNameTaken(team, 'alice'), false)
  // 排除自己之后，自己不算占用。
  assert.equal(isNameTaken(team, 'Lead', LEAD), false)

  team.agents[LEAD].status = 'removed'
  assert.equal(isNameTaken(team, 'Lead'), false, '离队的人不该永久占着名字')
  assert.equal(addAgent(team, { name: 'lead' }).ok, true)
})

test('addAgent 的其他拒绝原因：空名、id 形状、id 冲突、超员', () => {
  const team = teamWithLead()
  assert.deepEqual(addAgent(team, { name: '' }), { ok: false, reason: 'invalid-name' })
  assert.deepEqual(addAgent(team, {}), { ok: false, reason: 'invalid-name' })
  assert.deepEqual(addAgent(team, { name: 'x', id: 'nope' }), { ok: false, reason: 'invalid-id' })
  assert.deepEqual(addAgent(team, { name: 'x', id: LEAD }), { ok: false, reason: 'invalid-id' })

  for (let index = 1; index < MAX_AGENTS_PER_TEAM; index += 1) {
    assert.equal(addAgent(team, { name: `m${index}` }).ok, true)
  }
  assert.equal(Object.keys(team.agents).length, MAX_AGENTS_PER_TEAM)
  assert.deepEqual(addAgent(team, { name: 'over' }), { ok: false, reason: 'team-full' })
})

test('addAgent 生成的 id 是合法的 Agent id', () => {
  const team = teamWithLead()
  const added = addAgent(team, { name: 'Alice' })
  assert.equal(added.ok, true)
  assert.equal(isValidId(added.agent.id, AGENT_ID_PREFIX), true)
  assert.equal(team.agents[added.agent.id], added.agent)
})

test('addTask：依赖必须已存在，否则 unknown-dependency', () => {
  const team = teamWithLead()
  assert.deepEqual(addTask(team, { dependencies: ['k_000000ff'] }), { ok: false, reason: 'unknown-dependency' })
  const first = addTask(team, { subject: 'a' })
  assert.equal(first.ok, true)
  assert.equal(addTask(team, { id: first.task.id, subject: 'dup' }).reason, 'invalid-id')
  const second = addTask(team, { subject: 'b', dependencies: [first.task.id] })
  assert.equal(second.ok, true)
  assert.deepEqual(second.task.dependencies, [first.task.id])
})

// ---------------------------------------------------------------------------
// listTeams
// ---------------------------------------------------------------------------

test('listTeams：按创建时间升序列出摘要，坏文件与非法文件名被跳过而不影响其余', async () => {
  const root = await writableRoot()
  assert.deepEqual(await listTeams(join(root, 'nope')), [], '目录不存在时返回空数组')

  const newer = { ...emptyTeam({ id: 't_00000002', name: 'B', leadId: LEAD, workspaceId: 'w', createdAt: 200 }), phase: 'running' }
  const older = { ...emptyTeam({ id: 't_00000001', name: 'A', leadId: LEAD, workspaceId: 'w', createdAt: 100 }) }
  await writeTeam(root, 't_00000002', newer)
  await writeTeam(root, 't_00000001', older)
  await writeFile(join(root, 'teams', 't_00000003.json'), '{ broken')
  await writeFile(join(root, 'teams', 'not-a-team.json'), JSON.stringify(older))
  await writeFile(join(root, 'teams', 'notes.txt'), 'x')

  assert.deepEqual(await listTeams(root), [
    { id: 't_00000001', name: 'A', createdAt: 100, phase: 'staged' },
    { id: 't_00000002', name: 'B', createdAt: 200, phase: 'running' },
  ])
})

// ---------------------------------------------------------------------------
// 端到端：加人 + 落盘 + 读回
// ---------------------------------------------------------------------------

test('加人 → 落盘 → 读回：名册与任务完整、id 前缀正确', async () => {
  const root = await writableRoot()
  const team = teamWithLead()
  const result = await withTeamLock(teamLockKey(root, TEAM), async () => {
    const added = addAgent(team, { name: 'Alice', role: '后端', capabilities: ['files', 'shell'] })
    assert.equal(added.ok, true)
    assert.equal(addTask(team, { subject: '迁移 auth', assignee: added.agent.id }).ok, true)
    await writeTeam(root, TEAM, team)
    return added.agent.id
  })

  const back = await readTeam(root, TEAM)
  assert.equal(back.agents[result].name, 'Alice')
  assert.deepEqual(back.agents[result].capabilities, ['files', 'shell'])
  assert.equal(Object.values(back.tasks)[0].assignee, result)
  assert.equal(isValidId(back.id, TEAM_ID_PREFIX), true)
})
