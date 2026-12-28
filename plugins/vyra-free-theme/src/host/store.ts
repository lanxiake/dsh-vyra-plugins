/**
 * Host-side pack store: state.json + installed pack directories.
 *
 * Layout (under <DSH_HOME>/vyra-theme):
 *   state.json                 the single source of truth
 *   state.json.bak             previous state, restored if state.json is unreadable
 *   packs/<id>@<version>/      unpacked pack (pack.json + LICENSE + wallpapers/…)
 *
 * Every write is atomic (tmp + rename) and every read is normalised, so an
 * interrupted write or a half-removed directory degrades to the default pack
 * instead of breaking the UI.
 */
import { createHash, randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import {
  MARKET_CACHE_FILE,
  PACKS_DIR,
  STATE_FILE,
  UPLOADS_DIR,
  WALLPAPERS_DIR,
  WALLPAPER_REGISTRY_FILE,
} from './paths.js'
import { readZip, writeZip, ZipError, type ZipEntry } from './zip.js'
import { BUILTIN_BY_ID, BUILTIN_PACKS, DEFAULT_PACK_ID, SPECIAL_PACK_IDS, SPECIAL_PACKS } from '../shared/packs.js'
import { BUILTIN_WALLPAPERS, builtinWallpaper, wallpaperSourceOf } from '../shared/wallpapers.js'
import { LIMITS, validateMarketWallpaperEntry, validatePackManifest, validateWallpaperMeta } from '../shared/schema.js'
import { currentSlotKey, periodOf, pickByMood, seasonOf } from '../shared/rules.js'
import { inferTagsFromFilename, mergeTags, pickWallpaperForMoods, resolveBootClipId, withInferredTags } from '../shared/mood-map.js'
import { normalizeState, pushHistory, recordInstalled, recordUninstalled, resolveWallpaperId } from '../shared/state.js'
import {
  MOODS,
  type AutoConfig,
  type BootAnimationConfig,
  type MarketWallpaperEntry,
  type Mood,
  type PackManifest,
  type PackTags,
  type ThemeMode,
  type VyraState,
  type WallpaperMeta,
} from '../shared/types.js'

export type StoreErrorCode =
  | 'invalid-manifest'
  | 'unsafe-archive'
  | 'checksum'
  | 'not-installed'
  | 'builtin'
  | 'invalid-argument'
  | 'io'

export class StoreError extends Error {
  constructor(public code: StoreErrorCode, message: string) {
    super(message)
    this.name = 'StoreError'
  }
}

const PACK_ID_RE = /^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/
const VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/
const MAX_ARCHIVE_BYTES = 16 * 1024 * 1024
const ALLOWED_EXACT = new Set(['pack.json', 'palette.json', 'LICENSE', 'CREDITS.md', 'thumb.webp', 'thumb.png', 'thumb.jpg'])
const WALLPAPER_ENTRY_RE = /^wallpapers\/[A-Za-z0-9][A-Za-z0-9._-]*\.(webp|png|jpe?g|mp4|webm)$/i

export function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex')
}

/** Entry whitelist for a pack archive: manifest, license files, thumb, wallpapers/. */
export function isAllowedPackEntry(name: string): boolean {
  return ALLOWED_EXACT.has(name) || WALLPAPER_ENTRY_RE.test(name)
}

export const packsRoot = (dir: string): string => join(dir, PACKS_DIR)
export const packDirName = (id: string, version: string): string => `${id}@${version}`
export const statePath = (dir: string): string => join(dir, STATE_FILE)
export const marketCachePath = (dir: string): string => join(dir, MARKET_CACHE_FILE)
export const uploadsRoot = (dir: string): string => join(dir, UPLOADS_DIR)
export const wallpapersRoot = (dir: string): string => join(dir, WALLPAPERS_DIR)
export const wallpaperRegistryPath = (dir: string): string => join(dir, WALLPAPER_REGISTRY_FILE)

// ── state ─────────────────────────────────────────────────────────────────

