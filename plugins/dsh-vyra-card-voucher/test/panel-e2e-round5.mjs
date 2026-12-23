// 真机面板第五轮验收：通过 CDP 连到运行中的 DSH 桌面客户端（--remote-debugging-port=9222/9223）。
// 覆盖：
//  1) 草稿默认排除已发布（豆包普通独享国内号-1天卡不再卡在草稿里）；published 过滤可查看/移出；
//  2) 草稿/已上架共用同一套编辑弹窗（fixed 遮罩 + 居中卡片），字段一致、分类只读；
//  3) 多图上传（多选文件、缩略图、设主图、删除、保存草稿后重开还在）；
//  4) 已上架编辑：保存本地草稿不写闲鱼 -> 重新打开回显 -> 丢弃草稿；
//  5) 已上架列表勾选 + 批量下架/批量上架（真实 worker，写操作间隔 63s 避开限流）；
//  6) 真实改价同步闲鱼（0.78→0.79 后恢复 0.78，验证本地+真实平台一致）。
//
// 用法：node test/panel-e2e-round5.mjs [cdpPort=9223] [webPort] [outDir=test/shots]
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'

const here = dirname(fileURLToPath(import.meta.url))
const PW = process.env.PLAYWRIGHT_CORE
  || 'C:/myself/projects/my/open-source/dsh-vyra-plugins/plugins/vyra-free-theme/node_modules/playwright-core/index.mjs'
const { chromium } = await import(`file:///${PW.replace(/\\/g, '/')}`)

const cdpPort = process.argv[2] || process.env.DSH_CDP_PORT || '9223'
const webPort = process.argv[3] || process.env.VOUCHER_WEB_PORT || '51479'
const outDir = process.argv[4] || join(here, 'shots')
mkdirSync(outDir, { recursive: true })

