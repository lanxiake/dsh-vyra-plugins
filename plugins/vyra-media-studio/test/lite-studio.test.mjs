import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createStudio, metricStats } from '../lib/studio.js'
import { migrateLegacy } from '../lib/migrate-v3.js'
import { emptyPlan, emptyResearch } from '../lib/domain.js'
import { freshStore } from './helpers/studio-harness.mjs'

const AT = '2026-01-01T00:00:00.000Z'

/** 一份合法的 v2 旧数据：一个账号、一条选题、一张已发布的工单。 */
const LEGACY = {
  accounts: [{
    id: 'a1', name: '蜗牛', positioning: { who: 'w', situation: 's', step: 'p' },
    facts: [{ id: 'f1', text: '带步骤的标题点击更高' }], createdAt: AT, updatedAt: AT,
  }],
  ideas: [{ id: 'i1', accountId: 'a1', no: 1, problem: '新手不会写标题', angle: '对比', source: { kind: 'manual' }, addedAt: AT }],
  drafts: [{ id: 'd1', accountId: 'a1', ideaId: 'i1', title: '标题怎么写', body: '旧正文', status: 'published', updatedAt: AT }],
  publishes: [{
    id: 'p1', accountId: 'a1', draftId: 'd1', url: 'https://x.com/1', publishedAt: AT,
    day24: { exposure: 1000, clicks: 100, completions: 50, interactions: 20 },
  }],
}

test('metricStats · 平均值只算填了这一项的作品', () => {
  const stats = metricStats([
    { review: { metrics: { views: 100, likes: 10 } } },
    { review: { metrics: { views: 300 } } },
    { review: null },
  ])
  assert.deepEqual(stats.totals, { views: 400, likes: 10 })
  assert.deepEqual(stats.averages, { views: 200, likes: 10 })
})

test('overview · 统计数量、排出表现最好的作品', async () => {
  const { store, close } = await freshStore()
  const studio = createStudio(store)
  const idea = await studio.inspirations.add({ text: '灵感一' })
  await studio.inspirations.add({ text: '灵感二' })
  const work = await studio.works.fromInspiration(idea.item.id)
  await studio.works.saveReview(work.item.id, { metrics: { views: 500, likes: 5 }, platform: '小红书' })
  const other = await studio.works.create({ topic: '另一篇' })
  await studio.works.update(other.item.id, { body: '正文' })

  const overview = studio.overview()
  assert.equal(overview.ok, true)
  assert.deepEqual(overview.counts, { inspirations: 2, fresh: 1, works: 2, researching: 0, drafting: 1, published: 1, lessons: 0 })
  assert.equal(overview.totals.views, 500)
  assert.equal(overview.best[0].title, '灵感一')
  assert.equal(overview.published[0].platform, '小红书')
  await close()
})

test('migrateLegacy · 把选题、工单、发布和事实迁过来', async () => {
  const { store, close } = await freshStore(LEGACY)
  const studio = createStudio(store)
  const result = await migrateLegacy(store, studio)
  assert.deepEqual(result, { ok: true, inspirations: 1, works: 1, reviews: 1, lessons: 1 })

  const [idea] = studio.inspirations.list()
  assert.equal(idea.text, '新手不会写标题（对比）')
  assert.deepEqual(idea.tags, ['蜗牛', '旧选题'])
  const [work] = studio.works.list()
  assert.equal(work.topic, '新手不会写标题')
  assert.equal(work.title, '标题怎么写')
  assert.equal(work.body, '旧正文')
  assert.equal(work.stage, 'published')
  assert.equal(idea.workId, work.id)
  assert.deepEqual(work.review.metrics, { views: 1000, likes: 20 })
  assert.match(work.review.notes, /点击 100/u)
  assert.equal(studio.lessons.list()[0].text, '带步骤的标题点击更高')
  assert.ok(studio.settings.get().migratedAt)
  await close()
})

test('migrateLegacy · 迁过一次就跳过；清掉标记重跑也不会重复', async () => {
  const { store, close } = await freshStore(LEGACY)
  const studio = createStudio(store)
  await migrateLegacy(store, studio)
  assert.deepEqual(await migrateLegacy(store, studio), { ok: true, skipped: true })

  await store.put('settings', { ...studio.settings.get(), migratedAt: null })
  const again = await migrateLegacy(store, studio)
  assert.deepEqual(again, { ok: true, inspirations: 0, works: 0, reviews: 0, lessons: 0 })
  assert.equal(studio.inspirations.list().length, 1)
  assert.equal(studio.works.list().length, 1)
  await close()
})

test('migrateLegacy · 没有旧数据时只打上标记', async () => {
  const { store, close } = await freshStore()
  const studio = createStudio(store)
  assert.deepEqual(await migrateLegacy(store, studio), { ok: true, inspirations: 0, works: 0, reviews: 0, lessons: 0 })
  assert.ok(studio.settings.get().migratedAt)
  await close()
})

test('migrateLegacy · 超长内容截断，迁不了的记进 skipped，没发布时间的保持为空', async () => {
  const { store, close } = await freshStore({
    accounts: [{
      id: 'a1', name: '蜗牛', positioning: { who: 'w', situation: 's', step: 'p' },
      facts: [{ id: 'f1', text: '短' }, { id: 'f2', text: '一'.repeat(250) }], createdAt: AT, updatedAt: AT,
    }],
    ideas: [{ id: 'i1', accountId: 'a1', no: 1, problem: '长'.repeat(2500), angle: '对比', source: { kind: 'manual' }, addedAt: AT }],
    drafts: [{ id: 'd1', accountId: 'a1', ideaId: 'i1', title: '标题', body: '正文', status: 'draft', updatedAt: AT }],
    publishes: [{ id: 'p1', accountId: 'a1', draftId: 'd1', url: 'https://x.com/1', publishedAt: null }],
  })
  const studio = createStudio(store)
  const result = await migrateLegacy(store, studio)
  assert.equal(result.inspirations, 1)
  assert.equal(result.works, 1)
  assert.equal(result.reviews, 1)
  assert.equal(result.lessons, 1)
  assert.equal(result.skipped.length, 1)
  assert.match(result.skipped[0], /f1/u)
  assert.equal(studio.inspirations.list()[0].text.length, 2000)
  assert.equal(studio.lessons.list()[0].text.length, 200)
  assert.equal(studio.works.list()[0].review.publishedAt, null)
  await close()
})

test('migrateLegacy · 上次建好作品没写完正文时，重跑补齐', async () => {
  const { store, close } = await freshStore({
    ...LEGACY,
    works: [{
      id: 'w1', inspirationId: null, topic: '新手不会写标题', title: '标题怎么写', stage: 'idea',
      research: emptyResearch(), references: [], plan: emptyPlan(), body: '', bodyBackup: '',
      deskTag: null, review: null, legacyRef: 'draft:d1', createdAt: AT, updatedAt: AT,
    }],
  })
  const studio = createStudio(store)
  const result = await migrateLegacy(store, studio)
  assert.equal(result.works, 0)
  assert.equal(result.reviews, 1)
  const work = studio.works.get('w1')
  assert.equal(work.body, '旧正文')
  assert.equal(work.stage, 'published')
  assert.equal(studio.works.list().length, 1)
  await close()
})
