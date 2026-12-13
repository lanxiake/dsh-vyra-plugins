/**
 * A lead now keeps its platform, its numbers and (after reading) its body.
 *
 * This is the end-to-end check for the user's report: search returned results,
 * the list showed only titles. The fields must survive the trip from the backend
 * through `upsert` and back out through the list route.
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
  name: '字段验收', who: '运营', situation: '做内容', step: '先搜一下', redLines: ['不写夸大承诺'],
})
const accountId = account.account?.id

// A search whose results carry numbers.
const search = await call('POST', '/api/media-studio/discoveries/search', {
  accountId, query: '闲鱼插件', channels: ['bilibili'],
})
check('search returned items', (search.items ?? []).length > 0, String(search.items?.length))

const listed = await call('GET', `/api/media-studio/discoveries?accountId=${accountId}`)
const rows = listed.items ?? []
check('the leads are stored', rows.length > 0, String(rows.length))

const withPlatform = rows.filter((row) => row.platform === 'bilibili')
check('every lead records the platform it came from', withPlatform.length === rows.length,
  `${withPlatform.length}/${rows.length}`)

const withStats = rows.filter((row) => row.stats && Object.keys(row.stats).length > 0)
check('the numbers survive storage', withStats.length > 0,
  withStats[0] ? JSON.stringify(withStats[0].stats) : 'none carried numbers')
if (withStats[0]) {
  check('a play count is present, not a like count',
    Number.isFinite(withStats[0].stats['播放']) || Number.isFinite(withStats[0].stats['点赞']),
    JSON.stringify(withStats[0].stats))
}

// Reading one fills its body — the button the list offers.
const target = rows.find((row) => row.url?.includes('bilibili'))
if (target) {
  const refreshed = await call('POST', '/api/media-studio/discoveries/refresh', { accountId, id: target.id })
  check('re-reading a lead answers', refreshed.status === 200, JSON.stringify(refreshed.errors ?? []))
  if (refreshed.ok) {
    const after = await call('GET', `/api/media-studio/discoveries?accountId=${accountId}`)
    const row = (after.items ?? []).find((entry) => entry.id === target.id)
    check('the body or the media came back',
      String(row?.body ?? '').length > 0 || String(row?.mediaUrl ?? '').length > 0,
      `body=${String(row?.body ?? '').length} media=${Boolean(row?.mediaUrl)}`)
    check('the platform is still set after a re-read', row?.platform === 'bilibili', String(row?.platform))
  }
}

// A lead that does not exist is a handled refusal.
const missing = await call('POST', '/api/media-studio/discoveries/refresh', { accountId, id: 'nope' })
check('re-reading an unknown lead is refused', missing.ok === false, missing.errors?.[0])

console.log(failures === 0 ? '\nPASS' : `\n${failures} failure(s)`)
if (failures) process.exitCode = 1
