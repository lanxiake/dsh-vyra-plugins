// 直接验证「闲鱼管家」预设能不能被宿主激活。
//
// 不靠猜：把预设定义喂给宿主自己的 entryListProblem，再看每一行的 name
// 在这个 profile 里能不能解析到（那是最常见的失败原因——子路径导出没写对）。
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { butlerPreset } from '../lib/butler.js'

const require_ = createRequire(join(homedir(), '.dsh', 'profiles', 'desktop', 'package.json'))
const preset = butlerPreset({
  skillDirs: [join(homedir(), '.dsh', 'skills', 'xianyu-customer-service')],
})

console.log('预设 id:', preset.id)
console.log('插件行数:', preset.plugins.length)

// ① 行的结构对不对（宿主 activate() 的第一道闸）
try {
  const { entryListProblem } = await import('@deepseek-ai/dsh-agent-preset')
  const problem = entryListProblem(preset.plugins)
  console.log('entryListProblem:', problem ?? '通过')
} catch (err) {
  console.log('entryListProblem 跳过（包不在这个 profile）:', err?.message || err)
}

// ② 每一行的 name 能不能解析到
for (const row of preset.plugins) {
  try {
    const resolved = require_.resolve(row.name)
    console.log(`  ✔ ${row.id}  ->  ${resolved.replace(/^.*node_modules/, '…')}`)
  } catch (err) {
    console.log(`  ✖ ${row.id}  ->  ${row.name}  解析失败: ${err?.code || err?.message}`)
  }
}

// ③ 我们自己的导出路径在仓库里对不对
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const ours = preset.plugins.find((r) => r.name.startsWith('dsh-vyra-xianyu-delivery'))
if (ours) {
  const sub = ours.name.slice('dsh-vyra-xianyu-delivery'.length + 1)
  const target = pkg.exports?.[`./${sub}`]
  console.log(`  ${ours.name} -> exports["./${sub}"] = ${target ?? '（缺失！整条预设会 broken）'}`)
}
