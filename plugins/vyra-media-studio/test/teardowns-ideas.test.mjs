/**
 * Slice 3 and 4 tests: the teardown's five layers, the structure model it
 * yields, and the topic checks that keep an empty shell out of the pool.
 *
 * These are the rules that make the studio's promise keepable: a teardown says
 * exactly what is missing, a topic says exactly which box is wrong, and one
 * teardown can seed several topics without each of them starting blank.
 *
 * @module dsh-vyra-media-studio/test/teardowns-ideas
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
  buildBrief, buildStructureModel, layerStatus, missingLayers, opinionPhrase,
} from '../lib/teardowns.js'
import { nextIdeaNo, validateIdea } from '../lib/ideas.js'

let root
before(() => { root = mkdtempSync(join(tmpdir(), 'ms-tear-')) })
after(() => {
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  } catch {
    // Windows may hold the WAL file briefly.
  }
})

/** A harness with one account and one audience. */
async function harness(name) {
  const backend = createSqliteBackend({ file: join(root, `${name}.db`) })
  const store = await openStore(await backend.kv.open(descriptor))
  const service = createService(store)
  const { account } = await service.saveAccount({
    name: '号', who: '行政岗', situation: '周一', step: '把表跑通', redLines: ['不写夸大承诺'],
  })
  const persona = await service.saveAsset('persona', {
    accountId: account.id, name: '报表岗行政', role: '行政', situation: '每周一交周报',
  })
  return { store, service, accountId: account.id, personaId: persona.item.id, close: () => backend.close() }
}

/** A teardown whose five layers are full. */
const FULL = {
  audience: { sentence: '写给每周一交报表的行政岗，他要解决数据要一条条粘', raw: '「周报怎么自动汇总」' },
  hook: {
    cover: '周报我做了个东西', title: '两小时的表格活，现在五分钟',
    first: '每周一早上第一件事，是把数据一条条粘进表格。',
    gapSize: 'right', real: 'real', reasoning: '缺口指向一件具体的物',
  },
  structure: {
    rows: [
      { from: '', to: '处境：周一早上粘数据' },
      { from: '那怎么办', to: '跑一次两分钟' },
      { from: '它怎么用', to: '三步操作' },
    ],
    sentence: '三段都在还上一段欠下的东西',
  },
  action: {
    takeaway: '一张五步检查清单', next: '把你这周的表格按顺序排一遍',
    credibility: 'authority', sentence: '给得出具体的物',
  },
  distribution: {
    contentTag: '自动化处理表格', accountTag: '办公效率方向',
    signal: 'completion', evidence: '评论区在追问细节', sentence: '靠完读率过关',
  },
}

describe('teardown completeness', () => {
  it('lists every empty field of a blank teardown', () => {
    const missing = missingLayers({
      audience: {}, hook: {}, structure: { rows: [] }, action: {}, distribution: {},
    })
    assert.ok(missing.length >= 10)
    assert.ok(missing.some((entry) => entry.layer === 'audience' && entry.field === 'raw'))
  })

  it('reports nothing missing for a full teardown', () => {
    assert.deepEqual(missingLayers(FULL), [])
  })

  it('needs at least two structure rows', () => {
    const missing = missingLayers({
      ...FULL, structure: { rows: [{ from: '', to: '处境' }], sentence: '只有一段' },
    })
    assert.ok(missing.some((entry) => entry.layer === 'structure' && entry.field === 'rows'))
  })

  it('says which layers are complete', () => {
    const status = layerStatus(FULL)
    assert.equal(status.audience.complete, true)
    assert.equal(status.hook.complete, true)
  })
})

describe('structure model', () => {
  it('builds a skeleton from the paragraph moves', () => {
    const model = buildStructureModel({ layers: FULL })
    assert.equal(model.skeleton[0], '处境')
    assert.ok(model.skeleton.length >= 3)
    assert.equal(model.offer, '一张五步检查清单')
    assert.equal(model.gapType, '缺口牵引')
  })

  it('calls a fake gap what it is', () => {
    const model = buildStructureModel({ layers: { ...FULL, hook: { ...FULL.hook, real: 'fake' } } })
    assert.equal(model.gapType, '强行吊着')
  })

  it('builds a three-line brief', () => {
    const brief = buildBrief({ layers: FULL })
    assert.ok(brief.what && brief.reusable && brief.next)
  })
})

describe('opinion detection', () => {
  it('spots a review instead of an observation', () => {
    assert.equal(opinionPhrase('这篇写得好，很有共鸣'), '写得好')
    assert.equal(opinionPhrase('它用处境开头，第三段给出清单'), null)
  })
})

