/**
 * Slice 6 tests: the pre-publish gate, tagging, scheduling, and metrics.
 *
 * The gate is tested through the service, not only the helper, because the
 * point is that publishing cannot happen around it — an agent that skipped the
 * page would hit the same refusal.
 *
 * @module dsh-vyra-media-studio/test/publish
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { createSqliteBackend } from '../lib/backend/sqlite.js'
import { descriptor, openStore } from '../lib/store.js'
import { createService } from '../lib/service.js'
import {
  STEPS, checkSensitive, funnelOf, validateTags,
} from '../lib/publish.js'

let root
before(() => { root = mkdtempSync(join(tmpdir(), 'ms-pub-')) })
after(() => {
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  } catch {
    // Windows may hold the WAL file briefly.
  }
})

/** A harness with one account, one topic and one draft already at 待发. */
async function harness(name, { title = '两小时的表，现在五分钟', body = '正文干净' } = {}) {
  const backend = createSqliteBackend({ file: join(root, `${name}.db`) })
  const store = await openStore(await backend.kv.open(descriptor))
  const service = createService(store)
  const { account } = await service.saveAccount({
    name: '号', who: '行政岗', situation: '周一', step: '把表跑通', redLines: ['不写夸大承诺'],
  })
  const persona = await service.saveAsset('persona', { accountId: account.id, name: '报表岗行政', role: '行政' })
  const hook = await service.saveAsset('hook', { accountId: account.id, text: '两小时的表现在五分钟', attention: 'gap' })
  const idea = await service.ideas.create(account.id, {
    personaId: persona.item.id, audience: '每周一交报表的行政岗', problem: '三个后台的数据要一条条粘', angle: '演示',
  })
  const draft = await service.drafts.createFromIdea(account.id, idea.item.id)
  const draftId = draft.item.id
  await service.drafts.update(account.id, draftId, { title, body, addHookId: hook.item.id })
  for (const state of ['outline', 'draft', 'ready']) await service.drafts.advance(account.id, draftId, state)
  return { store, service, accountId: account.id, draftId, close: () => backend.close() }
}

describe('the pre-publish word list', () => {
  it('catches a guarantee', () => {
    const hits = checkSensitive('保证让你省下一半时间')
    assert.ok(hits.some((hit) => hit.word === '保证'))
  })

  it('catches an absolute claim', () => {
    const hits = checkSensitive('这是全网最好的表格工具')
    assert.ok(hits.length >= 1)
  })

  it('passes clean copy', () => {
    assert.deepEqual(checkSensitive('每周一早上把三个系统的数据粘进表里，我改成跑一次两分钟'), [])
  })

  it('reports the same word once even when it appears twice', () => {
    const hits = checkSensitive('保证保证')
    assert.equal(hits.filter((hit) => hit.word === '保证').length, 1)
  })

  it('accepts an extra dictionary', () => {
    const hits = checkSensitive('这个品牌名不能出现', { extra: ['品牌名'] })
    assert.ok(hits.some((hit) => hit.category === 'custom'))
  })
})

describe('tag tiers', () => {
  it('needs all three tiers', () => {
    assert.equal(validateTags({ topic: '效率' }).ok, false)
    assert.equal(validateTags({ topic: '效率', problem: '周报怎么自动汇总', audience: '行政' }).ok, true)
  })

  it('refuses an empty tag set', () => {
    assert.equal(validateTags(null).ok, false)
  })
})

describe('funnel arithmetic', () => {
  it('computes the three ratios', () => {
    const funnel = funnelOf({ exposure: 1000, clicks: 100, completions: 40, interactions: 8 })
    assert.equal(funnel.ctr, 0.1)
    assert.equal(funnel.completion, 0.4)
    assert.equal(funnel.engagement, 0.2)
  })

  it('returns zero rather than NaN for a half-filled record', () => {
    assert.deepEqual(funnelOf({ exposure: 0, clicks: 0, completions: 0, interactions: 0 }), {
      ctr: 0, completion: 0, engagement: 0,
    })
  })
})

describe('service · the gate', () => {
  it('blocks publishing when the copy trips the word list', async () => {
    const h = await harness('p-block', { title: '保证让你月入过万' })
    const scheduled = await h.service.publishes.schedule(h.accountId, h.draftId, '2026-12-10')
    assert.equal(scheduled.ok, true)
    const publishId = scheduled.item.id
    await h.service.publishes.setPlan(h.accountId, publishId, {
      tags: { topic: '效率', problem: '周报怎么自动汇总', audience: '行政' },
    })

    const result = await h.service.publishes.publish(h.accountId, publishId, { url: 'https://x/1' })
    assert.equal(result.ok, false)
    assert.equal(result.blocked, true)
    assert.ok(result.hits.length > 0)
    // The draft must not have moved.
    assert.notEqual(h.store.get('drafts', h.draftId).status, 'published')
    await h.close()
  })

  it('refuses to publish without the three tag tiers', async () => {
    const h = await harness('p-notags')
    const scheduled = await h.service.publishes.schedule(h.accountId, h.draftId, '2026-12-10')
    const result = await h.service.publishes.publish(h.accountId, scheduled.item.id)
    assert.equal(result.ok, false)
    await h.close()
  })

  it('publishes clean copy and moves the draft and the topic to 已发', async () => {
    const h = await harness('p-ok')
    const scheduled = await h.service.publishes.schedule(h.accountId, h.draftId, '2026-12-10')
    await h.service.publishes.setPlan(h.accountId, scheduled.item.id, {
      tags: { topic: '效率', problem: '周报怎么自动汇总', audience: '行政' },
    })
    const result = await h.service.publishes.publish(h.accountId, scheduled.item.id, { url: 'https://x/1' })
    assert.equal(result.ok, true)
    assert.equal(h.store.get('drafts', h.draftId).status, 'published')
    await h.close()
  })
})

