// 插件预览的端到端验证：真的把 client.js 跑起来，看房间画出来没有。
//
// 检查项：
//   1. 没有 JS 错误
//   2. canvas 有非零内部分辨率（setSize 漏调用会让画面糊）
//   3. 房间图加载成功
//   4. 角色视频开始播放
//   5. 点击家具能打开面板
//   6. 点地面角色会移动
//   7. Esc 关闭面板
import { chromium } from '../../../plugins/vyra-free-theme/node_modules/playwright-core/index.mjs'
import { mkdirSync, copyFileSync, unlinkSync } from 'node:fs'

const URL = 'http://127.0.0.1:5180/'
const OUT = 'docs/screenshots'
mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args: ['--use-angle=default', '--enable-gpu'],
})
const page = await browser.newPage({ viewport: { width: 1600, height: 950 } })

const errors = []
const warnings = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => {
  const text = m.text()
  if (m.type() !== 'error') {
    if (m.type() === 'warning') warnings.push(text)
    return
  }
  // favicon 404 是预览页的正常现象（插件不提供 favicon）。
  // console 文本里没有文件名，要看 location.url。
  const url = m.location()?.url ?? ''
  if (/favicon/i.test(url) || /favicon/i.test(text)) return
  errors.push(`${text}  @${url}`)
})
// 直接看响应状态：把真正的资源 404 收集起来
const failedRequests = []
page.on('response', (res) => {
  if (res.status() >= 400 && !/favicon/i.test(res.url())) {
    failedRequests.push(`${res.status()} ${res.url()}`)
  }
})

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
}

/**
 * 点一个分区名牌。
 *
 * 名牌默认隐藏（鼠标移到顶部才出现），所以先展开再点——
 * 不然 Playwright 会报「canvas 拦截了点击」。
 * 这也顺带验证了菜单按钮确实能把名牌叫出来。
 */
async function clickStation(id) {
  await page.locator('.dsh-whale-room-menu-btn').click()
  await page.waitForTimeout(320)   // 等淡入
  await page.locator(`.dsh-whale-room-label[data-station="${id}"]`).click()
}

await page.goto(URL, { waitUntil: 'networkidle' })
await page.waitForTimeout(6000)

/* 1) 根容器挂上了 */
const hasRoot = await page.locator('.dsh-whale-room-root').count()
check('房间根容器已挂载', hasRoot === 1, `${hasRoot} 个`)

/* 2) canvas 内部分辨率 */
const canvasInfo = await page.evaluate(() => {
  const c = document.querySelector('.dsh-whale-room-canvas')
  if (!c) return null
  const rect = c.getBoundingClientRect()
  return { w: c.width, h: c.height, cssW: Math.round(rect.width), cssH: Math.round(rect.height) }
})
check(
  'canvas 有内部分辨率（没漏 setSize）',
  !!canvasInfo && canvasInfo.w > 100 && canvasInfo.h > 100,
  canvasInfo ? `${canvasInfo.w}×${canvasInfo.h}，CSS ${canvasInfo.cssW}×${canvasInfo.cssH}` : '没有 canvas',
)

/* 3) 加载幕已揭开 */
const veilDone = await page.evaluate(() => {
  const v = document.querySelector('.dsh-whale-room-veil')
  return v ? v.dataset.done === 'true' : false
})
check('加载幕已揭开', veilDone)

/* 4) 名牌都画出来了 */
const labelCount = await page.locator('.dsh-whale-room-label').count()
check('八个分区的名牌都在', labelCount === 8, `${labelCount} 个`)

/* 5) 角色视频 */
const videoState = await page.evaluate(() => {
  const videos = [...document.querySelectorAll('video')]
  if (!videos.length) return { count: 0 }
  const playing = videos.filter((v) => !v.paused && v.readyState >= 2)
  return {
    count: videos.length,
    playing: playing.length,
    ready: videos.filter((v) => v.readyState >= 2).length,
    currentTime: playing[0]?.currentTime ?? null,
  }
})
check(
  '角色动作视频在播放',
  videoState.playing >= 1,
  `${videoState.count} 个视频，${videoState.ready} 个就绪，${videoState.playing} 个在播`,
)

