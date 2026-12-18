#!/usr/bin/env node
/**
 * `vyra-pilot` 鈥?the external driver for a running DSH.
 *
 * Unlike `vyra-console` (read-only by construction), this CLI WRITES. That is
 * not a contradiction: every write it performs is a POST to the running Host's
 * loopback RPC endpoint, which dispatches through the SAME services the Web UI
 * uses. The CLI never edits `package.json`, `cordis.patch.yml` or a profile
 * lock, so the reason `vyra-console` refuses writes 鈥?"a CLI write bypasses the
 * profile lock, activation and rollback path" 鈥?does not apply here. The Host
 * does the writing; this process only asks.
 *
 * ## Finding the Host
 *
 * The CLI has no service container and cannot ask the web server its origin,
 * so the plugin writes `$DSH_HOME/pilot/endpoint.json` once the listener has
 * bound (`{ origin, pid, startedAt, rpcPath }`). Resolution order:
 *
 *   1. `--url=<origin>` 鈥?an explicit target, always wins;
 *   2. `$DSH_PILOT_URL` 鈥?the same thing from the environment;
 *   3. the discovery file.
 *
 * A stale discovery file (the recorded PID is gone) is reported, not silently
 * used: posting to a dead port produces ECONNREFUSED with no explanation.
 *
 * ## Commands
 *
 *   actions                    List every action the pilot registers
 *   status                     Where the Host is and whether it answers
 *   call <action> [args-json]  Dispatch one action
 *   run <steps.json|->         Execute a replayable walkthrough
 *
 * Exit codes: 0 success, 1 a real failure (Host unreachable, action refused),
 * 2 bad usage (unknown command or option).
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve as resolvePath } from 'node:path'

/** `$DSH_HOME` when set, else `~/.dsh`. Read per call so tests can move it. */
function dshHome() {
  const configured = process.env.DSH_HOME
  return configured !== undefined && configured !== '' ? configured : join(homedir(), '.dsh')
}

/** Absolute path of the Host's discovery file. */
function discoveryPath() {
  return join(dshHome(), 'pilot', 'endpoint.json')
}

/** A bad invocation: reported with the usage text, exits 2. */
class UsageError extends Error {}

/** A real failure: reported with its message, exits 1. */
class Failure extends Error {}

function usage() {
  return `vyra-pilot <command> [options]

Drive a running DeepSeek Harness from outside: create and prompt sessions,
wait for turn results, operate the console surface, call agent teams, inspect
jobs, and relaunch a standalone instance. Every action dispatches through the
Host's own services 鈥?this CLI never edits a profile file.

Commands:
  actions                    List every action the pilot registers
  status                     Where the Host is and whether it answers
  call <action> [args-json]  Dispatch one action (args-json defaults to {})
                            Tip (PowerShell): instead of quoting JSON, use --arg (below)
  run <steps.json|->         Execute a replayable walkthrough, one step per line

Options:
  --url=<origin>             Target Host origin, e.g. http://127.0.0.1:49503
  --token=<launch-token>     The ?token= value dsh web printed. Exchanged once
                             for a cookie cached under $DSH_HOME/pilot/cookie.json
  --arg <key=value>          Set one arg without JSON quoting (repeatable).
                             Value is parsed as JSON when possible (numbers,
                             booleans, objects), otherwise kept as a string.
                             e.g. --arg target=settings --arg count=3
  --args-file=<path>         Read the args object from a JSON file (same
                             content as the args-json positional)
  --confirm                  Set confirm: true on the action (destructive gate)
  --timeout=<ms>             Per-request timeout (default: 120000)
  --json                     Machine-readable output on stdout
  --quiet                    Suppress the per-step report of 'run'
  --report=<dir>             Write run artifacts (report.md + steps.json) to dir
  --help                     This text

Authentication:
  The endpoint applies the Host's own auth fence, so a request must carry a
  credential. Provide it with --token, or $DSH_PILOT_TOKEN, or let a previous
  exchange's cached cookie speak for you. Without one the Host answers 401.

Finding the Host:
  --url wins, then $DSH_PILOT_URL, then the discovery file the plugin writes at
  $DSH_HOME/pilot/endpoint.json (default ~/.dsh/pilot/endpoint.json).

Exit codes:
  0   success
  1   a real failure (Host unreachable, action refused, assertion failed)
  2   bad usage

Examples:
  vyra-pilot actions
  vyra-pilot call session.list
  vyra-pilot call session.create --json
  vyra-pilot call session.prompt '{"sessionId":"s_abc","content":"hello"}'
  vyra-pilot call session.prompt --arg sessionId=s_abc --arg content=hello
  vyra-pilot call console.ui.open --arg target=settings
  vyra-pilot call console.map
  vyra-pilot run ./walkthrough.json --report=./out`
}

