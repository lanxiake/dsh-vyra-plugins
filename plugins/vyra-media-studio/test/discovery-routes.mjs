/**
 * Drive the plugin's handler in-process, over a fake request, for the routes
 * the rebuilt discovery page depends on.
 *
 * The live host serves the old build until it is restarted, and the gateway in
 * front of it answers 400 for some paths before the plugin ever sees them. A
 * handler-level call is the only way to check "does this route exist and what
 * does it answer" without guessing which layer said no.
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { buildRoutes } from '../lib/api.js'
import { API_PREFIX, createHandler } from '../lib/routes.js'
import { createSqliteBackend } from '../lib/backend/sqlite.js'
import { descriptor, openStore } from '../lib/store.js'
import { createService } from '../lib/service.js'
import * as reach from '../lib/bridge/agent-reach.js'

const root = await mkdtemp(join(tmpdir(), 'ms-discovery-'))
const backend = createSqliteBackend({ file: join(root, 'probe.db') })
const store = await openStore(await backend.kv.open(descriptor))
const service = createService(store)
const { account } = await service.saveAccount({
  name: '发现页验收', who: '做闲鱼虚拟商品的人', situation: '买家拍下要发货', step: '手动发网盘链接',
  tone: '像真人', redLines: ['不写夸大承诺'],
})

const handler = createHandler({
  // The real bridge: a stub would answer whatever this file expected, and the
  // question here is what the shipped search actually returns.
  routes: buildRoutes(service, reach),
  bindHost: () => '127.0.0.1:1',
})

/** One request, answered as the host would answer it. */
async function call(method, path, { body } = {}) {
  const url = `${API_PREFIX}${path}`
  const chunks = []
  let status = 0
  const res = {
    writeHead(code) { status = code },
    end(chunk) { if (chunk) chunks.push(Buffer.from(chunk)) },
    write(chunk) { chunks.push(Buffer.from(chunk)); return true },
    on() { return this },
    once() { return this },
    removeListener() { return this },
  }
  const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body))
  const req = {
    method,
    url,
    headers: { host: '127.0.0.1:1', origin: 'http://127.0.0.1:1' },
    removeListener() { return this },
  }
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

// 1. The boards route exists and answers the page's shape.
const trends = await call('GET', '/trends')
check('GET /trends answers 200', trends.status === 200, `${trends.status}`)
check('it returns a board list', Array.isArray(trends.json?.boards), `${trends.json?.boards?.length ?? 0} 个榜`)
for (const board of trends.json?.boards ?? []) {
  check(`  ${board.label} ${board.ok ? '读到了' : '没读到但给了原因'}`,
    board.ok ? Array.isArray(board.items) && board.items.length > 0 : typeof board.reason === 'string',
    board.ok ? `${board.items.length} 条，首条 ${String(board.items[0]?.metric ?? '').slice(0, 24)}`
      : board.reason)
}
check('one board failing does not blank the answer', trends.json?.ok === (
  (trends.json?.boards ?? []).some((b) => b.ok)), 'ok 反映「至少一个榜读到」')

// 2. A search stores the body, which is what makes "有全文" true.
const search = await call('POST', '/discoveries/search', {
  body: { accountId: account.id, query: '闲鱼虚拟资料 全流程', channels: ['web'] },
})
check('search answers', search.status === 200 && typeof search.json?.ok === 'boolean',
  `${search.json?.results?.[0]?.count ?? 0} 条`)
const withBody = (search.json?.items ?? []).filter((item) => String(item.body ?? '').length > 0)
check('search results carry their body into the store', withBody.length > 0,
  `${withBody.length}/${(search.json?.items ?? []).length} 条带正文，最长 ${Math.max(0, ...withBody.map((i) => i.body.length))} 字`)

// 3. The reader endpoint still works on one of them.
const first = (search.json?.items ?? []).find((item) => item.url)
if (first) {
  const read = await call('POST', '/discoveries/read', { body: { accountId: account.id, url: first.url } })
  check('read answers for a stored result', typeof read.json?.ok === 'boolean',
    read.json?.ok ? `via ${read.json.via ?? 'body'}` : (read.json?.errors ?? []).join('；'))
}

await backend.close()
await rm(root, { recursive: true, force: true }).catch(() => {})

console.log(failed === 0 ? '\ndiscovery routes ok' : `\n${failed} problem(s)`)
process.exitCode = failed === 0 ? 0 : 1
