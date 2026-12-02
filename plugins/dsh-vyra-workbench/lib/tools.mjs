/**
 * The five Agent tools, and the system-prompt text that tells the Agent which
 * workbench it is in (spec §3.2, §3.4).
 *
 * A tool definition is the plain object `ctx.tools.register` takes — `{ name,
 * description, parameters, output: { schema, render }, execute(input) }` — the
 * same shape `plugins/vyra-dsh-console/tool.js` uses. Nothing here touches a
 * context, a network or the host: every answer comes from the store, the
 * template list and {@link planInstall}, which is what makes the tools testable
 * without a Cordis composition.
 *
 * Three rules are enforced here rather than trusted to the caller:
 *
 * - **`workbench_apply` needs `confirm === true`.** Without it the call answers
 *   the plan and writes nothing at all — not even a snapshot, so a preview-then-
 *   change-its-mind leaves the history exactly as it was.
 * - **The service cannot change itself.** Any operation naming
 *   {@link SERVICE_NAME} is refused with `cannot change the workbench service`:
 *   a workbench that unmounted the service would take every tool and the record
 *   bundles with it.
 * - **An unknown workbench is refused, not created.** `apply` and `undo` throw
 *   for one, so a typo is a message the Agent can read instead of a new empty
 *   document on disk (spec §3.2 禁止).
 *
 * Errors are thrown, not returned: a caller of `ctx.tools.register` sees a
 * refused call as a failed tool call, which is how the Agent learns the change
 * did not happen.
 *
 * @module dsh-vyra-workbench/tools
 */

import { writeRecord } from './record.mjs'
import { isWorkbenchId } from './schema.mjs'
import { planInstall, planSwitch } from './plan.mjs'

/** The package this service ships as; a workbench may never change it (spec §3.2). */
export const SERVICE_NAME = 'dsh-vyra-workbench'

/** The most characters {@link sectionText} may answer with (spec §3.4: ≤ 400 字). */
export const SECTION_LIMIT = 400

/** The system-prompt section name the bundle registers (spec §3.4). */
export const SECTION_NAME = 'vyra-workbench:active'

/** The prompt sections hang around 10,000; the current workbench is appended near the end. */
export const SECTION_ORDER = 10100

/** How many characters of one member's title the injected sentence keeps. */
const MEMBER_TITLE_LIMIT = 24

/** How many members the injected sentence names before summarizing the rest. */
const MEMBER_NAME_LIMIT = 8

/** The `source` an Agent-added member records (spec §5.2; the schema allows template|user|agent|import). */
const AGENT_SOURCE = 'agent'

/** The operations `workbench_apply` accepts; anything else is refused. */
const OPERATIONS = ['add', 'remove', 'enable', 'disable', 'rename', 'reorder']

/** A reorder target must be a whole index inside the member list. */
const reorderIndex = (value) => (Number.isInteger(value) && value >= 0 ? value : undefined)

/**
 * The line a summary shows for a localized title (the same rule the routes use).
 * @param title - the stored `title` map.
 * @param fallback - used when the map has no usable text.
 */
function displayTitle(title, fallback) {
  if (typeof title !== 'object' || title === null) return fallback
  return title.zh ?? title.en ?? Object.values(title).find((text) => typeof text === 'string') ?? fallback
}

/**
 * A text cut to `limit` **characters** — code points, not UTF-16 code units —
 * with `…` when it was cut.
 *
 * Counting code units would split a surrogate pair: `'😀'.length` is 2, so a
 * `slice` at an even boundary can end on half an emoji, which is not text at
 * all (it renders as U+FFFD, or as nothing). `Array.from` iterates code points,
 * so the cut always lands between whole characters.
 * @param text - the text to cut.
 * @param limit - the most characters to keep, including the marker.
 */
function cut(text, limit) {
  // Fast path: no surrogate pair can be in a short ASCII-only string, and this
  // is the common case for member titles.
  if (text.length <= limit) return text
  const characters = Array.from(text)
  return characters.length <= limit ? text : `${characters.slice(0, Math.max(0, limit - 1)).join('')}…`
}

/**
 * The last path segment of a package name: `@scope/name` → `name`.
 * @param name - a package name.
 */
function lastSegment(name) {
  const parts = name.split('/')
  return parts[parts.length - 1]
}

/**
 * Whether a member name names the workbench service, however it is spelled.
 *
 * The comparison is deliberately generous, because the thing being protected —
 * the package that registers these tools — is one string to a human and many
 * strings to a caller: `' DSH-VYRA-WORKBENCH '` with a stray space, a different
 * case, or an `@scope/dsh-vyra-workbench` form all reach the same package once
 * a package manager normalises them. A name that merely *contains* the service
 * name (`dsh-vyra-workbench-extras`) is a different package and stays allowed.
 * @param name - a member name from a change.
 */
