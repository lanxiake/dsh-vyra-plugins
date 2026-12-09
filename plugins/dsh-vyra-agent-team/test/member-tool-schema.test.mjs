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
