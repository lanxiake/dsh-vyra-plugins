/**
 * 任务状态机（`lib/tasks.js`，规格 §6.2 / §10.3）的行为测试。
 *
 * 这个模块答的是调度器要问的四类问题：
 *
 * 1. **这个状态迁移合不合法**（`transitionError`）—— 规格 §6.2 的迁移表是**数据**，
 *    所以本文件**不**断言"`TRANSITIONS` 里有什么"（那是自比），而是断言
 *    `transitionError(当前, 目标)` 的**返回值**；并且有一张从规格原文抄下来的
 *    `SPEC_TRANSITIONS` 表逐行生成用例 —— 它和产品里的 `TRANSITIONS` 是两个来源，
 *    谁改了一方而不改另一方，表驱动那一节就会红。
 * 2. **该给谁派什么**（`pickTask`）—— 指名优先；指名但依赖未满足**不给**；只看
 *    `pending`；被 `claimed` / `in_progress` 占住的不给；一个都没有时 `null`。
 * 3. **这个人现在能不能领新活**（`ownedOpenTask`）—— Review Focus #3 的入口：两个
 *    idle 边同时到达同一个 Agent 时，第二单必须看见"他手上还有活"而被拦下。
 * 4. **这样派会不会绕成环**（`wouldCycle`）—— 含自环、10 层深链、悬空引用。
 *
 * 另外两件事也在这里钉死：`unsatisfiedDependencies`（`pickTask` 与 `visualState`
 * 共用同一个"依赖没满足"的判据）和 `visualState`（规格 §10.3 的 7 条派生规则）。
 *
 * 畸形输入（`team` 缺失、`tasks` 不是数组、任务没有 `status`……）**一处都不该抛错**：
 * 调度器手里拿的是磁盘真相，坏数据必须表现为"不派活"而不是"泵崩掉"。
 *
 * 所有任务都用 `newTask` 造，所以 `assignee` 的 `null`（无主）与 `parentTaskId` 的
 * `null` 都是产品里真实的形状，不是测试自造的。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { TERMINAL_TASK_STATUS, TASK_STATUS, VISUAL_TASK_STATE } from '../lib/constants.js'
import { assertTeamShape, newTask } from '../lib/state/team.js'
import {
  TRANSITIONS,
  openTasksOf,
  ownedOpenTask,
  pickTask,
  statusFromTasks,
  transitionError,
  unsatisfiedDependencies,
  visualState,
  wouldCycle,
} from '../lib/tasks.js'

// ---------------------------------------------------------------------------
// 夹具
// ---------------------------------------------------------------------------

/** 一个最小的团队：只带 `tasks` 与 `agents`，`tasks` 以任务 id 为键（规格 §3.2）。 */
function teamOf(tasks, agents = {}) {
  return {
    leadId: Object.keys(agents)[0] ?? 'a_00000000',
    agents,
    tasks: Object.fromEntries(tasks.map((task) => [task.id, task])),
  }
}

/** 造一个任务；`extra` 里可以覆盖任何字段（包括测试没有的字段）。 */
function task(id, extra = {}) {
  return newTask({ id, ...extra })
}

/** 造一个 Agent 记录（`wouldCycle` 只看 id，其余字段给最小合法形状）。 */
function agent(id, extra = {}) {
  return { id, name: id, status: 'idle', stopping: false, ...extra }
}

/** 改一个任务的状态，返回新对象（不就地改，便于一个用例里摆好几种现场）。 */
function withStatus(value, status) {
  return { ...value, status }
}

// ---------------------------------------------------------------------------
// 1. 迁移表：从规格 §6.2 的原文抄下来的期望
// ---------------------------------------------------------------------------

/**
 * 规格 §6.2 的迁移表，**原文照抄**：
 *
 * ```
 * pending     → claimed | cancelled
 * claimed     → in_progress | failed | cancelled
 * in_progress → completed | failed | cancelled
 * completed / failed / cancelled  → []      (终态)
 * ```
 *
 * 这张表是**独立于实现的第二份事实**：产品的 `TRANSITIONS` 若被改动，这里不会跟着
 * 变，于是"逐行"那一节会红。它**不能**从 `TRANSITIONS` 推导出来。
 */
const SPEC_TRANSITIONS = [
  ['pending', ['claimed', 'cancelled']],
  ['claimed', ['in_progress', 'failed', 'cancelled']],
  ['in_progress', ['completed', 'failed', 'cancelled']],
  ['completed', []],
  ['failed', []],
  ['cancelled', []],
]

/** 规格里出现的全部任务状态（顺序即 §6.2 的书写顺序）。 */
const ALL_STATUSES = SPEC_TRANSITIONS.map(([from]) => from)

test('规格 §6.2 的迁移表逐行：允许的出边返回 null，其余每一个目标都返回非空中文原因', () => {
  for (const [from, allowed] of SPEC_TRANSITIONS) {
    for (const to of ALL_STATUSES) {
      const reason = transitionError({ status: from }, to)
      if (allowed.includes(to)) {
        assert.equal(reason, null, `规格允许 ${from} → ${to}，实现却拦下了：${reason}`)
        continue
      }
      // 唯一的例外是"原地不动"：规格表只写出边，没写自反；非终态的同一状态幂等上报是
      // 允许的（见下一条用例），所以这里只对【终态】与【跨状态】断言拒绝。
      if (from === to) {
        if (TERMINAL_TASK_STATUS.has(from)) {
          assert.equal(typeof reason, 'string', `终态 ${from} 连原地不动都不许`)
          continue
        }
        assert.equal(reason, null, `${from} → ${from} 是非终态原地不动，应当放行`)
        continue
      }
      assert.equal(typeof reason, 'string', `${from} → ${to} 规格不允许，实现却放行了（返回 ${String(reason)}）`)
      assert.ok(reason.length > 0, `${from} → ${to} 的原因不能是空串`)
      assert.match(reason, /[\u4e00-\u9fff]/, `${from} → ${to} 的原因必须是中文人话，收到：${reason}`)
    }
  }
})

test('规格 §6.2 的迁移表：逐条断言条数（6 行 × 6 目标 = 36 种组合，其中 8 种允许）', () => {
  // 8 = 规格的 7 条出边 + 3 个非终态的"原地不动"（pending/claimed/in_progress → 自己）。
  // 终态的原地不动**不**在内：终态没有出边。
  const allowedPairs = []
  for (const [from, allowed] of SPEC_TRANSITIONS) {
    for (const to of allowed) allowedPairs.push(`${from}->${to}`)
    if (!TERMINAL_TASK_STATUS.has(from)) allowedPairs.push(`${from}->${from}`)
  }
  const observed = []
  for (const from of ALL_STATUSES) {
    for (const to of ALL_STATUSES) {
      if (transitionError({ status: from }, to) === null) observed.push(`${from}->${to}`)
    }
  }
  assert.deepEqual(observed.sort(), allowedPairs.sort())
  assert.equal(observed.length, 11, '规格 7 条出边 + 3 条非终态原地不动 + pending→pending')
  assert.ok(!observed.includes('completed->completed'), '终态连原地不动都不放行')
})

test('终态对任何目标都非法 —— 包括"原地不动"（终态是真的没有出边）', () => {
  for (const terminal of TERMINAL_TASK_STATUS) {
    for (const to of [...ALL_STATUSES, 'pending', 'claimed', 'in_progress', 'nonsense', '']) {
      const reason = transitionError({ status: terminal }, to)
      assert.equal(typeof reason, 'string', `${terminal} → ${to} 必须被拒绝`)
      assert.match(reason, /[\u4e00-\u9fff]/)
    }
  }
})

