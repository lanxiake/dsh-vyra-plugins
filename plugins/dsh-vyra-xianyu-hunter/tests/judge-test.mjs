// relevance.judgeItems：按课题完整意图三分类；模型失败 / 漏答 / 乱答都退回规则。
import assert from 'node:assert/strict'
import { buildJudgeMessages, parseJudgePayload, judgeItems } from '../lib/relevance.js'
import { ruleIntent } from '../lib/intent.js'

const intent = { ...ruleIntent('微信小程序、APP、网站代发布'), exclude: ['小程序源码'] }
const items = [
  { itemId: 'a', title: '微信小程序代上架 个人企业都可' },
  { itemId: 'b', title: '小程序上架全流程视频教程' },
  { itemId: 'c', title: '微信小程序源码 商城 带后台' },
]
const route = { provider: 'p', model: 'm' }

/** 假模型通道：reply 可以是字符串、Error 或返回它们的函数 */
function llmOf(reply) {
  return {
    calls: 0,
    stream() {
      this.calls += 1
      const out = typeof reply === 'function' ? reply() : reply
      return (async function* () {
        if (out instanceof Error) throw out
        yield { type: 'text-delta', text: out }
      })()
    },
  }
}

/* 1. 提示词带完整意图，而不是单个词 */
const { system, user } = buildJudgeMessages(intent, items)
assert.ok(system.includes('direct') && system.includes('alternative') && system.includes('irrelevant'))
assert.ok(user.includes('需求原文：微信小程序、APP、网站代发布'))
assert.ok(user.includes('核心服务：代发布'))
assert.ok(user.includes('服务对象：微信小程序、APP、网站'))
assert.ok(user.includes('排除：小程序源码'))
assert.ok(user.includes('1. 微信小程序代上架'))

/* 2. 解析：包裹格式能抠、未知分类丢弃、坏输入 null */
const parsed = parseJudgePayload('```json\n{"results":[{"i":1,"class":"direct","reason":"代上架"},{"i":2,"class":"maybe"}]}\n```')
assert.deepEqual(parsed, [{ i: 1, class: 'direct', reason: '代上架' }])
assert.equal(parseJudgePayload('没有 JSON'), null)
assert.equal(parseJudgePayload('{"results":[{"i":1,"class":"nope"}]}'), null)

/* 3. 没有模型 → 规则 */
const noLlm = await judgeItems(null, null, intent, items)
assert.equal(noLlm.mode, 'rule')
assert.deepEqual(noLlm.items.map((x) => x.class), ['direct', 'alternative', 'irrelevant'])
assert.deepEqual(noLlm.stats, { total: 3, direct: 1, alternative: 1, irrelevant: 1, byAi: 0, byRule: 3 })
assert.equal(noLlm.items[0].itemId, 'a', '原字段保留')

/* 4. 模型正常作答 → 用模型结论 */
const good = llmOf(JSON.stringify({ results: [
  { i: 1, class: 'direct', reason: '代上架服务' },
  { i: 2, class: 'direct', reason: '含代上架' },
  { i: 3, class: 'irrelevant', reason: '卖源码' },
] }))
const aiOut = await judgeItems(good, route, intent, items)
assert.equal(aiOut.mode, 'ai')
assert.deepEqual(aiOut.items.map((x) => [x.class, x.judgeMode]), [['direct', 'ai'], ['direct', 'ai'], ['irrelevant', 'ai']])

/* 5. 模型漏答 → 漏的那条用规则补 */
const partial = await judgeItems(llmOf('{"results":[{"i":1,"class":"direct","reason":"是"}]}'), route, intent, items)
assert.equal(partial.mode, 'ai')
assert.deepEqual(partial.items.map((x) => x.judgeMode), ['ai', 'rule', 'rule'])

/* 6. 模型抛错 / 乱答 → 整批规则 */
const thrown = await judgeItems(llmOf(new Error('boom')), route, intent, items)
assert.equal(thrown.mode, 'rule')
const garbage = await judgeItems(llmOf('我不会 JSON'), route, intent, items)
assert.equal(garbage.stats.byRule, 3)

console.log('judge-test ok')
