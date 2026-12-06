/**
 * A small, self-contained validator.
 *
 * The plugin ships with no runtime dependencies: it is installed into a
 * user's profile and must not pull a schema library into every install. Only
 * the shapes this domain actually declares are supported — objects with
 * optional/default members, strings, finite numbers, integers, booleans,
 * enums, arrays, records, nullable, union of primitives, and refinements.
 *
 * A validator is a plain function `(value, path) => issues` that either returns
 * an empty array (valid, and `value` may have been normalised in place) or a
 * list of `{ path, message }`. {@link validate} is the only entry point the
 * rest of the plugin needs.
 *
 * @module dsh-vyra-media-studio/lib/schema
 */

/**
 * @typedef {object} Issue
 * @property {string} path - dotted path of the offending value, `''` for the root.
 * @property {string} message - what is wrong, in words the caller can act on.
 */

/** @typedef {(value: unknown, path?: string) => Issue[]} Validator */

/** Build a leaf validator that reports one message when `test` fails. */
function leaf(typeName, test, normalise) {
  const run = (value, path = '') => {
    if (test(value)) return normalise ? (normalise(value), []) : []
    return [{ path, message: `expected ${typeName}` }]
  }
  run.typeName = typeName
  return run
}

export const string = () => leaf('string', (v) => typeof v === 'string')
export const boolean = () => leaf('boolean', (v) => typeof v === 'boolean')
export const number = () => leaf('number', (v) => typeof v === 'number' && Number.isFinite(v))
export const integer = () => leaf('integer', (v) => Number.isInteger(v))

/** A string with at least one non-space character. */
export const nonEmpty = () => leaf('non-empty string', (v) => typeof v === 'string' && v.trim() !== '')

/** A number at or above `min`. */
export const minNumber = (min) => leaf(`number >= ${min}`, (v) => typeof v === 'number' && Number.isFinite(v) && v >= min)

/** An integer at or above `min`. */
export const minInteger = (min) => leaf(`integer >= ${min}`, (v) => Number.isInteger(v) && v >= min)

/** One of a fixed set of strings. */
export const oneOf = (values) => {
  const allowed = new Set(values)
  return leaf(`one of ${values.join(' | ')}`, (v) => typeof v === 'string' && allowed.has(v))
}

/** An array whose every member passes `item`. */
export function array(item, { min = 0 } = {}) {
  return (value, path = '') => {
    if (!Array.isArray(value)) return [{ path, message: 'expected array' }]
    if (value.length < min) return [{ path, message: `expected at least ${min} item(s)` }]
    const issues = []
    value.forEach((entry, index) => issues.push(...item(entry, `${path}[${index}]`)))
    return issues
  }
}

/** A value that may be `null`. */
export function nullable(inner) {
  return (value, path = '') => (value === null ? [] : inner(value, path))
}

/** A value matching at least one member. */
export function union(members) {
  return (value, path = '') => {
    for (const member of members) if (member(value, path).length === 0) return []
    return [{ path, message: 'did not match any accepted shape' }]
  }
}

/** A keyed collection whose every value passes `item`. */
export function record(item) {
  return (value, path = '') => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return [{ path, message: 'expected object' }]
    }
    const issues = []
    for (const [key, entry] of Object.entries(value)) issues.push(...item(entry, path ? `${path}.${key}` : key))
    return issues
  }
}

/**
 * An object with declared members.
 *
 * `members` maps a key to `{ schema, optional?, default? }`. A member with a
 * `default` is filled in place when the input lacks the key, so every record a
 * reader sees has the full shape even when it was written by an older caller.
 *
 * @param {Record<string, { schema: Validator, optional?: boolean, default?: unknown }>} members
 * @param {{ strict?: boolean }} [options] - when strict, unknown keys are refused.
 */
export function object(members, { strict = false } = {}) {
  const schema = (value, path = '') => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return [{ path, message: 'expected object' }]
    }
    const issues = []
    for (const [key, spec] of Object.entries(members)) {
      const childPath = path ? `${path}.${key}` : key
      const present = Object.hasOwn(value, key) && value[key] !== undefined
      if (!present) {
        if (Object.hasOwn(spec, 'default')) {
          value[key] = typeof spec.default === 'function' ? spec.default() : structuredClone(spec.default)
        } else if (!spec.optional) {
          issues.push({ path: childPath, message: 'required' })
        }
        continue
      }
      if (value[key] === null && spec.optional) continue
      issues.push(...spec.schema(value[key], childPath))
    }
    if (strict) {
      for (const key of Object.keys(value)) {
        if (!Object.hasOwn(members, key)) issues.push({ path: path ? `${path}.${key}` : key, message: 'unknown key' })
      }
    }
    return issues
  }
  schema.members = members
  return schema
}

/**
 * Validate a value and report every problem at once.
 *
 * @param {Validator} validator - the declared shape.
 * @param {unknown} value - the value to check; defaults are filled in place.
 * @returns {Issue[]} an empty array when the value is acceptable.
 */
export function validate(validator, value) {
  return validator(value, '')
}

/** Render issues as one line, for logs and for a tool result. */
export function describeIssues(issues) {
  return issues.map((issue) => (issue.path ? `${issue.path}: ${issue.message}` : issue.message)).join('; ')
}