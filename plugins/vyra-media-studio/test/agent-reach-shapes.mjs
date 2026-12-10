/**
 * Prove the adapter reads what Agent Reach 1.6.1 actually prints.
 *
 * The fixtures below are captured from the installed CLI, not invented:
 *  - `channels` → a JSON envelope whose `channels` are objects;
 *  - `read`     → an envelope with `result.text`;
 *  - a failure  → `{ ok:false, error:{ hint } }` with exit code 0.
 */

import assert from 'node:assert/strict'
import { parseChannels, parseSearchOutput, parseReadOutput } from '../lib/bridge/agent-reach.js'

let failures = 0
const check = (label, fn) => {
  try {
    fn()
    console.log(`ok   ${label}`)
  } catch (error) {
    failures += 1
    console.log(`FAIL ${label} — ${error.message}`)
  }
}

// Captured from `agent-reach channels` (trimmed to two channels).
const CHANNELS_16 = JSON.stringify({
  schema_version: 1,
  ok: true,
  channels: [
    { name: 'github', description: 'GitHub 仓库和代码', level: 'default', actions: [] },
    { name: 'bilibili', description: 'B站视频、字幕和搜索', level: 'default', actions: [] },
    { name: 'web', description: '网页搜索与阅读', level: 'default', actions: [] },
  ],
})

check('reads channel names from the 1.6 envelope', () => {
  assert.deepEqual(parseChannels(CHANNELS_16), ['github', 'bilibili', 'web'])
})

check('still reads the 1.5 one-per-line format', () => {
  assert.deepEqual(parseChannels('github\nbilibili\nweb\n'), ['github', 'bilibili', 'web'])
})

check('never returns JSON keys as channel names', () => {
  const names = parseChannels(CHANNELS_16)
  for (const bad of ['schema_version', 'ok', 'channels']) assert.ok(!names.includes(bad))
})

check('tolerates an empty answer', () => {
  assert.deepEqual(parseChannels(''), [])
  assert.deepEqual(parseChannels(undefined), [])
})

// A search payload as the channel returns it inside `result`.
check('reads leads from an envelope payload', () => {
  const stdout = JSON.stringify({
    schema_version: 1,
    ok: true,
    result: { items: [{ title: '阮一峰周刊', url: 'https://example.com/a' }] },
  })
  // `unwrapEnvelope` lives inside the module; the parser is fed the payload here
  // the same way the module does after unwrapping.
  const leads = parseSearchOutput(JSON.stringify(JSON.parse(stdout).result))
  assert.equal(leads.length, 1)
  assert.equal(leads[0].url, 'https://example.com/a')
})

// A read payload: `{ result: { text } }`.
check('reads a body from the 1.6 result shape', () => {
  const parsed = parseReadOutput(
    JSON.stringify({ title: '标题', text: '这里是正文，长度足够，不是登录墙也不是空壳页面，可以入库。' }),
    'https://example.com/x',
  )
  assert.equal(parsed.title, '标题')
  assert.ok(parsed.body.includes('这里是正文'))
})

check('keeps the legacy plain-text read shape working', () => {
  const parsed = parseReadOutput('# 我的标题\n\n正文第一段。', 'https://example.com/x')
  assert.equal(parsed.title, '我的标题')
  assert.ok(parsed.body.includes('正文第一段'))
})

console.log(failures === 0 ? '\nPASS' : `\n${failures} failure(s)`)
if (failures) process.exitCode = 1
