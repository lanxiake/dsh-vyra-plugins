/**
 * The capability catalog (spec §3.5): which tools an agent gets, by name.
 *
 * A member is not handed a preset file to parse — it is created by us, so we hold its
 * `agentCtx` (spec §4.2) and decide its tool surface there:
 *
 *   - In `setup(agentCtx)`, every tool the declared capabilities name is registered in
 *     the Agent's own scope. Not registering a tool IS "no such tool" — the spec's
 *     "delete the line, do not deny it" (`[S]` studymate `agent.cordis.yml:15-16`).
 *   - `tools.restrict({ deny })` then masks inherited GLOBAL tools as a backstop.
 *     `restrict` cannot touch names in the Agent's own scope and fails the whole batch
 *     when one is named (T-4, measured), hence `restrictUnknownTools`'s filter and
 *     per-name fallback.
 *
 * The catalog is pure data. The TOOL DEFINITIONS are the host's and a definition must
 * carry `output: { schema, render }` — `tools.definitions(agentCtx)` / `tools.schemas(agentCtx)`
 * are projected schemas the host will not register, and there is no "forward by name"
 * API. So this module does not reach for definitions itself: the caller injects
 * `resolveTool(name)` and registers whatever it hands back. Binding the real host
 * definitions to a live `agentCtx` is materialize's job (spec §4.2), not the catalog's.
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

/** The shell this tool set would use on a POSIX platform. */
const POSIX_SHELL = 'bash'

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
 * Where a tool definition comes from: either the caller's own definitions, or any
 * container (Map, array, or an object keyed by name) in `options.tools`.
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

/** What a tool counts as registered by, for the idempotency ledger. */
function toolNameOf(definition) {
  return typeof definition?.name === 'string' ? definition.name : undefined
}

/**
 * Registers, on one Agent's ctx, the tools of the declared capabilities.
 *
 * Per capability in catalog order, per tool in declaration order: look the definition
 * up, register it, note the name. A tool with no definition, or one the host refuses
 * to register, is skipped and recorded — one missing tool must not cost the agent the
 * rest of its tool set. Nothing remembers disposers here: they belong to the Agent's
 * own lifecycle, which disposes the scope with it.
 *
 * Calling it twice on the same `agentCtx` registers nothing the second time and
 * reports every name it had already placed under `skipped`, so the caller can log a
 * re-materialization without seeing duplicates.
 * @param {object} agentCtx  the ctx handed to `agents.create({ setup })`
 * @param {ReadonlyArray<unknown>} capabilityIds
 * @param {{
 *   resolveTool?: (name: string) => unknown,
 *   tools?: unknown,
 *   platform?: string,
 *   skillDirs?: string[],
 * }} [options]
 *   `resolveTool(name)` is the injected definition provider; `options.tools` is the
 *   fallback container it reads from. `platform` defaults to `process.platform`.
 *   `skillDirs` are the team's skill directories — handed to the `skill` tool's factory
 *   when that factory is what `resolveTool` returns; creating them is not this module's
 *   business (P1).
 * @returns {{ registered: string[], skipped: { name: string, reason: string }[] }}
 * @throws {Error} `unknown capability` for an id outside the catalog (nothing registered)
 */
export function applyCapabilities(agentCtx, capabilityIds, options = {}) {
  const catalog = resolveCatalog(capabilityIds)
  const tools = agentCtx?.tools
  if (typeof tools?.register !== 'function') {
    throw new Error('applyCapabilities: agentCtx.tools.register is not available')
  }
  const resolveTool = definitionLookup(options ?? {})
  const platform = options?.platform ?? process.platform
  const ledger = placedOn(agentCtx, tools)

  const result = { registered: [], skipped: [] }
  for (const capability of catalog) {
    for (const name of toolsFor(capability.id, platform)) {
      if (ledger.has(name)) {
        result.skipped.push({ name, reason: 'already registered on this agentCtx' })
        continue
      }
      let definition
      try {
        definition = resolveTool(name)
      } catch (error) {
        result.skipped.push({ name, reason: `resolveTool failed: ${messageOf(error)}` })
        continue
      }
      if (definition === undefined || definition === null) {
        result.skipped.push({ name, reason: 'no definition available for this tool' })
        continue
      }
      // A provider may hand back a factory when the definition depends on the caller
      // (the `skill` tool takes the team's extra skill directories).
      if (typeof definition === 'function') definition = definition(capability.id === 'skills' ? { skillDirs: options?.skillDirs } : {})
      const toolName = toolNameOf(definition) ?? name
      try {
        tools.register(definition)
      } catch (error) {
        result.skipped.push({ name, reason: `register failed: ${messageOf(error)}` })
        continue
      }
      ledger.add(toolName)
      result.registered.push(toolName)
    }
  }
  return result
}

