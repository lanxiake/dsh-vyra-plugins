#!/usr/bin/env node
// 发布接口抓包探针：找出闲鱼网页端「发布商品」到底调了哪些接口。
//
// 用法：
//   node scripts/probe-publish.mjs              # 默认监听 5 分钟
//   node scripts/probe-publish.mjs --minutes=10
//   node scripts/probe-publish.mjs --headful    # 显示浏览器窗口（首次调试用）
//
// 工作方式：
//   1. 读 ~/.goofish-cli/cookies.json 的登录态，注入浏览器
//   2. 打开闲鱼发布页，监听所有请求
//   3. 只记录「可能和发布相关」的请求（mtop 接口、图片上传、表单提交）
//   4. 你在浏览器里手动发一个测试商品；完成后按 Ctrl+C 或等超时
//   5. 记录写到 ./publish-probe/<时间戳>/requests.jsonl，同时打印摘要
//
// 这是一次性的调研工具，不参与线上发货流程。记录里可能含 cookie，
// 所以落盘前会把敏感头脱敏。
import { readFileSync, mkdirSync, writeFileSync, appendFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, dirname } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const PROFILE_NODE_MODULES = join(homedir(), '.dsh', 'profiles', 'desktop', 'node_modules')
const PLAYWRIGHT_DIRS = [
  PROFILE_NODE_MODULES,
  join(dirname(process.execPath), 'node_modules'),
  process.cwd(),
]

function loadPlaywright() {
  // 插件本身不带 playwright；用 profile 里已有的 playwright-core。
  for (const dir of PLAYWRIGHT_DIRS) {
    try {
      return require(join(dir, 'playwright-core'))
    } catch {
      // 下一个位置
    }
  }
  throw new Error(
    `找不到 playwright-core。已查找：\n${PLAYWRIGHT_DIRS.map((d) => `  ${d}`).join('\n')}\n` +
      '请先安装：npm i playwright-core（或让 DSH profile 依赖它）',
  )
}

// playwright-core 不会自动找浏览器，需要显式给可执行文件路径。
const CHROMIUM_CANDIDATES = (() => {
  const root = join(homedir(), 'AppData', 'Local', 'ms-playwright')
  const names = ['chromium-1234', 'chromium-1208', 'chromium-1194', 'chromium-1200']
  const out = []
  for (const n of names) out.push(join(root, n, 'chrome-win64', 'chrome.exe'))
  // 系统 Edge / Chrome 兜底
  out.push(
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  )
  return out
})()

function findChromium() {
  const hit = CHROMIUM_CANDIDATES.find((p) => existsSync(p))
  if (!hit) {
    throw new Error(`找不到 Chromium/Chrome。已查找：\n${CHROMIUM_CANDIDATES.map((d) => `  ${d}`).join('\n')}`)
  }
  return hit
}

const args = process.argv.slice(2)
const minutes = Number(args.find((a) => a.startsWith('--minutes='))?.slice(10)) || 5
const headful = args.includes('--headful')
const cookiePath = join(homedir(), '.goofish-cli', 'cookies.json')

// 发布相关线索：mtop 接口、图片上传、表单提交、商品编辑页。
const WRITE_APIS = /mtop\.[a-z0-9.]+/i
const UPLOAD = /upload|uploader/i
const INTERESTING = [
  /mtop\.[a-z0-9.]+/i,
  /publish|release|create.*item|item.*create|item.*edit|item.*update/i,
  /upload|uploader|oss|cdn/i,
  /seller\.goofish\.com\/.*publish|seller\.goofish\.com\/.*create/i,
  /\/api\/.*item/i,
]

function interestOf(url, method) {
  if (method === 'POST' || method === 'PUT') {
    if (WRITE_APIS.test(url)) return 'mtop-write'
    if (UPLOAD.test(url)) return 'upload'
    return 'post'
  }
  if (INTERESTING.some((re) => re.test(url))) return 'match'
  return ''
}

function loadCookies() {
  // cookies.json 是 Fernet 加密的，不能直接读。
  // 优先用 --cookies-file 指定的明文导出（由 scripts/dump-cookies.py 生成）；
  // 没给就自己调一次 dump-cookies.py。
  const explicit = args.find((a) => a.startsWith('--cookies='))?.slice(10)
  const candidates = [
    explicit,
    join(homedir(), 'AppData', 'Local', 'Temp', 'xy-cookies.json'),
    join(process.cwd(), '.probe-cookies.json'),
  ].filter(Boolean)

  for (const p of candidates) {
    if (!existsSync(p)) continue
    try {
      const raw = JSON.parse(readFileSync(p, 'utf8'))
      const list = Array.isArray(raw) ? raw : raw.cookies || []
      const out = list
        .filter((c) => c && c.name && c.value)
        .map((c) => ({
          name: String(c.name),
          value: String(c.value),
          domain: String(c.domain || '.goofish.com'),
          path: String(c.path || '/'),
        }))
      if (out.length) {
        console.log(`登录态：${p}（${out.length} 个 cookie）`)
        return out
      }
    } catch {
      // 试下一个
    }
  }

  throw new Error(
    '读不到明文登录态。先运行：\n' +
      '  uv run --with goofish-cli python scripts/dump-cookies.py %TEMP%\\xy-cookies.json\n' +
      '再带 --cookies=%TEMP%\\xy-cookies.json 重跑本脚本。',
  )
}

