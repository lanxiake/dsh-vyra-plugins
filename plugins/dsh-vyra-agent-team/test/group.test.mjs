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
  MAX_TEXT,
  PASS_TOKEN,
  ROUTING,
  createGroup,
  isPass,
  onUserMessage,
  postToGroup,
  whoAnswers,
} from '../lib/group.js'
import { createScheduler } from '../lib/scheduler.js'
import { openDb } from '../lib/state/db.js'
import { readEventsDetailed } from '../lib/state/events.js'
import { acquire } from '../lib/state/lock.js'
import { __addAgent, emptyTeam, mutateTeam, readTeam, writeTeam } from '../lib/state/team.js'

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
function makeRt({ root, db, agents = fakeAgents(), warn } = {}) {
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

  test('多个 @：去重、保持用户写的顺序、排除 removed、排除 Lead 自己', { timeout: TIMEOUT_MS }, () => {
    const verdict = whoAnswers(roster(), ['Bob', 'Alice', 'Bob', 'Carol', 'Lead'])
    assert.deepEqual(verdict.answers, [BOB, ALICE], '去重 + 保序 + 排除 removed(Carol) + 排除 Lead')
    const codes = verdict.notices.map((notice) => notice.code).sort()
    assert.deepEqual(codes, ['agent-removed', 'lead-is-not-a-target'], '两个被排除的名字都要有原因')
    assert.deepEqual(verdict.ignored, ['Carol', 'Lead'], '被排除的名字留下来（顺序按用户写的）')
  })

  test('★ 只 @ 了 Lead：Lead 答（admin-first 的"Lead 自己"这一路不能被排除掉）', { timeout: TIMEOUT_MS }, () => {
    const verdict = whoAnswers(roster(), ['Lead'])
    assert.deepEqual(verdict.answers, [LEAD], '★ 只 @Lead → 就是 Lead 答，不能变成"没人答"')
    assert.deepEqual(verdict.notices, [], '这不是"被排除"，这是 admin-first 的正路')
    assert.deepEqual(verdict.ignored, [])
  })

  test('同一批 @ 里既有 Lead 又有别人：Lead 让位，但不算"被忽略"', { timeout: TIMEOUT_MS }, () => {
    const verdict = whoAnswers(roster(), ['Lead', 'Bob'])
    assert.deepEqual(verdict.answers, [BOB], '★ Lead 已在 admin-first 上，不再重复建活')
    assert.deepEqual(verdict.ignored, ['Lead'])
    assert.equal(verdict.notices[0].code, 'lead-is-not-a-target')
    assert.match(verdict.notices[0].message, /Lead/)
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
      const result = await onUserMessage(rt, TEAM, '@所有人 各自报一下进度')

      assert.deepEqual(result.answeredBy, [ALICE, BOB, 'a_00000005'], '★ 三个活着的非 Lead 成员，按 id 升序')
      assert.equal(result.broadcast, 1, '广播要标出来（UI 与测试按它分支）')
      assert.equal(result.routing, ROUTING.BROADCAST)
      for (const agentId of result.answeredBy) {
        assert.equal((await tasksOf(root, agentId)).length, 1, `${agentId} 拿到一条任务`)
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
      const alone = await onUserMessage(rt, TEAM, '@all 开会')
      assert.deepEqual(alone.answeredBy, [ALICE, BOB, CAROL], '只有广播：所有活着的非 Lead 成员（按 id 升序）')
      assert.equal(alone.broadcast, 1)
      assert.equal(alone.routing, ROUTING.BROADCAST)

      const both = await onUserMessage(rt, TEAM, '@Alice @all 再说一遍')
      assert.deepEqual(both.answeredBy, [ALICE, BOB, CAROL], '广播 + 指名：仍是同一批（不重复派）')
      assert.equal(both.broadcast, 1)

      // 广播与 agents 是**两个答案**：同一条消息里既有保留词又有名字时，哪个都不能丢。
      const named = await onUserMessage(rt, TEAM, '@Alice 只看这一句')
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
      const first = await onUserMessage(rt, TEAM, '@Alice 先看一下 login')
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

  test('★ 结构性保证：postToGroup 不经过 onUserMessage —— 投递替身一次都没被调用', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt, calls } = makeRt({ root, db })
      // `__deliver` 在这个 rt 上是**会抛**的；`onUserMessage` 那条路会经由调度器投递，
      // 而 `postToGroup` 一条路都不许走投递。
      await postToGroup(rt, TEAM, ALICE, '@Bob 你看下这个 PR')
      assert.equal(calls.deliver, 0, '★ postToGroup 一次投递都不做（它不派活、不叫醒任何人）')
      assert.equal((await onDisk(root)).tasks && Object.keys((await onDisk(root)).tasks).length, 0, '名册里一条任务都没有')
      assert.equal(db.__countRows('work'), 0, '账本里一条 work 都没有')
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
        const result = await onUserMessage(rt, TEAM, text)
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
      const result = await onUserMessage(rt, TEAM, '@Alice ' + 'x'.repeat(MAX_TEXT + 1))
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
      const result = await onUserMessage(rt, TEAM, '@Alice ' + 'y'.repeat(5_000))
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
      const result = await onUserMessage(rt, TEAM, '@Alice 继续')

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
      const result = await onUserMessage(rt, TEAM, '大家好')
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
      const result = await onUserMessage(rt, TEAM, '@Alice 开始吧')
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
      const result = await onUserMessage(rt, 't_0000dead', '@Alice 在吗')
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
// 这个"占着"就是 {@link createGroup} 存在的理由：已被领走的 work（`running`）在
// `claimReady` 眼里**不算占位**，于是第二批 work 会被领走、投出去，然后投递那一侧回
// `no-claim`（信已经投过）—— 而 `no-claim` 在 L3 里算"已投递"，于是**同一个成员会在
// 同一条活上再开一轮**。群逻辑因此必须显式避开它（见下一条用例）。
// ===========================================================================

describe('★ 同一成员已有未结算 work 时：排队，不跳过（任务 14 §2.4 不变量 ②）', () => {
  /**
   * 让这个成员名下的 work 到达"真的可派"：`queued` **且**还有一封没投的信。
   *
   * 群逻辑建出来的 work 是 `queued` + 一封 `request` 信；这里如果它已经被领走
   * （`running`），就退回 `queued` 再造一封新信 —— 这是"用户又说了一句、而上一轮已经
   * 投递完毕"的真实形状，也是 `claimReady` 唯一会领它的形状。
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

  test('第二条消息进该成员的队列，并且账本上只有一条 work（不撞 claimReady 规则 4）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const first = await onUserMessage(rt, TEAM, '@Alice 第一条')
      const second = await onUserMessage(rt, TEAM, '@Alice 第二条')

      assert.deepEqual(first.answeredBy, [ALICE])
      assert.deepEqual(second.answeredBy, [ALICE], '★ 第二条也答应（不跳过：跳过等于把用户的话丢了）')
      assert.deepEqual(second.queued, { [ALICE]: 1 }, '第二条是排队进来的（调用方/UI 能显示"排在后面"）')
      assert.ok(second.notices.some((item) => item.code === 'queued'), '★ 排队也要有一条人话，用户才知道它为什么不马上动')

      const tasks = await tasksOf(root, ALICE)
      assert.equal(tasks.length, 2, '名册上有两条任务（一条派出去、一条排队等）')
      const works = await openWorksTo(db, ALICE)
      assert.equal(works.length, 1, '★ 账本上该成员只有一条 work —— 不变量 ②（同一成员同时最多一条未结算 work）')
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
      await onUserMessage(rt, TEAM, text)
      await onUserMessage(rt, TEAM, secondText)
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

  test('一个成员手上已有活的 work 时，另一条 work 不会被建出来（同一条活只建一次）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      await onUserMessage(rt, TEAM, '@Alice 甲')
      const first = (await tasksOf(root, ALICE))[0]
      // 第一条的 work 在账上是 `queued`（成员还没被叫醒）。它**已经**占住了这个成员 ——
      // "同一成员同时最多一条未结算 work"说的是非终态，`queued` 也算。
      assert.deepEqual((await db.listOpenWorks(TEAM)).map((work) => work.status), ['queued'], '第一条的 work 是 queued')
      await onUserMessage(rt, TEAM, '@Alice 乙')
      await onUserMessage(rt, TEAM, '@Alice 丙')
      assert.equal((await openWorksTo(db, ALICE)).length, 1, '三条消息 → 一条 work（排队的是任务，不是 work）')
      const tasks = await tasksOf(root, ALICE)
      assert.equal(tasks.length, 3, '三条任务都在名册里等着')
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
// 8. 无 @ / Lead 已 removed / 名册边界
// ===========================================================================

describe('零依赖与 Lead 的边界：无 @ → 只有 Lead 答；Lead 已 removed → 显式拒绝', () => {
  test('★ 派活不替调度器写 `working`：名册上的 `status` 只由"真的开跑"改变', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const result = await onUserMessage(rt, TEAM, '@Alice 看下 login')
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

  test('★ 无 @ → 只有 Lead 答', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const result = await onUserMessage(rt, TEAM, '大家把登录重构一下，先评估工作量')
      assert.deepEqual(result.answeredBy, [LEAD])
      assert.equal(result.routing, ROUTING.ADMIN)
      const tasks = await tasksOf(root, LEAD)
      assert.equal(tasks.length, 1, 'Lead 拿到一条任务')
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
      const result = await onUserMessage(rt, TEAM, '大家好')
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
      const result = await onUserMessage(rt, TEAM, '@Alice 你来')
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
      const real = await onUserMessage(rt, TEAM, '@Doris 看下这个')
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
      const result = await onUserMessage(rt, TEAM, '@Carol 你来')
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
      const spaced = await onUserMessage(rt, TEAM, '@小 王 你看下')
      assert.deepEqual(spaced.answeredBy, [ALICE], '★ 含空格的中文名整段匹配，不被空格截断')
      const cjk = await onUserMessage(rt, TEAM, '@后端组 你来')
      assert.deepEqual(cjk.answeredBy, [BOB], '★ 中文名整段匹配')
    } finally {
      db.close()
    }
  })
})

// ===========================================================================
// 9. 事件账本：用户消息与派单都留痕（A-1 的群侧）
// ===========================================================================

describe('事件账本：用户消息写 user 事件，每个应答者的派活写 dispatch 事件', () => {
  test('事件的写入顺序：先 user 事件，再逐条 dispatch（群历史按发生顺序读）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    try {
      const { rt } = makeRt({ root, db })
      const text = '@Alice @Bob 一起看下登录'
      await onUserMessage(rt, TEAM, text)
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
      const result = await onUserMessage(broken, TEAM, '@Alice 看下')
      assert.equal(result.ok, true, '事件写不进去不该让用户这句话丢掉')
      assert.deepEqual(result.answeredBy, [ALICE])
      assert.ok(warns.length > 0, '但要告警（不静默）')
      assert.equal((await tasksOf(root, ALICE)).length, 1)
    } finally {
      db.close()
    }
  })
})
