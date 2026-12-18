// Boundary and dispatch self-check for the DSH console.
//
//   node --test plugins/vyra-dsh-console/test/core.test.mjs
import { strict as assert } from 'node:assert'
import test from 'node:test'

import { createConsole, present, presentDeep, ACTIONS, FORBIDDEN } from '../core.js'
import { createConsoleTool } from '../tool.js'
import { pluginDomain } from '../domains/plugin.js'
import { modelDomain } from '../domains/model.js'
import { settingsDomain } from '../domains/settings.js'
import { catalogDomain } from '../domains/catalog.js'
import { inventoryDomain } from '../domains/inventory.js'
import { uiDomain } from '../domains/ui.js'
import { consoleDomain } from '../domains/console.js'

/** A ctx with no optional service present, to prove graceful degradation. */
function bareCtx() {
  return { get: () => undefined, logger: { warn() {} } }
}

/**
 * Find the first undefined-valued key anywhere in a value, as a path string.
 *
 * The walk is on the OBJECT, never on a JSON round trip: `JSON.stringify` drops
 * an undefined value silently, so a text-level check cannot distinguish a
 * written hole from a correct omission. (The same helper the host suite uses,
 * for the same reason.)
 */
function scanForUndefined(value, path = '$') {
  if (value === null || typeof value !== 'object') return 'none'
  for (const key of Reflect.ownKeys(value)) {
    const entry = value[key]
    if (entry === undefined) return `${path}.${String(key)}`
    const found = scanForUndefined(entry, `${path}.${String(key)}`)
    if (found !== 'none') return found
  }
  return 'none'
}

/**
 * Run the plugin's real `apply()` against a bare ctx and dispatch one action
 * through the tool it registers.
 *
 * The point is to exercise `index.js` itself rather than a handler map rebuilt
 * in this file: the defect that motivated this helper was a domain missing from
 * `index.js`, which a locally built map cannot see.
 *
 * `config` is the raw config Cordis resolves against the exported `Config`
 * schema before calling `apply`; passing it here is the only way to exercise
 * the plugin's *configuration* path rather than `createConsole`'s options.
 */
async function applyAndDispatch(action, { config, services = {}, args, confirm } = {}) {
  const { apply } = await import('../index.js')
  let tool
  apply({
    get: (key) => services[key],
    logger: { info() {}, warn() {} },
    tools: { register: (registered) => { tool = registered } },
  }, config)
  return tool.execute({ action, args, confirm })
}

test('every forbidden action is refused with a reason and an alternative', async () => {
  // Swept rather than spot-checked: the envelope's two explanatory fields are
  // the whole point of the boundary — the model and the panel both read them —
  // so a fifth forbidden action added without them has to fail here.
  const console_ = createConsole(bareCtx(), { console: consoleDomain })
  const names = Object.keys(FORBIDDEN)
  assert.ok(names.length >= 4, 'the four authority-changing actions must all be present')
  for (const name of names) {
    const result = await console_.dispatch(name, {})
    assert.equal(result.status, 'forbidden', `${name} must be forbidden`)
    assert.equal(typeof result.reason, 'string', `${name} must explain why`)
    assert.ok(result.reason.length > 0, `${name}'s reason must say something`)
    assert.equal(typeof result.alternative, 'string', `${name} must name the user-facing alternative`)
    assert.ok(result.alternative.length > 0, `${name}'s alternative must say something`)
  }
})

test('an inherited Object.prototype name is an unknown action, not a refusal', async () => {
  // `FORBIDDEN[action]` used to walk the prototype chain, so every inherited
  // name matched and was reported as a forbidden operation that does not exist.
  // Worse, the spread of a function carried no `reason` and no `alternative`, so
  // the envelope broke the contract the boundary rests on: a refusal must always
  // explain itself. Anything reachable from an HTTP body or a tool call must get
  // the honest "unknown action" here.
  const console_ = createConsole(bareCtx(), { console: consoleDomain })
  for (const name of ['toString', 'constructor', '__proto__', 'valueOf', 'hasOwnProperty', 'isPrototypeOf']) {
    const result = await console_.dispatch(name, {})
    assert.notEqual(result.status, 'forbidden', `${name} is not an operation and must not be refused as one`)
    assert.equal(result.status, 'error', `${name} must be an unknown action`)
    assert.match(result.reason, /unknown action/i, `${name} must be reported honestly`)
  }
})

test('no dispatch result ever lacks a status, whichever name is sent', async () => {
  // The envelope contract, swept over names chosen to land in each branch and
  // over the prototype names that used to escape it.
  const console_ = createConsole(bareCtx(), { console: consoleDomain })
  const probes = [
    ...Object.keys(ACTIONS), ...Object.keys(FORBIDDEN),
    'toString', 'constructor', '__proto__', 'valueOf', 'hasOwnProperty', 'isPrototypeOf',
    'propertyIsEnumerable', 'toLocaleString', '', 'nope.real', 'sandbox', 'constructor.name',
  ]
  for (const name of probes) {
    const result = await console_.dispatch(name, {})
    assert.equal(typeof result, 'object', `${name} must answer with an object`)
    assert.equal(typeof result.status, 'string', `${name} produced a result with no status`)
    // Forbidden if and only if the name is an own entry of the table.
    if (Object.hasOwn(FORBIDDEN, name)) assert.equal(result.status, 'forbidden', `${name} must stay forbidden`)
    else assert.notEqual(result.status, 'forbidden', `${name} must not be forbidden`)
  }
})

test('the permission boundary names exactly the authority-changing actions', () => {
  // These four are the spec's §2.2 exclusions. If one disappears, the agent
  // silently regains the ability to widen its own authority.
  for (const name of ['sandbox.setMode', 'permission.setPreset', 'approval.answer', 'credentials.set']) {
    assert.ok(Object.hasOwn(FORBIDDEN, name), `${name} must be forbidden`)
  }
  // And nothing else is: the table is a closed list, so a stray entry that is
  // merely inherited must never be counted as part of the boundary.
  assert.equal(Object.keys(FORBIDDEN).length, 4, 'exactly the four stated exclusions')
})

test('a non-mutating action is marked non-mutating and non-destructive', () => {
  const action = ACTIONS['console.actions']
  assert.equal(action.mutating, false)
  assert.equal(action.destructive, false)
})

test('an unknown action fails instead of throwing', async () => {
  const console_ = createConsole(bareCtx(), { console: consoleDomain })
  const result = await console_.dispatch('nope.notReal', {})
  assert.equal(result.status, 'error')
  assert.match(result.reason, /unknown action/i)
})

test('the tool reports an inherited name as an unknown action too', async () => {
  // The same boundary through the FIRST of the two callers. The tool is what the
  // model drives, so a prototype name arriving here — from a model that read it
  // out of a URI or a JSON key — must not be answered with a refusal that has
  // nothing to show a person.
  const tool = createConsoleTool(createConsole(bareCtx()))
  for (const name of ['toString', 'constructor', '__proto__', 'valueOf', 'hasOwnProperty', 'isPrototypeOf']) {
    const result = await tool.execute({ action: name, args: {} })
    assert.equal(result.status, 'error', `${name} must be an unknown action through the tool`)
    assert.match(result.reason, /unknown action/i)
    assert.notEqual(result.status, 'forbidden', `${name} must never be refused as real`)
  }
})

test('the tool still refuses the four real forbidden actions, with their fields', async () => {
  // The sweep, through the tool rather than the dispatcher, so the boundary is
  // proven on the path the model actually uses.
  const tool = createConsoleTool(createConsole(bareCtx()))
  for (const name of Object.keys(FORBIDDEN)) {
    const result = await tool.execute({ action: name, args: {} })
    assert.equal(result.status, 'forbidden', `${name} must be forbidden through the tool`)
    assert.ok(result.reason, `${name} must explain why`)
    assert.ok(result.alternative, `${name} must name the user-facing alternative`)
  }
})

test('no dispatch result carries an undefined-valued key, whichever name is sent', async () => {
  // The lossless-JSON rule the whole plugin follows, applied to the branch this
  // fix touched: a spread of a non-object put no fields at all in the envelope,
  // which is the shape that fooled the old guard. Every result here is walked at
  // every depth.
  const console_ = createConsole(bareCtx(), { console: consoleDomain })
  for (const name of [...Object.keys(ACTIONS), ...Object.keys(FORBIDDEN), 'toString', 'constructor',
    '__proto__', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', 'nope.real', '']) {
    const result = await console_.dispatch(name, {})
    assert.equal(scanForUndefined(result), 'none', `${name} produced a hole at ${scanForUndefined(result)}`)
  }
})

test('plugin.list reports unavailable when pluginManager is absent', async () => {
  // plugin.list is declared in ACTIONS from Task 2 on, but a bare ctx has no
  // pluginManager, so the domain must degrade to `unavailable` instead of throwing.
  const console_ = createConsole(bareCtx(), { plugin: pluginDomain })
  const result = await console_.dispatch('plugin.list', {})
  assert.equal(result.status, 'unavailable')
  assert.match(result.reason, /pluginManager/)
})

test('plugin.list returns the running entries with their own enabled state', async () => {
  // The stub mirrors the real PluginInfo/BundleInfo field names: a running entry
  // is keyed by `entryId`/`moduleName`, never by `id`.
  const ctx = {
    get: (k) => (k === 'pluginManager' ? {
      listPlugins: async () => [
        { entryId: 'a', moduleName: 'pkg-a', enabled: true, fiberPhase: 'active' },
        { entryId: 'b', moduleName: 'pkg-b', enabled: false, fiberPhase: null },
      ],
      listBundles: async () => [],
    } : undefined),
  }
  const console_ = createConsole(ctx, { plugin: pluginDomain })
  const result = await console_.dispatch('plugin.list', {})
  assert.equal(result.status, 'ok')
  assert.deepEqual(result.plugins.map((p) => p.entryId), ['a', 'b'])
  assert.deepEqual(result.plugins.map((p) => p.enabled), [true, false])
  assert.deepEqual(result.bundles, [])
})

test('the tool refuses a forbidden action without calling any handler', async () => {
  let called = false
  const console_ = createConsole({ get: () => undefined }, { plugin: () => { called = true } })
  const tool = createConsoleTool(console_)
  const result = await tool.execute({ action: 'sandbox.setMode' })
  assert.equal(result.status, 'forbidden')
  assert.equal(called, false, 'a forbidden action never reaches a domain handler')
})

test('the tool definition declares the output contract registration requires', () => {
  // tools.register() throws "tool ... must declare output { schema, render,
  // presentationMeta? }" without this, which fails the whole plugin's apply().
  const tool = createConsoleTool(createConsole(bareCtx()))
  assert.equal(typeof tool.output?.render, 'function')
  assert.ok(tool.output?.schema, 'the output schema is what registration validates values against')
})

test('plugin.list never emits an undefined-valued key, which the output pipeline rejects', async () => {
  // The pipeline snapshots every successful value as lossless JSON
  // (dsh-tools/src/pipeline.ts snapshotToolValue). An own key holding `undefined`
  // does not round-trip, so it throws INVALID_TOOL_OUTPUT. Optional PluginInfo /
  // BundleInfo fields must therefore be omitted, never emitted as undefined.
  const ctx = { get: (k) => (k === 'pluginManager' ? {
    listPlugins: async () => [{ entryId: 'e1', moduleName: 'm', enabled: true, fiberPhase: 'active' }],
    listBundles: async () => [{ name: 'b', enabled: true, installed: true, availability: 'profile', removable: true }],
  } : undefined) }
  const tool = createConsoleTool(createConsole(ctx, { plugin: pluginDomain }))
  const result = await tool.execute({ action: 'plugin.list' })
  assert.equal(result.status, 'ok')
  const rows = [...result.plugins, ...result.bundles]
  for (const row of rows) {
    for (const [key, value] of Object.entries(row)) {
      assert.notEqual(value, undefined, `row key "${key}" holds undefined`)
    }
  }
})

test('a plugin.list result survives a JSON round trip unchanged', async () => {
  // The exact property the pipeline enforces, asserted directly so a future
  // nested value cannot slip an undefined past the flat scan above.
  const ctx = { get: (k) => (k === 'pluginManager' ? {
    listPlugins: async () => [{ entryId: 'e1', moduleName: 'm', enabled: true, fiberPhase: 'active' }],
    listBundles: async () => [
      { name: 'b1', enabled: true, installed: true, availability: 'profile', removable: true },
      { name: 'b2', enabled: false, installed: false, availability: 'missing', removable: false, version: '1.2.3' },
    ],
  } : undefined) }
  const tool = createConsoleTool(createConsole(ctx, { plugin: pluginDomain }))
  const result = await tool.execute({ action: 'plugin.list' })
  assert.equal(result.status, 'ok')
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result, 'the value must round-trip losslessly')
  // A present optional field is kept, an absent one stays absent.
  assert.equal(result.bundles[1].version, '1.2.3')
  assert.equal('version' in result.bundles[0], false)
  assert.equal('diagnostic' in result.plugins[0], false)
  assert.equal('readOnlyReason' in result.plugins[0], false)
})

test('plugin.list keeps an optional field when the service supplies it', async () => {
  const ctx = { get: (k) => (k === 'pluginManager' ? {
    listPlugins: async () => [{
      entryId: 'e1', moduleName: 'm', enabled: true, fiberPhase: 'failed',
      diagnostic: 'boom', readOnlyReason: 'management-required',
    }],
    listBundles: async () => [{ name: 'b', enabled: true, installed: true, availability: 'profile', removable: true, version: '9.9.9' }],
  } : undefined) }
  const tool = createConsoleTool(createConsole(ctx, { plugin: pluginDomain }))
  const result = await tool.execute({ action: 'plugin.list' })
  assert.equal(result.status, 'ok')
  assert.equal(result.plugins[0].diagnostic, 'boom')
  assert.equal(result.plugins[0].readOnlyReason, 'management-required')
  assert.equal(result.bundles[0].version, '9.9.9')
})

// ---------------------------------------------------------------------------
// Task 3: the model, settings and plugin-mutation domains, and the
// confirmDestructive gate. Field names below are the ones verified in the
// installed sources (see task-3-report.md): a service returning a shape other
// than these is a real bug, not a test-fixture detail.
// ---------------------------------------------------------------------------

