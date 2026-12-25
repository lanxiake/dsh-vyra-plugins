// 真机验收（第十轮）：设置页新增加延迟发货、订单 IM 通知模板与卡券商城注册引导。
// 不触发真实发货/发消息；注册引导通过拦截 status 响应模拟“未配置商户”。
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const PW = process.env.PLAYWRIGHT_CORE
  || 'C:/myself/projects/my/open-source/dsh-vyra-plugins/plugins/vyra-free-theme/node_modules/playwright-core/index.mjs'
const { chromium } = await import(`file:///${PW.replace(/\\/g, '/')}`)
const cdpPort = process.argv[2] || '9334'
const outDir = process.argv[3] || join(here, 'shots')
mkdirSync(outDir, { recursive: true })
const browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`)
const pages = []
for (const ctx of browser.contexts()) for (const p of ctx.pages()) pages.push(p)
const page = pages.find((p) => p.url().startsWith('http')) || pages[0]
if (!page) throw new Error('找不到 DSH 页面')
const errors = []
page.on('pageerror', (e) => errors.push(String(e?.message || e)))
await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {})
await page.waitForTimeout(2500)

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${String(detail).slice(0, 220)}` : ''}`)
}
const waitFor = async (fn, timeoutMs = 20000) => {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    try { if (await fn()) return true } catch { /* retry */ }
    await page.waitForTimeout(350)
  }
  return false
}
const openPanel = async () => {
  for (let i = 0; i < 40; i += 1) {
    const loading = await page.evaluate(() => /Loading plugins/i.test(document.body.innerText)).catch(() => true)
    if (!loading) break
    await page.waitForTimeout(1200)
  }
  await page.keyboard.press('Escape').catch(() => {})
  const entry = page.locator('text=卡券管理').first()
  await entry.waitFor({ state: 'visible', timeout: 60000 })
  await entry.click()
  await page.waitForSelector('[data-cv-auth-pill]', { timeout: 15000 })
  await page.waitForTimeout(800)
}

await openPanel()
await page.locator('button', { hasText: /^设置/ }).first().click()
const settingsReady = await waitFor(async () => await page.locator('[data-cv-order-notify-template]').isVisible().catch(() => false), 20000)
check('设置页加载出订单 IM 通知模板输入框', settingsReady)
const bodyText = await page.locator('body').innerText()
check('设置页有「下单后延迟发货」和「收到订单后通过闲鱼 IM 通知买家」', /下单后延迟发货/.test(bodyText) && /收到订单后通过闲鱼 IM 通知买家/.test(bodyText))
const tpl = await page.locator('[data-cv-order-notify-template]').inputValue().catch(() => '')
check('默认通知模板含订单号/延迟文案占位符', /\{order_no\}/.test(tpl) && /\{delay_text\}/.test(tpl), tpl)
const delayInput = page.locator('label', { hasText: '下单后延迟发货' }).locator('..').locator('input').first()
check('延迟发货分钟输入框可编辑', await delayInput.isVisible().catch(() => false) && (await delayInput.getAttribute('type')) === 'number')
const notifyCheck = page.locator('label', { hasText: '收到订单后通过闲鱼 IM 通知买家' }).locator('input[type=checkbox]').first()
check('订单 IM 通知有开关', await notifyCheck.isVisible().catch(() => false))
await page.locator('[data-cv-order-notify-template]').scrollIntoViewIfNeeded().catch(() => {})
await page.waitForTimeout(500)
await page.screenshot({ path: join(outDir, 'round10-01-settings-shipping.png'), timeout: 15000 }).catch(() => {})

// 模拟未配置商户：拦截 status，把 appId/appSecret 清空；点顶栏刷新重新加载设置
await page.evaluate(() => {
  const orig = window.fetch
  window.__cvOrigFetch = orig
  window.fetch = async (...args) => {
    const body = JSON.parse((args[1] && args[1].body) || '{}')
    const res = await orig(...args)
    if (body.op === 'status') {
      const j = await res.clone().json()
      if (j && j.data && j.data.settings) {
        j.data.settings.appId = ''
        j.data.settings.appSecret = ''
        j.data.settings.balance = 0
      }
      return new Response(JSON.stringify(j), { status: res.status, headers: { 'content-type': 'application/json' } })
    }
    return res
  }
})
await page.locator('button', { hasText: /^刷新$/ }).first().click()
const guideShown = await waitFor(async () => await page.locator('[data-cv-merchant-guide]').isVisible().catch(() => false), 12000)
check('未配置卡券商城时显示注册引导', guideShown)
const guideText = guideShown ? await page.locator('[data-cv-merchant-guide]').innerText() : ''
check('引导文案提及注册与配置', /还没有注册卡券商城/.test(guideText) && /注册/.test(guideText) && /测试连接/.test(guideText), guideText.replace(/\n/g, ' | '))
const link = page.locator('[data-cv-open-cardshop]')
check('注册按钮指向 https://cardshop.im01.cn', (await link.count()) > 0 && (await link.first().getAttribute('href')) === 'https://cardshop.im01.cn', await link.first().getAttribute('href').catch(() => ''))
const cfgBtn = page.locator('[data-cv-merchant-guide] button', { hasText: '已注册，填写配置' })
check('有「已注册，填写配置」按钮', (await cfgBtn.count()) > 0)
if (await cfgBtn.count()) {
  await cfgBtn.first().click()
  await page.waitForTimeout(500)
  const focused = await page.evaluate(() => !!document.activeElement?.matches?.('[data-cv-app-id]'))
  check('点击配置按钮聚焦到商户 ID 输入框', focused)
}
await page.screenshot({ path: join(outDir, 'round10-02-merchant-guide.png'), timeout: 15000 }).catch(() => {})
check('页面无运行时错误', errors.length === 0, errors.join(' | '))

const passed = results.filter((r) => r.ok).length
console.log(`\n===== round10 ${passed}/${results.length} PASS =====`)
await browser.close()
if (passed !== results.length) process.exitCode = 1