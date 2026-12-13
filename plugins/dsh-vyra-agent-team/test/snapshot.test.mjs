/**
 * 快照（`lib/snapshot.js`，规格 §10.4 / §10.3）的行为测试。
 *
 * 快照要回答的是面板的一个问题：**团队现在到底是什么样子**。答案由两部分拼出来：
 *
 * 1. **磁盘真相** —— 名册（`teams/<id>.json`）。这一半是持久的、可重放的，但它可能
 *    **落后于现实**：模型没按协议调 `team_update` 时，任务会一直停在 `claimed`。
 * 2. **活体补丁** —— 宿主的 `agents.get(sessionId)`。这一半不会落后，但它只回答"有没有
 *    turn driver 在跑"，不回答"它在干什么"。
 *
 * 本文件钉住三件事：
 *
 * - **活体压过磁盘**：磁盘说 `idle`、活体说 `running` → `activity === 'working'`；反过来
 *   也一样。未知的宿主状态**不许**原样灌进快照（那是 Task 11 点名过的那一行伪代码）。
 * - **派生只发生在服务端**：`state` 来自 `visualState`、`depth` 由依赖算、`badge` 按规格
 *   §10.3 的七级短路、`progress` 由名下任务算。客户端（Task 23）只消费，不重算。
 * - **`revision` 只认有意义的字段**：两次同样的内容必须给同一个 `revision`（否则 ETag
 *   永远不命中、1 Hz 轮询每次都重发全量）；改一个"只用于展示"的字段**不该**改
 *   `revision`；改一个有意义字段必须改。
 *
 * ## 纪律
 *
 * - 名册走**真的** `acquire` / `writeTeam` / `readTeam` / `mutateTeam`（真临时目录），
 *   账本走**真的** `openDb`（真 SQLite、真 inbox 租约），事件走**真的** `appendEvent`。
 *   只有宿主那一侧（`agents`）是替身 —— 单测里起不了真会话。
 * - 每条用例都有自己的 5 秒超时（`test(name, { timeout: 5000 }, ...)`）：一条挂起要立刻
 *   可见，而不是把整个 `node --test` 卡到 120 秒。
 * - 断言落在**导出函数的返回值**上，不在测试里重抄一遍派生逻辑（`depth` 那一节是唯一
 *   的例外：环的深度靠不变式 + 有限性来断言，因为"环上第几列"本来就没有唯一答案）。
 *
 * @module dsh-vyra-agent-team/test/snapshot
 */
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { VISUAL_TASK_STATE } from '../lib/constants.js'
import { DEFAULT_MAX_CONCURRENT, HARD_CAP_CONCURRENT } from '../lib/bot/store.js'
import {
  AGENT_BADGE,
  DEPTH_CAP,
  KEY_FIELDS,
  SNAPSHOT_SCHEMA,
  TASK_BADGE,
  agentBadge,
  snapshot,
  snapshotRevision,
  taskDepths,
  taskGraph,
} from '../lib/snapshot.js'
import { acquire } from '../lib/state/lock.js'
import { openDb } from '../lib/state/db.js'
import { appendEvent } from '../lib/state/events.js'
import {
  __addAgent,
  __addTask,
  emptyTeam,
  mutateTeam,
  readTeam,
  writeTeam,
} from '../lib/state/team.js'
import { visualState } from '../lib/tasks.js'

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

/** 成员 → 会话 id（假活体注册表用）。 */
const SESSION = {
  [LEAD]: 's_lead_0000001',
  [ALICE]: 's_alice_0000001',
  [BOB]: 's_bob_0000001',
  [CAROL]: 's_carol_0000001',
}

// ---------------------------------------------------------------------------
// 临时目录与真名册
// ---------------------------------------------------------------------------

const dirs = []

async function tempRoot() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vyra-agent-team-snapshot-'))
  dirs.push(dir)
  return dir
}

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

/**
 * 建一个「本进程持有写权」的数据根目录，并落一份真团队。
 *
 * `agents` 默认给 Lead + Alice；要加 Bob 就传 `['Alice', 'Bob']`。会话 id **不**写进
 * 名册（`sessionId: null` 是 `newAgent` 的真实默认值）—— 需要"已物化"的用例显式调
 * {@link materialize}。这样"没会话的成员"这条路径永远是默认路径，不会被顺手绕过。
 *
 * @param {{ agents?: string[], setup?: (team: object) => void }} [options]
 * @returns {Promise<{ root: string }>}
 */
async function makeTeam({ agents = ['Alice'], setup } = {}) {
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

/** 从磁盘读回来（每次断言前都重读，不信任内存里的夹具）。 */
const onDisk = (root) => readTeam(root, TEAM)

/** 用**真** `mutateTeam` 改磁盘上的一个成员。 */
async function patchAgent(root, agentId, patch) {
  await mutateTeam(root, TEAM, (team) => {
    assert.ok(team.agents[agentId] !== undefined, `patchAgent：成员 ${agentId} 不在名册里`)
    Object.assign(team.agents[agentId], patch)
  })
}

/** 用**真** `mutateTeam` 改磁盘上的一条任务。 */
async function patchTask(root, taskId, patch) {
  await mutateTeam(root, TEAM, (team) => {
    assert.ok(team.tasks[taskId] !== undefined, `patchTask：任务 ${taskId} 不在名册里`)
    Object.assign(team.tasks[taskId], patch)
  })
}

/** 把成员的会话补齐到名册里（模拟"已经物化过"）。 */
async function materialize(root, ids = [ALICE]) {
  await mutateTeam(root, TEAM, (team) => {
    for (const id of ids) {
      assert.ok(team.agents[id] !== undefined, `materialize：成员 ${id} 不在名册里`)
      team.agents[id].sessionId = SESSION[id]
    }
  })
}

/**
 * 在磁盘上加一条任务（走真实的 `__addTask` → `newTask`）。
 *
 * @param {string} root
 * @param {{ id: string, assignee?: string | null, dependencies?: string[], subject?: string }} spec
 * @returns {Promise<string>} 任务 id
 */
async function addTask(root, spec) {
  let id
  await mutateTeam(root, TEAM, (team) => {
    const added = __addTask(team, spec)
    assert.equal(added.ok, true, `__addTask 失败：${JSON.stringify(added)}`)
    id = added.task.id
  })
  return id
}

// ---------------------------------------------------------------------------
// 假宿主：活体注册表
// ---------------------------------------------------------------------------

/**
 * `agents` 服务的替身。
 *
 * 只提供 `get(sessionId)`：登记过的会话答它当前的 `status`，没登记就是 `undefined`
 * （→ `activityDetailOf` 的 `absent`）。它**不做任何判定** —— 三值到 `activity` 的翻译
 * 是被测模块（经 `presence.js`）的事。
 *
 * `raw(sessionId, record)` 允许塞任意记录（包括 `{ status: 'stopping' }` 这种宿主将来
 * 才有的值），`fail(sessionId)` 让 `get` 抛错（→ `query-failed`）。
 */
function fakeAgents() {
  const live = new Map()
  const throwing = new Set()
  return {
    get(sessionId) {
      if (throwing.has(sessionId)) throw new Error(`注册表抖动：${sessionId}`)
      return live.get(sessionId)
    },
    setStatus(sessionId, status) {
      const record = live.get(sessionId)
      if (record === undefined) throw new Error(`fakeAgents: ${sessionId} 不在活体注册表里`)
      record.status = status
    },
    raw(sessionId, record) {
      live.set(sessionId, record)
    },
    fail(sessionId) {
      throwing.add(sessionId)
    },
    drop(sessionId) {
      live.delete(sessionId)
    },
  }
}

/** 一张"全员 idle"的活体注册表（已物化的成员都在里面）。 */
function idleAgents(ids = [ALICE]) {
  const agents = fakeAgents()
  for (const id of ids) agents.raw(SESSION[id], { id: SESSION[id], status: 'idle' })
  return agents
}

// ---------------------------------------------------------------------------
// rt
// ---------------------------------------------------------------------------

/**
 * 快照要用的 `rt`（Task 18 装配契约的子集）。
 *
 * 与调度器（Task 14）**刻意不同**：这里不读 `rt.agents` 这个字段，只读 `rt.get('agents')`
 * —— 那样才能表达"服务暂时不在（返回 `undefined`）"这一态，而 `ctx.get()` 正是宿主在
 * 提供者 fiber 重启窗口里的真实行为。`agents` 参数只是建 `get` 的便捷写法。
 *
 * @param {{ root: string, agents?: object, db?: object }} options
 */
function makeRt({ root, agents, db } = {}) {
  const rt = { root }
  if (agents !== undefined && agents !== null) rt.get = (name) => (name === 'agents' ? agents : undefined)
  else rt.get = () => undefined
  if (db !== undefined) rt.db = db
  return rt
}

// ---------------------------------------------------------------------------
// 1. 磁盘真相：名册里有什么，快照里就有什么（一个不多、一个不少）
// ---------------------------------------------------------------------------

test('Step 1-1：磁盘上有 2 个 agent、1 个任务 → 快照里都有，且团队级字段逐字对齐', { timeout: TIMEOUT_MS }, async () => {
  const { root } = await makeTeam({ agents: ['Alice', 'Bob'] })
  const taskId = await addTask(root, { id: 'k_00000001', subject: '改接口', assignee: ALICE })

  const snap = await snapshot(makeRt({ root, agents: idleAgents() }), TEAM)

  // 团队级：逐字对齐磁盘（`leadId` 是 P1 加的 —— 关系图与活动面板都要它）。
  const disk = await onDisk(root)
  assert.equal(snap.schemaVersion, SNAPSHOT_SCHEMA)
  assert.deepEqual(snap.team, { id: disk.id, name: disk.name, phase: disk.phase, halted: disk.halted, leadId: disk.leadId })
  assert.equal(snap.team.name, '重构前端')
  assert.equal(snap.team.phase, 'running')
  assert.equal(snap.team.halted, false)
  assert.equal(snap.team.leadId, disk.leadId, '★ Lead 是谁必须下发：关系图靠它居中，面板靠它认领会话')

  // 成员：名册里的三个全在，id 集合与磁盘一致。
  assert.deepEqual(snap.agents.map((agent) => agent.id).sort(), [ALICE, BOB, LEAD].sort())
  assert.equal(snap.agents.length, Object.keys(disk.agents).length, '不多一个、不少一个')

  // 任务：磁盘上那一条，字段原样带出来 + 派生字段。
  assert.equal(snap.tasks.length, 1)
  const [task] = snap.tasks
  assert.equal(task.id, taskId)
  const taskOnDisk = disk.tasks[taskId]
  for (const [key, value] of Object.entries(taskOnDisk)) {
    assert.deepEqual(task[key], value, `任务字段 ${key} 必须原样来自磁盘`)
  }
  assert.equal(task.status, 'pending')
})

test('磁盘真相优先：快照不读任何"内存里的影子状态"，改磁盘立刻反映', { timeout: TIMEOUT_MS }, async () => {
  const { root } = await makeTeam()
  const rt = makeRt({ root, agents: idleAgents() })
  assert.equal((await snapshot(rt, TEAM)).team.name, '重构前端')

  await mutateTeam(root, TEAM, (team) => {
    team.name = '第二期'
    team.phase = 'halted'
    team.halted = true
    team.haltReason = '用户叫停'
  })
  const after = await snapshot(rt, TEAM)
  assert.equal(after.team.name, '第二期')
  assert.equal(after.team.phase, 'halted')
  assert.equal(after.team.halted, true)
})

// ---------------------------------------------------------------------------
// 2. 活体覆盖（规格 §10.4 的"★ 活体覆盖"，但**不许**照抄它的那一行）
// ---------------------------------------------------------------------------

describe('活体覆盖：activity 只来自 presence，磁盘 status 不参与', () => {
  test('活体 running + 磁盘 idle → working（磁盘说它闲着，注册表说它跑着）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    await materialize(root)
    const agents = idleAgents()
    agents.setStatus(SESSION[ALICE], 'running')

    const snap = await snapshot(makeRt({ root, agents }), TEAM)
    const alice = snap.agents.find((agent) => agent.id === ALICE)
    assert.equal((await onDisk(root)).agents[ALICE].status, 'idle', '前提：磁盘上的 status 仍是 idle')
    assert.equal(alice.status, 'idle', '持久状态原样保留（两层分开，不是覆盖）')
    assert.equal(alice.activity, 'working', '活体压过磁盘')
  })

  test('活体 idle + 磁盘 working → idle（模型忘了改回来，面板也不跟着撒谎）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    await materialize(root)
    await patchAgent(root, ALICE, { status: 'working' })
    const agents = idleAgents()

    const snap = await snapshot(makeRt({ root, agents }), TEAM)
    const alice = snap.agents.find((agent) => agent.id === ALICE)
    assert.equal((await onDisk(root)).agents[ALICE].status, 'working', '前提：磁盘上残留着 working')
    assert.equal(alice.status, 'working', '持久层照实说')
    assert.equal(alice.activity, 'idle', '活体层说它没在跑')
  })

  test('activity 只来自注册表：磁盘 status 是 working 也不能把 activity 拖成 working', { timeout: TIMEOUT_MS }, async () => {
    // 与前一条互为见证：任何"把持久 status 混进 activity"的实现，都会在两条里至少红一条。
    const { root } = await makeTeam()
    await materialize(root)
    await patchAgent(root, ALICE, { status: 'working' })
    const agents = idleAgents()
    const snap = await snapshot(makeRt({ root, agents }), TEAM)
    const alice = snap.agents.find((agent) => agent.id === ALICE)
    assert.equal(alice.status, 'working', '持久层照实说它曾经在工作')
    assert.equal(alice.activity, 'idle', '活体说它现在没在跑')
    assert.equal(alice.badge, 'unassigned', '徽标按活体的 idle 判，不按持久层的 working')
  })

  test('宿主给了不认识的 status → activity 是 unknown，未知值**不**进 activity', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    await materialize(root)
    const agents = idleAgents()
    // 宿主将来可能新增的值：既不是 idle 也不是 running。
    agents.raw(SESSION[ALICE], { id: SESSION[ALICE], status: 'stopping' })

    const snap = await snapshot(makeRt({ root, agents }), TEAM)
    const alice = snap.agents.find((agent) => agent.id === ALICE)
    assert.equal(alice.activity, 'unknown', '不认识的 status 一律 unknown（不猜 idle，也不猜 working）')
    // 这正是"照抄 live.find(...)?.status ?? 'unknown'"会犯的错：那一行会把 'stopping' 原样
    // 交给客户端。快照里 `activity` 只能是三值之一。
    assert.ok(['working', 'idle', 'unknown'].includes(alice.activity))
    // 未知值只在**改快照里的那个字段**时才谈得上"漏出去"：`badge` 也不许被它带偏。
    assert.ok(AGENT_BADGE.includes(alice.badge), `badge 落到了 ${alice.badge}`)
    const asUnknownValue = { ...snap, agents: snap.agents.map((entry) => ({ ...entry, activity: 'stopping' })) }
    assert.equal(snapshotRevision(asUnknownValue) === snapshotRevision(snap), false, '（前提：revision 会看见 activity 的变化）')
  })

  test('会话不在 / 查询失败 / 服务不在 → 三种 unknown，一个都不抛错', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam({ agents: ['Alice', 'Bob'] })
    await materialize(root, [ALICE, BOB])
    const agents = idleAgents([ALICE, BOB])
    agents.drop(SESSION[ALICE]) // absent
    agents.fail(SESSION[BOB]) // query-failed

    const snap = await snapshot(makeRt({ root, agents }), TEAM)
    const activityOf = (id) => snap.agents.find((agent) => agent.id === id).activity
    assert.equal(activityOf(ALICE), 'unknown', '会话不在 → unknown')
    assert.equal(activityOf(BOB), 'unknown', '查询抛错 → unknown（不是"不在"，更不是"空闲"）')
    assert.equal(activityOf(LEAD), 'unknown', '还没物化（sessionId 为 null）→ unknown')

    // `ctx.get('agents')` 整个返回 undefined（宿主没装 / 提供者 fiber 正在重启）。
    const offline = await snapshot({ root, get: () => undefined }, TEAM)
    assert.ok(offline.agents.every((agent) => agent.activity === 'unknown'))
  })

  test('activity 永远只有三个值；宿主把 status 写成对象/数组也不漏出去', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    await materialize(root)
    for (const weird of [{ kind: 'drain' }, ['running'], 42, null]) {
      const agents = idleAgents()
      agents.raw(SESSION[ALICE], { id: SESSION[ALICE], status: weird })
      const snap = await snapshot(makeRt({ root, agents }), TEAM)
      const alice = snap.agents.find((agent) => agent.id === ALICE)
      assert.ok(['working', 'idle', 'unknown'].includes(alice.activity), `activity 落到了 ${alice.activity}`)
      assert.equal(alice.activity, 'unknown', `status=${JSON.stringify(weird)} 不认识 → unknown`)
    }
  })
})

