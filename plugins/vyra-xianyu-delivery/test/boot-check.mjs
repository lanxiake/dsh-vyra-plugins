// 用假 ctx 把插件真正 apply 起来，再走一遍 RPC。
//
// 不能覆盖 DSH 的全部行为，但能抓住「模块导入错、变量拼错、服务接线错」
// 这类只有加载时才炸的问题，比只做语法检查强。
import { apply } from '../index.js'

const calls = []
const cleanups = []
let rpcHandler = null

const ctx = {
  logger: {
    info: (msg) => calls.push(['log', msg]),
    warn: () => {},
    error: () => {},
  },
  effect(fn, label) {
    const dispose = fn()
    if (typeof dispose === 'function') cleanups.push([label, dispose])
    return () => {}
  },
  inject(names, callback) {
    if (names.includes('webServer')) {
      callback({
        effect: (fn) => { const d = fn(); if (typeof d === 'function') cleanups.push(['webServer', d]) },
        webServer: {
          register(route) {
            routes[route.path] = route
            if (route.path === '/api/xianyu-delivery/rpc') rpcHandler = route.handler
            return () => {}
          },
        },
      })
    }
  },
  tools: { register: () => () => {} },
  get(name) {
    if (name === 'agents') {
      return {
        create: async () => { throw new Error('boot-check 不创建真实 agent') },
        resume: async () => { throw new Error('boot-check 不创建真实 agent') },
      }
    }
    if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'stub', model: 'stub-model' }) }
    if (name === 'workspaceRegistry') return { create: async () => ({ path: '/tmp', attachSession: async () => {} }) }
    if (name === 'sessionController') return { rename: async () => true }
    if (name === 'sessionTitle') return { rename: () => ({}) }
    return undefined
  },
}
const routes = {}

// 用临时数据库，别碰真实数据。
const dataFile = process.env.BOOT_DATA || 'C:/Users/75791/AppData/Local/Temp/xy-boot.sqlite'
apply(ctx, { dataFile, chatPollSeconds: 999, pollSeconds: 999, watchEnabled: false })

if (!rpcHandler) throw new Error('RPC 路由没有注册')
if (!routes['/api/xianyu-delivery/image']) throw new Error('图片缓存路由没有注册')

{
  let status = 0
  let body = ''
  await routes['/api/xianyu-delivery/image'].handler(
    { method: 'GET', url: '/api/xianyu-delivery/image?u=x&s=y' },
    { writeHead(code) { status = code }, end(data) { body = String(data || '') } },
  )
  if (status !== 403) throw new Error(`非法图片签名应返回 403，实际 ${status}`)
  console.log('ok image route rejects invalid signature')
}

async function rpc(body) {
  let statusCode = 0
  let payload = ''
  const req = {
    [Symbol.asyncIterator]: async function* () {
      yield Buffer.from(JSON.stringify(body))
    },
  }
  const res = {
    writeHead(code) { statusCode = code },
    end(text) { payload = text },
  }
  await rpcHandler(req, res)
  if (statusCode !== 200) throw new Error(`HTTP ${statusCode}`)
  return JSON.parse(payload)
}

for (const op of ['status', 'cards', 'settings', 'events', 'services', 'itemLinks', 'chats']) {
  const out = await rpc({ op })
  if (!out.ok) throw new Error(`${op} failed: ${out.error}`)
  console.log(`ok ${op}`)
}

// 会话列表从库读：空库也要回一个数组，且每行都带 label（前端只认 label）。
const chatsOut = await rpc({ op: 'chats' })
if (!Array.isArray(chatsOut.data.sessions)) throw new Error('chats.sessions 必须是数组')

const status = await rpc({ op: 'status' })
if (typeof status.data.watch !== 'boolean') throw new Error('status.watch 缺失')
if (status.data.autoReply !== false) throw new Error('AI 自动回复必须默认关闭')

// 0.12.0：AI 总闸 / 待处理 / 卡券显示默认值
const settings0 = await rpc({ op: 'settings' })
if (settings0.data.autoReply !== false) throw new Error('settings.autoReply 应默认 false')
if (settings0.data.showCards !== false) throw new Error('卡券应默认隐藏')
const handoffs = await rpc({ op: 'handoffTasks' })
if (!handoffs.ok || !Array.isArray(handoffs.data)) throw new Error('handoffTasks 必须返回数组')
const noPhysicalAi = await rpc({
  op: 'updateItem', itemId: 'P-BOOT', patch: { goodsType: 'physical', title: '实物', aiEnabled: true },
})
if (noPhysicalAi.ok !== false || !/虚拟商品/.test(noPhysicalAi.error || '')) {
  throw new Error('实物商品不应允许开启 AI')
}
const autoOn = await rpc({ op: 'setAutoReply', enabled: true })
if (!autoOn.ok || autoOn.data.enabled !== true) throw new Error('setAutoReply 开启失败')
const autoOff = await rpc({ op: 'setAutoReply', enabled: false })
if (!autoOff.ok || autoOff.data.enabled !== false) throw new Error('setAutoReply 关闭失败')
console.log('ok physical-mode rpc defaults')

// 导入导出 RPC 往返：接线错了这里会直接炸。
const exp = await rpc({ op: 'exportConfig' })
if (!exp.ok) throw new Error(`exportConfig failed: ${exp.error}`)
if (exp.data.kind !== 'xianyu-delivery-config') throw new Error('导出缺少 kind 标记')
console.log('ok exportConfig')
const imp = await rpc({
  op: 'importConfig', mode: 'merge',
  bundle: { ...exp.data, services: [], items: [], cards: [], sources: [], deliveries: [] },
})
if (!imp.ok) throw new Error(`importConfig failed: ${imp.error}`)
console.log('ok importConfig')

console.log('boot-check ok')
for (const [label, dispose] of cleanups) {
  try { dispose() } catch { /* ignore */ }
}
process.exit(0)
