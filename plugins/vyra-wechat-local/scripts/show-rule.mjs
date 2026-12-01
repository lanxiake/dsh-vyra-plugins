// 打印某个选择器在 styles.css 里的**每一条**规则块（按出现顺序）。
// 用法：node scripts/show-rule.mjs .wl-account-button [.wl-account-name ...]
import { readFileSync } from 'node:fs'

const css = readFileSync(new URL('../src/live/styles.css', import.meta.url), 'utf8')

for (const selector of process.argv.slice(2)) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const matches = [...css.matchAll(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 'g'))]
  console.log(`\n${selector} —— ${matches.length} 条规则`)
  for (const [index, match] of matches.entries()) {
    console.log(`  [${index}] ${match[1].trim().replace(/\s+/g, ' ').slice(0, 160)}`)
  }
}