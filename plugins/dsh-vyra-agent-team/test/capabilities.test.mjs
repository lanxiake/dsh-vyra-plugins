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
 * A stand-in for the Agent's `agentCtx`, modelled on the host's own rules
 * (`@deepseek-ai/dsh-tools/src/index.ts` in the installed asar):
 *
 *  - `global`  — names the GLOBAL layer serves. `view(scope).restrictableNames` is
 *                derived from inherited layers only (`:209-213`), so these are exactly
 *                the names `restrict` accepts.
 *  - `own`     — names in the Agent's OWN scope (its `tools.register` calls). They are
 *                visible and they SHADOW a same-named global tool (`:219-225`), but
 *                `restrict` cannot name them: it fails the whole batch (`:179-183`).
 *  - `schemas()` — what the scope serves: `own` ∪ (`global` − denied). This is the
 *                host's `visible`, which is a SUPERSET of `restrictableNames`.
 *
 * `restrict` follows `:162-189`, except that an empty `deny` deliberately throws: the
 * host accepts `deny: []` and appends an empty restriction that admits everything
 * (`dsh-scope/src/store.ts:226-263`, `admits` at `dsh-tools/src/index.ts:79-85`), so a
 * plain empty call is invisible to any assertion. Making it loud is what lets a test see
 * that the empty list was never sent at all.
 *
 * `masking: false` makes an accepted deny change nothing — the one host behaviour a naive
 * implementation gets wrong (see the own-scope-shadowing case): the call is accepted, the
 * view is unchanged, and a caller must not report the name as denied.
 */
function fakeAgentCtx({ global = [], own = [], hideOwnFromSchemas = false, session = undefined, masking = true } = {}) {
  const registered = []
  const restricted = []
  const restrictedNames = []
  const globalNames = new Set(global)
  const ownNames = new Set(own)
  const denied = new Set()
  const registeredNames = new Set()
  const ctx = {
    // The Agent ctx carries the session identity the host resolves a scope by.
    ...(session === undefined ? {} : { session }),
    tools: {
      register(def) {
        if (def === undefined || typeof def?.name !== 'string' || def.name === '') {
          throw new TypeError(`register: a definition needs a name`)
        }
        // The host rejects a malformed definition before it reaches a layer
        // (`defineTool` always provides `output.render`, `dsh-tools/src/schema.ts:585-595`).
        if (def.output === undefined || typeof def.output.render !== 'function') {
          throw new TypeError(`register: ${def.name} needs output.render`)
        }
        if (ownNames.has(def.name)) throw new Error(`tool "${def.name}" is already registered in this scope`)
        registeredNames.add(def.name)
        ownNames.add(def.name)
        registered.push(def.name)
        return () => {}
      },
      schemas() {
        const visible = [...globalNames].filter(name => !denied.has(name))
        // `hideOwnFromSchemas` models a scope that registers without listing (a plugin
        // registering straight onto the scope); the host's own view would list them.
        if (!hideOwnFromSchemas) for (const name of ownNames) if (!visible.includes(name)) visible.push(name)
        return visible.map(name => ({ name }))
      },
      // The host's two lookups (`dsh-tools/src/index.ts:239-241`): with a scope, a
      // scope-local registration shadows the global one; without, the global view.
      // They read the own scope directly — a scope that hides its registrations from
      // `schemas()` still answers them, which is the whole point of that case.
      get(name, scope) {
        if (scope === undefined) return globalNames.has(name) ? { name, description: 'global' } : undefined
        if (ownNames.has(name)) return { name, description: 'own' }
        return globalNames.has(name) && !denied.has(name) ? { name, description: 'global' } : undefined
      },
      restrict(config) {
        const deny = config?.deny
        const allow = config?.allow
        if (deny === undefined && allow === undefined) throw new Error('tools.restrict({}) is a no-op')
        // The host accepts `deny: []`; this double refuses it on purpose — see above.
        if (Array.isArray(deny) && deny.length === 0 && allow === undefined) {
          throw new TypeError('test double: an empty deny list is refused so callers can observe that it was sent')
        }
        const named = [...allow ?? [], ...deny ?? []]
        const unknown = named.filter(name => !globalNames.has(name))
        if (unknown.length > 0) {
      // The host's wording (`dsh-tools/src/index.ts`, `restrict()`): "unknown GLOBAL
      // tool", which is also how a scope-local name is reported.
          throw new Error(`tools.restrict() names unknown global tool ${unknown.map(n => `"${n}"`).join(', ')}`)
        }
        restricted.push(config)
        for (const name of deny ?? []) {
          restrictedNames.push(name)
          if (masking) denied.add(name)
        }
        return () => {}
      },
    },
  }
  return { ctx, registered, restricted, restrictedNames, globalNames, ownNames, denied }
}

/** A well-formed definition, as `defineTool` would hand one over. */
const fakeDefinition = name => ({
  name,
  description: `fake ${name}`,
  parameters: { type: 'object', properties: {} },
  output: { schema: { type: 'object' }, render: () => [{ type: 'text', text: 'ok' }] },
  execute: async () => ({}),
})

/** A `resolveTool` that hands back one definition per requested name. */
const definitionsFor = names => name => (names.includes(name) ? fakeDefinition(name) : undefined)

