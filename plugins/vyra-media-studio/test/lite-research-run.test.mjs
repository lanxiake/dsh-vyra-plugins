import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createInspirationService } from '../lib/inspirations.js'
import { createLessonService } from '../lib/lessons.js'
import { createSettingsService } from '../lib/settings.js'
import { createWorkService } from '../lib/works.js'
import { createResearchRunner } from '../lib/research-run.js'
import { freshStore } from './helpers/studio-harness.mjs'

const SYNTH = JSON.stringify({
  summary: '同类内容都在讲模板',
  references: [{ i: 0, takeaway: '给了模板', highlight: '清单体' }],
  angles: ['反模板'],
  outline: ['痛点', '方法', '案例'],
  titles: ['别再写流水账'],
  hooks: ['你的周报没人看'],
})

/** 组装一个可控的研究环境。 */
async function setup({ reach, ai } = {}) {
  const { store, close } = await freshStore()
  const inspirations = createInspirationService(store)
  const works = createWorkService(store, { inspirations })
  const settings = createSettingsService(store)
  const lessons = createLessonService(store)
  const calls = { search: [], complete: [] }
  const defaultReach = {
    async search(channel, query) {
      calls.search.push([channel, query])
      return { ok: true, leads: [
        { title: `${query} 结果一`, url: `https://a.com/${encodeURIComponent(query)}`, body: '正文一' },
        { title: '重复链接', url: 'https://a.com/same', body: '正文二' },
      ] }
    },
    async read() { return { ok: true, title: '手动文章', body: '手动正文' } },
  }
  const defaultAi = {
    plan: async () => ({ ok: true, terms: ['词一', '词二', '词三'] }),
    filter: async (_ctx, _query, items) => ({ ok: true, items: items.slice(0, 3), dropped: [] }),
    complete: async (_ctx, request) => { calls.complete.push(request); return { ok: true, text: SYNTH } },
  }
  const runner = createResearchRunner({
    store, works, settings, reach: reach === undefined ? defaultReach : reach, ctx: {}, ai: { ...defaultAi, ...ai },
  })
  return { store, works, settings, lessons, runner, calls, close }
}

test('research · 完整跑一遍：拆词、搜索、去重、筛选、写思路、落库', async () => {
  const { works, runner, calls, close } = await setup()
  const { item } = await works.create({ topic: '用 AI 写周报' })
  const started = await runner.start(item.id)
  assert.deepEqual(started, { ok: true, status: 'running' })
  assert.equal(works.get(item.id).research.status, 'running')
  await runner.wait(item.id)

  const done = works.get(item.id)
  assert.equal(done.research.status, 'done')
  assert.deepEqual(done.research.terms, ['词一', '词二'])
  assert.equal(calls.search.length, 2)
  assert.equal(done.references.length, 3)
  assert.equal(done.references[0].takeaway, '给了模板')
  assert.equal(done.references[0].source, 'web')
  assert.deepEqual(done.plan.outline, ['痛点', '方法', '案例'])
  assert.equal(done.research.summary, '同类内容都在讲模板')
  assert.equal(done.stage, 'researched')
  assert.equal(runner.isRunning(item.id), false)
  await close()
})

test('research · 研究中重复点击不会再跑一次', async () => {
  const { works, runner, close } = await setup()
  const { item } = await works.create({ topic: '主题' })
  await runner.start(item.id)
  const again = await runner.start(item.id)
  assert.equal(again.already, true)
  await runner.wait(item.id)
  await close()
})

test('research · 作品不存在时拒绝', async () => {
  const { runner, close } = await setup()
  assert.equal((await runner.start('nope')).ok, false)
  await close()
})

test('research · 没有搜索能力时照样出思路，并写明原因', async () => {
  const { works, runner, close } = await setup({ reach: null })
  const { item } = await works.create({ topic: '主题' })
  await runner.start(item.id)
  await runner.wait(item.id)
  const done = works.get(item.id)
  assert.equal(done.research.status, 'done')
  assert.ok(done.research.notices.some((line) => line.includes('Agent Reach')))
  await close()
})

