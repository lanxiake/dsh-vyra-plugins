/**
 * The host half of the media studio: one SQLite medium, one store, one service,
 * one route prefix.
 *
 * The medium is mounted on the host's storage hub when the hub accepts a new
 * backend, so the storage layer sees this plugin's data exactly as it sees any
 * other domain's. When the hub does not offer `mount`, the backend is held here
 * instead — the store still talks to the same `KvUnit` interface, so nothing
 * above this file changes either way.
 *
 * @module dsh-vyra-media-studio
 */

import { appendFileSync } from 'node:fs'
import { join } from 'node:path'

import { createSqliteBackend } from './lib/backend/sqlite.js'
import { descriptor, openStore } from './lib/store.js'
import { createService } from './lib/service.js'
import { API_PREFIX, createHandler } from './lib/routes.js'
import { buildRoutes } from './lib/api.js'
import * as agentReach from './lib/bridge/agent-reach.js'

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
 * `webServer` is where the routes are registered. The storage hub is read
 * opportunistically through `ctx.storage`, which is why it is absent here: a
 * missing hub only changes where the backend is held, not whether the plugin
 * runs.
 */
export const inject = ['webServer']

/**
 * The plugin name the loader uses for this entry.
 */
export const name = 'dsh-vyra-media-studio'

/**
 * Mount the backend on the host's storage hub when possible.
 *
 * The hub's `mount` belongs to the host; a third-party plugin may or may not be
 * allowed to register a backend there. Both outcomes are normal, so neither one
 * is treated as a failure — the caller only needs to know whether it must close
 * the backend itself.
 *
 * @param {object} ctx - the Cordis context.
 * @param {object} backend - the SQLite backend.
 * @returns {{ mounted: boolean, unmount?: () => void }}
 */
function mountBackend(ctx, backend) {
  const hub = ctx.storage
  if (!hub || typeof hub.mount !== 'function') return { mounted: false }
  try {
    const unmount = hub.mount('sqlite', backend)
    return { mounted: true, unmount: typeof unmount === 'function' ? unmount : undefined }
  } catch (error) {
    ctx.logger?.info?.('media-studio: the storage hub refused a backend, holding it locally', error)
    return { mounted: false }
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
  // A trace is cheap, capped, and the only way to see a boot that happens
  // inside the host process; it is on by default until the loader is proven.
  const trace = config.trace === false ? () => {} : (step, extra) => {
    try {
      appendFileSync(`${file}.trace`, `${new Date().toISOString()} ${step} ${extra ? JSON.stringify(extra) : ''}\n`)
    } catch {
      // Diagnostics must never break the boot they are tracing.
    }
  }
  trace('start', { file })
  const backend = createSqliteBackend({ file, durable: config.durable === true })
  const mounting = mountBackend(ctx, backend)
  trace('backend-created', { mounted: mounting.mounted })

  const unit = await backend.kv.open(descriptor)
  trace('unit-opened')
  const store = await openStore(unit, () => {
    // The client polls less and redraws sooner when it knows a write happened.
    ctx.emit?.('media-studio:changed', { at: new Date().toISOString() })
  })
  trace('store-opened', { accounts: store.rows('accounts').length })
  const service = createService(store)

  const bindHost = () => ctx.webServer?.bindHost
  const handler = createHandler({
    routes: buildRoutes(service, agentReach),
    bindHost,
    log: (message, error) => ctx.logger?.warn?.(message, error),
  })

  const registered = ctx.webServer.register({
    kind: 'prefix',
    path: API_PREFIX,
    handler,
  })

  ctx.effect(() => async () => {
    try {
      await registered?.()
    } catch {
      // The host may not return a disposer; closing the store is what matters.
    }
    await store.close()
    if (mounting.mounted) mounting.unmount?.()
    // When the hub owns the backend it closes it; otherwise we do.
    if (!mounting.mounted) await backend.close()
  })

  ctx.logger?.info?.(`media-studio ready at ${file}${mounting.mounted ? ' (mounted on the storage hub)' : ''}`)

  return { store, service, mounted: mounting.mounted, file }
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
  inject: ['webServer'],
  name: 'dsh-vyra-media-studio',
  apply,
}