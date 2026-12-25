#!/usr/bin/env node
/**
 * 给每个插件的 README（以及 locale meta.detail 指定的详情文档）插入「功能截图」区块。
 *
 * 截图存放在插件包自己的 `assets/screenshots/` 下（1-5 张，按文件名排序），
 * 这样：
 *   - DSH 原生「发现 / 已安装」的插件详情（渲染 README 或详情文档）通过 detail-file
 *     直接读取包内图片，离线可用；
 *   - `vyra-plugin-market` 详情弹窗从 README 提取截图做图集，相对路径按 README 的
 *     仓库地址解析到 jsDelivr / raw；
 *   - 公开市场站点构建数据时也读取同一目录。
 *
 * 区块位置：放在第一个二级标题之前（标题与简介之后），方便用户第一眼看到插件长什么样。
 * 幂等：已存在「功能截图 / Screenshots」区块时原地重建，不会重复插入。
 *
 * 用法：
 *   node scripts/add-screenshot-block.mjs           # 写入
 *   node scripts/add-screenshot-block.mjs --check   # 只检查，不同步时非 0 退出
 *
 * @module dsh-vyra-plugins/add-screenshot-block
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, posix, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const checkOnly = process.argv.includes('--check')

const IMAGE_EXTENSION = /\.(?:png|jpe?g|webp|gif|avif|svg)$/iu
const MAX_SCREENSHOTS = 5

/** 不在市场索引里的插件用 locale 里的 meta.title。 */
function titleFromLocale(pluginRoot, lang) {
  const file = join(pluginRoot, 'locale', `${lang}.json`)
  if (!existsSync(file)) return ''
  try {
    return JSON.parse(readFileSync(file, 'utf8')).meta?.title ?? ''
  } catch {
    return ''
  }
}

function screenshotsOf(pluginRoot) {
  const dir = join(pluginRoot, 'assets', 'screenshots')
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter((name) => IMAGE_EXTENSION.test(name)).sort().slice(0, MAX_SCREENSHOTS)
}

function headingOf(language) {
  return language === 'en' ? '## Screenshots' : '## 功能截图'
}

function blockOf(language, documentPath, files, title) {
  const dir = posix.dirname(documentPath)
  const lines = [headingOf(language), '']
  files.forEach((file, index) => {
    const rel = posix.relative(dir === '.' ? '' : dir, `assets/screenshots/${file}`)
    const href = rel.startsWith('.') ? rel : `./${rel}`
    const alt = language === 'en'
      ? `${title} screenshot ${index + 1}`
      : `${title}功能截图 ${index + 1}`
    lines.push(`![${alt}](${href})`)
  })
  return lines.join('\n').trimEnd()
}

/** Drop an existing screenshot section (from its heading up to the next `## ` heading). */
function withoutScreenshotSection(text, language) {
  const heading = headingOf(language)
  const lines = text.split(/\r?\n/u)
  const start = lines.findIndex((line) => line.trim() === heading)
  if (start === -1) return text
  let end = lines.length
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^##\s+/u.test(lines[index])) {
      end = index
      break
    }
  }
  return [...lines.slice(0, start), ...lines.slice(end)].join('\n')
}

