# 内容决策轻量重构 第三阶段：删除旧代码与文档收尾 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 删掉八步闭环的旧后端、旧页面、旧工具和旧测试，只留下轻量中枢；更新 README、详情页文档、版本号和插件市场索引，并在真实 DSH 里完成验收。

**Architecture:** `index.js` 只挂一个前缀（`/api/media-studio`），路由表由 `studioRoutes`（轻量中枢）和 `chatRoutes`（悬浮助手）拼成。旧表保留在 `TABLES` 里，但改成宽松校验，只为让迁移还能读到旧数据；所有旧的业务模块删除。

**Tech Stack:** Node.js ≥ 20（`node:sqlite`、`node:test`）、esbuild、仓库根目录的 pnpm 脚本。

**前置条件:** 第一、二阶段全部完成，`npm test` 通过，并且已经在 DSH 里按第二阶段 Task 16 Step 5 验收过。

**Spec:** `docs/superpowers/specs/2026-12-18-media-studio-lite-design.md` 第 11 节（迁移）、第 12 节（代码结构）、第 14 节（风险）。

## 全局约束

- 插件内命令在 `plugins/vyra-media-studio` 下执行，仓库级命令在仓库根目录执行（PowerShell）。
- 删除文件一律用 `git rm`，方便回看。
- 每删一批，先跑本任务写明的检查，再提交。
- 中文文案仍受 `scripts/audit-copy.mjs` 约束（不用 `——`，不用 `A · B`，不让「系统」当主语）。
- 每个函数都写函数级注释。

## 删除清单

| 类别 | 文件 |
| --- | --- |
| 旧业务模块 | `lib/service.js`、`lib/discoveries.js`、`lib/teardowns.js`、`lib/ideas.js`、`lib/drafts.js`、`lib/publish.js`、`lib/attribution.js`、`lib/housekeeping.js`、`lib/trends.js`、`lib/pipeline.js`、`lib/patterns.js`、`lib/packaging.js`、`lib/schedule.js`、`lib/collect.js`、`lib/collector.js`、`lib/providers.js`、`lib/probe.js`、`lib/login.js`、`lib/media.js`、`lib/tools.js`、`lib/tool-defs.js`、`lib/rules/account.js`、`lib/rules/references.js`、`lib/bridge/parsehub.js`、`lib/bridge/parsehub-cookie.js` |
| 旧测试 | `test/account-rules.test.mjs`、`test/attribution.test.mjs`、`test/bridge-social-cli.test.mjs`、`test/closed-loop.e2e.test.mjs`、`test/discoveries.test.mjs`、`test/drafts.test.mjs`、`test/feed.test.mjs`、`test/housekeeping.test.mjs`、`test/media.test.mjs`、`test/multi-platform.test.mjs`、`test/pipeline.test.mjs`、`test/providers.test.mjs`、`test/publish.test.mjs`、`test/schedule.test.mjs`、`test/teardowns-ideas.test.mjs`、`test/tools.test.mjs`、`test/discovery-routes.mjs`、`test/login-routes.mjs`、`test/probe-handler.mjs`、`test/host-*.mjs`（11 个）、`test/live-parsehub.mjs`、`test/live-parsehub-cookie.mjs`、`test/e2e-slice1.mjs` |
| 旧脚本 | `scripts/bridge-social-cli.mjs`、`scripts/live-run.mjs`、`scripts/repro.mjs`、`scripts/login_worker.py` |
| 旧页面 | `client/pages/` 下的 `account.js`、`assets.js`、`calendar.js`、`discover.js`、`drafts.js`、`hot.js`、`ideas.js`、`loop.js`、`packages.js`、`reach.js`、`research.js`、`review.js`、`teardown.js`、`today.js`、`trash.js` |

保留：`lib/backend/`、`lib/bridge/agent-reach.js`、`lib/bridge/media-desk.js`、`lib/chat.js`、`lib/fence.js`、`lib/routes.js`、`lib/schema.js`、`lib/store.js`、`lib/domain.js`、`lib/research.js`、`lib/ai-filter.js`，以及第一阶段新增的全部模块；测试保留 `ai-filter`、`chat`、`client-build`、`client-bundle`、`durability`、`research`、`routes`、`search-hygiene`、`sqlite-backend`、`e2e` 和全部 `lite-*`；手动脚本保留 `agent-reach-shapes.mjs`、`live-agent-reach.mjs`、`live-stats.mjs`。

---

### Task 17: 后端瘦身

**Files:**
- Create: `test/lite-chat-routes.test.mjs`
- Rewrite: `lib/api.js`
- Create: `test/e2e-lite.mjs`
- Modify: `test/e2e.test.mjs`
- Rewrite: `index.js`
- Modify: `lib/domain.js`、`lib/research.js`、`lib/bridge/media-desk.js`、`test/routes.test.mjs`
- Delete: 删除清单中的「旧业务模块」「旧测试」「旧脚本」

