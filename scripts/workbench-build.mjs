/**
 * The build-time half of the workbench templates: derive what the packages
 * declare, validate, and check the result against the published index.
 *
 * This module reads the whole plugin tree, so only the build-time side can run
 * it; the service ships `scripts/workbench-schema.mjs` alone (see that file's
 * header). `scripts/build-index.mjs` calls `readTemplates` before writing, and
 * `scripts/verify-index.ts` calls `templateDrift` so a published index and the
 * templates it was built from cannot disagree.
 *
 * @module dsh-vyra-plugins/workbench-build
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkWorkbenches, SCHEMA } from './workbench-schema.mjs'
import { declarationsOf, deriveCapabilities, deriveEntries } from './workbench-generate.mjs'

export { declarationsOf, deriveCapabilities, deriveEntries } from './workbench-generate.mjs'

/** Where the hand-written template source lives, relative to the repository root. */
export const TEMPLATE_SOURCE = 'scripts/workbench-templates.data.json'

/**
 * Turn the hand-written template source into the templates the index publishes
 * and the service ships.
 *
 * The source names what only a person can decide (title, audience, members,
 * their seats); every entry list is filled from the member packages, and then
 * the whole document goes through the same `validateWorkbench` the build runs,
 * so a bad template fails here with the build's own wording.
 * @param {unknown} source - the parsed `scripts/workbench-templates.data.json`.
 * @param {(name: string) => object|undefined} declarations - one member's declarations.
 * @returns {{ templates: object[], problems: string[] }} the filled templates, and why any failed.
 */
export function buildTemplates(source, declarations) {
  if (!Array.isArray(source)) return { templates: [], problems: ['(root): must be an array of templates'] }
  const problems = []
  const templates = source.map((template) => {
    const { nav, actions } = deriveEntries(template, declarations)
    const capabilities = deriveCapabilities(template, declarations)
    return {
      schema: SCHEMA,
      id: template?.id,
      title: template?.title,
      description: template?.description,
      ...(template?.icon === undefined ? {} : { icon: template.icon }),
      ...(template?.audience === undefined ? {} : { audience: template.audience }),
      ...(template?.source === undefined ? {} : { source: template.source }),
      members: template?.members,
      nav,
      actions,
      ...(capabilities === undefined ? {} : { capabilities }),
      ...(template?.updatedAt === undefined ? {} : { updatedAt: template.updatedAt }),
    }
  })
  // The same gate the index gets, over an empty package set: member existence is
  // `checkWorkbenches`'s job and runs against the real index in `build-index`.
  for (const problem of checkWorkbenches({ workbenches: templates }, new Set(templates.flatMap((each) => each.members.map((member) => member.name))))) {
    problems.push(problem)
  }
  return { templates, problems }
}

/**
 * Read and derive the templates for a repository root.
 * @param {string} root - the repository root.
 * @returns {{ templates: object[], problems: string[] }} the filled templates, and why any failed.
 */
export function readTemplates(root) {
  const file = join(root, TEMPLATE_SOURCE)
  if (!existsSync(file)) return { templates: [], problems: [`${TEMPLATE_SOURCE}: missing — the templates have no source`] }
  let parsed
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    return { templates: [], problems: [`${TEMPLATE_SOURCE}: ${error instanceof Error ? error.message : String(error)}`] }
  }
  return buildTemplates(parsed, (name) => declarationsOf(root, name))
}

/**
 * Compare the templates a build would produce with the ones a document carries.
 *
 * This is the drift guard the review asked for, in both directions:
 * `docs/index.json`'s `workbenches` must equal `readTemplates(root)`, and the
 * service's copy (`plugins/dsh-vyra-workbench/lib/templates.data.json`) must
 * equal it too. The service copy is checked in `scripts/workbench-build.test.mjs`
 * and again from the service's own tests, so a template edit that forgets either
 * copy fails a suite rather than a user.
 * @param {unknown} published - a document's `workbenches` array (the index's).
 * @param {object[]} expected - `readTemplates(root).templates`.
 * @returns {string[]} one line per difference; empty when they agree.
 */
export function templateDrift(published, expected) {
  const problems = []
  if (!Array.isArray(published)) return ['workbenches: the document carries no array']
  if (published.length !== expected.length) {
    problems.push(`workbenches: the document lists ${published.length}, the templates number ${expected.length}`)
  }
  const byId = new Map(expected.map((template) => [template.id, template]))
  for (const [index, template] of published.entries()) {
    const id = template?.id ?? `#${index}`
    const mine = byId.get(id)
    if (mine === undefined) {
      problems.push(`workbench ${id}: published but not derived from ${TEMPLATE_SOURCE}`)
      continue
    }
    if (JSON.stringify(template) !== JSON.stringify(mine)) {
      problems.push(`workbench ${id}: differs from ${TEMPLATE_SOURCE} — rebuild with \`node scripts/build-index.mjs\``)
    }
  }
  return problems
}
