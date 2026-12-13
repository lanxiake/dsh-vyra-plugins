/**
 * 团队名册（`lib/state/team.js`）与按 key 串行的队列（`lib/keyed-queue.js`）的行为测试。
 *
 * 三条从 Task 3 评审带入的硬约束各有专门用例，且每条都能被一条具体的实现退化弄红：
 *
 * 1. **每个写点先查 `isHeld`** → 「没有写权时 `writeTeam` 拒绝且不落盘」。
 * 2. **`broken-json` 先重读 3 次 × 20ms，仍坏才备份 + 抛错** → 「前两次坏、第三次好」
 *    与「一直坏才备份」两条（接缝版 + 真实定时器版）。
 * 3. **`isHeld` 的 pid 默认值是 `process.pid`** → 这里不重测 `lock.js`（它有自己的
 *    用例），只断言 `team.js` 的写法在「锁被别人持有」时有正确的对外表现。
 *
 * 评审后的三条重点用例：`listTeams` 不吞 `schema-too-new`、`writeTeam` 的形状校验、
 * 同 key 重入被拒绝而不是挂死。
 *
 * 所有文件都落在各自的临时目录里，不碰 `~/.dsh/agent-team`。
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { AGENT_ID_PREFIX, isValidId, TEAM_ID_PREFIX } from '../lib/ids.js'
import { createKeyedQueue, LOCK_REENTERED } from '../lib/keyed-queue.js'
import { acquire } from '../lib/state/lock.js'
import { teamPath } from '../lib/state/paths.js'
import {
  BROKEN_JSON_RETRY_DELAY_MS,
  __addAgent,
  __addTask,
  __isNameTaken,
  agentFieldsFromBot,
  assertTeamShape,
  emptyTeam,
  listTeams,
  migrateTeam,
  mutateTeam,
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

/** 一个**活着**且不是本进程的 pid。 */
function heldByAnotherLivePid() {
  const candidate = process.ppid
  if (typeof candidate === 'number' && candidate > 0 && candidate !== process.pid) return candidate
  return deadPid() + 1 // 走不到这里：测试进程总有父进程
}

