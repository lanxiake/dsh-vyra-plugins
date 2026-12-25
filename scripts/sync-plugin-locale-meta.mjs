#!/usr/bin/env node
/**
 * 同步每个插件的 DSH 原生显示元数据（locale meta）到各插件包。
 *
 * 为什么需要这个：
 * DSH 原生「已安装 / 发现」列表的插件名称，不是读市场索引，而是读插件包自己的
 * `locale/<lang>.json` 里的 `meta.title`（见 dsh-Veyra packages/boot/app-boot/src/package-meta.ts）。
 * 如果插件包没有 `locale/en.json` + `locale/zh.json`，或者没有在 `package.json`
 * 的 `exports` / `files` 里暴露 `locale/*.json`，原生列表就只能回退显示英文包名。
 *
 * 本脚本以 `docs/index.json`（由 `scripts/market-manifest.ts` 生成）里的
 * `title.zh` / `title.en` / `description.zh` / `description.en` 为准，写入：
 *   - `locale/zh.json` → `meta.title`、`meta.description`（中文）
 *   - `locale/en.json` → `meta.title`、`meta.description`（英文）
 * 同时补齐 `package.json` 的 `exports["./locale/*.json"]` 与 `files` 里的 `locale/*.json`。
 * 已有的其它翻译键原样保留，不覆盖插件自己的界面文案。
 *
 * 用法：
 *   node scripts/sync-plugin-locale-meta.mjs           # 写入
 *   node scripts/sync-plugin-locale-meta.mjs --check   # 只检查，未同步时非 0 退出
 *
 * @module dsh-vyra-plugins/sync-plugin-locale-meta
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const checkOnly = process.argv.includes('--check')

/** 不在市场索引里的插件（暂停发布 / 尚未收录）使用这里的手工标题。 */
const EXTRA_META = {
  'dsh-vyra-fishshop': {
    title: { zh: '超级鱼小铺', en: 'Super Fish Shop' },
    description: {
      zh: '超级鱼小铺：在闲鱼客服插件之上，把鱼小铺卖家后台（seller.goofish.com）的商品编辑、SKU、擦亮、下架、媒体、类目与本地经营数据暴露给 AI，可操作、可分析。',
      en: 'Super Fish Shop: on top of the Xianyu service plugin, exposes the seller back office (seller.goofish.com) — product editing, SKU, refresh, delisting, media, categories — and local business data to AI for actions and analysis.',
    },
  },
  'dsh-whale-room': {
    title: { zh: '鲸屋', en: 'Whale Room' },
    description: {
      zh: '把 DSH 客户端变成一间住在海边的 3D 鲸屋：真背景 3D 皮肤、晴海小岛、绘本风夜空与角色互动。',
      en: 'Turns the DSH client into a 3D whale house by the sea: a true background 3D skin, the Sunny Sea island, storybook night sky and character interactions.',
    },
  },
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''))
}

function isPretty(text) {
  return text.includes('\n')
}

function stringifyJson(value, pretty) {
  return `${pretty ? JSON.stringify(value, null, 2) : JSON.stringify(value)}\n`
}

const index = readJson(join(root, 'docs', 'index.json'))
/** @type {Map<string, {title: {zh: string, en: string}, description: {zh: string, en: string}}>} */
const metaByPackage = new Map()
for (const plugin of index.plugins ?? []) {
  metaByPackage.set(plugin.name, {
    title: { zh: plugin.title?.zh ?? plugin.name, en: plugin.title?.en ?? plugin.name },
    description: { zh: plugin.description?.zh ?? '', en: plugin.description?.en ?? '' },
  })
}
for (const [name, meta] of Object.entries(EXTRA_META)) metaByPackage.set(name, meta)

const problems = []
const changed = []