// ---------------------------------------------------------------------------
// 3. 派生：任务的 state 来自 visualState
// ---------------------------------------------------------------------------

test('Step 1-3a：任务的 state 逐个等于 visualState(磁盘团队, 磁盘任务)', { timeout: TIMEOUT_MS }, async () => {
  const { root } = await makeTeam()
  await addTask(root, { id: 'k_00000001' })
  await addTask(root, { id: 'k_00000002', dependencies: ['k_00000001'] })
  await patchTask(root, 'k_00000001', { status: 'completed' })
  await addTask(root, { id: 'k_00000003', dependencies: ['k_00000002'] })
  await patchTask(root, 'k_00000002', { status: 'in_progress', assignee: ALICE })

  const snap = await snapshot(makeRt({ root, agents: idleAgents() }), TEAM)
  const disk = await onDisk(root)
  for (const task of snap.tasks) {
    assert.equal(task.state, visualState(disk, disk.tasks[task.id]), `任务 ${task.id} 的 state 必须来自 visualState`)
    assert.ok(VISUAL_TASK_STATE.includes(task.state))
  }
  const stateById = Object.fromEntries(snap.tasks.map((task) => [task.id, task.state]))
  assert.equal(stateById['k_00000001'], 'completed')
  assert.equal(stateById['k_00000002'], 'running', 'in_progress → running')
  assert.equal(stateById['k_00000003'], 'blocked', '依赖还没完成 → blocked')
})

test('任务徽标：claimed 与 running 是两件事（规格 §10.3 专门为此发版）', { timeout: TIMEOUT_MS }, async () => {
  const { root } = await makeTeam()
  await addTask(root, { id: 'k_00000001', assignee: ALICE })
  await patchTask(root, 'k_00000001', { status: 'claimed' })
  await addTask(root, { id: 'k_00000002', assignee: ALICE })
  await patchTask(root, 'k_00000002', { status: 'in_progress' })

  const snap = await snapshot(makeRt({ root, agents: idleAgents() }), TEAM)
  const badgeOf = Object.fromEntries(snap.tasks.map((task) => [task.id, task.badge]))
  assert.equal(badgeOf['k_00000001'], 'claimed', '已派但模型还没回应')
  assert.equal(badgeOf['k_00000002'], 'running')
  assert.notEqual(badgeOf['k_00000001'], badgeOf['k_00000002'], '两者必须能区分 —— 否则"派单卡住"看不见了')
})

test('任务徽标：七个视觉状态逐一对应，位置稳定', { timeout: TIMEOUT_MS }, async () => {
  // 位置是有意的：客户端可以按数组下标取文案，不必再查一遍。
  assert.deepEqual([...TASK_BADGE], ['open', 'blocked', 'claimed', 'running', 'completed', 'failed', 'cancelled'])
  assert.deepEqual([...TASK_BADGE].sort(), [...VISUAL_TASK_STATE].sort(), '任务徽标的集合必须与规格 §10.3 一致')
})

// ---------------------------------------------------------------------------
// 4. depth：沿 dependencies 算的 DAG 列号，环要有界
// ---------------------------------------------------------------------------

describe('depth：沿 dependencies 的 DAG 列号', () => {
  test('线性链 0→1→2；菱形 A→B,C→D 的 D 是 2（最长路径，不是最短）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    await addTask(root, { id: 'k_00000001' })
    await addTask(root, { id: 'k_00000002', dependencies: ['k_00000001'] })
    await addTask(root, { id: 'k_00000003', dependencies: ['k_00000002'] })
    // 菱形：k4 同时依赖 k1（深 0）与 k3（深 2）。
    await addTask(root, { id: 'k_00000004', dependencies: ['k_00000001', 'k_00000003'] })

    const snap = await snapshot(makeRt({ root, agents: idleAgents() }), TEAM)
    const depthOf = Object.fromEntries(snap.tasks.map((task) => [task.id, task.depth]))
    assert.deepEqual(depthOf, {
      k_00000001: 0,
      k_00000002: 1,
      k_00000003: 2,
      k_00000004: 3,
    })
  })

  test('环：不挂起、不出栈溢出；环上的每个节点都是 0，外侧节点照常 1、2', { timeout: TIMEOUT_MS }, async () => {
    // 三环 k1 → k2 → k3 → k1。`__addTask` 拒绝"指向不存在的依赖"，但允许成环的依赖：
    // 于是这种数据可以**从产品代码**产生（先建三条 pending，再互相挂上）。
    const { root } = await makeTeam()
    await addTask(root, { id: 'k_00000001' })
    await addTask(root, { id: 'k_00000002', dependencies: ['k_00000001'] })
    await addTask(root, { id: 'k_00000003', dependencies: ['k_00000002'] })
    // 现在把 k1 指回 k3（成环）—— 走真实 mutateTeam，所以这是"真落盘的环"。
    await patchTask(root, 'k_00000001', { dependencies: ['k_00000003'] })

    const depths = taskDepths((await onDisk(root)).tasks)
    assert.equal(Object.keys(depths).length, 3)
    for (const [id, depth] of Object.entries(depths)) {
      assert.ok(Number.isInteger(depth) && depth >= 0, `${id} 的 depth 必须是自然数，收到 ${depth}`)
      assert.ok(depth <= DEPTH_CAP, `${id} 的 depth 必须不超过 ${DEPTH_CAP}，收到 ${depth}`)
      // 坐在环上的节点深度是 0：它所在的那一圈没有可信的列号（证明见"强连通分量"那条）。
      assert.equal(depth, 0, `${id} 在环上，深度应当是 0`)
    }
  })

  test('环的深度与键序无关：同一个环换个起点/换个 JSON 键序，答案不变', { timeout: TIMEOUT_MS }, async () => {
    // 这条钉的是"用后序 DFS 的回边判断环"那一类实现：它会给出 0/1/2 这种**取决于从哪个
    // 节点开始走**的答案，换一次键序就换一组列号。强连通分量与起点无关。
    const id = (n) => `k_${String(n).padStart(8, '0')}`
    const ring = {
      [id(1)]: { id: id(1), dependencies: [id(3)] },
      [id(2)]: { id: id(2), dependencies: [id(1)] },
      [id(3)]: { id: id(3), dependencies: [id(2)] },
    }
    const forward = taskDepths(ring)
    const backward = taskDepths(Object.fromEntries(Object.entries(ring).reverse()))
    const rotated = taskDepths(Object.fromEntries([id(2), id(3), id(1)].map((key) => [key, ring[key]])))
    assert.deepEqual(backward, forward, '换 JSON 键序答案不变')
    assert.deepEqual(rotated, forward, '换起点答案不变')
    assert.deepEqual(forward, { [id(1)]: 0, [id(2)]: 0, [id(3)]: 0 })

    // 环外侧：挡在环前面的是 1、2（不是全 0，也不是 1000 个假层级）。
    const outer = { ...ring, [id(9)]: { id: id(9), dependencies: [id(2)] }, [id(10)]: { id: id(10), dependencies: [id(9)] } }
    assert.deepEqual(taskDepths(outer), { [id(1)]: 0, [id(2)]: 0, [id(3)]: 0, [id(9)]: 1, [id(10)]: 2 })
  })

  test('1000 个节点的大环不会变成"1000 层深链"（每个节点都是 0）', { timeout: TIMEOUT_MS }, async () => {
    // 朴素 DFS 会把一圈 1000 个节点算成 0,1,2,…,999 这样 1000 个不同层级 —— 面板会把
    // 一批坏数据画成一条看起来很健康、有一千列的长链。缩点之后它们只占一列。
    const id = (n) => `k_${String(n).padStart(8, '0')}`
    const ring = {}
    for (let index = 0; index < 1000; index += 1) {
      ring[id(index)] = { id: id(index), dependencies: [id((index + 1) % 1000)] }
    }
    const depths = taskDepths(ring)
    assert.equal(Object.values(depths).filter((depth) => depth === 0).length, 1000)
    assert.equal(Math.max(...Object.values(depths)), 0)
  })

  test('自环（自己依赖自己）不挂起，depth 是 0', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    await addTask(root, { id: 'k_00000001' })
    await patchTask(root, 'k_00000001', { dependencies: ['k_00000001'] })
    const snap = await snapshot(makeRt({ root, agents: idleAgents() }), TEAM)
    assert.equal(snap.tasks[0].depth, 0)
    assert.equal(snap.tasks[0].state, 'blocked', '自环的 pending 任务永远等不到自己完成')
  })

  test('悬空依赖（指向不存在的任务）不贡献深度，也不算拉长链', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    await addTask(root, { id: 'k_00000001' })
    // 手工改出悬空依赖（`__addTask` 会拒绝，`assertTeamShape` 不校验指向）。
    await patchTask(root, 'k_00000001', { dependencies: ['k_000000ff'] })
    const depths = taskDepths((await onDisk(root)).tasks)
    assert.equal(depths['k_00000001'], 0, '悬空依赖不是一条真实的边')
  })

  /**
   * ⚠️ 这条的超时单独放宽到 30s。
   *
   * 它要**串行写 300 次盘**（每次一个任务文件），全量并发跑（八核机器上同时开十几个测试
   * 文件）时 5 秒不够 —— 实测会偶发红，而单独跑只要 1 秒多。
   *
   * 它验的是"300 层不爆栈 / depth 等于层号"（算法正确性），**不是速度**。
   * 用 5 秒去卡一个 300 次 IO 的用例，量的是磁盘排队而不是那段代码。
   */
  test('长链（300 层）不爆栈：depth 等于层号', { timeout: 30_000 }, async () => {
    const { root } = await makeTeam()
    const chain = []
    for (let index = 0; index < 300; index += 1) {
      const id = `k_${String(index + 1).padStart(8, '0')}`
      chain.push(id)
      await addTask(root, { id, dependencies: index === 0 ? [] : [chain[index - 1]] })
    }
    const depths = taskDepths((await onDisk(root)).tasks)
    assert.equal(depths[chain[299]], 299, '300 层的链（显式栈，不递归）')
  })
})

