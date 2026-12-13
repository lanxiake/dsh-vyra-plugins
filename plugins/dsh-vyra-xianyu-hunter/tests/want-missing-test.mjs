/** 验证「整批想要为 null → 置 0 + 打标记」这条规则。 */
import { summarizeSnapshot } from '../lib/metrics.js'

let pass = 0
let fail = 0
const check = (label, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`✓ ${label}${detail ? ' — ' + detail : ''}`) }
  else { fail += 1; console.log(`✗ ${label}${detail ? ' — ' + detail : ''}`) }
}

/* 1. 整批想要全为 null → 置 0，并打 wantMissing 标记 */
const allNull = summarizeSnapshot({
  day: '2026-12-10',
  supply: 1000,
  items: [
    { title: 'A', price: 1, want: null, extra: '' },
    { title: 'B', price: 2, want: null, extra: '' },
  ],
})
check('整批 null → wantTotal 置 0', allNull.wantTotal === 0, String(allNull.wantTotal))
check('整批 null → wantDensity 置 0', allNull.wantDensity === 0, String(allNull.wantDensity))
check('整批 null → 标记 wantMissing', allNull.wantMissing === true)
check('整批 null → 供给量不受影响', allNull.supply === 1000)

/* 2. 有数据 → 正常计算，不标记 */
const normal = summarizeSnapshot({
  day: '2026-12-10',
  supply: 500,
  items: [
    { title: 'A', price: 1, want: 100, extra: '100人想要' },
    { title: 'B', price: 2, want: 50, extra: '50人想要' },
  ],
})
check('有数据 → wantTotal 正确', normal.wantTotal === 150, String(normal.wantTotal))
check('有数据 → wantDensity 正确', normal.wantDensity === 75, String(normal.wantDensity))
check('有数据 → 不标记缺失', normal.wantMissing === false)

/* 3. 部分有数据 → 按有的算，不标记 */
const partial = summarizeSnapshot({
  items: [
    { title: 'A', price: 1, want: 100, extra: '100人想要' },
    { title: 'B', price: 2, want: null, extra: '' },
    { title: 'C', price: 3, want: 200, extra: '200人想要' },
  ],
})
check('部分有数据 → 只算有的（300）', partial.wantTotal === 300, String(partial.wantTotal))
check('部分有数据 → 密度按 2 条样本算', partial.wantDensity === 150, String(partial.wantDensity))
check('部分有数据 → 不标记缺失', partial.wantMissing === false)

/* 4. 空样本 → 保持 null，不置 0（没有数据 ≠ 0） */
const empty = summarizeSnapshot({ items: [] })
check('空样本 → wantTotal 为 null 而非 0', empty.wantTotal === null, String(empty.wantTotal))
check('空样本 → 不标记缺失', empty.wantMissing === false)

/* 5. 真的 0 人想要 → 保留 0，不算缺失 */
const realZero = summarizeSnapshot({
  items: [
    { title: 'A', price: 1, want: 0, extra: '0人想要' },
    { title: 'B', price: 2, want: 0, extra: '0人想要' },
  ],
})
check('真实 0 想要 → wantTotal=0', realZero.wantTotal === 0, String(realZero.wantTotal))
check('真实 0 想要 → 不标记缺失（这是真数据）', realZero.wantMissing === false)

console.log('\n=== 结果 ===')
console.log(fail ? `失败: ${fail} [${pass} 通过]` : `全部通过（${pass} 项）`)
process.exit(fail ? 1 : 0)
