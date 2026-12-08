/**
 * 通过正在运行的 DSH 窗口，把三条审查任务派给真实成员。
 *
 * ⚠️ 用脚本文件而不是 `node -e`：PowerShell 会把内联 JS 里的引号/花括号吃掉，
 * 这一轮已经因此踩了四五次（每次报的还都是"语法错误"这种看不出真因的错）。
 *
 * 用法：node scripts/team-review-http.mjs [--port 64642] [--apply]
 */
const args = process.argv.slice(2)
const portIndex = args.indexOf('--port')
const port = portIndex >= 0 ? args[portIndex + 1] : '64642'
const apply = args.includes('--apply')
const TEAM = 't_f1db549e'
const base = `http://127.0.0.1:${port}/api/agent-team/`

const JOBS = [
  {
    role: '开发',
    subject: '实现审查：错误处理与失败路径',
    description: [
      '审查 plugins/dsh-vyra-agent-team 的失败路径。不要改代码。',
      '重点：',
      '1. 哪些 catch 吞掉了本该暴露的错误（尤其 lib/tools/*.js）；',
      '2. 硬错误 vs 软错误的边界是否一致（team_update 那 132 次死循环就是软错误造成的）；',
      '3. 有没有"日志说成功、实际没生效"的地方。',
      '产出：按"位置 / 现在的行为 / 风险 / 建议"列表，最多 12 条，按风险排序。',
    ].join('\n'),
  },
  {
    role: '审核',
    subject: '验收审查：测试是否覆盖真实路径',
    description: [
      '审查 plugins/dsh-vyra-agent-team 的测试有效性。不要改代码。',
      '背景：这个插件连续六次"用例全绿但真机不对"，根因都是测试喂的是手搓对象。',
      '重点：',
      '1. test/ 里哪些用例只测了"函数对"没测"链路通"，点名列出；',
      '2. 缺哪几条最关键的链路用例（给出用例名与断言）；',
      '3. 哪些断言写得太松（比如只断言不抛错）。',
      '产出：必须补的用例清单，最多 10 条。',
    ].join('\n'),
  },
  {
    role: '需求官',
    subject: '需求审查：用户可见的缺口',
    description: [
      '审查 plugins/dsh-vyra-agent-team 的用户可见行为。不要改代码。',
      '用户原话需求：',
      '1. 普通会话 @Agent 要有 agent 分类且排在 @ 菜单最上面；',
      '2. 要尽量打印运行日志便于排查；',
      '3. 群聊里问团队成员要有回答。',
      '重点：这三条哪条真做到、哪条只是"代码里有"；用户会怎么发现它没做到；有没有做了但用户看不到的功能。',
      '产出：三条逐条给"满足 / 部分 / 未满足 + 证据"。',
    ].join('\n'),
  },
]

async function call(op, body) {
  const response = await fetch(base + op, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return response.json().catch(() => ({}))
}

const snap = await (await fetch(`${base}snapshot/${TEAM}`)).json()
const agents = snap.agents ?? []
console.log(`团队 ${snap.team?.name}（${TEAM}）成员：${agents.map((a) => a.name).join(' / ')}`)

for (const job of JOBS) {
  const member = agents.find((agent) => agent.name === job.role && agent.status !== 'removed')
  if (member === undefined) {
    console.log(`  ✖ 没有成员「${job.role}」`)
    continue
  }
  if (!apply) {
    console.log(`  → ${job.role}（${member.id}）：${job.subject}`)
    continue
  }
  const answer = await call('create-task', {
    teamId: TEAM,
    subject: job.subject,
    description: job.description,
    assignee: member.id,
  })
  console.log(answer.ok === true
    ? `  ✔ ${job.role}  ${answer.value.taskId}  work=${answer.value.workId}`
    : `  ✖ ${job.role}  ${JSON.stringify(answer.error).slice(0, 140)}`)
}
if (!apply) console.log('\n（预览模式，加 --apply 才真派）')