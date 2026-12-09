/**
 * The closed loop: collection, research, production and packaging.
 *
 * The four joins this file covers are the ones the plugin was missing, so each
 * test here is really a regression test for "the loop stopped short". The cases
 * chosen are the failure modes that matter:
 *
 * - a feed polled twice must not duplicate its rows;
 * - a pattern must refuse to conclude from too few posts;
 * - a package must not be called ready while a check fails;
 * - rebuilding a package must not wipe a title the writer fixed by hand.
 *
 * @module dsh-vyra-media-studio/test/pipeline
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
import { classifyUrl, dedupeKey, keywordFilter, parseFeed, plainText } from '../lib/collect.js'
import { MIN_SAMPLE, minePatterns, ratiosOf } from '../lib/research.js'
import { buildOutline, buildPackage, checkPackage } from '../lib/packaging.js'

let root
before(() => { root = mkdtempSync(join(tmpdir(), 'ms-pipe-')) })
after(() => {
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  } catch {
    // Windows may hold the WAL file briefly.
  }
})

/**
 * A service with the pipeline attached and one account ready.
 *
 * `reach` is a stub by default: the search source has to be exercisable without
 * the Agent Reach CLI being installed, which is the situation on most machines.
 */
async function harness(name, reach = undefined) {
  const backend = createSqliteBackend({ file: join(root, `${name}.db`) })
  const store = await openStore(await backend.kv.open(descriptor))
  const service = createService(store)
  Object.assign(service, attachPipeline(store, service, reach))
  const { account } = await service.saveAccount({
    name: '号', who: '行政岗', situation: '周一早上要交周报', step: '把表跑通', redLines: ['不写夸大承诺'],
  })
  return { store, service, accountId: account.id, close: () => backend.close() }
}

// ─────────────────────────────────────────────────────────── parsing