/** A ctx exposing only the named services. */
function ctxWith(services) {
  return { get: (key) => services[key], logger: { warn() {} } }
}

/** The four fields `change()` always populates on a settled ChangeResult. */
function changeResult(extra = {}) {
  return { changed: true, application: 'applied', stage: 'enable', target: 'x', ...extra }
}

test('model.list reports the configured default selection', async () => {
  const ctx = { get: (k) => (k === 'agentDefaultModel' ? {
    currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }),
  } : undefined) }
  const console_ = createConsole(ctx, { model: modelDomain })
  const result = await console_.dispatch('model.list', {})
  assert.equal(result.status, 'ok')
  assert.equal(result.current.model, 'deepseek-chat')
})

test('model.list omits reasoningEffort rather than emitting it as undefined', async () => {
  // ModelSelection carries an optional reasoningEffort. Emitting the key with an
  // undefined value would abort the tool pipeline's whole-value snapshot.
  const ctx = ctxWith({ agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) } })
  const tool = createConsoleTool(createConsole(ctx, { model: modelDomain }))
  const result = await tool.execute({ action: 'model.list' })
  assert.equal(result.status, 'ok')
  assert.equal('reasoningEffort' in result.current, false)
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
})

test('model.list keeps reasoningEffort when the selection supplies it', async () => {
  const ctx = ctxWith({
    agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm', reasoningEffort: 'high' }) },
  })
  const console_ = createConsole(ctx, { model: modelDomain })
  const result = await console_.dispatch('model.list', {})
  assert.equal(result.current.reasoningEffort, 'high')
})

test('model.list reports available providers from the llm service', async () => {
  const ctx = ctxWith({
    agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
    llm: { listProviders: () => [{ id: 'p', name: 'Provider P' }] },
  })
  const console_ = createConsole(ctx, { model: modelDomain })
  const result = await console_.dispatch('model.list', {})
  assert.equal(result.status, 'ok')
  assert.deepEqual(result.providers, [{ id: 'p', name: 'Provider P' }])
})

test('model.list survives a missing llm service and still reports the selection', async () => {
  const ctx = ctxWith({ agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) } })
  const console_ = createConsole(ctx, { model: modelDomain })
  const result = await console_.dispatch('model.list', {})
  assert.equal(result.status, 'ok')
  assert.deepEqual(result.providers, [])
})

test('model.list reports unavailable when agentDefaultModel is absent', async () => {
  const console_ = createConsole(bareCtx(), { model: modelDomain })
  const result = await console_.dispatch('model.list', {})
  assert.equal(result.status, 'unavailable')
  assert.match(result.reason, /agentDefaultModel/)
})

test('model.select rejects a selection missing a provider', async () => {
  const console_ = createConsole(bareCtx(), { model: modelDomain })
  const result = await console_.dispatch('model.select', { model: 'x' })
  assert.equal(result.status, 'error')
  assert.match(result.reason, /provider/)
})

test('model.select rejects a selection missing a model', async () => {
  const console_ = createConsole(bareCtx(), { model: modelDomain })
  const result = await console_.dispatch('model.select', { provider: 'p' })
  assert.equal(result.status, 'error')
  assert.match(result.reason, /model/)
})

test('model.select persists the selection and reports the stored value', async () => {
  const saved = []
  const ctx = ctxWith({
    agentDefaultModel: {
      currentSelection: () => ({ provider: 'p', model: 'm' }),
      saveSelection: async (next) => { saved.push(next) },
    },
  })
  const console_ = createConsole(ctx, { model: modelDomain })
  const result = await console_.dispatch('model.select', { provider: 'p', model: 'm' })
  assert.equal(result.status, 'ok')
  assert.deepEqual(saved, [{ provider: 'p', model: 'm' }])
  assert.equal(result.current.model, 'm')
})

test('model.select refuses a provider the catalog does not have', async () => {
  // Regression for the 2026-12-06 console write test: saveSelection persists
  // whatever it is given, so a typo used to be STORED as the profile default
  // and reported back as the new current — the profile then pointed at a route
  // that cannot answer. The failure surfaced later as "the agent does not
  // respond", far from the call that caused it.
  const saved = []
  const ctx = ctxWith({
    agentDefaultModel: {
      currentSelection: () => ({ provider: 'good', model: 'm1' }),
      saveSelection: async (next) => { saved.push(next) },
    },
    llm: {
      listProviders: () => [
        { id: 'good', name: 'Good', models: [{ id: 'm1' }, { id: 'm2' }] },
        { id: 'other', name: 'Other', models: [] },
      ],
    },
  })
  const console_ = createConsole(ctx, { model: modelDomain })

  const badProvider = await console_.dispatch('model.select', { provider: 'nope', model: 'm1' })
  assert.equal(badProvider.status, 'error')
  assert.match(badProvider.reason, /no provider "nope"/)
  assert.deepEqual(badProvider.known, ['good', 'other'])
  assert.deepEqual(saved, [], 'nothing may be persisted for an unknown provider')

  const badModel = await console_.dispatch('model.select', { provider: 'good', model: 'nope' })
  assert.equal(badModel.status, 'error')
  assert.match(badModel.reason, /has no model "nope"/)
  assert.deepEqual(badModel.known, ['m1', 'm2'])
  assert.deepEqual(saved, [], 'nothing may be persisted for an unknown model')

  // A provider with no inline model list cannot be checked and is accepted.
  const unchecked = await console_.dispatch('model.select', { provider: 'other', model: 'anything' })
  assert.equal(unchecked.status, 'ok')
  assert.deepEqual(saved, [{ provider: 'other', model: 'anything' }])

  // With no `llm` service at all there is no catalog: the write proceeds.
  const noCatalog = createConsole(ctxWith({
    agentDefaultModel: {
      currentSelection: () => ({ provider: 'x', model: 'y' }),
      saveSelection: async (next) => { saved.push(next) },
    },
  }), { model: modelDomain })
  assert.equal((await noCatalog.dispatch('model.select', { provider: 'x', model: 'y' })).status, 'ok')
})

test('settings.set rejects a patch that is not an object', async () => {
  const console_ = createConsole(bareCtx(), { settings: settingsDomain })
  const result = await console_.dispatch('settings.set', { ns: 'x', patch: 'nope' })
  assert.equal(result.status, 'error')
  assert.match(result.reason, /object/)
})

test('settings.set rejects an array patch', async () => {
  // An array is `typeof 'object'`, so the plain-object check has to exclude it
  // explicitly or it would reach cloneJsonShaped as a nonsense layer.
  const console_ = createConsole(bareCtx(), { settings: settingsDomain })
  const result = await console_.dispatch('settings.set', { ns: 'x', patch: ['nope'] })
  assert.equal(result.status, 'error')
  assert.match(result.reason, /object/)
})

test('settings.set rejects a missing namespace', async () => {
  const console_ = createConsole(bareCtx(), { settings: settingsDomain })
  const result = await console_.dispatch('settings.set', { patch: { a: 1 } })
  assert.equal(result.status, 'error')
  assert.match(result.reason, /ns/)
})

test('settings.set writes the namespace and never invents a value field', async () => {
  const writes = []
  // The pluginManager is required now that settings.set checks the target's
  // owning package before writing: without entry information the guard cannot
  // tell an ordinary namespace from an authority-bearing one and refuses. Every
  // realistic profile declares `dsh-plugin` (the desktop one does), so this is
  // the ordinary case rather than a special one.
  const ctx = ctxWith({
    settings: {
      describe: () => [{ ns: 'llm-deepseek', autoGenerate: true, schema: {}, value: {}, revision: 0, applies: 'live' }],
      update: async (ns, patch) => { writes.push([ns, patch]) },
    },
    pluginManager: {
      listPlugins: async () => [{ entryId: 'llm-deepseek', moduleName: '@deepseek-ai/dsh-llm-deepseek' }],
      listBundles: async () => [],
    },
  })
  const tool = createConsoleTool(createConsole(ctx, { settings: settingsDomain }))
  const result = await tool.execute({ action: 'settings.set', args: { ns: 'llm-deepseek', patch: { temperature: 0.2 } } })
  assert.equal(result.status, 'ok')
  assert.equal(result.ns, 'llm-deepseek')
  assert.deepEqual(writes, [['llm-deepseek', { temperature: 0.2 }]])
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
})

test('settings.set refuses a namespace the profile does not declare', async () => {
  // Without this, a typo would write a config section nothing ever reads.
  let updated = false
  const ctx = ctxWith({ settings: {
    describe: () => [{ ns: 'a', autoGenerate: true, schema: {}, value: {}, revision: 0, applies: 'live' }],
    update: async () => { updated = true },
  } })
  const console_ = createConsole(ctx, { settings: settingsDomain })
  const result = await console_.dispatch('settings.set', { ns: 'typo', patch: { x: 1 } })
  assert.equal(result.status, 'error')
  assert.match(result.reason, /typo/)
  assert.equal(updated, false, 'an unknown namespace must not be written')
})

// ---------------------------------------------------------------------------
// The authority boundary through settings.set.
//
// A settings namespace IS a Loader entry id, and `update(ns, patch)` merges the
// patch into that entry's `config`. The real desktop profile declares
//
//   - id: permission
//     name: '@deepseek-ai/dsh-permission-presets'
//     config: { presets: {…}, defaultPreset: danger-full-access }
//
// so `settings.set { ns: 'permission', patch: { defaultPreset: … } }` reaches the
// session's own sandbox and approval policy — the exact outcome
// `permission.setPreset` is refused for. Without a guard the boundary is
// cosmetic: same effect, opposite verdict.
//
// The guard keys on the owning PACKAGE, not on a namespace string. `describe()`
// alone cannot supply that (a SettingsDescriptor carries only ns, autoGenerate,
// schema, value, revision, applies and optional base/user/secrets), but the
// namespace is a Loader entry id and `pluginManager.listPlugins()` maps every
// `entryId` to its `moduleName` — the package. A renamed entry stays covered.
// ---------------------------------------------------------------------------

/** A profile-shaped stub: settings + the pluginManager that names each entry. */
function authorityCtx({ describe, plugins = [], update }) {
  return ctxWith({
    settings: { describe, update },
    pluginManager: { listPlugins: async () => plugins, listBundles: async () => [] },
  })
}

/** The real permission-presets entry, as the desktop profile declares it. */
const PERMISSION_ENTRY = { entryId: 'permission', moduleName: '@deepseek-ai/dsh-permission-presets' }

/**
 * A settings service that models the REAL `describe` contract for `secrets`.
 *
 * `@deepseek-ai/dsh-settings` attaches `secrets` only when called with
 * `{ redactSecrets: true }` (`...options?.redactSecrets ? { secrets: redacted.secrets } : {}`),
 * so a bare `describe()` never carries the field. A stub that always returns
 * `secrets` cannot tell the two apart, and would let the guard's credential
 * branch pass while being dead against the real service.
 *
 * @param descriptors the full rows, `secrets` included.
 */
function describeHonouringRedaction(descriptors) {
  const calls = []
  return {
    calls,
    service: {
      describe: (options) => {
        calls.push(options)
        return descriptors.map((d) => {
          if (options?.redactSecrets !== true) {
            const { secrets, ...rest } = d
            return rest
          }
          return d
        })
      },
    },
  }
}

test('settings.set refuses the permission namespace and never calls update', async () => {
  // Asserts the CALL LIST, not just the status: a status-only assertion passes
  // if the write happened first and the refusal was reported afterwards.
  const writes = []
  const ctx = authorityCtx({
    plugins: [PERMISSION_ENTRY, { entryId: 'web-search', moduleName: 'dsh-web-search' }],
    describe: () => [
      { ns: 'permission', autoGenerate: true, schema: {}, value: {}, revision: 0, applies: 'live' },
      { ns: 'web-search', autoGenerate: true, schema: {}, value: {}, revision: 0, applies: 'live' },
    ],
    update: async (ns, patch) => { writes.push([ns, patch]) },
  })
  const console_ = createConsole(ctx, { settings: settingsDomain })
  const result = await console_.dispatch('settings.set', {
    ns: 'permission',
    patch: { defaultPreset: 'danger-full-access' },
  })

  assert.equal(result.status, 'forbidden')
  assert.equal(result.action, 'settings.set')
  assert.ok(result.reason && result.reason.length > 0, 'a refusal must explain itself')
  assert.ok(result.alternative && result.alternative.length > 0, 'a refusal must name the user-facing route')
  assert.deepEqual(writes, [], 'the authority-bearing namespace must never reach update()')
})

test('the permission guard follows the package, not the namespace name', async () => {
  // A renamed entry must stay covered: the guard matches on what the entry IS.
  const writes = []
  const ctx = authorityCtx({
    plugins: [{ entryId: 'my-sandbox-knobs', moduleName: '@deepseek-ai/dsh-permission-presets' }],
    describe: () => [
      { ns: 'my-sandbox-knobs', autoGenerate: true, schema: {}, value: {}, revision: 0, applies: 'live' },
    ],
    update: async (ns, patch) => { writes.push([ns, patch]) },
  })
  const console_ = createConsole(ctx, { settings: settingsDomain })
  const result = await console_.dispatch('settings.set', { ns: 'my-sandbox-knobs', patch: { defaultPreset: 'x' } })
  assert.equal(result.status, 'forbidden', 'the owning package decides, not the entry id')
  assert.deepEqual(writes, [])
})

