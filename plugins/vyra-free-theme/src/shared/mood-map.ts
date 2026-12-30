/**
 * 心情 ↔ 壁纸自动映射。
 *
 * 官方壁纸自带 mood/time/season 标签；用户上传先按文件名推断，再允许手动改标签。
 * 同一场景若已下载动态版，优先选视频。开机动画只接受视频素材。
 */
import type { CareEmotion } from './care.js'
import type { Mood, PackTags, Season, TimeOfDay, VyraState, WallpaperMeta } from './types.js'
import { MOODS, SEASONS, TIMES } from './types.js'
import { hashSeed, mulberry32, periodOf, seasonOf } from './rules.js'
import { DEFAULT_BOOT_ANIMATION_ID } from './state.js'
import type { PaletteSample } from './palette.js'

export interface PickWallpaperOpts {
  preferVideo?: boolean
  preferredId?: string
  exclude?: string[]
  time?: TimeOfDay
  season?: Season
}

/** 情绪关怀 10 种情绪 → 主题心情词，用于在壁纸池里做标签匹配。 */
const CARE_MOODS: Record<CareEmotion, Mood[]> = {
  sad: ['melancholy', 'calm'],
  anxious: ['calm', 'focus'],
  tired: ['warm', 'calm'],
  angry: ['melancholy', 'calm'],
  happy: ['energetic', 'warm'],
  calm: ['calm'],
  lonely: ['warm', 'melancholy'],
  festive: ['festive', 'energetic'],
  focused: ['focus', 'calm'],
  morning: ['energetic', 'calm'],
}

const FILENAME_RULES: Array<{ re: RegExp; mood?: Mood[]; time?: TimeOfDay[]; season?: Season[] }> = [
  { re: /(海边|海|日落|晚霞|sunset|beach|sea)/i, mood: ['warm', 'energetic'], time: ['dusk'] },
  { re: /(雨|rain)/i, mood: ['melancholy', 'calm'], time: ['night'] },
  { re: /(夜|moon|月|星)/i, mood: ['calm', 'melancholy'], time: ['night'] },
  { re: /(樱|花|春|sakura|blossom)/i, mood: ['warm', 'calm'], season: ['spring'], time: ['morning'] },
  { re: /(秋|枫|稻|autumn)/i, mood: ['warm', 'calm'], season: ['autumn'] },
  { re: /(雪|冬|极光|winter|snow)/i, mood: ['calm', 'warm'], season: ['winter'], time: ['night'] },
  { re: /(夏|summer)/i, mood: ['warm', 'energetic'], season: ['summer'] },
  { re: /(竹|专注|书房|library|focus)/i, mood: ['focus', 'calm'] },
  { re: /(节|庆|灯|firework|festive)/i, mood: ['festive', 'energetic'] },
  { re: /(咖啡|暖|灯火|cafe)/i, mood: ['warm', 'calm'], time: ['night'] },
  { re: /(清晨|日出|morning|dawn)/i, mood: ['energetic', 'calm'], time: ['morning'] },
]

/** 同一场景的静图 / 动态视频共用一个 key，上传素材保持自身 id。 */
export function sceneKey(id: string): string {
  if (id.startsWith('upload.')) return id
  return id.replace(/^(wp|market)\./, '').replace(/-video$/, '')
}

/** 把关怀情绪展开成主题心情词。 */
export function moodsForCare(emotion: string): Mood[] {
  return CARE_MOODS[emotion as CareEmotion] ?? ['calm']
}

function uniq<T>(items: T[]): T[] {
  return [...new Set(items)]
}

function emptyTags(): PackTags {
  return { mood: [], time: [], season: [] }
}

/** 给缺少心情标签的壁纸补上文件名 / 标题推断，官方新图与用户上传走同一套对应规则。 */
export function withInferredTags(wp: WallpaperMeta): WallpaperMeta {
  if (wp.tags?.mood?.length) return wp
  const inferred = inferTagsFromFilename(`${wp.name ?? ''} ${wp.file ?? ''} ${wp.id ?? ''}`)
  return { ...wp, tags: mergeTags(wp.tags, inferred) }
}