export function readState(dir: string): VyraState {
  let raw: unknown
  const file = statePath(dir)
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    try {
      raw = JSON.parse(readFileSync(`${file}.bak`, 'utf8'))
    } catch {
      raw = undefined
    }
  }
  const state = normalizeState(raw)
  // Never leave `active` pointing at a pack that is neither built in nor installed
  // (special pseudo-modes 官方原版 / 跟随壁纸 are valid targets too).
  const known = new Set<string>([...BUILTIN_BY_ID.keys(), ...SPECIAL_PACK_IDS, ...Object.keys(state.installed)])
  if (!known.has(state.active)) state.active = DEFAULT_PACK_ID
  // A pinned wallpaper must exist locally; otherwise fall back to follow-the-theme.
  const pinned = resolveWallpaperId(state.wallpaperId, localWallpapers(dir).map(w => w.id))
  if (pinned !== state.wallpaperId) state.wallpaperId = pinned
  const bootId = resolveBootClipId(state.bootAnimation.id, localWallpapers(dir))
  if (bootId && bootId !== state.bootAnimation.id) state.bootAnimation = { ...state.bootAnimation, id: bootId }
  migrateWallpaperTags(dir)
  return state
}

/** 旧上传 / 市场壁纸若心情标签为空，按文件名和标题补齐并写回注册表。 */
function migrateWallpaperTags(dir: string): void {
  const reg = readWallpaperRegistry(dir)
  let changed = false
  const fill = (list: WallpaperMeta[]): WallpaperMeta[] => list.map(wp => {
    const next = withInferredTags(wp)
    if (next !== wp) changed = true
    return next
  })
  const user = fill(reg.user)
  const market = fill(reg.market)
  if (changed) writeWallpaperRegistry(dir, { user, market })
}

/** 按心情从本机壁纸池挑一张（优先同场景视频），并钉成当前壁纸。 */
export function applyMoodWallpaper(dir: string, moods: Mood[], opts: { preferredId?: string; now?: number } = {}): VyraState {
  const now = opts.now ?? Date.now()
  const pool = localWallpapers(dir)
  const picked = pickWallpaperForMoods(pool, moods, {
    preferVideo: true,
    preferredId: opts.preferredId,
    time: periodOf(new Date(now)),
    season: seasonOf(new Date(now)),
  })
  if (!picked) return readState(dir)
  const current = readState(dir)
  return patchState(dir, {
    wallpaperId: picked.id,
    wallpaperEnabled: true,
    wallpaperTakeover: current.wallpaperTakeover,
  })
}

/** 自动换肤后让壁纸跟上当前心情 / 主题心情，避免只换主题、壁纸还停在旧场景。 */
function rematchAutoWallpaper(dir: string, now: number): VyraState {
  const state = readState(dir)
  if (!state.wallpaperId || state.wallpaperEnabled === false || state.wallpaperTakeover === false) return state
  const pack = knownPacks(dir).find(p => p.id === state.active)
  const moods = state.auto.mood ? [state.auto.mood] : (pack?.tags.mood?.length ? pack.tags.mood : ['calm' as Mood])
  return applyMoodWallpaper(dir, moods, { now })
}

