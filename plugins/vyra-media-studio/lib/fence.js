/**
 * The fence in front of every studio request.
 *
 * Adapted from `plugins/dsh-vyra-workbench/lib/fence.mjs`, which is the
 * audited original in this repository. The three rules answer three different
 * questions, and all three must hold before a body byte is read:
 *
 * 1. **Who is listening?** A listener bound to anything but loopback (or to
 *    every interface) is reachable by anyone who can route to the machine. Such
 *    a listener is refused unless the request's `Host` names that same
 *    authority; otherwise a DNS-rebound page could address the service as
 *    `attacker.example` while the socket is really the user's own machine.
 * 2. **Is a write same-origin?** A write must carry an `Origin` naming exactly
 *    the authority the request was sent to. A browser sends `Origin` on every
 *    state-changing `fetch`, and a page on another origin cannot forge it.
 * 3. **Is a read same-origin when it says where it came from?** Reads are
 *    allowed without `Origin`, but a read that names an origin must name this one.
 *
 * The desktop client's own `dsh-app://` scheme is admitted only against a
 * loopback `Host`, because that page is served from the same machine.
 *
 * @module dsh-vyra-media-studio/lib/fence
 */

/** Methods that change something, and therefore must say where they came from. */
const WRITE_METHODS = new Set(['POST', 'PUT', 'DELETE', 'PATCH'])

/** Host names that always mean "this computer". */
const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', '::1', 'localhost'])

/** Bind addresses that mean "every interface" rather than one host. */
const ANY_INTERFACE = new Set(['0.0.0.0', '::', '[::]'])

/** Ports a browser omits because the scheme already implies them. */
const DEFAULT_PORTS = new Set(['', '80', '443'])

/** The desktop client's own scheme. */
const DESKTOP_SCHEME = /^dsh-app:\/\//iu

/** The refusal. `forbidden` is the only code this fence produces. */
const FORBIDDEN = Object.freeze({ ok: false, code: 'forbidden' })

/**
 * Whether a host name means this computer.
 * @param {string} value - a bare host name, without a port.
 * @returns {boolean} true for the loopback spellings and any `127.x.x.x`.
 */
export function isLoopbackHostname(value) {
  const name = String(value ?? '').toLowerCase().replace(/^\[|\]$/gu, '')
  if (name === '') return false
  if (LOOPBACK_HOSTNAMES.has(name)) return true
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/u.test(name)
}

/**
 * Whether a request came from something other than a web page.
 *
 * A browser labels every request it makes: `Sec-Fetch-Site` on every fetch and
 * form submission, and `Origin` on every write. A local process driving the
 * loopback server directly (the desktop shell, a CLI, a test) sends neither.
 *
 * This is the distinction that matters. The fence exists to stop a page on
 * another origin from driving the studio; a caller that sends no fetch metadata
 * is not that page, and refusing it only breaks the legitimate local client.
 * The rule is deliberately narrow: loopback `Host` (proven below), **no**
 * `Origin`, and **no** `Sec-Fetch-Site`. A browser that omits one still sends
 * the other, so a hostile page cannot hide here.
 *
 * @param {{ origin?: unknown, secFetchSite?: unknown, target?: object }} input
 * @returns {boolean}
 */
function isLocalClient({ origin, secFetchSite, target }) {
  const labelled = typeof origin === 'string' && origin.trim() !== ''
  const browser = typeof secFetchSite === 'string' && secFetchSite.trim() !== ''
  return !labelled && !browser && target !== undefined && isLoopbackHostname(target.hostname)
}

/**
 * Split an authority into its parts.
 * @param {string} value - `host`, `host:port`, or a full `scheme://...` origin.
 * @returns {{ hostname: string, host: string, port: string } | undefined}
 */
function parseAuthority(value) {
  const text = String(value ?? '').trim()
  if (text === '') return undefined
  let url
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//iu.test(text) ? text : `http://${text}`)
  } catch {
    return undefined
  }
  return { hostname: url.hostname.replace(/^\[|\]$/gu, ''), host: url.host, port: url.port }
}

