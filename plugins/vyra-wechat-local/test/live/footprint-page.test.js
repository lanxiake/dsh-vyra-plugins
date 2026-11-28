// 我的足迹页渲染冒烟测试的 `node:test` 包装。
//
// 真正的断言在 `footprint-page.mjs`（可以单独 `node test/live/footprint-page.mjs` 跑，
// 通过时打印一行 `footprint-page ok`）。这里只是让它进入标准测试门禁。
//
// 为什么必须进门禁：`build:client` 只证明「打得出来」，`footprint.test.js` 只证明纯函数
// 算得对，侧车单测只证明 SQL 对；「点『近 7 天』真的按那 7 天发一次请求」「一页只有一个
// 范围控件」「`total: null` 时那一屏真的不报数字」「不完整时真的不说『你一个字都没发』」
// 「@ 高亮只亮该亮的」「会话行真的能跳回聊天页」只有真的渲染一遍才看得见。
//
// 子进程跑而不是 `import './footprint-page.mjs'`：那个脚本会重写 `globalThis.window /
// document / fetch`（假宿主），在同一个进程里 import 会污染其它测试文件（与
// `analytics-page.test.js` / `annual-report-page.test.js` 同一条理由）。
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./footprint-page.mjs', import.meta.url))

test('我的足迹页渲染冒烟（点范围按那段发请求、只有一个范围控件、不完整不报数字、@ 只亮该亮的、能跳聊天）', () => {
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8' })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  if (result.status !== 0) {
    throw new Error(`footprint-page.mjs 失败（exit ${result.status}）：\n${output}`)
  }
  if (!output.includes('footprint-page ok')) {
    throw new Error(`footprint-page.mjs 没有跑到最后一行：\n${output}`)
  }
})
