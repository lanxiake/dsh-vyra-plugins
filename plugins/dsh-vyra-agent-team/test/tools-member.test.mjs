/**
 * 成员工具的测试（规格 §9.1；任务书 Task 20 Step 1）。
 *
 * ## 这个文件要钉住的五件事（任务书原文）
 *
 * 1. `attempt_id` 不匹配 → 拒绝，message 含 `stale`。
 * 2. `status` 非法转移 → 拒绝（`claimed` 直达 `completed`）。
 * 3. `team_post` 走 `group.postToGroup`，零回声。
 * 4. `team_post({ pass: true })` 不写 group 事件。
 * 5. `team_ask` 产生子 work，且 `from` 是提问者。
 *
 * 任务书之外、本文件额外钉住的：
 *
 * - **终态不可变但可追加证据**（`[AT]` 的 `update_task` 语义）：终态任务 `status` 改不动，
 *   但 `note` 仍然写得进去，并落成一条 `evidence`（可追溯）。
 * - **同一成员同刻最多一条未结算 work**（Task 14 §2.4 不变量 ②）：`team_ask` 在目标忙时**只建
 *   任务、不建 work**，并把这一点在返回值里说清楚。
 * - **迟到错误不许改写任何人**（`[AT]` `classifyMemberFailure` 的三条件）：一个已经过期的
 *   `attempt_id` 带来的 `failed`，不许把任务写坏、不许把别人（或自己）的状态改成失败。
 *
 * ## 纪律
 *
 * 每条用例 `{ timeout: 5000 }`；驱动的全部是**真实导出**（`memberTools(rt)` + 假 `agentCtx`
 * 收集 + 真调 `definition.execute`）；名册/账本/群通道都是**真**的，只有宿主那半边是替身。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { memberTools, MEMBER_TOOL_CODE } from '../lib/tools/member.js'
import { PASS_TOKEN } from '../lib/group.js'
import { postToGroup } from '../lib/group.js'
import { createScheduler } from '../lib/scheduler.js'
import { readEventsDetailed } from '../lib/state/events.js'
import { openDb } from '../lib/state/db.js'
import { acquire } from '../lib/state/lock.js'
import { __addAgent, __addTask, emptyTeam, mutateTeam, readTeam, writeTeam } from '../lib/state/team.js'

const TIMEOUT_MS = 5000

// ---------------------------------------------------------------------------
// 固定 id
// ---------------------------------------------------------------------------

const TEAM = 't_00000001'
const LEAD = 'a_00000001'
const ALICE = 'a_00000002'
const BOB = 'a_00000003'

const SESSION = {
  [LEAD]: 's_lead_00000001',
  [ALICE]: 's_alice_0000001',
  [BOB]: 's_bob_000000000',
}

const BY_NAME = { Lead: LEAD, Alice: ALICE, Bob: BOB }

// ---------------------------------------------------------------------------
// 临时目录
// ---------------------------------------------------------------------------

const dirs = []

async function tempRoot() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vyra-agent-team-tools-member-'))
  dirs.push(dir)
  return dir
}

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

// ---------------------------------------------------------------------------
// 夹具
// ---------------------------------------------------------------------------

/**
 * 一个**会话都建好**的团队（成员工具的每一条路都要"我是谁"）。
 *
 * @param {{ setup?: (team: object) => void }} [options]
 * @returns {Promise<{ root: string, db: object }>}
 */
async function makeTeam({ setup } = {}) {
  const root = await tempRoot()
  const held = await acquire(root, { jitter: 0 })
  assert.equal(held.readOnly, false, '测试前置条件：本进程应拿到写权')

  const team = emptyTeam({ id: TEAM, name: '重构前端', leadId: LEAD, workspaceId: 'ws_x', createdAt: 1_733_011_200_000 })
  team.phase = 'running'
  assert.equal(__addAgent(team, { id: LEAD, name: 'Lead', role: '队长', isLead: true, persona: '你是队长。' }).ok, true)
  for (const name of ['Alice', 'Bob']) {
    const added = __addAgent(team, { id: BY_NAME[name], name, persona: `你是${name}。`, capabilities: ['files'] })
    assert.equal(added.ok, true, `__addAgent(${name}) 失败：${JSON.stringify(added)}`)
  }
  for (const id of [LEAD, ALICE, BOB]) team.agents[id].sessionId = SESSION[id]
  if (typeof setup === 'function') setup(team)
  await writeTeam(root, TEAM, team)
  const db = await openDb(root)
  return { root, db }
}

/** 会话 → 成员 的索引（`rt.locate` 的契约形状）。 */
function sessionIndex(root) {
  return async (sessionId) => {
    const team = await readTeam(root, TEAM).catch(() => null)
    if (team === null) return null
    for (const record of Object.values(team.agents ?? {})) {
      if (record?.sessionId === sessionId) return { teamId: team.id, agentId: record.id, isLead: record.id === team.leadId }
    }
    return null
  }
}

/** 宿主的 `agents` 替身（形状照 `scheduler.test.mjs`）。 */
function fakeAgents() {
  const live = new Map()
  return {
    get(sessionId) { return live.get(sessionId) },
    register(sessionId, status = 'idle') {
      live.set(sessionId, { id: sessionId, status })
      return live.get(sessionId)
    },
    setStatus(sessionId, status) {
      const record = live.get(sessionId)
      if (record === undefined) throw new Error(`fakeAgents: ${sessionId} 不在活体注册表里`)
      record.status = status
    },
    drop(sessionId) { live.delete(sessionId) },
  }
}

/**
 * 组 `rt`。成员工具用到的键：`locate` / `readTeam` / `mutateTeam` / `db` / `now` / `warn`，
 * 以及装配层接进来的**群通道** `postToGroup`。
 *
 * ⚠️ 群通道**只接真函数**：工具层调的是 `rt.postToGroup`（Task 18 交给它的那个），
 * 它必须是 `group.js` 导出的 `postToGroup`，不是第二套实现。夹具默认接真的；
 * `team_post` 的"没有群通道"那条用例显式把它拆掉。
 */
