// AI Agent 页渲染冒烟测试的 `node:test` 包装。
//
// 真正的断言在 `ai-page.mjs`（可以单独 `node test/live/ai-page.mjs` 跑，通过时打印一行
// `ai-page ok`）。这里只是让它进入标准测试门禁。
//
// 为什么必须进门禁：`build:client` 只证明「打得出来」，`agent.test.js` 只证明首条消息拼得对；
// 「左列真的是 PC 微信的会话」「点一行之后范围真的变成那个会话」「点『在 DSH 会话里打开』
// 真的发了一次 `agent.open`、参数就是屏幕上那个范围」「投递失败真的画成失败块、并说清
// 会话建没建」「这一页里没有消息流」只有真的渲染一遍才看得见。
//
// 子进程跑而不是 `import './ai-page.mjs'`：那个脚本会重写 `globalThis.window / document /
// fetch`（假宿主），在同一个进程里 import 会污染其它测试文件（与 `footprint-page.test.js`
// 同一条理由）。
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./ai-page.mjs', import.meta.url))

test('AI Agent 页渲染冒烟（左列是 PC 微信会话、点会话带出范围、投递参数与预览一致、失败说清会话建没建、不内嵌消息）', () => {
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8' })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  if (result.status !== 0) {
    throw new Error(`ai-page.mjs 失败（exit ${result.status}）：\n${output}`)
  }
  if (!output.includes('ai-page ok')) {
    throw new Error(`ai-page.mjs 没有跑到最后一行：\n${output}`)
  }
})
