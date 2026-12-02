// Host half of the workbench feature (工作台 / Workbench).
//
// The user owns workbench definitions and they live on disk under
// `~/.dsh/workbench-suites/`; `lib/paths.mjs`, `lib/schema.mjs`,
// `lib/store.mjs`, `lib/record.mjs` and `lib/routes.mjs` are the whole of that
// layer, and they run under a bare `node` with no runtime dependency. This
// entry point is the bundle row a profile mounts: it binds the service's single
// HTTP prefix (spec §8.2, §9) and nothing else yet.
//
// Later tasks hang two more things on `apply(ctx)`, and nothing else:
// - `tools.register`: `workbench_list` / `get` / `preview` / `apply` / `undo`;
// - `systemPrompt.section`: the current workbench, so the Agent knows where it is.
// Each is registered through `ctx.inject` + `ctx.effect`, so unmounting the
// bundle removes it again.

import { workbenchRoot } from './lib/paths.mjs'
import { API_PREFIX, createRoutes } from './lib/routes.mjs'

/** The package name the market and the record bundles refer to (spec §8). */
export const name = 'dsh-vyra-workbench'

/** No service is required yet; `webServer` is injected by {@link apply}. */
export const inject = []

/**
 * The template list `GET templates` answers with.
 *
 * The templates are the market index's top-level `workbenches`, which the market
 * client already holds — the service must not fetch the index itself (spec
 * §11.1, and `GET templates` must not touch the network). Wiring that cached
 * list in is a later task's job; until then the answer is an empty array, which
 * is the truth: this build knows no templates.
 * @returns always `[]` for now.
 */
export const cachedTemplates = []

/**
 * Mount the workbench service.
 * @param ctx - the plugin context.
 */
export function apply(ctx) {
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
        root: workbenchRoot(),
        templates: () => cachedTemplates,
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
