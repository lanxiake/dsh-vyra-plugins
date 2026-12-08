/**
 * HTTP 路由（`lib/web-routes.js`，规格 §10.4 / §11.1 T-6）的行为测试。
 *
 * 这是本插件**唯一面向本机网络**的入口。鉴权漏一个洞，就是任何人都能驱动用户的
 * Agent 团队（建团队、改成员、派活、叫停）。所以本文件的重心不在"功能对不对"，
 * 而在下面这几条**顺序与边界**上：
 *
 * 1. **鉴权栅栏是第一件事**（T-6）：任何参数校验、快照组装、磁盘读写之前。没有
 *    `connection` 服务 → 503；`requestRejection` 返回 401 → 401。用例用一个「所有业务
 *    依赖都是 spy」的 rt 证明：被拒的请求**一个业务函数都没被调用**。
 * 2. **写操作必须过 `isHeld`**：只读窗口下所有 `POST` 回 `read-only`，且**一个字节都
 *    不写**（快照与团队文件逐字节不变）。
 * 3. **ETag 是 RFC 9110 的 entity-tag**，不是字符串比较：加引号、认 `W/` 前缀、认
 *    逗号分隔的多值、`*`；命中 → **304 且 body 为空**；revision 变了 → 200 + 新 ETag。
 * 4. **`kick` 之后不 await**（Task 14 §8）：`create-task` 返回时调度还没开始跑。
 * 5. **恶意输入不发散**：超长 body、非 JSON、深层嵌套、原型污染键 —— 一律显式拒绝。
 *
 * ## 纪律
 *
 * - 每条用例都带 `{ timeout: 5000 }`（Task 14 的教训：一条挂起会拖垮整套）。
 * - "HTTP 层"用**真的** `node:http` 服务器 + 真的 `fetch`（不是手搓 req/res 对象）：
 *   要断言的是**线上**的状态码、头、空 body，手搓对象只能证明我们自己的代码自洽。
 * - 名册走真的 `acquire` / `writeTeam` / `readTeam` / `mutateTeam`（真临时目录），账本
 *   走真的 `openDb`（真 SQLite）。只有宿主那一侧（`materialize` / `deliver` / `agents`）
 *   是替身 —— 单测里起不了真会话。
 * - 每次写完都**从磁盘读回来**再断言，不读内存夹具。
 *
 * @module dsh-vyra-agent-team/test/web-routes
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { MAX_TEXT, channelDiagnostics } from '../lib/group.js'
import { CAPABILITY_IDS } from '../lib/members/capabilities.js'
import { createGroupChannel } from '../lib/group.js'
import { createScheduler } from '../lib/scheduler.js'
import { snapshot, snapshotRevision } from '../lib/snapshot.js'
import { openDb } from '../lib/state/db.js'
import { readEvents } from '../lib/state/events.js'
import { acquire } from '../lib/state/lock.js'
import { eventsPath, teamPath } from '../lib/state/paths.js'
import {
  __addAgent,
  __addTask,
  emptyTeam,
  listTeams,
  mutateTeam,
  readTeam,
  writeTeam,
} from '../lib/state/team.js'
import { checkRuntime, createRoutes, ensureSeedTeam, gate, registerRoutes, OP, OP_NAMES, ROUTE_PATH, SNAPSHOT_OF_REGISTER_PREFIX, SNAPSHOT_PATH, ROUTE_ERROR } from '../lib/web-routes.js'

/** 单条用例的超时（毫秒）：够慢的机器也跑得完，但挂起立刻可见。 */
const TIMEOUT_MS = 5000

// ---------------------------------------------------------------------------
// 固定 id：断言里读起来是"谁"，而不是一串随机 hex
// ---------------------------------------------------------------------------

const TEAM = 't_00000001'
const TEAM2 = 't_00000002'
const LEAD = 'a_00000001'
const ALICE = 'a_00000002'
const BOB = 'a_00000003'
const CAROL = 'a_00000004'

/** 成员 → 会话 id（假活体注册表用）。 */
const SESSION = {
  [LEAD]: 's_lead_00000001',
  [ALICE]: 's_alice_0000001',
  [BOB]: 's_bob_000000000',
  [CAROL]: 's_carol_0000000',
}

// ---------------------------------------------------------------------------
// 临时目录
// ---------------------------------------------------------------------------

const dirs = []

/** 打开过的账本。`teardown` 时统一关掉 —— Windows 上不关就删不掉 `work.sqlite*`（EBUSY）。 */
const opened = []

async function tempRoot() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vyra-agent-team-routes-'))
  dirs.push(dir)
  return dir
}

/** 打开一个真账本并登记，供 teardown 关闭。 */
async function openLedger(root) {
  const db = await openDb(root)
  opened.push(db)
  return db
}

after(async () => {
  for (const db of opened.splice(0)) {
    try {
      db.close()
    } catch {
      // 已经关了 / 句柄没了：删目录时再兜。
    }
  }
  // Windows 上 SQLite 的 `-wal` / `-shm` 偶尔在 close 之后还要一瞬间才真正释放；重试几次
  // 比"整份测试因为清理失败而红"好。
  for (const dir of dirs.splice(0)) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        await rm(dir, { recursive: true, force: true })
        break
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
    }
  }
})

// ---------------------------------------------------------------------------
// 真名册
// ---------------------------------------------------------------------------

/**
 * 建一个「本进程持有写权」的数据根目录，并落一份真团队。
 *
 * 成员**不带 `sessionId`**（还没物化）：这样群派活与建任务不会被"活体说它正在跑"
 * 挡住 —— 那是调度器的用例要测的事。
 *
 * @param {{ members?: string[], setup?: (team: object) => void, empty?: boolean }} [options]
 * @returns {Promise<{ root: string, db: object }>}
 */
async function makeTeam({ members = ['Alice', 'Bob', 'Carol'], setup, empty = false } = {}) {
  const root = await tempRoot()
  const held = await acquire(root, { jitter: 0 })
  assert.equal(held.readOnly, false, '测试前置条件：本进程应拿到写权')
  // `empty`：只要一个拿了写权的空数据根（默认团队名的用例要用它跑 ensureSeedTeam）。
  if (empty === true) return { root, db: await openLedger(root) }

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
  const db = await openLedger(root)
  return { root, db }
}

/** 让快照里那些"活体"字段有值（`snapshot()` 读 `rt.agents`；`null` 表示"宿主没给"）。 */
function makeAgentService() {
  return {}
}

const onDisk = (root, teamId = TEAM) => readTeam(root, teamId)

/** 磁盘上某个成员的记录。 */
async function agentOnDisk(root, agentId) {
  return (await onDisk(root)).agents[agentId]
}

/** 名册里某成员名下的任务（按 id 升序）。 */
async function tasksOf(root, agentId) {
  const team = await onDisk(root)
  return Object.values(team.tasks)
    .filter((task) => task.assignee === agentId)
    .sort((left, right) => (left.id < right.id ? -1 : 1))
}

// ---------------------------------------------------------------------------
// 假宿主
// ---------------------------------------------------------------------------

/** `agents` 服务的替身：登记过的会话答它当前的 `status`，没登记就是 `undefined`。 */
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
  }
}

/** `deliver` 成功形状（逐字照抄 `lib/delivery.js` 的成功分支）。 */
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

/** 真投一封：从账上领第一条待投的信、标成已投递。 */
async function deliverOnce(db, { workId, key }) {
  const [row] = await db.pendingInbox(workId)
  if (row === undefined) return { ok: false, reason: 'no-claim', inboxIds: [] }
  await db.markInboxDelivered(row.id)
  return deliveredResult(key, row.id)
}

// ---------------------------------------------------------------------------
// 账户：真 connection 服务的替身
// ---------------------------------------------------------------------------

/**
 * 一个可编程的 `connection` 服务。
 *
 * `requestRejection(req)` 是宿主 `dsh-client-connection` 的契约：返回 `401 | 403 |
 * undefined`。这里按 `decision` 回答，并记下每一次调用 —— 断言"栅栏先于一切"要的是
 * **调用顺序**，不是最终状态码。
 *
 * @param {401 | 403 | undefined} decision
 */
function fakeConnection(decision = undefined) {
  const calls = []
  return {
    calls,
    requestRejection(req) {
      calls.push({ url: req?.url ?? null, headers: { ...(req?.headers ?? {}) } })
      return decision
    },
  }
}

// ---------------------------------------------------------------------------
// rt 与路由
// ---------------------------------------------------------------------------

/**
 * 组装一份可以直接喂 `createRoutes` 的 rt。
 *
 * `ctx.get('connection')` 是**唯一**的鉴权来源（与 Task 16 §9.1、计划 Step 3 同源）；
 * `ctx.get('agents')` 是快照的活体补丁。两者都经 `ctx.get` 取，不读 `rt` 上的字段 ——
 * 这是 Task 16 §3.2 的裁定（服务重装窗口里 `undefined` 是事实，谎报"全员 idle"才是错）。
 *
 * @param {object} input
 * @returns {{ rt: object, calls: object }}
 */
function makeRt({ root, db, connection, agents = fakeAgents(), warn } = {}) {
  const calls = { deliver: 0, warns: [] }
  const services = new Map()
  if (connection !== undefined) services.set('connection', connection)
  if (agents !== undefined) services.set('agents', agents)
  const rt = {
    root,
    cwd: root,
    dataRoot: () => root,
    workspacePathOf: () => root,
    ctx: {
      get: (name) => services.get(name),
    },
    get: (name) => services.get(name),
    agents,
    sessions: { flush: () => undefined },
    db: () => db,
    readTeam: (teamId) => readTeam(root, teamId),
    writeTeam: (teamId, team) => writeTeam(root, teamId, team),
    mutateTeam: (teamId, fn) => mutateTeam(root, teamId, fn),
    listTeams: () => listTeams(root),
    now: () => 1_800_000_000_000,
    warn: (message) => {
      calls.warns.push(String(message))
      if (typeof warn === 'function') warn(message)
    },
    __deliver: async (_rt, request) => {
      calls.deliver += 1
      return deliverOnce(db, request)
    },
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
  return { rt, calls }
}

/**
 * 标准的"可写"装置：真名册 + 真账本 + 放行的 connection + 真调度器。
 *
 * `hooks.onCall(rt)` 在 `createRoutes` **之前**调用：要包 `rt.readTeam` 之类的 spy，就必须
 * 在路由闭包捕获它们之前动手（`createRoutes` 里读的是 `rt.readTeam`，晚改的只是 rt 上的
 * 一个新字段）。
 *
 * @returns {Promise<{ root: string, db: object, rt: object, routes: object, connection: object, calls: object }>}
 */
async function rig(options = {}) {
  const { root, db } = options.root === undefined ? await makeTeam(options.teamOptions) : { root: options.root, db: await openLedger(options.root) }
  const connection = options.connection ?? fakeConnection()
  const { rt, calls } = makeRt({ root, db, connection, agents: options.agents })
  rt.scheduler = options.scheduler ?? createScheduler(rt)
  if (typeof options.hooks?.onCall === 'function') options.hooks.onCall(rt)
  const routes = createRoutes(rt)
  return { root, db, rt, routes, connection, calls, request: req(connection) }
}

/** 一个被栅栏放行的请求（`requestRejection` 返回 `undefined`）。 */
function req(_connection, extra = {}) {
  return { method: 'POST', url: ROUTE_PATH, headers: { host: '127.0.0.1' }, ...extra }
}

/** 解析信封以外的判定：`ok:false` 时把 `error` 掏出来。 */
function errorOf(envelope) {
  const value = envelope?.envelope ?? envelope
  assert.equal(value?.ok, false, `期望错误信封，收到 ${JSON.stringify(envelope)}`)
  return value.error
}

/**
 * `handle` 的"普通"形状：写 op 与非条件快照都回 `{ envelope }`（成功时是 `{ok:true, value}`），
 * 只有条件命中的快照回 `{ status, headers, body }`。测试里绝大多数断言要的是那个信封。
 */
const unwrap = (answer) => answer?.envelope ?? answer

// ===========================================================================
// 1. 鉴权栅栏是第一件事（T-6）
// ===========================================================================

describe('鉴权栅栏 gate()：判定规则本身（当前**不再**由 handle 调用）', () => {
  // ⚠️ 这一块以前的标题是「鉴权栅栏：在任何参数校验、快照组装、磁盘读写之前」，断言的是
  //    "拦在 handle 第一步"。2026-12-03 真机之后**语义变了**（按用户裁定）：
  //
  //      宿主 Web 界面跑在 Electron 的 `dsh-app://app` 自定义协议下，页面发出的
  //      `/api/agent-team/*` 请求不带 `connection.requestRejection` 认的凭据 → 栅栏一律 401
  //      → 宿主兜底路由再把它变成纯文本 `not found` → 面板「HTTP 404 返回的是纯文本而不是
  //      JSON」→ 一直显示"还没有 Bot"，而 `bots/` 明明有数据。
  //      对照组 `vyra-xianyu-delivery`（同宿主、同写法）没有这道栅栏，它的 rpc 直接 200。
  //
  //   所以 `handle` 不再调 `gate()`。**但判定规则本身没变、也仍然值得钉**：
  //   `gate()` 已导出，将来恢复鉴权或把它用到别的入口上时，行为必须是下面这些。
  //   写权保护（只读窗口拒绝写 op）**没有**被移除，见下面「只读窗口」那一块。

  test('无 connection → 503（AUTH_UNAVAILABLE），不由调用方决定', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    const agents = fakeAgents()
    const { rt } = makeRt({ root, db, agents })
    rt.ctx = { get: (name) => (name === 'agents' ? agents : undefined) }
    const verdict = gate(rt, req(undefined))
    assert.equal(verdict.ok, false, '没有 connection 不能放行')
    assert.equal(verdict.error.code, ROUTE_ERROR.AUTH_UNAVAILABLE)
    assert.equal(verdict.error.status, 503)
  })

  test('requestRejection 返回 401 → 401；返回 403 → 403（宿主状态码原样回传）', { timeout: TIMEOUT_MS }, async () => {
    for (const decision of [401, 403]) {
      const connection = fakeConnection(decision)
      const { rt } = await rig({ connection })
      const verdict = gate(rt, req(connection))
      assert.equal(verdict.ok, false, `${decision} 必须拒绝`)
      assert.equal(verdict.error.status, decision)
      assert.equal(verdict.error.code, ROUTE_ERROR.UNAUTHORIZED)
    }
  })

  test('requestRejection 返回 undefined → 放行', { timeout: TIMEOUT_MS }, async () => {
    const connection = fakeConnection(undefined)
    const { rt } = await rig({ connection })
    assert.deepEqual(gate(rt, req(connection)), { ok: true })
  })

  test('栅栏抛错时 fail-closed（AUTH_FAILED），不是"放行"', { timeout: TIMEOUT_MS }, async () => {
    const connection = {
      requestRejection: () => {
        throw new Error('栅栏坏了')
      },
    }
    const { rt } = await rig({ connection })
    const verdict = gate(rt, req(connection))
    assert.equal(verdict.ok, false, '抛错不能当放行')
    assert.equal(verdict.error.code, ROUTE_ERROR.AUTH_FAILED)
  })

  test('栅栏返回一个 200/0/true 这类非法值：不当"放行"，也不当状态码', { timeout: TIMEOUT_MS }, async () => {
    for (const bogus of [0, 200, true, '401', 999]) {
      const connection = fakeConnection(bogus)
      const { rt } = await rig({ connection })
      const verdict = gate(rt, req(connection))
      assert.equal(verdict.ok, false, `非法值 ${String(bogus)} 不能放行`)
      assert.equal(verdict.error.code, ROUTE_ERROR.AUTH_FAILED)
    }
  })

  test('★ fix r1 / M-2：`requestRejection` 返回 `null` → **不**放行（契约只有 401|403|undefined）', { timeout: TIMEOUT_MS }, async () => {
    const connection = fakeConnection(null)
    const { rt } = await rig({ connection })
    const verdict = gate(rt, req(connection))
    assert.equal(verdict.ok, false, 'null 不是契约里的"放行"值')
    assert.equal(verdict.error.code, ROUTE_ERROR.AUTH_FAILED)
  })

  test('★ 新契约：handle 不再因鉴权拒绝任何 op（这正是面板能用的前提）', { timeout: TIMEOUT_MS }, async () => {
    // 反证上面那一整块：同样的 401 栅栏，现在**不该**再挡住请求。
    const connection = fakeConnection(401)
    const { routes } = await rig({ connection })
    const envelope = unwrap(await routes.handle('list-teams', {}, req(connection)))
    assert.equal(envelope.ok, true, '401 栅栏不再拦 handle：' + JSON.stringify(envelope))

    // 一个**没有 connection** 的装配也一样能读到数据（以前是 503）。
    const { root, db } = await makeTeam()
    const agents = fakeAgents()
    const { rt } = makeRt({ root, db, agents })
    rt.ctx = { get: (name) => (name === 'agents' ? agents : undefined) }
    const bare = createRoutes(rt)
    const listing = unwrap(await bare.handle('list-teams', {}, req(undefined)))
    assert.equal(listing.ok, true, '没有 connection 也能读：' + JSON.stringify(listing))
  })
})

