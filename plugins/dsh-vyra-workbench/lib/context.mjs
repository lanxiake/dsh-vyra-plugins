/**
 * The workbench templates this service knows, and the Agent tools it
 * contributes (spec §3.2, §3.4, §5.1.1).
 *
 * ## Where the templates come from
 *
 * The templates are the market index's top-level `workbenches` array. This
 * package may not import the market (the two are installed independently), and
 * `GET templates` must not touch the network (spec §11.1), so the source is a
 * copy taken from `docs/index.json` at build time:
 *
 * ```
 *   scripts/workbench-templates.data.json   (hand-written: what a person decides)
 *        │  + member packages' `dsh.workbench` declarations
 *        ▼
 *   scripts/workbench-build.mjs  ──(node scripts/build-index.mjs)──▶  docs/index.json
 *                                                              └──▶  lib/templates.data.json  (this package)
 * ```
 *
 * Two things about that copy are contract rather than convenience:
 *
 * - **`lib/templates.data.json` is generated, never typed.** `node scripts/build-index.mjs`
 *   writes it from the same array the index publishes, and both are checked
 *   against the derived result on every `verify:index` and by this package's own
 *   `test/templates.test.mjs` — a template edit that forgets to rebuild fails a
 *   suite, not a user.
 * - **A parse failure costs the templates, never the service.** A corrupt
 *   `DSH_WORKBENCH_TEMPLATES` file or a truncated copy answers `[]` and logs a
 *   warning: the tools then list no templates, while everything that works on
 *   the user's own workbenches (`get`, `apply`, `undo`, the prompt section)
 *   keeps working.
 *
 * ## Where the tools go
 *
 * `registerWorkbench` hangs the five tools and the prompt section on a Cordis
 * context, each through `ctx.effect`, so unmounting the bundle removes both
 * again. Both registrations are guarded: a context without `tools` (a headless
 * composition) still gets the HTTP service, and one without `systemPrompt`
 * still gets the tools.
 *
 * @module dsh-vyra-workbench/context
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createTools, SECTION_NAME, SECTION_ORDER } from './tools.mjs'

/** The environment variable that points at a different template file, for a user who keeps their own index. */
const TEMPLATES_ENV = 'DSH_WORKBENCH_TEMPLATES'

/** The bundled copy, resolved next to this file so it moves with the package. */
const BUNDLED_TEMPLATES = new URL('./templates.data.json', import.meta.url)

/**
 * Read a template array from one JSON document.
 * @param text - the file as read.
 * @returns the templates, or nothing when the document is not an array.
 */
function parseTemplates(text) {
  const parsed = JSON.parse(text)
  return Array.isArray(parsed) ? parsed : undefined
}

/**
 * Load the workbench templates once, at bundle mount.
 *
 * Read synchronously and kept in memory: the list is a build artifact of a few
 * kilobytes, every `GET templates` and every `workbench_list` reads it, and a
 * per-call read would make a cached answer depend on whether somebody edited
 * a file mid-session.
 *
 * @param options.read - reads a path, injectable for tests. Defaults to `node:fs`.
 * @param options.warn - receives a one-line message per problem, injectable for tests.
 * @param options.env - the environment; `DSH_WORKBENCH_TEMPLATES` points at another file.
 * @returns the template array; `[]` when nothing could be read.
 */
export function loadTemplates({ read = (path) => readFileSync(path, 'utf8'), warn = () => {}, env = process.env } = {}) {
  const override = typeof env[TEMPLATES_ENV] === 'string' && env[TEMPLATES_ENV] !== '' ? env[TEMPLATES_ENV] : ''
  // The bundled copy is named by its own absolute path rather than by the URL,
  // so `read` sees one string type either way; `new URL(...)`'s `.pathname` is
  // enough for `node:fs` on every platform this ships on except Windows, so
  // `fileURLToPath` is used instead of hand-building it.
  const source = override === '' ? fileURLToPath(BUNDLED_TEMPLATES) : override
  const label = override === '' ? 'lib/templates.data.json' : override
  try {
    const parsed = parseTemplates(read(source))
    if (parsed === undefined) {
      warn(`dsh-vyra-workbench: ${label} does not hold an array of templates; answering with none`)
      return []
    }
    return parsed
  } catch (error) {
    warn(`dsh-vyra-workbench: cannot read ${label} (${error instanceof Error ? error.message : String(error)}); answering with none`)
    return []
  }
}

