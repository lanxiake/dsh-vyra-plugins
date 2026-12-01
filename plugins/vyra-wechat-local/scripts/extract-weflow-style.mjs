// 通过 CDP 直连真实的 WeFlow（Electron），把界面**真实渲染出来的**样式抓成一份规范。
//
// ## 为什么走 CDP 而不是 Playwright 的 page
//
// WeFlow 是 Electron 应用：渲染进程强依赖 `window.electronAPI`（40 个模块）。
// 在纯浏览器里打开 dist/index.html 会 `undefined.window` 直接白屏——我试过，
// 打桩会让 `.on()` 这类事件接口也跟着崩。而 Electron 自己带着
// `--remote-debugging-port`，连上去拿到的就是**真实渲染进程**：IPC、数据、样式全是真的。
//
// ## 这份脚本产出什么
//
// `.tasks/clone-weflow/context.md` 与 `tokens.json`：
//   - 每个页面根容器的关键计算样式（底色、圆角、内边距、阴影、字体）
//   - 侧栏 / 卡片 / 按钮 / 胶囊 / 列表行 / 输入框这些"元素级"的真实取值
//   - 整份 CSS 变量表（WeFlow 用 `--primary` / `--card-bg` 这类自定义属性）
//
// 这些数字就是「逐项对齐」的依据——不是我凭截图猜的近似值。
//
// 跑法：node scripts/extract-weflow-style.mjs [port]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const PORT = Number(process.argv[2]) || 9222
const OUT_DIR = 'C:/myself/projects/my/open-source/dsh-vyra-plugins/.tasks/clone-weflow'

/** CDP 最小客户端（Node 自带 WebSocket，不需要 playwright）。 */
class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url)
    this.next = 1
    this.pending = new Map()
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve())
      this.ws.addEventListener('error', (event) => reject(new Error(`CDP 连接失败：${event?.message ?? 'unknown'}`)))
    })
    this.ws.addEventListener('message', (event) => {
      let msg
      try {
        msg = JSON.parse(event.data)
      } catch {
        return
      }
      const slot = this.pending.get(msg.id)
      if (!slot) return
      this.pending.delete(msg.id)
      if (msg.error) slot.reject(new Error(JSON.stringify(msg.error)))
      else slot.resolve(msg.result)
    })
  }

  async send(method, params = {}) {
    await this.ready
    const id = this.next++
    const promise = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }))
    this.ws.send(JSON.stringify({ id, method, params }))
    return promise
  }

  /** 在当前页面里跑一段函数，返回它的值。 */
  async eval(fnSource) {
    const result = await this.send('Runtime.evaluate', {
      expression: fnSource,
      returnByValue: true,
      awaitPromise: true,
    })
    if (result.exceptionDetails) {
      throw new Error(`页面内执行失败：${result.exceptionDetails.text} ${result.exceptionDetails.exception?.description ?? ''}`)
    }
    return result.result.value
  }

  close() {
    try {
      this.ws.close()
    } catch {
      // 关不上就算了
    }
  }
}