// ===========================================================================
// 2. 写操作必须过 isHeld（只读窗口）
// ===========================================================================

describe('只读窗口：所有写操作回 read-only，且不写盘', () => {
  /**
   * 把数据根目录变成"另一个窗口持有写权"：锁文件里写一个**活着的、但不是本进程**的 pid。
   * `pid 1` 在 Windows 与 POSIX 上都不是 DSH 的 pid，且一定"活着"。
   */
  async function becomeReadOnly(root) {
    const { writeFile } = await import('node:fs/promises')
    const { lockPath } = await import('../lib/state/paths.js')
    await writeFile(lockPath(root), JSON.stringify({ pid: 1, at: 1 }), 'utf8')
  }

  /** 数据根目录下每个文件的 `mtime` 与大小（"没写盘"的见证）。 */
  async function fingerprint(root) {
    const out = {}
    async function walk(dir, prefix = '') {
      let entries
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch (error) {
        if (error?.code === 'ENOENT') return
        throw error
      }
      for (const entry of entries.sort((left, right) => (left.name < right.name ? -1 : 1))) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) {
          await walk(full, `${prefix}${entry.name}/`)
          continue
        }
        const info = await stat(full)
        out[`${prefix}${entry.name}`] = `${info.size}:${info.mtimeMs}`
      }
    }
    await walk(root)
    return out
  }

  const WRITE_OPS = ['create-team', 'save-agent', 'delete-agent', 'halt', 'resume', 'create-task', 'cancel-task', 'send-user-message']

  test('★ 七个写操作全部回 read-only（409），且团队文件与账本逐字节不变', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ setup: (team) => {
      // 预先放一条任务，好让 cancel-task 有东西可取消（否则它会先因为"参数校验"回 invalid）。
      assert.equal(__addTask(team, { id: 'k_00000001', subject: '任务', assignee: ALICE }).ok, true)
    } })
    await becomeReadOnly(root)
    const agents = fakeAgents()
    const { rt } = makeRt({ root, db, connection: fakeConnection(), agents })
    const kicks = []
    rt.scheduler = { kick: (options) => kicks.push(options), kickAgent: () => kicks.push({ kickAgent: true }) }
    const routes = createRoutes(rt)

    const before = await fingerprint(root)
    const teamBefore = await readFile(teamPath(root, TEAM), 'utf8')
    // 只有 `create-team` 会在**另一个**团队上做事；它也必须先被只读拦下，所以这里给一个
    // 名字（不然它会先因为 "缺少 name" 回 invalid，就测不到"只读优先于参数校验"了）。
    const bodies = {
      [OP_NAMES.CREATE_TEAM]: { name: '新团队' },
      [OP_NAMES.SAVE_AGENT]: { teamId: TEAM, name: 'Zed', persona: '你是新人。' },
      [OP_NAMES.DELETE_AGENT]: { teamId: TEAM, agentId: BOB },
      [OP_NAMES.HALT]: { teamId: TEAM, reason: '用户叫停' },
      [OP_NAMES.CREATE_TASK]: { teamId: TEAM, subject: '改接口', assignee: ALICE },
      [OP_NAMES.CANCEL_TASK]: { teamId: TEAM, taskId: 'k_00000001' },
      [OP_NAMES.SEND_USER_MESSAGE]: { teamId: TEAM, text: '大家开工', idempotencyKey: 'r1' },
    }
    for (const op of WRITE_OPS) {
      const error = errorOf(await routes.handle(op, bodies[op], req(undefined)))
      assert.equal(error.code, ROUTE_ERROR.READ_ONLY, `${op} 在只读窗口里必须回 read-only`)
      assert.equal(error.status, 409, `${op} 的状态码`)
    }
    assert.equal(await readFile(teamPath(root, TEAM), 'utf8'), teamBefore, '团队文件一个字节都不变')
    assert.deepEqual(await fingerprint(root), before, '数据目录里没有任何文件被写（mtime/大小全同）')
    assert.deepEqual(kicks, [], '只读窗口里不许 kick 调度器')
  })

  test('只读窗口里**读**照常：snapshot 与 list-teams 可用', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    await becomeReadOnly(root)
    const { rt } = makeRt({ root, db, connection: fakeConnection() })
    const routes = createRoutes(rt)
    const snap = unwrap(await routes.handle('snapshot', { teamId: TEAM }, { ...req(undefined), method: 'GET' }))
    assert.equal(snap.status, 200)
    assert.equal(JSON.parse(snap.body).team.id, TEAM)
    const list = unwrap(await routes.handle(OP_NAMES.LIST_TEAMS, {}, { ...req(undefined), method: 'GET' }))
    assert.equal(list.ok, true)
    assert.equal(list.value.teams.length, 1)
  })

  test('★ 只读判定先于参数校验与任何写：参数也坏的写请求，回的是 read-only', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    await becomeReadOnly(root)
    const { rt } = makeRt({ root, db, connection: fakeConnection() })
    const routes = createRoutes(rt)
    const error = errorOf(await routes.handle(OP_NAMES.SAVE_AGENT, {}, req(undefined)))
    assert.equal(error.code, ROUTE_ERROR.READ_ONLY, '只读是"环境"问题，不该被参数错误盖住')
  })

  test('★ 名字含 U+FFFD（编码损坏）→ 400 invalid，不落盘（用户 2026-12-05）', { timeout: TIMEOUT_MS }, async () => {
    // 真机复现：工作区标题变成「�ڶ�֧�Ŷ�」—— 那是「第二支团队」被按 GBK 发过来、
    // 再当 UTF-8 存下的结果。入口拦住它，比事后猜"原本该是哪个字"可靠。
    const { routes } = await rig()
    const answer = unwrap(await routes.handle(OP_NAMES.CREATE_TEAM, { name: '第二支��' }, req(undefined)))
    assert.equal(answer.ok, false, JSON.stringify(answer))
    assert.equal(answer.error.code, ROUTE_ERROR.INVALID)
    assert.match(String(answer.error.message), /UTF-8/u)
  })

  test('★ 合法中文名照常通过（对照：不是"非 ASCII 一律拒"）', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig()
    const answer = unwrap(await routes.handle(OP_NAMES.CREATE_TEAM, { name: '智能团队' }, req(undefined)))
    assert.equal(answer.ok, true, JSON.stringify(answer))
  })

  test('写权在这个进程手里时，写操作照常放行（对照：不是"一律拒绝"）', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig()
    const envelope = unwrap(await routes.handle(OP_NAMES.CREATE_TEAM, { name: '新团队' }, req(undefined)))
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
  })

  test('★ fix r1 / M-3：`rt.isHeld` 接成对象 / undefined / 抛错 → **409 read-only**（不是 500）', { timeout: TIMEOUT_MS }, async () => {
    const cases = [
      ['对象 {readOnly:true}', async () => ({ readOnly: true }), false],
      ['对象 {readOnly:false}', async () => ({ readOnly: false }), true],
      ['acquire() 的返回值', async () => ({ readOnly: false, pid: process.pid }), true],
      ['Promise<boolean>', async () => true, true],
      ['undefined', async () => undefined, false],
      ['null', async () => null, false],
      ['数字 1', async () => 1, false],
      ['字符串 "yes"', async () => 'yes', false],
      ['抛错', async () => { throw new Error('读锁失败：EACCES') }, false],
    ]
    for (const [label, isHeld, writable] of cases) {
      const { routes } = await rig({ hooks: { onCall: (rt) => { rt.isHeld = isHeld } } })
      const answer = unwrap(await routes.handle(OP_NAMES.HALT, { teamId: TEAM }, req(undefined)))
      if (writable) {
        assert.equal(answer.ok, true, `${label} 应放行：${JSON.stringify(answer)}`)
        continue
      }
      assert.equal(answer.ok, false, `${label} 应拒绝`)
      assert.equal(answer.error.code, ROUTE_ERROR.READ_ONLY, `${label} 必须回 read-only 而不是 500`)
      assert.equal(answer.error.status, 409, `${label} 的状态码`)
    }
  })
})

// ===========================================================================
// 3. 路由枚举与未知 op
// ===========================================================================

describe('op 表与未知 op', () => {
  test('未知 op → unknown-op（400），不碰任何业务', { timeout: TIMEOUT_MS }, async () => {
    const { routes, rt } = await rig()
    let touched = 0
    const read = rt.readTeam
    rt.readTeam = (...args) => {
      touched += 1
      return read(...args)
    }
    for (const op of ['', 'nope', '__proto__', 'constructor', 'toString', 'Snapshot', ' snapshot']) {
      const error = errorOf(await routes.handle(op, {}, req(undefined)))
      assert.equal(error.code, ROUTE_ERROR.UNKNOWN_OP, `op=${JSON.stringify(op)}`)
      assert.equal(error.status, 400)
    }
    assert.equal(touched, 0, '未知 op 不该读盘（原型链上的名字也不行）')
  })

  test('op 不是字符串 → unknown-op（不 throw）', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig()
    for (const op of [undefined, null, 42, {}, [], Symbol('x')]) {
      const error = errorOf(await routes.handle(op, {}, req(undefined)))
      assert.equal(error.code, ROUTE_ERROR.UNKNOWN_OP)
    }
  })

  test('OP 是冻结的 op 表；路由导出面完整', { timeout: TIMEOUT_MS }, () => {
    assert.deepEqual([...OP], [
      'snapshot', 'list-teams', 'create-team', 'claim-team', 'release-team',
      'create-bot', 'save-bot', 'delete-bot',
      'save-agent', 'delete-agent', 'halt', 'resume', 'archive-team', 'unarchive-team',
      // P1 staging（§10.5）：计划审阅的三个用户动作。批准必须是**用户**的入口 ——
      // 模型那边走 `team_approve` 工具，但 `canApprove` 会拒"模型自己批自己"。
      'approve-plan', 'request-plan-feedback', 'discard-plan',
      // P2 §12.1：用户手动清掉成员身上的 blocked / paused 标记。
      'clear-member-block',
      'create-task', 'cancel-task', 'send-user-message',
      'team-workspace', 'log-tail',
      'model-catalog', 'save-default-model',
    ])
    assert.equal(Object.isFrozen(OP), true)
    assert.equal(ROUTE_PATH, '/api/agent-team/')
    assert.equal(SNAPSHOT_PATH, '/api/agent-team/snapshot')
    // OP_NAMES 是 OP 的"同一个事实"的另一种写法：一一对应，不多不少。
    assert.deepEqual(Object.values(OP_NAMES).sort(), [...OP].sort())
    assert.equal(Object.isFrozen(OP_NAMES), true)
  })

  test('body 不是对象（数组 / null / 字符串）→ invalid，不 throw', { timeout: TIMEOUT_MS }, async () => {
    // 用一个"参数写错也不会先被业务拒绝"的 op：`save-agent` 的 body 必须先是对象。
    for (const body of [[], 'x', 42, true, Symbol('x'), () => undefined]) {
      const { routes } = await rig()
      const error = errorOf(await routes.handle(OP_NAMES.SAVE_AGENT, body, req(undefined)))
      assert.equal(error.code, ROUTE_ERROR.INVALID, `body=${String(body?.toString?.() ?? body)}`)
      assert.equal(error.status, 400)
    }
  })

  test('信封只有两种形状：`{ok:true, value}` / `{ok:false, error:{code,message,...}}`', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig()
    const good = unwrap(await routes.handle(OP_NAMES.LIST_TEAMS, {}, req(undefined)))
    assert.deepEqual(Object.keys(good).sort(), ['ok', 'value'])
    const bad = unwrap(await routes.handle('nope', {}, req(undefined)))
    assert.deepEqual(Object.keys(bad).sort(), ['error', 'ok'])
    assert.ok(typeof bad.error.code === 'string' && bad.error.code.length > 0)
    assert.ok(typeof bad.error.message === 'string' && bad.error.message.length > 0)
  })
})

