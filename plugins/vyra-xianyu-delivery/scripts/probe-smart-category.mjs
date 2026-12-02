#!/usr/bin/env node
// 验证「先填描述→智能识别分类→该分类网页版是否支持」的完整流程。
// 用几段不同措辞的描述，看系统识别出什么分类、该分类能不能网页发布。
//
//   node scripts/probe-smart-category.mjs
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const cookieFile =
  process.argv.find((a) => a.startsWith('--cookies='))?.slice(10) ||
  join(homedir(), 'AppData', 'Local', 'Temp', 'xy-cookies.json')

const pw = require(join(homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', 'playwright-core'))
const CHROMIUM = [
  join(homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1234', 'chrome-win64', 'chrome.exe'),
  join(homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1208', 'chrome-win64', 'chrome.exe'),
].find((p) => existsSync(p))

const cookies = JSON.parse(readFileSync(cookieFile, 'utf8'))
const outDir = join(process.cwd(), 'publish-probe', 'smartcat')
mkdirSync(outDir, { recursive: true })

// 不同措辞，看识别结果和网页发布支持度
const SAMPLES = [
  '蓝色大肥鱼表情包合集 超可爱聊天表情 电子素材 拍下自动发货',
  '表情包合集 电子版 虚拟资源 网盘下载 联系客服',
  '卡券 虚拟商品 自动发货 表情包',
  '数字藏品 表情包 电子文件',
]

const browser = await pw.chromium.launch({ headless: true, executablePath: CHROMIUM })
const results = []

for (const [i, desc] of SAMPLES.entries()) {
  const ctx = await browser.newContext({
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    viewport: { width: 1440, height: 1100 },
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  })
  await ctx.addCookies(cookies)
  const page = await ctx.newPage()

  try {
    await page.goto('https://www.goofish.com/publish', { waitUntil: 'domcontentloaded', timeout: 30000 })
    await page.waitForSelector('[contenteditable="true"]', { timeout: 30000 })
    await page.waitForTimeout(2500)

    const editor = await page.$('[contenteditable="true"]')
    await editor.click()
    await page.keyboard.type(desc, { delay: 8 })
    console.log(`\n[${i + 1}] 描述：${desc}`)
    // 智能识别需要时间
    await page.waitForTimeout(7000)

    const state = await page.evaluate(() => {
      const body = document.body.innerText || ''
      // 分类框：找含「分类」标签后的那个值
      const m = body.match(/分类\s*\*?\s*\n?\s*([^\n]{2,30})/)
      return {
        category: m ? m[1].trim() : '',
        unsupported: body.includes('网页版暂不支持发布此分类'),
        appQr: body.includes('请使用闲鱼APP扫码'),
        hasCatField: body.includes('分类'),
      }
    })

    console.log(`    识别分类：${state.category || '（未识别）'}`)
    console.log(`    网页可发布：${state.unsupported ? '否（需 APP 扫码）' : '是'}`)
    results.push({ desc, ...state })
    await page.screenshot({ path: join(outDir, `sample-${i + 1}.png`), fullPage: true }).catch(() => {})
  } catch (err) {
    console.log(`    失败：${err.message.slice(0, 120)}`)
    results.push({ desc, error: err.message })
  }
  await ctx.close().catch(() => {})
}

writeFileSync(join(outDir, 'results.json'), JSON.stringify(results, null, 2))
console.log('\n=== 汇总 ===')
for (const r of results) {
  console.log(`${r.unsupported ? '✗' : '✓'} ${r.category || '?'} ← ${r.desc.slice(0, 24)}`)
}

await browser.close().catch(() => {})