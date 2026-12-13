/**
 * Slice 5 tests: the draft state machine, the hook gate, and the media-desk
 * handshake.
 *
 * The handshake cases matter most: handing work to another plugin must degrade
 * into a plain explanation when that plugin is absent, and reading its output
 * must never claim work that did not happen.
 *
 * @module dsh-vyra-media-studio/test/drafts
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { createSqliteBackend } from '../lib/backend/sqlite.js'
import { descriptor, openStore } from '../lib/store.js'
import { createService } from '../lib/service.js'
import { DRAFT_STATES, canTransition, nextState } from '../lib/drafts.js'
import {
  collectFromItem, deskStatus, draftIdFromTags, findItem, linkTag, readDesk, writingPack,
} from '../lib/bridge/media-desk.js'

let root
before(() => { root = mkdtempSync(join(tmpdir(), 'ms-draft-')) })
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
  const persona = await service.saveAsset('persona', {
    accountId: account.id, name: '报表岗行政', role: '行政', situation: '每周一交周报', words: '周报怎么汇总',
  })
  const hook = await service.saveAsset('hook', {
    accountId: account.id, text: '两小时的表现在五分钟', attention: 'gap', supports: '第一段说处境',
  })
  const idea = await service.ideas.create(account.id, {
    personaId: persona.item.id, audience: '每周一交报表的行政岗', problem: '三个后台的数据要一条条粘', angle: '演示',
  })
  return { store, service, accountId: account.id, personaId: persona.item.id, hookId: hook.item.id, ideaId: idea.item.id, close: () => backend.close() }
}

describe('the state machine', () => {
  it('moves one step at a time', () => {
    assert.equal(canTransition('idea', 'outline'), true)
    assert.equal(canTransition('idea', 'draft'), false)
    assert.equal(canTransition('draft', 'published'), false)
  })

  it('does not move backwards', () => {
    assert.equal(canTransition('draft', 'outline'), false)
  })

  it('knows the next state, and stops at the end', () => {
    assert.equal(nextState('idea'), 'outline')
    assert.equal(nextState('published'), null)
    assert.equal(DRAFT_STATES.length, 5)
  })
})

describe('service · drafts', () => {
  it('creates one from a topic and moves the topic to writing', async () => {
    const h = await harness('d-create')
    const created = await h.service.drafts.createFromIdea(h.accountId, h.ideaId)
    assert.equal(created.ok, true)
    assert.equal(h.store.get('ideas', h.ideaId).status, 'writing')
    await h.close()
  })

  it('does not create a second draft for one topic', async () => {
    const h = await harness('d-dedupe')
    const first = await h.service.drafts.createFromIdea(h.accountId, h.ideaId)
    const again = await h.service.drafts.createFromIdea(h.accountId, h.ideaId)
    assert.equal(again.existing, true)
    assert.equal(again.item.id, first.item.id)
    assert.equal(h.store.rows('drafts').length, 1)
    await h.close()
  })

  it('refuses a draft for a topic that does not exist', async () => {
    const h = await harness('d-noidea')
    assert.equal((await h.service.drafts.createFromIdea(h.accountId, 'missing')).ok, false)
    await h.close()
  })

  it('refuses to skip a state', async () => {
    const h = await harness('d-skip')
    const created = await h.service.drafts.createFromIdea(h.accountId, h.ideaId)
    const jumped = await h.service.drafts.advance(h.accountId, created.item.id, 'draft')
    assert.equal(jumped.ok, false)
    assert.match(jumped.errors.join(' '), /逐级/)
    await h.close()
  })

  it('refuses to reach 待发 with no hook', async () => {
    const h = await harness('d-nohook')
    const created = await h.service.drafts.createFromIdea(h.accountId, h.ideaId)
    const id = created.item.id
    await h.service.drafts.advance(h.accountId, id, 'outline')
    await h.service.drafts.advance(h.accountId, id, 'draft')
    const result = await h.service.drafts.advance(h.accountId, id, 'ready')
    assert.equal(result.ok, false)
    assert.match(result.errors.join(' '), /钩子/)
    await h.close()
  })

  it('advances through every state once a hook is attached', async () => {
    const h = await harness('d-walk')
    const created = await h.service.drafts.createFromIdea(h.accountId, h.ideaId)
    const id = created.item.id
    await h.service.drafts.update(h.accountId, id, { addHookId: h.hookId })
    for (const state of ['outline', 'draft', 'ready', 'published']) {
      const step = await h.service.drafts.advance(h.accountId, id, state)
      assert.equal(step.ok, true, `advance to ${state} failed`)
    }
    assert.equal(h.store.get('ideas', h.ideaId).status, 'published')
    await h.close()
  })

  it('attaches and removes a hook by id', async () => {
    const h = await harness('d-hooks')
    const created = await h.service.drafts.createFromIdea(h.accountId, h.ideaId)
    const withHook = await h.service.drafts.update(h.accountId, created.item.id, { addHookId: h.hookId })
    assert.deepEqual(withHook.item.hookIds, [h.hookId])
    const without = await h.service.drafts.update(h.accountId, created.item.id, { removeHookId: h.hookId })
    assert.deepEqual(without.item.hookIds, [])
    await h.close()
  })

  it('returns the topic to the pool when its draft is deleted', async () => {
    const h = await harness('d-remove')
    const created = await h.service.drafts.createFromIdea(h.accountId, h.ideaId)
    await h.service.drafts.remove(h.accountId, created.item.id)
    assert.equal(h.store.get('ideas', h.ideaId).status, 'todo')
    await h.close()
  })
})

describe('the media-desk handshake', () => {
  it('reports the desk as absent instead of failing', () => {
    const status = deskStatus({ home: join(root, 'no-desk-here') })
    assert.equal(status.installed, false)
    assert.match(status.reason, /自媒体工作台/)
  })

  it('reads a desk state and counts what it holds', () => {
    const home = join(root, 'desk-home')
    mkdirSync(join(home, 'media-desk'), { recursive: true })
    writeFileSync(join(home, 'media-desk', 'state.json'), JSON.stringify({
      items: [{ id: 'it_1', tags: ['studio:abc'], title: '甲' }], people: [{ id: 'p' }], angles: [],
    }))
    const status = deskStatus({ home })
    assert.equal(status.installed, true)
    assert.equal(status.items, 1)
    assert.equal(status.people, 1)
  })

  it('reports a broken state file as unreadable, not as empty', () => {
    const home = join(root, 'desk-broken')
    mkdirSync(join(home, 'media-desk'), { recursive: true })
    writeFileSync(join(home, 'media-desk', 'state.json'), '{not json')
    const read = readDesk({ home })
    assert.equal(read.present, true)
    assert.ok(read.error)
    assert.equal(deskStatus({ home }).installed, false)
  })

  it('builds a link tag and reads it back', () => {
    assert.equal(linkTag('abc'), 'studio:abc')
    assert.equal(draftIdFromTags(['x', 'studio:abc', 'y']), 'abc')
    assert.equal(draftIdFromTags(['x']), null)
  })

  it('finds the item by tag, not by title', () => {
    const state = { items: [{ id: '1', title: '改过名', tags: ['studio:abc'] }] }
    assert.equal(findItem(state, 'abc').id, '1')
    assert.equal(findItem(state, 'other'), undefined)
  })

  it('prefers the produced content over the original note', () => {
    const collected = collectFromItem({
      title: '原始标题', body: '原始正文',
      production: { title: '成稿标题', article: '成稿正文', status: 'done' },
    })
    assert.equal(collected.title, '成稿标题')
    assert.equal(collected.body, '成稿正文')
    assert.equal(collected.status, 'done')
  })

  it('falls back to the note when nothing was produced', () => {
    const collected = collectFromItem({ title: '原始标题', body: '原始正文' })
    assert.equal(collected.title, '原始标题')
    assert.equal(collected.body, '原始正文')
  })

  it('writes a brief that carries the decision, not just the title', () => {
    const pack = writingPack({
      account: { redLines: ['不写夸大承诺'] },
      persona: { name: '报表岗行政', role: '行政', situation: '每周一交周报', words: ['周报怎么汇总'] },
      idea: { audience: '每周一交报表的行政岗', problem: '三个后台的数据要一条条粘', angle: '演示' },
      hooks: [{ text: '两小时的表现在五分钟', supports: '第一段说处境' }],
      structureModel: { skeleton: ['处境', '承诺', '三步操作'], offer: '一张检查清单' },
    })
    assert.match(pack, /写给谁/)
    assert.match(pack, /周报怎么汇总/)
    assert.match(pack, /处境 → 承诺 → 三步操作/)
    assert.match(pack, /红线/)
  })
})

describe('service · dispatch and collect', () => {
  it('refuses a dispatch plan with no hook', async () => {
    const h = await harness('h-nohook')
    const created = await h.service.drafts.createFromIdea(h.accountId, h.ideaId)
    const plan = h.service.drafts.dispatchPlan(h.accountId, created.item.id)
    assert.equal(plan.ok, false)
    assert.match(plan.errors.join(' '), /钩子/)
    await h.close()
  })

  it('builds a request carrying the link tag and the brief', async () => {
    const h = await harness('h-plan')
    const created = await h.service.drafts.createFromIdea(h.accountId, h.ideaId)
    await h.service.drafts.update(h.accountId, created.item.id, { addHookId: h.hookId })
    const plan = h.service.drafts.dispatchPlan(h.accountId, created.item.id)
    assert.equal(plan.ok, true)
    assert.equal(plan.link, `studio:${created.item.id}`)
    assert.ok(plan.request.tags.includes(`studio:${created.item.id}`))
    assert.match(plan.request.body, /切入角度/)
    await h.close()
  })

  it('collect explains itself when the desk is not installed', async () => {
    const h = await harness('h-nodesk')
    const created = await h.service.drafts.createFromIdea(h.accountId, h.ideaId)
    // Default home has no media-desk in this sandbox.
    const result = await h.service.drafts.collect(h.accountId, created.item.id)
    assert.equal(result.ok, false)
    assert.ok(result.errors.length > 0)
    await h.close()
  })

  it('collect is idempotent: the same text lands twice unchanged', async () => {
    const home = join(root, 'desk-collect')
    mkdirSync(join(home, 'media-desk'), { recursive: true })
    const h = await harness('h-collect')
    const created = await h.service.drafts.createFromIdea(h.accountId, h.ideaId)
    const draftId = created.item.id
    writeFileSync(join(home, 'media-desk', 'state.json'), JSON.stringify({
      items: [{ id: 'it_1', tags: [`studio:${draftId}`], title: '甲', production: { title: '成稿', article: '成稿正文', status: 'done' } }],
    }))

    const previousHome = process.env.DSH_HOME
    process.env.DSH_HOME = home
    try {
      const first = await h.service.drafts.collect(h.accountId, draftId)
      const second = await h.service.drafts.collect(h.accountId, draftId)
      assert.equal(first.ok, true)
      assert.equal(second.ok, true)
      assert.equal(first.item.body, second.item.body)
      assert.equal(h.store.get('drafts', draftId).title, '成稿')
      assert.equal(h.store.get('drafts', draftId).status, 'draft')
    } finally {
      if (previousHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previousHome
      await h.close()
    }
  })
})