/** Sorted copy, so a case states the set it means and not an ordering accident. */
const sorted = names => [...names].sort()

/** The `skipped` names of a result, for the cases that only care about identity. */
const skippedNames = result => result.skipped.map(entry => entry.name)

/** The `failed` entries of a result, keyed by name. */
const failedBy = result => new Map(result.failed.map(entry => [entry.name, entry]))

/**
 * The stable reason codes `applyCapabilities` reports. An unlisted code is a contract
 * break for the caller (Task 10 branches on these), so the constant is the assertion.
 */
const SKIP_REASONS = new Set(['already-applied', 'already-registered'])
const FAIL_REASONS = new Set(['no-definition', 'resolve-failed', 'register-failed'])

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
  assert.deepEqual(result.failed, [])
  assert.equal(result.ok, true)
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
  assert.deepEqual(sorted(skippedNames(second)), sorted(firstNames))
  for (const entry of second.skipped) assert.equal(entry.reason, 'already-applied')
  // A repeat is not a failure: nothing declared went missing.
  assert.deepEqual(second.failed, [])
  assert.equal(second.ok, true)
})

test('applyCapabilities: a tool with no definition fails and the rest still register', () => {
  const { ctx, registered } = fakeAgentCtx()
  // `grep` has no definition available this time.
  const result = applyCapabilities(ctx, ['files'], {
    resolveTool: definitionsFor(['read', 'write', 'edit', 'glob']),
  })

  assert.deepEqual(registered, ['read', 'write', 'edit', 'glob'])
  assert.deepEqual(result.registered, ['read', 'write', 'edit', 'glob'])
  assert.deepEqual(skippedNames(result), [])
  assert.deepEqual([...failedBy(result).keys()], ['grep'])
  assert.equal(failedBy(result).get('grep').reason, 'no-definition')
  assert.equal(typeof failedBy(result).get('grep').detail, 'string')
  assert.equal(result.ok, false, 'a declared tool that is missing must be visible to the caller')
})

test('applyCapabilities: a definition provider that throws is a failure, not a crash', () => {
  const { ctx, registered } = fakeAgentCtx()
  const boom = new Error('catalog unavailable')
  const result = applyCapabilities(ctx, ['files'], {
    resolveTool(name) {
      if (name === 'edit') throw boom
      return fakeDefinition(name)
    },
  })

  assert.deepEqual(registered, ['read', 'write', 'glob', 'grep'], 'a throwing lookup does not stop the others')
  assert.deepEqual([...failedBy(result).keys()], ['edit'])
  assert.equal(failedBy(result).get('edit').reason, 'resolve-failed')
  assert.match(failedBy(result).get('edit').detail, /catalog unavailable/)
  assert.equal(result.ok, false)
})

test('applyCapabilities: a definition the host refuses is a failure, not a crash', () => {
  const attempts = []
  // The host refuses a definition without `output.render` (see fakeAgentCtx.register).
  const tools = {
    register(def) {
      attempts.push(def.name)
      if (def.name === 'edit') throw new Error('register: edit needs output.render')
    },
    schemas: () => [],
    restrict: () => () => {},
  }
  const result = applyCapabilities({ tools }, ['files'], { resolveTool: definitionsFor(['read', 'write', 'edit', 'glob', 'grep']) })

  assert.deepEqual(attempts, ['read', 'write', 'edit', 'glob', 'grep'], 'a refused tool does not stop the others')
  assert.deepEqual(result.registered, ['read', 'write', 'glob', 'grep'])
  assert.deepEqual([...failedBy(result).keys()], ['edit'])
  assert.equal(failedBy(result).get('edit').reason, 'register-failed')
  assert.match(failedBy(result).get('edit').detail, /needs output\.render/)
  assert.equal(result.ok, false)
})

test('applyCapabilities: a malformed definition from the provider is a register failure', () => {
  const { ctx } = fakeAgentCtx()
  const result = applyCapabilities(ctx, ['web'], {
    resolveTool: name => (name === 'web_search' ? { name } : fakeDefinition(name)),
  })
  assert.deepEqual(result.registered, ['web_fetch'])
  assert.equal(failedBy(result).get('web_search').reason, 'register-failed')
  assert.equal(result.ok, false)
})

test('applyCapabilities: a scope that already registered the tool is a skip, not a failure', () => {
  // `web_fetch` is already registered in the Agent's OWN scope. The host refuses the
  // duplicate ("already registered in this scope") — that is an already-applied tool,
  // not a missing one, and the rest of the catalog still lands.
  const { ctx, registered } = fakeAgentCtx({ own: ['web_fetch'] })
  const result = applyCapabilities(ctx, ['web'], { resolveTool: definitionsFor(['web_search', 'web_fetch']) })

  assert.deepEqual(registered, ['web_search'], 'only the tool the scope lacks is registered')
  assert.deepEqual(skippedNames(result), ['web_fetch'])
  assert.equal(result.skipped[0].reason, 'already-registered')
  assert.match(result.skipped[0].detail, /already registered in this scope/)
  assert.deepEqual(result.failed, [])
  assert.equal(result.ok, true)

  // And a repeat call is a no-op for both tools.
  const again = applyCapabilities(ctx, ['web'], { resolveTool: definitionsFor(['web_search', 'web_fetch']) })
  assert.deepEqual(again.registered, [])
  assert.deepEqual(again.skipped.map(entry => entry.reason), ['already-applied', 'already-applied'])
  assert.equal(again.ok, true)
})