/**
 * Mount the five Agent tools and the "current workbench" prompt section.
 *
 * @param ctx - the plugin context.
 * @param options.store - the workbench store.
 * @param options.root - the storage root the record bundles are written under.
 * @param options.templates - the template list `loadTemplates` read.
 * @param options.platform - `process.platform`, injectable for tests.
 */
export function registerWorkbench(ctx, { store, root, templates, platform }) {
  const tools = createTools({ store, templates: () => templates, root, platform })
  const warn = (error, context) => ctx.logger?.warn?.(error, context)
  const guard = (action, label) => {
    try {
      action()
    } catch (error) {
      // A composition that cannot carry one half must not lose the other: the
      // context without `tools` still serves HTTP, and the one without
      // `systemPrompt` still has every tool.
      warn(error, { where: label })
    }
  }

  if (typeof ctx.tools?.register === 'function') {
    guard(() => {
      ctx.effect(() => {
        const offs = [tools.list, tools.get, tools.preview, tools.apply, tools.undo]
          .map((definition) => ctx.tools.register(definition))
        return () => {
          for (const off of offs) if (typeof off === 'function') off()
        }
      }, 'dsh-vyra-workbench: tools')
    }, 'tools')
  }

  if (typeof ctx.systemPrompt?.section === 'function') {
    guard(() => {
      // A FUNCTION, not a string: the section is read when a model request is
      // built, and the active workbench can change between two requests. The
      // store is read on every call for the same reason — a captured document
      // would describe the workbench as it was when the bundle mounted.
      ctx.systemPrompt.section({
        name: SECTION_NAME,
        order: SECTION_ORDER,
        // The renderer interpolates a section's text and filters empty ones, so
        // an inactive workbench answers '' here; `undefined` is not a section
        // value and fails every model request at `text.indexOf('{{')`.
        text: () => {
          const active = store.state().active
          if (active === null || active === undefined) return ''
          const workbench = store.read(active)
          if (workbench === undefined) return ''
          // No bundle list: this service has no plugin index and the prompt is
          // built on every model request, so "还有 N 个未装" would be a count
          // against nothing (every member would read as missing). The section
          // names the members instead and makes no claim about installation.
          return tools.sectionText(active, workbench)
        },
      })
    }, 'systemPrompt')
  }

  // The agent skill, contributed at runtime rather than dropped into the user's
  // DSH home: it lives exactly as long as this plugin, so uninstalling leaves
  // nothing behind and a read-only DSH_HOME costs nothing. Same pattern as
  // `dsh-vyra-dsh-console` (`skills.register`, not a file on disk).
  //
  // Optional by construction: a composition without the skills registry still
  // gets the tools and the prompt section, and only the documentation is absent.
  // `readSkillBody` answers undefined when the file is missing, and the file is
  // listed in package.json's `files`, so an installed copy always has it.
  const skill = readSkillBody()
  if (skill !== undefined && typeof ctx.inject === 'function') {
    guard(() => {
      ctx.inject(['skills'], (owner) => {
        owner.effect(() => owner.skills.register({
          name: 'workbench',
          description: 'Use when the user asks to switch, install, edit or inspect a DSH workbench (工作台) — "换成写作模式"、"加上录屏"、"我现在在哪套工作台里"。Call workbench_list first, workbench_preview before any change, and workbench_apply only with confirm.',
          content: skill,
        }), 'dsh-vyra-workbench: skill')
      })
    }, 'skills')
  }

  return tools
}

/**
 * The bundled skill's text, or undefined when the package copy is missing.
 *
 * Read through `import.meta.url` so it resolves beside this module wherever the
 * package was installed; a package that skipped `skills/` simply gets no skill.
 * @returns the SKILL.md body, or undefined.
 */
function readSkillBody() {
  try {
    return readFileSync(new URL('../skills/workbench/SKILL.md', import.meta.url), 'utf8')
  } catch {
    return undefined
  }
}
