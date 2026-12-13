import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ackDelivery } from '../lib/ack-delivery.js'
import { openDb } from '../lib/state/db.js'

/**
 * `unackedInbox`：重启对账要用的那一条查询。
 *
 * 它回答的是唯一一个**只有账本能回答**的问题：**"有没有哪条消息，宿主接受了、模型却从没读到"**。
 * 三个时间戳各管一段（`claimed_at` 租约中 / `delivered_at` 宿主接受 / `acked_at` 真的入模），
 * 这条查询的判据就是「`delivered_at` 在、`acked_at` 空」。
 *
 * 判错的两个方向代价不对称：
 *
 * - **多报**（把还在跑的当成漏投）→ 多一条 `needs-verification` 提示，人看一眼；
 * - **漏报**（把真的漏了当成已送达）→ 那条活永远没人干，而且**没有任何告警**。
 *
 * 所以这里钉的是"宁滥勿缺"的那一侧，同时钉住"已结算的 work 不该再进来"。
 */

const TEAM = 't_0000abcd'
const OTHER_TEAM = 't_0000beef'
const LEAD = 'a_00000001'
const BOB = 'a_00000002'

async function fresh() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vyra-agent-team-unacked-'))
  const db = await openDb(dir)
  return { dir, db }
}

/** 起一条活，可选地投递 / 确认。 */
async function work(db, { teamId = TEAM, to = BOB, deliver = true, ack = false, base = 'w_x' } = {}) {
  const workId = await db.createWork({
    teamId,
    from: LEAD,
    to,
    kind: 'delegation',
    priority: 0,
    payload: { text: 'go' },
  })
  const inboxId = db.__inboxRows(workId)[0].id
  if (deliver) {
    await db.deliverWork(workId, `${base}#${inboxId}`)
    await db.markInboxDelivered(inboxId)
    if (ack) await db.ackInbox(inboxId)
  }
  return { workId, inboxId }
}

test('★ 只认「投递了、没入模」的那一条：三种组合各归各位', async () => {
  const { db, dir } = await fresh()
  try {
    const delivered = await work(db, { base: 'w_delivered' })
    const acked = await work(db, { base: 'w_acked', ack: true })
    const pending = await work(db, { base: 'w_pending', deliver: false })

    const rows = await db.unackedInbox(TEAM)
    assert.equal(rows.length, 1, `只有 delivered 那条该被看见，实际：${JSON.stringify(rows)}`)
    assert.equal(rows[0].workId, delivered.workId)
    assert.equal(rows[0].inboxId, delivered.inboxId)
    assert.equal(rows[0].ackedAt, null)
    assert.notEqual(rows[0].deliveredAt, null)

    assert.equal(rows.some((row) => row.workId === acked.workId), false, '已经入模的不该出现')
    assert.equal(rows.some((row) => row.workId === pending.workId), false, '还没投递的不该出现（它还在租约里等）')
    assert.equal(db.__inboxRows(pending.workId)[0].deliveredAt, null, '前置：pending 那条真的没投')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('★ 入模确认之后就下标：入模对账不该反复报同一条', async () => {
  const { db, dir } = await fresh()
  try {
    const { workId, inboxId } = await work(db, { base: 'w_later' })
    assert.equal((await db.unackedInbox(TEAM)).length, 1, '前置：它是候选')

    await ackDelivery({ db, key: `w_later#${inboxId}` })
    assert.equal((await db.unackedInbox(TEAM)).length, 0, '确认之后就不该再是候选')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('★ 已结算的 work 不算候选：活干完了，入模与否不再影响重投', async () => {
  const { db, dir } = await fresh()
  try {
    const { workId } = await work(db, { base: 'w_done' })
    assert.equal((await db.unackedInbox(TEAM)).length, 1, '前置：它在候选里')
    await db.settleWork(workId, { status: 'done', summary: '干完了' })
    assert.equal((await db.unackedInbox(TEAM)).length, 0, '结算之后就不该再报')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('★ 只查本团队：别的团队的漏投不该出现在这份清单里', async () => {
  const { db, dir } = await fresh()
  try {
    await work(db, { teamId: OTHER_TEAM, base: 'w_other' })
    await work(db, { teamId: TEAM, base: 'w_mine' })
    const mine = await db.unackedInbox(TEAM)
    assert.equal(mine.length, 1)
    assert.equal(mine[0].workId.startsWith('w_'), true)
    assert.equal((await db.unackedInbox(OTHER_TEAM)).length, 1, '另一个团队各有各的')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('unackedInbox：teamId 必须是字符串', async () => {
  const { db, dir } = await fresh()
  try {
    await assert.rejects(() => db.unackedInbox(null), /teamId/u)
    await assert.rejects(() => db.unackedInbox(''), /teamId/u)
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
})