describe('topic checks', () => {
  const base = { personaId: 'p1', audience: '每周一交报表的行政岗', problem: '三个后台的数据要一条条粘' }

  it('refuses a topic with no audience chosen', () => {
    const check = validateIdea({ ...base, personaId: '' })
    assert.equal(check.ok, false)
    assert.ok(check.errors.persona)
  })

  it('refuses a vague audience', () => {
    const check = validateIdea({ ...base, audience: '职场人' })
    assert.equal(check.ok, false)
    assert.match(check.errors.audience, /换谁都能套/)
  })

  it('refuses an empty problem phrase', () => {
    const check = validateIdea({ ...base, problem: '效率低' })
    assert.equal(check.ok, false)
    assert.match(check.errors.problem, /不是一件事/)
  })

  it('refuses a topic with no angle at all', () => {
    assert.equal(validateIdea({ ...base, angle: '', angleId: null }).ok, false)
  })

  it('accepts a complete topic', () => {
    assert.equal(validateIdea({ ...base, angle: '手做一遍 vs 脚本跑一遍' }).ok, true)
  })

  it('numbers topics without reusing a hole', () => {
    assert.equal(nextIdeaNo([{ no: 1 }, { no: 5 }, { no: 3 }]), 6)
    assert.equal(nextIdeaNo([]), 1)
  })
})

describe('service · teardowns', () => {
  it('creates one from a lead and marks the lead torn', async () => {
    const h = await harness('t-create')
    const lead = await h.service.discoveries.upsert(h.accountId, { title: '一条爆款', url: 'https://x/1' })
    const created = await h.service.teardowns.create(h.accountId, { discoveryId: lead.item.id })
    assert.equal(created.ok, true)
    assert.equal(h.store.get('discoveries', lead.item.id).status, 'torn')
    await h.close()
  })

  it('opens the existing teardown instead of making a second one for one lead', async () => {
    const h = await harness('t-existing')
    const lead = await h.service.discoveries.upsert(h.accountId, { title: '一条爆款', url: 'https://x/1' })
    const first = await h.service.teardowns.create(h.accountId, { discoveryId: lead.item.id })
    const again = await h.service.teardowns.create(h.accountId, { discoveryId: lead.item.id })
    assert.equal(again.existing, true)
    assert.equal(again.item.id, first.item.id)
    await h.close()
  })

  it('saves one layer at a time', async () => {
    const h = await harness('t-layer')
    const created = await h.service.teardowns.create(h.accountId, { title: '甲' })
    const saved = await h.service.teardowns.saveLayer(h.accountId, created.item.id, 'audience', {
      sentence: '写给行政', raw: '「周报怎么汇总」',
    })
    assert.equal(saved.ok, true)
    assert.equal(saved.item.layers.audience.raw, '「周报怎么汇总」')
    // Other layers stay untouched.
    assert.equal(saved.item.layers.hook.cover, '')
    await h.close()
  })

  it('refuses to complete a partial teardown and says what is missing', async () => {
    const h = await harness('t-partial')
    const created = await h.service.teardowns.create(h.accountId, { title: '甲' })
    const result = await h.service.teardowns.complete(h.accountId, created.item.id)
    assert.equal(result.ok, false)
    assert.equal(result.blocked, true)
    assert.ok(result.missing.length > 0)
    assert.equal(h.store.get('teardowns', created.item.id).completedAt, null)
    await h.close()
  })

  it('completes a full teardown and yields a structure model', async () => {
    const h = await harness('t-full')
    const created = await h.service.teardowns.create(h.accountId, { title: '甲' })
    for (const layer of ['audience', 'hook', 'structure', 'action', 'distribution']) {
      await h.service.teardowns.saveLayer(h.accountId, created.item.id, layer, FULL[layer])
    }
    const done = await h.service.teardowns.complete(h.accountId, created.item.id)
    assert.equal(done.ok, true)
    assert.ok(done.item.structureModel?.skeleton.length)
    assert.ok(done.item.brief)
    await h.close()
  })

  it('tells the caller which topics cited the teardown before deleting it', async () => {
    const h = await harness('t-delete')
    const created = await h.service.teardowns.create(h.accountId, { title: '甲' })
    for (const layer of ['audience', 'hook', 'structure', 'action', 'distribution']) {
      await h.service.teardowns.saveLayer(h.accountId, created.item.id, layer, FULL[layer])
    }
    await h.service.teardowns.complete(h.accountId, created.item.id)
    const idea = await h.service.ideas.create(h.accountId, {
      personaId: h.personaId, audience: '每周一交报表的行政岗', problem: '数据要一条条粘',
      angle: '手做 vs 脚本', source: { kind: 'teardown', ref: created.item.id },
    })
    assert.equal(idea.ok, true)

    const removed = await h.service.teardowns.remove(h.accountId, created.item.id)
    assert.equal(removed.cited.length, 1)
    assert.equal(removed.cited[0].id, idea.item.id)
    // The topic survives and now points at nothing, visibly.
    assert.equal(h.service.ideas.list(h.accountId).items[0].dangling, true)
    await h.close()
  })
})