function isServiceName(name) {
  return typeof name === 'string' && lastSegment(name.trim()).toLowerCase() === SERVICE_NAME
}

/** A localized map of strings reduced to a fresh plain object. */
function textMap(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const entries = Object.entries(value).filter(([, text]) => typeof text === 'string')
  return entries.length === 0 ? undefined : Object.fromEntries(entries)
}

/**
 * The one-line summary of a stored workbench, for `workbench_list`.
 *
 * Deliberately not the document: the Agent asks `workbench_get` for the whole
 * of the one it cares about, and a list carrying every member of every
 * workbench is a large answer to a small question.
 * @param workbench - a stored definition.
 * @param active - the active workbench id, or `null`.
 */
function summarize(workbench, active) {
  const members = Array.isArray(workbench.members) ? workbench.members : []
  return {
    id: workbench.id,
    title: displayTitle(workbench.title, workbench.id),
    members: members.length,
    enabled: members.filter((member) => member?.enabled !== false).length,
    active: workbench.id === active,
    dirty: workbench.dirty === true,
    updatedAt: workbench.updatedAt ?? null,
  }
}

/**
 * The bundles index the plan functions read, from either shape a caller can
 * hand over: a `Map`, or the `[name, bundle][]` entries a tool argument carries
 * (JSON has no `Map`).
 *
 * An entry that is not a `[name, object]` pair is dropped rather than turned
 * into a `Map` key of `undefined`: `Map` takes any value as a key, so a
 * malformed entry would answer "this name is in the index" for a member whose
 * entry was garbage.
 * @param bundles - `Map`, entries, or nothing.
 * @returns a `Map` keyed by bundle name.
 */
function bundleIndex(bundles) {
  if (bundles instanceof Map) return bundles
  if (!Array.isArray(bundles)) return new Map()
  const index = new Map()
  for (const entry of bundles) {
    if (!Array.isArray(entry) || typeof entry[0] !== 'string') continue
    // An entry given as `[name]` alone means "this bundle exists"; anything
    // that is not an object at all is treated the same way rather than read
    // for `installed` on a number or a string.
    const bundle = typeof entry[1] === 'object' && entry[1] !== null ? entry[1] : {}
    index.set(entry[0], bundle)
  }
  return index
}

/**
 * The installed-member view {@link buildSectionText} reports as "ready".
 *
 * Takes the same bundles list `workbench_preview` takes — a `Map`, or the
 * `[name, bundle][]` entries a tool argument carries. There is one path either
 * way: `bundleIndex` turns both shapes into a lookup, and "no list given" is
 * simply an empty lookup, so no member is claimed missing and the section says
 * “已就绪” without inventing a count.
 * @param bundles - a `Map`, `[name, bundle][]`, or `undefined`.
 * @returns `(name) => boolean` — whether this machine has that package.
 */
function coverageOf(bundles) {
  const index = bundleIndex(bundles)
  return (name) => index.get(name)?.installed === true
}

/**
 * Build the section text for one workbench (spec §3.4).
 *
 * The shape is the spec's: a bracket naming the workbench, one line of member
 * titles, the workbench's own capabilities sentence, and one instruction on how
 * to use all that. It is then cut **whole** at {@link SECTION_LIMIT} rather
 * than line by line: a sentence cut in the middle still reads, while dropping
 * the last line would remove the instruction that makes the section worth its
 * tokens.
 * @param id - the active workbench id (only used to answer `undefined`).
 * @param workbench - the active workbench document.
 * @param bundles - the bundles index, when the caller has one.
 * @returns the section text, or `undefined` when nothing is active.
 */
export function buildSectionText(id, workbench, bundles) {
  if (id === null || id === undefined) return undefined
  if (typeof workbench !== 'object' || workbench === null) return undefined

  const name = displayTitle(workbench.title, id)
  const members = Array.isArray(workbench.members) ? workbench.members : []
  const named = members.slice(0, MEMBER_NAME_LIMIT).map((member) => {
    const label = cut(displayTitle(member?.title, ''), MEMBER_TITLE_LIMIT)
    return label === '' ? member.name : `${label}（${member.name}）`
  })
  const rest = members.length - named.length
  if (rest > 0) named.push(`等 ${members.length} 个`)

  const can = coverageOf(bundles)
  const missing = members.filter((member) => can(member?.name) === false).length
  const ready = missing === 0 ? '已就绪' : `还有 ${missing} 个未装`

  const lines = [
    `【当前工作台：${name}】（${ready}）`,
    named.length === 0 ? '成员：（无）' : `成员：${named.join('、')}`,
  ]
  const capability = displayTitle(workbench.capabilities, '')
  if (capability !== '') lines.push(`可帮你做：${capability}`)
  lines.push('用户问"这个工作台能干什么"，按上面回答；超出范围的事，先建议切换工作台或加装插件，再动手。')

  const text = lines.join('\n')
  // The cap counts CODE POINTS — the same unit the marker and every `cut()`
  // above use — so an emoji costs one character, not two, and `text.length`
  // (UTF-16 code units) can read up to twice that. Never longer than the cap in
  // either unit; never split through a surrogate pair.
  if (text.length <= SECTION_LIMIT) return text
  return `${Array.from(text).slice(0, SECTION_LIMIT - 1).join('')}…`
}

