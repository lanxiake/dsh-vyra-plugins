// intent.js：共享后缀展开、规则意图、搜索词规范化、意图指纹、规则三分类。
import assert from 'node:assert/strict'
import {
  splitNeed, ruleIntent, ruleKeywords, normalizeIntent, normalizeKeywordPlan,
  intentHash, judgeByRule, titleTokens, MAX_KEYWORDS,
} from '../lib/intent.js'

/* 1. 拆需求：并列对象共享末尾的服务后缀 */
const SPLIT_CASES = [
  ['微信小程序、APP、网站代发布', ['微信小程序', 'APP', '网站'], '代发布'],
  ['微信小程序,APP/网站 代发布', ['微信小程序', 'APP', '网站'], '代发布'],
  ['闲鱼客服', ['闲鱼'], '客服'],
  ['抖音下载', ['抖音'], '下载'],
  ['小红书下载', ['小红书'], '下载'],
  ['闲鱼自动发货', ['闲鱼'], '自动发货'],
  ['AI短视频', ['AI短视频'], ''],
  ['代发布', [], '代发布'],
  ['客服', [], '客服'],
  ['我想做帮人把小程序上架的生意', ['我想做帮人把小程序上架的生意'], ''],
]
for (const [need, objects, core] of SPLIT_CASES) {
  assert.deepEqual(splitNeed(need), { objects, core }, `拆分：${need}`)
}

/* 2. 规则意图与搜索词 */
const dev = ruleIntent('微信小程序、APP、网站代发布')
assert.equal(dev.source, 'rule')
assert.equal(dev.form, 'service')
assert.ok(dev.coreSynonyms.includes('代上架'), '代发布的同义说法含代上架')
assert.ok(dev.mustHave.includes('代发布'))
assert.deepEqual(ruleKeywords(dev).map((k) => k.word), ['微信小程序代发布', 'APP代发布', '网站代发布'])
assert.ok(ruleKeywords(dev).every((k) => k.role === 'core' && k.enabled === true))
assert.equal(ruleIntent('小红书下载').form, 'tool')
assert.deepEqual(ruleKeywords(ruleIntent('AI短视频')).map((k) => k.word), ['AI短视频'])
const suffixOnly = ruleIntent('代发布')
assert.equal(suffixOnly.core, '代发布')
assert.deepEqual(suffixOnly.objects, [])
assert.deepEqual(ruleKeywords(suffixOnly).map((k) => k.word), ['代发布'], '只有核心服务时用核心服务本身作搜索词')

/* 3. 模型给的意图：中英字段都认，缺的补默认 */
const fromAi = normalizeIntent({ 核心服务: '代发布', 服务对象: '微信小程序、APP', 排除: ['源码', '源码'], form: 'bad' }, '需求', 'ai')
assert.equal(fromAi.core, '代发布')
assert.deepEqual(fromAi.objects, ['微信小程序', 'APP'])
assert.deepEqual(fromAi.exclude, ['源码'])
assert.equal(fromAi.form, 'service', 'form 非法时按核心词猜')
assert.equal(fromAi.source, 'ai')
assert.equal(normalizeIntent({ source: 'manual' }, 'x', 'ai').source, 'manual')

/* 4. 搜索词：去重、核心词在前、最多 5 个、中文角色 */
const plan = normalizeKeywordPlan([
  { word: '软著代办', 角色: '相邻' },
  { word: '小程序代上架', role: 'core', reason: '卖家常用' },
  '小程序代上架',
  'a',
  'APP代上架', '网站代上线', '应用商店上架',
])
assert.equal(MAX_KEYWORDS, 5)
assert.equal(plan.length, 5)
assert.equal(plan[0].word, '小程序代上架')
assert.equal(plan.find((k) => k.word === '软著代办').role, 'adjacent')
assert.ok(!plan.some((k) => k.word === 'a'), '少于 2 字的词丢弃')

/* 5. 意图指纹：顺序无关、内容敏感 */
const h1 = intentHash({ core: '代发布', objects: ['APP', '网站'], exclude: [] })
assert.equal(h1, intentHash({ core: '代发布', objects: ['网站', 'APP'], exclude: [] }))
assert.notEqual(h1, intentHash({ core: '代发布', objects: ['APP', '网站'], exclude: ['源码'] }))
assert.match(h1, /^[0-9a-f]{8}$/)

/* 6. 规则三分类 */
const intent = { ...dev, exclude: ['小程序源码', 'APP会员'] }
const JUDGE_CASES = [
  ['微信小程序代上架 个人企业都可', 'direct'],
  ['APP应用商店代上架 华为小米vivo', 'direct'],
  ['网站上线部署 代上线 包备案指导', 'direct'],
  ['小程序上架全流程视频教程', 'alternative'],
  ['代发布朋友圈广告 文案代写', 'alternative'],
  ['微信小程序源码 商城 带后台', 'irrelevant'],
  ['XX APP 会员 VIP 年卡', 'irrelevant'],
  ['【直充】新浪微博vip会员月卡', 'irrelevant'],
  ['二手笔记本电脑 9成新', 'irrelevant'],
]
for (const [title, expected] of JUDGE_CASES) {
  const j = judgeByRule(intent, title)
  assert.equal(j.class, expected, `${title} → ${j.class}（${j.reason}）`)
  assert.ok(j.reason, '每条都有理由')
}
assert.equal(judgeByRule(intent, '微信小程序源码 商城').hard, true, '排除项是高置信结论')

const kf = ruleIntent('闲鱼客服')
assert.equal(judgeByRule(kf, '闲鱼AI客服自动回复 24h').class, 'direct')
assert.equal(judgeByRule(kf, '微博会员直充 不用联系客服').class, 'irrelevant')
assert.equal(judgeByRule(ruleIntent('抖音下载'), '抖音视频批量下载软件').class, 'direct')
assert.equal(judgeByRule(ruleIntent('AI短视频'), 'AI短视频一键生成工具').class, 'direct')

/* 7. 写法参考用的标题词元（原 plan-ai.js 的 keywordTokens，行为不变） */
assert.deepEqual(titleTokens('闲鱼客服'), { strict: ['闲鱼客服'], loose: ['客服'] })
assert.deepEqual(titleTokens(''), { strict: [], loose: [] })

console.log('intent-test ok')
