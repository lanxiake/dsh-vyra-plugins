/**
 * 让真实团队审查**这一次**的改动（`work-queued` 死路修复 + 活锁闸）。
 *
 * 为什么要专门派一次、而不是复用 `team-review-http.mjs`：那个脚本审的是整份代码的
 * 三个维度（错误处理 / 测试有效性 / 用户可见缺口），而这次要审的是一个**具体的不变量**
 * ——"一条已存在但派不出去的 work，能不能自己好"。这类问题只有盯着那段代码才看得出来。
 *
 * ⚠️ 用脚本文件而不是 `node -e`：PowerShell 会把内联 JS 里的引号/花括号吃掉。
 *
 * 用法：node scripts/team-review-deadlock.mjs [--port 59703] [--apply]
 */
const args = process.argv.slice(2)
const portIndex = args.indexOf('--port')
const port = portIndex >= 0 ? args[portIndex + 1] : '59703'
const apply = args.includes('--apply')
const TEAM = 't_f1db549e'
const base = `http://127.0.0.1:${port}/api/agent-team/`

/** 这次改了什么 —— 每个角色看同一段代码的不同侧面。 */
const CONTEXT = [
  '本次改动的背景（真实 bug，e2e 抓到）：',
  '- 现象：Bot 明明 idle、并发 0/4，任务却一直 pending，45 秒不动，而且**不会自愈**。',
  '- 根因：dispatchTo 建 work 后那次派单失败 → rollbackByToken 把 work 退回 queued、任务回',
  '  pending、成员回 idle；之后再也没有状态边（写 idle 不产生新边），而 onMemberIdle 对',
  '  "任务已挂着 work"返回 already-has-work/busy → IDLE_ACTION.NOTHING（"等调度器派"）。',
  '  但调度器不是守护进程，只在被 kickAgent 叫醒时才动作 —— 没人叫醒就永远不派。',
  '- 修法：onMemberIdle 在名额/主对话两道闸**之前**加判据 —— 名下有 queued 的 open work',
  '  就返回 { ok:true, reason:"work-queued", promoted:0 }，装配层据此 kickAgent。',
  '- 配套活锁闸：同一条 work 最多白试 3 次，之后返回 kick-exhausted，createGroup 把它归进',
  '  BLOCKED 并 warn（"悄悄停掉"被认为等于修复前那个坑）。',
  '',
  '要看的地方：plugins/dsh-vyra-agent-team/lib/group.js 的 onMemberIdle / workStatusOf /',
  'noteKickAttempt / createGroup，以及 index.js 里 onAgentStatus 的消费点。',
].join('\n')

const JOBS = [
  {
    role: '架构师',
    subject: '架构审查：work-queued 修复会不会引入新的死路或竞争',
    description: [
      CONTEXT,
      '',
      '不要改代码。重点：',
      '1. `queuedWorks` 的判据放在名额/主对话闸之前对不对？有没有哪个分支被它**跳过**了本该做的事'
        + '（比如 reconciled 的告警、busy 的 detail）；',
      '2. `noteKickAttempt` 的计数挂在 rt 的 Symbol 上（进程内、重启归零）—— 这个选择有没有'
        + '留下"重启后又白试 3 次"以外的隐患；',
      '3. `workStatusOf` 读账本在**团队锁内**（onMemberIdle 的 mutateTeam 回调里）。'
        + '已有的 reconcileOrphans / reconcileDeliveries 也在锁内 await 账本，但请判断这一处是否'
        + '引入了新的锁序风险（团队锁 ↔ 账本锁）；',
      '4. 返回 `ok: true` 但 `promoted: 0` —— 调用方有没有可能把它误当成"补到了活"。',
      '产出：按"位置 / 风险等级(高/中/低) / 为什么 / 建议"列表，最多 8 条。',
    ].join('\n'),
  },
  {
    role: '开发',
    subject: '实现审查：work-queued 与 kick-exhausted 的边界',
    description: [
      CONTEXT,
      '',
      '不要改代码。重点：',
      '1. 这条判据会不会**误伤**正常路径：work 处于 `pending`（这个状态存在吗？）、'
        + '`claimed`、`running`、已结算 —— 各是什么后果；',
      '2. 活锁闸的计数什么时候应该**重置**？现在只有"不再 queued"才停。如果那条 work 后来'
        + '真的派出去了、或者任务被取消换了一条新 work，计数会怎样；',
      '3. `kick-exhausted` 归进 `BLOCKED` 会不会让装配层每来一条闲置边就 warn 一次'
        + '（日志刷屏）；',
      '4. 有没有"work 已经 done/failed/stopped，但任务的 outgoing 还指着它"的残留形态，'
        + '这种时候 workHolds 是否还认为它占着名额。',
      '产出：按"位置 / 现在的行为 / 风险 / 建议"列表，最多 10 条。',
    ].join('\n'),
  },
  {
    role: '审核',
    subject: '验收审查：这三条用例能不能真的抓住回归',
    description: [
      CONTEXT,
      '',
      '本次新增/改写的用例（在 test/group.test.mjs）：',
      '- 「onMemberIdle 的返回值是契约」：从断言 `nothing` 改成断言 `kick` + reason=work-queued',
      '  + promoted=0（旧断言本身在守卫那条死路）；',
      '- 「work 已经被调度器领走（running）→ 不再 kick」：running 时仍回 busy；',
      '- 「同一条 queued 的 work 白试到上限 → 不再自动重试，并且告警说明原因」：前 3 次 kick、',
      '  第 4 次 kick-exhausted、action=BLOCKED、warn 里点名日志事件。',
      '',
      '不要改代码。重点：',
      '1. 把修复**回退**（让 onMemberIdle 在 queued 时仍回 nothing），这三条用例各自会红吗？'
        + '逐条说；',
      '2. 有没有一条用例只断言了"函数返回值"、而没有断言"真的会去踢调度器"？'
        + '（历史教训：六次"用例全绿但真机不对"都是这一类）',
      '3. 缺哪条用例最要命？给用例名 + 具体断言。',
      '产出：最多 6 条，按"必须补 / 建议补"分组。',
    ].join('\n'),
  },
  {
    role: '需求官',
    subject: '需求审查：用户能不能看见"这次卡住并放弃了"',
    description: [
      CONTEXT,
      '',
      '不要改代码。重点（只从**用户视角**看）：',
      '1. 任务卡在 pending 时，面板上用户看到的是什么？他能分辨"排队中"与"派不出去"吗；',
      '2. 活锁闸放弃之后只 warn 到日志 —— 用户不看日志就永远不知道。这算不算没做到；',
      '3. 用户能做什么来恢复？（现在有没有"重试"入口）',
      '产出：三条逐条给"满足 / 部分 / 未满足 + 证据 + 最小改动建议"。',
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
console.log(`团队 ${snap.team?.name}（${TEAM}）成员：${agents.map((agent) => agent.name).join(' / ')}`)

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
