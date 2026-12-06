// 导出设置（根目录 + 目录结构）的读写与校验。
//
// ## 为什么这些边界要钉住
//
// 这个文件决定"导出到哪里"。写错的后果不是界面难看，而是：
//   - 相对路径 → 落到进程的 cwd（可能是 DSH 的安装目录），用户下次找不到；
//   - 写到一半的半个 JSON → 下次读回默认值，用户的设置悄悄丢了；
//   - 读文件失败就抛 → 整页打不开，而这只是两个偏好。
//
// 所以下面每一条都对应一种真实会发生的坏情况。
//
// 跑法：node --test test/live/export-settings.test.js
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const dir = mkdtempSync(join(tmpdir(), 'dsh-export-settings-'))
process.env.DSH_PROFILE_DIR = dir

const {
  LAYOUT_IDS,
  checkExportRoot,
  defaultExportRoot,
  exportSettingsFile,
  readExportSettings,
  writeExportSettings,
} = await import('../../lib/live/export-settings.js')

test.after(() => rmSync(dir, { recursive: true, force: true }))

function reset() {
  const file = exportSettingsFile()
  if (existsSync(file)) rmSync(file)
}

test('没有设置文件时回默认值，且标明来源是 default', () => {
  reset()
  const settings = readExportSettings()
  assert.equal(settings.rootSource, 'default')
  assert.equal(settings.root, defaultExportRoot())
  assert.equal(settings.layout, 'type')
  assert.ok(LAYOUT_IDS.includes(settings.layout))
})

test('写入后能读回来，来源变成 saved', () => {
  reset()
  const target = join(dir, '我的导出')
  const written = writeExportSettings({ root: target, layout: 'by-session' })
  assert.equal(written.ok, true)
  const settings = readExportSettings()
  assert.equal(settings.rootSource, 'saved')
  assert.equal(settings.root, target)
  assert.equal(settings.layout, 'by-session')
})

test('相对路径被拒绝（会落到 cwd，用户找不到）', () => {
  const check = checkExportRoot('my-exports')
  assert.equal(check.ok, false)
  assert.match(check.why, /绝对路径/u)
  // 写设置也走同一条校验
  const written = writeExportSettings({ root: 'relative/path', layout: 'type' })
  assert.equal(written.ok, false)
})

test('空路径被拒绝', () => {
  assert.equal(checkExportRoot('').ok, false)
  assert.equal(checkExportRoot('   ').ok, false)
  assert.equal(checkExportRoot(null).ok, false)
  assert.equal(checkExportRoot(undefined).ok, false)
})

test('未知的 layout 回落成 type（不是报错）', () => {
  reset()
  const written = writeExportSettings({ root: join(dir, 'x'), layout: '不存在的方式' })
  assert.equal(written.ok, true)
  assert.equal(readExportSettings().layout, 'type')
})

test('JSON 坏了 → 回默认值，不抛', () => {
  reset()
  writeFileSync(exportSettingsFile(), '{ 这不是 JSON', 'utf8')
  const settings = readExportSettings()
  assert.equal(settings.rootSource, 'default')
  assert.equal(settings.root, defaultExportRoot())
})

test('文件里是相对路径 → 回默认值（老的/手改的坏数据）', () => {
  reset()
  writeFileSync(exportSettingsFile(), JSON.stringify({ root: 'relative', layout: 'type' }), 'utf8')
  assert.equal(readExportSettings().rootSource, 'default')
})

test('写设置是原子的：不会留下半个文件', () => {
  reset()
  writeExportSettings({ root: join(dir, 'atomic'), layout: 'session' })
  // 临时文件必须已经被 rename 掉
  assert.equal(existsSync(`${exportSettingsFile()}.tmp`), false)
  // 内容是一份完整 JSON
  const parsed = JSON.parse(readFileSync(exportSettingsFile(), 'utf8'))
  assert.equal(parsed.layout, 'session')
})