function parseArgs(argv) {
  const options = { url: undefined, token: undefined, json: false, quiet: false, confirm: false, timeout: 120000, report: undefined, help: false, argList: [], argsFile: undefined }
  const positional = []
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (!arg.startsWith('--')) { positional.push(arg); continue }
    const eq = arg.indexOf('=')
    const key = eq === -1 ? arg.slice(2) : arg.slice(2, eq)
    let value = eq === -1 ? undefined : arg.slice(eq + 1)
    if (value === undefined && ['url', 'token', 'timeout', 'report', 'arg', 'args-file'].includes(key)) {
      value = argv[i + 1]
      i += 1
    }
    switch (key) {
      case 'url': options.url = value; break
      case 'token': options.token = value; break
      case 'arg': {
        if (value === undefined || value === '') {
          throw new UsageError('--arg needs key=value, e.g. --arg target=settings')
        }
        options.argList.push(value)
        break
      }
      case 'args-file': {
        if (value === undefined || value === '') {
          throw new UsageError('--args-file needs a path, e.g. --args-file=./args.json')
        }
        options.argsFile = value
        break
      }
      case 'timeout': {
        const parsed = Number(value)
        if (!Number.isFinite(parsed) || parsed <= 0) throw new UsageError('--timeout needs a positive number of milliseconds')
        options.timeout = Math.floor(parsed)
        break
      }
      case 'report': options.report = value; break
      case 'json': options.json = true; break
      case 'quiet': options.quiet = true; break
      case 'confirm': options.confirm = true; break
      case 'help': options.help = true; break
      default: throw new UsageError(`unknown option --${key}`)
    }
  }
  return { command: positional.shift(), args: positional, options }
}

/**
 * Parse one `--arg` value: JSON when it parses, raw string otherwise.
 *
 * `--arg count=3` should send a number, `--arg target=settings` a string,
 * `--arg payload={"a":1}` an object. Trying JSON.parse first and falling back
 * to the raw text gives all three, and a value that merely looks numeric with
 * a leading zero (`0123`) stays a string because JSON rejects it.
 *
 * @param text - the part after the first `=`.
 * @returns the parsed value, or the raw string.
 */
