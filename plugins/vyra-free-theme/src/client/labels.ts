/** Human labels for the closed vocabularies (zh / en). */
import { MOODS, SEASONS, TIMES, type AutoTrigger, type Mood, type Season, type ThemeMode, type TimeOfDay } from '../shared/types.js'
import { L } from './lang.js'

export const moodLabel = (m: Mood): string =>
  ({ calm: L('平静', 'Calm'), focus: L('专注', 'Focus'), energetic: L('有活力', 'Energetic'), warm: L('温暖', 'Warm'), melancholy: L('沉静', 'Melancholy'), festive: L('节庆', 'Festive') }[m])

export const timeLabel = (t: TimeOfDay): string =>
  ({ morning: L('清晨', 'Morning'), day: L('白天', 'Day'), dusk: L('黄昏', 'Dusk'), night: L('夜晚', 'Night') }[t])

export const seasonLabel = (s: Season): string =>
  ({ spring: L('春', 'Spring'), summer: L('夏', 'Summer'), autumn: L('秋', 'Autumn'), winter: L('冬', 'Winter') }[s])

export const triggerLabel = (t: AutoTrigger): string =>
  ({ mood: L('跟随心情', 'Follow mood'), time: L('跟随时段', 'Follow time of day'), season: L('跟随季节', 'Follow season'), interval: L('周期轮换', 'Rotate on interval') }[t])

export const modeLabel = (m: ThemeMode): string =>
  ({ system: L('跟随系统', 'System'), light: L('浅色', 'Light'), dark: L('深色', 'Dark') }[m])

export const MOODS_LIST = MOODS
export const TIMES_LIST = TIMES
export const SEASONS_LIST = SEASONS