const rpc = async (body) => {
  const r = await fetch(`http://127.0.0.1:${webPort}/api/card-voucher/rpc`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const j = await r.json()
  if (!j.ok) throw new Error(`RPC ${body.op} 失败：${typeof j.error === 'string' ? j.error : j.data?.error || JSON.stringify(j).slice(0, 300)}`)
  return j.data
}

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`)
const pages = []
for (const ctx of browser.contexts()) for (const p of ctx.pages()) pages.push(p)
let page = null
for (const p of pages) {
  const has = await p.evaluate(() => Boolean(document.querySelector('aside, nav, [class*="sidebar"]'))).catch(() => false)
  if (has) { page = p; break }
}
if (!page) page = pages[0]
if (!page) throw new Error('找不到 DSH 页面')
await page.keyboard.press('Escape').catch(() => {})
await page.waitForTimeout(300)
await page.keyboard.press('Escape').catch(() => {})

// 拦截 alicdn 远端图（可能挂起）；不影响本地上传图片（dataURL/本地文件）
const context = page.context()
await context.route(/alicdn\.com/, (route) => route.abort()).catch(() => {})

const dialogs = []
page.on('dialog', async (d) => { dialogs.push(d.message()); await d.accept().catch(() => {}) })
const jsErrors = []
page.on('pageerror', (e) => jsErrors.push(String(e)))
page.on('console', (m) => {
  if (m.type() !== 'error') return
  const s = m.text()
  if (s.includes('/ingest') || s.includes('net::ERR_FAILED') || s.includes('Failed to load resource')) return
  jsErrors.push('console: ' + s)
})

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${String(detail).slice(0, 180)}` : ''}`)
}
async function shot(name) {
  for (let i = 0; i < 4; i += 1) {
    try { await page.screenshot({ path: join(outDir, name), animations: 'disabled', timeout: 15000 }); return } catch { await page.waitForTimeout(400) }
  }
  console.log('SHOT FAIL', name)
}
const waitFor = async (fn, timeoutMs = 20000, stepMs = 300) => {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    try { if (await fn()) return true } catch { /* 重试 */ }
    await page.waitForTimeout(stepMs)
  }
  return false
}
const panelText = () => page.evaluate(() => {
  const all = [...document.querySelectorAll('div')]
  const hit = all.filter((d) => d.innerText && d.innerText.includes('卡易信 · 云鲲卡券站') && d.innerText.includes('选品'))
    .sort((a, b) => a.innerText.length - b.innerText.length)[0]
  return hit ? hit.innerText : ''
})
const clickTab = async (label) => {
  await page.locator('button', { hasText: new RegExp(`^${label}`) }).first().click()
  await page.waitForTimeout(700)
}
const refreshPanel = async () => {
  await page.locator('button', { hasText: /^刷新$/ }).first().click()
  await page.waitForTimeout(900)
}
const modalLoc = () => page.locator('[data-cv-editor-modal]').first()
const closeModalByCancel = async () => {
  const m = modalLoc()
  if (await m.isVisible().catch(() => false)) {
    const btn = m.locator('button', { hasText: /^取消$/ }).first()
    if (await btn.isVisible().catch(() => false)) await btn.click()
    else await page.keyboard.press('Escape')
    await page.waitForTimeout(350)
  }
}

// 0. 等插件加载
for (let i = 0; i < 30; i += 1) {
  const loading = await page.evaluate(() => /Loading plugins/i.test(document.body.innerText)).catch(() => true)
  if (!loading) break
  await page.waitForTimeout(1500)
}
await page.waitForTimeout(1000)
const entry = page.locator('text=卡券管理').first()
await entry.waitFor({ state: 'visible', timeout: 60000 }).catch(() => {})
if (!(await entry.isVisible().catch(() => false))) throw new Error('侧栏找不到「卡券管理」')
await entry.click()
await page.waitForTimeout(1000)
await page.locator('button', { hasText: /^选品/ }).first().click().catch(() => {})
await page.waitForTimeout(700)

const st = await rpc({ op: 'status' })
check('插件 v0.2.0 已加载、技能已安装', st.version === '0.2.0' && String(st.skillsInstalled).includes('0.2.0'), `version=${st.version}`)

// 1. 草稿页：默认排除已发布；published 过滤仍可查看并移出
await clickTab('草稿')
await waitFor(async () => (await panelText()).includes('商品草稿'), 15000)
let t = await panelText()
check('草稿页默认只看待处理草稿：已发布的「豆包普通独享国内号-1天卡」不再出现',
  !t.includes('豆包普通独享国内号-1天卡') && t.includes('没有待处理草稿') && t.includes('待处理草稿（不含已发布）'))
await shot('round5-01-drafts-default.png')

const draftSel = page.locator('select').filter({ has: page.locator('option[value="published"]') }).first()
await draftSel.selectOption('published')
const publishedShown = await waitFor(async () => {
  const x = await panelText()
  return x.includes('豆包普通独享国内号-1天卡') && x.includes('查看已上架') && x.includes('移出草稿')
}, 10000)
check('草稿状态切「已发布记录」：可见「查看已上架」+「移出草稿」按钮', publishedShown)
await shot('round5-02-published-drafts.png')

const pubRow = page.locator('tbody tr', { hasText: '1110381501446' }).first()
await pubRow.locator('button', { hasText: '查看已上架' }).first().click()
const pubModalOpen = await waitFor(async () => (await modalLoc().getAttribute('data-cv-editor-modal')) === 'binding', 8000)
const pubModalText = pubModalOpen ? await modalLoc().innerText() : ''
check('已发布草稿点「查看已上架」打开已上架编辑弹窗（分类只读）',
  pubModalOpen && pubModalText.includes('编辑已上架商品 · 闲鱼 1110381501446') && pubModalText.includes('站内分类（只读）') && pubModalText.includes('闲鱼分类（回显，只读）'))
await closeModalByCancel()

// 2. 创建一个临时待处理草稿（真实 RPC），测试统一弹窗编辑 + 多图上传 + 保存 + 放弃
const temp = await (async () => {
  const list = await rpc({ op: 'goodsList', bind: 'none', state: '1', goodsType: '1', page: 1, pageSize: 20 })
  for (const g of (list.items || [])) {
    const d = await rpc({ op: 'createDraft', gid: g.gid })
    if (!d.existing && d.draft && d.draft.status !== 'published') return d.draft
  }
  throw new Error('找不到可生成临时草稿的商品')
})()
check('测试前通过真实 RPC 创建一个临时草稿', Boolean(temp?.id), `draft #${temp.id} gid ${temp.gid}`)

await draftSel.selectOption('')
await refreshPanel()
const tempRow = page.locator('tbody tr', { hasText: `草稿 #${temp.id}` }).first()
const tempRowVisible = await waitFor(async () => (await tempRow.count()) > 0 && (await tempRow.isVisible()), 10000)
check('临时草稿出现在默认待处理草稿列表', tempRowVisible)

