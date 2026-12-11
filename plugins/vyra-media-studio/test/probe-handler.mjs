/**
 * Drive the plugin's own HTTP handler in-process, over a fake request.
 *
 * The point is to see the status line and body the host would send, without the
 * host: every route is exercised through the same fence, body reader and error
 * envelope a browser goes through, so a failure here is a failure there.
 *
 * Run: DeepSeek Harness.exe test/probe-handler.mjs
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { buildRoutes } from '../lib/api.js'
import { API_PREFIX, createHandler } from '../lib/routes.js'
import { createSqliteBackend } from '../lib/backend/sqlite.js'
import { descriptor, openStore } from '../lib/store.js'
import { createService } from '../lib/service.js'

/**
 * The real service over a throwaway database.
 *
 * A hand-written stub would answer whatever this file expected; the point of
 * this probe is to find out what the shipped code does, so it runs the shipped
 * service against a temporary store.
 */
const root = await mkdtemp(join(tmpdir(), 'ms-probe-'))
const backend = createSqliteBackend({ file: join(root, 'probe.db') })
const store = await openStore(await backend.kv.open(descriptor))
const service = createService(store)
const { account } = await service.saveAccount({
  name: '测试账号', who: '做内容的', situation: '周一', step: '写周报', redLines: ['不吹'],
})

const handler = createHandler({
  routes: buildRoutes(service, { probe: async () => ({ installed: false }) }),
  bindHost: () => '127.0.0.1:63619',
})

/** One request, answered as the host would answer it. */
async function call(method, path, { headers = {}, body } = {}) {
  // The host strips its prefix before handing the request over, so the handler
  // only ever sees the part after it. Passing the bare path here is the same
  // contract, and gets it wrong in the same way if the prefix handling drifts.
  const url = `${API_PREFIX}${path}`
  const chunks = []
  let status = 0
  let heads = {}
  const res = {
    writeHead(code, h) { status = code; heads = h ?? {} },
    end(chunk) { if (chunk) chunks.push(Buffer.from(chunk)) },
    write(chunk) { chunks.push(Buffer.from(chunk)); return true },
    on() { return this },
    once() { return this },
    removeListener() { return this },
  }
  const req = {
    method,
    url,
    headers: { host: '127.0.0.1:63619', ...headers },
    on() { return this },
    removeListener() { return this },
  }
  // `readBody` binds listeners and then resumes the stream, so a body arrives
  // as one chunk after the handler asked for it.
  const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body))
  req.on = function on(event, handler) {
    if (event === 'data' && payload) setImmediate(() => handler(payload))
    if (event === 'end') setImmediate(() => { if (payload) setImmediate(() => handler()) ; else handler() })
    if (event === 'error') { /* never fails */ }
    return req
  }
  await handler(req, res)
  // Delivery is scheduled, so wait for the looping answer to land.
  for (let i = 0; i < 20 && chunks.length === 0; i += 1) {
    await new Promise((done) => setTimeout(done, 5))
  }
  return { status, heads, body: Buffer.concat(chunks).toString() }
}

const local = { origin: 'http://127.0.0.1:63619', 'sec-fetch-site': 'same-origin' }

let failed = 0
const check = (label, ok, detail) => {
  if (!ok) failed += 1
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok || !detail ? '' : ` — ${detail}`}`)
}

// The page's first request, and the one every write depends on.
const state = await call('GET', '/state', { headers: local })
check('GET /state answers 200', state.status === 200, `${state.status} ${state.body.slice(0, 120)}`)
check('GET /state is JSON', /^\{/u.test(state.body), state.body.slice(0, 80))

// A cross-site request is refused, and the refusal names what it saw.
const cross = await call('GET', '/state', {
  headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
})
check('a cross-site request is refused', cross.status === 403, String(cross.status))

// An unknown path is a clean 404 envelope, not a crash.
const missing = await call('GET', '/nope', { headers: local })
check('an unknown path answers 404', missing.status === 404, String(missing.status))

// A real lead, then the batch path against it — the one the toolbar drives.
const lead = await call('POST', '/discoveries', {
  headers: local,
  body: { accountId: account.id, title: '一条线索', url: 'https://example.com/a' },
})
check('a pasted lead is stored', lead.status === 200 && /"ok":true/u.test(lead.body), lead.body.slice(0, 160))
const leadId = JSON.parse(lead.body).item?.id

const bulk = await call('POST', '/discoveries/bulk', { headers: local, body: { action: 'nonsense', ids: [] } })
check('an unknown batch action is refused with a reason', bulk.status === 200 && /未知的批量操作/u.test(bulk.body), bulk.body.slice(0, 120))

const empty = await call('POST', '/discoveries/bulk', { headers: local, body: { action: 'delete', ids: [] } })
check('an empty batch says nothing was picked', empty.body.includes('先选几条'), empty.body.slice(0, 120))

const ignored = await call('POST', '/discoveries/bulk', { headers: local, body: { action: 'status', ids: [leadId], status: 'ignored' } })
check('a batch status moves the row', ignored.body.includes('"updated":1'), ignored.body.slice(0, 120))

const deleted = await call('POST', '/discoveries/bulk', { headers: local, body: { action: 'delete', ids: [leadId] } })
check('a batch delete removes the row', deleted.body.includes('"removed":1'), deleted.body.slice(0, 120))

// The reader's local-file route must say "nothing downloaded yet", not crash.
const localFile = await call('GET', '/discoveries/nope/local', { headers: local })
check('the local-file route answers for an unknown lead', localFile.status === 200 && /找不到这条线索/u.test(localFile.body), localFile.body.slice(0, 160))

// The AI plan without a model must answer honestly, not throw.
const plan = await call('POST', '/research/plan', { headers: local, body: { question: '闲鱼插件' } })
check('the AI plan answers without a model service', plan.status === 200 && /模型服务/u.test(plan.body), plan.body.slice(0, 160))

await backend.close()
await rm(root, { recursive: true, force: true }).catch(() => {})

console.log(failed === 0 ? '\nhandler ok' : `\n${failed} handler problem(s)`)
if (failed) process.exitCode = 1
