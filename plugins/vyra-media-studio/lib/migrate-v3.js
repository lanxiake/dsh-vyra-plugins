/**
 * 从 v2（八步闭环）迁到 v3（轻量中枢）的一次性数据迁移。
 *
 * 只读旧表，不删不改；每条新记录都带 `legacyRef`，所以中途失败后重跑不会重复。
 * 全部迁完才打上 `settings.migratedAt`，之后启动直接跳过。
 *
 * @module dsh-vyra-media-studio/lib/migrate-v3
 */

/** 旧工单状态到新作品阶段的映射。 */
const DRAFT_STAGE = { idea: 'idea', outline: 'idea', draft: 'drafting', ready: 'drafting', published: 'published' }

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

/**
 * 执行迁移。
 * @param {object} store - `openStore` 返回的 store。
 * @param {object} studio - `createStudio` 返回的工作区。
 * @returns {Promise<object>} 每类迁了几条；已迁过时返回 `{ ok: true, skipped: true }`。
 */
export async function migrateLegacy(store, studio) {
  if (studio.settings.get().migratedAt) return { ok: true, skipped: true }
  const counts = { inspirations: 0, works: 0, reviews: 0, lessons: 0 }
  const accountName = new Map(store.rows('accounts').map((account) => [account.id, account.name]))

  const inspirationOfIdea = migratedRefs(store, 'inspirations', 'idea:')
  for (const idea of store.rows('ideas')) {
    if (inspirationOfIdea.has(idea.id)) continue
    const head = idea.problem || idea.audience || idea.notes || '旧选题'
    const added = await studio.inspirations.add({
      text: `${head}${idea.angle ? `（${idea.angle}）` : ''}`,
      tags: [accountName.get(idea.accountId), '旧选题'],
      legacyRef: `idea:${idea.id}`,
    })
    if (added.ok) {
      inspirationOfIdea.set(idea.id, added.item.id)
      counts.inspirations += 1
    }
  }

  const workOfDraft = migratedRefs(store, 'works', 'draft:')
  for (const draft of store.rows('drafts')) {
    if (workOfDraft.has(draft.id)) continue
    const idea = store.get('ideas', draft.ideaId)
    const created = await studio.works.create({
      topic: idea?.problem || draft.title || '旧工单',
      title: draft.title,
      inspirationId: inspirationOfIdea.get(draft.ideaId) ?? null,
      legacyRef: `draft:${draft.id}`,
    })
    if (!created.ok) continue
    const outline = (draft.outline ?? []).map((section) => section?.text || section?.hint).filter(Boolean)
    await studio.works.update(created.item.id, {
      body: draft.body || outline.join('\n\n'),
      stage: DRAFT_STAGE[draft.status] ?? 'idea',
    })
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
      publishedAt: publish.publishedAt ?? undefined,
      metrics: round ? { views: round.exposure, likes: round.interactions } : {},
      notes: round ? `旧数据：点击 ${round.clicks}，完读 ${round.completions}` : '',
    })
    if (saved.ok) counts.reviews += 1
  }

  const lessonOfFact = migratedRefs(store, 'lessons', 'fact:')
  for (const account of store.rows('accounts')) {
    for (const fact of account.facts ?? []) {
      if (lessonOfFact.has(fact.id)) continue
      const added = await studio.lessons.add({ text: fact.text, kind: 'keep', legacyRef: `fact:${fact.id}` })
      if (added.ok && !added.duplicate) counts.lessons += 1
    }
  }

  await studio.settings.markMigrated(store.now())
  return { ok: true, ...counts }
}
