import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/**
 * The host's skill registry grammar, copied from
 * `@deepseek-ai/dsh-skill/lib/index.js` (`SKILL_NAME`).
 *
 * The plugin cannot import that module — it is the host's — so the grammar is
 * restated here. Keep it in step if the host ever changes it.
 */
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u

/** Extract the `owner.skills.register({...})` object literal from index.js. */
function registeredSkill() {
  const source = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  const at = source.indexOf('owner.skills.register({')
  assert.notEqual(at, -1, 'index.js must register the agent skill')
  const from = source.indexOf('{', at)
  // Walk to the matching brace so a nested object does not end the slice early.
  let depth = 0
  for (let i = from; i < source.length; i += 1) {
    const ch = source[i]
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return source.slice(from, i + 1)
    }
  }
  throw new Error('unterminated register() call')
}

test('the contributed skill satisfies the host registry contract', () => {
  const literal = registeredSkill()

  // `validateRuntimeSkill` (register time) checks name + description, and the
  // name must be kebab-case.
  const name = /name:\s*'([^']+)'/u.exec(literal)?.[1]
  assert.ok(name, 'the skill needs a name')
  assert.match(name, SKILL_NAME, 'skill names are kebab-case')

  // `description` is the ONLY thing the model sees when deciding whether to
  // load this skill, so it must say when to use it, not just what it is.
  assert.match(literal, /description:/u)
  assert.match(literal, /Use when /u, 'the description must name the situations that call for this skill')

  // ⚠ `source` has NO default in register(), but `validateDefinition` demands
  // `typeof source === 'string'` when the skill is LOADED. Omitting it made the
  // skill appear in the catalog and then throw
  // `loaded skill "vyra-dsh-pilot" source must be a string` on `skill(name)` —
  // visible but unusable, the worst shape.
  assert.match(literal, /source:\s*'[^']+'/u, 'register() must supply source; the host does not default it')

  // `content` carries the body; without it the skill loads empty.
  assert.match(literal, /content:\s*\w+/u, 'the body must be attached')
})

test('the skill body exists and documents the entry points', () => {
  const body = readFileSync(new URL('../skills/SKILL.md', import.meta.url), 'utf8')
  assert.ok(body.length > 500, 'the skill body must actually explain something')

  // These are the facts an agent gets wrong without being told:
  // the tool name, the CLI resolution caveat, and the forbidden actions.
  assert.match(body, /dsh_pilot/u, 'name the tool an agent actually calls')
  assert.match(body, /vyra-pilot/u, 'name the CLI')
  assert.match(body, /may not be on\s+PATH|not on PATH|may not be on PATH/iu,
    'warn that the bin shim may be absent under a link: install')
  for (const forbidden of ['sandbox.setMode', 'permission.setPreset', 'approval.answer', 'credentials.set']) {
    assert.ok(body.includes(forbidden), `the body must name the forbidden action ${forbidden}`)
  }
  assert.match(body, /idempotencyKey/u, 'team messaging needs an idempotency key')
  assert.match(body, /sessionId/u, 'jobs are session-scoped')
})