test('applyCapabilities: a tool the scope already SERVES is skipped before registering', () => {
  // A global the scope never registers itself is visible to it; it is served already.
  const { ctx, registered } = fakeAgentCtx({ global: ['web_fetch'] })
  const result = applyCapabilities(ctx, ['web'], { resolveTool: definitionsFor(['web_search', 'web_fetch']) })

  assert.deepEqual(registered, ['web_search'])
  assert.equal(result.skipped[0].reason, 'already-registered')
  assert.equal(result.ok, true)
})

test('applyCapabilities rejects a definition whose name is not the requested tool', () => {
  // A provider that hands back `web_search_typo` for `web_search` would put a tool on the
  // surface under a name nobody declared, while `registered` reported the declared one —
  // and `ok` said the member is fine. The name is part of what was asked for.
  const { ctx, registered } = fakeAgentCtx()
  const result = applyCapabilities(ctx, ['web'], {
    resolveTool: name => fakeDefinition(name === 'web_search' ? 'web_search_typo' : name),
  })

  assert.deepEqual(registered, ['web_fetch'], 'the mismatched definition is not registered at all')
  assert.deepEqual(result.registered, ['web_fetch'])
  const entry = failedBy(result).get('web_search')
  assert.ok(entry, 'the name the caller declared is the one reported')
  assert.equal(entry.reason, 'name-mismatch')
  assert.match(entry.detail, /web_search_typo/)
  assert.equal(result.ok, false)
})

test('applyCapabilities rejects a definition with no name at all', () => {
  const { ctx, registered } = fakeAgentCtx()
  const result = applyCapabilities(ctx, ['todo'], { resolveTool: () => ({ output: { render: () => [] } }) })
  assert.deepEqual(registered, [])
  assert.equal(failedBy(result).get('todo_write').reason, 'name-mismatch')
  assert.equal(result.ok, false)
})

test('applyCapabilities accepts a factory whose definition carries the requested name', () => {
  const { ctx, registered } = fakeAgentCtx()
  const result = applyCapabilities(ctx, ['skills'], { resolveTool: () => () => fakeDefinition('skill') })
  assert.deepEqual(registered, ['skill'])
  assert.equal(result.ok, true)
})

test('applyCapabilities refuses an unknown id and registers nothing at all', () => {
  const { ctx, registered } = fakeAgentCtx()
  const error = (() => {
    try {
      applyCapabilities(ctx, ['files', 'nope'], { resolveTool: definitionsFor(['read']) })
    } catch (caught) {
      return caught
    }
    return undefined
  })()
  assert.ok(error)
  assert.match(error.message, /unknown capability/)
  assert.equal(error.code, 'unknown-capability', 'the code the @throws note promises')
  assert.match(error.message, /nope/)
  assert.deepEqual(registered, [])
})

test('toolsFor and isCapabilityId agree on which ids exist', () => {
  assert.equal(isCapabilityId('files'), true)
  assert.throws(() => toolsFor('files_typo'), (error) => error.code === 'unknown-capability')
})

test('applyCapabilities with no ids registers nothing and does not throw', () => {
  const { ctx, registered } = fakeAgentCtx()
  const result = applyCapabilities(ctx, [], { resolveTool: definitionsFor(['read']) })
  assert.deepEqual(registered, [])
  assert.deepEqual(result, { registered: [], skipped: [], failed: [], ok: true })
})

test('applyCapabilities without a tools service reports a distinct error code', () => {
  const error = (() => {
    try {
      applyCapabilities({}, ['files'])
    } catch (caught) {
      return caught
    }
    return undefined
  })()
  assert.ok(error, 'a ctx without tools is a programming error, not a silent no-op')
  assert.match(error.message, /tools/)
  assert.equal(error.code, 'no-tools-service')
})

test('applyCapabilities on a disposed ctx reports its own error code', () => {
  // A Cordis context whose plugin was disposed has no live `tools` accessor.
  const disposed = { get tools() { throw new Error('context disposed') } }
  const error = (() => {
    try {
      applyCapabilities(disposed, ['files'])
    } catch (caught) {
      return caught
    }
    return undefined
  })()
  assert.ok(error)
  assert.equal(error.code, 'context-unavailable')
  assert.ok(error.cause instanceof Error)
})

test('applyCapabilities passes the team skill directories to the skill tool factory', () => {
  const asked = []
  const seen = []
  const { ctx, registered } = fakeAgentCtx()
  const result = applyCapabilities(ctx, ['skills'], {
    skillDirs: ['C:/data/agent-team/skills'],
    resolveTool(name) {
      asked.push(name)
      return options => {
        seen.push(options)
        return fakeDefinition(name)
      }
    },
  })
  assert.deepEqual(asked, ['skill'])
  assert.deepEqual(seen, [{ skillDirs: ['C:/data/agent-team/skills'] }], 'the factory receives the directories')
  assert.deepEqual(registered, ['skill'])
  assert.equal(result.ok, true)
})

