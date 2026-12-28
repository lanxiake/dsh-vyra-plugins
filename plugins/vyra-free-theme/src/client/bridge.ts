/**
 * Same-origin bridge to the host half (/api/vyra-theme/*).
 *
 * Every call returns null instead of throwing: when the host half is not
 * mounted (old host, static preview) the client silently degrades to the
 * localStorage mode with the 8 built-in packs and wallpapers.
 */
import { ROUTES } from '../meta.js'
import type { MarketPayload, PackManifest, StatePayload, VyraState, HistoryEntry, WallpaperMeta } from '../shared/types.js'

export interface ApplyResponse extends StatePayload {
  from?: string
  to?: string
  trigger?: string
}

export interface TickRequest {
  from: string
  to: string
  slotKey: string
  trigger: string
  reason: string
}

export interface StatePatchBody {
  themeMode?: VyraState['themeMode']
  wallpaperEnabled?: boolean
  wallpaperTakeover?: boolean
  wallpaperId?: string | null
  wallpaperOpacity?: number
  marketUrl?: string | null
  auto?: Partial<VyraState['auto']>
  moodCareEnabled?: boolean
  bootAnimation?: Partial<VyraState['bootAnimation']>
}

export type PacksPayload = Pick<StatePayload, 'packs'>
export type UploadResponse = StatePayload & { wallpaper?: WallpaperMeta; error?: string }

async function request<T>(url: string, init?: { method?: string; body?: unknown }): Promise<T | null> {
  try {
    const res = await fetch(url, {
      method: init?.method ?? 'GET',
      headers: init?.body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: 'no-store',
    })
    const data = (await res.json().catch(() => null)) as T | null
    return data
  } catch {
    return null
  }
}

export const bridge = {
  getState: () => request<StatePayload>(ROUTES.state),
  patchState: (patch: StatePatchBody) => request<StatePayload>(ROUTES.state, { method: 'POST', body: patch }),
  apply: (spec: string, opts: { trigger?: string; lockMinutes?: number; seed?: string } = {}) =>
    request<ApplyResponse>(ROUTES.apply, { method: 'POST', body: { spec, ...opts } }),
  tick: (payload: TickRequest) => request<StatePayload>(ROUTES.tick, { method: 'POST', body: payload }),
  install: (id: string) => request<StatePayload & { error?: string }>(ROUTES.install, { method: 'POST', body: { id } }),
  uninstall: (id: string) => request<StatePayload & { error?: string }>(ROUTES.uninstall, { method: 'POST', body: { id } }),
  market: (refresh = false) => request<MarketPayload>(refresh ? `${ROUTES.market}?refresh=1` : ROUTES.market),
  wpInstall: (id: string, apply = true) => request<UploadResponse>(ROUTES.wpInstall, { method: 'POST', body: { id, apply } }),
  wpRemove: (id: string) => request<StatePayload & { error?: string }>(ROUTES.wpRemove, { method: 'POST', body: { id } }),
  wpTags: (id: string, tags: WallpaperMeta['tags']) => request<UploadResponse>(ROUTES.wpTags, { method: 'POST', body: { id, tags } }),
  /** Upload a user wallpaper: raw binary body, file name in `?name=`. */
  upload: async (name: string, data: ArrayBuffer, apply = true): Promise<UploadResponse | null> => {
    try {
      const res = await fetch(`${ROUTES.upload}?name=${encodeURIComponent(name)}&apply=${apply ? '1' : '0'}`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: data,
        cache: 'no-store',
      })
      return (await res.json().catch(() => null)) as UploadResponse | null
    } catch {
      return null
    }
  },
  assetUrl: (id: string, version: string, file: string) =>
    `${ROUTES.asset}?id=${encodeURIComponent(id)}&version=${encodeURIComponent(version)}&file=${encodeURIComponent(file)}`,
}

export type { HistoryEntry, PackManifest }
export const isOk = (r: { ok?: boolean; error?: string } | null): boolean => Boolean(r && r.ok)