/**
 * Refuse a change that names the service package itself.
 * @param changes - the requested operations.
 * @throws {Error} `cannot change the workbench service` when one names it,
 *   under any spelling {@link isServiceName} recognises.
 */
function refuseServiceChange(changes) {
  for (const change of Array.isArray(changes) ? changes : []) {
    if (isServiceName(change?.name)) throw new Error(`cannot change the workbench service (${SERVICE_NAME})`)
  }
}

/**
 * Read the operations a call asked for, refusing anything this task does not
 * implement rather than ignoring it — a silently dropped `disable` would tell
 * the Agent a change happened that did not.
 * @param changes - the requested operations.
 */
function readChanges(changes) {
  if (!Array.isArray(changes)) throw new Error('changes: must be an array of { op, name, ... }')
  for (const [position, change] of changes.entries()) {
    if (typeof change !== 'object' || change === null || Array.isArray(change)) {
      throw new Error(`changes[${position}]: must be an object`)
    }
    if (!OPERATIONS.includes(change.op)) {
      throw new Error(`changes[${position}].op: must be one of ${OPERATIONS.join(' | ')}`)
    }
    if (change.op === 'rename') {
      if (textMap(change.title) === undefined) throw new Error(`changes[${position}].title: a rename needs { language: text }`)
      continue
    }
    if (typeof change.name !== 'string' || change.name === '') {
      throw new Error(`changes[${position}].name: must be a non-empty package name`)
    }
    if (change.op === 'reorder' && reorderIndex(change.index) === undefined) {
      throw new Error(`changes[${position}].index: a reorder needs a whole number`)
    }
  }
  return changes
}

/**
 * Apply the read operations to a copy of one workbench.
 *
 * The copy is what a preview answers and what an applied call writes, so the
 * preview and the write cannot disagree: one function produces both. Every
 * operation is either a list edit (`add`, `remove`, `reorder`) or a field edit
 * on the workbench itself (`rename`); `enable` / `disable` touch only the flag,
 * never the member's `source`, which records where the member came from rather
 * than how it is switched.
 *
 * @param workbench - the stored document; it is not mutated.
 * @param changes - operations already checked by {@link readChanges}.
 * @param options.templates - `() => Template[]`, read for the `title` an `add` can carry.
 * @param options.now - the clock, for `addedAt` / `lastEdit`.
 * @returns `{ workbench, diff }` — the candidate document and the operations
 *   that actually moved something, in the order they did.
 * @throws {Error} for an operation on a member the workbench does not list.
 */
function change(workbench, changes, { templates = () => [], now = () => new Date() } = {}) {
  const members = (Array.isArray(workbench.members) ? workbench.members : []).map((member) => ({ ...member }))
  let title = workbench.title
  const at = now().toISOString()
  const diff = []

  /**
   * The member a template lists, when one knows the name.
   *
   * Adding a package that a template already lists must keep what the template
   * said about it — its `role`, its platform rule, its default, its title — or
   * the addition silently flattens the one description of that member the index
   * publishes (the review found exactly that: every add became
   * `{ required: false, enabled: true, role: 'member' }`, losing `title` and
   * `when`). A member a template does not list gets the conservative defaults.
   */
  const knownMember = (name) => {
    for (const template of templates() ?? []) {
      const member = (template?.members ?? []).find((entry) => entry?.name === name)
      if (member !== undefined) return member
    }
    return undefined
  }

  for (const operation of changes) {
    if (operation.op === 'rename') {
      const next = { ...title, ...textMap(operation.title) }
      // A rename that changes no language is not a change: reporting it in the
      // diff would claim the workbench moved when it did not.
      if (JSON.stringify(next) !== JSON.stringify(title)) {
        title = next
        diff.push({ op: 'rename', title: next })
      }
      continue
    }
    const position = members.findIndex((member) => member.name === operation.name)
    if (operation.op === 'add') {
      if (position !== -1) throw new Error(`add: "${operation.name}" is already a member`)
      const template = knownMember(operation.name)
      const found = textMap(operation.title) ?? (template?.title === undefined ? undefined : textMap(template.title))
      const when = template?.when === undefined ? undefined : { platforms: [...(template.when.platforms ?? [])] }
      members.push({
        name: operation.name,
        ...(found === undefined ? {} : { title: found }),
        // The template's own flags when it has this member, and the
        // conservative defaults when it does not: a package no template
        // describes is not required, and it is on.
        required: template?.required === true,
        enabled: template?.enabled ?? true,
        role: template?.role ?? 'member',
        ...(when === undefined || when.platforms.length === 0 ? {} : { when }),
        addedAt: at,
        source: AGENT_SOURCE,
      })
      diff.push({ op: 'add', name: operation.name })
      continue
    }
    if (position === -1) throw new Error(`${operation.op}: "${operation.name}" is not a member of this workbench`)
    if (operation.op === 'remove') {
      members.splice(position, 1)
      diff.push({ op: 'remove', name: operation.name })
      continue
    }
    if (operation.op === 'enable' || operation.op === 'disable') {
      const enabled = operation.op === 'enable'
      if ((members[position].enabled !== false) !== enabled) {
        members[position] = { ...members[position], enabled }
        diff.push({ op: operation.op, name: operation.name })
      }
      continue
    }
    // `reorder`: move the member to `index`, clamped into the list.
    const [moved] = members.splice(position, 1)
    const target = Math.min(operation.index, members.length)
    members.splice(target, 0, moved)
    // Moving a member to where it already was leaves the order alone, so it is
    // left out of the diff for the same reason a no-op enable is.
    if (members.findIndex((member) => member.name === operation.name) !== position) {
      diff.push({ op: 'reorder', name: operation.name, index: target })
    }
  }

  // At least one member is a schema rule; saying so here names the operation
  // that broke it rather than answering with the validator's path later.
  if (members.length === 0) throw new Error('remove: a workbench must list at least 1 member')
  if (members.length > 40) throw new Error(`add: a workbench may list at most 40 members`)

  return {
    workbench: {
      ...workbench,
      title,
      members,
      dirty: true,
      lastEdit: { by: 'agent', at, note: `apply: ${changes.map((entry) => entry.op).join(', ')}`.slice(0, 120) },
      updatedAt: at,
    },
    diff,
  }
}

