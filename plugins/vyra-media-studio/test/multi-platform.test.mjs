/**
 * One draft, two platforms.
 *
 * A package is per platform, but a publish record used to be per draft, and
 * `schedule` reused whatever row it found. Registering the second platform
 * therefore took over the first platform's record: same id, new url, and the
 * original numbers gone. That is silent data loss, so it gets its own case.
 *
 * @module dsh-vyra-media-studio/test/multi-platform
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { createSqliteBackend } from '../lib/backend/sqlite.js'
import { descriptor, openStore } from '../lib/store.js'
import { createService } from '../lib/service.js'
import { attachPipeline } from '../lib/pipeline.js'

let root
before(() => { root = mkdtempSync(join(tmpdir(), 'ms-multi-')) })
after(() => {
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  } catch {
    // Windows can hold the WAL file briefly.
  }
})

/** A service with one account and one draft that is ready to package. */
async function ready(name) {
  const backend = createSqliteBackend({ file: join(root, `${name}.db`) })
  const store = await openStore(await backend.kv.open(descriptor))
  const service = createService(store)
  Object.assign(service, attachPipeline(store, service))
  const { account } = await service.saveAccount({
    name: '号', who: '行政岗', situation: '周一交报表', step: '合并后台', redLines: ['不夸大'],
  })
  const persona = await service.saveAsset('persona', { accountId: account.id, name: '行政岗', role: '行政' })
  const idea = await service.ideas.create(account.id, {
    personaId: (persona.item ?? persona).id,
    audience: '每周一交报表的行政岗',
    problem: '三个后台要一条条粘',
    angle: '演示',
  })
  const draft = await service.drafts.createFromIdea(account.id, (idea.item ?? idea).id)
  const draftId = (draft.item ?? draft).id
  const hook = await service.saveAsset('hook', {
    accountId: account.id, text: '两小时的表现在五分钟', attention: 'gap',
  })
  await service.drafts.update(account.id, draftId, {
    addHookId: (hook.item ?? hook).id, title: '两小时的表现在五分钟', body: '正文写完',
  })
  for (const to of ['outline', 'draft', 'ready']) await service.drafts.advance(account.id, draftId, to)
  return { service, store, accountId: account.id, draftId, close: () => backend.close() }
}

describe('one draft, several platforms', () => {
  it('keeps a separate publish record for each platform', async () => {
    const h = await ready('multi')
    const pkgA = await h.service.packages.build({ draftId: h.draftId, platform: '小红书' })
    const pkgB = await h.service.packages.build({ draftId: h.draftId, platform: '抖音' })

    const first = await h.service.packages.publish(pkgA.item.id)
    assert.equal(first.ok, true, JSON.stringify(first.errors))

    const second = await h.service.packages.publish(pkgB.item.id, { url: 'https://douyin.example/1' })
    assert.equal(second.ok, true, JSON.stringify(second.errors))

    assert.notEqual(second.publishId, first.publishId, 'the second platform gets its own record')
    assert.equal(h.store.rows('publishes').length, 2)

    // The first record must still describe the first platform.
    const keptA = h.store.get('publishes', first.publishId)
    assert.equal(keptA.url, '', 'the first platform url was not replaced by the second')
    assert.ok(keptA.publishedAt, 'the first platform still counts as published')
    assert.equal(h.store.get('publishes', second.publishId).url, 'https://douyin.example/1')
    await h.close()
  })

  it('does not let a rebuild of the same package reset what was already recorded', async () => {
    const h = await ready('multi-rebuild')
    const built = await h.service.packages.build({ draftId: h.draftId, platform: '小红书' })
    const published = await h.service.packages.publish(built.item.id)
    assert.equal(published.ok, true)

    // Registering the same package again is refused rather than forking.
    const twice = await h.service.packages.publish(built.item.id)
    assert.equal(twice.ok, false)
    assert.equal(h.service.publishes.list(h.accountId).items.length, 1)
    await h.close()
  })
})