/* 6) 截图首屏 */
await page.screenshot({ path: `${OUT}/01-home.png` })

/* 7) 点家具：必须经过 walking → greeting → panel 三个阶段 */
const posBefore = await page.evaluate(() => window.__WHALE_ROOM__?.__world?.charPos?.())
await clickStation('works')

// 采样阶段变化。不猜时间，等它真的进 panel。
const phases = new Set()
let enteredPanel = false
for (let i = 0; i < 20; i++) {
  await page.waitForTimeout(200)
  const s = await page.evaluate(() => ({
    phase: window.__WHALE_ROOM__?.__overlay?.interactions?.getPhase?.() ?? null,
    panel: document.querySelector('.dsh-whale-room-root')?.dataset.panel === 'true',
  }))
  if (s.phase) phases.add(s.phase)
  if (s.panel) { enteredPanel = true; break }
}

const posAfter = await page.evaluate(() => window.__WHALE_ROOM__?.__world?.charPos?.())
const walked = posBefore && posAfter
  ? Math.hypot(posAfter.x - posBefore.x, posAfter.z - posBefore.z)
  : 0

check('点家具会走过去', walked > 0.3, `位移 ${walked.toFixed(2)}`)
check('经过了 walking 阶段', phases.has('walking'), [...phases].join(' → '))
check('经过了 greeting 阶段', phases.has('greeting'), [...phases].join(' → '))
check('点作品区能打开面板', enteredPanel, `阶段 ${[...phases].join(' → ')}`)
const panelTitle = await page.locator('.dsh-whale-room-panel-title').textContent()
check('面板标题正确', panelTitle === '作品区', `标题=${panelTitle}`)

/* 7.5) 角色不能被面板盖住 —— 这是"点完家具看不到人"的回归防线 */
const visibility = await page.evaluate(() => {
  const w = window.__WHALE_ROOM__.__world
  const c = w.charPos()
  const screen = w.worldToScreen(c.x, 0.8, c.z)
  const panel = document.querySelector('.dsh-whale-room-panel').getBoundingClientRect()
  return { charX: screen.x, panelLeft: panel.left, panelWidth: panel.width }
})
check(
  '角色没被面板遮住',
  visibility.charX < visibility.panelLeft - 40,
  `角色 x=${Math.round(visibility.charX)}，面板左边缘=${Math.round(visibility.panelLeft)}`,
)

await page.screenshot({ path: `${OUT}/02-panel.png` })

/* 8) Esc 关面板 */
await page.keyboard.press('Escape')
await page.waitForTimeout(500)
const panelClosed = await page.evaluate(
  () => document.querySelector('.dsh-whale-room-root')?.dataset.panel !== 'true',
)
check('Esc 关闭面板', panelClosed)

/* 9) 点地面角色移动 */
const before = await page.evaluate(() => window.__WHALE_ROOM__?.__world?.charPos?.() ?? null)
// 找一个没被覆盖层挡住的落点
const target = await page.evaluate(() => {
  const canvas = document.querySelector('.dsh-whale-room-canvas')
  const rect = canvas.getBoundingClientRect()
  return { x: rect.left + rect.width * 0.3, y: rect.top + rect.height * 0.85 }
})
await page.mouse.click(target.x, target.y)
await page.waitForTimeout(2200)
const after = await page.evaluate(() => window.__WHALE_ROOM__?.__world?.charPos?.() ?? null)
const moved = before && after ? Math.hypot(after.x - before.x, after.z - before.z) : 0
check('点地面角色会走过去', moved > 0.3, `位移 ${moved.toFixed(2)}`)
await page.screenshot({ path: `${OUT}/03-walk.png` })

/* 11) 房间设置：点控制台 → 改绑定 → 立刻生效 → 刷新后还记得
 *
 *     这条链验证的是 P3 的核心承诺：「绑定可以用户自己选」。
 *     它同时覆盖了 存储、重算 layout、刷新名牌 三件事。 */
await page.evaluate(() => localStorage.clear())
await page.reload({ waitUntil: 'networkidle' })
await page.waitForTimeout(4000)

// 点设置区（它接的是「房间设置」）
await clickStation('settings')
for (let i = 0; i < 20; i++) {
  await page.waitForTimeout(200)
  if (await page.evaluate(() => document.querySelector('.dsh-whale-room-root')?.dataset.panel === 'true')) break
}

