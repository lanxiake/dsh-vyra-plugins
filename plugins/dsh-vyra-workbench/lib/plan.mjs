/**
 * The two plans the Agent reads before it changes anything: what installing a
 * template would do (spec §6.1), and which members a switch would enable or
 * disable (spec §6.3).
 *
 * **This is a deliberate second copy.**
 *
 * `plugins/vyra-plugin-market/workbench/plan.mjs` is the first. The two packages
 * are installed independently — a profile may hold the workbench service without
 * the market, and the service may not import the market at runtime (spec §11.1:
 * each package ships alone) — so the rule is copied here rather than shared, and
 * `test/tools.test.mjs` imports both and asserts they answer identically on
 * every branch. That test is the only place a drift between the two can be
 * caught: change one, change the other, or the suite goes red.
 *
 * Both plans are pure: they read the template and the bundles map and return
 * what a person can read before confirming. No network, no profile writes, so
 * the market page and the Agent agree on what "apply" means.
 *
 * @module dsh-vyra-workbench/plan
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
 * A member without `when` carries no platform rule and always matches.
 * @param {object} member - a template member.
 * @param {string} platform - `process.platform`, or `'wsl'`.
 * @returns {boolean} true when the member applies here.
 */
function platformMatches(member, platform) {
  const platforms = member?.when?.platforms
  if (!Array.isArray(platforms)) return true
  return platforms.includes(platform)
}

/**
 * Plan installing one template, one row per member in template order
 * (spec §6.1 steps 1–4).
 *
 * A row's `state` is `have` (installed here), `install` (absent and
 * available), `platform-skip` (this platform is not the member's) or
 * `not-in-index` (the index does not carry the name). `enable` is the
 * template's own `enabled`, forced off when the member is skipped — a skipped
 * member is never enabled, and `enabled: false` members are installed but left
 * disabled rather than dropped.
 *
 * A required member that is not in the index blocks the whole template, with
 * the same wording the build-time check uses; an optional one only warns.
 * @param {object} template - a `vyra.workbench/1` template.
 * @param {Map<string, object>} bundles - the Host's `listBundles()` keyed by name.
 * @param {string} platform - `process.platform`, or `'wsl'`.
 * @returns {{ rows: object[], blocked: string[], warnings: string[] }} the plan.
 */
export function planInstall(template, bundles, platform) {
  const rows = []
  const blocked = []
  const warnings = []
  const index = bundles instanceof Map ? bundles : new Map()

  for (const [position, member] of (template?.members ?? []).entries()) {
    const bundle = index.get(member.name)
    const inIndex = bundle !== undefined
    const skipped = !platformMatches(member, platform)

    let state
    if (skipped) state = PLATFORM_SKIP
    else if (!inIndex) state = NOT_IN_INDEX
    else if (bundle.installed === true) state = 'have'
    else state = 'install'

    const enable = skipped ? false : member.enabled !== false
    const row = {
      name: member.name,
      ...(member.title === undefined ? {} : { title: member.title }),
      required: member.required === true,
      state,
      enable,
    }
    rows.push(row)

    if (state !== NOT_IN_INDEX) continue
    const problem = `members[${position}].name "${member.name}" is not in this index`
    if (isOptional(member)) warnings.push(problem)
    else blocked.push(problem)
  }

  return { rows, blocked, warnings }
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
