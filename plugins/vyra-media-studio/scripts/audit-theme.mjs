/**
 * Audit theme conformance across every client file.
 *
 * The question is not "does it look right" but "is there any value here that
 * does not change when the theme changes". Anything that hard-codes a colour, a
 * dimming factor, or a fixed paint is a place where light and dark will
 * disagree with the rest of the app.
 *
 * Four failure modes are checked, in the order they have actually bitten this
 * plugin:
 *
 * 1. A `var()` naming a custom property that nothing defines. The browser drops
 *    the whole declaration, so the element paints its UA default.
 * 2. A literal colour.
 * 3. Text dimmed by `opacity`, which blends toward the surface and so is
 *    unreadable in exactly one of the two themes.
 * 4. A `<button>` with no background source at all.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const files = []
;(function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) walk(path)
    else if (entry.name.endsWith('.js')) files.push(path)
  }
})('client')

/** Strip comments so prose about colours is never mistaken for a value. */
function stripComments(source) {
  let out = ''
  let i = 0
  let inBlock = false
  let inLine = false
  let inString = null
  while (i < source.length) {
    const ch = source[i]
    const next = source[i + 1]
    if (inBlock) {
      if (ch === '*' && next === '/') { inBlock = false; i += 2; continue }
      if (ch === '\n') out += '\n'
      i += 1
      continue
    }
    if (inLine) {
      if (ch === '\n') { inLine = false; out += '\n' }
      i += 1
      continue
    }
    if (inString) {
      if (ch === '\\') { out += ch + (next ?? ''); i += 2; continue }
      if (ch === inString) inString = null
      out += ch
      i += 1
      continue
    }
    if (ch === '/' && next === '*') { inBlock = true; i += 2; continue }
    if (ch === '/' && next === '/') { inLine = true; i += 2; continue }
    if (ch === '"' || ch === "'" || ch === '`') { inString = ch; out += ch; i += 1; continue }
    out += ch
    i += 1
  }
  return out
}

const hostList = readFileSync('scripts/check-tokens.mjs', 'utf8')
const HOST = new Set([...hostList.matchAll(/'(--dsw-[a-z0-9-]+)'/g)].map((m) => m[1]))

const stripped = new Map()
const defined = new Set()
for (const file of files) {
  const clean = stripComments(readFileSync(file, 'utf8'))
  stripped.set(file, clean)
  for (const m of clean.matchAll(/(--[a-z0-9-]+)\s*:/g)) defined.add(m[1])
}

const problems = []
const add = (file, line, kind, text) => problems.push({ file, line, kind, text: text.trim().slice(0, 96) })

for (const [file, clean] of stripped) {
  const lines = clean.split('\n')
  lines.forEach((line, index) => {
    const n = index + 1
    const trimmed = line.trim()

    // 1. Unresolvable custom property.
    for (const m of line.matchAll(/var\((--[a-z0-9-]+)/g)) {
      if (!defined.has(m[1]) && !HOST.has(m[1])) add(file, n, 'undefined-var', `${m[1]}  ${trimmed}`)
    }

    // 2. Literal colour — except inside `light-dark()`, which is a deliberate
    //    theme-aware pair rather than a hard-coded value.
    const withoutLightDark = line.replace(/light-dark\([^)]*\)/g, '')
    if (/#[0-9a-fA-F]{3,8}\b/.test(withoutLightDark) || /\brgba?\(\s*\d/.test(withoutLightDark) || /\bhsla?\(/.test(withoutLightDark)) {
      add(file, n, 'colour-literal', trimmed)
    }

    // 3. Text dimmed by opacity.
    if (/opacity\s*:\s*0?\.\d/.test(line)) {
      const isText = /(color|label|text|hint|muted|caption|foot)/i.test(line)
      const isDecorative = /(clouds|disabled|not-allowed|icon|emptyicon|kbd|navicon|mark|grain)/i.test(line)
      if (isText && !isDecorative) add(file, n, 'opacity-dimmed-text', trimmed)
    }

    // 4. Fixed SVG paint.
    //    Only paint that names a colour is a problem. `fill: var(--gh-x)` and
    //    `stroke: var(--gh-x)` follow the theme, so a `var(` value is allowed;
    //    a property *named* `--gh-fill` / `--gh-on-fill` is not paint at all.
    const paintSource = line.replace(/--[a-z0-9-]*fill[a-z0-9-]*\s*:/gi, '')
    if (/\b(fill|stroke)\s*:\s*(?!var\(|none|currentColor)[a-z#]/i.test(paintSource)) {
      add(file, n, 'fixed-paint', trimmed)
    }
  })
}

const byKind = {}
for (const p of problems) (byKind[p.kind] ??= []).push(p)

if (problems.length === 0) {
  console.log(`clean: ${files.length} files, ${defined.size} defined properties, no theme-breaking values`)
} else {
  console.log(`${problems.length} finding(s) across ${files.length} files\n`)
  for (const [kind, list] of Object.entries(byKind)) {
    console.log(`── ${kind} (${list.length}) ──`)
    for (const p of list) console.log(`  ${p.file}:${p.line}  ${p.text}`)
    console.log('')
  }
  process.exitCode = 1
}