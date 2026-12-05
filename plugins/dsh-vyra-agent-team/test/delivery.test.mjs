/**
 * 投递层（规格 §5.1 / §5.2 / §5.3 / §9.2）的行为测试：把一个字符串真正送进某个 Agent 的会话，
 * 并保证**失败时不丢信、不重复、有账可查**。
 *
 * ## 这一层在测什么、不测什么
 *
 * 磁盘那半边是**真**的：`openDb` 开真 SQLite、`createWork` 真建 work + inbox、`pendingInbox`
 * 真读租约、`releaseInbox` / `markInboxDelivered` 真写列。只有宿主那半边是替身
 * （`agent.followup` / `agent.steer` / `sessions.flush`）—— 那是 `node --test` 里唯一
 * 起不来的东西，而本模块的一半语义（"投递 API 返回了没有"）恰恰由它决定。
 *
 * 因此几乎每条断言都落在**库里那一行**上，而不是落在替身被调用了几次上：替身的调用次数
 * 只是"信有没有被送出去"的间接证据，`inbox` 的 `claimed_at` / `delivered_at` 才是账。
 *
 * ## 两条被钉死的宿主事实（改了要重读规格 §5.3 与附 B 的 T-1）
 *
 * 1. **`followup` / `steer` 只接受一个实参**。宿主的类型是
 *    `followup(message: UserMessage): void`（`dsh-agent/src/runtime-types.ts:252`），
 *    `dsh-agent-loop` 的 `followup(input) { this.send(input, 'next-turn', true) }` 把第二个
 *    实参**丢掉**。T-1 实测：同 key 连发两次 = 两条消息。所以本模块的契约是"宿主没有幂等键
 *    支持"，对账只能靠我们自己的账（inbox 的三列 + 事件里的 key）。下面有用例**钉住实参个数**，
 *    防止后人"好心"把 `{ idempotencyKey }` 加回去，让代码看起来比它实际能做到的更多。
 * 2. **投递失败 ≠ 会话 `running`**。Review Focus #2：Agent 正在跑时派活必须排队，不能丢、
 *    不能并发第二个 turn —— 而 `followup` 的全部语义就是"排到下一 turn"。所以"正在跑"不是
 *    一条失败分支，本模块**不读**活体状态。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { MAILBOX_LEASE_MS } from '../lib/constants.js'
import {
  DELIVERY_FAILURE,
  DELIVERY_KIND,
  DELIVERY_WARN,
  MESSAGE_SOURCE_KIND,
  deliver,
  deliveryMessage,
  renderControl,
  renderDispatch,
  renderReply,
} from '../lib/delivery.js'
import { openDb } from '../lib/state/db.js'

/** 每个用例一个独立临时目录；全部跑完统一清理。 */
const dirs = []
async function tempDir() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vyra-agent-team-delivery-'))
  dirs.push(dir)
  return dir
}

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

const TEAM = 't_0000babe'
const LEAD = 'a_00000001'
const ALICE = 'a_00000002'
const BOB = 'a_00000003'
const SESSION = 's_alice_0001'

/** 一个可控的假时钟（租约用例要它，不然真等 60 秒）。 */
function fakeClock(start = 1_800_000_000_000) {
  let t = start
  return {
    now: () => t,
    advance(ms) {
      t += ms
      return t
    },
  }
}

/**
 * 一个记录了每一次调用的替身函数。
 * @param {string} label - 断言失败信息里的名字。
 * @param {(args: unknown[]) => void} [behave] - 被调用时干什么（默认什么都不做）。
 */
function spy(label, behave) {
  const record = {
    label,
    calls: [],
    call: (...args) => {
      record.calls.push(args)
      behave?.(args)
    },
    get count() {
      return record.calls.length
    },
  }
  return record
}

/**
 * 假宿主：一个 Agent handle + 一个 sessions 服务。
 *
 * `status` 是活体状态（`running` / `idle`）——它只用来证明"本模块不读它"，
 * 见 Review Focus #2 的用例。
 */
function fakeHost() {
  const followup = spy('followup')
  const steer = spy('steer')
  const flush = spy('flush')
  const prompt = spy('prompt')
  const agent = {
    id: SESSION,
    session: { id: SESSION },
    status: 'idle',
    followup: (...args) => followup.call(...args),
    steer: (...args) => steer.call(...args),
  }
  const rt = {
    sessions: { flush: (...args) => flush.call(...args) },
    // 装配层若有人把 sessionController 也挂上来，本模块**一次都不许**用它
    // （Global Constraints：Agent 间一律 followup/steer，绝不用 prompt）。
    sessionController: { prompt: (...args) => prompt.call(...args) },
  }
  return { agent, rt, followup, steer, flush, prompt }
}

