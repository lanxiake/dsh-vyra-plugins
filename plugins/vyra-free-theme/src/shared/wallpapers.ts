/**
 * Built-in wallpapers — original artwork produced for Vyra Theme Studio
 * (CC0-1.0, no third-party images). Files live in `assets/wallpapers/`:
 *   <key>.jpg        1600×1000 JPEG, served by the asset route
 *   <key>.mp4        5s seamless loop video wallpaper (H.264, 1280×800)
 *   thumbs/<key>.jpg 320×200 JPEG for cards
 * The 4 curated themes each keep one recommended pairing (`theme`); the other
 * images and the default video `wp.flow` are standalone.
 */
import type { PackTags, WallpaperMeta } from './types.js'

const CREDIT = 'Vyra 画室 · 原创 AI 绘作'
const LICENSE = 'CC0-1.0'

/** Fresh installs pin this built-in 5s video wallpaper by default. */
export const DEFAULT_WALLPAPER_ID = 'wp.flow'

interface Seed {
  id: string
  key: string
  name: string
  poem: string
  kind?: 'image' | 'video'
  duration?: number
  size?: number
  /** Recommended pairing with a curated theme; standalone wallpapers leave this empty. */
  theme?: string
  tags: PackTags
  preview: { top: string; bottom: string }
}

const SEEDS: Seed[] = [
  {
    id: 'wp.flow', key: 'flow', name: '茶山少女', poem: '茶烟轻扬，岁月生香',
    kind: 'video', duration: 5, size: 415208,
    tags: { mood: ['calm', 'warm'], time: ['morning', 'day'], season: ['spring', 'summer'] },
    preview: { top: '#f5e6d8', bottom: '#e8efe4' },
  },
  {
    id: 'wp.mist', key: 'mist', name: '远山黛', poem: '山色有无中',
    tags: { mood: ['calm', 'focus'], time: ['morning', 'night'], season: ['winter'] },
    preview: { top: '#dfe8f0', bottom: '#f4f6f8' },
  },
  {
    id: 'wp.cinnabar', key: 'cinnabar', name: '江花日出', poem: '日出江花红胜火', theme: 'official.cinnabar',
    tags: { mood: ['energetic', 'festive'], time: ['morning', 'dusk'], season: ['winter'] },
    preview: { top: '#f2c9b6', bottom: '#f9e6d8' },
  },
  {
    id: 'wp.ripple', key: 'ripple', name: '天青烟雨', poem: '雨过天青云破处', theme: 'official.ripple',
    tags: { mood: ['calm', 'focus'], time: ['morning', 'day'], season: ['summer'] },
    preview: { top: '#cfe4ec', bottom: '#e9f2f4' },
  },
  {
    id: 'wp.sage', key: 'sage', name: '竹影清风', poem: '绿竹猗猗',
    tags: { mood: ['focus', 'calm'], time: ['day'], season: ['spring', 'summer'] },
    preview: { top: '#dbe6d2', bottom: '#f0f4ea' },
  },
  {
    id: 'wp.amber', key: 'amber', name: '琥珀光阴', poem: '玉碗盛来琥珀光', theme: 'official.amber',
    tags: { mood: ['warm'], time: ['dusk', 'night'], season: ['autumn'] },
    preview: { top: '#e7bf8f', bottom: '#f6e6cf' },
  },
  {
    id: 'wp.afterglow', key: 'afterglow', name: '落霞孤鹜', poem: '落霞与孤鹜齐飞',
    tags: { mood: ['warm', 'energetic'], time: ['dusk'], season: ['summer', 'autumn'] },
    preview: { top: '#e6a892', bottom: '#f5e0d5' },
  },
  {
    id: 'wp.lavender', key: 'lavender', name: '青莲月雾', poem: '清水出芙蓉', theme: 'official.lavender',
    tags: { mood: ['calm', 'melancholy'], time: ['night'], season: ['summer'] },
    preview: { top: '#d9d0e6', bottom: '#efe9f3' },
  },
  {
    id: 'wp.mint', key: 'mint', name: '草色烟光', poem: '草色遥看近却无',
    tags: { mood: ['focus', 'energetic'], time: ['morning'], season: ['spring', 'summer'] },
    preview: { top: '#dbe7d7', bottom: '#f0f5ed' },
  },
  // ── 治愈系画作（v0.4.3 新增 6 张，不绑定固定主题，壁纸页 / 快捷切换 / vft 均可直接选） ──
  {
    id: 'wp.tea', key: 'tea', name: '云栖茶山', poem: '一山云雾一山茶',
    tags: { mood: ['calm', 'focus'], time: ['morning'], season: ['spring', 'summer'] },
    preview: { top: '#dcebe4', bottom: '#f0f6f1' },
  },
  {
    id: 'wp.lighthouse', key: 'lighthouse', name: '海风灯塔', poem: '向海借一盏灯',
    tags: { mood: ['warm', 'energetic'], time: ['dusk'], season: ['summer'] },
    preview: { top: '#f1c7c0', bottom: '#fbeadf' },
  },
  {
    id: 'wp.sakura', key: 'sakura', name: '春溪樱雪', poem: '落花逐水到桥西',
    tags: { mood: ['warm', 'calm'], time: ['morning', 'day'], season: ['spring'] },
    preview: { top: '#f2d3dc', bottom: '#eff3ee' },
  },
  {
    id: 'wp.firefly', key: 'firefly', name: '星野萤火', poem: '一湖星子入梦来',
    tags: { mood: ['calm', 'melancholy'], time: ['night'], season: ['summer'] },
    preview: { top: '#3d4a78', bottom: '#9aa8ce' },
  },
  {
    id: 'wp.harvest', key: 'harvest', name: '秋日稻浪', poem: '稻花香里说丰年',
    tags: { mood: ['warm', 'calm'], time: ['day', 'dusk'], season: ['autumn'] },
    preview: { top: '#f0cf95', bottom: '#f8ecd0' },
  },
  {
    id: 'wp.snowlamp', key: 'snowlamp', name: '雪屋暖灯', poem: '晚来天欲雪',
    tags: { mood: ['warm', 'calm'], time: ['dusk', 'night'], season: ['winter'] },
    preview: { top: '#c9d9ec', bottom: '#eef2f8' },
  },
]

