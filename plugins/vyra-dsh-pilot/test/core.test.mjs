// core.js 鈥?the boundary the plugin rests on.
//
// These tests are written against the SAME contract vyra-dsh-console's core
// carries, because the pilot's value is exactly that it cannot widen anyone's
// authority: FORBIDDEN first, confirmation after, unknown actions reported as
// data, and prototype-chain names refused rather than half-answered.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { ACTIONS, FORBIDDEN, createPilot, present, presentDeep, resolveAction } from '../core.js'

test('FORBIDDEN wins over everything: no option makes an authority change confirmable', async () => {
  const seen = []
  const pilot = createPilot({}, {
    sandbox: async () => { seen.push('handler'); return { status: 'ok' } },
  }, { confirmDestructive: false })
  for (const action of Object.keys(FORBIDDEN)) {
    const answer = await pilot.dispatch(action, { confirm: true })
    assert.equal(answer.status, 'forbidden', `${action} must be refused`)
    assert.equal(typeof answer.reason, 'string')
    assert.equal(typeof answer.alternative, 'string')
  }
  assert.deepEqual(seen, [], 'a forbidden action never reaches a handler')
})

test('prototype-inherited names are unknown actions, never inherited answers', async () => {
  const pilot = createPilot({}, {})
  for (const name of ['toString', 'constructor', 'valueOf', '__proto__', 'hasOwnProperty']) {
    const answer = await pilot.dispatch(name, {})
    assert.equal(answer.status, 'error')
    assert.match(answer.reason, /unknown action/)
  }
})

test('the destructive gate is checked after FORBIDDEN and honours confirm', async () => {
  const pilot = createPilot({}, {
    jobs: async (_ctx, { action }) => ({ status: 'ok', action, ran: true }),
  }, { confirmDestructive: true })
  const refused = await pilot.dispatch('jobs.kill', { id: 'j1' })
  assert.equal(refused.status, 'confirm-required')
  const allowed = await pilot.dispatch('jobs.kill', { id: 'j1', confirm: true })
  assert.equal(allowed.status, 'ok')
})

test('with confirmDestructive off a destructive action runs without confirm', async () => {
  const pilot = createPilot({}, { jobs: async () => ({ status: 'ok' }) }, { confirmDestructive: false })
  const answer = await pilot.dispatch('jobs.kill', { id: 'j1' })
  assert.equal(answer.status, 'ok')
})

test('console.* resolves through the wildcard and reaches the consoleProxy domain', async () => {
  const calls = []
  const pilot = createPilot({}, {
    consoleProxy: async (_ctx, { action, proxied }) => {
      calls.push({ action, proxied })
      return { status: 'ok', action }
    },
  })
  const answer = await pilot.dispatch('console.map', {})
  assert.equal(answer.status, 'ok')
  assert.deepEqual(calls, [{ action: 'console.map', proxied: 'console.map' }])
  // Without a published table the caller's spelling is forwarded verbatim.
  const resolved = resolveAction('console.plugin.remove')
  assert.equal(resolved.spec.domain, 'consoleProxy')
  assert.equal(resolved.proxied, 'console.plugin.remove')
})

test('console.* resolves to the spelling the console plugin actually publishes', () => {
  // Regression for the 2026-12-06 coverage run: the console plugin's table is
  // mostly BARE (`plugin.list`, `ui.open`), so forwarding `console.plugin.list`
  // verbatim answered `unknown action` for 28 of its 30 actions.
  const published = new Set(['console.map', 'console.actions', 'plugin.list', 'ui.open', 'settings.set'])
  assert.equal(resolveAction('console.plugin.list', published).proxied, 'plugin.list')
  assert.equal(resolveAction('console.ui.open', published).proxied, 'ui.open')
  assert.equal(resolveAction('console.settings.set', published).proxied, 'settings.set')
  // The two actions whose own names already carry the prefix stay reachable.
  assert.equal(resolveAction('console.map', published).proxied, 'console.map')
  assert.equal(resolveAction('console.console.map', published).proxied, 'console.map')
  // An unpublished name is still forwarded, and the console's dispatch is the
  // authority that reports it as unknown (never this side guessing).
  assert.equal(resolveAction('console.not.a.real.action', published).proxied, 'console.not.a.real.action')
  // This plugin's own actions are matched literally, never through the proxy.
  assert.equal(resolveAction('console.session.list', published).spec.domain, 'consoleProxy')
  assert.equal(resolveAction('session.list', published).spec.domain, 'session')
})

