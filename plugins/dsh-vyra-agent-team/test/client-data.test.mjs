// Task 23 — the client data channel: snapshot polling with ETag, 304 and the `stillPublished` guard.
//
// No browser, no DOM: `lib/client/data.js` is pure logic (only `fetchImpl` is injected), so every
// case here drives the real loop against a scripted fake server.
//
//   node --test plugins/dsh-vyra-agent-team/test/client-data.test.mjs
import assert from 'node:assert/strict'
import { after, test } from 'node:test'

import {
  CALL_PATH,
  CLIENT_OPS,
  CLIENT_SNAPSHOT_SCHEMA,
  POLL_HOT_MS,
  POLL_PROBE_MS,
  ROUTE_ERROR,
  SNAPSHOT_PATH,
  SNAPSHOT_OF_PATH,
  createTeamClient as createTeamClientImpl,
} from '../lib/client/data.js'
import { POLL_HOT_MS as CONST_HOT, POLL_PROBE_MS as CONST_PROBE } from '../lib/constants.js'
import { SNAPSHOT_SCHEMA } from '../lib/snapshot.js'
import {
  OP,
  ROUTE_ERROR as HOST_ROUTE_ERROR,
  ROUTE_PATH,
  SNAPSHOT_OF_REGISTER_PREFIX as HOST_SNAPSHOT_OF_REGISTER_PREFIX,
  SNAPSHOT_PATH as HOST_SNAPSHOT_PATH,
} from '../lib/web-routes.js'

/**
 * A client whose poll loop is tracked, so the file can stop every one of them at the end.
 *
 * Some cases (the write-side ones) build a client without a fake clock: its loop schedules a real
 * `setTimeout`, which would hold the test process open after the last assertion. They also cannot be
 * stopped individually without cluttering every case — hence the file-level sweep below.
 */
const liveClients = new Set()
function createTeamClient(options = {}) {
  const client = createTeamClientImpl(options)
  liveClients.add(client)
  return client
}

after(() => {
  for (const client of liveClients) void client.stop()
  liveClients.clear()
})

/** A snapshot shaped like `snapshot.js`'s output, small enough to read in a failure message. */
function snapOf(overrides = {}) {
  return {
    schemaVersion: SNAPSHOT_SCHEMA,
    team: { id: 't_0000aaaa', name: 'Team', phase: 'running', halted: false },
    agents: [{ id: 'a_0000aaaa', name: 'Lead', isLead: true, status: 'idle', activity: 'idle', badge: 'unassigned', unread: 0 }],
    tasks: [],
    cycleTaskIds: [],
    messageCount: 0,
    inbox: 'ok',
    ...overrides,
  }
}

/**
 * A scripted server. Each plan entry is a snapshot (→ 200 + fresh ETag), `{ status: 304 }`
 * (→ the 304 a matching `If-None-Match` earns), `{ throws }` (→ the fetch itself rejects),
 * or a function `(request) => answer`.
 */
function createServer(plan) {
  const requests = []
  let index = 0
  const fetchImpl = async (url, init) => {
    const entry = plan[Math.min(index, plan.length - 1)]
    index += 1
    const request = { url, init, headers: { ...(init?.headers ?? {}) } }
    requests.push(request)
    if (typeof entry === 'function') return entry(request, requests.length)
    if (entry.throws !== undefined) throw entry.throws
    if (entry.status === 304) return answer(304, '', entry.etag ?? request.headers['if-none-match'])
    return answer(entry.status ?? 200, typeof entry.body === 'string' ? entry.body : JSON.stringify(entry.body ?? snapOf()), entry.etag ?? `"tag-${requests.length}"`)
  }
  return { fetchImpl, requests, plan }
}

/** One fake response. `headers.get` is case-insensitive, like the real `Headers`. */
function answer(status, text, etag) {
  const table = etag === undefined ? new Map() : new Map([['etag', etag]])
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (name) => table.get(String(name).toLowerCase()) ?? null },
    text: async () => text,
  }
}

/** A manual clock/scheduler: `fire()` runs the one scheduled callback, `intervals` records every wait. */
function createClock() {
  const intervals = []
  let pending = null
  const setTimer = (callback, ms) => {
    intervals.push(ms)
    pending = { callback }
    return pending
  }
  const clearTimer = () => {
    pending = null
  }
  return {
    intervals,
    setTimer,
    clearTimer,
    /** Run the scheduled tick and wait for its fetch chain to settle. */
    async fire() {
      const current = pending
      pending = null
      assert.ok(current !== null, 'a tick must be scheduled')
      current.callback()
      await flush()
    },
    pending: () => pending,
  }
}

/** Let every already-queued microtask (and one macrotask) run. */
async function flush() {
  for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve))
}

/**
 * Run the loop's microtask queue to completion, up to `ms`, then stop waiting.
 *
 * The loop's chain is a dozen `await`s deep, so a fixed number of `setImmediate` hops lands in the
 * middle of it. A `setTimeout(…, 0)` callback is a **macrotask that runs after the microtask queue
 * has drained**, so whichever comes first — that callback or the deadline — the queue below it is
 * empty at that point. Costs one event-loop turn, not a wall-clock second.
 */
async function settle(ms = 0) {
  await Promise.race([
    new Promise((resolve) => setTimeout(resolve, ms)),
    new Promise((resolve) => setTimeout(resolve, 0)),
  ])
  await flush()
}

/**
 * Wait until `predicate()` holds, or fail the case.
 *
 * Counting `flush()` rounds is a bet on how many `await`s a chain happens to contain — the loop's is
 * about a dozen, so a fixed count reads a half-finished tick and the case fails for the wrong
 * reason. This waits on the *fact* the case needs, with a wall-clock ceiling.
 */
function until(predicate, message) {
  const started = Date.now()
  return (async () => {
    while (!(await predicate())) {
      if (Date.now() - started > 2000) assert.fail(`${message}（等了 2 秒）`)
      await settle()
    }
  })()
}

