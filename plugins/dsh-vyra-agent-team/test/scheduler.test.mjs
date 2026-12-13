/**
 * 调度器（规格 §7.1–§7.5）的测试。
 *
 * ## 本文件的三条纪律
 *
 * 1. **每条用例都有自己的超时**（`test(name, { timeout: TIMEOUT_MS }, ...)`）。
 *    上一版的教训：一条挂起 = 整个 `node --test` 卡到 120 秒，而且看不出是哪一条。
 * 2. **每个 await 都会 settle**：假 `deliver` / 假 `materialize` 的剧本是数据，不是
 *    "等一个可能永不发生的回调"；需要交错的地方用「闸门」（promise + 明确放行）。
 * 3. **状态机是真的**：名册走真 `acquire` / `writeTeam` / `readTeam` / `mutateTeam`
 *    （真临时目录），账本走真 `openDb`（真 SQLite、真 `claimReady`、真 inbox 租约）。
 *    只有宿主那一侧（`materialize` / `deliver`）是替身 —— 单测里起不了真会话。
 *
 * ## 断言落在哪里
 *
 * 每一次「写完」都**重新 `readTeam` 从磁盘读回来**再断言，不读任何内存里的夹具 ——
 * 否则"写对了但没落盘"这一整类 bug 永远不会被抓住（G4 验收 3 的原话）。
 *
 * ## 关于 work
 *
 * 调度器**只派有真 work 的任务**（账上没有信可投时投出去只会得到 `no-claim`，而 L3 会把
 * `no-claim` 当成"已投递"，等于给空任务盖"已开始"的章）。所以 {@link addTask} **默认**
 * 给每条任务挂一条真 work，用例要测"没有 work"时显式写 `withWork: false`。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { DELIVERY_FAILURE } from '../lib/delivery.js'
import { mayWake } from '../lib/members/presence.js'
import {
  createScheduler,
  __dispatchTo,
  DISPATCH_REASON,
  keysDoNotCollide,
  memberQueueKey,
  parkedKey,
} from '../lib/scheduler.js'
import { openDb } from '../lib/state/db.js'
import { acquire } from '../lib/state/lock.js'
import {
  __addAgent,
  __addTask,
  assertTeamShape,
  emptyTeam,
  migrateTeam,
  mutateTeam,
  readTeam,
  writeTeam,
} from '../lib/state/team.js'
import { openTasksOf, ownedOpenTask, pickTask, wouldCycle } from '../lib/tasks.js'

/** 单条用例的超时（毫秒）：够慢的机器也跑得完，但挂起立刻可见。 */
const TIMEOUT_MS = 5000

// ---------------------------------------------------------------------------
// 固定 id：断言里读起来是"谁"，而不是一串随机 hex
// ---------------------------------------------------------------------------

const TEAM = 't_00000001'
const LEAD = 'a_00000001'
const ALICE = 'a_00000002'
const BOB = 'a_00000003'
const CAROL = 'a_00000004'

/** 成员→会话 id（假注册表用）。 */
const SESSION = {
  [LEAD]: 's_lead_0000001',
  [ALICE]: 's_alice_0000001',
  [BOB]: 's_bob_0000001',
  [CAROL]: 's_carol_0000001',
}

const WORKSPACE = join(tmpdir(), 'dsh-vyra-agent-team-scheduler-ws')

// ---------------------------------------------------------------------------
// 临时目录与真名册
// ---------------------------------------------------------------------------

const dirs = []

async function tempRoot() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vyra-agent-team-scheduler-'))
  dirs.push(dir)
  return dir
}

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

/**
 * 建一个「本进程持有写权」的数据根目录，并落一份真团队。
 *
 * 走产品代码 `acquire`（而不是手搓 `state.lock`）：写入门禁读的是 `isHeld`。
 *
 * @param {{ agents?: string[], setup?: (team: object) => void }} [options]
 * @returns {Promise<{ root: string }>}
 */
async function makeTeam({ agents = ['Alice', 'Bob', 'Carol'], setup } = {}) {
  const root = await tempRoot()
  const held = await acquire(root, { jitter: 0 })
  assert.equal(held.readOnly, false, '测试前置条件：本进程应拿到写权')

  const team = emptyTeam({ id: TEAM, name: '重构前端', leadId: LEAD, workspaceId: 'ws_x', createdAt: 1_733_011_200_000 })
  team.phase = 'running'
  assert.equal(__addAgent(team, { id: LEAD, name: 'Lead', role: '队长', isLead: true, persona: '你是队长。' }).ok, true)
  const ids = { Alice: ALICE, Bob: BOB, Carol: CAROL }
  for (const name of agents) {
    const added = __addAgent(team, { id: ids[name], name, persona: `你是${name}。`, capabilities: ['files'] })
    assert.equal(added.ok, true, `__addAgent(${name}) 失败：${JSON.stringify(added)}`)
  }
  if (typeof setup === 'function') setup(team)
  await writeTeam(root, TEAM, team)
  return { root }
}

const onDisk = (root) => readTeam(root, TEAM)
const taskOnDisk = async (root, taskId) => (await onDisk(root)).tasks[taskId]
const agentOnDisk = async (root, agentId) => (await onDisk(root)).agents[agentId]

/** 改磁盘上的一条任务（用**真** `mutateTeam`，所以真的落盘）。 */
async function patchTask(root, taskId, patch) {
  await mutateTeam(root, TEAM, (team) => {
    assert.ok(team.tasks[taskId] !== undefined, `patchTask：任务 ${taskId} 不在名册里`)
    Object.assign(team.tasks[taskId], patch)
  })
}

/** 改磁盘上的一个成员。 */
async function patchAgent(root, agentId, patch) {
  await mutateTeam(root, TEAM, (team) => {
    assert.ok(team.agents[agentId] !== undefined, `patchAgent：成员 ${agentId} 不在名册里`)
    Object.assign(team.agents[agentId], patch)
  })
}

/** 把成员的会话补齐到名册里（模拟"已经物化过"）。 */
async function materializedAgents(root, ids = [LEAD, ALICE, BOB, CAROL]) {
  await mutateTeam(root, TEAM, (team) => {
    for (const id of ids) if (team.agents[id] !== undefined) team.agents[id].sessionId = SESSION[id]
  })
}

/**
 * 在磁盘上加一条任务（走真实的 `__addTask` → `newTask`）。
 *
 * 默认挂一条真 work；`withWork: false` 时任务没有 work（调度器**不派**这类任务）。
 *
 * @param {string} root
 * @param {object | null} db 账本（`withWork: false` 时可省）
 * @param {object} spec
 * @returns {Promise<string>} 任务 id
 */
async function addTask(root, db, spec) {
  const { withWork = true, ...taskSpec } = spec
  let id
  await mutateTeam(root, TEAM, (team) => {
    const added = __addTask(team, taskSpec)
    assert.equal(added.ok, true, `__addTask 失败：${JSON.stringify(added)}`)
    id = added.task.id
  })
  if (!withWork) return id
  assert.ok(db !== undefined && db !== null, 'addTask 默认挂 work，但没有给账本')
  const fresh = await taskOnDisk(root, id)
  const workId = await db.createWork({
    teamId: TEAM,
    kind: 'delegation',
    from: LEAD,
    to: fresh.assignee ?? ALICE,
    payload: { goal: fresh.subject, workRef: '#' },
  })
  await patchTask(root, id, { outgoing: { workId } })
  return id
}

// ---------------------------------------------------------------------------
// 假宿主：活体注册表
// ---------------------------------------------------------------------------

/**
 * `agents` 服务的替身：登记过的会话答它当前的 `status`，没登记就是 `undefined`
 * （→ `activityDetailOf` 的 `absent`）。它**不做任何判定**。
 */
function fakeAgents() {
  const live = new Map()
  for (const sessionId of Object.values(SESSION)) live.set(sessionId, { id: sessionId, status: 'idle' })
  return {
    get(sessionId) {
      return live.get(sessionId)
    },
    setStatus(sessionId, status) {
      const record = live.get(sessionId)
      if (record === undefined) throw new Error(`fakeAgents: ${sessionId} 不在活体注册表里`)
      record.status = status
    },
    /** 直接登记一条会话（任意 id，用于"任务会话"这类非固定夹具）。 */
    register(sessionId, status = 'idle') {
      live.set(sessionId, { id: sessionId, status })
    },
    drop(sessionId) {
      live.delete(sessionId)
    },
  }
}

// ---------------------------------------------------------------------------
// 账本与替身结果
// ---------------------------------------------------------------------------

const openLedger = (root) => openDb(root)

/** `deliver` 成功分支的返回形状（逐字照抄 `lib/delivery.js`）。 */
function deliveredResult(key, inboxId) {
  return {
    ok: true,
    key: `${key}#${inboxId}`,
    inboxId,
    inboxIds: [inboxId],
    deliveredAt: 1_800_000_000_000,
    messageId: `msg_${inboxId}`,
    warnings: [],
  }
}

/** `deliver` 失败分支的返回形状（逐字照抄 `lib/delivery.js`）。 */
function failedResult(reason, extra = {}) {
  return { ok: false, reason, detail: reason, inboxIds: [], ...extra }
}

/**
 * 真投一封：从账上领第一条待投的信、标成已投递，返回成功形状。
 *
 * 账本这一侧就是**真**的：`pendingInbox` 真读租约、`markInboxDelivered` 真写列。
 */
async function deliverOnce(request) {
  const [row] = await request.db.pendingInbox(request.workId)
  if (row === undefined) return failedResult(DELIVERY_FAILURE.NO_CLAIM)
  await request.db.markInboxDelivered(row.id)
  return deliveredResult(request.key, row.id)
}

/** 一道闸门：让用例精确控制"假 deliver 停在投递中途"的那一刻（不靠 sleep 赌时序）。 */
function gate() {
  let openGate
  const opened = new Promise((resolve) => {
    openGate = resolve
  })
  let entered
  const enterGate = new Promise((resolve) => {
    entered = resolve
  })
  return {
    enter: () => enterGate,
    open: () => openGate(),
    signalEntered: () => entered(),
    wait: () => opened,
  }
}

/** 引用计数式 spy：记下每次调用的实参。 */
function recorder(script) {
  const record = {
    calls: [],
    call(...args) {
      record.calls.push(args)
      return script?.(args)
    },
    get count() {
      return record.calls.length
    },
  }
  return record
}

// ---------------------------------------------------------------------------
// rt（Task 18 装配契约的子集 + 两个测试接缝）
// ---------------------------------------------------------------------------

function makeRt({ root, db, agents: agentsOption, deliver: deliverScript, materialize: materializeScript, limit = null } = {}) {
  const agents = agentsOption === undefined ? fakeAgents() : agentsOption
  const delivered = recorder()
  const materialized = recorder()
  const state = { delivered, materialized, root }

  const rt = {
    root,
    cwd: WORKSPACE,
    dataRoot: () => root,
    workspacePathOf: () => WORKSPACE,
    agents,
    sessions: { flush: () => undefined },
    db: () => db,
    readTeam: (teamId) => readTeam(root, teamId),
    writeTeam: (teamId, team) => writeTeam(root, teamId, team),
    mutateTeam: (teamId, fn) => mutateTeam(root, teamId, fn),
    canWrite: async () => true,
    warn: () => undefined,
    now: () => 1_800_000_000_000,
  }

  rt.__materialize = async (_rt, teamId, agentId) => {
    materialized.call(teamId, agentId)
    if (typeof materializeScript === 'function') return materializeScript(teamId, agentId, state)
    const current = (await readTeam(root, teamId)).agents[agentId]
    const sessionId = current.sessionId ?? SESSION[agentId]
    if (current.sessionId !== sessionId) {
      // 真 `materialize` 会把会话 id 写回名册；替身照做，否则下一刀与真机不同。
      await mutateTeam(root, teamId, (team) => {
        team.agents[agentId] = { ...team.agents[agentId], sessionId }
      })
    }
    return {
      ok: true,
      sessionId,
      reused: current.sessionId !== null,
      verified: true,
      handle: { agent: { id: sessionId, session: { id: sessionId }, followup: () => undefined } },
      degraded: [],
      warnings: [],
    }
  }

  // ★ 并发名额（P2 / M1）：给了才挂 `botOf`；不给 → 调度器回落成 1（老装配语义）。
  if (limit !== null) {
    rt.botOf = () => ({ id: 'b_00000001', maxConcurrentTasks: limit })
  }

  rt.__deliver = async (_rt, request) => {
    delivered.call(_rt, request)
    if (typeof deliverScript === 'function') return deliverScript(request, state)
    return deliverOnce(request)
  }

  return { rt, state, agents, delivered, materialized }
}

