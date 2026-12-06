import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { fenceAllows } from '../lib/fence.mjs'

// The bind rule cannot be reached over local HTTP — a test listener is always
// bound to loopback — so it is proven directly. These are the shapes the review
// named, on top of the normalisation both rules rest on.
//
// Every write below carries an `Origin` naming the same authority as its `Host`:
// rule 2 is a separate question, and a case that fails it would prove nothing
// about the bind.
const writeOn = (authority) => ({ method: 'PUT', host: authority, origin: `http://${authority}` })

test('a bind address the request names is allowed', () => {
  // (a) the LAN listener, reached by its own address: permitted.
  assert.deepEqual(fenceAllows({ ...writeOn('192.168.1.5:53801'), bindHost: '192.168.1.5' }), { ok: true })
  assert.deepEqual(fenceAllows({ ...writeOn('192.168.1.5:53801'), bindHost: '192.168.1.5:53801' }), { ok: true })
})

test('a bind address the request does not name is forbidden', () => {
  // (b) the same LAN listener reached as loopback — which is what a rebound page
  // could do — is refused rather than answered.
  assert.deepEqual(fenceAllows({ ...writeOn('127.0.0.1:53801'), bindHost: '192.168.1.5' }), { ok: false, code: 'forbidden' })
  // A different port on the same host is a different authority too.
  assert.deepEqual(fenceAllows({ ...writeOn('192.168.1.5:9'), bindHost: '192.168.1.5:53801' }), { ok: false, code: 'forbidden' })
})

test('a loopback bind with a matching host is allowed', () => {
  // (c) the shipped default.
  assert.deepEqual(fenceAllows({ ...writeOn('127.0.0.1:53801'), bindHost: '127.0.0.1:53801' }), { ok: true })
  // A loopback bind constrains nothing: the browser may address it as localhost.
  assert.deepEqual(fenceAllows({ ...writeOn('localhost:53801'), bindHost: '127.0.0.1:53801' }), { ok: true })
})

test('a wildcard bind accepts any host', () => {
  // (d) listening on every interface is a deliberate choice, and the Host header
  // carries whatever name the page used to reach the machine.
  for (const authority of ['192.168.1.5:53801', '127.0.0.1:53801', 'example.test:8080']) {
    assert.deepEqual(fenceAllows({ ...writeOn(authority), bindHost: '0.0.0.0' }), { ok: true }, authority)
    assert.deepEqual(fenceAllows({ ...writeOn(authority), bindHost: '::' }), { ok: true }, authority)
  }
})

test('a bindHost function is consulted on every call', () => {
  // (e) the port is bound after registration, so the answer must be read at
  // request time — twice, and both times the same verdict.
  let reads = 0
  const bindHost = () => {
    reads += 1
    return '192.168.1.5:53801'
  }
  const first = fenceAllows({ ...writeOn('192.168.1.5:53801'), bindHost })
  const second = fenceAllows({ ...writeOn('192.168.1.5:53801'), bindHost })
  assert.deepEqual(first, second)
  assert.equal(first.ok, true)
  assert.equal(reads, 2, 'the function is called once per request')
})

test('a default port is normalised away on both sides', () => {
  // `localhost:80` and `localhost` are one authority, exactly as a browser treats
  // them when deciding that an `Origin` is same-origin.
  assert.deepEqual(fenceAllows({ method: 'GET', host: 'localhost', bindHost: 'localhost:80' }), { ok: true })
  assert.deepEqual(fenceAllows({ method: 'GET', host: 'localhost:443', origin: 'http://localhost', bindHost: 'localhost' }), { ok: true })
  // A non-default port still separates two origins.
  assert.deepEqual(fenceAllows({ method: 'GET', host: 'localhost:53801', origin: 'http://localhost:9090' }), { ok: false, code: 'forbidden' })
  // Host-name case does not matter either.
  assert.deepEqual(fenceAllows({ method: 'GET', host: 'LocalHost:53801', origin: 'http://localhost:53801' }), { ok: true })
})

test('the write and read rules are unchanged', () => {
  const host = '127.0.0.1:53801'
  // A write must say where it came from.
  assert.deepEqual(fenceAllows({ method: 'POST', host, bindHost: '127.0.0.1' }), { ok: false, code: 'forbidden' })
  // A read may omit it...
  assert.deepEqual(fenceAllows({ method: 'GET', host, bindHost: '127.0.0.1' }), { ok: true })
  // ...but a read that names a foreign origin is refused.
  assert.deepEqual(fenceAllows({ method: 'GET', host, origin: 'https://evil.example' }), { ok: false, code: 'forbidden' })
  // A same-origin read passes.
  assert.deepEqual(fenceAllows({ method: 'GET', host, origin: `http://${host}` }), { ok: true })
})