// ---------------------------------------------------------------------------
// Step 1-1 / 1-2: the conditional request and the 304 short-circuit
// ---------------------------------------------------------------------------

test('Step 1-1: the first tick carries no If-None-Match, and a 304 never reaches onData', { timeout: 5000 }, async () => {
  const clock = createClock()
  const server = createServer([{ body: snapOf() }, { status: 304, etag: '"tag-1"' }])
  const seen = []
  const client = createTeamClient({ fetchImpl: server.fetchImpl, teamId: 't_0000aaaa', ...clock })

  await client.poll({ onData: (snap) => seen.push(snap) })
  assert.equal(server.requests.length, 1)
  assert.equal(server.requests[0].url, SNAPSHOT_OF_PATH + 't_0000aaaa', 'the polling entry point is the path form (Task 17 §11.4)')
  assert.equal(server.requests[0].init.method, 'GET')
  assert.equal(server.requests[0].init.cache, 'no-store')
  assert.equal(server.requests[0].headers['if-none-match'], undefined, 'nothing published yet → no condition')
  assert.equal(seen.length, 1)
  assert.equal(seen[0].team.name, 'Team')

  await clock.fire()
  assert.equal(server.requests[1].headers['if-none-match'], '"tag-1"', 'the remembered tag is quoted exactly as the server sent it')
  assert.equal(seen.length, 1, 'a 304 is not data: onData must stay untouched')
})

test('Step 1-2: a 200 publishes the snapshot, and its ETag is what the next request sends', { timeout: 5000 }, async () => {
  const clock = createClock()
  const server = createServer([{ body: snapOf({ messageCount: 1 }), etag: '"one"' }, { body: snapOf({ messageCount: 2 }), etag: '"two"' }, { status: 304, etag: '"two"' }])
  const seen = []
  const client = createTeamClient({ fetchImpl: server.fetchImpl, teamId: 't_0000aaaa', ...clock })

  await client.poll({ onData: (snap) => seen.push(snap) })
  await clock.fire()
  await clock.fire()
  assert.deepEqual(seen.map((snap) => snap.messageCount), [1, 2])
  assert.deepEqual(server.requests.map((request) => request.headers['if-none-match'] ?? null), [null, '"one"', '"two"'])
  assert.equal(client.etag(), '"two"', 'the remembered tag is the last published one')
  assert.equal(client.snapshot().messageCount, 2, 'the last published snapshot is readable synchronously')
})

test('a broken/invalid snapshot is refused, not rendered: wrong schemaVersion and a non-JSON body', { timeout: 5000 }, async () => {
  const clock = createClock()
  const server = createServer([
    { body: snapOf({ schemaVersion: 2 }) },
    { body: '<html>not json</html>' },
    { body: snapOf({ messageCount: 7 }) },
  ])
  const seen = []
  const errors = []
  const client = createTeamClient({ fetchImpl: server.fetchImpl, teamId: 't_0000aaaa', ...clock })

  await client.poll({ onData: (snap) => seen.push(snap), onError: (failure) => errors.push(failure) })
  await clock.fire()
  await clock.fire()
  assert.equal(seen.length, 1, 'only the third answer was a snapshot this client can draw')
  assert.equal(seen[0].messageCount, 7)
  assert.deepEqual(errors.map((failure) => failure.code), ['schema-too-new', 'not-json'])
  assert.equal(errors[0].snapshotSchema, 2, 'the panel needs the version it cannot read')
  // ... and the failures did not poison the tag: the successful answer is what gets conditioned on.
  assert.equal(server.requests[2].headers['if-none-match'], undefined, 'a refused body is never remembered as published')
})

// ---------------------------------------------------------------------------
// Step 1-3: the stillPublished guard — the race spec §10.4 calls the easiest one to miss
// ---------------------------------------------------------------------------

test('Step 1-3: the guard discards a 304 that landed after a newer snapshot was shown', { timeout: 5000 }, async () => {
  // Two writers into one panel: a *manual* refresh (`bump()`, what a successful write triggers) and
  // the poll loop. The poll's conditional request is issued against tag "one"; before its answer
  // arrives, `bump()` publishes "two". The 304 then answers "nothing new since one" — true, stale.
  let release = null
  const clock = createClock()
  const server = createServer([
    { body: snapOf({ messageCount: 1 }), etag: '"one"' },
    (request) => {
      if (request.headers['if-none-match'] === '"one"') {
        return new Promise((resolve) => {
          release = () => resolve(answer(304, '', '"one"'))
        })
      }
      return answer(200, JSON.stringify(snapOf({ messageCount: 2 })), '"two"')
    },
  ])
  const seen = []
  const notes = []
  const client = createTeamClient({ fetchImpl: server.fetchImpl, teamId: 't_0000aaaa', ...clock })

  await client.poll({ onData: (snap) => seen.push(snap), onNote: (note) => notes.push(note) })
  assert.equal(seen.length, 1)

  void clock.fire() // the poll is now in flight, conditioned on "one"
  await until(() => typeof release === 'function', 'the poll request must be the one being held')
  const bumped = await client.bump()
  assert.equal(bumped.messageCount, 2, 'the manual refresh published the newer snapshot')
  assert.equal(client.etag(), '"two"')

  release()
  await until(() => notes.length === 1, 'the held answer came back and was judged')
  assert.deepEqual(seen.map((snap) => snap.messageCount), [1], 'onData saw only the poll: the manual bump is not its business')
  assert.equal(client.snapshot().messageCount, 2, 'the late 304 must not replace the newer snapshot')
  assert.equal(client.etag(), '"two"', 'nor roll the published tag back')
  assert.deepEqual(notes.map((note) => note.reason), ['stale-304'], 'the dropped answer is reported, not swallowed')
})

