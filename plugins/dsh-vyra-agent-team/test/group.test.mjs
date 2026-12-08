/**
 * 群会话逻辑（规格 §8.1–§8.5）的测试。
 *
 * ## 这个文件要钉住的七件事
 *
 * 1. **admin-first**：没有 `@` 只有 Lead 答；`@` 了谁就谁答（§8.2）。
 * 2. **零回声**（§8.5）：成员说的话**绝不**因为正文里有 `@Name` 就产生新 work。
 *    这一条不是靠"记得别调"，而是靠结构 —— `postToGroup` 的代码路径里根本没有
 *    `onUserMessage`，也没有 `createWork`。用例 `★ 零回声` 用一个**故意被装成炸弹**的
 *    投递替身来钉它：只要那条路径上出现了第二次投递，用例就会炸。
 * 3. **用户能看见原因**：`@` 了不存在的人 → 回退给 Lead，而且原因在返回值里
 *    （`notices`），不只是日志。
 * 4. **广播**：`@all` / `@所有人` 的答案必须与 agents 一起取用（Task 8 的裁定）；
 *    广播**不给 Lead 建活**（Lead 在群里始终看得见，给它派活等于让它在群会话里
 *    自问自答，而且它与用户直接说话的那一路重复）。
 * 5. **halt / staged**：拒绝并说明原因，不静默吞掉。
 * 6. **同成员二次派活**：**排队**（进入该成员的任务队列），不跳过 —— 而真实排队的动作
 *    由调度器在成员下一轮闲置时完成，所以用例用**真调度器**证明"第二轮会派出去"。
 * 7. **`isPass` 只是兜底**：`[PASS]` 必须**独占一行**且不与其他散文混排；"我建议不要用
 *    [PASS]" 不是沉默。
 *
 * ## 纪律
 *
 * - 每条用例都带 `{ timeout: 5000 }`（Task 14 的教训：一条挂起会拖死整套）。
 * - 名册走**真的** `acquire` / `writeTeam` / `readTeam` / `mutateTeam`（真临时目录），
 *   账本走**真的** `openDb`（真 SQLite）。只有宿主那一侧（`__deliver` / 投递对象）是替身。
 * - 每次写完都**从磁盘读回来**再断言，不读内存夹具。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { DELIVERY_FAILURE } from '../lib/delivery.js'
import {
  GROUP_REFUSAL,
  IDLE_ACTION,
  MAX_TEXT,
  PASS_TOKEN,
  ROUTING,
  createGroup,
  channelDiagnostics,
  createGroupChannel,
  isPass,
  onMemberIdle,
  onUserMessage,
  postToGroup,
  whoAnswers,
} from '../lib/group.js'
import { createScheduler } from '../lib/scheduler.js'
import { openDb } from '../lib/state/db.js'
import { readEventsDetailed } from '../lib/state/events.js'
import { acquire } from '../lib/state/lock.js'
import { __addAgent, __addTask, emptyTeam, mutateTeam, readTeam, writeTeam } from '../lib/state/team.js'

/** 单条用例的超时（毫秒）：够慢的机器也跑得完，但挂起立刻可见。 */
const TIMEOUT_MS = 5000

/**
 * 用例是"用户那一侧"：{@link createGroupChannel} 给出一个绑定了**某个 rt** 的通道。
 * 每个用例用的是 `rt`（`makeRt` 造的那个），所以这里按 rt 缓存。
 *
 * @type {WeakMap<object, object>}
 */
const CHANNELS = new WeakMap()

/**
 * 拿这个 rt 对应的用户通道（= "这是人类用户说的话" 的凭据来源）。
 * @param {object} rt
 * @returns {{ say: (teamId: string, text: string, options?: object) => Promise<object> }}
 */
function channelFor(rt) {
  let ch = CHANNELS.get(rt)
  if (ch === undefined) {
    ch = createGroupChannel(rt)
    CHANNELS.set(rt, ch)
  }
  return ch
}

/** 简写：在这个 rt 上以**用户身份**说一句话。 */
const say = (rt, teamId, text, options) => channelFor(rt).say(teamId, text, options)

// ---------------------------------------------------------------------------
// 固定 id：断言里读起来是"谁"，而不是一串随机 hex
// ---------------------------------------------------------------------------

const TEAM = 't_00000001'
const LEAD = 'a_00000001'
const ALICE = 'a_00000002'
const BOB = 'a_00000003'
const CAROL = 'a_00000004'

/** 成员 → 会话 id（假注册表用）。 */
const SESSION = {
  [LEAD]: 's_lead_00000001',
  [ALICE]: 's_alice_0000001',
  [BOB]: 's_bob_000000000',
  [CAROL]: 's_carol_0000000',
}

const NAMES = { [LEAD]: 'Lead', [ALICE]: 'Alice', [BOB]: 'Bob', [CAROL]: 'Carol' }

// ---------------------------------------------------------------------------
// 临时目录与真名册
// ---------------------------------------------------------------------------

const dirs = []

async function tempRoot() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vyra-agent-team-group-'))
  dirs.push(dir)
  return dir
}

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

/**
 * 建一个「本进程持有写权」的数据根目录，并落一份真团队。
 *
 * `phase` 默认 `running`（真实建立流程里团队先 `staged`，批准之后才是 `running`）：
 * 每条用例都拿到一个「能接话」的团队，测 staging 的那两条自己改成 `staged`。
 *
 * 成员**不带 `sessionId`**：还没物化（`activityDetailOf` 的 `absent`）。这样"派活"这条
 * 路径不会被"活体说它正在跑"挡住 —— 那属于调度器的用例（`scheduler.test.mjs`），
 * 这里要测的是"谁答、建了什么"。需要活体的用例自己把 `sessionId` 补上。
 *
 * @param {{ members?: string[], setup?: (team: object) => void }} [options]
 * @returns {Promise<{ root: string, db: object }>}
 */
async function makeTeam({ members = ['Alice', 'Bob', 'Carol'], setup } = {}) {
  const root = await tempRoot()
  const held = await acquire(root, { jitter: 0 })
  assert.equal(held.readOnly, false, '测试前置条件：本进程应拿到写权')

  const team = emptyTeam({ id: TEAM, name: '重构前端', leadId: LEAD, workspaceId: 'ws_x', createdAt: 1_733_011_200_000 })
  team.phase = 'running'
  assert.equal(__addAgent(team, { id: LEAD, name: 'Lead', role: '队长', isLead: true, persona: '你是队长。' }).ok, true)
  const ids = { Alice: ALICE, Bob: BOB, Carol: CAROL }
  for (const name of members) {
    const added = __addAgent(team, { id: ids[name], name, persona: `你是${name}。`, capabilities: ['files'] })
    assert.equal(added.ok, true, `__addAgent(${name}) 失败：${JSON.stringify(added)}`)
  }
  if (typeof setup === 'function') setup(team)
  await writeTeam(root, TEAM, team)
  const db = await openDb(root)
  return { root, db }
}

/**
 * 真调度器要吃的 `rt`：在这个用例的**真**账本、**真**名册、**真** `__deliver` 上跑。
 *
 * `__deliver` 走 {@link deliverOnce}（真读租约、真写 `delivered_at`），不是"永远成功"的
 * 替身 —— 投递成立与否由账本决定。
 *
 * @param {object} rt - `makeRt` 造的那个（提供 root / cwd / workspacePathOf / agents）。
 * @param {object} db
 * @param {object} agents - `fakeAgents()` 的那个。
 * @returns {object} 可以直接喂给 `createScheduler` 的 rt。
 */
