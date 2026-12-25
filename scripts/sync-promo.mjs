#!/usr/bin/env node
/**
 * 把 vyra-cardshop-ad 的源码同步到各插件的 promo/ 目录。
 *
 * 为什么是复制而不是依赖：
 * DSH 插件是独立发布的 npm 包，没有 monorepo workspace。若做成 npm 依赖，
 * 用户装一个插件会多下一个小包，且各插件的 SDK 版本容易漂移。复制一份进
 * 插件包内，零依赖、可独立发版，代价只是需要这个同步脚本。
 *
 * 用法：
 *   node scripts/sync-promo.mjs                 # 同步到默认清单
 *   node scripts/sync-promo.mjs --only vyra-plugin-market
 *   node scripts/sync-promo.mjs --check         # 只检查是否一致（CI 用）
 *   node scripts/sync-promo.mjs --all-owned     # 同步到所有自有插件
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync } from 'node:fs'
import { join, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = dirname(HERE)
const PLUGINS = join(REPO, 'plugins')
const SDK = join(PLUGINS, 'vyra-cardshop-ad')

/** 随插件分发的文件（component.js 只在有 UI 的插件里用得上，但一起带上更省事） */
const SOURCE_FILES = ['config.js', 'catalog.js', 'recommend.js', 'component.js', 'index.js']

/** 默认同步目标：流量最大、最适合做广告试点的两个 */
const DEFAULT_TARGETS = ['vyra-plugin-market', 'vyra-free-model']

/** 本仓库自有的全部插件（可 --all-owned 一次性同步） */
const OWNED_PLUGINS = [
  'dsh-boot-duel',
  'dsh-im',
  'dsh-vyra-agent-team',
  'dsh-vyra-workbench',
  'dsh-vyra-xianyu-hunter',
  'dsh-whale-room',
  'tool-usage-stats',
  'vyra-agent-cli-manager',
  'vyra-agent-manager',
  'vyra-cardshop-ad',
  'vyra-dsh-console',
  'vyra-dsh-pilot',
  'vyra-file-manager',
  'vyra-free-model',
  'vyra-free-theme',
  'vyra-media-desk',
  'vyra-media-studio',
  'vyra-plugin-market',
  'vyra-screen-recorder',
  'vyra-skill-mcp-manager',
  'vyra-smart-compaction',
  'vyra-ssh-terminal',
  'vyra-studymate',
  'vyra-system-selection',
  'vyra-wechat-local',
  'vyra-xianyu-delivery',
]

/** 生成物标记，防止误覆盖手写文件 */
const GENERATED_BANNER = `/**
 * ⚠️ 自动生成文件，请勿手改。
 * 来源：plugins/vyra-cardshop-ad/lib/%FILE%
 * 重新生成：node scripts/sync-promo.mjs <插件名>
 */
`

function parseArgs(argv) {
  const out = { check: false, only: [], allOwned: false }
  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--check') out.check = true
    else if (a === '--all-owned') out.allOwned = true
    else if (a === '--only') {
      i += 1
      if (argv[i]) out.only.push(argv[i])
    } else if (a.startsWith('--only=')) {
      out.only.push(a.slice('--only='.length))
    }
  }
  return out
}

/** 读取 SDK 里的一份源码，改写相对导入 */
function renderSource(file) {
  const src = readFileSync(join(SDK, 'lib', file), 'utf8')
  const banner = GENERATED_BANNER.replace('%FILE%', file)
  return banner + src
}

/** 把 tsc 风格的 .js 相对导入保持一致即可，这里无需改写 */
function targetDir(plugin) {
  return join(PLUGINS, plugin, 'promo')
}

/** 同步一个插件；返回 { plugin, changed[], missing[], wrote } */
function syncPlugin(plugin, { check }) {
  const dir = targetDir(plugin)
  const pluginDir = join(PLUGINS, plugin)
  if (!existsSync(pluginDir)) {
    return { plugin, error: '插件目录不存在', changed: [], missing: [] }
  }

  const changed = []
  const missing = []

  for (const file of SOURCE_FILES) {
    const expected = renderSource(file)
    const dest = join(dir, file)
    if (!existsSync(dest)) {
      missing.push(file)
      if (!check) {
        mkdirSync(dir, { recursive: true })
        writeFileSync(dest, expected, 'utf8')
      }
      continue
    }
    const actual = readFileSync(dest, 'utf8')
    if (actual !== expected) {
      changed.push(file)
      if (!check) writeFileSync(dest, expected, 'utf8')
    }
  }

  return { plugin, changed, missing, wrote: !check && (changed.length > 0 || missing.length > 0) }
}

/** 列出插件中本仓库自有的（有 repository 指向 lanxiake） */
function listOwnedPlugins() {
  const found = []
  for (const name of readdirSync(PLUGINS)) {
    const pj = join(PLUGINS, name, 'package.json')
    if (!existsSync(pj)) continue
    try {
      const j = JSON.parse(readFileSync(pj, 'utf8'))
      const repo = String(j.repository?.url || '')
      if (repo.includes('lanxiake/dsh-vyra-plugins')) found.push(name)
    } catch {
      /* 跳过坏掉的 package.json */
    }
  }
  return found.sort()
}

function main() {
  if (!existsSync(join(SDK, 'lib', 'index.js'))) {
    console.error(`找不到 SDK：${SDK}`)
    process.exit(1)
  }

  const args = parseArgs(process.argv)
  let targets
  if (args.only.length) targets = args.only
  else if (args.allOwned) targets = listOwnedPlugins()
  else targets = DEFAULT_TARGETS

  console.log(`[sync-promo] 源：${relative(REPO, SDK)}`)
  console.log(`[sync-promo] 目标：${targets.join(', ')}${args.check ? '（只检查）' : ''}`)

  let problems = 0
  for (const plugin of targets) {
    const r = syncPlugin(plugin, args)
    if (r.error) {
      console.log(`  ✗ ${plugin}: ${r.error}`)
      problems += 1
      continue
    }
    if (args.check) {
      if (r.changed.length || r.missing.length) {
        console.log(`  ✗ ${plugin}: 缺少 ${r.missing.join(',') || '-'}；不一致 ${r.changed.join(',') || '-'}`)
        problems += 1
      } else {
        console.log(`  ✓ ${plugin}`)
      }
    } else {
      const parts = []
      if (r.missing.length) parts.push(`新增 ${r.missing.length}`)
      if (r.changed.length) parts.push(`更新 ${r.changed.length}`)
      console.log(`  ${parts.length ? '✓' : '·'} ${plugin}${parts.length ? `（${parts.join('，')}）` : '（已最新）'}`)
    }
  }

  if (args.check && problems) {
    console.error(`\n[sync-promo] ${problems} 个插件与 SDK 不一致，请运行 node scripts/sync-promo.mjs 修复`)
    process.exit(1)
  }
  console.log('\n[sync-promo] 完成')
}

main()