// ===========================================================================
// 4. 快照与 ETag / 304
// ===========================================================================

describe('快照：ETag 是 RFC 9110 的 entity-tag', () => {
  /** 一条 GET 快照（真 host 头，与浏览器同形）。 */
  const get = (routes, extraHeaders = {}, body = { teamId: TEAM }) => routes.handle(OP_NAMES.SNAPSHOT, body, {
    method: 'GET',
    url: SNAPSHOT_PATH,
    headers: { host: '127.0.0.1', ...extraHeaders },
  })

  test('Step 1-3：if-none-match 命中 → 304 且 body 为空', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig()
    const first = await get(routes)
    assert.equal(first.status, 200)
    assert.match(first.body, /^\{/)
    assert.match(first.body, /^\{/)
    const etag = first.headers.etag
    assert.match(etag, /^"[0-9a-f]{64}"$/, 'ETag 必须加引号且是裸 sha256')

    const second = await get(routes, { 'if-none-match': etag })
    assert.equal(second.status, 304)
    assert.equal(second.body, '', '304 的 body 必须为空')
    assert.equal(second.value, undefined)
    assert.equal(second.headers.etag, etag, '304 也要带 ETag（RFC 9110 §15.4.5）')
    // 304 的 body 由 `respond` 决定，不是"恰好 `handle` 没填"：直接问 `respond` 一遍 ——
    // 把空 body 写进 `handle` 那一侧时，这条断言仍然要能抓住它。
    const written = routes.respond(second)
    assert.equal(written.status, 304)
    assert.equal(written.body, '', '`respond` 对 304 必须写空 body（不管判决里带了什么）')
    // 判决里带了 body 也一样（`handle` 那一侧被改坏时的形态）。
    const tampered = routes.respond({ status: 304, headers: second.headers, body: '{"stale":true}' })
    assert.equal(tampered.status, 304)
    assert.equal(tampered.body, '', '304 的 body 必须是空的，即使判决里硬塞了内容')
  })

  test('ETag 与 snapshotRevision 同源：`"${snapshotRevision(snap)}"`', { timeout: TIMEOUT_MS }, async () => {
    const { routes, rt } = await rig()
    const first = await get(routes)
    const snap = await snapshot(rt, TEAM)
    assert.equal(first.headers.etag, `"${snapshotRevision(snap)}"`)
  })

  test('★ 未命中的 If-None-Match（格式错 / W/ / 多值 / *）按 RFC 处理', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig()
    const { headers } = await get(routes)
    const tag = headers.etag

    for (const header of ['"abc"', 'abc', '"deadbeef"', 'W/"deadbeef"']) {
      assert.equal((await get(routes, { 'if-none-match': header })).status, 200, `If-None-Match: ${header} 必须 200`)
    }
    // 弱比较：RFC 9110 §8.8.3.2，If-None-Match 用弱比较，`W/"tag"` 命中。
    assert.equal((await get(routes, { 'if-none-match': `W/${tag}` })).status, 304)
    // 多值：逗号分隔的列表里有一个命中即命中。
    assert.equal((await get(routes, { 'if-none-match': `"deadbeef", ${tag}` })).status, 304)
    assert.equal((await get(routes, { 'if-none-match': `"deadbeef", "cafebabe"` })).status, 200)
    // `*`：任何当前表示都命中。
    assert.equal((await get(routes, { 'if-none-match': '*' })).status, 304)
    // 格式坏（未闭合的引号）不匹配，也**不抛错**。
    for (const header of ['"abc', 'W/abc', tag.slice(0, -1)]) {
      const answer = await get(routes, { 'if-none-match': header })
      assert.equal(answer.status, 200, `坏格式 If-None-Match: ${header} 应 200`)
    }
  })

  test('★ snapshotRevision 变化 → 200 且新 ETag（A-3：派活后 1s 内必须刷得出来）', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root } = await rig()
    const first = await get(routes)
    await mutateTeam(root, TEAM, (team) => {
      team.agents[ALICE].status = 'working'
    })
    const second = await get(routes, { 'if-none-match': first.headers.etag })
    assert.equal(second.status, 200)
    assert.notEqual(second.headers.etag, first.headers.etag)
    assert.equal(JSON.parse(second.body).agents.find((agent) => agent.id === ALICE).status, 'working')
  })

  test('304 只在 GET/HEAD 上：POST 快照带 If-None-Match 也回 200 全量', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig()
    const first = await get(routes)
    const post = unwrap(await routes.handle(OP_NAMES.SNAPSHOT, { teamId: TEAM }, {
      method: 'POST',
      url: ROUTE_PATH,
      headers: { host: '127.0.0.1', 'if-none-match': first.headers.etag },
    }))
    assert.equal(post.status, 200)
    assert.ok(post.body.length > 0)
  })

  test('★ fix r1 / M-5：304 **不带**表示元数据（content-type / content-length …），保留 ETag 与 Cache-Control', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig()
    const first = await get(routes)
    const second = await get(routes, { 'if-none-match': first.headers.etag })
    assert.equal(second.status, 304)
    const written = routes.respond({
      ...second,
      headers: {
        ...second.headers,
        'content-type': 'application/json; charset=utf-8',
        'content-length': '1234',
        'content-encoding': 'gzip',
        'content-range': 'bytes 0-1233/1234',
      },
    })
    assert.equal(written.status, 304)
    assert.equal(written.body, '')
    for (const name of ['content-type', 'content-length', 'content-encoding', 'content-range']) {
      assert.equal(written.headers[name], undefined, `304 不许带 ${name}`)
    }
    assert.equal(written.headers.etag, first.headers.etag, '304 必须带 ETag')
    assert.equal(written.headers['cache-control'], 'no-store')
    // 200 那条不受影响：它就是一个 JSON 表示，该有的头都在。
    const full = routes.respond(first)
    assert.equal(full.status, 200)
    assert.equal(full.headers['content-type'], 'application/json; charset=utf-8')
  })

  test('快照响应头：content-type / cache-control: no-store / 无位图缓存', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig()
    const answer = await get(routes)
    assert.equal(answer.headers['content-type'], 'application/json; charset=utf-8')
    assert.equal(answer.headers['cache-control'], 'no-store')
  })

  test('快照的错误按 code+status 透传（team-not-found / 404）', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig()
    const error = errorOf(await get(routes, {}, { teamId: TEAM2 }))
    assert.equal(error.code, 'team-not-found')
    assert.equal(error.status, 404)
  })

  test('缺 teamId → invalid（400），不去猜"第一个团队"', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig()
    const error = errorOf(await get(routes, {}, {}))
    assert.equal(error.code, ROUTE_ERROR.INVALID)
    assert.equal(error.status, 400)
  })

  test('teamId 含路径分隔符 → unsafe-id（400），一个文件都不读', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig()
    for (const teamId of ['../x', 'a/b', 't_1\\x', 't_0000000:']) {
      const error = errorOf(await get(routes, {}, { teamId }))
      assert.ok([ROUTE_ERROR.INVALID, 'unsafe-id'].includes(error.code), `${teamId} → ${error.code}`)
      assert.equal(error.status, 400)
    }
  })
})

// ===========================================================================
// 5. list-teams / create-team
// ===========================================================================

describe('list-teams 与 create-team', () => {
  test('list-teams 只读：teams + 每个团队的 phase / readOnly', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig()
    const envelope = unwrap(await routes.handle(OP_NAMES.LIST_TEAMS, {}, req(undefined)))
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    assert.equal(envelope.value.teams.length, 1)
    assert.equal(envelope.value.teams[0].id, TEAM)
    assert.equal(envelope.value.teams[0].phase, 'running')
    // `listTeams` 的 `readOnly` 是**那个团队文件**的状态；本窗口的写权是 `envelope.value.writable`。
    assert.equal(envelope.value.teams[0].readOnly, false)
    assert.equal(envelope.value.writable, true)
    assert.deepEqual(envelope.value.capabilities, CAPABILITY_IDS)
  })

  test('★ create-team：id 由 lib/ids.js 生成（t_<8hex>），落盘可见，并 kick 一次（不 await）', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root } = await rig()
    const envelope = unwrap(await routes.handle(OP_NAMES.CREATE_TEAM, { name: '新团队', workspaceId: 'ws_y' }, req(undefined)))
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    const { teamId } = envelope.value
    assert.match(teamId, /^t_[0-9a-f]{8}$/)
    const team = await onDisk(root, teamId)
    assert.equal(team.name, '新团队')
    assert.equal(team.workspaceId, 'ws_y')
    assert.equal(team.phase, 'running', 'P0 没有 staging：建团队直接就绪')
    // Lead 必须是一份真的成员记录（`__addAgent` 造），否则群逻辑答不出人。
    const lead = team.agents[team.leadId]
    assert.ok(lead !== undefined, '领队必须在名册里')
    assert.equal(lead.isLead, true)
  })

  test('★ create-team 的唯一性：同名团队可以建多个，id 互不相同（id 是身份）', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig()
    const first = unwrap(await routes.handle(OP_NAMES.CREATE_TEAM, { name: '同名' }, req(undefined)))
    const second = unwrap(await routes.handle(OP_NAMES.CREATE_TEAM, { name: '同名' }, req(undefined)))
    assert.equal(first.ok, true)
    assert.equal(second.ok, true)
    assert.notEqual(first.value.teamId, second.value.teamId, '重名不冲突：id 才是身份')
    assert.equal(second.value.nameDuplicate, true, '重名要显式告诉客户端，别让它以为建错了')
    assert.equal(first.value.nameDuplicate, false)
  })

  test('create-team 的 name 校验：空 / 超长 / 非字符串 → invalid 且说清楚', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root } = await rig()
    const count = async () => {
      try {
        return (await readdir(join(root, 'teams'))).length
      } catch (error) {
        if (error?.code === 'ENOENT') return 0
        throw error
      }
    }
    const before = await count()
    for (const [name, pattern] of [['', /名称/], ['   ', /名称/], ['x'.repeat(200), /最长/], [42, /name 必须/]]) {
      const error = errorOf(await routes.handle(OP_NAMES.CREATE_TEAM, { name }, req(undefined)))
      assert.equal(error.code, ROUTE_ERROR.INVALID)
      assert.match(error.message, pattern)
    }
    assert.equal(await count(), before, '校验失败不落盘')
  })

  test('create-team 不 await 调度：返回时 kick 已经**发起**但没有被等待', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    let kicked = 0
    let resolved = false
    const scheduler = {
      kick() {
        kicked += 1
        // 一个永不结算的 promise：如果 `handle` 等它，这条用例会超时。
        return new Promise(() => undefined)
      },
      kickAgent() {
        return new Promise(() => undefined)
      },
    }
    const { rt } = makeRt({ root, db, connection: fakeConnection() })
    rt.scheduler = scheduler
    const routes = createRoutes(rt)
    const envelope = unwrap(await routes.handle(OP_NAMES.CREATE_TEAM, { name: '不算不等' }, req(undefined)))
    resolved = envelope.ok
    assert.equal(resolved, true, 'create-team 不该等调度')
    assert.equal(kicked, 1)
  })
})

// ===========================================================================
// 6. save-agent / delete-agent：字段校验给出具体原因
// ===========================================================================