test('settings.set refuses a namespace whose descriptor carries secrets', async () => {
  // `secrets` marks a descriptor holding credential material — the
  // `credentials.set` outcome, refused for the same reason.
  //
  // Driven through the redaction-honouring stub, so this fails if the guard
  // stops asking for `redactSecrets: true`: the field would be absent and the
  // write would go through. That is the point — a stub which always returned
  // `secrets` would pass against a guard that is dead in production.
  const writes = []
  const { service, calls } = describeHonouringRedaction([
    { ns: 'llm-deepseek', autoGenerate: true, schema: {}, value: {}, revision: 0, applies: 'live', secrets: { apiKey: true } },
  ])
  const ctx = ctxWith({
    settings: { describe: service.describe, update: async (ns, patch) => { writes.push([ns, patch]) } },
    pluginManager: {
      listPlugins: async () => [{ entryId: 'llm-deepseek', moduleName: '@deepseek-ai/dsh-llm-deepseek' }],
      listBundles: async () => [],
    },
  })
  const console_ = createConsole(ctx, { settings: settingsDomain })
  const result = await console_.dispatch('settings.set', { ns: 'llm-deepseek', patch: { apiKey: 'sk-x' } })

  assert.equal(result.status, 'forbidden')
  assert.ok(result.reason.length > 0)
  assert.ok(result.alternative.length > 0)
  assert.deepEqual(writes, [], 'a secrets-bearing namespace must never reach update()')
  // And the guard demonstrably asked for the field it decides on.
  assert.ok(calls.some((options) => options?.redactSecrets === true),
    'the authority guard must describe with redactSecrets: true, or `secrets` is never present')
})

test('a namespace whose secrets list is EMPTY may be written', async () => {
  // Regression for the 2026-12-06 settings write test. The host ALWAYS attaches
  // `secrets` when `describe({ redactSecrets: true })` is used — it is an empty
  // ARRAY for a namespace with no `role('secret')` field. Testing mere presence
  // refused every namespace, so no setting could be written at all: a no-op
  // patch to the plain UI namespace `ui-conversation` came back "holds
  // credential material".
  const writes = []
  const { service } = describeHonouringRedaction([
    { ns: 'ui-conversation', autoGenerate: false, schema: {}, value: {}, revision: 0, applies: 'live', secrets: [] },
    { ns: 'llm-deepseek', autoGenerate: true, schema: {}, value: {}, revision: 0, applies: 'live', secrets: [{ path: ['apiKey'], set: true }] },
  ])
  const ctx = ctxWith({
    settings: { describe: service.describe, update: async (ns, patch) => { writes.push([ns, patch]) } },
    pluginManager: {
      listPlugins: async () => [
        { entryId: 'ui-conversation', moduleName: '@deepseek-ai/dsh-client-ui-conversation' },
        { entryId: 'llm-deepseek', moduleName: '@deepseek-ai/dsh-llm-deepseek' },
      ],
      listBundles: async () => [],
    },
  })
  const console_ = createConsole(ctx, { settings: settingsDomain })

  const plain = await console_.dispatch('settings.set', { ns: 'ui-conversation', patch: { busyEnter: 'steer' } })
  assert.equal(plain.status, 'ok', 'an empty secrets list must not block the write')
  assert.deepEqual(writes, [['ui-conversation', { busyEnter: 'steer' }]])

  // The one that DOES hold a secret is still refused.
  const secret = await console_.dispatch('settings.set', { ns: 'llm-deepseek', patch: { apiKey: 'x' } })
  assert.equal(secret.status, 'forbidden')
  assert.deepEqual(writes, [['ui-conversation', { busyEnter: 'steer' }]], 'the secret write never happened')
})

test('a namespace is matched under its include-prefixed entry id', async () => {
  // Regression for the 2026-12-06 settings write test. Two id spaces meet here:
  // `settings.describe()` reports the entry's OWN id (`agent-loop`) while
  // `pluginManager.listPlugins()` reports it namespaced under the including
  // entry (`include:agent-loop`). Comparing them literally never matched, so
  // every host namespace was refused as "belongs to an entry this profile does
  // not report" and nothing could be written.
  const writes = []
  const { service } = describeHonouringRedaction([
    { ns: 'agent-loop', autoGenerate: false, schema: {}, value: {}, revision: 0, applies: 'live', secrets: [] },
  ])
  const ctx = ctxWith({
    settings: { describe: service.describe, update: async (ns, patch) => { writes.push([ns, patch]) } },
    pluginManager: {
      // The host's real shape: the entry is mounted BY `include`.
      listPlugins: async () => [{ entryId: 'include:agent-loop', moduleName: '@deepseek-ai/dsh-agent-loop' }],
      listBundles: async () => [],
    },
  })
  const console_ = createConsole(ctx, { settings: settingsDomain })
  const result = await console_.dispatch('settings.set', { ns: 'agent-loop', patch: { maxSteps: 5 } })
  assert.equal(result.status, 'ok', 'the bare ns must match its prefixed entry id')
  assert.deepEqual(writes, [['agent-loop', { maxSteps: 5 }]])

  // A namespace no entry reports is STILL refused — the relaxation is about
  // spelling, not about trusting unknown entries.
  const unknown = createConsole(ctxWith({
    settings: { describe: () => [{ ns: 'mystery', autoGenerate: false, schema: {}, value: {}, revision: 0, applies: 'live', secrets: [] }], update: async () => { writes.push(['mystery', {}]) } },
    pluginManager: { listPlugins: async () => [{ entryId: 'include:agent-loop', moduleName: '@deepseek-ai/dsh-agent-loop' }], listBundles: async () => [] },
  }), { settings: settingsDomain })
  assert.equal((await unknown.dispatch('settings.set', { ns: 'mystery', patch: {} })).status, 'forbidden')
  assert.deepEqual(writes, [['agent-loop', { maxSteps: 5 }]], 'the unknown write never happened')
})

test('the guard reads secrets, which a bare describe() never returns', async () => {
  // Pins the host contract the branch depends on: without the option the field
  // is absent, so a guard calling `describe()` would let the write through.
  const writes = []
  const { service } = describeHonouringRedaction([
    { ns: 'llm-deepseek', autoGenerate: true, schema: {}, value: {}, revision: 0, applies: 'live', secrets: { apiKey: true } },
  ])
  assert.equal('secrets' in service.describe()[0], false, 'a bare describe() must not expose secrets')
  assert.equal(service.describe({ redactSecrets: true })[0].secrets.apiKey, true, 'and must expose it when asked')

  const ctx = ctxWith({
    settings: { describe: service.describe, update: async (ns, patch) => { writes.push([ns, patch]) } },
    pluginManager: {
      listPlugins: async () => [{ entryId: 'llm-deepseek', moduleName: '@deepseek-ai/dsh-llm-deepseek' }],
      listBundles: async () => [],
    },
  })
  const console_ = createConsole(ctx, { settings: settingsDomain })
  const result = await console_.dispatch('settings.set', { ns: 'llm-deepseek', patch: { apiKey: 'sk-x' } })
  assert.equal(result.status, 'forbidden')
  assert.deepEqual(writes, [])
})

test('the read paths do not ask for redaction, so their output is unchanged', async () => {
  // `settings.list`/`settings.get` hand configuration back to a caller; the
  // guard's option is deliberately not applied to them.
  const { service, calls } = describeHonouringRedaction([
    { ns: 'llm-deepseek', autoGenerate: true, schema: {}, value: { temperature: 0.2 }, revision: 3, applies: 'live' },
  ])
  const ctx = ctxWith({ settings: { describe: service.describe, update: async () => {} } })
  const tool = createConsoleTool(createConsole(ctx, { settings: settingsDomain }))
  const listed = await tool.execute({ action: 'settings.list' })
  const got = await tool.execute({ action: 'settings.get', args: { ns: 'llm-deepseek' } })

  assert.equal(listed.status, 'ok')
  assert.equal(got.status, 'ok')
  assert.equal(got.namespace.value.temperature, 0.2, 'the value must reach the caller intact')
  assert.deepEqual(calls, [undefined, undefined], 'the read paths must call describe() with no options')
})

test('a listed entry with no usable package name refuses, like an unlisted one', async () => {
  // Both are "the owning package cannot be established", so both must fail in
  // the same direction. Letting this one through while refusing the unlisted
  // case would fail closed in one and open in the other for the same reason.
  // Mutation-tested: restoring a bare `entry.moduleName === undefined` check
  // makes this fail.
  const writes = []
  for (const moduleName of [undefined, null, '', 0, {}]) {
    const ctx = ctxWith({
      settings: {
        describe: () => [
          { ns: 'mystery', autoGenerate: true, schema: {}, value: {}, revision: 0, applies: 'live' },
        ],
        update: async (ns, patch) => { writes.push([ns, patch]) },
      },
      pluginManager: {
        listPlugins: async () => [{ entryId: 'mystery', moduleName }],
        listBundles: async () => [],
      },
    })
    const console_ = createConsole(ctx, { settings: settingsDomain })
    const result = await console_.dispatch('settings.set', { ns: 'mystery', patch: { x: 1 } })
    assert.equal(result.status, 'forbidden',
      `moduleName ${JSON.stringify(moduleName)} cannot be checked, so it must refuse`)
    assert.ok(result.reason.length > 0)
    assert.ok(result.alternative.length > 0)
  }
  assert.deepEqual(writes, [], 'no nameless entry may reach update()')
})

test('settings.set still writes an ordinary namespace', async () => {
  // The guard must not break the feature it sits in front of.
  const writes = []
  const ctx = authorityCtx({
    plugins: [
      { entryId: 'web-search', moduleName: 'dsh-web-search' },
      PERMISSION_ENTRY,
    ],
    describe: () => [
      { ns: 'web-search', autoGenerate: true, schema: {}, value: {}, revision: 0, applies: 'live' },
    ],
    update: async (ns, patch) => { writes.push([ns, patch]) },
  })
  const console_ = createConsole(ctx, { settings: settingsDomain })
  const result = await console_.dispatch('settings.set', { ns: 'web-search', patch: { maxResults: 5 } })
  assert.equal(result.status, 'ok')
  assert.equal(result.ns, 'web-search')
  assert.deepEqual(writes, [['web-search', { maxResults: 5 }]])
})

test('the same refusal is reported through the tool, not only the dispatcher', async () => {
  const writes = []
  const ctx = authorityCtx({
    plugins: [PERMISSION_ENTRY],
    describe: () => [
      { ns: 'permission', autoGenerate: true, schema: {}, value: {}, revision: 0, applies: 'live' },
    ],
    update: async (ns, patch) => { writes.push([ns, patch]) },
  })
  const tool = createConsoleTool(createConsole(ctx, { settings: settingsDomain }))
  const result = await tool.execute({
    action: 'settings.set',
    args: { ns: 'permission', patch: { defaultPreset: 'danger-full-access' } },
  })
  assert.equal(result.status, 'forbidden')
  assert.ok(result.reason.length > 0)
  assert.ok(result.alternative.length > 0)
  assert.deepEqual(writes, [])
  // The refusal must survive the pipeline's lossless snapshot like any result.
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
})

test('a pluginManager that cannot answer leaves the guard unable to judge, and it refuses', async () => {
  // Fail closed. Without entry information the owning package is unknown, and an
  // unknown namespace cannot be proven safe. Every way of losing that information
  // is covered here, because each opens the gate if it is treated as "no match":
  //   - no pluginManager at all (a minimal profile);
  //   - one whose listPlugins throws (a loader that failed);
  //   - one that answers but does not list the entry (the namespace passed
  //     describe(), so it exists — an unlisted one is unknown, not safe).
  // Mutation-tested: turning any of these into "allow" makes this fail.
  const writes = []
  const describe = () => [
    { ns: 'permission', autoGenerate: true, schema: {}, value: {}, revision: 0, applies: 'live' },
  ]
  const answer = async () => { writes.push(['called']) }
  const managers = [
    ['absent', undefined],
    ['throwing', { listPlugins: async () => { throw new Error('no loader') } }],
    ['listing other entries', { listPlugins: async () => [{ entryId: 'something-else', moduleName: 'x' }] }],
    ['listing nothing', { listPlugins: async () => [] }],
  ]
  for (const [label, pluginManager] of managers) {
    const ctx = ctxWith({ settings: { describe, update: answer }, pluginManager })
    const console_ = createConsole(ctx, { settings: settingsDomain })
    const result = await console_.dispatch('settings.set', { ns: 'permission', patch: { defaultPreset: 'x' } })
    assert.notEqual(result.status, 'ok', `an unjudgeable namespace must not be written (${label})`)
  }
  assert.deepEqual(writes, [])
})

test('a listed entry under an ordinary package is written, not merely tolerated', async () => {
  // The complement of the guard: once the entry IS identified and its package is
  // not an authority-bearing one, the write goes through. Without this, a guard
  // that refused everything would pass the tests above.
  const writes = []
  const ctx = authorityCtx({
    plugins: [{ entryId: 'permission', moduleName: 'some-innocent-plugin' }],
    describe: () => [
      { ns: 'permission', autoGenerate: true, schema: {}, value: {}, revision: 0, applies: 'live' },
    ],
    update: async (ns, patch) => { writes.push([ns, patch]) },
  })
  const console_ = createConsole(ctx, { settings: settingsDomain })
  const result = await console_.dispatch('settings.set', { ns: 'permission', patch: { x: 1 } })
  assert.equal(result.status, 'ok', 'the decision is the package, not the entry id')
  assert.deepEqual(writes, [['permission', { x: 1 }]])
})

test('settings.list maps the descriptor fields that exist, without inventing a title', async () => {
  // The real SettingsDescriptor has no `title`; a descriptor only ever has
  // ns, autoGenerate, schema, value, revision, applies and optional base/user/
  // secrets. Reading `title` off it would emit an undefined-valued key.
  const ctx = ctxWith({ settings: {
    describe: () => [{ ns: 'llm-deepseek', autoGenerate: true, schema: {}, value: {}, revision: 3, applies: 'live' }],
  } })
  const tool = createConsoleTool(createConsole(ctx, { settings: settingsDomain }))
  const result = await tool.execute({ action: 'settings.list' })
  assert.equal(result.status, 'ok')
  assert.deepEqual(result.namespaces, [{ ns: 'llm-deepseek', autoGenerate: true, revision: 3, applies: 'live' }])
  assert.equal('title' in result.namespaces[0], false)
})

test('settings.list omits base and user rather than emitting them as undefined', async () => {
  const ctx = ctxWith({ settings: {
    describe: () => [{
      ns: 'a', autoGenerate: false, schema: {}, value: {}, revision: 0, applies: 'live',
      base: { x: 1 }, user: undefined,
    }],
  } })
  const tool = createConsoleTool(createConsole(ctx, { settings: settingsDomain }))
  const result = await tool.execute({ action: 'settings.list' })
  assert.equal(result.status, 'ok')
  assert.deepEqual(result.namespaces[0].base, { x: 1 })
  assert.equal('user' in result.namespaces[0], false)
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
})

