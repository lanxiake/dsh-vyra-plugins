/**
 * Multiple schemes per stage: providers, probing, CLI sources and pushed rows.
 *
 * The bug this file was written after: the `sources` schema declared its kind
 * enum as `rss`, while the collector, the UI and the tests all said `feed`, so
 * every feed source was rejected at validation time and the option the page
 * offered could never be saved. A unit test of the parser could not see it,
 * because the parser never touches the schema. So the first test here writes a
 * source of every provider id through the real store.
 *
 * @module dsh-vyra-media-studio/test/providers
 */

import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { createSqliteBackend } from '../lib/backend/sqlite.js'
import { descriptor, openStore } from '../lib/store.js'
import { createService } from '../lib/service.js'
import { attachPipeline } from '../lib/pipeline.js'
import { COLLECT_PROVIDERS, RESEARCH_PROVIDERS, availabilityOf, guidedTask } from '../lib/providers.js'
import { createProbe } from '../lib/probe.js'
import { parseCliOutput } from '../lib/collector.js'

let root
before(() => { root = mkdtempSync(join(tmpdir(), 'ms-prov-')) })
after(() => {
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  } catch {
    // Windows may hold the WAL file briefly.
  }
})

async function harness(name, probe) {
  const backend = createSqliteBackend({ file: join(root, `${name}.db`) })
  const store = await openStore(await backend.kv.open(descriptor))
  const service = createService(store)
  Object.assign(service, attachPipeline(store, service, undefined, probe))
  const { account } = await service.saveAccount({
    name: '号', who: '行政岗', situation: '周一早上要交周报', step: '把表跑通', redLines: ['不写夸大承诺'],
  })
  return { store, service, accountId: account.id, close: () => backend.close() }
}

const allowAll = () => ({ ok: true })

describe('every provider can actually be saved', () => {
  it('a source of each kind round-trips through the schema', async () => {
    const h = await harness('kind-all', allowAll)
    // The exact defect: `feed` was not in the enum, so this call used to fail
    // with a schema rejection while the UI kept offering the option.
    for (const provider of COLLECT_PROVIDERS) {
      const answer = await h.service.sources.save({
        name: `源-${provider.id}`,
        kind: provider.id,
        target: provider.id === 'adapter' ? '' : 'https://example.com/feed.xml',
        command: provider.id === 'cli' ? 'echo []' : undefined,
      })
      assert.equal(answer.ok, true, `${provider.id} 存不进去：${JSON.stringify(answer.errors)}`)
      assert.equal(h.store.get('sources', answer.item.id).kind, provider.id)
    }
    await h.close()
  })

  it('a cli source without a command is refused, and says which box', async () => {
    const h = await harness('kind-cli', allowAll)
    const answer = await h.service.sources.save({ name: 'cli', kind: 'cli', target: '周报', command: '' })
    assert.equal(answer.ok, false)
    assert.match(answer.errors[0], /命令模板/)
    await h.close()
  })
})

describe('availability', () => {
  it('a missing dependency blocks only its own provider', () => {
    const list = availabilityOf(COLLECT_PROVIDERS, (need) => (need === 'agent-reach'
      ? { ok: false, detail: '没装 Agent Reach' }
      : { ok: true }))
    const byId = Object.fromEntries(list.map((provider) => [provider.id, provider]))
    assert.equal(byId.search.available, false)
    assert.match(byId.search.reason, /Agent Reach/)
    // The feed needs nothing, so the stage is not blocked as a whole.
    assert.equal(byId.feed.available, true)
  })

  it('"could not tell" is not "not installed"', () => {
    const list = availabilityOf(RESEARCH_PROVIDERS, () => ({ ok: undefined }))
    assert.ok(list.every((provider) => provider.available === true))
    assert.ok(list.some((provider) => provider.unknown.length > 0))
  })

  it('the probe reads real skill and plugin directories', () => {
    const home = join(root, 'probe-home')
    const profile = join(root, 'probe-profile')
    mkdirSync(join(home, 'market', 'skills', 'last30days-skill-cn'), { recursive: true })
    writeFileSync(join(home, 'market', 'skills', 'last30days-skill-cn', 'SKILL.md'), '# x')
    mkdirSync(join(profile, 'node_modules', 'dsh-mediacrawler'), { recursive: true })
    writeFileSync(join(profile, 'node_modules', 'dsh-mediacrawler', 'package.json'), '{}')

    const probe = createProbe({ home, profileRoot: profile, hasReach: () => false })
    assert.equal(probe('skill:last30days-skill-cn').ok, true)
    assert.equal(probe('plugin:dsh-mediacrawler').ok, true)
    assert.equal(probe('plugin:dsh-not-there').ok, false)
    assert.equal(probe('skill:nope').ok, false)
    assert.equal(probe('agent-reach').ok, false)
  })

  it('probes the skill slug the provider actually declares', () => {
    // The package is `last30days-skill-cn`; the skill it installs is
    // `last30days-cn`. Declaring the package name reported "not installed" on a
    // machine where it was installed, so the declared slug is pinned here.
    const home = join(root, 'probe-slug')
    mkdirSync(join(home, 'skills', 'last30days-cn'), { recursive: true })
    writeFileSync(join(home, 'skills', 'last30days-cn', 'SKILL.md'), '# x')
    const probe = createProbe({ home, hasReach: () => true })

    const provider = RESEARCH_PROVIDERS.find((entry) => entry.id === 'last30days')
    assert.deepEqual(provider.needs, ['skill:last30days-cn'])
    assert.equal(probe(provider.needs[0]).ok, true)
  })

  it('a retired provider is never available, whatever is installed', () => {
    const list = availabilityOf(COLLECT_PROVIDERS, () => ({ ok: true }))
    const mediacrawler = list.find((provider) => provider.id === 'mediacrawler')
    assert.equal(mediacrawler.available, false)
    assert.match(mediacrawler.reason, /停止维护/)
    // And it is still listed, so the option is explained rather than hidden.
    assert.ok(mediacrawler.label)
  })

  it('a probe with no profile root says it cannot tell rather than guessing', () => {
    const probe = createProbe({ home: join(root, 'nothing'), hasReach: () => undefined })
    assert.equal(probe('plugin:anything').ok, undefined)
    assert.equal(probe('agent-reach').ok, undefined)
  })
})

