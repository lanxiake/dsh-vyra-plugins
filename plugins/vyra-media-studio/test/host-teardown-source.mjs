/**
 * Does a teardown hand its page the original material?
 *
 * Requirement 7 was "how can the user judge a teardown without seeing the
 * article". The server side of that is `source` on every teardown, filled from
 * the lead it was opened from — this checks it survives the real round trip.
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
  name: '拆解原文验收', who: '运营', situation: '要拆爆款', step: '先看原文', redLines: ['不写夸大承诺'],
})
const accountId = account.account?.id

// Bring in a real piece of content, complete with cover and media.
const parsed = await call('POST', '/api/media-studio/discoveries/parse', {
  url: 'https://www.bilibili.com/video/BV1RMkUzJE46',
})
check('a real piece was parsed', parsed.ok === true, JSON.stringify(parsed.errors ?? []))
const discoveryId = parsed.saved?.id

// Open a teardown from it, the way the button on the discovery row does.
const teardown = await call('POST', '/api/media-studio/teardowns', { accountId, discoveryId })
check('teardown created', teardown.ok === true, JSON.stringify(teardown.errors ?? []))

// The list is what the page reads, so the source has to be on it.
const list = await call('GET', `/api/media-studio/teardowns?accountId=${accountId}`)
const entry = (list.items ?? [])[0]
check('the teardown list answers', Boolean(entry))
check('every teardown carries its source', Boolean(entry?.source),
  entry?.source ? `platform=${entry.source.platform}` : 'missing')
if (entry?.source) {
  check('the source has the title', String(entry.source.title ?? '').includes('AI'), String(entry.source.title ?? '').slice(0, 24))
  check('the source has the cover', String(entry.source.cover ?? '').startsWith('http'), String(entry.source.cover ?? '').slice(0, 36))
  check('the source has the media URL', String(entry.source.mediaUrl ?? '').startsWith('https://'), String(entry.source.mediaUrl ?? '').slice(0, 30))
  check('the source keeps its original URL', String(entry.source.url ?? '').startsWith('https://'))
}

// A teardown made by hand, with no lead behind it, must not invent a source.
const manual = await call('POST', '/api/media-studio/teardowns', { accountId, title: '手写的拆解' })
check('a manual teardown has no source', manual.ok === true && manual.item?.source === null,
  String(manual.item?.source))

console.log(failures === 0 ? '\nPASS' : `\n${failures} failure(s)`)
if (failures) process.exitCode = 1
