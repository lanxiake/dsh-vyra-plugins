/**
 * ParseHub: the half Agent Reach cannot do.
 *
 * The two tools are complementary, not interchangeable, and the split is the
 * whole design:
 *
 *  - **Agent Reach searches.** It answers "find me videos about X" on the few
 *    platforms it supports, and it hands back metrics (播放/点赞/收藏).
 *  - **ParseHub parses a link.** Given one URL it returns the title, the body,
 *    the cover image, the direct media URL, and the size of a picture — on 25
 *    platforms including Douyin, Zhihu, Weibo and WeChat, which Reach does not
 *    touch at all. It cannot search.
 *
 * So a pasted link goes here, a keyword goes to Reach, and the discovery page
 * says which is which rather than pretending one tool does everything.
 *
 * @module dsh-vyra-media-studio/lib/bridge/parsehub
 */

import { execFile } from 'node:child_process'
import { open as openFile, readFile as readTextFile, stat as statFile } from 'node:fs/promises'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/** The command. Overridable so a test or a different install can point elsewhere. */
const DEFAULT_COMMAND = 'ph'

/** Parsing one link is a page fetch plus, sometimes, a player-API round trip. */
const PARSE_TIMEOUT_MS = 90_000

/**
 * Downloading a video is minutes of transfer, so it gets its own bound.
 *
 * The bound is real rather than generous for its own sake: without it a stalled
 * transfer holds an HTTP request until the socket dies and the page shows a
 * spinner with no explanation.
 */
const DOWNLOAD_TIMEOUT_MS = 15 * 60_000

/** Why a parse or download did not happen, in the reader's terms. */
export const PARSE_BLOCKED = {
  missing: '没装 ParseHub。装上之后能读抖音、知乎、小红书等平台的链接，还能下载图片和视频。',
  unsupported: '这个链接的平台 ParseHub 还不支持。',
  login: '这个平台的链接需要先登录，在设置的「采集来源」里填一次 Cookie。',
  timeout: '解析超时了，稍后再试，或者直接粘贴正文。',
  unknown: '这个链接没解析出来，换个链接或者直接粘贴正文。',
}

/**
 * A larger buffer than the default 1 MB.
 *
 * A long Zhihu answer with images inlines a lot of text; the default buffer
 * would truncate the JSON and turn a successful parse into a JSON error.
 */
const MAX_OUTPUT_BYTES = 32 * 1024 * 1024

/**
 * Run one ParseHub command and read its JSON answer.
 *
 * The CLI prints a human line before the JSON on some paths and reports errors
 * on stderr with a non-zero exit, so neither "it exited" nor "there is output"
 * is a reliable success test on its own.
 *
 * @param {string[]} args
 * @param {{ command?: string, timeout?: number, cwd?: string }} [options]
 * @returns {Promise<{ ok: true, value: object } | { ok: false, blocked: string }>}
 */
async function runJson(args, { command = DEFAULT_COMMAND, timeout = PARSE_TIMEOUT_MS, cwd } = {}) {
  try {
    const { stdout } = await execFileAsync(command, args, {
      timeout,
      maxBuffer: MAX_OUTPUT_BYTES,
      cwd,
      // A Chinese title comes back as UTF-8; without this the child may encode it
      // in the console code page and the title turns to mojibake.
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    })
    return { ok: true, value: parseJsonFrom(stdout) }
  } catch (error) {
    if (error?.code === 'ENOENT') return { ok: false, blocked: PARSE_BLOCKED.missing }
    const said = `${error?.stderr ?? ''} ${error?.stdout ?? ''}`
    if (error?.killed || error?.signal === 'SIGTERM' || /timed? ?out/i.test(said)) {
      return { ok: false, blocked: PARSE_BLOCKED.timeout }
    }
    if (/不支持的平台|unsupported platform/i.test(said)) return { ok: false, blocked: PARSE_BLOCKED.unsupported }
    if (/cookie|登录|login|未授权|401|403/i.test(said)) return { ok: false, blocked: PARSE_BLOCKED.login }
    // Some paths exit non-zero yet still printed a usable JSON body.
    const value = tryParseJsonFrom(error?.stdout)
    if (value) return { ok: true, value }
    return { ok: false, blocked: PARSE_BLOCKED.unknown }
  }
}

