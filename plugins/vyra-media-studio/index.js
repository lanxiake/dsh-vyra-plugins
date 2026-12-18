/**
 * The host half of the media studio: one SQLite medium, one store, one service,
 * one route prefix.
 *
 * The medium is registered on the host's storage hub when the hub accepts a new
 * backend, so the storage layer sees this plugin's data exactly as it sees any
 * other domain's. When the hub does not offer `mount`, the backend is held here
 * instead — the store still talks to the same `KvUnit` interface, so nothing
 * above this file changes either way.
 *
 * @module dsh-vyra-media-studio
 */

import { appendFileSync } from 'node:fs'
import { join, dirname } from 'node:path'

import { createSqliteBackend } from './lib/backend/sqlite.js'
import { descriptor, openStore } from './lib/store.js'
import { createService } from './lib/service.js'
import { attachPipeline } from './lib/pipeline.js'
import { createProbe } from './lib/probe.js'
import { createPanelChat } from './lib/chat.js'
import { createLogin } from './lib/login.js'
import { API_PREFIX, createHandler, routeTable } from './lib/routes.js'
import { DOWNLOAD_PREFIX, createMediaHandler } from './lib/media.js'
import { routesFor } from './lib/api.js'
import { createStudio } from './lib/studio.js'
import { migrateLegacy } from './lib/migrate-v3.js'
import { createResearchRunner } from './lib/research-run.js'
import { createWriter } from './lib/writer.js'
import { createDeskSync } from './lib/desk-sync.js'
import { studioRoutes } from './lib/studio-routes.js'
import * as agentReach from './lib/bridge/agent-reach.js'
import { buildToolDefs } from './lib/tool-defs.js'
import { buildStudioToolDefs } from './lib/studio-tools.js'

/** The plugin name, used for the log prefix and the route tag. */
export const pluginName = 'media-studio'

/**
 * Resolve the DSH home directory.
 * @returns {string} the home the host itself uses, or `~/.dsh`.
 */
function dshHome() {
  return process.env.DSH_HOME || join(process.env.USERPROFILE || process.env.HOME || '.', '.dsh')
}

/**
 * The services this host half needs from the host.
 *
 * Both are declared because cordis refuses to hand over a service it was not
 * told about, and reading an undeclared one throws at access time rather than
 * returning `undefined`. The storage hub is always present in a desktop profile
 * — it is what the session and workspace domains already run on — so declaring
 * it required costs nothing and keeps the mount attempt honest.
 *
 * The plugin degrades rather than breaks when the hub refuses a third-party
 * backend: see `registerBackend`.
 */
export const inject = ['webServer', 'storage', 'sessionController', 'tools', 'agents']

/**
 * The plugin name the loader uses for this entry.
 */
export const name = 'dsh-vyra-media-studio'

/**
 * Register the SQLite backend under the host's backend table.
 *
 * The hub keeps named backends side by side (`storage.backend.register`), which
 * is the right seam here: our medium is a backend, not a data form. Registering
 * means the hub owns the lifetime and closes it on shutdown, so the caller only
 * closes the backend itself when the registration was refused.
 *
 * `mount` is deliberately not used: it mounts a *data form* onto the hub, and
 * this plugin brings none.
 *
 * @param {object} ctx - the Cordis context.
 * @param {object} backend - the SQLite backend.
 * @returns {{ registered: boolean, dispose?: () => void }}
 */
function registerBackend(ctx, backend) {
  const registry = ctx.storage?.backend
  if (!registry || typeof registry.register !== 'function') return { registered: false }
  try {
    const dispose = registry.register('sqlite', backend)
    return { registered: true, dispose: typeof dispose === 'function' ? dispose : undefined }
  } catch (error) {
    ctx.logger?.info?.('media-studio: the storage hub refused the backend, holding it locally', error)
    return { registered: false }
  }
}

/**
 * Boot the studio on a host context.
 *
 * @param {object} ctx - the Cordis context.
 * @param {object} [config] - the plugin's configuration.
 * @param {string} [config.file] - override the database path.
 * @param {boolean} [config.durable] - flush every write to the OS.
 */