/**
 * The operations that take one step of `undo` to walk back.
 *
 * A `reorder` moves members inside `members[]`, and the stored document has no
 * separate field for the order to restore — so it shares the one snapshot the
 * member list already produces. Counting it here keeps that explicit instead of
 * leaving a comment somewhere to say it: one member-list change is one undo.
 * @param changes - the operations that will be carried out.
 */
function undoSteps(changes) {
  return new Set(changes.map((operation) => (operation.op === 'reorder' ? 'members' : operation.op))).size
}

/**
 * The one text block a tool answers with.
 *
 * JSON rather than prose: every value these tools return is structured, and the
 * Agent reads a shape it can act on more reliably than a paragraph describing
 * the same thing.
 * @param _args - the call's arguments, unused.
 * @param value - what `execute` returned.
 */
const render = (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }]

/**
 * The `output.schema` every tool shares.
 *
 * `required` is deliberately `[]`, not every property. The host validates a
 * tool's return value against this schema with
 * `!Object.hasOwn(value, key) || value[key] === undefined` as the absence test
 * (`checkValue` in dsh-tools), so an optional property may be absent but is
 * still checked whenever it is present — which is exactly the guarantee these
 * tools can make, because several of them answer two shapes from one call.
 */
const objectSchema = (properties) => ({ type: 'object', properties, required: [] })

/**
 * The enforced subset `ctx.tools.register` accepts (`assertSupportedJsonSchema`
 * in dsh-tools): type/oneOf/properties/required/additionalProperties/items/
 * enum/const + the annotations. There is **no union type** — "type arrays are
 * not supported" — and no `format`/`minimum`/`pattern`; a value that may be
 * absent is an optional property, and one that may be one of several types is
 * described with `oneOf`.
 */
const localizedText = { type: 'object', additionalProperties: { type: 'string' }, description: 'Localized text, e.g. { "zh": "文件管理" }' }

/** One entry of a workbench's `nav` / `actions`. */
const ENTRY_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    label: localizedText,
    workbench: { type: 'string' },
    command: { type: 'string' },
  },
  required: [],
}

/** One member as the store writes it (spec §5.2). */
const MEMBER_SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    title: localizedText,
    required: { type: 'boolean' },
    enabled: { type: 'boolean' },
    role: { type: 'string' },
    when: { type: 'object', properties: { platforms: { type: 'array', items: { type: 'string' } } }, required: [] },
    addedAt: { type: 'string' },
    source: { type: 'string' },
  },
  required: [],
}

/** A stored `vyra.workbench/1` document — every field the validator can emit. */
const WORKBENCH_SCHEMA = {
  type: 'object',
  properties: {
    schema: { type: 'string' },
    id: { type: 'string' },
    title: localizedText,
    description: localizedText,
    origin: {
      type: 'object',
      properties: { kind: { type: 'string' }, templateId: { type: 'string' }, templateUpdatedAt: { type: 'string' }, at: { type: 'string' } },
      required: [],
    },
    dirty: { type: 'boolean' },
    members: { type: 'array', items: MEMBER_SCHEMA },
    nav: { type: 'array', items: ENTRY_SCHEMA },
    actions: { type: 'array', items: ENTRY_SCHEMA },
    capabilities: localizedText,
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
    lastEdit: {
      type: 'object',
      properties: { by: { type: 'string' }, at: { type: 'string' }, note: { type: 'string' } },
      required: [],
    },
  },
  required: [],
}

