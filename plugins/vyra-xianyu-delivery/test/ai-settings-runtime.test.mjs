// 规则闸配置的运行时生效与持久化。
// 这条链路以前一直是断的：index.js 读 ai.handoffKeywords，ai 没导出；
// 面板改了配置也没有写回的地方。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createAi } from '../lib/ai.js'

const store = {
  listServices: () => [{ id: 1, name: '客服', enabled: 1, skills: '', system_prompt: '' }],
  getItem: () => null,
}
const fakeAgent = {
  available: true, agentPreset: '', builtin: false, provider: '', model: null,
  async ask() { return { text: 'ok', mode: 'reply' } },
  async disposeAll() {},
}

test('面板改关键词：立刻生效，不必重启', () => {
  const ai = createAi({ config: { ai: {} }, store, agent: fakeAgent, logger: () => {}, toolNames: [] })
  assert.equal(ai.handoffKeywords, undefined)
  ai.setHandoffKeywords('退款, 投诉，维权')
  assert.deepEqual(ai.handoffKeywords, ['退款', '投诉', '维权'])
  // 清空 = 恢复默认表
  ai.setHandoffKeywords('')
  assert.equal(ai.handoffKeywords, undefined)
})

test('面板改策略：ask / log，其它一律回落默认', () => {
  const ai = createAi({ config: { ai: {} }, store, agent: fakeAgent, logger: () => {}, toolNames: [] })
  assert.equal(ai.askOwnerPolicy, 'ask')
  ai.setAskOwnerPolicy('log')
  assert.equal(ai.askOwnerPolicy, 'log')
  ai.setAskOwnerPolicy('乱写')
  assert.equal(ai.askOwnerPolicy, 'ask')
})

test('重启后从库里读回（getSetting 优先于配置默认值）', () => {
  const persisted = {
    'ai.handoffKeywords': '退货 差价',
    'ai.askOwnerPolicy': 'log',
  }
  const ai = createAi({
    config: { ai: {} },
    store,
    agent: fakeAgent,
    logger: () => {},
    toolNames: [],
    getSetting: (key) => persisted[key] || '',
  })
  assert.deepEqual(ai.handoffKeywords, ['退货', '差价'])
  assert.equal(ai.askOwnerPolicy, 'log')
})

test('库里没值时回落到配置文件的默认', () => {
  const ai = createAi({
    config: { ai: { handoffKeywords: ['退款'], askOwnerPolicy: 'ask' } },
    store,
    agent: fakeAgent,
    logger: () => {},
    toolNames: [],
    getSetting: () => '',
  })
  assert.deepEqual(ai.handoffKeywords, ['退款'])
  assert.equal(ai.askOwnerPolicy, 'ask')
})
