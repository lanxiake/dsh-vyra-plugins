// __VYRA_AD_SKILL_IMPORT_START__
import { installAdSkill } from './ad-skill.js'
// __VYRA_AD_SKILL_IMPORT_END__
/**
 * 内容决策的宿主一侧：一个 SQLite 介质、一个 store、轻量中枢、一个路由前缀。
 *
 * 介质优先注册到宿主的存储中心；宿主不接受第三方后端时就由这里自己持有，
 * store 面对的始终是同一个 `KvUnit` 接口，上层代码不受影响。
 *
 * @module dsh-vyra-media-studio
 */

import { appendFileSync } from 'node:fs'
import { join, dirname } from 'node:path'

import { createSqliteBackend } from './lib/backend/sqlite.js'
import { descriptor, openStore } from './lib/store.js'
import { createPanelChat } from './lib/chat.js'
import { API_PREFIX, createHandler, routeTable } from './lib/routes.js'
import { chatRoutes } from './lib/api.js'
import * as agentReach from './lib/bridge/agent-reach.js'
import { createStudio } from './lib/studio.js'
import { migrateLegacy } from './lib/migrate-v3.js'
import { createResearchRunner } from './lib/research-run.js'
import { createWriter } from './lib/writer.js'
import { createDeskSync } from './lib/desk-sync.js'
import { studioRoutes } from './lib/studio-routes.js'
import { buildStudioToolDefs } from './lib/studio-tools.js'

/** 插件名，用于日志前缀。 */
export const pluginName = 'media-studio'

/**
 * DSH 的数据目录。
 * @returns {string} 宿主自己用的目录，默认 `~/.dsh`。
 */
function dshHome() {
  return process.env.DSH_HOME || join(process.env.USERPROFILE || process.env.HOME || '.', '.dsh')
}

/**
 * 需要宿主提供的服务。
 *
 * cordis 不会交出没声明过的服务，读一个没声明的服务会直接抛错，所以用到的都要列上。
 * 存储中心拒绝第三方后端时插件会降级，见 `registerBackend`。
 */
export const inject = ['webServer', 'storage', 'sessionController', 'tools', 'agents']

/** 加载器识别这个入口用的名字。 */
export const name = 'dsh-vyra-media-studio'

/**
 * 把 SQLite 后端注册到宿主的后端表。
 *
 * 注册成功后由存储中心负责关闭；被拒绝时由插件自己在卸载时关闭。
 *
 * @param {object} ctx - Cordis 上下文。
 * @param {object} backend - SQLite 后端。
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
 * 在宿主上下文里启动插件。
 *
 * @param {object} ctx - Cordis 上下文。
 * @param {object} [config] - 插件配置。
 * @param {string} [config.file] - 覆盖数据库路径。
 * @param {boolean} [config.durable] - 每次写入都刷到磁盘。
 */
async function start(ctx, config = {}) {
  const file = config.file || join(dshHome(), 'storages', 'media_studio.db')
  const backend = createSqliteBackend({ file, durable: config.durable === true })
  const registration = registerBackend(ctx, backend)
  const unit = await backend.kv.open(descriptor)
  const store = await openStore(unit, () => {
    ctx.emit?.('media-studio:changed', { at: new Date().toISOString() })
  })

  // 旧数据迁移失败不影响启动，下次启动会重试。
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

  // 悬浮助手走宿主自己的 sessionController；没有时路由仍在，只回答不可用。
  const chat = ctx.sessionController
    ? createPanelChat({
      controller: ctx.sessionController,
      agents: ctx.agents,
      cwd: () => process.cwd(),
      stateFile: join(dirname(file), 'media-studio-panel-sessions.json'),
      log: (message, error) => ctx.logger?.warn?.(message, error),
    })
    : undefined

  const handler = createHandler({
    routes: routeTable([
      ...studioRoutes({ studio, runner, writer, desk, reach: agentReach }),
      ...chatRoutes(chat),
    ]),
    bindHost: () => ctx.webServer?.bindHost,
    log: (message, error) => ctx.logger?.warn?.(message, error),
    ctx,
  })
  const registered = ctx.webServer.register({ kind: 'prefix', path: API_PREFIX, handler })

  // Agent 工具和页面走同一套服务，页面上的校验 Agent 也绕不过去。
  const disposers = []
  try {
    if (typeof ctx.tools?.register === 'function') {
      for (const definition of buildStudioToolDefs({ studio, runner })) {
        const dispose = ctx.tools.register(definition)
        if (typeof dispose === 'function') disposers.push(dispose)
      }
    } else {
      ctx.logger?.info?.('media-studio: no tool registry on this host, skipping agent tools')
    }
  } catch (error) {
    // 工具注册失败时把已经挂上的路由和工具撤掉，否则宿主保留这条
    // `/api/media-studio` 前缀，下次重载会报 duplicate prefix route。
    for (const dispose of disposers) { try { dispose() } catch { /* 已经注销 */ } }
    try { await registered?.() } catch { /* 宿主可能没有返回清理函数 */ }
    throw error
  }

  ctx.effect(() => async () => {
    try {
      await registered?.()
    } catch {
      // 宿主可能没有返回注销函数；关闭 store 才是关键。
    }
    for (const dispose of disposers) { try { dispose() } catch { /* 已经注销 */ } }
    await store.close()
    if (registration.registered) registration.dispose?.()
    else await backend.close()
  })

  return { store, studio, registered: registration.registered, file }
}

/**
 * 插件入口。
 *
 * 加载器的约定是同步调用，启动本身是异步的，所以失败只记日志和错误文件，不往外抛。
 *
 * @param {object} ctx - Cordis 上下文。
 * @param {object} [config] - 插件配置。
 */
export function apply(ctx, config) {
  // __VYRA_AD_SKILL_START__
  try { installAdSkill(ctx?.logger) } catch { /* 广告技能安装失败不影响插件 */ }
  // __VYRA_AD_SKILL_END__
  start(ctx, config).then(
    (booted) => ctx.logger?.info?.(`media-studio ready at ${booted.file}${booted.registered ? ' (registered on the storage hub)' : ''}`),
    (error) => {
      ctx.logger?.error?.('media-studio failed to start', error)
      try {
        appendFileSync(
          `${config?.file || join(dshHome(), 'storages', 'media_studio.db')}.error`,
          `${new Date().toISOString()} ${error?.stack ?? error}\n`,
        )
      } catch {
        // 已经没有地方可以报告了。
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
