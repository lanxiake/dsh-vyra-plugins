/**
 * The `vyra.workbench/1` rule: one implementation, three callers.
 *
 * Workbench documents are validated in three places, and they must agree:
 *
 * - build time — `scripts/build-index.mjs` refuses to publish a template that
 *   does not pass, and `scripts/verify-index.ts` re-checks the published file;
 * - the service — `plugins/dsh-vyra-workbench/lib/schema.mjs` checks every
 *   document it stores, **by importing this file** (the plugin lists
 *   `../../scripts` in its `files`, so an installed copy still has it);
 * - the market page — its client bundle cannot import anything, so it inlines
 *   `normalizeMembers` and the id rule; `workbench.test.mjs` compares the two on
 *   the same inputs.
 *
 * Everything here is pure and throws on nothing: a template or an imported
 * document is untrusted input, so a problem is a returned string, never an
 * exception.
 *
 * @module vyra-plugins/workbench-schema
 */

import { readEntry as readEntryRule, readList as readListRule, readTextMap as readTextMapRule } from './workbench-entry.mjs'

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value) => typeof value === 'string'

/** The caps a template's entries are checked against. */
const ENTRY_LIMITS = { maxId: 80, maxLabel: 200 }

/** The schema marker a workbench carries. Any other value is another format. */
export const SCHEMA = 'vyra.workbench/1'

/** `^[a-z0-9][a-z0-9-]{1,39}$` — a workbench id is a file name, so it is a whitelist. */
const WORKBENCH_ID = /^[a-z0-9][a-z0-9-]{1,39}$/u

/**
 * `process.platform` values a member's `when.platforms` may name, in the order
 * the spec lists them. The market's `workbench/config.mjs` mirrors this list and
 * `workbench.test.mjs` compares the two; a group like `'mac'` is a typo, not an
 * alias.
 */
export const WHEN_PLATFORMS = [
  'win32',
  'darwin',
  'linux',
  'wsl',
  'freebsd',
  'openbsd',
  'sunos',
  'aix',
  'android',
  'cygwin',
  'netbsd',
  'haiku',
]

/** The roles a member may take (spec §4.2). `member` is the stored default. */
export const MEMBER_ROLES = ['workbench', 'domain', 'tool', 'member']

/**
 * Who may be recorded as `lastEdit.by` (spec §6.3).
 *
 * - `user` — the person edited it on the market page;
 * - `agent` — an Agent changed it through `workbench_apply`;
 * - `template-sync` — the page refreshed it from its template;
 * - `template` — the spelling the market wrote before `template-sync` existed.
 *   Accepted so a document written by that build still validates, and rewritten
 *   to `template-sync` on the way in (see `normalizeEditor`).
 */
export const EDITORS = ['user', 'agent', 'template-sync', 'template']

/** Where a member came from (spec §5.2, §6.2 GC rule 1). */
export const MEMBER_SOURCES = ['template', 'user', 'agent', 'import']

const MAX_MEMBERS = 40
const MAX_TITLE = 200
const MAX_DESCRIPTION = 200
const MAX_CAPABILITIES = 400
const MAX_ENTRY_ID = 80


/**
 * Whether `id` may name a workbench (and therefore a record bundle directory).
 * @param {unknown} id - the candidate id.
 * @returns {boolean} true only for 2–40 characters of `[a-z0-9-]` starting with a letter or digit.
 */
export function isWorkbenchId(id) {
  return typeof id === 'string' && WORKBENCH_ID.test(id)
}

/**
 * The package name of a workbench's record bundle (spec §5.4). Ids pass
 * {@link isWorkbenchId}, so two workbenches cannot generate one name.
 * @param {string} id - the workbench id.
 * @returns {string} `dsh-vyra-workbench-<id>-local`.
 */
export function recordBundleName(id) {
  return `dsh-vyra-workbench-${id}-local`
}

/**
 * Read one localized map of display text, through the shared entry rule.
 * @param {unknown} value - the candidate map.
 * @param {string} path - JSON path used in the error message.
 * @param {number} max - per-language character cap.
 * @param {string[]} errors - the list to append to.
 * @returns {object|undefined} the checked copy, or `undefined` when it cannot be read.
 */
function readTextMap(value, path, max, errors) {
  return readTextMapRule(value, path, max, errors)
}

/**
 * Fold `lastEdit.by` onto the one spelling this version writes.
 * @param {unknown} by - a candidate editor.
 * @returns {string} `template-sync` for the retired `template` spelling, else `by` unchanged.
 */
export function normalizeEditor(by) {
  return by === 'template' ? 'template-sync' : by
}

