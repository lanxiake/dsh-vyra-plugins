/**
 * The capability catalog (spec §3.5): which tools an agent gets, by name.
 *
 * A member is not handed a preset file to parse — it is created by us, so we hold its
 * `agentCtx` (spec §4.2) and decide its tool surface there:
 *
 *   - In `setup(agentCtx)`, every tool the declared capabilities name is registered in
 *     the Agent's own scope. Not registering a tool IS "no such tool" — the spec's
 *     "delete the line, do not deny it" (`[S]` studymate `agent.cordis.yml:15-16`).
 *   - `tools.restrict({ deny })` then masks inherited GLOBAL tools as a backstop. It can
 *     only name tools the scope INHERITS: its `known` set is `view(scope).restrictableNames`,
 *     built from inherited layers alone (`@deepseek-ai/dsh-tools` `src/index.ts:179-183`
 *     and `:209-213` of the installed 0.2.2-rc.5 asar). A name in the Agent's own scope is
 *     not in that set — and because a nearer registration shadows a farther one
 *     (`:219-225`), such a name stays visible however it is restricted. Naming one fails
 *     the whole batch (T-4, measured), hence `restrictUnknownTools`'s filter and per-name
 *     fallback.
 *
 * ## Definitions are injected, and the "skill" row is a pass-through
 *
 * `register(def)` takes a COMPLETE definition (`output: { schema, render }`);
 * `definitions()` / `schemas()` hand back projected schemas that cannot be registered,
 * and the host has no "forward this name from another scope" API. So this module never
 * looks definitions up itself. `resolveTool(name)` is **an interface this plugin defines**
 * (not a host API), and `options.tools` is the fallback container it reads from; when the
 * provider returns a function it is called as a factory, which is also this plugin's own
 * convention. Binding real host definitions to a live `agentCtx` is materialize's job
 * (spec §4.2 / Task 10), not the catalog's.
 *
 * The `skills` row is a pass-through and nothing more. The host's `skill` tool is a
 * module-level definition registered by `@deepseek-ai/dsh-tool-skill` (`apply`, which
 * registers `defineTool({ name: 'skill', … })` at `src/index.ts:80-85`); its `Config`
 * accepts only `catalogDescriptionMaxLength` (`src/index.ts:64-72`). Skill ROOTS come
 * from a different plugin — `@deepseek-ai/dsh-skill-filesystem`'s `Config.customSkillDirs`
 * (`src/index.ts:80`, applied at `:168` / `:260`). So the host `skill` tool does NOT take
 * `skillDirs`: this module only forwards them to the factory a provider may hand back,
 * and how (or whether) they reach a live skill catalog is Task 10's decision. There is no
 * fake skill tool here to make that look solved.
 *
 * @module dsh-vyra-agent-team/members/capabilities
 */

/**
 * Capability id -> the tools it grants, transcribed from spec §3.5.
 *
 * `shell` holds BOTH shells because which one exists is the host platform's decision;
 * `toolsFor` resolves it. Nothing else here depends on the platform.
 * @type {ReadonlyArray<{ id: string, label: { zh: string, en: string }, tools: ReadonlyArray<string> }>}
 */
export const CAPABILITIES = Object.freeze([
  Object.freeze({
    id: 'files',
    label: Object.freeze({ zh: '文件读写', en: 'Files' }),
    tools: Object.freeze(['read', 'write', 'edit', 'glob', 'grep']),
  }),
  Object.freeze({
    id: 'shell',
    label: Object.freeze({ zh: '命令行', en: 'Shell' }),
    tools: Object.freeze(['pwsh', 'bash']),
  }),
  Object.freeze({
    id: 'jobs',
    label: Object.freeze({ zh: '后台任务', en: 'Jobs' }),
    tools: Object.freeze(['job_list', 'job_output', 'job_kill']),
  }),
  Object.freeze({
    id: 'web',
    label: Object.freeze({ zh: '联网检索', en: 'Web' }),
    tools: Object.freeze(['web_search', 'web_fetch']),
  }),
  Object.freeze({
    id: 'skills',
    label: Object.freeze({ zh: '技能', en: 'Skills' }),
    tools: Object.freeze(['skill']),
  }),
  Object.freeze({
    id: 'todo',
    label: Object.freeze({ zh: '待办清单', en: 'To-do list' }),
    tools: Object.freeze(['todo_write']),
  }),
])

/**
 * The six ids, in catalog order — what a capability list may be validated against.
 * @type {ReadonlyArray<string>}
 */
export const CAPABILITY_IDS = Object.freeze(CAPABILITIES.map(capability => capability.id))

