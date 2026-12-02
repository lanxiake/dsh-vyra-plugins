// 实测宿主 WebView 是否支持相对色彩语法 `hsl(from <color> h ...)`。
//
// ## 为什么要实测
//
// 用户说「色系太少了，大部分都是黑白灰」。现有六档里 2~5 都掺了 brand-primary、
// 6 档掺了灰，色相被拉得很近——再多加一两档也是"同一个色的深浅"。
//
// 真正能拉开色相的是 **HSL 色相旋转**：`hsl(from var(--brand) calc(h + 90) s l)`。
// 但这是 Chrome 119+ 才有（CSS Color 5 的相对色彩）。宿主 WebView 版本未知，
// 所以先测，再决定用不用——**不靠猜**。
//
// 跑法：node scripts/probe-relative-color.mjs
const PORT = Number(process.argv[2]) || 9222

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

const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
const pages = list.filter((t) => t.type === 'page' && t.webSocketDebuggerUrl)
if (pages.length === 0) {
  console.error('没有可调试页面（WeFlow 没开？）')
  process.exit(1)
}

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

try {
  await cdp.send('Runtime.enable')
  const report = await cdp.eval(`(() => {
    const probe = (value) => {
      const div = document.createElement('div')
      div.style.color = value
      document.body.appendChild(div)
      const got = getComputedStyle(div).color
      div.remove()
      // 不被支持的写法会被丢弃，color 回落到继承值（这里是 body 的颜色）
      const fallback = getComputedStyle(document.body).color
      return { value, got, supported: got !== fallback }
    }
    return {
      ua: navigator.userAgent,
      checks: [
        probe('hsl(from red calc(h + 90) s l)'),
        probe('hsl(from rgb(200, 100, 50) calc(h + 120) s l)'),
        probe('oklch(from red l c calc(h + 120))'),
        probe('color-mix(in srgb, red 50%, blue)'),
        probe('hsl(200 50% 50%)'),
      ],
    }
  })()`)

  console.log('UA:', report.ua.replace(/^.*(Chrome\/[\d.]+).*$/, '$1'))
  console.log('')
  for (const check of report.checks) {
    console.log(`${check.supported ? '✓' : '✗'} ${check.value}`)
    console.log(`    → ${check.got}`)
  }
} finally {
  cdp.close()
}