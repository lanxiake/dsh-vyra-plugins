/**
 * 从 v2（八步闭环）迁到 v3（轻量中枢）的一次性数据迁移。
 *
 * 只读旧表，不删不改；每条新记录都带 `legacyRef`，所以中途失败后重跑不会重复。
 * 迁完才打上 `settings.migratedAt`，之后启动直接跳过；迁不了的旧记录会列进
 * `skipped` 返回给启动日志，不悄悄丢掉。
 *
 * @module dsh-vyra-media-studio/lib/migrate-v3
 */

import { cleanText } from './outcome.js'

/** 旧工单状态到新作品阶段的映射。 */
const DRAFT_STAGE = { idea: 'idea', outline: 'idea', draft: 'drafting', ready: 'drafting', published: 'published' }

/** 旧灵感超过新上限时截断到这里。 */
const MAX_INSPIRATION = 2000

/** 经验字数范围，和新经验服务保持一致。 */
const MAX_LESSON = 200
const MIN_LESSON = 4

/** 已经迁过的 `legacyRef` → 新记录 id。 */
function migratedRefs(store, table, prefix) {
  const map = new Map()
  for (const row of store.rows(table)) {
    if (typeof row.legacyRef === 'string' && row.legacyRef.startsWith(prefix)) {
      map.set(row.legacyRef.slice(prefix.length), row.id)
    }
  }
  return map
}

/** 旧工单的正文：没有正文就用大纲拼一段。 */
function bodyOfDraft(draft) {
  if (draft.body) return draft.body
  const outline = (draft.outline ?? []).map((section) => section?.text || section?.hint).filter(Boolean)
  return outline.join('\n\n')
}

/**
 * 执行迁移。
 * @param {object} store - `openStore` 返回的 store。
 * @param {object} studio - `createStudio` 返回的工作区。
 * @returns {Promise<object>} 每类迁了几条；已迁过时返回 `{ ok: true, skipped: true }`；
 *   有迁不了的旧记录时另带 `skipped: string[]`。
 */
export async function migrateLegacy(store, studio) {
  if (studio.settings.get().migratedAt) return { ok: true, skipped: true }
  const counts = { inspirations: 0, works: 0, reviews: 0, lessons: 0 }
  const notes = []
  const accountName = new Map(store.rows('accounts').map((account) => [account.id, account.name]))

  const inspirationOfIdea = migratedRefs(store, 'inspirations', 'idea:')
  for (const idea of store.rows('ideas')) {
    if (inspirationOfIdea.has(idea.id)) continue
    const head = cleanText(idea.problem, MAX_INSPIRATION)
      || cleanText(idea.audience, MAX_INSPIRATION)
      || cleanText(idea.notes, MAX_INSPIRATION)
      || '旧选题'
    const angle = cleanText(idea.angle, 200)
    const added = await studio.inspirations.add({
      text: cleanText(`${head}${angle ? `（${angle}）` : ''}`, MAX_INSPIRATION),
      tags: [accountName.get(idea.accountId), '旧选题'],
      legacyRef: `idea:${idea.id}`,
    })
    if (added.ok) {
      inspirationOfIdea.set(idea.id, added.item.id)
      counts.inspirations += 1
    } else {
      notes.push(`旧选题 ${idea.id} 没迁成：${added.errors.join('；')}`)
    }
  }

  const workOfDraft = migratedRefs(store, 'works', 'draft:')
  for (const draft of store.rows('drafts')) {
    const existingId = workOfDraft.get(draft.id)
    if (existingId) {
      // 上次可能在建好作品、写入正文之前被打断；空着的正文和阶段在这里补齐。
      const existing = studio.works.get(existingId)
      const body = bodyOfDraft(draft)
      const stage = DRAFT_STAGE[draft.status] ?? 'idea'
      if (existing && !existing.body && existing.stage === 'idea' && (body || stage !== 'idea')) {
        const repaired = await studio.works.update(existingId, { body, stage })
        if (!repaired.ok) notes.push(`旧工单 ${draft.id} 补写没成：${repaired.errors.join('；')}`)
      }
      continue
    }
    const idea = store.get('ideas', draft.ideaId)
    const topic = cleanText(idea?.problem, MAX_INSPIRATION) || cleanText(draft.title, MAX_INSPIRATION) || '旧工单'
    const created = await studio.works.create({
      topic,
      title: draft.title,
      inspirationId: inspirationOfIdea.get(draft.ideaId) ?? null,
      legacyRef: `draft:${draft.id}`,
    })
    if (!created.ok) {
      notes.push(`旧工单 ${draft.id} 没迁成：${created.errors.join('；')}`)
      continue
    }
    const updated = await studio.works.update(created.item.id, {
      body: bodyOfDraft(draft),
      stage: DRAFT_STAGE[draft.status] ?? 'idea',
    })
    if (!updated.ok) {
      await studio.works.remove(created.item.id)
      notes.push(`旧工单 ${draft.id} 的正文没写完：${updated.errors.join('；')}`)
      continue
    }
    workOfDraft.set(draft.id, created.item.id)
    counts.works += 1
  }

  for (const publish of store.rows('publishes')) {
    const workId = workOfDraft.get(publish.draftId)
    const work = workId ? studio.works.get(workId) : undefined
    if (!work || work.review || (!publish.publishedAt && !publish.url)) continue
    const round = publish.day24 ?? publish.firstHour
    const saved = await studio.works.saveReview(workId, {
      url: publish.url ?? '',
      // 旧记录没写发布时间就保持为空，不伪造成今天发布。
      publishedAt: publish.publishedAt ?? null,
      metrics: round ? { views: round.exposure, likes: round.interactions } : {},
      notes: round ? `旧数据：点击 ${round.clicks}，完读 ${round.completions}` : '',
    })
    if (saved.ok) counts.reviews += 1
    else notes.push(`旧发布 ${publish.id} 没迁成：${saved.errors.join('；')}`)
  }

  const lessonOfFact = migratedRefs(store, 'lessons', 'fact:')
  for (const account of store.rows('accounts')) {
    for (const fact of account.facts ?? []) {
      if (lessonOfFact.has(fact.id)) continue
      const text = cleanText(fact.text, MAX_LESSON)
      if (text.length < MIN_LESSON) {
        notes.push(`旧事实 ${fact.id} 不到 ${MIN_LESSON} 个字，没迁`)
        continue
      }
      const added = await studio.lessons.add({ text, kind: 'keep', legacyRef: `fact:${fact.id}` })
      if (!added.ok) notes.push(`旧事实 ${fact.id} 没迁成：${added.errors.join('；')}`)
      else if (!added.duplicate) counts.lessons += 1
    }
  }

  await studio.settings.markMigrated(store.now())
  return notes.length ? { ok: true, ...counts, skipped: notes } : { ok: true, ...counts }
}
