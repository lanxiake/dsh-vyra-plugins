/**
 * Verify the plugin boots under the harness runtime with the real-shaped
 * storage hub attached, and that it registers its backend there.
 *
 * This mirrors what the host will do after a restart, so a pass here means the
 * remaining step is only the restart itself.
 */

import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'

const plugin = await import('dsh-vyra-media-studio')
console.log('inject declaration:', JSON.stringify(plugin.inject))

const root = mkdtempSync(join(tmpdir(), 'ms-hub-'))
const file = join(root, 'media_studio.db')

const routes = []
const registered = []
const ctx = {
  logger: {
    info: (m) => console.log('  info:', m),
    warn: (m, e) => console.log('  warn:', m, e?.message ?? ''),
    error: (m, e) => console.log('  error:', m, e?.message ?? ''),
  },
  // The hub as the host actually exposes it: a backend registry plus data forms.
  storage: {
    backend: {
      register(name, backend) { registered.push({ name, backend }); return () => {} },
      get(name) { return registered.find((entry) => entry.name === name)?.backend },
      names() { return registered.map((entry) => entry.name) },
    },
    mount() { throw new Error('unused in this probe') },
  },
  emit: () => {},
  effect: (factory) => { factory(); return () => {} },
  webServer: {
    bindHost: '127.0.0.1:1',
    register({ kind, path, handler }) { routes.push({ kind, path, handler }); return async () => {} },
  },
}

plugin.apply(ctx, { file })
for (let i = 0; i < 150 && routes.length === 0; i += 1) await new Promise((r) => setTimeout(r, 20))

console.log('registered backends:', registered.map((entry) => entry.name).join(', ') || '(none)')
console.log('routes:', routes.map((entry) => entry.path).join(', ') || '(none)')

const trace = (() => { try { return readFileSync(`${file}.trace`, 'utf8') } catch { return '' } })()
process.stdout.write(trace)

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
console.log('create account:', created.ok)
console.log('PASS:', registered.length === 1 && routes.length === 1 && created.ok === true)

try { rmSync(root, { recursive: true, force: true, maxRetries: 5 }) } catch {}