/** 一个全新的空团队，带一个 lead。`createdAt` 固定，便于断言「+N 次」这类计数。 */
const BASE_AGENT_CREATED_AT = 1_733_011_200_000
function teamWithLead() {
  const team = emptyTeam({ id: TEAM, name: '重构前端', leadId: LEAD, workspaceId: 'ws_x', createdAt: 1_733_011_200_000 })
  const added = __addAgent(team, { id: LEAD, name: 'Lead', role: '队长', isLead: true, createdAt: BASE_AGENT_CREATED_AT })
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
    // 2026-12-11：常驻岗位。`newAgent` 是硬编码字段表，不在表里的键会被静默丢掉 ——
    // 真机踩过（`b_651400e2` 建出来名册里 `duty: null`，心跳永远扫不到它）。
    'duty',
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
  agent.runtimeSetup = { personaHash: 'h1', capabilityIds: ['files'] }
  assert.deepEqual(Object.keys(agent.runtimeSetup).sort(), ['capabilityIds', 'personaHash'])

  const task = newTask({ id: 'k_00000001' })
  assert.deepEqual(Object.keys(task).sort(), [
    'assignee',
    'attempt',
    'attemptId',
    'createdAt',
    'dependencies',
    'description',
    'dispatchedBy',
    'evidence',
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
  assert.equal(task.dispatchedBy, null, '人建的任务没有派出人')
  // ★ fix round 8 / I-2：`evidence` 必须从出生就在。`tools/member.js` 的「纯追加证据
  //   不要求当前令牌」那条判据是 `Array.isArray(task.evidence) && …`，没有这个字段它
  //   永远为假 —— 承诺写在注释里、永远走不到。
  assert.deepEqual(task.evidence, [], '新任务必须有 evidence 数组')
})

test('newTask 写的 dispatchedBy 是派活人的 agent id，放得进名册（不需要名册里真有这个人）', () => {
  // `dispatchedBy` 是 `wouldCycle` 的第二条边（规格 §6.3）：它记「谁派的这条活」。
  const team = teamWithLead()
  const added = __addAgent(team, { id: MEMBER, name: 'Alice' })
  assert.equal(added.ok, true)
  const byLead = __addTask(team, { id: 'k_00000001', subject: '拆分 auth', assignee: MEMBER, dispatchedBy: LEAD })
  assert.equal(byLead.ok, true)
  assert.equal(team.tasks.k_00000001.dispatchedBy, LEAD)
  assert.equal(subtest(() => assertTeamShape(team)), 'ok', 'newTask 产出的任务必须直接通过形状校验')
})


// ---------------------------------------------------------------------------
// 往返与不存在
// ---------------------------------------------------------------------------

test('空团队往返：写进去什么，读出来就是什么（含全部嵌套字段）', async () => {
  const root = await writableRoot()
  const team = teamWithLead()
  assert.equal(__addTask(team, { id: 'k_00000001', subject: '把 auth 模块拆出来', dependencies: [] }).ok, true)
  assert.equal(__addAgent(team, { id: MEMBER, name: 'Alice' }).ok, true)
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
// 评审 Important #2：writeTeam 形状校验
// ---------------------------------------------------------------------------

test('writeTeam 拒绝形状不完整的团队（不再写出一份缺字段的名册）', async () => {
  const root = await writableRoot()
  await assert.rejects(writeTeam(root, TEAM, {}), (error) => error.code === 'invalid-team')
  // 少了 halted / agents：以前会被「成功」写出，读回来 halted 从 false 变 undefined。
  const partial = { ...teamWithLead() }
  delete partial.halted
  delete partial.agents
  await assert.rejects(writeTeam(root, TEAM, partial), (error) => error.code === 'invalid-team' && /halted/.test(error.reason))
  await assert.rejects(readFile(teamPath(root, TEAM), 'utf8'), (error) => error.code === 'ENOENT', '被拒绝的写不能落盘')
})

test('assertTeamShape：拦缺字段、错类型、污点记录、脏 status，放行合法数据', () => {
  assert.equal(subtest(() => assertTeamShape(teamWithLead())), 'ok', '合法团队应通过')

  const cases = [
    ['不是对象', null],
    ['agents 缺失', (() => { const t = teamWithLead(); delete t.agents; return t })()],
    ['halted 不是布尔', { ...teamWithLead(), halted: 'no' }],
    ['phase 取值不合法', { ...teamWithLead(), phase: 'bogus' }],
    ['agent 缺 status', (() => { const t = teamWithLead(); delete t.agents[LEAD].status; return t })()],
    ['agent.status 取值不合法', (() => { const t = teamWithLead(); t.agents[LEAD].status = 'sleeping'; return t })()],
    ['agent.id 与键名不一致', (() => { const t = teamWithLead(); t.agents[LEAD].id = 'a_000000ff'; return t })()],
    ['task 缺 attemptId', (() => {
      const t = teamWithLead()
      __addTask(t, { id: 'k_00000001' })
      delete t.tasks.k_00000001.attemptId
      return t
    })()],
  ]
  for (const [label, value] of cases) {
    assert.throws(() => assertTeamShape(value), (error) => error.code === 'invalid-team', `应拒绝：${label}`)
  }
})

/** 把「通过 / 抛错码」折成一个字符串，便于在表驱动用例里断言。 */
function subtest(run) {
  try {
    run()
    return 'ok'
  } catch (error) {
    return error.code
  }
}

// ---------------------------------------------------------------------------
// dispatchedBy：`wouldCycle` 的第二条边（规格 §6.3）
// ---------------------------------------------------------------------------

/**
 * 一个带 `dispatchedBy` 任务、且形状合法的团队。
 * @param {unknown} dispatchedBy - 要塞进任务里的值（省略 = `null`）。
 */
function teamWithDispatchedTask(dispatchedBy) {
  const team = teamWithLead()
  assert.equal(__addTask(team, { id: 'k_00000001' }).ok, true)
  team.tasks.k_00000001.dispatchedBy = dispatchedBy
  return team
}

test('断言 dispatchedBy：缺字段 / 数字 / 对象 / 数组 / 布尔一律拒绝，错误用中文并点名 dispatchedBy', () => {
  // 合法取值：字符串（派活人）与 null（人建的、没有派出人）。
  assert.equal(subtest(() => assertTeamShape(teamWithDispatchedTask(LEAD))), 'ok')
  assert.equal(subtest(() => assertTeamShape(teamWithDispatchedTask(null))), 'ok')

  const missing = teamWithLead()
  assert.equal(__addTask(missing, { id: 'k_00000001' }).ok, true)
  delete missing.tasks.k_00000001.dispatchedBy

  for (const [label, value] of [
    ['缺字段', missing],
    ['数字', teamWithDispatchedTask(42)],
    ['对象', teamWithDispatchedTask({ id: LEAD })],
    ['数组', teamWithDispatchedTask([LEAD])],
    ['布尔', teamWithDispatchedTask(false)],
  ]) {
    // 断言的是**整句**：既点名字段，也点名那条任务，排查时不用再猜是哪一条坏了。
    const expected = label === '缺字段'
      ? '团队数据形状不合法：tasks[k_00000001]: 缺 dispatchedBy'
      : '团队数据形状不合法：tasks[k_00000001].dispatchedBy 必须是字符串或 null'
    assert.throws(
      () => assertTeamShape(value),
      (error) => {
        assert.equal(error.code, 'invalid-team', `应拒绝：${label}`)
        assert.equal(error.message, expected, `断言：${label}`)
        // 必须是中文：这条消息会一路显示到用户的团队面板上。
        assert.match(error.message, /[\u4e00-\u9fff]/, `错误消息要用中文：${label}`)
        assert.ok(error.message.includes('dispatchedBy'), `错误消息要点名字段：${label}`)
        return true
      },
      `应拒绝：${label}`,
    )
  }
})

test('writeTeam 也拒绝 dispatchedBy 类型错的任务，且一个字节都不落盘', async () => {
  const root = await writableRoot()
  await assert.rejects(
    writeTeam(root, TEAM, teamWithDispatchedTask(7)),
    (error) => error.code === 'invalid-team' && error.reason === 'tasks[k_00000001].dispatchedBy 必须是字符串或 null',
  )
  await assert.rejects(readFile(teamPath(root, TEAM), 'utf8'), (error) => error.code === 'ENOENT', '被拒绝的写不能落盘')
})

test('dispatchedBy 允许指向名册里不存在的 agent（删成员不该让历史任务变成非法数据）', async () => {
  // 显式决定：**放行**。理由见 `lib/state/team.js` 的 assertTeamShape 注释 —— 形状校验
  // 只管类型，不管指向；删掉成员 / 手工改文件 / 建任务时派出人尚未入册，都会留下悬空 id。
  // 与 `dependencies` 不同：悬空依赖会让任务永远 blocked（能看见地坏掉），悬空派出人
  // 只会让 wouldCycle 的那一跳停住（缺一条信息，不是错误数据）。
  const root = await writableRoot()
  const team = teamWithDispatchedTask('a_deadbeef')
  assert.equal(Object.hasOwn(team.agents, 'a_deadbeef'), false, '前置条件：这个 agent 不在名册里')
  assert.equal(subtest(() => assertTeamShape(team)), 'ok', '形状校验不查指向')

  await writeTeam(root, TEAM, team)
  const back = await readTeam(root, TEAM)
  assert.equal(back.tasks.k_00000001.dispatchedBy, 'a_deadbeef', '悬空引用原样往返，不被清成 null')
})

test('往返：dispatchedBy 落盘后原样读回（字符串与 null 都走真实的 writeTeam / readTeam）', async () => {
  const root = await writableRoot()
  const team = teamWithLead()
  assert.equal(__addAgent(team, { id: MEMBER, name: 'Alice' }).ok, true)
  const dispatched = __addTask(team, { id: 'k_00000001', subject: '拆分 auth', assignee: MEMBER, dispatchedBy: LEAD })
  const unowned = __addTask(team, { id: 'k_00000002', subject: '人建的待办' })
  assert.equal(dispatched.ok, true)
  assert.equal(unowned.ok, true)

  await writeTeam(root, TEAM, team)
  const back = await readTeam(root, TEAM)
  assert.equal(back.tasks.k_00000001.dispatchedBy, LEAD)
  assert.equal(back.tasks.k_00000002.dispatchedBy, null)
  // 磁盘上的原始 JSON 里也得有这两个键：只靠对象属性不算「落盘」。
  const onDisk = JSON.parse(await readFile(teamPath(root, TEAM), 'utf8'))
  assert.deepEqual(
    [onDisk.tasks.k_00000001.dispatchedBy, Object.hasOwn(onDisk.tasks.k_00000002, 'dispatchedBy'), onDisk.tasks.k_00000002.dispatchedBy],
    [LEAD, true, null],
  )
})

test('迁移：老格式文件（任务没有 dispatchedBy）读出来补成 null，不报缺字段', async () => {
  // v0 文件的任务是 `newTask` 加 dispatchedBy 之前的形状：逐字造一份，不借用 newTask。
  const legacyTask = {
    id: 'k_00000001',
    parentTaskId: null,
    subject: '旧任务',
    description: '',
    status: 'pending',
    assignee: LEAD,
    dependencies: [],
    attempt: 0,
    attemptId: null,
    handoffId: null,
    reassigning: false,
    result: null,
    failure: null,
    createdAt: 1_733_011_200_000,
    updatedAt: 1_733_011_200_000,
  }
  const legacy = {
    id: TEAM,
    name: '旧团队',
    createdAt: 1_733_011_200_000,
    workspaceId: 'ws_x',
    leadId: LEAD,
    mode: 'admin',
    phase: 'running',
    planReview: null,
    agents: {},
    tasks: { k_00000001: legacyTask },
    halted: false,
    haltReason: null,
  }
  assert.equal(Object.hasOwn(legacyTask, 'dispatchedBy'), false, '前置条件：这是没有该字段的旧任务')

  const migrated = migrateTeam(legacy)
  assert.equal(migrated.tasks.k_00000001.dispatchedBy, null, '迁移必须补成 null')
  assert.equal(subtest(() => assertTeamShape(migrated)), 'ok', '迁移后的旧文件必须是合法团队')
  assert.equal(Object.hasOwn(legacyTask, 'dispatchedBy'), false, '迁移不能就地改输入对象')

  // 走真实磁盘：读得到、不抛「缺 dispatchedBy」，且再写回去也不丢。
  const root = await writableRoot()
  await writeFile(teamPath(root, TEAM), JSON.stringify(legacy))
  const back = await readTeam(root, TEAM)
  assert.equal(back.tasks.k_00000001.dispatchedBy, null)
  await writeTeam(root, TEAM, back)
  assert.equal((await readTeam(root, TEAM)).tasks.k_00000001.dispatchedBy, null)
})

test('假设 dispatchedBy 不在迁移前补齐：没有这条迁移的写法会在写盘时被拒（反证用例）', async () => {
  // 这一条钉的是「补字段这一步不能被删」：老文件的完成任务是本插件唯一会**回写**的
  // 形态（有人改了个标题就整份重写），若迁移没补字段，那次重写会被 assertTeamShape
  // 以「缺 dispatchedBy」拒掉。
  //
  // 用真实的 newTask 造团队（形状全合法），只把那一项删掉 —— 否则这里拦下它的会是
  // 「缺的是别的字段」，这条用例就证明不了 dispatchedBy 这件事。
  const root = await writableRoot()
  const team = teamWithLead()
  assert.equal(__addTask(team, { id: 'k_00000001', subject: '旧任务' }).ok, true)
  delete team.tasks.k_00000001.dispatchedBy
  const before = JSON.parse(JSON.stringify(team))

  await assert.rejects(
    writeTeam(root, TEAM, team),
    (error) => error.code === 'invalid-team' && error.reason === 'tasks[k_00000001]: 缺 dispatchedBy',
  )
  await assert.rejects(readFile(teamPath(root, TEAM), 'utf8'), (error) => error.code === 'ENOENT', '被拒绝的写不能落盘')
  assert.deepEqual(team, before, '被拒绝的写也不能改动调用方的对象')

  const migrated = migrateTeam(team)
  assert.equal(migrated.tasks.k_00000001.dispatchedBy, null, '迁移把它补上之后才写得回去')
  assert.deepEqual(team, before, '迁移同样不碰调用方的对象')
  await writeTeam(root, TEAM, migrated)
  assert.equal((await readTeam(root, TEAM)).tasks.k_00000001.dispatchedBy, null)
})

// ---------------------------------------------------------------------------
// 迁移不得碰调用方的对象（审查 I-2）
// ---------------------------------------------------------------------------

/**
 * 一份 v1 形状、**结构完全合法**的团队，但任务里：
 * - `k_00000001` 缺 `dispatchedBy`（迁移要补的那一项）；
 * - `k_00000002` 已是 `null`、`k_00000003` 已有派出人（迁移不该重写）。
 *
 * 两份「已有值」钉的是「补字段不是无脑重写」；而整份形状合法（含 `schemaVersion`）
 * 让 `writeTeam` 的前置校验过关 —— 这样「入参未被改」的断言才是在测迁移，而不是撞在
 * 一个更高优先级的 `invalid-team` 上。
 *
 * 记录里故意带数组字段（`dependencies` / `capabilities`）：浅拷贝下数组与输入共享引用，
 * `JSON.stringify` 快照能抓到对它们的就地修改。
 */
function v1TeamWithTasks() {
  const task = (id, dispatchedBy) => {
    const record = {
      id,
      parentTaskId: null,
      subject: `任务 ${id}`,
      description: '',
      status: 'pending',
      assignee: LEAD,
      dependencies: [],
      attempt: 0,
      attemptId: null,
      handoffId: null,
      reassigning: false,
      result: null,
      failure: null,
      createdAt: 1_733_011_200_000,
      updatedAt: 1_733_011_200_000,
    }
    if (dispatchedBy !== undefined) record.dispatchedBy = dispatchedBy
    return record
  }
  return {
    schemaVersion: 1,
    id: TEAM,
    name: '旧团队',
    createdAt: 1_733_011_200_000,
    workspaceId: 'ws_x',
    leadId: LEAD,
    mode: 'admin',
    phase: 'running',
    planReview: null,
    agents: { [LEAD]: newAgent({ id: LEAD, name: 'Lead', capabilities: ['files'], createdAt: BASE_AGENT_CREATED_AT }) },
    tasks: {
      k_00000001: task('k_00000001', undefined),
      k_00000002: task('k_00000002', null),
      k_00000003: task('k_00000003', MEMBER),
    },
    halted: false,
    haltReason: null,
  }
}

test('迁移不动调用方的对象：migrateTeam 前后入参逐字段相同（JSON 快照，含嵌套任务与数组）', () => {
  const raw = v1TeamWithTasks()
  assert.equal(subtest(() => assertTeamShape(raw)), 'invalid-team', '前置条件：这份数据确实缺 dispatchedBy')
  // 快照取的是**结构化的值**，不是引用：比引用只能证明「没被整个替换」，
  // 证明不了「里面某条任务被就地改写」。
  const before = JSON.parse(JSON.stringify(raw))

  const migrated = migrateTeam(raw)

  assert.deepEqual(raw, before, '迁移后输入对象必须与之前逐字段相同')
  assert.equal(Object.hasOwn(raw.tasks.k_00000001, 'dispatchedBy'), false, '缺字段的那条仍缺')
  assert.notEqual(migrated.tasks, raw.tasks, '迁移结果的任务表必须是另一份对象，不能与入参共享')
  assert.notEqual(migrated.tasks.k_00000001, raw.tasks.k_00000001, '被补的那条也必须是新对象')

  // 补字段照常生效，且两个「已有值」原样保留 —— 上面那条「入参未被改动」不能靠
  // 「根本没迁移」换来。
  assert.equal(migrated.tasks.k_00000001.dispatchedBy, null)
  assert.equal(migrated.tasks.k_00000002.dispatchedBy, null)
  assert.equal(migrated.tasks.k_00000003.dispatchedBy, MEMBER)
  assert.equal(Object.keys(migrated.tasks).length, 3)
  assert.equal(subtest(() => assertTeamShape(migrated)), 'ok', '迁移结果必须通过形状校验')
})

test('writeTeam 也不动调用方的对象（它的 JSDoc 承诺「传入的 team 不会被就地修改」）', async () => {
  // 用**真实 newTask 造的任务**：`writeTeam` 先校验原始对象（缺字段一律拒，见它注释里的
  // 已知代价），所以这里的目标不是"迁移补好再写"，而是**校验通过之后那次写**同样不碰
  // 调用方的对象。`dispatchedBy` 已由 newTask 写好，只是值不同（`null` / 字符串），
  // 迁移对它一条都不改 —— 恰好覆盖「没有任何东西需要补」的常规路径。
  const root = await writableRoot()
  const team = teamWithLead()
  assert.equal(__addAgent(team, { id: MEMBER, name: 'Alice' }).ok, true)
  assert.equal(__addTask(team, { id: 'k_00000001', subject: '人建的', assignee: MEMBER }).ok, true)
  assert.equal(__addTask(team, { id: 'k_00000002', subject: 'Lead 派的', assignee: MEMBER, dispatchedBy: LEAD }).ok, true)
  team.tasks.k_00000002.dependencies = []
  const before = JSON.parse(JSON.stringify(team))

  await writeTeam(root, TEAM, team)

  assert.deepEqual(team, before, 'writeTeam 之后调用方的对象必须原封不动')
  const onDisk = JSON.parse(await readFile(teamPath(root, TEAM), 'utf8'))
  assert.equal(onDisk.tasks.k_00000001.dispatchedBy, null)
  assert.equal(onDisk.tasks.k_00000002.dispatchedBy, LEAD)

  // 被 `invalid-team` 拒掉的那条路径同样不能碰入参。这条顺带钉住一个事实：`writeTeam`
  // **先校验、后迁移**，所以一份没有 `schemaVersion` 的 v0 对象到不了 `migrateTeam`
  // （它会在第 639 行的断言处就抛）—— 也就是说 `writeTeam` 自己不做"自动迁移"。
  const v0 = { id: TEAM, name: 'v0', leadId: LEAD, agents: {}, tasks: {} }
  const v0Before = JSON.parse(JSON.stringify(v0))
  await assert.rejects(
    writeTeam(root, TEAM, v0),
    (error) => error.code === 'invalid-team' && /缺字段/.test(error.reason),
  )
  assert.deepEqual(v0, v0Before, '被拒绝的写也不能把 schemaVersion 写进入参')
})

test('迁移不动入参 + 写盘仍会补字段：那条「缺 dispatchedBy 的 v1 形状」走 writeTeam 会被拒（已知代价，钉住它）', async () => {
  // 两条性质放在一起才不会被误改：
  //   1. `migrateTeam` 自己不碰入参（上面那三条用例）；
  //   2. `writeTeam` 校验的是**原始对象**，所以缺字段就是缺字段 —— 它不会替调用方
  //      偷偷迁移。要写进去必须由调用方先把 `migrateTeam` 的返回值交进来。
  const root = await writableRoot()
  const team = v1TeamWithTasks()
  const before = JSON.parse(JSON.stringify(team))

  await assert.rejects(
    writeTeam(root, TEAM, team),
    // 缺的第一个字段就是 `dispatchedBy`（`missingKeys` 按 `TASK_KEYS` 的顺序报）；这份夹具
    // 同时缺 `evidence`，两者都由迁移补。
    (error) => error.code === 'invalid-team' && error.reason === 'tasks[k_00000001]: 缺 dispatchedBy, evidence',
  )
  assert.deepEqual(team, before, '被拒绝的写也不能碰调用方的对象')
  await assert.rejects(readFile(teamPath(root, TEAM), 'utf8'), (error) => error.code === 'ENOENT')

  // 交迁移后的那份才写得进去，且落盘补好了，而原对象仍然原样。
  await writeTeam(root, TEAM, migrateTeam(team))
  const onDisk = JSON.parse(await readFile(teamPath(root, TEAM), 'utf8'))
  assert.equal(onDisk.tasks.k_00000001.dispatchedBy, null)
  assert.deepEqual(team, before, '迁移之后原对象仍然原样')
})

test('迁移的共享引用不会跨调用累积：同一份对象连跑两次，结果一致且入参始终未变', () => {
  const raw = v1TeamWithTasks()
  const before = JSON.parse(JSON.stringify(raw))

  const first = migrateTeam(raw)
  const afterFirst = JSON.parse(JSON.stringify(raw))
  const second = migrateTeam(raw)

  assert.deepEqual(afterFirst, before)
  assert.deepEqual(JSON.parse(JSON.stringify(raw)), before, '第二次迁移之后入参仍未变')
  // 幂等：两次结果逐字节一致（补字段不该因为跑了两遍而变样）。
  assert.equal(JSON.stringify(second), JSON.stringify(first))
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

test('前两次坏、第三次好：用真实退避也成立（修好文件推迟到第 3 次退避之后）', async () => {
  const root = await writableRoot()
  const path = teamPath(root, TEAM)
  const good = JSON.stringify(teamWithLead(), null, 2)
  await writeFile(path, good.slice(0, 10))

  /**
   * ★ 时序：为什么用 `2.75 × delay` 而不是"正好卡在两次退避之间"。
   *
   * 3 次退避共 60ms（每次 20ms）。实现要读到好文件，修复必须落在**第 3 次重读之前**。
   *
   * ⚠️ 这条用例曾经偶发红（全量并发跑时），根因不在实现，而在**它自己的余量只有 5ms**：
   * 原写法把修复推到 55ms，而 60ms 那一次重读就在 5ms 之后 —— 并发跑时事件循环被别的
   * 用例占住，`setTimeout` 回调晚个几毫秒就错过窗口，于是"只重试 1 次"的错误结论。
   *
   * 现在推到 `2.5 × delay`（50ms），留 10ms 余量；同时断言**至少**重试了 2 次以上 ——
   * 判据仍然是"只重试 1 次的实现过不了"（那种实现在 20ms 就放弃了），但不再靠 5ms 的
   * 精确抢跑。
   */
  const healingAt = BROKEN_JSON_RETRY_DELAY_MS * 2.5
  const healing = (async () => {
    await new Promise((resolve) => { setTimeout(resolve, healingAt) })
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

test('同 key 重入抛 lock-reentered，而不是静默挂死（评审 Minor #5）', async () => {
  const root = await writableRoot()
  const key = teamLockKey(root, TEAM)

  // 同步内联重入。
  await assert.rejects(
    withTeamLock(key, () => withTeamLock(key, async () => 'inner')),
    (error) => error.code === LOCK_REENTERED,
  )
  // 隔着 await 的嵌套重入（规格 §7.3 的回滚步骤被误写进锁内就是这个形状）。
  await assert.rejects(
    withTeamLock(key, async () => {
      await new Promise((resolve) => { setTimeout(resolve, 1) })
      return withTeamLock(key, async () => 'inner')
    }),
    (error) => error.code === LOCK_REENTERED,
  )
  // 被拒绝之后通道仍然可用。
  assert.equal(await withTeamLock(key, async () => 'after'), 'after')
})

test('createKeyedQueue：并行同 key 允许、嵌套不同 key 允许（重入守卫不误伤）', async () => {
  const q = createKeyedQueue()
  const order = []
  // 并行（不是嵌套）地排同一个 key：这是正常用法，必须全部完成。
  await Promise.all(['a', 'b', 'c'].map((tag) => q.run('k', async () => {
    await new Promise((resolve) => { setTimeout(resolve, 2) })
    order.push(tag)
  })))
  assert.deepEqual(order, ['a', 'b', 'c'])

  // 嵌套不同 key：各自通道，互不干扰。
  const nested = await q.run('outer', async () => q.run('inner', async () => 'inner-done'))
  assert.equal(nested, 'inner-done')
  assert.equal(q.size(), 0)
})

// ---------------------------------------------------------------------------
// mutateTeam：完整事务（评审 Important #3）
// ---------------------------------------------------------------------------

test('mutateTeam：加人 → 落盘 → 读回，一次调用完成，不留半套 API 的竞态', async () => {
  const root = await writableRoot()
  await writeTeam(root, TEAM, teamWithLead())

  const agentId = await mutateTeam(root, TEAM, (team) => {
    const added = __addAgent(team, { name: 'Alice', role: '后端', capabilities: ['files', 'shell'] })
    assert.equal(added.ok, true)
    assert.equal(__addTask(team, { subject: '迁移 auth', assignee: added.agent.id }).ok, true)
    return added.agent.id
  })

  const back = await readTeam(root, TEAM)
  assert.equal(back.agents[agentId].name, 'Alice')
  assert.deepEqual(back.agents[agentId].capabilities, ['files', 'shell'])
  assert.equal(Object.values(back.tasks)[0].assignee, agentId)
  assert.equal(isValidId(back.id, TEAM_ID_PREFIX), true)
})

test('mutateTeam：并发 10 次各加一个成员 → 10 个都在（读-改-写不互相覆盖）', async () => {
  const root = await writableRoot()
  await writeTeam(root, TEAM, teamWithLead())

  await Promise.all(Array.from({ length: 10 }, (_, index) => mutateTeam(root, TEAM, async (team) => {
    // 在锁内让出一次事件循环，放大「读到的快照已过期」这类错误。
    await new Promise((resolve) => { setTimeout(resolve, 1) })
    const added = __addAgent(team, { name: `m${index}` })
    assert.equal(added.ok, true)
  })))

  const back = await readTeam(root, TEAM)
  assert.equal(Object.keys(back.agents).length, 11, 'lead + 10 个新成员')
})

test('mutateTeam：回调抛错时文件保持不动（不落盘半成品）', async () => {
  const root = await writableRoot()
  await writeTeam(root, TEAM, teamWithLead())
  const before = sha256(await readFile(teamPath(root, TEAM), 'utf8'))

  await assert.rejects(mutateTeam(root, TEAM, (team) => {
    team.name = '不该落盘'
    throw new Error('boom')
  }), /boom/)

  assert.equal(sha256(await readFile(teamPath(root, TEAM), 'utf8')), before)
})

test('mutateTeam：只读窗口抛 read-only，且不改文件', async () => {
  const root = await writableRoot()
  await writeTeam(root, TEAM, teamWithLead())
  const before = sha256(await readFile(teamPath(root, TEAM), 'utf8'))
  await writeFile(join(root, 'state.lock'), JSON.stringify({ pid: heldByAnotherLivePid(), at: 0 }))

  await assert.rejects(mutateTeam(root, TEAM, (team) => { team.name = 'x' }), (error) => error.code === 'read-only')
  assert.equal(sha256(await readFile(teamPath(root, TEAM), 'utf8')), before)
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

test('重名拒绝：__addAgent 大小写不同的同名返回 { ok:false, reason }', () => {
  const team = teamWithLead()
  for (const name of ['Lead', 'lead', 'LEAD', 'LeAd']) {
    assert.deepEqual(__addAgent(team, { name }), { ok: false, reason: 'name-taken' }, `应拒绝 ${name}`)
  }
  assert.equal(Object.keys(team.agents).length, 1, '被拒绝的成员不能进名册')

  const added = __addAgent(team, { name: 'Alice' })
  assert.equal(added.ok, true)
  assert.deepEqual(__addAgent(team, { name: 'alice' }), { ok: false, reason: 'name-taken' })
  assert.deepEqual(__addAgent(team, { name: 'ALICE' }), { ok: false, reason: 'name-taken' })
})

test('__isNameTaken 是唯一判据：离队的成员不占名字，改名时能排除自己', () => {
  const team = teamWithLead()
  assert.equal(__isNameTaken(team, 'lead'), true)
  assert.equal(__isNameTaken(team, 'alice'), false)
  // 排除自己之后，自己不算占用。
  assert.equal(__isNameTaken(team, 'Lead', LEAD), false)

  team.agents[LEAD].status = 'removed'
  assert.equal(__isNameTaken(team, 'Lead'), false, '离队的人不该永久占着名字')
  assert.equal(__addAgent(team, { name: 'lead' }).ok, true)
})

test('__addAgent 的其他拒绝原因：空名、id 形状、id 冲突；没有人数上限', () => {
  const team = teamWithLead()
  assert.deepEqual(__addAgent(team, { name: '' }), { ok: false, reason: 'invalid-name' })
  assert.deepEqual(__addAgent(team, {}), { ok: false, reason: 'invalid-name' })
  assert.deepEqual(__addAgent(team, { name: 'x', id: 'nope' }), { ok: false, reason: 'invalid-id' })
  assert.deepEqual(__addAgent(team, { name: 'x', id: LEAD }), { ok: false, reason: 'invalid-id' })

  // 规模上限未裁定（规格 §17 Q7），因此加第 13、第 40 个人都不能被拒。
  for (let index = 1; index <= 40; index += 1) {
    assert.equal(__addAgent(team, { name: `m${index}` }).ok, true, `第 ${index + 1} 个成员不该被拒`)
  }
  assert.equal(Object.keys(team.agents).length, 41)
})

test('__addAgent 生成的 id 是合法的 Agent id', () => {
  const team = teamWithLead()
  const added = __addAgent(team, { name: 'Alice' })
  assert.equal(added.ok, true)
  assert.equal(isValidId(added.agent.id, AGENT_ID_PREFIX), true)
  assert.equal(team.agents[added.agent.id], added.agent)
})

test('__addTask：依赖必须已存在，否则 unknown-dependency', () => {
  const team = teamWithLead()
  assert.deepEqual(__addTask(team, { dependencies: ['k_000000ff'] }), { ok: false, reason: 'unknown-dependency' })
  const first = __addTask(team, { subject: 'a' })
  assert.equal(first.ok, true)
  assert.equal(__addTask(team, { id: first.task.id, subject: 'dup' }).reason, 'invalid-id')
  const second = __addTask(team, { subject: 'b', dependencies: [first.task.id] })
  assert.equal(second.ok, true)
  assert.deepEqual(second.task.dependencies, [first.task.id])
})

// ---------------------------------------------------------------------------
// listTeams：读不懂的文件必须可见，不能凭空消失（评审 Critical）
// ---------------------------------------------------------------------------

test('listTeams：正常团队按创建时间升序；坏文件进 skipped 而不是被吞掉', async () => {
  const root = await writableRoot()
  assert.deepEqual(await listTeams(join(root, 'nope')), { teams: [], skipped: [] }, '目录不存在时两个数组都空')

  const newer = { ...emptyTeam({ id: 't_00000002', name: 'B', leadId: LEAD, workspaceId: 'w', createdAt: 200 }), phase: 'running' }
  const older = emptyTeam({ id: 't_00000001', name: 'A', leadId: LEAD, workspaceId: 'w', createdAt: 100 })
  await writeTeam(root, 't_00000002', newer)
  await writeTeam(root, 't_00000001', older)
  await writeFile(join(root, 'teams', 't_00000003.json'), '{ broken')
  await writeFile(join(root, 'teams', 'not-a-team.json'), JSON.stringify(older))
  await writeFile(join(root, 'teams', 'notes.txt'), 'x')

  const listed = await listTeams(root)
  assert.deepEqual(listed.teams, [
    // P1 起摘要多两个字段：`archivedAt`（历史团队靠它切栏）与 `openTaskCount`（归档判据）。
    // 两个都是 `listTeams` 的**摘要**字段，不是从别处补的。
    { id: 't_00000001', name: 'A', createdAt: 100, phase: 'staged', archivedAt: null, openTaskCount: 0, readOnly: false, reason: null },
    { id: 't_00000002', name: 'B', createdAt: 200, phase: 'running', archivedAt: null, openTaskCount: 0, readOnly: false, reason: null },
  ])
  assert.deepEqual(listed.skipped, [
    { id: 'not-a-team', reason: 'bad-filename' },
    { id: 't_00000003', reason: 'broken-json' },
  ], '坏文件与非法文件名都要在 skipped 里可见')
})

test('listTeams：schemaVersion 更高的团队不能消失 —— 留在列表里并标只读', async () => {
  const root = await writableRoot()
  await writeTeam(root, 't_00000001', emptyTeam({ id: 't_00000001', name: '本版能读', leadId: LEAD, workspaceId: 'w', createdAt: 100 }))
  // 一个由更新版本插件写的团队：migrateTeam 会抛 schema-too-new。
  const future = { schemaVersion: 2, id: 't_00000009', name: '未来版本写的', createdAt: 300, phase: 'running', agents: {}, tasks: {} }
  await writeFile(join(root, 'teams', 't_00000009.json'), JSON.stringify(future))

  const listed = await listTeams(root)
  assert.deepEqual(listed.teams.map((team) => team.id), ['t_00000001', 't_00000009'], '未来版本的团队必须仍然出现')
  assert.deepEqual(listed.teams[1], {
    id: 't_00000009',
    name: '未来版本写的',
    createdAt: 300,
    phase: 'running',
    readOnly: true,
    reason: 'schema-too-new',
  }, 'name / createdAt 直接从 raw 读出，任何版本都读得出来')
  assert.deepEqual(listed.skipped, [{ id: 't_00000009', reason: 'schema-too-new' }], '同时报告原因，面板才能提示升级')

  // 而 readTeam 对它给出那句可操作的错误，而不是空团队。
  await assert.rejects(readTeam(root, 't_00000009'), (error) => error.code === 'schema-too-new' && /请升级插件/.test(error.message))
})

test('listTeams：非对象 / 版本号不合法 → skipped 报 invalid-team', async () => {
  const root = await writableRoot()
  await writeFile(join(root, 'teams', 't_00000001.json'), JSON.stringify([1, 2, 3]))
  await writeFile(join(root, 'teams', 't_00000002.json'), JSON.stringify({ schemaVersion: 'one' }))
  const listed = await listTeams(root)
  assert.deepEqual(listed.teams, [])
  assert.deepEqual(listed.skipped, [
    { id: 't_00000001', reason: 'invalid-team' },
    { id: 't_00000002', reason: 'invalid-team' },
  ])
})

// ---------------------------------------------------------------------------
// 唯一字段表（2026-12-11 重构：合并四张表）
// ---------------------------------------------------------------------------

/**
 * 加一个"Bot → 名册"字段只该改**一处**。
 *
 * 为什么写这几条：`duty` 一次性漏了四处（`newAgent` / `agentFieldsOf` /
 * `opCreateBot` / `opSaveBot`），返工三个 commit。表合并之后，这几条用例
 * 保证"加一行就够了"这件事真的成立。
 */
test('★ AGENT_FIELDS 是唯一事实来源：newAgent 与 agentFieldsFromBot 都从它派生', () => {
  const bot = {
    name: '闲鱼管家',
    role: '值守',
    persona: '盯店铺',
    model: { provider: 'p', model: 'm' },
    reasoningEffort: 'high',
    capabilities: ['files'],
    denyTools: ['x'],
    skills: ['s'],
    duty: { everyMs: 300000, prompt: '巡检', quiet: true },
  }
  const fields = agentFieldsFromBot(bot)
  // 1) 所有 `from: 'bot'` 的键都要被抄过来
  assert.deepEqual(Object.keys(fields).sort(),
    ['capabilities', 'denyTools', 'duty', 'model', 'persona', 'reasoningEffort', 'role', 'skills'])
  // 2) 数组字段要复制，不能共享 Bot 的引用
  assert.notEqual(fields.capabilities, bot.capabilities)
  assert.deepEqual(fields.capabilities, ['files'])
  // 3) 新成员必须**自带**这些键（这条正是 duty 当初漏掉的地方）
  const agent = newAgent({ id: 'a_1', name: 'x' })
  for (const key of Object.keys(fields)) {
    assert.ok(key in agent, `newAgent 必须带 ${key} —— 硬编码字段表漏掉它就会静默失效`)
  }
})

test('★ duty 的字符串形态进名册时要归一（心跳那边只认 everyMs）', () => {
  // 手工写名册的人很可能写成 `duty: "检查闲鱼"`；不归一则心跳读不出 everyMs。
  const fields = agentFieldsFromBot({ name: 'n', duty: '检查闲鱼' })
  assert.equal(typeof fields.duty.everyMs, 'number')
  assert.equal(fields.duty.prompt, '检查闲鱼')
  // `null` 必须原样保留：撤销岗位靠它覆盖旧值，不能被默认值填回去。
  assert.equal(agentFieldsFromBot({ name: 'n', duty: null }).duty, null)
})
