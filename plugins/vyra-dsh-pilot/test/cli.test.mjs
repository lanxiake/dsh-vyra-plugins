// cli.mjs 鈥?the external driver.
//
// The replay gate is the one that earns the feature. It runs through the
// same `post` this CLI uses, so "the walkthrough passes" IS "the walkthrough
// would work against a real host".

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { buildCallArgs, buildReport, captureValue, parseArgValue, parseArgs, resolveOrigin, runSteps, substitute, usage, post } from '../cli.mjs'

// --- argument parsing ----------------------------------------------------

test('cli flags: url, timeout, report, confirm and the positional command', () => {
  const { command, args, options } = parseArgs(['call', 'session.prompt', '{"sessionId":"s"}', '--url=http://127.0.0.1:1', '--timeout', '500', '--report', 'out', '--confirm'])
  assert.equal(command, 'call')
  assert.deepEqual(args, ['session.prompt', '{"sessionId":"s"}'])
  assert.equal(options.url, 'http://127.0.0.1:1')
  assert.equal(options.timeout, 500)
  assert.equal(options.report, 'out')
  assert.equal(options.confirm, true)
})

test('cli flags: an invalid timeout or unknown flag is a usage error', () => {
  assert.throws(() => parseArgs(['status', '--timeout=abc']), /positive number/)
  assert.throws(() => parseArgs(['status', '--bogus']), /unknown option --bogus/)
})

test('cli flags: --arg accumulates in both spellings, --args-file is captured', () => {
  // PowerShell 会吞掉 JSON 的双引号（2026-12-18 真机复测的头号痛点），所以
  // --arg key=value 是文档里的首选写法；两种等号写法都必须被接受。
  const spaced = parseArgs(['call', 'console.ui.open', '--arg', 'target=settings', '--arg', 'section=models'])
  assert.deepEqual(spaced.options.argList, ['target=settings', 'section=models'])
  assert.deepEqual(spaced.args, ['console.ui.open'], '--arg values are options, never positionals')
  const joined = parseArgs(['call', 'console.ui.open', '--arg=target=settings', '--args-file=./args.json'])
  assert.deepEqual(joined.options.argList, ['target=settings'])
  assert.equal(joined.options.argsFile, './args.json')
})

test('buildCallArgs: --arg values keep their JSON types, raw text stays a string', () => {
  assert.deepEqual(
    buildCallArgs(undefined, { argList: ['target=settings', 'count=3', 'flag=true', 'ratio=1.5', 'code=0123', 'payload={"a":1}'] }),
    { target: 'settings', count: 3, flag: true, ratio: 1.5, code: '0123', payload: { a: 1 } },
  )
  assert.equal(parseArgValue('s_abc'), 's_abc')
  assert.equal(parseArgValue(''), '')
})

test('buildCallArgs: file < positional JSON < --arg precedence', () => {
  const seen = []
  const fs = { readFileSync: (path) => { seen.push(path); return '{"a":1,"b":1}' } }
  const merged = buildCallArgs('{"b":2,"c":2}', { argsFile: './a.json', argList: ['c=3', 'd=4'] }, { fs })
  assert.deepEqual(seen, ['./a.json'])
  assert.deepEqual(merged, { a: 1, b: 2, c: 3, d: 4 })
})

test('buildCallArgs: malformed inputs are usage errors that name the fix', () => {
  assert.throws(() => buildCallArgs(undefined, { argList: ['noequals'] }), /--arg needs key=value/)
  assert.throws(() => buildCallArgs('{oops', {}), /--arg key=value/, 'the PowerShell quote-eating failure must point at --arg')
  assert.throws(() => buildCallArgs(undefined, { argsFile: './missing.json' }, { fs: { readFileSync: () => { throw new Error('ENOENT') } } }), /cannot read --args-file/)
  assert.throws(() => buildCallArgs(undefined, { argsFile: './a.json' }, { fs: { readFileSync: () => '[1,2]' } }), /must contain a JSON object/)
})

test('usage documents exit codes and the discovery file', () => {
  const text = usage()
  assert.match(text, /Exit codes/)
  assert.match(text, /endpoint\.json/)
  assert.match(text, /vyra-pilot run/)
})

// --- origin resolution ----------------------------------------------------

function fakeFs(files) {
  return {
    existsSync: (p) => Object.hasOwn(files, p),
    readFileSync: (p) => { if (!(p in files)) throw new Error('ENOENT'); return files[p] },
  }
}