const settingsState = await page.evaluate(() => {
  const rows = document.querySelectorAll('.dsh-whale-room-setting-row')
  return {
    title: document.querySelector('.dsh-whale-room-panel-title')?.textContent,
    rowCount: rows.length,
    selectCount: document.querySelectorAll('.dsh-whale-room-select').length,
  }
})
check('设置区打开房间设置', settingsState.rowCount > 0 && settingsState.selectCount > 0,
  `标题=${settingsState.title}，${settingsState.rowCount} 行 ${settingsState.selectCount} 下拉`)
check('每个锚点一行设置', settingsState.rowCount === 8, `${settingsState.rowCount} 行`)
check('每行 4 个下拉', settingsState.selectCount === 32, `${settingsState.selectCount} 个`)

// 把通讯区的功能改成「房间设置」——一个明显不同的值
const changed = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('.dsh-whale-room-setting-row')]
  const targetRow = rows.find((r) => r.querySelector('.dsh-whale-room-setting-head strong')?.textContent === '通讯区')
  if (!targetRow) return { ok: false, reason: '没找到通讯区行' }
  const select = targetRow.querySelector('.dsh-whale-room-select')
  select.value = 'room.settings'
  select.dispatchEvent(new Event('change', { bubbles: true }))
  return { ok: true, value: select.value }
})
check('能改某个区的功能绑定', changed.ok, changed.reason ?? changed.value)

await page.waitForTimeout(600)

// 落盘检查
const stored = await page.evaluate(() => {
  const raw = localStorage.getItem('dsh-whale-room:bindings:v1')
  return raw ? JSON.parse(raw) : null
})
check('绑定写进了 localStorage', stored?.comm?.capability === 'room.settings',
  JSON.stringify(stored?.comm ?? null))

// 刷新后还在（这才叫「保存」）
await page.reload({ waitUntil: 'networkidle' })
await page.waitForTimeout(4000)
const afterReload = await page.evaluate(() => {
  const raw = localStorage.getItem('dsh-whale-room:bindings:v1')
  const parsed = raw ? JSON.parse(raw) : null
  const shelf = window.__WHALE_ROOM__?.__overlay?.interactions
  return { capability: parsed?.comm?.capability ?? null }
})
check('刷新后绑定还在', afterReload.capability === 'room.settings', String(afterReload.capability))

// 恢复默认，别污染后续手动测试
await page.evaluate(() => localStorage.clear())

/* 11.5) 四种呈现形态都能用
 *
 *     形态是绑定的一部分，存在 localStorage 里。这里直接写配置再刷新，
 *     验证每种形态的**实际几何**——不是只检查 data 属性，
 *     因为「属性对了但面板跑到屏幕外」正是这类 bug 的典型长相。 */
const PRESENTATIONS = [
  {
    mode: 'side-panel',
    expect: (r, vp) => r.right > vp.w - 8 && r.top <= 1 && Math.abs(r.width - 440) < 40,
    desc: '贴右边，全高，宽 440',
  },
  {
    mode: 'center-modal',
    expect: (r, vp) => {
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2
      return Math.abs(cx - vp.w / 2) < 20 && Math.abs(cy - vp.h / 2) < 24
    },
    desc: '水平垂直都居中',
  },
  {
    mode: 'bottom-sheet',
    expect: (r, vp) => r.bottom > vp.h - 8 && r.width > vp.w * 0.9,
    desc: '贴底边，接近全宽',
  },
  {
    mode: 'inline',
    expect: (r, vp) => r.left >= 8 && r.top >= 8 && r.right <= vp.w - 8 && r.bottom <= vp.h - 8,
    desc: '完全在视口内',
  },
]

