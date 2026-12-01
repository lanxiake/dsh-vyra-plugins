// 技能流程的 Phase 1：截图。给用户报的五页各截一张（用于 QA 对照）。
//
// 跑法：node scripts/capture-five-pages.mjs [port]
import { mkdirSync, writeFileSync } from 'node:fs'

const PORT = Number(process.argv[2]) || 9222
const OUT = 'C:/myself/projects/my/open-source/dsh-vyra-plugins/.tasks/clone-weflow/screenshots'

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

const ROUTES = [
  ['#/analytics', 'qa-analytics'],
  ['#/annual-report', 'qa-annual'],
  ['#/footprint', 'qa-footprint'],
  ['#/export', 'qa-export'],
  ['#/backup', 'qa-backup'],
]

const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
const pages = list.filter((t) => t.type === 'page' && t.webSocketDebuggerUrl)
if (pages.length === 0) {
  console.error('没有可调试页面')
  process.exit(1)
}
mkdirSync(OUT, { recursive: true })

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
  console.error('没能连上窗口')
  process.exit(1)
}

try {
  await cdp.send('Runtime.enable')
  await cdp.send('Page.enable')
  for (const [hash, name] of ROUTES) {
    await cdp.eval(`(() => { location.hash = ${JSON.stringify(hash)}; return true })()`)
    await new Promise((r) => setTimeout(r, 1300))
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(`${OUT}/${name}.png`, Buffer.from(data, 'base64'))
    console.log(`${name}.png 已保存`)
  }
} finally {
  cdp.close()
}
console.log(`\n产出目录：${OUT}`)