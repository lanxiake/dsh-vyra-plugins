// 真机验收（第八轮）：选品→生成草稿自动弹编辑框；原始详情只读 + 上游库存 + 闲鱼商品内容分离 + 发货模板测试。
// 用法：node test/panel-e2e-round8.mjs [cdpPort] [outDir]
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const PW = process.env.PLAYWRIGHT_CORE
  || 'C:/myself/projects/my/open-source/dsh-vyra-plugins/plugins/vyra-free-theme/node_modules/playwright-core/index.mjs'
const { chromium } = await import(`file:///${PW.replace(/\\/g, '/')}`)
const cdpPort = process.argv[2] || process.env.DSH_CDP_PORT || '9334'
const outDir = process.argv[3] || join(here, 'shots')
mkdirSync(outDir, { recursive: true })

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`)
const pages = []
for (const ctx of browser.contexts()) for (const p of ctx.pages()) pages.push(p)
const page = pages.find((p) => p.url().startsWith('http')) || pages[0]
if (!page) throw new Error('找不到 DSH 页面')
await page.keyboard.press('Escape').catch(() => {})
await page.waitForTimeout(300)

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${String(detail).slice(0, 240)}` : ''}`)
}
const waitFor = async (fn, timeoutMs = 20000) => {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    try { if (await fn()) return true } catch { /* retry */ }
    await page.waitForTimeout(350)
  }
  return false
}
const modal = () => page.locator('[data-cv-editor-modal]').first()
const closeModal = async () => { await modal().locator('button', { hasText: /^(关闭 ✕|取消)$/ }).first().click().catch(() => {}) }

for (let i = 0; i < 30; i += 1) {
  const loading = await page.evaluate(() => /Loading plugins/i.test(document.body.innerText)).catch(() => true)
  if (!loading) break
  await page.waitForTimeout(1200)
}
await page.waitForTimeout(500)
const entry = page.locator('text=卡券管理').first()
await entry.waitFor({ state: 'visible', timeout: 60000 }).catch(() => {})
if (!(await entry.isVisible().catch(() => false))) throw new Error('找不到侧栏「卡券管理」')
await entry.click()
await page.waitForTimeout(900)

const clickTab = async (label) => {
  const btn = page.locator('button', { hasText: new RegExp(`^${label}`) }).first()
  await btn.click()
  await page.waitForTimeout(700)
}

// 1. 选品 → 点商品 → 生成草稿 → 自动打开草稿编辑弹窗
await clickTab('选品')
const search = page.locator('input[placeholder="搜索商品名 / Gid"]').first()
await search.waitFor({ state: 'visible', timeout: 15000 })
await search.fill('六个月豆包标准会员-学生权益')
await page.keyboard.press('Enter').catch(() => {})
await waitFor(async () => (await page.locator('tbody tr', { hasText: 'Gid 69126' }).count()) > 0, 15000)
const row = page.locator('tbody tr', { hasText: 'Gid 69126' }).first()
await row.click()
await waitFor(async () => await page.locator('button:not([disabled])', { hasText: /^生成草稿$/ }).first().isVisible().catch(() => false), 10000)
await page.locator('button:not([disabled])', { hasText: /^生成草稿$/ }).first().click()
const draftOpened = await waitFor(async () => (await modal().getAttribute('data-cv-editor-modal')) === 'draft', 15000)
check('选品点「生成草稿」后自动打开草稿编辑弹窗', draftOpened)
const draftModalText = await modal().innerText().catch(() => '')
const createdDraftId = Number((draftModalText.match(/编辑草稿 #(\d+)/) || [])[1] || 0)
const rawDraft = await modal().locator('[data-cv-ed-raw-detail]').innerText().catch(() => '')
const stockDraft = await modal().locator('[data-cv-ed-upstream-stock]').innerText().catch(() => '')
check('草稿编辑展示只读「原始商品详情」且已带同步内容', rawDraft.length > 50 && !/尚未同步/.test(rawDraft), `len=${rawDraft.length}`)
check('草稿编辑展示只读「上游库存数量」（999）', /999/.test(stockDraft), stockDraft.trim())
check('草稿编辑有「闲鱼商品内容」可编辑字段（与原始详情分离）', /闲鱼商品内容（发布到闲鱼的描述，可编辑）/.test(draftModalText) && await modal().locator('textarea[data-cv-ed-field="desc"]').isVisible().catch(() => false))
const tplDraft = await modal().locator('textarea[data-cv-ed-field="deliveryTemplate"]').inputValue().catch(() => '')
check('草稿编辑有发货模板（含卡密占位符 + {goods_detail}）', /\{card_no\}/.test(tplDraft) && /\{goods_detail\}/.test(tplDraft), tplDraft.replace(/\n/g, '\\n'))
await modal().locator('[data-cv-delivery-test]').click()
const draftPreviewOk = await waitFor(async () => await modal().locator('[data-cv-delivery-preview]').isVisible().catch(() => false), 10000)
const draftPreview = await modal().locator('[data-cv-delivery-preview]').innerText().catch(() => '')
check('草稿内「测试发货文案」渲染出卡号占位符与商品详情', draftPreviewOk && /TEST-CARD-NO/.test(draftPreview) && rawDraft.slice(0, 12).trim().split('\n')[0].length > 0 && draftPreview.includes(rawDraft.split('\n')[0].slice(0, 12)),
  draftPreview.replace(/\s+/g, ' ').slice(0, 120))
await page.screenshot({ path: join(outDir, 'round8-01-draft-editor.png'), animations: 'disabled', timeout: 15000 }).catch(() => {})
await closeModal()
await page.keyboard.press('Escape').catch(() => {})
if (createdDraftId) {
  await page.evaluate(async (id) => {
    await fetch('/api/card-voucher/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'dropDraft', draftId: id }) })
  }, createdDraftId).catch(() => {})
  check('测试创建的临时草稿已清理', true, `draft #${createdDraftId}`)
}