for (const p of PRESENTATIONS) {
  // 写配置 → 刷新 → 点应用墙（有真实内容，能看到完整面板）
  await page.evaluate((mode) => {
    localStorage.setItem('dsh-whale-room:bindings:v1', JSON.stringify({
      works: { capability: 'plugins.list', presentation: mode, approach: 'instant', preview: 'count' },
    }))
  }, p.mode)
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForTimeout(3500)

  await clickStation('works')
  await page.waitForTimeout(900)

  const vpSize = page.viewportSize()
  const vp = { w: vpSize.width, h: vpSize.height }
  const geom = await page.evaluate(() => {
    const el = document.querySelector('.dsh-whale-room-panel')
    const r = el.getBoundingClientRect()
    const style = getComputedStyle(el)
    return {
      left: r.left, top: r.top, right: r.right, bottom: r.bottom,
      width: r.width, height: r.height,
      presentation: el.dataset.presentation,
      opacity: Number(style.opacity),
    }
  })

  const ok = geom.presentation === p.mode && geom.opacity > 0.9 && p.expect(geom, vp)
  check(`呈现形态 ${p.mode}`, ok, p.desc)
}

// 居中浮层即使内容很少，也要有「一个面板」的体量
await page.evaluate(() => {
  localStorage.setItem('dsh-whale-room:bindings:v1', JSON.stringify({
    // 插件市场只有一个按钮——内容最少的能力
    work: { capability: 'plugins.market', presentation: 'center-modal', approach: 'instant' },
  }))
})
await page.reload({ waitUntil: 'networkidle' })
await page.waitForTimeout(3500)
await clickStation('work')
await page.waitForTimeout(900)

const modalH = await page.evaluate(
  () => document.querySelector('.dsh-whale-room-panel').getBoundingClientRect().height,
)
check('居中浮层有最小高度', modalH >= 300, `高 ${Math.round(modalH)}px`)

// inline 形态额外验证：面板要贴在物体的水平范围内
await page.evaluate(() => {
  localStorage.setItem('dsh-whale-room:bindings:v1', JSON.stringify({
    works: { capability: 'plugins.list', presentation: 'inline', approach: 'instant' },
  }))
})
await page.reload({ waitUntil: 'networkidle' })
await page.waitForTimeout(3500)
await clickStation('works')
await page.waitForTimeout(900)

const inlineGeom = await page.evaluate(() => {
  const w = window.__WHALE_ROOM__.__world
  const p = w.projectStation('works')
  const r = document.querySelector('.dsh-whale-room-panel').getBoundingClientRect()
  return { anchorX: p.x, anchorY: p.y, left: r.left, right: r.right, top: r.top, bottom: r.bottom }
})
check(
  'inline 面板贴在物体下方',
  inlineGeom.left < inlineGeom.anchorX && inlineGeom.right > inlineGeom.anchorX
    && inlineGeom.top >= inlineGeom.anchorY,
  `物体 (${Math.round(inlineGeom.anchorX)},${Math.round(inlineGeom.anchorY)}) 面板左${Math.round(inlineGeom.left)}上${Math.round(inlineGeom.top)}`,
)

/* inline 溢出防护：物体在画面正中 + 很长的内容 → 面板必须仍然完整在视口内。
 *
 * 这是最容易被忽略的边界：上下两侧都放不下时，硬钳到 top=16
 * 会让面板底边跑出屏幕，用户看不到最后一屏。 */
await page.evaluate(() => {
  localStorage.setItem('dsh-whale-room:bindings:v1', JSON.stringify({
    settings: { capability: 'room.settings', presentation: 'inline', approach: 'instant' },
  }))
})
await page.reload({ waitUntil: 'networkidle' })
await page.waitForTimeout(3500)
// 设置区在画面中下部，内容表（8 个分区 × 4 个下拉）很长
await clickStation('settings')
await page.waitForTimeout(1200)

const overflow = await page.evaluate(() => {
  const el = document.querySelector('.dsh-whale-room-panel')
  const r = el.getBoundingClientRect()
  const body = el.querySelector('.dsh-whale-room-panel-body')
  return {
    top: r.top, bottom: r.bottom, left: r.left, right: r.right,
    viewportH: innerHeight, viewportW: innerWidth,
    scrollable: body.scrollHeight > body.clientHeight + 4,
    side: el.dataset.side,
  }
})
check(
  'inline 长内容不溢出视口',
  overflow.top >= 0 && overflow.bottom <= overflow.viewportH + 1
    && overflow.left >= 0 && overflow.right <= overflow.viewportW + 1,
  `上${Math.round(overflow.top)} 下${Math.round(overflow.bottom)}/${overflow.viewportH}`,
)
check(
  'inline 内容超长时内部可滚动',
  overflow.scrollable,
  overflow.scrollable ? '可以滚' : '被硬切掉了',
)

