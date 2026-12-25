/**
 * Append the contact block to every plugin README (and locale detail document).
 *
 * A separate step rather than part of `import-plugin.mjs`, because the two have opposite
 * rules about the README. An import treats the source as authoritative — a plugin's own
 * documentation should follow its upstream — while the contact block exists only here and no
 * source has reason to carry it. Trying to do both in one pass means one of them wins, and the
 * one that loses is always the local addition.
 *
 * The QR code is written as a standard Markdown image, not raw HTML `<picture>`: DSH renders a
 * plugin's detail document with raw HTML omitted (`DetailDocument` → `MarkdownText omitHtml`),
 * so a `<picture>` block (including its nested `<img>`) disappears and only the group number
 * remains. A Markdown image is resolved by the detail page against the document's own directory
 * (`detailImage`), which also works offline from the installed package.
 *
 * Idempotent: an existing block (including the old `<picture>` variant) is replaced in place,
 * and a README that already ends with the Markdown block is left byte-identical.
 *
 * Usage: node scripts/add-contact-block.mjs
 *
 * @module dsh-vyra-plugins/add-contact-block
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, posix, resolve } from 'node:path'

/** The group the block invites people to. Kept here so the number has one home. */
const GROUP = '1121362543'

/**
 * Build the block for one document.
 * @param {'zh' | 'en'} language - document language.
 * @param {string} qrHref - the QR image path relative to the document, POSIX separators.
 */
function blockOf(language, qrHref) {
  if (language === 'en') {
    return `
## Community group

Questions, feature requests, or just curious how others use it — join the QQ group (group number ${GROUP}).

![QQ community group QR code, group number ${GROUP}](${qrHref})
`
  }
  return `
## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 ${GROUP}）。

![QQ 交流群二维码，群号 ${GROUP}](${qrHref})
`
}

function languageOf(file) {
  return /(?:\.en|英文)\.md$/iu.test(file) ? 'en' : 'zh'
}

/**
 * Remove an existing contact section.
 *
 * Older READMEs announce the block under different headings (`## 交流群`, `## QQ group`,
 * `## Community group`, ...), so identify the section by its content: a second-level heading
 * whose section mentions the group number and the QR image. Content sections that merely
 * mention the group are left alone.
 */
function withoutContactBlock(text) {
  const lines = text.split(/\r?\n/u)
  const headings = []
  for (let index = 0; index < lines.length; index += 1) {
    if (/^##\s+/u.test(lines[index])) headings.push(index)
  }
  let cutFrom = -1
  for (let index = 0; index < headings.length; index += 1) {
    const start = headings[index]
    const end = index + 1 < headings.length ? headings[index + 1] : lines.length
    const section = lines.slice(start, end).join('\n')
    if (cutFrom === -1 && section.includes(GROUP) && /qq-group\.png/iu.test(section)) cutFrom = start
  }
  if (cutFrom === -1) return text
  return lines.slice(0, cutFrom).join('\n').trimEnd()
}

/** Collect detail documents named by locale `meta.detail` (they replace the README on DSH's detail page). */
function detailDocuments(pluginRoot) {
  const documents = new Set()
  const localeDir = join(pluginRoot, 'locale')
  if (!existsSync(localeDir)) return documents
  for (const file of readdirSync(localeDir)) {
    if (!file.endsWith('.json')) continue
    try {
      const parsed = JSON.parse(readFileSync(join(localeDir, file), 'utf8'))
      const detail = parsed?.meta?.detail
      if (typeof detail === 'string' && /\.(?:md|markdown)$/iu.test(detail)) documents.add(detail)
    } catch {
      // A malformed locale file is reported by other checks; nothing to do here.
    }
  }
  return documents
}

const root = resolve(import.meta.dirname, '..')
let updated = 0
const skipped = []
const seen = new Set()

function syncDocument(pluginRoot, dir, documentPath) {
  const file = join(pluginRoot, ...documentPath.split('/'))
  if (!existsSync(file)) return
  const key = `${dir}/${documentPath}`
  if (seen.has(key)) return
  seen.add(key)
  const qrFile = join(pluginRoot, 'assets', 'qq-group.png')
  if (!existsSync(qrFile)) {
    skipped.push(`${key} (no assets/qq-group.png)`)
    return
  }
  const docDir = posix.dirname(documentPath)
  const qrRel = posix.relative(docDir === '.' ? '' : docDir, 'assets/qq-group.png')
  const qrHref = qrRel.startsWith('.') ? qrRel : `./${qrRel}`
  const language = languageOf(documentPath)
  const before = readFileSync(file, 'utf8')
  const base = withoutContactBlock(before)
  const after = `${base}\n${blockOf(language, qrHref)}`
  if (after !== before) {
    writeFileSync(file, after)
    updated += 1
  }
}

for (const dir of readdirSync(join(root, 'plugins'))) {
  const pluginRoot = join(root, 'plugins', dir)
  if (!existsSync(join(pluginRoot, 'package.json'))) continue

  const readmes = readdirSync(pluginRoot).filter((name) => /^README.*\.md$/u.test(name))
  if (readmes.length === 0) {
    skipped.push(`${dir} (no README)`)
    continue
  }
  for (const name of readmes) syncDocument(pluginRoot, dir, name)
  for (const detail of detailDocuments(pluginRoot)) syncDocument(pluginRoot, dir, detail)
}

console.log(`add-contact-block: ${String(updated)} document(s) updated`)
for (const entry of skipped) console.log(`  skipped ${entry}`)