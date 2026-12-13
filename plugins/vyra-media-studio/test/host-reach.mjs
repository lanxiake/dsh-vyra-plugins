/**
 * The reach settings routes, driven through the real HTTP handler.
 *
 * `catalog` and `setChannel` are thin wrappers over the CLI, so the risk is not
 * the logic — it is the wiring: a route that never reaches the bridge, or a
 * refusal that arrives as a 500 instead of as an answer with a reason.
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
  stream.headers = { host: '127.0.0.1:1', origin: 'http://127.0.0.1:1', 'sec-fetch-site': 'same-origin' }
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

// 1. The catalogue. The CLI is installed on this machine, so this is a live read.
const catalog = await call('GET', '/api/media-studio/reach/channels')
check('the catalogue answers', catalog.status === 200 && catalog.ok === true, String(catalog.status))
check('the catalogue reports the CLI as installed', catalog.installed === true)
check('every channel carries what the page draws', Array.isArray(catalog.channels)
  && catalog.channels.every((c) => typeof c.name === 'string'
    && typeof c.enabled === 'boolean'
    && typeof c.level === 'string'
    && Array.isArray(c.actions)), `${catalog.channels?.length ?? 0} channels`)
check('at least one channel is on', (catalog.channels ?? []).some((c) => c.enabled))

// 2. A bad channel name is refused before any process is spawned.
const bad = await call('POST', '/api/media-studio/reach/channels/!!bad!!', { enabled: true })
check('a malformed channel name is refused', bad.ok === false, bad.errors?.[0])

// 3. Turning on a channel that is already on is idempotent, not an error.
const enabled = (catalog.channels ?? []).find((c) => c.enabled)
if (enabled) {
  const again = await call('POST', `/api/media-studio/reach/channels/${enabled.name}`, { enabled: true })
  check(`re-enabling ${enabled.name} answers instead of throwing`, again.status === 200, again.errors?.[0])
}

console.log(failures === 0 ? '\nPASS' : `\n${failures} failure(s)`)
if (failures) process.exitCode = 1
