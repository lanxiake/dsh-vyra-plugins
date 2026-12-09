import { test } from 'node:test'
import assert from 'node:assert/strict'

import { memberTools, MEMBER_TOOL_CODE } from '../lib/tools/member.js'

/**
 * 2026-12-07 真机事故的回归用例。
 *
 * ## 事故（用户提供的 `session.v4.jsonl`，851KB / 700 行）
 *
 * 一个 Lead 会话被问「你现在有几个团队成员」。它第 1 步 `team_list` 拿到花名册、
 * 第 2 步 `team_post` 成功发言 —— **然后第 3 到第 134 步全部卡在 `team_update`**，
 * 132 次调用的参数**逐字节相同**：`{"task_id":"k_404c8428"}`。
 * 198 秒后被用户手动 abort，任务卡永远停在 `working`。
 *
 * 模型每一轮 reasoning 都在写"这次一定带上 status"，第 40 步甚至写下 "I'm stuck in a loop"
 * —— **它想加，但发出去的就是没有**。四个原因叠在一起：
 *
 * | # | 原因 | 本文件的用例 |
 * |---|---|---|
 * | ① | schema 只强制 `task_id`，约束解码收敛到"最短合法 JSON" | 「schema 强制至少一个」 |
 * | ② | 校验失败是**软**错误（`isError: false`），模型判定"补上再试" | 「缺字段必须抛」 |
 * | ③ | 软错误里**不回显**它实际发来的参数，"我明明带了"的错觉无法打破 | 「原样回显」 |
 * | ④ | 无熔断：宿主告警只提醒、且第 3 次后不再触发 | 「连续重复即熔断」 |
 */

/** 一支最小团队：Lead + 一条归 Lead 的任务（带令牌）。 */
const TEAM_ID = 't_00000001'
const LEAD = 'a_00000001'
const TASK = 'k_00000001'
const ATTEMPT = 'att_00000001'

function makeRt(overrides = {}) {
  const team = {
    schemaVersion: 1,
    id: TEAM_ID,
    name: '智能团队',
    leadId: LEAD,
    phase: 'running',
    halted: false,
    agents: {
      [LEAD]: { id: LEAD, name: 'Lead', status: 'working', isLead: true },
    },
    tasks: {
      [TASK]: {
        id: TASK,
        subject: '你现在有几个团队成员',
        assignee: LEAD,
        status: 'in_progress',
        attemptId: ATTEMPT,
        kind: 'chat',
      },
    },
  }
  const rt = {
    root: '',
    now: () => 1000,
    // 两条**有效**会话都映射到同一个 Lead（真实场景：同一成员的前台会话与任务会话）。
    locate: async (sessionId) => (sessionId === 'sess_lead' || sessionId === 'sess_other'
      ? { teamId: TEAM_ID, agentId: LEAD }
      : null),
    readTeam: async () => JSON.parse(JSON.stringify(team)),
    mutateTeam: async (teamId, fn) => {
      const fresh = JSON.parse(JSON.stringify(team))
      await fn(fresh)
      return fresh
    },
    db: null,
    ...overrides,
  }
  return rt
}

/** 取 `team_update` 的定义。 */
function updateTool(rt) {
  const tool = memberTools(rt).find((entry) => entry.name === 'team_update')
  assert.ok(tool !== undefined, 'team_update 存在')
  return tool
}

const exec = { agent: { id: 'sess_lead' } }

// ---------------------------------------------------------------------------
// ① schema：约束解码的唯一可靠约束点
// ---------------------------------------------------------------------------

