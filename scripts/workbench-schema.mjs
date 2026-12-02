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
 * Check one locale map of short display text.
 * @param value - the candidate map.
 * @param path - JSON path used in the error message.
 * @param max - per-language character cap.
 * @param errors - the list to append to.
 * @returns the normalized map, or undefined when it is not a usable map.
 */
function readTextMap(value, path, max, errors) {
  if (value === undefined) return {}
  if (!isRecord(value)) {
    errors.push(`${path}: must be an object of language → text`)
    return undefined
  }
  for (const [language, text] of Object.entries(value)) {
    if (!isText(text)) {
      errors.push(`${path}.${language}: must be a string`)
    } else if (text.length > max) {
      errors.push(`${path}.${language}: exceeds ${max} characters`)
    }
  }
  return { ...value }
}

/**
 * Check one `nav[]` / `actions[]` entry.
 * @param value - the candidate entry.
 * @param path - JSON path used in the error message.
 * @param errors - the list to append to.
 * @returns the normalized entry, or undefined when it is unusable.
 */
function readEntry(value, path, errors) {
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
  if (value.label !== undefined) readTextMap(value.label, `${path}.label`, MAX_TITLE, errors)
  return { ...value }
}

/**
 * Check one member and fill in the three defaults.
 * @param value - the candidate member.
 * @param path - JSON path used in the error message.
 * @param errors - the list to append to.
 * @returns the normalized member, or undefined when it cannot be repaired.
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
  if (value.title !== undefined) readTextMap(value.title, `${path}.title`, MAX_TITLE, errors)
  for (const flag of ['required', 'enabled']) {
    if (value[flag] !== undefined && typeof value[flag] !== 'boolean') {
      errors.push(`${path}.${flag}: must be true or false`)
    }
  }
  if (value.role !== undefined && !MEMBER_ROLES.has(value.role)) {
    errors.push(`${path}.role: unknown role "${value.role}" (workbench | domain | tool)`)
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

  const member = {
    name,
    ...(value.title === undefined ? {} : { title: { ...value.title } }),
    required: value.required ?? false,
    enabled: value.enabled ?? true,
    // `member` is not one of the spec's `workbench | domain | tool` roles: it
    // means "nothing was declared", which the market shows as a plain plugin.
    role: value.role ?? 'member',
    ...(value.when === undefined ? {} : { when: { ...value.when } }),
  }
  return member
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
  if (value.updatedAt !== undefined && Number.isNaN(Date.parse(value.updatedAt))) {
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

  const title = readTextMap(value.title, 'title', MAX_TITLE, errors)
  const description = readTextMap(value.description, 'description', MAX_DESCRIPTION, errors)
  const capabilities = value.capabilities === undefined
    ? undefined
    : readTextMap(value.capabilities, 'capabilities', MAX_CAPABILITIES, errors)

  const nav = (value.nav ?? []).map((entry, index) => readEntry(entry, `nav[${index}]`, errors))
  const actions = (value.actions ?? []).map((entry, index) => readEntry(entry, `actions[${index}]`, errors))
  if (!Array.isArray(value.nav ?? [])) errors.push('nav: must be an array')
  if (!Array.isArray(value.actions ?? [])) errors.push('actions: must be an array')

  const rawMembers = Array.isArray(value.members) ? value.members : []
  if (!Array.isArray(value.members)) {
    errors.push('members: must be an array')
  } else if (rawMembers.length === 0) {
    errors.push('members: must list at least 1 member')
  } else if (rawMembers.length > MAX_MEMBERS) {
    errors.push(`members: exceeds ${MAX_MEMBERS} members`)
  }
  const seen = new Set()
  const members = rawMembers.map((member, index) => {
    const read = readMember(member, `members[${index}]`, errors)
    if (read === undefined) return undefined
    if (seen.has(read.name)) {
      errors.push(`members[${index}].name: duplicate member ${JSON.stringify(read.name)}`)
    }
    seen.add(read.name)
    return read
  })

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
      members,
      ...(nav.length === 0 ? {} : { nav }),
      ...(actions.length === 0 ? {} : { actions }),
      ...(capabilities === undefined ? {} : { capabilities }),
      ...(value.updatedAt === undefined ? {} : { updatedAt: value.updatedAt }),
    },
  }
}
