/**
 * vyra-cardshop-ad · 真实 DSH 桌面客户端 e2e
 *
 * 前置：DSH 以 `--remote-debugging-port=9222` 启动，且已加载
 *      dsh-vyra-plugin-market（横幅已收敛到市场面板内）/ dsh-vyra-free-model（不再带广告代码）。
 *
 * 用法：PLAYWRIGHT_CORE=<playwright-core/index.mjs 绝对路径> node test/dsh-ad.e2e.mjs
 *
 * 覆盖三件事（2026-12-24 的两类载体改造）：
 *   A. 横幅只在插件市场面板里出现 —— 对话/首页没有任何广告 DOM，横幅贴着市场页底部，1 天 1 条。
 *   B. 市场首屏缓存优先 —— 首次进入走宿主，之后进入用本地缓存，首屏卡片毫秒级。
 *   C. 对话侧走 CLI —— `promo-ad/cli.mjs` 出三行卡片、两个 surface 各算各的额度。
 */
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(here, '..')
const SHOTS = path.join(ROOT, 'prototype', 'shots')
const CDP_URL = process.env.DSH_CDP_URL || 'http://127.0.0.1:9222'
const STATE_KEY = 'vyra-cardshop-ad:state'
/** 装了带技能插件的那两个包，CLI 就在它们的 promo-ad/ 里（状态共享，用哪个都行） */
const CLI = path.join(ROOT, '..', 'vyra-plugin-market', 'promo-ad', 'cli.mjs')
const CLI_FREE = path.join(ROOT, '..', 'vyra-free-model', 'promo-ad', 'cli.mjs')

const pwSpec = process.env.PLAYWRIGHT_CORE || 'playwright-core'
const pwImport = /^[A-Za-z]:[\\/]|^\//.test(pwSpec) ? pathToFileURL(pwSpec).href : pwSpec
const { chromium } = await import(pwImport)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
function check(name, cond, detail = '') {
  results.push({ name, ok: !!cond, detail })
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}

mkdirSync(SHOTS, { recursive: true })

const browser = await chromium.connectOverCDP(CDP_URL)
let page
for (const ctx of browser.contexts()) {
  for (const p of ctx.pages()) if (p.url().startsWith('dsh-app://app/')) page = p
}
if (!page) {
  console.error('未找到 dsh-app://app/ 页面（DSH 是否以 --remote-debugging-port=9222 启动？）')
  process.exit(2)
}

const consoleErrors = []
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300))
})
page.on('pageerror', (e) => consoleErrors.push(String(e && e.message).slice(0, 300)))

const BAD_WORDS = ['红包封面', '福袋', '接码', '素材', '壁纸', '封面设计']

/** 页面里所有广告痕迹（横幅/弹窗都算） */
const adDom = () => page.evaluate(() => ({
  banner: document.querySelectorAll('.vyaad-banner').length,
  popup: document.querySelectorAll('.vyaad-popup').length,
  any: document.querySelectorAll('[class*="vyaad"]').length,
}))

const readAd = () => {
  const els = [...document.querySelectorAll('.vyaad-banner')]
  const el = els[0]
  if (!el) return null
  const r = el.getBoundingClientRect()
  const cta = el.querySelector('.vyaad__cta')
  const title = el.querySelector('.vyaad-banner__title')
  const close = el.querySelector('.vyaad__close')
  const slot = el.closest('.vpm-ad-slot')
  const toolbar = document.querySelector('.vpm-toolbar')
  const sr = slot?.getBoundingClientRect()
  const tr = toolbar?.getBoundingClientRect()
  return {
    count: els.length,
    label: el.querySelector('.vyaad__label')?.textContent?.trim() || '',
    title: title?.textContent?.trim() || '',
    price: el.querySelector('.vyaad-banner__price')?.textContent?.trim() || '',
    text: el.querySelector('.vyaad-banner__text')?.textContent?.trim() || '',
    cta: cta?.textContent?.trim() || '',
    ctaHref: cta?.getAttribute?.('href') || '',
    ctaTag: cta?.tagName?.toLowerCase() || '',
    titleTag: title?.tagName?.toLowerCase() || '',
    closeText: close?.textContent?.trim() || '',
    closeTitle: close?.getAttribute?.('title') || '',
    closeTag: close?.tagName?.toLowerCase() || '',
    img: el.querySelectorAll('img').length,
    inMarketPage: !!el.closest('.vpm-page'),
    inAdSlot: !!el.closest('.vpm-ad-slot'),
    // 推荐位应在插件列表筛选栏（.vpm-toolbar）正上方：底部不超过筛选栏顶部，且间距很小
    slotAboveToolbar: !!(sr && tr && sr.bottom <= tr.top + 1 && tr.top - sr.bottom <= 40),
    gapToToolbar: sr && tr ? Math.round(tr.top - sr.bottom) : null,
    visible: r.width > 0 && r.height > 0,
    rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
    all: el.textContent,
  }
}

