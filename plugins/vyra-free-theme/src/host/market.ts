/**
 * Host-side market client: fetch index (with mirrors + on-disk cache), download
 * a pack, verify its sha256, install it.
 *
 * The market is static: index.json + .vyratheme archives served from GitHub
 * Pages (mirrors: jsDelivr, raw.githubusercontent). No private API, no token.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { marketCachePath } from './store.js'
import { installMarketWallpaper, installPackBuffer, readState, sha256, StoreError, type InstallResult } from './store.js'
import { isRevoked, marketUrlCandidates, resolveEntryUrl } from '../shared/market.js'
import { OFFICIAL_MARKET_WALLPAPERS } from '../shared/market-official.generated.js'
import { validateMarketIndex } from '../shared/schema.js'
import type { MarketEntry, MarketIndex, MarketWallpaperEntry, VyraState, WallpaperMeta } from '../shared/types.js'

export type MarketErrorCode = 'unreachable' | 'invalid-index' | 'not-found' | 'revoked' | 'checksum' | 'invalid-manifest' | 'unsafe-archive' | 'builtin' | 'io'

export class MarketError extends Error {
  constructor(public code: MarketErrorCode, message: string) {
    super(message)
    this.name = 'MarketError'
  }
}

export interface FetchResponseLike {
  ok: boolean
  status: number
  json(): Promise<unknown>
  arrayBuffer(): Promise<ArrayBuffer>
}
export type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<FetchResponseLike>

const defaultFetch = (url: string, init?: { signal?: AbortSignal }): Promise<FetchResponseLike> =>
  (globalThis.fetch as unknown as FetchLike)(url, init)

export interface MarketCache {
  url: string
  fetchedAt: string
  index: MarketIndex
}

const CACHE_TTL_MS = 5 * 60_000
const MAX_INDEX_BYTES = 2 * 1024 * 1024

/**
 * Overlay the official click-to-download videos onto a market index. Old
 * on-disk caches (0.4.7 and earlier) list only the 9 legacy wallpapers; without
 * this merge the new "官方动态壁纸" list would look empty until the cache expires.
 */
function withOfficialWallpapers(index: MarketIndex): MarketIndex {
  const officialIds = new Set(OFFICIAL_MARKET_WALLPAPERS.map(w => w.id))
  const legacy = (index.wallpapers ?? []).filter(w => !officialIds.has(w.id))
  // wallpapers only exist in schema v2; upgrading a legacy v1 index keeps it valid.
  return { ...index, schemaVersion: 2, wallpapers: [...legacy, ...OFFICIAL_MARKET_WALLPAPERS] }
}

export function readMarketCache(dir: string): MarketCache | null {
  try {
    const raw: unknown = JSON.parse(readFileSync(marketCachePath(dir), 'utf8'))
    if (typeof raw !== 'object' || raw === null) return null
    const rec = raw as Record<string, unknown>
    if (typeof rec.url !== 'string' || typeof rec.fetchedAt !== 'string') return null
    const v = validateMarketIndex(rec.index)
    return v.ok ? { url: rec.url, fetchedAt: rec.fetchedAt, index: v.value! } : null
  } catch {
    return null
  }
}

function writeMarketCache(dir: string, cache: MarketCache): void {
  try {
    mkdirSync(dir, { recursive: true })
    const file = marketCachePath(dir)
    const tmp = `${file}.tmp-${process.pid}`
    writeFileSync(tmp, JSON.stringify(cache), 'utf8')
    try {
      renameSync(tmp, file)
    } catch {
      // Windows can refuse a rename over a file another request is reading: copy in place, then drop the tmp copy.
      writeFileSync(file, readFileSync(tmp))
      try { unlinkSync(tmp) } catch { /* noop */ }
    }
  } catch { /* cache is best-effort */ }
}

export interface FetchMarketOptions {
  fetchImpl?: FetchLike
  timeoutMs?: number
  /** Skip the 5-minute freshness window. */
  force?: boolean
  now?: number
}

export interface FetchedMarket {
  index: MarketIndex
  url: string
  fromCache: boolean
}

