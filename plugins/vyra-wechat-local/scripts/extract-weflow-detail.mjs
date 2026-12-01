// 第二轮采样：**会话行 / 头像 / 空态 / 侧栏宽度**这些"逐项对齐"真正要用的尺寸。
//
// 第一轮（extract-weflow-style.mjs）按「圆角 ≥ 8 且面积大」找卡片，于是漏掉了两样
// 最要紧的东西：**会话行**（每行都很小）和**头像**（正方形圆角块，尺寸恰好不够"卡片"阈值）。
//
// 这一轮换个找法——按**形状与位置**找：
//   头像 = 宽高相等、在 32~56 之间、有圆角或 img 的方块
//   会话行 = 高度 56~96、宽度接近列表宽度的块
//   空态 = 居中的、只有一两行字的容器
//
// 跑法：node scripts/extract-weflow-detail.mjs [port]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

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

const COLLECT = `(() => {
  const pick = (el, props) => {
    if (!el) return null
    const cs = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    const out = { rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } }
    for (const p of props) out[p] = cs.getPropertyValue(p)
    return out
  }
  const BOX = ['background-color','color','border-radius','padding','margin','font-size','font-weight','line-height','display','gap','align-items','overflow']
  const els = [...document.querySelectorAll('*')]

  // 头像：宽高相等、32~64、有圆角
  const avatars = els.filter((el) => {
    const r = el.getBoundingClientRect()
    const rad = parseFloat(getComputedStyle(el).borderRadius)
    return Math.abs(r.width - r.height) < 2 && r.width >= 32 && r.width <= 64 && rad > 0
  }).slice(0, 6)

  // 会话行：高 56~100、宽 > 250，且含头像
  const rows = els.filter((el) => {
    const r = el.getBoundingClientRect()
    return r.height >= 56 && r.height <= 100 && r.width > 250 && el.querySelector('img, div[style*="background-image"]')
  }).slice(0, 5)

  // 空态：页面上只剩一两行字、居中的块
  const empty = els.find((el) => {
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    return r.width > 300 && r.height > 120 && cs.display.includes('flex')
      && cs.justifyContent === 'center' && cs.alignItems === 'center'
  })

  // 侧栏里的列表列（会话列表那一栏）
  const columns = els.filter((el) => {
    const r = el.getBoundingClientRect()
    return r.width >= 240 && r.width <= 460 && r.height > 400
  }).slice(0, 4)

  return {
    route: location.hash,
    viewport: { w: innerWidth, h: innerHeight },
    avatars: avatars.map((el) => ({ tag: el.tagName, cls: (el.className||'').toString().slice(0,70), ...pick(el, BOX) })),
    rows: rows.map((el) => ({ tag: el.tagName, cls: (el.className||'').toString().slice(0,70), ...pick(el, BOX) })),
    empty: pick(empty, BOX),
    columns: columns.map((el) => ({ tag: el.tagName, cls: (el.className||'').toString().slice(0,70), ...pick(el, BOX) })),
  }
})()`

const ROUTES = [['#/chat', '聊天'], ['#/contacts', '通讯录'], ['#/sns', '朋友圈'], ['#/resources', '资源浏览']]

const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
const cdp = new Cdp(page.webSocketDebuggerUrl)
mkdirSync(OUT, { recursive: true })

try {
  await cdp.send('Runtime.enable')
  const out = {}
  for (const [hash, name] of ROUTES) {
    await cdp.eval(`(() => { location.hash = ${JSON.stringify(hash)}; return true })()`)
    await new Promise((r) => setTimeout(r, 1100))
    out[name] = await cdp.eval(COLLECT)
    const d = out[name]
    console.log(`${name.padEnd(6)} 头像 ${d.avatars.length}  行 ${d.rows.length}  列 ${d.columns.length}  空态 ${d.empty ? '✓' : '—'}`)
  }
  writeFileSync(join(OUT, 'detail.json'), JSON.stringify(out, null, 2), 'utf8')

  const chat = out['聊天']
  console.log('\n=== 头像（聊天页）===')
  chat.avatars.slice(0, 3).forEach((a) => console.log(`  ${a.rect.w}×${a.rect.h}  圆角 ${a['border-radius']}  底色 ${a['background-color']}`))
  console.log('\n=== 会话行 ===')
  chat.rows.slice(0, 2).forEach((r) => console.log(`  ${r.rect.w}×${r.rect.h}  圆角 ${r['border-radius']}  内边距 ${r.padding}`))
  console.log('\n=== 列表列 ===')
  chat.columns.slice(0, 2).forEach((c) => console.log(`  ${c.rect.w}px 宽  底色 ${c['background-color']}`))
  console.log('\n产出：' + OUT + '/detail.json')
} finally {
  cdp.close()
}