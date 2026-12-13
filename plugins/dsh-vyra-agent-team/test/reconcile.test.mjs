import { test } from 'node:test'
import assert from 'node:assert/strict'

import { RECONCILE_VERDICT, reconcileWork } from '../lib/reconcile.js'

/**
 * 重启对账的三条结论，逐条钉死。
 *
 * 这里的每一条都对应"进程死在一个具体位置"，而判错的方向**代价不对称**：
 *
 * - 把"没入模"判成 adopt_live → 那条活永远没人干，且没有任何报错；
 * - 把"入模了"判成 needs_verification → 多一条提示，人看一眼。
 *
 * 所以除了"该 adopt 的时候 adopt"，更要钉"**不该 adopt 的时候绝不 adopt**"。
 */

/** 一条 inbox 行（request）。 */
const row = (extra = {}) => ({ id: 1, workId: 'w_1', kind: 'request', payload: '{}', claimedAt: null, deliveredAt: null, ackedAt: null, ...extra })
const work = (extra = {}) => ({ id: 'w_1', status: 'running', to: 'a_1', ...extra })
const live = (sessionId) => (sessionId === 's_live' ? { status: 'idle' } : null)

test('★ 三个时间戳齐全 + 会话活着 → adopt_live', () => {
  const out = reconcileWork({
    work: work(),
    inboxRows: [row({ claimedAt: 1, deliveredAt: 2, ackedAt: 3 })],
    sessionId: 's_live',
    liveOf: live,
  })
  assert.equal(out.verdict, RECONCILE_VERDICT.ADOPT_LIVE)
  assert.equal(out.reason, 'acked-and-live')
})

test('★ 入模了但会话已经不在了 → needs_verification（判死，不是重投）', () => {
  const out = reconcileWork({
    work: work(),
    inboxRows: [row({ claimedAt: 1, deliveredAt: 2, ackedAt: 3 })],
    sessionId: 's_gone',
    liveOf: live,
  })
  assert.equal(out.verdict, RECONCILE_VERDICT.NEEDS_VERIFICATION)
  assert.equal(out.reason, 'acked-but-session-gone')
})

test('★ 入模了但**问不出来**会话状态 → 也不 adopt（"问不出来"不等于"能跑"）', () => {
  for (const liveOf of [
    undefined,
    () => { throw new Error('registry down') },
    () => null,
    () => undefined,
  ]) {
    const out = reconcileWork({
      work: work(),
      inboxRows: [row({ claimedAt: 1, deliveredAt: 2, ackedAt: 3 })],
      sessionId: 's_live',
      liveOf,
    })
    assert.equal(out.verdict, RECONCILE_VERDICT.NEEDS_VERIFICATION, String(liveOf))
  }
})

test('★ 入模了但没记会话 id → needs_verification', () => {
  const out = reconcileWork({
    work: work(),
    inboxRows: [row({ claimedAt: 1, deliveredAt: 2, ackedAt: 3 })],
    sessionId: null,
    liveOf: live,
  })
  assert.equal(out.verdict, RECONCILE_VERDICT.NEEDS_VERIFICATION)
})

test('★ 投递了、没入模 → needs_verification（fail-closed，绝不 requeue）', () => {
  const out = reconcileWork({
    work: work(),
    inboxRows: [row({ claimedAt: 1, deliveredAt: 2 })],
    sessionId: 's_live',
    liveOf: live,
  })
  assert.equal(out.verdict, RECONCILE_VERDICT.NEEDS_VERIFICATION)
  assert.equal(out.reason, 'delivered-not-acked')
  assert.notEqual(out.verdict, RECONCILE_VERDICT.REQUEUE, '重投会让模型看两遍')
})

test('★ 拿了租约、没投递 → requeue（这条信从没到过宿主）', () => {
  const out = reconcileWork({
    work: work(),
    inboxRows: [row({ claimedAt: 1 })],
    sessionId: 's_live',
    liveOf: live,
  })
  assert.equal(out.verdict, RECONCILE_VERDICT.REQUEUE)
  assert.equal(out.reason, 'claimed-not-delivered')
})

test('★ 什么都没发生 → leave（它在队列里正常等着）', () => {
  const out = reconcileWork({ work: work(), inboxRows: [row()], sessionId: null, liveOf: live })
  assert.equal(out.verdict, RECONCILE_VERDICT.LEAVE)
  assert.equal(out.reason, 'never-claimed')
})

test('★ 已经结算的 work 一律 leave（迟到的结论不许复活它）', () => {
  for (const status of ['done', 'failed', 'stopped', 'cancelled']) {
    const out = reconcileWork({
      work: work({ status }),
      inboxRows: [row({ claimedAt: 1, deliveredAt: 2, ackedAt: 3 })],
      sessionId: 's_live',
      liveOf: live,
    })
    assert.equal(out.verdict, RECONCILE_VERDICT.LEAVE, status)
    assert.equal(out.reason, 'settled')
  }
})

test('★ 只看 request 行：note / reply 不冒充一次投递', () => {
  const out = reconcileWork({
    work: work(),
    inboxRows: [
      row({ id: 1, claimedAt: 1, deliveredAt: 2, ackedAt: 3 }),
      { id: 2, workId: 'w_1', kind: 'note', payload: '{}', claimedAt: null, deliveredAt: null, ackedAt: null },
    ],
    sessionId: 's_live',
    liveOf: live,
  })
  assert.equal(out.verdict, RECONCILE_VERDICT.ADOPT_LIVE, 'request 行才是判据')

  // 反过来：只有 note、没有 request → leave
  const onlyNote = reconcileWork({
    work: work(),
    inboxRows: [{ id: 2, workId: 'w_1', kind: 'note', payload: '{}', claimedAt: 1, deliveredAt: 2, ackedAt: 3 }],
    sessionId: 's_live',
    liveOf: live,
  })
  assert.equal(onlyNote.verdict, RECONCILE_VERDICT.LEAVE)
  assert.equal(onlyNote.reason, 'no-request')
})

test('畸形输入：不抛错，一律 leave', () => {
  assert.equal(reconcileWork({ work: null, inboxRows: [row()] }).verdict, RECONCILE_VERDICT.LEAVE)
  assert.equal(reconcileWork({ work: work(), inboxRows: null }).verdict, RECONCILE_VERDICT.LEAVE)
  assert.equal(reconcileWork({ work: work(), inboxRows: [null, 1, 'x'] }).verdict, RECONCILE_VERDICT.LEAVE)
  assert.equal(reconcileWork({}).verdict, RECONCILE_VERDICT.LEAVE)
})
