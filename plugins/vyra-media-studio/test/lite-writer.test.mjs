import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createInspirationService } from '../lib/inspirations.js'
import { createLessonService } from '../lib/lessons.js'
import { createSettingsService } from '../lib/settings.js'
import { createWorkService } from '../lib/works.js'
import { createWriter } from '../lib/writer.js'
import { freshStore } from './helpers/studio-harness.mjs'

/** 组装写作环境；`replies` 依次作为模型的回答。 */
async function setup(replies) {
  const { store, close } = await freshStore()
  const inspirations = createInspirationService(store)
  const works = createWorkService(store, { inspirations })
  const queue = [...replies]
  const seen = []
  const writer = createWriter({
    works,
    settings: createSettingsService(store),
    lessons: createLessonService(store),
    ctx: {},
    ai: { complete: async (_ctx, request) => { seen.push(request); return queue.shift() } },
  })
  return { works, writer, seen, close }
}

test('writer · 生成初稿时写入正文、补标题、进入写作中', async () => {
  const { works, writer, close } = await setup([{ ok: true, text: '```markdown\n# 周报别再写流水账\n\n正文\n```' }])
  const { item } = await works.create({ topic: '周报' })
  const answer = await writer.draft(item.id)
  assert.equal(answer.ok, true)
  assert.equal(answer.item.body, '# 周报别再写流水账\n\n正文')
  assert.equal(answer.item.title, '周报别再写流水账')
  assert.equal(answer.item.stage, 'drafting')
  await close()
})

test('writer · 已有标题时不覆盖；模型失败时说明原因', async () => {
  const { works, writer, close } = await setup([{ ok: true, text: '# 模型标题\n\n正文' }, { ok: false, reason: '模型响应超时' }])
  const { item } = await works.create({ topic: '周报', title: '我的标题' })
  assert.equal((await writer.draft(item.id)).item.title, '我的标题')
  const failed = await writer.draft(item.id)
  assert.equal(failed.ok, false)
  assert.match(failed.errors[0], /模型响应超时/u)
  assert.equal((await writer.draft('nope')).ok, false)
  await close()
})

test('writer · 改写前检查指令和正文，改写后可以撤销', async () => {
  const { works, writer, seen, close } = await setup([{ ok: true, text: '改过的正文' }])
  const { item } = await works.create({ topic: '周报' })
  assert.match((await writer.revise(item.id, '开头更直接')).errors[0], /正文还是空的/u)
  await works.update(item.id, { body: '原来的正文' })
  assert.match((await writer.revise(item.id, '  ')).errors[0], /想怎么改/u)
  const revised = await writer.revise(item.id, '开头更直接')
  assert.equal(revised.item.body, '改过的正文')
  assert.equal(revised.item.bodyBackup, '原来的正文')
  assert.match(seen[0].user, /修改要求：开头更直接/u)
  const undone = await works.undoBody(item.id)
  assert.equal(undone.item.body, '原来的正文')
  await close()
})

test('writer · AI 复盘需要先有发布信息，结果写入总结并返回经验建议', async () => {
  const { works, writer, close } = await setup([{ ok: true, text: '{"summary":"标题太平","keep":["用数字"],"avoid":["开头绕"]}' }])
  const { item } = await works.create({ topic: '周报' })
  assert.match((await writer.review(item.id)).errors[0], /发布信息/u)
  await works.saveReview(item.id, { metrics: { views: 100 } })
  const answer = await writer.review(item.id)
  assert.equal(answer.ok, true)
  assert.equal(answer.item.review.summary, '标题太平')
  assert.deepEqual(answer.item.review.metrics, { views: 100 })
  assert.deepEqual(answer.suggestions, { keep: ['用数字'], avoid: ['开头绕'] })
  await close()
})
