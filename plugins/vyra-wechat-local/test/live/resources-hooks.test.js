// 资源浏览页的**源码级护栏**：`useMediaStream` 里的每一个 hook 都必须是无条件调用的。
//
// 为什么要有这条：React 靠**调用顺序**认 hook。只要函数体里出现一条会在某些渲染上先把函数
// 交出去的 `return`（`if (!account) return …` 这种不带大括号的也算），第一次渲染
// （`account === null`）与第二次渲染（真账号）就会数出不同的 hook 个数，React 当场抛
// `Rendered more hooks than during the previous render`。
//
// 为什么不能靠渲染冒烟兜住：`test/live/resources-page.mjs` 与 `chat-page.mjs` 的状态桩每轮都把
// `internals.cursor = 0` 重置、组件从头求值（见 `src/live/state.js` 文件头），**hook 个数对不上
// 这件事在桩里根本表示不出来**。所以这条不变量只能在源码上钉。
//
// 怎么钉（只数 `{}` 的层次，`()` / `[]` 不参与——它们不改语句的层次）：
//   1. 先把**箭头函数的函数体**整段排掉：`useCallback(async (item) => { … })` 里也有自己的
//      `return`，它不是 `useMediaStream` 的早退（第一版漏了这一步，把正确代码判红过）；
//   2. 剩下的就是 `useMediaStream` 自己的语句层，在这一层上：
//      - 最后一条 hook 之前不许有 `return`（含 `if (…) return …`：它前面是 `)`，算一条语句）；
//      - hook 不许紧跟在 `&&` / `||` / `?` 后面；
//      - 最后一条 hook 之后不许再有 hook。
//
// 增删 hook 不受影响；**挪动**了、或套进条件里，才会红。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const FILE = new URL('../../src/live/components/resources-grid.js', import.meta.url)
const source = readFileSync(FILE, 'utf8')

/** `src/live/react.js` / `state.js` / 本页共用件导出的 hook。 */
const HOOKS = new Set([
  'useState', 'useEffect', 'useCallback', 'useMemo', 'useRef', 'useReducer',
  'useRefState', 'useResetOnAccount', 'useMediaStream', 'useAccount', 'useStream', 'useVoice',
])

/**
 * 一层很薄的词法器：注释与字符串抹成占位，标识符/数字/`=>`/标点各算一个 token。
 *
 * `=>` 必须整个一个 token：拆成 `=` 与 `>` 就认不出箭头函数体，护栏会把 `useCallback` 里的
 * 顶层 `return` 当成函数体的早退。
 */
function tokenize(text) {
  const tokens = []
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (/\s/u.test(ch)) { i += 1; continue }
    if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i += 1
      continue
    }
    if (ch === '/' && text[i + 1] === '*') {
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1
      i += 2
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      const start = i
      i += 1
      while (i < text.length && text[i] !== quote) { if (text[i] === '\\') i += 1; i += 1 }
      tokens.push({ value: '<str>', index: start })
      i += 1
      continue
    }
    if (/[A-Za-z_$]/u.test(ch)) {
      const start = i
      while (i < text.length && /[\w$]/u.test(text[i])) i += 1
      tokens.push({ value: text.slice(start, i), index: start })
      continue
    }
    if (ch === '=' && text[i + 1] === '>') {
      tokens.push({ value: '=>', index: i })
      i += 2
      continue
    }
    tokens.push({ value: ch, index: i })
    i += 1
  }
  return tokens
}

const tokens = tokenize(source)

/** 每个 token 之前的 `{}` 深度（`}` 先减，`{` 后加）。 */
const depthOf = []
{
  let depth = 0
  for (const token of tokens) {
    if (token.value === '}') depth -= 1
    depthOf.push(depth)
    if (token.value === '{') depth += 1
  }
}

const lineOfIndex = (index) => source.slice(0, index).split('\n').length

/** 找出 `export function <name>` 的函数体，返回 [开括号之后, 闭括号之前) 的 token 下标。 */
function bodyRange(name) {
  const fnIndex = tokens.findIndex((token) => token.value === 'function')
  assert.ok(fnIndex >= 0, '这个文件里没有 `function` 声明？')
  const at = tokens.findIndex((token, k) => token.value === name && k > fnIndex)
  assert.ok(at > 0, `找不到 \`export function ${name}\`——函数被改名/挪走，这条护栏要跟着更新`)
  const open = tokens.findIndex((token, k) => k > at && token.value === '{')
  const bodyDepth = depthOf[open] + 1
  const level = []
  for (let k = open + 1; k < tokens.length; k += 1) {
    if (depthOf[k] < bodyDepth) break
    level.push(k)
  }
  return { start: open + 1, end: level.at(-1) + 1, bodyDepth }
}