test('applyCapabilities: a factory that renames the tool is a name mismatch', () => {
  const { ctx, registered } = fakeAgentCtx()
  const result = applyCapabilities(ctx, ['skills'], { resolveTool: () => () => fakeDefinition('skill_v2') })
  assert.deepEqual(registered, [])
  assert.equal(failedBy(result).get('skill').reason, 'name-mismatch')
  assert.equal(result.ok, false)
})

test('applyCapabilities falls back to options.tools when no resolveTool is given', () => {
  const { ctx, registered } = fakeAgentCtx()
  const result = applyCapabilities(ctx, ['web'], { tools: [fakeDefinition('web_search')] })
  assert.deepEqual(registered, ['web_search'])
  assert.deepEqual([...failedBy(result).keys()], ['web_fetch'])
})

test('applyCapabilities also accepts a plain array of definitions as options.tools', () => {
  const { ctx, registered } = fakeAgentCtx()
  applyCapabilities(ctx, ['web'], { tools: [fakeDefinition('web_search'), fakeDefinition('web_fetch')] })
  assert.deepEqual(registered, ['web_search', 'web_fetch'])
})

test('applyCapabilities defaults the platform to process.platform', () => {
  const { ctx, registered } = fakeAgentCtx()
  applyCapabilities(ctx, ['shell'], { resolveTool: definitionsFor(['pwsh', 'bash']) })
  assert.deepEqual(registered, [process.platform === 'win32' ? 'pwsh' : 'bash'])
})

test('applyCapabilities reports every reason code from its documented set', () => {
  const { ctx } = fakeAgentCtx({ own: ['todo_write'] })
  const result = applyCapabilities(ctx, ['todo', 'web', 'files'], {
    resolveTool(name) {
      if (name === 'web_fetch') throw new Error('nope')
      if (name === 'edit' || name === 'grep' || name === 'glob') return { name } // malformed
      return fakeDefinition(name)
    },
  })
  assert.deepEqual(result.failed.map(entry => entry.name), ['edit', 'glob', 'grep', 'web_fetch'])
  for (const entry of result.failed) {
    assert.ok(FAIL_REASONS.has(entry.reason), `unexpected failure reason ${entry.reason}`)
    assert.equal(typeof entry.detail, 'string')
    assert.ok(entry.detail.length > 0)
  }
  for (const entry of result.skipped) assert.ok(SKIP_REASONS.has(entry.reason), `unexpected skip reason ${entry.reason}`)
  assert.equal(result.ok, false)
})

// ---------------------------------------------------------------------------
// restrictUnknownTools: only names the host can ACTUALLY mask.
// ---------------------------------------------------------------------------

test('restrictUnknownTools denies only the names that exist', () => {
  const { ctx, restricted, restrictedNames } = fakeAgentCtx({ global: ['plugin_manager', 'web_search'] })
  const result = restrictUnknownTools(ctx, ['plugin_manager', 'no_such_tool'])

  assert.equal(restricted.length, 1)
  assert.deepEqual(restricted[0].deny, ['plugin_manager'])
  assert.deepEqual(restrictedNames, ['plugin_manager'])
  assert.deepEqual(result, { denied: ['plugin_manager'], failed: [], unrestrictable: [], unknown: [], ok: true })
})

test('restrictUnknownTools keeps the order of the names it was given and drops the repeats', () => {
  const { ctx, restrictedNames } = fakeAgentCtx({ global: ['b_tool', 'a_tool', 'c_tool'] })
  restrictUnknownTools(ctx, ['c_tool', 'a_tool', 'c_tool', 'missing', 'b_tool'])
  assert.deepEqual(restrictedNames, ['c_tool', 'a_tool', 'b_tool'])
})

test('restrictUnknownTools calls restrict once with the whole filtered list', () => {
  const { ctx, restricted } = fakeAgentCtx({ global: ['a_tool', 'b_tool'] })
  restrictUnknownTools(ctx, ['a_tool', 'b_tool', 'nope'])
  assert.equal(restricted.length, 1, 'a single batch restrict when every name is known')
  assert.deepEqual(restricted[0].deny, ['a_tool', 'b_tool'])
})

test('restrictUnknownTools does not call restrict for an empty or fully unknown list', () => {
  for (const denyNames of [[], ['no_such_tool', 'also_missing']]) {
    const { ctx, restricted } = fakeAgentCtx({ global: ['plugin_manager'] })
    const result = restrictUnknownTools(ctx, denyNames)
    assert.equal(restricted.length, 0, JSON.stringify(denyNames))
    assert.deepEqual(result, { denied: [], failed: [], unrestrictable: [], unknown: [], ok: true })
  }
})

test('restrictUnknownTools never calls restrict when every name is already denied', () => {
  // The host accepts `deny: []` but it only appends a restriction that admits everything,
  // so a repeat call must reach neither the batch nor a per-name retry. This double
  // refuses an empty deny list (see fakeAgentCtx) — that is what makes "it was never
  // called" observable instead of merely "nothing changed".
  const { ctx } = fakeAgentCtx({ global: ['a_tool'] })
  const denies = []
  const realRestrict = ctx.tools.restrict
  ctx.tools.restrict = (config) => {
    denies.push(config)
    if (config.deny.length === 0) throw new Error('test double: empty deny list')
    return realRestrict(config)
  }
  assert.deepEqual(restrictUnknownTools(ctx, ['a_tool']), { denied: ['a_tool'], failed: [], unrestrictable: [], unknown: [], ok: true })
  assert.deepEqual(restrictUnknownTools(ctx, ['a_tool']), { denied: [], failed: [], unrestrictable: [], unknown: [], ok: true })
  assert.deepEqual(restrictUnknownTools(ctx, []), { denied: [], failed: [], unrestrictable: [], unknown: [], ok: true })
  assert.equal(denies.length, 1)
  assert.deepEqual(denies[0].deny, ['a_tool'])
})

