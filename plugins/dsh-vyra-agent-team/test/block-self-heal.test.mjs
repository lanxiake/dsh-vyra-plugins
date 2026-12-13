/**
 * `blocked` 的自锁必须能解开。
 *
 * ## 2026-12-10 真机事故
 *
 * 昨天一次 `team_update` 熔断（`tool-loop-breaker`）把 Lead 标成：
 *
 *     blocked: { reason: 'tool-loop', by: 'tool-loop-breaker', at: … }
 *
 * 而调度器 `claimTicket()` 的第一道闸就是"`blocked` 一律不派活"。
 * 自动解除（`shouldClearBlock`）却要求"这个成员**又健康地跑完一轮**"：
 *
 *     blocked → 不派活 → 跑不了一轮 → 解除条件永不满足 → 永久 blocked
 *
 * **这是一个自锁。** 真机后果：用户 `@Lead 你好`，界面显示「排队中…已等待 24249 秒」，
 * 团队永远不回应。而那个引发熔断的 `team_update` 契约问题当天就修掉了（0.2.3），
 * 这个标记却还在，等于修复根本发不出去。
 *
 * ## 修法与边界
 *
 * 只解 `by === 'tool-loop-breaker'` 这一类：它是"这一次调用卡住了"，用户再发话
 * 本身就是"再试一次"的意图。`NEEDS_USER` 那类（没配 key / 余额不足 / 模型不可用）
 * **仍然拦住** —— 那些必须用户真去设置里改，自动放行只会再失败一次、白烧额度。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const SRC = readFileSync(new URL('../lib/group.js', import.meta.url), 'utf8')

/** 去掉注释，只看真实代码。 */
const CODE = SRC
  .replace(/\/\*[\s\S]*?\*\//gu, '')
  .replace(/(^|[^:])\/\/.*$/gmu, '$1')

test("★ 派活前会解开 tool-loop-breaker 留下的 blocked（否则是永久自锁）", () => {
  // 判据必须是**按 by 字段区分**，不能一律清掉。
  assert.match(CODE, /blockedNow\.by === 'tool-loop-breaker'/u,
    '★ 自愈判据要认 by === tool-loop-breaker：这是工具契约问题，不是用户配置问题')

  // 清标记本身
  assert.match(CODE, /delete next\.blocked/u, '要真的删掉 blocked 字段')

  // 必须留日志：事后要能回答"它为什么又动了"
  assert.match(CODE, /'block\.cleared-by-message'/u,
    '清掉时要写一条事件，否则事后无法解释它为什么又开始接活')
})

test('★ 只解 tool-loop，不碰 NEEDS_USER 那类（凭据/余额/模型）', () => {
  /**
   * 这是关键的边界：如果一律清掉，一个"没配 key"的成员会被反复叫醒、反复失败，
   * 每次都烧一次额度，用户看到的是"它在转但永远不成"，比 blocked 更糟。
   */
  const at = CODE.indexOf("blockedNow.by === 'tool-loop-breaker'")
  assert.ok(at > 0)
  // 该分支之后的一小段里去数：应该有 `delete next.blocked`，且**不该**出现无条件清空
  const near = CODE.slice(at, at + 700)
  assert.match(near, /delete next\.blocked/u)
  // 反向断言：没有"只要 blocked 就清"的写法
  assert.doesNotMatch(near, /if \(blockedNow !== null\) \{\s*const next/u,
    '★ 不能只判"有 blocked 就清" —— 那样 NEEDS_USER 也会被自动放行')
})

test('自愈发生在派活事务里（与建 work 同一把锁，不会漏一粒）', () => {
  /**
   * 放在 `dispatchTo` 的 `mutateTeam` 闭包里：清标记与建 work 同一次落盘。
   * 若放在锁外，可能出现"清了标记但 work 没建"或反之，留下新的不一致。
   */
  const at = CODE.indexOf('async function dispatchTo')
  assert.ok(at > 0, '应当能找到 dispatchTo')
  const body = CODE.slice(at, at + 6000)
  assert.match(body, /blockedNow\.by === 'tool-loop-breaker'/u,
    '自愈逻辑必须在 dispatchTo 内（与建 work 同一事务）')
})

/**
 * ★ 2026-12-10 真机第二次撞上同一个自锁 —— 这次在**派活路径**上。
 *
 * `group.js` 那条自愈只覆盖 `send-user-message`。面板「建任务」走的是
 * `opCreateTask → attachWork → 调度器 kick`，**完全绕开它**。于是：
 *
 *     blocked → claimTicket 拒绝 → 不派活 → 跑不了一轮 → 永久 blocked
 *
 * 真机症状：审核并发跑完三条任务后熔断成 blocked，此后 panel 派的活全停在 pending，
 * 日志只有 `dispatch.refused reason=blocked` —— 看起来就是"排队任务永不消化"。
 */
const ROUTES = readFileSync(new URL('../lib/web-routes.js', import.meta.url), 'utf8')
const ROUTES_CODE = ROUTES
  .replace(/\/\*[\s\S]*?\*\//gu, '')
  .replace(/(^|[^:])\/\/.*$/gmu, '$1')

test('★ 派活的写 outgoing 事务里也要解 tool-loop-breaker（覆盖 create-task 路径）', () => {
  const at = ROUTES_CODE.indexOf('async function attachWork')
  assert.ok(at > 0, '应当能找到 attachWork')
  const body = ROUTES_CODE.slice(at, at + 4000)
  assert.match(body, /blockedNow\.by === 'tool-loop-breaker'/u,
    '★ attachWork 的 mutateOf 闭包里要解 tool-loop-breaker：面板派活绕开了 group.js 的自愈')
  assert.match(body, /delete next\.blocked/u, '要真的删掉 blocked 字段')
  assert.match(body, /'block\.cleared-by-task'/u,
    '留一条独立事件名，事后能区分"因消息解开"与"因派活解开"')
})

test('★ 派活自愈与 group.js 的自愈是同一判据（只解 tool-loop，不碰 NEEDS_USER）', () => {
  const at = ROUTES_CODE.indexOf('async function attachWork')
  const body = ROUTES_CODE.slice(at, at + 4000)
  assert.doesNotMatch(body, /if \(blockedNow !== null\) \{\s*const next/u,
    '★ 不能只判"有 blocked 就清" —— NEEDS_USER 会被自动放行，然后反复失败烧额度')
})

test('★ 派活自愈不引入第二把锁（早期两次修法都因嵌套 mutateTeam 死锁）', () => {
  const at = ROUTES_CODE.indexOf('async function attachWork')
  const body = ROUTES_CODE.slice(at, at + 4000)
  const opens = body.match(/mutateOf\(/gu) ?? []
  assert.equal(opens.length, 1,
    '★ attachWork 里只能有一次 mutateOf：自愈必须写在它的闭包内，另开一层会死锁')
})
