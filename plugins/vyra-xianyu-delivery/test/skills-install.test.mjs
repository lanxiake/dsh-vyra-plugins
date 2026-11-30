import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installBuiltinSkills, uninstallBuiltinSkills } from '../lib/skills-install.js'

const mkBuiltin = () => {
  const dir = mkdtempSync(join(tmpdir(), 'builtin-'))
  mkdirSync(join(dir, 'quarkclouddrive'), { recursive: true })
  writeFileSync(join(dir, 'quarkclouddrive', 'SKILL.md'), '# quark\n')
  mkdirSync(join(dir, 'quarkclouddrive', 'scripts'), { recursive: true })
  writeFileSync(join(dir, 'quarkclouddrive', 'scripts', 'run.sh'), 'echo hi\n')
  return dir
}

test('installs builtin skills into the target dir with a marker', () => {
  const builtin = mkBuiltin()
  const target = mkdtempSync(join(tmpdir(), 'skills-'))
  const r = installBuiltinSkills({ builtinDir: builtin, targetDir: target, version: '1.0.0' })
  assert.deepEqual(r.installed, ['quarkclouddrive'])
  assert.ok(existsSync(join(target, 'quarkclouddrive', 'SKILL.md')))
  // 子目录也要一起带过去
  assert.ok(existsSync(join(target, 'quarkclouddrive', 'scripts', 'run.sh')))
  const marker = JSON.parse(readFileSync(join(target, 'quarkclouddrive', '.builtin.json'), 'utf8'))
  assert.equal(marker.from, 'dsh-vyra-xianyu-delivery')
  assert.equal(marker.version, '1.0.0')
})

test('never overwrites a directory it did not install', () => {
  const builtin = mkBuiltin()
  const target = mkdtempSync(join(tmpdir(), 'skills-'))
  // 模拟用户/市场装的官方版
  mkdirSync(join(target, 'quarkclouddrive'), { recursive: true })
  writeFileSync(join(target, 'quarkclouddrive', 'SKILL.md'), '# official\n')
  const r = installBuiltinSkills({ builtinDir: builtin, targetDir: target, version: '1.0.0' })
  assert.deepEqual(r.skipped, ['quarkclouddrive'])
  assert.equal(readFileSync(join(target, 'quarkclouddrive', 'SKILL.md'), 'utf8'), '# official\n')
})

test('same version is skipped, newer version overwrites', () => {
  const builtin = mkBuiltin()
  const target = mkdtempSync(join(tmpdir(), 'skills-'))
  installBuiltinSkills({ builtinDir: builtin, targetDir: target, version: '1.0.0' })
  const again = installBuiltinSkills({ builtinDir: builtin, targetDir: target, version: '1.0.0' })
  assert.deepEqual(again.skipped, ['quarkclouddrive'])

  writeFileSync(join(target, 'quarkclouddrive', 'SKILL.md'), '# stale\n')
  const bumped = installBuiltinSkills({ builtinDir: builtin, targetDir: target, version: '1.1.0' })
  assert.deepEqual(bumped.installed, ['quarkclouddrive'])
  assert.equal(readFileSync(join(target, 'quarkclouddrive', 'SKILL.md'), 'utf8'), '# quark\n')
})

test('uninstall only removes marked directories', () => {
  const builtin = mkBuiltin()
  const target = mkdtempSync(join(tmpdir(), 'skills-'))
  installBuiltinSkills({ builtinDir: builtin, targetDir: target, version: '1.0.0' })
  // 一个外来目录
  mkdirSync(join(target, 'official-skill'), { recursive: true })
  writeFileSync(join(target, 'official-skill', 'SKILL.md'), '# keep me\n')

  const removed = uninstallBuiltinSkills({ targetDir: target })
  assert.deepEqual(removed, ['quarkclouddrive'])
  assert.equal(existsSync(join(target, 'quarkclouddrive')), false)
  assert.ok(existsSync(join(target, 'official-skill', 'SKILL.md')))
})

test('a missing builtin dir is reported instead of throwing', () => {
  const r = installBuiltinSkills({ builtinDir: join(tmpdir(), 'nope-not-here'), targetDir: mkdtempSync(join(tmpdir(), 's-')), version: '1' })
  assert.deepEqual(r.installed, [])
})
