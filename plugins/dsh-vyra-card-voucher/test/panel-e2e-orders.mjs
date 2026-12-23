// 真机订单刷新验收：订单页有「拉取闲鱼待发货」按钮，点击后调用 tick 拉取 NOT_SHIP 订单并刷新列表。
// 用法：node test/panel-e2e-orders.mjs [cdpPort] [webPort] [outDir]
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

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`)
const pages = []
for (const ctx of browser.contexts()) for (const p of ctx.pages()) pages.push(p)
const page = pages.find((p) => p.url().startsWith('http')) || pages[0]
if (!page) throw new Error('找不到 DSH 页面')
await page.keyboard.press('Escape').catch(() => {})
await page.waitForTimeout(300)

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${String(detail).slice(0, 240)}` : ''}`)
}
const waitFor = async (fn, timeoutMs = 60000) => {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    try { if (await fn()) return true } catch { /* retry */ }
    await page.waitForTimeout(400)
  }
  return false
}

for (let i = 0; i < 30; i += 1) {
  const loading = await page.evaluate(() => /Loading plugins/i.test(document.body.innerText)).catch(() => true)
  if (!loading) break
  await page.waitForTimeout(1500)
}
await page.waitForTimeout(600)
const entry = page.locator('text=卡券管理').first()
await entry.waitFor({ state: 'visible', timeout: 60000 }).catch(() => {})
if (!(await entry.isVisible().catch(() => false))) throw new Error('找不到侧栏「卡券管理」')
await entry.click()
await page.waitForTimeout(900)
await page.locator('button', { hasText: /^订单/ }).first().click().catch(() => {})
await page.waitForTimeout(600)

const syncBtn = page.locator('[data-cv-orders-sync]').first()
check('订单页有「拉取闲鱼待发货」按钮', await syncBtn.isVisible().catch(() => false))
if (await syncBtn.isVisible().catch(() => false)) {
  const before = await page.locator('[data-cv-orders-sync]').first().innerText()
  await syncBtn.click()
  await waitFor(async () => {
    const t = await page.locator('[data-cv-orders-sync]').first().innerText().catch(() => '')
    return t !== before && t !== '拉取中…'
  }, 90000)
  await page.waitForTimeout(800)
  const text = await page.evaluate(() => {
    const pageEl = document.querySelector('[data-cv-orders-sync]')?.closest('div')?.parentElement?.parentElement?.parentElement
    const errs = [...document.querySelectorAll('div')].filter((d) => /已刷新|已拉取|拉取失败|余额|失败/.test(d.innerText || '') && d.children.length === 0)
    return (errs.at(-1)?.innerText || document.body.innerText.slice(0, 0)).trim()
  })
  check('点击后完成一次拉取并给出结果提示', /已刷新|已拉取|失败|退避/.test(text), text)
  const rows = await page.locator('table tbody tr').count().catch(() => 0)
  const bodyText = await page.locator('body').innerText()
  check('订单列表已显示本地订单或空态', rows > 0 || bodyText.includes('还没有订单'), `rows=${rows}`)
  const detailBtn = page.locator('[data-cv-order-detail]').first()
  const hasDetailBtn = await detailBtn.isVisible().catch(() => false)
  check('订单列表有「详情」按钮', hasDetailBtn)
  if (hasDetailBtn) {
    await detailBtn.click()
    const modal = page.locator('[data-cv-order-detail-modal]').first()
    await modal.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {})
    const mtext = await modal.innerText().catch(() => '')
    check('详情弹窗展示完整发货信息（卡密 + 使用说明）', /【使用说明】/.test(mtext) && /仅支持电脑端/.test(mtext) && /XXWS-6HK8-FCKG-3NK9-N6G6/.test(mtext),
      mtext.replace(/\s+/g, ' ').slice(0, 180))
    check('详情弹窗有补发完整发货信息按钮', await modal.locator('[data-cv-order-resend]').first().isVisible().catch(() => false))
    await page.screenshot({ path: join(outDir, 'round7-01-order-detail.png'), animations: 'disabled', timeout: 15000 }).catch(() => {})
    await modal.locator('button', { hasText: '关闭' }).first().click().catch(() => {})
  }
  await page.screenshot({ path: join(outDir, 'round6-01-orders-sync.png'), animations: 'disabled', timeout: 15000 }).catch(() => {})
}
const passed = results.filter((r) => r.ok).length
console.log(`\n===== orders ${passed}/${results.length} PASS =====`)
await browser.close()
if (passed !== results.length) process.exitCode = 1