/**
 * The bridge that turns dsh-social-collector's task output into this plugin's rows.
 *
 * Two things are worth testing and neither needs a network: the shape-walking
 * (the collector's envelope has changed between versions, and a bridge that only
 * knows one of them silently returns nothing) and the field mapping (their names
 * are snake_case and their counts are Chinese shorthand).
 *
 * @module dsh-vyra-media-studio/test/bridge-social-cli
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { findItems, platformOf, toCount, toRow } from '../scripts/bridge-social-cli.mjs'

describe('finding the items in a collector answer', () => {
  it('reads a bare array', () => {
    assert.equal(findItems([{ title: 'a' }]).length, 1)
  })

  it('reads the nested envelopes the collector has shipped', () => {
    assert.equal(findItems({ ok: true, data: { items: [{ a: 1 }] } }).length, 1)
    assert.equal(findItems({ ok: true, result: { list: [{ a: 1 }] } }).length, 1)
    assert.equal(findItems({ ok: true, data: { notes: [{ a: 1 }] } }).length, 1)
  })

  it('returns nothing rather than throwing on an unexpected shape', () => {
    assert.deepEqual(findItems({ ok: true, message: 'no results' }), [])
    assert.deepEqual(findItems(null), [])
    assert.deepEqual(findItems('nope'), [])
  })
})

describe('counting the way a Chinese social platform writes', () => {
  it('understands 万 and 亿', () => {
    assert.equal(toCount('1.2万'), 12000)
    assert.equal(toCount('3万'), 30000)
    assert.equal(toCount('1.5亿'), 150000000)
  })

  it('understands a plain number with separators', () => {
    assert.equal(toCount('1,234'), 1234)
    assert.equal(toCount(42), 42)
  })

  it('returns undefined instead of NaN for something that is not a number', () => {
    assert.equal(toCount('很多'), undefined)
    assert.equal(toCount(''), undefined)
    assert.equal(toCount(null), undefined)
  })
})

describe('mapping one note onto one row', () => {
  it('renames their fields into ours', () => {
    const row = toRow({
      title: '周报怎么自动化',
      note_url: 'https://www.xiaohongshu.com/explore/abc',
      liked_count: '1.2万',
      collected_count: '300',
      comment_count: '45',
      share_count: '12',
      nickname: '报表岗的老王',
      publish_time: '2026-12-01',
    }, 'xhs-search')

    assert.equal(row.title, '周报怎么自动化')
    assert.equal(row.url, 'https://www.xiaohongshu.com/explore/abc')
    assert.equal(row.platform, '小红书')
    assert.equal(row.author, '报表岗的老王')
    assert.equal(row.postedAt, '2026-12-01')
    assert.deepEqual(row.stats, { likes: 12000, comments: 45, saves: 300, shares: 12 })
  })

  it('falls back to the title when a platform gives no URL', () => {
    const row = toRow({ desc: '只有正文没有标题' }, 'dy-search')
    assert.equal(row.title, '只有正文没有标题')
    assert.equal(row.url, '')
    assert.equal(row.platform, '抖音')
  })

  it('omits stats entirely when the platform reported none', () => {
    assert.equal(toRow({ title: 'a', note_url: 'https://x/1' }, 'b-search').stats, undefined)
  })
})

describe('platform labels', () => {
  it('maps a skill id prefix to the platform it belongs to', () => {
    assert.equal(platformOf('xhs-search'), '小红书')
    assert.equal(platformOf('b-hot'), 'B站')
    assert.equal(platformOf('unknown-skill'), '')
  })
})
