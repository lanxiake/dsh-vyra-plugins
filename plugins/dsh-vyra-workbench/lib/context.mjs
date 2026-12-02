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
 *   docs/index.json  ──(build:index)──▶  docs/index-github.json  ──(published market index)
 *        └──── ./templates.data.json  (this package's copy)
 * ```
 *
 * Two things about that copy are contract rather than convenience:
 *
 * - **`lib/templates.data.json` is generated, never typed.** It is
 *   `docs/index.json`'s `workbenches` array, re-serialized; it must be
 *   refreshed whenever the index's templates change. Task 10 adds a
 *   `verify:index` check that compares the two and fails when they drift — until
 *   then nothing enforces it, which is why this note is here.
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
        text: () => {
          const active = store.state().active
          if (active === null || active === undefined) return undefined
          const workbench = store.read(active)
          return workbench === undefined ? undefined : tools.sectionText(active, workbench)
        },
      })
    }, 'systemPrompt')
  }

  return tools
}
