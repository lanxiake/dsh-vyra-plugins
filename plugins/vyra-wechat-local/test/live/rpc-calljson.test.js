// 钉死：RPC 层拿**结构化数据**必须走 `callJson`，不许用 `sidecar.rawCall`。
//
// ## 这个 bug 是怎么来的（2026-12-02）
//
// `sidecar.rawCall` 返回的是 **MCP 信封**：
//
//     [{ type: 'text', text: '{"ok":true,"total":64,…}' }]
//
// 不是解包后的对象。我写 `analytics.group` 与 `footprint.timeline` 时顺手用了
// `rawCall`，于是页面拿到的是那个数组：`data.total` → `undefined`、
// `topContacts` → 空、足迹时间轴 → 0 段。
//
// **最坑的是它不报错**：请求成功、状态 200、数据其实全在信封里，
// 看起来就像"后端没有这个群的数据"。我在页面上看到"没有数据"，
// 差点又去查侧车——实际上侧车给得好好的（`total: 64`、`byType` 齐全）。
//
// `lib/live/data.js` 的 `callJson` 就是干解包的：收集 text 块、拼起来、JSON.parse、
// 失败信封即抛。RPC 层早就把它当参数传进来了（见 `createLiveRpc({ callJson })`）。
//
// 跑法：node --test test/live/rpc-calljson.test.js
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const SOURCE = readFileSync(new URL('../../lib/live/rpc.js', import.meta.url), 'utf8')

/** 取出 `'op.name': async (...) => { ... }` 这一段（靠下一行的 `'` 或 `},` 收尾）。 */
function handlerBody(opName) {
  const marker = `'${opName}': async`
  const start = SOURCE.indexOf(marker)
  assert.notEqual(start, -1, `没找到 ${opName} 的 handler——是不是改名了？`)
  // 往后找到下一个顶层 handler 键（4 空格缩进 + 引号）
  const rest = SOURCE.slice(start)
  const next = rest.slice(marker.length).search(/\n {4}'[a-z][\w.]*': async/)
  return next === -1 ? rest : rest.slice(0, marker.length + next)
}

const STRUCTURED_OPS = ['analytics.group', 'footprint.timeline']

for (const opName of STRUCTURED_OPS) {
  test(`${opName} 用 callJson 解 MCP 信封`, () => {
    const body = handlerBody(opName)
    assert.ok(
      /callJson\(/.test(body),
      `${opName} 必须用 callJson 解包；rawCall 返回的是 [{type:'text',text:'…'}] 信封`,
    )
    assert.doesNotMatch(
      body,
      /sidecar\.rawCall\(/,
      `${opName} 不许用 sidecar.rawCall 拿结构化数据（它给的是信封，不是对象）`,
    )
  })
}

test('侧车信封的样子：用真数据模拟，证明 rawCall 直接返回会拿到数组', () => {
  // 这就是 `rawCall` 的真实返回形状
  const envelope = [{ type: 'text', text: '{"ok":true,"total":64,"byType":{"1":50}}' }]
  // ❌ 直接当对象用：字段全是 undefined——正是页面上"没有数据"的样子
  assert.equal(envelope.total, undefined)
  assert.deepEqual(envelope.topContacts ?? [], [])

  // ✅ 走 callJson 那套解包：收集 text 块 → 拼 → parse
  const text = envelope
    .filter((block) => block && block.type === 'text')
    .map((block) => String(block.text ?? ''))
    .join('\n')
  const parsed = JSON.parse(text)
  assert.equal(parsed.total, 64)
  assert.deepEqual(parsed.byType, { 1: 50 })
})