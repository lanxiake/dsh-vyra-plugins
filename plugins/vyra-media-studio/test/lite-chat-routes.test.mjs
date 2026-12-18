import { test } from 'node:test'
import assert from 'node:assert/strict'

import { CHAT_KEY, CHAT_TITLE, chatRoutes } from '../lib/api.js'

/** 路由表转成「方法 路径」到 handler 的映射。 */
function table(chat) {
  return Object.fromEntries(chatRoutes(chat).map(([method, path, handler]) => [`${method} ${path}`, handler]))
}

test('chat routes · 六条路由都在', () => {
  assert.deepEqual(Object.keys(table(undefined)).sort(), [
    'GET /chat/sessions', 'GET /chat/state', 'POST /chat/reset', 'POST /chat/send', 'POST /chat/stop', 'POST /chat/use',
  ])
})

test('chat routes · 没有会话服务时如实回答不可用', async () => {
  for (const handler of Object.values(table(undefined))) {
    const answer = await handler({ body: {}, query: {} })
    assert.equal(answer.ok, false)
    assert.equal(answer.unavailable, true)
  }
})

test('chat routes · 所有调用都落在同一个固定会话上', async () => {
  const seen = []
  const record = (name) => async (...args) => { seen.push([name, ...args]); return { ok: true } }
  const chat = {
    state: record('state'), send: record('send'), stop: record('stop'),
    reset: record('reset'), list: record('list'), use: record('use'),
  }
  const routes = table(chat)
  await routes['GET /chat/state']({ query: {} })
  await routes['POST /chat/send']({ body: { text: '你好' } })
  await routes['POST /chat/use']({ body: { sessionId: 's1' } })
  await routes['POST /chat/stop']({ body: {} })
  assert.deepEqual(seen, [
    ['state', CHAT_KEY, CHAT_TITLE],
    ['send', CHAT_KEY, CHAT_TITLE, '你好'],
    ['use', CHAT_KEY, 's1'],
    ['stop', CHAT_KEY],
  ])
})

test('chat routes · 会话服务抛错时变成可读的失败', async () => {
  const chat = { state: async () => { throw new Error('会话断了') } }
  const answer = await table(chat)['GET /chat/state']({ query: {} })
  assert.deepEqual(answer, { ok: false, errors: ['会话断了'] })
})