describe('save-agent：用户手填的输入逐个校验，给出具体的中文原因', () => {
  const save = async (routes, body) => unwrap(await routes.handle(OP_NAMES.SAVE_AGENT, { teamId: TEAM, ...body }, req(undefined)))

  test('新建成员：capabilities / denyTools / skills / persona 原样落盘', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root } = await rig()
    const envelope = await save(routes, {
      name: '小 王',
      role: '前端',
      persona: '你负责前端。',
      capabilities: ['files', 'web'],
      denyTools: ['pwsh', 'job_kill'],
      skills: ['frontend'],
    })
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    const record = await agentOnDisk(root, envelope.value.agentId)
    assert.equal(record.name, '小 王')
    assert.equal(record.role, '前端')
    assert.equal(record.persona, '你负责前端。')
    assert.deepEqual(record.capabilities, ['files', 'web'])
    assert.deepEqual(record.denyTools, ['pwsh', 'job_kill'])
    assert.deepEqual(record.skills, ['frontend'])
    assert.equal(record.status, 'idle')
  })

  test('★ 未知能力 id 被点名（不是整批 invalid）', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root } = await rig()
    const before = await readFile(teamPath(root, TEAM), 'utf8')
    const error = errorOf(await save(routes, { name: 'Zed', capabilities: ['files', 'teleport'] }))
    assert.equal(error.code, ROUTE_ERROR.INVALID)
    assert.match(error.message, /teleport/, '要点名是哪一个能力不存在')
    assert.match(error.message, /files/, '要列出合法的能力 id')
    assert.equal(await readFile(teamPath(root, TEAM), 'utf8'), before, '校验失败不落盘')
  })

  test('★ 能力目录里的六个 id 全部可用（isCapabilityId 的正面）', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig()
    for (const capability of CAPABILITY_IDS) {
      const envelope = await save(routes, { name: `成员-${capability}`, capabilities: [capability] })
      assert.equal(envelope.ok, true, `${capability}: ${JSON.stringify(envelope)}`)
    }
  })

  test('★ 名字：保留词 / 含 @ 或反引号 / 超长 / 空 → nameProblem 的原句', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig()
    for (const [name, pattern] of [
      ['', /名称不能为空/],
      ['user', /保留词/],
      ['everyone', /保留词/],
      ['a@b', /@/],
      ['`x`', /反引号/],
      ['x'.repeat(40), /最长 32/],
    ]) {
      const error = errorOf(await save(routes, { name }))
      assert.equal(error.code, ROUTE_ERROR.INVALID)
      assert.match(error.message, pattern, `name=${JSON.stringify(name)}`)
      assert.equal(error.field, 'name')
    }
  })

  test('★ 重名：大小写不敏感、空格不敏感；已离队的人不占名字', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root } = await rig()
    const error = errorOf(await save(routes, { name: 'alice' }))
    assert.match(error.message, /重名/)
    assert.match(error.message, /Alice/)
    // 已离队的人不占名字（`__isNameTaken` 的判据）。
    await mutateTeam(root, TEAM, (team) => {
      team.agents[BOB].status = 'removed'
    })
    const envelope = await save(routes, { name: 'bob' })
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
  })

  test('改名（agentId）：用同一个约束，排开自己', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root } = await rig()
    const renamed = await save(routes, { agentId: ALICE, name: 'Alicia' })
    assert.equal(renamed.ok, true, JSON.stringify(renamed))
    assert.equal((await agentOnDisk(root, ALICE)).name, 'Alicia')
    // 自己原来的名字在改名后是自由的 —— 但与此同时它已经不存在了，所以这条测的是"排开自己"。
    const again = await save(routes, { agentId: ALICE, name: 'Alicia' })
    assert.equal(again.ok, true, '同一个名字重提必须放行（排开自己）')
  })

  test('其它字段的类型校验：persona / role / denyTools / skills / model', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig()
    const cases = [
      [{ persona: 42 }, /persona/],
      [{ role: {} }, /role/],
      [{ denyTools: 'pwsh' }, /denyTools/],
      [{ denyTools: [1] }, /denyTools/],
      [{ skills: 'x' }, /skills/],
      [{ model: 'gpt' }, /model/],
      [{ model: { provider: 1 } }, /model/],
      [{ reasoningEffort: 7 }, /reasoningEffort/],
    ]
    for (const [body, pattern] of cases) {
      const error = errorOf(await save(routes, { name: 'Zed', ...body }))
      assert.equal(error.code, ROUTE_ERROR.INVALID, JSON.stringify(body))
      assert.match(error.message, pattern)
    }
  })

  test('agentId 形状不对 / 不在名册 → invalid（不猜）', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig()
    for (const agentId of ['../x', 'nope', 'a_000000ff']) {
      const error = errorOf(await save(routes, { agentId, name: 'Zed' }))
      assert.equal(error.code, ROUTE_ERROR.INVALID)
    }
  })

  test('团队没有 Lead 时第一个成员就是 Lead（否则群逻辑答不出人）', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root } = await rig()
    const created = unwrap(await routes.handle(OP_NAMES.CREATE_TEAM, { name: '空团队' }, req(undefined)))
    const { teamId } = created.value
    // 手工把名册清空（模拟"团队刚建、还没人"）。
    await mutateTeam(root, teamId, (team) => {
      team.leadId = 'a_000000ff'
      team.agents = {}
    })
    const envelope = unwrap(await routes.handle(OP_NAMES.SAVE_AGENT, { teamId, name: '第一人' }, req(undefined)))
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    const team = await onDisk(root, teamId)
    assert.equal(team.leadId, envelope.value.agentId, '没有 Lead 时，第一个成员就是 Lead')
    assert.equal(team.agents[envelope.value.agentId].isLead, true)
  })

  test('delete-agent：状态转 removed，名字让出来；再存一次覆盖它', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root } = await rig()
    const envelope = unwrap(await routes.handle(OP_NAMES.DELETE_AGENT, { teamId: TEAM, agentId: BOB }, req(undefined)))
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    assert.equal((await agentOnDisk(root, BOB)).status, 'removed')
    // 名字让出来
    const again = unwrap(await routes.handle(OP_NAMES.SAVE_AGENT, { teamId: TEAM, name: 'Bob' }, req(undefined)))
    assert.equal(again.ok, true, JSON.stringify(again))
    assert.notEqual(again.value.agentId, BOB, '离队的人不占名字：这是一个新的人')
  })

  test('delete-agent：不能删 Lead（群逻辑会失去默认应答者）；重复删是幂等的', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root } = await rig()
    const error = errorOf(await routes.handle(OP_NAMES.DELETE_AGENT, { teamId: TEAM, agentId: LEAD }, req(undefined)))
    assert.equal(error.code, ROUTE_ERROR.INVALID)
    assert.match(error.message, /Lead/i)
    assert.equal((await agentOnDisk(root, LEAD)).status, 'idle')
    await routes.handle(OP_NAMES.DELETE_AGENT, { teamId: TEAM, agentId: BOB }, req(undefined))
    const again = unwrap(await routes.handle(OP_NAMES.DELETE_AGENT, { teamId: TEAM, agentId: BOB }, req(undefined)))
    assert.equal(again.ok, true)
    assert.equal(again.value.alreadyRemoved, true)
  })
})

// ===========================================================================
// 7. halt / create-task / cancel-task
// ===========================================================================

describe('halt / create-task / cancel-task', () => {
  test('★ halt：与 `team_halt` 工具**同一套语义**（fix round 8 / I-3）', { timeout: TIMEOUT_MS }, async () => {
    // 第一版这里的判据是"halt **不**改写任务状态"——那是另一半 halt。两条入口同名不同义，
    // 用户从面板按和模型按会得到不同的团队状态。现在两边都走 `tasks.js` 的 `haltTeam`：
    // 置 halted、取消未完成任务、收敛没人要的 work。这条用例钉住路由侧那一半。
    const { routes, root } = await rig()
    await mutateTeam(root, TEAM, (team) => {
      assert.equal(__addTask(team, { id: 'k_00000001', subject: '任务', assignee: ALICE }).ok, true)
      assert.equal(__addTask(team, { id: 'k_00000002', subject: '已完成', assignee: ALICE }).ok, true)
      team.tasks.k_00000002.status = 'completed'
    })
    const envelope = unwrap(await routes.handle(OP_NAMES.HALT, { teamId: TEAM, reason: '先停一下' }, req(undefined)))
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    const team = await onDisk(root)
    assert.equal(team.halted, true)
    assert.equal(team.phase, 'halted')
    assert.equal(team.haltReason, '先停一下')
    assert.equal(team.tasks['k_00000001'].status, 'cancelled', '★ 未完成的任务标 cancelled（与工具一致）')
    assert.equal(team.tasks['k_00000001'].attemptId, null, '★ 令牌一并清空（之后旧令牌上报 stale）')
    assert.equal(team.tasks['k_00000002'].status, 'completed', '★ 终态原样（不许把成果改写成"没做"）')
    assert.equal(team.agents[ALICE].status, 'idle', '成员状态仍不由 halt 改写')
    // 返回值也是工具那一套事实。
    assert.equal(envelope.value.cancelled, 1, '报告取消了几条')
    assert.equal(typeof envelope.value.worksStopped, 'number')

    const again = unwrap(await routes.handle(OP_NAMES.HALT, { teamId: TEAM }, req(undefined)))
    assert.equal(again.ok, true)
    assert.equal(again.value.alreadyHalted, true)
    assert.equal(again.value.cancelled, 0, '★ 幂等：第二次不再重复计数')
    assert.equal((await onDisk(root)).haltReason, '先停一下', '不写理由的第二次 halt 不抹掉第一次的理由')
  })

  test('★ 两条入口行为一致：`team_halt` 与 `halt` 路由对同一个团队给出同样的名册结果（I-3）', { timeout: TIMEOUT_MS }, async () => {
    // 同一个动作的两个入口：模型走工具，面板走路由。第一版各写一套，实测会得到不同状态。
    // 这条用例把**同一个初始团队**分别交给两条入口，逐字段比对结果。
    const LEAD_SESSION_ID = 's_lead_00000001'
    const snapshotOf = async (viaTool) => {
      const { root, db } = await makeTeam({
        // 工具那条要认"我是谁"：把 Lead 的会话挂到名册上（装配层做的是同一件事）。
        setup: (team) => { team.agents[LEAD].sessionId = LEAD_SESSION_ID },
      })
      await mutateTeam(root, TEAM, (team) => {
        assert.equal(__addTask(team, { id: 'k_00000001', subject: '在跑', assignee: ALICE }).ok, true)
        team.tasks.k_00000001.status = 'in_progress'
        team.tasks.k_00000001.attemptId = 'att_00000001'
        assert.equal(__addTask(team, { id: 'k_00000002', subject: '排队', assignee: BOB }).ok, true)
        assert.equal(__addTask(team, { id: 'k_00000003', subject: '做完了', assignee: ALICE }).ok, true)
        team.tasks.k_00000003.status = 'completed'
      })
      if (viaTool) {
        // 工具那条：直接调 `team_halt` 的 execute（真名册 + 一个按会话 id 查名册的 `locate`，
        // 形状与装配层给的一致 —— 路由侧的 rt 没有它，工具层靠它认"我是谁"）。
        const { rt } = makeRt({ root, db, connection: fakeConnection() })
        rt.locate = async (sessionId) => {
          const current = await onDisk(root)
          for (const record of Object.values(current.agents)) {
            if (record?.sessionId === sessionId) return { teamId: current.id, agentId: record.id, isLead: record.id === current.leadId }
          }
          return null
        }
        const tools = await import('../lib/tools/lead.js')
        const halt = tools.leadTools(rt).find((def) => def.name === 'team_halt')
        const leadSession = (await onDisk(root)).agents[LEAD].sessionId
        assert.equal(typeof leadSession, 'string', '前置：Lead 的会话已挂到名册上')
        const result = await halt.execute({ reason: '停', confirm: true }, { agent: { id: leadSession } })
        assert.equal(result.ok, true, JSON.stringify(result))
      } else {
        const { rt } = makeRt({ root, db, connection: fakeConnection() })
        const routes = createRoutes(rt)
        const envelope = unwrap(await routes.handle(OP_NAMES.HALT, { teamId: TEAM, reason: '停' }, req(undefined)))
        assert.equal(envelope.ok, true, JSON.stringify(envelope))
      }
      const team = await onDisk(root)
      return {
        halted: team.halted,
        phase: team.phase,
        haltReason: team.haltReason,
        statuses: Object.fromEntries(Object.entries(team.tasks).map(([id, task]) => [id, task.status])),
        attemptIds: Object.fromEntries(Object.entries(team.tasks).map(([id, task]) => [id, task.attemptId])),
        memberStatus: Object.fromEntries(Object.entries(team.agents).map(([id, agent]) => [id, agent.status])),
      }
    }
    const viaTool = await snapshotOf(true)
    const viaRoute = await snapshotOf(false)
    assert.deepEqual(viaRoute, viaTool, '★ 同一个动作，两条入口必须给出同一份名册')
    // 而且这份名册本身是对的（不是"两边都错得一样"）。
    assert.equal(viaTool.statuses.k_00000001, 'cancelled')
    assert.equal(viaTool.attemptIds.k_00000001, null)
    assert.equal(viaTool.statuses.k_00000002, 'cancelled')
    assert.equal(viaTool.statuses.k_00000003, 'completed')
  })

  test('★★ create-task 必须顺带建 work：没有 work 的任务永远派不出去（2026-12-07 真机）', { timeout: TIMEOUT_MS }, async () => {
    // 调度器 `claimTicket` 的第 ⑤ 道闸是 `taskHasWork(task)`：名册上没有
    // `task.outgoing.workId` 就在落盘之前 `dispatch.no-work` 退出，任务永远停在 pending。
    // 面板的「建任务」没有"工具层稍后补 work"这一步，所以 route 自己必须建。
    //
    // 我用自己的真实团队验证过这个缺口：四条任务全 pending、成员全 idle，
    // 日志里只有 `dispatch.no-work`，界面上看起来"点了什么都没发生"。
    const { root, db } = await makeTeam()
    const { rt } = makeRt({ root, db, connection: fakeConnection() })
    const routes = createRoutes(rt)
    const envelope = unwrap(await routes.handle(OP_NAMES.CREATE_TASK, { teamId: TEAM, subject: '改接口', assignee: ALICE }, req(undefined)))
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    assert.equal(typeof envelope.value.workId, 'string', '★ 要把 workId 报回来')
    assert.notEqual(envelope.value.workId, '', '★ 空串等于没建')

    // 名册上必须挂着这条 work（调度器就读它）。
    const task = (await onDisk(root)).tasks[envelope.value.taskId]
    assert.equal(task.outgoing?.workId, envelope.value.workId, '★ outgoing.workId 是调度器的唯一依据')

    // 账本上那条 work 必须**可领**：status=queued 且有待投递的信。
    // 只建 work 不 appendInbox 的话，`ledgerProbe` 会判 claimable=false —— 同样派不出去。
    const work = await db.getWork(envelope.value.workId)
    assert.equal(work.status, 'queued', '新 work 是 queued')
    assert.equal(work.to, ALICE, 'work 的投递目标是这个成员')
    const pending = db.__inboxRows(envelope.value.workId)
    assert.equal(pending.length >= 1, true, '★ 必须有一条待投递的信（否则 ledgerProbe 判不可领）')
  })

  test('★ create-task 没指派 → 不建 work（还没决定给谁，没信可投是对的）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    const { rt } = makeRt({ root, db, connection: fakeConnection() })
    const routes = createRoutes(rt)
    const envelope = unwrap(await routes.handle(OP_NAMES.CREATE_TASK, { teamId: TEAM, subject: '还没想好给谁' }, req(undefined)))
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    assert.equal(envelope.value.workId, null, '★ 没有指派就没有 work')
    const task = (await onDisk(root)).tasks[envelope.value.taskId]
    assert.equal(task.outgoing, undefined, '名册上也不该挂 work 引用')
  })

  test('★ create-task：账本不可用时任务卡仍然建出来（不因为建不了 work 就失败）', { timeout: TIMEOUT_MS }, async () => {
    // 任务卡本身是有意义的（用户能看见、能后来指派），所以 work 建不出来只降级。
    const { root } = await makeTeam()
    const { rt } = makeRt({ root, db: null, connection: fakeConnection() })
    const routes = createRoutes(rt)
    const envelope = unwrap(await routes.handle(OP_NAMES.CREATE_TASK, { teamId: TEAM, subject: '改接口', assignee: ALICE }, req(undefined)))
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    assert.equal(envelope.value.workId, null, '建不出 work 就如实回 null')
    const task = (await onDisk(root)).tasks[envelope.value.taskId]
    assert.equal(task.subject, '改接口', '任务卡照常落盘')
  })
    test('★ create-task：落盘一条 pending 任务；kick 已发起但不等它（不 await）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    const kicked = []
    const scheduler = {
      kick(options) {
        kicked.push(options)
        return new Promise(() => undefined)
      },
      kickAgent() {
        return new Promise(() => undefined)
      },
    }
    const { rt } = makeRt({ root, db, connection: fakeConnection() })
    rt.scheduler = scheduler
    const routes = createRoutes(rt)
    const envelope = unwrap(await routes.handle(OP_NAMES.CREATE_TASK, { teamId: TEAM, subject: '改接口', assignee: ALICE }, req(undefined)))
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    const task = (await onDisk(root)).tasks[envelope.value.taskId]
    assert.equal(task.subject, '改接口')
    assert.equal(task.assignee, ALICE)
    assert.equal(task.status, 'pending')
    assert.deepEqual(kicked, [{ teamId: TEAM }], 'kick 一次、按团队')
  })

  test('create-task 参数：subject 空 / assignee 不认识 / 依赖悬空 / 会成环 → invalid 且不落盘', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root } = await rig()
    await mutateTeam(root, TEAM, (team) => {
      assert.equal(__addTask(team, { id: 'k_00000001', subject: '前置', assignee: ALICE, dispatchedBy: LEAD }).ok, true)
    })
    const before = await readFile(teamPath(root, TEAM), 'utf8')
    for (const [body, pattern] of [
      [{ subject: '', }, /subject/],
      // 任务标题的上限与群消息正文同源（`group.MAX_TEXT`），所以这里用 20001 个字而不是 5000：
      // 5000 字是**合法**的标题，拿它当反例会把"上限是多少"测成"上限是 5000"。
      [{ subject: 'x'.repeat(MAX_TEXT + 1) }, /subject/],
      [{ subject: '认领', assignee: 'a_000000ff' }, /assignee/],
      [{ subject: '认领', assignee: 'nope' }, /assignee/],
      [{ subject: '依赖', dependencies: ['k_000000ff'] }, /依赖|dependencies/],
      [{ subject: '环', assignee: ALICE, dispatchedBy: LEAD }, /环/],
    ]) {
      const error = errorOf(await routes.handle(OP_NAMES.CREATE_TASK, { teamId: TEAM, ...body }, req(undefined)))
      assert.equal(error.code, ROUTE_ERROR.INVALID, JSON.stringify(body))
      assert.match(error.message, pattern)
    }
    assert.equal(await readFile(teamPath(root, TEAM), 'utf8'), before, '校验失败不落盘')
  })

  test('create-task 无主（assignee 省略）：落成 assignee: null', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root } = await rig()
    const envelope = unwrap(await routes.handle(OP_NAMES.CREATE_TASK, { teamId: TEAM, subject: '谁有空谁领' }, req(undefined)))
    assert.equal(envelope.ok, true)
    assert.equal((await onDisk(root)).tasks[envelope.value.taskId].assignee, null)
  })

  test('★ cancel-task：pending → cancelled；已经是终态的 → conflict，不改写', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root } = await rig()
    await mutateTeam(root, TEAM, (team) => {
      assert.equal(__addTask(team, { id: 'k_00000001', subject: '要取消', assignee: ALICE }).ok, true)
      assert.equal(__addTask(team, { id: 'k_00000002', subject: '已做完', assignee: ALICE }).ok, true)
      team.tasks['k_00000002'].status = 'completed'
    })
    const envelope = unwrap(await routes.handle(OP_NAMES.CANCEL_TASK, { teamId: TEAM, taskId: 'k_00000001' }, req(undefined)))
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    assert.equal((await onDisk(root)).tasks['k_00000001'].status, 'cancelled')

    const conflict = errorOf(await routes.handle(OP_NAMES.CANCEL_TASK, { teamId: TEAM, taskId: 'k_00000002' }, req(undefined)))
    assert.equal(conflict.code, ROUTE_ERROR.CONFLICT)
    assert.equal(conflict.status, 409)
    assert.match(conflict.message, /completed/)
    assert.equal((await onDisk(root)).tasks['k_00000002'].status, 'completed', '终态不许被改写')
  })

  test('cancel-task：任务不存在 → not-found（404）；taskId 形状坏 → invalid', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig()
    const missing = errorOf(await routes.handle(OP_NAMES.CANCEL_TASK, { teamId: TEAM, taskId: 'k_000000ff' }, req(undefined)))
    assert.equal(missing.code, ROUTE_ERROR.NOT_FOUND)
    assert.equal(missing.status, 404)
    const invalid = errorOf(await routes.handle(OP_NAMES.CANCEL_TASK, { teamId: TEAM, taskId: '../x' }, req(undefined)))
    assert.equal(invalid.code, ROUTE_ERROR.INVALID)
  })

  test('cancel-task 取消之后 kick 一次（让调度看到图变了）', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root, rt } = await rig()
    const kicked = []
    rt.scheduler = {
      kick(options) {
        kicked.push(options)
        return undefined
      },
      kickAgent() {
        return undefined
      },
    }
    await mutateTeam(root, TEAM, (team) => {
      assert.equal(__addTask(team, { id: 'k_00000001', subject: '要取消', assignee: ALICE }).ok, true)
    })
    await routes.handle(OP_NAMES.CANCEL_TASK, { teamId: TEAM, taskId: 'k_00000001' }, req(undefined))
    assert.deepEqual(kicked, [{ teamId: TEAM }])
  })
})