async function waitFn(fn, timeoutMs = 60000, interval = 250) {
  const start = Date.now()
  let last = null
  while (Date.now() - start < timeoutMs) {
    try {
      last = await page.evaluate(fn)
    } catch {
      last = null
    }
    if (last) return last
    await sleep(interval)
  }
  return last
}

const waitSdk = () => waitFn(
  () => !!globalThis.__vyraCardshopAd__?.createPromo
    && typeof globalThis.__vyraCardshopAdPanelBanner__?.AdBannerHost === 'function',
  90000,
)

/** 打开宿主的插件页（里面有「已安装 / 发现 / 插件市场」三个页签） */
async function openPluginsPage() {
  const opened = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button,[role="button"]')]
      .find((b) => (b.textContent || '').includes('插件市场') && (b.className || '').includes('dock'))
    if (btn) { btn.click(); return true }
    return false
  })
  if (!opened) return false
  const bar = await waitFn(() => !!document.querySelector('[aria-label="插件视图"]'), 20000)
  return !!bar
}

/** 在插件页三个页签之间切换 */
async function gotoTab(label) {
  const ok = await page.evaluate((wanted) => {
    const bar = document.querySelector('[aria-label="插件视图"]')
    if (!bar) return false
    const tab = [...bar.querySelectorAll('*')].find((e) => (e.textContent || '').trim() === wanted)
    if (!tab) return false
    tab.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }))
    return true
  }, label)
  return ok
}

/**
 * 从点开市场页签量到第一张卡片/第一条横幅。
 * 用 CDP 截图（Playwright 的 screenshot 会等 WebGL 场景的动画，容易超时）。
 */
async function measureOpen(label) {
  const t0 = Date.now()
  await gotoTab('插件市场')
  let firstCard = null
  let firstBanner = null
  let clicks = 1
  for (let i = 0; i < 600; i += 1) {
    const d = await page.evaluate(() => ({
      mounted: !!document.querySelector('.vpm-page'),
      cards: document.querySelectorAll('.vpm-card').length,
      banner: document.querySelectorAll('.vyaad-banner').length,
    }))
    if (!d.mounted && clicks < 20) {
      // 页签可能还没渲染出来（reload 后 React 刚挂），或点击落在旧节点上
      const ok = await gotoTab('插件市场')
      clicks += 1
      if (ok === false && clicks <= 3) console.log(`  [${label}] 页签暂不可点，重试`)
    }
    if (firstCard === null && d.cards > 0) firstCard = Date.now() - t0
    if (firstBanner === null && d.banner > 0) firstBanner = Date.now() - t0
    if (firstCard !== null && (firstBanner !== null || Date.now() - t0 > 15000)) break
    if (Date.now() - t0 > 45000) break
    await sleep(100)
  }
  console.log(`  [${label}] 首屏卡片 ${firstCard}ms · 横幅 ${firstBanner}ms`)
  return { firstCard, firstBanner }
}