/** Insert the section before the first `## ` heading (after the H1/intro). */
function insertSection(text, section) {
  const lines = text.split(/\r?\n/u)
  let insertAt = lines.findIndex((line) => /^##\s+/u.test(line))
  if (insertAt === -1) insertAt = lines.length
  // Skip leading blank lines right before the insertion point so spacing stays tidy.
  let before = lines.slice(0, insertAt)
  while (before.length > 0 && before.at(-1).trim() === '') before = before.slice(0, -1)
  const after = lines.slice(insertAt)
  return `${before.join('\n')}\n\n${section}\n\n${after.join('\n')}`
}

function languageOf(documentPath) {
  return /(?:\.en|英文)\.md$/iu.test(documentPath) ? 'en' : 'zh'
}

/** Detail documents named by locale `meta.detail`, mapped to the language whose locale names them. */
function detailDocuments(pluginRoot) {
  const documents = new Map()
  const localeDir = join(pluginRoot, 'locale')
  if (!existsSync(localeDir)) return documents
  for (const file of readdirSync(localeDir)) {
    if (!file.endsWith('.json')) continue
    const language = file === 'en.json' ? 'en' : file === 'zh.json' ? 'zh' : undefined
    try {
      const parsed = JSON.parse(readFileSync(join(localeDir, file), 'utf8'))
      const detail = parsed?.meta?.detail
      if (typeof detail === 'string' && /\.(?:md|markdown)$/iu.test(detail)) {
        documents.set(detail, language ?? languageOf(detail))
      }
    } catch {
      // malformed locale is reported elsewhere
    }
  }
  return documents
}

function syncDocument(pluginRoot, documentPath, files, zhTitle, enTitle, languageOverride) {
  const file = join(pluginRoot, ...documentPath.split('/'))
  if (!existsSync(file)) return false
  const language = languageOverride ?? languageOf(documentPath)
  const before = readFileSync(file, 'utf8')
  const base = withoutScreenshotSection(before, language)
  const section = blockOf(language, documentPath, files, language === 'en' ? enTitle : zhTitle)
  const after = insertSection(base, section)
  if (after === before) return false
  if (!checkOnly) writeFileSync(file, after)
  return true
}

const index = existsSync(join(root, 'docs', 'index.json'))
  ? JSON.parse(readFileSync(join(root, 'docs', 'index.json'), 'utf8'))
  : { plugins: [] }
const indexByPackage = new Map((index.plugins ?? []).map((plugin) => [plugin.name, plugin]))

const changed = []
const missing = []

for (const dir of readdirSync(join(root, 'plugins')).sort()) {
  const pluginRoot = join(root, 'plugins', dir)
  const packagePath = join(pluginRoot, 'package.json')
  if (!existsSync(packagePath)) continue
  const manifest = JSON.parse(readFileSync(packagePath, 'utf8'))
  const name = manifest.name ?? dir
  const entry = indexByPackage.get(name)
  const zhTitle = entry?.title?.zh || titleFromLocale(pluginRoot, 'zh') || name
  const enTitle = entry?.title?.en || titleFromLocale(pluginRoot, 'en') || name

  const files = screenshotsOf(pluginRoot)
  if (files.length === 0) {
    missing.push(dir)
    continue
  }
  if (files.length > MAX_SCREENSHOTS) {
    console.error(`${dir}: assets/screenshots has more than ${MAX_SCREENSHOTS} images`)
    process.exitCode = 1
  }
  const documents = readdirSync(pluginRoot)
    .filter((file) => /^README.*\.md$/u.test(file))
    .map((file) => [file, languageOf(file)])
  for (const [detail, language] of detailDocuments(pluginRoot)) documents.push([detail, language])
  for (const [document, language] of documents) {
    if (syncDocument(pluginRoot, document, files, zhTitle, enTitle, language)) changed.push(`${dir}/${document}`)
  }
  // The package must ship the screenshots.
  const shipsAssets = (manifest.files ?? []).some((entry) => {
    const value = String(entry).replace(/\/$/, '')
    return value === 'assets' || value === 'assets/screenshots' || value.startsWith('assets/screenshots/') || value === 'assets/**'
  })
  if (!shipsAssets) {
    console.error(`${dir}: package.json files does not ship assets/screenshots`)
    process.exitCode = 1
  }
}

if (checkOnly) {
  if (changed.length > 0) {
    console.error(`add-screenshot-block: ${changed.length} 个文档的截图区块未同步（运行 pnpm run screenshots）`)
    for (const file of changed) console.error(`  ${file}`)
    process.exit(1)
  }
  console.log(`add-screenshot-block: ${String(missing.length)} plugin(s) still without screenshots${missing.length ? `: ${missing.join(', ')}` : ''}`)
} else {
  console.log(`add-screenshot-block: ${changed.length} document(s) updated`)
  if (missing.length > 0) console.log(`  no screenshots yet: ${missing.join(', ')}`)
}