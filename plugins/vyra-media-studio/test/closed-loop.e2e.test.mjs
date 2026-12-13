/**
 * The whole loop, in one case.
 *
 * Every other test in this directory proves one part. This one proves the parts
 * fit, which is the failure the suite could not see before: 278 green tests and
 * no evidence that "build an account, collect, tear down, pick a topic, write,
 * package, publish, attribute" actually runs end to end.
 *
 * The chain it asserts is the contract between pages:
 *
 * ```
 * accountId → sourceId → discoveryId → teardownId → ideaId → draftId → packageId → publishId
 * ```
 *
 * It also asserts the negative: a step whose input is missing refuses, instead
 * of quietly producing something empty that the next step then trips over.
 *
 * No network here. Collection arrives through `push`, which is the same ingest
 * path a real adapter uses, so the test stays deterministic while still
 * exercising dedupe, filtering and normalisation.
 *
 * @module dsh-vyra-media-studio/test/closed-loop.e2e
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
import { createTools } from '../lib/tools.js'

let root
before(() => { root = mkdtempSync(join(tmpdir(), 'ms-e2e-')) })
after(() => {
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  } catch {
    // Windows can hold the WAL file for a moment after close.
  }
})

/** One fresh store, service, pipeline and tool surface. */
async function harness(name) {
  const backend = createSqliteBackend({ file: join(root, `${name}.db`) })
  const store = await openStore(await backend.kv.open(descriptor))
  const service = createService(store)
  Object.assign(service, attachPipeline(store, service))
  const tools = createTools(service, undefined)
  const { account } = await service.saveAccount({
    name: '效率号',
    who: '行政岗',
    situation: '每周一早上要交三张报表',
    step: '把三个后台的数据并成一张',
    redLines: ['不承诺替代人工核对'],
  })
  // A topic may not float free of an audience, so the harness always has one.
  const persona = await service.saveAsset('persona', { accountId: account.id, name: '行政岗', role: '行政' })
  const personaId = (persona.item ?? persona).id
  return { store, service, tools, accountId: account.id, personaId, close: () => backend.close() }
}

/** The five layers, filled enough to pass `missingLayers`. */
const FULL_LAYERS = {
  audience: { sentence: '每周一交报表的行政岗，最怕三张表对不上', raw: '又是手抄三遍' },
  hook: {
    cover: '两小时的表现在五分钟', title: '两个小时的表现在五分钟', first: '先说结论',
    gapSize: 'right', real: 'real', reasoning: '给了具体时长，是可验证的结果',
  },
  structure: {
    rows: [{ from: '痛点', to: '演示' }, { from: '演示', to: '拿走的东西' }],
    sentence: '先扎一下，再演示，最后给一个能直接用的东西',
  },
  action: { takeaway: '一张能直接贴进周报的表', next: '照着做一遍', credibility: 'authority', sentence: '给了能拿走的东西' },
  distribution: {
    contentTag: '效率', accountTag: '办公', signal: 'completion',
    evidence: '评论区在问模板', sentence: '看的是完读率',
  },
}