test('research · 某个源失败只记说明，拆词失败就用原话搜', async () => {
  const reach = {
    async search(channel, query) { return channel === 'web' ? { ok: true, leads: [{ title: query, url: 'https://c.com/1' }] } : { ok: false, blocked: '需要登录' } },
  }
  const { works, settings, runner, close } = await setup({ reach, ai: { plan: async () => ({ ok: false, reason: '没模型' }) } })
  await settings.save({ research: { sources: ['web', 'bilibili'] } })
  const { item } = await works.create({ topic: '原话主题' })
  await runner.start(item.id)
  await runner.wait(item.id)
  const done = works.get(item.id)
  assert.deepEqual(done.research.terms, ['原话主题'])
  assert.ok(done.research.notices.some((line) => line.includes('没让 AI 拆词')))
  assert.ok(done.research.notices.some((line) => line.includes('bilibili') && line.includes('需要登录')))
  assert.equal(done.references.length, 1)
  await close()
})

test('research · 模型失败时标为失败，但保存搜到的参考', async () => {
  const { works, runner, close } = await setup({ ai: { complete: async () => ({ ok: false, reason: '还没选默认模型' }) } })
  const { item } = await works.create({ topic: '主题' })
  await runner.start(item.id)
  await runner.wait(item.id)
  const done = works.get(item.id)
  assert.equal(done.research.status, 'failed')
  assert.match(done.research.error, /还没选默认模型/u)
  assert.ok(done.references.length > 0)
  assert.equal(done.stage, 'idea')
  await close()
})

test('research · 研究期间新增的手动参考不会被结果覆盖', async () => {
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const { works, runner, close } = await setup({
    ai: { complete: async () => { await gate; return { ok: true, text: SYNTH } } },
  })
  const { item } = await works.create({ topic: '主题' })
  await runner.start(item.id)
  for (let attempt = 0; attempt < 100 && works.get(item.id).research.step !== 'AI 写思路'; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  assert.equal(works.get(item.id).research.step, 'AI 写思路')
  const added = await works.addReference(item.id, { url: 'https://late.com/1', title: '中途加的手动参考' })
  assert.equal(added.ok, true)
  release()
  await runner.wait(item.id)
  const done = works.get(item.id)
  assert.equal(done.research.status, 'done')
  assert.ok(done.references.some((entry) => entry.id === added.reference.id))
  await close()
})

test('research · 手动链接会被读出正文，并排在最前面', async () => {
  const { works, runner, close } = await setup()
  const { item } = await works.create({ topic: '主题' })
  await works.addReference(item.id, { url: 'https://m.com/post' })
  await runner.start(item.id)
  await runner.wait(item.id)
  const done = works.get(item.id)
  assert.equal(done.references[0].origin, 'manual')
  assert.equal(done.references[0].title, '手动文章')
  assert.equal(done.references[0].excerpt, '手动正文')
  await close()
})

test('research · 提示词带上相关历史作品和经验', async () => {
  const { works, lessons, runner, calls, close } = await setup()
  const old = await works.create({ topic: '用 AI 写周报的三个坑' })
  await works.saveReview(old.item.id, { summary: '踩坑类标题点击高' })
  await lessons.add({ text: '开头三秒给结论' })
  const { item } = await works.create({ topic: '用 AI 写周报' })
  await runner.start(item.id)
  await runner.wait(item.id)
  const prompt = calls.complete[0].user
  assert.match(prompt, /踩坑类标题点击高/u)
  assert.match(prompt, /开头三秒给结论/u)
  assert.ok(works.get(item.id).references.some((entry) => entry.origin === 'history'))
  await close()
})

test('research · 重启后把卡在研究中的作品标为中断', async () => {
  const { works, runner, close } = await setup()
  const { item } = await works.create({ topic: '主题' })
  await works.setResearch(item.id, { status: 'running', step: '联网搜索' })
  assert.equal(await runner.recoverInterrupted(), 1)
  const after = works.get(item.id)
  assert.equal(after.research.status, 'interrupted')
  assert.match(after.research.error, /重新研究/u)
  await close()
})
