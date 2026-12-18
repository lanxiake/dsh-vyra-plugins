import { test } from 'node:test'
import assert from 'node:assert/strict'

import { buildStudioToolDefs } from '../lib/studio-tools.js'
import { createStudio } from '../lib/studio.js'
import { freshStore } from './helpers/studio-harness.mjs'

/** 组装工具，研究引擎用桩。 */
async function setup() {
  const { store, close } = await freshStore()
  const studio = createStudio(store)
  const started = []
  const runner = { start: async (id) => { started.push(id); return { ok: true, status: 'running' } } }
  const tools = Object.fromEntries(buildStudioToolDefs({ studio, runner }).map((tool) => [tool.name, tool]))
  return { studio, tools, started, close }
}

test('tools · 只有三个工具，定义完整', async () => {
  const { tools, close } = await setup()
  assert.deepEqual(Object.keys(tools).sort(), ['media_studio_inspiration', 'media_studio_lesson', 'media_studio_work'])
  for (const tool of Object.values(tools)) {
    assert.equal(typeof tool.description, 'string')
    assert.equal(tool.parameters.type, 'object')
    assert.equal(typeof tool.execute, 'function')
    assert.equal(typeof tool.output?.render, 'function', '宿主注册要求 output.render')
    assert.equal(tool.output.schema.type, 'object')
  }
  await close()
})

test('tools · 记灵感并顺手研究', async () => {
  const { tools, started, close } = await setup()
  const answer = await tools.media_studio_inspiration.execute({ action: 'add', text: '用 AI 写周报', research: true })
  assert.equal(answer.ok, true)
  assert.equal(answer.work.topic, '用 AI 写周报')
  assert.equal(answer.item.workId, answer.work.id)
  assert.deepEqual(started, [answer.work.id])
  const list = await tools.media_studio_inspiration.execute({ action: 'list', q: '周报' })
  assert.equal(list.items.length, 1)
  await close()
})

test('tools · 读写作品，改正文后进入写作中', async () => {
  const { studio, tools, close } = await setup()
  const { item } = await studio.works.create({ topic: '周报' })
  const updated = await tools.media_studio_work.execute({ action: 'update', id: item.id, patch: { body: '第一段' } })
  assert.equal(updated.item.stage, 'drafting')
  const read = await tools.media_studio_work.execute({ action: 'get', id: item.id })
  assert.equal(read.item.body, '第一段')
  const listed = await tools.media_studio_work.execute({ action: 'list' })
  assert.equal(listed.items[0].id, item.id)
  const added = await tools.media_studio_work.execute({ action: 'add_reference', id: item.id, url: 'https://a.com/1' })
  assert.equal(added.ok, true)
  assert.equal((await tools.media_studio_work.execute({ action: 'get', id: 'nope' })).ok, false)
  await close()
})

test('tools · 经验与未知动作', async () => {
  const { tools, close } = await setup()
  assert.equal((await tools.media_studio_lesson.execute({ action: 'add', text: '开头三秒给结论', kind: 'keep' })).ok, true)
  assert.equal((await tools.media_studio_lesson.execute({ action: 'list' })).items.length, 1)
  const unknown = await tools.media_studio_work.execute({ action: 'explode' })
  assert.equal(unknown.ok, false)
  assert.match(unknown.errors[0], /explode/u)
  const failed = tools.media_studio_work.output.render({ action: 'explode' }, unknown)
  assert.deepEqual(failed, [{ type: 'text', text: '没成功：' + unknown.errors[0] }])
  const listed = await tools.media_studio_lesson.execute({ action: 'list' })
  const rendered = tools.media_studio_lesson.output.render({ action: 'list' }, listed)
  assert.equal(rendered[0].type, 'text')
  assert.match(rendered[0].text, /开头三秒给结论/u)
  await close()
})