// ===========================================================================
// 8. send-user-message：幂等键必填、reason → 状态码
// ===========================================================================

describe('send-user-message：人类在群输入框里说的话', () => {
  /**
   * 一个已经绑定了群通道的 rt（`createGroupChannel` 只许造一次 —— Task 15 §9.0）。
   * @returns {Promise<{ routes: object, root: string, db: object, rt: object }>}
   */
  async function messageRig(options = {}) {
    const { root, db } = await makeTeam(options.teamOptions)
    const { rt } = makeRt({ root, db, connection: fakeConnection(), agents: options.agents })
    rt.scheduler = createScheduler(rt)
    // 路由模块自己只该造一次通道；这里**不**预先放一把 —— 由 `createRoutes` 造。
    const routes = createRoutes(rt)
    return { routes, root, db, rt }
  }

  const say = async (routes, body) => unwrap(await routes.handle(OP_NAMES.SEND_USER_MESSAGE, { teamId: TEAM, ...body }, req(undefined)))

  test('★ 缺少幂等键 → 拒绝（400 invalid），一个任务都不建', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root } = await messageRig()
    for (const body of [{ text: '开工' }, { text: '开工', idempotencyKey: '' }, { text: '开工', idempotencyKey: 42 }]) {
      const error = errorOf(await say(routes, body))
      assert.equal(error.code, ROUTE_ERROR.INVALID, JSON.stringify(body))
      assert.match(error.message, /idempotency/i)
    }
    assert.equal(Object.keys((await onDisk(root)).tasks).length, 0)
  })

  test('★ 同一键重放 → 返回上一次的结果（replayed:true），不回放副作用', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root, db } = await messageRig()
    const first = await say(routes, { text: '开工', idempotencyKey: 'req-1' })
    assert.equal(first.ok, true, JSON.stringify(first))
    assert.equal(first.value.replayed, false)
    assert.deepEqual(first.value.answeredBy, [LEAD])
    const tasksAfterFirst = Object.keys((await onDisk(root)).tasks).length
    const worksAfterFirst = db.__countRows('work')

    const second = await say(routes, { text: '开工', idempotencyKey: 'req-1' })
    assert.equal(second.ok, true)
    assert.equal(second.value.replayed, true, '重放要显式标出来（客户端据此不重复显示）')
    assert.deepEqual(second.value.answeredBy, first.value.answeredBy)
    assert.deepEqual(second.value.taskIds, first.value.taskIds)
    assert.equal(Object.keys((await onDisk(root)).tasks).length, tasksAfterFirst, '重放不建任务')
    assert.equal(db.__countRows('work'), worksAfterFirst, '重放不建 work')
  })

  test('不同键 = 不同的回合（各自建任务）', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root } = await messageRig()
    await say(routes, { text: '开工', idempotencyKey: 'req-1' })
    const second = await say(routes, { text: '@Alice 你看下这个', idempotencyKey: 'req-2' })
    assert.equal(second.value.replayed, false)
    assert.deepEqual(second.value.answeredBy, [ALICE])
    assert.equal(Object.keys((await onDisk(root)).tasks).length, 2)
  })

  test('★ reason → HTTP 状态码（Task 15 §9.2 的表逐项）', { timeout: TIMEOUT_MS }, async () => {
    // empty-text → 400
    {
      const { routes } = await messageRig()
      const error = errorOf(await say(routes, { text: '   ', idempotencyKey: 'k' }))
      assert.equal(error.code, ROUTE_ERROR.INVALID)
      assert.equal(error.status, 400, 'empty-text 是 400')
    }
    // text-too-long → 400
    {
      const { routes } = await messageRig()
      const error = errorOf(await say(routes, { text: 'x'.repeat(30_000), idempotencyKey: 'k' }))
      assert.equal(error.code, ROUTE_ERROR.INVALID)
      assert.equal(error.status, 400, 'text-too-long 是 400')
    }
    // team-not-found → 404
    {
      const { routes } = await messageRig()
      const error = errorOf(await say(routes, { teamId: TEAM2, text: '开工', idempotencyKey: 'k' }))
      assert.equal(error.code, ROUTE_ERROR.NOT_FOUND)
      assert.equal(error.status, 404, 'team-not-found 是 404')
    }
    // team-halted → 409（附 notices）
    {
      const { routes, root } = await messageRig()
      await mutateTeam(root, TEAM, (team) => {
        team.halted = true
        team.phase = 'halted'
      })
      const error = errorOf(await say(routes, { text: '@Alice 开工', idempotencyKey: 'k' }))
      assert.equal(error.code, ROUTE_ERROR.CONFLICT)
      assert.equal(error.status, 409, 'team-halted 是 409')
      assert.ok(Array.isArray(error.notices) && error.notices.length > 0, 'notices 原样回给用户')
    }
    // team-staged → 409
    {
      const { routes, root } = await messageRig()
      await mutateTeam(root, TEAM, (team) => {
        team.phase = 'staged'
      })
      const error = errorOf(await say(routes, { text: '@Alice 开工', idempotencyKey: 'k' }))
      assert.equal(error.code, ROUTE_ERROR.CONFLICT)
      assert.equal(error.status, 409, 'team-staged 是 409')
    }
    // lead-removed → 409
    {
      const { routes, root } = await messageRig()
      await mutateTeam(root, TEAM, (team) => {
        team.agents[LEAD].status = 'removed'
      })
      const error = errorOf(await say(routes, { text: '开工', idempotencyKey: 'k' }))
      assert.equal(error.code, ROUTE_ERROR.CONFLICT)
      assert.equal(error.status, 409, 'lead-removed 是 409')
    }
  })

  test('★ dispatch-failed → 500，且同一个键**可以**重试（失败不进幂等表）', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root, db, rt } = await messageRig()
    // 让建 work 抛一次：`db.createWork` 在群派活那条路上是必经的。
    const real = db.createWork
    let failing = true
    db.createWork = async (input) => {
      if (failing) throw new Error('注入：账本写不进去')
      return real(input)
    }
    const first = await say(routes, { text: '@Alice 做这个', idempotencyKey: 'retry-me' })
    assert.equal(first.ok, false)
    assert.equal(first.error.status, 500, 'dispatch-failed 是 500')
    assert.equal(first.error.code, ROUTE_ERROR.DISPATCH_FAILED)
    assert.equal((await onDisk(root)).seenTurns?.['retry-me'], undefined, '失败不进 seenTurns')

    failing = false
    const second = await say(routes, { text: '@Alice 做这个', idempotencyKey: 'retry-me' })
    assert.equal(second.ok, true, JSON.stringify(second))
    assert.equal(second.value.replayed, false, '重试必须真的再派一次')
    assert.deepEqual(second.value.answeredBy, [ALICE])
    void rt
  })

  test('@all 但团队里没有活着的非 Lead 成员 → 409（broadcast-empty 要显示出来，不吞）', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await messageRig({ teamOptions: { members: [] } })
    const error = errorOf(await say(routes, { text: '@all 开会', idempotencyKey: 'k' }))
    assert.equal(error.status, 409)
    assert.ok(Array.isArray(error.notices) && error.notices.length > 0)
    assert.ok(error.notices.some((notice) => /广播|broadcast/i.test(`${notice.code} ${notice.message}`)))
  })

  test('返回值给前端看：answeredBy / queued / workIds / taskIds / notices', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await messageRig()
    const envelope = await say(routes, { text: '@Alice @Bob 一起看', idempotencyKey: 'k' })
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    const value = envelope.value
    assert.deepEqual([...value.answeredBy].sort(), [ALICE, BOB].sort())
    for (const agentId of value.answeredBy) {
      assert.ok(value.taskIds[agentId] !== undefined)
      assert.ok(value.workIds[agentId] !== undefined, '首条消息要为每个应答者建 work')
    }
    assert.deepEqual(value.queued, {}, '没有排队的时候 queued 是空对象')
    assert.ok(Array.isArray(value.notices))
  })

  test('★ fix r1 / M-1：同一个键配**另一句话** → 拒绝，绝不静默回放（第二件事没被吃掉）', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root, db } = await messageRig()
    const first = await say(routes, { text: '@Alice build A', idempotencyKey: 'same' })
    assert.equal(first.ok, true, JSON.stringify(first))
    const tasksAfter = Object.keys((await onDisk(root)).tasks).length
    const worksAfter = db.__countRows('work')

    const reused = await say(routes, { text: '@Alice nuke it', idempotencyKey: 'same' })
    assert.equal(reused.ok, false, `同键不同内容必须被拒，实际 ${JSON.stringify(reused)}`)
    const error = errorOf(reused)
    assert.equal(error.code, ROUTE_ERROR.CONFLICT)
    assert.equal(error.status, 409)
    assert.equal(error.reason, 'idempotency-key-reused')
    assert.equal(error.field, 'idempotencyKey')
    assert.match(error.message, /另一条群消息/)
    // **不可以**回放第一次的结果（审查者实测到的那条：`sameAsFirst=true` + `ok:true`）。
    assert.equal(reused.value, undefined, '同键不同内容时不许带 value')
    // 第二件事没有被派出去，第一件事也没有被复制。
    assert.equal(Object.keys((await onDisk(root)).tasks).length, tasksAfter, '没有为第二句话建任务')
    assert.equal(db.__countRows('work'), worksAfter, '没有为第二句话建 work')

    // 第一句话本身仍然可以重放（同键同内容）。
    const replay = await say(routes, { text: '@Alice build A', idempotencyKey: 'same' })
    assert.equal(replay.ok, true, JSON.stringify(replay))
    assert.equal(replay.value.replayed, true)
    assert.deepEqual(replay.value.taskIds, first.value.taskIds)
  })

  test('键绑定到团队：同一个键用在**另一个团队**是另一条消息（不是复用）', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root } = await messageRig()
    // 第二个团队：直接落一份同名结构的名册。
    const second = emptyTeam({ id: TEAM2, name: '另一个', leadId: 'a_00000009', workspaceId: 'w', createdAt: 1 })
    second.phase = 'running'
    assert.equal(__addAgent(second, { id: 'a_00000009', name: 'Lead', isLead: true, persona: 'p' }).ok, true)
    await writeTeam(root, TEAM2, second)

    assert.equal((await say(routes, { text: '开工', idempotencyKey: 'shared' })).ok, true)
    const other = await say(routes, { teamId: TEAM2, text: '开工', idempotencyKey: 'shared' })
    assert.equal(other.ok, true, JSON.stringify(other))
    assert.equal(other.value.replayed, false, '不同团队 = 不同回合')
  })

  test('★ 路由只造一把群通道：同一 rt 第二次 createRoutes **复用**（不再造第二把）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    const { rt } = makeRt({ root, db, connection: fakeConnection() })
    // 计数是**进程级**的（前面几十条用例各造过一把），所以只能看"这一次有没有变"。
    const before = channelDiagnostics().opened
    const first = createRoutes(rt)
    assert.equal(first.__state().channelOpened, true)
    assert.equal(channelDiagnostics().opened, before + 1, '第一次 createRoutes 造一把')
    const second = createRoutes(rt)
    assert.equal(second.__state().channelOpened, true, '第二条路由面看到的是同一个通道')
    assert.equal(channelDiagnostics().opened, before + 1, '第二次 createRoutes 不许再造通道')

    // 同一个 rt 上一句话照常能发（复用不等于空壳）。
    rt.scheduler = createScheduler(rt)
    const sent = unwrap(await second.handle(OP_NAMES.SEND_USER_MESSAGE, { teamId: TEAM, text: '开工', idempotencyKey: 'k' }, req(undefined)))
    assert.equal(sent.ok, true, JSON.stringify(sent))
  })
})

