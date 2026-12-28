/**
 * Agent 自动录屏的光标必须显眼：默认 3 倍、换成高对比造型。
 * 手动录屏仍走设置页的 0.5×–2.0× 与默认箭头。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { __test } from '../index.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(here, '..')
const host = readFileSync(path.join(root, 'index.js'), 'utf8')
const source = readFileSync(path.join(root, 'src', 'client.body.js'), 'utf8')
const built = readFileSync(path.join(root, 'client.js'), 'utf8')

const { agentRecordingEffects, normalizeSettings } = __test

test('Agent 录屏默认打开 3 倍显眼光标', () => {
  const settings = normalizeSettings({})
  const effects = agentRecordingEffects({ id: 'job-1' }, settings)
  assert.equal(effects.cursor, 'on')
  assert.equal(effects.cursorScale, 3)
  assert.equal(effects.cursorStyle, 'agent')
  assert.equal(effects.autoZoom, settings.effects.autoZoom)
  assert.equal(effects.clickRipple, settings.effects.clickRipple)
})

test('Agent 录屏即使设置页关掉光标也强制显示显眼光标', () => {
  const settings = normalizeSettings({ effects: { cursor: 'off', cursorScale: 1.2 } })
  const effects = agentRecordingEffects({ id: 'job-2', effects: { cursor: 'off', cursorScale: 1.2 } }, settings)
  assert.equal(effects.cursor, 'on')
  assert.equal(effects.cursorScale, 3)
  assert.equal(effects.cursorStyle, 'agent')
})

test('--no-cursor 时 Agent 成片不画光标', () => {
  const settings = normalizeSettings({})
  const effects = agentRecordingEffects({ id: 'job-3', includeCursor: false }, settings)
  assert.equal(effects.cursor, 'off')
  assert.notEqual(effects.cursorStyle, 'agent')
})

test('/agent/status 把 Agent 效果下发给编码端', () => {
  assert.match(host, /effects: agentJob\.effects/, '编码端靠 /agent/status 的 job.effects 拿 Agent 光标配置')
  assert.match(host, /const effects = agentRecordingEffects\(request, settings\)/, '开录没有生成 Agent 专用光标效果')
  assert.match(host, /request,\n    format,\n    effects,/, '开录时没有把 Agent 光标效果记在任务上')
})

test('编码端按 cursorStyle 选用 Agent 光标，并允许 3 倍', () => {
  const encodeStart = source.indexOf('async function encodeRecording(')
  const encodeEnd = source.indexOf('async function encodeClip(', encodeStart)
  const encode = source.slice(encodeStart, encodeEnd > encodeStart ? encodeEnd : source.length)
  assert.match(encode, /effects\.cursorStyle === 'agent' \? 3 : 2/, 'Agent 光标倍数仍被 2 倍上限卡住')
  assert.match(encode, /loadCursorImage\(effects\.cursorStyle === 'agent' \? 'agent' : 'default'\)/, '编码没有按 Agent 造型加载光标')
  assert.match(source, /"agent": `<svg/, '缺少 Agent 专用光标 SVG')
  assert.match(source, /#ffe14a/i, 'Agent 光标没有用高对比亮色')
  assert.match(built, /"agent": `<svg/, '构建后的 client.js 没有 Agent 光标')
})
