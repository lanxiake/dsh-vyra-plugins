/**
 * Shared data model for Vyra Theme Studio (dsh-vyra-free-theme).
 *
 * Both the browser bundle, the node host half and the CLI bundle compile from
 * these types, so a pack validated on the host is the same shape the client
 * renders. Types only — no runtime code lives here.
 */

export const MOODS = ['calm', 'focus', 'energetic', 'warm', 'melancholy', 'festive'] as const
export type Mood = (typeof MOODS)[number]

export const TIMES = ['morning', 'day', 'dusk', 'night'] as const
export type TimeOfDay = (typeof TIMES)[number]

export const SEASONS = ['spring', 'summer', 'autumn', 'winter'] as const
export type Season = (typeof SEASONS)[number]

export const AUTO_TRIGGERS = ['mood', 'time', 'season', 'interval'] as const
export type AutoTrigger = (typeof AUTO_TRIGGERS)[number]

export const INTERVAL_MINUTES = [5, 15, 30, 60, 120] as const

export interface PackTags {
  mood: Mood[]
  time: TimeOfDay[]
  season: Season[]
}

/**
 * Palette for one pack. Field names intentionally match the OKLCH palette
 * contract inherited from dsh-bloom-theme (MIT) so the token compiler stays
 * diff-able: `*L` = light mode value, `*D` = dark mode value.
 *   accent — readable track (text, buttons, borders), must pass WCAG AA on bg
 *   morandi — "temperament" track (R,G,B triplet) used only for low-alpha washes
 */
export interface PackPalette {
  accentL: string
  accentD: string
  morandi: string
  bgL: string
  bgD: string
  txL: string
  txD: string
  sfL: string
  sfD: string
  sf2L: string
  sf2D: string
  motionL: [string, string, string]
  motionD: [string, string, string]
}

export type WallpaperKind = 'gradient' | 'image' | 'video'

/** On-disk / catalog wallpapers are real assets; gradients only survive in legacy v1 packs. */
export type WallpaperAssetKind = 'image' | 'video'
export type WallpaperSource = 'builtin' | 'market' | 'user'

/** A wallpaper the host can serve right now (built-in asset, downloaded market item, or user upload). */
export interface WallpaperMeta {
  /** `wp.*` built-in · `market.*` downloaded from the market · `upload.*` user upload */
  id: string
  name: string
  poem?: string
  kind: WallpaperAssetKind
  source: WallpaperSource
  version: string
  /** File key inside the source folder; passed to the asset route as `file`. */
  file: string
  thumb?: string
  tags: PackTags
  /** Theme this wallpaper is the recommended pairing for. */
  theme?: string
  /** Official large video kept in the market and downloaded on click (not bundled). */
  official?: boolean
  credit?: string
  license?: string
  size?: number
  /** Seconds, for video wallpapers. */
  duration?: number
  /** Two-stop placeholder shown while the asset loads. */
  preview?: { top: string; bottom: string }
}

/** One wallpaper entry in a market index (schema v2). */
export interface MarketWallpaperEntry {
  id: string
  name: string
  poem?: string
  kind: WallpaperAssetKind
  version: string
  tags: PackTags
  theme?: string
  /** True for official aurora-dream dynamic videos that are downloaded on click. */
  official?: boolean
  size: number
  sha256: string
  /** Relative to the market index URL unless absolute. */
  url: string
  thumb?: string
  thumbSha256?: string
  thumbSize?: number
  duration?: number
  license?: string
  credit?: string
  author?: string
  preview?: { top: string; bottom: string }
}

export interface WallpaperRef {
  type: WallpaperKind
  /** CSS background value when type === 'gradient'. */
  value?: string
  /** File path inside the pack directory when type === 'image' | 'video'. */
  file?: string
  /** Attribution shown in the pack detail card. */
  credit?: string
  license?: string
}

export interface PackAuthor {
  name: string
  url?: string
}