// ---------------------------------------------------------------------------
// 5. progress：名下任务的完成率
// ---------------------------------------------------------------------------

test('Step 1-4：2 个任务 1 个完成 → progress 50；无任务 / 全完成 / 全失败各自的数', { timeout: TIMEOUT_MS }, async () => {
  const { root } = await makeTeam({ agents: ['Alice', 'Bob', 'Carol'] })
  // Alice：一条完成、一条进行中 → 50，total 2。
  await addTask(root, { id: 'k_00000001', assignee: ALICE })
  await patchTask(root, 'k_00000001', { status: 'completed' })
  await addTask(root, { id: 'k_00000002', assignee: ALICE })
  await patchTask(root, 'k_00000002', { status: 'in_progress' })
  // Bob：两条都完成 → 100。
  await addTask(root, { id: 'k_00000003', assignee: BOB })
  await patchTask(root, 'k_00000003', { status: 'completed' })
  // Carol：两条都失败 → 0（失败不算完成，也不许被算成"没开始"而给个别的数）。
  await addTask(root, { id: 'k_00000004', assignee: CAROL })
  await patchTask(root, 'k_00000004', { status: 'failed' })
  await addTask(root, { id: 'k_00000005', assignee: CAROL })
  await patchTask(root, 'k_00000005', { status: 'failed' })
  // Lead：名下没有任务 → 0。

  const snap = await snapshot(makeRt({ root, agents: idleAgents() }), TEAM)
  const agent = (id) => snap.agents.find((entry) => entry.id === id)

  assert.equal(agent(ALICE).progress, 50)
  assert.deepEqual(agent(ALICE).counts, { total: 2, completed: 1, failed: 0, cancelled: 0 })
  assert.equal(agent(BOB).progress, 100, '全完成 → 100')
  assert.deepEqual(agent(BOB).counts, { total: 1, completed: 1, failed: 0, cancelled: 0 })
  assert.equal(agent(CAROL).progress, 0, '全失败 → 0')
  assert.deepEqual(agent(CAROL).counts, { total: 2, completed: 0, failed: 2, cancelled: 0 })
  assert.equal(agent(LEAD).progress, 0, '名下没有任务 → 0（不是 null，也不是 100）')
  assert.deepEqual(agent(LEAD).counts, { total: 0, completed: 0, failed: 0, cancelled: 0 })
})

test('progress 可以整除以外的数：3 条完成 1 条 → 33（四舍五入，不是截断成 33.33 或 34% 的整数除法 bug）', { timeout: TIMEOUT_MS }, async () => {
  const { root } = await makeTeam()
  for (const id of ['k_00000001', 'k_00000002', 'k_00000003']) {
    await addTask(root, { id, assignee: ALICE })
  }
  await patchTask(root, 'k_00000001', { status: 'completed' })
  const snap = await snapshot(makeRt({ root, agents: idleAgents() }), TEAM)
  assert.equal(snap.agents.find((entry) => entry.id === ALICE).progress, 33)
})

test('currentTask：取名下**最早**的一条进行中任务（Idle 时是 null）', { timeout: TIMEOUT_MS }, async () => {
  const { root } = await makeTeam()
  await addTask(root, { id: 'k_00000002', assignee: ALICE })
  await addTask(root, { id: 'k_00000001', assignee: ALICE })
  await addTask(root, { id: 'k_00000003', assignee: ALICE })
  await patchTask(root, 'k_00000002', { status: 'in_progress' })
  await patchTask(root, 'k_00000003', { status: 'in_progress' })

  const snap = await snapshot(makeRt({ root, agents: idleAgents() }), TEAM)
  assert.equal(snap.agents.find((entry) => entry.id === ALICE).currentTask, 'k_00000002', '按 id 升序取最早的一条')
  assert.equal(snap.agents.find((entry) => entry.id === LEAD).currentTask, null, '没有进行中的任务 → null')

  await patchTask(root, 'k_00000002', { status: 'completed' })
  await patchTask(root, 'k_00000003', { status: 'completed' })
  const idle = await snapshot(makeRt({ root, agents: idleAgents() }), TEAM)
  assert.equal(idle.agents.find((entry) => entry.id === ALICE).currentTask, null, 'claimed 不算 currentTask（它还没开始跑）')
})

test('currentTask：只有 claimed 时是 null —— "已派但还没开始跑"不是"正在做的事"', { timeout: TIMEOUT_MS }, async () => {
  // 与上一条互补：那条的 claimed 任务旁边还有一条 in_progress，所以"claimed 也算"的实现
  // 仍会碰巧答对。这一条把 claimed 单独摆出来 —— 它是"派单卡住"的信号，不是"当前在做"。
  const { root } = await makeTeam()
  await addTask(root, { id: 'k_00000001', assignee: ALICE })
  await patchTask(root, 'k_00000001', { status: 'claimed' })
  const snap = await snapshot(makeRt({ root, agents: idleAgents() }), TEAM)
  assert.equal(snap.agents.find((entry) => entry.id === ALICE).currentTask, null)
  assert.equal(snap.tasks[0].badge, 'claimed', '任务徽标仍然如实说"已认领"')
})

// ---------------------------------------------------------------------------
// 6. unread：语义是"投递给它、但还没进它上下文的信"
// ---------------------------------------------------------------------------

test('Step 6：unread 只数**目标是自己**的待投递信（租约期内不算），且 ack 之后归零', { timeout: TIMEOUT_MS }, async () => {
  let clock = 1_800_000_000_000
  const { root } = await makeTeam({ agents: ['Alice', 'Bob'] })
  const db = await openDb(root, { now: () => clock })

  // Alice 的 work：两条信 —— 首条 request（新建 work 时插入）、第二条 reply。
  const aliceWork = await db.createWork({ teamId: TEAM, kind: 'delegation', from: LEAD, to: ALICE, payload: { text: '改接口' } })
  await db.appendInbox(aliceWork, 'reply', { text: '改完了' })
  const rows = db.__inboxRows(aliceWork)
  assert.equal(rows.length, 2)
  // 第二封（reply）已经投出去了：投递成功才写 delivered_at，此时它**已经进了** Alice 的
  // 上下文，只是在等 ack。所以它不算"待投递"。
  await db.markInboxDelivered(rows[1].id)

  // Bob 的：一封派给他的活 —— 它不该被算进 Alice 的 unread。
  await db.createWork({ teamId: TEAM, kind: 'delegation', from: LEAD, to: BOB, payload: { text: '看日志' } })

  const rt = makeRt({ root, agents: idleAgents(), db })
  const snap = await snapshot(rt, TEAM)
  const agent = (id) => snap.agents.find((entry) => entry.id === id)

  assert.equal(agent(ALICE).unread, 1, '只有那封还没投的 request；已投递未 ack 的不算')
  assert.equal(agent(BOB).unread, 1, '只有寄给它的那一封')
  assert.equal(agent(LEAD).unread, 0, '没有任何寄给 Lead 的信')

  // 投递方领走它（租约 60 秒）：租约有效期内它不属于"可投"。
  await db.claimInbox([rows[0].id])
  const leased = await snapshot(rt, TEAM)
  assert.equal(leased.agents.find((entry) => entry.id === ALICE).unread, 0, '租约期内那封不算')

  // 租约过期（规格 §7.5：60 秒后重新可见）—— 它又变回可投，因为投递方没写 delivered_at。
  clock += 61_000
  const expired = await snapshot(rt, TEAM)
  assert.equal(expired.agents.find((entry) => entry.id === ALICE).unread, 1, '租约过期 → 重新可见')

  // 真正投出去之后归零。
  await db.markInboxDelivered(rows[0].id)
  await db.ackInbox(rows[1].id)
  const settled = await snapshot(rt, TEAM)
  assert.equal(settled.agents.find((entry) => entry.id === ALICE).unread, 0, '都投出去了 → 0')
  db.close()
})

test('unread：账本读不到时是 null（不是 0）—— "没有人给它写信"与"不知道"必须分得开', { timeout: TIMEOUT_MS }, async () => {
  const { root } = await makeTeam()

  // ① 账本读不动（另一个进程拿着写锁）：降级成 null + `inbox: 'unavailable'`。
  const locked = {
    async listOpenWorks() {
      throw Object.assign(new Error('database is locked'), { code: 'database is locked' })
    },
    async pendingInbox() {
      throw new Error('不该被调用')
    },
    close() {},
  }
  const degraded = await snapshot(makeRt({ root, agents: idleAgents(), db: locked }), TEAM)
  assert.equal(degraded.agents.find((entry) => entry.id === ALICE).unread, null, '不知道就是 null')
  assert.equal(degraded.inbox, 'unavailable', '整份快照要能说明"这一半没读到"')

  // ② 有账本、没有信 → 0（"没有人给它写信"是一个**知道**的答案）。
  const db = await openDb(root)
  const withDb = await snapshot(makeRt({ root, agents: idleAgents(), db }), TEAM)
  assert.equal(withDb.agents.find((entry) => entry.id === ALICE).unread, 0, '有账本、没有信 → 0')
  assert.equal(withDb.inbox, 'ok')
  db.close()
})

// ---------------------------------------------------------------------------
// 7. messageCount：来自事件账本
// ---------------------------------------------------------------------------