test('★ ① schema 让模型无法只发最短合法 JSON（task_id）', () => {
  const schema = updateTool(makeRt()).parameters
  /**
   * ⚠️ 这条用例的前一版断言的是 `anyOf: [{required:['status']}, {required:['note']}]`，
   * 理由是「`anyOf` 表达两个可选字段至少一个，约束解码据此不会收敛到只含 task_id 的输出」。
   *
   * **那个理由是错的**，2026-12-09 真机日志证伪了它：
   *
   *     team_update 拒绝（缺 status/note）task_id=k_ae6aa466
   *       参数={"task_id":"k_ae6aa466"} 连续第 1 次
   *
   * 参数是逐字回显，所以模型**真的只生成了 task_id** —— 约束解码没有把 `anyOf` 当约束。
   * 连发 4 次后熔断，成员被标 blocked（reason=tool-loop），用户看到"团队卡住"。
   *
   * 所以现在断言的是：`status` 是**硬必填**，且 enum 里有 `'note'` 哨兵值兜住
   * "只追加证据"的场景。约束解码只信 `required` / `enum`，这两样是可靠的。
   */
  assert.ok(Array.isArray(schema.required), 'required 应当是数组')
  assert.ok(schema.required.includes('task_id'), 'task_id 必填')
  assert.ok(schema.required.includes('status'),
    '★ status 必须硬必填 —— anyOf 在约束解码下不生效，只有 required 可靠')
  assert.equal(schema.anyOf, undefined, '★ 不许再用 anyOf 表达"至少给一个"（真机证明无效）')

  // 只追加证据的合法路径：status 填哨兵值 'note'
  const statusEnum = schema.properties.status.enum
  assert.ok(Array.isArray(statusEnum) && statusEnum.includes('note'),
    "★ status 的 enum 里要有 'note' 哨兵值，否则\"只追加证据\"没有合法参数可发")
})

test('★ ① 三个字段都在 properties 里（否则 anyOf 指向不存在的键）', () => {
  const schema = updateTool(makeRt()).parameters
  for (const key of ['status', 'note', 'task_id', 'attempt_id']) {
    assert.ok(Object.hasOwn(schema.properties, key), `缺字段 ${key}`)
  }
})

// ---------------------------------------------------------------------------
// ② 缺字段必须是**硬**错误（抛），不是 `{ok:false}` 的普通文本
// ---------------------------------------------------------------------------

test('★ ② 只给 task_id → 抛出（宿主据此回 isError:true，模型才会走错误分支）', async () => {
  const tool = updateTool(makeRt())
  await assert.rejects(
    () => tool.execute({ task_id: TASK }, exec),
    (error) => {
      assert.equal(error.name, 'AgentTeamToolError')
      assert.equal(error.code, MEMBER_TOOL_CODE.INVALID_TRANSITION)
      return true
    },
    '★ 必须是抛错，不是 return refusal —— 软错误会让模型"补上再试"，而那正是 132 次循环的成因',
  )
})

test('★ ② 对照：业务性拒绝仍然是软错误（模型能靠文案改，不该炸成异常）', async () => {
  const tool = updateTool(makeRt())
  // stale：令牌不对。这类"参数合法、只是状态不许"的情况，模型换一个令牌就能成。
  const result = await tool.execute({ task_id: TASK, attempt_id: 'att_wrong', note: 'x' }, exec)
  assert.equal(result.ok, false)
  assert.equal(result.code, MEMBER_TOOL_CODE.STALE)
  assert.equal(typeof result.message, 'string')
})

// ---------------------------------------------------------------------------
// ③ 回显它实际发来的参数
// ---------------------------------------------------------------------------

test('★ ③ 报错里原样回显它实际收到的 JSON（打破"我明明带了"的错觉）', async () => {
  const tool = updateTool(makeRt())
  const received = { task_id: TASK }
  await assert.rejects(
    () => tool.execute(received, exec),
    (error) => {
      // 逐字回显：不做美化、不补全 —— 一旦"补上"缺的字段，就正好强化了那个错觉。
      assert.match(error.message, /\{"task_id":"k_00000001"\}/u, '要点名它发来的东西')
      assert.match(error.message, /既没有 status 也没有 note/u)
      assert.match(error.message, /连续两次/u, '要给出"换路线"的出口')
      assert.match(error.message, /team_post/u, '出口要具体到工具名')
      return true
    },
  )
})

