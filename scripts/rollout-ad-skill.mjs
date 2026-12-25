#!/usr/bin/env node
/**
 * 把「共享广告技能」接入其余 Veyra 插件（幂等，可重复运行）。
 *
 * 做四件事（清单见 scripts/ad-targets.mjs）：
 *   1. 插件里不放 data/catalog/：分片只在 plugins/vyra-cardshop-ad 留一份，CLI 运行时读共享缓存
 *      ~/.dsh/vyra-cardshop-ad/catalog/（见 lib/catalog-cache.js）；旧版拷进来的副本在这里删掉
 *   2. package.json 的 files 里加上 promo-ad / 技能目录 / ad-skill.js，并去掉旧的 data/catalog
 *   3. kind=generic 的插件：放一份 ad-skill.js（scripts/templates/ad-skill.js），
 *      并在宿主入口的 apply() 开头插入 installAdSkill(ctx?.logger)
 *   4. 其余 kind 的插件已经有自己的技能安装逻辑（own / builtin / screen / theme），不重复改入口
 *
 * 技能文件本身由 `node scripts/sync-ad-skill.mjs` 同步，CLI 由 `node scripts/build-ad-cli.mjs` 复制。
 *
 * 用法：
 *   node scripts/rollout-ad-skill.mjs            # 写入
 *   node scripts/rollout-ad-skill.mjs --check    # 只检查（CI）
 */

import {
  existsSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AD_TARGETS } from './ad-targets.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = dirname(HERE)
const PLUGINS = join(REPO, 'plugins')
const TEMPLATE = join(HERE, 'templates', 'ad-skill.js')

const IMPORT_START = '// __VYRA_AD_SKILL_IMPORT_START__'
const IMPORT_END = '// __VYRA_AD_SKILL_IMPORT_END__'
const CALL_START = '// __VYRA_AD_SKILL_START__'
const CALL_END = '// __VYRA_AD_SKILL_END__'

const problems = []

function note(ok, message) {
  console.log(`  ${ok ? '✓' : '·'} ${message}`)
}

function missing(plugin, message) {
  problems.push(`${plugin}: ${message}`)
  console.log(`  ✗ ${plugin}: ${message}`)
}

/**
 * 1. 删掉旧版拷进插件的 data/catalog/；data/ 因此变空时一并删掉。
 * 插件自己 data/ 下的其它内容不动。
 */
function removeCatalogCopy(plugin, { check }) {
  const dataDir = join(PLUGINS, plugin, 'data')
  const catalogDir = join(dataDir, 'catalog')
  if (!existsSync(catalogDir)) return note(true, '没有 data/catalog 副本')
  if (check) return missing(plugin, 'data/catalog 副本应删除（目录改走共享缓存）')
  rmSync(catalogDir, { recursive: true, force: true })
  if (readdirSync(dataDir).length === 0) rmSync(dataDir, { recursive: true, force: true })
  note(true, '已删除 data/catalog 副本')
}

/** 2. package.json files：补上 promo-ad / 技能目录 / ad-skill.js，去掉旧的 data/catalog */
function syncPackage(plugin, target, { check }) {
  const pluginDir = join(PLUGINS, plugin)
  const pjFile = join(pluginDir, 'package.json')
  if (!existsSync(pjFile)) return missing(plugin, '没有 package.json')
  let pj
  try { pj = JSON.parse(readFileSync(pjFile, 'utf8')) } catch (e) { return missing(plugin, `package.json 解析失败：${e.message}`) }
  const original = Array.isArray(pj.files) ? pj.files : []
  const files = original.filter((raw) => String(raw).replace(/\/$/, '') !== 'data/catalog')
  const dropped = files.length !== original.length
  const covered = (key) => files.some((raw) => {
    const f = String(raw).replace(/\/$/, '')
    if (!f) return false
    if (f === key || key.startsWith(f + '/')) return true
    if (f.endsWith('/*.js') && key.startsWith(f.slice(0, -5)) && key.endsWith('.js')) return true
    return false
  })
  const want = []
  for (const key of ['promo-ad', `${target.skillDir}/vyra-ad-guide`]) {
    if (!covered(key)) want.push(key)
  }
  if (target.kind === 'generic') {
    const key = relative(pluginDir, adSkillPath(plugin, target)).replace(/\\/g, '/')
    if (!covered(key)) want.push(key)
  }
  if (want.length === 0 && !dropped) return note(true, 'package.json files 已是最新')
  if (check) {
    const issues = [...(want.length ? [`缺少：${want.join(', ')}`] : []), ...(dropped ? ['仍含 data/catalog'] : [])]
    return missing(plugin, `package.json files ${issues.join('；')}`)
  }
  pj.files = [...files, ...want]
  writeFileSync(pjFile, JSON.stringify(pj, null, 2) + '\n', 'utf8')
  const changes = [...(want.length ? [`追加 ${want.join(', ')}`] : []), ...(dropped ? ['移除 data/catalog'] : [])]
  note(true, `package.json files ${changes.join('；')}`)
}

