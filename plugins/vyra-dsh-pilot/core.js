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
  // A mutating proxy is mutating; plugin.remove (destructive) stays behind the
  // confirmation gate exactly as it is in the console plugin.
  'console.*': { domain: 'consoleProxy', mutating: true, destructive: false, requiresClient: false },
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
  'jobs.kill': { domain: 'jobs', mutating: true, destructive: true, requiresClient: false },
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
 * `console.*` is the one wildcard: it stands for "any action dsh-vyra-dsh-console
 * registers", so the pilot does not have to copy that plugin's table (a copy
 * would drift the first time someone edits one side). The console plugin's own
 * dispatch decides whether a proxied name exists, is forbidden there, or needs
 * confirmation — this side only forwards.
 */
export function resolveAction(name) {
  if (typeof name !== 'string' || name === '') return undefined
  if (Object.hasOwn(ACTIONS, name)) return { name, spec: ACTIONS[name] }
  if (name.startsWith('console.')) {
    return { name, spec: ACTIONS['console.*'], proxied: name }
  }
  return undefined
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
  async function dispatch(action, args = {}) {
    // OWN properties only: `Object.hasOwn` guards the prototype-chain hazard
    // for both tables, so "toString" is an unknown action rather than a
    // half-refused one whose refusal envelope carries no reason.
    if (Object.hasOwn(FORBIDDEN, action)) {
      return { status: 'forbidden', action, ...FORBIDDEN[action] }
    }
    const resolved = resolveAction(action)
    if (resolved === undefined) {
      return { status: 'error', action, reason: `unknown action "${action}"` }
    }
    const { spec, proxied } = resolved
    // Authority is decided first: FORBIDDEN before ACTIONS, and the
    // confirmation gate after both, so no option makes a forbidden action
    // confirmable and no wildcard hides a destructive one.
    if (spec.destructive && options.confirmDestructive && args.confirm !== true) {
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