await tempRow.locator('button').filter({ hasText: /^(?!发布|编辑|放弃)/ }).first().click().catch(async () => {
  await tempRow.locator('td').first().click()
})
await page.waitForTimeout(200)
if (!(await modalLoc().isVisible().catch(() => false))) await tempRow.locator('button', { hasText: /^编辑$/ }).first().click()
const draftModalOpen = await waitFor(async () => (await modalLoc().getAttribute('data-cv-editor-modal')) === 'draft', 8000)
const draftModalText = draftModalOpen ? await modalLoc().innerText() : ''
const modalGeom = draftModalOpen ? await modalLoc().evaluate((el) => {
  const card = el.querySelector(':scope > div')
  const r = card.getBoundingClientRect()
  return { overlayPos: getComputedStyle(el).position, overlayW: el.getBoundingClientRect().width, overlayH: el.getBoundingClientRect().height, vw: window.innerWidth, vh: window.innerHeight, cardW: r.width, cardH: r.height, cardX: r.x, cardY: r.y }
}) : null
check('草稿编辑为 fixed 遮罩 + 居中弹窗（不是列表上方/下方内联卡片）',
  Boolean(draftModalOpen && modalGeom && modalGeom.overlayPos === 'fixed' && modalGeom.overlayW >= modalGeom.vw - 2 && modalGeom.cardW >= 700 && modalGeom.cardX > 0 && modalGeom.cardY >= 0),
  modalGeom ? `overlay ${modalGeom.overlayW}x${modalGeom.overlayH} / card ${Math.round(modalGeom.cardW)}x${Math.round(modalGeom.cardH)}` : '未打开')
check('草稿弹窗含完整字段 + 多图上传器 + 规格 + 合规按钮',
  Boolean(draftModalOpen && draftModalText.includes('标题') && draftModalText.includes('内容 / 描述') && draftModalText.includes('库存') && draftModalText.includes('原价') && draftModalText.includes('运费方式') && draftModalText.includes('商品图片') && draftModalText.includes('可多选') && draftModalText.includes('规格（可选') && draftModalText.includes('AI 文案提示词') && draftModalText.includes('校验合规') && await modalLoc().locator('input[type=file][multiple]').count() === 1))
const draftImgBefore = await modalLoc().locator('[data-cv-ed-img]').count()
await shot('round5-03-draft-editor-modal.png')

// 生成两张本地测试图并多选上传
const imgDir = join(tmpdir(), `voucher-r5-imgs-${Date.now()}`)
mkdirSync(imgDir, { recursive: true })
const pngRed = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3Y5AAAAABJRU5ErkJggg=='
const pngBlue = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const img1 = join(imgDir, 'red.png'); const img2 = join(imgDir, 'blue.png')
writeFileSync(img1, Buffer.from(pngRed, 'base64')); writeFileSync(img2, Buffer.from(pngBlue, 'base64'))
const fileInput = modalLoc().locator('input[type=file]').first()
await fileInput.setInputFiles([img1, img2])
const uploadOk = await waitFor(async () => (await modalLoc().locator('[data-cv-ed-img]').count()) === draftImgBefore + 2, 20000)
const localThumbs = await modalLoc().locator('img[src^="data:image"]').count()
check('草稿弹窗多选上传 2 张图片：缩略图数量 +2、本地预览可见', uploadOk && localThumbs >= 2, `before=${draftImgBefore} after=${await modalLoc().locator('[data-cv-ed-img]').count()} dataThumbs=${localThumbs}`)
// 设第二张为主图、删除最后一张、再补一张，验证交互
await modalLoc().locator('[data-cv-ed-img]').nth(1).locator('button', { hasText: '设为主图' }).click()
await page.waitForTimeout(250)
const firstTileMain = await modalLoc().locator('[data-cv-ed-img]').first().innerText()
const lastIdx = (await modalLoc().locator('[data-cv-ed-img]').count()) - 1
await modalLoc().locator('[data-cv-ed-img]').nth(lastIdx).locator('button', { hasText: '✕' }).click()
await page.waitForTimeout(250)
const afterDel = await modalLoc().locator('[data-cv-ed-img]').count()
const imgDir2 = join(imgDir, 'green.png')
writeFileSync(imgDir2, Buffer.from(pngRed, 'base64'))
await modalLoc().locator('input[type=file]').first().setInputFiles([imgDir2])
await waitFor(async () => (await modalLoc().locator('[data-cv-ed-img]').count()) === afterDel + 1, 15000)
const afterAdd = await modalLoc().locator('[data-cv-ed-img]').count()
check('图片交互：设为主图/删除/单张补传生效', firstTileMain.includes('主图') && afterDel === draftImgBefore + 1 && afterAdd === draftImgBefore + 2, `main=ok del=${afterDel} add=${afterAdd}`)
await shot('round5-04-draft-editor-uploaded.png')