/** id -> catalog row. */
const BY_ID = new Map(CAPABILITIES.map(capability => [capability.id, capability]))

/** The shell a POSIX platform serves. */
const POSIX_SHELL = 'bash'

/**
 * Stable reason codes for `skipped` — a tool that is already in place. The caller
 * branches on these, so they are part of the interface, not a log message.
 * @type {Readonly<Record<string, string>>}
 */
export const SKIP_REASON = Object.freeze({
  /** This ctx already ran `applyCapabilities` for the tool. */
  ALREADY_APPLIED: 'already-applied',
  /** The scope already serves the tool (its own registration, or a global of that name). */
  ALREADY_REGISTERED: 'already-registered',
})

/**
 * Stable reason codes for `failed` — a declared tool that is NOT in place. A caller that
 * must fail closed (Task 10: may this member be created?) reads `ok`, and these say why.
 * @type {Readonly<Record<string, string>>}
 */
export const FAIL_REASON = Object.freeze({
  /** The provider has no definition for this name. */
  NO_DEFINITION: 'no-definition',
  /** The provider threw. */
  RESOLVE_FAILED: 'resolve-failed',
  /** The host refused the definition. */
  REGISTER_FAILED: 'register-failed',
})

/**
 * Whether `id` names a capability in the catalog.
 * @param {unknown} id
 * @returns {boolean}
 */
export function isCapabilityId(id) {
  return typeof id === 'string' && BY_ID.has(id)
}

/**
 * The tool names one capability grants on a given platform, in declaration order.
 *
 * `shell` collapses to the one shell the platform serves: `pwsh` on Windows, `bash`
 * anywhere else.
 * @param {string} id
 * @param {string} [platform]  a `process.platform` value
 * @returns {string[]}
 * @throws {Error} `unknown capability` for an id outside the catalog
 */
export function toolsFor(id, platform = process.platform) {
  const capability = BY_ID.get(id)
  if (capability === undefined) throw new Error(`unknown capability: ${String(id)}`)
  if (capability.id !== 'shell') return [...capability.tools]
  return [platform === 'win32' ? 'pwsh' : POSIX_SHELL]
}

/**
 * The catalog rows `ids` names, deduplicated by id and in CATALOG order (not caller
 * order), so a session's tool list does not depend on how its declaration was typed.
 * @param {Iterable<unknown>} ids
 * @returns {{ id: string, label: object, tools: ReadonlyArray<string> }[]}
 * @throws {Error} `unknown capability` — thrown before anything is registered
 */
function resolveCatalog(ids) {
  const wanted = new Set()
  for (const id of ids ?? []) {
    if (!BY_ID.has(id)) throw new Error(`unknown capability: ${String(id)}`)
    wanted.add(id)
  }
  return CAPABILITIES.filter(capability => wanted.has(capability.id))
}

/**
 * Where a tool definition comes from: the caller's provider, or a container (Map, array,
 * or an object keyed by name) in `options.tools`. This lookup is this plugin's own
 * convention — the host has no equivalent.
 * @param {{ resolveTool?: (name: string) => unknown, tools?: unknown }} options
 * @returns {(name: string) => unknown}
 */
function definitionLookup(options) {
  if (typeof options.resolveTool === 'function') return options.resolveTool
  const source = options.tools
  if (source === undefined || source === null) return () => undefined
  if (typeof source.get === 'function') return name => source.get(name)
  if (Array.isArray(source)) return name => source.find(definition => definition?.name === name)
  return name => (typeof source === 'object' ? source[name] : undefined)
}

/**
 * The wording of an "already there" skip: the host's own sentence, so a reader sees what
 * the host would have said had the registration been attempted.
 */
function alreadyRegisteredDetail(name) {
  return `tool "${name}" is already registered in this scope`
}

/**
 * Whether the scope currently serves a name, i.e. whether the host would refuse to
 * register it again.
 * @param {object} tools
 * @param {string} name
 * @returns {boolean}
 */
function viewServes(tools, name) {
  if (typeof tools.schemas !== 'function') return false
  try {
    return schemaNames(tools.schemas()).includes(name)
  } catch {
    return false
  }
}

/**
 * The tools service of one Agent ctx, read ONCE.
 *
 * Reading `agentCtx.tools` again later can take a different route (a test double, a
 * proxy, a lazily mounted service), and then the registration ledger and the masking
 * guard would disagree about the same ctx. Everything downstream shares this one
 * reference.
 * @param {object} agentCtx
 * @returns {{ tools: object, served: Set<string> | null }}
 *   `served` is the set `schemas()` reported at read time, or `null` when the scope
 *   cannot enumerate — the same answer the later `alreadyServes` check would give.
 */