export const BUILTIN_WALLPAPERS: WallpaperMeta[] = SEEDS.map(s => {
  const kind = s.kind ?? 'image'
  return {
    id: s.id,
    name: s.name,
    poem: s.poem,
    kind,
    source: 'builtin',
    version: '1.0.0',
    file: `${s.key}.${kind === 'video' ? 'mp4' : 'jpg'}`,
    thumb: `thumbs/${s.key}.jpg`,
    tags: s.tags,
    ...(s.theme ? { theme: s.theme } : {}),
    ...(s.duration ? { duration: s.duration } : {}),
    ...(s.size ? { size: s.size } : {}),
    credit: CREDIT,
    license: LICENSE,
    preview: s.preview,
  }
})

export const BUILTIN_WALLPAPER_IDS: string[] = BUILTIN_WALLPAPERS.map(w => w.id)

export function builtinWallpaper(id: string): WallpaperMeta | undefined {
  return BUILTIN_WALLPAPERS.find(w => w.id === id)
}

/** Wallpaper that belongs to a theme: explicit `defaultWallpaper` wins, else the first item paired by `theme`. */
export function wallpaperForTheme(themeId: string, pool: WallpaperMeta[]): WallpaperMeta | undefined {
  return pool.find(w => w.theme === themeId)
}

/** Wallpaper id prefix → source folder on disk / in package assets. */
export type WallpaperFolder = 'builtin' | 'market' | 'user'

export function wallpaperSourceOf(id: string): WallpaperFolder | null {
  if (id.startsWith('wp.')) return 'builtin'
  if (id.startsWith('market.')) return 'market'
  if (id.startsWith('upload.')) return 'user'
  return null
}