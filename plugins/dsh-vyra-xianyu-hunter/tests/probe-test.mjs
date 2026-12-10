/** 预检逻辑测试：没货的词不能建对象。 */
import { probeKeywords, judgePayload, MIN_ITEMS } from '../lib/probe.js'

let pass = 0
let fail = 0
const check = (label, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`✓ ${label}${detail ? ' — ' + detail : ''}`) }
  else { fail += 1; console.log(`✗ ${label}${detail ? ' — ' + detail : ''}`) }
}

/* judgePayload */
const many = judgePayload({ items: Array.from({ length: 30 }, (_, i) => ({ title: `t${i}` })), reported_match_count: 1000 })
check('30 条 → 有货', many.ok === true && many.count === 30, many.note)

const none = judgePayload({ items: [], reported_match_count: 0 })
check('0 条 → 没货', none.ok === false, none.note)

const few = judgePayload({ items: [{ title: 'a' }, { title: 'b' }] })
check(`少于 ${MIN_ITEMS} 条 → 没货`, few.ok === false, few.note)

const empty = judgePayload(null)
check('空 payload → 没货', empty.ok === false, empty.note)

/* 历史优先：有快照就不搜索 */
let searchCalls = 0
const withHistory = await probeKeywords(
  ['有历史', '没历史'],
  {
    snapshotOf: (w) => (w === '有历史' ? { items: Array.from({ length: 30 }, () => ({})) } : null),
    search: async (w) => {
      searchCalls += 1
      return { items: Array.from({ length: 20 }, () => ({})) }
    },
  },
  () => {},
)
check('有历史的词不触发搜索', searchCalls === 1, `搜索了 ${searchCalls} 次`)
check('历史命中标记 source=history', withHistory.find((x) => x.word === '有历史')?.source === 'history')
check('没历史的词会去搜索', withHistory.find((x) => x.word === '没历史')?.source === 'search')

/* 搜不到货的词被标为不可建 */
const result = await probeKeywords(
  ['有货', '没货', '会失败'],
  {
    snapshotOf: () => null,
    search: async (w) => {
      if (w === '会失败') throw new Error('搜索超时')
      if (w === '没货') return { items: [] }
      return { items: Array.from({ length: 25 }, () => ({})), reported_match_count: 800 }
    },
  },
  () => {},
)
check('有货的词 ok=true', result.find((x) => x.word === '有货').ok === true)
check('没货的词 ok=false', result.find((x) => x.word === '没货').ok === false)
const failed = result.find((x) => x.word === '会失败')
check('搜索失败的词标记 uncertain', failed.uncertain === true, failed.note)
check('搜索失败不阻断其他词', result.length === 3, `${result.length} 个结果`)

/* 进度回调 */
const steps = []
await probeKeywords(['a', 'b'], { snapshotOf: () => ({ items: Array.from({ length: 10 }, () => ({})) }), search: async () => ({}) },
  (w, state) => steps.push(`${w}:${state}`))
check('每个词都回报进度', steps.filter((s) => s.endsWith(':ok')).length === 2, steps.join(' '))

console.log('\n=== 结果 ===')
console.log(fail ? `失败: ${fail} [${pass} 通过]` : `全部通过（${pass} 项）`)
process.exit(fail ? 1 : 0)
