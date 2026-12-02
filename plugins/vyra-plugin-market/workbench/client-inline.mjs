/**
 * Generate the client bundle's inlined workbench layer.
 *
 * The market page runs inside a bundle the Host evaluates as a string, so it
 * cannot `import` `workbench/plan.mjs` or `workbench/api.mjs`. Those modules are
 * therefore **rendered** into `client.js` at build time, from the one source:
 *
 * ```
 *   workbench/plan.mjs + workbench/api.mjs + workbench/derive.mjs + config.mjs
 *        │  node scripts/build-index.mjs  (via this module)
 *        ▼
 *   client.js  ── the block between the two markers below
 * ```
 *
 * The review's finding was that the copy used to be hand-maintained: nothing
 * compared it with the module, so an edit to `plan.mjs` went red on nothing and
 * the page kept the old rule. This module removes the hand — the block is a pure
 * function of the modules — and `plugins/vyra-plugin-market/test.mjs`
 * re-renders it and compares, so an edit either reaches the page or fails.
 *
 * @module vyra-plugins/workbench-client
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The shared member normalizer, rendered from `scripts/workbench-schema.mjs`.
 *
 * It is part of the page's write path (`workbenchDefinition`), not only of the
 * plan modules, so it comes from the rule module rather than from `api.mjs` or
 * `derive.mjs`: the same function the service stores a document with is the one
 * the page builds it with.
 * @param {string} root - the repository root.
 * @returns {string} the function text, indented into the block.
 */
export function renderNormalizeMembersText(root) {
  const schema = readFileSync(join(root, 'scripts/workbench-schema.mjs'), 'utf8')
  const start = schema.indexOf('/**\n * The one member shape')
  const end = schema.indexOf('/**\n * Check one member and report')
  if (start === -1 || end === -1) throw new Error('workbench-schema.mjs: normalizeMembers block not found')
  return schema
    .slice(start, end)
    .trimEnd()
    .split('\n')
    .map((line) => (line === '' ? '' : `  ${line}`))
    .join('\n')
    .replace('export function normalizeMembers(', 'function normalizeMembers(')
}

/** The line that opens the block `client.js` carries. */
export const INLINE_BEGIN = '// __VYRA_WORKBENCH_INLINE_BEGIN__'

/** The line that closes it. */
export const INLINE_END = '// __VYRA_WORKBENCH_INLINE_END__'

/**
 * A module's body without its header comment, with `export` dropped and
 * indented to the depth of the block it goes into.
 * @param {string} source - the module text.
 * @param {string} [indent] - the indentation to add.
 * @returns {string} the body.
 */
function body(source, indent = '  ') {
  const start = source.indexOf('/**')
  const afterComment = start === -1 ? 0 : source.indexOf('*/', start) + 2
  return source
    .slice(afterComment)
    .trim()
    .replace(/^export /gmu, '')
    // A helper two of the modules declare once each; the flat file gets it from
    // the first module that carries it.
    .split('\n')
    .filter((line) => !/^const (isRecord|isText|MEMBER_SOURCES|MEMBER_ROLES) = /u.test(line))
    .join('\n')
    .split('\n')
    .map((line) => (line === '' ? '' : `${indent}${line}`))
    .join('\n')
}

/**
 * Render the whole inlined layer, between the markers.
 * @param {string} root - the repository root.
 * @returns {string} the block text, first and last lines included.
 */
export function renderClientInline(root) {
  const module = (name) => readFileSync(join(root, 'plugins/vyra-plugin-market/workbench', name), 'utf8')
  const parts = [
    `  // INLINED from workbench/config.mjs, derive.mjs, plan.mjs and api.mjs by`,
    `  // scripts/workbench-client.mjs — do not edit inside these markers. The page`,
    `  // runs a string-evaluated bundle and cannot import siblings, so the modules`,
    `  // are rendered here; \`test.mjs\` re-renders and compares, so an edit either`,
    `  // reaches the page or fails a suite.`,
    '  (() => {',
    // The helper every inlined module uses, declared once up front.
    "  const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)",
    "  const isText = (value) => typeof value === 'string'",
    "  const MEMBER_ROLES = ['workbench', 'domain', 'tool', 'member']",
    "  const MEMBER_SOURCES = ['template', 'user', 'agent', 'import']",
    '',
    body(module('config.mjs')),
    '',
    renderNormalizeMembersText(root),
    '',
    body(module('derive.mjs')),
    '',
    body(module('plan.mjs')),
    '',
    body(module('api.mjs')),
    '',

    '',
    '  globalThis.__vyraWorkbenchPure__ = {',
    '    normalizeMembers, recordBundleName,',
    '    planInstall, planSwitch, deriveFromMembers, isWorkbenchId, recordBundleName,',
    '    SCHEMA, SERVICE_PACKAGE, API_PREFIX, WHEN_PLATFORMS,',
    '    readState, summarize, toOrders,',
    '  }',
    '  })()',
  ]
  return [INLINE_BEGIN, ...parts, INLINE_END].join('\n')
}

/**
 * Replace the marked block in `client.js` with the rendered one.
 * @param {string} root - the repository root.
 * @returns {{ written: boolean, file: string }} whether the file changed.
 */
export function writeClientInline(root) {
  const file = join(root, 'plugins/vyra-plugin-market/client.js')
  const source = readFileSync(file, 'utf8')
  const start = source.indexOf(INLINE_BEGIN)
  const end = source.indexOf(INLINE_END)
  if (start === -1 || end === -1) throw new Error('client.js: the inline markers are missing')
  const next = `${source.slice(0, start)}${renderClientInline(root)}${source.slice(end + INLINE_END.length)}`
  if (next === source) return { written: false, file }
  // Write the rendered text back. The module used to answer `{ written: false, next }`
  // here — a calling script took it for "nothing to do" and the stale block it had
  // just detected was never repaired, which is exactly the failure the bundle's own
  // stale-block message tells the reader to fix with this function.
  writeFileSync(file, next)
  return { written: true, file }
}
