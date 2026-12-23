// 真机面板端到端验收：通过 CDP 连到正在运行的 DSH 桌面客户端（需以 --remote-debugging-port=9222 启动）。
// 覆盖：六页签、选品筛选/两级分类、全列表分页(20/50/100)、右侧滑出详情抽屉(Esc/遮罩关闭/同步详情)、
//      草稿编辑(全字段 + AI 提示词弹窗 + 合规二次校验)、已上架绑定编辑(分类只读 + 真实改价拒绝/成功提示)、
//      订单、价格(策略/调价记录/改价预览)、设置(阈值/规范库/拉取规范/审计/事件)、深浅主题下拉配色，并截图。
//
// 用法：node test/panel-e2e.mjs [cdpPort=9222] [outDir=test/shots]
// 注意：会真实调用「同步详情」「拉取闲鱼最新规范」「测试连接」，以及对测试草稿做一次违规标题保存 + 恢复；
//      不会改动真实绑定的售价（已下架商品改价会被拒绝，脚本断言本地未变）。
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const PW = process.env.PLAYWRIGHT_CORE
  || 'C:/myself/projects/my/open-source/dsh-vyra-plugins/plugins/vyra-free-theme/node_modules/playwright-core/index.mjs'
const { chromium } = await import(`file:///${PW.replace(/\\/g, '/')}`)

