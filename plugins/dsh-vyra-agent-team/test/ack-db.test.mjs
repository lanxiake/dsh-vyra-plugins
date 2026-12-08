import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ackDelivery } from '../lib/ack-delivery.js'
import { openDb } from '../lib/state/db.js'

/**
 * 入模确认**打在真库上**的用例。
 *
 * `ack-delivery.test.mjs` 全部用假账本 —— 那证明的是判断逻辑。这一份证明**SQL 真的能跑**：
 * 键列 `work.delivery_key` 与 `inbox.id` 的联查、`ackInbox` 的 UPDATE 落点。少了这一份，
 * `workByDeliveryKey` 写错了列名也全绿（「只测函数自己、不从真实入口走一遍」已经出过五次）。
 */

const TEAM = 't_0000abcd'
const LEAD = 'a_00000001'
const BOB = 'a_00000002'

async function fresh() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vyra-agent-team-ack-'))
  const db = await openDb(dir)
  return { dir, db }
}

/**
 * 起一条派活并把它投出去，返回 `{ workId, key }`。
 *
 * `delivery_key` 存的是**实际投出去那一条消息**的键 —— 也就是 `deliver()` 返回的
 * `uniqueKey`（`<调用方 key>#<inboxId>`，见 `delivery.js:521` 与 `:589`），**不是**调用方
 * 传进来的那个裸 key。入模确认反查的正是这一列，所以这里必须按生产的写法存。
 */
async function dispatched(db, base = 'w_key') {
  const workId = await db.createWork({
    teamId: TEAM,
    from: LEAD,
    to: BOB,
    kind: 'delegation',
    priority: 0,
    payload: { text: 'run the tests' },
  })
  const inboxId = db.__inboxRows(workId)[0].id
  const key = `${base}#${inboxId}`
  await db.deliverWork(workId, key)
  // 生产里这一步是 `deliver()` 的 ④：宿主接受了才写 `delivered_at`。入模确认在它之后。
  await db.markInboxDelivered(inboxId)
  return { workId, key }
}

test('★ 真库：交付之后按 delivery_key 能反查出那条 work', async () => {
  const { db, dir } = await fresh()
  try {
    const { workId, key } = await dispatched(db, 'w_aaa')
    const found = await db.workByDeliveryKey(key)
    assert.notEqual(found, null, 'key 对得上就必须找得到（列名写错这里会红）')
    assert.equal(found.id, workId)
    assert.equal(await db.workByDeliveryKey('w_nope#1'), null)
    assert.equal(await db.workByDeliveryKey(''), null)
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('★ 真库：inboxRow 按 id 读得到，且带 workId', async () => {
  const { db, dir } = await fresh()
  try {
    const { workId } = await dispatched(db, 'w_bbb')
    const rows = db.__inboxRows(workId)
    assert.equal(rows.length, 1)
    const row = await db.inboxRow(rows[0].id)
    assert.equal(row.workId, workId)
    assert.equal(row.ackedAt, null, '刚投出去还没入模确认')
    assert.equal(await db.inboxRow(999999), null)
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('★ 真库：端到端 —— 键 → work → inbox → acked_at 真的落库', async () => {
  const { db, dir } = await fresh()
  try {
    const { workId, key } = await dispatched(db, 'w_ccc')
    const row = db.__inboxRows(workId)[0]

    const acked = await ackDelivery({ db, key })
    assert.notEqual(acked, null)
    assert.equal(acked.workId, workId)
    assert.equal(acked.inboxId, row.id)

    const after = db.__inboxRows(workId)[0]
    assert.notEqual(after.ackedAt, null, 'acked_at 必须真的写进去')
    assert.equal(after.deliveredAt !== null, true, 'delivered_at 不受影响')

    // 第二次：不再覆盖时间戳，只报告 alreadyAcked。
    const again = await ackDelivery({ db, key })
    assert.equal(again.alreadyAcked, true)
    assert.equal(db.__inboxRows(workId)[0].ackedAt, after.ackedAt)
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('★ 真库：别的 work 的 inbox id 撞上也不写（行归属校验）', async () => {
  const { db, dir } = await fresh()
  try {
    const one = await dispatched(db, 'w_ddd')
    const two = await dispatched(db, 'w_eee')
    const rowTwo = db.__inboxRows(two.workId)[0]
    // 拿 work one 的 base，接上 work two 的 inbox id —— 这条键在账上根本不存在。
    const acked = await ackDelivery({ db, key: `w_ddd#${rowTwo.id}` })
    assert.equal(acked, null, '账上没有这条 delivery_key，一个字都不该写')
    assert.equal(db.__inboxRows(two.workId)[0].ackedAt, null)
    assert.equal(db.__inboxRows(one.workId)[0].ackedAt, null)
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
})
