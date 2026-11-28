// 渲染冒烟：`chat-page.mjs` 是独立脚本（它自己组织断言、末尾打印 `chat-page ok`），
// 这里包一层让它进 `node --test` 的发现范围，`npm test` 才会真的跑它。
//
// 为什么值得进套件：这是唯一一处**真的把主面板渲染出来**的检查——注册表没接上、
// 页面组件掉成占位、样式漏注入，都只有这里能发现。
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const here = dirname(fileURLToPath(import.meta.url))

test('聊天页能在桩渲染器里画出来（真组件、不是占位）', () => {
  const result = spawnSync(process.execPath, [join(here, 'chat-page.mjs')], {
    encoding: 'utf8',
    cwd: join(here, '..', '..'),
  })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  assert.equal(result.status, 0, `chat-page.mjs 退出码非 0：\n${output}`)
  assert.match(result.stdout ?? '', /chat-page ok/, '脚本没有跑到结尾')
})