import { strict as assert } from 'node:assert'
import { after, beforeEach, test } from 'node:test'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from '../lib/store.mjs'
import { createRoutes } from '../lib/routes.mjs'

// The routes are exercised over a real `node:http` listener and a real `fetch`:
// the fence reads `origin` and `host` off an actual request, and the size cap
// depends on how a real body arrives, so a hand-built `req` would test the
// handler against a fiction of the two.
//
// The fence is given a loopback `bindHost`, so the requests `fetch` makes (and
// the `http://127.0.0.1:<port>` origins this file sends) are exactly what the
// browser sends to the shipped listener.

const PREFIX = '/vyra-workbench/api'

/** The template list the injected `templates()` answers with — never fetched. */
const TEMPLATES = [{ id: 'starter', title: { zh: 't' }, members: [{ name: 'dsh-vyra-free-model', required: true }] }]

const workbench = (id, extra = {}) => ({
  schema: 'vyra.workbench/1',
  id,
  title: { zh: id },
  members: [{ name: 'dsh-vyra-free-model' }, { name: 'dsh-vyra-file-manager', enabled: false }],
  ...extra,
})

/** Every test gets its own root, server, store and logger, torn down afterwards. */
let root
let store
let server
let base
let logged

const open = []

/** Start a listener whose handler is the real `createRoutes`. */
async function listen() {
  root = mkdtempSync(join(tmpdir(), 'wb-routes-'))
  store = createStore({ root })
  logged = []
  server = createServer(createRoutes({
    root,
    templates: () => TEMPLATES,
    log: (error) => logged.push(error),
  }))
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  base = `http://127.0.0.1:${server.address().port}${PREFIX}`
  open.push(server)
}

// One listener per test would otherwise stay open until the process exits and
// the run would never end; `after` is the file's own teardown seat.
after(() => {
  for (const each of open) {
    each.closeAllConnections()
    each.close()
  }
})

beforeEach(listen)

// Every request carries the same-origin `Origin` unless a test says otherwise;
// that is what a browser's own `fetch` sends for a write.
function request(method, path, { body, origin = base.slice(0, -PREFIX.length), headers = {} } = {}) {
  return fetch(`${base}${path}`, {
    method,
    headers: {
      ...(origin === false ? {} : { origin }),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  })
}

/** A write that must succeed, so a later assertion fails on its own reason. */
async function put(id, document = workbench(id)) {
  const response = await request('PUT', `/workbenches/${id}`, { body: document })
  assert.equal(response.status, 200, `PUT ${id} should succeed`)
  return response.json()
}

const defineFile = (id) => join(root, 'workbenches', `${id}.json`)
/** The snapshot file names under `history/<id>/`, or `[]` when none exist yet. */
const snapshotsOf = (id) => {
  const directory = join(root, 'history', id)
  return existsSync(directory) ? readdirSync(directory).sort() : []
}
const readState = () => JSON.parse(readFileSync(join(root, 'state.json'), 'utf8'))

/**
 * A PUT over a raw socket, so the status line and body are readable even when
 * the server cuts the connection.
 * @param body - the payload.
 * @param options.chunked - send it with `Transfer-Encoding: chunked` and no
 *   `Content-Length`, which is the streaming shape of the same over-cap upload.
 * @param options.declaredLength - claim this length and send nothing, to prove
 *   the header alone is refused (no allocation is ever attempted).
 */
function rawPut(body, { chunked = false, declaredLength } = {}) {
  return new Promise((resolve) => {
    const port = server.address().port
    const socket = connect(port, '127.0.0.1', () => {
      const head = [
        `PUT ${PREFIX}/workbenches/w1 HTTP/1.1`,
        `Host: 127.0.0.1:${port}`,
        `Origin: http://127.0.0.1:${port}`,
        'Content-Type: application/json',
        chunked ? 'Transfer-Encoding: chunked' : `Content-Length: ${declaredLength ?? Buffer.byteLength(body)}`,
        'Connection: close',
        '',
        '',
      ].join('\r\n')
      socket.write(head)
      if (declaredLength !== undefined) {
        // Deliberately no body: the refusal must come from the header.
      } else if (chunked) {
        // One chunk past the cap is enough: the server must refuse at the byte
        // that crosses it and never wait for the rest.
        socket.write(`${Buffer.byteLength(body).toString(16)}\r\n${body}\r\n0\r\n\r\n`)
      } else {
        socket.write(body)
      }
    })
    let seen = ''
    socket.on('data', (chunk) => { seen += chunk.toString('utf8') })
    // A cut connection ends the socket without draining its pending writes into
    // `data` handlers in the same tick, so the answer is collected on a short
    // timer after the socket closes rather than when the close event fires.
    socket.once('close', () => {
      setTimeout(() => {
        const split = seen.indexOf('\r\n\r\n')
        resolve({ status: split === -1 ? seen : seen.slice(0, split), body: split === -1 ? '' : seen.slice(split + 4) })
      }, 25)
    })
    socket.on('error', () => {})
  })
}

// 1
test('PUT stores the workbench, writes it to disk and takes a snapshot', async () => {
  const response = await request('PUT', '/workbenches/w1', { body: workbench('w1') })
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.ok, true)
  assert.equal(body.workbench.id, 'w1')
  assert.deepEqual(body.stripped, [])

  assert.equal(existsSync(defineFile('w1')), true, 'workbenches/w1.json exists')
  assert.equal(JSON.parse(readFileSync(defineFile('w1'), 'utf8')).title.zh, 'w1')

  // A new id has nothing to snapshot yet, so the snapshot is taken by the write
  // that replaces it — and then `history/w1/` holds exactly that one file, which
  // is the state `undo` walks back to.
  assert.deepEqual(snapshotsOf('w1'), [], 'nothing to snapshot before the first write')
  const before = snapshotsOf('w1')
  await put('w1', workbench('w1', { title: { zh: 't2' } }))
  const after = snapshotsOf('w1')
  assert.equal(after.length, before.length + 1, 'history/w1/ gained exactly one snapshot')
  assert.match(after.at(-1), /^\d{4}-\d{2}-\d{2}T/u, 'the snapshot is named for the moment it was taken')
  // And it holds the version that was replaced, not the one now on disk.
  assert.equal(JSON.parse(readFileSync(join(root, 'history', 'w1', after.at(-1)), 'utf8')).title.zh, 'w1')
})

