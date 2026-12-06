import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../lib/client/index.js', import.meta.url), 'utf8')

/**
 * 真机踩过两次同类崩溃，都是**整个面板插槽崩掉**而单元测试全绿：
 * - `IconChat is not defined`（用了没 import）
 * - `Cannot access 'chatTarget' before initialization`（const 暂时性死区）
 *
 * 这条用例盯第二类。它刻意**保守**：
 * - 只看 `BotPanel` 函数体里**同一大括号层**的 `const X =` 声明；
 * - 只把"前面出现 `X` 且后面紧跟 `.`、`(`、`)`、`,`、`]`、`}`"算作读取
 *   （排除对象字面量的键 `text:`、形参 `(next) =>` 这两种误报）；
 * - 注释行整行跳过。
 *
 * 保守的意思是：它宁可漏掉一些边角情况，也不产生误报 —— 一条会误报的闸门很快
 * 就会被人加 `skip`，那时它连真问题也拦不住了。
 */
test('★ BotPanel 同一层里每个 const 都不在被声明之前被读取（真机踩过 TDZ 崩溃）', () => {
  const start = src.indexOf('const BotPanel =')
  assert.ok(start > 0, 'BotPanel 应当存在')

  let depth = 0
  let i = src.indexOf('{', start)
  let end = -1
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}') { depth--; if (depth === 0) { end = i; break } }
  }
  assert.ok(end > start, 'BotPanel 应当是完整的函数')
  const body = src.slice(start, end + 1)

  /**
   * **先把注释抹成空格**（长度不变，所以下面所有 index 都还对得上）。
   *
   * 为什么不用"跳过注释行"那种行级启发式：块注释里的 Markdown 反引号（`` `field` ``）、
   * 中文标点都会干扰行判断，实测会把一句普通说明误判成"先用了后声明"。整块抹掉最干净。
   */
  const stripped = body
    .replace(/\/\*[\s\S]*?\*\//gu, (match) => ' '.repeat(match.length))
    .replace(/(^|[^:])\/\/.*$/gmu, (match, prefix) => `${prefix}${' '.repeat(match.length - prefix.length)}`)

  // 每个字符位置的大括号深度
  const depthAt = new Int32Array(stripped.length)
  let d = 0
  for (let k = 0; k < stripped.length; k++) {
    const ch = stripped[k]
    if (ch === '{') { d++; depthAt[k] = d } else if (ch === '}') { depthAt[k] = d; d-- } else depthAt[k] = d
  }

  const decls = new Map()
  for (const m of stripped.matchAll(/(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=/g)) {
    if (!decls.has(m[1])) decls.set(m[1], { at: m.index, depth: depthAt[m.index] })
  }
  assert.ok(decls.size > 5, `应当扫到若干声明（实际 ${decls.size}）`)

  const offenders = []
  for (const [name, decl] of decls) {
    const safe = name.replace(/\$/g, '\\$')
    // 读取的形态：出现在这些上下文之一（不是对象键、不是形参）
    const useRe = new RegExp(
      `(?<![\\w$.])${safe}(?=\\s*[.(\\[\\]},+)|&?:])`,
      'g',
    )
    for (const m of stripped.slice(0, decl.at).matchAll(useRe)) {
      if (depthAt[m.index] !== decl.depth) continue
      const lineStart = stripped.lastIndexOf('\n', m.index) + 1
      const lineEnd = stripped.indexOf('\n', m.index)
      const line = stripped.slice(lineStart, lineEnd === -1 ? undefined : lineEnd)
      if (line.trim() === '') continue
      // 形参：同一行里有 `(` 在该名字之前且没有闭合
      const prefix = line.slice(0, m.index - lineStart)
      if (/\([^)]*$/.test(prefix)) continue
      /**
       * **解构形参**：`.filter(([field]) => …)` / `.map(([k, v]) => …)`。
       *
       * 这类名字是箭头函数的入参，不是外层 const 的读取 —— 行首那个 `(` 已经配平，
       * 上面那条"未闭合括号"判据抓不到它，实测会误报。
       */
      // 解构形参：最近一个 `(` 到这里是 `([a, b]) =>` 这种形状。
      const openParen = prefix.lastIndexOf('(')
      if (openParen !== -1 && /^\(\s*\[/u.test(prefix.slice(openParen))) continue
      // 对象键：紧随其后是 `:` 且前面是 `{` 或 `,`
      const after = stripped.slice(m.index + name.length, m.index + name.length + 3)
      if (/^\s*:/.test(after) && /[{,]\s*$/.test(prefix)) continue
      offenders.push(`${name}@${m.index}`)
      break
    }
  }

  assert.deepEqual(offenders, [], `这些 const 在同一层里先用了后声明：${offenders.join(', ')}`)
})