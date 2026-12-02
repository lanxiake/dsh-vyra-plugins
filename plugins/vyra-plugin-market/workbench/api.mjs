/**
 * Read the workbench service's answers into the shapes the market's page
 * draws, and turn an install plan into market orders.
 *
 * The market talks to `dsh-vyra-workbench` only over HTTP (spec §8), so
 * everything the page learns arrives as JSON. These three functions are the
 * whole of that reading: `readState` decides whether the service answered at
 * all, `summarize` shrinks a stored workbench to the row a card draws, and
 * `toOrders` turns `planInstall`'s rows into the orders the existing queue
 * already runs. All three are pure, so the bundle can carry them inline (like
 * `plan.mjs`) and the tests can call them directly.
 *
 * @module dsh-vyra-plugin-market/workbench/api
 */

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

/** `planInstall`'s state for a member no `listBundles()` entry answers for. */
const API_NOT_IN_INDEX = 'not-in-index'

/** The locale `summarize` prefers, then falls back from, in the order the Host does. */
const TITLE_LOCALES = ['zh', 'en']

/**
 * Read `GET /vyra-workbench/api/state`.
 *
 * The service answers `{ version, active, workbenches, history, unreadable }`;
 * when it is not installed the route does not exist and the caller has no JSON
 * to pass at all, and when it refuses, the body is the documented
 * `{ error: { code, message } }`. Both mean the same thing to the page — there
 * is no service — so they share one answer rather than two shapes the caller
 * must distinguish.
 * @param {unknown} json - the parsed body, or nothing when the request failed.
 * @returns {{ available: boolean, active?: string|null, workbenches?: string[], history?: unknown[] }} the state.
 */
export function readState(json) {
  if (!isRecord(json) || Object.hasOwn(json, 'error')) return { available: false }
  return {
    available: true,
    active: json.active ?? null,
    workbenches: Array.isArray(json.workbenches) ? json.workbenches : [],
    history: Array.isArray(json.history) ? json.history : [],
  }
}

/**
 * The one-line title of a localized map, in the same order the service prints
 * one: Chinese, English, then whatever locale the document happened to carry.
 * @param {unknown} title - the stored `title`.
 * @param {string} id - used when the document has no readable title.
 * @returns {string} the title a card shows.
 */
function displayTitle(title, id) {
  if (typeof title === 'string' && title !== '') return title
  if (!isRecord(title)) return String(id ?? '')
  for (const locale of TITLE_LOCALES) {
    const value = title[locale]
    if (typeof value === 'string' && value !== '') return value
  }
  const first = Object.values(title).find((value) => typeof value === 'string' && value !== '')
  return typeof first === 'string' ? first : String(id ?? '')
}

/**
 * Shrink one stored workbench to the row `GET /workbenches` already answers.
 *
 * A list of workbenches carrying their members, nav and actions would be an
 * order of magnitude more bytes than a card needs, so the member array is
 * counted and dropped: `members` here is a number, never the array. The full
 * document is `GET /workbenches/<id>` for whoever needs it.
 *
 * `lastEdit` is carried through because it is the one fact a card cannot derive:
 * `dirty` says a workbench was changed, and only `lastEdit` says by whom. It is
 * absent, not invented, when the document has none — a workbench that still
 * follows its template has no edit to report.
 * @param {object} workbench - a stored definition.
 * @returns {{id: string, title: string, members: number, enabled: number, active: boolean, dirty: boolean, updatedAt: unknown, origin: unknown, lastEdit?: unknown}} the card's facts.
 */
export function summarize(workbench) {
  const document = isRecord(workbench) ? workbench : {}
  const list = Array.isArray(document.members) ? document.members : []
  return {
    id: document.id,
    title: displayTitle(document.title, document.id),
    members: list.length,
    enabled: list.filter((member) => member?.enabled !== false).length,
    active: document.active === true,
    dirty: document.dirty === true,
    updatedAt: document.updatedAt ?? null,
    origin: document.origin ?? null,
    ...(document.lastEdit === undefined || document.lastEdit === null ? {} : { lastEdit: document.lastEdit }),
  }
}

/**
 * The orders a plan's installable members become.
 *
 * Only an `install` row that is not platform-conditional becomes an order.
 * `have` is already here and must not be reinstalled; `platform-skip` is not
 * this machine's; `not-in-index` is a member the index cannot name — the row the
 * plan itself labels "installing this will fail", so an order for it would make
 * the label a lie and spend a download on a certainty.
 *
 * A row marked `platform: 'unknown'` is deferred: the template said "only on
 * these platforms" and the caller could not read which platform it is on, so
 * ordering it would install a member the template meant to exclude — on a page
 * with no boot payload that is exactly what "Windows-only" turns into. It keeps
 * its `install` state in the plan (the person still sees it) and appears in the
 * plan's own `deferred` list; it gets an order only once the platform is known
 * and matches, at which point the row no longer carries the mark.
 *
 * @param {{rows?: object[]}} plan - a `planInstall` result.
 * @param {{entryOf?: (name: string) => object|undefined, versionOf?: (name: string) => object|undefined}} [remote] - how to complete each order.
 * @returns {object[]} one `{ action: 'install', name, entry, version? }` per installable member.
 */
export function toOrders(plan, remote = {}) {
  const rows = Array.isArray(plan?.rows) ? plan.rows : []
  const entryOf = typeof remote.entryOf === 'function' ? remote.entryOf : (name) => ({ name, title: {}, versions: [], installation: { status: 'not-installed' } })
  const versionOf = typeof remote.versionOf === 'function' ? remote.versionOf : () => undefined
  return rows
    .filter((row) => row?.state === 'install' && row.platform !== 'unknown')
    .map((row) => ({
      action: 'install',
      name: row.name,
      entry: entryOf(row.name) ?? { name: row.name, title: {}, versions: [], installation: { status: 'not-installed' } },
      ...(versionOf(row.name) === undefined ? {} : { version: versionOf(row.name) }),
    }))
}
