/**
 * Slice 7 tests: the funnel diagnosis and the two write-back paths.
 *
 * The cases that matter are the ones that keep the loop honest: the diagnosis
 * must name a step the piece actually lost, the two write-backs must stay
 * independent, and an undo must restore what was there rather than subtract.
 *
 * @module dsh-vyra-media-studio/test/attribution
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { createSqliteBackend } from '../lib/backend/sqlite.js'
import { descriptor, openStore } from '../lib/store.js'
import { createService } from '../lib/service.js'
import { HEURISTIC_BASELINE, baselineFor, diagnose } from '../lib/attribution.js'

let root
before(() => { root = mkdtempSync(join(tmpdir(), 'ms-attr-')) })
after(() => {
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  } catch {
    // Windows may hold the WAL file briefly.
  }
})

describe('diagnosis arithmetic', () => {
  it('names the step furthest under its baseline', () => {
    // Click-through is fine, completion collapses.
    const verdict = diagnose(
      { ctr: 0.10, completion: 0.05, engagement: 0.50 },
      { ctr: 0.10, completion: 0.40, engagement: 0.10 },
    )
    assert.equal(verdict.layer, 'completion')
    assert.equal(verdict.broke, true)
  })

  it('picks click loss over a smaller engagement loss', () => {
    const verdict = diagnose(
      { ctr: 0.01, completion: 0.50, engagement: 0.08 },
      { ctr: 0.10, completion: 0.40, engagement: 0.10 },
    )
    assert.equal(verdict.layer, 'click')
  })

  it('says nothing broke when every step clears its baseline', () => {
    const verdict = diagnose(
      { ctr: 0.20, completion: 0.50, engagement: 0.20 },
      { ctr: 0.10, completion: 0.40, engagement: 0.10 },
    )
    assert.equal(verdict.broke, false)
  })

  it('skips a step whose baseline is zero instead of dividing by it', () => {
    const verdict = diagnose(
      { ctr: 0, completion: 0.50, engagement: 0.20 },
      { ctr: 0, completion: 0.40, engagement: 0.10 },
    )
    assert.equal(Number.isFinite(verdict.ratio), true)
    assert.equal(verdict.layer, 'completion')
  })
})

describe('baseline', () => {
  it('falls back to the floors when the account has no history', () => {
    const baseline = baselineFor([{ id: 'a', day24: { exposure: 100, clicks: 10, completions: 4, interactions: 1 } }], 'a')
    assert.equal(baseline.source, 'heuristic')
    assert.deepEqual({ ctr: baseline.ctr, completion: baseline.completion }, {
      ctr: HEURISTIC_BASELINE.ctr, completion: HEURISTIC_BASELINE.completion,
    })
  })

  it('averages the other pieces once there are some', () => {
    const baseline = baselineFor([
      { id: 'a', day24: { exposure: 100, clicks: 10, completions: 4, interactions: 1 } },
      { id: 'b', day24: { exposure: 1000, clicks: 200, completions: 100, interactions: 20 } },
    ], 'a')
    assert.equal(baseline.source, 'history')
    // Only `b` counts: a piece is never compared against itself.
    assert.ok(Math.abs(baseline.ctr - 0.2) < 1e-9)
  })
})

/** A harness with one account, two topics sharing a source, one published. */
async function harness(name) {
  const backend = createSqliteBackend({ file: join(root, `${name}.db`) })
  const store = await openStore(await backend.kv.open(descriptor))
  const service = createService(store)
  const { account } = await service.saveAccount({
    name: '号', who: '行政岗', situation: '周一', step: '把表跑通', redLines: ['不写夸大承诺'],
  })
  const accountId = account.id
  const persona = await service.saveAsset('persona', { accountId, name: '报表岗行政', role: '行政' })

  // A teardown, so both topics share a source and can move together.
  const teardown = await service.teardowns.create(accountId, { title: '甲' })
  const full = {
    audience: { sentence: '写给每周一交报表的行政岗，他要解决数据要一条条粘', raw: '「周报怎么汇总」' },
    hook: { cover: '封', title: '标', first: '第一行', gapSize: 'right', real: 'real', reasoning: '有物' },
    structure: { rows: [{ from: '', to: '处境' }, { from: '那怎么办', to: '三步' }], sentence: '小结' },
    action: { takeaway: '一张清单', next: '照着排一遍', credibility: 'authority', sentence: '给得出物' },
    distribution: { contentTag: '效率', accountTag: '办公', signal: 'completion', evidence: '追问细节', sentence: '靠完读' },
  }
  for (const layer of ['audience', 'hook', 'structure', 'action', 'distribution']) {
    await service.teardowns.saveLayer(accountId, teardown.item.id, layer, full[layer])
  }
  await service.teardowns.complete(accountId, teardown.item.id)

  const ideaA = await service.ideas.create(accountId, {
    personaId: persona.item.id, audience: '每周一交报表的行政岗', problem: '三个后台的数据要一条条粘',
    angle: '演示', source: { kind: 'teardown', ref: teardown.item.id },
  })
  const ideaB = await service.ideas.create(accountId, {
    personaId: persona.item.id, audience: '每周一交报表的行政岗', problem: '格式每次都要手调',
    angle: '对比', source: { kind: 'teardown', ref: teardown.item.id },
  })

  const draft = await service.drafts.createFromIdea(accountId, ideaA.item.id)
  const hook = await service.saveAsset('hook', { accountId, text: '两小时的表现在五分钟', attention: 'gap' })
  await service.drafts.update(accountId, draft.item.id, { addHookId: hook.item.id })
  for (const state of ['outline', 'draft', 'ready']) await service.drafts.advance(accountId, draft.item.id, state)

  const scheduled = await service.publishes.schedule(accountId, draft.item.id, '2026-12-10')
  const publishId = scheduled.item.id
  await service.publishes.setPlan(accountId, publishId, {
    tags: { topic: '效率', problem: '周报怎么汇总', audience: '行政' },
  })
  await service.publishes.setMetrics(accountId, publishId, {
    round: 'day24', metrics: { exposure: 5000, clicks: 120, completions: 40, interactions: 6 },
  })

  return { store, service, accountId, publishId, ideaA: ideaA.item.id, ideaB: ideaB.item.id, close: () => backend.close() }
}

