import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createInspirationService, normalizeTags } from '../lib/inspirations.js'
import { freshStore } from './helpers/studio-harness.mjs'

test('normalizeTags · 去掉 # 并去重', () => {
  assert.deepEqual(normalizeTags('#AI, 小红书,#AI, ai'), ['AI', '小红书', 'ai'])
  assert.deepEqual(normalizeTags(['##效率', '', null]), ['效率'])
})

test('inspirations · 新增时规整内容，空内容被拒绝', async () => {
  const { store, close } = await freshStore()
  const ideas = createInspirationService(store)
  const empty = await ideas.add({ text: '   ' })
  assert.equal(empty.ok, false)
  assert.match(empty.errors[0], /灵感/u)

  const added = await ideas.add({ text: '  用 AI 写小红书标题  ', tags: '#AI, 小红书', link: ' https://a.com/x ' })
  assert.equal(added.ok, true)
  assert.equal(added.item.text, '用 AI 写小红书标题')
  assert.deepEqual(added.item.tags, ['AI', '小红书'])
  assert.equal(added.item.link, 'https://a.com/x')
  assert.equal(added.item.workId, null)
  await close()
})

test('inspirations · 超过 2000 字被拒绝', async () => {
  const { store, close } = await freshStore()
  const answer = await createInspirationService(store).add({ text: '一'.repeat(2001) })
  assert.equal(answer.ok, false)
  await close()
})

test('inspirations · 按关键词和标签筛选，并统计标签', async () => {
  const { store, close } = await freshStore()
  const ideas = createInspirationService(store)
  await ideas.add({ text: '小红书封面怎么做', tags: ['小红书'] })
  await ideas.add({ text: '公众号排版技巧', tags: ['公众号'] })
  await ideas.add({ text: '小红书标题公式', tags: ['小红书', '标题'] })
  assert.equal(ideas.list().length, 3)
  assert.equal(ideas.list({ q: '排版' }).length, 1)
  assert.equal(ideas.list({ tag: '小红书' }).length, 2)
  assert.equal(ideas.list({ q: '标题', tag: '小红书' }).length, 1)
  assert.deepEqual(ideas.tags()[0], { tag: '小红书', count: 2 })
  await close()
})

test('inspirations · 修改字段，空内容被拒绝', async () => {
  const { store, close } = await freshStore()
  const ideas = createInspirationService(store)
  const added = await ideas.add({ text: '原来的想法' })
  assert.equal((await ideas.update(added.item.id, { text: ' ' })).ok, false)
  const changed = await ideas.update(added.item.id, { text: '新的想法', tags: '#改过' })
  assert.equal(changed.ok, true)
  assert.equal(changed.item.text, '新的想法')
  assert.deepEqual(changed.item.tags, ['改过'])
  assert.equal((await ideas.update('nope', { text: 'x' })).ok, false)
  await close()
})

test('inspirations · 相关灵感排除自己', async () => {
  const { store, close } = await freshStore()
  const ideas = createInspirationService(store)
  const me = await ideas.add({ text: '小红书标题怎么写更吸引人' })
  await ideas.add({ text: '小红书标题的五个公式' })
  await ideas.add({ text: '周末爬山装备清单' })
  const related = ideas.related(me.item.id)
  assert.equal(related.ok, true)
  assert.equal(related.items.length, 1)
  assert.equal(related.items[0].text, '小红书标题的五个公式')
  assert.equal(ideas.related('nope').ok, false)
  await close()
})

test('inspirations · 关联作品与删除', async () => {
  const { store, close } = await freshStore()
  const ideas = createInspirationService(store)
  const added = await ideas.add({ text: '要转成作品的想法' })
  assert.equal((await ideas.linkWork(added.item.id, 'w1')).item.workId, 'w1')
  assert.equal((await ideas.linkWork(added.item.id, null)).item.workId, null)
  assert.equal((await ideas.linkWork('nope', 'w1')).ok, false)
  assert.equal((await ideas.remove(added.item.id)).ok, true)
  assert.equal((await ideas.remove(added.item.id)).ok, false)
  await close()
})
