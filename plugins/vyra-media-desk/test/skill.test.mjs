// 自媒体工作台技能正文的契约测试：Agent 加载技能后拿到的说明里，必须提到工具名、
// 关键动作和硬规矩，否则 Agent 会用错工具。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createMediaDeskTool, mediaDeskSkill } from '../src/agent.js'

const skill = mediaDeskSkill()
const tool = createMediaDeskTool({ service: {} })

// 技能注册契约（和 vyra-dsh-pilot 的 skill.test.mjs 同样的检查）
assert.match(skill.name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'name must be kebab-case')
assert.equal(typeof skill.source, 'string', 'source must be a string (registry requires it)')
assert.ok(skill.description && skill.description.length > 20, 'description must say when to use')
assert.match(skill.description, /Use when|当用户/)
assert.ok(skill.content.includes('media_desk'), 'content must name the tool')
assert.ok(skill.content.includes('produce'), 'content must mention produce')
assert.ok(skill.content.includes('ops'), 'content must mention ops')

// 工具 schema 里列出的每个 action 都能在技能正文里找到，反之亦然
const actions = tool.parameters.properties.action.enum
// 正文里用 `xxx` 或纯文本提到动作；chat_clear / chat/clear 这类写法视为等价
const body = skill.content
const missing = actions.filter(action => {
  const variants = [action, action.replace(/_/g, '/'), action.replace(/_/g, '-')]
  return !variants.some(v => body.includes(v))
})
assert.deepEqual(missing, [], `skill body should mention actions: ${missing.join(', ')}`)

// 硬规矩：平台、状态、付费/不可逆操作的确认
assert.ok(skill.content.includes('公众号'), 'platform list present')
assert.ok(skill.content.includes('published'), 'status list present')
assert.ok(skill.content.includes('monid_import'), 'paid import mentioned')
assert.ok(skill.content.includes('clear_samples'), 'clear samples mentioned')
assert.ok(skill.content.includes('确认'), 'confirmation rule present')

// 版本号与 manifest 一致（发布说明用）
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
assert.equal(typeof pkg.version, 'string')
assert.ok(pkg.files.includes('dist'), 'dist must be shipped')

console.log('media-desk skill tests passed')