test('Step 7：messageCount 等于事件账本里的行数（真的 appendEvent 出来的）', { timeout: TIMEOUT_MS }, async () => {
  const { root } = await makeTeam()
  const rt = makeRt({ root, agents: idleAgents() })

  assert.equal((await snapshot(rt, TEAM)).messageCount, 0, '账本还不存在 → 0')

  await appendEvent(root, TEAM, { t: 1, kind: 'dispatch', task: 'k_00000001' })
  await appendEvent(root, TEAM, { t: 2, kind: 'settle', task: 'k_00000001' })
  assert.equal((await snapshot(rt, TEAM)).messageCount, 2)

  await appendEvent(root, TEAM, { t: 3, kind: 'reply', text: '好了' })
  assert.equal((await snapshot(rt, TEAM)).messageCount, 3, '每多一条就多一')
})

// ---------------------------------------------------------------------------
// 8. revision：只认有意义的字段
// ---------------------------------------------------------------------------

describe('revision：内容不变 → 相同；有意义字段变 → 变；展示字段变 → 不变', () => {
  test('Step 1-5：同一份磁盘两次调用 → revision 相同', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    await addTask(root, { id: 'k_00000001', assignee: ALICE })
    const rt = makeRt({ root, agents: idleAgents() })
    const first = await snapshot(rt, TEAM)
    const second = await snapshot(rt, TEAM)
    assert.equal(snapshotRevision(first), snapshotRevision(second))
    assert.match(snapshotRevision(first), /^[0-9a-f]{64}$/, 'sha256 的十六进制')
  })

  test('任务状态变化 → revision 变（客户端的 304 因此会失效，面板才会更新）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    await addTask(root, { id: 'k_00000001', assignee: ALICE })
    const rt = makeRt({ root, agents: idleAgents() })
    const before = snapshotRevision(await snapshot(rt, TEAM))
    await patchTask(root, 'k_00000001', { status: 'claimed' })
    const claimed = snapshotRevision(await snapshot(rt, TEAM))
    assert.notEqual(claimed, before, 'pending → claimed 必须改 revision')
    await patchTask(root, 'k_00000001', { status: 'completed' })
    assert.notEqual(snapshotRevision(await snapshot(rt, TEAM)), claimed, 'claimed → completed 必须改 revision')
  })

  test('活体变化（磁盘一动不动）→ revision 变 —— 否则"派活后 1s 内变工作中"永远到不了面板', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    await materialize(root)
    const agents = idleAgents()
    const rt = makeRt({ root, agents })
    const idle = snapshotRevision(await snapshot(rt, TEAM))
    agents.setStatus(SESSION[ALICE], 'running')
    const working = snapshotRevision(await snapshot(rt, TEAM))
    assert.notEqual(working, idle, '活体是快照的一部分，必须进 revision')
  })

  test('反例：只改了"不参与 revision"的展示字段 → revision **不变**（否则 1 Hz 轮询每次都全量重发）', { timeout: TIMEOUT_MS }, async () => {
    // 判据是"**用户能在面板上看见的**就进清单"（审查 Important-2）。`persona` 与
    // `runtimeSetup` 是配置，面板上不显示 —— 它们进清单只会让 304 白白失效。
    const { root } = await makeTeam()
    await addTask(root, { id: 'k_00000001', assignee: ALICE, subject: '改接口' })
    await mutateTeam(root, TEAM, (team) => {
      team.agents[ALICE].runtimeSetup = { provider: 'x', model: 'y' }
    })
    const rt = makeRt({ root, agents: idleAgents() })
    const before = snapshotRevision(await snapshot(rt, TEAM))

    await mutateTeam(root, TEAM, (team) => {
      team.agents[ALICE].runtimeSetup = { provider: 'p2', model: 'm2' }
      team.agents[ALICE].persona = '换了个人格'
    })
    const after = await snapshot(rt, TEAM)
    assert.equal(after.agents.find((entry) => entry.id === ALICE).persona, '换了个人格', '前提：快照里确实换了人格')
    assert.equal(snapshotRevision(after), before, '配置字段变了，revision 不该变')
  })

  test('反例的反面（审查 Important-2）：改 agent.name / role / spawnError / task.subject → revision **必须**变', { timeout: TIMEOUT_MS }, async () => {
    // 这些是**界面上直接显示的**。漏了它们，用户改了名字或标题，面板会静默停在旧值，
    // 直到别的字段恰好变化才刷新 —— 最难排障的那类"偶发不刷新"。
    const { root } = await makeTeam()
    await addTask(root, { id: 'k_00000001', assignee: ALICE, subject: '改接口' })
    const rt = makeRt({ root, agents: idleAgents() })

    const baseline = snapshotRevision(await snapshot(rt, TEAM))

    await mutateTeam(root, TEAM, (team) => {
      team.agents[ALICE].name = 'Alice（改名）'
    })
    const renamed = await snapshot(rt, TEAM)
    assert.equal(renamed.agents.find((entry) => entry.id === ALICE).name, 'Alice（改名）')
    assert.notEqual(snapshotRevision(renamed), baseline, '改名必须重发')

    const afterName = snapshotRevision(renamed)
    await patchTask(root, 'k_00000001', { subject: '改接口（第二版）' })
    const retitled = await snapshot(rt, TEAM)
    assert.equal(retitled.tasks[0].subject, '改接口（第二版）')
    assert.notEqual(snapshotRevision(retitled), afterName, '改标题必须重发')

    const afterSubject = snapshotRevision(retitled)
    await patchAgent(root, ALICE, { spawnError: '会话起不来：配额' })
    const errored = await snapshot(rt, TEAM)
    assert.notEqual(snapshotRevision(errored), afterSubject, '物化失败必须重发（§7.3 的唯一落点）')
  })

  test('messageCount 与 unread 都在 KEY_FIELDS 里：多一条事件也会让 304 失效', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openDb(root)
    const rt = makeRt({ root, agents: idleAgents(), db })
    const before = snapshotRevision(await snapshot(rt, TEAM))
    await appendEvent(root, TEAM, { t: 1, kind: 'reply' })
    const afterEvent = await snapshot(rt, TEAM)
    assert.equal(afterEvent.messageCount, 1)
    assert.notEqual(snapshotRevision(afterEvent), before, 'messageCount 进 revision')

    const baseline = snapshotRevision(afterEvent)
    await db.createWork({ teamId: TEAM, kind: 'delegation', from: LEAD, to: ALICE, payload: { text: '你在吗' } })
    const afterInbox = await snapshot(rt, TEAM)
    assert.equal(afterInbox.agents.find((entry) => entry.id === ALICE).unread, 1)
    assert.notEqual(snapshotRevision(afterInbox), baseline, 'unread 进 revision')
    db.close()
  })

  test('KEY_FIELDS 是显式清单：revision 不随"快照里有几个字段"漂移', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const rt = makeRt({ root, agents: idleAgents() })
    const snap = await snapshot(rt, TEAM)
    assert.ok(Array.isArray(KEY_FIELDS) && KEY_FIELDS.length > 0)
    // 在快照上**额外**挂一个不在清单里的字段：revision 不受影响。
    const extra = { ...snap, somethingNew: '2026-12-02' }
    assert.equal(snapshotRevision(extra), snapshotRevision(snap))
    // 改一个在清单里的字段：revision 立刻变。
    const renamed = { ...snap, team: { ...snap.team, name: '改了个名' } }
    assert.notEqual(snapshotRevision(renamed), snapshotRevision(snap))
  })

  test('只差 activity 的两份快照，revision 必须不同（Minor-2：这条防线不该藏在别的用例末尾）', { timeout: TIMEOUT_MS }, async () => {
    // 审查 Minor-2：M7（把 `agents[].activity` 移出 KEY_FIELDS）原先只被"未知 status"那条
    // 用例的**最后一行**取消性检查抓到。那条断言与 activity 语义无关，读者清理"看起来无关"
    // 的断言时会把防线删掉。这条用例把它搬到这里，并让 `badge` 与 `currentTask` 保持**完全
    // 相同** —— 于是它只可能因为 `activity` 在清单里而红。
    const { root } = await makeTeam()
    const rt = makeRt({ root, agents: idleAgents() })
    const snap = await snapshot(rt, TEAM)

    const flip = (value) => ({
      ...snap,
      agents: snap.agents.map((entry) => (entry.id === ALICE ? { ...entry, activity: value } : entry)),
    })
    const before = snapshotRevision(flip('unknown'))
    assert.notEqual(snapshotRevision(flip('working')), before, 'unknown → working 必须改 revision')
    assert.notEqual(snapshotRevision(flip('idle')), before, 'unknown → idle 必须改 revision')
    assert.notEqual(snapshotRevision(flip('working')), snapshotRevision(flip('idle')), 'working ≠ idle')
    assert.equal(snapshotRevision(flip('unknown')), snapshotRevision(snap), '（前提：快照自己的 activity 就是 unknown）')
  })

  test('snapshotRevision 对畸形输入不抛错（路由层要能拿它算 ETag）', { timeout: TIMEOUT_MS }, async () => {
    for (const value of [null, undefined, 42, 'x', [], {}]) {
      assert.match(snapshotRevision(value), /^[0-9a-f]{64}$/)
    }
  })
})

// ---------------------------------------------------------------------------
// 9. Agent 徽标：规格 §10.3 的七级短路，**顺序**要钉住
// ---------------------------------------------------------------------------

