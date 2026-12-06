/**
 * The one way the browser talks to the host half.
 *
 * Every call goes through {@link api}, so the same-origin headers, the one error
 * envelope, and the `{ ok, errors }` answer shape are handled in one place. A
 * refused write is not an exception: it comes back as `ok: false` with the field
 * errors, which is what a form needs to mark the exact box.
 *
 * @module dsh-vyra-media-studio/client/api
 */

/** Everything the host half serves lives under this prefix. */
export const API_PREFIX = '/api/media-studio'

/**
 * @typedef {object} ApiFailure
 * @property {false} ok
 * @property {string[]} [errors] - what to show the user.
 */

/**
 * Call one endpoint.
 *
 * @param {string} path - a path under {@link API_PREFIX}, such as `/state`.
 * @param {{ method?: string, body?: unknown, query?: Record<string, string | undefined> }} [init]
 * @returns {Promise<object>} the parsed answer, or `{ ok: false, errors }` when
 *   the transport or the envelope failed.
 */
export async function api(path, init = {}) {
  const method = init.method ?? 'GET'
  const url = new URL(`${API_PREFIX}${path}`, window.location.origin)
  for (const [key, value] of Object.entries(init.query ?? {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, value)
  }

  const headers = { accept: 'application/json' }
  const request = { method, headers, credentials: 'same-origin' }
  if (init.body !== undefined && method !== 'GET') {
    headers['content-type'] = 'application/json'
    request.body = JSON.stringify(init.body)
  }

  let response
  try {
    response = await fetch(url, request)
  } catch (error) {
    return { ok: false, errors: [`连不上工作台：${error?.message ?? error}`] }
  }

  let payload
  try {
    payload = await response.json()
  } catch {
    return { ok: false, errors: [`返回的不是 JSON（HTTP ${response.status}）`] }
  }

  // The envelope carries a machine code and a message; both are useful, and the
  // message is the one worth showing.
  if (!response.ok) {
    const message = payload?.error?.message ?? `HTTP ${response.status}`
    return { ok: false, errors: [message], code: payload?.error?.code }
  }
  return payload
}

/** Shorthands, so a page never builds a method string by hand. */
export const get = (path, query) => api(path, { query })
export const post = (path, body) => api(path, { method: 'POST', body })
export const patch = (path, body) => api(path, { method: 'PATCH', body })
export const del = (path) => api(path, { method: 'DELETE' })