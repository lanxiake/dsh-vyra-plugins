/**
 * Validate one user workbench — the document the service stores at
 * `workbenches/<id>.json` (spec §5.2) — into the shape it writes back out.
 *
 * The rules are the template rules from `scripts/workbench-schema.mjs` plus the
 * three things a user document adds:
 *
 * - a **top-level key whitelist**, so a key this version does not know is
 *   dropped instead of persisted forever (`futureField` below);
 * - **credential stripping**: a key named `token`, `apiKey`, `password`, … is
 *   removed and its JSON path reported, never silently kept and never silently
 *   dropped (spec §9: 完全不存任何凭据);
 * - **`origin`**, which records where the workbench came from.
 *
 * The whitelist and the credential rule answer different questions, and the
 * tests pin that difference: `token` is reported in `stripped`, `futureField`
 * is not. A stripped key is *known to be unsafe* (the user must be told so they
 * can move the secret somewhere it belongs); a dropped key is merely
 * *unknown to this version* (reporting it would make every older service
 * version warn about every newer one's fields).
 *
 * Nothing here throws on bad input: an imported document comes from a file the
 * user picked or an Agent typed, so a problem is an `errors` entry, not an
 * exception that surfaces as a 500.
 *
 * @module dsh-vyra-workbench/schema
 */

/** The schema marker a user workbench carries. Any other value is another format. */
export const SCHEMA = 'vyra.workbench/1'

/** `^[a-z0-9][a-z0-9-]{1,39}$` — a workbench id is a file name, so it is a whitelist. */
const WORKBENCH_ID = /^[a-z0-9][a-z0-9-]{1,39}$/u

/**
 * `process.platform` values a member's `when.platforms` may name. Mirrors
 * `scripts/workbench-schema.mjs` and the market's `workbench/config.mjs`; a
 * group like `'mac'` is a typo, not an alias.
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

/**
 * The only keys a stored workbench may carry. `icon`, `audience` and `source`
 * belong to a template in the index, not to a user's own copy, so a document
 * bringing them in from a template loses them here on purpose.
 */
export const USER_WORKBENCH_KEYS = [
  'schema',
  'id',
  'title',
  'description',
  'origin',
  'dirty',
  'members',
  'nav',
  'actions',
  'capabilities',
  'createdAt',
  'updatedAt',
  'lastEdit',
]

const KEY_WHITELIST = new Set(USER_WORKBENCH_KEYS)

/**
 * The whitelist is documentation for the reader and an assertion for the tests;
 * enforcement is by construction (see the comment in `validateUserWorkbench`).
 * @param key - a key found in a candidate document.
 * @returns whether a stored workbench may carry it.
 */
export function isUserWorkbenchKey(key) {
  return KEY_WHITELIST.has(key)
}

/**
 * A key naming a credential. Matched anywhere in the document, at any depth —
 * not only at the top level — because a token is most likely to be hidden
 * inside a member or a nav entry.
 *
 * Three rules, all of them about the *name* rather than a list of secrets this
 * version happens to know:
 * 1. the whole name is a credential noun, optionally after separator-joined
 *    prefixes — `token`, `access_token`, `OPENAI_API_KEY`, `apiToken`, `key`;
 * 2. the name ends in `Key`, either as `_key` / `-key` (rule 1's `key` noun) or
 *    as a camelCase run ending in `Key` — `secretKey`, `privateKey`,
 *    `signingKey`;
 * 3. the same, for the other nouns the brief names, so `dbPassword` and
 *    `clientSecret` are caught although a bare `password` already is.
 *
 * The joining is what keeps the innocent names a workbench carries —
 * `capabilities`, `members`, `nav`, `actions`, `origin`, `lastEdit` and the
 * rest — out of it: `monkey` and `lastkey` have neither a separator nor a
 * capital before the run, so neither reads as a prefix plus `key`.
 * `test/store.test.mjs` pins both sides: the three `*Key` names are stripped,
 * the innocent list is not.
 *
 * `authorizationCode` (an OAuth grant, not a credential) and `title` /
 * `updatedAt` (no credential noun ends them) both stay.
 */