/** pack.json inside a `.vyratheme` archive, and the manifest of an official pack. */
export interface PackManifest {
  schemaVersion: 1
  id: string
  name: string
  nameEn?: string
  glyph?: string
  poem?: string
  version: string
  kind: 'theme'
  license: string
  author: PackAuthor
  minApp?: string
  description?: string
  tags: PackTags
  tokens: PackPalette
  /** Recommended wallpaper id (e.g. `wp.seaside-train`, `market.petal`). */
  defaultWallpaper?: string
  /** @deprecated legacy v1 packs shipped a gradient; kept so old archives still validate. */
  wallpaper?: { light?: WallpaperRef; dark?: WallpaperRef }
  changelog?: string
}

export interface MarketPreview {
  light: { bg: string; accent: string }
  dark: { bg: string; accent: string }
}

export interface MarketEntry {
  id: string
  name: string
  nameEn?: string
  glyph?: string
  poem?: string
  version: string
  kind: 'theme'
  tags: PackTags
  size: number
  sha256: string
  /** Relative to the market index URL unless absolute. */
  url: string
  thumb?: string
  license?: string
  author?: string
  preview?: MarketPreview
}

export interface MarketIndex {
  schemaVersion: 1 | 2
  generatedAt: string
  baseUrl?: string
  /** `id@version` pairs that must be rolled back / refused. */
  revoked?: string[]
  packs: MarketEntry[]
  /** Schema v2: wallpapers that can be downloaded and applied from the market. */
  wallpapers?: MarketWallpaperEntry[]
}

export interface HistoryEntry {
  at: string
  from: string
  to: string
  trigger: string
  ok: boolean
}

export type ThemeMode = 'system' | 'light' | 'dark'

/** 开机动画（v0.4.9）：启动 DSH 时播放的一段全屏视频/图片，播放一次或跳过即收。 */
export interface BootAnimationConfig {
  enabled: boolean
  /** Wallpaper id (built-in `wp.*`, market `market.*`, or upload `upload.*`); `''` = 没有可用的动画素材。 */
  id: string
  /** How many times the clip plays per launch (1–5). */
  plays: number
  /** Allow skipping with a click / the skip button before the clip ends. */
  skippable: boolean
}

export interface AutoConfig {
  enabled: boolean
  triggers: AutoTrigger[]
  mood: Mood | null
  intervalMinutes: number
  avoidRecent: number
}

export interface VyraState {
  schemaVersion: 3
  active: string
  themeMode: ThemeMode
  wallpaperEnabled: boolean
  /**
   * 壁纸接管总开关（默认 true）。false = 本插件不接管壁纸：不建壁纸层、不接管弹窗背景
   * 与界面透明底色（宿主表面回到不透明主题色），把壁纸让给其他插件；已选壁纸与透明度保留。
   */
  wallpaperTakeover: boolean
  /** `null` = follow the active theme's recommended wallpaper; otherwise a pinned wallpaper id. */
  wallpaperId: string | null
  /** Wallpaper image opacity, 0–100 (percent). Higher = clearer wallpaper; 0 = theme colour only. */
  wallpaperOpacity: number
  auto: AutoConfig
  /** Epoch ms until which manual/agent choices are not overridden by rules. */
  lockUntil: number
  /** Slot key of the last automatic evaluation (prevents re-firing per slot). */
  lastSlotKey: string
  history: HistoryEntry[]
  /** Installed packs: id -> version. Official packs are implicit and not listed here. */
  installed: Record<string, string>
  /** Downloaded market wallpapers: id -> version. */
  installedWallpapers: Record<string, string>
  /** v0.4.5: automatic mood care — listen to user chat messages and switch theme + wallpaper + show a toast. */
  moodCareEnabled: boolean
  /** v0.4.9: boot animation played once when DSH opens. */
  bootAnimation: BootAnimationConfig
  /** Optional override for the market index URL. */
  marketUrl?: string
}

/** Response of GET /api/vyra-theme/state. */
export interface StatePayload {
  ok: true
  state: VyraState
  /** Manifests of installed (non-official) packs. */
  packs: PackManifest[]
  official: PackManifest[]
  /** Every wallpaper the host can serve right now: built-in + downloaded market + user uploads. */
  wallpapers: WallpaperMeta[]
  defaultPack: string
  appVersion: string
}

/** Response of GET /api/vyra-theme/market. */
export interface MarketPayload {
  ok: boolean
  /** Index URL that answered (needed to resolve relative asset URLs such as thumbs). */
  url?: string
  index?: MarketIndex
  fromCache?: boolean
  error?: string
}