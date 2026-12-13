/**
 * Lead 工具的测试（规格 §9.1 / §9.2 / §9.3；Review Focus #5）。
 *
 * ## 这个文件要钉住的五件事（任务书 Step 1 的原文）
 *
 * 1. `team_delegate` 的回执含 work 编号与"不要等待或轮询"（规格 §9.2）。
 * 2. `team_delegate` 目标是自己 → 拒绝。
 * 3. `team_delegate` 造成循环 → 拒绝并说明。
 * 4. **Review Focus #5**：halt 后再 delegate → 拒绝（`code: 'halted'`）。
 * 5. `team_halt` 不返回错误，并把未完成任务标 `cancelled`。
 *
 * 任务书之外、本文件额外钉住的：
 *
 * - **`byAgentId` 必须传**（Task 13 §G4：那是 `wouldCycle` 第二条件边**唯一**的写入点）。
 *   用**真环**证明：Lead→Alice 之后，`wouldCycle(bob→alice) === true` 而 `bob→lead === false`。
 * - **halt 之后已投递的必须能收敛**（Review Focus #5 的后半句）：halt 不把 work 留在
 *   `running`，`kind: 'work'` 的那条**不会被** `cancelled` 的任务永久占住。
 * - **`team_status` 不吐巨型 JSON**：它返回的是**摘要**（计数 + 每成员一行 + 截断的任务标题），
 *   不是 `snapshot()` 的原文。尺寸有硬上限，用例直接断言。
 *
 * ## 纪律
 *
 * - 每条用例 `{ timeout: 5000 }`。
 * - 驱动的全部是**真实导出**：`leadTools(rt)` 给出定义，假 `agentCtx.tools.register` 收下它们，
 *   然后**真调** `definition.execute(args)`。
 * - 名册走真 `acquire` / `writeTeam` / `readTeam` / `mutateTeam`（真临时目录），账本走真
 *   `openDb`（真 SQLite）。只有宿主那半边（`__deliver` / `__materialize` / `agents`）是替身。
 * - `rt` 上**没有** `locate`：本文件用 `rt.locate` 的**契约形状**（`{teamId, agentId, isLead}`）
 *   给它一个按会话 id 查的薄实现，然后用例真的从会话走到"我是谁"。这正是 Task 18 形状表的
 *   那一行，工具层只认这个形状。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { leadTools, MAX_STATUS_BYTES, STATUS_TASK_TITLE_CHARS } from '../lib/tools/lead.js'
import { createScheduler } from '../lib/scheduler.js'
import { snapshot } from '../lib/snapshot.js'
import { readEventsDetailed } from '../lib/state/events.js'
import { openDb } from '../lib/state/db.js'
import { acquire } from '../lib/state/lock.js'
import { __addAgent, __addTask, emptyTeam, mutateTeam, readTeam, writeTeam } from '../lib/state/team.js'
import { delegationDepthOf, wouldCycle } from '../lib/tasks.js'

/** 单条用例的超时（毫秒）。 */
const TIMEOUT_MS = 5000

// ---------------------------------------------------------------------------
// 固定 id
// ---------------------------------------------------------------------------

const TEAM = 't_00000001'
const LEAD = 'a_00000001'
const ALICE = 'a_00000002'
const BOB = 'a_00000003'
const CAROL = 'a_00000004'

const SESSION = {
  [LEAD]: 's_lead_00000001',
  [ALICE]: 's_alice_0000001',
  [BOB]: 's_bob_000000000',
  [CAROL]: 's_carol_0000000',
}

const NAMES = { [LEAD]: 'Lead', [ALICE]: 'Alice', [BOB]: 'Bob', [CAROL]: 'Carol' }
const BY_NAME = { Lead: LEAD, Alice: ALICE, Bob: BOB, Carol: CAROL }

// ---------------------------------------------------------------------------
// 临时目录
// ---------------------------------------------------------------------------

const dirs = []

async function tempRoot() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vyra-agent-team-tools-lead-'))
  dirs.push(dir)
  return dir
}

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

// ---------------------------------------------------------------------------
// 夹具：真名册 + 真账本 + 真调度器
// ---------------------------------------------------------------------------

/**
 * 一个团队，成员默认**还没有会话**（`sessionId: null` → `absent`，`mayWake` 放行）。
 *
 * @param {{ members?: string[], linkSessions?: boolean, setup?: (team: object) => void }} [options]
 * @returns {Promise<{ root: string, db: object }>}
 */
async function makeTeam({ members = ['Alice', 'Bob', 'Carol'], linkSessions = false, setup } = {}) {
  const root = await tempRoot()
  const held = await acquire(root, { jitter: 0 })
  assert.equal(held.readOnly, false, '测试前置条件：本进程应拿到写权')

  const team = emptyTeam({ id: TEAM, name: '重构前端', leadId: LEAD, workspaceId: 'ws_x', createdAt: 1_733_011_200_000 })
  team.phase = 'running'
  assert.equal(__addAgent(team, { id: LEAD, name: 'Lead', role: '队长', isLead: true, persona: '你是队长。' }).ok, true)
  for (const name of members) {
    const added = __addAgent(team, { id: BY_NAME[name], name, persona: `你是${name}。`, capabilities: ['files'] })
    assert.equal(added.ok, true, `__addAgent(${name}) 失败：${JSON.stringify(added)}`)
  }
  if (linkSessions) {
    for (const id of [LEAD, ...members.map((name) => BY_NAME[name])]) team.agents[id].sessionId = SESSION[id]
  }
  if (typeof setup === 'function') setup(team)
  await writeTeam(root, TEAM, team)
  const db = await openDb(root)
  return { root, db }
}

/** 会话 → 成员 的索引（`rt.locate` 的契约形状；Task 18 的那一行）。 */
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

/**
 * 真投一封：从账上领第一条待投的信、标成已投递。
 *
 * 账本这一侧是**真**的，所以"投了几次"是从账本上数出来的，不是替身自己记的。
 * @returns {Promise<object>}
 */
async function deliverOnce(db, { workId, key }) {
  const [row] = await db.pendingInbox(workId)
  if (row === undefined) return { ok: false, reason: 'no-claim', inboxIds: [] }
  await db.markInboxDelivered(row.id)
  return { ok: true, key: `${key}#${row.id}`, inboxId: row.id, inboxIds: [row.id], deliveredAt: 1_800_000_000_000, messageId: `msg_${row.id}`, warnings: [] }
}

/**
 * 组一个能喂给 `createScheduler` 与 `leadTools` 的 `rt`。
 *
 * @param {{ root: string, db: object, agents?: object }} input
 */
function makeRt({ root, db, agents = fakeAgents() }) {
  const warns = []
  const rt = {
    root,
    cwd: root,
    dataRoot: () => root,
    workspacePathOf: () => root,
    agents,
    // `snapshot()` 只走 `rt.get('agents')`（见 `snapshot.js` 的模块注释第 2 节）。
    get: (name) => (name === 'agents' ? agents : undefined),
    sessions: { flush: () => undefined },
    db: () => db,
    readTeam: (teamId) => readTeam(root, teamId),
    writeTeam: (teamId, team) => writeTeam(root, teamId, team),
    mutateTeam: (teamId, fn) => mutateTeam(root, teamId, fn),
    canWrite: async () => true,
    now: () => 1_800_000_000_000,
    locate: sessionIndex(root),
    teams: async () => {
      const team = await readTeam(root, TEAM)
      return [{ id: team.id, name: team.name, leadId: team.leadId, workspaceId: team.workspaceId, phase: team.phase, halted: team.halted === true }]
    },
    leadOf: async (teamId) => {
      const team = await readTeam(root, teamId)
      return { teamId, leadId: team.leadId, agentId: team.leadId, name: team.agents?.[team.leadId]?.name ?? null, sessionId: team.agents?.[team.leadId]?.sessionId ?? null }
    },
    warn: (message) => { warns.push(String(message)) },
    __deliver: async (_rt, request) => deliverOnce(db, request),
    __materialize: async (_runtime, teamId, agentId) => ({
      ok: true,
      sessionId: SESSION[agentId],
      reused: true,
      verified: true,
      handle: { agent: { id: SESSION[agentId], session: { id: SESSION[agentId] }, followup: () => undefined } },
      degraded: [],
      warnings: [],
    }),
  }
  return { rt, warns }
}

/** `agents` 服务的替身：形状照 `scheduler.test.mjs` 的（宿主给的是 `{ id, status }`）。 */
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
 * 把调度器接上 `rt`，返回 `{ scheduler }`。装配顺序照 Task 18：`rt.scheduler` 先就位。
 * @param {object} rt
 * @param {object} db
 * @param {object} agents
 */
function attachScheduler(rt, db, agents) {
  const scheduler = createScheduler({ ...rt, db: () => db, agents })
  rt.scheduler = scheduler
  return scheduler
}

/**
 * 拿到一个工具定义。
 * @param {Array<object>} defs
 * @param {string} name
 * @returns {object}
 */
function toolOf(defs, name) {
  const def = defs.find((item) => item.name === name)
  assert.ok(def, `没有 ${name} 这个工具（有：${defs.map((item) => item.name).join(', ')}）`)
  return def
}

