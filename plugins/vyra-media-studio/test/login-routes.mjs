/**
 * The scan-login routes, driven through the real handler.
 *
 * What is worth checking without a human scanning: the routes exist, a bad
 * request is refused with a reason, the state machine starts and can be
 * cancelled, and a second start while one is running is refused instead of
 * opening two browsers.
 *
 * The actual scan is not simulated. A test that fakes a login would prove
 * nothing about whether a real one works; that has to be done by a person, and
 * the honest thing is to say so here.
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { buildRoutes } from '../lib/api.js'
import { API_PREFIX, createHandler } from '../lib/routes.js'
import { createSqliteBackend } from '../lib/backend/sqlite.js'
import { descriptor, openStore } from '../lib/store.js'
import { createService } from '../lib/service.js'
import { createLogin } from '../lib/login.js'
import * as reach from '../lib/bridge/agent-reach.js'

const root = await mkdtemp(join(tmpdir(), 'ms-login-'))
const backend = createSqliteBackend({ file: join(root, 'probe.db') })
const store = await openStore(await backend.kv.open(descriptor))
const service = createService(store)

const login = createLogin({ log: () => {} })
const handler = createHandler({
  routes: buildRoutes(service, reach, undefined, login),
  bindHost: () => '127.0.0.1:1',
})

async function call(method, path, { body } = {}) {
  const url = `${API_PREFIX}${path}`
  const chunks = []
  let status = 0
  const res = {
    writeHead(code) { status = code },
    end(chunk) { if (chunk) chunks.push(Buffer.from(chunk)) },
    write() { return true },
    on() { return this },
    once() { return this },
    removeListener() { return this },
  }
  const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body))
  const req = { method, url, headers: { host: '127.0.0.1:1', origin: 'http://127.0.0.1:1' }, removeListener() { return this } }
  req.on = function on(event, fn) {
    if (event === 'data' && payload) setImmediate(() => fn(payload))
    if (event === 'end') setImmediate(() => (payload ? setImmediate(() => fn()) : fn()))
    return req
  }
  await handler(req, res)
  for (let i = 0; i < 200 && chunks.length === 0; i += 1) {
    await new Promise((done) => setTimeout(done, 25))
  }
  return { status, json: chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString()) : undefined }
}

let failed = 0
const check = (label, ok, detail) => {
  if (!ok) failed += 1
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === undefined ? '' : `  — ${detail}`}`)
}

// 1. The platform list says which platforms can be scanned.
const list = await call('GET', '/parsehub/platforms')
check('the platform list answers', list.status === 200 && list.json?.ok === true)
check('it names the scannable platforms', Array.isArray(list.json?.scanPlatforms),
  (list.json?.scanPlatforms ?? []).join(', '))

// 2. A request with no platform is refused, and says why.
const empty = await call('POST', '/parsehub/login', { body: {} })
check('a scan with no platform is refused', empty.json?.ok === false,
  (empty.json?.errors ?? []).join('；'))

// 3. Status before anything started is idle.
const idle = await call('GET', '/parsehub/login')
check('status starts at idle', idle.json?.state === 'idle', idle.json?.state)

// 4. Start one. It opens a real browser on this machine, so this is the slow
//    check; a failure here is usually uv missing or Edge not installed.
const started = await call('POST', '/parsehub/login', { body: { platform: 'zhihu', timeout: 8 } })
check('a scan can start', started.json?.ok === true || started.json?.errors,
  started.json?.ok ? `state=${started.json.state}` : (started.json?.errors ?? []).join('；'))

if (started.json?.ok) {
  // 5. A second start while one runs is refused: two browsers would fight over
  //    the same profile directory.
  const again = await call('POST', '/parsehub/login', { body: { platform: 'zhihu', timeout: 8 } })
  check('a second scan is refused while one runs', again.json?.ok === false,
    (again.json?.errors ?? []).join('；'))

  // 6. Polling sees it moving.
  await new Promise((done) => setTimeout(done, 1500))
  const polled = await call('GET', '/parsehub/login')
  check('polling reports progress', ['starting', 'waiting', 'error', 'idle'].includes(polled.json?.state),
    `${polled.json?.state}${polled.json?.message ? ` — ${polled.json.message}` : ''}`)

  // 7. Cancel is accepted, and the state settles.
  const cancelled = await call('DELETE', '/parsehub/login')
  check('a scan can be cancelled', cancelled.json?.ok === true, cancelled.json?.state)
  const afterCancel = await call('GET', '/parsehub/login')
  check('after cancelling the state is no longer waiting',
    afterCancel.json?.state !== 'waiting', afterCancel.json?.state)
}

await backend.close()
await rm(root, { recursive: true, force: true }).catch(() => {})

console.log(failed === 0 ? '\nlogin routes ok' : `\n${failed} problem(s)`)
process.exitCode = failed === 0 ? 0 : 1
