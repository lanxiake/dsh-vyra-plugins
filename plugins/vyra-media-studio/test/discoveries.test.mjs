/**
 * Slice 2 tests: the discovery adapter's parsing, and the lead rules.
 *
 * The cases that matter most are the two failure modes the product forbids:
 * the same URL becoming two leads, and a read that returned nothing being
 * stored as if it had returned content.
 *
 * @module dsh-vyra-media-studio/test/discoveries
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
  BLOCKED, parseChannels, parseReadOutput, parseSearchOutput, probe, read, search,
} from '../lib/bridge/agent-reach.js'
import { normalizeUrl } from '../lib/discoveries.js'

let root
before(() => { root = mkdtempSync(join(tmpdir(), 'ms-disc-')) })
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

describe('url normalisation', () => {
  it('treats a tracking parameter as the same page', () => {
    assert.equal(
      normalizeUrl('https://www.xiaohongshu.com/explore/abc?utm_source=share'),
      normalizeUrl('https://www.xiaohongshu.com/explore/abc'),
    )
  })

  it('drops the fragment', () => {
    assert.equal(normalizeUrl('https://a.com/p#top'), normalizeUrl('https://a.com/p'))
  })

  it('keeps a meaningful query parameter', () => {
    assert.notEqual(normalizeUrl('https://a.com/p?id=1'), normalizeUrl('https://a.com/p?id=2'))
  })

  it('returns an empty string for something that is not a URL', () => {
    assert.equal(normalizeUrl('不是链接'), '')
  })
})

describe('adapter · parsing', () => {
  it('reads a JSON array of leads', () => {
    const leads = parseSearchOutput(JSON.stringify([
      { title: '周报自动化', url: 'https://x/1', likes: 12 },
    ]))
    assert.equal(leads.length, 1)
    assert.equal(leads[0].url, 'https://x/1')
    // The numbers are labelled in Chinese now: both backends name the field
    // themselves (`play`, `likes`, `views`), and one label per meaning keeps the
    // list from showing a raw English keyword to the reader.
    assert.deepEqual(leads[0].stats, { 点赞: 12 })
  })

  it('reads an object with the list under a usual key', () => {
    const leads = parseSearchOutput(JSON.stringify({ results: [{ name: '甲', link: 'https://x/2' }] }))
    assert.equal(leads[0].title, '甲')
    assert.equal(leads[0].url, 'https://x/2')
  })

  it('reads the line format', () => {
    const leads = parseSearchOutput('标题一 | https://x/1\n标题二 | https://x/2')
    assert.deepEqual(leads.map((lead) => lead.url), ['https://x/1', 'https://x/2'])
  })

  it('returns nothing for empty output', () => {
    assert.deepEqual(parseSearchOutput('   '), [])
  })

  it('splits a markdown heading off a read body', () => {
    const parsed = parseReadOutput('# 真实标题\n\n正文第一段\n正文第二段', 'https://x/1')
    assert.equal(parsed.title, '真实标题')
    assert.match(parsed.body, /正文第一段/)
  })

  it('falls back to the url as a title when there is no heading', () => {
    const parsed = parseReadOutput('只有正文', 'https://x/9')
    assert.equal(parsed.title, 'https://x/9')
  })
})

/**
 * Agent Reach 1.6 wraps every answer in a JSON envelope and exits 0 even when
 * the action failed. The CLI was installed on this machine and the adapter
 * still reported "installed, no channels", because it was reading the envelope's
 * keys as channel names. These fixtures are captured from the installed 1.6.1.
 */
describe('adapter · the 1.6 JSON envelope', () => {
  const CHANNELS = JSON.stringify({
    schema_version: 1,
    ok: true,
    channels: [
      { name: 'github', level: 'default', actions: [] },
      { name: 'bilibili', level: 'default', actions: [] },
      { name: 'web', level: 'default', actions: [] },
    ],
  })

  it('reads channel names out of the envelope', () => {
    assert.deepEqual(parseChannels(CHANNELS), ['github', 'bilibili', 'web'])
  })

  /* `channels` lists every channel the CLI *supports*, including ones that
   * `setup` never added. Reporting those as available would claim Xiaohongshu
   * works on a machine where it has never been installed. */
  it('leaves out channels that were never added', () => {
    const withOptional = JSON.stringify({
      schema_version: 1,
      ok: true,
      channels: [
        { name: 'github', level: 'default' },
        { name: 'xiaohongshu', level: 'optional' },
      ],
    })
    assert.deepEqual(parseChannels(withOptional), ['github'])
    assert.deepEqual(parseChannels(withOptional, { all: true }), ['github', 'xiaohongshu'])
  })

  it('never mistakes an envelope key for a channel', () => {
    const names = parseChannels(CHANNELS)
    for (const bad of ['schema_version', 'ok', 'channels']) assert.ok(!names.includes(bad))
  })

  it('still reads the 1.5 one-per-line answer', () => {
    assert.deepEqual(parseChannels('github\nbilibili\n'), ['github', 'bilibili'])
  })
})

