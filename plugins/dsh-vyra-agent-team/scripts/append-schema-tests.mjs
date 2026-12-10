// 一次性：把两条新用例追加到 member-tool-schema.test.mjs 末尾。
import { readFileSync, writeFileSync } from 'node:fs'

const file = new URL('../test/member-tool-schema.test.mjs', import.meta.url)
let text = readFileSync(file, 'utf8')

const addition = `

/**
 * ★ 2026-12-10 真机第二次根因：\`attempt_id\` 不在 \`required\` 里。
 *
 * 上面那个 \`status\` 的用例把机制写透了 —— 约束解码收敛到"满足 schema 的最短输出"，
 * 只有 \`required\` 里的字段才不会被省掉。\`status\` 修好之后，模型稳定生成的是：
 *
 *     {"task_id":"k_...","status":"completed"}      ← attempt_id 整个没有
 *
 * 于是它在"缺 attempt_id"上打转：文案越清楚（令牌值、照抄样例都写进去了），
 * 它越明白缺一个字段，但**输出通道里那个字段根本不存在**。
 * 真机上成员在 summary 里写："我的工具参数里没有 attempt_id 这个字段可填"。
 *
 * 所以 \`attempt_id\` 也必须是硬必填。空串是合法值，留给终态后纯追加证据那条路。
 */
test('★ attempt_id 也是硬必填（否则模型永远生成不出这个字段）', () => {
  const required = /required\\s*:\\s*\\[([^\\]]*)\\]/u.exec(CODE)
  assert.ok(required !== null, 'team_update 应当声明 required')
  const fields = required[1].split(',').map((s) => s.trim().replace(/^['"]|['"]$/gu, '')).filter(Boolean)
  assert.ok(fields.includes('attempt_id'),
    \`★ attempt_id 必须进 required（当前 [\${fields.join(', ')}]）。\`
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
`

if (text.includes('attempt_id 也是硬必填')) {
  console.log('already appended')
} else {
  writeFileSync(file, text.replace(/\s*$/u, '') + addition, 'utf8')
  console.log('appended 2 tests')
}