/** Atomic write: tmp file → rename; previous version kept as state.json.bak. */
export function writeState(dir: string, state: VyraState): VyraState {
  mkdirSync(dir, { recursive: true })
  const normalized = normalizeState(state)
  const file = statePath(dir)
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(2).toString('hex')}`
  writeFileSync(tmp, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8')
  try {
    if (existsSync(file)) writeFileSync(`${file}.bak`, readFileSync(file))
  } catch { /* backup is best-effort */ }
  renameSync(tmp, file)
  return normalized
}

// ── packs on disk ─────────────────────────────────────────────────────────

function readManifestAt(packDir: string): PackManifest | null {
  try {
    const raw: unknown = JSON.parse(readFileSync(join(packDir, 'pack.json'), 'utf8'))
    const result = validatePackManifest(raw)
    return result.ok ? result.value! : null
  } catch {
    return null
  }
}

/** Installed (non-built-in) packs, read from packs/<id>@<version>/. Broken dirs are skipped. */
export function installedPacks(dir: string): PackManifest[] {
  const root = packsRoot(dir)
  if (!existsSync(root)) return []
  const out: PackManifest[] = []
  for (const name of readdirSync(root).sort()) {
    if (name.startsWith('.')) continue
    const full = join(root, name)
    try {
      if (!statSync(full).isDirectory()) continue
    } catch {
      continue
    }
    const manifest = readManifestAt(full)
    if (!manifest) continue
    if (name !== packDirName(manifest.id, manifest.version)) continue
    out.push(manifest)
  }
  return out
}

/** Every pack the rules engine and the UI may use: built-ins + special modes + installed. */
export function knownPacks(dir: string): PackManifest[] {
  const map = new Map<string, PackManifest>(BUILTIN_PACKS.map(p => [p.id, p]))
  for (const pack of SPECIAL_PACKS) map.set(pack.id, pack)
  for (const pack of installedPacks(dir)) map.set(pack.id, pack)
  return [...map.values()]
}

/** Packs the auto/mood picker may choose (curated themes only, never special modes). */
export function selectablePacks(dir: string): PackManifest[] {
  return knownPacks(dir).filter(p => !SPECIAL_PACK_IDS.includes(p.id))
}

export function packDirectoryEntries(packDir: string): ZipEntry[] {
  const entries: ZipEntry[] = []
  const walk = (rel: string) => {
    for (const name of readdirSync(join(packDir, rel)).sort()) {
      const childRel = rel ? `${rel}/${name}` : name
      const full = join(packDir, childRel)
      if (statSync(full).isDirectory()) walk(childRel)
      else entries.push({ name: childRel, data: readFileSync(full) })
    }
  }
  walk('')
  return entries
}

/** Zip a pack directory into a buffer (same whitelist as the installer). */
export function packDirectoryToZip(packDir: string): Buffer {
  const entries = packDirectoryEntries(packDir)
  for (const e of entries) {
    if (!isAllowedPackEntry(e.name)) throw new StoreError('unsafe-archive', `entry not allowed: ${e.name}`)
  }
  return writeZip(entries)
}

export interface InstallResult {
  manifest: PackManifest
  state: VyraState
}

/**
 * Validate and install a pack archive.
 *  1. size + optional sha256 (as published in the market index)
 *  2. zip parse inside hard limits
 *  3. entry whitelist + manifest schema + wallpaper references
 *  4. write into a staging dir, then swap into packs/<id>@<version>/
 */
export function installPackBuffer(dir: string, buf: Buffer, opts: { expectedSha256?: string } = {}): InstallResult {
  if (buf.length > MAX_ARCHIVE_BYTES) throw new StoreError('unsafe-archive', 'archive is larger than 16 MB')
  if (opts.expectedSha256 !== undefined) {
    const actual = sha256(buf)
    if (actual !== opts.expectedSha256.toLowerCase()) throw new StoreError('checksum', `sha256 mismatch (expected ${opts.expectedSha256}, got ${actual})`)
  }

  let entries: ZipEntry[]
  try {
    entries = readZip(buf)
  } catch (err) {
    throw new StoreError('unsafe-archive', err instanceof ZipError ? err.message : String(err))
  }
  for (const entry of entries) {
    if (!isAllowedPackEntry(entry.name)) throw new StoreError('unsafe-archive', `entry not allowed: ${entry.name}`)
  }

  const manifestEntry = entries.find(e => e.name === 'pack.json')
  if (!manifestEntry) throw new StoreError('invalid-manifest', 'pack.json is missing')
  if (manifestEntry.data.length > LIMITS.manifestBytes) throw new StoreError('invalid-manifest', 'pack.json is too large')

  let raw: unknown
  try {
    raw = JSON.parse(manifestEntry.data.toString('utf8'))
  } catch {
    throw new StoreError('invalid-manifest', 'pack.json is not valid JSON')
  }
  const validated = validatePackManifest(raw)
  if (!validated.ok) throw new StoreError('invalid-manifest', validated.errors.join('; '))
  const manifest = validated.value!
  // Built-in packs ship with the plugin: a market/zip copy must never shadow them.
  if (BUILTIN_BY_ID.has(manifest.id)) throw new StoreError('builtin', `${manifest.id} is built in; nothing to install`)

  for (const mode of ['light', 'dark'] as const) {
    const wp = manifest.wallpaper?.[mode]
    if (!wp || wp.type === 'gradient') continue
    if (!entries.some(e => e.name === wp.file)) throw new StoreError('invalid-manifest', `wallpaper.${mode}.file is not in the archive: ${wp.file}`)
    const okExt = wp.type === 'image' ? /\.(webp|png|jpe?g)$/i.test(wp.file!) : /\.(mp4|webm)$/i.test(wp.file!)
    if (!okExt) throw new StoreError('invalid-manifest', `wallpaper.${mode}: unsupported file type (${wp.file})`)
  }

  const root = packsRoot(dir)
  mkdirSync(root, { recursive: true })
  const finalName = packDirName(manifest.id, manifest.version)
  const staging = join(root, `.staging-${randomBytes(6).toString('hex')}`)
  mkdirSync(staging, { recursive: true })
  try {
    for (const entry of entries) {
      const target = resolve(staging, entry.name)
      if (!target.startsWith(`${resolve(staging)}${sep}`)) throw new StoreError('unsafe-archive', `path escapes staging: ${entry.name}`)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, entry.data)
    }
    // One live version per id: drop older/other versions only after staging is complete.
    for (const name of readdirSync(root)) {
      if (name.startsWith(`${manifest.id}@`) && name !== finalName) rmSync(join(root, name), { recursive: true, force: true })
    }
    const dest = join(root, finalName)
    if (existsSync(dest)) rmSync(dest, { recursive: true, force: true })
    renameSync(staging, dest)
  } catch (err) {
    rmSync(staging, { recursive: true, force: true })
    if (err instanceof StoreError) throw err
    throw new StoreError('io', err instanceof Error ? err.message : String(err))
  }

  const state = writeState(dir, recordInstalled(readState(dir), manifest.id, manifest.version))
  return { manifest, state }
}

/** Install from an already-unpacked directory (tests, local builds). */
export function installPackDirectory(dir: string, packDir: string): InstallResult {
  return installPackBuffer(dir, packDirectoryToZip(packDir))
}

export function uninstallPack(dir: string, id: string): VyraState {
  if (BUILTIN_BY_ID.has(id)) throw new StoreError('builtin', `${id} is built in and cannot be uninstalled`)
  if (!PACK_ID_RE.test(id)) throw new StoreError('invalid-argument', `invalid pack id: ${id}`)
  const root = packsRoot(dir)
  if (existsSync(root)) {
    for (const name of readdirSync(root)) {
      if (name.startsWith(`${id}@`)) rmSync(join(root, name), { recursive: true, force: true })
    }
  }
  let state = readState(dir)
  const from = state.active
  state = recordUninstalled(state, id)
  if (from === id) state = pushHistory(state, { at: new Date().toISOString(), from, to: state.active, trigger: 'uninstall', ok: true })
  return writeState(dir, state)
}

// ── applying packs ────────────────────────────────────────────────────────

export interface ApplyOptions {
  /** history trigger label: manual | agent | … */
  trigger?: string
  /** Minutes the choice is protected from auto rules. Default 60. */
  lockMinutes?: number
  now?: number
  /** Extra entropy for deterministic mood picks. */
  seed?: string
}

export interface ApplyResult {
  state: VyraState
  from: string
  to: string
  trigger: string
}

/**
 * Apply a pack id, or `mood:<m>` to let the rule engine pick one for a mood.
 * `mood:<m>` also persists `auto.mood` so later rotations respect it.
 */
export function applyPackById(dir: string, spec: string, opts: ApplyOptions = {}): ApplyResult {
  const now = opts.now ?? Date.now()
  let state = readState(dir)
  const from = state.active
  const known = knownPacks(dir)
  let id: string
  let mood: Mood | undefined

  if (spec.startsWith('mood:')) {
    const m = spec.slice(5)
    if (!(MOODS as readonly string[]).includes(m)) throw new StoreError('invalid-argument', `unknown mood "${m}" (expected one of ${MOODS.join(', ')})`)
    mood = m as Mood
    const picked = pickByMood(known.filter(p => !SPECIAL_PACK_IDS.includes(p.id)), mood, opts.seed ?? new Date(now).toISOString().slice(0, 13), [from])
    if (!picked) throw new StoreError('not-installed', 'no packs available')
    id = picked.id
  } else {
    const special = SPECIAL_PACK_IDS.includes(spec)
    if (!special && !known.some(p => p.id === spec)) throw new StoreError('not-installed', `pack is not installed: ${spec}`)
    id = spec
  }

  const lockMinutes = Math.max(0, Math.min(24 * 60, opts.lockMinutes ?? 60))
  let next: VyraState = {
    ...state,
    active: id,
    auto: mood ? { ...state.auto, mood } : state.auto,
    lockUntil: lockMinutes > 0 ? now + lockMinutes * 60_000 : 0,
  }
  next.lastSlotKey = currentSlotKey(next, now)
  const trigger = opts.trigger ?? (mood ? `mood:${mood}` : 'manual')
  if (id !== from) next = pushHistory(next, { at: new Date(now).toISOString(), from, to: id, trigger, ok: true })
  state = writeState(dir, next)
  if (mood) state = applyMoodWallpaper(dir, [mood])
  return { state, from, to: id, trigger }
}

/** Persist the outcome of an automatic tick (switch, or same-pack slot advance). */
export function commitAuto(
  dir: string,
  input: { from: string; to: string; slotKey: string; trigger: string; reason: string; ok?: boolean; now?: number },
): VyraState {
  const now = input.now ?? Date.now()
  let state = readState(dir)
  state = { ...state, active: input.to, lastSlotKey: input.slotKey }
  if (input.to !== input.from || input.ok === false) {
    state = pushHistory(state, {
      at: new Date(now).toISOString(),
      from: input.from,
      to: input.to,
      trigger: `${input.trigger}${input.reason ? `:${input.reason}` : ''}`,
      ok: input.ok ?? true,
    })
  }
  state = writeState(dir, state)
  return rematchAutoWallpaper(dir, now)
}

export interface StatePatch {
  themeMode?: ThemeMode
  wallpaperEnabled?: boolean
  /** 壁纸接管总开关：false = 不接管壁纸（不建壁纸层、不接管弹窗背景与透明底色）。 */
  wallpaperTakeover?: boolean
  wallpaperId?: string | null
  wallpaperOpacity?: number
  marketUrl?: string | null
  auto?: Partial<AutoConfig>
  moodCareEnabled?: boolean
  bootAnimation?: Partial<BootAnimationConfig>
}

/** Whitelisted state edits coming from the settings UI. */
export function patchState(dir: string, patch: StatePatch): VyraState {
  const current = readState(dir)
  const next: VyraState = { ...current }
  if (patch.themeMode !== undefined) next.themeMode = patch.themeMode
  if (patch.wallpaperOpacity !== undefined && Number.isFinite(patch.wallpaperOpacity)) {
    next.wallpaperOpacity = Math.max(0, Math.min(100, Math.round(patch.wallpaperOpacity)))
  }
  if (patch.wallpaperId !== undefined) {
    if (patch.wallpaperId === null) {
      next.wallpaperId = null
    } else if (localWallpapers(dir).some(w => w.id === patch.wallpaperId)) {
      next.wallpaperId = patch.wallpaperId
      next.wallpaperEnabled = true
      // Picking a wallpaper to apply is an explicit "show it" action: take wallpaper back over
      // unless the same patch explicitly says not to.
      if (patch.wallpaperTakeover === undefined) next.wallpaperTakeover = true
    } else {
      throw new StoreError('not-installed', `wallpaper is not available: ${patch.wallpaperId}`)
    }
  }
  // Applied after wallpaperId so an explicit wallpaperEnabled (e.g. care's preserveDisabledWallpaper)
  // wins over the implicit "applying a wallpaper turns the layer on" above.
  if (patch.wallpaperEnabled !== undefined) next.wallpaperEnabled = patch.wallpaperEnabled
  if (typeof patch.wallpaperTakeover === 'boolean') next.wallpaperTakeover = patch.wallpaperTakeover
  if (patch.auto !== undefined) next.auto = { ...current.auto, ...patch.auto }
  if (typeof patch.moodCareEnabled === 'boolean') next.moodCareEnabled = patch.moodCareEnabled
  if (patch.bootAnimation !== undefined) {
    next.bootAnimation = { ...current.bootAnimation, ...patch.bootAnimation }
    const bootId = next.bootAnimation.id
    if (bootId !== '') {
      const clip = localWallpapers(dir).find(w => w.id === bootId)
      if (!clip) throw new StoreError('not-installed', `boot animation wallpaper is not available: ${bootId}`)
      if (clip.kind !== 'video') throw new StoreError('invalid-argument', `boot animation requires a video clip: ${bootId}`)
    }
  }
  if (patch.marketUrl === null) delete next.marketUrl
  else if (typeof patch.marketUrl === 'string') next.marketUrl = patch.marketUrl
  return writeState(dir, normalizeState(next))
}

// ── wallpaper registry (user uploads + downloaded market wallpapers) ───────

export interface WallpaperRegistry {
  user: WallpaperMeta[]
  market: WallpaperMeta[]
}

export function readWallpaperRegistry(dir: string): WallpaperRegistry {
  const empty: WallpaperRegistry = { user: [], market: [] }
  try {
    const raw: unknown = JSON.parse(readFileSync(wallpaperRegistryPath(dir), 'utf8'))
    if (typeof raw !== 'object' || raw === null) return empty
    const rec = raw as Record<string, unknown>
    const pick = (list: unknown, source: 'user' | 'market'): WallpaperMeta[] => {
      if (!Array.isArray(list)) return []
      const out: WallpaperMeta[] = []
      for (const item of list) {
        const v = validateWallpaperMeta(item)
        if (v.ok && v.value!.source === source) out.push(v.value!)
      }
      return out
    }
    return { user: pick(rec.user, 'user'), market: pick(rec.market, 'market') }
  } catch {
    return empty
  }
}

function writeWallpaperRegistry(dir: string, reg: WallpaperRegistry): void {
  mkdirSync(dir, { recursive: true })
  const file = wallpaperRegistryPath(dir)
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(2).toString('hex')}`
  writeFileSync(tmp, `${JSON.stringify(reg, null, 2)}\n`, 'utf8')
  renameSync(tmp, file)
}