describe('adapter · a missing CLI is a normal answer', () => {  it('reports the CLI as not installed instead of throwing', async () => {
    const answer = await probe({ command: 'definitely-not-a-real-command-xyz' })
    assert.equal(answer.installed, false)
    assert.match(answer.hint, /没装 Agent Reach/)
  })

  it('blocks a search when the CLI is missing', async () => {
    const answer = await search('xiaohongshu', '周报', { command: 'definitely-not-a-real-command-xyz' })
    assert.equal(answer.ok, false)
    assert.match(answer.blocked, /没装 Agent Reach/)
  })

  it('blocks a read when the CLI is missing', async () => {
    const answer = await read('https://example.com/a', { command: 'definitely-not-a-real-command-xyz' })
    assert.equal(answer.ok, false)
    assert.match(answer.blocked, /没装 Agent Reach/)
  })

  it('refuses a non-http target without spawning anything', async () => {
    const answer = await read('file:///etc/passwd')
    assert.equal(answer.ok, false)
    assert.match(answer.blocked, /http/)
  })
})

describe('service · leads', () => {
  it('stores a lead and lists it', async () => {
    const h = await harness('disc-store')
    const saved = await h.service.discoveries.upsert(h.accountId, {
      title: '周报我做了个东西', url: 'https://x/1', excerpt: '第一段',
    })
    assert.equal(saved.ok, true)
    const listed = h.service.discoveries.list(h.accountId)
    assert.equal(listed.items.length, 1)
    assert.equal(listed.items[0].status, 'new')
    await h.close()
  })

  it('refuses a lead with no title', async () => {
    const h = await harness('disc-notitle')
    const saved = await h.service.discoveries.upsert(h.accountId, { title: '  ', url: 'https://x/1' })
    assert.equal(saved.ok, false)
    await h.close()
  })

  it('does not create a second lead for the same url', async () => {
    const h = await harness('disc-dedupe')
    const first = await h.service.discoveries.upsert(h.accountId, { title: '甲', url: 'https://x/1' })
    const second = await h.service.discoveries.upsert(h.accountId, {
      title: '甲（改过标题）', url: 'https://x/1?utm_source=share',
    })
    assert.equal(second.deduped, true)
    assert.equal(second.item.id, first.item.id)
    assert.equal(h.service.discoveries.list(h.accountId).items.length, 1)
    await h.close()
  })

  it('keeps the same url as two leads in two accounts', async () => {
    const h = await harness('disc-accounts')
    const second = await h.service.saveAccount({
      name: '第二个号', who: 'a', situation: 'b', step: 'c', redLines: ['x'],
    })
    await h.service.discoveries.upsert(h.accountId, { title: '甲', url: 'https://x/1' })
    await h.service.discoveries.upsert(second.account.id, { title: '甲', url: 'https://x/1' })
    assert.equal(h.service.discoveries.list(h.accountId).items.length, 1)
    assert.equal(h.service.discoveries.list(second.account.id).items.length, 1)
    await h.close()
  })

  it('records why a read failed, and clears it when a later read works', async () => {
    const h = await harness('disc-blocked')
    const saved = await h.service.discoveries.upsert(h.accountId, { title: '甲', url: 'https://x/1' })
    const blocked = await h.service.discoveries.upsert(h.accountId, {
      title: '甲', url: 'https://x/1', blockedReason: BLOCKED.login,
    })
    assert.equal(blocked.item.blockedReason, BLOCKED.login)

    const recovered = await h.service.discoveries.applyRead(h.accountId, saved.item.id, {
      body: '一段足够长的真实正文，用来确认读取成功之后失败原因会被清掉。',
    })
    assert.equal(recovered.item.blockedReason, undefined)
    assert.match(recovered.item.body, /真实正文/)
    await h.close()
  })

  it('rejects an unknown status', async () => {
    const h = await harness('disc-status')
    const saved = await h.service.discoveries.upsert(h.accountId, { title: '甲', url: 'https://x/1' })
    assert.equal((await h.service.discoveries.setStatus(h.accountId, saved.item.id, 'nonsense')).ok, false)
    assert.equal((await h.service.discoveries.setStatus(h.accountId, saved.item.id, 'torn')).ok, true)
    await h.close()
  })

  it('refuses to touch a lead that belongs to another account', async () => {
    const h = await harness('disc-cross')
    const other = await h.service.saveAccount({ name: '别人', who: 'a', situation: 'b', step: 'c', redLines: ['x'] })
    const saved = await h.service.discoveries.upsert(h.accountId, { title: '甲', url: 'https://x/1' })
    const result = await h.service.discoveries.update(other.account.id, saved.item.id, { title: '改' })
    assert.equal(result.ok, false)
    await h.close()
  })

  it('deletes a batch and reports how many actually went', async () => {
    const h = await harness('disc-bulk-del')
    const ids = []
    for (const n of [1, 2, 3]) {
      const saved = await h.service.discoveries.upsert(h.accountId, { title: `lead ${n}`, url: `https://x/${n}` })
      ids.push(saved.item.id)
    }
    // One id nobody has any more: the count must say four were asked for and
    // three were removed, rather than claiming the whole batch.
    const answer = await h.service.discoveries.removeMany(h.accountId, [...ids, 'gone-forever'])
    assert.equal(answer.ok, true)
    assert.equal(answer.removed, 3)
    assert.equal(answer.missing, 1)
    assert.equal(h.service.discoveries.list(h.accountId).items.length, 0)
    await h.close()
  })

  it('refuses an empty batch rather than reporting a successful no-op', async () => {
    const h = await harness('disc-bulk-empty')
    const answer = await h.service.discoveries.removeMany(h.accountId, [])
    assert.equal(answer.ok, false)
    await h.close()
  })

  it('leaves another account its leads alone in a batch', async () => {
    const h = await harness('disc-bulk-scope')
    const other = await h.service.saveAccount({ name: 'other', who: 'a', situation: 'b', step: 'c', redLines: ['x'] })
    const mine = await h.service.discoveries.upsert(h.accountId, { title: 'mine', url: 'https://x/1' })
    const theirs = await h.service.discoveries.upsert(other.account.id, { title: 'theirs', url: 'https://x/2' })
    const answer = await h.service.discoveries.removeMany(h.accountId, [mine.item.id, theirs.item.id])
    assert.equal(answer.removed, 1)
    assert.equal(h.service.discoveries.list(other.account.id).items.length, 1)
    await h.close()
  })

  it('moves a batch to one status and rejects an unknown one', async () => {
    const h = await harness('disc-bulk-status')
    const a = await h.service.discoveries.upsert(h.accountId, { title: 'a', url: 'https://x/a' })
    const b = await h.service.discoveries.upsert(h.accountId, { title: 'b', url: 'https://x/b' })
    const yes = await h.service.discoveries.setStatusMany(h.accountId, [a.item.id, b.item.id], 'used')
    assert.equal(yes.updated, 2)
    assert.ok(h.service.discoveries.list(h.accountId).items.every((row) => row.status === 'used'))
    const no = await h.service.discoveries.setStatusMany(h.accountId, [a.item.id], 'whatever')
    assert.equal(no.ok, false)
    await h.close()
  })

  it('points a lead at the file that was downloaded for it', async () => {
    const h = await harness('disc-attach')
    const saved = await h.service.discoveries.upsert(h.accountId, { title: 'v', url: 'https://x/v' })
    const attached = await h.service.discoveries.attachFile(h.accountId, saved.item.id, {
      path: 'C:/dl/v.mp4', kind: 'download',
    })
    assert.equal(attached.ok, true)
    assert.equal(attached.item.localPath, 'C:/dl/v.mp4')
    const empty = await h.service.discoveries.attachFile(h.accountId, saved.item.id, { path: '  ' })
    assert.equal(empty.ok, false)
    await h.close()
  })
})