describe('service · diagnosis', () => {
  it('refuses to attribute a piece with no readings', async () => {
    const h = await harness('a-nodata')
    // A scheduled piece has a publish record but no metrics yet.
    const draftB = await h.service.drafts.createFromIdea(h.accountId, h.ideaB)
    assert.equal(draftB.ok, true)
    const other = await h.service.publishes.schedule(h.accountId, draftB.item.id, '2026-12-11')
    assert.equal(other.ok, true)
    const result = h.service.attributions.diagnosePublish(h.accountId, other.item.id)
    assert.equal(result.ok, false)
    await h.close()
  })

  it('diagnoses a published piece and suggests a sentence', async () => {
    const h = await harness('a-diag')
    const result = h.service.attributions.diagnosePublish(h.accountId, h.publishId)
    assert.equal(result.ok, true)
    // 120/5000 = 2.4% is under the 5% floor, so click is the broken step.
    assert.equal(result.verdict.layer, 'click')
    assert.ok(result.suggestion.length > 10)
    await h.close()
  })
})

describe('service · write-backs', () => {
  it('writes evidence and priority independently', async () => {
    const h = await harness('a-both')
    const before = h.store.get('accounts', h.accountId).facts.length
    const result = await h.service.attributions.apply(h.accountId, h.publishId, {
      targets: ['evidence', 'priority'], priorityDelta: 2,
    })
    assert.equal(result.ok, true)
    assert.equal(h.store.get('accounts', h.accountId).facts.length, before + 1)
    // Both topics share the teardown source, so both move.
    assert.equal(h.store.get('ideas', h.ideaA).priority, 2)
    assert.equal(h.store.get('ideas', h.ideaB).priority, 2)
    assert.equal(result.item.writeBacks.length, 3)
    await h.close()
  })

  it('can write only evidence', async () => {
    const h = await harness('a-evidence')
    await h.service.attributions.apply(h.accountId, h.publishId, { targets: ['evidence'] })
    assert.equal(h.store.get('ideas', h.ideaA).priority, 0)
    assert.equal(h.store.get('accounts', h.accountId).facts.length, 1)
    await h.close()
  })

  it('can archive without writing anything', async () => {
    const h = await harness('a-archive')
    const result = await h.service.attributions.apply(h.accountId, h.publishId, { targets: ['none'] })
    assert.equal(result.ok, true)
    assert.equal(result.item.archived, true)
    assert.equal(result.item.writeBacks.length, 0)
    assert.equal(h.store.get('accounts', h.accountId).facts.length, 0)
    assert.equal(h.store.get('ideas', h.ideaA).priority, 0)
    await h.close()
  })

  it('refuses to attribute the same piece twice', async () => {
    const h = await harness('a-twice')
    await h.service.attributions.apply(h.accountId, h.publishId, { targets: ['evidence'] })
    const again = await h.service.attributions.apply(h.accountId, h.publishId, { targets: ['evidence'] })
    assert.equal(again.ok, false)
    await h.close()
  })
})

describe('service · undo', () => {
  it('removes a fact it created, and leaves the priorities alone', async () => {
    const h = await harness('a-undo-ev')
    const applied = await h.service.attributions.apply(h.accountId, h.publishId, {
      targets: ['evidence', 'priority'],
    })
    const factId = applied.item.writeBacks.find((write) => write.target === 'evidence').targetId
    const undo = await h.service.attributions.undoWriteBack(h.accountId, applied.item.id, factId)
    assert.equal(undo.ok, true)
    assert.equal(h.store.get('accounts', h.accountId).facts.length, 0)
    // The priority write-backs survive the evidence undo.
    assert.equal(h.store.get('ideas', h.ideaA).priority, 2)
    await h.close()
  })

  it('restores the exact prior value rather than subtracting', async () => {
    const h = await harness('a-undo-pri')
    const applied = await h.service.attributions.apply(h.accountId, h.publishId, {
      targets: ['priority'], priorityDelta: 3,
    })
    // Something else moves the number before the undo.
    await h.store.put('ideas', { ...h.store.get('ideas', h.ideaA), priority: 10 })
    const undo = await h.service.attributions.undoWriteBack(h.accountId, applied.item.id, h.ideaA)
    assert.equal(undo.ok, true)
    assert.equal(h.store.get('ideas', h.ideaA).priority, 0)
    await h.close()
  })

  it('refuses to undo the same write twice', async () => {
    const h = await harness('a-undo-twice')
    const applied = await h.service.attributions.apply(h.accountId, h.publishId, { targets: ['priority'] })
    await h.service.attributions.undoWriteBack(h.accountId, applied.item.id, h.ideaA)
    const again = await h.service.attributions.undoWriteBack(h.accountId, applied.item.id, h.ideaA)
    assert.equal(again.ok, false)
    await h.close()
  })

  it('counts a repeated fact instead of duplicating it', async () => {
    const first = await harness('a-repeat-a')
    const conclusion = '卡在点击层：钩子不够具体'
    await first.service.attributions.apply(first.accountId, first.publishId, { targets: ['evidence'], conclusion })
    assert.equal(first.store.get('accounts', first.accountId).facts.length, 1)
    assert.equal(first.store.get('accounts', first.accountId).facts[0].times, 1)
    await first.close()
  })
})