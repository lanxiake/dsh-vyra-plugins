// 计时：把真实数据喂进聊天页 / 通讯录页，量「渲染」到底花多久。
//
// 用户第 2 条：「聊天和通讯录查询都很慢，还有一些其他页面加载也很慢」。
//
// 后端实测并不慢（sessions 243ms、history 120~490ms、contacts 15ms），
// 所以「慢」要么在**前端渲染**，要么在**重复请求**。这条脚本把两者分开量：
//   1. 一次渲染多少毫秒（真 jsdom + 真 React，数据是真的）；
//   2. 打开一次发了几次请求（重复请求是最常见的性能病）。
//
// 跑法：node scripts/probe-perf.mjs [baseUrl]
import { createRequire } from 'node:module'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
const NM = 'C:/Users/75791/.dsh/profiles/desktop/node_modules'
const ROOT = 'C:/myself/projects/my/open-source/dsh-vyra-plugins/plugins/vyra-wechat-local'
const BASE = process.argv[2] || 'http://127.0.0.1:63100'

async function rpc(op, args = {}) {
  const res = await fetch(`${BASE}/api/wechat-live/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ op, args }),
  })
  const body = await res.json()
  if (!body.ok) throw new Error(`${op}: ${body.error_code} ${body.detail ?? ''}`)
  return body.data
}

const accounts = await rpc('accounts')
const account = accounts.active
const sessions = await rpc('sessions.list', { account })
const first = sessions[0]
const history = await rpc('history.read', { account, talker: first.talker, limit: 40 })
const contacts = await rpc('contacts.list', { account, refresh: false })

console.log(`数据：${sessions.length} 个会话 / ${history.messages?.length ?? 0} 条消息 / ${contacts.contacts?.length ?? 0} 个联系人`)

const CHILD = String.raw`
const { createRequire } = require('node:module')
const NM = ${JSON.stringify(NM)}
const BUNDLE = process.argv[2]
const PAYLOAD = JSON.parse(require('node:fs').readFileSync(process.argv[3], 'utf8'))
const R = createRequire(NM + '/x.js')
const jsdom = R('jsdom')

const dom = new jsdom.JSDOM('<!doctype html><body><div id="app"></div></body>', { url: 'http://localhost/' })
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.HTMLElement = dom.window.HTMLElement
globalThis.Event = dom.window.Event
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const React = R('react')
const ReactDOM = R('react-dom/client')
const { act } = React

// 请求计数：重复请求是性能病的头号嫌疑。
const ops = []
globalThis.fetch = async (url, init) => {
  let op = ''
  try { op = JSON.parse(init && init.body).op } catch { op = '' }
  ops.push(op)
  const data = PAYLOAD.byOp[op] ?? {}
  const body = { ok: true, data }
  return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) }
}

const pages = require(BUNDLE)
const P = pages.default || pages
const out = {}

async function measure(name, Component, props) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = ReactDOM.createRoot(host)
  ops.length = 0
  const t0 = Date.now()
  await act(async () => { root.render(React.createElement(Component, props || {})) })
  // 让 effect 里的请求跑完（桩是同步返回，两轮就够）。
  for (let i = 0; i < 3; i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
  }
  const ms = Date.now() - t0
  const counts = {}
  for (const op of ops) counts[op] = (counts[op] || 0) + 1
  out[name] = { ms, rows: host.querySelectorAll('.wl-row').length, requests: counts }
  await act(async () => { root.unmount() })
  host.remove()
}

;(async () => {
  if (P.chat) await measure('chat', P.chat)
  if (P.contacts) await measure('contacts', P.contacts)
  if (P.sns) await measure('sns', P.sns)
  if (P.resources) await measure('resources', P.resources)
  process.stdout.write('@@RESULT@@' + JSON.stringify(out))
})().catch((err) => { process.stderr.write(String((err && err.stack) || err)); process.exit(1) })
`

const esbuild = require(join(ROOT, 'node_modules/esbuild'))
const outDir = mkdtempSync(join(dirname(NM), 'node_modules', '.wl-perf-'))
const bundleFile = join(outDir, 'pages.cjs')
const entry = join(outDir, 'entry.js')
const names = ['chat', 'contacts', 'sns', 'resources']
writeFileSync(entry, names.map((n, i) => `import { Component as C${i} } from '${ROOT}/src/live/pages/${n}/index.js'`).join('\n')
  + `\nexport default { ${names.map((n, i) => `${n}: C${i}`).join(', ')} }`, 'utf8')
await esbuild.build({
  entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile: bundleFile, logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/*', 'react/*'],
})

const payload = {
  byOp: {
    accounts: { active: account, accounts: [{ wxid: account, running: true }], instances: 1, version_warning: '' },
    'sessions.list': sessions,
    'history.read': history,
    'contacts.list': contacts,
    'sns.timeline': { posts: [], total: 0, cursor: null, hasMore: false },
    'sns.usernames': [],
    'media.index': { items: [], total: 0, offset: 0, limit: 0, skipped: 0 },
    'distill.list': { profiles: [] },
  },
}
const payloadFile = join(outDir, 'payload.json')
writeFileSync(payloadFile, JSON.stringify(payload), 'utf8')
const childFile = join(outDir, 'child.cjs')
writeFileSync(childFile, CHILD, 'utf8')

const { execFileSync } = await import('node:child_process')
const stdout = execFileSync(process.execPath, [childFile, bundleFile, payloadFile], { encoding: 'utf8', timeout: 120000 })
const marker = stdout.lastIndexOf('@@RESULT@@')
const result = JSON.parse(stdout.slice(marker + '@@RESULT@@'.length))
for (const [name, row] of Object.entries(result)) {
  console.log(`${name.padEnd(10)} ${String(row.ms).padStart(6)}ms  ${String(row.rows).padStart(4)} 行   请求: ${JSON.stringify(row.requests)}`)
}