/** 按文件名 / 标题关键词推断心情、时段、季节标签。 */
export function inferTagsFromFilename(name: string): PackTags {
  const tags = emptyTags()
  const text = String(name ?? '')
  for (const rule of FILENAME_RULES) {
    if (!rule.re.test(text)) continue
    if (rule.mood) tags.mood.push(...rule.mood)
    if (rule.time) tags.time.push(...rule.time)
    if (rule.season) tags.season.push(...rule.season)
  }
  tags.mood = uniq(tags.mood).filter((m): m is Mood => (MOODS as readonly string[]).includes(m)).slice(0, 3)
  tags.time = uniq(tags.time).filter((t): t is TimeOfDay => (TIMES as readonly string[]).includes(t))
  tags.season = uniq(tags.season).filter((s): s is Season => (SEASONS as readonly string[]).includes(s))
  return tags
}

/** 按主色相 / 明度 / 彩度推断心情，给没有文件名线索的上传用。 */
export function moodsFromPalette(sample: Pick<PaletteSample, 'hue' | 'chroma' | 'lightness'> | null | undefined): Mood[] {
  if (!sample) return ['calm']
  const hue = ((sample.hue % 360) + 360) % 360
  const moods: Mood[] = []
  if (sample.lightness < 0.38) moods.push('melancholy')
  if (sample.lightness > 0.62 && sample.chroma > 0.08) moods.push('energetic')
  if (hue >= 20 && hue <= 80) moods.push('warm')
  else if (hue >= 90 && hue <= 160) moods.push('focus', 'calm')
  else if (hue >= 180 && hue <= 260) moods.push('calm')
  else if (hue >= 270 && hue <= 330) moods.push('melancholy')
  else moods.push('festive', 'energetic')
  const out = uniq(moods).slice(0, 3)
  return out.length > 0 ? out : ['calm']
}

/** 合并多组标签并去重，心情最多保留 3 个。 */
export function mergeTags(...parts: Array<Partial<PackTags> | undefined>): PackTags {
  const tags = emptyTags()
  for (const part of parts) {
    if (!part) continue
    if (part.mood) tags.mood.push(...part.mood)
    if (part.time) tags.time.push(...part.time)
    if (part.season) tags.season.push(...part.season)
  }
  tags.mood = uniq(tags.mood).filter((m): m is Mood => (MOODS as readonly string[]).includes(m)).slice(0, 3)
  tags.time = uniq(tags.time).filter((t): t is TimeOfDay => (TIMES as readonly string[]).includes(t))
  tags.season = uniq(tags.season).filter((s): s is Season => (SEASONS as readonly string[]).includes(s))
  if (tags.mood.length === 0) tags.mood = ['calm']
  return tags
}

function videoOfScene(pool: WallpaperMeta[], id: string): WallpaperMeta | undefined {
  const key = sceneKey(id)
  return pool.find(w => w.kind === 'video' && sceneKey(w.id) === key)
}

function scoreWallpaper(wp: WallpaperMeta, moods: Mood[], opts: PickWallpaperOpts): number {
  let score = 0
  let moodHit = false
  for (const mood of moods) {
    if (wp.tags.mood.includes(mood)) {
      score += 4
      moodHit = true
    }
  }
  if (opts.time && wp.tags.time.includes(opts.time)) score += 1
  if (opts.season && wp.tags.season.includes(opts.season)) score += 1
  // 只有心情已经对上时，动态视频才加分，避免雨夜视频盖过真正匹配的静图。
  if (opts.preferVideo !== false && wp.kind === 'video' && moodHit) score += 3
  if (wp.source === 'user' && wp.tags.mood.length > 0) score += 1
  return score
}

/** 在壁纸池里按心情挑选一张，优先同场景视频。 */
export function pickWallpaperForMoods(pool: WallpaperMeta[], moods: Mood[], opts: PickWallpaperOpts = {}): WallpaperMeta | undefined {
  if (!pool.length || !moods.length) return undefined
  const excluded = new Set(opts.exclude ?? [])
  const usable = pool.map(withInferredTags).filter(w => !excluded.has(w.id))
  if (opts.preferredId) {
    const preferred = usable.find(w => w.id === opts.preferredId)
    if (opts.preferVideo !== false) {
      const video = videoOfScene(usable, opts.preferredId)
      if (video) return video
    }
    if (preferred) return preferred
  }
  const matched = usable.filter(wp => moods.some(mood => wp.tags.mood.includes(mood)))
  const rankPool = matched.length > 0 ? matched : usable
  const ranked = rankPool
    .map(wp => ({ wp, score: scoreWallpaper(wp, moods, opts) }))
    .filter(row => row.score > 0)
    .sort((a, b) => b.score - a.score || a.wp.id.localeCompare(b.wp.id))
  if (ranked.length === 0) {
    const videos = rankPool.filter(w => w.kind === 'video')
    return (opts.preferVideo !== false && videos[0]) || rankPool[0]
  }
  const best = ranked[0].score
  const tied = ranked.filter(row => row.score === best).map(row => row.wp)
  if (opts.preferVideo !== false) {
    const videos = tied.filter(w => w.kind === 'video')
    if (videos.length > 0) return videos[0]
  }
  return tied[0]
}

