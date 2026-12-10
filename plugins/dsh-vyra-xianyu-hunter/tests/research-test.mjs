/** 深度研究流程测试：用假的 llm 和假的搜索，验证编排逻辑。 */
import { runResearch } from '../lib/research-runner.js'
import { normalizeKeywords, dedupeItems, parseJsonBlock, renderReportMarkdown, MAX_KEYWORDS } from '../lib/research.js'

let pass = 0
let fail = 0
const check = (label, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`✓ ${label}${detail ? ' — ' + detail : ''}`) }
  else { fail += 1; console.log(`✗ ${label}${detail ? ' — ' + detail : ''}`) }
}

/* ---- 纯函数 ---- */
check('搜索词上限是 3', MAX_KEYWORDS === 3)

const norm = normalizeKeywords([
  { 词: '闲鱼自动回复', 理由: '直白', 优先级: 1 },
  { 词: '闲鱼自动回复', 理由: '重复', 优先级: 2 },
  { 词: '闲鱼客服机器人', 理由: '换说法', 优先级: 2 },
  { 词: '闲鱼多开', 理由: '相邻', 优先级: 3 },
  { 词: '第四个词', 理由: '应该被截掉', 优先级: 4 },
])
check('去重 + 限 3 个', norm.length === 3, norm.map((k) => k.word).join(' / '))
check('按优先级排序', norm[0].word === '闲鱼自动回复' && norm[1].word === '闲鱼客服机器人')
check('每个词带理由', norm.every((k) => k.reason.length > 0))

const deduped = dedupeItems([
  { keyword: '词A', items: [{ itemId: '1', title: 'T1', want: 10 }, { itemId: '2', title: 'T2', want: 20 }] },
  { keyword: '词B', items: [{ itemId: '2', title: 'T2', want: 20 }, { itemId: '3', title: 'T3', want: 30 }] },
])
check('按 itemId 去重', deduped.length === 3, `${deduped.length} 条`)
const item2 = deduped.find((x) => x.itemId === '2')
check('记录命中词', item2.hitKeywords.length === 2, item2.hitKeywords.join('/'))
check('命中多的排前面（item2 命中 2 个词）', deduped[0].itemId === '2', deduped.map((d) => `${d.itemId}:${d.hitCount}`).join(' '))

check('解析裸 JSON', parseJsonBlock('{"a":1}')?.a === 1)
check('解析带包裹的 JSON', parseJsonBlock('```json\n{"a":2}\n```')?.a === 2)
check('坏输入返回 null', parseJsonBlock('没有 json') === null)

/* ---- 完整流程（假 llm + 假搜索） ---- */
const calls = []
const fakeLlm = {
  stream: ({ system }) => {
    calls.push(system.slice(0, 12))
    const isUnderstand = system.includes('拆成最多')
    const text = isUnderstand
      ? JSON.stringify({
          核心需求: '闲鱼自动回复工具',
          目标买家: '有客服压力的闲鱼卖家',
          搜索词: [
            { 词: '闲鱼自动回复', 理由: '最直白', 优先级: 1 },
            { 词: '闲鱼客服机器人', 理由: '换说法', 优先级: 2 },
          ],
          排除项: ['微博会员'],
        })
      : '## 结论\n这个需求值得做，供给 100 条、想要密度 50。\n\n## 关键洞察\n- 需求在涨（+30%）'
    return (async function* () {
      yield { type: 'text-delta', text }
    })()
  },
}

const fakeCollect = async (keyword) => {
  if (keyword === '闲鱼客服机器人') {
    return { items: [{ itemId: 'B1', title: '客服机器人', want: 50, price: 5 }], supply: 100 }
  }
  return {
    items: [
      { itemId: 'A1', title: '闲鱼自动回复工具', want: 100, price: 3 },
      { itemId: 'A2', title: '闲鱼客服助手', want: 20, price: 8 },
    ],
    supply: 200,
  }
}

const steps = []
const result = await runResearch(
  '我想卖能自动回复买家的闲鱼工具',
  { llm: fakeLlm, route: { provider: 'p', model: 'm' }, collect: fakeCollect },
  (step, state, detail) => steps.push({ step, state, detail }),
)

check('研究返回结果', Boolean(result))
check('理解出核心需求', result.understood.core === '闲鱼自动回复工具', result.understood.core)
check('按 AI 给的词搜索', result.keywords.length === 2, result.keywords.map((k) => k.word).join(' / '))
check('去重后 3 条（A1/A2/B1）', result.items.length === 3, result.items.map((i) => i.itemId).join(','))
check('生成 AI 报告正文', result.aiText.includes('## 结论'), `${result.aiText.length} 字`)
check('生成 markdown', result.markdown.includes('# 闲鱼深度研究') && result.markdown.includes('搜索词对比'))
check('四步都回报了进度', ['understand', 'search', 'dedupe', 'analyze'].every((s) => steps.some((x) => x.step === s)),
  steps.map((s) => `${s.step}:${s.state}`).join(' '))
check('调了 2 次模型（理解 + 汇总）', calls.length === 2, String(calls.length))

/* ---- 单个词失败不中断 ---- */
const partial = await runResearch(
  '测试',
  {
    llm: fakeLlm,
    route: { provider: 'p', model: 'm' },
    collect: async (kw) => {
      if (kw === '闲鱼自动回复') throw new Error('搜索失败')
      return { items: [{ itemId: 'X1', title: 'X', want: 1 }], supply: 10 }
    },
  },
  () => {},
)
check('单词失败仍能出结果', partial.items.length === 1, partial.items.map((i) => i.itemId).join(','))

/* ---- 全部失败要报错 ---- */
let threw = false
try {
  await runResearch(
    '测试',
    { llm: fakeLlm, route: { provider: 'p', model: 'm' }, collect: async () => { throw new Error('全挂') } },
    () => {},
  )
} catch {
  threw = true
}
check('全部搜索失败时抛错', threw)

/* ---- 模型不给搜索词要报错 ---- */
const dumbLlm = {
  stream: () => (async function* () { yield { type: 'text-delta', text: '{"核心需求":"x","搜索词":[]}' } })(),
}
let threw2 = false
try {
  await runResearch('测试', { llm: dumbLlm, route: { provider: 'p', model: 'm' }, collect: fakeCollect }, () => {})
} catch (e) {
  threw2 = /搜索词/.test(String(e.message))
}
check('模型没给搜索词时明确报错', threw2)

console.log('\n=== 结果 ===')
console.log(fail ? `失败: ${fail} [${pass} 通过]` : `全部通过（${pass} 项）`)
process.exit(fail ? 1 : 0)