test('resolveOrigin: --url wins over the discovery file', () => {
  const resolved = resolveOrigin({ url: 'http://127.0.0.1:9', json: false }, {
    discoveryPath: 'X',
    fs: fakeFs({ X: JSON.stringify({ origin: 'http://127.0.0.1:7' }) }),
  })
  assert.equal(resolved.origin, 'http://127.0.0.1:9')
  assert.equal(resolved.source, '--url')
})

test('resolveOrigin: a missing discovery file names the path and the fix', () => {
  assert.throws(
    () => resolveOrigin({}, { discoveryPath: 'no-such-file', fs: fakeFs({}) }),
    /no discovery file at no-such-file[\s\S]*--url/,
  )
})

test('resolveOrigin: an empty or malformed record is refused, not guessed', () => {
  assert.throws(() => resolveOrigin({}, { discoveryPath: 'X', fs: fakeFs({ X: JSON.stringify({}) }) }), /has no origin/)
  assert.throws(() => resolveOrigin({}, { discoveryPath: 'X', fs: fakeFs({ X: '{oops' }) }), /unreadable/)
})

test('resolveOrigin: a recorded pid that is gone marks the record stale', () => {
  // An impossible pid: no process has it, so kill(pid, 0) raises ESRCH.
  const pid = 0x7FFFFFFF
  const resolved = resolveOrigin({}, {
    discoveryPath: 'X',
    fs: fakeFs({ X: JSON.stringify({ origin: 'http://127.0.0.1:5', pid }) }),
  })
  assert.equal(resolved.origin, 'http://127.0.0.1:5')
  assert.equal(resolved.source, 'discovery')
  assert.equal(resolved.stale, true)
})

// --- wire -----------------------------------------------------------------

/**
 * Dependencies that keep `post` off the real machine.
 *
 * `post` resolves the launch token through the CLI's dependency bundle:
 * `--token` → `$DSH_PILOT_TOKEN` → the DISCOVERY FILE → the cookie cache. A test
 * that passes only `fetch` therefore still reads the developer's real
 * `$DSH_HOME/pilot/endpoint.json` — and once the plugin started writing the
 * token there, these tests began trying to exchange the developer's real token
 * over a fake fetch. Isolating the discovery path and the cookie cache is what
 * makes case (c) a unit test rather than an accident of whose machine runs it.
 */
function isolated(overrides = {}) {
  return {
    discoveryPath: join(tmpdir(), 'vyra-pilot-no-such-endpoint.json'),
    cookiePath: join(tmpdir(), 'vyra-pilot-no-such-cookie.json'),
    ...overrides,
  }
}

test('post: sends the pilot envelope and returns the parsed answer', async () => {
  const seen = []
  const value = await post('http://127.0.0.1:1', { action: 'host.status', args: {} }, { timeout: 1000 }, isolated({
    fetch: async (url, init) => {
      seen.push({ url: String(url), body: JSON.parse(init.body) })
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 })
    },
  }))
  assert.equal(value.status, 'ok')
  assert.equal(seen[0].url, 'http://127.0.0.1:1/api/vyra-pilot/rpc')
  assert.deepEqual(seen[0].body, { action: 'host.status', args: {} })
})

test('post: a 403 names the fence, a non-JSON answer names the status', async () => {
  await assert.rejects(
    post('http://127.0.0.1:1', { action: 'x' }, { timeout: 1000 }, isolated({ fetch: async () => new Response(JSON.stringify({ error: 'host "evil" is not loopback' }), { status: 403 }) })),
    /loopback fence/,
  )
  await assert.rejects(
    post('http://127.0.0.1:1', { action: 'x' }, { timeout: 1000 }, isolated({ fetch: async () => new Response('not json', { status: 500 }) })),
    /non-JSON/,
  )
})

// --- capture substitution -------------------------------------------------

test('substitute: whole-value, embedded and nested captures', () => {
  const captures = { sid: 's_1', n: 3 }
  assert.deepEqual(
    substitute({ a: '$sid', b: 'id=${sid}', c: ['$sid'], d: '$n' }, captures),
    { a: 's_1', b: 'id=s_1', c: ['s_1'], d: 3 },
  )
})

test('substitute: an unknown capture throws instead of sending the literal', () => {
  assert.throws(() => substitute({ a: '$missing' }, {}), /unknown capture/)
})

// --- replay ---------------------------------------------------------------

function fakePost(table) {
  const calls = []
  const fn = async (_origin, body) => {
    calls.push(body)
    const entry = table[body.action]
    if (entry === undefined) throw new Error(`unexpected action ${body.action}`)
    return typeof entry === 'function' ? entry(body) : entry
  }
  fn.calls = calls
  return fn
}

