// 构建守卫：浏览器产物里**不许**出现 Node 内建绑定。
//
// ## 为什么这条测试值得存在
//
// 这里曾经有一条「构建时按行删掉 `from 'node:…'`」的变换，它的安全论证是「真有人在浏览器
// 可达的路径上用到它，构建会当场报符号未定义」。**那个论证是假的**：删掉 import 以后
// esbuild 从没见过那个绑定，浏览器可达处出现 `randomUUID` 时构建照样 exit 0，产物里留一个
// 裸标识符，跑到那一行才 ReferenceError。写这段变换的人和审这段变换的人都被它骗过一次。
//
// 现在的做法是**不删任何东西、只在产物上查**（`scripts/build-client.mjs` 的
// `findUndeclaredNodeCalls`）。这条测试证明那个查真的会红——否则它就是又一层自我安慰。
//
// 三条断言：
//   1. 干净源码构建通过；
//   2. 往浏览器可达的路径里塞一个裸 `randomUUID`，构建**必须**失败并点出这个名字；
//   3. 还原后又能通过（证明第 2 条失败的原因是注入，不是别的东西）。
//
// 用临时副本跑，**绝不改工作树里的源码**：注入写进 `scope-prompt.js.tmp-probe` 再让构建
// 读它是不行的（构建走真实入口），所以做法是：备份 → 注入 → 构建 → **无论如何**还原。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..')
const buildScript = join(root, 'scripts', 'build-client.mjs')
const target = join(root, 'lib', 'live', 'scope-prompt.js')

/** 跑一次构建，返回 `{ ok, output }`。失败不抛——那正是被测的行为。 */
function runBuild() {
  try {
    const output = execFileSync(process.execPath, [buildScript, '--check'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { ok: true, output }
  } catch (err) {
    return { ok: false, output: `${err.stdout ?? ''}${err.stderr ?? ''}` }
  }
}

test('构建通过时产物里没有 Node 内建引用', () => {
  const client = readFileSync(join(root, 'client.js'), 'utf8')
  assert.doesNotMatch(client, /\bnode:[a-z_/]+/u, '产物里不该出现 node: 说明符')
  // `randomUUID` 是本项目真实用过的那个：它只在 Host 侧的 agent.js 里，不该进浏览器产物。
  assert.doesNotMatch(client, /(?<![\w$.:'"-])randomUUID(?![\w$])/u, '产物里不该出现 randomUUID')
})

test('浏览器可达路径里出现裸 Node 绑定时，构建必须失败', () => {
  const original = readFileSync(target, 'utf8')
  const backup = `${target}.guard-backup`
  copyFileSync(target, backup)
  try {
    // 插在 `buildScopePrompt` 的第一行：这是页面**真的会执行到**的函数。
    const patched = original.replace(
      /(export function buildScopePrompt\([^)]*\)\s*\{)/u,
      '$1\n  void randomUUID',
    )
    assert.notEqual(patched, original, '注入必须真的改变源码，否则这条测试什么也没测到')
    writeFileSync(target, patched)

    const result = runBuild()
    assert.equal(result.ok, false, '注入之后构建必须失败；它通过了就说明守卫又失效了')
    assert.match(result.output, /randomUUID/u, '失败信息里要点出是哪个名字')
  } finally {
    // 无论如何都要还原：中断时留下一个坏源码，比这条测试失败严重得多。
    copyFileSync(backup, target)
    rmSync(backup, { force: true })
  }
  // 还原之后应当又能构建——证明上一条失败的原因是注入。
  const restored = runBuild()
  assert.equal(restored.ok, true, `还原后构建仍然失败：${restored.output}`)
})
