import { test } from 'node:test'
import assert from 'node:assert/strict'

import { historyFor } from '../lib/history.js'
import {
  cleanBody, draftMessages, parseResearch, parseReview, researchMessages, reviewMessages, titleOf,
} from '../lib/prompts.js'
import { createInspirationService } from '../lib/inspirations.js'
import { createLessonService } from '../lib/lessons.js'
import { createWorkService } from '../lib/works.js'
import { emptyPlan, emptyResearch } from '../lib/domain.js'
import { freshStore } from './helpers/studio-harness.mjs'

test('historyFor · 找相关作品和灵感，排除自己，带上最近的经验', async () => {
  const { store, close } = await freshStore()
  const inspirations = createInspirationService(store)
  const works = createWorkService(store, { inspirations })
  const lessons = createLessonService(store)
  const me = await works.create({ topic: '小红书标题怎么写' })
  const old = await works.create({ topic: '小红书标题的五个公式' })
  await works.saveReview(old.item.id, { summary: '数字标题点击高' })
  await works.create({ topic: '周末爬山' })
  await inspirations.add({ text: '小红书标题要带痛点' })
  await lessons.add({ text: '开头三秒给结论' })

  const history = historyFor(store, '小红书标题怎么写', { excludeWorkId: me.item.id })
  assert.deepEqual(history.works.map((entry) => entry.topic), ['小红书标题的五个公式'])
  assert.equal(history.works[0].summary, '数字标题点击高')
  assert.equal(history.inspirations.length, 1)
  assert.deepEqual(history.lessons, [{ text: '开头三秒给结论', kind: 'keep' }])
  await close()
})

test('researchMessages · 包含主题、设定、编号参考、历史和经验', () => {
  const { system, user } = researchMessages({
    topic: '用 AI 写周报',
    profile: { who: '产品经理', redLines: ['不夸大'] },
    references: [{ title: '周报模板', source: 'zhihu', origin: 'search', excerpt: '三段式' }],
    history: { works: [{ title: '旧文', topic: '旧文', summary: '反响一般' }], inspirations: [], lessons: [{ text: '多举例', kind: 'keep' }] },
  })
  assert.match(system, /只输出 JSON/u)
  assert.match(user, /灵感：用 AI 写周报/u)
  assert.match(user, /我是谁：产品经理/u)
  assert.match(user, /0\. \[zhihu\] 周报模板/u)
  assert.match(user, /旧文/u)
  assert.match(user, /有效：多举例/u)
  assert.match(researchMessages({ topic: 'x', references: [] }).user, /没有搜到/u)
})

test('parseResearch · 读出思路，丢掉越界的参考编号', () => {
  const text = '```json\n{"summary":"大家都在讲模板","references":[{"i":0,"takeaway":"给模板","highlight":"清单体"},{"i":5,"takeaway":"越界"}],"angles":["反模板"],"outline":["痛点","方法"],"titles":["别再写流水账"],"hooks":["你的周报没人看"]}\n```'
  const parsed = parseResearch(text, 1)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.summary, '大家都在讲模板')
  assert.deepEqual(parsed.plan.outline, ['痛点', '方法'])
  assert.deepEqual(parsed.notes, [{ index: 0, takeaway: '给模板', highlight: '清单体' }])
})

test('parseResearch · 格式不对或没有内容时说明原因', () => {
  assert.equal(parseResearch('我不知道', 0).ok, false)
  const empty = parseResearch('{"summary":"","angles":[],"outline":[]}', 0)
  assert.equal(empty.ok, false)
  assert.match(empty.reason, /重新研究/u)
})

test('draftMessages · 带上大纲、参考要点和经验', () => {
  const work = {
    topic: '周报', title: '', research: { ...emptyResearch(), summary: '总结' },
    plan: { ...emptyPlan(), outline: ['开头', '结尾'], hooks: ['你的周报没人看'] },
    references: [{ title: '参考', takeaway: '给模板', highlight: '' }],
  }
  const { system, user } = draftMessages({ work, profile: {}, lessons: [{ text: '多举例', kind: 'keep' }] })
  assert.match(system, /Markdown/u)
  assert.match(user, /1\. 开头/u)
  assert.match(user, /参考：给模板/u)
  assert.match(user, /有效：多举例/u)
})

test('reviewMessages 与 parseReview · 没数据时如实说明，解析经验', () => {
  const work = { topic: '周报', title: '', body: '正文', review: { platform: '', metrics: {}, notes: '' } }
  assert.match(reviewMessages({ work, profile: {}, lessons: [] }).user, /没有填数据/u)
  const parsed = parseReview('{"summary":"标题太平","keep":["用数字"],"avoid":["开头绕"]}')
  assert.deepEqual(parsed, { ok: true, summary: '标题太平', keep: ['用数字'], avoid: ['开头绕'] })
  assert.equal(parseReview('{"keep":[]}').ok, false)
  assert.equal(parseReview('乱码').ok, false)
})

test('cleanBody 与 titleOf · 去掉代码围栏并读出标题', () => {
  assert.equal(cleanBody('```markdown\n# 标题\n\n正文\n```'), '# 标题\n\n正文')
  assert.equal(cleanBody('  正文  '), '正文')
  assert.equal(titleOf('# 我的标题\n\n正文'), '我的标题')
  assert.equal(titleOf('没有标题'), '')
})
