import { readFileSync } from 'node:fs'

const source = readFileSync('client/ui/kit.js', 'utf8')
const positions = []
for (let i = 0; i < source.length; i += 1) {
  if (source[i] === String.fromCharCode(96)) positions.push(i)
}
console.log('backticks:', positions.join(', '))
console.log('count:', positions.length, 'filelen:', source.length)

const lines = source.split('\n')
console.log('--- lines 30-36 ---')
for (let i = 29; i < 37; i += 1) console.log(`${i + 1}: ${lines[i]}`)
