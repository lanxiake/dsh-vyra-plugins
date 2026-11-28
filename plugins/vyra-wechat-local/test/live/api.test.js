// `src/live/api.js` 的那几个导出函数：**请求体**就是证据。
//
// 这一层只做「有值才发」，但它一旦吞掉 `since/until`，页面上选的时间范围就白选了：
// Host 收不到范围 → 导出全部历史 → 量磁盘全过 → 任务报 done。所以这里直接截 `fetch`，
// 看真正发出去的 JSON。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { agentOpen, exportStart, exportPreview } from '../../src/live/api.js'
import { LiveError } from '../../src/live/rpc.js'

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

// ---------------------------------------------------------------------------
// `LiveError` 是页面唯一能看到失败的地方：信封里有什么，它就必须带上什么（复审 C5）
// ---------------------------------------------------------------------------

/** 截下 `fetch`，回一个失败信封（与 Host 真的那个形状一致）。 */
async function captureFailure(envelope, fn) {
  const saved = globalThis.fetch
  globalThis.fetch = async () => ({ ok: true, json: async () => envelope })
  try {
    return await fn().then(() => null, (err) => err)
  } finally {
    globalThis.fetch = saved
  }
}

test('agent.open 的失败信封带着 sessionId → LiveError 也带着（页面才说得出「会话可能已经建好」）', async () => {
  const err = await captureFailure(
    { ok: false, error_code: 'prompt_failed', detail: '第一条消息没投进去', sessionId: 's-9' },
    () => agentOpen('wxid_me', { kind: 'all' }),
  )
  assert.ok(err instanceof LiveError)
  assert.equal(err.code, 'prompt_failed')
  assert.equal(err.sessionId, 's-9', '信封里的 sessionId 不许在页面这一层丢掉')
})

test('信封里没有 sessionId 时，LiveError 上也不该出现一个空串', async () => {
  // 空串会让 `OpenReport` 的 `typeof === 'string'` 判成「有会话」，于是对着一个**没建成**的
  // 失败说「会话可能已经建好了」——那正是这句提示最不该冒出来的地方。
  for (const envelope of [
    { ok: false, error_code: 'not_available', detail: 'DSH 会话服务不可用' },
    { ok: false, error_code: 'prompt_failed', detail: 'x', sessionId: '' },
    { ok: false, error_code: 'prompt_failed', detail: 'x', sessionId: 42 },
  ]) {
    const err = await captureFailure(envelope, () => agentOpen('wxid_me', { kind: 'all' }))
    assert.ok(err instanceof LiveError)
    assert.equal(err.sessionId, undefined, `不该有 sessionId：${JSON.stringify(envelope)}`)
  }
})