// 请求头里有 cookie/签名，可能含凭证，落盘前抹掉值只留存在性。
function redactHeaders(headers) {
  const out = {}
  for (const [k, v] of Object.entries(headers || {})) {
    const key = k.toLowerCase()
    if (['cookie', 'authorization', 'x-sgext', 'sign', 'x-sign'].includes(key)) {
      out[k] = `<redacted len=${String(v).length}>`
    } else {
      out[k] = v
    }
  }
  return out
}

function redactBody(text) {
  if (!text) return ''
  // mtop 的 POST body 是 a=1&b=2 形式，里面基本是业务参数，保留；
  // 只截断过长的（图片 base64 之类）。
  return text.length > 8000 ? `${text.slice(0, 8000)}…<truncated ${text.length}>` : text
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
const outDir = join(process.cwd(), 'publish-probe', stamp)
mkdirSync(outDir, { recursive: true })
const jsonlPath = join(outDir, 'requests.jsonl')

const records = []

const { chromium } = loadPlaywright()
const executablePath = findChromium()

const browser = await chromium.launch({
  headless: !headful,
  executablePath,
  args: ['--window-size=1280,900'],
})
console.log(`浏览器：${executablePath}`)

const context = await browser.newContext({
  locale: 'zh-CN',
  timezoneId: 'Asia/Shanghai',
  viewport: { width: 1280, height: 900 },
  userAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
})

const cookies = loadCookies()
await context.addCookies(cookies)
console.log(`已注入 ${cookies.length} 个 cookie`)

const page = await context.newPage()

page.on('request', async (req) => {
  const url = req.url()
  const method = req.method()
  const interest = interestOf(url, method)
  if (!interest) return
  const postData = (() => {
    try {
      return req.postData() || ''
    } catch {
      return ''
    }
  })()
  const rec = {
    ts: new Date().toISOString(),
    interest,
    method,
    url,
    headers: redactHeaders(await req.allHeaders().catch(() => ({}))),
    body: redactBody(postData),
  }
  records.push(rec)
  appendFileSync(jsonlPath, `${JSON.stringify(rec)}\n`)
  const tag = interest === 'mtop-write' ? '★' : ' '
  console.log(`${tag} [${interest}] ${method} ${url.slice(0, 140)}`)
})

page.on('response', async (res) => {
  const req = res.request()
  const interest = interestOf(req.url(), req.method())
  if (!interest) return
  const rec = {
    ts: new Date().toISOString(),
    interest: `${interest}-response`,
    status: res.status(),
    url: res.url(),
    body: redactBody(await res.text().catch(() => '')),
  }
  records.push(rec)
  appendFileSync(jsonlPath, `${JSON.stringify(rec)}\n`)
})

// 发布入口：卖家中心是关键；网页版发布也可能从个人页发起。
const TARGETS = ['https://seller.goofish.com/', 'https://www.goofish.com/']

console.log(`\n监听中，有效期 ${minutes} 分钟（${headful ? '有窗口' : '无头'}）`)
console.log('请在弹出的浏览器里完成登录确认，然后手动发布一个测试虚拟商品。')
console.log('发布完成后再停（Ctrl+C 或等超时都能保存）。\n')

const target = TARGETS[0]
await page.goto(target, { waitUntil: 'domcontentloaded' }).catch((err) => {
  console.warn(`打开 ${target} 失败：${err.message}`)
})

const deadline = Date.now() + minutes * 60 * 1000
await new Promise((resolve) => {
  const timer = setInterval(() => {
    if (Date.now() >= deadline) {
      clearInterval(timer)
      resolve()
    }
  }, 1000)
  process.once('SIGINT', () => {
    clearInterval(timer)
    resolve()
  })
})

// 收尾：等到这里说明监听结束，把原始记录也存一份，并打印摘要。
writeFileSync(join(outDir, 'requests.json'), JSON.stringify(records, null, 2))

const mtopWrites = records.filter((r) => r.interest === 'mtop-write')
const uploads = records.filter((r) => r.interest === 'upload')
const apis = new Map()
for (const r of mtopWrites) {
  const api = (r.url.match(/\/h5\/([^/]+)\/([\d.]+\/)?([^/?]+)/) || [])[3] || r.url
  apis.set(api, (apis.get(api) || 0) + 1)
}

console.log(`\n${'='.repeat(60)}`)
console.log(`共记录 ${records.length} 条，写入 ${outDir}`)
console.log(`mtop 写请求 ${mtopWrites.length} 条：`)
for (const [api, n] of apis) console.log(`  ${api}  ×${n}`)
console.log(`图片上传 ${uploads.length} 条`)
if (!mtopWrites.length) {
  console.log('\n没抓到 mtop 写请求：可能发布走的是表单提交，或页面没进到发布页。')
  console.log('把 records 里的 post/upload 类记录发我，我来判断。')
}

await browser.close().catch(() => {})