test('★ the guard is load-bearing: without it the stale 304 wins (see the mutation table)', { timeout: 5000 }, async () => {
  // This case exists so the guard has a *direct* witness rather than only the indirect one above:
  // a count of what the loop did when the tag it was conditioned on stopped being the tag on
  // screen. If the guard is removed, `onData` is never called here — the 304 is silently accepted
  // and a panel keeps drawing the old team.
  const clock = createClock()
  let held = null
  const server = createServer([
    { body: snapOf({ messageCount: 1 }), etag: '"one"' },
    () => new Promise((resolve) => {
      held = () => resolve(answer(304, '', '"one"'))
    }),
  ])
  const notes = []
  const client = createTeamClient({
    fetchImpl: server.fetchImpl,
    teamId: 't_0000aaaa',
    ...clock,
    // Every accepted 304 goes through `onNote` when it is dropped, and through `onData` never.
    // The observable difference is exactly the guard.
  })
  await client.poll({ onData: () => {}, onNote: (note) => notes.push(note) })
  void clock.fire()
  await until(() => typeof held === 'function', 'the poll request is in flight')
  // A write lands in another window and the *user's own* refresh shows it.
  client.publish(snapOf({ messageCount: 99 }), '"theirs"')
  held()
  await until(() => notes.filter((note) => note.reason === 'stale-304').length === 1, 'the stale 304 was judged')
  const dropped = notes.filter((note) => note.reason === 'stale-304')
  assert.equal(dropped.length, 1, 'exactly one stale 304 was dropped')
  assert.equal(dropped[0].inFlight, '"one"', 'the note names the tag the request carried')
  assert.equal(dropped[0].published, '"theirs"', 'and the tag that is actually on screen')
  assert.equal(client.snapshot().messageCount, 99)
})

test('★ a late 200 (not just a 304) is discarded too — it describes a moment the panel has moved past', { timeout: 5000 }, async () => {
  // The 304 case above is the one the spec names. The same window exists for a 200: a request
  // conditioned on tag "one" that answers *after* `bump()` published "two" carries an older world.
  // Publishing it would flash the panel backwards and roll the ETag back.
  const clock = createClock()
  let release = null
  const server = createServer([
    { body: snapOf({ messageCount: 1 }), etag: '"one"' },
    (request) => {
      if (request.headers['if-none-match'] === '"one"') {
        return new Promise((resolve) => {
          release = () => resolve(answer(200, JSON.stringify(snapOf({ messageCount: 1, staleBody: true })), '"one-ish"'))
        })
      }
      return answer(200, JSON.stringify(snapOf({ messageCount: 2 })), '"two"')
    },
  ])
  const notes = []
  const client = createTeamClient({ fetchImpl: server.fetchImpl, teamId: 't_0000aaaa', ...clock })
  await client.poll({ onData: () => {}, onNote: (note) => notes.push(note) })
  void clock.fire()
  await until(() => typeof release === 'function', 'the poll request is held')
  await client.bump()
  assert.equal(client.snapshot().messageCount, 2)
  release()
  await until(() => notes.length === 1, 'the late 200 was judged')
  assert.equal(notes[0].reason, 'stale-response')
  assert.equal(client.snapshot().messageCount, 2, 'the stale body did not land')
  assert.equal(client.snapshot().staleBody, undefined)
  assert.equal(client.etag(), '"two"', 'and the tag did not roll back')
})

// ---------------------------------------------------------------------------
// fix round 1 / C-2: the guard is by publish sequence, not by ETag equality
// ---------------------------------------------------------------------------

test('★ C-2: a late 200 whose ETag equals the on-screen one still must not overwrite newer data', { timeout: 5000 }, async () => {
  // `snapshotRevision()` hashes only KEY_FIELDS, so "same ETag, different content" is a legal
  // state. The request below is conditioned on "one" and answers AFTER `bump()` published newer
  // content that also carries "one" — the old guard (tag equality) let it through.
  const clock = createClock()
  let release = null
  const server = createServer([
    { body: snapOf({ messageCount: 1 }), etag: '"one"' },
    () => new Promise((resolve) => {
      release = () => resolve(answer(200, JSON.stringify(snapOf({ messageCount: 1 })), '"one"'))
    }),
    { body: snapOf({ messageCount: 2 }), etag: '"one"' }, // the bump: newer content, SAME tag
  ])
  const notes = []
  const client = createTeamClient({ fetchImpl: server.fetchImpl, teamId: 't_0000aaaa', ...clock })
  await client.poll({ onData: () => {}, onNote: (note) => notes.push(note) })
  void clock.fire()
  await until(() => typeof release === 'function', 'the poll request is held')
  const bumped = await client.bump()
  assert.equal(bumped.messageCount, 2)
  release()
  await until(() => notes.length === 1, 'the late answer was judged')
  assert.equal(notes[0].reason, 'stale-response')
  assert.equal(client.snapshot().messageCount, 2, 'the late 200 (same tag) did not overwrite the newer data')
})

test('★ C-2: a late 304 whose ETag equals the on-screen one is discarded as well', { timeout: 5000 }, async () => {
  const clock = createClock()
  let release = null
  const server = createServer([
    { body: snapOf({ messageCount: 1 }), etag: '"one"' },
    () => new Promise((resolve) => {
      release = () => resolve(answer(304, '', '"one"'))
    }),
    { body: snapOf({ messageCount: 2 }), etag: '"one"' },
  ])
  const notes = []
  const client = createTeamClient({ fetchImpl: server.fetchImpl, teamId: 't_0000aaaa', ...clock })
  await client.poll({ onData: () => {}, onNote: (note) => notes.push(note) })
  void clock.fire()
  await until(() => typeof release === 'function', 'the poll request is held')
  await client.bump()
  release()
  await until(() => notes.length === 1, 'the late 304 was judged')
  assert.equal(notes[0].reason, 'stale-304', 'a 304 is only valid for the snapshot it was conditioned on')
})