**Interface Contract:**
- Consumes: `createPanelChat(...)` 返回的 `chat`（`state(key, title)`、`send(key, title, text)`、`stop(key)`、`reset(key)`、`list(key)`、`use(key, sessionId)`）；`studioRoutes`、`buildStudioToolDefs`（第一阶段）
- Produces:
  - `lib/api.js`：`CHAT_KEY = 'studio'`、`CHAT_TITLE = '内容决策'`、`chatRoutes(chat): Array<[method, path, handler]>`
  - `lib/domain.js`：`LEGACY_TABLES: string[]`；`TABLES` 中旧表全部是宽松校验

- [ ] **Step 1: 写聊天路由的失败测试**

`test/lite-chat-routes.test.mjs`：

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { CHAT_KEY, CHAT_TITLE, chatRoutes } from '../lib/api.js'

/** 路由表转成「方法 路径」到 handler 的映射。 */
function table(chat) {
  return Object.fromEntries(chatRoutes(chat).map(([method, path, handler]) => [`${method} ${path}`, handler]))
}

test('chat routes · 六条路由都在', () => {
  assert.deepEqual(Object.keys(table(undefined)).sort(), [
    'GET /chat/sessions', 'GET /chat/state', 'POST /chat/reset', 'POST /chat/send', 'POST /chat/stop', 'POST /chat/use',
  ])
})

test('chat routes · 没有会话服务时如实回答不可用', async () => {
  for (const handler of Object.values(table(undefined))) {
    const answer = await handler({ body: {}, query: {} })
    assert.equal(answer.ok, false)
    assert.equal(answer.unavailable, true)
  }
})

test('chat routes · 所有调用都落在同一个固定会话上', async () => {
  const seen = []
  const record = (name) => async (...args) => { seen.push([name, ...args]); return { ok: true } }
  const chat = {
    state: record('state'), send: record('send'), stop: record('stop'),
    reset: record('reset'), list: record('list'), use: record('use'),
  }
  const routes = table(chat)
  await routes['GET /chat/state']({ query: {} })
  await routes['POST /chat/send']({ body: { text: '你好' } })
  await routes['POST /chat/use']({ body: { sessionId: 's1' } })
  await routes['POST /chat/stop']({ body: {} })
  assert.deepEqual(seen, [
    ['state', CHAT_KEY, CHAT_TITLE],
    ['send', CHAT_KEY, CHAT_TITLE, '你好'],
    ['use', CHAT_KEY, 's1'],
    ['stop', CHAT_KEY],
  ])
})

test('chat routes · 会话服务抛错时变成可读的失败', async () => {
  const chat = { state: async () => { throw new Error('会话断了') } }
  const answer = await table(chat)['GET /chat/state']({ query: {} })
  assert.deepEqual(answer, { ok: false, errors: ['会话断了'] })
})
```

- [ ] **Step 2: 运行测试，确认失败**

Run: `node --test test/lite-chat-routes.test.mjs`
Expected: FAIL，报错 `The requested module '../lib/api.js' does not provide an export named 'CHAT_KEY'`。

- [ ] **Step 3: 重写 `lib/api.js`**

整个文件替换为：

```js
/**
 * 悬浮助手的路由。
 *
 * 面板是一扇通往真实 DSH 会话的窗口：读记录、发消息、停止、重来、列出历史会话、
 * 切换会话。轻量版只有一个工作区，所以所有调用都落在同一个固定的会话键上。
 * 宿主没有 `sessionController` 时 `chat` 为空，每条路由都如实回答不可用，
 * 面板据此显示说明，而不是在发送时才报错。
 *
 * @module dsh-vyra-media-studio/lib/api
 */

/** 面板会话在 chat 状态文件里的键。 */
export const CHAT_KEY = 'studio'

/** 新建会话时用的标题。 */
export const CHAT_TITLE = '内容决策'

/** 宿主没有会话服务时的统一回答。 */
const NO_CHAT = {
  ok: false,
  unavailable: true,
  errors: ['这个宿主没有提供会话服务，浮层对话暂时不可用'],
}

/**
 * 调一次会话服务；服务缺失或抛错都变成可读的失败。
 * @param {object | undefined} chat
 * @param {(chat: object) => Promise<object>} run
 */
async function chatCall(chat, run) {
  if (!chat) return NO_CHAT
  try {
    return await run(chat)
  } catch (error) {
    return { ok: false, errors: [String(error?.message ?? error)] }
  }
}

/**
 * 生成聊天路由表。
 * @param {object | undefined} chat - `createPanelChat` 的返回值；宿主没有会话服务时传 `undefined`。
 * @returns {Array<[string, string, Function]>}
 */