describe('guided providers', () => {
  it('refuses a retired provider instead of handing out work that cannot succeed', async () => {
    const h = await harness('guided', allowAll)
    const saved = await h.service.sources.save({
      name: '小红书上找周报', kind: 'mediacrawler', target: '小红书 周报', keywords: ['周报'],
    })
    assert.equal(saved.ok, true)
    const run = await h.service.sources.run(saved.item.id)
    // The engine behind this adapter was deleted upstream, so a task would be
    // busywork. Saying so is the only useful answer.
    assert.equal(run.ok, false)
    assert.match(run.errors[0], /停止维护/)
    await h.close()
  })

  it('can still build a task for a guided provider, which is the shape to reuse', () => {
    // The task text is what a future compliant crawler would receive, so it is
    // pinned here even while no guided collect provider is live.
    const task = guidedTask(COLLECT_PROVIDERS.find((p) => p.id === 'mediacrawler'), {
      id: 's1', name: 'x', target: '小红书', platform: '小红书', keywords: ['周报', '自动化'],
    })
    assert.match(task, /周报、自动化/)
    assert.match(task, /push/)
  })
})

describe('pushed rows', () => {
  it('goes through the same dedupe as a feed, so a double push adds nothing', async () => {
    const h = await harness('push', allowAll)
    const saved = await h.service.sources.save({ name: 'mediacrawler', kind: 'adapter', target: 'mediacrawler' })
    const rows = [
      { title: '周报自动化的三种开头', url: 'https://www.xiaohongshu.com/explore/a', likes: 1200 },
      { title: '同一篇，带追踪参数', url: 'https://xiaohongshu.com/explore/a?xsec=1' },
    ]
    const first = await h.service.sources.push(saved.item.id, { items: rows })
    assert.equal(first.ok, true)
    // The two rows are one page, so one row lands.
    assert.equal(first.added, 1)

    const second = await h.service.sources.push(saved.item.id, { items: rows })
    assert.equal(second.added, 0)
    assert.equal(second.found, 2)
    await h.close()
  })

  it('normalises the engagement names different collectors use', async () => {
    const h = await harness('push-stats', allowAll)
    const saved = await h.service.sources.save({ name: 'x', kind: 'adapter' })
    await h.service.sources.push(saved.item.id, [{
      title: 't', url: 'https://example.com/1', likedCount: 10, commentCount: 2, playCount: 99,
    }])
    const row = h.store.rows('discoveries')[0]
    assert.deepEqual(
      { likes: row.stats.likes, comments: row.stats.comments, views: row.stats.views },
      { likes: 10, comments: 2, views: 99 },
    )
    await h.close()
  })

  it('refuses a payload that is not a list, and names the shape it wants', async () => {
    const h = await harness('push-bad', allowAll)
    const saved = await h.service.sources.save({ name: 'x', kind: 'adapter' })
    const answer = await h.service.sources.push(saved.item.id, { rows: [] })
    assert.equal(answer.ok, false)
    assert.match(answer.errors[0], /数组/)
    await h.close()
  })
})

describe('cli output', () => {
  it('reads one JSON document', () => {
    assert.equal(parseCliOutput('[{"title":"a"},{"title":"b"}]').length, 2)
    assert.equal(parseCliOutput('{"items":[{"title":"a"}]}').length, 1)
  })

  it('reads one object per line, ignoring the log lines between them', () => {
    const stdout = [
      'fetching page 1',
      '{"title":"a"}',
      'warning: something',
      '{"title":"b"}',
    ].join('\n')
    assert.equal(parseCliOutput(stdout).length, 2)
  })

  it('returns null rather than an empty list when the output is not JSON at all', () => {
    // An empty list would read as "worked, found nothing", which is the exact
    // confusion this whole module tries to avoid.
    assert.equal(parseCliOutput('command not found'), null)
  })
})
