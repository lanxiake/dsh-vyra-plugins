/**
 * Validate one `vyra.workbench/1` template without any dependency.
 *
 * The same rules run in three places: `build-index.mjs` before a template is
 * published, `verify-index.ts` when the published document is checked, and the
 * workbench service when a user imports one. They live here so all three agree.
 *
 * A rejected template reports every problem it found, each as
 * `<json path>: <reason>` (e.g. `members[0].when.platforms: unknown platform
 * "mips"`), so the author is told what to fix instead of one error per build.
 *
 * @module dsh-vyra-plugins/workbench-schema
 */

/** The schema marker a template must carry. Any other value is a different format. */
const WORKBENCH_SCHEMA = 'vyra.workbench/1'

/**
 * `process.platform` values a member's `when.platforms` may name, in the order
 * the spec lists them. Anything else is a typo the template cannot mean —
 * groups like `'mac'` are rejected rather than guessed at.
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

/** `^[a-z0-9][a-z0-9-]{1,39}$` as a source string, so callers can embed it. */
const ID_PATTERN = '^[a-z0-9][a-z0-9-]{1,39}$'
const ID = new RegExp(ID_PATTERN, 'u')

const MAX_MEMBERS = 40
const MAX_TITLE = 200
const MAX_DESCRIPTION = 200
const MAX_CAPABILITIES = 400
const MAX_ENTRY_ID = 80

// `member` is the default: nothing was declared, which the market shows as a plain plugin.
// It is accepted on input as well as produced on output, so a validated template can be
// validated again unchanged.
const MEMBER_ROLES = new Set(['workbench', 'domain', 'tool', 'member'])

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

/** `is something` — reads as a plain-English type test inside `if (!…)` checks. */
const isText = (value) => typeof value === 'string'

/**
 * Check a localized map of display text.
 * @param value - the candidate map; `undefined` is not an error (the field is
 * dropped from the result).
 * @param path - JSON path used in the error message.
 * @param max - per-language character cap.
 * @param errors - the list to append to.
 * @returns a `[map]` tuple holding the normalized copy — `[]` when `value` is
 * not usable, so the caller decides what a failure means instead of receiving
 * `undefined` that only the error list disambiguates.
 */
function readTextMap(value, path, max, errors) {
  if (!isRecord(value)) {
    errors.push(`${path}: must be an object of language → text`)
    return []
  }
  for (const [language, text] of Object.entries(value)) {
    if (!isText(text)) {
      errors.push(`${path}.${language}: must be a string`)
    } else if (text.length > max) {
      errors.push(`${path}.${language}: exceeds ${max} characters`)
    }
  }
  return [{ ...value }]
}

/**
 * Check one `nav[]` / `actions[]` entry.
 * @param value - the candidate entry.
 * @param path - JSON path used in the error message.
 * @param errors - the list to append to.
 * @returns the normalized entry, or an empty tuple when it is unusable.
 */
function readEntry(value, path, errors) {
  const result = readEntryOrDrop(value, path, errors)
  return result === undefined ? [] : [result]
}

/** The `readEntry` body; `undefined` means "drop this entry". */
function readEntryOrDrop(value, path, errors) {
  if (!isRecord(value) || !isText(value.id)) {
    errors.push(`${path}.id: must be a string`)
    return undefined
  }
  if (value.id.length === 0) {
    errors.push(`${path}.id: must not be empty`)
  } else if (value.id.length > MAX_ENTRY_ID) {
    errors.push(`${path}.id: exceeds ${MAX_ENTRY_ID} characters`)
  }
  // A label is optional (the panel's own title is used when it is missing), but
  // display text of unknown shape would be rendered as `[object Object]`.
  const label = value.label === undefined ? undefined : readTextMap(value.label, `${path}.label`, MAX_TITLE, errors)[0]
  return {
    id: value.id,
    ...(label === undefined ? {} : { label }),
    ...(value.workbench === undefined ? {} : { workbench: value.workbench }),
    ...(value.command === undefined ? {} : { command: value.command }),
  }
}

