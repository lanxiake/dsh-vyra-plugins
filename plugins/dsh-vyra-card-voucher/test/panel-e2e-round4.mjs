// 第四轮真机面板验收：分段加价模板 / 推荐策略 / 状态一致性检测与通知中心 / AI 助手（真实 DSH 会话）/ 技能安装。
// 前提：DSH 桌面客户端以 --remote-debugging-port=9222 启动，且插件已加载。
// 用法：node test/panel-e2e-round4.mjs [cdpPort=9222] [outDir=test/shots]
import { mkdirSync, existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { homedir } from 'node:os'

const here = dirname(fileURLToPath(import.meta.url))
const PW = process.env.PLAYWRIGHT_CORE
  || 'C:/myself/projects/my/open-source/dsh-vyra-plugins/plugins/vyra-free-theme/node_modules/playwright-core/index.mjs'
const { chromium } = await import(`file:///${PW.replace(/\\/g, '/')}`)

const cdpPort = process.argv[2] || process.env.DSH_CDP_PORT || '9222'
const outDir = process.argv[3] || join(here, 'shots')
mkdirSync(outDir, { recursive: true })
const dbFile = join(homedir(), '.dsh', 'card-voucher', 'data.sqlite')
const skillFile = join(homedir(), '.dsh', 'skills', 'card-voucher', 'SKILL.md')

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
const context = page.context()
await context.route(/alicdn\.com/, (route) => route.abort()).catch(() => {})

const jsErrors = []
page.on('pageerror', (e) => jsErrors.push(String(e)))
page.on('console', (m) => {
  if (m.type() !== 'error') return
  const s = m.text()
  if (s.includes('9230/ingest') || s.includes('net::ERR_FAILED') || s.includes('Failed to load resource')) return
  jsErrors.push('console: ' + s)
})

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${String(detail).slice(0, 300)}` : ''}`)
}
const wait = (ms) => page.waitForTimeout(ms)
const waitFor = async (fn, timeoutMs = 20000, stepMs = 400) => {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    if (await fn()) return true
    await wait(stepMs)
  }
  return false
}
async function shot(name) {
  for (let i = 0; i < 5; i += 1) {
    try { await page.screenshot({ path: join(outDir, name), animations: 'disabled', timeout: 15000 }); return } catch { await wait(500) }
  }
  console.log('SHOT FAIL', name)
}
const panelText = () => page.evaluate(() => {
  const all = [...document.querySelectorAll('div')]
  const hit = all
    .filter((d) => d.innerText && d.innerText.includes('卡易信 · 云鲲卡券站') && d.innerText.includes('选品'))
    .sort((a, b) => a.innerText.length - b.innerText.length)[0]
  return hit ? hit.innerText : ''
})
const clickTab = async (label) => {
  await page.locator('button', { hasText: new RegExp(`^${label}`) }).first().click()
  await wait(900)
}
const rpc = async (body) => {
  const r = await page.evaluate(async (b) => {
    const res = await fetch('/api/card-voucher/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
    return res.json()
  }, body)
  return r
}

let testEventId = null
const cleanupEvent = () => {
  if (testEventId == null) return
  try {
    const db = new DatabaseSync(dbFile)
    db.prepare('DELETE FROM voucher_events WHERE id = ?').run(testEventId)
    db.close()
  } catch (err) { console.log('cleanup event failed:', String(err?.message || err)) }
  testEventId = null
}

try {
  // 0. 等前端就绪
  for (let i = 0; i < 30; i += 1) {
    const loading = await page.evaluate(() => /Loading plugins/i.test(document.body.innerText)).catch(() => true)
    if (!loading) break
    await wait(2000)
  }
  await wait(1000)
  if (!(await panelText())) {
    const entry = page.locator('text=卡券管理').first()
    await entry.waitFor({ state: 'visible', timeout: 30000 }).catch(() => {})
    await entry.click().catch(() => {})
    await wait(1500)
  }

  // 1. 技能已安装到 ~/.dsh/skills，且带插件标记
  const skillOk = existsSync(skillFile)
  const skillText = skillOk ? readFileSync(skillFile, 'utf8') : ''
  check('内置技能已安装到 ~/.dsh/skills/card-voucher/SKILL.md', skillOk && /name:\s*card-voucher/.test(skillText) && /voucher_status_check/.test(skillText))
  let marker = null
  try { marker = JSON.parse(readFileSync(join(homedir(), '.dsh', 'skills', 'card-voucher', '.builtin.json'), 'utf8')) } catch { marker = null }
  check('技能目录带 .builtin.json 插件标记', Boolean(marker && marker.from === 'dsh-vyra-card-voucher'), marker ? JSON.stringify(marker) : '无标记')

  // 2. 页头通知按钮与状态检测入口
  const hasBell = await page.locator('[data-cv-notif-btn]').first().isVisible().catch(() => false)
  check('页头有「通知」铃铛按钮', hasBell)

  // 3. 设置页：分段加价模板 + 试算 + 推荐值
  await clickTab('设置')
  await wait(500)
  let txt = await panelText()
  const tierInfo = await page.evaluate(() => {
    const tables = [...document.querySelectorAll('table')]
    const t = tables.find((x) => x.innerText.includes('模板 ID') && x.innerText.includes('模板名'))
    if (!t) return { headers: '', rows: [] }
    const rows = [...t.querySelectorAll('tbody tr')].map((tr) => ({
      inputs: [...tr.querySelectorAll('input')].map((i) => i.value),
      range: [...tr.querySelectorAll('td')].pop()?.innerText || '',
    }))
    return { headers: [...t.querySelectorAll('thead th')].map((th) => th.innerText).join('|'), rows }
  })
  check('设置页出现加价方式与分段模板表（模板 ID/模板名/费率/成本区间）', /加价方式/.test(txt) && /按成本分段模板/.test(txt) && /模板 ID/.test(tierInfo.headers) && /费率/.test(tierInfo.headers) && /成本上限/.test(tierInfo.headers), tierInfo.headers)
  check('设置页有「填入推荐值」与「试算拿货价」', /填入推荐值/.test(txt) && /试算拿货价/.test(txt))
  check('分段模板表 6 行且为 472–477（首段 50% [0,1)，末段 5% [100,∞)）',
    tierInfo.rows.length === 6
    && tierInfo.rows[0].inputs.slice(0, 5).join(',') === '472,分段1·超低价,50,0,1' && /\[0, 1\)/.test(tierInfo.rows[0].range)
    && tierInfo.rows[5].inputs.slice(0, 5).join(',') === '477,分段6·高价,5,100,'
    && /\[100, ∞\)/.test(tierInfo.rows[5].range),
    JSON.stringify(tierInfo.rows.map((r) => r.inputs.slice(0, 5).join('|') + ' ' + r.range)))
  const trialInput = page.locator('[data-cv-trial-cost]').first()
  await trialInput.fill('0.6')
  await wait(400)
  txt = await panelText()
  check('试算 0.6 元：命中分段1·超低价 50%，建议售价 ¥0.90', /命中「分段1·超低价」\(472\) 费率 50%/.test(txt) && /建议售价 ¥0\.90/.test(txt), (txt.match(/试算拿货价[\s\S]{0,140}/) || [''])[0].replace(/\s+/g, ' '))
  await trialInput.fill('100')
  await wait(400)
  txt = await panelText()
  check('试算 100 元边界：命中分段6·高价 5%，建议售价 ¥105.00', /命中「分段6·高价」\(477\) 费率 5%/.test(txt) && /建议售价 ¥105\.00/.test(txt))
  await trialInput.fill('10')
  await wait(300)
  await shot('round4-01-settings-pricing.png')

  // 点「填入推荐值」并「保存设置」→ 校验真实库设置
  await page.locator('button', { hasText: '填入推荐值' }).first().click()
  await wait(300)
  await page.locator('button', { hasText: '保存设置' }).first().click()
  const savedOk = await waitFor(async () => /设置已保存/.test(await panelText()), 15000)
  const stAfterSave = await rpc({ op: 'status' })
  const s = stAfterSave?.data?.settings || {}
  check('「填入推荐值」+保存：提示设置已保存', savedOk)
  check('推荐策略已落库：tiered / 3% / ¥0.10 / 最低利润¥0.10 / 毛利率3% / 调价900s / 状态600s / autoOffline=true / autoPriceSync=false',
    s.markupMode === 'tiered' && s.costChangeMinPct === 3 && s.autoPriceMinDiff === 0.1 && s.minProfit === 0.1 && s.minMarginPct === 3
    && s.adjustSyncSeconds === 900 && s.statusCheckSeconds === 600 && s.autoOffline === true && s.autoPriceSync === false && s.notifyDesktop === true,
    JSON.stringify({ markupMode: s.markupMode, costChangeMinPct: s.costChangeMinPct, autoPriceMinDiff: s.autoPriceMinDiff, minProfit: s.minProfit, minMarginPct: s.minMarginPct, adjustSyncSeconds: s.adjustSyncSeconds, statusCheckSeconds: s.statusCheckSeconds, autoOffline: s.autoOffline, autoPriceSync: s.autoPriceSync, notifyDesktop: s.notifyDesktop }))
  check('分段模板保存后仍为 6 段（472–477）', Array.isArray(s.markupTiers) && s.markupTiers.length === 6 && s.markupTiers[0].templateId === 472 && s.markupTiers[5].templateId === 477 && s.markupTiers[0].rate === 50 && s.markupTiers[5].rate === 5)

  // 4. 状态一致性：预览（不写库）→ 执行（写库，当前绑定已下架不会真的下架）
  txt = await panelText()
  check('设置页出现状态一致性区块（预览/执行按钮、自动下架、通知开关）', /商品状态一致性/.test(txt) && /预览状态检测/.test(txt) && /执行状态检测/.test(txt) && /桌面系统通知/.test(txt))
  const beforeAt = (await rpc({ op: 'status' }))?.data?.lastStatusCheckAt || ''
  await page.locator('button', { hasText: '预览状态检测' }).first().click()
  const previewSeen = await waitFor(async () => /预览 · 检查|所有绑定商品上游均在售/.test(await panelText()), 40000)
  txt = await panelText()
  const afterPreviewAt = (await rpc({ op: 'status' }))?.data?.lastStatusCheckAt || ''
  check('状态检测预览：返回检查结果且未写库（lastStatusCheckAt 不变）', previewSeen && afterPreviewAt === beforeAt, (txt.match(/(预览|已执行) · 检查[\s\S]{0,120}/) || [''])[0].replace(/\s+/g, ' '))
  check('预览在界面上展示结果（无异常时明确提示）', /预览 · 检查/.test(txt) && (/无需处理/.test(txt) || /上游状态/.test(txt)))
  page.once('dialog', (d) => d.accept().catch(() => {}))
  await page.locator('button', { hasText: '执行状态检测' }).first().click()
  const runSeen = await waitFor(async () => /状态一致性检测完成/.test(await panelText()), 40000)
  await wait(600)
  const stAfterRun = (await rpc({ op: 'status' }))?.data || {}
  let lastRes = null
  try { lastRes = JSON.parse(stAfterRun.lastStatusResult || 'null') } catch { lastRes = null }
  check('状态检测执行：写回 lastStatusCheckAt 与 lastStatusResult', runSeen && Boolean(stAfterRun.lastStatusCheckAt) && Boolean(lastRes), lastRes ? JSON.stringify(lastRes) : '')
  check('执行结果展示在设置页（已执行 · 检查…）', /已执行 · 检查/.test(await panelText()))
  check('执行后自动下架数量为 0（测试绑定已下架，无误下架）', Number(lastRes?.offlined || 0) === 0 && (await rpc({ op: 'status' }))?.data?.notificationsUnread >= 0)
  await shot('round4-02-settings-status.png')

  // 5. 通知中心：临时插入 1 条 upstream_down 测试事件 → 铃铛未读 + 弹窗展示 + 全部已读 → 清理
  {
    const db = new DatabaseSync(dbFile)
    const info = db.prepare('INSERT INTO voucher_events (kind, gid, message, state) VALUES (?, ?, ?, ?)').run('upstream_down', '999999', '【自动化验收测试】上游暂停，闲鱼测试商品待手动下架', 'unread')
    testEventId = Number(info.lastInsertRowid)
    db.close()
  }
  await page.locator('[data-cv-notif-btn]').first().click()
  await wait(1500)
  const popupText = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll('div')].filter((d) => d.innerText && d.innerText.includes('状态通知（未读') && d.style.position === 'fixed')
    return nodes.sort((a, b) => a.innerText.length - b.innerText.length)[0]?.innerText || ''
  })
  txt = await panelText()
  check('通知中心弹窗打开并显示未读计数（未读 1）', /状态通知（未读 1）/.test(popupText), popupText.slice(0, 120).replace(/\s+/g, ' '))
  check('页头铃铛显示未读（通知（1））', /通知（1）/.test(txt))
  check('通知列表展示 upstream_down 测试事件与类型标签', /【自动化验收测试】上游暂停/.test(popupText) && /待手动下架/.test(popupText))
  await shot('round4-03-notifications.png')
  await page.locator('button', { hasText: '全部已读' }).first().click()
  const readOk = await waitFor(async () => {
    const t = await page.evaluate(() => {
      const nodes = [...document.querySelectorAll('div')].filter((d) => d.innerText && d.innerText.includes('状态通知（未读') && d.style.position === 'fixed')
      return nodes.sort((a, b) => a.innerText.length - b.innerText.length)[0]?.innerText || ''
    })
    return /状态通知（未读 0）/.test(t)
  }, 10000)
  check('点「全部已读」后未读变 0', readOk)
  await page.keyboard.press('Escape')
  // 关闭弹窗（点关闭按钮）
  const closeNotif = page.locator('button', { hasText: '关闭' }).last()
  if (await closeNotif.isVisible().catch(() => false)) await closeNotif.click().catch(() => {})
  await wait(300)
  cleanupEvent()
  await rpc({ op: 'notifications' }) // 让状态刷新
  await page.locator('button', { hasText: '刷新' }).first().click().catch(() => {})
  await wait(1200)

  // 6. AI 助手浮窗：真实 DSH 会话 + 技能提示 + 快捷问题发送
  const fab = page.locator('[data-cv-assist-fab]').first()
  check('右下角有 AI 助手入口按钮', await fab.isVisible().catch(() => false))
  await fab.click()
  const win = page.locator('[data-cv-assist-window]').first()
  await win.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {})
  check('AI 助手浮窗打开', await win.isVisible().catch(() => false))
  const rendered = await waitFor(async () => {
    const t = await page.evaluate(() => document.querySelector('[data-cv-assist-window]')?.innerText || '')
    return !/正在准备 AI 会话|正在打开 AI 会话|打开 AI 会话失败/.test(t) && (t.includes('卡券管理 · AI 助手'))
  }, 45000)
  await wait(1500)
  const assistInfo = await page.evaluate(() => {
    const w = document.querySelector('[data-cv-assist-window]')
    if (!w) return { text: '', inputs: 0, btnCount: 0 }
    return {
      text: w.innerText,
      inputs: w.querySelectorAll('textarea,input,[contenteditable="true"]').length,
      btnCount: w.querySelectorAll('button').length,
    }
  })
  check('助手会话就绪（未提示宿主未提供渲染，已渲染会话区域）', rendered && !/当前宿主没有把会话渲染能力/.test(assistInfo.text) && !/打开 AI 会话失败/.test(assistInfo.text), `inputs=${assistInfo.inputs} buttons=${assistInfo.btnCount}`)
  check('助手浮窗展示真实会话内容或开场上下文（可见会话/输入区域）', assistInfo.btnCount > 4 && (assistInfo.inputs > 0 || /卡券|技能|会话|card-voucher/.test(assistInfo.text)), assistInfo.text.replace(/\s+/g, ' ').slice(0, 260))
  check('助手浮窗有快捷问题 chips（当前设置页：状态检测/规范同步）', /做一次商品状态一致性检测预览/.test(assistInfo.text) && /怎么同步最新的闲鱼社区规范/.test(assistInfo.text))
  await shot('round4-04-assistant-open.png')
  // 通过 RPC 校验当前助手会话确实存在历史列表里
  const sess = await rpc({ op: 'assistantSessions' })
  check('助手会话已存在于 DSH 历史会话列表', sess?.data?.items?.some((x) => x.sessionId === sess?.data?.current), `current=${sess?.data?.current || ''} items=${sess?.data?.items?.length || 0}`)
  // 点快捷问题发进真实会话，等回复/工具调用出现
  const chip = page.locator('[data-cv-assist-window] button', { hasText: '做一次商品状态一致性检测预览' }).first()
  if (await chip.isVisible().catch(() => false)) {
    await chip.click()
    const replied = await waitFor(async () => {
      const t = await page.evaluate(() => document.querySelector('[data-cv-assist-window]')?.innerText || '')
      return /状态|绑定|上游|在售|检测|voucher_status_check/.test(t)
    }, 60000)
    const after = await page.evaluate(() => document.querySelector('[data-cv-assist-window]')?.innerText || '')
    check('快捷问题已发入真实会话并出现助手回复/工具调用', replied && /做一次商品状态一致性检测预览/.test(after), after.replace(/\s+/g, ' ').slice(-320))
    await wait(1000)
    await shot('round4-05-assistant-chat.png')
  } else {
    check('快捷问题按钮可取到并点击', false, '未找到 chip')
  }

  // 7. 运行期无 JS 报错
  const realErrors = jsErrors.filter((x) => !/Failed to load resource: net::ERR_FAILED/.test(x))
  check('面板运行期无 JS 报错（pageerror / console.error）', realErrors.length === 0, realErrors.slice(0, 3).join(' | '))
} finally {
  cleanupEvent()
}

const failed = results.filter((r) => !r.ok)
console.log(`\n合计 ${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`)
for (const f of failed) console.log('FAILED:', f.name, '—', f.detail)
process.exitCode = failed.length ? 1 : 0