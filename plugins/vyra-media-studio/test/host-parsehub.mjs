/**
 * The ParseHub routes, through the real HTTP handler.
 *
 * The adapter is already proven against the live CLI; this proves the wiring —
 * that a pasted link becomes a stored lead with its cover and media URL, that
 * the platform list reaches the page, and that a refusal is an answer rather
 * than a 500.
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

// A lead has to exist before anything can be added to it.
const created = await call('POST', '/api/media-studio/accounts', {
  name: '解析验收', who: '运营', situation: '要找对标', step: '先存线索', redLines: ['不写夸大承诺'],
})
check('account created', created.ok === true, JSON.stringify(created.errors ?? []))

// The platform catalogue the settings page reads.
const platforms = await call('GET', '/api/media-studio/parsehub/platforms')
check('platform list answers', platforms.ok === true && Array.isArray(platforms.platforms),
  `${platforms.platforms?.length ?? 0} platforms`)
check('the list covers Douyin and Zhihu',
  (platforms.platforms ?? []).some((p) => p.id === 'douyin') && (platforms.platforms ?? []).some((p) => p.id === 'zhihu'))

// Parsing a real link stores it as a lead.
const parsed = await call('POST', '/api/media-studio/discoveries/parse', {
  url: 'https://www.bilibili.com/video/BV1RMkUzJE46',
})
check('parse succeeds', parsed.ok === true, JSON.stringify(parsed.errors ?? []))
if (parsed.ok) {
  check('the parsed title survives', parsed.item.title.includes('AI'), parsed.item.title.slice(0, 26))
  check('the cover was carried through', String(parsed.saved?.cover ?? '').startsWith('http'),
    String(parsed.saved?.cover ?? '').slice(0, 34))
  check('the media URL was carried through', String(parsed.saved?.mediaUrl ?? '').startsWith('https://'),
    String(parsed.saved?.mediaUrl ?? '').slice(0, 34))
}

// The stored lead is readable through the ordinary list route, with the new fields.
const list = await call('GET', `/api/media-studio/discoveries?accountId=${created.account.id}`)
const stored = (list.items ?? []).find((entry) => entry.platform === 'bilibili')
check('the parsed lead is in the list', Boolean(stored))
if (stored) check('the list carries its cover', String(stored.cover ?? '').startsWith('http'))

// An unsupported link is a handled answer.
const refused = await call('POST', '/api/media-studio/discoveries/parse', { url: 'https://example.com/nope' })
check('an unsupported link is refused cleanly',
  refused.status === 200 && refused.ok === false && typeof refused.errors?.[0] === 'string',
  refused.errors?.[0])

console.log(failures === 0 ? '\nPASS' : `\n${failures} failure(s)`)
if (failures) process.exitCode = 1