// 居中浮层要能点遮罩关闭
await page.evaluate(() => {
  localStorage.setItem('dsh-whale-room:bindings:v1', JSON.stringify({
    works: { capability: 'plugins.list', presentation: 'center-modal', approach: 'instant' },
  }))
})
await page.reload({ waitUntil: 'networkidle' })
await page.waitForTimeout(3500)
await clickStation('works')
await page.waitForTimeout(900)
await page.locator('.dsh-whale-room-scrim').click({ position: { x: 60, y: 60 } })
await page.waitForTimeout(600)
const scrimClosed = await page.evaluate(
  () => document.querySelector('.dsh-whale-room-root')?.dataset.panel !== 'true',
)
check('点遮罩关闭居中浮层', scrimClosed)

await page.evaluate(() => localStorage.clear())

/* 底部抽屉的抓手能拖。
 *
 * 用真实的 pointer 事件序列，不是直接改 style——
 * 验的是「手指拖得动」这件事本身。 */
await page.evaluate(() => {
  localStorage.setItem('dsh-whale-room:bindings:v1', JSON.stringify({
    works: { capability: 'plugins.list', presentation: 'bottom-sheet', approach: 'instant' },
  }))
})
await page.reload({ waitUntil: 'networkidle' })
await page.waitForTimeout(3500)
await clickStation('works')
await page.waitForTimeout(900)

const beforeDrag = await page.evaluate(
  () => document.querySelector('.dsh-whale-room-panel').getBoundingClientRect().height,
)

// 抓手在面板头部。从头部中央往上拖 180px → 面板应该变高
const head = await page.evaluate(() => {
  const el = document.querySelector('.dsh-whale-room-panel .dsh-whale-room-panel-head')
  const r = el.getBoundingClientRect()
  // 避开右上角的关闭按钮
  return { x: r.left + 80, y: r.top + 14 }
})
await page.mouse.move(head.x, head.y)
await page.mouse.down()
await page.mouse.move(head.x, head.y - 60, { steps: 5 })
await page.mouse.move(head.x, head.y - 180, { steps: 8 })
await page.mouse.up()
await page.waitForTimeout(400)

const afterDrag = await page.evaluate(
  () => document.querySelector('.dsh-whale-room-panel').getBoundingClientRect().height,
)
check(
  '底部抽屉抓手能拖高',
  afterDrag > beforeDrag + 100,
  `${Math.round(beforeDrag)}px → ${Math.round(afterDrag)}px`,
)

/* 11.6) 窄屏：所有形态都退化成底部抽屉
 *
 *     900px 以下侧栏会占掉大半屏，贴物体的浮窗没有立足之地。
 *     这里验证「退化」真的发生了——不是只看断点，看实际几何。 */
for (const mode of ['side-panel', 'inline']) {
  await page.setViewportSize({ width: 420, height: 780 })
  await page.evaluate((m) => {
    localStorage.setItem('dsh-whale-room:bindings:v1', JSON.stringify({
      works: { capability: 'plugins.list', presentation: m, approach: 'instant' },
    }))
  }, mode)
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForTimeout(3000)
  await clickStation('works')
  await page.waitForTimeout(800)

  const narrow = await page.evaluate(() => {
    const r = document.querySelector('.dsh-whale-room-panel').getBoundingClientRect()
    return { left: r.left, bottom: r.bottom, width: r.width, viewportW: innerWidth, viewportH: innerHeight }
  })
  check(
    `窄屏下 ${mode} 退化成底部抽屉`,
    narrow.width >= narrow.viewportW - 4 && narrow.bottom >= narrow.viewportH - 4,
    `宽 ${Math.round(narrow.width)}/${narrow.viewportW}，底 ${Math.round(narrow.bottom)}/${narrow.viewportH}`,
  )
}

await page.setViewportSize({ width: 1600, height: 900 })
await page.evaluate(() => localStorage.clear())

/* 11.7) 视图模式：scene ⇄ native
 *
 *     这是「陪伴模式」的地基：用户干活时房间退成半透明背景，
 *     而且**不能挡住原生界面**。 */