function makeRt({ root, db, agents = fakeAgents(), withGroup = true }) {
  const warns = []
  const rt = {
    root,
    cwd: root,
    dataRoot: () => root,
    workspacePathOf: () => root,
    agents,
    get: (name) => (name === 'agents' ? agents : undefined),
    sessions: { flush: () => undefined },
    db: () => db,
    readTeam: (teamId) => readTeam(root, teamId),
    writeTeam: (teamId, team) => writeTeam(root, teamId, team),
    // ★ 替身必须**比宿主严**（fix round 8 / I-4）。装配层（`index.js:639`）在 `mutateTeam`
    //   前面有 `await assertWriteIdentity(teamId, 'mutate')`，只读窗口下它抛 `read-only`，
    //   于是工具层那条"写名册被拒 → `write-failed`"的分支在真机上会走。第一版的替身直接
    //   转调 `mutateTeam`，那条分支**一条用例都没跑过**，而承载 A-1 修复的正是这个文件。
    //
    //   `rt.writeDenied` 用来注入"只读窗口"（见 `★ 只读窗口` 用例）；缺省 `null` = 可写。
    mutateTeam: async (teamId, fn) => {
      if (rt.writeDenied !== null && rt.writeDenied !== undefined) {
        throw Object.assign(new Error(rt.writeDenied), { code: 'read-only' })
      }
      return mutateTeam(root, teamId, fn)
    },
    canWrite: async () => true,
    now: () => 1_800_000_000_000,
    locate: sessionIndex(root),
    warn: (message) => { warns.push(String(message)) },
  }
  if (withGroup) {
    // 装配层（Task 18）把群通道挂在 `rt` 上；工具层不造它（`createGroupChannel` 只许 Task 17 调）。
    rt.postToGroup = (teamId, agentId, text) => postToGroup(rt, teamId, agentId, text)
  }
  // `team_ask` 的"同一轮派出去"需要调度器；投递走真账本（领一封信、标已投递）。
  rt.__deliver = async (_runtime, request) => {
    const [row] = await db.pendingInbox(request.workId)
    if (row === undefined) return { ok: false, reason: 'no-claim', inboxIds: [] }
    await db.markInboxDelivered(row.id)
    return { ok: true, key: `${request.key}#${row.id}`, inboxId: row.id, inboxIds: [row.id], deliveredAt: 1_800_000_000_000, warnings: [] }
  }
  rt.__materialize = async (_runtime, _teamId, agentId) => ({
    ok: true,
    sessionId: SESSION[agentId],
    reused: true,
    verified: true,
    handle: { agent: { id: SESSION[agentId] } },
    degraded: [],
    warnings: [],
  })
  rt.scheduler = createScheduler({ ...rt, db: () => db })
  return { rt, warns, agents }
}

/** 拿一个工具定义。 */
function toolOf(defs, name) {
  const def = defs.find((item) => item.name === name)
  assert.ok(def, `没有 ${name} 这个工具（有：${defs.map((item) => item.name).join(', ')}）`)
  return def
}

/** 以某个会话的身份真调一次 `execute`。 */
async function callAs(defs, name, args, sessionId) {
  const def = toolOf(defs, name)
  try {
    return { result: await def.execute(args, { agent: { id: sessionId } }), error: null }
  } catch (error) {
    return { result: null, error }
  }
}

/** 以 Alice 的身份调（最常见）。 */
const asAlice = (defs, name, args) => callAs(defs, name, args, SESSION[ALICE])

const onDisk = (root) => readTeam(root, TEAM)
const taskOnDisk = async (root, taskId) => (await onDisk(root)).tasks[taskId]

/** 在名册里加一条已经派给 Alice 的活，返回 `{ taskId, attemptId }`。 */
async function claimedTask(root, { id = 'k_00000001', status = 'in_progress', attemptId = 'att_000000aa', assignee = ALICE } = {}) {
  await mutateTeam(root, TEAM, (team) => {
    assert.equal(__addTask(team, { id, subject: '把 auth 模块拆出来', assignee }).ok, true)
    team.tasks[id].status = status
    team.tasks[id].assignee = assignee
    team.tasks[id].attempt = 1
    team.tasks[id].attemptId = attemptId
  })
  return { taskId: id, attemptId }
}

// ===========================================================================
// 0. 导出面
// ===========================================================================

describe('导出面：memberTools(rt) 给出 3 个定义，每个都能被 register 收下', () => {
  test('3 个名字、完整定义（output.schema + output.render + execute）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const defs = memberTools(rt)
      assert.deepEqual(defs.map((def) => def.name), ['team_update', 'team_post', 'team_ask', 'team_cancel'])
      for (const def of defs) {
        assert.equal(typeof def.description, 'string', `${def.name} 要有 description`)
        assert.ok(def.description.length > 0)
        assert.equal(def.parameters?.type, 'object', `${def.name} 的 parameters 要是 JSON Schema`)
        assert.equal(typeof def.output?.schema, 'object', `${def.name} 要有 output.schema`)
        assert.equal(typeof def.output?.render, 'function', `${def.name} 要有 output.render`)
        assert.equal(typeof def.execute, 'function')
      }
      const registered = []
      const agentCtx = { tools: { register: (def) => { registered.push(def.name); return () => undefined }, schemas: () => [] } }
      for (const def of defs) agentCtx.tools.register(def)
      assert.deepEqual(registered, ['team_update', 'team_post', 'team_ask', 'team_cancel'])
    } finally {
      db.close()
    }
  })

  test('原因码表是冻结的，且全员工具共用一张', { timeout: TIMEOUT_MS }, async () => {
    assert.equal(Object.isFrozen(MEMBER_TOOL_CODE), true)
    for (const code of ['ok', 'stale', 'invalid-transition', 'terminal', 'unknown-session', 'unknown-task', 'not-assignee', 'empty-text', 'empty-question', 'halted', 'no-group', 'unknown-agent', 'self', 'ledger-unavailable', 'write-failed', 'internal']) {
      assert.ok(Object.values(MEMBER_TOOL_CODE).includes(code), `原因码表里要有 ${code}`)
    }
  })
})

// ===========================================================================
// 1. attempt_id 不匹配 → stale
// ===========================================================================

