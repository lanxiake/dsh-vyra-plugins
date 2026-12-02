// Host half of the workbench feature (工作台 / Workbench).
//
// The user owns workbench definitions and they live on disk under
// `~/.dsh/workbench-suites/`; `lib/paths.mjs`, `lib/schema.mjs` and
// `lib/store.mjs` are the whole of that storage layer, and they run under a
// bare `node` with no runtime dependency. This entry point is the bundle row a
// profile mounts; the service has nothing to add to it yet.
//
// Later tasks hang three things on `apply(ctx)` here, and nothing else:
// - `webServer`: the single prefix `/vyra-workbench/api` (spec §8.2);
// - `tools.register`: `workbench_list` / `get` / `preview` / `apply` / `undo`;
// - `systemPrompt.section`: the current workbench, so the Agent knows where it is.
// Each is registered through `ctx.inject` + `ctx.effect`, so unmounting the
// bundle removes it again.

/** The package name the market and the record bundles refer to (spec §8). */
export const name = 'dsh-vyra-workbench'

/** No service is required yet; `webServer` is injected by the task that binds the routes. */
export const inject = []

/**
 * Mount the workbench service.
 * @param _ctx - the plugin context; unused until the routes and tools are added.
 */
export function apply(_ctx) {}