/** Every wallpaper the host can serve: built-in + downloaded market + user uploads. */
export function localWallpapers(dir: string): WallpaperMeta[] {
  const reg = readWallpaperRegistry(dir)
  return [...BUILTIN_WALLPAPERS, ...reg.market, ...reg.user].map(withInferredTags)
}

export function localWallpaper(dir: string, id: string): WallpaperMeta | undefined {
  return localWallpapers(dir).find(w => w.id === id)
}

// ── user uploads ──────────────────────────────────────────────────────────

export const UPLOAD_MAX_BYTES = 64 * 1024 * 1024
const UPLOAD_IMAGE_MAX_BYTES = 24 * 1024 * 1024

/** Sniff the media container from magic bytes; the client-supplied mime is never trusted. */
export function detectWallpaperMedia(buf: Buffer): { kind: 'image' | 'video'; ext: string } | null {
  if (buf.length < 16) return null
  const ascii = (start: number, end: number) => buf.subarray(start, end).toString('latin1')
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { kind: 'image', ext: 'jpg' }
  if (buf[0] === 0x89 && ascii(1, 4) === 'PNG' && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return { kind: 'image', ext: 'png' }
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return { kind: 'image', ext: 'webp' }
  if (ascii(4, 8) === 'ftyp') return { kind: 'video', ext: 'mp4' }
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return { kind: 'video', ext: 'webm' }
  return null
}

function cleanUploadName(name: string | undefined, fallback: string): string {
  const cleaned = (name ?? '')
    .replace(/\.[A-Za-z0-9]{1,5}$/, '')
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40)
  return cleaned.length > 0 ? cleaned : fallback
}

