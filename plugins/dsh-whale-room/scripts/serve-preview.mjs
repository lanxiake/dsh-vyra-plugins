// 插件预览服务器。
//
// 存在的理由：插件里的 three 和动作视频都需要 http(s) 源，
// file:// 会被 CORS 拦掉。
//
// 目录映射：
//   /              → preview.html
//   /client.js     → 插件的 client.js
//   /assets/*      → 插件的 assets/*
//
// 用法：
//   node scripts/serve-preview.mjs [--port 5180]
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const PLUGIN_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const ASSETS = join(PLUGIN_ROOT, 'assets')

const argv = process.argv.slice(2)
const portIdx = argv.indexOf('--port')
const PORT = Number(portIdx >= 0 ? argv[portIdx + 1] : process.env.PORT ?? 5180)

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.glb': 'model/gltf-binary',
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    let pathname = decodeURIComponent(url.pathname)

    // 预览页里插件请求自己的资产前缀，这里把它映射到 assets/
    const prefix = '/plugins/dsh-whale-room/assets/'
    if (pathname.startsWith(prefix)) pathname = '/assets/' + pathname.slice(prefix.length)

    let file
    if (pathname === '/' || pathname === '/index.html') {
      file = join(PLUGIN_ROOT, 'preview.html')
    } else if (pathname === '/favicon.ico') {
      // 预览页不提供 favicon。返回 204 而不是 404——
      // 浏览器会自动请求它，404 会在控制台留一条红字，干扰测试
      res.writeHead(204).end()
      return
    } else if (pathname === '/client.js') {
      file = join(PLUGIN_ROOT, 'client.js')
    } else if (pathname === '/actions' || pathname === '/actions/') {
    // 动作预览页：100 个动作的网格
    file = join(PLUGIN_ROOT, 'preview-actions.html')
  } else if (pathname === '/calibrate') {
      // 锚点校准工具。开发用，不随插件分发。
      file = join(PLUGIN_ROOT, 'tools', 'calibrate.html')
    } else if (pathname.startsWith('/assets/')) {
      file = join(ASSETS, normalize(pathname.slice('/assets/'.length)))
      if (!file.startsWith(ASSETS + sep) && file !== ASSETS) {
        res.writeHead(403).end('forbidden')
        return
      }
    } else {
      res.writeHead(404).end('not found')
      return
    }

    const info = await stat(file)
    if (!info.isFile()) { res.writeHead(404).end('not found'); return }

    const body = await readFile(file)
    const ext = extname(file).toLowerCase()
    res.writeHead(200, {
      'content-type': MIME[ext] ?? 'application/octet-stream',
      'content-length': body.length,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    })
    res.end(body)
  } catch {
    res.writeHead(404).end('not found')
  }
})

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.info(`[whale-room] 端口 ${PORT} 已被占用，原型可能已经在跑了`)
    console.info(`[whale-room] 直接访问 http://127.0.0.1:${PORT}/`)
    process.exit(0)
  }
  throw e
})

server.listen(PORT, '127.0.0.1', () => {
  console.info('')
  console.info('  鲸屋插件预览已启动')
  console.info('')
  console.info(`    http://127.0.0.1:${PORT}/`)
  console.info('')
  console.info('  改 src/client/*.js 后要重新构建：')
  console.info('    node scripts/build-client.mjs')
  console.info('')
})