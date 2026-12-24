/**
 * Market-only wallpaper catalog (not bundled with the plugin; published in
 * docs/vyra-theme-market and downloaded on demand). Build-time data: imported
 * by scripts/build-market.mjs only, so it never enters lib/client.js.
 */
import type { PackTags, WallpaperMeta } from './types.js'

export interface MarketWallpaperSeed extends WallpaperMeta {
  source: 'market'
  /** Relative URL inside the market folder (index.json is the root). */
  url: string
  /** Relative thumbnail URL. */
  thumbUrl?: string
  credit?: string
}

interface Seed {
  id: string
  key: string
  name: string
  poem: string
  theme: string
  kind: 'image' | 'video'
  tags: PackTags
  preview: { top: string; bottom: string }
  thumbKey?: string
  duration?: number
}

const CREDIT = 'Vyra 画室 · 原创 AI 绘作'
const LICENSE = 'CC0-1.0'

const SEEDS: Seed[] = [
  {
    id: 'market.petal', key: 'petal', name: '桃夭春色', poem: '灼灼其华', theme: 'official.petal', kind: 'image',
    tags: { mood: ['warm', 'energetic'], time: ['morning'], season: ['spring'] },
    preview: { top: '#f6dfe2', bottom: '#fbf0ee' },
  },
  {
    id: 'market.stone', key: 'stone', name: '赭石秋山', poem: '秋山敛余照', theme: 'official.stone', kind: 'image',
    tags: { mood: ['melancholy', 'warm'], time: ['dusk', 'day'], season: ['autumn'] },
    preview: { top: '#e4cdb8', bottom: '#f3e9dd' },
  },
  {
    id: 'market.lapis', key: 'lapis', name: '碧海星夜', poem: '碧海青天夜夜心', theme: 'official.lapis', kind: 'image',
    tags: { mood: ['calm', 'melancholy'], time: ['night'], season: ['winter'] },
    preview: { top: '#6f8cad', bottom: '#233b58' },
  },
  {
    id: 'market.tangerine', key: 'tangerine', name: '橙黄橘绿', poem: '最是橙黄橘绿时', theme: 'official.tangerine', kind: 'image',
    tags: { mood: ['energetic', 'warm'], time: ['day'], season: ['autumn'] },
    preview: { top: '#f1c58a', bottom: '#f8e7c8' },
  },
  {
    id: 'market.silverrose', key: 'silverrose', name: '银红月夜', poem: '银烛秋光冷画屏', theme: 'official.silverrose', kind: 'image',
    tags: { mood: ['melancholy', 'festive'], time: ['night'], season: ['winter'] },
    preview: { top: '#d9cdd6', bottom: '#f2ecef' },
  },
  {
    id: 'market.dawn', key: 'dawn', name: '粉霞晓雾', poem: '晓看红湿处', theme: 'official.dawn', kind: 'image',
    tags: { mood: ['warm', 'energetic'], time: ['morning'], season: ['spring'] },
    preview: { top: '#f0d2d8', bottom: '#f8eef0' },
  },
  {
    id: 'market.osmanthus', key: 'osmanthus', name: '金桂月影', poem: '暗淡轻黄体性柔', theme: 'official.osmanthus', kind: 'image',
    tags: { mood: ['warm', 'calm'], time: ['day', 'dusk'], season: ['autumn'] },
    preview: { top: '#e9e0bf', bottom: '#f7f3e6' },
  },
  {
    id: 'market.afterglow-loop', key: 'afterglow-loop', name: '落霞流光', poem: '落霞与孤鹜齐飞', theme: 'official.aurora', kind: 'video',
    tags: { mood: ['warm', 'energetic'], time: ['dusk'], season: ['summer', 'autumn'] },
    preview: { top: '#e6a892', bottom: '#f5e0d5' }, thumbKey: 'afterglow', duration: 12,
  },
  {
    id: 'market.lapis-loop', key: 'lapis-loop', name: '星河潮汐', poem: '碧海青天夜夜心', theme: 'official.lapis', kind: 'video',
    tags: { mood: ['calm', 'melancholy'], time: ['night'], season: ['winter'] },
    preview: { top: '#6f8cad', bottom: '#233b58' }, thumbKey: 'lapis', duration: 12,
  },
]

export const MARKET_WALLPAPERS: MarketWallpaperSeed[] = SEEDS.map(s => {
  const ext = s.kind === 'video' ? 'mp4' : 'jpg'
  return {
    id: s.id,
    name: s.name,
    poem: s.poem,
    kind: s.kind,
    source: 'market',
    version: '1.0.0',
    file: `${s.key}.${ext}`,
    url: `wallpapers/${s.key}.${ext}`,
    thumb: s.thumbKey ? `thumbs/${s.thumbKey}.jpg` : `thumbs/${s.key}.jpg`,
    thumbUrl: `wallpapers/thumbs/${s.thumbKey ?? s.key}.jpg`,
    tags: s.tags,
    theme: s.theme,
    credit: CREDIT,
    license: LICENSE,
    preview: s.preview,
    ...(s.duration ? { duration: s.duration } : {}),
  }
})