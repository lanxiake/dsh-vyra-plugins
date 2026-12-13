/**
 * Tests for the account, asset, and reference rules of slice 1.
 *
 * Every case is one of the product's stated rules: a vague audience is refused,
 * a pillar without an audience is refused, a hook longer than 25 characters is
 * refused, and deleting a source leaves the reference visible instead of
 * rewriting it away.
 *
 * @module dsh-vyra-media-studio/test/account-rules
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
  HOOK_MAX_LENGTH, validateAngle, validateHook, validatePersona, validatePillars,
  validatePositioning, validateRedLines, vagueAudienceReason, vagueProblemReason,
} from '../lib/rules/account.js'
import { isDangling, referencesTo } from '../lib/rules/references.js'

let root
before(() => { root = mkdtempSync(join(tmpdir(), 'ms-rules-')) })
after(() => {
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  } catch {
    // Windows may still hold the WAL file; the OS clears the temp dir.
  }
})

/** A store plus service over a fresh database. */
async function harness(name) {
  const backend = createSqliteBackend({ file: join(root, `${name}.db`) })
  const unit = await backend.kv.open(descriptor)
  const store = await openStore(unit)
  return { backend, store, service: createService(store), close: () => backend.close() }
}

describe('positioning rules', () => {
  it('refuses a sentence with a missing part and names that part', () => {
    const result = validatePositioning({ who: '行政岗', situation: '', step: '把表跑通' })
    assert.equal(result.ok, false)
    assert.deepEqual(Object.keys(result.errors), ['situation'])
  })

  it('accepts a sentence with all three parts', () => {
    const result = validatePositioning({ who: '行政岗', situation: '周一要交报表', step: '把表跑通' })
    assert.equal(result.ok, true)
  })
})

describe('audience and problem wording', () => {
  it('refuses a generalisation that fits any audience', () => {
    assert.match(vagueAudienceReason('职场人'), /换谁都能套/)
    assert.match(vagueAudienceReason('所有人'), /换谁都能套/)
  })

  it('refuses an audience shorter than six characters', () => {
    assert.match(vagueAudienceReason('行政'), /至少 6 个字/)
  })

  it('accepts a specific audience', () => {
    assert.equal(vagueAudienceReason('每周一早上要交报表的行政'), null)
  })

  it('refuses an empty problem phrase', () => {
    assert.match(vagueProblemReason('效率低'), /不是一件事/)
    assert.match(vagueProblemReason('很难'), /不是一件事/)
  })

  it('accepts a concrete problem', () => {
    assert.equal(vagueProblemReason('三个后台的数据要一条条粘进表里'), null)
  })
})

describe('pillar rules', () => {
  it('refuses a pillar with no audience, so it cannot become a column heading', () => {
    const result = validatePillars([{ name: '效率提升', personaIds: [] }], new Set())
    assert.equal(result.ok, false)
    assert.match(result.errors.join(' '), /退化成栏目名/)
  })

  it('refuses a pillar pointing at an audience that does not exist', () => {
    const result = validatePillars([{ name: '效率提升', personaIds: ['missing'] }], new Set())
    assert.equal(result.ok, false)
    assert.match(result.errors.join(' '), /不存在的受众/)
  })

  it('accepts a pillar with a known audience', () => {
    const result = validatePillars([{ name: '效率提升', personaIds: ['pe1'] }], new Set(['pe1']))
    assert.equal(result.ok, true)
  })
})

describe('red lines', () => {
  it('refuses an account with none', () => {
    assert.equal(validateRedLines([]).ok, false)
  })

  it('ignores blank entries', () => {
    assert.equal(validateRedLines(['  ', '不写夸大承诺']).ok, true)
  })
})

describe('asset validation', () => {
  it('needs a name and a role for an audience', () => {
    assert.equal(validatePersona({ name: '', role: '行政' }).ok, false)
    assert.equal(validatePersona({ name: '报表岗行政', role: '' }).ok, false)
    assert.equal(validatePersona({ name: '报表岗行政', role: '行政' }).ok, true)
  })

  it('needs a known type for an angle', () => {
    assert.equal(validateAngle({ name: '处境开场', type: 'nope' }).ok, false)
    assert.equal(validateAngle({ name: '处境开场', type: 'scene' }).ok, true)
  })

  it(`refuses a hook longer than ${HOOK_MAX_LENGTH} characters`, () => {
    const long = '一'.repeat(HOOK_MAX_LENGTH + 1)
    const result = validateHook({ text: long, attention: 'gap' })
    assert.equal(result.ok, false)
    assert.match(result.errors.text, /超过/)
  })

  it('accepts a hook at exactly the limit', () => {
    assert.equal(validateHook({ text: '一'.repeat(HOOK_MAX_LENGTH), attention: 'gap' }).ok, true)
  })

  it('needs something for the hook to bet on', () => {
    assert.equal(validateHook({ text: '两小时的表现在五分钟', attention: 'nonsense' }).ok, false)
  })
})