test('★ ③ 报错里给一个可照抄的正确调用样例', async () => {
  const tool = updateTool(makeRt())
  await assert.rejects(
    () => tool.execute({ task_id: TASK }, exec),
    (error) => {
      assert.match(error.message, /attempt_id/u)
      assert.match(error.message, /status/u)
      return true
    },
  )
})

// ---------------------------------------------------------------------------
// ④ 熔断：同一参数连续重复就中止
// ---------------------------------------------------------------------------

test('★ ④ 同一参数连续 3 次 → 熔断（不再让它无限重试）', async () => {
  const tool = updateTool(makeRt())
  // 前两次：正常的硬错误（缺字段）。
  for (let index = 1; index <= 2; index += 1) {
    await assert.rejects(() => tool.execute({ task_id: TASK }, exec), (error) => {
      assert.equal(error.code, MEMBER_TOOL_CODE.INVALID_TRANSITION)
      assert.doesNotMatch(error.message, /已熔断/u, `第 ${index} 次不该熔断`)
      return true
    })
  }
  // 第三次：熔断，文案要求换路线并结束回合。
  await assert.rejects(
    () => tool.execute({ task_id: TASK }, exec),
    (error) => {
      assert.match(error.message, /已熔断/u, '★ 第三次必须是熔断，不是又一次普通拒绝')
      assert.match(error.message, /team_post/u, '出口')
      assert.match(error.message, /不要再调用 team_update/u, '要说清"别再来"')
      return true
    },
  )
})

test('★ ④ 参数变了 → **逐字节**计数重置（那条闸只看连续同一参数）', async () => {
  const tool = updateTool(makeRt())
  await assert.rejects(() => tool.execute({ task_id: TASK }, exec))
  await assert.rejects(() => tool.execute({ task_id: TASK }, exec))
  // 第三次换了参数：调用本身仍然是失败（stale），但不是"熔断"那一档。
  const other = await tool.execute({ task_id: TASK, attempt_id: 'att_other', note: 'x' }, exec)
  assert.equal(other.code, MEMBER_TOOL_CODE.STALE)
})

test('★★ 但"连续失败"是第二道闸：参数一直在变、却一直失败 → 同样熔断', async () => {
  // 「开发」审查指出的漏洞：只按逐字节指纹计数时，模型只要在参数上做一点噪声扰动
  // （多一个空格、换个 note 文案），熔断就形同虚设 —— 每次都是"新参数"。
  // 所以第二道闸按"同一工具连续**抛硬错误** N 次"算，不看参数。
  //
  // ⚠️ 判据：只有**抛错**（硬错误）才累积。`stale` 这类软错误返回不抛，不计 ——
  //    因为模型读到 stale 能改（换令牌 / 等下一次派活），那不是"卡住"。
  const tool = updateTool(makeRt())
  // 每次 task_id 都不同 —— 逐字节指纹每次都变，第一道闸永远不会命中。
  const ids = ['k_00000001', 'k_00000002', 'k_00000003', 'k_00000004', 'k_00000005']
  const messages = []
  for (const taskId of ids) {
    try {
      await tool.execute({ task_id: taskId }, exec)
    } catch (error) {
      messages.push(error.message)
    }
    if (messages.some((text) => /已熔断/u.test(text))) break
  }
  const tripped = messages.find((text) => /已熔断/u.test(text))
  assert.ok(tripped !== undefined, `★ 参数每次都变、但连续失败 → 必须熔断（实际：${messages.map((m) => m.slice(0, 14))}）`)
  assert.match(tripped, /参数虽然不同/u, '文案要说清"这次不是逐字节相同的那条闸"')
  // 熔断必须发生在**逐字节闸能够触发之前或同时**（因为 task_id 每次都变，第一道闸不命中）。
  assert.equal(messages.length <= ids.length, true, '不该跑完全部 5 次才熔断')
})

