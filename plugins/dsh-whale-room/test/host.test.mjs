import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHostBridge } from '../src/client/host.js'

/* ---------------------------------------------------------- 宿主适配层 */

/**
 * 假 ctx：可以注入任意服务，也可以什么都不给。
 * 这个测试的价值在于——**每一个方法在宿主 API 缺失时都要优雅降级**，
 * 不能抛、不能卡住。
 */

test('ctx 为 null 时所有方法都返回 ok:false，而不是抛异常', async () => {
  const host = createHostBridge(null)
  for (const fn of ['listSessions', 'listSubagents', 'listPlugins', 'openSettings', 'openMarket', 'newSession', 'openSession']) {
    const r = await host[fn]()
    assert.equal(r.ok, false, `${fn} 应该失败但没失败`)
    assert.ok(typeof r.error === 'string' && r.error.length > 0, `${fn} 应该给出错误原因`)
  }
})

test('sendMessage 在没有 inputActions 时返回 ok:false', async () => {
  const host = createHostBridge(null)
  const r = await host.sendMessage('你好')
  assert.equal(r.ok, false)
})

test('sendMessage 必须先 setDraft 再 submit', async () => {
  const calls = []
  const ctx = {
    get: (name) => name === 'inputActions'
      ? {
          setDraft: (t) => calls.push(['setDraft', t]),
          submit: () => calls.push(['submit']),
        }
      : null,
  }
  const host = createHostBridge(ctx)
  const r = await host.sendMessage('测试消息')
  assert.equal(r.ok, true)
  // 顺序很关键：先 submit 会发空消息
  assert.deepEqual(calls, [['setDraft', '测试消息'], ['submit']])
})

test('listSessions 把各种字段名归一化', async () => {
  const ctx = {
    get: (name) => name === 'sessions'
      ? {
          list: async () => [
            { id: 'a', title: '会话 A', updatedAt: 1000, active: true },
            { sessionId: 'b', name: '会话 B', mtime: 2000 },
            { id: 'c', preview: '预览 C' },
          ],
        }
      : null,
  }
  const host = createHostBridge(ctx)
  const r = await host.listSessions()
  assert.equal(r.ok, true)
  assert.equal(r.value.length, 3)
  assert.deepEqual(r.value[0], { id: 'a', title: '会话 A', updatedAt: 1000, active: true })
  assert.equal(r.value[1].id, 'b')
  assert.equal(r.value[1].title, '会话 B')
  assert.equal(r.value[2].title, '预览 C')
})

test('listSubagents 把 activity 映射成 running 布尔值', async () => {
  const ctx = {
    projection: async (name) => name === 'subagentCatalog'
      ? {
          items: [
            { id: 's1', name: '小工匠', role: '写代码', activity: 'running' },
            { id: 's2', name: '小画家', role: '画图', activity: 'inactive' },
          ],
        }
      : null,
  }
  const host = createHostBridge(ctx)
  const r = await host.listSubagents()
  assert.equal(r.ok, true)
  assert.equal(r.value[0].running, true)
  assert.equal(r.value[1].running, false)
})

test('服务方法抛异常时不影响结果形状', async () => {
  const ctx = {
    get: () => ({
      list: () => { throw new Error('boom') },
    }),
  }
  const host = createHostBridge(ctx)
  const r = await host.listSessions()
  assert.equal(r.ok, false)
  assert.match(r.error, /boom/)
  assert.deepEqual(r.value, [], '失败时 value 应该是空数组，不是 undefined')
})

test('focusInput / isInputFocused 在没有 DOM 时不抛', () => {
  const host = createHostBridge(null)
  assert.doesNotThrow(() => host.focusInput())
  assert.equal(host.isInputFocused(), false)
  assert.doesNotThrow(() => host.blurInput())
})

test('label 总是返回 fallback', () => {
  const host = createHostBridge(null)
  assert.equal(host.label('whatever', '兜底文案'), '兜底文案')
  assert.equal(host.label('whatever'), '')
})