export function parseArgValue(text) {
  const raw = String(text ?? '')
  if (raw === '') return ''
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

/**
 * Assemble the args object for `call` from the three supported spellings.
 *
 * Precedence (later wins): `--args-file` contents, then the positional
 * args-json, then each `--arg` in order. This exists because PowerShell eats
 * the double quotes in `'{"target":"settings"}'` before Node ever sees them
 * (measured 2026-12-18: the README example failed verbatim). `--arg
 * target=settings` survives PowerShell untouched, and `--args-file` moves the
 * JSON into a file where no shell quoting is involved at all.
 *
 * @param raw - the positional args-json string, or undefined.
 * @param options - parsed CLI options (`argList`, `argsFile`).
 * @param deps - test seams (`fs.readFileSync` override).
 * @returns the merged args object.
 */
export function buildCallArgs(raw, options = {}, deps = {}) {
  const read = deps.fs?.readFileSync ?? readFileSync
  let out = {}
  if (options.argsFile !== undefined && options.argsFile !== '') {
    let text
    try {
      text = read(options.argsFile, 'utf8')
    } catch (error) {
      throw new UsageError(`cannot read --args-file ${options.argsFile}: ${String(error?.message ?? error)}`)
    }
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch (error) {
      throw new UsageError(`--args-file ${options.argsFile} is not valid JSON: ${String(error?.message ?? error)}`)
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new UsageError(`--args-file ${options.argsFile} must contain a JSON object`)
    }
    out = { ...parsed }
  }
  if (raw !== undefined) {
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch (error) {
      throw new UsageError(
        `the args argument must be JSON: ${String(error?.message ?? error)} `
        + '(PowerShell strips the quotes — use --arg key=value or --args-file instead, '
        + 'e.g. vyra-pilot call console.ui.open --arg target=settings)',
      )
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new UsageError('the args argument must be a JSON object')
    }
    out = { ...out, ...parsed }
  }
  for (const entry of options.argList ?? []) {
    const eq = String(entry).indexOf('=')
    if (eq < 1) {
      throw new UsageError(`--arg needs key=value, got "${String(entry)}"; example: --arg target=settings`)
    }
    out[String(entry).slice(0, eq)] = parseArgValue(String(entry).slice(eq + 1))
  }
  return out
}

/**
 * Resolve the Host origin, reporting stale discovery rather than silently
 * posting to a dead port.
 *
 * @returns {{ origin: string, source: string, record?: object, stale?: boolean }}
 */
function resolveOrigin(options, deps = {}) {
  const explicit = options.url ?? process.env.DSH_PILOT_URL
  if (typeof explicit === 'string' && explicit !== '') {
    return { origin: explicit, source: options.url !== undefined ? '--url' : 'DSH_PILOT_URL' }
  }
  const path = deps.discoveryPath ?? discoveryPath()
  const fs = deps.fs ?? { existsSync, readFileSync }
  if (!fs.existsSync(path)) {
    throw new Failure(
      `no discovery file at ${path} 鈥?is the DSH host running with dsh-vyra-dsh-pilot enabled? `
      + 'Pass --url=http://127.0.0.1:<port> to target a specific instance.',
    )
  }
  let record
  try {
    record = JSON.parse(fs.readFileSync(path, 'utf8'))
  } catch (error) {
    throw new Failure(`the discovery file at ${path} is unreadable: ${String(error?.message ?? error)}`)
  }
  if (record === null || typeof record !== 'object' || typeof record.origin !== 'string' || record.origin === '') {
    throw new Failure(`the discovery file at ${path} has no origin; delete it and restart the host`)
  }
  // A PID that no longer exists means the file is stale. Reported as data (not
  // a hard failure) because a container or a supervisor may reuse a pid; the
  // caller still gets a clear answer instead of a bare ECONNREFUSED.
  let stale = false
  if (typeof record.pid === 'number' && record.pid > 0) {
    try {
      process.kill(record.pid, 0)
    } catch (error) {
      stale = error?.code === 'ESRCH'
    }
  }
  return { origin: record.origin, source: 'discovery', record, stale }
}

/** POST one `{action, args, confirm?}` and return the parsed result. */
async function post(origin, body, options, deps = {}) {
  const fetcher = deps.fetch ?? globalThis.fetch
  if (typeof fetcher !== 'function') throw new Failure('this Node build has no global fetch')
  const url = new URL('/api/vyra-pilot/rpc', origin)
  const controller = typeof AbortController === 'function' ? new AbortController() : undefined
  const timer = controller === undefined ? undefined : setTimeout(() => controller.abort(), options.timeout)
  const credential = await apiCookie(origin, options, deps)
  let response
  try {
    response = await fetcher(url, {
      method: 'POST',
      headers: credential === undefined
        ? { 'content-type': 'application/json' }
        : { 'content-type': 'application/json', cookie: credential },
      body: JSON.stringify(body),
      ...(controller === undefined ? {} : { signal: controller.signal }),
    })
  } catch (error) {
    const reason = error?.name === 'AbortError' ? `timed out after ${options.timeout}ms` : String(error?.message ?? error)
    throw new Failure(`cannot reach ${url.origin}${url.pathname}: ${reason}`)
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
  const text = await response.text()
  if (response.status === 401) {
    throw new Failure(
      'the pilot endpoint requires the host session credential and this run has none. '
      + 'Pass --token=<the ?token= value that `dsh web` printed>, or set $DSH_PILOT_TOKEN, '
      + 'or run `vyra-pilot connect` once to cache a cookie. (The credential exists because a '
      + 'loopback-only endpoint still lets any local process read your sessions.)',
    )
  }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Failure(`the host answered HTTP ${response.status} with non-JSON: ${text.slice(0, 200)}`)
  }
  if (response.status === 403) {
    throw new Failure(`refused by the loopback fence: ${String(parsed?.error ?? text).slice(0, 200)}`)
  }
  return parsed

/**
 * Trade the launch token for a signed API cookie, or reuse a cached one.
 *
 * The Host's auth fence (`connection.requestRejection`) accepts a cookie
 * signed with the instance's launch secret — the same one `dsh web` prints in
 * its URL as `?token=…`. `GET /connect?token=…` exchanges it for that cookie
 * (302 to the API mux, `set-cookie` in the response).
 *
 * Where the token comes from, in order:
 *   ① `--token=…`
 *   ② `$DSH_PILOT_TOKEN`
 *   ③ the cache written by a previous successful exchange
 *   ④ the discovery record's `token` (the plugin writes it when it can)
 * When none is available the request goes out unauthenticated and the Host
 * answers 401 — reported as an actionable message, never retried blindly.
 */
async function apiCookie(origin, options, deps) {
  const fetcher = deps.fetch ?? globalThis.fetch
  const cachePath = deps.cookiePath ?? cookieCachePath()
  const fs = deps.fs ?? { existsSync, readFileSync, writeFileSync }

  const token = typeof options.token === 'string' && options.token !== ''
    ? options.token
    : (typeof process.env.DSH_PILOT_TOKEN === 'string' && process.env.DSH_PILOT_TOKEN !== ''
      ? process.env.DSH_PILOT_TOKEN
      : discoveryToken(deps))

  // A cached cookie keyed by origin is reusable until the Host expires it.
  if (token === undefined && fs.existsSync(cachePath)) {
    try {
      const cache = JSON.parse(fs.readFileSync(cachePath, 'utf8'))
      const entry = cache?.[origin]
      if (typeof entry === 'string' && entry !== '') return entry
    } catch {
      // An unreadable cache is not fatal: fall through to the unauthenticated
      // request, whose 401 names the fix.
    }
  }
  if (token === undefined) return undefined

  const connectUrl = new URL(`/connect?token=${encodeURIComponent(token)}`, origin)
  let response
  try {
    response = await fetcher(connectUrl, { method: 'GET', redirect: 'manual' })
  } catch (error) {
    throw new Failure(`cannot exchange the launch token at ${connectUrl.origin}: ${String(error?.message ?? error)}`)
  }
  if (response.status === 401 || response.status === 403) {
    throw new Failure('the launch token was refused by the host; copy the ?token= value from the URL `dsh web` printed')
  }
  const raw = typeof response.headers?.get === 'function' ? response.headers.get('set-cookie') : null
  if (typeof raw !== 'string' || raw === '') {
    throw new Failure('the host accepted the token but returned no credential cookie')
  }
  // Keep only `name=value`: attributes (Path/HttpOnly/SameSite) are for the
  // browser, and replaying them would corrupt the Cookie header.
  const cookie = raw.split(';')[0].trim()
  if (cookie === '') throw new Failure('the host returned an empty credential cookie')
  try {
    const existing = fs.existsSync(cachePath) ? JSON.parse(fs.readFileSync(cachePath, 'utf8')) : {}
    const next = existing !== null && typeof existing === 'object' && !Array.isArray(existing) ? existing : {}
    next[origin] = cookie
    fs.writeFileSync(cachePath, JSON.stringify(next, null, 2))
  } catch {
    // A cache we cannot write only means the next run re-exchanges.
  }
  return cookie
}

/** Where a successful token exchange is cached. */
function cookieCachePath() {
  return join(homedir(), '.dsh', 'pilot', 'cookie.json')
}

/**
 * The launch token the plugin wrote into its discovery file, or undefined.
 *
 * This is what makes the CLI usable across a restart: a relaunch mints a NEW
 * launch secret and the previous token stops working, so asking the user to
 * copy it out of the terminal every time is not a workflow. The plugin writes
 * it beside the origin; both live under `$DSH_HOME`, which is the user's own
 * directory.
 */
function discoveryToken(deps = {}) {
  const fs = deps.fs ?? { existsSync, readFileSync }
  const path = deps.discoveryPath ?? discoveryPath()
  try {
    if (!fs.existsSync(path)) return undefined
    const record = JSON.parse(fs.readFileSync(path, 'utf8'))
    return typeof record?.token === 'string' && record.token !== '' ? record.token : undefined
  } catch {
    return undefined
  }
}
}

/** Print one result. `--json` and the default both emit the object; only labelling differs. */
function print(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`)
}

/** Every action answers with a `status`; `ok` is the only success token. */
function isOk(value) {
  return value !== null && typeof value === 'object' && value.status === 'ok'
}

/** The one-line summary a human reads first (stderr, so stdout stays parseable). */
function summarize(action, value) {
  if (value === null || typeof value !== 'object') return `${action}: (no result)`
  if (value.status === 'ok') return `${action}: ok`
  const reason = typeof value.reason === 'string' ? value.reason : (typeof value.message === 'string' ? value.message : '')
  return `${action}: ${value.status}${reason === '' ? '' : ` 鈥?${reason}`}`
}

/**
 * Recursively substitute `$name` strings and `${name}` fragments from captures.
 * An unknown capture throws: silently sending the literal `$sessionId` would
 * produce a confusing server-side error instead of a clear local one.
 */
export function substitute(value, captures) {
  if (typeof value === 'string') {
    const exact = /^\$([A-Za-z0-9_]+)$/u.exec(value)
    if (exact !== null) {
      if (!Object.hasOwn(captures, exact[1])) throw new Error(`unknown capture "$${exact[1]}"`)
      return captures[exact[1]]
    }
    return value.replace(/\$\{([A-Za-z0-9_]+)\}/gu, (whole, name) => {
      if (!Object.hasOwn(captures, name)) throw new Error(`unknown capture "\${${name}}"`)
      const replacement = captures[name]
      return typeof replacement === 'string' ? replacement : JSON.stringify(replacement)
    })
  }
  if (Array.isArray(value)) return value.map((item) => substitute(item, captures))
  if (value !== null && typeof value === 'object') {
    const out = {}
    for (const [key, entry] of Object.entries(value)) out[key] = substitute(entry, captures)
    return out
  }
  return value
}

/**
 * Which value a `capture` stores, and under what name.
 *
 * Two answer conventions exist and both are real: the console plugin answers
 * `{ status, value }` (one payload under `value`), while this plugin's own
 * session/team/host actions spread their fields at the top level
 * (`{ status, action, sessionId, agentPreset }`). Reading only `value` made
 * `{ "action": "session.create", "capture": "sid" }` store nothing, so the
 * next step died with `unknown capture "$sid"` — the bug the 2026-12-06
 * real-client test caught. Guessing a field out of a several-field envelope
 * would be worse (it silently captures the wrong one), so the caller says
 * which:
 *
 *   capture: "sid"               → stores `value` as `sid` if the answer has
 *                                  a `value` key (the console convention),
 *                                  otherwise stores the field `sid`
 *   capture: "sid=sessionId"     → stores the answer's `sessionId` as `sid`
 *   capture: "sessionId"         → stores `sessionId` as `sessionId`
 *   capture: "tid=value.teams.0.id"
 *                                → a dotted path digs into nested answers, and
 *                                  `0` indexes an array (the team surface
 *                                  answers `{ value: { teams: [...] } }`)
 *
 * `null` means "this step has nothing to store", which stays a local failure
 * rather than silently sending the literal `$name` to the host.
 *
 * @returns `{ name, value }` or `null`.
 */
export function captureValue(answer, capture) {
  if (answer === null || typeof answer !== 'object') return null
  const text = typeof capture === 'string' ? capture.trim() : ''
  if (text === '') return null
  const eq = text.indexOf('=')
  const name = eq === -1 ? text : text.slice(0, eq).trim()
  const field = eq === -1 ? text : text.slice(eq + 1).trim()
  if (name === '' || field === '') return null

  // The console convention: a bare name that names nothing in particular,
  // answered by a `{ status, value }` envelope.
  if (eq === -1 && Object.hasOwn(answer, 'value') && answer.value !== undefined && !dig(answer, field).found) {
    return { name, value: answer.value }
  }
  const dug = dig(answer, field)
  return dug.found && dug.value !== undefined ? { name, value: dug.value } : null
}

/** Walk a dotted path (`a.b.0.c`) through an answer. */
function dig(root, path) {
  let current = root
  for (const segment of path.split('.')) {
    if (current === null || current === undefined) return { found: false }
    if (Array.isArray(current)) {
      const index = Number(segment)
      if (!Number.isInteger(index) || index < 0 || index >= current.length) return { found: false }
      current = current[index]
      continue
    }
    if (typeof current !== 'object' || !Object.hasOwn(current, segment)) return { found: false }
    current = current[segment]
  }
  return { found: true, value: current }
}

/**
 * Execute a replayable walkthrough.
 *
 * A steps document is `{ name?, steps: Step[] }` where each step is
 *
 *   { action: string, args?: object, confirm?: boolean,
 *     label?: string, expect?: 'ok' | 'error' | 'forbidden' | 'refused' | 'unavailable' | 'confirm-required',
 *     capture?: string,           // "name" or "name=field", see captureValue()
 *     sleepMs?: number,           // pause after this step
 *     stopOnFail?: boolean }      // default true
 *
 * `capture` names what to keep and, when the answer carries several fields,
 * which one: `"sid=sessionId"` stores the answer's `sessionId` as `$sid`.
 *
 * `$capture` placeholders inside `args` are substituted from earlier steps, so
 * a walkthrough can create a session and then prompt it.
 *
 * Never throws for a step failure (the report says which step failed and why);
 * a malformed DOCUMENT throws a UsageError, because that is the operator's bug.
 */
export async function runSteps(document, options, deps = {}) {
  const postAction = deps.post ?? post
  const origin = deps.origin
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
  const steps = Array.isArray(document?.steps) ? document.steps : null
  if (steps === null) throw new UsageError('a steps document must be { name?, steps: [...] }')

  const captures = {}
  const results = []
  let failed = false

  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index]
    if (failed) {
      results.push({ index, label: step?.label ?? step?.action ?? `step ${index + 1}`, status: 'skipped', reason: 'an earlier step failed' })
      continue
    }
    if (step === null || typeof step !== 'object' || typeof step.action !== 'string' || step.action === '') {
      results.push({ index, label: `step ${index + 1}`, status: 'error', reason: 'a step needs a string action' })
      failed = true
      continue
    }
    const label = typeof step.label === 'string' ? step.label : step.action
    let args
    try {
      args = substitute(step.args ?? {}, captures)
    } catch (error) {
      results.push({ index, label, action: step.action, status: 'error', reason: String(error?.message ?? error) })
      failed = true
      continue
    }
    const body = { action: step.action, args }
    if (step.confirm === true) body.confirm = true

    const startedAt = Date.now()
    let value
    try {
      value = await postAction(origin, body, options)
    } catch (error) {
      results.push({ index, label, action: step.action, status: 'error', reason: String(error?.message ?? error), elapsedMs: Date.now() - startedAt })
      failed = true
      continue
    }
    const elapsedMs = Date.now() - startedAt
    const expected = typeof step.expect === 'string' ? step.expect : 'ok'
    const passed = value?.status === expected
    const record = {
      index,
      label,
      action: step.action,
      status: passed ? 'ok' : 'failed',
      expected,
      actual: typeof value?.status === 'string' ? value.status : null,
      elapsedMs,
      value,
    }
    if (typeof step.capture === 'string' && step.capture !== '') {
      const captured = captureValue(value, step.capture)
      if (captured !== null) {
        captures[captured.name] = captured.value
        record.captured = captured.name
      }
    }
    results.push(record)
    if (!passed && step.stopOnFail !== false) failed = true
    if (typeof step.sleepMs === 'number' && step.sleepMs > 0) await sleep(step.sleepMs)
  }

  const passed = results.filter((r) => r.status === 'ok').length
  const report = buildReport(document?.name, origin, results)
  return { name: document?.name, ok: !results.some((r) => r.status === 'failed' || r.status === 'error'), passed, total: results.length, steps: results, report }
}

/** A Markdown report a human or a CI log can read. */
export function buildReport(name, origin, results) {
  const lines = []
  lines.push(`# ${typeof name === 'string' && name !== '' ? name : 'DSH pilot walkthrough'}`)
  lines.push('')
  lines.push(`- Host: \`${origin}\``)
  lines.push(`- Steps: ${results.length}`)
  lines.push(`- Passed: ${results.filter((r) => r.status === 'ok').length}`)
  lines.push(`- Failed: ${results.filter((r) => r.status === 'failed' || r.status === 'error').length}`)
  lines.push(`- Skipped: ${results.filter((r) => r.status === 'skipped').length}`)
  lines.push('')
  lines.push('| # | Step | Action | Result | Elapsed |')
  lines.push('|---|---|---|---|---|')
  for (const record of results) {
    const result = record.status === 'ok'
      ? 'ok'
      : `${record.status}${record.expected === undefined || record.status === 'skipped' ? '' : ` (expected ${record.expected}, got ${record.actual ?? 'none'})`}`
    const reason = typeof record.reason === 'string' && record.reason !== '' ? ` 鈥?${record.reason.replace(/\|/gu, '\\|')}` : ''
    lines.push(`| ${record.index + 1} | ${record.label ?? ''} | \`${record.action ?? ''}\` | ${result}${reason} | ${record.elapsedMs ?? 0}ms |`)
  }
  return `${lines.join('\n')}\n`
}

async function main(argv) {
  let parsed
  try {
    parsed = parseArgs(argv)
  } catch (error) {
    process.stderr.write(`vyra-pilot: ${error.message}\n\n${usage()}\n`)
    return 2
  }
  const { command, args, options } = parsed
  if (options.help) {
    process.stdout.write(`${usage()}\n`)
    return 0
  }
  if (command === undefined) {
    process.stderr.write(`${usage()}\n`)
    return 2
  }

  try {
    if (command === 'actions') {
      const resolved = resolveOrigin(options)
      const value = await post(resolved.origin, { action: 'pilot.actions', args: { detail: true } }, options)
      if (options.json) {
        print(value)
      } else {
        if (!isOk(value)) process.stdout.write(`pilot.actions: ${value?.status} 鈥?${value?.reason ?? ''}\n`)
        process.stdout.write(`Host: ${resolved.origin} (${resolved.source})\n`)
        for (const entry of value?.actions ?? []) {
          const flags = [
            entry.mutating === true ? 'mutating' : '',
            entry.destructive === true ? 'destructive' : '',
            entry.requiresClient === true ? 'client' : '',
          ].filter(Boolean)
          process.stdout.write(`  ${entry.name.padEnd(24)} ${entry.domain.padEnd(14)} ${flags.join(',')}\n`)
        }
        if (Array.isArray(value?.degraded) && value.degraded.length > 0) {
          process.stdout.write(`\nDegraded:\n${value.degraded.map((line) => `  - ${line}`).join('\n')}\n`)
        }
        if (Array.isArray(value?.forbidden) && value.forbidden.length > 0) {
          process.stdout.write(`\nForbidden (refused for every caller):\n${value.forbidden.map((entry) => `  - ${entry.action}`).join('\n')}\n`)
        }
      }
      return isOk(value) ? 0 : 1
    }

    if (command === 'status') {
      const resolved = resolveOrigin(options)
      const startedAt = Date.now()
      let value
      try {
        value = await post(resolved.origin, { action: 'host.status', args: {} }, options)
      } catch (error) {
        if (options.json) print({ status: 'unreachable', origin: resolved.origin, source: resolved.source, reason: String(error?.message ?? error) })
        else process.stderr.write(`unreachable: ${resolved.origin} (${resolved.source}) 鈥?${String(error?.message ?? error)}\n`)
        return 1
      }
      const answer = { status: 'ok', origin: resolved.origin, source: resolved.source, discovery: resolved.record, stale: resolved.stale === true ? true : undefined, roundTripMs: Date.now() - startedAt, host: value }
      if (options.json) {
        print(answer)
      } else {
        process.stdout.write(`Host: ${resolved.origin} (${resolved.source})${resolved.stale === true ? ' [STALE: recorded pid is gone]' : ''}\n`)
        process.stdout.write(`Round trip: ${answer.roundTripMs}ms\n`)
        if (value?.status === 'ok') {
          process.stdout.write(`Shape: ${value.kind}${value.hosted === true ? ' (desktop shell hosted)' : ''}\n`)
          process.stdout.write(`PID: ${value.pid}  Platform: ${value.platform}\n`)
          process.stdout.write(`Relaunch: ${value.relaunch}\n`)
        } else {
          process.stdout.write(`host.status: ${value?.status} 鈥?${value?.reason ?? ''}\n`)
        }
      }
      return 0
    }

    if (command === 'call') {
      const action = args.shift()
      if (action === undefined) throw new UsageError('call needs an action, e.g. vyra-pilot call session.list')
      const raw = args.shift()
      const actionArgs = buildCallArgs(raw, options)
      const resolved = resolveOrigin(options)
      const body = { action, args: actionArgs }
      if (options.confirm) body.confirm = true
      const value = await post(resolved.origin, body, options)
      if (options.json) print(value)
      else {
        print(value)
        process.stderr.write(`${summarize(action, value)}\n`)
      }
      return isOk(value) ? 0 : 1
    }

    if (command === 'run') {
      const target = args.shift() ?? '-'
      let text
      if (target === '-') {
        const chunks = []
        for await (const chunk of process.stdin) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
        text = Buffer.concat(chunks).toString('utf8')
      } else {
        const path = resolvePath(target)
        if (!existsSync(path)) throw new Failure(`no such steps document: ${path}`)
        text = readFileSync(path, 'utf8')
      }
      let document
      try {
        document = JSON.parse(text)
      } catch (error) {
        throw new UsageError(`the steps document is not JSON: ${String(error?.message ?? error)}`)
      }
      const resolved = resolveOrigin(options)
      const outcome = await runSteps(document, options, { origin: resolved.origin })
      if (options.report !== undefined) {
        const dir = resolvePath(options.report)
        mkdirSync(dir, { recursive: true })
        writeFileSync(join(dir, 'report.md'), outcome.report)
        writeFileSync(join(dir, 'steps.json'), `${JSON.stringify(outcome.steps, null, 2)}\n`)
        if (!options.json) process.stdout.write(`Report: ${join(dir, 'report.md')}\n`)
      }
      if (options.json) {
        print({ status: outcome.ok ? 'ok' : 'error', name: outcome.name, passed: outcome.passed, total: outcome.total, steps: outcome.steps })
      } else if (!options.quiet) {
        process.stdout.write(outcome.report)
      }
      return outcome.ok ? 0 : 1
    }

    process.stderr.write(`vyra-pilot: unknown command "${command}"\n\n${usage()}\n`)
    return 2
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`vyra-pilot: ${error.message}\n\n${usage()}\n`)
      return 2
    }
    process.stderr.write(`vyra-pilot: ${String(error?.message ?? error)}\n`)
    return 1
  }
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2))
}

export {
  main,
  resolveOrigin,
  post,
  parseArgs,
  // buildCallArgs / parseArgValue are exported at their declarations.
  usage,
  discoveryPath,
}
