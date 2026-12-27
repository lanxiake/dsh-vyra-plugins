/**
 * Bundled built-in wallpapers — original artwork produced for Vyra Theme Studio
 * (CC0-1.0, no third-party images). Files live in `assets/wallpapers/`:
 *   <key>.jpg        1600×1000 JPEG, served by the asset route
 *   <key>.mp4        bundle-only default loop video (rain-window-video)
 *   thumbs/<key>.jpg 320×200 JPEG for cards
 *
 * v0.4.8 slimmed the plugin package from ~116 MB to ~9 MB:
 *   · 21 wallpapers ship offline: 20 static background/still images + the
 *     default rain-window-video loop;
 *   · the other 19 large dynamic videos (9 background loops + 10 neon startup
 *     loops) live in the official wallpaper market and are downloaded on click
 *     (`MARKET_WALLPAPERS` with `official: true`, ids `market.<key>-video`).
 * The 4 curated themes each keep one recommended pairing (`theme`).
 */
import type { PackTags, WallpaperMeta } from './types.js'

const CREDIT = 'Vyra 画室 · 原创 AI 绘作'
const LICENSE = 'CC0-1.0'

/** Fresh installs pin this bundled built-in video wallpaper by default. */
export const DEFAULT_WALLPAPER_ID = 'wp.rain-window-video'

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
  // ── 背景壁纸（10 组静态图；动态版按需从官方市场下载） ──
  {
    id: 'wp.rain-window', key: 'rain-window', name: '雨夜窗台', poem: '雨落窗沿，灯火未眠',
    size: 207768,
    tags: { mood: ['calm', 'melancholy'], time: ['night'], season: ['summer', 'autumn'] },
    preview: { top: '#495dad', bottom: '#ad4997' },
  },
  {
    id: 'wp.rain-window-video', key: 'rain-window-video', name: '雨夜窗台 · 动态', poem: '雨声未歇，灯还亮着',
    kind: 'video', duration: 5.1, size: 3267906,
    tags: { mood: ['calm', 'melancholy'], time: ['night'], season: ['summer', 'autumn'] },
    preview: { top: '#495dad', bottom: '#ad4997' },
  },
  {
    id: 'wp.star-whale', key: 'star-whale', name: '星河鲸梦', poem: '云海有鲸，载星而行',
    size: 172312,
    tags: { mood: ['calm', 'warm'], time: ['night', 'morning'], season: ['summer'] },
    preview: { top: '#64b3ef', bottom: '#5b89d9' },
  },
  {
    id: 'wp.aurora-cabin', key: 'aurora-cabin', name: '极光木屋', poem: '极光为幕，雪夜有灯',
    size: 243787,
    tags: { mood: ['calm', 'warm'], time: ['night'], season: ['winter'] },
    preview: { top: '#0947ad', bottom: '#376ead' },
  },
  {
    id: 'wp.seaside-train', key: 'seaside-train', name: '海边列车', poem: '晚风与海，载一程霞光',
    theme: 'official.cinnabar', size: 276544,
    tags: { mood: ['warm', 'energetic'], time: ['dusk'], season: ['summer', 'autumn'] },
    preview: { top: '#fe8b6b', bottom: '#4c7cb5' },
  },
  {
    id: 'wp.sakura-stream', key: 'sakura-stream', name: '樱溪春晓', poem: '一溪春水，两岸樱雪',
    size: 216644,
    tags: { mood: ['warm', 'calm'], time: ['morning', 'day'], season: ['spring'] },
    preview: { top: '#6bfe6b', bottom: '#6bfe73' },
  },
  {
    id: 'wp.moonlit-rooftop', key: 'moonlit-rooftop', name: '月夜天台', poem: '人间灯火，头顶明月',
    theme: 'official.lavender', size: 155466,
    tags: { mood: ['calm', 'melancholy'], time: ['night'], season: ['summer', 'autumn'] },
    preview: { top: '#1626ad', bottom: '#1229ad' },
  },
  {
    id: 'wp.ink-bamboo', key: 'ink-bamboo', name: '墨竹云门', poem: '竹影扫阶，云深不知处',
    size: 228881,
    tags: { mood: ['focus', 'calm'], time: ['morning', 'day'], season: ['spring', 'summer'] },
    preview: { top: '#49ad6e', bottom: '#61c051' },
  },
  {
    id: 'wp.deepsea-library', key: 'deepsea-library', name: '深海书房', poem: '深蓝之下，一灯如豆',
    theme: 'official.ripple', size: 266025,
    tags: { mood: ['focus', 'calm'], time: ['day', 'night'], season: ['summer'] },
    preview: { top: '#0172b7', bottom: '#015ead' },
  },
  {
    id: 'wp.autumn-glasshouse', key: 'autumn-glasshouse', name: '秋日暖房', poem: '霜叶满窗，暖灯一盏',
    theme: 'official.amber', size: 280477,
    tags: { mood: ['warm', 'calm'], time: ['day', 'dusk'], season: ['autumn'] },
    preview: { top: '#be834d', bottom: '#ad632c' },
  },
  {
    id: 'wp.cyber-rain-cafe', key: 'cyber-rain-cafe', name: '雨夜咖啡屋', poem: '雨声作伴，灯火可亲',
    size: 351630,
    tags: { mood: ['warm', 'calm'], time: ['night'], season: ['autumn', 'winter'] },
    preview: { top: '#1b6dad', bottom: '#2c6fad' },
  },

  // ── 霓虹开机系列（10 组纯黑底线稿点亮上色终帧；动态版按需从官方市场下载） ──
  {
    id: 'wp.whale-girl', key: 'whale-girl', name: '鲸尾少女', poem: '霓虹初醒，鲸尾摇曳',
    size: 251840,
    tags: { mood: ['energetic', 'calm'], time: ['night'], season: ['winter'] },
    preview: { top: '#5a79d6', bottom: '#0e30ad' },
  },
  {
    id: 'wp.star-whale-neon', key: 'star-whale-neon', name: '星河巨鲸', poem: '星河之上，巨鲸睁眼',
    size: 224179,
    tags: { mood: ['energetic', 'calm'], time: ['night'], season: ['winter'] },
    preview: { top: '#5b8ee8', bottom: '#1f46ad' },
  },
  {
    id: 'wp.mecha-koi', key: 'mecha-koi', name: '机械锦鲤', poem: '鳞光电路，好运开场',
    size: 267309,
    tags: { mood: ['energetic', 'festive'], time: ['night'], season: ['spring'] },
    preview: { top: '#77ad49', bottom: '#49ad49' },
  },
  {
    id: 'wp.cyber-swordgirl', key: 'cyber-swordgirl', name: '赛博剑客', poem: '剑气青蓝，夜雨无声',
    size: 190118,
    tags: { mood: ['energetic', 'focus'], time: ['night'], season: ['winter'] },
    preview: { top: '#4981ad', bottom: '#3a8dad' },
  },
  {
    id: 'wp.astral-phoenix', key: 'astral-phoenix', name: '星火凤凰', poem: '星火燃翼，涅槃而生',
    size: 249685,
    tags: { mood: ['energetic', 'festive'], time: ['night'], season: ['summer'] },
    preview: { top: '#43c1bb', bottom: '#4db867' },
  },
  {
    id: 'wp.astro-cat', key: 'astro-cat', name: '宇航猫', poem: '戴好星环，去摘星星',
    size: 181258,
    tags: { mood: ['warm', 'energetic'], time: ['night'], season: ['autumn'] },
    preview: { top: '#dbb55c', bottom: '#d57659' },
  },
  {
    id: 'wp.sky-train', key: 'sky-train', name: '星际列车', poem: '沿星轨驶来，载一程银河',
    size: 326216,
    tags: { mood: ['energetic', 'calm'], time: ['night'], season: ['winter'] },
    preview: { top: '#2345ad', bottom: '#49a8ad' },
  },
  {
    id: 'wp.cyber-samurai', key: 'cyber-samurai', name: '机械武士', poem: '刀映霓虹，狐面无声',
    size: 284504,
    tags: { mood: ['focus', 'energetic'], time: ['night'], season: ['autumn'] },
    preview: { top: '#49ad8a', bottom: '#49ad79' },
  },
  {
    id: 'wp.jellyfish-girl', key: 'jellyfish-girl', name: '水母少女', poem: '微光如水，浮游星海',
    size: 255955,
    tags: { mood: ['calm', 'warm'], time: ['night'], season: ['summer'] },
    preview: { top: '#68aef7', bottom: '#3158ad' },
  },
  {
    id: 'wp.starlight-gate', key: 'starlight-gate', name: '东方星门', poem: '星门洞开，巨鲸游出',
    size: 399380,
    tags: { mood: ['festive', 'energetic'], time: ['night'], season: ['winter'] },
    preview: { top: '#49a3ad', bottom: '#2784ad' },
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