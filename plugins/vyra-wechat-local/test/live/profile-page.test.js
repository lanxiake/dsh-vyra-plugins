// 用户画像页（`profile`）渲染冒烟测试的 `node:test` 包装。
//
// 真正的断言在 `profile-page.mjs`（可以单独 `node test/live/profile-page.mjs` 跑，通过时打印
// 一行 `profile-page ok`）。这里只是让它进入标准测试门禁。
//
// 为什么必须进门禁（终审 C7）：`profile` 是 `lib/live/pages.js` 的**缺省页**，而
// `src/live/pages/` 里一直没有这个目录——全新安装（没有 `live-ui.json`）打开面板，第一屏是
// 「用户画像 建设中」的占位。冒烟的第一条就是不带任何页面状态挂载面板、断言第一屏是真的页面。
// `build:client` 只证明「打得出来」，`client-check.mjs` 只证明「注册还在」，这两样都看不见
// 「缺省页落在一块占位上」。
//
// 子进程跑而不是 `import './profile-page.mjs'`：那个脚本会重写 `globalThis.window / document /
// fetch`（假宿主），在同一个进程里 import 会污染其它测试文件（与 `ai-page.test.js` 同一条）。
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./profile-page.mjs', import.meta.url))

test('用户画像页渲染冒烟（全新安装第一屏不是占位、画像清单本人置顶、读不到≠没有、只读不开第二个生成入口）', () => {
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8' })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  if (result.status !== 0) {
    throw new Error(`profile-page.mjs 失败（exit ${result.status}）：\n${output}`)
  }
  if (!output.includes('profile-page ok')) {
    throw new Error(`profile-page.mjs 没有跑到最后一行：\n${output}`)
  }
})