/** Find the first line that parses as a JSON object. */
function parseJsonFrom(stdout) {
  const found = tryParseJsonFrom(stdout)
  if (!found) throw new Error('ParseHub 没有输出 JSON')
  return found
}

function tryParseJsonFrom(stdout) {
  const text = String(stdout ?? '')
  for (const line of text.split(/\r?\n/)) {
    const entry = line.trim()
    if (!entry.startsWith('{')) continue
    try {
      return JSON.parse(entry)
    } catch {
      // Not this line; keep looking.
    }
  }
  // A pretty-printed object spans lines.
  const start = text.indexOf('{')
  if (start === -1) return undefined
  try {
    return JSON.parse(text.slice(start))
  } catch {
    return undefined
  }
}

/**
 * What a parsed item looks like to the rest of the plugin.
 *
 * Kept close to ParseHub's own field names so a reader can compare the two, but
 * normalised where the plugin needs one word for one idea (`body`, `cover`,
 * `mediaUrl`).
 *
 * @param {object} raw
 * @returns {object}
 */
export function normalizeParsed(raw) {
  const media = raw?.media ?? null
  const images = Array.isArray(media?.images)
    ? media.images.filter((url) => typeof url === 'string' && url !== '')
    : []
  return {
    platform: String(raw?.platform ?? ''),
    kind: String(raw?.type ?? ''),
    title: String(raw?.title ?? ''),
    url: String(raw?.raw_url ?? ''),
    // `content` is the body: Markdown for articles, empty for a pure video.
    body: String(raw?.content ?? ''),
    // The summary line a video carries instead of a body.
    description: String(media?.title ?? raw?.desc ?? ''),
    cover: typeof media?.thumb_url === 'string' ? media.thumb_url : '',
    mediaUrl: typeof media?.url === 'string' ? media.url : '',
    mediaExt: typeof media?.ext === 'string' ? media.ext : '',
    images,
    durationSeconds: Number.isFinite(media?.duration) ? Number(media.duration) : null,
    width: Number.isFinite(media?.width) ? Number(media.width) : null,
    height: Number.isFinite(media?.height) ? Number(media.height) : null,
    author: typeof raw?.author === 'string' ? raw.author : '',
  }
}

/**
 * Parse one link.
 *
 * @param {string} url
 * @param {{ command?: string }} [options]
 * @returns {Promise<{ ok: true, item: object } | { ok: false, blocked: string }>}
 */
export async function parse(url, { command = DEFAULT_COMMAND } = {}) {
  const target = String(url ?? '').trim()
  if (target === '') return { ok: false, blocked: PARSE_BLOCKED.unknown }
  const answer = await runJson(['parse', '--json', '--compact', target], { command })
  if (!answer.ok) return answer
  return { ok: true, item: normalizeParsed(answer.value) }
}

/**
 * Download a link's media into a directory.
 *
 * This is the one operation that produces files on disk, so it reports the
 * directory it wrote to rather than guessing a filename: ParseHub decides the
 * name, and a caller that assumed one would point at nothing.
 *
 * @param {string} url
 * @param {string} directory
 * @param {{ command?: string }} [options]
 * @returns {Promise<{ ok: true, directory: string, files: string[] } | { ok: false, blocked: string }>}
 */
export async function download(url, directory, { command = DEFAULT_COMMAND } = {}) {
  const target = String(url ?? '').trim()
  const into = String(directory ?? '').trim()
  if (target === '' || into === '') return { ok: false, blocked: PARSE_BLOCKED.unknown }

  const answer = await runJson(
    ['download', '--json', '--compact', '--no-progress', '-o', into, target],
    { command, timeout: DOWNLOAD_TIMEOUT_MS },
  )
  if (!answer.ok) return answer
  const value = answer.value ?? {}
  const files = Array.isArray(value.files)
    ? value.files.map(String)
    : [value.path, value.file, value.output].filter((entry) => typeof entry === 'string')
  return { ok: true, directory: into, files }
}