/** 派单事务的公开入口（工具层也走它）。 */
const dispatch = (rt, agentId, extra = {}) => __dispatchTo({ rt, teamId: TEAM, agentId, ...extra })

// ===========================================================================
// 1. 派单事务全链路（规格 §7.3）
// ===========================================================================

describe('派单事务全链路：pending → claimed → 物化 → 投递 → in_progress（每一步都读盘）', () => {
  test('落盘顺序、代数、令牌、agent 状态、真 work 的 delivery_key', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: '把 auth 模块拆出来', description: '先读再改' })
      const workId = (await taskOnDisk(root, taskId)).outgoing.workId
      const { rt, delivered, materialized } = makeRt({ root, db })

      const outcome = await dispatch(rt, ALICE)

      assert.equal(outcome.ok, true, `派单应当成功，实际：${JSON.stringify(outcome)}`)
      assert.equal(outcome.reason, DISPATCH_REASON.DELIVERED)
      assert.equal(outcome.taskId, taskId)

      const task = await taskOnDisk(root, taskId)
      assert.equal(task.status, 'in_progress', '投递成立 → 任务进 in_progress（§6.2 的唯一正路）')
      assert.equal(task.attempt, 1, '第一次派单把代数推到 1')
      assert.match(task.attemptId, /^att_[0-9a-f]{8}$/, '令牌形状是 att_<8hex>')
      assert.equal(task.attemptId, outcome.attemptId, '交回的令牌就是落盘的那个')
      assert.equal(task.assignee, ALICE, '无主任务派给谁就记给谁')

      const agent = await agentOnDisk(root, ALICE)
      assert.equal(agent.status, 'working', '派单时先把名册落成 working（§7.3 第 ② 步）')
      assert.equal(agent.spawnError, null, '成功路径不写 spawnError')

      assert.equal(materialized.count, 1, '物化恰好一次')
      assert.equal(delivered.count, 1, '投递恰好一次')

      const work = await db.getWork(workId)
      assert.equal(work.status, 'running', '真 work 被落成 running（投递之后）')
      assert.equal(work.deliveryKey, `${outcome.attemptId}#1`, 'L9：delivery_key 存 outcome.key（<key>#<inboxId>）')
      const rows = db.__inboxRows(workId)
      assert.equal(rows.length, 1, '没有追加新 inbox 行（重发 = 让同一条 pending 行再投一次）')
      assert.notEqual(rows[0].deliveredAt, null, 'inbox 行被记为已投递')
    } finally {
      db.close()
    }
  })

  test('落盘顺序「锁内 claimed → 出锁物化 → 出锁投递」：物化那一刻名册已经是 claimed', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: 'x' })
      let duringMaterialize

      const { rt } = makeRt({
        root,
        db,
        materialize: async (teamId, agentId) => {
          duringMaterialize = (await readTeam(root, teamId)).tasks[taskId]
          return { ok: true, sessionId: SESSION[agentId], reused: true, verified: true, handle: { agent: { id: SESSION[agentId] } }, degraded: [], warnings: [] }
        },
      })

      const outcome = await dispatch(rt, ALICE)
      assert.equal(outcome.ok, true, JSON.stringify(outcome))
      assert.equal(duringMaterialize.status, 'claimed', '★ 物化时任务已经在盘上是 claimed（§7.3：锁内先落 claimed）')
      assert.match(duringMaterialize.attemptId, /^att_[0-9a-f]{8}$/, 'claimed 与令牌是同一次落盘写下去的')
    } finally {
      db.close()
    }
  })

  test('指名给 Alice 的任务先给她；一次只派一单', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const owned = await addTask(root, db, { id: 'k_00000001', subject: 'Alice 的', assignee: ALICE })
      const free = await addTask(root, db, { id: 'k_00000002', subject: '无人认领' })
      const { rt } = makeRt({ root, db })

      const outcome = await dispatch(rt, ALICE)
      assert.equal(outcome.ok, true, JSON.stringify(outcome))
      assert.equal(outcome.taskId, owned, '指名的先给指名人')
      assert.equal((await taskOnDisk(root, owned)).status, 'in_progress')
      assert.equal((await taskOnDisk(root, free)).status, 'pending', '一次只派一单')
    } finally {
      db.close()
    }
  })

  test('依赖未完成的任务不会被选中（前置在盘上是 pending）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      // `__addTask` 拒绝未知依赖，所以先把前置建出来，再把它留在 pending（未完成）。
      // 这两个都**不挂 work**：账本里同一个成员挂两条可派的 work 会撞上 `claimReady`
      // 的规则 4（"目标名下没有另一条 running 的 work"），那是账本的约束，不是这里要测的。
      const prereq = await addTask(root, db, { id: 'k_00000009', subject: '前置', withWork: false })
      // 被挡住的那条指给 **Bob**：`pickTask` 规则 5 说的是"指给我的被挡时不再找无主的"，
      // 所以它必须不是指给 Alice 的，否则 Alice 会拿到 `null`（那是另一条规则，不是这里要测的）。
      const blocked = await addTask(root, db, { id: 'k_00000002', subject: '被挡住', assignee: BOB, dependencies: [prereq] })
      const ready = await addTask(root, db, { id: 'k_00000001', subject: '零依赖' })
      const { rt, delivered } = makeRt({ root, db })

      const outcome = await dispatch(rt, ALICE)
      assert.equal(outcome.ok, true, JSON.stringify(outcome))
      assert.equal(outcome.taskId, ready, '可派的那条（零依赖）先出去')
      assert.equal(delivered.count, 1, '只投一单')
      assert.equal((await taskOnDisk(root, blocked)).status, 'pending', '★ 前置没完成的那条不许动')
    } finally {
      db.close()
    }
  })

  test('没有可派的活 → idle，什么都不落盘', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const { rt, delivered, materialized } = makeRt({ root, db })
      const outcome = await dispatch(rt, ALICE)
      assert.equal(outcome.ok, false)
      assert.equal(outcome.reason, DISPATCH_REASON.IDLE)
      assert.equal(delivered.count + materialized.count, 0, '没有活就不物化、不投递')
      assert.equal((await agentOnDisk(root, ALICE)).status, 'idle', '没有活也不改成员状态')
    } finally {
      db.close()
    }
  })

  test('★ 没有 work 的任务不派：一个字节都不改（否则 L3 会把空任务盖成"已开始"）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: '人建的空任务', withWork: false })
      const { rt, delivered, materialized } = makeRt({ root, db })

      const outcome = await dispatch(rt, ALICE)

      // ⚠️ 2026-12-07 之后 `blockedBy` 是 `no-task` 而不是 `no-work`：
      //    `pickTask` 现在会**跳过**没有 work 的任务（一条死卡不该堵住它后面的活卡，
      //    真机现场：`k_000eccc1` 把 `k_fda069e7` 永远挡在 pending）。
      //    跳到最后没有候选 → 调度器报"没有任务"。
      //
      //    **这条用例真正要守的东西没变**：没有信可投 → 一个字节都不许改。
      assert.equal(outcome.ok, false)
      assert.equal(outcome.reason, DISPATCH_REASON.IDLE)
      assert.equal(delivered.count + materialized.count, 0, '★ 没有信可投就一个都不做')
      const task = await taskOnDisk(root, taskId)
      assert.equal(task.status, 'pending', '★ 任务原样留在 pending')
      assert.equal(task.attempt, 0, '代数不动')
      assert.equal(task.attemptId, null, '不落令牌')
      assert.equal((await agentOnDisk(root, ALICE)).status, 'idle', '成员状态不动')
    } finally {
      db.close()
    }
  })

  test('★★ 死卡（无 work）不再堵住同一个成员的活卡（2026-12-07 真机）', { timeout: TIMEOUT_MS }, async () => {
    // 现场：`k_000eccc1`（修复前建的，没有 outgoing.workId）+ `k_fda069e7`（有 work），
    // 都派给同一个成员。旧行为：每轮挑中 id 更小的死卡 → `no-work` → 整单退出 →
    // 活卡永远排不上，日志里只有同一行 `dispatch.no-work`。
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      // id 小的那条**没有** work —— 它就是会堵路的那张死卡。
      const dead = await addTask(root, db, { id: 'k_00000001', subject: '死卡', withWork: false })
      const live = await addTask(root, db, { id: 'k_00000002', subject: '活卡', withWork: true })
      const { rt, delivered } = makeRt({ root, db })

      const outcome = await dispatch(rt, ALICE)

      assert.equal(outcome.ok, true, `活卡应该被派出去：${JSON.stringify(outcome)}`)
      assert.equal(outcome.taskId, live, '★ 派的是有 work 的那条，不是死卡')
      assert.equal(delivered.count, 1, '真的投出去了')

      // 死卡仍然原样留在 pending（跳过 ≠ 改它）。
      const deadTask = await taskOnDisk(root, dead)
      assert.equal(deadTask.status, 'pending', '★ 死卡一个字节都不改')
      assert.equal(deadTask.attempt, 0)
      // 活卡离开 pending。
      const liveTask = await taskOnDisk(root, live)
      assert.notEqual(liveTask.status, 'pending', '活卡开始跑了')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 2. Review Focus #3：两个 idle 边并发 → 只派一单
// ===========================================================================

describe('Review Focus #3：两个 idle 边并发到达同一个 Agent —— 只派一单', () => {
  test('★ 并发两次 __dispatchTo：deliver 恰好 1 次，只有一个任务离开 pending', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const first = await addTask(root, db, { id: 'k_00000001', subject: '第一单' })
      const second = await addTask(root, db, { id: 'k_00000002', subject: '第二单' })
      const { rt, delivered } = makeRt({ root, db })

      const [left, right] = await Promise.all([dispatch(rt, ALICE), dispatch(rt, ALICE)])

      assert.equal(delivered.count, 1, '★ 假 deliver 的调用次数必须是 1（两次 = 双派）')
      assert.deepEqual([left.ok, right.ok].sort(), [false, true], '一次成功、一次被挡')
      const disk = await onDisk(root)
      assert.equal(disk.tasks[first].status, 'in_progress', '先到的那一单出去')
      assert.equal(disk.tasks[second].status, 'pending', '★ 第二个任务必须留在 pending')
      assert.equal(
        Object.values(disk.tasks).filter((task) => task.status !== 'pending').length,
        1,
        '★ 只有一个任务离开 pending',
      )
    } finally {
      db.close()
    }
  })

  test('第二单被**并发名额**挡住（不是 `pickTask` 又挑了另一条）', { timeout: TIMEOUT_MS }, async () => {
    // ★ P2 / M1 之后闸门换成了"名额"：这个夹具没有 `rt.botOf`，所以名额回落成 1
    //   （老装配与改造前逐字一致）。它测的仍然是"第 2 条派不出去"，但**原因码**从
    //   原来的 `owned-open-task` 变成了 `concurrency-limit` —— 这个区别很重要：
    //   前者意味着"这个人手上有活"，后者意味着"名额用完了，加名额就能跑"。
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      await addTask(root, db, { id: 'k_00000001', subject: '第一单' })
      await addTask(root, db, { id: 'k_00000002', subject: '第二单' })
      const { rt } = makeRt({ root, db })

      assert.equal((await dispatch(rt, ALICE)).ok, true)
      const second = await dispatch(rt, ALICE)

      assert.equal(second.ok, false)
      assert.equal(second.reason, DISPATCH_REASON.BUSY, '有未结束的活 → busy（与 idle 分开：排查方向不同）')
      assert.equal(second.blockedBy, 'concurrency-limit', '★ 挡它的是名额，不是"手上有活"')
      assert.equal(second.active, 1)
      assert.equal(second.limit, 1, '没有 rt.botOf → 名额回落 1')
      const disk = await onDisk(root)
      assert.equal(pickTask(disk, ALICE)?.id, 'k_00000002', '对照：选择器本身还能挑出第二条（它只回答"挑哪条"）')
      assert.equal(openTasksOf(disk, ALICE).length, 1, '闸门回答"他手上有几条"')
    } finally {
      db.close()
    }
  })

  test('★ 两条 status 边经 `kickAgent` 同时到达：真的串行，只派一单', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      await addTask(root, db, { id: 'k_00000001', subject: '第一单' })
      await addTask(root, db, { id: 'k_00000002', subject: '第二单' })
      const { rt, delivered } = makeRt({ root, db })

      const scheduler = createScheduler(rt)
      try {
        scheduler.kickAgent(TEAM, ALICE)
        scheduler.kickAgent(TEAM, ALICE)
        await scheduler.idle()
      } finally {
        scheduler.dispose()
      }

      assert.equal(delivered.count, 1, '★ 两个 idle 边是同一个待办 → 只跑一次事务')
      const disk = await onDisk(root)
      assert.equal(Object.values(disk.tasks).filter((task) => task.status === 'in_progress').length, 1)
    } finally {
      db.close()
    }
  })

  test('★ 两个调度器实例对同一成员并发：仍然只派一单（L2 同一时刻只有一个投递者）', { timeout: TIMEOUT_MS }, async () => {
    // 串行通道是**模块级**的，不是每个 `createScheduler` 一个 —— 这条用例把这个设计选择
    // 钉住。装配层完全可能建两个实例（热重载窗口里旧的还没 dispose、测试里另起一个），
    // 而 L2「同一时刻只有一个投递者」与"谁建了这个对象"无关。
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      await materializedAgents(root)
      const first = await addTask(root, db, { id: 'k_00000001', subject: '第一单' })
      const second = await addTask(root, db, { id: 'k_00000002', subject: '第二单' })
      const { rt: baseA } = makeRt({ root, db })
      const { rt: baseB } = makeRt({ root, db })
      // 两个实例共用**同一个**并发峰值计数器：光看调用次数分不出"串行跑了两次"与
      // "并行跑了一次"，峰值才能。投递体与 `deliverOnce` 同形（真读租约、真写已投递）。
      const counts = { calls: 0 }
      let inFlight = 0
      let peak = 0
      const slowDeliver = async (_rt, request) => {
        counts.calls += 1
        inFlight += 1
        peak = Math.max(peak, inFlight)
        try {
          await new Promise((resolve) => { setImmediate(resolve) })
          return await deliverOnce(request)
        } finally {
          inFlight -= 1
        }
      }
      const rtA = { ...baseA, __deliver: slowDeliver }
      const rtB = { ...baseB, __deliver: slowDeliver }

      const a = createScheduler(rtA)
      const b = createScheduler(rtB)
      try {
        await Promise.all([a.dispatchTo(TEAM, ALICE), b.dispatchTo(TEAM, ALICE)])
      } finally {
        a.dispose()
        b.dispose()
      }

      assert.equal(peak, 1, '★ 两个实例的投递**从不重叠**（并发峰值为 1）')
      assert.equal(counts.calls, 1, '★ 两个实例合起来只投了一次')
      // 哪一条被派出去是竞速决定的（两个实例都可能先抢到通道），但**恰好一条**必须出去。
      const disk = await onDisk(root)
      assert.equal(
        [disk.tasks[first].status, disk.tasks[second].status].filter((status) => status === 'in_progress').length,
        1,
        '★ 恰好一条离开 pending',
      )
      assert.equal(
        [disk.tasks[first].status, disk.tasks[second].status].filter((status) => status === 'pending').length,
        1,
        '★ 另一条原样留着（没有被另一个实例顺手派走）',
      )
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 3. 投递失败 → 按令牌回滚
// ===========================================================================

describe('投递失败 → 按 attempt 令牌回滚（§7.3 第 ⑤ 步）', () => {
  test('★ 任务回 pending、代数回退、令牌清空、spawnError 写入、agent 回 idle；dispatchedBy 不被清', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: 'x', dispatchedBy: CAROL })
      const { rt } = makeRt({
        root,
        db,
        deliver: async () => failedResult(DELIVERY_FAILURE.FOLLOWUP_FAILED, { detail: '会话不可达', inboxIds: [1] }),
      })

      const outcome = await dispatch(rt, ALICE)

      assert.equal(outcome.ok, false)
      assert.equal(outcome.reason, DISPATCH_REASON.DELIVERY_FAILED)
      assert.equal(outcome.deliveryReason, DELIVERY_FAILURE.FOLLOWUP_FAILED)
      assert.equal(outcome.rolledBack, true)

      const task = await taskOnDisk(root, taskId)
      assert.equal(task.status, 'pending', '回滚到 pending，等下一次 status 边')
      assert.equal(task.attempt, 0, '代数回退（这次尝试没有发生）')
      assert.equal(task.attemptId, null, '令牌作废')
      assert.equal(task.dispatchedBy, CAROL, '★ 回滚**不清** dispatchedBy：「谁派的」是历史事实')

      const agent = await agentOnDisk(root, ALICE)
      assert.equal(agent.status, 'idle', '成员回 idle')
      assert.match(agent.spawnError, /会话不可达/, 'spawnError 要说出原因，用户才知道该修什么')
    } finally {
      db.close()
    }
  })

  test('回滚后 work 退回可领：再 kick 一次能真的再派（不是"任务 pending、永远投不出去"）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: 'x' })
      const workId = (await taskOnDisk(root, taskId)).outgoing.workId
      let attempt = 0
      const { rt, delivered } = makeRt({
        root,
        db,
        deliver: async (request) => {
          attempt += 1
          if (attempt === 1) return failedResult(DELIVERY_FAILURE.FOLLOWUP_FAILED, { detail: '第一次失败' })
          return deliverOnce(request)
        },
      })

      const scheduler = createScheduler(rt)
      try {
        scheduler.kickAgent(TEAM, ALICE)
        await scheduler.idle()
        assert.equal(delivered.count, 1, '失败之后不立刻重试')
        assert.equal((await taskOnDisk(root, taskId)).status, 'pending')
        assert.match((await agentOnDisk(root, ALICE)).spawnError, /第一次失败/)
        assert.equal((await db.getWork(workId)).status, 'queued', '★ work 被退回可领（否则这条 work 永远领不到）')

        scheduler.kickAgent(TEAM, ALICE)
        await scheduler.idle()
      } finally {
        scheduler.dispose()
      }

      assert.equal(delivered.count, 2, '下一次 kick（= 下一次 status 边）才再派一次')
      const task = await taskOnDisk(root, taskId)
      assert.equal(task.status, 'in_progress')
      assert.equal(task.attempt, 1, '成功的那次是第 1 代（失败那次已经回退掉了）')
      assert.notEqual(task.attemptId, null)
      assert.equal((await agentOnDisk(root, ALICE)).spawnError, null, '成功之后 spawnError 清掉')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 4. 令牌回滚的保护
// ===========================================================================

describe('令牌回滚的保护：投递期间任务被别处改成新令牌 → 不回滚', () => {
  test('★ 投递中途另一次真实 mutateTeam 改了 attemptId：调度器不许覆盖它', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: 'x' })
      const foreign = 'att_0000beef'
      const { rt } = makeRt({
        root,
        db,
        deliver: async () => {
          // 用**真** mutateTeam 在投递中途改账：模拟重派 / 接管抢先改了令牌。
          await patchTask(root, taskId, { attemptId: foreign, assignee: BOB })
          return failedResult(DELIVERY_FAILURE.FOLLOWUP_FAILED, { detail: '晚到的失败' })
        },
      })

      const outcome = await dispatch(rt, ALICE)
      assert.equal(outcome.ok, false)
      assert.equal(outcome.reason, DISPATCH_REASON.DELIVERY_FAILED)
      assert.equal(outcome.rolledBack, false, '★ 令牌对不上 → 不回滚')

      const task = await taskOnDisk(root, taskId)
      assert.equal(task.attemptId, foreign, '别人改的新令牌还在')
      assert.equal(task.status, 'claimed', '状态保持被改过的样子（没被我们改回 pending）')
      assert.equal(task.assignee, BOB, '接活人也是别人改的那个')
      assert.equal(task.attempt, 1, '代数没被我们减回去')
      assert.equal((await agentOnDisk(root, ALICE)).spawnError, null, '不回滚就不写 spawnError（那不是我们这次派单的失败）')
    } finally {
      db.close()
    }
  })

  test('投递期间任务被删掉：不回滚，也不炸', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: 'x' })
      const { rt } = makeRt({
        root,
        db,
        deliver: async () => {
          await mutateTeam(root, TEAM, (team) => {
            delete team.tasks[taskId]
          })
          return failedResult(DELIVERY_FAILURE.FOLLOWUP_FAILED, { detail: 'x' })
        },
      })
      const outcome = await dispatch(rt, ALICE)
      assert.equal(outcome.ok, false)
      assert.equal(outcome.rolledBack, false)
      assert.equal((await onDisk(root)).tasks[taskId], undefined, '被删掉的任务不会被复活')
    } finally {
      db.close()
    }
  })

  test('★ 闸门交错：投递停在半空中时任务被改派给 Bob —— 先到的失败不许把它拽回来', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    const held = gate()
    try {
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: 'x' })
      const { rt } = makeRt({
        root,
        db,
        deliver: async () => {
          held.signalEntered()
          await held.wait()
          return failedResult(DELIVERY_FAILURE.FOLLOWUP_FAILED, { detail: 'A 的投递晚了' })
        },
      })

      const running = dispatch(rt, ALICE)
      await held.enter()

      // 投递此刻停在中途（任务已 claimed 在 Alice 名下）。模拟"别的模块在投递中途把它
      // 改派给 Bob 并换了新令牌"：用真 mutateTeam 落盘。
      const stolen = 'att_0000000b'
      await patchTask(root, taskId, { assignee: BOB, attemptId: stolen, attempt: 2 })
      held.open()

      const outcome = await running
      assert.equal(outcome.ok, false)
      assert.equal(outcome.rolledBack, false, '★ 令牌已经不是 A 的了 → 不回滚')

      const task = await taskOnDisk(root, taskId)
      assert.equal(task.attemptId, stolen, '认新令牌')
      assert.equal(task.assignee, BOB, '认新接活人')
      assert.equal(task.attempt, 2, '代数认新一代')
      assert.equal(task.status, 'claimed', '状态没被 A 的回滚改成 pending')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 5. 停驻记号（规格 §7.4）
