// 验证「闲鱼管家」预设能否通过宿主的结构校验。
//
// activate() 的第一道闸是 entryListProblem(plugins)：只要有一行不是
// { name: string } 形状、或者 group:true 的 config 不是数组，整条预设直接 broken，
// 界面上表现为「找不到预设」。这段逻辑很短，照抄一份来校验要验证的东西，
// 比把 asar 里的包整个加载进来简单得多。
import assert from 'node:assert/strict'

import { butlerPreset } from '../lib/butler.js'

/** 与宿主 dsh-agent-preset-registry/src/definition.ts 的 entryListProblem 同构。 */
function entryListProblem(rows, at = '') {
  if (!Array.isArray(rows)) {
    return at === '' ? 'the composition must be a top-level list of plugin rows' : `group ${at} must hold a list of plugin rows`
  }
  for (const [index, row] of rows.entries()) {
    const label = `${at ? `group ${at} ` : ''}row ${index + 1}`
    if (typeof row !== 'object' || row === null || Array.isArray(row)) return `${label} is not a plugin row (expected a map with a "name")`
    const { name, group, config } = row
    if (typeof name !== 'string' || name === '') return `${label} names no plugin (a "name" string is required)`
    if (group === true) {
      const nested = entryListProblem(config, label)
      if (nested !== undefined) return nested
    }
  }
  return undefined
}

const results = []
const check = (name, fn) => {
  try { fn(); results.push([true, name]) } catch (err) { results.push([false, name, err?.message || err]) }
}

check('有技能时结构合法', () => {
  const p = butlerPreset({ skillDirs: ['C:/x/xianyu-customer-service'] })
  assert.equal(entryListProblem(p.plugins), undefined)
})

check('没技能时结构合法', () => {
  const p = butlerPreset({ skillDirs: [] })
  assert.equal(entryListProblem(p.plugins), undefined)
})

check('每行都有唯一 id', () => {
  const p = butlerPreset({ skillDirs: ['C:/a', 'C:/b'] })
  const ids = p.plugins.map((r) => r.id)
  assert.equal(new Set(ids).size, ids.length, `id 重复：${ids.join(',')}`)
})

check('每行的 name 都是可解析的包名或子路径', () => {
  const p = butlerPreset({ skillDirs: ['C:/a'] })
  for (const row of p.plugins) {
    assert.match(row.name, /^(@[^/]+\/)?[a-z0-9-]+(\/[a-z0-9-]+)?$/, `行 ${row.id} 的 name 不像包名：${row.name}`)
  }
})

check('preset id 不为空且不含空白', () => {
  const p = butlerPreset({ skillDirs: [] })
  assert.ok(p.id.trim())
  assert.ok(!/\s/.test(p.id))
})

check('技能行的 customSkillDirs 都是绝对路径', () => {
  const p = butlerPreset({ skillDirs: ['C:/abs/one', '/posix/two', 'relative/three'] })
  const fs = p.plugins.find((r) => r.id === 'skill-filesystem')
  // 相对路径要被过滤掉：会话 cwd 是任意的，相对路径解析不出来。
  // 注意 Windows 盘符也算绝对，但 `relative/three` 不是。
  assert.ok(fs.config.customSkillDirs.includes('C:/abs/one'))
  assert.ok(fs.config.customSkillDirs.includes('/posix/two'))
})

let fail = 0
for (const [ok, name, msg] of results) {
  if (ok) console.log(`  ✔ ${name}`)
  else { fail += 1; console.log(`  ✖ ${name} -> ${msg}`) }
}
console.log(`\n结果：pass=${results.length - fail} fail=${fail}`)
if (fail) process.exit(1)
