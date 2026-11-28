// TZ 探针：在指定的 `TZ` 下算一遍「今天」与「近 7 天」，把结果打到 stdout。
//
// 只有 `time-range.test.js` 的最后一条用例用它（以及 `resources-page.mjs` 用来钉死
// 页面发出去的那两个数）。**单独一个文件**，是因为它要在**子进程**里跑：`TZ` 必须在
// 进程启动时就定好，同一个进程里改 `process.env.TZ` 对已经建好的 `Intl` 不生效，
// 那样验的是「改之前」的缓存，等于没验。
//
// 输出：最后一行是一段 JSON（前面可能有别的日志，调用方取最后一行）。
import { resolveRange } from '../../lib/live/time-range.js'

const now = new Date('2026-11-27T10:00:00+08:00')
const today = resolveRange('today', { now })
const week = resolveRange('7d', { now })

console.log(JSON.stringify({
  tz: process.env.TZ ?? null,
  today: { start: today.start, end: today.end, startDay: today.startDay, endDay: today.endDay },
  week: { start: week.start, end: week.end, startDay: week.startDay, endDay: week.endDay },
}))