// ===========================================================================

describe('停驻记号：`(agentId, attemptId)` 二元组是 sticky 的（§7.4 的 [G] → [S] 用例）', () => {
  /**
   * 造一条"孤儿"：开放着、带着令牌、但没有本进程的派单记录（冷进程重启后看到的样子）。
   * @returns {Promise<string>} 任务 id
   */
  async function orphan(root, db, { id, agentId = ALICE, attempt = 1, attemptId }) {
    await addTask(root, db, { id, subject: `孤儿 ${id}`, assignee: agentId })
    await patchTask(root, id, { status: 'claimed', attempt, attemptId })
    return id
  }

  test('★ 成员两轮闲置：第二轮出现的**新**孤儿能被恢复（记号按代记，不是按成员记）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      await materializedAgents(root)
      await orphan(root, db, { id: 'k_00000001', attemptId: 'att_000000aa' })
      const firstWorkId = (await taskOnDisk(root, 'k_00000001')).outgoing.workId
      const { rt, delivered } = makeRt({ root, db })
      const scheduler = createScheduler(rt)
      let firstKey
      let secondKey
      try {
        // —— 第一轮 idle：冷进程第一次见到这一代 → 冷恢复一次。
        scheduler.kickAgent(TEAM, ALICE)
        await scheduler.idle()
        assert.equal(delivered.count, 1, '第一次见到这一代 → 冷恢复一次')
        const restored = (await taskOnDisk(root, 'k_00000001')).attemptId
        assert.notEqual(restored, 'att_000000aa', '恢复 = 新的一代')
        firstKey = (await db.getWork(firstWorkId)).deliveryKey

        // —— 宿主结算它（任务完成 + work 落终态），随即出现一条**新的**孤儿
        //    （同一个成员、新的令牌）。这就是真实流程里"成员又闲置了一轮"。
        await patchTask(root, 'k_00000001', { status: 'completed', result: { text: '做完了', completedAt: 1 } })
        await db.settleWork(firstWorkId, { status: 'done', summary: '做完了' })
        await orphan(root, db, { id: 'k_00000002', attemptId: 'att_000000bb' })
        const secondWorkIdResolved = (await taskOnDisk(root, 'k_00000002')).outgoing.workId

        // —— 第二轮 idle（同一个成员第二次闲置）。
        scheduler.kickAgent(TEAM, ALICE)
        await scheduler.idle()
        secondKey = (await db.getWork(secondWorkIdResolved)).deliveryKey
      } finally {
        scheduler.dispose()
      }

      assert.equal(delivered.count, 2, '★ 新孤儿必须被恢复 —— 记号是 (成员, 令牌) 二元组，不是"这个成员停驻了"')
      const [, secondRequest] = delivered.calls[1]
      assert.equal(secondRequest.taskId, 'k_00000002', '恢复的是新孤儿那一条')
      const task = await taskOnDisk(root, 'k_00000002')
      assert.equal(task.status, 'in_progress', '新孤儿投递成立')
      assert.equal(task.attempt, 2, '恢复 = 新的一代（代数 +1）')
      assert.notEqual(task.attemptId, 'att_000000bb', '令牌换新')

      // ★ 真正的理由（L9/L10）：`delivery_key` 的前缀就是 attempt 令牌，重启对账靠这个
      //    前缀把 `session/event` 反查回账。两次恢复若共用前缀，对账会把两次投递认成
      //    同一次 —— 那才是**真的双投**。所以"恢复 = 新的一代"不是偏好，是账键唯一性。
      assert.ok(typeof firstKey === 'string' && firstKey.includes('#'), `第一次的 delivery_key 应当已写盘，实际：${firstKey}`)
      assert.ok(typeof secondKey === 'string' && secondKey.includes('#'), `第二次的 delivery_key 应当已写盘，实际：${secondKey}`)
      assert.notEqual(
        secondKey.split('#')[0],
        firstKey.split('#')[0],
        '★ 两次恢复的 delivery_key 前缀（= 令牌）必须不同，否则对账会把两次投递认成同一次',
      )
    } finally {
      db.close()
    }
  })

  test('★ 同一代被闲置边否证之后不会再被恢复（记号 sticky）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      await materializedAgents(root)
      await orphan(root, db, { id: 'k_00000001', attemptId: 'att_000000aa' })
      const { rt, delivered } = makeRt({ root, db })
      const scheduler = createScheduler(rt)
      let restored
      try {
        scheduler.kickAgent(TEAM, ALICE)
        await scheduler.idle()
        assert.equal(delivered.count, 1, '第一次：冷恢复')
        restored = (await taskOnDisk(root, 'k_00000001')).attemptId

        // 同一个成员再来一次闲置，而它手上这一代**没有变化**（没结算、没换令牌）。
        scheduler.kickAgent(TEAM, ALICE)
        await scheduler.idle()
      } finally {
        scheduler.dispose()
      }

      assert.equal(delivered.count, 1, '★ 同一代再闲置：不再恢复（记号是 sticky 的）')
      assert.equal((await taskOnDisk(root, 'k_00000001')).attemptId, restored, '代数没被再换一次')
      assert.ok(
        // ★ M3：key 是四元组 `(团队, Bot, 任务, 令牌)`
        scheduler.__stats().parked.includes(parkedKey(TEAM, ALICE, 'k_00000001', restored)),
        '记号表里记着这一代（`(团队, Bot, 任务, 令牌)` 四元组里的令牌就是它）',
      )
    } finally {
      db.close()
    }
  })

  test('开放但**没有令牌**的任务不算孤儿：没有可作废的代数，也就没有可恢复的代数', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      await materializedAgents(root)
      await addTask(root, db, { id: 'k_00000001', subject: 'A', assignee: ALICE })
      await patchTask(root, 'k_00000001', { status: 'claimed', attempt: 1, attemptId: null })
      const { rt, delivered } = makeRt({ root, db })
      const scheduler = createScheduler(rt)
      try {
        scheduler.kickAgent(TEAM, ALICE)
        await scheduler.idle()
      } finally {
        scheduler.dispose()
      }
      assert.equal(delivered.count, 0, '没有令牌就没有可恢复的代数（不派）')
      assert.deepEqual(scheduler.__stats().parked, [], '也没有记号可记：没有令牌就没有 (成员, 令牌) 二元组')
      assert.equal((await taskOnDisk(root, 'k_00000001')).status, 'claimed', '任务原样不动')
    } finally {
      db.close()
    }
  })

  test('恢复的投递失败：回到原来那一代与状态（不是 pending），并从此停驻', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      await materializedAgents(root)
      await addTask(root, db, { id: 'k_00000001', subject: 'A', assignee: ALICE })
      await patchTask(root, 'k_00000001', {
        status: 'claimed', attempt: 3, attemptId: 'att_000000aa', result: { text: '上一次的产出', completedAt: 1 },
      })
      const { rt, delivered } = makeRt({
        root,
        db,
        deliver: async () => failedResult(DELIVERY_FAILURE.FOLLOWUP_FAILED, { detail: '恢复时宿主拒绝' }),
      })
      const scheduler = createScheduler(rt)
      try {
        scheduler.kickAgent(TEAM, ALICE)
        await scheduler.idle()
        assert.equal(delivered.count, 1, '冷恢复尝试一次')

        const task = await taskOnDisk(root, 'k_00000001')
        assert.equal(task.status, 'claimed', '★ 恢复失败 → 回到原来的状态，不回 pending（否则每一轮闲置都白耗一代）')
        assert.equal(task.attempt, 3, '代数回到被恢复之前的那一代')
        assert.equal(task.attemptId, 'att_000000aa', '令牌回到原来那个（它仍然是那个孤儿）')
        assert.deepEqual(task.result, { text: '上一次的产出', completedAt: 1 }, '上一代的产出不许丢')
        assert.equal((await agentOnDisk(root, ALICE)).status, 'idle')
        assert.match((await agentOnDisk(root, ALICE)).spawnError, /恢复时宿主拒绝/)

        // 而且这一代现在**停驻**了：再闲置不会无限重试、不会一直吃新代数。
        scheduler.kickAgent(TEAM, ALICE)
        await scheduler.idle()
        assert.equal(delivered.count, 1, '恢复失败之后继续停驻')
        assert.equal((await taskOnDisk(root, 'k_00000001')).attempt, 3, '代数不再被消耗')
      } finally {
        scheduler.dispose()
      }
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 6. 物化失败
// ===========================================================================

describe('物化失败 → spawnError 被写、任务回 pending（§7.3 的缺口 1）', () => {
  test('materialize 返回 ok:false → 不投递、任务回 pending、agent 回 idle、spawnError 带原因码与细节', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: 'x' })
      const { rt, delivered } = makeRt({
        root,
        db,
        materialize: async () => ({
          ok: false,
          reason: 'empty-persona',
          detail: 'persona 里没有任何字母/数字/emoji：没有身份的 Agent 不许存在',
          sessionId: null,
          reused: false,
          handle: null,
          degraded: [],
          warnings: [],
        }),
      })

      const outcome = await dispatch(rt, ALICE)

      assert.equal(outcome.ok, false)
      assert.equal(outcome.reason, DISPATCH_REASON.MATERIALIZE_FAILED)
      assert.equal(outcome.materializeReason, 'empty-persona')
      assert.equal(outcome.rolledBack, true)
      assert.equal(delivered.count, 0, '没建出会话就不投递')

      const task = await taskOnDisk(root, taskId)
      assert.equal(task.status, 'pending', '任务回 pending')
      assert.equal(task.attempt, 0, '代数回退')
      assert.equal(task.attemptId, null, '令牌作废')

      const agent = await agentOnDisk(root, ALICE)
      assert.equal(agent.status, 'idle', '成员回 idle')
      assert.match(agent.spawnError, /empty-persona/, 'spawnError 里要有稳定的原因码')
      assert.match(agent.spawnError, /没有身份/, '也要有给人看的那句话')
    } finally {
      db.close()
    }
  })

  test('materialize 抛异常 → 同样回滚，但不把异常漏给调用方（泵不能崩）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: 'x' })
      const { rt } = makeRt({
        root,
        db,
        materialize: async () => {
          throw new Error('宿主在 setup 里炸了')
        },
      })

      const outcome = await dispatch(rt, ALICE)
      assert.equal(outcome.ok, false)
      assert.equal(outcome.reason, DISPATCH_REASON.MATERIALIZE_FAILED)
      assert.equal((await taskOnDisk(root, taskId)).status, 'pending')
      assert.match((await agentOnDisk(root, ALICE)).spawnError, /宿主在 setup 里炸了/)
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 7. mayWake 是唯一闸门：六个 reason 各测一遍
// ===========================================================================

describe('`mayWake` 是唯一的叫醒闸门：六个"不能叫醒"的 reason 各自都不派单', () => {
  const CASES = [
    {
      reason: 'working',
      agents: () => {
        const agents = fakeAgents()
        agents.setStatus(SESSION[ALICE], 'running')
        return agents
      },
    },
    {
      reason: 'query-failed',
      agents: () => ({
        get() {
          throw new Error('注册表不可用')
        },
      }),
    },
    {
      reason: 'unknown-status',
      agents: () => {
        const agents = fakeAgents()
        agents.setStatus(SESSION[ALICE], 'booting')
        return agents
      },
    },
    { reason: 'no-registry', agents: () => ({ list: () => [] }) },
    { reason: 'no-service', agents: () => null },
    {
      reason: 'bad-session-id',
      agents: () => fakeAgents(),
      prepare: (root) => patchAgent(root, ALICE, { sessionId: '' }),
    },
  ]

  for (const item of CASES) {
    test(`reason=${item.reason}：一次都不派单（不物化、不投递）`, { timeout: TIMEOUT_MS }, async () => {
      const { root } = await makeTeam()
      const db = await openLedger(root)
      try {
        await materializedAgents(root)
        if (typeof item.prepare === 'function') await item.prepare(root)
        const taskId = await addTask(root, db, { id: 'k_00000001', subject: 'x' })
        const { rt, delivered, materialized } = makeRt({ root, db, agents: item.agents() })

        const outcome = await dispatch(rt, ALICE)

        assert.equal(outcome.ok, false, `${item.reason} 不许派单`)
        assert.equal(outcome.reason, DISPATCH_REASON.BLOCKED)
        assert.equal(outcome.wakeReason, item.reason, '结果要说出挡住它的是哪一档')
        assert.equal(delivered.count, 0, '不许投递')
        assert.equal(materialized.count, 0, '不许物化（为一个叫不醒的成员建会话是浪费）')
        assert.equal((await taskOnDisk(root, taskId)).status, 'pending', '任务保持 pending')
        assert.equal((await agentOnDisk(root, ALICE)).status, 'idle', '成员状态不动')
      } finally {
        db.close()
      }
    })
  }

  test('六档的集合与 `mayWake` 的拦截表一致（表变了这里先红）', { timeout: TIMEOUT_MS }, () => {
    for (const item of CASES) {
      assert.equal(mayWake({ stopping: false }, { reason: item.reason }), false, `${item.reason} 必须答 false`)
    }
    assert.equal(mayWake({ stopping: false }, { reason: 'idle' }), true)
    assert.equal(mayWake({ stopping: false }, { reason: 'absent' }), true)
    assert.equal(mayWake({ stopping: true }, { reason: 'idle' }), false, 'stopping 是独立的一票')
  })

  test('`absent`（会话不在）**可以**派：冷恢复通道是开的', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: 'x' })
      await materializedAgents(root)
      const agents = fakeAgents()
      agents.drop(SESSION[ALICE])
      const { rt, delivered } = makeRt({ root, db, agents })

      const outcome = await dispatch(rt, ALICE)
      assert.equal(outcome.ok, true, JSON.stringify(outcome))
      assert.equal(delivered.count, 1)
      assert.equal((await taskOnDisk(root, taskId)).status, 'in_progress')
    } finally {
      db.close()
    }
  })

  test('`stopping === true` 的成员不派活（§6.1 的旁路布尔，本模块只读）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      await materializedAgents(root)
      await patchAgent(root, ALICE, { stopping: true })
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: 'x' })
      const { rt, delivered } = makeRt({ root, db })

      const outcome = await dispatch(rt, ALICE)
      assert.equal(outcome.ok, false)
      assert.equal(delivered.count, 0, 'stopping 的成员一条都不投')
      assert.equal((await taskOnDisk(root, taskId)).status, 'pending')
    } finally {
      db.close()
    }
  })

  test('名册里已经没有这个成员 / 已 removed → agent-unknown，不抛', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: 'x' })
      const { rt, delivered } = makeRt({ root, db })

      const ghost = await dispatch(rt, 'a_0000dead')
      assert.equal(ghost.reason, DISPATCH_REASON.AGENT_UNKNOWN)

      await patchAgent(root, ALICE, { status: 'removed' })
      const removed = await dispatch(rt, ALICE)
      assert.equal(removed.reason, DISPATCH_REASON.AGENT_UNKNOWN)

      assert.equal(delivered.count, 0)
      assert.equal((await taskOnDisk(root, taskId)).status, 'pending')
    } finally {
      db.close()
    }
  })

  test('halted / staged 的团队一律不派（Review Focus #5 的调度侧）', { timeout: TIMEOUT_MS }, async () => {
    for (const phase of ['halted', 'staged']) {
      const { root } = await makeTeam()
      const db = await openLedger(root)
      try {
        const taskId = await addTask(root, db, { id: 'k_00000001', subject: 'x' })
        await mutateTeam(root, TEAM, (team) => {
          team.phase = phase
          if (phase === 'halted') {
            team.halted = true
            team.haltReason = '用户叫停'
          }
        })
        const { rt, delivered } = makeRt({ root, db })
        const outcome = await dispatch(rt, ALICE)
        assert.equal(outcome.reason, DISPATCH_REASON.HALTED, `${phase} 的团队不许派单`)
        assert.equal(delivered.count, 0)
        assert.equal((await taskOnDisk(root, taskId)).status, 'pending')
      } finally {
        db.close()
      }
    }
  })
})

