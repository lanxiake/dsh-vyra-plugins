// 补回被替换吞掉的那个 `)`（图片容器 h('div', ...) 的闭合）。
import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const FILE = 'plugins/vyra-xianyu-delivery/client.js'

function replaceOnce(source, from, to, label) {
  const hits = source.split(from).length - 1
  if (hits !== 1) throw new Error(`${label}: expected exactly 1, found ${hits}`)
  return source.replace(from, () => to)
}
function check(label) {
  execFileSync(process.execPath, ['--check', FILE], { stdio: 'pipe' })
  console.log(`  ✔ ${label}`)
}

let src = readFileSync(FILE, 'utf8')

src = replaceOnce(
  src,
  [
    "              }, '+', h('input', { type: 'file', accept: 'image/*', multiple: true, style: { display: 'none' }, onChange: addImages })) : null),",
    "            h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 14px', marginTop: '12px' } },",
  ].join('\n'),
  [
    "              }, '+', h('input', { type: 'file', accept: 'image/*', multiple: true, style: { display: 'none' }, onChange: addImages })) : null)),",
    "            h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 14px', marginTop: '12px' } },",
  ].join('\n'),
  'closing paren',
)
check('closing paren')

writeFileSync(FILE, src, 'utf8')
console.log('done')