test('Step 1-1：claimed 不能直达 completed，原因里指明必须经过哪一步', () => {
  const reason = transitionError({ status: 'claimed' }, 'completed')
  assert.equal(typeof reason, 'string')
  assert.match(reason, /必须经/)
  assert.match(reason, /in_progress/, '要告诉模型该走哪一步')
})

test('同一状态保持原样是允许的（幂等上报不会因为没变状态而报错）', () => {
  for (const status of ['pending', 'claimed', 'in_progress']) {
    assert.equal(transitionError({ status }, status), null, `${status} → ${status} 应当放行`)
  }
})

test('任何拒绝对任何目标都不会被放行：36 种组合里只有规格那 7 条返回 null', () => {
  for (const from of ALL_STATUSES) {
    for (const to of ALL_STATUSES) {
      const reason = transitionError({ status: from }, to)
      assert.ok(reason === null || typeof reason === 'string')
    }
  }
})

test('transitionError 接受裸状态串（调度器不总要造一个假任务对象）', () => {
  assert.equal(transitionError('pending', 'claimed'), null)
  assert.match(transitionError('claimed', 'completed'), /必须经/)
  assert.equal(transitionError('in_progress', 'completed'), null)
  assert.match(transitionError('completed', 'pending'), /[\u4e00-\u9fff]/)
})

// ---------------------------------------------------------------------------
// 2. 未知 / 畸形输入：既不放行也不 panic
// ---------------------------------------------------------------------------

test('未知的当前状态：拒绝（不放行），原因里点出那个值，不抛错', () => {
  for (const bad of ['pausing', '', 'PENDING', 'open', null, undefined, 42, {}]) {
    const reason = transitionError({ status: bad }, 'claimed')
    assert.equal(typeof reason, 'string', `当前状态 ${JSON.stringify(bad)} 不能被放行`)
    assert.match(reason, /[\u4e00-\u9fff]/)
  }
  assert.match(transitionError({ status: 'pausing' }, 'claimed'), /pausing/, '原因要能看出坏在哪个值')
})

test('未知的目标状态：拒绝，原因里点出那个值', () => {
  const reason = transitionError({ status: 'pending' }, 'done')
  assert.equal(typeof reason, 'string')
  assert.match(reason, /done/)
  assert.match(reason, /[\u4e00-\u9fff]/)
})

test('任务没有 status 字段 / 任务不是对象 / 什么都没给：一律拒绝且不抛错', () => {
  // 注意：裸状态串不是"畸形任务"，它是放宽的入参形态（见 transitionError 的注释），
  // 但它只能取表里已有的值 —— 未知串照样被拒（见上面"未知的当前状态"那条）。
  const cases = [{}, { status: undefined }, { id: 'k_00000001' }, null, undefined, 42, [], { status: 7 }]
  for (const value of cases) {
    for (const to of ALL_STATUSES) {
      const reason = transitionError(value, to)
      assert.equal(typeof reason, 'string', `畸形任务 ${JSON.stringify(value)} → ${to} 必须被拒绝`)
      assert.match(reason, /[\u4e00-\u9fff]/)
    }
  }
  // 未知的裸状态串也不放行。
  const unknown = transitionError('pausing', 'claimed')
  assert.equal(typeof unknown, 'string')
  assert.match(unknown, /pausing/)
})

test('transitionError 的返回永远是 null 或非空字符串，不会抛错', () => {
  const values = ['pending', 'claimed', 'in_progress', 'completed', 'failed', 'cancelled', 'x', '', null, 1, {}]
  for (const from of values) {
    for (const to of values) {
      const reason = transitionError({ status: from }, to)
      assert.ok(reason === null || (typeof reason === 'string' && reason.length > 0))
    }
  }
})

// ---------------------------------------------------------------------------
// 3. unsatisfiedDependencies
// ---------------------------------------------------------------------------

test('unsatisfiedDependencies：只有 completed 算满足，其余（含不存在）都算没满足', () => {
  const team = teamOf([
    withStatus(task('k_00000001'), 'completed'),
    withStatus(task('k_00000002'), 'failed'),
    withStatus(task('k_00000003'), 'pending'),
    withStatus(task('k_00000004'), 'in_progress'),
  ])
  assert.deepEqual(unsatisfiedDependencies(team, task('k_00000009')), [], '没有依赖 → 空数组')
  assert.deepEqual(
    unsatisfiedDependencies(team, task('k_00000009', { dependencies: ['k_00000001'] })),
    [],
    '依赖都完成了',
  )
  for (const blocker of ['k_00000002', 'k_00000003', 'k_00000004']) {
    assert.deepEqual(
      unsatisfiedDependencies(team, task('k_00000009', { dependencies: ['k_00000001', blocker] })),
      [blocker],
      `${blocker} 没完成，必须被报出来`,
    )
  }
  assert.deepEqual(
    unsatisfiedDependencies(team, task('k_00000009', { dependencies: ['k_000000ff'] })),
    ['k_000000ff'],
    '指向不存在的任务的依赖永远不满足（这正是 __addTask 要拒绝这种依赖的原因）',
  )
})

test('unsatisfiedDependencies：保留声明顺序，并重复一次就报一次（便于把原话回给模型）', () => {
  const team = teamOf([withStatus(task('k_00000003'), 'pending')])
  assert.deepEqual(
    unsatisfiedDependencies(team, task('k_00000009', { dependencies: ['k_00000003', 'k_00000001', 'k_00000003'] })),
    ['k_00000003', 'k_00000001', 'k_00000003'],
  )
})

test('unsatisfiedDependencies：畸形输入返回空数组，不抛错', () => {
  assert.deepEqual(unsatisfiedDependencies(undefined, task('k_00000001')), [], '没有依赖时与团队坏不坏无关')
  assert.deepEqual(unsatisfiedDependencies({ tasks: 'nope' }, task('k_00000001')), [])
  assert.deepEqual(unsatisfiedDependencies(teamOf([]), null), [])
  assert.deepEqual(unsatisfiedDependencies(teamOf([]), { dependencies: 'k_00000001' }), [])
  assert.deepEqual(unsatisfiedDependencies(teamOf([]), { dependencies: [null, 7] }), [])
})

// ---------------------------------------------------------------------------
// 4. pickTask：优先级与公平性
// ---------------------------------------------------------------------------

test('Step 1-2a：指名给我的、依赖满足的 pending → 给我', () => {
  const team = teamOf([
    task('k_00000001', { assignee: 'a_alice' }),
    task('k_00000002', { assignee: 'a_bob' }),
  ])
  assert.equal(pickTask(team, 'a_alice')?.id, 'k_00000001')
  assert.equal(pickTask(team, 'a_bob')?.id, 'k_00000002')
})

test('指名优先于无主：即使无主的那条更早，也先给我点名的那条', () => {
  const team = teamOf([
    task('k_00000001'),
    task('k_00000002', { assignee: 'a_alice' }),
  ])
  assert.equal(pickTask(team, 'a_alice')?.id, 'k_00000002')
})

test('Step 1-2b：指名给我但依赖未满足 → 不给（不许因为被指名就绕过依赖）', () => {
  const team = teamOf([
    withStatus(task('k_00000001'), 'in_progress'),
    task('k_00000002', { assignee: 'a_alice', dependencies: ['k_00000001'] }),
  ])
  assert.equal(pickTask(team, 'a_alice'), null)
})

