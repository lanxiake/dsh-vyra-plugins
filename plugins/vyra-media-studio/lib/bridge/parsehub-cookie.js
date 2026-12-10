/**
 * Reading and writing ParseHub's per-platform cookies from the plugin.
 *
 * `ph set cookie <platform>` reads the value with `getpass`, which insists on a
 * real terminal: feeding it over a pipe hangs until the process is killed (it
 * does not fall back to plain stdin). A web page can never provide a TTY, so the
 * command line is a dead end for an in-page entry point.
 *
 * What is left is the file it writes. Read from the installed package
 * (`parsehub/cli_config.py`):
 *
 *   directory  %APPDATA%\parsehub            (`_fallback_config_dir` on Windows)
 *   file       cookies.toml                  (`default_cookie_path`)
 *   format     [cookie]
 *              xhs = "<value>"
 *   mode       0600 where the platform allows it (`_chmod_private`)
 *
 * So this module does exactly what `set cookie` does — reads the TOML, replaces
 * one key, writes it back — rather than shelling out to a command that needs a
 * terminal. The writing is confined to that one file: `config.toml` (proxies)
 * is read but never passed through, so a cookie saved from the page cannot
 * damage a user's proxy settings.
 *
 * @module dsh-vyra-media-studio/lib/bridge/parsehub-cookie
 */

import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/**
 * The config directory ParseHub uses on this platform.
 *
 * Not the obvious `%APPDATA%\parsehub`. The CLI asks `platformdirs` for
 * `user_config_dir('parsehub')`, and on Windows that answers
 * `%LOCALAPPDATA%\parsehub\parsehub` — the doubled segment is platformdirs'
 * convention (vendor\app), not a typo. Only when platformdirs is missing does the
 * CLI fall back to `%APPDATA%\parsehub`.
 *
 * Getting this wrong is silent: the plugin writes a file the CLI never reads, so
 * a saved cookie simply does not take effect. The paths below are the ones the
 * installed package reports for itself.
 */
export function configDir() {
  if (process.platform === 'win32') {
    const base = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
    return join(base, 'parsehub', 'parsehub')
  }
  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', 'parsehub')
  }
  const base = process.env.XDG_CONFIG_HOME || join(homedir(), '.config')
  return join(base, 'parsehub')
}

/** The file cookies live in. Proxies live in a different one, untouched here. */
export function cookieFile() {
  return join(configDir(), 'cookies.toml')
}

/**
 * Parse the tiny subset of TOML this file uses.
 *
 * Not a general parser: the file is written by one known implementation and
 * consists of a single `[cookie]` table with `key = "string"` rows. Anything
 * else — a different table, a non-string value — is skipped rather than guessed
 * at, so an unusual hand-edited file degrades to "I did not see that" instead of
 * to a wrong value.
 *
 * @param {string} text
 * @returns {Record<string, string>}
 */