export function chatRoutes(chat) {
  return [
    ['GET', '/chat/state', () => chatCall(chat, (c) => c.state(CHAT_KEY, CHAT_TITLE))],
    ['POST', '/chat/send', ({ body }) => chatCall(chat, (c) => c.send(CHAT_KEY, CHAT_TITLE, body?.text))],
    ['POST', '/chat/stop', () => chatCall(chat, (c) => c.stop(CHAT_KEY))],
    ['POST', '/chat/reset', () => chatCall(chat, (c) => c.reset(CHAT_KEY))],
    ['GET', '/chat/sessions', () => chatCall(chat, (c) => c.list(CHAT_KEY))],
    ['POST', '/chat/use', ({ body }) => chatCall(chat, (c) => c.use(CHAT_KEY, body?.sessionId))],
  ]
}
```

- [ ] **Step 4: 运行测试，确认通过**

Run: `node --test test/lite-chat-routes.test.mjs`
Expected: PASS（4 个用例）。

- [ ] **Step 5: 写新的端到端脚本 `test/e2e-lite.mjs`**

```js
/**
 * 端到端冒烟：用最小宿主上下文启动插件，走一遍浏览器会走的路径，
 * 再重启一次，确认数据还在。
 */

import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'

import { apply } from '../index.js'

const root = mkdtempSync(join(tmpdir(), 'ms-e2e-lite-'))
const file = join(root, 'studio.db')
const API = '/api/media-studio'

/** 刚好够 `apply` 用的宿主上下文：没有存储中心、没有会话服务。 */
function makeContext() {
  const routes = []
  return {
    routes,
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    storage: undefined,
    emit: () => {},
    effect() { return () => {} },
    webServer: {
      bindHost: '127.0.0.1:53801',
      register({ kind, path, handler }) {
        routes.push({ kind, prefix: path, handler })
        return async () => {}
      },
    },
  }
}

/** 构造一个和浏览器请求一样的可读流。 */
function request(method, path, body) {
  const stream = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  stream.method = method
  stream.url = path
  stream.headers = { host: '127.0.0.1:53801', origin: 'http://127.0.0.1:53801', 'content-type': 'application/json' }
  stream.destroy = () => {}
  return stream
}

/** 调一次接口，返回状态码和解析后的 JSON。 */
async function call(ctx, method, path, body) {
  const state = { status: 0, body: '' }
  const res = { writeHead(status) { state.status = status }, end(text) { state.body = text } }
  await ctx.routes[0].handler(request(method, path, body), res)
  return { status: state.status, ...JSON.parse(state.body || '{}') }
}