// ===========================================================================
// 8. L8：record-failed → needs_verification + return
// ===========================================================================

describe('L8（硬要求）：`record-failed` 不得回滚到 pending，必须进 needs_verification 并 return', () => {
  test('★ 任务不回 pending、不重投；work 记 needs-verification 说明行，任务标 failed', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: 'x' })
      const workId = (await taskOnDisk(root, taskId)).outgoing.workId
      const { rt, delivered } = makeRt({
        root,
        db,
        deliver: async () => failedResult(DELIVERY_FAILURE.RECORD_FAILED, {
          detail: '宿主已接受这次投递，但 delivered_at 写不进去：database is locked',
          inboxIds: [1],
        }),
      })

      const outcome = await dispatch(rt, ALICE)

      assert.equal(outcome.ok, false)
      assert.equal(outcome.reason, DISPATCH_REASON.NEEDS_VERIFICATION, '★ L8：进 needs_verification，不是 delivery-failed')
      assert.equal(outcome.deliveryReason, DELIVERY_FAILURE.RECORD_FAILED)

      const task = await taskOnDisk(root, taskId)
      assert.notEqual(task.status, 'pending', '★ 不许回滚到 pending —— 账上那一行和真正的 no-claim 长得一模一样')
      assert.equal(task.status, 'failed', '任务标失败，等人看')
      assert.equal(task.attemptId, null, '令牌作废（这一代不再属于任何人）')
      assert.equal(task.failure?.code, 'needs-verification', 'failure 里要留下可查的原因码')
      assert.match(String(task.failure?.message), /delivered_at 写不进去/, '原始 detail 要留在名册里，否则没有任何线索')

      const work = await db.getWork(workId)
      assert.equal(work.status, 'failed', 'work 离开可派池：既不会被重派，也不算做成')
      const rows = db.__inboxRows(workId)
      assert.equal(rows.at(-1).kind, 'note', '写了一条说明行给对账看')
      assert.equal(rows.at(-1).payload.needsVerification, true)

      const again = await dispatch(rt, ALICE)
      assert.equal(again.ok, false)
      assert.equal(delivered.count, 1, '★ 绝不重投')
    } finally {
      db.close()
    }
  })

  test('令牌对不上（任务被别处改了）→ 仍然 return，但不动别人的记录', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: 'x' })
      const { rt } = makeRt({
        root,
        db,
        deliver: async () => {
          await patchTask(root, taskId, { attemptId: 'att_0000ffee' })
          return failedResult(DELIVERY_FAILURE.RECORD_FAILED, { detail: 'x' })
        },
      })
      const outcome = await dispatch(rt, ALICE)
      assert.equal(outcome.reason, DISPATCH_REASON.NEEDS_VERIFICATION)
      const task = await taskOnDisk(root, taskId)
      assert.equal(task.attemptId, 'att_0000ffee', '别人的令牌不被改写')
      assert.equal(task.status, 'claimed', '别人的状态不被改写')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 9. no-claim 不是失败
