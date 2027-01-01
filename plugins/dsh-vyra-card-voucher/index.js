// 卡券管理插件 Host 入口：注册工具 + /api/card-voucher/rpc + 轮询。
//
// 依赖：同仓库 vyra-xianyu-delivery 的 vendor/worker.py（闲鱼登录态/发布/改价/下架/发消息/确认）。
// 凭据默认值来自 cordis.patch.yml，可在面板「设置」覆盖并落库。
import { readFileSync, mkdirSync, writeFileSync, existsSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { createCardshop, sign } from './models/cardshop.js'
import { createVoucherStore, defaultDataFile, formatCards } from './models/store.js'
import { createWorkerCli, workerAvailable } from './models/worker.js'
import { createXianyuSession } from './models/xianyu-session.js'
import { createPublisher, priceFor, suggestedPrice, evaluatePriceChange } from './controllers/publisher.js'
import { createFulfill } from './controllers/fulfill.js'
import { createSync } from './controllers/sync.js'
import { createStatusMonitor } from './controllers/status.js'
import { createXianyuSync } from './controllers/xianyu-sync.js'
import { createVoucherTools } from './controllers/tools.js'
import { checkCompliance, syncComplianceDocs, buildCopyPrompt, BASELINE_RULES } from './controllers/compliance.js'
import { collectExport as dataCollectExport, previewImport as dataPreviewImport, applyImport as dataApplyImport } from './controllers/data-sync.js'
import { decryptCards } from './models/notify-crypto.js'
import { installBuiltinSkills } from './lib/skills-install.js'
import {
  DEFAULT_API_BASE, DEFAULT_MARKUP_FIXED, DEFAULT_MARKUP_RATE, DEFAULT_MAX_ORDERS_PER_TICK,
  DEFAULT_POLL_SECONDS, DEFAULT_TEMPLATE, DEFAULT_DELIVERY_TEMPLATE, DEFAULT_AUTO_PRICE_SYNC, DEFAULT_PRICE_MIN_DIFF,
  DEFAULT_COST_CHANGE_MIN_PCT, DEFAULT_MIN_PROFIT, DEFAULT_MIN_MARGIN_PCT, DEFAULT_ADJUST_SYNC_SECONDS,
  DEFAULT_PAGE_SIZE, DEFAULT_MARKUP_MODE, DEFAULT_STATUS_CHECK_SECONDS, DEFAULT_NOTIFY_DESKTOP, RECOMMENDED_POLICY,
  DEFAULT_DELIVERY_DELAY_MINUTES, MAX_DELIVERY_DELAY_MINUTES, DEFAULT_ORDER_NOTIFY_ENABLED, DEFAULT_ORDER_NOTIFY_TEMPLATE,
  GOODS_STATE_TEXT, isUpstreamMissingError,
} from './shared/constants.js'

let pluginVersion = '0'
try {
  pluginVersion = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version || '0'
} catch { pluginVersion = '0' }

export const name = 'dsh-vyra-card-voucher'
export const inject = ['tools', 'sessionController', 'agents']

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')) } catch (e) { reject(new Error('请求体不是合法 JSON')) }
    })
    req.on('error', reject)
  })
}

function readText(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => { try { resolve(Buffer.concat(chunks).toString('utf8')) } catch (e) { reject(e) } })
    req.on('error', reject)
  })
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ASSISTANT_TITLE = '卡券管理 · AI 助手'
const ASSISTANT_SETUP_SENTINEL = '[[CARD_VOUCHER_ASSISTANT_SETUP]]'

