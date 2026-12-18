/**
 * 把灵感、作品、经验和设置四个服务装在一起，并给复盘页和导航算总览。
 *
 * @module dsh-vyra-media-studio/lib/studio
 */

import { createInspirationService } from './inspirations.js'
import { createLessonService } from './lessons.js'
import { createSettingsService } from './settings.js'
import { createWorkService } from './works.js'

/**
 * 一篇已发布作品的摘要。
 * @param {object} work
 * @returns {{ id: string, title: string, topic: string, publishedAt: string | null, platform: string, metrics: object, summary: string }}
 */
export function briefOf(work) {
  return {
    id: work.id,
    title: work.title || work.topic,
    topic: work.topic,
    publishedAt: work.review?.publishedAt ?? null,
    platform: work.review?.platform ?? '',
    metrics: work.review?.metrics ?? {},
    summary: work.review?.summary ?? '',
  }
}

/**
 * 汇总复盘数据；平均值只算填了这一项的作品，没填不等于 0。
 * @param {object[]} works
 * @returns {{ totals: Record<string, number>, averages: Record<string, number> }}
 */
export function metricStats(works) {
  const totals = {}
  const counted = {}
  for (const work of works) {
    for (const [key, value] of Object.entries(work.review?.metrics ?? {})) {
      totals[key] = (totals[key] ?? 0) + value
      counted[key] = (counted[key] ?? 0) + 1
    }
  }
  const averages = {}
  for (const key of Object.keys(totals)) averages[key] = Math.round(totals[key] / counted[key])
  return { totals, averages }
}

/** 发布时间（没有就用更新时间），用来给已发布作品排序。 */
const publishedKey = (work) => String(work.review?.publishedAt ?? work.updatedAt)

/**
 * 创建工作区。
 * @param {object} store - `openStore` 返回的 store。
 */
export function createStudio(store) {
  const settings = createSettingsService(store)
  const lessons = createLessonService(store)
  const inspirations = createInspirationService(store)
  const works = createWorkService(store, { inspirations })

  /**
   * 导航计数和复盘页统计。
   */
  function overview() {
    const allWorks = store.rows('works')
    const ideas = store.rows('inspirations')
    const published = allWorks
      .filter((work) => work.stage === 'published')
      .sort((a, b) => publishedKey(b).localeCompare(publishedKey(a)))
    const best = published
      .filter((work) => typeof work.review?.metrics?.views === 'number')
      .sort((a, b) => b.review.metrics.views - a.review.metrics.views)
      .slice(0, 3)
    return {
      ok: true,
      counts: {
        inspirations: ideas.length,
        fresh: ideas.filter((row) => !row.workId).length,
        works: allWorks.length,
        researching: allWorks.filter((work) => work.research.status === 'running').length,
        drafting: allWorks.filter((work) => work.stage === 'drafting').length,
        published: published.length,
        lessons: store.rows('lessons').length,
      },
      ...metricStats(published),
      best: best.map(briefOf),
      published: published.map(briefOf),
    }
  }

  return { settings, lessons, inspirations, works, overview }
}
