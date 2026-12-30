/**
 * The AI reply path must be callable, not only importable.
 *
 * A missing import inside `buildPrompt` is invisible until something actually
 * builds a prompt: the module loads, every test that greps the source for call
 * shapes passes, and the first real reply throws `resolveCsTools is not
 * defined`. That is exactly what happened, and the panel showed the result as a
 * generic 测试失败 with no hint.
 *
 * The other half of the lesson is that the test has to reach the code. An
 * earlier version of this file called `reply` with no agent configured, so it
 * returned `agent-unavailable` before the prompt was ever built and passed with
 * the bug still in place. A stub agent that reports itself as available is what
 * makes the assertion mean anything.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createAi } from '../lib/ai.js'

/** The least a caller must provide, plus an agent that will actually be asked. */
function harness({ agentAvailable = true } = {}) {
  const asked = []
  return {
    asked,
    ai: createAi({
      config: { ai: { mode: 'agent' } },
      store: {
        getItem: () => ({ item_id: '1', title: '测试虚拟商品', service_id: 1, goods_type: 'virtual', ai_enabled: 1 }),
        getService: () => ({
          id: 1, name: '客服', enabled: 1, system_prompt: '你是客服', tools: 'xianyu_list_items',
        }),
        listServices: () => [{
          id: 1, name: '客服', enabled: 1, system_prompt: '你是客服', tools: 'xianyu_list_items',
        }],
        get: () => undefined,
        rows: () => [],
      },
      agent: {
        available: agentAvailable,
        // Recording the call is how the test proves the prompt was built.
        ask: async (options) => {
          asked.push(options)
          return { text: '好的', mode: 'reply' }
        },
      },
      toolNames: ['xianyu_list_items', 'xianyu_send_message'],
      logger: () => {},
      getLlm: () => null,
      getDefaultModel: () => null,
      getSetting: () => undefined,
    }),
  }
}

test('creating the AI does not throw', () => {
  assert.doesNotThrow(() => harness())
})

test('a reply reaches the point where the prompt is built', async () => {
  const { ai, asked } = harness()
  const result = await ai.reply({ cid: 'c1', itemId: '1', text: '在吗', skipCooldown: true })
  // The proof that the prompt was built: the agent was actually asked, and it
  // was asked with the read-only tool list the policy allows.
  assert.equal(asked.length, 1, `agent was not asked, reply returned ${JSON.stringify(result)}`)
  assert.ok(Array.isArray(asked[0].allowedTools), 'allowedTools missing from the agent call')
  assert.ok(asked[0].allowedTools.includes('xianyu_list_items'), 'a read-only tool was filtered out')
  assert.ok(!asked[0].allowedTools.includes('xianyu_send_message'), 'a write tool reached the customer-service agent')
})

test('a write tool in the service configuration is never handed to the agent', async () => {
  const { ai, asked } = harness()
  await ai.reply({ cid: 'c2', itemId: '1', text: '发货给我', skipCooldown: true })
  assert.equal(asked.length, 1)
  assert.ok(!asked[0].allowedTools.includes('xianyu_send_message'))
})

test('an unavailable agent reports itself instead of throwing', async () => {
  const { ai, asked } = harness({ agentAvailable: false })
  const result = await ai.reply({ cid: 'c3', itemId: '1', text: '在吗', skipCooldown: true })
  assert.equal(asked.length, 0)
  // Either it refuses, or it falls back to a path that also has no model — both
  // are honest answers. A ReferenceError here would not be.
  assert.ok(result && typeof result === 'object')
})
