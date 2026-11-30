// 守卫：源码文件必须是**干净的 UTF-8 文本**，不许含 NUL 字节。
//
// ## 为什么要有这一条
//
// 这一轮用 PowerShell 的 `Add-Content -Encoding UTF8` 往 `src/live/index.js` 追加过内容，
// 结果整份文件变成了 NUL 字节（4944 个 '\0'）。后果是：
//
//   - `npm run build:client` 直接失败（esbuild：`Unexpected "\x00"`）；
//   - 所有页面测试跟着红，但报的是 `new Function` 的 SyntaxError，
//     看上去像「测试坏了」而不是「某个源文件坏了」；
//   - `git status` 只说「M」，不说「文件已经是一包零」。
//
// 这类损坏**一眼看不出来**（编辑器里像是空文件），而且恢复起来要有 git 才行。
// 一条读字节的检查就能把它挡在提交之前。
//
// 跑法：node --test test/live/source-encoding.test.js
import assert from 'node:assert/strict'
import test from 'node:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))

/** `src/`、`lib/`、`test/`、`scripts/`、`vendor/` 下要扫的文本文件。 */
const DIRS = ['src', 'lib', 'test', 'scripts']
const EXT = /\.(js|mjs|cjs|css|json|md|py)$/u

function files(dir, out = []) {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue
      files(full, out)
    } else if (EXT.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

test('源码里没有 NUL 字节（写坏的文件会变成一包零）', () => {
  const all = DIRS.flatMap((dir) => files(join(root, dir)))
  assert.ok(all.length > 50, `要扫的文件太少（${all.length}），这条检查就白做了`)

  const broken = []
  for (const file of all) {
    const buffer = readFileSync(file)
    // NUL 在任何文本格式里都不该出现；有它就是写坏了。
    const nul = buffer.indexOf(0)
    if (nul >= 0) {
      const taken = buffer.filter((byte) => byte === 0).length
      broken.push(`${file.slice(root.length).replace(/\\/gu, '/')}（${taken}/${buffer.length} 个 NUL）`)
    }
  }

  assert.deepEqual(
    broken,
    [],
    `这些文件含 NUL 字节，已经写坏了（用 git checkout 恢复，别用 PowerShell 的 Add-Content 写源码）：\n  ${broken.join('\n  ')}`,
  )
})

test('源码是合法 UTF-8（解码后不出现替换字符）', () => {
  const all = DIRS.flatMap((dir) => files(join(root, dir)))
  const broken = []
  for (const file of all) {
    const text = readFileSync(file, 'utf8')
    if (text.includes('\uFFFD')) broken.push(file.slice(root.length).replace(/\\/gu, '/'))
  }
  assert.deepEqual(broken, [], `这些文件不是合法 UTF-8：\n  ${broken.join('\n  ')}`)
})