// ===========================================================================

describe('`no-claim` 不是失败：不回滚、不写 spawnError、不动任务（L3）', () => {
  test('★ no-claim → 视为已投递：任务留在 in_progress，不重投', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: 'x' })
      const { rt } = makeRt({ root, db, deliver: async () => failedResult(DELIVERY_FAILURE.NO_CLAIM) })

      const outcome = await dispatch(rt, ALICE)

      assert.equal(outcome.ok, true, '任务确实派出去过，只是信早已投递（L3）')
      assert.equal(outcome.deliveryReason, DELIVERY_FAILURE.NO_CLAIM)
      const task = await taskOnDisk(root, taskId)
      assert.equal(task.status, 'in_progress', '★ 不回滚任务状态')
      assert.equal(task.attemptId, outcome.attemptId, '令牌还在（这一代仍然是有效的）')
      const agent = await agentOnDisk(root, ALICE)
      assert.equal(agent.spawnError, null, '★ 不写 spawnError')
      assert.equal(agent.status, 'working')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 10. wouldCycle 接入：§G4 的四条硬性验收
// ===========================================================================

describe('§G4 验收 1（真实环检测）：Lead→Alice→Lead 被拦住，且不落 claimed、不投递', () => {
  test('★ 一条"Alice 派的、给 Lead 的"活在派给 Alice 时成环', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      await materializedAgents(root)
      const { rt, delivered } = makeRt({ root, db })

      // ★ 环是真的：**Alice 派给 Lead 的**一条活（`dispatchedBy: ALICE`）。现在 Lead 要把
      // 一条无主的活派给 Alice —— 那是 Lead→Alice，而 Alice→Lead 已经存在。
      const toLead = await addTask(root, db, { id: 'k_00000003', subject: 'Alice 派给 Lead 的活', assignee: LEAD, dispatchedBy: ALICE })
      const unowned = await addTask(root, db, { id: 'k_00000001', subject: '无主的活' })
      assert.equal(wouldCycle(await onDisk(root), LEAD, ALICE), true, '前置：这份数据里 Lead→Alice 成环')

      const outcome = await dispatch(rt, ALICE, { byAgentId: LEAD })

      assert.equal(outcome.ok, false)
      assert.equal(outcome.reason, DISPATCH_REASON.CYCLE, '★ 派单事务真的拒绝派出去')
      assert.equal(outcome.fromAgentId, LEAD, '结果里说得出"谁派的"')
      assert.equal(outcome.taskId, unowned, '被拒绝的正是那条无主的活')
      assert.equal(delivered.count, 0, '★ 一条都不投')

      const task = await taskOnDisk(root, unowned)
      assert.equal(task.status, 'pending', '★ 不落 claimed')
      assert.equal(task.attemptId, null, '不落令牌')
      assert.equal(task.attempt, 0, '代数不动')
      assert.equal(task.dispatchedBy, null, '被拒绝的派单不写边')
      assert.equal((await taskOnDisk(root, toLead)).status, 'pending', '台上另一条（给 Lead 的）也没被动')
      assert.equal((await agentOnDisk(root, ALICE)).status, 'idle', 'Alice 不该被落成 working')
      assert.equal((await agentOnDisk(root, ALICE)).spawnError, null, '成环不是故障，不写 spawnError')
    } finally {
      db.close()
    }
  })

  test('不成环的那一侧照常派（防止"无脑拒绝"的实现蒙混过关）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: 'x' })
      const { rt, delivered } = makeRt({ root, db })
      const outcome = await dispatch(rt, ALICE, { byAgentId: LEAD })
      assert.equal(outcome.ok, true, JSON.stringify(outcome))
      assert.equal(delivered.count, 1)
      assert.equal((await taskOnDisk(root, taskId)).status, 'in_progress')
    } finally {
      db.close()
    }
  })
})

describe('§G4 验收 2（非 Lead 派活）：判环读的是**真实的派活人**，不是恒读 Lead', () => {
  test('★ Alice 派给 Bob 之后：Bob 派回 Alice 是环，Bob 派给 Lead 不是', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      await materializedAgents(root)
      const { rt } = makeRt({ root, db })

      // Alice（不是 Lead）把 k2 派给 Bob —— 这条边由一次**真实**派单落下。
      const k2 = await addTask(root, db, { id: 'k_00000002', subject: 'Bob 的活', assignee: BOB })
      const aliceOutcome = await dispatch(rt, BOB, { byAgentId: ALICE })
      assert.equal(aliceOutcome.ok, true, JSON.stringify(aliceOutcome))

      const fresh = await onDisk(root)
      assert.equal(fresh.tasks[k2].dispatchedBy, ALICE, '★ 派活人是 Alice，不是 Lead')
      assert.equal(
        Object.values(fresh.tasks).some((task) => task.dispatchedBy === LEAD),
        false,
        '前提：这份数据里没有任何一条边指向 Lead —— "恒读 Lead" 的实现不可能答对所有分支',
      )
      assert.equal(wouldCycle(fresh, BOB, ALICE), true, '★ Bob 派回 Alice 是环')
      assert.equal(wouldCycle(fresh, BOB, LEAD), false, '★ 而 Bob 派给 Lead 不在这条链上（"无脑 true" 也过不去）')

      // —— 真实的派单事务：Bob 派回 Alice → 被拦住，且不落 claimed。
      const k3 = await addTask(root, db, { id: 'k_00000003', subject: 'Alice 的活', assignee: ALICE, dispatchedBy: BOB })
      const denied = await dispatch(rt, ALICE, { byAgentId: BOB })
      assert.equal(denied.ok, false)
      assert.equal(denied.reason, DISPATCH_REASON.CYCLE, `Bob→Alice 必须被拦住：${JSON.stringify(denied)}`)
      assert.equal(denied.fromAgentId, BOB, '结果里说得出派活人')
      assert.equal((await taskOnDisk(root, k3)).status, 'pending', '不落 claimed')
    } finally {
      db.close()
    }
  })
})