export function parseCookies(text) {
  const cookies = {}
  let inCookieTable = false
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    if (line.startsWith('[')) {
      inCookieTable = line === '[cookie]'
      continue
    }
    if (!inCookieTable) continue
    const equals = line.indexOf('=')
    if (equals === -1) continue
    const key = line.slice(0, equals).trim().replace(/^["']|["']$/gu, '')
    const rest = line.slice(equals + 1).trim()
    const value = parseTomlString(rest)
    if (key !== '' && value !== undefined) cookies[key] = value
  }
  return cookies
}

/** Read one TOML basic string, or `undefined` if the value is not one. */
function parseTomlString(rest) {
  if (rest.startsWith('"')) {
    // Basic string: JSON-escape rules are close enough for what is written here.
    let out = ''
    for (let i = 1; i < rest.length; i += 1) {
      const char = rest[i]
      if (char === '\\') {
        const next = rest[i + 1]
        i += 1
        if (next === 'n') out += '\n'
        else if (next === 't') out += '\t'
        else if (next === 'r') out += '\r'
        else if (next === '"') out += '"'
        else if (next === '\\') out += '\\'
        else out += next ?? ''
        continue
      }
      if (char === '"') return out
      out += char
    }
    return undefined
  }
  if (rest.startsWith("'")) {
    const end = rest.indexOf("'", 1)
    return end === -1 ? undefined : rest.slice(1, end)
  }
  return undefined
}

/**
 * Render the cookie file.
 *
 * A single line per platform, `platform = "value"`, exactly the layout the CLI
 * writes. A cookie can legitimately contain `"` and `\`, so the value is escaped
 * rather than concatenated — an unescaped quote would produce a file the CLI
 * cannot parse, which would look like "the cookie vanished".
 *
 * @param {Record<string, string>} cookies
 * @returns {string}
 */
export function renderCookies(cookies) {
  const names = Object.keys(cookies).sort()
  if (names.length === 0) return ''
  const lines = ['[cookie]']
  for (const name of names) {
    const value = String(cookies[name] ?? '')
    if (value === '') continue
    lines.push(`${name} = "${value.replace(/\\/gu, '\\\\').replace(/"/gu, '\\"')}"`)
  }
  return `${lines.join('\n')}\n`
}

/**
 * The platforms that currently have a cookie.
 *
 * Never returns the cookie values themselves: the settings page shows *whether*
 * one is stored, and a page that could print a session token would leak it into
 * screenshots and logs.
 *
 * @returns {Promise<{ platforms: string[], directory: string }>}
 */
export async function listStored() {
  const file = cookieFile()
  try {
    const text = await readFile(file, 'utf8')
    const cookies = parseCookies(text)
    return { platforms: Object.keys(cookies).filter((name) => cookies[name] !== ''), directory: dirname(file) }
  } catch {
    return { platforms: [], directory: dirname(file) }
  }
}

/**
 * Save one platform's cookie.
 *
 * @param {string} platform
 * @param {string} value
 * @returns {Promise<{ ok: true, platforms: string[] } | { ok: false, message: string }>}
 */
export async function save(platform, value) {
  const name = String(platform ?? '').trim()
  const cookie = String(value ?? '').trim()
  if (!/^[a-z][a-z0-9_-]*$/iu.test(name)) return { ok: false, message: '平台名不合法' }
  if (cookie === '') return { ok: false, message: 'Cookie 不能为空' }

  const file = cookieFile()
  let existing = {}
  try {
    existing = parseCookies(await readFile(file, 'utf8'))
  } catch {
    // No file yet: this save creates it.
  }
  existing[name] = cookie

  try {
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, renderCookies(existing), 'utf8')
    // A session token should not be world-readable. Windows ignores the mode,
    // which is why the CLI wraps its own chmod in a try as well.
    try { await chmod(file, 0o600) } catch { /* not supported here */ }
    return { ok: true, platforms: Object.keys(existing).sort() }
  } catch (error) {
    return { ok: false, message: `写不进配置：${String(error?.message ?? error)}` }
  }
}

/**
 * Forget one platform's cookie.
 *
 * @param {string} platform
 * @returns {Promise<{ ok: true, platforms: string[] } | { ok: false, message: string }>}
 */
export async function clear(platform) {
  const name = String(platform ?? '').trim()
  if (!/^[a-z][a-z0-9_-]*$/iu.test(name)) return { ok: false, message: '平台名不合法' }
  const file = cookieFile()
  let existing = {}
  try {
    existing = parseCookies(await readFile(file, 'utf8'))
  } catch {
    return { ok: true, platforms: [] }
  }
  delete existing[name]
  try {
    await writeFile(file, renderCookies(existing), 'utf8')
    return { ok: true, platforms: Object.keys(existing).sort() }
  } catch (error) {
    return { ok: false, message: `写不进配置：${String(error?.message ?? error)}` }
  }
}
