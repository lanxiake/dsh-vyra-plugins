/**
 * The single business implementation of DSH pilot operations.
 *
 * Same shape as vyra-dsh-console's core.js, deliberately: the FORBIDDEN table
 * is the plugin's real boundary (an agent or an external CLI may drive what
 * the harness does, never how much authority it holds), the ACTIONS table is
 * the one registry every caller dispatches through, and `present` is the one
 * helper that knows what the tool pipeline's lossless-JSON snapshot accepts.
 *
 * Nothing in this file knows which caller invoked it: the `dsh_pilot` tool,
 * the loopback RPC endpoint, and the vyra-pilot CLI all reach the same
 * `dispatch`.
 */

/** Actions that change authority. Refused for every caller, permanently. */
export const FORBIDDEN = Object.freeze({
  'sandbox.setMode': {
    reason: 'Changing the sandbox mode widens or narrows your own file and process authority.',
    alternative: 'Ask the user to change it in Settings → Permissions, or via the /permission command.',
  },
  'permission.setPreset': {
    reason: 'A permission preset bundles the sandbox mode and approval policy; switching it changes your own authority.',
    alternative: 'Ask the user to pick a preset in the composer\'s permission control.',
  },
  'approval.answer': {
    reason: 'Answering an approval request would let you authorize your own tool calls.',
    alternative: 'The user answers it in the approval prompt.',
  },
  'credentials.set': {
    reason: 'Writing a credential is a secret-handling operation reserved for the user.',
    alternative: 'Ask the user to enter it in Settings.',
  },
})

/**
 * Actions the pilot implements.
 *
 * `requiresClient` marks the actions that live only in the browser and must be
 * relayed through vyra-dsh-console's channel — the pilot does not own a Client
 * half, it reuses the console plugin's when that plugin is present. Every such
 * action degrades to `unavailable` when it is not, which is the honest answer
 * for a headless host.
 */
export const ACTIONS = Object.freeze({
  // -- self description ----------------------------------------------------
  'pilot.actions': { domain: 'pilot', mutating: false, destructive: false, requiresClient: false },
  // -- console proxy: every vyra-dsh-console action, by name -----------------
  // The wildcard cannot carry a static `destructive` flag: whether a proxied
  // action is destructive is the CONSOLE plugin's own answer (`plugin.remove`
  // is, `plugin.list` is not), and a copy of that table here would drift.
  // `destructive: 'from-console'` makes dispatch ask the published table per
  // call — see `consoleActionIsDestructive`. A static `false` here silently
  // removed the confirmation gate from every proxied destructive action
  // (found by the 2026-12-06 real-client gate test, where
  // `console.plugin.remove` ran with no `confirm`).
  'console.*': { domain: 'consoleProxy', mutating: true, destructive: 'from-console', requiresClient: false },
  // -- sessions: drive a real conversation like a user would -----------------
  'session.list': { domain: 'session', mutating: false, destructive: false, requiresClient: false },
  'session.create': { domain: 'session', mutating: true, destructive: false, requiresClient: false },
  'session.rename': { domain: 'session', mutating: true, destructive: false, requiresClient: false },
  'session.prompt': { domain: 'session', mutating: true, destructive: false, requiresClient: false },
  'session.cancel': { domain: 'session', mutating: true, destructive: false, requiresClient: false },
  'session.state': { domain: 'session', mutating: false, destructive: false, requiresClient: false },
  'session.wait': { domain: 'session', mutating: false, destructive: false, requiresClient: false },
  'session.events': { domain: 'session', mutating: false, destructive: false, requiresClient: false },
  'session.selectModel': { domain: 'session', mutating: true, destructive: false, requiresClient: false },
  'session.search': { domain: 'session', mutating: false, destructive: false, requiresClient: false },
  'session.fork': { domain: 'session', mutating: true, destructive: false, requiresClient: false },
  // -- agent teams (dsh-vyra-agent-team's HTTP surface) ----------------------
  'team.snapshot': { domain: 'team', mutating: false, destructive: false, requiresClient: false },
  'team.op': { domain: 'team', mutating: true, destructive: false, requiresClient: false },
  // -- jobs ------------------------------------------------------------------
  'jobs.list': { domain: 'jobs', mutating: false, destructive: false, requiresClient: false },
  'jobs.read': { domain: 'jobs', mutating: false, destructive: false, requiresClient: false },
  'jobs.kill': { domain: 'jobs', mutating: true, destructive: true, requiresClient: false, target: 'id' },
  // -- host lifecycle ----------------------------------------------------------
  // Relaunch is a process restart. On a desktop-shell-hosted instance it is
  // refused with guidance (the official channel is the user's own restart);
  // on a standalone `dsh web` instance it is a detached new process plus this
  // process exiting gracefully. It is NOT destructive: the operation is its
  // own inverse — run it again to come back.
  'host.status': { domain: 'host', mutating: false, destructive: false, requiresClient: false },
  'host.relaunch': { domain: 'host', mutating: true, destructive: false, requiresClient: false },
})