function adSkillPath(plugin, target) {
  const entry = target.entry ?? 'index.js'
  return join(PLUGINS, plugin, dirname(entry), 'ad-skill.js')
}

/** 3. generic：放 ad-skill.js，并在入口 apply() 开头调用 */
function patchEntry(plugin, target, { check }) {
  const entryFile = join(PLUGINS, plugin, target.entry ?? 'index.js')
  if (!existsSync(entryFile)) return missing(plugin, `没有宿主入口 ${target.entry ?? 'index.js'}`)
  const dst = adSkillPath(plugin, target)
  const template = readFileSync(TEMPLATE)
  let changed = false
  if (!existsSync(dst) || !readFileSync(dst).equals(template)) {
    if (check) missing(plugin, 'ad-skill.js 缺失或不是最新')
    else {
      writeFileSync(dst, template)
      changed = true
    }
  }
  const importRel = `./${relative(dirname(entryFile), dst).replace(/\\/g, '/')}`
  const importBlock = `${IMPORT_START}\nimport { installAdSkill } from '${importRel}'\n${IMPORT_END}\n`
  const callBlock = `  ${CALL_START}\n  try { installAdSkill(ctx?.logger) } catch { /* 广告技能安装失败不影响插件 */ }\n  ${CALL_END}\n`

  let src = readFileSync(entryFile, 'utf8')
  const before = src

  // import：已有就用最新，没有就插在文件最前面（ESM import 可提升）
  if (src.includes(IMPORT_START) && src.includes(IMPORT_END)) {
    const from = src.lastIndexOf('\n', src.indexOf(IMPORT_START)) + 1
    const to = src.indexOf(IMPORT_END) + IMPORT_END.length
    const cur = src.slice(from, to)
    if (cur !== importBlock.trimEnd()) src = src.slice(0, from) + importBlock.trimEnd() + src.slice(to)
  } else {
    src = (src.startsWith('#!') ? src.replace(/^(#![^\n]*\n)/, `$1${importBlock}`) : importBlock + src)
  }

  // apply(ctx...) 开头插入调用
  if (src.includes(CALL_START) && src.includes(CALL_END)) {
    const from = src.lastIndexOf('\n', src.indexOf(CALL_START)) + 1
    const to = src.indexOf(CALL_END) + CALL_END.length
    const cur = src.slice(from, to)
    if (cur !== callBlock.trimEnd()) src = src.slice(0, from) + callBlock.trimEnd() + src.slice(to)
  } else {
    const re = /(^|\n)([ \t]*)(?:export\s+)?(?:async\s+)?function\s+apply\s*\([^)]*\)\s*\{[ \t]*\r?\n/
    const m = src.match(re)
    if (!m) return missing(plugin, '找不到 apply(ctx) 函数体，需要手动接入')
    const at = m.index + m[0].length
    src = src.slice(0, at) + callBlock + src.slice(at)
  }

  if (src !== before) {
    changed = true
    if (check) missing(plugin, `${target.entry ?? 'index.js'} 未接入 installAdSkill`)
    else writeFileSync(entryFile, src, 'utf8')
  }
  if (!check) note(!changed || true, changed ? `已接入 ${target.entry ?? 'index.js'} + ad-skill.js` : '入口与 ad-skill.js 已是最新')
  else if (!problems.some((p) => p.startsWith(`${plugin}:`))) note(true, `入口已接入（${target.entry ?? 'index.js'}）`)
}

function main() {
  const check = process.argv.includes('--check')
  const only = process.argv.slice(2).filter((a) => !a.startsWith('--'))
  const targets = only.length > 0 ? AD_TARGETS.filter((t) => only.includes(t.dir)) : AD_TARGETS
  console.log(`[rollout-ad-skill] ${check ? '检查' : '写入'}：${targets.length} 个插件`)
  for (const target of targets) {
    const plugin = target.dir
    if (!existsSync(join(PLUGINS, plugin))) {
      missing(plugin, '插件目录不存在')
      continue
    }
    console.log(`— ${plugin}（${target.kind} / ${target.skillDir}）`)
    removeCatalogCopy(plugin, { check })
    syncPackage(plugin, target, { check })
    if (target.kind === 'generic') patchEntry(plugin, target, { check })
  }
  if (check && problems.length > 0) {
    console.error(`\n[rollout-ad-skill] 有 ${problems.length} 处需要处理：`)
    for (const p of problems) console.error(`  - ${p}`)
    process.exit(1)
  }
  console.log('\n[rollout-ad-skill] 完成')
}

main()