await modalLoc().locator('[data-cv-editor-save="draft"]').click()
const draftSaved = await waitFor(async () => !(await modalLoc().isVisible().catch(() => false)) && (await panelText()).includes('草稿已保存'), 12000)
check('草稿弹窗保存草稿成功并回到列表', draftSaved, (await panelText()).match(/草稿已保存[^\n]*/)?.[0] || '')
// 重新打开确认图片落库回显
await tempRow.locator('td').first().click()
await waitFor(async () => (await modalLoc().getAttribute('data-cv-editor-modal')) === 'draft', 8000)
const reopenImgs = await modalLoc().locator('[data-cv-ed-img]').count()
await waitFor(async () => (await modalLoc().locator('img[src^="data:image"]').count()) >= 2, 8000).catch(() => {})
const reopenDataThumbs = await modalLoc().locator('img[src^="data:image"]').count()
check('保存后重新打开草稿：上传的图片仍在且本地预览正常', reopenImgs === draftImgBefore + 2 && reopenDataThumbs >= 2, `imgs=${reopenImgs} dataThumbs=${reopenDataThumbs}`)
await closeModalByCancel()

// 放弃临时草稿并验证清理
await tempRow.locator('button', { hasText: /^放弃$/ }).click()
const tempGone = await waitFor(async () => (await tempRow.count()) === 0, 8000)
const draftsAfter = await rpc({ op: 'drafts', status: '', page: 1, pageSize: 100 })
check('临时草稿点「放弃」后从列表与数据库清理', tempGone && !draftsAfter.items.some((d) => d.id === temp.id))

// 3. 已上架页：行级上架/下架、勾选与批量按钮
await clickTab('已上架')
await waitFor(async () => (await panelText()).includes('已上架商品（闲鱼）'), 10000)
let bt = await panelText()
const bindRow = page.locator('tbody tr', { hasText: '1110381501446' }).first()
check('已上架页显示绑定行、勾选框与批量上下架按钮', bt.includes('批量上架') && bt.includes('批量下架') && (await bindRow.count()) === 1)
await shot('round5-05-listings.png')

// 若本地是已下架（或平台已重新上架但本地 0），点行级「上架」同步本地为在售（worker 幂等识别已在售）
if ((await bindRow.innerText()).includes('已下架')) {
  await bindRow.locator('button', { hasText: /^上架$/ }).click()
  const nowOnline = await waitFor(async () => (await bindRow.innerText()).includes('在售'), 30000)
  check('行级「上架」按钮：成功把 1110381501446 置为在售', nowOnline)
} else {
  check('行级「上架」按钮：当前已在售（跳过）', true)
}

// 3a. 已上架编辑弹窗：字段与草稿一致 + 分类只读 + 多图 + 保存本地草稿 + 重新打开回显 + 丢弃
await bindRow.locator('button', { hasText: /^编辑$/ }).click()
const bindModalOpen = await waitFor(async () => (await modalLoc().getAttribute('data-cv-editor-modal')) === 'binding', 8000)
const bindModalText = bindModalOpen ? await modalLoc().innerText() : ''
const bindGeom = bindModalOpen ? await modalLoc().evaluate((el) => {
  const card = el.querySelector(':scope > div'); const r = card.getBoundingClientRect()
  return { fixed: getComputedStyle(el).position === 'fixed', cardW: r.width, cardX: r.x, cardY: r.y }
}) : null
check('已上架编辑同样是居中弹窗，字段与草稿完全对齐（含图片上传/内容/库存/原价/规格）',
  Boolean(bindModalOpen && bindGeom?.fixed && bindGeom.cardW >= 700 && bindModalText.includes('编辑已上架商品 · 闲鱼 1110381501446')
    && bindModalText.includes('内容 / 描述') && bindModalText.includes('商品图片') && bindModalText.includes('可多选') && bindModalText.includes('规格（可选')
    && bindModalText.includes('保存草稿（仅本地）') && bindModalText.includes('保存并同步闲鱼')))
const catReadonly = await modalLoc().evaluate((el) => {
  const labels = [...el.querySelectorAll('label')].filter((l) => /分类（只读）|回显，只读/.test(l.innerText))
  return labels.map((l) => {
    const box = l.nextElementSibling
    return { text: l.innerText, tag: box?.tagName, isForm: ['INPUT', 'SELECT', 'TEXTAREA'].includes(box?.tagName) }
  })
})
check('已上架编辑：站内分类/闲鱼分类只读展示，不可编辑',
  catReadonly.length >= 2 && catReadonly.every((x) => !x.isForm), JSON.stringify(catReadonly))

