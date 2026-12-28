/**
 * Node half of dsh-vyra-free-theme.
 *
 * Owns the filesystem (`state.json`, `packs/`), the market client and the
 * same-origin HTTP surface under /api/vyra-theme/*. The browser half never
 * touches disk: it reads state, applies packs and asks the host to install or
 * uninstall. Mounted inside `ctx.inject(['webServer'], …)` and torn down via
 * the returned disposers when the plugin unloads.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { API_PREFIX, PLUGIN_ID, PLUGIN_VERSION, ROUTES } from './meta.js'
import { BUILTIN_PACKS, DEFAULT_PACK_ID } from './shared/packs.js'
import { validateMarketIndex } from './shared/schema.js'
import type { MarketPayload, Mood, PackTags, StatePayload } from './shared/types.js'
import { mergeTags } from './shared/mood-map.js'
import { dataDirForProfile, dshHome, hostProfileFor, resolveDataDir } from './host/paths.js'
import {
  addUserWallpaper,
  applyPackById,
  updateWallpaperTags,
  commitAuto,
  installedPacks,
  knownPacks,
  localWallpapers,
  patchState,
  readState,
  removeWallpaper,
  resolveAsset,
  uninstallPack,
  writeState,
  StoreError,
  UPLOAD_MAX_BYTES,
  type StatePatch,
} from './host/store.js'
import { fetchMarketIndex, installFromMarket, installWallpaperFromMarket, readMarketCache, MarketError } from './host/market.js'
import { maybeAutoCare } from './host/care.js'

export const name = PLUGIN_ID
export const inject = ['webServer'] as const

// Re-exported so tests / scripts can learn where data lives without guessing paths.
export { dataDirForProfile, dshHome, hostProfileFor, resolveDataDir }
export { PLUGIN_ID, PLUGIN_VERSION }

interface IncomingMessageLike {
  method?: string
  url?: string
  headers: Record<string, string | string[] | undefined>
  socket?: { remoteAddress?: string }
  on(event: 'data' | 'end' | 'error', listener: (...args: unknown[]) => void): void
  destroy?(): void
}

interface ServerResponseLike {
  statusCode: number
  setHeader(name: string, value: string): void
  end(body?: string | Buffer): void
}

interface WebServerLike {
  register(route: { kind: 'exact' | 'prefix'; path: string; handler: (request: IncomingMessageLike, response: ServerResponseLike) => unknown }, label?: string): unknown
}

interface HostContext {
  webServer: WebServerLike
  get?(name: string): unknown
  effect?(fn: () => void | (() => void), label?: string): unknown
}

interface PluginContext {
  inject(names: string[], fn: (ctx: HostContext) => void): unknown
  get?(name: string): unknown
  effect?(fn: () => void | (() => void), label?: string): unknown
  /** DSH host events: `session/event` carries live session events (incl. user/message). */
  on?(event: string, listener: (...args: unknown[]) => void): unknown
}

// ── request helpers ───────────────────────────────────────────────────────

const MAX_BODY_BYTES = 64 * 1024

function header(request: IncomingMessageLike, name: string): string | undefined {
  const value = request.headers[name]
  return Array.isArray(value) ? value[0] : value
}

function sendJson(response: ServerResponseLike, status: number, payload: unknown): void {
  response.statusCode = status
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.setHeader('cache-control', 'no-store')
  response.setHeader('x-content-type-options', 'nosniff')
  response.end(JSON.stringify(payload))
}

async function readJsonBody(request: IncomingMessageLike): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    request.on('data', (chunk: unknown) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
      size += buf.length
      if (size > MAX_BODY_BYTES) {
        reject(new HttpError(413, 'request body too large'))
        request.destroy?.()
        return
      }
      chunks.push(buf)
    })
    request.on('end', () => {
      if (chunks.length === 0) return resolve(undefined)
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new HttpError(400, 'invalid JSON body'))
      }
    })
    request.on('error', () => reject(new HttpError(400, 'request stream error')))
  })
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

/** Read a binary request body (wallpaper uploads) up to `maxBytes`. */
async function readRawBody(request: IncomingMessageLike, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let done = false
    request.on('data', (chunk: unknown) => {
      if (done) return
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
      size += buf.length
      if (size > maxBytes) {
        done = true
        reject(new HttpError(413, 'request body too large'))
        request.destroy?.()
        return
      }
      chunks.push(buf)
    })
    request.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks)) } })
    request.on('error', () => { if (!done) { done = true; reject(new HttpError(400, 'request stream error')) } })
  })
}

