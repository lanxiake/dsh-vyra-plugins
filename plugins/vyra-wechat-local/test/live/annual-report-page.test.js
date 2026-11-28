// 年度报告页渲染冒烟测试的 `node:test` 包装。
//
// 真正的断言在 `annual-report-page.mjs`（可以单独 `node test/live/annual-report-page.mjs`
// 跑，通过时打印一行 `annual-report-page ok`）。这里只是让它进入标准测试门禁。
//
// 为什么必须进门禁：`build:client` 只证明「打得出来」，`reports.test.js` 只证明纯函数
// 算得对，侧车单测只证明 SQL 与年界对；「年份选择器真的先给缓存里的年份」「点一年真的按
// 那一年发一次请求」「`total: null` 时那一屏真的不报数字」「双人报告的 0 与『不知道』
// 长得不一样」「长图真的按内容长」只有真的渲染一遍才看得见。
//
// 子进程跑而不是 `import './annual-report-page.mjs'`：那个脚本会重写 `globalThis.window /
// document / fetch`（假宿主），在同一个进程里 import 会污染其它测试文件（与
// `analytics-page.test.js` / `sns-page.test.js` 同一条理由）。
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./annual-report-page.mjs', import.meta.url))

test('年度报告页渲染冒烟（年份先给缓存、点年份按那年发请求、不完整不报数字、双人 0 与不知道分开、长图按内容长）', () => {
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8' })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  if (result.status !== 0) {
    throw new Error(`annual-report-page.mjs 失败（exit ${result.status}）：\n${output}`)
  }
  if (!output.includes('annual-report-page ok')) {
    throw new Error(`annual-report-page.mjs 没有跑到最后一行：\n${output}`)
  }
})
