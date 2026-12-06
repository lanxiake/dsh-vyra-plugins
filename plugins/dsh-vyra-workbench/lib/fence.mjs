/**
 * The fence in front of every workbench request (spec 9, access control).
 *
 * Three rules, each answering a different question:
 *
 * 1. **Who is listening?** A listener bound to anything but loopback (or to
 *    every interface) is reachable by anyone who can route to the machine. Such
 *    a listener is refused unless the request's `Host` names that same
 *    authority; otherwise a DNS-rebound page could address the service as
 *    `attacker.example` while the socket is really the user's own machine.
 * 2. **Is a write same-origin?** A write must carry an `Origin` naming exactly
 *    the authority the request was sent to. A browser sends `Origin` on every
 *    state-changing `fetch`, and a page on another origin cannot forge it, so
 *    its absence on a write means the caller is not the page this service serves.
 * 3. **Is a read same-origin when it says where it came from?** Reads are
 *    allowed without `Origin` (some same-origin `GET`s omit it, and non-browser
 *    callers never send it), but a read that names an origin must name this one.
 *
 * The check runs on the raw headers, before a body byte is read, so a refused
 * request never costs the server a buffer.
 *
 * @module dsh-vyra-workbench/fence
 */

/** The methods that change something, and therefore must say where they came from. */
const WRITE_METHODS = new Set(['POST', 'PUT', 'DELETE', 'PATCH'])

/** The host names that always mean "this computer". */
const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', '::1', 'localhost'])

/** Bind addresses that mean "every interface" rather than one host. */
const ANY_INTERFACE = new Set(['0.0.0.0', '::', '[::]'])

/** The ports a browser omits because the scheme already implies them. */
const DEFAULT_PORTS = new Set(['', '80', '443'])

/**
 * The desktop client's own scheme. Its pages are the only callers that are not
 * an http origin, and are admitted only against a loopback Host (see below).
 */
const DESKTOP_SCHEME = /^dsh-app:\/\//iu

/** The refusal. `forbidden` is the only code this fence produces. */
const FORBIDDEN = Object.freeze({ ok: false, code: 'forbidden' })

/**
 * Whether a host name means this computer.
 *
 * `bindHost` is compared by name rather than by spelling, so `[::1]` and `::1`,
 * or `LOCALHOST` and `localhost`, are the same answer: the two sides come from
 * different places (the client's `Host` header and the listener's configuration)
 * and would otherwise be compared on formatting rather than meaning.
 * @param value - a bare host name, without a port.
 * @returns true for the loopback spellings, and for any `127.x.x.x` address.
 */
export function isLoopbackHostname(value) {
  const name = String(value ?? '').toLowerCase().replace(/^\[|\]$/gu, '')
  if (name === '') return false
  if (LOOPBACK_HOSTNAMES.has(name)) return true
  // The whole `127.0.0.0/8` block is loopback, and a browser can reach any of it.
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/u.test(name)
}

/**
 * Split an authority (`host` or `host:port`, or a full `scheme://...` origin)
 * into its parts. A URL does the parsing because it already knows IPv6 brackets
 * and default ports, and it is what the browser compared when it set the header.
 * @param value - the header value or bind address.
 * @returns `{ hostname, host, port }`, or `undefined` when it is not an authority.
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

/**
 * The form two authorities are compared in for same-origin.
 *
 * A `Host` header and an `Origin` name the same socket but may be written
 * differently: one carries `:80` while the other does not, or one capitalises
 * the name. Both sides are lowercased and a default port is dropped, so
 * `localhost:80` and `localhost` are one origin — the comparison a browser makes
 * itself. Non-default ports are kept, because they do separate origins.
 * @param authority - a parsed authority.
 */
function comparable(authority) {
  const hostname = authority.hostname.toLowerCase()
  const port = DEFAULT_PORTS.has(authority.port) ? '' : authority.port
  return port === '' ? hostname : `${hostname}:${port}`
}