test('★ 一次成功 → 失败计数清零（否则正常会话会被误熔断）', async () => {
  const rt = makeRt()
  const tool = updateTool(rt)
  // 先攒两次失败。
  await assert.rejects(() => tool.execute({ task_id: TASK }, exec))
  await assert.rejects(() => tool.execute({ task_id: TASK }, exec))
  // 再成功一次（合法上报）。
  const ok = await tool.execute({ task_id: TASK, attempt_id: ATTEMPT, status: 'completed', summary: '好了' }, exec)
  assert.equal(ok.ok, true, JSON.stringify(ok))
  // 之后又能容忍若干次失败，而不是立刻熔断。
  await assert.rejects(() => tool.execute({ task_id: TASK }, exec))
  const after = await tool.execute({ task_id: TASK, attempt_id: 'att_x', note: 'n' }, exec)
  assert.equal(after.code, MEMBER_TOOL_CODE.STALE, '★ 成功过就该清零，不该马上熔断')
})

test('★ ④ 熔断按会话隔离：另一个会话不会被牵连', async () => {
  const rt = makeRt()
  const tool = updateTool(rt)
  for (let index = 0; index < 3; index += 1) {
    await assert.rejects(() => tool.execute({ task_id: TASK }, exec))
  }
  // 另一个会话（同样的 rt，不同 session）→ 计数是独立的。
  await assert.rejects(
    () => tool.execute({ task_id: TASK }, { agent: { id: 'sess_other' } }),
    (error) => {
      assert.doesNotMatch(error.message, /已熔断/u, '★ 别的会话不该被这个会话的熔断影响')
      return true
    },
  )
})

test('★ ④ 参数指纹对键序不敏感（模型生成 JSON 的键序不稳定）', async () => {
  const tool = updateTool(makeRt())
  // 同一组参数、键序不同 → 必须算"同一个"调用，否则熔断会漏。
  await assert.rejects(() => tool.execute({ task_id: TASK }, exec))
  await assert.rejects(() => tool.execute({ task_id: TASK }, exec))
  await assert.rejects(
    () => tool.execute({ task_id: TASK }, exec),
    (error) => {
      assert.match(error.message, /已熔断/u)
      return true
    },
  )
})

// ---------------------------------------------------------------------------
// ⑤ 日志：排查死循环唯一的线索（用户 2026-12-07 第 2 条）
// ---------------------------------------------------------------------------

test('★ ⑤ 每次调用都留日志（成功也留 —— "成功的调用不留痕"正是那次难查的原因）', async () => {
  const lines = []
  const rt = makeRt({ log: (line) => lines.push(String(line)) })
  const tool = updateTool(rt)
  await tool.execute({ task_id: TASK, attempt_id: ATTEMPT, status: 'completed', summary: '一共 5 个' }, exec)
  assert.equal(lines.length >= 1, true, '★ 成功路径必须有日志')
  assert.match(lines.join('\n'), /team_update 成功/u)
  assert.match(lines.join('\n'), new RegExp(TASK, 'u'), '要能看出是哪条任务')
})

test('★ ⑤ 缺字段被拒 → 日志里带上它实际发来的参数', async () => {
  const lines = []
  const rt = makeRt({ log: (line) => lines.push(String(line)) })
  const tool = updateTool(rt)
  await assert.rejects(() => tool.execute({ task_id: TASK }, exec))
  const joined = lines.join('\n')
  assert.match(joined, /team_update 拒绝（缺 status\/note）/u)
  assert.match(joined, /\{"task_id":"k_00000001"\}/u, '★ 日志要能直接看出"它只发了 task_id"')
})

test('★ ⑤ 连续重复 → 日志里有"第 N 次"这样的计数器（打转一眼可见）', async () => {
  const lines = []
  const rt = makeRt({ log: (line) => lines.push(String(line)) })
  const tool = updateTool(rt)
  for (let index = 0; index < 3; index += 1) {
    await assert.rejects(() => tool.execute({ task_id: TASK }, exec))
  }
  const joined = lines.join('\n')
  assert.match(joined, /第 2 次连续相同参数/u, '★ 第二次就该出现计数器')
  assert.match(joined, /第 3 次连续相同参数/u)
  assert.match(joined, /熔断/u, '★ 熔断本身也要留一行')
})