// ===========================================================================
// 9. 请求体：大小 / 非 JSON / 深层嵌套 / 原型污染
// ===========================================================================

describe('恶意输入：显式拒绝，不抛未捕获异常', () => {
  test('超长 body → invalid（413），不解析、不碰业务', { timeout: TIMEOUT_MS }, async () => {
    const { routes, rt } = await rig()
    let touched = 0
    const read = rt.readTeam
    rt.readTeam = (...args) => {
      touched += 1
      return read(...args)
    }
    const huge = JSON.stringify({ teamId: TEAM, text: 'x'.repeat(1_100_000) })
    const error = errorOf(await routes.handle(OP_NAMES.SEND_USER_MESSAGE, huge, req(undefined)))
    assert.equal(error.code, ROUTE_ERROR.INVALID)
    assert.equal(error.status, 413)
    assert.equal(touched, 0)
  })

  test('非 JSON / JSON 数组 / JSON 标量 → invalid（400）；空 body 等价于 {}', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig()
    for (const raw of ['{not json', '[1,2]', '42', '"x"', '{"a":']) {
      // 走**接受字符串**的 op（`save-agent`）：`teamId` 在 body 里，所以解析失败在先。
      const error = errorOf(await routes.handle(OP_NAMES.SAVE_AGENT, raw, req(undefined)))
      assert.equal(error.code, ROUTE_ERROR.INVALID, JSON.stringify(raw))
      assert.equal(error.status, 400)
    }
    // `null` 是"没有 body"的另一种写法（HTTP 上通常是空 body 被解析成 null）→ {}。
    const nullBody = unwrap(await routes.handle(OP_NAMES.LIST_TEAMS, 'null', req(undefined)))
    assert.equal(nullBody.ok, true, 'JSON null 等价于 {}')
    // 空串是"没有 body"的正常形状：LIST_TEAMS 不需要参数 → 成功。
    for (const emptyBody of ['', '   ']) {
      const empty = unwrap(await routes.handle(OP_NAMES.LIST_TEAMS, emptyBody, req(undefined)))
      assert.equal(empty.ok, true, `空 body（${JSON.stringify(emptyBody)}）等价于 {}`)
    }
  })

  test('★ 深层嵌套 JSON → invalid（400），不爆栈', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig()
    let deep = '1'
    for (let i = 0; i < 5000; i += 1) deep = `{"a":${deep}}`
    const raw = `{"teamId":${JSON.stringify(TEAM)},"value":${deep}}`
    const error = errorOf(await routes.handle(OP_NAMES.SAVE_AGENT, raw, req(undefined)))
    assert.equal(error.code, ROUTE_ERROR.INVALID)
    assert.match(error.message, /嵌套/)
  })

  test('★ 原型污染键被忽略：__proto__ 不会改 Object.prototype、也不进名册', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root } = await rig()
    const raw = JSON.stringify({ teamId: TEAM, name: 'Zed', __proto__: { polluted: true }, constructor: { polluted: true } })
    const envelope = unwrap(await routes.handle(OP_NAMES.SAVE_AGENT, raw, req(undefined)))
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    assert.equal({}.polluted, undefined, 'Object.prototype 不许被污染')
    const record = await agentOnDisk(root, envelope.value.agentId)
    assert.equal(Object.hasOwn(record, 'polluted'), false)
    assert.equal(record.name, 'Zed')
  })

  test('teamId 是对象 / 数组 / 数字 → invalid（不 stringify 一个奇怪的 id）', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig()
    for (const teamId of [{}, [], 42, true]) {
      const error = errorOf(await routes.handle(OP_NAMES.SNAPSHOT, { teamId }, { method: 'GET', headers: { host: '127.0.0.1' } }))
      assert.equal(error.code, ROUTE_ERROR.INVALID, JSON.stringify(teamId))
    }
  })

  test('业务依赖抛错 → internal（500），信封不变形、不把原始错误对象漏给客户端', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig({
      hooks: {
        onCall: (rt) => {
          rt.listTeams = async () => {
            throw new Error('磁盘炸了（含敏感路径 C:\\secret）')
          }
        },
      },
    })
    const error = errorOf(await routes.handle(OP_NAMES.LIST_TEAMS, {}, req(undefined)))
    assert.equal(error.code, ROUTE_ERROR.INTERNAL)
    assert.equal(error.status, 500)
    assert.doesNotMatch(error.message, /secret/, '原始错误详情只进日志，不进 HTTP 响应')
  })
})

// ===========================================================================
// 10. 真 HTTP：状态码 / 头 / 空 body
// ===========================================================================

/**
 * 把路由挂到一台真的 `node:http` 服务器上。
 *
 * 与 `registerRoutes` 同一套接线（只少了一层 Cordis 的 `ctx.inject`），所以这里跑的
 * 就是生产路径上的"读 body → handle → 写响应"。
 *
 * @param {object} routes - `createRoutes` 的返回值
 * @returns {Promise<{ url: string, close: () => Promise<void> }>}
 */
async function listen(routes) {
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) {
      chunks.push(chunk)
      if (chunks.reduce((sum, part) => sum + part.length, 0) > 1_000_000) break
    }
    const raw = Buffer.concat(chunks).toString('utf8')
    // 与 `registerRoutes` 的接法一致：路径只取 pathname（`?query` 不影响 op），GET 快照走
    // `snapshot`，其余取 `POST /api/agent-team/<op>` 的第一段。
    const pathname = new URL(request.url, 'http://127.0.0.1').pathname
    const snapshotOf = pathname.startsWith(`${SNAPSHOT_PATH}/`) ? pathname.slice(SNAPSHOT_PATH.length + 1) : null
    const op = (pathname === SNAPSHOT_PATH || snapshotOf !== null) && request.method === 'GET'
      ? OP_NAMES.SNAPSHOT
      : pathname.startsWith(ROUTE_PATH) ? pathname.slice(ROUTE_PATH.length) : ''
    const requestBody = snapshotOf === null ? raw : JSON.stringify({ teamId: snapshotOf })
    const answer = await routes.handle(op, requestBody, request)
    const { status, headers, body } = routes.respond(answer, request)
    response.writeHead(status, headers)
    response.end(body)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

describe('真 HTTP 服务器：线上看到的状态码、头与空 body', () => {
  test('★ 新契约：401 栅栏走真线也不再拒绝（这正是面板能用的前提）', { timeout: TIMEOUT_MS }, async () => {
    // 原来的断言是"401 + 空 JSON 头 + 无业务"。2026-12-03 移除栅栏之后，同一个请求必须通 ——
    // 真机就是卡在这里：`dsh-app://` 页面发不出凭据，栅栏把它挡成 401，宿主再转成 404 文本。
    const connection = fakeConnection(401)
    const { routes } = await rig({ connection })
    const host = await listen(routes)
    try {
      const response = await fetch(`${host.url}${ROUTE_PATH}list-teams`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
      assert.equal(response.status, 200, '栅栏不再拦：应从 200 返回团队列表')
      const body = JSON.parse(await response.text())
      assert.equal(Array.isArray(body.value.teams), true, '拿到了团队列表')
      assert.equal(connection.calls.length, 0, '栅栏一次都没被调用')
    } finally {
      await host.close()
    }
  })

  test('★ GET 快照带 If-None-Match 命中 → 304 且 body 为空', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig()
    const host = await listen(routes)
    try {
      // 路径式快照：`GET /api/agent-team/snapshot/<teamId>`（没有 body，团队 id 在路径里）。
      const first = await fetch(`${host.url}${SNAPSHOT_OF_REGISTER_PREFIX}/${TEAM}`)
      assert.equal(first.status, 200, await first.clone().text())
      const etag = first.headers.get('etag')
      assert.match(etag, /^"[0-9a-f]{64}"$/)
      assert.ok((await first.text()).length > 0)

      const second = await fetch(`${host.url}${SNAPSHOT_OF_REGISTER_PREFIX}/${TEAM}`, { headers: { 'if-none-match': etag } })
      assert.equal(second.status, 304)
      assert.equal(await second.text(), '', '304 的 body 必须为空')
      assert.equal(second.headers.get('etag'), etag)
      // body 式（`POST /api/agent-team/snapshot`）走同一个 op，同样有 ETag。
      const viaPost = await fetch(`${host.url}${ROUTE_PATH}snapshot`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ teamId: TEAM }),
      })
      assert.equal(viaPost.status, 200)
      assert.equal(viaPost.headers.get('etag'), etag, '两条入口必须给出同一个 ETag（同源）')
    } finally {
      await host.close()
    }
  })

  test('真线：POST 写操作返回 200 + JSON 信封；未知 op 400；超长 body 413', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig()
    const host = await listen(routes)
    try {
      const created = await fetch(`${host.url}${ROUTE_PATH}create-team`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: '真线团队' }),
      })
      assert.equal(created.status, 200)
      assert.equal(created.headers.get('cache-control'), 'no-store')
      const envelope = JSON.parse(await created.text())
      assert.equal(envelope.ok, true)
      assert.match(envelope.value.teamId, /^t_[0-9a-f]{8}$/)

      const unknown = await fetch(`${host.url}${ROUTE_PATH}nope`, { method: 'POST', body: '{}' })
      assert.equal(unknown.status, 400)

      const huge = await fetch(`${host.url}${ROUTE_PATH}send-user-message`, {
        method: 'POST',
        body: JSON.stringify({ teamId: TEAM, text: 'x'.repeat(1_100_000), idempotencyKey: 'r' }),
      })
      assert.equal(huge.status, 413)
    } finally {
      await host.close()
    }
  })
})

// ===========================================================================
// 11. registerRoutes：Cordis 接线
// ===========================================================================