// 2
test('a write without a same-origin Origin is refused and touches nothing', async () => {
  // Every write method is checked, not only PUT: the fence lives in one place,
  // and a route added later must not be able to forget it.
  for (const method of ['PUT', 'POST', 'DELETE', 'PATCH']) {
    const response = await request(method, '/workbenches/w1', { body: workbench('w1'), origin: false })
    assert.equal(response.status, 403, `${method} without Origin is forbidden`)
    assert.equal((await response.json()).error.code, 'forbidden')
  }

  const foreign = await request('PUT', '/workbenches/w1', { body: workbench('w1'), origin: 'https://evil.example' })
  assert.equal(foreign.status, 403)
  assert.equal((await foreign.json()).error.code, 'forbidden')

  // Same host, different port is a different origin, and is refused.
  const host = base.slice(0, -PREFIX.length).replace(/:\d+$/u, '')
  const portMismatch = await request('PUT', '/workbenches/w1', { body: workbench('w1'), origin: `${host}:9` })
  assert.equal(portMismatch.status, 403, 'a same-host, different-port Origin is refused')

  assert.equal(existsSync(join(root, 'workbenches')), false, 'no directory was created')
  // The fence runs before the body is read, so even a write by another method
  // leaves nothing behind.
  assert.equal((await request('DELETE', '/workbenches/w1', { origin: false })).status, 403)
})

// 3
test('an id that is not a workbench id is refused with 400', async () => {
  const escape = await request('PUT', '/workbenches/..%2Fevil', { body: workbench('w1') })
  assert.equal(escape.status, 400)
  assert.equal((await escape.json()).error.code, 'bad-request')

  // `decodeURIComponent` runs before the id rule, so each of these is judged as
  // the path it would have become rather than as an opaque string.
  for (const id of ['..%2F..%2Fevil', 'a%2Fb', '%2Fabs', '%E4%B8%AD']) {
    const response = await request('PUT', `/workbenches/${id}`, { body: workbench('w1') })
    assert.equal(response.status, 400, `${id} should be a bad request`)
  }
  // A body name that disagrees with the URL is a caller's slip, not a redirect.
  const mismatch = await request('PUT', '/workbenches/w1', { body: workbench('w2') })
  assert.equal(mismatch.status, 400)

  assert.equal(existsSync(join(root, 'workbenches')), false, 'no file was written')
  assert.equal(existsSync(join(root, '..', 'evil.json')), false)
})

