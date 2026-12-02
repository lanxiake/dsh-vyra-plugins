import { strict as assert } from 'node:assert'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { registerWorkbench } from '../lib/context.mjs'
import { createStore } from '../lib/store.mjs'
import { SECTION_NAME, SECTION_ORDER } from '../lib/tools.mjs'

function captureSection() {
  const captured = []
  const ctx = {
    logger: { warn() {} },
    effect: (register) => {
      const disposer = register()
      return typeof disposer === 'function' ? disposer : () => {}
    },
    tools: { register: () => () => {} },
    systemPrompt: { section: (definition) => captured.push(definition) },
  }
  return { ctx, captured }
}

test('prompt section yields text, never undefined, while no workbench is active', () => {
  const root = mkdtempSync(join(tmpdir(), 'wb-context-'))
  const store = createStore({ root })
  const { ctx, captured } = captureSection()
  registerWorkbench(ctx, { store, root, templates: [] })

  assert.equal(captured.length, 1)
  const section = captured[0]
  assert.equal(section.name, SECTION_NAME)
  assert.equal(section.order, SECTION_ORDER)
  assert.equal(typeof section.text, 'function')
  // The renderer interpolates a section's text and filters empty ones; an
  // undefined answer fails every model request at text.indexOf('{{').
  assert.equal(section.text(), '')
})

test('prompt section names the active workbench and still returns a string', () => {
  const root = mkdtempSync(join(tmpdir(), 'wb-context-'))
  const store = createStore({ root })
  store.write({ schema: 'vyra.workbench/1', id: 'w1', title: { zh: 'mine' }, members: [{ name: 'dsh-vyra-free-model' }] })
  store.setState({ active: 'w1' })
  const { ctx, captured } = captureSection()
  registerWorkbench(ctx, { store, root, templates: [] })

  const text = captured[0].text()
  assert.equal(typeof text, 'string')
  assert.ok(text.length > 0)
})
