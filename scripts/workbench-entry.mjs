/**
 * The two entry readers the build and the service share, parameterised by their
 * own limits and wording.
 *
 * `nav[]` and `actions[]` entries appear in a template and in a stored document,
 * and both halves must read them the same way — an entry the build accepts and
 * the service refuses (or the reverse) is exactly the kind of split the review
 * found between the member shapes. So the shape rule lives here, and each side
 * supplies only what genuinely differs: the character caps and the error wording.
 *
 * @module vyra-plugins/workbench-entry
 */

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value) => typeof value === 'string'

/**
 * Read one localized map of display text.
 * @param {unknown} value - the candidate map.
 * @param {string} path - JSON path used in the error message.
 * @param {number} max - per-language character cap.
 * @param {string[]} errors - the list to append to.
 * @returns {object|undefined} the checked copy, or `undefined` when it cannot be read.
 */
export function readTextMap(value, path, max, errors) {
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
 * Check one `nav[]` / `actions[]` entry, keeping only the keys the format has.
 * @param {unknown} value - the candidate entry.
 * @param {string} path - JSON path used in the error message (`nav[2]`).
 * @param {string[]} errors - the list to append to.
 * @param {{ maxId: number, maxLabel: number }} limits - the caller's caps.
 * @returns {object|undefined} the normalized entry, or `undefined` when it cannot be read.
 */
export function readEntry(value, path, errors, limits) {
  if (!isRecord(value) || !isText(value.id)) {
    errors.push(`${path}.id: must be a string`)
    return undefined
  }
  if (value.id.length === 0) errors.push(`${path}.id: must not be empty`)
  else if (value.id.length > limits.maxId) errors.push(`${path}.id: exceeds ${limits.maxId} characters`)
  for (const key of ['workbench', 'command']) {
    if (value[key] !== undefined && !isText(value[key])) errors.push(`${path}.${key}: must be a string`)
  }
  const label = value.label === undefined ? undefined : readTextMap(value.label, `${path}.label`, limits.maxLabel, errors)
  return {
    id: value.id,
    ...(label === undefined ? {} : { label }),
    ...(value.workbench === undefined ? {} : { workbench: value.workbench }),
    ...(value.command === undefined ? {} : { command: value.command }),
  }
}

/**
 * Check a list field: shape first, then every entry, dropping the unreadable ones.
 * @param {unknown} value - the candidate list (`undefined` is not an error).
 * @param {string} path - JSON path used in the error message.
 * @param {string[]} errors - the list to append to.
 * @param {(entry: unknown, path: string) => object|undefined} read - checks one entry.
 * @returns {object[]} the checked entries; empty when the field is absent or unusable.
 */
export function readList(value, path, errors, read) {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    errors.push(`${path}: must be an array`)
    return []
  }
  return value.flatMap((entry, index) => {
    const checked = read(entry, `${path}[${index}]`)
    return checked === undefined ? [] : [checked]
  })
}
