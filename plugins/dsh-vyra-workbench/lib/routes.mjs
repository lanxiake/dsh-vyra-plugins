/**
 * The workbench service's HTTP surface: one prefix, ten routes, and a fence in
 * front of all of them (spec 8.2, 9).
 *
 * `createRoutes(...)` returns the bare `(req, res) => Promise<void>` the host's
 * `webServer.register` wants as a `prefix` handler at `/vyra-workbench/api`.
 * The prefix match passes the handler the whole pathname, so this module strips
 * the prefix itself and works on what follows it.
 *
 * Nothing here touches the network, the host or a browser: every answer comes
 * from `lib/store.mjs`, `lib/record.mjs` or the injected `templates()`.
 *
 * Four rules hold on every request, and each lives in one place:
 *
 * - the fence runs first, before a byte of body is read, so a refused request
 *   costs no buffer;
 * - the body is capped at {@link BODY_LIMIT} bytes while it arrives, so an
 *   oversized upload is cut at the byte that crosses the limit, never stored in
 *   full and judged afterwards;
 * - a workbench id is decoded and then checked against `isWorkbenchId`, so the
 *   only value that can reach a path is one the store already accepts;
 * - a handler that throws answers `500 { code: 'internal' }` and hands the error
 *   to the injected `log`. A stack trace is never sent: it names the user's
 *   directories, and this service is reachable by a browser.
 *
 * @module dsh-vyra-workbench/routes
 */

import { fenceAllows } from './fence.mjs'
import { checkRecords, writeRecord } from './record.mjs'
import { isWorkbenchId, validateUserWorkbench } from './schema.mjs'
import { createStore } from './store.mjs'

/** The one prefix the service owns. */
export const API_PREFIX = '/vyra-workbench/api'

/** The largest body accepted, in bytes (spec 9: request body at most 256 KiB). */
export const BODY_LIMIT = 256 * 1024

/** How many `state.history` entries `GET state` returns. */
const HISTORY_LIMIT = 20

/** The fixed routes, keyed by `<method> <path below the prefix>`. */
const ROUTES = new Map([
  ['GET /state', 'state'],
  ['GET /workbenches', 'listWorkbenches'],
  ['GET /templates', 'templates'],
  ['POST /workbenches/import', 'importWorkbenches'],
  ['POST /apply', 'apply'],
  ['POST /undo', 'undo'],
  ['POST /record', 'record'],
])

/** The methods `/workbenches/<id>` answers. Any other method there is a 404. */
const WORKBENCH_METHODS = new Set(['GET', 'PUT', 'DELETE'])

/** The closed set of codes an error body may carry. */
const CODES = {
  badRequest: 'bad-request',
  forbidden: 'forbidden',
  notFound: 'not-found',
  tooLarge: 'too-large',
  internal: 'internal',
}

/**
 * The one error shape a client is told about: a code from a closed set, and a
 * message meant for a human.
 * @param code - one of {@link CODES}.
 * @param message - what went wrong, in words the user can act on.
 * @param extra - further fields that belong inside `error` (never beside it).
 */
function failure(code, message, extra = {}) {
  return { error: { code, message, ...extra } }
}

/**
 * A refusal that names every problem at once.
 *
 * The list goes *inside* `error` as `details`: a response carrying `errors` or
 * `workbenches` beside `error` would be two shapes at once, and a client that
 * reads `error` alone would miss what it must fix.
 * @param code - one of {@link CODES}.
 * @param details - one string per problem found.
 */
function failureWithDetails(code, details) {
  return failure(code, details.join('; '), { details })
}

/** Write one JSON answer, uncached, always in the same encoding. */
function sendJson(res, status, body, extraHeaders = {}) {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': String(Buffer.byteLength(text)),
    ...extraHeaders,
  })
  res.end(text)
}

