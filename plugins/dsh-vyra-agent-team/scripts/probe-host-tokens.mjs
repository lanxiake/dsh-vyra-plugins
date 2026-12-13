// 在宿主 asar 里找 CSS 令牌定义，确认 --dsw-font-mono / --dsw-alias-bg-layer-3 是否存在。
// asar 是特殊格式（8 字节对齐 + JSON 头），这里按原始字节搜，命中即可。
import { readFileSync } from 'node:fs'

const ASAR = 'C:\\Users\\75791\\AppData\\Local\\Programs\\DeepSeek Harness\\resources\\app.asar'
const needles = ['--dsw-font-mono', '--dsw-alias-bg-layer-3', '--dsw-alias-bg-layer-2', '--dsw-font-s-14']

const buf = readFileSync(ASAR)
console.log('asar size:', buf.length)
for (const needle of needles) {
  const target = Buffer.from(needle, 'utf8')
  let count = 0
  let at = buf.indexOf(target)
  while (at !== -1 && count < 400) {
    count += 1
    at = buf.indexOf(target, at + 1)
  }
  console.log(`${needle.padEnd(26)} occurrences: ${count}`)
}