/** 收窄候选场景；收窄后数量不足时保持原候选，避免轮换退化成固定一张。 */
function narrowScenes(items: WallpaperMeta[], keep: (wp: WallpaperMeta) => boolean, min: number): WallpaperMeta[] {
  const hits = items.filter(keep)
  return hits.length >= min ? hits : items
}

/**
 * 在匹配心情的场景之间轮换壁纸：每个场景只占一席（有动态版则用视频），
 * 再按启用的时段 / 季节规则收窄，避开当前场景，并用种子确定性地选出下一张。
 */
export function pickRotatingWallpaper(
  state: Pick<VyraState, 'auto' | 'wallpaperId'>,
  pool: WallpaperMeta[],
  moods: Mood[],
  now: number,
  seed: string,
): WallpaperMeta | undefined {
  const usable = pool.map(withInferredTags)
  const matched = usable.filter(wp => moods.some(mood => wp.tags.mood.includes(mood)))
  const scenes = new Map<string, WallpaperMeta>()
  for (const wp of matched.length > 0 ? matched : usable) {
    const key = sceneKey(wp.id)
    const prev = scenes.get(key)
    if (!prev || (prev.kind !== 'video' && wp.kind === 'video')) scenes.set(key, wp)
  }
  const date = new Date(now)
  const time = periodOf(date)
  const season = seasonOf(date)
  let candidates = [...scenes.values()]

  const triggers = state.auto.triggers
  if (triggers.includes('time')) candidates = narrowScenes(candidates, wp => wp.tags.time.includes(time), 2)
  if (triggers.includes('season')) candidates = narrowScenes(candidates, wp => wp.tags.season.includes(season), 3)

  const current = state.wallpaperId ? sceneKey(state.wallpaperId) : ''
  candidates = narrowScenes(candidates, wp => sceneKey(wp.id) !== current, 1)
  const rand = mulberry32(hashSeed(`wallpaper|${seed}|${candidates.length}`))()
  return candidates[Math.floor(rand * candidates.length)]
}

/** 自动换肤后的壁纸：按用户心情或新主题的心情轮换一张，只在钉住壁纸时生效。 */
export function pickAutoWallpaper(state: VyraState, pool: WallpaperMeta[], packMoods: Mood[] | undefined, now: number): WallpaperMeta | undefined {
  if (!state.wallpaperId || state.wallpaperEnabled === false || state.wallpaperTakeover === false) return undefined
  const moods: Mood[] = state.auto.mood ? [state.auto.mood] : (packMoods?.length ? packMoods : ['calm'])
  return pickRotatingWallpaper(state, pool, moods, now, `${state.lastSlotKey}|${state.active}`)
}

/** 情绪关怀选壁纸：先落到对照场景（能升视频就升），否则按心情标签从本机池里挑。 */
export function pickWallpaperForCare(
  mapping: { emotion: string; wallpaper: string } | null | undefined,
  pool: WallpaperMeta[],
  opts: PickWallpaperOpts = {},
): WallpaperMeta | undefined {
  if (!mapping) return undefined
  return pickWallpaperForMoods(pool, moodsForCare(mapping.emotion), {
    preferVideo: true,
    preferredId: mapping.wallpaper,
    ...opts,
  })
}

/** 开机动画只认视频；静图 id 会迁到同场景视频，否则回落到随包默认视频。 */
export function resolveBootClipId(id: string, pool: WallpaperMeta[]): string {
  const current = pool.find(w => w.id === id)
  if (current?.kind === 'video') return current.id
  if (id) {
    const video = videoOfScene(pool, id)
    if (video) return video.id
  }
  const fallback = pool.find(w => w.id === DEFAULT_BOOT_ANIMATION_ID && w.kind === 'video')
    ?? pool.find(w => w.kind === 'video')
  return fallback?.id ?? ''
}

/** 本机可作为开机动画的视频列表。 */
export function bootVideoWallpapers(pool: WallpaperMeta[]): WallpaperMeta[] {
  return pool.filter(w => w.kind === 'video')
}
