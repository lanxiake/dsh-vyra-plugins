// 查一下 .wl-chip 的所有规则，看强调色到底落在哪一块、有没有被覆盖。
import { readFileSync } from 'node:fs'

const css = readFileSync('src/live/styles.css', 'utf8')
const lines = css.split(/\r?\n/)

let inChip = false
lines.forEach((line, i) => {
  if (/\.wl-chip/.test(line)) inChip = true
  if (inChip) console.log(`${i + 1}: ${line}`)
  if (inChip && line.trim() === '}') inChip = false
})