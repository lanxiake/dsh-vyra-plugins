import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createSettingsService } from '../lib/settings.js'
import { createLessonService } from '../lib/lessons.js'
import { freshStore } from './helpers/studio-harness.mjs'

test('settings · 没保存过时返回默认值，且不写库', async () => {
  const { store, close } = await freshStore()
  const settings = createSettingsService(store)
  assert.equal(settings.get().research.maxTerms, 2)
  assert.equal(store.rows('settings').length, 0)
  await close()
})

test('settings · 保存时合并字段、限制搜索词数量、只保留认识的搜索源', async () => {
  const { store, close } = await freshStore()
  const settings = createSettingsService(store)
  const answer = await settings.save({
    profile: { who: ' 独立开发者 ', redLines: '不碰医疗，不碰理财' },
    research: { maxTerms: 9, sources: ['WEB', 'bilibili', 'tiktok'], autoDefault: true },
  })
  assert.equal(answer.ok, true)
  assert.equal(answer.settings.profile.who, '独立开发者')
  assert.deepEqual(answer.settings.profile.redLines, ['不碰医疗', '不碰理财'])
  assert.equal(answer.settings.research.maxTerms, 3)
  assert.deepEqual(answer.settings.research.sources, ['web', 'bilibili'])
  assert.equal(answer.settings.research.autoDefault, true)

  const again = await settings.save({ profile: { style: '口语' } })
  assert.equal(again.settings.profile.who, '独立开发者')
  assert.equal(again.settings.profile.style, '口语')
  assert.equal(again.settings.research.maxTerms, 3)
  await close()
})

test('settings · 搜索源全部无效时拒绝保存', async () => {
  const { store, close } = await freshStore()
  const answer = await createSettingsService(store).save({ research: { sources: ['tiktok'] } })
  assert.equal(answer.ok, false)
  assert.match(answer.errors[0], /搜索源/u)
  await close()
})

test('settings · markMigrated 记下迁移时间', async () => {
  const { store, close } = await freshStore()
  const settings = createSettingsService(store)
  await settings.markMigrated('2026-12-18T00:00:00.000Z')
  assert.equal(settings.get().migratedAt, '2026-12-18T00:00:00.000Z')
  await close()
})

test('lessons · 校验长度和类型，按原文去重', async () => {
  const { store, close } = await freshStore()
  const lessons = createLessonService(store)
  const short = await lessons.add({ text: '短' })
  assert.equal(short.ok, false)
  assert.match(short.errors[0], /至少 4 个字/u)
  assert.equal((await lessons.add({ text: '标题带数字效果更好', kind: 'maybe' })).ok, false)
  assert.equal((await lessons.add({ text: '一'.repeat(201) })).ok, false)

  const first = await lessons.add({ text: '标题带数字效果更好' })
  assert.equal(first.ok, true)
  assert.equal(first.item.kind, 'keep')
  const second = await lessons.add({ text: '标题带数字效果更好', kind: 'avoid' })
  assert.equal(second.duplicate, true)
  assert.equal(second.item.id, first.item.id)
  assert.equal(lessons.list().length, 1)
  assert.equal(lessons.list({ kind: 'avoid' }).length, 0)
  assert.equal(lessons.recent(1).length, 1)
  await close()
})

test('lessons · 删除不存在的经验会被拒绝', async () => {
  const { store, close } = await freshStore()
  const lessons = createLessonService(store)
  assert.equal((await lessons.remove('nope')).ok, false)
  const added = await lessons.add({ text: '开头三秒给结论' })
  assert.equal((await lessons.remove(added.item.id)).ok, true)
  assert.equal(lessons.list().length, 0)
  await close()
})