describe('service · accounts', () => {
  it('creates an account and makes it active', async () => {
    const h = await harness('acct')
    const result = await h.service.saveAccount({
      name: '我的号', who: '行政岗', situation: '周一要交报表', step: '把表跑通', redLines: ['不写夸大承诺'],
    })
    assert.equal(result.ok, true)
    assert.equal(h.service.activeAccountId(), result.account.id)
    assert.equal(h.store.rows('accounts').length, 1)
    await h.close()
  })

  it('refuses an account whose positioning is incomplete', async () => {
    const h = await harness('acct-bad')
    const result = await h.service.saveAccount({ name: '号', who: '', situation: '处境', step: '步骤', redLines: ['红线'] })
    assert.equal(result.ok, false)
    assert.match(result.errors.join(' '), /who/)
    assert.equal(h.store.rows('accounts').length, 0)
    await h.close()
  })

  it('refuses an account with no red line', async () => {
    const h = await harness('acct-red')
    const result = await h.service.saveAccount({ name: '号', who: 'a', situation: 'b', step: 'c', redLines: [] })
    assert.equal(result.ok, false)
    await h.close()
  })

  it('refuses a pillar that names no audience', async () => {
    const h = await harness('acct-pillar')
    const result = await h.service.saveAccount({
      name: '号', who: '行政岗', situation: '周一', step: '把表跑通', redLines: ['不写夸大承诺'],
      pillars: [{ name: '效率', personaIds: [] }],
    })
    assert.equal(result.ok, false)
    assert.match(result.errors.join(' '), /受众/)
    await h.close()
  })

  it('keeps data across a close and reopen', async () => {
    const file = join(root, 'persist.db')
    const first = createSqliteBackend({ file })
    const storeA = await openStore(await first.kv.open(descriptor))
    const serviceA = createService(storeA)
    const created = await serviceA.saveAccount({
      name: '号', who: '行政岗', situation: '周一', step: '把表跑通', redLines: ['不写夸大承诺'],
    })
    await storeA.close()
    await first.close()

    const second = createSqliteBackend({ file })
    const storeB = await openStore(await second.kv.open(descriptor))
    assert.equal(storeB.rows('accounts').length, 1)
    assert.equal(storeB.get('accounts', created.account.id).name, '号')
    await storeB.close()
    await second.close()
  })

  it('adds and removes a fact by hand', async () => {
    const h = await harness('fact')
    const { account } = await h.service.saveAccount({ name: '号', who: 'a', situation: 'b', step: 'c', redLines: ['不写夸大承诺'] })
    const added = await h.service.addFact(account.id, '处境开头完读率更高')
    assert.equal(added.ok, true)
    assert.equal(added.account.facts.length, 1)
    const removed = await h.service.removeFact(account.id, added.account.facts[0].id)
    assert.equal(removed.account.facts.length, 0)
    await h.close()
  })

  it('refuses a fact that says nothing', async () => {
    const h = await harness('fact-bad')
    const { account } = await h.service.saveAccount({ name: '号', who: 'a', situation: 'b', step: 'c', redLines: ['x'] })
    assert.equal((await h.service.addFact(account.id, '嗯')).ok, false)
    await h.close()
  })
})

describe('service · assets', () => {
  it('creates all four kinds and lists them per account', async () => {
    const h = await harness('assets')
    const { account } = await h.service.saveAccount({ name: '号', who: 'a', situation: 'b', step: 'c', redLines: ['x'] })
    const accountId = account.id

    const persona = await h.service.saveAsset('persona', { accountId, name: '报表岗行政', role: '行政' })
    assert.equal(persona.ok, true)
    assert.equal((await h.service.saveAsset('angle', { accountId, name: '处境开场', type: 'scene' })).ok, true)
    assert.equal((await h.service.saveAsset('hook', { accountId, text: '两小时的表现在五分钟', attention: 'gap' })).ok, true)
    assert.equal((await h.service.saveAsset('series', { accountId, name: '表格自动化' })).ok, true)

    assert.equal(h.service.listAssets('persona', accountId).items.length, 1)
    assert.equal(h.service.listAssets('series', accountId).items.length, 1)
    await h.close()
  })

  it('refuses an asset with no account', async () => {
    const h = await harness('assets-noacct')
    const result = await h.service.saveAsset('persona', { accountId: 'nope', name: 'x', role: 'y' })
    assert.equal(result.ok, false)
    await h.close()
  })

  it('splits a comma-separated list of original words', async () => {
    const h = await harness('asset-words')
    const { account } = await h.service.saveAccount({ name: '号', who: 'a', situation: 'b', step: 'c', redLines: ['x'] })
    const saved = await h.service.saveAsset('persona', {
      accountId: account.id, name: '行政', role: '行政', words: '周报怎么自动汇总，表太费时间',
    })
    assert.deepEqual(saved.item.words, ['周报怎么自动汇总', '表太费时间'])
    await h.close()
  })

  it('updates an existing asset in place', async () => {
    const h = await harness('asset-update')
    const { account } = await h.service.saveAccount({ name: '号', who: 'a', situation: 'b', step: 'c', redLines: ['x'] })
    const created = await h.service.saveAsset('series', { accountId: account.id, name: '原名' })
    const updated = await h.service.saveAsset('series', { accountId: account.id, id: created.item.id, name: '新名' })
    assert.equal(updated.item.name, '新名')
    assert.equal(updated.item.createdAt, created.item.createdAt)
    assert.equal(h.service.listAssets('series', account.id).items.length, 1)
    await h.close()
  })
})

