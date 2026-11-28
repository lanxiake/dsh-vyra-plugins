// 「工作树里那份共享的产物正在被重写」——一条**跨进程**的短锁。
//
// ## 为什么需要
//
// `test/live/build-guard.test.js` 要证明构建守卫会红：它往 `lib/live/scope-prompt.js` 里
// 注入一个裸 `randomUUID`，跑一次**真的构建**（会重写 `client.js`），再逐字节还原。
// 而 `node --test test/live/*.test.js` 是并发跑的：
//
//   - `ai-page.mjs` 的渲染冒烟 `import client.js`，紧接着 `import lib/live/scope-prompt.js`
//     去算「投出去的那段话」。它恰好在注入那几百毫秒里 import，就会拿到 `void randomUUID`
//     的版本 → `ReferenceError: randomUUID is not defined`（实测见过）；
//   - 或者它在 `client.js` 正被写成注入版的那一刻读到文件 → 看起来像「另一个 agent 改了 src/」。
//
// 所以两边共用一把锁：守卫**整个注入 + 构建 + 还原**期间持有它，任何要 import 源码或读产物的
// 用例先拿锁。`mkdir` 是原子的，拿不到就等；崩溃留下的过期锁（超过 `STALE_MS`）直接接管。
//
// 锁的粒度是**加载那一刻**：读进来之后模块与产物都在内存里，后面被重写也不影响这次运行。
import { mkdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
export const PLUGIN_ROOT = join(here, '..', '..')

/** 放在插件根下、已被 `.gitignore` 的 `node_modules` 里：不污染工作树，也不进 `git status`。 */
const LOCK_DIR = join(PLUGIN_ROOT, 'node_modules', '.wechat-live-build.lock')

const STALE_MS = 5 * 60_000
const WAIT_MS = 3 * 60_000

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/** 拿到锁（同步等待）。返回一个释放函数；释放是幂等的。 */
export function acquireSharedArtifactLock(label = 'build') {
  const started = Date.now()
  for (;;) {
    try {
      mkdirSync(LOCK_DIR)
      break
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err
    }
    try {
      if (Date.now() - statSync(LOCK_DIR).mtimeMs > STALE_MS) {
        // 上一轮崩在注入里了：锁过期就接管，否则整个套件会一直等一把死锁。
        rmSync(LOCK_DIR, { recursive: true, force: true })
        continue
      }
    } catch {
      // 锁刚好被别人删掉：下一轮 mkdir 会成功。
    }
    if (Date.now() - started > WAIT_MS) {
      throw new Error(`${WAIT_MS / 1000} 秒内没拿到共享产物锁（${label}）：${LOCK_DIR}`)
    }
    sleepSync(25)
  }
  let released = false
  return () => {
    if (released) return
    released = true
    rmSync(LOCK_DIR, { recursive: true, force: true })
  }
}