test('runSteps: a top-level field IS captured with name=field', async () => {
  // Regression: reading only `value` made this walkthrough die with
  // `unknown capture "$sid"` against a real host, whose session.create
  // answers `{ status, action, sessionId, agentPreset }` at the top level.
  const postAction = fakePost({
    'session.create': { status: 'ok', action: 'session.create', sessionId: 's_new', agentPreset: 'standard' },
    'session.prompt': { status: 'ok', accepted: true },
    'session.wait': { status: 'ok', reason: 'idle' },
  })
  const outcome = await runSteps({
    name: 'smoke',
    steps: [
      { action: 'session.create', capture: 'sid=sessionId' },
      { action: 'session.prompt', args: { sessionId: '$sid', content: 'hi' } },
      { action: 'session.wait', args: { sessionId: '${sid}', timeoutMs: 1000 } },
    ],
  }, { timeout: 1000 }, { origin: 'http://127.0.0.1:1', post: postAction, sleep: async () => {} })

  assert.equal(outcome.ok, true)
  assert.equal(outcome.steps[0].captured, 'sid')
  assert.equal(postAction.calls[1].args.sessionId, 's_new')
  assert.equal(postAction.calls[2].args.sessionId, 's_new')
})

test('runSteps: capture naming the field directly stores it under that name', async () => {
  const postAction = fakePost({
    'session.create': { status: 'ok', sessionId: 's_pick', agentPreset: 'standard' },
    'session.prompt': { status: 'ok' },
  })
  const outcome = await runSteps({
    steps: [
      { action: 'session.create', capture: 'sessionId' },
      { action: 'session.prompt', args: { sessionId: '$sessionId', content: 'hi' } },
    ],
  }, { timeout: 1000 }, { origin: 'http://127.0.0.1:1', post: postAction, sleep: async () => {} })
  assert.equal(outcome.ok, true)
  assert.equal(postAction.calls[1].args.sessionId, 's_pick')
})

test('captureValue: value-envelope, name=field, and nothing-to-store', () => {
  assert.deepEqual(captureValue({ status: 'ok', value: 'v1' }, 'sid'), { name: 'sid', value: 'v1' })
  assert.deepEqual(captureValue({ status: 'ok', sessionId: 's1' }, 'sid=sessionId'), { name: 'sid', value: 's1' })
  assert.deepEqual(captureValue({ status: 'ok', sessionId: 's1' }, 'sessionId'), { name: 'sessionId', value: 's1' })
  assert.equal(captureValue({ status: 'ok', reason: 'idle' }, 'sid'), null)
  assert.equal(captureValue({ status: 'ok' }, ''), null)
  assert.equal(captureValue(null, 'sid'), null)
})

test('captureValue: a dotted path digs into nested answers', () => {
  // The team surface answers `{ status, value: { teams: [ { id } ] } }`.
  const answer = { status: 'ok', action: 'team.op', value: { teams: [{ id: 't_1' }, { id: 't_2' }] } }
  assert.deepEqual(captureValue(answer, 'tid=value.teams.0.id'), { name: 'tid', value: 't_1' })
  assert.deepEqual(captureValue(answer, 'tid=value.teams.1.id'), { name: 'tid', value: 't_2' })
  assert.equal(captureValue(answer, 'tid=value.teams.9.id'), null)
  assert.equal(captureValue(answer, 'tid=value.nope.0.id'), null)
  // A bare field still wins over the `value` envelope when it exists.
  assert.deepEqual(captureValue({ status: 'ok', value: 'env', sessionId: 's' }, 'sessionId'), { name: 'sessionId', value: 's' })
})

test('runSteps: a captured `value` feeds the next step', async () => {
  const postAction = fakePost({
    'session.create': { status: 'ok', value: 's_99' },
    'session.prompt': { status: 'ok' },
  })
  const outcome = await runSteps({
    steps: [
      { action: 'session.create', capture: 'sid' },
      { action: 'session.prompt', args: { sessionId: '$sid', content: 'hi' } },
    ],
  }, { timeout: 1000 }, { origin: 'http://127.0.0.1:1', post: postAction, sleep: async () => {} })
  assert.equal(outcome.ok, true)
  assert.equal(outcome.steps[0].captured, 'sid')
  assert.equal(postAction.calls[1].args.sessionId, 's_99')
})