/**
 * Build an object from `[key, value]` entries, dropping every entry whose value
 * is `undefined`.
 *
 * A tool return value is snapshotted as lossless JSON; a key holding
 * `undefined` at any depth makes the whole value INVALID_TOOL_OUTPUT, so an
 * optional field must be omitted, never assigned `undefined`.
 */
export function present(entries) {
  const out = {}
  for (const [key, value] of Object.entries(entries)) {
    if (value !== undefined) out[key] = value
  }
  return out
}

/**
 * Recursively drop every `undefined`-valued key from a value read off a
 * service. An array holding an `undefined` element is itself dropped: a gap
 * is not representable in JSON and cannot be dropped without renumbering.
 *
 * @returns the cleaned value, or `undefined` when it cannot be represented.
 */
export function presentDeep(value) {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    const out = []
    for (const item of value) {
      const cleaned = presentDeep(item)
      if (cleaned === undefined) return undefined
      out.push(cleaned)
    }
    return out
  }
  const out = {}
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined) continue
    const cleaned = presentDeep(entry)
    if (cleaned === undefined) continue
    out[key] = cleaned
  }
  return out
}

/**
 * Which registered action a request names.
 *
 * Two families have to coexist under one wildcard:
 *
 *  - this plugin's OWN actions (`session.*`, `team.*`, `jobs.*`, `host.*`,
 *    `pilot.*`) are matched literally;
 *  - `vyra-dsh-console`'s actions are reached through `console.<name>`.
 *
 * ⚠ The console plugin's own table is mostly BARE names — `plugin.list`,
 * `ui.open`, `settings.set` — and only two of its entries (`console.actions`,
 * `console.map`) already start with `console.`. A proxy that forwarded the
 * `console.`-prefixed spelling verbatim therefore reached 2 of 30 actions and
 * answered `unknown action "console.plugin.list"` for the other 28 (found by
 * the 2026-12-06 real-client coverage run).
 *
 * So the prefix is DECORATION, not part of the forwarded name: `console.` is
 * stripped before forwarding. Two spellings are accepted because the console
 * plugin's own two prefixed entries would otherwise be unreachable:
 *
 *   console.map          → forwards "console.map"  (stripping would miss it)
 *   console.plugin.list  → forwards "plugin.list"
 *
 * Resolution order: an exact own match in this plugin's ACTIONS wins; then a
 * `console.` prefix is stripped and, if what remains names an action the
 * console plugin publishes, that bare name is forwarded; otherwise the
 * `console.`-prefixed remainder is forwarded as-is, which is how
 * `console.map`/`console.actions` keep working. The console plugin's own
 * dispatcher is still the authority on whether a forwarded name exists.
 *
 * @param name the action name as the caller spelled it.
 * @param consoleActions an optional Set of names the console plugin publishes;
 *   when supplied, a bare name it contains is preferred over the prefixed one.
 */
export function resolveAction(name, consoleActions) {
  if (typeof name !== 'string' || name === '') return undefined
  if (Object.hasOwn(ACTIONS, name)) return { name, spec: ACTIONS[name] }
  if (!name.startsWith('console.')) return undefined
  const remainder = name.slice('console.'.length)
  if (remainder === '') return undefined
  // When the console plugin publishes a table, prefer the spelling it actually
  // registers: the bare `plugin.list` for most of them, and the full
  // `console.map` for the two that already carry the prefix.
  let forward = name
  if (consoleActions instanceof Set) {
    if (consoleActions.has(remainder)) forward = remainder
    else if (consoleActions.has(name)) forward = name
  }
  return { name, spec: ACTIONS['console.*'], proxied: forward }
}

/**
 * Build the pilot over a Cordis context.
 *
 * @param ctx a Cordis context, or a bare `{ get }` stub in tests.
 * @param handlers `{ [domain]: (ctx, request) => Promise<object> }`, every one
 *   with the signature `(ctx, { action, args, spec, proxied })`.
 * @param options `confirmDestructive` makes a destructive action refuse until
 *   the caller re-runs it with `confirm: true`.
 */
