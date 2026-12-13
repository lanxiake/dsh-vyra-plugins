/**
 * `team_update` 的 schema 必须能把「至少给 status 或 note」**约束到生成端**。
 *
 * ## 这条用例的由来（2026-12-09 真机）
 *
 * 上一版用的是标准 JSON Schema 写法：
 *
 *     anyOf: [ { required: ['status'] }, { required: ['note'] } ]
 *     required: ['task_id']
 *
 * 注释当时断言「这是标准写法，且各家解码器都支持」—— **那句话是错的**。
 * 真机日志逐字回显了模型发出的参数：
 *
 *     team_update 拒绝（缺 status/note）task_id=k_ae6aa466
 *       参数={"task_id":"k_ae6aa466"} 连续第 1 次
 *
 * 所以不是"钩子把字段丢了"，是约束解码**根本没把这层 anyOf 当成约束**，
 * 模型稳定地只生成 `task_id`。连发 4 次后熔断，成员 a_f37a89c1 被标 blocked
 * （reason=tool-loop），Lead 在群里报「team_update 连续报参数不合格」——
 * 用户看到的是"团队卡住了"。
 *
 * ## 所以这里钉住两件事
 *
 * 1. schema 里**不许再出现 `anyOf`/`oneOf`** 作为"至少给一个"的表达；
 * 2. `status` 必须是**硬必填**，且 enum 里有 `'note'` 这个哨兵值兜住
 *    "只追加证据、不改状态"的场景。
 *
 * 这是"约束解码只信 required/enum"这条经验的落地检查。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const SRC = readFileSync(new URL('../lib/tools/member.js', import.meta.url), 'utf8')

/**
 * 取出 `team_update` 这个工具的 `parameters` 块（到下一条 `name:` 或块结束）。
 *
 * 直接搜 `name: 'team_update'` 再往后切，比解析整份文件稳，失败信息也直指位置。
 */
function teamUpdateParameters() {
  const at = SRC.indexOf("name: 'team_update'")
  assert.ok(at > 0, 'member.js 里应当有 team_update 的注册')
  const rest = SRC.slice(at)
  const next = rest.indexOf("name: 'team_", 10)
  const block = next === -1 ? rest.slice(0, 6000) : rest.slice(0, Math.min(next, 6000))
  assert.ok(block.includes('parameters'), 'team_update 应当有 parameters')
  return block
}

const BLOCK = teamUpdateParameters()

/** comments 抹掉，只看真实声明。 */
const CODE = BLOCK
  .replace(/\/\*[\s\S]*?\*\//gu, '')
  .replace(/(^|[^:])\/\/.*$/gmu, '$1')

test('★ team_update 不再用 anyOf/oneOf 表达"至少给一个"（约束解码不认）', () => {
  assert.doesNotMatch(CODE, /\banyOf\s*:/u,
    '★ anyOf 在约束解码下不会被当成约束 —— 真机上模型照样只生成 task_id。'
    + '改成硬必填的 required 表达。')
  assert.doesNotMatch(CODE, /\boneOf\s*:/u, '同理：oneOf 也不可靠')
})

test('★ status 是硬必填（模型没有"省略"的空间）', () => {
  const required = /required\s*:\s*\[([^\]]*)\]/u.exec(CODE)
  assert.ok(required !== null, 'team_update 应当声明 required')
  const fields = required[1].split(',').map((s) => s.trim().replace(/^['"]|['"]$/gu, '')).filter(Boolean)
  assert.ok(fields.includes('task_id'), 'task_id 必填')
  assert.ok(fields.includes('status'),
    `★ status 必须必填（当前 required = [${fields.join(', ')}]）。`
    + '否则模型会收敛到最短合法参数 {"task_id":"k_xxx"}，然后被本地拒绝 + 熔断。')
})

test('status 的 enum 里有 note 哨兵值（只追加证据的合法路径）', () => {
  const enumRule = /status\s*:\s*\{[^}]*enum\s*:\s*\[([^\]]*)\]/u.exec(CODE)
  assert.ok(enumRule !== null, 'status 应当有 enum')
  const values = enumRule[1].split(',').map((s) => s.trim().replace(/^['"]|['"]$/gu, ''))
  assert.ok(values.includes('note'),
    `★ enum 里要有 'note' 哨兵值（当前 [${values.join(', ')}]）。`
    + 'status 变成必填之后，"只追加证据"需要一条合法路径。')
  // 真状态一个都不能少
  for (const real of ['claimed', 'in_progress', 'completed', 'failed', 'cancelled']) {
    assert.ok(values.includes(real), `enum 里应当仍有 ${real}`)
  }
})

test("handler 认得哨兵值：note 会被抹成「没给 status」，不进状态机", () => {
  // 这是哨兵值能工作的前提 —— 否则 'note' 会被 transitionError 判成非法迁移。
  assert.match(SRC, /rawStatus === 'note' \? '' : rawStatus/u,
    "★ handler 必须把 status==='note' 归一成空串，否则它会走进状态机被判非法")
  assert.match(SRC, /const rawStatus = typeof args\?\.status === 'string' \? args\.status : ''/u,
    '应当先取 rawStatus 再归一')
})

/**
 * ★ 2026-12-10 真机第二次根因：`attempt_id` 不在 `required` 里。
 *
 * 上面那个 `status` 的用例把机制写透了 —— 约束解码收敛到"满足 schema 的最短输出"，
 * 只有 `required` 里的字段才不会被省掉。`status` 修好之后，模型稳定生成的是：
 *
 *     {"task_id":"k_...","status":"completed"}      ← attempt_id 整个没有
 *
 * 于是它在"缺 attempt_id"上打转：文案越清楚（令牌值、照抄样例都写进去了），
 * 它越明白缺一个字段，但**输出通道里那个字段根本不存在**。
 * 真机上成员在 summary 里写："我的工具参数里没有 attempt_id 这个字段可填"。
 *
 * 所以 `attempt_id` 也必须是硬必填。空串是合法值，留给终态后纯追加证据那条路。
 */
test('★ attempt_id 也是硬必填（否则模型永远生成不出这个字段）', () => {
  const required = /required\s*:\s*\[([^\]]*)\]/u.exec(CODE)
  assert.ok(required !== null, 'team_update 应当声明 required')
  const fields = required[1].split(',').map((s) => s.trim().replace(/^['"]|['"]$/gu, '')).filter(Boolean)
  assert.ok(fields.includes('attempt_id'),
    `★ attempt_id 必须进 required（当前 [${fields.join(', ')}]）。`
    + '否则约束解码会收敛到不含它的最短输出，模型无论多努力都填不出令牌。')
})

test('★ 纯追加证据 + 空令牌放行，但带错误令牌仍然拒绝（安全边界不能一起放宽）', () => {
  /**
   * 空 = "我这条会话拿不到令牌"（终态结算后令牌被清空）—— 这是模块注释承诺过的
   * "终态任务补得进去"。方向安全（不改状态），放行。
   *
   * 错 = "我给了一个不属于这一代的令牌"—— 这不是缺信息，是主张错误，
   * 可能是别的任务/别人那一代的令牌。放行等于让 stale 的调用往这条记录里写东西
   * （tools-member.test.mjs 有专门的用例钉它）。
   */
  assert.match(SRC, /attemptId === ''/u, '要有"空令牌"这条分支')
  assert.match(SRC, /appendWithNoToken/u, '纯追加 + 空令牌 要单独成一个判据名，别揉进 known')
  assert.match(SRC, /const stillKnown = nextStatus === null/u,
    '锁内重判要按 nextStatus 分流，与锁外同源')
})