export function apply(ctx, config = {}) {
  const cfg = {
    appId: '', appSecret: '', apiBase: DEFAULT_API_BASE,
    dataFile: '', workerCommand: 'uv',
    pollSeconds: DEFAULT_POLL_SECONDS, maxOrdersPerTick: DEFAULT_MAX_ORDERS_PER_TICK,
    markupRate: DEFAULT_MARKUP_RATE, markupFixed: DEFAULT_MARKUP_FIXED, template: DEFAULT_TEMPLATE,
    confirmOnSend: true, autoOffline: true, pollEnabled: true, xianyuSyncSeconds: 180,
    ...config,
  }

  const log = (msg) => {
    try {
      if (ctx.logger?.info) ctx.logger.info(`card-voucher: ${msg}`)
      else console.log(`card-voucher: ${msg}`)
    } catch { /* 日志失败不影响功能 */ }
  }

  const store = createVoucherStore(cfg.dataFile || defaultDataFile())

  // 分段加价模板初始化：首次启动写入默认 6 段（472–477），之后以库里为准。
  try {
    store.seedMarkupTiers()
    if (!store.getSetting('markupMode', '')) store.setSetting('markupMode', DEFAULT_MARKUP_MODE)
  } catch (err) { log(`加价模板初始化失败：${err?.message || err}`) }

  // 装插件即装技能：把 builtin-skills 同步到 ~/.dsh/skills/，让面板 AI 助手、DSH 会话与其他 Agent 都能发现。
  ctx.effect(() => {
    try {
      const result = installBuiltinSkills({
        builtinDir: fileURLToPath(new URL('./builtin-skills', import.meta.url)),
        targetDir: join(homedir(), '.dsh', 'skills'),
        version: String(pluginVersion), log,
      })
      store.setSetting('skills.installed', JSON.stringify({ at: new Date().toISOString(), version: String(pluginVersion), ...result }))
    } catch (err) { log(`内置技能安装失败：${err?.message || err}`) }
  }, 'card-voucher.skills-install')

  // 设置优先级：库 > 配置默认值
  const setting = (key, fallback) => store.getSetting(key, fallback)
  const settings = () => ({
    appId: setting('appId', cfg.appId || ''),
    appSecret: setting('appSecret', cfg.appSecret || ''),
    apiBase: setting('apiBase', cfg.apiBase || DEFAULT_API_BASE),
    markupMode: setting('markupMode', cfg.markupMode ?? DEFAULT_MARKUP_MODE) || DEFAULT_MARKUP_MODE,
    markupTiers: store.listMarkupTiers(),
    markupRate: Number(setting('markupRate', cfg.markupRate ?? DEFAULT_MARKUP_RATE)) || 0,
    markupFixed: Number(setting('markupFixed', cfg.markupFixed ?? DEFAULT_MARKUP_FIXED)) || 0,
    template: setting('template', cfg.template || DEFAULT_TEMPLATE),
    pollSeconds: Number(setting('pollSeconds', cfg.pollSeconds ?? DEFAULT_POLL_SECONDS)) || 60,
    maxOrdersPerTick: Number(setting('maxOrdersPerTick', cfg.maxOrdersPerTick ?? DEFAULT_MAX_ORDERS_PER_TICK)) || 10,
    syncSeconds: Number(setting('syncSeconds', cfg.syncSeconds ?? 0)) || 0,
    autoPriceSync: setting('autoPriceSync', cfg.autoPriceSync ?? DEFAULT_AUTO_PRICE_SYNC ? '1' : '0') === '1',
    autoPriceMinDiff: Number(setting('autoPriceMinDiff', cfg.autoPriceMinDiff ?? DEFAULT_PRICE_MIN_DIFF)) || 0,
    // 定价策略：拿货价变动阈值（%）、最低利润（元）、最低毛利率（%）
    costChangeMinPct: Number(setting('costChangeMinPct', cfg.costChangeMinPct ?? DEFAULT_COST_CHANGE_MIN_PCT) ?? DEFAULT_COST_CHANGE_MIN_PCT),
    minProfit: Number(setting('minProfit', cfg.minProfit ?? DEFAULT_MIN_PROFIT)) || 0,
    minMarginPct: Number(setting('minMarginPct', cfg.minMarginPct ?? DEFAULT_MIN_MARGIN_PCT)) || 0,
    // 上游「调价信息」自动拉取间隔（秒，0=关）
    adjustSyncSeconds: Number(setting('adjustSyncSeconds', cfg.adjustSyncSeconds ?? DEFAULT_ADJUST_SYNC_SECONDS)) || 0,
    // 额外规范来源（每行一个 URL，可选；用于追加规则中心页面）
    complianceExtraUrls: setting('complianceExtraUrls', cfg.complianceExtraUrls || ''),
    autoOffline: setting('autoOffline', (cfg.autoOffline ?? true) ? '1' : '0') === '1',
    // 闲鱼 → 本地反向同步间隔（秒，0=关，默认 180，允许几分钟延迟）
    xianyuSyncSeconds: Math.max(0, Number(setting('xianyuSyncSeconds', cfg.xianyuSyncSeconds ?? 180)) || 0),
    // 状态一致性检测：间隔秒（0=关，默认 600）与桌面通知（面板通知中心始终记录）
    statusCheckSeconds: Math.max(0, Number(setting('statusCheckSeconds', cfg.statusCheckSeconds ?? DEFAULT_STATUS_CHECK_SECONDS)) || 0),
    notifyDesktop: setting('notifyDesktop', (cfg.notifyDesktop ?? DEFAULT_NOTIFY_DESKTOP) ? '1' : '0') === '1',
    // 下单后延迟发货（分钟，0=立即）与收到订单后的 IM 通知
    deliveryDelayMinutes: Math.max(0, Math.min(MAX_DELIVERY_DELAY_MINUTES,
      Math.round(Number(setting('deliveryDelayMinutes', cfg.deliveryDelayMinutes ?? DEFAULT_DELIVERY_DELAY_MINUTES)) || 0))),
    orderNotifyEnabled: setting('orderNotifyEnabled', (cfg.orderNotifyEnabled ?? DEFAULT_ORDER_NOTIFY_ENABLED) ? '1' : '0') === '1',
    orderNotifyTemplate: setting('orderNotifyTemplate', cfg.orderNotifyTemplate || DEFAULT_ORDER_NOTIFY_TEMPLATE) || DEFAULT_ORDER_NOTIFY_TEMPLATE,
  })

  // 首次启动把结构化基线规则写入 voucher_compliance_rules（让规范真正落在数据库里）
  try {
    if (store.complianceMeta().ruleCount === 0) store.saveComplianceRules(BASELINE_RULES)
  } catch (err) { log(`合规规则初始化失败：${err?.message || err}`) }
  const complianceRules = () => store.listComplianceRules()

  const getShop = () => {
    const s = settings()
    return createCardshop({ appId: s.appId, appSecret: s.appSecret, apiBase: s.apiBase })
  }

  const cli = createWorkerCli({ command: cfg.workerCommand })
  if (!workerAvailable()) {
    log('未找到 vyra-xianyu-delivery 的 worker.py，闲鱼侧操作（发布/发货）不可用；商品/设置功能仍可用。')
  }

  // 运行时配置视图：每次读取都从库里的最新设置取值（改加价率/模板后立即生效，无需重启）。
  const liveCfg = new Proxy({}, { get: (_t, key) => ({ ...cfg, ...settings() })[key] })

  const publisher = createPublisher({
    store, cli, shop: getShop, cfg: liveCfg,
    logger: log,
    complianceRules,
    downloadImage: async (url) => {
      // 站内图片（阿里 CDN）下载到本地临时文件，供 worker media-upload 使用。
      const { writeFileSync, mkdirSync } = await import('node:fs')
      const { join } = await import('node:path')
      const { tmpdir } = await import('node:os')
      const res = await fetch(url)
      if (!res.ok) throw new Error(`图片下载失败（${res.status}）：${url}`)
      const buf = Buffer.from(await res.arrayBuffer())
      const ext = (/\.[a-zA-Z0-9]+$/.exec(new URL(url).pathname) || ['.png'])[0]
      const dir = join(tmpdir(), 'card-voucher')
      mkdirSync(dir, { recursive: true })
      const file = join(dir, `card-${Date.now()}${ext}`)
      writeFileSync(file, buf)
      return file
    },
  })

  const fulfill = createFulfill({ store, cli, cfg: liveCfg, shop: getShop, logger: log, accountId: '' })

  // 当前闲鱼账号（worker status 的 unb）；失败了就当空，不阻塞。多账号时订单按它隔离。
  let accountCache = { at: 0, unb: '' }
  const currentAccount = async () => {
    if (Date.now() - accountCache.at < 60_000) return accountCache.unb
    try {
      const st = await cli.status()
      accountCache = { at: Date.now(), unb: String(st?.unb || '') }
      if (accountCache.unb) fulfill.setAccountId(accountCache.unb)
    } catch { /* 忽略 */ }
    return accountCache.unb
  }

  // 登录态 + 多账号：与闲鱼客服插件共用 ~/.goofish-cli 的 cookies/accounts。
  const applyAuth = (st) => {
    const acc = {
      unb: String(st?.unb || ''), valid: Boolean(st?.valid),
      state: String(st?.state || (st?.valid ? 'ok' : 'never')),
      tracknick: String(st?.tracknick || ''), error: String(st?.error || ''),
    }
    store.setSetting('lastAccount', JSON.stringify(acc))
    store.setSetting('lastAccountAt', new Date().toISOString())
    accountCache = { at: Date.now(), unb: acc.unb }
    if (acc.unb) fulfill.setAccountId(acc.unb)
  }
  const xianyuSession = createXianyuSession({ cfg, cli, log, onAuthChanged: applyAuth })
  const sync = createSync({ store, shop: getShop, publisher, cfg: liveCfg, logger: log })
  const statusMonitor = createStatusMonitor({ store, shop: getShop, cli, cfg: liveCfg, logger: log })
  const xianyuSync = createXianyuSync({ store, cli, logger: log })

  // ---- AI 助手（面板浮窗背后是一条真实 DSH 会话，与闲鱼猎手 / 闲鱼客服同一套做法）----
  function hostService(name) {
    try {
      if (ctx && typeof ctx.get === 'function') { const found = ctx.get(name); if (found) return found }
    } catch { /* 未声明服务可能抛错，继续试直接属性 */ }
    try { return ctx ? ctx[name] : undefined } catch { return undefined }
  }
  const liveSignal = () => new AbortController().signal
  let assistantRequestSeq = 0
  const nextAssistantRequestId = () => `card-voucher-${Date.now().toString(36)}-${(assistantRequestSeq += 1).toString(36)}`
  const readAssistantState = () => {
    let history = []
    try { history = JSON.parse(store.getSetting('assistantHistory', '[]') || '[]') } catch { history = [] }
    let context = null
    try { context = JSON.parse(store.getSetting('assistantContext', '') || 'null') } catch { context = null }
    return {
      sessionId: String(store.getSetting('assistantSessionId', '') || ''),
      history: Array.isArray(history) ? history.map(String).filter(Boolean) : [],
      context: context && typeof context === 'object' ? context : null,
    }
  }
  const saveAssistant = ({ sessionId, history, context } = {}) => {
    const cur = readAssistantState()
    if (sessionId !== undefined) store.setSetting('assistantSessionId', String(sessionId || ''))
    if (history !== undefined) store.setSetting('assistantHistory', JSON.stringify((history || []).slice(0, 100)))
    if (context !== undefined) store.setSetting('assistantContext', JSON.stringify(context || null))
    return readAssistantState()
  }
  const rememberAssistantSession = (sessionId) => {
    const id = String(sessionId || '').trim()
    if (!id) return
    const cur = readAssistantState()
    saveAssistant({ sessionId: id, history: [id, ...cur.history.filter((x) => x !== id)] })
  }
  const assistantSetupText = () => {
    const context = readAssistantState().context || {}
    const lines = [
      ASSISTANT_SETUP_SENTINEL,
      '这句话来自「卡券管理」插件的 AI 助手浮窗。',
      '',
      '请先读取已安装的技能 `card-voucher`（~/.dsh/skills/card-voucher/SKILL.md），并遵循其中的流程与安全边界。',
      '你可以使用 voucher_* 工具读取本地库（商品/草稿/绑定/订单/调价/规范/通知）、同步最新数据、生成草稿、做合规校验、改价预览、状态一致性检测等。',
      '原则：查询先读本地库；只有用户要求最新数据时才访问远程同步。写操作（发布、改价、退款、作废、申诉、真实下架）必须先征得用户确认，不能擅自执行。',
      '回答用中文，只引用工具返回的真实数据；没有数据就直说，不要编造。',
    ]
    const tabLabels = { goods: '选品', drafts: '草稿', listings: '已上架', orders: '订单', prices: '价格', settings: '设置' }
    if (context.tab) {
      lines.push('', `面板当前页签：${tabLabels[context.tab] || context.tab}${context.gid ? `；当前查看商品 Gid：${context.gid}` : ''}。`)
    }
    return lines.join('\n')
  }
  function sessionEntryOf(item) {
    const values = item && item.projections && item.projections.values && typeof item.projections.values === 'object' ? item.projections.values : {}
    const meta = values.sessionListMetadata && typeof values.sessionListMetadata === 'object' ? values.sessionListMetadata : {}
    const updated = Number(meta.lastPromptAt ?? item?.updatedAt)
    return {
      sessionId: String(item?.sessionId || ''),
      title: String(values.title ?? item?.title ?? '').trim(),
      updatedAt: Number.isFinite(updated) ? updated : 0,
      running: item?.running === true,
    }
  }
  async function assistantSessionsOnHost() {
    const controller = hostService('sessionController')
    if (!controller || typeof controller.list !== 'function') throw new Error('这个宿主没有把会话列表交给插件（sessionController.list 不在）')
    const listed = await controller.list({}, liveSignal())
    return (Array.isArray(listed?.items) ? listed.items : []).map(sessionEntryOf).filter((x) => x.sessionId)
  }

  const tools = createVoucherTools({ store, shop: getShop, cli, publisher, fulfill, sync, cfg: liveCfg, complianceRules, syncCompliance: syncComplianceDocs, buildCopyPrompt, statusMonitor })
  const disposers = tools.map((def) => ctx.tools.register(def))

  // 数据同步（导出/导入）：与闲鱼猎手一致的「导出 JSON → 另一台设备导入」方式。
  const dataSync = {
    collectExport: (opts = {}) => dataCollectExport({ ...opts, generator: `${name}@${pluginVersion}` }),
    previewImport: (opts = {}) => dataPreviewImport(opts),
    applyImport: (opts = {}) => dataApplyImport(opts),
  }

  // ---- 本地缓存的账户状态（status 只读本地，不访问远程；点「测试连接/刷新账户」才访问上游并写缓存）----
  const cachedStatus = () => {
    const bal = store.getSetting('lastBalance', '')
    const cachedAccount = (() => {
      const accRaw = store.getSetting('lastAccount', '')
      try { return accRaw ? JSON.parse(accRaw) : null } catch { return null }
    })()
    const account = cachedAccount && cachedAccount.unb ? {
      unb: String(cachedAccount.unb), valid: Boolean(cachedAccount.valid),
      state: String(cachedAccount.state || (cachedAccount.valid ? 'ok' : 'never')),
      tracknick: String(cachedAccount.tracknick || ''), error: String(cachedAccount.error || ''),
    } : null
    return {
      balance: bal === '' ? null : Number(bal),
      balanceAt: store.getSetting('lastBalanceAt', ''),
      account,
      auth: account || { unb: '', valid: false, state: 'never', tracknick: '', error: '' },
      accountAt: store.getSetting('lastAccountAt', ''),
      lastGoodsSyncAt: store.getSetting('lastGoodsSyncAt', ''),
      lastAutoSyncAt: store.getSetting('lastAutoSyncAt', ''),
    }
  }
  const refreshAccountCache = async ({ force = true } = {}) => {
    const out = { ...cachedStatus() }
    try {
      const acc = await getShop().account()
      const bal = Number(acc?.balance)
      if (!Number.isNaN(bal)) {
        store.setSetting('lastBalance', String(bal))
        store.setSetting('lastBalanceAt', new Date().toISOString())
        out.balance = bal
        out.balanceAt = store.getSetting('lastBalanceAt', '')
      }
    } catch (err) { out.balanceError = String(err?.message || err) }
    try {
      const auth = await xianyuSession.authSnapshot({ force })
      out.account = auth.unb ? { ...auth } : null
      out.auth = auth
      out.accountAt = store.getSetting('lastAccountAt', '')
    } catch (err) { out.accountError = String(err?.message || err) }
    return out
  }

  // 全量同步任务状态（存 settings，面板轮询 syncAllStatus 显示进度）
  const readSyncAll = () => {
    try { return JSON.parse(store.getSetting('syncAllState', '') || '{}') } catch { return {} }
  }
  const writeSyncAll = (state) => store.setSetting('syncAllState', JSON.stringify(state))
  // 插件重新加载/客户端重启后，内存里不可能还有旧的后台全量任务；清理遗留的 running=true，避免界面永久卡在“全量同步中”。
  {
    const stale = readSyncAll()
    if (stale.running) {
      writeSyncAll({ ...stale, running: false, finishedAt: new Date().toISOString(), error: '上次全量同步已中断（客户端重启）' })
    }
  }
  const startSyncAll = () => {
    const cur = readSyncAll()
    if (cur.running) return cur
    const state = { running: true, startedAt: new Date().toISOString(), finishedAt: '', phase: 'categories', page: 0, allPage: 0, saved: 0, allCount: 0, missingMarked: 0, detailsSynced: 0, detailsSkipped: 0, detailsFailed: 0, error: '', result: null }
    writeSyncAll(state)
    ;(async () => {
      try {
        const result = await sync.syncAllGoods({
          syncDetails: false, // 选品列表只同步快照；商品详情在生成草稿时按需拉取，避免数千条详情同步卡住
          onProgress: (p) => { writeSyncAll({ ...readSyncAll(), ...p, running: true }) },
        })
        store.setSetting('lastGoodsSyncAt', new Date().toISOString())
        writeSyncAll({ ...state, ...result, running: false, finishedAt: new Date().toISOString(), result })
        store.addEvent({ kind: 'full_sync', message: `全量同步完成：${result.saved} 个商品（全站 ${result.allCount}），上游消失标记 ${result.missingMarked || 0} 个，分类 ${result.categories} 条` })
        // 全量列表同步只更新快照；结束后顺带检查已绑定商品的上游状态，禁售/下架则自动下架闲鱼并通知。
        try { await statusMonitor.check({ confirm: true }) } catch (err) { log(`全量同步后的状态检测失败：${String(err?.message || err)}`) }
      } catch (err) {
        const msg = String(err?.message || err)
        writeSyncAll({ ...readSyncAll(), running: false, finishedAt: new Date().toISOString(), error: msg })
        store.addEvent({ kind: 'full_sync_failed', message: `全量同步失败：${msg}` })
      }
    })()
    return state
  }

  // 自动改价：按定价策略（拿货价变动阈值 + 售价最小价差 + 最低利润/毛利率）重算 enabled && on_sale 的绑定，
      // 只对策略判定 action==='apply' 的项改闲鱼价（不是每次上游调价都改）。
  let autoPriceRunning = false
  const autoApplyPrices = async (reason = 'auto') => {
    if (autoPriceRunning) return { skipped: true, reason: 'busy' }
    autoPriceRunning = true
    try {
      const preview = publisher.pricePreview()
      const list = preview.filter((p) => p.action === 'apply')
      const skipped = preview.length - list.length
      if (!list.length) return { applied: 0, failed: [], skipped }
      const res = await publisher.priceApply({ confirm: true, preview: list, reason })
      store.addEvent({ kind: 'auto_price_sync', message: `自动改价 ${res.applied} 个（按策略跳过 ${skipped} 个）${res.failed?.length ? `，失败 ${res.failed.length}` : ''}` })
      return { ...res, skipped }
    } catch (err) {
      store.addEvent({ kind: 'auto_price_failed', message: `自动改价失败：${String(err?.message || err)}` })
      return { applied: 0, failed: [], error: String(err?.message || err) }
    } finally {
      autoPriceRunning = false
    }
  }

  // 上游调价记录 + 本地对比（拿货价/绑定售价/定价策略判定）
  const adjustCompare = (rows) => {
    const s = settings()
    const byGid = new Map(store.listBindings().map((b) => [b.gid, b]))
    return (rows || []).map((r) => {
      const g = store.getGoods(r.gid)
      const b = byGid.get(r.gid)
      let ev = null
      if (b) {
        const oldCost = Number(b.applied_cost) > 0 ? Number(b.applied_cost) : (Number(b.cost_price) || 0)
        ev = evaluatePriceChange({ oldCost, newCost: r.new_price, oldSale: b.sale_price, settings: s })
      }
      return {
        ...r,
        local_name: g?.name || '',
        local_cost: g ? Number(g.stock_price) || 0 : null,
        local_state: g ? Number(g.state) : null,
        bound: b ? {
          itemId: b.xianyu_item_id, title: b.title, salePrice: b.sale_price,
          enabled: Boolean(b.enabled), onSale: Boolean(b.on_sale),
        } : null,
        eval: ev ? {
          action: b.enabled && b.on_sale ? ev.action : 'skip',
          reason: b.enabled && b.on_sale ? ev.reason : '绑定未启用或已下架',
          newSale: ev.newSale, saleDiff: ev.saleDiff, profit: ev.profit, deltaPct: ev.deltaPct,
        } : null,
      }
    })
  }

  // 解析设置里的额外规范来源（每行一个 URL，可写「标题|URL」）
  const extraRuleSources = () => {
    const raw = String(settings().complianceExtraUrls || '').trim()
    if (!raw) return []
    return raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line, i) => {
      const [a, b] = line.includes('|') ? line.split('|') : ['', line]
      return { key: `extra-${i + 1}`, title: String(a || `自定义规范来源 ${i + 1}`).trim(), url: String(b || a).trim() }
    }).filter((x) => /^https?:\/\//.test(x.url))
  }

  // ---- RPC（面板）----
  const WRITE_OPS = new Set(['publish', 'saveXianyuDraft', 'priceApply', 'offline', 'online', 'batchOnline', 'batchOffline', 'syncOffline', 'orderRefund', 'orderResend', 'syncPrices', 'bind', 'unbind', 'bindingUpdate', 'bindingSave', 'bindingDiscardDraft', 'dropDraft', 'updateDraft', 'saveImage', 'adjustPriceSync', 'complianceSync', 'statusCheck', 'markNotificationsRead', 'xianyuSwitchAccount', 'dataImport'])

  const dispatch = async (body) => {
    const op = String(body.op || '')
    const res = await dispatchInner(body)
    if (WRITE_OPS.has(op)) {
      try {
        const target = String(body.draftId ?? body.xianyuItemId ?? body.orderNo ?? '')
        store.addAudit({ action: op, target, detail: JSON.stringify(body).slice(0, 500) })
      } catch { /* 审计失败不影响主流程 */ }
    }
    return res
  }

  const dispatchInner = async (body) => {
    const s = settings()
    switch (String(body.op || '')) {
      case 'status':
        // 只读本地缓存，不访问卡易信/worker（刷新账户走 testAccount / refreshAccount）
        return {
          ...cachedStatus(),
          lastAdjustSyncAt: store.getSetting('lastAdjustSyncAt', ''),
          lastStatusCheckAt: store.getSetting('lastStatusCheckAt', ''),
          lastStatusResult: store.getSetting('lastStatusResult', ''),
          notificationsUnread: store.unreadNotificationCount(),
          adjustPriceCount: store.lastUpstreamPriceAt(),
          compliance: store.complianceMeta(),
          recommended: RECOMMENDED_POLICY,
          settings: { ...s, appSecret: s.appSecret ? '****' : '' },
          version: pluginVersion,
          workerAvailable: workerAvailable(),
          syncAll: readSyncAll(),
          skillsInstalled: store.getSetting('skills.installed', ''),
        }
      case 'settings':
        return { ...s, appSecret: '' }
      case 'saveSettings': {
        const keys = ['appId', 'appSecret', 'apiBase', 'markupRate', 'markupFixed', 'template', 'pollSeconds', 'maxOrdersPerTick', 'syncSeconds', 'autoPriceMinDiff', 'costChangeMinPct', 'minProfit', 'minMarginPct', 'adjustSyncSeconds', 'xianyuSyncSeconds']
        for (const k of keys) {
          if (body[k] !== undefined && body[k] !== '') store.setSetting(k, String(body[k]))
        }
        if (body.markupMode !== undefined) store.setSetting('markupMode', body.markupMode === 'flat' ? 'flat' : 'tiered')
        if (Array.isArray(body.markupTiers)) store.saveMarkupTiers(body.markupTiers)
        // 数值合法性：阈值/利润不为负；同步间隔 0=关，否则至少 60 秒
        const setNum = (k, min = 0) => {
          if (body[k] === undefined || body[k] === '') return
          const n = Number(body[k])
          if (!Number.isFinite(n)) throw new Error(`${k} 必须是数字`)
          store.setSetting(k, String(Math.max(min, n)))
        }
        for (const k of ['markupRate', 'markupFixed', 'autoPriceMinDiff', 'costChangeMinPct', 'minProfit', 'minMarginPct']) setNum(k, 0)
        for (const k of ['pollSeconds', 'maxOrdersPerTick']) setNum(k, 1)
        if (body.deliveryDelayMinutes !== undefined && body.deliveryDelayMinutes !== '') {
          const n = Number(body.deliveryDelayMinutes)
          if (!Number.isFinite(n)) throw new Error('deliveryDelayMinutes 必须是数字')
          store.setSetting('deliveryDelayMinutes', String(Math.max(0, Math.min(MAX_DELIVERY_DELAY_MINUTES, Math.round(n)))))
        }
        if (body.orderNotifyEnabled !== undefined) store.setSetting('orderNotifyEnabled', body.orderNotifyEnabled ? '1' : '0')
        if (body.orderNotifyTemplate !== undefined) store.setSetting('orderNotifyTemplate', String(body.orderNotifyTemplate || ''))
        for (const k of ['syncSeconds', 'adjustSyncSeconds', 'xianyuSyncSeconds']) {
          if (body[k] === undefined || body[k] === '') continue
          const n = Number(body[k]) || 0
          store.setSetting(k, String(n <= 0 ? 0 : Math.max(60, n)))
        }
        if (body.autoOffline !== undefined) store.setSetting('autoOffline', body.autoOffline ? '1' : '0')
        if (body.notifyDesktop !== undefined) store.setSetting('notifyDesktop', body.notifyDesktop ? '1' : '0')
        if (body.statusCheckSeconds !== undefined && body.statusCheckSeconds !== '') {
          const n = Number(body.statusCheckSeconds) || 0
          store.setSetting('statusCheckSeconds', String(n <= 0 ? 0 : Math.max(60, n)))
        }
        if (body.autoPriceSync !== undefined) store.setSetting('autoPriceSync', body.autoPriceSync ? '1' : '0')
        if (body.complianceExtraUrls !== undefined) store.setSetting('complianceExtraUrls', String(body.complianceExtraUrls || ''))
        return { ok: true, markupTiers: store.listMarkupTiers() }
      }
      case 'testAccount':
      case 'refreshAccount':
        return refreshAccountCache({ force: body.force !== false })
      case 'xianyuAuth': {
        const auth = await xianyuSession.authSnapshot({ force: body.force === true })
        const accounts = await xianyuSession.listAccounts()
        return { auth, accounts, login: xianyuSession.loginStatus() }
      }
      case 'xianyuLoginStart':
        return xianyuSession.startLogin(Number(body.timeout) || 180)
      case 'xianyuLoginStatus':
        return xianyuSession.loginStatus()
      case 'xianyuLoginCancel':
        return xianyuSession.cancelLogin()
      case 'xianyuSwitchAccount':
        return xianyuSession.switchAccount(String(body.unb || ''))
      case 'goodsRefresh': {
        const r = await sync.refreshGoods({
          page: Number(body.page) || 1, keyword: String(body.keyword || ''),
          goodsType: String(body.goodsType || ''), skuType: String(body.skuType || ''),
          dirId: String(body.dirId || ''), source: 'manual', syncDetails: false,
        })
        store.setSetting('lastGoodsSyncAt', new Date().toISOString())
        return { fetched: r.saved, saved: r.saved, allCount: r.allCount, detailsSynced: r.detailsSynced || 0, detailsSkipped: r.detailsSkipped || 0, detailsFailed: r.detailsFailed || 0, detailErrors: r.detailErrors || [] }
      }
      case 'goodsSyncAll':
        return startSyncAll()
      case 'syncAllStatus':
        return readSyncAll()
      case 'refreshCategories': {
        const r = await sync.refreshCategories()
        return { count: r.count, top: r.top, second: r.second, tree: store.categoryTree() }
      }
      case 'categories':
        return store.categoryTree()
      case 'goodsList': {
        const s2 = settings()
        const res = store.queryGoods({
          q: String(body.q || ''), category: String(body.category || ''), dirId: String(body.dirId || ''),
          state: body.state ?? '', goodsType: body.goodsType ?? '', bind: String(body.bind || ''),
          priceMin: body.priceMin, priceMax: body.priceMax, costMin: body.costMin, costMax: body.costMax,
          salesMin: body.salesMin, sort: String(body.sort || ''),
          page: Number(body.page) || 1, pageSize: Number(body.pageSize) || DEFAULT_PAGE_SIZE, settings: s2,
        })
        return {
          ...res,
          items: res.items.map((g) => ({
            ...g,
            sale_price: suggestedPrice(g.stock_price, s2),
            profit: Number((suggestedPrice(g.stock_price, s2) - (Number(g.stock_price) || 0)).toFixed(2)),
          })),
        }
      }
      case 'goodsDetail': {
        const gid = String(body.gid || '')
        const g = store.getGoods(gid)
        if (!g) throw new Error(`站内商品不存在：${body.gid}`)
        let detail = null
        try { detail = g.detail_raw ? JSON.parse(g.detail_raw) : null } catch { detail = null }
        const s2 = settings()
        const salePrice = suggestedPrice(g.stock_price, s2)
        return {
          goods: g, detail,
          pricing: { salePrice, profit: Number((salePrice - (Number(g.stock_price) || 0)).toFixed(2)) },
          draft: store.latestDraftForGid(gid) || null,
          binding: store.getBindingByGid(gid) || null,
        }
      }
      case 'goodsDetailSync': {
        const gid = String(body.gid || '')
        let r
        try {
          r = await sync.refreshGoodsDetail(gid, { source: 'manual' })
        } catch (err) {
          if (!err?.goodsMissing && !isUpstreamMissingError(err)) throw err
          const goods = store.getGoods(gid) || store.markGoodsUnavailable(gid, String(err?.message || err), { source: 'manual-missing' })
          let statusResult = null
          try {
            const sr = await statusMonitor.check({ confirm: true, gids: [gid] })
            statusResult = { offlined: sr.offlined || [], notified: sr.notified || [], items: sr.items || [] }
          } catch (e2) { log(`上游缺失后的状态处理失败：${String(e2?.message || e2)}`) }
          const s2 = settings()
          const cost = Number(goods?.stock_price) || 0
          const salePrice = suggestedPrice(cost, s2)
          const stateText = GOODS_STATE_TEXT[Number(goods?.state)] || '禁售/已删除'
          return {
            goods, detail: null,
            pricing: { salePrice, profit: Number((salePrice - cost).toFixed(2)) },
            draft: store.latestDraftForGid(gid) || null,
            binding: store.getBindingByGid(gid) || null,
            statusResult, unavailable: true,
            message: `上游商品不存在或已禁售，本地状态已标记为「${stateText}」；已上架闲鱼商品会按状态策略自动下架/通知`,
          }
        }
        // 已绑定商品：详情同步后同步成本/利润，并按最新上游状态执行自动下架/通知。
        const goods = r.goods
        let statusResult = null
        for (const b of store.listBindings().filter((x) => String(x.gid) === gid)) {
          const cost = Number(goods.stock_price) || 0
          const patch = {}
          if (Math.abs(cost - (Number(b.cost_price) || 0)) > 0.0001) patch.costPrice = cost
          const profit = Number(((Number(b.sale_price) || 0) - cost).toFixed(2))
          if (Math.abs(profit - (Number(b.profit) || 0)) > 0.0001) patch.profit = profit
          if (goods.category && goods.category !== b.category) patch.category = goods.category
          if (Number(goods.sales_count || 0) !== Number(b.sales_count || 0)) patch.salesCount = Number(goods.sales_count) || 0
          if (Object.keys(patch).length) store.updateBinding(b.xianyu_item_id, patch)
        }
        try {
          const sr = await statusMonitor.check({ confirm: true, gids: [gid], preloaded: { [gid]: r.detail } })
          statusResult = { offlined: sr.offlined || [], notified: sr.notified || [], items: sr.items || [] }
        } catch (err) { log(`详情同步后的状态处理失败：${String(err?.message || err)}`) }
        const s2 = settings()
        const salePrice = suggestedPrice(goods.stock_price, s2)
        return {
          goods, detail: r.detail,
          pricing: { salePrice, profit: Number((salePrice - (Number(goods.stock_price) || 0)).toFixed(2)) },
          draft: store.latestDraftForGid(gid) || null,
          binding: store.getBindingByGid(gid) || null,
          statusResult,
        }
      }
      case 'xianyuItemsSync':
        return xianyuSync.syncItems({ source: 'manual' })
      case 'goodsCategories':
        return store.categories()
      case 'drafts':
        return store.queryDrafts({ status: String(body.status || ''), page: Number(body.page) || 1, pageSize: Number(body.pageSize) || DEFAULT_PAGE_SIZE })
      case 'createDraft': {
        const gid = String(body.gid || (body.gids || [])[0] || '')
        if (!gid) throw new Error('缺少 gid')
        let detailSynced = false
        let detailError = ''
        // 选品页不再同步详情；用户提交生成草稿时，只为这一条商品按需拉一次详情/库存。
        if (!store.draftForGid(gid) && !store.getBindingByGid(gid)) {
          try {
            await sync.refreshGoodsDetail(gid, { source: 'draft-create' })
            detailSynced = true
          } catch (err) {
            detailError = String(err?.message || err)
            store.addEvent({ kind: 'draft_detail_failed', gid, message: `生成草稿时同步商品详情失败：${detailError}` })
          }
        }
        return { ...publisher.createDraft(gid), detailSynced, detailError }
      }
      case 'createDrafts': {
        const gids = Array.isArray(body.gids) ? body.gids : []
        const out = []
        for (const rawGid of gids) {
          const gid = String(rawGid || '')
          if (!gid) continue
          let detailSynced = false
          let detailError = ''
          if (!store.draftForGid(gid) && !store.getBindingByGid(gid)) {
            try {
              await sync.refreshGoodsDetail(gid, { source: 'draft-create' })
              detailSynced = true
            } catch (err) {
              detailError = String(err?.message || err)
              store.addEvent({ kind: 'draft_detail_failed', gid, message: `生成草稿时同步商品详情失败：${detailError}` })
            }
          }
          out.push({ ...publisher.createDraft(gid), detailSynced, detailError })
        }
        return out
      }
      case 'publish':
        return publisher.publish(Number(body.draftId), { confirm: body.confirm === true })
      case 'saveXianyuDraft':
        return publisher.saveXianyuDraft(Number(body.draftId), { confirm: body.confirm === true })
      case 'dropDraft':
        store.deleteDraft(Number(body.draftId))
        return { ok: true }
      case 'updateDraft':
        return publisher.updateDraft(Number(body.draftId), body.patch || {})
      case 'bindings':
        return store.queryBindings({ page: Number(body.page) || 1, pageSize: Number(body.pageSize) || DEFAULT_PAGE_SIZE })
      case 'bindingGet':
        return store.getBinding(String(body.xianyuItemId || '')) || null
      case 'bindingDiscardDraft':
        return publisher.discardBindingDraft(String(body.xianyuItemId || ''))
      case 'bind': {
        // 与工具 voucher_bind 保持一致：默认值取站内商品，绑定前必须过合规校验（叠加数据库里的规范规则）。
        const g = store.getGoods(String(body.gid || ''))
        const title = String(body.title || (g ? g.name : ''))
        const compliance = checkCompliance({ title, desc: String(body.template || ''), images: [] }, { rules: complianceRules() })
        if (!compliance.ok) throw new Error(`合规校验未通过，不能绑定：${compliance.errors.join('；')}`)
        const s2 = settings()
        return store.upsertBinding({
          xianyuItemId: String(body.xianyuItemId || ''), gid: String(body.gid || ''),
          title, goodsName: String(body.goodsName || (g ? g.name : '')),
          costPrice: body.costPrice ?? (g ? g.stock_price : 0), salePrice: body.salePrice ?? (g ? suggestedPrice(g.stock_price, s2) : 0),
          category: String(body.category || (g ? g.category : '')), sku: String(body.sku || ''), template: String(body.template || ''),
        })
      }
      case 'unbind':
        store.deleteBinding(String(body.xianyuItemId || ''))
        return { ok: true }
      case 'bindingUpdate': {
        const patch = {}
        for (const k of ['title', 'gid', 'goodsName', 'costPrice', 'salePrice', 'profit', 'sku', 'template', 'enabled', 'onSale', 'salesCount']) {
          if (body.patch && body.patch[k] !== undefined) patch[k] = body.patch[k]
        }
        return store.updateBinding(String(body.xianyuItemId || ''), patch)
      }
      case 'bindingSave': {
        // 已上架商品编辑：
        // - body.saveDraft=true / body.patch + saveDraft：只保存本地编辑草稿（不改闲鱼）
        // - body.patch + saveDraft=false：保存并同步闲鱼（真实写操作，confirm=true；已下架拒绝）
        // - 兼容旧调用：body.salePrice + body.syncPrice（仅改价，走 saveBindingPrice）
        const itemId = String(body.xianyuItemId || '')
        const b = store.getBinding(itemId)
        if (!b) throw new Error(`未找到绑定：${itemId}`)
        if (body.patch && typeof body.patch === 'object') {
          if (body.saveDraft === true || body.sync === false) {
            return publisher.saveBindingDraft(itemId, body.patch)
          }
          return publisher.syncBindingEdit(itemId, body.patch, { confirm: body.confirm === true })
        }
        let out = { binding: b, changed: false, synced: false, message: '没有需要保存的修改' }
        if (body.salePrice !== undefined && body.salePrice !== null && body.salePrice !== '') {
          out = await publisher.saveBindingPrice(itemId, {
            salePrice: body.salePrice, syncPrice: body.syncPrice !== false, confirm: body.confirm === true,
          })
        }
        if (body.title !== undefined && String(body.title).trim() && String(body.title).trim() !== b.title) {
          store.updateBinding(itemId, { title: String(body.title).trim().slice(0, 60) })
          out.binding = store.getBinding(itemId)
        }
        return out
      }
      case 'offline':
        return publisher.offline(String(body.xianyuItemId || ''), { confirm: body.confirm === true, reason: String(body.reason || 'manual') })
      case 'online':
        return publisher.online(String(body.xianyuItemId || ''), { confirm: body.confirm === true, reason: String(body.reason || 'manual') })
      case 'batchOnline':
        return publisher.batchStatus('online', body.itemIds, { confirm: body.confirm === true })
      case 'batchOffline':
        return publisher.batchStatus('offline', body.itemIds, { confirm: body.confirm === true })
      case 'saveImage': {
        // 面板多图上传：接收 dataURL（data:image/...;base64,...），落盘到 ~/.dsh/card-voucher/uploads 并返回本地路径
        const dataUrl = String(body.dataUrl || '')
        const m = /^data:image\/(png|jpe?g|webp|gif|bmp);base64,(.+)$/i.exec(dataUrl)
        if (!m) throw new Error('仅支持 png/jpg/webp/gif/bmp 图片')
        const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64')
        if (!buf.length) throw new Error('图片数据为空')
        if (buf.length > 12 * 1024 * 1024) throw new Error('单张图片不能超过 12MB')
        const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : (m[1].toLowerCase() === 'jpg' ? 'jpg' : m[1].toLowerCase())
        const dir = join(homedir(), '.dsh', 'card-voucher', 'uploads')
        mkdirSync(dir, { recursive: true })
        const safeName = String(body.name || '').replace(/[^\w.-]+/g, '_').slice(-40)
        const file = join(dir, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${safeName ? '_' + safeName.replace(/\.[^.]+$/, '') : ''}.${ext}`)
        writeFileSync(file, buf)
        return { ok: true, path: file, size: buf.length, name: safeName || file.split(/[\\/]/).pop() }
      }
      case 'imagePreview': {
        // 本地图片 → dataURL（仅图片后缀、≤12MB），供面板预览已上传图片
        const p = String(body.path || '')
        if (!p || /^https?:\/\//i.test(p) || /^data:/i.test(p)) return { path: p, dataUrl: /^(https?:|data:)/i.test(p) ? p : '' }
        if (!existsSync(p)) throw new Error(`图片不存在：${p}`)
        const st = statSync(p)
        if (!st.isFile() || st.size > 12 * 1024 * 1024) throw new Error('图片文件无效或过大')
        const ext = (p.split('.').pop() || '').toLowerCase()
        const mime = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp' }[ext]
        if (!mime) throw new Error('不是受支持的图片文件')
        const b64 = readFileSync(p).toString('base64')
        return { path: p, dataUrl: `data:${mime};base64,${b64}` }
      }
      case 'orders':
        return store.queryOrders({ limit: Number(body.limit) || 5000, state: String(body.state || ''), page: Number(body.page) || 1, pageSize: Number(body.pageSize) || DEFAULT_PAGE_SIZE })
      case 'orderRetry': {
        const row = store.getOrder(String(body.orderNo || ''))
        if (!row) throw new Error('订单不存在')
        const detail = await cli.orderDetail(row.order_no).catch(() => null)
        const o = detail?.order || detail || {}
        return fulfill.processOrder({
          order_no: row.order_no, item_id: row.item_id || o.item_id || '', buyer_id: row.buyer_id || o.buyer_id || '',
          buyer_nick: row.buyer_nick || o.buyer_nick || '', quantity: row.quantity || 1, amount: row.amount || 0,
        })
      }
      case 'orderResend':
        return fulfill.resendText(String(body.orderNo || ''), { confirm: body.confirm === true })
      case 'pricePreview':
        return publisher.pricePreview()
      case 'priceApply':
        return publisher.priceApply({ confirm: body.confirm === true, threshold: body.threshold, reason: String(body.reason || 'manual'), force: body.force === true })
      case 'priceHistory':
        return store.queryPriceHistory({ page: Number(body.page) || 1, pageSize: Number(body.pageSize) || DEFAULT_PAGE_SIZE })
      case 'priceChanges':
        return store.queryGoodsPriceLog({ gid: String(body.gid || ''), page: Number(body.page) || 1, pageSize: Number(body.pageSize) || DEFAULT_PAGE_SIZE })
      case 'adjustPriceSync': {
        // 拉取卡易信「调价信息」页（/inside/getAdjustPrice）的最新上游调价流水 → 本地库，并对比本地绑定给出定价判定
        const r = await sync.refreshAdjustPrices({
          maxPages: Number(body.maxPages) || 10, full: body.full === true, everyPage: 20,
        })
        const at = new Date().toISOString()
        store.setSetting('lastAdjustSyncAt', at)
        let auto = null
        if (settings().autoPriceSync) auto = await autoApplyPrices('adjust')
        if (r.inserted > 0 || r.priceChanges > 0) {
          store.addEvent({ kind: 'adjust_sync', message: `上游调价拉取：${r.pages}/${r.allPage} 页，${r.fetched} 条（新增 ${r.inserted}），本地商品价更新 ${r.goodsUpdated}` })
        }
        return { ...r, lastAdjustSyncAt: at, auto }
      }
      case 'adjustPriceList': {
        const res = store.listUpstreamPriceChanges({ gid: String(body.gid || ''), page: Number(body.page) || 1, pageSize: Number(body.pageSize) || DEFAULT_PAGE_SIZE })
        return { ...res, items: adjustCompare(res.items), lastSyncAt: store.getSetting('lastAdjustSyncAt', '') }
      }
      case 'complianceRules': {
        return { rules: complianceRules(), docs: store.listComplianceDocs(), meta: store.complianceMeta() }
      }
      case 'complianceSync': {
        const extra = extraRuleSources()
        const r = await syncComplianceDocs({ store, extraSources: extra, logger: log })
        store.setSetting('lastComplianceSyncAt', new Date().toISOString())
        const okCount = (r.docs || []).filter((d) => d.ok).length
        store.addEvent({ kind: 'compliance_sync', message: `拉取闲鱼规范：文档 ${okCount}/${(r.docs || []).length} 成功，规则 ${r.rules} 条` })
        return r
      }
      case 'compliancePrompt': {
        const draft = body.draftId ? store.getDraft(Number(body.draftId)) : null
        const gid = String(body.gid || draft?.gid || '')
        const goods = gid ? store.getGoods(gid) : null
        const draftOverride = draft ? { ...draft, ...(body.title !== undefined ? { title: body.title } : {}), ...(body.desc !== undefined ? { desc: body.desc } : {}) } : (body.title || body.desc ? { title: body.title || '', desc: body.desc || '', price: body.price } : null)
        return buildCopyPrompt({ store, goods, draft: draftOverride })
      }
      case 'syncPrices': {
        const r = await sync.refreshPricesAndSales({ page: Number(body.page) || 1, keyword: String(body.keyword || '') })
        let auto = null
        if (settings().autoPriceSync) auto = await autoApplyPrices('auto')
        return { ...r, auto }
      }
      case 'syncOffline':
        return publisher.syncOffline({ confirm: body.confirm === true })
      case 'events':
        return store.queryEvents({ page: Number(body.page) || 1, pageSize: Number(body.pageSize) || DEFAULT_PAGE_SIZE, state: String(body.state || '') })
      case 'audit':
        return store.queryAudit({ page: Number(body.page) || 1, pageSize: Number(body.pageSize) || DEFAULT_PAGE_SIZE })
      case 'markEventRead':
        store.markEventRead(Number(body.id))
        return { ok: true }
      case 'markupTiers':
        return { mode: settings().markupMode, tiers: store.listMarkupTiers(), recommended: RECOMMENDED_POLICY }
      case 'statusCheck': {
        const r = await statusMonitor.check({
          confirm: body.confirm === true,
          autoOffline: body.autoOffline === undefined ? null : body.autoOffline === true,
        })
        if (r.confirm) {
          if (r.items.length || r.errors.length) store.addEvent({ kind: 'status_check', message: `状态一致性检测：问题 ${r.items.length}，自动下架 ${r.offlined.length}，通知 ${r.notified.length}，错误 ${r.errors.length}` })
        }
        return r
      }
      case 'notifications': {
        const res = store.queryNotifications({ state: String(body.state || ''), page: Number(body.page) || 1, pageSize: Number(body.pageSize) || DEFAULT_PAGE_SIZE })
        return { ...res, unread: store.unreadNotificationCount(), lastStatusCheckAt: store.getSetting('lastStatusCheckAt', '') }
      }
      case 'markNotificationsRead': {
        const changed = store.markAllNotificationsRead()
        return { ok: true, changed, unread: store.unreadNotificationCount() }
      }
      case 'assistantState':
        return { ok: true, ...readAssistantState(), title: ASSISTANT_TITLE }
      case 'assistantContext': {
        const context = body.context && typeof body.context === 'object' ? { tab: String(body.context.tab || ''), gid: String(body.context.gid || '') } : null
        saveAssistant({ context })
        return { ok: true, context }
      }
      case 'assistantSessions': {
        const cur = readAssistantState()
        try {
          const items = await assistantSessionsOnHost()
          const known = new Set(cur.history)
          const rows = items
            .filter((x) => x.title.startsWith('卡券管理 · AI 助手') || known.has(x.sessionId))
            .sort((a, b) => b.updatedAt - a.updatedAt)
            .slice(0, 50)
            .map((x) => ({ ...x, current: x.sessionId === cur.sessionId }))
          return { ok: true, current: cur.sessionId, items: rows }
        } catch (err) {
          return { ok: false, current: cur.sessionId, items: [], reason: String(err?.message || err) }
        }
      }
      case 'assistantUse': {
        const sessionId = String(body.sessionId || '').trim()
        if (!sessionId) throw new Error('缺少会话 id')
        const items = await assistantSessionsOnHost()
        const hit = items.find((x) => x.sessionId === sessionId)
        if (!hit) throw new Error('没有找到这条会话，可能已被删除')
        rememberAssistantSession(sessionId)
        return { ok: true, sessionId, title: hit.title }
      }
      case 'assistantSession': {
        const controller = hostService('sessionController')
        if (!controller || typeof controller.create !== 'function') throw new Error('这个宿主没有把会话服务交给插件（sessionController 不在），建不出 AI 会话')
        const workDir = join(homedir(), '.dsh', 'card-voucher')
        try { mkdirSync(workDir, { recursive: true }) } catch { /* 交宿主判断 */ }
        const created = await controller.create({ cwd: workDir }, liveSignal())
        const sessionId = created?.sessionId
        if (typeof sessionId !== 'string' || sessionId === '') throw new Error('宿主没有返回会话 id')
        let renamed = false
        try { if (typeof controller.rename === 'function') { await controller.rename({ sessionId, title: ASSISTANT_TITLE }, liveSignal()); renamed = true } } catch (err) { log(`AI 会话改名失败：${String(err?.message || err)}`) }
        let seeded = false
        try {
          const agents = hostService('agents')
          const agent = agents && typeof agents.get === 'function' ? agents.get(sessionId) : null
          if (agent && typeof agent.inject === 'function') {
            agent.inject({ id: `card-voucher-setup-${Date.now().toString(36)}`, role: 'user', content: [{ type: 'text', text: assistantSetupText() }], source: { kind: 'card-voucher-assistant-setup' } })
            seeded = true
          }
        } catch (err) { log(`AI 会话设置上下文注入失败，尝试退回 prompt：${String(err?.message || err)}`) }
        if (!seeded) {
          try {
            await controller.prompt({ requestId: nextAssistantRequestId(), sessionId, mode: 'queue', content: [{ type: 'text', text: assistantSetupText() }] }, liveSignal())
            seeded = true
          } catch (err) { log(`AI 会话开场消息发送失败：${String(err?.message || err)}`) }
        }
        rememberAssistantSession(sessionId)
        return { ok: true, sessionId, title: ASSISTANT_TITLE, renamed, seeded }
      }
      case 'assistantPrompt': {
        const controller = hostService('sessionController')
        if (!controller || typeof controller.prompt !== 'function') throw new Error('这个宿主没有把会话服务交给插件（sessionController 不在），发不了消息')
        const text = String(body.text || '').trim()
        if (!text) throw new Error('说点什么再发')
        const sessionId = String(body.sessionId || readAssistantState().sessionId || '').trim()
        if (!sessionId) throw new Error('还没有 AI 会话，请先新建会话')
        if (body.context && typeof body.context === 'object') saveAssistant({ context: { tab: String(body.context.tab || ''), gid: String(body.context.gid || '') } })
        await controller.prompt({ requestId: nextAssistantRequestId(), sessionId, mode: 'queue', content: [{ type: 'text', text }] }, liveSignal())
        return { ok: true, sessionId }
      }
      case 'summary':
        return { ...store.salesSummary({ gid: String(body.gid || '') }), ordersSummary: store.orderSummary() }
      case 'complianceCheck':
        return checkCompliance({ title: String(body.title || ''), desc: String(body.desc || ''), images: Array.isArray(body.images) ? body.images : [] }, { rules: complianceRules() })
      case 'deliveryPreview': {
        const draft = body.draftId ? store.getDraft(Number(body.draftId)) : null
        const binding = body.xianyuItemId ? store.getBinding(String(body.xianyuItemId)) : null
        const gid = String(body.gid || draft?.gid || binding?.gid || '')
        const goods = gid ? store.getGoods(gid) : null
        const detailText = String(body.goodsDetail ?? goods?.goods_desc ?? draft?.raw_detail ?? binding?.raw_detail ?? '').trim()
        const template = body.template !== undefined
          ? String(body.template ?? '')
          : String(draft?.delivery_template || binding?.template || settings().template || DEFAULT_DELIVERY_TEMPLATE)
        const cardNo = body.cardNo !== undefined ? String(body.cardNo) : 'TEST-CARD-NO'
        const cardPwd = body.cardPwd !== undefined ? String(body.cardPwd) : 'TEST-CARD-PWD'
        const text = formatCards([{ cardNo, cardPwd }], {
          template, orderNo: 'TEST-ORDER-0001', gid, goods: goods?.name || draft?.title || binding?.title || '',
          quantity: 1, amount: 0, buyer: '测试买家', useTips: detailText, goodsDetail: detailText,
        })
        return {
          text, template, goodsDetail: detailText,
          hasCardPlaceholder: /\{(card|card_no|card_pwd)\}/.test(template),
          hasDetailPlaceholder: /\{(goods_detail|detail|goods_desc)\}/.test(template),
          placeholders: [...new Set((template.match(/\{(\w+)\}/g) || []))],
        }
      }
      case 'tick':
        return fulfill.tick()
      case 'retryConfirm':
        return fulfill.retryPendingConfirm()
      case 'notifyTokenSet': {
        store.setSetting('notifyToken', String(body.token || ''))
        return { ok: true }
      }
      // ---- 数据同步：导出 / 导入（与闲鱼猎手一致的跨设备迁移方式）----
      case 'dataExport': {
        return dataSync.collectExport({
          store, includeSecrets: body.includeSecrets === true,
          tables: Array.isArray(body.tables) ? body.tables : null,
        })
      }
      case 'dataImportPreview':
        return dataSync.previewImport({ store, bundle: body.bundle })
      case 'dataImport': {
        const res = dataSync.applyImport({
          store, bundle: body.bundle, mode: body.mode === 'replace' ? 'replace' : 'merge',
          confirm: body.confirm === true, includeSecrets: body.includeSecrets === true,
          backupFile: join(homedir(), '.dsh', 'card-voucher', `data-backup-before-import-${Date.now()}.sqlite`),
        })
        if (res.confirmed && res.ok !== false) {
          try {
            store.addEvent({ kind: 'data_import', message: `导入同步数据（${res.mode}）：写入 ${res.written ?? 0} 行，跳过 ${res.skipped ?? 0} 行` })
          } catch { /* 事件写失败不影响导入 */ }
        }
        return res
      }
      default:
        throw new Error(`未知操作：${body.op}`)
    }
  }

  ctx.inject(['webServer'], (owner) => {
    owner.effect(
      () => owner.webServer.register({
        kind: 'exact',
        path: '/api/card-voucher/rpc',
        handler: async (req, res) => {
          let payload
          try {
            const body = await readJson(req)
            payload = { ok: true, data: await dispatch(body) }
          } catch (err) {
            payload = { ok: false, error: String(err?.message || err) }
            if (err?.code) payload.code = String(err.code)
            if (err?.retryAfter != null && Number.isFinite(Number(err.retryAfter))) payload.retryAfter = Number(err.retryAfter)
            if (Array.isArray(err?.links) && err.links.length) payload.links = err.links.slice(0, 5)
          }
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
          res.end(JSON.stringify(payload))
        },
      }, 'card-voucher.route'),
    )
  })

  // 订单回调（无公网地址时不会触发；预留）：POST /api/card-voucher/notify?token=
  ctx.inject(['webServer'], (owner) => {
    owner.effect(
      () => owner.webServer.register({
        kind: 'exact',
        path: '/api/card-voucher/notify',
        handler: async (req, res) => {
          try {
            const token = setting('notifyToken', cfg.notifyToken || '')
            if (token && !String(req.url || '').includes(`token=${token}`)) {
              res.writeHead(403); res.end('forbidden'); return
            }
            const body = await readJson(req)
            const orderNo = String(body.outerNumber || body.orderNumber || '')
            const secret = settings().appSecret
            let cards = []
            try {
              cards = decryptCards(body.cards, secret)
            } catch (err) {
              // 回调可能只带通知不带卡密；解不出就记事件，不当作成功。
              store.addEvent({ kind: 'notify', orderNo, message: `回调解析失败：${String(err?.message || err)}` })
              res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }); res.end('ok'); return
            }
            const row = store.getOrder(orderNo)
            if (row && cards.length && !row.cards_json) {
              store.updateOrder(orderNo, { cards_json: JSON.stringify(cards), cardshop_no: String(body.orderNumber || row.cardshop_no || ''), state: 'delivering' })
            }
            store.addEvent({ kind: 'notify', orderNo, message: `回调：订单 ${orderNo} 卡密 ${cards.length} 张` })
            res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }); res.end('ok')
          } catch (err) {
            res.writeHead(500); res.end(String(err?.message || err))
          }
        },
      }, 'card-voucher.notify'),
    )
  })

  // 上游「商品变更通知」回调：POST /api/card-voucher/goods-notify
  // 卡易信调价/改状态时主动推 {goodsId, money, status, ...}；验签后更新本地库并记「上游调价记录」。
  // （卡易信 API 3.0 没有查询历史调价的接口，只有这个推送 + 商品列表/详情里的当前价。）
  ctx.inject(['webServer'], (owner) => {
    owner.effect(
      () => owner.webServer.register({
        kind: 'exact',
        path: '/api/card-voucher/goods-notify',
        handler: async (req, res) => {
          try {
            const token = setting('notifyToken', cfg.notifyToken || '')
            if (token && !String(req.url || '').includes(`token=${token}`)) {
              res.writeHead(403); res.end('forbidden'); return
            }
            const raw = await readText(req)
            const h = req.headers || {}
            const sig = String(h['x-signature'] || '')
            const s = settings()
            if (sig) {
              const expect = sign({
                appId: String(h['x-app-id'] || s.appId), appSecret: s.appSecret,
                version: String(h['x-version'] || '3.0'), timestamp: String(h['x-timestamp'] || ''), bodyJson: raw,
              })
              if (expect.toLowerCase() !== sig.toLowerCase()) {
                res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }); res.end('invalid signature'); return
              }
            }
            let body
            try { body = JSON.parse(raw || '{}') } catch {
              res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' }); res.end('bad json'); return
            }
            const list = Array.isArray(body) ? body : (Array.isArray(body.list) ? body.list : [body])
            let changed = 0
            for (const it of list) {
              const r = store.patchGoodsFromNotify({
                goodsId: it.goodsId ?? it.Gid ?? it.gid,
                money: it.money ?? it.salesPrice ?? it.price,
                status: it.status ?? it.state, source: 'notify',
              })
              if (r?.changed) changed += 1
            }
            store.addEvent({ kind: 'goods_notify', message: `商品变更通知：${list.length} 条，价格/状态变动 ${changed} 条` })
            if (changed && settings().autoPriceSync) { autoApplyPrices('notify').catch(() => {}) }
            if (changed) {
              // 商品变更通知可能带状态变化：立刻对绑定商品跑一次状态一致性策略（下架/通知），不用等定时轮询。
              statusMonitor.check({ confirm: true }).catch((err) => log(`通知触发的状态检测失败：${String(err?.message || err)}`))
            }
            res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }); res.end('ok')
          } catch (err) {
            res.writeHead(500); res.end(String(err?.message || err))
          }
        },
      }, 'card-voucher.goods-notify'),
    )
  })

  // 轮询待发货（默认开启，可在设置关）。限流：连续失败后指数退避，避免打爆上游。
  ctx.effect(() => {
    let timer = null
    let stopped = false
    let failStreak = 0
    let firstRun = true
    const arm = () => {
      const base = Math.max(10, Number(settings().pollSeconds) || 60)
      // 正常轮询：在 1–3 倍基础间隔之间随机（默认 60–180 秒），避免固定节奏触发闲鱼风控。
      const randomDelay = () => base + Math.floor(Math.random() * (base * 2))
      const backoff = failStreak > 0 ? Math.min(base * Math.pow(2, Math.min(failStreak, 4)), 15 * 60) : randomDelay()
      // 冷启动后先跑一次（3s），避免刚重启/刚下单要等满一个轮询周期才拉订单。
      const delaySec = firstRun ? 3 : backoff
      firstRun = false
      timer = setTimeout(async () => {
        if (stopped) return
        try {
          if (workerAvailable()) {
            // 先补确认上次已发卡密但确认失败的订单（每轮只试一次），再拉新的待发货订单。
            await fulfill.retryPendingConfirm().catch((err) => log(`retry confirm failed: ${err?.message || err}`))
            await fulfill.tick()
          } else {
            await fulfill.retryPendingConfirm()
          }
          failStreak = 0
        } catch (err) {
          failStreak += 1
          log(`tick failed (${failStreak}): ${err?.message || err}`)
        }
        if (!stopped) arm()
      }, delaySec * 1000)
    }
    if (cfg.pollEnabled !== false) arm()
    return () => { stopped = true; if (timer) clearTimeout(timer) }
  }, 'card-voucher.poll')

  // 定时同步（可选，默认关闭；改设置热生效）：每 syncSeconds 秒（最小 60）
  //   1) 刷新已绑定商品的拿货价/状态（读远程商品详情）并重算本地利润
  //   2) 若 autoPriceSync 打开：按加价规则算改价预览，自动改闲鱼价（真实写操作）
  ctx.effect(() => {
    let stopped = false
    let lastRun = 0
    let running = false
    const timer = setInterval(async () => {
      if (stopped || running) return
      const s = settings()
      const raw = Number(s.syncSeconds) || 0
      if (raw <= 0) return
      const sec = Math.max(60, raw)
      if (lastRun && Date.now() - lastRun < sec * 1000) return
      running = true
      lastRun = Date.now()
      try {
        const r = await sync.refreshPricesAndSales({ page: 1 })
        store.setSetting('lastAutoSyncAt', new Date().toISOString())
        log(`定时同步：绑定更新 ${r.bindingsUpdated}，刷新详情 ${r.detailsFetched}，上游调价 ${r.priceChanges} 条`)
        if (s.autoPriceSync) await autoApplyPrices('auto')
      } catch (err) {
        log(`定时同步失败：${err?.message || err}`)
        store.addEvent({ kind: 'sync_failed', message: `定时同步失败：${String(err?.message || err)}` })
      } finally {
        running = false
      }
    }, 10000)
    return () => { stopped = true; clearInterval(timer) }
  }, 'card-voucher.sync')

  // 上游「调价信息」定时拉取（可选，默认关闭；改设置热生效）：每 adjustSyncSeconds 秒（最小 60）
  //   调用 /inside/getAdjustPrice 拉最新调价流水 → 本地库；若有自动改价开关，按定价策略判定后才改闲鱼价。
  ctx.effect(() => {
    let stopped = false
    let lastRun = 0
    let running = false
    const timer = setInterval(async () => {
      if (stopped || running) return
      const raw = Number(settings().adjustSyncSeconds) || 0
      if (raw <= 0) return
      const sec = Math.max(60, raw)
      if (lastRun && Date.now() - lastRun < sec * 1000) return
      running = true
      lastRun = Date.now()
      try {
        const r = await sync.refreshAdjustPrices({ maxPages: 5, everyPage: 20 })
        store.setSetting('lastAdjustSyncAt', new Date().toISOString())
        log(`上游调价拉取：${r.pages}/${r.allPage} 页，新增 ${r.inserted}，更新本地商品 ${r.goodsUpdated}`)
        if (r.inserted > 0) store.addEvent({ kind: 'adjust_sync', message: `定时拉取上游调价：新增 ${r.inserted} 条，更新本地商品 ${r.goodsUpdated} 个` })
        if (settings().autoPriceSync) await autoApplyPrices('adjust')
      } catch (err) {
        log(`上游调价拉取失败：${err?.message || err}`)
        store.addEvent({ kind: 'adjust_sync_failed', message: `上游调价拉取失败：${String(err?.message || err)}` })
      } finally {
        running = false
      }
    }, 10000)
    return () => { stopped = true; clearInterval(timer) }
  }, 'card-voucher.adjust-sync')

  ctx.effect(() => {
    let stopped = false
    let lastRun = 0
    let running = false
    const timer = setInterval(async () => {
      if (stopped || running) return
      const raw = Number(settings().statusCheckSeconds) || 0
      if (raw <= 0) return
      const sec = Math.max(60, raw)
      if (lastRun && Date.now() - lastRun < sec * 1000) return
      running = true
      lastRun = Date.now()
      try {
        const r = await statusMonitor.check({ confirm: true })
        if (r.items.length || r.errors.length) log(`状态一致性定时检测：问题 ${r.items.length}，自动下架 ${r.offlined.length}，通知 ${r.notified.length}，错误 ${r.errors.length}`)
      } catch (err) {
        log(`状态一致性检测失败：${err?.message || err}`)
        store.addEvent({ kind: 'status_check_failed', message: `状态一致性检测失败：${String(err?.message || err)}` })
      } finally {
        running = false
      }
    }, 10000)
    return () => { stopped = true; clearInterval(timer) }
  }, 'card-voucher.status-check')

  // 闲鱼 → 本地反向同步（手机端改了标题/描述/价格/图片或手动上下架，几分钟内回写本地绑定）
  ctx.effect(() => {
    let stopped = false
    let running = false
    let nextAt = 0
    const timer = setInterval(async () => {
      if (stopped || running) return
      const base = Math.max(0, Number(settings().xianyuSyncSeconds) || 0)
      if (base <= 0) { nextAt = 0; return }
      const sec = Math.max(60, base)
      if (!nextAt) nextAt = Date.now() + (sec + Math.floor(Math.random() * 61)) * 1000
      if (Date.now() < nextAt) return
      running = true
      try {
        const r = await xianyuSync.syncItems({ source: 'auto' })
        if (r?.updated || r?.errors?.length) log(`闲鱼信息自动同步：检查 ${r.checked}，更新 ${r.updated}，下架 ${r.offlined}，在售 ${r.online}，错误 ${r.errors?.length || 0}`)
      } catch (err) {
        log(`闲鱼信息自动同步失败：${String(err?.message || err)}`)
      } finally {
        running = false
        nextAt = Date.now() + (sec + Math.floor(Math.random() * 61)) * 1000
      }
    }, 10000)
    return () => { stopped = true; clearInterval(timer) }
  }, 'card-voucher.xianyu-sync')

  ctx.on('dispose', () => {
    try { xianyuSession.dispose() } catch { /* 忽略 */ }
    for (const d of disposers) { try { d?.() } catch { /* 忽略 */ } }
    try { store.close() } catch { /* 忽略 */ }
  })

  log(`v${pluginVersion} 就绪：${tools.length} 个工具${workerAvailable() ? '' : '（闲鱼 worker 未找到）'}`)
}

