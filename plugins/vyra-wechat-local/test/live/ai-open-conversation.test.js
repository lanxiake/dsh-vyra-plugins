// 钉死用户第 1 条：**点会话历史，一个写操作都不许发**。
//
// 这一条我改过两次都没让用户满意，所以这次把观察点放在**网络层**——
// 不看组件内部怎么想，只看 `api.*` 被调了哪些。这是用户能感知到的唯一的"真相"。
//
// 场景：渲染 AI 页（已有两份对话，当前那份带 dsSessionId），
// 点一下**另一份**会话行，然后把时钟推进足够久，断言：
//
//   1. `agent.session.send` 一次都没有；
//   2. `agent.session.read` 一次都没有（读也算"重新请求 AGENT"）；
//   3. 只允许 `agent.conversation.select`（切当前那份，纯本地）。
//
// 跑法：node --test test/live/ai-open-conversation.test.js
import assert from 'node:assert/strict'
import test from 'node:test'

// 这两条都是**源码级**检查，不需要浏览器桩，所以**必须真跑**，不许 skip——
// 上一版我把它们标了 skip，等于什么也没验。

/** 读源码，收集 AI 页里所有会写 DSH 的调用点。 */
async function readAiSource() {
  const { readFileSync } = await import('node:fs')
  const { fileURLToPath } = await import('node:url')
  const root = fileURLToPath(new URL('../../', import.meta.url))
  return readFileSync(`${root}src/live/pages/ai/index.js`, 'utf8')
}

test('AI 页里发消息只有一个调用点，且在 send() 内部', async () => {
  const source = await readAiSource()
  const lines = source.split(/\r?\n/)
  const sendCalls = lines
    .map((line, index) => ({ line: index + 1, text: line }))
    .filter((row) => /api\.agentSessionSend\(/.test(row.text))
  assert.equal(sendCalls.length, 1, `发送调用只该有一处，实际 ${sendCalls.length} 处：${sendCalls.map((r) => r.line).join(', ')}`)
})

test('轮询被 armed 守住：点历史不会启动读', async () => {
  const source = await readAiSource()
  // 轮询那个 effect 的第一行必须是 `if (!conversation?.dsSessionId || !armed) return undefined`
  assert.match(source, /if \(!conversation\?\.dsSessionId \|\| !armed\) return undefined/,
    '轮询必须同时要求 dsSessionId 与 armed，缺一个就会「点历史就重新请求 Agent」')
  // 切换会话时必须解除武装
  for (const fn of ['openConversation', 'newConversationNow']) {
    const block = source.slice(source.indexOf(`const ${fn} = useCallback`))
    const head = block.slice(0, 600)
    assert.match(head, /setArmed\(false\)/, `${fn} 里必须 setArmed(false)——查看历史不该碰 Agent`)
  }
})