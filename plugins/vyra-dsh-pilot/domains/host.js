import { present } from '../core.js'

/**
 * Host lifecycle: status and (standalone-only) relaunch.
 *
 * The restart rules are not this plugin's opinion — they are the ones
 * @noob-stupid/dsh-plugin-console established from two real-machine incidents
 * (2026-10-10, 2026-10-28), restated here because they bind:
 *
 *  - DESKTOP-SHELL HOSTED (the Electron-managed host): there is NO restart
 *    channel a plugin can call. Killing the host child trips the shell's
 *    fatal path ("The application failed to start or was stopped
 *    unexpectedly"); spawning another dsh races the same port
 *    (EADDRINUSE). The only official path is the user's own restart inside
 *    the desktop app (or the crash dialog's Restart button). So: refuse with
 *    guidance. Never spawn, never kill.
 *  - STANDALONE `dsh web`: this process owns its port. Relaunch = start a
 *    detached new instance that waits for the port to FREE, then this
 *    process exits gracefully. Success is defined by exactly one criterion:
 *    the port starts listening again.
 *
 * Host-shape detection mirrors the reference implementation's rules (its
 * own docs record that "parent is Electron" is NOT a valid hosted signal — a
 * standalone `dsh web` launched from the desktop shell also has an Electron
 * parent). What counts instead:
 *   ① process.versions.electron is set (we run inside the Electron runtime)
 *   ② ELECTRON_RUN_AS_NODE is set (Electron hosting a Node-mode DSH host)
 *   ③ the entry path goes through resources/app.asar
 *   ④ process.execPath is electron(.exe)
 *   ⑤ process.resourcesPath exists and execPath is not node
 *
 * ⚠ Those five are all true of the packaged `dsh` CLI too, so on their own
 * they called a genuinely standalone instance "desktop-shell-hosted" — the
 * bug the 2026-12-06 real-client test caught. The official launcher
 * (`resources/runtime/cli/bin/dsh.cmd`) runs the SAME Electron binary with
 * `ELECTRON_RUN_AS_NODE=1` and the SAME app.asar, and only the ENTRY MODULE
 * differs:
 *
 *     desktop shell  →  …/dsh-desktop-host/lib/index.js   (hosted by the shell)
 *     standalone     →  …/dsh-desktop-host/lib/cli.js     (owns its own port)
 *
 * So the entry module is decisive: when it names the desktop host's own
 * bootstrap (`lib/index.js`, no `--expose-internals … cli.js`), this is
 * hosted regardless of what the runtime flags say. When it names the
 * launcher's `lib/cli.js`, the process booted itself from the command line
 * and owns its lifecycle — the five signals above are then just "it is the
 * packaged build", which is exactly what a standalone install looks like.
 */

const DESKTOP_CLIENT_RESTART_NOTICE = [
  'This instance is hosted by the desktop shell. Restart it in the desktop app: fully quit DeepSeek Harness and open it again; if the "failed to start or stopped unexpectedly" dialog is showing, click its Restart button.',
  'The pilot will not spawn or kill processes here: a manual relaunch races the host for its port, which is exactly what produces that error.',
].join(' ')

/**
 * Detect the host shape. Pure; `deps` exists for tests.
 *
 * @returns {{ hosted: boolean, kind: 'desktop-shell' | 'standalone', reasons: string[] }}
 */