describe('§G4 验收 3（落盘后 dispatchedBy 正确）：证明它真的进 JSON', () => {
  test('★ 派单之后 readTeam 读回来的 dispatchedBy 就是派活人；迁移与形状校验都不抹掉它', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: 'x' })
      const { rt } = makeRt({ root, db })
      await dispatch(rt, ALICE, { byAgentId: LEAD })

      const fresh = await onDisk(root)
      assert.equal(fresh.tasks[taskId].dispatchedBy, LEAD, '★ 落盘后的真相里就是派活人')
      assert.equal(migrateTeam(fresh).tasks[taskId].dispatchedBy, LEAD, '迁移不抹掉它')
      assert.doesNotThrow(() => assertTeamShape(fresh))
      assert.doesNotThrow(() => assertTeamShape(migrateTeam(fresh)))
    } finally {
      db.close()
    }
  })

  test('★ 真实 newTask 造的任务：派单之后 wouldCycle 才答得出环（漏写那一行就会静默放行）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      // 真实 `__addTask` → `newTask`：不给任何字段手工赋值。
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: 'Lead 派给 Alice', assignee: ALICE })
      assert.equal((await taskOnDisk(root, taskId)).dispatchedBy, null, '前置：newTask 的默认派出人是 null')
      assert.equal(wouldCycle(await onDisk(root), ALICE, LEAD), false, '前置：没有派活史 → 漏检（这不是安全的 false）')

      const { rt } = makeRt({ root, db })
      await dispatch(rt, ALICE, { byAgentId: LEAD })

      const fresh = await onDisk(root)
      assert.equal(fresh.tasks[taskId].dispatchedBy, LEAD, '派单事务把派出人写进了名册（读回来还在）')
      assert.equal(wouldCycle(fresh, ALICE, LEAD), true, '★ 写了 dispatchedBy → 判得出环')
    } finally {
      db.close()
    }
  })

  test('byAgentId 缺失：不写 dispatchedBy（宁可少一条边，也不写错一个人）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: 'x' })
      const { rt } = makeRt({ root, db })

      const outcome = await dispatch(rt, ALICE)
      assert.equal(outcome.ok, true, JSON.stringify(outcome))
      assert.equal((await taskOnDisk(root, taskId)).dispatchedBy, null, '没有上游 → 不写边，绝不用团队长顶替')
      assert.equal(
        Object.values((await onDisk(root)).tasks).some((task) => task.dispatchedBy !== null),
        false,
        '团队里一条伪造的边都没有',
      )
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 11. 生命周期
// ===========================================================================

describe('生命周期：dispose 之后不再派单，且不 dispose 任何会话（§4.5）', () => {
  test('★ dispose() 之后 kickAgent / kick 不再物化、不再投递，且**留痕**（I-2）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    const warnings = []
    try {
      await materializedAgents(root)
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: 'x' })
      const { rt: base, delivered, materialized } = makeRt({ root, db })
      // `warn` 接上：卸载窗口里"还有人在往里踢"必须能从日志里看见。
      const rt = { ...base, warn: (message) => warnings.push(message) }

      const scheduler = createScheduler(rt)
      scheduler.dispose()
      scheduler.kickAgent(TEAM, ALICE)
      scheduler.kick({ teamId: TEAM })
      await scheduler.idle()

      assert.equal(delivered.count, 0, 'dispose 之后一条都不投')
      assert.equal(materialized.count, 0, 'dispose 之后也不再物化')
      assert.equal((await taskOnDisk(root, taskId)).status, 'pending')

      const stats = scheduler.__stats()
      assert.equal(stats.disposed, true)
      assert.equal(stats.suppressed, 2, '★ 两条被吞掉的边都要计数（这是"关掉之后还有人往里踢"的唯一线索）')
      assert.equal(stats.suppressedLast, `kick:${TEAM}`, '最后一次是谁也要留下')
      assert.equal(warnings.length, 1, '首次被吞要 warn（之后只计数，避免卸载窗口里成片刷屏）')
      assert.match(warnings[0], /dispose/)

      // 与"跑完了"区分开：`dispatchTo` 会**把原因码交回来**，不是被吞（M-3）。
      const after = await scheduler.dispatchTo(TEAM, ALICE)
      assert.equal(after.ok, false)
      assert.equal(after.reason, DISPATCH_REASON.DISPOSED, '★ "被吞"与"跑完了"必须可区分：dispatchTo 要回 disposed')
      assert.equal(scheduler.__stats().suppressed, 3, 'dispatchTo 也留痕（它是同一个装配问题的另一个入口）')
      assert.equal(delivered.count, 0)
    } finally {
      db.close()
    }
  })

  test('dispose() 不碰宿主的 agents 服务（不 dispose、不 create）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const agents = fakeAgents()
      const disposed = []
      const created = []
      agents.create = async (options) => {
        created.push(options)
      }
      agents.dispose = async (id) => {
        disposed.push(id)
      }
      const { rt } = makeRt({ root, db, agents })
      const scheduler = createScheduler(rt)
      scheduler.dispose()
      assert.deepEqual(disposed, [], '不 dispose 任何会话（会话的生命周期归宿主）')
      assert.deepEqual(created, [], 'dispose 也不建会话')
    } finally {
      db.close()
    }
  })

  test('dispose 时还有事务在路上：它照常结算（不半途而废留下 claimed）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    const held = gate()
    try {
      await materializedAgents(root)
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: 'x' })
      const { rt } = makeRt({
        root,
        db,
        deliver: async (request) => {
          held.signalEntered()
          await held.wait()
          return deliverOnce(request)
        },
      })
      const scheduler = createScheduler(rt)
      try {
        scheduler.kickAgent(TEAM, ALICE)
        await held.enter()
        scheduler.dispose()
        held.open()
        await scheduler.idle()
      } finally {
        scheduler.dispose()
      }
      assert.equal((await taskOnDisk(root, taskId)).status, 'in_progress', '已开始的事务要跑到头')
    } finally {
      db.close()
    }
  })
})

