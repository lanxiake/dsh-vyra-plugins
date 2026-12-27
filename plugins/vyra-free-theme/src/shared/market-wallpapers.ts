/**
 * Market-only wallpaper catalog (not bundled with the plugin; published in
 * docs/vyra-theme-market and downloaded on click). Build-time data: imported
 * by scripts/build-market.mjs only, so it never enters lib/client.js.
 *
 * Two groups live here:
 *   · 9 legacy market wallpapers (custom themes / uploads);
 *   · 19 official aurora-dream dynamic videos (`official: true`) pulled out of
 *     the package in v0.4.8 so the plugin tarball stays around 9 MB instead of
 *     ~116 MB. The 20 static images + default rain-window-video still ship
 *     inside the plugin and stay available offline.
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
  theme?: string
  official?: boolean
  kind: 'image' | 'video'
  tags: PackTags
  preview: { top: string; bottom: string }
  thumbKey?: string
  duration?: number
}

const CREDIT = 'Vyra 画室 · 原创 AI 绘作'
const LICENSE = 'CC0-1.0'

const SEEDS: Seed[] = [
  // ── 旧版市场壁纸（7 图 + 2 段 12s 视频） ──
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

  // ── aurora-dream 官方动态壁纸（19 段，点击下载；静态图与默认雨夜窗台动态随包内置） ──
  {
    id: 'market.star-whale-video', key: 'star-whale-video', name: '星河鲸梦 · 动态', poem: '星河之上，巨鲸游过', official: true, kind: 'video', duration: 5.1,
    tags: { mood: ['calm', 'warm'], time: ['night', 'morning'], season: ['summer'] },
    preview: { top: '#64b3ef', bottom: '#5b89d9' },
  },
  {
    id: 'market.aurora-cabin-video', key: 'aurora-cabin-video', name: '极光木屋 · 动态', poem: '极光流转，暖灯长明', official: true, kind: 'video', duration: 5.1,
    tags: { mood: ['calm', 'warm'], time: ['night'], season: ['winter'] },
    preview: { top: '#0947ad', bottom: '#376ead' },
  },
  {
    id: 'market.seaside-train-video', key: 'seaside-train-video', name: '海边列车 · 动态', poem: '海风轻拂，晚霞正好', official: true, kind: 'video', duration: 5.1,
    tags: { mood: ['warm', 'energetic'], time: ['dusk'], season: ['summer', 'autumn'] },
    preview: { top: '#fe8b6b', bottom: '#4c7cb5' },
  },
  {
    id: 'market.sakura-stream-video', key: 'sakura-stream-video', name: '樱溪春晓 · 动态', poem: '落花逐水，春意缓缓', official: true, kind: 'video', duration: 5.1,
    tags: { mood: ['warm', 'calm'], time: ['morning', 'day'], season: ['spring'] },
    preview: { top: '#6bfe6b', bottom: '#6bfe73' },
  },
  {
    id: 'market.moonlit-rooftop-video', key: 'moonlit-rooftop-video', name: '月夜天台 · 动态', poem: '月色如水，晚风作伴', official: true, kind: 'video', duration: 5.1,
    tags: { mood: ['calm', 'melancholy'], time: ['night'], season: ['summer', 'autumn'] },
    preview: { top: '#1626ad', bottom: '#1229ad' },
  },
  {
    id: 'market.ink-bamboo-video', key: 'ink-bamboo-video', name: '墨竹云门 · 动态', poem: '云穿月洞，竹影轻摇', official: true, kind: 'video', duration: 5.1,
    tags: { mood: ['focus', 'calm'], time: ['morning', 'day'], season: ['spring', 'summer'] },
    preview: { top: '#49ad6e', bottom: '#61c051' },
  },
  {
    id: 'market.deepsea-library-video', key: 'deepsea-library-video', name: '深海书房 · 动态', poem: '水母浮游，书页生光', official: true, kind: 'video', duration: 5.1,
    tags: { mood: ['focus', 'calm'], time: ['day', 'night'], season: ['summer'] },
    preview: { top: '#0172b7', bottom: '#015ead' },
  },
  {
    id: 'market.autumn-glasshouse-video', key: 'autumn-glasshouse-video', name: '秋日暖房 · 动态', poem: '秋光落在旧书页上', official: true, kind: 'video', duration: 5.1,
    tags: { mood: ['warm', 'calm'], time: ['day', 'dusk'], season: ['autumn'] },
    preview: { top: '#be834d', bottom: '#ad632c' },
  },
  {
    id: 'market.cyber-rain-cafe-video', key: 'cyber-rain-cafe-video', name: '雨夜咖啡屋 · 动态', poem: '霓虹映雨，咖啡正暖', official: true, kind: 'video', duration: 5.1,
    tags: { mood: ['warm', 'calm'], time: ['night'], season: ['autumn', 'winter'] },
    preview: { top: '#1b6dad', bottom: '#2c6fad' },
  },
  {
    id: 'market.whale-girl-video', key: 'whale-girl-video', name: '鲸尾少女 · 动态', poem: '星光点亮，睁眼苏醒', official: true, kind: 'video', duration: 6.6,
    tags: { mood: ['energetic', 'calm'], time: ['night'], season: ['winter'] },
    preview: { top: '#5a79d6', bottom: '#0e30ad' },
  },
  {
    id: 'market.star-whale-neon-video', key: 'star-whale-neon-video', name: '星河巨鲸 · 动态', poem: '星云旋转，巨鲸苏醒', official: true, kind: 'video', duration: 6.6,
    tags: { mood: ['energetic', 'calm'], time: ['night'], season: ['winter'] },
    preview: { top: '#5b8ee8', bottom: '#1f46ad' },
  },
  {
    id: 'market.mecha-koi-video', key: 'mecha-koi-video', name: '机械锦鲤 · 动态', poem: '电路鳞片，环绕游动', official: true, kind: 'video', duration: 6.6,
    tags: { mood: ['energetic', 'festive'], time: ['night'], season: ['spring'] },
    preview: { top: '#77ad49', bottom: '#49ad49' },
  },
  {
    id: 'market.cyber-swordgirl-video', key: 'cyber-swordgirl-video', name: '赛博剑客 · 动态', poem: '长剑燃光，一斩夜色', official: true, kind: 'video', duration: 6.6,
    tags: { mood: ['energetic', 'focus'], time: ['night'], season: ['winter'] },
    preview: { top: '#4981ad', bottom: '#3a8dad' },
  },
  {
    id: 'market.astral-phoenix-video', key: 'astral-phoenix-video', name: '星火凤凰 · 动态', poem: '展开双翼，星尘漫天', official: true, kind: 'video', duration: 6.6,
    tags: { mood: ['energetic', 'festive'], time: ['night'], season: ['summer'] },
    preview: { top: '#43c1bb', bottom: '#4db867' },
  },
  {
    id: 'market.astro-cat-video', key: 'astro-cat-video', name: '宇航猫 · 动态', poem: '星环旋转，白猫睁眼', official: true, kind: 'video', duration: 6.6,
    tags: { mood: ['warm', 'energetic'], time: ['night'], season: ['autumn'] },
    preview: { top: '#dbb55c', bottom: '#d57659' },
  },
  {
    id: 'market.sky-train-video', key: 'sky-train-video', name: '星际列车 · 动态', poem: '车灯亮起，星轨延伸', official: true, kind: 'video', duration: 6.6,
    tags: { mood: ['energetic', 'calm'], time: ['night'], season: ['winter'] },
    preview: { top: '#2345ad', bottom: '#49a8ad' },
  },
  {
    id: 'market.cyber-samurai-video', key: 'cyber-samurai-video', name: '机械武士 · 动态', poem: '太刀出鞘，青芒乍现', official: true, kind: 'video', duration: 6.6,
    tags: { mood: ['focus', 'energetic'], time: ['night'], season: ['autumn'] },
    preview: { top: '#49ad8a', bottom: '#49ad79' },
  },
  {
    id: 'market.jellyfish-girl-video', key: 'jellyfish-girl-video', name: '水母少女 · 动态', poem: '荧光流动，少女睁眼', official: true, kind: 'video', duration: 6.6,
    tags: { mood: ['calm', 'warm'], time: ['night'], season: ['summer'] },
    preview: { top: '#68aef7', bottom: '#3158ad' },
  },
  {
    id: 'market.starlight-gate-video', key: 'starlight-gate-video', name: '东方星门 · 动态', poem: '银河漩涡，星门缓缓打开', official: true, kind: 'video', duration: 6.6,
    tags: { mood: ['festive', 'energetic'], time: ['night'], season: ['winter'] },
    preview: { top: '#49a3ad', bottom: '#2784ad' },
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
    ...(s.theme ? { theme: s.theme } : {}),
    ...(s.official ? { official: true } : {}),
    credit: CREDIT,
    license: LICENSE,
    preview: s.preview,
    ...(s.duration ? { duration: s.duration } : {}),
  }
})