// 4
test('a body over 256 KiB is refused with 413', async () => {
  const members = Array.from({ length: 40 }, (_, index) => ({ name: `package-${index}`, title: { zh: 'pad'.repeat(3000) } }))
  const body = JSON.stringify(workbench('w1', { members }))
  assert.ok(Buffer.byteLength(body) > 300 * 1024, 'the fixture is over 300 KiB')

  // The client reads bytes: `fetch` rejects when a connection is cut, so the
  // status the server wrote is read off a raw socket.
  const declared = await rawPut(body)
  assert.match(declared.status, /^HTTP\/1\.1 413/u, 'a declared over-cap length is 413')
  assert.match(declared.body, /"code":"too-large"/u, 'and the body names the reason')

  // A length of this size must be refused from the header alone. Had the body
  // been read first, `Buffer.concat` would have been asked for 1 TiB.
  const huge = await rawPut('x', { declaredLength: 1024 ** 4 })
  assert.match(huge.status, /^HTTP\/1\.1 413/u, 'a 1 TiB claim is refused before any read')

  // The same upload with no declared length: the streaming counter refuses it.
  const chunked = await rawPut(body, { chunked: true })
  assert.match(chunked.status, /^HTTP\/1\.1 413/u, 'a chunked over-cap body is 413')
  assert.match(chunked.body, /"code":"too-large"/u)

  assert.equal(existsSync(join(root, 'workbenches')), false, 'nothing was written')
})

// 5
test('GET workbenches answers summaries, not documents', async () => {
  await put('w1')
  const response = await request('GET', '/workbenches', { origin: false })
  assert.equal(response.status, 200)
  const list = await response.json()
  assert.equal(Array.isArray(list), true)
  assert.equal(list.length, 1)

  const [summary] = list
  assert.equal(summary.id, 'w1')
  assert.equal(summary.title, 'w1', 'the summary carries the display title as a string')
  assert.equal(summary.members, 2, 'members is a count')
  assert.equal(Array.isArray(summary.members), false, 'the member list is not in a summary')
  assert.deepEqual(Object.keys(summary).sort(), ['active', 'dirty', 'enabled', 'id', 'lastEdit', 'members', 'origin', 'title', 'updatedAt'])
  assert.equal(summary.enabled, 1, 'one of the two members is enabled')
  assert.equal(summary.active, false)
  assert.equal(summary.dirty, false)
  // A `PUT` says nothing about provenance, so the stored document has none.
  assert.equal(summary.origin, null)
})

// 5b
test('GET workbenches carries lastEdit, so a card can name who changed it', async () => {
  // `dirty` says a workbench was changed; only `lastEdit` says by whom. Without
  // it the market's cards have to credit the person for an Agent's edit, which
  // is a false attribution the service is the only one able to prevent: it holds
  // the whole document even when it answers a summary.
  const edit = { by: 'agent', at: '2026-12-01T21:04:00Z' }
  await put('w1', workbench('w1', { dirty: true, lastEdit: edit, origin: { kind: 'template', templateId: 'starter' } }))
  await put('w2')

  const list = await (await request('GET', '/workbenches', { origin: false })).json()
  const byId = new Map(list.map((entry) => [entry.id, entry]))

  assert.deepEqual(byId.get('w1').lastEdit, edit, 'the summary carries the last edit as stored')
  assert.equal(byId.get('w1').dirty, true)
  assert.deepEqual(byId.get('w1').origin, { kind: 'template', templateId: 'starter' }, 'the summary carries the origin')
  // A workbench that was never edited has no edit to report, and the summary
  // must not invent one.
  assert.equal(byId.get('w2').lastEdit, null)
  assert.equal(byId.get('w2').origin, null)
  // The list is still a summary: the member array stays out of it.
  assert.equal(Array.isArray(byId.get('w1').members), false)
})

