import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createInspirationService } from '../lib/inspirations.js'
import { createWorkService, hostOf, mergePlan, normalizeMetrics } from '../lib/works.js'
import { freshStore } from './helpers/studio-harness.mjs'

/** 一个带灵感服务和作品服务的环境。 */
async function setup() {
  const { store, close } = await freshStore()
  const inspirations = createInspirationService(store)
  const works = createWorkService(store, { inspirations })
  return { store, inspirations, works, close }
}

test('hostOf · 取域名，坏链接返回空串', () => {
  assert.equal(hostOf('https://www.zhihu.com/question/1'), 'zhihu.com')
  assert.equal(hostOf('不是链接'), '')
})

test('normalizeMetrics · 丢掉空值，拒绝负数和非数字', () => {
  assert.deepEqual(normalizeMetrics({ views: '120', likes: '', saves: null }), { ok: true, metrics: { views: 120 } })
  assert.deepEqual(normalizeMetrics({ likes: -1 }), { ok: false, field: 'likes' })
  assert.deepEqual(normalizeMetrics({ views: 'abc' }), { ok: false, field: 'views' })
  assert.deepEqual(normalizeMetrics({ views: true }), { ok: false, field: 'views' })
  assert.deepEqual(normalizeMetrics({ likes: [5] }), { ok: false, field: 'likes' })
  assert.deepEqual(normalizeMetrics(undefined), { ok: true, metrics: {} })
})

test('works · 同时把同一条灵感转成作品只会建一篇', async () => {
  const { inspirations, works, close } = await setup()
  const { item: idea } = await inspirations.add({ text: '同一句灵感' })
  const [first, second] = await Promise.all([works.fromInspiration(idea.id), works.fromInspiration(idea.id)])
  assert.equal(first.ok, true)
  assert.equal(second.ok, true)
  assert.equal(first.item.id, second.item.id)
  assert.equal(works.list().length, 1)
  assert.equal(inspirations.get(idea.id).workId, first.item.id)
  await close()
})

test('works · 复盘时间接受空值和日期，拒绝看不懂的写法', async () => {
  const { works, close } = await setup()
  const { item } = await works.create({ topic: '主题' })
  assert.equal((await works.saveReview(item.id, { publishedAt: '昨天' })).ok, false)
  const noDate = await works.saveReview(item.id, { url: 'https://x.com/1', publishedAt: null })
  assert.equal(noDate.ok, true)
  assert.equal(noDate.item.review.publishedAt, null)
  const dated = await works.saveReview(item.id, { publishedAt: '2026-01-02T03:04:05.000Z' })
  assert.equal(dated.item.review.publishedAt, '2026-01-02T03:04:05.000Z')
  await close()
})

test('mergePlan · 只替换给出的字段', () => {
  const merged = mergePlan({ angles: ['a'], outline: ['o'], titles: [], hooks: [] }, { titles: ['t1', ' ', 't1'] })
  assert.deepEqual(merged, { angles: ['a'], outline: ['o'], titles: ['t1'], hooks: [] })
})

test('works · 空主题被拒绝；带灵感创建时回写灵感', async () => {
  const { inspirations, works, close } = await setup()
  assert.equal((await works.create({ topic: ' ' })).ok, false)
  const idea = await inspirations.add({ text: '灵感 A' })
  const created = await works.create({ topic: '灵感 A', inspirationId: idea.item.id })
  assert.equal(created.ok, true)
  assert.equal(created.item.stage, 'idea')
  assert.equal(inspirations.get(idea.item.id).workId, created.item.id)
  await close()
})

test('works · fromInspiration 幂等，并把灵感链接放进参考库', async () => {
  const { inspirations, works, close } = await setup()
  const idea = await inspirations.add({ text: '研究这个', link: 'https://example.com/a' })
  const first = await works.fromInspiration(idea.item.id)
  assert.equal(first.ok, true)
  assert.equal(first.item.topic, '研究这个')
  assert.equal(first.item.references.length, 1)
  assert.equal(first.item.references[0].origin, 'manual')
  assert.equal(first.item.references[0].source, 'example.com')
  const second = await works.fromInspiration(idea.item.id)
  assert.equal(second.existed, true)
  assert.equal(second.item.id, first.item.id)
  assert.equal((await works.fromInspiration('nope')).ok, false)
  await close()
})

test('works · update 校验阶段，写正文自动进入写作中，显式阶段优先', async () => {
  const { works, close } = await setup()
  const { item } = await works.create({ topic: '主题' })
  assert.equal((await works.update(item.id, { stage: 'shipped' })).ok, false)
  assert.equal((await works.update(item.id, { topic: '' })).ok, false)
  const drafted = await works.update(item.id, { body: '第一段', plan: { outline: ['开头', '中间'] } })
  assert.equal(drafted.item.stage, 'drafting')
  assert.deepEqual(drafted.item.plan.outline, ['开头', '中间'])
  const published = await works.update(item.id, { stage: 'published' })
  assert.equal(published.item.stage, 'published')
  assert.equal((await works.update('nope', { title: 'x' })).ok, false)
  await close()
})

