/**
 * The two plans a workbench page shows before it changes anything: what
 * installing a template would do (spec §6.1), and which members a switch would
 * enable or disable (spec §6.3).
 *
 * Both are pure — they read the template and the Host's `listBundles()` map and
 * return what a person can read before confirming. No network, no profile
 * writes, so the page and the Agent agree on what "apply" means.
 *
 * @module dsh-vyra-plugin-market/workbench/plan
 */

/** A member the platform rule does not match: not installed, not failed. */
const PLATFORM_SKIP = 'platform-skip'

/** A member name the index does not carry, so there is nothing to install. */
const NOT_IN_INDEX = 'not-in-index'

/** A member is enabled unless the template says otherwise. */
const isOptional = (member) => member.required !== true

/** Whether the Host allows the bundle to be disabled (`readOnlyReason` absent). */
const MANAGEMENT_REQUIRED = 'management-required'

/**
 * Whether a member's `when.platforms` matches the platform running the market.
 *
 * Three answers, not two. A member without `when` carries no rule and always
 * applies. When the platform *is* known, the rule decides. When it is not — the
 * browser page has no `process.platform`, and its boot payload may not carry
 * one — a member with a rule is neither matched nor refused: calling it
 * "unsupported" would be a claim the caller has no fact for, and would hide a
 * member that works on this very machine.
 * @param {object} member - a template member.
 * @param {string|undefined} platform - `process.platform`, or `'wsl'`; undefined when unknown.
 * @returns {'matches'|'mismatch'|'unknown'} how the rule reads.
 */
function platformMatch(member, platform) {
  const platforms = member?.when?.platforms
  if (!Array.isArray(platforms)) return 'matches'
  if (typeof platform !== 'string' || platform === '') return 'unknown'
  return platforms.includes(platform) ? 'matches' : 'mismatch'
}

/**
 * Plan installing one template, one row per member in template order
 * (spec §6.1 steps 1–4).
 *
 * A row's `state` is `have` (installed here), `install` (absent and
 * available), `platform-skip` (a known platform the member does not run on) or
 * `not-in-index` (the index does not carry the name). `enable` is the
 * template's own `enabled`, forced off when the member is skipped — a skipped
 * member is never enabled, and `enabled: false` members are installed but left
 * disabled rather than dropped.
 *
 * An unknown platform is neither a match nor a skip. The member keeps its
 * `install` state, so the person still sees that it exists, but the row is
 * marked `platform: 'unknown'` and listed in `deferred`: the template said
 * "only on these platforms" and the caller could not read which platform it is
 * running on, so installing now would put a member into a profile that never
 * meant to have it, and dropping it silently would hide it. `toOrders` leaves a
 * deferred row without an order; the plan view shows it as 「平台未知，暂不安装」.
 *
 * A required member that is not in the index blocks the whole template, with
 * the same wording the build-time check uses; an optional one only warns.
 * @param {object} template - a `vyra.workbench/1` template.
 * @param {Map<string, object>} bundles - the Host's `listBundles()` keyed by name.
 * @param {string} [platform] - `process.platform`, `'wsl'`, or undefined when unknown.
 * @returns {{ rows: object[], deferred: object[], blocked: string[], warnings: string[] }} the plan.
 */
export function planInstall(template, bundles, platform) {
  const rows = []
  const deferred = []
  const blocked = []
  const warnings = []
  const index = bundles instanceof Map ? bundles : new Map()

  for (const [position, member] of (template?.members ?? []).entries()) {
    const bundle = index.get(member.name)
    const inIndex = bundle !== undefined
    const match = platformMatch(member, platform)
    const skipped = match === 'mismatch'
    const unknown = match === 'unknown'

    let state
    if (skipped) state = PLATFORM_SKIP
    else if (!inIndex) state = NOT_IN_INDEX
    else if (bundle.installed === true) state = 'have'
    else state = 'install'

    const enable = skipped || unknown ? false : member.enabled !== false
    const row = {
      name: member.name,
      ...(member.title === undefined ? {} : { title: member.title }),
      required: member.required === true,
      state,
      enable,
      // The rule exists but the platform could not be read. Only a row that
      // would otherwise be installed is deferred: one already present has
      // nothing to defer, and one the index cannot name is already `not-in-index`.
      ...(unknown ? { platform: 'unknown' } : {}),
    }
    rows.push(row)
    if (unknown && state === 'install') deferred.push(row)

    if (state !== NOT_IN_INDEX) continue
    const problem = `members[${position}].name "${member.name}" is not in this index`
    if (isOptional(member)) warnings.push(problem)
    else blocked.push(problem)
  }

  return { rows, deferred, blocked, warnings }
}

/**
 * Plan switching from one workbench to another (spec §6.3, strategy b: disable,
 * never uninstall).
 *
 * "Enabled" is what the workbench itself switched on (its template's
 * `members[].enabled`), which is the set a switch acts on and the set the page
 * shows. `bundles` says which of those the profile actually runs right now, and
 * only decides whether a member is re-issued: the target's turned-on members
 * that are not running belong in `enable`, the ones already running are listed
 * in `shared` because the switch gives them no order. The current workbench's
 * own members — turned on there, not listed by the target at all, so listing a
 * member is what protects it — are listed in `disable` when the profile runs
 * them. A member the Host marks `management-required` is never disabled: it is
 * reported in `blocked` so the page can say why it stayed.
 *
 * Elements are the member objects themselves, so `name`, `title` and `enabled`
 * reach the UI unchanged.
 * @param {object} target - the workbench to switch to.
 * @param {object} current - the active workbench, or `undefined` for none.
 * @param {Map<string, object>} bundles - the Host's `listBundles()` keyed by name.
 * @returns {{ enable: object[], disable: object[], shared: object[], blocked: object[] }} the plan.
 */
export function planSwitch(target, current, bundles) {
  const index = bundles instanceof Map ? bundles : new Map()
  const targetMembers = target?.members ?? []
  const currentMembers = current?.members ?? []
  const enabled = (member) => member.enabled !== false
  const running = (member) => index.get(member.name)?.enabled === true

  const targetNames = new Set(targetMembers.map((member) => member.name))

  const enable = []
  const shared = []
  for (const member of targetMembers) {
    if (!enabled(member)) continue
    if (running(member)) shared.push(member)
    else enable.push(member)
  }

  const disable = []
  const blocked = []
  for (const member of currentMembers) {
    if (!enabled(member) || targetNames.has(member.name)) continue
    const bundle = index.get(member.name)
    if (bundle?.readOnlyReason === MANAGEMENT_REQUIRED) blocked.push(member)
    else if (running(member)) disable.push(member)
  }

  return { enable, disable, shared, blocked }
}