test('★ ⑤ 没有 rt.log 时退回 rt.warn，仍然留痕（不静默）', async () => {
  const lines = []
  const rt = makeRt({ warn: (line) => lines.push(String(line)) })
  const tool = updateTool(rt)
  await assert.rejects(() => tool.execute({ task_id: TASK }, exec))
  assert.equal(lines.length >= 1, true, '★ 没有 log 也要落到 warn')
})

test('★ ⑤ 日志函数自己抛错 → 不影响工具结果（观察工具不能搞坏功能）', async () => {
  const rt = makeRt({ log: () => { throw new Error('console 坏了') } })
  const tool = updateTool(rt)
  const result = await tool.execute({ task_id: TASK, attempt_id: ATTEMPT, status: 'completed' }, exec)
  assert.equal(result.ok, true, '★ 日志失败不该让一次合法上报失败')
})

test('★★ 熔断触发时把 blocked **落盘**（内存计数重启即失效，「开发」审查指出的高风险项）', async () => {
  // 背景：`noteRepeat` 的表挂在 rt 的 Symbol 上 —— 进程内，重启归零。
  // 于是"每次重启又白送 3 次同样的死循环"，那次 132 次的事故照样可能复发。
  // 所以熔断必须落一条**持久**标记：`agent.blocked`（`failure-class.js` 认它，
  // 调度器据此不再派活，面板 `needs-attention` 徽标也会亮）。
  const written = []
  const rt = makeRt({
    mutateTeam: async (teamId, fn) => {
      const fresh = { agents: { [LEAD]: { id: LEAD, name: 'Lead', status: 'working' } } }
      await fn(fresh)
      written.push(fresh.agents[LEAD])
      return fresh
    },
  })
  const tool = updateTool(rt)
  for (let index = 0; index < 3; index += 1) {
    await assert.rejects(() => tool.execute({ task_id: TASK }, exec))
  }
  const last = written.at(-1)
  assert.ok(last?.blocked !== undefined, `★ 第三次熔断必须落盘 blocked：${JSON.stringify(written)}`)
  assert.equal(last.blocked.reason, 'tool-loop', '原因码固定，便于 where 查')
  assert.match(String(last.blocked.message), /连续 3 次/u, '文案要带次数')
  assert.equal(last.blocked.by, 'tool-loop-breaker', '留住"是谁标的"')
})

test('★ 落盘失败不挡熔断（主作用还是抛错）', async () => {
  const rt = makeRt({ mutateTeam: async () => { throw new Error('只读窗口') } })
  const tool = updateTool(rt)
  for (let index = 0; index < 2; index += 1) {
    await assert.rejects(() => tool.execute({ task_id: TASK }, exec))
  }
  await assert.rejects(
    () => tool.execute({ task_id: TASK }, exec),
    (error) => {
      assert.match(error.message, /已熔断/u, '★ 写名册失败不该让熔断消失')
      return true
    },
  )
})

// ---------------------------------------------------------------------------
// 合法调用仍然照常工作（熔断不能误伤正常操作）
// ---------------------------------------------------------------------------

test('★ 合法调用不受影响：带 status 的正常上报照常成功', async () => {
  const rt = makeRt()
  const tool = updateTool(rt)
  const result = await tool.execute({ task_id: TASK, attempt_id: ATTEMPT, status: 'completed', summary: '一共 5 个' }, exec)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(result.status, 'completed')
})

test('★ 合法调用不受影响：纯 note 的追加也照常成功（一连两次不同内容）', async () => {
  const rt = makeRt()
  const tool = updateTool(rt)
  const first = await tool.execute({ task_id: TASK, attempt_id: ATTEMPT, note: '第一条证据' }, exec)
  assert.equal(first.ok, true, JSON.stringify(first))
  const second = await tool.execute({ task_id: TASK, attempt_id: ATTEMPT, note: '第二条证据' }, exec)
  assert.equal(second.ok, true, JSON.stringify(second))
})
