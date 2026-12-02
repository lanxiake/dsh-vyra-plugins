/**
 * Task 30 — the client entry must actually **activate** under the host's real cordis.
 *
 * Why this file exists: for five rounds the panel never appeared and every console line was mute:
 *
 *     web boot: warning: 1 entry did not activate
 *     dsh-vyra-agent-team: loading
 *
 * The cause was found by running the *real* loader (see `probes/t7-client-loader.mjs`): cordis
 * treats a plugin function's return value as an **effect** (`Fiber._execute`). A function is
 * collected as a disposer, `undefined`/`null` pass, a thenable is awaited, an iterable is drained —
 * and **any other object throws `TypeError: Invalid effect`**. Our `apply()` returned
 * `{ Panel, PanelIcon }`, so the fiber never reached ACTIVE (2) and the loader reported
 * `waiting for activation`.
 *
 * Why the existing cases missed it: `client-bundle.test.mjs` and `client-panel.test.mjs` both call
 * `apply()` with a **hand-written ctx** whose `effect(execute)` simply calls `execute()`. A stub
 * that accepts any return value cannot fail this way. So this file runs the package's real
 * `client.js` through the host's real `ClientModuleSystem` and the host's real cordis, and asserts
 * on the fiber's numeric state — the same number the host's own `reconcile()` checks.
 *
 * Skips (does not fail) when no DeepSeek Harness install is present, like the other probes here.
 *
 *   node --test test/client-loader.test.mjs
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { locateHost } from './probes/_tooling/locate-host.mjs'

const located = locateHost()
const HOST = located.asar !== null
const SKIP = HOST ? false : 'no DeepSeek Harness install (set DSH_PROBE_APP_ROOT to its Electron root)'

/** cordis `Fiber.state === 2` is ACTIVE; 0 = pending (inject unsatisfied), 3 = failed, 4/5 = unload. */
const ACTIVE = 2

const PREFIX = '[dsh-vyra-agent-team]'

/**
 * Run the real loader. Each call boots a fresh page global, so the cases do not share state.
 *
 * The probe writes to `globalThis` (`window`, `document`, `__ModuleLoader__`, `console`) because
 * that is the browser contract a bundle is written against; `node --test` runs each file in its own
 * process, so this cannot leak into another test file.
 */
async function probe() {
  const { runClientLoaderProbe } = await import('./probes/t7-client-loader.mjs')
  return await runClientLoaderProbe()
}

test('★ 30: the real host loader activates the entry (fiber state 2 = ACTIVE)', { timeout: 5000, skip: SKIP }, async () => {
  const result = await probe()
  // The loader's own array, printed verbatim on failure: `waiting for activation` was the symptom
  // for five rounds, so the assertion message must show exactly what the host concluded.
  assert.deepEqual(result.failures, [], 'the host loader reported failures: ' + JSON.stringify(result.failures))
  assert.equal(
    result.fiberState,
    ACTIVE,
    `the entry fiber is not ACTIVE (state ${String(result.fiberState)}); `
    + `fiber error: ${String(result.fiberError)}`,
  )
})

test('★ 30: apply() returns undefined  -  a plain object return is "Invalid effect" in cordis', { timeout: 5000, skip: SKIP }, async () => {
  // The one seam this regression lives in. Asserting the *return value itself* pins the mechanism,
  // not just its downstream symptom: `Fiber._execute` throws `TypeError: Invalid effect` for a
  // non-iterable object with no `then`, and that is exactly what `{ Panel, PanelIcon }` was.
  const result = await probe()
  const applied = result.trace.filter((line) => line.startsWith('slots.inject('))
  assert.ok(applied.length > 0, 'apply() registered slot declarations: ' + JSON.stringify(result.trace))
  assert.equal(result.failures.length, 0, 'no loader failures after apply()')

  assert.equal(typeof result.appliedModuleTable, 'object', 'apply() built the inlined module table')
  // The entry's own `apply()` return value, judged the way cordis judges it. `{Panel, PanelIcon}`
  // here is the five-round bug; `undefined` is the fix.
  assert.equal(
    result.applyReturn,
    'undefined',
    `apply() returned ${result.applyReturn}; cordis accepts only a function, undefined/null, `
    + 'a thenable or an iterable — anything else is "Invalid effect", which leaves the fiber at loading',
  )
})

test('★ 30: both diagnostics fire, in order, with the bundle prefix', { timeout: 5000, skip: SKIP }, async () => {
  // The console is the user's only window into this flow (`web boot` prints one mute line). Two
  // prefixed lines bisect the failure:
  //   * factory only        -> the bundle ran, `apply` never did (inject/assembly);
  //   * both, no apply body -> slot registration;
  //   * neither             -> the bundle never reached this page.
  const result = await probe()
  const lines = result.consoleLines
    .filter(([, text]) => text.startsWith(PREFIX))
    .map(([, text]) => text)

  assert.ok(lines.length >= 2, 'factory + apply diagnostics are both printed: ' + JSON.stringify(result.consoleLines))
  assert.match(lines[0], /factory called/u, 'the first prefixed line is the factory marker')
  assert.match(lines[1], /apply called/u, 'the second prefixed line is the apply marker')
  assert.match(lines[1], /slots=object/u, 'the apply marker names the slot service it received')
  assert.match(lines[1], /locale=object/u, 'the apply marker names the locale service it received')

  // A healthy boot prints nothing else: the diagnostics are info lines, not errors.
  const errors = result.consoleLines.filter(([level]) => level === 'error')
  assert.deepEqual(errors, [], 'a successful materialization logs no errors: ' + JSON.stringify(errors))
})

test('★ 30: the graph row keeps inject empty  -  `slots`/`locale` are services, not package rows', { timeout: 5000, skip: SKIP }, async () => {
  // `dsh.client.inject` names *package rows* the bundle needs to arrive before it materializes
  // (`manifest.ts`: "inject names package rows whose factories must arrive before this row
  // materializes"). The services this entry needs at apply() time are its own module-level `inject`,
  // which cordis resolves. Putting `slots`/`locale` into `dsh.client.inject` would ask the loader to
  // find boot-graph rows with those ids; both are absent, so the rows are simply not awaited — the
  // declaration is harmless but meaningless. `vyra-agent-manager` declares the same empty array.
  const result = await probe()
  assert.deepEqual(result.decl.inject, [], 'dsh.client.inject stays empty')
  assert.equal(result.decl.platform, 'web', 'the client half is the web platform')
  assert.equal(result.decl.immediately, true, 'boot stage one prefetches this row')
})
