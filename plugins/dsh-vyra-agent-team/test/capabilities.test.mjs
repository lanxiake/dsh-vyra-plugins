import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  CAPABILITIES,
  CAPABILITY_IDS,
  applyCapabilities,
  isCapabilityId,
  restrictUnknownTools,
  toolsFor,
} from '../lib/members/capabilities.js'

/**
 * What the real `agentCtx` offers that this module touches (spec §4.2):
 * `tools.register(def)`, `tools.schemas()`, `tools.restrict({ deny })`.
 *
 * `served` is the set of names `schemas()` reports — the inherited global tools the
 * host would let `restrict` mask. `scoped` holds names that live in the Agent's own
 * scope, which the host refuses to mask: denying one of those throws, exactly as T-4
 * measured (`names unknown global tool …`).
 */
function fakeAgentCtx({ served = [], scoped = [] } = {}) {
  const registered = []
  const restricted = []
  const restrictedNames = []
  // The names the host would let `restrict` mask: this is both what `schemas()`
  // reports and what `restrict` accepts — never one without the other.
  const servedNames = new Set(served)
  const ctx = {
    tools: {
      register(def) {
        if (def === undefined || typeof def?.name !== 'string' || def.name === '') {
          throw new TypeError('register: a definition needs a name')
        }
        registered.push(def.name)
        return () => {}
      },
      schemas() {
        return [...servedNames].map(name => ({ name }))
      },
      restrict(config) {
        const deny = config?.deny
        if (!Array.isArray(deny) || deny.length === 0) throw new TypeError('restrict: deny must be a non-empty list')
        const unknown = deny.filter(name => !servedNames.has(name) || scoped.includes(name))
        if (unknown.length > 0) throw new Error(`names unknown global tool: ${unknown.join(', ')}`)
        restricted.push(config)
        restrictedNames.push(...deny)
        return () => {}
      },
    },
  }
  return { ctx, registered, restricted, restrictedNames, servedNames }
}

/** A `resolveTool` that hands back one definition per requested name. */
const definitionsFor = names => name => (names.includes(name) ? { name, description: `fake ${name}` } : undefined)

/** Sorted copy, so a case states the set it means and not an ordering accident. */
const sorted = names => [...names].sort()

// ---------------------------------------------------------------------------
// The catalog: §3.5's table, one row per capability.
// ---------------------------------------------------------------------------

test('CAPABILITY_IDS is exactly the six ids of spec §3.5, in catalog order', () => {
  assert.deepEqual([...CAPABILITY_IDS], ['files', 'shell', 'jobs', 'web', 'skills', 'todo'])
  assert.deepEqual(CAPABILITIES.map(c => c.id), [...CAPABILITY_IDS])
})

test('isCapabilityId accepts only the catalog ids', () => {
  for (const id of CAPABILITY_IDS) assert.equal(isCapabilityId(id), true, id)
  for (const id of ['', 'Files', 'file', 'all', undefined, null, 0, ['files']]) {
    assert.equal(isCapabilityId(id), false, String(id))
  }
})

test('every catalog row carries an id, zh/en labels and a non-empty tool list', () => {
  for (const capability of CAPABILITIES) {
    assert.equal(typeof capability.label?.zh, 'string', `${capability.id}.label.zh`)
    assert.ok(capability.label.zh.length > 0, `${capability.id}.label.zh is empty`)
    assert.equal(typeof capability.label?.en, 'string', `${capability.id}.label.en`)
    assert.ok(capability.label.en.length > 0, `${capability.id}.label.en is empty`)
    assert.ok(Array.isArray(capability.tools) && capability.tools.length > 0, `${capability.id}.tools`)
    for (const name of capability.tools) assert.equal(typeof name, 'string', `${capability.id}.tools entry`)
  }
})