/**
 * Refuse an oversized body, and stop the upload.
 *
 * The `413` goes back as a complete response. Nothing of the body is kept: the
 * request is put into flowing mode so an upload still in flight is read and
 * discarded at arrival speed instead of held, and the connection then closes —
 * a caller that keeps pushing learns the connection is gone, while one that had
 * already finished sending simply reads the answer.
 * @param req - the incoming request.
 * @param res - the response to answer with `413`.
 */
function refuseTooLarge(req, res) {
  sendJson(res, 413, failure(CODES.tooLarge, `request body over ${BODY_LIMIT} bytes`), { connection: 'close' })
  req.resume()
}

/**
 * Read the request body as text, refusing anything over {@link BODY_LIMIT}.
 *
 * The cap runs in two places and they answer different attacks. A **declared**
 * length past the limit is refused before a byte is read: `Buffer.concat` sizes
 * its result from `body.length`, so a caller claiming 5 TiB would otherwise get
 * that allocation attempted before any check. A body with **no** declared length
 * (chunked) is counted as it arrives and refused at the chunk that crosses the
 * limit. Neither path ever holds more than one chunk past the cap.
 *
 * An upload the caller abandons (`aborted`, or a close before the declared
 * length arrived) is an ordinary `bad-request`: the caller went away, which is
 * not a server fault and must not become a 500 or a log entry.
 *
 * @param req - the incoming request.
 * @param res - answered with `413` when the body is too large.
 * @returns `{ ok: true, text }`, `{ ok: false, answered: true }` when the `413` is
 *   already written, or `{ ok: false, incomplete: true }` when the upload ended early.
 */
async function readBody(req, res) {
  const header = req.headers['content-length']
  const declared = typeof header === 'string' && /^\d+$/u.test(header) ? Number(header) : undefined
  if (declared !== undefined && declared > BODY_LIMIT) {
    refuseTooLarge(req, res)
    return { ok: false, answered: true }
  }

  // Sized from the (already checked) declared length, so the joined buffer is
  // allocated at most once; a chunked body grows from an empty list.
  const chunks = []
  let total = 0
  try {
    for await (const chunk of req) {
      total += chunk.length
      if (total > BODY_LIMIT) {
        refuseTooLarge(req, res)
        return { ok: false, answered: true }
      }
      chunks.push(chunk)
    }
  } catch {
    // A destroyed or aborted request stream throws out of the iteration; the
    // caller left, so this is reported as a bad request and nothing is logged.
    return { ok: false, incomplete: true }
  }
  if (req.destroyed && !req.readableEnded) return { ok: false, incomplete: true }
  if (declared !== undefined && total < declared) return { ok: false, incomplete: true }

  const text = chunks.length === 0 ? '' : Buffer.concat(chunks, total).toString('utf8')
  return { ok: true, text }
}


/**
 * Parse a JSON body.
 *
 * An empty body is `undefined`, which every route taking an optional body
 * (`undo`, `record`) reads as "no body"; a route that needs one reports the
 * missing field itself. Anything else must be well-formed JSON: a parse error is
 * the caller's problem, so it is reported, never thrown.
 * @param text - the body as read.
 * @returns `{ ok: true, value }`, or `{ ok: false, message }`.
 */
function parseJson(text) {
  if (text.trim() === '') return { ok: true, value: undefined }
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch {
    return { ok: false, message: 'body is not valid JSON' }
  }
}

/**
 * The one line a summary shows for a localized title.
 * @param title - the stored `title` map.
 * @param id - used when the document has no title.
 */
function displayTitle(title, id) {
  if (typeof title !== 'object' || title === null) return id
  return title.zh ?? title.en ?? Object.values(title)[0] ?? id
}

/**
 * `id` with `-2`, `-3`, ... appended until `taken` does not hold it.
 * @param id - a valid workbench id that is already taken.
 * @param taken - the ids in use, including the ones this import just stored.
 */