test('an unknown bindHost constrains nothing', () => {
  // An older host, or a non-web composition: rules 2 and 3 still apply.
  assert.deepEqual(fenceAllows({ method: 'GET', host: 'anything.test:1' }), { ok: true })
  assert.deepEqual(fenceAllows({ method: 'PUT', host: 'anything.test:1' }), { ok: false, code: 'forbidden' })
  assert.deepEqual(fenceAllows({ method: 'PUT', host: 'anything.test:1', origin: 'http://anything.test:1' }), { ok: true })
})

// --- the page DSH actually serves -------------------------------------------
//
// The desktop client renders this plugin inside Electron's `dsh-app://app`
// custom scheme, not at an http origin. A probe against a live desktop host
// (2026-12-03) found every request that page makes refused: the write carried
// `Origin: dsh-app://app`, which no http authority can ever equal, and the shelf's
// own read carried the same or a `Sec-Fetch-Site` header and answered 403 too —
// which the page reports as "the service is not installed", so the user is told
// to install a service that is already running.
//
// The rule below admits those two shapes, and only them, and only while the Host
// the request addressed is loopback: a custom scheme or an opaque origin names no
// network peer, so what proves the caller is this machine's own page is the
// socket it reached, not the string in `Origin`.

test('the desktop page (dsh-app://app) may read and write on a loopback host', () => {
  for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
    assert.deepEqual(
      fenceAllows({ method, host: '127.0.0.1:60739', origin: 'dsh-app://app' }),
      { ok: true },
      `${method} from the desktop page`,
    )
  }
  assert.deepEqual(fenceAllows({ method: 'PUT', host: 'localhost:60739', origin: 'dsh-app://app' }), { ok: true })
  assert.deepEqual(fenceAllows({ method: 'PUT', host: '[::1]:60739', origin: 'dsh-app://app' }), { ok: true })
})

test('the desktop page is still refused when it addresses a non-loopback host', () => {
  // The same request against a LAN listener is not this machine's own page
  // talking to itself any more: some other client could set the header.
  assert.deepEqual(
    fenceAllows({ method: 'PUT', host: '192.168.1.5:60739', origin: 'dsh-app://app', bindHost: '192.168.1.5' }),
    { ok: false, code: 'forbidden' },
  )
  assert.deepEqual(
    fenceAllows({ method: 'GET', host: 'example.test:60739', origin: 'dsh-app://app', bindHost: '0.0.0.0' }),
    { ok: false, code: 'forbidden' },
  )
})

test('an opaque origin (Origin: null) is refused — a sandboxed frame sends it too', () => {
  for (const method of ['GET', 'POST']) {
    assert.deepEqual(
      fenceAllows({ method, host: '127.0.0.1:60739', origin: 'null' }),
      { ok: false, code: 'forbidden' },
      `${method} with an opaque origin`,
    )
  }
})

test('a same-origin Sec-Fetch-Site read needs no Origin; a write still does', () => {
  // Some Electron/Chromium builds mark a custom-scheme request `same-origin`
  // and send no Origin at all. Reads already allow a missing Origin; a write
  // must not start doing so.
  assert.deepEqual(
    fenceAllows({ method: 'GET', host: '127.0.0.1:60739', origin: undefined, secFetchSite: 'same-origin' }),
    { ok: true },
  )
  assert.deepEqual(
    fenceAllows({ method: 'PUT', host: '127.0.0.1:60739', origin: undefined, secFetchSite: 'same-origin' }),
    { ok: false, code: 'forbidden' },
  )
  // A `cross-site` label is a refusal even for a read.
  assert.deepEqual(
    fenceAllows({ method: 'GET', host: '127.0.0.1:60739', origin: undefined, secFetchSite: 'cross-site' }),
    { ok: false, code: 'forbidden' },
  )
})

test('a foreign origin is refused on loopback, whatever its scheme', () => {
  for (const origin of ['https://evil.example', 'http://192.168.1.5:60739', 'chrome-extension://abcdef']) {
    assert.deepEqual(
      fenceAllows({ method: 'PUT', host: '127.0.0.1:60739', origin }),
      { ok: false, code: 'forbidden' },
      origin,
    )
  }
})