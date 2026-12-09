/**
 * 一次性派活：让真实团队分析 media-studio 闭环的**实际缺口**，为开发计划提供依据。
 *
 * 背景（来自会话 session-db664350）：
 * - 用户需求：把内容决策插件重构成完整闭环（采集 → 研究 → 选题加工 → 发布 → 归因）
 * - 设计文档 docs/media-studio/design-closed-loop.md 已写完（10 个章节 + 文件地图）
 * - 文件地图里列的 11 个文件**全部已存在**，测试 278/278 通过
 * - 上一轮 `@Lead 根据上述已有设计修改设计文档并制定详细的开发计划，先完成前端修改，
 *   再完成后端开发，然后测试代码审核，使用真实插件测试全流程` 被 **abort** 了
 *
 * 所以现在要的不是"从零开发"，而是：**设计里写了但实现没做到的**、以及**开发计划本身**。
 *
 * 用法：node scripts/dispatch-media-gap.mjs [--port 65244] [--apply]
 */
const args = process.argv.slice(2)
const portIndex = args.indexOf('--port')
const port = portIndex >= 0 ? args[portIndex + 1] : '65244'
const apply = args.includes('--apply')
const TEAM = 't_f1db549e'
const base = `http://127.0.0.1:${port}/api/agent-team/`

const CONTEXT = [
  '项目：plugins/vyra-media-studio（内容决策插件），工作区 C:\\myself\\projects\\my\\open-source\\dsh-vyra-plugins',
  '',
  '设计文档：docs/media-studio/design-closed-loop.md（10 节，含第 10 节「文件地图」）',
  '原型：docs/media-studio/prototype/{index.html, closed-loop.html} 以及同目录截图',
  '老文档：docs/media-studio/{design.md, development-plan.md, requirements.md}',
  '',
  '**已知事实**（先读再判断，不要凭猜）：',
  '- 设计文档第 10 节列出的 11 个文件**全部已存在**：',
  '  lib/{providers,probe,collect,collector,research,packaging,pipeline}.js',
  '  client/pages/{sources,research,packages}.js，scripts/bridge-social-cli.mjs',
  '- 插件测试当前全绿：npm test → 278/278，含 CSS/按钮/文案审计',
  '',
  '所以"写完文件"不等于"闭环跑通"。要回答的是：**代码真的做到了设计里写的事吗？**',
].join('\n')

const JOBS = [
  {
    role: '架构师',
    subject: '闭环缺口审计：设计第 1-6 节逐条对照实现',
    description: [
      CONTEXT,
      '',
      '任务：**只读审计，不改代码**。把设计文档第 1-6 节（横切/采集/研究/加工/发布包/数据层）',
      '逐条对照 lib/ 下的实现，找出"设计说要、代码没做"和"代码做了但不是那个语义"的地方。',
      '',
      '重点核对这几条（设计里最容易被悄悄做错的地方）：',
      '1. §1.1 三种执行模式（manual / guided / auto）+ §1.3 探测三态（有/无/未知）；',
      '2. §2.3 「找到 0 条」必须和「失败」长得不一样 —— 查 lib/collector.js 与 lib/collect.js；',
      '3. §3.1 研究必须是**确定性**的（同输入同输出），不能有随机或时间依赖；',
      '4. §4.2 加工「不覆盖已写内容」—— 查 compose 那条路；',
      '5. §5.2「可以发」是挣来的（发布前检查），§5.4 登记发布是不是闭环最后一颗螺丝；',
      '6. §6 数据层的表与设计列的是否一致。',
      '',
      '产出：一张表，列「设计条款 / 实现位置(文件:行) / 状态(做到|部分|没做) / 证据」。',
      '状态为"部分"或"没做"的必须给出**可验证的判据**（怎么证明它没做到）。最多 15 条，按严重度排序。',
    ].join('\n'),
  },
  {
    role: '需求官',
    subject: '闭环可用性审计：从"用户真正会用"的角度找断点',
    description: [
      CONTEXT,
      '',
      '任务：**只读审计，不改代码**。设计文档里写了很多能力，但用户真正关心的只有一条：',
      '「我能不能从采集开始，一路走到发布并看到归因？」',
      '',
      '请实际打开原型 docs/media-studio/prototype/closed-loop.html 与 index.html（读源码即可），',
      '再对照 client/pages/ 下的实现，回答：',
      '1. 每个环节（采集/研究/加工/发布/归因）用户在界面上**具体点哪里**、看到什么？',
      '2. 哪些环节在原型上有、在实现里没有（或反过来）？',
      '3. 用户在哪个环节会**卡住**（不知道该做什么 / 界面没给他下一步 / 需要手改文件）？',
      '4. 「AGENT 在里面该如何使用」—— 用户 12-08 明确提过这条，检查实现里 Agent 到底能做什么',
      '   （看 lib/tool-defs.js 给了哪些工具，client 上哪里能触发）。',
      '',
      '产出：按环节列「用户能做什么 / 断在哪 / 最小修复动作」。最多 10 条，卡住的排前面。',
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
console.log(`团队 ${snap.team?.name}（${TEAM}）`)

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
    : `  ✖ ${job.role}  ${JSON.stringify(answer.error).slice(0, 200)}`)
}
if (!apply) console.log('\n（预览模式，加 --apply 才真派）')