export function detectHostShape(deps = {}) {
  const env = deps.env ?? process.env ?? {}
  const versions = deps.versions ?? process.versions ?? {}
  const execPath = String(deps.execPath ?? process.execPath ?? '')
  const argv = Array.isArray(deps.argv) ? deps.argv : (process.argv ?? [])
  const resourcesPath = deps.resourcesPath === undefined ? process.resourcesPath : deps.resourcesPath
  const reasons = []
  const electronVersion = typeof versions.electron === 'string' && versions.electron !== '' ? versions.electron : ''
  if (electronVersion !== '') reasons.push(`process.versions.electron=${electronVersion}`)
  const runAsNode = typeof env.ELECTRON_RUN_AS_NODE === 'string' && env.ELECTRON_RUN_AS_NODE !== '' ? env.ELECTRON_RUN_AS_NODE : ''
  if (runAsNode !== '') reasons.push(`ELECTRON_RUN_AS_NODE=${runAsNode}`)
  const asarHit = [execPath, ...argv.map((a) => String(a ?? ''))].find((p) => /resources[\\/]app\.asar/iu.test(p)) ?? null
  if (asarHit !== null) reasons.push(`entry inside the packaged app (${asarHit})`)
  const exeBase = (execPath.split(/[\\/]/).pop() ?? '').toLowerCase()
  if (/^electron(\.exe)?$/u.test(exeBase)) reasons.push(`execPath is Electron (${execPath})`)
  const resourcesText = typeof resourcesPath === 'string' ? resourcesPath : ''
  if (resourcesText !== '' && !/^node(\.exe)?$/u.test(exeBase)) {
    reasons.push(`process.resourcesPath exists (${resourcesText}) and execPath is not node`)
  }

  // The decisive signal: WHICH entry module booted this process.
  // `…/dsh-desktop-host/lib/index.js` is the shell's own bootstrap (hosted);
  // `…/dsh-desktop-host/lib/cli.js` is the official launcher's CLI entry
  // (standalone — it chose its own port and owns its lifecycle). Only a
  // recognised cli.js entry can neutralise the packaged-build signals above;
  // an entry we do not recognise keeps the conservative "hosted" answer,
  // because refusing a relaunch is recoverable and killing a shell-managed
  // host is not.
  //
  // Matched against the ARGUMENTS ONLY (not execPath): execPath is the
  // Electron binary in both shapes, so including it would let a stray
  // "lib/cli.js" anywhere in the install path decide the answer. Node
  // resolves argv[1] to the real path before we see it.
  const entryText = argv.map((a) => String(a ?? '')).join(' ')
  const entryModule = /dsh-desktop-host[\\/]lib[\\/](index|cli)\.js/iu.exec(entryText)?.[1]?.toLowerCase() ?? null
  if (entryModule === 'cli' && !/dsh-desktop-host[\\/]lib[\\/]index\.js/iu.test(entryText)) {
    return {
      hosted: false,
      kind: 'standalone',
      reasons: [...reasons, 'entry module is the launcher CLI (lib/cli.js), so this process owns its port'],
    }
  }

  const hosted = reasons.length > 0
  return { hosted, kind: hosted ? 'desktop-shell' : 'standalone', reasons }
}

/**
 * The launcher script for a standalone relaunch.
 *
 * A tiny poll-wait-spawn shim passed to `node -e` (no temp files): it waits
 * until the old port is FREE (connection refused), then spawns the real
 * instance detached and exits. Deadline-bounded so a wedged port cannot leave
 * a poller running forever.
 */
export function relaunchLauncherScript() {
  return [
    "const net = require('node:net')",
    "const { spawn } = require('node:child_process')",
    "const plan = JSON.parse(process.env.DSH_PILOT_RELAUNCH_PLAN || '{}')",
    'const port = Number(plan.port) || 0',
    'const deadline = Date.now() + (Number(plan.deadlineMs) || 30000)',
    'const poll = Number(plan.pollMs) || 250',
    'const freeProbe = () => new Promise((resolve) => {',
    "  const socket = net.connect({ host: '127.0.0.1', port: port })",
    '  const settle = (free) => { try { socket.destroy() } catch { } ; resolve(free) }',
    '  socket.setTimeout(1000, () => settle(false))',
    "  socket.once('error', () => settle(true))",
    "  socket.once('connect', () => settle(false))",
    '})',
    'const start = () => {',
    "  const child = spawn(process.execPath, [plan.bin].concat(plan.args || []), { detached: true, stdio: 'ignore', windowsHide: true, cwd: plan.cwd || undefined })",
    '  child.unref()',
    '  process.exit(0)',
    '}',
    'const tick = () => {',
    '  if (Date.now() > deadline) process.exit(1)',
    '  freeProbe().then((free) => { if (free) start(); else setTimeout(tick, poll) })',
    '}',
    'tick()',
  ].join('\n')
}

