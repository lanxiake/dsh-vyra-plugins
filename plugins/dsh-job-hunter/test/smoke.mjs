/**
 * dsh-job-hunter 冒烟测试：node test/smoke.mjs
 * 用 mock ctx 跑 apply()，校验 skill 注册形态与正文完整性。
 */
import { apply, splitFrontmatter, name } from '../lib/index.js'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import assert from 'node:assert/strict'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// --- splitFrontmatter ---
const raw = readFileSync(path.join(ROOT, 'skills', 'job-hunter', 'SKILL.md'), 'utf8')
const { frontmatter, body } = splitFrontmatter(raw)
assert.equal(frontmatter.name, 'job-hunter', 'frontmatter.name')
assert.ok(frontmatter.description.length > 20, 'description 被截断')
assert.ok(frontmatter.whenToUse && frontmatter.whenToUse.length > 5, 'whenToUse 丢失')
assert.ok(body.includes('# 求职调研全流程'), '正文头部丢失')
assert.ok(body.includes('references/research-playbook.md'), '正文引用丢失')
assert.ok(!body.startsWith('---'), 'frontmatter 没拆干净')

// --- apply 注册 ---
const registered = []
const mockCtx = {
  skills: { register: (def) => registered.push(def) },
  logger: { warn: (m) => console.log('[warn]', m) },
}
apply(mockCtx)
assert.equal(registered.length, 1, '应恰好注册 1 个 skill')
const def = registered[0]
assert.equal(def.name, 'job-hunter')
assert.equal(def.source, 'bundled')
assert.equal(def.provider, 'job-hunter')
assert.equal(def.resourceBase.kind, 'directory')
assert.ok(def.resourceBase.path.endsWith(path.join('skills', 'job-hunter')), 'resourceBase 应指向 skill 目录')
assert.ok(def.description.includes('求职'), 'description 异常')
assert.ok(def.content.includes('阶段2 四路并行调研'), 'content 应为正文')
// 幂等：重复 apply 不炸（幂等注册由宿主去重，这里只保证可重复调用）
apply(mockCtx)
assert.equal(registered.length, 2)

assert.equal(name, 'job-hunter')
console.log('smoke test OK: frontmatter 拆分正确, 注册形态正确, 正文完整')