/**
 * Read what a download left on disk.
 *
 * Two answers are useful, and they are not the same shape. Text (a caption
 * file, a Markdown copy) is returned as text so the reader can show it. Media
 * (an mp4, a jpg) is not read into memory at all: a 200 MB video would blow the
 * response and the page cannot show it as a string anyway. For media the kind
 * says what it is and the caller points a player at the file on disk.
 *
 * @param {string} path
 * @returns {Promise<{ ok: true, kind: 'text'|'image'|'video'|'audio'|'other', text: string, size: number }
 *   | { ok: false, message: string }>}
 */
export async function readLocal(path) {
  const target = String(path ?? '').trim()
  if (target === '') return { ok: false, message: '没有文件路径' }
  let stat
  try {
    stat = await statFile(target)
  } catch {
    return { ok: false, message: '下载的文件不在了，重新下载一次' }
  }
  if (!stat.isFile()) return { ok: false, message: '这不是一个文件' }
  const kind = kindOfFile(target)
  if (kind !== 'text') return { ok: true, kind, text: '', size: stat.size }

  // A text file nobody would read is not worth shipping through JSON: a 20 MB
  // log answers no question and stalls the page. The reader shows the head and
  // says it stopped.
  const TEXT_LIMIT = 400_000
  if (stat.size > TEXT_LIMIT) {
    const buffer = Buffer.alloc(TEXT_LIMIT)
    const handle = await openFile(target, 'r')
    try {
      await handle.read(buffer, 0, TEXT_LIMIT, 0)
    } finally {
      await handle.close()
    }
    return { ok: true, kind: 'text', text: buffer.toString('utf8'), size: stat.size }
  }
  return { ok: true, kind: 'text', text: await readTextFile(target), size: stat.size }
}

/** Which of the reader's shapes a file extension implies. */
export function kindOfFile(path) {
  const ext = String(path ?? '').toLowerCase().match(/\.([a-z0-9]+)$/u)?.[1] ?? ''
  if (['mp4', 'webm', 'mov', 'mkv', 'm4v', 'flv', 'avi'].includes(ext)) return 'video'
  if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'bmp'].includes(ext)) return 'image'
  if (['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg'].includes(ext)) return 'audio'
  if (['txt', 'md', 'markdown', 'json', 'srt', 'vtt', 'html', 'htm', 'csv'].includes(ext)) return 'text'
  return 'other'
}

/**
 * The platforms this machine can parse, for the settings page.
 *
 * @param {{ command?: string }} [options]
 * @returns {Promise<{ installed: boolean, platforms: Array<{ id: string, name: string, kinds: string }>, hint?: string }>}
 */
export async function platforms({ command = DEFAULT_COMMAND } = {}) {
  try {
    const { stdout } = await execFileAsync(command, ['platforms'], {
      timeout: 30_000,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    })
    // The answer is a fixed-width table, not JSON. Columns are separated by two
    // or more spaces; the header row and the rule under it are skipped.
    const rows = String(stdout).split(/\r?\n/).slice(2)
    const entries = []
    for (const row of rows) {
      const cells = row.split(/\s{2,}/).map((cell) => cell.trim()).filter(Boolean)
      if (cells.length < 3) continue
      entries.push({ id: cells[0], name: cells[1], kinds: cells.slice(2).join(' ') })
    }
    return { installed: true, platforms: entries }
  } catch (error) {
    if (error?.code === 'ENOENT') return { installed: false, platforms: [], hint: PARSE_BLOCKED.missing }
    return { installed: true, platforms: [], hint: PARSE_BLOCKED.unknown }
  }
}