/**
 * 起一个真库 + 一条真派活，返回交付一切所需的东西。
 * @param {{clock?: object, to?: string, extraPayload?: object}} [opts]
 */
async function freshDelegation(opts = {}) {
  const dir = await tempDir()
  const clock = opts.clock ?? fakeClock()
  const db = await openDb(dir, { now: clock.now })
  const workId = await db.createWork({
    teamId: TEAM,
    kind: 'delegation',
    from: LEAD,
    to: opts.to ?? ALICE,
    payload: { goal: '把登录接口改成 POST', workRef: '#W1', ...(opts.extraPayload ?? {}) },
  })
  const host = fakeHost()
  return { dir, db, clock, workId, host }
}

/** inbox 的行（含已投递的），按 id 升序。 */
const rowsOf = (db, workId) => db.__inboxRows(workId)

/** 所有待投递的 inbox 行（只看交付面）。 */
const pendingOf = async (db) => {
  const open = await db.listOpenWorks(TEAM)
  const all = []
  for (const work of open) all.push(...(await db.pendingInbox(work.id)))
  return all
}

// ---------------------------------------------------------------------------
// 渲染（规格 §9.2 的回执文案语气、Review Focus #1 的名字不被截断）
// ---------------------------------------------------------------------------

describe('renderDispatch：消息头把"结束轮次"这个架构事实教给模型', () => {
  test('同时含工作编号与"不要等待或轮询"（规格 §9.2 的文案）', () => {
    const text = renderDispatch({ fromName: 'Lead', toName: 'Alice', workRef: '#W1', goal: '改接口' })
    assert.match(text, /#W1/, '消息头必须带工作编号 —— 模型引用它、父 work 靠它结算')
    assert.match(text, /不要等待或轮询/, '规格 §9.2：ds-bot "do not wait or poll" 的原话必须照抄语气')
    assert.match(text, /#W1[\s\S]*不要等待或轮询/, '两件事在同一段里：编号在前，禁令在后')
    assert.match(text, /改接口$/, '正文是最后一行，且原样保留（不做归一化、不截断）')
  })

  test('"结束轮次"只在确实会回来时出现（有父带、无父不带）', () => {
    const withParent = renderDispatch({ fromName: 'Lead', toName: 'Alice', workRef: '#W1', goal: '改接口' })
    assert.match(withParent, /结束你的轮次/, '有父 → 结果会自动回来，要教它结束轮次')
    assert.match(withParent, /每完成一个子任务/, '并说清"被谁带回来"')

    const top = renderDispatch({ fromName: '用户', toName: 'Alice', goal: '看下这个仓库' })
    assert.match(top, /不要等待或轮询/)
    // 没有父（用户直接派的）：不会有"结果自动回来"，教它结束轮次会把它晾在那里。
    assert.doesNotMatch(top, /结束你的轮次/)
    // 没有工作编号时不能凭空编一个占位符出来。
    assert.doesNotMatch(top, /#\s|#undefined|#null/)
  })

  test('Review Focus #1：名字里的空格 / 中文 / emoji 不被截断，只包裹不归一化', () => {
    const names = ['小 王', '后端 🛠️ 组', 'Alice (backend)', 'A B C']
    for (const name of names) {
      const text = renderDispatch({ fromName: 'Lead', toName: name, workRef: '#W1', goal: '改接口' })
      assert.ok(text.includes(`「${name}」`), `名字必须逐字出现在消息头里（「${name}」），实际：${text.split('\n')[0]}`)
    }
    // 名字的开头那一行不能被空格切走：`小 王` 若被按空格切成 `小`，第一行就只剩 `小`。
    const spaced = renderDispatch({ fromName: 'Lead', toName: '小 王', workRef: '#W1', goal: 'x' })
    assert.match(spaced, /^已把 #W1 派给 「小 王」/)
  })

  test('名字为空 → 抛错，而不是渲染出一个"派给 「」"的消息', () => {
    assert.throws(() => renderDispatch({ fromName: 'Lead', toName: '', goal: 'x' }), /toName/)
    assert.throws(() => renderDispatch({ fromName: '', toName: 'Alice', goal: 'x' }), /fromName/)
  })
})

describe('renderReply / renderControl：各自有可断言的结构标记', () => {
  test('renderReply：第一行标明"这是 #W1 的结果"，正文原样在下面', () => {
    const text = renderReply({ fromName: 'Alice', workRef: '#W1', text: '接口已改完，测试全绿。\n\n改动 3 个文件。' })
    const [header, ...body] = text.split('\n')
    assert.match(header, /^#W1/, '结果消息的第一行以工作编号开头 —— 父会话靠它把结果对回 work')
    assert.match(header, /Alice/, '谁交的货必须写在头上')
    assert.equal(body.join('\n').trimStart(), '接口已改完，测试全绿。\n\n改动 3 个文件。', '正文逐字保留（多段、缩进都不动）')
    assert.doesNotMatch(text, /不要等待或轮询/, '结果回来时不该再教一遍"别等"——它是被回执的那一方')
  })

  test('renderControl：第一行是控制标记，第二行是 what，第三行是 reason', () => {
    const text = renderControl({ what: '工作已被取消', reason: '用户撤回了这个需求' })
    const lines = text.split('\n')
    assert.match(lines[0], /^\[控制\]/, '控制消息必须一眼可辨（与派活、结果分开）')
    assert.equal(lines[1], '工作已被取消')
    assert.match(lines[2], /用户撤回了这个需求/)
    // 没有 reason 时不渲染一行空的"原因："，而是明确说没有原因。
    const bare = renderControl({ what: '工作已被取消' })
    assert.doesNotMatch(bare, /原因：\s*$/m, '没有原因时不能留一行空的"原因："')
    assert.throws(() => renderControl({ what: '' }), /what/)
  })
})

// ---------------------------------------------------------------------------
// 投递：成功路径
// ---------------------------------------------------------------------------

describe('deliver：投递成功的账', () => {
  test('followup 恰好一次；紧接着 flush 一次；inbox 记下 claimed_at 与 delivered_at', async () => {
    const { db, clock, workId, host } = await freshDelegation()
    try {
      const before = clock.now()
      const result = await deliver(host.rt, {
        db,
        workId,
        kind: DELIVERY_KIND.FOLLOWUP,
        text: '去做吧',
        key: 'w_1',
        agent: host.agent,
      })

      assert.equal(result.ok, true, `投递应当成功，实际：${JSON.stringify(result)}`)
      assert.equal(host.followup.count, 1, 'followup 必须被调用恰好一次')
      assert.equal(host.steer.count, 0, 'followup 车道上不许偷偷走 steer')
      assert.equal(host.flush.count, 1, '投递之后必须 flush —— 否则信留在驻留队列里没人开 turn')
      assert.deepEqual(host.flush.calls[0], [host.agent.session], 'flush 的参数是 agent.session')
      assert.equal(host.prompt.count, 0, '绝不用 sessionController.prompt 做 Agent 间投递')

      const [row] = rowsOf(db, workId)
      assert.equal(row.deliveredAt, before, 'markInboxDelivered 写下的就是投递那一刻')
      // 投递成功之后租约要清掉（见 lib/delivery.js 的"投递成功、flush 失败算成功"一节）：
      // 账已终局还挂着租约，只会让对账把一条已投递的行误读成"投递中断"。
      assert.equal(row.claimedAt, null, '投递成立后租约被释放；delivered_at 才是终局的那一列')
      assert.equal(row.ackedAt, null, 'ack 是入模确认（P2），投递层不写它')

      // 投递成功后同一字串再投一次：账上已无信可投，第二次不投。
      const again = await deliver(host.rt, {
        db, workId, kind: DELIVERY_KIND.FOLLOWUP, text: '去做吧', key: 'w_1', agent: host.agent,
      })
      assert.deepEqual(again, { ok: false, reason: DELIVERY_FAILURE.NO_CLAIM, inboxIds: [] })
      assert.equal(host.followup.count, 1, '已投递的信不会被投第二次 —— 宿主不会替我们去重（T-1）')
    } finally {
      db.close()
    }
  })

  test('消息头 + 正文一起进 content；source 带 kind 与这次投递的 key', async () => {
    const { db, workId, host } = await freshDelegation()
    try {
      const result = await deliver(host.rt, {
        db,
        workId,
        kind: DELIVERY_KIND.FOLLOWUP,
        text: '已把 #W1 派给你。\n改接口',
        key: 'w_00000001#1',
        agent: host.agent,
      })
      assert.equal(result.ok, true)

      const [message] = host.followup.calls[0]
      assert.equal(message.role, 'user', '投递进会话的是 user 消息')
      assert.match(message.id, /^[0-9a-f-]{36}$/, '每条消息一个新 id（宿主只在队列内判重；同 id 被取走后会以第二条 user/message 落盘，日志就分不出它们）')
      assert.deepEqual(message.content, [{ type: 'text', text: '已把 #W1 派给你。\n改接口' }], '正文逐字到达')
      assert.equal(message.source.kind, MESSAGE_SOURCE_KIND, 'source.kind 是本插件的标记，供 ack/对账认领')
      assert.equal(message.source.idempotencyKey, 'w_00000001#1#1', 'source 里带 key —— 这是**我们自己的账键**（<调用方 key>#<inboxId>），不是宿主的去重手段')
      assert.equal(message.source.workId, workId, 'source 里带 workId，事件扫描时能直接对回 work')
    } finally {
      db.close()
    }
  })

  test('两条消息有各自的 id（宿主没有跨投递的 id 去重：复用 id 会在日志里落两条同 id 的 user/message）', async () => {
    const { db, workId, host } = await freshDelegation()
    try {
      await deliver(host.rt, { db, workId, kind: DELIVERY_KIND.FOLLOWUP, text: '一', key: 'k1', agent: host.agent })
      await db.appendInbox(workId, 'note', { text: '二' })
      await deliver(host.rt, { db, workId, kind: DELIVERY_KIND.FOLLOWUP, text: '二', key: 'k2', agent: host.agent })

      const ids = host.followup.calls.map(([message]) => message.id)
      assert.equal(ids.length, 2)
      assert.notEqual(ids[0], ids[1])
    } finally {
      db.close()
    }
  })

  test('steer 走 agent.steer，不走 followup（两条车道不混）', async () => {
    const { db, workId, host } = await freshDelegation()
    try {
      const result = await deliver(host.rt, {
        db,
        workId,
        kind: DELIVERY_KIND.STEER,
        text: '[控制] 停一下\n改方向',
        key: 'ctl_1',
        agent: host.agent,
      })
      assert.equal(result.ok, true)
      assert.equal(host.steer.count, 1, 'steer 车道必须走 steer')
      assert.equal(host.followup.count, 0, 'steer 车道不许走 followup')
      assert.equal((rowsOf(db, workId)[0]).deliveredAt !== null, true, 'steer 成功同样记账')
    } finally {
      db.close()
    }
  })

  test('未知 kind 被拒绝，且**不碰 inbox**（不领、不投）', async () => {
    const { db, workId, host } = await freshDelegation()
    try {
      const result = await deliver(host.rt, { db, workId, kind: 'broadcast', text: 'x', key: 'k', agent: host.agent })
      assert.equal(result.ok, false)
      assert.equal(result.reason, DELIVERY_FAILURE.BAD_INPUT)
      assert.deepEqual(result.inboxIds, [], '被拒的请求没有影响任何一行')
      assert.equal(host.followup.count + host.steer.count, 0)
      const [row] = rowsOf(db, workId)
      assert.equal(row.claimedAt, null, '被拒绝的请求不能顺手留下租约 —— 那会让信在 60 秒内投不出去')
    } finally {
      db.close()
    }
  })
})

// ---------------------------------------------------------------------------
// 实参个数：T-1 的结论落地
// ---------------------------------------------------------------------------

describe('deliver 只传一个实参给 followup / steer（T-1 的结论）', () => {
  test('mock.calls[0].length === 1 —— 宿主丢弃第二实参，传了只会让代码看起来比实际能做到的多', async () => {
    for (const kind of [DELIVERY_KIND.FOLLOWUP, DELIVERY_KIND.STEER]) {
      const { db, workId, host } = await freshDelegation()
      try {
        await deliver(host.rt, { db, workId, kind, text: 'x', key: 'k', agent: host.agent })
        const target = kind === DELIVERY_KIND.STEER ? host.steer : host.followup
        assert.equal(target.count, 1)
        assert.equal(target.calls[0].length, 1, `${kind} 的实参个数必须是 1（T-1：第二实参被 dsh-agent-loop 丢掉）`)
      } finally {
        db.close()
      }
    }
  })

  test('建厂函数把 options 收成单参：spy 收到的是对象，不是"对象 + options"', async () => {
    // 就算将来宿主真的加了 options，这里也只能在**本模块内部**加，而不能
    // 悄悄变成两个实参把旧宿主的行为改掉。这条用例钉的是"调用形状"。
    const { db, workId, host } = await freshDelegation()
    try {
      await deliver(host.rt, { db, workId, kind: DELIVERY_KIND.FOLLOWUP, text: 'x', key: 'k', agent: host.agent })
      const [message] = host.followup.calls[0]
      assert.equal(typeof message, 'object')
      assert.equal(host.followup.calls[0][1], undefined, '第二个位置不能有东西')
    } finally {
      db.close()
    }
  })
})

// ---------------------------------------------------------------------------
// Review Focus #2：Agent 正在跑时派活
// ---------------------------------------------------------------------------

describe('Review Focus #2：Agent 正在跑时派活 = 排队（不丢、不并发、不报错）', () => {
  test('status 是 running 时仍走 followup，且成功返回', async () => {
    const { db, workId, host } = await freshDelegation()
    try {
      host.agent.status = 'running'

      const result = await deliver(host.rt, {
        db,
        workId,
        kind: DELIVERY_KIND.FOLLOWUP,
        text: '在你现在这轮之后接着做',
        key: 'w_1',
        agent: host.agent,
      })

      assert.equal(result.ok, true, '正在跑不是失败分支：followup 的语义就是"排到下一 turn"')
      assert.equal(host.followup.count, 1, '必须真的排进队里 —— 丢掉是最坏的结果')
      assert.equal(host.steer.count, 0, '也不许自作主张改成 steer：那会插进正在跑的那一轮')
      assert.notEqual((rowsOf(db, workId)[0]).deliveredAt, null, '排进队了就是投递成功，账要记')
    } finally {
      db.close()
    }
  })

  test('本模块不读活体状态：agent 上没有 status 字段时，行为一模一样', async () => {
    const { db, workId, host } = await freshDelegation()
    try {
      delete host.agent.status
      const result = await deliver(host.rt, { db, workId, kind: DELIVERY_KIND.FOLLOWUP, text: 'x', key: 'k', agent: host.agent })
      assert.equal(result.ok, true, '有没有 status 字段不影响投递 —— 不读它就无所谓它在不在')
      assert.equal(host.followup.count, 1)
    } finally {
      db.close()
    }
  })

  test('在跑的成员收到两条：一条进队、一条追加的信随后投递（审阅 Focus #2：「不能丢」）', async () => {
    const { db, workId, host } = await freshDelegation()
    try {
      host.agent.status = 'running'
      await deliver(host.rt, { db, workId, kind: DELIVERY_KIND.FOLLOWUP, text: '第一条', key: 'k1', agent: host.agent })
      await db.appendInbox(workId, 'note', { text: '第二条' })
      const second = await deliver(host.rt, { db, workId, kind: DELIVERY_KIND.FOLLOWUP, text: '第二条', key: 'k2', agent: host.agent })

      assert.equal(second.ok, true)
      assert.deepEqual(
        host.followup.calls.map(([message]) => message.content[0].text),
        ['第一条', '第二条'],
        '两条都进了队列，顺序与账上一致',
      )
    } finally {
      db.close()
    }
  })
})

// ---------------------------------------------------------------------------
// 失败路径：失败时不丢信
// ---------------------------------------------------------------------------

describe('deliver：投递抛错 → 信回到可投递状态，且用判别式结果说话', () => {
  test('followup 抛错 → { ok:false, reason:"followup-failed" }，不抛；claimed_at 清空、delivered_at 空', async () => {
    const { db, clock, workId, host } = await freshDelegation()
    try {
      host.agent.followup = () => {
        throw new Error('会话不可达')
      }

      const result = await deliver(host.rt, { db, workId, kind: DELIVERY_KIND.FOLLOWUP, text: 'x', key: 'k', agent: host.agent })

      assert.equal(result.ok, false, '失败必须以判别式对象表达，不抛异常（Task 10/11 的教训）')
      assert.equal(result.reason, DELIVERY_FAILURE.FOLLOWUP_FAILED)
      assert.match(result.detail, /会话不可达/, '原始错误要带出来，否则用户看不出该修什么')
      assert.deepEqual(result.inboxIds.length, 1, '结果里要能看出这次失败影响的是哪一行')

      const [row] = rowsOf(db, workId)
      assert.equal(row.claimedAt, null, '失败必须 releaseInbox：claimed_at 清空')
      assert.equal(row.deliveredAt, null, '没投出去就不能记 delivered_at —— 记了就是永久丢信')

      // 信现在立刻可重投（不用等 60 秒租约）。
      const pending = await db.pendingInbox(workId)
      assert.equal(pending.length, 1, 'release 之后下一轮必须立刻能重投')

      // 宿主恢复之后，同一封信投得出去 —— 这就是"不丢信"。
      const followup = spy('followup')
      host.agent.followup = (...args) => followup.call(...args)
      const retried = await deliver(host.rt, { db, workId, kind: DELIVERY_KIND.FOLLOWUP, text: 'x', key: 'k', agent: host.agent })
      assert.equal(retried.ok, true)
      assert.equal(followup.count, 1)
      assert.equal((rowsOf(db, workId)[0]).deliveredAt, clock.now())
    } finally {
      db.close()
    }
  })

  test('steer 抛错同样 release，且原因码是 steer-failed（不是 followup-failed）', async () => {
    const { db, workId, host } = await freshDelegation()
    try {
      host.agent.steer = () => {
        throw new Error('插入失败')
      }
      const result = await deliver(host.rt, { db, workId, kind: DELIVERY_KIND.STEER, text: 'x', key: 'k', agent: host.agent })
      assert.equal(result.ok, false)
      assert.equal(result.reason, DELIVERY_FAILURE.STEER_FAILED, '两条车道的原因码分开：调度器据此决定要不要换车道重试')
      const [row] = rowsOf(db, workId)
      assert.equal(row.claimedAt, null)
      assert.equal(row.deliveredAt, null)
    } finally {
      db.close()
    }
  })

  test('宿主不支持这个方法（没有 followup）→ unsupported，同样不丢信', async () => {
    const { db, workId, host } = await freshDelegation()
    try {
      host.agent.followup = undefined
      const result = await deliver(host.rt, { db, workId, kind: DELIVERY_KIND.FOLLOWUP, text: 'x', key: 'k', agent: host.agent })
      assert.equal(result.ok, false)
      assert.equal(result.reason, DELIVERY_FAILURE.UNSUPPORTED)
      const [row] = rowsOf(db, workId)
      assert.equal(row.claimedAt, null, '连"领了却投不出去"都不许留下痕迹')
      assert.equal(row.deliveredAt, null)
    } finally {
      db.close()
    }
  })

  test('markInboxDelivered 写盘失败 → 也 release（宁可能重复一次，不可悄悄丢一次）', async () => {
    const { db, workId, host } = await freshDelegation()
    const realMark = db.markInboxDelivered
    try {
      db.markInboxDelivered = async () => {
        throw new Error('database is locked')
      }
      const result = await deliver(host.rt, { db, workId, kind: DELIVERY_KIND.FOLLOWUP, text: 'x', key: 'k', agent: host.agent })
      assert.equal(result.ok, false)
      assert.equal(result.reason, DELIVERY_FAILURE.RECORD_FAILED)
      assert.match(result.detail, /database is locked/)
      assert.equal(host.followup.count, 1, '宿主已接受这次投递（followup 返回），所以 detail 必须说清楚 —— 这条路径上**再投一次就是说两遍**')
    } finally {
      db.markInboxDelivered = realMark
    }
    db.close()
  })
})

// ---------------------------------------------------------------------------
// flush 失败：显式裁定
// ---------------------------------------------------------------------------

describe('deliver：flush 失败算成功（宿主已接受），失败进 warnings', () => {
  test('flush 抛错 → ok:true + warnings 里有 flush-failed；delivered_at 仍然被记；租约被释放', async () => {
    const { db, clock, workId, host } = await freshDelegation()
    try {
      host.rt.sessions.flush = () => {
        throw new Error('flush 超时')
      }

      const result = await deliver(host.rt, { db, workId, kind: DELIVERY_KIND.FOLLOWUP, text: 'x', key: 'k', agent: host.agent })

      assert.equal(result.ok, true, '宿主已接受（followup 返回；注意"接受"不等于"已落日志"，见模块注释）—— 判失败会触发重投 = **说两遍**')
      assert.deepEqual(result.warnings, [DELIVERY_WARN.FLUSH_FAILED])
      assert.match(result.flushError, /flush 超时/, '失败原因要能看见，不能只有一个码')
      assert.equal(result.deliveredAt, clock.now())

      const [row] = rowsOf(db, workId)
      assert.notEqual(row.deliveredAt, null, '投递已成立（宿主已接受），账要记 —— 不记就会在 60 秒后被重投一次')
      assert.equal(row.claimedAt, null, '租约不该继续挂着（挂了也不会重投，但会让对账误以为"投递中断"）')
      assert.deepEqual(await db.pendingInbox(workId), [], '不会有第二次投递')
    } finally {
      db.close()
    }
  })

  test('flush 抛错后不重试：flush 是保久屏障不是唤醒，重试只会把它和投递耦合死', async () => {
    const { db, workId, host } = await freshDelegation()
    try {
      let attempts = 0
      host.rt.sessions.flush = () => {
        attempts += 1
        throw new Error('又失败了')
      }
      await deliver(host.rt, { db, workId, kind: DELIVERY_KIND.FOLLOWUP, text: 'x', key: 'k', agent: host.agent })
      assert.equal(attempts, 1, '一次投递只 flush 一次：反复 flush 会把"投递"和"保久"耦合死')
      // 没接 sessions 服务时同样是警告：本模块只**报告**，不猜宿主会自己 flush。
      assert.equal(host.followup.count, 1)
    } finally {
      db.close()
    }
  })

  test('宿主没有 sessions 服务 → sessions-missing 警告，仍然算成功', async () => {
    const { db, workId, host } = await freshDelegation()
    try {
      delete host.rt.sessions
      const result = await deliver(host.rt, { db, workId, kind: DELIVERY_KIND.FOLLOWUP, text: 'x', key: 'k', agent: host.agent })
      assert.equal(result.ok, true)
      assert.deepEqual(result.warnings, [DELIVERY_WARN.SESSIONS_MISSING])
      assert.notEqual((rowsOf(db, workId)[0]).deliveredAt, null)
    } finally {
      db.close()
    }
  })
})

// ---------------------------------------------------------------------------
// no-claim：没有可投的信 / 已被别人租走
// ---------------------------------------------------------------------------

describe('deliver：拿不到 claim 就不投（一条半条都不投）', () => {
  test('全部已投递 → no-claim，宿主一次都不被调用', async () => {
    const { db, workId, host } = await freshDelegation()
    try {
      await deliver(host.rt, { db, workId, kind: DELIVERY_KIND.FOLLOWUP, text: 'x', key: 'k', agent: host.agent })
      const result = await deliver(host.rt, { db, workId, kind: DELIVERY_KIND.FOLLOWUP, text: 'x', key: 'k', agent: host.agent })
      assert.deepEqual(result, { ok: false, reason: DELIVERY_FAILURE.NO_CLAIM, inboxIds: [] })
      assert.equal(host.followup.count, 1, '第二次不能多投一条')
    } finally {
      db.close()
    }
  })

  test('写错的 workId（账上根本没有）→ no-claim，不抛', async () => {
    const { db, host } = await freshDelegation()
    try {
      const result = await deliver(host.rt, { db, workId: 'w_deadbeef', kind: DELIVERY_KIND.FOLLOWUP, text: 'x', key: 'k', agent: host.agent })
      assert.equal(result.ok, false)
      assert.equal(result.reason, DELIVERY_FAILURE.NO_CLAIM)
      assert.equal(host.followup.count, 0)
    } finally {
      db.close()
    }
  })

  test('同一封信被另一个投递者租走 → no-claim；租约过期后又能投（且只剩一次投递）', async () => {
    const clock = fakeClock()
    const { db, workId, host } = await freshDelegation({ clock })
    try {
      // 模拟另一个投递者：它领了这行（租约在它手上），但进程还没投就挂了 / 还在路上。
      const [row] = await db.pendingInbox(workId)
      await db.claimInbox([row.id])

      const blocked = await deliver(host.rt, { db, workId, kind: DELIVERY_KIND.FOLLOWUP, text: 'x', key: 'k', agent: host.agent })
      assert.deepEqual(blocked, { ok: false, reason: DELIVERY_FAILURE.NO_CLAIM, inboxIds: [] })
      assert.equal(host.followup.count, 0, '租约在别人手上时一条都不许投 —— 那正是重复投递的来源')

      clock.advance(MAILBOX_LEASE_MS + 1)
      const later = await deliver(host.rt, { db, workId, kind: DELIVERY_KIND.FOLLOWUP, text: 'x', key: 'k', agent: host.agent })
      assert.equal(later.ok, true, '租约到期后接着投：崩溃不丢信')
      assert.equal(host.followup.count, 1)
      assert.equal((rowsOf(db, workId)[0]).deliveredAt, clock.now())
    } finally {
      db.close()
    }
  })

  test('多条待投递的信时只投最早那一条（一封一投，账才追得下去）', async () => {
    const { db, workId, host } = await freshDelegation()
    try {
      await db.appendInbox(workId, 'note', { text: '第二封' })
      const result = await deliver(host.rt, { db, workId, kind: DELIVERY_KIND.FOLLOWUP, text: '第一封', key: 'k1', agent: host.agent })
      assert.equal(result.ok, true)
      assert.deepEqual(result.inboxIds, [rowsOf(db, workId)[0].id], '只领最早那一行')
      assert.equal((await db.pendingInbox(workId)).length, 1, '第二封仍然待投（下一个循环/下一个 status 边）')
      assert.equal(host.followup.count, 1)
    } finally {
      db.close()
    }
  })
})

// ---------------------------------------------------------------------------
// 绝不调用 sessionController.prompt
// ---------------------------------------------------------------------------

describe('绝不调用 sessionController.prompt', () => {
  test('成功、失败、no-claim 三条路径上 prompt 的调用次数都是 0', async () => {
    const { db, workId, host } = await freshDelegation()
    try {
      const ok = await deliver(host.rt, { db, workId, kind: DELIVERY_KIND.FOLLOWUP, text: 'x', key: 'k', agent: host.agent })
      assert.equal(ok.ok, true)

      await db.appendInbox(workId, 'note', { text: '第二封' })
      host.agent.followup = () => {
        throw new Error('炸')
      }
      const failed = await deliver(host.rt, { db, workId, kind: DELIVERY_KIND.FOLLOWUP, text: 'x', key: 'k', agent: host.agent })
      assert.equal(failed.ok, false)

      const none = await deliver(host.rt, { db, workId: 'w_nothing', kind: DELIVERY_KIND.FOLLOWUP, text: 'x', key: 'k', agent: host.agent })
      assert.equal(none.ok, false)

      assert.equal(host.prompt.count, 0, 'Agent 间投递一次都不许走 sessionController.prompt（Global Constraints）')
    } finally {
      db.close()
    }
  })

  test('rt 上根本没有 sessionController 时也照常工作（不依赖它）', async () => {
    const { db, workId, host } = await freshDelegation()
    try {
      delete host.rt.sessionController
      const result = await deliver(host.rt, { db, workId, kind: DELIVERY_KIND.FOLLOWUP, text: 'x', key: 'k', agent: host.agent })
      assert.equal(result.ok, true)
    } finally {
      db.close()
    }
  })
})

// ---------------------------------------------------------------------------
// 幂等：降级分支的账
// ---------------------------------------------------------------------------

describe('幂等降级：宿主不去重，所以账必须是唯一的判据', () => {
  test('同一个 key 连投两次（中间补了一封信）：第二次用的是新的一次性 key，不冒充幂等', async () => {
    const { db, workId, host } = await freshDelegation()
    try {
      await deliver(host.rt, { db, workId, kind: DELIVERY_KIND.FOLLOWUP, text: '一', key: 'w_1', agent: host.agent })
      await db.appendInbox(workId, 'note', { text: '二' })
      const second = await deliver(host.rt, { db, workId, kind: DELIVERY_KIND.FOLLOWUP, text: '二', key: 'w_1', agent: host.agent })

      assert.equal(second.ok, true)
      assert.equal(second.key, `${'w_1'}#${rowsOf(db, workId)[1].id}`, '每次投递的 key 都唯一：同 key 连投两次宿主会投两条（T-1）')
      assert.notEqual(host.followup.calls[0][0].source.idempotencyKey, host.followup.calls[1][0].source.idempotencyKey)
    } finally {
      db.close()
    }
  })

  test('空 key 被拒：没有账键的投递没法事后对账', async () => {
    const { db, workId, host } = await freshDelegation()
    try {
      for (const key of ['', null, undefined, 42]) {
        const result = await deliver(host.rt, { db, workId, kind: DELIVERY_KIND.FOLLOWUP, text: 'x', key, agent: host.agent })
        assert.equal(result.ok, false, `key=${JSON.stringify(key)} 应当被拒`)
        assert.equal(result.reason, DELIVERY_FAILURE.BAD_INPUT)
      }
      assert.equal(host.followup.count, 0)
      assert.equal((rowsOf(db, workId)[0]).claimedAt, null, '被拒的调用不能留下租约')
    } finally {
      db.close()
    }
  })
})

test('★ 派活消息里必须带"回答要发到群里"的说明（否则模型的话用户看不见）', () => {
  const text = renderDispatch({ fromName: 'Lead', toName: 'Alice', workRef: '#W1', goal: '改接口' })
  assert.match(text, /team_post/u)
  assert.match(text, /用户只能看到你发到群里的消息/u)
  // 原有结构不变：工作编号、禁令、正文仍各在其位。
  assert.match(text, /#W1[\s\S]*team_post[\s\S]*不要等待或轮询[\s\S]*改接口$/u)
})

// ---------------------------------------------------------------------------
// 2026-12-04：主对话在宿主会话里要显示成「用户说的」
// ---------------------------------------------------------------------------

test('★ deliveryMessage：`sourceKind: "user"` → source.kind 是 user（宿主的会话界面只认它）', () => {
  const user = deliveryMessage({ text: '你好', key: 'k#1', workId: 'w_1', kind: 'followup', sourceKind: 'user' })
  assert.equal(user.source.kind, 'user')
  assert.equal(user.source.idempotencyKey, 'k#1')

  // 派活（Lead → 成员）仍是插件自己的来源标记：那是团队内部转述，不是用户本人。
  const relay = deliveryMessage({ text: '干活', key: 'k#2', workId: 'w_2', kind: 'followup' })
  assert.equal(relay.source.kind, 'agent-team')
  assert.equal(deliveryMessage({ text: 'x', key: 'k#3', workId: 'w_3', kind: 'followup', sourceKind: '' }).source.kind, 'agent-team')
})

// ---------------------------------------------------------------------------
// 2026-12-05：Agent 发来的消息/任务也要在会话里看得见（宿主只认 `form: 'relay'`）
// ---------------------------------------------------------------------------

test('★ deliveryMessage：Agent 之间的派活带 form="relay" 与 senderSessionId', () => {
  const row = deliveryMessage({
    text: '把接口改完',
    key: 'k#1',
    workId: 'w_1',
    kind: 'followup',
    fromName: 'Lead',
    sourceForm: 'relay',
    senderSessionId: 'session-lead',
  })
  assert.equal(row.source.form, 'relay', '★ 宿主 RelayBody 只认这个字段')
  assert.equal(row.source.senderSessionId, 'session-lead', '界面靠它显示「来自 <会话>」')
  // 未知 kind 且没有 form 的，界面会折成不展开的 context —— 用户就看不见这条派活。
  const bare = deliveryMessage({ text: 'x', key: 'k#2', workId: 'w_2', kind: 'followup' })
  assert.equal('form' in bare.source, false)
  assert.equal('senderSessionId' in bare.source, false)
})
