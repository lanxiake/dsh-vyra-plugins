/**
 * React hook 顺序守卫。
 *
 * ## 为什么需要这条用例
 *
 * 2026-12-09 实测踩到：把对话窗口化的 state 写进了群聊视图的条件分支里 ——
 *
 *     ui.view === 'chat'
 *       ? (() => {
 *           const [chatLimit, setChatLimit] = options.useState(...)   // ← hook 在条件里
 *           ...
 *         })()
 *       : null
 *
 * 这不是"风格问题"，是 React 的硬约束：hook 的数量与顺序必须在每次渲染之间
 * 稳定。切到群聊多出 3 个 hook、切走又少 3 个，React 抛
 * "Rendered more/fewer hooks than during the previous render"，
 * **整个面板白掉**。
 *
 * 症状极具误导性：概览页一切正常（因为那时 IIFE 不执行），只有点「群聊」之后
 * 主区域整块变空 —— 看起来像群聊视图的渲染 bug，实际是 hook 顺序问题。
 * 真机快照实测：点群聊后 `total` 从 184 掉到 155，面板内容全没。
 *
 * `node --check` 查不出来（语法完全合法），ESLint 的 rules-of-hooks 能查但这
 * 仓库没配。所以直接用一条静态用例盯住。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const SRC_RAW = readFileSync(new URL('../lib/client/index.js', import.meta.url), 'utf8')

/**
 * 把注释抹成等长空格（**保留行号与缩进**，扫描结果才指得准）。
 *
 * ⚠️ 这一步不能省：本文件的注释里大段引用坏代码来说明原因，例如
 *
 *     * `ui.view === 'chat' ? (() => { const [x] = options.useState(...) })() : null`
 *
 * 不抹掉的话，那条**注释**会被当成真的条件块打开，后面所有 hook 全部误报 ——
 * 一条永远在红的闸门，很快就没人看了。
 */
const stripComments = (text) => {
  // 块注释：逐字符替换，换行保留（行号不变）。
  let out = text.replace(/\/\*[\s\S]*?\*\//gu, (match) => match.replace(/[^\n]/gu, ' '))
  // 行注释：`//` 到行尾（前面不能是 `:`，避免把 `http://` 当注释）。
  out = out.replace(/(^|[^:])\/\/.*$/gmu, (match, prefix) => prefix + ' '.repeat(match.length - prefix.length))
  return out
}

const SRC = stripComments(SRC_RAW)
const LINES = SRC.split('\n')

/** hook 调用（本仓库通过 `options.useXxx` 注入，没有直接 import react）。 */
const HOOK = /\boptions\.(useState|useRef|useEffect|useMemo|useCallback|useReducer|useContext)\b/u

/**
 * 找出所有"条件渲染 IIFE"里出现的 hook 调用。
 *
 * ## 算法
 *
 * 条件渲染在本仓库统一写成
 *
 *     xxx === 'y'
 *       ? (() => {
 *           ...这里可以有 hook 的话就是 bug...
 *         })()
 *       : null
 *
 * 所以只要：
 * 1. 找到 `? (() => {` / `&& (() => {` 这种**IIFE 的开头行**；
 * 2. 从那个 `{` 起做花括号配平，得出 IIFE 的**结束行**；
 * 3. 在这段行区间里找 hook 调用。
 *
 * 用花括号配平而不是"缩进/深度猜测"：后者会被上一行没闭合的圆括号带偏，
 * 把 IIFE 之后的顶层 hook 全算进来（第一版就误报了 L1853 的 diagRows）。
 */
function hooksInConditionals() {
  const found = []

  for (let i = 0; i < LINES.length; i++) {
    // IIFE 开头：三元或 && 后面紧跟 `(() => {` / `(function () {`
    if (!/\?\s*\(+\s*(\(\)\s*=>|function\s*\()/u.test(LINES[i])
      && !/&&\s*\(+\s*(\(\)\s*=>|function\s*\()/u.test(LINES[i])) continue

    // 找这一行（或后续行）里 IIFE 体的第一个 `{`
    let depth = 0
    let started = false
    let endLine = -1
    for (let j = i; j < LINES.length; j++) {
      for (const ch of LINES[j]) {
        if (ch === '{') { depth++; started = true } else if (ch === '}') {
          depth--
          if (started && depth === 0) { endLine = j; break }
        }
      }
      if (endLine >= 0) break
    }
    if (endLine < 0) continue // 没配平（跨到文件尾）：不猜

    // 在这个区间里找 hook
    for (let j = i; j <= endLine; j++) {
      if (HOOK.test(LINES[j])) {
        found.push({ line: j + 1, opened: i + 1, text: LINES[j].trim() })
      }
    }
    // 跳过已扫描的区间，避免嵌套 IIFE 重复报
    i = endLine
  }

  return found
}

test('★ 没有 hook 写在条件分支里（否则切视图时整个面板白掉）', () => {
  const bad = hooksInConditionals()
  assert.deepEqual(
    bad.map((b) => `L${b.line} (块从 L${b.opened} 开始): ${b.text}`),
    [],
    '★ hook 必须在组件顶层无条件调用。放进条件分支会让 React 在切视图时抛 '
      + '"Rendered more/fewer hooks than during the previous render"，整个面板变空。',
  )
})

test('对话窗口化的状态声明在组件顶层（不在群聊 IIFE 里）', () => {
  const chatBlockAt = LINES.findIndex((l) => l.includes("ui.view === 'chat'"))
  assert.ok(chatBlockAt > 0, '应当能找到群聊视图的分支')

  for (const name of ['chatLimit', 'locatorOpen']) {
    const at = LINES.findIndex((l) => l.includes(`const [${name}, set`))
    assert.ok(at >= 0, `应当声明 ${name}`)
    assert.ok(at < chatBlockAt,
      `★ ${name} 必须在群聊分支**之前**声明（现在在 L${at + 1}，分支在 L${chatBlockAt + 1}）`)
  }

  // 群聊分支之后不许再出现这三个名字的声明。
  const tail = LINES.slice(chatBlockAt).join('\n')
  assert.doesNotMatch(tail, /const \[chatLimit, setChatLimit\]/u, '★ chatLimit 不许在群聊分支里声明')
  assert.doesNotMatch(tail, /const \[locatorOpen, setLocatorOpen\]/u, '★ locatorOpen 不许在群聊分支里声明')
  assert.doesNotMatch(tail, /const chatListRef = options\.useRef/u, '★ chatListRef 不许在群聊分支里声明')
})

test('每条 hook 调用都通过 options 注入（本仓库不直接 import react 的 hook）', () => {
  // 直接调裸 useState 会在真实宿主里拿不到那个实例（本插件的 options 才是真相源）。
  assert.doesNotMatch(SRC, /(^|[^.\w$])(useState|useEffect|useRef)\s*\(/u,
    'hook 必须走 options.useXxx（裸调用拿不到宿主注入的那个实例）')
})
