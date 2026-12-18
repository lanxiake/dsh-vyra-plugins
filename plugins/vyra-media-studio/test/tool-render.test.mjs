import { test } from 'node:test'
import assert from 'node:assert/strict'

import { buildStudioToolDefs } from '../lib/studio-tools.js'
import { renderToolResult } from '../lib/tool-render.js'

test('tool render · 每个工具都带 output.render，满足宿主注册要求', () => {
  const defs = buildStudioToolDefs({ studio: {}, runner: {} })
  assert.equal(defs.length, 3)
  for (const tool of defs) {
    assert.equal(typeof tool.output?.render, 'function', `${tool.name} 缺少 output.render`)
    assert.equal(tool.output.schema.type, 'object')
    const blocks = tool.output.render({}, { ok: true, items: [] })
    assert.equal(blocks[0].type, 'text')
    assert.match(blocks[0].text, /items/u)
  }
})

test('tool render · 失败给第一条原因，异常值安全转成文本', () => {
  assert.deepEqual(renderToolResult({}, { ok: false, errors: ['第一条', '第二条'] }), [{ type: 'text', text: '没成功：第一条' }])
  assert.deepEqual(renderToolResult({}, { ok: false, errors: [] }), [{ type: 'text', text: '没成功' }])
  assert.deepEqual(renderToolResult({}, '纯文本'), [{ type: 'text', text: '纯文本' }])
  assert.deepEqual(renderToolResult({}, undefined), [{ type: 'text', text: '' }])
  const circular = {}
  circular.self = circular
  assert.equal(typeof renderToolResult({}, circular)[0].text, 'string')
})
