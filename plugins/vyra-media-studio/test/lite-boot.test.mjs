import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { DatabaseSync } from 'node:sqlite'

import { apply } from '../index.js'

const AT = '2026-01-01T00:00:00.000Z'

/** 按 v2 的形状写一个旧数据库文件：版本戳为 2，只有旧表记录。 */
function seedV2(file) {
  const db = new DatabaseSync(file)
  db.exec(`
    CREATE TABLE _unit (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE records (tbl TEXT NOT NULL, key TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (tbl, key));
  `)
  db.prepare('INSERT INTO _unit (key, value) VALUES (?, ?)').run('version', '2')
  const put = db.prepare('INSERT INTO records (tbl, key, body) VALUES (?, ?, ?)')
  put.run('accounts', 'a1', JSON.stringify({
    id: 'a1', name: '蜗牛', positioning: { who: 'w', situation: 's', step: 'p' },
    facts: [{ id: 'f1', text: '带步骤的标题点击更高' }], createdAt: AT, updatedAt: AT,
  }))
  put.run('ideas', 'i1', JSON.stringify({
    id: 'i1', accountId: 'a1', no: 1, problem: '新手不会写标题', angle: '对比', source: { kind: 'manual' }, addedAt: AT,
  }))
  put.run('drafts', 'd1', JSON.stringify({
    id: 'd1', accountId: 'a1', ideaId: 'i1', title: '标题怎么写', body: '旧正文', status: 'published', updatedAt: AT,
  }))
  put.run('publishes', 'p1', JSON.stringify({
    id: 'p1', accountId: 'a1', draftId: 'd1', url: 'https://x.com/1', publishedAt: AT,
    day24: { exposure: 1000, clicks: 100, completions: 50, interactions: 20 },
  }))
  db.close()
}

/** 带路由、工具与清理钩子的假宿主。 */
function makeContext() {
  const routes = []
  const effects = []
  const registered = []
  const ctx = {
    routes,
    effects,
    registered,
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    storage: undefined,
    emit: () => {},
    tools: {
      register(definition) {
        const { name, output } = definition
        if (!output || typeof output !== 'object' || typeof output.render !== 'function')
          throw new TypeError(`tool "${name}" must declare output { schema, render, presentationMeta? }`)
        if (!output.schema || typeof output.schema !== 'object' || output.schema.type !== 'object')
          throw new TypeError(`tool "${name}" must declare an object output.schema`)
        registered.push(name)
        return () => {}
      },
    },
    effect(factory) { effects.push(factory); return () => {} },
    webServer: {
      bindHost: '127.0.0.1:53801',
      register({ kind, path, handler }) {
        routes.push({ kind, prefix: path, handler })
        return async () => {}
      },
    },
  }
  return ctx
}

/** 发一次请求到已注册的 API 处理器。 */
async function call(ctx, method, path, body) {
  const stream = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  Object.assign(stream, {
    method,
    url: `/api/media-studio${path}`,
    headers: { host: '127.0.0.1:53801', origin: 'http://127.0.0.1:53801', 'content-type': 'application/json' },
    destroy: () => {},
  })
  const state = { status: 0, body: '' }
  await ctx.routes[0].handler(stream, {
    writeHead(status) { state.status = status },
    end(text) { state.body = text },
  })
  return { status: state.status, ...JSON.parse(state.body || '{}') }
}

/** 等异步启动把路由和工具都挂上。 */
async function boot(ctx, file) {
  apply(ctx, { file })
  for (let attempt = 0; attempt < 200 && (ctx.routes.length < 2 || ctx.registered.length === 0); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  assert.equal(ctx.routes.length, 2)
  assert.ok(ctx.registered.length > 0)
}

/** 调用启动时登记在 effect 里的清理函数。 */
async function shutdown(ctx) {
  if (ctx.shutdownDone) return
  ctx.shutdownDone = true
  for (const factory of ctx.effects) {
    try {
      await factory()()
    } catch {
      // 清理失败不掩盖测试结果。
    }
  }
}

test('boot · 旧 v2 数据库启动时完成迁移，新旧工具并存，重启不重复', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ms-boot-'))
  const file = join(root, 'studio.db')
  seedV2(file)
  const contexts = []
  try {
    const first = makeContext()
    contexts.push(first)
    await boot(first, file)
    for (const name of [
      'media_studio_inspiration', 'media_studio_work', 'media_studio_lesson',
      'media_studio_collect', 'media_studio_feed_write',
    ]) {
      assert.ok(first.registered.includes(name), `missing tool ${name}`)
    }
    const settings = await call(first, 'GET', '/settings')
    assert.equal(settings.ok, true)
    assert.ok(settings.settings.migratedAt)
    const overview = await call(first, 'GET', '/overview')
    assert.equal(overview.ok, true)
    assert.equal(overview.counts.inspirations, 1)
    assert.equal(overview.counts.works, 1)
    assert.equal(overview.counts.published, 1)
    assert.equal(overview.counts.lessons, 1)
    await shutdown(first)

    const second = makeContext()
    contexts.push(second)
    await boot(second, file)
    const again = await call(second, 'GET', '/overview')
    assert.equal(again.counts.inspirations, 1)
    assert.equal(again.counts.works, 1)
    assert.equal(again.counts.published, 1)
    assert.equal(again.counts.lessons, 1)
    await shutdown(second)
  } finally {
    for (const ctx of contexts) await shutdown(ctx)
    try {
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    } catch {
      // Windows 可能还占着 WAL 文件。
    }
  }
})