function readCtx(agentCtx) {
  let tools
  try {
    tools = agentCtx?.tools
  } catch (error) {
    throw codedError('context-unavailable', 'applyCapabilities: the agent context is no longer usable (disposed?)', { cause: error })
  }
  if (typeof tools?.register !== 'function') {
    throw codedError('no-tools-service', 'applyCapabilities: agentCtx.tools.register is not available')
  }
  let served = null
  if (typeof tools.schemas === 'function') {
    try {
      served = new Set(schemaNames(tools.schemas()))
    } catch {
      served = null
    }
  }
  return { tools, served }
}

/** The names a `schemas()` result carries, dropping anything malformed. */
function schemaNames(schemas) {
  return (schemas ?? []).map(schema => schema?.name).filter(name => typeof name === 'string')
}

/** An `Error` carrying a stable `code`, and the original as `cause`. */
function codedError(code, message, { cause } = {}) {
  const error = new Error(message)
  error.code = code
  if (cause !== undefined) error.cause = cause
  return error
}

/** The human half of an error, for a `detail` or a warn line. */
function messageOf(error) {
  return String(error?.message ?? error)
}

/**
 * The per-`agentCtx` record of what this module put in the Agent's OWN scope, so a
 * second call is a no-op. WeakMap keyed by ctx: the record dies with the ctx and never
 * outlives it.
 *
 * `registered` is ALSO what tells `restrictUnknownTools` which names the host cannot
 * mask: a name in the Agent's own scope is outside `restrictableNames`.
 * @type {WeakMap<object, { applied: Set<string>, registered: Set<string> }>}
 */
const LEDGERS = new WeakMap()

/**
 * Names each ctx serves from its OWN scope without this module having put them there
 * (a sibling plugin's registration, or a global the scope shadows). Kept beside the
 * ledger because it has a different owner: `applyCapabilities` learns it, and
 * `restrictUnknownTools` reads it, but neither runs first.
 * @type {WeakMap<object, Set<string>>}
 */
const OWN_SCOPE = new WeakMap()

/** The ctx key both records are kept under. */
function ctxKey(agentCtx, tools) {
  return typeof agentCtx === 'object' && agentCtx !== null ? agentCtx : tools
}

/**
 * The ledger for one ctx.
 * @param {object} agentCtx
 * @param {object} tools
 * @returns {{ applied: Set<string>, registered: Set<string> }}
 */
function ledgerFor(agentCtx, tools) {
  const key = ctxKey(agentCtx, tools)
  let ledger = LEDGERS.get(key)
  if (ledger === undefined) {
    ledger = { applied: new Set(), registered: new Set() }
    LEDGERS.set(key, ledger)
  }
  return ledger
}

/**
 * The own-scope names of one ctx, created on first use.
 * @param {object} agentCtx
 * @param {object} tools
 * @returns {Set<string>}
 */
function ownScopeLedgerFor(agentCtx, tools) {
  const key = ctxKey(agentCtx, tools)
  let names = OWN_SCOPE.get(key)
  if (names === undefined) {
    names = new Set()
    OWN_SCOPE.set(key, names)
  }
  return names
}

/**
 * Whether one name is served from the Agent's OWN scope, and so cannot be masked.
 *
 * Two sources: what this module registered, and what `applyCapabilities` learned a sibling
 * had registered (it hits "already registered in this scope"). The host cannot be asked
 * the general question: `scopeOf(ctx)` reads a private symbol on the ctx
 * (`dsh-scope/src/index.ts:154-156`), so `tools.get(name, scope)` is out of reach, and a
 * name that is merely SERVED says nothing about which layer serves it. Being conservative
 * is what matters here — an unlisted own registration stays in the batch, where the host's
 * answer (accept, or refuse the whole batch) is the truth.
 * @returns {boolean}
 */
function isKnownOwnScope(ledger, ownNames, name) {
  return ledger.registered.has(name) || ownNames.has(name)
}

