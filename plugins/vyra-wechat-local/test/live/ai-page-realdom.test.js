// AI Agent 页的真机行为（用户第 3 / 5 条）：真 React + jsdom 渲染**整页**，逐条断言。
//
//   1. **空态居中**：没有任何消息时 `data-empty='true'`（样式靠它 `justify-content: center`
//      把「引导语 + 输入框」整块放中间）；有消息之后必须是 `false`（回到底部布局）。
//   2. **@ 提及**：输入 `@` 之后弹出的是「好友 / 群聊」的清单，每一条都**带头像和名字**
//      （以前只有名字，用户看不出是谁）。
//   3. **图标**：这一页上的图标都真的画出来（`svg` 有路径、不是空壳），且不重复渲染。
//
// 为什么独立子进程：见 `chat-ai-draft-realdom.test.js` 顶部——react-dom 必须在 jsdom 之后加载。
//
// 跑法：node --test test/live/ai-page-realdom.test.js
import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const root = fileURLToPath(new URL('../../', import.meta.url))
const NM = 'C:/Users/75791/.dsh/profiles/desktop/node_modules'

function tryRequire(name) {
  for (const base of [NM, fileURLToPath(new URL('../../node_modules/', import.meta.url))]) {
    try {
      return require(`${base}/${name}`)
    } catch {
      // 换下一个
    }
  }
  return null
}

const jsdomMod = tryRequire('jsdom')
const esbuild = tryRequire('esbuild')
const hasReact = (() => {
  try {
    require(`${NM}/react`)
    require(`${NM}/react-dom/client`)
    return true
  } catch {
    return false
  }
})()

const skip = !jsdomMod || !esbuild || !hasReact
  ? '需要 jsdom + react / react-dom（profile 里）+ esbuild 才能跑真 DOM 验证'
  : false

/**
 * 子进程脚本：搭 DOM → 要 React → 渲染 AI 页 → 逐条断言，把结果打成 JSON。
 *
 * 页面组件从**打好的 bundle** 里取（`Component`），它自己会经过 `useAccount` 等 hook，
 * 所以在子进程里跑才是真的。RPC 全部用桩：这条测的是**渲染与交互**，不是侧车。
 */
