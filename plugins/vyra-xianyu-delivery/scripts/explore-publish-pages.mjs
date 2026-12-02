#!/usr/bin/env node
// 探索发布入口：把闲鱼几个可能的「发布商品」页面都打开一次，
// 看哪个能进、进去后是什么界面。纯读取，不提交任何东西。
//
//   node scripts/explore-publish-pages.mjs --cookies=%TEMP%\xy-cookies.json
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, dirname } from 'node:path'
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'

const require = createRequire(import.meta.url)
const args = process.argv.slice(2)
const cookieFile =
  args.find((a) => a.startsWith('--cookies='))?.slice(10) ||
  join(homedir(), 'AppData', 'Local', 'Temp', 'xy-cookies.json')

const pw = require(join(homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', 'playwright-core'))
const CHROMIUM = [
  join(homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1234', 'chrome-win64', 'chrome.exe'),
  join(homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1208', 'chrome-win64', 'chrome.exe'),
].find((p) => existsSync(p))

const cookies = JSON.parse(readFileSync(cookieFile, 'utf8'))

// 候选入口：网页版发布、卖家中心发布、商品管理。
const PAGES = [
  ['网页发布页', 'https://www.goofish.com/publish'],
  ['卖家中心', 'https://seller.goofish.com/'],
  ['卖家中心-发布', 'https://seller.goofish.com/publish'],
  ['我发布的', 'https://www.goofish.com/my-items'],
  ['个人中心', 'https://www.goofish.com/personal'],
]

const browser = await pw.chromium.launch({ headless: true, executablePath: CHROMIUM })
const ctx = await browser.newContext({
  locale: 'zh-CN',
  timezoneId: 'Asia/Shanghai',
  viewport: { width: 1440, height: 900 },
  userAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
})
await ctx.addCookies(cookies)

for (const [label, url] of PAGES) {
  const page = await ctx.newPage()
  const mtopCalls = []
  page.on('request', (req) => {
    const m = req.url().match(/h5\/(mtop\.[a-z0-9.]+)/i)
    if (m && (req.method() === 'POST' || req.method() === 'GET')) mtopCalls.push(m[1])
  })
  let status = '?'
  let title = ''
  try {
    const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 })
    status = String(res?.status() || '?')
    await page.waitForTimeout(3000)
    title = await page.title().catch(() => '')
    const finalUrl = page.url()
    const text = (await page.innerText('body').catch(() => '')).slice(0, 400).replace(/\s+/g, ' ')
    console.log(`\n=== ${label} ===`)
    console.log(`  URL   : ${url}`)
    console.log(`  状态  : ${status}`)
    console.log(`  实际  : ${finalUrl}`)
    console.log(`  标题  : ${title}`)
    console.log(`  mtop  : ${[...new Set(mtopCalls)].slice(0, 12).join(', ') || '（无）'}`)
    console.log(`  正文  : ${text.slice(0, 220)}`)
  } catch (err) {
    console.log(`\n=== ${label} ===\n  ${url}\n  失败: ${err.message}`)
  }
  await page.close().catch(() => {})
}

await browser.close().catch(() => {})