/**
 * Check one member and fill in the three defaults.
 * @param value - the candidate member.
 * @param path - JSON path used in the error message.
 * @param errors - the list to append to.
 * @returns the normalized member, or an empty tuple when it cannot be read.
 */
function readMember(value, path, errors) {
  const result = readMemberOrDrop(value, path, errors)
  return result === undefined ? [] : [result]
}

/** The `readMember` body; `undefined` means "drop this member". */
function readMemberOrDrop(value, path, errors) {
  if (!isRecord(value)) {
    errors.push(`${path}: must be an object`)
    return undefined
  }
  const name = value.name
  if (!isText(name) || name.length === 0) {
    errors.push(`${path}.name: must be a non-empty package name`)
    return undefined
  }
  const title = value.title === undefined ? undefined : readTextMap(value.title, `${path}.title`, MAX_TITLE, errors)[0]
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
    } else {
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

  return {
    name,
    ...(title === undefined ? {} : { title }),
    required: value.required ?? false,
    enabled: value.enabled ?? true,
    role: value.role ?? 'member',
    ...(value.when === undefined ? {} : { when: { ...value.when } }),
  }
}

/**
 * Read an optional list field as a checked array, dropping entries that could
 * not be read. The shape check runs before any iteration: these lists arrive
 * from untrusted JSON (an import), and a throw here would surface as a server
 * error instead of a reported problem.
 * @param value - the candidate list (`undefined` when absent).
 * @param path - JSON path used in the error message.
 * @param errors - the list to append to.
 * @param read - checks one entry and returns it, or nothing to drop it.
 * @returns the checked entries; empty when the field is absent or unusable.
 */
function readList(value, path, errors, read) {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    errors.push(`${path}: must be an array`)
    return []
  }
  return value.flatMap((entry, index) => read(entry, `${path}[${index}]`, errors))
}

/**
 * Validate one template.
 * @param value - anything claiming to be a `vyra.workbench/1` template.
 * @returns `{ ok: true, value }` with a normalized copy (members carry
 * `required`/`enabled`/`role`; a missing `title`/`description` reads as `{}`),
 * or `{ ok: false, errors }` with every problem, each `<path>: <reason>`.
 */