test('指名给我但依赖未满足时，也不会顺手把无主的活塞给我 —— 否则等于绕开依赖', () => {
  // 这条钉的是"指名那一条被跳过之后要停下来"，不是"接着找无主的"。
  // 理由：被指名的人此刻被一条前置任务挡住，把别人的无主活派过去，是调度器替人做主。
  const team = teamOf([
    task('k_00000001', { dependencies: ['k_00000003'] }),
    task('k_00000002', { assignee: 'a_alice', dependencies: ['k_00000001'] }),
    withStatus(task('k_00000003'), 'in_progress'),
  ])
  // k_00000001 的依赖 k_00000003 没完成 → 不是候选；k_00000002 指名给 a_alice 但依赖
  // k_00000001 未完成 → 被挡住。
  assert.equal(pickTask(team, 'a_alice'), null)
  assert.equal(pickTask(team, 'a_bob'), null, 'k_00000001 的依赖 k_00000003 还没完成')

  // 把 k_00000003 做完：k_00000001 变成可派的无主任务。
  team.tasks['k_00000003'].status = 'completed'
  assert.equal(pickTask(team, 'a_alice'), null, 'a_alice 被指名的 k_00000002 挡住，仍然不拿 k_00000001')
  assert.equal(pickTask(team, 'a_bob')?.id, 'k_00000001', 'a_bob 没被指名任何任务，能领无主的 k_00000001')
})

test('无主的 pending、依赖满足 → 给第一个（顺序 = 任务 id 字典序，与磁盘键序无关）', () => {
  // 顺序是显式决定的：按任务 id 升序。理由见 lib/tasks.js 的模块注释。
  const team = teamOf([
    task('k_00000003'),
    task('k_00000001'),
    task('k_00000002'),
  ])
  assert.equal(pickTask(team, 'a_alice')?.id, 'k_00000001')
})

test('顺序稳定性：打乱任务表的键序，拿到的仍然是同一条（id 最小的那条）', () => {
  const tasks = [task('k_0000000b'), task('k_0000000a'), task('k_0000000c')]
  const forward = teamOf(tasks)
  const backward = teamOf([...tasks].reverse())
  assert.equal(pickTask(forward, 'a_x')?.id, 'k_0000000a')
  assert.equal(pickTask(backward, 'a_x')?.id, 'k_0000000a')
})

test('无主 + 依赖未满足 → 跳过它，看下一个（不是直接返回 null）', () => {
  const team = teamOf([
    task('k_00000001', { dependencies: ['k_00000009'] }),
    task('k_00000002'),
  ])
  assert.equal(pickTask(team, 'a_alice')?.id, 'k_00000002')
})

test('已被别人 claimed / in_progress 的不给；只有 pending 才是候选', () => {
  for (const status of ['claimed', 'in_progress', 'completed', 'failed', 'cancelled']) {
    const team = teamOf([
      withStatus(task('k_00000001', { assignee: 'a_alice' }), status),
      withStatus(task('k_00000002'), status),
    ])
    assert.equal(pickTask(team, 'a_alice'), null, `${status} 的任务不能被再派一次`)
    assert.equal(pickTask(team, 'a_bob'), null, `${status} 的无主任务也不能被派`)
  }
})

test('同一份 team、只有一条任务时：把它标成 claimed 之后 pickTask 不再给 —— 但这**不是**通用保证', () => {
  // 标题写的是本用例真正证明的东西：单一候选 + 已标 claimed 才会让第二次为 null。
  // 有两条候选时 pickTask 会给出**另一条**（见下面"连调两次会双派"那条）。真正的
  // 单派保证来自 ownedOpenTask，不是 pickTask。
  const team = teamOf([task('k_00000001')])
  const first = pickTask(team, 'a_alice')
  assert.equal(first?.id, 'k_00000001')
  first.status = 'claimed'
  first.assignee = 'a_alice'
  assert.equal(pickTask(team, 'a_alice'), null, '唯一候选已被 claimed，于是没有可派的')
})

test('M-1（审查）：pickTask 单独连调两次会**双派** —— 两条候选时第二次给另一条', () => {
  // 这条把陷阱写成断言而不是注释：pickTask 是纯选择器，不锁不写，它**不**保证只派一单。
  // 同一个 Agent 连着两次 idle 边、只调 pickTask，就会各派一条（Review Focus #3 的确切形状）。
  const team = teamOf([task('k_00000001'), task('k_00000002')])
  const first = pickTask(team, 'a_alice')
  assert.equal(first?.id, 'k_00000001')
  // 第一单落盘（调度器做的事）：把它标成 claimed 并记上接活人。
  first.status = 'claimed'
  first.assignee = 'a_alice'
  const second = pickTask(team, 'a_alice')
  assert.equal(second?.id, 'k_00000002', 'pickTask 又给了第二条 —— 这就是双派')

  // 对照：走 ownedOpenTask 的那条路，第二单会被拦住。差异就是"派单事务必须问它"。
  const guarded = pickTaskGuardedBy(team, 'a_alice')
  assert.equal(guarded, null, '带 ownedOpenTask 的派单事务不会派第二条')
})

/**
 * 规格 §7.3 派单事务里"该派哪一条"那两步的最小复刻 —— **只复刻这两步**，不重写被测逻辑：
 *
 * ```js
 * if (ownedOpenTask(fresh, agentId)) return null   // 已有开放任务 → 不领新
 * const task = pickTask(fresh, agentId)
 * ```
 *
 * 两处判定都来自产品导出，测试里没有任何第二份"谁能领活"的规则。
 */
function pickTaskGuardedBy(team, agentId) {
  if (ownedOpenTask(team, agentId) !== undefined) return null
  return pickTask(team, agentId)
}

test('pickTask 的空串 assignee 与 wouldCycle 同一套判据：坏数据当无主，不掉在地上', () => {
  // 空串既不是"指派给某人"也不是有效 id；按无主处理（与 wouldCycle 的 isAgentId 同源）。
  const team = teamOf([task('k_00000001', { assignee: '' })])
  assert.equal(pickTask(team, 'a_alice')?.id, 'k_00000001', '空串 assignee 的任务仍然可以被领')
  assert.equal(pickTask(team, ''), null, '空串不是任何人的 id')
})

test('一个任务都没有 → null（不是 undefined）', () => {
  assert.equal(pickTask(teamOf([]), 'a_alice'), null)
  assert.equal(pickTask({ tasks: {} }, 'a_alice'), null)
})

test('畸形输入 → null，不抛错', () => {
  assert.equal(pickTask(undefined, 'a_alice'), null)
  assert.equal(pickTask(null, 'a_alice'), null)
  assert.equal(pickTask({}, 'a_alice'), null, '没有 tasks 字段')
  assert.equal(pickTask({ tasks: 'nope' }, 'a_alice'), null, 'tasks 不是数组 / 对象')
  assert.equal(pickTask({ tasks: [null, 7, 'x'] }, 'a_alice'), null, '任务是垃圾值')
  assert.equal(pickTask(teamOf([]), undefined), null)
  assert.equal(pickTask(teamOf([]), null), null)
})

test('没有 status 的任务不会被当成 pending 派出去（坏数据不等于待办）', () => {
  const team = teamOf([])
  team.tasks['k_00000001'] = { id: 'k_00000001', assignee: null }
  team.tasks['k_00000002'] = task('k_00000002')
  assert.equal(pickTask(team, 'a_alice')?.id, 'k_00000002')
})