/**
 * Registers, on one Agent's ctx, the tools of the declared capabilities.
 *
 * Per capability in catalog order, per tool in declaration order: look the definition
 * up, register it, note the name. Two outcomes are told apart, because they mean opposite
 * things to the caller:
 *
 *   - `skipped` — the tool is in place and always was (`already-applied` on a repeat call,
 *     `already-registered` when the scope already serves it). Not a problem.
 *   - `failed`  — a DECLARED tool is missing: no definition, a provider that threw, or a
 *     definition the host refused. `ok` is false whenever `failed` is non-empty, so a
 *     caller that must fail closed (Task 10 deciding whether to materialize the member)
 *     has one flag to read instead of comparing lists.
 *
 * One missing tool never costs the agent the rest of its tool set: the loop records and
 * continues. Nothing remembers disposers here: they belong to the Agent's own lifecycle,
 * which disposes the scope with it.
 * @param {object} agentCtx  the ctx handed to `agents.create({ setup })`
 * @param {ReadonlyArray<unknown>} capabilityIds
 * @param {{
 *   resolveTool?: (name: string) => unknown,
 *   tools?: unknown,
 *   platform?: string,
 *   skillDirs?: string[],
 * }} [options]
 *   `resolveTool(name)` is the injected definition provider (this plugin's interface);
 *   `options.tools` is the fallback container it reads from. `platform` defaults to
 *   `process.platform`. `skillDirs` are the team's skill directories, handed to the
 *   factory when that is what `resolveTool` returns — forwarded only, see the module note.
 * @returns {{
 *   registered: string[],
 *   skipped: { name: string, reason: string, detail?: string }[],
 *   failed: { name: string, reason: string, detail: string }[],
 *   ok: boolean,
 * }}
 * @throws {Error} `unknown capability` (code `unknown-capability`), `no-tools-service`,
 *   or `context-unavailable` — all before anything is registered
 */
export function applyCapabilities(agentCtx, capabilityIds, options = {}) {
  const catalog = resolveCatalog(capabilityIds)
  const { tools, served } = readCtx(agentCtx)
  const resolveTool = definitionLookup(options ?? {})
  const platform = options?.platform ?? process.platform
  const ledger = ledgerFor(agentCtx, tools)
  // Served BEFORE anything of this call registers can only come from the own scope (an
  // inherited global yields to a nearer `register`), so it is scope-local. Snapshot it
  // first; from here on every name in the view may be one of ours.
  const preexisting = new Set(served ?? [])
  let placedAny = false

  const result = { registered: [], skipped: [], failed: [], ok: true }
  for (const capability of catalog) {
    for (const name of toolsFor(capability.id, platform)) {
      if (ledger.applied.has(name)) {
        result.skipped.push({ name, reason: SKIP_REASON.ALREADY_APPLIED })
        continue
      }
      // The scope may already serve the name without this module having put it there
      // (another plugin registered it in the same Agent scope). The host would refuse
      // the duplicate and the tool IS available, so ask before registering: the result
      // then says "already registered" instead of turning a working tool into a failure.
      const alreadyServed = placedAny ? viewServes(tools, name) : preexisting.has(name)
      if (alreadyServed) {
        ledger.applied.add(name)
        ledger.registered.add(name)
        // Tell the masking guard which names are scope-local: those seen before this call
        // registered anything, and those the host refused as a duplicate below.
        if (preexisting.has(name)) ownScopeLedgerFor(agentCtx, tools).add(name)
        result.skipped.push({ name, reason: SKIP_REASON.ALREADY_REGISTERED, detail: alreadyRegisteredDetail(name) })
        continue
      }
      let definition
      try {
        definition = resolveTool(name)
      } catch (error) {
        result.failed.push({ name, reason: FAIL_REASON.RESOLVE_FAILED, detail: messageOf(error) })
        continue
      }
      if (definition === undefined || definition === null) {
        result.failed.push({ name, reason: FAIL_REASON.NO_DEFINITION, detail: 'the definition provider returned nothing for this tool' })
        continue
      }
      // A provider may hand back a factory when the definition depends on the caller
      // (the `skill` tool would take the team's extra skill directories).
      if (typeof definition === 'function') {
        try {
          definition = definition(capability.id === 'skills' ? { skillDirs: options?.skillDirs } : {})
        } catch (error) {
          result.failed.push({ name, reason: FAIL_REASON.RESOLVE_FAILED, detail: messageOf(error) })
          continue
        }
      }
      try {
        tools.register(definition)
      } catch (error) {
        const detail = messageOf(error)
        // The host refuses a duplicate: the name is already in this scope, so the tool
        // IS available — and it is NOT something we registered, hence also not maskable.
        if (/already registered/i.test(detail)) {
          ledger.applied.add(name)
          ownScopeLedgerFor(agentCtx, tools).add(name)
          result.skipped.push({ name, reason: SKIP_REASON.ALREADY_REGISTERED, detail })
        } else {
          result.failed.push({ name, reason: FAIL_REASON.REGISTER_FAILED, detail })
        }
        continue
      }
      ledger.applied.add(name)
      ledger.registered.add(name)
      ownScopeLedgerFor(agentCtx, tools).add(name)
      placedAny = true
      result.registered.push(name)
    }
  }
  result.ok = result.failed.length === 0
  return result
}