test('restrictUnknownTools does not try an empty batch before falling back', () => {
  const { ctx } = fakeAgentCtx({ global: [] })
  const calls = []
  ctx.tools.restrict = (config) => {
    calls.push(config)
    if (config.deny.length === 0) throw new Error('test double: empty deny list')
    return () => {}
  }
  assert.deepEqual(restrictUnknownTools(ctx, ['ghost']), { denied: [], failed: [], unrestrictable: [], unknown: [], ok: true })
  assert.deepEqual(calls, [])
})

test('restrictUnknownTools falls back to one name at a time when the batch is refused', () => {
  // A batch can be refused for a reason that is NOT "this name is unmaskable" (here: the
  // host says something else entirely). The batch then fails as a whole, and the per-name
  // retry is what still masks the names that can be masked.
  const { ctx, restricted, restrictedNames } = fakeAgentCtx({ global: ['plugin_manager', 'web_search', 'team_post'] })
  const realRestrict = ctx.tools.restrict
  ctx.tools.restrict = (config) => {
    if (config.deny.includes('team_post')) throw new Error('restrict was refused: internal registry error')
    return realRestrict(config)
  }
  const warnings = []
  const result = restrictUnknownTools(ctx, ['plugin_manager', 'team_post', 'web_search'], { warn: message => warnings.push(message) })

  assert.deepEqual(result.denied, ['plugin_manager', 'web_search'])
  assert.deepEqual(result.failed, ['team_post'])
  assert.deepEqual(result.unrestrictable, [])
  assert.deepEqual(restrictedNames, ['plugin_manager', 'web_search'])
  assert.equal(restricted.length, 2, 'the fallback denies name by name')
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /team_post/)
})

test('restrictUnknownTools reports every name that could not be denied', () => {
  const { ctx, restrictedNames } = fakeAgentCtx({ global: ['a_tool', 'b_tool', 'c_tool'] })
  const realRestrict = ctx.tools.restrict
  ctx.tools.restrict = (config) => {
    if (config.deny.includes('a_tool') || config.deny.includes('c_tool')) throw new Error('refused')
    return realRestrict(config)
  }
  const result = restrictUnknownTools(ctx, ['a_tool', 'b_tool', 'c_tool'], { warn: () => {} })

  assert.deepEqual(result.denied, ['b_tool'])
  assert.deepEqual(result.failed, ['a_tool', 'c_tool'])
  assert.deepEqual(restrictedNames, ['b_tool'])
})

test('restrictUnknownTools still masks an inherited global that the catalog also declared', () => {
  // THE regression case. `schemas()` is `view(scope).visible`, which holds the inherited
  // global tools AND the scope's own registrations. `read` is a global; the catalog
  // declaring `files` must not turn it into a scope-local tool — otherwise a user's
  // `denyTools: ['read']` is dropped silently while `ok` says the member is fine.
  const { ctx } = fakeAgentCtx({ global: ['read', 'write', 'edit', 'glob', 'grep', 'plugin_manager'] })
  const applied = applyCapabilities(ctx, ['files'], { resolveTool: definitionsFor(['read', 'write', 'edit', 'glob', 'grep']) })
  assert.deepEqual(applied.skipped.map(entry => entry.reason), ['already-registered', 'already-registered', 'already-registered', 'already-registered', 'already-registered'], 'sanity: the globals are already served')

  const calls = []
  const realRestrict = ctx.tools.restrict
  ctx.tools.restrict = (config) => { calls.push(config.deny); return realRestrict(config) }
  const result = restrictUnknownTools(ctx, ['read', 'plugin_manager'])

  assert.deepEqual(result.denied, ['read', 'plugin_manager'], 'read MUST be masked')
  assert.deepEqual(result.unrestrictable, [])
  assert.deepEqual(result.failed, [])
  assert.deepEqual(calls, [['read', 'plugin_manager']])
  assert.equal(ctx.tools.schemas().some(schema => schema.name === 'read'), false, 'read is gone from the view')
})

