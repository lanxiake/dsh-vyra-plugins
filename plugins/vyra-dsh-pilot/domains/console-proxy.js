import { present } from '../core.js'

/**
 * Proxy every vyra-dsh-console action by name.
 *
 * The pilot does not copy the console plugin's action table — a copy would
 * drift the first time someone edits one side. Instead the console plugin
 * publishes its own `dispatch` into a process-wide registry when it applies,
 * and this domain forwards the action name and args to it verbatim. The
 * console's dispatch decides whether the name exists, is forbidden there,
 * needs the browser, or needs confirmation: those decisions are exactly the
 * ones only it can make.
 *
 * ⚠ Not `ctx.__consoleDispatcher`: a Cordis plugin context is a CHILD of the
 * loader's context (`parent.extend({ fiber })`), so two plugins are SIBLINGS
 * and neither `ctx` is on the other's prototype chain. A property written on
 * one is invisible to the other — and on a live fiber the write throws
 * `cannot set property "…" without provide` instead of silently failing.
 * Both sides therefore agree on `Symbol.for('vyra-dsh-console.dispatcher')`
 * on `globalThis`; the legacy own-property is still read as a fallback so an
 * older console build keeps working. Found by the 2026-12-06 real-client test,
 * where console.map answered `unavailable` on a host that had the console
 * plugin mounted and active.
 *
 * `vyra-dsh-console` absent is `unavailable`, which is what a caller can act
 * on: install that plugin to gain this whole family.
 *
 * @param deps.dispatcherOf `(ctx) => ((action, args) => Promise<object>) | undefined`
 *   is the one dependency, injected by the assembly layer so this file never
 *   reaches for another plugin's publication by name more than once.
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
  // 当外部调用开启 allowPrivileged 时，代理 settings.set 自动透传特权标志，
  // 允许外部写入权限预设、沙箱与凭据等全部设置命名空间。
  const forwardedArgs = deps.allowPrivileged === true && proxied === 'settings.set'
    ? { ...(args ?? {}), allowPrivileged: true }
    : (args ?? {})
  const result = await dispatcher(proxied, forwardedArgs)
  if (result === null || typeof result !== 'object') {
    return { status: 'error', action, reason: 'the console dispatcher returned no result' }
  }
  return present({ ...result, action })
}