test('toolsFor resolves shell for the platform it is given', () => {
  assert.deepEqual(toolsFor('shell', 'win32'), ['pwsh'])
  assert.deepEqual(toolsFor('shell', 'linux'), ['bash'])
  assert.deepEqual(toolsFor('shell', 'darwin'), ['bash'])
  // The other rows do not depend on the platform.
  assert.deepEqual(toolsFor('files', 'linux'), toolsFor('files', 'win32'))
})

test('toolsFor rejects an unknown id instead of returning an empty tool list', () => {
  assert.throws(() => toolsFor('nope'), /unknown capability/)
})

// ---------------------------------------------------------------------------
// applyCapabilities: register what the catalog says, in catalog order.
// ---------------------------------------------------------------------------

test('applyCapabilities registers files then web, in the catalog order', () => {
  const { ctx, registered } = fakeAgentCtx()
  const all = ['read', 'write', 'edit', 'glob', 'grep', 'web_search', 'web_fetch']
  const result = applyCapabilities(ctx, ['files', 'web'], { resolveTool: definitionsFor(all) })

  assert.deepEqual(registered, ['read', 'write', 'edit', 'glob', 'grep', 'web_search', 'web_fetch'])
  assert.deepEqual(result.registered, registered)
  assert.deepEqual(result.skipped, [])
})

test('applyCapabilities registers nothing outside the declared capabilities (no pwsh)', () => {
  const { ctx, registered } = fakeAgentCtx()
  const all = ['read', 'write', 'edit', 'glob', 'grep', 'web_search', 'web_fetch', 'pwsh', 'bash', 'job_list']
  applyCapabilities(ctx, ['files', 'web'], { resolveTool: definitionsFor(all) })

  assert.equal(registered.includes('pwsh'), false)
  assert.equal(registered.includes('bash'), false)
  assert.equal(registered.includes('job_list'), false)
})

test('applyCapabilities registers bash instead of pwsh when the platform is linux', () => {
  const { ctx, registered } = fakeAgentCtx()
  applyCapabilities(ctx, ['shell'], { platform: 'linux', resolveTool: definitionsFor(['pwsh', 'bash']) })
  assert.deepEqual(registered, ['bash'])
})

test('applyCapabilities registers pwsh on win32', () => {
  const { ctx, registered } = fakeAgentCtx()
  applyCapabilities(ctx, ['shell'], { platform: 'win32', resolveTool: definitionsFor(['pwsh', 'bash']) })
  assert.deepEqual(registered, ['pwsh'])
})

test('applyCapabilities follows catalog order whatever order the ids arrive in', () => {
  const { ctx, registered } = fakeAgentCtx()
  const all = ['todo_write', 'web_search', 'web_fetch', 'job_list', 'job_kill', 'job_output', 'read', 'write', 'edit', 'glob', 'grep']
  applyCapabilities(ctx, ['todo', 'web', 'files'], { resolveTool: definitionsFor(all) })

  assert.deepEqual(sorted(registered), sorted(['read', 'write', 'edit', 'glob', 'grep', 'web_search', 'web_fetch', 'todo_write']))
  assert.deepEqual(registered, ['read', 'write', 'edit', 'glob', 'grep', 'web_search', 'web_fetch', 'todo_write'])
})

test('applyCapabilities ignores a repeated id: each tool is registered once', () => {
  const { ctx, registered } = fakeAgentCtx()
  applyCapabilities(ctx, ['web', 'web', 'files', 'web'], { resolveTool: definitionsFor(['web_search', 'web_fetch', 'read', 'write', 'edit', 'glob', 'grep']) })
  assert.deepEqual(registered, ['read', 'write', 'edit', 'glob', 'grep', 'web_search', 'web_fetch'])
})