describe('references · a delete says what it affects', () => {
  it('reports nothing when nothing points at the row', async () => {
    const h = await harness('refs-none')
    const { account } = await h.service.saveAccount({ name: '号', who: 'a', situation: 'b', step: 'c', redLines: ['x'] })
    const persona = await h.service.saveAsset('persona', { accountId: account.id, name: '行政', role: '行政' })
    assert.deepEqual(referencesTo(h.store, 'personas', persona.item.id), [])
    await h.close()
  })

  it('reports a topic that cites a teardown, and marks it dangling after the delete', async () => {
    const h = await harness('refs-teardown')
    const { account } = await h.service.saveAccount({ name: '号', who: 'a', situation: 'b', step: 'c', redLines: ['x'] })
    const accountId = account.id
    const teardown = {
      id: h.store.newId(), accountId, title: '周报我做了个东西', createdAt: h.store.now(),
      layers: {
        audience: { sentence: '写给行政', raw: '「周报怎么汇总」' },
        hook: {}, structure: { rows: [] }, action: {}, distribution: {},
      },
    }
    await h.store.put('teardowns', teardown)
    const idea = {
      id: h.store.newId(), accountId, no: 1, problem: '三个后台的数据要粘一次',
      source: { kind: 'teardown', ref: teardown.id }, addedAt: h.store.now(),
    }
    await h.store.put('ideas', idea)

    const refs = referencesTo(h.store, 'teardowns', teardown.id)
    assert.equal(refs.length, 1)
    assert.match(refs[0].label, /选题 #1/)
    assert.equal(isDangling(h.store.get('ideas', idea.id), h.store), false)

    await h.store.remove('teardowns', teardown.id)
    assert.equal(isDangling(h.store.get('ideas', idea.id), h.store), true)
    await h.close()
  })

  it('drops the audience link on topics when that audience is deleted', async () => {
    const h = await harness('refs-persona')
    const { account } = await h.service.saveAccount({ name: '号', who: 'a', situation: 'b', step: 'c', redLines: ['x'] })
    const accountId = account.id
    const persona = await h.service.saveAsset('persona', { accountId, name: '行政', role: '行政' })
    const idea = {
      id: h.store.newId(), accountId, no: 1, personaId: persona.item.id,
      problem: '三个后台的数据要粘一次', source: { kind: 'manual' }, addedAt: h.store.now(),
    }
    await h.store.put('ideas', idea)

    const result = await h.service.deleteAsset('persona', persona.item.id)
    assert.equal(result.ok, true)
    assert.deepEqual(result.usage.ideas, [idea.id])
    assert.equal(h.store.get('ideas', idea.id).personaId, '')
    // The topic itself survives: only the link is gone, and that is visible.
    assert.ok(h.store.get('ideas', idea.id))
    await h.close()
  })

  it('removes a hook id from every draft that used it', async () => {
    const h = await harness('refs-hook')
    const { account } = await h.service.saveAccount({ name: '号', who: 'a', situation: 'b', step: 'c', redLines: ['x'] })
    const accountId = account.id
    const hook = await h.service.saveAsset('hook', { accountId, text: '两小时的表现在五分钟', attention: 'gap' })
    const idea = { id: h.store.newId(), accountId, no: 1, problem: '粘数据', source: { kind: 'manual' }, addedAt: h.store.now() }
    await h.store.put('ideas', idea)
    const draft = {
      id: h.store.newId(), accountId, ideaId: idea.id, title: '稿', hookIds: [hook.item.id], updatedAt: h.store.now(),
    }
    await h.store.put('drafts', draft)

    await h.service.deleteAsset('hook', hook.item.id)
    assert.deepEqual(h.store.get('drafts', draft.id).hookIds, [])
    await h.close()
  })
})

describe('service · state', () => {
  it('reports the counts the shell renders', async () => {
    const h = await harness('state')
    const empty = h.service.state()
    assert.equal(empty.ok, true)
    assert.equal(empty.activeAccountId, null)

    const { account } = await h.service.saveAccount({ name: '号', who: 'a', situation: 'b', step: 'c', redLines: ['x'] })
    await h.service.saveAsset('persona', { accountId: account.id, name: '行政', role: '行政' })
    const filled = h.service.state()
    assert.equal(filled.counts.personas, 1)
    assert.equal(filled.accounts[0].name, '号')
    await h.close()
  })

  it('deletes an account together with everything it owns', async () => {
    const h = await harness('state-del')
    const { account } = await h.service.saveAccount({ name: '号', who: 'a', situation: 'b', step: 'c', redLines: ['x'] })
    await h.service.saveAsset('persona', { accountId: account.id, name: '行政', role: '行政' })
    const result = await h.service.deleteAccount(account.id)
    assert.equal(result.ok, true)
    assert.equal(h.store.rows('accounts').length, 0)
    assert.equal(h.store.rows('personas').length, 0)
    await h.close()
  })
})