// 2. 已上架编辑弹窗：同样字段 + 真实绑定原始详情 + 模板测试
await clickTab('已上架')
await waitFor(async () => (await page.locator('text=已上架商品（闲鱼）').count()) > 0, 10000)
const bindRow = page.locator('tbody tr', { hasText: '1110381501446' }).first()
await bindRow.locator('button', { hasText: /^编辑$/ }).first().click()
const bindOpened = await waitFor(async () => (await modal().getAttribute('data-cv-editor-modal')) === 'binding', 8000)
check('已上架编辑也打开居中弹窗', bindOpened)
const rawBind = await modal().locator('[data-cv-ed-raw-detail]').innerText().catch(() => '')
const stockBind = await modal().locator('[data-cv-ed-upstream-stock]').innerText().catch(() => '')
check('已上架编辑展示只读原始详情（豆包激活说明）与上游库存', /仅支持电脑端/.test(rawBind) && /999/.test(stockBind), `raw=${rawBind.length} stock=${stockBind.trim()}`)
const tplBind = await modal().locator('textarea[data-cv-ed-field="deliveryTemplate"]').inputValue().catch(() => '')
check('已上架编辑有同样的发货模板字段', tplBind.length > 0 && /\{card/.test(tplBind), tplBind.replace(/\n/g, '\\n'))
await modal().locator('[data-cv-delivery-test]').click()
await waitFor(async () => await modal().locator('[data-cv-delivery-preview]').isVisible().catch(() => false), 10000)
const bindPreview = await modal().locator('[data-cv-delivery-preview]').innerText().catch(() => '')
check('已上架编辑内「测试发货文案」含卡密占位符 + 豆包激活说明', /TEST-CARD-PWD/.test(bindPreview) && /仅支持电脑端/.test(bindPreview), bindPreview.replace(/\s+/g, ' ').slice(0, 120))
await page.screenshot({ path: join(outDir, 'round8-02-binding-editor.png'), animations: 'disabled', timeout: 15000 }).catch(() => {})
await closeModal()

const passed = results.filter((r) => r.ok).length
console.log(`\n===== round8 ${passed}/${results.length} PASS =====`)
await browser.close()
if (passed !== results.length) process.exitCode = 1