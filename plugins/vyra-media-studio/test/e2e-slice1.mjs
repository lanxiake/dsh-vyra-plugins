/**
 * End-to-end smoke test: boot the plugin's `apply` against a stub context,
 * then drive the real HTTP handler through the same paths the browser uses.
 *
 * This is the check that a slice is actually wired: the store opened a real
 * SQLite file, the routes answer, and the answers survive a restart.
 */

import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'

import { apply } from '../index.js'

const root = mkdtempSync(join(tmpdir(), 'ms-e2e-'))
const file = join(root, 'studio.db')

/** A context with just enough surface for `apply`. */
function makeContext() {
  const routes = []
  const effects = []
  return {
    routes,
    effects,
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    // No storage hub: this context proves the plugin also runs without one.
    storage: undefined,
    emit: () => {},
    effect(factory) { effects.push(factory); return () => {} },
    webServer: {
      bindHost: '127.0.0.1:53801',
      register({ kind, path, handler }) {
        routes.push({ kind, prefix: path, handler })
        return async () => {}
      },
    },
  }
}

function request(method, path, body) {
  const stream = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  stream.method = method
  stream.url = path
  stream.headers = {
    host: '127.0.0.1:53801',
    origin: 'http://127.0.0.1:53801',
    'content-type': 'application/json',
  }
  stream.destroy = () => {}
  return stream
}

function response() {
  const state = { status: 0, body: '' }
  return {
    state,
    writeHead(status) { state.status = status },
    end(body) { state.body = body },
  }
}

async function call(ctx, method, path, body) {
  const { handler } = ctx.routes[0]
  const res = response()
  await handler(request(method, path, body), res)
  return { status: res.state.status, ...JSON.parse(res.state.body || '{}') }
}

const check = (label, condition, detail) => {
  if (!condition) {
    console.error(`FAIL ${label}`, detail ?? '')
    process.exitCode = 1
  } else {
    console.log(`ok   ${label}`)
  }
}

let ctx
try {
  ctx = makeContext()
  apply(ctx, { file })
  // `apply` hands the async boot off to the host; wait for the route to appear.
  for (let attempt = 0; attempt < 100 && ctx.routes.length === 0; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  check('plugin boots and creates the database file', existsSync(file))
  // The plugin now mounts two prefixes: the API and the download folder the
  // reader plays saved media from. The API must be first, because the host
  // matches prefixes in registration order.
  check('registers the API prefix first', ctx.routes.length === 2
    && ctx.routes[0].kind === 'prefix' && ctx.routes[0].prefix === '/api/media-studio'
    && ctx.routes[1].prefix === '/api/media-studio-files')

  const empty = await call(ctx, 'GET', '/api/media-studio/state')
  check('state answers with no account', empty.status === 200 && empty.ok === true && empty.activeAccountId === null)

  const shouldFail = await call(ctx, 'POST', '/api/media-studio/accounts', {
    name: '号', who: '', situation: '处境', step: '步骤', redLines: ['不写夸大承诺'],
  })
  check('refuses an incomplete positioning sentence', shouldFail.ok === false && shouldFail.errors.join(' ').includes('who'))

  const created = await call(ctx, 'POST', '/api/media-studio/accounts', {
    name: '我的号', who: '行政岗', situation: '周一要交报表', step: '把表跑通', redLines: ['不写夸大承诺'],
  })
  check('creates an account', created.ok === true && !!created.account?.id)
  check('the new account becomes active', created.account?.id && (await call(ctx, 'GET', '/api/media-studio/state')).activeAccountId === created.account.id)

  const accountId = created.account.id
  const persona = await call(ctx, 'POST', '/api/media-studio/assets/persona', {
    accountId, name: '报表岗行政', role: '行政', words: '周报怎么自动汇总',
  })
  check('creates an audience', persona.ok === true && persona.item?.name === '报表岗行政')
  check('splits the original words', JSON.stringify(persona.item?.words) === JSON.stringify(['周报怎么自动汇总']))

  const hook = await call(ctx, 'POST', '/api/media-studio/assets/hook', {
    accountId, text: '两小时的表现在五分钟', attention: 'gap',
  })
  check('creates a hook', hook.ok === true)

  const longHook = await call(ctx, 'POST', '/api/media-studio/assets/hook', {
    accountId, text: '一'.repeat(26), attention: 'gap',
  })
  check('refuses a hook over 25 characters', longHook.ok === false)

  const listed = await call(ctx, 'GET', `/api/media-studio/assets/persona?accountId=${accountId}`)
  check('lists one audience', listed.ok === true && listed.items.length === 1)

  const removed = await call(ctx, 'DELETE', `/api/media-studio/assets/persona/${persona.item.id}`)
  check('deletes an audience', removed.ok === true)

  const refused = await call(ctx, 'GET', '/api/media-studio/nope')
  check('unknown route answers 404', refused.status === 404)

  // Restart: a second context on the same file must see the account.
  const second = makeContext()
  apply(second, { file })
  for (let attempt = 0; attempt < 100 && second.routes.length === 0; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  const afterRestart = await call(second, 'GET', '/api/media-studio/state')
  check('data survives a restart', afterRestart.accounts?.length === 1 && afterRestart.accounts[0].name === '我的号')
} finally {
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  } catch {
    // Windows may hold the WAL file for a moment.
  }
}