describe('★ team_update：attempt_id 不匹配 → 拒绝，message 含 stale', () => {
  test('★ 过期的 attempt_id：拒绝 + 码是 stale + 一个字节都不落盘', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { taskId } = await claimedTask(root)
      const before = await taskOnDisk(root, taskId)
      const { rt } = makeRt({ root, db })

      const { result, error } = await asAlice(memberTools(rt), 'team_update', { task_id: taskId, attempt_id: 'att_deadbeef', status: 'completed', summary: '做完了' })
      assert.equal(error, null, `不应抛错：${error?.message}`)
      assert.equal(result.ok, false, JSON.stringify(result))
      assert.equal(result.code, 'stale', '★ 原因码是 stale（Task 20 Step 1 第 1 条）')
      assert.match(result.message, /stale/, '★ message 里要有 stale 这个词（模型靠它认出"我这单过期了"）')

      const after = await taskOnDisk(root, taskId)
      assert.deepEqual(after, before, '★ 一个字段都不许改（过期的调用不能写任何人）')
    } finally {
      db.close()
    }
  })

  test('★ 缺 attempt_id：拒绝，并给出可直接照抄的完整参数（不替你猜"大概是这一代"）', { timeout: TIMEOUT_MS }, async () => {
    /**
     * 2026-12-10 真机：文案曾经只说"令牌要么是这个要么是那个"，模型读不出
     * "必须由我把它填进参数"，于是**原样重发同一个两键 JSON 到熔断**
     * （会话日志里三次 `{"status":"in_progress","task_id":"k_..."}`）。
     *
     * 所以断言从"含 stale 这个词"改成三条更贴近病因的：
     *   ① 必须点明是**缺字段**（不能只说是过期 —— 那会让模型"等下一次派活"）
     *   ② 必须把令牌值本身写出来（它就在任务字段里，不是秘密）
     *   ③ 必须给出可照抄的完整 JSON（含 attempt_id），这是模型能自救的关键
     */
    const { root, db } = await makeTeam()
    try {
      const { taskId, attemptId } = await claimedTask(root)
      const { rt } = makeRt({ root, db })
      const { result } = await asAlice(memberTools(rt), 'team_update', { task_id: taskId, status: 'completed' })
      assert.equal(result.ok, false)
      assert.equal(result.code, 'stale', 'code 仍归到 stale：它确实是"凭据不成立"这一族')
      assert.match(result.message, /缺参数|没有 attempt_id/u, '① 要点明是缺字段')
      assert.ok(result.message.includes(attemptId), '② 把令牌值写出来，模型不用往回翻')
      assert.match(result.message, /"attempt_id"/u, '③ 给出含 attempt_id 的可照抄 JSON')
      assert.match(result.message, /team_post/u, '反复失败时的退路要写清（别继续重试）')
      assert.equal((await taskOnDisk(root, taskId)).status, 'in_progress', '状态不动')
    } finally {
      db.close()
    }
  })

  test('★ 别的成员的活：即使 attempt_id 对得上也不许改（`not-assignee`）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { taskId, attemptId } = await claimedTask(root, { assignee: BOB })
      const { rt } = makeRt({ root, db })
      const { result } = await asAlice(memberTools(rt), 'team_update', { task_id: taskId, attempt_id: attemptId, status: 'failed', error: '我不干了' })
      assert.equal(result.ok, false)
      assert.equal(result.code, 'not-assignee')
      assert.equal((await taskOnDisk(root, taskId)).status, 'in_progress', 'Bob 的活没被动')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 2. 非法状态转移
// ===========================================================================

describe('★ team_update：非法转移 → 拒绝（claimed 直达 completed）', () => {
  test('★ claimed → completed 被拒：要求先报 in_progress', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { taskId, attemptId } = await claimedTask(root, { status: 'claimed' })
      const { rt } = makeRt({ root, db })
      const { result } = await asAlice(memberTools(rt), 'team_update', { task_id: taskId, attempt_id: attemptId, status: 'completed', summary: '做完了' })
      assert.equal(result.ok, false)
      assert.equal(result.code, 'invalid-transition')
      assert.match(result.message, /in_progress/, '要指明必须先经 in_progress（`transitionError` 的原文）')
      assert.equal((await taskOnDisk(root, taskId)).status, 'claimed', '状态不动')
    } finally {
      db.close()
    }
  })

  test('★ 未知的目标状态 → 拒绝并点名', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { taskId, attemptId } = await claimedTask(root)
      const { rt } = makeRt({ root, db })
      const { result } = await asAlice(memberTools(rt), 'team_update', { task_id: taskId, attempt_id: attemptId, status: 'finished' })
      assert.equal(result.ok, false)
      assert.equal(result.code, 'invalid-transition')
      assert.match(result.message, /finished/)
    } finally {
      db.close()
    }
  })

  test('★ 合法路：in_progress → completed（带 summary），落盘见结果', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { taskId, attemptId } = await claimedTask(root)
      const { rt } = makeRt({ root, db })
      const { result } = await asAlice(memberTools(rt), 'team_update', { task_id: taskId, attempt_id: attemptId, status: 'completed', summary: '拆完了，三个文件' })
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.equal(result.code, 'ok')
      const task = await taskOnDisk(root, taskId)
      assert.equal(task.status, 'completed')
      assert.equal(task.result?.summary, '拆完了，三个文件', '★ 结果落进名册（父会话要读它）')
      assert.equal(task.attemptId, null, '结算之后令牌清空（下一代不会撞上）')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 3. 终态不可变，但可追加证据
// ===========================================================================

describe('★ team_update：终态不可变，但可追加证据', () => {
  test('★ 已经 completed 的任务再报 completed → 拒（`terminal`），但 note 写得进', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { taskId, attemptId } = await claimedTask(root, { status: 'completed' })
      const { rt } = makeRt({ root, db })
      const defs = memberTools(rt)

      const blocked = await asAlice(defs, 'team_update', { task_id: taskId, attempt_id: attemptId, status: 'in_progress' })
      assert.equal(blocked.result.ok, false)
      assert.equal(blocked.result.code, 'terminal', '★ 终态没有出边')

      const noted = await asAlice(defs, 'team_update', { task_id: taskId, attempt_id: attemptId, note: '还有一个坑：token 刷新时机' })
      assert.equal(noted.result.ok, true, JSON.stringify(noted.result))
      assert.equal(noted.result.code, 'ok')
      assert.equal(noted.result.evidence, 1, '追加了一条证据')

      const task = await taskOnDisk(root, taskId)
      assert.equal(task.status, 'completed', '★ 状态没被追加证据这件事改写')
      assert.ok(Array.isArray(task.evidence) && task.evidence.length === 1, '★ 证据落进名册')
      assert.equal(task.evidence[0].text, '还有一个坑：token 刷新时机')
      assert.equal(task.evidence[0].by, ALICE, '证据要记是谁写的')
      assert.equal(task.evidence[0].attemptId, null, '这条证据是纯追加（不重新开工），所以不带令牌')

      // 第二条证据可以挂在**终态**上继续追加（历史只增不减）。纯追加不必是同代令牌：
      // 终态任务结算时令牌已经清空，`[AT]` 允许"给已完成的任务补一句"，所以这里用同一枚旧令牌。
      const again = await asAlice(defs, 'team_update', { task_id: taskId, attempt_id: attemptId, note: '第二个坑' })
      assert.equal(again.result.ok, true, JSON.stringify(again.result))
      assert.equal((await taskOnDisk(root, taskId)).evidence.length, 2)
    } finally {
      db.close()
    }
  })

  test('★ 追加证据也走令牌：stale 的调用不许往别人的工作记录里写东西', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { taskId } = await claimedTask(root)
      const { rt } = makeRt({ root, db })
      const { result } = await asAlice(memberTools(rt), 'team_update', { task_id: taskId, attempt_id: 'att_deadbeef', note: '我加一句' })
      assert.equal(result.ok, false)
      assert.equal(result.code, 'stale')
      // fix round 8 / I-2：`evidence` 现在**从出生就存在**（`newTask` 写 `evidence: []`），
      // 所以判据不再是"字段不存在"，而是"数组里没有多出东西"。
      assert.deepEqual((await taskOnDisk(root, taskId)).evidence, [], '★ 没有证据被写进去')
    } finally {
      db.close()
    }
  })

  test('★ 事件写失败 → 结果里带 `warnings`（以前只进日志，用户仍看到 ok:true）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { taskId, attemptId } = await claimedTask(root, { status: 'in_progress' })
      const { rt } = makeRt({ root, db })
      // 让 `appendEvent` 失败：在 `events/` **本该是目录**的位置放一个同名文件，
      // 于是 `<root>/events/<teamId>.jsonl` 的父目录建不出来。
      const { writeFile } = await import('node:fs/promises')
      await writeFile(join(root, 'events'), 'not a directory', { flag: 'w' }).catch(() => undefined)
      const { result } = await asAlice(memberTools(rt), 'team_update', {
        task_id: taskId, attempt_id: attemptId, status: 'completed', summary: '做完了',
      })
      // 收尾本身照常成功（事件不是关键路径）……
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.equal(result.status, 'completed')
      // ……但失败必须**看得见**。
      assert.ok(Array.isArray(result.warnings) && result.warnings.length > 0, `缺 warnings：${JSON.stringify(result)}`)
      assert.match(result.warnings.join(' '), /写事件失败/)
    } finally {
      db.close()
    }
  })

  test('★ 只读窗口：写名册被拒 → `write-failed`，且不留下半截状态（I-4）', { timeout: TIMEOUT_MS }, async () => {
    // 真机上 `index.js` 的 `mutateTeam` 前面有 `assertWriteIdentity`，只读窗口会抛
    // `read-only`。工具层必须把它转成一个**可读的拒绝**，而不是抛给模型或静默成功。
    const { root, db } = await makeTeam()
    try {
      const { taskId, attemptId } = await claimedTask(root, { status: 'in_progress' })
      const { rt } = makeRt({ root, db })
      rt.writeDenied = '本窗口没有写权（模拟只读窗口）'
      const { result } = await asAlice(memberTools(rt), 'team_update', {
        task_id: taskId, attempt_id: attemptId, status: 'completed', summary: '想收尾',
      })
      assert.equal(result.ok, false, `只读窗口不许假装成功：${JSON.stringify(result)}`)
      assert.equal(result.code, 'write-failed')
      assert.match(result.message, /写名册被拒|read-only|写权/)
      // 名册没有被改（没有半截状态：状态、令牌、证据都原样）。
      const task = await taskOnDisk(root, taskId)
      assert.equal(task.status, 'in_progress')
      assert.equal(task.attemptId, attemptId, '令牌没被清掉——成员还可以在可写窗口里重试')
      assert.deepEqual(task.evidence, [])
      assert.equal(task.result, null)
      // 账本那边也没有被动过（既没结算 work，也没有别的东西）。
      const { readEventsDetailed } = await import('../lib/state/events.js')
      const { events } = await readEventsDetailed(root, TEAM)
      assert.equal(events.filter((event) => event.kind === 'task-update').length, 0, '被拒的上报不写事件')
    } finally {
      db.close()
    }
  })

  test('★ 结算之后用**旧令牌**纯追加一条证据：放行（这条承诺在 fix round 8 之前不可达）', { timeout: TIMEOUT_MS }, async () => {
    // `member.js` 的判据有第二个析取项：`evidence` 里记过这个令牌 → 允许纯追加。
    // 这条承诺过去**永远走不到**：`newTask` 不写 `evidence`，`Array.isArray(task.evidence)`
    // 恒为假（审查探针：真 `team_delegate` 建出的任务 `evidence=ABSENT`）。fix round 8 让
    // `newTask` 写出 `evidence: []`，并让 `assertTeamShape` / 迁移认可它，本用例才成立。
    const { root, db } = await makeTeam()
    try {
      const { taskId, attemptId } = await claimedTask(root, { status: 'in_progress' })
      const { rt } = makeRt({ root, db })
      const defs = memberTools(rt)

      // ① 带状态上报一次：证据里记下这一代令牌，同时任务进终态、令牌被清空。
      const first = await asAlice(defs, 'team_update', {
        task_id: taskId, attempt_id: attemptId, status: 'completed', summary: '做完了', note: '第一个坑：token 刷新时机',
      })
      assert.equal(first.result.ok, true, JSON.stringify(first.result))
      const settled = await taskOnDisk(root, taskId)
      assert.equal(settled.status, 'completed')
      assert.equal(settled.attemptId, null, '前置：结算时令牌被清空了')
      assert.equal(settled.evidence.length, 1, '★ 证据真的写进去了（以前这里恒为空/不存在）')
      assert.equal(settled.evidence[0].attemptId, attemptId)

      // ② 用**同一个旧令牌**纯追加（不带 status）：必须放行 —— 这就是那条承诺。
      const late = await asAlice(defs, 'team_update', { task_id: taskId, attempt_id: attemptId, note: '第二个坑' })
      assert.equal(late.result.ok, true, `★ 结算后的纯追加必须放行（实际 ${JSON.stringify(late.result)}）`)
      assert.equal(late.result.evidence, 2, '两条证据')
      const after = await taskOnDisk(root, taskId)
      assert.equal(after.evidence.length, 2)
      assert.equal(after.status, 'completed', '纯追加不改状态')
      assert.equal(after.attemptId, null, '纯追加也不把令牌写回去')
      // 而**带状态**的旧令牌仍然被拒（fail-closed 没有因为这条通道而变宽）。
      const withStatus = await asAlice(defs, 'team_update', { task_id: taskId, attempt_id: attemptId, status: 'failed', error: 'x' })
      assert.equal(withStatus.result.ok, false)
      assert.equal(withStatus.result.code, 'stale')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 4. team_post：零回声 + pass
// ===========================================================================

describe('★ team_post：零回声（走 group.postToGroup）', () => {
  test('★ 发言：走群通道、写一条 group 事件（带出处），**不**建任何 work / 任务', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })

      const { result, error } = await asAlice(memberTools(rt), 'team_post', { text: '我这边接口改完了，@Bob 你看一下' })
      assert.equal(error, null, `不应抛错：${error?.message}`)
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.equal(result.code, 'ok')
      assert.equal(result.kind, 'group', '这是一条群发言')
      assert.equal(result.by, ALICE, '说话的是说话人自己')

      // ★ 零回声：一条 work 都不建、一条任务都不建 —— 哪怕正文里 @ 了 Bob。
      assert.equal(db.__countRows('work'), 0, '★ 群发言不产生 work（零回声）')
      assert.equal(Object.keys((await onDisk(root)).tasks).length, 0, '★ 也不产生任务')
      // 账本里恰好一条 `group` 事件，且带着出处（谁说的、说了什么）。
      const { events } = await readEventsDetailed(root, TEAM)
      const said = events.filter((event) => event.kind === 'group')
      assert.equal(said.length, 1, '恰好一条 group 事件')
      assert.equal(said[0].by, ALICE)
      assert.match(said[0].text, /@Bob/, '正文原样进群历史（@ 不会触发唤醒）')
    } finally {
      db.close()
    }
  })

  test('★ pass:true → 沉默：写 `pass` 事件，**不写** group 事件（零回声的"沉默"那一格）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const { result } = await asAlice(memberTools(rt), 'team_post', { pass: true })
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.equal(result.kind, 'pass')
      assert.equal(result.token, PASS_TOKEN, '★ 实际发出去的是 `group.js` 的 PASS_TOKEN（没有自己编字面量）')

      assert.equal(db.__countRows('work'), 0)
      const { events } = await readEventsDetailed(root, TEAM)
      const group = events.filter((event) => event.kind === 'group')
      assert.deepEqual(group, [], '★ 沉默不进群历史（"我没什么可说"不是一条发言）')
      const pass = events.filter((event) => event.kind === 'pass')
      assert.equal(pass.length, 1, '写一条 pass 事件（面板据此显示"沉默"）')
      assert.equal(pass[0].by, ALICE)
    } finally {
      db.close()
    }
  })

  test('★ 没有群通道 → 不是"装配问题"：`team_post` 自己调 `group.js` 的 `postToGroup`（M-5）', { timeout: TIMEOUT_MS }, async () => {
    // 审查 M-5：`rt` 上**按设计没有、也不该有** `rt.postToGroup`（通道对象只许 Task 17 造）。
    // 第一版把"工具层去找 `rt.postToGroup`"当成契约，于是 `team_post` 在**任何**装配下都回
    // `no-group`。现在直接调 `group.js` 导出的 `postToGroup`，所以给一个**最小** `rt`
    // （没有 `postToGroup` 键）也能真的发言。
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db, withGroup: false })
      assert.equal('postToGroup' in rt, false, '前置：rt 上确实没有 postToGroup（真宿主的形状）')
      const { result } = await asAlice(memberTools(rt), 'team_post', { text: '你好' })
      assert.equal(result.ok, true, `★ 不依赖 rt.postToGroup：${JSON.stringify(result)}`)
      assert.equal(result.kind, 'group')
      // 真的写进了群历史。
      const { events } = await readEventsDetailed(root, TEAM)
      assert.equal(events.filter((event) => event.kind === 'group').length, 1)
      assert.equal(db.__countRows('work'), 0, '零回声')
    } finally {
      db.close()
    }
  })

  test('空文本 / 只有空白 → 拒绝（`empty-text`），不造消息', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      for (const text of ['', '   ', null, undefined]) {
        const { result } = await asAlice(memberTools(rt), 'team_post', { text })
        assert.equal(result.ok, false, `${JSON.stringify(text)} 应当被拒`)
        assert.equal(result.code, 'empty-text')
      }
      assert.equal(db.__countRows('work'), 0)
    } finally {
      db.close()
    }
  })

  test('★ halt 之后发言：拒绝（`halted`），且不写群账本', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ setup: (team) => {
      team.halted = true
      team.phase = 'halted'
      team.haltReason = '用户叫停'
    } })
    try {
      const { rt } = makeRt({ root, db })
      const { result } = await asAlice(memberTools(rt), 'team_post', { text: '还在吗' })
      assert.equal(result.ok, false)
      assert.equal(result.code, 'halted')
      assert.equal(db.__countRows('work'), 0)
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 5. team_ask：子 work，from 是提问者
// ===========================================================================

describe('★ team_ask：产生子 work，from 是提问者', () => {
  test('★ Alice 问 Bob：新建的 work.from === ALICE，to === BOB，任务挂到 Bob 名下', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const { result, error } = await asAlice(memberTools(rt), 'team_ask', { to: 'Bob', question: 'refresh token 走哪个接口？' })
      assert.equal(error, null, `不应抛错：${error?.message}`)
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.equal(result.code, 'ok')

      const works = await db.listOpenWorks(TEAM)
      assert.equal(works.length, 1, '恰好一条 work')
      assert.equal(works[0].from, ALICE, '★ from 是提问者（不是 Lead、不是群）')
      assert.equal(works[0].to, BOB, 'to 是被问的人')
      assert.equal(works[0].kind, 'delegation', '账本的 kind 枚举只有 delegation / group_post / foreground')
      // "这是一个问题"记在 payload 上；`getWork` / `listOpenWorks` 不返回 payload
      // （它是投递层的东西），所以这里不读它 —— 想查就查事件账本里的 `ask` 记录。
      assert.equal(result.workRef, `#${works[0].id}`)

      const team = await onDisk(root)
      const task = team.tasks[result.taskId]
      assert.equal(task.assignee, BOB, '任务挂在被问的人名下')
      assert.equal(task.dispatchedBy, ALICE, '★ 任务上的派活人也是提问者')
      assert.equal(task.subject, 'refresh token 走哪个接口？')

      // 目标闲置时同一轮就派出去：work → running，任务 → in_progress。
      assert.equal(result.delivered, true, JSON.stringify(result))
      assert.equal((await taskOnDisk(root, result.taskId)).status, 'in_progress')
    } finally {
      db.close()
    }
  })

  test('★ 不变量 ②：目标已有一条"真的占着它"的 work 时，只建任务、不建第二条 work', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      // Bob 手上已经有一条**真的占着它**的活：`workHolds` 的口径要求"有一条没结束的任务
      // 指着这条 work"（`pending` 也算）。审查 M-2：判据必须与群逻辑同源，不能用
      // `listOpenWorks.some(to)`（那把 `waiting` 等一切非终态都算忙，会白多一次往返）。
      const busy = await db.createWork({ teamId: TEAM, kind: 'delegation', from: LEAD, to: BOB, priority: 0, payload: { text: '在做' } })
      assert.ok(busy)
      await mutateTeam(root, TEAM, (team) => {
        assert.equal(__addTask(team, { id: 'k_000000b1', subject: 'Bob 手上的活', assignee: BOB }).ok, true)
        team.tasks.k_000000b1.outgoing = { workId: busy }
        team.tasks.k_000000b1.status = 'in_progress'
      })
      const { rt } = makeRt({ root, db })
      const { result } = await asAlice(memberTools(rt), 'team_ask', { to: 'Bob', question: '顺便问一句' })
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.equal(result.queued, true, '★ 排队（不是拒绝）')
      assert.equal(result.workId, null, '没有第二条 work')

      const open = (await db.listOpenWorks(TEAM)).filter((work) => work.to === BOB)
      assert.equal(open.length, 1, '★ 账上仍然只有一条（不变量 ②）')
      assert.equal(open[0].id, busy, '那条还是原来那条')
      // 任务留着（Bob 原有的一条 + 排队的一条），等下一轮闲置边补 work。
      const team = await onDisk(root)
      assert.equal(Object.values(team.tasks).filter((task) => task.assignee === BOB).length, 2)
      assert.match(result.message, /排/, '要说清"排进去了"')
    } finally {
      db.close()
    }
  })

  test('★ 判忙口径与群逻辑同构：`workHolds` 的两份实现给出同一批答案（M-2）', { timeout: TIMEOUT_MS }, async () => {
    // `group.js` 的 `workHolds` 是私有的，工具层照抄了同一个式子（`__workHolds`）。
    // 这条用例把**同一批固定输入**喂给群逻辑（经由一个真实的 `onMemberIdle` 场景）与工具层
    // 的副本，锁住"两份判据"的每一格：
    //
    //   work 终态（done/failed/stopped）→ 不占
    //   work 非终态，但没有任何开放任务指着它 → 不占（`waiting` 也算不占）
    //   work 非终态，且有一条 pending/claimed/in_progress 任务指着它 → 占
    //   work 非终态，但指着它的任务已经 cancelled/completed → 不占
    const { __workHolds } = await import('../lib/tools/member.js')
    const tasks = {
      k1: { id: 'k1', status: 'in_progress', outgoing: { workId: 'w1' } },
      k2: { id: 'k2', status: 'pending', outgoing: { workId: 'w2' } },
      k3: { id: 'k3', status: 'completed', outgoing: { workId: 'w3' } },
      k4: { id: 'k4', status: 'cancelled', outgoing: { workId: 'w4' } },
    }
    const team = { tasks }
    const cases = [
      ['w1', 'running', true],
      ['w2', 'queued', true],
      ['w3', 'running', false],
      ['w4', 'running', false],
      ['w5', 'waiting', false],
      ['w6', 'running', false],
      ['w1', 'stopped', false],
      ['w2', 'done', false],
    ]
    for (const [id, status, expected] of cases) {
      assert.equal(__workHolds(team, { id, status }), expected, `workHolds(${id}/${status})`)
    }
    assert.equal(__workHolds(team, null), false, 'null → 不占')
  })

  test('★ 问自己 → 拒绝（`self`）；问不存在的人 → 拒绝并点名', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const defs = memberTools(rt)
      const self = await asAlice(defs, 'team_ask', { to: 'Alice', question: '我自己' })
      assert.equal(self.result.ok, false)
      assert.equal(self.result.code, 'self')

      const ghost = await asAlice(defs, 'team_ask', { to: 'Nobody', question: '你在吗' })
      assert.equal(ghost.result.ok, false)
      assert.equal(ghost.result.code, 'unknown-agent')
      assert.match(ghost.result.message, /Nobody/)
      assert.equal(db.__countRows('work'), 0, '★ 两边都没建 work')
    } finally {
      db.close()
    }
  })

  test('★ 问 Lead 也走同一条路（Lead 也是团队成员）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const { result } = await asAlice(memberTools(rt), 'team_ask', { to: 'Lead', question: '这一步要不要先停？' })
      assert.equal(result.ok, true, JSON.stringify(result))
      const works = await db.listOpenWorks(TEAM)
      assert.equal(works[0].to, LEAD)
      assert.equal(works[0].from, ALICE)
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 6. 迟到错误不许改写任何人
// ===========================================================================

describe('★ 迟到错误不许改写任何人（`[AT]` classifyMemberFailure 的三条件）', () => {
  test('★ 拿过期令牌报 failed：任务不变、成员状态不变、不写 spawnError', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { taskId, attemptId } = await claimedTask(root, { status: 'in_progress' })
      const { rt } = makeRt({ root, db })
      const beforeTask = await taskOnDisk(root, taskId)
      const beforeAgent = (await onDisk(root)).agents[ALICE]

      // 一条**迟到**的失败：会话先换了代（令牌作废），旧的那条才带着错误回来。
      await mutateTask(root, taskId, { attempt: 2, attemptId: 'att_000000bb' })
      const newer = await taskOnDisk(root, taskId)

      const { result } = await asAlice(memberTools(rt), 'team_update', {
        task_id: taskId,
        attempt_id: attemptId,
        status: 'failed',
        error: '超时了',
      })
      assert.equal(result.ok, false)
      assert.equal(result.code, 'stale')

      const after = await taskOnDisk(root, taskId)
      assert.equal(after.status, 'in_progress', '★ 新一代的状态没被旧的错误改写')
      assert.equal(after.attemptId, 'att_000000bb', '★ 令牌没被清掉')
      assert.equal(after.failure, null, '★ 没有把 failure 写到任务上')
      assert.equal(after.attempt, newer.attempt, '代数不动')

      const afterAgent = (await onDisk(root)).agents[ALICE]
      assert.equal(afterAgent.status, beforeAgent.status, '★ 成员状态没被改写')
      assert.equal(afterAgent.spawnError, null, '★ 没写 spawnError（那是派单失败的位置，不是迟到错误的位置）')
      void beforeTask
    } finally {
      db.close()
    }
  })

  test('★ 三条条件逐条：令牌对 + 状态可迁 + 归属对 → 才允许写 failure', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { taskId, attemptId } = await claimedTask(root, { status: 'in_progress' })
      const { rt } = makeRt({ root, db })

      // 条件全满足：写。
      const good = await asAlice(memberTools(rt), 'team_update', { task_id: taskId, attempt_id: attemptId, status: 'failed', error: '接口 404' })
      assert.equal(good.result.ok, true, JSON.stringify(good.result))
      const task = await taskOnDisk(root, taskId)
      assert.equal(task.status, 'failed')
      assert.equal(task.failure?.message, '接口 404')
      assert.equal(task.attemptId, null)

      // 缺一：终态（同一令牌再报一次）→ 拒成 terminal，failure 不被覆盖。
      const late = await asAlice(memberTools(rt), 'team_update', { task_id: taskId, attempt_id: attemptId, status: 'failed', error: '另一个错' })
      assert.equal(late.result.ok, false)
      assert.equal(late.result.code, 'stale', '★ 令牌已经清空 → 先命中的是 stale（终态任务也没有令牌）')
      assert.equal((await taskOnDisk(root, taskId)).failure?.message, '接口 404', '★ 原来的失败原因没被覆盖')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 7. 身份
// ===========================================================================

describe('身份：成员工具只认 rt.locate', () => {
  test('找不到会话 → `unknown-session`', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const stranger = memberTools({ ...rt, locate: async () => null })
      const { result } = await callAs(stranger, 'team_ask', { to: 'Bob', question: 'x' }, SESSION[ALICE])
      assert.equal(result.ok, false)
      assert.equal(result.code, 'unknown-session')
    } finally {
      db.close()
    }
  })

  test('★ Lead 自己也能用成员工具（`team_post` / `team_ask` / `team_update` 不限 Lead）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const defs = memberTools(rt)
      const posted = await callAs(defs, 'team_post', { text: '大家好' }, SESSION[LEAD])
      assert.equal(posted.result.ok, true, JSON.stringify(posted.result))
      assert.equal(posted.result.by, LEAD)
      const asked = await callAs(defs, 'team_ask', { to: 'Alice', question: '你那边的进度？' }, SESSION[LEAD])
      assert.equal(asked.result.ok, true, JSON.stringify(asked.result))
      const works = await db.listOpenWorks(TEAM)
      assert.equal(works[0].from, LEAD)
    } finally {
      db.close()
    }
  })
})