describe('Agent 徽标：规格 §10.3 按顺序短路，先命中者胜', () => {
  /** 造一个 agentBadge 的输入（`activity` 与名下任务的 state 列表）。 */
  const state = (activity, states, status = 'idle') => ({ activity, status, taskStates: states })

  test('★ P2：被标 blocked / paused → needs-attention（压过其它一切，除了离队）', { timeout: TIMEOUT_MS }, async () => {
    // 用户要知道的不是“哪条活失败了”，而是“这个 Bot 需要我去修东西”。
    // 所以它压过 working / failed / blocked / delivered / pending。
    const blocked = { activity: 'working', status: 'working', taskStates: ['failed'], blocked: { reason: 'need key', at: 1 } }
    assert.equal(agentBadge(blocked), 'needs-attention', '★ blocked 压过工作中与有失败')

    const paused = { activity: 'idle', status: 'idle', taskStates: ['completed'], paused: { reason: 'runaway', at: 1 } }
    assert.equal(agentBadge(paused), 'needs-attention', '★ paused 压过已交付')

    // 但离队仍然压过它：人都不在了，不该叫用户去修他的 key。
    assert.equal(agentBadge({ ...blocked, status: 'removed' }), 'removed', '★ 离队压过 needs-attention')
  })

  test('七个徽标各自单独成立', { timeout: TIMEOUT_MS }, async () => {
    assert.equal(agentBadge(state('working', [])), 'working', '① 活体在跑')
    assert.equal(agentBadge(state('idle', ['failed'])), 'failed', '② 名下有失败')
    assert.equal(agentBadge(state('idle', ['blocked'])), 'blocked', '③ 名下有阻塞')
    assert.equal(agentBadge(state('idle', ['completed', 'completed'])), 'delivered', '④ 有任务且全部完成')
    assert.equal(agentBadge(state('idle', ['open'])), 'pending', '⑤ 有任务但没命中以上')
    assert.equal(agentBadge(state('idle', ['claimed'])), 'pending', '⑤ claimed 也算"有任务"')
    assert.equal(agentBadge(state('idle', [])), 'unassigned', '⑥ 名下没有任务')
    assert.equal(agentBadge(state('idle', [], 'removed')), 'removed', '⑦ 已离队')
  })

  test('短路顺序逐对钉住：高阶徽标压过低阶徽标（尤其是"有失败"压过"已交付"）', { timeout: TIMEOUT_MS }, async () => {
    // ① working 压过一切（除⑦）。
    assert.equal(agentBadge(state('working', ['failed', 'blocked', 'completed'])), 'working')
    assert.equal(agentBadge(state('working', [], 'removed')), 'removed', '⑦ 已离队压过①：离队的人不会被"工作"')
    // ② failed 压过 blocked / delivered / pending。
    assert.equal(agentBadge(state('idle', ['failed', 'blocked', 'completed'])), 'failed')
    assert.equal(agentBadge(state('idle', ['failed', 'completed'])), 'failed', '"有失败"必须压过"已交付"')
    // ③ blocked 压过 delivered / pending。
    assert.equal(agentBadge(state('idle', ['blocked', 'completed'])), 'blocked')
    assert.equal(agentBadge(state('idle', ['blocked', 'open'])), 'blocked')
    // ④ delivered 压过 pending。
    assert.equal(agentBadge(state('idle', ['completed', 'open'])), 'pending', '"全部完成"要求真的全部')
    assert.equal(agentBadge(state('idle', ['completed', 'cancelled'])), 'pending', 'cancelled 不是 completed')
  })

  test('unknown 的 activity 不会被读成 working（没有证据不等于在跑）', { timeout: TIMEOUT_MS }, async () => {
    assert.equal(agentBadge(state('unknown', [])), 'unassigned')
    assert.equal(agentBadge(state('unknown', ['open'])), 'pending')
    assert.equal(agentBadge(state('unknown', ['completed'])), 'delivered')
  })

  test('已离队压过 ①–⑥（规格把它写在最后，这里显式提到最前）', { timeout: TIMEOUT_MS }, async () => {
    // 离队是关于"这个人"的事实，不该被它名下任务的状态改写。
    for (const states of [[], ['open'], ['completed'], ['failed'], ['blocked', 'completed']]) {
      assert.equal(agentBadge(state('idle', states, 'removed')), 'removed', `名下有 ${JSON.stringify(states)} 也必须是离队`)
    }
    assert.equal(agentBadge(state('working', [], 'removed')), 'removed', '连"活体在跑"也不该把离队的人显示成工作中')
  })

  test('agentBadge 的返回值永远在 AGENT_BADGE 里，畸形输入也不抛错', { timeout: TIMEOUT_MS }, async () => {
    assert.deepEqual(
      [...AGENT_BADGE],
      // `needs-attention` **必须**在表里：`agentBadge` 真的会返回它（见上一条用例），
      // 而这条用例断言"返回值永远在表里"。表漏了它，这条就会在一个**最该被看见**的
      // 成员（被标 blocked/paused 的那个）上红。
      ['needs-attention', 'working', 'failed', 'blocked', 'delivered', 'pending', 'unassigned', 'removed'],
    )
    for (const value of [null, undefined, 42, 'x', {}, { activity: 'weird' }, { activity: 'working', taskStates: 'x' }]) {
      assert.ok(AGENT_BADGE.includes(agentBadge(value)), `agentBadge(${JSON.stringify(value)}) 落到了 ${agentBadge(value)}`)
    }
  })

  test('★ P2 链路：名册上被标 blocked / paused → 快照里的 badge 真的是 needs-attention', { timeout: TIMEOUT_MS }, async () => {
    // ⚠️ 这条是**链路**用例，不是判定用例（判定由上面那几条直接喂 `agentBadge` 的钉住）。
    //
    // 曾经的真 bug：`agentBadge` 读 `input.blocked` / `input.paused`，而 `runSnapshot`
    // 调它时**只传了 activity / status / taskStates** —— 于是 `needs-attention` 在真机上
    // 永远不可能亮。判定用例全绿，链路是断的。这类 bug 只有"从入口跑一遍"能抓到。
    const { root } = await makeTeam({
      // 默认夹具只有 Lead + Alice，所以要显式把 Bob 加进来。
      agents: ['Alice', 'Bob'],
      setup: (team) => {
        // Alice 被标记"要用户去修"（凭据问题）；Bob 被标记"模型跑飞了"。
        team.agents[ALICE].blocked = { reason: 'quota', message: '余额不足，请充值', at: 1000 }
        team.agents[BOB].paused = { reason: 'runaway', message: '模型自己循环了', at: 2000 }
      },
    })
    const snap = await snapshot(makeRt({ root, agents: idleAgents() }), TEAM)
    const of = (id) => snap.agents.find((entry) => entry.id === id)

    assert.equal(of(ALICE).badge, 'needs-attention', '★ 快照必须把 blocked 送进 agentBadge')
    assert.equal(of(BOB).badge, 'needs-attention', '★ 快照必须把 paused 送进 agentBadge')

    // 光有徽标不够：面板要说清**为什么要用户处理**，所以两个标记本身也要下发。
    assert.equal(of(ALICE).blocked?.message, '余额不足，请充值', '★ 原因要能被面板显示')
    assert.equal(of(ALICE).paused, null, '没有被 pause 的人这里是 null（不是缺字段）')
    assert.equal(of(BOB).paused?.message, '模型自己循环了')
    assert.equal(of(BOB).blocked, null)
    // 没被标的成员照常走原来的判定。
    assert.equal(of(LEAD).blocked, null)
    assert.notEqual(of(LEAD).badge, 'needs-attention')
  })

  test('★ P2 链路：账本里"投递成立、入模未证实"的信 → 成员上的 needsVerification 条数', { timeout: TIMEOUT_MS }, async () => {
    // ⚠️ 同样是**链路**用例，不是判定用例。`reconcile.js` 早就算出了这个结论，
    // 但它只写了一行日志 —— 面板上什么也看不见。用户看到的只是"我发了，Bot 没回"。
    const { root } = await makeTeam()
    const db = await openDb(root)
    // 两条发给 Alice 的 work：只标 delivered_at、不标 acked_at。
    const first = await db.createWork({ teamId: TEAM, kind: 'delegation', from: LEAD, to: ALICE, payload: { text: '一' } })
    const second = await db.createWork({ teamId: TEAM, kind: 'delegation', from: LEAD, to: ALICE, payload: { text: '二' } })
    // 第三条发给 Lead，也待核实 —— 用来证明不是"全都算在一个人头上"。
    const third = await db.createWork({ teamId: TEAM, kind: 'delegation', from: ALICE, to: LEAD, payload: { text: '三' } })
    for (const workId of [first, second, third]) {
      const rows = db.__inboxRows(workId)
      await db.markInboxDelivered(rows[0].id)
    }
    // 第四条：投递 + 入模都被证实 —— 它**不该**被算成待核实。
    const settled = await db.createWork({ teamId: TEAM, kind: 'delegation', from: LEAD, to: ALICE, payload: { text: '四' } })
    const settledRow = db.__inboxRows(settled)[0]
    await db.markInboxDelivered(settledRow.id)
    await db.ackInbox(settledRow.id)

    const snap = await snapshot(makeRt({ root, agents: idleAgents(), db }), TEAM)
    const of = (id) => snap.agents.find((entry) => entry.id === id)
    assert.equal(of(ALICE).needsVerification, 2, '★ Alice 有 2 条待核实（第 4 条已 acked，不算）')
    assert.equal(of(LEAD).needsVerification, 1, '★ Lead 有 1 条 —— 按成员分开数，不是全队汇总')
    db.close()
  })

  test('账本读不到时 needsVerification 是 null（"不知道"，不是 0）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    // 没给 rt.db：与 unread 同一条降级方向。
    const snap = await snapshot(makeRt({ root, agents: idleAgents() }), TEAM)
    assert.ok(snap.agents.every((agent) => agent.needsVerification === null), '读不到就是 null')
    assert.ok(snap.agents.every((agent) => agent.unread === null), '与 unread 同步降级')

    // 账本有、但 unackedInbox 抛错：同样 null，且**不**把整份快照拖垮。
    const broken = {
      async listOpenWorks() { return [] },
      async pendingInbox() { return [] },
      async unackedInbox() { throw new Error('库被锁住了') },
      close() {},
    }
    const snap2 = await snapshot(makeRt({ root, agents: idleAgents(), db: broken }), TEAM)
    assert.ok(snap2.agents.every((agent) => agent.needsVerification === null), '查询抛错 → null')
    assert.equal(snap2.agents.length, 2, '名册照常返回，不因半边读不到而 500')
  })

  test('快照里的 badge 与手工喂磁盘数据算出来的完全一致（快照没有第二套判定）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam({ agents: ['Alice', 'Bob', 'Carol'] })
    // Alice：一条失败 + 一条完成 → failed（"有失败"压过"已交付"）。
    await addTask(root, { id: 'k_00000001', assignee: ALICE })
    await patchTask(root, 'k_00000001', { status: 'failed' })
    await addTask(root, { id: 'k_00000002', assignee: ALICE })
    await patchTask(root, 'k_00000002', { status: 'completed' })
    // Bob：一条等依赖 → blocked；Carol：全部完成 → delivered；Lead：无任务。
    await addTask(root, { id: 'k_00000004', assignee: CAROL })
    await patchTask(root, 'k_00000004', { status: 'completed' })
    // `__addTask` 拒绝"指向还不存在的依赖"，所以先建 k4、再建指着它的 k3。
    // 让 k3 依赖一条**还在跑**的任务，它才是 blocked（依赖已完成的 pending 是 open）。
    // k5 挂在 Alice 名下：Carol 要"全部完成"，名下就不能再有一条在跑的。
    await addTask(root, { id: 'k_00000005', assignee: ALICE })
    await patchTask(root, 'k_00000005', { status: 'in_progress' })
    await addTask(root, { id: 'k_00000003', assignee: BOB, dependencies: ['k_00000005'] })

    await materialize(root, [ALICE, BOB, CAROL])
    const agents = idleAgents([ALICE, BOB, CAROL])
    agents.setStatus(SESSION[BOB], 'running')
    const snap = await snapshot(makeRt({ root, agents }), TEAM)
    const disk = await onDisk(root)
    const badge = (id) => snap.agents.find((entry) => entry.id === id).badge

    // Bob 在跑 —— ① 压过③。
    assert.equal(badge(BOB), 'working')
    assert.equal(badge(ALICE), 'failed')
    assert.equal(badge(CAROL), 'delivered')
    assert.equal(badge(LEAD), 'unassigned')

    // 逐条与"喂磁盘数据给 agentBadge"对照。
    for (const agent of snap.agents) {
      const owned = Object.values(disk.tasks).filter((task) => task.assignee === agent.id)
      const expected = agentBadge({
        activity: agent.activity,
        status: agent.status,
        taskStates: owned.map((task) => visualState(disk, task)),
      })
      assert.equal(agent.badge, expected, `${agent.id} 的徽标与 agentBadge 不一致`)
    }
  })
})

// ---------------------------------------------------------------------------
// 10. 团队不存在 / 数据坏掉：判别式错误
// ---------------------------------------------------------------------------

