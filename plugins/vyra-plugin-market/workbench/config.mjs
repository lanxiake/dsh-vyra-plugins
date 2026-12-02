/**
 * Constants shared by the workbench layer: the market's client bundle, its
 * Node-side tests, and the `dsh-vyra-workbench` service.
 *
 * The plugin installs standalone, so nothing here is imported from the repo's
 * own `scripts/` directory — `WHEN_PLATFORMS` is mirrored from
 * `scripts/workbench-schema.mjs` instead, and `workbench.test.mjs` imports that
 * module from its relative path and asserts the two lists are equal, so the
 * copy cannot drift unnoticed.
 *
 * `client.js` cannot import this file (the Host evaluates the bundle as a
 * string, so a relative import has no reliable URL). Its factory reads the
 * same functions from `globalThis.__vyraWorkbenchPure__`, which a copy inlined
 * at the top of the bundle publishes; `test.mjs` compares the two.
 *
 * @module dsh-vyra-plugin-market/workbench/config
 */

/** The schema marker a workbench template carries. Any other value is another format. */
export const SCHEMA = 'vyra.workbench/1'

/** The Host package that stores workbenches and serves `/vyra-workbench/api`. */
export const SERVICE_PACKAGE = 'dsh-vyra-workbench'

/** The one route prefix the service binds; the market client reads and writes through it. */
export const API_PREFIX = '/vyra-workbench/api'

/**
 * `process.platform` values a member's `when.platforms` may name, in the order
 * the spec lists them. Mirrors `scripts/workbench-schema.mjs`; groups like
 * `'mac'` are typos the template cannot mean, not aliases.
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

/** `^[a-z0-9][a-z0-9-]{1,39}$` — a workbench id is a file name, so it is a whitelist. */
const WORKBENCH_ID = /^[a-z0-9][a-z0-9-]{1,39}$/u

/**
 * Whether `id` may name a workbench (and therefore a record bundle directory).
 * @param {unknown} id - the candidate id.
 * @returns {boolean} true only for 2–40 characters of `[a-z0-9-]` starting with a letter or digit.
 */
export function isWorkbenchId(id) {
  return typeof id === 'string' && WORKBENCH_ID.test(id)
}

/**
 * The package name of a workbench's record bundle. Ids pass
 * {@link isWorkbenchId}, so two workbenches cannot generate one name.
 * @param {string} id - the workbench id.
 * @returns {string} `dsh-vyra-workbench-<id>-local`.
 */
export function recordBundleName(id) {
  return `dsh-vyra-workbench-${id}-local`
}
