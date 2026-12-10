/** 离线验证 AI 相关性筛选：用真实快照数据 + 假 llm 通道。 */
import { existsSync, readFileSync } from 'node:fs'

import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

/** 测试用的数据目录：默认 ~/.dsh/xianyu-hunter/data，可用 XIANYU_DATA_DIR 覆盖 */
const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN = resolve(HERE, '..')
const DATA =
  process.env.XIANYU_DATA_DIR ||
  resolve(process.env.DSH_HOME || join(homedir(), '.dsh'), 'xianyu-hunter', 'data')
import { classifyItems, parseClassifyPayload, buildClassifyMessages } from '../lib/relevance.js'

let pass = 0
let fail = 0
const check = (label, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`✓ ${label}${detail ? ' — ' + detail : ''}`) }
  else { fail += 1; console.log(`✗ ${label}${detail ? ' — ' + detail : ''}`) }
}

/* 1. JSON 解析：模型常见的几种包裹形式都要能处理 */
const cases = [
  ['{"results":[{"i":1,"relevant":true,"reason":"是工具"}]}', 1, true],
  ['```json\n{"results":[{"i":2,"relevant":false,"reason":"会员卡"}]}\n```', 2, false],
  ['好的，结果如下：\n{"results":[{"i":3,"relevant":false,"reason":"快递"}]}\n以上。', 3, false],
]
for (const [raw, i, expected] of cases) {
  const parsed = parseClassifyPayload(raw)
  check(`解析模型输出 #${i}`, parsed && parsed[0].i === i && parsed[0].relevant === expected,
    parsed ? JSON.stringify(parsed[0]) : 'null')
}
check('坏输入返回 null', parseClassifyPayload('模型胡说八道没有 JSON') === null)

/* 2. prompt 结构 */
const { system, user } = buildClassifyMessages('闲鱼客服', [{ title: '闲鱼客服工具' }, { title: '微博会员' }])
check('prompt 带判定标准', system.includes('相关') && system.includes('微博VIP会员'))
check('prompt 带两条标题', user.includes('1. 闲鱼客服工具') && user.includes('2. 微博会员'))

/* 3. 无 llm 时退回规则，不抛错 */
const realItems = (() => {
  const snap = resolve(DATA, 'snapshots-2026-12-10.jsonl')
  if (!existsSync(snap)) return []
  const lines = readFileSync(snap, 'utf8')
    .split(/\r?\n/).filter(Boolean)
  const rows = lines.map((l) => JSON.parse(l))
  const target = rows.filter((r) => r._keyword === '闲鱼客服').pop()
  return (target?.items || []).map((it) => ({ title: it.title, price: it.price }))
})()

const noLlm = await classifyItems(null, null, '闲鱼客服', realItems)
check('无 llm 时不抛错且走规则', noLlm.mode === 'rule' && noLlm.items.length === realItems.length,
  `mode=${noLlm.mode} 条数=${noLlm.items.length}`)
check('规则模式能剔除微博会员', noLlm.items.some((x) => !x.relevant && /微博|会员|快递/.test(x.reason)),
  noLlm.items.filter((x) => !x.relevant).slice(0, 2).map((x) => x.reason).join(' | '))

/* 4. 模型返回不合格 JSON → 也必须退回规则 */
const badLlm = {
  stream: async function* () {
    yield { type: 'text-delta', text: '我不会输出 JSON' }
  },
}
const badRoute = { provider: 'p', model: 'm' }
const badOut = await classifyItems(badLlm, badRoute, '闲鱼客服', realItems)
check('模型乱答时退回规则', badOut.mode === 'rule' && badOut.stats.byRule === realItems.length,
  `mode=${badOut.mode} byRule=${badOut.stats.byRule}`)

/* 5. 模型正常作答 → 采用 AI 结论 */
const goodLlm = {
  stream: async function* () {
    const results = realItems.map((it, k) => ({
      i: k + 1,
      relevant: !/微博|音乐|快递/.test(it.title),
      reason: /微博|音乐|快递/.test(it.title) ? '无关品类' : '同类工具',
    }))
    yield { type: 'text-delta', text: JSON.stringify({ results }) }
  },
}
const goodOut = await classifyItems(goodLlm, badRoute, '闲鱼客服', realItems)
check('AI 模式生效', goodOut.mode === 'ai' && goodOut.stats.byAi === realItems.length,
  `mode=${goodOut.mode} byAi=${goodOut.stats.byAi}`)
check('AI 剔除数被记录', goodOut.stats.dropped > 0,
  `剔除 ${goodOut.stats.dropped} / ${goodOut.stats.total}`)
check('AI 结果带理由', goodOut.items.every((x) => x.reason && x.reason.length > 0))

console.log(`\n=== 结果 ===`)
console.log(fail ? `失败: ${fail} [${pass} 通过]` : `全部通过（${pass} 项）`)
process.exit(fail ? 1 : 0)
