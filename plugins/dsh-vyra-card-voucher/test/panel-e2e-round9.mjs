// 真机验收（第九轮）：扫码登录入口/二维码、多账号下拉、发布限流冷却与类目认证错误提示。
// 发布请求用 fetch 拦截模拟失败，不触碰真实闲鱼写接口。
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
const pill = (await page.locator('[data-cv-auth-pill]').innerText()).trim()
check('顶栏显示当前闲鱼登录态', /闲鱼\s*\S+/.test(pill), pill)
const sel = page.locator('[data-cv-account-select]')
check('顶栏有账号下拉（当前账号已归档可选）', await sel.count() > 0)
const optTexts = await sel.locator('option').allTextContents()
check('账号下拉包含当前账号', optTexts.some((t) => t.trim().length > 0), optTexts.join(' | '))
await page.screenshot({ path: join(outDir, 'round9-01-account-header.png'), timeout: 15000 }).catch(() => {})

// 扫码登录弹窗：真实调用 worker login-qr，等到二维码出现后关闭取消
await page.locator('[data-cv-login-btn]').click()
const modalShown = await waitFor(async () => await page.locator('[data-cv-login-modal]').isVisible().catch(() => false), 8000)
const qrShown = await waitFor(async () => {
  const img = page.locator('[data-cv-login-qr]').first()
  if (!(await img.isVisible().catch(() => false))) return false
  return await img.evaluate((el) => el.complete && el.naturalWidth > 100).catch(() => false)
}, 45000)
const qrLen = await page.locator('[data-cv-login-qr]').getAttribute('src').then((s) => (s || '').length).catch(() => 0)
check('点「扫码登录」弹出登录框并出现真实二维码', modalShown && qrShown && qrLen > 1000, `qr data url len=${qrLen}`)
await page.screenshot({ path: join(outDir, 'round9-02-login-qr.png'), timeout: 15000 }).catch(() => {})
await page.locator('[data-cv-login-close]').click()
const closed = await waitFor(async () => (await page.locator('[data-cv-login-modal]').count()) === 0, 8000)
check('关闭登录框会取消扫码进程', closed)

// 模拟发布限流错误：验证按钮进入冷却且不能重复点击
await page.locator('button', { hasText: /^草稿/ }).first().click()
await page.waitForTimeout(900)
await page.evaluate(() => {
  const orig = window.fetch
  window.__cvOrigFetch = orig
  window.fetch = async (...args) => {
    const body = JSON.parse((args[1] && args[1].body) || '{}')
    if (body.op === 'publish') {
      return new Response(JSON.stringify({ ok: false, error: '限流：bucket=item.write 每 60s 上限 1，再等 15.4s', code: 'rate_limited', retryAfter: 15.4 }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return orig(...args)
  }
})
const pubBtn = page.locator('[data-cv-publish]').first()
check('草稿列表有发布按钮', await pubBtn.isVisible().catch(() => false))
page.once('dialog', (d) => d.accept())
await pubBtn.click()
const errShown = await waitFor(async () => /限流/.test(await page.locator('body').innerText()), 6000)
const btnText = (await pubBtn.innerText()).trim()
const btnDisabled = await pubBtn.isDisabled()
check('限流错误可见且发布按钮进入冷却倒计时', errShown && /冷却\s*1[0-6]s/.test(btnText) && btnDisabled, `${btnText}, disabled=${btnDisabled}`)
await page.waitForTimeout(1300)
const btnText2 = (await pubBtn.innerText()).trim()
check('冷却倒计时实时递减', /冷却\s*1[0-5]s/.test(btnText2) && btnText2 !== btnText, `${btnText} → ${btnText2}`)
await page.screenshot({ path: join(outDir, 'round9-03-publish-cooldown.png'), timeout: 15000 }).catch(() => {})

// 刷新页面清空客户端冷却，模拟类目认证错误：提示明确区分登录过期
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForTimeout(2500)
await openPanel()
await page.locator('button', { hasText: /^草稿/ }).first().click()
await page.waitForTimeout(900)
await page.evaluate(() => {
  const orig = window.fetch
  window.fetch = async (...args) => {
    const body = JSON.parse((args[1] && args[1].body) || '{}')
    if (body.op === 'publish') {
      return new Response(JSON.stringify({ ok: false, code: 'publish_auth_required', error: '闲鱼要求先完成当前类目的「发布认证」：这不是登录过期，重新扫码也不能跳过类目认证。请用当前发布的闲鱼账号打开闲鱼 App，按提示完成该类目/卖家认证后再发布。' }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return orig(...args)
  }
})
const pubBtn2 = page.locator('[data-cv-publish]').first()
page.once('dialog', (d) => d.accept())
await pubBtn2.click()
const authErrShown = await waitFor(async () => /发布认证/.test(await page.locator('body').innerText()), 6000)
const btnText3 = (await pubBtn2.innerText()).trim()
check('发布认证报错明确提示「不是登录过期」，并进入 60s 冷却', authErrShown && /不是登录过期/.test(await page.locator('body').innerText()) && /冷却\s*(58|59|60|61)s/.test(btnText3), btnText3)
await page.screenshot({ path: join(outDir, 'round9-04-publish-auth-error.png'), timeout: 15000 }).catch(() => {})

const passed = results.filter((r) => r.ok).length
console.log(`\n===== round9 ${passed}/${results.length} PASS =====`)
await browser.close()
if (passed !== results.length) process.exitCode = 1