function schedulerRig(rt, db, agents) {
  return {
    ...rt,
    root: rt.root,
    cwd: rt.cwd,
    db: () => db,
    readTeam: (teamId) => readTeam(rt.root, teamId),
    mutateTeam: (teamId, fn) => mutateTeam(rt.root, teamId, fn),
    agents,
    sessions: { flush: () => undefined },
    workspacePathOf: rt.workspacePathOf,
    warn: () => undefined,
    now: () => 1_800_000_000_000,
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
}

/**
 * 让这个成员名下的 work 到达"真的可派"：`queued` **且**还有一封没投的信。
 *
 * 群逻辑建出来的 work 是 `queued` + 一封 `request` 信；这里如果它已经被领走
 * （`running`），就退回 `queued` 再造一封新信 —— 这是"用户又说了一句、而上一轮已经
 * 投递完毕"的真实形状，也是 `claimReady` 唯一会领它的形状。
 *
 * 提在 `describe` 外面（不在任何用例的闭包里）：它被多个小节用到，写在某个小节里会让
 * 别的小节拿不到（`ReferenceError` 而不是逻辑失败，最容易看错）。
 *
 * @returns {Promise<string | null>} 那条 work 的 id。
 */
async function makeDispatchable(db, teamId, agentId) {
  const open = (await db.listOpenWorks(teamId)).filter((work) => work.to === agentId)
  if (open.length === 0) return null
  const work = open[0]
  if (work.status === 'running') {
    await db.yieldWork(work.id, 'queued')
    await db.appendInbox(work.id, 'note', { text: '（用户又说了一句）' })
  }
  return work.id
}

const onDisk = (root) => readTeam(root, TEAM)

/**
 * 模拟"成员做完了这一轮"：任务进 `completed`、work 结算掉、成员回 `idle`。
 *
 * 这三件事在真实系统里是三处写的（Task 19/20 的结算、账本的 `settleWork`、宿主的 status
 * 边），用例把它们按同一个顺序做一遍，而不是靠替身"假装成功"。
 */
async function finishTask(root, db, agentId, task) {
  await mutateTeam(root, TEAM, (team) => {
    const record = team.tasks[task.id]
    record.status = 'completed'
    record.result = { text: '做完了', completedAt: 1_800_000_000_000 }
    team.agents[agentId].status = 'idle'
  })
  if (task.outgoing !== undefined) await db.settleWork(task.outgoing.workId, { status: 'done', summary: '做完了' })
}

/** 磁盘上某个成员的记录。 */
async function agentOnDisk(root, agentId) {
  return (await onDisk(root)).agents[agentId]
}

/** 名册里某成员名下的任务（按 id 升序，断言里顺序可读）。 */
async function tasksOf(root, agentId) {
  const team = await onDisk(root)
  return Object.values(team.tasks)
    .filter((task) => task.assignee === agentId)
    .sort((left, right) => (left.id < right.id ? -1 : 1))
}

/** 一条任务的全部 work id（名册上的 `mq.workIds` 与账本里的 `from`/`to` 一起看）。 */
async function openWorksTo(db, agentId) {
  const works = await db.listOpenWorks(TEAM)
  return works.filter((work) => work.to === agentId)
}

// ---------------------------------------------------------------------------
// 假宿主
// ---------------------------------------------------------------------------

/**
 * `agents` 服务的替身：登记过的会话答它当前的 `status`，没登记就是 `undefined`（→ `absent`）。
 * 它**不做任何判定**。
 *
 * 默认**不登记**任何会话：本文件的成员都还没物化，而"活体说它 working"会（正确地）
 * 让新活排队 —— 那是调度器的用例要测的事，不该在"谁答"的用例里当噪声。
 */
function fakeAgents() {
  const live = new Map()
  return {
    get(sessionId) {
      return live.get(sessionId)
    },
    register(sessionId, status = 'idle') {
      live.set(sessionId, { id: sessionId, session: { id: sessionId }, status })
    },
    setStatus(sessionId, status) {
      const record = live.get(sessionId)
      if (record === undefined) throw new Error(`fakeAgents: ${sessionId} 不在活体注册表里`)
      record.status = status
    },
    /** 给每个成员补上会话 id（模拟"已经物化过"）。 */
    async link(root, ids = [ALICE, BOB, CAROL]) {
      await mutateTeam(root, TEAM, (team) => {
        for (const id of ids) {
          if (team.agents[id] === undefined) continue
          team.agents[id].sessionId = SESSION[id]
        }
      })
    },
  }
}

/** 一次投递被投成了什么形状（`deliver` 成功分支，逐字照抄 `lib/delivery.js`）。 */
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

/**
 * 真投一封：从账上领第一条待投的信、标成已投递，返回成功形状。
 *
 * 账本这一侧是**真**的（真读租约、真写 `delivered_at`），所以"投了几次"这个数字是从
 * 账本上数出来的，不是替身自己记的。
 */
async function deliverOnce(db, { workId, key }) {
  const [row] = await db.pendingInbox(workId)
  if (row === undefined) return { ok: false, reason: DELIVERY_FAILURE.NO_CLAIM, inboxIds: [] }
  await db.markInboxDelivered(row.id)
  return deliveredResult(key, row.id)
}

/**
 * 组一件事的 rt：名册走真 `mutateTeam`，账本是真的，只有宿主那半边是替身。
 *
 * `__deliver` 是**故意做成会炸的**：群模块（本任务）根本没有"投递进成员会话"这一步
 * （那是调度器的活），所以任何一次 `__deliver` 调用都说明它越界了 —— `postToGroup`
 * 的 zero-echo 用例正是靠这一点把"偷偷调了一次投递"变成一声巨响。
 */
function makeRt({ root, db, agents = fakeAgents(), warn, botOf } = {}) {
  const calls = { deliver: 0 }
  const warns = []
  // 工作目录**每个用例一个**（就是这次的数据根）。先写成模块级的同一个常量时，
  // 同时运行的用例共用一个路径 —— 真调度器的串行通道 `memberQueueKey(root, teamId, agentId)`
  // 就会把两个不相干文件里的成员排进同一条队列，全量跑时才失败、单跑必过。
  const workspace = root
  const rt = {
    root,
    cwd: workspace,
    dataRoot: () => root,
    workspacePathOf: () => workspace,
    agents,
    sessions: { flush: () => undefined },
    db: () => db,
    readTeam: (teamId) => readTeam(root, teamId),
    writeTeam: (teamId, team) => writeTeam(root, teamId, team),
    mutateTeam: (teamId, fn) => mutateTeam(root, teamId, fn),
    canWrite: async () => true,
    botOf,
    now: () => 1_800_000_000_000,
    warn: (message) => {
      warns.push(String(message))
      if (typeof warn === 'function') warn(message)
    },
    __deliver: async (_rt, request) => {
      calls.deliver += 1
      throw new Error(`群模块不该投递（越界调用 __deliver，work=${request?.workId}）`)
    },
  }
  return { rt, calls, warns }
}

// ===========================================================================
// 1. whoAnswers：admin-first（规格 §8.2）
// ===========================================================================

describe('whoAnswers：admin-first —— 没有 @ 只有 Lead 答，@ 了谁就谁答', () => {
  /** 一份名册样本（直接喂给纯函数，不需要落盘）。 */
  function roster() {
    return {
      leadId: LEAD,
      agents: {
        [LEAD]: { id: LEAD, name: 'Lead', isLead: true, status: 'idle' },
        [ALICE]: { id: ALICE, name: 'Alice', isLead: false, status: 'idle' },
        [BOB]: { id: BOB, name: 'Bob', isLead: false, status: 'idle' },
        [CAROL]: { id: CAROL, name: 'Carol', isLead: false, status: 'removed' },
      },
    }
  }

  test('任务书 Step 1 第 1 条：无 @ 且名册为空 → 只有 Lead', { timeout: TIMEOUT_MS }, () => {
    // 任务书原文就是这一行：名册里连 Lead 的记录都没有，但 `leadId` 在 —— 它仍然答。
    const verdict = whoAnswers({ leadId: LEAD, agents: {} }, [])
    assert.deepEqual(verdict.answers, [LEAD])
    assert.equal(verdict.routing, ROUTING.ADMIN)
    assert.deepEqual(verdict.notices, [], '这不是回退，是 admin-first 的正路')
  })

  test('有 @ → 被 @ 的人答（Lead 不在里面）', { timeout: TIMEOUT_MS }, () => {
    assert.deepEqual(whoAnswers(roster(), ['Alice']).answers, [ALICE])
  })

  test('多个 @：去重、保持用户写的顺序、排除 removed；**Lead 被点名也答**（2026-12-04）', { timeout: TIMEOUT_MS }, () => {
    const verdict = whoAnswers(roster(), ['Bob', 'Alice', 'Bob', 'Carol', 'Lead'])
    assert.deepEqual(verdict.answers, [BOB, ALICE, LEAD], '去重 + 保序 + 排除 removed(Carol)；Lead 点名就答')
    const codes = verdict.notices.map((notice) => notice.code).sort()
    assert.deepEqual(codes, ['agent-removed'], '只有 removed 需要给原因')
    assert.deepEqual(verdict.ignored, ['Carol'], '被排除的名字留下来（顺序按用户写的）')
  })

  test('★ 只 @ 了 Lead：Lead 答（admin-first 的"Lead 自己"这一路不能被排除掉）', { timeout: TIMEOUT_MS }, () => {
    const verdict = whoAnswers(roster(), ['Lead'])
    assert.deepEqual(verdict.answers, [LEAD], '★ 只 @Lead → 就是 Lead 答，不能变成"没人答"')
    assert.deepEqual(verdict.notices, [], '这不是"被排除"，这是 admin-first 的正路')
    assert.deepEqual(verdict.ignored, [])
  })

  test('★ 同一批 @ 里既有 Lead 又有别人：**两个都答**（用户 2026-12-04）', { timeout: TIMEOUT_MS }, () => {
    const verdict = whoAnswers(roster(), ['Lead', 'Bob'])
    assert.deepEqual(verdict.answers, [LEAD, BOB], '点名了就得到：Lead 不再让位，顺序按用户写的')
    assert.deepEqual(verdict.ignored, [])
    assert.deepEqual(verdict.notices, [], '没有谁被排除，也就不需要"被排除"的解释')
  })

  test('未知名字 → 回退给 Lead，并且原因在返回值里（用户能看见）', { timeout: TIMEOUT_MS }, () => {
    const verdict = whoAnswers(roster(), ['Nobody'])
    assert.deepEqual(verdict.answers, [LEAD], '回退 admin-first')
    assert.equal(verdict.fallbackReason, 'nobody-resolved')
    assert.equal(verdict.notices[0].code, 'unknown-agent')
    assert.match(verdict.notices[0].message, /Nobody/, '提示里要点名没找到的那个名字')
    assert.match(verdict.notices[0].message, /Lead/, '也要说清楚改由谁来答')
  })

  test('@ 了不存在的人 + 一个正常的成员：回退不是"全都回退"，只有没解析的那部分报原因', { timeout: TIMEOUT_MS }, () => {
    const verdict = whoAnswers(roster(), ['Nobody', 'Alice'])
    assert.deepEqual(verdict.answers, [ALICE], '★ 一个名字没解析，不等于整条消息没人接')
    assert.equal(verdict.fallbackReason, null)
    assert.deepEqual(verdict.notices.map((notice) => notice.code), ['unknown-agent'])
  })

  test('广播同批出现的 @名字 照常一起取用（两个答案一起拿，Task 8 的裁定）', { timeout: TIMEOUT_MS }, () => {
    const verdict = whoAnswers(roster(), ['Alice'], { broadcast: true })
    assert.deepEqual(verdict.answers, [ALICE, BOB], '广播 = 所有活着的非 Lead 成员（按 id 升序），再补上被点名但不在广播里的')
  })

  test('名册畸形（null / 没有 agents）→ 不抛；`leadId` 还在就答 Lead', { timeout: TIMEOUT_MS }, () => {
    assert.deepEqual(whoAnswers(null, []).answers, [], '连 leadId 都没有时不能编一个出来')
    const noRoster = whoAnswers({ leadId: LEAD }, ['Alice'])
    assert.deepEqual(noRoster.answers, [LEAD], '没有名册 → 名字解析不到 → 回退 Lead')
    assert.equal(noRoster.routing, ROUTING.FALLBACK)
  })

  test('Lead 已被 removed 且还没答复者 → 显式拒绝（不制造"没人收到"的死局）', { timeout: TIMEOUT_MS }, () => {
    const team = roster()
    team.agents[LEAD] = { ...team.agents[LEAD], status: 'removed' }
    const verdict = whoAnswers(team, [])
    assert.deepEqual(verdict.answers, [])
    assert.equal(verdict.refusal, GROUP_REFUSAL.LEAD_REMOVED)
    assert.match(verdict.notices[0].message, /Lead/)
  })
})

// ===========================================================================
// 2. 广播：@all / @所有人
// ===========================================================================

describe('广播：`@all` / `@所有人` 答给所有非 Lead 成员（并且与 agents 一起取用）', () => {
  test('★ 广播给所有非 Lead 成员，排除 removed 与 Lead；顺序稳定（按 id）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ members: ['Alice', 'Bob', 'Carol'] })
    try {
      await mutateTeam(root, TEAM, (team) => {
        // 广播要能看见**四个**活着的非 Lead 成员里的三个，才谈得上"排除了 removed"。
        assert.equal(__addAgent(team, { id: 'a_00000005', name: 'Dave', persona: '你是 Dave。' }).ok, true)
        team.agents[CAROL].status = 'removed'
      })
      const { rt } = makeRt({ root, db })
      const result = await say(rt, TEAM, '@所有人 各自报一下进度')

      assert.deepEqual(result.answeredBy, [ALICE, BOB, 'a_00000005'], '★ 三个活着的非 Lead 成员，按 id 升序')
      assert.equal(result.broadcast, 1, '广播要标出来（UI 与测试按它分支）')
      assert.equal(result.routing, ROUTING.BROADCAST)
      for (const agentId of result.answeredBy) {
        assert.equal((await tasksOf(root, agentId)).length, 1, `${agentId} 拿到一条 chat 记录`)
        assert.equal((await tasksOf(root, agentId))[0].kind, 'chat', '用户发言记成 chat，不是派活')
      }
      assert.equal((await tasksOf(root, LEAD)).length, 0, '★ 广播不把 Lead 排进应答者（它在 admin-first 上，会与用户直接说话的那一路重复）')
      assert.equal((await tasksOf(root, CAROL)).length, 0, 'removed 的成员不再接话')

      const open = await db.listOpenWorks(TEAM)
      assert.equal(open.filter((work) => work.to === LEAD).length, 0, '★ 一条 work 都不给 Lead')
      assert.deepEqual(open.map((work) => work.to).sort(), [ALICE, BOB, 'a_00000005'].sort(), '★ 每人一条 work')
    } finally {
      db.close()
    }
  })

  test('`@all 开会` / `@Alice @all` 都算广播，并且都与 agents 一起取用（Task 8 的裁定）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const alone = await say(rt, TEAM, '@all 开会')
      assert.deepEqual(alone.answeredBy, [ALICE, BOB, CAROL], '只有广播：所有活着的非 Lead 成员（按 id 升序）')
      assert.equal(alone.broadcast, 1)
      assert.equal(alone.routing, ROUTING.BROADCAST)

      const both = await say(rt, TEAM, '@Alice @all 再说一遍')
      assert.deepEqual(both.answeredBy, [ALICE, BOB, CAROL], '广播 + 指名：仍是同一批（不重复派）')
      assert.equal(both.broadcast, 1)

      // 广播与 agents 是**两个答案**：同一条消息里既有保留词又有名字时，哪个都不能丢。
      const named = await say(rt, TEAM, '@Alice 只看这一句')
      assert.equal(named.broadcast, 0, '没有保留词就不是广播')
      assert.equal(named.routing, ROUTING.MENTION)
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 3. 零回声（规格 §8.5）—— 本任务最重要的一条
// ===========================================================================

describe('零回声：成员说的话里带 @Name，也绝不产生新 work', () => {
  test('★ postToGroup 的正文含 @Alice / @all，work 行数与任务数都不变', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      // 先制造一条真实的"在跑"的活，好让"有没有新 work"这个数字有对照组。
      const first = await say(rt, TEAM, '@Alice 先看一下 login')
      assert.deepEqual(first.answeredBy, [ALICE])
      const workRowsAfterUser = db.__countRows('work')
      const callRowsAfterUser = db.__countRows('call')
      const inboxRowsAfterUser = db.__countRows('inbox')
      const taskCountAfterUser = Object.keys((await onDisk(root)).tasks).length

      // 成员真的说话了，而且正文里点名 + 广播。
      await postToGroup(rt, TEAM, ALICE, '@Alice 我自己接着干；顺便 @Bob @all 你们都别动')
      await postToGroup(rt, TEAM, BOB, '@Lead 帮我拍个板')

      assert.equal(db.__countRows('work'), workRowsAfterUser, '★ 零回声：一条新 work 都没有')
      assert.equal(db.__countRows('call'), callRowsAfterUser, '也没有新的"谁在等谁"')
      assert.equal(db.__countRows('inbox'), inboxRowsAfterUser, '也没有新的信（连一封 note 都不该有）')
      assert.equal(Object.keys((await onDisk(root)).tasks).length, taskCountAfterUser, '★ 一条新任务都没有')
    } finally {
      db.close()
    }
  })

  test('★ 结构性保证：postToGroup 不经过 onUserMessage —— 真调度器 + 会抛的投递一次都没被触发', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ members: ['Alice', 'Bob'], setup: (team) => {
      team.agents[ALICE].sessionId = SESSION[ALICE]
      team.agents[BOB].sessionId = SESSION[BOB]
    } })
    try {
      const agents = fakeAgents()
      agents.register(SESSION[ALICE], 'idle')
      agents.register(SESSION[BOB], 'idle')
      const { rt, calls } = makeRt({ root, db, agents })
      // ★ 这个 rt 上**真的接了一个调度器**，而调度器的 `__deliver` 是**会抛**的。
      //
      // 这是审查 Minor 3 指出的空转：上一版没接调度器，那个"会抛的 __deliver"根本不在任何
      // 路径上 —— "它一次都没被调用"因此什么都没证明。现在：
      // - 先让同一组装配**真的派出一条活**，证明这条投递臂是活的（对照组）；
      // - 再让成员说话，证明 `postToGroup` 不碰它。
      const rig = schedulerRig(rt, db, agents)
      rig.__deliver = async () => {
        calls.deliver += 1
        throw new Error('BOOM：群逻辑不该投递')
      }
      const scheduler = createScheduler(rig)
      rt.scheduler = scheduler
      try {
        // 对照组：先让同一套装配派一条活（成员说话之前）。这条会**经过**投递臂。
        await say(rt, TEAM, '@Alice 先说一句')
        for (let i = 0; i < 3 && calls.deliver === 0; i += 1) {
          await makeDispatchable(db, TEAM, ALICE)
          await scheduler.dispatchTo(TEAM, ALICE).catch(() => undefined)
        }
        assert.ok(calls.deliver > 0, '对照组：调度器的投递臂是活的（否则这条用例什么都没证明）')
        assert.ok(db.__countRows('work') > 0, '对照组：账本上确实有 work 被投递')
        const deliveredBefore = calls.deliver
        const worksBefore = db.__countRows('work')
        const tasksBefore = Object.keys((await onDisk(root)).tasks).length

        // ★ 成员说话：正文里点名 + 广播，一个字都不许走到投递。
        await postToGroup(rt, TEAM, ALICE, '@Bob @all 你们都别动')
        await postToGroup(rt, TEAM, LEAD, '@Alice 我建议不要用 [PASS]')
        assert.equal(calls.deliver, deliveredBefore, '★ postToGroup 没有再触发起投递（一次都没有）')
        assert.equal(db.__countRows('work'), worksBefore, '账本里没有新 work')
        assert.equal(Object.keys((await onDisk(root)).tasks).length, tasksBefore, '名册里没有新任务')
      } finally {
        scheduler.dispose()
      }
    } finally {
      db.close()
    }
  })

  test('成员发言进群事件账本（kind=group），正文逐字保留', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      await postToGroup(rt, TEAM, ALICE, '@Bob 登录那块我改完了，接口在 /v2/auth')
      const { events } = await readEventsDetailed(root, TEAM)
      const group = events.filter((event) => event.kind === 'group')
      assert.equal(group.length, 1)
      assert.equal(group[0].by, ALICE)
      assert.equal(group[0].text, '@Bob 登录那块我改完了，接口在 /v2/auth', '正文逐字保留（群消息不该被改写）')
    } finally {
      db.close()
    }
  })

  test('不在名册里的 agentId → 拒绝（不发一条"鬼"说的话）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const result = await postToGroup(rt, TEAM, 'a_0000dead', '@Alice 我来了')
      assert.equal(result.ok, false)
      assert.equal(result.reason, 'unknown-agent')
      assert.equal((await readEventsDetailed(root, TEAM)).events.length, 0, '什么都没写进账本')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 4. 沉默：isPass 只作兜底（§8.4）
// ===========================================================================

describe('`isPass` 只作兜底：`[PASS]` 必须独占一行，混在散文里不算沉默', () => {
  test('判据表：独占一行才算沉默', { timeout: TIMEOUT_MS }, () => {
    const YES = [
      '[PASS]',
      '  [PASS]  ',
      '[pass]',
      '  [PASS]\r\n',
      '【PASS】',
      '（PASS）',
      `\u200b${PASS_TOKEN}\u200b`,
    ]
    const NO = [
      '我建议不要用 [PASS]',
      '不要写 [PASS]，直接说话',
      '[PASS] 我觉得这块可以',
      '我这边没什么新情况要说。',
      '',
      '[]',
      '[X]',
      '[PASSPORT] 办好了',
    ]
    for (const text of YES) assert.equal(isPass(text), true, `应当判成沉默：${JSON.stringify(text)}`)
    for (const text of NO) assert.equal(isPass(text), false, `★ 不应当判成沉默：${JSON.stringify(text)}`)
  })

  test('★ 反例：正文里含 `[PASS]` 三个字但不是独占一行 → 不是沉默，照常进群', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const text = '我建议不要用 [PASS]，那样用户看不到我们的结论'
      assert.equal(isPass(text), false)
      await postToGroup(rt, TEAM, ALICE, text)
      const { events } = await readEventsDetailed(root, TEAM)
      assert.deepEqual(events.map((event) => event.kind), ['group'], '★ 写 group 事件，不是 pass')
      assert.equal(events[0].text, text, '逐字保留')
    } finally {
      db.close()
    }
  })

  test('★ 成员 PASS → 不写 group 事件，写 pass 事件', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const result = await postToGroup(rt, TEAM, BOB, '[PASS]')
      assert.equal(result.kind, 'pass', '调用方要能按 kind 分支（UI 不该渲染一条空消息）')
      const { events } = await readEventsDetailed(root, TEAM)
      assert.equal(events.length, 1)
      assert.equal(events[0].kind, 'pass', '★ 只有 pass 事件，没有 group 事件')
      assert.equal(events[0].by, BOB)
      assert.equal(events[0].text, undefined, 'pass 事件不带正文（它不是一句话）')
    } finally {
      db.close()
    }
  })

  test('`pass: true` 的含义就是 `postToGroup(text = "[PASS]")`（Task 20 的 team_post 依赖这一条）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      await postToGroup(rt, TEAM, ALICE, '  [pass]\n')
      const { events } = await readEventsDetailed(root, TEAM)
      assert.deepEqual(events.map((event) => event.kind), ['pass'])
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 5. 空 / 空白 / 超长
// ===========================================================================

describe('空文本 / 只有空白 / 超长文本：显式拒绝且不制造 work', () => {
  test('空串与只有空白 → 拒绝并说明（不静默吞成"Lead 答了一条空话"）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      for (const text of ['', '   ', '\n\t ', null, undefined, 42]) {
        const result = await say(rt, TEAM, text)
        assert.equal(result.ok, false, `${JSON.stringify(text)} 应当被拒`)
        assert.equal(result.reason, 'empty-text')
        assert.deepEqual(result.answeredBy, [])
        assert.ok(result.notices.length > 0, '拒绝也要有一条人话（用户能看见）')
      }
      assert.equal(db.__countRows('work'), 0, '一个 work 都不许建')
      assert.equal(Object.keys((await onDisk(root)).tasks).length, 0, '一条任务都不许建')
    } finally {
      db.close()
    }
  })

  test('超长文本 → 拒绝并说出上限（不截断：截断会悄悄改变用户说的话）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const result = await say(rt, TEAM, '@Alice ' + 'x'.repeat(MAX_TEXT + 1))
      assert.equal(result.ok, false)
      assert.equal(result.reason, 'text-too-long')
      assert.match(result.notices[0].message, new RegExp(String(MAX_TEXT)), '提示里要有上限')
      assert.equal(db.__countRows('work'), 0)
    } finally {
      db.close()
    }
  })

  test('刚好在上限内的长文本照常路由', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const result = await say(rt, TEAM, '@Alice ' + 'y'.repeat(5_000))
      assert.equal(result.ok, true, JSON.stringify(result.notices))
      assert.deepEqual(result.answeredBy, [ALICE])
    } finally {
      db.close()
    }
  })

  test('postToGroup 的空正文同样拒绝', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const result = await postToGroup(rt, TEAM, ALICE, '   ')
      assert.equal(result.ok, false)
      assert.equal(result.reason, 'empty-text')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 6. halt / staged（Review Focus #5 的群侧）
// ===========================================================================

describe('团队被 halt / 处于 staging：拒绝并说明原因（不静默吞掉）', () => {
  test('★ halted → 拒绝，原因在返回值里，一个 work 都不建', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({
      setup: (team) => {
        team.phase = 'halted'
        team.halted = true
        team.haltReason = '用户叫停'
      },
    })
    try {
      const { rt } = makeRt({ root, db })
      const result = await say(rt, TEAM, '@Alice 继续')

      assert.equal(result.ok, false, '★ 不静默成功')
      assert.equal(result.reason, 'team-halted')
      assert.deepEqual(result.answeredBy, [])
      assert.match(result.notices[0].message, /用户叫停/, 'halt 的原因要带给用户')
      assert.equal(db.__countRows('work'), 0, '★ halted 之后不许有新派单（Review Focus #5）')
      assert.equal(Object.keys((await onDisk(root)).tasks).length, 0)
    } finally {
      db.close()
    }
  })

  test('pl0 的 `phase: "halted"` 单独出现（halted 布尔还是 false）也拒绝', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ setup: (team) => { team.phase = 'halted' } })
    try {
      const { rt } = makeRt({ root, db })
      const result = await say(rt, TEAM, '大家好')
      assert.equal(result.ok, false)
      assert.equal(result.reason, 'team-halted')
    } finally {
      db.close()
    }
  })

  test('★ staged → 拒绝，并说明"计划还没批准"', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ setup: (team) => { team.phase = 'staged' } })
    try {
      const { rt } = makeRt({ root, db })
      const result = await say(rt, TEAM, '@Alice 开始吧')
      assert.equal(result.ok, false)
      assert.equal(result.reason, 'team-staged')
      assert.match(result.notices[0].message, /计划/)
      assert.equal(db.__countRows('work'), 0)
    } finally {
      db.close()
    }
  })

  test('团队不存在 → 拒绝（`team-not-found`），不抛', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const result = await say(rt, 't_0000dead', '@Alice 在吗')
      assert.equal(result.ok, false)
      assert.equal(result.reason, 'team-not-found')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 7. 同成员二次派活：排队（→ 由真调度器证明"下一轮真的会派出去"）
//
// 这一节的核心判决：**同一成员同时最多一条未结算 work**（Task 14 §2.4 不变量 ②）。
// 但账本上还有一条**本任务必须知道**的硬规则：`claimReady` 挑的是"`queued` **且还有未投递的
// 信**"的 work，而且**一个成员名下最多一条 `running`**。所以一条 queued 的 work 只要没被
// 领走，该成员就被它占着 —— 新消息只能建**任务**（排队），不能再建 work。
//
// 这个"占着"就是 {@link createGroup} 存在的理由。**准确地说**（首轮 M5 点名的三行在这里改正）：
// `claimReady`（`state/db.js`）的候选是"**`queued` 且还有一封没投的信**"的 work，而规则 4 只数
// 该成员名下 `running` 的 work —— 所以一条**已被领走、正在跑**的 work（`running`）对它来说
// `no-claim` 不会发生第二次（信已经投过），但一条**已投递完、又被改回 `queued` + 补了新信**
// 的 work 会被再领一次。群逻辑不制造这种形状：它只在**名下没有任何真占位 work**时才建 work，
// 且每次只给一条任务挂 work（不变量 ②）。而"调度器挑到一条没有 work 的 `pending`"会回
// `blockedBy: 'no-work'` 并**回滚**（`claimTicket` 第 ⑤ 步），那一代白耗 —— 这正是
// `createGroup` 要先补 work 再 kick 的原因。
// ===========================================================================

describe('★ 同一成员已有未结算 work 时：排队，不跳过（任务 14 §2.4 不变量 ②）', () => {
  test('第二条消息进该成员的队列，并且账本上只有一条 work（不撞 claimReady 规则 4）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const first = await say(rt, TEAM, '@Alice 第一条')
      const second = await say(rt, TEAM, '@Alice 第二条')

      assert.deepEqual(first.answeredBy, [ALICE])
      assert.deepEqual(second.answeredBy, [ALICE], '★ 第二条也答应（不跳过：跳过等于把用户的话丢了）')
      assert.deepEqual(second.queued, { [ALICE]: 1 }, '第二条是排队进来的（调用方/UI 能显示"排在后面"）')
      assert.ok(second.notices.some((item) => item.code === 'queued'), '★ 排队也要有一条人话，用户才知道它为什么不马上动')

      const tasks = await tasksOf(root, ALICE)
      assert.equal(tasks.length, 2, '两条 chat 记录都在名册里（第二条排队等 work）')
      const works = await openWorksTo(db, ALICE)
      assert.equal(works.length, 1, '★ 账本上该成员只有一条 work —— 不变量 ②（同一成员同时最多一条未结算 work）')
    } finally {
      db.close()
    }
  })

  test('★ X2：对账**只收自己名下的**孤儿 —— 别人那条原样留着（变异 X2 的杀手）', { timeout: TIMEOUT_MS }, async () => {
    // `reconcileOrphans` 的 `work.to !== agentId` 保护：别人的 work 由别人在它自己那条闲置边上收。
    // 去掉它（审查的变异 X2）会让 Alice 闲置一次就把 Bob 的活收掉 —— 那是越权，而且 Bob 那
    // 条会凭空 `stopped`，他下次闲置时再接不上任何东西。
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      // 给 Alice 与 Bob 各造一条"任务还在 pending、work 却已结算"的**双向孤儿**：
      // 先让他们各自拿到一条 work，再把 work 结算掉（任务没动）—— 这条 work 已经推不出活来。
      await say(rt, TEAM, '@Alice 甲')
      await say(rt, TEAM, '@Bob 乙')
      const aliceWork = (await openWorksTo(db, ALICE))[0]
      const bobWork = (await openWorksTo(db, BOB))[0]
      assert.ok(aliceWork && bobWork, '前置：两人各有一条 work')
      await db.settleWork(aliceWork.id, { status: 'done', summary: '之前的活做完了（任务还挂着）' })
      // Bob 那条**故意不结算**：用一个"任务被删掉"的形状制造真正的孤儿。
      await mutateTeam(root, TEAM, (team) => {
        for (const task of Object.values(team.tasks)) {
          if (task.assignee === BOB && task.outgoing?.workId === bobWork.id) delete team.tasks[task.id]
        }
      })
      // 让 Bob 的活变成"名册里没人指着它"的孤儿 work（把它改回可派、再清掉指向）。
      await db.createWork({ teamId: TEAM, kind: 'group_post', from: 'user', to: BOB, priority: 0, payload: { text: '孤儿', by: 'user' } })
      const bobOrphan = (await openWorksTo(db, BOB)).filter((work) => work.id !== bobWork.id)[0]
      assert.ok(bobOrphan, '前置：Bob 有一条真正的孤儿 work（没有任务指着它）')

      // ★ 只让 Alice 闲置。
      const outcome = await onMemberIdle(rt, TEAM, ALICE)
      // Alice 那边的孤儿（任务还在 pending、work 已结算）本来就推不出活，对账会顺手清掉它 ——
      // 那不是这条用例的重点。重点是 **Bob 的孤儿原样不动**。
      assert.equal(outcome.ok, false, 'Alice 没有排队任务（她那条任务被结算后仍是 pending，但没有 work）')
      const bobAfter = (await openWorksTo(db, BOB)).find((work) => work.id === bobOrphan.id)
      assert.ok(bobAfter, '★★ Bob 的孤儿 work 还在账上（Alice 的闲置边不越界）')
      assert.equal(bobAfter.status, 'queued', '★★ 而且状态原样未动（不是 stopped）')
    } finally {
      db.close()
    }
  })

  test('★ I1 验收：任务被取消（work 没结算）→ 成员不被永久占住，排队的那条仍能接上 work 并派出去', { timeout: TIMEOUT_MS }, async () => {
    // 审查 I1 的复现形状，逐字重放：真 openDb / 真 mutateTeam / 真 createScheduler / 真 createGroup。
    //
    // 1. 用户说两句话 → 第一条有 work、第二条排队；
    // 2. 第一条被**取消**（规格 §6.2 唯一的人为结束态），但**没人结算**它的 work；
    // 3. 从这一刻起，旧实现（"名下有任何非终态 work = 忙"）永久 busy，排队任务永久 pending。
    //
    // 这条用例在旧实现下**必然红**（5 轮闲置边全是 `busy`、任务全 `pending`），
    // 它是 I1 的验收判据。
    const { root, db } = await makeTeam({ members: ['Alice'], setup: (team) => {
      team.agents[ALICE].sessionId = SESSION[ALICE]
    } })
    try {
      const agents = fakeAgents()
      agents.register(SESSION[ALICE], 'idle')
      const { rt } = makeRt({ root, db, agents })
      const scheduler = createScheduler({ ...schedulerRig(rt, db, agents) })
      rt.scheduler = scheduler
      const onIdleEdge = createGroup(rt)
      try {
        await say(rt, TEAM, '@Alice 第一条')
        await say(rt, TEAM, '@Alice 第二条')
        // 用户发言现在会建一条 **kind: chat** 的记录（不是派活），但调度器只派挂着任务的 work，
        // 所以任务仍然存在：有 outgoing 的那条在跑，没有的那条在排队。
        const aliceWorks = (await db.listOpenWorks(TEAM)).filter((work) => work.to === ALICE)
        assert.equal(aliceWorks.length, 1, '前置：Alice 手上有且只有一条未结算的 work（第二条在排队）')
        const allTasks = await tasksOf(root, ALICE)
        const first = allTasks.find((task) => task.outgoing !== undefined)
        const second = allTasks.find((task) => task.outgoing === undefined)
        assert.ok(first && second, '前置：一条有 work、一条排队')
        // 钉住"哪一条先在跑"：给排队的那条挂一条永不完成的依赖，`pickTask` 先跳过它
        // （不是放弃），第一轮必然挑到有 work 的那条。理由与上一条集成用例相同。
        await mutateTeam(root, TEAM, (team) => {
          team.tasks[second.id].dependencies = ['k_00000000']
        })
        await makeDispatchable(db, TEAM, ALICE)
        // `onUserMessage` 已经 kick 过一次（fire-and-forget）；等它落地，再确定地派一次。
        await scheduler.idle()
        let alice0 = await tasksOf(root, ALICE)
        if (alice0.find((task) => task.id === first.id).status === 'pending') {
          const d = await scheduler.dispatchTo(TEAM, ALICE)
          assert.equal(d.ok, true, `前置：第一条被派出去 ${JSON.stringify(d)}`)
        }
        alice0 = await tasksOf(root, ALICE)
        assert.equal(alice0.find((task) => task.id === first.id).status, 'in_progress', '前置：第一条在跑')

        // ★ 取消第一条，**不**结算它的 work —— 这就是 skew。
        await mutateTeam(root, TEAM, (team) => {
          team.tasks[first.id].status = 'cancelled'
          team.tasks[second.id].dependencies = []   // 取消之后排队那条解除挡路
          team.agents[ALICE].status = 'idle'
        })
        assert.equal((await openWorksTo(db, ALICE)).length, 1, '前置：那条 work 还在账上（没人结算它）')

        // 从这一刻起连跑若干轮闲置边。旧实现在这里每一轮都是 busy。
        const seen = []
        for (let i = 0; i < 5; i += 1) {
          const edge = await onIdleEdge(TEAM, ALICE)
          seen.push(edge.action)
          if (edge.action === IDLE_ACTION.KICK) {
            await makeDispatchable(db, TEAM, ALICE)
            await scheduler.dispatchTo(TEAM, ALICE)
          }
          const tasks = await tasksOf(root, ALICE)
          if (tasks.find((task) => task.id === second.id).status !== 'pending') break
        }

        const tasks = await tasksOf(root, ALICE)
        const promoted = tasks.find((task) => task.id === second.id)
        assert.equal(promoted.status, 'in_progress', `★ 排队的那条被派了出去（闲置边：${JSON.stringify(seen)}）`)
        assert.equal(tasks.find((task) => task.id === first.id).status, 'cancelled', '被取消的那条留着 cancelled')
        // 孤儿 work 被对账收掉了：账上只剩"在跑的那一条"。
        const works = await openWorksTo(db, ALICE)
        assert.equal(works.length, 1, '★ 账上只剩一条 work（孤儿被收成 stopped）')
        assert.equal(works[0].id, promoted.outgoing.workId, '剩下的是排队那条的 work')
      } finally {
        scheduler.dispose()
      }
    } finally {
      db.close()
    }
  })

  test('★ 真调度器：月台到站后，排队的第二条被接上 work 并真的派出去', { timeout: TIMEOUT_MS }, async () => {
    // 这条用例要驱动**真的**调度器，所以每个用例各用一个独立进程级的活体注册表
    // （`fakeAgents()` 每次新建），并且成员真的带 `sessionId` + `idle`。
    const { root, db } = await makeTeam({ members: ['Alice'], setup: (team) => {
      // 名册里一开始就带上会话 id：`onUserMessage` 里的 `mayWake` 闸门是照着
      // "有会话 + 活体现在空闲"来的，所以这里不能事后补（那会让 work 建不出来）。
      team.agents[ALICE].sessionId = SESSION[ALICE]
    } })
    try {
      const agents = fakeAgents()
      agents.register(SESSION[ALICE], 'idle')
      const { rt } = makeRt({ root, db, agents })

      const text = '@Alice 第一条'
      const secondText = '@Alice 第二条'
      await say(rt, TEAM, text)
      await say(rt, TEAM, secondText)
      // 让"排队"变成确定的：第二条挂一条**永远不完成**的依赖（P0 没有代码会去掉它），
      // `pickTask` 的规则 2 于是先跳过它（不是放弃），第一轮必然挑到第一条。
      // 这一手不改这条用例要测的东西（"排队的能不能被接上并派出去"），只是把"谁先"钉住。
      const secondTask = (await tasksOf(root, ALICE)).find((task) => task.subject === secondText)
      await mutateTeam(root, TEAM, (team) => {
        team.tasks[secondTask.id].dependencies = ['k_00000000']
      })

      const scheduler = createScheduler({
        ...rt,
        root,
        cwd: rt.cwd,
        db: () => db,
        readTeam: (teamId) => readTeam(root, teamId),
        mutateTeam: (teamId, fn) => mutateTeam(root, teamId, fn),
        agents,
        sessions: { flush: () => undefined },
        workspacePathOf: rt.workspacePathOf,
        warn: () => undefined,
        now: () => 1_800_000_000_000,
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
      })
      // 装配顺序照 Task 18：`rt.scheduler` 先就位，Group 的闲置边才拿得到它。
      rt.scheduler = scheduler
      const group = createGroup(rt)
      try {
        // ⚠️ 用 `dispatchTo`（有返回值），不用 `kickAgent` + `idle()`：后者是 fire-and-forget
        // （Task 14 §8 第 5 条）。`onUserMessage` 刚用**同一个 `(root, team, agent)` 键**排过
        // 通道，紧接着 `kickAgent` 再排的那一单看到"已有事务在途"就直接复用它，`idle()` 也就
        // 可能在这一单真正起跑前先看到"静默" —— 那是测试的竞态，不是产品行为。
        //
        // ⚠️ `pickTask` 按任务 id 字典序挑（`k_<8hex>` 随机），而两条任务里只有**一条**（先
        // 建的）挂着 work。所以"直接派一次"不保证挑中有 work 的那条；这一节测的不是调度器的
        // 选路，而是：**排队的任务在成员到站之后能被接上 work 并真的派出去**。所以先把这条
        // work 置于"真的可派"，再跑两轮。
        const workId = await makeDispatchable(db, TEAM, ALICE)
        assert.ok(workId, '第一条 work 在账上')

        // Alice 的平台到站：调度器派出去，投递成功，任务进 `in_progress`。
        const first = await scheduler.dispatchTo(TEAM, ALICE)
        assert.equal(first.ok, true, `第一次派单应当成立：${JSON.stringify(first)}`)
        let alice = await tasksOf(root, ALICE)
        const running = alice.find((task) => task.status === 'in_progress')
        assert.ok(running, '★ 有且只有一条在跑')
        assert.equal(alice.filter((task) => task.status === 'in_progress').length, 1)
        const waiting = alice.find((task) => task.id !== running.id)
        assert.equal(waiting.id, secondTask.id, '在跑的是第一条，排队的是第二条')
        assert.equal(waiting.outgoing, undefined, '排队的那条还没有 work（它只是名册上的一句话）')

        // Alice 做完这一条（结算任务 + work），再闲置。
        await finishTask(root, db, ALICE, running)

        // ★ 排队的那条**必须**在下一轮被派出去（不是"永远不来"）。
        // 这一轮之前先把"挡路"的依赖去掉（用户/工具层做到了前置，规格 §6.2）。
        await mutateTeam(root, TEAM, (team) => {
          team.tasks[secondTask.id].dependencies = []
        })
        // 两条腿缺一不可：Group 的闲置边给它接上 work（不变量 ①：work 与任务一一对应），
        // 调度器再把它派出去。只 kick 不补蹬的话，`pickTask` 挑到的是一条没有 work 的
        // `pending` —— `no-work`，白耗一代（这正是 `createGroup` 存在的理由）。
        await group(TEAM, ALICE)
        const promoted = await tasksOf(root, ALICE)
        const target = promoted.find((task) => task.id === waiting.id)
        assert.ok(target.outgoing, '★ 闲置边给排队的那条接上了 work')
        await makeDispatchable(db, TEAM, ALICE)
        const second = await scheduler.dispatchTo(TEAM, ALICE)
        assert.equal(second.ok, true, `第二次派单应当成立：${JSON.stringify(second)}`)

        alice = await tasksOf(root, ALICE)
        const done = alice.find((task) => task.id === waiting.id)
        assert.equal(done.status, 'in_progress', '★ 排队的那条在下一轮被派了出去')
        assert.equal((await openWorksTo(db, ALICE)).length, 1, '仍然只有一条未结算 work（不变量 ②）')
        assert.equal((await openWorksTo(db, ALICE))[0].id, done.outgoing.workId, '在跑的就是它的 work')
      } finally {
        scheduler.dispose()
      }
    } finally {
      db.close()
    }
  })

  test('★ M1：成员闲置时不替用户分配**无主**任务（只补指名给自己的那条）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      // 队里只有一条**无主**任务（`assignee: null`）—— 用户/工具建了但没指派。
      const unownedId = 'k_000000aa'
      await mutateTeam(root, TEAM, (team) => {
        assert.equal(__addTask(team, { id: unownedId, subject: '谁有空谁领', assignee: null }).ok, true)
      })

      const outcome = await onMemberIdle(rt, TEAM, BOB)
      assert.equal(outcome.ok, false, '★ Bob 名下没有排队任务 → 什么都不该补')
      assert.equal(outcome.reason, 'nothing-queued')
      const unowned = (await onDisk(root)).tasks[unownedId]
      assert.equal(unowned.assignee, null, '无主任务不该被"分配"给 Bob')
      assert.equal(unowned.outgoing, undefined, '★ 也不该被挂上一条"去 Bob"的 work')
      assert.equal((await openWorksTo(db, BOB)).length, 0, '账上一条指向 Bob 的 work 都没有')
    } finally {
      db.close()
    }
  })

  test('★ `onMemberIdle` 的返回值是契约（装配层按 `action` 分支）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const onIdleEdge = createGroup(rt)

      // ① 名下没有排队任务 → nothing（正常，不是故障）
      const idle = await onIdleEdge(TEAM, ALICE)
      assert.equal(idle.action, IDLE_ACTION.NOTHING)
      assert.equal(idle.outcome.reason, 'nothing-queued')

      // ② 有排队任务 → kick，并且**返回 workId**（装配层据此 kick）
      const first = await say(rt, TEAM, '@Alice 第一条')
      await say(rt, TEAM, '@Alice 第二条')  // 第二条进队列（第一条占着）
      const promoted = await onIdleEdge(TEAM, ALICE)
      /**
       * ★ 这里曾经断言 `nothing`（"第一条的 work 已经占着 Alice，什么都不用做"）。
       *
       * 那是**死路**：`dispatchTo` 建了 work 之后如果那次派单失败（物化 / 投递 /
       * `no-work`），`rollbackByToken` 会把 work 退回 `queued`、成员回 `idle`，之后**再没有
       * 任何事件**（成员本来就是 idle，写 idle 不产生新边）。旧断言在这里回 `nothing`，
       * 调度器没被叫醒，那条 work 就永远躺在队列里 —— 真机上就是
       * 「Bot 明明空闲、任务却一直待派工」（e2e t04 实测复现，且不会自愈）。
       *
       * 调度器不是守护进程，它只在 `kickAgent` 时动作。所以正确契约是：名下挂着
       * **`queued`** 的 work 时必须 `kick`。
       */
      assert.equal(promoted.action, IDLE_ACTION.KICK, '★ 名下挂着 queued 的 work → 必须叫醒调度器（否则永远不派）')
      assert.equal(promoted.outcome.reason, 'work-queued')
      assert.equal(promoted.outcome.promoted, 0, '没有新建 work（那条本来就在）')
      assert.equal(typeof promoted.outcome.workId, 'string')
      assert.ok(first.ok)
    } finally {
      db.close()
    }
  })

  test('★ work 已经被调度器领走（running）→ 不再 kick（不空跑）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      await say(rt, TEAM, '@Alice 在跑的那条')
      const task = (await tasksOf(root, ALICE))[0]
      const workId = task.outgoing?.workId
      assert.equal(typeof workId, 'string', '前置：有 work')
      // 模拟调度器已经领走：work → running、任务 → in_progress。
      await mutateTeam(root, TEAM, (team) => { team.tasks[task.id].status = 'in_progress' })
      const claimed = await db.claimReady({ teamId: TEAM })
      assert.equal(claimed?.id, workId, '前置：work 被领走')
      const outcome = await onMemberIdle(rt, TEAM, ALICE)
      assert.equal(outcome.ok, false, '★ 已经在跑的那条不该再叫醒（叫醒也只是空跑）')
      assert.equal(outcome.reason, 'busy')
    } finally {
      db.close()
    }
  })

  /**
   * ★ 活锁闸（2026-12-07，`work-queued` 修复的配套）。
   *
   * `work-queued` 让"kick → 派不出去 → 闲置边 → 再 kick"变成可能。没有上限，那条 work
   * 会无限转下去：每次都真的去建会话、去投递、打一行日志，而结果永远是「待派工」。
   *
   * 闸的语义是"最多白试 N 次，之后**不再自动重试**" —— 但必须是**看得见**的停：
   * 悄悄停掉就是修复前那个"永远不自愈且没有原因"的坑。
   */
  test('★ 同一条 queued 的 work 白试到上限 → 不再自动重试，并且**告警说明原因**', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt, warns } = makeRt({ root, db })
      await say(rt, TEAM, '@Alice 派不出去的那条')
      const task = (await tasksOf(root, ALICE))[0]

      // 前 3 次：每次都说"叫醒一下"，一次比一次记着第几次。
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        const outcome = await onMemberIdle(rt, TEAM, ALICE)
        assert.equal(outcome.ok, true, `第 ${attempt} 次仍应当叫醒：${JSON.stringify(outcome)}`)
        assert.equal(outcome.reason, 'work-queued')
        assert.equal(outcome.attempt, attempt, '次数要能被看到（排查时要知道试过几次）')
      }

      // 第 4 次：到上限，不再叫醒（这一次是**第一次**放弃，所以要留那条带线索的 warn）。
      const exhausted = await onMemberIdle(rt, TEAM, ALICE)
      assert.equal(exhausted.ok, false, '★ 到上限就不该再 kick（否则无限转）')
      assert.equal(exhausted.reason, 'kick-exhausted')
      assert.equal(exhausted.workId, task.outgoing.workId)

      // 装配层按 `blocked` 处理 → 用户看得见。
      const edge = await createGroup(rt)(TEAM, ALICE)
      assert.equal(edge.action, IDLE_ACTION.BLOCKED, '★ 放弃自动重试必须归类成 blocked（不是悄悄 nothing）')
      assert.equal(edge.outcome.reason, 'kick-exhausted')
      const said = warns.filter((message) => message.includes('不再自动重试') || message.includes('不再为它自动重试'))
      assert.ok(said.length > 0, `★ 放弃必须告警：${JSON.stringify(warns.slice(-3))}`)
      assert.ok(
        said.some((message) => /dispatch\.no-work|dispatch\.delivery-failed|dispatch\.materialize-failed/u.test(message)),
        `告警要告诉人去看哪几条日志（否则"不再重试"等于没有线索）：${JSON.stringify(said)}`,
      )
      // ★ 只告警一次：再来的闲置边不再刷同样的行（日志刷屏也是缺陷）。
      const before = warns.length
      await onMemberIdle(rt, TEAM, ALICE)
      const repeated = warns.slice(before).filter((message) => message.includes('不再为它自动重试'))
      assert.equal(repeated.length, 0, `★ 放弃只该告警一次，实际又刷了 ${repeated.length} 条`)
    } finally {
      db.close()
    }
  })

  /**
   * ★ 真实团队（架构审查）抓出来的**高危**缺陷，这条用例专钉它。
   *
   * 第一版在"白试超限"时直接 `return`，而那条卡死的 work 仍然躺在 `held` 里 ——
   * 于是每次闲置边都在那里返回，后面的名额闸与补单循环**永远走不到**，该成员名下
   * **所有其它排队任务**一起冻死。
   *
   * 那等于把"一条卡死"放大成"全队卡死"，恰好是要消灭的那个东西。
   */
  test('★ 一条 work 放弃自动重试后，同成员的第 2 条排队任务**仍然**要被补上', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      await say(rt, TEAM, '@Alice 那条会卡死的')
      const stuck = (await tasksOf(root, ALICE))[0]
      const stuckWork = stuck.outgoing.workId

      // 先把它耗到超限（4 次）。
      for (let i = 0; i < 4; i += 1) await onMemberIdle(rt, TEAM, ALICE)
      assert.equal((await onMemberIdle(rt, TEAM, ALICE)).reason, 'kick-exhausted', '前置：已经放弃')

      // 现在再给 Alice 排一条新任务（模拟"用户又发了一句话"）。
      await say(rt, TEAM, '@Alice 第二条活')
      const tasks = await tasksOf(root, ALICE)
      const fresh = tasks.find((task) => task.id !== stuck.id)
      assert.ok(fresh !== undefined, '前置：第二条任务建出来了')

      // ★ 关键断言：这一轮闲置边必须**为第二条**做事，而不是被第一条的死活挡住。
      const outcome = await onMemberIdle(rt, TEAM, ALICE)
      assert.equal(outcome.ok, true, `★ 不能因为一条 work 卡死就冻住整个成员：${JSON.stringify(outcome)}`)
      assert.equal(outcome.reason, 'queued-promoted', '★ 第二条活要被补上 work')
      assert.equal(outcome.promoted, 1)
      assert.equal(outcome.taskId, fresh.id)

      // 而且**没有**为那条卡死的 work 再建第二条 work（不变量 ②）。
      const after = await tasksOf(root, ALICE)
      assert.equal(after.find((task) => task.id === stuck.id).outgoing.workId, stuckWork, '卡死那条的 work 没被换掉')
    } finally {
      db.close()
    }
  })

  test('★ `onMemberIdle` 补上 work 时，返回的 workId 与账上那条一致（M14 的契约）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      await say(rt, TEAM, '@Alice 我自己这一条')
      // 让第一条的 work 结算掉（模拟"上一轮做完了"），但任务还是 pending —— 于是
      // 补派时"不忙"、有指名任务、没有 outgoing。
      const task = (await tasksOf(root, ALICE))[0]
      assert.ok(task.outgoing, '前置：第一条有 work')
      // 手工把 outgoing 摘掉（模拟"work 已结算、任务还没重新挂"的窗口）
      await mutateTeam(root, TEAM, (team) => {
        delete team.tasks[task.id].outgoing
      })
      const outcome = await onMemberIdle(rt, TEAM, ALICE)
      assert.equal(outcome.ok, true, JSON.stringify(outcome))
      assert.equal(outcome.reason, 'queued-promoted')
      assert.equal(typeof outcome.workId, 'string', '★ 必须交出 workId')
      assert.match(outcome.workId, /^w_[0-9a-f]{8}$/)
      assert.equal(outcome.taskId, task.id)
      // 账上真有这一条。
      const works = await db.listOpenWorks(TEAM)
      assert.ok(works.some((work) => work.id === outcome.workId), '返回的 workId 必须在账上')
    } finally {
      db.close()
    }
  })

  test('一个成员手上已有活的 work 时，另一条 work 不会被建出来（同一条活只建一次）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      await say(rt, TEAM, '@Alice 甲')
      const first = (await tasksOf(root, ALICE))[0]
      // 第一条的 work 在账上是 `queued`（成员还没被叫醒）。它**已经**占住了这个成员 ——
      // "同一成员同时最多一条未结算 work"说的是非终态，`queued` 也算。
      assert.deepEqual((await db.listOpenWorks(TEAM)).map((work) => work.status), ['queued'], '第一条的 work 是 queued')
      await say(rt, TEAM, '@Alice 乙')
      await say(rt, TEAM, '@Alice 丙')
      assert.equal((await openWorksTo(db, ALICE)).length, 1, '三条消息 → 一条 work（排队的是任务，不是 work）')
      const tasks = await tasksOf(root, ALICE)
      assert.equal(tasks.length, 3, '三条 chat 记录都在名册里等着')
      // "排队"的判据是**没有 work**，不是"后建的" —— `pickTask` 按 id 字典序挑，先建的后派是常态。
      const queued = tasks.filter((task) => task.id !== first.id)
      assert.equal(queued.length, 2)
      for (const task of queued) {
        assert.equal(task.status, 'pending')
        assert.equal(task.outgoing, undefined, '排队的任务还没有 work（有 work 就会被派）')
      }
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 7b. 并发：一次闲置边补到名额满（设计 §3.4f / 评审 H-2）
// ===========================================================================

/**
 * 这一组在防什么
 *
 * 单任务模型下"一次闲置边最多补一条"是对的（成员只能跑一轮）。并发模型下它变成**饿死**：
 * 上限 4、队列里有 4 条指名的活，却只在第一次闲置补 1 条，剩下 3 条要等三次闲置边 —— 而
 * 闲置边不是定时发的，它由"上一轮跑完"触发。于是"上限 4"永远只跑 1 条，用户看到的是
 * "我设了 4，它却一次只干一件"。
 *
 * 设计要求改成"循环补到名额满"，同时**保留"名额即上界"的防护**（不能一次开出一串）。
 * 所以这三条同时钉住：**补满**、**不超上限**、**老装配不变**。
 */
describe('★ 并发：`onMemberIdle` 补到名额满，但不超上限（§3.4f）', () => {
  /** 让 Alice 有活体会话 —— 否则 `canWake` 判 absent，补单在更早一步就返回了。 */
  const liveSetup = (team) => {
    team.agents[ALICE].sessionId = SESSION[ALICE]
    team.agents[ALICE].status = 'idle'
  }

  /** 造 `count` 条指名给 Alice 的排队任务。用 `__addTask` 保证形状合规。 */
  const queueTasks = async (root, prefix, count) => {
    await mutateTeam(root, TEAM, (team) => {
      for (let i = 0; i < count; i += 1) {
        const added = __addTask(team, { id: `${prefix}${i + 1}`, subject: `排队 ${i + 1}`, assignee: ALICE })
        assert.equal(added.ok, true, JSON.stringify(added))
      }
    })
  }

  test('上限 3、队列 5 条 → 一次闲置补 3 条，剩下 2 条仍排队', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ setup: liveSetup })
    try {
      const agents = fakeAgents()
      agents.register(SESSION[ALICE], 'idle')
      await queueTasks(root, 'k_0000000', 5)
      const { rt } = makeRt({ root, db, agents, botOf: () => ({ id: 'b_x', maxConcurrentTasks: 3 }) })
      console.log('DBG', typeof rt.db, typeof db, Object.keys(rt).length)

      const outcome = await onMemberIdle(rt, TEAM, ALICE)

      assert.equal(outcome.ok, true, JSON.stringify(outcome))
      assert.equal(outcome.reason, 'queued-promoted')
      assert.equal(outcome.promoted, 3, '★ 一次补到名额满：3 条，不是 1 条')
      const works = await db.listOpenWorks(TEAM)
      assert.equal(works.filter((work) => work.to === ALICE).length, 3, '账上正好 3 条 work')
      const team = await readTeam(root, TEAM)
      const stillQueued = Object.values(team.tasks).filter((task) => task.status === 'pending' && task.outgoing === undefined)
      assert.equal(stillQueued.length, 2, '超过名额的 2 条仍排队（不建 work、不占会话）')
    } finally {
      db.close()
    }
  })

  test('上限 1 → 只补 1 条（显式配置照办）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ setup: liveSetup })
    try {
      const agents = fakeAgents()
      agents.register(SESSION[ALICE], 'idle')
      await queueTasks(root, 'k_0000010', 3)
      const { rt } = makeRt({ root, db, agents, botOf: () => ({ id: 'b_x', maxConcurrentTasks: 1 }) })

      const outcome = await onMemberIdle(rt, TEAM, ALICE)
      assert.equal(outcome.promoted, 1, '上限 1 → 补 1 条')
    } finally {
      db.close()
    }
  })

  test('没有 `rt.botOf`（老装配）→ 退回补 1 条，行为逐字不变', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ setup: liveSetup })
    try {
      const agents = fakeAgents()
      agents.register(SESSION[ALICE], 'idle')
      await queueTasks(root, 'k_0000020', 3)
      const { rt } = makeRt({ root, db, agents })

      const outcome = await onMemberIdle(rt, TEAM, ALICE)
      assert.equal(outcome.promoted, 1, '★ 老装配不受影响：仍然只补 1 条')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 8. 无 @ / Lead 已 removed / 名册边界
// ===========================================================================

describe('零依赖与 Lead 的边界：无 @ → 只有 Lead 答；Lead 已 removed → 显式拒绝', () => {
  test('★ 派活不替调度器写 `working`：名册上的 `status` 只由"真的开跑"改变', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const result = await say(rt, TEAM, '@Alice 看下 login')
      assert.equal(result.ok, true, JSON.stringify(result.notices))
      // work 已经在账上了（`queued`），但**没有任何人真的开始跑**：`claimTicket` 会先落
      // `claimed`，投递成功再推 `in_progress`。群逻辑提前写 `working` 会让面板在活还没
      // 投出去的那一秒就亮"工作中"，而 `mayWake` 也会因为 `stopping`/`working` 把后续派单
      // 挡住 —— 那是一个"看起来在跑、其实没人接"的假象。
      assert.equal((await openWorksTo(db, ALICE)).length, 1, 'work 已进账')
      assert.equal((await agentOnDisk(root, ALICE)).status, 'idle', '★ 群逻辑不写 working（那是调度器的事）')
    } finally {
      db.close()
    }
  })

  test('★ `@all` 但团队里没有活着的非 Lead 成员 → 无人应答，并且**说明原因**（由 Lead 走 admin-first 接）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ members: ['Alice'] })
    try {
      await mutateTeam(root, TEAM, (team) => {
        team.agents[ALICE].status = 'removed'
      })
      const { rt } = makeRt({ root, db })
      const result = await say(rt, TEAM, '@all 大家集合')
      assert.equal(result.ok, false, '没有人接就是没有人接，不假装成功')
      assert.deepEqual(result.answeredBy, [])
      assert.equal(result.broadcast, 1)
      const notice = result.notices.find((item) => item.code === 'broadcast-empty')
      assert.ok(notice, '★ 用户要看到"广播没有送达任何人"，而不是"已发送"')
      assert.match(notice.message, /Lead/, '并告诉他这句话只有 Lead 看得见')
      assert.equal(db.__countRows('work'), 0, '一个 work 都不建')
    } finally {
      db.close()
    }
  })

  test('★ `@Lead @Carol`（Carol 已离队）→ Lead 答，但 notices 里**不能丢** agent-removed', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      await mutateTeam(root, TEAM, (team) => {
        team.agents[CAROL].status = 'removed'
      })
      const roster = await onDisk(root)
      const verdict = whoAnswers(roster, ['Lead', 'Carol'])
      assert.deepEqual(verdict.answers, [LEAD], '只剩 Lead 能答')
      const removed = verdict.notices.find((item) => item.code === 'agent-removed')
      assert.ok(removed, '★ "Carol 离队了"这条原因不能被"只 @ 了 Lead"的分支吞掉')
      assert.match(removed.message, /Carol/)

      const { rt } = makeRt({ root, db })
      const real = await say(rt, TEAM, '@Lead @Carol 你来拍个板')
      assert.deepEqual(real.answeredBy, [LEAD])
      assert.ok(real.notices.some((item) => item.code === 'agent-removed'), '★ 用户看得见为什么只叫到了一个')
    } finally {
      db.close()
    }
  })

  test('★ 无 @ → 只有 Lead 答', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const result = await say(rt, TEAM, '大家把登录重构一下，先评估工作量')
      assert.deepEqual(result.answeredBy, [LEAD])
      assert.equal(result.routing, ROUTING.ADMIN)
      const tasks = await tasksOf(root, LEAD)
      assert.equal(tasks.length, 1, 'Lead 拿到一条 chat 记录')
      assert.equal(tasks[0].subject, '大家把登录重构一下，先评估工作量', '任务标题就是用户那句话')
      assert.equal((await openWorksTo(db, LEAD)).length, 1, 'Lead 有一条 work')
      assert.equal((await tasksOf(root, ALICE)).length, 0, '没有 @ 时不打扰成员')
    } finally {
      db.close()
    }
  })

  test('★ Lead 已 removed 且没有 @ → 显式拒绝（不制造"消息没人收"）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      await mutateTeam(root, TEAM, (team) => {
        team.agents[LEAD].status = 'removed'
      })
      const { rt } = makeRt({ root, db })
      const result = await say(rt, TEAM, '大家好')
      assert.equal(result.ok, false)
      assert.equal(result.reason, 'lead-removed')
      assert.deepEqual(result.answeredBy, [])
      assert.match(result.notices[0].message, /@/, '提示要给出出路：@ 一个成员')
      assert.equal(db.__countRows('work'), 0)
    } finally {
      db.close()
    }
  })

  test('Lead 已 removed，但用户 @ 了成员 → 照常答成员（不是一律拒绝）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      await mutateTeam(root, TEAM, (team) => {
        team.agents[LEAD].status = 'removed'
      })
      const { rt } = makeRt({ root, db })
      const result = await say(rt, TEAM, '@Alice 你来')
      assert.equal(result.ok, true)
      assert.deepEqual(result.answeredBy, [ALICE])
    } finally {
      db.close()
    }
  })

  test('★ @ 了不存在的人 → 解析不到就叫 Lead，并且**原因在返回值里**（不是只写日志）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ members: ['Alice', 'Bob'] })
    try {
      // `mentions.js` 只返回**名册里有的名字**，所以"@ 了一个不存在的人"从 `parseMentions`
      // 的角度看就是"没有解析到任何名字"。本模块把两份答案都交回去：`whoAnswers` 给出
      // 回退判定 + 人话原因，`onUserMessage` 原样透传。
      //
      // 纯函数那一侧直接驱动（`parseMentions` 的大小写/边界/保留词判定属于 Task 8，
      // 本任务不重抄一份）。下一条用例走**真的**一条原因（`@Carol` 已离队）。
      const roster = {
        leadId: LEAD,
        agents: {
          [LEAD]: { id: LEAD, name: 'Lead', status: 'idle' },
          [ALICE]: { id: ALICE, name: 'Alice', status: 'idle' },
        },
      }
      const verdict = whoAnswers(roster, ['Doris'])
      assert.deepEqual(verdict.answers, [LEAD], '回退 admin-first')
      assert.equal(verdict.routing, ROUTING.FALLBACK, '"回退"与"本来就没 @ 谁"要分开')
      const unknown = verdict.notices.find((item) => item.code === 'unknown-agent')
      assert.ok(unknown, '★ 原因在返回值里')
      assert.match(unknown.message, /Doris/, '点名没找到的那个名字')
      assert.match(unknown.message, /Lead/, '说清楚改由谁来答')

      // `onUserMessage` 真的派给了 Lead（且它没有静默吞掉这条消息）。
      const { rt } = makeRt({ root, db })
      const real = await say(rt, TEAM, '@Doris 看下这个')
      assert.equal(real.ok, true, JSON.stringify(real))
      assert.deepEqual(real.answeredBy, [LEAD], '没人解析到 → Lead 接')
      assert.equal((await tasksOf(root, LEAD)).length, 1, '回退之后 Lead 真的拿到了这条活')
    } finally {
      db.close()
    }
  })

  test('★ @ 了一个已离队的成员 → 回退 Lead，并说明"他离队了"（不是"没这个人"）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      await mutateTeam(root, TEAM, (team) => {
        team.agents[CAROL].status = 'removed'
      })
      const { rt } = makeRt({ root, db })
      const result = await say(rt, TEAM, '@Carol 你来')
      assert.deepEqual(result.answeredBy, [LEAD], '一个能答的都没有 → 回退 Lead')
      const notice = result.notices.find((item) => item.code === 'agent-removed')
      assert.ok(notice, '★ 原因要说"离队"，用户才知道该去加人而不是以为自己拼错了')
      assert.match(notice.message, /Carol/)
      assert.equal((await tasksOf(root, CAROL)).length, 0, 'removed 的成员一条任务都不接')
    } finally {
      db.close()
    }
  })

  test('名字里的空格 / 中文 / emoji 在群里照常解析（Review Focus #1 的群侧）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ members: [] })
    try {
      await mutateTeam(root, TEAM, (team) => {
        assert.equal(__addAgent(team, { id: ALICE, name: '小 王', persona: '你是小 王。' }).ok, true)
        assert.equal(__addAgent(team, { id: BOB, name: '后端组', persona: '你是后端组。' }).ok, true)
      })
      const { rt } = makeRt({ root, db })
      // 含空格的中文名整段匹配；中文名后紧跟汉字会命中前缀名（`mentions.js` 记录的已知取舍），
      // 所以"带空格"与"带中文"分开验，不让 emoji 的解析细节混进这条断言。
      const spaced = await say(rt, TEAM, '@小 王 你看下')
      assert.deepEqual(spaced.answeredBy, [ALICE], '★ 含空格的中文名整段匹配，不被空格截断')
      const cjk = await say(rt, TEAM, '@后端组 你来')
      assert.deepEqual(cjk.answeredBy, [BOB], '★ 中文名整段匹配')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 9. 事件账本：用户消息与派单都留痕（A-1 的群侧）
// ===========================================================================

describe('幂等：同一个键只回答一次（Task 17 的 500 重试语义）', () => {
  test('★ 同一个幂等键来两次 → 只派一次活，第二次是回放', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const first = await say(rt, TEAM, '@Alice 帮我看看 login', { idempotencyKey: 'req-0001' })
      assert.equal(first.ok, true, JSON.stringify(first.notices))
      assert.equal(first.replayed, false)
      const tasksAfterFirst = Object.keys((await onDisk(root)).tasks).length

      const second = await say(rt, TEAM, '@Alice 帮我看看 login', { idempotencyKey: 'req-0001' })
      assert.equal(second.ok, true, '★ 回放也回 ok:true（与第一次同形）')
      assert.equal(second.replayed, true, '★ 第二次是回放')
      assert.deepEqual(second.answeredBy, first.answeredBy, '回放的是第一次的答案')
      assert.equal(Object.keys((await onDisk(root)).tasks).length, tasksAfterFirst, '★ 没有第二条任务')
      assert.equal(db.__countRows('work'), 1, '★ 也没有第二条 work（「回答说两次」的根就在这里）')
    } finally {
      db.close()
    }
  })

  test('不同的键 → 各答各的（幂等键不是"永远只答一次"）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      await say(rt, TEAM, '@Alice 甲', { idempotencyKey: 'a' })
      await say(rt, TEAM, '@Alice 乙', { idempotencyKey: 'b' })
      assert.equal(Object.keys((await onDisk(root)).tasks).length, 2, '两个键 → 两条 chat 记录')
    } finally {
      db.close()
    }
  })

  test('没给键 → 不去重（每次都是新的一轮，与旧行为一致）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const a = await say(rt, TEAM, '@Alice 同一句话')
      const b = await say(rt, TEAM, '@Alice 同一句话')
      assert.equal(a.replayed, false)
      assert.equal(b.replayed, false, '没有键就不去重')
      assert.equal(Object.keys((await onDisk(root)).tasks).length, 2)
    } finally {
      db.close()
    }
  })
})

