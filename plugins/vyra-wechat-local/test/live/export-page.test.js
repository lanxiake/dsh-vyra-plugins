// 导出页渲染冒烟测试的 `node:test` 包装。
//
// 真正的断言在 `export-page.mjs`（可以单独 `node test/live/export-page.mjs` 跑，
// 通过时打印一行 `export-page ok`）。这里只是让它进标准测试门禁。
//
// 为什么必须进门票门禁：`build:client` 只证明「打得出来」，`export.test.js` 只证明
// Host 那一半（任务怎么跑、文件怎么量），`rpc.test.js` 只证明 op 的形状；
// 「格式里那几个真的标着暂不支持」「取消之后按钮真的不再写取消」「任务失败时屏幕上
// 真的有那句原因」只有渲染一遍才看得见。
//
// 子进程跑而不是 `import './export-page.mjs'`：那个脚本会重写 `globalThis.window /
// document / fetch`（假宿主），在同一个进程里 import 会污染其它测试文件（与
// `footprint-page.test.js` / `analytics-page.test.js` 同一条理由）。
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./export-page.mjs', import.meta.url))

test('导出页渲染冒烟（暂不支持的格式不给按钮、任务失败说得出原因、取消与打开目录真的发请求）', () => {
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8' })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  if (result.status !== 0) {
    throw new Error(`export-page.mjs 失败（exit ${result.status}）：\n${output}`)
  }
  if (!output.includes('export-page ok')) {
    throw new Error(`export-page.mjs 没有跑到最后一行：\n${output}`)
  }
})
