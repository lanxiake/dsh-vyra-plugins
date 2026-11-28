// 聊天页渲染冒烟测试的 `node:test` 包装。
//
// 真正的断言在 `chat-page.mjs`（可以单独 `node test/live/chat-page.mjs` 跑，通过时打印一行）。
// 这里只是让它进入标准测试门禁：`npm test` 会跑到这一条。
//
// 为什么必须进门禁：它是**唯一**验证「点会话能真的看到消息」的地方。曾经这个页面在点开会话后
// 一直停在「正在读取聊天记录…」，而构建、类型、单元测试全都是绿的——因为没有任何一条测试
// 真的把页面渲染一遍。脚本单独放着不跑，等于没有。
//
// 子进程跑而不是 `import './chat-page.mjs'`：那个脚本会重写 `globalThis.window / document /
// fetch`（假宿主），在同一个进程里 import 会污染其它测试文件。
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./chat-page.mjs', import.meta.url))

test('聊天页渲染冒烟（点会话看到消息、失败/空/缺字三种文案、样式类名齐全）', () => {
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8' })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  if (result.status !== 0) {
    throw new Error(`chat-page.mjs 失败（exit ${result.status}）：\n${output}`)
  }
  if (!output.includes('chat-page ok')) {
    throw new Error(`chat-page.mjs 没有跑到最后一行：\n${output}`)
  }
})