describe('`kick` 的待办去重：同一 (teamId, agentId) 重复 kick 不产生重复事务', () => {
  test('★ kick 三次 + kickAgent 一次 → 只物化一次、只投递一次', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      await materializedAgents(root)
      await addTask(root, db, { id: 'k_00000001', subject: 'x' })
      const { rt, delivered, materialized } = makeRt({ root, db })

      const scheduler = createScheduler(rt)
      try {
        for (let index = 0; index < 3; index += 1) scheduler.kick({ teamId: TEAM })
        scheduler.kickAgent(TEAM, ALICE)
        await scheduler.idle()
      } finally {
        scheduler.dispose()
      }

      assert.equal(materialized.count, 1, '★ 去重之后 Alice 只跑一次事务')
      assert.equal(delivered.count, 1)
    } finally {
      db.close()
    }
  })

  test('kick 覆盖整队：有活的都派了，没有活的不被物化', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      await materializedAgents(root)
      const aliceTask = await addTask(root, db, { id: 'k_00000001', subject: 'Alice 的', assignee: ALICE })
      const bobTask = await addTask(root, db, { id: 'k_00000002', subject: 'Bob 的', assignee: BOB })
      const { rt, delivered, materialized } = makeRt({ root, db })

      const scheduler = createScheduler(rt)
      try {
        scheduler.kick({ teamId: TEAM })
        await scheduler.idle()
      } finally {
        scheduler.dispose()
      }

      assert.deepEqual(
        materialized.calls.map(([, agentId]) => agentId).sort(),
        [ALICE, BOB].sort(),
        '★ 只有真的有活的成员被物化（没有活的问完就闲着）',
      )
      assert.equal(delivered.count, 2, '两个有活的成员各投递一次')
      const disk = await onDisk(root)
      assert.equal(disk.tasks[aliceTask].status, 'in_progress')
      assert.equal(disk.tasks[bobTask].status, 'in_progress')
      for (const idleAgent of [LEAD, CAROL]) {
        assert.equal(disk.agents[idleAgent].status, 'idle', `${idleAgent} 没有活 → 状态不动`)
      }
    } finally {
      db.close()
    }
  })

  test('kick 不带 teamId：按 rt 的数据根目录枚举团队', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      await materializedAgents(root)
      await addTask(root, db, { id: 'k_00000001', subject: 'x' })
      const { rt, delivered } = makeRt({ root, db })
      const scheduler = createScheduler(rt)
      try {
        scheduler.kick()
        await scheduler.idle()
      } finally {
        scheduler.dispose()
      }
      assert.equal(delivered.count, 1, 'rt 给了数据根目录就能枚举团队')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 12. 坏的输入 / 坏的账本都不许让泵崩
// ===========================================================================

describe('坏的输入 / 坏的账本都不许让泵崩', () => {
  test('团队不存在 → team-unknown，不抛', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const { rt, delivered } = makeRt({ root, db })
      const outcome = await __dispatchTo({ rt, teamId: 't_0000dead', agentId: ALICE })
      assert.equal(outcome.ok, false)
      assert.equal(outcome.reason, DISPATCH_REASON.TEAM_UNKNOWN)
      assert.equal(delivered.count, 0)
    } finally {
      db.close()
    }
  })

  test('账本读不出来 → ledger-unavailable、不回滚、不抛（任务停在 claimed 等人看）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const real = await openLedger(root)
    try {
      await materializedAgents(root)
      const taskId = await addTask(root, real, { id: 'k_00000001', subject: 'x' })
      const locked = () => {
        throw new Error('database is locked')
      }
      const broken = {
        getWork: async () => locked(),
        pendingInbox: async () => locked(),
        claimReady: async () => locked(),
        yieldWork: async () => locked(),
      }
      const { rt, delivered } = makeRt({ root, db: broken })
      const outcome = await dispatch(rt, ALICE)
      assert.equal(outcome.ok, false)
      assert.equal(outcome.reason, DISPATCH_REASON.LEDGER_UNAVAILABLE)
      assert.equal(delivered.count, 0)
      // 不回滚：账本读不出来时回滚就是"猜"，而这一单可能已经派出去了。
      const task = await taskOnDisk(root, taskId)
      assert.equal(task.status, 'claimed', '任务停在 claimed 的那一代')
      assert.notEqual(task.attemptId, null, '令牌留着（它可能正是那一代的账键）')
    } finally {
      real.close()
    }
  })

  test('坏参数：rt 缺失 / 空 id → 返回结果对象而不是抛', { timeout: TIMEOUT_MS }, async () => {
    for (const [rt, teamId, agentId] of [[null, TEAM, ALICE], [{}, TEAM, ''], [{}, '', ALICE], [{}, null, null]]) {
      const outcome = await __dispatchTo({ rt, teamId, agentId })
      assert.equal(outcome.ok, false)
      assert.equal(typeof outcome.reason, 'string', `rt=${JSON.stringify(rt)} teamId=${JSON.stringify(teamId)} 应当得到一个原因码`)
    }
  })

  test('事务里的落盘失败不把异常漏给 kickAgent 的调用方（泵不能崩）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      await addTask(root, db, { id: 'k_00000001', subject: 'x' })
      const { rt: base } = makeRt({ root, db })
      const rt = {
        ...base,
        mutateTeam: async () => {
          throw new Error('落盘炸了')
        },
      }
      const scheduler = createScheduler(rt)
      try {
        scheduler.kickAgent(TEAM, ALICE)
        await scheduler.idle()
      } finally {
        scheduler.dispose()
      }
      assert.equal(scheduler.__stats().lastFailure, null, '落盘失败是**事务结果**，不是泵崩了：泵不记失败')
      const probe = await dispatch(rt, ALICE)
      assert.equal(probe.ok, false, '落盘失败如实返回失败，而不是吞掉')
      assert.equal(probe.reason, DISPATCH_REASON.INTERNAL, '原因码要能区分"落盘炸了"与"没有活"')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 13. 持久状态的两处裁定
// ===========================================================================

describe('`stopping` 的裁定（P0：本模块只读不写）+ 停驻记号可观测', () => {
  test('串行通道的 key 不会撞上团队锁的 key（否则 `mutateTeam` 会被判成重入）', { timeout: TIMEOUT_MS }, async () => {
    // `withTeamLock` 与成员串行通道用同一个 `keyed-queue` 实现：两者 key 撞名时，
    // 事务里那次 `mutateTeam` 会被判成"在当前异步链上重入"而抛 `lock-reentered`。
    // 这条断言把"两边 key 由不同前缀拼出来"钉成**可执行的事实**，而不是一句注释。
    assert.equal(keysDoNotCollide('/tmp/root-a', TEAM, ALICE), true)
    assert.notEqual(memberQueueKey('/tmp/root-a', TEAM, ALICE), memberQueueKey('/tmp/root-b', TEAM, ALICE), '不同数据根目录不共用通道')
    assert.notEqual(memberQueueKey('/tmp/root-a', TEAM, ALICE), memberQueueKey('/tmp/root-a', TEAM, BOB), '不同成员不共用通道')
  })

  test('派单 / 回滚都不写 `stopping`（它不是本模块的写者）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      await materializedAgents(root)
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: 'x' })
      const { rt } = makeRt({ root, db })
      await dispatch(rt, ALICE)
      assert.equal((await agentOnDisk(root, ALICE)).stopping, false, '派单不写 stopping')
      assert.equal((await taskOnDisk(root, taskId)).status, 'in_progress')
    } finally {
      db.close()
    }
  })

  test('`__stats()`：把停驻记号表与排队深度交出来（排查"再也不动了"）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      await materializedAgents(root)
      await addTask(root, db, { id: 'k_00000001', subject: 'A', assignee: ALICE })
      await patchTask(root, 'k_00000001', { status: 'claimed', attempt: 1, attemptId: 'att_000000aa' })
      const { rt } = makeRt({ root, db })
      const scheduler = createScheduler(rt)
      try {
        scheduler.kickAgent(TEAM, ALICE)
        await scheduler.idle()
        scheduler.kickAgent(TEAM, ALICE)
        await scheduler.idle()

        const stats = scheduler.__stats()
        const [key] = stats.parked
        // ★ M3：停驻记号是四元组 `(团队, Bot, 任务, 令牌)` —— 并发下必须按任务分离
        assert.match(key, new RegExp(`^${TEAM}\u0000${ALICE}\u0000k_00000001\u0000att_[0-9a-f]{8}$`), '停驻记号以 (团队, Bot, 任务, 令牌) 交出')
        assert.equal(stats.disposed, false)
        assert.equal(stats.failures, 0, '这条路径上没有泵级失败')
        assert.equal(typeof stats.pending, 'number')
        assert.equal(typeof stats.inFlight, 'number')
      } finally {
        scheduler.dispose()
      }
      assert.equal(scheduler.__stats().disposed, true)
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 派活正文里必须自带"这一代"的令牌与任务号（Task 25 的真机发现）
// ===========================================================================

/**
 * 从一封派活正文里抠出「任务：」与「令牌：」两行的值。
 * @param {string} text
 * @returns {{ taskId: string | null, attemptId: string | null }}
 */
function parseTicketLines(text) {
  const task = /任务：(\S+)/.exec(text)
  const token = /令牌：(\S+)/.exec(text)
  return { taskId: task?.[1] ?? null, attemptId: token?.[1] ?? null }
}

describe('★ 派活消息自带本代的 taskId 与 attemptId：成员拿它就能收尾', () => {
  test('★ 有 work 的主路径：正文里同时有 work 编号、任务号、令牌，且令牌就是账上那一代', { timeout: TIMEOUT_MS }, async () => {
    // 真机复现的形态（e2e P0-05）：正文只有 `#w_…`，没有 `att_*`、没有 `k_*`。
    // 后果是成员的 `team_update` **必然** stale —— A-1 的真实闭环不可达。
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: '改接口', description: '先读再改' })
      const { rt, delivered } = makeRt({ root, db })
      const outcome = await dispatch(rt, ALICE, { byAgentId: LEAD })
      assert.equal(outcome.ok, true, JSON.stringify(outcome))
      assert.equal(outcome.reason, DISPATCH_REASON.DELIVERED)

      const text = delivered.calls[0][1].text
      const got = parseTicketLines(text)
      assert.match(text, /#w_[0-9a-f]{8}/, '★ 工作编号还在（规格 §9.2）')
      assert.equal(got.taskId, taskId, `★ 正文里的「任务：」必须是这一条（实际 ${JSON.stringify(got.taskId)}）`)
      assert.equal(got.attemptId, outcome.attemptId, `★ 正文里的「令牌：」必须是**这一次**签发的那一枚（实际 ${JSON.stringify(got.attemptId)}）`)
      assert.match(got.attemptId, /^att_[0-9a-f]{8}$/)
      // ★ 令牌来自**锁内签发的那一枚**：名册上就是它，不是下一次读名册时的新值。
      assert.equal((await taskOnDisk(root, taskId)).attemptId, outcome.attemptId, '★ 名册上的 attemptId 与正文里的是同一个')
    } finally {
      db.close()
    }
  })

  test('★ 正文要带一条「照抄就能收尾」的 team_update 参数（否则弱模型漏带 attempt_id 到熔断）', { timeout: TIMEOUT_MS }, async () => {
    /**
     * 2026-12-10 真机（审核，k_4a066982）：派活正文里有「令牌：att_xxx」，
     * 但模型发出去的是 `{"status":"in_progress","task_id":"k_..."}` —— **令牌字段整个没有**。
     * 连发三次、参数逐字相同，被 tool-loop-breaker 熔断标 blocked。
     *
     * 中文"令牌"与工具参数名 `attempt_id` 之间那一步对应，对模型不是自动的。
     * 所以正文必须给一行**可直接改一个字就用**的调用样例。
     */
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: '改接口' })
      const { rt, delivered } = makeRt({ root, db })
      const outcome = await dispatch(rt, ALICE, { byAgentId: LEAD })
      assert.equal(outcome.ok, true, JSON.stringify(outcome))

      const text = delivered.calls[0][1].text
      // 关键：参数名 attempt_id 必须**原样**出现在正文里，且与值同在一行 JSON 中
      assert.match(text, /"attempt_id"/u, '★ 正文要出现参数名 attempt_id（不是只有中文"令牌"）')
      assert.match(text, new RegExp(`"attempt_id"\\s*:\\s*"${outcome.attemptId}"`, 'u'),
        '★ 样例里的 attempt_id 就是这一单的令牌')
      assert.match(text, new RegExp(`"task_id"\\s*:\\s*"${taskId}"`, 'u'),
        '★ 样例里的 task_id 就是这一条任务')
      // 老的两行仍要在（别的测试与 README 都按它解析）
      const got = parseTicketLines(text)
      assert.equal(got.taskId, taskId)
      assert.equal(got.attemptId, outcome.attemptId)
    } finally {
      db.close()
    }
  })

  test('★ 闭环：用正文里的 task_id + attempt_id 调 team_update 能收尾（不 stale）', { timeout: TIMEOUT_MS }, async () => {
    // 这才是该有的断言：不是"消息里有 att_"，而是"成员能用它把活收掉"。
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: '改接口' })
      const { rt, delivered } = makeRt({ root, db })
      const outcome = await dispatch(rt, ALICE, { byAgentId: LEAD })
      assert.equal(outcome.ok, true, JSON.stringify(outcome))

      const { taskId: gotTask, attemptId: gotToken } = parseTicketLines(delivered.calls[0][1].text)
      const { memberTools } = await import('../lib/tools/member.js')
      // 工具层靠 `rt.locate` 认"我是谁"（Task 18 §8）；调度器的 `rt` 没有它，这里补一个
      // **按会话 id 查名册**的最小实现 —— 形状与装配层给的一模一样。
      const pub = await onDisk(root)
      rt.locate = async (sessionId) => {
        for (const record of Object.values(pub.agents)) {
          if (record?.sessionId === sessionId) return { teamId: TEAM, agentId: record.id, isLead: record.id === pub.leadId }
        }
        return null
      }
      const update = memberTools(rt).find((def) => def.name === 'team_update')
      const result = await update.execute(
        { task_id: gotTask, attempt_id: gotToken, status: 'completed', summary: '做完了' },
        { agent: { id: SESSION[ALICE] } },
      )
      assert.equal(result.ok, true, `★ 成员必须能用自己收到的令牌收尾（实际 ${JSON.stringify(result)}）`)
      const task = await taskOnDisk(root, taskId)
      assert.equal(task.status, 'completed')
      assert.equal(task.result?.summary, '做完了')
    } finally {
      db.close()
    }
  })

  test('★ 无 work 的回退分支也要带任务号与令牌（两条分支同一份事实）', { timeout: TIMEOUT_MS }, async () => {
    // `taskText` 有两条消费路径：有 work（`renderDispatch`）与**没有 work** 时的纯文本兜底。
    // 真机上只走过前一条；后一条同样要带令牌与任务号。
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      await addTask(root, db, { id: 'k_00000001', subject: '没有 work 的那条' })
      const { rt, delivered } = makeRt({ root, db })
      // 一个**不认** workRef 的渲染器（模拟装配层换掉了文案）：它只用到 goal。
      rt.renderText = ({ goal }) => `自定义派活：${goal}`
      const outcome = await dispatch(rt, ALICE, { byAgentId: LEAD })
      assert.equal(outcome.ok, true, JSON.stringify(outcome))
      const text = delivered.calls[0][1].text
      const got = parseTicketLines(text)
      assert.equal(got.taskId, outcome.taskId, `★ 回退分支也有任务号（实际 ${JSON.stringify(text)}）`)
      assert.equal(got.attemptId, outcome.attemptId, `★ 回退分支也有令牌（实际 ${JSON.stringify(text)}）`)
    } finally {
      db.close()
    }
  })

  test('★ 令牌取自**锁内签发的那一枚**，不是投递前再读一次名册读到的值', { timeout: TIMEOUT_MS }, async () => {
    // 契约要求：`taskText` 的 `attemptId` 只能来自 `ticket`。如果在投递前"现读一次名册"，
    // 并发重派/接管已经把 `task.attemptId` 换成下一代时，正文会带上**下一代**的令牌 ——
    // 成员拿它去收尾旧的那一单，`stale` 保护就整个失效了。
    //
    // 做法：在派单事务**进行中**（`rt.renderText` 被调的那一刻）把名册上的 `attemptId`
    // 改成一个别的值，然后断言正文里写的仍然是这一单自己的那一枚。
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      const taskId = await addTask(root, db, { id: 'k_00000001', subject: '改接口' })
      const { rt, delivered } = makeRt({ root, db })
      const other = 'att_99999999'
      /** 渲染器换值那一刻实际写进去的值（证明"换值"真的发生了）。 */
      let swapped = null
      // 在"文本被拼出来"的那一刻把**磁盘上**的令牌换成别的值。
      //
      // ⚠️ 必须**同步**落盘：`mutateTeam` 是异步的，在渲染器里 `void` 它等于"还没写就回去了"，
      //    '现读名册' 的实现会读到旧值、于是变异不会被杀（这个变异我第一版就是这么存活的）。
      //    这里用 `writeFileSync` 直接把名册写到 `<root>/teams/<id>.json` 上。
      rt.renderText = (input) => {
        const file = join(root, 'teams', `${TEAM}.json`)
        const team = JSON.parse(readFileSync(file, 'utf8'))
        team.tasks[taskId].attemptId = other
        writeFileSync(file, JSON.stringify(team, null, 2))
        swapped = team.tasks[taskId].attemptId
        return `渲染：${input.goal}`
      }
      const outcome = await dispatch(rt, ALICE, { byAgentId: LEAD })
      assert.equal(outcome.ok, true, JSON.stringify(outcome))
      // 前置：渲染器确实把值换成了 `other`（换值发生在正文拼接的那一刻）。
      assert.equal(swapped, other, '前置：渲染器换值真的发生了')
      const got = parseTicketLines(delivered.calls[0][1].text)
      assert.equal(got.attemptId, outcome.attemptId, '★ 正文里的令牌是本单签发的，不是磁盘上被换掉的那个')
      assert.notEqual(got.attemptId, other, '★ 绝不能是"下一次读名册"读到的值')
      assert.equal((await taskOnDisk(root, taskId)).attemptId, other, '前置：磁盘上确实已经被换成了别的值')
    } finally {
      db.close()
    }
  })
})


// ===========================================================================
// P2 / M1：一个 Bot 并行多条任务
// ===========================================================================

