#!/usr/bin/env node
// 下架一个商品（用于清理发布实验产生的测试商品）。
//   node scripts/unpublish-item.mjs --id=1102185571607
import { readFileSync, mkdirSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const args = process.argv.slice(2)
const itemId = args.find((a) => a.startsWith('--id='))?.slice(5) || ''
if (!itemId) {
  console.error('用法：node scripts/unpublish-item.mjs --id=<商品ID>')
  process.exit(2)
}
const cookieFile =
  args.find((a) => a.startsWith('--cookies='))?.slice(10) ||
  join(homedir(), 'AppData', 'Local', 'Temp', 'xy-cookies.json')

const pw = require(join(homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', 'playwright-core'))
const CHROMIUM = [
  join(homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1234', 'chrome-win64', 'chrome.exe'),
  join(homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1208', 'chrome-win64', 'chrome.exe'),
].find((p) => existsSync(p))

const cookies = JSON.parse(readFileSync(cookieFile, 'utf8'))
const outDir = join(process.cwd(), 'publish-probe', 'unpublish')
mkdirSync(outDir, { recursive: true })

const browser = await pw.chromium.launch({ headless: true, executablePath: CHROMIUM })
const ctx = await browser.newContext({
  locale: 'zh-CN',
  timezoneId: 'Asia/Shanghai',
  viewport: { width: 1440, height: 1100 },
  userAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
})
await ctx.addCookies(cookies)
const page = await ctx.newPage()

const caps = []
page.on('request', async (r) => {
  const m = r.url().match(/h5\/(mtop\.[a-z0-9.]+)/i)
  if (!m || !/item|delist|offline|shelf|del/i.test(m[1])) return
  let body = ''
  try {
    body = r.postData() || ''
  } catch {
    body = ''
  }
  caps.push({ k: 'req', api: m[1], body })
})
page.on('response', async (r) => {
  const m = r.url().match(/h5\/(mtop\.[a-z0-9.]+)/i)
  if (!m || !/item|delist|offline|shelf|del/i.test(m[1])) return
  caps.push({ k: 'res', api: m[1], status: r.status(), body: await r.text().catch(() => '') })
})

// 个人中心 → 我发布的
await page.goto('https://www.goofish.com/personal', { waitUntil: 'domcontentloaded', timeout: 30000 })
await page.waitForTimeout(5000)

const tab = await page.$('text=我发布的')
if (tab) {
  await tab.click()
  console.log('已点「我发布的」')
  await page.waitForTimeout(5000)
} else {
  console.log('没找到「我发布的」标签')
}

await page.screenshot({ path: join(outDir, 'my-items.png'), fullPage: true }).catch(() => {})

// 找目标商品卡片
const found = await page.evaluate((id) => {
  const links = [...document.querySelectorAll('a')].filter((a) => a.href && a.href.includes(id))
  return links.length
}, itemId)
console.log(`页面上指向该商品的链接数：${found}`)

// 尝试找到商品的「下架」入口
const menuButtons = await page.evaluate(() => {
  const out = []
  for (const el of document.querySelectorAll('button,div[class*="more"],span[class*="more"],i')) {
    const t = (el.innerText || '').trim()
    const cls = (el.className || '').toString()
    if (/下架|更多|管理/.test(t) || /more|operate|action/i.test(cls)) {
      const r = el.getBoundingClientRect()
      if (r.width > 0) out.push({ tag: el.tagName, cls: cls.slice(0, 60), text: t.slice(0, 20) })
    }
  }
  return out.slice(0, 20)
})
console.log('候选操作按钮：', JSON.stringify(menuButtons, null, 2))

await page.goto(`https://www.goofish.com/item?id=${itemId}`, { waitUntil: 'domcontentloaded', timeout: 30000 })
await page.waitForTimeout(4000)
await page.screenshot({ path: join(outDir, 'item-page.png'), fullPage: true }).catch(() => {})

const pageText = await page.innerText('body').catch(() => '')
const hasDelist = /下架|删除/.test(pageText)
console.log(`商品页是否出现「下架/删除」入口：${hasDelist}`)

console.log('\n=== 相关接口 ===')
for (const c of caps) {
  if (c.k === 'req') console.log(`  REQ ${c.api} body=${(c.body || '').slice(0, 120)}`)
  else console.log(`  RES ${c.status} ${c.api} → ${(c.body || '').slice(0, 200)}`)
}

await browser.close().catch(() => {})