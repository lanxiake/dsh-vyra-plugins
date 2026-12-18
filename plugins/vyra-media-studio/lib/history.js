/**
 * 为研究和写作收集相关历史：写过的作品、记过的灵感，以及最近的经验。
 *
 * @module dsh-vyra-media-studio/lib/history
 */

import { rankRelated } from './keywords.js'

/** 每次带进提示词的经验条数。 */
const LESSON_LIMIT = 8

/**
 * 收集和主题相关的历史。
 * @param {object} store - `openStore` 返回的 store。
 * @param {string} topic - 当前研究主题。
 * @param {{ excludeWorkId?: string | null, excludeInspirationId?: string | null, limit?: number }} [options]
 * @returns {{ works: object[], inspirations: object[], lessons: Array<{ text: string, kind: string }> }}
 */
export function historyFor(store, topic, { excludeWorkId = null, excludeInspirationId = null, limit = 3 } = {}) {
  const works = store.rows('works').filter((work) => work.id !== excludeWorkId)
  const relatedWorks = rankRelated(topic, works, (work) => `${work.topic} ${work.title}`, { limit })
    .map(({ item, score }) => ({
      id: item.id,
      topic: item.topic,
      title: item.title,
      stage: item.stage,
      summary: item.review?.summary ?? '',
      metrics: item.review?.metrics ?? {},
      score,
    }))

  const ideas = store.rows('inspirations')
    .filter((row) => row.id !== excludeInspirationId && (!excludeWorkId || row.workId !== excludeWorkId))
  const relatedIdeas = rankRelated(topic, ideas, (row) => row.text, { limit })
    .map(({ item, score }) => ({ id: item.id, text: item.text, score }))

  const lessons = store.rows('lessons')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, LESSON_LIMIT)
    .map((row) => ({ text: row.text, kind: row.kind }))

  return { works: relatedWorks, inspirations: relatedIdeas, lessons }
}