describe('service · topics from a teardown', () => {
  async function fullTeardown(h) {
    const created = await h.service.teardowns.create(h.accountId, { title: '甲' })
    for (const layer of ['audience', 'hook', 'structure', 'action', 'distribution']) {
      await h.service.teardowns.saveLayer(h.accountId, created.item.id, layer, FULL[layer])
    }
    await h.service.teardowns.complete(h.accountId, created.item.id)
    return created.item.id
  }

  it('creates one topic per audience, all citing the same structure model', async () => {
    const h = await harness('i-split')
    const second = await h.service.saveAsset('persona', {
      accountId: h.accountId, name: '产品助理', role: '产品', situation: '访谈记录要整理',
    })
    const teardownId = await fullTeardown(h)
    const split = await h.service.ideas.splitFromTeardown(h.accountId, teardownId, [h.personaId, second.item.id])
    assert.equal(split.ok, true)
    assert.equal(split.items.length, 2)
    assert.equal(split.items[0].structureRef, split.items[1].structureRef)
    assert.deepEqual(split.items.map((item) => item.no), [1, 2])
    await h.close()
  })

  it('refuses to split a teardown that has no structure model yet', async () => {
    const h = await harness('i-nomodel')
    const created = await h.service.teardowns.create(h.accountId, { title: '甲' })
    const split = await h.service.ideas.splitFromTeardown(h.accountId, created.item.id, [h.personaId])
    assert.equal(split.ok, false)
    assert.match(split.errors.join(' '), /拆解做完/)
    await h.close()
  })

  it('refuses to split onto no audience', async () => {
    const h = await harness('i-noaud')
    const teardownId = await fullTeardown(h)
    assert.equal((await h.service.ideas.splitFromTeardown(h.accountId, teardownId, [])).ok, false)
    await h.close()
  })
})

describe('service · the topic pool', () => {
  it('refuses a shell and names the field', async () => {
    const h = await harness('p-shell')
    const result = await h.service.ideas.create(h.accountId, {
      personaId: h.personaId, audience: '职场人', problem: '效率低', angle: 'x',
    })
    assert.equal(result.ok, false)
    assert.ok(result.fields.audience)
    assert.ok(result.fields.problem)
    await h.close()
  })

  it('filters by state, audience and free text', async () => {
    const h = await harness('p-filter')
    await h.service.ideas.create(h.accountId, {
      personaId: h.personaId, audience: '每周一交报表的行政岗', problem: '数据要一条条粘', angle: '演示',
    })
    await h.service.ideas.create(h.accountId, {
      personaId: h.personaId, audience: '每周一交报表的行政岗', problem: '格式每次都要手调', angle: '对比',
    })
    assert.equal(h.service.ideas.list(h.accountId).items.length, 2)
    assert.equal(h.service.ideas.list(h.accountId, { search: '手调' }).items.length, 1)
    assert.equal(h.service.ideas.list(h.accountId, { status: 'published' }).items.length, 0)
    await h.close()
  })

  it('moves several topics to one state at once', async () => {
    const h = await harness('p-bulk')
    const a = await h.service.ideas.create(h.accountId, {
      personaId: h.personaId, audience: '每周一交报表的行政岗', problem: '数据要一条条粘', angle: '演示',
    })
    const b = await h.service.ideas.create(h.accountId, {
      personaId: h.personaId, audience: '每周一交报表的行政岗', problem: '格式每次都要手调', angle: '对比',
    })
    const moved = await h.service.ideas.setStatusMany(h.accountId, [a.item.id, b.item.id], 'writing')
    assert.equal(moved.ok, true)
    assert.equal(h.service.ideas.list(h.accountId, { status: 'writing' }).items.length, 2)
    await h.close()
  })

  it('deletes topics together with the drafts that hang off them', async () => {
    const h = await harness('p-remove')
    const created = await h.service.ideas.create(h.accountId, {
      personaId: h.personaId, audience: '每周一交报表的行政岗', problem: '数据要一条条粘', angle: '演示',
    })
    const removed = await h.service.ideas.removeMany(h.accountId, [created.item.id])
    assert.equal(removed.ok, true)
    assert.equal(h.service.ideas.list(h.accountId).items.length, 0)
    await h.close()
  })

  it('shifts priority and reports the before and after', async () => {
    const h = await harness('p-priority')
    const created = await h.service.ideas.create(h.accountId, {
      personaId: h.personaId, audience: '每周一交报表的行政岗', problem: '数据要一条条粘', angle: '演示',
    })
    const shifted = await h.service.ideas.shiftPriority(h.accountId, created.item.id, 2)
    assert.equal(shifted.before, 0)
    assert.equal(shifted.after, 2)
    await h.close()
  })
})