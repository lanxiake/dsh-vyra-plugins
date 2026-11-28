// `media-url.mjs` 的 `node:test` 包装。
//
// 真正的断言在 `media-url.mjs`（可以单独 `node test/live/media-url.mjs` 跑，通过时打印一行）。
// 这里只让它进标准测试闸门：`npm test` 跑到 `test/live/*.test.js` 时连它一起跑。
//
// 子进程跑而不是 `import './media-url.mjs'`：脚本会改写 `globalThis.fetch`（假媒体路由），
// 在同一进程里 import 会污染其它测试文件。
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./media-url.mjs', import.meta.url))

test('媒体 URL 与失败信封回读（路径一致、参数缺失不拼半截、失败码原样带回）', () => {
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8' })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  if (result.status !== 0) {
    throw new Error(`media-url.mjs 失败（exit ${result.status}）：\n${output}`)
  }
  if (!output.includes('media-url ok')) {
    throw new Error(`media-url.mjs 没有跑到最后一行：\n${output}`)
  }
})