export interface UploadResult {
  wallpaper: WallpaperMeta
  state: VyraState
}

/**
 * Store a user-picked image/video as a wallpaper. The media container is
 * sniffed from bytes; anything that is not jpg/png/webp/mp4/webm is refused.
 * When `apply` is true the new wallpaper becomes the active one immediately.
 */
export function addUserWallpaper(dir: string, input: { name?: string; data: Buffer; apply?: boolean }): UploadResult {
  const data = input.data
  if (!Buffer.isBuffer(data) || data.length === 0) throw new StoreError('invalid-argument', 'uploaded file is empty')
  if (data.length > UPLOAD_MAX_BYTES) throw new StoreError('invalid-argument', 'file is larger than 64 MB')
  const media = detectWallpaperMedia(data)
  if (!media) throw new StoreError('invalid-argument', '仅支持 JPG / PNG / WebP 图片或 MP4 / WebM 视频')
  if (media.kind === 'image' && data.length > UPLOAD_IMAGE_MAX_BYTES) throw new StoreError('invalid-argument', '图片不能超过 24 MB')

  const id = `upload.${Date.now().toString(36)}${randomBytes(3).toString('hex')}`
  const file = `${id}.${media.ext}`
  const root = uploadsRoot(dir)
  mkdirSync(root, { recursive: true })
  writeFileSync(join(root, file), data)

  const meta: WallpaperMeta = {
    id,
    name: cleanUploadName(input.name, media.kind === 'image' ? '我的图片壁纸' : '我的视频壁纸'),
    kind: media.kind,
    source: 'user',
    version: '1.0.0',
    file,
    tags: mergeTags(inferTagsFromFilename(input.name ?? '')),
    size: data.length,
  }
  const reg = readWallpaperRegistry(dir)
  const next: WallpaperRegistry = { ...reg, user: [...reg.user, meta] }
  writeWallpaperRegistry(dir, next)

  let state = readState(dir)
  if (input.apply) state = patchState(dir, { wallpaperId: id, wallpaperEnabled: true })
  return { wallpaper: meta, state }
}

