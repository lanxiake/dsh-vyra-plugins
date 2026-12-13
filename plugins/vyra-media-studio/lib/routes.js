/**
 * The HTTP surface: one exact path per operation under `/api/media-studio`.
 *
 * Four rules hold for every request, all inherited from
 * `plugins/dsh-vyra-workbench/lib/routes.mjs`:
 *
 * 1. the fence runs on raw headers before a body byte is read;
 * 2. a body over {@link MAX_BODY_BYTES} is refused with `413` and the connection
 *    is dropped, never buffered to the limit and then checked;
 * 3. a path segment is decoded once and then matched against a whitelist, so an
 *    encoded slash cannot smuggle another segment past routing;
 * 4. a failure answers `500 { error: { code: 'internal', message } }` with no
 *    stack, because the caller is a browser page.
 *
 * @module dsh-vyra-media-studio/lib/routes
 */

import { fenceAllows } from './fence.js'

/** Everything this plugin serves lives under this prefix. */
export const API_PREFIX = '/api/media-studio'

/** The largest request body accepted, in bytes. */
export const MAX_BODY_BYTES = 256 * 1024

/** The one error envelope. */
export function failure(code, message) {
  return { error: { code, message } }
}

/**
 * Write one JSON answer.
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {unknown} payload
 */
export function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  })
  res.end(body)
}

/**
 * Read a request body, refusing anything over the limit.
 *
 * The size is checked as chunks arrive rather than after the whole body is in
 * memory: a caller that streams megabytes gets cut off at the limit.
 *
 * @param {import('node:http').IncomingMessage} req
 * @returns {Promise<{ ok: true, value: unknown } | { ok: false, code: string }>}
 */
export function readBody(req) {
  return new Promise((resolve) => {
    const chunks = []
    let size = 0
    let settled = false

    const finish = (result) => {
      if (settled) return
      settled = true
      resolve(result)
    }

    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        finish({ ok: false, code: 'too-large' })
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (settled) return
      const text = Buffer.concat(chunks).toString('utf8').trim()
      if (text === '') return finish({ ok: true, value: undefined })
      try {
        finish({ ok: true, value: JSON.parse(text) })
      } catch {
        finish({ ok: false, code: 'bad-json' })
      }
    })
    req.on('error', () => finish({ ok: false, code: 'aborted' }))
  })
}

/**
 * One route: a method, a pattern of literal segments and `:name` captures, and
 * the handler.
 * @typedef {object} Route
 * @property {string} method
 * @property {string[]} segments
 * @property {(context: object) => Promise<unknown> | unknown} handler
 */

/**
 * Build a route table from `[method, path, handler]` tuples.
 *
 * A pattern segment starting with `:` captures one segment; every other segment
 * must match literally. A capture is decoded exactly once, after the raw
 * segment is known not to be a slash, so `%2F` cannot become a new segment.
 *
 * @param {Array<[string, string, Function]>} definitions
 * @returns {Route[]}
 */
export function routeTable(definitions) {
  return definitions.map(([method, path, handler]) => ({
    method: method.toUpperCase(),
    segments: path.split('/').filter(Boolean),
    handler,
  }))
}

/**
 * Match a request path against the table.
 * @param {Route[]} routes
 * @param {string} method
 * @param {string} pathname
 * @returns {{ route: Route, params: Record<string, string> } | undefined}
 */
export function matchRoute(routes, method, pathname) {
  if (!pathname.startsWith(`${API_PREFIX}/`)) return undefined
  const rest = pathname.slice(API_PREFIX.length)
  const raw = rest.split('/').filter(Boolean)
  for (const route of routes) {
    if (route.method !== method.toUpperCase()) continue
    if (route.segments.length !== raw.length) continue
    const params = {}
    let matched = true
    for (let index = 0; index < route.segments.length; index += 1) {
      const pattern = route.segments[index]
      const value = raw[index]
      if (pattern.startsWith(':')) {
        if (value.includes('/')) { matched = false; break }
        let decoded
        try {
          decoded = decodeURIComponent(value)
        } catch {
          matched = false
          break
        }
        if (decoded === '' || decoded.includes('/')) { matched = false; break }
        params[pattern.slice(1)] = decoded
        continue
      }
      if (pattern !== value) { matched = false; break }
    }
    if (matched) return { route, params }
  }
  return undefined
}

