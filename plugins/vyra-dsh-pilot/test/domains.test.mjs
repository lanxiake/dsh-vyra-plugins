// domains/* 鈥?each domain over a stub context. The point of these tests is
// the seam: what the domain asks a service for, and what it returns when the
// service is absent or throws. The tools and the CLI both land here.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { pilotDomain } from '../domains/pilot.js'
import { consoleProxyDomain } from '../domains/console-proxy.js'
import { sessionDomain } from '../domains/session.js'
import { teamDomain, TEAM_OPS } from '../domains/team.js'
import { jobsDomain } from '../domains/jobs.js'

/** A context whose `get` answers from a map, recording reads. */
function ctxWith(services = {}) {
  const reads = []
  return {
    reads,
    get(key) {
      reads.push(key)
      return services[key]
    },
  }
}

test('pilot.actions reports actions, forbidden boundary and degraded domains', async () => {
  const ctx = ctxWith({ sessionController: {}, webServer: {} })
  const answer = await pilotDomain(ctx, { action: 'pilot.actions', args: {}, spec: {} }, {
    listActions: () => [
      { name: 'pilot.actions', domain: 'pilot', mutating: false, destructive: false, requiresClient: false },
      { name: 'session.list', domain: 'session', mutating: false, destructive: false, requiresClient: false },
    ],
    forbidden: [{ action: 'sandbox.setMode' }],
    serviceProbes: [
      { degraded: 'console-proxy: not active', check: (host) => typeof host.__consoleDispatcher === 'function' },
      { degraded: 'session: no service', check: (host) => host.get('sessionController') !== undefined },
      { degraded: 'team: no webServer', check: (host) => host.get('webServer') !== undefined },
    ],
  })
  assert.equal(answer.status, 'ok')
  assert.equal(answer.actions.length, 2)
  assert.deepEqual(answer.degraded, ['console-proxy: not active'])
  assert.deepEqual(answer.forbidden, [{ action: 'sandbox.setMode' }])
})

test('console proxy forwards verbatim and reports the console plugin as required', async () => {
  const forwarded = []
  const withConsole = await consoleProxyDomain(ctxWith({}), { action: 'console.map', args: { a: 1 }, proxied: 'console.map' }, {
    dispatcherOf: () => async (name, args) => { forwarded.push({ name, args }); return { status: 'ok', value: 42 } },
  })
  assert.equal(withConsole.status, 'ok')
  assert.equal(withConsole.value, 42)
  assert.equal(withConsole.action, 'console.map')
  assert.deepEqual(forwarded, [{ name: 'console.map', args: { a: 1 } }])

  const without = await consoleProxyDomain(ctxWith({}), { action: 'console.map', args: {}, proxied: 'console.map' }, {
    dispatcherOf: () => undefined,
  })
  assert.equal(without.status, 'unavailable')
  assert.match(without.reason, /vyra-dsh-console/)
  assert.match(without.fix, /Install/)
})

test('console proxy relays a console refusal as data, never as success', async () => {
  const answer = await consoleProxyDomain(ctxWith({}), { action: 'console.plugin.remove', args: {}, proxied: 'console.plugin.remove' }, {
    dispatcherOf: () => async () => ({ status: 'forbidden', reason: 'nope', alternative: 'ask the user' }),
  })
  assert.equal(answer.status, 'forbidden')
  assert.equal(answer.alternative, 'ask the user')
})

test('session.prompt builds a request the controller contract accepts', async () => {
  const seen = []
  const ctx = ctxWith({
    sessionController: {
      prompt: async (request) => { seen.push(request); return { accepted: true } },
    },
  })
  const answer = await sessionDomain(ctx, {
    action: 'session.prompt',
    args: { sessionId: 's_1', content: 'hello', mode: 'steer' },
  })
  assert.equal(answer.status, 'ok')
  assert.equal(seen.length, 1)
  const request = seen[0]
  assert.equal(request.sessionId, 's_1')
  assert.equal(request.mode, 'steer')
  assert.deepEqual(request.content, [{ type: 'text', text: 'hello' }])
  assert.match(request.requestId, /^pilot-/)
})

