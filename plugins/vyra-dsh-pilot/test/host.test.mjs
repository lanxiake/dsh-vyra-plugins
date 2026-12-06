// index.js — the assembly facts that decide whether the plugin loads and
// whether anything external can reach it.
//
// Two halves: pure helpers (fence, discovery write, host-shape detection,
// relaunch planning) and the endpoint contract (POST {action, args}).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createEndpoint, fenceProblem, launchTokenOf, writeDiscovery, failure } from '../index.js'
import { detectHostShape, planRelaunch, relaunchArgs, relaunchLauncherScript, resolveDshBin } from '../domains/host.js'

// --- fence ---------------------------------------------------------------

test('fence refuses a missing or unparseable host header', () => {
  assert.equal(fenceProblem({ headers: {} }), 'missing host header')
  assert.equal(fenceProblem({ headers: { host: 'http://[bad' } }), 'unparseable host "http://[bad"')
})

test('fence admits loopback authorities and refuses everything else', () => {
  for (const host of ['127.0.0.1:49503', 'localhost:3000', '[::1]:8080', '127.0.0.2:1']) {
    assert.equal(fenceProblem({ headers: { host } }), undefined, host)
  }
  for (const host of ['evil.example:80', '10.0.0.5:3000', 'example.test']) {
    assert.match(fenceProblem({ headers: { host } }), /neither loopback nor an admitted authority/, host)
  }
})

test('fence admits the listener bind host and explicit trusted authorities', () => {
  assert.equal(fenceProblem({ headers: { host: '192.168.1.9:3000' } }, { bindHost: '192.168.1.9' }), undefined)
  assert.equal(fenceProblem({ headers: { host: 'box.lan:3000' } }, { trustedHosts: ['box.lan:3000'] }), undefined)
})

test('fence refuses cross-site markers and a mismatched origin', () => {
  assert.equal(fenceProblem({ headers: { host: '127.0.0.1:1', 'sec-fetch-site': 'cross-site' } }), 'cross-site request')
  assert.match(
    fenceProblem({ headers: { host: '127.0.0.1:49503', origin: 'http://evil.example' } }),
    /does not match host/,
  )
  assert.equal(fenceProblem({ headers: { host: '127.0.0.1:49503', origin: 'http://127.0.0.1:49503' } }), undefined)
})

// --- discovery -----------------------------------------------------------