// 6
test('GET workbenches/<id> is the full document; an unknown id is 404', async () => {  await put('w1')
  for (const query of ['', '?full=1']) {
    const response = await request('GET', `/workbenches/w1${query}`, { origin: false })
    assert.equal(response.status, 200)
    const document = await response.json()
    assert.equal(Array.isArray(document.members), true, `members is an array${query === '' ? '' : ' with ?full=1'}`)
    assert.equal(document.id, 'w1')
  }

  const missing = await request('GET', '/workbenches/nope', { origin: false })
  assert.equal(missing.status, 404)
  assert.deepEqual(await missing.json(), { error: { code: 'not-found', message: 'no workbench "nope"' } })
  // A bad id is a 400 and is not confused with "not stored".
  assert.equal((await request('GET', '/workbenches/..%2Fx', { origin: false })).status, 400)
})

// 7
test('POST apply sets the active workbench and records the action', async () => {
  await put('w1')
  const applied = await request('POST', '/apply', { body: { active: 'w1' } })
  assert.equal(applied.status, 200)
  assert.equal((await applied.json()).ok, true)
  assert.equal(readState().active, 'w1')
  assert.equal(readState().history.at(-1).action, 'activate')

  const ghost = await request('POST', '/apply', { body: { active: 'ghost' } })
  assert.equal(ghost.status, 400)
  const error = await ghost.json()
  assert.equal(error.error.code, 'bad-request')
  assert.match(error.error.message, /ghost/)
  assert.equal(readState().active, 'w1', 'a refused activation changes nothing')

  // `null` is the "nothing active" value and is accepted.
  assert.equal((await request('POST', '/apply', { body: { active: null } })).status, 200)
  assert.equal(readState().active, null)
})

// 8
// 8
test('POST undo restores the previous snapshot, with or without an id', async () => {
  await put('w1', workbench('w1', { title: { zh: 'v1' } }))
  await put('w1', workbench('w1', { title: { zh: 'v2' } }))

  const named = await request('POST', '/undo', { body: { id: 'w1' } })
  assert.equal(named.status, 200)
  assert.equal((await named.json()).workbench.title.zh, 'v1')
  assert.equal(JSON.parse(readFileSync(defineFile('w1'), 'utf8')).title.zh, 'v1', 'the definition on disk went back')

  // Take a fresh snapshot, so an id-less undo has something to walk back to —
  // this is the path the panel uses after the user's last edit.
  await put('w1', workbench('w1', { title: { zh: 'v3' } }))
  const bare = await request('POST', '/undo', { body: {} })
  assert.equal(bare.status, 200)
  assert.equal((await bare.json()).id, 'w1')
  assert.equal(JSON.parse(readFileSync(defineFile('w1'), 'utf8')).title.zh, 'v1')

  const nothing = await request('POST', '/undo', { body: { id: 'w2' } })
  assert.equal(nothing.status, 400)
})

// 9
test('import strips credentials and renames a colliding id', async () => {
  const imported = workbench('w1', { members: [{ name: 'dsh-vyra-free-model', apiToken: 'sk-secret' }], password: 'hunter2' })
  const first = await request('POST', '/workbenches/import', { body: imported })
  assert.equal(first.status, 200)
  const result = await first.json()
  assert.equal(result.ok, true)
  assert.deepEqual([...result.stripped].sort(), ['members[0].apiToken', 'password'])
  assert.equal(result.workbenches.length, 1)

  const stored = readFileSync(defineFile('w1'), 'utf8')
  assert.equal(/sk-secret|hunter2|apiToken|password/.test(stored), false, 'no credential reached the disk')

  const again = await request('POST', '/workbenches/import', { body: { workbenches: [imported, workbench('w2')] } })
  assert.equal(again.status, 200)
  const renamed = await again.json()
  assert.deepEqual(renamed.workbenches.map((entry) => entry.id), ['w1-2', 'w2'])
  assert.equal(existsSync(defineFile('w1-2')), true)
})

// 10
test('POST record writes the record bundle and is idempotent', async () => {
  await put('w1')
  const first = await request('POST', '/record', { body: {} })
  assert.equal(first.status, 200)
  const written = await first.json()
  assert.equal(written.ok, true)
  assert.deepEqual(written.written, ['w1'])

  const packageFile = join(root, 'packages', 'dsh-vyra-workbench-w1-local', 'package.json')
  assert.equal(existsSync(packageFile), true)
  assert.equal(JSON.parse(readFileSync(packageFile, 'utf8')).name, 'dsh-vyra-workbench-w1-local')
  assert.deepEqual(written.check.stale, [])

  const again = await request('POST', '/record', { body: {} })

  // A second call reports the same ids %?every workbench gets its bundle %?and
  // finds nothing stale, which is the "changed: false" of the writer.
  // A second call reports the same ids — every workbench gets its bundle — and
  assert.equal(again.status, 200)
  const repeated = await again.json()
  assert.deepEqual(repeated.written, ['w1'])
  assert.deepEqual(repeated.check, { missing: [], stale: [], unreadable: [] })
})