test('session actions reject their missing argument with a reason', async () => {
  const ctx = ctxWith({ sessionController: {} })
  for (const action of ['session.prompt', 'session.cancel', 'session.state', 'session.wait', 'session.events', 'session.fork']) {
    const answer = await sessionDomain(ctx, { action, args: {} })
    assert.equal(answer.status, 'error', action)
    assert.match(answer.reason, /sessionId/, action)
  }
  const prompt = await sessionDomain(ctx, { action: 'session.prompt', args: { sessionId: 's' } })
  assert.match(prompt.reason, /content/)
})

test('session domain reports a missing controller as unavailable, and a throw as error', async () => {
  const missing = await sessionDomain(ctxWith({}), { action: 'session.list', args: {} })
  assert.equal(missing.status, 'unavailable')
  assert.match(missing.reason, /sessionController/)

  const throwing = await sessionDomain(ctxWith({
    sessionController: { list: async () => { throw new Error('persistence offline') } },
  }), { action: 'session.list', args: {} })
  assert.equal(throwing.status, 'error')
  assert.match(throwing.reason, /persistence offline/)
})

test('session methods receive a real AbortSignal, never undefined', async () => {
  // Regression for the 2026-12-06 real-client test. The Remote gateway
  // implementation calls `signal.throwIfAborted()` unconditionally, so a
  // `undefined` signal failed session.prompt with
  // "Cannot read properties of undefined (reading 'throwIfAborted')".
  const calls = []
  const requireSignal = (name) => async (request, signal) => {
    assert.notEqual(signal, undefined, `${name} must receive a signal`)
    assert.equal(typeof signal.throwIfAborted, 'function', `${name} signal must be abortable`)
    signal.throwIfAborted()
    calls.push({ name, request })
    return {}
  }
  const ctx = ctxWith({
    sessionController: {
      prompt: requireSignal('prompt'),
      state: requireSignal('state'),
      wait: requireSignal('wait'),
      events: requireSignal('events'),
      search: requireSignal('search'),
      list: async (...args) => requireSignal('list')(...args),
    },
  })
  assert.equal((await sessionDomain(ctx, { action: 'session.prompt', args: { sessionId: 's', content: 'hi' } })).status, 'ok')
  assert.equal((await sessionDomain(ctx, { action: 'session.state', args: { sessionId: 's' } })).status, 'ok')
  assert.equal((await sessionDomain(ctx, { action: 'session.wait', args: { sessionId: 's' } })).status, 'ok')
  assert.equal((await sessionDomain(ctx, { action: 'session.events', args: { sessionId: 's' } })).status, 'ok')
  assert.equal((await sessionDomain(ctx, { action: 'session.search', args: { query: 'q' } })).status, 'ok')
  assert.equal(calls.length, 5)
})

test('session.wait forwards its bounds and reports the controller answer', async () => {
  const seen = []
  const ctx = ctxWith({
    sessionController: {
      wait: async (request) => { seen.push(request); return { reason: 'idle', state: { running: false }, output: { records: [], truncated: false } } },
    },
  })
  const answer = await sessionDomain(ctx, { action: 'session.wait', args: { sessionId: 's_1', timeoutMs: 1000, afterSeq: 3 } })
  assert.equal(answer.status, 'ok')
  assert.equal(answer.reason, 'idle')
  assert.deepEqual(seen[0], { sessionId: 's_1', timeoutMs: 1000, afterSeq: 3 })
})

test('team.op refuses an unknown op locally without touching the network', async () => {
  let fetched = 0
  const answer = await teamDomain(ctxWith({}), { action: 'team.op', args: { op: 'not-a-real-op' } }, {
    fetch: async () => { fetched += 1; throw new Error('must not be called') },
    originOf: () => 'http://127.0.0.1:1',
  })
  assert.equal(answer.status, 'error')
  assert.match(answer.reason, /unknown team op/)
  assert.equal(fetched, 0)
  assert.ok(TEAM_OPS.includes('send-user-message'))
})

test('team.op posts the op and unwraps the team envelope', async () => {
  const requests = []
  const answer = await teamDomain(ctxWith({}), {
    action: 'team.op',
    args: { op: 'send-user-message', body: { teamId: 't_1', text: 'hi' } },
  }, {
    fetch: async (url, init) => {
      requests.push({ url: String(url), init })
      return new Response(JSON.stringify({ ok: true, value: { messageId: 'm1' } }), { status: 200, headers: { 'content-type': 'application/json' } })
    },
    originOf: () => 'http://127.0.0.1:49503',
  })
  assert.equal(answer.status, 'ok')
  assert.deepEqual(answer.value, { messageId: 'm1' })
  assert.equal(requests[0].url, 'http://127.0.0.1:49503/api/agent-team/send-user-message')
  assert.equal(JSON.parse(requests[0].init.body).teamId, 't_1')
})