/** 更新用户上传壁纸的心情 / 时段 / 季节标签，供心情自动映射使用。 */
export function updateWallpaperTags(dir: string, id: string, tags: PackTags): WallpaperMeta {
  if (!id.startsWith('upload.')) throw new StoreError('invalid-argument', 'only uploaded wallpapers can retag')
  const checked = mergeTags(tags)
  const reg = readWallpaperRegistry(dir)
  const idx = reg.user.findIndex(w => w.id === id)
  if (idx < 0) throw new StoreError('not-installed', `wallpaper is not available: ${id}`)
  const nextMeta: WallpaperMeta = { ...reg.user[idx], tags: checked }
  const user = [...reg.user]
  user[idx] = nextMeta
  writeWallpaperRegistry(dir, { ...reg, user })
  return nextMeta
}

export interface MarketWallpaperInstall {
  entry: MarketWallpaperEntry
  media: Buffer
  thumb?: Buffer | null
}

/** Store a downloaded market wallpaper after verifying checksums, then register it. */
export function installMarketWallpaper(dir: string, pack: MarketWallpaperInstall): { wallpaper: WallpaperMeta; state: VyraState } {
  const validated = validateMarketWallpaperEntry(pack.entry)
  if (!validated.ok) throw new StoreError('invalid-manifest', validated.errors.join('; '))
  const entry = validated.value!
  const media = pack.media
  if (!Buffer.isBuffer(media) || media.length === 0 || media.length > LIMITS.wallpaperBytes) throw new StoreError('unsafe-archive', 'wallpaper file size out of range')
  const actual = sha256(media)
  if (actual !== entry.sha256) throw new StoreError('checksum', `sha256 mismatch (expected ${entry.sha256}, got ${actual})`)
  const sniffed = detectWallpaperMedia(media)
  if (!sniffed || sniffed.kind !== entry.kind) throw new StoreError('unsafe-archive', 'wallpaper file is not the declared media type')

  const wsDir = join(wallpapersRoot(dir), entry.id)
  mkdirSync(wsDir, { recursive: true })
  const file = `wallpaper.${sniffed.ext}`
  writeFileSync(join(wsDir, file), media)

  let thumbFile: string | undefined
  if (pack.thumb && pack.thumb.length > 0) {
    if (entry.thumbSha256 && sha256(pack.thumb) !== entry.thumbSha256) throw new StoreError('checksum', 'wallpaper thumbnail checksum mismatch')
    const t = detectWallpaperMedia(pack.thumb)
    if (t && t.kind === 'image') {
      thumbFile = `thumb.${t.ext}`
      writeFileSync(join(wsDir, thumbFile), pack.thumb)
    }
  }

  const meta: WallpaperMeta = {
    id: entry.id,
    name: entry.name,
    ...(entry.poem ? { poem: entry.poem } : {}),
    kind: entry.kind,
    source: 'market',
    version: entry.version,
    file,
    ...(thumbFile ? { thumb: thumbFile } : {}),
    tags: mergeTags(entry.tags, entry.tags.mood.length ? undefined : inferTagsFromFilename(`${entry.name} ${entry.id}`)),
    ...(entry.theme ? { theme: entry.theme } : {}),
    ...(entry.official ? { official: true } : {}),
    ...(entry.credit ? { credit: entry.credit } : {}),
    ...(entry.license ? { license: entry.license } : {}),
    size: media.length,
    ...(entry.duration ? { duration: entry.duration } : {}),
    ...(entry.preview ? { preview: entry.preview } : {}),
  }
  const v = validateWallpaperMeta(meta)
  if (!v.ok) throw new StoreError('invalid-manifest', v.errors.join('; '))

  const reg = readWallpaperRegistry(dir)
  const market = [...reg.market.filter(w => w.id !== meta.id), meta]
  writeWallpaperRegistry(dir, { ...reg, market })

  const current = readState(dir)
  const state = writeState(dir, { ...current, installedWallpapers: { ...current.installedWallpapers, [meta.id]: meta.version } })
  return { wallpaper: meta, state }
}

