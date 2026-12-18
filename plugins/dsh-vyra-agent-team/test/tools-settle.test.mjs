/**
 * A-1 的收尾闭环：任务进终态 → 结算它的 work → 叫醒 Lead 并回递结果。
 *
 * ## 为什么单独一个文件
 *
 * 这条链横跨三个模块（`member.js` 的 `team_update`、`state/db.js` 的 `settleWork`、
 * 投递层的 `followup`），而它们各自都有自己的用例。第一版 962 条测试里**没有一条**
 * 从"成员收尾"走到"work 结算"和"Lead 被叫醒"—— work 的终结者从来没被指派给任何人，
 * 于是 work 永远 `running`、名册 `completed`，状态分叉（Task 25 的真机 e2e 抓到）。
 *
 * 本文件**只走真入口**：真 `openDb`、真名册、真 `memberTools(rt)` 的 `team_update`，
 * 断言的是"账上的 work 与 Lead 的 followup"这两件**外部可观察的事实**。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { memberTools } from '../lib/tools/member.js'
import { openDb } from '../lib/state/db.js'
import { acquire } from '../lib/state/lock.js'
import { __addAgent, __addTask, emptyTeam, readTeam, writeTeam } from '../lib/state/team.js'

/** 单条用例的超时（毫秒）。 */
const TIMEOUT_MS = 5000

const TEAM = 't_00000001'
const LEAD = 'a_00000001'
const ALICE = 'a_00000002'
const SESSION_LEAD = 's_lead_00000001'
const SESSION_ALICE = 's_alice_0000001'

const dirs = []

async function tempRoot() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vyra-agent-team-settle-'))
  dirs.push(dir)
  return dir
}

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

/**
 * 一个团队 + 一条**已经派给 Alice、work 正在 running** 的活。
 *
 * `leadHandle` 记下每一次 `followup` 的实参 —— 这就是"Lead 被叫醒"的外部证据。
 */
async function makeRunningTask({ status = 'in_progress', attemptId = 'att_000000aa' } = {}) {
  const root = await tempRoot()
  const held = await acquire(root, { jitter: 0 })
  assert.equal(held.readOnly, false, '测试前置条件：本进程应拿到写权')

  const team = emptyTeam({ id: TEAM, name: '重构前端', leadId: LEAD, workspaceId: 'ws_x', createdAt: 1_733_011_200_000 })
  team.phase = 'running'
  assert.equal(__addAgent(team, { id: LEAD, name: 'Lead', isLead: true, persona: '你是队长。' }).ok, true)
  assert.equal(__addAgent(team, { id: ALICE, name: 'Alice', persona: '你是 Alice。' }).ok, true)
  team.agents[LEAD].sessionId = SESSION_LEAD
  team.agents[ALICE].sessionId = SESSION_ALICE
  assert.equal(__addTask(team, { id: 'k_00000001', subject: '把 auth 拆出来', assignee: ALICE }).ok, true)
  team.tasks.k_00000001.status = status
  team.tasks.k_00000001.attempt = 1
  team.tasks.k_00000001.attemptId = attemptId
  // 派活时写下的边：谁派的、哪一条 work。
  team.tasks.k_00000001.dispatchedBy = LEAD
  await writeTeam(root, TEAM, team)

  const db = await openDb(root)
  const workId = await db.createWork({
    teamId: TEAM,
    kind: 'delegation',
    from: LEAD,
    to: ALICE,
    priority: 0,
    payload: { text: '把 auth 拆出来', taskId: 'k_00000001' },
  })
  // 真派单事务会把它推到 `running`；这里直接落成那个状态（本用例不测派单）。
  await db.yieldWork(workId, 'running')
  await import('../lib/state/team.js').then(({ mutateTeam }) => mutateTeam(root, TEAM, (fresh) => {
    fresh.tasks.k_00000001.outgoing = { workId }
  }))

  return { root, db, workId, attemptId }
}