test('dispatch threads the published console table into resolution', async () => {
  const calls = []
  const pilot = createPilot({}, {
    consoleProxy: async (_ctx, { action, proxied }) => {
      calls.push({ action, proxied })
      return { status: 'ok', action }
    },
  }, { consoleActionsOf: () => new Set(['plugin.list', 'console.map']) })
  await pilot.dispatch('console.plugin.list', {})
  await pilot.dispatch('console.map', {})
  assert.deepEqual(calls, [
    { action: 'console.plugin.list', proxied: 'plugin.list' },
    { action: 'console.map', proxied: 'console.map' },
  ])
  // A throwing provider must degrade to "no table", never break dispatch.
  const forgiving = createPilot({}, { consoleProxy: async (_c, { proxied }) => ({ status: 'ok', proxied }) }, {
    consoleActionsOf: () => { throw new Error('boom') },
  })
  assert.equal((await forgiving.dispatch('console.plugin.list', {})).proxied, 'console.plugin.list')
})

test('the confirmation gate does not mask a malformed call', async () => {
  // Regression for the 2026-12-06 boundary test: `jobs.kill` with no id
  // answered `confirm-required`, telling the caller to "re-run with confirm:
  // true" — advice that is useless, because confirming only produces the
  // parameter error on the second try. Argument validation must come first.
  let reached = 0
  const pilot = createPilot({}, {
    jobs: async () => { reached += 1; return { status: 'error', reason: 'jobs.kill needs a job id' } },
  }, { confirmDestructive: true })

  const malformed = await pilot.dispatch('jobs.kill', {})
  assert.equal(malformed.status, 'error')
  assert.match(malformed.reason, /job id/)
  assert.equal(reached, 1, 'the handler decides, not the gate')

  // With a real id the gate applies as before.
  const gated = await pilot.dispatch('jobs.kill', { id: 'j1' })
  assert.equal(gated.status, 'confirm-required')
  assert.equal(reached, 1, 'the gate stops it before the handler')

  const confirmed = await pilot.dispatch('jobs.kill', { id: 'j1', confirm: true })
  assert.equal(confirmed.status, 'error')
  assert.equal(reached, 2)
})

test('plugin.remove is gated on its own target field', async () => {
  // `plugin.remove` addresses a bundle by `name`, not `id`; a gate that looked
  // for the wrong field would either mask the error or skip the gate.
  const pilot = createPilot({}, {
    consoleProxy: async () => ({ status: 'ok' }),
  }, {
    confirmDestructive: true,
    consoleDestructiveOf: () => new Set(['plugin.remove']),
  })
  const noName = await pilot.dispatch('console.plugin.remove', {})
  assert.equal(noName.status, 'confirm-required', 'console.* carries no target field, so the gate applies')
  const withName = await pilot.dispatch('console.plugin.remove', { name: 'x' })
  assert.equal(withName.status, 'confirm-required')
  assert.equal((await pilot.dispatch('console.plugin.remove', { name: 'x', confirm: true })).status, 'ok')
})

test('a proxied destructive action keeps the confirmation gate', async () => {
  // Regression for the 2026-12-06 real-client gate test: `console.*` carried a
  // static `destructive: false`, so `console.plugin.remove` ran with no
  // `confirm` and deleted whatever it was pointed at. The comment above the
  // wildcard claimed the gate applied — the flag said otherwise.
  const proxied = []
  const handler = { consoleProxy: async (_c, { action }) => { proxied.push(action); return { status: 'ok', action } } }

  // With the gate ON, a destructive proxied action must refuse until confirmed.
  const gated = createPilot({}, handler, {
    confirmDestructive: true,
    consoleDestructiveOf: () => new Set(['plugin.remove']),
  })
  const refused = await gated.dispatch('console.plugin.remove', { name: 'x' })
  assert.equal(refused.status, 'confirm-required')
  assert.deepEqual(proxied, [], 'the proxy must not be reached before confirmation')

  const confirmed = await gated.dispatch('console.plugin.remove', { name: 'x', confirm: true })
  assert.equal(confirmed.status, 'ok')
  assert.equal(proxied.length, 1, 'the proxy is reached exactly once, after confirmation')

  // A NON-destructive proxied action is untouched by the gate.
  const listed = await gated.dispatch('console.plugin.list', {})
  assert.equal(listed.status, 'ok')

  // With the gate OFF (explicitly configured off), the same call runs — that
  // is the documented opt-out behaviour, not a regression. The shipped
  // product default is ON (see index.js); this pins the library switch.
  const ungated = createPilot({}, handler, {
    confirmDestructive: false,
    consoleDestructiveOf: () => new Set(['plugin.remove']),
  })
  assert.equal((await ungated.dispatch('console.plugin.remove', { name: 'x' })).status, 'ok')

  // A host whose console plugin publishes no destructive set is not blocked:
  // a missing table must not freeze every proxied action.
  const noTable = createPilot({}, handler, { confirmDestructive: true })
  assert.equal((await noTable.dispatch('console.plugin.remove', { name: 'x' })).status, 'ok')
})