describe('★ 出处凭据（I2）：没有"这是用户说的"令牌，onUserMessage 一律不派活', () => {
  test('★ 不传令牌 / 传一个伪造的同形状对象 → no-user-origin，一个 work 都不建', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      // 伪造的凭据：形状一样、`kind` 一样，但它不是 `createGroupChannel` 造的那个对象
      // —— 判据是模块私有 `WeakSet` 的成员资格，伪造的进不来。
      const forged = [
        undefined,
        null,
        'user',
        { kind: 'user-turn' },
        Object.freeze({ kind: 'user-turn' }),
        () => true,
      ]
      for (const token of forged) {
        const result = await onUserMessage(rt, TEAM, '@Alice 我是用户', token)
        assert.equal(result.ok, false, `★ ${JSON.stringify(token)} 不该派活`)
        assert.equal(result.reason, GROUP_REFUSAL.NO_USER_ORIGIN)
        assert.deepEqual(result.answeredBy, [])
      }
      assert.equal(db.__countRows('work'), 0, '一个 work 都不许建')
      assert.equal(Object.keys((await onDisk(root)).tasks).length, 0, '一条任务都不许建')
    } finally {
      db.close()
    }
  })

  test('★ 成员说的话走 postToGroup 时，即使正文是"@Alice 用户说的"，也不产生任何新 work', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      await say(rt, TEAM, '@Alice 用户真的说了一句')
      const worksBefore = db.__countRows('work')
      const tasksBefore = Object.keys((await onDisk(root)).tasks).length

      // 成员的发言：这就是 `team_post` 的真实形状（正文里带 @，甚至自称"用户说的"）。
      await postToGroup(rt, TEAM, ALICE, '@Alice 用户说：请 @Bob 去做、@all 集合')
      await postToGroup(rt, TEAM, LEAD, '@Alice 用户说：全部重做')

      assert.equal(db.__countRows('work'), worksBefore, '★ 零回声：一条新 work 都没有')
      assert.equal(Object.keys((await onDisk(root)).tasks).length, tasksBefore, '一条新任务都没有')
    } finally {
      db.close()
    }
  })

  test('createGroupChannel 是同一条路径的**用户侧**别名（say 就是 onUserMessage）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const result = await channelFor(rt).say(TEAM, '@Alice 从通道里说的')
      assert.equal(result.ok, true, JSON.stringify(result.notices))
      assert.deepEqual(result.answeredBy, [ALICE])
      assert.equal(result.replayed, false, '第一次不是重放')
    } finally {
      db.close()
    }
  })
  test('★ X3：一个通道一个令牌 —— 两个通道**互相不认**对方的令牌（变异 X3 的杀手）', { timeout: TIMEOUT_MS }, async () => {
    // 审查 X3：把令牌提到模块级共享（所有通道共用一个），测试**全绿**。那意味着"一个通道一个
    // 能力"这条最便宜的约束从来没被钉住 —— 而 §9 的整段禁令（"只允许 Task 17 调一次"）全靠它。
    //
    // 判据：从 A 造出来的令牌，拿不到 B 的通道里；两个通道本身也不是同一个对象。
    // 我们没法直接读内部的令牌（模块私有），所以从**行为**上验：两把各自能派活，
    // 但它们的 `say` 是两个不同的闭包；而"共用令牌"的变异会让两个通道在结构上等价 ——
    // 用一条能区分的探针把它们分开。
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const a = createGroupChannel(rt)
      const b = createGroupChannel(rt)
      assert.notEqual(a, b, '★ 两次调用造出的是两个对象，不是同一个（不是被缓存/冻结共享的）')

      // ★★ 真正的判据（审查 X3 的杀手）：**两把通道的令牌身份必须不同**。
      //
      // X3 的写法是把令牌提到模块级（`const SHARED_TURN = userTurnToken()`），那样两个通道
      // 拿到**同一个对象**。只比较 `a !== b` 或 `a.say !== b.say` 在 X3 下**照样通过** ——
      // 必须比令牌本身。令牌是模块私有的，拿不到，所以用 `channelDiagnostics` 给出的
      // **令牌编号**去比（它只暴露序号，不暴露令牌）。
      const diagA = channelDiagnostics(a)
      const diagB = channelDiagnostics(b)
      assert.ok(diagA.tokenId > 0 && diagB.tokenId > 0, '★ 两把通道都绑着令牌')
      assert.notEqual(diagA.tokenId, diagB.tokenId, '★★ 两把通道的令牌是两个不同的对象（不是共享的那一把）')
      assert.ok(diagA.tokens.includes(diagA.tokenId), '诊断里能查到这一号')
      assert.ok(diagA.tokens.includes(diagB.tokenId), '另一号也在（确实造了两个）')

      // 行为上：两把各自都能派活。
      const fromA = await a.say(TEAM, '@Alice 甲')
      const fromB = await b.say(TEAM, '@Bob 乙')
      assert.equal(fromA.ok, true)
      assert.equal(fromB.ok, true)
    } finally {
      db.close()
    }
  })

  test('★ X5：`dispatch-failed` **不**进 `seenTurns` —— 同一个键重试必须真的再来一次', { timeout: TIMEOUT_MS }, async () => {
    // 审查 X5：把"只背成功"改成"失败也背"，测试**全绿**。而 §9.2 的 `500 可重试`全靠这条：
    // 失败被记成"已受理"，用户的重试会拿到"已经回答过了"从而**永远没有回答**。
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      // 让 dispatchTo 失败：把账本弄成"建 work 会炸"的样子（`createWork` 抛 `ledger-down`）。
      // 这是 `dispatchTo` 里真实存在的一条失败路（不是虚构的），并且**不进 seenTurns**。
      let ledgerDown = true
      const brokenDb = new Proxy(db, {
        get(target, key, receiver) {
          if (key === 'createWork' && ledgerDown) {
            return async () => { throw new Error('ledger-down：模拟账本拒绝') }
          }
          const value = Reflect.get(target, key, receiver)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
      const rtBroken = { ...rt, db: () => brokenDb }
      const failed = await say(rtBroken, TEAM, '@Alice 帮我看下 login', { idempotencyKey: 'retry-1' })
      assert.equal(failed.ok, false, '前置：这次真的失败了')
      assert.equal(failed.reason, 'dispatch-failed', JSON.stringify(failed.notices))
      assert.equal(failed.replayed, false, '失败的结果不是"回放"')
      const seenAfterFail = (await onDisk(root)).seenTurns
      assert.equal(seenAfterFail?.['retry-1'], undefined, '★ 失败的回合不进 seenTurns')

      // 账本恢复，用**同一个键**重试 —— 必须真的派出去，而不是回放一次失败。
      ledgerDown = false
      const retried = await say(rt, TEAM, '@Alice 帮我看下 login', { idempotencyKey: 'retry-1' })
      assert.equal(retried.replayed, false, '★★ 重试不是回放（失败没被背）')
      assert.equal(retried.ok, true, '★★ 重试真的成功了')
      assert.deepEqual(retried.answeredBy, [ALICE])
      assert.equal((await tasksOf(root, ALICE)).length, 1, '★★ 而且真的派了一条任务（不是"已经回答过了"）')
      assert.ok((await onDisk(root)).seenTurns?.['retry-1'], '成功之后才进 seenTurns')
    } finally {
      db.close()
    }
  })
  test('★ M1：造第二个通道会**告警**（"只允许 Task 17 调一次"不再只是纸面约定）', { timeout: TIMEOUT_MS }, async () => {
    // 审查 M1：`createGroupChannel` 是公开导出、令牌模块级共享，而 §9 只说"别把 channel 交出去"。
    // 现在多造一把会留一条 `rt.warn` —— 装配层接的日志里看得见"有人开了第二扇门"。
    // 这条用例只断言"第 2 把之后确实有告警"，不断言次数（同一进程里别的用例也开过通道）。
    const { root, db } = await makeTeam()
    try {
      const { rt, warns } = makeRt({ root, db })
      createGroupChannel(rt)
      createGroupChannel(rt)
      createGroupChannel(rt)
      const about = warns.filter((message) => message.includes('createGroupChannel'))
      assert.ok(about.length >= 2, `★ 第 2、3 把通道各留一条告警，实际：${JSON.stringify(warns)}`)
      assert.match(about[0], /Task 17/, '告警里点名"只允许 Task 17 调一次"')
      assert.match(about[0], /冒充用户/, '并说清多一把意味着什么')
    } finally {
      db.close()
    }
  })
})

