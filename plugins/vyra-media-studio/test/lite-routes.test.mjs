import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'

import { createHandler, routeTable } from '../lib/routes.js'
import { studioRoutes } from '../lib/studio-routes.js'
import { createStudio } from '../lib/studio.js'
import { freshStore } from './helpers/studio-harness.mjs'

/** 组装一个只挂新路由的处理器，研究、写作、工作台都用桩。 */
async function setup() {
  const { store, close } = await freshStore()
  const studio = createStudio(store)
  const started = []
  const runner = {
    start: async (id) => { started.push(id); return { ok: true, status: 'running' } },
    isRunning: () => false,
  }
  const writer = { draft: async () => ({ ok: true }), revise: async () => ({ ok: true }), review: async () => ({ ok: true }) }
  const desk = { pack: async () => ({ ok: true }), collect: async () => ({ ok: true }), status: () => ({ installed: false, reason: '没装' }) }
  const reach = { probe: async () => ({ installed: true, channels: ['web'] }) }
  const definitions = studioRoutes({ studio, runner, writer, desk, reach })
  const handler = createHandler({ routes: routeTable(definitions), bindHost: () => '127.0.0.1' })

  /** 像浏览器一样发一次请求。 */
  async function call(method, path, body) {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
    Object.assign(req, { method, url: `/api/media-studio${path}`, headers: { host: '127.0.0.1:53801' }, destroy: () => {} })
    const state = { status: 0, body: '' }
    await handler(req, { writeHead: (status) => { state.status = status }, end: (text) => { state.body = text } })
    return { status: state.status, ...JSON.parse(state.body) }
  }
  return { definitions, call, started, close }
}

test('routes · 没有重复的「方法 + 路径」', async () => {
  const { definitions, close } = await setup()
  const keys = definitions.map(([method, path]) => `${method} ${path}`)
  assert.equal(new Set(keys).size, keys.length)
  await close()
})

test('routes · 记灵感时打开立即研究，会建作品并开始研究', async () => {
  const { call, started, close } = await setup()
  const answer = await call('POST', '/inspirations', { text: '用 AI 写周报', research: true })
  assert.equal(answer.status, 200)
  assert.equal(answer.ok, true)
  assert.ok(answer.work.id)
  assert.equal(answer.item.workId, answer.work.id)
  assert.deepEqual(answer.research, { ok: true, status: 'running' })
  assert.deepEqual(started, [answer.work.id])

  const plain = await call('POST', '/inspirations', { text: '只是记一下' })
  assert.equal(plain.ok, true)
  assert.equal(plain.work, undefined)
  assert.equal(started.length, 1)
  await close()
})

test('routes · 空灵感返回业务错误而不是 HTTP 错误', async () => {
  const { call, close } = await setup()
  const answer = await call('POST', '/inspirations', { text: '' })
  assert.equal(answer.status, 200)
  assert.equal(answer.ok, false)
  await close()
})

test('routes · 灵感列表、转作品、读作品', async () => {
  const { call, close } = await setup()
  const added = await call('POST', '/inspirations', { text: '小红书标题', tags: '标题' })
  const list = await call('GET', '/inspirations?q=%E6%A0%87%E9%A2%98')
  assert.equal(list.items.length, 1)
  assert.deepEqual(list.tags, [{ tag: '标题', count: 1 }])

  const work = await call('POST', `/inspirations/${added.item.id}/work`, {})
  assert.equal(work.ok, true)
  const read = await call('GET', `/works/${work.item.id}`)
  assert.equal(read.item.topic, '小红书标题')
  assert.equal(read.running, false)
  assert.equal((await call('GET', '/works/nope')).ok, false)
  await close()
})

test('routes · 设置、状态和总览', async () => {
  const { call, close } = await setup()
  assert.equal((await call('PATCH', '/settings', { research: { sources: [] } })).ok, false)
  const saved = await call('PATCH', '/settings', { profile: { who: '我' } })
  assert.equal(saved.settings.profile.who, '我')
  assert.equal((await call('GET', '/settings')).settings.profile.who, '我')
  const status = await call('GET', '/settings/status')
  assert.equal(status.reach.installed, true)
  assert.equal(status.desk.installed, false)
  await call('POST', '/inspirations', { text: '一条' })
  assert.equal((await call('GET', '/overview')).counts.inspirations, 1)
  await close()
})

test('routes · 经验的增删', async () => {
  const { call, close } = await setup()
  const added = await call('POST', '/lessons', { text: '开头三秒给结论', kind: 'keep' })
  assert.equal(added.ok, true)
  assert.equal((await call('GET', '/lessons')).items.length, 1)
  assert.equal((await call('DELETE', `/lessons/${added.item.id}`)).ok, true)
  await close()
})