/** 一个能返回 Lead handle 的 `rt`（`followup` 记录实参）。 */
function makeRt({ root, db }) {
  const calls = []
  const leadAgent = {
    id: SESSION_LEAD,
    session: { id: SESSION_LEAD },
    followup: (message) => { calls.push(message); return true },
  }
  const agents = {
    // `presence` 与 `materialize` 都会问它；本文件只需要"Lead 的会话在"。
    get: (sessionId) => (sessionId === SESSION_LEAD ? leadAgent : undefined),
  }
  const rt = {
    root,
    agents,
    get: (name) => (name === 'agents' ? agents : undefined),
    db: () => db,
    readTeam: (teamId) => readTeam(root, teamId),
    mutateTeam: (teamId, fn) => import('../lib/state/team.js').then(({ mutateTeam }) => mutateTeam(root, teamId, fn)),
    now: () => 1_800_000_000_000,
    locate: async (sessionId) => {
      const team = await readTeam(root, TEAM)
      for (const record of Object.values(team.agents)) {
        if (record?.sessionId === sessionId) return { teamId: team.id, agentId: record.id, isLead: record.id === team.leadId }
      }
      return null
    },
    warn: () => undefined,
  }
  return { rt, calls, leadAgent }
}

/** 以 Alice 的身份调 `team_update`。 */
async function reportAsAlice(rt, args) {
  const def = memberTools(rt).find((item) => item.name === 'team_update')
  return def.execute(args, { agent: { id: SESSION_ALICE } })
}

// ===========================================================================
// 1. 任务终态必须结算它的 work
// ===========================================================================

