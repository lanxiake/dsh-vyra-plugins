/**
 * Derive a workbench's nav, actions and capabilities from its members' own
 * `package.json` `dsh.workbench` blocks (spec §5.1.3), so a template author
 * gets a working page without retyping what each plugin already declares.
 *
 * The Host ignores `dsh.workbench`; only the market and the workbench service
 * read it, which is why this lives on this side of the fence.
 *
 * @module dsh-vyra-plugin-market/workbench/derive
 */

/** A derived capabilities sentence is capped at this many characters. */
const MAX_CAPABILITIES = 400

/** How two members' capability sentences are joined. */
const CAPABILITY_SEPARATOR = '；'

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Read one member's declaration, if the package declares one.
 * @param {unknown} pkg - the member's `package.json` object.
 * @returns {object|undefined} the `dsh.workbench` block, when it is an object.
 */
const declarationOf = (pkg) => (isRecord(pkg?.dsh?.workbench) ? pkg.dsh.workbench : undefined)

/**
 * Copy one `nav[]` / `actions[]` entry, attributing it to the member that
 * declared it. An entry without a usable id cannot be opened or shown, so it is
 * dropped rather than derived into a dead row; `label`, `workbench` and
 * `command` are carried only when the declaration has them.
 * @param {unknown} entry - the candidate entry.
 * @param {string} name - the declaring member's package name.
 * @returns {object|undefined} the attributed entry, or nothing to drop it.
 */
function attributed(entry, name) {
  if (!isRecord(entry) || typeof entry.id !== 'string' || entry.id === '') return undefined
  return {
    id: entry.id,
    ...(entry.label === undefined ? {} : { label: entry.label }),
    workbench: name,
    ...(entry.command === undefined ? {} : { command: entry.command }),
  }
}

/**
 * Collect one declaration list from a member, in declaration order.
 * @param {object|undefined} declaration - the member's `dsh.workbench` block.
 * @param {string} key - `'nav'` or `'actions'`.
 * @param {string} name - the declaring member's package name.
 * @returns {object[]} the usable entries; empty when the list is absent.
 */
function collect(declaration, key, name) {
  const list = declaration?.[key]
  if (!Array.isArray(list)) return []
  return list.flatMap((entry) => {
    const kept = attributed(entry, name)
    return kept === undefined ? [] : [kept]
  })
}

/**
 * Derive a workbench's page content from its members.
 *
 * `nav` and `actions` follow member order, each entry tagged with the member
 * that declared it so the page can say which plugin an entrance belongs to.
 * `capabilities` joins the members' Chinese sentences with 「；」 and cuts the
 * result at 400 characters — the cap the schema also enforces.
 * @param {{ name: string }[]} members - the workbench's members, in order.
 * @param {Map<string, object>} packages - each member's `package.json` by name.
 * @returns {{ nav: object[], actions: object[], capabilities: object }} the derived content.
 */
export function deriveFromMembers(members, packages) {
  const index = packages instanceof Map ? packages : new Map()
  const nav = []
  const actions = []
  const sentences = []

  for (const member of members ?? []) {
    const name = member?.name
    if (typeof name !== 'string' || name === '') continue
    const declaration = declarationOf(index.get(name))
    if (declaration === undefined) continue

    nav.push(...collect(declaration, 'nav', name))
    actions.push(...collect(declaration, 'actions', name))

    const text = declaration.capabilities?.zh
    if (typeof text === 'string' && text.trim() !== '') sentences.push(text.trim())
  }

  const capabilities = sentences.length === 0
    ? {}
    : { zh: sentences.join(CAPABILITY_SEPARATOR).slice(0, MAX_CAPABILITIES) }

  return { nav, actions, capabilities }
}