async function start(ctx, config = {}) {
  const file = config.file || join(dshHome(), 'storages', 'media_studio.db')
  /** 
   * A boot trace, off unless asked for.
   *
   * It earned its place while the loader behaviour was being found out; now
   * that boot is proven, writing a file into the user's storage directory on
   * every start is noise. `config.trace: true` turns it back on.
   */
  const trace = config.trace === true ? (step, extra) => {
    try {
      appendFileSync(`${file}.trace`, `${new Date().toISOString()} ${step} ${extra ? JSON.stringify(extra) : ''}\n`)
    } catch {
      // Diagnostics must never break the boot they are tracing.
    }
  } : () => {}
  trace('start', { file })
  const backend = createSqliteBackend({ file, durable: config.durable === true })
  const registration = registerBackend(ctx, backend)
  trace('backend-created', { registered: registration.registered })

  const unit = await backend.kv.open(descriptor)
  trace('unit-opened')
  const store = await openStore(unit, () => {
    // The client polls less and redraws sooner when it knows a write happened.
    ctx.emit?.('media-studio:changed', { at: new Date().toISOString() })
  })
  trace('store-opened', { accounts: store.rows('accounts').length })
  const service = createService(store)
  // The four joins that make the loop closed (采集 / 研究 / 加工 / 发布包) live in
  // their own module and are composed onto the same object, so a page, a route
  // and an agent tool all hit identical rules rather than three near-copies.
  //
  // The probe is bound here because only the host knows where this profile keeps
  // its skills and plugins; the pipeline itself must not assume.
  //
  // Agent Reach is asked once, at boot, and the answer cached: `probe` shells out
  // to a CLI, while `availabilityOf` runs synchronously while rendering a page.
  // Looking it up per render would spawn a process per page view.
  const profileRoot = process.env.DSH_PROFILE_DIR || join(dshHome(), 'profiles', 'desktop')
  let reachInstalled
  try {
    reachInstalled = (await agentReach.probe())?.installed
  } catch {
    // A failed probe answers `undefined`, which the UI shows as "could not tell"
    // rather than as "not installed".
    reachInstalled = undefined
  }
  const probe = createProbe({
    home: dshHome(),
    profileRoot,
    hasReach: () => reachInstalled,
  })
  Object.assign(service, attachPipeline(store, service, agentReach, probe))

  // 轻量中枢：灵感、作品、经验、设置。旧数据迁移失败不影响启动，下次启动会重试。
  const studio = createStudio(store)
  try {
    const migrated = await migrateLegacy(store, studio)
    if (!migrated.skipped) ctx.logger?.info?.('media-studio: migrated legacy data', migrated)
  } catch (error) {
    ctx.logger?.warn?.('media-studio: legacy migration failed, will retry on next start', error)
  }
  const runner = createResearchRunner({ store, works: studio.works, settings: studio.settings, reach: agentReach, ctx })
  await runner.recoverInterrupted()
  const writer = createWriter({ works: studio.works, settings: studio.settings, lessons: studio.lessons, ctx })
  const desk = createDeskSync({ works: studio.works, settings: studio.settings })

  const bindHost = () => ctx.webServer?.bindHost

  /**
   * Where downloaded media lands.
   *
   * One folder for the whole workspace, beside the plugin's database, so a file
   * the reader just downloaded can be found again without searching. The daemon
   * keeps the database in `~/.dsh`-adjacent storage; this mirrors that choice
   * rather than inventing a second location.
   */
  const downloadDir = () => join(ctx.webServer?.dataDir ?? process.cwd(), 'media-studio-downloads')

  // The bridge object handed to the routes: the Agent Reach surface plus the one
  // extra thing the download route needs.
  const reach = { ...agentReach, downloadDir }

  // The floating panel talks to a real DSH Session through the host's own
  // `sessionController`. When the host has none (a stripped build), the routes
  // still exist and answer "unavailable", so the panel degrades to a message
  // rather than to a broken button.
  const chat = createPanelChat({
    controller: ctx.sessionController,
    agents: ctx.agents,
    cwd: () => process.cwd(),
    stateFile: join(dirname(file), 'media-studio-panel-sessions.json'),
    log: (message, error) => ctx.logger?.warn?.(message, error),
  })
  const handler = createHandler({
    routes: routeTable([
      ...studioRoutes({ studio, runner, writer, desk, reach: agentReach }),
      ...routesFor(
        service,
        reach,
        ctx.sessionController ? chat : undefined,
        // 扫码登录 owns a long-lived browser process, so it lives for the whole
        // plugin lifetime rather than per request.
        createLogin({ log: (message) => ctx.logger?.info?.(`media-studio: ${message}`) }),
      ),
    ]),
    bindHost,
    log: (message, error) => ctx.logger?.warn?.(message, error),
    // The AI-assisted search routes read the model through the context, which
    // is the only way to reach `llm` and `agentDefaultModel`. Passing it here
    // keeps the route table itself free of host plumbing.
    ctx,
  })

  // The API goes first. The host matches a prefix registration in the order the
  // plugin registered them, and this is the route every page depends on; a
  // second prefix mounted before it would take requests meant for it.
  const registered = ctx.webServer.register({
    kind: 'prefix',
    path: API_PREFIX,
    handler,
  })

  /**
   * Serve what was downloaded, so the reader can play a saved video.
   *
   * The route handler cannot answer with bytes, and a `file://` URL is blocked
   * from a page, so the video the reader just downloaded would otherwise be a
   * filename. This serves that one folder, read-only, with range support.
   */
  const media = ctx.webServer.register({
    kind: 'prefix',
    path: DOWNLOAD_PREFIX,
    handler: createMediaHandler({
      root: downloadDir,
      bindHost,
      log: (message, error) => ctx.logger?.warn?.(message, error),
    }),
  })

  // The agent tools go through the same service the pages use, so a rule the
  // form enforces is a rule the agent cannot step around.
  //
  // `tools` is declared in `inject` above: on this host an undeclared service
  // throws on read, which aborted this whole `start()` before anything knew.
  const disposers = []
  try {
    if (typeof ctx.tools?.register === 'function') {
      // 第一阶段新旧并存：旧页面还在用的采集、热点和排班工具继续注册，
      // 第二阶段清理旧页面时和 lib/tools.js 一起删掉。
      const definitions = [
        ...buildStudioToolDefs({ studio, runner }),
        ...buildToolDefs(service, agentReach, ctx),
      ]
      for (const definition of definitions) {
        const dispose = ctx.tools.register(definition)
        if (typeof dispose === 'function') disposers.push(dispose)
      }
    } else {
      ctx.logger?.info?.('media-studio: no tool registry on this host, skipping agent tools')
    }
  } catch (error) {
    // 工具注册失败时把已经挂上的路由和工具撤掉，否则宿主保留这条
    // `/api/media-studio` 前缀，下次重载会报 duplicate prefix route。
    for (const dispose of disposers) { try { dispose() } catch { /* already gone */ } }
    try { await registered?.() } catch { /* 宿主可能没有返回清理函数 */ }
    try { await media?.() } catch { /* 同上 */ }
    throw error
  }

  ctx.effect(() => async () => {
    try {
      await registered?.()
    } catch {
      // The host may not return a disposer; closing the store is what matters.
    }
    try {
      await media?.()
    } catch {
      // Same contract as above.
    }
    for (const dispose of disposers) { try { dispose() } catch { /* already gone */ } }
    await store.close()
    // The hub closes a backend it owns; when it refused the registration we do.
    if (registration.registered) registration.dispose?.()
    else await backend.close()
  })

  ctx.logger?.info?.(`media-studio ready at ${file}${registration.registered ? ' (registered on the storage hub)' : ''}`)

  return { store, service, studio, registered: registration.registered, file }
}

/**
 * The plugin's entry point.
 *
 * The loader calls this with the host context; `inject` above guarantees
 * `webServer` exists by the time it runs.
 */
export function apply(ctx, config) {
  // `start` is async because opening a medium is; the loader's own contract is
  // synchronous, so a boot failure is reported rather than thrown at it.
  start(ctx, config).then(
    (booted) => ctx.logger?.info?.(`media-studio ready at ${booted.file}`),
    (error) => {
      ctx.logger?.error?.('media-studio failed to start', error)
      try {
        appendFileSync(
          `${config?.file || join(dshHome(), 'storages', 'media_studio.db')}.error`,
          `${new Date().toISOString()} ${error?.stack ?? error}\n`,
        )
      } catch {
        // Nothing left to report to.
      }
    },
  )
  return undefined
}

export default {
  inject,
  name: 'dsh-vyra-media-studio',
  apply,
}