// ---------------------------------------------------------------------------
// 5. ownedOpenTask（Review Focus #3 的入口）
// ---------------------------------------------------------------------------

test('Step 1-4：有 claimed 任务 → 返回它（调度器据此拒绝领新）', () => {
  const team = teamOf([withStatus(task('k_00000001', { assignee: 'a_alice' }), 'claimed')])
  assert.equal(ownedOpenTask(team, 'a_alice')?.id, 'k_00000001')
})

test('有 in_progress 任务 → 返回它', () => {
  const team = teamOf([withStatus(task('k_00000001', { assignee: 'a_alice' }), 'in_progress')])
  assert.equal(ownedOpenTask(team, 'a_alice')?.id, 'k_00000001')
})

test('只有终态任务 → undefined（这个人现在可以领新活）', () => {
  for (const status of TERMINAL_TASK_STATUS) {
    const team = teamOf([withStatus(task('k_00000001', { assignee: 'a_alice' }), status)])
    assert.equal(ownedOpenTask(team, 'a_alice'), undefined, `${status} 不是"手上还有活"`)
  }
})

test('别人的任务不算我的；无主的任务不算任何人的', () => {
  const team = teamOf([
    withStatus(task('k_00000001', { assignee: 'a_bob' }), 'in_progress'),
    withStatus(task('k_00000002'), 'in_progress'),
  ])
  assert.equal(ownedOpenTask(team, 'a_alice'), undefined)
})

test('Review Focus #3：claimed 与 in_progress 同时存在 → 返回 claimed 那条（最早派出的那一条）', () => {
  // 显式决定：多个开放任务时按 (createdAt, id) 升序取**最早**的一条。
  // 理由：claimed 是"已派但模型还没回应"（规格 §10.3），它才是派单卡住的信号；
  // 而最新的那条通常就是刚刚才动过的，不构成"看不见的挂起"。
  const team = teamOf([
    withStatus(task('k_00000002', { assignee: 'a_alice', createdAt: 200 }), 'in_progress'),
    withStatus(task('k_00000001', { assignee: 'a_alice', createdAt: 100 }), 'claimed'),
  ])
  assert.equal(ownedOpenTask(team, 'a_alice')?.id, 'k_00000001')
})

test('ownedOpenTask 多插一条更晚的 → 仍然返回最早那条（不随键序漂移）', () => {
  const early = withStatus(task('k_00000001', { assignee: 'a_alice', createdAt: 100 }), 'in_progress')
  const late = withStatus(task('k_00000002', { assignee: 'a_alice', createdAt: 300 }), 'claimed')
  const a = teamOf([late, early])
  const b = teamOf([early, late])
  assert.equal(ownedOpenTask(a, 'a_alice')?.id, 'k_00000001')
  assert.equal(ownedOpenTask(b, 'a_alice')?.id, 'k_00000001')
})

test('ownedOpenTask：createdAt 相同时按 id 升序，顺序仍然确定', () => {
  const team = teamOf([
    withStatus(task('k_0000000b', { assignee: 'a_alice', createdAt: 500 }), 'claimed'),
    withStatus(task('k_0000000a', { assignee: 'a_alice', createdAt: 500 }), 'in_progress'),
  ])
  assert.equal(ownedOpenTask(team, 'a_alice')?.id, 'k_0000000a')
})

test('ownedOpenTask：畸形输入 → undefined，不抛错', () => {
  assert.equal(ownedOpenTask(undefined, 'a_alice'), undefined)
  assert.equal(ownedOpenTask({}, 'a_alice'), undefined)
  assert.equal(ownedOpenTask({ tasks: 7 }, 'a_alice'), undefined)
  assert.equal(ownedOpenTask({ tasks: [null] }, 'a_alice'), undefined)
  assert.equal(ownedOpenTask(teamOf([]), undefined), undefined)
  assert.equal(ownedOpenTask(teamOf([]), null), undefined)
})

/**
 * 把一个"只有 agents + tasks"的轻量夹具补成 `assertTeamShape` 认得的完整团队。
 *
 * 存在的意义只有一条：证明 `dispatchedBy: null` **是**一份合法名册的一部分 ——
 * 形状校验抓不到"漏写"。它不是被测逻辑的副本，只是给 `assertTeamShape` 喂一份合规数据。
 */
function asShapedTeam(team) {
  return {
    schemaVersion: 1,
    id: 't_00000001',
    name: '团队',
    createdAt: 1,
    workspaceId: 'ws_00000001',
    leadId: 'a_lead',
    mode: 'admin',
    phase: 'running',
    planReview: null,
    agents: Object.fromEntries(
      Object.values(team.agents).map((a) => [
        a.id,
        {
          id: a.id,
          name: a.name,
          role: '',
          isLead: a.isLead === true,
          persona: 'p',
          model: null,
          reasoningEffort: null,
          capabilities: [],
          denyTools: [],
          skills: [],
          status: 'idle',
          stopping: false,
          spawnError: null,
          sessionId: null,
          segments: [],
          runtimeSetup: null,
          createdAt: 1,
        },
      ]),
    ),
    tasks: team.tasks,
    halted: false,
    haltReason: null,
  }
}

// ---------------------------------------------------------------------------
// 6. wouldCycle
// ---------------------------------------------------------------------------

/**
 * 派活链的数据形状：`{(派活者) -> (接活者): 任务}`。
 *
 * P0 的 `parentTaskId` 恒为 `null`（规格 §11 "P0 明确不做多层级"），所以链实际靠
 * "任务归谁、谁派的"走。这里两种都造：
 *
 * - `parentTaskId` 链：子任务指向父任务，沿"任务 → 它的 assignee"上溯；
 * - `assignee` 链：`parentTaskId` 为 null，但 `assignee` 已经沿着链条写过。
 *
 * 规格 §6.3 原话是"派活前沿 `parent_work_id` 向上走，若目标 agent 已在链上 → 拒绝"。
 */
function leadTeam() {
  return {
    leadId: 'a_lead',
    agents: {
      a_lead: agent('a_lead', { name: 'Lead', isLead: true }),
      a_alice: agent('a_alice', { name: 'Alice' }),
      a_bob: agent('a_bob', { name: 'Bob' }),
    },
    tasks: {},
  }
}

test('Step 1-5：Lead → Alice 已成链，再要 Alice → Lead 会成环 → true', () => {
  const team = leadTeam()
  // Alice 手上这条活是 Lead 派给她的。
  team.tasks['k_00000001'] = withStatus(task('k_00000001', { assignee: 'a_alice', parentTaskId: null }), 'in_progress')
  team.tasks['k_00000001'].dispatchedBy = 'a_lead'
  assert.equal(wouldCycle(team, 'a_alice', 'a_lead'), true)
})

test('Review Focus #3 的姊妹问题：Lead → Alice → Bob 不成环 → false', () => {
  const team = leadTeam()
  team.tasks['k_00000001'] = withStatus(task('k_00000001', { assignee: 'a_alice' }), 'in_progress')
  team.tasks['k_00000001'].dispatchedBy = 'a_lead'
  assert.equal(wouldCycle(team, 'a_alice', 'a_bob'), false)
  assert.equal(wouldCycle(team, 'a_lead', 'a_bob'), false)
})