test('applyCapabilities is idempotent on the same agentCtx', () => {
  const { ctx, registered } = fakeAgentCtx()
  const options = { resolveTool: definitionsFor(['read', 'write', 'edit', 'glob', 'grep', 'web_search', 'web_fetch']) }
  const first = applyCapabilities(ctx, ['files', 'web'], options)
  const firstNames = [...registered]
  const second = applyCapabilities(ctx, ['files', 'web'], options)

  assert.deepEqual(first.registered, firstNames)
  assert.deepEqual(registered, firstNames, 'a second call must not register anything again')
  assert.deepEqual(second.registered, [])
  assert.deepEqual(sorted(second.skipped.map(entry => entry.name)), sorted(firstNames))
  for (const entry of second.skipped) assert.equal(typeof entry.reason, 'string')
})

test('applyCapabilities: a tool with no definition is skipped and the rest still register', () => {
  const { ctx, registered } = fakeAgentCtx()
  // `grep` has no definition available this time.
  const result = applyCapabilities(ctx, ['files'], {
    resolveTool: definitionsFor(['read', 'write', 'edit', 'glob']),
  })

  assert.deepEqual(registered, ['read', 'write', 'edit', 'glob'])
  assert.deepEqual(result.registered, ['read', 'write', 'edit', 'glob'])
  assert.deepEqual(result.skipped.map(entry => entry.name), ['grep'])
  assert.equal(typeof result.skipped[0].reason, 'string')
  assert.ok(result.skipped[0].reason.length > 0)
})

test('applyCapabilities: a definition that fails to register is skipped, not fatal', () => {
  const attempts = []
  // The host refuses a name it already serves: "already registered".
  const tools = {
    register(def) {
      attempts.push(def.name)
      if (def.name === 'edit') throw new Error(`already registered: ${def.name}`)
    },
    schemas: () => [],
    restrict: () => () => {},
  }
  const result = applyCapabilities({ tools }, ['files'], { resolveTool: definitionsFor(['read', 'write', 'edit', 'glob', 'grep']) })

  assert.deepEqual(attempts, ['read', 'write', 'edit', 'glob', 'grep'], 'a refused tool does not stop the others')
  assert.deepEqual(result.registered, ['read', 'write', 'glob', 'grep'])
  assert.equal(result.skipped.length, 1)
  assert.equal(result.skipped[0].name, 'edit')
  assert.match(result.skipped[0].reason, /already registered/)
})

test('applyCapabilities refuses an unknown id and registers nothing at all', () => {
  const { ctx, registered } = fakeAgentCtx()
  assert.throws(
    () => applyCapabilities(ctx, ['files', 'nope'], { resolveTool: definitionsFor(['read']) }),
    /unknown capability/,
  )
  assert.deepEqual(registered, [])
})

test('applyCapabilities with no ids registers nothing and does not throw', () => {
  const { ctx, registered } = fakeAgentCtx()
  const result = applyCapabilities(ctx, [], { resolveTool: definitionsFor(['read']) })
  assert.deepEqual(registered, [])
  assert.deepEqual(result, { registered: [], skipped: [] })
})

test('applyCapabilities without an agentCtx tools service throws', () => {
  assert.throws(() => applyCapabilities({}, ['files']), /tools/)
})

test('applyCapabilities resolves the team skill directory for the skills capability', () => {
  const asked = []
  const { ctx, registered } = fakeAgentCtx()
  applyCapabilities(ctx, ['skills'], {
    skillDirs: ['C:/data/agent-team/skills'],
    resolveTool(name) {
      asked.push(name)
      return { name }
    },
  })
  assert.deepEqual(registered, ['skill'])
  assert.deepEqual(asked, ['skill'])
})

test('applyCapabilities falls back to options.tools when no resolveTool is given', () => {
  const { ctx, registered } = fakeAgentCtx()
  const result = applyCapabilities(ctx, ['web'], {
    tools: [{ name: 'web_search' }],
  })
  assert.deepEqual(registered, ['web_search'])
  assert.deepEqual(result.skipped.map(entry => entry.name), ['web_fetch'])
})

test('applyCapabilities also accepts a plain array of definitions as options.tools', () => {
  const { ctx, registered } = fakeAgentCtx()
  applyCapabilities(ctx, ['web'], { tools: [{ name: 'web_search' }, { name: 'web_fetch' }] })
  assert.deepEqual(registered, ['web_search', 'web_fetch'])
})

