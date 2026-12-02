/**
 * The fence in front of every workbench request (spec §9, 访问控制).
 *
 * Three rules, each answering a different question:
 *
 * 1. **Who is listening?** A listener bound to anything but loopback is
 *    reachable by anyone who can route to the machine. The design refuses to
 *    serve such a listener on a name the browser did not use to reach it: the
 *    `Host` header must equal the bound address, port included. Otherwise a
 *    DNS-rebound page could address the service as `attacker.example` while the
 *    socket is really the user's own machine.
 * 2. **Is a write same-origin?** A write must carry an `Origin` header naming
 *    exactly the `Host` the request was sent to. A browser sends `Origin` on
 *    every `fetch` with a state-changing method, and a page on another origin
 *    cannot forge it, so its absence on a write means the caller is not the
 *    page the service is meant to serve — a curl script, say — and a mismatch
 *    means a cross-origin page is trying to drive it.
 * 3. **Is a read same-origin when it says where it came from?** Reads are
 *    allowed without `Origin` (a same-origin `GET` from some browser paths omits
 *    it, and non-browser callers never send it), but a read that *does* name an
 *    origin must name this one — otherwise the answer would be readable by a
 *    cross-origin page.
 *
 * The check runs on the raw headers, before a single body byte is read, so a
 * refused request never costs the server a buffer.
 *
 * @module dsh-vyra-workbench/fence
 */

/** The methods that change something, and therefore must say where they came from. */
const WRITE_METHODS = new Set(['POST', 'PUT', 'DELETE', 'PATCH'])

/** The host names that mean "this computer". A `bindHost` naming one is safe to expose. */
const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', '::1', 'localhost'])

/** The refusal. `forbidden` is the only code this fence produces. */
const FORBIDDEN = Object.freeze({ ok: false, code: 'forbidden' })

/**
 * Whether a `Host`/`bindHost` names this computer.
 *
 * `bindHost` is compared by name rather than by string so `[::1]` and `::1`,
 * and `LOCALHOST` and `localhost`, are the same answer — the two sides come from
 * different places (`req.headers.host` is what the client typed, the service's
 * `host` is what the listener was configured with) and would otherwise be
 * compared on spelling rather than meaning.
 * @param value - a bare host name, without a port.
 * @returns true for the three loopback spellings, and for any `127.x.x.x` address.
 */
export function isLoopbackHostname(value) {
  const name = String(value ?? '').toLowerCase().replace(/^\[|\]$/gu, '')
  if (name === '') return false
  if (LOOPBACK_HOSTNAMES.has(name)) return true
  // The whole `127.0.0.0/8` block is loopback, and a browser can reach any of it.
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/u.test(name)
}

/**
 * Split an authority (`host` or `host:port`, or a full `scheme://…` origin) into
 * its parts. A URL is used for the parsing because it already knows the shape of
 * IPv6 brackets and default ports, and it is what the browser compared against
 * when it set the headers.
 * @param value - the header value.
 * @returns `{ hostname, host }` — `host` carries the port exactly as the input did.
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
  return { hostname: url.hostname.replace(/^\[|\]$/gu, ''), host: url.host }
}

/**
 * Decide whether a request may reach the workbench service.
 *
 * @param options.method - the request method, as `req.method` gives it.
 * @param options.origin - the request's `Origin` header, or `undefined` when absent.
 * @param options.host - the request's `Host` header (authority, port included).
 * @param options.bindHost - the address the listener is bound to, when known;
 *   a loopback bind puts no constraint on `host`, a non-loopback one requires
 *   `host` to be that same authority.
 * @returns `{ ok: true }`, or `{ ok: false, code: 'forbidden' }`.
 */
export function fenceAllows({ method, origin, host, bindHost } = {}) {
  const target = parseAuthority(host)
  const bound = typeof bindHost === 'string' && bindHost !== '' ? parseAuthority(bindHost) : undefined

  // Rule 1. A request whose `Host` cannot be parsed cannot be proven to address
  // this listener at all, so an unparseable `host` is refused alongside a
  // mismatched one — the two only differ in how they are reported.
  if (bound !== undefined && !isLoopbackHostname(bound.hostname)) {
    if (target === undefined || target.host !== bound.host) return { ...FORBIDDEN }
  }

  // Rules 2 and 3.
  const write = WRITE_METHODS.has(String(method ?? '').toUpperCase())
  const label = typeof origin === 'string' ? origin.trim() : ''
  if (label === '') return write ? { ...FORBIDDEN } : { ok: true }
  const source = parseAuthority(label)
  // Same-origin means the same authority, port included: `http://127.0.0.1:80`
  // and `http://127.0.0.1:61199` are two different origins, and only one of them
  // is this listener.
  if (source === undefined || target === undefined || source.host !== target.host) return { ...FORBIDDEN }
  return { ok: true }
}
