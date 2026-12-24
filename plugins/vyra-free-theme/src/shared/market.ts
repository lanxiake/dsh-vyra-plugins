/**
 * Market helpers shared by client, host and CLI: URL resolution, status merge,
 * revocation checks. Pure functions only.
 */
import { compareSemver } from './schema.js'
import type { MarketEntry, MarketIndex, MarketWallpaperEntry, VyraState } from './types.js'

const MARKET_PATH = 'lanxiake/dsh-vyra-plugins/master/docs/vyra-theme-market/index.json'

/**
 * Default market index URL: domestic mirror first (ghproxy.net proxies
 * raw.githubusercontent.com, reachable in mainland China and never stale).
 */
export const MARKET_URL = `https://ghproxy.net/https://raw.githubusercontent.com/${MARKET_PATH}`
/** Mirror ladder tried in order when the default URL is unreachable; the first valid index wins. */
export const MARKET_FALLBACK_URLS = [
  `https://fastly.jsdelivr.net/gh/lanxiake/dsh-vyra-plugins@master/docs/vyra-theme-market/index.json`,
  `https://cdn.jsdelivr.net/gh/lanxiake/dsh-vyra-plugins@master/docs/vyra-theme-market/index.json`,
  `https://gcore.jsdelivr.net/gh/lanxiake/dsh-vyra-plugins@master/docs/vyra-theme-market/index.json`,
  'https://lanxiake.github.io/dsh-vyra-plugins/vyra-theme-market/index.json',
  `https://raw.githubusercontent.com/${MARKET_PATH}`,
]

export type MarketStatus = 'not-installed' | 'installed' | 'update-available' | 'revoked'

export interface MarketRow extends MarketEntry {
  status: MarketStatus
  installedVersion?: string
}

export function isRevoked(revoked: string[] | undefined, id: string, version?: string): boolean {
  if (!revoked || revoked.length === 0) return false
  if (revoked.includes(id)) return true
  return version !== undefined && revoked.includes(`${id}@${version}`)
}

/** Absolute URL of a market entry, resolved against the index location. */
export function resolveEntryUrl(index: Pick<MarketIndex, 'baseUrl'>, entry: Pick<MarketEntry, 'url'>, indexUrl: string): string {
  if (/^https?:\/\//i.test(entry.url)) return entry.url
  let base = index.baseUrl
  if (!base) {
    const u = new URL(indexUrl)
    u.search = ''
    u.hash = ''
    base = u.toString().replace(/[^/]*$/, '')
  }
  return new URL(entry.url, base.endsWith('/') ? base : `${base}/`).toString()
}

export function entryStatus(entry: Pick<MarketEntry, 'id' | 'version'>, installedVersion: string | undefined, revoked: string[] | undefined): MarketStatus {
  if (isRevoked(revoked, entry.id, entry.version)) return 'revoked'
  if (installedVersion === undefined) return 'not-installed'
  return compareSemver(entry.version, installedVersion) > 0 ? 'update-available' : 'installed'
}

/** Attach install status to every index entry (order preserved). */
export function mergeMarket(index: MarketIndex, installed: Record<string, string>): MarketRow[] {
  return index.packs.map(entry => ({
    ...entry,
    status: entryStatus(entry, installed[entry.id], index.revoked),
    installedVersion: installed[entry.id],
  }))
}

/** A market wallpaper row as the UI shows it (index entry + download status). */
export interface WallpaperMarketRow extends MarketWallpaperEntry {
  status: MarketStatus
  installedVersion?: string
}

export function mergeWallpaperMarket(index: MarketIndex, installedWallpapers: Record<string, string>): WallpaperMarketRow[] {
  return (index.wallpapers ?? []).map(entry => ({
    ...entry,
    status: entryStatus(entry, installedWallpapers[entry.id], index.revoked),
    installedVersion: installedWallpapers[entry.id],
  }))
}

/** Effective market URL for a state (state.marketUrl override wins). */
export function marketUrlFor(state: Pick<VyraState, 'marketUrl'>): string {
  return state.marketUrl && /^https?:\/\//.test(state.marketUrl) ? state.marketUrl : MARKET_URL
}

/** Candidate URLs to try: the override alone, or the default + mirrors. */
export function marketUrlCandidates(state: Pick<VyraState, 'marketUrl'>): string[] {
  const url = marketUrlFor(state)
  return url === MARKET_URL ? [MARKET_URL, ...MARKET_FALLBACK_URLS] : [url]
}