// ── trust fence (same idea as DSH's own local-host route fence) ────────────

function isLoopbackHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.localhost')
}

function parseHost(host: string): URL | undefined {
  try {
    return new URL(`http://${host}`)
  } catch {
    return undefined
  }
}

export function isTrustedRequest(request: Pick<IncomingMessageLike, 'headers' | 'socket'>, trustedHosts: string[]): boolean {
  const host = header(request as IncomingMessageLike, 'host')
  if (!host) return false
  const hostUrl = parseHost(host)
  if (!hostUrl) return false
  const peer = request.socket?.remoteAddress
  if (isLoopbackHostname(hostUrl.hostname)) {
    const loopbackPeer = peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1'
    if (!loopbackPeer) return false
  } else {
    const trusted = trustedHosts.some(entry => {
      const parsed = parseHost(entry.replace(/^[a-z]+:\/\//i, ''))
      return parsed !== undefined && parsed.host === hostUrl.host
    })
    if (!trusted) return false
  }
  if (header(request as IncomingMessageLike, 'sec-fetch-site') === 'cross-site') return false
  const origin = header(request as IncomingMessageLike, 'origin')
  if (origin === undefined) return true
  try {
    return new URL(origin).host === hostUrl.host
  } catch {
    return false
  }
}

function resolveTrustedHosts(ctx: PluginContext): string[] {
  let startup: { trustedHosts?: string[] } | undefined
  let runtime: { trustedHosts?: string[] } | undefined
  try { startup = ctx.get?.('webStartup') as { trustedHosts?: string[] } | undefined } catch { /* optional service */ }
  try { runtime = ctx.get?.('webRuntime') as { trustedHosts?: string[] } | undefined } catch { /* optional service */ }
  const list = startup?.trustedHosts ?? runtime?.trustedHosts ?? []
  return Array.isArray(list) ? list.filter((h): h is string => typeof h === 'string') : []
}

// ── payloads ──────────────────────────────────────────────────────────────

function statePayload(dir: string): StatePayload {
  const state = readState(dir)
  return {
    ok: true,
    state,
    packs: installedPacks(dir),
    official: BUILTIN_PACKS,
    wallpapers: localWallpapers(dir),
    defaultPack: DEFAULT_PACK_ID,
    appVersion: PLUGIN_VERSION,
  }
}

async function marketPayload(dir: string, force: boolean): Promise<MarketPayload> {
  const state = readState(dir)
  try {
    const fetched = await fetchMarketIndex(dir, state, { force })
    return { ok: true, url: fetched.url, index: fetched.index, fromCache: fetched.fromCache }
  } catch (err) {
    const cached = readMarketCache(dir)
    const error = err instanceof Error ? err.message : String(err)
    if (cached) return { ok: true, url: cached.url, index: cached.index, fromCache: true, error }
    return { ok: false, error }
  }
}

// ── routes ────────────────────────────────────────────────────────────────

export function mountRoutes(ctx: HostContext, dir: string, packageRoot: string | null = null): () => void {
  const disposers: Array<() => void> = []
  const trustedHosts = () => resolveTrustedHosts(ctx as unknown as PluginContext)
  // Official rejection hook, if the host exposes one: present → use it; throws → fail closed.
  const officialReject = (() => {
    let connection: { requestRejection?: (req: unknown) => unknown } | undefined
    try { connection = ctx.get?.('connection') as typeof connection } catch { return undefined }
    try {
      const reject = connection?.requestRejection
      if (typeof reject !== 'function') return undefined
      return (request: IncomingMessageLike): number | undefined => {
        try { return (reject.call(connection, { headers: request.headers }) as number | undefined) ?? undefined } catch { return 403 }
      }
    } catch {
      return undefined
    }
  })()

  const fence = (request: IncomingMessageLike, response: ServerResponseLike): boolean => {
    const official = officialReject?.(request)
    if (official !== undefined) {
      sendJson(response, 403, { ok: false, error: 'trusted DSH Web request required' })
      return false
    }
    if (isTrustedRequest(request, trustedHosts())) return true
    sendJson(response, 403, { ok: false, error: 'trusted DSH Web request required' })
    return false
  }

  const register = (path: string, handler: (request: IncomingMessageLike, response: ServerResponseLike) => Promise<void> | void, label: string) => {
    const disposer = ctx.webServer.register({ kind: 'exact', path, handler }, `vyra-theme: ${label}`)
    if (typeof disposer === 'function') disposers.push(disposer as () => void)
  }

  const requireMethod = (request: IncomingMessageLike, response: ServerResponseLike, method: string): boolean => {
    if ((request.method ?? 'GET').toUpperCase() === method) return true
    sendJson(response, 405, { ok: false, error: `method not allowed (expected ${method})` })
    return false
  }

  const handle = (handler: (request: IncomingMessageLike, response: ServerResponseLike) => Promise<void> | void) =>
    async (request: IncomingMessageLike, response: ServerResponseLike) => {
      if (!fence(request, response)) return
      try {
        await handler(request, response)
      } catch (err) {
        if (err instanceof HttpError) return sendJson(response, err.status, { ok: false, error: err.message })
        if (err instanceof StoreError || err instanceof MarketError) return sendJson(response, 400, { ok: false, code: err.code, error: err.message })
        sendJson(response, 500, { ok: false, error: err instanceof Error ? err.message : 'internal error' })
      }
    }

  register(ROUTES.state, handle(async (request, response) => {
    const method = (request.method ?? 'GET').toUpperCase()
    if (method === 'GET') {
      sendJson(response, 200, statePayload(dir))
      return
    }
    if (method === 'POST') {
      const body = (await readJsonBody(request)) as StatePatch | undefined
      if (!body || typeof body !== 'object') throw new HttpError(400, 'patch body required')
      patchState(dir, sanitizePatch(body))
      sendJson(response, 200, statePayload(dir))
      return
    }
    sendJson(response, 405, { ok: false, error: 'method not allowed (GET or POST)' })
  }), 'state')

  register(ROUTES.apply, handle(async (request, response) => {
    if (!requireMethod(request, response, 'POST')) return
    const body = (await readJsonBody(request)) as { spec?: string; trigger?: string; lockMinutes?: number; seed?: string; setState?: StatePatch } | undefined
    if (!body || typeof body.spec !== 'string' || body.spec.length > 64) throw new HttpError(400, 'spec is required (pack id or mood:<m>)')
    if (body.setState && typeof body.setState === 'object') patchState(dir, sanitizePatch(body.setState))
    const result = applyPackById(dir, body.spec, {
      trigger: typeof body.trigger === 'string' ? body.trigger.slice(0, 40) : undefined,
      lockMinutes: typeof body.lockMinutes === 'number' ? body.lockMinutes : undefined,
      seed: typeof body.seed === 'string' ? body.seed.slice(0, 60) : undefined,
    })
    sendJson(response, 200, { ...statePayload(dir), from: result.from, to: result.to, trigger: result.trigger })
  }), 'apply')

  register(ROUTES.tick, handle(async (request, response) => {
    if (!requireMethod(request, response, 'POST')) return
    const body = (await readJsonBody(request)) as { from?: string; to?: string; slotKey?: string; trigger?: string; reason?: string } | undefined
    if (!body || typeof body.to !== 'string' || typeof body.slotKey !== 'string' || body.slotKey.length > 200) throw new HttpError(400, 'to and slotKey are required')
    if (!knownPacks(dir).some(p => p.id === body.to)) throw new HttpError(400, `unknown pack: ${body.to}`)
    commitAuto(dir, {
      from: typeof body.from === 'string' ? body.from.slice(0, 64) : readState(dir).active,
      to: body.to,
      slotKey: body.slotKey,
      trigger: typeof body.trigger === 'string' ? body.trigger.slice(0, 24) : 'auto',
      reason: typeof body.reason === 'string' ? body.reason.slice(0, 120) : '',
    })
    sendJson(response, 200, statePayload(dir))
  }), 'tick')

  register(ROUTES.install, handle(async (request, response) => {
    if (!requireMethod(request, response, 'POST')) return
    const body = (await readJsonBody(request)) as { id?: string } | undefined
    if (!body || typeof body.id !== 'string' || body.id.length > 64) throw new HttpError(400, 'id is required')
    const { result } = await installFromMarket(dir, body.id)
    sendJson(response, 200, { ...statePayload(dir), installed: result.manifest.id })
  }), 'install')

  register(ROUTES.uninstall, handle(async (request, response) => {
    if (!requireMethod(request, response, 'POST')) return
    const body = (await readJsonBody(request)) as { id?: string } | undefined
    if (!body || typeof body.id !== 'string' || body.id.length > 64) throw new HttpError(400, 'id is required')
    uninstallPack(dir, body.id)
    sendJson(response, 200, statePayload(dir))
  }), 'uninstall')

  register(ROUTES.market, handle(async (request, response) => {
    if (!requireMethod(request, response, 'GET')) return
    const url = new URL(request.url ?? '/', 'http://localhost')
    sendJson(response, 200, await marketPayload(dir, url.searchParams.get('refresh') === '1'))
  }), 'market')

  register(ROUTES.asset, handle(async (request, response) => {
    if (!requireMethod(request, response, 'GET')) return
    const url = new URL(request.url ?? '/', 'http://localhost')
    const id = url.searchParams.get('id') ?? ''
    const version = url.searchParams.get('version') ?? ''
    const file = url.searchParams.get('file') ?? ''
    const asset = resolveAsset(dir, packageRoot, id, version, file)
    if (!asset) return sendJson(response, 404, { ok: false, error: 'asset not found' })
    response.statusCode = 200
    response.setHeader('content-type', asset.contentType)
    response.setHeader('content-length', String(asset.size))
    response.setHeader('cache-control', 'private, max-age=300')
    response.setHeader('x-content-type-options', 'nosniff')
    response.setHeader('cross-origin-resource-policy', 'same-origin')
    response.end(readFileSync(asset.path))
  }), 'asset')

  // Upload a user wallpaper (image/video): raw binary body, file name in `?name=`.
  register(ROUTES.upload, handle(async (request, response) => {
    if (!requireMethod(request, response, 'POST')) return
    const url = new URL(request.url ?? '/', 'http://localhost')
    const name = url.searchParams.get('name') ?? undefined
    const apply = url.searchParams.get('apply') !== '0'
    const data = await readRawBody(request, UPLOAD_MAX_BYTES)
    const result = addUserWallpaper(dir, { name, data, apply })
    sendJson(response, 200, { ...statePayload(dir), wallpaper: result.wallpaper })
  }), 'upload')

  // Download + register a market wallpaper, then make it the active wallpaper.
  register(ROUTES.wpInstall, handle(async (request, response) => {
    if (!requireMethod(request, response, 'POST')) return
    const body = (await readJsonBody(request)) as { id?: string; apply?: boolean } | undefined
    if (!body || typeof body.id !== 'string' || body.id.length > 64) throw new HttpError(400, 'id is required')
    const { wallpaper } = await installWallpaperFromMarket(dir, body.id)
    if (body.apply !== false) patchState(dir, { wallpaperId: wallpaper.id, wallpaperEnabled: true })
    sendJson(response, 200, { ...statePayload(dir), wallpaper })
  }), 'wp-install')

  // Remove a user upload or a downloaded market wallpaper.
  register(ROUTES.wpRemove, handle(async (request, response) => {
    if (!requireMethod(request, response, 'POST')) return
    const body = (await readJsonBody(request)) as { id?: string } | undefined
    if (!body || typeof body.id !== 'string' || body.id.length > 64) throw new HttpError(400, 'id is required')
    removeWallpaper(dir, body.id)
    sendJson(response, 200, statePayload(dir))
  }), 'wp-remove')

  // Retag a user upload so mood mapping can include it.
  register(ROUTES.wpTags, handle(async (request, response) => {
    if (!requireMethod(request, response, 'POST')) return
    const body = (await readJsonBody(request)) as { id?: string; tags?: Partial<PackTags> } | undefined
    if (!body || typeof body.id !== 'string' || body.id.length > 64) throw new HttpError(400, 'id is required')
    const wallpaper = updateWallpaperTags(dir, body.id, mergeTags(body.tags))
    sendJson(response, 200, { ...statePayload(dir), wallpaper })
  }), 'wp-tags')

  return () => {
    for (const dispose of disposers.reverse()) {
      try { dispose() } catch { /* already gone */ }
    }
  }
}

function sanitizePatch(raw: StatePatch): StatePatch {
  const out: StatePatch = {}
  if (raw.themeMode === 'system' || raw.themeMode === 'light' || raw.themeMode === 'dark') out.themeMode = raw.themeMode
  if (typeof raw.wallpaperEnabled === 'boolean') out.wallpaperEnabled = raw.wallpaperEnabled
  if (typeof raw.wallpaperTakeover === 'boolean') out.wallpaperTakeover = raw.wallpaperTakeover
  if (raw.wallpaperId === null) out.wallpaperId = null
  else if (typeof raw.wallpaperId === 'string' && /^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/.test(raw.wallpaperId) && raw.wallpaperId.length <= 64) out.wallpaperId = raw.wallpaperId
  if (typeof raw.wallpaperOpacity === 'number' && Number.isFinite(raw.wallpaperOpacity)) out.wallpaperOpacity = raw.wallpaperOpacity
  if (raw.marketUrl === null) out.marketUrl = null
  else if (typeof raw.marketUrl === 'string' && raw.marketUrl.length <= 300) out.marketUrl = raw.marketUrl
  if (typeof raw.moodCareEnabled === 'boolean') out.moodCareEnabled = raw.moodCareEnabled
  if (raw.bootAnimation && typeof raw.bootAnimation === 'object') {
    const b = raw.bootAnimation as Record<string, unknown>
    const boot: NonNullable<StatePatch['bootAnimation']> = {}
    if (typeof b.enabled === 'boolean') boot.enabled = b.enabled
    if (typeof b.id === 'string' && /^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/.test(b.id) && b.id.length <= 64) boot.id = b.id
    if (typeof b.plays === 'number' && Number.isFinite(b.plays)) boot.plays = b.plays
    if (typeof b.skippable === 'boolean') boot.skippable = b.skippable
    out.bootAnimation = boot
  }
  if (raw.auto && typeof raw.auto === 'object') {
    const a = raw.auto as Record<string, unknown>
    const auto: NonNullable<StatePatch['auto']> = {}
    if (typeof a.enabled === 'boolean') auto.enabled = a.enabled
    if (Array.isArray(a.triggers)) auto.triggers = a.triggers.filter((t): t is NonNullable<typeof auto.triggers>[number] => typeof t === 'string')
    if (a.mood === null || typeof a.mood === 'string') auto.mood = a.mood as Mood | null
    if (typeof a.intervalMinutes === 'number') auto.intervalMinutes = a.intervalMinutes
    if (typeof a.avoidRecent === 'number') auto.avoidRecent = a.avoidRecent
    out.auto = auto
  }
  return out
}

// ── skill + CLI shims ─────────────────────────────────────────────────────

function writeIfChanged(file: string, content: string): boolean {
  try {
    if (existsSync(file) && readFileSync(file, 'utf8') === content) return false
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, content, 'utf8')
    return true
  } catch {
    return false
  }
}

/**
 * Copy the skill documents into <DSH_HOME>/skills/<name>/SKILL.md — the main
 * `dsh-vyra-free-theme` skill plus any bundled sub-skills under skill/<name>/
 * (e.g. `dsh-vyra-mood-care`, the mood-companion skill) — and write vft
 * launchers into <DSH_HOME>/dsh-vyra-free-theme/bin/, so an agent can drive
 * theme switching without the user copying commands.
 * Best effort: a read-only DSH_HOME never breaks the plugin.
 */
export function installSkillAndShims(options: { dshHome: string; packageRoot: string; nodePath?: string; profile?: 'desktop' | 'web' }): { skill: string | null; skills: string[]; shims: string[] } {
  const { dshHome: home, packageRoot, nodePath = process.execPath, profile = 'web' } = options
  const out: { skill: string | null; skills: string[]; shims: string[] } = { skill: null, skills: [], shims: [] }
  const skillRoot = join(packageRoot, 'skill')
  const skillSource = join(skillRoot, 'SKILL.md')
  const bundledCli = join(packageRoot, 'lib', 'cli.mjs')
  if (!existsSync(bundledCli)) return out

  if (existsSync(skillSource)) {
    try {
      const target = join(home, 'skills', PLUGIN_ID, 'SKILL.md')
      const changed = writeIfChanged(target, readFileSync(skillSource, 'utf8'))
      if (changed) out.skill = target
      if (existsSync(target)) out.skills.push(target)
    } catch { /* best effort */ }
  }
  // Bundled sub-skills: skill/<folder>/SKILL.md -> <DSH_HOME>/skills/<folder>/SKILL.md
  try {
    for (const entry of readdirSync(skillRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const source = join(skillRoot, entry.name, 'SKILL.md')
      if (!existsSync(source)) continue
      try {
        const target = join(home, 'skills', entry.name, 'SKILL.md')
        writeIfChanged(target, readFileSync(source, 'utf8'))
        if (existsSync(target)) out.skills.push(target)
      } catch { /* best effort */ }
    }
  } catch { /* best effort */ }
  const binDir = join(home, PLUGIN_ID, 'bin')
  const sh = join(binDir, 'vft')
  const cmd = join(binDir, 'vft.cmd')
  try {
    // Inside DSH desktop `process.execPath` is the Electron app exe, not node. Setting
    // ELECTRON_RUN_AS_NODE=1 makes it run lib/cli.mjs as a plain Node script instead of
    // booting a second DSH window. Plain node.exe ignores the variable, so it is safe
    // for every runtime.
    // DSH_VYRA_THEME_PROFILE pins the data folder: the desktop app keeps its state in
    // vyra-free-theme-desktop/, and a CLI launched from an Agent shell (cwd elsewhere)
    // must edit that same folder instead of guessing the web one.
    const profileLine = `DSH_VYRA_THEME_PROFILE=${profile}`
    const shBody = `#!/bin/sh\n# ${PLUGIN_ID} CLI shim (generated; do not edit)\n${profileLine} ELECTRON_RUN_AS_NODE=1 exec ${JSON.stringify(nodePath)} ${JSON.stringify(bundledCli)} "$@"\n`
    const cmdBody = `@echo off\r\nrem ${PLUGIN_ID} CLI shim (generated; do not edit)\r\nsetlocal\r\nset "${profileLine}"\r\nset "ELECTRON_RUN_AS_NODE=1"\r\n"${nodePath}" "${bundledCli}" %*\r\n`
    if (writeIfChanged(sh, shBody)) out.shims.push(sh)
    if (writeIfChanged(cmd, cmdBody)) out.shims.push(cmd)
  } catch { /* best effort */ }
  return out
}

function packageRootFrom(importMetaUrl: string): string {
  // src/index.ts and lib/index.js both sit one level below the package root.
  return join(dirname(fileURLToPath(importMetaUrl)), '..')
}

// ── plugin entry ──────────────────────────────────────────────────────────

export function apply(ctx: PluginContext): void {
  // v0.4.5: automatic mood care. Listen to live user messages in chat and switch
  // theme + wallpaper when an emotion is clearly expressed. Host-side so it works
  // even when the model never calls the `dsh-vyra-mood-care` skill.
  if (typeof ctx.on === 'function') {
    try {
      const careDir = resolveDataDir()
      try { mkdirSync(careDir, { recursive: true }) } catch { /* read-only home is fine */ }
      ctx.on('session/event', (_session: unknown, event: unknown) => {
        try {
          maybeAutoCare(careDir, event)
        } catch {
          // Never let theme care break a chat turn.
        }
      })
    } catch { /* optional host event hook */ }
  }

  ctx.inject(['webServer'], host => {
    const profile = hostProfileFor(dshHome())
    const dir = resolveDataDir()
    mkdirSync(dir, { recursive: true })
    // First run: seed state.json so the CLI has something to read even before the UI opens.
    // (readState() repairs missing/invalid files on its own; this only records the default.)
    if (!existsSync(join(dir, 'state.json'))) {
      try { writeState(dir, readState(dir)) } catch { /* read-only home is fine */ }
    }
    try {
      installSkillAndShims({ dshHome: dshHome(), packageRoot: packageRootFrom(import.meta.url), profile })
    } catch { /* best effort */ }

    const pkgRoot = packageRootFrom(import.meta.url)
    const mount = () => mountRoutes(host, dir, pkgRoot)
    if (typeof host.effect === 'function') host.effect(mount, `${PLUGIN_ID}: routes (${profile})`)
    else mount()
  })
}