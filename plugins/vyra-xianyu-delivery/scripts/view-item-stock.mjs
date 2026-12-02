#!/usr/bin/env node
// 用浏览器（带登录态）看商品页上的库存/数量显示。
//   node scripts/view-item-stock.mjs --id=1102185571607
import { readFileSync, mkdirSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const args = process.argv.slice(2)
const itemId = args.find((a) => a.startsWith('--id='))?.slice(5) || '1102185571607'
const cookieFile = join(homedir(), 'AppData', 'Local', 'Temp', 'xy-cookies.json')

const pw = require(join(homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', 'playwright-core'))
const CHROMIUM = [
  join(homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1234', 'chrome-win64', 'chrome.exe'),
  join(homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1208', 'chrome-win64', 'chrome.exe'),
].find((p) => existsSync(p))

const cookies = JSON.parse(readFileSync(cookieFile, 'utf8'))
const outDir = join(process.cwd(), 'publish-probe', 'stock')
mkdirSync(outDir, { recursive: true })

const browser = await pw.chromium.launch({ headless: true, executablePath: CHROMIUM })
const ctx = await browser.newContext({
  locale: 'zh-CN',
  timezoneId: 'Asia/Shanghai',
  viewport: { width: 1280, height: 1000 },
  userAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
})
await ctx.addCookies(cookies)
const page = await ctx.newPage()

// 顺带记录详情接口的返回，从里面找库存字段
let detailResp = null
page.on('response', async (r) => {
  if (/idle\.pc\.detail|item\.detail/i.test(r.url())) {
    detailResp = await r.text().catch(() => null)
  }
})

await page.goto(`https://www.goofish.com/item?id=${itemId}`, { waitUntil: 'domcontentloaded', timeout: 30000 })
await page.waitForTimeout(8000)

const text = await page.innerText('body').catch(() => '')
console.log('=== 商品页可见文字（前 600 字）===')
console.log(text.slice(0, 600).replace(/\n{2,}/g, '\n'))

console.log('\n=== 关键判断 ===')
for (const kw of ['库存', '仅剩', '已售', '想要', '件', '立即购买', '我想要']) {
  const re = new RegExp(`[^\\n]{0,20}${kw}[^\\n]{0,20}`)
  const m = text.match(re)
  if (m) console.log(`  [${kw}] ${m[0].trim()}`)
}

if (detailResp) {
  console.log('\n=== 详情接口里的库存字段 ===')
  try {
    const j = JSON.parse(detailResp)
    const found = []
    const walk = (o, p = '') => {
      if (!o || typeof o !== 'object') return
      for (const [k, v] of Object.entries(o)) {
        const path = p ? `${p}.${k}` : k
        if (/quantity|stock|inventory|soldNum|remain/i.test(k) && (typeof v !== 'object' || v === null)) {
          found.push(`${path} = ${JSON.stringify(v)}`)
        }
        if (typeof v === 'object' && path.split('.').length < 6) walk(v, path)
      }
    }
    walk(j)
    console.log(found.length ? found.slice(0, 20).join('\n') : '（无库存字段）')
  } catch {
    console.log('（响应不是 JSON）')
  }
}

await page.screenshot({ path: join(outDir, `item-${itemId}.png`), fullPage: true }).catch(() => {})
await browser.close().catch(() => {})