test('proxied authority actions are forbidden, not unknown', async () => {
  // 真机复测（2026-12-18）：`console.sandbox.setMode` 经代理转发后收到
  // `unknown action`，读起来像「没这回事」。正确口径是与裸名一致的
  // `forbidden` + 原因 + 替代做法，且代理处理器根本不该被调到。
  let reached = 0
  const pilot = createPilot({}, {
    consoleProxy: async () => { reached += 1; return { status: 'ok' } },
  }, { confirmDestructive: false })
  for (const bare of Object.keys(FORBIDDEN)) {
    const answer = await pilot.dispatch(`console.${bare}`, { confirm: true })
    assert.equal(answer.status, 'forbidden', `console.${bare} must be refused as forbidden`)
    assert.equal(typeof answer.reason, 'string')
    assert.equal(typeof answer.alternative, 'string')
    assert.equal(answer.alternative, FORBIDDEN[bare].alternative)
  }
  assert.equal(reached, 0, 'a forbidden proxied action never reaches the console dispatcher')
})

test('confirm-required carries a human impact line and a ready-to-retry call', async () => {
  const pilot = createPilot({}, {
    jobs: async () => ({ status: 'ok' }),
  }, { confirmDestructive: true })
  const refused = await pilot.dispatch('jobs.kill', { id: 'j1' })
  assert.equal(refused.status, 'confirm-required')
  assert.match(refused.impact, /j1/)
  assert.match(refused.impact, /无法恢复/)
  assert.deepEqual(refused.retry, { action: 'jobs.kill', args: { id: 'j1', confirm: true } })
})

test('a registered action with no handler is reported as a missing domain, not a crash', async () => {
  const pilot = createPilot({}, {})
  const answer = await pilot.dispatch('session.list', {})
  assert.equal(answer.status, 'error')
  assert.match(answer.reason, /no handler for domain "session"/)
})

test('listActions returns the registry as data', () => {
  const pilot = createPilot({})
  const entries = pilot.listActions()
  assert.ok(entries.length > 0)
  for (const entry of entries) {
    assert.equal(typeof entry.name, 'string')
    assert.equal(typeof entry.domain, 'string')
    assert.equal(typeof entry.mutating, 'boolean')
  }
})

test('ACTIONS keeps its four authority boundaries out of the table', () => {
  for (const forbidden of Object.keys(FORBIDDEN)) {
    assert.equal(Object.hasOwn(ACTIONS, forbidden), false, `${forbidden} must never be a registered action`)
  }
})

test('present drops undefined keys; presentDeep drops holes at any depth', () => {
  assert.deepEqual(present({ a: 1, b: undefined }), { a: 1 })
  assert.deepEqual(presentDeep({ a: 1, b: { c: undefined, d: 2 }, e: [1, 2] }), { a: 1, b: { d: 2 }, e: [1, 2] })
  assert.deepEqual(presentDeep({ a: [1, undefined] }), {})
  assert.deepEqual(presentDeep([1, 2, 3]), [1, 2, 3])
})

test('allowPrivileged: true routes FORBIDDEN and console.<FORBIDDEN> to the privileged domain', async () => {
  const seen = []
  const pilot = createPilot(
    {},
    {
      privileged: async (_ctx, req) => {
        seen.push(req)
        return { status: 'ok', action: req.action }
      },
    },
    { allowPrivileged: true },
  )
  for (const name of Object.keys(FORBIDDEN)) {
    const direct = await pilot.dispatch(name, { test: 1 })
    assert.equal(direct.status, 'ok', `${name} should pass when allowPrivileged is true`)
    const proxied = await pilot.dispatch(`console.${name}`, { test: 2 })
    assert.equal(proxied.status, 'ok', `console.${name} should pass when allowPrivileged is true`)
  }
  assert.equal(seen.length, Object.keys(FORBIDDEN).length * 2)
})