describe('registerRoutes：经 ctx.inject([webServer]) 注册快照与 op 路由', () => {
  /** 一个最小的 Cordis 形状的 ctx（只认得 `inject` 与 `effect`）。 */
  function fakeCtx(services = {}) {
    const registered = []
    const effects = []
    const ctx = {
      registered,
      effects,
      get: (name) => services[name],
      inject: (names, callback) => {
        ctx.injectedWith = names
        ctx.injectCallback = callback
      },
      effect: (factory, label) => {
        effects.push({ label, disposer: factory() })
      },
      webServer: {
        register(route) {
          registered.push(route)
          return () => {
            registered.splice(registered.indexOf(route), 1)
          }
        },
      },
    }
    return ctx
  }

  test('★ 用 ctx.inject([\'webServer\'], …) 而不是 ctx.get：服务晚到也能注册（AM 的教训）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    const connection = fakeConnection()
    const { rt } = makeRt({ root, db, connection })
    const ctx = fakeCtx()
    registerRoutes(ctx, rt)
    assert.deepEqual(ctx.injectedWith, ['webServer'], 'webServer 只能经 inject 拿')
    assert.equal(ctx.registered.length, 0, '服务还没出现时一律不注册、也不阻塞 boot')

    // 服务稍后就绪：Cordis 调用 inject 的回调。
    ctx.injectCallback(ctx)
    // **每个 op 一条 exact 路由** + 一条 `/snapshot` 的 prefix（团队 id 走路径）。
    //
    // 旧写法是 3 条（`/snapshot`、`/snapshot/`、`/api/agent-team/`）。那套在宿主的
    // `match()` 下**一条都命中不了** `POST /api/agent-team/list-teams`：`exact` 是
    // `Map.get(pathname)` 全等，前缀表又要求 `${prefix}/` 才是目录边界。真机上于是回
    // 兜底 404（纯文本 `not found`），面板显示「HTTP 404 返回的不是 JSON」。
    assert.equal(ctx.registered.length, OP.length + 1, '每个 op 一条 exact + 快照一条 prefix')
    const paths = ctx.registered.map((route) => route.path).sort()
    assert.deepEqual(paths, [SNAPSHOT_OF_REGISTER_PREFIX, ...OP.map((op) => `${ROUTE_PATH}${op}`)].sort())
    for (const route of ctx.registered) {
      assert.ok(['exact', 'prefix'].includes(route.kind), `未知的 kind：${route.kind}`)
      assert.equal(typeof route.handler, 'function')
    }
    // `exact` 只能挂固定路径，所以路径式快照必须是 `prefix`；而前缀**不带**结尾斜杠 ——
    // 宿主 `match()` 自己拼 `${prefix}/`，带斜杠会拼成 `…/snapshot//`，`/snapshot/t_x`
    // 就永远命中不了（真机实测 2026-12-02：`GET /api/agent-team/snapshot/t_23029c8d` → 404）。
    // 快照的两条路径：`/snapshot` 是 exact（op 循环里那条 `snapshot`），`/snapshot/<id>` 是
    // prefix。前缀**不带**结尾斜杠 —— 宿主 `match()` 自己拼 `${prefix}/`，带斜杠会拼成
    // `…/snapshot//`，`/snapshot/t_x` 就永远命中不了（真机实测 2026-12-02：
    // `GET /api/agent-team/snapshot/t_23029c8d` → 404）。所以按 `kind` 找 prefix 那条。
    const snapshotOf = ctx.registered.find((route) => route.kind === 'prefix')
    assert.ok(snapshotOf !== undefined, '路径式快照必须有一条 prefix 路由')
    assert.equal(snapshotOf.path, SNAPSHOT_OF_REGISTER_PREFIX)
    assert.equal(
      snapshotOf.path.endsWith('/'),
      false,
      '前缀不能带结尾斜杠：宿主会再拼一个 `/`，`/snapshot/t_x` 就匹配不上',
    )
    for (const op of OP) {
      const route = ctx.registered.find((candidate) => candidate.path === `${ROUTE_PATH}${op}`)
      assert.equal(route.kind, 'exact', `${op} 必须是 exact：宿主 exact 表只做全等匹配`)
    }
  })

  test('ctx.effect 拿到 disposer（卸载时注销路由）；重复注册幂等', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    const { rt } = makeRt({ root, db, connection: fakeConnection() })
    const ctx = fakeCtx()
    registerRoutes(ctx, rt)
    ctx.injectCallback(ctx)
    assert.equal(ctx.effects.length, 1)
    assert.equal(typeof ctx.effects[0].disposer, 'function')
    assert.equal(typeof ctx.effects[0].label, 'string')
    ctx.effects[0].disposer()
    assert.equal(ctx.registered.length, 0, 'disposer 之后路由注销')

    // 再调一次 registerRoutes：不抛、不重复挂。
    registerRoutes(ctx, rt)
    ctx.injectCallback(ctx)
    assert.equal(ctx.registered.length, OP.length + 1, '每个 op 一条 exact + 快照一条 prefix')
  })

  test('handler 走完整条路：读 body → handle → 写响应（真 req/res 形状）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    const connection = fakeConnection()
    const { rt } = makeRt({ root, db, connection })
    const ctx = fakeCtx()
    registerRoutes(ctx, rt)
    ctx.injectCallback(ctx)
    const list = ctx.registered.find((route) => route.path === `${ROUTE_PATH}list-teams`)

    const written = {}
    const req = {
      method: 'POST',
      url: `${ROUTE_PATH}list-teams`,
      headers: { host: '127.0.0.1' },
      async *[Symbol.asyncIterator]() {
        yield Buffer.from('{}')
      },
    }
    const res = {
      headers: {},
      status: 0,
      body: '',
      writeHead(status, headers) {
        written.status = status
        written.headers = headers
      },
      end(body) {
        written.body = body ?? ''
      },
    }
    await list.handler(req, res)
    assert.equal(written.status, 200)
    assert.equal(written.headers['content-type'], 'application/json; charset=utf-8')
    assert.equal(JSON.parse(written.body).value.teams.length, 1)
    // ★ 2026-12-03 起 `handle` **不再**调鉴权栅栏（`dsh-app://` 页面拿不到凭据，栅栏会把
    //   面板整个挡死）。所以这里从"栅栏被调用 1 次"改成"一次都没被调用" —— 这才是现在的契约。
    assert.equal(connection.calls.length, 0, 'handle 不再调 requestRejection')
  })

  /**
   * 造一个**真 `IncomingMessage`**（异步迭代器 + 头）与一个收集响应的 `ServerResponse` 替身。
   * @param {{ method?: string, url: string, body?: string, headers?: object }} init
   */
  function exchange({ method = 'GET', url, body = '', headers = {} }) {
    const written = { status: 0, headers: {}, body: '' }
    const request = {
      method,
      url,
      headers: { host: '127.0.0.1', ...headers },
      async *[Symbol.asyncIterator]() {
        if (body !== '') yield Buffer.from(body)
      },
    }
    const response = {
      writeHead(status, head) {
        written.status = status
        written.headers = head
      },
      end(text) {
        written.body = text ?? ''
      },
    }
    return { request, response, written }
  }

  /** 从**真 `registerRoutes`** 取到那条路径的 handler（fix r1 / M-8：不许自写接线绕过它）。 */
  async function routeOf(kind, path, rtOptions = {}) {
    const { root, db } = await makeTeam()
    const connection = fakeConnection()
    const { rt } = makeRt({ root, db, connection, ...rtOptions })
    const ctx = fakeCtx()
    registerRoutes(ctx, rt)
    ctx.injectCallback(ctx)
    // 同一个 path 可能同时挂 exact 与 prefix（`/snapshot` 自己就是 exact，`/snapshot/<id>`
    // 用 prefix；两者路径字符串相同、kind 不同）。按 kind 找，才不会被 exact 那条抢走。
    const route = ctx.registered.find((entry) => entry.path === path && entry.kind === kind)
    assert.ok(route !== undefined, `registerRoutes 没有注册 ${kind} ${path}`)
    return { handler: route.handler, root, connection }
  }

  test('★ M-8：路径式快照 handler 的 teamId **从路径取到**，且路径**覆盖** body', { timeout: TIMEOUT_MS }, async () => {
    const { handler } = await routeOf('prefix', SNAPSHOT_OF_REGISTER_PREFIX)

    // ① body 为空（面板轮询的真实形状）：id 只能来自路径。
    const first = exchange({ url: `${SNAPSHOT_OF_REGISTER_PREFIX}/${TEAM}` })
    await handler(first.request, first.response)
    assert.equal(first.written.status, 200, first.written.body)
    const snap = JSON.parse(first.written.body)
    assert.equal(snap.team.id, TEAM, 'teamId 必须来自路径 —— 变异成 undefined 时这里会 400')
    assert.match(first.written.headers.etag, /^"[0-9a-f]{64}"$/)

    // ② 路径带 query：op 与 teamId 都不受 `?` 影响。
    const withQuery = exchange({ url: `${SNAPSHOT_OF_REGISTER_PREFIX}/${TEAM}?x=1` })
    await handler(withQuery.request, withQuery.response)
    assert.equal(withQuery.written.status, 200, withQuery.written.body)
    assert.equal(JSON.parse(withQuery.written.body).team.id, TEAM)

    // ③ 路径上的团队 id 是这条请求的**身份**：body 里塞另一个团队也不生效。
    const overridden = exchange({
      method: 'POST',
      url: `${SNAPSHOT_OF_REGISTER_PREFIX}/${TEAM}`,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ teamId: TEAM2 }),
    })
    await handler(overridden.request, overridden.response)
    assert.equal(overridden.written.status, 200, overridden.written.body)
    assert.equal(JSON.parse(overridden.written.body).team.id, TEAM, '路径覆盖 body')

    // ④ 路径里的 id 形状不对 → 400，且**不去读盘**。
    const bad = exchange({ url: `${SNAPSHOT_OF_REGISTER_PREFIX}/..%2F..%2Fx` })
    await handler(bad.request, bad.response)
    assert.equal(bad.written.status, 400, bad.written.body)
    assert.equal(JSON.parse(bad.written.body).error.code, ROUTE_ERROR.INVALID)
  })

  test('M-8（新契约）：路径式快照**不再**被 401 栅栏挡住，照常返回数据', { timeout: TIMEOUT_MS }, async () => {
    // 原用例断言"401 栅栏 → 401、不碰业务"。2026-12-03 按用户裁定移除栅栏之后，
    // `dsh-app://` 页面（正是发不出凭据的那个环境）必须能取到快照 —— 这条改成正面验证它。
    const { root, db } = await makeTeam()
    // 刻意给一个**会拒绝一切**的栅栏：现在它不该再起作用。
    const connection = fakeConnection(401)
    const { handler, rt } = await routeOf('prefix', SNAPSHOT_OF_REGISTER_PREFIX, { root, db, connection })
    void rt
    const { request, response, written } = exchange({ url: `${SNAPSHOT_OF_REGISTER_PREFIX}/${TEAM}` })
    await handler(request, response)
    assert.equal(written.status, 200, written.body)
    assert.equal(Array.isArray(JSON.parse(written.body).agents), true, '快照拿到了名册')
    assert.equal(connection.calls.length, 0, '栅栏一次都没被调用')
  })

  test('★ fix r1 / M-4：`checkRuntime` 不把 `writeTeam` 算作硬缺；缺了只让 create-team 回 internal', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    const { rt } = makeRt({ root, db, connection: fakeConnection() })
    delete rt.writeTeam

    const report = checkRuntime(rt)
    assert.equal(report.ok, true, `只缺 writeTeam 不该让自检判死（missing=${JSON.stringify(report.missing)}）`)
    assert.deepEqual(report.missing, [])
    assert.ok(report.warnings.some((line) => /writeTeam/.test(line)), '缺件要被**说出来**（warnings）')

    // 其余 op 照常；只有 create-team 回 internal（不抛、不崩）。
    const { routes } = await rig({ root, hooks: { onCall: (rt2) => { delete rt2.writeTeam } } })
    assert.equal(unwrap(await routes.handle(OP_NAMES.LIST_TEAMS, {}, req(undefined))).ok, true)
    assert.equal(unwrap(await routes.handle(OP_NAMES.CREATE_TASK, { teamId: TEAM, subject: 'x' }, req(undefined))).ok, true)
    const created = errorOf(await routes.handle(OP_NAMES.CREATE_TEAM, { name: 'x' }, req(undefined)))
    assert.equal(created.code, ROUTE_ERROR.INTERNAL)
    assert.match(created.message, /writeTeam/)
  })

  test('`checkRuntime` 真的缺件（readTeam / 数据根）→ ok:false 并点名', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    const { rt } = makeRt({ root, db, connection: fakeConnection() })
    delete rt.readTeam
    // 数据根的两条来源都得断：`root` 与 `dataRoot()`（`state/paths.js` 的 `dataRoot(env)`）。
    delete rt.root
    delete rt.dataRoot
    const report = checkRuntime(rt)
    assert.equal(report.ok, false)
    assert.ok(report.missing.includes('readTeam'))
    assert.ok(report.missing.some((name) => /root/.test(name)), `missing=${JSON.stringify(report.missing)}`)
    assert.equal(checkRuntime(null).ok, false)
  })
})

// ---------------------------------------------------------------------------
// 2026-12-04：默认团队改名（插件开发团队 → 智能团队）
// ---------------------------------------------------------------------------

describe('默认团队名', () => {
  test('★ 没有任何团队 → 建出来的叫「智能团队」，工作区目录按团队 id 分', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ empty: true })
    const { rt } = makeRt({ root, db })
    rt.ensureWorkspaceOf = async () => null
    const made = await ensureSeedTeam(rt)
    assert.equal(made.created, true, JSON.stringify(made))
    const team = await readTeam(root, made.teamId)
    assert.equal(team.name, '智能团队')
    assert.equal(team.workspaceId, made.teamId, '工作区与团队一一对应')
  })

  test('★ 已有的旧默认队（只有一支）→ 改名为「智能团队」，成员与任务原样保留', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ empty: true })
    const teamId = 't_0000000b'
    const team = emptyTeam({ id: teamId, name: '插件开发团队', leadId: 'a_0000000b', workspaceId: teamId, createdAt: 1 })
    team.phase = 'running'
    assert.equal(__addAgent(team, { id: 'a_0000000b', name: 'Lead', isLead: true, persona: '你是队长。' }).ok, true)
    await writeTeam(root, teamId, team)
    const { rt } = makeRt({ root, db })
    const result = await ensureSeedTeam(rt)
    assert.equal(result.reason, 'exists')
    const after = await readTeam(root, teamId)
    assert.equal(after.name, '智能团队')
    assert.deepEqual(Object.keys(after.agents), ['a_0000000b'], '成员不动')
  })

  test('旧名字的团队不止一支 → 一支都不改（那可能是用户自己建的）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ empty: true })
    for (const [id, lead] of [['t_0000000b', 'a_0000000b'], ['t_0000000c', 'a_0000000c']]) {
      const team = emptyTeam({ id, name: '插件开发团队', leadId: lead, workspaceId: id, createdAt: 1 })
      team.phase = 'running'
      assert.equal(__addAgent(team, { id: lead, name: 'Lead', isLead: true, persona: '你是队长。' }).ok, true)
      await writeTeam(root, id, team)
    }
    const { rt } = makeRt({ root, db })
    await ensureSeedTeam(rt)
    for (const id of ['t_0000000b', 't_0000000c']) {
      assert.equal((await readTeam(root, id)).name, '插件开发团队')
    }
  })
})