/**
 * Build the request handler this plugin registers on the host's web server.
 *
 * @param {object} options
 * @param {Route[]} options.routes - from {@link routeTable}.
 * @param {() => string | undefined} options.bindHost - the listener's bind address.
 * @param {(message: string, error?: unknown) => void} [options.log] - a sink for
 *   failures that must not reach the browser.
 * @param {object} [options.ctx] - the plugin context, for the few routes that
 *   need a host service (the model, for AI-assisted search). Passed through
 *   rather than captured by the route table so a host without `llm` simply
 *   finds nothing there.
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void>}
 */
export function createHandler({ routes, bindHost, log, ctx }) {
  return async function handle(req, res) {
    const seen = {
      method: req.method,
      origin: req.headers.origin,
      host: req.headers.host,
      bindHost,
      secFetchSite: req.headers['sec-fetch-site'],
      referer: req.headers.referer,
    }
    const allowed = fenceAllows(seen)
    if (!allowed.ok) {
      // The refusal names what it actually saw. "来源不被允许" alone is
      // unactionable: the only way to tell a stale page from a local client
      // from a real cross-site attempt is the headers themselves, and they are
      // already on the request. Only header values are echoed — no body, no
      // credentials — and the caller that reaches this line is by definition
      // not trusted, so showing it its own headers reveals nothing.
      const detail = [
        `${seen.method} ${req.url ?? '/'}`,
        `origin=${typeof seen.origin === 'string' ? seen.origin : '(none)'}`,
        `host=${typeof seen.host === 'string' ? seen.host : '(none)'}`,
        `sec-fetch-site=${typeof seen.secFetchSite === 'string' ? seen.secFetchSite : '(none)'}`,
        `bind=${typeof bindHost === 'function' ? bindHost() : String(bindHost ?? '(none)')}`,
      ].join('; ')
      log?.('media-studio: refused a request', detail)
      sendJson(res, 403, { ...failure('forbidden', '来源不被允许'), detail })
      return
    }

    let pathname
    try {
      pathname = new URL(req.url ?? '/', 'http://placeholder').pathname
    } catch {
      sendJson(res, 400, failure('bad-path', '无法解析的路径'))
      return
    }

    const matched = matchRoute(routes, req.method ?? 'GET', pathname)
    if (!matched) {
      sendJson(res, 404, failure('not-found', '没有这个接口'))
      return
    }

    let body
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const read = await readBody(req)
      if (!read.ok) {
        if (read.code === 'too-large') {
          sendJson(res, 413, failure('too-large', `请求体不能超过 ${MAX_BODY_BYTES} 字节`))
          return
        }
        if (read.code === 'bad-json') {
          sendJson(res, 400, failure('bad-json', '请求体不是合法 JSON'))
          return
        }
        sendJson(res, 400, failure('aborted', '请求被中断'))
        return
      }
      body = read.value
    }

    try {
      const url = new URL(req.url ?? '/', 'http://placeholder')
      const result = await matched.route.handler({
        params: matched.params,
        query: Object.fromEntries(url.searchParams),
        body,
        req,
        ctx,
      })
      sendJson(res, 200, result ?? { ok: true })
    } catch (error) {
      // The caller only ever sees a stack-free envelope, so this line is the
      // sole record of what actually broke. Keep both sinks: the host logger
      // for the operator, and stderr so a dev run shows it immediately.
      log?.('route failed ' + req.method + ' ' + req.url + ': ' + (error?.message ?? error), error)
      try {
        process.stderr.write('[media-studio] route failed ' + req.method + ' ' + req.url + ': ' + String(error?.stack ?? error) + '\n')
      } catch {
        // A closed stderr must not mask the real error.
      }
      sendJson(res, 500, failure('internal', '内部错误'))
    }
  }
}