/**
 * 今日热点 feed tests.
 *
 * The two rules ported from lumii's `dashboard-feed/store.ts` are the ones that
 * break silently, so they are pinned here: a re-surfaced old story must not
 * refresh its timestamp, and each 期 must keep its own summary.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { createSqliteBackend } from '../lib/backend/sqlite.js'
import { descriptor, openStore } from '../lib/store.js'
import { createFeed } from '../lib/trends.js'

let root
let backend
let store
let feed

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'ms-feed-'))
  backend = createSqliteBackend({ file: join(root, 'feed.db') })
  store = await openStore(await backend.kv.open(descriptor))
  feed = createFeed(store, 'acc-1')
})

after(async () => {
  await backend.close()
  rmSync(root, { recursive: true, force: true })
})

describe('今日热点 · 按期', () => {
  it('一台空 feed 读出来是空的，不是一个错误', () => {
    const empty = createFeed(store, 'nobody')
    assert.deepEqual(empty.list().rounds, [])
    assert.equal(empty.list().updatedAt, '')
  })

  it('一次写入是一期，每期带自己的综述', async () => {
    await feed.write({ summary: '第一轮综述', items: [{ title: 'A', href: 'https://x/a' }] })
    await feed.write({ summary: '第二轮综述', items: [{ title: 'B', href: 'https://x/b' }] })
    const { rounds } = feed.list()
    assert.equal(rounds.length, 2)
    // Newest first, and neither summary overwrote the other.
    assert.equal(rounds[0].summary, '第二轮综述')
    assert.equal(rounds[1].summary, '第一轮综述')
  })

  it('条目全空的一期被拒，不落库', async () => {
    const before = feed.list().totalRounds
    const answer = await feed.write({ summary: '空', items: [] })
    assert.equal(answer.ok, false)
    // A stray object with no title is not an item either.
    const named = await feed.write({ items: [{ summary: '没有标题' }] })
    assert.equal(named.ok, false)
    assert.equal(feed.list().totalRounds, before)
  })

  it('重复抓到的旧稿不刷新时间，但内容会更新', async () => {
    const first = await feed.write({
      items: [{ title: '旧稿', href: 'https://x/stable', summary: '原来的摘要' }],
    })
    assert.equal(first.ok, true)

    // A later round finds the same URL again under a new title.
    const second = await feed.write({
      items: [
        { title: '旧稿（又出现了）', href: 'https://x/stable', summary: '更新后的摘要' },
        { title: '新稿', href: 'https://x/fresh' },
      ],
    })
    assert.equal(second.round.repeated, 1)

    const [newest, previous] = feed.list().rounds
    const now = newest.items.find((item) => item.href === 'https://x/stable')
    const then = previous.items.find((item) => item.href === 'https://x/stable')
    const fresh = newest.items.find((item) => item.href === 'https://x/fresh')

    // Rule 2: an old story that resurfaces keeps the time it first appeared at,
    // so it cannot jump the queue or read as something new.
    assert.equal(now.timestamp, then.timestamp)
    // Content still follows the newest write.
    assert.equal(now.summary, '更新后的摘要')
    // A genuinely new story is stamped later.
    assert.ok(fresh.timestamp >= then.timestamp)
  })

  it('两期各自的时间都能翻到', async () => {
    const page = feed.list({ limit: 1 })
    assert.equal(page.rounds.length, 1)
    assert.equal(page.hasMore, true)
    const older = feed.list({ limit: 1, before: page.nextCursor })
    assert.equal(older.rounds.length, 1)
    assert.notEqual(older.rounds[0].id, page.rounds[0].id)
  })

  it('没有账号就什么都不写', async () => {
    const answer = await createFeed(store, '').write({ items: [{ title: 'X' }] })
    assert.equal(answer.ok, false)
  })
})