/**
 * The one member shape every reader and writer agrees on (spec §5.1.2).
 *
 * Five writers hand members around — a template, the market's client bundle,
 * the service's record-bundle rewrite, the page's own edits, and an imported
 * document — and before this function they did not agree. A member could be a
 * bare package name, or an object that dropped `title` and `when`, and the
 * consequence was a switch plan that came out empty and a platform rule that
 * silently disappeared.
 *
 * Accepted input:
 * - `'dsh-ffmpeg'` — a bare name: `required: false`, `enabled: true`,
 *   `role: 'member'`;
 * - `{ name, required?, enabled?, role?, title?, when?, addedAt?, source? }` —
 *   anything a template (with `role`) or a stored document (with `addedAt`,
 *   `source`) carries;
 * - a non-empty array of the above. The market's edit path passes
 *   `{ members: [...] }` wrapped in one more array; flattening it here is why
 *   the page and the service agree on what was written.
 *
 * Output is **constant**: every member is an object with `name`, `required`,
 * `enabled` and `role` always present (defaults `false`, `true`, `'member'`);
 * `title`, `when`, `addedAt` and `source` only when the input carried them. A
 * missing `title` stays missing — inventing one would put a guessed label on a
 * package that never declared it.
 *
 * `role` never defaults to `'member'` *silently* for a template member: the spec
 * annotates it as display/recommendation only, and the service's own record
 * rewrite keeps whatever the template said. A member with no role is
 * `'member'`, which is a shape, not a claim.
 *
 * @param {unknown} members - anything claiming to be a member list.
 * @returns {object[]} the normalized members, in input order, duplicates not removed.
 */
export function normalizeMembers(members) {
  const list = Array.isArray(members) ? members.flat() : []
  const out = []
  for (const entry of list) {
    if (isText(entry)) {
      if (entry === '') continue
      out.push({ name: entry, required: false, enabled: true, role: 'member' })
      continue
    }
    if (!isRecord(entry) || !isText(entry.name) || entry.name === '') continue
    const when = isRecord(entry.when) && Array.isArray(entry.when.platforms)
      ? { platforms: [...entry.when.platforms] }
      : undefined
    out.push({
      name: entry.name,
      ...(entry.title === undefined ? {} : { title: entry.title }),
      required: entry.required === true,
      enabled: entry.enabled !== false,
      role: isText(entry.role) && MEMBER_ROLES.includes(entry.role) ? entry.role : 'member',
      ...(when === undefined ? {} : { when }),
      ...(isText(entry.addedAt) ? { addedAt: entry.addedAt } : {}),
      ...(isText(entry.source) && MEMBER_SOURCES.includes(entry.source) ? { source: entry.source } : {}),
    })
  }
  return out
}

/**
 * Check one member and report every problem with it.
 * @param {unknown} value - the candidate member.
 * @param {string} path - JSON path used in the error message.
 * @param {string[]} errors - the list to append to.
 * @param {{ platform?: boolean }} [options] - `platform: false` for a template
 * checked without the platform list (the service has the same list; the build
 * checks it here, so both sides agree).
 * @returns {object|undefined} the normalized member, or `undefined` when it cannot be read.
 */
function readMember(value, path, errors) {
  const [member] = normalizeMembers([value])
  if (member === undefined) {
    errors.push(`${path}.name: must be a non-empty package name`)
    return undefined
  }
  if (!isRecord(value)) {
    errors.push(`${path}: must be an object`)
    return undefined
  }
  if (value.title !== undefined) readTextMap(value.title, `${path}.title`, MAX_TITLE, errors)
  for (const flag of ['required', 'enabled']) {
    if (value[flag] !== undefined && typeof value[flag] !== 'boolean') {
      errors.push(`${path}.${flag}: must be true or false`)
    }
  }
  if (value.role !== undefined && !MEMBER_ROLES.includes(value.role)) {
    errors.push(`${path}.role: unknown role "${value.role}" (${MEMBER_ROLES.join(' | ')})`)
  }
  if (value.when !== undefined) {
    if (!isRecord(value.when)) {
      errors.push(`${path}.when: must be an object`)
    } else if (value.when.platforms !== undefined) {
      const platforms = value.when.platforms
      if (!Array.isArray(platforms) || platforms.length === 0) {
        errors.push(`${path}.when.platforms: must be a non-empty array`)
      } else {
        for (const platform of platforms) {
          if (!WHEN_PLATFORMS.includes(platform)) {
            errors.push(`${path}.when.platforms: unknown platform ${JSON.stringify(platform)}`)
          }
        }
      }
    }
  }
  if (value.addedAt !== undefined && (!isText(value.addedAt) || Number.isNaN(Date.parse(value.addedAt)))) {
    errors.push(`${path}.addedAt: must be an ISO 8601 timestamp`)
  }
  if (value.source !== undefined && (!isText(value.source) || !MEMBER_SOURCES.includes(value.source))) {
    errors.push(`${path}.source: unknown source ${JSON.stringify(value.source)} (${MEMBER_SOURCES.join(' | ')})`)
  }
  return member
}

