// 通讯录页渲染冒烟测试的 `node:test` 包装。
//
// 真正的断言在 `contacts-page.mjs`（可以单独 `node test/live/contacts-page.mjs` 跑，通过时打印
// 一行 `contacts-page ok`）。这里只是让它进入标准测试门禁：`npm test` 会跑到这一条。
//
// 为什么必须进门禁：`build:client` 只证明「打得出来」，`contacts.test.js` 只证明纯函数算得对；
// 「点一个人会不会出明细面板」「通讯录读失败时会不会被画成空列表」只有真的渲染一遍才看得见。
//
// 子进程跑而不是 `import './contacts-page.mjs'`：那个脚本会重写 `globalThis.window / document /
// fetch`（假宿主），在同一个进程里 import 会污染其它测试文件（与 `chat-page.test.js` 同一条理由）。
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./contacts-page.mjs', import.meta.url))

test('通讯录页渲染冒烟（五个分类+全部、群人数未知、搜索、失败不是空、明细与改档位、两个跳转）', () => {
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8' })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  if (result.status !== 0) {
    throw new Error(`contacts-page.mjs 失败（exit ${result.status}）：\n${output}`)
  }
  if (!output.includes('contacts-page ok')) {
    throw new Error(`contacts-page.mjs 没有跑到最后一行：\n${output}`)
  }
})