test('writeDiscovery writes atomically and reports failure instead of throwing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pilot-discovery-'))
  try {
    const path = join(dir, 'pilot', 'endpoint.json')
    const ok = writeDiscovery({ origin: 'http://127.0.0.1:1', pid: 1 }, { path })
    assert.equal(ok, true)
    const record = JSON.parse(readFileSync(path, 'utf8'))
    assert.equal(record.origin, 'http://127.0.0.1:1')

    const broken = writeDiscovery({ origin: 'x' }, {
      path,
      fs: {
        mkdirSync: () => {},
        writeFileSync: () => { throw new Error('EROFS') },
        renameSync: () => {},
      },
    })
    assert.equal(broken, false, 'a read-only home is a warning, never a load failure')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('failure() omits an absent message rather than writing an undefined key', () => {
  assert.deepEqual(failure('boom'), { ok: false, error: 'boom' })
  assert.equal(Object.hasOwn(failure(undefined), 'error'), false)
})

// --- endpoint ------------------------------------------------------------

/** A minimal request/response pair for driving the handler directly. */
function exchange(body, { method = 'POST', headers = { host: '127.0.0.1:1' } } = {}) {
  const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
  const req = {
    method,
    headers,
    async *[Symbol.asyncIterator]() { yield* chunks },
  }
  const answer = { status: 0, headers: {}, text: '' }
  const res = {
    writeHead(status, headers) { answer.status = status; answer.headers = headers },
    end(text) { answer.text = String(text ?? '') },
  }
  return { req, res, answer }
}

function pilotStub() {
  const calls = []
  return {
    calls,
    async dispatch(action, args) {
      calls.push({ action, args })
      return action === 'boom' ? { status: 'error', reason: 'kaboom' } : { status: 'ok', action, args }
    },
  }
}

/**
 * A host auth fence that admits everything.
 *
 * `createEndpoint` now asks the host's own fence (`connection.requestRejection`)
 * and is FAIL-CLOSED: with no fence service it answers 503, because a missing
 * fence is a wiring error rather than "this machine is trusted". These tests
 * exercise the endpoint's own behaviour, so they inject an admitting fence —
 * the fence's own verdicts are covered separately below.
 */
const OPEN_FENCE = { connection: { requestRejection: () => undefined } }

/** A fence that rejects with one status, or throws, or breaks the contract. */
function fenceWith(verdict) {
  return {
    connection: {
      requestRejection: () => {
        if (verdict instanceof Error) throw verdict
        return verdict
      },
    },
  }
}

test('endpoint dispatches, merging top-level confirm into args', async () => {
  const pilot = pilotStub()
  const handler = createEndpoint(pilot, OPEN_FENCE)
  const { req, res, answer } = exchange({ action: 'jobs.kill', args: { id: 'j1' }, confirm: true })
  await handler(req, res)
  assert.equal(answer.status, 200)
  assert.deepEqual(pilot.calls, [{ action: 'jobs.kill', args: { id: 'j1', confirm: true } }])
})

test('endpoint refuses non-POST, bad bodies and a missing action with 4xx JSON', async () => {
  const handler = createEndpoint(pilotStub(), OPEN_FENCE)
  for (const [body, method, status] of [
    [undefined, 'GET', 405],
    [[1, 2], 'POST', 400],
    [{ args: {} }, 'POST', 400],
    [JSON.parse('{"action":""}'), 'POST', 400],
  ]) {
    const { req, res, answer } = exchange(body, { method })
    await handler(req, res)
    assert.equal(answer.status, status, `${method} ${JSON.stringify(body)}`)
    assert.equal(JSON.parse(answer.text).ok, false)
  }
})

test('endpoint answers a non-JSON body with 400 and a reason', async () => {
  const handler = createEndpoint(pilotStub(), OPEN_FENCE)
  const chunks = [Buffer.from('{not json')]
  const req = { method: 'POST', headers: { host: '127.0.0.1:1' }, async *[Symbol.asyncIterator]() { yield* chunks } }
  const answer = { status: 0, text: '' }
  const res = { writeHead(status) { answer.status = status }, end(text) { answer.text = text } }
  await handler(req, res)
  assert.equal(answer.status, 400)
  assert.match(JSON.parse(answer.text).error, /JSON/)
})

test('endpoint refuses an untrusted host before any dispatch', async () => {
  const pilot = pilotStub()
  const handler = createEndpoint(pilot, OPEN_FENCE)
  const { req, res, answer } = exchange({ action: 'session.list' }, { headers: { host: 'evil.example' } })
  await handler(req, res)
  assert.equal(answer.status, 403)
  assert.deepEqual(pilot.calls, [])
})

// --- the host auth fence ------------------------------------------------

test('the endpoint applies the HOST auth fence, and is fail-closed', async () => {
  // Regression for the 2026-12-06 deep test: the pilot endpoint only checked
  // for a loopback Host header, so an ANONYMOUS request from any local process
  // received 490 KB of session data — while the team surface on the same host
  // answered 401 for the same request. Loopback is not authentication.
  const pilot = pilotStub()

  // ① An unauthenticated request is refused, and NOTHING is dispatched.
  const denied = createEndpoint(pilot, fenceWith(401))
  const first = exchange({ action: 'session.list' })
  await denied(first.req, first.res)
  assert.equal(first.answer.status, 401)
  assert.deepEqual(pilot.calls, [], 'an unauthenticated call must not reach dispatch')

  // ② A cross-origin request is refused with the fence's 403.
  const forbidden = createEndpoint(pilot, fenceWith(403))
  const second = exchange({ action: 'session.list' })
  await forbidden(second.req, second.res)
  assert.equal(second.answer.status, 403)
  assert.deepEqual(pilot.calls, [])

  // ③ A MISSING fence refuses with 503 — a wiring error is not trust.
  const noFence = createEndpoint(pilot, {})
  const third = exchange({ action: 'session.list' })
  await noFence(third.req, third.res)
  assert.equal(third.answer.status, 503)
  assert.deepEqual(pilot.calls, [])

  // ④ A fence that throws refuses, keeping its message.
  const throwing = createEndpoint(pilot, fenceWith(new Error('fence exploded')))
  const fourth = exchange({ action: 'session.list' })
  await throwing(fourth.req, fourth.res)
  assert.equal(fourth.answer.status, 500)
  assert.match(fourth.answer.text, /fence exploded/)

  // ⑤ A fence breaking its contract (200/true/null) refuses, never allows.
  for (const bogus of [200, true, null, 'ok']) {
    const broken = createEndpoint(pilot, fenceWith(bogus))
    const probe = exchange({ action: 'session.list' })
    await broken(probe.req, probe.res)
    assert.equal(probe.answer.status, 500, `a fence returning ${JSON.stringify(bogus)} must refuse`)
  }
  assert.deepEqual(pilot.calls, [], 'no refused call may reach dispatch')

  // ⑥ The admitting fence (undefined) is the ONLY way through.
  const open = createEndpoint(pilot, OPEN_FENCE)
  const ok = exchange({ action: 'session.list' })
  await open(ok.req, ok.res)
  assert.equal(ok.answer.status, 200)
  assert.equal(pilot.calls.length, 1)
})

// --- host shape and relaunch -------------------------------------------

test('host shape: electron runtime, RUN_AS_NODE, asar entry and electron execPath all mean hosted', () => {
  for (const deps of [
    { versions: { electron: '30.0.0' }, execPath: 'C:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe' },
    { env: { ELECTRON_RUN_AS_NODE: '1' }, execPath: 'C:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe' },
    { argv: ['electron', 'C:\\app\\resources\\app.asar\\dsh\\lib\\bin.js'], execPath: 'C:\\node.exe' },
    { execPath: 'C:\\node_modules\\electron\\dist\\electron.exe', versions: {} },
    { execPath: 'C:\\node.exe', resourcesPath: 'C:\\app\\resources', versions: {} },
  ]) {
    const shape = detectHostShape(deps)
    assert.equal(shape.hosted, true, JSON.stringify(deps))
    assert.equal(shape.kind, 'desktop-shell')
    assert.ok(shape.reasons.length > 0)
  }
})

test('host shape: a plain node process is standalone', () => {
  const shape = detectHostShape({
    env: {},
    versions: { node: '24.0.0' },
    execPath: 'C:\\Program Files\\nodejs\\node.exe',
    argv: ['C:\\Program Files\\nodejs\\node.exe', 'C:\\npm\\dsh\\lib\\bin.js', 'web'],
    resourcesPath: undefined,
  })
  assert.equal(shape.hosted, false)
  assert.equal(shape.kind, 'standalone')
  assert.deepEqual(shape.reasons, [])
})

// --- the packaged-build false positive (real-client regression) -----------

const PACKAGED = 'C:\\Users\\u\\AppData\\Local\\Programs\\DeepSeek Harness'

test('host shape: the official launcher CLI is standalone, not desktop-shell', () => {
  // Regression for the 2026-12-06 real-client test. `dsh.cmd` runs the SAME
  // Electron binary with ELECTRON_RUN_AS_NODE=1 and the SAME app.asar, so all
  // five packaged-build signals are true — but the entry module is the
  // launcher's lib/cli.js, which owns its own port. It was reported as
  // desktop-shell and host.relaunch refused itself.
  const shape = detectHostShape({
    env: { ELECTRON_RUN_AS_NODE: '1' },
    versions: { node: '24.0.0', electron: '44.7.0' },
    execPath: `${PACKAGED}\\DeepSeek Harness.exe`,
    argv: [
      `${PACKAGED}\\runtime\\cli\\bin\\..\\..\\..\\..\\DeepSeek Harness.exe`,
      '--expose-internals',
      `${PACKAGED}\\resources\\app.asar\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\cli.js`,
      '--profile', 'web', '--no-open', '--port', '45991',
    ],
    resourcesPath: `${PACKAGED}\\resources`,
  })
  assert.equal(shape.hosted, false)
  assert.equal(shape.kind, 'standalone')
  assert.match(shape.reasons.join(' '), /launcher CLI/)
})

test('host shape: the desktop host bootstrap stays hosted', () => {
  // The same packaged build, but entered through the shell's own index.js.
  const shape = detectHostShape({
    env: { ELECTRON_RUN_AS_NODE: '1' },
    versions: { node: '24.0.0', electron: '44.7.0' },
    execPath: `${PACKAGED}\\DeepSeek Harness.exe`,
    argv: [
      `${PACKAGED}\\DeepSeek Harness.exe`,
      '--expose-internals',
      `${PACKAGED}\\resources\\app.asar\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\index.js`,
      `${PACKAGED}\\resources\\app.asar\\dsh`,
      'C:\\Users\\u\\.dsh\\profiles\\desktop',
    ],
    resourcesPath: `${PACKAGED}\\resources`,
  })
  assert.equal(shape.hosted, true)
  assert.equal(shape.kind, 'desktop-shell')
})

test('host shape: an unrecognised packaged entry stays conservatively hosted', () => {
  // Only a recognised cli.js entry may neutralise the packaged signals:
  // refusing a relaunch is recoverable, killing a shell-managed host is not.
  const shape = detectHostShape({
    env: { ELECTRON_RUN_AS_NODE: '1' },
    versions: { node: '24.0.0', electron: '44.7.0' },
    execPath: `${PACKAGED}\\DeepSeek Harness.exe`,
    argv: [`${PACKAGED}\\DeepSeek Harness.exe`, '--expose-internals', `${PACKAGED}\\resources\\app.asar\\dsh\\lib\\bin.js`],
    resourcesPath: `${PACKAGED}\\resources`,
  })
  assert.equal(shape.hosted, true)
  assert.equal(shape.kind, 'desktop-shell')
})

test('launchTokenOf reads the host token off authenticatedUrl', () => {
  // The discovery file carries this token so a CLI on this machine can
  // authenticate without the user copying it out of the terminal after a
  // restart (a relaunch rotates the secret).
  //
  // ⚠ This only works when `connection` is DECLARED in the plugin's
  // `ctx.inject([...])` list: Cordis resolves a service only through a context
  // that declared it, so `owner.get('connection')` returns `undefined` forever
  // when it was not injected — no error, just silence. That is exactly how the
  // first version shipped a discovery file with no `token` field while the code
  // read correctly. The test below pins the resolver side; the inject list is
  // asserted in index.test-adjacent checks because it is module wiring.
  const owner = {
    get: (key) => (key === 'connection'
      ? { authenticatedUrl: (base) => `${base}?token=HOST-TOKEN` }
      : undefined),
    webServer: { getOrigin: () => 'http://127.0.0.1:49503', host: '127.0.0.1', port: 49503 },
  }
  assert.equal(launchTokenOf(owner), 'HOST-TOKEN')

  // No service, no method, or a URL without a token all yield undefined rather
  // than throwing: the endpoint still works, the CLI just reports the 401.
  assert.equal(launchTokenOf({ get: () => undefined, webServer: owner.webServer }), undefined)
  assert.equal(launchTokenOf({ get: () => ({}), webServer: owner.webServer }), undefined)
  assert.equal(launchTokenOf({
    get: () => ({ authenticatedUrl: () => 'http://127.0.0.1:1/' }),
    webServer: owner.webServer,
  }), undefined)
  assert.equal(launchTokenOf({
    get: () => ({ authenticatedUrl: () => { throw new Error('boom') } }),
    webServer: owner.webServer,
  }), undefined)
})

test('the endpoint module declares every service it resolves', () => {
  // A structural guard for the same trap: list the services index.js happens
  // to resolve through `get()` AND the ones it declares, so an undeclared read
  // added later fails here instead of silently returning undefined at runtime.
  const source = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const declared = new Set()
  for (const match of source.matchAll(/ctx\.inject\(\s*\[([^\]]*)\]/gu)) {
    for (const name of match[1].split(',')) {
      const trimmed = name.trim().replace(/^['"]|['"]$/gu, '')
      if (trimmed !== '') declared.add(trimmed)
    }
  }
  // `get('x')` / `get?.('x')` calls on a CONTEXT (not on a plain object).
  const resolved = new Set()
  for (const match of source.matchAll(/\b(?:owner|ctx)\??\.get\??\.\(\s*['"]([a-zA-Z]+)['"]/gu)) {
    resolved.add(match[1])
  }
  for (const name of resolved) {
    if (name === 'skills') continue // injected in its own block above
    assert.ok(declared.has(name), `index.js resolves "${name}" but never declares it in ctx.inject — Cordis will return undefined`)
  }
})

test('planRelaunch refuses an empty bin and otherwise builds a bounded plan', () => {
  assert.equal(planRelaunch({ binPath: '' }).ok, false)
  const plan = planRelaunch({ binPath: '/x/bin.js', args: ['web', '--no-open'], port: 49503 }).plan
  assert.equal(plan.port, 49503)
  assert.ok(plan.deadlineMs > 0)
  assert.deepEqual(plan.args, ['web', '--no-open'])
})

test('relaunchArgs replays the launch arguments with the port pinned', () => {
  // Regression for the 2026-12-06 relaunch test: the domain passed `args: []`,
  // so the new process started with no --profile and no --port, never bound
  // the listener, and reported success while serving nothing.
  assert.deepEqual(
    relaunchArgs(['--profile', 'web', '--no-open', '--port', '45991'], 45991),
    ['--profile', 'web', '--no-open', '--port', '45991'],
  )
  // `--port=…` form is rewritten the same way.
  assert.deepEqual(relaunchArgs(['--profile', 'web', '--port=8080'], 45991), ['--profile', 'web', '--port', '45991'])
  // `--port 0` (let the OS pick) must NOT be replayed literally: the new
  // instance would come up on a different port and the caller's URL would die.
  assert.deepEqual(relaunchArgs(['--profile', 'web', '--port', '0'], 45991), ['--profile', 'web', '--port', '45991'])
  // No port argument at all, and no known port: nothing is invented.
  assert.deepEqual(relaunchArgs(['--profile', 'web'], null), ['--profile', 'web'])
  // A bound port with no --port flag pins one, so the new instance lands on
  // the same URL the old one answered.
  assert.deepEqual(relaunchArgs(['--profile', 'web'], 45991), ['--profile', 'web', '--port', '45991'])
  assert.deepEqual(relaunchArgs(undefined, null), [])
})

test('resolveDshBin prefers the explicit env var and only returns existing paths', () => {
  const fs = { existsSync: (p) => p === 'C:\\ok\\bin.js' }
  assert.equal(resolveDshBin({ env: { DSH_PILOT_BIN: 'C:\\ok\\bin.js' }, fs }), 'C:\\ok\\bin.js')
  assert.equal(resolveDshBin({ env: { DSH_PILOT_BIN: 'C:\\missing\\bin.js' }, fs, argv1: 'C:\\ok\\bin.js' }), 'C:\\ok\\bin.js')
  assert.equal(resolveDshBin({ env: {}, fs, argv1: 'C:\\missing\\bin.js' }), null)
})

test('the relaunch shim only waits for the port and spawns, never kills', () => {
  const script = relaunchLauncherScript()
  assert.match(script, /DSH_PILOT_RELAUNCH_PLAN/)
  assert.match(script, /freeProbe/)
  assert.match(script, /spawn\(process\.execPath/)
  assert.doesNotMatch(script, /kill/i, 'the shim must never kill a process')
})