describe('service · scheduling', () => {
  it('walks a draft to 待发 and records the day', async () => {
    const h = await harness('p-schedule')
    const scheduled = await h.service.publishes.schedule(h.accountId, h.draftId, '2026-12-10')
    assert.equal(scheduled.ok, true)
    assert.equal(h.store.get('drafts', h.draftId).status, 'ready')
    assert.equal(scheduled.item.scheduledAt, '2026-12-10')
    await h.close()
  })

  it('moves an existing schedule instead of creating a second record', async () => {
    const h = await harness('p-move')
    const first = await h.service.publishes.schedule(h.accountId, h.draftId, '2026-12-10')
    const moved = await h.service.publishes.schedule(h.accountId, h.draftId, '2026-12-12')
    assert.equal(moved.existing, true)
    assert.equal(moved.item.id, first.item.id)
    assert.equal(h.store.rows('publishes').length, 1)
    await h.close()
  })

  it('refuses a malformed date', async () => {
    const h = await harness('p-baddate')
    assert.equal((await h.service.publishes.schedule(h.accountId, h.draftId, '12月10日')).ok, false)
    await h.close()
  })

  it('renders a week with all seven days and the ready queue', async () => {
    const h = await harness('p-week')
    const week = h.service.publishes.week(h.accountId, '2026-12-07')
    assert.equal(week.ok, true)
    assert.equal(week.days.length, 7)
    assert.equal(week.days[0], '2026-12-07')
    assert.equal(week.days[6], '2026-12-13')
    assert.equal(week.ready.length, 1, 'the un-scheduled ready draft should queue up')
    await h.close()
  })
})

describe('service · metrics', () => {
  it('records both rounds', async () => {
    const h = await harness('p-metrics')
    const scheduled = await h.service.publishes.schedule(h.accountId, h.draftId, '2026-12-10')
    const publishId = scheduled.item.id
    await h.service.publishes.setMetrics(h.accountId, publishId, {
      round: 'firstHour', metrics: { exposure: 1000, clicks: 100, completions: 40, interactions: 8 },
    })
    const done = await h.service.publishes.setMetrics(h.accountId, publishId, {
      round: 'day24', metrics: { exposure: 5000, clicks: 400, completions: 180, interactions: 30 },
    })
    assert.equal(done.ok, true)
    assert.ok(Math.abs(done.item.funnel.ctr - 0.08) < 1e-9)
    await h.close()
  })

  it('refuses a record whose funnel cannot exist', async () => {
    const h = await harness('p-badmetrics')
    const scheduled = await h.service.publishes.schedule(h.accountId, h.draftId, '2026-12-10')
    const publishId = scheduled.item.id
    const tooMany = await h.service.publishes.setMetrics(h.accountId, publishId, {
      round: 'day24', metrics: { exposure: 10, clicks: 50, completions: 1, interactions: 1 },
    })
    assert.equal(tooMany.ok, false)
    const negative = await h.service.publishes.setMetrics(h.accountId, publishId, {
      round: 'day24', metrics: { exposure: -1, clicks: 0, completions: 0, interactions: 0 },
    })
    assert.equal(negative.ok, false)
    await h.close()
  })

  it('records a comment against the post', async () => {
    const h = await harness('p-comment')
    const scheduled = await h.service.publishes.schedule(h.accountId, h.draftId, '2026-12-10')
    const added = await h.service.publishes.addComment(h.accountId, scheduled.item.id, {
      text: '请问这个脚本要装什么', kind: '追问细节',
    })
    assert.equal(added.ok, true)
    assert.equal(added.item.comments.length, 1)
    await h.close()
  })
})

describe('service · deleting a publish record', () => {
  it('removes the record and says whether an attribution went with it', async () => {
    const h = await harness('p-del')
    const scheduled = await h.service.publishes.schedule(h.accountId, h.draftId, '2026-12-10')
    const removed = await h.service.publishes.remove(h.accountId, scheduled.item.id)
    assert.equal(removed.ok, true)
    assert.equal(removed.attributionRemoved, false)
    assert.equal(h.store.rows('publishes').length, 0)
    await h.close()
  })
})