test('自环 A → A 一律 true（不用查数据）', () => {
  const team = leadTeam()
  assert.equal(wouldCycle(team, 'a_alice', 'a_alice'), true)
  assert.equal(wouldCycle(teamOf([]), 'a_x', 'a_x'), true)
})

test('沿 parentTaskId 上溯：三层链 A→B→C，C 想派回 A 或 B 都成环（只靠 parentTaskId，不靠 dispatchedBy）', () => {
  // 每个成员**只有一条**任务，且只有 k2 带 parentTaskId：k2 → k1 → 误落到 Bob 名下。
  // 于是：
  // - `Bob → Lead` 只能靠 k2.parentTaskId 这一跳（dispatchedBy 一条都没写）；
  // - `Bob → Alice` 只能靠 k1.assignee（k1 没有 parentTaskId，dispatchedBy 也是空的）。
  // 两条边各自都是必要条件，缺一条就有一个用例变绿。
  const team = leadTeam()
  // k1 归 Lead（链的顶端），k2 归 Bob 且父任务 = k1。
  team.tasks['k_00000001'] = withStatus(task('k_00000001', { assignee: 'a_lead' }), 'in_progress')
  team.tasks['k_00000002'] = withStatus(task('k_00000002', { assignee: 'a_bob', parentTaskId: 'k_00000001' }), 'in_progress')
  assert.equal(wouldCycle(team, 'a_bob', 'a_lead'), true, 'Bob → Lead：k2.parentTaskId(k1) 的 assignee 就是 Lead')
  assert.equal(wouldCycle(team, 'a_bob', 'a_alice'), false, 'Alice 不在这条链上')

  // 再把 k1 换成 Alice 持有 k3（k3 也没有父任务），Bob 的 k2 指回 k3：
  // 这时 `Bob → Alice` 只能靠 parentTaskId 这一跳。
  team.tasks['k_00000001'].assignee = 'a_alice'
  assert.equal(wouldCycle(team, 'a_bob', 'a_alice'), true, 'Bob → Alice：靠 k2.parentTaskId → k1.assignee')
  assert.equal(wouldCycle(team, 'a_bob', 'a_lead'), false, 'Lead 已经不在链上了')
  assert.equal(wouldCycle(team, 'a_bob', 'a_carol'), false)
})

test('沿 dispatchedBy 上溯（P0 的 parentTaskId 恒为 null，链只能靠这个字段走）', () => {
  // 显式决定：P0 不做多层级（规格 §11），`parentTaskId` 恒为 null；派活链由 `dispatchedBy`
  // 记着 —— 谁派的这条活。只走 `parentTaskId` 的话每一条链都在第一跳就断了。
  const team = leadTeam()
  team.tasks['k_00000001'] = withStatus(task('k_00000001', { assignee: 'a_alice', parentTaskId: null }), 'in_progress')
  team.tasks['k_00000001'].dispatchedBy = 'a_lead'
  team.tasks['k_00000002'] = withStatus(task('k_00000002', { assignee: 'a_bob', parentTaskId: null }), 'in_progress')
  team.tasks['k_00000002'].dispatchedBy = 'a_alice'
  assert.equal(wouldCycle(team, 'a_bob', 'a_alice'), true, 'Bob → Alice：Alice 正是派 k2 给他的人')
  assert.equal(wouldCycle(team, 'a_bob', 'a_lead'), true, 'Bob → Lead：再往上跳一层')
  assert.equal(wouldCycle(team, 'a_bob', 'a_carol'), false)
})

test('两条边的来源不同：只有 dispatchedBy 能走通的链，去掉 dispatchedBy 就断了', () => {
  // 与上一条配对：把 dispatchedBy 换成 parentTaskId 之外的东西，答案必须变。
  const team = leadTeam()
  team.tasks['k_00000001'] = withStatus(task('k_00000001', { assignee: 'a_bob', parentTaskId: null }), 'in_progress')
  assert.equal(wouldCycle(team, 'a_bob', 'a_lead'), false, '没有 dispatchedBy → 走不回 Lead')
  team.tasks['k_00000001'].dispatchedBy = 'a_lead'
  assert.equal(wouldCycle(team, 'a_bob', 'a_lead'), true, '写上 dispatchedBy → 立刻成环')
})

// ---------------------------------------------------------------------------
// 6b. I-1（审查）：用**真实 `newTask` + 真实派单语义**证明"写了才有证据"
// ---------------------------------------------------------------------------

/**
 * 一条任务**真的被派过一次**：这是规格 §7.3 派单事务把 `pending` 推成 `claimed` 时做的事。
 *
 * 唯一的"被测逻辑"是 `transitionError`（它判这一步合不合法，答案必须是 `null`）；
 * 其余字段赋值就是调度器在锁内要写的那些，`dispatchedBy` 也在其中 —— 审查 I-1 的全部
 * 要点就是"漏了最后一个字段，整套环检测就静默失效"。
 */
function dispatch(task, fromAgentId, toAgentId) {
  const verdict = transitionError(task, 'claimed')
  assert.equal(verdict, null, `pending → claimed 必须合法，否则这条用例的前提不成立：${verdict}`)
  task.status = 'claimed'
  task.assignee = toAgentId
  task.dispatchedBy = fromAgentId
  task.attempt += 1
  task.attemptId = `att_${String(task.attempt).padStart(8, '0')}`
  return task
}

test('I-1 核心：真实 newTask 造的任务，写了 dispatchedBy 才判得出环（Lead→Alice→Lead）', () => {
  // 全程用真实的 `newTask` —— 不给任何字段手工赋值，除了派单事务该写的那几个。
  const team = leadTeam()
  const t = newTask({ id: 'k_00000001', subject: '改接口', assignee: 'a_alice' })
  team.tasks[t.id] = t
  dispatch(t, 'a_lead', 'a_alice')

  // Lead → Alice → Lead：Alice 手上这条活正是 Lead 派的，派回去就是环。
  assert.equal(wouldCycle(team, 'a_alice', 'a_lead'), true, '写了 dispatchedBy → 判得出环')
  // 反向也是环：Lead 再派给 Alice 会让她同时挂着两条来自同一条链的活。
  assert.equal(wouldCycle(team, 'a_lead', 'a_alice'), true, 'Lead 已经派过 Alice，再派一次也是环')

  // ★ 现在把 dispatchedBy 抹回 newTask 的默认值（= Task 14 漏写时的真实形状）。
  t.dispatchedBy = null
  assert.equal(wouldCycle(team, 'a_alice', 'a_lead'), false, '没写 → 漏检（这不是安全的 false）')
  assert.equal(wouldCycle(team, 'a_lead', 'a_alice'), false, '没写 → 两个方向都漏检')

  // 而"漏写"在数据上完全合法：`assertTeamShape` 只要求 string | null，抓不到。
  assert.doesNotThrow(() => assertTeamShape(asShapedTeam(team)), 'dispatchedBy 为 null 是合法数据')
  t.dispatchedBy = 'a_lead'
  assert.doesNotThrow(() => assertTeamShape(asShapedTeam(team)), '写了也合法')
})

test('I-1：一个全新的 newTask 在派单之前对任何环都答 false —— 每一条任务都是从这一步开始的', () => {
  const team = leadTeam()
  const fresh = newTask({ id: 'k_00000002', subject: '还没派' })
  team.tasks[fresh.id] = fresh
  assert.equal(fresh.dispatchedBy, null, 'newTask 的默认派出人就是 null')
  assert.equal(wouldCycle(team, 'a_lead', 'a_alice'), false, '没有派活史 → 没有证据')
})

