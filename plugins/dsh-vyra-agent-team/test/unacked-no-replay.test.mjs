import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ackDelivery } from '../lib/ack-delivery.js'
import { openDb } from '../lib/state/db.js'

/**
 * 入模对账**绝不能**把活重新投一遍。
 *
 * 这不是锦上添花的边界，是一次真被自家用例打回来的回归：
 *
 * 第一版把「这条消息没进会话日志」记成 `db.appendInbox(workId, 'note', ...)`。看起来无害
 * （note 不是 request），但 `claimReady` 的候选查询是
 *
 *   WHERE w.status = 'queued'
 *     AND EXISTS (SELECT 1 FROM inbox i WHERE i.work_id = w.id AND i.delivered_at IS NULL)
 *
 * **它只看有没有未投递的信，不看 kind**。所以那一条 note 就是一张新船票：本来在排队等
 * 的 work 会立刻被 `claimReady` 领走、再投一次 —— 成员收到第二条指令，模型看到两遍。
 *
 * 这里钉住两件事：
 *
 * 1. `unackedInbox` 只回 `kind = 'request'` 的行（note / reply 不该冒充「漏投的活」）；
 * 2. **记账动作本身不得影响 `claimReady`**。第二条不用模拟 `flagUndeliveredAcknowledgements`
 *    （它在 group.js 里、不写库），而是钉住它的替代动作 —— 纯读 —— 前后候选集合不变；
 *    再加一条对照，证明"真写一封 note 就会重投"，让这条防线不是空话。
 */

const TEAM = 't_0000abcd'
const LEAD = 'a_00000001'
const BOB = 'a_00000002'

async function fresh() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vyra-agent-team-unacked-guard-'))
  const db = await openDb(dir)
  return { dir, db }
}

/** 一条投递过、没入模的 work（正是对账要报的那一档），投递完仍留在队列里。 */
async function deliveredOnly(db, base = 'w_del') {
  const workId = await db.createWork({
    teamId: TEAM,
    from: LEAD,
    to: BOB,
    kind: 'delegation',
    priority: 0,
    payload: { text: 'go' },
  })
  const inboxId = db.__inboxRows(workId)[0].id
  await db.deliverWork(workId, `${base}#${inboxId}`)
  await db.markInboxDelivered(inboxId)
  await db.yieldWork(workId, 'queued')
  return { workId, inboxId }
}

test('unackedInbox 只认 request：note 不该冒充漏投的活', async () => {
  const { db, dir } = await fresh()
  try {
    const { workId, inboxId } = await deliveredOnly(db, 'w_req')
    await db.appendInbox(workId, 'note', { hello: 'world' })

    const rows = await db.unackedInbox(TEAM)
    assert.equal(rows.length, 1, `只该报告那一条 request：${JSON.stringify(rows)}`)
    assert.equal(rows[0].inboxId, inboxId, '报的必须是 request 那一行，不是 note')
    assert.equal(rows[0].workId, workId)
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('只读的记账动作不得改变 claimReady 的候选集合', async () => {
  const { db, dir } = await fresh()
  try {
    const { workId } = await deliveredOnly(db, 'w_quiet')
    const before = await db.claimReady({ teamId: TEAM })
    assert.equal(before, null, `投递过的 work 不该再被领：${JSON.stringify(before)}`)

    // 对账只读一遍（模拟 flagUndeliveredAcknowledgements 的动作）。
    const reported = await db.unackedInbox(TEAM)
    assert.equal(reported.length, 1, '它确实被报告了')

    // 候选集合必须一个字节都没变 —— 这就是「只标记不重投」的可执行判据。
    const after = await db.claimReady({ teamId: TEAM })
    assert.equal(after, null, `只读记账绝不能让这条 work 重新可领：${JSON.stringify(after)}`)
    assert.equal(db.__inboxRows(workId).length, 1, '也不该凭空多出一行信')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('对照：真 appendInbox 一封未投递的信，它就会重新可领（证明这条防线不是空话）', async () => {
  const { db, dir } = await fresh()
  try {
    const { workId } = await deliveredOnly(db, 'w_proof')
    assert.equal(await db.claimReady({ teamId: TEAM }), null, '前置：不可领')

    // 这就是第一版干的事，也正是那个 bug。
    await db.appendInbox(workId, 'note', { needsVerification: true })

    const claimed = await db.claimReady({ teamId: TEAM })
    assert.notEqual(claimed, null, '★ 追加一条未投递的信之后 claimReady 真的能领到它 —— 所以绝不能这么记账')
    assert.equal(claimed.id, workId)
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('入模确认之后的 request 行退出 unackedInbox', async () => {
  const { db, dir } = await fresh()
  try {
    const { inboxId } = await deliveredOnly(db, 'w_ack')
    assert.equal((await db.unackedInbox(TEAM)).length, 1)
    await ackDelivery({ db, key: `w_ack#${inboxId}` })
    assert.equal((await db.unackedInbox(TEAM)).length, 0, '入模之后它就不是候选了')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
})
