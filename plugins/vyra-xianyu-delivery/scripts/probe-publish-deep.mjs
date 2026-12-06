#!/usr/bin/env node
// 深挖发布页：抓 prepublish.check / preget 的完整请求与响应，
// 并列出页面上所有可交互元素，为「用 Playwright 填表单发布」做准备。
//
//   node scripts/probe-publish-deep.mjs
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
const outDir = join(process.cwd(), 'publish-probe', 'deep')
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
const captures = []

// 只关心发布相关的 mtop 接口
const FOCUS = /idleitem\.(prepublish\.check|preget|publish|create)|idleitem\.pre|item\.publish/i

page.on('request', async (req) => {
  const m = req.url().match(/h5\/(mtop\.[a-z0-9.]+)/i)
  if (!m || !FOCUS.test(m[1])) return
  captures.push({
    kind: 'request',
    api: m[1],
    method: req.method(),
    url: req.url(),
    body: (() => {
      try {
        return req.postData() || ''
      } catch {
        return ''
      }
    })(),
  })
})

page.on('response', async (res) => {
  const m = res.url().match(/h5\/(mtop\.[a-z0-9.]+)/i)
  if (!m || !FOCUS.test(m[1])) return
  captures.push({
    kind: 'response',
    api: m[1],
    status: res.status(),
    body: await res.text().catch(() => ''),
  })
})

await page.goto('https://www.goofish.com/publish', { waitUntil: 'domcontentloaded', timeout: 30000 })
await page.waitForTimeout(5000)

// 页面结构：找输入框、下拉、按钮
const structure = await page.evaluate(() => {
  const pick = (el) => ({
    tag: el.tagName.toLowerCase(),
    type: el.getAttribute('type') || '',
    placeholder: el.getAttribute('placeholder') || '',
    name: el.getAttribute('name') || '',
    cls: (el.className || '').toString().slice(0, 60),
    text: (el.innerText || '').slice(0, 40).replace(/\s+/g, ' '),
    visible: !!(el.offsetWidth || el.offsetHeight),
  })
  const q = (sel) => [...document.querySelectorAll(sel)].map(pick).filter((x) => x.visible)
  return {
    textareas: q('textarea'),
    inputs: q('input'),
    buttons: q('button'),
    contenteditables: q('[contenteditable="true"]'),
  }
})

console.log('=== 页面结构 ===')
console.log(JSON.stringify(structure, null, 2).slice(0, 4000))

console.log('\n=== 发布接口捕获 ===')
const byApi = new Map()
for (const c of captures) {
  if (!byApi.has(c.api)) byApi.set(c.api, [])
  byApi.get(c.api).push(c)
}
for (const [api, list] of byApi) {
  console.log(`\n--- ${api} ---`)
  for (const c of list) {
    if (c.kind === 'request') {
      console.log(`  [REQ ${c.method}] body: ${(c.body || '（空）').slice(0, 1200)}`)
    } else {
      console.log(`  [RES ${c.status}] ${(c.body || '').slice(0, 900)}`)
    }
  }
}

writeFileSync(join(outDir, 'publish-api.json'), JSON.stringify({ structure, captures }, null, 2))
console.log(`\n写入 ${join(outDir, 'publish-api.json')}`)

await page.screenshot({ path: join(outDir, 'publish-page.png'), fullPage: true }).catch(() => {})
await browser.close().catch(() => {})