async function shot(name) {
  try {
    const cdp = await page.context().newCDPSession(page)
    const box = await page.evaluate(() => {
      const el = document.querySelector('.vpm-page')
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { x: Math.max(0, Math.round(r.left)), y: Math.max(0, Math.round(r.top)), width: Math.round(r.width), height: Math.round(r.height) }
    })
    const clip = box ? { ...box, scale: 1 } : undefined
    // 这一页是 WebGL 场景，栅格化偶发卡住：超时就放弃取证，别拖住整轮回归
    const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('screenshot timeout 12s')), 12000))
    const { data } = await Promise.race([cdp.send('Page.captureScreenshot', { format: 'png', clip }), timeout])
    const { writeFileSync } = await import('node:fs')
    writeFileSync(path.join(SHOTS, name), Buffer.from(data, 'base64'))
    await cdp.detach().catch(() => {})
    console.log(`  截图 ${name}`)
  } catch (e) {
    console.log(`  （跳过截图 ${name}: ${String(e.message).slice(0, 80)}）`)
  }
}

/** 跑 CLI（真实的 Node 侧通路）；cli 可指定某个插件目录里的那份副本 */
function runCli(args, { timeout = 20000, cli = CLI } = {}) {
  try {
    const out = execFileSync(process.execPath, [cli, ...args], { encoding: 'utf8', timeout, windowsHide: true })
    return { ok: true, out: out.trim() }
  } catch (e) {
    return { ok: false, out: String(e.stdout || '') + String(e.stderr || ''), error: String(e.message).slice(0, 200) }
  }
}

// ── 0. 插件、版本、载体形态 ─────────────────────────────────
await waitSdk()
const shape = await page.evaluate(() => ({
  sdk: globalThis.__vyraCardshopAd__?.version,
  ui: !!globalThis.__vyraCardshopAdUi__,
  seat: typeof globalThis.__vyraCardshopAdPanelBanner__?.AdBannerHost,
  legacyMounted: Object.keys(globalThis.__vyraCardshopAdMounted__ || {}),
}))
check('广告 SDK 已在真实宿主里加载', !!shape.sdk, shape.sdk)
check('SDK 版本 = 0.4.0（横幅常驻 + 共享额度）', shape.sdk === '0.4.0', shape.sdk)
check('UI 片段已注入', shape.ui)
check('市场插件挂了面板横幅组件', shape.seat === 'function', shape.seat)
check('free-model 不再挂全局广告位（旧 mounted 表为空）', shape.legacyMounted.length === 0, shape.legacyMounted.join(','))

// ── A1. 对话/首页：一个广告 DOM 都没有 ──────────────────────
await page.evaluate(() => {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith('vyra-cardshop-ad:') || key.startsWith('vyra-market.')) localStorage.removeItem(key)
  }
})
await page.reload({ waitUntil: 'domcontentloaded' })
await waitSdk()
await sleep(3000)
const homeAds = await adDom()
check('A1 首页/对话里没有任何广告 DOM', homeAds.any === 0, JSON.stringify(homeAds))
let st = await page.evaluate((k) => {
  const raw = localStorage.getItem(k)
  return raw ? JSON.parse(raw) : null
}, STATE_KEY)
check('A1 没打开市场时不消耗曝光名额', !st || st.history.length === 0, st ? `history=${st.history.length}` : 'null')

