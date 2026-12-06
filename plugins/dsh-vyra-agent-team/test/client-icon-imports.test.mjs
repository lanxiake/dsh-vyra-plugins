import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

test('★ 每个用到的图标都真的 import 了（真机踩过：IconChat 没导入，整块面板崩）', () => {
  const src = read('lib/client/index.js')
  const icons = read('lib/client/icons.js')

  // icons.js 导出的名字（`export const IconX = ...` 与 `export function IconX` 都认）
  const exported = new Set(
    [...icons.matchAll(/export\s+(?:const|function)\s+(Icon\w+)/g)].map((m) => m[1]),
  )
  assert.ok(exported.size > 0, 'icons.js 应当导出若干 Icon*')

  // index.js 里 import 进来的名字
  const imported = new Set()
  const importLine = src.match(/import\s*\{([^}]+)\}\s*from\s*'\.\/icons\.js'/)
  assert.ok(importLine !== null, 'index.js 应当从 icons.js 导入图标')
  for (const part of importLine[1].split(',')) {
    const name = part.trim()
    if (name !== '') imported.add(name)
  }

  // 代码里实际调用的 `IconXxx(` 必须都在 imported 里
  const used = new Set([...src.matchAll(/\b(Icon[A-Z]\w*)\s*\(/g)].map((m) => m[1]))
  const missing = [...used].filter((name) => !imported.has(name) && exported.has(name))
  assert.deepEqual(missing, [], `这些图标用了但没 import：${missing.join('、')}`)

  // 也不该 import 了根本不存在的东西
  const unknown = [...imported].filter((name) => !exported.has(name))
  assert.deepEqual(unknown, [], `这些图标 import 了但 icons.js 没有：${unknown.join('、')}`)
})