/**
 * Plan a detached relaunch (pure).
 *
 * @returns {{ ok: boolean, reason: string | undefined, plan: object | null }}
 */
export function planRelaunch({ binPath, args = [], port = null, cwd = null } = {}) {
  const bin = typeof binPath === 'string' ? binPath.trim() : ''
  if (bin === '') {
    return { ok: false, reason: 'cannot locate the dsh entry (bin.js); restart this dsh web process manually', plan: null }
  }
  const argv = (Array.isArray(args) ? args : []).filter((a) => typeof a === 'string')
  const numericPort = Number.isFinite(port) && port > 0 ? Math.floor(port) : null
  return {
    ok: true,
    reason: undefined,
    plan: {
      bin,
      args: argv,
      cwd: typeof cwd === 'string' && cwd !== '' ? cwd : null,
      port: numericPort,
      deadlineMs: 30000,
      pollMs: 250,
    },
  }
}

/**
 * Reconstruct the argv that brought this instance up, with the port pinned.
 *
 * The relaunch re-executes the SAME entry module, so it needs the SAME
 * arguments: `--profile web --no-open --port 45991` is what makes the new
 * process serve the same profile on the same port. The first version of this
 * domain passed `args: []`, so the relaunched process started with no profile
 * and no port, never bound the listener, and the old process had already
 * exited — the restart reported success while leaving nothing serving
 * (found by the 2026-12-06 real-client relaunch test).
 *
 * `--port 0` is the one argument that must NOT be replayed literally: it asks
 * the OS for a free port, so the new instance would come up somewhere else
 * and the caller's URL would be dead. The requested port is replaced with the
 * port this instance actually bound.
 *
 * @param argv the argument slice after the entry module (process.argv.slice(2))
 * @param port the port to pin, or null to leave the arguments alone
 */
export function relaunchArgs(argv, port) {
  const input = (Array.isArray(argv) ? argv : []).filter((a) => typeof a === 'string')
  const numericPort = Number.isFinite(port) && port > 0 ? Math.floor(port) : null
  const out = []
  let sawPort = false
  for (let index = 0; index < input.length; index += 1) {
    const arg = input[index]
    if (arg === '--port') {
      sawPort = true
      index += 1 // drop its value (whatever it was)
      continue
    }
    if (arg.startsWith('--port=')) {
      sawPort = true
      continue
    }
    out.push(arg)
  }
  if (numericPort !== null && (sawPort || port !== undefined)) out.push('--port', String(numericPort))
  return out
}

/**
 * Find this dsh installation's bin.js, or null.
 *
 * Two sources, both verified to exist rather than assumed:
 *  ① the running process's own entry (`process.argv[1]`) when it IS bin.js —
 *     how npx/launcher-spawned standalone instances find themselves;
 *  ② `process.env.DSH_PILOT_BIN` when someone set it explicitly.
 */
export function resolveDshBin(deps = {}) {
  const { existsSync } = deps.fs ?? {}
  const check = (value) => {
    if (typeof value !== 'string' || value === '') return null
    if (typeof existsSync === 'function' && !existsSync(value)) return null
    return value
  }
  const explicit = check(deps.env?.DSH_PILOT_BIN ?? process.env?.DSH_PILOT_BIN)
  if (explicit !== null) return explicit
  return check(deps.argv1 ?? process.argv?.[1])
}