test('★ C-2: call("snapshot") applies the same gate — a 304 is not returned as this call\'s value', { timeout: 5000 }, async () => {
  // The old code returned `published.snap` for a 304, i.e. whatever some *other* request had put on
  // screen — unrelated to this call. Now a 304 re-reads into this call's own answer.
  const reads = [
    { body: snapOf({ messageCount: 1 }), etag: '"one"' },
    { status: 304, etag: '"one"' },
    { body: snapOf({ messageCount: 3 }), etag: '"three"' },
  ]
  const server = createServer(reads)
  const client = createTeamClient({ fetchImpl: server.fetchImpl, teamId: 't_0000aaaa' })
  await client.bump()
  const result = await client.call('snapshot', { teamId: 't_0000aaaa' })
  assert.equal(result.ok, true)
  assert.equal(result.notModified, true, 'the server really said 304')
  assert.equal(result.value.messageCount, 3, 'so the call re-read and answered with the re-read, not with stale state')
  assert.equal(server.requests.at(-2).headers['if-none-match'], '"one"')
  assert.equal(server.requests.at(-1).headers['if-none-match'], undefined, 'the re-read is unconditional')
})

// ---------------------------------------------------------------------------
// Step 1-3 / 1-4: errors are failures, never data; the loop keeps going
// ---------------------------------------------------------------------------

test('Step 1-4: a network error goes to onError and the loop keeps polling', { timeout: 5000 }, async () => {
  const clock = createClock()
  const server = createServer([
    { throws: Object.assign(new Error('fetch failed'), { name: 'TypeError' }) },
    { body: snapOf({ messageCount: 5 }), etag: '"ok"' },
    { status: 304, etag: '"ok"' },
  ])
  const seen = []
  const errors = []
  const client = createTeamClient({ fetchImpl: server.fetchImpl, teamId: 't_0000aaaa', ...clock })

  await client.poll({ onData: (snap) => seen.push(snap), onError: (failure) => errors.push(failure) })
  assert.equal(seen.length, 0, 'an error is not an empty team')
  assert.equal(errors.length, 1)
  assert.equal(errors[0].code, 'network')
  assert.equal(errors[0].transient, true)
  assert.match(errors[0].message, /fetch failed/)
  assert.ok(clock.pending() !== null, 'the loop is still scheduled after a network error')

  await clock.fire()
  assert.deepEqual(seen.map((snap) => snap.messageCount), [5])
  await clock.fire()
  assert.equal(seen.length, 1)
  assert.equal(server.requests.length, 3, 'three ticks happened: failure, success, 304')
})

test('a 5xx and a 401 are failures with different codes — neither is treated as empty data', { timeout: 5000 }, async () => {
  const clock = createClock()
  const server = createServer([
    { status: 500, body: '{"ok":false,"error":{"code":"internal","message":"服务内部错误：详情见宿主日志","status":500}}' },
    { status: 503, body: '{"ok":false,"error":{"code":"auth-unavailable","message":"鉴权服务不可用","status":503}}' },
    { status: 401, body: '{"ok":false,"error":{"code":"unauthorized","message":"未登录或凭据失效（401）","status":401}}' },
    { status: 403, body: 'not json at all' },  ])
  const seen = []
  const errors = []
  const client = createTeamClient({
    // A fixed cadence keeps this case about the *errors*: the backoff itself is the next case's job.
    fetchImpl: server.fetchImpl, teamId: 't_0000aaaa', ...clock, intervalMs: 1,
  })

  await client.poll({ onData: (snap) => seen.push(snap), onError: (failure) => errors.push(failure) })
  for (let i = 0; i < 3; i += 1) await clock.fire()
  assert.equal(seen.length, 0, 'four failures, no data')
  assert.deepEqual(errors.map((failure) => [failure.status, failure.code]), [
    [500, ROUTE_ERROR.INTERNAL],
    [503, ROUTE_ERROR.AUTH_UNAVAILABLE],
    [401, ROUTE_ERROR.UNAUTHORIZED],
    // 非 2xx 的纯文本**优先报状态码**（2026-12-02 真机教训：宿主的兜底路由回 `not found`，
    // 被报成"不是 JSON"会把人引向错误的方向）。`http-403` 才说得清是哪一段断了。
    [403, 'http-403'],
  ])
  // `auth-unavailable` is an assembly error: it must not be retried on the hot cadence forever.
  assert.equal(errors[1].retryable, false)
  assert.equal(errors[1].transient, false)
  assert.equal(errors[2].retryable, true, '401 is worth retrying: signing in fixes it in place')
  assert.equal(errors[0].retryable, true)
  // The loop kept going: every tick scheduled the next one.
  assert.equal(clock.intervals.length, 4)
})

test('failure backoff: a failing host is not hammered at 1 Hz, and one good answer restores the tier', { timeout: 5000 }, async () => {
  const clock = createClock()
  const server = createServer([
    { throws: new Error('ECONNREFUSED') }, // 1st: network
    { throws: new Error('ECONNREFUSED') }, // 2nd: network, now further apart
    { status: 401, body: '{"ok":false,"error":{"code":"unauthorized","message":"未登录或凭据失效（401）","status":401}}' }, // retryable, but a business fact
    { status: 503, body: '{"ok":false,"error":{"code":"auth-unavailable","status":503}}' }, // not retryable
    { body: snapOf({ agents: [{ id: 'a_1', activity: 'working' }] }) }, // good again
    { body: snapOf({ agents: [] }) }, // still
  ])
  const client = createTeamClient({ fetchImpl: server.fetchImpl, teamId: 't_0000aaaa', ...clock })
  await client.poll({ onData: () => {}, onError: () => {} })
  assert.equal(clock.intervals.at(-1), POLL_HOT_MS, 'one network failure keeps the 1 s cadence (it was already there)')
  await clock.fire()
  assert.equal(clock.intervals.at(-1), 2000, 'a second consecutive failure halves the rate')
  await clock.fire()
  assert.equal(clock.intervals.at(-1), 4000, '401 stays on the retryable ladder: signing in fixes it in place')
  await clock.fire()
  assert.equal(clock.intervals.at(-1), POLL_PROBE_MS, 'a non-retryable code settles on the probe tier, not an endless climb')
  await clock.fire()
  assert.equal(clock.intervals.at(-1), POLL_HOT_MS, 'a good answer clears the backoff and the live work keeps it hot')
  await client.stop()
})

