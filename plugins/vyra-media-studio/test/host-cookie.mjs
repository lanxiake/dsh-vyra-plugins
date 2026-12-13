/**
 * The cookie routes, through the real handler.
 *
 * The file format is already proven against the CLI (`live-parsehub-cookie`).
 * What is left is the wiring: a page posts a cookie, the route writes it, and
 * the listing says so — without ever echoing the value back.
 */

import { Readable } from 'node:stream'

import { listStored } from '../lib/bridge/parsehub-cookie.js'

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

const wasSet = (await listStored()).platforms.includes('zhihu')

// The catalogue carries both halves: what exists, and what is logged in.
const catalogue = await call('GET', '/api/media-studio/parsehub/platforms')
check('the catalogue answers', catalogue.ok === true && Array.isArray(catalogue.platforms),
  `${catalogue.platforms?.length ?? 0} platforms`)
check('it carries the cookie state', Array.isArray(catalogue.withCookie))
check('it names the config directory', typeof catalogue.cookieDirectory === 'string',
  catalogue.cookieDirectory)

const marker = 'probe=route; v=1'
const saved = await call('POST', '/api/media-studio/parsehub/cookie', { platform: 'zhihu', cookie: marker })
check('saving a cookie answers ok', saved.ok === true, JSON.stringify(saved.errors ?? []))
check('the saved list mentions the platform', (saved.platforms ?? []).includes('zhihu'))

const after = await call('GET', '/api/media-studio/parsehub/platforms')
check('the catalogue now reports the login', (after.withCookie ?? []).includes('zhihu'))
check('the value is never echoed back', !JSON.stringify(after).includes('probe=route'))

const cleared = await call('DELETE', '/api/media-studio/parsehub/cookie/zhihu')
check('clearing answers ok', cleared.ok === true, JSON.stringify(cleared.errors ?? []))
check('the platform is gone from the list', !(cleared.platforms ?? []).includes('zhihu'))

// Refusals are answers, not 500s.
const empty = await call('POST', '/api/media-studio/parsehub/cookie', { platform: 'zhihu', cookie: '   ' })
check('an empty cookie is refused', empty.status === 200 && empty.ok === false, empty.errors?.[0])
const bad = await call('POST', '/api/media-studio/parsehub/cookie', { platform: '../x', cookie: 'y' })
check('a traversal attempt is refused', bad.ok === false, bad.errors?.[0])

if (wasSet) console.log('note: this machine had a zhihu cookie; it was replaced and then cleared')

console.log(failures === 0 ? '\nPASS' : `\n${failures} failure(s)`)
if (failures) process.exitCode = 1
