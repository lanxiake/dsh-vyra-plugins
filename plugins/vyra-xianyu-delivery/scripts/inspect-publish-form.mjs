#!/usr/bin/env node
// 仔细检查发布页有没有「数量/库存」字段，以及「一口价」等发货方式的含义。
//   node scripts/inspect-publish-form.mjs
import { readFileSync, mkdirSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const pw = require(join(homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', 'playwright-core'))
const CHROMIUM = [
  join(homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1234', 'chrome-win64', 'chrome.exe'),
  join(homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1208', 'chrome-win64', 'chrome.exe'),
].find((p) => existsSync(p))

const cookies = JSON.parse(readFileSync(join(homedir(), 'AppData', 'Local', 'Temp', 'xy-cookies.json'), 'utf8'))
const outDir = join(process.cwd(), 'publish-probe', 'form-inspect')
mkdirSync(outDir, { recursive: true })

const browser = await pw.chromium.launch({ headless: true, executablePath: CHROMIUM })
const ctx = await browser.newContext({
  locale: 'zh-CN',
  timezoneId: 'Asia/Shanghai',
  viewport: { width: 1440, height: 1200 },
  userAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
})
await ctx.addCookies(cookies)
const page = await ctx.newPage()

await page.goto('https://www.goofish.com/publish', { waitUntil: 'domcontentloaded', timeout: 30000 })
await page.waitForSelector('[contenteditable="true"]', { timeout: 30000 })
await page.waitForTimeout(3000)

// 填个描述让完整表单出现
const editor = await page.$('[contenteditable="true"]')
await editor.click()
await page.keyboard.type('蓝色大肥鱼表情包合集 超可爱聊天表情 电子素材', { delay: 8 })
await page.waitForTimeout(7000)

// 列出页面上所有的标签文字（找「数量」「库存」「件」）
const labels = await page.evaluate(() => {
  const out = []
  for (const el of document.querySelectorAll('div,span,label,p')) {
    const t = (el.innerText || '').trim()
    if (!t || t.length > 30 || el.children.length > 2) continue
    if (/数量|库存|件数|限购|每人|多件|一次|份/.test(t)) {
      const r = el.getBoundingClientRect()
      if (r.width > 0) out.push({ text: t, y: Math.round(r.y), x: Math.round(r.x) })
    }
  }
  return out
})
console.log('=== 含数量/库存字样的元素 ===')
console.log(labels.length ? JSON.stringify(labels, null, 2) : '（没有找到）')

// 所有 input 的完整属性
const inputs = await page.evaluate(() => {
  return [...document.querySelectorAll('input,select')].map((el) => ({
    type: el.type,
    placeholder: el.placeholder || '',
    value: el.value || '',
    cls: (el.className || '').toString().slice(0, 50),
    visible: !!(el.offsetWidth || el.offsetHeight),
  }))
})
console.log('\n=== 所有输入框 ===')
console.log(JSON.stringify(inputs, null, 2))

// 完整表单文字
const fullText = await page.innerText('body')
console.log('\n=== 表单完整文字 ===')
console.log(fullText.replace(/\n{2,}/g, '\n').slice(0, 1500))

await page.screenshot({ path: join(outDir, 'form-full.png'), fullPage: true }).catch(() => {})
await browser.close().catch(() => {})