// 11
test('GET templates answers the injected list without fetching anything', async () => {
  // Any request to a network address would fail on an unconfigured fetch; the
  // injected function is the only source, and it is called per request.
  const response = await request('GET', '/templates', { origin: false })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), TEMPLATES)
})

// 12
test('an unknown path or an unlisted method is 404', async () => {
  for (const [method, path] of [
    ['GET', '/unknown'],
    ['GET', '/'],
    ['POST', '/state'],
    ['PUT', '/state'],
    ['GET', '/apply'],
    ['PATCH', '/workbenches/w1'],
    ['POST', '/workbenches/w1'],
  ]) {
    const response = await request(method, path, { body: method === 'GET' ? undefined : {} })
    assert.equal(response.status, 404, `${method} ${path} should be 404`)
  }
  // A trailing slash is a different path, not the same route.
  assert.equal((await request('GET', '/state/', { origin: false })).status, 404)
})

// 13
test('every answer is JSON and uncached', async () => {
  await put('w1')
  // Reads without an origin, then real same-origin writes — so the headers are
  // checked on answers that actually write, not on a 403 the fence produced.
  const write = await request('PUT', '/workbenches/w1', { body: workbench('w1', { dirty: true }) })
  assert.equal(write.status, 200, 'the write went through')
  assert.equal(JSON.parse(readFileSync(defineFile('w1'), 'utf8')).dirty, true, 'and landed on disk')
  for (const response of [
    await request('GET', '/state', { origin: false }),
    await request('GET', '/workbenches', { origin: false }),
    await request('GET', '/workbenches/nope', { origin: false }),
    write,
    await request('POST', '/apply', { body: { active: 'w1' } }),
  ]) {
    assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8')
    assert.equal(response.headers.get('cache-control'), 'no-store')
  }
})

// Beyond the thirteen: the perimeter rules the brief names in its own right.
test('a malformed body is a 400, never a throw', async () => {
  for (const body of ['{ not json', 'null', '[]', '"text"']) {
    const response = await request('PUT', '/workbenches/w1', { body })
    assert.equal(response.status, 400, `${body} should be a bad request`)
    const parsed = await response.json()
    assert.equal(typeof parsed.error.code, 'string')
    assert.equal(typeof parsed.error.message, 'string')
  }
  assert.equal((await request('POST', '/apply', { body: 'null' })).status, 400)
  assert.equal((await request('POST', '/record', { body: '{' })).status, 400)
  assert.equal(logged.length, 0, 'a bad body is the caller\'s problem, not a server error')
})

test('a handler that throws answers 500 with a code and logs the error, never a stack', async () => {
  const boom = createServer(createRoutes({
    root,
    templates: () => { throw new Error('template registry exploded') },
    log: (error) => logged.push(error),
  }))
  await new Promise((resolve) => { boom.listen(0, '127.0.0.1', resolve) })
  const boomBase = `http://127.0.0.1:${boom.address().port}${PREFIX}`

  const response = await fetch(`${boomBase}/templates`)
  assert.equal(response.status, 500)
  const text = await response.text()
  const body = JSON.parse(text)
  assert.equal(body.error.code, 'internal')
  assert.equal(/template registry exploded|at |\.mjs/.test(body.error.message), false, 'no stack or internal text')
  assert.equal(logged.length, 1)
  assert.match(String(logged[0]?.message ?? logged[0]), /template registry exploded/)
  boom.closeAllConnections()
  boom.close()
})

test('an Origin that is present on a read must still be same-origin', async (t) => {
  // The one teardown in this file: a test can register an `after`, a hook cannot.
  t.after(() => { server.closeAllConnections(); server.close() })
  await put('w1')
  assert.equal((await request('GET', '/state', { origin: base.slice(0, -PREFIX.length) })).status, 200)
  assert.equal((await request('GET', '/state', { origin: false })).status, 200)
  assert.equal((await request('GET', '/state', { origin: 'https://evil.example' })).status, 403)
})
