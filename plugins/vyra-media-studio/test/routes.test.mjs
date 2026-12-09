/**
 * Tests for the HTTP surface: the fence, the body limit, path matching, and the
 * one error envelope.
 *
 * These are the rules that keep a local-only service from being reachable by a
 * page it never served, so each case names the attack it refuses.
 *
 * @module dsh-vyra-media-studio/test/routes
 */

import { Readable } from 'node:stream'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { fenceAllows, isLoopbackHostname } from '../lib/fence.js'
import {
  API_PREFIX, MAX_BODY_BYTES, createHandler, failure, matchRoute, routeTable,
} from '../lib/routes.js'
import { routesFor } from '../lib/api.js'

/** A request stub carrying the headers a test needs. */
function request({ method = 'GET', url = '/', headers = {}, body = undefined }) {
  const stream = Readable.from(body === undefined ? [] : [Buffer.from(body)])
  stream.method = method
  stream.url = url
  stream.headers = headers
  stream.destroy = () => { stream.destroyed = true }
  return stream
}

/** A response stub that records what was written. */
function response() {
  const state = { status: 0, headers: {}, body: '', ended: false }
  return {
    state,
    writeHead(status, headers) { state.status = status; state.headers = headers },
    end(body) { state.body = body; state.ended = true },
  }
}

describe('fence · loopback detection', () => {
  it('recognises the loopback spellings', () => {
    for (const name of ['127.0.0.1', 'localhost', '::1', '127.1.2.3']) assert.equal(isLoopbackHostname(name), true)
    for (const name of ['0.0.0.0', '192.168.1.5', 'attacker.example', '']) assert.equal(isLoopbackHostname(name), false)
  })
})

describe('fence · rules', () => {
  it('admits a same-origin write', () => {
    assert.equal(fenceAllows({ method: 'POST', origin: 'http://127.0.0.1:53801', host: '127.0.0.1:53801' }).ok, true)
  })

  /* A write carrying no origin and no fetch metadata is a local process, and
   * the fence admits it (see the dedicated cases below). This one pins that
   * deliberate change: it used to be refused, and refusing it broke every write
   * button in the plugin on the desktop shell. */
  it('admits an unlabelled write to loopback', () => {
    assert.equal(fenceAllows({ method: 'POST', host: '127.0.0.1:53801' }).ok, true)
  })

  /* The desktop shell and the CLI drive this server as local processes, not as
   * a page: they send neither `Origin` nor `Sec-Fetch-Site`. Refusing them was
   * the reason every write button in the plugin failed while every read worked.
   * The relaxation is deliberately narrow — drop either signal and it is a
   * browser again, and the write is refused. */
  it('admits a write from a local client that labels nothing', () => {
    assert.equal(fenceAllows({
      method: 'DELETE', host: '127.0.0.1:53801', origin: undefined, secFetchSite: undefined,
    }).ok, true)
  })

  it('still refuses a browser write that merely omitted its Origin', () => {
    assert.equal(fenceAllows({
      method: 'DELETE', host: '127.0.0.1:53801', secFetchSite: 'same-origin',
    }).ok, false)
  })

  it('still refuses a labelled cross-site write', () => {
    assert.equal(fenceAllows({
      method: 'POST', host: '127.0.0.1:53801', secFetchSite: 'cross-site',
    }).ok, false)
  })

  it('refuses an unlabelled write that is not addressed to loopback', () => {
    assert.equal(fenceAllows({
      method: 'POST', host: '192.168.1.7:53801', bindHost: '0.0.0.0',
    }).ok, false)
  })

  /* The shell may serve the page at `localhost` while the request is addressed
   * to `127.0.0.1`. Both are this machine over loopback, so the pair must pass;
   * a genuinely different host must not. */
  it('treats the loopback spellings as one origin', () => {
    assert.equal(fenceAllows({
      method: 'POST', origin: 'http://localhost:53801', host: '127.0.0.1:53801',
    }).ok, true)
    assert.equal(fenceAllows({
      method: 'POST', origin: 'http://127.0.0.1:53801', host: 'localhost:53801',
    }).ok, true)
  })

  it('remembers the port even between loopback spellings', () => {
    assert.equal(fenceAllows({
      method: 'POST', origin: 'http://localhost:53801', host: '127.0.0.1:53999',
    }).ok, false)
  })

  it('refuses a write from another origin', () => {
    assert.equal(fenceAllows({
      method: 'POST', origin: 'https://attacker.example', host: '127.0.0.1:53801',
    }).ok, false)
  })

  it('admits a read with no Origin, as a same-origin GET may omit it', () => {
    assert.equal(fenceAllows({ method: 'GET', host: '127.0.0.1:53801' }).ok, true)
  })

  it('refuses a read that names another origin', () => {
    assert.equal(fenceAllows({
      method: 'GET', origin: 'https://attacker.example', host: '127.0.0.1:53801',
    }).ok, false)
  })

  it('refuses a cross-site label outright', () => {
    assert.equal(fenceAllows({
      method: 'GET', host: '127.0.0.1:53801', secFetchSite: 'cross-site',
    }).ok, false)
  })

  it('admits the desktop scheme only on a loopback Host', () => {
    assert.equal(fenceAllows({ method: 'POST', origin: 'dsh-app://app', host: '127.0.0.1:53801' }).ok, true)
    assert.equal(fenceAllows({ method: 'POST', origin: 'dsh-app://app', host: '192.168.1.5:53801' }).ok, false)
  })

  it('refuses a DNS-rebound Host when the listener is not on loopback', () => {
    assert.equal(fenceAllows({
      method: 'GET', host: 'attacker.example', bindHost: '192.168.1.5:53801',
    }).ok, false)
    assert.equal(fenceAllows({
      method: 'GET', host: '192.168.1.5:53801', bindHost: '192.168.1.5:53801',
    }).ok, true)
  })

  it('accepts a bindHost supplied as a function', () => {
    assert.equal(fenceAllows({
      method: 'GET', host: '127.0.0.1:1', bindHost: () => '127.0.0.1:1',
    }).ok, true)
  })
})