const CREDENTIAL_NOUNS = ['api[_-]?key', 'key', 'api[_-]?token', 'token', 'password', 'secret', 'authorization', 'credentials']
const CREDENTIAL_PREFIX = '(?:[a-z0-9]+[_-])*'
const CREDENTIAL_KEY = new RegExp(`^${CREDENTIAL_PREFIX}(?:${CREDENTIAL_NOUNS.join('|')})$`, 'iu')
/** Rules 2 and 3: a credential noun closing a camelCase name (`secretKey`, `dbPassword`). */
const CREDENTIAL_CAMEL = /(?:key|token|password|secret)$/iu

/** Where a user workbench came from (spec §5.2 `origin`). */
const ORIGIN_KINDS = new Set(['template', 'blank', 'import'])

/** `lastEdit.by`: who touched the document last (spec §6.3 trust markers). */
const EDITORS = new Set(['user', 'agent', 'template-sync'])

const MEMBER_ROLES = new Set(['workbench', 'domain', 'tool', 'member'])

/**
 * Where a member came from (spec §5.2 `members[]` "多了 addedAt / source",
 * §6.2 GC rule 1). `template` and `user` are the two the spec's GC rule reasons
 * about; `agent` is a member an Agent added, `import` one an imported document
 * brought in. Nothing assigns a default: a member written before the field
 * existed simply has none, and the reader treats a missing value as "unknown".
 */
const MEMBER_SOURCES = new Set(['template', 'user', 'agent', 'import'])

const MAX_MEMBERS = 40
const MAX_TITLE = 200
const MAX_DESCRIPTION = 200
const MAX_CAPABILITIES = 400
const MAX_ENTRY_ID = 80
const MAX_EDIT_NOTE = 120

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value) => typeof value === 'string'

/**
 * Whether `id` may name a workbench (and therefore a record bundle directory).
 *
 * The market plugin carries the same rule for its client half. Neither package
 * imports the other at runtime; `test/store.test.mjs` imports both and asserts
 * they answer identically, which is the only place a drift would be caught.
 * @param id - the candidate id.
 * @returns true only for 2–40 characters of `[a-z0-9-]` starting with a letter or digit.
 */
export function isWorkbenchId(id) {
  return typeof id === 'string' && WORKBENCH_ID.test(id)
}

/**
 * The package name of a workbench's record bundle (spec §5.4). Ids pass
 * {@link isWorkbenchId}, so two workbenches cannot generate one name.
 * @param id - the workbench id.
 * @returns `dsh-vyra-workbench-<id>-local`.
 */
export function recordBundleName(id) {
  return `dsh-vyra-workbench-${id}-local`
}

/**
 * Whether a key names a credential.
 * @param key - a property name found anywhere in a candidate document.
 * @returns true for the separator-joined spellings and for camelCase ones
 * (`secretKey`, `dbPassword`); false for `capabilities`, `title` and the rest.
 */
function isCredentialKey(key) {
  if (CREDENTIAL_KEY.test(key)) return true
  // A lower-case or digit word followed by a capitalised credential noun
  // (`secretKey`, `dbPassword`, `refreshToken`). A plain `monkey` or `lastkey`
  // has no capital at the join, so it is not one.
  const camel = /^[a-z0-9]+[A-Z][a-z0-9]*$/u.exec(key)
  return camel !== null && CREDENTIAL_CAMEL.test(key)
}

/**
 * Remove every credential-named key from a copy of `value`, recording where
 * each one was.
 * @param value - any JSON value; it is not mutated.
 * @param path - the JSON path of this value, `''` at the root.
 * @param out - receives one path per removed key.
 * @returns the cleaned copy, or `undefined` when the value was replaced by a credential.
 */