export function createPilot(ctx, handlers = {}, options = {}) {
  /**
   * The console plugin's published action names, or undefined when it is not
   * mounted. Read per call (never captured) so the console plugin can attach
   * or detach without this plugin re-applying, and so the lookup stays cheap.
   */
  function consoleActionNames() {
    if (typeof options.consoleActionsOf !== 'function') return undefined
    try {
      const names = options.consoleActionsOf()
      return names instanceof Set ? names : undefined
    } catch {
      return undefined
    }
  }

  /**
   * Whether a proxied action is destructive, answered by the console plugin.
   *
   * The console plugin publishes its own action table, where `plugin.remove`
   * is marked destructive. That table is the authority; this side only reads
   * it. An action the table does not mark — or a host where the console
   * plugin publishes no table at all — is treated as NOT destructive, which
   * is the old behaviour and keeps a missing table from blocking work.
   *
   * BOTH spellings are checked. When the action-name table is unavailable the
   * forwarder keeps the caller's `console.<name>` spelling, so looking only at
   * the forwarded name would miss a real `plugin.remove` entry and silently
   * drop the gate — the same class of failure this gate exists to prevent.
   */
  function consoleActionIsDestructive(forwarded, requested) {
    if (typeof options.consoleDestructiveOf !== 'function') return false
    let set
    try {
      set = options.consoleDestructiveOf()
    } catch {
      return false
    }
    if (!(set instanceof Set)) return false
    const remainder = typeof requested === 'string' && requested.startsWith('console.')
      ? requested.slice('console.'.length)
      : undefined
    return (typeof forwarded === 'string' && set.has(forwarded))
      || (remainder !== undefined && remainder !== '' && set.has(remainder))
      || (typeof requested === 'string' && set.has(requested))
  }

  /**
   * Whether the arguments NAME the thing the action operates on.
   *
   * The confirmation gate asks "re-run with confirm: true" — advice that is
   * useless when the call is also malformed, because confirming it would only
   * produce the parameter error on the second try. A gate on a call that
   * cannot possibly run is a misleading answer, so argument validation has to
   * come first (found by the 2026-12-06 boundary test: `jobs.kill` with no id
   * answered `confirm-required` instead of `needs a job id`).
   *
   * Returning false here does NOT skip the gate; it defers to the domain
   * handler, whose own validation reports the missing argument with a message
   * that names the field.
   */
  function namesItsTarget(spec, args) {
    const target = spec.target
    if (typeof target !== 'string' || target === '') return true
    const value = args?.[target]
    return typeof value === 'string' && value !== ''
  }

  async function dispatch(action, args = {}) {
    // OWN properties only: `Object.hasOwn` guards the prototype-chain hazard
    // for both tables, so "toString" is an unknown action rather than a
    // half-refused one whose refusal envelope carries no reason.
    if (Object.hasOwn(FORBIDDEN, action)) {
      return { status: 'forbidden', action, ...FORBIDDEN[action] }
    }
    const resolved = resolveAction(action, consoleActionNames())
    if (resolved === undefined) {
      return { status: 'error', action, reason: `unknown action "${action}"` }
    }
    const { spec, proxied } = resolved
    // Authority is decided first: FORBIDDEN before ACTIONS, and the
    // confirmation gate after both, so no option makes a forbidden action
    // confirmable and no wildcard hides a destructive one.
    const destructive = spec.destructive === 'from-console'
      ? consoleActionIsDestructive(proxied, action)
      : spec.destructive === true
    if (destructive && options.confirmDestructive && args.confirm !== true && namesItsTarget(spec, args)) {
      return {
        status: 'confirm-required',
        action,
        reason: `"${action}" is irreversible; re-run with confirm: true, or ask the user first.`,
      }
    }
    const handler = handlers[spec.domain]
    if (!handler) {
      return { status: 'error', action, reason: `no handler for domain "${spec.domain}"` }
    }
    return handler(ctx, { action, args, spec, proxied })
  }

  return {
    dispatch,
    listActions: () => Object.entries(ACTIONS).map(([name, spec]) => ({ name, ...spec })),
  }
}

/** Read an optional service, or report it missing instead of throwing. */
export function requireService(ctx, key, action) {
  const service = ctx.get(key)
  if (!service) {
    return { missing: { status: 'unavailable', action, reason: `this profile has no ${key} service` } }
  }
  return { service }
}
