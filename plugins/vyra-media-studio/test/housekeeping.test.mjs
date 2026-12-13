/**
 * Slice 8 tests: the bin, the export, and the daily summary.
 *
 * The bin is tested for the two ways it could betray a user — losing the row on
 * the way in, and overwriting a newer row on the way out — and the export for
 * refusing a file it cannot honestly read.
 *
 * @module dsh-vyra-media-studio/test/housekeeping
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { createSqliteBackend } from '../lib/backend/sqlite.js'
import { descriptor, openStore } from '../lib/store.js'
import { createService } from '../lib/service.js'
import { DOMAIN_NAME, DOMAIN_VERSION } from '../lib/domain.js'

let root
before(() => { root = mkdtempSync(join(tmpdir(), 'ms-house-')) })
after(() => {
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  } catch {
    // Windows may hold the WAL file briefly.
  }
})

async function harness(name) {
  const backend = createSqliteBackend({ file: join(root, `${name}.db`) })
  const store = await openStore(await backend.kv.open(descriptor))
  const service = createService(store)
  const { account } = await service.saveAccount({
    name: '号', who: '行政岗', situation: '周一', step: '把表跑通', redLines: ['不写夸大承诺'],
  })
  return { store, service, accountId: account.id, close: () => backend.close() }
}

/** One topic, for the cases that need a row to bin. The audience is reused. */
async function withIdea(h, problem = '三个后台的数据要一条条粘') {
  let personaId = h.personaId
  if (!personaId) {
    const persona = await h.service.saveAsset('persona', { accountId: h.accountId, name: '报表岗行政', role: '行政' })
    personaId = persona.item.id
    h.personaId = personaId
  }
  const idea = await h.service.ideas.create(h.accountId, {
    personaId, audience: '每周一交报表的行政岗', problem, angle: '演示',
  })
  return idea.item
}

describe('the bin', () => {
  it('keeps a copy of what it removes', async () => {
    const h = await harness('bin-in')
    const idea = await withIdea(h)
    const binned = await h.service.house.toTrash(h.accountId, 'idea', idea)
    assert.equal(binned.ok, true)
    assert.equal(h.store.get('ideas', idea.id), undefined)
    assert.equal(h.service.house.listTrash(h.accountId).items.length, 1)
    assert.equal(h.service.house.listTrash(h.accountId).items[0].item.problem, idea.problem)
    await h.close()
  })

  it('puts a row back with its original text', async () => {
    const h = await harness('bin-out')
    const idea = await withIdea(h)
    const binned = await h.service.house.toTrash(h.accountId, 'idea', idea)
    const restored = await h.service.house.restore(h.accountId, binned.item.id)
    assert.equal(restored.ok, true)
    assert.equal(h.store.get('ideas', idea.id).problem, idea.problem)
    assert.equal(h.service.house.listTrash(h.accountId).items.length, 0)
    await h.close()
  })

  it('refuses to overwrite a newer row that reused the id', async () => {
    const h = await harness('bin-conflict')
    const idea = await withIdea(h)
    const binned = await h.service.house.toTrash(h.accountId, 'idea', idea)
    // Something rebuilt a row under the same id.
    await h.store.put('ideas', { ...idea, problem: '后来重建的' })
    const restored = await h.service.house.restore(h.accountId, binned.item.id)
    assert.equal(restored.ok, false)
    assert.equal(h.store.get('ideas', idea.id).problem, '后来重建的')
    await h.close()
  })

  it('purges one entry and empties the bin', async () => {
    const h = await harness('bin-empty')
    const first = await withIdea(h, '第一条：三个后台的数据要一条条粘')
    const second = await withIdea(h, '第二条：格式每次都要手动调一遍')
    const a = await h.service.house.toTrash(h.accountId, 'idea', first)
    await h.service.house.toTrash(h.accountId, 'idea', second)
    await h.service.house.purge(h.accountId, a.item.id)
    assert.equal(h.service.house.listTrash(h.accountId).items.length, 1)
    const emptied = await h.service.house.emptyTrash(h.accountId)
    assert.equal(emptied.removed, 1)
    assert.equal(h.service.house.listTrash(h.accountId).items.length, 0)
    await h.close()
  })

  it('refuses a kind it does not know how to restore', async () => {
    const h = await harness('bin-kind')
    assert.equal((await h.service.house.toTrash(h.accountId, 'account', { id: 'x' })).ok, false)
    await h.close()
  })
})