describe('routes · path matching', () => {
  const table = routeTable([
    ['GET', '/state', () => 'state'],
    ['GET', '/assets/:kind', ({ params }) => params.kind],
    ['DELETE', '/assets/:kind/:id', ({ params }) => `${params.kind}/${params.id}`],
  ])

  it('matches an exact path', () => {
    const matched = matchRoute(table, 'GET', `${API_PREFIX}/state`)
    assert.ok(matched)
    assert.deepEqual(matched.params, {})
  })

  it('captures one segment', () => {
    const matched = matchRoute(table, 'GET', `${API_PREFIX}/assets/personas`)
    assert.equal(matched.params.kind, 'personas')
  })

  it('captures two segments', () => {
    const matched = matchRoute(table, 'DELETE', `${API_PREFIX}/assets/hooks/h-1`)
    assert.deepEqual(matched.params, { kind: 'hooks', id: 'h-1' })
  })

  it('refuses a path that is not under the prefix', () => {
    assert.equal(matchRoute(table, 'GET', '/api/other/state'), undefined)
  })

  it('refuses a wrong method', () => {
    assert.equal(matchRoute(table, 'POST', `${API_PREFIX}/state`), undefined)
  })

  it('refuses an encoded slash that would smuggle a segment', () => {
    assert.equal(matchRoute(table, 'GET', `${API_PREFIX}/assets/a%2Fb`), undefined)
  })

  it('refuses a segment count that does not match', () => {
    assert.equal(matchRoute(table, 'GET', `${API_PREFIX}/assets/personas/extra`), undefined)
  })
})

