// 组件必须经 h() 渲染，不许当普通函数直接调用。
//
// ## 真机事故
//
// 通讯录页把 `Avatar(...)`、`ContactRow(...)` 直接当函数调用。`Avatar` 内部有
// `useMemo` / `useState` / `useEffect` / `useRef`，在 `.map()` 里按行数调用时，
// 这些 hook 会登记到**父组件**的 hook 链表上——行数一变 hook 数量就变，
// React 抛 #310（Rendered more/fewer hooks than expected），
// 宿主把整个 `main` 槽标记 crashed，页面**白屏**。
//
// 当时的冒烟全绿，因为它只渲染单页、且行数固定，从没触发「hook 数量变化」。
//
// 这条门禁直接查源码：出现 `SomeComponent({ ... })` 这种调用点就是错。
// `h(SomeComponent, {...})` 是正确写法，不会命中。
//
// 跑法：node --test test/live/component-calls.test.js

import assert from 'node:assert/strict'
import test from 'node:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../src/live/', import.meta.url))

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (entry.name.endsWith('.js')) out.push(full)
  }
  return out
}

/** 不是组件的构造函数：直接 `new X({...})` 或普通构造都是正常用法。 */
const CONSTRUCTORS = new Set(['URLSearchParams', 'URL', 'Error', 'LiveError', 'Map', 'Set', 'Date', 'AbortController', 'Promise', 'Object', 'Array'])

/**
 * 从 `from` 起找到「函数体」那一对花括号，返回体内文本。
 *
 * 不能直接 `indexOf('{')`：参数里就有 `{ title }`，从它开始数会立刻配平、
 * 只拿到 `{ title }` 这一小段，于是 hook 一个都看不见（自测就是这么抓到它的）。
 * 正确做法：先跨过参数列表的右括号，再找函数体的左花括号。
 */
function bodyAfter(text, from) {
  // 跳过参数列表：从函数名后的第一个 `(` 起找到配平的 `)`
  let i = text.indexOf('(', from)
  if (i < 0) return ''
  let depth = 0
  for (; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1
    else if (text[i] === ')') { depth -= 1; if (depth === 0) break }
  }
  // 之后第一个 `{` 就是函数体
  let start = text.indexOf('{', i)
  if (start < 0) return ''
  let brace = 0
  let end = start
  for (; end < text.length; end += 1) {
    if (text[end] === '{') brace += 1
    else if (text[end] === '}') { brace -= 1; if (brace === 0) break }
  }
  return text.slice(start, end + 1)
}

/**
 * 收集整个 `src/live` 里**含 hook** 的函数名。
 *
 * 判据只看「函数体里有没有 `useXxx(`」——这正是 React #310 的成因：
 * hook 会登记到调用方（父组件）的链表上，行数一变数量就变。
 * **不含 hook** 的纯函数组件直接调用是安全的（`sns` 页的 `FilterPanel` 就是，
 * 冒烟桩还特意依赖这种直接求值）。
 */
function hookyNames(files) {
  const names = new Set()
  const HOOK = /(?:^|[^\w.$])use[A-Z][A-Za-z0-9]*\s*\(/u
  for (const { text } of files) {
    for (const m of text.matchAll(/(?:^|\n)\s*(?:export\s+)?(?:async\s+)?function\s+([A-Z][A-Za-z0-9]*)\s*\(/gu)) {
      if (HOOK.test(bodyAfter(text, m.index))) names.add(m[1])
    }
    for (const m of text.matchAll(/(?:^|\n)\s*(?:export\s+)?const\s+([A-Z][A-Za-z0-9]*)\s*=\s*(?:\([^)]*\)|[A-Za-z0-9_]+)\s*=>/gu)) {
      if (HOOK.test(bodyAfter(text, m.index))) names.add(m[1])
    }
  }
  return names
}

/** 行内所有「大写名({」形式的调用点（排除定义行与注释）。 */
function offendingCalls(text) {
  const hits = []
  text.split('\n').forEach((line, index) => {
    const t = line.trim()
    if (!t || t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return
    // 定义行：这些不是调用
    if (/^(export\s+)?(async\s+)?function\s+[A-Z]/.test(t)) return
    if (/^(export\s+)?(const|let|var)\s+[A-Z]/.test(t)) return

    for (const m of line.matchAll(/(^|[^\w.$])([A-Z][A-Za-z0-9]*)\s*\(\s*\{/gu)) {
      const name = m[2]
      if (CONSTRUCTORS.has(name)) continue
      // `XxxSetter({...})` 之类：以小写开头的不匹配；setXxx 也要放行
      if (/^set[A-Z]/.test(name)) continue
      hits.push({ line: index + 1, name, text: t.slice(0, 100) })
    }
  })
  return hits
}

test('含 hook 的组件没有被当普通函数直接调用（否则会 React #310 白屏）', () => {
  const files = walk(root).map((file) => ({
    rel: file.slice(root.length).replace(/\\/g, '/'),
    text: readFileSync(file, 'utf8'),
  }))
  const hooky = hookyNames(files)

  const offenders = []
  for (const { rel, text } of files) {
    for (const hit of offendingCalls(text)) {
      // 只拦「被调用者确实含 hook」的；纯函数组件直接调用是安全的
      if (!hooky.has(hit.name)) continue
      offenders.push(`${rel}:${hit.line}  ${hit.name}({ … })  -> 应写成 h(${hit.name}, { … })`)
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `这些地方把**含 hook** 的组件当函数调用了（hook 会挂到父组件上，行数变化即 #310，整页白屏）：\n${offenders.join('\n')}`,
  )
})

test('门禁自身有效：能认出含 hook 的直接调用，且放行纯函数组件与 h()', () => {
  const sample = [
    "import { h } from '../react.js'",
    'export function Card({ title }) {',
    '  const [open, setOpen] = useState(false)',
    '  return h(Row, { title, open })',
    '}',
    'function Row({ title }) {',
    '  return h("div", null, title)',
    '}',
    'function Plain({ title }) {',
    '  return h("span", null, title)',
    '}',
    'const ok = Plain({ title: "x" })',
    'const bad = Card({ title: "x" })',
  ].join('\n')
  const files = [{ rel: 'sample.js', text: sample }]
  const hooky = hookyNames(files)
  assert.ok(hooky.has('Card'), 'Card 体内有 useState，应当被认成含 hook')
  assert.ok(!hooky.has('Plain'), 'Plain 体内没有 hook')

  const hits = offendingCalls(sample).filter((hit) => hooky.has(hit.name))
  assert.equal(hits.length, 1, '应当只认出 Card 那一条')
  assert.equal(hits[0].name, 'Card')
})