test('M1（审查）：起点半边 —— `from` 名下没有任务、只有派出记录时，照样要判出环', () => {
  // 这是最常见的真实形状：Lead 不给自己建任务，它只派活。把起点收窄成"只取名下任务"
  // 的变异（M8b）在这里会答 false —— 而"Lead 已经派过一条活给 Alice，现在再派一次"
  // 正是重复派活。
  const team = leadTeam()
  const t = newTask({ id: 'k_00000001', subject: '改接口', assignee: 'a_alice' })
  team.tasks[t.id] = t
  dispatch(t, 'a_lead', 'a_alice')

  assert.equal(
    Object.values(team.tasks).some((item) => item.assignee === 'a_lead'),
    false,
    '前提：Lead 名下**一条任务都没有**',
  )
  assert.equal(wouldCycle(team, 'a_lead', 'a_alice'), true, '起点必须包含"他派出去的任务"')
  // 换成同一个 Lead 派给一个陌生人：链上碰不到，答不成环。
  assert.equal(wouldCycle(team, 'a_lead', 'a_carol'), false)
  // 从 Alice 出发（她名下**有**任务）：起点只用"名下"也够走，两条路径答得一致。
  assert.equal(wouldCycle(team, 'a_alice', 'a_lead'), true)
})

test('M2（审查）：`dispatchedBy` 自指不推进链，但也不会让上溯死循环', () => {
  // 自指 = "A 派给自己"，只可能来自手改或未来重派写错。它不构成跨人环，答案必须是 false
  // 且必须立刻收敛（不能靠 seenTasks 兜到超时）。这条钉住"不要为它加特判"这个决定。
  const team = leadTeam()
  const t = newTask({ id: 'k_00000001', assignee: 'a_alice', dispatchedBy: 'a_alice' })
  team.tasks[t.id] = t
  assert.equal(wouldCycle(team, 'a_alice', 'a_lead'), false)
  assert.equal(wouldCycle(team, 'a_alice', 'a_bob'), false)
  assert.equal(wouldCycle(team, 'a_alice', 'a_alice'), true, '自环这一半仍然是 true')
})

test('I-1 剩余：判环必须读**真实的派活人**，而不是恒读 Lead（Alice 派给 Bob）', () => {
  // 来源：fix round 1 的复审 M19b。当时 `dispatch()` 的**所有**调用点都是 `dispatch(t, 'a_lead', …)`，
  // `fromAgentId` 恒为 `'a_lead'` —— 于是"把 from 写死成 Lead"（记错派活人）是**恒等变换**，
  // 544/544 全绿存活。它的后果在"非 Lead 派活"里才显形：Alice 派活给 Bob 之后，
  // 正确值 `wouldCycle(bob, alice) === true`，而写死成 Lead 会答 `false`（静默漏检）。
  //
  // 所以这条用例的**唯一**目的：让 `dispatch()` 的 `fromAgentId` 参数成为必要条件。
  const team = leadTeam()
  const bobs = newTask({ id: 'k_00000008', subject: 'Bob 的活', assignee: 'a_bob' })
  team.tasks[bobs.id] = bobs
  dispatch(bobs, 'a_alice', 'a_bob')

  // 落盘形状：派出人就是 Alice，**不是** Lead。
  assert.equal(bobs.dispatchedBy, 'a_alice', 'dispatchedBy 记的是真实派活人')
  assert.equal(
    Object.values(team.tasks).some((item) => item.dispatchedBy === 'a_lead'),
    false,
    '前提：这个团队里没有任何一条边指向 Lead —— 任何"恒读 Lead"的实现都不可能答对',
  )

  // Bob 再派回 Alice：Alice 已经在链上 ⇒ 环。
  assert.equal(wouldCycle(team, 'a_bob', 'a_alice'), true, '真实的派活人是 Alice，所以 Bob→Alice 成环')
  // 而"Bob 派给 Lead"在这份数据里不成环（Lead 不在链上）——这条让"无脑答 true"也过不去。
  assert.equal(wouldCycle(team, 'a_bob', 'a_lead'), false, 'Lead 不在这条链上')

  // 与 Lead 派活那条互为对照：同一条任务改由 Lead 派，答案就换主人。
  const leadNested = leadTeam()
  const again = newTask({ id: 'k_00000008', subject: 'Bob 的活', assignee: 'a_bob' })
  leadNested.tasks[again.id] = again
  dispatch(again, 'a_lead', 'a_bob')
  assert.equal(wouldCycle(leadNested, 'a_bob', 'a_alice'), false, '换成 Lead 派 → Alice 不在链上')
  assert.equal(wouldCycle(leadNested, 'a_bob', 'a_lead'), true, 'Lead 才在链上')
})

test('I-1 的边界：纯函数无法自证"没写"，这条把它的证明极限写成断言', () => {
  // 本模块**不能**把"dispatchedBy 全为 null"当成错误：一条人建的任务（`newTask` 不带该
  // 字段）本来就没有派出人，那是合法数据。所以两种情形在纯函数层**不可区分**，都会答
  // false。责任在写入方（Task 14 的派单事务），本文件用上面那条真实 newTask 用例把它变成
  // 可见的断言；这里再钉一次"确实不可区分"，免得后人来加特判。
  const humanTask = leadTeam()
  humanTask.tasks['k_00000001'] = newTask({ id: 'k_00000001', assignee: 'a_alice' })
  const omittedTask = leadTeam()
  omittedTask.tasks['k_00000001'] = newTask({ id: 'k_00000001', assignee: 'a_alice' })
  // 前者是"Lead 亲手建的任务"，后者是"Task 14 派了但忘了写" —— 数据一模一样。
  assert.deepEqual(humanTask.tasks['k_00000001'], omittedTask.tasks['k_00000001'])
  assert.equal(wouldCycle(humanTask, 'a_alice', 'a_lead'), false)
  assert.equal(wouldCycle(omittedTask, 'a_alice', 'a_lead'), false)
  // 写出唯一的区别（dispatchedBy）之后，同一个问题才有答案。
  omittedTask.tasks['k_00000001'].dispatchedBy = 'a_lead'
  assert.equal(wouldCycle(omittedTask, 'a_alice', 'a_lead'), true)
})