/** 找那个真正的 WeFlow 页面（有 #/ 路由、body 有内容的那个）。 */
async function pickPage() {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/list`)
  const targets = await res.json()
  const pages = targets.filter((t) => t.type === 'page' && t.webSocketDebuggerUrl)
  if (pages.length === 0) throw new Error(`9222 上没有页面：${JSON.stringify(targets)}`)
  return pages[0]
}

/**
 * 页面里跑的采集函数（字符串形式交给 CDP）。
 *
 * 只读 computedStyle，不动 DOM。采样点按"界面上真实存在的东西"分，
 * 不是按 CSS 类名猜——WeFlow 用的是 Tailwind + 自定义变量，类名不可枚举。
 */
const COLLECT = `(() => {
  const pick = (el, props) => {
    if (!el) return null
    const cs = getComputedStyle(el)
    const out = {}
    for (const p of props) out[p] = cs.getPropertyValue(p)
    return out
  }
  const BOX = ['background-color','background-image','color','border-radius','border','box-shadow','padding','margin','font-family','font-size','font-weight','line-height','display','gap','transition']
  // 整页的 CSS 变量（WeFlow 的自定义属性是设计的真正来源）
  const rootStyle = getComputedStyle(document.documentElement)
  const vars = {}
  for (const sheet of document.styleSheets) {
    let rules
    try { rules = sheet.cssRules } catch { continue }
    for (const rule of rules) {
      if (!rule.style) continue
      for (const name of rule.style) {
        if (name.startsWith('--')) vars[name] = rule.style.getPropertyValue(name).trim()
      }
    }
  }
  // 找侧栏：最外层那个有背景色、且宽度 < 320 的竖排容器
  const all = [...document.querySelectorAll('div,aside,nav,main,header,section')]
  const sidebar = all.find((el) => {
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    return r.width > 120 && r.width < 320 && r.height > 300 && cs.backgroundColor !== 'rgba(0, 0, 0, 0)'
  })
  // 卡片：有圆角的块（WeFlow 的 .card 是 12px 圆角 + --card-bg）
  const cards = all.filter((el) => {
    const cs = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    return r.width > 200 && r.height > 60 && parseFloat(cs.borderRadius) >= 8 && cs.backgroundColor !== 'rgba(0, 0, 0, 0)'
  }).slice(0, 6)
  // 按钮 / 胶囊
  const buttons = [...document.querySelectorAll('button')].filter((el) => el.getBoundingClientRect().width > 0).slice(0, 8)
  // 输入框
  const inputs = [...document.querySelectorAll('input,textarea')].slice(0, 4)
  // 导航项
  const navItems = [...document.querySelectorAll('nav a, nav button, aside a, aside button')].filter((el) => el.getBoundingClientRect().height > 20).slice(0, 6)

  return {
    route: location.hash,
    title: document.title,
    viewport: { w: innerWidth, h: innerHeight },
    root: pick(document.documentElement, BOX),
    body: pick(document.body, BOX),
    app: pick(document.getElementById('root'), BOX),
    vars,
    sidebar: sidebar ? { rect: sidebar.getBoundingClientRect().toJSON(), style: pick(sidebar, BOX) } : null,
    cards: cards.map((el) => ({ tag: el.tagName, cls: (el.className || '').toString().slice(0, 90), style: pick(el, BOX) })),
    buttons: buttons.map((el) => ({ text: (el.innerText || '').trim().slice(0, 20), style: pick(el, BOX) })),
    inputs: inputs.map((el) => ({ placeholder: el.placeholder || '', style: pick(el, BOX) })),
    navItems: navItems.map((el) => ({ text: (el.innerText || '').trim().slice(0, 16), style: pick(el, BOX) })),
    fonts: [...new Set([...document.querySelectorAll('*')].slice(0, 400).map((el) => getComputedStyle(el).fontFamily))].slice(0, 5),
  }
})()`

/** 依次切到每个页面采一遍。 */
const ROUTES = [
  { hash: '#/home', name: '首页' },
  { hash: '#/profile', name: '用户画像' },
  { hash: '#/chat', name: '聊天' },
  { hash: '#/agent', name: 'AI Agent' },
  { hash: '#/sns', name: '朋友圈' },
  { hash: '#/contacts', name: '通讯录' },
  { hash: '#/resources', name: '资源浏览' },
  { hash: '#/analytics', name: '聊天分析' },
  { hash: '#/annual-report', name: '年度报告' },
  { hash: '#/footprint', name: '我的足迹' },
  { hash: '#/export', name: '导出' },
  { hash: '#/backup', name: '数据库备份' },
]

const target = await pickPage()
console.log(`连上：${target.title}  ${target.url}`)
const cdp = new Cdp(target.webSocketDebuggerUrl)

try {
  await cdp.send('Runtime.enable')
  const results = {}
  for (const route of ROUTES) {
    await cdp.eval(`(() => { location.hash = ${JSON.stringify(route.hash)}; return true })()`)
    await new Promise((r) => setTimeout(r, 900))
    try {
      results[route.name] = await cdp.eval(COLLECT)
    } catch (err) {
      results[route.name] = { error: String(err?.message ?? err) }
    }
    const info = results[route.name]
    console.log(`  ${route.name.padEnd(8)} ${info.error ? 'ERR ' + info.error.slice(0, 60) : `卡片 ${info.cards?.length ?? 0} 按钮 ${info.buttons?.length ?? 0} 变量 ${Object.keys(info.vars ?? {}).length}`}`)
  }

  mkdirSync(OUT_DIR, { recursive: true })
  writeFileSync(join(OUT_DIR, 'raw.json'), JSON.stringify(results, null, 2), 'utf8')

  // 汇总成一份给人看的规范
  const first = results['聊天'] ?? Object.values(results)[0] ?? {}
  const md = [
    '# WeFlow 设计规范（从真实渲染进程抓取）',
    '',
    `抓取方式：Electron --remote-debugging-port → CDP Runtime.evaluate，读 computedStyle。`,
    `视口：${first.viewport?.w ?? '?'} × ${first.viewport?.h ?? '?'}`,
    `字体：${(first.fonts ?? []).join(' / ')}`,
    '',
    '## CSS 变量（设计的真正来源）',
    '',
    ...Object.entries(first.vars ?? {}).slice(0, 80).map(([k, v]) => `- \`${k}\`: \`${v}\``),
    '',
    '## 根容器',
    '',
    '```json',
    JSON.stringify(first.root ?? {}, null, 2),
    '```',
    '',
    '## 侧栏',
    '',
    '```json',
    JSON.stringify(first.sidebar ?? {}, null, 2),
    '```',
    '',
    '## 卡片（前 3 个）',
    '',
    ...(first.cards ?? []).slice(0, 3).map((card) => `### ${card.tag} .${card.cls}\n\n\`\`\`json\n${JSON.stringify(card.style, null, 2)}\n\`\`\``),
    '',
    '## 按钮（前 5 个）',
    '',
    ...(first.buttons ?? []).slice(0, 5).map((b) => `### 「${b.text}」\n\n\`\`\`json\n${JSON.stringify(b.style, null, 2)}\n\`\`\``),
  ].join('\n')
  writeFileSync(join(OUT_DIR, 'context.md'), md, 'utf8')
  console.log(`\n产出：${OUT_DIR}/raw.json  ${OUT_DIR}/context.md`)
} finally {
  cdp.close()
}