/**
 * 把箭头函数与**函数表达式**的函数体整段排掉：`useCallback((x) => { … })`、
 * `useEffect(function () { … })` 里的 `return` / `useState` 属于**另一个函数**，与
 * `useMediaStream` 自身的 hook 顺序无关。不排掉它们，护栏会把正确代码判红（第一版犯过）。
 *
 * 只找这一层上出现的 `=>` 或 `function (`：它们后面若是 `{`，把整个 `{ … }` 排掉。
 *
 * @param {{ start: number, end: number, bodyDepth: number }} range
 * @returns {Set<number>} 要忽略的 token 下标
 */
function nestedBodyTokens({ start, end, bodyDepth }) {
  const ignored = new Set()
  for (let k = start; k < end; k += 1) {
    if (depthOf[k] !== bodyDepth) continue
    const opens = tokens[k].value === '=>' || tokens[k].value === 'function'
    if (!opens) continue
    const brace = tokens[k].value === '=>' ? k + 1 : k + 1
    if (tokens[brace]?.value !== '{') continue
    const depth = depthOf[brace]
    for (let m = brace; m < end; m += 1) {
      ignored.add(m)
      if (depthOf[m] === depth && tokens[m].value === '}') break
    }
    ignored.add(k)
  }
  return ignored
}

/**
 * `useMediaStream` 的语句层：函数体这一层、且不在任何嵌套函数体里的 token。
 *
 * 「这一层」按**排掉嵌套体之后**重新算：嵌套体内部的 `{}` 不参与层次判断。否则嵌套体自己
 * 的 `}` 会被当成函数体的结束，后面被错误多缩进/少缩进的代码就会被漏掉（第二次犯过）。
 */
function statementLevel(name) {
  let range = bodyRange(name)
  const ignored = new Set()
  for (let pass = 0; pass < 3; pass += 1) {
    for (const k of nestedBodyTokens(range)) ignored.add(k)
    range = effectiveRange(range, ignored)
  }
  const level = []
  for (let k = range.start; k < range.end; k += 1) {
    if (ignored.has(k)) continue
    if (effectiveDepth(k, ignored) !== range.bodyDepth) continue
    level.push({ k, value: tokens[k].value, line: lineOfIndex(tokens[k].index) })
  }
  return level
}

/** 排掉嵌套体之后，一个 token 的真实层次。 */
function effectiveDepth(k, ignored) {
  let depth = depthOf[k]
  // 每被一个已排掉的嵌套体「包住」，就少算一层（嵌套体开头的 `{` 已在 ignored 里）。
  for (const start of ignored) {
    if (start >= k) continue
    if (tokens[start].value !== '{') continue
    // 找这个体的结束：深度回到它自己那一层
    const own = depthOf[start]
    for (let m = start + 1; m <= k; m += 1) {
      if (m === k) { depth -= 1; break }
      if (depthOf[m] === own && tokens[m].value === '}') break
    }
  }
  return depth
}

/** 排掉若干 token 之后，剩下的语句层从哪到哪。 */
function effectiveRange(range, ignored) {
  let start = range.start
  while (start < range.end && (ignored.has(start) || effectiveDepth(start, ignored) !== range.bodyDepth)) start += 1
  let end = range.end
  while (end > start && (ignored.has(end - 1) || effectiveDepth(end - 1, ignored) !== range.bodyDepth)) end -= 1
  return { ...range, start, end: end + 1 }
}

/** 语句层里「自己就是一条语句」的 token：前一个 token 是 `;` / `{` / `}` / `)` / `]`。 */
const startsStatement = (level, idx) => {
  const previous = tokens[level[idx].k - 1]?.value
  return [';', '{', '}', ')', ']'].includes(previous)
}

