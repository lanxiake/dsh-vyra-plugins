#!/usr/bin/env node
// 用浏览器对比两个商品的库存模式，避开 mtop 直连的风控。
//   node scripts/browser-compare-items.mjs 1095350203107 1102185571607
import { readFileSync, mkdirSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const ids = process.argv.slice(2).filter((a) => /^\d+$/.test(a))
if (!ids.length) {
  console.error('用法：node scripts/browser-compare-items.mjs <商品ID> ...')
  process.exit(2)
}

const pw = require(join(homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', 'playwright-core'))
const CHROMIUM = [
  join(homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1234', 'chrome-win64', 'chrome.exe'),
  join(homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1208', 'chrome-win64', 'chrome.exe'),
].find((p) => existsSync(p))

const cookies = JSON.parse(readFileSync(join(homedir(), 'AppData', 'Local', 'Temp', 'xy-cookies.json'), 'utf8'))
const outDir = join(process.cwd(), 'publish-probe', 'compare')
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

for (const id of ids) {
  const page = await ctx.newPage()
  let detail = null
  page.on('response', async (r) => {
    if (/idle\.pc\.detail/i.test(r.url())) {
      detail = await r.text().catch(() => null)
    }
  })
  console.log(`\n${'='.repeat(56)}\n商品 ${id}\n${'='.repeat(56)}`)
  try {
    await page.goto(`https://www.goofish.com/item?id=${id}`, {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    })
    await page.waitForTimeout(7000)
    const text = await page.innerText('body').catch(() => '')
    const t = text.replace(/\n{2,}/g, '\n')
    console.log('页面文字（前 300）:', t.slice(0, 300).replace(/\n/g, ' | '))

    if (detail) {
      const j = JSON.parse(detail)
      const data = j?.data || {}
      const found = []
      const walk = (o, p = '') => {
        if (!o || typeof o !== 'object') return
        for (const [k, v] of Object.entries(o)) {
          const path = p ? `${p}.${k}` : k
          if (/quantity|stock|inventory|soldNum|remain|buyNum/i.test(k) && (typeof v !== 'object' || v === null)) {
            found.push(`${path} = ${JSON.stringify(v)}`)
          }
          if (typeof v === 'object' && path.split('.').length < 6) walk(v, path)
        }
      }
      walk(data)
      console.log('\n库存字段:')
      console.log(found.length ? found.slice(0, 20).map((x) => `  ${x}`).join('\n') : '  （无）')
      for (const k of ['itemTypeStr', 'itemType', 'auctionType', 'simpleItem', 'itemStatus']) {
        if (data[k] !== undefined) console.log(`  ${k} = ${JSON.stringify(data[k])}`)
      }
    } else {
      console.log('（没抓到详情接口）')
    }
    await page.screenshot({ path: join(outDir, `${id}.png`), fullPage: false }).catch(() => {})
  } catch (e) {
    console.log('失败:', e.message.slice(0, 150))
  }
  await page.close().catch(() => {})
  await new Promise((r) => setTimeout(r, 5000))
}

await browser.close().catch(() => {})