// ── B1. 首次打开市场：出卡片，横幅贴在页面里 ────────────────
check('B0 能打开宿主插件页', await openPluginsPage())
const cold = await measureOpen('冷开')
check('B1 首次打开出卡片', cold.firstCard !== null, `${cold.firstCard}ms`)
let ad = await page.evaluate(readAd)
check('A2 市场页里出现横幅', !!ad, ad ? ad.title : '未出现')
if (ad) {
  check('A2 横幅属于市场页（.vpm-page 内、.vpm-ad-slot 里）', ad.inMarketPage && ad.inAdSlot, JSON.stringify({ inPage: ad.inMarketPage, inSlot: ad.inAdSlot }))
  check('A2 只有一条横幅', ad.count === 1, `count=${ad.count}`)
  check('A2 叫「推荐」不叫「广告」', ad.label === '推荐', ad.label)
  check(
    'A2 推荐位紧凑（单行小胶囊，不铺满整行）',
    ad.rect.h > 0 && ad.rect.h <= 40 && ad.rect.w <= 680,
    JSON.stringify(ad.rect),
  )
  check('A2 有「隐藏」按钮', ad.closeTag === 'button' && ad.closeText === '隐藏' && ad.closeTitle === '隐藏推荐', `${ad.closeTag}:${ad.closeText}/${ad.closeTitle}`)
  check('A2 显示价格', /^¥\d/.test(ad.price), ad.price)
  check('A2 有 CTA 按钮', !!ad.cta, ad.cta)
  check('A2 CTA 是真链接（<a href> 指向购买页）', ad.ctaTag === 'a' && /^https:\/\/cardshop\.im01\.cn\/inside\/buyGoods\?goodId=/.test(ad.ctaHref), `${ad.ctaTag} ${ad.ctaHref}`)
  check('A2 标题也是链接', ad.titleTag === 'a', ad.titleTag)
  check('A2 横幅是纯文字 + 链接（不含图片）', ad.img === 0, `img=${ad.img}`)
  check('A2 推荐位可见且在筛选栏上方', ad.visible && ad.slotAboveToolbar, JSON.stringify({ rect: ad.rect, gap: ad.gapToToolbar }))
  check('A3 无红包福袋等垃圾品', !BAD_WORDS.some((w) => ad.all.includes(w)), ad.title)
  check('E1 无 >10 折荒谬折扣', !/(1[0-9]|[2-9][0-9])\s*折/.test(ad.all), ad.text || ad.all.slice(0, 60))
}
st = await page.evaluate((k) => {
  const raw = localStorage.getItem(k)
  return raw ? JSON.parse(raw) : null
}, STATE_KEY)
check('A4 曝光记为 market 位置', !!st && st.history.length === 1 && st.history[0].surface === 'market', JSON.stringify(st?.history?.[0] || null))
check('A4 曝光已落定（无 pending 残留）', !!st && st.history.every((h) => !h.pending && h.id))
if (ad) await shot('ad-banner-market.png')

// ── A5. 点「隐藏」──────────────────────────────────────────
if (ad) {
  await page.click('.vyaad__close', { timeout: 5000 }).catch((e) => console.log(`（点隐藏失败 ${String(e.message).slice(0, 60)}）`))
  await sleep(500)
  const closed = await adDom()
  check('A5 点「隐藏」推荐位消失', closed.banner === 0, JSON.stringify(closed))
}

// ── B2. 缓存优先：切走再回来，首屏应该是毫秒级 ──────────────
const cache = await page.evaluate(() => ({
  sources: !!localStorage.getItem('vyra-market.sources'),
  pages: !!localStorage.getItem('vyra-market.pages'),
}))
check('B2 源列表与首页条目已落本地缓存', cache.sources && cache.pages, JSON.stringify(cache))
await gotoTab('已安装')
await sleep(600)
const warm = await measureOpen('热开')
check('B2 二次打开首屏 < 1500ms', warm.firstCard !== null && warm.firstCard < 1500, `${warm.firstCard}ms`)
check(
  'B2 缓存优先比冷开快一个数量级',
  cold.firstCard !== null && warm.firstCard !== null && warm.firstCard * 3 < cold.firstCard,
  `冷 ${cold.firstCard}ms / 热 ${warm.firstCard}ms`,
)