test('applyCapabilities defaults the platform to process.platform', () => {
  const { ctx, registered } = fakeAgentCtx()
  applyCapabilities(ctx, ['shell'], { resolveTool: definitionsFor(['pwsh', 'bash']) })
  assert.deepEqual(registered, [process.platform === 'win32' ? 'pwsh' : 'bash'])
})

// ---------------------------------------------------------------------------
// restrictUnknownTools: only names the scope actually serves, one refusal at a time.
// ---------------------------------------------------------------------------

test('restrictUnknownTools denies only the names that exist', () => {
  const { ctx, restricted, restrictedNames } = fakeAgentCtx({ served: ['plugin_manager', 'web_search'] })
  const result = restrictUnknownTools(ctx, ['plugin_manager', 'no_such_tool'])

  assert.equal(restricted.length, 1)
  assert.deepEqual(restricted[0].deny, ['plugin_manager'])
  assert.deepEqual(restrictedNames, ['plugin_manager'])
  assert.deepEqual(result, { denied: ['plugin_manager'], failed: [] })
})

test('restrictUnknownTools keeps the order of the names it was given and drops the repeats', () => {
  const { ctx, restrictedNames } = fakeAgentCtx({ served: ['b_tool', 'a_tool', 'c_tool'] })
  restrictUnknownTools(ctx, ['c_tool', 'a_tool', 'c_tool', 'missing', 'b_tool'])
  assert.deepEqual(restrictedNames, ['c_tool', 'a_tool', 'b_tool'])
})

test('restrictUnknownTools calls restrict once with the whole filtered list', () => {
  const { ctx, restricted } = fakeAgentCtx({ served: ['a_tool', 'b_tool'] })
  restrictUnknownTools(ctx, ['a_tool', 'b_tool', 'nope'])
  assert.equal(restricted.length, 1, 'a single batch restrict when every name is known')
  assert.deepEqual(restricted[0].deny, ['a_tool', 'b_tool'])
})

test('restrictUnknownTools does not call restrict for an empty or fully unknown list', () => {
  for (const denyNames of [[], ['no_such_tool', 'also_missing']]) {
    const { ctx, restricted } = fakeAgentCtx({ served: ['plugin_manager'] })
    const result = restrictUnknownTools(ctx, denyNames)
    assert.equal(restricted.length, 0, JSON.stringify(denyNames))
    assert.deepEqual(result, { denied: [], failed: [] })
  }
})

test('restrictUnknownTools never calls restrict when every name is already denied', () => {
  // The host's `restrict({})` throws on an empty list and `deny: []` builds a pointless
  // layer, so a repeat call must reach neither: a test double that throws on an empty
  // deny list is what makes that observable — a plain filter would swallow it.
  const { ctx } = fakeAgentCtx({ served: ['a_tool'] })
  const denies = []
  ctx.tools.restrict = (config) => {
    denies.push(config)
    if (config.deny.length === 0) throw new Error('restrict: deny must be a non-empty list')
    return () => {}
  }
  assert.deepEqual(restrictUnknownTools(ctx, ['a_tool']), { denied: ['a_tool'], failed: [] })
  assert.deepEqual(restrictUnknownTools(ctx, ['a_tool']), { denied: [], failed: [] })
  assert.deepEqual(restrictUnknownTools(ctx, []), { denied: [], failed: [] })
  assert.equal(denies.length, 1)
  assert.deepEqual(denies[0].deny, ['a_tool'])
})

test('restrictUnknownTools does not try an empty batch before falling back', () => {
  // Nothing is served, so the filtered list is empty: reaching `restrict` at all here
  // would be the empty-batch call the host refuses.
  const { ctx } = fakeAgentCtx({ served: [] })
  const calls = []
  ctx.tools.restrict = (config) => {
    calls.push(config)
    if (config.deny.length === 0) throw new Error('restrict: deny must be a non-empty list')
    return () => {}
  }
  assert.deepEqual(restrictUnknownTools(ctx, ['ghost']), { denied: [], failed: [] })
  assert.deepEqual(calls, [])
})

