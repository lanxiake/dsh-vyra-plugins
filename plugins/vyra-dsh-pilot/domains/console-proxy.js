import { present } from '../core.js'

/**
 * Proxy every vyra-dsh-console action by name.
 *
 * The pilot does not copy the console plugin's action table — a copy would
 * drift the first time someone edits one side. Instead the console plugin
 * publishes its own `dispatch` on its context (`ctx.__consoleDispatcher`) when
 * it applies, and this domain forwards the action name and args to it
 * verbatim. The console's dispatch decides whether the name exists, is
 * forbidden there, needs the browser, or needs confirmation: those decisions
 * are exactly the ones only it can make.
 *
 * `vyra-dsh-console` absent is `unavailable`, which is what a caller can act
 * on: install that plugin to gain this whole family.
 *
 * @param deps.dispatcherOf `(ctx) => ((action, args) => Promise<object>) | undefined`
 *   is the one dependency, injected by the assembly layer so this file never
 *   reaches for another plugin's context property by name more than once.
 */
export async function consoleProxyDomain(ctx, { action, args, proxied }, deps = {}) {
  const dispatcher = typeof deps.dispatcherOf === 'function' ? deps.dispatcherOf(ctx) : undefined
  if (typeof dispatcher !== 'function') {
    return {
      status: 'unavailable',
      action,
      reason: 'console proxy needs the vyra-dsh-console plugin, which is not active in this profile',
      fix: 'Install and enable dsh-vyra-dsh-console, then retry.',
    }
  }
  // Forward untouched: the console's dispatch is the boundary authority for
  // its own actions (FORBIDDEN first, confirm gate included) and a proxied
  // name it does not know comes back as its own `unknown action` answer.
  const result = await dispatcher(proxied, args ?? {})
  if (result === null || typeof result !== 'object') {
    return { status: 'error', action, reason: 'the console dispatcher returned no result' }
  }
  return present({ ...result, action })
}