function stripCredentials(value, path, out) {
  if (Array.isArray(value)) return value.map((entry, index) => stripCredentials(entry, `${path}[${index}]`, out))
  if (!isRecord(value)) return value

  const cleaned = {}
  for (const [key, entry] of Object.entries(value)) {
    const at = path === '' ? key : `${path}.${key}`
    if (isCredentialKey(key)) {
      out.push(at)
      // A map keyed *by* the credential name (`{ credentials: { openai: '…' } }`)
      // has one more level of paths worth naming, so the user learns exactly
      // which entries went missing rather than only the parent key.
      if (isRecord(entry)) {
        for (const leaf of Object.keys(entry)) out.push(`${at}.${leaf}`)
      }
      continue
    }
    const child = stripCredentials(entry, at, out)
    if (child !== undefined) cleaned[key] = child
  }
  return cleaned
}

/**
 * Check a localized map of display text.
 * @param value - the candidate map; `undefined` is not an error (the field is
 * left out of the result).
 * @param path - JSON path used in the error message.
 * @param max - per-language character cap.
 * @param errors - the list to append to.
 * @returns the checked copy, or `undefined` when it cannot be read.
 */
function readTextMap(value, path, max, errors) {
  if (!isRecord(value)) {
    errors.push(`${path}: must be an object of language → text`)
    return undefined
  }
  for (const [language, text] of Object.entries(value)) {
    if (!isText(text)) errors.push(`${path}.${language}: must be a string`)
    else if (text.length > max) errors.push(`${path}.${language}: exceeds ${max} characters`)
  }
  return { ...value }
}

/**
 * Check one `nav[]` / `actions[]` entry. Unknown keys are dropped like unknown
 * top-level keys are.
 * @param value - the candidate entry.
 * @param path - JSON path used in the error message.
 * @param errors - the list to append to.
 * @returns the normalized entry, or `undefined` when it cannot be read.
 */
function readEntry(value, path, errors) {
  if (!isRecord(value) || !isText(value.id)) {
    errors.push(`${path}.id: must be a string`)
    return undefined
  }
  if (value.id.length === 0) errors.push(`${path}.id: must not be empty`)
  else if (value.id.length > MAX_ENTRY_ID) errors.push(`${path}.id: exceeds ${MAX_ENTRY_ID} characters`)
  for (const key of ['workbench', 'command']) {
    if (value[key] !== undefined && !isText(value[key])) errors.push(`${path}.${key}: must be a string`)
  }
  const label = value.label === undefined ? undefined : readTextMap(value.label, `${path}.label`, MAX_TITLE, errors)
  return {
    id: value.id,
    ...(label === undefined ? {} : { label }),
    ...(value.workbench === undefined ? {} : { workbench: value.workbench }),
    ...(value.command === undefined ? {} : { command: value.command }),
  }
}

/**
 * Check one member and fill in the three defaults (spec §5.1.2). Unknown member
 * keys are dropped, so a member borrowed from a template or another version is
 * stored as the same three-flag record every other member is.
 * @param value - the candidate member.
 * @param path - JSON path used in the error message.
 * @param errors - the list to append to.
 * @returns the normalized member, or `undefined` when it cannot be read.
 */
