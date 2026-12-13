/**
 * Expose a console dispatcher for other plugins to proxy.
 *
 * `dsh-vyra-dsh-pilot` forwards its `console.*` actions here rather than
 * keeping a second copy of the ACTIONS table — a copy would drift the first
 * time either side is edited.
 *
 * ⚠ Why a process-global registry and not `ctx.__consoleDispatcher`:
 * a Cordis plugin's `ctx` is a CHILD of the loader's context
 * (`Fiber` does `parent.extend({ fiber })`, and `extend()` returns
 * `Object.create(parent)`). Two plugins are therefore SIBLINGS — neither
 * `ctx` is on the other's prototype chain, so a property written on one is
 * invisible to the other. Worse, writing an unknown property on a context
 * whose fiber is live throws `cannot set property "…" without provide`, and
 * the old `try { ctx.__x = … } catch {}` here swallowed exactly that, so the
 * pilot silently reported the console plugin as "not active" forever (found
 * by the 2026-12-06 real-client test).
 *
 * The registry is keyed by a `Symbol.for` name, which is process-wide by
 * construction and survives two copies of this module being loaded from
 * different paths. `globalThis` is the shared object both plugins already
 * have; this adds no new service name to the Cordis graph and cannot collide
 * with one.
 *
 * The published value IS the `dispatch` that the panel and the `dsh_console`
 * tool call, so FORBIDDEN, the confirmation gate and every domain handler
 * behave identically no matter which side asked.
 *
 * @param ctx the plugin's Cordis context (kept for signature compatibility;
 *   the registry deliberately does not depend on it).
 * @param console_ the object `createConsole(...)` returned.
 * @returns true when the dispatcher was published.
 */
export const DISPATCHER_KEY = Symbol.for('vyra-dsh-console.dispatcher')

/**
 * The published action NAMES, alongside the dispatcher.
 *
 * The proxy needs to know which spelling the console plugin registers: most
 * of its actions are bare (`plugin.list`), but `console.map` and
 * `console.actions` already carry the prefix, so a proxy cannot derive the
 * right name from a `console.`-prefixed request. Published as a Set of names.
 */
export const ACTION_NAMES_KEY = Symbol.for('vyra-dsh-console.actionNames')

/**
 * The DESTRUCTIVE action names, so a proxy can apply the confirmation gate.
 *
 * The pilot's `console.*` wildcard cannot decide this statically: whether a
 * proxied action is irreversible is this plugin's answer (`plugin.remove` is,
 * `plugin.list` is not). Publishing the set lets the proxy keep the gate
 * without copying the table. Found missing by the 2026-12-06 real-client gate
 * test, where `console.plugin.remove` ran with no `confirm: true`.
 */
export const DESTRUCTIVE_KEY = Symbol.for('vyra-dsh-console.destructive')

export function publishDispatcher(ctx, console_) {
  if (console_ === null || typeof console_ !== 'object' || typeof console_.dispatch !== 'function') return false
  try {
    globalThis[DISPATCHER_KEY] = (action, args) => console_.dispatch(action, args)
    try {
      const names = typeof console_.listActions === 'function' ? console_.listActions() : []
      const entries = Array.isArray(names) ? names.filter((entry) => entry !== null && typeof entry === 'object') : []
      const set = new Set(entries.map((entry) => entry.name).filter((n) => typeof n === 'string' && n !== ''))
      if (set.size > 0) globalThis[ACTION_NAMES_KEY] = set
      const destructive = new Set(
        entries.filter((entry) => entry.destructive === true)
          .map((entry) => entry.name)
          .filter((n) => typeof n === 'string' && n !== ''),
      )
      globalThis[DESTRUCTIVE_KEY] = destructive
    } catch {
      // A console object without a usable table still proxies by name; the
      // pilot then forwards the caller's spelling, which is the old behaviour.
    }
    return true
  } catch {
    // A frozen global object is not this plugin's concern: the dispatcher
    // simply stays unpublished and the pilot reports the proxy as unavailable.
    return false
  }
}

/**
 * Read another plugin's published console dispatcher, or `undefined`.
 *
 * Reads BOTH the registry and the legacy `ctx.__consoleDispatcher` own
 * property, so a host running an older console build keeps working.
 */
export function readDispatcher(ctx) {
  const registered = globalThis[DISPATCHER_KEY]
  if (typeof registered === 'function') return registered
  const legacy = ctx?.__consoleDispatcher
  return typeof legacy === 'function' ? legacy : undefined
}