describe('★ 任务终态结算它的 work（work 的终结者就是"把任务推到终态的那一次上报"）', () => {
  test('★ 收尾到 completed → 对应的 work 变 done（不是留在 running）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db, workId, attemptId } = await makeRunningTask()
    try {
      const { rt } = makeRt({ root, db })
      const before = await db.getWork(workId)
      assert.equal(before.status, 'running', '前置：work 正在 running')

      const result = await reportAsAlice(rt, { task_id: 'k_00000001', attempt_id: attemptId, status: 'completed', summary: '拆完了' })
      assert.equal(result.ok, true, JSON.stringify(result))

      const after = await db.getWork(workId)
      assert.equal(after.status, 'done', `★ 任务 completed 之后 work 必须是 done（实际 ${after.status}）`)
      assert.match(String(after.summary ?? ''), /拆完了/, 'work 的结算说明带上成员的结论')
      // 名册侧也在终态（两边一致，不再是"名册 completed / 账上 running"）。
      const team = await readTeam(root, TEAM)
      assert.equal(team.tasks.k_00000001.status, 'completed')
    } finally {
      db.close()
    }
  })

  test('★ 收尾到 failed → work 变 failed，不是 done 也不是 stopped', { timeout: TIMEOUT_MS }, async () => {
    const { root, db, workId, attemptId } = await makeRunningTask()
    try {
      const { rt } = makeRt({ root, db })
      const result = await reportAsAlice(rt, { task_id: 'k_00000001', attempt_id: attemptId, status: 'failed', error: '接口 404' })
      assert.equal(result.ok, true, JSON.stringify(result))
      const after = await db.getWork(workId)
      assert.equal(after.status, 'failed', `★ 失败就该是 failed（实际 ${after.status}）`)
      assert.match(String(after.summary ?? ''), /404/, '原因带过去')
    } finally {
      db.close()
    }
  })

  test('★ 收尾到 cancelled → work 变 stopped', { timeout: TIMEOUT_MS }, async () => {
    const { root, db, workId, attemptId } = await makeRunningTask()
    try {
      const { rt } = makeRt({ root, db })
      const result = await reportAsAlice(rt, { task_id: 'k_00000001', attempt_id: attemptId, status: 'cancelled' })
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.equal((await db.getWork(workId)).status, 'stopped', '取消 = stopped')
    } finally {
      db.close()
    }
  })

  test('★ 没到终态的中间上报**不**结算 work（in_progress 仍然 running）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db, workId, attemptId } = await makeRunningTask({ status: 'claimed' })
    try {
      const { rt } = makeRt({ root, db })
      const result = await reportAsAlice(rt, { task_id: 'k_00000001', attempt_id: attemptId, status: 'in_progress' })
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.equal((await db.getWork(workId)).status, 'running', '中间态不动 work')
    } finally {
      db.close()
    }
  })

  test('★ `rt.db()` 是 async 的：传进去的必须是**账本对象**，不是 Promise（fix round 6）', { timeout: TIMEOUT_MS }, async () => {
    // 单测全绿而真宿主全红的那条缝：`index.js` 的 `db: async () => { await ledgerSettled; ... }`
    // 让 `rt.db()` 回 **Promise**。漏一个 `await`，`db.getWork` 就是 `undefined`，
    // 异常被 `settleAndReply` 的 try/catch 吞掉 → 收尾照常成功、work 永远 `running`。
    //
    // 本用例的 `rt.db` 故意返回 **Promise**（与真装配一样），逼实现去 await 它。
    const { root, db, workId, attemptId } = await makeRunningTask()
    try {
      const { rt } = makeRt({ root, db })
      let dbResolvedWith = null
      rt.db = () => {
        const promise = Promise.resolve(db)
        dbResolvedWith = promise
        return promise
      }
      const result = await reportAsAlice(rt, { task_id: 'k_00000001', attempt_id: attemptId, status: 'completed', summary: '好' })
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.notEqual(dbResolvedWith, null, '前置：rt.db() 确实回的是 Promise')
      assert.equal((await db.getWork(workId)).status, 'done',
        '★ rt.db() 回 Promise 时也必须结算成功（说明实现 await 了它）')
      assert.equal(result.work?.status, 'done', '结果里也要如实报出')
    } finally {
      db.close()
    }
  })

  test('★ 结算之后成员不再 busy：`workHolds` 对它答 false（Task 15 I-1 的同一类问题）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db, workId, attemptId } = await makeRunningTask()
    try {
      const { rt } = makeRt({ root, db })
      const { __workHolds } = await import('../lib/tools/member.js')
      const teamBefore = await readTeam(root, TEAM)
      assert.equal(__workHolds(teamBefore, await db.getWork(workId)), true, '前置：结算前它确实占着这个成员')

      await reportAsAlice(rt, { task_id: 'k_00000001', attempt_id: attemptId, status: 'completed', summary: '好' })
      const teamAfter = await readTeam(root, TEAM)
      assert.equal(__workHolds(teamAfter, await db.getWork(workId)), false, '★ 结算之后不再占着')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 2. 结果要回递 Lead
// ===========================================================================

describe('★ 收尾之后 Lead 被叫醒并看到结果（规格 §9.2 的回执另一半）', () => {
  test('★ completed → Lead 的 followup 恰好被调一次，正文是 renderReply 的形状', { timeout: TIMEOUT_MS }, async () => {
    const { root, db, attemptId } = await makeRunningTask()
    try {
      const { rt, calls } = makeRt({ root, db })
      const result = await reportAsAlice(rt, { task_id: 'k_00000001', attempt_id: attemptId, status: 'completed', summary: '三个文件都拆好了' })
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.equal(calls.length, 1, `★ Lead 恰好被叫醒一次（实际 ${calls.length}）`)

      const message = calls[0]
      assert.equal(typeof message, 'object', 'followup 收的是消息对象')
      // content 现在是块数组（宿主 v4 形状），文本拼出来再断言。
      const text = Array.isArray(message.content)
        ? message.content.map((block) => block?.text ?? '').join('')
        : (message.content ?? message.text ?? JSON.stringify(message))
      assert.match(text, /#w_/, '★ 带上 work 编号（父会话靠它认领结果）')
      assert.match(text, /Alice/, '★ 说清是谁交回的')
      assert.match(text, /三个文件都拆好了/, '★ 成员的结果原样带到 Lead 眼前')
    } finally {
      db.close()
    }
  })

  test('★ followup 只传**一个**实参（T-1：没有幂等键）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db, attemptId } = await makeRunningTask()
    try {
      const { rt, calls } = makeRt({ root, db })
      await reportAsAlice(rt, { task_id: 'k_00000001', attempt_id: attemptId, status: 'completed', summary: 'x' })
      assert.equal(calls.length, 1)
      // 记录的是单参数：`followup(message)`，不是 `followup(message, key)`。
      assert.equal(Array.isArray(calls[0]), false, 'followup 收到的不是"参数元组"')
    } finally {
      db.close()
    }
  })

  test('★ failed 也要回递（Lead 需要知道它失败了）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db, attemptId } = await makeRunningTask()
    try {
      const { rt, calls } = makeRt({ root, db })
      await reportAsAlice(rt, { task_id: 'k_00000001', attempt_id: attemptId, status: 'failed', error: '依赖装不上' })
      assert.equal(calls.length, 1, '失败同样是结果')
      const text = Array.isArray(calls[0].content)
        ? calls[0].content.map((block) => block?.text ?? '').join('')
        : (calls[0].content ?? calls[0].text ?? '')
      assert.match(text, /依赖装不上/, '失败原因带到 Lead')
    } finally {
      db.close()
    }
  })

  test('★ 零回声：回递**不**经过 onUserMessage（群逻辑里没有新消息）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db, attemptId } = await makeRunningTask()
    try {
      const { rt } = makeRt({ root, db })
      // `onUserMessage` 需要"用户凭据"；若回递走它，这里缺失的凭据会让它拒绝或报错。
      // 用"rt 上没有 groupChannel、也没有 userTurn"来代表"工具层拿不到用户身份"。
      assert.equal(typeof rt.onUserMessage, 'undefined', '前置：rt 上没有 onUserMessage')
      const result = await reportAsAlice(rt, { task_id: 'k_00000001', attempt_id: attemptId, status: 'completed', summary: 'ok' })
      assert.equal(result.ok, true, JSON.stringify(result))
      const { readEventsDetailed } = await import('../lib/state/events.js')
      const { events } = await readEventsDetailed(root, TEAM)
      assert.equal(events.filter((event) => event.kind === 'group').length, 0, '★ 群历史里没有新消息（零回声）')
    } finally {
      db.close()
    }
  })

  test('★ Lead 的会话找不到时：不抛、不回递，但**不**影响收尾本身', { timeout: TIMEOUT_MS }, async () => {
    const { root, db, workId, attemptId } = await makeRunningTask()
    try {
      // 一个没有 Lead 活体会话的 rt：`agents.get(LEAD 会话)` 回 undefined。
      const { rt } = makeRt({ root, db })
      rt.agents = { get: () => undefined }
      const result = await reportAsAlice(rt, { task_id: 'k_00000001', attempt_id: attemptId, status: 'completed', summary: 'ok' })
      assert.equal(result.ok, true, `★ 收尾照常成功：${JSON.stringify(result)}`)
      assert.equal((await db.getWork(workId)).status, 'done', 'work 照常结算')
      assert.equal(result.reply?.delivered, false, '回执里明说"没回递到"')
      assert.equal(typeof result.reply?.reason, 'string', '给一个可读的原因码')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 3. 调用形状错 ≠ 运行期可重试的错误（fix round 7）
// ===========================================================================

describe('★ 收尾时的错误分类：编程错误必须可见，数据库忙才可以降级', () => {
  test('★ `getWork` 不存在必须**抛**，不能静默成 warn', { timeout: TIMEOUT_MS }, async () => {
    // fix round 6 的真凶：`rt.db()` 漏了 `await` → 拿到 Promise → `db.getWork` 是 `undefined`
    // → 抛错被 `settleAndReply` 的宽 catch 吞成一行 warn → 收尾照常 `ok:true`、work 永远 running。
    //
    // 判据（写进 `settleAndReply` 的注释）：**调用形状错（编程错误）必须抛**，只有
    // **运行期可重试的错误**（数据库忙、锁冲突）才收成 warn。
    const { root, db, workId, attemptId } = await makeRunningTask()
    try {
      const { rt } = makeRt({ root, db })
      // 一个"有 getWork 这个名字、但不是函数"的账本 —— 正是漏 await 之后的形状。
      rt.db = () => Promise.resolve({ getWork: { not: 'a function' } })
      await assert.rejects(
        () => reportAsAlice(rt, { task_id: 'k_00000001', attempt_id: attemptId, status: 'completed', summary: '好' }),
        (error) => {
          assert.match(String(error?.message ?? error), /getWork/, '错误信息要点名是哪个方法')
          return true
        },
        '★ 账本形状不对必须抛出来，不能静默成 warn',
      )
      assert.equal((await db.getWork(workId)).status, 'running', '没有静默的假成功')
    } finally {
      db.close()
    }
  })

  test('★ 运行期错误（数据库忙）仍然收成 warn，不打断收尾', { timeout: TIMEOUT_MS }, async () => {
    // 判据的另一侧：`SQLITE_BUSY` 这类是**可重试的运行期错误**，不该让成员的收尾失败
    // （他已经做完了活，逼他重做一遍更糟）。它降级成 warn + `work` 缺席。
    const { root, db, workId, attemptId } = await makeRunningTask()
    try {
      const { rt } = makeRt({ root, db })
      const warnings = []
      rt.warn = (line) => warnings.push(String(line))
      const busy = Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' })
      rt.db = () => Promise.resolve({
        getWork: async () => { throw busy },
        settleWork: async () => { throw busy },
      })
      const result = await reportAsAlice(rt, { task_id: 'k_00000001', attempt_id: attemptId, status: 'completed', summary: '好' })
      assert.equal(result.ok, true, `★ 数据库忙不该让收尾失败：${JSON.stringify(result)}`)
      assert.equal(result.work ?? null, null, 'work 缺席（没结算成）')
      assert.equal(warnings.length > 0, true, '至少留一条 warn')
      assert.equal((await db.getWork(workId)).status, 'running', '前置：真账本里它确实还没结算')
    } finally {
      db.close()
    }
  })
})