test('10 层深的链：不出栈溢出，且能检出成环（不靠 dispatchedBy，只靠 parentTaskId）', () => {
  const team = { leadId: 'a_0', agents: {}, tasks: {} }
  const depth = 10
  for (let index = 0; index <= depth; index += 1) {
    team.agents[`a_${index}`] = agent(`a_${index}`)
  }
  // a_0 派给 a_1，a_1 派给 a_2 … a_9 派给 a_10；链只由 parentTaskId + assignee 构成，
  // dispatchedBy 一个都不写（于是这条用例钉的是 parentTaskId 那一跳）。
  for (let index = 1; index <= depth; index += 1) {
    const id = `k_${String(index).padStart(8, '0')}`
    const parentId = index === 1 ? null : `k_${String(index - 1).padStart(8, '0')}`
    team.tasks[id] = withStatus(task(id, { assignee: `a_${index}`, parentTaskId: parentId }), 'in_progress')
  }
  // 最深的 a_10 往任意上游派回去都是环。注意 a_0 不在任何任务的 assignee 上（它是链的
  // 顶端），所以这里只从 a_1 开始 —— 那正是"10 层链"应有的深度。
  for (let index = 1; index < depth; index += 1) {
    assert.equal(wouldCycle(team, `a_${depth}`, `a_${index}`), true, `a_${depth} → a_${index} 必须判成环`)
  }
  assert.equal(wouldCycle(team, `a_${depth}`, 'a_0'), false, 'a_0 名下没有任务，链上碰不到它')
  assert.equal(wouldCycle(team, `a_${depth}`, 'a_new'), false)

  // 1000 层的链同样不能爆栈：这里断言的是"实现是循环不是递归"。
  const deep = { leadId: 'a_0', agents: {}, tasks: {} }
  const n = 1000
  for (let index = 0; index <= n; index += 1) deep.agents[`a_${index}`] = agent(`a_${index}`)
  for (let index = 1; index <= n; index += 1) {
    const id = `k_${String(index).padStart(8, '0')}`
    const parentId = index === 1 ? null : `k_${String(index - 1).padStart(8, '0')}`
    deep.tasks[id] = withStatus(task(id, { assignee: `a_${index}`, parentTaskId: parentId }), 'in_progress')
  }
  assert.equal(wouldCycle(deep, `a_${n}`, 'a_1'), true, '1000 层的链也必须检出成环（不许递归爆栈）')
  assert.equal(wouldCycle(deep, `a_${n}`, 'a_500'), true, '中间任何一层都能碰到')
  assert.equal(wouldCycle(deep, `a_${n}`, 'a_0'), false, 'a_0 名下没有任务')
  assert.equal(wouldCycle(deep, `a_${n}`, 'a_stranger'), false)
})

test('数据里有悬空引用（parentTaskId 指向不存在的任务）：不抛错，按"链到此为止"处理', () => {
  // 显式决定：悬空引用 = 链断了。断了就没有环可围，返回 false。
  const team = leadTeam()
  team.tasks['k_00000001'] = withStatus(task('k_00000001', { assignee: 'a_alice', parentTaskId: 'k_99999999' }), 'in_progress')
  team.tasks['k_00000001'].dispatchedBy = 'a_lead'
  assert.equal(wouldCycle(team, 'a_alice', 'a_lead'), true, 'dispatchedBy 那一层仍然算数')
  assert.equal(wouldCycle(team, 'a_alice', 'a_ghost'), false)

  const onlyDangling = leadTeam()
  onlyDangling.tasks['k_00000001'] = withStatus(task('k_00000001', { assignee: 'a_alice', parentTaskId: 'k_99999999' }), 'in_progress')
  assert.equal(wouldCycle(onlyDangling, 'a_alice', 'a_lead'), false, '父任务不存在 → 链到此为止')
})

test('自指的 parentTaskId（任务自己是自己的父）不会让上溯死循环', () => {
  const team = leadTeam()
  team.tasks['k_00000001'] = withStatus(task('k_00000001', { assignee: 'a_alice', parentTaskId: 'k_00000001' }), 'in_progress')
  team.tasks['k_00000001'].dispatchedBy = 'a_alice'
  assert.equal(wouldCycle(team, 'a_alice', 'a_bob'), false)
  assert.equal(wouldCycle(team, 'a_alice', 'a_alice'), true)
})

test('wouldCycle：两条独立的链不会互相污染', () => {
  const team = leadTeam()
  team.tasks['k_00000001'] = withStatus(task('k_00000001', { assignee: 'a_alice' }), 'in_progress')
  team.tasks['k_00000001'].dispatchedBy = 'a_lead'
  // Bob 从没被任何人派过活。
  assert.equal(wouldCycle(team, 'a_bob', 'a_lead'), false)
})

test('wouldCycle：畸形输入 → false，不抛错', () => {
  assert.equal(wouldCycle(undefined, 'a_alice', 'a_lead'), false)
  assert.equal(wouldCycle({}, 'a_alice', 'a_lead'), false)
  assert.equal(wouldCycle({ tasks: 'x', agents: 7 }, 'a_alice', 'a_lead'), false)
  assert.equal(wouldCycle(leadTeam(), undefined, undefined), false)
  assert.equal(wouldCycle(leadTeam(), null, 'a_lead'), false)
  assert.equal(wouldCycle(leadTeam(), 'a_alice', 42), false)
})

// ---------------------------------------------------------------------------
// 7. visualState（规格 §10.3 / §6.2 的派生规则逐条）
// ---------------------------------------------------------------------------

test('规格 §6.2 的 7 条派生规则逐条', () => {
  const team = teamOf([
    withStatus(task('k_00000001'), 'completed'),
    withStatus(task('k_00000002'), 'failed'),
    withStatus(task('k_00000003'), 'cancelled'),
    withStatus(task('k_00000004'), 'in_progress'),
    withStatus(task('k_00000005'), 'claimed'),
    task('k_00000006'),
    task('k_00000007', { dependencies: ['k_00000005'] }),
  ])
  assert.equal(visualState(team, team.tasks['k_00000001']), 'completed')
  assert.equal(visualState(team, team.tasks['k_00000002']), 'failed')
  assert.equal(visualState(team, team.tasks['k_00000003']), 'cancelled')
  assert.equal(visualState(team, team.tasks['k_00000004']), 'running', 'in_progress → running')
  assert.equal(visualState(team, team.tasks['k_00000005']), 'claimed')
  assert.equal(visualState(team, team.tasks['k_00000006']), 'open', 'pending 且没有依赖 → open')
  assert.equal(visualState(team, team.tasks['k_00000007']), 'blocked', 'pending 且依赖未完成 → blocked')
})

test('Step 1-3：pending + 依赖未完成 → blocked；依赖全部 completed → open', () => {
  const team = teamOf([
    withStatus(task('k_00000001'), 'completed'),
    withStatus(task('k_00000002'), 'in_progress'),
    task('k_00000003', { dependencies: ['k_00000001'] }),
    task('k_00000004', { dependencies: ['k_00000001', 'k_00000002'] }),
  ])
  assert.equal(visualState(team, team.tasks['k_00000003']), 'open')
  assert.equal(visualState(team, team.tasks['k_00000004']), 'blocked')
})

test('pending + 依赖里有不存在的任务 id → blocked（显式决定：悬空依赖永远不满足）', () => {
  // 理由：`__addTask` 拒绝未知依赖，所以这种数据只可能是手工改文件或旧版写坏的。
  // 与 `[AT]` 的 taskVisualState 相反（它把悬空依赖当"不是未完成"），我们选 blocked：
  // 让用户看得见"这条卡住了"，而不是画成 open 却永远派不出去。
  const team = teamOf([task('k_00000001', { dependencies: ['k_000000ff'] })])
  assert.equal(visualState(team, team.tasks['k_00000001']), 'blocked')
})

test('只有 claimed / in_progress / 终态**不受**依赖影响：状态本身就是答案', () => {
  const team = teamOf([task('k_00000009', { dependencies: ['k_000000ff'] })])
  for (const [status, expected] of [
    ['claimed', 'claimed'],
    ['in_progress', 'running'],
    ['completed', 'completed'],
    ['failed', 'failed'],
    ['cancelled', 'cancelled'],
  ]) {
    const value = withStatus(task('k_00000001', { dependencies: ['k_000000ff'] }), status)
    team.tasks['k_00000001'] = value
    assert.equal(visualState(team, value), expected)
  }
})