export function validateWorkbench(value) {
  const errors = []
  if (!isRecord(value)) {
    return { ok: false, errors: ['(root): must be an object'] }
  }

  if (value.schema !== WORKBENCH_SCHEMA) {
    errors.push(`schema: must be "${WORKBENCH_SCHEMA}"`)
  }
  if (!isText(value.id) || !ID.test(value.id)) {
    errors.push(`id: must match ${ID_PATTERN}`)
  }
  // `icon` is a path relative to the index, never a URL or an absolute path:
  // it is resolved against the market's own document.
  if (value.icon !== undefined && (!isText(value.icon) || /^[a-z]+:|^\/|\\|\.\./iu.test(value.icon))) {
    errors.push('icon: must be a relative path inside the index (no scheme, no leading slash, no "..")')
  }
  if (value.source !== undefined && (!isText(value.source) || value.source.trim() === '')) {
    errors.push('source: must be a non-empty string')
  }
  if (value.updatedAt !== undefined && (!isText(value.updatedAt) || Number.isNaN(Date.parse(value.updatedAt)))) {
    errors.push('updatedAt: must be an ISO 8601 timestamp')
  }
  if (value.audience !== undefined) {
    if (!isRecord(value.audience)) {
      errors.push('audience: must be an object')
    } else if (value.audience.roles !== undefined
      && (!Array.isArray(value.audience.roles) || !value.audience.roles.every(isText))) {
      errors.push('audience.roles: must be an array of strings')
    }
  }

  // Each text map is read once, with its failure mode stated here rather than
  // inferred from the error list: absent → `{}`, present but unusable → `{}`
  // (the error is already recorded), usable → the checked copy.
  const textMap = (raw, name, max) => (raw === undefined ? {} : (readTextMap(raw, name, max, errors)[0] ?? {}))
  const title = textMap(value.title, 'title', MAX_TITLE)
  const description = textMap(value.description, 'description', MAX_DESCRIPTION)
  const capabilities = value.capabilities === undefined
    ? undefined
    : readTextMap(value.capabilities, 'capabilities', MAX_CAPABILITIES, errors)[0]

  const nav = readList(value.nav, 'nav', errors, readEntry)
  const actions = readList(value.actions, 'actions', errors, readEntry)

  // A dropped member already recorded its own reason, so the list reader adds
  // none; the length checks below then speak for themselves.
  const rawMembers = readList(value.members, 'members', errors, readMember)
  if (Array.isArray(value.members)) {
    if (value.members.length === 0) {
      errors.push('members: must list at least 1 member')
    } else if (value.members.length > MAX_MEMBERS) {
      errors.push(`members: exceeds ${MAX_MEMBERS} members`)
    }
  }
  const seen = new Set()
  for (const [index, member] of rawMembers.entries()) {
    if (seen.has(member.name)) {
      errors.push(`members[${index}].name: duplicate member ${JSON.stringify(member.name)}`)
    }
    seen.add(member.name)
  }

  if (errors.length > 0) return { ok: false, errors }

  return {
    ok: true,
    value: {
      schema: WORKBENCH_SCHEMA,
      id: value.id,
      title,
      description,
      ...(value.icon === undefined ? {} : { icon: value.icon }),
      ...(value.audience === undefined ? {} : { audience: structuredClone(value.audience) }),
      ...(value.source === undefined ? {} : { source: value.source }),
      members: rawMembers,
      ...(nav.length === 0 ? {} : { nav }),
      ...(actions.length === 0 ? {} : { actions }),
      ...(capabilities === undefined ? {} : { capabilities }),
      ...(value.updatedAt === undefined ? {} : { updatedAt: value.updatedAt }),
    },
  }
}

/**
 * Check the index's top-level `workbenches[]`.
 *
 * Two rules, both about the document a client will actually fetch: every
 * template must pass {@link validateWorkbench}, and every member must be a
 * package the index carries — a template is a promise to install those plugins,
 * so a dangling name would publish that promise broken. Ids must be unique
 * because the shelf and the workbench storage both key on them.
 *
 * It lives here, next to `validateWorkbench`, so `build-index.mjs`,
 * `verify-index.ts` and the tests share one implementation and one wording.
 * @param document - the parsed index, before format-1 validation drops the member.
 * @param packages - every package name the index lists.
 * @returns one `workbench <id>: <problem>` string per problem; empty when fine.
 */
export function checkWorkbenches(document, packages) {
  const workbenches = document?.workbenches
  if (workbenches === undefined) return []
  if (!Array.isArray(workbenches)) return ['workbenches: must be an array of templates']

  const failures = []
  const ids = new Set()
  for (const [position, template] of workbenches.entries()) {
    // The id is read before validation so a template that cannot be validated
    // still names itself in the failure.
    const named = template?.id
    const id = isText(named) && named !== '' ? named : `(workbenches[${position}])`
    const problem = (detail) => `workbench ${id}: ${detail}`
    const validated = validateWorkbench(template)
    if (validated.ok) {
      for (const [index, member] of validated.value.members.entries()) {
        if (!packages.has(member.name)) {
          failures.push(problem(`members[${index}].name "${member.name}" is not in this index`))
        }
      }
    } else {
      for (const detail of validated.errors) failures.push(problem(detail))
    }
    if (isText(named) && named !== '') {
      if (ids.has(named)) failures.push(problem('duplicate template id'))
      ids.add(named)
    }
  }
  return failures
}