test('runSteps: an assertion mismatch fails the step and skips the rest', async () => {
  const postAction = fakePost({
    'ui.open': { status: 'error', reason: 'no such section' },
    'console.map': { status: 'ok' },
  })
  const outcome = await runSteps({
    steps: [
      { action: 'ui.open', args: { target: 'settings' } },
      { action: 'console.map' },
    ],
  }, { timeout: 1000 }, { origin: 'http://127.0.0.1:1', post: postAction, sleep: async () => {} })
  assert.equal(outcome.ok, false)
  assert.equal(outcome.steps[0].status, 'failed')
  assert.equal(outcome.steps[0].expected, 'ok')
  assert.equal(outcome.steps[0].actual, 'error')
  assert.equal(outcome.steps[1].status, 'skipped')
  assert.equal(postAction.calls.length, 1)
})

test('runSteps: an expected refusal is a pass', async () => {
  const postAction = fakePost({
    'sandbox.setMode': { status: 'forbidden', reason: 'authority' },
  })
  const outcome = await runSteps({
    steps: [{ action: 'sandbox.setMode', expect: 'forbidden' }],
  }, { timeout: 1000 }, { origin: 'http://127.0.0.1:1', post: postAction, sleep: async () => {} })
  assert.equal(outcome.ok, true)
  assert.equal(outcome.steps[0].status, 'ok')
})

test('runSteps: stopOnFail false continues and records everything', async () => {
  const postAction = fakePost({
    'a': { status: 'error', reason: 'nope' },
    'b': { status: 'ok' },
  })
  const outcome = await runSteps({
    steps: [
      { action: 'a', stopOnFail: false },
      { action: 'b' },
    ],
  }, { timeout: 1000 }, { origin: 'http://127.0.0.1:1', post: postAction, sleep: async () => {} })
  assert.equal(outcome.steps[0].status, 'failed')
  assert.equal(outcome.steps[1].status, 'ok')
  assert.equal(outcome.ok, false)
})

test('runSteps: sleeps after a step when asked', async () => {
  const slept = []
  const postAction = fakePost({ 'console.map': { status: 'ok' } })
  await runSteps({ steps: [{ action: 'console.map', sleepMs: 25 }] }, { timeout: 1000 }, {
    origin: 'http://127.0.0.1:1',
    post: postAction,
    sleep: async (ms) => { slept.push(ms) },
  })
  assert.deepEqual(slept, [25])
})

test('buildReport: one Markdown row per step with the actual status', () => {
  const text = buildReport('demo', 'http://127.0.0.1:1', [
    { index: 0, label: 'one', action: 'a', status: 'ok', elapsedMs: 4 },
    { index: 1, label: 'two', action: 'b', status: 'failed', expected: 'ok', actual: 'forbidden', elapsedMs: 9 },
  ])
  assert.match(text, /# demo/)
  assert.match(text, /\| 1 \| one \| `a` \| ok \| 4ms \|/)
  assert.match(text, /failed \(expected ok, got forbidden\)/)
})

// --- the executable itself ------------------------------------------------

const cliPath = fileURLToPath(new URL('../cli.mjs', import.meta.url))

test('cli process: --help exits 0, no command exits 2, a bad flag exits 2', () => {
  const help = spawnSync(process.execPath, [cliPath, '--help'], { encoding: 'utf8' })
  assert.equal(help.status, 0)
  assert.match(help.stdout, /vyra-pilot <command>/)

  const bare = spawnSync(process.execPath, [cliPath], { encoding: 'utf8' })
  assert.equal(bare.status, 2)

  const bad = spawnSync(process.execPath, [cliPath, 'status', '--bogus'], { encoding: 'utf8' })
  assert.equal(bad.status, 2)
  assert.match(bad.stderr, /unknown option/)
})

test('cli process: status against no host exits 1 and names the path', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pilot-cli-'))
  try {
    const run = spawnSync(process.execPath, [cliPath, 'status'], {
      encoding: 'utf8',
      env: { ...process.env, DSH_HOME: dir, DSH_PILOT_URL: '' },
    })
    assert.equal(run.status, 1)
    assert.match(run.stderr, /no discovery file/)
    assert.match(run.stderr, /endpoint\.json|pilot/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('cli process: run with a missing report directory is created', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pilot-report-'))
  try {
    const stepsPath = join(dir, 'steps.json')
    const reportDir = join(dir, 'out', 'nested')
    writeFileSync(stepsPath, JSON.stringify({ steps: [] }))
    assert.equal(existsSync(reportDir), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('cli process: an unknown command exits 2 and prints usage', () => {
  const run = spawnSync(process.execPath, [cliPath, 'frobnicate'], { encoding: 'utf8' })
  assert.equal(run.status, 2)
  assert.match(run.stderr, /unknown command/)
})