function freeId(id, taken) {
  for (let suffix = 2; ; suffix += 1) {
    // The suffix can push the id past its 40-character cap; the head is trimmed
    // to make room rather than producing an id nobody can address.
    const tail = `-${suffix}`
    const candidate = `${id.slice(0, 40 - tail.length)}${tail}`
    if (!isWorkbenchId(candidate) || !taken.has(candidate)) return candidate
  }
}

/**
 * The one-line summary of a stored workbench.
 *
 * Deliberately NOT the document: a list of twenty workbenches carrying their
 * members, nav and actions would be an order of magnitude more bytes for the
 * four things a shelf draws - the title, how many members, how many of them are
 * enabled, and whether this is the active one. `GET workbenches/<id>` answers the
 * whole document for a caller that needs it.
 *
 * `lastEdit` and `origin` ride along because they are the two facts a card cannot
 * derive. `dirty` says a workbench was changed; only `lastEdit` says by whom, and
 * a page that receives `dirty` alone has to credit the person for an Agent's edit.
 * Both are single small objects, not the member array the summary excludes.
 * @param workbench - a stored definition.
 * @param active - the id of the active workbench, or `null`.
 */
function summarize(workbench, active) {
  const members = Array.isArray(workbench.members) ? workbench.members : []
  return {
    id: workbench.id,
    title: displayTitle(workbench.title, workbench.id),
    members: members.length,
    enabled: members.filter((member) => member?.enabled !== false).length,
    active: workbench.id === active,
    dirty: workbench.dirty === true,
    updatedAt: workbench.updatedAt ?? null,
    origin: workbench.origin ?? null,
    lastEdit: workbench.lastEdit ?? null,
  }
}

/**
 * Build the handler for `/vyra-workbench/api`.
 *
 * @param options.root - the storage root, usually `workbenchRoot()`.
 * @param options.templates - `() => Template[]`, called per request. The
 *   templates are the market index's top-level `workbenches`, which the caller
 *   already holds, so `GET templates` never touches the network.
 * @param options.now - the clock, injectable for tests. The store stamps its own
 *   files, so this dates only the log entry of a failed request.
 * @param options.log - receives a handler's exception. Defaults to
 *   `console.warn`, so a failure is visible in a composition that passed nothing.
 * @param options.bindHost - the listener's bind address, when known. The fence
 *   requires `Host` to equal it whenever it is not loopback.
 * @returns `(req, res) => Promise<void>`.
 */