const cdpPort = process.argv[2] || process.env.DSH_CDP_PORT || '9222'
const outDir = process.argv[3] || join(here, 'shots')
mkdirSync(outDir, { recursive: true })

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`)
const pages = []
for (const ctx of browser.contexts()) for (const p of ctx.pages()) pages.push(p)
console.log('pages:', pages.length)

let page = null
for (const p of pages) {
  const has = await p.evaluate(() => Boolean(document.querySelector('aside, nav, [class*="sidebar"]'))).catch(() => false)
  if (has) { page = p; break }
}
if (!page) page = pages[0]
if (!page) throw new Error('找不到 DSH 页面')
// 清掉上次失败运行可能残留的弹窗/抽屉
await page.keyboard.press('Escape').catch(() => {})

// 远端商品图（img.alicdn.com）在真机上可能一直挂起，拖住整页截图；验收时拦截图片请求，
// 不影响数据/RPC/布局检查（详情里的图片地址文本仍会显示）。
const context = page.context()
await context.route(/alicdn\.com/, (route) => route.abort()).catch(() => {})

const jsErrors = []
page.on('pageerror', (e) => jsErrors.push(String(e)))
page.on('console', (m) => {
  if (m.type() !== 'error') return
  const s = m.text()
  // 忽略 DSH 自带 inspector 的 ws 报错，以及脚本拦截 alicdn 图片导致的资源加载失败
  if (s.includes('9230/ingest') || s.includes('net::ERR_FAILED') || s.includes('Failed to load resource')) return
  jsErrors.push('console: ' + s)
})

async function shot(name) {
  for (let i = 0; i < 5; i += 1) {
    try { await page.screenshot({ path: join(outDir, name), animations: 'disabled', timeout: 15000 }); return } catch { await new Promise((r) => setTimeout(r, 500)) }
  }
  console.log('SHOT FAIL', name)
}

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${String(detail).slice(0, 160)}` : ''}`)
}

const panelText = () => page.evaluate(() => {
  const all = [...document.querySelectorAll('div')]
  const hit = all
    .filter((d) => d.innerText && d.innerText.includes('卡易信 · 云鲲卡券站') && d.innerText.includes('选品'))
    .sort((a, b) => a.innerText.length - b.innerText.length)[0]
  return hit ? hit.innerText : ''
})
const panelInputs = () => page.evaluate(() => {
  const all = [...document.querySelectorAll('div')]
  const hit = all
    .filter((d) => d.innerText && d.innerText.includes('卡易信 · 云鲲卡券站') && d.innerText.includes('选品'))
    .sort((a, b) => a.innerText.length - b.innerText.length)[0]
  if (!hit) return []
  return [...hit.querySelectorAll('input,textarea,select')].map((i) => ({
    tag: i.tagName, type: i.type || '', ph: i.placeholder || '', v: i.value || '',
    label: i.parentElement?.querySelector('label')?.innerText || '',
  }))
})
const waitFor = async (fn, timeoutMs = 20000, stepMs = 350) => {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    if (await fn()) return true
    await page.waitForTimeout(stepMs)
  }
  return false
}
const clickTab = async (label) => {
  await page.locator('button', { hasText: new RegExp(`^${label}`) }).first().click()
  await page.waitForTimeout(800)
}
const drawerState = () => page.evaluate(() => {
  const n = [...document.querySelectorAll('div')].find((d) => d.innerText && d.innerText.startsWith('商品详情 · Gid') && d.style.position === 'fixed')
  if (!n) return null
  const r = n.getBoundingClientRect()
  return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, vw: window.innerWidth, text: n.innerText }
})
const closeDrawer = async () => {
  const btn = page.locator('button', { hasText: '关闭 ✕' }).first()
  if (await btn.isVisible().catch(() => false)) { await btn.click(); await page.waitForTimeout(350) }
  return !(await drawerState())
}

// 0. 等 DSH 前端加载完插件（启动页会显示 Loading plugins...）
for (let i = 0; i < 30; i += 1) {
  const loading = await page.evaluate(() => /Loading plugins/i.test(document.body.innerText)).catch(() => true)
  if (!loading) break
  await page.waitForTimeout(2000)
}
await page.waitForTimeout(1200)

// 1. 侧栏入口
const entry = page.locator('text=卡券管理').first()
await entry.waitFor({ state: 'visible', timeout: 60000 }).catch(() => {})
const entryVisible = await entry.isVisible().catch(() => false)
check('侧栏出现「卡券管理」入口', entryVisible)
if (!entryVisible) {
  await shot('panel-00-no-entry.png')
  await browser.close()
  process.exit(1)
}
await entry.click()
await page.waitForTimeout(1000)
const goodsTab = page.locator('button', { hasText: /^选品/ }).first()
if (await goodsTab.isVisible().catch(() => false)) { await goodsTab.click(); await page.waitForTimeout(600) }

// 2. 本地首屏
const loaded = await waitFor(async () => {
  const t = await panelText()
  return t.includes('余额') && /共 \d+ 条/.test(t) && (await page.locator('tbody tr').count()) > 0
}, 20000)
check('选品首屏本地数据加载（余额 + 分页 + 列表行）', loaded)
await shot('round3-01-goods.png')

let t = await panelText()
check('页头显示余额与闲鱼账号（本地缓存）', /余额\s*0\.\d+\s*元/.test(t) && /闲鱼/.test(t))
check('选品页有「全量同步」「重新拉取」「生成草稿」', /全量同步/.test(t) && /重新拉取/.test(t) && /生成草稿/.test(t))
check('列表默认分页为每页 20 条', (await page.locator('tbody tr').count()) === 20 && /第 1\/\d+ 页/.test(t), (t.match(/共 \d+ 条[^\n]*/) || [''])[0])

// 3. 两级分类下拉（optgroup 一级 → option 二级）+ 主题下拉配色（深色）
const catInfo = await page.evaluate(() => {
  const all = [...document.querySelectorAll('div')]
  const hit = all.filter((d) => d.innerText && d.innerText.includes('卡易信 · 云鲲卡券站') && d.innerText.includes('选品')).sort((a, b) => a.innerText.length - b.innerText.length)[0]
  const selects = hit ? [...hit.querySelectorAll('select')] : []
  const sel = selects.find((s) => [...s.querySelectorAll('optgroup')].length > 0)
  if (!sel) return null
  return {
    groups: [...sel.querySelectorAll('optgroup')].map((g) => ({ label: g.label, n: g.children.length })),
    options: sel.options.length,
    firstGroupFirst: sel.querySelector('optgroup')?.children?.[1]?.textContent,
    bg: getComputedStyle(sel).backgroundColor, color: getComputedStyle(sel).color,
    colorScheme: getComputedStyle(sel).colorScheme,
    optBg: sel.options[0] ? getComputedStyle(sel.options[0]).backgroundColor : '',
    optColor: sel.options[0] ? getComputedStyle(sel.options[0]).color : '',
  }
})
check('分类下拉为两级（optgroup 一级 → option 二级）', Boolean(catInfo && catInfo.groups.length >= 20 && catInfo.options > 200),
  catInfo ? `一级 ${catInfo.groups.length} 个 / option ${catInfo.options} 个 / 例：${catInfo.groups[0].label} → ${catInfo.firstGroupFirst}` : '未找到')
check('深色主题：下拉与 option 背景为深色、文字为浅色（colorScheme=dark）',
  Boolean(catInfo && catInfo.colorScheme === 'dark' && catInfo.bg === 'rgb(24, 24, 27)' && catInfo.color === 'rgb(250, 250, 250)' && catInfo.optBg === 'rgb(31, 31, 35)' && catInfo.optColor === 'rgb(250, 250, 250)'),
  catInfo ? `bg ${catInfo.bg} / color ${catInfo.color} / opt ${catInfo.optBg}/${catInfo.optColor} / ${catInfo.colorScheme}` : '')

// 4. 分页交互：下一页、每页 50 条、回到每页 20
const nextBtn = page.locator('button', { hasText: /^下一页$/ }).first()
await nextBtn.click()
const page2Ok = await waitFor(async () => /第 2\/\d+ 页/.test(await panelText()), 8000)
check('分页「下一页」切到第 2 页', page2Ok)
const pagerSel = page.locator('select[title="每页条数"]').first()
await pagerSel.selectOption('50')
const size50Ok = await waitFor(async () => {
  const x = await panelText()
  return /第 1\/\d+ 页/.test(x) && (await page.locator('tbody tr').count()) === 50
}, 10000)
check('每页条数切 50：重置到第 1 页且渲染 50 行', size50Ok, (await panelText()).match(/共 \d+ 条[^\n]*/)?.[0] || '')
await shot('round3-02-goods-page50.png')
await page.locator('select[title="每页条数"]').first().selectOption('20')
await waitFor(async () => (await page.locator('tbody tr').count()) === 20, 10000)

// 5. 搜索 69167 → 行点击 → 右侧滑出抽屉
const searchBox = page.locator('input[placeholder*="搜索商品名"]').first()
await searchBox.fill('69167')
const searched = await waitFor(async () => {
  const x = await panelText()
  return x.includes('豆包普通独享国内号-1天卡') && /共 1 条/.test(x)
}, 10000)
t = await panelText()
check('搜索 69167 命中 1 条且显示两级分类', searched && t.includes('官方推荐') && t.includes('引流福利'))
await page.locator('tbody tr').first().click()
const detailOk = await waitFor(async () => {
  const d = await drawerState()
  return Boolean(d && d.text.includes('商品详情 · Gid 69167') && d.text.includes('商品描述（本地缓存）') && d.text.includes('关联闲鱼'))
}, 12000)
const dr = await drawerState()
check('行点击打开右侧滑出抽屉（fixed 贴右、宽 640、含详情/定价/分类关联/图片/描述/原始字段）',
  Boolean(detailOk && dr && dr.right >= dr.vw - 1 && dr.x > 0 && dr.w >= 630 && dr.h >= 700),
  dr ? `x=${dr.x} w=${dr.w} h=${dr.h} vw=${dr.vw}` : '')
check('抽屉展示绑定关联（闲鱼 1110381501446 · 已下架 · 售价 ¥0.78）与分类', Boolean(dr && dr.text.includes('关联闲鱼：1110381501446') && dr.text.includes('官方推荐 › 引流福利')),
  dr ? (dr.text.match(/关联闲鱼：[^\n]*/) || [''])[0] : '')
check('抽屉有「同步详情」按钮且直充/已绑定商品不显示「生成草稿」', Boolean(dr && dr.text.includes('同步详情') && !dr.text.includes('生成草稿')))
await shot('round3-03-drawer.png')
// Esc 关闭
await page.keyboard.press('Escape')
const escClosed = await waitFor(async () => !(await drawerState()), 4000)
check('抽屉按 Esc 可关闭', escClosed)
// 遮罩关闭
await page.locator('tbody tr').first().click()
await waitFor(async () => Boolean(await drawerState()), 8000)
await page.mouse.click(300, 500)
const overlayClosed = await waitFor(async () => !(await drawerState()), 4000)
check('抽屉点击左侧遮罩可关闭', overlayClosed)
// 同步详情
await page.locator('tbody tr').first().click()
await waitFor(async () => Boolean((await drawerState())?.text.includes('同步详情')), 8000)
await page.locator('button', { hasText: '同步详情' }).first().click()
const syncedOk = await waitFor(async () => {
  const x = await panelText()
  const d = await drawerState()
  return x.includes('商品详情已从卡易信同步到本地') && Boolean(d && !d.text.includes('加载中…'))
}, 20000)
check('抽屉「同步详情」真实拉取卡易信并缓存到本地', syncedOk)
check('关闭抽屉（按钮）', await closeDrawer())
await searchBox.fill('')
await waitFor(async () => /共 (\d+) 条/.test(await panelText()) && !/共 1 条/.test(await panelText()), 8000)

// 6. 草稿页 + 草稿编辑 + AI 提示词 + 合规二次校验
await clickTab('草稿')
await waitFor(async () => (await panelText()).includes('ChatGPT Go'), 8000)
t = await panelText()
check('草稿页：已发布草稿 + 待编辑草稿可见', t.includes('豆包普通独享国内号-1天卡') && t.includes('闲鱼 1110381501446') && t.includes('ChatGPT Go'), t.replace(/\n+/g, ' | ').slice(0, 140))
await shot('round3-04-drafts.png')
await page.locator('button', { hasText: /^编辑$/ }).first().click()
const editorOk = await waitFor(async () => {
  const x = await panelText()
  return x.includes('编辑草稿 #') && x.includes('规格（可选') && x.includes('添加图片') && x.includes('原价') && x.includes('运费方式') && x.includes('AI 文案提示词') && x.includes('校验合规')
}, 8000)
check('草稿编辑器含闲鱼商品全字段 + AI 文案提示词/校验合规按钮', editorOk)
await shot('round3-05-draft-editor.png')

// AI 提示词弹窗
await page.locator('button', { hasText: 'AI 文案提示词' }).first().click()
const promptOk = await waitFor(async () => Boolean(await page.locator('[data-cv-prompt-text]').count()), 8000)
const promptInfo = await page.evaluate(() => {
  const ta = document.querySelector('[data-cv-prompt-text]')
  return ta ? { len: ta.value.length, hasRule: ta.value.includes('站外引流'), hasDoc: ta.value.includes('闲鱼社区卖家服务协议'), hasSecond: ta.value.includes('二次验证') } : null
})
check('AI 提示词弹窗：注入 DB 规则(18条)+官方规范文档+二次验证要求（>1000 字）',
  Boolean(promptOk && promptInfo && promptInfo.len > 1000 && promptInfo.hasRule && promptInfo.hasDoc && promptInfo.hasSecond),
  promptInfo ? `len=${promptInfo.len}` : '')
await shot('round3-06-prompt-modal.png')
await page.locator('button', { hasText: /^关闭$/ }).last().click()
await page.waitForTimeout(300)
// 校验合规（正常文案应通过）
await page.locator('button', { hasText: '校验合规' }).first().click()
const checkOk = await waitFor(async () => (await panelText()).includes('合规二次校验：通过'), 6000)
check('草稿编辑器「校验合规」对正常草稿返回通过', checkOk)

// 违规标题保存 → 二次校验拦截提示；然后恢复原标题保存
const titleInput = page.locator('label', { hasText: '标题（≤30 字最佳）' }).locator('xpath=following-sibling::input').first()
const origTitle = await titleInput.inputValue()
await titleInput.fill(origTitle + ' 加微信官方授权100%可用')
await page.locator('button', { hasText: '保存草稿' }).first().click()
const blockSaveOk = await waitFor(async () => {
  const x = await panelText()
  return x.includes('草稿已保存，但合规校验未通过') && x.includes('含站外引流')
}, 10000)
check('保存草稿时合规二次校验命中 DB/内置规则并明确提示', blockSaveOk, (await panelText()).match(/草稿已保存[^\n]*/)?.[0] || '')
// 重新打开草稿，恢复原标题并保存（确保二次校验通过）
if (!(await page.locator('button', { hasText: /^编辑$/ }).first().isVisible().catch(() => false))) await clickTab('草稿')
await page.locator('button', { hasText: /^编辑$/ }).first().click()
await waitFor(async () => (await panelText()).includes('保存草稿'), 6000)
await page.locator('label', { hasText: '标题（≤30 字最佳）' }).locator('xpath=following-sibling::input').first().fill(origTitle)
await page.locator('button', { hasText: '保存草稿' }).first().click()
const restoredOk = await waitFor(async () => (await panelText()).includes('合规二次校验通过'), 8000)
check('恢复原标题保存后二次校验通过（草稿数据还原）', restoredOk)

// 7. 已上架页 + 绑定编辑（分类只读 + 售价真实同步拒绝）
await clickTab('已上架')
await waitFor(async () => (await panelText()).includes('1110381501446'), 8000)
t = await panelText()
check('已上架页：绑定行可见', /1110381501446/.test(t) && /豆包普通独享国内号-1天卡/.test(t))
await shot('round3-07-listings.png')
await page.locator('button', { hasText: /^编辑$/ }).first().click()
const bindEditOk = await waitFor(async () => (await panelText()).includes('编辑绑定 · 闲鱼 1110381501446'), 6000)
t = await panelText()
const catReadonly = await page.evaluate(() => {
  const rd = [...document.querySelectorAll('label')].filter((l) => /分类（只读）|发布回显，只读/.test(l.innerText))
  return rd.map((l) => ({ label: l.innerText, next: l.nextElementSibling?.tagName, isInput: ['INPUT', 'SELECT'].includes(l.nextElementSibling?.tagName) }))
})
check('绑定编辑：站内分类与闲鱼分类回显为只读 div（无 input/select 可编辑）',
  Boolean(bindEditOk && t.includes('站内分类（只读）') && t.includes('闲鱼分类（发布回显，只读）') && catReadonly.length >= 2 && catReadonly.every((x) => !x.isInput)),
  JSON.stringify(catReadonly))
const priceInput = page.locator('label', { hasText: '闲鱼在售价（元）' }).locator('xpath=following-sibling::input').first()
const oldPriceVal = await priceInput.inputValue()
await priceInput.fill('0.8')
await page.locator('button', { hasText: /^保存$/ }).last().click()
const rejectOk = await waitFor(async () => {
  const x = await panelText()
  return x.includes('已下架状态') && x.includes('本次未保存')
}, 10000)
check('绑定改价保存真实调用闲鱼改价：已下架商品被拒绝且提示明确未保存', rejectOk, (await panelText()).match(/闲鱼商品当前[^\n]*/)?.[0] || '')
await shot('round3-08-binding-editor.png')
await page.locator('button', { hasText: /^取消$/ }).last().click()
await page.waitForTimeout(300)
t = await panelText()
const rowPrice = await page.evaluate(() => {
  const tr = [...document.querySelectorAll('tbody tr')].find((r) => r.innerText.includes('1110381501446'))
  return tr ? tr.innerText.replace(/\s+/g, ' ') : ''
})
check('改价被拒后本地绑定售价未变（仍为 ¥0.78）', rowPrice.includes('¥0.78'), `${oldPriceVal} → ${rowPrice.slice(0, 80)}`)

// 8. 订单页
await clickTab('订单')
await page.waitForTimeout(600)
t = await panelText()
check('订单页：汇总卡片 + 空态渲染', /发货订单/.test(t) && /还没有订单/.test(t), t.replace(/\n+/g, ' | ').slice(0, 120))
await shot('round3-09-orders.png')

// 9. 价格页：策略说明 + 调价记录 + 改价预览
await clickTab('价格')
await page.waitForTimeout(900)
t = await panelText()
check('价格页：策略说明 + 拉取上游调价/拉取全部调价 + 改价预览/改价历史', /定价策略与改价/.test(t) && /拉取上游调价/.test(t) && /拉取全部调价/.test(t) && /生成改价预览/.test(t))
check('价格页：上游调价记录（本地 DB 拉取结果）带策略判定列', t.includes('上游调价记录') && /策略/.test(t) && (t.includes('Gid 63816') || /QQ音乐/.test(t)), t.replace(/\n+/g, ' | ').slice(0, 220))
await page.locator('button', { hasText: '生成改价预览' }).first().click()
const previewOk = await waitFor(async () => (await panelText()).includes('已生成改价预览'), 8000)
check('「生成改价预览」按策略返回（当前无触发的改价则不调用闲鱼）', previewOk, (await panelText()).match(/已生成改价预览[^\n]*/)?.[0] || '')
await shot('round3-10-prices.png')
// 滚动到上游调价记录表截图
await page.evaluate(() => {
  const all = [...document.querySelectorAll('div')]
  const hit = all.filter((d) => d.innerText && d.innerText.includes('卡易信 · 云鲲卡券站') && d.innerText.includes('选品')).sort((a, b) => a.innerText.length - b.innerText.length)[0]
  const h = [...hit.querySelectorAll('div')].find((d) => d.innerText && d.innerText.startsWith('上游调价记录'))
  if (h) h.scrollIntoView({ block: 'start' })
})
await page.waitForTimeout(500)
await shot('round3-11-adjust-records.png')

// 10. 设置页：阈值/规范库/拉取规范/事件/审计 + 测试连接
await clickTab('设置')
await page.waitForTimeout(900)
t = await panelText()
check('设置页：定价策略阈值（拿货价变动%/最小价差/最低利润/毛利率/自动改价）可见', /拿货价变动/.test(t) && /最小价差/.test(t) && /最低利润/.test(t) && /最低毛利率/.test(t) && /自动改价/.test(t))
check('设置页：闲鱼社区规范库（文档/规则/拉取按钮）可见', t.includes('闲鱼社区规范库') && t.includes('拉取闲鱼最新规范') && /\d+ 条/.test(t))
check('设置页：事件日志与操作审计表格可见', t.includes('事件日志') && t.includes('操作审计'))
await shot('round3-12-settings.png')
await page.locator('button', { hasText: '拉取闲鱼最新规范' }).first().click()
const compSyncOk = await waitFor(async () => {
  const x = await panelText()
  return x.includes('已拉取闲鱼规范') && x.includes('结构化规则')
}, 30000)
check('设置页「拉取闲鱼最新规范」：远程拉取并写库（文档 + 18 条规则）', compSyncOk, (await panelText()).match(/已拉取闲鱼规范[^\n]*/)?.[0] || '')
await page.locator('button', { hasText: '测试连接' }).first().click()
const connOk = await waitFor(async () => {
  const x = await panelText()
  return x.includes('连接正常') || x.includes('连接失败')
}, 15000)
t = await panelText()
check('设置页「测试连接」成功并写回余额缓存', connOk && /连接正常：余额\s*0\.\d+\s*元/.test(t), (t.match(/连接正常[^\n]{0,60}/) || [''])[0])
await shot('round3-13-settings-compliance.png')

// 11. 浅色主题切换：下拉/输入框跟随变浅色
await page.evaluate(() => {
  document.documentElement.setAttribute('data-ds-theme-source', 'light')
  document.body.removeAttribute('data-ds-dark-theme')
})
await page.waitForTimeout(700)
const lightInfo = await page.evaluate(() => {
  const all = [...document.querySelectorAll('div')]
  const hit = all.filter((d) => d.innerText && d.innerText.includes('卡易信 · 云鲲卡券站') && d.innerText.includes('选品')).sort((a, b) => a.innerText.length - b.innerText.length)[0]
  const sels = hit ? [...hit.querySelectorAll('select')] : []
  const s = sels[0]
  if (!s) return null
  return {
    bg: getComputedStyle(s).backgroundColor, color: getComputedStyle(s).color, colorScheme: getComputedStyle(s).colorScheme,
    optBg: s.options[0] ? getComputedStyle(s.options[0]).backgroundColor : '', optColor: s.options[0] ? getComputedStyle(s.options[0]).color : '',
    panelBg: getComputedStyle(hit).backgroundColor,
  }
})
check('浅色主题：下拉与 option 自动切换为浅底深字（colorScheme=light）',
  Boolean(lightInfo && lightInfo.colorScheme === 'light' && lightInfo.bg === 'rgb(255, 255, 255)' && lightInfo.color === 'rgb(17, 24, 39)' && lightInfo.optBg === 'rgb(255, 255, 255)' && lightInfo.optColor === 'rgb(17, 24, 39)'),
  lightInfo ? `bg ${lightInfo.bg}/${lightInfo.color} opt ${lightInfo.optBg}/${lightInfo.optColor} ${lightInfo.colorScheme}` : '')
await shot('round3-14-light-theme.png')
await page.evaluate(() => {
  document.documentElement.setAttribute('data-ds-theme-source', 'dark')
  document.body.setAttribute('data-ds-dark-theme', '')
})
await page.waitForTimeout(500)
const darkBack = await page.evaluate(() => getComputedStyle(document.querySelector('select')).backgroundColor)
check('切回深色主题后下拉背景恢复深色', darkBack === 'rgb(24, 24, 27)', darkBack)

check('面板运行期无 JS 报错（pageerror / console.error）', jsErrors.length === 0, jsErrors.slice(0, 3).join(' | '))

const failed = results.filter((r) => !r.ok)
console.log(`\n合计 ${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`)
if (failed.length) console.log('失败项：\n' + failed.map((f) => `- ${f.name} — ${f.detail}`).join('\n'))
await browser.close().catch(() => {})
process.exit(failed.length ? 1 : 0)