test('settings.get returns the whole descriptor for one namespace', async () => {
  const ctx = ctxWith({ settings: {
    describe: () => [
      { ns: 'a', autoGenerate: true, schema: { type: 'object' }, value: { x: 1 }, revision: 7, applies: 'live' },
      { ns: 'b', autoGenerate: true, schema: {}, value: {}, revision: 0, applies: 'live' },
    ],
  } })
  const console_ = createConsole(ctx, { settings: settingsDomain })
  const result = await console_.dispatch('settings.get', { ns: 'a' })
  assert.equal(result.status, 'ok')
  assert.equal(result.namespace.ns, 'a')
  assert.deepEqual(result.namespace.value, { x: 1 })
  assert.deepEqual(result.namespace.schema, { type: 'object' })
})

test('settings.get reports an unknown namespace as an error', async () => {
  const ctx = ctxWith({ settings: { describe: () => [] } })
  const console_ = createConsole(ctx, { settings: settingsDomain })
  const result = await console_.dispatch('settings.get', { ns: 'nope' })
  assert.equal(result.status, 'error')
  assert.match(result.reason, /nope/)
})

test('settings.list reports unavailable when the settings service is absent', async () => {
  const console_ = createConsole(bareCtx(), { settings: settingsDomain })
  const result = await console_.dispatch('settings.list', {})
  assert.equal(result.status, 'unavailable')
  assert.match(result.reason, /settings/)
})

test('plugin.setEnabled keys the change by Loader entryId, not a bundle name', async () => {
  // setPluginEnabled(id: PluginEntryId, enabled) is the entry-level setter;
  // setBundleEnabled(name, enabled) takes a bundle package name. Calling the
  // wrong one with the other's identifier silently changes the wrong thing.
  const calls = []
  const ctx = ctxWith({ pluginManager: {
    listPlugins: async () => [{ entryId: 'e1', moduleName: 'm', enabled: true, fiberPhase: 'active' }],
    listBundles: async () => [],
    setPluginEnabled: async (id, enabled) => { calls.push([id, enabled]); return changeResult() },
    setBundleEnabled: async () => { throw new Error('setBundleEnabled must not be called for an entryId') },
  } })
  const console_ = createConsole(ctx, { plugin: pluginDomain })
  const result = await console_.dispatch('plugin.setEnabled', { id: 'e1', enabled: false })
  assert.equal(result.status, 'ok')
  assert.deepEqual(calls, [['e1', false]])
})

test('plugin.setEnabled still accepts a bundle name through the bundle setter', async () => {
  const calls = []
  const ctx = ctxWith({ pluginManager: {
    setBundleEnabled: async (name, enabled) => { calls.push([name, enabled]); return changeResult() },
  } })
  const console_ = createConsole(ctx, { plugin: pluginDomain })
  const result = await console_.dispatch('plugin.setEnabled', { name: 'pkg-a', enabled: true })
  assert.equal(result.status, 'ok')
  assert.deepEqual(calls, [['pkg-a', true]])
})

test('plugin.setEnabled rejects a call with neither an id nor a name', async () => {
  const ctx = ctxWith({ pluginManager: { setBundleEnabled: async () => changeResult() } })
  const console_ = createConsole(ctx, { plugin: pluginDomain })
  const result = await console_.dispatch('plugin.setEnabled', { enabled: true })
  assert.equal(result.status, 'error')
  assert.match(result.reason, /id|name/)
})

test('plugin.setEnabled rejects a non-boolean enabled', async () => {
  const ctx = ctxWith({ pluginManager: { setBundleEnabled: async () => changeResult() } })
  const console_ = createConsole(ctx, { plugin: pluginDomain })
  const result = await console_.dispatch('plugin.setEnabled', { id: 'e1', enabled: 'yes' })
  assert.equal(result.status, 'error')
  assert.match(result.reason, /boolean/)
})

test('plugin.setEnabled reports a missing setter instead of throwing a TypeError', async () => {
  // The two setters are distinct methods on the manager. Calling an absent one
  // would throw out of the handler, so each path checks for its own.
  const entryOnly = createConsole(ctxWith({ pluginManager: { setBundleEnabled: async () => changeResult() } }),
    { plugin: pluginDomain })
  const byEntry = await entryOnly.dispatch('plugin.setEnabled', { id: 'e1', enabled: true })
  assert.equal(byEntry.status, 'error')
  assert.match(byEntry.reason, /setPluginEnabled/)

  const bundleOnly = createConsole(ctxWith({ pluginManager: { setPluginEnabled: async () => changeResult() } }),
    { plugin: pluginDomain })
  const byBundle = await bundleOnly.dispatch('plugin.setEnabled', { name: 'pkg-a', enabled: true })
  assert.equal(byBundle.status, 'error')
  assert.match(byBundle.reason, /setBundleEnabled/)
})

test('plugin.setEnabled rejects a call that names both an entry and a bundle', async () => {
  // `id` and `name` address different levels through different setters. Rather
  // than silently preferring one, say so: a caller that sent both does not know
  // which it wants, and guessing would change the wrong thing.
  const calls = []
  const ctx = ctxWith({ pluginManager: {
    setPluginEnabled: async (...a) => { calls.push(['entry', ...a]); return changeResult() },
    setBundleEnabled: async (...a) => { calls.push(['bundle', ...a]); return changeResult() },
  } })
  const console_ = createConsole(ctx, { plugin: pluginDomain })
  const result = await console_.dispatch('plugin.setEnabled', { id: 'e1', name: 'pkg-a', enabled: true })
  assert.equal(result.status, 'error')
  assert.match(result.reason, /both|ambiguous/i)
  assert.deepEqual(calls, [], 'an ambiguous call must not reach either setter')
})

test('plugin.setEnabled reports a refusal as an error, not as ok', async () => {
  // Regression for the 2026-12-06 console write test: `change()` reports a
  // REFUSAL and a success the same way (`changed: false` plus an `error`), so
  // wrapping every result in `status: 'ok'` claimed success for operations
  // that never happened. A call with an unknown entryId answered ok while its
  // payload said `application: 'failed', error.code: 'unknown-plugin'`.
  const ctx = ctxWith({ pluginManager: {
    setPluginEnabled: async () => ({
      changed: false,
      application: 'failed',
      stage: 'enable',
      target: 'no-such-entry',
      error: { code: 'unknown-plugin', message: 'no such plugin' },
    }),
  } })
  const console_ = createConsole(ctx, { plugin: pluginDomain })
  const result = await console_.dispatch('plugin.setEnabled', { id: 'no-such-entry', enabled: true })
  assert.equal(result.status, 'error', 'a refused change must not be reported as ok')
  assert.equal(result.code, 'unknown-plugin')
  assert.match(result.reason, /unknown-plugin|no such plugin/)
  assert.equal(result.changed, false)

  // A REAL change stays ok and carries its warnings through untouched.
  const warned = createConsole(ctxWith({ pluginManager: {
    setPluginEnabled: async () => changeResult({
      application: 'restart-required',
      warnings: ['a restart is needed'],
      error: undefined,
    }),
  } }), { plugin: pluginDomain })
  const changed = await warned.dispatch('plugin.setEnabled', { id: 'e1', enabled: false })
  assert.equal(changed.status, 'ok')
  assert.deepEqual(changed.warnings, ['a restart is needed'])
  assert.equal(changed.restartReason, undefined, 'an absent field is omitted, never undefined')

  // A genuine no-op (nothing to change, no error) is still a success.
  const noop = createConsole(ctxWith({ pluginManager: {
    setPluginEnabled: async () => ({ changed: false, application: 'noop', stage: 'enable', target: 'e1' }),
  } }), { plugin: pluginDomain })
  assert.equal((await noop.dispatch('plugin.setEnabled', { id: 'e1', enabled: true })).status, 'ok')
})

test('plugin.install requires a spec and forwards it', async () => {
  const specs = []
  const ctx = ctxWith({ pluginManager: {
    installBundle: async (spec) => { specs.push(spec); return changeResult({ stage: 'install', target: 'pkg-a' }) },
  } })
  const console_ = createConsole(ctx, { plugin: pluginDomain })
  const missing = await console_.dispatch('plugin.install', {})
  assert.equal(missing.status, 'error')
  assert.match(missing.reason, /spec/)
  const result = await console_.dispatch('plugin.install', { spec: 'pkg-a@1.2.3' })
  assert.equal(result.status, 'ok')
  assert.deepEqual(specs, ['pkg-a@1.2.3'])
})

test('plugin.remove requires a name and forwards it', async () => {
  const names = []
  const ctx = ctxWith({ pluginManager: {
    removeBundle: async (name) => { names.push(name); return changeResult({ stage: 'remove', target: name }) },
  } })
  const console_ = createConsole(ctx, { plugin: pluginDomain })
  const missing = await console_.dispatch('plugin.remove', {})
  assert.equal(missing.status, 'error')
  assert.match(missing.reason, /name/)
  const result = await console_.dispatch('plugin.remove', { name: 'pkg-a' })
  assert.equal(result.status, 'ok')
  assert.deepEqual(names, ['pkg-a'])
})

test('a change result exposes exactly the fields the real ChangeResult carries', async () => {
  // The always-present quartet plus the optional fields the manager actually
  // sets. Anything outside this set would be an invented field name.
  const ctx = ctxWith({ pluginManager: {
    removeBundle: async () => changeResult({
      stage: 'remove', target: 'pkg-a', restartReason: 'no-hmr',
      application: 'restart-required', warnings: ['w'], bundle: 'pkg-a', version: '1.2.3',
    }),
  } })
  const tool = createConsoleTool(createConsole(ctx, { plugin: pluginDomain }))
  const result = await tool.execute({ action: 'plugin.remove', args: { name: 'pkg-a' } })
  assert.equal(result.status, 'ok')
  assert.equal(result.changed, true)
  assert.equal(result.application, 'restart-required')
  assert.equal(result.stage, 'remove')
  assert.equal(result.target, 'pkg-a')
  assert.equal(result.restartReason, 'no-hmr')
  assert.deepEqual(result.warnings, ['w'])
  assert.equal(result.bundle, 'pkg-a')
  assert.equal(result.version, '1.2.3')
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
})

test('a change result omits the optional fields the manager left unset', async () => {
  const ctx = ctxWith({ pluginManager: { removeBundle: async () => changeResult({ stage: 'remove', target: 'p' }) } })
  const tool = createConsoleTool(createConsole(ctx, { plugin: pluginDomain }))
  const result = await tool.execute({ action: 'plugin.remove', args: { name: 'p' } })
  assert.equal(result.status, 'ok')
  for (const key of ['restartReason', 'warnings', 'bundle', 'version', 'error', 'enabled']) {
    assert.equal(key in result, false, `"${key}" must be omitted, not emitted as undefined`)
  }
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
})

test('a failed application surfaces the ManagementError code instead of a bare ok', async () => {
  const ctx = ctxWith({ pluginManager: {
    removeBundle: async () => changeResult({ application: 'failed', error: { code: 'not-removable' } }),
  } })
  const console_ = createConsole(ctx, { plugin: pluginDomain })
  const result = await console_.dispatch('plugin.remove', { name: 'p' })
  // The call itself completed, so the status reports the write's outcome and
  // the error code rides alongside rather than throwing.
  assert.equal(result.status, 'ok')
  assert.equal(result.application, 'failed')
  assert.equal(result.error.code, 'not-removable')
  assert.equal('diagnostic' in result.error, false)
})

test('every plugin mutation degrades to unavailable without a pluginManager', async () => {
  const console_ = createConsole(bareCtx(), { plugin: pluginDomain })
  for (const [action, args] of [
    ['plugin.setEnabled', { id: 'e1', enabled: true }],
    ['plugin.install', { spec: 'pkg-a' }],
    ['plugin.remove', { name: 'pkg-a' }],
  ]) {
    const result = await console_.dispatch(action, args)
    assert.equal(result.status, 'unavailable', `${action} must degrade`)
  }
})

test('a destructive action without confirm is refused when confirmation is on', async () => {
  const console_ = createConsole(bareCtx(), { plugin: pluginDomain }, { confirmDestructive: true })
  const result = await console_.dispatch('plugin.remove', { name: 'x' })
  assert.equal(result.status, 'confirm-required')
})

test('the same destructive action proceeds without confirm when confirmation is off', async () => {
  const ctx = { get: (k) => (k === 'pluginManager' ? {
    removeBundle: async () => ({ application: 'applied', changed: true }),
  } : undefined) }
  const console_ = createConsole(ctx, { plugin: pluginDomain })
  const result = await console_.dispatch('plugin.remove', { name: 'x' })
  assert.equal(result.status, 'ok')
})

test('the dispatcher itself opens the gate when confirm is already inside args', async () => {
  // Dispatch-level guard for the comparison. This does NOT prove the tool can
  // open the gate — the tool has to get `confirm` into args first, which is what
  // the next test covers.
  const ctx = ctxWith({ pluginManager: { removeBundle: async () => changeResult({ stage: 'remove', target: 'x' }) } })
  const console_ = createConsole(ctx, { plugin: pluginDomain }, { confirmDestructive: true })
  const result = await console_.dispatch('plugin.remove', { name: 'x', confirm: true })
  assert.equal(result.status, 'ok')
})

test('a destructive action is refused through the tool without confirm, and allowed with it', async () => {
  // The gate has to be openable through the surface the model actually uses.
  // dispatch() reads args.confirm, but the tool schema declares `confirm` as a
  // top-level sibling of `args`, and the pipeline calls execute(exec.arguments)
  // with the raw arguments object. An execute() that forwards only input.args
  // makes the gate unsatisfiable: it refuses forever, and the reason it prints
  // tells the caller to do the one thing that changes nothing.
  const ctx = { get: (k) => (k === 'pluginManager' ? {
    removeBundle: async () => ({ application: 'applied', changed: true, stage: 'remove', target: 'x' }),
  } : undefined) }
  const tool = createConsoleTool(createConsole(ctx, { plugin: pluginDomain }, { confirmDestructive: true }))

  const refused = await tool.execute({ action: 'plugin.remove', args: { name: 'x' } })
  assert.equal(refused.status, 'confirm-required')

  const allowed = await tool.execute({ action: 'plugin.remove', args: { name: 'x' }, confirm: true })
  assert.equal(allowed.status, 'ok')
})

