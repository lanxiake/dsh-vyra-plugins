// 抓用户截图里那五个页面的**真实样式**（分析 / 年报 / 足迹 / 导出 / 备份）。
//
// 用户给了五张 WeFlow 截图，说"还需要使用克隆技能重新修复一下"。
// 上一轮我凭感觉铺样式，所以这次全部从 WeFlow 运行时抓：
// 每个页面里所有"看起来像块"的元素，连同它的背景、边框、圆角、内边距、字号。
//
// 跑法：node scripts/extract-weflow-pages.mjs [port]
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

/**
 * 抓"页面骨架 + 所有卡片 + 所有按钮"的完整样式。
 *
 * 判据比之前细：
 *   卡片 = 有背景色 **或** 有边框，且宽度 > 200、圆角 >= 6
 *   这样"只有边框没有底色"的块也能抓到（截图里分析页的选项行就是这种）。
 */
const COLLECT = `(() => {
  const PROPS = ['background-color','background-image','border','border-color','border-width',
    'border-radius','box-shadow','padding','margin','gap','font-size','font-weight','color',
    'line-height','display','align-items','justify-content','width','height','max-width']

  const grab = (el, label) => {
    if (!el) return null
    const cs = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    if (r.width < 2 || r.height < 2) return null
    const out = {
      label,
      cls: String(el.className || '').slice(0, 60),
      rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
    }
    for (const p of PROPS) {
      const v = cs.getPropertyValue(p)
      if (v && v !== 'none' && v !== 'normal' && v !== 'auto' && v !== 'rgba(0, 0, 0, 0)') out[p] = v
    }
    return out
  }

  const all = [...document.querySelectorAll('*')]

  // 内容区容器：主色区块（在侧栏右侧、占大部分宽度的那个）
  const content = all.find((el) => {
    const r = el.getBoundingClientRect()
    return r.width > innerWidth * 0.6 && r.height > innerHeight * 0.5 && r.left > 100
  })

  // 卡片/块：有底色或边框、够大、有圆角
  const blocks = all.filter((el) => {
    const cs = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    if (r.width < 200 || r.height < 32) return false
    const hasBg = cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent'
    const hasBorder = parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none'
    const radius = parseFloat(cs.borderRadius)
    return (hasBg || hasBorder) && radius >= 6
  }).slice(0, 14)

  // 按钮：有底色或边框的小块
  const buttons = all.filter((el) => {
    const r = el.getBoundingClientRect()
    if (r.height < 22 || r.height > 56 || r.width < 30 || r.width > 420) return false
    const cs = getComputedStyle(el)
    const hasBg = cs.backgroundColor !== 'rgba(0, 0, 0, 0)'
    const hasBorder = parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none'
    return (hasBg || hasBorder) && el.textContent?.trim()
  }).slice(0, 12)

  // 标题：字号 >= 15 的短文本
  const titles = all.filter((el) => {
    const cs = getComputedStyle(el)
    const size = parseFloat(cs.fontSize)
    const text = el.textContent?.trim() || ''
    return size >= 15 && text.length > 0 && text.length < 30 && el.children.length === 0
  }).slice(0, 8)

  return {
    route: location.hash,
    viewport: [innerWidth, innerHeight],
    body: grab(document.body, 'body'),
    content: grab(content, 'content'),
    blocks: blocks.map((el) => grab(el, 'block')).filter(Boolean),
    buttons: buttons.map((el) => grab(el, 'button')).filter(Boolean),
    titles: titles.map((el) => grab(el, 'title')).filter(Boolean),
  }
})()`

const ROUTES = [
  ['#/analytics', '聊天分析'],
  ['#/annual-report', '年度报告'],
  ['#/footprint', '我的足迹'],
  ['#/export', '导出'],
  ['#/backup', '数据库备份'],
]

const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
const pages = list.filter((t) => t.type === 'page' && t.webSocketDebuggerUrl)
if (pages.length === 0) {
  console.error('没有可调试页面（WeFlow 的 Electron 没在跑？）')
  process.exit(1)
}

mkdirSync(OUT, { recursive: true })

// 选主窗口（面积最大）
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
console.log(`主窗口面积 ${bestArea}`)

const out = {}
try {
  await cdp.send('Runtime.enable')
  for (const [hash, name] of ROUTES) {
    await cdp.eval(`(() => { location.hash = ${JSON.stringify(hash)}; return true })()`)
    await new Promise((r) => setTimeout(r, 1200))
    const data = await cdp.eval(COLLECT)
    out[name] = data
    console.log(`${name.padEnd(6)} 块 ${data.blocks.length}  按钮 ${data.buttons.length}  标题 ${data.titles.length}  内容区 ${data.content ? `${data.content.rect[2]}×${data.content.rect[3]}` : '无'}`)
  }
  writeFileSync(`${OUT}/pages.json`, JSON.stringify(out, null, 2), 'utf8')
  console.log(`\n产出：${OUT}/pages.json`)
} finally {
  cdp.close()
}