/** The form two authorities are compared in for same-origin. */
function comparable(authority) {
  const hostname = authority.hostname.toLowerCase()
  const port = DEFAULT_PORTS.has(authority.port) ? '' : authority.port
  return port === '' ? hostname : `${hostname}:${port}`
}

/** Whether the request's `Host` names the listener's bind address. */
function sameAuthority(target, bound) {
  if (target.hostname.toLowerCase() !== bound.hostname.toLowerCase()) return false
  if (DEFAULT_PORTS.has(bound.port)) return true
  return target.port === bound.port
}

/**
 * Decide whether a request may reach the studio service.
 *
 * @param {object} options
 * @param {string} options.method - the request method.
 * @param {string} [options.origin] - the `Origin` header, absent when absent.
 * @param {string} [options.host] - the `Host` header, port included.
 * @param {string | (() => string)} [options.bindHost] - the listener's bind
 *   address. A function is accepted because the listener binds its port while
 *   this service is still being registered.
 * @param {string} [options.secFetchSite] - the `Sec-Fetch-Site` label.
 * @param {string} [options.referer] - the `Referer` header.
 * @returns {{ ok: true } | { ok: false, code: 'forbidden' }}
 */
export function fenceAllows({ method, origin, host, bindHost, secFetchSite, referer } = {}) {
  const target = parseAuthority(host)
  const bound = parseAuthority(typeof bindHost === 'function' ? bindHost() : bindHost)

  // Rule 1: a Host that cannot be proven to address this listener is refused.
  if (bound !== undefined
    && !isLoopbackHostname(bound.hostname)
    && !ANY_INTERFACE.has(bound.hostname)
    && (target === undefined || !sameAuthority(target, bound))) {
    return { ...FORBIDDEN }
  }

  const onLoopback = target !== undefined && isLoopbackHostname(target.hostname)

  // A browser's own cross-site label is a refusal for reads as well as writes.
  if (String(secFetchSite ?? '').toLowerCase() === 'cross-site') return { ...FORBIDDEN }

  // Rules 2 and 3.
  const write = WRITE_METHODS.has(String(method ?? '').toUpperCase())
  const label = typeof origin === 'string' ? origin.trim() : ''
  if (label === '') {
    if (!write) return { ok: true }
    // A write with no origin is either a local client or a page that stripped
    // its origin. Only a caller that also sent no fetch metadata is the former.
    if (isLocalClient({ origin, secFetchSite, target })) return { ok: true }
    return { ...FORBIDDEN }
  }
  if (label.toLowerCase() === 'null') {
    // An opaque origin: a sandboxed frame, a `data:` document, or the desktop
    // page. Only the desktop page is ours, and the Referer proves it.
    const sameDocument = String(secFetchSite ?? '').toLowerCase() === 'same-origin'
    const fromDesktopPage = /^dsh-app:\/\//iu.test(String(referer ?? ''))
    if (onLoopback && (sameDocument || fromDesktopPage)) return { ok: true }
    return { ...FORBIDDEN }
  }
  if (DESKTOP_SCHEME.test(label)) return onLoopback ? { ok: true } : { ...FORBIDDEN }

  const source = parseAuthority(label)
  if (source === undefined || target === undefined) return { ...FORBIDDEN }

  // Two spellings of this computer are this computer. `localhost` and
  // `127.0.0.1` name the same machine over the same loopback interface, so a
  // page served at one and a request addressed to the other is still
  // same-origin in every sense that matters here. Comparing the port only
  // keeps the check meaningful; it never widens the fence past loopback,
  // because both sides must be loopback for this branch to apply.
  if (isLoopbackHostname(source.hostname) && isLoopbackHostname(target.hostname)) {
    const trim = (port) => (DEFAULT_PORTS.has(port) ? '' : port)
    return trim(source.port) === trim(target.port) ? { ok: true } : { ...FORBIDDEN }
  }

  if (comparable(source) !== comparable(target)) return { ...FORBIDDEN }
  return { ok: true }
}