// 验证构建守卫的正则：**真的泄漏要抓到，CSS 伪类不许误报**。
//
// 背景：`\bnode:[a-z_/]+` 这种宽松正则会把 `.wl-foot-node:last-child`
// 里的 `node:last` 当成 `node:` 说明符，导致构建假失败（排查花了几十分钟）。
//
// 跑法：node --test test/live/build-guard.test.js
import assert from 'node:assert/strict'
import test from 'node:test'

// 与 scripts/build-client.mjs 里保持同一份（两边改动要同步）
const NODE_MODULES = [
  'assert', 'buffer', 'child_process', 'cluster', 'crypto', 'dgram', 'dns', 'events',
  'fs', 'http', 'https', 'module', 'net', 'os', 'path', 'perf_hooks', 'process',
  'querystring', 'readline', 'stream', 'string_decoder', 'timers', 'tls', 'tty',
  'url', 'util', 'v8', 'vm', 'worker_threads', 'zlib',
]

function leaksNodeSpecifier(bundle) {
  const specifier = new RegExp(
    `(?:['"\`]|\\bfrom\\s*|\\bimport\\s*\\(?|\\brequire\\s*\\(\\s*['"\`])`
    + `node:(?:${NODE_MODULES.join('|')})(?![a-z])`,
    'u',
  )
  return specifier.test(bundle)
}

test('CSS 伪类不许误报成 node: 说明符', () => {
  // 这一条就是那次假失败的复现
  for (const css of [
    '.wl-foot-node:last-child { display: none }',
    '.wl-node:hover{}',
    '.wl-foot-node:first-child{}',
    'a:last-of-type{}',
  ]) {
    assert.equal(leaksNodeSpecifier(css), false, `不该报：${css}`)
  }
})

test('真的 node: 泄漏要抓到', () => {
  for (const code of [
    `import { readFileSync } from 'node:fs'`,
    `import { join } from "node:path"`,
    `const fs = require('node:fs')`,
    'const os = import("node:os")',
    'x = `node:crypto`',
  ]) {
    assert.equal(leaksNodeSpecifier(code), true, `该报：${code}`)
  }
})

test('不带引号的裸 node: 字样不算泄漏（可能是文案）', () => {
  // 文档/注释里提到 node:fs 这个词不该让构建失败
  assert.equal(leaksNodeSpecifier('// 页面要从没有 node:fs 依赖的模块拿'), false)
  assert.equal(leaksNodeSpecifier('构建守卫会以「产物里出现了 node: 说明符」失败'), false)
})

test('内建模组名之外的不误报', () => {
  // `node:last` / `node:child` 都不是内建模块
  assert.equal(leaksNodeSpecifier('`node:last`'), false)
  assert.equal(leaksNodeSpecifier('`node:child`'), false)
})