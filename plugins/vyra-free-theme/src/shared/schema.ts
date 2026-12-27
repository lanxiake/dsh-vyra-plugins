/**
 * Runtime validation for pack manifests and market indexes.
 *
 * A pack is data from the network (or from a user's file), so every field the
 * client renders or feeds into CSS gets checked before it is trusted. Pure
 * functions, no node built-ins — shared by host, client and CLI.
 */
import {
  AUTO_TRIGGERS,
  MOODS,
  SEASONS,
  TIMES,
  type MarketEntry,
  type MarketIndex,
  type MarketWallpaperEntry,
  type PackManifest,
  type PackPalette,
  type WallpaperMeta,
  type WallpaperRef,
} from './types.js'

export const LIMITS = {
  manifestBytes: 64 * 1024,
  nameLength: 40,
  idLength: 64,
  versionLength: 24,
  gradientLength: 2000,
  fileLength: 120,
  packsPerIndex: 2000,
  wallpapersPerIndex: 500,
  wallpaperBytes: 80 * 1024 * 1024,
} as const

const ID_RE = /^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/
const VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/
const SHA256_RE = /^[a-f0-9]{64}$/
const FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/

export interface ValidationResult<T> {
  ok: boolean
  value?: T
  errors: string[]
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const isStr = (v: unknown, max = 200): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= max

const isEnumArray = <T extends string>(v: unknown, allowed: readonly T[]): v is T[] =>
  Array.isArray(v) && v.length <= allowed.length && v.every(x => typeof x === 'string' && (allowed as readonly string[]).includes(x))

/** A safe relative file path inside a pack archive. */
export function isSafePackPath(path: unknown): path is string {
  if (typeof path !== 'string' || path.length === 0 || path.length > LIMITS.fileLength) return false
  if (!FILE_RE.test(path)) return false
  if (path.includes('..') || path.includes('//') || path.startsWith('/')) return false
  return true
}

function checkTokens(raw: unknown, errors: string[]): raw is PackPalette {
  if (!isRecord(raw)) {
    errors.push('tokens: must be an object')
    return false
  }
  const stringFields = ['accentL', 'accentD', 'morandi', 'bgL', 'bgD', 'txL', 'txD', 'sfL', 'sfD', 'sf2L', 'sf2D'] as const
  let ok = true
  for (const f of stringFields) {
    if (!isStr(raw[f], 80)) {
      errors.push(`tokens.${f}: missing or too long`)
      ok = false
    }
  }
  for (const f of ['motionL', 'motionD'] as const) {
    const arr = raw[f]
    if (!Array.isArray(arr) || arr.length !== 3 || !arr.every(x => isStr(x, 80))) {
      errors.push(`tokens.${f}: must be an array of 3 strings`)
      ok = false
    }
  }
  // Palette values are injected into CSS; refuse anything that could break out.
  const all: unknown[] = [...stringFields.map(f => raw[f]), ...(Array.isArray(raw.motionL) ? raw.motionL : []), ...(Array.isArray(raw.motionD) ? raw.motionD : [])]
  if (all.some(v => typeof v === 'string' && /[;{}<>]/.test(v))) {
    errors.push('tokens: value contains forbidden characters')
    ok = false
  }
  return ok
}

function checkWallpaper(raw: unknown, label: string, errors: string[]): raw is WallpaperRef {
  if (!isRecord(raw)) {
    errors.push(`${label}: must be an object`)
    return false
  }
  const type = raw.type
  if (type === 'gradient') {
    if (!isStr(raw.value, LIMITS.gradientLength) || /[;{}<>]/.test(raw.value)) {
      errors.push(`${label}.value: invalid gradient`)
      return false
    }
    return true
  }
  if (type === 'image' || type === 'video') {
    if (!isSafePackPath(raw.file)) {
      errors.push(`${label}.file: unsafe or missing file path`)
      return false
    }
    return true
  }
  errors.push(`${label}.type: must be gradient | image | video`)
  return false
}

export function validatePackManifest(raw: unknown): ValidationResult<PackManifest> {
  const errors: string[] = []
  if (!isRecord(raw)) return { ok: false, errors: ['manifest: must be a JSON object'] }

  if (raw.schemaVersion !== 1) errors.push('schemaVersion: must be 1')
  const id = raw.id
  if (!isStr(id, LIMITS.idLength) || !ID_RE.test(id)) errors.push('id: invalid (expected namespace.name, lowercase)')
  if (!isStr(raw.name, LIMITS.nameLength)) errors.push('name: missing or too long')
  if (raw.nameEn !== undefined && !isStr(raw.nameEn, LIMITS.nameLength)) errors.push('nameEn: invalid')
  if (raw.glyph !== undefined && !isStr(raw.glyph, 4)) errors.push('glyph: invalid')
  if (raw.poem !== undefined && !isStr(raw.poem, 60)) errors.push('poem: invalid')
  if (raw.description !== undefined && !isStr(raw.description, 300)) errors.push('description: invalid')
  if (!isStr(raw.version, LIMITS.versionLength) || !VERSION_RE.test(raw.version)) errors.push('version: invalid semver')
  if (raw.kind !== 'theme') errors.push('kind: must be "theme"')
  if (!isStr(raw.license, 60)) errors.push('license: missing')
  if (!isRecord(raw.author) || !isStr(raw.author.name, 60)) errors.push('author.name: missing')
  if (raw.minApp !== undefined && (!isStr(raw.minApp, LIMITS.versionLength) || !VERSION_RE.test(raw.minApp))) errors.push('minApp: invalid semver')
  if (raw.defaultWallpaper !== undefined && (!isStr(raw.defaultWallpaper, LIMITS.idLength) || !ID_RE.test(raw.defaultWallpaper))) errors.push('defaultWallpaper: invalid')

  const tags = raw.tags
  if (!isRecord(tags)) {
    errors.push('tags: must be an object')
  } else {
    if (!isEnumArray(tags.mood, MOODS)) errors.push(`tags.mood: subset of ${MOODS.join('|')}`)
    if (!isEnumArray(tags.time, TIMES)) errors.push(`tags.time: subset of ${TIMES.join('|')}`)
    if (!isEnumArray(tags.season, SEASONS)) errors.push(`tags.season: subset of ${SEASONS.join('|')}`)
  }

  checkTokens(raw.tokens, errors)

  if (raw.wallpaper !== undefined) {
    if (!isRecord(raw.wallpaper)) {
      errors.push('wallpaper: must be an object')
    } else {
      for (const mode of ['light', 'dark'] as const) {
        const ref = raw.wallpaper[mode]
        if (ref === undefined) continue
        if (checkWallpaper(ref, `wallpaper.${mode}`, errors)) {
          if (ref.credit !== undefined && !isStr(ref.credit, 160)) errors.push(`wallpaper.${mode}.credit: invalid`)
          if (ref.license !== undefined && !isStr(ref.license, 60)) errors.push(`wallpaper.${mode}.license: invalid`)
        }
      }
    }
  }

  if (raw.changelog !== undefined && !isStr(raw.changelog, 400)) errors.push('changelog: invalid')

  return errors.length === 0
    ? { ok: true, value: raw as unknown as PackManifest, errors }
    : { ok: false, errors }
}

export function validateMarketEntry(raw: unknown): ValidationResult<MarketEntry> {
  const errors: string[] = []
  if (!isRecord(raw)) return { ok: false, errors: ['entry: must be an object'] }
  if (!isStr(raw.id, LIMITS.idLength) || !ID_RE.test(raw.id)) errors.push('id: invalid')
  if (!isStr(raw.name, LIMITS.nameLength)) errors.push('name: missing')
  if (!isStr(raw.version, LIMITS.versionLength) || !VERSION_RE.test(raw.version)) errors.push('version: invalid')
  if (raw.kind !== 'theme') errors.push('kind: must be "theme"')
  if (typeof raw.size !== 'number' || !Number.isFinite(raw.size) || raw.size <= 0 || raw.size > 40 * 1024 * 1024) errors.push('size: invalid')
  if (typeof raw.sha256 !== 'string' || !SHA256_RE.test(raw.sha256)) errors.push('sha256: invalid')
  if (!isStr(raw.url, 300) || /[<>"']/.test(raw.url) || raw.url.includes('..')) errors.push('url: invalid')
  if (raw.tags !== undefined) {
    if (!isRecord(raw.tags) || !isEnumArray(raw.tags.mood, MOODS) || !isEnumArray(raw.tags.time, TIMES) || !isEnumArray(raw.tags.season, SEASONS)) {
      errors.push('tags: invalid')
    }
  }
  return errors.length === 0 ? { ok: true, value: raw as unknown as MarketEntry, errors } : { ok: false, errors }
}

function checkWallpaperTags(raw: unknown, errors: string[], label: string): boolean {
  if (!isRecord(raw)) {
    errors.push(`${label}: must be an object`)
    return false
  }
  if (!isEnumArray(raw.mood, MOODS)) errors.push(`${label}.mood: subset of ${MOODS.join('|')}`)
  if (!isEnumArray(raw.time, TIMES)) errors.push(`${label}.time: subset of ${TIMES.join('|')}`)
  if (!isEnumArray(raw.season, SEASONS)) errors.push(`${label}.season: subset of ${SEASONS.join('|')}`)
  return true
}

/** Two-stop placeholder gradient `{ top, bottom }` — any CSS colour except injection characters. */
function checkPreview(raw: unknown, errors: string[], label: string): boolean {
  if (raw === undefined) return true
  if (!isRecord(raw) || !isStr(raw.top, 80) || !isStr(raw.bottom, 80) || /[;{}<>]/.test(raw.top + raw.bottom)) {
    errors.push(`${label}: must be { top, bottom } CSS colours`)
    return false
  }
  return true
}

const WALLPAPER_KINDS = ['image', 'video'] as const

/** One catalog wallpaper as returned by the host (`source` included). */
export function validateWallpaperMeta(raw: unknown): ValidationResult<WallpaperMeta> {
  const errors: string[] = []
  if (!isRecord(raw)) return { ok: false, errors: ['wallpaper: must be an object'] }
  if (!isStr(raw.id, LIMITS.idLength) || !ID_RE.test(raw.id)) errors.push('id: invalid')
  if (!isStr(raw.name, LIMITS.nameLength)) errors.push('name: missing')
  if (raw.poem !== undefined && !isStr(raw.poem, 60)) errors.push('poem: invalid')
  if (!(WALLPAPER_KINDS as readonly string[]).includes(raw.kind as string)) errors.push('kind: must be image | video')
  if (!['builtin', 'market', 'user'].includes(raw.source as string)) errors.push('source: invalid')
  if (!isStr(raw.version, LIMITS.versionLength) || !VERSION_RE.test(raw.version)) errors.push('version: invalid semver')
  if (!isSafePackPath(raw.file)) errors.push('file: unsafe or missing path')
  if (raw.thumb !== undefined && !isSafePackPath(raw.thumb)) errors.push('thumb: unsafe path')
  checkWallpaperTags(raw.tags, errors, 'tags')
  if (raw.theme !== undefined && (!isStr(raw.theme, LIMITS.idLength) || !ID_RE.test(raw.theme))) errors.push('theme: invalid')
  if (raw.official !== undefined && typeof raw.official !== 'boolean') errors.push('official: must be boolean')
  if (raw.credit !== undefined && !isStr(raw.credit, 160)) errors.push('credit: invalid')
  if (raw.license !== undefined && !isStr(raw.license, 60)) errors.push('license: invalid')
  checkPreview(raw.preview, errors, 'preview')
  return errors.length === 0 ? { ok: true, value: raw as unknown as WallpaperMeta, errors } : { ok: false, errors }
}

/** One wallpaper entry of a v2 market index. */
export function validateMarketWallpaperEntry(raw: unknown): ValidationResult<MarketWallpaperEntry> {
  const errors: string[] = []
  if (!isRecord(raw)) return { ok: false, errors: ['entry: must be an object'] }
  if (!isStr(raw.id, LIMITS.idLength) || !ID_RE.test(raw.id) || !raw.id.startsWith('market.')) errors.push('id: invalid (market.<name>)')
  if (!isStr(raw.name, LIMITS.nameLength)) errors.push('name: missing')
  if (raw.poem !== undefined && !isStr(raw.poem, 60)) errors.push('poem: invalid')
  if (!(WALLPAPER_KINDS as readonly string[]).includes(raw.kind as string)) errors.push('kind: must be image | video')
  if (!isStr(raw.version, LIMITS.versionLength) || !VERSION_RE.test(raw.version)) errors.push('version: invalid')
  if (typeof raw.size !== 'number' || !Number.isFinite(raw.size) || raw.size <= 0 || raw.size > LIMITS.wallpaperBytes) errors.push('size: invalid')
  if (typeof raw.sha256 !== 'string' || !SHA256_RE.test(raw.sha256)) errors.push('sha256: invalid')
  if (!isStr(raw.url, 300) || /[<>"']/.test(raw.url) || raw.url.includes('..')) errors.push('url: invalid')
  if (raw.thumb !== undefined && (!isStr(raw.thumb, 300) || /[<>"']/.test(raw.thumb) || raw.thumb.includes('..'))) errors.push('thumb: invalid')
  if (raw.thumbSha256 !== undefined && (typeof raw.thumbSha256 !== 'string' || !SHA256_RE.test(raw.thumbSha256))) errors.push('thumbSha256: invalid')
  checkWallpaperTags(raw.tags, errors, 'tags')
  if (raw.theme !== undefined && (!isStr(raw.theme, LIMITS.idLength) || !ID_RE.test(raw.theme))) errors.push('theme: invalid')
  if (raw.official !== undefined && typeof raw.official !== 'boolean') errors.push('official: must be boolean')
  if (raw.credit !== undefined && !isStr(raw.credit, 160)) errors.push('credit: invalid')
  if (raw.license !== undefined && !isStr(raw.license, 60)) errors.push('license: invalid')
  if (raw.duration !== undefined && (typeof raw.duration !== 'number' || !Number.isFinite(raw.duration) || raw.duration <= 0 || raw.duration > 3600)) errors.push('duration: invalid')
  checkPreview(raw.preview, errors, 'preview')
  return errors.length === 0 ? { ok: true, value: raw as unknown as MarketWallpaperEntry, errors } : { ok: false, errors }
}

export function validateMarketIndex(raw: unknown): ValidationResult<MarketIndex> {
  const errors: string[] = []
  if (!isRecord(raw)) return { ok: false, errors: ['index: must be a JSON object'] }
  if (raw.schemaVersion !== 1 && raw.schemaVersion !== 2) errors.push('schemaVersion: must be 1 or 2')
  if (!isStr(raw.generatedAt, 40)) errors.push('generatedAt: missing')
  if (raw.baseUrl !== undefined && !isStr(raw.baseUrl, 300)) errors.push('baseUrl: invalid')
  if (raw.revoked !== undefined && !(Array.isArray(raw.revoked) && raw.revoked.every(x => typeof x === 'string' && x.length <= 120))) errors.push('revoked: invalid')
  if (!Array.isArray(raw.packs)) {
    errors.push('packs: must be an array')
  } else if (raw.packs.length > LIMITS.packsPerIndex) {
    errors.push('packs: too many entries')
  } else {
    raw.packs.forEach((p, i) => {
      const r = validateMarketEntry(p)
      if (!r.ok) errors.push(`packs[${i}]: ${r.errors.join('; ')}`)
    })
  }
  if (raw.wallpapers !== undefined) {
    if (raw.schemaVersion !== 2) errors.push('wallpapers: requires schemaVersion 2')
    if (!Array.isArray(raw.wallpapers)) errors.push('wallpapers: must be an array')
    else if (raw.wallpapers.length > LIMITS.wallpapersPerIndex) errors.push('wallpapers: too many entries')
    else {
      const seen = new Set<string>()
      raw.wallpapers.forEach((w, i) => {
        const r = validateMarketWallpaperEntry(w)
        if (!r.ok) errors.push(`wallpapers[${i}]: ${r.errors.join('; ')}`)
        else if (seen.has(r.value!.id)) errors.push(`wallpapers[${i}]: duplicate id ${r.value!.id}`)
        else seen.add(r.value!.id)
      })
    }
  }
  return errors.length === 0 ? { ok: true, value: raw as unknown as MarketIndex, errors } : { ok: false, errors }
}

/** Compare two semver strings; >0 when a is newer. */
export function compareSemver(a: string, b: string): number {
  const pa = a.split('-')
  const pb = b.split('-')
  const na = pa[0].split('.').map(Number)
  const nb = pb[0].split('.').map(Number)
  for (let i = 0; i < Math.max(na.length, nb.length); i += 1) {
    const d = (na[i] ?? 0) - (nb[i] ?? 0)
    if (d !== 0) return d
  }
  if (pa[1] === undefined && pb[1] !== undefined) return 1
  if (pa[1] !== undefined && pb[1] === undefined) return -1
  if (pa[1] !== undefined && pb[1] !== undefined) return pa[1].localeCompare(pb[1])
  return 0
}

/** AUTO_TRIGGERS sanity helper for state normalisation. */
export function isAutoTrigger(v: unknown): v is (typeof AUTO_TRIGGERS)[number] {
  return typeof v === 'string' && (AUTO_TRIGGERS as readonly string[]).includes(v)
}