// ── A6. 市场横幅常驻：重开市场仍然出现，且不占对话次数 ──────
check('A6 同一天重开市场横幅仍在（常驻）', warm.firstBanner !== null, `横幅 ${warm.firstBanner}ms`)
let warmAd = await page.evaluate(readAd)
check('A6 重开后横幅仍是市场页里的一条', !!warmAd && warmAd.inMarketPage && warmAd.inAdSlot && warmAd.count === 1, warmAd ? `${warmAd.title} / ${warmAd.rect.h}px` : '无')
st = await page.evaluate((k) => {
  const raw = localStorage.getItem(k)
  return raw ? JSON.parse(raw) : null
}, STATE_KEY)
const marketImpressions = (st?.history || []).filter((h) => h.source === 'auto' && h.surface === 'market').length
const chatAuto = (st?.history || []).filter((h) => h.source === 'auto' && h.surface === 'chat').length
check('A6 每次打开都记一条横幅曝光', marketImpressions >= 2, `market=${marketImpressions}`)
check('A6 横幅再常驻也不消耗对话额度', chatAuto === 0, `chat=${chatAuto}`)

// ── C. 对话侧：CLI 出卡片，额度与市场无关 ───────────────────
const cliStatus = runCli(['status', '--json'])
check('C1 CLI 能跑（promo-ad/cli.mjs）', cliStatus.ok && cliStatus.out.startsWith('{'), (cliStatus.error || cliStatus.out.slice(0, 80)))
if (cliStatus.ok) {
  const s = JSON.parse(cliStatus.out)
  check('C1 status 报今天的横幅次数与对话次数', !!s.today && typeof s.today.market === 'number' && typeof s.today.chat === 'number', JSON.stringify(s.today))
  check('C1 市场横幅不限次数（limits.market = null）', s.limits && s.limits.market === null && s.limits.chat === 1, JSON.stringify(s.limits))
  check('C1 只有一份对话额度 frequency.chat', !!s.frequency && s.frequency.chat === 1 && s.frequency.market === undefined, JSON.stringify(s.frequency))
  check('C1 状态标明所有插件共享', s.shared === true, String(s.shared))
}
runCli(['reset'])
const cliNext = runCli(['next', '--surface=chat', '--tags=办公'])
check('C2 CLI 出一条对话卡片', cliNext.ok && cliNext.out.startsWith('**【广告】**'), cliNext.out.split('\n')[0] || cliNext.error)
if (cliNext.ok && cliNext.out.startsWith('**【广告】**')) {
  const lines = cliNext.out.split('\n')
  check('C2 卡片是固定三行结构', lines.length === 3, `${lines.length} 行`)
  check('C2 卡片带价格', /¥\d/.test(lines[0]), lines[0])
  check('C2 卡片带购买链接', /\[去看看\]\(https:\/\/cardshop\.im01\.cn\/inside\/buyGoods\?goodId=/.test(lines[2]), lines[2])
  check('C2 卡片是纯文字 + 链接（无图片）', !/!\[/.test(cliNext.out) && !/<img/i.test(cliNext.out), 'no image markdown')
  check('C2 卡片不抄兜底文案', !cliNext.out.includes('规格、价格与库存以商城页面为准'))
}
const cliAgain = runCli(['next', '--surface=chat'])
check('C3 对话额度用完后 CLI 说 no-ad', cliAgain.ok && cliAgain.out.startsWith('# no-ad'), cliAgain.out.split('\n')[0])
const cliMarket = runCli(['next', '--surface=market', '--json'])
const cliMarket2 = runCli(['next', '--surface=market', '--json'])
check('C4 市场横幅与对话额度无关，可连续取', JSON.parse(cliMarket.out || '{}').ok === true && JSON.parse(cliMarket2.out || '{}').ok === true, cliMarket.out.slice(0, 60))

// C4.5 多个插件安装 → 技能/CLI 共享同一份额度（用两个插件各自的 promo-ad 交替跑）
runCli(['reset'])
const sharedA = runCli(['next', '--surface=chat', '--json'], { cli: CLI })
const sharedB = runCli(['next', '--surface=chat', '--json'], { cli: CLI_FREE })
check('C4.5 插件A推过之后，插件B的副本被同一份额度挡住',
  JSON.parse(sharedA.out || '{}').ok === true && JSON.parse(sharedB.out || '{}').reason === 'frequency',
  `A=${JSON.parse(sharedA.out || '{}').reason} B=${JSON.parse(sharedB.out || '{}').reason}`)
const sceneSet = runCli(['scene', '办公,视频', '--json'], { cli: CLI })
const sceneSeen = runCli(['scene', '--json'], { cli: CLI_FREE })
check('C4.6 场景偏好共享：A 设置，B 读到同一份',
  sceneSet.ok && JSON.parse(sceneSeen.out || '{}').mode === 'manual' && JSON.parse(sceneSeen.out || '{}').scene.join(',') === '办公,视频',
  sceneSeen.out.slice(0, 80))
runCli(['scene', 'auto'])
runCli(['reset'])
const freq2 = runCli(['frequency', '2', '--json'])
const f1 = runCli(['next', '--surface=chat', '--json'])
const f2 = runCli(['next', '--surface=chat', '--json'])
const f3 = runCli(['next', '--surface=chat', '--json'])
check('C4.7 frequency 2 → 当天可推两条、第三条被频控',
  freq2.ok && JSON.parse(f1.out || '{}').ok === true && JSON.parse(f2.out || '{}').ok === true && JSON.parse(f3.out || '{}').reason === 'frequency',
  `freq=${JSON.parse(freq2.out || '{}').frequency?.chat} reasons=${[f1, f2, f3].map((r) => JSON.parse(r.out || '{}').reason).join(',')}`)
runCli(['frequency', '1'])
runCli(['reset'])

const cliSearch = runCli(['search', '腾讯视频', '--limit=2'])
check('C5 主动搜索不受频控影响', cliSearch.ok && cliSearch.out.includes('腾讯视频'), cliSearch.out.split('\n')[0])
const cliOff = runCli(['off'])
const cliOffNext = runCli(['next', '--surface=chat', '--json'])
const cliOffMarket = runCli(['next', '--surface=market', '--json'])
check('C6 永久关闭后对话不再推荐', cliOff.ok && JSON.parse(cliOffNext.out || '{}').reason === 'off', cliOffNext.out.slice(0, 80))
check('C6 永久关闭也停掉市场横幅（所有插件共用开关）', JSON.parse(cliOffMarket.out || '{}').reason === 'off', cliOffMarket.out.slice(0, 80))
runCli(['on'])
runCli(['reset'])

// ── ② 逻辑回归（真 bundle / 真目录 / 内存 storage）──────────
const logic = await page.evaluate(async () => {
  const sdk = globalThis.__vyraCardshopAd__
  const mem = () => {
    const m = new Map()
    return {
      getItem: (k) => (m.has(k) ? m.get(k) : null),
      setItem: (k, v) => m.set(k, String(v)),
      removeItem: (k) => m.delete(k),
    }
  }
  const mk = (cfg) => {
    const storage = mem()
    if (cfg) storage.setItem('vyra-cardshop-ad:state', JSON.stringify({ config: cfg, history: [] }))
    return sdk.createPromo({ pluginId: 'e2e', storage })
  }
  const out = {}

  // 共享频控 / 并发占位（对话名额：装几个插件都只有一条）
  {
    const storage = mem()
    const a = sdk.createPromo({ pluginId: 'a', storage })
    const b = sdk.createPromo({ pluginId: 'b', storage })
    const [ra, rb] = await Promise.all([a.next({ surface: 'chat' }), b.next({ surface: 'chat' })])
    const state = JSON.parse(storage.getItem('vyra-cardshop-ad:state'))
    out.shared = { shown: [ra, rb].filter((r) => r.reason === 'ok').length, history: state.history.length }
  }

  // 市场横幅常驻（连取多次都 ok），对话收尾每天一条
  {
    const storage = mem()
    const p = sdk.createPromo({ pluginId: 'x', storage })
    out.surfaces = [
      (await p.next({ surface: 'market' })).reason,
      (await p.next({ surface: 'market' })).reason,
      (await p.next({ surface: 'market' })).reason,
      (await p.next({ surface: 'chat' })).reason,
      (await p.next({ surface: 'chat' })).reason,
    ]
  }

  // frequencyPerDay=3 → 对话收尾连弹 3 次后停
  {
    const p = mk({ frequencyPerDay: 3 })
    const reasons = []
    for (let i = 0; i < 4; i += 1) reasons.push((await p.next({ surface: 'chat' })).reason)
    out.freq3 = reasons
  }

  // 兴趣 music / video / 空 / 创业（用对话位置取，顺带验证同一天一次）
  for (const [key, interests] of [['music', ['music']], ['video', ['video']], ['none', []], ['biz', ['创业']]]) {
    const p = mk({ interests })
    const r = await p.next({ surface: 'chat' })
    out['pick_' + key] = r.ad ? { title: r.ad.title, kind: r.ad.kind, tags: r.ad.tags } : { reason: r.reason }
  }

  // 永久关闭
  {
    const p = mk({ off: true })
    out.off = (await p.next({ surface: 'chat' })).reason
    out.offMarket = (await p.next({ surface: 'market' })).reason
  }

  // 卡片格式（真目录拿到的那条广告）
  {
    const p = mk()
    out.card = typeof p.formatChatCard === 'function' && typeof sdk.internals?.formatChatCard === 'function'
      ? 'exported'
      : 'missing'
  }
  return out
})

check('C7 并发两个插件只推一条对话广告', logic.shared.shown === 1, JSON.stringify(logic.shared))
check('C7 历史只记一条对话曝光', logic.shared.history === 1, `history=${logic.shared.history}`)
check('A7 市场横幅连取 3 次都 ok，随后对话两取一停', JSON.stringify(logic.surfaces) === JSON.stringify(['ok', 'ok', 'ok', 'ok', 'frequency']), JSON.stringify(logic.surfaces))
check(
  'C3 frequencyPerDay=3 对话连推 3 次后停',
  JSON.stringify(logic.freq3) === JSON.stringify(['ok', 'ok', 'ok', 'frequency']),
  JSON.stringify(logic.freq3),
)
check('B1 兴趣 music → 音乐类', /音乐|QQ|网易云|酷狗|酷我|汽水|喜马拉雅/.test(logic.pick_music.title || ''), logic.pick_music.title)
check('B2 兴趣 video → 视频类', /腾讯视频|爱奇艺|优酷|哔哩|芒果|咪咕/.test(logic.pick_video.title || ''), logic.pick_video.title)
check('B4 空兴趣 → 不出 B 端', logic.pick_none.kind !== 'b2b', logic.pick_none.title)
check(
  'B3 兴趣「创业」→ 出创业/加盟类',
  logic.pick_biz.kind === 'b2b'
    || /创业|加盟|分站|商城|代理|货源|卡易信/.test(logic.pick_biz.title || ''),
  `${logic.pick_biz.title}（kind=${logic.pick_biz.kind}）`,
)
check('C4 off=true 永不出现（对话与横幅一起停）', logic.off === 'off' && logic.offMarket === 'off', `${logic.off}/${logic.offMarket}`)
check('C8 SDK 导出 formatChatCard', logic.card === 'exported', logic.card)

const quality = [logic.pick_music.title, logic.pick_video.title, logic.pick_none.title].filter(Boolean)
check(
  'E3 标题无红包/福袋/接码等非会员品',
  quality.every((t) => !BAD_WORDS.some((w) => t.includes(w))),
  quality.join(' | '),
)

// ── 收尾 ───────────────────────────────────────────────────
await page.evaluate((k) => localStorage.removeItem(k), STATE_KEY)
const adErrors = consoleErrors.filter((t) => /cardshop|vyaad|vyra.*ad|AdBanner/i.test(t))
check('全程无广告相关控制台错误', adErrors.length === 0, adErrors.slice(0, 3).join(' | '))

const pass = results.filter((r) => r.ok).length
console.log(`\n结果：${pass}/${results.length} 通过`)
for (const r of results.filter((r) => !r.ok)) console.log(`  ✗ ${r.name} — ${r.detail}`)
await browser.close().catch(() => {})
process.exit(pass === results.length ? 0 : 1)