test('restrictUnknownTools never claims a name the host cannot mask (own scope shadows global)', () => {
  // The name is served by the Agent's OWN scope AND by the global layer: the host ACCEPTS
  // `restrict({ deny: [name] })` (a global of that name exists) and hides NOTHING, because
  // the own registration is what the scope resolves. Reporting it as denied would tell the
  // caller a still-visible tool is hidden — so "no throw" must never be the evidence.
  const { ctx, restricted } = fakeAgentCtx({ global: ['plugin_manager', 'todo_write'] })
  // A sibling feature registered `todo_write` in the own scope; the global layer has a
  // tool of the same name, so the own registration shadows it.
  ctx.tools.register(fakeDefinition('todo_write'))
  // The host's exact shape for this case: a deny naming an own registration is ACCEPTED
  // and hides nothing; a deny of the plain global is accepted and really does hide it.
  const masks = new Set(['plugin_manager'])
  const realRestrict = ctx.tools.restrict
  ctx.tools.restrict = (config) => {
    if (config.deny.every(name => masks.has(name))) return realRestrict(config)
    restricted.push(config)
    return () => {}
  }

  const visible = () => ctx.tools.schemas().map(schema => schema.name)
  assert.equal(visible().includes('todo_write'), true, 'sanity: the own registration is what the scope resolves')

  const applied = applyCapabilities(ctx, ['todo'], { resolveTool: () => fakeDefinition('todo_write') })
  assert.deepEqual(applied.registered, [], 'sanity: the catalog finds it already there')
  assert.deepEqual(applied.skipped.map(entry => entry.name), ['todo_write'])

  const result = restrictUnknownTools(ctx, ['todo_write'])
  assert.equal(result.denied.includes('todo_write'), false, 'an accepted deny that hid nothing is not a deny')
  assert.deepEqual(result.unknown, ['todo_write'], 'it stays unresolved: the host gave no answer about the layer')
  assert.equal(result.ok, false, 'a requested name is still visible')
  assert.equal(restricted.length, 1, 'the deny was accepted')

  // The plain global is unaffected by this: asking alone still masks it for real.
  const plain = restrictUnknownTools(ctx, ['plugin_manager'])
  assert.deepEqual(plain.denied, ['plugin_manager'])
  assert.equal(plain.ok, true)
  assert.equal(visible().includes('plugin_manager'), false)
})

test('restrictUnknownTools confirms a deny by re-reading the view, not by the absence of a throw', () => {
  // The host accepted `restrict({ deny: ['ghost'] })` and the name is still there: that is
  // not a deny. (A sibling plugin may also re-register the name right after we mask it.)
  const { ctx } = fakeAgentCtx({ global: ['a_tool', 'b_tool'] })
  const visible = () => ctx.tools.schemas().map(schema => schema.name)
  ctx.tools.restrict = (config) => {
    // `b_tool` is "accepted" but never actually removed.
    return () => {}
  }
  const result = restrictUnknownTools(ctx, ['a_tool', 'b_tool'])
  assert.deepEqual(result.denied, [])
  assert.deepEqual(result.unknown, ['a_tool', 'b_tool'])
  assert.equal(result.ok, false)
  assert.equal(visible().includes('a_tool'), true)

  // Once the view really loses them, they are confirmed.
  const { ctx: ctx2 } = fakeAgentCtx({ global: ['a_tool', 'b_tool'] })
  const confirmed = restrictUnknownTools(ctx2, ['a_tool', 'b_tool'])
  assert.deepEqual(confirmed.denied, ['a_tool', 'b_tool'])
  assert.deepEqual(confirmed.unknown, [])
  assert.equal(confirmed.ok, true)
  assert.equal(ctx2.tools.schemas().some(schema => schema.name === 'a_tool'), false)
})

test('restrictUnknownTools falls back to the host answer when the view cannot be re-read', () => {
  // No `schemas()`: the re-read is impossible, so an accepted deny is taken at its word —
  // and the comment in the implementation says so instead of pretending otherwise.
  const denied = new Set()
  const ctx = {
    tools: {
      register: () => () => {},
      restrict: (config) => { for (const name of config.deny) denied.add(name); return () => {} },
    },
  }
  const result = restrictUnknownTools(ctx, ['a_tool'], { knownNames: ['a_tool'] })
  assert.deepEqual(result.denied, ['a_tool'])
  assert.deepEqual(result.unknown, [])
  assert.equal(result.ok, true)
})

test('restrictUnknownTools refuses a name the host says it cannot mask, without failing', () => {
  // The batch is refused for a reason that is not "this name is unmaskable" (a registry
  // error), so the per-name retry runs; that retry is granted for the maskable name only.
  const { ctx, restricted, restrictedNames } = fakeAgentCtx({ global: ['plugin_manager', 'web_search', 'team_post'] })
  const realRestrict = ctx.tools.restrict
  ctx.tools.restrict = (config) => {
    if (config.deny.includes('team_post')) throw new Error('restrict was refused: internal registry error')
    return realRestrict(config)
  }
  const warnings = []
  const result = restrictUnknownTools(ctx, ['plugin_manager', 'team_post', 'web_search'], { warn: message => warnings.push(message) })

  assert.deepEqual(result.denied, ['plugin_manager', 'web_search'])
  assert.deepEqual(result.failed, ['team_post'])
  // Nothing could establish where `team_post` lives, so it is not claimed either way.
  assert.deepEqual(result.unrestrictable, [])
  assert.deepEqual(result.unknown, ['team_post'])
  assert.equal(result.ok, false, 'a name the caller asked to hide is still visible')
  assert.deepEqual(restrictedNames, ['plugin_manager', 'web_search'])
  assert.equal(restricted.length, 2, 'the fallback denies name by name')
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /team_post/)
})