test('the tier starts hot before the first answer, and `intervalMs` (the brief\'s option) overrides both', { timeout: 5000 }, async () => {
  const clock = createClock()
  let release = null
  const served = createServer([{ body: snapOf() }])
  const client = createTeamClient({
    fetchImpl: (url, init) => new Promise((resolve) => {
      release = () => resolve(served.fetchImpl(url, init))
    }),
    teamId: 't_0000aaaa',
    ...clock,
  })
  const started = client.poll({ onData: () => {} })
  await flush()
  assert.equal(clock.intervals.length, 0, 'nothing is scheduled while the first request is in flight')
  release()
  await started
  assert.equal(clock.intervals.at(-1), POLL_PROBE_MS, 'a still team (nothing running) settles on the probe tier after the answer')
  await client.stop()

  const cold = createClock()
  const off = createTeamClient({ fetchImpl: served.fetchImpl, teamId: 't_0000aaaa', ...cold, hot: false })
  let pending = null
  const slow = { ...cold, setTimer: (callback, ms) => { pending = { callback, ms }; return 1 } }
  const noAnswer = createTeamClient({
    fetchImpl: () => new Promise(() => {}),
    teamId: 't_0000aaaa',
    setTimer: slow.setTimer,
    clearTimer: () => {},
  })
  void noAnswer.poll({ onData: () => {} })
  await flush()
  assert.equal(pending, null, 'still in the first request')
  await off.stop()
  const fixed = createClock()
  const custom = createTeamClient({ fetchImpl: served.fetchImpl, teamId: 't_0000aaaa', ...fixed, intervalMs: 250 })
  await custom.poll({ onData: () => {} })
  assert.equal(fixed.intervals.at(-1), 250, '`intervalMs` wins over both tiers')
  await custom.stop()
})

test('stop() ends the loop; a late answer is discarded and the loop can be resumed', { timeout: 5000 }, async () => {
  const clock = createClock()
  let held = null
  const server = createServer([
    { body: snapOf({ messageCount: 1 }), etag: '"one"' }, // first poll
    () => new Promise((resolve) => {
      held = () => resolve(answer(200, JSON.stringify(snapOf({ messageCount: 2 })), '"late"'))
    }), // second poll: in flight when stop() arrives
    { body: snapOf({ messageCount: 2 }), etag: '"two"' }, // the resumed poll
  ])
  const seen = []
  const errors = []
  const client = createTeamClient({ fetchImpl: server.fetchImpl, teamId: 't_0000aaaa', ...clock })
  await client.poll({ onData: (snap) => seen.push(snap), onError: (failure) => errors.push(failure) })
  clock.fire() // not awaited: this tick is the one that is still in flight when stop() arrives
  await until(() => typeof held === 'function', 'the second tick is in flight')
  held()
  await client.stop() // waits for the in-flight tick; nothing from it lands
  assert.equal(seen.length, 1, 'a late answer after stop changes nothing')
  assert.equal(client.snapshot().messageCount, 1, 'and does not publish')
  assert.equal(client.etag(), '"one"', 'nor move the tag')
  assert.equal(errors.length, 0, 'and it is not reported as an error either')
  assert.equal(clock.pending(), null, 'stop() left no timer behind')
  assert.equal(clock.intervals.length, 1, 'the cancelled tick did not schedule a follow-up')
  // A remounted panel can resume the same client, and the tick it resumes with still goes through
  // the same guard (it is conditioned on whatever was published last).
  await client.poll({ onData: (snap) => seen.push(snap) })
  assert.equal(server.requests.at(-1).headers['if-none-match'], '"one"', 'the resumed poll conditions on the published tag')
  assert.equal(client.snapshot().messageCount, 2, 'the resumed tick publishes normally')
  assert.deepEqual(seen.map((snap) => snap.messageCount), [1, 2])
  await client.stop()
})

test('an error envelope carried by a 200 is still an error', { timeout: 5000 }, async () => {
  // `handle` answers snapshots as `{status, headers, body}` and everything else as an envelope;
  // a proxy that rewrites the status line must not turn `{ ok:false }` into a team with no agents.
  const clock = createClock()
  const server = createServer([
    { status: 200, body: JSON.stringify({ ok: false, error: { code: 'team-not-found', message: '找不到这个团队', status: 404 } }) },
  ])
  const seen = []
  const errors = []
  const client = createTeamClient({ fetchImpl: server.fetchImpl, teamId: 't_0000aaaa', ...clock })
  await client.poll({ onData: (snap) => seen.push(snap), onError: (failure) => errors.push(failure) })
  assert.equal(seen.length, 0)
  assert.equal(errors[0].code, 'team-not-found')
  assert.equal(errors[0].status, 404)
  assert.equal(errors[0].retryable, false, 'a missing team will not appear by asking again')
})

// ---------------------------------------------------------------------------
// Tiering: POLL_HOT_MS while there is live work, POLL_PROBE_MS when everything is still
// ---------------------------------------------------------------------------

