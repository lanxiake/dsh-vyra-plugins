// 每日自检：用一个假 agent 真跑一轮，确认「AI 还能回话」。
// 重点不是测 agent 本身，而是测 createAi 有没有把结论正确翻译成 ok/reason，
// 以及失败时上层能不能据此报警。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createAi } from '../lib/ai.js'
import { formatSelfCheck } from '../lib/selfcheck.js'

const store = {
  listServices: () => [{ id: 1, name: '默认客服', enabled: 1, skills: '', system_prompt: '' }],
  getItem: () => null,
  listChatsFromDb: () => [],
  recentChatMessages: () => [],
}

function fakeAgent(result) {
  return {
    available: true,
    agentPreset: '',
    builtin: false,
    provider: '',
    model: null,
    async ask() { return result },
    async disposeAll() {},
  }
}

test('自检通过：agent 交回文本 → ok', async () => {
  const ai = createAi({ config: { ai: { enabled: true, mode: 'dsh' } }, store, agent: fakeAgent({ text: '在的', mode: 'reply' }), logger: () => {}, toolNames: [] })
  const r = await ai.selfCheck()
  assert.equal(r.ok, true)
  assert.ok(r.ms >= 0)
})

test('自检失败：空回复 → 带 reason', async () => {
  const ai = createAi({ config: { ai: { enabled: true, mode: 'dsh' } }, store, agent: fakeAgent({ text: null, error: 'empty-reply', detail: 'route=default' }), logger: () => {}, toolNames: [] })
  const r = await ai.selfCheck()
  assert.equal(r.ok, false)
  assert.equal(r.reason, 'empty-reply')
  // 这条要能直接拿去发通知
  assert.match(formatSelfCheck(r), /自检失败/)
})

test('自检失败：agent 抛异常也不崩', async () => {
  const boom = { available: true, agentPreset: '', builtin: false, provider: '', model: null, async ask() { throw new Error('heartbeat lost') }, async disposeAll() {} }
  const ai = createAi({ config: { ai: { enabled: true, mode: 'dsh' } }, store, agent: boom, logger: () => {}, toolNames: [] })
  const r = await ai.selfCheck()
  assert.equal(r.ok, false)
  assert.equal(r.reason, 'exception')
  assert.match(String(r.detail), /heartbeat lost/)
})

test('agent 不可用时自检不谎报通过', async () => {
  // createAi 的开关是「agent 可用 / 宿主 llm / 直连 api」任一成立。
  // 单测里只给一个 available=false 的 agent，另外两条都没配，结果必须是「不可用」，
  // 而不是真的去 ask 一个不存在的 agent。
  const dead = { available: false, agentPreset: '', builtin: false, provider: '', model: null, async ask() { return { text: 'x' } }, async disposeAll() {} }
  const ai = createAi({ config: { ai: { enabled: true, mode: 'dsh' } }, store, agent: dead, logger: () => {}, toolNames: [] })
  assert.equal(ai.enabled, false)
  const r = await ai.selfCheck()
  assert.equal(r.ok, false)
  // 具体 reason 取决于内部判定顺序：要么整体不可用，要么明确 agent 不可用。
  assert.ok(['ai-disabled', 'agent-unavailable'].includes(r.reason), `unexpected reason ${r.reason}`)
})
