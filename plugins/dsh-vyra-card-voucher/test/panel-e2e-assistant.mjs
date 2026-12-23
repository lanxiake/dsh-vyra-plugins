// 真机面板验收：AI 助手布局修复
//  - 打开后位于屏幕正中、宽度足够；
//  - 标题栏可拖动移动，双击回到屏幕中间；
//  - 快捷问答位于对话卡片中间（不是底部），可收起/展开。
// 用法：node test/panel-e2e-assistant.mjs [cdpPort] [webPort] [outDir]
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const PW = process.env.PLAYWRIGHT_CORE
  || 'C:/myself/projects/my/open-source/dsh-vyra-plugins/plugins/vyra-free-theme/node_modules/playwright-core/index.mjs'
const { chromium } = await import(`file:///${PW.replace(/\\/g, '/')}`)

const cdpPort = process.argv[2] || process.env.DSH_CDP_PORT
const webPort = process.argv[3] || process.env.VOUCHER_WEB_PORT
if (!cdpPort || !webPort) throw new Error('需要 cdpPort 和 webPort')
const outDir = process.argv[4] || join(here, 'shots')
mkdirSync(outDir, { recursive: true })
const rpcNode = async (body) => {
  const r = await fetch(`http://127.0.0.1:${webPort}/api/card-voucher/rpc`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const j = await r.json()
  if (!j.ok) throw new Error(`RPC ${body.op} 失败`)
  return j.data
}
const stBefore = await rpcNode({ op: 'assistantState' })
const oldSessionId = String(stBefore?.sessionId || '')

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`)
const pages = []
for (const ctx of browser.contexts()) for (const p of ctx.pages()) pages.push(p)
const page = pages.find((p) => p.url().startsWith('http')) || pages[0]
if (!page) throw new Error('找不到 DSH 页面')
await page.keyboard.press('Escape').catch(() => {})
await page.waitForTimeout(300)
await page.keyboard.press('Escape').catch(() => {})

await page.context().route(/alicdn\.com/, (route) => route.abort()).catch(() => {})
const jsErrors = []
page.on('pageerror', (e) => jsErrors.push(String(e)))
page.on('console', (m) => {
  if (m.type() !== 'error') return
  const s = m.text()
  if (s.includes('/ingest') || s.includes('net::ERR_FAILED') || s.includes('Failed to load resource')) return
  jsErrors.push('console: ' + s)
})

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${String(detail).slice(0, 220)}` : ''}`)
}
async function shot(name) {
  for (let i = 0; i < 4; i += 1) {
    try { await page.screenshot({ path: join(outDir, name), animations: 'disabled', timeout: 15000 }); return } catch { await page.waitForTimeout(400) }
  }
}
const waitFor = async (fn, timeoutMs = 20000) => {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    try { if (await fn()) return true } catch { /* retry */ }
    await page.waitForTimeout(300)
  }
  return false
}

for (let i = 0; i < 30; i += 1) {
  const loading = await page.evaluate(() => /Loading plugins/i.test(document.body.innerText)).catch(() => true)
  if (!loading) break
  await page.waitForTimeout(1500)
}
await page.waitForTimeout(800)
const entry = page.locator('text=卡券管理').first()
await entry.waitFor({ state: 'visible', timeout: 60000 }).catch(() => {})
if (!(await entry.isVisible().catch(() => false))) throw new Error('找不到侧栏「卡券管理」')
await entry.click()
await page.waitForTimeout(900)
await page.locator('button', { hasText: /^设置/ }).first().click().catch(() => {})
await page.waitForTimeout(700)

const fab = page.locator('[data-cv-assist-fab]').first()
// 上次测试可能把助手窗口留在打开状态，先关掉再走完整打开流程
const closeBtn0 = page.locator('[data-cv-assist-window] button', { hasText: '✕' }).first()
if (await closeBtn0.isVisible().catch(() => false)) { await closeBtn0.click(); await page.waitForTimeout(300) }
await fab.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {})
check('面板右下角有 AI 助手入口', await fab.isVisible().catch(() => false))
await fab.click()
const win = page.locator('[data-cv-assist-window]').first()
const opened = await waitFor(async () => (await win.count()) === 1 && (await win.isVisible()), 10000)
check('AI 助手对话框打开', opened)
await page.waitForTimeout(1400)
const existingQuick = await page.locator('[data-cv-assist-quick]').count()
const existingToggle = await page.locator('[data-cv-assist-quick-toggle]').count()
check('已有对话打开时不显示快捷问答，也不显示快捷问答按钮', existingQuick === 0 && existingToggle === 0, `quick=${existingQuick} toggle=${existingToggle}`)

// 点「新会话」后：中间出现快捷问答
await page.locator('[data-cv-assist-new]').first().click()
const newQuickShown = await waitFor(async () => (await page.locator('[data-cv-assist-quick]').count()) === 1, 12000)
check('点「新会话」后对话卡片中间出现快捷问答', newQuickShown)
await page.waitForTimeout(1000)

const geom = await page.evaluate(() => {
  const w = document.querySelector('[data-cv-assist-window]')
  const q = document.querySelector('[data-cv-assist-quick]')
  const d = document.querySelector('[data-cv-assist-drag]')
  const wr = w.getBoundingClientRect()
  const qr = q ? q.getBoundingClientRect() : null
  const dr = d ? d.getBoundingClientRect() : null
  const chips = q ? [...q.querySelectorAll('[data-cv-assist-chip]')] : []
  return {
    vw: window.innerWidth, vh: window.innerHeight,
    win: { x: wr.x, y: wr.y, w: wr.width, h: wr.height, cx: wr.x + wr.width / 2, cy: wr.y + wr.height / 2 },
    quick: qr ? { x: qr.x, y: qr.y, w: qr.width, h: qr.height, cx: qr.x + qr.width / 2, cy: qr.y + qr.height / 2 } : null,
    drag: dr ? { x: dr.x + dr.width / 2, y: dr.y + dr.height / 2 } : null,
    chips: chips.map((c) => c.innerText.trim()),
    quickText: q ? q.innerText : '',
    footerChips: w ? [...w.children].slice(-1)[0]?.querySelectorAll('[data-cv-assist-chip]').length || 0 : 0,
  }
})
const centerDx = Math.abs(geom.win.cx - geom.vw / 2)
const centerDy = Math.abs(geom.win.cy - geom.vh / 2)
check('对话框打开时位于屏幕正中间', centerDx <= 2 && centerDy <= 2 && geom.win.w >= 520 && geom.win.h >= 460,
  `viewport=${geom.vw}x${geom.vh} win=${Math.round(geom.win.x)},${Math.round(geom.win.y)} ${Math.round(geom.win.w)}x${Math.round(geom.win.h)} centerDiff=${centerDx.toFixed(1)},${centerDy.toFixed(1)}`)
const q=geom.quick
check('快捷问答位于对话卡片中间（水平居中、垂直居中于内容区）且不在底部 footer',
  Boolean(q && Math.abs(q.cx - geom.win.cx) <= 3 && Math.abs(q.cy - geom.win.cy) <= 40 && q.y > geom.win.y + 40 && q.y + q.h < geom.win.y + geom.win.h - 30 && geom.chips.length >= 2 && geom.footerChips === 0),
  q ? `quick center=(${q.cx.toFixed(0)},${q.cy.toFixed(0)}) win center=(${geom.win.cx.toFixed(0)},${geom.win.cy.toFixed(0)}) chips=${geom.chips.length} footerChips=${geom.footerChips}` : '无 quick 区域')
check('快捷问答包含当前页签的快捷问题', geom.quickText.includes('快捷问答') && geom.chips.some((c) => /状态|规范|检测/.test(c)), geom.chips.join(' | '))

// 拖动移动
if (geom.drag) {
  const before = await win.boundingBox()
  await page.mouse.move(geom.drag.x, geom.drag.y)
  await page.mouse.down()
  await page.mouse.move(geom.drag.x + 60, geom.drag.y + 30, { steps: 4 })
  await page.mouse.move(geom.drag.x + 110, geom.drag.y + 55, { steps: 4 })
  await page.mouse.up()
  await page.waitForTimeout(400)
  const after = await win.boundingBox()
  const dx = after.x - before.x
  const dy = after.y - before.y
  check('标题栏可拖动移动对话框', Math.abs(dx - 110) <= 16 && Math.abs(dy - 55) <= 16, `Δ=(${dx.toFixed(0)},${dy.toFixed(0)})`)
  // 双击标题栏回到屏幕中间
  const header = await page.locator('[data-cv-assist-drag]').first().boundingBox()
  await page.mouse.dblclick(header.x + 60, header.y + header.height / 2)
  await page.waitForTimeout(400)
  const centered = await win.boundingBox()
  const dx2 = Math.abs(centered.x + centered.width / 2 - geom.vw / 2)
  const dy2 = Math.abs(centered.y + centered.height / 2 - geom.vh / 2)
  check('双击标题栏可回到屏幕中间', dx2 <= 3 && dy2 <= 3, `centerDiff=${dx2.toFixed(1)},${dy2.toFixed(1)}`)
} else {
  check('标题栏可拖动移动对话框', false, '找不到拖动标题栏')
}

// 缩放窗口：右边缘拉宽、右下角同时拉宽拉高，再双击回中恢复
const resizeGrab = async (dir, dx, dy) => {
  const hb = await page.locator(`[data-cv-assist-resize="${dir}"]`).first().boundingBox()
  if (!hb) throw new Error(`找不到缩放手柄 ${dir}`)
  const x = hb.x + hb.width / 2
  const y = hb.y + hb.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y + dy, { steps: 5 })
  await page.mouse.up()
  await page.waitForTimeout(350)
}
try {
  const r0 = await win.boundingBox()
  await resizeGrab('e', 70, 0)
  const r1 = await win.boundingBox()
  check('拖动右边缘可放大/缩小窗口宽度', Math.abs((r1.width - r0.width) - 70) <= 14 && Math.abs(r1.height - r0.height) <= 2,
    `w ${r0.width.toFixed(0)}→${r1.width.toFixed(0)} h ${r0.height.toFixed(0)}→${r1.height.toFixed(0)}`)
  await resizeGrab('se', -110, -80)
  const r2 = await win.boundingBox()
  check('拖动右下角可同时调整宽高', Math.abs((r2.width - r1.width) + 110) <= 14 && Math.abs((r2.height - r1.height) + 80) <= 14,
    `w ${r1.width.toFixed(0)}→${r2.width.toFixed(0)} h ${r1.height.toFixed(0)}→${r2.height.toFixed(0)}`)
  // 拖到极小：不应小于最小尺寸
  await resizeGrab('se', -2000, -2000)
  const r3 = await win.boundingBox()
  check('窗口缩小有最小尺寸限制', r3.width >= 360 && r3.height >= 320, `${r3.width.toFixed(0)}x${r3.height.toFixed(0)}`)
  const header2 = await page.locator('[data-cv-assist-drag]').first().boundingBox()
  await page.mouse.dblclick(header2.x + 60, header2.y + header2.height / 2)
  await page.waitForTimeout(400)
  const restored = await win.boundingBox()
  check('缩放后双击标题栏仍可恢复居中尺寸', Math.abs(restored.width - geom.win.w) <= 2 && Math.abs(restored.height - geom.win.h) <= 2,
    `${restored.width.toFixed(0)}x${restored.height.toFixed(0)} vs ${geom.win.w.toFixed(0)}x${geom.win.h.toFixed(0)}`)
} catch (e) {
  check('窗口可缩放', false, String(e?.message || e))
}

// 收起 / 展开快捷问答
await page.locator('[data-cv-assist-quick-toggle]').first().click()
const hidden = await waitFor(async () => (await page.locator('[data-cv-assist-quick]').count()) === 0, 5000)
await page.locator('[data-cv-assist-quick-toggle]').first().click()
const shown = await waitFor(async () => (await page.locator('[data-cv-assist-quick]').count()) === 1, 5000)
check('新会话快捷问答可收起/展开', hidden && shown)
await shot('round5-12-assistant-centered.png')
await page.locator('[data-cv-assist-window] button', { hasText: '✕' }).first().click().catch(() => {})
await page.waitForTimeout(300)
// 恢复原会话，避免把测试新建的会话留在当前会话位
if (oldSessionId) {
  try { await rpcNode({ op: 'assistantUse', sessionId: oldSessionId }) } catch { /* 忽略 */ }
}

check('AI 助手布局测试无页面 JS 报错', jsErrors.length === 0, jsErrors.slice(0, 3).join(' | '))
const passed = results.filter((r) => r.ok).length
console.log(`\n===== assistant ${passed}/${results.length} PASS =====`)
await browser.close()
if (passed !== results.length) process.exitCode = 1