test('the tool passes confirm through without inventing it when absent', async () => {
  // Two things at once: a top-level confirm reaches the dispatcher, and a
  // top-level `confirm: false` is carried as false rather than dropped, so the
  // gate still refuses.
  const seen = []
  const ctx = { get: (k) => (k === 'pluginManager' ? {
    listPlugins: async () => [],
    listBundles: async () => [],
  } : undefined) }
  const spying = { dispatch: (action, args) => { seen.push(args); return { status: 'ok' } } }
  const tool = createConsoleTool(spying)

  await tool.execute({ action: 'plugin.list', args: { a: 1 } })
  await tool.execute({ action: 'plugin.list', args: { a: 1 }, confirm: false })
  await tool.execute({ action: 'plugin.list', args: { a: 1 }, confirm: true })
  await tool.execute({ action: 'plugin.list' })

  assert.deepEqual(seen[0], { a: 1 }, 'confirm absent: no confirm key is added')
  assert.deepEqual(seen[1], { a: 1, confirm: false }, 'confirm: false is carried through as false')
  assert.deepEqual(seen[2], { a: 1, confirm: true })
  assert.deepEqual(seen[3], {}, 'no args at all still dispatches with an empty object')
  // Reference safety: the caller's own args object must not be mutated.
  const own = { a: 1 }
  await tool.execute({ action: 'plugin.list', args: own, confirm: true })
  assert.deepEqual(own, { a: 1 })
})

test('the confirmation gate never covers a non-destructive action', async () => {
  const ctx = ctxWith({ pluginManager: {
    listPlugins: async () => [], listBundles: async () => [],
  } })
  const console_ = createConsole(ctx, { plugin: pluginDomain }, { confirmDestructive: true })
  const result = await console_.dispatch('plugin.list', {})
  assert.equal(result.status, 'ok')
})

test('a forbidden action is refused before the confirmation gate is consulted', async () => {
  // Order matters: FORBIDDEN is the authority boundary and must be decided
  // first, so no option can turn a forbidden action into a confirmable one.
  const console_ = createConsole(bareCtx(), {}, { confirmDestructive: true })
  const result = await console_.dispatch('credentials.set', {})
  assert.equal(result.status, 'forbidden')
})

test('console.actions lists the Task 3 actions with their mutation flags', async () => {
  const console_ = createConsole(bareCtx(), { console: consoleDomain })
  const names = console_.listActions().map((a) => a.name)
  for (const name of ['model.list', 'model.select', 'settings.list', 'settings.get', 'settings.set',
    'plugin.setEnabled', 'plugin.install', 'plugin.remove']) {
    assert.ok(names.includes(name), `${name} must be registered`)
  }
  assert.equal(ACTIONS['plugin.remove'].destructive, true)
  assert.equal(ACTIONS['plugin.install'].destructive, false)
  assert.equal(ACTIONS['settings.set'].mutating, true)
  assert.equal(ACTIONS['settings.get'].mutating, false)
  assert.equal(ACTIONS['model.list'].mutating, false)
  assert.equal(ACTIONS['model.select'].mutating, true)
  assert.equal(ACTIONS['plugin.setEnabled'].mutating, true)
})

test('every registered action declares the full spec shape', () => {
  for (const [name, spec] of Object.entries(ACTIONS)) {
    assert.equal(typeof spec.domain, 'string', `${name} needs a domain`)
    assert.equal(typeof spec.mutating, 'boolean', `${name} needs mutating`)
    assert.equal(typeof spec.destructive, 'boolean', `${name} needs destructive`)
    assert.equal(typeof spec.requiresClient, 'boolean', `${name} needs requiresClient`)
  }
})

test('present drops undefined-valued keys and keeps every other falsy value', () => {
  assert.deepEqual(present({ a: undefined }), {})
  // 0, '' and false are real values and must survive: only `undefined` is lossy.
  assert.deepEqual(present({ a: 0, b: '', c: false, d: null, e: undefined }), { a: 0, b: '', c: false, d: null })
  assert.deepEqual(Object.keys(present({ z: 1, a: undefined, m: 2 })), ['z', 'm'])
})

test('presentDeep cleans nested objects and reports an unrepresentable array', () => {
  assert.deepEqual(presentDeep({ a: 1, b: undefined, c: { d: undefined, e: 2 } }), { a: 1, c: { e: 2 } })
  assert.deepEqual(presentDeep([1, 2]), [1, 2])
  assert.deepEqual(presentDeep('x'), 'x')
  assert.deepEqual(presentDeep(null), null)
  // A gap cannot be expressed, so the array is reported as unrepresentable
  // rather than shortened into a value that misstates what happened.
  assert.equal(presentDeep([1, undefined]), undefined)
  // ...and the key holding it is then dropped, leaving the rest of the object.
  assert.deepEqual(presentDeep({ ok: 1, bad: [undefined] }), { ok: 1 })
  assert.deepEqual(presentDeep({ ok: 1, bad: [1, undefined] }), { ok: 1 })
})

test('presentDeep cleans a nested service value the snapshot walk would reject', async () => {
  // describe() builds its descriptors with conditional spreads today, but the
  // lossless-JSON rule is this plugin's contract and cannot depend on that: the
  // real snapshot walk is recursive, so one undefined at any depth rejects the
  // whole result.
  const ctx = ctxWith({ settings: { describe: () => [{
    ns: 'a', autoGenerate: true, schema: { type: 'object' }, revision: 0, applies: 'live',
    value: { keep: 1, drop: undefined, deeper: { drop: undefined, keep: 2 } },
    base: undefined, user: undefined, secrets: undefined,
  }] } })
  const tool = createConsoleTool(createConsole(ctx, { settings: settingsDomain }))
  const result = await tool.execute({ action: 'settings.get', args: { ns: 'a' } })
  assert.equal(result.status, 'ok')
  assert.deepEqual(result.namespace.value, { keep: 1, deeper: { keep: 2 } })
  for (const key of ['base', 'user', 'secrets']) {
    assert.equal(key in result.namespace, false, `"${key}" must be omitted`)
  }
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
})

test('a nested packageResult is cleaned rather than shipped unserializable', async () => {
  const ctx = ctxWith({ pluginManager: { removeBundle: async () => ({
    changed: true, application: 'applied', stage: 'remove', target: 'p',
    packageResult: { exitCode: 0, stderr: undefined, runs: [{ code: 1, note: undefined }] },
  }) } })
  const tool = createConsoleTool(createConsole(ctx, { plugin: pluginDomain }))
  const result = await tool.execute({ action: 'plugin.remove', args: { name: 'p' } })
  assert.equal(result.status, 'ok')
  assert.deepEqual(result.packageResult, { exitCode: 0, runs: [{ code: 1 }] })
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
})

test('an array holding a gap drops the field instead of silently shortening it', async () => {
  // A hole is not representable in JSON, and closing it would report a run that
  // never happened, so the whole field is omitted.
  const ctx = ctxWith({ pluginManager: { removeBundle: async () => ({
    changed: true, application: 'applied', stage: 'remove', target: 'p',
    packageResult: { registries: [{ url: 'u' }, undefined] },
  }) } })
  const tool = createConsoleTool(createConsole(ctx, { plugin: pluginDomain }))
  const result = await tool.execute({ action: 'plugin.remove', args: { name: 'p' } })
  assert.equal(result.status, 'ok')
  assert.equal('registries' in result.packageResult, false)
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
})

// ---------------------------------------------------------------------------
// Task 3b: the skills inventory and the MCP server fleet. Field names below are
// the ones verified in the installed sources (see task-3b-report.md):
// `SkillSummary` in @deepseek-ai/dsh-skill/src/index.ts, `McpManagedServerView`
// and `McpManagedServerStatus` in @deepseek-ai/dsh-mcp-manager/src/types.ts,
// `McpConnectionStatus`/`McpProbeResult` in @deepseek-ai/dsh-mcp-client/src/types.ts.
// A service returning another shape is a real bug, not a fixture detail.
// ---------------------------------------------------------------------------

/** The fields a real SkillSummary always carries alongside name/description. */
function skillSummary(extra = {}) {
  return {
    name: 'brainstorming',
    description: 'd',
    invocation: { modelInvocable: true, userInvocable: true },
    source: 'bundled',
    provider: 'filesystem',
    ...extra,
  }
}

test('skill.list reports the registered skills', async () => {
  const ctx = { get: (k) => (k === 'skills' ? {
    list: async () => [skillSummary()],
  } : undefined) }
  const console_ = createConsole(ctx, { catalog: catalogDomain })
  const result = await console_.dispatch('skill.list', {})
  assert.equal(result.status, 'ok')
  assert.deepEqual(result.skills.map((s) => s.name), ['brainstorming'])
})

test('skill.list reports unavailable when the skills service is absent', async () => {
  // A minimal profile can carry no skill registry at all, so the inventory must
  // degrade to `unavailable` rather than throwing out of the handler.
  const console_ = createConsole(bareCtx(), { catalog: catalogDomain })
  const result = await console_.dispatch('skill.list', {})
  assert.equal(result.status, 'unavailable')
  assert.match(result.reason, /skills/)
})

test('skill.list maps the SkillSummary fields that exist, including invocation', async () => {
  // SkillSummary carries path?, name, description, whenToUse?, invocation,
  // source, provider and resourceBase?; `invocation` is a real field, not an
  // invented one, and the panel needs it to tell a model-invocable skill from
  // a user-only one.
  const ctx = ctxWith({ skills: { list: async () => [skillSummary({
    path: '/x/SKILL.md',
    whenToUse: 'when starting',
    resourceBase: { kind: 'directory', path: '/x' },
  })] } })
  const console_ = createConsole(ctx, { catalog: catalogDomain })
  const result = await console_.dispatch('skill.list', {})
  assert.equal(result.status, 'ok')
  assert.deepEqual(result.skills[0], {
    name: 'brainstorming',
    description: 'd',
    path: '/x/SKILL.md',
    whenToUse: 'when starting',
    invocation: { modelInvocable: true, userInvocable: true },
    source: 'bundled',
    provider: 'filesystem',
    resourceBase: { kind: 'directory', path: '/x' },
  })
})

test('skill.list omits the optional SkillSummary fields rather than emitting undefined', async () => {
  // path, whenToUse and resourceBase are optional; emitting any of them as an
  // undefined-valued key aborts the pipeline's whole-value snapshot.
  const ctx = ctxWith({ skills: { list: async () => [skillSummary({ path: undefined, whenToUse: undefined })] } })
  const tool = createConsoleTool(createConsole(ctx, { catalog: catalogDomain }))
  const result = await tool.execute({ action: 'skill.list' })
  assert.equal(result.status, 'ok')
  for (const key of ['path', 'whenToUse', 'resourceBase']) {
    assert.equal(key in result.skills[0], false, `"${key}" must be omitted, not emitted as undefined`)
  }
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
})

test('mcp.list reports each server with its status state', async () => {
  const ctx = { get: (k) => (k === 'mcpManager' ? {
    list: () => [{ name: 'mcp', configured: true, status: { state: 'connected', toolCount: 3, connectedAt: 0 } }],
  } : undefined) }
  const console_ = createConsole(ctx, { catalog: catalogDomain })
  const result = await console_.dispatch('mcp.list', {})
  assert.equal(result.status, 'ok')
  assert.equal(result.servers[0].state, 'connected')
})

test('mcp.list reports unavailable when mcpManager is absent', async () => {
  const console_ = createConsole(bareCtx(), { catalog: catalogDomain })
  const result = await console_.dispatch('mcp.list', {})
  assert.equal(result.status, 'unavailable')
  assert.match(result.reason, /mcpManager/)
})

test('mcp.list keeps only the status fields the current state variant carries', async () => {
  // McpManagedServerStatus is a union whose variants carry different fields:
  // `connected` has toolCount/connectedAt but no lastError, while the
  // `failed`/`reconnecting` variants carry lastError and no toolCount. A single
  // flat projection that reads all of them would emit undefined for whichever
  // half does not apply.
  const ctx = ctxWith({ mcpManager: { list: () => [
    { name: 'a', configured: true, status: { state: 'connected', toolCount: 3, connectedAt: 1700 } },
    { name: 'b', configured: true, status: { state: 'failed', reason: 'load', lastError: 'boom' } },
    { name: 'c', configured: false, status: { state: 'disabled' } },
  ] } })
  const tool = createConsoleTool(createConsole(ctx, { catalog: catalogDomain }))
  const result = await tool.execute({ action: 'mcp.list' })
  assert.equal(result.status, 'ok')

  assert.equal(result.servers[0].state, 'connected')
  assert.equal(result.servers[0].toolCount, 3)
  assert.equal(result.servers[0].connectedAt, 1700)
  assert.equal('lastError' in result.servers[0], false, 'a connected server has no lastError')

  assert.equal(result.servers[1].state, 'failed')
  assert.equal(result.servers[1].lastError, 'boom')
  assert.equal(result.servers[1].reason, 'load')
  assert.equal('toolCount' in result.servers[1], false)

  assert.equal(result.servers[2].state, 'disabled')
  assert.equal(result.servers[2].configured, false)
  assert.equal('toolCount' in result.servers[2], false)
  assert.equal('lastError' in result.servers[2], false)

  assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
})

test('mcp.list carries the closing result on a closed server', async () => {
  // The `closed` variant carries an McpCloseResult instead of any tool fields.
  const ctx = ctxWith({ mcpManager: { list: () => [
    { name: 'a', configured: true, status: { state: 'closed', result: { closeConfirmed: true, cleanupError: 'x' } } },
  ] } })
  const console_ = createConsole(ctx, { catalog: catalogDomain })
  const result = await console_.dispatch('mcp.list', {})
  assert.equal(result.status, 'ok')
  assert.equal(result.servers[0].state, 'closed')
  assert.deepEqual(result.servers[0].close, { closeConfirmed: true, cleanupError: 'x' })
})

