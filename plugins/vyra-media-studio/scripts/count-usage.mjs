import { readFileSync, readdirSync } from 'node:fs'

for (const file of readdirSync('client/pages')) {
  const source = readFileSync(`client/pages/${file}`, 'utf8')
  const count = (name) => (source.split(`h(${name}`).length - 1)
  console.log(
    file.padEnd(14),
    'Card', String(count('Card')).padStart(2),
    'Button', String(count('Button')).padStart(2),
    'Pill', String(count('Pill')).padStart(2),
  )
}