export function createRoutes({ root, templates, now, log, bindHost } = {}) {
  if (typeof root !== 'string' || root === '') throw new TypeError('createRoutes: root must be a non-empty path')
  if (typeof templates !== 'function') throw new TypeError('createRoutes: templates must be a function')

  const store = createStore({ root })
  const report = typeof log === 'function' ? log : (error) => { console.warn(error) }

  /**
   * The path below the service prefix with the query dropped, or `undefined`
   * when the request is not under the prefix.
   * @param url - `req.url`.
   */
  function belowPrefix(url) {
    const raw = String(url ?? '')
    const query = raw.indexOf('?')
    const path = query === -1 ? raw : raw.slice(0, query)
    if (path === API_PREFIX) return '/'
    if (!path.startsWith(`${API_PREFIX}/`)) return undefined
    return path.slice(API_PREFIX.length)
  }

  /**
   * A path segment turned into a workbench id, or `undefined` when it is not one.
   *
   * Every segment of this API is one workbench id. A `/` after decoding is the
   * escape the design names, and it is refused here - before any code joins the
   * value onto a directory - rather than left to be caught later.
   * @param segment - the raw path segment.
   */
  function readId(segment) {
    let decoded
    try {
      decoded = decodeURIComponent(segment)
    } catch {
      return undefined
    }
    return isWorkbenchId(decoded) ? decoded : undefined
  }

  // ---------------------------------------------------------------- handlers

  function getState() {
    const state = store.state()
    return [200, {
      version: state.version,
      active: state.active,
      workbenches: store.list().map((workbench) => workbench.id),
      history: state.history.slice(-HISTORY_LIMIT),
      unreadable: store.unreadable().map((entry) => entry.file),
    }]
  }

  function listWorkbenches() {
    const active = store.state().active
    return [200, store.list().map((workbench) => summarize(workbench, active))]
  }

  /** `?full=1` and no query are the same answer: one workbench is always whole. */
  function getWorkbench(id) {
    const stored = store.read(id)
    return stored === undefined ? [404, failure(CODES.notFound, `no workbench "${id}"`)] : [200, stored]
  }

  function putWorkbench(id, body) {
    if (body === undefined || typeof body !== 'object' || body === null || Array.isArray(body)) {
      return [400, failure(CODES.badRequest, 'body must be a workbench object')]
    }
    if (body.id !== id) {
      return [400, failure(CODES.badRequest, `body id ${JSON.stringify(body.id)} does not match the path id "${id}"`)]
    }
    const written = store.write(body)
    if (!written.ok) return [400, failureWithDetails(CODES.badRequest, written.errors)]
    return [200, { ok: true, workbench: written.workbench, stripped: written.stripped }]
  }

  function deleteWorkbench(id) {
    if (!store.remove(id)) return [404, failure(CODES.notFound, `no workbench "${id}"`)]
    return [200, { ok: true }]
  }

  function importWorkbenches(body) {
    // Two shapes: one document, or `{ workbenches: [...] }`. Anything else is
    // reported rather than guessed at.
    const incoming = Array.isArray(body?.workbenches) ? body.workbenches : body === undefined ? [] : [body]
    if (incoming.length === 0) {
      return [400, failure(CODES.badRequest, 'body must be a workbench or { workbenches: [...] }')]
    }

    const stored = []
    const stripped = []
    const errors = []
    // Ids taken by the store and by this import, so two entries colliding with
    // each other are renamed as well as one colliding with a stored file.
    const taken = new Set(store.list().map((workbench) => workbench.id))
    for (const entry of incoming) {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
        errors.push('an imported entry is not an object')
        continue
      }
      const wanted = entry.id
      // A colliding id is renamed only when it *is* an id; a body whose id is
      // malformed is left for `store.write` to refuse, with its own reason.
      const id = isWorkbenchId(wanted) && taken.has(wanted) ? freeId(wanted, taken) : wanted
      // The suffix is chosen against `taken`, but the store is the one that
      // decides where a file goes: if it still lands on an id in use, the entry
      // is refused here rather than overwriting somebody else's document.
      if (id !== wanted && taken.has(id)) {
        errors.push(`import: no free id for ${JSON.stringify(wanted)}`)
        continue
      }
      const written = store.write({ ...entry, id })
      stripped.push(...written.stripped)
      if (!written.ok) {
        errors.push(...written.errors)
        continue
      }
      taken.add(written.workbench.id)
      stored.push(written.workbench)
    }
    // A refusal is only a refusal when nothing could be stored: one bad entry in
    // a batch of five must not lose the other four, and the caller is told both
    // what landed and what did not.
    if (stored.length === 0) {
      return [400, { ...failureWithDetails(CODES.badRequest, errors), stripped }]
    }
    // A partial import answers 200 — four of five landed — and names the one
    // that did not inside a `warning`, so the answer keeps the documented shape:
    // success fields at the top, and any refusal only ever inside `error`.
    return errors.length === 0
      ? [200, { ok: true, workbenches: stored, stripped }]
      : [200, { ok: true, warning: { code: CODES.badRequest, message: errors.join('; '), details: errors }, workbenches: stored, stripped }]
  }

  function apply(body) {
    if (body === undefined || typeof body !== 'object' || body === null || Array.isArray(body)) {
      return [400, failure(CODES.badRequest, 'body must be { active: <id> | null }')]
    }
    if (!Object.hasOwn(body, 'active')) return [400, failure(CODES.badRequest, 'body must carry "active"')]
    // `setState` answers why it refused - an id that is not one, or one that is
    // not stored - and both are the caller's mistake, not the file's.
    const changed = store.setState({ active: body.active ?? null, actor: body.actor })
    if (!changed.ok) return [400, failure(CODES.badRequest, changed.error)]
    return [200, { ok: true, state: changed.state }]
  }

  function undo(body) {
    const wanted = body?.id
    if (wanted !== undefined && !isWorkbenchId(wanted)) {
      return [400, failure(CODES.badRequest, `id: ${JSON.stringify(wanted)} is not a workbench id`)]
    }
    const undone = store.undo(wanted)
    if (!undone.ok) return [400, failureWithDetails(CODES.badRequest, undone.errors)]
    // The definition just restored, so a caller can redraw without a second request.
    return [200, { ok: true, id: undone.id, workbench: store.read(undone.id) ?? null, snapshot: undone.snapshot }]
  }

  function record(body) {
    const wanted = body?.id
    if (wanted !== undefined && !isWorkbenchId(wanted)) {
      return [400, failure(CODES.badRequest, `id: ${JSON.stringify(wanted)} is not a workbench id`)]
    }
    const workbenches = wanted === undefined ? store.list() : [store.read(wanted)].filter(Boolean)
    if (wanted !== undefined && workbenches.length === 0) {
      return [404, failure(CODES.notFound, `no workbench "${wanted}"`)]
    }
    // A stored document is checked before its bundle is rebuilt, exactly as
    // `POST /apply` checks a posted one: a definition this version cannot read
    // is a document the shelf, the Agent and the record would each read
    // differently, and rebuilding a bundle from it would put the disagreement
    // on disk. Refusing here writes nothing at all.
    for (const workbench of workbenches) {
      const checked = validateUserWorkbench(workbench)
      if (!checked.ok) {
        return [400, failureWithDetails(CODES.badRequest, checked.errors.map((line) => `stored ${workbench?.id ?? '(unknown)'}: ${line}`))]
      }
    }
    const written = []
    for (const workbench of workbenches) {
      // `writeRecord` throws only for an id it cannot address; the store yields
      // only ids that passed `isWorkbenchId`, so a throw here is a real failure
      // and belongs on the 500 path.
      writeRecord(root, workbench)
      written.push(workbench.id)
    }
    // The check is what makes a second call meaningful: `written` is the ids
    // whose bundle was rebuilt, and `check` is what the disk still disagrees
    // about - empty after a rebuild, which is the writer's "changed: false".
    return [200, { ok: true, written, check: checkRecords(root, workbenches) }]
  }

  function listTemplates() {
    const list = templates()
    if (!Array.isArray(list)) throw new Error('templates() must return an array')
    return [200, list]
  }

  /** Call the named handler; the table keeps the mapping in one readable place. */
  function implement(name, body) {
    switch (name) {
      case 'state': return getState()
      case 'listWorkbenches': return listWorkbenches()
      case 'templates': return listTemplates()
      case 'importWorkbenches': return importWorkbenches(body)
      case 'apply': return apply(body)
      case 'undo': return undo(body)
      case 'record': return record(body)
      default: throw new Error(`no handler named ${name}`)
    }
  }

  /**
   * Find the handler for a request, without calling it.
   *
   * A path below `/workbenches/` carries an id and is otherwise fixed, so the
   * route is decided - and a bad id refused - before any body is read: a request
   * for a path this service does not have costs no upload.
   * @param method - the request method, upper-cased.
   * @param path - the path below the prefix.
   * @returns `{ handler }`, `{ response }` for an answer already known, or
   *   `undefined` for a 404.
   */
  function route(method, path) {
    const fixed = ROUTES.get(`${method} ${path}`)
    // No route here takes an optional body: every fixed route is a GET (which
    // must not carry one, refused at `handle`) or a POST whose body it reads.
    // So there is no "body-less POST" case to guard — a POST to `/templates` or
    // `/state` never reaches this line, it is a 404 in `handle`.
    if (fixed !== undefined) return { handler: (body) => implement(fixed, body) }

    if (!path.startsWith('/workbenches/')) return undefined
    const segment = path.slice('/workbenches/'.length)
    // A nested path (`/workbenches/w1/history`) is not a route at all.
    if (segment === '' || segment.includes('/') || !WORKBENCH_METHODS.has(method)) return undefined
    const id = readId(segment)
    if (id === undefined) {
      return { response: [400, failure(CODES.badRequest, 'id: must match ^[a-z0-9][a-z0-9-]{1,39}$')] }
    }
    if (method === 'GET') return { handler: () => getWorkbench(id) }
    if (method === 'PUT') return { handler: (body) => putWorkbench(id, body) }
    return { handler: () => deleteWorkbench(id) }
  }

  // ------------------------------------------------------------------ entry

  return async function handle(req, res) {
    try {
      const method = String(req.method ?? '').toUpperCase()
      const path = belowPrefix(req.url)

      // The fence runs before any routing answer is written, so a refused
      // request learns nothing about which paths exist.
      const admitted = fenceAllows({
        method,
        origin: req.headers.origin,
        host: req.headers.host,
        // The desktop client's page is not an http origin, so the scheme labels
        // the request itself: `sec-fetch-site` separates its own pages from a
        // cross-site initiator, and `referer` (which a page cannot set) tells an
        // opaque `Origin: null` from the same-client case.
        secFetchSite: req.headers['sec-fetch-site'],
        referer: req.headers.referer,
        bindHost,
      })
      if (!admitted.ok) {
        // The refusal names the headers that produced it. A user sees only the
        // message, and the shapes a desktop client can send are not guessable
        // from outside (a custom scheme, an opaque origin, a fetch label); the
        // header values are what tells them apart, and they leak nothing that
        // the caller did not send.
        const why = [
          `origin=${JSON.stringify(req.headers.origin ?? null)}`,
          `host=${JSON.stringify(req.headers.host ?? null)}`,
          `sec-fetch-site=${JSON.stringify(req.headers['sec-fetch-site'] ?? null)}`,
          `referer=${JSON.stringify(req.headers.referer ?? null)}`,
        ].join(' ')
        log?.(`fence refused ${method} ${path ?? req.url}: ${why}`)
        return sendJson(res, 403, failure(CODES.forbidden, `request refused by the workbench fence (${why})`))
      }

      const matched = path === undefined ? undefined : route(method, path)
      if (matched === undefined) {
        return sendJson(res, 404, failure(CODES.notFound, `no route for ${method} ${req.url ?? ''}`))
      }
      if (matched.response !== undefined) return sendJson(res, ...matched.response)

      const read = await readBody(req, res)
      // The `413` is already written; `readBody` owns the rest of that exchange.
      if (!read.ok) {
        if (read.incomplete) return sendJson(res, 400, failure(CODES.badRequest, 'body ended before it was complete'))
        return undefined
      }
      // A `GET` must not carry a body. There is no companion branch for a
      // body-less `POST`: those paths have no POST route at all and are a 404
      // above, before the body is read.
      if (read.text.trim() !== '' && method === 'GET') {
        return sendJson(res, 400, failure(CODES.badRequest, 'a GET must not carry a body'))
      }
      const parsed = parseJson(read.text)
      if (!parsed.ok) return sendJson(res, 400, failure(CODES.badRequest, parsed.message))

      const [status, body] = matched.handler(parsed.value)
      return sendJson(res, status, body)
    } catch (error) {
      sendJson(res, 500, failure(CODES.internal, 'the workbench service failed to answer this request'))
      // The received error, never the stack that produced it. `now` is the
      // injected clock, so a handler can be told when the failure was seen.
      const at = typeof now === 'function' ? now() : new Date()
      report(error, { at: at instanceof Date ? at.toISOString() : String(at) })
    }
  }
}