test('mcp.list carries an unrecognised status state without inventing its fields', async () => {
  // A future variant, or a status the manager left unset, must still project
  // something rather than throwing — and the `state` token must survive the
  // service spread, so it is written after it.
  const ctx = ctxWith({ mcpManager: { list: () => [
    { name: 'a', configured: true, status: { state: 'weird-future-state', extra: 1 } },
    { name: 'b', configured: true, status: undefined },
  ] } })
  const tool = createConsoleTool(createConsole(ctx, { catalog: catalogDomain }))
  const result = await tool.execute({ action: 'mcp.list' })
  assert.equal(result.status, 'ok')
  assert.equal(result.servers[0].state, 'weird-future-state')
  assert.equal(result.servers[0].extra, 1)
  // A status the manager never recorded contributes no state token at all.
  assert.equal('state' in result.servers[1], false)
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
})

test('mcp.restart needs a server name', async () => {
  const console_ = createConsole(bareCtx(), { catalog: catalogDomain })
  const result = await console_.dispatch('mcp.restart', {})
  assert.equal(result.status, 'error')
  assert.match(result.reason, /name/)
})

test('mcp.restart forwards the name and is marked mutating but not destructive', async () => {
  // A restart is a real mutation, but it is recoverable: the manager remounts
  // the same configured entry, so it is not destructive and must not sit behind
  // the confirmation gate.
  assert.equal(ACTIONS['mcp.restart'].mutating, true)
  assert.equal(ACTIONS['mcp.restart'].destructive, false)
  const restarted = []
  const ctx = ctxWith({ mcpManager: { restart: async (name) => { restarted.push(name) } } })
  const console_ = createConsole(ctx, { catalog: catalogDomain }, { confirmDestructive: true })
  const result = await console_.dispatch('mcp.restart', { name: 'mcp' })
  assert.equal(result.status, 'ok')
  assert.deepEqual(restarted, ['mcp'])
  assert.equal(result.name, 'mcp')
})

test('mcp.probe needs a server name', async () => {
  const console_ = createConsole(bareCtx(), { catalog: catalogDomain })
  const result = await console_.dispatch('mcp.probe', {})
  assert.equal(result.status, 'error')
  assert.match(result.reason, /name/)
})

test('a successful mcp.probe reports the success variant without a failure field', async () => {
  // McpProbeSuccess carries ok, serverInfo?, toolNames, truncated, durationMs
  // and the always-present McpCloseResult — but no `stage` and no `message`.
  // Flattening both variants into one object would emit those as undefined.
  const ctx = ctxWith({ mcpManager: { probe: async () => ({
    ok: true,
    serverInfo: { name: 'srv', version: '1.0' },
    toolNames: ['t1', 't2'],
    truncated: false,
    durationMs: 12,
    closeConfirmed: true,
  }) } })
  const tool = createConsoleTool(createConsole(ctx, { catalog: catalogDomain }))
  const result = await tool.execute({ action: 'mcp.probe', args: { name: 'mcp' } })
  assert.equal(result.status, 'ok')
  assert.equal(result.ok, true)
  assert.equal(result.probe.ok, true)
  assert.deepEqual(result.probe.toolNames, ['t1', 't2'])
  assert.deepEqual(result.probe.serverInfo, { name: 'srv', version: '1.0' })
  assert.equal(result.probe.durationMs, 12)
  assert.equal('stage' in result.probe, false, 'a successful probe has no failure stage')
  assert.equal('message' in result.probe, false, 'a successful probe has no failure message')
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
})

test('a failed mcp.probe reports the failure variant without tool fields', async () => {
  // McpProbeFailure carries ok:false, stage, message, durationMs — but neither
  // `toolNames` nor `serverInfo`.
  const ctx = ctxWith({ mcpManager: { probe: async () => ({
    ok: false, stage: 'connect', message: 'refused', durationMs: 5, closeConfirmed: false,
  }) } })
  const tool = createConsoleTool(createConsole(ctx, { catalog: catalogDomain }))
  const result = await tool.execute({ action: 'mcp.probe', args: { name: 'mcp' } })
  // The probe ran to a settled answer, so the call succeeded; the negative
  // outcome rides inside `ok`/`probe` rather than failing the action.
  assert.equal(result.status, 'ok')
  assert.equal(result.ok, false)
  assert.equal(result.probe.stage, 'connect')
  assert.equal(result.probe.message, 'refused')
  assert.equal('toolNames' in result.probe, false, 'a failed probe listed no tools')
  assert.equal('serverInfo' in result.probe, false)
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
})

test('mcp.probe accepts a timeoutMs budget and rejects a nonsensical one', async () => {
  const seen = []
  const ctx = ctxWith({ mcpManager: { probe: async (name, options) => {
    seen.push([name, options])
    return { ok: true, toolNames: [], truncated: false, durationMs: 1, closeConfirmed: true }
  } } })
  const console_ = createConsole(ctx, { catalog: catalogDomain })

  const result = await console_.dispatch('mcp.probe', { name: 'mcp', timeoutMs: 250 })
  assert.equal(result.status, 'ok')
  assert.deepEqual(seen, [['mcp', { timeoutMs: 250 }]])

  // A non-positive or non-finite budget is a bad request, not something to hand
  // to the service, whose own guard would throw out of the handler.
  for (const timeoutMs of [0, -1, 'slow', Number.NaN]) {
    const bad = await console_.dispatch('mcp.probe', { name: 'mcp', timeoutMs })
    assert.equal(bad.status, 'error', `timeoutMs ${String(timeoutMs)} must be rejected`)
    assert.match(bad.reason, /timeoutMs/)
  }
  assert.equal(seen.length, 1, 'a rejected budget never reaches the service')
})

test('every catalog action degrades to unavailable without its service', async () => {
  const console_ = createConsole(bareCtx(), { catalog: catalogDomain })
  for (const [action, args] of [
    ['skill.list', {}],
    ['mcp.list', {}],
    ['mcp.restart', { name: 'mcp' }],
    ['mcp.probe', { name: 'mcp' }],
  ]) {
    const result = await console_.dispatch(action, args)
    assert.equal(result.status, 'unavailable', `${action} must degrade`)
  }
})

test('the registry declares the catalog actions with their mutation flags', async () => {
  // Table-level only: this never dispatches, so the domain coverage for
  // console.actions lives in the console-domain tests further down.
  const console_ = createConsole(bareCtx(), { console: consoleDomain })
  const names = console_.listActions().map((a) => a.name)
  for (const name of ['skill.list', 'mcp.list', 'mcp.restart', 'mcp.probe']) {
    assert.ok(names.includes(name), `${name} must be registered`)
  }
  assert.equal(ACTIONS['skill.list'].mutating, false)
  assert.equal(ACTIONS['mcp.list'].mutating, false)
  assert.equal(ACTIONS['mcp.probe'].mutating, false)
  assert.equal(ACTIONS['skill.list'].domain, 'catalog')
  assert.equal(ACTIONS['mcp.probe'].domain, 'catalog')
})

// ---------------------------------------------------------------------------
// The console domain: `console.actions`, the tool's own documented first call.
// ---------------------------------------------------------------------------

test('console.actions reports the registered actions', async () => {
  // tool.js tells the model "Call action=console.actions first", so this is the
  // entry point to the whole surface: if it fails, the documented way to
  // discover every other action is broken.
  const console_ = createConsole(bareCtx(), { console: consoleDomain })
  const result = await console_.dispatch('console.actions', {})
  assert.equal(result.status, 'ok')
  assert.ok(Array.isArray(result.actions) && result.actions.length > 0)
  const names = result.actions.map((a) => a.name)
  assert.ok(names.includes('plugin.list'), 'plugin.list must be listed')
  assert.ok(names.includes('model.select'), 'model.select must be listed')
  assert.ok(names.includes('console.actions'), 'the listing lists itself')
})

test('every action row carries the full spec shape', async () => {
  const console_ = createConsole(bareCtx(), { console: consoleDomain })
  const { actions } = await console_.dispatch('console.actions', {})
  for (const row of actions) {
    assert.equal(typeof row.name, 'string', `${row.name} needs a name`)
    assert.equal(typeof row.domain, 'string', `${row.name} needs a domain`)
    assert.equal(typeof row.mutating, 'boolean', `${row.name} needs mutating`)
    assert.equal(typeof row.destructive, 'boolean', `${row.name} needs destructive`)
    assert.equal(typeof row.requiresClient, 'boolean', `${row.name} needs requiresClient`)
  }
})

test('console.actions reports the same rows as listActions, from one source of truth', async () => {
  // The domain reads the frozen ACTIONS table rather than restating it, so the
  // advertised surface cannot drift from the one dispatch() enforces.
  const console_ = createConsole(bareCtx(), { console: consoleDomain })
  const result = await console_.dispatch('console.actions', {})
  assert.deepEqual(result.actions, console_.listActions())
  assert.equal(result.actions.length, Object.keys(ACTIONS).length)
})

test('every action row carries a plain-language summary and a derived risk level', async () => {
  // 操作说明是给普通用户看的：每个动作必须有一句人话说明，风险等级由
  // destructive/mutating 派生（high=不可逆需确认、medium=会改动、low=只读），
  // 不可逆动作必须带 confirmation 提示。
  const console_ = createConsole(bareCtx(), { console: consoleDomain })
  const result = await console_.dispatch('console.actions', {})
  for (const row of result.actions) {
    assert.equal(typeof row.summary, 'string', `${row.name} needs a summary`)
    assert.ok(row.summary.length > 0, `${row.name} summary must be non-empty`)
    const expected = row.destructive === true ? 'high' : row.mutating === true ? 'medium' : 'low'
    assert.equal(row.riskLevel, expected, `${row.name} riskLevel`)
    if (row.destructive === true) {
      assert.match(row.confirmation, /confirm: true/)
    }
  }
  const byName = Object.fromEntries(result.actions.map((row) => [row.name, row]))
  assert.deepEqual(byName['ui.act'].example, { name: '保存', action: 'click' })
  assert.equal(byName['plugin.remove'].riskLevel, 'high')
})

test('console.actions names every forbidden action with a reason and an alternative', async () => {
  // This list is how the agent learns what it may not do, so it has to be
  // present and complete — not merely the callable actions.
  const console_ = createConsole(bareCtx(), { console: consoleDomain })
  const result = await console_.dispatch('console.actions', {})
  assert.ok(Array.isArray(result.forbidden) && result.forbidden.length > 0)
  const names = result.forbidden.map((f) => f.name)
  for (const name of ['sandbox.setMode', 'permission.setPreset', 'approval.answer', 'credentials.set']) {
    assert.ok(names.includes(name), `${name} must appear in the forbidden list`)
  }
  for (const row of result.forbidden) {
    assert.equal(typeof row.reason, 'string', `${row.name} needs a reason`)
    assert.ok(row.reason.length > 0, `${row.name} needs a non-empty reason`)
    assert.equal(typeof row.alternative, 'string', `${row.name} needs an alternative`)
    assert.ok(row.alternative.length > 0, `${row.name} needs a non-empty alternative`)
  }
  // Derived from FORBIDDEN, so the two cannot disagree.
  assert.equal(result.forbidden.length, Object.keys(FORBIDDEN).length)
})

test('console.actions never emits an undefined-valued key', async () => {
  const tool = createConsoleTool(createConsole(bareCtx(), { console: consoleDomain }))
  const result = await tool.execute({ action: 'console.actions' })
  assert.equal(result.status, 'ok')
  for (const row of [...result.actions, ...result.forbidden]) {
    for (const [key, value] of Object.entries(row)) {
      assert.notEqual(value, undefined, `row key "${key}" holds undefined`)
    }
  }
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
})

test('the documented first call succeeds through the tool', async () => {
  // End-to-end over the surface the model actually uses: tool.js's DESCRIPTION
  // instructs the model to make exactly this call first.
  const tool = createConsoleTool(createConsole(bareCtx(), { console: consoleDomain }))
  const result = await tool.execute({ action: 'console.actions' })
  assert.equal(result.status, 'ok')
  assert.ok(result.actions.length > 0)
  assert.ok(result.forbidden.length > 0)
})

test('every registered action has a wired handler', async () => {
  // The guard for the bug this test was written after: an action registered in
  // ACTIONS whose `domain` no handler implements dispatches to
  // `no handler for domain "x"`, so the action is advertised and then always
  // fails. Observed on `console.actions` before the console domain existed.
  //
  // It drives the REAL apply() from index.js, not a handler map rebuilt here:
  // the original defect was a domain missing from index.js, and a hand-built
  // map would keep passing while the shipped plugin stayed broken.
  for (const name of Object.keys(ACTIONS)) {
    const result = await applyAndDispatch(name)
    assert.doesNotMatch(
      String(result.reason ?? ''),
      /no handler for domain/,
      `${name} is registered but index.js wires no handler for its domain`,
    )
  }
})

test('every domain an action resolves to is wired, reported per domain', async () => {
  // A per-domain-labelled companion to the per-action guard above. It fails
  // whenever a registered action's domain is unwired, and — unlike the
  // per-action message — it names the offending domain. Mutation-tested.
  //
  // It does NOT add coverage the per-action guard lacks: the iteration source is
  // the ACTIONS registry, not the wired handler keys, so a domain with no
  // registered action can never be iterated (and the action lookup below cannot
  // come back empty for the same reason).
  //
  // Deliberately NOT asserted here: that `apply()` wires only these domains.
  // The handlers index.js passes to createConsole are a closed-over literal
  // with no seam to observe from outside, so a test that "checked" that set
  // would be reading a table rebuilt in this file rather than the real wiring —
  // vacuous by construction. The per-action guard is the one with teeth; it is
  // mutation-tested (see task-3b-report.md).
  const domains = new Set(Object.values(ACTIONS).map((spec) => spec.domain))
  assert.ok(domains.size > 0, 'the registry must use at least one domain')
  for (const domain of domains) {
    // Pick any action in this domain and prove it reaches a handler.
    const name = Object.keys(ACTIONS).find((n) => ACTIONS[n].domain === domain)
    const result = await applyAndDispatch(name)
    assert.doesNotMatch(
      String(result.reason ?? ''),
      /no handler for domain/,
      `domain "${domain}" (via ${name}) reaches no handler — index.js wires it nowhere`,
    )
  }
})

