// 媒体路由**注册进宿主**：`GET /api/wechat-live/media` 必须与另外三条 Live 路由在同一个
// `ctx.inject(['webServer'])` 的 effect 里登记，并在卸载时一起摘掉。
//
// 为什么单独一条（而不是只测 `createMediaRoute`）：`media-route.test` 只管「这个 handler 回什么」，
// 但一个**没挂上去**的 handler 一样能通过——用户点开图片时看到的仍是 404。
// `index.js` 的 `apply` 依赖 cordis 的一堆服务，这里只给它**够用的替身**：`webServer.register`
// 收下路径与 handler，`inject` 立即执行，`effect` 立即跑并把清理函数收好。
//
// 跑法：node --test plugins/vyra-wechat-local/test/live/media-route.test.js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** 收集注册的路由与 effect 清理函数的最小宿主。 */
function fakeHost() {
  const routes = new Map()
  const disposers = []
  const logs = []
  const recordEffects = (scoped, labelPrefix = '') => {
    scoped.effect = (fn, label) => {
      disposers.push({ label: `${labelPrefix}${label}`, dispose: fn() })
      return () => {}
    }
  }
  const ctx = {
    logger: { info: (line) => logs.push(line) },
    effect: (fn, label) => {
      disposers.push({ label, dispose: fn() })
      return () => {}
    },
    inject(names, callback) {
      const owner = names.includes('webServer')
        ? { webServer: { register: (route) => {
          routes.set(route.path, route)
          return () => routes.delete(route.path)
        } } }
        : {}
      // 路由的 `owner.effect(...)` 是「注入了才生效」的那一层，照 cordis 的形状给它。
      recordEffects(owner)
      callback(owner)
    },
    get: () => undefined,
  }
  return { ctx, routes, disposers, logs }
}

const tempProfile = mkdtempSync(join(tmpdir(), 'wechat-live-route-'))

test('媒体路由与另外三条 Live 路由一起注册、一起销毁', async () => {
  // `paths.js` 的缓存根跟着 `DSH_PROFILE_DIR` 走；给一个临时目录，免得测试碰真人的缓存。
  process.env.DSH_PROFILE_DIR = tempProfile
  // `apply()` 会**起侧车**（`void start()`），测试里绝不该 spawn 一个 Python：
  // 让运行时解析立刻失败——`start()` 的失败是 `catch` 住的（「首次加载就起侧车；
  // 失败不阻塞插件」），路由照样注册，而且这里一个侧车调用都走不到。
  process.env.PATH = ''
  const { apply } = await import('../../index.js')
  const host = fakeHost()
  apply(host.ctx, { watch: false, pythonPath: join(tempProfile, 'no-such-python.exe') })
  try {
    const paths = [...host.routes.keys()].sort()
    assert.deepEqual(paths, [
      '/api/wechat-live/media',
      '/api/wechat-live/rpc',
      // 朋友圈图片的受控转发（2026-12-01 加）：域名白名单 + 超时 + 大小上限。
      // 它排在这里是为了**显式**列出——新增路由时必须同时更新这张表，
      // 否则一个"顺手加的路由"会静默挂上去、没人复核它的安全边界。
      '/api/wechat-live/sns-media',
      '/api/wechat-local/avatar',
      '/api/wechat-local/rpc',
    ], `Live 的五条路由都要挂上：${paths.join(', ')}`)

    const media = host.routes.get('/api/wechat-live/media')
    assert.equal(media.kind, 'exact', '媒体路由要精确匹配（不能变成前缀路由吃掉别的东西）')
    assert.equal(typeof media.handler, 'function')

    // 参数不全时当场 400，**不碰侧车**（侧车进程都没起）。
    const response = {
      status: 0,
      headers: {},
      body: '',
      writeHead(status, headers) {
        this.status = status
        this.headers = headers ?? {}
        return this
      },
      end(body) {
        this.body = body ?? ''
      },
    }
    await media.handler({ method: 'GET', url: '/api/wechat-live/media?account=wxid_me', headers: {} }, response)
    assert.equal(response.status, 400, '缺 talker / kind 时回 400')
    const envelope = JSON.parse(String(response.body))
    assert.equal(envelope.ok, false)
    assert.equal(envelope.error_code, 'bad_args')

    // 卸载：四条路由都要被摘掉（不留一个能继续读磁盘的 handler）。
    const routeEffect = host.disposers.find((entry) => entry.label === 'wechat-local.routes')
    assert.ok(routeEffect, '路由必须由 wechat-local.routes 这个 effect 管着')
    routeEffect.dispose()
    assert.equal(host.routes.size, 0, `注销后不该还有路由：${[...host.routes.keys()].join(', ')}`)
  } finally {
    for (const entry of host.disposers) {
      try {
        entry.dispose()
      } catch {
        // 清理失败不影响断言
      }
    }
    rmSync(tempProfile, { recursive: true, force: true })
    delete process.env.DSH_PROFILE_DIR
  }
})