/** 改任务的一条字段（真 `mutateTeam`）。 */
async function mutateTask(root, taskId, patch) {
  await mutateTeam(root, TEAM, (team) => {
    Object.assign(team.tasks[taskId], patch)
  })
}

// ===========================================================================
// 8. 沉默的判据只有一份
// ===========================================================================

describe('沉默的判据只有一份（`group.js` 的 `PASS_TOKEN`）', () => {
  test('★ `pass:true` 实际发出去的是 `PASS_TOKEN`（不是工具层自己编的字面量）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const { result } = await asAlice(memberTools(rt), 'team_post', { pass: true })
      assert.equal(result.ok, true)
      assert.equal(result.token, PASS_TOKEN, '★ 返回值里带着实际发出去的令牌')
      assert.equal(PASS_TOKEN, '[PASS]', '`group.js` 的令牌就是它')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 9. Task 26 A-2：`team_ask` 写下的钥匙，是**产品**写的
// ===========================================================================

/**
 * 为什么这条必须与 `tools-lead.test.mjs` 里 `team_delegate` 那条同形，而且**不经过返回值**：
 *
 * `team_delegate` 的那条用例只断言了"钥匙存在、能查到"。但"钥匙由产品写下"这件事还有
 * 一半没钉：**指向的 work 是不是这一问的那一条**。`team_delegate` 那条靠 `work.to ===
 * ALICE` 间接证明了指针没指错，`team_ask` 没有对应的断言 —— 同一个问题会再犯一次。
 *
 * 所以这条用例只做一件事：真 `team_ask`（Alice 问 Bob）→ **读名册** → 取 `task.outgoing.workId`
 * → 在**账本**里按这个 id 读那条 work → 断言 `from` 是提问者、`to` 是被问者；再从**事件账本**
 * （`ask` 记录）里独立取一次 work id，断言两处点名的是同一条。三处来源互不代劳：
 *
 *   · 任务上那把钥匙（名册，产品在 `team_ask` 里写）；
 *   · 账本里那条 work（`db.getWork`，不是测试 `createWork` 的产物）；
 *   · 事件里记下的那一条（`events.jsonl`，另一个写入点）。
 *
 * 测试**不预置** `outgoing`：先把"问之前这条任务根本不存在"也断言掉。
 */
describe('★ team_ask 把 outgoing.workId 写到名册上（钥匙是产品写的，且指向这一问的那条 work）', () => {
  test('★ 问完之后：任务上的钥匙存在、账本能查到、from 是提问者、to 是被问者', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      // 前置：问之前，名册里一条任务都没有 —— 所以下面的 `outgoing` 只可能是产品写的。
      assert.equal(Object.keys((await onDisk(root)).tasks).length, 0, '前置：问之前没有任何任务')
      assert.equal(db.__countRows('work'), 0, '前置：账本里也没有任何 work')

      const { rt } = makeRt({ root, db })
      const { result, error } = await asAlice(memberTools(rt), 'team_ask', {
        to: 'Bob',
        question: 'refresh token 走哪个接口？刷新失败时要不要重登？',
      })
      assert.equal(error, null, `不应抛错：${error?.message}`)
      assert.equal(result.ok, true, `前置：这一问必须成功（实际 ${JSON.stringify(result)}）`)

      // ① 名册上的钥匙。
      const team = await onDisk(root)
      const task = team.tasks[result.taskId]
      assert.ok(task, '前置：任务在名册里')
      assert.equal(task.assignee, BOB, 'QA 任务挂在被问的人名下')
      const workId = task.outgoing?.workId ?? null
      assert.equal(typeof workId, 'string', '★ team_ask 必须在任务上留下 outgoing.workId（答复回来靠它）')

      // ② 它指向的是一条**真的** work 行，而且**就是这一问**。
      const work = await db.getWork(workId)
      assert.ok(work, `★ outgoing.workId 必须指向一条真实 work（${workId} 读不到）`)
      assert.equal(work.from, ALICE, '★ work.from 是**提问者**（不是 Lead、不是 user）')
      assert.equal(work.to, BOB, '★ work.to 是**被问者**')
      assert.equal(work.teamId, TEAM)
      assert.notEqual(['done', 'failed', 'stopped'].includes(work.status), true,
        `★ 钥匙指向的 work 必须还活着（实际 ${work.status}）`)

      // ③ 第三个写入点独立点名同一条：事件账本里的 `ask`。
      const { events } = await readEventsDetailed(root, TEAM)
      const asks = events.filter((event) => event.kind === 'ask')
      assert.equal(asks.length, 1, '恰好记了一条 ask 事件')
      assert.equal(asks[0].work, workId, '★ 事件里记下的 work 与任务上的钥匙是同一条')
      assert.equal(asks[0].task, result.taskId)
      assert.equal(asks[0].from, ALICE, '事件的 from 也是提问者')
      assert.equal(asks[0].to, BOB, '事件的 to 也是被问者')
      assert.match(String(asks[0].text), /refresh token/, '问题正文原样进了事件')

      // ④ 返回值只是**回声**，不是这把钥匙的来源：把它抹掉，名册上那把仍在。
      //    （如果哪天有人把"写钥匙"改成"读返回值"，这条不会红；但把写钥匙改成"只在返回值里
      //    出现"会引起上面 ① ② 全红 —— 这里只是把"返回值与名册同源"这一条也钉一次。）
      assert.equal(result.workId, workId, '返回值里的 workId 与名册那把是同一个')
      assert.equal(result.workRef, `#${workId}`, 'workRef 也只是同一把钥匙的展示形式')
    } finally {
      db.close()
    }
  })

  test('★ 目标忙、只排队：任务有钥匙之前**没有** work，事件里也如实说 work 为 null（不编一个）', { timeout: TIMEOUT_MS }, async () => {
    // 排队那条分支**不该**写钥匙（它还没建 work）。分开断言"没有"与"有且指对"，否则
    // "写了钥匙但指向一条不占它的 work"这类错会被前者掩盖。
    const { root, db } = await makeTeam()
    try {
      const busy = await db.createWork({ teamId: TEAM, kind: 'delegation', from: LEAD, to: BOB, priority: 0, payload: { text: '在做' } })
      await mutateTeam(root, TEAM, (team) => {
        assert.equal(__addTask(team, { id: 'k_000000b1', subject: 'Bob 手上的活', assignee: BOB }).ok, true)
        team.tasks.k_000000b1.outgoing = { workId: busy }
        team.tasks.k_000000b1.status = 'in_progress'
      })
      const { rt } = makeRt({ root, db })
      const { result } = await asAlice(memberTools(rt), 'team_ask', { to: 'Bob', question: '顺便问一句' })
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.equal(result.queued, true)

      const task = (await onDisk(root)).tasks[result.taskId]
      assert.equal(task.outgoing ?? null, null, '★ 排队时任务上**没有**钥匙（work 还没建）')
      assert.equal(result.workId, null)
      const { events } = await readEventsDetailed(root, TEAM)
      const ask = events.filter((event) => event.kind === 'ask').at(-1)
      assert.equal(ask.work, null, '事件也如实记 null，不编一个 id')
      assert.equal(ask.queued, true)
      // 账本里仍然只有开始那一条（不变量 ② 的另一半）。
      assert.equal((await db.listOpenWorks(TEAM)).filter((work) => work.to === BOB).length, 1)
    } finally {
      db.close()
    }
  })
})

// ---------------------------------------------------------------------------
// ★ 主对话（kind: 'chat'）的结论必须进群（2026-12-03 "发了没反应"的修复）
// ---------------------------------------------------------------------------

describe('★ 主对话结论进群：用户在群里说的话，回答也必须出现在群里', () => {
  test('chat 任务标 completed → 群里多一条他说的 group 事件', { timeout: TIMEOUT_MS }, async () => {
    let taskId
    const { root, db } = await makeTeam({
      setup: (team) => {
        const added = __addTask(team, { subject: '你好', assignee: ALICE })
        assert.equal(added.ok, true)
        added.task.kind = 'chat'
        added.task.status = 'in_progress'
        added.task.attempt = 1
        added.task.attemptId = 'att_chat0001'
        taskId = added.task.id
      },
    })
    const { rt, agents } = makeRt({ root, db, agents: fakeAgents() })
    try {
      agents.register(SESSION[ALICE])
      const { result } = await asAlice(memberTools(rt), 'team_update', {
        task_id: taskId,
        attempt_id: 'att_chat0001',
        status: 'completed',
        summary: '收到，我在。',
      })
      assert.equal(result.ok, true, JSON.stringify(result))
      const { events } = await readEventsDetailed(root, TEAM)
      const said = events.filter((event) => event.kind === 'group' && event.by === ALICE)
      assert.equal(said.length, 1, '★ 回答必须落进群事件，否则用户看不到任何回复')
      assert.equal(said[0].text, '收到，我在。')
    } finally {
      db.close()
    }
  })

  test('模型自己已经 team_post 过同一句 → 收尾不再重复发一遍', { timeout: TIMEOUT_MS }, async () => {
    let taskId
    const { root, db } = await makeTeam({
      setup: (team) => {
        const added = __addTask(team, { subject: '你好', assignee: ALICE })
        added.task.kind = 'chat'
        added.task.status = 'in_progress'
        added.task.attempt = 1
        added.task.attemptId = 'att_chat0002'
        taskId = added.task.id
      },
    })
    const { rt, agents } = makeRt({ root, db, agents: fakeAgents() })
    try {
      agents.register(SESSION[ALICE])
      await asAlice(memberTools(rt), 'team_post', { text: '收到，我在。' })
      await asAlice(memberTools(rt), 'team_update', {
        task_id: taskId,
        attempt_id: 'att_chat0002',
        status: 'completed',
        summary: '收到，我在。',
      })
      const { events } = await readEventsDetailed(root, TEAM)
      const said = events.filter((event) => event.kind === 'group' && event.by === ALICE)
      assert.equal(said.length, 1, '同一句话只说一次')
    } finally {
      db.close()
    }
  })

  test('普通任务（kind: task）不改群历史：只有派活，不会把结论当发言', { timeout: TIMEOUT_MS }, async () => {
    let taskId
    const { root, db } = await makeTeam({
      setup: (team) => {
        const added = __addTask(team, { subject: '改接口', assignee: ALICE })
        added.task.status = 'in_progress'
        added.task.attempt = 1
        added.task.attemptId = 'att_task0003'
        taskId = added.task.id
      },
    })
    const { rt, agents } = makeRt({ root, db, agents: fakeAgents() })
    try {
      agents.register(SESSION[ALICE])
      await asAlice(memberTools(rt), 'team_update', {
        task_id: taskId,
        attempt_id: 'att_task0003',
        status: 'completed',
        summary: '改完了',
      })
      const { events } = await readEventsDetailed(root, TEAM)
      assert.equal(events.filter((event) => event.kind === 'group').length, 0)
    } finally {
      db.close()
    }
  })
})

// ---------------------------------------------------------------------------
// 工具结果必须是"lossless JSON"（真机 e2e 发现的无限重试）
// ---------------------------------------------------------------------------

test('★ team_post 的结果里不能有值为 undefined 的键（宿主会判非法，模型无限重试）', { timeout: TIMEOUT_MS }, async () => {
  const { root, db } = await makeTeam()
  try {
    const { rt, agents } = makeRt({ root, db, agents: fakeAgents() })
    agents.register(SESSION[ALICE])
    const { result } = await asAlice(memberTools(rt), 'team_post', { text: '你好' })
    assert.equal(result.ok, true, JSON.stringify(result))
    for (const [key, value] of Object.entries(result)) {
      assert.notEqual(value, undefined, `键 ${key} 的值是 undefined：宿主会判 tool 结果非法`)
    }
    const passed = await asAlice(memberTools(rt), 'team_post', { pass: true })
    assert.equal(passed.result.ok, true)
    assert.equal(typeof passed.result.token, 'string', '沉默时才带 token')
  } finally {
    db.close()
  }
})

// ===========================================================================
// 成员状态跟着任务走（用户 2026-12-04：架构师没活却报"正在干活"）
// ===========================================================================

describe('★ 收尾之后成员状态按名下任务回算', () => {
  test('team_update → completed：名下没有别的开放的活 → 成员回到 idle', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ setup: (team) => { team.agents[ALICE].status = 'working' } })
    try {
      const { taskId, attemptId } = await claimedTask(root, { status: 'in_progress' })
      const { rt } = makeRt({ root, db })
      const { result } = await asAlice(memberTools(rt), 'team_update', {
        task_id: taskId, attempt_id: attemptId, status: 'completed', summary: '做完了',
      })
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.equal((await onDisk(root)).agents[ALICE].status, 'idle', '★ 交掉最后一单 → 空闲')
    } finally {
      db.close()
    }
  })

  test('★ 并发 > 1：还有一条在跑 → 保持 working（不能一刀切成 idle）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ setup: (team) => { team.agents[ALICE].status = 'working' } })
    try {
      const first = await claimedTask(root, { id: 'k_00000001', status: 'in_progress', attemptId: 'att_000000aa' })
      await claimedTask(root, { id: 'k_00000002', status: 'in_progress', attemptId: 'att_000000bb' })
      const { rt } = makeRt({ root, db })
      const { result } = await asAlice(memberTools(rt), 'team_update', {
        task_id: first.taskId, attempt_id: first.attemptId, status: 'completed', summary: '第一条完了',
      })
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.equal((await onDisk(root)).agents[ALICE].status, 'working', '★ 另一条还在跑，他仍在干活')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// P2 / M3：team_cancel（取消自己名下的任意一条）
// ===========================================================================

describe('★ team_cancel：只能取消自己名下的，且真的停', () => {
  test('★ 取消自己名下的 in_progress → cancelled、work stopped、会话被中断', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { taskId } = await claimedTask(root, { status: 'in_progress' })
      const workId = (await taskOnDisk(root, taskId)).outgoing?.workId
      if (workId !== undefined) {
        await mutateTeam(root, TEAM, (team) => { team.tasks[taskId].outgoing = { workId } })
      }
      const { rt } = makeRt({ root, db })
      const cancelled = []
      const registry = {
        get: (id) => ({ id, status: 'running', cancel: (cause) => cancelled.push(cause) }),
      }
      const originalGet = rt.get
      rt.get = (name) => (name === 'agents' ? registry : originalGet(name))
      await mutateTeam(root, TEAM, (team) => { team.tasks[taskId].sessionId = SESSION[ALICE] })

      const { result } = await asAlice(memberTools(rt), 'team_cancel', { task_id: taskId, reason: '用户要求停' })
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.equal(result.status, 'cancelled')
      assert.equal(result.stoppedSession, true, '★ 会话被中断')
      assert.deepEqual(cancelled, [{ kind: 'user' }])
      const task = await taskOnDisk(root, taskId)
      assert.equal(task.status, 'cancelled')
      assert.equal(task.attemptId, null, '令牌清空：迟到的 team_update 不许改回去')
      assert.equal(task.failure?.message, '用户要求停')
    } finally {
      db.close()
    }
  })

  test('★ 取消**别人的**任务 → not-assignee，且任务一个字节都没动', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { taskId } = await claimedTask(root, { assignee: BOB })
      const { rt } = makeRt({ root, db })
      const { result } = await asAlice(memberTools(rt), 'team_cancel', { task_id: taskId })
      assert.equal(result.ok, false)
      assert.equal(result.code, 'not-assignee')
      const task = await taskOnDisk(root, taskId)
      assert.equal(task.status, 'in_progress', '别人的活不动')
    } finally {
      db.close()
    }
  })

  test('★ 取消已 completed 的任务 → 幂等成功，work 不动', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { taskId } = await claimedTask(root, { status: 'completed' })
      const { rt } = makeRt({ root, db })
      const { result } = await asAlice(memberTools(rt), 'team_cancel', { task_id: taskId })
      assert.equal(result.ok, true)
      assert.equal(result.alreadyTerminal, true)
      assert.equal(result.status, 'completed', '终态不变')
      assert.equal(result.settledWork, false)
    } finally {
      db.close()
    }
  })

  test('★ 重复取消 → 第二次幂等（不报错、不重复结算）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { taskId } = await claimedTask(root, { status: 'in_progress' })
      const { rt } = makeRt({ root, db })
      const first = await asAlice(memberTools(rt), 'team_cancel', { task_id: taskId })
      const second = await asAlice(memberTools(rt), 'team_cancel', { task_id: taskId })
      assert.equal(first.result.ok, true)
      assert.equal(second.result.ok, true, JSON.stringify(second.result))
      assert.equal(second.result.alreadyTerminal, true)
    } finally {
      db.close()
    }
  })

  test('★ 取消 pending 的任务 → 不用停会话（它还没开）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { taskId } = await claimedTask(root, { status: 'pending' })
      const { rt } = makeRt({ root, db })
      const { result } = await asAlice(memberTools(rt), 'team_cancel', { task_id: taskId })
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.equal(result.stoppedSession, false, '没有会话可停')
      assert.equal((await taskOnDisk(root, taskId)).status, 'cancelled')
    } finally {
      db.close()
    }
  })

  test('task_id 缺失 / 不存在 → 明确拒绝', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const defs = memberTools(rt)
      assert.equal((await asAlice(defs, 'team_cancel', {})).result.code, 'unknown-task')
      assert.equal((await asAlice(defs, 'team_cancel', { task_id: 'k_deadbeef' })).result.code, 'unknown-task')
    } finally {
      db.close()
    }
  })
})
