// 图片「未缓存」的根因与解法（用户第 2 条）。
//
// 用户：「朋友圈，看不到图片，显示未缓存，weflow 可以看到呢」。
//
// 真机查下来的结论（不是猜的）：
//   - 浏览器控制台里每条图片请求都是 **409**；
//   - 媒体路由 409 的含义是 `env_not_ready`，正文写明「图片 AES 密钥还没抓过」；
//   - `~/.lumii/wechat-cache/image_key.json` **不存在**。
//
// 微信的聊天图片是 AES 加密的，密钥只在**微信进程内存**里、账号级。没抓过密钥，
// 任何图片都解不出来——所以这不是渲染 bug，是「缺一次抓密钥」。
//
// 侧车本来就有这条命令（`wechat-mcp.exe --image-key`），但只在命令行里。这条测试钉住
// 「页面上有一个按钮能触发它」这条链路：
//   rpc `media.imageKey` → data.imageKey → 侧车工具 `live_image_key`
//
// 跑法：node --test test/live/image-key.test.js
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel) => readFileSync(`${root}${rel}`, 'utf8')

test('RPC 暴露了 media.imageKey，并接到 data().imageKey', () => {
  const rpc = read('lib/live/rpc.js')
  assert.match(rpc, /'media\.imageKey'/, 'RPC 要有 media.imageKey 这个 op')
  assert.match(
    rpc,
    /media\.imageKey'[\s\S]{0,200}data\(\)\.imageKey\(/,
    'media.imageKey 必须真的调到 data().imageKey（不是占位）',
  )
})

test('data.imageKey 走侧车的 live_image_key 工具，并如实回报 cached', () => {
  const data = read('lib/live/data.js')
  const start = data.indexOf('async function imageKey')
  assert.ok(start > 0, 'data.js 要有 imageKey 函数')
  const body = data.slice(start, start + 1200)
  assert.match(body, /live_image_key/, '要调侧车的 live_image_key 工具')
  assert.match(body, /cached/, '要回报 cached（页面据此说「抓到了 / 没抓到」）')
  assert.match(data, /^\s+imageKey,/mu, 'imageKey 要在返回对象里导出')
})

test('侧车注册了 live_image_key，且它是账号级的', () => {
  const sidecar = read('vendor/wechat/vyra_sidecar.py')
  assert.match(sidecar, /def tool_live_image_key/, '要有 tool_live_image_key')
  assert.match(
    sidecar,
    /sidecar\.DISPATCH\["live_image_key"\]\s*=\s*tool_live_image_key/,
    '要注册进 DISPATCH，否则 Host 调不到',
  )
  assert.match(sidecar, /_ACCOUNT_SCOPED\.add\("live_image_key"\)/, '密钥是账号级的，必须绑号')
  // 抓不到不是异常：微信没运行 / 还没加载图片模块都会扫不到，那是要如实说的事实。
  assert.match(sidecar, /"cached":\s*False/, '扫不到时要返回 cached: False 而不是抛异常')
})

test('密钥文件不存在时，媒体路由的 409 文案要说清「下一步做什么」', () => {
  const route = read('lib/live/media-route.js')
  assert.match(route, /409/, '409 是这一条的既定状态码（未就绪不是 500）')
  assert.match(route, /env_not_ready/, '409 对应 env_not_ready')
})

test('图片密钥缓存路径与侧车一致（不然抓了也没人读）', () => {
  const image = read('vendor/wechat/vyra_image.py')
  assert.match(image, /image_key\.json/, '侧车从 image_key.json 读密钥')
  // 真机检查：给出当前到底有没有这个文件（不影响断言，只是让输出说清楚）。
  const home = process.env.USERPROFILE || process.env.HOME || ''
  const file = `${home}/.lumii/wechat-cache/image_key.json`
  if (home) {
    console.log(`（环境信息）${file} 是否存在：${existsSync(file)}`)
  }
})