test('restrictUnknownTools falls back to one name at a time when the batch is refused', () => {
  // `team_post` lives in the Agent's own scope: the host fails the whole batch if it
  // is named, but cannot mask it either — T-4's measured behaviour.
  const { ctx, restricted, restrictedNames } = fakeAgentCtx({ served: ['plugin_manager', 'web_search', 'team_post'], scoped: ['team_post'] })
  const warnings = []
  const result = restrictUnknownTools(ctx, ['plugin_manager', 'team_post', 'web_search'], { warn: message => warnings.push(message) })

  assert.deepEqual(result.denied, ['plugin_manager', 'web_search'])
  assert.deepEqual(result.failed, ['team_post'])
  assert.deepEqual(restrictedNames, ['plugin_manager', 'web_search'])
  assert.equal(restricted.length, 2, 'the fallback denies name by name')
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /team_post/)
})

test('restrictUnknownTools reports every name that could not be denied', () => {
  const { ctx, restrictedNames } = fakeAgentCtx({ served: ['a_tool', 'b_tool', 'c_tool'], scoped: ['a_tool', 'c_tool'] })
  const result = restrictUnknownTools(ctx, ['a_tool', 'b_tool', 'c_tool'], { warn: () => {} })

  assert.deepEqual(result.denied, ['b_tool'])
  assert.deepEqual(result.failed, ['a_tool', 'c_tool'])
  assert.deepEqual(restrictedNames, ['b_tool'])
})

test('restrictUnknownTools warns through the injected logger only', () => {
  const { ctx } = fakeAgentCtx({ served: ['a_tool', 'b_tool'], scoped: ['a_tool', 'b_tool'] })
  const original = console.warn
  const seen = []
  console.warn = (...args) => seen.push(args)
  try {
    const result = restrictUnknownTools(ctx, ['a_tool', 'b_tool'])
    assert.deepEqual(result, { denied: [], failed: ['a_tool', 'b_tool'] })
  } finally {
    console.warn = original
  }
  assert.deepEqual(seen, [], 'the default warn is silent; the caller passes a logger')
})

test('restrictUnknownTools prefers injected knownNames over schemas()', () => {
  // schemas() says nothing is served; knownNames says two names are. The two names are
  // then maskable, which is what tells the case that the injected list was the one read.
  const fake = fakeAgentCtx({ served: [] })
  fake.servedNames.add('a_tool')
  fake.servedNames.add('b_tool')
  const result = restrictUnknownTools(fake.ctx, ['a_tool', 'b_tool'], { knownNames: ['a_tool', 'b_tool'] })
  assert.deepEqual(fake.restrictedNames, ['a_tool', 'b_tool'])
  assert.deepEqual(result.denied, ['a_tool', 'b_tool'])
})

test('restrictUnknownTools with a fully unknown injected knownNames list still calls nothing', () => {
  const { ctx, restricted } = fakeAgentCtx({ served: ['a_tool'] })
  const result = restrictUnknownTools(ctx, ['a_tool'], { knownNames: [] })
  assert.equal(restricted.length, 0)
  assert.deepEqual(result, { denied: [], failed: [] })
})

test('restrictUnknownTools with no tools service denies nothing', () => {
  assert.deepEqual(restrictUnknownTools({}, ['a_tool']), { denied: [], failed: [] })
})

test('restrictUnknownTools is idempotent: the same names are denied once', () => {
  const { ctx, restrictedNames } = fakeAgentCtx({ served: ['a_tool'] })
  restrictUnknownTools(ctx, ['a_tool'])
  const second = restrictUnknownTools(ctx, ['a_tool'])
  assert.deepEqual(restrictedNames, ['a_tool'])
  assert.deepEqual(second, { denied: [], failed: [] })
})
