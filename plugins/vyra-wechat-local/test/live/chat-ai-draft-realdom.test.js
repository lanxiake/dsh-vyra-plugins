// Composer 的 `draft`（聊天页头部「AI 见解 / AI 总结」把回答填进输入框）——**真 DOM 验证**。
//
// ## 为什么是一个独立子进程
//
// React 的受控输入靠合成事件层比对真实 DOM 的 value；它是否肯接一个事件，取决于
// **首次渲染时**看到的 DOM 环境。`node --test` 会把同一个文件里的几个测试跑在**同一个进程**
// 里，而本文件前面的测试先 require 了 react-dom（那时还没有 `globalThis.window`），
// 于是后面这条测试里 `input` 事件会被静默吞掉：DOM 上看着改了字，React 的 state 却没动，
// 下一次渲染又把 DOM 值覆盖回去——**看着像产品 bug，其实是测试环境的时序**。
//
// 所以这条测试把「搭 jsdom → require react-dom → 渲染 → 打字 → 再渲染」整段放进一个
// 子进程：进程里顺序是先有 DOM 再有 React，与宿主（浏览器）一致。
// 产品代码本身不需要任何妥协（同样的步骤在独立进程里 5 步全对）。
//
// 跑法：node --test test/live/chat-ai-draft-realdom.test.js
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

// ---------------------------------------------------------------------------
// 1. assistantTextOf / waitForAgentReply —— 纯逻辑，本进程直接测
// ---------------------------------------------------------------------------

/**
 * 把源码打成一个 CJS 包（react / react-dom external），返回模块。
 *
 * 产物放在 profile 的 `node_modules` **旁边**：CJS 的 `require('react')` 沿目录往上找，
 * 放 %TEMP% 里谁也找不到（`MODULE_NOT_FOUND`）。
 */
const built = new Map()
async function bundle(entry, nodePaths = false) {
  const key = `${entry}|${nodePaths}`
  if (built.has(key)) return built.get(key)
  const outDir = mkdtempSync(join(dirname(NM), 'node_modules', '.wl-ai-draft-'))
  const outfile = join(outDir, 'bundle.cjs')
  await esbuild.build({
    entryPoints: [join(root, entry)],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    outfile,
    logLevel: 'silent',
    external: ['react', 'react-dom', 'react-dom/*', 'react/*'],
    ...(nodePaths ? { nodePaths: [join(NM, '..')] } : {}),
  })
  const mod = require(outfile)
  built.set(key, mod)
  return mod
}

test('assistantTextOf 只取 assistant 的正文块', { skip }, async () => {
  const { assistantTextOf } = await bundle('src/live/pages/chat/index.js')
  assert.equal(assistantTextOf(null), '')
  assert.equal(assistantTextOf({}), '')
  assert.equal(assistantTextOf({ messages: null }), '')
  assert.equal(assistantTextOf({ messages: [{ role: 'assistant' }] }), '')
  assert.equal(assistantTextOf({ messages: [{ blocks: [{ type: 'text', text: '甲' }] }] }), '', '没有 role 不算')
  assert.equal(
    assistantTextOf({
      messages: [
        { role: 'user', blocks: [{ type: 'text', text: '用户那句' }] },
        { role: 'assistant', blocks: [{ type: 'tool', text: '工具调用' }] },
        { role: 'assistant', blocks: [{ type: 'text', text: '要点甲。' }, { type: 'text', text: '   ' }] },
      ],
    }),
    '要点甲。',
    '工具块、空白块、用户那句都不算',
  )
})

test('waitForAgentReply 等 DSH 答完才收手', { skip }, async () => {
  const { waitForAgentReply } = await bundle('src/live/pages/chat/index.js')
  const views = [
    { status: 'running', messages: [] },
    { status: 'running', messages: [{ role: 'assistant', blocks: [{ type: 'text', text: '先说一句' }] }] },
    { status: 'idle', messages: [{ role: 'assistant', blocks: [{ type: 'text', text: '答完了。' }] }] },
  ]
  let calls = 0
  const answer = await waitForAgentReply('s1', {
    read: async () => views[Math.min(calls++, views.length - 1)],
    sleep: async () => {},
    now: () => 0,
    waitMs: 10_000,
  })
  assert.equal(answer.timedOut, false)
  assert.equal(answer.text, '答完了。')
  assert.equal(calls, 3, 'running 期间不许收手')
})

