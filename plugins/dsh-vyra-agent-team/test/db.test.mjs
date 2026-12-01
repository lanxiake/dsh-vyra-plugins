/**
 * 协调账本 `work.sqlite`（`lib/state/db.js`）的行为测试。
 *
 * 账本记的是「谁欠谁什么」：work（一次派活）、call（谁在等谁）、wait（在等什么）、
 * inbox（待投递的消息）。它是「同一个任务绝不派两次」的第二道锁，所以每一条断言都指向
 * 一个会**静默重复派活**或**静默丢信**的失败方式：
 *
 * | 断言 | 防的是 |
 * |---|---|
 * | `createWork` 后 work + call + 首条 inbox 同时在，且 status 是 `queued` | 只写了一半就返回 → 有活没人投，或有信没有 work |
 * | 首条 inbox 的 kind 是 `request`、payload 带正文 | 投递层拿到空消息 |
 * | 并发 `claimReady` 只有一个拿到 | 同一个 work 被派两次（本模块存在的理由） |
 * | 同一 agent 已有 running work 时不再领 | 一个成员同时跑两轮 |
 * | `excludeAgentIds` 全量 → 一律 null | halt 的团队还在被派单（Review Focus #5） |
 * | priority 小的先领、同 priority 先来先领 | 队列顺序错 → 交互消息被后台活压住 |
 * | `settleWork('done')` 后不在 `listOpenWorks` 里，call 变 closed | 结算了却还在排队 → 重复派 |
 * | 租约 60s：领了看不见、到期又可见、`releaseInbox` 立刻可见 | 投递中崩溃 → 这封信永久消失 |
 * | `pendingInbox` 不返回已投递的 | 每轮都重投同一条 |
 * | 非法状态被拒 | `'dnoe'` 这类拼错静默入库，终态判断失效 |
 *
 * 判据都用产品代码的返回值表达。`now` 是注入的，所以租约用例不用真等 60 秒；并发用例
 * 用 `Promise.race` 加超时兜底 —— 事务坏掉时可能是挂死而不是报错，测试必须**变红而不是
 * 卡住**整个套件。
 *
 * 所有库文件都落在各自的临时目录里，不碰 `~/.dsh/agent-team`。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { MAILBOX_LEASE_MS, WORK_STATUS } from '../lib/constants.js'
import { openDb, workDbPath } from '../lib/state/db.js'

/** 每个用例一个独立临时目录；全部用例跑完后统一清理。 */
const dirs = []
async function tempDir() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vyra-agent-team-db-'))
  dirs.push(dir)
  return dir
}

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

/** 团队与成员的 id。`db.js` 只把 `user` 当特殊发送方，其余按不透明字符串处理。 */
const TEAM = 't_0000abcd'
const LEAD = 'a_00000001'
const BOB = 'a_00000002'
const CAROL = 'a_00000003'

/** 一个可控的假时钟：`advance` 只是挪数字，不真的等。 */
function fakeClock(start = 1_800_000_000_000) {
  let t = start
  return {
    now: () => t,
    advance(ms) {
      t += ms
      return t
    },
  }
}

/**
 * 在一个临时目录里开一个库。
 * @param {object} [opts] - 传给 `openDb` 的额外选项（如 `now`）。
 * @returns {Promise<{db: object, dir: string}>}
 */
async function freshDb(opts = {}) {
  const dir = await tempDir()
  const db = await openDb(dir, opts)
  return { db, dir }
}

/** 起一条 delegation：lead 派给一个成员。 */
function delegate(db, to, extra = {}) {
  return db.createWork({
    teamId: TEAM,
    kind: 'delegation',
    from: LEAD,
    to,
    payload: { text: `给 ${to} 的活` },
    ...extra,
  })
}

