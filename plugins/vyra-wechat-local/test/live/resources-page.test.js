// 资源浏览页渲染冒烟测试的 `node:test` 包装。
//
// 真正的断言在 `resources-page.mjs`（可以单独 `node test/live/resources-page.mjs` 跑，
// 通过时打印一行 `resources-page ok`）。这里只是让它进入标准测试门禁：`npm test` 会跑到这一条。
//
// 为什么必须进门禁：`build:client` 只证明「打得出来」，`time-range.test.js` /
// `resources.test.js` 只证明纯函数算得对；「四种空态在页面上真的长得不一样」「`total: null`
// 不会画成 0 张」「换范围真的按新的 since/until 重查」「删一条只发一次 media.delete」
// 只有真的渲染一遍才看得见。
//
// 子进程跑而不是 `import './resources-page.mjs'`：那个脚本会重写 `globalThis.window /
// document / fetch`（假宿主），在同一个进程里 import 会污染其它测试文件（与
// `contacts-page.test.js` 同一条理由）。
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./resources-page.mjs', import.meta.url))

test('资源浏览页渲染冒烟（默认今天、换范围重查、total 不画成 0、四种空、删一条、视频瓦片）', () => {
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8' })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  if (result.status !== 0) {
    throw new Error(`resources-page.mjs 失败（exit ${result.status}）：\n${output}`)
  }
  if (!output.includes('resources-page ok')) {
    throw new Error(`resources-page.mjs 没有跑到最后一行：\n${output}`)
  }
})
