import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../lib/client/index.js', import.meta.url), 'utf8')

test('★ 发消息必须带 idempotencyKey（真机踩过：漏了它服务端 400，表现是"发了没反应"）', () => {
  // 找到 sendChat 里拼 payload 的那一段
  const at = src.indexOf('send-user-message')
  assert.ok(at > 0, 'send-user-message 调用应当存在')
  const around = src.slice(Math.max(0, at - 900), at)
  assert.match(around, /idempotencyKey/u, 'payload 里必须有 idempotencyKey')
})

test('★ 发送失败不能静默清空草稿（用户的话不能凭空消失）', () => {
  const at = src.indexOf('const sendChat = () => {')
  assert.ok(at > 0, 'sendChat 应当存在')
  // 取 sendChat 整块（大括号配平）
  let depth = 0
  let i = src.indexOf('{', at)
  let end = -1
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}') { depth--; if (depth === 0) { end = i; break } }
  }
  assert.ok(end > at, 'sendChat 应当是完整的函数')
  const body = src.slice(at, end + 1)

  // 失败分支必须把草稿还回去
  assert.match(body, /setChatDraft\(sent\)/u, '失败时要恢复草稿')
  // 并且要告诉用户失败原因，而不是只 console
  assert.match(body, /reportError/u, '失败要报给用户')
})