/** 把一个 promise 套上超时：挂死时以明确的错误变红，而不是卡住整个套件。 */
function withTimeout(promise, ms, label) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} 超时 ${ms}ms —— 怀疑事务/队列挂死`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

describe('work.sqlite / 建表与文件位置', () => {
  test('库文件落在 <root>/work.sqlite，四张表都在', async () => {
    const { db, dir } = await freshDb()
    try {
      assert.equal(workDbPath(dir), join(dir, 'work.sqlite'))
      const info = await stat(workDbPath(dir))
      assert.ok(info.isFile(), 'work.sqlite 应当是文件')

      // 表名与规格 §3.3 逐字一致；这里查的是数据库自己的目录，不是读代码猜。
      const tables = db.__tableNames()
      assert.deepEqual([...tables].sort(), ['call', 'inbox', 'wait', 'work'])
    } finally {
      db.close()
    }
  })

  test('close() 之后再用会报错，而不是静默成功', async () => {
    const { db } = await freshDb()
    db.close()
    // 句柄关掉之后 `node:sqlite` 抛的是 "statement has been finalized"（语句随句柄
    // 一起终结），不是 "database is not open"。两种都算拒绝，重点是**不能静默返回**。
    await assert.rejects(async () => db.listOpenWorks(TEAM), /not open|closed|finalized/i)
  })

  test('同一个进程里对同一个库 openDb 两次是允许的（重启对账要能重开）', async () => {
    const dir = await tempDir()
    const first = await openDb(dir)
    const firstId = await first.createWork({ teamId: TEAM, kind: 'delegation', from: LEAD, to: BOB })
    first.close()

    const second = await openDb(dir)
    try {
      const open = await second.listOpenWorks(TEAM)
      assert.deepEqual(open.map((w) => w.id), [firstId], '重开之后应当看到上次写入的 work')
    } finally {
      second.close()
    }
  })
})

describe('createWork：work + call + request 一个事务', () => {
  test('一次 createWork 同时留下 work、call 和首条 request', async () => {
    const { db } = await freshDb()
    try {
      const workId = await delegate(db, BOB)
      assert.match(workId, /^w_[0-9a-f]{8}$/, 'work id 应当是本插件的工作 id 形状')

      const open = await db.listOpenWorks(TEAM)
      assert.equal(open.length, 1)
      const work = open[0]
      assert.equal(work.id, workId)
      assert.equal(work.status, 'queued')
      assert.equal(work.from, LEAD)
      assert.equal(work.to, BOB)
      assert.equal(work.kind, 'delegation')

      const call = await db.getCall(workId)
      assert.ok(call !== null && call !== undefined, 'work 建好时 call 必须同时在')
      assert.equal(call.callerAgent, LEAD)
      assert.equal(call.calleeAgent, BOB)
      assert.equal(call.status, 'open')

      const inbox = await db.pendingInbox(workId)
      assert.equal(inbox.length, 1, '首条 inbox 必须跟着 work 一起建出来')
      assert.equal(inbox[0].kind, 'request')
      assert.deepEqual(inbox[0].payload, { text: '给 a_00000002 的活' }, 'payload 原样往返')
    } finally {
      db.close()
    }
  })

  test('事务性：建到一半失败，三条记录一条都不留', async () => {
    const { db } = await freshDb()
    try {
      // 失败必须发生在**事务中途**（work 已插入、call/inbox 还没插）才算数。
      // 用一个在真实路径里的接缝：`__failAfterWork` 让 createWork 在插完 work 之后抛错。
      // 早失败（如 payload 不可序列化，在 BEGIN 之前就抛）测不出事务性 —— 那种情况下
      // 即使没有事务也不会有残留，是假绿。
      await assert.rejects(async () => {
        await db.createWork({ teamId: TEAM, kind: 'delegation', from: LEAD, to: BOB, __failAfterWork: true })
      }, /中途失败/)

      assert.deepEqual(await db.listOpenWorks(TEAM), [], 'work 不能留下')
      assert.equal(db.__countRows('call'), 0, 'call 不能留下')
      assert.equal(db.__countRows('inbox'), 0, 'inbox 不能留下 —— 半条记录就是重复派活的种子')
    } finally {
      db.close()
    }
  })

  test('事务性：call 插入失败时 work 也回滚', async () => {
    const { db } = await freshDb()
    try {
      await assert.rejects(async () => {
        await db.createWork({ teamId: TEAM, kind: 'delegation', from: LEAD, to: BOB, __failInCall: true })
      }, /中途失败/)
      assert.equal(db.__countRows('work'), 0, 'work 必须跟着回滚')
      assert.equal(db.__countRows('inbox'), 0)
    } finally {
      db.close()
    }
  })

  test('子 work 带 parentWorkId，call 记下父 work', async () => {
    const { db } = await freshDb()
    try {
      const parent = await delegate(db, BOB)
      const child = await db.createWork({
        teamId: TEAM,
        parentWorkId: parent,
        kind: 'delegation',
        from: BOB,
        to: CAROL,
      })
      const call = await db.getCall(child)
      assert.equal(call.parentWorkId, parent)
      const open = await db.listOpenWorks(TEAM)
      assert.deepEqual(open.map((w) => w.id).sort(), [parent, child].sort())
    } finally {
      db.close()
    }
  })

  test('foreground work 没有 call（不是派给别人的）', async () => {
    const { db } = await freshDb()
    try {
      const workId = await db.createWork({
        teamId: TEAM,
        kind: 'foreground',
        from: 'user',
        to: LEAD,
        payload: { text: '用户自己说的' },
      })
      const call = await db.getCall(workId)
      assert.equal(call, null, 'from === to 的 foreground 不产生 call')
      assert.equal((await db.pendingInbox(workId)).length, 1)
    } finally {
      db.close()
    }
  })
})

describe('claimReady：互斥领活', () => {
  test('领到后变 running，第二次返回 null', async () => {
    const { db } = await freshDb()
    try {
      const workId = await delegate(db, BOB)

      const first = await db.claimReady({ teamId: TEAM, excludeAgentIds: [] })
      assert.ok(first !== null, '第一条应当领得到')
      assert.equal(first.id, workId)
      assert.equal(first.status, 'running')

      const second = await db.claimReady({ teamId: TEAM, excludeAgentIds: [] })
      assert.equal(second, null, '已经领走的 work 不能再被领一次')

      const open = await db.listOpenWorks(TEAM)
      assert.equal(open[0].status, 'running')
    } finally {
      db.close()
    }
  })

  test('并发 20 个 claimReady 只有一个拿到同一个 work', async () => {
    const { db } = await freshDb()
    try {
      const workId = await delegate(db, BOB)

      const attempts = Array.from({ length: 20 }, () => db.claimReady({ teamId: TEAM, excludeAgentIds: [] }))
      const results = await withTimeout(Promise.all(attempts), 5000, '并发 claimReady')

      const won = results.filter((r) => r !== null)
      assert.equal(won.length, 1, `只能有一个调用方领到，实际 ${won.length} 个：${JSON.stringify(won.map((w) => w.id))}`)
      assert.equal(won[0].id, workId)
    } finally {
      db.close()
    }
  })

  test('同一个 agent 已经有 running 的 work 时，不再领第二条', async () => {
    const { db } = await freshDb()
    try {
      const first = await delegate(db, BOB)
      const second = await delegate(db, BOB)

      const got = await db.claimReady({ teamId: TEAM, excludeAgentIds: [] })
      assert.equal(got.id, first, '先来先领')

      const again = await db.claimReady({ teamId: TEAM, excludeAgentIds: [] })
      assert.equal(again, null, 'BOB 正在跑，不能同时派第二条')

      // 结算之后才轮到第二条。
      await db.settleWork(first, { status: 'done', summary: '做完了' })
      const third = await db.claimReady({ teamId: TEAM, excludeAgentIds: [] })
      assert.equal(third.id, second)
    } finally {
      db.close()
    }
  })

  test('excludeAgentIds 全量（halt 的团队）一律返回 null', async () => {
    const { db } = await freshDb()
    try {
      await delegate(db, BOB)
      await delegate(db, CAROL)

      const got = await db.claimReady({ teamId: TEAM, excludeAgentIds: [BOB, CAROL, LEAD] })
      assert.equal(got, null, '受到 halt 的团队不能领到任何活')
      assert.equal((await db.listOpenWorks(TEAM)).filter((w) => w.status === 'running').length, 0, '不能偷偷把 work 改成 running')
    } finally {
      db.close()
    }
  })

  test('excludeAgentIds 只挡住被点名的 agent', async () => {
    const { db } = await freshDb()
    try {
      await delegate(db, BOB)
      await delegate(db, CAROL)

      const got = await db.claimReady({ teamId: TEAM, excludeAgentIds: [BOB] })
      assert.equal(got.to, CAROL, 'BOB 被排除，CAROL 的活应当能领到')
    } finally {
      db.close()
    }
  })

  test('priority 小的先领（0 = 交互，1 = 后台），同 priority 先来先领', async () => {
    const { db } = await freshDb()
    try {
      const background = await delegate(db, BOB, { priority: 1 })
      const interactive = await delegate(db, CAROL, { priority: 0 })
      const background2 = await delegate(db, LEAD, { priority: 1 })

      const order = []
      for (let i = 0; i < 3; i += 1) {
        const got = await db.claimReady({ teamId: TEAM, excludeAgentIds: [] })
        order.push(got.id)
        await db.settleWork(got.id, { status: 'done' })
      }
      assert.deepEqual(order, [interactive, background, background2])
    } finally {
      db.close()
    }
  })

  test('只领本团队的活', async () => {
    const { db } = await freshDb()
    try {
      await delegate(db, BOB)
      const other = await db.claimReady({ teamId: 't_1111beef', excludeAgentIds: [] })
      assert.equal(other, null)
    } finally {
      db.close()
    }
  })
})

describe('claimReady：没有待投递的信就不领（评审 Critical）', () => {
  test('首条 inbox 已投递 → 不领它，返回 null', async () => {
    const { db } = await freshDb()
    try {
      const workId = await delegate(db, BOB)
      const [first] = await db.pendingInbox(workId)
      await db.markInboxDelivered(first.id)
      assert.deepEqual(await db.pendingInbox(workId), [], '前提：已经没有待投递的信')

      const got = await db.claimReady({ teamId: TEAM, excludeAgentIds: [] })
      assert.equal(got, null, '没有信可投的 work 不能领 —— 领了等于把成员挂死')

      assert.equal((await db.getWork(workId)).status, 'queued', '也不能偷偷把它改成 running')
    } finally {
      db.close()
    }
  })

  test('已投递的不领；后面补一条未投递的信之后才可领', async () => {
    const { db } = await freshDb()
    try {
      const workId = await delegate(db, BOB)
      const [first] = await db.pendingInbox(workId)
      await db.markInboxDelivered(first.id)
      assert.equal(await db.claimReady({ teamId: TEAM, excludeAgentIds: [] }), null)

      // 追加入口（P1 的 reply/note/control 走同一个形状）：补一条未投递的信之后就该可领。
      await db.appendInbox(workId, 'note', { text: '补充说明' })
      const got = await db.claimReady({ teamId: TEAM, excludeAgentIds: [] })
      assert.ok(got !== null, '有了未投递的信就必须可领')
      assert.equal(got.id, workId)
    } finally {
      db.close()
    }
  })

  test('同一 agent 的两条：第一条没信，就跳过它去领第二条有信的', async () => {
    const { db } = await freshDb()
    try {
      const emptyOne = await delegate(db, BOB)
      const [row] = await db.pendingInbox(emptyOne)
      await db.markInboxDelivered(row.id)

      const withMail = await delegate(db, CAROL)

      const got = await db.claimReady({ teamId: TEAM, excludeAgentIds: [] })
      assert.equal(got.id, withMail, '应当跳过没信的那条，而不是直接返回 null 让整队停摆')
    } finally {
      db.close()
    }
  })

  test('要点：终止状态与「有没有信」是两个独立判据', async () => {
    const { db } = await freshDb()
    try {
      const workId = await delegate(db, BOB)
      const [row] = await db.pendingInbox(workId)
      await db.markInboxDelivered(row.id)

      // 已终态的也不会被领（两条判据都在；这条防的是「先按信筛，再忘了按状态筛」）。
      await db.settleWork(workId, { status: 'stopped' })
      assert.equal(await db.claimReady({ teamId: TEAM, excludeAgentIds: [] }), null)
    } finally {
      db.close()
    }
  })
})

describe('claimReady：跨连接互斥（单连接下的「并发」其实是顺序的）', () => {
  // ⚠️ 先说清楚为什么上面那条「并发 20 个」用例抓不住跨连接：`DatabaseSync` 是同步
  // API，`claimReady` 的函数体在调用那一刻就执行完，Promise 只是包装。同一个连接上的
  // 20 次调用是**严格顺序**的，所以那条用例只能抓住「忘了 BEGIN」（读写被拆开），
  // 抓不住「两个连接同时 BEGIN」。跨连接互斥只能真的开两个连接来验。
  test('两个连接先后 BEGIN IMMEDIATE：第二个被 database is locked 挡住', async () => {
    const dir = await tempDir()
    const file = join(dir, 'work.sqlite')
    const one = await openDb(dir, { file })
    const two = await openDb(dir, { file })
    try {
      one.__beginForTest()
      // 第二个连接必须拿不到写锁。`busy_timeout` 让这要等满 5 秒才失败，所以这里把
      // 超时调短（见 __setBusyTimeoutForTest），否则这条用例要白等 5 秒。
      two.__setBusyTimeoutForTest(0)
      assert.throws(() => two.__beginForTest(), /database is locked|SQLITE_BUSY/i)
      one.__commitForTest()
      // 释放之后第二个可以进。
      two.__beginForTest()
      two.__commitForTest()
    } finally {
      one.close()
      two.close()
    }
  })

  test('两个连接领同一条 work：一个拿到，另一个拿不到', async () => {
    const dir = await tempDir()
    const file = join(dir, 'work.sqlite')
    const one = await openDb(dir, { file })
    const two = await openDb(dir, { file })
    try {
      const workId = await one.createWork({ teamId: TEAM, kind: 'delegation', from: LEAD, to: BOB })

      const first = await one.claimReady({ teamId: TEAM, excludeAgentIds: [] })
      const second = await two.claimReady({ teamId: TEAM, excludeAgentIds: [] })

      assert.equal(first.id, workId)
      assert.equal(second, null, '另一个连接不能再领到同一条 work')
      assert.equal((await two.getWork(workId)).status, 'running')
    } finally {
      one.close()
      two.close()
    }
  })
})

describe('结算：settleWork / yieldWork / deliverWork', () => {
  test('settleWork(done) 之后不在 listOpenWorks 里，call 变 closed', async () => {
    const { db } = await freshDb()
    try {
      const workId = await delegate(db, BOB)
      await db.claimReady({ teamId: TEAM, excludeAgentIds: [] })

      await db.settleWork(workId, { status: 'done', summary: '改完了登录' })

      assert.deepEqual(await db.listOpenWorks(TEAM), [], '终态的 work 不再出现在开放队列里')
      assert.equal((await db.getCall(workId)).status, 'closed')
    } finally {
      db.close()
    }
  })

  test('settleWork 记下 summary；failed 与 stopped 也是终态', async () => {
    const { db } = await freshDb()
    try {
      const a = await delegate(db, BOB)
      const b = await delegate(db, CAROL)
      await db.settleWork(a, { status: 'failed', summary: '炸了' })
      await db.settleWork(b, { status: 'stopped' })
      assert.deepEqual(await db.listOpenWorks(TEAM), [])
      assert.equal((await db.getWork(a)).summary, '炸了')
      assert.equal((await db.getWork(b)).status, 'stopped')
    } finally {
      db.close()
    }
  })

  test('非法 status 被拒，且不改变已有记录', async () => {
    const { db } = await freshDb()
    try {
      const workId = await delegate(db, BOB)
      await db.claimReady({ teamId: TEAM, excludeAgentIds: [] })

      await assert.rejects(async () => db.settleWork(workId, { status: 'dnoe' }), /status|状态/i)
      await assert.rejects(async () => db.yieldWork(workId, 'paused'), /status|状态/i)

      const open = await db.listOpenWorks(TEAM)
      assert.equal(open.length, 1, '拒绝之后 work 必须还在')
      assert.equal(open[0].status, 'running', '拼错的 status 不能把 work 写坏')
    } finally {
      db.close()
    }
  })

  test('yieldWork 把 running 改成给定状态（waiting 等），之后可以再领', async () => {
    const { db } = await freshDb()
    try {
      const workId = await delegate(db, BOB)
      await db.claimReady({ teamId: TEAM, excludeAgentIds: [] })

      await db.yieldWork(workId, 'waiting')
      assert.equal((await db.getWork(workId)).status, 'waiting')

      // waiting 的 work 不是 queued，所以不会被 claimReady 领走。
      assert.equal(await db.claimReady({ teamId: TEAM, excludeAgentIds: [] }), null)

      // 让出之后同 agent 可以领别的活（BOB 不在跑）。
      const next = await delegate(db, BOB)
      const got = await db.claimReady({ teamId: TEAM, excludeAgentIds: [] })
      assert.equal(got.id, next)
    } finally {
      db.close()
    }
  })

  test('deliverWork 写 delivery_key；未知 work 报错', async () => {
    const { db } = await freshDb()
    try {
      const workId = await delegate(db, BOB)
      await db.deliverWork(workId, 'key-1')
      assert.equal((await db.getWork(workId)).deliveryKey, 'key-1')

      await assert.rejects(async () => db.deliverWork('w_ffffffff', 'key-2'), /not|找不到|未知/i)
    } finally {
      db.close()
    }
  })

  test('delivery_key 幂等：同一个键写两次，账本上一行、键还是那个', async () => {
    const { db } = await freshDb()
    try {
      const workId = await delegate(db, BOB)
      await db.deliverWork(workId, 'key-1')
      await db.deliverWork(workId, 'key-1')

      const work = await db.getWork(workId)
      assert.equal(work.deliveryKey, 'key-1')
      assert.equal(db.__countRows('work'), 1, '重复写同一个键不能凭空多出 work 行')
      assert.equal(db.__countRows('call'), 1, '也不能多出 call 行')
    } finally {
      db.close()
    }
  })

  test('yieldWork 不改 updated_at（否则「多久没动」的判据永远不成立）', async () => {
    const clock = fakeClock()
    const { db } = await freshDb({ now: clock.now })
    try {
      const workId = await delegate(db, BOB)
      const before = (await db.getWork(workId)).updatedAt

      clock.advance(5_000)
      await db.claimReady({ teamId: TEAM, excludeAgentIds: [] })
      // claim 是实质变化，updated_at 应当前进。
      const afterClaim = (await db.getWork(workId)).updatedAt
      assert.ok(afterClaim > before, `claim 之后 updated_at 应当前进：${before} → ${afterClaim}`)

      clock.advance(5_000)
      await db.yieldWork(workId, 'waiting')
      assert.equal((await db.getWork(workId)).updatedAt, afterClaim, 'yield 不是实质变化，不该推进 updated_at')

      // 但 status 确实变了（不是把整个更新都跳过了）。
      assert.equal((await db.getWork(workId)).status, 'waiting')
    } finally {
      db.close()
    }
  })

  test('wait 表 P0 只建表不写：任何操作之后都恒空', async () => {
    const { db } = await freshDb()
    try {
      const workId = await delegate(db, BOB)
      await db.claimReady({ teamId: TEAM, excludeAgentIds: [] })
      await db.yieldWork(workId, 'waiting')
      await db.settleWork(workId, { status: 'done' })
      assert.equal(db.__countRows('wait'), 0, 'P0 没有写 wait 的入口，这张表必须恒空')
    } finally {
      db.close()
    }
  })
})

describe('信箱租约：投递中崩溃不永久丢信', () => {
  test('claim 之后看不见，租约到期又看得见', async () => {
    const clock = fakeClock()
    const { db } = await freshDb({ now: clock.now })
    try {
      const workId = await delegate(db, BOB)
      const [first] = await db.pendingInbox(workId)

      await db.claimInbox([first.id])
      assert.deepEqual(await db.pendingInbox(workId), [], '领走之后同一租约期内不能再被看到')

      clock.advance(MAILBOX_LEASE_MS - 1)
      assert.deepEqual(await db.pendingInbox(workId), [], '租约还没到期，不该可见')

      // 边界裁定：**严格小于**。满 60s 的那一毫秒仍在租约内，过了一毫秒才可重投。
      //
      // 这与宿主 AgentTeams `lib/state.js:448` 的 `>=` **不同**，是有意为之、不是抄错：
      // 我们把「租约到期」定义成一个明确的点 —— `now - 60s > claimed_at` 才算过期。
      // 用 `<` 的后果是崩溃恢复最多晚一毫秒，用 `>=` 的后果是把「恰好满 60s」也算作
      // 过期（更早重投）。我们选前者，因为租约是一个**时间区间**，区间是半开的
      // `[claimed_at, claimed_at + 60s)`，半开区间的右端不属于区间本身。
      // 无论选哪个，**测试与规格 §7.5 的措辞必须一致**，否则读代码的人会以为我们在
      // 实现宿主语义。
      clock.advance(1)
      assert.deepEqual(await db.pendingInbox(workId), [], '恰好满 60s 仍在租约内（半开区间）')

      clock.advance(1)
      const again = await db.pendingInbox(workId)
      assert.equal(again.length, 1, '租约过期后必须重新可见 —— 这是崩溃不丢信的唯一保障')
      assert.equal(again[0].id, first.id)
      assert.ok(again[0].claimedAt !== null, '重新可见时租约还在（过期的那个），证明是租约到期而不是被清了')
    } finally {
      db.close()
    }
  })

  test('releaseInbox 清掉租约，立刻可见', async () => {
    const clock = fakeClock()
    const { db } = await freshDb({ now: clock.now })
    try {
      const workId = await delegate(db, BOB)
      const [first] = await db.pendingInbox(workId)

      await db.claimInbox([first.id])
      assert.deepEqual(await db.pendingInbox(workId), [])

      await db.releaseInbox([first.id])
      const again = await db.pendingInbox(workId)
      assert.equal(again.length, 1, '投递失败后 release，下一轮必须能重投')
      assert.equal(again[0].id, first.id)
    } finally {
      db.close()
    }
  })

  test('markInboxDelivered 之后永远不再出现在 pendingInbox 里', async () => {
    const clock = fakeClock()
    const { db } = await freshDb({ now: clock.now })
    try {
      const workId = await delegate(db, BOB)
      const [first] = await db.pendingInbox(workId)

      await db.claimInbox([first.id])
      await db.markInboxDelivered(first.id)
      assert.deepEqual(await db.pendingInbox(workId), [], '投递成功的信不该再投')

      clock.advance(MAILBOX_LEASE_MS * 10)
      assert.deepEqual(await db.pendingInbox(workId), [], '时间过了很久也不该把已投递的信重新投出去')
    } finally {
      db.close()
    }
  })

  test('ackInbox 记下 acked_at，并且不改变 pendingInbox 的可见性', async () => {
    const clock = fakeClock()
    const { db } = await freshDb({ now: clock.now })
    try {
      const workId = await delegate(db, BOB)
      const [first] = await db.pendingInbox(workId)

      await db.claimInbox([first.id])
      await db.markInboxDelivered(first.id)
      await db.ackInbox(first.id)

      const rows = db.__inboxRows(workId)
      assert.equal(rows.length, 1)
      assert.equal(rows[0].ackedAt, clock.now(), 'acked_at 必须写进去')
      assert.equal(rows[0].deliveredAt, clock.now())
      assert.deepEqual(await db.pendingInbox(workId), [], '已 ack 的当然也不再投')
    } finally {
      db.close()
    }
  })

  test('claimInbox 只影响点名的行', async () => {
    const clock = fakeClock()
    const { db } = await freshDb({ now: clock.now })
    try {
      const a = await delegate(db, BOB)
      const b = await delegate(db, CAROL)
      const [rowA] = await db.pendingInbox(a)

      await db.claimInbox([rowA.id])
      assert.deepEqual(await db.pendingInbox(a), [])
      assert.equal((await db.pendingInbox(b)).length, 1, '别的 work 的信不受影响')
    } finally {
      db.close()
    }
  })
})

describe('规格 §6.3 的 work 状态集合', () => {
  test('constants 声明的 6 个状态都能写入并读回', async () => {
    const { db } = await freshDb()
    try {
      // 非终态经 yieldWork 落盘（settleWork 只接受终态），终态经 settleWork。
      for (const status of WORK_STATUS) {
        const workId = await delegate(db, BOB)
        if (status === 'queued') {
          // 建出来就是 queued。
        } else if (status === 'running') {
          await db.claimReady({ teamId: TEAM, excludeAgentIds: [] })
        } else if (status === 'waiting') {
          await db.claimReady({ teamId: TEAM, excludeAgentIds: [] })
          await db.yieldWork(workId, 'waiting')
        } else {
          await db.settleWork(workId, { status })
        }
        assert.equal((await db.getWork(workId)).status, status)
        // 清掉，免得下一条被「同一 agent 已有 running」挡住。
        await db.settleWork(workId, { status: 'stopped' })
      }
    } finally {
      db.close()
    }
  })

  test('规格之外的字符串写不进 work.status', async () => {
    const { db } = await freshDb()
    try {
      const workId = await delegate(db, BOB)
      for (const bogus of ['dnoe', 'RUNNING', '', null, 'running ']) {
        await assert.rejects(async () => db.settleWork(workId, { status: bogus }), /status/i, `settleWork 应拒绝 ${JSON.stringify(bogus)}`)
        await assert.rejects(async () => db.yieldWork(workId, bogus), /status/i, `yieldWork 应拒绝 ${JSON.stringify(bogus)}`)
      }
      assert.equal((await db.getWork(workId)).status, 'queued')
    } finally {
      db.close()
    }
  })
})

describe('事务：嵌套用法必须被明确拒绝（评审 #5）', () => {
  test('已经在事务里再开一个事务 → 抛 "事务内不能嵌套"，而不是 SQLite 的原始报错', async () => {
    const { db } = await freshDb()
    try {
      db.__beginForTest()
      // 判据是**我们自己的拒绝**（code + 人话），不是 Node 把
      // "cannot start a transaction within a transaction" 原样漏上来。
      assert.throws(() => db.__beginForTest(), (err) => {
        assert.equal(err.code, 'transaction_nested')
        assert.match(err.message, /事务/)
        return true
      })
      // 关键：拒绝之后外层事务**还在**，没被误以为已经关掉。
      assert.equal(db.__isInTransaction(), true)
      db.__commitForTest()
      assert.equal(db.__isInTransaction(), false)
    } finally {
      db.close()
    }
  })

  test('事务体抛错后回滚干净，可以继续用同一个连接', async () => {
    const { db } = await freshDb()
    try {
      db.__beginForTest()
      assert.equal(db.__isInTransaction(), true)
      db.__rollbackForTest()
      assert.equal(db.__isInTransaction(), false, '回滚之后不能残留「还在事务里」')

      // 连接仍然可用。
      const workId = await delegate(db, BOB)
      assert.ok(workId)
    } finally {
      db.close()
    }
  })
})

describe('租约：时钟被回拨（评审 #6）', () => {
  test('NTP 把时钟往回拨，不能让租约被无限延长', async () => {
    const clock = fakeClock()
    const { db } = await freshDb({ now: clock.now })
    try {
      const workId = await delegate(db, BOB)
      const [first] = await db.pendingInbox(workId)
      await db.claimInbox([first.id])

      // 时钟回拨一小时：若直接拿 now-60s 去比，门槛比 claimed_at 还小得离谱，
      // 这封信就一直不可见 —— 「崩溃后尽快恢复」被无限推迟。
      clock.advance(-3_600_000)
      // 回拨之后仍应落在「租约内」（时间倒流不该让信提前过期），
      // 但一旦时钟追回到 claimed_at 之后满 60s，就必须立刻可见。
      clock.advance(3_600_000 + MAILBOX_LEASE_MS + 1)

      const again = await db.pendingInbox(workId)
      assert.equal(again.length, 1, '时钟回拨过也要能在到期后恢复可见')
      assert.equal(again[0].id, first.id)
    } finally {
      db.close()
    }
  })

  test('claimed_at 比 now 还晚（时钟回拨后写下的租约）不会立刻过期', async () => {
    const clock = fakeClock()
    const { db } = await freshDb({ now: clock.now })
    try {
      const workId = await delegate(db, BOB)
      const [first] = await db.pendingInbox(workId)
      await db.claimInbox([first.id])

      // 时钟倒流：now 远早于 claimed_at。
      clock.advance(-600_000)
      assert.deepEqual(await db.pendingInbox(workId), [], '时钟倒流不能把刚领的信判成过期')
    } finally {
      db.close()
    }
  })
})