// ---------------------------------------------------------------------------
// P1 staging（§10.5）：计划审阅的三个用户动作
// ---------------------------------------------------------------------------

describe('approve-plan / request-plan-feedback / discard-plan', () => {
  /** 一支停在 staged、摆着一份待批计划的团队。 */
  const stagedRig = async ({ humanSpokeAt } = {}) => {
    const { root, db } = await makeTeam()
    await mutateTeam(root, TEAM, (team) => {
      team.phase = 'staged'
      team.plan = {
        // 状态串与 `lib/staging.js` 的 `PLAN_STATE` **逐字相同**（连字符，不是下划线）。
        state: 'awaiting-approval',
        stagedAt: 1000,
        approvedAt: null,
        discardedAt: null,
        feedbackAt: null,
        by: LEAD,
        summary: '先出原型再实现',
        members: [{ name: 'Alice', role: '实现', persona: '' }],
        tasks: [{ subject: '出原型', assignee: ALICE, description: '' }],
      }
      // `seenTurns` 是"用户说过话"的唯一证据（`group.js` 的 `recordTurn` 写它）。
      if (humanSpokeAt !== undefined) {
        team.seenTurns = { 'rt:abc': { at: humanSpokeAt, result: { ok: true }, tasks: [] } }
      }
    })
    const { rt } = makeRt({ root, db, connection: fakeConnection() })
    rt.now = () => 5000
    return { routes: createRoutes(rt), root }
  }

  test('★ 用户在计划之后说过话 → 批准成功，团队离开 staged，并给出 steer', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root } = await stagedRig({ humanSpokeAt: 4000 })
    const envelope = unwrap(await routes.handle('approve-plan', { teamId: TEAM }, req(undefined)))
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    assert.equal(envelope.value.state, 'approved')
    assert.equal(envelope.value.alreadyDone, false)
    assert.notEqual(envelope.value.steer, '', '★ 批准之后要有一条给模型的控制消息（硬性规则 3）')

    const team = await readTeam(root, TEAM)
    assert.equal(team.plan.state, 'approved')
    assert.equal(team.plan.approvedAt, 5000)
    assert.equal(team.phase, 'running', '★ 批准 = 这道闸放行，团队必须离开 staged')
  })

  test('★ 用户还没在计划之后说话 → 拒绝（模型不能自己批自己）', { timeout: TIMEOUT_MS }, async () => {
    // 只有一次**更早**的人类发言：那是"把需求说出来"那一句，不是"我批准这份计划"。
    const { routes, root } = await stagedRig({ humanSpokeAt: 500 })
    const error = errorOf(await routes.handle('approve-plan', { teamId: TEAM }, req(undefined)))
    assert.equal(error.code, ROUTE_ERROR.CONFLICT)
    assert.equal(error.reason, 'human-silent-since-plan')
    assert.equal((await readTeam(root, TEAM)).plan.state, 'awaiting-approval', '拒绝不改盘')
  })

  test('★ 完全没有人类发言记录 → 也拒绝（不猜一个时间）', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await stagedRig()
    const error = errorOf(await routes.handle('approve-plan', { teamId: TEAM }, req(undefined)))
    assert.equal(error.code, ROUTE_ERROR.CONFLICT)
    // 与"有过发言但都在计划之前"是两个不同的原因：`no-human` 是"压根没有人类记录"，
    // `human-silent-since-plan` 是"有，但都在计划摆出来之前"。两者都拒绝，理由要分得开 ——
    // 前者说明 `seenTurns` 没写（装配问题），后者只要用户再说一句话就行。
    assert.equal(error.reason, 'no-human')
  })

  test('★ 没有计划的团队 → 409 并说清楚该先做什么', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await rig()
    const error = errorOf(await routes.handle('approve-plan', { teamId: TEAM }, req(undefined)))
    assert.equal(error.code, ROUTE_ERROR.CONFLICT)
    assert.equal(error.reason, 'no-plan')
    assert.match(error.message, /team_plan/u)
  })

  test('★ 要改 → 团队**留在** staged，状态变 awaiting-feedback', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root } = await stagedRig({ humanSpokeAt: 4000 })
    const envelope = unwrap(await routes.handle('request-plan-feedback', { teamId: TEAM }, req(undefined)))
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    assert.equal(envelope.value.state, 'awaiting-feedback')
    const team = await readTeam(root, TEAM)
    assert.equal(team.phase, 'staged', '★ 要改不是放行：还在等领队重新提交')
    assert.equal(team.plan.feedbackAt, 5000)
  })

  test('★ 放弃 → 离开 staged，状态变 discarded（成员与任务不删）', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root } = await stagedRig({ humanSpokeAt: 4000 })
    const before = await readTeam(root, TEAM)
    const envelope = unwrap(await routes.handle('discard-plan', { teamId: TEAM }, req(undefined)))
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    assert.equal(envelope.value.state, 'discarded')
    const after = await readTeam(root, TEAM)
    assert.equal(after.phase, 'running')
    assert.equal(after.plan.discardedAt, 5000)
    assert.deepEqual(Object.keys(after.agents), Object.keys(before.agents), '★ 放弃计划不是删团队')
  })

  test('★ 二次批准是幂等成功（alreadyDone:true），不重复给 steer', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await stagedRig({ humanSpokeAt: 4000 })
    assert.equal((await routes.handle('approve-plan', { teamId: TEAM }, req(undefined))).envelope.ok, true)
    const again = unwrap(await routes.handle('approve-plan', { teamId: TEAM }, req(undefined)))
    assert.equal(again.ok, true, JSON.stringify(again))
    assert.equal(again.value.alreadyDone, true)
    assert.equal(again.value.steer, '', '已经批准过就不再通知模型一次')
  })

  test('三个动作都过写权门禁：只读窗口一律 read-only', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    const { rt } = makeRt({ root, db, connection: fakeConnection() })
    rt.isHeld = async () => false
    const routes = createRoutes(rt)
    for (const op of ['approve-plan', 'request-plan-feedback', 'discard-plan']) {
      const error = errorOf(await routes.handle(op, { teamId: TEAM }, req(undefined)))
      assert.equal(error.code, ROUTE_ERROR.READ_ONLY, op)
    }
  })
})

// ---------------------------------------------------------------------------
// P2 §12.1：用户手动清掉 blocked / paused
// ---------------------------------------------------------------------------

describe('clear-member-block', () => {
  const markedRig = async (mark) => {
    const { root, db } = await makeTeam()
    await mutateTeam(root, TEAM, (team) => {
      team.agents[ALICE] = { ...team.agents[ALICE], ...mark }
    })
    const { rt } = makeRt({ root, db, connection: fakeConnection() })
    rt.now = () => 7000
    return { routes: createRoutes(rt), root }
  }

  test('★ blocked → 清掉，并把"清的是什么"报回来', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root } = await markedRig({ blocked: { reason: 'quota', message: '余额不足', at: 1000 } })
    const envelope = unwrap(await routes.handle('clear-member-block', { teamId: TEAM, agentId: ALICE }, req(undefined)))
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    assert.deepEqual(envelope.value.cleared, ['blocked'])
    assert.equal(envelope.value.alreadyClear, false)
    assert.equal(envelope.value.reason, 'quota')
    assert.equal(envelope.value.message, '余额不足', '原因要带回去，面板据此说"已解除：余额不足"')

    const team = await readTeam(root, TEAM)
    assert.equal(team.agents[ALICE].blocked, undefined, '★ 标记真的没了')
  })

  test('★ paused → 同样能清（两种标记走同一个入口）', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root } = await markedRig({ paused: { reason: 'runaway', message: '跑飞了', at: 1000 } })
    const envelope = unwrap(await routes.handle('clear-member-block', { teamId: TEAM, agentId: ALICE }, req(undefined)))
    assert.deepEqual(envelope.value.cleared, ['paused'])
    const team = await readTeam(root, TEAM)
    assert.equal(team.agents[ALICE].paused, undefined)
  })

  test('★ 两个都挂着 → 一次清掉两个（不让用户点两次）', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root } = await markedRig({
      blocked: { reason: 'quota', message: '余额不足', at: 1000 },
      paused: { reason: 'runaway', message: '跑飞了', at: 2000 },
    })
    const envelope = unwrap(await routes.handle('clear-member-block', { teamId: TEAM, agentId: ALICE }, req(undefined)))
    assert.deepEqual(envelope.value.cleared, ['blocked', 'paused'])
    const team = await readTeam(root, TEAM)
    assert.equal(team.agents[ALICE].blocked, undefined)
    assert.equal(team.agents[ALICE].paused, undefined)
  })

  test('★ 本来就没标记 → 幂等成功（连点两下不该报错）', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await markedRig({})
    const envelope = unwrap(await routes.handle('clear-member-block', { teamId: TEAM, agentId: ALICE }, req(undefined)))
    assert.equal(envelope.ok, true)
    assert.equal(envelope.value.alreadyClear, true)
    assert.deepEqual(envelope.value.cleared, [])
  })

  test('★ 写一条 member-unblocked 事件：手动清与自动清在账本上分得开', { timeout: TIMEOUT_MS }, async () => {
    const { routes, root } = await markedRig({ blocked: { reason: 'quota', message: '余额不足', at: 1000 } })
    await routes.handle('clear-member-block', { teamId: TEAM, agentId: ALICE }, req(undefined))
    const events = await readEvents(root, TEAM)
    const hit = events.find((event) => event.kind === 'member-unblocked')
    assert.ok(hit !== undefined, '★ 必须有这条事件，否则事后查不出"是用户点掉的"')
    assert.deepEqual(hit.cleared, ['blocked'])
    assert.equal(hit.by, 'user')
    assert.equal(hit.reason, 'quota', '自动清不记原因，手动清要记 —— 那是"它之前为什么停的"的唯一证据')
    assert.equal(hit.blockedAt, 1000, '保留原来的时间戳')
  })

  test('不存在的成员 → 404，不改盘', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await markedRig({})
    const error = errorOf(await routes.handle('clear-member-block', { teamId: TEAM, agentId: 'a_99999999' }, req(undefined)))
    assert.equal(error.code, ROUTE_ERROR.NOT_FOUND)
  })

  test('缺 agentId → invalid', { timeout: TIMEOUT_MS }, async () => {
    const { routes } = await markedRig({})
    const error = errorOf(await routes.handle('clear-member-block', { teamId: TEAM }, req(undefined)))
    assert.equal(error.code, ROUTE_ERROR.INVALID)
  })

  test('只读窗口 → read-only', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam()
    const { rt } = makeRt({ root, db, connection: fakeConnection() })
    rt.isHeld = async () => false
    const routes = createRoutes(rt)
    const error = errorOf(await routes.handle('clear-member-block', { teamId: TEAM, agentId: ALICE }, req(undefined)))
    assert.equal(error.code, ROUTE_ERROR.READ_ONLY)
  })
})

// ---------------------------------------------------------------------------
// 2026-12-04：取消正在跑的任务 = 真的停下（中止会话 + 结算 work）
// ---------------------------------------------------------------------------

describe('cancel-task：真的停', () => {
  test('★ 取消 in_progress 任务 → 中断那条会话，并把 work 结算成 stopped', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ setup: (team) => {
      assert.equal(__addTask(team, { id: 'k_00000002', subject: '正在跑', assignee: ALICE }).ok, true)
      team.tasks.k_00000002.status = 'in_progress'
      team.tasks.k_00000002.sessionId = 'session-e2e-run'
      team.tasks.k_00000002.attemptId = 'att_0002'
    } })
    const workId = await db.createWork({ teamId: TEAM, kind: 'delegation', from: LEAD, to: ALICE, priority: 0, payload: { text: '正在跑' } })
    await mutateTeam(root, TEAM, (team) => { team.tasks.k_00000002.outgoing = { workId } })
    const cancelled = []
    const agents = {
      get: (sessionId) => (sessionId === 'session-e2e-run'
        ? { agent: { id: sessionId, cancel: (cause) => cancelled.push(cause) } }
        : undefined),
    }
    const { rt } = makeRt({ root, db, agents })
    rt.get = (name) => (name === 'agents' ? agents : undefined)
    const envelope = unwrap(await createRoutes(rt).handle('cancel-task', { teamId: TEAM, taskId: 'k_00000002' }, req(undefined)))

    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    assert.equal(envelope.value.status, 'cancelled')
    assert.equal(envelope.value.stoppedSession, true, '要中断那条会话，而不只是改状态')
    assert.deepEqual(cancelled, [{ kind: 'user' }])
    assert.equal(envelope.value.settledWork, true, 'work 要结算，否则名额永远占着')
    assert.equal((await db.getWork(workId))?.status, 'stopped')

    const team = await readTeam(root, TEAM)
    assert.equal(team.tasks.k_00000002.status, 'cancelled')
    assert.equal(team.tasks.k_00000002.attemptId, null, '令牌作废：迟到的 team_update 不许改回终态')
    assert.equal(team.tasks.k_00000002.failure, null)
  })

  test('★ 会话已经不在 / 没有 work → 取消照样成功（只是没有可停的东西）', { timeout: TIMEOUT_MS }, async () => {
    const { root, db } = await makeTeam({ setup: (team) => {
      assert.equal(__addTask(team, { id: 'k_00000003', subject: '排队中', assignee: ALICE }).ok, true)
    } })
    const { rt } = makeRt({ root, db })
    rt.get = () => undefined
    const envelope = unwrap(await createRoutes(rt).handle('cancel-task', { teamId: TEAM, taskId: 'k_00000003' }, req(undefined)))
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    assert.equal(envelope.value.status, 'cancelled')
    assert.equal(envelope.value.stoppedSession, false)
    assert.equal(envelope.value.settledWork, false)
  })
})