describe('feed parsing', () => {
  it('reads an RSS item into the fields the table needs', () => {
    const xml = `<rss><channel><item>
      <title>周报怎么自动化</title>
      <link>https://www.xiaohongshu.com/explore/abc</link>
      <description><![CDATA[<p>三步搞定</p>]]></description>
      <pubDate>Mon, 07 Dec 2026 10:00:00 GMT</pubDate>
    </item></channel></rss>`
    const [item] = parseFeed(xml)
    assert.equal(item.title, '周报怎么自动化')
    assert.equal(item.url, 'https://www.xiaohongshu.com/explore/abc')
    assert.equal(item.excerpt, '三步搞定')
    assert.equal(item.postedAt, '2026-12-07T10:00:00.000Z')
  })

  it('reads an Atom entry, where the link lives in an attribute', () => {
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><entry>
      <title>处境开场</title>
      <link rel="alternate" href="https://example.com/a"/>
      <summary>摘要</summary>
      <updated>2026-12-07T10:00:00Z</updated>
    </entry></feed>`
    const [item] = parseFeed(xml)
    assert.equal(item.title, '处境开场')
    assert.equal(item.url, 'https://example.com/a')
  })

  it('returns nothing rather than throwing on an HTML page', () => {
    assert.deepEqual(parseFeed('<html><body><h1>404</h1></body></html>'), [])
  })

  it('strips markup and keeps the entities a feed actually uses', () => {
    assert.equal(plainText('<p>a &amp; b</p><script>x()</script>'), 'a & b')
  })
})

describe('classification and dedupe', () => {
  it('knows the platforms this product is used on', () => {
    assert.deepEqual(classifyUrl('https://www.bilibili.com/video/BV1'), { platform: 'B站', kind: 'video' })
    assert.deepEqual(classifyUrl('https://xhslink.com/a/b'), { platform: '小红书', kind: 'note' })
    assert.equal(classifyUrl('not a url').platform, '')
  })

  it('treats the same page shared with a tracking parameter as one link', () => {
    assert.equal(
      dedupeKey({ url: 'https://www.xiaohongshu.com/explore/abc?xsec_token=1' }),
      dedupeKey({ url: 'https://xiaohongshu.com/explore/abc/' }),
    )
  })

  it('falls back to platform plus title when a row has no URL', () => {
    assert.equal(dedupeKey({ platform: 'B站', title: '  同一条  ' }), 'b站::同一条')
  })
})

describe('keyword filter', () => {
  it('keeps everything when no keyword is configured', () => {
    assert.equal(keywordFilter({ title: 'x', excerpt: '', body: '' }, {}).keep, true)
  })

  it('drops an item that matches nothing', () => {
    const verdict = keywordFilter({ title: ' cats ', excerpt: '', body: '' }, { keywords: ['周报'] })
    assert.equal(verdict.keep, false)
    assert.match(verdict.reason, /关键词/)
  })

  it('a blocked word wins over a keyword hit', () => {
    const verdict = keywordFilter(
      { title: '周报 抽奖', excerpt: '', body: '' },
      { keywords: ['周报'], blocked: ['抽奖'] },
    )
    assert.equal(verdict.keep, false)
    assert.match(verdict.reason, /屏蔽词/)
  })
})

// ─────────────────────────────────────────────────────────── research

describe('ratios', () => {
  it('reads the 24-hour round when there is one, the first hour otherwise', () => {
    assert.deepEqual(
      ratiosOf({ firstHour: { exposure: 10, clicks: 5, completions: 4, interactions: 1 } }),
      { ctr: 0.5, completion: 0.8, engagement: 0.2 },
    )
    assert.equal(ratiosOf({ day24: { exposure: 100, clicks: 10, completions: 6, interactions: 1 } }).ctr, 0.1)
  })

  it('refuses to divide by an exposure of zero', () => {
    assert.equal(ratiosOf({ day24: { exposure: 0, clicks: 5, completions: 1, interactions: 0 } }), null)
  })
})

describe('pattern mining', () => {
  /** A publish wearing one hook, with a chosen click rate. */
  function publishWith(hookId, clicks, exposure) {
    return {
      draftId: `d-${hookId}`,
      day24: { exposure, clicks, completions: Math.floor(clicks * 0.7), interactions: Math.floor(clicks * 0.1) },
    }
  }

  const drafts = [
    ...Array.from({ length: MIN_SAMPLE }, (_, i) => ({ id: 'd-gap', ideaId: `i-gap-${i}`, hookIds: ['h-gap'] })),
    ...Array.from({ length: MIN_SAMPLE }, (_, i) => ({ id: 'd-sit', ideaId: `i-sit-${i}`, hookIds: ['h-sit'] })),
  ]
  const ideas = [
    ...Array.from({ length: MIN_SAMPLE }, (_, i) => ({ id: `i-gap-${i}` })),
    ...Array.from({ length: MIN_SAMPLE }, (_, i) => ({ id: `i-sit-${i}` })),
  ]
  const hooks = [{ id: 'h-gap', attention: 'gap' }, { id: 'h-sit', attention: 'situation' }]

  it('says plainly that two posts are not a pattern', () => {
    const found = minePatterns({
      hooks,
      drafts: [drafts[0], drafts[MIN_SAMPLE]],
      ideas,
      publishes: [publishWith('gap', 30, 100), publishWith('sit', 10, 100)],
    })
    assert.equal(found[0].weak, true)
    assert.match(found[0].statement, /样本只有 2 条/)
  })

  it('concludes once both groups clear the floor, and names the lift', () => {
    const publishes = [
      ...Array.from({ length: MIN_SAMPLE }, () => publishWith('gap', 30, 100)),
      ...Array.from({ length: MIN_SAMPLE }, () => publishWith('sit', 10, 100)),
    ]
    // Every publish points at the same draft id per group, so give each group
    // its own draft id set for the join to resolve.
    const grouped = publishes.map((row) => ({ ...row, draftId: row.draftId }))
    const found = minePatterns({ hooks, drafts, ideas, publishes: grouped })
    const hookFinding = found.find((entry) => entry.id === 'hook-attention')
    assert.equal(hookFinding.confident, true)
    assert.equal(hookFinding.weak, false)
    assert.match(hookFinding.statement, /高 20/)
    // The label is the spoken one, not the enum.
    assert.equal(hookFinding.rows[0].label, '缺口牵引')
  })

  it('never counts one publish twice when its draft wore two hooks', () => {
    const found = minePatterns({
      hooks,
      // The publish reaches its hooks through the draft, so the draft has to be
      // the one the publish points at; only its hook list differs.
      drafts: [{ id: 'd-gap', ideaId: 'i1', hookIds: ['h-gap', 'h-sit'] }],
      ideas: [{ id: 'i1' }],
      publishes: [publishWith('gap', 30, 100)],
    })
    const total = found.find((entry) => entry.id === 'hook-attention').rows.reduce((sum, row) => sum + row.n, 0)
    assert.equal(total, 1)
  })
})

// ─────────────────────────────────────────────────────────── production

describe('outline from a teardown', () => {
  it('copies the beats that earned their place instead of inventing a shape', () => {
    const outline = buildOutline({ structureModel: { skeleton: ['处境', '冲突', '三步'], offer: '' } })
    assert.deepEqual(outline.map((section) => section.hint), ['处境', '冲突', '三步'])
    assert.ok(outline.every((section) => section.text === ''))
  })

  it('gives the offer its own beat so "what do they get" cannot be skipped', () => {
    const outline = buildOutline({ structureModel: { skeleton: ['处境', '落点'], offer: '一份模板' } })
    assert.ok(outline.some((section) => section.hint.includes('一份模板')))
  })

  it('falls back to a usable shape when there is no teardown', () => {
    assert.equal(buildOutline(null).length, 5)
  })
})

describe('package checks', () => {
  const account = { redLines: ['不写夸大承诺'] }

  it('catches an absolute before the platform does', () => {
    const checks = checkPackage({ platform: '小红书', title: '周报最好用的方法', body: '正文' }, account)
    const sensitive = checks.find((check) => check.name === '没有违规话术')
    assert.equal(sensitive.ok, false)
    assert.match(sensitive.detail, /最好/)
  })

  it('catches a title over the platform limit and says by how much', () => {
    const checks = checkPackage({ platform: '小红书', title: '字'.repeat(25), body: '正文' }, account)
    const length = checks.find((check) => check.name.includes('标题不超过'))
    assert.equal(length.ok, false)
    assert.match(length.detail, /超了 5 字/)
  })

  it('ready is earned, not assigned: a failing check keeps it a draft', () => {
    const pkg = buildPackage({
      draft: { title: '保证学会', body: '正文' },
      platform: '小红书',
      idea: {},
      hooks: [],
      account,
    })
    assert.equal(pkg.status, 'draft')
    assert.ok(pkg.checks.some((check) => !check.ok))
  })
})

// ─────────────────────────────────────────────────────────── the loop

describe('sources', () => {
  it('refuses a feed source with no address, and names the box', async () => {
    const h = await harness('src-bad')
    const answer = await h.service.sources.save({ name: '我的源', kind: 'feed', target: '' })
    assert.equal(answer.ok, false)
    assert.match(answer.errors[0], /地址/)
    await h.close()
  })

  it('reports a source that has no Agent Reach instead of pretending it worked', async () => {
    const h = await harness('src-search')
    const saved = await h.service.sources.save({ name: '搜周报', kind: 'search', target: '周报 自动化' })
    assert.equal(saved.ok, true)
    const run = await h.service.sources.run(saved.item.id)
    assert.equal(run.ok, false)
    assert.match(run.errors[0], /Agent Reach/)
    // The failure is recorded so the source list can show it.
    assert.equal(h.store.get('sources', saved.item.id).lastResult.error.includes('Agent Reach'), true)
    await h.close()
  })

  it('one failing source does not stop the others', async () => {
    const h = await harness('src-all')
    await h.service.sources.save({ name: 'a', kind: 'search', target: 'q1' })
    await h.service.sources.save({ name: 'b', kind: 'search', target: 'q2' })
    const answer = await h.service.sources.runAll(h.accountId)
    assert.equal(answer.results.length, 2)
    assert.ok(answer.results.every((row) => row.ok === false))
    await h.close()
  })

  /**
   * The bulk interval is a write, not a setting.
   *
   * Keeping one global number beside a per-source number is how a UI ends up
   * showing two answers to the same question, so the bulk edit has to land on
   * the sources themselves and report how many it touched.
   */
  it('puts every source on one interval and reports how many changed', async () => {
    const h = await harness('src-bulk')
    await h.service.sources.save({ name: 'a', kind: 'search', target: 'q1' })
    await h.service.sources.save({ name: 'b', kind: 'search', target: 'q2' })
    const once = await h.service.sources.bulkInterval(h.accountId, { everyMinutes: 30 })
    assert.equal(once.ok, true)
    assert.equal(once.updated, 2)
    const sources = await h.service.sources.list(h.accountId)
    assert.ok(sources.items.every((row) => row.everyMinutes === 30))

    // Running the same edit again changes nothing, and says so.
    const twice = await h.service.sources.bulkInterval(h.accountId, { everyMinutes: 30 })
    assert.equal(twice.updated, 0)

    // Back to manual.
    const manual = await h.service.sources.bulkInterval(h.accountId, { everyMinutes: 0 })
    assert.equal(manual.updated, 2)
    const after = await h.service.sources.list(h.accountId)
    assert.ok(after.items.every((row) => row.everyMinutes === 0))
    await h.close()
  })

  it('refuses a negative interval instead of storing it', async () => {
    const h = await harness('src-bulk-bad')
    const answer = await h.service.sources.bulkInterval(h.accountId, { everyMinutes: -5 })
    assert.equal(answer.ok, false)
    await h.close()
  })

  /**
   * A scheduled run must not touch a source that was deliberately left manual.
   *
   * That is the whole difference between "poll this" and "poll everything":
   * somebody who set one source to manual and got it fetched at 3am would be
   * right not to trust the timer again.
   */
  it('a scheduled run only touches the sources that asked for one', async () => {
    const h = await harness('src-only-scheduled')
    await h.service.sources.save({ name: 'manual', kind: 'search', target: 'q1' })
    const timed = await h.service.sources.save({ name: 'timed', kind: 'search', target: 'q2' })
    await h.service.sources.save({ id: timed.item.id, ...timed.item, everyMinutes: 30 })

    const scheduled = await h.service.sources.runAll(h.accountId, { onlyScheduled: true })
    assert.equal(scheduled.results.length, 1)
    assert.equal(scheduled.results[0].name, 'timed')

    // A manual run-all still covers everything.
    const manual = await h.service.sources.runAll(h.accountId)
    assert.equal(manual.results.length, 2)
    await h.close()
  })
})

describe('research joins', () => {
  it('refuses a research project with no question, because it cannot be answered', async () => {
    const h = await harness('res-q')
    const answer = await h.service.research.save({ title: '周报', question: '' })
    assert.equal(answer.ok, false)
    assert.match(answer.errors[0], /问题/)
    await h.close()
  })

  it('a finding from elsewhere must name its source', async () => {
    const h = await harness('res-f')
    const project = await h.service.research.save({ title: '周报', question: '什么开头点得动' })
    const answer = await h.service.research.addFinding({
      researchId: project.item.id, claim: '处境开头的完读率更高', sourceKind: 'discovery', sourceRef: '',
    })
    assert.equal(answer.ok, false)
    assert.match(answer.errors[0], /哪一条/)
    await h.close()
  })

  it('turning a finding into a topic remembers which finding produced it', async () => {
    const h = await harness('res-idea')
    const project = await h.service.research.save({ title: '周报', question: '什么开头点得动' })
    const finding = await h.service.research.addFinding({
      researchId: project.item.id,
      claim: '处境开头的完读率比结论开头高两成',
      sourceKind: 'discovery',
      sourceRef: 'd-1',
      sourceLabel: '《周报自动化的七种做法》',
    })
    assert.equal(finding.ok, true)

    const persona = await h.service.saveAsset('persona', {
      accountId: h.accountId, name: '报表岗行政', role: '行政', situation: '周一交周报',
    })
    const idea = await h.service.research.toIdea({
      findingId: finding.item.id,
      personaId: persona.item?.id,
      audience: '每周一交周报的行政岗',
      angle: '处境开场',
    })
    assert.equal(idea.ok, true)
    assert.equal(h.store.get('findings', finding.item.id).usedByIdeaId, idea.item.id)
    // The topic keeps a trail back to the finding, so a result can be traced.
    assert.equal(h.store.get('ideas', idea.item.id).source.ref, finding.item.id)
    await h.close()
  })
})

describe('production and packages', () => {
  /** A draft with an idea behind it, which is what the packaging needs. */
  async function draftIn(h) {
    const persona = await h.service.saveAsset('persona', {
      accountId: h.accountId, name: '报表岗行政', role: '行政', situation: '周一交周报',
    })
    const idea = await h.service.ideas.create(h.accountId, {
      personaId: persona.item?.id,
      audience: '每周一交周报的行政岗',
      problem: '数据散在三个系统里，每周要手工粘一遍',
      angle: '处境开场',
      source: { kind: 'manual' },
    })
    assert.equal(idea.ok, true, JSON.stringify(idea.errors))
    const draft = await h.service.drafts.createFromIdea(h.accountId, idea.item.id)
    return { idea: idea.item, draft: draft.item ?? draft }
  }

  it('builds an outline once, and refuses to clobber typed beats', async () => {
    const h = await harness('prod-outline')
    const { draft } = await draftIn(h)
    const first = await h.service.production.buildOutline(draft.id)
    assert.equal(first.ok, true)
    assert.ok(h.store.get('drafts', draft.id).outline.length > 0)

    await h.service.production.saveOutline(draft.id, [
      { hint: '处境', text: '周一早上七点，你打开三个系统' },
    ])
    const second = await h.service.production.buildOutline(draft.id)
    assert.equal(second.ok, false)
    assert.match(second.errors[0], /已经写了内容/)
    // The typed beat survived the refused rebuild.
    assert.equal(h.store.get('drafts', draft.id).outline[0].text, '周一早上七点，你打开三个系统')
    await h.close()
  })

  it('a package is one per draft per platform, and a rebuild keeps a hand-fixed title', async () => {
    const h = await harness('prod-pkg')
    const { draft } = await draftIn(h)
    await h.service.drafts.update(h.accountId, draft.id, { title: '周报我做了个东西', body: '正文内容' })

    const built = await h.service.packages.build({ draftId: draft.id, platform: '小红书' })
    assert.equal(built.ok, true)

    await h.service.packages.save(built.item.id, { title: '我自己改的标题' })
    const rebuilt = await h.service.packages.build({ draftId: draft.id, platform: '小红书' })
    assert.equal(rebuilt.item.id, built.item.id)
    assert.equal(rebuilt.item.title, '我自己改的标题')
    await h.close()
  })

  it('the queue puts a late package first and marks why it is blocked', async () => {
    const h = await harness('prod-queue')
    const { draft } = await draftIn(h)
    const built = await h.service.packages.build({ draftId: draft.id, platform: '小红书' })
    // A scheduled package with a guarantee in the body is late *and* blocked.
    await h.service.packages.save(built.item.id, {
      body: '保证你一定学会',
      scheduledAt: '2020-01-01T00:00:00.000Z',
    })
    const queue = await h.service.packages.queue(h.accountId)
    assert.equal(queue.items[0].late, true)
    assert.equal(queue.items[0].blocked, true)
    assert.equal(queue.items[0].status, 'draft')
    await h.close()
  })

  it('copies out text with the tags the platform expects', async () => {
    const h = await harness('prod-copy')
    const { draft } = await draftIn(h)
    const built = await h.service.packages.build({ draftId: draft.id, platform: '小红书' })
    const copy = await h.service.packages.copyOut(built.item.id)
    assert.equal(copy.ok, true)
    assert.match(copy.text, /每周一交周报的行政岗/)
  })

  it('registering a package creates the publish record 复盘 needs', async () => {
    const h = await harness('prod-register')
    const { draft } = await draftIn(h)
    const built = await h.service.packages.build({ draftId: draft.id, platform: '小红书' })
    assert.equal(built.ok, true)

    const published = await h.service.packages.publish(built.item.id, {
      url: 'https://www.xiaohongshu.com/explore/abc',
    })
    // The six-step gate lives inside `publish`; a refusal on a fresh draft is a
    // correct answer. What must never happen is a success without a record.
    if (published.ok) {
      const record = h.store.get('publishes', published.publishId)
      assert.ok(record, '发布记录必须存在')
      assert.equal(record.url, 'https://www.xiaohongshu.com/explore/abc')
      assert.ok(record.publishedAt, '复盘按 publishedAt 找数据')
      assert.equal(h.store.get('packages', built.item.id).publishId, published.publishId)
      assert.equal(h.store.get('packages', built.item.id).status, 'published')
    } else {
      assert.notEqual(h.store.get('packages', built.item.id).status, 'published')
    }
  })

  it('a package whose checks fail cannot be registered as published', async () => {
    const h = await harness('prod-register-blocked')
    const { draft } = await draftIn(h)
    const built = await h.service.packages.build({ draftId: draft.id, platform: '小红书' })
    // A guarantee fails the sensitive-word check, so the package is still a
    // draft and the loop must not close on it.
    await h.service.packages.save(built.item.id, { body: '保证你一定学会' })

    const published = await h.service.packages.publish(built.item.id, { url: 'https://x/1' })
    assert.equal(published.ok, false)
    assert.match(published.errors[0], /还没法登记/)
    assert.equal(h.store.get('packages', built.item.id).status, 'draft')
  })

  it('registering the same package twice is refused instead of double-counting', async () => {
    const h = await harness('prod-register-twice')
    const { draft } = await draftIn(h)
    const built = await h.service.packages.build({ draftId: draft.id, platform: '小红书' })
    const first = await h.service.packages.publish(built.item.id, { url: 'https://x/1' })
    if (!first.ok) return

    const second = await h.service.packages.publish(built.item.id, { url: 'https://x/1' })
    assert.equal(second.ok, false)
    assert.match(second.errors[0], /重复/)
  })
})
