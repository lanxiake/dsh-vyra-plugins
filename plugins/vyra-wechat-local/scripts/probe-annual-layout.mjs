// QA：量年度报告页的真实几何（居中卡片 + 整宽按钮）。
//
// 截图（qa-annual.png / 用户给的第二张）显示的结构：
//
//     居中：图标 + "年度报告"(28px) + "选择年份，回顾你的点点滴滴"
//     卡片一「总年度报告」：标题 17px + 副标题 + 两个选择块(时间/年) + **整宽主按钮**
//     卡片二「双人年度报告」：同上 + 右上角「私聊」标签 + 底部一行提示
//
// 这个脚本把卡片宽度、按钮尺寸、选择块尺寸、间距全部量出来。
//
// 跑法：node scripts/probe-annual-layout.mjs [port]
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
  const info = (el) => {
    if (!el) return null
    const cs = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    return {
      rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
      text: (el.textContent || '').trim().slice(0, 40),
      bg: cs.backgroundColor,
      border: cs.border,
      radius: cs.borderRadius,
      padding: cs.padding,
      gap: cs.gap,
      fontSize: cs.fontSize,
      fontWeight: cs.fontWeight,
      color: cs.color,
      display: cs.display,
      flexDirection: cs.flexDirection,
      alignItems: cs.alignItems,
      justifyContent: cs.justifyContent,
      maxWidth: cs.maxWidth,
      boxShadow: cs.boxShadow,
    }
  }

  const all = [...document.querySelectorAll('*')]

  // 卡片：宽 400~900、高 > 150、有底色或边框、有圆角
  const cards = all.filter((el) => {
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    return r.width > 400 && r.width < 900 && r.height > 150
      && parseFloat(cs.borderRadius) >= 10
  }).slice(0, 4)

  // 整宽按钮：宽 > 400 且高 > 35
  const wideButtons = all.filter((el) => {
    const r = el.getBoundingClientRect()
    return r.width > 400 && r.height > 35 && r.height < 70
  }).slice(0, 4)

  // 选择块（"全部 / 时间"、"2026 / 年"）：宽 60~140、高 50~90
  const pickers = all.filter((el) => {
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    return r.width > 55 && r.width < 150 && r.height > 45 && r.height < 100
      && parseFloat(cs.borderRadius) >= 6
  }).slice(0, 6)

  // 居中容器：最大的那个 flex column + center
  const centered = all.find((el) => {
    const cs = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    return cs.display === 'flex' && cs.flexDirection === 'column'
      && cs.alignItems === 'center' && r.width > 500 && r.height > 300
  })

  return {
    route: location.hash,
    centered: info(centered),
    cards: cards.map(info),
    wideButtons: wideButtons.map(info),
    pickers: pickers.map(info),
  }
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
  await cdp.eval(`(() => { location.hash = '#/annual-report'; return true })()`)
  await new Promise((r) => setTimeout(r, 1500))
  const data = await cdp.eval(COLLECT)

  const show = (label, el) => {
    if (!el) {
      console.log(`  ${label}: (无)`)
      return
    }
    console.log(`  ${label} [${el.rect.join(',')}] "${el.text}"`)
    console.log(`      bg=${el.bg} radius=${el.radius} padding=${el.padding}`)
    if (el.border !== '0px none rgb(13, 13, 13)') console.log(`      border=${el.border}`)
    console.log(`      font=${el.fontSize}/${el.fontWeight} gap=${el.gap} maxWidth=${el.maxWidth}`)
  }

  console.log('=== 居中容器 ===')
  show('container', data.centered)
  console.log('\n=== 卡片 ===')
  data.cards.forEach((card, i) => show(`卡${i}`, card))
  console.log('\n=== 整宽按钮 ===')
  data.wideButtons.forEach((button, i) => show(`钮${i}`, button))
  console.log('\n=== 选择块 ===')
  data.pickers.forEach((picker, i) => show(`块${i}`, picker))
} finally {
  cdp.close()
}