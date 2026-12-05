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
 *     filled from the inherited layers only (`@deepseek-ai/dsh-tools` `src/index.ts`,
 *     `view()`; `restrict()` does the check). A name the Agent registered in its own scope
 *     is not in that set, and because `view()` writes the inherited entries into `visible`
 *     first and the own layer's entries over them, an own registration also SHADOWS a global
 *     tool of the same name. So a deny naming one either fails the whole call (own-only
 *     name, T-4 measured) or is accepted and hides nothing (same name in both layers) —
 *     `restrictUnknownTools` therefore never trusts "it did not throw".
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
  /** The definition's `name` is not the tool that was asked for. */
  NAME_MISMATCH: 'name-mismatch',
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
  if (capability === undefined) throw unknownCapability(id)
  if (capability.id !== 'shell') return [...capability.tools]
  return [platform === 'win32' ? 'pwsh' : POSIX_SHELL]
}

/** The error every unknown capability id is reported as, with its stable `code`. */
function unknownCapability(id) {
  return codedError('unknown-capability', `unknown capability: ${String(id)}`)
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
    if (!BY_ID.has(id)) throw unknownCapability(id)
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
function viewServes(tools, name, scope) {
  if (typeof tools.schemas !== 'function') return false
  try {
    return schemaNames(tools.schemas(scope)).includes(name)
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
function readCtx(agentCtx, scope) {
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
      // ★ `schemas(scope)`：**必须带上这个 Agent 的 scope**。
      //
      //   不带 scope 读到的是"部署级全局视图"。真机上 `read` / `write` / `edit` / `glob`
      //   / `grep` / `web_*` / `skill` / `todo_write` 是挂在 **agent preset 作用域**里的，
      //   全局视图里没有它们 —— 于是 `preexisting` 是空的、`resolveTool` 也答undefined，
      //   九个工具全被判 `no-definition`（用户 2026-12-04 的日志）。
      served = new Set(schemaNames(tools.schemas(scope)))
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
 * Names this ctx serves from its OWN scope, learned WITHOUT guessing.
 *
 * `schemas()` is `view(scope).visible`, which mixes the inherited global layer with the
 * scope's own registrations, so "it was visible before we ran" proves nothing about which
 * layer holds it — recording a global `read` here would let a user's `denyTools: ['read']`
 * be dropped in silence. Only two things are ever recorded:
 *
 *   - a name THIS module registered, or saw the host refuse as `already registered in this
 *     scope` (the host only refuses a duplicate that is in this very layer);
 *   - what `applyCapabilities` learns about a sibling registration through that refusal.
 *
 * Anything else stays unknown, and `restrictUnknownTools` reports it as such.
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
 * Whether one name is KNOWN to be served from the Agent's own scope, and so cannot be
 * masked: this module registered it, or the host refused it as a duplicate of a
 * registration in that same layer.
 *
 * A name this module did NOT register is deliberately "unknown" here rather than
 * "scope-local": the only visible evidence is `schemas()`, which also lists inherited
 * global tools, so treating it as scope-local would silently un-deny real global tools.
 * `restrictUnknownTools` lets the host answer for those (it refuses a batch that names
 * an unmaskable tool, and the per-name retry then names each one alone).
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
  const { tools, served } = readCtx(agentCtx, options?.scope)
  const resolveTool = definitionLookup(options ?? {})
  const platform = options?.platform ?? process.platform
  const ledger = ledgerFor(agentCtx, tools)
  const ownNames = ownScopeLedgerFor(agentCtx, tools)
  // Served BEFORE anything of this call registers, i.e. visible for a reason that is not
  // this catalog. That proves "already there", never "in the own layer": the view also
  // holds inherited globals. Snapshot it once so the answer does not drift as we register.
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
      // (another plugin registered it in the same Agent scope, or it is an inherited
      // global). The host would refuse a duplicate and the tool IS available either way,
      // so ask before registering: the result says "already registered" instead of
      // turning a working tool into a failure.
      const alreadyServed = placedAny ? viewServes(tools, name, options?.scope) : preexisting.has(name)
      if (alreadyServed) {
        ledger.applied.add(name)
        // NOT own-scope: a visible name may be an inherited global (see `OWN_SCOPE`).
        result.skipped.push({ name, reason: SKIP_REASON.ALREADY_REGISTERED, detail: alreadyRegisteredDetail(name) })
        continue
      }
      let definition
      try {
        // 第二个实参是作用域键：真实提供方（宿主的 `tools.get(name, scope)`）必须靠它
        // 才能看见挂在该 Agent 作用域里的工具（fs / web / skill / todo）。
        definition = resolveTool(name, options?.scope)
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
      // The definition's name is what actually lands on the tool surface. A provider that
      // returns another name would install a tool nobody declared while `registered`
      // reported the declared one, so the declared name is part of the contract.
      const provided = definition?.name
      if (typeof provided !== 'string' || provided !== name) {
        result.failed.push({
          name,
          reason: FAIL_REASON.NAME_MISMATCH,
          detail: `the provider returned a definition named ${JSON.stringify(provided ?? null)} for "${name}"`,
        })
        continue
      }
      try {
        tools.register(definition)
      } catch (error) {
        const detail = messageOf(error)
        // The host refuses a duplicate only for a registration in this very layer, so
        // this is the one place a name is KNOWN to be scope-local — and it is not ours.
        if (/already registered/i.test(detail)) {
          ledger.applied.add(name)
          ownNames.add(name)
          result.skipped.push({ name, reason: SKIP_REASON.ALREADY_REGISTERED, detail })
        } else {
          result.failed.push({ name, reason: FAIL_REASON.REGISTER_FAILED, detail })
        }
        continue
      }
      ledger.applied.add(name)
      ledger.registered.add(name)
      ownNames.add(name)
      placedAny = true
      result.registered.push(name)
    }
  }
  result.ok = result.failed.length === 0
  return result
}

/**
 * Names whose deny the host ACCEPTED and the view CONFIRMED — the deny is in force for
 * this ctx. A refused name, a name that was never sent, or one whose deny changed nothing
 * is NOT recorded, so the next call asks about it again instead of assuming it is done.
 * A name already in here is not sent a second time.
 * @type {WeakMap<object, Set<string>>}
 */
const DENIED = new WeakMap()

/**
 * Masks inherited global tools on one Agent's ctx — the backstop half of spec §3.5.
 *
 * Three host facts shape this function:
 *
 *   - Only names the scope INHERITS are maskable. `restrict` checks them against
 *     `restrictableNames`, built from inherited layers only (`dsh-tools/src/index.ts`,
 *     `view()`), and refuses the whole call when a name is not in it (`restrict()`).
 *   - `schemas()` is `view(scope).visible`, which ALSO holds the scope's own registrations,
 *     so it is not the maskable set.
 *   - An own registration shadows the global tool of the same name (the same `view()`:
 *     inherited entries go into `visible` first, the own layer then overwrites them). For
 *     such a name `restrict` ACCEPTS the deny and hides NOTHING. "It did not throw" is
 *     therefore never evidence that a tool was masked.
 *
 * So: a name known to be scope-local is never sent and comes back in `unrestrictable`;
 * every other name is sent, because it may well be inherited and a visible global must
 * still be deniable. What was actually masked is decided by RE-READING `schemas()` after
 * the call — a name still visible afterwards is `unknown`, never `denied`. When the view
 * cannot be re-read (no `schemas()`, or it cannot enumerate), the accepted deny is taken at
 * its word; that fallback is a limitation of the host, recorded here rather than hidden.
 *
 * A name the host refuses with `unknown global tool` is proven scope-local: remembered,
 * reported as `unrestrictable`. Anything else unsettled — no `restrict` at all, an
 * unrelated error, a deny that hid nothing — lands in `unknown`, and `ok` is false while it
 * is non-empty: the caller asked to hide it and cannot be told it is hidden. The host
 * offers no way to ask which layer holds a name nobody here registered (`scopeOf(ctx)`
 * reads a private symbol, `dsh-scope/src/index.ts`), which is why `unknown` exists.
 * @param {object} agentCtx
 * @param {ReadonlyArray<string>} denyNames
 * @param {{ knownNames?: Iterable<string>, warn?: (message: string) => void }} [options]
 *   `knownNames` overrides the `schemas()` probe; `warn` defaults to silent, so a caller
 *   passes its own logger rather than writing to the console of whatever process it is in.
 * @returns {{
 *   denied: string[],
 *   failed: string[],
 *   unrestrictable: string[],
 *   unknown: string[],
 *   ok: boolean,
 * }}
 *   `ok` is false unless every served name the caller asked to hide is settled: `denied`,
 *   `unrestrictable`, or (barring the ambiguous ones) not served at all. A name in
 *   `failed`/`unknown` is still visible to the model, so leaving it out of `ok` would be
 *   the same silent no-op this function exists to prevent.
 */
export function restrictUnknownTools(agentCtx, denyNames, options = {}) {
  const empty = { denied: [], failed: [], unrestrictable: [], unknown: [], ok: true }
  const asked = requested(denyNames)
  let tools
  try {
    tools = agentCtx?.tools
  } catch {
    // The ctx is gone. Without a service we cannot know which names were even served, so
    // every name the caller asked about is unresolved and `ok` is false for any of them —
    // an empty result here would claim "nothing needed hiding".
    return { ...empty, unknown: asked, ok: asked.length === 0 }
  }

  // The view reader, `null` when the service cannot enumerate at all.
  const readView = typeof tools?.schemas === 'function'
    ? () => {
        try {
          return new Set(schemaNames(tools.schemas(options?.scope)))
        } catch {
          return null
        }
      }
    : () => null

  let served
  if (options?.knownNames !== undefined && options?.knownNames !== null) {
    served = new Set(options.knownNames)
  } else {
    served = readView() ?? new Set()
  }

  if (typeof tools?.restrict !== 'function') {
    // Nothing can be hidden. A name we know was served is unresolved; with no injected
    // `knownNames` we cannot tell which were served, so every asked name is.
    const ambiguous = options?.knownNames !== undefined && options?.knownNames !== null
      ? asked.filter(name => served.has(name))
      : asked
    return { ...empty, unknown: ambiguous, ok: ambiguous.length === 0 }
  }

  const key = ctxKey(agentCtx, tools)
  const ledger = ledgerFor(agentCtx, tools)
  const ownNames = ownScopeLedgerFor(agentCtx, tools)
  const denied = DENIED.get(key) ?? new Set()
  DENIED.set(key, denied)

  const result = { denied: [], failed: [], unrestrictable: [], unknown: [], ok: true }
  const names = []
  for (const name of requested(denyNames)) {
    // Not served at all: there is nothing to hide, and `restrict` would refuse the batch.
    if (!served.has(name)) continue
    // Known to live in the Agent's own scope: a nearer registration shadows a farther one,
    // so the global of that name is not visible to mask and the own tool cannot be masked
    // at all. Sending it would hide nothing (or fail the batch) — never claim it is denied.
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
    for (const name of names) confirmDeny(name, denied, result, readView())
    result.ok = result.unknown.length === 0
    return result
  }

  for (const name of names) {
    const refused = attempt([name])
    if (refused === undefined) {
      confirmDeny(name, denied, result, readView())
    } else if (/unknown global tool/i.test(refused)) {
      // The host named it as "not a global tool this scope may mask": the one answer that
      // proves the name is scope-local. Remember it; it is not a failure to report.
      ownNames.add(name)
      result.unrestrictable.push(name)
    } else {
      result.failed.push(name)
      result.unknown.push(name)
      warn(`restrictUnknownTools: ${name} could not be denied: ${refused}`)
    }
  }
  result.ok = result.unknown.length === 0
  return result
}

/**
 * Records what actually happened to one name whose deny the host accepted.
 *
 * The verdict is the view, not the return value: a name the scope still serves was not
 * masked (an own registration shadows the global of the same name, and the host accepts
 * that deny regardless), so it is `unknown`. Only when the view cannot be read at all is
 * the accepted deny taken at its word. Either way the answer is never "denied" for a name
 * that is visibly still there.
 * @param {string} name
 * @param {Set<string>} denied      the confirmed-deny record for this ctx
 * @param {{ denied: string[], unknown: string[] }} result
 * @param {Set<string> | null} view  the re-read view, or `null` when unavailable
 */
function confirmDeny(name, denied, result, view) {
  if (view !== null && view.has(name)) {
    result.unknown.push(name)
    return
  }
  denied.add(name)
  result.denied.push(name)
}

/** The non-empty, de-duplicated names of a deny list, in the order they were given. */
function requested(denyNames) {
  const names = []
  const seen = new Set()
  for (const name of denyNames ?? []) {
    if (typeof name !== 'string' || name === '' || seen.has(name)) continue
    seen.add(name)
    names.push(name)
  }
  return names
}