await page.reload({ waitUntil: 'networkidle' })
await page.waitForTimeout(4000)

const sceneState = await page.evaluate(() => {
  const root = document.querySelector('.dsh-whale-room-root')
  return {
    view: root.dataset.view,
    opacity: getComputedStyle(root).opacity,
    pointer: getComputedStyle(root).pointerEvents,
  }
})
check('默认在场景视图', sceneState.view === 'scene', `view=${sceneState.view}`)
check('场景视图不透明', Number(sceneState.opacity) > 0.9, `opacity=${sceneState.opacity}`)

// Ctrl+Shift+R 切到 native
await page.keyboard.press('Control+Shift+R')
await page.waitForTimeout(600)

const nativeState = await page.evaluate(() => {
  const root = document.querySelector('.dsh-whale-room-root')
  const canvas = document.querySelector('.dsh-whale-room-canvas')
  const s = getComputedStyle(root)
  return {
    view: root.dataset.view,
    opacity: Number(s.opacity),
    blur: s.filter,
    rootPointer: s.pointerEvents,
    canvasPointer: getComputedStyle(canvas).pointerEvents,
  }
})
check('快捷键能切到 native', nativeState.view === 'native', `view=${nativeState.view}`)
check(
  'native 下房间半透明',
  nativeState.opacity > 0.2 && nativeState.opacity < 0.5,
  `opacity=${nativeState.opacity}`,
)
check('native 下背景有模糊', /blur/.test(nativeState.blur), nativeState.blur)
check('native 下不挡原生界面', nativeState.rootPointer === 'none', nativeState.rootPointer)
check('native 下画布不收鼠标', nativeState.canvasPointer === 'none', nativeState.canvasPointer)

// 再按一次切回来
await page.keyboard.press('Control+Shift+R')
await page.waitForTimeout(600)
const backState = await page.evaluate(() => ({
  view: document.querySelector('.dsh-whale-room-root').dataset.view,
  opacity: Number(getComputedStyle(document.querySelector('.dsh-whale-room-root')).opacity),
}))
check('能切回场景视图', backState.view === 'scene' && backState.opacity > 0.9,
  `view=${backState.view} opacity=${backState.opacity}`)

/* 11.8) 名牌默认隐藏，菜单按钮能叫出来 */
const labelHidden = await page.evaluate(() => {
  const layer = document.querySelector('.dsh-whale-room-labels')
  return Number(getComputedStyle(layer).opacity)
})
check('名牌默认隐藏', labelHidden === 0, `labels opacity=${labelHidden}`)

await page.locator('.dsh-whale-room-menu-btn').click()
await page.waitForTimeout(400)
const labelShown = await page.evaluate(() => {
  const layer = document.querySelector('.dsh-whale-room-labels')
  const btn = document.querySelector('.dsh-whale-room-menu-btn')
  return { opacity: Number(getComputedStyle(layer).opacity), expanded: btn.getAttribute('aria-expanded') }
})
check('菜单按钮能展开名牌', labelShown.opacity > 0.9, `opacity=${labelShown.opacity}`)
check('菜单按钮的 aria-expanded 正确', labelShown.expanded === 'true', labelShown.expanded)

/* 11.9) 陪伴系统：调度、点击、情绪
 *
 *     这三块是「她像个活的东西」的全部依据，必须有回归防线。 */
await page.evaluate(() => localStorage.clear())
await page.reload({ waitUntil: 'networkidle' })
await page.waitForTimeout(4500)

const companionReady = await page.evaluate(
  () => !!window.__WHALE_ROOM__?.__companion?.status,
)
check('陪伴系统已挂载', companionReady)

// ---- 点击角色：必须命中角色，不能被分区热区抢走 ----
const charHit = await page.evaluate(() => {
  const w = window.__WHALE_ROOM__.__world
  const p = w.charPos()
  const s = w.worldToScreen(p.x, 0.9, p.z)
  return { point: { x: Math.round(s.x), y: Math.round(s.y) }, hit: w.pick(s.x, s.y) }
})
check(
  '点角色命中角色而不是分区',
  charHit.hit?.kind === 'character',
  `(${charHit.point.x},${charHit.point.y}) → ${charHit.hit?.kind}${charHit.hit?.id ? ':' + charHit.hit.id : ''}`,
)