/**
 * Remove a user upload or a downloaded market wallpaper. Files and registry
 * entry go away; if it was pinned as active, state falls back to follow-the-theme.
 */
export function removeWallpaper(dir: string, id: string): VyraState {
  if (!PACK_ID_RE.test(id)) throw new StoreError('invalid-argument', `invalid wallpaper id: ${id}`)
  const reg = readWallpaperRegistry(dir)
  const isUser = reg.user.some(w => w.id === id)
  const isMarket = reg.market.some(w => w.id === id)
  if (!isUser && !isMarket) throw new StoreError('not-installed', `wallpaper is not installed: ${id}`)

  if (isUser) {
    for (const w of reg.user.filter(w => w.id === id)) {
      try { unlinkSync(join(uploadsRoot(dir), w.file)) } catch { /* already gone */ }
    }
    writeWallpaperRegistry(dir, { ...reg, user: reg.user.filter(w => w.id !== id) })
  } else {
    rmSync(join(wallpapersRoot(dir), id), { recursive: true, force: true })
    writeWallpaperRegistry(dir, { ...reg, market: reg.market.filter(w => w.id !== id) })
  }

  const current = readState(dir)
  const installedWallpapers = { ...current.installedWallpapers }
  delete installedWallpapers[id]
  const next: VyraState = {
    ...current,
    installedWallpapers,
    wallpaperId: current.wallpaperId === id ? null : current.wallpaperId,
  }
  return writeState(dir, next)
}

