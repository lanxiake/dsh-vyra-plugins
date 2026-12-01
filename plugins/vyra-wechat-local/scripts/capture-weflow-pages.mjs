// 给跑起来的 WeFlow 每个页面截一张图（CDP Page.captureScreenshot）。
//
// website-cloner 的 Phase 1 就是「截图存参考」。这里不靠人眼看——图落在
// `.tasks/clone-weflow/screenshots/`，之后与插件的截图并排对照。
//
// 跑法：node scripts/capture-weflow-pages.mjs [port]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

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
  ['home', '#/home'], ['profile', '#/profile'], ['chat', '#/chat'], ['agent', '#/agent'],
  ['sns', '#/sns'], ['contacts', '#/contacts'], ['resources', '#/resources'],
  ['analytics', '#/analytics'], ['annual', '#/annual-report'], ['footprint', '#/footprint'],
  ['export', '#/export'], ['backup', '#/backup'],
]

const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
if (!page) throw new Error('没有可用的页面')
const cdp = new Cdp(page.webSocketDebuggerUrl)
mkdirSync(OUT, { recursive: true })

try {
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  for (const [name, hash] of ROUTES) {
    await cdp.eval(`(() => { location.hash = ${JSON.stringify(hash)}; return true })()`)
    await new Promise((r) => setTimeout(r, 1000))
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
    const file = join(OUT, `${name}.png`)
    writeFileSync(file, Buffer.from(shot.data, 'base64'))
    const info = await cdp.eval('(() => { const r = document.body.innerText || ""; return { len: r.length } })()')
    console.log(`  ${name.padEnd(11)} ✓  ${Math.round(shot.data.length / 1024)} KB   文本 ${info.len} 字`)
  }
  console.log(`\n截图落在 ${OUT}`)
} finally {
  cdp.close()
}