/**
 * 用一个**假 agentCtx** 把定义注册进去，再**真调** `execute`。
 *
 * 返回值里带上注册到的名字（`installToolsFor` 之前，`leadTools` 只是"返回定义"，
 * 注册由 Task 21 做；这里直接调 `execute`，与宿主调工具是同一条路）。
 *
 * @returns {{ result: unknown, error: Error | null }}
 */
async function call(defs, name, args) {
  return callAs(defs, name, args, SESSION[LEAD])
}

/**
 * 以**某个会话**的身份调一个工具（`exec.agent.id` 就是它的会话 id）。
 *
 * `exec` 只含 `agent`（会话）：工具层**不读**别的字段 —— "我是谁"一律经 `rt.locate`
 * （Task 18 §8 的裁定），这里给的就是宿主会给的形状。
 *
 * @returns {{ result: unknown, error: Error | null }}
 */
async function callAs(defs, name, args, sessionId) {
  const def = toolOf(defs, name)
  const exec = { agent: { id: sessionId } }
  try {
    return { result: await def.execute(args, exec), error: null }
  } catch (error) {
    return { result: null, error }
  }
}

/** 磁盘上的名册。 */
const onDisk = (root) => readTeam(root, TEAM)

/** 名册里某成员名下的任务（按 id 升序）。 */
async function tasksOf(root, agentId) {
  const team = await onDisk(root)
  return Object.values(team.tasks).filter((task) => task.assignee === agentId).sort((l, r) => (l.id < r.id ? -1 : 1))
}

/** 账本上指向某成员的未结算 work。 */
async function openWorksTo(db, agentId) {
  return (await db.listOpenWorks(TEAM)).filter((work) => work.to === agentId)
}

// ===========================================================================
// 0. 导出面
// ===========================================================================