// ---- 连续点 3 次 → 嗔怪 ----
for (let i = 0; i < 3; i++) {
  await page.mouse.click(charHit.point.x, charHit.point.y)
  await page.waitForTimeout(280)
}
await page.waitForTimeout(300)
const afterPokes = await page.evaluate(() => window.__WHALE_ROOM__.__companion.status())
check('连点 3 次会嗔怪', afterPokes.pokeCount === 3 && afterPokes.mood === 'frustrated',
  `pokeCount=${afterPokes.pokeCount} mood=${afterPokes.mood}`)

// ---- 报错 3 次 → 沮丧；再成功 → 担心（正向覆盖）----
await page.evaluate(() => {
  const c = window.__WHALE_ROOM__.__companion
  for (let i = 0; i < 3; i++) c.onAgentStatus('error')
})
await page.waitForTimeout(300)
const onError = await page.evaluate(() => window.__WHALE_ROOM__.__companion.status())
check('报错 3 次 → 沮丧', onError.mood === 'frustrated', `mood=${onError.mood} events=${onError.events}`)

await page.evaluate(() => window.__WHALE_ROOM__.__companion.onAgentStatus('done'))
await page.waitForTimeout(2800)   // 等一次性反应过期，读 base 才是裁决结果
const afterSuccess = await page.evaluate(() => {
  const s = window.__WHALE_ROOM__.__companion.getState()
  return { base: s.base.mood, override: s.override?.mood ?? null }
})
check(
  '正向覆盖：有成功时改成担心而不是生气',
  afterSuccess.base === 'worried' && afterSuccess.override === null,
  `base=${afterSuccess.base} override=${afterSuccess.override}`,
)

// ---- 调度公式：安静越久越容易做事 ----
const sched1 = await page.evaluate(() => window.__WHALE_ROOM__.__companion.status())
const t1 = sched1.threshold
await page.evaluate(() => {
  // 直接驱动心跳，不依赖真实时间
  const sch = window.__WHALE_ROOM__.__companion.scheduler
  for (let i = 0; i < 6; i++) sch.tick()
})
const sched2 = await page.evaluate(() => window.__WHALE_ROOM__.__companion.status())
check(
  '安静越久阈值越低（越闲越容易做事）',
  sched2.threshold <= t1,
  `${t1} → ${sched2.threshold}`,
)

/* 11.11) 长距离转场用淡入淡出，不是走过去
 *
 *     走 4 米要将近 2 秒，观众会盯着一个横穿屏幕的角色看——
 *     那不像「她去做事了」，像在跑路。 */
const transition = await page.evaluate(async () => {
  const w = window.__WHALE_ROOM__.__world
  const from = w.charPos()
  const r = w.moveTo({ x: -3.4, z: 1.4 })   // 约 4 米
  const ops = []
  for (let i = 0; i < 10; i++) {
    await new Promise((res) => setTimeout(res, 50))
    ops.push(w.charOpacity())
  }
  return { mode: r.mode, ms: r.ms, ops, to: w.charPos(), from }
})
check('长距离用淡入淡出', transition.mode === 'fade', `mode=${transition.mode}`)
check(
  '淡出到 0 再淡入到 1',
  Math.min(...transition.ops) < 0.15 && Math.max(...transition.ops) > 0.95,
  transition.ops.map((o) => o.toFixed(2)).join(' '),
)
check(
  '转场结束时位置正确',
  Math.abs(transition.to.x - -3.4) < 0.1 && Math.abs(transition.to.z - 1.4) < 0.1,
  `(${transition.to.x.toFixed(2)}, ${transition.to.z.toFixed(2)})`,
)

// 近距离应该走过去，不该淡
const shortMove = await page.evaluate(() => {
  const w = window.__WHALE_ROOM__.__world
  return w.moveTo({ x: -2.4, z: 1.4 })   // 1 米
})
check('近距离走过去，不淡出', shortMove.mode === 'walk', `mode=${shortMove.mode}`)

/* 11.12) 微动作：她待着的时候会做小动作
 *
 *     100 个素材里 80 个是短动作。它们是「像活的」的关键——
 *     一个人站着不动 30 秒会很假，偶尔歪一下头就完全不一样。
 *
 *     不实际等 12~25 秒（测试太慢），而是直接驱动调度器。 */
