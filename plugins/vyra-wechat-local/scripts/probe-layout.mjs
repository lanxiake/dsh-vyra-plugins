// 用真 DOM 量通讯录列表 / 朋友圈好友列表的**实际布局**，而不是靠猜。
//
// 用户第 4 条：
//   -「朋友圈，用户列表展示的样式不对，横着的，不应该是竖着的列表吗」→ 好友列表应当是
//     一列竖排、自己滚、每行「头像 + 名字 + 条数」；
//   -「通讯录按字母搜索，通讯录列表默认都排到字母下面的了，通讯录列表需要顶到上方」
//     → 字母头之后的第一组应当**紧贴列表顶部**，不被推开。
//
// 这条脚本把真组件挂进真 DOM，然后读**计算后的样式与几何**，把「横排还是竖排」
// 「第一行离顶部多远」这些事实打出来。CSS 的问题只有用 CSS 的答案才说得清。
//
// 跑法：node scripts/probe-layout.mjs
import { createRequire } from 'node:module'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
const NM = 'C:/Users/75791/.dsh/profiles/desktop/node_modules'
const ROOT = 'C:/myself/projects/my/open-source/dsh-vyra-plugins/plugins/vyra-wechat-local'

const CHILD = String.raw`
const { createRequire } = require('node:module')
const NM = ${JSON.stringify(NM)}
const BUNDLE = process.argv[2]
const R = createRequire(NM + '/x.js')
const jsdom = R('jsdom')
const CSS = R('node:fs').readFileSync(process.argv[3], 'utf8')

const dom = new jsdom.JSDOM(
  '<!doctype html><html><head><style>' + CSS + '</style></head><body><div id="app" class="wl-root"></div></body></html>',
  { url: 'http://localhost/', pretendToBeVisual: true },
)
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.HTMLElement = dom.window.HTMLElement
globalThis.Event = dom.window.Event
globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window)
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const React = R('react')
const ReactDOM = R('react-dom/client')
const { act } = React
const mod = require(BUNDLE)
const m = mod.default || mod
const PeopleList = m.SNS_TEST_HOOKS && m.SNS_TEST_HOOKS.PeopleList
const ContactRow = m.CONTACTS_TEST_HOOKS && m.CONTACTS_TEST_HOOKS.ContactRow

const out = {}
const styleOf = (el) => {
  if (!el) return null
  const cs = dom.window.getComputedStyle(el)
  return {
    display: cs.display,
    flexDirection: cs.flexDirection,
    flexWrap: cs.flexWrap,
    maxHeight: cs.maxHeight,
    overflowY: cs.overflowY,
    position: cs.position,
    top: cs.top,
  }
}

;(async () => {
  const host = document.getElementById('app')
  const root = ReactDOM.createRoot(host)

  // —— 朋友圈：好友列表 ——
  if (PeopleList) {
    const people = [
      { username: 'wxid_a', name: '廖富英', posts: 99 },
      { username: 'wxid_b', name: '黄煜炜妈妈', posts: 32 },
    ]
    await act(async () => {
      root.render(React.createElement('div', { className: 'wl-sns-filter-people' },
        React.createElement(PeopleList, { people, picked: [], onToggle() {}, account: 'wxid_me' })))
    })
    const list = host.querySelector('.wl-sns-people')
    out.snsPeople = styleOf(list)
    out.snsRowCount = host.querySelectorAll('.wl-sns-person').length
  }

  await act(async () => { root.unmount() })

  // —— 通讯录：一行（字母头由页面拼，这里量行本身的定位） ——
  // 卸载过的 root 不能再用（React 会抛 "Cannot update an unmounted root"），新开一个。
  if (ContactRow) {
    const host2 = document.createElement('div')
    document.body.appendChild(host2)
    const root2 = ReactDOM.createRoot(host2)
    await act(async () => {
      root2.render(React.createElement('div', { className: 'wl-contact-groups' },
        React.createElement('div', { className: 'wl-contact-letter' }, 'A'),
        React.createElement(ContactRow, {
          row: { talker: 'wxid_a', name: '安琪', type: 'friend' },
          account: 'wxid_me',
          selected: false,
          onSelect() {},
        })))
    })
    const letter = host2.querySelector('.wl-contact-letter')
    const firstRow = host2.querySelector('.wl-row')
    out.contactLetter = styleOf(letter)
    out.letterText = letter ? letter.textContent : null
    out.hasFirstRow = !!firstRow
    await act(async () => { root2.unmount() })
  }

  await act(async () => { root.unmount() })
  process.stdout.write('@@RESULT@@' + JSON.stringify(out))
})().catch((err) => { process.stderr.write(String((err && err.stack) || err)); process.exit(1) })
`

const esbuild = require(join(ROOT, 'node_modules/esbuild'))
const outDir = mkdtempSync(join(dirname(NM), 'node_modules', '.wl-layout-'))
const bundleFile = join(outDir, 'ui.cjs')
writeFileSync(join(outDir, 'entry.js'), [
  // 页面只导出 `Component`，内部组件挂在 `*_TEST_HOOKS` 上（渲染冒烟也是这么取的）。
  `export { SNS_TEST_HOOKS } from '${ROOT}/src/live/pages/sns/index.js'`,
  `export { CONTACTS_TEST_HOOKS } from '${ROOT}/src/live/pages/contacts/index.js'`,
].join('\n'), 'utf8')
await esbuild.build({
  entryPoints: [join(outDir, 'entry.js')],
  bundle: true, format: 'cjs', platform: 'node', outfile: bundleFile, logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/*', 'react/*'],
})

const childFile = join(outDir, 'child.cjs')
writeFileSync(childFile, CHILD, 'utf8')
const cssFile = join(ROOT, 'src/live/styles.css')
const { execFileSync } = await import('node:child_process')
const stdout = execFileSync(process.execPath, [childFile, bundleFile, cssFile], { encoding: 'utf8', timeout: 60000 })
const marker = stdout.lastIndexOf('@@RESULT@@')
console.log(stdout.slice(marker + '@@RESULT@@'.length))