const bImgBefore = await modalLoc().locator('[data-cv-ed-img]').count()
await modalLoc().locator('[data-cv-ed-field="title"]').fill('豆包普通独享国内号-1天卡·本地草稿测试')
await modalLoc().locator('input[type=file]').first().setInputFiles([img1, img2])
const bUploadOk = await waitFor(async () => (await modalLoc().locator('[data-cv-ed-img]').count()) === bImgBefore + 2, 20000)
check('已上架编辑弹窗同样支持多图上传（+2 张）', bUploadOk, `before=${bImgBefore} after=${await modalLoc().locator('[data-cv-ed-img]').count()}`)
await shot('round5-06-binding-editor-uploaded.png')
await modalLoc().locator('[data-cv-editor-save="binding-draft"]').click()
const bindDraftSaved = await waitFor(async () => !(await modalLoc().isVisible().catch(() => false)) && (await panelText()).includes('已保存草稿（仅本地'), 12000)
const bindAfterDraft = await rpc({ op: 'bindingGet', xianyuItemId: '1110381501446' })
check('保存已上架草稿：不写闲鱼（线上标题未变），本地 binding.edit_draft 已记录新标题与图片',
  bindDraftSaved && bindAfterDraft.title !== '豆包普通独享国内号-1天卡·本地草稿测试'
    && bindAfterDraft.edit_draft?.title === '豆包普通独享国内号-1天卡·本地草稿测试'
    && (bindAfterDraft.edit_draft?.images || []).length === bImgBefore + 2,
  `liveTitle=${bindAfterDraft.title} draftTitle=${bindAfterDraft.edit_draft?.title} draftImgs=${(bindAfterDraft.edit_draft?.images || []).length}`)
const pendingBadge = await waitFor(async () => (await bindRow.innerText()).includes('有草稿待同步'), 6000)
check('列表行显示「有草稿待同步」标记', pendingBadge)
await shot('round5-07-binding-draft-saved.png')

// 重新打开回显草稿 + 丢弃
await bindRow.locator('button', { hasText: /^编辑$/ }).click()
await waitFor(async () => (await modalLoc().getAttribute('data-cv-editor-modal')) === 'binding', 8000)
const reopenedTitle = await modalLoc().locator('[data-cv-ed-field="title"]').inputValue()
const reopenedImgs = await modalLoc().locator('[data-cv-ed-img]').count()
check('重新打开已上架编辑：回显上次保存的本地草稿标题与图片', reopenedTitle === '豆包普通独享国内号-1天卡·本地草稿测试' && reopenedImgs === bImgBefore + 2, `title=${reopenedTitle} imgs=${reopenedImgs}`)
const discardVisible = await modalLoc().locator('[data-cv-editor-discard="1"]').isVisible().catch(() => false)
await modalLoc().locator('[data-cv-editor-discard="1"]').click()
const discarded = await waitFor(async () => !(await modalLoc().isVisible().catch(() => false)), 8000)
const bindAfterDiscard = await rpc({ op: 'bindingGet', xianyuItemId: '1110381501446' })
check('「丢弃本地草稿」清空 edit_draft 且不改动闲鱼/线上字段', discardVisible && discarded && bindAfterDiscard.edit_draft === null && bindAfterDiscard.title === bindAfterDraft.title)

// 4. 真实勾选 + 批量下架 -> 等 63s 限流 -> 批量上架
console.log('…等待 63s 让 worker item.write 限流窗口恢复，再测批量下架…')
await page.waitForTimeout(63000)
await bindRow.locator('input[type="checkbox"]').first().check()
await page.waitForTimeout(350)
let bt2 = await panelText()
check('勾选商品后批量按钮计数为 1', bt2.includes('已勾选 1 个') && bt2.includes('批量上架（1）') && bt2.includes('批量下架（1）'))
await page.locator('button', { hasText: /^批量下架（1）$/ }).first().click()
const batchOffOk = await waitFor(async () => {
  const x = await rpc({ op: 'bindingGet', xianyuItemId: '1110381501446' })
  return x && Number(x.on_sale) === 0 && (await panelText()).includes('批量下架完成')
}, 30000)
check('勾选后「一键批量下架」真实调用闲鱼成功，本地 on_sale=0', batchOffOk, (await panelText()).match(/批量下架[^\n]*/)?.[0] || '')
const rowOffline = await waitFor(async () => (await bindRow.innerText()).includes('已下架') && (await bindRow.locator('button', { hasText: /^上架$/ }).count()) === 1, 6000)
check('列表行刷新为「已下架」并出现「上架」按钮', rowOffline)
await shot('round5-08-batch-offline.png')