describe('错误是判别式的：code / status 都有，消息里有人话', () => {
  const expectError = async (promise, code, status) => {
    await assert.rejects(promise, (error) => {
      assert.equal(error.code, code, `期望 code=${code}，收到 ${error.code}：${error.message}`)
      assert.equal(error.status, status, `期望 HTTP status=${status}，收到 ${error.status}`)
      assert.ok(typeof error.message === 'string' && error.message.length > 0)
      return true
    })
  }

  test('团队文件不存在 → team-not-found / 404', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    await expectError(snapshot(makeRt({ root, agents: idleAgents() }), 't_000000ff'), 'team-not-found', 404)
  })

  test('名册是坏 JSON → broken-json / 409（不是"团队不存在"，也不是 500）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    await writeFile(join(root, 'teams', `${TEAM}.json`), '{"id": "t_0000', 'utf8')
    await expectError(snapshot(makeRt({ root, agents: idleAgents() }), TEAM), 'broken-json', 409)
  })

  test('名册的 schemaVersion 高于本插件 → schema-too-new / 409，并带上版本号', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const disk = JSON.parse(await readFile(join(root, 'teams', `${TEAM}.json`), 'utf8'))
    await writeFile(join(root, 'teams', `${TEAM}.json`), JSON.stringify({ ...disk, schemaVersion: 99 }), 'utf8')
    await assert.rejects(snapshot(makeRt({ root, agents: idleAgents() }), TEAM), (error) => {
      assert.equal(error.code, 'schema-too-new')
      assert.equal(error.status, 409)
      assert.equal(error.schemaVersion, 99, '要让用户看见是哪个版本')
      return true
    })
  })

  test('团队 id 不合法 → unsafe-id / 400（不抛裸 TypeError）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    await expectError(snapshot(makeRt({ root, agents: idleAgents() }), '../etc/passwd'), 'unsafe-id', 400)
  })

  test('rt 缺数据根目录 → no-data-root / 500；rt 本身不是对象 → 也是判别式错误', { timeout: TIMEOUT_MS }, async () => {
    await expectError(snapshot({}, TEAM), 'no-data-root', 500)
    await expectError(snapshot(undefined, TEAM), 'no-data-root', 500)
  })

  test('事件账本读不动（不是不存在）→ events-unreadable / 500 —— 读数不完整就不给快照', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    // 真实运行里"读不动"来自 `state/events.js` 的 `events-unreadable`（权限、句柄被占）。
    // 这里用它的**测试接缝** `rt.readEvents` 原样制造同一个错误，免得去赌某个平台把
    // `events/` 变成文件之后 `readFile` 返回哪个 errno（Windows / POSIX 不一致）。
    const rt = {
      ...makeRt({ root, agents: idleAgents() }),
      readEvents() {
        throw Object.assign(new Error('读不出事件账本：EACCES'), { code: 'events-unreadable' })
      },
    }
    await assert.rejects(snapshot(rt, TEAM), (error) => {
      assert.equal(error.code, 'events-unreadable', `收到 ${error.code}：${error.message}`)
      assert.equal(error.status, 500)
      assert.match(error.message, /事件账本/)
      return true
    })

    // 对照：账本**不存在**不是错误（`readEvents` 返回空账本）。
    const fresh = await snapshot(makeRt({ root, agents: idleAgents() }), TEAM)
    assert.equal(fresh.messageCount, 0)
  })

  test('账本坏了（不是不存在）不该把整份快照拖垮：inbox 标记为 unavailable，名册照常返回', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const db = await openDb(root)
    const broken = {
      async listOpenWorks() {
        throw Object.assign(new Error('库文件被锁住了'), { code: 'database is locked' })
      },
      async pendingInbox() {
        throw new Error('不该被调用')
      },
      close() {},
    }
    const snap = await snapshot(makeRt({ root, agents: idleAgents(), db: broken }), TEAM)
    assert.equal(snap.agents.length, 2, 'Lead + Alice：名册一个都不少')
    assert.equal(snap.inbox, 'unavailable')
    assert.ok(snap.agents.every((agent) => agent.unread === null), '读不到就 null，不编 0')
    db.close()
  })
})

// ---------------------------------------------------------------------------
// 11. 导出面与形状（Task 17 / 23 / 24 依赖的契约）
// ---------------------------------------------------------------------------

test('Snapshot 的完整形状：每个成员的每个字段都在，类型也对', { timeout: TIMEOUT_MS }, async () => {
  const { root } = await makeTeam()
  await materialize(root)
  await addTask(root, { id: 'k_00000001', assignee: ALICE })
  const snap = await snapshot(makeRt({ root, agents: idleAgents() }), TEAM)

  assert.deepEqual(Object.keys(snap).sort(), [
    // `plan` 是 P1 staging（§10.5）加进来的：`team_plan` 摆出分工，用户批了才开跑，
    // 面板的「计划审阅」卡片只画它。没有计划时是 `null`（不是缺字段）。
    // `catalog` 是 2026-12-08 加的：编辑器四组选择器（能力/技能/工具/MCP）的**可选项**
    // 全靠它。它不进 `revision`（装个插件不该让整份快照的 ETag 变掉）。
    'agents', 'bots', 'catalog', 'chat', 'coalesced', 'cycleTaskIds', 'inbox', 'limits', 'messageCount', 'plan', 'schemaVersion', 'tasks', 'team',
  ])
  assert.equal(snap.plan, null, '没有计划时是 null —— 客户端据此不画那张卡')
  // 目录：四组都必须存在（读不到时是空数组 + `unavailable`，不是缺字段）。
  for (const key of ['capabilities', 'tools', 'skills', 'mcpServers']) {
    assert.ok(Array.isArray(snap.catalog[key]), `catalog.${key} 必须是数组`)
  }
  assert.equal(typeof snap.catalog.unavailable, 'object', 'unavailable 要说明哪一类读不到')
  assert.ok(Array.isArray(snap.chat), '★ chat 必须是数组（群聊视图的数据源）')
  assert.ok(Array.isArray(snap.bots), '★ M5：bots 必须是数组（没有 Bot 时是空数组，不是 undefined）')
  assert.deepEqual(Object.keys(snap.limits).sort(), ['maxConcurrentPerBot'], '★ limits 是并发上限的真相源（§5.3）')
  assert.deepEqual(
    Object.keys(snap.team).sort(),
    // `leadId` 是 P1 加的：关系图靠它把 Lead 放在中间，`shell.overlay` 的活动面板也靠它
    // 判断"哪个团队属于这条会话"。没有它，两处都会静默降级（不报错，只是不对）。
    ['halted', 'id', 'leadId', 'name', 'phase'],
  )
  assert.ok(Array.isArray(snap.cycleTaskIds), 'cycleTaskIds 必须是数组（没有环时是空数组）')
  assert.equal(typeof snap.coalesced, 'boolean')

  const agent = snap.agents.find((entry) => entry.id === ALICE)
  for (const key of [
    'id', 'name', 'role', 'isLead', 'status', 'activity', 'badge', 'progress', 'counts',
    'currentTask', 'unread', 'model', 'sessionId', 'persona', 'stopping', 'spawnError',
  ]) {
    assert.ok(Object.hasOwn(agent, key), `成员缺字段 ${key}`)
  }
  assert.equal(typeof agent.progress, 'number')
  assert.equal(typeof agent.isLead, 'boolean')

  const task = snap.tasks[0]
  for (const key of ['id', 'subject', 'status', 'state', 'badge', 'assignee', 'dependencies', 'depth', 'inCycle']) {
    assert.ok(Object.hasOwn(task, key), `任务缺字段 ${key}`)
  }
  assert.equal(typeof task.inCycle, 'boolean', 'inCycle 必须是布尔（审查 Important-1）')
})

test('快照**不写盘**：没给 rt.db 时不会去建 work.sqlite，只降级成 unread:null', { timeout: TIMEOUT_MS }, async () => {
  // 审查 Minor-6：早期实现在缺 `rt.db` 时会 `openDb(root)`，那会在一次只读 HTTP GET 里
  // 创建目录与建表语句 —— 与"快照不写盘"自相矛盾。现在改为降级。
  const { root } = await makeTeam()
  const before = await readdir(root, { recursive: true })
  const snap = await snapshot(makeRt({ root, agents: idleAgents() }), TEAM)
  const after = await readdir(root, { recursive: true })

  assert.deepEqual(after.sort(), before.sort(), '快照一个文件都不该创建')
  assert.equal(snap.inbox, 'unavailable', '没有账本 → 这一半不可用')
  assert.ok(snap.agents.every((agent) => agent.unread === null), '不知道就是 null，不编 0')
})

test('排序稳定：agents 按 id 升序、tasks 按 id 升序（与磁盘键序无关）', { timeout: TIMEOUT_MS }, async () => {
  const { root } = await makeTeam({ agents: ['Carol', 'Alice', 'Bob'] })
  for (const id of ['k_00000003', 'k_00000001', 'k_00000002']) await addTask(root, { id })
  const snap = await snapshot(makeRt({ root, agents: idleAgents() }), TEAM)
  const ids = (list) => list.map((entry) => entry.id)
  assert.deepEqual(ids(snap.agents), [...ids(snap.agents)].sort())
  assert.deepEqual(ids(snap.tasks), ['k_00000001', 'k_00000002', 'k_00000003'])
})

test('JSON 可序列化（路由层直接 JSON.stringify）、且不就地改磁盘读回来的对象', { timeout: TIMEOUT_MS }, async () => {
  const { root } = await makeTeam()
  await addTask(root, { id: 'k_00000001', assignee: ALICE })
  const rt = makeRt({ root, agents: idleAgents() })
  const snap = await snapshot(rt, TEAM)
  assert.doesNotThrow(() => JSON.stringify(snap))
  // 再调一次：结果与第一次逐字节一致（没有随机数、没有读取顺序依赖）。
  const again = await snapshot(rt, TEAM)
  assert.equal(JSON.stringify(again), JSON.stringify(snap))
})

test('rt 的两种装配形态都认：root 字符串或 dataRoot()；db 对象或返回它的函数', { timeout: TIMEOUT_MS }, async () => {
  const { root } = await makeTeam()
  const db = await openDb(root)
  await db.createWork({ teamId: TEAM, kind: 'delegation', from: LEAD, to: ALICE, payload: { text: '你好' } })

  const asRoot = await snapshot({ root, get: () => undefined, db }, TEAM)
  const asFunction = await snapshot({ dataRoot: async () => root, get: () => undefined, db: async () => db }, TEAM)
  assert.equal(asRoot.agents.find((entry) => entry.id === ALICE).unread, 1)
  assert.deepEqual(
    asFunction.agents.map((entry) => [entry.id, entry.unread]),
    asRoot.agents.map((entry) => [entry.id, entry.unread]),
    '两种装配形态给出的快照必须一致',
  )
  // 传进来的账本归调用方所有：快照**不**关它（否则下一次调用会撞上 "database is not open"）。
  const after = await snapshot({ root, get: () => undefined, db }, TEAM)
  assert.equal(after.inbox, 'ok', '传入的 db 不能被快照关掉')
  db.close()
})

test('revision 对"提内容"的反应边界：description 变了 revision 不变，任务 id 集合变了必须变', { timeout: TIMEOUT_MS }, async () => {
  // `tasks[].description` 不在 KEY_FIELDS 里（它是详情，不是列表），而 `tasks[].id` 在 ——
  // 这条把"提内容"与"换一组任务"的区别钉成可执行的事实。
  //
  // ⚠️ `tasks[].subject` 现在**在**清单里（审查 Important-2）：它在列表上直接显示。
  const { root } = await makeTeam()
  await addTask(root, { id: 'k_00000001', subject: '改接口', description: '一' })
  const rt = makeRt({ root, agents: idleAgents() })
  const before = snapshotRevision(await snapshot(rt, TEAM))
  await patchTask(root, 'k_00000001', { description: '一'.repeat(500) })
  assert.equal(snapshotRevision(await snapshot(rt, TEAM)), before, '只是把描述写长了：列表上看见的东西没变')

  await addTask(root, { id: 'k_00000002' })
  assert.notEqual(snapshotRevision(await snapshot(rt, TEAM)), before, '多了一条任务：必须重发')
})

test('性能：快照的代价由事件账本的大小决定（1 Hz 轮询会整读它）—— 这里钉住"确实读了"和"有界"', { timeout: TIMEOUT_MS }, async () => {
  // 规格 §10.4 的轮询是 1 Hz。`readEvents` 是整读的（Task 5 实测膝点 ~100k 事件 / 58MB /
  // 285ms），而 `messageCount` 只有整读才数得对。这条用例**不**测绝对耗时（机器会变），
  // 只测两件与机器无关的事：
  //
  // 1. 账本追加之后 `messageCount` 立刻变 —— 证明每次都真的读了它，而不是缓存了一个旧值；
  // 2. 几百条事件的账本上仍能在 5 秒预算内跑完（本机实测 ~5ms/次；10 万条 / 49MB 时
  //    ~101ms/次，见报告"性能"一节）。
  const { root } = await makeTeam()
  const rt = makeRt({ root, agents: idleAgents() })
  assert.equal((await snapshot(rt, TEAM)).messageCount, 0)
  for (let index = 0; index < 200; index += 1) await appendEvent(root, TEAM, { t: index, kind: 'reply', text: 'x' })
  assert.equal((await snapshot(rt, TEAM)).messageCount, 200, '追加之后必须立刻看得见')
  const started = process.hrtime.bigint()
  for (let index = 0; index < 10; index += 1) await snapshot(rt, TEAM)
  const perCallMs = Number(process.hrtime.bigint() - started) / 1e6 / 10
  assert.ok(perCallMs < 1000, `10 次快照每次 ${perCallMs.toFixed(1)}ms，超过 1 Hz 轮询能容忍的量级`)
})