describe('routes · the handler', () => {
  const routes = routeTable([
    ['GET', '/state', () => ({ ok: true, items: [] })],
    ['POST', '/echo', ({ body }) => ({ ok: true, body })],
    ['GET', '/boom', () => { throw new Error('secret internals') }],
  ])
  const run = (req) => {
    const res = response()
    const handler = createHandler({ routes, bindHost: () => '127.0.0.1:53801' })
    return handler(req, res).then(() => res.state)
  }

  it('answers a GET with JSON', async () => {
    const state = await run(request({ url: `${API_PREFIX}/state`, headers: { host: '127.0.0.1:53801' } }))
    assert.equal(state.status, 200)
    assert.deepEqual(JSON.parse(state.body), { ok: true, items: [] })
  })

  it('refuses a cross-origin write with 403 and reads no body', async () => {
    const state = await run(request({
      method: 'POST',
      url: `${API_PREFIX}/echo`,
      headers: { host: '127.0.0.1:53801', origin: 'https://attacker.example' },
      body: '{"secret":1}',
    }))
    assert.equal(state.status, 403)
    assert.equal(JSON.parse(state.body).error.code, 'forbidden')
  })

  it('answers 404 for an unknown path', async () => {
    const state = await run(request({ url: `${API_PREFIX}/nope`, headers: { host: '127.0.0.1:53801' } }))
    assert.equal(state.status, 404)
  })

  it('parses a JSON body', async () => {
    const state = await run(request({
      method: 'POST',
      url: `${API_PREFIX}/echo`,
      headers: { host: '127.0.0.1:53801', origin: 'http://127.0.0.1:53801' },
      body: JSON.stringify({ hello: 'world' }),
    }))
    assert.equal(state.status, 200)
    assert.deepEqual(JSON.parse(state.body).body, { hello: 'world' })
  })

  it('answers 400 for malformed JSON', async () => {
    const state = await run(request({
      method: 'POST',
      url: `${API_PREFIX}/echo`,
      headers: { host: '127.0.0.1:53801', origin: 'http://127.0.0.1:53801' },
      body: '{not json',
    }))
    assert.equal(state.status, 400)
    assert.equal(JSON.parse(state.body).error.code, 'bad-json')
  })

  it(`answers 413 for a body over ${MAX_BODY_BYTES} bytes`, async () => {
    const huge = 'x'.repeat(MAX_BODY_BYTES + 1)
    const state = await run(request({
      method: 'POST',
      url: `${API_PREFIX}/echo`,
      headers: { host: '127.0.0.1:53801', origin: 'http://127.0.0.1:53801' },
      body: huge,
    }))
    assert.equal(state.status, 413)
    assert.equal(JSON.parse(state.body).error.code, 'too-large')
  })

  it('answers 500 without leaking the error text', async () => {
    const state = await run(request({ url: `${API_PREFIX}/boom`, headers: { host: '127.0.0.1:53801' } }))
    assert.equal(state.status, 500)
    assert.equal(state.body.includes('secret internals'), false)
    assert.equal(JSON.parse(state.body).error.code, 'internal')
  })
})

describe('routes · envelope', () => {
  it('shapes a failure the one way every caller parses', () => {
    assert.deepEqual(failure('forbidden', 'no'), { error: { code: 'forbidden', message: 'no' } })
  })
})
describe('api 路 account scope', () => {
  // The agent tools call a route handler with a body and no `query`. A
  // dereference of `query` before the `??` turned every such write into a 500,
  // which read from the outside as "the plugin is broken".
  it('resolves the account from a body when no query was passed', async () => {
    const calls = []
    const service = {
      activeAccountId: () => 'active-1',
      ideas: {
        create: (accountId) => {
          calls.push(accountId)
          return { ok: true }
        },
        list: (accountId) => {
          calls.push(accountId)
          return []
        },
      },
    }
    const routes = routesFor(service, {})
    const route = routes.find(([m, p]) => m === 'POST' && p === '/ideas')
    await route[2]({ body: { accountId: 'from-body', title: 'x' } })
    await route[2]({ body: { title: 'y' }, query: undefined })
    assert.deepEqual(calls, ['from-body', 'active-1'])
  })
})