test('restrictUnknownTools tells a dead context apart from a refused restriction', () => {
  // The host throws a different sentence when the ctx is no longer scoped. That is not
  // evidence about the name: it stays unresolved, and `ok` says so.
  const { ctx } = fakeAgentCtx({ global: ['a_tool'] })
  ctx.tools.restrict = () => { throw new Error('tools.restrict() requires a scoped context (agent.ctx)') }
  const warnings = []
  const result = restrictUnknownTools(ctx, ['a_tool'], { warn: message => warnings.push(message) })
  assert.deepEqual(result, { denied: [], failed: ['a_tool'], unrestrictable: [], unknown: ['a_tool'], ok: false })
  assert.equal(warnings.length, 1)
})

test('restrictUnknownTools reports every asked name as unknown when it cannot restrict at all', () => {
  // No `restrict` on the service: nothing can be hidden. Which names were served is not
  // knowable here, so all of them are unresolved — claiming `ok` would say "nothing needed
  // hiding", which is exactly what this function exists to prevent.
  const tools = { register: () => {}, schemas: () => [{ name: 'a_tool' }, { name: 'b_tool' }] }
  const result = restrictUnknownTools({ tools }, ['a_tool', 'not_served'])
  assert.deepEqual(result, { denied: [], failed: [], unrestrictable: [], unknown: ['a_tool', 'not_served'], ok: false })

  // With the served set injected, only the served names are unresolved.
  const injected = restrictUnknownTools({ tools }, ['a_tool', 'not_served'], { knownNames: ['a_tool', 'b_tool'] })
  assert.deepEqual(injected.unknown, ['a_tool'])
  assert.equal(injected.ok, false)
})

test('restrictUnknownTools treats names this module registered as unmaskable', () => {
  // The composed call: applyCapabilities registers `web_fetch` into the own scope, and the
  // same ctx then asks to deny it along with an inherited global. Only the global goes —
  // and because the scope's own layer is not restrictable, a batch naming `web_fetch`
  // would be refused by the host, so it must never be sent and never claimed.
  const { ctx, restricted, restrictedNames, ownNames } = fakeAgentCtx({ global: ['plugin_manager'] })
  const applied = applyCapabilities(ctx, ['web'], { resolveTool: definitionsFor(['web_search', 'web_fetch']) })
  assert.deepEqual(applied.registered, ['web_search', 'web_fetch'], 'sanity: both tools were registered by us')

  // A stricter double, closer to the host: a name in the scope's OWN layer is not in
  // `restrictableNames`, so a batch that names it is refused outright and a lone attempt
  // fails too. Every attempt is recorded, which is how "it was never sent" becomes visible.
  const attempted = []
  const realRestrict = ctx.tools.restrict
  ctx.tools.restrict = (config) => {
    attempted.push([...config.deny])
    const local = config.deny.filter(name => ownNames.has(name))
    if (local.length > 0) {
      throw new Error(`tools.restrict() names unknown global tool ${local.map(n => `"${n}"`).join(', ')}`)
    }
    return realRestrict(config)
  }
  const result = restrictUnknownTools(ctx, ['web_fetch', 'plugin_manager'])

  assert.deepEqual(result.denied, ['plugin_manager'])
  assert.deepEqual(result.unrestrictable, ['web_fetch'])
  assert.deepEqual(result.unknown, [])
  assert.equal(result.ok, true)
  assert.deepEqual(attempted, [['plugin_manager']], 'web_fetch never reaches restrict')
  assert.deepEqual(restrictedNames, ['plugin_manager'])
})

test('restrictUnknownTools warns through the injected logger only', () => {
  const { ctx } = fakeAgentCtx({ global: ['a_tool', 'b_tool'] })
  ctx.tools.schemas = () => [{ name: 'a_tool' }, { name: 'b_tool' }]
  ctx.tools.restrict = () => { throw new Error('restrict refused for an unrelated reason') }
  const original = console.warn
  const seen = []
  console.warn = (...args) => seen.push(args)
  try {
    const result = restrictUnknownTools(ctx, ['a_tool', 'b_tool'])
    assert.deepEqual(result, { denied: [], failed: ['a_tool', 'b_tool'], unrestrictable: [], unknown: ['a_tool', 'b_tool'], ok: false })
  } finally {
    console.warn = original
  }
  assert.deepEqual(seen, [], 'the default warn is silent; the caller passes a logger')
})

test('restrictUnknownTools accepts a host refusal in the wording T-4 measured', () => {
  // `tools.restrict() names unknown global tool "X"; known global tools: …` — the prefix
  // is what identifies the verdict, whatever the host appends after it.
  const { ctx } = fakeAgentCtx({ global: ['plugin_manager', 'secret_tool'] })
  const realRestrict = ctx.tools.restrict
  ctx.tools.restrict = (config) => {
    if (config.deny.includes('secret_tool')) {
      throw new Error('tools.restrict() names unknown global tool "secret_tool"; known global tools: plugin_manager')
    }
    return realRestrict(config)
  }
  const result = restrictUnknownTools(ctx, ['plugin_manager', 'secret_tool'], { warn: () => {} })
  assert.deepEqual(result.denied, ['plugin_manager'])
  assert.deepEqual(result.unrestrictable, ['secret_tool'])
  assert.deepEqual(result.unknown, [])
  assert.equal(result.ok, true)

  // Remembered: a later call does not send it again, and does not have to ask.
  let calls = 0
  const layered = ctx.tools.restrict
  ctx.tools.restrict = (config) => { calls += 1; return layered(config) }
  const later = restrictUnknownTools(ctx, ['secret_tool'])
  assert.deepEqual(later, { denied: [], failed: [], unrestrictable: ['secret_tool'], unknown: [], ok: true })
  assert.equal(calls, 0, 'a name the host refused is not sent again')
})