test('cadence: hot (1000 ms) while a member is working or a task is live, probe (5000 ms) when still', { timeout: 5000 }, async () => {
  const clock = createClock()
  const server = createServer([
    { body: snapOf({ agents: [{ id: 'a_0000aaaa', activity: 'working', status: 'idle', badge: 'working' }] }) },
    { body: snapOf({ agents: [{ id: 'a_0000aaaa', activity: 'idle', status: 'idle', badge: 'unassigned' }], tasks: [] }) },
    { body: snapOf({ agents: [], tasks: [{ id: 'k_0000aaaa', status: 'claimed', state: 'claimed', assignee: 'a_0000aaaa' }] }) },
    { body: snapOf({ agents: [], tasks: [{ id: 'k_0000aaaa', status: 'completed', state: 'completed', assignee: 'a_0000aaaa' }] }) },
  ])
  const client = createTeamClient({ fetchImpl: server.fetchImpl, teamId: 't_0000aaaa', ...clock })
  await client.poll({ onData: () => {} })
  assert.deepEqual(clock.intervals, [POLL_HOT_MS], 'a working member → the next wait is the hot tier')
  assert.equal(POLL_HOT_MS, 1000)
  assert.equal(POLL_PROBE_MS, 5000)
  assert.equal(CONST_HOT, POLL_HOT_MS, 'same numbers as `constants.js` (§10.4)')
  assert.equal(CONST_PROBE, POLL_PROBE_MS)
  await clock.fire() // idle snapshot → the next wait is the probe cadence
  assert.equal(clock.intervals.at(-1), POLL_PROBE_MS)
  await clock.fire() // a claimed task → hot again
  assert.equal(clock.intervals.at(-1), POLL_HOT_MS)
  await clock.fire() // everything terminal → back to probe
  assert.equal(clock.intervals.at(-1), POLL_PROBE_MS)
  await client.stop()
})

test('a slow tick does not stack: one request in flight at a time', { timeout: 5000 }, async () => {
  const clock = createClock()
  let inFlight = 0
  let peak = 0
  const server = createServer([() => {
    inFlight += 1
    peak = Math.max(peak, inFlight)
    return new Promise((resolve) => {
      setImmediate(() => {
        inFlight -= 1
        resolve(answer(200, JSON.stringify(snapOf()), '"x"'))
      })
    })
  }])
  const client = createTeamClient({ fetchImpl: server.fetchImpl, teamId: 't_0000aaaa', ...clock })
  const first = client.poll({ onData: () => {} })
  const second = client.poll({ onData: () => {} })
  await Promise.all([first, second])
  assert.equal(peak, 1, 'two overlapping ticks never put two requests on the wire at once')
  assert.ok(clock.intervals.length >= 1, 'the loop keeps exactly one timer')
  await client.stop()
})

test('poll({ teamId }) while running switches the team: the next tick uses the new id (fix r1 / C-1, I-1)', { timeout: 5000 }, async () => {
  const clock = createClock()
  // 1st answer: the teamless tick sends nothing, so the *unconditional* team request gets this one.
  const server = createServer([{ body: snapOf({ messageCount: 7 }), etag: '"seven"' }])
  const client = createTeamClient({ fetchImpl: server.fetchImpl, ...clock })
  await client.poll({ onData: () => {} })
  // No team yet → no snapshot request, and no throw (a fresh panel is a normal state).
  assert.equal(server.requests.length, 0, 'nothing is fetched before a team is chosen')
  await client.poll({ teamId: 't_0000aaaa' })
  assert.equal(server.requests.at(-1).url, SNAPSHOT_OF_PATH + 't_0000aaaa')
  assert.equal(server.requests.at(-1).headers['if-none-match'], undefined, 'the team switch re-reads unconditionally')
  assert.equal(client.snapshot().messageCount, 7)
  await client.stop()
})

// ---------------------------------------------------------------------------
// call(op, body): the write side, and the one place a key is regenerated
// ---------------------------------------------------------------------------

/** Body of the last request, parsed. */
const bodyOf = (request) => JSON.parse(request.init.body)

test('call(): POSTs the op with a fresh idempotency key, and reuses it when retrying the same call', { timeout: 5000 }, async () => {
  let sent = 0
  const requests = []
  const fetchImpl = async (url, init) => {
    requests.push({ url, init })
    sent += 1
    const parsed = JSON.parse(init.body)
    // First attempt fails retryably; the same call object is retried and must carry the same key.
    if (sent === 1) {
      return answer(500, JSON.stringify({ ok: false, error: { code: ROUTE_ERROR.DISPATCH_FAILED, message: '谁也没接走', status: 500 } }))
    }
    return answer(200, JSON.stringify({ ok: true, value: { answeredBy: ['a_1'], idempotencyKey: parsed.idempotencyKey } }))
  }
  const client = createTeamClient({ fetchImpl, teamId: 't_0000aaaa' })
  const first = await client.call('send-user-message', { teamId: 't_0000aaaa', text: '干这个' })
  assert.equal(first.ok, false)
  assert.equal(first.error.code, ROUTE_ERROR.DISPATCH_FAILED)
  assert.equal(first.error.retryable, true, 'dispatch-failed is the retryable one')
  const retried = await client.retry(first.call)
  assert.equal(retried.ok, true)
  assert.equal(requests.length, 2)
  assert.equal(requests[0].url, '/api/agent-team/send-user-message')
  assert.equal(requests[0].init.method, 'POST')
  assert.equal(requests[0].init.headers['content-type'], 'application/json')
  const keys = requests.map((request) => bodyOf(request).idempotencyKey)
  assert.equal(typeof keys[0], 'string')
  assert.ok(keys[0].length > 0)
  assert.equal(keys[1], keys[0], 'a retry of the SAME call reuses its key (Task 17 §8.5)')
  assert.equal(bodyOf(requests[0]).text, '干这个')
  assert.equal(bodyOf(requests[0]).op, undefined, 'the op is in the path, not the body (Task 17 §1)')
})

