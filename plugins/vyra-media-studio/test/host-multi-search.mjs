/**
 * Searching several sources at once, through the real handler.
 *
 * The interesting cases are not "does it find things" but the partial ones:
 * one source answering while another demands a login. A version that returns a
 * single number for a mixed result tells the reader nothing about which platform
 * to fix.
 */

import { Readable } from 'node:stream'

const plugin = await import('dsh-vyra-media-studio')

const routes = []
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  storage: undefined,
  emit: () => {},
  effect: (factory) => { factory(); return () => {} },
  sessionController: undefined,
  tools: undefined,
  webServer: {
    bindHost: '127.0.0.1:1',
    register({ kind, path, handler }) { routes.push({ kind, path, handler }); return async () => {} },
  },
}

plugin.apply(ctx, { file: ':memory:' })
for (let i = 0; i < 100 && routes.length === 0; i += 1) await new Promise((r) => setTimeout(r, 20))

function response() {
  const state = { status: 0, body: '' }
  return { state, writeHead(s) { state.status = s }, end(b) { state.body = b } }
}

async function call(method, path, body) {
  const stream = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  stream.method = method
  stream.url = path
  stream.headers = { host: '127.0.0.1:1', origin: 'http://127.0.0.1:1' }
  stream.destroy = () => {}
  const res = response()
  await routes[0].handler(stream, res)
  return { status: res.state.status, ...JSON.parse(res.state.body || '{}') }
}

let failures = 0
const check = (label, ok, detail) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === undefined ? '' : ` — ${detail}`}`)
  if (!ok) failures += 1
}

const account = await call('POST', '/api/media-studio/accounts', {
  name: '多源搜索验收', who: '运营', situation: '看选题有没有人做', step: '多平台搜一遍', redLines: ['不写夸大承诺'],
})
const accountId = account.account?.id

// Two sources that work, one that needs a login.
const mixed = await call('POST', '/api/media-studio/discoveries/search', {
  accountId,
  query: '人工智能',
  channels: ['bilibili', 'github', 'xiaohongshu'],
})
check('the search answers', mixed.status === 200 && typeof mixed.ok === 'boolean', String(mixed.status))
check('every requested source reports its own outcome',
  Array.isArray(mixed.results) && mixed.results.length === 3,
  (mixed.results ?? []).map((r) => `${r.channel}:${r.ok ? r.count : 'fail'}`).join(' '))

const bili = (mixed.results ?? []).find((r) => r.channel === 'bilibili')
check('B站 returned items', bili?.ok === true && bili.count > 0, String(bili?.count))

const xhs = (mixed.results ?? []).find((r) => r.channel === 'xiaohongshu')
if (xhs && !xhs.ok) {
  check('the refusing source names its reason', typeof xhs.reason === 'string' && xhs.reason.length > 0,
    String(xhs.reason).slice(0, 40))
} else {
  console.log('     (xiaohongshu answered rather than refusing on this machine)')
}

// A partial result must not be reported as a total failure.
check('one working source keeps the search successful', mixed.ok === true)

// A single-source call still works — the page may predate this change.
const single = await call('POST', '/api/media-studio/discoveries/search', {
  accountId, query: '人工智能', channel: 'bilibili',
})
check('the old single-channel shape still works', single.ok === true && Array.isArray(single.results),
  `${single.items?.length ?? 0} items`)

// Empty input is refused before any process is spawned.
const noQuery = await call('POST', '/api/media-studio/discoveries/search', { accountId, channels: ['bilibili'] })
check('an empty query is refused', noQuery.ok === false, noQuery.errors?.[0])
const noSource = await call('POST', '/api/media-studio/discoveries/search', { accountId, query: 'x', channels: [] })
check('an empty source list is refused', noSource.ok === false, noSource.errors?.[0])

// Every lead landed, tagged with the source it came from.
const list = await call('GET', `/api/media-studio/discoveries?accountId=${accountId}`)
const platforms = new Set((list.items ?? []).map((item) => item.platform))
check('items are tagged with their platform', platforms.size > 0, [...platforms].join(','))

console.log(failures === 0 ? '\nPASS' : `\n${failures} failure(s)`)
if (failures) process.exitCode = 1
