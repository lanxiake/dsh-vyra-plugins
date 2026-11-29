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
// ## 它会**真的**改工作树里的东西（所以有锁）
//
// 注入只能写进真的源码（构建走真实入口），而真的构建会重写 `client.js`。两样都在注入 +
// 构建 + 还原这三步里，**期间必须独占**：并发的渲染冒烟会 import 到注入版的
// `scope-prompt.js`（`ReferenceError: randomUUID is not defined`，实测见过），或者读到写到一半的
// `client.js`（那条红看起来像「别人改了 src/」）。锁在 `shared-artifact-lock.mjs`，读源码 /
// 读产物的冒烟也拿同一把。`AWAIT_LOCK` 让同一把锁**不嵌套**（见下面的说明）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { acquireSharedArtifactLock, PLUGIN_ROOT } from './shared-artifact-lock.mjs'

const root = PLUGIN_ROOT
const buildScript = join(root, 'scripts', 'build-client.mjs')
const target = join(root, 'src', 'live', 'index.js')
const bundle = join(root, 'client.js')

/** 跑一次构建，返回 `{ ok, output }`。失败不抛——那正是被测的行为。 */
function runBuild() {
  try {
    const output = execFileSync(process.execPath, [buildScript, '--check'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        // 这个子进程**没有**也**不需要**这把锁：它只是构建，不 import 源码。
        // 不设这一位的话，`--check` 里若将来加了「读源码的用例」就会自己等自己。
        WECHAT_LIVE_BUILD_LOCK_HELD: '1',
      },
    })
    return { ok: true, output }
  } catch (err) {
    return { ok: false, output: `${err.stdout ?? ''}${err.stderr ?? ''}` }
  }
}

/** 用例之间也要串行：第二条用例改完源码才轮到第一条跑，会读到注入版。 */
const SEQUENTIAL = { concurrency: 1 }

test('构建通过时产物里没有 Node 内建引用', SEQUENTIAL, () => {
  const release = acquireSharedArtifactLock('build-guard:clean')
  try {
    const client = readFileSync(bundle, 'utf8')
    assert.doesNotMatch(client, /\bnode:[a-z_/]+\b/u, '产物里不该出现 node: 说明符')
    // `randomUUID` 是本项目真实用过的那个：它只在 Host 侧的 agent.js 里，不该进浏览器产物。
    assert.doesNotMatch(client, /(?<![\w$.:'"-])randomUUID(?![\w$])/u, '产物里不该出现 randomUUID')
  } finally {
    release()
  }
})

test('浏览器可达路径里出现裸 Node 绑定时，构建必须失败', SEQUENTIAL, () => {
  const release = acquireSharedArtifactLock('build-guard:inject')
  const original = readFileSync(target, 'utf8')
  const sourceBackup = `${target}.guard-backup`
  const bundleBackup = `${bundle}.guard-backup`
  try {
    // 插在 `registerLive` 的第一行：这是浏览器产物**一定会执行到**的函数。
    //
    // 注入目标必须真的在打包图上。原来注入的是 `lib/live/scope-prompt.js`——那个文件
    // 为了「不被打进浏览器产物」已经从 `src/` 搬到 `lib/` 了，于是这条测试变成
    // 「往一个不参与打包的文件里塞裸标识符，然后期望构建失败」，永远失败不了；
    // 它看起来是红的，实际上守卫本身是好的。改用 `src/live/index.js` 的 `registerLive`。
    const patched = original.replace(
      /(export function registerLive\([^)]*\)\s*\{)/u,
      '$1\n  void randomUUID',
    )
    assert.notEqual(patched, original, '注入必须真的改变源码，否则这条测试什么也没测到')
    copyFileSync(target, sourceBackup)
    copyFileSync(bundle, bundleBackup)
    try {
      writeFileSync(target, patched)

      const result = runBuild()
      assert.equal(result.ok, false, '注入之后构建必须失败；它通过了就说明守卫又失效了')
      assert.match(result.output, /randomUUID/u, '失败信息里要点出是哪个名字')
    } finally {
      // 无论如何都要还原（源码**与产物**）：中断时留下一个坏源码 / 一个注入版产物，
      // 比这条测试失败严重得多——后一条会让整个套件的 `--check` 都红在错的地方。
      writeFileSync(target, original)
      copyFileSync(bundleBackup, bundle)
    }
    // 还原之后应当又能构建——证明上一条失败的原因是注入。
    const restored = runBuild()
    assert.equal(restored.ok, true, `还原后构建仍然失败：${restored.output}`)
    assert.equal(readFileSync(target, 'utf8'), original, '源码必须逐字节还原')
  } finally {
    rmSync(sourceBackup, { force: true })
    rmSync(bundleBackup, { force: true })
    release()
  }
})
