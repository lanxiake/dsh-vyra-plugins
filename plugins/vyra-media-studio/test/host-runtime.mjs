/**
 * Load the plugin exactly as the host would and exercise one full slice-1 flow.
 *
 * This runs under the harness's own Node runtime (`ELECTRON_RUN_AS_NODE`), not
 * a plain `node`, so `node:sqlite`, the module resolution, and the ESM loader
 * are the same ones the host uses. A pass here means the remaining gap is a
 * host restart, not a code defect.
 */

import { appendFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'

const plugin = await import('dsh-vyra-media-studio')
console.log('module keys:', Object.keys(plugin).join(', '))
console.log('default export:', plugin.default ? Object.keys(plugin.default).join(', ') : '(none)')

const root = mkdtempSync(join(tmpdir(), 'ms-host-'))
const file = join(root, 'media_studio.db')

const routes = []
const ctx = {
  logger: {
    info: (m) => console.log('  info:', m),
    warn: (m, e) => console.log('  warn:', m, e?.message ?? ''),
    error: (m, e) => console.log('  error:', m, e?.message ?? ''),
  },
  storage: undefined,
  emit: () => {},
  effect: (factory) => { factory(); return () => {} },
  webServer: {
    bindHost: '127.0.0.1:1',
    register({ kind, path, handler }) { routes.push({ kind, path, handler }); return async () => {} },
  },
}

plugin.apply(ctx, { file })

for (let i = 0; i < 100 && routes.length === 0; i += 1) await new Promise((r) => setTimeout(r, 20))
console.log('routes registered:', routes.length, routes[0]?.path)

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

const created = await call('POST', '/api/media-studio/accounts', {
  name: '我的号', who: '行政岗', situation: '周一要交报表', step: '把表跑通', redLines: ['不写夸大承诺'],
})
console.log('create account:', created.ok, created.account?.id ? 'id ok' : created.errors)

const accountId = created.account.id
const persona = await call('POST', '/api/media-studio/assets/persona', { accountId, name: '报表岗行政', role: '行政' })
console.log('create persona:', persona.ok)

const state = await call('GET', '/api/media-studio/state')
console.log('state counts:', JSON.stringify(state.counts))

// The floating assistant must answer "unavailable" on a host with no
// `sessionController` rather than throwing or pretending to work: a stripped
// build is a real configuration, and a 500 would look like a plugin bug.
const noChat = await call('GET', '/api/media-studio/chat/state')
console.log('chat without a session service:', noChat.unavailable === true ? 'reported unavailable' : `WRONG: ${JSON.stringify(noChat)}`)

// The persisted file must be readable by a separate handle right now.
const { DatabaseSync } = await import('node:sqlite')
const db = new DatabaseSync(file, { readOnly: true })
const rows = db.prepare('SELECT tbl, key FROM records').all()
const unit = db.prepare('SELECT key, value FROM _unit').all()
db.close()
console.log('on disk — unit:', JSON.stringify(unit), 'records:', rows.length)
// One account, one persona, and the global slot holding the active account.
const persisted = new Set(rows.map((row) => row.tbl))
console.log('persisted tables:', [...persisted].join(', '))
console.log('PASS:', existsSync(file) && unit.length === 1 && persisted.has('accounts') && persisted.has('personas'))

try { rmSync(root, { recursive: true, force: true, maxRetries: 5 }) } catch {}