function readMember(value, path, errors) {
  if (!isRecord(value)) {
    errors.push(`${path}: must be an object`)
    return undefined
  }
  const name = value.name
  if (!isText(name) || name.length === 0) {
    errors.push(`${path}.name: must be a non-empty package name`)
    return undefined
  }
  const title = value.title === undefined ? undefined : readTextMap(value.title, `${path}.title`, MAX_TITLE, errors)
  for (const flag of ['required', 'enabled']) {
    if (value[flag] !== undefined && typeof value[flag] !== 'boolean') {
      errors.push(`${path}.${flag}: must be true or false`)
    }
  }
  if (value.role !== undefined && !MEMBER_ROLES.has(value.role)) {
    errors.push(`${path}.role: unknown role "${value.role}" (${[...MEMBER_ROLES].join(' | ')})`)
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
  // `addedAt` / `source` are what a user workbench's member carries on top of
  // the template's (spec §5.2); the rest of a template member is dropped.
  const addedAt = value.addedAt
  if (addedAt !== undefined && (!isText(addedAt) || Number.isNaN(Date.parse(addedAt)))) {
    errors.push(`${path}.addedAt: must be an ISO 8601 timestamp`)
  }
  // Where the member came from. Spec §6.2's GC rule uninstalls only members
  // recorded as `template` or `user`, so an unreadable value is refused rather
  // than defaulted: guessing `user` could uninstall a plugin the template
  // brought in.
  const source = value.source
  if (source !== undefined && !isText(source)) {
    errors.push(`${path}.source: must be a string`)
  } else if (source !== undefined && !MEMBER_SOURCES.has(source)) {
    errors.push(`${path}.source: unknown source ${JSON.stringify(source)} (${[...MEMBER_SOURCES].join(' | ')})`)
  }
  const when = value.when !== undefined && isRecord(value.when) && Array.isArray(value.when.platforms)
    ? { platforms: [...value.when.platforms] }
    : undefined
  return {
    name,
    ...(title === undefined ? {} : { title }),
    required: value.required ?? false,
    enabled: value.enabled ?? true,
    role: value.role ?? 'member',
    ...(when === undefined ? {} : { when }),
    ...(addedAt === undefined ? {} : { addedAt }),
    ...(source === undefined ? {} : { source }),
  }
}

/**
 * Read an optional list field as a checked array. The shape check runs before
 * any iteration: these lists arrive from untrusted JSON, and a throw here would
 * surface as a server error instead of a reported problem.
 * @param value - the candidate list (`undefined` when absent).
 * @param path - JSON path used in the error message.
 * @param errors - the list to append to.
 * @param read - checks one entry and returns it, or `undefined` to drop it.
 * @returns the checked entries; empty when the field is absent or unusable.
 */
function readList(value, path, errors, read) {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    errors.push(`${path}: must be an array`)
    return []
  }
  return value.flatMap((entry, index) => {
    const checked = read(entry, `${path}[${index}]`, errors)
    return checked === undefined ? [] : [checked]
  })
}

/**
 * Check `origin` (spec §5.2): where the workbench came from.
 * @param value - the candidate origin.
 * @param errors - the list to append to.
 * @returns the normalized origin, or `undefined` when it cannot be read.
 */
function readOrigin(value, errors) {
  if (!isRecord(value)) {
    errors.push('origin: must be an object with a "kind"')
    return undefined
  }
  if (!ORIGIN_KINDS.has(value.kind)) {
    errors.push(`origin.kind: unknown kind ${JSON.stringify(value.kind)} (${[...ORIGIN_KINDS].join(' | ')})`)
  }
  for (const key of ['templateId', 'templateUpdatedAt', 'at']) {
    if (value[key] !== undefined && !isText(value[key])) errors.push(`origin.${key}: must be a string`)
  }
  return {
    kind: value.kind,
    ...(value.templateId === undefined ? {} : { templateId: value.templateId }),
    ...(value.templateUpdatedAt === undefined ? {} : { templateUpdatedAt: value.templateUpdatedAt }),
    ...(value.at === undefined ? {} : { at: value.at }),
  }
}

/**
 * Check `lastEdit` (spec §6.3): who touched the document last, so the market
 * can mark an Agent-driven change apart from the user's own.
 * @param value - the candidate `lastEdit`.
 * @param errors - the list to append to.
 * @returns the normalized `lastEdit`, or `undefined` when it cannot be read.
 */
function readLastEdit(value, errors) {
  if (!isRecord(value)) {
    errors.push('lastEdit: must be an object')
    return undefined
  }
  if (!EDITORS.has(value.by)) {
    errors.push(`lastEdit.by: unknown editor ${JSON.stringify(value.by)} (${[...EDITORS].join(' | ')})`)
  }
  if (value.at !== undefined && (!isText(value.at) || Number.isNaN(Date.parse(value.at)))) {
    errors.push('lastEdit.at: must be an ISO 8601 timestamp')
  }
  if (value.note !== undefined
    && (!isText(value.note) || value.note.length > MAX_EDIT_NOTE)) {
    errors.push(`lastEdit.note: must be a string of at most ${MAX_EDIT_NOTE} characters`)
  }
  return {
    by: value.by,
    ...(value.at === undefined ? {} : { at: value.at }),
    ...(value.note === undefined ? {} : { note: value.note }),
  }
}

