// QA 阶段：量**足迹页时间轴**的真实几何（这是五页里结构最复杂的一页）。
//
// 用户给的第二张截图（足迹）显示：
//   - 顶部四个统计数字是**横排、没有卡片底**（我把它做成了四张卡——完全错了）
//   - 下面是时间轴：左侧时间列 + 竖线 + 圆点 + 内容
//
// 这个脚本把这些元素的真实位置、尺寸、颜色、字号全部量出来，
// 免得我又按"看起来像"去猜。
//
// 跑法：node scripts/probe-footprint-layout.mjs [port]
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

const COLLECT = `(() => {
  const pick = (el) => {
    if (!el) return null
    const cs = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    return {
      rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
      text: (el.textContent || '').trim().slice(0, 30),
      fontSize: cs.fontSize,
      fontWeight: cs.fontWeight,
      color: cs.color,
      bg: cs.backgroundColor,
      border: cs.border,
      radius: cs.borderRadius,
      display: cs.display,
      gap: cs.gap,
      padding: cs.padding,
    }
  }

  const all = [...document.querySelectorAll('*')]

  // 1) 统计数字：字号 >= 24 且只含数字/文字，横排
  const stats = all.filter((el) => {
    const cs = getComputedStyle(el)
    const size = parseFloat(cs.fontSize)
    const text = (el.textContent || '').trim()
    return size >= 24 && text.length > 0 && text.length < 12 && el.children.length === 0
  }).slice(0, 8).map(pick)

  // 2) 时间轴的时间标签（像 "09:00"）
  const times = all.filter((el) => {
    const text = (el.textContent || '').trim()
    return /^\\d{2}:\\d{2}$/.test(text) && el.children.length === 0
  }).slice(0, 6).map(pick)

  // 3) 圆点：宽高相等、小于 20px、有背景色
  const dots = all.filter((el) => {
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    return Math.abs(r.width - r.height) < 2 && r.width >= 4 && r.width <= 20
      && cs.backgroundColor !== 'rgba(0, 0, 0, 0)'
  }).slice(0, 8).map(pick)

  // 4) 竖线：很窄很高、有背景色
  const lines = all.filter((el) => {
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    return r.width <= 4 && r.height > 30 && cs.backgroundColor !== 'rgba(0, 0, 0, 0)'
  }).slice(0, 4).map(pick)

  // 5) 分段控件（全部 25 / @我群聊 0 / 私聊 25）
  const segs = all.filter((el) => {
    const text = (el.textContent || '').trim()
    const r = el.getBoundingClientRect()
    return r.height >= 20 && r.height <= 44 && /^[^]{1,14}$/.test(text) && el.children.length === 0
      && /全部|群聊|私聊/.test(text)
  }).slice(0, 6).map(pick)

  return { stats, times, dots, lines, segs }
})()`

const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
const pages = list.filter((t) => t.type === 'page' && t.webSocketDebuggerUrl)
if (pages.length === 0) {
  console.error('没有可调试页面')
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
  await cdp.eval(`(() => { location.hash = '#/footprint'; return true })()`)
  await new Promise((r) => setTimeout(r, 1500))
  const data = await cdp.eval(COLLECT)

  const show = (label, rows) => {
    console.log(`\n=== ${label}（${rows.length} 个）===`)
    for (const row of rows) {
      console.log(`  [${row.rect.join(',')}] "${row.text}"`)
      console.log(`      font=${row.fontSize}/${row.fontWeight} color=${row.color}`)
      if (row.bg !== 'rgba(0, 0, 0, 0)') console.log(`      bg=${row.bg} radius=${row.radius}`)
      if (row.gap !== 'normal') console.log(`      gap=${row.gap}`)
    }
  }

  show('统计数字', data.stats)
  show('时间标签', data.times)
  show('圆点', data.dots)
  show('竖线', data.lines)
  show('分段控件', data.segs)
} finally {
  cdp.close()
}