console.log('…等待 63s 让 worker item.write 限流窗口恢复，再测批量上架…')
await page.waitForTimeout(63000)

await bindRow.locator('input[type="checkbox"]').first().check()
await page.waitForTimeout(300)
await page.locator('button', { hasText: /^批量上架（1）$/ }).first().click()
const batchOnOk = await waitFor(async () => {
  const x = await rpc({ op: 'bindingGet', xianyuItemId: '1110381501446' })
  return x && Number(x.on_sale) === 1 && (await panelText()).includes('批量上架完成')
}, 45000)
check('勾选后「一键批量上架」真实调用闲鱼成功，本地 on_sale=1', batchOnOk, (await panelText()).match(/批量上架[^\n]*/)?.[0] || '')
const rowOnline = await waitFor(async () => (await bindRow.innerText()).includes('在售') && (await bindRow.locator('button', { hasText: /^下架$/ }).count()) === 1, 6000)
check('列表行刷新为「在售」并显示「下架」按钮', rowOnline)
await shot('round5-09-batch-online.png')

// 5. 真实改价同步（0.78 -> 0.79）
console.log('…等待 63s 限流窗口，再测已上架编辑「保存并同步闲鱼」改价…')
await page.waitForTimeout(63000)
await bindRow.locator('button', { hasText: /^编辑$/ }).click()
await waitFor(async () => (await modalLoc().getAttribute('data-cv-editor-modal')) === 'binding', 8000)
const priceBefore = Number(await modalLoc().locator('[data-cv-ed-field="price"]').inputValue())
const targetPrice = Math.abs(priceBefore - 0.78) < 0.005 ? 0.79 : 0.78
await modalLoc().locator('[data-cv-ed-field="price"]').fill(String(targetPrice))
await modalLoc().locator('[data-cv-editor-sync="1"]').click()
const syncOk = await waitFor(async () => {
  const x = await rpc({ op: 'bindingGet', xianyuItemId: '1110381501446' })
  return x && Math.abs(Number(x.sale_price) - targetPrice) < 0.005 && (await panelText()).includes('已同步闲鱼：售价')
}, 30000)
check(`「保存并同步闲鱼」真实改价成功：${priceBefore} → ${targetPrice}`, syncOk, (await panelText()).match(/已同步闲鱼[^\n]*/)?.[0] || '')
await shot('round5-10-price-synced.png')

// 6. 恢复原价（再次真实同步）
console.log('…等待 63s 限流窗口，把真实售价恢复…')
await page.waitForTimeout(63000)
await bindRow.locator('button', { hasText: /^编辑$/ }).click()
await waitFor(async () => (await modalLoc().getAttribute('data-cv-editor-modal')) === 'binding', 8000)
await modalLoc().locator('[data-cv-ed-field="price"]').fill(String(priceBefore))
await modalLoc().locator('[data-cv-editor-sync="1"]').click()
const restoreOk = await waitFor(async () => {
  const x = await rpc({ op: 'bindingGet', xianyuItemId: '1110381501446' })
  return x && Math.abs(Number(x.sale_price) - priceBefore) < 0.005 && (await panelText()).includes('已同步闲鱼：售价')
}, 30000)
const bindFinal = await rpc({ op: 'bindingGet', xianyuItemId: '1110381501446' })
check(`真实售价恢复为 ¥${priceBefore.toFixed(2)}（本地已验证）`, restoreOk && Math.abs(Number(bindFinal.sale_price) - priceBefore) < 0.005 && bindFinal.on_sale === 1 && bindFinal.edit_draft === null)
await shot('round5-11-final-listings.png')

check('全程无页面 JS 报错', jsErrors.length === 0, jsErrors.slice(0, 3).join(' | '))
check('测试触发的确认弹窗均正常（含上下架/同步确认）', dialogs.length >= 4, dialogs.slice(0, 3).join(' / '))

const passed = results.filter((r) => r.ok).length
console.log(`\n===== round5 ${passed}/${results.length} PASS =====`)
rmSync(imgDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
await browser.close()
if (passed !== results.length) process.exit(1)