describe('★ P2/M1 并发：名额按 Bot 算，不是"手上有活就 busy"', () => {
  test('★ 上限 4：连派 3 次全部 delivered，三条任务同时 in_progress', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      await addTask(root, db, { id: 'k_00000001', subject: '甲' })
      await addTask(root, db, { id: 'k_00000002', subject: '乙' })
      await addTask(root, db, { id: 'k_00000003', subject: '丙' })
      const { rt, delivered } = makeRt({ root, db, limit: 4 })

      const outcomes = []
      for (let i = 0; i < 3; i += 1) outcomes.push(await dispatch(rt, ALICE))

      assert.deepEqual(outcomes.map((item) => item.ok), [true, true, true], JSON.stringify(outcomes))
      assert.equal(delivered.count, 3, '★ 三次投递都发生了（不是只派第一单）')
      const disk = await onDisk(root)
      const running = Object.values(disk.tasks).filter((task) => task.status === 'in_progress')
      assert.equal(running.length, 3, '★ 三条任务同时 in_progress')
      assert.equal(openTasksOf(disk, ALICE).length, 3, '闸门读数也是 3')
    } finally {
      db.close()
    }
  })

  test('★ 上限 4、已有 4 条 → 第 5 条 busy/concurrency-limit，且**不建会话**', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      for (let i = 1; i <= 5; i += 1) {
        await addTask(root, db, { id: `k_0000000${i}`, subject: `活 ${i}` })
      }
      const { rt, materialized, delivered } = makeRt({ root, db, limit: 4 })
      for (let i = 0; i < 4; i += 1) assert.equal((await dispatch(rt, ALICE)).ok, true)

      const third = await dispatch(rt, ALICE)
      assert.equal(third.ok, false)
      assert.equal(third.reason, DISPATCH_REASON.BUSY)
      assert.equal(third.blockedBy, 'concurrency-limit')
      assert.equal(third.active, 4)
      assert.equal(third.limit, 4)
      assert.equal(delivered.count, 4, '第 5 条没有被投递')
      assert.equal(materialized.count, 4, '★ 第 5 条连会话都没建（名额满时不该浪费一次物化）')
      const disk = await onDisk(root)
      assert.equal(disk.tasks.k_00000005.status, 'pending', '第 5 条留在 pending 排队')
    } finally {
      db.close()
    }
  })

  test('★ 一条完成之后，排队的那条被派出去（名额释放即可再派）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      await addTask(root, db, { id: 'k_00000001', subject: '甲' })
      await addTask(root, db, { id: 'k_00000002', subject: '乙' })
      const { rt } = makeRt({ root, db, limit: 1 })
      assert.equal((await dispatch(rt, ALICE)).ok, true)
      assert.equal((await dispatch(rt, ALICE)).blockedBy, 'concurrency-limit')

      // 结算第一条：**任务与 work 都要收**（真实路径 `team_update` 的
      // `settleAndReply` 两件事一起做）。只改任务状态会让 work 继续 `running`，
      // 于是 `agentRunning` 仍然是 1 —— 名额没有真的空出来。
      const firstWork = (await taskOnDisk(root, 'k_00000001')).outgoing.workId
      await mutateTeam(root, TEAM, (team) => {
        team.tasks.k_00000001.status = 'completed'
      })
      await db.settleWork(firstWork, { status: 'done', summary: '做完' })
      const second = await dispatch(rt, ALICE)
      assert.equal(second.ok, true, '★ 名额空出来就能派')
      assert.equal((await onDisk(root)).tasks.k_00000002.status, 'in_progress')
    } finally {
      db.close()
    }
  })

  test('★ 账号上限制 1（Bot 配置）→ 第 2 条 busy，与改造前一致', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      await addTask(root, db, { id: 'k_00000001', subject: '甲' })
      await addTask(root, db, { id: 'k_00000002', subject: '乙' })
      const { rt, delivered } = makeRt({ root, db, limit: 1 })
      assert.equal((await dispatch(rt, ALICE)).ok, true)
      const second = await dispatch(rt, ALICE)
      assert.equal(second.blockedBy, 'concurrency-limit')
      assert.equal(second.limit, 1)
      assert.equal(delivered.count, 1)
    } finally {
      db.close()
    }
  })

  test('★ 账本也放行：不同目标的 work 都能被领（limitOf 生效）', { timeout: TIMEOUT_MS }, async () => {
    // 这一条钉的是 M1 里**最容易漏**的一半：只改调度器不改账本，第 2 条会在
    // `claimReady` 被 "agentRunning > 0" 挡掉，`claimWork` 返回 null → 回滚成 pending。
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      await addTask(root, db, { id: 'k_00000001', subject: '甲' })
      await addTask(root, db, { id: 'k_00000002', subject: '乙' })
      const { rt } = makeRt({ root, db, limit: 2 })
      assert.equal((await dispatch(rt, ALICE)).ok, true)
      const second = await dispatch(rt, ALICE)
      assert.equal(second.ok, true, '★ 账本必须放行同一个成员的第二条 work')
      assert.equal(second.reason, DISPATCH_REASON.DELIVERED)
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// P2 / M1b：前台会话在跑时，独立任务会话仍然能派
// ===========================================================================

describe('★ P2/M1b：闲聊时也能派任务（不同会话不互相阻塞）', () => {
  test('★ 前台会话 running + 能开独立任务会话 → 任务照样派出去', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    await materializedAgents(root)
    const db = await openLedger(root)
    try {
      await addTask(root, db, { id: 'k_00000001', subject: '做事' })
      const agents = fakeAgents()
      // 前台会话正在跑（用户在跟它闲聊）。
      agents.setStatus(SESSION[ALICE], 'running')
      const { rt, delivered } = makeRt({ root, db, agents, limit: 4 })
      rt.spawnTaskSession = async () => ({ ok: true, sessionId: 'agent-team-task-k_00000001-x' })

      const outcome = await dispatch(rt, ALICE)
      assert.equal(outcome.ok, true, `★ 前台在忙不该挡住独立会话的任务：${JSON.stringify(outcome)}`)
      assert.equal(delivered.count, 1)
    } finally {
      db.close()
    }
  })

  test('★ 前台会话 running + **老装配**（不能开独立会话）→ 仍然 blocked（与改造前一致）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    // ★ 必须先物化：`makeTeam` 不写 `sessionId`，而 `mayWake` 要看**前台会话**的活体。
    //   没有会话时它的答案是 `absent`（可派），那测不到 `working` 这一档。
    await materializedAgents(root)
    const db = await openLedger(root)
    try {
      await addTask(root, db, { id: 'k_00000001', subject: '做事' })
      const agents = fakeAgents()
      agents.setStatus(SESSION[ALICE], 'running')
      const { rt, delivered } = makeRt({ root, db, agents, limit: 4 })

      const outcome = await dispatch(rt, ALICE)
      assert.equal(outcome.ok, false)
      assert.equal(outcome.reason, DISPATCH_REASON.BLOCKED)
      assert.equal(outcome.wakeReason, 'working')
      assert.equal(delivered.count, 0)
    } finally {
      db.close()
    }
  })

  test('★ 其余七档不放宽：查询失败 → 仍然 blocked（不能因为没证据就派单）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    await materializedAgents(root)
    const db = await openLedger(root)
    try {
      await addTask(root, db, { id: 'k_00000001', subject: '做事' })
      const agents = {
        get() { throw new Error('registry down') },
      }
      const { rt, delivered } = makeRt({ root, db, agents, limit: 4 })
      rt.spawnTaskSession = async () => ({ ok: true, sessionId: 's_task' })

      const outcome = await dispatch(rt, ALICE)
      assert.equal(outcome.ok, false)
      assert.equal(outcome.reason, DISPATCH_REASON.BLOCKED)
      assert.equal(outcome.wakeReason, 'query-failed', '★ 只有 working 这一档放宽')
      assert.equal(delivered.count, 0)
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// P2 / §12.1：被标 blocked 的成员不再接活
// ===========================================================================

describe('★ blocked 成员：调度器必须拦住，而不是把活灌进去再失败一次', () => {
  test('★ 成员带 blocked → dispatch 返 BLOCKED，且不投递', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      await addTask(root, db, { id: 'k_00000001', subject: '不该被派出去' })
      await mutateTeam(root, TEAM, (team) => {
        team.agents[ALICE] = {
          ...team.agents[ALICE],
          blocked: { reason: '需要填 key', message: 'missing api key', at: 1 },
        }
      })
      const { rt, delivered } = makeRt({ root, db })
      const outcome = await dispatch(rt, ALICE)
      assert.equal(outcome.ok, false)
      assert.equal(outcome.reason, DISPATCH_REASON.BLOCKED)
      assert.equal(outcome.wakeReason, 'blocked', '★ 原因码要说得出是 blocked')
      assert.equal(delivered.count, 0, '★ 一个字节都不该投')
      assert.equal((await taskOnDisk(root, 'k_00000001')).status, 'pending', '★ 任务留在 pending，不被消耗')
    } finally {
      db.close()
    }
  })

  test('★ blocked 被解除之后 → 照常派得出去', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openLedger(root)
    try {
      await addTask(root, db, { id: 'k_00000001', subject: '修好之后的活' })
      await mutateTeam(root, TEAM, (team) => {
        team.agents[ALICE] = { ...team.agents[ALICE], blocked: { reason: 'x', at: 1 } }
      })
      const { rt, delivered } = makeRt({ root, db })
      assert.equal((await dispatch(rt, ALICE)).reason, DISPATCH_REASON.BLOCKED)

      // 模拟自愈：清掉标记。
      await mutateTeam(root, TEAM, (team) => {
        const next = { ...team.agents[ALICE] }
        delete next.blocked
        team.agents[ALICE] = next
      })
      const after = await dispatch(rt, ALICE)
      assert.equal(after.ok, true, `★ 解除之后要能派：${JSON.stringify(after)}`)
      assert.equal(delivered.count, 1)
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// P2 / M1b（修正）：前台在忙时，**主对话**必须被挡住（否则两条消息挤一条会话）
// ===========================================================================

describe('★ M1b 的边界：前台在跑时 chat 单子不能放进来', () => {
  test('★ 前台 running + 挑到一条 kind=chat 的任务 → blocked / working', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    await materializedAgents(root)
    const db = await openLedger(root)
    try {
      const id = await addTask(root, db, { id: 'k_00000001', subject: '陪我聊' })
      // 标成主对话（群里用户直接说的那句）。
      await patchTask(root, id, { kind: 'chat' })
      const agents = fakeAgents()
      agents.setStatus(SESSION[ALICE], 'running')
      const { rt, delivered } = makeRt({ root, db, agents, limit: 4 })
      rt.spawnTaskSession = async () => ({ ok: true, sessionId: 's_task' })

      const outcome = await dispatch(rt, ALICE)
      assert.equal(outcome.ok, false, JSON.stringify(outcome))
      assert.equal(outcome.reason, DISPATCH_REASON.BLOCKED)
      assert.equal(outcome.wakeReason, 'working', '★ 主对话复用前台会话，不能塞第二轮')
      assert.equal(delivered.count, 0)
      assert.equal((await taskOnDisk(root, id)).status, 'pending', '任务原样留在 pending')
    } finally {
      db.close()
    }
  })

  test('★ 前台 running + 冷恢复（已有独立会话）→ 放行（它用的是那条任务会话）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    await materializedAgents(root)
    const db = await openLedger(root)
    try {
      const id = await addTask(root, db, { id: 'k_00000001', subject: '恢复我' })
      // 一条 claimed 的孤儿 + 它自己的会话（本进程没见过那一代）。
      await patchTask(root, id, {
        status: 'claimed',
        assignee: ALICE,
        attempt: 1,
        attemptId: 'att_000000aa',
        sessionId: 'agent-team-task-k_00000001-existing',
      })
      const agents = fakeAgents()
      agents.setStatus(SESSION[ALICE], 'running')
      // 那条任务会话在活体表里（复用得到）。
      agents.register('agent-team-task-k_00000001-existing', 'idle')
      const { rt } = makeRt({ root, db, agents, limit: 4 })
      rt.spawnTaskSession = async () => ({ ok: true, sessionId: 's_task' })

      const outcome = await dispatch(rt, ALICE)
      assert.equal(outcome.ok, true, `★ 冷恢复用的是任务自己的会话：${JSON.stringify(outcome)}`)
    } finally {
      db.close()
    }
  })
})