describe('export and import', () => {
  it('round-trips an account and a topic', async () => {
    const source = await harness('exp-src')
    await withIdea(source)
    const exported = source.service.house.exportAll()
    assert.equal(exported.ok, true)
    assert.equal(exported.document.format, DOMAIN_NAME)
    assert.equal(exported.document.version, DOMAIN_VERSION)
    await source.close()

    const target = await harness('exp-dst')
    const imported = await target.service.house.importAll(exported.document)
    assert.equal(imported.ok, true)
    assert.equal(target.store.rows('accounts').length, 1)
    assert.equal(target.store.rows('ideas').length, 1)
    await target.close()
  })

  it('refuses a file from another product', async () => {
    const h = await harness('exp-foreign')
    const result = await h.service.house.importAll({ format: 'something-else', version: 1, tables: {} })
    assert.equal(result.ok, false)
    await h.close()
  })

  it('refuses a file from a newer version', async () => {
    const h = await harness('exp-newer')
    const result = await h.service.house.importAll({ format: DOMAIN_NAME, version: DOMAIN_VERSION + 1, tables: {} })
    assert.equal(result.ok, false)
    await h.close()
  })

  it('replaces what was there rather than merging', async () => {
    const source = await harness('exp-replace-src')
    await withIdea(source)
    const document = source.service.house.exportAll().document
    await source.close()

    const target = await harness('exp-replace-dst')
    await withIdea(target, '目标里原有的一条')
    assert.equal(target.store.rows('ideas').length, 1)
    await target.service.house.importAll(document)
    assert.equal(target.store.rows('ideas').length, 1)
    assert.equal(target.store.rows('ideas')[0].problem, '三个后台的数据要一条条粘')
    await target.close()
  })
})

describe('today', () => {
  it('points at the highest-priority waiting topic', async () => {
    const h = await harness('today-write')
    const low = await withIdea(h, '低优先级的一条')
    const high = await withIdea(h, '高优先级的一条')
    await h.service.ideas.shiftPriority(h.accountId, high.id, 3)
    const today = h.service.house.today(h.accountId)
    assert.equal(today.ok, true)
    assert.equal(today.write.id, high.id)
    assert.equal(today.steps.idea, 2)
    assert.notEqual(low.id, today.write.id)
    await h.close()
  })

  it('lists the readings still owed', async () => {
    const h = await harness('today-owed')
    const idea = await withIdea(h)
    const draft = await h.service.drafts.createFromIdea(h.accountId, idea.id)
    const hook = await h.service.saveAsset('hook', { accountId: h.accountId, text: '两小时的表现在五分钟', attention: 'gap' })
    await h.service.drafts.update(h.accountId, draft.item.id, { addHookId: hook.item.id })
    for (const state of ['outline', 'draft', 'ready']) await h.service.drafts.advance(h.accountId, draft.item.id, state)
    const scheduled = await h.service.publishes.schedule(h.accountId, draft.item.id, '2026-12-10')
    await h.service.publishes.setPlan(h.accountId, scheduled.item.id, {
      tags: { topic: '效率', problem: '周报怎么汇总', audience: '行政' },
    })
    await h.service.publishes.publish(h.accountId, scheduled.item.id, { url: '' })

    const today = h.service.house.today(h.accountId)
    assert.equal(today.owedReadings.length, 1)
    assert.equal(today.steps.attribution, 1)
    await h.close()
  })

  it('says the account is stale once a week passes without publishing', async () => {
    const h = await harness('today-stale')
    await withIdea(h)
    // No publish has happened at all, but there is work waiting: that is the
    // state a summary must not describe as "fine".
    const today = h.service.house.today(h.accountId)
    assert.equal(today.stale, true)
    await h.close()
  })

  it('refuses an account that does not exist', async () => {
    const h = await harness('today-missing')
    assert.equal(h.service.house.today('nope').ok, false)
    await h.close()
  })
})