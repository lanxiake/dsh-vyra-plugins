// `src/live/api.js` 的那几个导出函数：**请求体**就是证据。
//
// 这一层只做「有值才发」，但它一旦吞掉 `since/until`，页面上选的时间范围就白选了：
// Host 收不到范围 → 导出全部历史 → 量磁盘全过 → 任务报 done。所以这里直接截 `fetch`，
// 看真正发出去的 JSON。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { exportStart, exportPreview } from '../../src/live/api.js'

/** 截下 `liveRpc` 真正发出去的请求体。 */
async function capture(fn) {
  const sent = []
  const saved = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    sent.push({ url: String(url), body: JSON.parse(init.body) })
    return { ok: true, json: async () => ({ ok: true, data: { taskId: 'export-1', tasks: [] } }) }
  }
  try {
    await fn()
  } finally {
    globalThis.fetch = saved
  }
  return sent
}

test('exportStart 把 since/until 原样发出去（两个一起，不拆开发）', async () => {
  const sent = await capture(() => exportStart('wxid_me', {
    talkers: ['wxid_a'],
    format: 'md',
    since: 1_700_000_000,
    until: 1_700_863_999,
  }))
  assert.equal(sent.length, 1)
  assert.equal(sent[0].body.op, 'export.start')
  assert.equal(sent[0].body.args.since, 1_700_000_000, 'since 不许在这一层丢掉')
  assert.equal(sent[0].body.args.until, 1_700_863_999, 'until 不许在这一层丢掉')
})

test('exportStart 没给范围时不发 since/until（不编一个「全部历史」的哨兵）', async () => {
  const sent = await capture(() => exportStart('wxid_me', { talkers: ['wxid_a'], format: 'md' }))
  assert.equal('since' in sent[0].body.args, false)
  assert.equal('until' in sent[0].body.args, false)
})

test('exportStart 只给一半时不发（半截范围由 Host 判 bad_args，不如这里就不发）', async () => {
  const sent = await capture(() => exportStart('wxid_me', {
    talkers: ['wxid_a'],
    format: 'md',
    since: 1_700_000_000,
  }))
  assert.equal('since' in sent[0].body.args, false)
  assert.equal('until' in sent[0].body.args, false)
})

test('exportPreview 与 exportStart 的时间范围口径一致', async () => {
  const sent = await capture(() => exportPreview('wxid_me', {
    talker: 'wxid_a',
    since: 1_700_000_000,
    until: 1_700_863_999,
  }))
  assert.equal(sent[0].body.args.since, 1_700_000_000)
  assert.equal(sent[0].body.args.until, 1_700_863_999)
})