/**
 * Whether the request's `Host` names the listener's bind address.
 *
 * A bind address often carries no port — the listener may report the interface
 * (`192.168.1.5`) rather than the authority (`192.168.1.5:53801`) — and the port
 * it listens on is the one the client already reached, so a host-only bind is
 * matched on the host name alone. A bind that names a port is matched on both.
 * @param target - the parsed `Host` authority.
 * @param bound - the parsed bind address.
 */
function sameAuthority(target, bound) {
  if (target.hostname.toLowerCase() !== bound.hostname.toLowerCase()) return false
  if (DEFAULT_PORTS.has(bound.port)) return true
  return target.port === bound.port
}

/**
 * Decide whether a request may reach the workbench service.
 *
 * @param options.method - the request method, as `req.method` gives it.
 * @param options.origin - the request's `Origin` header, or `undefined` when absent.
 * @param options.host - the request's `Host` header (authority, port included).
 * @param options.bindHost - the listener's bind address, when known: a string, or
 *   a function called per request. The function exists because the listener
 *   binds its port while this service is still being registered, so a value read
 *   at registration time can be `undefined`. A loopback bind, or a wildcard bind
 *   (`0.0.0.0` / `::`), puts no constraint on `host`; any other bind requires
 *   `host` to name the same authority.
 * @returns `{ ok: true }`, or `{ ok: false, code: 'forbidden' }`.
 */
export function fenceAllows({ method, origin, host, bindHost, secFetchSite, referer } = {}) {
  const target = parseAuthority(host)
  const bound = parseAuthority(typeof bindHost === 'function' ? bindHost() : bindHost)

  // Rule 1. A request whose `Host` cannot be parsed cannot be proven to address
  // this listener at all, so an unparseable `host` is refused alongside a
  // mismatched one — the two only differ in how they are reported.
  if (bound !== undefined
    && !isLoopbackHostname(bound.hostname)
    && !ANY_INTERFACE.has(bound.hostname)
    && (target === undefined || !sameAuthority(target, bound))) {
    return { ...FORBIDDEN }
  }

  // A page the Host itself serves without an http origin: the desktop client's
  // `dsh-app://app` scheme. It names no network peer, so what proves the caller
  // is this machine's own page is the loopback socket it reached — the label
  // alone proves nothing and is refused on any other Host.
  const onLoopback = target !== undefined && isLoopbackHostname(target.hostname)

  // Rule: a `cross-site` browser label is a refusal for reads as well as writes.
  // Chromium sets it for a request a page on another site initiated, and no
  // Origin-based rule below ever sees that case when the scheme sends no Origin.
  if (String(secFetchSite ?? '').toLowerCase() === 'cross-site') return { ...FORBIDDEN }

  // Rules 2 and 3.
  const write = WRITE_METHODS.has(String(method ?? '').toUpperCase())
  const label = typeof origin === 'string' ? origin.trim() : ''
  if (label === '') return write ? { ...FORBIDDEN } : { ok: true }
  if (label.toLowerCase() === 'null') {
    // An opaque origin: a sandboxed frame, a `data:` document, or the desktop
    // page. Only the desktop page is ours, and only when the label's Referer (a
    // header a page cannot set itself) shows the custom scheme, or the browser
    // labelled the request as its own page's.
    const sameDocument = String(secFetchSite ?? '').toLowerCase() === 'same-origin'
    const fromDesktopPage = /^dsh-app:\/\//iu.test(String(referer ?? ''))
    if (onLoopback && (sameDocument || fromDesktopPage)) return { ok: true }
    return { ...FORBIDDEN }
  }
  if (DESKTOP_SCHEME.test(label)) {
    // The desktop page's own origin. Admitted only on a loopback Host (see above).
    return onLoopback ? { ok: true } : { ...FORBIDDEN }
  }
  const source = parseAuthority(label)
  // Same-origin is the same authority after normalising the default port.
  if (source === undefined || target === undefined || comparable(source) !== comparable(target)) {
    return { ...FORBIDDEN }
  }
  return { ok: true }
}