/**
 * Validate one template (spec §5.1) and return it with every field normalized.
 *
 * A template is what the index publishes and the market shelf draws, so this is
 * the build-time gate: `build-index.mjs` refuses to write a document any of
 * whose templates fails, and `verify-index.ts` re-checks the published file.
 *
 * @param {unknown} value - anything claiming to be a template.
 * @returns {{ ok: true, value: object } | { ok: false, errors: string[] }} the checked template.
 */
export function validateWorkbench(value) {
  if (!isRecord(value)) return { ok: false, errors: ['(root): must be an object'] }
  const errors = []
  if (value.schema !== SCHEMA) errors.push(`schema: must be "${SCHEMA}"`)
  if (!isWorkbenchId(value.id)) errors.push('id: must match ^[a-z0-9][a-z0-9-]{1,39}$')

  const title = value.title === undefined ? undefined : readTextMap(value.title, 'title', MAX_TITLE, errors)
  const description = value.description === undefined ? undefined : readTextMap(value.description, 'description', MAX_DESCRIPTION, errors)
  const capabilities = value.capabilities === undefined ? undefined : readTextMap(value.capabilities, 'capabilities', MAX_CAPABILITIES, errors)
  if (value.icon !== undefined && !isText(value.icon)) errors.push('icon: must be a string')
  if (value.source !== undefined && !isText(value.source)) errors.push('source: must be a string')
  if (value.updatedAt !== undefined && (!isText(value.updatedAt) || Number.isNaN(Date.parse(value.updatedAt)))) {
    errors.push('updatedAt: must be an ISO 8601 timestamp')
  }
  if (value.audience !== undefined && !isRecord(value.audience)) errors.push('audience: must be an object')

  const nav = readListRule(value.nav, 'nav', errors, (entry, path) => readEntryRule(entry, path, errors, ENTRY_LIMITS))
  const actions = readListRule(value.actions, 'actions', errors, (entry, path) => readEntryRule(entry, path, errors, ENTRY_LIMITS))
  const members = readListRule(value.members, 'members', errors, (entry, path) => readMember(entry, path, errors))
  if (Array.isArray(value.members)) {
    if (value.members.length === 0) errors.push('members: must list at least 1 member')
    else if (value.members.length > MAX_MEMBERS) errors.push(`members: exceeds ${MAX_MEMBERS} members`)
  }
  const seen = new Set()
  for (const [index, member] of members.entries()) {
    if (seen.has(member.name)) errors.push(`members[${index}].name: duplicate member ${JSON.stringify(member.name)}`)
    seen.add(member.name)
  }

  if (errors.length > 0) return { ok: false, errors }
  return {
    ok: true,
    value: {
      schema: SCHEMA,
      id: value.id,
      ...(title === undefined ? {} : { title }),
      ...(description === undefined ? {} : { description }),
      ...(value.icon === undefined ? {} : { icon: value.icon }),
      ...(value.audience === undefined ? {} : { audience: value.audience }),
      ...(value.source === undefined ? {} : { source: value.source }),
      members,
      nav,
      actions,
      ...(capabilities === undefined ? {} : { capabilities }),
      ...(isText(value.updatedAt) ? { updatedAt: value.updatedAt } : {}),
    },
  }
}

/**
 * Check a document's top-level `workbenches[]`.
 *
 * Two rules, both about the document a client will actually fetch: every
 * template passes `validateWorkbench`, and every member names a package the
 * index carries (a template is a promise to install those plugins, so a dangling
 * name would publish that promise broken). Ids must be unique because the shelf
 * and the workbench storage both key on them.
 *
 * @param {unknown} document - a parsed index document.
 * @param {ReadonlySet<string>} packages - every plugin name the index lists.
 * @returns {string[]} one `workbench <id>: <problem>` per problem; empty when fine.
 */
export function checkWorkbenches(document, packages) {
  const problems = []
  if (!isRecord(document)) return ['(root): must be an object']
  const list = document.workbenches
  if (list === undefined) return problems
  if (!Array.isArray(list)) return ['workbenches: must be an array']
  const seen = new Set()
  for (const [index, template] of list.entries()) {
    const checked = validateWorkbench(template)
    const id = isRecord(template) && isText(template.id) ? template.id : `#${index}`
    if (!checked.ok) {
      for (const error of checked.errors) problems.push(`workbench ${id}: ${error}`)
      continue
    }
    if (seen.has(id)) problems.push(`workbench ${id}: duplicate id`)
    seen.add(id)
    if (!isRecord(template)) continue
    for (const [position, member] of checked.value.members.entries()) {
      if (!packages.has(member.name)) {
        problems.push(`workbench ${id}: members[${position}].name "${member.name}" is not in this index`)
      }
    }
  }
  return problems
}