/**
 * The host domain.
 *
 * `host.status` answers shape, origin, pid, and the restart channel verdict.
 * `host.relaunch` executes it: refused with guidance on a desktop-shell host,
 * planned and started (detached) on a standalone one — plus a graceful exit
 * scheduled AFTER the HTTP response is flushed (the caller controls that
 * delay through `deps.exitDelayMs`; production waits 800ms).
 */
export async function hostDomain(ctx, { action, args }, deps = {}) {
  const shape = detectHostShape(deps.detect ?? {})
  const origin = deps.originOf ? deps.originOf(ctx) : ctx.__pilotOrigin

  if (action === 'host.status') {
    return {
      status: 'ok',
      action,
      hosted: shape.hosted,
      kind: shape.kind,
      reasons: shape.reasons,
      origin: typeof origin === 'string' ? origin : undefined,
      pid: process.pid,
      platform: process.platform,
      relaunch: shape.hosted ? 'refused-on-desktop-shell' : 'standalone-detached',
      releaseChannel: shape.hosted ? 'desktop-client' : 'standalone-relaunch',
      notice: shape.hosted ? DESKTOP_CLIENT_RESTART_NOTICE : undefined,
    }
  }

  if (action === 'host.relaunch') {
    if (shape.hosted) {
      return {
        status: 'refused',
        action,
        channel: 'desktop-client',
        message: DESKTOP_CLIENT_RESTART_NOTICE,
        guides: [
          'Desktop: fully quit DeepSeek Harness, then open it again (the official app.relaunch path).',
          'If the "failed to start" dialog is showing: click its Restart button.',
          'Only plugin changes: DSH\'s official semantics are restart-required — refresh the page and they apply on next start.',
        ],
      }
    }

    // Standalone: plan and start the detached relaunch, then exit gracefully.
    const webServer = ctx.get('webServer')
    const port = typeof webServer?.port === 'number' && webServer.port > 0
      ? webServer.port
      : (typeof origin === 'string' ? Number(new URL(origin).port) || null : null)
    const bin = resolveDshBin(deps.bin ?? {})
    // Replay this instance's own arguments (profile, no-open, host, trusted
    // hosts, TLS paths) with the port pinned to the one actually bound — see
    // relaunchArgs(). An empty args list silently produced an instance that
    // served nothing.
    const replayArgs = relaunchArgs(
      Array.isArray(deps.argv) ? deps.argv : process.argv.slice(2),
      port,
    )
    const planned = planRelaunch({ binPath: bin, port, args: replayArgs })
    if (planned.ok !== true) {
      return { status: 'error', action, reason: planned.reason }
    }

    const spawnDetached = deps.spawnDetached ?? null
    if (typeof spawnDetached !== 'function') {
      return { status: 'error', action, reason: 'the process spawner is not wired in this build' }
    }
    const payload = JSON.stringify(planned.plan)
    let started
    try {
      started = await spawnDetached(process.execPath, ['-e', relaunchLauncherScript()], {
        env: { ...process.env, DSH_PILOT_RELAUNCH_PLAN: payload },
        cwd: planned.plan.cwd ?? undefined,
        detached: true,
      })
    } catch (error) {
      return { status: 'error', action, reason: `could not start the relaunch shim: ${String(error?.message ?? error)}` }
    }

    // Graceful self-exit AFTER the response is on the wire. The route layer
    // answers first; this timer closes the process so the port frees and the
    // shim's new instance binds it.
    const delayMs = Number.isFinite(deps.exitDelayMs) ? deps.exitDelayMs : 800
    const timer = setTimeout(() => {
      try { process.exit(0) } catch { /* already exiting */ }
    }, delayMs)
    timer.unref?.()

    return present({
      status: 'ok',
      action,
      channel: 'standalone-relaunch',
      notice: 'A new dsh web instance is starting; this process exits gracefully once the response is sent. Refresh the page in a few seconds.',
      plan: planned.plan,
      launcherPid: typeof started?.pid === 'number' ? started.pid : undefined,
    })
  }

  return { status: 'error', action, reason: `host domain has no action "${action}"` }
}