describe('the closed loop, end to end', () => {
  it('walks all eight steps and hands each artefact to the next', async () => {
    const h = await harness('e2e')

    // ① 账号画像 ────────────────────────────────────────────────────────
    assert.ok(h.accountId, 'step 1 produced an account id')
    assert.equal(h.service.state().loop.steps[0].has, true)

    // ② 采集: an adapter source receives pushed rows ────────────────────
    const source = await h.service.sources.save({
      name: '外部采集器', kind: 'adapter', target: 'xhs-weekly',
    })
    assert.equal(source.ok, true, source.errors?.[0])
    const pushed = await h.service.sources.push(source.item.id, {
      items: [
        {
          title: '周报自动化演示', url: 'https://www.xiaohongshu.com/explore/abc?xsec_token=1',
          platform: '小红书', excerpt: '两个小时的表现在五分钟',
          stats: { likes: 1200, collects: 480, comments: 90 },
        },
        {
          title: 'Excel 合并三张表', url: 'https://www.xiaohongshu.com/explore/def',
          platform: '小红书', excerpt: '一条公式搞定',
          stats: { likes: 300, collects: 90 },
        },
      ],
    })
    assert.equal(pushed.ok, true)
    assert.equal(pushed.added, 2)

    // The same rows again: zero added, and that is a success, not a failure.
    const again = await h.service.sources.push(source.item.id, {
      items: [{ title: '周报自动化演示', url: 'https://xiaohongshu.com/explore/abc/#frag', platform: '小红书' }],
    })
    assert.equal(again.ok, true)
    assert.equal(again.added, 0, 'the same note under a different URL spelling must not duplicate')

    const discoveries = await h.service.discoveries.list(h.accountId)
    assert.equal(discoveries.items.length, 2)
    const discoveryId = discoveries.items.find((row) => row.title.includes('周报')).id

    // ③ 拆解: five layers, then complete ───────────────────────────────
    const teardown = await h.service.teardowns.create(h.accountId, {
      title: '周报自动化演示', discoveryId,
    })
    assert.equal(teardown.ok, true, teardown.errors?.[0])
    const teardownId = (teardown.item ?? teardown).id

    for (const [layer, value] of Object.entries(FULL_LAYERS)) {
      const saved = await h.service.teardowns.saveLayer(h.accountId, teardownId, layer, value)
      assert.equal(saved.ok, true, `${layer}: ${saved.errors?.[0]}`)
    }
    const done = await h.service.teardowns.complete(h.accountId, teardownId)
    assert.equal(done.ok, true, done.errors?.[0])

    // ④ 研究: a finding, with the quote that makes it checkable ─────────
    const project = await h.service.research.save({
      accountId: h.accountId, title: '什么开头点得动', question: '处境开头和结论开头哪个点击率高',
    })
    assert.equal(project.ok, true)
    const finding = await h.service.research.addFinding({
      researchId: project.item.id,
      claim: '把处境写在第一行，点击率明显更高',
      quote: '又是手抄三遍',
      sourceKind: 'teardown', sourceRef: teardownId,
    })
    assert.equal(finding.ok, true, finding.errors?.[0])

    // The mined patterns are computed from this data, not written by anyone.
    const patterns = await h.service.research.patterns(h.accountId)
    assert.equal(patterns.ok, true)
    assert.ok(Array.isArray(patterns.items))

    // ⑤ 选题: born from the finding, so its origin survives ────────────
    // A finding is a reason to write, not a topic by itself: the audience and
    // the angle are still the writer's to choose, and the rules say so.
    const idea = await h.service.research.toIdea({
      findingId: finding.item.id,
      personaId: h.personaId,
      personaId: h.personaId, audience: '每周一交报表的行政岗',
      problem: '三个后台的数据要一条条粘',
      angle: '演示',
    })
    assert.equal(idea.ok, true, JSON.stringify(idea.errors))
    const ideaId = (idea.item ?? idea).id
    assert.ok(h.store.get('ideas', ideaId).source?.ref, 'the topic remembers which finding it came from')

    // ⑥ 加工: the draft copies the structure, then gets a body ─────────
    const draft = await h.service.drafts.createFromIdea(h.accountId, ideaId)
    assert.equal(draft.ok, true, draft.errors?.[0])
    const draftId = (draft.item ?? draft).id

    const hook = await h.service.saveAsset('hook', {
      accountId: h.accountId, text: '两小时的表现在五分钟', attention: 'gap',
    })
    assert.equal(hook.ok, true, hook.errors?.[0])
    await h.service.drafts.update(h.accountId, draftId, { addHookId: (hook.item ?? hook).id })

    const outline = await h.service.production.buildOutline(draftId)
    assert.equal(outline.ok, true, outline.errors?.[0])
    assert.ok(outline.item.outline.length >= 2, 'the outline is laid out from the structure, beat by beat')
    assert.equal(outline.from, 'teardown', 'it copied the teardown rather than inventing a skeleton')

    const body = outline.item.outline.map((section) => `${section.hint}：写到这里了`).join('\n\n')
    await h.service.drafts.update(h.accountId, draftId, { title: '两小时的表现在五分钟', body })

    for (const to of ['outline', 'draft', 'ready']) {
      const step = await h.service.drafts.advance(h.accountId, draftId, to)
      assert.equal(step.ok, true, `advance to ${to}: ${step.errors?.[0]}`)
    }

    // ⑦ 发布包: ready is earned, then a human publishes and registers ──
    const built = await h.service.packages.build({ draftId, platform: '小红书' })
    assert.equal(built.ok, true, built.errors?.[0])
    const packageId = (built.item ?? built).id
    assert.equal(built.item.status, 'ready', 'a package with clean checks is ready, not before')

    const copied = await h.service.packages.copyOut(packageId)
    assert.equal(copied.ok, true)
    assert.ok(copied.text.includes('两小时'), 'the text taken out is the title that was written')

    /**
     * Registering needs three tag tiers, and the package only carries platform
     * hashtags. The tiers are derived from the topic the package came from, so
     * the last step does not dead-end on a form the user never saw.
     */
    const registered = await h.service.packages.publish(packageId)
    assert.equal(registered.ok, true, JSON.stringify(registered.errors))
    const publishId = registered.publishId ?? registered.item?.publishId
    assert.ok(publishId, 'registering a publish returns the record it created')
    assert.equal(h.store.get('packages', packageId).status, 'published')

    const recorded = h.store.get('publishes', publishId)
    assert.equal(recorded.tags.problem, '三个后台的数据要一条条粘', 'the problem tag came from the topic')
    assert.equal(recorded.tags.audience, '每周一交报表的行政岗', 'the audience tag came from the topic')
    assert.equal(recorded.tags.topic, '行政岗', 'the topic tag came from the persona, not from the audience')
    assert.notEqual(recorded.tags.topic, recorded.tags.audience,
      'three tiers that repeat one another are not three tiers')

    // Registering twice is refused rather than quietly forking the record.
    const twice = await h.service.packages.publish(packageId)
    assert.equal(twice.ok, false)
    assert.match(twice.errors[0], /重复|登记过/)

    // ⑧ 复盘: two rounds of numbers, then a verdict and a write-back ────
    const first = await h.service.publishes.setMetrics(h.accountId, publishId, {
      round: 'firstHour',
      metrics: { exposure: 4000, clicks: 260, completions: 30, interactions: 8 },
    })
    assert.equal(first.ok, true, first.errors?.[0])
    const second = await h.service.publishes.setMetrics(h.accountId, publishId, {
      round: 'day24',
      metrics: { exposure: 5000, clicks: 120, completions: 40, interactions: 6 },
    })
    assert.equal(second.ok, true, second.errors?.[0])

    const diagnosis = await h.service.attributions.diagnosePublish(h.accountId, publishId)
    assert.equal(diagnosis.ok, true, diagnosis.errors?.[0])
    assert.equal(diagnosis.verdict.layer, 'click', 'clicks fall off, so the advice is about the hook')

    const applied = await h.service.attributions.apply(h.accountId, publishId, { targets: ['evidence'] })
    assert.equal(applied.ok, true, applied.errors?.[0])
    const written = h.service.attributions.ofPublish(h.accountId, publishId)
    assert.ok(written.item, 'the write-back lands somewhere the next round can read')

    // The loop has produced something at every stage, so `next` is behind us.
    // Note this is `has`, not `count`: finishing the work drops every backlog
    // counter to zero, so counting open items would call a finished loop empty.
    const after = h.service.state().loop
    assert.equal(after.steps.length, 8)
    assert.ok(after.steps.every((step) => step.has), `every stage produced something: ${
      JSON.stringify(after.steps.filter((step) => !step.has))}`)
    assert.equal(after.next, null, 'there is no empty stage left to point at')

    await h.close()
  })

  it('refuses a package made from a draft with no hooks', async () => {
    const h = await harness('e2e-nohook')
    const idea = await h.service.ideas.create(h.accountId, {
      personaId: h.personaId, audience: '每周一交报表的行政岗', problem: '三个后台要一条条粘', angle: '演示',
    })
    const draft = await h.service.drafts.createFromIdea(h.accountId, (idea.item ?? idea).id)
    const built = await h.service.packages.build({ draftId: (draft.item ?? draft).id, platform: '小红书' })
    // It builds, but it is not ready: the check that fails says which one.
    const failing = (built.item.checks ?? []).filter((check) => !check.ok)
    assert.ok(failing.length > 0, 'a draft with no hook cannot pass the checks')
    assert.equal(built.item.status, 'draft')
    await h.close()
  })

  it('refuses to publish a package whose checks fail, and leaves no half record', async () => {
    const h = await harness('e2e-blocked')
    const idea = await h.service.ideas.create(h.accountId, {
      personaId: h.personaId, audience: '每周一交报表的行政岗', problem: '三个后台要一条条粘', angle: '演示',
    })
    const draft = await h.service.drafts.createFromIdea(h.accountId, (idea.item ?? idea).id)
    const built = await h.service.packages.build({ draftId: (draft.item ?? draft).id, platform: '小红书' })
    const packageId = (built.item ?? built).id

    const refused = await h.service.packages.publish(packageId)
    assert.equal(refused.ok, false)
    assert.equal(h.service.publishes.list(h.accountId).items.length, 0,
      'a refused publish must not leave a publish record behind')
    assert.equal(h.store.get('packages', packageId).publishId, null,
      'the package must not point at a publish that was refused')
    await h.close()
  })
})
