// 时间与尺寸的显示格式。**只此一份**：会话列表的「12:05 / 昨天 / 3月4日」与消息流里的
// 「12:05」必须同一套口径，各页各写一份就会出现两种「昨天」。
//
// 时区：**Asia/Shanghai**，与 `lib/live/stats.js` 的 `TIME_ZONE` 一致。
// 页面里不读浏览器本地时区——统计按上海算，显示也必须按上海算，否则「晚上 8 点最热闹」
// 的图与消息流里的时间是两套表。
import { TIME_ZONE, dayKey, hourOf } from '../../lib/live/stats.js'

/** 某一瞬间在 Asia/Shanghai 的 `{ 月, 日, 时, 分 }`（分钟补齐两位）。 */
function shanghaiParts(seconds) {
  const map = Object.create(null)
  for (const part of SHANGHAI_FORMATTER.formatToParts(new Date(seconds * 1000))) {
    map[part.type] = part.value
  }
  return { month: Number(map.month), day: Number(map.day), hour: Number(map.hour), minute: map.minute }
}

// `hourCycle: 'h23'`：午夜是 `00` 而不是 `24`（与 stats.js 同一理由）。
const SHANGHAI_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE,
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
  minute: '2-digit',
})

/** `'HH:mm'`（Asia/Shanghai）。消息流里每条的左侧时间用它。 */
export function clockOf(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return ''
  const { hour, minute } = shanghaiParts(seconds)
  return `${String(hour).padStart(2, '0')}:${minute}`
}

/** `'M月D日'`（Asia/Shanghai）。 */
export function dateOf(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return ''
  const { month, day } = shanghaiParts(seconds)
  return `${month}月${day}日`
}

/**
 * 消息流里的日期分隔线文案：今天 / 昨天 / `3月4日` / `2025年3月4日`（跨年才带年）。
 *
 * @param {number} seconds 那一条消息的 ts
 * @param {number} now 今天那一刻的 ts（由调用方给，测试里可钉死）
 */
export function dayLabel(seconds, now = Date.now() / 1000) {
  const day = dayKey(seconds)
  const today = dayKey(now)
  // 「昨天」不能用 `today - 86400` 推：按日历日减才不会被夏令时/闰秒带偏。
  const yesterday = dayKey(now - 86_400)
  if (day === today) return '今天'
  if (day === yesterday) return '昨天'
  const year = Number(day.slice(0, 4))
  const nowYear = Number(today.slice(0, 4))
  return year === nowYear ? dateOf(seconds) : `${year}年${dateOf(seconds)}`
}

/**
 * 会话列表右侧的时间：今天显示 `12:05`，昨天 `昨天`，今年 `3月4日`，更早 `2025/3/4`。
 * 微信自己的会话列表就是这个口径。
 */
export function sessionTimeLabel(seconds, now = Date.now() / 1000) {
  if (!Number.isFinite(seconds) || seconds <= 0) return ''
  const day = dayKey(seconds)
  if (day === dayKey(now)) return clockOf(seconds)
  if (day === dayKey(now - 86_400)) return '昨天'
  const year = Number(day.slice(0, 4))
  if (year === Number(dayKey(now).slice(0, 4))) return dateOf(seconds)
  return `${year}/${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`
}

/** 小时 0–23 → 「上午 / 下午 …」不必要；这里只给「几点了」用到的整数。 */
export { hourOf }

/** 列表里的单行预览：压掉换行、超长截断（结尾用省略号）。 */
export function previewOf(text, max = 40) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return flat
  return `${flat.slice(0, max)}…`
}

/** 字节数 → `12.3 MB` / `812 KB`（图片 md5 旁边的占位用不上，但视频长度会用到）。 */
export function bytesLabel(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`
}