test('restrictUnknownTools prefers injected knownNames over schemas()', () => {
  // `schemas()` says nothing is served; `knownNames` says two names are. The names are
  // then SENT (the injected list was the one read), and the re-read of the (contradictory)
  // view is what decides the verdict.
  const fake = fakeAgentCtx({ global: ['a_tool', 'b_tool'] })
  fake.ctx.tools.schemas = () => []
  const result = restrictUnknownTools(fake.ctx, ['a_tool', 'b_tool'], { knownNames: ['a_tool', 'b_tool'] })
  assert.deepEqual(fake.restrictedNames, ['a_tool', 'b_tool'])
  assert.equal(result.denied.length + result.unknown.length, 2, 'they were sent, so they are decided')
})

test('restrictUnknownTools with a fully unknown injected knownNames list still calls nothing', () => {
  const { ctx, restricted } = fakeAgentCtx({ global: ['a_tool'] })
  const result = restrictUnknownTools(ctx, ['a_tool'], { knownNames: [] })
  assert.equal(restricted.length, 0)
  assert.deepEqual(result, { denied: [], failed: [], unrestrictable: [], unknown: [], ok: true })
})

test('restrictUnknownTools with no tools service leaves every asked name unresolved', () => {
  // Nothing can even be inspected: an empty result would claim "nothing needed hiding".
  assert.deepEqual(restrictUnknownTools({}, ['a_tool']), { denied: [], failed: [], unrestrictable: [], unknown: ['a_tool'], ok: false })
  assert.deepEqual(restrictUnknownTools({}, []), { denied: [], failed: [], unrestrictable: [], unknown: [], ok: true })
})

test('restrictUnknownTools on a disposed ctx leaves every asked name unresolved', () => {
  // The `tools` accessor itself throws — the ctx is gone, so which names were served is
  // unknowable and nothing may be reported as hidden.
  const disposed = { get tools() { throw new Error('context disposed') } }
  assert.deepEqual(
    restrictUnknownTools(disposed, ['a_tool', 'b_tool']),
    { denied: [], failed: [], unrestrictable: [], unknown: ['a_tool', 'b_tool'], ok: false },
  )
  assert.deepEqual(restrictUnknownTools(disposed, []), { denied: [], failed: [], unrestrictable: [], unknown: [], ok: true })
})

test('restrictUnknownTools is idempotent: the same names are denied once', () => {
  const { ctx, restrictedNames } = fakeAgentCtx({ global: ['a_tool'] })
  restrictUnknownTools(ctx, ['a_tool'])
  const second = restrictUnknownTools(ctx, ['a_tool'])
  assert.deepEqual(restrictedNames, ['a_tool'])
  assert.deepEqual(second, { denied: [], failed: [], unrestrictable: [], unknown: [], ok: true })
})

// ---------------------------------------------------------------------------
// 2026-12-04：能力工具挂在 **agent preset 作用域**里，读时必须带上 scope
// ---------------------------------------------------------------------------

test('★ applyCapabilities 把 scope 交给 schemas() 与 resolveTool()（缺了就是九个工具全 no-definition）', () => {
  const scope = { id: 'agent-scope' }
  const calls = []
  // 模拟真宿主：不带 scope 只能看到部署级全局（这里故意一个都没有）；带 scope 才有 fs 工具。
  const agentTools = [{ name: 'read' }, { name: 'write' }]
  const definition = (name) => ({
    name,
    description: name,
    parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'object' }, render: () => [] },
  })
  const ctx = {
    tools: {
      registered: [],
      register(def) { this.registered.push(def.name); return () => {} },
      schemas(scopeArg) { calls.push(['schemas', scopeArg]); return scopeArg === scope ? agentTools : [] },
    },
  }
  const result = applyCapabilities(ctx, ['files'], {
    scope,
    resolveTool: (name, scopeArg) => {
      calls.push(['resolve', name, scopeArg])
      return scopeArg === scope ? definition(name) : undefined
    },
  })
  assert.deepEqual(result.failed, [], '带上 scope 之后不该再有 no-definition')
  // 这个作用域本来就服务 `read` / `write`（宿主会拒重复注册）→ 跳过；其余三个新注册。
  assert.deepEqual(ctx.tools.registered, ['edit', 'glob', 'grep'])
  assert.deepEqual(result.skipped.map((entry) => entry.name), ['read', 'write'])
  assert.ok(calls.every((call) => call[call.length - 1] === scope), `每次读取都要带同一个 scope：${JSON.stringify(calls)}`)
})

test('★ 不带 scope 时维持旧行为（全局视图）：fs 工具读不到 → 记 no-definition，不崩', () => {
  const ctx = {
    tools: {
      registered: [],
      register(def) { this.registered.push(def.name); return () => {} },
      schemas() { return [] },
    },
  }
  const result = applyCapabilities(ctx, ['files'], { resolveTool: () => undefined })
  assert.equal(result.ok, false)
  assert.ok(result.failed.every((entry) => entry.reason === 'no-definition'))
})
