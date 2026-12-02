#!/usr/bin/env node
// 端到端发布实验：真的往发布页填内容并点击「发布」，抓出提交接口。
// 默认 dryRun：填完表单停住，只截图 + 打印结构，不点发布。
//
//   node scripts/try-publish.mjs --dry-run            # 只填不提交（默认）
//   node scripts/try-publish.mjs --live               # 真的发布（会创建真实商品！）
//   node scripts/try-publish.mjs --live --image=xxx.png
//
// 注意：--live 会在你的闲鱼账号上创建一个真实在售商品，请务必用测试内容并事后下架。
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const args = process.argv.slice(2)
const live = args.includes('--live')
const imagePath =
  args.find((a) => a.startsWith('--image='))?.slice(8) || ''
const cookieFile =
  args.find((a) => a.startsWith('--cookies='))?.slice(10) ||
  join(homedir(), 'AppData', 'Local', 'Temp', 'xy-cookies.json')

const pw = require(join(homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', 'playwright-core'))
const CHROMIUM = [
  join(homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1234', 'chrome-win64', 'chrome.exe'),
  join(homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1208', 'chrome-win64', 'chrome.exe'),
].find((p) => existsSync(p))

const cookies = JSON.parse(readFileSync(cookieFile, 'utf8'))
const outDir = join(process.cwd(), 'publish-probe', live ? 'live' : 'dry')
mkdirSync(outDir, { recursive: true })

const TITLE = '【测试】自动化发布测试 请勿拍下'
const DESC = '这是自动化发布功能的测试商品，请勿拍下。测试完成后会立刻下架。'
const PRICE = '1.00'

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
// 捕获一切 mtop 请求，找出点「发布」后真正调用的那个
page.on('request', async (req) => {
  const m = req.url().match(/h5\/(mtop\.[a-z0-9.]+)/i)
  if (!m) return
  if (!/idleitem|publish|item/i.test(m[1])) return
  captures.push({
    kind: 'request',
    api: m[1],
    method: req.method(),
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
  if (!m || !/idleitem|publish|item/i.test(m[1])) return
  captures.push({ kind: 'response', api: m[1], status: res.status(), body: await res.text().catch(() => '') })
})

await page.goto('https://www.goofish.com/publish', { waitUntil: 'domcontentloaded', timeout: 30000 })
await page.waitForTimeout(4000)

// 1) 上传首图（发布必须有图）
if (imagePath && existsSync(imagePath)) {
  const fileInput = await page.$('input[type="file"]')
  if (fileInput) {
    await fileInput.setInputFiles(imagePath)
    console.log(`已选择图片：${imagePath}`)
    await page.waitForTimeout(4000)
  } else {
    console.log('没找到 file input，图片可能要走别的入口')
  }
} else {
  console.log('未提供图片（--image=路径），发布大概率会被拦')
}

// 2) 填描述（contenteditable）
const editor = await page.$('[contenteditable="true"]')
if (editor) {
  await editor.click()
  await page.keyboard.type(DESC, { delay: 10 })
  console.log(`已填描述：${DESC.slice(0, 20)}…`)
  await page.waitForTimeout(1500)
} else {
  console.log('没找到描述编辑器')
}

// 3) 填价格（两个 0.00 输入框：售价 / 原价，取第一个）
const priceInputs = await page.$$('input[placeholder="0.00"]')
console.log(`找到 ${priceInputs.length} 个价格输入框`)
if (priceInputs.length) {
  await priceInputs[0].click()
  await priceInputs[0].fill(PRICE)
  console.log(`已填价格：${PRICE}`)
  await page.waitForTimeout(800)
}

// 4) 填标题：描述首行通常会自动成为标题；找不到独立标题框就依赖它
const titleInput = await page.$('input[placeholder*="标题"]')
if (titleInput) {
  await titleInput.fill(TITLE)
  console.log(`已填标题：${TITLE}`)
}

await page.waitForTimeout(1500)

console.log('\n=== 填表后的接口调用 ===')
for (const c of captures) {
  if (c.kind === 'request') console.log(`  [REQ] ${c.api} → ${(c.body || '').slice(0, 300)}`)
}

await page.screenshot({ path: join(outDir, 'before-publish.png'), fullPage: true }).catch(() => {})

if (!live) {
  console.log('\n--- DRY RUN：未提交 ---')
  console.log('检查截图中表单是否填对，确认后加 --live 真发。')
  writeFileSync(join(outDir, 'captures.json'), JSON.stringify(captures, null, 2))
  await browser.close().catch(() => {})
  process.exit(0)
}

// 5) 点发布
console.log('\n=== 点击发布 ===')
const btn = await page.$('button.publish-button--KBpTVopQ, button:has-text("发布")')
if (!btn) {
  console.log('没找到发布按钮')
  await browser.close().catch(() => {})
  process.exit(1)
}
captures.length = 0
await btn.click()
await page.waitForTimeout(8000)

console.log('\n=== 点击发布后的接口 ===')
for (const c of captures) {
  if (c.kind === 'request') {
    console.log(`\n[REQ] ${c.api}`)
    console.log(`  body: ${(c.body || '（空）').slice(0, 1500)}`)
  } else {
    console.log(`[RES ${c.status}] ${c.api}`)
    console.log(`  ${(c.body || '').slice(0, 800)}`)
  }
}

await page.screenshot({ path: join(outDir, 'after-publish.png'), fullPage: true }).catch(() => {})
writeFileSync(join(outDir, 'captures.json'), JSON.stringify(captures, null, 2))
console.log(`\n当前 URL：${page.url()}`)
console.log(`写入 ${outDir}`)

await browser.close().catch(() => {})
