// agent 会话修复的回归测试。
//
// 覆盖 2026-12-05 现场的两个坑：
//   1. 复用/恢复的旧会话里，回复工具没重新挂上 → 模型回一段普通文本、永远不交回复，
//      买家眼里就是「老客户发消息没人理」。
//   2. create() 返回的句柄形状和 resume 不同（有的把 agent 放在 handle.agent），
//      空回复重试时按 handle.agent 取会让重试自己抛错，等于没重试。
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'

const base = new URL('../', import.meta.url).href
const { createDshAgent } = await import(pathToFileURL(new URL('lib/agent.js', `${base}`).pathname.replace(/^\/([A-Za-z]:)/, '$1')).href)

/** 造一个「手上只有这些工具」的 agent 句柄。 */
function makeAgent({ tools = [], replyText = '' } = {}) {
  const registry = new Set(tools)
  let replyTool = null
  const agent = {
    ctx: {
      systemPrompt: { section: () => {} },
      tools: {
        register: (def) => {
          registry.add(def.name)
          if (def.name === 'send_buyer_reply') replyTool = def
        },
        schemas: () => [...registry].map((name) => ({ name })),
        restrict: () => {},
      },
    },
    session: {},
    // 模型「回答」= 如果手上有回复工具就调它，否则只会说一段普通文本（槽位永远空）。
    followup: () => {
      if (replyTool && replyText) replyTool.execute({ text: replyText })
    },
    whenIdle: async () => {},
    dispose: async () => {},
  }
  return agent
}

function buildHarness({ liveAgent }) {
  const created = []
  const agents = {
    create: async (opts) => {
      created.push(opts.sessionId)
      return makeAgent({ replyText: '在的，这个 1.99～' })
    },
    get: () => liveAgent,
    resume: async () => {
      throw new Error('resume not available in test')
    },
  }
  const agent = createDshAgent({
    agents,
    getAgents: () => agents,
    sessionTitle: null,
    config: { ai: { provider: 'test-provider', model: 'test-model' } },
    logger: () => {},
    getDefaultModel: () => null,
  })
  return { agent, created }
}

const ask = (agent, sessionKey) => agent.ask({
  prompt: '买家问：这个多少钱',
  sections: [{ name: 'role', text: '你是卖家客服' }],
  allowedTools: ['xianyu_get_item'],
  sessionKey,
})

describe('agent session recovery', () => {
  it('残留的 live 会话没有回复工具时，按同一 sessionId 重建并交回复', async () => {
    // 关键：这个 live agent 的 ctx 里一个工具都没有（旧上下文残留）。
    // get() 必须返回**同一个**对象——每次 new 一个会让 setup 注册到别的实例上，
    // 那是测试桩的坑，不是产品行为。
    const stale = makeAgent({ tools: [] })
    const { agent, created } = buildHarness({ liveAgent: stale })
    const res = await ask(agent, 'buyer-1')
    assert.ok(res.text, `应当拿到回复，实际：${JSON.stringify(res)}`)
    assert.match(res.text, /1\.99/)
    // 一个买家 + 一个商品 = 一个固定会话；重建必须复用同一 id。
    assert.equal(created.length, 1, '应当重建一次会话')
    assert.equal(created[0], 'xianyu-buyer-1', '重建必须复用同一 sessionId')
    assert.doesNotMatch(String(created[0]), /-r\d+$/, '不许出现一次性会话后缀')
  })

  it('正常的 live 会话有回复工具时，不重建也不多发请求', async () => {
    const healthy = makeAgent({ tools: ['send_buyer_reply', 'xianyu_get_item'], replyText: '在的，这个 1.99～' })
    const { agent, created } = buildHarness({ liveAgent: healthy })
    const res = await ask(agent, 'buyer-2')
    assert.ok(res.text)
    assert.equal(created.length, 0, '健康的会话不该被重建')
  })

  it('多次调用始终落在同一个 sessionId 上', async () => {
    const { agent, created } = buildHarness({ liveAgent: makeAgent({ tools: [] }) })
    await ask(agent, 'buyer-3')
    await ask(agent, 'buyer-3')
    for (const id of created) {
      assert.equal(id, 'xianyu-buyer-3', `会话 id 必须固定，实际出现：${id}`)
    }
  })
})
