/**
 * Serve the files this plugin downloaded, so the reader can actually play them.
 *
 * A page cannot open `file:///…`, and the download route answers in JSON, so a
 * saved video would otherwise be a filename the user has to go and find. This
 * is a small, deliberately narrow file server for that one folder:
 *
 *  - one root, resolved once per request, and **every** path is re-resolved and
 *    checked against it, so `..` and an absolute path cannot leave the folder;
 *  - read-only: `GET` and `HEAD` only;
 *  - the same origin fence as the API, because this exposes files on disk and a
 *    cross-site page must not be able to read them;
 *  - range requests, because seeking in a video is a range request and Safari
 *    refuses to play a video without them.
 *
 * @module dsh-vyra-media-studio/lib/media
 */

import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'

import { fenceAllows } from './fence.js'

/** Where downloads are served from. Matches the prefix the page uses. */
export const DOWNLOAD_PREFIX = '/api/media-studio-files'

/** The types a browser will play or show without help. */
const MIME = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.srt': 'text/plain; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8',
}

/** The content type for a file, defaulting to an opaque download. */
export function contentTypeOf(file) {
  return MIME[extname(String(file ?? '')).toLowerCase()] ?? 'application/octet-stream'
}

/**
 * Turn a URL path into a file inside the root, or nothing.
 *
 * `resolve` alone is not enough: it collapses `..`, and the comparison that
 * matters is against the root *with a separator*, so a sibling folder whose
 * name merely starts with the root's name is not accepted.
 *
 * @param {string} root
 * @param {string} pathname - the part after the prefix, still URL-encoded.
 * @returns {string | undefined}
 */
export function fileWithin(root, pathname) {
  const base = resolve(String(root ?? ''))
  if (!base) return undefined
  let decoded
  try {
    decoded = decodeURIComponent(String(pathname ?? ''))
  } catch {
    return undefined
  }
  if (decoded.includes('\0')) return undefined
  const target = resolve(base, decoded.replace(/^[/\\]+/u, ''))
  if (target === base) return undefined
  return target.startsWith(base + sep) ? target : undefined
}

/**
 * Parse one `Range` header against a file size.
 *
 * Only the single-range form is handled, which is all a browser sends for a
 * video. Anything unparseable returns `undefined` and the caller answers the
 * whole file, which is always correct and never worse than a refusal.
 *
 * @param {string | undefined} header
 * @param {number} size
 * @returns {{ start: number, end: number } | undefined}
 */
export function parseRange(header, size) {
  const match = String(header ?? '').match(/^bytes=(\d*)-(\d*)$/u)
  if (!match) return undefined
  const [, from, to] = match
  if (from === '' && to === '') return undefined
  let start
  let end
  if (from === '') {
    // `bytes=-500` means the last 500 bytes.
    const length = Number(to)
    if (!Number.isFinite(length) || length <= 0) return undefined
    start = Math.max(0, size - length)
    end = size - 1
  } else {
    start = Number(from)
    end = to === '' ? size - 1 : Number(to)
  }
  if (!Number.isFinite(start) || !Number.isFinite(end)) return undefined
  if (start >= size || end < start) return undefined
  return { start, end: Math.min(end, size - 1) }
}

/**
 * Build the handler for the download folder.
 *
 * @param {object} options
 * @param {string | (() => string)} options.root - the folder to serve.
 * @param {() => string | undefined} [options.bindHost] - the listener's bind address.
 * @param {(message: string, error?: unknown) => void} [options.log]
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void>}
 */
export function createMediaHandler({ root, bindHost, log }) {
  return async function handle(req, res) {
    const allowed = fenceAllows({
      method: req.method,
      origin: req.headers.origin,
      host: req.headers.host,
      bindHost,
      secFetchSite: req.headers['sec-fetch-site'],
      referer: req.headers.referer,
    })
    if (!allowed.ok) {
      res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: { code: 'forbidden', message: '来源不被允许' } }))
      return
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { allow: 'GET, HEAD' })
      res.end()
      return
    }

    const base = typeof root === 'function' ? root() : root
    let pathname
    try {
      pathname = new URL(req.url ?? '/', 'http://placeholder').pathname
      // The registration hands us the path with the prefix still on it.
      pathname = pathname.startsWith(DOWNLOAD_PREFIX) ? pathname.slice(DOWNLOAD_PREFIX.length) : pathname
    } catch {
      res.writeHead(400)
      res.end()
      return
    }

    const file = fileWithin(base, pathname)
    if (!file) {
      res.writeHead(404)
      res.end()
      return
    }

    let info
    try {
      info = await stat(file)
    } catch {
      res.writeHead(404)
      res.end()
      return
    }
    if (!info.isFile()) {
      res.writeHead(404)
      res.end()
      return
    }

    const headers = {
      'content-type': contentTypeOf(file),
      // A download's name is already meaningful, so a "save as" keeps it.
      'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(file.split(/[/\\]/u).pop() ?? 'file')}`,
      'accept-ranges': 'bytes',
      'cache-control': 'private, max-age=600',
    }

    const range = parseRange(req.headers.range, info.size)
    if (range) {
      headers['content-range'] = `bytes ${range.start}-${range.end}/${info.size}`
      headers['content-length'] = String(range.end - range.start + 1)
      res.writeHead(206, headers)
      if (req.method === 'HEAD') {
        res.end()
        return
      }
      const stream = createReadStream(file, { start: range.start, end: range.end })
      stream.on('error', (error) => {
        log?.('media-studio: reading a download failed', error)
        res.destroy()
      })
      stream.pipe(res)
      return
    }

    headers['content-length'] = String(info.size)
    res.writeHead(200, headers)
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    const stream = createReadStream(file)
    stream.on('error', (error) => {
      log?.('media-studio: reading a download failed', error)
      res.destroy()
    })
    stream.pipe(res)
  }
}
