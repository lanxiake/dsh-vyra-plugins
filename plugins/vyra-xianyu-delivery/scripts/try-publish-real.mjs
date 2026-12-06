#!/usr/bin/env node
// 完整发布实验：用真实表情包描述走完流程并点「发布」，抓出提交接口。
// 注意：--live 会在账号上创建真实商品，请事后下架。
//
//   node scripts/try-publish-real.mjs            # 默认只填不提交
//   node scripts/try-publish-real.mjs --live     # 真发布
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const args = process.argv.slice(2)
const live = args.includes('--live')
const cookieFile =
  args.find((a) => a.startsWith('--cookies='))?.slice(10) ||
  join(homedir(), 'AppData', 'Local', 'Temp', 'xy-cookies.json')
const imagePath =
  args.find((a) => a.startsWith('--image='))?.slice(8) ||
  join(homedir(), 'AppData', 'Local', 'Temp', 'test-publish.jpg')

const pw = require(join(homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', 'playwright-core'))
const CHROMIUM = [
  join(homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1234', 'chrome-win64', 'chrome.exe'),
  join(homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1208', 'chrome-win64', 'chrome.exe'),
].find((p) => existsSync(p))

const cookies = JSON.parse(readFileSync(cookieFile, 'utf8'))
const outDir = join(process.cwd(), 'publish-probe', live ? 'real-live' : 'real-dry')
mkdirSync(outDir, { recursive: true })

// 用真实表情包措辞——会被识别成「电子资料」，网页可发布。
const DESC = '蓝色大肥鱼表情包合集 超可爱聊天表情 电子素材 拍下自动发货'
const PRICE = '0.99'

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
const RELEVANT = /idleitem|publish|item/i
page.on('request', async (r) => {
  const m = r.url().match(/h5\/(mtop\.[a-z0-9.]+)/i)
  if (!m || !RELEVANT.test(m[1])) return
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
  if (!m || !RELEVANT.test(m[1])) return
  caps.push({ k: 'res', api: m[1], status: r.status(), body: await r.text().catch(() => '') })
})

await page.goto('https://www.goofish.com/publish', { waitUntil: 'domcontentloaded', timeout: 30000 })
await page.waitForSelector('[contenteditable="true"]', { timeout: 30000 })
await page.waitForTimeout(2500)

// 1. 图片
const fileInput = await page.$('input[type="file"]')
if (fileInput && existsSync(imagePath)) {
  await fileInput.setInputFiles(imagePath)
  console.log(`图片已选：${imagePath}`)
  await page.waitForTimeout(5000)
}

// 2. 描述（触发智能识别分类）
const editor = await page.$('[contenteditable="true"]')
await editor.click()
await page.keyboard.type(DESC, { delay: 8 })
console.log(`描述已填：${DESC}`)
await page.waitForTimeout(7000)

// 3. 确认识别出的分类
const cat = await page.evaluate(() => {
  const body = document.body.innerText || ''
  const m = body.match(/分类\s*\*?\s*\n?\s*([^\n]{2,30})/)
  return {
    category: m ? m[1].trim() : '',
    unsupported: body.includes('网页版暂不支持发布此分类'),
  }
})
console.log(`识别分类：${cat.category || '?'}｜网页可发布：${cat.unsupported ? '否' : '是'}`)

// 4. 价格
const priceInputs = await page.$$('input[placeholder="0.00"]')
if (priceInputs.length) {
  await priceInputs[0].click()
  await priceInputs[0].fill(PRICE)
  console.log(`价格已填：${PRICE}`)
}
await page.waitForTimeout(2000)

console.log('\n=== 提交前的请求 ===')
for (const c of caps) if (c.k === 'req') console.log(`  ${c.api}  body=${(c.body || '空').slice(0, 100)}`)

await page.screenshot({ path: join(outDir, 'form.png'), fullPage: true }).catch(() => {})

if (!live) {
  console.log('\n--- DRY：未点击发布 ---')
  writeFileSync(join(outDir, 'caps.json'), JSON.stringify(caps, null, 2))
  await browser.close().catch(() => {})
  process.exit(0)
}

// 5. 点发布
console.log('\n=== 点击发布 ===')
const btn = await page.$('button:has-text("发布")')
if (!btn) {
  console.log('找不到发布按钮')
  await browser.close().catch(() => {})
  process.exit(1)
}
caps.length = 0
await btn.click()
await page.waitForTimeout(12000)

console.log('\n=== 发布后的接口 ===')
for (const c of caps) {
  if (c.k === 'req') {
    console.log(`\n★ REQ ${c.api}`)
    console.log(`  body: ${(c.body || '（空）').slice(0, 2500)}`)
  } else {
    console.log(`  RES ${c.status} ${c.api} → ${(c.body || '').slice(0, 600)}`)
  }
}

console.log(`\n当前 URL：${page.url()}`)
await page.screenshot({ path: join(outDir, 'after.png'), fullPage: true }).catch(() => {})
writeFileSync(join(outDir, 'caps.json'), JSON.stringify(caps, null, 2))
console.log(`记录写入 ${outDir}`)

await browser.close().catch(() => {})