/** Fetch the market index, trying the domestic mirror first, then the fallback ladder; falls back to the last cached copy. */
export async function fetchMarketIndex(dir: string, state: Pick<VyraState, 'marketUrl'>, opts: FetchMarketOptions = {}): Promise<FetchedMarket> {
  const now = opts.now ?? Date.now()
  const cached = readMarketCache(dir)
  const candidates = marketUrlCandidates(state)
  // A cache recorded for another market URL (e.g. after switching to a mirror
  // or local test server) must not short-circuit the override.
  if (!opts.force && cached && candidates.includes(cached.url) && now - Date.parse(cached.fetchedAt) < CACHE_TTL_MS) {
    return { index: withOfficialWallpapers(cached.index), url: cached.url, fromCache: true }
  }
  const fetchImpl = opts.fetchImpl ?? defaultFetch
  const failures: string[] = []
  for (const url of candidates) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 8000)
    try {
      const res = await fetchImpl(url, { signal: controller.signal })
      if (!res.ok) {
        failures.push(`${url} → HTTP ${res.status}`)
        continue
      }
      const raw = await res.json()
      const validated = validateMarketIndex(raw)
      if (!validated.ok) {
        failures.push(`${url} → invalid index (${validated.errors[0]})`)
        continue
      }
      const fresh: MarketCache = { url, fetchedAt: new Date(now).toISOString(), index: withOfficialWallpapers(validated.value!) }
      writeMarketCache(dir, fresh)
      return { index: fresh.index, url, fromCache: false }
    } catch (err) {
      failures.push(`${url} → ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      clearTimeout(timer)
    }
  }
  if (cached) return { index: withOfficialWallpapers(cached.index), url: cached.url, fromCache: true }
  throw new MarketError('unreachable', failures.join(' | ') || 'market index unreachable')
}

/** Download one archive and check its sha256 against the index entry. */
export async function downloadEntry(index: Pick<MarketIndex, 'baseUrl'>, entry: Pick<MarketEntry, 'url' | 'sha256'>, indexUrl: string, opts: { fetchImpl?: FetchLike; timeoutMs?: number } = {}): Promise<Buffer> {
  const url = resolveEntryUrl(index, entry, indexUrl)
  const fetchImpl = opts.fetchImpl ?? defaultFetch
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 20000)
  try {
    const res = await fetchImpl(url, { signal: controller.signal })
    if (!res.ok) throw new MarketError('unreachable', `download failed: HTTP ${res.status} (${url})`)
    const buf = Buffer.from(await res.arrayBuffer())
    const actual = sha256(buf)
    if (actual !== entry.sha256) throw new MarketError('checksum', `sha256 mismatch for ${url} (expected ${entry.sha256}, got ${actual})`)
    return buf
  } finally {
    clearTimeout(timer)
  }
}

export interface InstallFromMarketResult {
  result: InstallResult
  entry: MarketEntry
}

/** One-step install: index → entry → download → verify → install. */
export async function installFromMarket(dir: string, id: string, opts: FetchMarketOptions = {}): Promise<InstallFromMarketResult> {
  const state = readState(dir)
  const fetched = await fetchMarketIndex(dir, state, opts)
  const entry = fetched.index.packs.find(p => p.id === id)
  if (!entry) throw new MarketError('not-found', `pack not found in market index: ${id}`)
  if (isRevoked(fetched.index.revoked, entry.id, entry.version)) throw new MarketError('revoked', `${id}@${entry.version} is revoked`)
  const buf = await downloadEntry(fetched.index, entry, fetched.url, opts)
  try {
    return { result: installPackBuffer(dir, buf, { expectedSha256: entry.sha256 }), entry }
  } catch (err) {
    if (err instanceof StoreError) {
      const code: MarketErrorCode = err.code === 'invalid-manifest' ? 'invalid-manifest' : err.code === 'io' ? 'io' : err.code === 'builtin' ? 'builtin' : 'unsafe-archive'
      throw new MarketError(code, err.message)
    }
    throw err
  }
}

/** Whether an on-disk market cache exists (diagnostics / tests). */
export function hasMarketCache(dir: string): boolean {
  return existsSync(marketCachePath(dir))
}

/** Best-effort download of an auxiliary asset (e.g. a thumbnail). Returns null instead of throwing. */
async function downloadAux(index: Pick<MarketIndex, 'baseUrl'>, rel: string, expectedSha: string | undefined, indexUrl: string, opts: { fetchImpl?: FetchLike; timeoutMs?: number } = {}): Promise<Buffer | null> {
  const url = resolveEntryUrl(index, { url: rel }, indexUrl)
  const fetchImpl = opts.fetchImpl ?? defaultFetch
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 20000)
  try {
    const res = await fetchImpl(url, { signal: controller.signal })
    if (!res.ok) return null
    const buf = Buffer.from(await res.arrayBuffer())
    if (expectedSha && sha256(buf) !== expectedSha) return null
    return buf
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

export interface InstallWallpaperFromMarketResult {
  wallpaper: WallpaperMeta
  entry: MarketWallpaperEntry
  state: VyraState
}

/** One-step wallpaper install: index → entry → download media (+ thumb) → verify → register on disk. */
export async function installWallpaperFromMarket(dir: string, id: string, opts: FetchMarketOptions = {}): Promise<InstallWallpaperFromMarketResult> {
  const state = readState(dir)
  const fetched = await fetchMarketIndex(dir, state, opts)
  const entry = (fetched.index.wallpapers ?? []).find(w => w.id === id)
  if (!entry) throw new MarketError('not-found', `wallpaper not found in market index: ${id}`)
  if (isRevoked(fetched.index.revoked, entry.id, entry.version)) throw new MarketError('revoked', `${id}@${entry.version} is revoked`)
  const media = await downloadEntry(fetched.index, entry, fetched.url, { ...opts, timeoutMs: opts.timeoutMs ?? 60000 })
  const thumb = entry.thumb ? await downloadAux(fetched.index, entry.thumb, entry.thumbSha256, fetched.url, opts) : null
  try {
    const result = installMarketWallpaper(dir, { entry, media, thumb })
    return { ...result, entry }
  } catch (err) {
    if (err instanceof StoreError) {
      const code: MarketErrorCode = err.code === 'invalid-manifest' ? 'invalid-manifest' : err.code === 'io' ? 'io' : err.code === 'builtin' ? 'builtin' : err.code === 'checksum' ? 'checksum' : 'unsafe-archive'
      throw new MarketError(code, err.message)
    }
    throw err
  }
}