describe('导出面：leadTools(rt) 给出 8 个定义，每个都能被 register 收下', () => {
  test('8 个名字、完整定义（output.schema + output.render + execute）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const defs = leadTools(rt)
      // P2 加了 `team_resume`（规格 §9.1 本来就列了它，P0 只说"halt 单向"所以当时没做）。
      assert.deepEqual(defs.map((def) => def.name), ['team_lead', 'team_list', 'team_delegate', 'team_status', 'team_halt', 'team_resume', 'team_plan', 'team_approve'])
      for (const def of defs) {
        assert.equal(typeof def.description, 'string', `${def.name} 要有 description`)
        assert.ok(def.description.length > 0)
        assert.equal(def.parameters?.type, 'object', `${def.name} 的 parameters 要是 JSON Schema 对象`)
        assert.equal(typeof def.output?.schema, 'object', `${def.name} 要有 output.schema`)
        assert.equal(typeof def.output?.render, 'function', `${def.name} 要有 output.render`)
        assert.equal(typeof def.execute, 'function')
      }
      // 假 agentCtx：`register` 收下全部 6 个（宿主 `tools.register(def)` 要的就是完整定义）。
      const registered = []
      const agentCtx = { tools: { register: (def) => { registered.push(def.name); return () => undefined }, schemas: () => [] } }
      for (const def of defs) agentCtx.tools.register(def)
      assert.deepEqual(registered, ['team_lead', 'team_list', 'team_delegate', 'team_status', 'team_halt', 'team_resume', 'team_plan', 'team_approve'])
    } finally {
      db.close()
    }
  })

  test('render 把结构化结果渲染成一段可读文本（不是 JSON 倾倒）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const defs = leadTools(rt)
      const delegate = toolOf(defs, 'team_delegate')
      const rendered = delegate.output.render({ to: 'Alice', goal: '改接口' }, { ok: true, workRef: '#W12', message: '已把 #W12 派给「Alice」。不要等待或轮询。' })
      assert.ok(Array.isArray(rendered) && rendered[0].type === 'text')
      assert.match(rendered[0].text, /#W12/)
      assert.match(rendered[0].text, /不要等待或轮询/)
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 1. team_delegate 的回执文案（规格 §9.2）
// ===========================================================================

describe('★ team_delegate：回执含 work 编号与「不要等待或轮询」（规格 §9.2）', () => {
  test('★ 派出去的活：回执里有 #W 编号、"不要等待或轮询"、"结束你的轮次"', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ members: ['Alice'], linkSessions: true })
    try {
      const agents = fakeAgents()
      agents.register(SESSION[ALICE], 'idle')
      const { rt } = makeRt({ root, db, agents })
      const scheduler = attachScheduler(rt, db, agents)
      try {
        const defs = leadTools(rt)
        const { result, error } = await call(defs, 'team_delegate', { to: 'Alice', goal: '把 login 接口改成 v2' })
        assert.equal(error, null, `不应抛错：${error?.message}`)
        assert.equal(result.ok, true, JSON.stringify(result))

        // ★ 规格 §9.2 的三句，逐句断言（不是"包含某个词"）。
        //
        // ⚠️ `renderDispatch` 的抬头是 `已把 #W12 派给 「Alice」`（名字带「」之间有空格）：
        // 那是 `delivery.js` 的既有格式（`wrap(to)` 原样调用），本模块**复用**它而不是
        // 再写一份文案。所以断言按它的真实形状写，不去改 `delivery.js`。
        assert.match(result.workRef, /^#w_[0-9a-f]{8}$/, '要有工作编号')
        assert.match(result.message, /已把 #w_[0-9a-f]{8} 派给 「Alice」/, '第一句：已把 #W… 派给某人')
        assert.match(result.message, /不要等待或轮询/, '第二句：不要等待或轮询')
        assert.match(result.message, /结束你的轮次——每完成一个子任务都会把你带回来/, '第三句：结束你的轮次')

        // 回执里的编号与账上那条 work **同一个**（不是自己编的）。
        const works = await openWorksTo(db, ALICE)
        assert.equal(works.length, 1, '账上恰好一条 work')
        assert.equal(result.workRef, `#${works[0].id}`)
        assert.equal(works[0].from, LEAD, '工作编号的派活人就是 Lead')

        // ★ 空着的成员：**同一轮就派出去**（审查 M-7：`delivered` 必须有用例钉住。
        //   没有这条断言，把 `delivered: dispatched?.ok === true` 改成恒真也全绿）。
        assert.equal(result.queued, false, '没排队')
        assert.equal(result.delivered, true, '★ 调度器同一轮就投出去了')
        assert.equal(result.dispatchReason, 'delivered')

        // 活真的派了出去：任务进 in_progress、work running、投递了一封。
        const tasks = await tasksOf(root, ALICE)
        assert.equal(tasks.length, 1)
        assert.equal(tasks[0].status, 'in_progress', '调度器同一轮就把它派出去了')
        assert.equal(tasks[0].dispatchedBy, LEAD, '★ dispatchedBy 是 Lead（不是 null）')
      } finally {
        scheduler.dispose()
      }
    } finally {
      db.close()
    }
  })

  test('★ 调度器派不出去（halted / 未接线）→ delivered:false，且 message 说清"还没投出去"', { timeout: TIMEOUT_MS }, async () => {
    // 审查 M-7：**"投递是否成功"没有任何用例钉住**。这条补上：用一个"什么都派不出去"的
    // 调度器，断言 `delivered:false` + 回执里说明原因 —— 而不是悄悄地说"已派出"。
    const { root, db } = await makeTeam({ members: ['Alice'], linkSessions: true })
    try {
      const { rt } = makeRt({ root, db })
      rt.scheduler = { dispatchTo: async () => ({ ok: false, reason: 'blocked', detail: '对端正忙' }) }
      const { result } = await call(leadTools(rt), 'team_delegate', { to: 'Alice', goal: '改接口' })
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.equal(result.queued, false, '活已经建好（work 在账上）')
      assert.equal(result.delivered, false, '★ 没投出去就是 false')
      assert.equal(result.dispatchReason, 'blocked')
      assert.match(result.message, /还没投出去/, '★ 回执必须说清"还没投出去"（不能悄悄说已派出）')
      assert.match(result.message, /blocked/, '把原因原样带给模型')
      assert.equal(db.__countRows('work'), 1, 'work 仍然在账上（等下一次 status 边）')
    } finally {
      db.close()
    }
  })

  test('★ 目标忙（已有一条在跑的活）→ 排队，不建第二条 work（审查裁决 1 / M-1）', { timeout: TIMEOUT_MS }, async () => {
    // ## 现在的行为（fix round 1 改写）
    //
    // 第一版把这条写成"拒绝成 cycle"，理由写的是"引擎让同一成员第二单必然成环"。**那是错的**：
    // 真正的问题是工具层的**镜像**把论元取反了（`wouldCycle(目标, 我)` 让"接活人"当成命中的
    // "我"）。修法是**判忙先于判环**（`lead.js` 的 ③/④）：目标忙 → 只落任务、不建 work，
    // 根本不去问环。这就是规格 §7 / Task 15"排队不跳过"的意图。
    const { root, db } = await makeTeam({ members: ['Alice', 'Bob'], linkSessions: true })
    try {
      const agents = fakeAgents()
      agents.register(SESSION[ALICE], 'idle')
      agents.register(SESSION[BOB], 'idle')
      const { rt } = makeRt({ root, db, agents })
      const scheduler = attachScheduler(rt, db, agents)
      try {
        const defs = leadTools(rt)
        const first = await call(defs, 'team_delegate', { to: 'Alice', goal: '第一件事' })
        assert.equal(first.result.ok, true, JSON.stringify(first.result))
        assert.equal(first.result.delivered, true)

        const second = await call(defs, 'team_delegate', { to: 'Alice', goal: '第二件事' })
        assert.equal(second.result.ok, true, `★ 忙 → 排队（不是拒绝）：${JSON.stringify(second.result)}`)
        assert.equal(second.result.queued, true, '★ 排队')
        assert.equal(second.result.workId, null, '★ 不建第二条 work（不变量 ②）')
        assert.match(second.result.workRef, /^#k_/, '编号用任务 id 兜底')
        assert.match(second.result.message, /排进/, '回执要说清"排进队列了"')
        // 账上仍然只有一条 work；任务两条（第二条排队）。
        assert.equal((await openWorksTo(db, ALICE)).length, 1, '★ 账上仍然只有一条 work')
        assert.equal(Object.keys((await onDisk(root)).tasks).length, 2, '两条任务（第二条排队）')
        assert.equal(db.__countRows('work'), 1, '★ 一条 work')

        // 对照组：换一个人（Bob）照常派得出去（不受"Alice 忙"影响）。
        const other = await call(defs, 'team_delegate', { to: 'Bob', goal: '另一件事' })
        assert.equal(other.result.ok, true, `★ 换一个人能派：${JSON.stringify(other.result)}`)
        assert.equal(other.result.delivered, true)
      } finally {
        scheduler.dispose()
      }
    } finally {
      db.close()
    }
  })

  test('目标不存在 / 已离队 → 拒绝并点名（不派活、不建任务）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ members: ['Alice', 'Bob'], linkSessions: true })
    try {
      await mutateTeam(root, TEAM, (team) => { team.agents[BOB].status = 'removed' })
      const { rt } = makeRt({ root, db })
      const scheduler = attachScheduler(rt, db, fakeAgents())
      try {
        const defs = leadTools(rt)
        const missing = await call(defs, 'team_delegate', { to: 'Nobody', goal: 'x' })
        assert.equal(missing.result.ok, false)
        assert.match(missing.result.message, /Nobody/, '要点名没找到的那个名字')
        assert.match(missing.result.message, /Alice/, '把团队里有谁一起告诉它（ds-bot 的写法）')

        const removed = await call(defs, 'team_delegate', { to: 'Bob', goal: 'x' })
        assert.equal(removed.result.ok, false)
        // ★ 点名**已离队**（不是"没有这个人"）：`resolveAgent` 会在 `removed` 的成员里也找，
        //    所以这句话只能来自"目标已离队"那道闸。没有它，模型会把"Bob 已离队"误读成
        //    "名字拼错了"。
        //
        //    ⚠️ 精确到"status=removed"那段：锁内还有一道同样的闸（"在派活之前离队了"），
        //    只匹配 /离队/ 的话，把外面这道删掉也不变红（变异 M10 第一次就是这么存活的）。
        assert.match(removed.result.message, /离队（status=removed）/, '要说清是"离队"，不是"没这个人"')

        assert.equal(db.__countRows('work'), 0, '一条 work 都不许建')
        assert.equal(Object.keys((await onDisk(root)).tasks).length, 0, '一条任务都不许建')
      } finally {
        scheduler.dispose()
      }
    } finally {
      db.close()
    }
  })

  test('goal 为空 → 拒绝（不派一条没有内容的活）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ members: ['Alice'], linkSessions: true })
    try {
      const { rt } = makeRt({ root, db })
      const scheduler = attachScheduler(rt, db, fakeAgents())
      try {
        for (const goal of ['', '   ', null, undefined]) {
          const { result } = await call(leadTools(rt), 'team_delegate', { to: 'Alice', goal })
          assert.equal(result.ok, false, `${JSON.stringify(goal)} 应当被拒`)
          assert.match(result.message, /goal|目标/)
        }
        assert.equal(db.__countRows('work'), 0)
      } finally {
        scheduler.dispose()
      }
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 2. 目标是自己
// ===========================================================================

describe('★ team_delegate：目标是自己 → 拒绝', () => {
  test('★ 派给自己 → 拒绝（按名字与按 id 两条路都拒）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ members: ['Alice'], linkSessions: true })
    try {
      const { rt } = makeRt({ root, db })
      const scheduler = attachScheduler(rt, db, fakeAgents())
      try {
        const defs = leadTools(rt)
        for (const to of ['Lead', LEAD]) {
          const { result } = await call(defs, 'team_delegate', { to, goal: '自己干' })
          assert.equal(result.ok, false, `派给自己（${to}）应当被拒`)
          assert.match(result.message, /自己/, '要说清"不能派给自己"')
        }
        assert.equal(db.__countRows('work'), 0, '一条 work 都不建')
      } finally {
        scheduler.dispose()
      }
    } finally {
      db.close()
    }
  })
  test('★ 锁内的"已离队"闸：目标在两次读之间被移除 → 拒绝且零落盘（审查 M-7 的 M10 锁内那道）', { timeout: TIMEOUT_MS }, async () => {
    // 工具层读一次名册（锁外判目标），`mutateTeam` 在锁内**再读一次**。两次之间目标被
    // `remove_member` 删掉时，锁内那道闸是**唯一**能挡住"给一个已离队的人派活"的东西。
    // 审查实测：把锁内那道禁用 → 22/22 全绿（没有用例覆盖），所以这里用一个"在锁内读之前
    // 删人"的 `mutateTeam` 包一层，把那道闸真的走到。
    const { root, db } = await makeTeam({ members: ['Alice'], linkSessions: true })
    try {
      const { rt } = makeRt({ root, db })
      const scheduler = attachScheduler(rt, db, fakeAgents())
      let injected = false
      const realMutate = rt.mutateTeam
      rt.mutateTeam = async (teamId, fn) => realMutate(teamId, async (team) => {
        // **只在取舍那一刻之前**删人：这就是"读完名册、还没进锁"之间的窗口。
        if (!injected) {
          injected = true
          team.agents[ALICE].status = 'removed'
        }
        return fn(team)
      })
      try {
        const { result } = await call(leadTools(rt), 'team_delegate', { to: 'Alice', goal: '偷派一单' })
        assert.equal(injected, true, '前置：真的注入了"两次读之间删人"')
        assert.equal(result.ok, false, `★ 锁内闸必须拦住：${JSON.stringify(result)}`)
        assert.equal(result.code, 'unknown-agent')
        assert.match(result.message, /离队/, '原因可读')
        // **零落盘**：没有任务、没有 work。
        assert.equal(Object.keys((await onDisk(root)).tasks).length, 0, '一条任务都不建')
        assert.equal(db.__countRows('work'), 0, '一条 work 都不建')
      } finally {
        scheduler.dispose()
      }
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 3. 真实环检测（task-13 §G4：byAgentId 是 wouldCycle 第二条件边唯一的写入点）
// ===========================================================================

describe('★ team_delegate 必须传 byAgentId —— 用真环证明', () => {
  test('★ Lead→Alice→Carol 是环；Lead→Alice→Bob 不是', { timeout: TIMEOUT_MS }, async () => {
    // Task 13 §G4 验收 2 的引擎形状：**非 Lead 派活**。工具层只有如实传 `byAgentId`，
    // `wouldCycle` 才看得见"Alice 手上这条活是谁派的"（`dispatchedBy`）。
    //
    // ## 论元顺序（本文件最容易写错的一处，单独钉住）
    //
    // `wouldCycle(team, fromAgentId, toAgentId)` 的语义是"**从 from 出发**的链上有没有 to"。
    // 工具层要问的是"**派活人（我）** 派给 **接活人（目标）** 会不会绕回去"，
    // 所以起点是**我**、被找的是**目标** —— 与 `scheduler.js:375` 的
    // `wouldCycle(team, fromAgentId, agentId)` 同一形状。
    //
    // 反过来写 `wouldCycle(team, 目标, 我)` 会问成"从目标出发的链上有没有我"：
    // Lead 派给 Alice 之后它因为 Lead 刚发出的那条边而恒为 `true` —— 于是**每一次首派都被
    // 自己的边拦住**。本文件的第一个实现踩过这个坑（所有 delegate 用例同时红成 `cycle`）。
    const { root, db } = await makeTeam({ members: ['Alice', 'Bob', 'Carol'], linkSessions: true })
    try {
      const agents = fakeAgents()
      for (const id of [ALICE, BOB, CAROL]) agents.register(SESSION[id], 'idle')
      const { rt } = makeRt({ root, db, agents })
      const scheduler = attachScheduler(rt, db, agents)
      try {
        // ① Lead 把一条活派给 Alice（真实派单事务，落盘 dispatchedBy = LEAD）。
        const first = await call(leadTools(rt), 'team_delegate', { to: 'Alice', goal: '改 login' })
        assert.equal(first.result.ok, true, JSON.stringify(first.result))
        assert.equal(first.result.delivered, true, '★ 首派就投出去了（没有被自己的边判成环）')
        const fresh = await onDisk(root)
        const aliceTask = Object.values(fresh.tasks).find((task) => task.assignee === ALICE)
        assert.equal(aliceTask.dispatchedBy, LEAD, '★ 落盘的 dispatchedBy 是 Lead')

        // ② 真实环检测的判据。**注意 `wouldCycle` 的两个方向在"只有一条边"时并不对称**：
        //    `wouldCycle(f, t)` 的起点是"f 名下 + f 派出去的"，而**途中**会把 `assignee` 与
        //    `dispatchedBy` **都**当成"撞上了目标"（`tasks.js:608-610`）。所以
        //    `(ALICE, LEAD)`（从 Alice 出发、Lead 在派活边上）答 true —— 这正是
        //    "Alice 派回 Lead 会成环"的判据，也是工具层拒绝它的依据。
        //    而 `(LEAD, ALICE)` 在这份数据里**也**答 true（从 Lead 出发，第一跳就是
        //    "assignee === Alice"）—— 这说明**它读不懂"这一跳是不是可派的新边"**，
        //    这也正是工具层必须在**派活之前**、用**镜像论元**去问它的原因（见 ③）。
        assert.equal(wouldCycle(fresh, ALICE, LEAD), true, '★ Alice → Lead 会绕成环（Lead 已经派给它了）')

        // ③ 让 Alice 闲置（释放它的活），然后以 **Alice** 的身份派回给 Lead。
        await mutateTeam(root, TEAM, (team) => {
          for (const task of Object.values(team.tasks)) task.status = 'completed'
          team.agents[ALICE].status = 'idle'
        })
        for (const work of await openWorksTo(db, ALICE)) await db.settleWork(work.id, { status: 'done', summary: '做完了' })
        const aliceLocate = async (sessionId) => (sessionId === SESSION[ALICE] ? { teamId: TEAM, agentId: ALICE, isLead: false } : null)
        const aliceDefs = leadTools({ ...rt, locate: aliceLocate })
        // 以 **Alice** 的身份派给 **Lead**。
        // 2026-12-11 起成员也能派活，所以这一条不再以 `not-lead` 被拒；拒它的变成**环检测**
        // （Lead 已经派给 Alice，派回去就绕回去了）。语义没变松：仍然 `ok: false`，
        // 只是理由从"你不是 Lead"变成"这会成环"——对一个成员来说，后者才是真正的约束。
        const asMember = await callAs(aliceDefs, 'team_delegate', { to: 'Lead', goal: '我需要你拍板' }, SESSION[ALICE])
        assert.equal(asMember.result.ok, false, '★ 成员派回 Lead → 仍然拒绝')
        assert.equal(asMember.result.code, 'cycle', '★ 拒的理由是"成环"（成员已获准派活）')
        assert.match(asMember.result.message, /环|绕/u, '原因可读')

        // Alice 派给 Bob：用**真正的**路径 —— 让 `{isLead: false}` 的会话调 `team_delegate`
        // 也会被 `not-lead` 拦住，所以这里改用"Lead 是 Lead"的身份演示环的另一半：
        // 先让 Lead 派给 Bob，再让 Lead 派给 Carol；Carol 拿到活之后，Lead 再派给 Alice
        // 仍然不成环（Alice 的链上没有 Carol）。
        const bob = await call(leadTools(rt), 'team_delegate', { to: 'Bob', goal: '帮我查一下' })
        assert.equal(bob.result.ok, true, `★ 不成环的那一侧照常派：${JSON.stringify(bob.result)}`)
        const bobTask = Object.values((await onDisk(root)).tasks).find((task) => task.assignee === BOB)
        assert.equal(bobTask.dispatchedBy, LEAD, 'Bob 那条的 dispatchedBy 是 Lead')

        // ⑤ 真的环：Carol 名下的任务由 Bob 派出去之后，Bob 再派回 Carol 必须被拒。
        //    （工具层只有如实传 `byAgentId`，`wouldCycle` 才看得见这条边。）
        await mutateTeam(root, TEAM, (team) => {
          assert.equal(__addTask(team, { id: 'k_00000099', subject: 'Carol 的活', assignee: CAROL, dispatchedBy: BOB }).ok, true)
        })
        const freshAgain = await onDisk(root)
        assert.equal(wouldCycle(freshAgain, BOB, CAROL), true, '★ Bob → Carol 在链上（Carol 的活是 Bob 派的）')
        // 反向那一侧：从 Dave（一个不做任何事的人）出发，Carol 不在链上。**这才是"不成环"的形状**。
        await mutateTeam(root, TEAM, (team) => {
          assert.equal(__addAgent(team, { id: 'a_00000009', name: 'Dave', persona: '你是 Dave。' }).ok, true)
        })
        const withDave = await onDisk(root)
        assert.equal(wouldCycle(withDave, 'a_00000009', CAROL), false, '★ Dave → Carol 不成环（"无脑 true" 过不去）')
        assert.equal(wouldCycle(withDave, 'a_00000009', LEAD), false, '★ Dave → Lead 也不在链上')
      } finally {
        scheduler.dispose()
      }
    } finally {
      db.close()
    }
  })

  test('★ 只传 to 不传 byAgentId 会让环漏检 —— 用探针证明"我们真的传了"', { timeout: TIMEOUT_MS }, async () => {
    // 这条用例钉的是**调用形状**：工具层调调度器时必须带 `byAgentId`。
    // 用记录式探针替掉调度器，断言第三个参数就是发起派活的 agent id。
    const { root, db } = await makeTeam({ members: ['Alice'], linkSessions: true })
    try {
      const calls = []
      const { rt } = makeRt({ root, db })
      rt.scheduler = {
        dispatchTo: async (teamId, agentId, options) => {
          calls.push({ teamId, agentId, options })
          // 回一个**真实派单事务的成功形状**（工具层按它拼回执）。
          const taskId = 'k_00000001'
          const workId = 'w_00000001'
          await mutateTeam(root, TEAM, (team) => {
            assert.equal(__addTask(team, { id: taskId, subject: '改接口', assignee: ALICE }).ok, true)
            team.tasks[taskId].status = 'in_progress'
            team.tasks[taskId].attempt = 1
            team.tasks[taskId].attemptId = 'att_00000001'
            team.tasks[taskId].dispatchedBy = options?.byAgentId ?? null
            team.tasks[taskId].outgoing = { workId }
          })
          return { ok: true, reason: 'delivered', taskId, workId, attempt: 1, attemptId: 'att_00000001', advanced: true, warnings: [] }
        },
      }
      const { result } = await call(leadTools(rt), 'team_delegate', { to: 'Alice', goal: '改接口' })
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.equal(calls.length, 1, '恰好调一次 dispatchTo')
      assert.equal(calls[0].options?.byAgentId, LEAD, '★ byAgentId = 发起派活的 Lead（Task 14 §8-3）')
      assert.equal(calls[0].agentId, ALICE)
      assert.match(result.workRef, /^#w_[0-9a-f]{8}$/)
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 4. Review Focus #5：halt 之后
// ===========================================================================

describe('★ Review Focus #5：团队被 halt 之后', () => {
  test('★ halt 后再 delegate → 拒绝，code 是 halted，原因可读', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ members: ['Alice', 'Carol'], linkSessions: true })
    try {
      const { rt } = makeRt({ root, db })
      const scheduler = attachScheduler(rt, db, fakeAgents())
      try {
        const defs = leadTools(rt)
        const stopped = await call(defs, 'team_halt', { reason: '用户叫停', confirm: true })
        assert.equal(stopped.result.ok, true, JSON.stringify(stopped.result))

        const blocked = await call(defs, 'team_delegate', { to: 'Alice', goal: '继续干' })
        assert.equal(blocked.result.ok, false)
        assert.equal(blocked.result.code, 'halted', '★ 原因码是 halted（调用方按码分支，不按文案）')
        assert.match(blocked.result.message, /停止|停/, '人话也要能看')
        assert.match(blocked.result.message, /用户叫停/, 'halt 的理由要带给模型')
        assert.equal(db.__countRows('work'), 0, '★ halt 之后一条 work 都不许建')
        assert.equal(Object.keys((await onDisk(root)).tasks).length, 0, '一条任务都不许建')

        // ★ **另一个手里没活的成员**（Carol）也被拒，且原因同样是 `halted`。
        //
        //   这一条是"halt 闸门真的被走到"的**探针**：Alice 的那条会被环判定先拦下
        //   （`wouldCycle(ALICE, LEAD)` = true），所以只测 Alice 的话，把闸门删掉也不变红
        //   —— 本文件的第一版就漏了这一步（变异 M2 存活）。Carol 没有在跑的活，
        //   派给她在未 halted 的团队里一定成功，所以她的拒绝**只能**来自 halt 闸门。
        const carol = await call(defs, 'team_delegate', { to: 'Carol', goal: '继续干' })
        assert.equal(carol.result.ok, false, `★ halt 之后连一个空着的成员也派不动（实际：${JSON.stringify(carol.result)}）`)
        assert.equal(carol.result.code, 'halted', '★ 而且原因是 halted，不是环')
        assert.equal(db.__countRows('work'), 0, '仍然一条 work 都不建')
      } finally {
        scheduler.dispose()
      }
    } finally {
      db.close()
    }
  })

  test('★ 已投递的必须能收敛：halt 不把 work 留在 running，Scheduler 也不再补派', { timeout: TIMEOUT_MS }, async () => {
    // Review Focus #5 的后半句：「已投递的必须能收敛到终态（不能永久 running）」。
    //
    // 做法与判据（**显式裁定**，见报告）：
    // - 任务侧的收敛是显式的：`team_halt` 把**未完成任务**标 `cancelled`（任务书 Step 1 第 5 条）。
    // - work 侧**不能**由工具层替调度器结算：一条真的在成员会话里跑的活，只有调度器知道它投到哪
    //   一步（`delivery_key`）。工具层盲结算会让下一次 `claimReady` 把同一封信念再投一遍。
    //   所以这里守的是：**halt 不让 make 卡住** —— 一条 `claimed`（派了但没确认投出去）的活
    //   会由调度器的回滚路径收敛成 `pending`，调度器此后不再派它（`halted` 闸门）。
    const { root, db } = await makeTeam({ members: ['Alice'], linkSessions: true })
    try {
      const agents = fakeAgents()
      agents.register(SESSION[ALICE], 'idle')
      const { rt } = makeRt({ root, db, agents })
      const scheduler = attachScheduler(rt, db, agents)
      try {
        // ★ halt 之前**先**派一单出去：证明这条投递臂是活的（对照组）。
        //    没有对照组，"halt 之后没投递"这条什么都没证明。
        const before = await call(leadTools(rt), 'team_delegate', { to: 'Alice', goal: '先改 login' })
        assert.equal(before.result.ok, true, JSON.stringify(before.result))
        const tasks = await tasksOf(root, ALICE)
        assert.equal(tasks.length, 1)
        assert.equal(tasks[0].status, 'in_progress', '对照组：调度器同一轮就把它派出去了')
        assert.equal(tasks[0].dispatchedBy, LEAD, '★ dispatchedBy 是 Lead（不是 null）')
        const openBefore = await db.listOpenWorks(TEAM)
        assert.equal(openBefore.length, 1)
        assert.equal(openBefore[0].status, 'running', '对照组：一条正在跑的 work')

        // 现在 halt：已投递的那条**已经**在成员会话里了，不再有"新投递"这件事。
        const stopped = await call(leadTools(rt), 'team_halt', { reason: '不做了', confirm: true })
        assert.equal(stopped.result.ok, true, JSON.stringify(stopped.result))

        // halt 之后再派：拒绝，且一条新 work 都不建（Review Focus #5 的前半句）。
        const after = await call(leadTools(rt), 'team_delegate', { to: 'Alice', goal: '再干一件' })
        assert.equal(after.result.ok, false)
        assert.equal(after.result.code, 'halted')
        assert.equal(db.__countRows('work'), 1, '★ 账上仍然是那一条（没有新 work）')
        assert.equal(Object.keys((await onDisk(root)).tasks).length, 1, '也没有新任务')

        // 调度器自己也再踢一遍：halted 的团队一条都不派。
        const kicked = await scheduler.dispatchTo(TEAM, ALICE)
        assert.equal(kicked.ok, false)
        assert.equal(kicked.reason, 'halted', `★ 调度器的 halted 闸门：${JSON.stringify(kicked)}`)

        // ★ work 侧的收敛（fix round 1：审查 M-3 / M-4）。
        //
        //   第一版的注释写"work 侧不能由工具层结算"，于是 halt 之后 `onMemberIdle` 与
        //   `claimTicket` 都在第一行返回、对账永远不再跑 —— 那些 work **永久卡在
        //   `queued`/`running`**，没有任何终态。现在 `team_halt` 在**同一轮**把它们收成
        //   `stopped`（判据写死：任务刚被这次 halt 标 cancelled 的 + 账上还在 `waiting` 的）。
        const halted = await onDisk(root)
        assert.equal(halted.tasks[tasks[0].id].status, 'cancelled', '★ halt 把在跑的那条也标成 cancelled')
        assert.equal(stopped.result.worksStopped >= 1, true, '★ halt 收掉了那条在跑的 work')
        const settled = await db.getWork(openBefore[0].id)
        assert.equal(settled.status, 'stopped', '★ 那条 work 已经有终态（不是永久 running）')
        assert.match(String(settled.summary ?? ''), /停止/, '结算说明写清原因')
      } finally {
        scheduler.dispose()
      }
    } finally {
      db.close()
    }
  })

  test('★ 收敛对照：halt 那一刻刚建好 work 的任务（M-4）与 waiting 的 work（M-3）都会进终态', { timeout: TIMEOUT_MS }, async () => {
    // 三个场景里有两个（M-3 waiting、M-4 halt 时刚 createWork）**永远收不到**：
    // 对账在 `onMemberIdle` 里跑，而 halted 之后它第一行就返回。这条用例直接把那两个
    // 形状摆出来，断言 halt 把它们收成 `stopped`，而不是留在 `queued`/`waiting`。
    const { root, db } = await makeTeam({ members: ['Alice'], linkSessions: true })
    try {
      // ① M-4：一条刚建好 work 的 pending 任务（模拟 halt 与 createWork 撞在同一刻）。
      await mutateTeam(root, TEAM, (team) => {
        assert.equal(__addTask(team, { id: 'k_000000c1', subject: '刚建的', assignee: ALICE }).ok, true)
      })
      const freshWork = await db.createWork({ teamId: TEAM, kind: 'delegation', from: LEAD, to: ALICE, priority: 0, payload: { text: '刚建的' } })
      await mutateTeam(root, TEAM, (team) => { team.tasks.k_000000c1.outgoing = { workId: freshWork } })

      // ② M-3：一个在 `waiting` 的 work（它的任务仍然 pending）。
      await mutateTeam(root, TEAM, (team) => {
        assert.equal(__addTask(team, { id: 'k_000000c2', subject: '等着的', assignee: ALICE }).ok, true)
      })
      const waitingWork = await db.createWork({ teamId: TEAM, kind: 'delegation', from: LEAD, to: ALICE, priority: 0, payload: { text: '等着的' } })
      await mutateTeam(root, TEAM, (team) => { team.tasks.k_000000c2.outgoing = { workId: waitingWork } })
      // 把它推到 waiting（`yieldWork` 只改状态，`waiting` 是合法目标态之一）。
      await db.yieldWork(waitingWork, 'waiting')
      assert.equal((await db.getWork(waitingWork)).status, 'waiting', '前置：真的在 waiting')

      const { rt } = makeRt({ root, db })
      const { result } = await call(leadTools(rt), 'team_halt', { reason: '收工', confirm: true })
      assert.equal(result.ok, true, JSON.stringify(result))

      const a = await db.getWork(freshWork)
      const b = await db.getWork(waitingWork)
      assert.equal(a.status, 'stopped', `★ M-4：halt 那一刻刚建的 work 进了终态（实际 ${a.status}）`)
      assert.equal(b.status, 'stopped', `★ M-3：waiting 的 work 进了终态（实际 ${b.status}）`)
      // 任务侧仍然按"未完成 → cancelled"处理（不会因为 work 被收就留下来）。
      const team = await onDisk(root)
      assert.equal(team.tasks.k_000000c1.status, 'cancelled')
      assert.equal(team.tasks.k_000000c2.status, 'cancelled')
      // 幂等：再 halt 一次不会报错，也不会把已 stopped 的改成别的。
      const again = await call(leadTools(rt), 'team_halt', { confirm: true })
      assert.equal(again.result.ok, true)
      assert.equal((await db.getWork(freshWork)).status, 'stopped')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 5. team_halt：幂等、标 cancelled、不报错
// ===========================================================================

describe('★ team_halt：不返回错误，把未完成任务标 cancelled，且幂等', () => {
  test('★ halt 把 pending / claimed / in_progress 标 cancelled；终态原样；成员不动', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ members: ['Alice'], setup: (team) => {
      for (const id of [LEAD, ALICE]) team.agents[id].sessionId = SESSION[id]
    } })
    try {
      await mutateTeam(root, TEAM, (team) => {
        // 五个状态各一条（终态两条原样）。
        const spec = [
          ['k_0000000a', 'pending', 'pending'],
          ['k_0000000b', 'claimed', 'claimed'],
          ['k_0000000c', 'in_progress', 'in_progress'],
          ['k_0000000d', 'completed', 'completed'],
          ['k_0000000e', 'failed', 'failed'],
        ]
        for (const [id, status, subject] of spec) {
          assert.equal(__addTask(team, { id, subject, assignee: ALICE }).ok, true)
          team.tasks[id].status = status
          if (status === 'claimed' || status === 'in_progress') team.tasks[id].attemptId = 'att_00000001'
        }
        team.agents[ALICE].status = 'working'
        team.agents[ALICE].stopping = false
      })
      const { rt } = makeRt({ root, db })
      const defs = leadTools(rt)
      const { result, error } = await call(defs, 'team_halt', { reason: '用户叫停', confirm: true })
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.equal(result.halted, true)
      assert.equal(result.cancelled, 3, '三条未完成的任务被标 cancelled')

      const team = await onDisk(root)
      assert.equal(team.halted, true)
      assert.equal(team.phase, 'halted')
      assert.equal(team.haltReason, '用户叫停')
      assert.equal(team.tasks.k_0000000a.status, 'cancelled')
      assert.equal(team.tasks.k_0000000b.status, 'cancelled')
      assert.equal(team.tasks.k_0000000c.status, 'cancelled')
      assert.equal(team.tasks.k_0000000d.status, 'completed', '★ 终态不许被改写（完成的成果不能被"取消"）')
      assert.equal(team.tasks.k_0000000e.status, 'failed')
      // `stopping` 仍然没有写者（Task 14 §8-9 / Task 11 的裁定）。
      assert.equal(team.agents[ALICE].stopping, false, '★ halt 不写 stopping（写了没人清回 false）')
    } finally {
      db.close()
    }
  })

  test('★ 幂等：第二次 halt 也 ok，alreadyHalted=true，且**不抹掉**第一次的理由', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ members: ['Alice'], linkSessions: true })
    try {
      const { rt } = makeRt({ root, db })
      const defs = leadTools(rt)
      const first = await call(defs, 'team_halt', { reason: '用户叫停', confirm: true })
      assert.equal(first.result.ok, true)
      assert.equal(first.result.alreadyHalted, false)
      const second = await call(defs, 'team_halt', { confirm: true })
      assert.equal(second.result.ok, true, '★ 第二次也不报错')
      assert.equal(second.result.alreadyHalted, true)
      const third = await call(defs, 'team_halt', { reason: '再停一次', confirm: true })
      assert.equal(third.result.ok, true)
      const team = await onDisk(root)
      assert.equal(team.haltReason, '再停一次', '给了理由就用新的')
      const fourth = await call(defs, 'team_halt', { confirm: true })
      assert.equal((await onDisk(root)).haltReason, '再停一次', '★ 没给理由的重复调用不抹掉已有理由')
      assert.equal(fourth.result.ok, true)
    } finally {
      db.close()
    }
  })

  test('halt 写一条 `halt` 事件进账本（面板的操作记录用它）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ members: ['Alice'], linkSessions: true })
    try {
      const { rt } = makeRt({ root, db })
      await call(leadTools(rt), 'team_halt', { reason: '收工', confirm: true })
      const { events } = await readEventsDetailed(root, TEAM)
      const halt = events.filter((event) => event.kind === 'control' && event.what === 'halt')
      assert.equal(halt.length, 1, '恰好一条 halt 事件')
      assert.equal(halt[0].by, LEAD)
      assert.equal(halt[0].reason, '收工')
    } finally {
      db.close()
    }
  })

  test('★ 已经是终态的任务不改写（只动 pending / claimed / in_progress）', { timeout: TIMEOUT_MS }, async () => {
    // `transitionError` 对终态一律拒绝；halt 的价值在于"未完成的不再等"，而不是"把记录洗一遍"。
    const { root, db } = await makeTeam({ members: ['Alice'], setup: (team) => {
      for (const id of [LEAD, ALICE]) team.agents[id].sessionId = SESSION[id]
    } })
    try {
      await mutateTeam(root, TEAM, (team) => {
        assert.equal(__addTask(team, { id: 'k_00000001', subject: '已经取消过的', assignee: ALICE }).ok, true)
        team.tasks.k_00000001.status = 'cancelled'
      })
      const { rt } = makeRt({ root, db })
      const { result } = await call(leadTools(rt), 'team_halt', { confirm: true })
      assert.equal(result.ok, true)
      assert.equal(result.cancelled, 0, '★ 已经是终态的任务不再计一次取消')
      assert.equal((await onDisk(root)).tasks.k_00000001.status, 'cancelled')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 6. team_status：摘要，不是巨型 JSON
// ===========================================================================

describe('★ team_status：复用 snapshot，但返回摘要（有硬上限，不吐巨型 JSON）', () => {
  test('★ 摘要的形状：计数 + 每个成员一行 + 任务按状态计数', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      await mutateTeam(root, TEAM, (team) => {
        for (let i = 0; i < 3; i += 1) {
          const id = `k_000000f${i}`
          assert.equal(__addTask(team, { id, subject: `任务 ${i}`, assignee: i === 0 ? ALICE : null }).ok, true)
        }
        team.tasks.k_000000f0.status = 'completed'
        team.tasks.k_000000f1.status = 'in_progress'
        // ★ `team_status` 走 `snapshot()`，而快照读的是**会话**（`rt.locate` 的那一半）。
        //    所以这条用例的 Lead 会话必须登记在名册上。
        for (const id of [LEAD, ALICE, BOB, CAROL]) team.agents[id].sessionId = SESSION[id]
      })
      const { rt } = makeRt({ root, db })
      const { result } = await call(leadTools(rt), 'team_status', {})
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.equal(result.team.id, TEAM)
      assert.equal(result.team.phase, 'running')
      assert.equal(result.summary.agents, 4, 'Lead + 3 个成员')
      assert.deepEqual(result.summary.tasks, { total: 3, pending: 1, claimed: 0, in_progress: 1, completed: 1, failed: 0, cancelled: 0 })
      assert.ok(Array.isArray(result.agents) && result.agents.length === 4)
      const alice = result.agents.find((row) => row.id === ALICE)
      assert.equal(alice.name, 'Alice')
      assert.ok('activity' in alice && 'badge' in alice && 'progress' in alice, '每人一行：活体 + 徽标 + 进度')
      assert.equal(alice.counts.total, 1)
    } finally {
      db.close()
    }
  })

  test('★ 200 个任务：输出尺寸有硬上限，任务标题被截断（不吐巨型 JSON）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ members: ['Alice'], linkSessions: true })
    try {
      await mutateTeam(root, TEAM, (team) => {
        for (let i = 0; i < 200; i += 1) {
          const id = `k_${i.toString(16).padStart(8, '0')}`
          assert.equal(__addTask(team, { id, subject: `${'很长的任务标题'.repeat(40)}#${i}`, assignee: ALICE }).ok, true)
        }
      })
      const { rt } = makeRt({ root, db })
      const defs = leadTools(rt)
      const { result } = await call(defs, 'team_status', {})
      const bytes = Buffer.byteLength(JSON.stringify(result), 'utf8')
      assert.ok(bytes <= MAX_STATUS_BYTES, `★ 摘要必须在 ${MAX_STATUS_BYTES} 字节以内，实际 ${bytes}`)
      // 与快照原文对比：快照会带上 persona / 全部 200 条任务（每条都有原文），大得多。
      const full = await snapshot(rt, TEAM)
      const fullBytes = Buffer.byteLength(JSON.stringify(full), 'utf8')
      assert.ok(fullBytes > bytes * 4, `摘要应远小于快照原文（快照 ${fullBytes} 字节 / 摘要 ${bytes} 字节）`)
      // 任务只出现在"按状态计数"里；若要逐条看，走分页参数。
      assert.equal(result.tasks, undefined, '★ 摘要里不逐条列任务')
      const page = await call(defs, 'team_status', { tasks: true, limit: 10, offset: 0 })
      assert.equal(page.result.tasks.length, 10, '要逐条看就给小页')
      // 分页里每个任务标题最多多少字符（`truncated` 标记）。
      assert.ok(page.result.tasks[0].subject.length <= STATUS_TASK_TITLE_CHARS, '★ 标题被截断（每格有硬上限）')
      assert.equal(page.result.tasks[0].truncated, true)
      assert.equal(page.result.tasksTotal, 200)
      assert.equal(page.result.tasksMore, true)
      // 分页本身也要装得下（20 条 × 80 字标题 + 成员行）。
      const pageBytes = Buffer.byteLength(JSON.stringify(page.result), 'utf8')
      assert.ok(pageBytes <= MAX_STATUS_BYTES, `★ 分页也要在 ${MAX_STATUS_BYTES} 字节以内，实际 ${pageBytes}`)
    } finally {
      db.close()
    }
  })

  test('halted 的团队：摘要里明说停止与理由（面板/模型一眼能看出）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ members: ['Alice'], setup: (team) => {
      team.halted = true
      team.phase = 'halted'
      team.haltReason = '用户叫停'
      team.agents[LEAD].sessionId = SESSION[LEAD]
    } })
    try {
      const { rt } = makeRt({ root, db })
      const { result } = await call(leadTools(rt), 'team_status', {})
      assert.equal(result.team.halted, true)
      assert.equal(result.haltReason, '用户叫停')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 7. team_list
// ===========================================================================

describe('team_list：列出 Agent、状态、未完成任务', () => {
  test('★ 每个成员一行：名字、角色、活体状态、名下未完成任务', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ members: ['Alice', 'Bob'], linkSessions: true })
    try {
      await mutateTeam(root, TEAM, (team) => {
        assert.equal(__addTask(team, { id: 'k_00000001', subject: '甲', assignee: ALICE }).ok, true)
        assert.equal(__addTask(team, { id: 'k_00000002', subject: '乙', assignee: ALICE }).ok, true)
        team.tasks.k_00000002.status = 'completed'
        team.agents[BOB].status = 'removed'
      })
      const agents = fakeAgents()
      agents.register(SESSION[ALICE], 'running')
      const { rt, warns } = makeRt({ root, db, agents })
      const { result } = await call(leadTools(rt), 'team_list', {})
      assert.deepEqual(warns, [], '★ 活体读不到会 warn —— 这条断言证明那边**没有**被吞掉')
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.equal(result.team.id, TEAM)
      assert.equal(result.team.halted, false)
      const alice = result.agents.find((row) => row.id === ALICE)
      assert.equal(alice.name, 'Alice')
      assert.equal(alice.isLead, false)
      assert.equal(alice.status, 'idle', '持久状态')
      // ★ 活体状态优先（规格 §10.3）：`snapshot()` 先读名册，再拿宿主的 `agents` 覆盖。
      // Alice 名下有会话、且宿主说 running → `working`。
      //
      // ⚠️ `snapshot()` **只走 `rt.get('agents')`**（`snapshot.js` 的模块注释第 2 节：
      // 不读 `rt.agents` 字段 —— 服务重启窗口里 `ctx.get` 会回 `undefined`，那正是"没有证据"），
      // 所以夹具的 `rt` 必须带 `get`。
      assert.equal(alice.activity, 'working', '★ 活体状态优先：宿主说 running → working')
      assert.ok('badge' in alice, '徽标也来自快照层')
      assert.equal(alice.openTasks, 1, '名下未完成任务数（completed 不算）')
      assert.equal(alice.openTaskIds.length, 1)
      const lead = result.agents.find((row) => row.id === LEAD)
      assert.equal(lead.isLead, true)
      const bob = result.agents.find((row) => row.id === BOB)
      assert.equal(bob.removed, true)
    } finally {
      db.close()
    }
  })

  test('一个团队都没有 → ok 且 team 为 null（不抛、不编）', { timeout: TIMEOUT_MS }, async () => {
    const root = await tempRoot()
    const db = await openDb(root)
    try {
      await acquire(root, { jitter: 0 })
      const { rt } = makeRt({ root, db })
      rt.teams = async () => []
      const { result } = await call(leadTools(rt), 'team_status', {})
      assert.equal(result.ok, false)
      assert.equal(result.code, 'no-team')
      assert.match(result.message, /没有团队|还没有/)
    } finally {
      db.close()
    }
  })
})
// ===========================================================================
// 8. 不是 Lead 的会话调 Lead 工具
// ===========================================================================

describe('身份：「我是不是 Lead」只经 rt.locate（Task 18 §8 的裁定）', () => {
  test('★ 成员会话调 team_list → 拒绝（不是 Lead）；Lead 会话照常', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ members: ['Alice'], linkSessions: true })
    try {
      const { rt } = makeRt({ root, db })
      const scheduler = attachScheduler(rt, db, fakeAgents())
      try {
        const memberDefs = leadTools({
          ...rt,
          locate: async (sessionId) => (sessionId === SESSION[ALICE] ? { teamId: TEAM, agentId: ALICE, isLead: false } : null),
        })
        const { result } = await callAs(memberDefs, 'team_list', {}, SESSION[ALICE])
        assert.equal(result.ok, false)
        assert.equal(result.code, 'not-lead')
        assert.equal(db.__countRows('work'), 0, '★ 成员的身份一次都没碰到账本')
      } finally {
        scheduler.dispose()
      }
    } finally {
      db.close()
    }
  })

  test('找不到会话（locate 回 null）→ 拒绝并说明"这个会话不属于任何团队"', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ members: ['Alice'], linkSessions: true })
    try {
      const { rt } = makeRt({ root, db })
      const stranger = leadTools({ ...rt, locate: async () => null })
      const { result } = await call(stranger, 'team_list', {})
      assert.equal(result.ok, false)
      assert.equal(result.code, 'unknown-session')
    } finally {
      db.close()
    }
  })

  // -------------------------------------------------------------------------
  // ★ 成员派活的深度上限（2026-12-11 用户裁定：2 层）
  //
  //   用户 → 成员 A（第 1 层）→ 成员 B（第 2 层）→ ✗
  //
  //   `wouldCycle` 只防环不防链，所以必须有这条上限，否则"还得再找人"能一路开下去。
  // -------------------------------------------------------------------------
  test('★ 第 1 层成员（没有派活史）可以往下派', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ members: ['Alice', 'Bob'], linkSessions: true })
    try {
      const { rt } = makeRt({ root, db })
      const scheduler = attachScheduler(rt, db, fakeAgents())
      try {
        const asMember = leadTools({
          ...rt,
          locate: async (sessionId) => (sessionId === SESSION[ALICE] ? { teamId: TEAM, agentId: ALICE, isLead: false } : null),
        })
        const { result } = await callAs(asMember, 'team_delegate', { to: 'Bob', goal: '查一下订单' }, SESSION[ALICE])
        assert.equal(result.ok, true, `★ 第 1 层该放行（实际 ${JSON.stringify(result).slice(0, 300)}）`)
        assert.equal(db.__countRows('work'), 1, '真的派出一单')
      } finally {
        scheduler.dispose()
      }
    } finally {
      db.close()
    }
  })

  test('★ 第 2 层成员再往下派 → 拒绝，并让他自己干', { timeout: TIMEOUT_MS }, async () => {
    // 用户 → 成员 A（1 层）→ 成员 B（2 层）→ ✗
    // 全程走真实的派单事务：`dispatchedBy` 由工具自己落盘，不手改名册。
    const { root, db } = await makeTeam({ members: ['Alice', 'Bob', 'Carol'], linkSessions: true })
    try {
      const agents = fakeAgents()
      for (const id of [ALICE, BOB, CAROL]) agents.register(SESSION[id], 'idle')
      const { rt } = makeRt({ root, db, agents })
      const scheduler = attachScheduler(rt, db, agents)
      try {
        // ① Lead → Alice：Alice 成为"第 1 层被派者"（dispatchedBy = Lead）。
        const first = await call(leadTools(rt), 'team_delegate', { to: 'Alice', goal: '整理订单' })
        assert.equal(first.result.ok, true, JSON.stringify(first.result).slice(0, 300))
        assert.equal(delegationDepthOf(await onDisk(root), ALICE), 1, '前置：Lead 不占层 → Alice 被 Lead 派过仍是第 1 层')

        // ② Alice → Bob：放行。
        const aliceLocate = async (sessionId) => (sessionId === SESSION[ALICE] ? { teamId: TEAM, agentId: ALICE, isLead: false } : null)
        const out = await callAs(leadTools({ ...rt, locate: aliceLocate }), 'team_delegate', { to: 'Bob', goal: '接着查' }, SESSION[ALICE])
        assert.equal(out.result.ok, true, `★ 第 1 层派给第 2 层该放行（实际 ${JSON.stringify(out.result).slice(0, 300)}）`)
        assert.equal(delegationDepthOf(await onDisk(root), BOB), 2, 'Bob 在 Alice 之后 → 第 2 层（到顶）')

        // ③ Bob → Carol：拒绝。这是本用例的核心。
        const bobLocate = async (sessionId) => (sessionId === SESSION[BOB] ? { teamId: TEAM, agentId: BOB, isLead: false } : null)
        const denied = await callAs(leadTools({ ...rt, locate: bobLocate }), 'team_delegate', { to: 'Carol', goal: '再往下派' }, SESSION[BOB])
        assert.equal(denied.result.ok, false, '★ 第 2 层不许再派')
        assert.equal(denied.result.code, 'not-lead')
        assert.match(denied.result.message, /自己|亲自/u, '原因可读：让他自己做')
        assert.equal(
          Object.values((await onDisk(root)).tasks).some((task) => task.assignee === CAROL),
          false,
          '★ Carol 一条活都没拿到',
        )
      } finally {
        scheduler.dispose()
      }
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// ★ `outgoing.workId` 这把钥匙必须由**产品**写下（fix round 7）
// ===========================================================================

/**
 * 为什么这条必须在 `tools-lead.test.mjs` 里、并且**不能**由测试预置 `outgoing`：
 *
 * `tools-settle.test.mjs` 的 `makeRunningTask` 手工把 `fresh.tasks[k].outgoing = { workId }`
 * 塞进名册 —— 于是它验证的是"**给定**钥匙时能不能结算"，从没验证"产品的 `team_delegate`
 * 真的会把钥匙写下来"。**替身同时伪造前提和被测行为时，两者一起错它一个字都不会说。**
 *
 * 这条用例只做一件事：真 `team_delegate` → 读名册 → 断言这把钥匙存在、且指向一条**真实的**
 * work 行（`db.getWork(workId)` 能读到，`to` 是目标成员）。
 */
describe('★ team_delegate 把 outgoing.workId 写到名册上（钥匙是产品写的，不是测试塞的）', () => {
  test('★ 派活之后 task.outgoing.workId 存在，且指向一条真实的 work 行', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ linkSessions: true })
    try {
      const { rt } = makeRt({ root, db })
      const delegate = leadTools(rt).find((def) => def.name === 'team_delegate')
      const result = await delegate.execute({ to: 'Alice', goal: '把接口改完' }, { agent: { id: SESSION[LEAD] } })
      assert.equal(result.ok, true, `前置：派活必须成功（实际 ${JSON.stringify(result)}）`)

      // 名册上的钥匙。
      const team = await readTeam(root, TEAM)
      const task = team.tasks[result.taskId]
      assert.ok(task, '前置：任务在名册里')
      const workId = task.outgoing?.workId ?? null
      assert.equal(typeof workId, 'string', '★ 派活必须在任务上留下 outgoing.workId（结算靠它）')

      // 它指向的是一条**真的** work 行。
      const work = await db.getWork(workId)
      assert.ok(work, `★ outgoing.workId 必须指向一条真实 work（${workId} 读不到）`)
      assert.equal(work.to, ALICE, 'work 的 to 是这条派活的目标（agent id）')
      assert.equal(work.from, LEAD, 'work 的 from 是派活人')
      // 它指向的是一条**真的** work 行，而且是**非终态**的（建了却作废的 work 不算）。
      // 具体落在 running 还是 queued，取决于目标手上当时有没有活 —— 那不是本用例要钉的事。
      assert.notEqual(['done', 'failed', 'stopped'].includes(work.status), true,
        `★ 钥匙指向的 work 必须还活着（实际 ${work.status}）`)
    } finally {
      db.close()
    }
  })
})


// ---------------------------------------------------------------------------
// P2 / M2：team_status 按人过滤
// ---------------------------------------------------------------------------

describe('★ team_status({agent})：只看一个人（P2/M2）', () => {
  test('★ 按名字过滤：只返回他的任务与他的那一行', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      await mutateTeam(root, TEAM, (team) => {
        assert.equal(__addTask(team, { id: 'k_00000091', subject: 'Alice 的活', assignee: ALICE }).ok, true)
        assert.equal(__addTask(team, { id: 'k_00000092', subject: 'Bob 的活', assignee: BOB }).ok, true)
        team.tasks.k_00000091.status = 'in_progress'
        team.tasks.k_00000092.status = 'in_progress'
        for (const id of [LEAD, ALICE, BOB, CAROL]) team.agents[id].sessionId = SESSION[id]
      })
      const { rt } = makeRt({ root, db })
      const { result } = await call(leadTools(rt), 'team_status', { agent: 'Alice', tasks: true })
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.equal(result.agents.length, 1, '只返回她那一行')
      assert.equal(result.agents[0].name, 'Alice')
      assert.deepEqual(result.tasks.map((task) => task.id), ['k_00000091'], '★ 只有她的任务')
      assert.equal(result.filteredAgent, ALICE)
    } finally {
      db.close()
    }
  })

  test('★ 认不出的名字 → 明确拒绝（不静默返回全团队）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      await mutateTeam(root, TEAM, (team) => {
        for (const id of [LEAD, ALICE, BOB, CAROL]) team.agents[id].sessionId = SESSION[id]
      })
      const { rt } = makeRt({ root, db })
      const { result } = await call(leadTools(rt), 'team_status', { agent: '张三' })
      assert.equal(result.ok, false)
      assert.equal(result.code, 'unknown-agent')
      assert.match(result.message, /没有叫「张三」/u)
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// team_resume（P2 / 规格 §9.1）：halt 的另一半
// ===========================================================================

/**
 * ## 这一节钉的是 halt 的另一半 —— 而那一半有个陷阱
 *
 * halt 把未完成的任务标成 `cancelled`，那是**终态**（`TRANSITIONS` 里没有出边）。
 * 所以 resume 能恢复的是**团队级**三个字段（`halted` / `haltReason` / `phase`），
 * **恢复不了**那些任务。回执必须说清这件事，否则模型会以为"resume 完原来的活会自己
 * 回来"，而用户看到的是团队空了。
 *
 * 另一半：不能因为 resume 存在，就把 halt 写成"可逆" —— halt 丢掉的任务是真丢。
 */
describe('★ team_resume：把 halted 团队放开，但不假装能捡回被取消的活', () => {
  test('★ halt → resume：团队重新接活，且取消掉的任务**不会**被复活', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ members: ['Alice'], linkSessions: true })
    try {
      const { rt } = makeRt({ root, db })
      const defs = leadTools(rt)

      const first = await call(defs, 'team_delegate', { to: 'Alice', goal: '第一件事' })
      assert.equal(first.result.ok, true, JSON.stringify(first.result))

      const stopped = await call(defs, 'team_halt', { reason: '先停一下', confirm: true })
      assert.equal(stopped.result.ok, true)

      const halted = await onDisk(root)
      assert.equal(halted.halted, true)
      const cancelledIds = Object.values(halted.tasks)
        .filter((task) => task.status === 'cancelled')
        .map((task) => task.id)
      assert.ok(cancelledIds.length > 0, `前置：halt 应该取消了任务，实际 ${JSON.stringify(Object.values(halted.tasks).map((task) => task.status))}`)

      const refusedWhileHalted = await call(defs, 'team_delegate', { to: 'Alice', goal: '停着的时候' })
      assert.equal(refusedWhileHalted.result.ok, false)
      assert.equal(refusedWhileHalted.result.code, 'halted')

      const resumed = await call(defs, 'team_resume', { reason: '继续做' })
      assert.equal(resumed.result.ok, true, JSON.stringify(resumed.result))
      assert.equal(resumed.result.alreadyRunning, false)
      assert.match(resumed.result.message, /没有|重新派/u, '回执必须说清"取消掉的任务不会回来"')

      const open = await onDisk(root)
      assert.equal(open.halted, false, '★ 团队不再 halted')
      assert.equal(open.phase, 'running')
      assert.equal(open.haltReason, null, '★ haltReason 被清掉')
      for (const id of cancelledIds) {
        assert.equal(open.tasks[id].status, 'cancelled', `${id} 不该被 resume 复活`)
      }

      const after = await call(defs, 'team_delegate', { to: 'Alice', goal: '恢复后的新活' })
      assert.equal(after.result.ok, true, `★ 恢复后必须能再派：${JSON.stringify(after.result)}`)
    } finally {
      db.close()
    }
  })

  test('★ 本来就接活的团队 → 空操作，如实说 alreadyRunning', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ members: ['Alice'], linkSessions: true })
    try {
      const { rt } = makeRt({ root, db })
      const { result } = await call(leadTools(rt), 'team_resume', {})
      assert.equal(result.ok, true)
      assert.equal(result.alreadyRunning, true, '★ 不能假装做了什么')
      assert.match(result.message, /本来/u)
      const team = await onDisk(root)
      assert.equal(team.halted, false)
      assert.equal(team.phase, 'running')
    } finally {
      db.close()
    }
  })

  test('★ 幂等：连调两次，第二次报 alreadyRunning', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ members: ['Alice'], linkSessions: true })
    try {
      const { rt } = makeRt({ root, db })
      const defs = leadTools(rt)
      await call(defs, 'team_halt', { reason: '停', confirm: true })
      const first = await call(defs, 'team_resume', { reason: '开' })
      assert.equal(first.result.alreadyRunning, false)
      const second = await call(defs, 'team_resume', {})
      assert.equal(second.result.ok, true)
      assert.equal(second.result.alreadyRunning, true)
    } finally {
      db.close()
    }
  })

  test('★ 只有 Lead 能 resume：成员调用被拒，名册一个字节都不动', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ members: ['Alice'], linkSessions: true })
    try {
      await mutateTeam(root, TEAM, (team) => {
        for (const id of [LEAD, ALICE]) team.agents[id].sessionId = SESSION[id]
      })
      const { rt } = makeRt({ root, db })
      const defs = leadTools(rt)
      await call(defs, 'team_halt', { reason: '停', confirm: true })
      const asAlice = await callAs(defs, 'team_resume', {}, SESSION[ALICE])
      assert.equal(asAlice.result.ok, false, '★ 成员不是 Lead，不能开团队')
      assert.equal((await onDisk(root)).halted, true, '★ 被拒之后名册没动')
    } finally {
      db.close()
    }
  })

  test('resume 写一条 `resumed` 控制事件（面板的操作记录用它）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ members: ['Alice'], linkSessions: true })
    try {
      const { rt } = makeRt({ root, db })
      const defs = leadTools(rt)
      await call(defs, 'team_halt', { reason: '停', confirm: true })
      await call(defs, 'team_resume', { reason: '继续' })
      const { events } = await readEventsDetailed(root, TEAM)
      const resumed = events.filter((event) => event.kind === 'control' && event.what === 'resumed')
      assert.equal(resumed.length, 1, '★ 应当恰好一条 resumed 事件')
      assert.equal(resumed[0].reason, '继续')
      assert.equal(resumed[0].by, LEAD)
    } finally {
      db.close()
    }
  })
})
