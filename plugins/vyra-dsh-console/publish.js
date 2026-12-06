/**
 * Expose a console dispatcher on a plugin context for other plugins to proxy.
 *
 * `dsh-vyra-dsh-pilot` forwards its `console.*` actions here rather than
 * keeping a second copy of the ACTIONS table — a copy would drift the first
 * time either side is edited. This publication lives in its own module so the
 * same edit works whether it is applied to the current `index.js` or to the
 * `master` line of this plugin: they both call `createConsole` and both keep
 * the resulting object as a local named `console_` in `apply`.
 *
 * The published function IS the `dispatch` that the panel and the `dsh_console`
 * tool call, so FORBIDDEN, the confirmation gate and every domain handler
 * behave identically no matter which side asked.
 *
 * A plain own property (like `__consoleChannel` above it) rather than a Cordis
 * service: this is process-local state shared by cooperating plugins, not an
 * extension point anything else should resolve.
 *
 * @param ctx the plugin's Cordis context.
 * @param console_ the object `createConsole(...)` returned.
 */
export function publishDispatcher(ctx, console_) {
  if (ctx === null || typeof ctx !== 'object') return
  if (console_ === null || typeof console_ !== 'object' || typeof console_.dispatch !== 'function') return
  try {
    ctx.__consoleDispatcher = (action, args) => console_.dispatch(action, args)
  } catch {
    // A context that forbids own-property writes is not this plugin's
    // concern: the dispatcher simply stays unpublished and the pilot's
    // console proxy reports the console plugin as unavailable.
  }
}
