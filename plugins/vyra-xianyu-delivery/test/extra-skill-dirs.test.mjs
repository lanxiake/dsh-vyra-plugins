// 额外技能目录：技能散落在各项目仓库里时，不必复制进 ~/.dsh/skills。
//
// 现场：客服配了 wechat-assistant-support，但该技能在
// C:\...\wechat-assistant\.claude\skills 下，不在插件的搜索范围里，
// 于是 missingSkills 一直报告它缺失。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const INDEX = readFileSync(fileURLToPath(new URL('../index.js', import.meta.url)), 'utf8')
const AI = readFileSync(fileURLToPath(new URL('../lib/ai.js', import.meta.url)), 'utf8')
const YML = readFileSync(fileURLToPath(new URL('../cordis.patch.yml', import.meta.url)), 'utf8')

let pass = 0
let fail = 0
const failures = []
function check(name, fn) {
  try { fn(); pass += 1; console.log('  ✔ ' + name) } catch (e) { fail += 1; failures.push(name + ' :: ' + (e?.message || e)); console.log('  ✖ ' + name + ' -> ' + (e?.message || e)) }
}
function assert(c, m) { if (!c) throw new Error(m || 'assert failed') }

console.log('=== 1. 三处都得认这个配置 ===')
check('listSkills（面板能看到）', () => {
  const i = INDEX.indexOf('async function listSkills()')
  const seg = INDEX.slice(i, i + 1600)
  assert(/cfg\.ai\?\.extraSkillDirs/.test(seg), 'listSkills 没读 extraSkillDirs')
})
check('createAi 的 skillRoots（Agent 能读到）', () => {
  const i = INDEX.indexOf('skillRoots: [')
  const seg = INDEX.slice(i, i + 900)
  assert(/cfg\.ai\?\.extraSkillDirs/.test(seg), 'skillRoots 没读 extraSkillDirs')
})
check('ai.js 的兜底 roots', () => {
  assert(/const extraRoots = String\(ai\.extraSkillDirs \|\| ''\)/.test(AI), 'ai.js 没读 extraSkillDirs')
  assert(/\.\.\.extraRoots\]/.test(AI), 'ai.js 没把 extraRoots 并进 roots')
})
check('三处用同一种分隔与展开写法', () => {
  for (const [n, src] of [['index.js', INDEX], ['ai.js', AI]]) {
    assert(/\.split\(\/\[,;\\n\]\/\)/.test(src), `${n} 分隔符不一致`)
    assert(/s\.startsWith\('~'\) \? join\(homedir\(\), s\.slice\(1\)\) : s/.test(src), `${n} 没展开 ~`)
  }
})

console.log('=== 2. 空配置不产生垃圾路径 ===')
check('空串过滤掉，不会变成搜索根目录 ""', () => {
  // .filter(Boolean) 必须在 map 之前把空项去掉
  assert(/\.filter\(Boolean\)/.test(INDEX), 'index.js 没过滤空项')
  assert(/\.filter\(Boolean\)/.test(AI), 'ai.js 没过滤空项')
})

console.log('=== 3. 配置项有声明 ===')
check('cordis.patch.yml 有 extraSkillDirs', () => {
  assert(/extraSkillDirs:/.test(YML), '配置项没声明，用户不知道可以配')
})

console.log('')
console.log(`结果：pass=${pass} fail=${fail}`)
if (failures.length) { for (const f of failures) console.log('  - ' + f); process.exit(1) }