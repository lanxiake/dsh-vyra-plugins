/**
 * Render the stylesheet by executing the real component, then audit it.
 *
 * This is the check that would have saved four rounds of wrong conclusions.
 * Every earlier attempt read the source or the bundle as text, and each was
 * wrong in a different way: one regex dropped short declarations, another
 * mistook nested quotes for string boundaries and invented a `true` selector,
 * a third filtered by content and silently lost `background-color`. Grep does
 * not understand code.
 *
 * Here the module is imported with a stubbed React, `Styles()` is called, and
 * the string it hands to `createElement` is the exact CSS the browser receives.
 */
import { writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

/** The host supplies React at runtime; Node needs a stand-in to import the module. */
function ensureReactStub() {
  const dir = 'node_modules/react'
  if (existsSync(`${dir}/index.js`)) return
  mkdirSync(dir, { recursive: true })
  writeFileSync(`${dir}/package.json`, JSON.stringify({
    name: 'react', version: '0.0.0-stub', type: 'module',
    main: 'index.js', exports: { '.': './index.js' },
  }, null, 2), 'utf8')
  writeFileSync(`${dir}/index.js`, [
    'export const createElement = (...args) => ({ __el: args })',
    'export const useState = (i) => [typeof i === "function" ? i() : i, () => {}]',
    'export const useEffect = () => {}',
    'export const useLayoutEffect = () => {}',
    'export const useCallback = (fn) => fn',
    'export const useMemo = (fn) => fn()',
    'export const useRef = (v) => ({ current: v })',
    'export const useId = () => "probe"',
    'export const useReducer = (r, i) => [i, () => {}]',
    'export const createContext = () => ({ Provider: (p) => p.children, Consumer: () => null })',
    'export const Fragment = Symbol("Fragment")',
    'export default { createElement, useState, useEffect, useCallback, useMemo, useRef, useId }',
  ].join('\n'), 'utf8')
}

function readStylesheet() {
  ensureReactStub()
  mkdirSync('.probe', { recursive: true })
  writeFileSync('.probe/read-css.mjs', [
    "import { Styles } from '../client/ui/kit.js'",
    'const element = Styles()',
    'const children = element.__el[2]',
    'if (typeof children !== "string") {',
    '  console.error("Styles() did not return a string child; got " + typeof children)',
    '  process.exit(1)',
    '}',
    'process.stdout.write("CSS_START" + children + "CSS_END")',
  ].join('\n'), 'utf8')

  const raw = execFileSync(process.execPath, ['.probe/read-css.mjs'], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  })
  const a = raw.indexOf('CSS_START')
  const b = raw.indexOf('CSS_END')
  if (a === -1 || b === -1) throw new Error('probe output not understood')
  return raw.slice(a + 'CSS_START'.length, b)
}

let css
try {
  css = readStylesheet()
} catch (error) {
  console.error('could not render Styles():', error.message)
  if (error.stderr) console.error(String(error.stderr).slice(0, 800))
  process.exit(1)
}

/** Every top-level selector, in source order. */
function topLevelSelectors(sheet) {
  const out = []
  let depth = 0
  let buffer = ''
  for (const ch of sheet) {
    if (ch === '{') {
      if (depth === 0) out.push(buffer.trim())
      depth += 1
      buffer = ''
    } else if (ch === '}') {
      depth -= 1
      buffer = ''
    } else if (depth === 0) {
      buffer += ch
    }
  }
  return out
}

const selectors = topLevelSelectors(css)
const open = (css.match(/{/g) ?? []).length
const close = (css.match(/}/g) ?? []).length
const junk = selectors.filter((s) => ['true', 'false', 'undefined', 'null', ''].includes(s))

console.log(`stylesheet: ${css.length} chars, ${selectors.length} top-level rules`)
console.log(`braces: ${open} / ${close}`)

const rules = [
  ['braces balanced', open === close],
  ['no bare values leaking into selectors', junk.length === 0],
  ['.ms-btn present', selectors.includes('.ms-btn')],
  ['.ms-btn paints a surface of its own', /\.ms-btn \{[^}]*background-color: color-mix\(/.test(css)],
  ['.ms-btn is 999px rounded', /\.ms-btn \{[^}]*border-radius: 999px/.test(css)],
  ['only .ms-primary paints a button with a pastel', /\.ms-btn\.ms-primary \{[^}]*background-color: var\(--gh-mint\)/.test(css)],
  ['no rotate anywhere', !css.includes('rotate(')],
  ['hover never slides sideways', !/hover[^{]*\{[^}]*translateX/.test(css)],
  ['accent uses a host token', /--gh-accent: var\(--dsw-alias-[a-z0-9-]+\)/.test(css)],
  ['the pastel palette is defined for light', /--gh-mint: color-mix\(/.test(css)],
  ['the pastel palette is restated for dark', /body\[data-ds-dark-theme\] \.ms-root \{[^}]*--gh-mint:/.test(css)],
  ['a selected row takes a fill AND its label', /\[aria-current="true"\][^{]*\{[^}]*(background-color: var\(--gh-fill\)[^}]*color: var\(--gh-on-fill\)|color: var\(--gh-on-fill\)[^}]*background-color: var\(--gh-fill\))/.test(css)],
  ['no literal colours outside light-dark()', !/#[0-9a-f]{3,8}\b/i.test(css.replace(/light-dark\([^)]*\)/g, ''))],
  ['no debug placeholder left behind', !/magenta|\b255,\s*0,\s*255\b/.test(css)],
]

let failed = 0
for (const [label, ok] of rules) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`)
  if (!ok) failed += 1
}

if (failed) {
  console.log('\n── selectors that look wrong ──')
  for (const s of junk) console.log(`  ${JSON.stringify(s)}`)
}

process.exitCode = failed ? 1 : 0