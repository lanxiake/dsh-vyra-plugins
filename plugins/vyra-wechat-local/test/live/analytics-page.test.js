// 聊天分析页渲染冒烟测试的 `node:test` 包装。
//
// 真正的断言在 `analytics-page.mjs`（可以单独 `node test/live/analytics-page.mjs` 跑，
// 通过时打印一行 `analytics-page ok`）。这里只是让它进入标准测试门禁：`npm test` 会跑到。
//
// 为什么必须进门禁：`build:client` 只证明「打得出来」，`analytics.test.js` 只证明纯函数
// 算得对；「欢迎页真的先说『上次分析于 X』、真的只有两个按钮」「点『新的分析』真的按这个
// 范围发出一次请求」「排除之后总数与图一起变小」「不完整时那一句真的画出来」
// 「四种空态真的长得不一样」只有真的渲染一遍才看得见。
//
// 子进程跑而不是 `import './analytics-page.mjs'`：那个脚本会重写 `globalThis.window /
// document / fetch`（假宿主），在同一个进程里 import 会污染其它测试文件（与
// `sns-page.test.js` / `resources-page.test.js` 同一条理由）。
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./analytics-page.mjs', import.meta.url))

test('聊天分析页渲染冒烟（欢迎页两个按钮、新的分析按范围发请求、结果四块图、排除后数字变小、不完整不说总数、四种空态）', () => {
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8' })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  if (result.status !== 0) {
    throw new Error(`analytics-page.mjs 失败（exit ${result.status}）：\n${output}`)
  }
  if (!output.includes('analytics-page ok')) {
    throw new Error(`analytics-page.mjs 没有跑到最后一行：\n${output}`)
  }
})
