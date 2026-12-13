/**
 * Prove the fence admits a local client and still refuses a browser without an
 * origin — through the real handler, not just the pure function.
 *
 * The live failure this covers: every read worked and every write answered
 * 403 "来源不被允许". The pure-function tests pin the rule; this pins that the
 * rule is what the HTTP handler actually applies, including the diagnostic the
 * refusal now carries.
 */

import { Readable } from 'node:stream'

const plugin = await import('dsh-vyra-media-studio')

const routes = []
const refusals = []
const ctx = {
  logger: { info: () => {}, warn: (message, detail) => refusals.push([message, detail]), error: () => {} },
  storage: undefined,
  emit: () => {},
  effect: (factory) => { factory(); return () => {} },
  sessionController: undefined,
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

async function call(method, path, headers, body) {
  const stream = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  stream.method = method
  stream.url = path
  stream.headers = headers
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

const loopback = { host: '127.0.0.1:1' }

// 1. A local client: no Origin, no fetch metadata. This is the desktop shell.
const local = await call('POST', '/api/media-studio/accounts', loopback, {
  name: '本机客户端', who: '行政', situation: '甲', step: '乙', redLines: ['不写夸大承诺'],
})
check('a local client may write', local.ok === true, JSON.stringify(local.errors ?? []))

// 2. A browser write from this very page: the host page sends no `Origin` for a
//    same-origin request, so a local request that carries none must be admitted.
//    Refusing it would break every button on the page it is meant to protect.
const browser = await call('DELETE', '/api/media-studio/trash/__nope', {
  host: '127.0.0.1:1',
  'sec-fetch-site': 'same-origin',
})
// The fence let it through and the service answered "no such row": a 200 with
// `ok:false`, not a 403. The distinction matters — one is a working request, the
// other is the fence blocking the app's own writes.
check('a same-origin write from the page is admitted', browser.status === 200
  && browser.ok === false, JSON.stringify(browser))

// A same-site label with no Origin is another localhost page on another port,
// not this one, and it must not write.
const nearMiss = await call('DELETE', '/api/media-studio/trash/__nope', {
  host: '127.0.0.1:1',
  'sec-fetch-site': 'same-site',
})
check('a same-site write with no origin is refused', nearMiss.status === 403, JSON.stringify(nearMiss))
check('the refusal carries what it saw', typeof nearMiss.detail === 'string'
  && nearMiss.detail.includes('origin=(none)') && nearMiss.detail.includes('sec-fetch-site=same-site'),
  nearMiss.detail)

// 3. A cross-site label is refused outright, read or write.
const cross = await call('GET', '/api/media-studio/state', {
  host: '127.0.0.1:1',
  'sec-fetch-site': 'cross-site',
})
check('a cross-site read is refused', cross.status === 403)

// 4. The two loopback spellings pass for a write.
const mixed = await call('POST', '/api/media-studio/accounts/active', {
  host: '127.0.0.1:1',
  origin: 'http://localhost:1',
}, { accountId: 'x' })
check('localhost and 127.0.0.1 are one origin', mixed.status !== 403, JSON.stringify(mixed))

// 5. A real cross-origin write is refused.
const alien = await call('POST', '/api/media-studio/accounts', {
  host: '127.0.0.1:1',
  origin: 'https://attacker.example',
}, { name: 'x' })
check('a foreign origin is refused', alien.status === 403)

console.log(failures === 0 ? '\nPASS' : `\n${failures} failure(s)`)
if (failures) process.exitCode = 1