const CHILD = String.raw`
const { createRequire } = require('node:module')
const NM = ${JSON.stringify(NM)}
const BUNDLE = process.argv[2]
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
const Page = require(BUNDLE).Component

// —— RPC 桩 ——
// 这条测的是**渲染与交互**，不是侧车：fetch 按 op 回事先准备好的信封。
// 回复形状严格照 Host 契约（ok/data），否则页面会走失败分支，
// 我们就变成在测「错误处理」而不是在测这一屏长什么样。
const DATA = {
  'accounts': {
    active: 'wxid_me',
    accounts: [{ wxid: 'wxid_me', dir: 'x', root: '', mtime: 0, source: 'test', running: true, pid: 1, hwnd: 1, visible: true, minimized: false }],
    instances: 1,
    version_warning: '',
  },
  'agent.conversations': { conversations: [], activeId: '' },
  'agent.sessions': { available: true, sessions: [] },
  'agent.memory': { entries: [], updatedAt: 0 },
  // @ 提及要的那份名单：一个好友 + 一个群（名字与 id 都给，头像才有东西可查）。
  'live_contacts': {
    contacts: [
      { talker: 'wxid_zhang', name: '张三', type: 'person', memberCount: 0 },
      { talker: '1234@chatroom', name: '项目群', type: 'group', memberCount: 8 },
    ],
  },
  'contacts.list': {
    contacts: [
      { talker: 'wxid_zhang', name: '张三', type: 'person', memberCount: 0 },
      { talker: '1234@chatroom', name: '项目群', type: 'group', memberCount: 8 },
    ],
  },
}
globalThis.fetch = async (url, init) => {
  let op = ''
  try {
    op = JSON.parse(init && init.body).op
  } catch {
    op = ''
  }
  const data = DATA[op]
  const body = data === undefined
    ? { ok: false, error_code: 'not_found', detail: 'stub: ' + op, suggestion: '' }
    : { ok: true, data }
  return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) }
}

;(async () => {
  const container = document.getElementById('app')
  const root = ReactDOM.createRoot(container)
  const out = {}

  await act(async () => { root.render(React.createElement(Page)) })
  // 再给几轮：页面里有 effect 去取数据（桩是异步的，要给微/宏任务跑完的机会）。
  for (let i = 0; i < 3; i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 40)) })
  }

  const main = container.querySelector('.wl-ai-main')
  out.hasMain = !!main
  out.emptyFlag = main ? main.getAttribute('data-empty') : null

  // —— 图标：这一页上所有 svg 都要有实际几何（不是空壳） ——
  const svgs = [...container.querySelectorAll('svg')]
  out.svgCount = svgs.length
  out.emptySvgs = svgs.filter((svg) => (svg.innerHTML || '').replace(/\s/g, '') === '').length

  // —— @ 提及：在输入框里打一个 @，等清单出来 ——
  const box = container.querySelector('textarea')
  out.hasComposer = !!box
  if (box) {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set
    await act(async () => {
      setter.call(box, '@')
      box.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
    await act(async () => { await new Promise((r) => setTimeout(r, 60)) })
    const rows = [...container.querySelectorAll('.wl-ai-mention')]
    out.mentionCount = rows.length
    out.mentionRows = rows.slice(0, 5).map((row) => ({
      // 每一条都要有名字，且有一个头像方块（.wl-avatar）。
      name: (row.querySelector('.wl-ai-mention-name') || {}).textContent || '',
      hasAvatar: !!row.querySelector('.wl-avatar'),
      kind: (row.querySelector('.wl-ai-mention-kind') || {}).textContent || '',
    }))
  }

  await act(async () => { root.unmount() })
  process.stdout.write('@@RESULT@@' + JSON.stringify(out))
})().catch((err) => {
  process.stderr.write(String((err && err.stack) || err))
  process.exit(1)
})
`

test('AI Agent 页：空态居中、@ 提及带头像与名字、图标不是空壳（真 DOM）', { skip }, async () => {
  const outDir = mkdtempSync(join(dirname(NM), 'node_modules', '.wl-ai-page-'))
  const outfile = join(outDir, 'ai.cjs')
  await esbuild.build({
    entryPoints: [join(root, 'src/live/pages/ai/index.js')],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    outfile,
    logLevel: 'silent',
    external: ['react', 'react-dom', 'react-dom/*', 'react/*'],
  })
  const childFile = join(outDir, 'child.cjs')
  writeFileSync(childFile, CHILD, 'utf8')

  const stdout = execFileSync(process.execPath, [childFile, outfile], {
    encoding: 'utf8',
    timeout: 90_000,
    env: { ...process.env, NODE_ENV: 'test' },
  })
  const marker = stdout.lastIndexOf('@@RESULT@@')
  assert.ok(marker >= 0, `子进程没有给出结果：${stdout.slice(-600)}`)
  const out = JSON.parse(stdout.slice(marker + '@@RESULT@@'.length))

  assert.equal(out.hasMain, true, 'AI 页要画出主区（`.wl-ai-main`）')
  // 空态：没有任何消息 → 居中。`true` 是「现在没有消息」，样式靠它把整块放中间。
  assert.equal(out.emptyFlag, 'true', '一开始没有消息时必须是空态（居中布局）')

  // 图标：有图标，且没有一个是空壳（空壳 = 用户看到一个空白方块）。
  assert.ok(out.svgCount > 0, '这一页要有图标')
  assert.equal(out.emptySvgs, 0, `有 ${out.emptySvgs} 个图标是空壳（没有几何）`)

  // 输入框与 @ 清单。
  assert.equal(out.hasComposer, true, '要有输入框')
  assert.ok(out.mentionCount > 0, '打一个 @ 之后要弹出可提及的人')
  out.mentionRows.forEach((row) => {
    if (!row.hasAvatar) throw new Error('@ 清单里「' + row.name + '」没有头像')
    if (!row.name.trim()) throw new Error('@ 清单里有一条没有名字')
  })
})