test('waitForAgentReply 超时如实说 timedOut 并交出已读到的字', { skip }, async () => {
  const { waitForAgentReply } = await bundle('src/live/pages/chat/index.js')
  let clock = 0
  const answer = await waitForAgentReply('s2', {
    read: async () => ({
      status: 'running',
      messages: [{ role: 'assistant', blocks: [{ type: 'text', text: '写到一半' }] }],
    }),
    sleep: async (ms) => { clock += ms },
    now: () => clock,
    waitMs: 3_000,
    pollMs: 1_000,
  })
  assert.equal(answer.timedOut, true)
  assert.match(answer.text, /写到一半/)
})

// ---------------------------------------------------------------------------
// 2 + 3. Composer 的 draft（独立子进程里的真 DOM）
// ---------------------------------------------------------------------------

/**
 * 子进程脚本：**先搭 jsdom、再 require react-dom**，然后跑「空 → 填 → 用户改 → 同 at
 * 再渲染 → 新 at」五步，把每一步的输入框内容打成一行 JSON。
 */
const CHILD = String.raw`
const { createRequire } = require('node:module')
const NM = ${JSON.stringify(NM)}
const BUNDLE = process.argv[2]
const R = createRequire(NM + '/x.js')
const jsdom = R('jsdom')

// 1) 先有 DOM
const dom = new jsdom.JSDOM('<!doctype html><body><div id="app"></div></body>', { url: 'http://localhost/' })
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.HTMLElement = dom.window.HTMLElement
globalThis.Event = dom.window.Event
globalThis.IS_REACT_ACT_ENVIRONMENT = true

// 2) 再要 React（它这时才看得见 DOM）
const React = R('react')
const ReactDOM = R('react-dom/client')
const { act } = React
const { Composer } = require(BUNDLE)

;(async () => {
  const container = document.getElementById('app')
  const root = ReactDOM.createRoot(container)
  const conversation = { talker: 'wxid_demo', name: '演示会话' }
  const box = () => container.querySelector('textarea.wl-composer-input')
  const steps = {}
  const render = async (draft) => {
    await act(async () => {
      root.render(React.createElement(Composer, { account: 'wxid_me', conversation, onSent() {}, draft }))
    })
  }
  const type = async (value) => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set
    await act(async () => {
      setter.call(box(), value)
      box().dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
  }

  await render(null)
  steps.empty = box() ? box().value : null

  await render({ text: 'AI 的见解：主要在聊明天的时间。', at: 1000 })
  steps.filled = box().value

  await type('我自己改的')
  steps.typed = box().value

  await render({ text: 'AI 的见解：主要在聊明天的时间。', at: 1000 })
  steps.sameAt = box().value

  await render({ text: '第二份见解', at: 2000 })
  steps.newAt = box().value

  await act(async () => { root.unmount() })
  process.stdout.write('@@RESULT@@' + JSON.stringify(steps))
})().catch((err) => {
  process.stderr.write(String(err && err.stack || err))
  process.exit(1)
})
`

test('Composer 把 draft 填进输入框，同一个 at 只填一次（真 DOM，独立进程）', { skip }, async () => {
  // 先打一次包（子进程直接 require 它）。
  await bundle('src/live/pages/chat/composer.js')
  const outDir = mkdtempSync(join(dirname(NM), 'node_modules', '.wl-ai-draft-'))
  // `bundle()` 打的产物在上面那个同款目录里——子进程只需要路径，重新打一份到已知位置。
  const outfile = join(outDir, 'composer.cjs')
  await esbuild.build({
    entryPoints: [join(root, 'src/live/pages/chat/composer.js')],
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
    timeout: 60_000,
  })
  const marker = stdout.lastIndexOf('@@RESULT@@')
  assert.ok(marker >= 0, `子进程没有给出结果：${stdout.slice(-400)}`)
  const steps = JSON.parse(stdout.slice(marker + '@@RESULT@@'.length))

  assert.equal(steps.empty, '', '没有草稿时输入框是空的')
  assert.equal(steps.filled, 'AI 的见解：主要在聊明天的时间。', 'draft 必须真的出现在输入框里')
  assert.equal(steps.typed, '我自己改的', '用户的输入要生效')
  assert.equal(steps.sameAt, '我自己改的', '同一个 at 不许再填一次（会把用户改的字冲掉）')
  assert.equal(steps.newAt, '第二份见解', '新的回答要能填进来')
})