// ---------------------------------------------------------------------------
// 12. 环：端到端（经 snapshot() 入口）+ 挂钟预算（审查 I-3 / Minor-5）
// ---------------------------------------------------------------------------
//
// 这 4 条是审查 I-3 要求的"具名用例"：M-R1（取消缩点）与 M-R2（只认自环）在旧实现上
// **没有具名用例失败**，整文件以 `'test failed'` 收场（其中一处 `OnFatalError`、退出码 1）。
//
// 为什么必须带**挂钟预算**：`taskDepths` 是**同步**计算，`node --test` 的 `{timeout}` 管不到
// 它（超时只取消异步上下文）。一个死循环会让整个文件挂死，而不是让某条用例红。`Date.now()`
// 管得到 —— 只要函数返回，它就一定能被断言。

/** 一条环端到端用例的挂钟预算（毫秒）。正常实现是 1–3ms，宽 300 倍留给慢机器。 */
const CYCLES_BUDGET_MS = 1000

/**
 * 把一个真实团队改出一条环：k1 → k2 → k3 → k1（走 `mutateTeam`，所以是真落盘的环）。
 * @param {string} root - 数据根目录。
 * @returns {Promise<void>}
 */
async function makeThreeCycle(root) {
  await addTask(root, { id: 'k_00000001', subject: '一' })
  await addTask(root, { id: 'k_00000002', subject: '二', dependencies: ['k_00000001'] })
  await addTask(root, { id: 'k_00000003', subject: '三', dependencies: ['k_00000002'] })
  await patchTask(root, 'k_00000001', { dependencies: ['k_00000003'] })
}

test('环（端到端）：snapshot() 返回，环上任务 inCycle=true 且 depth=0，cycleTaskIds 报出它们', { timeout: TIMEOUT_MS }, async () => {
  const { root } = await makeTeam()
  await makeThreeCycle(root)
  // 再加一条挂在环外的任务 + 一条普通根任务：证明"环上的 0"与"根任务的 0"能被分开。
  await addTask(root, { id: 'k_00000004', subject: '环外', dependencies: ['k_00000003'] })
  await addTask(root, { id: 'k_00000005', subject: '根' })

  const started = Date.now()
  const snap = await snapshot(makeRt({ root, agents: idleAgents() }), TEAM)
  const elapsed = Date.now() - started
  assert.ok(elapsed < CYCLES_BUDGET_MS, `带环的团队 ${elapsed}ms，超过 ${CYCLES_BUDGET_MS}ms 预算`)

  const byId = Object.fromEntries(snap.tasks.map((task) => [task.id, task]))
  assert.deepEqual(snap.cycleTaskIds, ['k_00000001', 'k_00000002', 'k_00000003'])
  for (const id of snap.cycleTaskIds) {
    assert.equal(byId[id].inCycle, true, `${id} 应当 inCycle`)
    assert.equal(byId[id].depth, 0, `${id} 在环上，深度 0`)
  }
  assert.equal(byId['k_00000004'].inCycle, false, '环外侧不在环上')
  assert.equal(byId['k_00000004'].depth, 1, '挂在环后面的任务落在第 1 列（不与环挤在第 0 列）')
  assert.equal(byId['k_00000005'].inCycle, false, '普通根任务不在环上')
  assert.equal(byId['k_00000005'].depth, 0)
  // 关键区别：两条 depth 都是 0，但 `inCycle` 一个 true 一个 false —— 这正是 Important-1。
  assert.equal(byId['k_00000001'].depth, byId['k_00000005'].depth)
  assert.notEqual(byId['k_00000001'].inCycle, byId['k_00000005'].inCycle)
})

test('环（端到端）：全是根任务的正常团队 → cycleTaskIds 为空（"depth 全 0" 不等于"有环"）', { timeout: TIMEOUT_MS }, async () => {
  // 这条钉住审查 Important-1 指出的错误判据："depth 全为 0 就降级"在 5 个根任务的团队上
  // 也成立。正确的判据是 `cycleTaskIds.length > 0`。
  const { root } = await makeTeam()
  for (const id of ['k_00000001', 'k_00000002', 'k_00000003']) await addTask(root, { id })
  const started = Date.now()
  const snap = await snapshot(makeRt({ root, agents: idleAgents() }), TEAM)
  assert.ok(Date.now() - started < CYCLES_BUDGET_MS)
  assert.deepEqual(snap.cycleTaskIds, [], '没有环 → 空数组')
  assert.ok(snap.tasks.every((task) => task.inCycle === false))
  assert.ok(snap.tasks.every((task) => task.depth === 0), '（前提：所有 depth 都是 0）')
})

test('环（端到端）：自环也报 inCycle（`dependencies` 指向自己）', { timeout: TIMEOUT_MS }, async () => {
  const { root } = await makeTeam()
  await addTask(root, { id: 'k_00000001' })
  await patchTask(root, 'k_00000001', { dependencies: ['k_00000001'] })
  const started = Date.now()
  const snap = await snapshot(makeRt({ root, agents: idleAgents() }), TEAM)
  assert.ok(Date.now() - started < CYCLES_BUDGET_MS)
  assert.deepEqual(snap.cycleTaskIds, ['k_00000001'])
  assert.equal(snap.tasks[0].inCycle, true)
  assert.equal(snap.tasks[0].depth, 0)
  assert.equal(snap.tasks[0].state, 'blocked')
})

// 全长写 500 个任务文件、再读一遍；`node --test` 会并发跑多个测试文件，磁盘被抢时
// 5 秒的用例超时会被误报成"环算不完"（预算断言在内层，仍然有效）。
test('环（端到端）：500 条任务的大环 + 长尾，snapshot() 在预算内返回且环全部标出', { timeout: 60_000 }, async () => {
  // 审查报告里"整文件崩"的那类数据（大环）。这里从**入口**跑一遍，并用挂钟预算断言它
  // 一定返回 —— 超时机制管不到同步循环，只有这条断言管得到。
  const { root } = await makeTeam()
  const ids = []
  for (let index = 0; index < 500; index += 1) {
    const id = `k_${String(index + 1).padStart(8, '0')}`
    ids.push(id)
    await addTask(root, { id })
  }
  // 一次性把 500 条接成一个大环（走一次 mutateTeam，比 500 次快）。
  await mutateTeam(root, TEAM, (team) => {
    for (let index = 0; index < ids.length; index += 1) {
      team.tasks[ids[index]].dependencies = [ids[(index + 1) % ids.length]]
    }
  })
  const started = Date.now()
  const snap = await snapshot(makeRt({ root, agents: idleAgents() }), TEAM)
  const elapsed = Date.now() - started
  assert.ok(elapsed < CYCLES_BUDGET_MS, `500 节点环 ${elapsed}ms，超过 ${CYCLES_BUDGET_MS}ms 预算`)
  assert.equal(snap.cycleTaskIds.length, 500, '环上每一条都要标出来')
  assert.ok(snap.tasks.every((task) => task.inCycle === true && task.depth === 0))
})

test('环（端到端）：环的识别与磁盘键序无关（同一份数据两次读，cycleTaskIds 相同）', { timeout: TIMEOUT_MS }, async () => {
  const { root } = await makeTeam()
  await makeThreeCycle(root)
  const rt = makeRt({ root, agents: idleAgents() })
  const first = await snapshot(rt, TEAM)
  const second = await snapshot(rt, TEAM)
  assert.deepEqual(second.cycleTaskIds, first.cycleTaskIds)
  assert.equal(
    JSON.stringify(second.tasks.map((task) => [task.id, task.depth, task.inCycle])),
    JSON.stringify(first.tasks.map((task) => [task.id, task.depth, task.inCycle])),
  )
})

test('环的判定被写坏时（取消缩点 / 只认自环），坏数据只会得到降级结果，不会挂起', { timeout: TIMEOUT_MS }, async () => {
  // 这条**不**测"环判得对"（那是 Tarjan 的事，由上面的用例钉住）。它测的是审查 I-3
  // 真正要的那件事：**遍历本身**不依赖环判据。用 taskGraph 直接喂一份"取消缩点"会算成
  // 很深的数据（1000 节点环），断言它在预算内返回、且每个深度都是有限自然数。
  const id = (n) => `k_${String(n).padStart(8, "0")}`
  const ring = {}
  for (let index = 0; index < 1000; index += 1) {
    ring[id(index)] = { id: id(index), dependencies: [id((index + 1) % 1000)] }
  }
  const started = Date.now()
  const graph = taskGraph(ring)
  const elapsed = Date.now() - started
  assert.ok(elapsed < CYCLES_BUDGET_MS, `1000 节点环 ${elapsed}ms，超过预算`)
  assert.equal(Object.keys(graph.depths).length, 1000, '一个都不能少（不能因为坏数据而丢）')
  for (const [taskId, depth] of Object.entries(graph.depths)) {
    assert.ok(Number.isInteger(depth) && depth >= 0 && depth <= DEPTH_CAP, `${taskId} 的 depth=${depth} 不合法`)
  }
})

// ---------------------------------------------------------------------------
// 13. 在途去重（审查 Minor-3）
// ---------------------------------------------------------------------------

test('1100 条任务的**稠密**环：边预算兜底 —— 仍然返回、仍然完整，绝不挂起', { timeout: TIMEOUT_MS }, async () => {
  // 这条钉的是**第二层**防线（边预算）。第 1 层（入栈标记）在这里也起作用，但一个稠密图
  // （每条任务依赖后面 6 条）会让"展开的边数"逼近预算，是唯一能在不挂起的前提下验证
  // 预算存在的形状。判据：必须返回、每个任务的 depth 都有限、不丢数据。
  const id = (n) => `k_${String(n).padStart(8, "0")}`
  const dense = {}
  const size = 1100
  for (let index = 0; index < size; index += 1) {
    const dependencies = []
    for (let step = 1; step <= 6; step += 1) dependencies.push(id((index + step) % size))
    dense[id(index)] = { id: id(index), dependencies }
  }
  const started = Date.now()
  const graph = taskGraph(dense)
  const elapsed = Date.now() - started
  assert.ok(elapsed < CYCLES_BUDGET_MS, `稠密环 ${elapsed}ms，超过预算`)
  assert.equal(Object.keys(graph.depths).length, size, '一个任务都不许丢')
  for (const [taskId, depth] of Object.entries(graph.depths)) {
    assert.ok(Number.isInteger(depth) && depth >= 0, `${taskId} 的 depth=${depth} 不是自然数`)
  }
})

test('同一 rt 上的并发快照共享一次计算：只有一份 coalesced=false，其余 coalesced=true', { timeout: TIMEOUT_MS }, async () => {
  // 两个浏览器标签页各 1Hz 时，第二次请求会撞上第一次正在跑的那一次。没有这一层，
  // 100k 事件的团队会被跑两份 80ms 全读（审查 probe3：每次 ≈9MB 瞬时对象）。
  const { root } = await makeTeam()
  let reads = 0
  const rt = {
    ...makeRt({ root, agents: idleAgents() }),
    readEvents() {
      reads += 1
      return []
    },
  }
  const [a, b, c] = await Promise.all([snapshot(rt, TEAM), snapshot(rt, TEAM), snapshot(rt, TEAM)])
  assert.equal(reads, 1, '并发三次只读一次账本')
  assert.equal([a, b, c].filter((snap) => snap.coalesced === true).length, 2, '两份是共享来的')
  assert.equal([a, b, c].filter((snap) => snap.coalesced === false).length, 1, '一份是真正算的')
  // 三份内容一致（`coalesced` 是唯一的差别，它本身就是在说"这一份是不是共享来的"），
  // 但**不是同一个对象**（调用方可能各自改它）。
  const withoutFlag = (snap) => JSON.stringify({ ...snap, coalesced: undefined })
  assert.equal(withoutFlag(a), withoutFlag(b))
  assert.equal(withoutFlag(a), withoutFlag(c))
  assert.notEqual(a, b)
  assert.notEqual(a.agents, b.agents)

  // 串行调用不共享（在途共享只看"同时在跑"，不引入时间窗口 —— 否则 A-3 会被缓存吃掉）。
  const d = await snapshot(rt, TEAM)
  assert.equal(d.coalesced, false, '前一次已经完成，这一次重新算')
  assert.equal(reads, 2, '串行两次读两次账本（没有缓存窗口）')

  // 失败的那一次不能把后续调用一起拖下水。
  const failing = {
    ...makeRt({ root, agents: idleAgents() }),
    readEvents() {
      throw Object.assign(new Error('boom'), { code: 'events-unreadable' })
    },
  }
  await assert.rejects(Promise.all([snapshot(failing, TEAM), snapshot(failing, TEAM)]))
  const recovered = await snapshot(makeRt({ root, agents: idleAgents() }), TEAM)
  assert.equal(recovered.coalesced, false, '一次失败之后在途表必须被清掉')
})
// ===========================================================================
// M3：并发读数（服务端算，客户端不自己推）
// ===========================================================================

