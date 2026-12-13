/**
 * Sign in by scanning, instead of pasting a cookie by hand.
 *
 * The browser work lives in `scripts/login_worker.py`, because Node cannot
 * drive a browser without a native dependency and the plugin ships with none.
 * `uv` supplies a Python with Playwright on demand — on this machine that is a
 * cache hit measured in milliseconds, and it reuses the Edge already installed
 * rather than downloading a browser.
 *
 * Two decisions worth stating:
 *
 *  - **A dedicated profile.** The worker opens Edge with its own user-data
 *    directory, never the person's daily browsing profile. Reading the cookies a
 *    person already has everywhere would be far more access than this needs.
 *  - **Proof, not optimism.** A login counts only when a named session cookie
 *    appears. Saving whatever cookies happen to exist would "succeed" on a page
 *    that never logged in, and the user would find out at read time.
 *
 * The process is long-lived (it waits for a human to scan), so this module owns
 * one at a time, reports its progress, and can be cancelled.
 *
 * @module dsh-vyra-media-studio/lib/login
 */

import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Where the worker script lives, relative to this module. */
const WORKER = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'login_worker.py')

/** How long a scan may take before the window is closed. */
const DEFAULT_TIMEOUT_SECONDS = 180

/**
 * What the plugin knows about one login attempt.
 *
 * `state` is the whole contract with the page: `starting` → `waiting` →
 * `done` | `error`, plus `cancelled`. The page polls this instead of holding a
 * request open for three minutes.
 */
function idle() {
  return { state: 'idle' }
}

/**
 * @param {{ command?: string, log?: (message: string) => void }} [options]
 */
export function createLogin({ command = 'uv', log = () => {} } = {}) {
  let current = idle()
  let child = null
  let cancelled = false

  function finish(next) {
    current = next
    child = null
    cancelled = false
  }

  /**
   * Start waiting for a scan.
   *
   * Returns as soon as the worker has opened its window, not when it finishes:
   * the page needs to start polling immediately so it can say "scanned? not
   * yet" instead of showing a spinner for three minutes.
   *
   * @param {{ platform: string, timeout?: number }} request
   */
  async function start({ platform, timeout = DEFAULT_TIMEOUT_SECONDS } = {}) {
    if (child) {
      return { ok: false, errors: ['上一次扫码还没结束，先等等，或者取消它'] }
    }
    const name = String(platform ?? '').trim()
    if (name === '') return { ok: false, errors: ['先选一个平台'] }

    current = { state: 'starting', platform: name }
    cancelled = false

    // The argument travels in a file: a Windows shell rewrites the quotes of a
    // JSON argument before Python ever sees it, which cost an hour to find once.
    const dir = await mkdtemp(join(tmpdir(), 'ms-login-'))
    const argsFile = join(dir, 'args.json')
    await writeFile(argsFile, JSON.stringify({ platform: name, timeout: Number(timeout) || DEFAULT_TIMEOUT_SECONDS }), 'utf8')

    child = spawn(command, ['run', '--with', 'playwright', 'python', WORKER, argsFile], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let buffer = ''
    let stderr = ''

    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8')
      let newline
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline).trim()
        buffer = buffer.slice(newline + 1)
        if (line === '') continue
        let event
        try {
          event = JSON.parse(line)
        } catch {
          log(`login worker said something unparsable: ${line.slice(0, 120)}`)
          continue
        }
        if (event.stage === 'waiting') {
          current = { state: 'waiting', platform: name, name: event.name, hint: event.hint }
        } else if (event.stage === 'done') {
          current = {
            state: 'done',
            platform: name,
            name: event.name,
            cookie: String(event.cookie ?? ''),
            count: Number(event.count) || 0,
          }
        } else if (event.ok === false) {
          current = { state: 'error', platform: name, message: String(event.error ?? '登录失败') }
        }
      }
    })

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8')
      if (stderr.length > 4000) stderr = stderr.slice(-4000)
    })

    child.on('error', (error) => {
      finish({ state: 'error', platform: name, message: `起不来扫码进程：${error.message}` })
    })

    child.on('close', (code) => {
      // The worker prints its own verdict; a non-zero exit with no `done` and no
      // `error` event means it died before saying anything, and the stderr tail
      // is the only evidence left.
      if (current.state === 'done' || current.state === 'error') {
        void rm(dir, { recursive: true, force: true }).catch(() => {})
        child = null
        return
      }
      if (cancelled) {
        finish({ state: 'cancelled', platform: name })
      } else {
        finish({
          state: 'error',
          platform: name,
          message: stderr.trim().split('\n').slice(-1)[0] || `扫码进程退出了（${code}）`,
        })
      }
      void rm(dir, { recursive: true, force: true }).catch(() => {})
    })

    return { ok: true, ...current }
  }

  /**
   * Stop waiting.
   *
   * `child.kill()` reaches `uv`, not the Python it started, and the browser is a
   * grandchild of that. Killing only the middle process leaves the window open
   * and the state stuck at `waiting`, which is exactly what the route probe
   * caught. On Windows the whole tree has to go; elsewhere the worker exits when
   * its parent closes the pipe, so a plain kill is enough.
   */
  function cancel() {
    if (!child) return { ok: true, ...current }
    cancelled = true
    const pid = child.pid
    current = { state: 'cancelled', platform: current.platform }
    try {
      if (process.platform === 'win32' && pid) {
        spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
      } else {
        child.kill()
      }
    } catch (error) {
      log(`could not stop the login worker: ${error?.message ?? error}`)
    }
    // The state is already `cancelled`: the window may take a moment to close,
    // but the page must not keep saying "scanned? not yet" after the user said
    // stop.
    child = null
    return { ok: true, state: 'cancelled' }
  }

  /**
   * What the page polls.
   *
   * Reading `status` is also what consumes a finished login: the cookie is
   * handed over once, and the next poll sees `idle`. Leaving `done` in place
   * would make the page save the same cookie again on every refresh.
   */
  function take() {
    const snapshot = { ok: true, ...current }
    if (current.state === 'done') current = idle()
    return snapshot
  }

  /**
   * Which platforms the worker can finish a login for.
   *
   * The ids are ParseHub's, because the cookie the worker hands back is stored
   * against one of them. 小红书 is `xhs` there — the old `xiaohongshu` spelling
   * meant the platform never got a button on the page.
   */
  function scanPlatforms() {
    return ['weibo', 'zhihu', 'xhs', 'douyin', 'bilibili']
  }

  return { start, cancel, status: take, scanPlatforms }
}
