// 第三轮采样：抓 **具体元素的完整样式**（背景、边框、阴影、内边距、字号）。
//
// 前两轮抓的是"变量表"与"尺寸"。但用户说「样式还是有差距，长得不一样」，
// 说明差的不只是数值——是**具体实现**：渐变背景、边框粗细、阴影层次、字体。
//
// 这一轮按页面抓这几类元素，每个都带上完整 computedStyle：
//   侧栏容器 / 内容区容器 / 卡片 / 按钮 / 输入框 / 标题 / 导航项
//
// 跑法：node scripts/extract-weflow-styles.mjs [port]
import { mkdirSync, writeFileSync } from 'node:fs'

const PORT = Number(process.argv[2]) || 9222
const OUT = 'C:/myself/projects/my/open-source/dsh-vyra-plugins/.tasks/clone-weflow'

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url)
    this.next = 1
    this.pending = new Map()
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve())
      this.ws.addEventListener('error', (e) => reject(new Error(`CDP 失败：${e?.message ?? 'unknown'}`)))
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
      msg.error ? slot.reject(new Error(JSON.stringify(msg.error))) : slot.resolve(msg.result)
    })
  }

  async send(method, params = {}) {
    await this.ready
    const id = this.next++
    const promise = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }))
    this.ws.send(JSON.stringify({ id, method, params }))
    return promise
  }

  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text)
    return r.result.value
  }

  close() {
    try {
      this.ws.close()
    } catch {
      // ignore
    }
  }
}

/** 抓一组关键元素的完整样式。 */
const COLLECT = `(() => {
  const PROPS = [
    'background','background-color','background-image','background-size',
    'border','border-color','border-width','border-style','border-radius',
    'box-shadow','padding','margin','gap','font-family','font-size','font-weight',
    'line-height','letter-spacing','color','width','height','display',
    'backdrop-filter','opacity','transition'
  ]
  const grab = (el, label) => {
    if (!el) return null
    const cs = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    const out = { label, tag: el.tagName, cls: String(el.className || '').slice(0, 80),
                  rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] }
    for (const p of PROPS) {
      const v = cs.getPropertyValue(p)
      if (v && v !== 'none' && v !== 'normal' && v !== 'auto') out[p] = v
    }
    return out
  }

  const all = [...document.querySelectorAll('*')]
  const byClass = (re) => all.filter((el) => re.test(String(el.className || '')))

  return {
    route: location.hash,
    viewport: { w: innerWidth, h: innerHeight },
    // 页面主容器：铺满视口的那个
    app: grab(document.querySelector('#app') || document.body, 'app'),
    // 侧栏：宽度 ~200 的那一列
    sidebar: (() => {
      const el = all.find((e) => {
        const r = e.getBoundingClientRect()
        return r.width >= 180 && r.width <= 220 && r.height > innerHeight * 0.7
      })
      return grab(el, 'sidebar')
    })(),
    // 卡片：有背景色且有圆角
    cards: all.filter((el) => {
      const cs = getComputedStyle(el)
      const r = el.getBoundingClientRect()
      const bg = cs.backgroundColor
      const rad = parseFloat(cs.borderRadius)
      return rad >= 10 && r.width > 200 && r.height > 40
        && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent'
    }).slice(0, 4).map((el) => grab(el, 'card')),
    // 主按钮：有强调色背景
    buttons: byClass(/btn|button/i).slice(0, 6).map((el) => grab(el, 'button')),
    // 输入框
    inputs: all.filter((el) => /^(INPUT|TEXTAREA)$/.test(el.tagName)).slice(0, 4).map((el) => grab(el, 'input')),
    // 标题
    titles: all.filter((el) => {
      const cs = getComputedStyle(el)
      const size = parseFloat(cs.fontSize)
      return size >= 16 && el.textContent?.trim().length > 0 && el.textContent.trim().length < 40
    }).slice(0, 5).map((el) => grab(el, 'title')),
    // 导航项
    navItems: byClass(/nav|menu-item|sidebar-item/i).slice(0, 4).map((el) => grab(el, 'nav')),
  }
})()`

const ROUTES = [['#/home', '首页'], ['#/chat', '聊天'], ['#/contacts', '通讯录']]

const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
const pages = list.filter((t) => t.type === 'page' && t.webSocketDebuggerUrl)
if (pages.length === 0) {
  console.error('没有找到可调试的页面（WeFlow 的 Electron 没在跑？）')
  process.exit(1)
}

mkdirSync(OUT, { recursive: true })

// **选主窗口**：WeFlow 会同时开好几个页面（通知小窗 344×114、主窗 ~1400×900）。
// 之前随手取第一个，抓到的全是那个小窗的样式——尺寸对不上，白跑一轮。
// 现在逐个量面积，取最大的那个，并且**保留它的连接**继续用。
let cdp = null
let bestArea = -1
for (const candidate of pages) {
  const probe = new Cdp(candidate.webSocketDebuggerUrl)
  try {
    await probe.send('Runtime.enable')
    const area = await probe.eval('innerWidth * innerHeight').catch(() => 0)
    if (area > bestArea) {
      if (cdp) cdp.close()
      cdp = probe
      bestArea = area
      console.log(`主窗口：${candidate.url}（${area} px²）`)
    } else {
      probe.close()
    }
  } catch {
    probe.close()
  }
}
if (!cdp) {
  console.error('没能连上任何窗口')
  process.exit(1)
}

try {
  const out = {}
  for (const [hash, name] of ROUTES) {
    await cdp.eval(`(() => { location.hash = ${JSON.stringify(hash)}; return true })()`)
    await new Promise((r) => setTimeout(r, 1100))
    out[name] = await cdp.eval(COLLECT)
  }
  writeFileSync(`${OUT}/styles.json`, JSON.stringify(out, null, 2), 'utf8')

  for (const [name, data] of Object.entries(out)) {
    console.log(`\n=== ${name} ===`)
    for (const key of ['app', 'sidebar']) {
      const el = data[key]
      if (!el) continue
      console.log(`  ${key}: ${el.rect[2]}x${el.rect[3]}`)
      if (el['background-image'] && el['background-image'] !== 'none') console.log(`    bg-image: ${el['background-image'].slice(0, 80)}`)
      if (el['background-color']) console.log(`    bg: ${el['background-color']}`)
      if (el['font-family']) console.log(`    font: ${el['font-family'].slice(0, 60)}`)
    }
    if (data.cards?.[0]) {
      const c = data.cards[0]
      console.log(`  card: radius=${c['border-radius']} bg=${c['background-color']} border=${c['border'] || '-'} shadow=${(c['box-shadow'] || '-').slice(0, 50)}`)
      console.log(`    padding=${c.padding}`)
    }
  }
  console.log(`\n产出：${OUT}/styles.json`)
} finally {
  cdp.close()
}