describe('M3 并发读数：busyCount / maxConcurrentTasks / queuedCount', () => {
  test('★ pending 不占名额，claimed 与 in_progress 才算', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam({
      setup: (team) => {
        // Alice 名下：1 条 in_progress + 1 条 claimed + 2 条 pending
        __addTask(team, { id: 'k_00000001', subject: '在跑', assignee: ALICE })
        team.tasks.k_00000001.status = 'in_progress'
        __addTask(team, { id: 'k_00000002', subject: '投递中', assignee: ALICE })
        team.tasks.k_00000002.status = 'claimed'
        __addTask(team, { id: 'k_00000003', subject: '排队一', assignee: ALICE })
        __addTask(team, { id: 'k_00000004', subject: '排队二', assignee: ALICE })
      },
    })
    const snap = await snapshot(makeRt({ root, agents: idleAgents() }), TEAM)
    const alice = snap.agents.find((agent) => agent.id === ALICE)
    assert.equal(alice.busyCount, 2, '★ pending 不算：它还没建会话')
    assert.equal(alice.queuedCount, 2)
    assert.equal(alice.maxConcurrentTasks, 4, '缺省并发上限 4')
  })

  test('没有任务时三个读数都是 0 / 4', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const snap = await snapshot(makeRt({ root, agents: idleAgents() }), TEAM)
    const alice = snap.agents.find((agent) => agent.id === ALICE)
    assert.equal(alice.busyCount, 0)
    assert.equal(alice.queuedCount, 0)
    assert.equal(alice.maxConcurrentTasks, 4)
  })

  test('名册上的非法 maxConcurrentTasks 回落到 4（服务端兜底，不把坏值传给面板）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam({
      setup: (team) => { team.agents[ALICE].maxConcurrentTasks = 0 },
    })
    const snap = await snapshot(makeRt({ root, agents: idleAgents() }), TEAM)
    assert.equal(snap.agents.find((agent) => agent.id === ALICE).maxConcurrentTasks, 4)
  })
})
// ===========================================================================
// M5：快照的 bots 段（面板"先列 Bot"的数据源）
// ===========================================================================

describe('M5 bots ：面板读它来决定显示哪一组视图', () => {
  test('没有 Bot 时是空数组（空态，不是错误）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const snap = await snapshot(makeRt({ root, agents: idleAgents() }), TEAM)
    assert.deepEqual(snap.bots, [])
  })

  test('★ 有 Bot 时按名字对齐到成员的并发读数', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam({
      setup: (team) => {
        __addTask(team, { id: 'k_00000001', subject: '在跑', assignee: ALICE })
        team.tasks.k_00000001.status = 'in_progress'
      },
    })
    const rt = makeRt({ root, agents: idleAgents() })
    // 装配层的同步读法：`botsSnapshot()`
    rt.botsSnapshot = () => ({
      bots: [{ id: 'b_00000002', name: 'Alice', role: '前端', persona: '你是 Alice。', isDefault: false }],
    })
    const snap = await snapshot(rt, TEAM)
    assert.equal(snap.bots.length, 1)
    const bot = snap.bots[0]
    assert.equal(bot.name, 'Alice')
    assert.equal(bot.busyCount, 1, '按名字对齐到成员在跑的任务数')
    assert.equal(bot.maxConcurrentTasks, 4)
    assert.equal(bot.isDefault, false)
    // ★ 2026-12-05：`activeTasks` / `queuedTasks` 是客户端真正读的字段
    //   （`bot-first.js` 的 `botReadout`）。以前服务端只给 `busyCount`，两套名字对不上，
    //   面板的「N/M 在跑」一直是前端自己数出来的。
    assert.equal(bot.activeTasks, bot.busyCount, '★ 同一个数字的两个名字')
    assert.equal(bot.queuedTasks, bot.queuedCount)
  })

  test('★ 每个 Bot 带上**它自己的**任务（前端 BotPanel 读 `selected.tasks`）', { timeout: TIMEOUT_MS }, async () => {
    // 真机踩到的：`botsOf()` 从来不附 `tasks`，而 `BotPanel` 里有一行
    //   const tasks = Array.isArray(selected?.tasks) ? selected.tasks : []
    // 于是它**永远拿到空数组** —— "一个 Bot 多条任务"这个 M5 的核心展示，
    // 在真机上从来没出现过（面板永远写"还没有任务"）。
    //
    // 这条用例钉住两件事：① 有 tasks 字段；② 里面**只有这个 Bot 的**任务，
    // 不是全团队的任务（否则两个 Bot 会互相看到对方的活）。
    const { root } = await makeTeam({
      setup: (team) => {
        __addTask(team, { id: 'k_00000011', subject: 'Alice 的活', assignee: ALICE })
        team.tasks.k_00000011.status = 'in_progress'
        __addTask(team, { id: 'k_00000012', subject: 'Alice 排队的活', assignee: ALICE })
        __addTask(team, { id: 'k_00000013', subject: 'Lead 的活', assignee: LEAD })
      },
    })
    const rt = makeRt({ root, agents: idleAgents() })
    rt.botsSnapshot = () => ({
      bots: [
        { id: 'b_00000002', name: 'Alice', isDefault: false },
        { id: 'b_00000001', name: 'Lead', isDefault: true },
      ],
    })
    const snap = await snapshot(rt, TEAM)
    const alice = snap.bots.find((bot) => bot.name === 'Alice')
    const lead = snap.bots.find((bot) => bot.name === 'Lead')
    assert.ok(Array.isArray(alice.tasks), '★ 必须有 tasks 数组（否则前端恒为空）')
    const aliceIds = alice.tasks.map((task) => task.id).sort()
    assert.deepEqual(aliceIds, ['k_00000011', 'k_00000012'], '只含 Alice 的任务')
    assert.deepEqual(lead.tasks.map((task) => task.id), ['k_00000013'], 'Lead 只看到自己的')
    // 任务行要够前端画：标题 + 状态（`taskLayout` 与任务行都读这两个）
    const running = alice.tasks.find((task) => task.id === 'k_00000011')
    assert.equal(running.subject, 'Alice 的活')
    assert.equal(running.status, 'in_progress')
  })

  test('对不上名字的 Bot 读数为 0（不猜）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const rt = makeRt({ root, agents: idleAgents() })
    rt.botsSnapshot = () => ({ bots: [{ id: 'b_ffffffff', name: 'Nobody', isDefault: false }] })
    const snap = await snapshot(rt, TEAM)
    assert.equal(snap.bots[0].busyCount, 0)
  })

  test('只给异步 listBots 时这一轮不带 bots（不给 1Hz 轮询加 IO）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const rt = makeRt({ root, agents: idleAgents() })
    rt.listBots = async () => ({ bots: [{ id: 'b_1', name: 'Alice' }] })
    const snap = await snapshot(rt, TEAM)
    assert.deepEqual(snap.bots, [])
  })
})

// ---------------------------------------------------------------------------
// limits：并发上限的**唯一**真相源（设计 §5.3 / §5.1）
// ---------------------------------------------------------------------------

describe('快照下发并发上限 limits', () => {
  test('★ 快照带 limits.maxConcurrentPerBot，值与后端常量一致', { timeout: TIMEOUT_MS }, async () => {
    // 为什么这条必须有：§5.1 说"前端不硬编码，从快照读 limits"，§5.3 说"默认值改了只需要改一处"。
    // 而实际实现里 `lib/snapshot.js` 从来没给过这个字段 —— 客户端只能吃自己的 FALLBACK_LIMITS，
    // 于是"改一处"变成"改两处还得记得改第二处"，而且没人会发现。这条用例把那份契约钉死。
    const { root } = await makeTeam()
    const rt = makeRt({ root, agents: idleAgents() })
    const snap = await snapshot(rt, TEAM)
    assert.ok(snap.limits !== undefined && snap.limits !== null, '快照要有 limits')
    const limits = snap.limits.maxConcurrentPerBot
    assert.deepEqual(limits, { default: 4, min: 1, max: 16 })
  })

  test('limits 与 `maxConcurrentTasksOf` 用的是同一组常量（不是另抄一份数字）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const rt = makeRt({ root, agents: idleAgents() })
    const snap = await snapshot(rt, TEAM)
    const limits = snap.limits.maxConcurrentPerBot
    assert.equal(limits.default, DEFAULT_MAX_CONCURRENT, 'default 直接来自 store 的常量')
    assert.equal(limits.max, HARD_CAP_CONCURRENT, 'max 直接来自 store 的常量')
    assert.equal(limits.min, 1, '下限 1：0 条任务的 Bot 没有意义')
  })
})

// ---------------------------------------------------------------------------
// 面板「Bot 管理 / 预览」要读的字段必须由服务端给出（真机渲染发现的"永远显示（无）"）
// ---------------------------------------------------------------------------

describe('★ 快照 bots：面板真正读的字段都在', () => {
  test('instructions / model / im / teamIds / foregroundSessionId 都要有值', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam()
    const rt = makeRt({ root, agents: idleAgents() })
    rt.botsSnapshot = () => ({
      bots: [{
        id: 'b_00000001',
        name: 'Lead',
        role: '队长',
        persona: '你是队长。',
        instructions: '回答简短。',
        isDefault: true,
        model: { provider: 'deepseek', model: 'chat' },
        im: { channel: 'wechat' },
        teamIds: ['t_00000001'],
        foregroundSessionId: 'agent-team-x',
        maxConcurrentTasks: 4,
      }],
    })
    const snap = await snapshot(rt, TEAM)
    const bot = snap.bots[0]
    assert.equal(bot.instructions, '回答简短。', '面板预览的「工作说明」读它')
    assert.equal(bot.model, 'deepseek/chat', '面板预览的「模型」读它')
    assert.deepEqual(bot.im, { channel: 'wechat' })
    assert.deepEqual(bot.teamIds, ['t_00000001'])
    assert.equal(bot.foregroundSessionId, 'agent-team-x')
  })

  test('★ Bot 名下每条任务都带 sessionId（以前一条都没有，全显示"尚未分配会话"）', { timeout: TIMEOUT_MS }, async () => {
    const { root } = await makeTeam({
      setup: (team) => {
        const added = __addTask(team, { id: 'k_00000021', subject: '在跑的活', assignee: ALICE })
        assert.equal(added.ok, true)
        team.tasks.k_00000021.status = 'in_progress'
        team.tasks.k_00000021.sessionId = 'agent-team-task-1'
        const queued = __addTask(team, { id: 'k_00000022', subject: '排队的活', assignee: ALICE })
        assert.equal(queued.ok, true)
      },
    })
    const rt = makeRt({ root, agents: idleAgents() })
    rt.botsSnapshot = () => ({ bots: [{ id: 'b_00000002', name: 'Alice', isDefault: false }] })
    const snap = await snapshot(rt, TEAM)
    const tasks = snap.bots[0].tasks
    assert.equal(tasks.find((task) => task.id === 'k_00000021')?.sessionId, 'agent-team-task-1', '★ 正在跑的任务要给出会话 id')
    assert.equal(tasks.find((task) => task.id === 'k_00000022')?.sessionId, null, '还没派的任务是 null，不是缺字段')
  })
})