/** One row of a plan: a member and what would happen to it. */
const ROW_SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    title: localizedText,
    required: { type: 'boolean' },
    state: { type: 'string' },
    enable: { type: 'boolean' },
  },
  required: [],
}

/** One change, as the tool reports what it did (or would do). */
const CHANGE_SCHEMA = {
  type: 'object',
  properties: {
    op: { type: 'string', enum: OPERATIONS },
    name: { type: 'string' },
    title: localizedText,
    index: { type: 'integer' },
  },
  required: [],
}

/** What happened to the derived record bundle. */
const RECORD_SCHEMA = {
  type: 'object',
  properties: { written: { type: 'boolean' }, error: { type: 'string' } },
  required: [],
}

/** The member-name argument every operation but `rename` carries. */
const nameProperty = { type: 'string', description: 'Package name of the member.' }

/** A change the caller asked for: described once for the model. */
const CHANGE_ITEM = {
  type: 'object',
  properties: {
    op: { type: 'string', enum: OPERATIONS, description: 'What to do to this workbench.' },
    name: nameProperty,
    title: { type: 'object', additionalProperties: { type: 'string' }, description: 'Localized title, for rename (e.g. { "zh": "文件管理" }).' },
    index: { type: 'integer', description: 'New position for reorder; clamped into the member list.' },
  },
  required: ['op'],
  additionalProperties: false,
}

/**
 * Create the five tools and the prompt-section text.
 *
 * @param options.store - the workbench store (`lib/store.mjs`).
 * @param options.templates - `() => Template[]`; the market index's `workbenches`,
 *   or this package's own copy of them.
 * @param options.root - the storage root the record bundle is written under.
 * @param options.now - the clock, injectable for tests.
 * @param options.platform - `process.platform`, or `'wsl'`; injectable for tests.
 * @returns `{ list, get, preview, apply, undo, sectionText }`. The first five are
 *   tool definitions for `ctx.tools.register`; `sectionText` is not a tool.
 */
