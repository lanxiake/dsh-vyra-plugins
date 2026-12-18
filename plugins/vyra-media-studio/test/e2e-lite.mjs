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