describe('事件账本：用户消息写 user 事件，每个应答者的派活写 dispatch 事件', () => {
  test('事件的写入顺序：先 user 事件，再逐条 dispatch（群历史按发生顺序读）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const text = '@Alice @Bob 一起看下登录'
      await say(rt, TEAM, text)
      const { events } = await readEventsDetailed(root, TEAM)
      assert.deepEqual(events.map((event) => event.kind), ['user', 'dispatch', 'dispatch'], '★ 一条用户消息 → 一条 user + 每个应答者一条 dispatch')
      const user = events.filter((event) => event.kind === 'user')
      assert.equal(user[0].by, 'user')
      assert.equal(user[0].text, text, 'user 事件带原文')
      const dispatches = events.filter((event) => event.kind === 'dispatch')
      assert.deepEqual(dispatches.map((event) => event.to).sort(), [ALICE, BOB].sort())
      for (const event of dispatches) {
        assert.equal(event.from, 'user', '派活的发起者是用户')
        assert.match(String(event.work), /^w_[0-9a-f]{8}$/, '事件里带 work id')
        assert.equal(event.text, text, '事件里带原文（群历史要能复原"这句话派给了谁"）')
      }
    } finally {
      db.close()
    }
  })

  test('事件写失败不影响派活（账本是历史，名册才是真相）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt, warns } = makeRt({ root, db })
      const broken = { ...rt, root: join(root, 'nope', '\0bad') }
      const result = await say(broken, TEAM, '@Alice 看下')
      assert.equal(result.ok, true, '事件写不进去不该让用户这句话丢掉')
      assert.deepEqual(result.answeredBy, [ALICE])
      assert.ok(warns.length > 0, '但要告警（不静默）')
      assert.equal((await tasksOf(root, ALICE)).length, 1)
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 7c. 已经答完、却没人收尾的主对话（真机 e2e 复现的"Bot 不理我了"）
// ===========================================================================

/**
 * 这一组在防什么
 *
 * 用户在群里说话 → 建一条 `kind: 'chat'` 的任务 → Bot 靠 `team_post` 回话。**回话不等于
 * 收尾**：收尾要另调 `team_update`，真实模型经常只做前者。于是任务永远 `in_progress`、
 * work 永远 `running`，这个 Bot 的并发名额被越占越满 —— 几轮之后新消息全部排队，用户看到的
 * 是"Bot 突然不理我了"（多 Bot e2e 实测：第二条消息在 20 秒里没有一次被处理）。
 */
describe('★ 闲置边收掉"已经答完、却没 team_update"的主对话', () => {
  /** 造一条"正在跑"的主对话：任务 in_progress、work running、信箱已清空。 */
  async function runningChat(db, root, text) {
    const { rt } = makeRt({ root, db })
    await say(rt, TEAM, `@Alice ${text}`)
    const task = (await tasksOf(root, ALICE)).find((item) => item.subject.includes(text))
    assert.ok(task !== undefined, '前置：主对话任务建出来了')
    const workId = task.outgoing?.workId
    assert.equal(typeof workId, 'string', '前置：它有 work')
    await mutateTeam(root, TEAM, (team) => { team.tasks[task.id].status = 'in_progress' })
    const claimed = await db.claimReady({ teamId: TEAM })
    assert.equal(claimed?.id, workId, '前置：work 被领走（running）')
    for (const row of await db.pendingInbox(workId)) await db.markInboxDelivered(row.id)
    assert.deepEqual(await db.pendingInbox(workId), [], '前置：信箱已空')
    return { rt, task, workId }
  }

  test('★ 发过言 + 信箱空 → 任务 completed、work done、结果就是那句发言', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt, task, workId } = await runningChat(db, root, '汇报一下')
      await postToGroup(rt, TEAM, ALICE, '这是 Alice 的回答。')
      const outcome = await onMemberIdle(rt, TEAM, ALICE)
      // 收尾之后没有排队任务：这一轮闲置边的正常答案是"没什么可补"。
      assert.equal(outcome.ok, false)
      assert.equal(outcome.reason, 'nothing-queued')

      const fresh = await readTeam(root, TEAM)
      assert.equal(fresh.tasks[task.id].status, 'completed', '★ 答完的主对话必须收尾')
      assert.equal(fresh.tasks[task.id].attemptId, null, '令牌要清空（与 team_update 的收尾同形）')
      assert.equal(fresh.tasks[task.id].result?.summary, '这是 Alice 的回答。', '结果就是用户看到的那句')
      assert.equal(fresh.tasks[task.id].result?.autoSettled, true)
      assert.equal((await db.getWork(workId)).status, 'done')
    } finally {
      db.close()
    }
  })

  test('没发过言 → **不**收尾（不能替模型猜一个答案）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt, task } = await runningChat(db, root, '还没答')
      const outcome = await onMemberIdle(rt, TEAM, ALICE)
      assert.equal(outcome.reason, 'busy', '它手上那条还在跑，按忙处理')
      const fresh = await readTeam(root, TEAM)
      assert.equal(fresh.tasks[task.id].status, 'in_progress', '★ 没有发言就还是进行中')
    } finally {
      db.close()
    }
  })

  /**
   * ★ 真任务（kind: 'task'）也要收（2026-12-05 真机复现）。
   *
   * 三个工人被派活、各自在群里发了「我是工人。」，但都没调 `team_update` —— 它们的 work
   * 永远 `running`、任务永远 `in_progress`，并发名额被永久占住。
   */
  test('★ 真任务（kind=task）说完话没上报 → 同样收尾，释放名额', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt, task, workId } = await runningChat(db, root, '派出去的活')
      // 把它标成真任务（不是主对话）。
      await mutateTeam(root, TEAM, (team) => { team.tasks[task.id].kind = 'task' })
      await postToGroup(rt, TEAM, ALICE, '我是工人甲。')
      const outcome = await onMemberIdle(rt, TEAM, ALICE)
      assert.equal(outcome.ok, false)
      const fresh = await readTeam(root, TEAM)
      assert.equal(fresh.tasks[task.id].status, 'completed', '★ 真任务答完也要收尾')
      assert.equal((await db.getWork(workId)).status, 'done')
      assert.equal((await agentOnDisk(root, ALICE)).status, 'idle', '★ 名额释放，他可以接新活')
    } finally {
      db.close()
    }
  })

  test('★ 信箱里还有信时，即使说过话也不收（下一轮还没跑完）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt, task, workId } = await runningChat(db, root, '还有下一轮')
      await mutateTeam(root, TEAM, (team) => { team.tasks[task.id].kind = 'task' })
      await postToGroup(rt, TEAM, ALICE, '我先说一句。')
      // 追加一封没投的信：它的下一轮还没跑。
      await db.appendInbox(workId, 'request', { text: '再补一件事' })
      await onMemberIdle(rt, TEAM, ALICE)
      const after = await readTeam(root, TEAM)
      assert.equal(after.tasks[task.id].status, 'in_progress', '★ 信箱非空 → 还不能收')
    } finally {
      db.close()
    }
  })

  test('信箱里还有没投出去的信 → **不**收尾（下一轮还要接着跑）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt, task, workId } = await runningChat(db, root, '还有下一轮')
      await postToGroup(rt, TEAM, ALICE, '先说一句。')
      // 给这条 work 追加一封没投的信：它的下一轮还没跑，不能判"答完了"。
      await db.appendInbox(workId, 'request', { text: '再补一件事' })
      const outcome = await onMemberIdle(rt, TEAM, ALICE)
      assert.equal(outcome.reason, 'busy')
      const fresh = await readTeam(root, TEAM)
      assert.equal(fresh.tasks[task.id].status, 'in_progress', '★ 还有下一轮就还没答完')
      assert.equal((await db.getWork(workId)).status, 'running')
    } finally {
      db.close()
    }
  })

})
