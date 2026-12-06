#!/usr/bin/env node
// 找出网页版发布支持哪些分类，并确认虚拟商品该走哪个类目。
// 用 Playwright 文本定位点开分类下拉（页面是 CSR，DOM 查询要等渲染完）。
//
//   node scripts/probe-categories.mjs
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'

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
const outDir = join(process.cwd(), 'publish-probe', 'categories')
mkdirSync(outDir, { recursive: true })

const browser = await pw.chromium.launch({ headless: true, executablePath: CHROMIUM })
const ctx = await browser.newContext({
  locale: 'zh-CN',
  timezoneId: 'Asia/Shanghai',
  viewport: { width: 1440, height: 1000 },
  userAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
})
await ctx.addCookies(cookies)
const page = await ctx.newPage()

await page.goto('https://www.goofish.com/publish', { waitUntil: 'domcontentloaded', timeout: 30000 })
// 等描述编辑器出现 = 表单渲染完成
await page.waitForSelector('[contenteditable="true"]', { timeout: 30000 })
await page.waitForTimeout(3000)

// 抓「分类」这一行附近的真实 DOM
const rowHtml = await page.evaluate(() => {
  const ed = document.querySelector('[contenteditable="true"]')
  if (!ed) return 'no editor'
  // 从编辑器往上找表单容器，再取后面的兄弟节点
  let node = ed
  for (let i = 0; i < 6 && node.parentElement; i += 1) node = node.parentElement
  return node.outerHTML.slice(0, 12000)
})
writeFileSync(join(outDir, 'form-row.html'), rowHtml)
console.log(`表单区 HTML 长度：${rowHtml.length}`)

// 找所有看起来可点击、且含分类文字的节点
const candidates = await page.evaluate(() => {
  const out = []
  for (const el of document.querySelectorAll('div,span,button')) {
    const t = (el.innerText || '').trim()
    if (!t || t.length > 40) continue
    if (/软件|分类|其他|技能|卡券/.test(t)) {
      const rect = el.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        out.push({
          tag: el.tagName,
          cls: (el.className || '').toString().slice(0, 70),
          text: t.slice(0, 40),
          x: Math.round(rect.x),
          y: Math.round(rect.y),
        })
      }
    }
  }
  return out.slice(0, 30)
})
console.log('\n=== 候选分类元素 ===')
console.log(JSON.stringify(candidates, null, 2))

// 用文本精确定位点开分类框
const catBox = page.locator('text=/软件\\/网站开发|软件|其他|技能|卡券/').first()
try {
  await catBox.click({ timeout: 5000 })
  await page.waitForTimeout(2000)
  await page.screenshot({ path: join(outDir, 'dropdown-open.png'), fullPage: false })
  console.log('\n已点开分类框，截图 dropdown-open.png')

  const opts = await page.evaluate(() => {
    const out = []
    for (const el of document.querySelectorAll('[class*="option"],[class*="dropdown"] li,[class*="menu"] li,[role="option"]')) {
      const t = (el.innerText || '').trim()
      if (t && t.length < 40) out.push(t)
    }
    return [...new Set(out)].slice(0, 60)
  })
  console.log(`下拉选项（${opts.length}）：`)
  for (const o of opts) console.log(`  - ${o}`)
  writeFileSync(join(outDir, 'options.json'), JSON.stringify({ candidates, opts }, null, 2))
} catch (err) {
  console.log(`点开失败：${err.message.slice(0, 200)}`)
}

await browser.close().catch(() => {})