for (const dir of readdirSync(join(root, 'plugins')).sort()) {
  const pluginRoot = join(root, 'plugins', dir)
  const packagePath = join(pluginRoot, 'package.json')
  if (!existsSync(packagePath)) continue

  const manifestText = readFileSync(packagePath, 'utf8')
  const manifest = readJson(packagePath)
  const name = typeof manifest.name === 'string' ? manifest.name : dir
  const meta = metaByPackage.get(name)
  if (meta === undefined) {
    problems.push(`${dir} (${name}): 不在市场索引里，也没有手工标题；请先补 EXTRA_META 或收录进市场清单`)
    continue
  }

  // 1) locale/zh.json 与 locale/en.json：只合并 meta，不动其它键。
  const localeDir = join(pluginRoot, 'locale')
  for (const lang of ['zh', 'en']) {
    const file = join(localeDir, `${lang}.json`)
    const before = existsSync(file) ? readFileSync(file, 'utf8') : ''
    const pretty = before === '' ? true : isPretty(before)
    const dictionary = before === '' ? {} : JSON.parse(before.replace(/^\uFEFF/u, '') || '{}')
    if (typeof dictionary !== 'object' || dictionary === null || Array.isArray(dictionary)) {
      problems.push(`${dir} (${name}): locale/${lang}.json 不是 JSON 对象，跳过`)
      continue
    }
    const title = lang === 'zh' ? meta.title.zh : meta.title.en
    const description = lang === 'zh' ? meta.description.zh : meta.description.en
    if (typeof title !== 'string' || title.trim() === '') {
      problems.push(`${dir} (${name}): 缺少 ${lang} 标题`)
      continue
    }
    const previousMeta = typeof dictionary.meta === 'object' && dictionary.meta !== null && !Array.isArray(dictionary.meta)
      ? dictionary.meta
      : {}
    dictionary.meta = {
      ...previousMeta,
      title,
      description: typeof description === 'string' ? description : '',
    }
    const after = stringifyJson(dictionary, pretty)
    if (after !== before) {
      if (checkOnly) {
        changed.push(`${dir}/locale/${lang}.json`)
      } else {
        mkdirSync(localeDir, { recursive: true })
        writeFileSync(file, after)
        changed.push(`${dir}/locale/${lang}.json`)
      }
    }
  }

  // 2) package.json：exports 暴露 ./locale/*.json，files 带上 locale/*.json。
  let manifestChanged = false
  if (typeof manifest.exports === 'string') {
    manifest.exports = { '.': manifest.exports }
    manifestChanged = true
  } else if (typeof manifest.exports !== 'object' || manifest.exports === null || Array.isArray(manifest.exports)) {
    manifest.exports = { '.': typeof manifest.main === 'string' ? manifest.main : './index.js' }
    manifestChanged = true
  }
  if (manifest.exports['./locale/*.json'] === undefined) {
    manifest.exports['./locale/*.json'] = './locale/*.json'
    manifestChanged = true
  }
  const files = Array.isArray(manifest.files) ? manifest.files : []
  if (!files.some((entry) => String(entry).replace(/\/$/, '') === 'locale' || String(entry).startsWith('locale/'))) {
    manifest.files = [...files, 'locale/*.json']
    manifestChanged = true
  }
  if (manifestChanged) {
    if (checkOnly) {
      changed.push(`${dir}/package.json`)
    } else {
      const pretty = isPretty(manifestText)
      writeFileSync(packagePath, stringifyJson(manifest, pretty))
      changed.push(`${dir}/package.json`)
    }
  }
}

if (problems.length > 0) {
  console.error(`sync-plugin-locale-meta: ${problems.length} 个问题`)
  for (const problem of problems) console.error(`  ${problem}`)
  process.exit(1)
}
if (checkOnly) {
  if (changed.length > 0) {
    console.error(`sync-plugin-locale-meta: ${changed.length} 个文件需要同步（运行 pnpm run locale:sync）`)
    for (const file of changed) console.error(`  ${file}`)
    process.exit(1)
  }
  console.log('sync-plugin-locale-meta: every plugin carries zh/en locale meta and exports it')
} else {
  console.log(`sync-plugin-locale-meta: ${changed.length} file(s) updated`)
  for (const file of changed) console.log(`  ${file}`)
}