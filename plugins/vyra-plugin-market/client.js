// Plugin market: a Plugins-page tab that browses market index sources as cards
// and installs, updates, uninstalls, enables or disables them in bulk.
//
// HOW IT WORKS. Every read and every change goes through the Host's own Remote
// namespaces, so this plugin needs no Host half of its own:
//
//   remote.pluginMarket   reads the configured index sources — the very same
//                         list `Settings -> Plugins -> Index sources` edits —
//                         and answers search pages. Each index is fetched,
//                         parsed, searched on, and annotated with this profile's
//                         install state on the Host, which is also why an index
//                         whose host sends no CORS header stays browsable.
//   remote.pluginManager  performs every change (install, git update, remove,
//                         enable, disable). The Host serialises them behind its
//                         own profile lock, so a bulk action can issue them in
//                         order without racing itself.
//
// Both namespaces are ordinary Cordis services. Declaring them in the `inject`
// this bundle exports is the whole requirement; `dsh.client.inject` in
// package.json is a different thing (bundle arrival order) and grants nothing.
// A browser page calls as the owner peer, so no access policy stands between
// this plugin and the Host's own management methods.
//
// Updates use `updateBundle`, which only accepts a version the Host lists with
// `update: true` — a Git copy whose target pins another commit of the same
// repository directory. An installed copy with no such version offers no update
// action, exactly as the built-in Discover tab treats it.
// ---------------------------------------------------------------------------
// Workbench pure layer, inlined (spec §5.1.3, §6.1, §6.3).
//
// This bundle is evaluated as a string, so a relative `import` of
// `workbench/*.mjs` has no reliable URL on the client and no origin to resolve
// an absolute one. The three modules are therefore carried here verbatim as
// functions and published on `globalThis`, which is also how the Node-side
// `test.mjs` reaches them: it loads this same bundle and compares each export
// with the module it imports, so a copy that drifts is a failing test.
//
// Edit `config.mjs` / `plan.mjs` / `derive.mjs` and copy the change here; never
// the other way round, because `workbench.test.mjs` is written against them.
// ---------------------------------------------------------------------------
// __VYRA_WORKBENCH_INLINE_BEGIN__
  // INLINED from workbench/config.mjs, derive.mjs, plan.mjs and api.mjs by
  // scripts/workbench-client.mjs — do not edit inside these markers. The page
  // runs a string-evaluated bundle and cannot import siblings, so the modules
  // are rendered here; `test.mjs` re-renders and compares, so an edit either
  // reaches the page or fails a suite.
  (() => {
  const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
  const isText = (value) => typeof value === 'string'
  const MEMBER_ROLES = ['workbench', 'domain', 'tool', 'member']
  const MEMBER_SOURCES = ['template', 'user', 'agent', 'import']

  /** The schema marker a workbench template carries. Any other value is another format. */
  const SCHEMA = 'vyra.workbench/1'

  /** The Host package that stores workbenches and serves `/vyra-workbench/api`. */
  const SERVICE_PACKAGE = 'dsh-vyra-workbench'

  /** The one route prefix the service binds; the market client reads and writes through it. */
  const API_PREFIX = '/vyra-workbench/api'

  /**
   * `process.platform` values a member's `when.platforms` may name, in the order
   * the spec lists them. Mirrors `scripts/workbench-schema.mjs`; groups like
   * `'mac'` are typos the template cannot mean, not aliases.
   */
  const WHEN_PLATFORMS = [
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
  function isWorkbenchId(id) {
    return typeof id === 'string' && WORKBENCH_ID.test(id)
  }

  /**
   * The package name of a workbench's record bundle. Ids pass
   * {@link isWorkbenchId}, so two workbenches cannot generate one name.
   * @param {string} id - the workbench id.
   * @returns {string} `dsh-vyra-workbench-<id>-local`.
   */
  function recordBundleName(id) {
    return `dsh-vyra-workbench-${id}-local`
  }

  /**
   * The one member shape every reader and writer agrees on (spec §5.1.2).
   *
   * Five writers hand members around — a template, the market's client bundle,
   * the service's record-bundle rewrite, the page's own edits, and an imported
   * document — and before this function they did not agree. A member could be a
   * bare package name, or an object that dropped `title` and `when`, and the
   * consequence was a switch plan that came out empty and a platform rule that
   * silently disappeared.
   *
   * Accepted input:
   * - `'dsh-ffmpeg'` — a bare name: `required: false`, `enabled: true`,
   *   `role: 'member'`;
   * - `{ name, required?, enabled?, role?, title?, when?, addedAt?, source? }` —
   *   anything a template (with `role`) or a stored document (with `addedAt`,
   *   `source`) carries;
   * - a non-empty array of the above. The market's edit path passes
   *   `{ members: [...] }` wrapped in one more array; flattening it here is why
   *   the page and the service agree on what was written.
   *
   * Output is **constant**: every member is an object with `name`, `required`,
   * `enabled` and `role` always present (defaults `false`, `true`, `'member'`);
   * `title`, `when`, `addedAt` and `source` only when the input carried them. A
   * missing `title` stays missing — inventing one would put a guessed label on a
   * package that never declared it.
   *
   * `role` never defaults to `'member'` *silently* for a template member: the spec
   * annotates it as display/recommendation only, and the service's own record
   * rewrite keeps whatever the template said. A member with no role is
   * `'member'`, which is a shape, not a claim.
   *
   * @param {unknown} members - anything claiming to be a member list.
   * @returns {object[]} the normalized members, in input order, duplicates not removed.
   */
  function normalizeMembers(members) {
    const list = Array.isArray(members) ? members.flat() : []
    const out = []
    for (const entry of list) {
      if (isText(entry)) {
        if (entry === '') continue
        out.push({ name: entry, required: false, enabled: true, role: 'member' })
        continue
      }
      if (!isRecord(entry) || !isText(entry.name) || entry.name === '') continue
      const when = isRecord(entry.when) && Array.isArray(entry.when.platforms)
        ? { platforms: [...entry.when.platforms] }
        : undefined
      out.push({
        name: entry.name,
        ...(entry.title === undefined ? {} : { title: entry.title }),
        required: entry.required === true,
        enabled: entry.enabled !== false,
        role: isText(entry.role) && MEMBER_ROLES.includes(entry.role) ? entry.role : 'member',
        ...(when === undefined ? {} : { when }),
        ...(isText(entry.addedAt) ? { addedAt: entry.addedAt } : {}),
        ...(isText(entry.source) && MEMBER_SOURCES.includes(entry.source) ? { source: entry.source } : {}),
      })
    }
    return out
  }

  /** A derived capabilities sentence is capped at this many characters. */
  const MAX_CAPABILITIES = 400

  /** How two members' capability sentences are joined. */
  const CAPABILITY_SEPARATOR = '；'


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
  function deriveFromMembers(members, packages) {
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
  function planInstall(template, bundles, platform) {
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
  function planSwitch(target, current, bundles) {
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
  function readState(json) {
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
  function summarize(workbench) {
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
  function toOrders(plan, remote = {}) {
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


  globalThis.__vyraWorkbenchPure__ = {
    normalizeMembers, recordBundleName,
    planInstall, planSwitch, deriveFromMembers, isWorkbenchId, recordBundleName,
    SCHEMA, SERVICE_PACKAGE, API_PREFIX, WHEN_PLATFORMS,
    readState, summarize, toOrders,
  }
  })()
// __VYRA_WORKBENCH_INLINE_END__

window.__ModuleLoader__.load({
  id: 'dsh-vyra-plugin-market',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    // The workbench pure layer is inlined above this file's loader, because a
    // string-evaluated bundle cannot import a sibling module.
    const {
      planInstall, planSwitch, deriveFromMembers, isWorkbenchId, recordBundleName,
      SCHEMA: WORKBENCH_SCHEMA, SERVICE_PACKAGE, API_PREFIX, WHEN_PLATFORMS,
      readState: wbReadState, summarize: wbSummarize, toOrders: wbToOrders,
    } = globalThis.__vyraWorkbenchPure__
    const { useState, useEffect, useMemo, useRef, useCallback } = React

  /**
   * The written profile a merge would produce (spec §3.2).
   *
   * A stored workbench whose members are a list of names (the record bundle
   * format) is folded with the shared normalizeMembers, so a name list and an
   * object list become the same member objects; the template supplies the
   * bodies a name list has none of. This is what keeps title, when and role
   * from being flattened away when a workbench is saved.
   * @param {object} workbench - the stored definition.
   * @param {object|undefined} template - the template it came from.
   * @param {object} detail - the form PUT /workbenches/<id> takes.
   */
  function workbenchDefinition(workbench, template, detail) {
    const listed = Array.isArray(detail?.members) ? detail.members : []
    const known = new Map((template?.members ?? []).map((member) => [member.name, member]))
    const { normalizeMembers } = globalThis.__vyraWorkbenchPure__
    const members = normalizeMembers(listed).map((member) => {
      const fromTemplate = known.get(member.name) ?? {}
      return {
        ...fromTemplate,
        ...member,
        required: member.required === true,
        required_display: undefined,
        enabled: member.enabled !== false,
        role: member.role ?? fromTemplate.role ?? 'member',
        ...(member.title === undefined && fromTemplate.title === undefined ? {} : { title: member.title ?? fromTemplate.title }),
        ...(member.when === undefined && fromTemplate.when === undefined ? {} : { when: member.when ?? fromTemplate.when }),
      }
    })
    return {
      schema: workbench?.schema ?? WORKBENCH_SCHEMA,
      id: detail.id,
      title: detail.title ?? {},
      ...(template === undefined ? {} : { description: template.description ?? {} }),
      origin: detail.origin ?? { kind: 'blank' },
      dirty: detail.dirty === true,
      lastEdit: detail.lastEdit ?? { by: 'template-sync', at: new Date().toISOString() },
      members,
      createdAt: detail.createdAt,
      updatedAt: new Date().toISOString(),
    }
  }


    const NS = 'dsh-vyra-plugin-market'


    /** Our own market index: the source this plugin exists to browse. */
    const HOME_SOURCE = 'https://lanxiake.github.io/dsh-vyra-plugins/index.json'

    /**
     * The same 25-plugin index comes in two regional editions. The domestic
     * file installs from GitCode and is read through a proxy/CDN; the overseas
     * file installs from GitHub and is read through jsDelivr/raw GitHub. The
     * region probe below chooses which edition the Host is configured with.
     */
    const VEYRA_DOMESTIC = [
      // 顺序按「发布后多快能看到新版本」排，而不是按速度：jsDelivr 对 `@master`
      // 这种**分支引用**有 12 小时到 7 天的缓存，索引一更新用户反而看到旧版本
      // 号。GitHub Pages 由 Actions 在索引变更后自动重新部署，所以即时生效的它
      // 排第一——它同时决定自动模式写进 profile 的那条索引。
      HOME_SOURCE,
      // jsDelivr 的分支引用改成**固定 commit**：`@master` 是移动引用，它会把旧
      // 快照一并缓存下来（2026-12-05 实测：`@master` 仍回 30 个插件的旧版，
      // 同一份文件用 `@a7c4e635` 立刻是 31 个插件的新版）。固定 SHA 不可变，
      // jsDelivr 对不可变 URL 不做那套「分支快照」缓存，读到的永远是发布那一刻
      // 的内容。发布新索引后把这个 SHA 换成新的索引提交（`git log -1
      // --format=%H -- docs/index.json`）；换之前它只是比 Pages 旧一点，不会坏。
      'https://fastly.jsdelivr.net/gh/lanxiake/dsh-vyra-plugins@a7c4e635/docs/index.json',
      // ghproxy 长期不稳：2026-11 实测三次 HEAD 请求全部 15s 超时（2026-12-05
      // 复测：`stats.json` 25s 超时）。它排第一时自动模式会让刚装好的市场指向
      // 一个打不开的地址，所以只留末尾作手动兜底。
      'https://ghproxy.net/https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/docs/index.json',
    ]
    const VEYRA_OVERSEAS = [
      'https://lanxiake.github.io/dsh-vyra-plugins/index-github.json',
      'https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/docs/index-github.json',
      // 同 VEYRA_DOMESTIC：固定 commit 而不是 `@master`。
      'https://fastly.jsdelivr.net/gh/lanxiake/dsh-vyra-plugins@a7c4e635/docs/index-github.json',
    ]
    const VEYRA_SOURCES = [...VEYRA_DOMESTIC, ...VEYRA_OVERSEAS]

    /**
     * The first source of each region; the others are manual fallbacks.
     *
     * The order of each edition is 「发布后多快能看到新版本」, not speed: jsDelivr
     * caches a branch reference (`@master`) for 12 hours to 7 days, so a freshly
     * published index can still read as yesterday's version numbers. GitHub
     * Pages redeploys from Actions as soon as the index changes, and raw is
     * direct; jsDelivr stays as the last fallback — fast, but possibly old.
     */
    function preferredVeyraSource(active) {
      return active === 'overseas' ? VEYRA_OVERSEAS[0] : VEYRA_DOMESTIC[0]
    }

    /**
     * dshmarket.com's browsable directory is the same curated catalog that is
     * published as a format-1 index on npm. It is a host source, not a virtual
     * one: the Host already knows how to fetch, validate and annotate it.
     */
    const DSHMARKET_CATALOG = 'https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json'
    /** DSH Open Market — 1,340 community plugins, validated format 1. */
    const DSHOPEN_CATALOG = 'https://dshopen.org/index.json'
    /** DSH Go Market — 41 curated plugins, served by its cached worker. */
    const DSH_GO_CATALOG = 'https://go.dshtui.com/market/index.json'
    /** The host indexes this plugin seeds once, in display order. */
    const BUILTIN_CATALOGS = [DSHMARKET_CATALOG, DSHOPEN_CATALOG, DSH_GO_CATALOG]

    /**
     * dsh.so exposes a compact index of its own (≈11 MB, immutable, CORS *),
     * but not in format 1. It is browsed by the adapter below rather than being
     * written into the profile's index sources, which only accept format 1.
     */
    /** A virtual source that searches every configured source in parallel. */
    const ALL_SOURCES_SOURCE = {
      url: 'all://market',
      title: { zh: '全部市场源', en: 'All sources' },
      builtin: true,
    }
    const DSH_SO_SOURCE = {
      url: 'dsh-so://market',
      title: { zh: 'dsh.so 插件市场', en: 'dsh.so market' },
      builtin: true,
    }
    const DSH_SO_PAGE = 'https://www.dsh.so/zh/artifacts/'
    /** Used when the page cannot be read; the page's own hash is preferred. */
    const DSH_SO_FALLBACK_INDEX = 'https://www.dsh.so/assets/idx/9984f3eb98ae4bf8896e23b591ec8989/artifacts-index-zh.json'
    const DSH_SO_CACHE_MS = 6 * 60 * 60 * 1000

    /**
     * A compact star/download overlay generated from the community catalog at
     * publish time. Host indexes (including dshmarket.com's format-1 catalog)
     * do not carry these numbers, so cards look them up here; a miss simply
     * hides the metric. Never fetched per card.
     */
    const STATS_SOURCES = [
      'https://fastly.jsdelivr.net/gh/lanxiake/dsh-vyra-plugins@master/docs/stats.json',
      'https://ghproxy.net/https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/docs/stats.json',
      'https://lanxiake.github.io/dsh-vyra-plugins/stats.json',
    ]
    const STATS_CACHE_MS = 6 * 60 * 60 * 1000

    /** Entries loaded before "Show more", and loaded again by each press. */
    const PAGE = 40

    /**
     * What an Agent session can do with this market, as prompts a person can
     * paste into any conversation. They name outcomes, not tool names: the
     * Agent picks between the Host's `plugin_manager` tool and the
     * `vyra-market` CLI itself. Only zh and en exist; another language
     * follows the English edition above.
     */
    const AGENT_HINTS = {
      zh: [
        { key: 'search', label: '搜索 · 安装', prompt: '帮我在 DSH 插件市场里搜一个能录屏的插件，挑评分高的装上' },
        { key: 'update', label: '检查更新', prompt: '看下我装的 DSH 插件有哪些能更新，列出来再帮我全部更新' },
        { key: 'remove', label: '卸载 · 停用', prompt: '把我不再用的 DSH 插件卸掉，太占地方的先停用不卸载' },
        { key: 'batch', label: '批量多装', prompt: '一次性装好 SSH 终端、OCR 取字和音乐面板这三个插件，装完告诉我哪些需要重启' },
      ],
      en: [
        { key: 'search', label: 'Search · install', prompt: 'Find a screen-recording plugin in the DSH market and install a well-rated one for me' },
        { key: 'update', label: 'Check updates', prompt: 'Which of my DSH plugins have updates? List them, then update them all' },
        { key: 'remove', label: 'Uninstall · disable', prompt: 'Uninstall the DSH plugins I no longer use; disable rather than uninstall any I might keep' },
        { key: 'batch', label: 'Install several', prompt: 'Install the SSH terminal, OCR and music panel plugins in one go, then tell me which need a restart' },
      ],
    }

    /**
     * A queue this long stays collapsed on its own. A collapsed queue is one
     * line tall, so a bulk run of dozens cannot push the cards out of view;
     * three items or fewer are short enough to show in place.
     */
    const QUEUE_AUTO_OPEN = 3

    /**
     * A small client-side page cache. The Host already caches each index, but
     * a source or query switch still waits for a round trip; this answers the
     * exact page it just showed and makes switching back instant. It is
     * cleared on refresh and whenever the profile's bundles change, because
     * installation state is part of every page.
     */
    const PAGE_CACHE_MS = 5 * 60 * 1000
    const PAGE_CACHE_MAX = 80
    const pageCache = new Map()

    function pageCacheKey(url, query, offset, limit) {
      return JSON.stringify([
        url, query.text ?? '', query.category ?? null,
        query.sort?.kind ?? 'index', query.sort?.id ?? null, query.sort?.direction ?? null,
        offset, limit,
      ])
    }

    function cachedPage(key, offset, fetchedAt) {
      const hit = pageCache.get(key)
      if (hit === undefined || Date.now() - hit.at >= PAGE_CACHE_MS) return undefined
      // Page two onwards must belong to the same index revision the first
      // page came from; the Host reports that identity as `fetchedAt`.
      if (offset > 0 && hit.page.fetchedAt !== fetchedAt) return undefined
      return hit.page
    }

    function rememberPage(key, page) {
      pageCache.set(key, { at: Date.now(), page })
      while (pageCache.size > PAGE_CACHE_MAX) {
        const oldest = pageCache.keys().next().value
        pageCache.delete(oldest)
      }
    }

    /** Typing pause before a query is sent. */
    const TEXT_DELAY_MS = 250

    /** localStorage in a browser, nothing in a headless check or a sandboxed renderer. */
    function storeGet(key) {
      try { return typeof localStorage === 'undefined' ? null : localStorage.getItem(key) } catch { return null }
    }
    function storeSet(key, value) {
      try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, value) } catch { /* storage full or denied */ }
    }

    /**
     * Where the market appears. Settings is always a door, so turning both
     * switches off never strands the market; the sidebar and Plugins tab are
     * opt-out. Stored in the browser, like the startup-check toggle.
     */
    const VISIBILITY_KEY = 'vyra-market.visibility'
    const DEFAULT_VISIBILITY = { sidebar: true, pluginsTab: true }
    function readVisibility() {
      try {
        const raw = storeGet(VISIBILITY_KEY)
        const value = raw === null ? null : JSON.parse(raw)
        return {
          sidebar: value?.sidebar !== false,
          pluginsTab: value?.pluginsTab !== false,
        }
      } catch {
        return { ...DEFAULT_VISIBILITY }
      }
    }
    const visibility = (() => {
      let state = readVisibility()
      const listeners = new Set()
      return {
        get: () => state,
        set(key, value) {
          state = { ...state, [key]: value !== false }
          storeSet(VISIBILITY_KEY, JSON.stringify(state))
          for (const listener of listeners) listener(state)
        },
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
      }
    })()
    function useVisibility() {
      const [state, setState] = useState(visibility.get)
      useEffect(() => visibility.subscribe(setState), [])
      return state
    }

    /**
     * Network region: auto, domestic, or overseas. `auto` probes the npm
     * registries and Git hosts and prefers the domestic line unless the
     * overseas line is more than 1.5x faster; manual modes are an override.
     * The result is cached for a day so a page switch does not re-probe.
     */
    const REGION_KEY = 'vyra-market.region'
    const REGION_CACHE_KEY = 'vyra-market.region-cache'
    const REGION_CACHE_MS = 24 * 60 * 60 * 1000
    const REGION_PROBES = {
      domestic: ['https://registry.npmmirror.com/-/ping', 'https://gitcode.com/robots.txt'],
      overseas: ['https://registry.npmjs.org/-/ping', 'https://github.com/robots.txt'],
    }
    function readRegionCache() {
      try {
        const value = JSON.parse(storeGet(REGION_CACHE_KEY) ?? 'null')
        if (value?.region !== 'domestic' && value?.region !== 'overseas') return null
        if (typeof value.at !== 'number' || Date.now() - value.at >= REGION_CACHE_MS) return null
        return value.region
      } catch {
        return null
      }
    }
    const region = (() => {
      const stored = storeGet(REGION_KEY)
      let mode = stored === 'domestic' || stored === 'overseas' ? stored : 'auto'
      let detected = readRegionCache()
      let detectedAt = detected === null ? 0 : Date.now()
      let pending = null
      const listeners = new Set()
      const snapshot = () => ({
        mode,
        detected,
        active: mode === 'auto' ? (detected ?? 'domestic') : mode,
        probing: pending !== null,
      })
      const notify = () => { const value = snapshot(); for (const listener of listeners) listener(value) }
      async function probe(url) {
        const started = Date.now()
        try {
          await fetch(url, {
            method: 'GET', mode: 'no-cors', cache: 'no-store',
            signal: AbortSignal.timeout(4500),
          })
          return Date.now() - started
        } catch {
          return null
        }
      }
      function detect(force = false) {
        if (pending !== null) return pending
        if (!force && detected !== null && Date.now() - detectedAt < REGION_CACHE_MS) {
          return Promise.resolve(snapshot())
        }
        const run = Promise.all([
          ...REGION_PROBES.domestic.map(probe),
          ...REGION_PROBES.overseas.map(probe),
        ]).then((times) => {
          const domestic = times.slice(0, REGION_PROBES.domestic.length).filter((value) => value !== null)
          const overseas = times.slice(REGION_PROBES.domestic.length).filter((value) => value !== null)
          const d = domestic.length === 0 ? null : Math.min(...domestic)
          const o = overseas.length === 0 ? null : Math.min(...overseas)
          let next = detected ?? 'domestic'
          if (d === null && o !== null) next = 'overseas'
          else if (d !== null && o === null) next = 'domestic'
          else if (d !== null && o !== null) next = d <= o * 1.5 ? 'domestic' : 'overseas'
          detected = next
          detectedAt = Date.now()
          storeSet(REGION_CACHE_KEY, JSON.stringify({ region: next, at: detectedAt }))
          return snapshot()
        })
        pending = run
        notify()
        return run.finally(() => { pending = null; notify() })
      }
      return {
        snapshot,
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        setMode(next) {
          if (next !== 'auto' && next !== 'domestic' && next !== 'overseas') return
          mode = next
          storeSet(REGION_KEY, next)
          notify()
          if (next === 'auto' && detected === null) void detect(true)
        },
        detect,
      }
    })()
    function useRegion() {
      const [state, setState] = useState(region.snapshot)
      useEffect(() => region.subscribe(setState), [])
      return state
    }

    // ---------------------------------------------------------------------------
    // Pure logic over market records (`__internal` exposes it to the test).
    // ---------------------------------------------------------------------------

    /**
     * Resolve a market-localized text in the active language.
     * @param {unknown} text - a string, a `{ locale: string }` map, or nothing.
     * @param {string} lang - active language id.
     * @returns {string} the text, or an empty string.
     */
    function marketText(text, lang) {
      if (text === undefined || text === null) return ''
      if (typeof text === 'string') return text
      return text[lang] ?? text.en ?? Object.values(text)[0] ?? ''
    }

    // ---------------------------------------------------------------------------
    // 需求4：一键翻译英文描述
    // ---------------------------------------------------------------------------
    const TRANSLATE_CACHE_KEY = 'vyra-market.translations'
    const TRANSLATE_CACHE_MAX = 2000

    /** 是否含中日韩表意文字——用来判断一段描述是否已经是中文。 */
    function hasCjk(text) {
      return /[㐀-鿿豈-﫿]/.test(String(text ?? ''))
    }

    /** 一段描述的英文原文；描述可能是字符串或本地化对象。 */
    function descriptionSource(entry) {
      const description = entry?.description
      if (description === undefined || description === null) return ''
      if (typeof description === 'string') return description
      return description.en ?? description[Object.keys(description)[0]] ?? ''
    }

    /** 读本地翻译缓存（英文原文 -> 中文）。 */
    function readTranslationCache() {
      try {
        const value = JSON.parse(storeGet(TRANSLATE_CACHE_KEY) ?? '{}')
        return value !== null && typeof value === 'object' ? value : {}
      } catch {
        return {}
      }
    }

    /** 写翻译缓存，超出上限时按插入顺序丢弃最早的条目。 */
    function writeTranslationCache(cache) {
      const keys = Object.keys(cache)
      const trimmed = keys.length <= TRANSLATE_CACHE_MAX
        ? cache
        : Object.fromEntries(keys.slice(keys.length - TRANSLATE_CACHE_MAX).map((key) => [key, cache[key]]))
      storeSet(TRANSLATE_CACHE_KEY, JSON.stringify(trimmed))
    }

    /**
     * 调翻译。优先用宿主路由 `/api/skill-mcp-manager/translate`（那里跑 DSH 自带的
     * translator 服务，走宿主网络，不受浏览器跨域限制，也不吃 MyMemory 每日额度）；
     * 宿主不可用再退回浏览器直连 MyMemory。
     *
     * 顺序必须是 MyMemory 先、Google 后（2026-12-17 实测）：translate.googleapis.com
     * 在部分网络下完全不通，请求会一直挂到超时；原先 Google 在前 + 12s 超时 + 逐条
     * 串行，用户点了要等几分钟才见第一条译文。
     *
     * 返回空串表示“没有译文”，绝不能把原文当译文返回 —— 调用方会把非空结果写进
     * 缓存，原文进了缓存就会把译文位占掉。
     */
    let googleBlocked = false
    const TRANSLATE_TIMEOUT_MS = 6000

    async function translateViaHost(texts) {
      const response = await fetch('/api/skill-mcp-manager/translate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ texts }),
        credentials: 'same-origin',
        signal: AbortSignal.timeout(30000),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const data = await response.json()
      if (!data || !data.ok || !Array.isArray(data.translations)) throw new Error((data && data.error) || '宿主翻译不可用')
      return data.translations.map((row) => ({ from: row.from, text: row.text || '' }))
    }

    async function translateText(text) {
      const trimmed = String(text ?? '').trim()
      if (trimmed === '' || hasCjk(trimmed)) return ''
      try {
        const rows = await translateViaHost([trimmed])
        const hit = rows[0]
        if (hit && hit.text !== '' && hasCjk(hit.text)) return hit.text
        return ''
      } catch {
        // 宿主路由不可用，走浏览器直连
      }
      try {
        const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(trimmed)}&langpair=en|zh-CN`
        const response = await fetch(url, { signal: AbortSignal.timeout(TRANSLATE_TIMEOUT_MS) })
        if (response.ok) {
          const data = await response.json()
          const out = data?.responseData?.translatedText
          if (typeof out === 'string' && out.trim() !== '' && !/MYMEMORY WARNING/i.test(out) && hasCjk(out)) return out
        }
      } catch {
        // 下一级兜底
      }
      if (googleBlocked) return ''
      try {
        const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q=${encodeURIComponent(trimmed)}`
        const response = await fetch(url, { signal: AbortSignal.timeout(TRANSLATE_TIMEOUT_MS) })
        if (!response.ok) return ''
        const data = await response.json()
        const out = Array.isArray(data?.[0])
          ? data[0].map((segment) => (Array.isArray(segment) ? segment[0] ?? '' : '')).join('')
          : ''
        return out.trim()
      } catch {
        googleBlocked = true
        return ''
      }
    }

    /**
     * The version a card presents: the index's default when it names one,
     * otherwise the newest it lists.
     * @param {object} entry - a market listing entry.
     * @returns {object|undefined} the version.
     */
    function presentedVersion(entry) {
      return entry.versions.find((version) => version.version === entry.defaultVersion) ?? entry.versions[0]
    }

    /**
     * Whether the running DSH accepts a version.
     * @param {object} version - a market listing version.
     * @returns {boolean} compatible, or covered by an exemption.
     */
    function installable(version) {
      return version.compatibility.compatible || version.compatibility.exempted
    }

    /**
     * Whether a version carries a SemVer prerelease suffix.
     * @param {string} version - the version string.
     * @returns {boolean} whether it is a prerelease.
     */
    function prerelease(version) {
      return String(version).split('+')[0].includes('-')
    }

    /** Parse a version string into comparable numeric/标签 parts (SemVer-ish). */
    function parseVersion(value) {
      const text = String(value ?? '').trim().replace(/^v/i, '').split('+')[0]
      const [core, pre = ''] = text.split('-')
      return {
        parts: core.split('.').map((part) => Number.parseInt(part, 10) || 0),
        pre: pre === '' ? null : pre.split('.'),
      }
    }

    /** Compare two version strings: >0 when a is newer, <0 when b is newer. */
    function compareVersions(a, b) {
      const left = parseVersion(a)
      const right = parseVersion(b)
      for (let i = 0; i < Math.max(left.parts.length, right.parts.length); i += 1) {
        const diff = (left.parts[i] ?? 0) - (right.parts[i] ?? 0)
        if (diff !== 0) return diff
      }
      // A release outranks its prereleases; otherwise compare pre tags lexically.
      if (left.pre === null && right.pre !== null) return 1
      if (left.pre !== null && right.pre === null) return -1
      if (left.pre === null && right.pre === null) return 0
      return String(left.pre).localeCompare(String(right.pre))
    }

    /**
     * The version an update would install.
     *
     * The Host flags `update` only for "another commit in the same repository
     * directory", so a plugin renamed to a new directory (or listed by another
     * source at a higher version) never gets that flag — the entry reads as
     * merely installed and "Only updatable" misses it. So this first trusts the
     * Host's flag, then falls back to a version comparison against what is
     * actually installed: the newest installable version above the installed one
     * becomes the update target. A same-or-lower version yields nothing.
     *
     * @param {object} entry - a market listing entry.
     * @param {string} [installed] - the installed version, when known.
     * @returns {object|undefined} the update target.
     */
    function updateTarget(entry, installed) {
      const flagged = entry.versions.find((version) => version.update && installable(version))
      if (flagged !== undefined) return flagged
      if (installed === undefined || installed === '') return undefined
      let best
      for (const version of entry.versions) {
        if (!installable(version)) continue
        if (compareVersions(version.version, installed) <= 0) continue
        if (best === undefined || compareVersions(version.version, best.version) > 0) best = version
      }
      return best
    }

    /**
     * How one entry stands next to the profile.
     * @param {object} entry - a market listing entry.
     * @param {string} [installedVersion] - the installed version, from the matched bundle.
     * @returns {'provided'|'available'|'updatable'|'installed'} the state.
     */
    function entryState(entry, installedVersion) {
      const status = entry.installation.status
      if (status === 'provided') return 'provided'
      if (status === 'not-installed') return 'available'
      const installed = installedVersion ?? entry.installation?.installedVersion
      return updateTarget(entry, installed) === undefined ? 'installed' : 'updatable'
    }

    /**
     * The version a card's single install-or-update button acts on.
     * @param {object} entry - a market listing entry.
     * @param {string} [installedVersion] - the installed version, from the matched bundle.
     * @returns {object|undefined} the version, absent when there is no action.
     */
    function actionVersion(entry, installedVersion) {
      const state = entryState(entry, installedVersion)
      if (state === 'available') {
        const version = presentedVersion(entry)
        return version !== undefined && installable(version) ? version : undefined
      }
      return state === 'updatable' ? updateTarget(entry, installedVersion ?? entry.installation?.installedVersion) : undefined
    }

    /**
     * Split a selection into the work each bulk action would do.
     *
     * Every action reads the whole selection and lists only what it applies to,
     * so a mixed selection never blocks a batch. A bundle the DSH installation
     * provides is not this profile's to remove, and a read-only bundle is not
     * its to switch: both are left out rather than reported as failures.
     * @param {ReadonlyArray<{entry: object, bundle: object|undefined}>} selected - selection with each entry's profile bundle.
     * @returns {{install: object[], update: object[], uninstall: object[], enable: object[], disable: object[]}} the plan.
     */
    function planBulk(selected) {
      const plan = { install: [], update: [], uninstall: [], enable: [], disable: [] }
      for (const { entry, bundle } of selected) {
        const state = entryState(entry, bundle?.version)
        if (state === 'available') {
          const version = presentedVersion(entry)
          if (version !== undefined && installable(version)) plan.install.push({ entry, version })
        } else if (state === 'updatable') {
          const version = updateTarget(entry, bundle?.version)
          // 把 bundle 一并带上：改名后的插件（旧名 bundle、新名条目）要按旧名
          // 卸载再按新 spec 安装，perform 需要知道旧名。
          if (version !== undefined) plan.update.push({ entry, version, bundle })
        }
        if (state !== 'provided' && bundle !== undefined && bundle.removable !== false) {
          plan.uninstall.push({ entry, bundle })
        }
        if (bundle !== undefined && bundle.readOnlyReason === undefined) {
          (bundle.enabled ? plan.disable : plan.enable).push({ entry, bundle })
        }
      }
      return plan
    }

    /**
     * Replace a query's text, moving between index and relevance order the way
     * the built-in Discover tab does: typing gains relevance, clearing returns
     * to index order, and an order chosen while text is present is kept.
     * @param {object} query - the current query.
     * @param {string} text - the new text.
     * @returns {object} the query with its text and order.
     */
    function withText(query, text) {
      const [was, blank] = [query.text.trim() === '', text.trim() === '']
      const sort = was && !blank && query.sort.kind === 'index'
        ? { kind: 'relevance' }
        : blank && query.sort.kind === 'relevance' ? { kind: 'index' } : query.sort
      return { ...query, text, sort }
    }

    /**
     * Answers worth asking again. pnpm's store is content-addressed, so a
     * retry resumes from whatever the failed run already fetched instead of
     * starting over — which is why a transport hiccup costs a pause, not the
     * whole download. A permanent answer (not a bundle, a refused version, a
     * missing package) is never retried: only the road to GitHub is.
     */
    const TRANSIENT_FAILURE = /ECONNRESET|ETIMEDOUT|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|FETCH_ERROR|socket hang up|Could not resolve host|unable to access|ERR_PNPM_META_FETCH_FAIL|ERR_PNPM_FETCH_(?:5\d\d|TIMEOUT)|timed out/i

    /** Pause before each retry, in order; the last attempt is the last entry plus one. */
    const RETRY_DELAY_MS = [1000, 3000, 8000]

    /**
     * Turn what a batch will touch into the orders one press issues.
     *
     * An install and an update reach different Host methods: `installBundle`
     * refuses a package the profile already holds, and only `updateBundle`
     * replaces one in place. A selected installed entry the index flags a newer
     * reachable version for therefore becomes an update order, and everything
     * else an install order.
     * @param {object} plan - a {@link planBulk} result.
     * @param {string} action - install, update, uninstall, enable or disable.
     * @returns {ReadonlyArray<object>} one order per subject.
     */
    function orders(plan, action) {
      if (action === 'uninstall') return plan.uninstall.map(({ entry, bundle }) => ({ action, entry, bundle }))
      if (action === 'enable' || action === 'disable') return plan[action].map(({ entry, bundle }) => ({ action, entry, bundle }))
      const installing = plan.install.map(({ entry, version }) => ({ action: 'install', entry, version }))
      const updating = plan.update.map(({ entry, version, bundle }) => ({ action: 'update', entry, version, bundle }))
      // An update replaces an installed copy, so it runs after the installs
      // that add new ones — never before a removal that would take its target.
      return action === 'update' ? updating : installing.concat(updating)
    }

    // ---------------------------------------------------------------------------
    // Built-in aggregators
    // ---------------------------------------------------------------------------

    /** Compact counts in the same style dsh.so uses: 1.2k, 3.4M. */
    function compactCount(value) {
      const number = Number(value)
      if (!Number.isFinite(number) || number < 0) return ''
      if (number >= 1e6) return `${(number / 1e6).toFixed(number >= 1e7 ? 0 : 1).replace(/\.0$/, '')}M`
      if (number >= 1e3) return `${(number / 1e3).toFixed(number >= 1e4 ? 0 : 1).replace(/\.0$/, '')}k`
      return String(Math.round(number))
    }

    /**
     * The npm package name inside an install spec, or '' when it is not an npm
     * spec. `@scope/name@1.2.3` keeps the scope; a bare `name` is itself.
     */
    function npmSpecName(spec) {
      const text = String(spec ?? '').trim()
      if (text === '' || text.startsWith('github:') || text.startsWith('~')) return ''
      if (text.startsWith('@')) {
        const slash = text.indexOf('/')
        if (slash === -1) return text
        const at = text.indexOf('@', slash)
        return at === -1 ? text : text.slice(0, at)
      }
      const at = text.indexOf('@')
      return at <= 0 ? text : text.slice(0, at)
    }

    /** The repository identity in a URL or install spec, without `.git`. */
    function parseRepoRef(value) {
      const text = String(value ?? '')
      const match = /(?:github(?:\.com)?|gitcode(?:\.com)?|atomgit(?:\.com)?|gitee(?:\.com)?|gitlab(?:\.com)?)[/:]([^/#?\s]+)\/([^/#?\s]+?)(?:\.git)?(?=$|[#?&\s])/i.exec(text)
      return match === null ? null : { repo: `${match[1]}/${match[2]}`.toLowerCase() }
    }

    /** The `path:` segment of a pnpm Git spec, normalized. */
    function specPath(spec) {
      const match = /(?:[#&?]|\b)path:\/?([^&?#\s]+)/i.exec(String(spec ?? ''))
      return match === null ? '' : match[1].replace(/^\/+|\/+$/g, '').toLowerCase()
    }

    /**
     * The parts of a Git install spec that identify the plugin, not the host.
     *
     * A spec is `<base>#<commit>&path:<dir>`. The base names one repository
     * (`github:owner/repo`, or any URL with an optional `git+`), so it carries
     * both the host and the owner — and a mirror's owner differs from the
     * author's. The repository name and the `path:` directory are what stay
     * the same across mirrors, so only those are kept for comparison.
     *
     * @param {string} spec - an install spec such as a saved dependency.
     * @returns {{base: string, fragment: string, host: string, repo: string, path: string}|null}
     *   the parts, or null when the spec is not a Git spec with a commit.
     */
    function gitSpecParts(spec) {
      const text = String(spec ?? '').trim()
      const hash = text.indexOf('#')
      if (hash <= 0) return null
      const base = text.slice(0, hash)
      const fragment = text.slice(hash + 1)
      const shorthand = /^github:([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(base)
      let host = ''
      let repo = ''
      if (shorthand !== null) {
        host = 'github.com'
        repo = shorthand[2]
      } else {
        const url = /^(?:[a-z][a-z0-9+.-]*:\/\/)?([^/]+)\/(.+)$/i.exec(base)
        if (url === null) return null
        host = url[1].toLowerCase()
        const segments = url[2].split('/').filter((part) => part !== '')
        repo = segments.length === 0 ? '' : segments[segments.length - 1]
      }
      repo = repo.replace(/\.git$/i, '').toLowerCase()
      if (host === '' || repo === '' || !host.includes('.') && host !== 'localhost') return null
      return { base, fragment, host, repo, path: specPath(text) }
    }

    /**
     * Point an update's spec at the host the installed copy came from.
     *
     * The Host's `updateBundle` compares the whole repository identity —
     * host, owner/repository and `path:` directory — so a copy installed from
     * a mirror (GitCode's owner account) can never be updated from an index
     * that pins the author's GitHub repository, even though both name the same
     * commit of the same plugin. The two indexes are generated from one
     * manifest and each commit is pushed to every remote, so the same
     * repository name plus the same directory is the same plugin; only the
     * host and owner are interchangeable. The target's commit and directory
     * are kept, so this still installs exactly the version the market showed.
     *
     * @param {string} spec - the spec the market listed for the update.
     * @param {string} [installedSource] - the installed bundle's recorded source.
     * @returns {string} the spec to send, unchanged unless it is provably the
     *   same plugin on another host.
     */
    function alignUpdateSpec(spec, installedSource) {
      const target = gitSpecParts(spec)
      if (target === null) return spec
      const origin = gitSpecParts(installedSource)
      if (origin === null) return spec
      // An empty directory is a whole-repository install: two such specs could
      // be any package in it, so there is nothing to prove and no reason to risk it.
      if (target.path === '' || origin.path === '') return spec
      if (target.path !== origin.path) return spec
      if (target.repo !== origin.repo) return spec
      if (target.host === origin.host) return spec
      return `${origin.base}#${target.fragment}`
    }

    /**
     * Whether the Host's `updateBundle` would refuse the installed copy before
     * doing anything.
     *
     * `updateRefusal` accepts exactly two shapes: a registry dependency named
     * by the package itself, or a Git dependency pinned to a full commit with at
     * most one `path:` directory (`pinnedGitOrigin`). A local `file:` / `link:`
     * directory (this repo's own plugin-market is one), a bare name, or a Git
     * ref that is not a 40-char commit cannot go through `updateBundle` at all,
     * so the caller must fall back to remove + install instead of asking and
     * letting it fail with "installed neither from a registry under its own name
     * nor from a Git commit".
     *
     * @param {string} [source] - the bundle's recorded dependency value.
     * @returns {boolean} true when the Host is expected to refuse `updateBundle`.
     */
    function hostUpdateRefused(source) {
      const text = String(source ?? '').trim()
      if (text === '') return true
      if (/^(?:file|link|workspace|catalog):/i.test(text)) return true
      if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^(?:git\+|github:|gitlab:|bitbucket:|gist:)/i.test(text)) return true
      if (/^(?:git\+)?[a-z]+:\/\//i.test(text) || /^git@[^:]+:/i.test(text) || /^(?:github|gitlab|bitbucket|gist):/i.test(text)) {
        const hash = text.indexOf('#')
        if (hash === -1) return true
        const parts = text.slice(hash + 1).split('&')
        const paths = parts.filter((part) => part.startsWith('path:'))
        const others = parts.filter((part) => !part.startsWith('path:'))
        return paths.length > 1 || others.length !== 1 || !/^[0-9a-f]{40}$/i.test(others[0])
      }
      // A registry dependency or alias: a plain `name` or `name@range`.
      // A bare name is only "registry-shaped": `parsedForRegistry`'s refusal
      // path would hand it back as a registry name the wrong way, so an
      // installed copy saved without a version range is the Host's
      // "installed neither from a registry under its own name ..." refusal.
      if (!/^@?[a-z0-9][a-z0-9._/-]*(?:@.+)?$/i.test(text)) return true
      return !text.includes('@')
    }

    /**
     * Match a market entry to the profile's installed bundle even when the two
     * names differ (scoped vs short, GitHub vs a GitCode mirror, a display name
     * vs the package name). Keys are tried strongest first; a key shared by
     * more than one bundle is refused rather than guessed.
     */
    function buildBundleIndex(bundles) {
      const index = new Map()
      const add = (key, bundle) => {
        if (key === '') return
        const list = index.get(key)
        if (list === undefined) index.set(key, [bundle])
        else if (!list.includes(bundle)) list.push(bundle)
      }
      for (const bundle of bundles.values()) {
        const name = String(bundle.name ?? '').toLowerCase()
        if (name === '') continue
        add(`name:${name}`, bundle)
        const npm = npmSpecName(String(bundle.source ?? ''))
        if (npm !== '') add(`name:${npm.toLowerCase()}`, bundle)
        const repo = parseRepoRef(bundle.source)
        const path = specPath(bundle.source)
        if (repo !== null) {
          add(`repo:${repo.repo}`, bundle)
          if (path !== '') {
            add(`repopath:${repo.repo}#${path}`, bundle)
            add(`path:${path}`, bundle)
          }
        } else if (path !== '') {
          add(`path:${path}`, bundle)
        }
        add(`short:${shortBundleName(name).toLowerCase()}`, bundle)
      }
      return (entry) => {
        const keys = []
        const name = String(entry.name ?? '').toLowerCase()
        if (name !== '') keys.push(`name:${name}`)
        const directory = String(entry.repository?.directory ?? '').replace(/^\/+|\/+$/g, '').toLowerCase()
        const entryRepo = parseRepoRef(typeof entry.repository === 'string' ? entry.repository : entry.repository?.url)
        for (const version of Array.isArray(entry.versions) ? entry.versions : []) {
          const spec = version?.install?.spec
          const npm = npmSpecName(spec)
          if (npm !== '') keys.push(`name:${npm.toLowerCase()}`)
          const repo = parseRepoRef(spec) ?? (version?.source?.type === 'git' ? parseRepoRef(version.source.url) : null)
          const path = specPath(spec)
            || String(version?.source?.path ?? '').replace(/^\/+|\/+$/g, '').toLowerCase()
          if (repo !== null) {
            if (path !== '') keys.push(`repopath:${repo.repo}#${path}`)
            if (path !== '') keys.push(`path:${path}`)
            keys.push(`repo:${repo.repo}`)
          } else if (path !== '') {
            keys.push(`path:${path}`)
          }
        }
        if (entryRepo !== null) {
          keys.push(`repo:${entryRepo.repo}`)
          if (directory !== '') {
            keys.push(`repopath:${entryRepo.repo}#${directory}`)
            keys.push(`path:${directory}`)
          }
        } else if (directory !== '') {
          keys.push(`path:${directory}`)
        }
        if (name !== '') keys.push(`short:${shortBundleName(name).toLowerCase()}`)
        // 曾用名（改名前的包名/目录）：让改名之前装的旧名 bundle 也命中新条目。
        for (const alias of Array.isArray(entry.metadata?.aliases) ? entry.metadata.aliases : []) {
          const key = String(alias ?? '').trim().toLowerCase()
          if (key === '') continue
          keys.push(`name:${key}`)
          keys.push(`short:${shortBundleName(key).toLowerCase()}`)
        }
        const seen = new Set()
        for (const key of keys) {
          if (seen.has(key)) continue
          seen.add(key)
          const list = index.get(key)
          if (list !== undefined && list.length === 1) return list[0]
        }
        return undefined
      }
    }

    /** The version a spec pins, or '' when it pins none. */
    function specVersion(spec) {
      const text = String(spec ?? '').trim()
      if (text === '') return ''
      if (text.startsWith('github:')) {
        const hash = text.indexOf('#')
        if (hash === -1) return ''
        const ref = text.slice(hash + 1).split('&')[0].replace(/^v/, '')
        return /^\d+\.\d+\.\d+/.test(ref) ? ref : ''
      }
      const at = text.lastIndexOf('@')
      if (at <= 0) return ''
      const version = text.slice(at + 1).replace(/^v/, '')
      return /^\d+\.\d+\.\d+/.test(version) ? version : ''
    }

    /** The artifact index URL the dsh.so page itself references. */
    function dshSoIndexUrlFrom(html) {
      const match = /\/assets\/idx\/[a-f0-9]+\/artifacts-index-(?:zh|en)\.json/.exec(String(html ?? ''))
      return match === null ? null : new URL(match[0], 'https://www.dsh.so').href
    }

    /** A dsh.so artifact's repository page, following its URL-code field. */
    function dshSoRepoUrl(raw) {
      const owner = String(raw[2] ?? '').trim()
      const repo = String(raw[3] ?? '').trim()
      switch (Number(raw[10] ?? 4)) {
        case 0: return owner === '' || repo === '' ? '' : `https://github.com/${owner}/${repo}`
        case 1: return owner === '' || repo === '' ? '' : `https://gitlab.com/${owner}/${repo}`
        case 2: return owner === '' || repo === '' ? '' : `https://gitee.com/${owner}/${repo}`
        case 3: return ''
        default: return String(raw[11] ?? '')
      }
    }

    /** A dsh.so artifact's icon: a curated avatar, else the owner's avatar. */
    function dshSoIcon(raw, dictionary) {
      const avatar = Number(raw[28] ?? 0)
      if (avatar > 0 && typeof dictionary?.av?.[avatar] === 'string') return dictionary.av[avatar]
      const owner = String(raw[2] ?? '').trim()
      if (owner === '') return ''
      const code = Number(raw[10] ?? 4)
      if (code === 0) return `https://github.com/${owner}.png`
      if (code === 2) return `https://gitee.com/${owner}.png`
      return ''
    }

    /**
     * Turn dsh.so's compact artifact index into the entry shape the Host's
     * pluginMarket returns, so cards, selection and the batch runner do not
     * need a second code path. Non-plugins, entries with no install target and
     * dsh-TUI-only specs are skipped.
     */
    function normalizeDshSo(data, now = Date.now()) {
      const dictionary = data?.d ?? {}
      const cats = Array.isArray(dictionary.cat) ? dictionary.cat : []
      const catLabels = Array.isArray(dictionary.catL) ? dictionary.catL : []
      const useCases = Array.isArray(dictionary.ucL) ? dictionary.ucL : []
      const categories = {}
      for (let index = 0; index < cats.length; index += 1) {
        const label = String(catLabels[index] ?? cats[index])
        categories[cats[index]] = { title: { en: label, zh: label } }
      }
      const byName = new Map()
      for (const raw of Array.isArray(data?.i) ? data.i : []) {
        if (!Array.isArray(raw)) continue
        const flags = Number(raw[9] ?? 0)
        const spec = String(raw[8] ?? '').trim()
        // Bit 8 marks an artifact that is not a DSH plugin; `~` is dsh-TUI's
        // own install command and cannot go through pluginManager.
        if ((flags & 8) !== 0 || spec === '' || spec.startsWith('~')) continue
        const display = String(raw[1] ?? raw[0] ?? '').trim()
        if (display === '') continue
        const npmName = spec.startsWith('github:') ? '' : npmSpecName(spec)
        const name = npmName === '' ? display : npmName
        const version = specVersion(spec)
        const repoUrl = dshSoRepoUrl(raw)
        const catIndexes = Array.isArray(raw[12]) ? raw[12] : []
        const catIds = catIndexes.map((id) => cats[id]).filter(Boolean)
        const categoryLabels = catIndexes.map((id) => catLabels[id]).filter(Boolean)
        const labels = (Array.isArray(raw[13]) ? raw[13] : []).map((id) => useCases[id]).filter(Boolean)
        const npm = data?.npm?.[String(raw[0] ?? '')]
        const stars = Number(raw[5] ?? 0) || 0
        const downloads = Array.isArray(npm) && Number.isFinite(Number(npm[1])) ? Number(npm[1]) : undefined
        const downloadsWeek = Array.isArray(npm) && Number.isFinite(Number(npm[0])) ? Number(npm[0]) : undefined
        const updated = Date.parse(String(raw[6] ?? ''))
        const entry = {
          name,
          title: display,
          description: String(raw[4] ?? ''),
          icon: dshSoIcon(raw, dictionary),
          author: String(raw[2] ?? ''),
          ...(repoUrl === '' ? {} : { homepage: repoUrl, repository: { url: repoUrl } }),
          metadata: {
            ...(catIds.length === 0 ? {} : { category: catIds[0] }),
            keywords: labels,
            labels: [],
            sortKeys: {
              ...(stars > 0 ? { stars } : {}),
              ...(downloads === undefined ? {} : { downloads }),
            },
          },
          versions: [{
            version: version === '' ? 'latest' : version,
            publishTimestamp: Number.isFinite(updated) ? Math.floor(updated / 1000) : 0,
            source: spec.startsWith('github:')
              ? { type: 'git', url: repoUrl === '' ? spec : repoUrl, commit: '' }
              : { type: 'npm' },
            install: { spec },
            compatibility: { compatible: true },
            update: false,
          }],
          defaultVersion: version === '' ? 'latest' : version,
          installation: { status: 'not-installed' },
          external: true,
          // 26k entries are searched on every debounced keystroke; lower-case
          // the haystack once instead of rebuilding it per query.
          marketSearchText: [display, name, String(raw[4] ?? ''), String(raw[2] ?? ''), repoUrl, catIds.join(' '), labels.join(' ')]
            .join(' ').toLowerCase(),
          marketStats: {
            ...(stars > 0 ? { stars } : {}),
            ...(downloads === undefined ? {} : { downloads, downloadsWeek, window: 'total' }),
          },
          marketExtra: {
            kind: (flags & 1) !== 0 ? 'app' : 'plugin',
            verification: String(dictionary.ver?.[Number(raw[14] ?? 0)] ?? ''),
            verificationShort: (/L\d/.exec(String(dictionary.verKey?.[Number(raw[15] ?? 0)] ?? '')) ?? [])[0] ?? '',
            verificationTone: String(dictionary.verTone?.[Number(raw[16] ?? 0)] ?? ''),
            security: String(dictionary.sec?.[Number(raw[17] ?? 0)] ?? ''),
            securityTone: String(dictionary.secTone?.[Number(raw[18] ?? 0)] ?? ''),
            health: String(dictionary.health?.[Number(raw[19] ?? 0)] ?? ''),
            healthTone: String(dictionary.healthTone?.[Number(raw[20] ?? 0)] ?? ''),
            trust: String(dictionary.trust?.[Number(raw[21] ?? 0)] ?? ''),
            trustTone: String(dictionary.trustTone?.[Number(raw[22] ?? 0)] ?? ''),
            quality: Number(raw[7] ?? 0) || 0,
            license: String(dictionary.lic?.[Number(raw[24] ?? 0)] ?? ''),
            releaseUrl: String(raw[27] ?? ''),
            categories: catIds,
            categoryLabels,
            useCases: labels,
            dshVersions: Number(raw[25] ?? 0) === 0
              ? []
              : (Array.isArray(dictionary.dv) ? dictionary.dv : []).filter((_value, index) => (Number(raw[25]) & (1 << index)) !== 0),
          },
        }
        const score = (downloads ?? 0) * 1e6 + (stars ?? 0)
        const existing = byName.get(name)
        const oldScore = existing === undefined
          ? -1
          : (existing.marketStats.downloads ?? 0) * 1e6 + (existing.marketStats.stars ?? 0)
        if (score > oldScore) byName.set(name, entry)
      }
      const entries = [...byName.values()].sort((left, right) =>
        (right.marketStats.downloads ?? 0) - (left.marketStats.downloads ?? 0)
        || (right.marketStats.stars ?? 0) - (left.marketStats.stars ?? 0)
        || left.name.localeCompare(right.name))
      return {
        entries,
        metadata: {
          categories,
          labels: {},
          sortKeys: {
            stars: { title: { en: 'Stars', zh: '星标' }, order: 'desc' },
            downloads: { title: { en: 'Downloads', zh: '下载量' }, order: 'desc' },
          },
        },
        fetchedAt: now,
      }
    }

    /**
     * 需求4：把查询拆成"词项"，英文按空白/标点分词，中文按整串+双字+单字。
     *
     * 中英混排很常见（"语音 TTS" "翻译 translate"），而中文没有空格、宿主
     * 的空白分词会把整句当一个词，几乎匹配不到。每个词项带一组
     * `words`：命中其中任意一个就算该词项命中，取最高分。英文原样分词（不再
     * 额外切子串，避免噪声）；中文额外补齐双字与单字，双字匹配一个插件名比
     * 单字更准，所以给双字更高权重（见 dshSoScore）。
     *
     * @param {string} text - the raw query text.
     * @returns {Array<{raw: string, words: string[]}>} one entry per query term.
     */
    function searchTerms(text) {
      const terms = []
      for (const raw of String(text ?? '').toLowerCase().trim().split(/\s+/).filter(Boolean)) {
        const words = [raw]
        // 含中日韩表意文字时补双字（"语音"→"语音""音合""合成"式的滑窗）；单字
        // 不补，否则"的""了"这类虚字会让任何描述都命中。纯英文词不切子串。
        if (/[㐀-鿿豈-﫿]/.test(raw)) {
          if (raw.length >= 2) for (let i = 0; i + 1 < raw.length; i += 1) words.push(raw.slice(i, i + 2))
        }
        terms.push({ raw, words: [...new Set(words)] })
      }
      return terms
    }

    /** Match one dsh.so entry against a query's terms and score it. */
    function dshSoScore(entry, terms) {
      if (terms.length === 0) return 0
      const name = String(entry.name ?? '').toLowerCase()
      const title = String(entry.title ?? '').toLowerCase()
      const author = String(entry.author ?? '').toLowerCase()
      const haystack = entry.marketSearchText
        ?? [name, title, String(entry.description ?? ''), author, repoOfEntry(entry),
          ...(entry.marketExtra?.categories ?? []), ...(entry.metadata?.keywords ?? [])].join(' ').toLowerCase()
      let score = 0
      for (const term of terms) {
        // 一个词项取它所有候选词里的最高分；全不命中则整条排除。
        let best = -1
        for (const word of term.words) {
          const hit = name === word ? 12
            : name.startsWith(word) ? 8
              : name.includes(word) ? 5
                : title.includes(word) ? 4
                  : author.includes(word) ? 3
                    : haystack.includes(word) ? 2
                      : -1
          if (hit > best) best = hit
        }
        if (best < 0) return -1
        score += best
      }
      return score
    }

    /** One page of the dsh.so index, in the shape the Host's search returns. */
    function dshSoPage(data, query, offset, limit) {
      const terms = searchTerms(query.text)
      const scored = []
      for (const entry of data.entries) {
        if (query.category !== undefined && query.category !== null && entry.metadata.category !== query.category) continue
        const score = dshSoScore(entry, terms)
        if (score >= 0) scored.push({ entry, score })
      }
      const sort = query.sort ?? { kind: 'index' }
      if (sort.kind === 'relevance' && terms.length > 0) {
        scored.sort((left, right) => right.score - left.score || left.entry.name.localeCompare(right.entry.name))
      } else if (sort.kind === 'published') {
        const sign = sort.direction === 'asc' ? 1 : -1
        scored.sort((left, right) => sign * (Math.max(...left.entry.versions.map((version) => version.publishTimestamp)) - Math.max(...right.entry.versions.map((version) => version.publishTimestamp))))
      } else if (sort.kind === 'key') {
        const sign = sort.direction === 'asc' ? 1 : -1
        const value = (entry) => {
          const candidate = entry.metadata?.sortKeys?.[sort.id]
          return typeof candidate === 'number' ? candidate : undefined
        }
        scored.sort((left, right) => {
          const a = value(left.entry)
          const b = value(right.entry)
          if (a === undefined || b === undefined) return a === b ? 0 : a === undefined ? 1 : -1
          return sign * (a - b) || left.entry.name.localeCompare(right.entry.name)
        })
      }
      const total = scored.length
      const entries = scored.slice(offset, offset + limit).map((item) => item.entry)
      return {
        url: DSH_SO_SOURCE.url,
        title: DSH_SO_SOURCE.title,
        metadata: data.metadata,
        fetchedAt: data.fetchedAt,
        total,
        nextOffset: offset + entries.length < total ? offset + limit : null,
        entries,
      }
    }

    /** dsh.so's index is large, immutable and CORS-enabled; keep it per session. */
    let dshSoCache = { data: null, at: 0, pending: null }

    /** Combine a caller's abort signal with a timeout where the runtime can. */
    function withTimeout(signal, milliseconds) {
      const timeout = AbortSignal.timeout(milliseconds)
      if (signal === undefined || signal === null) return timeout
      return typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeout]) : signal
    }

    /** Read and normalize dsh.so's artifact index, reusing it until it expires. */
    function loadDshSoData(refresh, signal) {
      if (!refresh && dshSoCache.data !== null && Date.now() - dshSoCache.at < DSH_SO_CACHE_MS) {
        return Promise.resolve(dshSoCache.data)
      }
      if (dshSoCache.pending !== null) return dshSoCache.pending
      const task = (async () => {
        let indexUrl = DSH_SO_FALLBACK_INDEX
        try {
          const page = await fetch(DSH_SO_PAGE, { signal: withTimeout(signal, 20_000), headers: { accept: 'text/html' } })
          if (page.ok) indexUrl = dshSoIndexUrlFrom(await page.text()) ?? indexUrl
        } catch {
          // The page is only a way to discover the hash; the fallback still works.
        }
        const response = await fetch(indexUrl, { signal: withTimeout(signal, 90_000), headers: { accept: 'application/json' } })
        if (!response.ok) throw new Error(`dsh.so index: HTTP ${response.status}`)
        const data = normalizeDshSo(await response.json())
        dshSoCache = { data, at: Date.now(), pending: null }
        return data
      })()
      dshSoCache.pending = task
      return task.catch((error) => {
        dshSoCache.pending = null
        throw error
      })
    }

    /** Index the compact stats overlay by package, repository and display name. */
    function normalizeStats(raw) {
      const byName = new Map()
      const byNpm = new Map()
      const byRepo = new Map()
      for (const row of Array.isArray(raw?.plugins) ? raw.plugins : []) {
        if (row === null || typeof row !== 'object') continue
        const stars = Number(row.stars)
        const downloads = Number(row.downloads)
        const statistic = {
          ...(Number.isFinite(stars) && stars > 0 ? { stars } : {}),
          ...(Number.isFinite(downloads) && downloads >= 0 ? { downloads, window: '30d' } : {}),
          ...(typeof row.start === 'string' ? { start: row.start } : {}),
          ...(typeof row.end === 'string' ? { end: row.end } : {}),
          ...(typeof row.checked === 'string' ? { checkedAt: row.checked } : {}),
        }
        if (statistic.stars === undefined && statistic.downloads === undefined) continue
        if (typeof row.name === 'string' && row.name !== '') byName.set(row.name.toLowerCase(), statistic)
        if (typeof row.npm === 'string' && row.npm !== '') byNpm.set(row.npm.toLowerCase(), statistic)
        if (typeof row.repo === 'string' && row.repo !== '') byRepo.set(row.repo.toLowerCase(), statistic)
      }
      return { byName, byNpm, byRepo, updated: typeof raw?.updated === 'string' ? raw.updated : '' }
    }

    let statsCache = { data: null, at: 0, pending: null }
    let statsFailureAt = 0

    /** Read the shared stats overlay once per session; a failure is silent. */
    function loadStatsData() {
      if (statsCache.data !== null && Date.now() - statsCache.at < STATS_CACHE_MS) {
        return Promise.resolve(statsCache.data)
      }
      if (statsCache.pending !== null) return statsCache.pending
      if (statsFailureAt !== 0 && Date.now() - statsFailureAt < 10 * 60 * 1000) return Promise.resolve(null)
      const task = (async () => {
        for (const url of STATS_SOURCES) {
          try {
            const response = await fetch(url, { signal: AbortSignal.timeout(30_000), headers: { accept: 'application/json' } })
            if (!response.ok) continue
            const data = normalizeStats(await response.json())
            if (data.byName.size === 0 && data.byNpm.size === 0 && data.byRepo.size === 0) continue
            statsCache = { data, at: Date.now(), pending: null }
            return data
          } catch {
            // Try the next mirror.
          }
        }
        statsFailureAt = Date.now()
        return null
      })()
      statsCache.pending = task
      return task.catch(() => {
        statsCache.pending = null
        statsFailureAt = Date.now()
        return null
      })
    }

    /** The stats a card shows, from the entry itself or the shared overlay. */
    function statsOfEntry(entry, overlay) {
      if (entry.marketStats !== undefined) return entry.marketStats
      const sortKeys = entry.metadata?.sortKeys ?? {}
      if (typeof sortKeys.stars === 'number' || typeof sortKeys.downloads === 'number') {
        return {
          ...(typeof sortKeys.stars === 'number' ? { stars: sortKeys.stars } : {}),
          ...(typeof sortKeys.downloads === 'number' ? { downloads: sortKeys.downloads, window: '30d' } : {}),
        }
      }
      if (overlay === null || overlay === undefined) return null
      const name = entry.name.toLowerCase()
      const repo = repoOfEntry(entry).toLowerCase()
      // One catalog row is indexed under all three keys, but an entry can
      // match different rows (a display name and an npm package). Merge them
      // so a repository row can contribute stars while the npm row contributes
      // downloads; never add the two download sources together.
      const candidates = [
        overlay.byNpm.get(name),
        repo === '' ? undefined : overlay.byRepo.get(repo),
        overlay.byName.get(name),
      ].filter((candidate) => candidate !== undefined)
      if (candidates.length === 0) return null
      const merged = {}
      for (const candidate of candidates) {
        if (merged.stars === undefined && candidate.stars !== undefined) merged.stars = candidate.stars
        if (merged.downloads === undefined && candidate.downloads !== undefined) {
          merged.downloads = candidate.downloads
          merged.window = candidate.window
          if (candidate.start !== undefined) merged.start = candidate.start
          if (candidate.end !== undefined) merged.end = candidate.end
        }
        if (merged.checkedAt === undefined && candidate.checkedAt !== undefined) merged.checkedAt = candidate.checkedAt
      }
      return merged
    }

    // ---------------------------------------------------------------------------
    // The install queue
    // ---------------------------------------------------------------------------

    /**
     * A queue's state, module-scoped on purpose: leaving the Plugins page
     * unmounts the tab component, and a run owned by that component would die
     * with the unmount. The runner below owns the queue; the tab and the toast
     * only subscribe and draw whatever state they find on return.
     */
    const runner = (() => {
      let state = {
        queue: [],
        current: null,
        running: null,
        outcome: null,
        failures: new Map(),
        cancel: false,
        canceling: false,
        cancelNotice: null,
        canceledQueue: 0,
        completed: 0,
        total: 0,
      }
      let logTimer = null
      let pendingLog = ''
      let pendingRequestId = null
      let outcomeSeq = 0
      const listeners = new Set()
      const notify = () => { for (const listener of listeners) listener(state) }
      return {
        get: () => state,
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        update(patch) {
          state = { ...state, ...patch }
          notify()
        },
        /** Apply a Host phase to the current request only. */
        progress(requestId, phase) {
          if (state.current?.requestId !== requestId) return
          state = {
            ...state,
            current: { ...state.current, phase },
            running: state.running === null ? null : { ...state.running, phase },
          }
          notify()
        },
        /** Append pnpm output, coalescing renders to one per 180ms. */
        appendLog(requestId, text) {
          if (state.current?.requestId !== requestId) return
          pendingRequestId = requestId
          // pnpm colours its output; the log viewer is plain text.
          pendingLog = `${pendingLog}${String(text ?? '').replace(/\x1b\[[0-9;]*m/g, '')}`.slice(-8000)
          if (logTimer !== null) return
          logTimer = setTimeout(() => {
            logTimer = null
            if (state.current?.requestId !== pendingRequestId) return
            state = {
              ...state,
              current: { ...state.current, log: pendingLog },
              running: state.running === null ? null : { ...state.running, log: pendingLog },
            }
            notify()
          }, 180)
        },
        /** Drop one item that has not started yet. */
        removeQueued(index) {
          const queue = state.queue.slice()
          if (index < 0 || index >= queue.length) return
          queue.splice(index, 1)
          state = {
            ...state,
            queue,
            total: Math.max(state.completed + (state.current === null ? 0 : 1), state.total - 1),
          }
          notify()
        },
        /** Cancel the current item where the Host supports it, and clear the queue. */
        requestCancel(remote, t) {
          if (state.running === null || state.cancel) return
          const current = state.current
          // Remember the unrun tail before clearing it: the finish path
          // reports that count, and a later enqueue starts a clean queue.
          state = {
            ...state,
            cancel: true,
            canceling: true,
            canceledQueue: state.queue.length,
            queue: [],
          }
          notify()
          const cancellable = current !== null
            && (current.order.action === 'install' || current.order.action === 'update')
            && typeof remote.pluginManager.cancelInstall === 'function'
          if (!cancellable) {
            state = { ...state, canceling: false, cancelNotice: t('cancelUnsupported') }
            notify()
            return
          }
          Promise.resolve(remote.pluginManager.cancelInstall(current.requestId)).then((answer) => {
            if (state.current?.requestId !== current.requestId) return
            if (!answer.ok) {
              state = { ...state, canceling: false, cancelNotice: answer.error.message }
              notify()
              return
            }
            const status = answer.value?.status
            if (status === 'too-late') state = { ...state, canceling: false, cancelNotice: t('cancelTooLate') }
            else if (status === 'not-running') state = { ...state, canceling: false }
            notify()
          }, (error) => {
            if (state.current?.requestId !== current.requestId) return
            state = { ...state, canceling: false, cancelNotice: String(error?.message ?? error) }
            notify()
          })
        },
        /** Finish the queue and publish an outcome for the toast. */
        finish(outcome) {
          if (logTimer !== null) { clearTimeout(logTimer); logTimer = null }
          pendingLog = ''
          pendingRequestId = null
          outcomeSeq += 1
          state = {
            ...state,
            queue: [],
            current: null,
            running: null,
            cancel: false,
            canceling: false,
            cancelNotice: null,
            canceledQueue: 0,
            completed: 0,
            total: 0,
            outcome: { ...outcome, seq: outcomeSeq },
          }
          notify()
        },
      }
    })()

    /** The running queue, kept across tab unmounts. */
    function useRunner() {
      const [state, setState] = useState(runner.get)
      useEffect(() => runner.subscribe(setState), [])
      return state
    }

    /**
     * The restart request the Desktop shell exposes to this page, or undefined
     * in a browser and in any Desktop build that does not carry it yet.
     *
     * Restarting DSH is the shell's job: `app.relaunch()` lives in the Electron
     * main process, and this plugin runs in the renderer, so nothing here can
     * stop the Host or start it again. The shell publishes an optional bridge
     * for exactly that reason. Until a Desktop build ships it the button below
     * has to fall back to written steps — never a button that looks live and
     * then does nothing.
     *
     * Read through `globalThis` and type-checked on every use: the bridge is
     * another product's surface, so a string, an object, or a newer shape that
     * renamed the method all have to read as "absent" rather than throw inside
     * a render.
     */
    function restartBridge() {
      const bridge = globalThis?.dshDesktop
      if (typeof bridge !== 'object' || bridge === null) return undefined
      const restart = bridge.restartApp
      return typeof restart === 'function' ? restart.bind(bridge) : undefined
    }

    /**
     * Ask the shell to restart DSH.
     * @returns true when the request reached the shell; false when no bridge
     * exists, or the call rejected. A restart tears this page down, so a
     * resolved call is never followed by more work here.
     */
    async function requestRestart() {
      const restart = restartBridge()
      if (restart === undefined) return false
      try {
        await restart()
        return true
      } catch {
        return false
      }
    }

    /** The running bar's verb for one order action. */
    function actionLabel(t, action) {
      return t(`act${action[0].toUpperCase()}${action.slice(1)}`)
    }

    /**
     * The completion toast, mounted in `shell.overlay` so it is visible after
     * the market page or its Plugins tab has been left. It subscribes to the
     * same module-level queue and only shows when a new outcome settles.
     *
     * A batch that left something waiting for a restart does not time out. The
     * whole point of that line is that the user still has to act, and a card
     * that slides away after six seconds is a notice they cannot act on.
     */
    function MarketToast({ t, onOpen, canOpen }) {
      const job = useRunner()
      const outcome = job.outcome
      // A ref, not state: setting `seen` would re-run this effect and its
      // cleanup would clear the very timer that hides the toast.
      const seen = useRef(runner.get().outcome?.seq ?? 0)
      const [visible, setVisible] = useState(false)
      const [restarting, setRestarting] = useState(false)
      const [restartFailed, setRestartFailed] = useState(false)
      useEffect(() => {
        if (outcome === null || outcome.seq <= seen.current) return undefined
        seen.current = outcome.seq
        setVisible(true)
        setRestartFailed(false)
        setRestarting(false)
        if ((outcome.restart ?? 0) > 0) return undefined
        const timer = setTimeout(() => setVisible(false), outcome.failed > 0 ? 12_000 : 6_500)
        if (typeof timer?.unref === 'function') timer.unref()
        return () => clearTimeout(timer)
      }, [outcome])
      if (!visible || outcome === null) return null
      const openable = onOpen !== undefined && (canOpen === undefined || canOpen())
      const needsRestart = (outcome.restart ?? 0) > 0
      const canRestart = needsRestart && restartBridge() !== undefined
      const restart = async () => {
        setRestarting(true)
        // A resolved request takes this page down with the application; only a
        // rejection leaves the card on screen to say so.
        const accepted = await requestRestart()
        if (!accepted) {
          setRestarting(false)
          setRestartFailed(true)
        }
      }
      return h('div', { className: 'vpm-toast' },
        h('div', { className: 'vpm-toast-card' },
          h('div', { className: 'vpm-toast-copy' },
            h('p', { className: 'vpm-toast-title' }, t('toastTitle')),
            h('p', { className: 'vpm-toast-body' },
              [
                t('toastBody', { ok: outcome.ok, failed: outcome.failed, restart: outcome.restart }),
                outcome.canceled ? t('canceled', { n: outcome.skipped }) : null,
              ].filter(Boolean).join(' · ')),
            needsRestart && !canRestart ? h('p', { className: 'vpm-toast-hint' }, t('restartManualHint')) : null,
            restartFailed ? h('p', { className: 'vpm-toast-hint' }, t('restartFailed')) : null),
          h('div', { className: 'vpm-toast-actions' },
            canRestart ? h('button', {
              className: 'vpm-btn small primary',
              disabled: restarting,
              onClick: () => { void restart() },
            }, t(restarting ? 'restarting' : 'restartNow')) : null,
            openable ? h('button', {
              className: 'vpm-btn small', onClick: () => { setVisible(false); onOpen() },
            }, t('toastOpen')) : null,
            h('button', {
              className: 'vpm-btn small', onClick: () => { setVisible(false) },
            }, t('toastClose')))))
    }

    /** A request id the Host can cancel; the wire only requires a string. */
    let requestSeq = 0
    function newRequestId() {
      try {
        if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
      } catch {
        // Fall through to the counter.
      }
      requestSeq += 1
      return `vpm-${Date.now().toString(36)}-${requestSeq}`
    }

    /**
     * Issue one order and read the Host's answer without judging it.
     * @param {object} order - one order from {@link orders}.
     * @param {object} remote - the injected Host namespaces.
     * @param {string} requestId - names this attempt's Host progress and cancellation.
     * @returns {Promise<{pass: boolean, canceled?: boolean, reason?: string, result?: object}>} the outcome.
     */
    async function perform(order, remote, requestId) {
      let answer
      // A built-in aggregator's display name is not always the installed
      // package name (dsh.so shows the repository name). The profile's own
      // bundle is the name the Host can remove or toggle.
      const installed = order.bundle?.name ?? order.entry.name
      try {
        if (order.action === 'install') {
          answer = await remote.pluginManager.installBundle(order.version.install.spec, {
            enabled: true, saveExact: true, requestId,
            ...order.version.install.registry === undefined ? {} : { registry: order.version.install.registry },
          })
        } else if (order.action === 'update') {
          // 改名陷阱：本地 bundle 的包名与市场条目的包名不同（旧名 vs 新名），
          // 或安装源是旧目录。宿主 updateBundle 按包名在同一目录找替换目标，
          // 找不到就会失败，所以这种情况改为"卸载旧包 + 安装新 spec"。
          // 宿主在真正开始替换前就拒绝了（目录/远端认不上、或对 npm 包不会原地升级）
          // 时也退到同一条"卸载旧包 + 安装新 spec"，而不是让更新直接失败。
          const replaceUnsupported = (outcome) => {
            // 宿主若已在应用阶段真的失败了（application === 'failed'），不要盲目卸载重装——
            // 那可能是包本身的问题；只对「宿主在动手前就拒绝 / 或返回结构无法识别」走退路。
            if (!outcome.ok) return true
            const value = outcome.value ?? {}
            const result = value.result
            if (result === undefined) return value.application !== 'applied' && value.application !== 'restart-required'
            if (result.application === 'cancelled') return false
            if (result.step === 'remove') return false
            if (result.step === 'check') return true
            if (result.application === 'applied' || result.application === 'restart-required') return false
            const diagnostic = String(result.error?.diagnostic ?? '')
            return /not in the repository directory|is not a version newer|installed from Git and updates only|neither from a registry|invalid-spec/.test(diagnostic)
          }
          const installFresh = async () => {
            // 退路：先卸载再装新 spec。若新 spec 没装上（例如目标地址取不到），
            // 宿主 updateBundle 会自己回滚；这里手动回滚，把旧 spec 装回去，
            // 避免更新失败还把插件留在"已卸载"的状态。
            const previous = order.bundle?.source
              ?? (order.bundle?.version === undefined ? undefined : `${order.bundle?.name ?? order.entry.name}@${order.bundle.version}`)
            const removed = await remote.pluginManager.removeBundle(order.bundle?.name ?? order.entry.name)
            if (!removed.ok) return { pass: false, reason: removed.error.message }
            const installed = await remote.pluginManager.installBundle(order.version.install.spec, {
              enabled: true, saveExact: true, requestId,
              ...order.version.install.registry === undefined ? {} : { registry: order.version.install.registry },
            })
            // installBundle 的回答没有 update 那层 { result } 包装，走 install 的收尾。
            const failedReason = (value) => [value?.error?.diagnostic, value?.packageResult?.output].filter(Boolean).join('\n')
            if (!installed.ok || installed.value === undefined || installed.value.application === 'failed') {
              if (typeof previous === 'string' && previous !== '') {
                try { await remote.pluginManager.installBundle(previous, { enabled: true, saveExact: true }) } catch { /* best effort */ }
              }
              if (!installed.ok) return { pass: false, canceled: /cancel/i.test(installed.error.message), reason: installed.error.message }
              const value = installed.value
              if (value === undefined || value.application === 'cancelled') {
                return { pass: false, canceled: true, reason: value?.error?.diagnostic ?? '', result: value }
              }
              return { pass: false, reason: failedReason(value), result: value }
            }
            return { pass: true, result: installed.value }
          }
          if (order.bundle !== undefined && order.bundle.name !== order.entry.name) {
            return installFresh()
          }
          // The Host refuses a `file:`/`link:` install, a bare name, or a Git
          // ref without a full commit before touching anything, so skip the
          // doomed `updateBundle` call and go straight to remove + install.
          if (hostUpdateRefused(order.bundle?.source)) {
            return installFresh()
          }
          answer = await remote.pluginManager.updateBundle(order.entry.name, order.version.version, {
            // The Host compares the update target's whole repository identity
            // (host, owner and directory) with the installed copy's, so a copy
            // installed from a mirror is refused an index that pins another
            // host. Same repository name and same directory is the same plugin
            // on any remote; the target commit is kept either way.
            spec: alignUpdateSpec(order.version.install.spec, order.bundle?.source),
            requestId,
          })
          if (replaceUnsupported(answer)) return installFresh()
        } else if (order.action === 'uninstall') {
          answer = await remote.pluginManager.removeBundle(installed)
        } else {
          answer = await remote.pluginManager.setBundleEnabled(installed, order.action === 'enable')
        }
      } catch (error) {
        return { pass: false, reason: String(error?.message ?? error) }
      }
      if (!answer.ok) {
        return {
          pass: false,
          canceled: /cancel/i.test(answer.error.message),
          reason: answer.error.message,
        }
      }
      // An update answers with its own step result and restores the removed
      // version when the replacement fails; both wrap one change result.
      const result = order.action === 'update' ? answer.value.result : answer.value
      if (result === undefined || result.application === 'cancelled') {
        return {
          pass: false,
          canceled: true,
          reason: result?.error?.diagnostic ?? '',
          result,
        }
      }
      if (result.application === 'failed') {
        // The run's own output says more than the code does — a failed
        // import, a refused build script — so it is part of the reason.
        return {
          pass: false,
          reason: [result?.error?.diagnostic, result?.packageResult?.output].filter(Boolean).join('\n'),
          result,
        }
      }
      return { pass: true, result }
    }

    /**
     * Put back a package that another writer stripped between two orders.
     * A second failure is reported like any other instead of retried forever.
     */
    async function repair(orders, failed, remote) {
      const kept = orders.filter((order) => !failed.has(order.entry.name)
        && order.action !== 'uninstall' && order.action !== 'disable')
      if (kept.length === 0) return
      const answer = await remote.pluginManager.listBundles()
      if (!answer.ok) return
      const present = new Map(answer.value.map((bundle) => [bundle.name, bundle]))
      let repaired = false
      for (const order of kept) {
        const installed = order.bundle?.name ?? order.entry.name
        if (present.get(installed)?.enabled === true) continue
        repaired = true
        try {
          if (order.action === 'install' || order.action === 'update') {
            await remote.pluginManager.installBundle(order.version.install.spec, { enabled: true, saveExact: true })
          } else {
            await remote.pluginManager.setBundleEnabled(installed, true)
          }
        } catch (error) {
          try { await remote.pluginManager.setBundleEnabled(installed, true) }
          catch (again) { failed.set(order.entry.name, String(again?.message ?? again)) }
        }
      }
      // Only a second read tells whether the repair landed. A package that is
      // back is not a failure, whatever the attempt said.
      if (!repaired) return
      const settled = await remote.pluginManager.listBundles()
      if (!settled.ok) return
      const now = new Map(settled.value.map((bundle) => [bundle.name, bundle]))
      for (const order of kept) {
        const installed = order.bundle?.name ?? order.entry.name
        if (now.get(installed)?.enabled === true) failed.delete(order.entry.name)
      }
    }

    /** Append orders to the live queue; the pump starts itself. */
    function enqueue(list, remote, t) {
      if (list.length === 0) return
      const state = runner.get()
      const fresh = state.running === null && state.queue.length === 0 && !pumping
      // 需求1：允许安装进行中继续排队。同一插件的"安装/更新"若已在运行或排队，
      // 就不再重复入队——否则连点会叠加多条相同的安装，浪费等待。
      const key = (order) => order.entry.name
      const busyInstall = new Set([
        ...(state.current === null ? [] : [state.current.order]),
        ...(state.running === null ? [] : [{ entry: state.running }]),
        ...state.queue,
      ].filter((order) => order?.action === 'install' || order?.action === 'update').map((order) => order.entry?.name))
      const deduped = fresh ? list : list.filter((order) => {
        if (order.action !== 'install' && order.action !== 'update') return true
        if (busyInstall.has(key(order))) return false
        busyInstall.add(key(order))
        return true
      })
      if (deduped.length === 0) return
      runner.update({
        queue: fresh ? [...deduped] : [...state.queue, ...deduped],
        total: fresh ? deduped.length : state.total + deduped.length,
        completed: fresh ? 0 : state.completed,
        outcome: fresh ? null : state.outcome,
        failures: fresh ? new Map() : new Map(state.failures),
        cancel: false,
        canceling: false,
        cancelNotice: null,
        canceledQueue: 0,
      })
      void pump(remote, t)
    }

    /**
     * Drain the queue one order at a time, then repair the profile once. A
     * failure never stops the items behind it; a cancel stops the queue and
     * asks the Host to abort the current install/update.
     */
    let pumping = false
    async function pump(remote, t) {
      if (pumping) return
      pumping = true
      const failed = new Map()
      const attempted = []
      let ok = 0
      let restart = 0
      let builds = 0
      let canceled = false
      try {
        while (true) {
          while (true) {
            const state = runner.get()
            if (state.cancel) { canceled = true; break }
            const order = state.queue[0]
            if (order === undefined) break
            const requestId = newRequestId()
            const startedAt = Date.now()
            attempted.push(order)
            runner.update({
              queue: state.queue.slice(1),
              current: { order, requestId, phase: 'starting', startedAt, log: '' },
              running: {
                action: order.action, done: state.completed, total: state.total,
                name: order.entry.name, requestId, phase: 'starting', startedAt, log: '',
              },
              cancelNotice: null,
            })
            let outcome = null
            for (let attempt = 0; attempt <= RETRY_DELAY_MS.length; attempt += 1) {
              if (runner.get().cancel) break
              if (attempt > 0) {
                const retryId = newRequestId()
                const current = runner.get()
                runner.update({
                  current: current.current === null ? null : { ...current.current, requestId: retryId, phase: 'starting', log: '' },
                  running: current.running === null ? null : { ...current.running, requestId: retryId, phase: 'starting', log: '' },
                })
              }
              outcome = await perform(order, remote, runner.get().running?.requestId ?? requestId)
              if (outcome.pass || outcome.canceled) break
              // A permanent answer is the run's verdict, not the road's:
              // retrying "not a bundle" or a refused version only wastes time.
              if (attempt === RETRY_DELAY_MS.length || !TRANSIENT_FAILURE.test(outcome.reason ?? '')) break
              if (runner.get().cancel) break
              await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS[attempt]))
              if (runner.get().cancel) break
            }
            const after = runner.get()
            const wasCanceled = outcome?.canceled === true || (after.cancel && !outcome?.pass)
            if (outcome?.pass) {
              ok += 1
              if (outcome.result.application === 'restart-required') restart += 1
              if ((outcome.result.pendingBuilds?.length ?? 0) > 0) builds += 1
            } else if (!wasCanceled) {
              failed.set(order.entry.name, outcome?.reason === '' || outcome?.reason === undefined ? t('loadFailed') : outcome.reason)
            }
            runner.update({
              completed: after.completed + 1,
              failures: new Map(failed),
            })
            if (wasCanceled) { canceled = true; break }
            if (runner.get().cancel) { canceled = true; break }
          }
          if (canceled || runner.get().cancel) { canceled = true; break }
          await repair(attempted, failed, remote)
          if (runner.get().queue.length === 0) break
        }
      } finally {
        pumping = false
        const state = runner.get()
        if (!canceled && state.queue.length > 0) {
          // Items appended while the repair pass ran: keep the queue alive.
          void pump(remote, t)
        } else {
          runner.finish({
            ok,
            failed: failed.size,
            restart,
            builds,
            canceled,
            skipped: canceled ? state.canceledQueue : 0,
          })
        }
      }
    }

    // ---------------------------------------------------------------------------
    // Dictionaries
    // ---------------------------------------------------------------------------

    const ZH = {
      title: '插件市场',
      eyebrow: 'DSH PLUGIN MARKET',
      subtitle: '发现、安装与更新 DeepSeek Harness 插件。',
      summary: '{total} 个插件 · {installed} 已安装 · {updates} 可更新',
      emptyTitle: '这个源还没有插件',
      emptyBody: '换一个市场源，或在「管理市场源」里添加新的索引。',
      noMatchTitle: '没有匹配的插件',
      noMatchBody: '试试更短的关键词，或清空分类筛选。',
      loadingTitle: '正在载入市场',
      loadingBody: '首次打开 dsh.so 或社区目录时，索引较大，请稍等。',
      search: '搜索插件',
      refresh: '刷新',
      loading: '加载中…',
      retry: '重试',
      more: '显示更多',
      empty: '这个市场源里没有插件。',
      noMatch: '没有匹配的插件。',
      loadFailed: '读取市场源失败。',
      sourceFailed: '读取市场源列表失败。',
      all: '全部',
      updateAll: '全部更新 ({n})',
      onlyInstalled: '仅市场已安装',
      onlyUpdatable: '仅可更新',
      onlyNotInstalled: '未安装',
      sortBy: '排序',
      category: '分类',
      allCategories: '全部分类',
      sortIndex: '默认',
      sortPublished: '发布时间',
      sortRelevance: '综合匹配',
      translate: '一键翻译',
      translating: '翻译中',
      translateHint: '把当前页的英文描述翻译成中文（结果会缓存）',
      translateFailed: '翻译失败（引擎不可用）',
      switchDirection: '改为{dir}',
      ascending: '降序',
      descending: '升序',
      install: '安装',
      update: '更新',
      uninstall: '卸载',
      enable: '启用',
      disable: '停用',
      open: '详情',
      tagInstalled: '已安装',
      tagUpdate: '可更新',
      tagProvided: '客户端自带',
      tagDisabled: '已停用',
      tagIncompatible: '版本不兼容',
      tagPrerelease: '预览版',
      selected: '已选 {n} 项',
      selectPage: '全选本页',
      clear: '取消选择',
      bulkMode: '批量',
      bulkModeExit: '退出批量',
      selectAllInstalled: '全选',
      clearSelection: '取消选择',
      bulkApply: '安装 / 更新 {n}',
      bulkUninstall: '卸载 {n}',
      bulkEnable: '启用 {n}',
      bulkDisable: '停用 {n}',
      confirmInstall: '安装或更新 {n} 个插件',
      confirmInstallBody: '它们从下面列出的来源安装，装完即启用。',
      confirmUninstall: '卸载 {n} 个插件',
      confirmUninstallBody: '它们提供的功能会随之消失，已装的文件会被移除。',
      cancel: '取消',
      cancelRun: '取消',
      canceling: '正在取消…',
      canceled: '已取消，剩余 {n} 项未执行',
      ok: '确定',
      actInstall: '安装',
      actUpdate: '更新',
      actUninstall: '卸载',
      actEnable: '启用',
      actDisable: '停用',
      progress: '{action} {done}/{total}',
      elapsed: '{n} 秒',
      queue: '队列还有 {n} 项',
      queueShow: '展开队列',
      queueHide: '收起队列',
      removeQueued: '移出队列',
      selectedMore: '{n} 项',
      showMore: '展开',
      showLess: '收起',
      agentTitle: '在 AGENT 会话里直接调用插件市场',
      agentLead: '在任意 AGENT 会话里直接说「搜插件 / 装插件 / 更新 / 卸载」，Agent 会用宿主的 plugin_manager 工具完成；vyra-market 命令行负责跨源搜索、查版本和下载。点下面的用例即可复制原话。',
      agentCopy: '复制',
      agentCopied: '已复制用例，粘贴到会话里即可',
      agentCopyFailed: '复制失败，请手动选中这行文字',
      phase_starting: '准备中',
      phase_installing: '安装中',
      phase_cancelling: '正在取消',
      phase_applying: '正在应用',
      phase_checking: '检查更新',
      phase_removing: '移除旧版本',
      phase_restoring: '恢复旧版本',
      cancelTooLate: '已进入应用阶段，当前安装无法中止',
      cancelUnsupported: '当前宿主不支持中止，已停止后续队列',
      logShow: '查看日志',
      logHide: '收起日志',
      logEmpty: '暂无日志输出',
      toastTitle: '插件安装完成',
      toastBody: '成功 {ok} 项 · 失败 {failed} 项 · 需重启 {restart} 项',
      toastOpen: '查看',
      toastClose: '关闭',
      settingsVisibility: '显示位置',
      showSidebar: '左侧菜单栏',
      showPluginsTab: '插件页面',
      settingsNote: '设置页不再放插件市场；入口在插件页的「插件市场」标签页与左侧菜单栏，这里的开关只控制这两处显示。',
      networkRegion: '网络线路',
      regionAuto: '自动',
      regionDomestic: '国内',
      regionOverseas: '国外',
      regionCurrent: '当前：{region}',
      regionProbing: '检测中…',
      redetect: '重新检测',
      regionHint: '自动模式按延迟选择；切换后 Veyra 索引会换成对应区域，国内从 GitCode 安装，海外从 GitHub 安装。',
      crossSource: '跨源搜索',
      aggregateNote: '跨源结果：每源前 {n} 条',
      aggregateStreaming: '正在汇总各源结果（{done}/{total}）…',
      sourceFailures: '{n} 个源读取失败',
      switchToDomestic: '切换到国内线路',
      switchToOverseas: '切换到海外线路',
      viewMarket: '市场',
      viewWorkbench: '工作台',
      viewInstalled: '已安装',
      wbShelfTitle: '工作台模板',
      wbShelfLead: '一个业务一套工作台：装一次，入口、动作和 Agent 的能力都跟着来。装下来就是你的，可以改、可以换。',
      wbShelfEmpty: '索引里还没有工作台模板。',
      wbMineTitle: '我的工作台',
      wbMineEmpty: '还没有属于你的工作台，从上面的模板装一套。',
      wbPlanInstall: '查看安装计划',
      wbPlanSwitch: '查看切换计划',
      wbInstallTitle: '安装「{title}」',
      wbInstallSub: '安装后这套工作台就是你的了，之后再改也不会被模板覆盖。',
      wbSwitchTitle: '切换到「{title}」',
      wbSwitchSub: '切换只停用当前工作台独有的成员，不卸载；切回来不用重新下载。',
      wbKpiDownload: '需要下载',
      wbKpiHave: '已装（跳过下载）',
      wbKpiEnable: '应用时启用',
      wbKpiRestart: '需重启（无 HMR 时全部）',
      wbPlanDownload: '下载后启用',
      wbPlanSkip: '本平台不支持',
      wbPlatformUnknown: '平台未能读取',
      wbPlanDeferred: '平台未知，暂不安装',
      wbPlanDeferredNote: '{n} 个成员限定了平台，但读不到本机平台：{names}。先不安装，读到平台后再说。',
      wbKpiDeferred: '平台未知（暂不安装）',
      wbPlanHaveOff: '已装 · 将停用',
      wbPlanHaveOn: '已装 · 启用',
      wbPlanWillEnable: '已装 · 将启用',
      wbPlanEnableHead: '切换后会启用',
      wbPlanDisableHead: '切换后会停用（来自「{title}」）',
      wbPlanMissing: '索引里没有这个成员，安装会失败',
      wbPlanBlocked: '{n} 个必选成员不在索引里，无法安装',
      wbPlanDisableNote: '切换会停用 {n} 个成员：{names}。插件文件保留，切回来不用重新下载。',
      wbPlanIsActive: '已经是当前工作台',
      wbApply: '安装这套工作台',
      wbSwitch: '切换',
      // Wired in stage B, where the editor, undo and import/export land; the
      // brief fixes their text now so a later task cannot invent its own words.
      wbUndo: '撤销',
      wbDeleteTitle: '删除「{title}」的定义',
      wbDeleteSub: '只删除这套工作台的成员与启用状态，不会卸载任何插件。',
      wbEdit: '编辑',
      wbNewBlank: '空白新建',
      wbImport: '导入 JSON',
      wbExport: '导出',
      wbDelete: '删除',
      wbOpenInPanel: '在左侧打开「{title}」',
      wbOpenHint: '在左侧面板里打开',
      wbCurrent: '当前',
      wbMembers: '{n} 个成员',
      wbEnabled: '{n} 个启用',
      wbCoverage: '已装 {have}/{total}',
      wbOriginTemplate: '来自模板「{title}」',
      wbOriginBlank: '空白新建',
      wbOriginImported: '导入',
      wbFollowTemplate: '跟随模板',
      wbAgentChanged: 'Agent 改过',
      wbYouChanged: '你改过',
      wbTemplateNewer: '模板有新版本',
      wbApplied: '已安装「{title}」并设为当前工作台',
      wbQueued: '已把「{title}」的成员交给安装队列，装好后再说',
      wbSwitched: '已切换到「{title}」',
      wbUndone: '已退回上一次状态',
      wbEditTitle: '编辑「{title}」',
      wbEditSub: '改动只写你自己的这一份；模板不会跟着变，随时可以撤销。',
      wbMemberEnable: '启用',
      wbMemberRequire: '必选',
      wbTitleField: '名称',
      wbSave: '保存',
      wbSaved: '已保存「{title}」',
      wbExportDone: '已导出 JSON',
      wbExportHint: '把下面这段 JSON 存成文件即可备份或分享。',
      wbImportTitle: '导入工作台',
      wbImportSub: '粘贴一份 vyra.workbench/1 JSON。凭据类字段会被剥离，不会存下来。',
      wbImportDo: '导入',
      wbImportBad: '这份 JSON 不是有效的工作台：{reason}',
      wbImportStripped: '已剥离 {n} 个凭据字段：{fields}',
      wbImported: '已导入「{title}」',
      wbDeleteArmed: '再按一次「删除」确认：删掉的是你这份定义，模板还在，随时可以重装。',
      wbDeleted: '已删除「{title}」',
      wbUndoHint: '撤销会回到上一次写入前的状态，成员会按那次定义重新应用。',
      wbUndoPending: '刚改过「{title}」',
      wbFailed: '工作台操作失败：{reason}',
      wbServiceMissing: '工作台服务未安装。现在只能看模板并一键装齐；自定义、切换与 Agent 代改需要「工作台服务」。',
      wbServiceRefused: '工作台服务在运行，但拒绝了这次请求：{reason}。这通常是页面的来源与服务不匹配（例如桌面端用 dsh-app:// 打开）；把这条消息发给维护者即可。',
      wbRefusedShort: '被工作台网关拒绝',
      wbServiceInstall: '装上',
      wbServiceInstalling: '正在安装…',
      wbServiceReady: '工作台服务已就绪',
      wbServiceInstallFailed: '安装工作台服务失败：{reason}',
      wbServiceSilent: '装上了，但服务没有响应（{reason}）。请重启客户端后再试。',
      wbLoading: '正在读取工作台…',
      wbRefresh: '重新读取',
      searchInstalled: '搜索已安装插件',
      installedSummary: '{total} 个已安装 · {enabled} 启用 · {disabled} 停用',
      installedEmptyTitle: '没有可显示的插件',
      installedEmptyBody: '手动安装或其他市场安装的插件会出现在这里。',
      installedProfileTitle: '已安装插件',
      installedBundledTitle: 'DSH 内置插件',
      tagEnabled: '已启用',
      tagOfficial: '客户端自带',
      tagOptional: '可选',
      tagReadOnly: '只读',
      tagMissing: '文件缺失',
      tagError: '读取失败',
      installedDetailTitle: '插件详情',
      detailReadmeLoading: '正在读取本地 README…',
      detailReadmeFailed: 'README 读取失败，仅显示包信息。',
      installedRows: '组件行',
      installedOverrides: '覆盖项',
      installedSource: '安装来源',
      installedAvailability: '文件位置',
      confirmUninstallInstalled: '卸载这个插件？',
      confirmUninstallInstalledBody: '它提供的功能会消失，已装文件会被移除。',
      actionFailed: '操作失败：{reason}',
      restartNeeded: '需要重启客户端生效',
      restartNow: '立即重启',
      restarting: '正在重启…',
      restartFailed: '重启请求没有送达，请手动退出并重新打开 DSH。',
      restartManualHint: '请退出 DSH 后重新打开，改动才会生效。',
      done: '完成 {ok} 项',
      failed: '失败 {n} 项',
      needRestart: '{n} 项需要重启客户端才生效',
      needBuilds: '{n} 项需要先允许构建脚本，请到「已安装」页安装',
      failedTag: '失败',
      failureHint: '失败原因在卡片的「失败」标签上，悬停可看，点击可复制',
      copyError: '复制错误',
      copied: '已复制',
      clearError: '忽略',
      sourcesTitle: '市场源',
      builtinSources: '内置聚合源',
      recommendedSources: '推荐源',
      builtinBadge: '内置',
      builtinTrust: '内置源同样是第三方内容，安装前请确认来源可信。',
      dshSoDesc: '32,000+ 条，带 star、npm 下载量、安全扫描与验证等级。',
      dshmarketDesc: 'dshmarket.com 的精选目录，6,000+ 条可安装插件。',
      dshOpenDesc: '开放插件市场，1,340 个社区插件，format-1 索引。',
      dshGoDesc: 'DSH Go 市场，41 个精选插件，带缓存 worker。',
      addRecommended: '添加',
      manageSources: '管理市场源…',
      addSource: '添加',
      copySource: '复制地址',
      sourcePlaceholder: 'https://example.com/index.json',
      remove: '移除',
      sourceBody: '与「设置 → 插件 → 索引源」是同一份配置，两处看到的一样。',
      sourceTrust: '索引是第三方内容：标题、图标与安装来源都由索引自己声明，客户端只校验格式。只添加你信任的源。',
      noSources: '还没有配置市场源',
      version: '版本',
      author: '作者',
      published: '发布',
      total: '共 {n} 个插件',
    }

    const EN = {
      title: 'Plugin market',
      eyebrow: 'DSH PLUGIN MARKET',
      subtitle: 'Discover, install and update DeepSeek Harness plugins.',
      summary: '{total} plugins · {installed} installed · {updates} update(s)',
      emptyTitle: 'No plugins in this source yet',
      emptyBody: 'Switch to another market source, or add an index under Manage sources.',
      noMatchTitle: 'No matching plugins',
      noMatchBody: 'Try a shorter query, or clear the category filter.',
      loadingTitle: 'Loading the market',
      loadingBody: 'The first visit to dsh.so or the community catalog downloads a larger index.',
      search: 'Search plugins',
      refresh: 'Refresh',
      loading: 'Loading…',
      retry: 'Retry',
      more: 'Show more',
      empty: 'This market lists no plugins.',
      noMatch: 'No matching plugin.',
      loadFailed: 'Could not read the market.',
      sourceFailed: 'Could not read the market sources.',
      all: 'All',
      updateAll: 'Update all ({n})',
      onlyInstalled: 'Installed in market',
      onlyNotInstalled: 'Not installed',
      onlyUpdatable: 'Updatable only',
      sortBy: 'Sort',
      category: 'Category',
      allCategories: 'All categories',
      sortIndex: 'Default',
      sortPublished: 'Publish date',
      sortRelevance: 'Best match',
      translate: 'Translate',
      translating: 'Translating',
      translateHint: 'Translate the English descriptions on this page to Chinese (results are cached)',
      translateFailed: 'Translation failed (engine unavailable)',
      switchDirection: 'Switch to {dir}',
      ascending: 'descending',
      descending: 'ascending',
      install: 'Install',
      update: 'Update',
      uninstall: 'Uninstall',
      enable: 'Enable',
      disable: 'Disable',
      open: 'Details',
      tagInstalled: 'Installed',
      tagUpdate: 'Update available',
      tagProvided: 'Provided by the client',
      tagDisabled: 'Disabled',
      tagIncompatible: 'Incompatible version',
      tagPrerelease: 'Prerelease',
      selected: '{n} selected',
      selectPage: 'Select page',
      clear: 'Clear',
      bulkMode: 'Select',
      bulkModeExit: 'Done',
      selectAllInstalled: 'Select all',
      clearSelection: 'Clear selection',
      bulkApply: 'Install / update {n}',
      bulkUninstall: 'Uninstall {n}',
      bulkEnable: 'Enable {n}',
      bulkDisable: 'Disable {n}',
      confirmInstall: 'Install or update {n} plugins',
      confirmInstallBody: 'They install from the sources listed below and are enabled once installed.',
      confirmUninstall: 'Uninstall {n} plugins',
      confirmUninstallBody: 'What they provide goes away and their installed files are removed.',
      cancel: 'Cancel',
      cancelRun: 'Cancel',
      canceling: 'Cancelling…',
      canceled: 'Cancelled — {n} not run',
      ok: 'Confirm',
      actInstall: 'Installing',
      actUpdate: 'Updating',
      actUninstall: 'Uninstalling',
      actEnable: 'Enabling',
      actDisable: 'Disabling',
      progress: '{action} {done}/{total}',
      elapsed: '{n}s',
      queue: '{n} more queued',
      queueShow: 'Show queue',
      queueHide: 'Hide queue',
      removeQueued: 'Remove from queue',
      selectedMore: '{n} selected',
      showMore: 'Expand',
      showLess: 'Collapse',
      agentTitle: 'Drive the market from an Agent session',
      agentLead: 'Ask in any Agent session — search, install, update, uninstall — and the Agent uses the Host\'s plugin_manager tool; the vyra-market CLI covers cross-source search, versions and downloads. Press a use case to copy its prompt.',
      agentCopy: 'Copy',
      agentCopied: 'Copied — paste it into a session',
      agentCopyFailed: 'Copy failed; select the line by hand',
      phase_starting: 'Preparing',
      phase_installing: 'Installing',
      phase_cancelling: 'Cancelling',
      phase_applying: 'Applying',
      phase_checking: 'Checking update',
      phase_removing: 'Removing old version',
      phase_restoring: 'Restoring old version',
      cancelTooLate: 'Already applying; this install can no longer be stopped',
      cancelUnsupported: 'This Host cannot abort an install; the rest of the queue was stopped',
      logShow: 'Show log',
      logHide: 'Hide log',
      logEmpty: 'No log output yet',
      toastTitle: 'Plugin install finished',
      toastBody: '{ok} done · {failed} failed · {restart} need a restart',
      toastOpen: 'View',
      toastClose: 'Close',
      settingsVisibility: 'Show in',
      showSidebar: 'Sidebar',
      showPluginsTab: 'Plugins page',
      settingsNote: 'Settings no longer hosts the market; the entry lives in the Plugins page tab and the sidebar, and these switches only control those two places.',
      networkRegion: 'Network line',
      regionAuto: 'Auto',
      regionDomestic: 'Domestic',
      regionOverseas: 'Overseas',
      regionCurrent: 'Current: {region}',
      regionProbing: 'Probing…',
      redetect: 'Probe again',
      regionHint: 'Auto picks by latency. Switching swaps the Veyra index edition: domestic installs from GitCode, overseas from GitHub.',
      crossSource: 'Search all',
      aggregateNote: 'All sources: first {n} per source',
      aggregateStreaming: 'Collecting results from sources ({done}/{total})…',
      sourceFailures: '{n} source(s) failed',
      switchToDomestic: 'Switch to domestic',
      switchToOverseas: 'Switch to overseas',
      viewMarket: 'Market',
      viewWorkbench: 'Workbench',
      viewInstalled: 'Installed',
      wbShelfTitle: 'Workbench templates',
      wbShelfLead: 'One workbench per job: installed once, and its entrances, actions and Agent skills come with it. Once installed it is yours — edit it, switch it, or have an Agent edit it.',
      wbShelfEmpty: 'No workbench templates in the index yet.',
      wbMineTitle: 'My workbenches',
      wbMineEmpty: 'You have no workbench yet. Install one from the templates above.',
      wbPlanInstall: 'View install plan',
      wbPlanSwitch: 'View switch plan',
      wbInstallTitle: 'Install "{title}"',
      wbInstallSub: 'Once installed this workbench is yours; later edits are never overwritten by the template.',
      wbSwitchTitle: 'Switch to "{title}"',
      wbSwitchSub: 'Switching only disables the members the current workbench alone lists. Nothing is uninstalled, so switching back downloads nothing.',
      wbKpiDownload: 'To download',
      wbKpiHave: 'Already installed (skipped)',
      wbKpiEnable: 'Enabled on apply',
      wbKpiRestart: 'Need a restart (all, without HMR)',
      wbPlanDownload: 'Enable after download',
      wbPlanSkip: 'Not on this platform',
      wbPlatformUnknown: 'Platform unknown',
      wbPlanDeferred: 'Platform unknown — not installed yet',
      wbPlanDeferredNote: '{n} member(s) are limited to certain platforms, but this page cannot read which one it is on: {names}. They are held back until it can.',
      wbKpiDeferred: 'Waiting on the platform',
      wbPlanHaveOff: 'Installed · will disable',
      wbPlanHaveOn: 'Installed · enabled',
      wbPlanWillEnable: 'Installed · will enable',
      wbPlanEnableHead: 'Enabled after switching',
      wbPlanDisableHead: 'Disabled after switching (from "{title}")',
      wbPlanMissing: 'This member is not in the index; installing it will fail',
      wbPlanBlocked: '{n} required member(s) are not in the index; this cannot install',
      wbPlanDisableNote: 'Switching disables {n} member(s): {names}. Their files stay, so switching back downloads nothing.',
      wbPlanIsActive: 'This is already the active workbench',
      wbApply: 'Install this workbench',
      wbSwitch: 'Switch',
      // Wired in stage B, where the editor, undo and import/export land.
      wbUndo: 'Undo',
      wbDeleteTitle: 'Delete the definition of "{title}"',
      wbDeleteSub: 'Removes this workbench\'s members and enabled set. No plugin is uninstalled.',
      wbEdit: 'Edit',
      wbNewBlank: 'New blank',
      wbImport: 'Import JSON',
      wbExport: 'Export',
      wbDelete: 'Delete',
      wbOpenInPanel: 'Open "{title}" in the left panel',
      wbOpenHint: 'Open it in the left panel',
      wbCurrent: 'Current',
      wbMembers: '{n} members',
      wbEnabled: '{n} enabled',
      wbCoverage: '{have}/{total} installed',
      wbOriginTemplate: 'From template "{title}"',
      wbOriginBlank: 'Blank',
      wbOriginImported: 'Imported',
      wbFollowTemplate: 'Following the template',
      wbAgentChanged: 'Changed by an Agent',
      wbYouChanged: 'Changed by you',
      wbTemplateNewer: 'The template has a newer version',
      wbApplied: 'Installed "{title}" and made it active',
      wbQueued: 'Sent the members of "{title}" to the install queue',
      wbSwitched: 'Switched to "{title}"',
      wbUndone: 'Went back one step',
      wbEditTitle: 'Edit "{title}"',
      wbEditSub: 'Changes go to your own copy; the template never changes, and you can undo any time.',
      wbMemberEnable: 'Enabled',
      wbMemberRequire: 'Required',
      wbTitleField: 'Name',
      wbSave: 'Save',
      wbSaved: 'Saved "{title}"',
      wbExportDone: 'Exported JSON',
      wbExportHint: 'Save this JSON to a file to back it up or share it.',
      wbImportTitle: 'Import a workbench',
      wbImportSub: 'Paste a vyra.workbench/1 JSON. Credential fields are stripped and never stored.',
      wbImportDo: 'Import',
      wbImportBad: 'That JSON is not a valid workbench: {reason}',
      wbImportStripped: 'Stripped {n} credential field(s): {fields}',
      wbImported: 'Imported "{title}"',
      wbDeleteArmed: 'Press Delete again to confirm: this removes your copy; the template stays and can be reinstalled.',
      wbDeleted: 'Deleted "{title}"',
      wbUndoHint: 'Undo returns to the state before the last write, and reapplies the members from it.',
      wbUndoPending: 'Just changed "{title}"',
      wbFailed: 'Workbench action failed: {reason}',
      wbServiceMissing: 'The workbench service is not installed. For now you can browse templates and install one in a single step; customising, switching and Agent edits need it.',
      wbServiceRefused: 'The workbench service is running but refused this request: {reason}. That usually means the page origin does not match the service (for example the desktop client page served at dsh-app://); report this message.',
      wbRefusedShort: 'refused by the workbench fence',
      wbServiceInstall: 'Install it',
      wbServiceInstalling: 'Installing…',
      wbServiceReady: 'The workbench service is ready',
      wbServiceInstallFailed: 'Installing the workbench service failed: {reason}',
      wbServiceSilent: 'Installed, but the service is not answering ({reason}). Restart the client and try again.',
      wbLoading: 'Reading workbenches…',
      wbRefresh: 'Read again',
      searchInstalled: 'Search installed plugins',
      installedSummary: '{total} installed · {enabled} enabled · {disabled} disabled',
      installedEmptyTitle: 'Nothing to show',
      installedEmptyBody: 'Plugins installed by hand or from another market appear here.',
      installedProfileTitle: 'Installed plugins',
      installedBundledTitle: 'Bundled with DSH',
      tagEnabled: 'Enabled',
      tagOfficial: 'Bundled',
      tagOptional: 'Optional',
      tagReadOnly: 'Read only',
      tagMissing: 'Files missing',
      tagError: 'Unreadable',
      installedDetailTitle: 'Plugin details',
      detailReadmeLoading: 'Loading the local README…',
      detailReadmeFailed: 'Could not read the README; showing package facts.',
      installedRows: 'Rows',
      installedOverrides: 'Overrides',
      installedSource: 'Install source',
      installedAvailability: 'Files',
      confirmUninstallInstalled: 'Uninstall this plugin?',
      confirmUninstallInstalledBody: 'What it provides goes away and its installed files are removed.',
      actionFailed: 'Action failed: {reason}',
      restartNeeded: 'Restart the client to apply',
      restartNow: 'Restart now',
      restarting: 'Restarting…',
      restartFailed: 'The restart request did not reach the shell. Quit DSH and open it again.',
      restartManualHint: 'Quit DSH and open it again to apply the change.',
      done: '{ok} done',
      failed: '{n} failed',
      needRestart: '{n} need a client restart to take effect',
      needBuilds: '{n} need their build scripts allowed first — install them from the Installed tab',
      failedTag: 'Failed',
      failureHint: 'The reason is on each card\'s Failed tag — hover to read it, click to copy',
      copyError: 'Copy error',
      copied: 'Copied',
      clearError: 'Dismiss',
      sourcesTitle: 'Market sources',
      builtinSources: 'Built-in aggregators',
      recommendedSources: 'Recommended',
      builtinBadge: 'Built-in',
      builtinTrust: 'Built-in sources are still third-party content; verify before installing.',
      dshSoDesc: '32,000+ artifacts with stars, npm downloads, security scans and verification levels.',
      dshmarketDesc: 'The curated dshmarket.com directory: 6,000+ installable plugins.',
      dshOpenDesc: 'DSH Open Market: 1,340 community plugins as a format-1 index.',
      dshGoDesc: 'DSH Go Market: 41 curated plugins behind a cached worker.',
      addRecommended: 'Add',
      manageSources: 'Manage sources…',
      addSource: 'Add',
      copySource: 'Copy URL',
      sourcePlaceholder: 'https://example.com/index.json',
      remove: 'Remove',
      sourceBody: 'The same list Settings -> Plugins -> Index sources edits; both show the same thing.',
      sourceTrust: 'An index is third-party content: it declares its own titles, icons and install sources, and the client checks only the format. Add sources you trust.',
      noSources: 'No market source is configured',
      version: 'Version',
      author: 'Author',
      published: 'Published',
      total: '{n} plugins',
    }

    // ---------------------------------------------------------------------------
    // Icons
    // ---------------------------------------------------------------------------

    const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' }

    function icon(size, children) {
      return h('svg', { viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true', ...stroke }, children)
    }

    const SearchIcon = ({ size = 15 }) => icon(size, [
      h('circle', { key: 'a', cx: 11, cy: 11, r: 7 }),
      h('path', { key: 'b', d: 'M20 20l-3.5-3.5' }),
    ])
    const ChevronIcon = ({ size = 12 }) => icon(size, h('path', { d: 'M6 9l6 6 6-6' }))
    const TrashIcon = ({ size = 14 }) => icon(size, [
      h('path', { key: 'a', d: 'M4 7h16' }),
      h('path', { key: 'b', d: 'M10 7V5h4v2' }),
      h('path', { key: 'c', d: 'M6 7l1 13h10l1-13' }),
    ])
    const CopyIcon = ({ size = 14 }) => icon(size, [
      h('rect', { key: 'a', x: 9, y: 9, width: 11, height: 11, rx: 2 }),
      h('path', { key: 'b', d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' }),
    ])
    const DragIcon = ({ size = 14 }) => icon(size, [
      h('circle', { key: 'a', cx: 9, cy: 6, r: 1 }),
      h('circle', { key: 'b', cx: 15, cy: 6, r: 1 }),
      h('circle', { key: 'c', cx: 9, cy: 12, r: 1 }),
      h('circle', { key: 'd', cx: 15, cy: 12, r: 1 }),
      h('circle', { key: 'e', cx: 9, cy: 18, r: 1 }),
      h('circle', { key: 'f', cx: 15, cy: 18, r: 1 }),
    ])
    const SlidersIcon = ({ size = 14 }) => icon(size, [
      h('path', { key: 'a', d: 'M4 8h9' }),
      h('path', { key: 'b', d: 'M19 8h1' }),
      h('path', { key: 'c', d: 'M4 16h4' }),
      h('path', { key: 'd', d: 'M14 16h6' }),
      h('circle', { key: 'e', cx: 16, cy: 8, r: 2 }),
      h('circle', { key: 'f', cx: 11, cy: 16, r: 2 }),
    ])
    const RefreshIcon = ({ size = 15 }) => icon(size, [
      h('path', { key: 'a', d: 'M20 11a8 8 0 1 0-2.34 6.34' }),
      h('path', { key: 'b', d: 'M20 5v6h-6' }),
    ])
    const BoxIcon = ({ size = 20 }) => icon(size, [
      h('path', { key: 'a', d: 'M21 16V8a2 2 0 0 0-1-1.7l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.7l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z' }),
      h('path', { key: 'b', d: 'M3.3 7L12 12l8.7-5' }),
      h('path', { key: 'c', d: 'M12 22V12' }),
    ])
    /** The sidebar row's mark: a storefront awning over a package. */
    const MarketIcon = ({ size = 16 }) => icon(size, [
      h('path', { key: 'a', d: 'M4 10h16l-1.2 9.2a2 2 0 0 1-2 1.8H7.2a2 2 0 0 1-2-1.8L4 10z' }),
      h('path', { key: 'b', d: 'M8 10V7a4 4 0 0 1 8 0v3' }),
      h('path', { key: 'c', d: 'M9.5 14.5h5' }),
    ])
    /** The mark of a workbench: a desk with its tool row. */
    const WorkbenchIcon = ({ size = 16 }) => icon(size, [
      h('rect', { key: 'a', x: 3.5, y: 3.5, width: 7, height: 7, rx: 2 }),
      h('rect', { key: 'b', x: 13.5, y: 3.5, width: 7, height: 7, rx: 2 }),
      h('rect', { key: 'c', x: 3.5, y: 13.5, width: 7, height: 7, rx: 2 }),
      h('rect', { key: 'd', x: 13.5, y: 13.5, width: 7, height: 7, rx: 2 }),
    ])
    const UserIcon = ({ size = 12 }) => icon(size, [
      h('circle', { key: 'a', cx: 12, cy: 9, r: 3.4 }),
      h('path', { key: 'b', d: 'M5.5 19c1.3-2.8 3.7-4.2 6.5-4.2s5.2 1.4 6.5 4.2' }),
    ])
    const RobotIcon = ({ size = 12 }) => icon(size, [
      h('rect', { key: 'a', x: 4, y: 7, width: 16, height: 11, rx: 3 }),
      h('path', { key: 'b', d: 'M12 3v4' }),
      h('path', { key: 'c', d: 'M9 12h.01M15 12h.01' }),
    ])
    const DownIcon = ({ size = 12 }) => icon(size, [
      h('path', { key: 'a', d: 'M12 4v12' }),
      h('path', { key: 'b', d: 'M7 12l5 5 5-5' }),
    ])
    // ---------------------------------------------------------------------------
    // Styles, expressed as DSH alias tokens so every theme repaints us
    // ---------------------------------------------------------------------------

    const BORDER = '1px solid var(--dsw-alias-border-l2)'

    const S = {
      root: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, gap: '10px', padding: '14px 16px 0' },
      toolbar: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
      host: { position: 'relative', display: 'flex' },
      sourceBtn: {
        display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '5px 10px', borderRadius: '8px',
        border: BORDER, background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)',
        font: 'inherit', fontSize: '12.5px', cursor: 'pointer', maxWidth: '260px',
      },
      ellipsis: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      searchWrap: { position: 'relative', flex: 1, minWidth: '180px', display: 'flex', alignItems: 'center' },
      searchIcon: { position: 'absolute', left: '9px', display: 'flex', color: 'var(--dsw-alias-label-tertiary)' },
      input: {
        width: '100%', height: '32px', padding: '0 10px 0 30px', borderRadius: '8px', font: 'inherit', fontSize: '12.5px',
        border: BORDER, background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)', outline: 'none',
      },
      plainInput: {
        flex: 1, minWidth: 0, height: '32px', padding: '0 10px', borderRadius: '8px', font: 'inherit', fontSize: '12.5px',
        border: BORDER, background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)', outline: 'none',
      },
      // The button tokens are the ones the client's own Button uses:
      // `brand-primary` is a colour for text and strokes, never a filled
      // surface, and `brand-text` is near-black — pairing them painted a dark
      // button whose label matched its own fill and could not be read.
      btn: (primary, disabled) => ({
        display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '6px 14px', borderRadius: '999px',
        font: 'inherit', fontSize: '12.5px', fontWeight: 500, flex: 'none', cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.5 : 1,
        border: `1px solid ${primary ? 'transparent' : 'var(--dsw-alias-border-l2)'}`,
        background: primary ? 'var(--dsw-alias-button-primary-fill)' : 'transparent',
        color: primary ? 'var(--dsw-alias-label-primary-foreground)' : 'var(--dsw-alias-label-primary)',
        transition: 'transform .16s, background-color .16s, opacity .16s',
      }),
      squareBtn: {
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '30px', height: '30px', padding: 0,
        borderRadius: '8px', border: BORDER, background: 'transparent', color: 'var(--dsw-alias-label-primary)',
        cursor: 'pointer', flex: 'none',
      },
      menu: (right) => ({
        position: 'absolute', top: 'calc(100% + 6px)', left: right ? 'auto' : 0, right: right ? 0 : 'auto', zIndex: 60,
        minWidth: '220px', padding: '4px', display: 'flex', flexDirection: 'column', borderRadius: '10px',
        border: BORDER, background: 'var(--dsw-alias-bg-layer-1)', boxShadow: '0 10px 28px rgba(0,0,0,.22)',
      }),
      menuItem: (active) => ({
        padding: '7px 10px', borderRadius: '7px', border: 0, background: 'transparent', font: 'inherit', fontSize: '12.5px',
        color: active ? 'var(--dsw-alias-state-business-primary)' : 'var(--dsw-alias-label-primary)',
        fontWeight: active ? 600 : 400, cursor: 'pointer', textAlign: 'left',
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
      }),
      menuSep: { height: '1px', background: 'var(--dsw-alias-border-l2)', margin: '4px 2px' },
      pills: { display: 'flex', gap: '6px', flexWrap: 'wrap' },
      // The client's own Pill marks its active member with the ghost-active
      // pair; a brand-primary border and text is for links, not selections.
      pill: (active) => ({
        padding: '3px 11px', borderRadius: '999px', font: 'inherit', fontSize: '12px', cursor: 'pointer',
        border: `1px solid ${active ? 'var(--dsw-alias-button-ghost-active-border)' : 'var(--dsw-alias-border-l2)'}`,
        background: active ? 'var(--dsw-alias-button-ghost-active-fill)' : 'var(--dsw-alias-bg-layer-2)',
        color: active ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)',
      }),
      scroll: { flex: 1, minHeight: 0, overflowY: 'auto' },
      grid: {
        display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(310px, 1fr))', gap: '10px',
        margin: 0, padding: 0, listStyle: 'none',
      },
      card: (picked) => ({
        display: 'flex', flexDirection: 'column', gap: '6px', padding: '11px 12px', borderRadius: '10px', minWidth: 0,
        border: `1px solid ${picked ? 'var(--dsw-alias-border-selected)' : 'var(--dsw-alias-border-l2)'}`,
        background: picked ? 'var(--dsw-alias-bg-multi-select)' : 'var(--dsw-alias-card-fill)',
        transition: 'box-shadow .15s, border-color .15s',
      }),
      cardTop: { display: 'flex', alignItems: 'center', gap: '9px', minWidth: 0 },
      artwork: {
        width: '34px', height: '34px', borderRadius: '8px', flex: 'none', overflow: 'hidden', display: 'flex',
        alignItems: 'center', justifyContent: 'center', background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-tertiary)',
      },
      img: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' },
      head: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '2px' },
      titleRow: { display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0, flexWrap: 'wrap' },
      titleTags: { display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center', marginLeft: 'auto' },
      titleActions: { display: 'flex', gap: '5px', flexWrap: 'wrap', alignItems: 'center' },
      date: { fontSize: '11px', color: 'var(--dsw-alias-label-tertiary)', flex: 'none' },
      name: { fontSize: '13.5px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 },
      mono: { fontFamily: 'ui-monospace, Consolas, monospace', fontSize: '11px', color: 'var(--dsw-alias-label-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      desc: {
        fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)', margin: 0,
        display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden',
      },
      tags: { display: 'flex', gap: '5px', flexWrap: 'wrap' },
      tag: (tone) => ({
        padding: '1px 8px', borderRadius: '999px', fontSize: '11px', lineHeight: '17px', flex: 'none',
        border: `1px solid ${tone === 'warn' ? 'var(--dsw-alias-state-warn-primary)' : tone === 'ok' ? 'var(--dsw-alias-state-success-primary)' : tone === 'error' ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-border-l2)'}`,
        color: tone === 'warn' ? 'var(--dsw-alias-state-warn-primary)' : tone === 'ok' ? 'var(--dsw-alias-state-success-primary)' : tone === 'error' ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-label-tertiary)',
        background: 'transparent',
      }),
      meta: { fontSize: '11px', color: 'var(--dsw-alias-label-tertiary)', margin: 0 },
      check: { width: '15px', height: '15px', flex: 'none', marginTop: '2px', cursor: 'pointer', accentColor: 'var(--dsw-alias-brand-primary)' },
      state: { padding: '28px 8px', textAlign: 'center', color: 'var(--dsw-alias-label-secondary)', fontSize: '13px' },
      error: { color: 'var(--dsw-alias-state-error-primary)' },
      bar: {
        display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', padding: '9px 12px', borderRadius: '10px',
        border: BORDER, background: 'var(--dsw-alias-bg-layer-2)', flex: 'none', fontSize: '12.5px',
        color: 'var(--dsw-alias-label-primary)',
      },
      bulkBar: { borderColor: 'var(--dsw-alias-border-selected)' },
      grow: { marginRight: 'auto' },
      spinner: {
        width: '13px', height: '13px', flex: 'none', borderRadius: '50%', border: '2px solid var(--dsw-alias-border-l2)',
        borderTopColor: 'var(--dsw-alias-brand-primary)', animation: 'vpm-spin .9s linear infinite',
      },
      progressTrack: { height: '4px', borderRadius: '999px', background: 'var(--dsw-alias-bg-layer-1)', overflow: 'hidden' },
      progressFill: { height: '100%', borderRadius: '999px', background: 'var(--dsw-alias-brand-primary)', transition: 'width .3s ease' },
      backdrop: {
        position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'rgba(15,23,42,.32)', backdropFilter: 'blur(8px)',
      },
      modal: {
        width: 'min(560px, calc(100vw - 48px))', maxHeight: 'calc(100vh - 96px)', overflowY: 'auto', display: 'flex',
        flexDirection: 'column', gap: '10px', padding: '20px 22px', borderRadius: '20px', border: '0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2))',
        background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)',
        boxShadow: '0 28px 90px rgba(15,23,42,.26)',
      },
      modalTitle: { fontSize: '16px', fontWeight: 650, letterSpacing: '-.01em', margin: 0 },
      modalBody: { fontSize: '12.5px', lineHeight: '19px', color: 'var(--dsw-alias-label-secondary)', margin: 0 },
      modalFooter: { display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '2px' },
      list: { display: 'flex', flexDirection: 'column', gap: '6px', margin: 0, padding: 0, listStyle: 'none' },
      row: {
        display: 'flex', alignItems: 'center', gap: '8px', padding: '9px 12px', borderRadius: '12px',
        border: '0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2))',
        background: 'var(--dsw-alias-bg-layer-2)', minWidth: 0,
      },
      rowMain: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '1px' },
      versionRow: { display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 10px', borderRadius: '8px', border: BORDER, background: 'var(--dsw-alias-bg-layer-2)', fontSize: '12.5px' },
      mdPara: { margin: '0 0 10px', fontSize: '12.5px', lineHeight: '1.7', color: 'var(--dsw-alias-label-primary)' },
      mdHead: { margin: '14px 0 8px', fontSize: '13.5px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
      mdLi: { marginLeft: '18px', marginBottom: '4px', fontSize: '12.5px', lineHeight: '1.7', color: 'var(--dsw-alias-label-primary)' },
      mdPre: { margin: '0 0 10px', padding: '10px 12px', borderRadius: '8px', background: 'var(--dsw-alias-bg-layer-2)', whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: 'ui-monospace, Consolas, monospace', fontSize: '12px', lineHeight: 1.6, color: 'var(--dsw-alias-label-primary)' },
      mdHr: { border: 0, borderTop: '1px solid var(--dsw-alias-border-l1)', margin: '14px 0' },
      mdImg: { display: 'block', maxWidth: 'min(260px, 100%)', height: 'auto', margin: '10px 0', borderRadius: '8px', border: '1px solid var(--dsw-alias-border-l1)' },
      shotBlock: { margin: '0 0 14px', padding: '10px 12px', borderRadius: '12px', border: BORDER, background: 'var(--dsw-alias-bg-layer-2)' },
      shotHead: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '8px', marginBottom: '8px' },
      shotStrip: { display: 'flex', gap: '8px', overflowX: 'auto', paddingBottom: '2px' },
      shotThumb: { flex: '0 0 auto', width: '148px', height: '94px', padding: 0, border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '8px', overflow: 'hidden', background: 'var(--dsw-alias-bg-layer-1)', cursor: 'zoom-in' },
      shotImg: { display: 'block', width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top left' },
      lightbox: { position: 'fixed', inset: 0, zIndex: 1200, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(8,12,20,.82)', backdropFilter: 'blur(6px)' },
      lightboxStage: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px', maxWidth: '88vw', maxHeight: '90vh' },
      lightboxImg: { display: 'block', maxWidth: '88vw', maxHeight: '80vh', objectFit: 'contain', borderRadius: '12px', boxShadow: '0 18px 60px rgba(0,0,0,.45)', background: 'var(--dsw-alias-bg-layer-1)' },
      lightboxCap: { fontSize: '12px', color: 'rgba(255,255,255,.86)', textAlign: 'center', maxWidth: '70vw' },
      lightboxBtn: { position: 'fixed', top: '50%', transform: 'translateY(-50%)', width: '42px', height: '42px', borderRadius: '50%', border: '1px solid rgba(255,255,255,.28)', background: 'rgba(15,23,42,.55)', color: '#fff', fontSize: '24px', lineHeight: 1, cursor: 'pointer' },
      lightboxClose: { position: 'fixed', top: '20px', right: '24px', width: '38px', height: '38px', borderRadius: '50%', border: '1px solid rgba(255,255,255,.28)', background: 'rgba(15,23,42,.55)', color: '#fff', fontSize: '20px', lineHeight: 1, cursor: 'pointer' },
    }

    const KEYFRAMES = 'vpm-keyframes'
    if (typeof document !== 'undefined' && document.querySelector(`style[data-${KEYFRAMES}]`) === null) {
      const tag = document.createElement('style')
      tag.dataset[KEYFRAMES.replace(/-(\w)/g, (_all, char) => char.toUpperCase())] = '1'
      tag.textContent = '@keyframes vpm-spin{to{transform:rotate(360deg)}}'
      document.head.appendChild(tag)
    }

    /**
     * Apple-like surface language for the list page. Static styling lives here
     * so hover, focus, media queries and reduced motion are possible at all;
     * only values React must compute (progress width, selected state) stay
     * inline. Every colour is a DSH alias token, so light and dark themes and
     * the user's own theme both repaint the page.
     */
    const APPLE_CSS = `
      .vpm-page{display:flex;flex-direction:column;height:100%;min-height:0;box-sizing:border-box;padding:22px 24px 0;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:var(--dsw-alias-label-primary)}
      .vpm-page *,.vpm-page *::before,.vpm-page *::after{box-sizing:border-box}
      .vpm-segment{display:inline-flex;align-items:center;gap:2px;padding:3px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);align-self:flex-start}
      .vpm-segment-item{height:28px;padding:0 14px;border:0;border-radius:999px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer;transition:background-color .16s,color .16s,box-shadow .16s}
      .vpm-segment-item:hover{color:var(--dsw-alias-label-primary)}
      .vpm-segment-item.on{background:var(--dsw-alias-settings-card-fill,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-primary);font-weight:650;box-shadow:0 1px 3px rgba(15,23,42,.10)}
      .vpm-segment.sm{padding:2px}
      .vpm-segment.sm .vpm-segment-item{height:26px;padding:0 10px;font-size:11.5px}
      .vpm-menu.scroll{max-height:320px;overflow-y:auto}
      .vpm-queue{display:flex;flex-direction:column;gap:5px;margin-top:4px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l2);max-height:180px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l3) transparent}
      .vpm-caret{display:inline-flex;align-items:center;justify-content:center;margin-left:2px;color:var(--dsw-alias-label-tertiary);transition:transform .18s}
      .vpm-caret.on{transform:rotate(180deg)}
      .vpm-bulk-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
      .vpm-summary-toggle{display:inline-flex;align-items:center;gap:4px;padding:0;border:0;background:transparent;color:inherit;font:inherit;font-weight:600;cursor:pointer;text-align:left}
      .vpm-summary-toggle:hover{color:var(--dsw-alias-state-business-primary)}
      .vpm-bulk-names{margin:0;flex-basis:100%;font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-tertiary);word-break:break-word}
      .vpm-agent{display:flex;flex-direction:column;gap:8px;margin-top:2px;padding:7px 11px;border-radius:13px;border:1px dashed var(--dsw-alias-border-l2);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 5%,transparent)}
      .vpm-agent-head{display:flex;align-items:center;gap:7px;width:100%;padding:0;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;font-weight:600;cursor:pointer;text-align:left}
      .vpm-agent-head:hover{color:var(--dsw-alias-label-primary)}
      .vpm-agent-mark{display:inline-flex;color:var(--dsw-alias-brand-primary)}
      .vpm-agent-title{flex:1;min-width:0}
      .vpm-agent-body{display:flex;flex-direction:column;gap:8px}
      .vpm-agent-lead{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
      .vpm-agent-uses{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:6px}
      .vpm-agent-use{display:flex;align-items:stretch;gap:4px;min-width:0;border-radius:10px;border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);overflow:hidden}
      .vpm-agent-use-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;padding:7px 9px;border:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;text-align:left;cursor:pointer}
      .vpm-agent-use-main:hover{background:var(--dsw-alias-bg-layer-2)}
      .vpm-agent-use-label{font-size:11px;font-weight:650;letter-spacing:.02em;color:var(--dsw-alias-state-business-primary)}
      .vpm-agent-use-prompt{font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-secondary);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
      .vpm-agent-copy{flex:none;align-self:center;margin-right:6px;padding:3px 8px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;cursor:pointer}
      .vpm-agent-copy:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
      .vpm-agent-status{margin:0;min-height:0;font-size:11px;line-height:15px;color:var(--dsw-alias-state-success-primary)}
      .vpm-agent-status:empty{display:none}
      .vpm-queue-item{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--dsw-alias-label-secondary);min-width:0}
      .vpm-queue-item .vpm-queue-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0}
      .vpm-queue-remove{width:22px;height:22px;padding:0;border:0;border-radius:50%;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:14px;line-height:22px;cursor:pointer;flex:none}
      .vpm-queue-remove:hover{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}
      .vpm-log{margin:8px 0 0;max-height:150px;overflow:auto;padding:9px 11px;border-radius:11px;background:var(--dsw-alias-bg-layer-1);font-family:ui-monospace,Consolas,monospace;font-size:11px;line-height:16px;white-space:pre-wrap;word-break:break-word;color:var(--dsw-alias-label-secondary)}
      .vpm-toast{position:fixed;right:22px;bottom:22px;z-index:2000;display:flex;flex-direction:column;gap:8px;pointer-events:none}
      .vpm-toast-card{pointer-events:auto;display:flex;align-items:center;gap:12px;min-width:280px;max-width:460px;padding:12px 14px;border-radius:16px;border:.5px solid var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l2));background:var(--dsw-alias-bg-layer-1);box-shadow:0 18px 50px rgba(15,23,42,.22);box-sizing:border-box;backdrop-filter:blur(18px) saturate(170%)}
      .vpm-toast-copy{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
      .vpm-toast-title{font-size:13px;line-height:18px;font-weight:650;color:var(--dsw-alias-label-primary);margin:0}
      .vpm-toast-body{font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-secondary);margin:0}
      .vpm-toast-hint{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);margin:0}
      .vpm-toast-actions{display:flex;align-items:center;gap:6px;flex:none}
      .vpm-settings{display:flex;align-items:center;gap:16px;flex-wrap:wrap;padding:8px 14px;border-radius:13px;border:.5px solid var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l2));background:var(--dsw-alias-bg-layer-1)}
      .vpm-switch{display:inline-flex;align-items:center;gap:8px;font-size:12px;color:var(--dsw-alias-label-secondary);cursor:pointer;user-select:none}
      .vpm-switch input{appearance:none;-webkit-appearance:none;width:38px;height:22px;margin:0;border-radius:999px;background:var(--dsw-alias-border-l3);position:relative;transition:background-color .18s;cursor:pointer;flex:none}
      .vpm-switch input::after{content:"";position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(15,23,42,.25);transition:transform .18s}
      .vpm-switch input:checked{background:var(--dsw-alias-brand-primary)}
      .vpm-switch input:checked::after{transform:translateX(16px)}
      .vpm-switch input:focus-visible{box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 32%,transparent)}
      @media (prefers-reduced-motion:reduce){.vpm-switch input,.vpm-switch input::after{transition:none}}
      @media (max-width:680px){.vpm-toast{left:14px;right:14px;bottom:14px}.vpm-toast-card{min-width:0;max-width:none}}
      .vpm-page-inner{display:flex;flex-direction:column;height:100%;min-height:0;gap:14px;width:100%;max-width:1160px;margin:0 auto}
      .vpm-hero{position:relative;flex:none;display:flex;align-items:flex-end;justify-content:space-between;gap:18px;padding:22px 24px;border-radius:24px;border:.5px solid var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l2));background:var(--dsw-alias-bg-layer-1);overflow:hidden}
      @supports (background:color-mix(in srgb,red 10%,blue)){.vpm-hero{background:linear-gradient(135deg,color-mix(in srgb,var(--dsw-alias-brand-primary) 9%,var(--dsw-alias-bg-layer-1)) 0%,var(--dsw-alias-bg-layer-1) 58%)}}
      .vpm-hero::after{content:"";position:absolute;right:-70px;top:-90px;width:260px;height:260px;border-radius:50%;background:radial-gradient(circle,color-mix(in srgb,var(--dsw-alias-brand-primary) 18%,transparent) 0%,transparent 68%);pointer-events:none}
      .vpm-hero-copy{position:relative;z-index:1;display:flex;flex-direction:column;gap:5px;min-width:0}
      .vpm-eyebrow{font-size:10.5px;font-weight:650;letter-spacing:.14em;text-transform:uppercase;color:var(--dsw-alias-label-tertiary)}
      .vpm-title{margin:0;font-size:26px;line-height:32px;font-weight:700;letter-spacing:-.03em;color:var(--dsw-alias-label-primary)}
      .vpm-subtitle{margin:0;font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-secondary)}
      .vpm-summary{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-top:4px;font-size:11.5px;color:var(--dsw-alias-label-tertiary)}
      .vpm-summary b{font-weight:650;color:var(--dsw-alias-label-secondary)}
      .vpm-summary .vpm-dot{width:3px;height:3px;border-radius:50%;background:var(--dsw-alias-border-l3);display:inline-block}
      .vpm-hero-actions{position:relative;z-index:1;display:flex;align-items:center;gap:9px;flex:1;max-width:520px;justify-content:flex-end}
      .vpm-search{position:relative;display:flex;align-items:center;flex:1;min-width:200px}
      .vpm-search .vpm-search-icon{position:absolute;left:13px;display:flex;color:var(--dsw-alias-label-tertiary);pointer-events:none}
      .vpm-search input{width:100%;height:40px;padding:0 14px 0 38px;border-radius:13px;border:1px solid transparent;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;outline:none;transition:border-color .18s,box-shadow .18s,background-color .18s}
      .vpm-search input::placeholder{color:var(--dsw-alias-label-tertiary)}
      .vpm-search input:focus{border-color:var(--dsw-alias-border-selected);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 16%,transparent);background:var(--dsw-alias-bg-layer-1)}
      .vpm-icon-btn{display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;padding:0;border-radius:13px;border:1px solid transparent;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);cursor:pointer;transition:transform .16s,background-color .16s}
      .vpm-icon-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-hover,var(--dsw-alias-bg-layer-1))}
      .vpm-icon-btn:active:not(:disabled){transform:scale(.94)}
      .vpm-icon-btn:disabled{opacity:.45;cursor:default}
      .vpm-toolbar{flex:none;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      .vpm-source-btn{display:inline-flex;align-items:center;gap:7px;height:32px;padding:0 13px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;font-weight:500;cursor:pointer;max-width:220px;transition:background-color .16s,transform .16s}
      .vpm-source-btn:hover{background:var(--dsw-alias-bg-layer-2)}
      .vpm-source-btn:active{transform:scale(.98)}
      .vpm-menu{position:absolute;top:calc(100% + 7px);left:0;z-index:60;min-width:230px;padding:5px;display:flex;flex-direction:column;border-radius:14px;border:.5px solid var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l2));background:var(--dsw-alias-bg-layer-1);box-shadow:0 18px 44px rgba(15,23,42,.18);backdrop-filter:blur(20px) saturate(170%)}
      .vpm-menu.right{left:auto;right:0}
      .vpm-menu-item{display:block;width:100%;padding:8px 11px;border:0;border-radius:9px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;text-align:left;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:background-color .12s}
      .vpm-menu-item:hover{background:var(--dsw-alias-bg-layer-2)}
      .vpm-menu-item.on{font-weight:650;color:var(--dsw-alias-state-business-primary)}
      .vpm-menu-sep{height:1px;margin:5px 3px;background:var(--dsw-alias-border-l2)}
      .vpm-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;flex:none;height:32px;padding:0 14px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;font-weight:500;cursor:pointer;transition:transform .16s,background-color .16s,opacity .16s}
      .vpm-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}
      .vpm-btn:active:not(:disabled){transform:scale(.97)}
      .vpm-btn:disabled{opacity:.45;cursor:default}
      .vpm-btn.primary{background:var(--dsw-alias-button-primary-fill);border-color:transparent;color:var(--dsw-alias-label-primary-foreground)}
      .vpm-btn.primary:hover:not(:disabled){filter:brightness(.96);background:var(--dsw-alias-button-primary-fill)}
      .vpm-btn.danger{background:var(--dsw-alias-state-error-primary);border-color:transparent;color:#fff}
      .vpm-btn.danger:hover:not(:disabled){filter:brightness(.95);background:var(--dsw-alias-state-error-primary)}
      .vpm-btn.small{height:26px;padding:0 11px;font-size:11.5px}
      .vpm-pills{flex:none;display:flex;gap:7px;flex-wrap:wrap;align-items:center}
      .vpm-pill{height:28px;padding:0 12px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer;transition:background-color .14s,color .14s,border-color .14s,transform .14s}
      .vpm-pill:hover{border-color:var(--dsw-alias-border-l3);color:var(--dsw-alias-label-primary)}
      .vpm-pill:active{transform:scale(.97)}
      .vpm-pill.on{background:var(--dsw-alias-label-primary);border-color:transparent;color:var(--dsw-alias-bg-layer-1);font-weight:600}
      .vpm-bar{flex:none;display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 13px;border-radius:13px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);font-size:12.5px;color:var(--dsw-alias-label-primary)}
      .vpm-bar.bulk{border-color:var(--dsw-alias-border-selected)}
      .vpm-bar.error{color:var(--dsw-alias-state-error-primary)}
      .vpm-scroll{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:2px 2px 20px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l3) transparent}
      .vpm-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px;margin:0;padding:0;list-style:none;align-items:start}
      .vpm-installed-section{display:flex;flex-direction:column;gap:10px}
      .vpm-installed-section + .vpm-installed-section{margin-top:24px;padding-top:18px;border-top:1px solid var(--dsw-alias-border-l2)}
      .vpm-section-title{display:flex;align-items:center;gap:8px;margin:0;font-size:13px;line-height:18px;font-weight:650;letter-spacing:-.01em;color:var(--dsw-alias-label-secondary)}
      .vpm-section-title .vpm-count{font-size:11px;line-height:16px;font-weight:500;color:var(--dsw-alias-label-tertiary)}
      .vpm-card{position:relative;display:flex;flex-direction:column;gap:10px;min-width:0;min-height:164px;align-self:start;padding:16px;border-radius:18px;border:.5px solid var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l2));background:var(--dsw-alias-settings-card-fill,var(--dsw-alias-bg-layer-1));cursor:pointer;transition:transform .18s cubic-bezier(.2,.8,.2,1),box-shadow .18s,border-color .18s,background-color .18s}
      .vpm-card:hover{transform:translateY(-2px);box-shadow:0 14px 34px rgba(15,23,42,.11);border-color:var(--dsw-alias-border-l3)}
      .vpm-card:active{transform:translateY(0) scale(.996)}
      .vpm-card:focus-within{box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 20%,transparent)}
      .vpm-card.picked{border-color:var(--dsw-alias-border-selected);background:var(--dsw-alias-bg-multi-select)}
      .vpm-card-top{display:flex;align-items:flex-start;gap:11px;min-width:0}
      .vpm-icon{flex:none;display:flex;align-items:center;justify-content:center;width:50px;height:50px;border-radius:14px;overflow:hidden;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-tertiary);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent)}
      .vpm-icon img{width:100%;height:100%;object-fit:cover;display:block}
      .vpm-icon-badge{width:100%;height:100%;display:flex;align-items:center;justify-content:center;font-size:20px;font-weight:700;line-height:1;color:#fff;letter-spacing:0}
      .vpm-card-head{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px;padding-top:1px}
      .vpm-card-title{font-size:15px;line-height:20px;font-weight:650;letter-spacing:-.015em;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .vpm-card-sub{font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .vpm-card-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end}
      .vpm-check{margin:1px 0 0;accent-color:var(--dsw-alias-brand-primary);cursor:pointer;flex:none}
      .vpm-desc{margin:0;font-size:12.5px;line-height:19px;color:var(--dsw-alias-label-secondary);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word}
      .vpm-card-footer{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-top:auto}
      .vpm-tag{padding:1px 9px;border-radius:999px;font-size:11px;line-height:17px;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-tertiary);background:transparent;flex:none}
      .vpm-tag.ok{border-color:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-state-success-primary)}
      .vpm-tag.warn{border-color:var(--dsw-alias-state-warn-primary);color:var(--dsw-alias-state-warn-primary)}
      .vpm-tag.error{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary);cursor:pointer;font:inherit}
      .vpm-tag.bad{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
      .vpm-metrics{margin-left:auto;display:flex;align-items:center;gap:9px;font-size:11.5px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}
      .vpm-metrics b{font-weight:650;color:var(--dsw-alias-label-secondary)}
      .vpm-meta{margin:0;font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-tertiary)}
      .vpm-state{padding:52px 16px;text-align:center;color:var(--dsw-alias-label-secondary);font-size:13px;display:flex;flex-direction:column;align-items:center;gap:10px}
      .vpm-state .vpm-state-mark{width:54px;height:54px;border-radius:18px;display:flex;align-items:center;justify-content:center;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-tertiary)}
      .vpm-state .vpm-state-title{font-size:15px;font-weight:650;color:var(--dsw-alias-label-primary);margin:0}
      .vpm-state .vpm-state-body{margin:0;max-width:360px;font-size:12.5px;line-height:19px;color:var(--dsw-alias-label-secondary)}
      .vpm-skeleton{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px;margin:0;padding:0;list-style:none}
      .vpm-skeleton-card{height:176px;border-radius:18px;border:.5px solid var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l2));background:linear-gradient(100deg,var(--dsw-alias-bg-layer-2) 30%,var(--dsw-alias-bg-layer-1) 50%,var(--dsw-alias-bg-layer-2) 70%);background-size:220% 100%;animation:vpm-shimmer 1.4s ease-in-out infinite;opacity:.9}
      .vpm-skeleton-card:nth-child(2){animation-delay:.08s}.vpm-skeleton-card:nth-child(3){animation-delay:.16s}
      .vpm-skeleton-card:nth-child(4){animation-delay:.24s}.vpm-skeleton-card:nth-child(5){animation-delay:.32s}.vpm-skeleton-card:nth-child(6){animation-delay:.4s}
      @keyframes vpm-shimmer{0%{background-position:100% 0}100%{background-position:-100% 0}}
      .vpm-skeleton-card,.vpm-card,.vpm-btn,.vpm-pill,.vpm-icon-btn{outline:none}
      .vpm-card:focus-visible,.vpm-btn:focus-visible,.vpm-pill:focus-visible,.vpm-icon-btn:focus-visible,.vpm-source-btn:focus-visible,.vpm-search input:focus-visible{box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 32%,transparent)}
      .vpm-spin{width:14px;height:14px;flex:none;border-radius:50%;border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-brand-primary);animation:vpm-spin .9s linear infinite}
      .vpm-progress{height:4px;border-radius:999px;background:var(--dsw-alias-bg-layer-1);overflow:hidden}
      .vpm-progress > span{display:block;height:100%;border-radius:999px;background:var(--dsw-alias-brand-primary);transition:width .3s ease}
      .vpm-ellipsis{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
      .vpm-grow{margin-right:auto}
      /* 工作台：the prototype's shelf / mine / plan, on the market's own tokens. */
      .vpm-wb{display:flex;flex-direction:column;gap:12px;min-height:0}
      .vpm-wb-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      .vpm-wb-home{display:flex;flex-direction:column;gap:16px}
      .vpm-wb-scroll{flex:1;min-height:220px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l3) transparent}
      .vpm-wb-lead{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
      .vpm-wb-shelf{display:flex;flex-direction:column;gap:12px}
      .vpm-wb-scene{display:flex;flex-direction:column;gap:8px}
      .vpm-wb-banner{display:flex;align-items:center;gap:9px;flex-wrap:wrap;padding:10px 13px;border-radius:13px;border:1px solid var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 9%,transparent);font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-primary)}
      .vpm-wb-banner-mark{display:inline-flex;color:var(--dsw-alias-state-warn-primary)}
      .vpm-wb-banner-text{flex:1;min-width:180px}
      .vpm-wb-entries{display:flex;flex-wrap:wrap;gap:5px}
      .vpm-wb-entry{padding:2px 9px;border-radius:999px;border:1px dashed var(--dsw-alias-border-l2);font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary);cursor:help}
      .vpm-wb-mine{display:flex;flex-direction:column;gap:8px;padding-top:12px;border-top:1px solid var(--dsw-alias-border-l2)}
      .vpm-wb-mine-card.current{border-color:var(--dsw-alias-border-selected)}
      .vpm-wb-current{padding:1px 9px;border-radius:999px;font-size:11px;line-height:17px;font-weight:650;color:var(--dsw-alias-label-primary-foreground);background:var(--dsw-alias-button-primary-fill);flex:none}
      .vpm-wb-prov{display:inline-flex;align-items:center;gap:5px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
      .vpm-wb-prov-mark{display:inline-flex;color:var(--dsw-alias-label-tertiary)}
      .vpm-wb-plan{display:flex;flex-direction:column;gap:12px}
      .vpm-wb-plan-head{display:flex;align-items:flex-start;justify-content:space-between;gap:14px}
      .vpm-wb-plan-title{margin:2px 0 0;font-size:19px;line-height:25px}
      .vpm-wb-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px}
      .vpm-wb-kpi{display:flex;flex-direction:column;gap:2px;padding:10px 12px;border-radius:14px;border:.5px solid var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l2));background:var(--dsw-alias-bg-layer-1)}
      .vpm-wb-kpi b{font-size:20px;line-height:24px;font-weight:700;letter-spacing:-.02em;color:var(--dsw-alias-label-primary)}
      .vpm-wb-kpi span{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary)}
      .vpm-wb-rows{display:flex;flex-direction:column;gap:5px}
      .vpm-wb-rows-head{margin:6px 0 2px;font-size:11px;line-height:16px;font-weight:650;letter-spacing:.04em;text-transform:uppercase;color:var(--dsw-alias-label-tertiary)}
      .vpm-wb-row{display:flex;align-items:center;gap:9px;padding:8px 11px;border-radius:12px;border:.5px solid var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l2));background:var(--dsw-alias-bg-layer-1);min-width:0}
      .vpm-wb-row.off{background:var(--dsw-alias-bg-layer-2)}
      .vpm-wb-row-name{flex:1;min-width:0;font-size:12.5px;font-weight:500;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .vpm-wb-row-pkg{font-family:ui-monospace,Consolas,monospace;font-size:11px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:40%}
      .vpm-wb-dot{width:7px;height:7px;border-radius:50%;flex:none;background:var(--dsw-alias-border-l3)}
      .vpm-wb-dot.on{background:var(--dsw-alias-state-success-primary)}
      .vpm-wb-plan-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      .vpm-wb-note{padding:9px 12px;border-radius:12px;border:1px solid var(--dsw-alias-border-l2);font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
      .vpm-wb-note.ok{border-color:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-state-success-primary)}
      .vpm-wb-note.warn{border-color:var(--dsw-alias-state-warn-primary);color:var(--dsw-alias-label-primary)}
      .vpm-wb-note.bad{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
      @media (max-width:900px){.vpm-hero{flex-direction:column;align-items:stretch;padding:20px}.vpm-hero-actions{max-width:none;justify-content:flex-start}.vpm-title{font-size:23px;line-height:29px}}
      @media (max-width:680px){.vpm-page{padding:14px 14px 0}.vpm-grid,.vpm-skeleton{grid-template-columns:minmax(0,1fr)}.vpm-toolbar{gap:6px}}
      @media (prefers-reduced-motion:reduce){.vpm-card,.vpm-btn,.vpm-pill,.vpm-icon-btn,.vpm-search input{transition:none}.vpm-card:hover{transform:none}.vpm-skeleton-card{animation:none}}
    `
    const APPLE_STYLE = 'vpm-apple'
    if (typeof document !== 'undefined' && document.querySelector(`style[data-${APPLE_STYLE}]`) === null) {
      const tag = document.createElement('style')
      tag.dataset[APPLE_STYLE.replace(/-(\w)/g, (_all, char) => char.toUpperCase())] = '1'
      tag.textContent = APPLE_CSS
      document.head.appendChild(tag)
    }

    // ---------------------------------------------------------------------------
    // Small pieces
    // ---------------------------------------------------------------------------

    /** Close a dropdown when a pointer lands outside its anchor. */
    function useMenu(open, close) {
      const ref = useRef(null)
      useEffect(() => {
        if (!open) return undefined
        const onDown = (event) => { if (ref.current !== null && !ref.current.contains(event.target)) close() }
        document.addEventListener('pointerdown', onDown)
        return () => { document.removeEventListener('pointerdown', onDown) }
      }, [open, close])
      return ref
    }

    /** A stable hue for a name, so its placeholder tile keeps the same colour. */
    function iconColor(seed) {
      let hash = 0
      for (const char of seed) hash = (hash * 31 + char.codePointAt(0)) % 360
      return `hsl(${hash} 58% 46%)`
    }

    /**
     * The platform a member's `when.platforms` is matched against.
     *
     * The page runs in the renderer, which has no `process.platform`; the
     * Host's own platform string reaches it through the boot payload the client
     * injects. When none is present the answer is `undefined`, which matches no
     * `when` at all — the plan then shows `platform-skip` for a member with a
     * platform rule rather than quietly installing one that does not belong
     * here. WSL is the shell's own flag, not a separate platform string.
     */
    function detectPlatform() {
      const boot = globalThis?.__DSH_BOOT__
      const platform = boot?.platform ?? boot?.system?.platform
      return typeof platform === 'string' && platform !== '' ? platform : undefined
    }

    /**
     * Expand a locale template: `{name}` placeholders replaced by `values`.
     *
     * The replacement text goes in as a function on purpose. `String#replace`
     * reads `$&`, `$'` and `` $` `` inside a *string* replacement as patterns,
     * and a page whose copy quotes a value with a dollar sign would splice the
     * rest of the string into the text.
     * @param {string} template - a dictionary string, e.g. `{n} members`.
     * @param {object} values - one value per placeholder name.
     */
    function fillTemplate(template, values) {
      return String(template ?? '').replace(/\{(\w+)\}/gu, (whole, name) => (
        Object.hasOwn(values ?? {}, name) ? String(values[name]) : whole
      ))
    }

    /** A card's artwork. A source without an icon (or whose icon fails to load)
     * gets a rounded tile carrying the title's first character over a colour
     * derived from the title, so entries are still told apart at a glance.
     */
    function Artwork({ src, title }) {
      const [failed, setFailed] = useState(null)
      // A load failure falls back to the glyph, not the tile: a source that
      // declares an icon but cannot serve it is usually a known-image URL
      // being blocked, and a colour tile would misrepresent it.
      if (src === failed) return h(BoxIcon, {})
      if (src === undefined || src === null || src === '') {
        const name = String(title ?? '').trim()
        const initial = Array.from(name)[0]
        if (initial === undefined) return h(BoxIcon, {})
        return h('span', { className: 'vpm-icon-badge', style: { background: iconColor(name) }, 'aria-hidden': 'true' }, initial.toUpperCase())
      }
      return h('img', {
        style: S.img, src, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer',
        onError: () => { setFailed(src) },
      })
    }

    /** Where a version installs from, as one short line. */
    function sourceLine(version) {
      const { source } = version
      if (source.type === 'npm') {
        return version.install?.spec === undefined ? 'npm' : version.install.spec
      }
      // Aggregators pin a tag rather than a commit, so there may be no SHA to
      // shorten; fall back to the repository URL.
      return `${source.url}${source.commit === '' || source.commit === undefined ? '' : `@${source.commit.slice(0, 8)}`}${source.path === undefined ? '' : ` ${source.path}`}`
    }

    /** Format a publish timestamp in the active language. */
    function formatDate(timestamp, lang) {
      try {
        return new Intl.DateTimeFormat(lang, { dateStyle: 'medium' }).format(new Date(timestamp * 1000))
      } catch {
        return ''
      }
    }

    /** The name a configured or built-in source carries in the picker. */
    function marketSourceLabel(source, text, lang) {
      if (source.url === ALL_SOURCES_SOURCE.url) return text(source.title)
      if (VEYRA_SOURCES.includes(source.url)) {
        const line = VEYRA_DOMESTIC.includes(source.url)
          ? (lang === 'zh' ? '国内' : 'CN')
          : (lang === 'zh' ? '海外' : 'Global')
        return `${lang === 'zh' ? 'Veyra 精选' : 'Veyra picks'} · ${line}`
      }
      if (source.url === DSHMARKET_CATALOG) return 'dshmarket.com'
      if (source.url === DSHOPEN_CATALOG) return lang === 'zh' ? '开放插件市场' : 'DSH Open Market'
      if (source.url === DSH_GO_CATALOG) return 'DSH Go Market'
      if (source.url === DSH_SO_SOURCE.url) return text(source.title)
      return source.title === undefined ? source.url : text(source.title)
    }

    /** A localized display string, accepting a plain string, a locale map, or nothing. */
    function localizedValue(value, lang) {
      if (typeof value === 'string') return value
      if (value === null || typeof value !== 'object') return ''
      const direct = value[lang] ?? value[lang === 'zh' ? 'zh-CN' : 'en'] ?? value.en
      if (typeof direct === 'string') return direct
      const first = Object.values(value).find((candidate) => typeof candidate === 'string')
      return typeof first === 'string' ? first : ''
    }

    /**
     * Expand a locale template: `{name}` placeholders replaced by `values`.
     *
     * This lives in the bundle, so the replacement text is passed as a
     * function: `String#replace` reads `$&`, `$'` and `` $` `` inside a string
     * replacement as patterns, and a translation that quotes a price or names
     * a template with a dollar sign would then splice the rest of the string
     * into the copy.
     * @param {string} template - a dictionary string, e.g. `{n} members`.
     * @param {object} values - one value per placeholder name.
     */
    function fillTemplate(template, values) {
      return String(template ?? '').replace(/\{(\w+)\}/gu, (whole, name) => (
        Object.hasOwn(values ?? {}, name) ? String(values[name]) : whole
      ))
    }

    /** The short name a person reads: no scope, no `dsh-` prefix. */
    function shortBundleName(name) {
      const text = String(name ?? '')
      const base = text.startsWith('@') ? text.slice(text.indexOf('/') + 1) : text
      return base.replace(/^dsh-/, '') || text
    }

    /** One bundle's display title, from its localized metadata or its name. */
    function bundleTitle(bundle, lang) {
      return localizedValue(bundle?.meta?.title, lang) || shortBundleName(bundle?.name)
    }

    /** One bundle's description, from localized metadata or the manifest. */
    function bundleDescription(bundle, lang) {
      return localizedValue(bundle?.meta?.description, lang) || String(bundle?.description ?? '')
    }

    /** A dialog closed by Escape, its backdrop, or its own close control. */
    function Modal({ title, children, footer, onClose }) {
      useEffect(() => {
        const onKey = (event) => { if (event.key === 'Escape') onClose() }
        document.addEventListener('keydown', onKey)
        return () => { document.removeEventListener('keydown', onKey) }
      }, [onClose])
      return h('div', {
        style: S.backdrop,
        onPointerDown: (event) => { if (event.target === event.currentTarget) onClose() },
      },
      h('div', { style: S.modal, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        h('h3', { style: S.modalTitle }, title),
        children,
        footer === undefined ? null : h('div', { style: S.modalFooter }, footer)))
    }

    /** The confirmation a bulk change runs behind, naming exactly what it will do. */
    function ConfirmDialog({ action, orders, lang, t, text, onCancel, onRun }) {
      const uninstall = action === 'uninstall'
      return h(Modal, {
        title: t(uninstall ? 'confirmUninstall' : 'confirmInstall', { n: orders.length }),
        onClose: onCancel,
        footer: [
          h('button', { key: 'cancel', style: S.btn(false, false), onClick: onCancel }, t('cancel')),
          h('button', { key: 'run', style: S.btn(true, false), onClick: onRun }, t('ok')),
        ],
      },
      h('p', { style: S.modalBody }, t(uninstall ? 'confirmUninstallBody' : 'confirmInstallBody')),
      h('ul', { style: S.list },
        orders.map(({ entry, version }) => h('li', { key: entry.name, style: S.row },
          h('div', { style: S.rowMain },
            h('span', { style: S.name }, entry.title === undefined ? entry.name : text(entry.title)),
            h('span', { style: S.mono },
              version === undefined ? entry.name : `${version.version} · ${sourceLine(version)}`))))))
    }

    /** Read and write the configured market sources. */
    function SourcesDialog({ sources, lang, t, text, saving, failure, regionMode, regionActive, regionProbing, onRegionMode, onRedetect, visibility, onVisibility, onAdd, onRemove, onReorder, onClose }) {
      const [draft, setDraft] = useState('')
      const [dragUrl, setDragUrl] = useState(null)
      const [copiedUrl, setCopiedUrl] = useState(null)
      const copyUrl = async (url) => {
        try {
          await navigator.clipboard.writeText(url)
          setCopiedUrl(url)
          setTimeout(() => { setCopiedUrl((current) => (current === url ? null : current)) }, 1600)
        } catch {
          /* No clipboard here; the URL is still visible to select by hand. */
        }
      }
      const dropOn = (targetUrl) => {
        const from = dragUrl
        setDragUrl(null)
        if (from === null || from === targetUrl) return
        const urls = sources.map((source) => source.url)
        const fromIndex = urls.indexOf(from)
        const toIndex = urls.indexOf(targetUrl)
        if (fromIndex === -1 || toIndex === -1) return
        urls.splice(toIndex, 0, urls.splice(fromIndex, 1)[0])
        onReorder(urls)
      }
      // Recommended host catalogs that the profile does not carry yet.
      const recommended = [
        { url: DSHMARKET_CATALOG, label: 'dshmarket.com', desc: t('dshmarketDesc') },
        { url: DSHOPEN_CATALOG, label: marketSourceLabel({ url: DSHOPEN_CATALOG }, text, lang), desc: t('dshOpenDesc') },
        { url: DSH_GO_CATALOG, label: 'DSH Go Market', desc: t('dshGoDesc') },
      ].filter((item) => !sources.some((source) => source.url === item.url))
      const submit = (event) => {
        event.preventDefault()
        const url = draft.trim()
        if (url === '' || saving) return
        setDraft('')
        onAdd(url)
      }
      return h(Modal, {
        title: t('sourcesTitle'), onClose,
        footer: h('button', { style: S.btn(false, false), onClick: onClose }, t('cancel')),
      },
      h('p', { style: S.modalBody }, t('sourceBody')),
      h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
        h('span', { style: { ...S.meta, fontWeight: 600, letterSpacing: '.06em', textTransform: 'uppercase' } }, t('builtinSources')),
        h('ul', { style: S.list },
          h('li', { key: 'dsh-so', style: S.row },
            h('div', { style: S.rowMain },
              h('span', { style: S.name }, text(DSH_SO_SOURCE.title)),
              h('span', { style: S.mono }, t('dshSoDesc'))),
            h('span', { style: S.tag('neutral') }, t('builtinBadge'))),
          recommended.map((item) => h('li', { key: item.url, style: S.row },
            h('div', { style: S.rowMain },
              h('span', { style: S.name }, item.label),
              h('span', { style: S.mono }, item.desc)),
            h('button', {
              style: S.btn(true, saving), disabled: saving,
              onClick: () => { onAdd(item.url) },
            }, t('addRecommended'))))),
        h('p', { style: { ...S.meta, margin: 0 } }, t('builtinTrust'))),
      // 网络线路：原来在设置页里，设置页入口移除后放到这里。
      regionMode === undefined ? null : h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
        h('span', { style: { ...S.meta, fontWeight: 600, letterSpacing: '.06em', textTransform: 'uppercase' } }, t('networkRegion')),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
          h('div', { style: S.pills, role: 'group', 'aria-label': t('networkRegion') },
            [
              { value: 'auto', label: t('regionAuto') },
              { value: 'domestic', label: t('regionDomestic') },
              { value: 'overseas', label: t('regionOverseas') },
            ].map((option) => h('button', {
              key: option.value, className: `vpm-segment-item${regionMode === option.value ? ' on' : ''}`,
              'aria-pressed': regionMode === option.value,
              onClick: () => { onRegionMode(option.value) },
            }, option.label))),
          h('button', {
            className: 'vpm-btn small', disabled: regionProbing,
            onClick: () => { onRedetect() },
          }, regionProbing ? t('regionProbing') : t('redetect')),
          h('span', { style: S.meta }, t('regionCurrent', { region: regionActive === 'domestic' ? t('regionDomestic') : t('regionOverseas') }))),
        h('span', { style: S.meta }, t('regionHint'))),
      visibility === undefined ? null : h('div', { style: { display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' } },
        h('span', { style: { ...S.meta, fontWeight: 600, letterSpacing: '.06em', textTransform: 'uppercase' } }, t('settingsVisibility')),
        h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '12.5px' } },
          h('input', { type: 'checkbox', checked: visibility.sidebar === true, onChange: (event) => { onVisibility('sidebar', event.target.checked) } }),
          h('span', null, t('showSidebar'))),
        h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '12.5px' } },
          h('input', { type: 'checkbox', checked: visibility.pluginsTab === true, onChange: (event) => { onVisibility('pluginsTab', event.target.checked) } }),
          h('span', null, t('showPluginsTab'))),
        h('span', { style: S.meta }, t('settingsNote'))),
      sources.length === 0 ? null : h('ul', { style: S.list },
        sources.map((source) => h('li', {
          key: source.url,
          style: {
            ...S.row,
            cursor: saving ? 'default' : 'grab',
            opacity: dragUrl === source.url ? 0.45 : 1,
          },
          draggable: !saving,
          onDragStart: (event) => {
            setDragUrl(source.url)
            // Firefox refuses to start a drag without data on the transfer.
            event.dataTransfer?.setData('text/plain', source.url)
            if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
          },
          onDragOver: (event) => { event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'move' },
          onDrop: (event) => { event.preventDefault(); dropOn(source.url) },
          onDragEnd: () => { setDragUrl(null) },
        },
          h('span', { style: { display: 'flex', color: 'var(--dsw-alias-label-tertiary)', flex: 'none' }, 'aria-hidden': 'true' }, h(DragIcon, {})),
          h('div', { style: S.rowMain },
            h('span', { style: S.name }, marketSourceLabel(source, text, lang)),
            h('span', { style: S.mono }, source.url),
            source.error === undefined ? null : h('span', { style: { ...S.mono, ...S.error } }, source.error)),
          h('button', {
            style: S.squareBtn, title: copiedUrl === source.url ? t('copied') : t('copySource'),
            'aria-label': `${copiedUrl === source.url ? t('copied') : t('copySource')} ${source.url}`,
            onClick: () => { void copyUrl(source.url) },
          }, h(CopyIcon, {})),
          h('button', {
            style: S.squareBtn, title: t('remove'), 'aria-label': `${t('remove')} ${source.url}`,
            disabled: saving, onClick: () => { onRemove(source.url) },
          }, h(TrashIcon, {}))))),
      h('form', { style: { display: 'flex', gap: '8px' }, onSubmit: submit },
        h('input', {
          style: S.plainInput, value: draft, spellCheck: false, disabled: saving,
          placeholder: t('sourcePlaceholder'), 'aria-label': t('sourcePlaceholder'),
          onChange: (event) => { setDraft(event.target.value) },
        }),
        h('button', {
          type: 'submit', style: S.btn(true, saving || draft.trim() === ''),
          disabled: saving || draft.trim() === '',
        }, t('addSource'))),
      failure === null ? null : h('p', { style: { ...S.modalBody, ...S.error }, role: 'alert' }, failure),
      h('p', { style: { ...S.bar, margin: 0, fontSize: '12px' } }, t('sourceTrust')))
    }

    /**
     * One entry, flattened: the title row carries artwork, name, state tags and the actions that
     * apply; the whole card opens this market's detail view. A failure this session left stays as
     * a tag whose tooltip holds the whole reason and whose press copies it.
     */
    function Card({ entry, bundle, lang, t, text, blocked = false, picked, failure, copied, stats, translation, onPick, onRun, onConfirm, onDetails, onCopyFailure, onClearFailure }) {
      const title = entry.title === undefined ? entry.name : text(entry.title)
      const state = entryState(entry, bundle?.version)
      const shown = presentedVersion(entry)
      const version = actionVersion(entry, bundle?.version)
      const date = shown === undefined || !shown.publishTimestamp ? '' : formatDate(shown.publishTimestamp, lang)
      const incompatible = state === 'available' && version === undefined
      const installed = state === 'installed' || state === 'updatable'
      const statistic = statsOfEntry(entry, stats)
      const metrics = statistic === null ? [] : [
        statistic.stars === undefined ? null : `★ ${compactCount(statistic.stars)}`,
        statistic.downloads === undefined ? null : `↓ ${compactCount(statistic.downloads)}${statistic.window === '30d' ? '/30d' : ''}`,
      ].filter(Boolean)
      const statsTitle = statistic === null ? undefined : [
        statistic.stars === undefined ? null : `${lang === 'zh' ? 'GitHub 仓库' : 'GitHub repository'} ${statistic.stars} stars`,
        statistic.downloads === undefined ? null : `${lang === 'zh' ? 'npm 下载' : 'npm downloads'} ${statistic.downloads}${statistic.start !== undefined && statistic.end !== undefined ? ` (${statistic.start} ~ ${statistic.end})` : statistic.window === '30d' ? (lang === 'zh' ? '（近 30 天）' : ' (last 30 days)') : ''}`,
        // dsh.so carries npm's weekly figure beside the total; the card shows
        // the total, the tooltip adds the week so a stale total reads in context.
        statistic.downloadsWeek === undefined ? null : `${lang === 'zh' ? '近一周 npm 下载' : 'npm downloads this week'} ${statistic.downloadsWeek}`,
        statistic.checkedAt === undefined ? null : `${lang === 'zh' ? '数据时间' : 'as of'} ${statistic.checkedAt.slice(0, 10)}`,
      ].filter(Boolean).join(' · ')

      const currentVersion = bundle?.version
      const nextVersion = state === 'updatable' ? updateTarget(entry, bundle?.version)?.version : undefined

      const actions = []
      if (version !== undefined) {
        const update = state === 'updatable'
        actions.push(h('button', {
          key: 'act', className: 'vpm-btn small primary', disabled: blocked,
          onClick: (event) => { event?.stopPropagation(); onRun([{ action: update ? 'update' : 'install', entry, version }]) },
        }, t(update ? 'update' : 'install')))
      }
      if (installed) {
        // The bulk plan already decides what may be removed and switched; a
        // card offers exactly the same actions, so the two never disagree about
        // a bundle the Host reports as unreadable or shipped.
        const removable = bundle !== undefined && bundle.removable !== false
        if (removable) {
          actions.push(h('button', {
            key: 'remove', className: 'vpm-btn small', disabled: blocked,
            onClick: (event) => { event?.stopPropagation(); onConfirm({ action: 'uninstall', orders: [{ action: 'uninstall', entry, bundle }] }) },
          }, t('uninstall')))
        }
        if (bundle !== undefined && bundle.readOnlyReason === undefined) {
          const disable = bundle.enabled
          actions.push(h('button', {
            key: 'toggle', className: 'vpm-btn small', disabled: blocked,
            onClick: (event) => { event?.stopPropagation(); onRun([{ action: disable ? 'disable' : 'enable', entry, bundle }]) },
          }, t(disable ? 'disable' : 'enable')))
        }
      }
      const tags = []
      if (entry.marketSourceLabel !== undefined) {
        const labels = entry.marketSourceLabels ?? [entry.marketSourceLabel]
        const shown = labels.length > 2
          ? `${labels.slice(0, 2).join(' / ')} +${labels.length - 2}`
          : labels.join(' / ')
        tags.push(h('span', { key: 'src', className: 'vpm-tag', title: labels.join('\n') }, shown))
      }
      if (failure !== undefined) {
        // Hover reads the whole reason; a press copies it; the × drops the tag
        // once it has been dealt with, so a card is not marked forever.
        tags.push(h('button', {
          key: 'f', type: 'button', title: failure, 'aria-label': `${t('failedTag')}: ${failure}`,
          className: 'vpm-tag error',
          onClick: (event) => { event?.stopPropagation(); void onCopyFailure(entry.name, failure) },
        }, copied === entry.name ? t('copied') : t('failedTag')))
        tags.push(h('button', {
          key: 'fc', type: 'button', title: t('clearError'), 'aria-label': t('clearError'),
          className: 'vpm-tag error',
          onClick: (event) => { event?.stopPropagation(); onClearFailure(entry.name) },
        }, '×'))
      }
      if (state === 'provided') tags.push(h('span', { key: 'p', className: 'vpm-tag' }, t('tagProvided')))
      if (state === 'updatable') tags.push(h('span', { key: 'u', className: 'vpm-tag warn' }, t('tagUpdate')))
      if (state === 'installed') tags.push(h('span', { key: 'i', className: 'vpm-tag ok' }, t(bundle !== undefined && bundle.enabled === false ? 'tagDisabled' : 'tagInstalled')))
      if (incompatible) tags.push(h('span', { key: 'x', className: 'vpm-tag warn' }, t('tagIncompatible')))
      if (shown !== undefined && prerelease(shown.version)) tags.push(h('span', { key: 'r', className: 'vpm-tag' }, t('tagPrerelease')))
      // dsh.so scores every artifact; one compact tag keeps the source's
      // security/verification signal without turning the card into a report.
      const quality = entry.marketExtra
      if (quality?.verificationShort || quality?.security) {
        const tone = quality.securityTone === 'green'
          ? ' ok'
          : quality.securityTone === 'amber' ? ' warn' : quality.securityTone === 'red' || quality.securityTone === 'darkred' ? ' bad' : ''
        tags.push(h('span', {
          key: 'q', className: `vpm-tag${tone}`,
          title: [quality.verification, quality.security, quality.trust?.replace(/^./, (char) => char.toUpperCase())].filter(Boolean).join(' · '),
        }, [quality.verificationShort, quality.security].filter(Boolean).join(' · ')))
      }

      // Static controls: the actions sit in the top-right rather than appearing on hover, so
      // nothing moves under the pointer and an action is never missed. A click elsewhere on the
      // card opens this market's detail view; the checkbox and buttons stop propagation.
      const open = onDetails === undefined ? undefined : () => { onDetails(entry) }
      const subtitle = [
        entry.author === undefined ? null : entry.author,
        shown === undefined ? null : `${t('version')} ${shown.version}`,
        date === '' ? null : date,
      ].filter(Boolean).join(' · ')
      const metricNodes = statistic === null ? null : h('div', { className: 'vpm-metrics', title: statsTitle },
        statistic.stars === undefined ? null : h('span', { key: 's' }, '★ ', h('b', null, compactCount(statistic.stars))),
        statistic.downloads === undefined ? null : h('span', { key: 'd' }, '↓ ', h('b', null, compactCount(statistic.downloads)), statistic.window === '30d' ? ' /30d' : ''))
      return h('li', {
        className: `vpm-card${picked ? ' picked' : ''}`,
        onClick: open,
      },
        h('div', { className: 'vpm-card-top' },
          h('input', {
            type: 'checkbox', className: 'vpm-check', checked: picked, disabled: false,
            'aria-label': title, onChange: onPick,
            onClick: (event) => { event?.stopPropagation() },
          }),
          h('span', { className: 'vpm-icon' }, h(Artwork, { src: entry.icon, title })),
          h('div', { className: 'vpm-card-head' },
            h('span', { className: 'vpm-card-title', title }, title),
            subtitle === '' ? null : h('span', { className: 'vpm-card-sub' }, subtitle)),
          actions.length === 0 ? null : h('div', {
            className: 'vpm-card-actions',
            onClick: (event) => { event?.stopPropagation() },
          }, actions)),
        entry.description === undefined ? null : h('p', { className: 'vpm-desc' }, translation ?? text(entry.description)),
        h('div', { className: 'vpm-card-footer' },
          tags.length === 0 ? null : h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } }, tags),
          metricNodes))
    }

    /** Resolve `owner/repo` from the entry's repository or homepage, for fetching its README. */
    function repoOfEntry(entry) {
      const repo = entry.repository
      const url = typeof repo === 'string' ? repo : (repo && repo.url) || entry.homepage || ''
      const m = String(url).match(/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/)
      return m ? m[1].replace(/\.git$/, '') : ''
    }

    /**
     * README candidates for one entry. Every entry this market installs carries
     * its directory in `versions[].source.path` (our own repository, also for
     * vendored third-party plugins), so that copy is read first — its README
     * holds the feature screenshots and the contact QR this market ships. The
     * upstream repository stays as the fallback when the mirror has no copy.
     */
    function readmeUrls(entry) {
      const source = (entry.versions ?? []).map((v) => v?.source).find((s) => s && typeof s.path === 'string' && s.path !== '')
      const dir = source ? String(source.path).replace(/^\/+|\/+$/g, '') : ''
      const raw = entry.repository
      const repoDir = raw && typeof raw === 'object' && typeof raw.directory === 'string'
        ? raw.directory.replace(/^\/+|\/+$/g, '')
        : ''
      const urls = []
      if (dir !== '') {
        urls.push(
          `https://cdn.jsdelivr.net/gh/lanxiake/dsh-vyra-plugins@master/${dir}/README.md`,
          `https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/${dir}/README.md`,
        )
      }
      const repo = repoOfEntry(entry)
      if (repo) {
        const paths = repoDir && repoDir !== '.' ? [`${repoDir}/README.md`, 'README.md'] : ['README.md']
        const bases = [
          (p) => `https://cdn.jsdelivr.net/gh/${repo}@HEAD/${p}`,
          (p) => `https://raw.githubusercontent.com/${repo}/HEAD/${p}`,
        ]
        urls.push(...bases.flatMap((make) => paths.map(make)))
      }
      return [...new Set(urls)]
    }

    /**
     * Market entry detail. Works before install: the card carries title, description,
     * author and repository, and the plugin's own README (repository.directory/README.md)
     * is fetched from GitHub — jsDelivr first (reachable in CN), then raw.githubusercontent.com.
     */
    /**
     * Turn the HTML image forms a README actually uses into Markdown, so the block renderer sees
     * them. `<picture>`/`<source>` carry the same image twice (dark and light variants); the
     * `<img>` inside is the one to draw. Raw HTML is otherwise not rendered.
     */
    function htmlImages(md) {
      return String(md ?? '')
        .replace(/<picture\b[^>]*>/gi, '')
        .replace(/<\/picture\s*>/gi, '')
        .replace(/<source\b[^>]*\/?>/gi, '')
        .replace(/<img\b([^>]*)>/gi, (_all, attrs) => {
          const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1] ?? ''
          const alt = /\balt\s*=\s*["']([^"']*)["']/i.exec(attrs)?.[1] ?? ''
          return src === '' ? '' : `\n![${alt}](${src})\n`
        })
    }

    /** Absolute URL for a README-relative asset; absolute and data: sources are left alone. */
    function resolveAsset(src, base) {
      if (/^(?:https?:|data:)/i.test(src)) return src
      try { return new URL(src, base).href } catch { return src }
    }

    /** The QQ group QR shipped in this plugin's own assets, for the market detail footer. */
    const QQ_GROUP_IMAGE = 'https://cdn.jsdelivr.net/gh/lanxiake/dsh-vyra-plugins@master/plugins/vyra-plugin-market/assets/qq-group.png'

    /** A standalone Markdown image line: `![alt](src "title")`. */
    const MD_IMAGE_LINE = /^\s*!\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)\s*$/

    /** Section headings whose images are the plugin's feature screenshots. */
    const SCREENSHOT_HEADING = /^(?:功能截图|截图|预览|screenshots?|feature\s+screenshots?|previews?)$/i

    /**
     * The line range of a README's feature-screenshot section, or null when the
     * document has no such heading. Fenced code is skipped so a sample heading
     * inside a code block never captures the rest of the README.
     * @returns {{ heading: number, end: number, level: number } | null}
     */
    function screenshotSectionRange(lines) {
      let inFence = false
      let start = -1
      let level = 0
      for (let i = 0; i < lines.length; i += 1) {
        if (/^\s*(?:```|~~~)/.test(lines[i])) { inFence = !inFence; continue }
        if (inFence) continue
        const m = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(lines[i])
        if (!m) continue
        const title = m[2].replace(/[*_`]/g, '').trim()
        if (start === -1) {
          if (SCREENSHOT_HEADING.test(title)) { start = i; level = m[1].length }
        } else if (m[1].length <= level) {
          return { heading: start, end: i, level }
        }
      }
      return start === -1 ? null : { heading: start, end: lines.length, level }
    }

    /** Whether a README image is a screenshot rather than a badge, logo or contact QR. */
    function isScreenshotCandidate(src) {
      const value = String(src ?? '')
      if (/qq-group|qrcode|qr-code|weixin|wechat/i.test(value)) return false
      if (/shields\.io|\/badge|badge\.|star-history|starchart|contrib\.rocks|visitor-badge/i.test(value)) return false
      return true
    }

    /**
     * Pull the plugin's feature screenshots out of a README in document order.
     * The `## 功能截图` / `## Screenshots` section is authoritative; when a README
     * has none, standalone images that are not QR codes or badges stand in.
     * Returns at most `max` items with each src passed through `resolve`.
     * @returns {{ src: string, alt: string }[]}
     */
    function screenshotImages(md, resolve = (src) => src, max = 5) {
      const lines = htmlImages(md).replace(/\r\n/g, '\n').split('\n')
      const range = screenshotSectionRange(lines)
      const from = range === null ? 0 : range.heading + 1
      const to = range === null ? lines.length : range.end
      const explicit = range !== null
      const out = []
      const seen = new Set()
      let inFence = false
      for (let i = from; i < to && out.length < max; i += 1) {
        if (/^\s*(?:```|~~~)/.test(lines[i])) { inFence = !inFence; continue }
        if (inFence) continue
        const m = MD_IMAGE_LINE.exec(lines[i])
        if (!m) continue
        const raw = m[2]
        if (seen.has(raw)) continue
        if (!isScreenshotCandidate(raw)) continue
        if (!explicit && /(?:^|\/)(?:logo|icon|avatar|banner|cover)\b/i.test(raw)) continue
        seen.add(raw)
        const src = resolve(raw)
        if (src === '') continue
        out.push({ src, alt: m[1] })
      }
      return out
    }

    /** A README with its feature-screenshot section removed: the dialog gallery shows those images instead. */
    function withoutScreenshotSection(md) {
      const text = String(md ?? '').replace(/\r\n/g, '\n')
      const lines = text.split('\n')
      const range = screenshotSectionRange(lines)
      if (range === null) return text
      const kept = [...lines.slice(0, range.heading), ...lines.slice(range.end)]
      return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n'
    }

    /**
     * URL of an image beside a bundle's detail document, served by the Host's
     * `api/plugin-manager/detail-file` route. Absolute http(s)/data/blob sources
     * pass through; unsupported schemes, protocol-relative and fragment
     * destinations return '' (the same policy as DSH's own detail dialog).
     */
    function detailImageUrl(bundleName, documentPath, src, base) {
      const value = String(src ?? '').trim()
      if (value === '') return ''
      if (/^(?:https?:|data:|blob:)/i.test(value)) return value
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(value)) return ''
      if (typeof bundleName !== 'string' || bundleName === '' || typeof documentPath !== 'string' || documentPath === '') return ''
      const query = new URLSearchParams({ bundle: bundleName, document: documentPath, path: value }).toString()
      const route = `api/plugin-manager/detail-file?${query}`
      const baseHref = base !== undefined && base !== null
        ? String(base)
        : (typeof document !== 'undefined' && typeof document.baseURI === 'string' && document.baseURI !== ''
          ? document.baseURI
          : (typeof location !== 'undefined' && typeof location.href === 'string' ? location.href : ''))
      if (baseHref === '') return route
      try { return new URL(route, baseHref).href } catch { return route }
    }

    /**
     * Feature screenshots inside a detail dialog: a thumbnail strip that opens
     * an enlarged lightbox with arrow-key paging. Renders nothing for an empty list.
     */
    function ScreenshotGallery({ shots, lang }) {
      const [active, setActive] = useState(null)
      const count = shots.length
      useEffect(() => {
        if (active === null) return undefined
        const onKey = (event) => {
          if (event.key === 'Escape') { event.stopImmediatePropagation?.(); setActive(null); return }
          if (event.key === 'ArrowLeft') setActive((current) => (current === null ? current : (current - 1 + count) % count))
          if (event.key === 'ArrowRight') setActive((current) => (current === null ? current : (current + 1) % count))
        }
        document.addEventListener('keydown', onKey)
        return () => { document.removeEventListener('keydown', onKey) }
      }, [active, count])
      if (count === 0) return null
      const current = active === null ? null : shots[Math.min(active, count - 1)]
      const step = (delta) => { setActive((now) => (now === null ? now : (now + delta + count) % count)) }
      return h('div', { style: S.shotBlock },
        h('div', { style: S.shotHead },
          h('span', { style: { fontWeight: 600, fontSize: '12.5px' } }, lang === 'zh' ? '功能截图' : 'Screenshots'),
          h('span', { style: S.meta }, lang === 'zh' ? `点击放大 · 共 ${count} 张` : `Click to enlarge · ${count} total`)),
        h('div', { style: S.shotStrip },
          shots.map((shot, index) => h('button', {
            key: `${index}-${shot.src}`,
            type: 'button',
            style: S.shotThumb,
            title: shot.alt || '',
            'aria-label': shot.alt || `${lang === 'zh' ? '功能截图' : 'Screenshot'} ${index + 1}`,
            onClick: () => { setActive(index) },
          }, h('img', {
            src: shot.src, alt: shot.alt, style: S.shotImg, loading: 'lazy', referrerPolicy: 'no-referrer',
          })))),
        current === null ? null : h('div', {
          style: S.lightbox,
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': lang === 'zh' ? '功能截图预览' : 'Screenshot preview',
          onClick: () => { setActive(null) },
        },
          h('button', {
            type: 'button', style: { ...S.lightboxBtn, left: '18px' }, 'aria-label': 'previous',
            onClick: (event) => { event.stopPropagation(); step(-1) },
          }, '‹'),
          h('div', { style: S.lightboxStage, onClick: (event) => { event.stopPropagation() } },
            h('img', { src: current.src, alt: current.alt, style: S.lightboxImg, referrerPolicy: 'no-referrer' }),
            h('div', { style: S.lightboxCap }, `${active + 1} / ${count}${current.alt ? ` · ${current.alt}` : ''}`)),
          count > 1 ? h('button', {
            type: 'button', style: { ...S.lightboxBtn, right: '18px' }, 'aria-label': 'next',
            onClick: (event) => { event.stopPropagation(); step(1) },
          }, '›') : null,
          h('button', {
            type: 'button', style: S.lightboxClose, 'aria-label': 'close',
            onClick: (event) => { event.stopPropagation(); setActive(null) },
          }, '×')))
    }

    /**
     * Render README Markdown as real blocks — headings, bullets, fenced code, images,
     * paragraphs — so the detail view reads like the client's own plugin pages rather than a
     * pasted blob. Inline markers the renderer cannot draw are stripped; images are drawn.
     */
    function renderMarkdown(md, key, resolve = (src) => src) {
      const blocks = []
      let code = null
      let para = null
      const flush = () => {
        if (para !== null) { blocks.push(...para.map((line, i) => h('p', { key: `${key}p${blocks.length}${i}`, style: S.mdPara }, line))); para = null }
      }
      for (const raw of htmlImages(md).replace(/\r\n/g, '\n').split('\n')) {
        const line = raw.trimEnd()
        if (/^\s*```/.test(line)) {
          flush()
          if (code === null) code = []
          else { blocks.push(h('pre', { key: `${key}c${blocks.length}`, style: S.mdPre }, code.join('\n'))); code = null }
          continue
        }
        if (code !== null) { code.push(raw); continue }
        if (line.trim() === '') { flush(); continue }
        // A line that is nothing but an image is drawn as one; an image mixed into prose is
        // still flattened to its alt text by `inline`.
        const image = /^\s*!\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)\s*$/.exec(line)
        if (image) {
          flush()
          const src = resolve(image[2])
          // A local bundle README may use relative assets the client cannot
          // fetch; skip them rather than draw a broken image box.
          if (src !== '') {
            blocks.push(h('img', {
              key: `${key}i${blocks.length}`, src, alt: image[1],
              style: S.mdImg, loading: 'lazy', referrerPolicy: 'no-referrer',
            }))
          }
          continue
        }
        const heading = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(line)
        if (heading) {
          flush()
          blocks.push(h('h4', { key: `${key}h${blocks.length}`, style: { ...S.mdHead, fontSize: heading[1].length <= 2 ? '14px' : '13px' } }, inline(heading[2])))
          continue
        }
        const bullet = /^\s*[-*+]\s+(.*)$/.exec(line)
        if (bullet) { flush(); blocks.push(h('li', { key: `${key}l${blocks.length}`, style: S.mdLi }, inline(bullet[1]))); continue }
        const numbered = /^\s*(\d+)[.)]\s+(.*)$/.exec(line)
        if (numbered) { flush(); blocks.push(h('li', { key: `${key}l${blocks.length}`, style: S.mdLi }, `${numbered[1]}. ${inline(numbered[2])}`)); continue }
        if (/^\s*([-*_])\1{2,}\s*$/.test(line)) { flush(); blocks.push(h('hr', { key: `${key}r${blocks.length}`, style: S.mdHr })); continue }
        para = para === null ? [inline(line)] : [...para, inline(line)]
      }
      flush()
      if (code !== null) blocks.push(h('pre', { key: `${key}c${blocks.length}`, style: S.mdPre }, code.join('\n')))
      return blocks
    }

    /** Strip inline markers the detail view cannot draw, keeping the words. */
    function inline(text) {
      return text
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/(^|[\s(])[*_]([^*_]+)[*_]([\s).,，。])/g, '$1$2$3')
        .trim()
    }

    function DetailDialog({ entry, bundle, lang, t, text, blocked = false, stats, onRun, onConfirm, onClose }) {
      const title = entry.title === undefined ? entry.name : text(entry.title)
      const statistic = statsOfEntry(entry, stats)
      const urls = readmeUrls(entry)
      const [view, setView] = useState({ loading: true, md: '', error: '', base: '' })

      useEffect(() => {
        let alive = true
        if (urls.length === 0) {
          setView({ loading: false, md: '', error: '', base: '' })
          return () => { alive = false }
        }
        void (async () => {
          for (const url of urls) {
            try {
              const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(15000) })
              if (res.ok) {
                const md = await res.text()
                // The README's own directory is the base every relative asset resolves
                // against — a QR image is `./assets/qq-group.png`, not a repository URL.
                const base = url.slice(0, url.lastIndexOf('/') + 1)
                if (alive) setView({ loading: false, md, error: '', base })
                return
              }
            } catch {
              // 换下一个源
            }
          }
          if (alive) {
            setView({ loading: false, md: '', error: lang === 'zh' ? 'README 读取失败，可以打开来源页查看' : 'Could not load the README; open the homepage instead', base: '' })
          }
        })()
        return () => { alive = false }
      }, [entry.name, lang])

      const resolveReadmeAsset = (src) => resolveAsset(src, view.base)
      const shots = view.loading || view.error !== '' ? [] : screenshotImages(view.md, resolveReadmeAsset)
      const state = entryState(entry, bundle?.version)
      const shown = presentedVersion(entry)
      const version = actionVersion(entry, bundle?.version)
      const installed = state === 'installed' || state === 'updatable'
      const removable = bundle !== undefined && bundle.removable !== false
      const nextVersion = state === 'updatable' ? updateTarget(entry, bundle?.version)?.version : undefined
      const facts = [
        shown === undefined ? null : `${lang === 'zh' ? '版本' : 'version'} ${shown.version}`,
        entry.author === undefined ? null : `${lang === 'zh' ? '作者' : 'author'} ${entry.author}`,
        entry.marketExtra?.categoryLabels?.[0] ?? (entry.metadata && entry.metadata.category ? entry.metadata.category : null),
        statistic?.stars === undefined ? null : `★ ${compactCount(statistic.stars)}`,
        statistic?.downloads === undefined ? null : `↓ ${compactCount(statistic.downloads)}${statistic.window === '30d' ? '/30d' : ''}`,
        entry.marketExtra?.verification === undefined || entry.marketExtra.verification === '' ? null : entry.marketExtra.verification,
        entry.marketExtra?.security === undefined || entry.marketExtra.security === '' ? null : entry.marketExtra.security,
      ].filter(Boolean)

      const actions = []
      if (version !== undefined) {
        const update = state === 'updatable'
        actions.push(h('button', {
          key: 'act', style: { ...S.btn(true, blocked), padding: '2px 9px', fontSize: '11.5px' }, disabled: blocked,
          onClick: () => { onRun([{ action: update ? 'update' : 'install', entry, version }]) },
        }, t(update ? 'update' : 'install')))
      }
      if (installed && removable && onConfirm !== undefined) {
        actions.push(h('button', {
          key: 'remove', style: { ...S.btn(false, blocked), padding: '2px 9px', fontSize: '11.5px' }, disabled: blocked,
          onClick: () => { onConfirm({ action: 'uninstall', orders: [{ action: 'uninstall', entry, bundle }] }) },
        }, t('uninstall')))
      }
      if (installed && bundle !== undefined && bundle.readOnlyReason === undefined) {
        const disable = bundle.enabled
        actions.push(h('button', {
          key: 'toggle', style: { ...S.btn(false, blocked), padding: '2px 9px', fontSize: '11.5px' }, disabled: blocked,
          onClick: () => { onRun([{ action: disable ? 'disable' : 'enable', entry, bundle }]) },
        }, t(disable ? 'disable' : 'enable')))
      }

      // The version list the index carries, newest first, with the running one marked.
      const history = entry.versions.slice(0, 8)
      const current = bundle?.version

      return h('div', { style: S.backdrop, onClick: onClose },
        h('div', {
          style: { ...S.modal, width: 'min(760px, 92vw)', maxHeight: '86vh', display: 'flex', flexDirection: 'column', margin: 0, padding: 0 },
          onClick: (e) => e.stopPropagation(),
        },
          // --- header ---
          h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: '12px', flex: 'none', padding: '16px 18px 12px', borderBottom: '1px solid var(--dsw-alias-border-l1)' } },
            h('span', { style: { ...S.artwork, width: '44px', height: '44px' } }, h(Artwork, { src: entry.icon, title })),
            h('div', { style: { flex: 1, minWidth: 0 } },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
                h('h3', { style: { ...S.modalTitle, margin: 0 } }, title),
                nextVersion !== undefined && current !== undefined && current !== nextVersion
                  ? h('span', { style: S.tag('warn') }, `${current} → ${nextVersion}`)
                  : null),
              h('span', { style: S.mono }, entry.name)),
            h('button', { style: S.btn(false, false), 'aria-label': 'close', onClick: onClose }, '×')),
          // --- actions + facts ---
          h('div', { style: { flex: 'none', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', padding: '10px 18px', borderBottom: '1px solid var(--dsw-alias-border-l1)' } },
            actions,
            facts.length === 0 ? null : h('span', { style: { ...S.meta, marginLeft: 'auto' } }, facts.join(' · '))),
          // --- README ---
          h('div', { style: { flex: 1, overflow: 'auto', padding: '14px 18px', minHeight: '180px' } },
            shots.length === 0 ? null : h(ScreenshotGallery, { shots, lang }),
            entry.description === undefined ? null : h('p', { style: { ...S.modalBody, marginTop: 0 } }, text(entry.description)),
            view.loading
              ? h('div', { style: { fontSize: '12.5px', color: 'var(--dsw-alias-label-secondary)', marginTop: '12px' } }, lang === 'zh' ? '正在读取 README…' : 'Loading README…')
              : view.error
                ? h('div', { style: { fontSize: '12.5px', color: 'var(--dsw-alias-label-secondary)', marginTop: '12px' } }, view.error)
                : h('div', { style: { marginTop: '12px' } }, renderMarkdown(withoutScreenshotSection(view.md), `${entry.name}-md`, resolveReadmeAsset)),
            // --- version history ---
            entry.versions.length === 0 ? null : h('div', { style: { marginTop: '18px', paddingTop: '12px', borderTop: '1px solid var(--dsw-alias-border-l1)' } },
              h('h4', { style: { ...S.mdHead, marginBottom: '8px' } }, lang === 'zh' ? '版本历史' : 'Version history'),
              h('ul', { style: { ...S.list, marginTop: '6px' } },
                history.map((v) => h('li', { key: v.version, style: S.versionRow },
                  h('span', { style: { fontWeight: current === v.version ? 600 : 400 } }, v.version),
                  v.version === shown?.version ? h('span', { style: S.tag('ok') }, lang === 'zh' ? '最新' : 'Latest') : null,
                  h('span', { style: { ...S.meta, marginLeft: 'auto' } }, v.publishTimestamp ? formatDate(v.publishTimestamp, lang) : '')))),
              entry.versions.length > history.length
                ? h('p', { style: S.meta }, lang === 'zh' ? `还有 ${entry.versions.length - history.length} 个更早版本未显示` : `${entry.versions.length - history.length} older versions not shown`)
                : null),
            h('div', { style: { flex: 'none', display: 'flex', alignItems: 'center', gap: '10px', marginTop: '14px', paddingTop: '12px', borderTop: '1px solid var(--dsw-alias-border-l1)', fontSize: '12.5px', lineHeight: 1.7, color: 'var(--dsw-alias-label-secondary)' } },
              h('img', {
                src: QQ_GROUP_IMAGE,
                alt: lang === 'zh' ? 'QQ 交流群二维码，群号 1121362543' : 'QQ community group QR code, group number 1121362543',
                style: { width: '72px', height: '72px', flex: 'none', objectFit: 'contain', borderRadius: '8px', border: '1px solid var(--dsw-alias-border-l1)', background: '#fff', padding: '4px' },
                loading: 'lazy',
                referrerPolicy: 'no-referrer',
              }),
              h('span', null, lang === 'zh'
                ? '有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。'
                : 'Questions, feature requests, or to see how others use it — join our QQ group (1121362543).'))
        )
      )
      )
    }

    /**
     * One bundle on the installed tab. It is deliberately not a market card:
     * the bundle object carries no index entry, install target or market stats,
     * and every action here is the Host's own bundle control.
     */
    function InstalledCard({ bundle, lang, t, busy, batch, picked, pickable, onPick, onDetails, onToggle, onUninstall }) {
      const title = bundleTitle(bundle, lang)
      const description = bundleDescription(bundle, lang)
      const official = bundle.official === true || bundle.availability === 'installation'
      const missing = bundle.availability === 'missing'
      const tags = [
        h('span', { key: 'state', className: `vpm-tag${bundle.enabled === true ? ' ok' : ''}` },
          bundle.enabled === true ? t('tagEnabled') : t('tagDisabled')),
        // The installed version, stated as a tag of its own: the subtitle
        // already names the package, and a version buried there is the first
        // thing a person asking "what do I have?" fails to find.
        bundle.version === undefined || bundle.version === ''
          ? null
          : h('span', { key: 'version', className: 'vpm-tag vpm-tag-version', title: `${t('version')} ${bundle.version}` },
            `v${bundle.version}`),
        official ? h('span', { key: 'official', className: 'vpm-tag' }, t('tagOfficial')) : null,
        bundle.optional === true ? h('span', { key: 'optional', className: 'vpm-tag' }, t('tagOptional')) : null,
        missing ? h('span', { key: 'missing', className: 'vpm-tag bad' }, t('tagMissing')) : null,
        bundle.readOnlyReason === undefined ? null : h('span', {
          key: 'readonly', className: 'vpm-tag', title: bundle.readOnlyReason,
        }, t('tagReadOnly')),
        bundle.error === undefined ? null : h('span', {
          key: 'error', className: 'vpm-tag bad',
          title: bundle.error.diagnostic ?? bundle.error.code,
        }, t('tagError')),
      ].filter(Boolean)
      const actions = [
        // No Details button: the whole card opens the detail dialog.
        bundle.readOnlyReason !== undefined || missing ? null : h('button', {
          key: 'toggle', className: 'vpm-btn small', disabled: busy,
          onClick: (event) => { event?.stopPropagation(); onToggle(bundle) },
        }, bundle.enabled === true ? t('disable') : t('enable')),
        bundle.removable === true && !missing ? h('button', {
          key: 'uninstall', className: 'vpm-btn small', disabled: busy,
          onClick: (event) => { event?.stopPropagation(); onUninstall(bundle) },
        }, t('uninstall')) : null,
      ].filter(Boolean)
      return h('li', {
        className: `vpm-card${picked === true ? ' picked' : ''}`,
        onClick: () => { onDetails(bundle) },
      },
        h('div', { className: 'vpm-card-top' },
          batch === true ? h('input', {
            type: 'checkbox',
            className: 'vpm-check',
            checked: picked === true,
            disabled: pickable !== true,
            'aria-label': title,
            onChange: () => { onPick(bundle) },
            onClick: (event) => { event?.stopPropagation() },
          }) : null,
          h('span', { className: 'vpm-icon' }, h(BoxIcon, { size: 20 })),
          h('div', { className: 'vpm-card-head' },
            h('span', { className: 'vpm-card-title', title }, title),
            h('span', { className: 'vpm-card-sub' },
              [bundle.name, bundle.version === undefined ? null : `v${bundle.version}`].filter(Boolean).join(' · '))),
          h('div', { className: 'vpm-card-actions', onClick: (event) => { event?.stopPropagation() } }, actions)),
        description === '' ? null : h('p', { className: 'vpm-desc' }, description),
        h('div', { className: 'vpm-card-footer' },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } }, tags),
          bundle.source === undefined || bundle.source === ''
            ? null
            : h('span', { className: 'vpm-meta vpm-ellipsis', style: { maxWidth: '58%' }, title: bundle.source }, bundle.source)))
    }

    /**
     * Details for a bundle the profile holds, read from the local package
     * (`readBundleDetail`) rather than from a market index. Older Hosts
     * without that method still show the manifest facts.
     */
    function InstalledDetailDialog({ bundle, remote, lang, t, busy, onToggle, onUninstall, onClose }) {
      const [view, setView] = useState({ loading: true, markdown: '', error: '', document: '' })
      useEffect(() => {
        let live = true
        const read = remote.pluginManager.readBundleDetail
        if (typeof read !== 'function') {
          setView({ loading: false, markdown: '', error: '', document: '' })
          return () => { live = false }
        }
        setView({ loading: true, markdown: '', error: '', document: '' })
        Promise.resolve(read.call(remote.pluginManager, bundle.name, lang === 'zh' ? 'zh-CN' : 'en')).then(
          (answer) => {
            if (!live) return
            if (answer.ok && answer.value.status === 'found') {
              setView({
                loading: false,
                markdown: answer.value.markdown,
                error: '',
                document: typeof answer.value.path === 'string' ? answer.value.path : '',
              })
            } else {
              setView({ loading: false, markdown: '', error: answer.ok ? '' : answer.error.message, document: '' })
            }
          },
          (error) => {
            if (live) setView({ loading: false, markdown: '', error: String(error?.message ?? error), document: '' })
          },
        )
        return () => { live = false }
      }, [bundle.name, lang, remote])

      const title = bundleTitle(bundle, lang)
      const description = bundleDescription(bundle, lang)
      const official = bundle.official === true || bundle.availability === 'installation'
      const missing = bundle.availability === 'missing'
      const facts = [
        bundle.version === undefined ? null : `v${bundle.version}`,
        bundle.enabled === true ? t('tagEnabled') : t('tagDisabled'),
        official ? t('tagOfficial') : null,
        bundle.optional === true ? t('tagOptional') : null,
        bundle.availability === undefined ? null : `${t('installedAvailability')}: ${bundle.availability}`,
      ].filter(Boolean)
      const footer = [
        h('button', { key: 'close', className: 'vpm-btn small', onClick: onClose }, t('toastClose')),
        bundle.readOnlyReason !== undefined || missing ? null : h('button', {
          key: 'toggle', className: 'vpm-btn small', disabled: busy,
          onClick: () => { onToggle(bundle) },
        }, bundle.enabled === true ? t('disable') : t('enable')),
        bundle.removable === true && !missing ? h('button', {
          key: 'uninstall', className: 'vpm-btn small', disabled: busy,
          onClick: () => { onUninstall(bundle) },
        }, t('uninstall')) : null,
      ].filter(Boolean)
      // Relative images (the QQ QR, feature screenshots) are read from the
// installed bundle beside its detail document through the Host's
// detail-file route, exactly as DSH's own plugin page draws them.
      const resolve = (src) => detailImageUrl(bundle.name, view.document, src)
      const shots = view.loading || view.error !== '' || view.markdown === ''
        ? []
        : screenshotImages(view.markdown, resolve)
      return h(Modal, { title, onClose, footer },
        h('p', { style: { ...S.modalBody, margin: 0, fontFamily: 'ui-monospace, Consolas, monospace', fontSize: '11.5px', wordBreak: 'break-all' } }, bundle.name),
        facts.length === 0 ? null : h('p', { style: { ...S.meta, margin: 0 } }, facts.join(' · ')),
        description === '' ? null : h('p', { style: S.modalBody }, description),
        bundle.readOnlyReason === undefined ? null : h('p', { style: { ...S.modalBody, ...S.error } }, `${t('tagReadOnly')}: ${bundle.readOnlyReason}`),
        bundle.error === undefined ? null : h('p', { style: { ...S.modalBody, ...S.error } }, bundle.error.diagnostic ?? bundle.error.code),
        h('div', { style: { marginTop: '4px' } },
          view.loading
            ? h('p', { style: S.meta }, t('detailReadmeLoading'))
            : view.error !== ''
              ? h('p', { style: S.meta }, `${t('detailReadmeFailed')} ${view.error}`)
              : view.markdown === ''
                ? null
                : [
                  shots.length === 0 ? null : h(ScreenshotGallery, { key: 'gallery', shots, lang }),
                  h('div', { key: 'markdown' }, renderMarkdown(withoutScreenshotSection(view.markdown), `${bundle.name}-installed`, resolve)),
                ]),
        bundle.source === undefined || bundle.source === ''
          ? null
          : h('p', { style: { ...S.meta, margin: 0, wordBreak: 'break-all' } }, `${t('installedSource')}: ${bundle.source}`),
        bundle.rows === undefined || bundle.rows.length === 0 ? null : h('div', {
          style: { marginTop: '10px', paddingTop: '10px', borderTop: '1px solid var(--dsw-alias-border-l1)' },
        },
          h('h4', { style: S.mdHead }, t('installedRows')),
          h('ul', { style: S.list },
            bundle.rows.map((row) => h('li', { key: row.rowId, style: S.row },
              h('div', { style: S.rowMain },
                h('span', { style: S.name }, row.rowId),
                h('span', { style: S.mono }, row.moduleName)))))),
        bundle.overrides === undefined || bundle.overrides.length === 0 ? null : h('div', { style: { marginTop: '8px' } },
          h('h4', { style: S.mdHead }, t('installedOverrides')),
          h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } },
            bundle.overrides.map((id) => h('span', { key: id, className: 'vpm-tag' }, id)))))
    }

    /**
     * Check for updates once, in the background, and tell the user if any exist.
     *
     * This runs when the client UI loads rather than when the market tab is opened — the point of
     * an automatic check is to tell someone who was not going to look. It stays silent on every
     * failure: a market that is unreachable at startup is not worth interrupting anyone over.
     * The toggle lives in this plugin's own localStorage key, so no host storage is needed.
     */
    async function autoCheck(remote) {
      try {
        if (storeGet('vyra-market.autoCheck') === 'off') return
        const indexes = await remote.pluginMarket.listIndexes()
        if (!indexes.ok || indexes.value.length === 0) return
        const url = indexes.value.find((source) => VEYRA_SOURCES.includes(source.url))?.url ?? indexes.value[0].url
        const [page, bundles] = await Promise.all([
          remote.pluginMarket.search(url, { sort: { kind: 'index' }, offset: 0, limit: 500 }),
          remote.pluginManager.listBundles(),
        ])
        if (!page.ok || !bundles.ok) return
        const resolveBundle = buildBundleIndex(new Map(bundles.value.map((bundle) => [bundle.name, bundle])))
        const updatable = page.value.entries
          .filter((entry) => {
            const bundle = resolveBundle(entry)
            return bundle !== undefined && updateTarget(entry, bundle.version) !== undefined
          }).length
        if (updatable === 0) return
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          new Notification('插件市场 · Plugin market', { body: `发现 ${updatable} 个插件可更新 / ${updatable} update(s) available` })
        }
      } catch {
        /* Startup is not the place to report a market error. */
      }
    }

    // ---------------------------------------------------------------------------
    // The tab
    // ---------------------------------------------------------------------------

    // ---------------------------------------------------------------------------
    // The workbench service, over HTTP and nothing else
    // ---------------------------------------------------------------------------
    //
    // This page knows the service only by its routes (spec §8). It never imports
    // `dsh-vyra-workbench`, so the two halves can ship, fail and be removed
    // independently: an uninstalled service answers 404 and the page degrades
    // instead of breaking, and a page that is not loaded costs the service
    // nothing. Every call below returns a plain value, never a rejected promise
    // and never the market's `{ ok, value }` Remote shape, which is a different
    // contract.

    /** How long one service read may take before it is treated as absent. */
    const WORKBENCH_TIMEOUT_MS = 8000

    /** Every edition of our index, in the order the region probe prefers them. */
    const WORKBENCH_INDEX_SOURCES = [...VEYRA_DOMESTIC, ...VEYRA_OVERSEAS]

    /** The fetch every workbench read uses, unless a caller supplies another. */
    const browserFetch = (...args) => fetch(...args)

    /**
     * The market's own index, handed to the page by the Host this tab already
     * asked for its first page. It is the source the degraded shelf reads, so a
     * profile that browsed a source does not fetch it twice.
     *
     * It lives with the record it feeds, not beside it: a page whose sources
     * change must not read templates from a URL the previous profile carried.
     * @type {{ url: string|null }}
     */
    const marketIndex = { url: null }

    /**
     * One request to the service.
     * @param {string} path - below {@link API_PREFIX}, e.g. `/state`.
     * @param {object} [options] - `method`, a JSON `body`, and the `fetch` to use.
     * @returns {Promise<{ ok: boolean, value?: any, status?: number, error?: string }>}
     *   `ok` only for a 2xx carrying JSON; a thrown fetch, a 404 and a refusal
     *   all answer `ok: false` with the reason, so a caller checks one boolean.
     */
    async function workbenchApi(path, options = {}) {
      const method = options.method ?? 'GET'
      const send = typeof options.fetch === 'function' ? options.fetch : browserFetch
      try {
        const response = await send(`${API_PREFIX}${path}`, {
          method,
          headers: { accept: 'application/json', ...(options.body === undefined ? {} : { 'content-type': 'application/json' }) },
          ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
          credentials: 'same-origin',
          cache: 'no-store',
          signal: AbortSignal.timeout(WORKBENCH_TIMEOUT_MS),
        })
        let value
        try { value = await response.json() } catch { value = undefined }
        if (!response.ok) {
          const reason = typeof value?.error?.message === 'string' ? value.error.message : `HTTP ${response.status ?? '?'}`
          return { ok: false, status: response.status, error: reason, value }
        }
        return { ok: true, status: response.status, value }
      } catch (error) {
        return { ok: false, error: String(error?.message ?? error) }
      }
    }

    /**
     * Read a market index's top-level `workbenches` (the degraded shelf's source).
     *
     * With the service answering, the shelf takes its templates from
     * `/templates` — one same-origin read that needs no CORS. The index is the
     * fallback for exactly the case the service is missing for: an uninstalled
     * service cannot list its own templates, and the shelf must still show
     * them. The page's own open source is asked first, then each edition of
     * ours. The winning document is kept so a relative icon path resolves
     * against the document that actually carried it.
     * @param {Function} [send] - the fetch to use; the page reads the bundle's
     *   own `fetch` unless a caller supplies one.
     * @returns {Promise<{ templates: object[], baseUrl: string|null }>}
     */
    async function readIndexTemplates(send = browserFetch) {
      const candidates = [...new Set([...(marketIndex.url === null ? [] : [marketIndex.url]), ...WORKBENCH_INDEX_SOURCES])]
      for (const url of candidates) {
        try {
          const response = await send(url, { cache: 'no-store', signal: AbortSignal.timeout(WORKBENCH_TIMEOUT_MS) })
          if (!response.ok) continue
          const document = await response.json()
          const templates = Array.isArray(document?.workbenches) ? document.workbenches : []
          if (templates.length > 0) return { templates, baseUrl: url.slice(0, url.lastIndexOf('/') + 1) }
        } catch {
          // The next edition; an unreadable index is not an error the page has
          // to report, because the templates are optional to the shelf.
        }
      }
      return { templates: [], baseUrl: null }
    }

    /** The language a template's scene or title is written in, for its heading. */
    const workbenchTitle = (value, lang) => localizedValue(value, lang)

    /** A stored workbench's last edit: `{ by, at }`, or the marker a card shows for one that follows its template. */
    function lastEditOf(workbench) {
      const edit = workbench?.lastEdit
      if (edit === undefined || edit === null || typeof edit !== 'object') return { by: 'template-sync', at: null }
      return { by: typeof edit.by === 'string' ? edit.by : 'user', at: edit.at ?? null }
    }

    /**
     * The provenance marker a workbench card shows: who last changed it.
     *
     * `GET /workbenches` answers a summary, and `dirty` is the part of "who
     * changed this" the list carries — a workbench the template has not been
     * touched on follows its template and needs no marker. When the list also
     * names the editor (`lastEdit`) the marker says which one; otherwise it
     * says the workbench has changed, which is the fact the summary proves.
     */
    function provenanceOf(workbench) {
      const edit = lastEditOf(workbench)
      // The value the service keeps since the retired spelling was folded onto
      // it (`normalizeEditor`); `template-sync` is what a fresh install writes.
      if (workbench?.dirty !== true) return 'template-sync'
      if (edit.by === 'agent') return 'agent'
      return 'user'
    }

    /**
     * The one-line provenance a workbench card draws.
     * @returns {{ key: string, icon: Function }} the label to ask for, and its mark.
     */
    function provenanceLabel(workbench) {
      const kind = provenanceOf(workbench)
      if (kind === 'agent') return { key: 'wbAgentChanged', icon: RobotIcon }
      if (kind === 'user') return { key: 'wbYouChanged', icon: UserIcon }
      return { key: 'wbFollowTemplate', icon: DownIcon }
    }

    /**
     * Where a plan row's member stands, as the row's own label.
     *
     * The label has to agree with what pressing install will do, so `running`
     * is the profile's own fact about the member, not the template's wish: a
     * member that is installed but switched off is 「已装 · 将启用」 and the plan
     * queues an enable for it, while one that is installed and running is
     * 「已装 · 启用」 and the plan queues nothing.
     * @param {object} row - a row of the install or switch plan.
     * @param {boolean} swatch - whether the row means "stop this one".
     * @param {boolean} [running] - whether the profile runs the member now.
     */
    function planStateLabel(row, swatch, running) {
      if (row.state === 'platform-skip') return { key: 'wbPlanSkip', tone: 'bad' }
      if (row.state === 'not-in-index') return { key: 'wbPlanMissing', tone: 'bad' }
      if (swatch) return { key: 'wbPlanHaveOff', tone: 'warn' }
      // A member the template scoped to platforms the page could not read: it
      // keeps its place in the plan and is not downloaded, so the row says it
      // waits rather than promising a download that will not happen.
      if (row.platform === 'unknown' && row.state === 'install') return { key: 'wbPlanDeferred', tone: 'warn' }
      if (row.state === 'install') return { key: 'wbPlanDownload', tone: 'warn' }
      if (row.enable === false) return { key: 'wbPlanHaveOff', tone: 'warn' }
      return running === false
        ? { key: 'wbPlanWillEnable', tone: 'warn' }
        : { key: 'wbPlanHaveOn', tone: 'ok' }
    }

    /**
     * Open (or get) the process-wide cache of workbench records.
     *
     * The records are read from HTTP, but they must not be re-read every time
     * the segment is pressed: a read costs three round trips, and the page is
     * remounted on every visit. Keeping them outside the component (like the
     * market's own `pageCache`) makes a revisit instant, and `refresh()` is the
     * one way to ask again — after an apply, a switch or a manual refresh.
     * @returns {{ get: Function, load: Function, patch: Function, scope: Function }} the cache.
     */
    const workbenchRecords = (() => {
      let value = null
      let pending = null
      // The fetch every read uses. The page leaves it as the bundle's own
      // `fetch`; the headless check points it at the service's stand-in, so a
      // render never reaches the network it did not ask for.
      let transport = null
      const send = () => transport ?? browserFetch
      const listeners = new Set()
      const notify = () => { for (const listener of listeners) listener(value) }
      const publish = (next) => { value = next; notify(); return value }
      return {
        get: () => value,
        /** Point every read at another fetch; `null` restores the browser's. */
        use(next) {
          transport = typeof next === 'function' ? next : null
          return () => { transport = null }
        },
        /** The fetch a write should use: the same one the reads use. */
        fetch: () => send(),
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        /** Re-read everything the page draws. Never rejects. */
        load(force = false) {
          if (pending !== null && !force) return pending
          // The run clears `pending` only when it is still the current one: a
          // forced read that started while another was in flight must not have
          // its slot cleared by the older run's completion.
          const run = (async () => {
            const fetcher = send()
            const [index, state, workbenches, templates] = await Promise.all([
              readIndexTemplates(fetcher),
              workbenchApi('/state', { fetch: fetcher }),
              workbenchApi('/workbenches', { fetch: fetcher }),
              workbenchApi('/templates', { fetch: fetcher }),
            ])
            const read = wbReadState(state.ok ? state.value : undefined)
            // With a service, its `/templates` is the shelf; without one there
            // is nobody to ask, so the index's own `workbenches` is all there is.
            const listed = templates.ok && Array.isArray(templates.value) ? templates.value : undefined
            const served = listed === undefined || listed.length === 0 ? index : { templates: listed, baseUrl: null }
            return publish({
              templates: served.templates,
              templatesBase: served.baseUrl,
              available: read.available,
              refused: read.refused === undefined ? null : read.refused,
              state: read.available ? read : null,
              mine: workbenches.ok && Array.isArray(workbenches.value)
              // The list says what a workbench *is*; which one is current is a
              // fact about the profile, and `GET /state` is where it lives.
              ? workbenches.value.map((workbench) => ({
                ...wbSummarize({
                  ...workbench,
                  active: read.available && workbench.id === read.active,
                }),
                // The summary is the contract; who edited it is the one extra
                // fact a card's provenance line needs, and the list carries it.
                ...(workbench.lastEdit === undefined ? {} : { lastEdit: workbench.lastEdit }),
              }))
              : [],
            })
          })()
          pending = run
          void run.then(
            () => { if (pending === run) pending = null },
            () => { if (pending === run) pending = null },
          )
          return run
        },
        /** Fold one answer from a write into the record, without a full re-read. */
        patch(partial) {
          if (value === null) return undefined
          return publish({ ...value, ...partial })
        },
        /** Drop the record, so the next visit reads the service again. */
        scope() {
          pending = null
          // The index the shelf was reading belongs to the page that set it;
          // a page whose sources differ must not inherit it.
          marketIndex.url = null
          listeners.clear()
        },
      }
    })()

    /**
     * The written profile a merge would produce (spec §3.2).
     *
     * A stored workbench whose `members` are a list of names (the format the
     * record bundle carries) gets the template's members with this profile's
     * bookkeeping beside them; a workbench that carries objects is already
     * whole and is returned as it is. The merge is what makes an install
     * idempotent and what lets a switch compare two workbenches at all.
     * @param {object} workbench - the stored definition, from `GET /workbenches/<id>`.
     * @param {object|undefined} template - the template it came from.
     * @param {object} detail - the form `PUT /workbenches/<id>` takes.
     */
    // INLINED from scripts/workbench-schema.mjs by scripts/workbench-generate.mjs —
    // do not edit here. `test.mjs` compares this copy with the module on the same
    // inputs, so an edit to the rule that stops reaching the page fails a suite.
    /**
     * The one member shape every reader and writer agrees on (spec §5.1.2).
     *
     * Five writers hand members around — a template, the market's client bundle,
     * the service's record-bundle rewrite, the page's own edits, and an imported
     * document — and before this function they did not agree. A member could be a
     * bare package name, or an object that dropped `title` and `when`, and the
     * consequence was a switch plan that came out empty and a platform rule that
     * silently disappeared.
     *
     * Accepted input:
     * - `'dsh-ffmpeg'` — a bare name: `required: false`, `enabled: true`,
     *   `role: 'member'`;
     * - `{ name, required?, enabled?, role?, title?, when?, addedAt?, source? }` —
     *   anything a template (with `role`) or a stored document (with `addedAt`,
     *   `source`) carries;
     * - a non-empty array of the above. The market's edit path passes
     *   `{ members: [...] }` wrapped in one more array; flattening it here is why
     *   the page and the service agree on what was written.
     *
     * Output is **constant**: every member is an object with `name`, `required`,
     * `enabled` and `role` always present (defaults `false`, `true`, `'member'`);
     * `title`, `when`, `addedAt` and `source` only when the input carried them. A
     * missing `title` stays missing — inventing one would put a guessed label on a
     * package that never declared it.
     *
     * `role` never defaults to `'member'` *silently* for a template member: the spec
     * annotates it as display/recommendation only, and the service's own record
     * rewrite keeps whatever the template said. A member with no role is
     * `'member'`, which is a shape, not a claim.
     *
     * @param {unknown} members - anything claiming to be a member list.
     * @returns {object[]} the normalized members, in input order, duplicates not removed.
     */
    /**
     * The id a fresh workbench gets: the template's id when free, else the
     * smallest `-2`, `-3`… that is not taken, all within the schema's cap.
     * @param {string} wanted - the id the template would suggest.
     * @param {Set<string>} taken - the ids the service already stores.
     */
    function freeWorkbenchId(wanted, taken) {
      if (!taken.has(wanted) && isWorkbenchId(wanted)) return wanted
      for (let suffix = 2; ; suffix += 1) {
        const tail = `-${suffix}`
        const candidate = `${wanted.slice(0, 40 - tail.length)}${tail}`
        if (isWorkbenchId(candidate) && !taken.has(candidate)) return candidate
      }
    }

    function MarketTab(props) {
      const { t, remote, useLocale } = props
      const surface = props.surface ?? 'plugins'
      const lang = useLocale((snapshot) => snapshot.active)
      // 「管理市场源」里的显示位置开关：设置页不再兜底，两侧都关掉会把市场关死，
      // 所以这里保证至少留一个入口可见（再打开另一个时即恢复）。
      const toggleVisibility = useCallback((key, value) => {
        visibility.set(key, value)
        if (key === 'pluginsTab' && value === false && visibility.get().sidebar === false) {
          visibility.set('sidebar', true)
        }
        if (key === 'sidebar' && value === false && visibility.get().pluginsTab === false) {
          visibility.set('pluginsTab', true)
        }
      }, [])
      const text = useCallback((value) => marketText(value, lang), [lang])
      const visibilityState = useVisibility()
      const regionState = useRegion()

      const [sources, setSources] = useState(null)
      const [sourcesFailure, setSourcesFailure] = useState(null)
      const [activeUrl, setActiveUrl] = useState(null)
      const [listing, setListing] = useState(null)
      const [draft, setDraft] = useState('')
      const [query, setQuery] = useState({ text: '', category: null, sort: { kind: 'index' } })
      const [bundles, setBundles] = useState(() => new Map())
      const [picked, setPicked] = useState(() => new Set())
      const [menu, setMenu] = useState(null)
      const [sourcesOpen, setSourcesOpen] = useState(false)
      const [savingSources, setSavingSources] = useState(false)
      const [sourceFailure, setSourceFailure] = useState(null)
      const [confirm, setConfirm] = useState(null)
      const [detailEntry, setDetailEntry] = useState(null)
      const [statsIndex, setStatsIndex] = useState(null)
      const [refreshed, setRefreshed] = useState(false)
      // 需求4：一键翻译当前页英文描述，结果进 localStorage 缓存（英文原文作 key）。
      const [translations, setTranslations] = useState(() => readTranslationCache())
      const [translating, setTranslating] = useState(false)
      const [translateProgress, setTranslateProgress] = useState('')
      const [translateFailed, setTranslateFailed] = useState(false)
      const [view, setView] = useState('market')
      const [showLog, setShowLog] = useState(false)
      // Collapsing the queue is what keeps a long bulk run from eating the
      // list; null means "decide from the length" (see QUEUE_AUTO_OPEN).
      const [queueOpen, setQueueOpen] = useState(null)
      const [bulkOpen, setBulkOpen] = useState(true)
      const [agentOpen, setAgentOpen] = useState(false)
      const [agentCopied, setAgentCopied] = useState(null)
      const [agentCopyFailed, setAgentCopyFailed] = useState(false)
      const [clock, setClock] = useState(() => Date.now())
      const [installedBusy, setInstalledBusy] = useState(null)
      /**
       * The bar under the toolbar: `{ text, restart }`.
       *
       * `restart` is what lets the bar offer the one action the Host just said
       * is still needed. Errors carry it as false, so a failed toggle never
       * grows a restart button that would not fix anything.
       */
      const [installedNotice, setInstalledNotice] = useState(null)
      const [installedRestarting, setInstalledRestarting] = useState(false)
      const [installedRestartFailed, setInstalledRestartFailed] = useState(false)
      const [installedConfirm, setInstalledConfirm] = useState(null)
      // Batch selection over the Installed view. Names, like the market view's
      // `picked`, so a bundle that disappears from the list drops out of it.
      const [installedBatch, setInstalledBatch] = useState(false)
      const [installedPicked, setInstalledPicked] = useState(() => new Set())
      const [installedDetail, setInstalledDetail] = useState(null)
      /** The batch, owned outside this component so leaving the page does not stop it. */
      const job = useRunner()
      const { running, outcome } = job
      // A new queue item starts a fresh log view; a retry of the same item
      // keeps `startedAt`, so reopening the log is not lost on a retry.
      useEffect(() => {
        if (running === null) {
          setShowLog(false)
          setQueueOpen(null)
          return undefined
        }
        setShowLog(false)
        setClock(Date.now())
        const timer = setInterval(() => setClock(Date.now()), 1000)
        // The headless render check never unmounts; an active Node interval
        // would keep the process alive after the assertions finish.
        if (typeof timer?.unref === 'function') timer.unref()
        return () => clearInterval(timer)
      }, [running?.startedAt])
      /** The entry whose failure text was just copied, for the tag's own feedback. */
      const [copied, setCopied] = useState(null)
      // ponytail: 快捷筛选状态（仅已安装/仅可更新）
      const [quickFilter, setQuickFilter] = useState(null)
      // Startup update check toggle, persisted locally (no host storage needed).
      const [autoCheckOn, setAutoCheckOn] = useState(() => storeGet('vyra-market.autoCheck') !== 'off')
      // Recent search terms, offered through a native <datalist> rather than a custom dropdown.
      const [recent, setRecent] = useState(() => {
        try { return JSON.parse(storeGet('vyra-market.recent') ?? '[]') } catch { return [] }
      })
      const rememberQuery = useCallback((term) => {
        const value = String(term).trim()
        if (value === '') return
        setRecent((current) => {
          const next = [value, ...current.filter((item) => item !== value)].slice(0, 5)
          storeSet('vyra-market.recent', JSON.stringify(next))
          return next
        })
      }, [])

      // ponytail: AbortController 用于取消未完成的请求
      const loadAbortController = useRef(null)

      const alive = useRef(true)
      useEffect(() => () => { alive.current = false }, [])

      // A batch belongs to the plugin, not to this tab, so `running` is the runner's. Nothing to
      // release on unmount — the run keeps going and the next mount subscribes to its state.

      /** Read the configured sources; an empty list adopts our own market. */
      const loadSources = useCallback(async (adopt) => {
        const answer = await remote.pluginMarket.listIndexes()
        if (!alive.current) return
        if (!answer.ok) {          setSourcesFailure(answer.error.message)
          setSources(null)
          return
        }
        setSourcesFailure(null)
        let list = answer.value
        // The Veyra slot is one logical source whose URL follows the detected
        // region. The dshmarket.com catalogs are seeded once; removing one is
        // a choice and is not undone on a later load.
        const activeRegion = region.snapshot().active
        const targetVeyra = preferredVeyraSource(activeRegion)
        const seedState = storeGet('vyra-market.sources-seeded')
        const seeded = seedState === '2'
        const hasUrl = (url) => list.some((item) => item.url === url)
        const regionSources = activeRegion === 'overseas' ? VEYRA_OVERSEAS : VEYRA_DOMESTIC
        const hasRegionVeyra = list.some((item) => regionSources.includes(item.url))
        const otherRegionVeyra = list.some((item) => VEYRA_SOURCES.includes(item.url)
          && !regionSources.includes(item.url))
        const missingCatalogs = BUILTIN_CATALOGS.filter((url) => !hasUrl(url)
          && !(seedState === '1' && url === DSHMARKET_CATALOG))
        if (!seeded && missingCatalogs.length === 0) storeSet('vyra-market.sources-seeded', '2')
        const wantsVeyra = list.length === 0 || !hasRegionVeyra || otherRegionVeyra
        const wantsCatalogs = adopt && !seeded && missingCatalogs.length > 0
        if (wantsVeyra || wantsCatalogs) {
          const others = list.map((item) => item.url).filter((url) => !VEYRA_SOURCES.includes(url))
          const nextUrls = [...new Set([targetVeyra, ...others, ...(wantsCatalogs ? missingCatalogs : [])])]
          const added = await remote.pluginMarket.setIndexes(nextUrls)
          if (!alive.current) return
          if (added.ok) {
            if (wantsCatalogs) storeSet('vyra-market.sources-seeded', '2')
            const reread = await remote.pluginMarket.listIndexes()
            if (!alive.current) return
            list = reread.ok ? reread.value : []
          }
        }
        setSources(list)
        // The workbench shelf reads templates from the index this page already
        // opened, so a degraded page never guesses which edition to fetch.
        marketIndex.url = list.find((item) => item.url === activeUrl)?.url ?? list[0]?.url ?? null
        // Prefer the region's Veyra source; when the Host has no sources at
        // all, the built-in dsh.so browser is still a usable landing page.
        setActiveUrl((current) => {
          if (current === ALL_SOURCES_SOURCE.url || current === DSH_SO_SOURCE.url) return current
          if (list.some((item) => item.url === current)) return current
          const veyra = list.find((item) => VEYRA_SOURCES.includes(item.url))
          return veyra?.url ?? list[0]?.url ?? DSH_SO_SOURCE.url
        })
      }, [remote])

      /** Read the installed bundles: enabled state, removability, and read-only reason. */
      const loadBundles = useCallback(async () => {
        const answer = await remote.pluginManager.listBundles()
        if (!alive.current || !answer.ok) return
        const next = new Map(answer.value.map((bundle) => [bundle.name, bundle]))
        setBundles(next)
        // Keep an open details dialog on the same bundle's fresh facts; a
        // bundle removed meanwhile closes it rather than showing stale state.
        setInstalledDetail((current) => current === null ? null : (next.get(current.name) ?? null))
      }, [remote])

      /** Enable or disable any installed bundle, market-listed or not. */
      const toggleInstalled = useCallback(async (bundle) => {
        if (installedBusy !== null) return
        setInstalledBusy(bundle.name)
        setInstalledNotice(null)
        setInstalledRestartFailed(false)
        try {
          const answer = await remote.pluginManager.setBundleEnabled(bundle.name, bundle.enabled !== true)
          if (!alive.current) return
          if (!answer.ok) setInstalledNotice({ text: t('actionFailed', { reason: answer.error.message }), restart: false })
          else if (answer.value?.application === 'restart-required') setInstalledNotice({ text: t('restartNeeded'), restart: true })
          await loadBundles()
        } catch (error) {
          if (alive.current) setInstalledNotice({ text: t('actionFailed', { reason: String(error?.message ?? error) }), restart: false })
        } finally {
          if (alive.current) setInstalledBusy(null)
        }
      }, [installedBusy, loadBundles, remote, t])

      /** Remove an installed bundle after the explicit confirmation. */
      const uninstallInstalled = useCallback(async (bundle) => {
        if (installedBusy !== null) return
        setInstalledBusy(bundle.name)
        setInstalledNotice(null)
        setInstalledRestartFailed(false)
        setInstalledConfirm(null)
        try {
          const answer = await remote.pluginManager.removeBundle(bundle.name)
          if (!alive.current) return
          if (!answer.ok) setInstalledNotice({ text: t('actionFailed', { reason: answer.error.message }), restart: false })
          else if (answer.value?.application === 'restart-required') setInstalledNotice({ text: t('restartNeeded'), restart: true })
          setInstalledDetail(null)
          await loadBundles()
        } catch (error) {
          if (alive.current) setInstalledNotice({ text: t('actionFailed', { reason: String(error?.message ?? error) }), restart: false })
        } finally {
          if (alive.current) setInstalledBusy(null)
        }
      }, [installedBusy, loadBundles, remote, t])


      // A bundle can join a batch only when this profile could actually act on
      // it: read-only and missing bundles are not its to switch or remove.
      const installedSelectable = (bundle) => bundle.readOnlyReason === undefined && bundle.availability !== 'missing'

      const toggleInstalledPick = (bundle) => {
        setInstalledPicked((current) => {
          const next = new Set(current)
          if (next.has(bundle.name)) next.delete(bundle.name)
          else next.add(bundle.name)
          return next
        })
      }
      /**
       * Search every configured source at once. Each source answers its own
       * first page; duplicates collapse to the copy with the best state
       * (installed > available, then newest version), carrying every source
       * label that offered it. This is the "all sources" view, not a full
       * paginated merge.
       */
      /**
       * Merge the per-source answers of one "all sources" query. Both the
       * grow-in partial snapshots and the finished page go through this, so an
       * entry that arrives late lands exactly where a single pass would have
       * put it.
       */
      const buildAggregatePage = useCallback((query, results, perSource, overlay) => {
        const terms = searchTerms(query.text)
        const failures = results.filter((result) => result.error !== undefined)
        const merged = new Map()
        const stateWeight = (entry) => {
          const state = entryState(entry)
          return state === 'updatable' ? 4 : state === 'installed' ? 3 : state === 'provided' ? 2 : 1
        }
        const versionWeight = (entry) => String(presentedVersion(entry)?.version ?? '')
          .split(/[.+-]/).map((part) => Number.parseInt(part, 10) || 0)
        const betterVersion = (left, right) => {
          const a = versionWeight(left)
          const b = versionWeight(right)
          for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
            const diff = (a[i] ?? 0) - (b[i] ?? 0)
            if (diff !== 0) return diff > 0
          }
          return (presentedVersion(left)?.publishTimestamp ?? 0) > (presentedVersion(right)?.publishTimestamp ?? 0)
        }
        for (const result of results) {
          if (result.error !== undefined) continue
          for (const entry of result.page.entries) {
            const key = String(entry.name).toLowerCase()
            const current = merged.get(key)
            if (current === undefined) {
              merged.set(key, { ...entry, marketSourceLabel: result.label, marketSourceLabels: [result.label] })
              continue
            }
            const labels = [...new Set([...(current.marketSourceLabels ?? []), result.label])]
            if (stateWeight(entry) > stateWeight(current)
              || (stateWeight(entry) === stateWeight(current) && betterVersion(entry, current))) {
              merged.set(key, { ...entry, marketSourceLabel: result.label, marketSourceLabels: labels })
            } else {
              current.marketSourceLabels = labels
            }
          }
        }
        const entries = [...merged.values()]
        const metric = (entry, kind) => {
          const statistic = statsOfEntry(entry, overlay)
          return statistic === null ? undefined : statistic[kind]
        }
        if (terms.length > 0) {
          entries.sort((left, right) => dshSoScore(right, terms) - dshSoScore(left, terms)
            || stateWeight(right) - stateWeight(left)
            || (betterVersion(left, right) ? -1 : betterVersion(right, left) ? 1 : 0)
            || left.name.localeCompare(right.name))
        } else if (query.sort?.kind === 'published') {
          const sign = query.sort.direction === 'asc' ? 1 : -1
          entries.sort((left, right) => sign * ((presentedVersion(left)?.publishTimestamp ?? 0) - (presentedVersion(right)?.publishTimestamp ?? 0)))
        } else if (query.sort?.kind === 'key' && (query.sort.id === 'stars' || query.sort.id === 'downloads')) {
          // 需求3：聚合页也能按星标/下载量排序。数值来自条目自带或共享的
          // stats 叠加层；没有该指标的条目排在最后，不让它们抢占开头。
          const sign = query.sort.direction === 'asc' ? 1 : -1
          const id = query.sort.id
          entries.sort((left, right) => {
            const a = metric(left, id)
            const b = metric(right, id)
            if (a === undefined || b === undefined) return a === b ? 0 : a === undefined ? 1 : -1
            return sign * (a - b) || left.name.localeCompare(right.name)
          })
        }
        return {
          url: ALL_SOURCES_SOURCE.url,
          title: ALL_SOURCES_SOURCE.title,
          // 需求3：聚合视图自带这两个排序键，避免它只能按默认/相关度排序。
          metadata: {
            categories: {}, labels: {},
            sortKeys: {
              stars: { title: { en: 'Stars', zh: '星标' }, order: 'desc' },
              downloads: { title: { en: 'Downloads', zh: '下载量' }, order: 'desc' },
            },
          },
          fetchedAt: Date.now(),
          total: entries.length,
          nextOffset: null,
          sourceFailures: failures.map((result) => `${result.label}: ${result.error}`),
          perSource,
          entries,
        }
      }, [])

      const loadAggregate = useCallback(async (query, signal, onPartial) => {
        const hasQuery = String(query.text ?? '').trim() !== ''
        const perSource = hasQuery ? 60 : 20
        const hostSources = sources ?? []
        // Every source answers on its own; onPartial receives the results that
        // have landed so far so the list can fill in as sources reply instead
        // of waiting for the slowest one.
        const settled = []
        const publishPartial = () => {
          if (onPartial === undefined || signal?.aborted) return
          onPartial(settled.slice())
        }
        const tasks = hostSources.map(async (source) => {
          const label = marketSourceLabel(source, text, lang)
          try {
            const answer = await remote.pluginMarket.search(source.url, {
              ...query.text.trim() === '' ? {} : { text: query.text },
              sort: hasQuery ? { kind: 'relevance' } : { kind: 'index' },
              offset: 0, limit: perSource,
            })
            const result = answer.ok
              ? { source, label, page: answer.value }
              : { source, label, error: answer.error.message }
            settled.push(result)
            publishPartial()
            return result
          } catch (error) {
            const result = { source, label, error: String(error?.message ?? error) }
            settled.push(result)
            publishPartial()
            return result
          }
        })
        const dshSoTask = (async () => {
          const result = {
            source: DSH_SO_SOURCE,
            label: marketSourceLabel(DSH_SO_SOURCE, text, lang),
            page: dshSoPage(await loadDshSoData(false, signal), {
              text: query.text,
              sort: hasQuery ? { kind: 'relevance' } : { kind: 'index' },
              offset: 0, limit: perSource,
            }, 0, perSource),
          }
          settled.push(result)
          publishPartial()
          return result
        })().catch((error) => {
          const result = { source: DSH_SO_SOURCE, label: 'dsh.so', error: String(error?.message ?? error) }
          settled.push(result)
          publishPartial()
          return result
        })
        tasks.push(dshSoTask)
        const results = await Promise.all(tasks)
        if (signal?.aborted) throw new Error('aborted')
        const failures = results.filter((result) => result.error !== undefined)
        if (failures.length === results.length) {
          throw new Error(failures[0]?.error ?? 'all sources failed')
        }
        return buildAggregatePage(query, results, perSource, statsIndex)
      }, [sources, remote, text, lang, statsIndex])

      /** Load one page of a source, replacing the results it answers. */
      const loadRef = useRef(null)
      const load = useCallback(async (url, next, offset, limit, fetchedAt, depth = 0, refresh = false) => {
        // ponytail: 取消上一个未完成的请求，避免显示旧数据
        if (loadAbortController.current) {
          loadAbortController.current.abort()
        }
        loadAbortController.current = new AbortController()
        const signal = loadAbortController.current.signal

        // ponytail: 立即清空旧数据并显示加载状态，避免切换源时显示上一个市场的数据
        setListing({
          url, query: next, status: 'loading',
          value: offset === 0 ? null : (listing?.url === url ? listing.value : null),
          failure: null,
        })

        if (refresh) pageCache.clear()
        // The aggregate depends on the configured source list, so its key
        // carries that list; adding or removing a source changes the answer.
        const cacheUrl = url === ALL_SOURCES_SOURCE.url
          ? `${url}|${(sources ?? []).map((source) => source.url).join(',')}`
          : url
        const cacheKey = pageCacheKey(cacheUrl, next, offset, limit)
        const cached = refresh ? undefined : cachedPage(cacheKey, offset, fetchedAt)
        if (cached !== undefined) {
          // Answer the page we just showed instead of waiting for the Host to
          // repeat it. Installation state is refreshed by `changed` events.
          setListing((current) => {
            const kept = offset > 0 && current !== null && current.url === url && current.value !== null
              ? current.value.entries
              : []
            return { url, query: next, status: 'ready', failure: null, value: { ...cached, entries: [...kept, ...cached.entries] } }
          })
          return
        }

        try {
          let page
          if (url === ALL_SOURCES_SOURCE.url) {
            // Show each source's hits the moment it answers; the final sweep
            // below replaces the same list with the complete, merged answer.
            page = await loadAggregate(next, signal, (partial) => {
              if (signal.aborted || !alive.current) return
              const ready = partial.filter((result) => result.error === undefined)
              if (ready.length === 0) return
              setListing((current) => {
                // Keep the newest snapshot: a slower callback that lands after
                // a fuller one must not shrink the list back down.
                if (current !== null && current.url === url && current.status === 'ready'
                  && current.value !== null
                  && (current.value.sourcesDone ?? 0) >= ready.length) return current
                return {
                  url, query: next, status: 'ready', failure: null,
                  value: {
                    ...buildAggregatePage(next, partial, String(next.text ?? '').trim() === '' ? 20 : 60),
                    streamed: true, sourcesDone: ready.length,
                  },
                }
              })
            })
            if (signal.aborted || !alive.current) return
          } else if (url === DSH_SO_SOURCE.url) {
            // A built-in aggregator: its index is fetched and filtered here,
            // not by the Host, because the Host only reads format 1.
            const data = await loadDshSoData(refresh, signal)
            if (signal.aborted || !alive.current) return
            page = dshSoPage(data, next, offset, limit)
          } else {
            const answer = await remote.pluginMarket.search(url, {
              ...next.text.trim() === '' ? {} : { text: next.text },
              ...next.category === null ? {} : { category: next.category },
              sort: next.sort, offset, limit,
              ...fetchedAt === undefined ? {} : { fetchedAt },
              ...refresh ? { refresh: true } : {},
            })

            // ponytail: 请求被取消，不更新状态
            if (signal.aborted) return
            if (!alive.current) return

            if (!answer.ok) {
              setListing({ url, query: next, status: 'error', value: null, failure: answer.error.message })
              return
            }
            page = answer.value
            if (offset > 0 && page.fetchedAt !== fetchedAt) {
              if (depth < 1) await loadRef.current(url, next, 0, Math.max(offset + limit, PAGE), undefined, depth + 1)
              return
            }
          }
          rememberPage(cacheKey, page)
          setListing((current) => {
            const kept = offset > 0 && current !== null && current.url === url && current.value !== null
              ? current.value.entries
              : []
            return { url, query: next, status: 'ready', failure: null, value: { ...page, entries: [...kept, ...page.entries] } }
          })
        } catch (error) {
          if (signal.aborted) return
          if (!alive.current) return
          setListing({ url, query: next, status: 'error', value: null, failure: error.message || '请求失败' })
        }
      }, [remote, listing, loadAggregate, buildAggregatePage, sources, statsIndex])
      loadRef.current = load

      useEffect(() => { void loadSources(true) }, [loadSources])
      useEffect(() => { void loadBundles() }, [loadBundles])
      // Probe lazily when the market opens; a fresh cached answer skips it.
      useEffect(() => { void region.detect() }, [])
      // A region change swaps the Veyra index edition and invalidates pages
      // fetched through the old line. Probe start/finish notifications keep
      // the same active line, so they must not rewrite the source list.
      const lastRegion = useRef(region.snapshot().active)
      useEffect(() => region.subscribe((snapshot) => {
        if (snapshot.active === lastRegion.current) return
        lastRegion.current = snapshot.active
        pageCache.clear()
        void loadSources(false)
      }), [loadSources])
      // The stats overlay is independent of the active source and is shared by
      // every card; it never blocks the list.
      useEffect(() => {
        let live = true
        void loadStatsData().then((data) => {
          if (live && data !== null) setStatsIndex(data)
        })
        return () => { live = false }
      }, [])

      /**
       * 需求2：批量运行期间，宿主每完成一个子操作都会广播
       * `plugin-manager/changed`。逐个刷新列表既打断阅读又浪费请求，所以在
       * 队列运行中只记一个"脏"标记，等整批结束（见下方 effect）再统一刷新一次。
       * 单个操作（不在批量里）仍然即时刷新，行为不变。
       */
      const refreshPending = useRef(false)
      const reloadMarket = useCallback(() => {
        pageCache.clear()
        void loadBundles()
        if (view === 'installed') return
        setListing((current) => {
          if (current === null || current.status !== 'ready' || current.value === null) return current
          void load(current.url, current.query, 0, Math.max(current.value.entries.length, PAGE), undefined)
          return current
        })
      }, [view, loadBundles, load])

      // The Host announces every completed change, so a change made anywhere —
      // this tab, the Installed tab, or an agent — lands here too.
      useEffect(() => {
        const off = remote.$on('plugin-manager/changed', () => {
          // Every page carries the profile's install state; never answer a
          // change from a page cached before it.
          if (pumping || runner.get().running !== null) { refreshPending.current = true; return }
          reloadMarket()
        })
        return off
      }, [remote, reloadMarket])

      // 需求2：整批结束后统一刷新一次市场和已安装列表（若期间有变更被推迟）。
      useEffect(() => {
        if (running === null && job.queue.length === 0 && refreshPending.current) {
          refreshPending.current = false
          reloadMarket()
        }
      }, [running, job.queue.length, reloadMarket])

      useEffect(() => {
        if (activeUrl !== null) void load(activeUrl, query, 0, PAGE, undefined)
      }, [activeUrl])

      // Typing is debounced. The effect reads the listing and loader through
      // refs, so a page settling mid-typing does not restart the pause and the
      // query never waits on events it has nothing to do with.
      const liveRef = useRef(null)
      liveRef.current = { listing, load, query }
      useEffect(() => {
        if (view === 'installed' || draft === query.text) return undefined
        const timer = setTimeout(() => {
          const live = liveRef.current
          const next = withText(live.query, draft)
          setQuery(next)
          rememberQuery(next.text)
          if (live.listing === null) return
          // A typed query is answered by every source at once: the user never
          // has to notice that the current source came back empty and switch.
          // Browsing an empty query stays on the source the user picked.
          const target = String(draft).trim() === '' ? live.listing.url : ALL_SOURCES_SOURCE.url
          void live.load(target, next, 0, PAGE, undefined)
        }, TEXT_DELAY_MS)
        return () => { clearTimeout(timer) }
      }, [draft, query.text, rememberQuery, view])

      const entries = listing === null || listing.value === null ? [] : listing.value.entries

      // Match every market entry to the profile's bundles, not just entries
      // whose package name happens to equal the bundle name. This is what
      // stops an entry from another source offering Install for a plugin that
      // is already on disk under a scoped or mirrored name.
      //
      // 根治改名问题：无论宿主报的是 installed / update-available / 其它状态，
      // 只要这条目匹配到了本地 bundle，就把 bundle 的真实版本写进 installedVersion。
      // entryState/updateTarget 才能用版本比对兜底（宿主对改名插件永远不标
      // update）。同时保留 bundle 的包名，让"旧名 bundle、新名条目"能按旧名卸载。
      const bundleOf = useMemo(() => buildBundleIndex(bundles), [bundles])
      const liveEntries = useMemo(() => entries.map((entry) => {
        const bundle = bundleOf(entry)
        if (bundle === undefined || bundle.installed === false) return entry
        const status = entry.installation?.status
        const installation = {
          ...(status !== undefined && status !== 'not-installed' ? entry.installation : { status: 'installed' }),
          installedVersion: bundle.version,
          installedName: bundle.name,
        }
        return { ...entry, installation }
      }), [entries, bundleOf])

      // The installed view is independent of any market source: every bundle
      // the Host reports, including ones installed by hand or by another
      // market, and the ones the client ships.
      const installedBundles = useMemo(() => {
        const rank = (bundle) => bundle.installed === true
          ? 0
          : bundle.availability === 'installation' || bundle.official === true || bundle.optional === true ? 1 : 2
        return [...bundles.values()]
          // `listBundles` also names on-demand catalog entries that are not
          // installed. They belong to discovery, not to this tab; a shipped
          // bundle (`installation`) and a profile dependency (`profile` or
          // `installed`) do. An old Host without `availability` keeps its
          // official/optional entries.
          .filter((bundle) => bundle.installed === true
            || bundle.availability === 'profile'
            || bundle.availability === 'installation'
            || (bundle.availability === undefined && (bundle.official === true || bundle.optional === true)))
          .sort((left, right) => rank(left) - rank(right) || left.name.localeCompare(right.name))
      }, [bundles])
      const installedEnabled = installedBundles.filter((bundle) => bundle.enabled === true).length

      // The Installed view selects profile bundles, which no market listing has
      // to describe: each becomes an entry already marked installed, so the
      // shared plan offers enable/disable/uninstall and never an install.
      const installedPlan = useMemo(() => planBulk(
        installedBundles
          .filter((bundle) => installedPicked.has(bundle.name))
          .map((bundle) => ({
            entry: { name: bundle.name, title: {}, versions: [], installation: { status: 'installed' } },
            bundle,
          })),
      ), [installedBundles, installedPicked])
      const installedFiltered = useMemo(() => {
        const terms = draft.toLowerCase().trim().split(/\s+/).filter(Boolean)
        if (terms.length === 0) return installedBundles
        return installedBundles.filter((bundle) => {
          const haystack = [
            bundle.name,
            bundleTitle(bundle, lang),
            bundleDescription(bundle, lang),
            bundle.source ?? '',
            bundle.availability ?? '',
          ].join(' ').toLowerCase()
          return terms.every((term) => haystack.includes(term))
        })
      }, [installedBundles, draft, lang])
      // DSH's own bundles stay at the bottom under their own heading; a
      // profile dependency is the person's plugin, a shipped one is the client.
      const installedGroups = useMemo(() => ({
        profile: installedFiltered.filter((bundle) => bundle.installed === true),
        bundled: installedFiltered.filter((bundle) => bundle.installed !== true),
      }), [installedFiltered])

      // ponytail: 快捷筛选 - 根据 quickFilter 过滤条目
      const filteredEntries = useMemo(() => {
        if (quickFilter === 'installed') {
          return liveEntries.filter((entry) => {
            const state = entryState(entry)
            return state === 'installed' || state === 'updatable' || state === 'provided'
          })
        }
        if (quickFilter === 'updatable') {
          return liveEntries.filter((entry) => entryState(entry) === 'updatable')
        }
        if (quickFilter === 'notInstalled') {
          return liveEntries.filter((entry) => entryState(entry) === 'available')
        }
        return liveEntries
      }, [liveEntries, quickFilter])

      // 需求4：一键翻译当前页的英文描述。跳过已是中文的；命中缓存的直接用；
      // 只对未缓存的英文原文发请求。先整批交给宿主（一次请求），失败再逐条浏览器兜底；
      // 译文按 from 回填，不依赖返回顺序。
      const translatePage = useCallback(async () => {
        if (translating) return
        const cache = readTranslationCache()
        const pending = [...new Set(filteredEntries
          .map((entry) => descriptionSource(entry))
          .filter((original) => original !== '' && !hasCjk(original) && cache[original] === undefined))]
        if (pending.length === 0) { setTranslations(cache); return }
        setTranslating(true)
        setTranslateProgress(`0/${pending.length}`)
        const next = { ...cache }
        try {
          let hostOk = false
          try {
            const rows = await translateViaHost(pending)
            for (const row of rows) {
              if (row.text && hasCjk(row.text)) next[row.from] = row.text
            }
            hostOk = true
          } catch {
            hostOk = false
          }
          const left = pending.filter((original) => next[original] === undefined)
          if (!hostOk || left.length > 0) {
            // shortcut: 宿主整批失败时退回逐条 3 路并发；只用于降级路径
            let done = pending.length - left.length
            const queue = [...left]
            const worker = async () => {
              for (;;) {
                const original = queue.shift()
                if (original === undefined) return
                const translated = await translateText(original)
                done += 1
                if (translated !== '') next[original] = translated
                if (alive.current) {
                  setTranslations({ ...next })
                  setTranslateProgress(`${done}/${pending.length}`)
                }
              }
            }
            await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker))
          }
          // 一条都没译出来 = 引擎全不可用（常见是免费额度用尽），必须让用户看见，
          // 否则只看到"翻过了但列表没变"。
          if (pending.every((original) => next[original] === undefined) && alive.current) {
            setTranslateFailed(true)
          }
        } finally {
          writeTranslationCache(next)
          if (alive.current) { setTranslations(next); setTranslating(false); setTranslateProgress('') }
        }
      }, [translating, filteredEntries])

      const declarations = listing === null || listing.value === null ? undefined : listing.value.metadata
      const aggregateNote = listing === null || listing.value === null || listing.value.perSource === undefined
        ? null
        : t('aggregateNote', { n: listing.value.perSource })
      // Every source the aggregate asks: the configured ones plus dsh.so.
      const sourceCount = (sources ?? []).length + 1
      // A streamed aggregate shows its first hits as soon as one source
      // answers; this says the rest are still arriving.
      const aggregateStreaming = listing === null || listing.value === null
        || listing.value.streamed !== true || listing.status !== 'ready'
        ? false
        : (listing.value.sourcesDone ?? 0) < sourceCount
      const aggregateFailures = listing === null || listing.value === null ? [] : (listing.value.sourceFailures ?? [])
      const categories = useMemo(() => {
        if (declarations === undefined) return []
        const collator = new Intl.Collator(lang)
        return Object.entries(declarations.categories)
          .map(([id, declaration]) => ({ id, title: text(declaration.title) }))
          .sort((left, right) => collator.compare(left.title, right.title))
      }, [declarations, lang, text])

      const selected = useMemo(() => filteredEntries
        .filter((entry) => picked.has(entry.name))
        .map((entry) => ({ entry, bundle: bundleOf(entry) })), [filteredEntries, picked, bundleOf])
      const plan = useMemo(() => planBulk(selected), [selected])

      // ponytail: 收集所有可更新的插件（用于"全部更新"按钮）
      const allUpdatable = useMemo(() => {
        return filteredEntries
          .filter((entry) => entryState(entry) === 'updatable')
          .map((entry) => ({ entry, bundle: bundleOf(entry) }))
      }, [filteredEntries, bundleOf])

      /** Apply a query everywhere at once: field, state, and loaded results. */
      const search = useCallback((next) => {
        setQuery(next)
        setDraft(next.text)
        if (listing !== null) void load(listing.url, next, 0, PAGE, undefined)
      }, [listing, load])

      /** Switch sources: category ids are source-local, so clear that filter. */
      const switchSource = useCallback((url) => {
        setQuery((current) => ({
          ...current,
          category: null,
          // Numeric sort keys are mostly source-local. The aggregate now knows
          // stars and downloads (需求3), so only those survive the switch; any
          // other key the previous source declared falls back to default.
          ...(url === ALL_SOURCES_SOURCE.url && current.sort.kind === 'key'
            && current.sort.id !== 'stars' && current.sort.id !== 'downloads'
            ? { sort: { kind: 'index' } } : {}),
        }))
        setActiveUrl(url)
      }, [])

      /**
       * Copy a failure's text, so it can be pasted into a report. The clipboard
       * is optional (an insecure origin has none), so a refusal is swallowed
       * rather than thrown at a person who only pressed a tag.
       * @param {string} name - the entry whose failure this is.
       * @param {string} reason - the text to copy.
       */
      const copyFailure = useCallback(async (name, reason) => {
        try {
          await navigator.clipboard.writeText(reason)
          setCopied(name)
          setTimeout(() => { if (alive.current) setCopied((current) => current === name ? null : current) }, 1600)
        } catch {
          /* No clipboard here; the tag's tooltip still shows the whole text. */
        }
      }, [])

      /** Clear one entry's failure tag once it has been read. */
      const clearFailure = useCallback((name) => {
        const current = runner.get().failures
        if (!current.has(name)) return
        const next = new Map(current)
        next.delete(name)
        runner.update({ failures: next })
      }, [])

      /**
       * Start a batch. The runner outlives this tab, so the run continues if the page is
       * switched; the confirm dialog is settled here because its work is now under way.
       * @param {ReadonlyArray<object>} list - orders from {@link orders}.
       */
      const start = useCallback((list) => {
        setConfirm(null)
        enqueue(list, remote, t)
      }, [remote, t])

      // The selection exists to describe what the one batch would touch, so it clears
      // when the batch ends — whichever page is on screen at the time. A pause
      // between queued items (running is null while the next starts) is not the
      // end: only a finished queue with nothing left running clears the picks,
      // so adding more while a batch runs never wipes the selection.
      const wasBusy = useRef(false)
      useEffect(() => {
        const busyNow = running !== null || job.queue.length > 0
        if (wasBusy.current && !busyNow) setPicked(new Set())
        wasBusy.current = busyNow
      }, [running, job.queue.length])

      // Every hook runs before any early return, so the count never changes
      // between the first render and the loaded one (React error #310).
      const loadingPage = listing !== null && listing.status === 'loading'

      useEffect(() => {
        if (!refreshed) return undefined
        const timer = setTimeout(() => setRefreshed(false), 2500)
        return () => clearTimeout(timer)
      }, [refreshed])
      const sourceMenu = useMenu(menu === 'source', () => { setMenu(null) })
      const categoryMenu = useMenu(menu === 'category', () => { setMenu(null) })
      const sortMenu = useMenu(menu === 'sort', () => { setMenu(null) })
      // The built-in dsh.so browser is always available. User-configured
      // indexes keep the order set in "Manage market sources"; the drag handle
      // there writes that order straight into the profile.
      const orderedSources = [ALL_SOURCES_SOURCE, ...(sources ?? []), DSH_SO_SOURCE]
      const active = orderedSources.find((source) => source.url === activeUrl)
      const market = active === undefined
        ? (activeUrl ?? t('noSources'))
        : marketSourceLabel(active, text, lang)
      const pagePicked = filteredEntries.length > 0 && filteredEntries.every((entry) => picked.has(entry.name))
      const directed = query.sort.kind === 'published' || query.sort.kind === 'key'
      const buildable = plan.install.length + plan.update.length
      const currentCategory = query.category === null
        ? t('allCategories')
        : (categories.find((category) => category.id === query.category)?.title ?? t('allCategories'))
      const installedCount = liveEntries.filter((entry) => {
        const state = entryState(entry)
        return state === 'installed' || state === 'updatable' || state === 'provided'
      }).length
      const updatesCount = liveEntries.filter((entry) => entryState(entry) === 'updatable').length

      if (sources === null && sourcesFailure === null) {
        return h('div', { className: 'vpm-page' },
          h('div', { className: 'vpm-page-inner' },
            h('div', { className: 'vpm-state' },
              h('span', { className: 'vpm-spin' }),
              h('p', { className: 'vpm-state-title' }, t('loadingTitle')),
              h('p', { className: 'vpm-state-body' }, t('loadingBody')))))
      }
      if (sourcesFailure !== null) {
        return h('div', { className: 'vpm-page' },
          h('div', { className: 'vpm-page-inner' },
            h('div', { className: 'vpm-state' },
              h('span', { className: 'vpm-state-mark' }, h(BoxIcon, { size: 24 })),
              h('p', { className: 'vpm-state-title', role: 'alert' }, t('sourceFailed')),
              h('p', { className: 'vpm-state-body' }, sourcesFailure),
              h('button', { className: 'vpm-btn', onClick: () => { setSourcesFailure(null); void loadSources(true) } }, t('retry')))))
      }

      const rows = []
      if (outcome !== null) {
        rows.push(h('p', {
          key: 'outcome', role: 'status',
          className: `vpm-bar${outcome.failed > 0 ? ' error' : ''}`,
        }, [
          outcome.canceled ? t('canceled', { n: outcome.skipped }) : null,
          t('done', { ok: outcome.ok }),
          outcome.failed === 0 ? null : t('failed', { n: outcome.failed }),
          outcome.restart === 0 ? null : t('needRestart', { n: outcome.restart }),
          outcome.builds === 0 ? null : t('needBuilds', { n: outcome.builds }),
          outcome.failed === 0 ? null : t('failureHint'),
        ].filter(Boolean)))
      }
      if (running !== null) {
        // A visible progress bar, not a fake percentage: the Host does not
        // report one, so `done/total` is the queue position and the phase is
        // what the Host is actually doing.
        const pct = running.total === 0 ? 0 : Math.min(100, Math.round((running.done / running.total) * 100))
        const elapsed = Math.max(0, Math.round((clock - (running.startedAt ?? clock)) / 1000))
        const phase = running.phase === undefined ? '' : t(`phase_${running.phase}`)
        // A long queue is collapsed by default (QUEUE_AUTO_OPEN): expanded, its
        // list would push the whole page — cards included — down and out of
        // reach, since only the card area scrolls.
        const queueShown = (queueOpen ?? job.queue.length <= QUEUE_AUTO_OPEN) && job.queue.length > 0
        rows.push(h('div', {
          key: 'running', role: 'status', className: 'vpm-bar',
          style: { flexDirection: 'column', alignItems: 'stretch', gap: '7px' },
        },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
            h('span', { className: 'vpm-spin' }),
            h('span', { className: 'vpm-ellipsis', style: { flex: 1, minWidth: '140px' } },
              `${t('progress', { action: actionLabel(t, running.action), done: running.done, total: running.total })} — ${running.name}`),
            phase === '' ? null : h('span', { className: 'vpm-tag' }, phase),
            h('span', { className: 'vpm-meta' }, t('elapsed', { n: elapsed })),
            job.queue.length === 0 ? null : h('button', {
              className: 'vpm-btn small', 'aria-expanded': queueShown,
              onClick: () => { setQueueOpen(!queueShown) },
            },
              t('queue', { n: job.queue.length }),
              h('span', { className: `vpm-caret${queueShown ? ' on' : ''}` }, h(ChevronIcon, { size: 11 }))),
            h('button', {
              className: 'vpm-btn small', disabled: job.canceling || job.cancel,
              onClick: () => { runner.requestCancel(remote, t) },
            }, t(job.canceling || job.cancel ? 'canceling' : 'cancelRun')),
            h('button', {
              className: 'vpm-btn small',
              onClick: () => { setShowLog((value) => !value) },
            }, t(showLog ? 'logHide' : 'logShow'))),
          h('div', { className: 'vpm-progress' },
            h('span', { style: { width: `${pct}%` } })),
          job.cancelNotice ? h('p', { className: 'vpm-meta', style: { margin: 0, color: 'var(--dsw-alias-state-warn-primary)' } }, job.cancelNotice) : null,
          queueShown && job.queue.length > 0 ? h('div', { className: 'vpm-queue' },
            job.queue.map((order, index) => h('div', { key: `${order.entry.name}-${index}`, className: 'vpm-queue-item' },
              h('span', { className: 'vpm-queue-name' }, `${actionLabel(t, order.action)} · ${order.entry.name}`),
              h('button', {
                className: 'vpm-queue-remove', 'aria-label': t('removeQueued'),
                onClick: () => { runner.removeQueued(index) },
              }, '×')))): null,
          showLog ? h('pre', { className: 'vpm-log' }, running.log === undefined || running.log === '' ? t('logEmpty') : running.log) : null))
      }
      if (picked.size > 0) {
        const bulk = []
        if (buildable > 0) bulk.push(h('button', {
          key: 'apply', className: 'vpm-btn primary',
          // An update is confirmed as one, so the dialog names the versions
          // being replaced rather than only what will be installed.
          onClick: () => { setConfirm({ action: plan.install.length === 0 ? 'update' : 'install', orders: orders(plan, plan.install.length === 0 ? 'update' : 'install') }) },
        }, t('bulkApply', { n: buildable })))
        if (plan.uninstall.length > 0) bulk.push(h('button', {
          key: 'remove', className: 'vpm-btn small',
          onClick: () => { setConfirm({ action: 'uninstall', orders: orders(plan, 'uninstall') }) },
        }, t('bulkUninstall', { n: plan.uninstall.length })))
        if (plan.enable.length > 0) bulk.push(h('button', {
          key: 'enable', className: 'vpm-btn',
          onClick: () => { start(orders(plan, 'enable')) },
        }, t('bulkEnable', { n: plan.enable.length })))
        if (plan.disable.length > 0) bulk.push(h('button', {
          key: 'disable', className: 'vpm-btn',
          onClick: () => { start(orders(plan, 'disable')) },
        }, t('bulkDisable', { n: plan.disable.length })))
        bulk.push(h('button', {
          key: 'clear', className: 'vpm-btn',
          onClick: () => { setPicked(new Set()) },
        }, t('clear')))
        // The same guard as the queue: a wide selection keeps one summary line
        // and the row of actions, and only the full list of names folds away.
        rows.push(h('div', { key: 'bulk', className: 'vpm-bar bulk' },
          h('div', { style: { flex: 1, minWidth: '150px', fontWeight: 600, display: 'flex' } },
            h('button', {
              className: 'vpm-summary-toggle', 'aria-expanded': bulkOpen,
              onClick: () => { setBulkOpen((value) => !value) },
            },
              t(bulkOpen ? 'selected' : 'selectedMore', { n: picked.size }),
              picked.size <= 3 ? null : h('span', { className: `vpm-caret${bulkOpen ? ' on' : ''}` }, h(ChevronIcon, { size: 11 })))),
          h('div', { className: 'vpm-bulk-actions' }, bulk),
          bulkOpen && picked.size > 3 ? h('p', { className: 'vpm-bulk-names' },
            selected.map(({ entry }) => entry.name).join(' · ')) : null))
      }

      const installedCard = (bundle) => h(InstalledCard, {
        key: bundle.name, bundle, lang, t,
        busy: installedBusy === bundle.name,
        batch: installedBatch,        picked: installedPicked.has(bundle.name),
        pickable: installedSelectable(bundle),
        onPick: toggleInstalledPick,
        // In batch mode a card click selects instead of opening the dialog:
        // opening Details is what the person is not doing right now.
        onDetails: installedBatch ? () => { if (installedSelectable(bundle)) toggleInstalledPick(bundle) } : setInstalledDetail,
        onToggle: toggleInstalled,
        onUninstall: (target) => { setInstalledConfirm(target) },
      })

      // The bar describes the batch before it runs, using the same plan the
      // market view uses, so both views agree on what an action would touch.
      const installedSelectableList = installedFiltered.filter(installedSelectable)
      const installedAllPicked = installedSelectableList.length > 0
        && installedSelectableList.every((bundle) => installedPicked.has(bundle.name))
      const installedBar = installedBatch !== true ? null : h('div', { className: 'vpm-bar bulk' },
        h('span', { className: 'vpm-meta' }, t('selected', { n: installedPicked.size })),
        h('div', { className: 'vpm-bulk-actions' },
          h('button', {
            key: 'all', className: 'vpm-btn small',
            onClick: () => {
              setInstalledPicked(installedAllPicked
                ? new Set()
                : new Set(installedSelectableList.map((bundle) => bundle.name)))
            },
          }, t('selectAllInstalled')),
          installedPlan.enable.length === 0 ? null : h('button', {
            key: 'enable', className: 'vpm-btn',
            onClick: () => { start(orders(installedPlan, 'enable')) },
          }, t('bulkEnable', { n: installedPlan.enable.length })),
          installedPlan.disable.length === 0 ? null : h('button', {
            key: 'disable', className: 'vpm-btn',
            onClick: () => { start(orders(installedPlan, 'disable')) },
          }, t('bulkDisable', { n: installedPlan.disable.length })),
          installedPlan.uninstall.length === 0 ? null : h('button', {
            key: 'uninstall', className: 'vpm-btn small',
            onClick: () => { setInstalledConfirm({ batch: orders(installedPlan, 'uninstall') }) },
          }, t('bulkUninstall', { n: installedPlan.uninstall.length })),
          installedPicked.size === 0 ? null : h('button', {
            key: 'clear', className: 'vpm-btn small',
            onClick: () => { setInstalledPicked(new Set()) },
          }, t('clearSelection'))))

      // What an Agent session can do with this market. Folded by default: one
      // line under the description, so the list still starts near the top.
      const hints = AGENT_HINTS[lang] ?? AGENT_HINTS.en
      const copyHint = async (hint) => {
        try {
          await navigator.clipboard.writeText(hint.prompt)
          setAgentCopyFailed(false)
          setAgentCopied(hint.key)
          setTimeout(() => {
            if (!alive.current) return
            setAgentCopied((current) => (current === hint.key ? null : current))
          }, 2200)
        } catch {
          // No clipboard (an insecure origin has none): the prompt is on screen
          // and can still be selected by hand.
          setAgentCopied(null)
          setAgentCopyFailed(true)
        }
      }
      const agentBlock = h('div', { className: 'vpm-agent' },
        h('button', {
          className: 'vpm-agent-head', 'aria-expanded': agentOpen,
          onClick: () => { setAgentOpen((value) => !value) },
        },
          h('span', { className: 'vpm-agent-mark' }, h(SlidersIcon, { size: 12 })),
          h('span', { className: 'vpm-agent-title' }, t('agentTitle')),
          h('span', { className: `vpm-caret${agentOpen ? ' on' : ''}` }, h(ChevronIcon, { size: 11 }))),
        agentOpen ? h('div', { className: 'vpm-agent-body' },
          h('p', { className: 'vpm-agent-lead' }, t('agentLead')),
          h('div', { className: 'vpm-agent-uses' }, hints.map((hint) => h('div', { key: hint.key, className: 'vpm-agent-use' },
            h('button', {
              className: 'vpm-agent-use-main', title: hint.prompt,
              onClick: () => { void copyHint(hint) },
            },
              h('span', { className: 'vpm-agent-use-label' }, hint.label),
              h('span', { className: 'vpm-agent-use-prompt' }, `“${hint.prompt}”`)),
            h('button', {
              className: 'vpm-agent-copy',
              'aria-label': `${t('agentCopy')} · ${hint.label}`,
              onClick: () => { void copyHint(hint) },
              }, agentCopied === hint.key ? t('agentCopied') : t('agentCopy'))))),
          h('p', { className: 'vpm-agent-status', role: 'status' },
            agentCopied === null ? (agentCopyFailed ? t('agentCopyFailed') : '') : t('agentCopied'))) : null)

      return h('div', { className: 'vpm-page' },
        h('div', { className: 'vpm-page-inner' },
        h('header', { className: 'vpm-hero' },
          h('div', { className: 'vpm-hero-copy' },
            h('div', { className: 'vpm-eyebrow' }, t('eyebrow')),
            h('h2', { className: 'vpm-title' }, t('title')),
            h('p', { className: 'vpm-subtitle' }, t('subtitle')),
            agentBlock,
            h('div', { className: 'vpm-summary' },
              view === 'workbench'
                // The shelf draws `wbShelfLead` itself, under its heading; the
                // hero names this segment instead of repeating that sentence.
                ? t('viewWorkbench')
                : view === 'installed'
                  ? t('installedSummary', {
                    total: installedBundles.length,
                    enabled: installedEnabled,
                    disabled: installedBundles.length - installedEnabled,
                  })
                  : t('summary', { total: liveEntries.length, installed: installedCount, updates: updatesCount })),
            h('div', { className: 'vpm-segment', role: 'tablist', 'aria-label': t('title') },
              h('button', {
                className: `vpm-segment-item${view === 'market' ? ' on' : ''}`,
                role: 'tab', 'aria-selected': view === 'market',
                onClick: () => { setView('market'); setDraft(query.text); setInstalledNotice(null) },
              }, t('viewMarket')),
              h('button', {
                className: `vpm-segment-item${view === 'workbench' ? ' on' : ''}`,
                role: 'tab', 'aria-selected': view === 'workbench',
                onClick: () => { setView('workbench'); setDraft(''); setInstalledNotice(null) },
              }, t('viewWorkbench')),
              // The installed list is this tab's whole content now; the count
              // lives in the summary line above instead of the label.
              h('button', {
                className: `vpm-segment-item${view === 'installed' ? ' on' : ''}`,
                role: 'tab', 'aria-selected': view === 'installed',
                onClick: () => { setView('installed'); setDraft(''); setInstalledNotice(null); void loadBundles() },
              }, t('viewInstalled')))),
          h('div', { className: 'vpm-hero-actions' },
            h('button', {
              className: `vpm-btn${activeUrl === ALL_SOURCES_SOURCE.url ? ' primary' : ''}`,
              'aria-pressed': activeUrl === ALL_SOURCES_SOURCE.url,
              onClick: () => {
                switchSource(activeUrl === ALL_SOURCES_SOURCE.url
                  ? preferredVeyraSource(region.snapshot().active)
                  : ALL_SOURCES_SOURCE.url)
              },
            }, t('crossSource')),
            view === 'market' ? h('button', {
              className: 'vpm-btn', disabled: translating || filteredEntries.length === 0,
              title: t('translateHint'),
              onClick: () => { setTranslateFailed(false); void translatePage() },
            }, translating ? `${t('translating')} ${translateProgress}`.trim() : (translateFailed ? t('translateFailed') : t('translate'))) : null,
            h('div', { className: 'vpm-search' },
              h('span', { className: 'vpm-search-icon' }, h(SearchIcon, {})),
              h('input', {
                type: 'search', value: draft, spellCheck: false,
                placeholder: view === 'installed' ? t('searchInstalled') : t('search'),
                'aria-label': view === 'installed' ? t('searchInstalled') : t('search'),
                list: view === 'installed' ? undefined : 'vpm-recent-searches',
                onChange: (event) => { setDraft(event.target.value) },
              }),
              // A native suggestion list: the browser/Electron draws and filters it, so no custom
              // dropdown state, no positioning code, and it still works on a fresh profile.
              recent.length === 0 ? null : h('datalist', { id: 'vpm-recent-searches' },
                recent.map((term) => h('option', { key: term, value: term }))),
              h('button', {
                className: 'vpm-icon-btn', title: t('refresh'), 'aria-label': t('refresh'),
                disabled: view === 'market' && (listing === null || loadingPage),
                onClick: async () => {
                  if (view === 'installed') {
                    await loadBundles()
                    setRefreshed(true)
                    return
                  }
                  if (listing === null) return
                  try {
                    // refresh=true 让 Host 绕过十分钟的索引缓存；顺带刷新安装状态。
                    await load(listing.url, query, 0, PAGE, undefined, 0, true)
                    await loadBundles()
                    setRefreshed(true)
                  } catch {
                    // load 已经把失败写进 listing.failure
                  }
                },
              }, h(RefreshIcon, {})),
              refreshed ? h('span', { className: 'vpm-meta' }, lang === 'zh' ? '已刷新' : 'Refreshed') : null))),
        h('div', { className: 'vpm-toolbar' },
          view === 'market' ? h(React.Fragment, null,
          h('div', { style: { position: 'relative', display: 'flex' }, ref: sourceMenu },
            h('button', {
              className: 'vpm-source-btn', 'aria-haspopup': 'menu', 'aria-expanded': menu === 'source',
              onClick: () => { setMenu(menu === 'source' ? null : 'source') },
            }, h('span', { className: 'vpm-ellipsis' }, market), h(ChevronIcon, {})),
            menu !== 'source' ? null : h('div', { className: 'vpm-menu', role: 'menu' },
              orderedSources.map((source) => h('button', {
                key: source.url, role: 'menuitem', title: source.builtin === true ? undefined : source.url,
                className: `vpm-menu-item${source.url === activeUrl ? ' on' : ''}`,
                onClick: () => { setMenu(null); switchSource(source.url) },
              }, marketSourceLabel(source, text, lang))),
              h('div', { className: 'vpm-menu-sep' }),
              h('button', {
                role: 'menuitem', className: 'vpm-menu-item',
                onClick: () => { setMenu(null); setSourcesOpen(true) },
              }, h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } }, h(SlidersIcon, {}), t('manageSources'))),
              h('div', { className: 'vpm-menu-sep' }),
              // A toggle, not a checkbox input: one row in a menu, no extra layout.
              h('button', {
                role: 'menuitemcheckbox', 'aria-checked': autoCheckOn, className: 'vpm-menu-item',
                onClick: () => {
                  const next = !autoCheckOn
                  setAutoCheckOn(next)
                  storeSet('vyra-market.autoCheck', next ? 'on' : 'off')
                  setMenu(null)
                },
              }, `${autoCheckOn ? '✓ ' : ''}${lang === 'zh' ? '启动时检查更新' : 'Check updates at startup'}`))),
          // Status and category live in the same row as source and sort now;
          // the old two full-width pill rows pushed the cards down.
          h('div', { className: 'vpm-segment sm', role: 'group', 'aria-label': t('all') },
            [
              { value: null, label: t('all') },
              { value: 'installed', label: t('onlyInstalled') },
              { value: 'updatable', label: t('onlyUpdatable') },
              { value: 'notInstalled', label: t('onlyNotInstalled') },
            ].map((option) => h('button', {
              key: String(option.value),
              className: `vpm-segment-item${quickFilter === option.value ? ' on' : ''}`,
              'aria-pressed': quickFilter === option.value,
              onClick: () => { setQuickFilter(option.value); setPicked(new Set()) },
            }, option.label))),
          activeUrl !== ALL_SOURCES_SOURCE.url && categories.length > 0 ? h('div', { style: { position: 'relative', display: 'flex' }, ref: categoryMenu },
            h('button', {
              className: 'vpm-btn', 'aria-haspopup': 'menu', 'aria-expanded': menu === 'category',
              onClick: () => { setMenu(menu === 'category' ? null : 'category') },
            }, h('span', { className: 'vpm-ellipsis', style: { maxWidth: '150px' } }, `${t('category')}: ${currentCategory}`), h(ChevronIcon, {})),
            menu !== 'category' ? null : h('div', { className: 'vpm-menu right scroll', role: 'menu' },
              h('button', {
                role: 'menuitemradio', 'aria-checked': query.category === null,
                className: `vpm-menu-item${query.category === null ? ' on' : ''}`,
                onClick: () => { setMenu(null); search({ ...query, category: null }) },
              }, t('allCategories')),
              categories.map((category) => h('button', {
                key: category.id, role: 'menuitemradio', 'aria-checked': query.category === category.id,
                className: `vpm-menu-item${query.category === category.id ? ' on' : ''}`,
                onClick: () => { setMenu(null); search({ ...query, category: category.id }) },
              }, category.title)))) : null,
          h('div', { style: { position: 'relative', display: 'flex' }, ref: sortMenu },
            h('button', {
              className: 'vpm-btn', 'aria-haspopup': 'menu', 'aria-expanded': menu === 'sort',
              onClick: () => { setMenu(menu === 'sort' ? null : 'sort') },
            }, t('sortBy'), h(ChevronIcon, {})),
            menu !== 'sort' ? null : h('div', { className: 'vpm-menu right', role: 'menu' },
              [
                { kind: 'index', label: t('sortIndex') },
                ...draft.trim() === '' ? [] : [{ kind: 'relevance', label: t('sortRelevance') }],
                { kind: 'published', label: t('sortPublished') },
                // A source may declare numeric sort keys (ours writes stars
                // and downloads); the Host and the dsh.so adapter both honour
                // `{ kind: 'key', id }`.
                ...Object.entries(declarations?.sortKeys ?? {}).map(([id, declaration]) => ({
                  kind: 'key', id, direction: declaration.order, label: text(declaration.title),
                })),
              ].map((option) => h('button', {
                key: option.kind === 'key' ? `key-${option.id}` : option.kind,
                role: 'menuitemradio',
                'aria-checked': query.sort.kind === option.kind && (option.kind !== 'key' || query.sort.id === option.id),
                className: `vpm-menu-item${query.sort.kind === option.kind && (option.kind !== 'key' || query.sort.id === option.id) ? ' on' : ''}`,
                onClick: () => {
                  setMenu(null)
                  search({
                    ...query,
                    sort: option.kind === 'published'
                      ? { kind: 'published', direction: 'desc' }
                      : option.kind === 'key'
                        ? { kind: 'key', id: option.id, direction: option.direction ?? 'desc' }
                        : { kind: option.kind },
                  })
                },
              }, option.label)))),
          directed ? h('button', {
            className: 'vpm-btn',
            onClick: () => { search({ ...query, sort: { ...query.sort, direction: query.sort.direction === 'asc' ? 'desc' : 'asc' } }) },
          }, t('switchDirection', { dir: t(query.sort.direction === 'asc' ? 'ascending' : 'descending') })) : null,
          // ponytail: "全部更新"按钮 - 一键更新所有可更新插件
          allUpdatable.length > 0 && quickFilter !== 'updatable' ? h('button', {
            className: 'vpm-btn primary',
            onClick: () => {
              const updatePlan = planBulk(allUpdatable)
              const updateOrders = orders(updatePlan, 'update')
              if (updateOrders.length > 0) setConfirm({ action: 'update', orders: updateOrders })
            },
          }, t('updateAll', { n: allUpdatable.length })) : null
          ) : (installedNotice === null ? null : h('div', { className: 'vpm-bar error', role: 'status' },
            h('span', { className: 'vpm-grow' }, installedNotice.text),
            installedNotice.restart && restartBridge() === undefined
              ? h('span', { className: 'vpm-meta' }, t('restartManualHint')) : null,
            installedNotice.restart && restartBridge() !== undefined ? h('button', {
              className: 'vpm-btn small primary', disabled: installedRestarting,
              onClick: () => {
                setInstalledRestarting(true)
                void requestRestart().then((accepted) => {
                  // A restart tears this page down; only a rejected request
                  // leaves the bar to report itself.
                  if (!accepted) { setInstalledRestarting(false); setInstalledRestartFailed(true) }
                })
              },
            }, t(installedRestarting ? 'restarting' : 'restartNow')) : null,
            installedRestartFailed ? h('span', { className: 'vpm-meta' }, t('restartFailed')) : null)),
          h('span', { className: 'vpm-grow' }),
          view === 'installed' && installedFiltered.length > 0 ? h('button', {
            className: `vpm-btn${installedBatch ? ' primary' : ''}`,
            'aria-pressed': installedBatch,
            onClick: () => {
              setInstalledBatch((value) => {
                if (value) setInstalledPicked(new Set())
                return !value
              })
            },
          }, installedBatch ? t('bulkModeExit') : t('bulkMode')) : null,
          view === 'market' ? h('button', {
            className: 'vpm-btn', onClick: () => { setSourcesOpen(true) },
          }, h(SlidersIcon, { size: 13 }), t('manageSources')) : null),
        // The workbench view is its own page inside this tab: it has a shelf
        // rather than a listing, and its own plan view instead of the batch
        // queue bar, so the market's toolbar and rows stop above it. The queue
        // itself is the same one — a workbench install enqueues into it.
        view === 'workbench'
          ? h(WorkbenchTab, {
            t,
            remote,
            useLocale,
            platform: detectPlatform(),
            // The entries this page already holds are the market's own answer
            // to "what version of this member exists", so an order carries the
            // same listing an install from the shelf would.
            entryOf: (name) => liveEntries.find((entry) => entry.name === name),
          })
          : h(React.Fragment, null,
        rows,
        h('div', { className: 'vpm-scroll' },
          view === 'installed'
            ? (installedFiltered.length === 0
              ? h('div', { className: 'vpm-state' },
                h('span', { className: 'vpm-state-mark' }, h(BoxIcon, { size: 24 })),
                h('p', { className: 'vpm-state-title' }, installedBundles.length === 0 ? t('installedEmptyTitle') : t('noMatchTitle')),
                h('p', { className: 'vpm-state-body' }, installedBundles.length === 0 ? t('installedEmptyBody') : t('noMatchBody')))
              : h('div', null,
                installedBar,
                installedGroups.profile.length === 0 ? null : h('section', { className: 'vpm-installed-section' },
                  h('h3', { className: 'vpm-section-title' },
                    t('installedProfileTitle'),
                    h('span', { className: 'vpm-count' }, installedGroups.profile.length)),
                  h('ul', { className: 'vpm-grid' }, installedGroups.profile.map(installedCard))),
                installedGroups.bundled.length === 0 ? null : h('section', { className: 'vpm-installed-section' },
                  h('h3', { className: 'vpm-section-title' },
                    t('installedBundledTitle'),
                    h('span', { className: 'vpm-count' }, installedGroups.bundled.length)),
                  h('ul', { className: 'vpm-grid' }, installedGroups.bundled.map(installedCard)))))
            : (listing === null ? h('div', null,
            h('div', { className: 'vpm-state' },
              h('span', { className: 'vpm-spin' }),
              h('p', { className: 'vpm-state-title' }, t('loadingTitle')),
              h('p', { className: 'vpm-state-body' }, t('loadingBody'))),
            h('ul', { className: 'vpm-skeleton' },
              Array.from({ length: 6 }, (_value, index) => h('li', { key: index, className: 'vpm-skeleton-card' }))))
            : listing.status === 'error' ? h('div', { className: 'vpm-state' },
              h('span', { className: 'vpm-state-mark' }, h(BoxIcon, { size: 24 })),
              h('p', { className: 'vpm-state-title', role: 'alert' }, t('loadFailed')),
              h('p', { className: 'vpm-state-body' }, listing.failure),
              h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', justifyContent: 'center' } },
                h('button', { className: 'vpm-btn', onClick: () => { void load(listing.url, listing.query, 0, PAGE, undefined, 0, true) } }, t('retry')),
                VEYRA_SOURCES.includes(listing.url) ? h('button', {
                  className: 'vpm-btn',
                  onClick: () => {
                    region.setMode(region.snapshot().active === 'domestic' ? 'overseas' : 'domestic')
                  },
                }, t(region.snapshot().active === 'domestic' ? 'switchToOverseas' : 'switchToDomestic')) : null))
              : filteredEntries.length === 0
                ? (listing.status === 'loading'
                  ? h('div', null,
                    h('div', { className: 'vpm-state' },
                      h('span', { className: 'vpm-spin' }),
                      h('p', { className: 'vpm-state-title' }, t('loadingTitle')),
                      h('p', { className: 'vpm-state-body' }, t('loadingBody'))),
                    h('ul', { className: 'vpm-skeleton' },
                      Array.from({ length: 6 }, (_value, index) => h('li', { key: index, className: 'vpm-skeleton-card' }))))
                  : listing.query.text.trim() === '' && listing.query.category === null && quickFilter === null
                    ? h('div', { className: 'vpm-state' },
                      h('span', { className: 'vpm-state-mark' }, h(BoxIcon, { size: 24 })),
                      h('p', { className: 'vpm-state-title' }, t('emptyTitle')),
                      h('p', { className: 'vpm-state-body' }, t('emptyBody')),
                      h('button', { className: 'vpm-btn', onClick: () => { setSourcesOpen(true) } }, t('manageSources')))
                    : h('div', { className: 'vpm-state' },
                      h('span', { className: 'vpm-state-mark' }, h(SearchIcon, { size: 24 })),
                      h('p', { className: 'vpm-state-title' }, t('noMatchTitle')),
                      h('p', { className: 'vpm-state-body' }, t('noMatchBody')),
                      h('button', {
                        className: 'vpm-btn',
                        onClick: () => { setQuickFilter(null); search({ text: '', category: null, sort: { kind: 'index' } }) },
                      }, t('clear'))))
                : h('div', null,
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', margin: '0 0 10px' } },
                    h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }, className: 'vpm-meta' },
                      h('input', {
                        type: 'checkbox', className: 'vpm-check', checked: pagePicked, disabled: false,
                        onChange: () => { setPicked(pagePicked ? new Set() : new Set(filteredEntries.map((entry) => entry.name))) },
                      }),
                      t('selectPage')),
                    h('span', { className: 'vpm-meta' }, t('total', { n: filteredEntries.length }))),
                  aggregateNote === null ? null : h('p', { className: 'vpm-meta', style: { margin: '0 0 6px' } }, aggregateNote),
                  aggregateStreaming ? h('p', {
                    className: 'vpm-meta', role: 'status',
                    style: { margin: '0 0 6px' },
                  }, t('aggregateStreaming', { done: listing.value.sourcesDone ?? 0, total: sourceCount })) : null,
                  aggregateFailures.length === 0 ? null : h('p', {
                    className: 'vpm-meta', title: aggregateFailures.join('\n'),
                    style: { margin: '0 0 8px', color: 'var(--dsw-alias-state-warn-primary)' },
                  }, t('sourceFailures', { n: aggregateFailures.length })),
                  h('ul', { className: 'vpm-grid' },
                    filteredEntries.map((entry) => h(Card, {
                      key: entry.name, entry, bundle: bundleOf(entry), lang, t, text, stats: statsIndex,
                      translation: translations[descriptionSource(entry)],
                      picked: picked.has(entry.name),
                      failure: job.failures.get(entry.name),
                      copied,
                      onCopyFailure: copyFailure,
                      onClearFailure: clearFailure,
                      onPick: () => {
                        setPicked((current) => {
                          const next = new Set(current)
                          if (next.has(entry.name)) next.delete(entry.name)
                          else next.add(entry.name)
                          return next
                        })
                      },
                      onRun: start,
                      onConfirm: setConfirm,
                      onDetails: setDetailEntry,
                    }))),
                  listing.value.nextOffset === null ? null : h('div', { style: { display: 'flex', justifyContent: 'center', margin: '12px 0' } },
                    h('button', {
                      className: 'vpm-btn',
                      disabled: listing.status !== 'ready',
                      onClick: () => { void load(listing.url, listing.query, entries.length, PAGE, listing.value.fetchedAt) },
                    }, t('more')))))),
        h('div', { style: { height: '14px', flex: 'none' } })),
        confirm === null ? null : h(ConfirmDialog, {
          action: confirm.action, orders: confirm.orders, lang, t, text,
          onCancel: () => { setConfirm(null) },
          onRun: () => { start(confirm.orders) },
        }),
        detailEntry === null ? null : h(DetailDialog, {
          entry: detailEntry, bundle: bundleOf(detailEntry), lang, t, text, stats: statsIndex,
          onRun: start,
          onConfirm: setConfirm,
          onClose: () => { setDetailEntry(null) },
        }),
        installedConfirm === null ? null : h(Modal, {
          title: t('confirmUninstallInstalled'),
          onClose: () => { setInstalledConfirm(null) },
          footer: [
            h('button', { key: 'cancel', className: 'vpm-btn small', onClick: () => { setInstalledConfirm(null) } }, t('cancel')),
            h('button', {
              key: 'run', className: 'vpm-btn small danger', disabled: installedBusy !== null,
              onClick: () => { void uninstallInstalled(installedConfirm) },
            }, t('uninstall')),
          ],
        },
          h('p', { style: S.modalBody }, `${bundleTitle(installedConfirm, lang)} · ${installedConfirm.name}`),
          h('p', { style: S.modalBody }, t('confirmUninstallInstalledBody'))),
        installedDetail === null ? null : h(InstalledDetailDialog, {
          bundle: installedDetail, remote, lang, t, busy: installedBusy === installedDetail.name,
          onToggle: toggleInstalled,
          onUninstall: (target) => { setInstalledDetail(null); setInstalledConfirm(target) },
          onClose: () => { setInstalledDetail(null) },
        }),
        sourcesOpen ? h(SourcesDialog, {
          sources, lang, t, text, saving: savingSources, failure: sourceFailure,
          regionMode: regionState.mode,
          regionActive: regionState.active,
          regionProbing: regionState.probing,
          onRegionMode: (mode) => { region.setMode(mode) },
          onRedetect: () => { void region.detect(true) },
          visibility: visibilityState,
          onVisibility: toggleVisibility,
          onAdd: async (url) => {
            setSavingSources(true)
            setSourceFailure(null)
            const answer = await remote.pluginMarket.setIndexes([...sources.map((source) => source.url), url])
            if (!alive.current) return
            setSavingSources(false)
            if (!answer.ok) { setSourceFailure(answer.error.message); return }
            await loadSources(false)
          },
          onRemove: async (url) => {
            setSavingSources(true)
            setSourceFailure(null)
            const answer = await remote.pluginMarket.setIndexes(sources.map((source) => source.url).filter((item) => item !== url))
            if (!alive.current) return
            setSavingSources(false)
            if (!answer.ok) { setSourceFailure(answer.error.message); return }
            await loadSources(false)
          },
          // Reordering is the same write: setIndexes replaces the list in the order given,
          // so the picker (which reads that list) follows automatically.
          onReorder: async (urls) => {
            setSavingSources(true)
            setSourceFailure(null)
            const answer = await remote.pluginMarket.setIndexes(urls)
            if (!alive.current) return
            setSavingSources(false)
            if (!answer.ok) { setSourceFailure(answer.error.message); return }
            await loadSources(false)
          },
          onClose: () => { setSourcesOpen(false) },
        }) : null))
    }

    /**
     * The tab slot hands down the host's locale hook. A `main` panel does not,
     * so this builds the same shape from the locale service: a hook that
     * subscribes to changes and returns the selected value. It is a plain
     * function on purpose — it is called by React during render, like the
     * host-provided one.
     */
    function makeLocaleHook(ctx) {
      return (select) => {
        const [snapshot, setSnapshot] = useState(() => ctx.locale.getSnapshot())
        useEffect(() => {
          const off = ctx.locale.subscribe(() => setSnapshot(ctx.locale.getSnapshot()))
          return typeof off === 'function' ? off : undefined
        }, [])
        return select(snapshot)
      }
    }

    /** The market page, mounted as a slot: full height, so the page can scroll its own list. */
    function MarketPanel(props) {
      return h('div', { style: { height: '100%', minHeight: 0, display: 'flex', flexDirection: 'column' } },
        h(MarketTab, props))
    }

    /** Subscribe to the workbench record; `null` until the first read lands. */
    function useWorkbenchRecords(store) {
      const [record, setRecord] = useState(store.get)
      useEffect(() => store.subscribe(setRecord), [store])
      return record
    }

    // ---------------------------------------------------------------------------
    // 工作台：the shelf, my workbenches, and the plan before anything changes
    // (prototype §3, spec §6.1, §6.3)
    // ---------------------------------------------------------------------------

    /**
     * The Workbench view of this page.
     *
     * Three things share one record (`workbenchRecords`): the shelf of templates
     * from the index, the workbenches this machine stores, and which of them is
     * active. Everything the page *does* is a plan first — an install plan and a
     * switch plan are pure functions of that record (`planInstall`,
     * `planSwitch`), the plan is what the primary button agrees to, and only then
     * does the market's own queue run the orders. The one exception is the
     * degraded path: with no service there is nothing to plan against, so the
     * template's members are installed in one step.
     *
     * Nothing here calls `selectPanel` for an entry card: the seat an entry
     * points at belongs to the member plugin, and stage B is where that mapping
     * is real. Showing a title and saying where it opens is the honest version.
     */
    function WorkbenchTab({ t: bind, remote, useLocale, platform = detectPlatform(), entryOf }) {
      const lang = useLocale((snapshot) => snapshot.active)
      // Placeholders are filled here rather than by the host's own `t`: see
      // {@link fillTemplate} for why a string replacement is not safe.
      // The host's `t` expands the template and substitutes `{name}` itself; it
      // is called with the values so the sentence is built once. `fillTemplate`
      // is only for the case where the host hands back an unexpanded template.
      const t = useCallback((key, values) => {
        const drawn = values === undefined ? bind(key) : bind(key, values)
        return typeof drawn === 'string' && /\{\w+\}/u.test(drawn) ? fillTemplate(drawn, values) : drawn
      }, [bind])
      const text = useCallback((value) => marketText(value, lang), [lang])
      const records = useWorkbenchRecords(workbenchRecords)
      const [reading, setReading] = useState(records === null)
      const [view, setView] = useState({ kind: 'shelf' })
      const [busy, setBusy] = useState(null)
      const [notice, setNotice] = useState(null)
      const [installingService, setInstallingService] = useState(false)
      /** The workbench the last write touched, for the undo bar. */
      const [undo, setUndo] = useState(null)
      /** The workbench whose delete button is armed for a second press. */
      const [deleteArmed, setDeleteArmed] = useState(null)
      const settleUndo = useCallback((id) => { setUndo(id === undefined ? null : { id }) }, [])

      // One read on arrival. A read is announced as a write to the record, so
      // the subscription above (which the page does react to) is what redraws
      // the shelf once the answers land — the component never has to render
      // itself again to notice.
      useEffect(() => {
        let live = true
        void workbenchRecords.load()
        return () => { live = false }
      }, [])

      /** Re-read after a write, so every card shows the profile as it now is. */
      const readAll = useCallback(async () => {
        setReading(true)
        try { await workbenchRecords.load(true) } finally { setReading(false) }
      }, [])

      const templates = records?.templates ?? []
      const mine = records?.mine ?? []
      const available = records?.available === true
      const activeId = records?.state?.active ?? null
      const templateFor = useCallback((id) => templates.find((template) => template.id === id), [templates])

      // The profile's bundles decide every plan: a member is installed only
      // when `listBundles()` says so, and a member of an already-installed
      // template is therefore never planned as `install`. The map below is
      // what the *page* draws from; every press asks the Host again, because a
      // plan is a statement about the profile now, not about the last render.
      const [bundles, setBundles] = useState(() => new Map())
      /** The profile as the Host reports it right now; never rejects. */
      const profileNow = useCallback(async () => {
        try {
          const answer = await remote.pluginManager.listBundles()
          if (answer.ok) return new Map(answer.value.map((bundle) => [bundle.name, bundle]))
        } catch {
          // A failed read falls back to the last one drawn: the plan then
          // under-reports, which is the safe direction for a download.
        }
        return null
      }, [remote])
      const readBundles = useCallback(async () => {
        const fresh = await profileNow()
        if (fresh !== null) setBundles(fresh)
        return fresh
      }, [profileNow])
      useEffect(() => { void readBundles() }, [readBundles])

      /**
       * A market entry for one member name.
       *
       * The queue installs from `order.version.install.spec`, so an install
       * order needs a version object, and it dedupes on `entry.name`. The
       * version is the newest one the member's index entry lists; a member the
       * index does not list (a template may name one the browser cannot see in
       * this region) falls back to its own package name, which the Host
       * resolves to that package's newest release.
       * @param {string} action - `install`, `enable` or `disable`.
       * @param {string} name - the member's package name.
       * @param {Map} profile - the profile's bundles.
       */
      const orderFor = useCallback((action, name, profile) => {
        const bundle = profile.get(name)
        const listed = typeof entryOf === 'function' ? entryOf(name) : undefined
        const entry = { ...(listed ?? { name, title: {}, description: {}, versions: [], metadata: { keywords: [], labels: [], sortKeys: {} } }), name }
        if (action !== 'install') return { action, entry, ...(bundle === undefined ? {} : { bundle }) }
        const version = listed === undefined ? undefined : presentedVersion(listed)
        // A version the index lists is pinned to the package name, the way the
        // market's own install does (`name@version`); one the index cannot show
        // falls back to the bare package name, which the Host resolves itself.
        if (version !== undefined && installable(version)) {
          return {
            action,
            entry,
            ...(bundle === undefined ? {} : { bundle }),
            ok: true,
            version: { ...version, install: { ...(version.install ?? {}), spec: `${name}@${version.version}` } },
          }
        }
        return {
          action,
          entry,
          ...(bundle === undefined ? {} : { bundle }),
          ok: true,
          version: { version: 'latest', source: { type: 'npm' }, install: { spec: name }, compatibility: { compatible: true }, update: false },
        }
      }, [entryOf])

      /** Run a plan's orders on the market's own queue, never a second one. */
      const enqueueOrders = useCallback((orders) => {
        if (orders.length > 0) enqueue(orders, remote, t)
      }, [remote, t])

      /**
       * Turn one template into this person's workbench, and make it current.
       * @param {object} template - the shelf template.
       * @param {object} [agreed] - the plan the person pressed "install" on.
       *   Its rows are what runs: the plan view and its button must never
       *   disagree about which member needs a download.
       */
      const applyInstall = useCallback(async (template, agreed) => {
        const profile = (await profileNow()) ?? bundles
        const plan = agreed ?? planInstall(template, profile, platform)
        if (plan.blocked.length > 0) return
        setBusy(template.id)
        setNotice(null)
        try {
          // The plan's orders first: the queue downloads what is missing and
          // leaves every member the plan marked `have` exactly as it is.
          // The plan's orders first. Only `install` rows download; a `have` row
          // whose member is switched off is labelled 「将启用」, so it becomes an
          // enable order here — the label and the action are the same plan.
          const downloads = wbToOrders(plan, { entryOf: (name) => orderFor('install', name, profile).entry, profile })
            .map((order) => orderFor('install', order.name, profile))
          const switchesOn = plan.rows
            .filter((row) => row.state === 'have' && row.enable === true && profile.get(row.name)?.enabled !== true)
            .map((row) => orderFor('enable', row.name, profile))
          enqueueOrders([...downloads, ...switchesOn])
          if (!available) {
            // Degraded: nothing can be stored, so the members are queued and the
            // page says so. It does not claim they are installed — the queue
            // reports each result in its own bar, and this page cannot know
            // yet.
            setNotice({ tone: 'ok', key: 'wbQueued', params: { title: workbenchTitle(template.title, lang) } })
            return
          }
          const id = freeWorkbenchId(isWorkbenchId(template.id) ? template.id : 'workbench', new Set(mine.map((row) => row.id)))
          const now = new Date().toISOString()
          const written = await workbenchApi(`/workbenches/${encodeURIComponent(id)}`, {
            method: 'PUT',
            fetch: workbenchRecords.fetch(),
            body: workbenchDefinition(undefined, template, {
              id,
              title: template.title ?? {},
              origin: { kind: 'template', templateId: template.id, templateUpdatedAt: template.updatedAt ?? now },
              dirty: false,
              lastEdit: { by: 'template-sync', at: now },
              members: template.members ?? [],
              createdAt: now,
            }),
          })
          if (!written.ok) { setNotice({ tone: 'bad', key: 'wbFailed', params: { reason: written.error } }); return }
          const applied = await workbenchApi('/apply', {
            method: 'POST', fetch: workbenchRecords.fetch(), body: { active: id, actor: 'user' },
          })
          if (!applied.ok) { setNotice({ tone: 'bad', key: 'wbFailed', params: { reason: applied.error } }); return }
          await readAll()
          settleUndo(id)
          setNotice({ tone: 'ok', key: 'wbApplied', params: { title: workbenchTitle(template.title, lang) } })
        } finally {
          setBusy(null)
        }
      }, [available, bundles, enqueueOrders, lang, mine, orderFor, platform, profileNow, readAll])

      /**
       * Switch to another stored workbench.
       *
       * The orders are `planSwitch`'s: the target's members come on, only the
       * current workbench's own members go off, and a member both of them list
       * is left alone — that is what keeps a shared plugin from being stopped
       * and immediately started again.
       */
      const applySwitch = useCallback(async (switching) => {
        const profile = (await profileNow()) ?? bundles
        const rows = { enable: switching.rows.enable, disable: switching.rows.disable, shared: switching.rows.shared, blocked: switching.rows.blocked }
        setBusy(switching.id)
        setNotice(null)
        try {
          const orders = [
            ...rows.enable.filter((member) => profile.get(member.name)?.enabled !== true).map((member) => orderFor('enable', member.name, profile)),
            ...rows.disable.map((member) => orderFor('disable', member.name, profile)),
          ]
          enqueueOrders(orders)
          const applied = await workbenchApi('/apply', {
            method: 'POST', fetch: workbenchRecords.fetch(), body: { active: switching.id, actor: 'user' },
          })
          if (!applied.ok) { setNotice({ tone: 'bad', key: 'wbFailed', params: { reason: applied.error } }); return }
          await readAll()
          settleUndo(switching.id)
          setNotice({ tone: 'ok', key: 'wbSwitched', params: { title: workbenchTitle(switching.detail.title, lang) } })
        } finally {
          setBusy(null)
        }
      }, [bundles, enqueueOrders, lang, orderFor, profileNow, readAll])

      /**
       * Read one stored definition and build the plan a change would run. The
       * plan view is what the person sees before the primary button, so nothing
       * is written here.
       * @param {{ kind: 'install'|'switch', id?: string, template?: object }} target
       */
      const openPlan = useCallback(async (target) => {
        setNotice(null)
        if (target.kind === 'install') { setView({ kind: 'plan-install', template: target.template }); return }
        setBusy(target.id)
        try {
          const read = await workbenchApi(`/workbenches/${encodeURIComponent(target.id)}`, { fetch: workbenchRecords.fetch() })
          if (!read.ok) { setNotice({ tone: 'bad', key: 'wbFailed', params: { reason: read.error } }); return }
          const stored = read.value
          const detail = workbenchDefinition(stored, templateFor(stored?.origin?.templateId), {
            id: target.id,
            title: stored?.title,
            origin: stored?.origin,
            dirty: stored?.dirty,
            lastEdit: stored?.lastEdit,
            members: stored?.members,
            createdAt: stored?.createdAt,
          })
          // The current workbench is the one the service says is active. A
          // definition that cannot be read leaves it undefined, and
          // `planSwitch` then plans no disable at all rather than guessing.
          let current
          if (activeId !== null && activeId !== target.id) {
            const readActive = await workbenchApi(`/workbenches/${encodeURIComponent(activeId)}`, { fetch: workbenchRecords.fetch() })
            if (readActive.ok) {
              current = workbenchDefinition(readActive.value, templateFor(readActive.value?.origin?.templateId), {
                id: activeId,
                title: readActive.value?.title,
                origin: readActive.value?.origin,
                dirty: readActive.value?.dirty,
                lastEdit: readActive.value?.lastEdit,
                members: readActive.value?.members,
                createdAt: readActive.value?.createdAt,
              })
            }
          }
          setView({ kind: 'plan-switch', id: target.id, detail, rows: planSwitch(detail, current, await readBundles()), current })
        } finally {
          setBusy(null)
        }
      }, [activeId, templateFor, readBundles])

      /**
       * Install the service from the degraded banner, then prove it answers.
       *
       * The install answer is the Host's word, not the service's: `installBundle`
       * resolving means the request was accepted, and a bundle that fails to
       * load still answers 200 to the install. So the note that says "ready" is
       * only shown after a real `GET /state` comes back — the same read that
       * makes the banner disappear. Until then the banner stays up and the
       * reason is on screen, because a green "ready" under a red banner is
       * worse than no note at all: it tells a person to stop looking.
       */
      const installService = useCallback(async () => {
        if (installingService) return
        setInstallingService(true)
        setNotice(null)
        try {
          const answer = await remote.pluginManager.installBundle(SERVICE_PACKAGE, { enabled: true })
          if (!answer.ok) {
            setNotice({ tone: 'bad', key: 'wbServiceInstallFailed', params: { reason: answer.error?.message ?? 'install refused' } })
            return
          }
          const probe = await workbenchApi('/state', { fetch: workbenchRecords.fetch() })
          const live = probe.ok && wbReadState(probe.value).available
          if (!live) {
            // Installed, but the plugin does not answer: the banner stays and
            // the reason is on screen. Nothing here claims the service works.
            setNotice({
              tone: 'bad',
              key: 'wbServiceSilent',
              params: { reason: probe.ok ? 'no-answer' : (probe.error ?? 'no-answer') },
            })
            return
          }
          workbenchRecords.patch({ available: true, state: wbReadState(probe.value) })
          setNotice({ tone: 'ok', key: 'wbServiceReady' })
          await readAll()
        } catch (error) {
          setNotice({ tone: 'bad', key: 'wbServiceInstallFailed', params: { reason: String(error?.message ?? error) } })
        } finally {
          setInstallingService(false)
        }
      }, [installingService, readAll, remote])

      const banner = notice === null ? null : h('div', {
        key: 'notice', className: `vpm-wb-note ${notice.tone}`, role: 'status',
      }, t(notice.key, notice.params))
      // The same sentence, drawn beside the banner at the top of the page.
      const noticeBar = notice === null ? null : h('div', {
        key: 'notice-top', className: `vpm-wb-note ${notice.tone}`, role: 'status',
      }, t(notice.key, notice.params))

      // The undo bar: one press, and only for the write that just happened.
      const undoBar = undo === null ? null : h('div', { key: 'undo', className: 'vpm-wb-undo', role: 'status' },
        h('span', { className: 'vpm-wb-undo-text' },
          t('wbUndoPending', { title: workbenchTitle(mine.find((row) => row.id === undo.id)?.title, lang) }),
          ' ',
          t('wbUndoHint')),
        h('button', {
          className: 'vpm-btn small primary', disabled: busy !== null,
          onClick: () => { void undoLast(undo.id) },
        }, t('wbUndo')))
      const templateCard = (template) => {
        const members = Array.isArray(template.members) ? template.members : []
        const have = members.filter((member) => bundles.get(member.name)?.installed === true).length
        const existing = mine.find((row) => row.origin?.kind === 'template' && row.origin?.templateId === template.id)
        const title = workbenchTitle(template.title, lang)
        const tags = [
          h('span', { key: 'm', className: 'vpm-tag' }, t('wbMembers', { n: members.length })),
          have === 0 ? null : h('span', { key: 'c', className: 'vpm-tag ok' }, t('wbCoverage', { have, total: members.length })),
          existing === undefined ? null : h('span', { key: 'i', className: 'vpm-tag ok' }, t('wbCurrent')),
          template.source === undefined ? null : h('span', { key: 's', className: 'vpm-tag' }, String(template.source)),
        ].filter(Boolean)
        // The region's index spells the icon as a path inside the document
        // that carried it, never as a URL.
        const icon = typeof template.icon === 'string' && template.icon !== ''
          ? resolveAsset(template.icon, records?.templatesBase ?? `${WORKBENCH_INDEX_SOURCES[0].slice(0, WORKBENCH_INDEX_SOURCES[0].lastIndexOf('/') + 1)}`)
          : undefined
        return h('li', { key: template.id, className: 'vpm-card vpm-wb-template' },
          h('div', { className: 'vpm-card-top' },
            h('span', { className: 'vpm-icon' }, h(Artwork, { src: icon, title })),
            h('div', { className: 'vpm-card-head' },
              h('span', { className: 'vpm-card-title', title }, title),
              h('span', { className: 'vpm-card-sub' },
                have === 0 ? t('wbMembers', { n: members.length }) : t('wbCoverage', { have, total: members.length })))),
          template.description === undefined ? null : h('p', { className: 'vpm-desc' }, text(template.description)),
          // An entry is drawn as its title and where it opens. It is never made
          // to look like a live seat: the mapping from `nav[]` to a real panel
          // belongs to the member plugin (stage B), and `selectPanel` is not
          // called for an entry card.
          Array.isArray(template.nav) && template.nav.length > 0
            ? h('div', { className: 'vpm-wb-entries' },
              template.nav.map((entry) => h('span', { key: entry.id, className: 'vpm-wb-entry', title: t('wbOpenHint') },
                t('wbOpenInPanel', { title: text(entry.label) }))))
            : null,
          h('div', { className: 'vpm-card-footer' },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } }, tags),
            h('div', { className: 'vpm-card-actions' },
              // Below `/workbenches/` only `isWorkbenchId` ids exist, so a
              // template whose id the schema would refuse gets no button rather
              // than a URL the service answers 400 for.
              isWorkbenchId(template.id) || !available
                ? h('button', {
                  key: 'plan', className: 'vpm-btn small primary', disabled: busy !== null,
                  onClick: () => {
                    // Degraded, the one-click install is the single exception
                    // to "a plan comes first": there is no service to plan
                    // against, and nothing to store a definition in.
                    if (available) void openInstallPlan(template)
                    else void applyInstall(template)
                  },
                }, t(available ? 'wbPlanInstall' : 'wbApply'))
                : null)))
      }

      const shelf = () => {
        if (templates.length === 0) {
          return h('div', { key: 'empty', className: 'vpm-state' },
            h('span', { className: 'vpm-state-mark' }, h(BoxIcon, { size: 24 })),
            h('p', { className: 'vpm-state-title' }, t('wbShelfTitle')),
            h('p', { className: 'vpm-state-body' }, t('wbShelfEmpty')))
        }
        // A template's first declared role is the scene it belongs to, so the
        // shelf groups by what the index says instead of a list the page keeps.
        const scenes = []
        for (const template of templates) {
          const role = Array.isArray(template.audience?.roles) ? template.audience.roles[0] : undefined
          const key = typeof role === 'string' ? role : ''
          const group = scenes.find((candidate) => candidate.key === key)
          if (group === undefined) scenes.push({ key, templates: [template] })
          else group.templates.push(template)
        }
        return h('div', { key: 'shelf', className: 'vpm-wb-shelf' },
          // The one place the shelf explains itself. The hero above names the
          // segment, not the shelf, so the two never repeat a sentence.
          h('p', { className: 'vpm-wb-lead' }, t('wbShelfLead')),
          scenes.map((scene) => h('section', { key: scene.key === '' ? 'other' : scene.key, className: 'vpm-wb-scene' },
            scene.key === '' ? null : h('h3', { className: 'vpm-section-title' }, scene.key, h('span', { className: 'vpm-count' }, scene.templates.length)),
            h('ul', { className: 'vpm-grid' }, scene.templates.map(templateCard)))))
      }

      // Degraded, there are no workbenches to list at all: the service is the
      // only thing that stores them, so the shelf is the whole page.
      const mineList = () => !available ? null : h('section', { key: 'mine', className: 'vpm-wb-mine' },
        h('h3', { className: 'vpm-section-title' }, t('wbMineTitle'), h('span', { className: 'vpm-count' }, mine.length)),
        mine.length === 0 ? h('p', { className: 'vpm-meta' }, t('wbMineEmpty'))
          : h('ul', { className: 'vpm-grid' }, mine.map((row) => {
            const provenance = provenanceLabel(row)
            const origin = row.origin?.kind === 'template'
              ? t('wbOriginTemplate', { title: (() => {
                const template = templateFor(row.origin.templateId)
                return template === undefined ? String(row.origin.templateId ?? '') : workbenchTitle(template.title, lang)
              })() })
              : row.origin?.kind === 'imported' ? t('wbOriginImported') : t('wbOriginBlank')
            return h('li', { key: row.id, className: `vpm-card vpm-wb-mine-card${row.active ? ' current' : ''}`, 'data-workbench': row.id },
              h('div', { className: 'vpm-card-top' },
                h('div', { className: 'vpm-card-head' },
                  h('span', { className: 'vpm-card-title', title: row.title }, row.title),
                  h('span', { className: 'vpm-card-sub' },
                    `${t('wbMembers', { n: row.members })} · ${t('wbEnabled', { n: row.enabled })} · ${origin}`)),
                row.active ? h('span', { className: 'vpm-wb-current' }, t('wbCurrent')) : null),
              h('div', { className: 'vpm-wb-prov' },
                h('span', { className: 'vpm-wb-prov-mark' }, h(provenance.icon, { size: 12 })),
                t(provenance.key)),
              h('div', { className: 'vpm-card-footer' },
                h('span', { className: 'vpm-grow' }),
                h('div', { className: 'vpm-card-actions' },
                  // The active workbench has nothing to switch to; the plan is
                  // read before anything changes, so this only opens it.
                  row.active || busy !== null ? null : h('button', {
                    key: 'switch', className: 'vpm-btn small primary',
                    onClick: () => { void openPlan({ kind: 'switch', id: row.id }) },
                  }, t('wbSwitch')),
                  // Editing and exporting work on any workbench; only a busy
                  // queue blocks them, because a write while the host is
                  // changing the profile would race the snapshot it takes.
                  busy !== null ? null : h('button', {
                    key: 'edit', className: 'vpm-btn small',
                    onClick: () => { void openEditor(row.id) },
                  }, t('wbEdit')),
                  busy !== null ? null : h('button', {
                    key: 'export', className: 'vpm-btn small',
                    onClick: () => { void exportWorkbench(row.id) },
                  }, t('wbExport')),
                  // Deleting removes the definition only — the plugins it
                  // installed stay (the service's DELETE says so). Two presses:
                  // the first arms, any other press disarms.
                  busy !== null ? null : h('button', {
                    key: 'delete',
                    className: `vpm-btn small${deleteArmed === row.id ? ' primary' : ''}`,
                    title: deleteArmed === row.id ? t('wbDeleteArmed') : t('wbDelete'),
                    onClick: () => { void pressDelete(row.id) },
                  }, deleteArmed === row.id ? t('wbDeleteArmed') : t('wbDelete')))))
          })))

      const kpis = (values) => h('div', { className: 'vpm-wb-kpis', key: 'kpis' },
        [
          { key: 'wbKpiDownload', value: values.download },
          { key: 'wbKpiHave', value: values.have },
          { key: 'wbKpiEnable', value: values.enable },
          { key: 'wbKpiRestart', value: values.restart },
        ].map((kpi) => h('div', { key: kpi.key, className: 'vpm-wb-kpi' },
          h('b', null, String(kpi.value)),
          h('span', null, t(kpi.key)))))

      const planRow = (member, swatch) => {
        // A `have` row is only "enabled" when the profile actually runs it; a
        // member that is installed but switched off is planned to be enabled.
        const running = bundles.get(member.name)?.enabled === true
        const label = planStateLabel({ ...member, state: member.state ?? 'have' }, swatch, running)
        return h('div', {
          key: `${swatch ? 'off' : 'on'}-${member.name}`,
          className: `vpm-wb-row ${swatch ? 'vpm-wb-row-off' : 'vpm-wb-row-on'} vpm-wb-member-${member.name}`,
        },
          h('span', { className: `vpm-wb-dot${swatch ? '' : ' on'}` }),
          h('span', { className: 'vpm-wb-row-name' }, member.title === undefined ? member.name : text(member.title)),
          h('code', { className: 'vpm-wb-row-pkg' }, member.name),
          h('span', { className: `vpm-tag ${label.tone}` }, t(label.key)),
          // The platform rule exists but could not be read here, so the member
          // waits instead of being installed on a guess.
          member.platform === 'unknown' && !swatch
            ? h('span', { key: 'platform', className: 'vpm-tag warn' }, t('wbPlatformUnknown'))
            : null)
      }

      const planHead = (eyebrow, title, sub) => h('div', { className: 'vpm-wb-plan-head' },
        h('div', null,
          h('div', { className: 'vpm-eyebrow' }, eyebrow),
          h('h3', { className: 'vpm-title vpm-wb-plan-title' }, title),
          h('p', { className: 'vpm-subtitle' }, sub)),
        h('button', { className: 'vpm-btn small', onClick: () => { setView({ kind: 'shelf' }) } }, t('cancel')))

      const [planProfile, setPlanProfile] = useState(null)

      /**
       * Open the plan for a template: read the profile, then draw the plan.
       *
       * The read happens here rather than in a render effect so the view is
       * never drawn against a profile the person has already changed — the
       * plan that appears is the plan the button runs.
       */
      const openInstallPlan = useCallback((template) => {
        setNotice(null)
        // The plan is drawn from the profile this page already holds (the cards
        // were drawn from the same list), so the first frame is already right.
        // The Host is then asked again, and a changed answer replaces it.
        setPlanProfile(bundles)
        setView({ kind: 'plan-install', template })
        void profileNow().then((profile) => { if (profile !== null) setPlanProfile(profile) })
      }, [bundles, profileNow])

      const installPlanView = () => {
        const template = view.template
        const profile = planProfile ?? bundles
        const plan = planInstall(template, profile, platform)
        const download = plan.rows.filter((row) => row.state === 'install').length
        return h('div', { className: 'vpm-wb-plan', key: 'plan-install' },
          planHead(t('wbPlanInstall'), t('wbInstallTitle', { title: workbenchTitle(template.title, lang) }), t('wbInstallSub')),
          kpis({
            download,
            have: plan.rows.filter((row) => row.state === 'have').length,
            // 「应用时启用」 counts what pressing install will actually switch on:
            // the downloads it enables, plus the members that are installed but
            // switched off. A member that is already running is counted under
            // 「已装」 only — the button does nothing to it, and a number that
            // included it would promise work the action does not do.
            enable: plan.rows.filter((row) => row.state === 'install'
              || (row.state === 'have' && row.enable === true && profile.get(row.name)?.enabled !== true)).length,
            // A download applies only on restart when the Host has no HMR to
            // reload it; without that fact the honest count is every download.
            restart: download,
          }),
          plan.blocked.length === 0 ? null : h('div', { className: 'vpm-wb-note bad' }, t('wbPlanBlocked', { n: plan.blocked.length })),
          plan.deferred.length === 0 ? null : h('div', { key: 'deferred', className: 'vpm-wb-note warn' },
            t('wbPlanDeferredNote', { n: plan.deferred.length, names: plan.deferred.map((row) => row.name).join('、') })),          h('div', { className: 'vpm-wb-rows', key: 'rows' }, plan.rows.map((row) => planRow(row, false))),
          banner,
          h('div', { className: 'vpm-wb-plan-actions', key: 'actions' },
            h('button', {
              className: 'vpm-btn primary', disabled: plan.blocked.length > 0 || busy !== null,
              onClick: () => { void applyInstall(template, plan) },
            }, t('wbApply')),
            h('button', { className: 'vpm-btn', onClick: () => { setView({ kind: 'shelf' }) } }, t('cancel'))))
      }

      /**
       * One stored workbench, fetched in full — the card's summary carries only
       * a count, and an edit needs the member objects.
       */
      const loadWorkbench = useCallback(async (id) => {
        const read = await workbenchApi(`/workbenches/${encodeURIComponent(id)}`, { fetch: workbenchRecords.fetch() })
        if (!read.ok) return null
        return read.value?.workbench ?? read.value ?? null
      }, [])
      /** Open the editor on one workbench; the draft is the document as stored. */
      const openEditor = useCallback(async (id) => {
        setNotice(null)
        const document = await loadWorkbench(id)
        if (document === null) { setNotice({ tone: 'bad', key: 'wbFailed', params: { reason: 'not-found' } }); return }
        setView({ kind: 'edit', workbench: document })
      }, [loadWorkbench])
      /**
       * Save the editor's draft: a `PUT` of the whole document with the fields
       * the editor touched replaced. `dirty` and `lastEdit` say the person did
       * it, which is what marks the workbench apart from its template.
       */
      const saveEdits = useCallback(async (draft) => {
        if (draft === null || busy !== null) return
        setBusy(draft.id)
        setNotice(null)
        try {
          const body = workbenchDefinition(undefined, templateFor(draft.origin?.templateId), {
            ...draft,
            dirty: true,
            lastEdit: { by: 'user', at: new Date().toISOString() },
          })
          const written = await workbenchApi(`/workbenches/${encodeURIComponent(draft.id)}`, {
            method: 'PUT', fetch: workbenchRecords.fetch(), body,
          })
          if (!written.ok) { setNotice({ tone: 'bad', key: 'wbFailed', params: { reason: written.error } }); return }
          await readAll()
          const stored = await loadWorkbench(draft.id)
          if (stored !== null) setView({ kind: 'edit', workbench: stored })
          settleUndo(draft.id)
          setNotice({ tone: 'ok', key: 'wbSaved', params: { title: workbenchTitle(draft.title, lang) } })
        } catch (error) {
          setNotice({ tone: 'bad', key: 'wbFailed', params: { reason: String(error?.message ?? error) } })
        } finally {
          setBusy(null)
        }
      }, [busy, lang, loadWorkbench, readAll, settleUndo, templateFor])
      /** Walk one step back; the route answers the restored document. */
      const undoLast = useCallback(async (id) => {
        if (busy !== null) return
        setBusy(id)
        setNotice(null)
        try {
          const undone = await workbenchApi('/undo', {
            method: 'POST', fetch: workbenchRecords.fetch(), body: id === undefined ? {} : { id },
          })
          if (!undone.ok) { setNotice({ tone: 'bad', key: 'wbFailed', params: { reason: undone.error } }); return }
          await readAll()
          setView({ kind: 'shelf' })
          settleUndo(undefined)
          setNotice({ tone: 'ok', key: 'wbUndone' })
        } finally {
          setBusy(null)
        }
      }, [busy, readAll, settleUndo])
      /**
       * Export one workbench as `vyra.workbench/1` JSON — the document a `PUT`
       * would write, so importing it again reaches the same state. A browser
       * saves it; a Host without one shows the text (the `export` view).
       */
      const exportWorkbench = useCallback(async (id) => {
        const document = await loadWorkbench(id)
        if (document === null) { setNotice({ tone: 'bad', key: 'wbFailed', params: { reason: 'not-found' } }); return }
        const text = JSON.stringify(document, null, 2)
        try {
          const blob = new globalThis.Blob([text], { type: 'application/json' })
          const url = globalThis.URL.createObjectURL(blob)
          const link = globalThis.document.createElement('a')
          link.href = url
          link.download = `${document.id}.json`
          link.click()
          globalThis.URL.revokeObjectURL(url)
        } catch {
          setView({ kind: 'export', document, text })
        }
        setNotice({ tone: 'ok', key: 'wbExportDone' })
      }, [loadWorkbench])
      /**
       * The delete button: the first press arms it, the second deletes. Arming
       * is cleared by any other press, so the confirmation is never stale.
       */
      const pressDelete = useCallback(async (id) => {
        if (busy !== null) return
        if (deleteArmed !== id) { setDeleteArmed(id); return }
        setDeleteArmed(null)
        const title = workbenchTitle(mine.find((row) => row.id === id)?.title, lang)
        setBusy(id)
        setNotice(null)
        try {
          const removed = await workbenchApi(`/workbenches/${encodeURIComponent(id)}`, {
            method: 'DELETE', fetch: workbenchRecords.fetch(),
          })
          if (!removed.ok) { setNotice({ tone: 'bad', key: 'wbFailed', params: { reason: removed.error } }); return }
          await readAll()
          setView({ kind: 'shelf' })
          settleUndo(undefined)
          setNotice({ tone: 'ok', key: 'wbDeleted', params: { title } })
        } finally {
          setBusy(null)
        }
      }, [busy, deleteArmed, lang, mine, readAll, settleUndo])
      /**
       * Take a pasted document: parse it, hand it to the service's import
       * route, and say what was written. The page does not decide what a
       * document is — the service validates it and strips credentials — so a
       * refusal here is only ever "not a workbench".
       */
      const doImport = useCallback(async (text) => {
        let parsed
        try {
          parsed = JSON.parse(text)
        } catch (error) {
          setView({ kind: 'import', text, error: String(error?.message ?? error) })
          return
        }
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          setView({ kind: 'import', text, error: 'not an object' })
          return
        }
        setBusy('import')
        setNotice(null)
        try {
          const imported = await workbenchApi('/import', {
            method: 'POST', fetch: workbenchRecords.fetch(), body: parsed,
          })
          if (!imported.ok) { setView({ kind: 'import', text, error: imported.error }); return }
          await readAll()
          setView({ kind: 'shelf' })
          const stripped = Array.isArray(imported.stripped) ? imported.stripped : []
          setNotice(stripped.length === 0
            ? { tone: 'ok', key: 'wbImported', params: { title: workbenchTitle(parsed.title, lang) } }
            : { tone: 'ok', key: 'wbImportStripped', params: { n: stripped.length, fields: stripped.join('、') } })
        } finally {
          setBusy(null)
        }
      }, [lang, readAll])
      /** The editor: the title, and per member the two independent switches. */
      const editView = () => {
        const document = view.workbench
        const members = Array.isArray(document.members) ? document.members : []
        const update = (patch) => setView({ kind: 'edit', workbench: { ...document, ...patch } })
        const setMember = (name, patch) => update({
          members: members.map((member) => (member.name === name ? { ...member, ...patch } : member)),
        })
        const memberRow = (member) => h('div', { key: member.name, className: `vpm-wb-row vpm-wb-row-on vpm-wb-member-${member.name}` },
          h('span', { className: 'vpm-wb-dot' }),
          h('span', { className: 'vpm-wb-row-name' }, member.title === undefined ? member.name : text(member.title)),
          h('code', { className: 'vpm-wb-row-pkg' }, member.name),
          h('label', { className: 'vpm-wb-switch' },
            h('input', {
              type: 'checkbox', checked: member.enabled !== false,
              'data-flag': 'enabled', 'data-member': member.name,
              onChange: (event) => setMember(member.name, { enabled: event?.target?.checked !== false }),
            }),
            h('span', null, t('wbMemberEnable'))),
          h('label', { className: 'vpm-wb-switch' },
            h('input', {
              type: 'checkbox', checked: member.required === true,
              'data-flag': 'required', 'data-member': member.name,
              onChange: (event) => setMember(member.name, { required: event?.target?.checked === true }),
            }),
            h('span', null, t('wbMemberRequire'))))
        return h('div', { className: 'vpm-wb-plan', key: 'edit' },
          planHead(t('wbEdit'), t('wbEditTitle', { title: workbenchTitle(document.title, lang) }), t('wbEditSub')),
          h('label', { className: 'vpm-wb-field' },
            h('span', null, t('wbTitleField')),
            h('input', {
              className: 'vpm-field',
              defaultValue: workbenchTitle(document.title, lang),
              onChange: (event) => update({ title: { ...document.title, [lang]: event?.target?.value ?? '' } }),
            })),
          h('div', { className: 'vpm-wb-rows', key: 'rows' }, members.map(memberRow)),
          banner,
          h('div', { className: 'vpm-wb-plan-actions', key: 'actions' },
            h('button', {
              className: 'vpm-btn primary', disabled: busy !== null,
              onClick: () => { void saveEdits(view.workbench) },
            }, t('wbSave')),
            h('button', { className: 'vpm-btn', onClick: () => { void exportWorkbench(document.id) } }, t('wbExport')),
            h('button', { className: 'vpm-btn', onClick: () => { setView({ kind: 'shelf' }) } }, t('cancel'))))
      }
      /** The export fallback: the JSON on screen, when there is no download. */
      const exportView = () => h('div', { className: 'vpm-wb-plan', key: 'export' },
        planHead(t('wbExport'), workbenchTitle(view.document.title, lang), t('wbExportHint')),
        h('pre', { className: 'vpm-wb-json' }, view.text),
        h('div', { className: 'vpm-wb-plan-actions', key: 'actions' },
          h('button', { className: 'vpm-btn', onClick: () => { setView({ kind: 'shelf' }) } }, t('cancel'))))
      /** The import view: paste a document, or read one from a file. */
      const importView = () => {
        const value = view.text ?? ''
        return h('div', { className: 'vpm-wb-plan', key: 'import' },
          planHead(t('wbImport'), t('wbImportTitle'), t('wbImportSub')),
          h('textarea', {
            className: 'vpm-field vpm-wb-json-input', rows: 12, value, spellCheck: false,
            onChange: (event) => setView({ ...view, text: event?.target?.value ?? '' }),
          }),
          h('input', {
            type: 'file', accept: 'application/json,.json', className: 'vpm-wb-file',
            onChange: (event) => {
              const picked = event?.target?.files?.[0]
              if (picked === undefined) return
              const reader = new globalThis.FileReader()
              reader.onload = () => setView({ kind: 'import', text: String(reader.result ?? '') })
              reader.readAsText(picked)
            },
          }),
          view.stripped === undefined || view.stripped.length === 0 ? null : h('div', { key: 'stripped', className: 'vpm-wb-note warn' },
            t('wbImportStripped', { n: view.stripped.length, fields: view.stripped.join('、') })),
          view.error === undefined ? null : h('div', { key: 'error', className: 'vpm-wb-note bad', role: 'alert' },
            t('wbImportBad', { reason: view.error })),
          banner,
          h('div', { className: 'vpm-wb-plan-actions', key: 'actions' },
            h('button', {
              className: 'vpm-btn primary', disabled: busy !== null || value.trim() === '',
              onClick: () => { void doImport(value) },
            }, t('wbImportDo')),
            h('button', { className: 'vpm-btn', onClick: () => { setView({ kind: 'shelf' }) } }, t('cancel'))))
      }
      const switchPlanView = () => {
        const rows = view.rows
        const currentTitle = view.current === undefined ? '' : workbenchTitle(view.current.title, lang)
        return h('div', { className: 'vpm-wb-plan', key: 'plan-switch' },
          planHead(t('wbPlanSwitch'), t('wbSwitchTitle', { title: workbenchTitle(view.detail.title, lang) }), t('wbSwitchSub')),
          kpis({
            download: rows.enable.filter((member) => bundles.get(member.name)?.installed !== true).length,
            // Both lists stay enabled; a shared member is the profile's
            // already-running copy, and it is what the switch leaves alone.
            have: rows.shared.length,
            enable: rows.enable.length,
            restart: rows.disable.length,
          }),
          h('div', { className: 'vpm-wb-rows', key: 'rows' },
            rows.enable.length === 0 ? null : h('h4', { key: 'on', className: 'vpm-wb-rows-head' }, t('wbPlanEnableHead')),
            rows.enable.map((member) => planRow({
              ...member,
              state: bundles.get(member.name)?.installed === true ? 'have' : 'install',
            }, false)),
            rows.disable.length === 0 ? null : h('h4', { key: 'off', className: 'vpm-wb-rows-head' }, t('wbPlanDisableHead', { title: currentTitle })),
            rows.disable.map((member) => planRow(member, true))),
          rows.disable.length === 0 ? null : h('div', { key: 'note', className: 'vpm-wb-note warn' },
            t('wbPlanDisableNote', { n: rows.disable.length, names: rows.disable.map((member) => member.name).join('、') })),
          banner,
          h('div', { className: 'vpm-wb-plan-actions', key: 'actions' },
            h('button', {
              className: 'vpm-btn primary',
              disabled: busy !== null || (rows.enable.length === 0 && rows.disable.length === 0),
              onClick: () => { void applySwitch({ id: view.id, detail: view.detail, rows }) },
            }, t('wbSwitch')),
            h('button', { className: 'vpm-btn', onClick: () => { setView({ kind: 'shelf' }) } }, t('cancel'))))
      }

      return h('div', { className: 'vpm-wb' },
        h('div', { className: 'vpm-wb-bar' },
          h('h3', { className: 'vpm-section-title' }, t('wbShelfTitle')),
          h('span', { className: 'vpm-grow' }),
          available ? h('button', {
            className: 'vpm-btn small',
            onClick: () => { setView({ kind: 'import', text: '' }) },
          }, t('wbImport')) : null,
          h('button', {
            className: 'vpm-btn small', disabled: reading,
            onClick: () => { void readAll() },
          }, t(reading ? 'wbLoading' : 'wbRefresh'))),
        // The banner is keyed on an available service, and it says which of the
        // two reasons produced it: a service that is absent (offer the install)
        // or one that refused this page (offer the reason, since installing
        // again cannot fix a fence). Offering the install for a refusal is what
        // trapped a user in a reinstall loop on 2026-12-03.
        available || records?.refused ? null : h('div', { key: 'missing', className: 'vpm-wb-banner', role: 'alert' },
          h('span', { className: 'vpm-wb-banner-mark' }, h(BoxIcon, { size: 15 })),
          h('span', { className: 'vpm-wb-banner-text' }, t('wbServiceMissing')),
          h('button', {
            className: 'vpm-btn small primary', disabled: installingService,
            onClick: () => { void installService() },
          }, t(installingService ? 'wbServiceInstalling' : 'wbServiceInstall'))),
        records?.refused && !available ? h('div', { key: 'refused', className: 'vpm-wb-banner', role: 'alert' },
          h('span', { className: 'vpm-wb-banner-mark' }, h(BoxIcon, { size: 15 })),
          h('span', { className: 'vpm-wb-banner-text' }, t('wbServiceRefused', { reason: records.refused }))) : null,
        reading && records === null ? h('div', { className: 'vpm-state' },
          h('span', { className: 'vpm-spin' }),
          h('p', { className: 'vpm-state-title' }, t('wbLoading'))) : null,
        h('div', { className: 'vpm-wb-scroll' },
          view.kind === 'plan-install' ? installPlanView()
            : view.kind === 'plan-switch' ? switchPlanView()
              : view.kind === 'edit' ? editView()
                : view.kind === 'import' ? importView()
                  : view.kind === 'export' ? exportView()
              : h('div', { className: 'vpm-wb-home' },
                // The degraded banner is for "no service"; the notice is the
                // answer to the last action, whatever the service now says —
                // dropping it once `available` flips would hide the very
                // sentence that says the install worked.
                available ? null : banner,
                available ? noticeBar : null,
                undoBar,
                shelf(),
                mineList())))
    }

    return {
      __internal: {
        marketText, presentedVersion, installable, prerelease, updateTarget, entryState, actionVersion, planBulk, orders, withText,
        TRANSIENT_FAILURE, RETRY_DELAY_MS, htmlImages, resolveAsset, enqueue, pump, newRequestId, runner,
        screenshotImages, withoutScreenshotSection, detailImageUrl, readmeUrls,
        restartBridge, requestRestart,
        compactCount, npmSpecName, specVersion, dshSoIndexUrlFrom, normalizeDshSo, dshSoPage, statsOfEntry, normalizeStats, marketSourceLabel,
        localizedValue, shortBundleName, bundleTitle, bundleDescription, visibility, region,
        pageCacheKey, cachedPage, rememberPage, pageCache,
        parseRepoRef, specPath, buildBundleIndex, alignUpdateSpec, gitSpecParts, hostUpdateRefused, AGENT_HINTS, QUEUE_AUTO_OPEN, ZH, EN,
        searchTerms, hasCjk, descriptionSource, dshSoScore, compareVersions, parseVersion,
        planInstall, planSwitch, deriveFromMembers, isWorkbenchId, recordBundleName,
        // The same three functions `workbench/api.mjs` exports: the page reads
        // the service's JSON through them, and `workbench/api.test.mjs` holds the
        // two copies together, so a page and a test never disagree.
        wbReadState, wbSummarize, wbToOrders,
        // `WORKBENCH_SCHEMA` is what a copied definition must carry, and
        // SERVICE_PACKAGE is how the page tells "service not installed"; the
        // page calls `fetch(API_PREFIX + …)` and never imports the service.
        WORKBENCH_SCHEMA, SERVICE_PACKAGE, API_PREFIX, WHEN_PLATFORMS,
        // The record every Workbench check drives: its reads, its cached value,
        // and the transport a headless check points at its own answerer.
        workbenchRecords,
      },
      inject: ['slots', 'locale', 'remote', 'remote.pluginMarket', 'remote.pluginManager'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), `${NS}: dictionaries`)
        // A background update check at client startup; silent on any failure and behind a toggle.
        void autoCheck(ctx.remote)
        const t = ctx.locale.bind(NS)
        // Host progress is useful only while the queue is running, but the
        // subscription lives with the plugin so the queue survives a page
        // switch. Events carry the request id we generated for each attempt.
        ctx.effect(() => {
          const offs = []
          const listen = (event, handler) => {
            try {
              const off = ctx.remote.$on(event, handler)
              if (typeof off === 'function') offs.push(off)
            } catch {
              // An older Host without this event keeps the coarse UI.
            }
          }
          listen('plugin-manager/install-state', (progress) => {
            if (progress?.requestId !== undefined) runner.progress(progress.requestId, progress.phase)
          })
          listen('plugin-manager/update-state', (progress) => {
            if (progress?.requestId !== undefined) runner.progress(progress.requestId, progress.step)
          })
          listen('plugin-manager/install-log', (chunk) => {
            if (chunk?.requestId !== undefined) runner.appendLog(chunk.requestId, chunk.text)
          })
          return () => { for (const off of offs) off() }
        }, `${NS}: install events`)
        // The toast's "view" button opens the sidebar panel when the Host
        // exposes its layout service; older Hosts keep the message only.
        let layout
        try {
          ctx.inject(['layout'], (scoped) => { layout = scoped.layout })
        } catch {
          // No layout service; the toast still reports the outcome.
        }
        const openMarket = () => {
          try { layout?.selectPanel?.('vyra-market') } catch { /* no panel service */ }
        }
        try {
          ctx.slots.inject('shell.overlay', () => ctx.slots.register({
            name: 'shell.overlay',
            id: 'vyra-market-toast',
          }, () => h(MarketToast, {
            t,
            onOpen: openMarket,
            canOpen: () => typeof layout?.selectPanel === 'function',
          })))
        } catch {
          // A Host without an overlay slot keeps the in-page outcome bar.
        }
        const useLocale = makeLocaleHook(ctx)

        // The Plugins tab is opt-out. Its registration is kept in a gate so a
        // settings switch can add or remove it without a reload.
        let tabSeat = false
        let offTab = null
        const syncTab = () => {
          if (!tabSeat) return
          const want = visibility.get().pluginsTab
          if (want && offTab === null) {
            offTab = ctx.slots.register({
              name: 'plugins.tab',
              id: 'market',
              order: 10,
              locale: NS,
              label: () => t('title'),
              inject: () => ({ remote: ctx.remote, hooks: { locale: ctx.locale }, surface: 'plugins' }),
            }, MarketTab)
          } else if (!want && offTab !== null) {
            if (typeof offTab === 'function') offTab()
            offTab = null
          }
        }
        try {
          ctx.slots.inject('plugins.tab', () => {
            tabSeat = true
            syncTab()
            return () => {
              tabSeat = false
              if (typeof offTab === 'function') offTab()
              offTab = null
            }
          })
        } catch {
          // A host without the Plugins tab keeps the other doors.
        }

        // The sidebar row is opt-out; its `main` panel stays registered even
        // when the row is off, so the completion toast can still open it.
        let sidebarSeat = false
        let offRow = null
        let offPanel = null
        const syncSidebar = () => {
          if (!sidebarSeat) return
          if (offPanel === null) {
            offPanel = ctx.slots.register({
              name: 'main',
              key: 'vyra-market',
              locale: NS,
              inject: () => ({ remote: ctx.remote, t, useLocale, surface: 'sidebar' }),
            }, MarketPanel)
          }
          const want = visibility.get().sidebar
          if (want && offRow === null) {
            offRow = ctx.slots.register({
              name: 'sidebar.panellist',
              id: 'vyra-market',
              order: 2,
              locale: NS,
              label: () => t('title'),
            }, MarketIcon)
          } else if (!want && offRow !== null) {
            if (typeof offRow === 'function') offRow()
            offRow = null
          }
        }
        try {
          ctx.slots.inject('sidebar.panellist', () => {
            sidebarSeat = true
            syncSidebar()
            return () => {
              sidebarSeat = false
              if (typeof offRow === 'function') offRow()
              offRow = null
              if (typeof offPanel === 'function') offPanel()
              offPanel = null
            }
          })
        } catch {
          // A host before the sidebar panel slot keeps the other doors.
        }

        // 设置页里的市场入口已移除（设置页菜单太窄，功能放不下）。市场保留在
        // 「插件页 → 插件市场」标签页与左侧菜单栏两处入口；网络线路、显示位置
        // 这两个开关放在插件页的「管理市场源」对话框里。

        ctx.effect(() => {
          syncTab()
          syncSidebar()
          const off = visibility.subscribe(() => {
            syncTab()
            syncSidebar()
          })
          return () => off()
        }, `${NS}: visibility`)
      },
    }
  },
})