test('works · replaceBody 留备份，undoBody 来回切换', async () => {
  const { works, close } = await setup()
  const { item } = await works.create({ topic: '主题' })
  assert.equal((await works.undoBody(item.id)).ok, false)
  await works.update(item.id, { body: '我写的' })
  const replaced = await works.replaceBody(item.id, 'AI 写的', { title: '新标题' })
  assert.equal(replaced.item.body, 'AI 写的')
  assert.equal(replaced.item.bodyBackup, '我写的')
  assert.equal(replaced.item.title, '新标题')
  const undone = await works.undoBody(item.id)
  assert.equal(undone.item.body, '我写的')
  assert.equal(undone.item.bodyBackup, 'AI 写的')
  await close()
})

test('works · 参考的增删', async () => {
  const { works, close } = await setup()
  const { item } = await works.create({ topic: '主题' })
  assert.equal((await works.addReference(item.id, {})).ok, false)
  const added = await works.addReference(item.id, { url: 'https://b.com/p', note: '想学它的开头' })
  assert.equal(added.ok, true)
  assert.equal(added.reference.title, 'https://b.com/p')
  assert.equal(added.reference.excerpt, '想学它的开头')
  assert.equal((await works.addReference(item.id, { url: 'https://b.com/p' })).ok, false)
  assert.equal((await works.removeReference(item.id, 'nope')).ok, false)
  const removed = await works.removeReference(item.id, added.reference.id)
  assert.equal(removed.item.references.length, 0)
  await close()
})

test('works · saveReview 标记已发布，只传总结时保留原数据', async () => {
  const { works, close } = await setup()
  const { item } = await works.create({ topic: '主题' })
  const bad = await works.saveReview(item.id, { metrics: { views: -3 } })
  assert.equal(bad.ok, false)
  assert.match(bad.errors[0], /阅读/u)
  const saved = await works.saveReview(item.id, { url: 'https://x.com/1', platform: '小红书', metrics: { views: '900', likes: '' } })
  assert.equal(saved.item.stage, 'published')
  assert.deepEqual(saved.item.review.metrics, { views: 900 })
  assert.ok(saved.item.review.publishedAt)
  const summarized = await works.saveReview(item.id, { summary: '开头太慢' })
  assert.deepEqual(summarized.item.review.metrics, { views: 900 })
  assert.equal(summarized.item.review.platform, '小红书')
  assert.equal(summarized.item.review.summary, '开头太慢')
  await close()
})

test('works · finishResearch 成功写入思路，失败保留旧思路', async () => {
  const { works, close } = await setup()
  const { item } = await works.create({ topic: '主题' })
  const reference = { id: 'r1', origin: 'search', title: '参考', url: '', source: '', excerpt: '', takeaway: '', highlight: '' }
  const done = await works.finishResearch(item.id, {
    references: [reference], plan: { outline: ['一', '二'] }, summary: '总结', terms: ['词'], notices: ['说明'],
  })
  assert.equal(done.item.research.status, 'done')
  assert.equal(done.item.research.summary, '总结')
  assert.deepEqual(done.item.plan.outline, ['一', '二'])
  assert.equal(done.item.stage, 'researched')

  const failed = await works.finishResearch(item.id, { references: [], error: '模型没答' })
  assert.equal(failed.item.research.status, 'failed')
  assert.equal(failed.item.research.error, '模型没答')
  assert.deepEqual(failed.item.plan.outline, ['一', '二'])
  assert.equal(failed.item.research.summary, '总结')
  await close()
})

test('works · 删除作品时解除灵感关联', async () => {
  const { inspirations, works, close } = await setup()
  const idea = await inspirations.add({ text: '灵感' })
  const created = await works.fromInspiration(idea.item.id)
  assert.equal((await works.remove(created.item.id)).ok, true)
  assert.equal(inspirations.get(idea.item.id).workId, null)
  assert.equal((await works.remove(created.item.id)).ok, false)
  await close()
})

test('works · list 按阶段和关键词筛选', async () => {
  const { works, close } = await setup()
  await works.create({ topic: '小红书标题' })
  const second = await works.create({ topic: '公众号排版' })
  await works.update(second.item.id, { stage: 'drafting' })
  assert.equal(works.list().length, 2)
  assert.equal(works.list({ stage: 'drafting' }).length, 1)
  assert.equal(works.list({ q: '标题' }).length, 1)
  await close()
})