test('team reports non-JSON answers as a clear error instead of guessing', async () => {
  const answer = await teamDomain(ctxWith({}), { action: 'team.snapshot', args: { teamId: 't_1' } }, {
    fetch: async () => new Response('not found', { status: 404 }),
    originOf: () => 'http://127.0.0.1:1',
  })
  assert.equal(answer.status, 'error')
  assert.match(answer.reason, /non-JSON/)
})

test('team.snapshot reads the BARE snapshot document, not an envelope', async () => {
  // Regression for the 2026-12-06 coverage run: the team surface's `snapshot`
  // op answers the document itself (plus an ETag), unlike every other op
  // which answers `{ ok, value }`. Reading only the envelope reported
  // "agent-team op failed (HTTP 200)".
  const document = { team: { id: 't_1', name: 'live' }, tasks: [], chat: [] }
  const answer = await teamDomain(ctxWith({}), { action: 'team.snapshot', args: { teamId: 't_1' } }, {
    fetch: async () => new Response(JSON.stringify(document), {
      status: 200,
      headers: { 'content-type': 'application/json', etag: '"abc"' },
    }),
    originOf: () => 'http://127.0.0.1:1',
  })
  assert.equal(answer.status, 'ok')
  assert.deepEqual(answer.value, document)
  // An enveloped non-2xx answer still reports the team's own error.
  const refused = await teamDomain(ctxWith({}), { action: 'team.op', args: { op: 'create-team', body: {} } }, {
    fetch: async () => new Response(JSON.stringify({ ok: false, error: { code: 'invalid', message: '缺少名字' } }), { status: 200 }),
    originOf: () => 'http://127.0.0.1:1',
  })
  assert.equal(refused.status, 'error')
  assert.equal(refused.reason, '缺少名字')
  assert.equal(refused.teamCode, 'invalid')
})

test('team.snapshot without a teamId says to call team.list first, without fetching', async () => {
  // 真机复测：无参数调用只拿到服务端一句「缺少 teamId」，调用方还要猜下一步。
  // 本地先拦下并给出完整流程，且不发网络请求。
  let fetched = 0
  const answer = await teamDomain(ctxWith({}), { action: 'team.snapshot', args: {} }, {
    fetch: async () => { fetched += 1; throw new Error('must not be called') },
    originOf: () => 'http://127.0.0.1:1',
  })
  assert.equal(answer.status, 'error')
  assert.match(answer.reason, /team\.list/)
  assert.match(answer.fix, /team\.list/)
  assert.deepEqual(answer.example, { teamId: 't_1a2b3c4d' })
  assert.equal(fetched, 0)
})

test('team.list posts the list-teams op and unwraps the envelope', async () => {
  const requests = []
  const answer = await teamDomain(ctxWith({}), { action: 'team.list', args: {} }, {
    fetch: async (url, init) => {
      requests.push({ url: String(url), init })
      return new Response(JSON.stringify({ ok: true, value: { teams: [{ id: 't_1' }] } }), { status: 200 })
    },
    originOf: () => 'http://127.0.0.1:49503',
  })
  assert.equal(answer.status, 'ok')
  assert.deepEqual(answer.value, { teams: [{ id: 't_1' }] })
  assert.equal(requests[0].url, 'http://127.0.0.1:49503/api/agent-team/list-teams')
})

test('team without an origin or fetch is unavailable, not a crash', async () => {
  // 带 teamId 过本地参数校验，走到传输层才测不可达（缺参拦截在更前面）。
  const noOrigin = await teamDomain(ctxWith({}), { action: 'team.snapshot', args: { teamId: 't_1' } }, { fetch: async () => { throw new Error('x') } })
  assert.equal(noOrigin.status, 'unavailable')
  const unreachable = await teamDomain(ctxWith({}), { action: 'team.snapshot', args: { teamId: 't_1' } }, { fetch: async () => { throw new Error('ECONNREFUSED') }, originOf: () => 'http://127.0.0.1:1' })
  assert.equal(unreachable.status, 'unavailable')
})