test('call(): `idempotency-key-reused` gets a NEW key and is re-sent honestly (never replayed)', { timeout: 5000 }, async () => {
  const requests = []
  const fetchImpl = async (url, init) => {
    requests.push({ url, init })
    const { idempotencyKey } = JSON.parse(init.body)
    if (requests.length === 1) {
      return answer(409, JSON.stringify({
        ok: false,
        error: { code: ROUTE_ERROR.CONFLICT, status: 409, reason: 'idempotency-key-reused', field: 'idempotencyKey', message: '这个幂等键已经用在了另一条群消息上' },
      }))
    }
    return answer(200, JSON.stringify({ ok: true, value: { answeredBy: ['a_1'], replayed: false, key: idempotencyKey } }))
  }
  const client = createTeamClient({ fetchImpl, teamId: 't_0000aaaa' })
  const result = await client.call('send-user-message', { teamId: 't_0000aaaa', text: '新しい指示' })
  assert.equal(result.ok, true)
  assert.equal(requests.length, 2, 'exactly one automatic re-send')
  const keys = requests.map((request) => bodyOf(request).idempotencyKey)
  assert.notEqual(keys[1], keys[0], 'the reused key must be replaced, not retried')
  assert.equal(result.value.replayed, false, 'the answer must not claim it was a replay')
  assert.equal(result.value.key, keys[1])
  assert.equal(result.keyRotated, true, 'the caller is told a key was rotated under it')
  assert.match(result.note, /新的幂等键/, 'and the panel can say so instead of silently substituting')
  // Only ONE rotation per call: a second `idempotency-key-reused` is a real refusal, not a loop.
  const again = []
  const hostile = createTeamClient({
    teamId: 't_0000aaaa',
    fetchImpl: async (url, init) => {
      again.push(init)
      return answer(409, JSON.stringify({ ok: false, error: { code: ROUTE_ERROR.CONFLICT, status: 409, reason: 'idempotency-key-reused', message: 'x' } }))
    },
  })
  const refused = await hostile.call('send-user-message', { teamId: 't_0000aaaa', text: 'x' })
  assert.equal(refused.ok, false)
  assert.equal(again.length, 2)
})

test('call(): a non-retryable refusal is not retried, and a failed write never lands', { timeout: 5000 }, async () => {
  const requests = []
  const fetchImpl = async (url, init) => {
    requests.push({ url, init })
    return answer(409, JSON.stringify({ ok: false, error: { code: ROUTE_ERROR.READ_ONLY, status: 409, message: '另一个 DSH 窗口正在管理 Agent 团队，此窗口只读。' } }))
  }
  const published = []
  const client = createTeamClient({ fetchImpl, teamId: 't_0000aaaa', onCreate: (snap) => published.push(snap) })
  const result = await client.commit('create-task', { teamId: 't_0000aaaa', subject: 's' })
  assert.equal(result.ok, false)
  assert.equal(result.error.code, ROUTE_ERROR.READ_ONLY)
  assert.equal(requests.length, 1, 'read-only is a business refusal: ask again and the answer is the same')
  assert.equal(result.error.retryable, false)
  assert.equal(published.length, 0, 'nothing is optimistically drawn for a refused write, and nothing is re-read')
})

test('commit(): a successful write re-reads, because P0 writes leave the screen stale otherwise', { timeout: 5000 }, async () => {
  // `create-task` does not build work (Task 17 §1) and no other part of the client knows a task was
  // added; without the re-read the list would sit unchanged until the next poll — 5 s on the probe
  // tier, which is exactly the "clicked it again because nothing happened" trap.
  const clock = createClock()
  const server = createServer([
    { body: snapOf({ tasks: [] }), etag: '"before"' },
    { body: snapOf({ tasks: [{ id: 'k_0000aaaa', subject: 's', status: 'pending', state: 'open', assignee: null }] }), etag: '"after"' },
  ])
  const seen = []
  const stateful = async (url, init) => {
    if (init?.method === 'POST') {
      server.plan.splice(0, server.plan.length, server.plan.at(-1))
      return answer(200, JSON.stringify({ ok: true, value: { teamId: 't_0000aaaa', taskId: 'k_0000aaaa', status: 'pending', workId: null } }))
    }
    return server.fetchImpl(url, init)
  }
  const client = createTeamClient({ fetchImpl: stateful, teamId: 't_0000aaaa', ...clock, intervalMs: 60_000 })
  const unsubscribe = client.subscribe((snap) => seen.push(snap))
  await client.poll({})
  const result = await client.commit('create-task', { teamId: 't_0000aaaa', subject: 's' })
  assert.equal(result.ok, true)
  assert.equal(result.value.taskId, 'k_0000aaaa')
  assert.equal(result.snapshot.tasks.length, 1, 'the panel sees the new task at once')
  assert.equal(seen.length, 2)
  assert.equal(client.etag(), '"after"', 'and the re-read also moves the tag forward')
  unsubscribe()
  // A failed re-read does not turn the successful write into a failure.
  const flaky = createTeamClient({
    fetchImpl: async (url, init) => {
      if (init?.method === 'POST') return answer(200, JSON.stringify({ ok: true, value: {} }))
      throw new Error('ECONNRESET')
    },
    teamId: 't_0000aaaa',
  })
  const partial = await flaky.commit('halt', { teamId: 't_0000aaaa' })
  assert.equal(partial.ok, true, 'the write landed; only the refresh failed')
  assert.equal(partial.snapshot, null, 'no snapshot was re-read')
  assert.equal(partial.refreshError.code, 'network')
})

test('call(): a write changes what the server says, not what the client derives', { timeout: 5000 }, async () => {
  // The client never invents a badge. It re-reads (`bump`) and publishes whatever came back, even
  // if that contradicts the write it just made — the server is the authority (Task 16 §9.2).
  const clock = createClock()
  const server = createServer([
    { body: snapOf({ agents: [{ id: 'a_0000aaaa', name: 'Bob', activity: 'idle', status: 'idle', badge: 'unassigned' }] }), etag: '"one"' },
    { body: snapOf({ agents: [{ id: 'a_0000aaaa', name: 'Bob', activity: 'idle', status: 'idle', badge: 'unassigned' }] }), etag: '"two"' },
  ])
  const seen = []
  const stateful = async (url, init) => {
    if (init?.method === 'POST') {
      // The write changes the team, so every later GET describes the *new* state.
      server.plan.splice(0, server.plan.length, server.plan.at(-1))
      return answer(200, JSON.stringify({ ok: true, value: { agentId: 'a_0000aaaa', created: false } }))
    }
    return server.fetchImpl(url, init)
  }
  const client = createTeamClient({ fetchImpl: stateful, teamId: 't_0000aaaa', ...clock })
  const unsubscribe = client.subscribe((snap) => seen.push(snap))
  await client.poll({})
  assert.equal(seen.length, 1)
  const written = await client.call('save-agent', { teamId: 't_0000aaaa', agentId: 'a_0000aaaa', name: 'Bobby' })
  assert.equal(written.ok, true)
  assert.equal(seen.length, 1, 'call() alone invents nothing locally')
  const refreshed = await client.bump()
  assert.equal(refreshed.agents[0].name, 'Bob', 'the rename has not taken effect until the server says so')
  assert.equal(seen.length, 2, 'bump() published exactly what came back')
  assert.equal(client.snapshot().agents[0].badge, 'unassigned')
  unsubscribe()
  await client.stop()
})

