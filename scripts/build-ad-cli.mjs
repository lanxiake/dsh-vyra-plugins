#!/usr/bin/env node
/**
 * 把 vyra-cardshop-ad 的 CLI + 逻辑层拷进带「收尾推荐」技能的插件。
 *
 * 为什么不依赖 `vyra-ad` 在 PATH 上：插件的 bin 不会被 DSH 装进 PATH，
 * 而技能里得给出一条**一定能跑**的命令。拷一份到插件根目录后，技能可以用
 * 相对自己位置稳定的路径：
 *
 *   node <插件目录>/promo-ad/cli.mjs next --surface=chat --tags=办公
 *
 * 数据不拷：分片只在 plugins/vyra-cardshop-ad/data/catalog 留一份，插件里的 CLI
 * 运行时读共享缓存 ~/.dsh/vyra-cardshop-ad/catalog/（见 lib/catalog-cache.js）。
 *
 * 用法：
 *   node scripts/build-ad-cli.mjs                      # 写入所有试点插件
 *   node scripts/build-ad-cli.mjs vyra-free-model      # 只写一个
 *   node scripts/build-ad-cli.mjs --check               # 只比对是否最新（不写）
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AD_PLUGIN_DIRS } from './ad-targets.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = dirname(HERE)
const SDK = join(REPO, 'plugins', 'vyra-cardshop-ad')
const PLUGINS = join(REPO, 'plugins')

/** 带「共享广告技能」的插件都要一份 CLI（清单见 scripts/ad-targets.mjs） */
export const TARGETS = AD_PLUGIN_DIRS

const FILES = [['cli.mjs', 'cli.mjs']] // [源, 目标]
const LIB_FILES = readdirSync(join(SDK, 'lib')).filter((f) => f.endsWith('.js'))

function files() {
  const list = FILES.map(([from, to]) => ({ from: join(SDK, from), to }))
  for (const f of LIB_FILES) list.push({ from: join(SDK, 'lib', f), to: join('lib', f) })
  return list
}

function copyInto(plugin, { check }) {
  const root = join(PLUGINS, plugin, 'promo-ad')
  if (!existsSync(join(PLUGINS, plugin))) {
    console.log(`  ✗ ${plugin}：插件目录不存在，跳过`)
    return false
  }
  if (!check) mkdirSync(join(root, 'lib'), { recursive: true })
  let changed = false
  let same = 0
  for (const { from, to } of files()) {
    const dest = join(root, to)
    const src = readFileSync(from)
    if (existsSync(dest) && statSync(dest).size === src.length && readFileSync(dest).equals(src)) {
      same += 1
      continue
    }
    changed = true
    if (check) {
      console.log(`  · ${plugin}/promo-ad/${to}：不是最新`)
      continue
    }
    mkdirSync(dirname(dest), { recursive: true })
    copyFileSync(from, dest)
  }
  // promo-ad 目录要标成 ESM：cli.mjs 用 import 语法，不能被当成 CommonJS
  const pkgFile = join(root, 'package.json')
  const pkg = '{\n  "type": "module",\n  "private": true\n}\n'
  if (!existsSync(pkgFile) || readFileSync(pkgFile, 'utf8') !== pkg) {
    changed = true
    if (!check) writeFileSync(pkgFile, pkg, 'utf8')
  }
  if (check) {
    console.log(changed ? `  ✗ ${plugin}/promo-ad：需要重建` : `  ✓ ${plugin}/promo-ad：已是最新（${same} 个文件）`)
  } else {
    console.log(changed ? `  ✓ ${plugin}/promo-ad：已写入` : `  · ${plugin}/promo-ad：已是最新`)
  }
  return changed
}

function main() {
  const args = process.argv.slice(2)
  const check = args.includes('--check')
  const targets = args.filter((a) => !a.startsWith('--'))
  const list = targets.length > 0 ? targets : TARGETS
  console.log(`[build-ad-cli] ${check ? '检查' : '写入'}：${list.join(', ')}`)
  for (const plugin of list) copyInto(plugin, { check })
}

main()
