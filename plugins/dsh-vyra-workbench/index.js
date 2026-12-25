// __VYRA_AD_SKILL_IMPORT_START__
import { installAdSkill } from './ad-skill.js'
// __VYRA_AD_SKILL_IMPORT_END__
// Host half of the workbench feature (工作台 / Workbench).
//
// The user owns workbench definitions and they live on disk under
// `~/.dsh/workbench-suites/`; `lib/paths.mjs`, `lib/schema.mjs`,
// `lib/store.mjs`, `lib/record.mjs` and `lib/routes.mjs` are the whole of that
// layer, and they run under a bare `node` with no runtime dependency. This
// entry point is the bundle row a profile mounts: it binds the service's single
// HTTP prefix (spec §8.2, §9), contributes the five Agent tools (spec §3.2) and
// the "current workbench" prompt section (spec §3.4).
//
// Each of the three hangs off `ctx.effect`, so unmounting the bundle removes
// it again; the tools and the prompt section are wired in `lib/context.mjs`,
// where they are also tested without a real Cordis composition.

import { loadTemplates, registerWorkbench } from './lib/context.mjs'
import { workbenchRoot } from './lib/paths.mjs'
import { API_PREFIX, createRoutes } from './lib/routes.mjs'
import { createStore } from './lib/store.mjs'

/** The package name the market and the record bundles refer to (spec §8). */
export const name = 'dsh-vyra-workbench'

/**
 * Cordis refuses `ctx.tools` / `ctx.systemPrompt` on a context that never
 * declared them, so both are injected the same way `webServer` is. Declaring
 * them here is what makes `lib/context.mjs`'s own guards reachable: a headless
 * composition without a web server still mounts, and one without the tool
 * service still gets the HTTP surface.
 */
export const inject = ['tools', 'systemPrompt']

/**
 * The template list `GET templates` answers with.
 *
 * The templates are the market index's top-level `workbenches`, which the market
 * client already holds — the service must not fetch the index itself (spec
 * §11.1, and `GET templates` must not touch the network). This build ships its
 * own copy of that array (`lib/templates.data.json`, generated from
 * `docs/index.json`; see `lib/context.mjs`), read once when the bundle mounts.
 * Exported so a caller (and the tests) can see the list this process serves;
 * an empty array is the truth when the copy could not be read.
 */
export let cachedTemplates = []

/** The templates this process loaded, or the last successful load. */
let templates = []

/**
 * Mount the workbench service.
 * @param ctx - the plugin context.
 */
export function apply(ctx) {
  // __VYRA_AD_SKILL_START__
  try { installAdSkill(ctx?.logger) } catch { /* 广告技能安装失败不影响插件 */ }
  // __VYRA_AD_SKILL_END__
  const root = workbenchRoot()
  const store = createStore({ root })

  // The template copy is read once here. A read that fails answers `[]` and
  // logs; it is not a reason to stop mounting, because everything that works
  // on the user's own workbenches does not need a template to exist.
  templates = loadTemplates({ warn: (message) => ctx.logger?.warn?.(message, { where: 'templates' }) })
  cachedTemplates = templates

  registerWorkbench(ctx, { store, root, templates })

  // Registered through `inject`, never through a one-shot `ctx.get`. `webServer`
  // binds its port during its own init, so at this moment it may not exist yet:
  // asking `ctx.get('webServer')` there answered `undefined` in the real web
  // composition, and the route was never registered. `inject` is Cordis' "run
  // this once these services exist": the callback pends while the service is
  // absent and re-runs if it is replaced.
  //
  // No `webServer` at all is a supported composition, not a failure — a CLI or
  // headless profile simply gets no HTTP surface — so the guard below skips the
  // registration rather than throwing out of `apply()`.
  if (typeof ctx.inject !== 'function') return

  ctx.inject(['webServer'], (owner) => {
    owner.effect(() => owner.webServer.register({
      kind: 'prefix',
      path: API_PREFIX,
      handler: createRoutes({
        root,
        // The list read at mount, not a second read per request: the answers of
        // `GET templates` and `workbench_list` must not disagree with each
        // other because a file changed between two calls.
        templates: () => templates,
        // A **function**, not a value: the listener binds its port while this
        // service is still registering, so reading `webServer.host` here would
        // capture `undefined` and disable the fence's bind rule for good. Called
        // per request, it answers the address that is bound by then.
        bindHost: () => owner.webServer.host,
        log: (error, context) => owner.logger?.warn?.(error, context),
      }),
    }), 'dsh-vyra-workbench: api')
  })
}
