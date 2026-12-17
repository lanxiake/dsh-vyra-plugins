// 一次性改 e2e-flow.mjs 的下架断言：平台实测给 -2，不认它就会误报「仍在售」。
import { readFileSync, writeFileSync } from 'node:fs'

const p = 'plugins/vyra-xianyu-delivery/test/e2e-flow.mjs'
const s = readFileSync(p, 'utf8')
const a = "log('   itemStatus =', d5.itemStatus, d5.itemStatus === '1' ? '（已下架 ✓）' : '（仍在售 ← 问题！）')"
const b = "// 下架后平台实测给 -2；1 是老观察值。两者都算已下架，-1 才是被删了。\n  log('   itemStatus =', d5.itemStatus, ['1', '-2'].includes(String(d5.itemStatus)) ? '（已下架 ✓）' : '（仍在售 ← 问题！）')"
if (!s.includes(a)) {
  console.error('NOT FOUND')
  process.exit(1)
}
writeFileSync(p, s.replace(a, b), 'utf8')
console.log('ok')
