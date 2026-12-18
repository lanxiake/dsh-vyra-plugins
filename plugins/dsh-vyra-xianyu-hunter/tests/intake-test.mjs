// intake.js：立题提示词要教会模型共享后缀；解析要能补齐模型漏掉的字段。
import assert from 'node:assert/strict'
import { buildIntakeMessages, parseIntake, ruleIntake } from '../lib/intake.js'

const need = '微信小程序、APP、网站代发布'

const { system, user } = buildIntakeMessages(need)
assert.ok(system.includes('共享'), '提示词讲共享后缀')
assert.ok(system.includes('不能被拆散'), '提示词禁止拆散核心服务')
assert.ok(system.includes('最多 5 个'), '搜索词上限 5')
assert.ok(user.includes(need))

const raw = `好的：\n\`\`\`json\n${JSON.stringify({
  core: '代发布',
  coreSynonyms: ['代上架', '代上线'],
  objects: ['微信小程序', 'APP', '网站'],
  form: 'service',
  mustHave: '替别人把成品发布上架',
  alternatives: ['上架教程'],
  exclude: ['小程序源码'],
  buyer: '个人开发者',
  keywords: [
    { word: '小程序代上架', role: 'core', reason: '卖家常用说法' },
    { word: 'APP代上架', role: 'core' },
    { word: '软著代办', role: 'adjacent' },
    { word: '小程序代上架', role: 'core' },
  ],
})}\n\`\`\``
const parsed = parseIntake(raw, need)
assert.equal(parsed.intent.source, 'ai')
assert.equal(parsed.intent.need, need)
assert.equal(parsed.intent.core, '代发布')
assert.deepEqual(parsed.intent.exclude, ['小程序源码'])
assert.deepEqual(parsed.keywords.map((k) => k.word), ['小程序代上架', 'APP代上架', '软著代办'])
assert.equal(parsed.keywords[2].role, 'adjacent')

const thin = parseIntake('{"core":"代发布"}', need)
assert.deepEqual(thin.intent.objects, ['微信小程序', 'APP', '网站'], '模型漏了服务对象 → 用规则补')
assert.deepEqual(thin.keywords.map((k) => k.word), ['微信小程序代发布', 'APP代发布', '网站代发布'], '模型漏了搜索词 → 用规则补')

assert.equal(parseIntake('不是 JSON', need), null)
assert.equal(parseIntake('{坏的 json}', need), null)

const rule = ruleIntake(need)
assert.equal(rule.intent.source, 'rule')
assert.equal(rule.keywords.length, 3)

console.log('intake-test ok')