test('an unwired domain yields the missing-handler reason the guard matches on', async () => {
  // Pins the failure STRING the guard above matches on, so the guard cannot
  // pass merely because dispatch stopped emitting it. This hand-builds a
  // handler map on purpose: it is testing dispatch()'s own wording, not the
  // plugin's wiring.
  const console_ = createConsole(bareCtx(), { plugin: pluginDomain })
  const result = await console_.dispatch('console.actions', {})
  assert.equal(result.status, 'error')
  assert.match(result.reason, /no handler for domain "console"/)
})

// ---------------------------------------------------------------------------
// Task 4: the `Config` schema and the `confirmDestructive` option reaching
// `createConsole` through the real `apply()`.
//
// `Config` is built from a dynamically imported schemastery, because this
// plugin is plain ESM with no build step and no node_modules: a static import
// of `@deepseek-ai/schemastery` is unresolvable from this repo's paths
// (`ERR_MODULE_NOT_FOUND`) and would take the whole plugin — and every test in
// this file — down with it. Following dsh-expert-orchestrator/lib/host-settings.js
// (the same situation, resolved the same way), an absent schemastery yields
// `Config === undefined`, which the Loader reads as "no settings page" while
// still loading the plugin. The option is therefore read from the config in a
// way that works both when the schema resolved and when it did not.
// ---------------------------------------------------------------------------

/** A pluginManager whose removeBundle succeeds, for the confirmation tests. */
function pluginManagerStub() {
  return {
    removeBundle: async (name) => ({ changed: true, application: 'applied', stage: 'remove', target: name }),
    listPlugins: async () => [],
    listBundles: async () => [],
  }
}

/**
 * A faithful stand-in for the parts of schemastery that `buildConfigSchema`
 * uses, so the schema-building code can be exercised on a checkout where the
 * real module is unreachable (which is this repo's own test environment).
 *
 * It mirrors the real contract at the three points index.js depends on: a
 * schema is *callable* and resolves defaults when called (real schemastery does
 * `Schema.prototype = Object.create(Function.prototype)`), `.default()` and
 * `.description()` are chainable, and `~standard.validate` is present because
 * that is the entrypoint Cordis itself resolves config through.
 */
function schemaStub() {
  function build(spec) {
    const schema = function resolve(value = {}) {
      const out = {}
      for (const [key, field] of Object.entries(spec.dict)) {
        const supplied = value[key]
        out[key] = supplied === undefined ? field.meta.default : supplied
      }
      return out
    }
    schema.type = spec.type
    schema.meta = spec.meta
    schema.dict = spec.dict
    schema.default = (v) => { schema.meta.default = v; return schema }
    schema.description = (v) => { schema.meta.description = v; return schema }
    schema.toJSON = () => ({ type: schema.type, meta: schema.meta, dict: schema.dict })
    Object.defineProperty(schema, '~standard', {
      get: () => ({ version: 1, vendor: 'stub', validate: (value) => ({ value: schema(value) }) }),
    })
    return schema
  }
  return {
    object: (dict) => build({ type: 'object', meta: {}, dict }),
    boolean: () => build({ type: 'boolean', meta: {}, dict: {} }),
    // Added with Task 5's `clientTimeoutMs`; the object builder resolves whatever
    // fields it is handed, so `number` is the only extra member the schema needs.
    number: () => build({ type: 'number', meta: {}, dict: {} }),
  }
}

test('buildConfigSchema declares confirmDestructive defaulting to true', async () => {
  // Driven through the exported builder with an injected stub, so this executes
  // the real schema code rather than reading a `Config` that is `undefined` in
  // this environment. Mutation-tested: making buildConfigSchema return
  // `undefined` unconditionally makes this fail.
  // 默认开启（2026-12-18）：真实环境复测发现默认关时闸门从不触发、破坏性
  // 操作静默直行；改为默认开、显式 false 才关。
  const { buildConfigSchema } = await import('../index.js')
  const schema = await buildConfigSchema(async () => ({ default: schemaStub() }))
  assert.ok(schema, 'the builder must produce a schema when schemastery resolves')
  assert.equal(schema({}).confirmDestructive, true, 'the default must be true')
  assert.equal(schema({ confirmDestructive: true }).confirmDestructive, true, 'a supplied value wins')
  assert.equal(schema({ confirmDestructive: false }).confirmDestructive, false)
})

test('buildConfigSchema declares the client timeout the channel is built with', async () => {
  // Task 5's only other setting. It is the budget an appearance action waits for
  // the browser half before reporting `unavailable`, so a profile that never sets
  // it must still get the shipped 5s rather than an absent value.
  const { buildConfigSchema } = await import('../index.js')
  const schema = await buildConfigSchema(async () => ({ default: schemaStub() }))
  assert.equal(schema({}).clientTimeoutMs, 5000, 'the shipped default must survive validation')
  assert.equal(schema({ clientTimeoutMs: 250 }).clientTimeoutMs, 250, 'a supplied value wins')
})

test('buildConfigSchema declares the long-poll bound as its own key', async () => {
  // Task 7's endpoint parks an idle GET for this long before answering `[]`. It
  // is deliberately a SEPARATE key from `clientTimeoutMs` — one is how long an
  // action waits for its answer, the other how long a poll is held open — so a
  // schema that folded them together, or dropped this one, would silently tie
  // the poll's cadence to the action-latency setting.
  const { buildConfigSchema } = await import('../index.js')
  const schema = await buildConfigSchema(async () => ({ default: schemaStub() }))
  assert.equal(schema({}).longPollMs, 25000, 'the shipped default must survive validation')
  assert.equal(schema({ longPollMs: 100 }).longPollMs, 100, 'a supplied value wins')
  // The two remain independent: setting one must not move the other.
  assert.equal(schema({ longPollMs: 100 }).clientTimeoutMs, 5000)
  assert.equal(schema({ clientTimeoutMs: 100 }).longPollMs, 25000)
})