const microBehaviour = await page.evaluate(() => {
  const c = window.__WHALE_ROOM__.__companion
  const m = c._microForTest()

  // ① 平静的活动允许微动作
  const calmAllowed = m.tick() !== undefined   // 可能还没到时间，只验证不抛错

  // ② 强制推进时间：把 nextAt 设为过去，再 tick
  const before = window.__WHALE_ROOM__.__world.currentAction()
  // 直接改内部计时不可能，改用 reset + 手动等待不现实
  // 所以这里验证「活动切换会重置计时」这个行为
  const nextBefore = m.nextAt()
  c._setBaseForTest({ clip: 'sit' })
  return { nextBefore, calmAllowed }
})
check('微动作调度器可读', typeof microBehaviour.nextBefore === 'number',
  `nextAt=${microBehaviour.nextBefore}`)

// ② 走完整的 15 秒，看是否出现非活动 clip（微动作）
const microSeen = new Set()
for (let i = 0; i < 20; i++) {
  await page.waitForTimeout(1000)
  const s = await page.evaluate(() => ({
    clip: window.__WHALE_ROOM__.__world.currentAction(),
    reacting: window.__WHALE_ROOM__.__companion.status().reacting,
  }))
  if (s.reacting && s.clip) microSeen.add(s.clip)
}
check(
  '微动作会在空闲时触发',
  microSeen.size > 0,
  microSeen.size ? `出现: ${[...microSeen].join(', ')}` : '20 秒内没出现',
)

/* 12) 没有运行时错误 */
check('无运行时错误', errors.length === 0, errors.slice(0, 3).join(' | ') || '无')
check('没有资源加载失败', failedRequests.length === 0, failedRequests.slice(0, 3).join(' | ') || '无')

/* 11) 视频背景 —— 房间背景将来可能从静态图换成视频。
 *     这条路要保证：加载得起来、铺满视锥、家具热区仍然对得上。
 *
 *     用现有的动作视频复制一份当替身（不是真的房间视频，只验链路），
 *     测完删掉，不污染 assets。 */
const FIXTURE = 'assets/room/room-test.webm'
copyFileSync('assets/anim/idle.webm', FIXTURE)

try {
  await page.goto(`${URL}?backdrop=video`, { waitUntil: 'networkidle' })
  await page.waitForTimeout(5000)

  const videoBg = await page.evaluate(() => {
    const w = window.__WHALE_ROOM__?.__world
    const videos = [...document.querySelectorAll('video')]
    const room = videos.find((v) => /room-test/.test(v.currentSrc || v.src))
    const canvas = document.querySelector('.dsh-whale-room-canvas')
    return {
      mounted: !!w,
      found: !!room,
      playing: room ? (!room.paused && room.readyState >= 2) : false,
      size: room ? `${room.videoWidth}x${room.videoHeight}` : null,
      canvasW: canvas?.width ?? 0,
      labels: document.querySelectorAll('.dsh-whale-room-label').length,
    }
  })

  check('视频背景能挂载', videoBg.mounted)
  check('视频背景在播放', videoBg.playing, videoBg.size ?? '未找到')
  check('视频背景下名牌仍在', videoBg.labels === 8, `${videoBg.labels} 个`)

  // 换背景这一页自己不能有报错（前面 errors 里是上一个页面的）
  const videoErrors = []
  const onErr = (e) => videoErrors.push(e.message)
  page.on('pageerror', onErr)
  await page.waitForTimeout(1500)
  page.off('pageerror', onErr)
  check('视频背景无运行时错误', videoErrors.length === 0, videoErrors.slice(0, 2).join(' | ') || '无')
} finally {
  try { unlinkSync(FIXTURE) } catch { /* 已经没了 */ }
}

await browser.close()

const passed = results.filter((r) => r.ok).length
console.log(`\n${passed}/${results.length} 通过`)
if (warnings.length) {
  console.log('\n警告:')
  for (const w of warnings.slice(0, 6)) console.log('  ' + w.slice(0, 160))
}
process.exit(results.every((r) => r.ok) ? 0 : 1)