test('the origin resolver reads the webServer SERVICE, not a context property', async () => {
  // Regression for the 2026-12-06 coverage run: `owner.webServer` resolved
  // through the service resolver only at the owning use-site, so inside the
  // `inject` callback team.snapshot answered "the web server origin is not
  // known yet" on a host whose listener was up and serving.
  const { originOf: exported } = await import('../index.js')
  const server = { getOrigin: () => 'http://127.0.0.1:45991', host: '127.0.0.1', port: 45991 }
  // `get()` is the resolver the plugin actually uses.
  assert.equal(exported({ get: (key) => (key === 'webServer' ? server : undefined) }), 'http://127.0.0.1:45991')
  // A webServer without getOrigin falls back to host:port.
  assert.equal(
    exported({ get: () => ({ host: '127.0.0.1', port: 45991 }) }),
    'http://127.0.0.1:45991',
  )
  // A wildcard bind host is reported as loopback, never as 0.0.0.0.
  assert.equal(
    exported({ get: () => ({ host: '0.0.0.0', port: 45991 }) }),
    'http://127.0.0.1:45991',
  )
  // No service at all is undefined, never a throw.
  assert.equal(exported({ get: () => undefined }), undefined)
  assert.equal(exported({ get: () => server, webServer: undefined }), 'http://127.0.0.1:45991')
})

test('jobs lists, reads one, and kills behind the confirmation gate', async () => {
  const killed = []
  const ctx = ctxWith({
    jobs: {
      list: () => [{ id: 'j1', status: 'running' }],
      get: (id) => (id === 'j1' ? { id: 'j1', status: 'running' } : undefined),
      read: (id) => ({ id, output: 'done' }),
      kill: (id, _caller, reason) => { killed.push({ id, reason }); return 'requested' },
    },
  })
  const list = await jobsDomain(ctx, { action: 'jobs.list', args: {} })
  assert.equal(list.status, 'ok')
  assert.equal(list.jobs.length, 1)

  const read = await jobsDomain(ctx, { action: 'jobs.read', args: { id: 'j1' } })
  assert.equal(read.status, 'ok')
  assert.equal(read.output.output, 'done')

  const missing = await jobsDomain(ctx, { action: 'jobs.read', args: { id: 'nope' } })
  assert.equal(missing.status, 'error')
  assert.match(missing.reason, /no job/)

  const kill = await jobsDomain(ctx, { action: 'jobs.kill', args: { id: 'j1' } })
  assert.equal(kill.status, 'ok')
  assert.equal(kill.outcome, 'requested')
  assert.deepEqual(killed, [{ id: 'j1', reason: 'dsh-pilot request' }])
})

test('jobs are scoped by caller, and an empty caller-less list is not "no jobs"', async () => {
  // Regression for the 2026-12-06 rel-client test: an agent's background job
  // is created with `owner: { kind: 'session' }`, and JobsLocal.list(caller)
  // keeps only `owner === undefined || owner.id === caller`. A caller-less
  // list therefore saw NONE of them and reported `jobs: []` for a host with a
  // live background job running.
  const calls = []
  const ctx = ctxWith({
    jobs: {
      list: (caller) => {
        calls.push(caller)
        // Only owned-by-s_1 jobs exist, exactly like the real service.
        return caller === 's_1' ? [{ id: 'j1', status: 'running' }] : []
      },
      get: (id, caller) => {
        if (caller !== 's_1') {
          const error = new Error(`job ${id} belongs to another session`)
          error.code = 'JOB_FOREIGN_SESSION'
          throw error
        }
        return { id, status: 'running' }
      },
      read: () => ({ output: 'x' }),
      kill: () => 'requested',
    },
  })

  const scoped = await jobsDomain(ctx, { action: 'jobs.list', args: { sessionId: 's_1' } })
  assert.equal(scoped.status, 'ok')
  assert.equal(scoped.jobs.length, 1)
  assert.deepEqual(calls, ['s_1'])

  // A caller-less empty list says WHY it is empty instead of claiming "none".
  const unscoped = await jobsDomain(ctx, { action: 'jobs.list', args: {} })
  assert.equal(unscoped.status, 'unavailable')
  assert.match(unscoped.reason, /owned by the session/)
  assert.match(unscoped.fix, /sessionId/)

  // A foreign job is named as such, not as "no such job".
  const foreign = await jobsDomain(ctx, { action: 'jobs.read', args: { id: 'j1' } })
  assert.equal(foreign.status, 'error')
  assert.equal(foreign.code, 'JOB_FOREIGN_SESSION')
  assert.match(foreign.reason, /belongs to another session/)
})