/**
 * Names this ctx has already been denied, so a repeated call has nothing left to mask.
 * @type {WeakMap<object, Set<string>>}
 */
const DENIED = new WeakMap()

/**
 * Masks inherited global tools on one Agent's ctx — the backstop half of spec §3.5.
 *
 * What may be named is `restrictableNames`: the names the scope INHERITS (host
 * `src/index.ts:209-213`). What `schemas()` reports is broader — it also holds the
 * scope's own registrations (`:219-225`) — so the served list is only an upper bound.
 * This function therefore denies the intersection of "served" and "not registered in
 * this scope", i.e. it only names names the host is known to accept. A name that is
 * served but cannot be masked comes back in `unrestrictable` rather than being reported
 * as denied: a caller told "denied" would believe a still-visible tool is hidden.
 *
 * A batch that the host refuses anyway (a stale view, a name registered by someone else)
 * is retried one name at a time (`[S]` ds-bot `tools.js:2067-2082`); what still fails is
 * reported in `failed` and warned about, never thrown. An empty list is never sent: it
 * has nothing to mask, and `restrict({ deny: [] })` would append a restriction that
 * admits everything — a layer with no effect.
 * @param {object} agentCtx
 * @param {ReadonlyArray<string>} denyNames
 * @param {{ knownNames?: Iterable<string>, warn?: (message: string) => void }} [options]
 *   `knownNames` overrides the `schemas()` probe; `warn` defaults to silent, so a caller
 *   passes its own logger rather than writing to the console of whatever process it is in.
 * @returns {{ denied: string[], failed: string[], unrestrictable: string[] }}
 */
export function restrictUnknownTools(agentCtx, denyNames, options = {}) {
  let tools
  try {
    tools = agentCtx?.tools
  } catch {
    // A disposed ctx cannot be masked; a caller that wanted a restriction will see an
    // empty `denied` rather than an exception from a backstop.
    return { denied: [], failed: [], unrestrictable: [] }
  }
  if (typeof tools?.restrict !== 'function') return { denied: [], failed: [], unrestrictable: [] }

  let served
  if (options?.knownNames !== undefined && options?.knownNames !== null) {
    served = new Set(options.knownNames)
  } else {
    let schemas = []
    try {
      schemas = (typeof tools.schemas === 'function' ? tools.schemas() : undefined) ?? []
    } catch {
      schemas = []
    }
    served = new Set(schemaNames(schemas))
  }

  const key = ctxKey(agentCtx, tools)
  const ledger = ledgerFor(agentCtx, tools)
  const ownNames = ownScopeLedgerFor(agentCtx, tools)
  const denied = DENIED.get(key) ?? new Set()
  DENIED.set(key, denied)

  const result = { denied: [], failed: [], unrestrictable: [] }
  const names = []
  const seen = new Set()
  for (const name of denyNames ?? []) {
    if (typeof name !== 'string' || name === '' || seen.has(name)) continue
    seen.add(name)
    if (!served.has(name)) continue
    // Served from the Agent's own scope: a nearer registration shadows a farther one
    // (`dsh-tools/src/index.ts:219-225`), so the global tool of that name is not visible
    // to be masked and the OWN tool cannot be masked at all. `restrict` may well accept
    // the name — a global of that name exists — and then hide nothing, which is exactly
    // the lie this branch avoids telling: the tool is still there, so it is reported as
    // unmaskable, never as denied, and never sent.
    if (isKnownOwnScope(ledger, ownNames, name)) {
      result.unrestrictable.push(name)
      continue
    }
    if (denied.has(name)) continue
    names.push(name)
  }
  if (names.length === 0) return result

  const warn = typeof options?.warn === 'function' ? options.warn : () => {}

  const attempt = (batch) => {
    try {
      tools.restrict({ deny: batch })
      return undefined
    } catch (error) {
      return messageOf(error)
    }
  }

  const batchFailure = attempt(names)
  if (batchFailure === undefined) {
    for (const name of names) denied.add(name)
    return { denied: names, failed: [], unrestrictable: result.unrestrictable }
  }

  for (const name of names) {
    const refused = attempt([name])
    if (refused === undefined) {
      denied.add(name)
      result.denied.push(name)
    } else {
      result.failed.push(name)
      warn(`restrictUnknownTools: ${name} could not be denied: ${refused}`)
    }
  }
  return result
}
