// 用**真实 RPC 数据**渲染朋友圈 / 通讯录的列表行，看它们到底显示成什么。
//
// 用户第 4 条：「朋友圈用户列表，你看下是什么样，一点都不对。通讯录用户列表也是一样的。
// 通讯录列表都能拿到用户名称、头像这些，为什么其他地方拿不到，不能复用吗」
//
// 这条脚本不猜：把真数据喂进页面真正用的那个组件，打印出每一行「名字」与「头像有没有 src」。
//
// 跑法：node scripts/probe-list-rows.mjs [baseUrl]
import { createRequire } from 'node:module'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
const NM = 'C:/Users/75791/.dsh/profiles/desktop/node_modules'
const BASE = process.argv[2] || 'http://127.0.0.1:61650'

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

const CHILD = String.raw`
const { createRequire } = require('node:module')
const NM = ${JSON.stringify(NM)}
const BUNDLE = process.argv[2]
const PAYLOAD = JSON.parse(process.argv[3])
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
const mod = require(BUNDLE)
const m = mod.default || mod

;(async () => {
  const out = { sns: [], contacts: [] }
  const render = async (Element) => {
    const host = document.createElement('div')
    document.getElementById('app').appendChild(host)
    const root = ReactDOM.createRoot(host)
    await act(async () => { root.render(Element) })
    return { host, root }
  }

  // —— 朋友圈：一条帖子 ——
  if (m.FeedPane || m.PostCard) {
    const post = PAYLOAD.post
    const C = m.PostCard || m.FeedPane
    const { host, root } = await render(React.createElement(C, { post, account: PAYLOAD.account }))
    const nameEl = host.querySelector('.wl-sns-name')
    const av = host.querySelector('.wl-avatar img') || host.querySelector('.wl-avatar')
    out.sns.push({
      name: nameEl ? nameEl.textContent : null,
      avatarTag: av ? av.tagName : null,
      avatarSrc: av && av.getAttribute ? (av.getAttribute('src') || '').slice(0, 90) : null,
      letter: host.querySelector('.wl-avatar-letter') ? host.querySelector('.wl-avatar-letter').textContent : null,
    })
    await act(async () => { root.unmount() })
  }

  // —— 通讯录：一行 ——
  if (m.ListRow) {
    const c = PAYLOAD.contact
    const { host, root } = await render(React.createElement(m.ListRow, { row: c, account: PAYLOAD.account, selected: false, onSelect() {} }))
    const nameEl = host.querySelector('.wl-conv-name')
    const av = host.querySelector('.wl-avatar img') || host.querySelector('.wl-avatar')
    out.contacts.push({
      name: nameEl ? nameEl.textContent : null,
      avatarTag: av ? av.tagName : null,
      avatarSrc: av && av.getAttribute ? (av.getAttribute('src') || '').slice(0, 90) : null,
      letter: host.querySelector('.wl-avatar-letter') ? host.querySelector('.wl-avatar-letter').textContent : null,
    })
    await act(async () => { root.unmount() })
  }

  process.stdout.write('@@RESULT@@' + JSON.stringify(out))
})().catch((err) => { process.stderr.write(String((err && err.stack) || err)); process.exit(1) })
`

const timeline = await rpc('sns.timeline', { account, limit: 2 })
const contacts = await rpc('contacts.list', { account, refresh: false })
const post = (timeline.posts || [])[0]
const contact = (contacts.contacts || [])[0]

const esbuild = require('C:/myself/projects/my/open-source/dsh-vyra-plugins/plugins/vyra-wechat-local/node_modules/esbuild')
const outDir = mkdtempSync(join(dirname(NM), 'node_modules', '.wl-probe-'))
const bundleFile = join(outDir, 'ui.cjs')
writeFileSync(join(outDir, 'entry.js'), [
  `export { PostCard, FeedPane } from 'C:/myself/projects/my/open-source/dsh-vyra-plugins/plugins/vyra-wechat-local/src/live/components/sns-feed.js'`,
  `export { ListRow } from 'C:/myself/projects/my/open-source/dsh-vyra-plugins/plugins/vyra-wechat-local/src/live/components/conversation-rows.js'`,
].join('\n'), 'utf8')
await esbuild.build({
  entryPoints: [join(outDir, 'entry.js')],
  bundle: true, format: 'cjs', platform: 'node', outfile: bundleFile, logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/*', 'react/*'],
})

const childFile = join(outDir, 'child.cjs')
writeFileSync(childFile, CHILD, 'utf8')
const { execFileSync } = await import('node:child_process')
const payload = JSON.stringify({ post, contact, account })
const stdout = execFileSync(process.execPath, [childFile, bundleFile, payload], { encoding: 'utf8', timeout: 60000 })
const marker = stdout.lastIndexOf('@@RESULT@@')
console.log(stdout.slice(marker + '@@RESULT@@'.length))
