/**
 * 用**真正的 UTF-8** 派一条中文任务，验证路由不会破坏多字节文本。
 *
 * 为什么要单独一个脚本：用 PowerShell 的 `Invoke-WebRequest -Body` 发中文时，默认编码
 * 不是 UTF-8，正文会在**发出之前**就变成 `??`（实测：90 个中文全变成 `?`）。
 * 那是调用方的问题，不是插件的问题 —— 但要证明这一点，就得有一个确定用 UTF-8 的调用方。
 *
 * 用法：node scripts/post-task-utf8.mjs --port 61026 --team t_f1db549e --assignee a_xxx "标题" "正文"
 */
const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  if (index < 0) return fallback
  const value = args[index + 1]
  args.splice(index, 2)
  return value ?? fallback
}
const port = flag('port', '61026')
const teamId = flag('team', 't_f1db549e')
const assignee = flag('assignee', '')
const [subject, description = ''] = args

if (typeof subject !== 'string' || subject === '') {
  console.error('用法：node scripts/post-task-utf8.mjs --port <port> --team <teamId> --assignee <agentId> "标题" ["正文"]')
  process.exit(2)
}

const body = { teamId, subject, description }
if (assignee !== '') body.assignee = assignee

// `fetch` 一定按 UTF-8 编码，而且内容长度按字节算 —— 这里不用任何第三方依赖。
const response = await fetch(`http://127.0.0.1:${port}/api/agent-team/create-task`, {
  method: 'POST',
  headers: { 'content-type': 'application/json; charset=utf-8' },
  body: JSON.stringify(body),
})
const answer = await response.json().catch(() => ({}))
if (answer.ok !== true) {
  console.error('派活失败：', JSON.stringify(answer).slice(0, 400))
  process.exit(1)
}
console.log('已派：', JSON.stringify(answer.value))

// 立刻读回来，确认**盘上那一份**也是完整中文（不是只在内存里对）。
const snapshot = await (await fetch(`http://127.0.0.1:${port}/api/agent-team/snapshot/${teamId}`)).json()
const task = (snapshot.tasks ?? []).find((item) => item.id === answer.value.taskId)
if (task === undefined) {
  console.error('派成功但快照里找不到它')
  process.exit(1)
}
const corrupted = /[?]{2,}/u.test(String(task.subject ?? ''))
console.log('读回 subject：', task.subject)
console.log('读回 description：', task.description)
console.log(corrupted ? '✖ 中文被破坏了（出现连续 ?）' : '✔ 中文完整')
process.exit(corrupted ? 1 : 0)
