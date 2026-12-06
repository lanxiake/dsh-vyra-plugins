/**
 * Runs the slice-level end-to-end scripts under `node --test`.
 *
 * Each e2e file is a plain node script that exits non-zero on failure; this
 * wrapper gives it the test runner's reporting without rewriting it.
 *
 * @module dsh-vyra-media-studio/test/e2e
 */

import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

const here = dirname(fileURLToPath(import.meta.url))

const SCRIPTS = ['e2e-slice1.mjs']

/** Run one script and collect its output. */
function runScript(file) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [join(here, file)], { cwd: join(here, '..') })
    let output = ''
    child.stdout.on('data', (chunk) => { output += chunk })
    child.stderr.on('data', (chunk) => { output += chunk })
    child.on('close', (code) => resolve({ code, output }))
  })
}

describe('end to end', () => {
  for (const script of SCRIPTS) {
    it(`${script} passes`, async () => {
      const { code, output } = await runScript(script)
      assert.equal(code, 0, output)
      assert.match(output, /ok {3}data survives a restart/)
    })
  }
})