test('useMediaStream：每一个 hook 都在函数体顶层、无条件调用（R1 的护栏）', () => {
  const level = statementLevel('useMediaStream')
  assert.ok(level.length > 30, `语句层只取到 ${level.length} 个 token，解析多半坏了`)

  const hooks = level.filter((entry, idx) => /^use[A-Z]\w*$/u.test(entry.value)
    && HOOKS.has(entry.value)
    && level[idx + 1]?.value === '(')
  assert.ok(hooks.length >= 5, `只认出 ${hooks.length} 个 hook，词法器多半没跟上写法`)

  const lastHookLine = hooks.at(-1).line

  // 1) 最后一条 hook 之前，语句层不许有 `return`（`if (…) return …` 也算一条语句）。
  const early = level.filter((entry, idx) => entry.value === 'return'
    && startsStatement(level, idx)
    && entry.line < lastHookLine)
  assert.deepEqual(early.map((entry) => `:${entry.line}`), [],
    'hook 之前出现了函数体顶层的 return——第二次渲染的 hook 个数会和第一次不一样，'
    + 'React 会抛 `Rendered more hooks than during the previous render`。'
    + '把早退挪进 effect 回调里，或挪到最后一条 hook 之后。')

  // 2) hook 不许紧跟在 && / || / ? 后面（那就是条件调用）。
  //    「紧挨着」要跳过语句末尾那个可选的 `,`：`…, setX] = useState()` 里 `,` 不是条件。
  const guarded = hooks.filter((entry) => {
    const idx = level.findIndex((item) => item.k === entry.k)
    let previous = level[idx - 1]?.value
    if (previous === ',') previous = level[idx - 2]?.value
    return previous === '&&' || previous === '||' || previous === '?'
  })
  assert.deepEqual(guarded.map((entry) => `${entry.value} @:${entry.line}`), [],
    'hook 不许写在 && / || / ?: 的条件分支里')

  // 3) 最后一条 hook 之后不许再出现 hook。
  const afterLastHook = hooks.filter((entry) => entry.line > lastHookLine)
  assert.deepEqual(afterLastHook.map((entry) => `${entry.value} @:${entry.line}`), [],
    '最后一条 hook 之后又出现了 hook')
})

test('`return undefined` 只出现在 effect 回调里，函数体顶层最后交还的是 `{ ...state, reload, remove }`', () => {
  // 直接看**源码原文**里 `useMediaStream` 的函数体，不经过词法器：这条要的是「读得懂」。
  const start = source.indexOf('export function useMediaStream(')
  const bodyStart = source.indexOf('{', start)
  const bodyEnd = source.indexOf('\n}\n', bodyStart)
  const body = source.slice(bodyStart, bodyEnd)

  // 函数体顶层的 return 恰好两行缩进、以 `return` 开头。
  const topLevelReturns = body.split('\n')
    .map((line, index) => ({ line: index + 1, text: line }))
    .filter((entry) => /^\s{2}return\b/u.test(entry.text))
  assert.equal(topLevelReturns.length, 1,
    `函数体顶层应当只有最后那一条 return，实际：${topLevelReturns.map((entry) => `第 ${entry.line} 行「${entry.text.trim()}」`).join('；')}`)
  assert.match(topLevelReturns[0].text.trim(), /^return \{ \.\.\.state, reload, remove, loadMore \}$/u,
    `那条 return 必须交出 \`{ ...state, reload, remove, loadMore }\`，实际是：${topLevelReturns[0].text.trim()}`)

  // 带条件的早退：`if (…) return …`（不带大括号）在函数体顶层不许出现——这正是 R1 的形状。
  // 更深缩进里的是回调（effect 的 async 体、`remove` 的实现），与 hook 个数无关。
  const conditional = body.split('\n')
    .map((line, index) => ({ line: index + 1, text: line }))
    .filter((entry) => /^ {2}if \(.*\)\s+return\b/u.test(entry.text))
  assert.deepEqual(conditional.map((entry) => `第 ${entry.line} 行「${entry.text.trim()}」`), [],
    '函数体顶层出现了 `if (…) return …` 这种早退——它会在某些渲染上先把函数交出去，hook 个数就变了')

  // 带大括号的早退块：顶层 `if (…) {` 里出现 `return`，等价于早退。
  // 这也是 R1 指的那种结构，只是多了一对括号——**不能不查**。
  const lines = body.split('\n')
  for (let index = 0; index < lines.length; index += 1) {
    if (!/^ {2}if \(/u.test(lines[index]) || !lines[index].trimEnd().endsWith('{')) continue
    const inner = []
    for (let k = index + 1; k < lines.length; k += 1) {
      if (/^ {2}\}/u.test(lines[k])) break
      if (/^ {4}return\b/u.test(lines[k])) inner.push(k + 1)
    }
    assert.deepEqual(inner, [], `函数体顶层的 if 块里（第 ${index + 1} 行开始）出现了 return，`
      + '那就是「hook 还没走完先交函数」的早退：'
      + inner.map((n) => `第 ${n} 行「${lines[n - 1].trim()}」`).join('；'))
  }

  // `return undefined`（effect 回调里的早退）可以有，但只能在更深的缩进里。
  for (const entry of lines.map((text, index) => ({ line: index + 1, text }))) {
    if (!/return undefined/u.test(entry.text)) continue
    assert.match(entry.text, /^\s{6,}return undefined/u,
      `\`return undefined\` 只该出现在 effect 回调里（更深的缩进），第 ${entry.line} 行太浅：${entry.text.trim()}`)
  }
})