/**
 * Validate one user workbench and return the exact document the service stores.
 *
 * @param value - anything claiming to be a user workbench (a file read back, an
 * import, an Agent's request body).
 * @returns `{ ok: true, value, stripped }` with a normalized copy and one JSON
 * path per credential key removed, or `{ ok: false, errors }` with every problem,
 * each `<path>: <reason>`.
 */
export function validateUserWorkbench(value) {
  if (!isRecord(value)) return { ok: false, errors: ['(root): must be an object'], stripped: [] }

  const stripped = []
  const document = stripCredentials(value, '', stripped)

  const errors = []
  if (document.schema !== SCHEMA) errors.push(`schema: must be "${SCHEMA}"`)
  if (!isWorkbenchId(document.id)) errors.push('id: must match ^[a-z0-9][a-z0-9-]{1,39}$')

  // Every field below is read by name into the result, and nothing copies the
  // input wholesale, so a key `USER_WORKBENCH_KEYS` does not list cannot reach
  // the stored document. Encoding the rule in the reading is what makes the
  // whitelist impossible to forget when a field is added later.
  const textMap = (raw, name, max) => (raw === undefined ? {} : (readTextMap(raw, name, max, errors) ?? {}))
  const title = textMap(document.title, 'title', MAX_TITLE)
  const description = textMap(document.description, 'description', MAX_DESCRIPTION)
  const capabilities = document.capabilities === undefined
    ? undefined
    : readTextMap(document.capabilities, 'capabilities', MAX_CAPABILITIES, errors)

  const origin = document.origin === undefined ? undefined : readOrigin(document.origin, errors)
  if (document.dirty !== undefined && typeof document.dirty !== 'boolean') {
    errors.push('dirty: must be true or false')
  }
  const lastEdit = document.lastEdit === undefined ? undefined : readLastEdit(document.lastEdit, errors)

  for (const key of ['createdAt', 'updatedAt']) {
    const stamp = document[key]
    if (stamp !== undefined && (!isText(stamp) || Number.isNaN(Date.parse(stamp)))) {
      errors.push(`${key}: must be an ISO 8601 timestamp`)
    }
  }

  const nav = readList(document.nav, 'nav', errors, readEntry)
  const actions = readList(document.actions, 'actions', errors, readEntry)

  // The length checks read the input length on purpose: a member that was
  // dropped as unreadable still counts towards the cap the user hit.
  const members = readList(document.members, 'members', errors, readMember)
  if (Array.isArray(document.members)) {
    if (document.members.length === 0) errors.push('members: must list at least 1 member')
    else if (document.members.length > MAX_MEMBERS) errors.push(`members: exceeds ${MAX_MEMBERS} members`)
  }
  const seen = new Set()
  for (const [index, member] of members.entries()) {
    if (seen.has(member.name)) errors.push(`members[${index}].name: duplicate member ${JSON.stringify(member.name)}`)
    seen.add(member.name)
  }

  if (errors.length > 0) return { ok: false, errors, stripped }

  return {
    ok: true,
    stripped,
    value: {
      schema: SCHEMA,
      id: document.id,
      title,
      description,
      ...(origin === undefined ? {} : { origin }),
      dirty: document.dirty ?? false,
      members,
      ...(nav.length === 0 ? {} : { nav }),
      ...(actions.length === 0 ? {} : { actions }),
      ...(capabilities === undefined ? {} : { capabilities }),
      ...(isText(document.createdAt) ? { createdAt: document.createdAt } : {}),
      ...(isText(document.updatedAt) ? { updatedAt: document.updatedAt } : {}),
      ...(lastEdit === undefined ? {} : { lastEdit }),
    },
  }
}