/** 启动插件并等路由注册上。 */
async function boot() {
  const ctx = makeContext()
  apply(ctx, { file })
  for (let attempt = 0; attempt < 100 && ctx.routes.length === 0; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  return ctx
}

/** 打印一条检查结果，失败时把退出码设成 1。 */
const check = (label, condition, detail) => {
  if (!condition) {
    console.error(`FAIL ${label}`, detail ?? '')
    process.exitCode = 1
  } else {
    console.log(`ok   ${label}`)
  }
}

try {
  const ctx = await boot()
  check('plugin boots and creates the database file', existsSync(file))
  check('registers only the API prefix', ctx.routes.length === 1 && ctx.routes[0].prefix === API)

  const empty = await call(ctx, 'GET', `${API}/overview`)
  check('overview answers on an empty workspace', empty.ok === true && empty.counts.inspirations === 0, empty)

  const idea = await call(ctx, 'POST', `${API}/inspirations`, { text: '用 AI 写周报', tags: '效率' })
  check('records an idea', idea.ok === true && idea.item.tags[0] === '效率', idea)

  const work = await call(ctx, 'POST', `${API}/inspirations/${idea.item.id}/work`, {})
  check('turns it into a work', work.ok === true && work.item.topic === '用 AI 写周报', work)

  const edited = await call(ctx, 'PATCH', `${API}/works/${work.item.id}`, { body: '第一段' })
  check('writing a body moves it to drafting', edited.item?.stage === 'drafting', edited)

  const reviewed = await call(ctx, 'POST', `${API}/works/${work.item.id}/review`, { platform: '小红书', metrics: { views: '320' } })
  check('saving a review publishes it', reviewed.item?.stage === 'published' && reviewed.item.review.metrics.views === 320, reviewed)

  const lesson = await call(ctx, 'POST', `${API}/lessons`, { text: '标题带数字效果更好', kind: 'keep' })
  check('keeps a lesson', lesson.ok === true, lesson)

  const chat = await call(ctx, 'GET', `${API}/chat/state`)
  check('chat says it is unavailable without a session service', chat.ok === false && chat.unavailable === true, chat)

  const refused = await call(ctx, 'GET', `${API}/nope`)
  check('unknown route answers 404', refused.status === 404)

  const second = await boot()
  const after = await call(second, 'GET', `${API}/overview`)
  check('data survives a restart', after.counts?.inspirations === 1 && after.counts.published === 1 && after.counts.lessons === 1, after)
} finally {
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  } catch {
    // Windows 可能还占着 WAL 文件，留给系统清理。
  }
}
```

然后把 `test/e2e.test.mjs` 中的

```js
const SCRIPTS = ['e2e-slice1.mjs']
```

改为

```js
const SCRIPTS = ['e2e-lite.mjs']
```

（断言里的 `/ok {3}data survives a restart/` 不用改，新脚本沿用了这条标签。）

- [ ] **Step 6: 重写 `index.js`**

整个文件替换为：

```js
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
  if (typeof ctx.tools?.register === 'function') {
    for (const definition of buildStudioToolDefs({ studio, runner })) {
      const dispose = ctx.tools.register(definition)
      if (typeof dispose === 'function') disposers.push(dispose)
    }
  } else {
    ctx.logger?.info?.('media-studio: no tool registry on this host, skipping agent tools')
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
```

说明：`config.trace` 启动追踪和下载文件前缀 `/api/media-studio-files` 随旧阅读器一起去掉。

- [ ] **Step 7: 精简 `lib/domain.js`**

1）把文件开头的模块注释（第 1–18 行）替换为：

```js
/**
 * 领域声明：插件拥有的每张表，以及每条记录允许的形状。
 *
 * store 在写入前和打开介质时都会按这里的 schema 校验，缺失字段按默认值补齐，
 * 所以读到的记录总是完整的。
 *
 * v3 的四张表（灵感、作品、经验、设置）是现在真正在用的数据。八步闭环时代的
 * 旧表只保留表名和宽松校验，让 `migrate-v3.js` 还能读到旧数据；不会再有代码写它们。
 *
 * @module dsh-vyra-media-studio/domain
 */
```

2）把 import 改为：

```js
import { array, boolean, minInteger, nonEmpty, nullable, object, oneOf, record, string } from './schema.js'
```

3）删除从 `/** The three angles a topic may take. */`（`export const angleType`）开始，到 `const feedSchema = object({ ... })` 结束（紧挨着 `/** 设置表里唯一那一行的 id。 */` 之前）的整段旧 schema。

4）在 `/** 设置表里唯一那一行的 id。 */` 之前插入：

```js
/**
 * v2 留下的旧表名。
 *
 * 表名必须保留：介质打开时按 descriptor 的表清单加载数据，旧库里这些表还有数据，
 * 迁移要读它们。校验放宽成「任何对象」，因为已经没有代码会往里写。
 */
export const LEGACY_TABLES = [
  'accounts', 'personas', 'angles', 'hooks', 'series', 'sources', 'discoveries', 'research', 'findings',
  'teardowns', 'materials', 'ideas', 'drafts', 'packages', 'publishes', 'attributions', 'feeds', 'trash',
]

/** 旧表的宽松校验：只要是对象就接受。 */
const legacyRow = record(() => [])
```

5）把 `TABLES` 整段替换为：

```js
/** 领域里的全部表；旧表在前，只读不写。 */
export const TABLES = {
  ...Object.fromEntries(LEGACY_TABLES.map((table) => [table, legacyRow])),
  inspirations: inspirationSchema,
  works: workSchema,
  lessons: lessonSchema,
  settings: settingsSchema,
}
```

6）把 `DOMAIN_VERSION` 上方注释的最后两行改为：

```js
 * 3 added `inspirations`, `works`, `lessons` and `settings` for the lite
 * workspace. The v2 tables keep their names with a permissive schema so their
 * rows can still be migrated; nothing writes to them any more.
```

`DOMAIN_VERSION` 保持 `3`：表清单没变，只是校验放宽，不需要升版本。

- [ ] **Step 8: 精简 `lib/research.js` 和 `lib/bridge/media-desk.js`**

`lib/research.js`：删除从 `const ATTENTION_LABELS = {` 上方那段 JSDoc 注释（以「注意：本模块只负责「研究页的问答」这条路」为内容的注释块）开始，到文件末尾的全部内容（包括 `labelOf` 和 `export { MIN_SAMPLE, minePatterns, ratiosOf, topFinding } from './patterns.js'` 及其后的注释）。

`lib/bridge/media-desk.js`：删除 `draftIdFromTags`、`writingPack`、`dispatchRequest` 三个导出函数（连同各自上方的 JSDoc）。保留 `LINK_PREFIX`、`stateFile`、`readDesk`、`deskStatus`、`linkTag`、`findItem`、`collectFromItem`、`workPack`。删完后如果有只被这三个函数用到的常量或辅助函数，一并删掉。

Run: `node --check lib/research.js; node --check lib/bridge/media-desk.js`
Expected: 没有输出（语法正确）。

- [ ] **Step 9: 删除旧模块、旧测试、旧脚本**

```powershell
git rm lib/service.js lib/discoveries.js lib/teardowns.js lib/ideas.js lib/drafts.js lib/publish.js lib/attribution.js lib/housekeeping.js lib/trends.js lib/pipeline.js lib/patterns.js lib/packaging.js lib/schedule.js lib/collect.js lib/collector.js lib/providers.js lib/probe.js lib/login.js lib/media.js lib/tools.js lib/tool-defs.js
git rm -r lib/rules
git rm lib/bridge/parsehub.js lib/bridge/parsehub-cookie.js
git rm test/account-rules.test.mjs test/attribution.test.mjs test/bridge-social-cli.test.mjs test/closed-loop.e2e.test.mjs test/discoveries.test.mjs test/drafts.test.mjs test/feed.test.mjs test/housekeeping.test.mjs test/media.test.mjs test/multi-platform.test.mjs test/pipeline.test.mjs test/providers.test.mjs test/publish.test.mjs test/schedule.test.mjs test/teardowns-ideas.test.mjs test/tools.test.mjs
git rm test/discovery-routes.mjs test/login-routes.mjs test/probe-handler.mjs test/live-parsehub.mjs test/live-parsehub-cookie.mjs test/e2e-slice1.mjs
git rm test/host-*.mjs
git rm scripts/bridge-social-cli.mjs scripts/live-run.mjs scripts/repro.mjs scripts/login_worker.py
```

- [ ] **Step 10: 修改 `test/routes.test.mjs`**

删除第 19 行 `import { routesFor } from '../lib/api.js'`，以及文件末尾整个 `describe('api 路 account scope', () => { ... })` 块（从这一行到文件结束）。如果删完后 `routesFor` 之外还有只被这个块用到的 import，一并删掉。

- [ ] **Step 11: 检查没有悬空的引用**

```powershell
Select-String -Path index.js,lib\*.js,lib\bridge\*.js,test\*.mjs,test\helpers\*.mjs,scripts\*.mjs -Pattern "service\.js|pipeline\.js|/tools\.js|tool-defs|parsehub|login\.js|/media\.js|probe\.js|schedule\.js|patterns\.js|teardowns\.js|discoveries\.js|routesFor|buildRoutes|writingPack|dispatchRequest|draftIdFromTags|labelOf"
```

Expected: 没有任何输出。有输出就按提示删除对应引用。

再确认 domain 的导出只被用到现存的名字：

```powershell
Select-String -Path lib\*.js,test\*.mjs -Pattern "from '\.\./lib/domain\.js'|from '\./domain\.js'" -Context 0,0
```

Expected: 只剩 `store.js`、`settings.js`、`works.js` 和 `lite-*` 测试；它们 import 的名字（`DOMAIN_NAME`、`DOMAIN_VERSION`、`TABLES`、`newId`、`now`、`SETTINGS_ID`、`defaultSettings`、`emptyPlan`、`emptyResearch` 等）都还在 `domain.js` 里。

- [ ] **Step 12: 跑完整测试**

Run: `npm test`
Expected: 全部审计脚本通过；`node --test` 全部 PASS，其中包含 `lite-chat-routes`（4 个用例）和 `e2e`（`e2e-lite.mjs passes`）。

- [ ] **Step 13: 提交**

```powershell
git add -A .
git commit -m "refactor(media-studio): 删除八步闭环旧后端，只保留轻量中枢和助手路由"
```

---

### Task 18: 前端清理与文案、版本

**Files:**
- Delete: 删除清单中的「旧页面」
- Modify: `client/ui/kit.js`（只在 audit-tokens 报告时删除无用变量）
- Rewrite: `locale/zh.json`
- Modify: `package.json`
- Rewrite: `README.md`、`README.en.md`、`docs/DETAIL.md`、`docs/LIVE-ACCEPTANCE.md`

**Interface Contract:**
- Consumes: 第二阶段的四个页面
- Produces: 版本 `0.5.0`；新的插件描述

- [ ] **Step 1: 删除旧页面**

```powershell
git rm client/pages/account.js client/pages/assets.js client/pages/calendar.js client/pages/discover.js client/pages/drafts.js client/pages/hot.js client/pages/ideas.js client/pages/loop.js client/pages/packages.js client/pages/reach.js client/pages/research.js client/pages/review.js client/pages/teardown.js client/pages/today.js client/pages/trash.js
```

`client/pages/` 应只剩 `inspire.js`、`works.js`、`work-detail.js`、`retro.js`、`settings.js`。

- [ ] **Step 2: 处理旧页面独有的样式变量**

Run: `node scripts/audit-tokens.mjs; node scripts/check-tokens.mjs`

如果 `audit-tokens` 列出 `unused` 变量：这些变量原来只在旧页面的内联样式里用。到 `client/ui/kit.js` 的 `STYLES` 里删掉对应的定义行（形如 `'  --gh-xxx: ...;'`，浅色和深色主题里各有一处时都删）。删完再跑一次，直到输出 `all are consumed`。

Run: `npm run build; node scripts/audit-wiring.mjs; node scripts/check-buttons.mjs; node scripts/audit-copy.mjs`
Expected: 全部通过。

- [ ] **Step 3: 重写 `locale/zh.json`**

```json
{
  "meta": {
    "title": "内容决策",
    "description": "记灵感，查资料，写出来，再复盘。记下一句想法就能自动搜同类内容、整理参考和写作思路，写完的作品和学到的经验都留在这里。"
  },
  "nav": {
    "inspire": "灵感",
    "works": "作品",
    "retro": "复盘",
    "settings": "设置"
  },
  "button": {
    "save": "保存",
    "cancel": "取消",
    "remove": "删除",
    "confirm": "确认"
  }
}
```

- [ ] **Step 4: 修改 `package.json`**

把 `"version": "0.4.1"` 改为 `"version": "0.5.0"`，把 `description` 改为：

```json
"description": "DeepSeek Harness 插件。内容决策：记下一句灵感，就能自动搜同类内容、整理参考文章和写作思路；AI 写初稿、改写和复盘，经验沉淀下来供下次参考；可一键交给自媒体工作台。右下角 AI 助手浮窗走真实 DSH 会话。",
```

- [ ] **Step 5: 重写 `README.md`**

整个文件替换为（末尾的「交流群」一节保持原样，仓库的 `scripts/add-contact-block.mjs` 以 `## 交流群` 为标记）：

````markdown
<p align="center">
  <img src="./icon.svg" width="96" alt="内容决策" />
</p>

<h1 align="center">内容决策</h1>

<p align="center"><sub>Media Studio，DeepSeek Harness 插件</sub></p>

**简体中文** | [English](README.en.md)

> **记灵感，查资料，写出来，再复盘。**
> 想到什么写一句，它会去搜同类内容，整理出参考文章、写作思路和一段总结。写作、修改、复盘都可以交给 AI 帮忙，学到的经验留下来，下次研究和写作时会参考。
> 右下角的 AI 助手浮窗走**真实的 DSH 会话**。

---

## 四个页面

| 页面 | 做什么 |
| --- | --- |
| **灵感** | 一句话记下想法，按回车就入库。打开「立即研究」，记下的同时就开始研究。可以按标签和关键词筛选，找相似的灵感。 |
| **作品** | 每篇作品一张卡：参考、写作思路、正文、复盘四个页签。阶段（待研究、已研究、写作中、已发布）可以随时切换，没有门槛。 |
| **复盘** | 已发布作品的统计、表现最好的几篇，以及经验库。 |
| **设置** | 你是谁、写给谁、风格、红线；每次拆几个搜索词、去哪些平台搜；以及联网搜索和自媒体工作台是否可用。 |

所有字段都不是必填。灵感只要一句话，作品只要一个主题。

## 研究是怎么做的

点「开始研究」后在后台依次进行，进度显示在作品卡上：

1. 让 AI 把主题拆成 1 到 3 个搜索词；
2. 用 Agent Reach 在你选的平台上搜索，按链接去重；
3. 让 AI 筛掉不相关的结果；
4. 读你手动贴进来的链接；
5. 翻你写过的相似作品、它们的复盘总结和经验库；
6. 让 AI 写出参考要点、切入角度、大纲、备选标题、开头钩子和一段总结。

任何一步失败都不会让整次研究作废：没装 Agent Reach 就跳过搜索，模型没响应就保留已经找到的参考，并在页面上说明原因。研究中途关掉 DSH，下次打开会标成「研究中断」，点「重新研究」即可。

## 写作与复盘

- **AI 写初稿**：按写作思路、你的设定和经验库写一版。
- **按一句话改**：比如「开头再短一点」。
- **回到上一版**：AI 每次改正文前都会留一份，可以撤回一次。
- **复盘**：填阅读、点赞、评论、收藏、转发和一句总结；让 AI 提炼「值得保持」和「下次避开」，挑几条记进经验库。

## 和自媒体工作台搭配

在作品的「正文」页点「生成写作包」，把整段贴进自媒体工作台新建的灵感卡（保留最后一行的回链标签 `studio:<作品 id>`）。在工作台写完后回来点「从工作台取回」，标题和正文会回填，原来的正文可以用「回到上一版」找回。插件只读工作台的数据文件，从不写它。

## 给 Agent 用的工具

| 工具 | 动作 |
| --- | --- |
| `media_studio_inspiration` | `add` 记灵感（可带 `research: true` 直接开始研究）、`list` 查灵感 |
| `media_studio_work` | `list`、`get`、`update`、`research`、`add_reference` |
| `media_studio_lesson` | `list`、`add` |

## 从 0.4.x 升级

- 第一次启动 0.5.0 时会把旧数据迁过来：旧选题变成带「旧选题」标签的灵感，旧工单变成作品，旧发布数据变成作品的复盘，账号画像里的事实变成经验。旧数据本身不删不改。
- 数据库格式升到了 v3，**升级后不能再降回 0.4.x**。升级前建议先备份 `~/.dsh/storages/media_studio.db`。
- 线索、拆解、发布包、排产、资产库、今日热点等页面已经去掉。

## 依赖

- **DSH 默认模型**：研究、写作、复盘都用 DSH 当前选中的模型。
- **Agent Reach**（可选）：用于联网搜索和读取链接正文。没装时研究只用你的旧作品、经验和手动链接。
- **自媒体工作台**（可选）：用于排版、配图和成片。

## 开发

```bash
cd plugins/vyra-media-studio
npm test                        # 先跑审计脚本，再跑 node --test "test/*.test.mjs"
node --test "test/*.test.mjs"   # 只跑测试
node scripts/build-client.mjs   # 构建 dist/client.js 与 client.js
```

`dist/client.js` 和 `client.js` **必须**是构建产物：宿主把它当文本读进页面执行，并要求它以 `window.__ModuleLoader__.load({ id, factory })` 登记自己，`test/client-bundle.test.mjs` 守着这条约定。

---

## 许可

MIT（见 [LICENSE](LICENSE)）。

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ 交流群二维码，群号 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
````

- [ ] **Step 6: 重写 `README.en.md`**

先看现有 `README.en.md` 末尾是否有英文版的联系方式一节，有就原样保留在新文件末尾。正文替换为与中文版对应的英文内容：

````markdown
<p align="center">
  <img src="./icon.svg" width="96" alt="Media Studio" />
</p>

<h1 align="center">Media Studio</h1>

<p align="center"><sub>A DeepSeek Harness plugin</sub></p>

[简体中文](README.md) | **English**

> **Capture an idea, research it, write it, review it.**
> Jot down one line and the plugin searches for similar content, then gives you reference articles, a writing plan and a short summary. AI helps you draft, revise and review; the lessons you keep feed the next round of research and writing.
> The assistant panel in the bottom-right corner runs on a **real DSH session**.

## Four pages

| Page | What it does |
| --- | --- |
| **Ideas** | One line, press Enter, saved. Turn on "Research now" to start research as you save. Filter by tag or keyword, find similar ideas. |
| **Works** | One card per piece: references, plan, body and review tabs. The stage (to research, researched, writing, published) can be changed at any time. |
| **Review** | Stats for published works, the best performers, and your lesson library. |
| **Settings** | Who you are, who you write for, style and red lines; how many search terms and which platforms to search; whether web search and Media Desk are available. |

Nothing is required: an idea needs one sentence, a work needs one topic.

## How research works

1. AI splits the topic into 1 to 3 search terms.
2. Agent Reach searches the platforms you picked; results are deduplicated by URL.
3. AI filters out unrelated results.
4. Links you pasted are read.
5. Your similar past works, their review summaries and your lessons are pulled in.
6. AI writes takeaways, angles, an outline, candidate titles, opening hooks and a summary.

A failed step never voids the run: without Agent Reach the search is skipped; if the model fails the references found so far are kept; the page says why. Research interrupted by closing DSH is marked as interrupted and can be re-run.

## Writing and review

- **AI first draft** from the plan, your profile and your lessons.
- **Revise with one instruction**, e.g. "shorter opening".
- **Back to previous version**: every AI change keeps one backup.
- **Review**: views, likes, comments, saves, shares and a one-line summary; AI suggests what to keep and what to avoid, and you pick which go into the lesson library.

## Working with Media Desk

Click "Create writing pack" on the body tab and paste it into a new idea card in Media Desk, keeping the last line's link tag `studio:<work id>`. When it is written there, click "Collect from Media Desk" to bring the title and body back. The plugin only reads Media Desk's data file and never writes to it.

## Agent tools

| Tool | Actions |
| --- | --- |
| `media_studio_inspiration` | `add` (optionally `research: true`), `list` |
| `media_studio_work` | `list`, `get`, `update`, `research`, `add_reference` |
| `media_studio_lesson` | `list`, `add` |

## Upgrading from 0.4.x

- On first start, 0.5.0 migrates old data: old topics become ideas tagged 「旧选题」, old drafts become works, old publish metrics become reviews, and profile facts become lessons. The old rows are left untouched.
- The database format is now v3 and **cannot be opened by 0.4.x again**. Back up `~/.dsh/storages/media_studio.db` before upgrading.
- The leads, teardown, packages, schedule, assets and daily feed pages are gone.

## Development

```bash
cd plugins/vyra-media-studio
npm test
node --test "test/*.test.mjs"
node scripts/build-client.mjs
```

## License

MIT (see [LICENSE](LICENSE)).
````

- [ ] **Step 7: 重写 `docs/DETAIL.md` 和 `docs/LIVE-ACCEPTANCE.md`**

`docs/DETAIL.md`（插件详情页的长说明）替换为：

```markdown
# 内容决策

记灵感，查资料，写出来，再复盘。

## 适合谁

一个人做内容、想法很多但每次都从零开始查资料的人。

## 一篇内容怎么走

1. **灵感页**写一句想法，按回车。想马上查资料就打开「立即研究」。
2. 研究在后台跑：拆搜索词、联网搜同类内容、筛选、读你贴的链接、翻你写过的作品和经验，最后给出参考要点、写作思路和总结。
3. **作品页**里看参考和思路，挑一个标题，把大纲插进正文，自己写或让 AI 写初稿，再按一句话修改。
4. 发出去之后在作品的「复盘」页填数据，让 AI 提炼经验，挑几条记进经验库。
5. **复盘页**看整体表现和经验库。下次研究和写作时，这些经验会交给 AI 参考。

## 需要什么

- DSH 当前的默认模型（必需）；
- Agent Reach（可选，联网搜索）；
- 自媒体工作台（可选，排版和成片）。

## 注意

- 0.5.0 会把 0.4.x 的数据迁过来，迁移后不能降级，升级前请备份 `~/.dsh/storages/media_studio.db`。
- 插件不会替你发布，也没有平台登录。
```

`docs/LIVE-ACCEPTANCE.md`（真实环境验收清单）替换为：

```markdown
# 真实环境验收

在一台装好 DSH 的机器上，按顺序逐条确认。每条写明「通过」或记下现象。

## 准备

1. 备份数据库：`Copy-Item "$env:USERPROFILE\.dsh\storages\media_studio.db" "$env:USERPROFILE\.dsh\storages\media_studio.db.bak-0.4"`（文件不存在说明是全新安装，跳过）。
2. 安装或更新插件到 0.5.0，重启 DSH。

## 迁移（只在有旧数据时）

3. 「灵感」页能看到带「旧选题」标签的灵感，条数和旧版选题池一致。
4. 「作品」页能看到旧工单，已发布的工单阶段是「已发布」，复盘页签里有旧数据。
5. 「复盘」页经验库里有旧账号画像中的事实。
6. 再重启一次 DSH，上面的条数没有翻倍。

## 主流程

7. 打开插件默认是「灵感」页，左侧只有四个入口和「使用指引」。
8. 输入一句话按回车，出现在列表最上方。
9. 打开「立即研究」再记一条，标题栏出现「研究中 1 篇」，作品卡显示当前步骤，结束后变成「已研究」。
10. 作品详情的「参考」页有总结、搜索词和参考卡片；「写作思路」页有角度、大纲、标题、钩子。
11. 手动加一个链接后点「重新研究」，这个链接排在参考最前面，并带「我加的」标签。
12. 点一个备选标题，作品标题随之改变；点「把大纲插入正文」，「正文」页出现小标题骨架。
13. 「AI 写初稿」写出正文；「按这句改」改写正文后出现「回到上一版」，点它能撤回。
14. 「生成写作包」弹出写作包和回链标签，复制可用。
15. 在自媒体工作台按写作包建卡并写完后，点「从工作台取回」，标题和正文回填。（没装工作台时跳过，并确认按钮报错说明了原因。）
16. 「复盘」页签填阅读量保存，阶段变成「已发布」；「让 AI 帮我复盘」给出两组建议，「记进经验库」后在复盘页能看到。
17. 「复盘」页统计和「表现最好的作品」正确，「看复盘」直接打开对应作品的复盘页签。
18. 「设置」页取消所有搜索源保存时提示「至少选一个搜索源」；运行状态三行都有说明。
19. 研究进行中关掉 DSH 再打开，这篇作品显示「研究中断」，点「重新研究」能正常完成。
20. 右下角助手面板能打开、发消息、切换历史会话。
21. 在 DSH 的 Agent 对话里让它「记一条灵感：xxx，并开始研究」，灵感页和作品页都出现对应内容。

## 降级

22. 没装 Agent Reach 的机器上做一次研究：研究能完成，提示里写着跳过了联网搜索。
```

- [ ] **Step 8: 跑完整测试并提交**

Run: `npm run build; npm test`
Expected: 全部通过。

```powershell
git add -A .
git commit -m "chore(media-studio): 删除旧页面，更新文档、文案并发布 0.5.0"
```

---

### Task 19: 市场索引与真实环境验收

**Files:**
- Modify: 仓库根目录 `docs/index.json`（由脚本生成）

- [ ] **Step 1: 重新生成插件市场索引**

在仓库根目录执行：

```powershell
pnpm run contact
pnpm run build:index
pnpm run verify:index
pnpm run verify:index-fresh
```

Expected: `contact` 对本插件 README 不产生改动（已经以「交流群」一节结尾）；`build:index` 更新 `docs/index.json` 中 `plugins/vyra-media-studio` 的版本和描述；两个 verify 脚本通过。

- [ ] **Step 2: 确认索引里的描述已更新**

```powershell
Select-String -Path docs\index.json -Pattern "vyra-media-studio" -Context 8,2 | Select-Object -First 1
```

Expected: 附近能看到 `0.5.0` 和新描述中的「记下一句灵感」。

- [ ] **Step 3: 提交索引**

```powershell
git add docs/index.json
git commit -m "chore(index): 内容决策 0.5.0"
```

- [ ] **Step 4: 真实环境验收**

按 `plugins/vyra-media-studio/docs/LIVE-ACCEPTANCE.md` 从第 1 条做到第 22 条。全部通过后，在该文件末尾追加一行验收记录（日期、DSH 版本、操作系统、结果），单独提交：

```powershell
git add plugins/vyra-media-studio/docs/LIVE-ACCEPTANCE.md
git commit -m "docs(media-studio): 0.5.0 真实环境验收记录"
```

任何一条不通过：记录现象，按 superpowers:systematic-debugging 定位根因，修复后从失败的那一条重新开始验收。