// ── assets (wallpapers + installed pack files) ─────────────────────────────

const CONTENT_TYPES: Record<string, string> = {
  webp: 'image/webp',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  mp4: 'video/mp4',
  webm: 'video/webm',
  json: 'application/json; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
}

function resolveAssetFile(baseDir: string, file: string): { path: string; contentType: string; size: number } | null {
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(file) || file.includes('..') || file.includes('//')) return null
  const base = resolve(baseDir)
  const target = resolve(base, file)
  if (!target.startsWith(`${base}${sep}`)) return null
  try {
    const st = statSync(target)
    if (!st.isFile()) return null
    const ext = file.slice(file.lastIndexOf('.') + 1).toLowerCase()
    return { path: target, contentType: CONTENT_TYPES[ext] ?? 'application/octet-stream', size: st.size }
  } catch {
    return null
  }
}

/** Resolve a file inside an installed pack, or null when missing / unsafe. */
export function resolvePackAsset(dir: string, id: string, version: string, file: string): { path: string; contentType: string; size: number } | null {
  if (!PACK_ID_RE.test(id) || !VERSION_RE.test(version)) return null
  return resolveAssetFile(join(packsRoot(dir), packDirName(id, version)), file)
}

/**
 * Unified asset lookup for the `/asset` route:
 *   wp.*       built-in artwork under `<packageRoot>/assets/wallpapers/`
 *   upload.*   user uploads under `<dataDir>/uploads/`
 *   market.*   downloaded market wallpapers under `<dataDir>/wallpapers/<id>/`
 *   else       files inside an installed theme pack directory
 * Only the exact file/thumb declared by the wallpaper's metadata is served.
 */
export function resolveAsset(dir: string, packageRoot: string | null, id: string, version: string, file: string): { path: string; contentType: string; size: number } | null {
  if (!PACK_ID_RE.test(id) || !VERSION_RE.test(version)) return null
  const source = wallpaperSourceOf(id)
  if (source === null) return resolvePackAsset(dir, id, version, file)
  const meta = localWallpaper(dir, id)
  if (!meta || meta.version !== version) return null
  if (file !== meta.file && file !== meta.thumb) return null
  if (source === 'builtin') {
    if (!packageRoot) return null
    if (builtinWallpaper(id)?.version !== version) return null
    return resolveAssetFile(join(packageRoot, 'assets', 'wallpapers'), file)
  }
  if (source === 'user') return resolveAssetFile(uploadsRoot(dir), file)
  return resolveAssetFile(join(wallpapersRoot(dir), id), file)
}