/**
 * The per-`agentCtx` record of names this module already placed, so a second call is a
 * no-op. WeakMap keyed by ctx: the record dies with the ctx and never outlives it.
 * @type {WeakMap<object, Set<string>>}
 */
const PLACED = new WeakMap()

/**
 * The ledger for one ctx.
 * @param {object} agentCtx
 * @param {object} tools
 * @returns {Set<string>}
 */
function placedOn(agentCtx, tools) {
  const key = typeof agentCtx === 'object' && agentCtx !== null ? agentCtx : tools
  let ledger = PLACED.get(key)
  if (ledger === undefined) {
    ledger = new Set()
    PLACED.set(key, ledger)
  }
  return ledger
}

/**
 * Names this ctx has already been denied, so a repeated call has nothing left to mask.
 * @type {WeakMap<object, Set<string>>}
 */
const DENIED = new WeakMap()

/**
 * Masks inherited global tools on one Agent's ctx — the backstop half of spec §3.5.
 *
 * `restrict({ deny })` accepts ONLY names the Agent currently serves, and ONLY inherited
 * global ones: one unknown name — a typo, or a tool in the Agent's own scope — fails the
 * entire list (T-4). So the list is first filtered against what the scope actually
 * serves, then attempted as one batch, and if the batch is refused each name is retried
 * on its own (`[S]` ds-bot `tools.js:2067-2082`). An empty list is never sent: there is
 * nothing to mask, and `restrict` is not free.
 *
 * A name that cannot be masked is reported and warned about, not thrown: fail-open here
 * still leaves the tool visible, and the caller decides whether that is fatal.
 * @param {object} agentCtx
 * @param {ReadonlyArray<string>} denyNames
 * @param {{ knownNames?: Iterable<string>, warn?: (message: string) => void }} [options]
 *   `knownNames` overrides the `schemas()` probe; `warn` defaults to silent, so a caller
 *   passes its own logger rather than writing to the console of whatever process it is in.
 * @returns {{ denied: string[], failed: string[] }}
 */
export function restrictUnknownTools(agentCtx, denyNames, options = {}) {
  const tools = agentCtx?.tools
  if (typeof tools?.restrict !== 'function') return { denied: [], failed: [] }

  let existing
  if (options?.knownNames !== undefined && options?.knownNames !== null) {
    existing = new Set(options.knownNames)
  } else {
    let schemas = []
    try {
      schemas = (typeof tools.schemas === 'function' ? tools.schemas() : undefined) ?? []
    } catch {
      schemas = []
    }
    existing = new Set(schemas.map(schema => schema?.name).filter(name => typeof name === 'string'))
  }

  const key = typeof agentCtx === 'object' && agentCtx !== null ? agentCtx : tools
  const denied = DENIED.get(key) ?? new Set()
  DENIED.set(key, denied)

  const names = []
  const seen = new Set()
  for (const name of denyNames ?? []) {
    if (typeof name !== 'string' || name === '' || seen.has(name)) continue
    seen.add(name)
    if (!existing.has(name) || denied.has(name)) continue
    names.push(name)
  }
  const warn = typeof options?.warn === 'function' ? options.warn : () => {}
  const result = { denied: [], failed: [] }
  if (names.length === 0) return result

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
    return { denied: names, failed: [] }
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

/** The human half of an error, for a `skipped` reason or a warn line. */
function messageOf(error) {
  return String(error?.message ?? error)
}