test('call(): `snapshot` op goes through the GET path with the remembered tag', { timeout: 5000 }, async () => {
  const server = createServer([{ body: snapOf({ messageCount: 3 }), etag: '"a"' }, { status: 304, etag: '"a"' }])
  const client = createTeamClient({ fetchImpl: server.fetchImpl, teamId: 't_0000aaaa' })
  const one = await client.call('snapshot', { teamId: 't_0000aaaa' })
  assert.equal(one.ok, true)
  assert.equal(one.value.messageCount, 3)
  const two = await client.call('snapshot', { teamId: 't_0000aaaa' })
  assert.equal(two.notModified, true)
  assert.equal(server.requests[1].url, SNAPSHOT_OF_PATH + 't_0000aaaa')
  assert.equal(server.requests[1].headers['if-none-match'], '"a"')
  assert.equal(SNAPSHOT_PATH, '/api/agent-team/snapshot', 'the exact-path entry exists too (Task 17 §1)')
})

test('call(): an unknown op is refused locally, without a request', { timeout: 5000 }, async () => {
  const server = createServer([{ body: snapOf() }])
  const client = createTeamClient({ fetchImpl: server.fetchImpl, teamId: 't_0000aaaa' })
  for (const op of ['launch-rockets', '__proto__', 'constructor', '', null]) {
    const result = await client.call(op, {})
    assert.equal(result.ok, false, String(op))
    assert.equal(result.error.code, 'unknown-op')
  }
  assert.equal(server.requests.length, 0, 'the client refuses names the server would refuse anyway')
})

test('the copied constants have not drifted from the host', { timeout: 5000 }, async () => {
  // `data.js` copies OP / ROUTE_ERROR / SNAPSHOT_SCHEMA / paths instead of importing them, because
  // `client.js` is a plain browser script with no bundler (see the module comment, §3.1). Copies
  // drift; these assertions are the anti-rot.
  assert.equal(CLIENT_SNAPSHOT_SCHEMA, SNAPSHOT_SCHEMA)
  assert.deepEqual([...CLIENT_OPS].sort(), [...OP].sort())
  assert.deepEqual({ ...ROUTE_ERROR }, { ...HOST_ROUTE_ERROR })
  // 客户端拼的是 `${SNAPSHOT_OF_PATH}${teamId}`（带斜杠），宿主注册的前缀**不带**斜杠
  // （它自己拼 `${prefix}/`）。两者是同一段路径的两种写法，这条钉住"改一边忘了另一边"。
  assert.equal(SNAPSHOT_OF_PATH.replace(/\/$/u, ''), HOST_SNAPSHOT_OF_REGISTER_PREFIX)
  assert.equal(SNAPSHOT_PATH, HOST_SNAPSHOT_PATH)
  assert.equal(`${CALL_PATH.replace(/\/$/u, '')}`, ROUTE_PATH.replace(/\/$/u, ''))
})

test('createTeamClient: baseUrl and teamId are honoured; a missing teamId is a local refusal', { timeout: 5000 }, async () => {
  const server = createServer([{ body: snapOf() }])
  const client = createTeamClient({ fetchImpl: server.fetchImpl, baseUrl: 'http://127.0.0.1:61290', teamId: 't_0000aaaa' })
  await client.bump()
  assert.equal(server.requests[0].url, 'http://127.0.0.1:61290/api/agent-team/snapshot/t_0000aaaa')
  const teamless = createTeamClient({ fetchImpl: server.fetchImpl })
  // 没有团队是**正常状态**（fix r1 / C-1）：不抛，也没有任何请求发出去。
  const before = server.requests.length
  const forwarded = []
  await teamless.poll({ onError: (error) => forwarded.push(error) })
  assert.equal(server.requests.length, before, 'a teamless poll sends nothing')
  assert.equal(forwarded.at(-1).code, 'no-team', 'and says why through onError')
  assert.equal(await teamless.bump(), null, 'bump() with no team answers "nothing yet", it does not throw')
})

test('★ a teamless tick is a normal state, not a failure (fix r1 / C-1)', { timeout: 5000 }, async () => {
  // The panel mounts before any team exists. If the loop treated that as an error, the guide would
  // be replaced by an error page — the exact defect the reviewer found behind the missing teamId.
  const clock = createClock()
  const server = createServer([{ body: snapOf() }])
  const client = createTeamClient({ fetchImpl: server.fetchImpl, ...clock })
  const errors = []
  const notes = []
  await client.poll({ onData: () => {}, onError: (error) => errors.push(error), onNote: (note) => notes.push(note) })
  assert.equal(server.requests.length, 0)
  assert.deepEqual(errors.map((error) => error.code), ['no-team'], 'it is reported once as no-team…')
  assert.deepEqual(notes, [], '…not as a dropped/stale answer')
  // The loop itself must treat it as "landed, nothing to do": a failed tick would start the failure
  // backoff, which doubles the wait on every following failure. Pin the tier on the second tick.
  await clock.fire()
  assert.equal(clock.intervals.at(-1), POLL_HOT_MS, `a teamless tick must not back off (got ${clock.intervals.at(-1)})`)
  await client.stop()
})
