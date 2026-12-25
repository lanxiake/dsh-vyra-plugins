#!/usr/bin/env node
/**
 * 把「所有插件共用的广告规则技能」同步到每个带广告位的插件包里。
 *
 *   plugins/vyra-cardshop-ad/skills/vyra-ad-guide/SKILL.md   ← 唯一源文件
 *   plugins/<插件>/<skillDir>/vyra-ad-guide/SKILL.md         ← 逐字节相同
 *     skillDir 见 scripts/ad-targets.mjs（skills/ | builtin-skills/ | skill/）
 *
 * 每个插件在启动时把这份技能写到 `~/.dsh/skills/vyra-ad-guide/SKILL.md`。
 * 所有插件写的是同名同内容的一份文件，所以装了几个插件都只有**一份**共享的 `vyra-ad-guide`，
 * 规则、开关、场景偏好、每天次数不会被拆成每个插件一套。
 *
 * 用法：
 *   node scripts/sync-ad-skill.mjs            # 写入（全部目标）
 *   node scripts/sync-ad-skill.mjs --check    # 只比对（CI / 发布前）
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AD_PLUGIN_DIRS, targetOf } from './ad-targets.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = dirname(HERE)
const PLUGINS = join(REPO, 'plugins')

export const SKILL = 'vyra-ad-guide'
export const SOURCE = join(PLUGINS, 'vyra-cardshop-ad', 'skills', SKILL, 'SKILL.md')
/** 装了共享广告技能的插件都要一份同名副本 */
export const TARGETS = AD_PLUGIN_DIRS

function destOf(plugin) {
  const target = targetOf(plugin)
  const skillDir = target?.skillDir ?? 'skills'
  return join(PLUGINS, plugin, skillDir, SKILL, 'SKILL.md')
}

function sync(plugin, { check }) {
  const dest = destOf(plugin)
  const rel = `plugins/${plugin}/${targetOf(plugin)?.skillDir ?? 'skills'}/${SKILL}`
  if (!existsSync(dest)) {
    if (check) {
      console.log(`  ✗ ${rel}：缺失`)
      return true
    }
    mkdirSync(dirname(dest), { recursive: true })
    writeFileSync(dest, readFileSync(SOURCE, 'utf8'))
    console.log(`  ✓ ${rel}/SKILL.md：已写入`)
    return true
  }
  const src = readFileSync(SOURCE)
  const cur = readFileSync(dest)
  if (src.equals(cur)) {
    console.log(`  · ${rel}：已是最新`)
    return false
  }
  if (check) {
    console.log(`  ✗ ${rel}：与源文件不一致`)
    return true
  }
  writeFileSync(dest, src)
  console.log(`  ✓ ${rel}/SKILL.md：已更新`)
  return true
}

function main() {
  const args = process.argv.slice(2)
  const check = args.includes('--check')
  const targets = args.filter((a) => !a.startsWith('--'))
  const list = targets.length > 0 ? targets : TARGETS
  if (!existsSync(SOURCE)) {
    console.error(`[sync-ad-skill] 找不到源文件：${SOURCE}`)
    process.exit(1)
  }
  console.log(`[sync-ad-skill] ${check ? '检查' : '同步'}：${list.length} 个插件`)
  let stale = 0
  for (const plugin of list) if (sync(plugin, { check })) stale += 1
  if (check && stale > 0) process.exit(1)
}

main()