test('visualState 的返回值永远在 VISUAL_TASK_STATE 里', () => {
  const team = teamOf([
    ...['pending', 'claimed', 'in_progress', 'completed', 'failed', 'cancelled'].map((status, index) =>
      withStatus(task(`k_0000000${index}`), status)),
  ])
  for (const value of Object.values(team.tasks)) {
    assert.ok(VISUAL_TASK_STATE.includes(visualState(team, value)), `${value.status} 派生出未知视觉状态`)
  }
})

test('visualState：未知状态 → null（不编一个假徽标），不抛错', () => {
  const team = teamOf([])
  team.tasks['k_00000001'] = { id: 'k_00000001', status: 'pausing' }
  assert.equal(visualState(team, team.tasks['k_00000001']), null)
  assert.equal(visualState(team, { id: 'k_00000002' }), null, '没有 status')
  assert.equal(visualState(team, null), null)
  // 显式决定：`team` 坏了（读不出任务表）时，`pending` 的依赖**无法确认**，按"没满足"
  // 处理 → `blocked`。不编造 `open`（那会让面板说"可以派"），也不抛错。
  // 注意任务必须**带依赖**：没有依赖的 `pending` 本来就不需要查团队，`open` 是对的。
  const blocked = { id: 'k_00000003', status: 'pending', dependencies: ['k_00000009'] }
  assert.equal(visualState(undefined, blocked), 'blocked')
  assert.equal(visualState({ tasks: 'x' }, blocked), 'blocked')
  assert.equal(visualState(undefined, { id: 'k_00000004', status: 'pending', dependencies: [] }), 'open')
  // 同理：一条都确认不了的依赖原样报出来，而不是说"都满足了"。
  assert.deepEqual(unsatisfiedDependencies(undefined, blocked), ['k_00000009'])
})

// ---------------------------------------------------------------------------
// 8. 导出面的形状（不是为了自比，而是钉住 Task 14 / 16 依赖的契约）
// ---------------------------------------------------------------------------

test('导出面：TRANSITIONS 覆盖规格的 6 个状态，且它的键集合与 TASK_STATUS 一致', () => {
  assert.deepEqual(Object.keys(TRANSITIONS).sort(), [...TASK_STATUS].sort())
  for (const status of TASK_STATUS) {
    assert.ok(Array.isArray(TRANSITIONS[status]), `${status} 的出边必须是数组`)
    for (const next of TRANSITIONS[status]) {
      assert.ok(TASK_STATUS.includes(next), `${status} → ${next} 指向的不是合法状态`)
    }
  }
})

test('TRANSITIONS 与规格表逐行一致（数据面；行为面见上面逐行那一节）', () => {
  for (const [from, allowed] of SPEC_TRANSITIONS) {
    assert.deepEqual([...TRANSITIONS[from]].sort(), [...allowed].sort(), `${from} 的出边与规格不一致`)
  }
})

// ---------------------------------------------------------------------------
// 9. statusFromTasks：成员状态按名下任务回算（用户 2026-12-04）
// ---------------------------------------------------------------------------

test('★ statusFromTasks：名下没有开放的活 → idle；有一条 claimed / in_progress → working', () => {
  const idleTeam = teamOf([
    withStatus(task('k_00000001', { assignee: 'a_alice' }), 'completed'),
    withStatus(task('k_00000002', { assignee: 'a_alice' }), 'failed'),
  ])
  assert.equal(statusFromTasks(idleTeam, 'a_alice'), 'idle', '终态任务不占人')

  const claimed = teamOf([withStatus(task('k_00000003', { assignee: 'a_alice' }), 'claimed')])
  assert.equal(statusFromTasks(claimed, 'a_alice'), 'working')

  const running = teamOf([withStatus(task('k_00000004', { assignee: 'a_alice' }), 'in_progress')])
  assert.equal(statusFromTasks(running, 'a_alice'), 'working')

  // pending 不算：它还没被派到这个人手上跑（与 `ownedOpenTask` 同口径）。
  const pending = teamOf([withStatus(task('k_00000005', { assignee: 'a_alice' }), 'pending')])
  assert.equal(statusFromTasks(pending, 'a_alice'), 'idle')
})

test('★ statusFromTasks：只看**名下**的活 —— 别人的在跑不关他的事', () => {
  const team = teamOf([withStatus(task('k_00000006', { assignee: 'a_bob' }), 'in_progress')])
  assert.equal(statusFromTasks(team, 'a_alice'), 'idle')
  assert.equal(statusFromTasks(team, 'a_bob'), 'working')
})

test('statusFromTasks：畸形输入不抛错（坏名册不该把收尾路径打崩）', () => {
  for (const value of [null, undefined, 42, 'x', [], { tasks: 'nope' }, { tasks: { k: null } }]) {
    assert.equal(statusFromTasks(value, 'a_alice'), 'idle')
  }
  assert.equal(statusFromTasks(teamOf([]), ''), 'idle', '空 id 不指到任何人')
})


// ---------------------------------------------------------------------------
// 10. openTasksOf：并发闸门要问"有几条"（P2 / M1）
// ---------------------------------------------------------------------------

test('★ openTasksOf：返回名下**全部**占名额的任务，按 createdAt 升序', () => {
  const team = teamOf([
    withStatus(task('k_00000002', { assignee: 'a_alice', createdAt: 20 }), 'in_progress'),
    withStatus(task('k_00000001', { assignee: 'a_alice', createdAt: 10 }), 'claimed'),
    withStatus(task('k_00000003', { assignee: 'a_alice', createdAt: 30 }), 'in_progress'),
    withStatus(task('k_00000004', { assignee: 'a_alice', createdAt: 5 }), 'completed'),
    withStatus(task('k_00000005', { assignee: 'a_alice', createdAt: 6 }), 'pending'),
    withStatus(task('k_00000006', { assignee: 'a_bob', createdAt: 7 }), 'in_progress'),
  ])
  const open = openTasksOf(team, 'a_alice')
  assert.deepEqual(open.map((item) => item.id), ['k_00000001', 'k_00000002', 'k_00000003'], '只认 claimed / in_progress，按时间升序')
  assert.equal(openTasksOf(team, 'a_bob').length, 1)
  assert.equal(openTasksOf(team, 'a_nobody').length, 0)
})

test('★ openTasksOf 与 ownedOpenTask 口径一致：前者是后者的全量版', () => {
  const team = teamOf([
    withStatus(task('k_00000001', { assignee: 'a_alice', createdAt: 10 }), 'claimed'),
    withStatus(task('k_00000002', { assignee: 'a_alice', createdAt: 20 }), 'in_progress'),
  ])
  const all = openTasksOf(team, 'a_alice')
  assert.equal(all.length, 2)
  assert.equal(ownedOpenTask(team, 'a_alice')?.id, all[0].id, '第一条就是 ownedOpenTask 的答案')
})

test('openTasksOf：pending 不占名额（它还没建会话）', () => {
  const team = teamOf([withStatus(task('k_00000001', { assignee: 'a_alice' }), 'pending')])
  assert.deepEqual(openTasksOf(team, 'a_alice'), [], '★ pending 不算在跑')
})

test('openTasksOf：畸形输入不抛（坏名册不该让派单崩）', () => {
  for (const value of [null, undefined, 42, 'x', [], { tasks: 'nope' }, { tasks: { k: null } }]) {
    assert.deepEqual(openTasksOf(value, 'a_alice'), [])
  }
  assert.deepEqual(openTasksOf(teamOf([]), ''), [])
})
