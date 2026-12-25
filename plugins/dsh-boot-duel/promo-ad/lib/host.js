/**
 * vyra-cardshop-ad · Host 端路由
 *
 * 分片数据（140KB gzip）与 manifest（10KB）放在插件包的 data/catalog 下，
 * 由 Host 进程用 HTTP 路由暴露给浏览器端，路径形如：
 *
 *   GET  /api/<plugin>/promo/manifest.json        目录索引
 *   GET  /api/<plugin>/promo/shards/03.json.gz    分类分片（gzip）
 *   GET  /api/<plugin>/promo/state                当前用户配置（调试用）
 *
 * 用法：
 *   import { createPromoRoutes } from './promo/host.js'
 *   const routes = createPromoRoutes({ apiPath: '/api/dsh-vyra-plugin-market' })
 *   app.get(routes.pattern, routes.handler)   // 按宿主的路由注册方式接上
 */

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

/**
 * @param {object} opts
 * @param {string} opts.apiPath    该插件的 API 前缀，如 /api/dsh-vyra-free-model
 * @param {string} [opts.dataDir]  目录数据所在文件夹（默认包内 data/catalog）
 * @param {string} [opts.baseDir]  插件包根目录（默认从当前文件推断）
 * @param {boolean} [opts.gzip]    分片是否预压缩（默认 true）
 */
export function createPromoRoutes(opts = {}) {
  const {
    apiPath,
    dataDir: customDataDir,
    baseDir: customBaseDir,
    gzip = true,
  } = opts

  if (!apiPath || !apiPath.startsWith('/')) {
    throw new Error('createPromoRoutes 需要 apiPath（以 / 开头）')
  }

  const baseDir = customBaseDir || path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
  const dataDir = customDataDir || path.join(baseDir, 'data', 'catalog')

  const prefix = `${apiPath.replace(/\/$/, '')}/promo`

  /** 只允许读取这个目录下的普通文件，拒绝路径穿越 */
  function safeResolve(rel) {
    const target = path.resolve(dataDir, rel)
    const root = path.resolve(dataDir)
    if (target !== root && !target.startsWith(root + path.sep)) return null
    return target
  }

  /**
   * 处理一个请求。
   * @returns {{ status:number, headers?:object, body?:Buffer|string } | null} null 表示不归本路由管
   */
  function handle(url) {
    const clean = String(url || '').split('?')[0]
    if (!clean.startsWith(prefix)) return null

    const rest = clean.slice(prefix.length).replace(/^\//, '')

    // manifest.json
    if (rest === 'manifest.json') {
      const file = safeResolve('manifest.json')
      if (!file || !fs.existsSync(file)) return { status: 404, body: '{"msg":"manifest not found"}' }
      try {
        const raw = fs.readFileSync(file)
        return {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'public, max-age=300',
          },
          body: raw,
        }
      } catch {
        return { status: 500, body: '{"msg":"read error"}' }
      }
    }

    // shards/NN.json.gz
    const shardMatch = rest.match(/^shards\/([A-Za-z0-9_.-]+\.json(?:\.gz)?)$/)
    if (shardMatch) {
      const file = safeResolve(path.join('shards', shardMatch[1]))
      if (!file || !fs.existsSync(file)) return { status: 404, body: '{"msg":"shard not found"}' }
      try {
        const raw = fs.readFileSync(file)
        const isGz = file.endsWith('.gz')
        const body = isGz && !gzip ? zlib.gunzipSync(raw) : raw
        return {
          status: 200,
          headers: {
            'Content-Type': isGz ? 'application/json' : 'application/json; charset=utf-8',
            // 若原文件已是 gzip 且我们原样发送，告诉浏览器这是压缩内容
            ...(isGz && gzip ? { 'Content-Encoding': 'gzip' } : {}),
            'Cache-Control': 'public, max-age=3600',
          },
          body,
        }
      } catch {
        return { status: 500, body: '{"msg":"shard read error"}' }
      }
    }

    return { status: 404, body: '{"msg":"not found"}' }
  }

  return {
    prefix,
    dataDir,
    handle,
    /** 给 Express/Koa 之类用的通配模式 */
    pattern: `${prefix}/*`,
  }
}

/**
 * 把路由接到一个「(method, url) => response」风格的处理器上。
 * 宿主的路由 API 各不相同，这里给一个直接可用的适配函数。
 *
 * @param {object} routes   createPromoRoutes() 的产物
 * @param {(req:any,res:any)=>void} [send] 自定义发送；不传则尝试 Express 风格
 */
export function attachPromoRoutes(routes, send) {
  return function promoMiddleware(req, res, next) {
    const url = req?.originalUrl || req?.url || ''
    const result = routes.handle(url)
    if (!result) return typeof next === 'function' ? next() : undefined

    if (typeof send === 'function') return send(req, res, result)

    // Express 风格
    if (res && typeof res.status === 'function') {
      res.status(result.status)
      for (const [k, v] of Object.entries(result.headers || {})) res.setHeader(k, v)
      return res.end(result.body)
    }
    return result
  }
}
