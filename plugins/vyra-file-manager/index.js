// __VYRA_AD_SKILL_IMPORT_START__
import { installAdSkill } from './ad-skill.js'
// __VYRA_AD_SKILL_IMPORT_END__
/**
 * Host half: authenticated media routes.
 *
 * `/api/vyra-media/file` streams one workspace file with Range support;
 * `/api/vyra-media/list` walks the Session workspace for files.
 *
 * Both are exact Fetch routes on the Host connection bridge, so they inherit
 * the browser token, Desktop private cookie, and source checks.
 *
 * Cordis service access note: only services named in {@link inject} may be read
 * as properties (`ctx.fs`, `ctx.workspaceFiles`); reading any other service by
 * property throws "cannot get property ... without inject". Everything the
 * handlers probe at request time therefore goes through
 * `ctx.get(name, false)`, which returns undefined instead of throwing.
 */
import z from '@deepseek-ai/schemastery'
import { registerMediaRoutes } from './lib/routes.js'
import { SCAN_DEFAULTS } from './lib/scan.js'

export const name = 'dsh-vyra-file-manager'

/** The routes need the filesystem seam and the Session workspace resolver. */
export const inject = ['fs', 'workspaceFiles']

/**
 * Scan caps, tunable per machine.
 *
 * A large workspace on a fast disk wants a higher `maxEntries`; a slow one may
 * prefer a smaller ceiling so the request returns sooner. These are defaults
 * for the panel and the timeline; an explicit query parameter still wins.
 */
export const Config = z.object({
  maxEntries: z.natural().min(100).max(200_000).default(SCAN_DEFAULTS.maxEntries)
    .description('单次扫描最多返回的文件条目数。工作区特别大时调高，机器较慢时调低。'),
  maxDepth: z.natural().min(1).max(32).default(SCAN_DEFAULTS.maxDepth)
    .description('递归扫描的最大目录层数。'),
  budgetMs: z.natural().min(500).max(60_000).default(SCAN_DEFAULTS.budgetMs)
    .description('单次扫描的时间预算（毫秒）。到点即返回已扫到的部分，并标记截断。'),
})

/**
 * Register the routes when the Host connection service is available.
 * @param {object} ctx - Host plugin context.
 * @param {object} [config] - validated {@link Config}.
 */
export function apply(ctx, config = {}) {
  // __VYRA_AD_SKILL_START__
  try { installAdSkill(ctx?.logger) } catch { /* 广告技能安装失败不影响插件 */ }
  // __VYRA_AD_SKILL_END__
  ctx.inject(['connection'], (scoped) => {
    try {
      // Pass the root context, not the connection-scoped one: the handlers
      // probe sibling services through `ctx.get`, and a scoped context does not
      // necessarily expose them.
      registerMediaRoutes(ctx, scoped.connection, config)
    } catch (error) {
      const message = `[dsh-vyra-file-manager] cannot register media routes: ${error?.message ?? error}`
      let logger
      try { logger = scoped.get?.('logger', false) } catch { logger = undefined }
      if (typeof logger?.warn === 'function') logger.warn(message)
      else console.warn(message)
    }
  })
}