export function createTools({ store, templates = () => [], root, now = () => new Date(), platform = process.platform } = {}) {
  if (typeof store !== 'object' || store === null) throw new TypeError('createTools: store is required')
  const at = () => (typeof now === 'function' ? now() : new Date())

  /** One stored workbench, or a refusal naming the id. */
  const stored = (id) => {
    if (!isWorkbenchId(id)) throw new Error(`unknown workbench ${JSON.stringify(id)}: must match ^[a-z0-9][a-z0-9-]{1,39}$`)
    const found = store.read(id)
    if (found === undefined) throw new Error(`unknown workbench "${id}": no workbench of that id is stored`)
    return found
  }

  /**
   * The catalogue a plan is read against, in the shape the market's own plan
   * takes: a `Map<string, BundleInfo>`, or `undefined` when there is none.
   *
   * Only the Host's `listBundles()` is a catalogue — the list of what exists and
   * what this profile runs. This package has no plugin index of its own (spec
   * §11.1), so when no list is passed there is no honest catalogue to plan
   * against, and pretending one exists is what made the market and the Agent
   * disagree. The stored workbenches are *not* a substitute: they say which
   * packages a user once listed, not which are installed, so a member this
   * machine does not have would be planned as `install` and might be ordered
   * when it is already there — and a member it has would never be seen.
   *
   * `catalogue` therefore says which of the two situations a plan is in:
   * `arguments` (a list was passed) or `unknown`. Both callers of this function
   * turn `unknown` into the conservative answer (see `unknownPlan`).
   * @param argument - `Map`, `[name, bundle][]`, or `undefined`.
   * @returns `{ bundles, catalogue }`; `bundles` is `undefined` when unknown.
   */
  const bundlesFor = (argument) => {
    if (argument === undefined) return { bundles: undefined, catalogue: 'unknown' }
    return { bundles: bundleIndex(argument), catalogue: 'arguments' }
  }

  /**
   * The plan a template gets when no catalogue was passed: every row `unknown`.
   *
   * The review's ruling, and the same conservatism `planInstall` already applies
   * to a platform it cannot read: a member whose installation cannot be known is
   * not claimed to be installed, missing, or skipped. It keeps its place, its
   * title and its template flags; only `state` is `unknown`, and nothing is
   * deferred — deferring is a platform decision, and this is a catalogue one.
   * @param template - the template being planned.
   * @returns the rows, and empty `deferred` / `blocked` / `warnings`.
   */
  const unknownPlan = (template) => ({
    rows: (template?.members ?? []).map((member) => ({
      name: member.name,
      ...(member.title === undefined ? {} : { title: member.title }),
      required: member.required === true,
      state: 'unknown',
      enable: member.enabled !== false,
    })),
    deferred: [],
    blocked: [],
    warnings: [],
  })

  /**
   * Rebuild one workbench's record bundle, reporting the outcome instead of
   * throwing.
   *
   * The record is derived (`lib/record.mjs`), so a failure to write it does not
   * make the definition wrong — it makes the derived copy behind. The caller is
   * told exactly that, and `apply` answers `{ written: false, error }` beside
   * `applied: true` rather than dropping the failure on the floor.
   * @param workbench - the document as stored.
   * @returns `{ written: true }`, or `{ written: false, error }` with the message.
   */
  const rederived = (workbench) => {
    try {
      writeRecord(root ?? store.root, workbench)
      return { written: true }
    } catch (error) {
      return { written: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  /**
   * The plan for a template, read against the catalogue a caller handed over.
   *
   * With no catalogue every row is `unknown` (see `unknownPlan`) and the answer
   * says so: the market shows install / have against the full index, and the
   * service must not show install against a copy of the templates while having
   * no idea what is installed.
   */
  const previewTemplate = (id, bundles) => {
    const template = (templates() ?? []).find((entry) => entry?.id === id)
    if (template === undefined) throw new Error(`unknown template ${JSON.stringify(id)}: the index carries no workbench of that id`)
    const { bundles: index, catalogue } = bundlesFor(bundles)
    if (catalogue === 'arguments') return { template: id, catalogue, ...planInstall(template, index, platform) }
    return { template: id, catalogue, ...unknownPlan(template) }
  }

  /** The plan for a workbench plus a list of operations. */
  const previewChanges = (id, changes, bundles) => {
    const workbench = stored(id)
    readChanges(changes)
    refuseServiceChange(changes)
    const { workbench: after, diff } = change(workbench, changes, { templates, now: at })
    const { bundles: index, catalogue } = bundlesFor(bundles)
    const beforeEnabled = new Set((workbench.members ?? []).filter((member) => member?.enabled !== false).map((member) => member.name))
    const switched = index === undefined ? { enable: [], disable: [], shared: [], blocked: [] } : planSwitch(after, workbench, index)
    return {
      id,
      // No `template`: a change plan is not a template plan, and the schema
      // subset cannot say "string or null" — the property is simply absent.
      catalogue,
      workbench: after,
      // `enable` from the market's own plan — a member the target turns on that
      // the profile is not running — narrowed to the members this change adds
      // or turns on; `disable` for the ones it turns off. When no bundle list
      // was passed, "the profile is running it" is unknown, so nothing is
      // claimed about enabling; disabling is still a fact about the workbench.
      rows: index === undefined
        ? diff.filter((operation) => operation.op !== 'rename').map((operation) => ({ name: operation.name, state: 'unknown' }))
        : switched.enable
            .filter((member) => !beforeEnabled.has(member.name))
            .map((member) => ({ name: member.name, state: 'enable' }))
            .concat(switched.disable.map((member) => ({ name: member.name, state: 'disable' }))),
      blocked: switched.blocked.map((member) => member.name),
      warnings: [],
      diff,
      undoSteps: undoSteps(changes),
    }
  }

  const list = {
    name: 'workbench_list',
    description: [
      'List the workbench templates the plugin index offers (with how many of each one\'s members a stored workbench already lists) and the user workbenches stored here, with the active one.',
      'Call this first when the user mentions a workbench; use workbench_get for one workbench\'s full definition.',
    ].join(' '),
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: objectSchema({
        templates: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              title: { type: 'string' },
              description: localizedText,
              members: { type: 'integer' },
              membersInKnownWorkbenches: { type: 'integer' },
              membersUnaccounted: { type: 'integer' },
            },
            required: [],
          },
        },
        workbenches: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              title: { type: 'string' },
              members: { type: 'integer' },
              enabled: { type: 'integer' },
              active: { type: 'boolean' },
              dirty: { type: 'boolean' },
              updatedAt: { type: 'string' },
            },
            required: [],
          },
        },
        // Absent when no workbench is active — an optional property, because
        // the host rejects `type: ['string', 'null']` ("type arrays are not
        // supported"). `null` is not an answer here either: one field cannot
        // say "a string, or nothing"; see the omission in `execute`.
        active: { type: 'string' },
        unreadable: { type: 'array', items: { type: 'object', properties: { file: { type: 'string' }, message: { type: 'string' } }, required: [] } },
      }),
      render,
    },
    execute() {
      const state = store.state()
      const workbenches = store.list()
      // "How much of this template do I already have" is asked of the market's
      // own rule rather than re-decided here, over the same bundles either
      // way: the stored workbenches are the only list this service can see. A
      // plugin nobody's workbench names is not counted, which is right — this
      // service has no plugin index, and `have` must not mean "some bundle on
      // this machine happens to share the name".
      const listTemplates = (templates() ?? []).map((template) => {
        const rows = Array.isArray(template?.members) ? template.members : []
        // No catalogue is passed to this tool (it takes no arguments), so the
        // only fact available is the one this service owns: which members a
        // stored workbench already lists. `have` from `planInstall` would need
        // `installed`, which is the Host's knowledge, not this service's.
        const accounted = rows.filter((member) => workbenches.some((entry) => (entry.members ?? []).some((listed) => listed.name === member.name))).length
        return {
          id: template.id,
          title: displayTitle(template.title, template.id),
          members: rows.length,
          // Named for what it counts: members of this template that some stored
          // workbench already lists. It is NOT "installations" — this service
          // has no plugin index, so a member nobody's workbench names is simply
          // unaccounted for here, which is what the second field says.
          membersInKnownWorkbenches: accounted,
          membersUnaccounted: rows.length - accounted,
          ...(template.description === undefined ? {} : { description: template.description }),
        }
      })
      const active = state.active ?? null
      return {
        templates: listTemplates,
        workbenches: workbenches.map((workbench) => summarize(workbench, state.active)),
        // Omitted, not `null`: the schema declares a string, and an absent key
        // is how this subset says "nothing".
        ...(active === null ? {} : { active }),
        unreadable: store.unreadable(),
      }
    },
  }

  const get = {
    name: 'workbench_get',
    description: 'Read one user workbench in full: title, members (with titles and enabled flags), nav, actions and capabilities.',
    parameters: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Workbench id, from workbench_list.' } },
      required: ['id'],
      additionalProperties: false,
    },
    output: {
      schema: objectSchema({ workbench: WORKBENCH_SCHEMA }),
      render,
    },
    execute(input) {
      return { workbench: stored(input?.id) }
    },
  }

  const preview = {
    name: 'workbench_preview',
    description: [
      'Show what installing a template or changing a workbench would do, read-only: which members are installed, missing or skipped on this platform, and which would be enabled or disabled.',
      'Pass template with bundles ([name, bundle] pairs from the Host\'s bundle list), or id with changes.',
      'Always call this before workbench_apply; the user must agree to the plan before anything is written.',
    ].join(' '),
    parameters: {
      type: 'object',
      properties: {
        template: { type: 'string', description: 'Template id, from workbench_list.' },
        id: { type: 'string', description: 'Workbench id, for planning changes.' },
        changes: { type: 'array', items: CHANGE_ITEM, description: 'The changes to plan.' },
        bundles: {
          type: 'array',
          description: 'The Host\'s bundles as [name, { installed, enabled, readOnlyReason? }] pairs.',
          items: { type: 'array', items: {} },
        },
      },
      additionalProperties: false,
    },
    output: {
      // One schema for both halves of this tool: a template plan answers
      // `template` + `rows` + `blocked` + `warnings`, a change plan answers
      // `id` + `workbench` + `rows` + `diff` + `undoSteps` too. Every property
      // is optional, so either shape validates.
      schema: objectSchema({
        template: { type: 'string' },
        id: { type: 'string' },
        // Which catalogue the rows were read against: `arguments` (a bundle
        // list was passed) or `unknown` (there was none, so every row's state
        // is `unknown` and nothing here claims an install). The market reads
        // the full index; the Agent reads only a list the Host handed it.
        catalogue: { type: 'string' },
        rows: { type: 'array', items: ROW_SCHEMA },
        blocked: { type: 'array', items: { type: 'string' } },
        warnings: { type: 'array', items: { type: 'string' } },
        workbench: WORKBENCH_SCHEMA,
        diff: { type: 'array', items: CHANGE_SCHEMA },
        undoSteps: { type: 'integer' },
      }),
      render,
    },
    execute(input) {
      return input?.template !== undefined
        ? previewTemplate(input.template, input.bundles)
        : previewChanges(input?.id, input?.changes ?? [], input?.bundles)
    },
  }

  const apply = {
    name: 'workbench_apply',
    description: [
      'Change a user workbench: add, remove, enable, disable or reorder a member, or rename the workbench.',
      'Refuses without confirm: true — without it this only returns the plan and writes nothing, so show that plan to the user first.',
      'Every write can be undone with workbench_undo. The workbench service itself and templates cannot be changed.',
    ].join(' '),
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Workbench id; must already exist.' },
        changes: { type: 'array', items: CHANGE_ITEM, description: 'The changes to make, in order.' },
        confirm: { type: 'boolean', description: 'true once the user has agreed to the plan from workbench_preview.' },
      },
      required: ['id', 'changes'],
      additionalProperties: false,
    },
    output: {
      // Both answers of this tool in one schema: a plan-only call carries
      // `applied: false` + `plan` + `diff`; a write carries `applied: true` +
      // `workbench` + `diff` + `undoSteps` + `record` + `requiresRestart`.
      schema: objectSchema({
        applied: { type: 'boolean' },
        plan: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            changes: { type: 'array', items: CHANGE_SCHEMA },
            workbench: WORKBENCH_SCHEMA,
            undoSteps: { type: 'integer' },
          },
          required: [],
        },
        workbench: WORKBENCH_SCHEMA,
        diff: { type: 'array', items: CHANGE_SCHEMA },
        undoSteps: { type: 'integer' },
        record: RECORD_SCHEMA,
        requiresRestart: { type: 'boolean' },
      }),
      render,
    },
    execute(input) {
      const workbench = stored(input?.id)
      const changes = readChanges(input?.changes)
      refuseServiceChange(changes)
      const { workbench: after, diff } = change(workbench, changes, { templates, now: at })
      const steps = undoSteps(changes)

      // The confirmation gate, before anything is written: no snapshot, no
      // definition, no record bundle. A caller that then agrees calls again
      // with confirm: true and pays for one validation more, which is cheaper
      // than leaving a snapshot of a change nobody made.
      if (input?.confirm !== true) {
        // `plan.changes` and `diff` are the SAME list, not two renderings of it:
        // the changes are what {@link change} actually did, so a `reorder` to
        // where the member already was — or any other no-op — is in neither.
        // Two different rules here is how the two halves drift apart.
        return { applied: false, plan: { id: workbench.id, changes: diff, workbench: after, undoSteps: steps }, diff }
      }

      // Undo is one step **per thing that changed**, which is what makes it a
      // stack walk rather than a jump: the store's `write` takes one snapshot
      // labelled `write`, so `apply` takes as many more as there are distinct
      // changes (a member-list edit, a rename). One `workbench_undo` then walks
      // back exactly one of them. See `undoSteps`, and the reorder test in
      // `test/tools.test.mjs` for what the store's own append costs on top.
      for (let step = 0; step < steps; step += 1) {
        const snapshot = store.snapshot(workbench.id, 'apply')
        if (snapshot.ok !== true) throw new Error(`cannot snapshot "${workbench.id}": ${(snapshot.errors ?? []).join('; ')}`)
      }

      const written = store.write(after)
      if (written.ok !== true) throw new Error(`cannot write "${workbench.id}": ${(written.errors ?? []).join('; ')}`)

      // The record bundle is derived (spec §5.4), so it is rebuilt here rather
      // than left for a later read: a bundle behind its workbench is what makes
      // the Agent's own `listBundles` see the old member set. A failure here is
      // REPORTED, never swallowed: the definition is written, so `applied` stays
      // true, but `record.written: false` plus the reason tells the caller the
      // bundle disagrees with it and it will be rebuilt on the next read.
      const record = rederived(written.workbench)

      const body = written.workbench
      return {
        applied: true,
        workbench: body,
        diff,
        undoSteps: steps,
        record,
        requiresRestart: changes.some((operation) => operation.op === 'add' || operation.op === 'remove'),
      }
    },
  }

  const undo = {
    name: 'workbench_undo',
    description: 'Walk back the last change to a user workbench (one step per call). Omit id to undo the active workbench.',
    parameters: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Workbench id; omitted, the active one.' } },
      additionalProperties: false,
    },
    output: {
      schema: objectSchema({
        ok: { type: 'boolean' },
        id: { type: 'string' },
        snapshot: {
          type: 'object',
          properties: { file: { type: 'string' }, at: { type: 'string' }, label: { type: 'string' } },
          required: [],
        },
        workbench: WORKBENCH_SCHEMA,
        record: RECORD_SCHEMA,
      }),
      render,
    },
    execute(input) {
      if (input?.id !== undefined) stored(input.id)
      const undone = store.undo(input?.id)
      if (undone.ok !== true) throw new Error((undone.errors ?? ['undo failed']).join('; '))
      const workbench = store.read(undone.id)
      // The definition is what `undo` promises to restore, so a bundle that
      // cannot be rebuilt is reported beside it rather than losing the `ok`.
      const record = workbench === undefined ? { written: false, error: 'the undone workbench is no longer readable' } : rederived(workbench)
      return { ok: true, id: undone.id, snapshot: undone.snapshot, workbench, record }
    },
  }

  return {
    list,
    get,
    preview,
    apply,
    undo,
    sectionText(activeId, workbench) {
      return buildSectionText(activeId, workbench)
    },
    /**
     * The same plan functions `preview` reads, exported so `test/tools.test.mjs`
     * can hold this copy to the market's on branches no single tool call
     * reaches (spec §3.2's plans must agree, not merely usually).
     */
    planInstall,
    planSwitch,
  }
}