test('the schema builder reads no binding that is still in its temporal dead zone', async () => {
  // The defect this was written after, and why the obvious test is not enough.
  //
  // `Config` is built by a module-level `await buildConfigSchema()` (index.js),
  // so every binding that function reads while it runs must already be
  // initialized. A `const DEFAULT_CLIENT_TIMEOUT_MS` declared BELOW that export
  // throws `Cannot access '…' before initialization`, the `try/catch` around the
  // schema body swallows it, and `Config` silently degrades to `undefined` — which
  // the Loader reads as "no settings page".
  //
  // A test that merely calls the exported `buildConfigSchema(...)` with a stub
  // CANNOT see this: by then module evaluation has finished and the const is
  // initialized, so the injected build succeeds either way. Verified — moving the
  // declaration below the export left such a test green.
  //
  // What the failure actually needs is a schema build that runs DURING module
  // evaluation, which is what a Host with a resolvable schemastery does. This
  // checkout has none, so the test supplies one: it loads a copy of the module
  // in a child process with a `schemastery` resolution hook, and asserts that
  // `Config` came out as a schema rather than as the swallowed failure.
  const { mkdtempSync, writeFileSync: write, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { fileURLToPath, pathToFileURL } = await import('node:url')
  const { execFileSync } = await import('node:child_process')

  const dir = mkdtempSync(join(tmpdir(), 'vyra-console-tdz-'))
  try {
    // The stub is answered through `module.register`, NOT a `--import` resolve
    // hook: index.js resolves schemastery with a DYNAMIC `import(specifier)`, and
    // a --import hook provably does not intercept that (verified — the child
    // failed with ERR_MODULE_NOT_FOUND and the plugin degraded to `Config ===
    // undefined`, which would have made this test pass for the wrong reason).
    const stubPath = join(dir, 'stub.mjs')
    const hooksPath = join(dir, 'hooks.mjs')
    const probePath = join(dir, 'probe.mjs')
    write(stubPath, [
      'function build(spec) {',
      '  const schema = function resolve(value = {}) {',
      '    const out = {}',
      '    for (const [key, field] of Object.entries(spec.dict)) {',
      '      const supplied = value[key]',
      '      out[key] = supplied === undefined ? field.meta.default : supplied',
      '    }',
      '    return out',
      '  }',
      '  schema.type = spec.type',
      '  schema.meta = spec.meta',
      '  schema.dict = spec.dict',
      '  schema.default = (v) => { schema.meta.default = v; return schema }',
      '  schema.description = (v) => { schema.meta.description = v; return schema }',
      '  return schema',
      '}',
      'const Schema = {',
      "  object: (dict) => build({ type: 'object', meta: {}, dict }),",
      "  boolean: () => build({ type: 'boolean', meta: {}, dict: {} }),",
      "  number: () => build({ type: 'number', meta: {}, dict: {} }),",
      '}',
      'export default Schema',
      '',
    ].join('\n'))
    write(hooksPath, [
      'export async function resolve(specifier, context, next) {',
      "  if (specifier === 'schemastery' || specifier === '@deepseek-ai/schemastery') {",
      `    return { url: ${JSON.stringify(pathToFileURL(stubPath).href)}, shortCircuit: true }`,
      '  }',
      '  return next(specifier, context)',
      '}',
      '',
    ].join('\n'))
    const indexPath = fileURLToPath(new URL('../index.js', import.meta.url))
    write(probePath, [
      "import { register } from 'node:module'",
      `register(${JSON.stringify(pathToFileURL(hooksPath).href)})`,
      `const mod = await import(${JSON.stringify(pathToFileURL(indexPath).href)})`,
      "if (mod.Config === undefined) { console.log('DEGRADED'); process.exit(3) }",
      'console.log(JSON.stringify(mod.Config({})))',
      '',
    ].join('\n'))

    const out = execFileSync(process.execPath, [probePath], { encoding: 'utf8', stdio: 'pipe' })
    assert.equal(
      out.trim(),
      '{"confirmDestructive":true,"clientTimeoutMs":5000,"longPollMs":25000}',
      'a Host that ships schemastery must get a real schema, not a swallowed initialization failure',
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('buildConfigSchema produces a schema the settings service can project', async () => {
  const { buildConfigSchema } = await import('../index.js')
  const schema = await buildConfigSchema(async () => ({ default: schemaStub() }))
  assert.equal(typeof schema.toJSON, 'function', 'a projectable Config must carry toJSON')
  assert.ok(schema['~standard'], "Cordis resolves config through the schema's ~standard entrypoint")
})

test('buildConfigSchema degrades to undefined when schemastery is unusable', async () => {
  // The host may ship no schemastery, an older copy, or a different module
  // shape. None of those may throw out of the module: an exception here would
  // fail the plugin's load rather than merely hide its settings page.
  const { buildConfigSchema } = await import('../index.js')
  assert.equal(await buildConfigSchema(async () => null), undefined, 'unresolvable')
  assert.equal(await buildConfigSchema(async () => ({})), undefined, 'module with no default export')
  assert.equal(await buildConfigSchema(async () => ({ default: {} })), undefined, 'module without the builders')
})

test('buildConfigSchema survives a schemastery whose decoration throws', async () => {
  // `.description()` is a decoration, not a requirement. A host build without
  // it must still yield a working schema rather than take the plugin down.
  const { buildConfigSchema } = await import('../index.js')
  const stub = schemaStub()
  const hostile = {
    object: (dict) => {
      const s = stub.object(dict)
      s.dict = { confirmDestructive: { meta: {} } }
      return s
    },
    boolean: () => {
      const b = stub.boolean()
      b.description = () => { throw new Error('this build has no .description()') }
      return b
    },
  }
  const schema = await buildConfigSchema(async () => ({ default: hostile }))
  assert.equal(schema, undefined, 'a throwing decoration degrades to no settings page, not a failed load')
})

test('the plugin exports a Config schema whose confirmDestructive defaults to true', async () => {
  // The top-level export is `undefined` whenever schemastery cannot be resolved
  // from this checkout — the loader then shows no settings page and still
  // starts the plugin. The builder is covered directly above, so this test
  // pins the export's contract rather than re-testing the schema.
  const mod = await import('../index.js')
  if (mod.Config === undefined) {
    assert.equal(typeof mod.apply, 'function', 'apply must survive an absent schema')
    return
  }
  assert.equal(mod.Config({}).confirmDestructive, true)
  assert.equal(mod.Config({}).clientTimeoutMs, 5000)
  assert.equal(mod.Config({ confirmDestructive: true }).confirmDestructive, true)
})

test('confirmDestructive: true, passed through apply(), makes plugin.remove refuse without confirm', async () => {
  // The config path, end to end: `apply(ctx, config)` → `createConsole(..., {
  // confirmDestructive })` → the gate in dispatch(). The tool path is pinned
  // separately above; this pins that the *option* reaches createConsole at all.
  const result = await applyAndDispatch('plugin.remove', {
    config: { confirmDestructive: true },
    services: { pluginManager: pluginManagerStub() },
    args: { name: 'pkg-a' },
  })
  assert.equal(result.status, 'confirm-required')
})

test('the same config lets plugin.remove through when confirm is supplied', async () => {
  const result = await applyAndDispatch('plugin.remove', {
    config: { confirmDestructive: true },
    services: { pluginManager: pluginManagerStub() },
    args: { name: 'pkg-a' },
    confirm: true,
  })
  assert.equal(result.status, 'ok')
  assert.equal(result.target, 'pkg-a')
})

test('an absent config leaves the confirmation gate ON (the shipped default)', async () => {
  // 默认开启（2026-12-18 复测结论）：没设过该选项的 profile 也必须先确认。
  // 旧断言「缺省关闭」正是真实环境里闸门从不触发、plugin.remove 静默直行的根因。
  const result = await applyAndDispatch('plugin.remove', {
    services: { pluginManager: pluginManagerStub() },
    args: { name: 'pkg-a' },
  })
  assert.equal(result.status, 'confirm-required')
})

test('an explicit false config leaves the confirmation gate off', async () => {
  const result = await applyAndDispatch('plugin.remove', {
    config: { confirmDestructive: false },
    services: { pluginManager: pluginManagerStub() },
    args: { name: 'pkg-a' },
  })
  assert.equal(result.status, 'ok')
})

test('a config for another plugin cannot open or close this gate', async () => {
  // Cordis passes each entry its own config. A neighbouring key must not be
  // mistaken for confirmDestructive: stray keys do not turn the (default-on)
  // gate off, and an explicit literal false still wins over the noise.
  const withNoise = await applyAndDispatch('plugin.remove', {
    config: { confirmDestroy: false, other: 1 },
    services: { pluginManager: pluginManagerStub() },
    args: { name: 'pkg-a' },
  })
  assert.equal(withNoise.status, 'confirm-required', 'an unrelated key must not disable the gate')
  const explicitOff = await applyAndDispatch('plugin.remove', {
    config: { confirmDestroy: true, confirmDestructive: false, other: 1 },
    services: { pluginManager: pluginManagerStub() },
    args: { name: 'pkg-a' },
  })
  assert.equal(explicitOff.status, 'ok', 'only the literal confirmDestructive: false disables the gate')
})

test('only a literal false closes the gate, never a truthy stand-in', async () => {
  // The gate is ON by default now, so the dangerous misread flipped: a
  // hand-edited `"false"` string, a `0`, or an object must not be read as
  // opting out. Mutation-tested — loosening `!== false` to a truthiness
  // test in index.js makes this fail.
  for (const value of ['false', 'true', 'yes', 0, 1, {}, []]) {
    const result = await applyAndDispatch('plugin.remove', {
      config: { confirmDestructive: value },
      services: { pluginManager: pluginManagerStub() },
      args: { name: 'pkg-a' },
    })
    assert.equal(result.status, 'confirm-required', `confirmDestructive: ${JSON.stringify(value)} must not close the gate`)
  }
})

test('confirm-required carries a human impact line and a ready-to-retry call', async () => {
  // 闸门回答必须能直接转述给用户做决定、并能原样重试：影响要点名对象，
  // retry 是带 confirm:true 的完整调用，模型无需再猜一遍参数。
  const result = await applyAndDispatch('plugin.remove', {
    config: { confirmDestructive: true },
    services: { pluginManager: pluginManagerStub() },
    args: { name: 'pkg-a' },
  })
  assert.equal(result.status, 'confirm-required')
  assert.match(result.impact, /pkg-a/)
  assert.match(result.impact, /不可逆/)
  assert.deepEqual(result.retry, { action: 'plugin.remove', args: { name: 'pkg-a', confirm: true } })
})

test('a destructive call that names no target reports the missing field, not the gate', async () => {
  // 没写要卸载哪个包时，先报「缺 name」而不是「请确认」：确认了也只是把
  // 参数错误推迟一遍（与 pilot 的 jobs.kill 守卫同口径）。
  const ctx = { get: (k) => (k === 'pluginManager' ? pluginManagerStub() : undefined) }
  const console_ = createConsole(ctx, { plugin: pluginDomain }, { confirmDestructive: true })
  const result = await console_.dispatch('plugin.remove', {})
  assert.equal(result.status, 'error')
  assert.match(result.reason, /name/)
})

test('confirmDestructive does not cover a non-destructive action through apply()', async () => {
  const result = await applyAndDispatch('plugin.list', {
    config: { confirmDestructive: true },
    services: { pluginManager: pluginManagerStub() },
  })
  assert.equal(result.status, 'ok')
})

test('a forbidden action stays forbidden through apply() even with confirmation on', async () => {
  // FORBIDDEN is decided before the gate, so no configuration can make an
  // authority-changing action confirmable.
  const result = await applyAndDispatch('credentials.set', { config: { confirmDestructive: true } })
  assert.equal(result.status, 'forbidden')
})


// ---------------------------------------------------------------------------
// console.map: the whole host inventory, with each read isolated.
// ---------------------------------------------------------------------------

/** A ctx whose services are exactly the keys supplied. */
function inventoryCtx(services) {
  return { get: (key) => services[key], logger: { warn() {} } }
}

test('console.map reports every inventory it could read', async () => {
  const ctx = inventoryCtx({
    pluginManager: {
      listPlugins: async () => [{ entryId: 'ui-theme', moduleName: '@deepseek-ai/dsh-client-ui-theme', enabled: true, fiberPhase: 'active' }],
      listBundles: async () => [{ name: 'dsh-vyra-dsh-console', version: '0.2.0', enabled: true, installed: true, removable: true }],
    },
    mcpManager: { list: () => [{ name: 'wechat', configured: true, status: { state: 'connected', toolCount: 7 } }] },
    skills: {
      list: async () => [{
        name: 'vyra-dsh-console',
        description: 'x',
        source: 'runtime',
        provider: 'runtime',
        invocation: { modelInvocable: true, userInvocable: true },
      }],
    },
    tools: { schemas: () => [{ name: 'dsh_console', description: 'y' }] },
  })
  const result = await inventoryDomain(ctx, { action: 'console.map', args: {} })
  assert.equal(result.status, 'ok')
  assert.equal(result.host.plugins[0].entryId, 'ui-theme')
  assert.equal(result.host.bundles[0].version, '0.2.0')
  assert.equal(result.host.mcp[0].state, 'connected')
  assert.equal(result.host.mcp[0].toolCount, 7)
  assert.equal(result.host.skills[0].name, 'vyra-dsh-console')
  assert.equal(result.host.tools[0].name, 'dsh_console')
  assert.deepEqual(result.caveats, [], 'a complete profile has nothing to caveat')
})

test('a missing service is named in caveats instead of failing the map', async () => {
  const result = await inventoryDomain(inventoryCtx({}), { action: 'console.map', args: {} })
  assert.equal(result.status, 'ok')
  for (const key of ['pluginManager', 'mcpManager', 'skills', 'tools']) {
    assert.ok(result.caveats.some((entry) => entry.startsWith(`${key}:`)), `${key} must be named`)
  }
})

test('one unreadable inventory does not hide the others', async () => {
  const ctx = inventoryCtx({
    pluginManager: {
      listPlugins: async () => { throw new Error('loader gone') },
      listBundles: async () => [],
    },
    tools: { schemas: () => [{ name: 'a' }] },
  })
  const result = await inventoryDomain(ctx, { action: 'console.map', args: {} })
  assert.equal(result.status, 'ok')
  assert.deepEqual(result.host.tools, [{ name: 'a' }])
  assert.ok(result.caveats.some((entry) => entry.startsWith('pluginManager.listPlugins: loader gone')))
})

test('a tools service with no schema listing says so rather than inventing one', async () => {
  const result = await inventoryDomain(inventoryCtx({ tools: {} }), { action: 'console.map', args: {} })
  assert.equal(result.status, 'ok')
  assert.equal(result.host.tools, undefined)
  assert.ok(result.caveats.some((entry) => entry.includes('no schema listing')))
})

test('console.map carries no undefined-valued key', async () => {
  const ctx = inventoryCtx({
    pluginManager: {
      listPlugins: async () => [{ entryId: 'a', moduleName: undefined, enabled: true }],
      listBundles: async () => [],
    },
  })
  const result = await inventoryDomain(ctx, { action: 'console.map', args: {} })
  assert.equal(scanForUndefined(result), 'none')
})

test('console.map is a non-mutating action in the catalog', async () => {
  const console_ = createConsole(bareCtx(), { console: consoleDomain })
  const result = await console_.dispatch('console.actions', {})
  const row = result.actions.find((entry) => entry.name === 'console.map')
  assert.ok(row, 'console.map must be in the catalog')
  assert.equal(row.mutating, false)
  assert.equal(row.requiresClient, false)
})

test('an unknown inventory action is reported, not guessed', async () => {
  const result = await inventoryDomain(inventoryCtx({}), { action: 'console.nope', args: {} })
  assert.equal(result.status, 'error')
  assert.match(result.reason, /no action/u)
})

// ---------------------------------------------------------------------------
// ui.*: validation before travel, and honest forwarding afterwards.
// ---------------------------------------------------------------------------

/** A context whose channel records what it was asked to send. */
function uiCtx(reply, args) {
  const seen = []
  const ctx = {
    __consoleChannel: {
      request: async (op, received) => {
        seen.push({ op, args: received })
        return typeof reply === 'function' ? reply(op, received) : reply
      },
    },
  }
  return { ctx, seen, ...(args === undefined ? {} : {}) }
}

const uiConsole = (ctx) => createConsole(ctx, { ui: uiDomain })

test('ui.list is forwarded to the interface unchanged', async () => {
  const { ctx, seen } = uiCtx({ status: 'ok', settings: { open: false, sections: [] } })
  const result = await uiConsole(ctx).dispatch('ui.list', {})
  assert.equal(result.status, 'ok')
  assert.deepEqual(seen, [{ op: 'ui.list', args: {} }])
})

test('ui.open validates its target before the channel is touched', async () => {
  const { ctx, seen } = uiCtx({ status: 'ok' })
  const c = uiConsole(ctx)
  assert.equal((await c.dispatch('ui.open', {})).status, 'error')
  assert.equal((await c.dispatch('ui.open', { target: 'nope' })).status, 'error')
  assert.equal((await c.dispatch('ui.open', { target: 'modal' })).status, 'error')
  assert.deepEqual(seen, [], 'a malformed request must not reach the interface')
})

test('ui.open accepts the three documented targets', async () => {
  const { ctx } = uiCtx({ status: 'ok' })
  const c = uiConsole(ctx)
  assert.equal((await c.dispatch('ui.open', { target: 'settings' })).status, 'ok')
  assert.equal((await c.dispatch('ui.open', { target: 'settings', section: 'dsh-vyra-free-model' })).status, 'ok')
  assert.equal((await c.dispatch('ui.open', { target: 'main', id: 'plugins' })).status, 'ok')
  assert.equal((await c.dispatch('ui.open', { target: 'rightbar', kind: 'browser' })).status, 'ok')
  assert.equal((await c.dispatch('ui.open', { target: 'rightbar', address: 'dsh-resource://file/x' })).status, 'ok')
})

test('ui.open main refuses an empty id and says where the ids come from', async () => {
  const { ctx } = uiCtx({ status: 'ok' })
  const result = await uiConsole(ctx).dispatch('ui.open', { target: 'main' })
  assert.equal(result.status, 'error')
  assert.match(result.reason, /ui\.list/u)
})

test('ui.open rightbar refuses both identifiers at once', async () => {
  const { ctx, seen } = uiCtx({ status: 'ok' })
  const result = await uiConsole(ctx).dispatch('ui.open', {
    target: 'rightbar', kind: 'browser', address: 'dsh-resource://file/x',
  })
  assert.equal(result.status, 'error')
  assert.deepEqual(seen, [])
})

test('ui.close accepts only the surfaces it can close', async () => {
  const { ctx } = uiCtx({ status: 'ok' })
  const c = uiConsole(ctx)
  assert.equal((await c.dispatch('ui.close', { target: 'settings' })).status, 'ok')
  assert.equal((await c.dispatch('ui.close', { target: 'modal' })).status, 'ok')
  assert.equal((await c.dispatch('ui.close', { target: 'main' })).status, 'error')
  assert.equal((await c.dispatch('ui.close', {})).status, 'error')
})

test('ui.invoke refuses an empty command id', async () => {
  const { ctx } = uiCtx({ status: 'ok' })
  assert.equal((await uiConsole(ctx).dispatch('ui.invoke', {})).status, 'error')
  assert.equal((await uiConsole(ctx).dispatch('ui.invoke', { id: '' })).status, 'error')
  assert.equal((await uiConsole(ctx).dispatch('ui.invoke', { id: 'settings.open' })).status, 'ok')
})

test('every ui action is unavailable when nothing is listening', async () => {
  const c = uiConsole({ __consoleChannel: undefined })
  for (const action of ['ui.list', 'ui.state', 'ui.open', 'ui.close', 'ui.invoke']) {
    const args = action === 'ui.open' ? { target: 'settings' }
      : action === 'ui.close' ? { target: 'settings' }
        : action === 'ui.invoke' ? { id: 'settings.open' } : {}
    const result = await c.dispatch(action, args)
    assert.equal(result.status, 'unavailable', `${action} must say the interface is absent`)
    assert.match(result.reason, /no interface is connected/u)
  }
})

test('the interface answer is relayed, including its verification flag', async () => {
  const { ctx } = uiCtx({
    status: 'ok',
    target: 'settings',
    resolved: { section: { id: 'dsh-vyra-free-model', label: '免费模型', registrant: 'dsh-vyra-free-model' } },
    how: 'dom',
    verified: true,
  })
  const result = await uiConsole(ctx).dispatch('ui.open', { target: 'settings', section: 'dsh-vyra-free-model' })
  assert.equal(result.verified, true)
  assert.equal(result.how, 'dom')
  assert.equal(result.resolved.section.registrant, 'dsh-vyra-free-model')
})

test('every ui action is marked as needing the interface', async () => {
  const result = await createConsole(bareCtx(), { console: consoleDomain }).dispatch('console.actions', {})
  const rows = result.actions.filter((entry) => entry.name.startsWith('ui.'))
  // Derived from the table, so adding an action cannot silently skip the
  // requiresClient contract this test exists to enforce.
  assert.deepEqual(rows.map((row) => row.name).sort(), Object.keys(ACTIONS).filter((name) => name.startsWith('ui.')).sort())
  assert.ok(rows.every((row) => row.requiresClient === true))
  assert.deepEqual(
    rows.filter((row) => row.mutating).map((row) => row.name).sort(),
    ['ui.act', 'ui.batch', 'ui.close', 'ui.invoke', 'ui.open', 'ui.record'],
    'the reads are non-mutating; the surface changes and element actions are not',
  )
})

test('ui cannot be used to reach a forbidden action', async () => {
  // `ui.invoke` runs a CLIENT command; the authority boundary lives on the Host
  // actions. A ui action must never become a second spelling of one.
  for (const forbidden of Object.keys(FORBIDDEN)) {
    assert.ok(!Object.hasOwn(ACTIONS, `ui.${forbidden}`))
  }
  const c = uiConsole({ __consoleChannel: { request: async () => ({ status: 'ok' }) } })
  const result = await c.dispatch('ui.invoke', { id: 'sandbox.setMode' })
  // The Host forwards it — the command catalogue is the browser's — so what is
  // pinned here is only that no ui ACTION name performs an authority change.
  assert.equal(result.status, 'ok')
})
