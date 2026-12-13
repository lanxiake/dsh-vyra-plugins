import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8')

/**
 * `@` 派活长期"看起来配好了但从来不派"的根因，在 2026-12-09 终于从日志里抓到了：
 *
 * ```
 * {"ev":"mention.pre-step","messages":1,"turn":44,"step":1}
 * {"ev":"mention.diag","message":"@ 派活的前置钩子出错（放行给当前会话）：pickTeam is not defined"}
 * ```
 *
 * 钩子被调到了（`global: true` 那一半是对的），但 handler 里调用了**从未存在过**的
 * `pickTeam()`。`ReferenceError` 被外层 `catch` 兜成"放行给当前会话"，于是表现为：
 * 用户 `@架构师` → 团队没收到活 → 当前会话自己答了一句 → 日志里一切正常。
 *
 * 这类错误的共同特征是**沉默**：TypeScript 不在这里，`node --check` 也查不出来
 * （语法合法）。所以只能靠一条静态用例盯着。
 *
 * 这里盯的是 `subscribePreStep` 这一个函数体内的自由标识符 —— 它是纯模块级函数
 * （看不见 `apply()` 的局部变量），历史上两次同类故障都出在这里。
 */
const BODY = (() => {
  const start = src.indexOf('function subscribePreStep(')
  assert.ok(start > 0, 'subscribePreStep 应当存在')
  let depth = 0
  let i = src.indexOf('{', start)
  let end = -1
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}') { depth--; if (depth === 0) { end = i; break } }
  }
  assert.ok(end > start, 'subscribePreStep 应当是完整的函数')
  return src.slice(start, end + 1)
})()

/** 把注释抹成空格（长度不变，位置仍对得上）。 */
const stripped = BODY
  .replace(/\/\*[\s\S]*?\*\//gu, (match) => ' '.repeat(match.length))
  .replace(/(^|[^:])\/\/.*$/gmu, (match, prefix) => `${prefix}${' '.repeat(match.length - prefix.length)}`)

test('★ subscribePreStep 不引用任何未声明的标识符（pickTeam 那次踩坑）', () => {
  // 它自己声明的局部名。
  const local = new Set()
  for (const m of stripped.matchAll(/(?:const|let|var|function)\s+([A-Za-z_$][\w$]*)/gu)) local.add(m[1])
  // 形参与解构出来的名字。
  for (const m of stripped.matchAll(/\(([^)]*)\)\s*=>/gu)) {
    for (const piece of m[1].split(',')) {
      const name = piece.trim().split(/[=:\s]/u)[0]
      if (/^[A-Za-z_$][\w$]*$/u.test(name)) local.add(name)
    }
  }
  for (const m of stripped.matchAll(/function\s+\w+\s*\(([^)]*)\)/gu)) {
    for (const piece of m[1].split(',')) {
      const name = piece.trim().split(/[=:\s]/u)[0]
      if (/^[A-Za-z_$][\w$]*$/u.test(name)) local.add(name)
    }
  }

  /**
   * 允许的外部名字：JS 内置 + 本文件里 import 进来的 + 挂在 `rt` / `ctx` / `payload` 上的
   * 方法访问（那些是 `a.b` 形态，下面的正则只抓"裸调用/裸引用"）。
   */
  /**
   * 本文件顶层 `import` 进来的名字。
   *
   * ⚠️ 这一步不能省：`dispatchMentionedInStep` 是从 `lib/mention-dispatch.js` import 的，
   * 漏掉它这条用例就会对着**正确代码**报红 —— 一条会误报的闸门很快就被人加 skip，
   * 那时它连真问题也拦不住了。
   */
  const imported = new Set()
  for (const m of src.matchAll(/import\s*\{([^}]*)\}\s*from/gu)) {
    for (const piece of m[1].split(',')) {
      const name = piece.trim().split(/\s+as\s+/u).pop()?.trim() ?? ''
      if (/^[A-Za-z_$][\w$]*$/u.test(name)) imported.add(name)
    }
  }
  for (const m of src.matchAll(/import\s+([A-Za-z_$][\w$]*)\s+from/gu)) imported.add(m[1])

  const builtins = new Set([
    'Array', 'Object', 'String', 'Number', 'Boolean', 'JSON', 'Math', 'Map', 'Set', 'WeakMap', 'WeakSet',
    'Promise', 'Error', 'TypeError', 'RangeError', 'Date', 'RegExp', 'Symbol', 'BigInt', 'Infinity', 'NaN',
    'undefined', 'null', 'true', 'false', 'this', 'return', 'await', 'async', 'try', 'catch', 'finally',
    'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'break', 'continue', 'new', 'typeof', 'instanceof',
    'in', 'of', 'delete', 'void', 'throw', 'const', 'let', 'var', 'function', 'class', 'extends', 'super',
    'import', 'export', 'default', 'from', 'as', 'yield', 'static', 'get', 'set',
    'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'structuredClone',
    'console', 'globalThis', 'process', 'Buffer', 'URL', 'URLSearchParams', 'TextEncoder', 'TextDecoder',
    'fetch', 'AbortController', 'AbortSignal', 'require', 'module', 'exports', '__dirname', '__filename',
  ])

  /**
   * 抓"裸调用"：`name(` 且前面不是 `.` / 词字符 / `function ` / `new `。
   * 只看调用，不看裸读 —— 裸读在字符串、模板、对象键里太容易误报，
   * 而这次的真实故障恰好就是一次**调用**。
   */
  const offenders = []
  for (const m of stripped.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/gu)) {
    const name = m[1]
    if (local.has(name) || builtins.has(name) || imported.has(name)) continue
    // 关键字形态（`if (` / `for (` / `catch (` …）已经被 builtins 覆盖。
    offenders.push(name)
  }

  const unique = [...new Set(offenders)].sort()
  assert.deepEqual(unique, [],
    `subscribePreStep 调用了未声明的函数：${unique.join(', ')}。`
    + '这类错误会被外层 catch 吞成"放行给当前会话"，表现成 @ 完全不派活而日志一切正常。')
})

test('★ subscribePreStep 真的用了 pickTeamId，且 pickTeamId 有定义', () => {
  assert.match(stripped, /const pickTeamId = async \(\) =>/u, 'pickTeamId 必须在本函数内定义')
  // ★ 传的是**函数本身**（惰性求值），不是先 await 出值：
  //   `agent/pre-step` 每个 step 都跑，而挑团队要读盘。早先在入口就 await，
  //   等于"随手说一句话"也扫一遍团队目录。
  assert.match(stripped, /teamId: pickTeamId,/u,
    '★ 必须把函数交给派活模块，让它只在命中 @ 时求值（不能在这里先 await）')
})

test('★ 这条热路径失败时是"放行"而不是"吞掉"：catch 后必须 next()', () => {
  // 用户打了一句话，屏幕上至少要有个回应 —— 派活失败不能把这一轮也挡掉。
  const catchTail = /catch \(error\)[\s\S]{0,900}?\n  \}/u.exec(stripped)
  assert.ok(catchTail !== null, 'handler 应当有 catch')
  assert.match(catchTail[0], /next\(\)/u, '★ 出错时放行给当前会话')
})
