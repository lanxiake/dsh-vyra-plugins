// 朋友圈页渲染冒烟测试的 `node:test` 包装。
//
// 真正的断言在 `sns-page.mjs`（可以单独 `node test/live/sns-page.mjs` 跑，通过时打印一行
// `sns-page ok`）。这里只是让它进入标准测试门禁：`npm test` 会跑到这一条。
//
// 为什么必须进门禁：`build:client` 只证明「打得出来」，`sns.test.js` 只证明纯函数算得对；
// 「四种空态在页面上真的长得不一样」「`skipped > 0` 真的画出那句『N 条无法解析』」
// 「换好友 / 时间范围真的按新的条件重查」「九宫格真的按 1/2/3/4/9 排版」
// 「媒体没缓存时不画破图」只有真的渲染一遍才看得见。
//
// 子进程跑而不是 `import './sns-page.mjs'`：那个脚本会重写 `globalThis.window /
// document / fetch`（假宿主），在同一个进程里 import 会污染其它测试文件（与
// `contacts-page.test.js` / `resources-page.test.js` 同一条理由）。
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./sns-page.mjs', import.meta.url))

test('朋友圈页渲染冒烟（默认今天、好友/时间范围重查、加载更多、四种空、N 条无法解析、九宫格 1/2/4/9）', () => {
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8' })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  if (result.status !== 0) {
    throw new Error(`sns-page.mjs 失败（exit ${result.status}）：\n${output}`)
  }
  if (!output.includes('sns-page ok')) {
    throw new Error(`sns-page.mjs 没有跑到最后一行：\n${output}`)
  }
})
