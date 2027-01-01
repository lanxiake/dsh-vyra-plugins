// 卡券管理：给 AI 用的工具集（前缀 voucher_）。
//
// 与闲鱼客服插件约定一致：execute 返回 { ok, data }，render 成 JSON 文本。
// 写操作（publish / priceApply / offline / refund / void）需显式 confirm=true。
function text(value) {
  return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
}
import { checkCompliance, syncComplianceDocs, buildCopyPrompt as buildCopyPromptBase } from './compliance.js'
import { collectExport, previewImport, applyImport } from './data-sync.js'
import { priceFor, suggestedPrice, evaluatePriceChange, pricingExplain } from './publisher.js'
import {
  RECOMMENDED_POLICY, DEFAULT_MARKUP_MODE, DEFAULT_STATUS_CHECK_SECONDS, DEFAULT_NOTIFY_DESKTOP,
  DEFAULT_DELIVERY_DELAY_MINUTES, MAX_DELIVERY_DELAY_MINUTES, DEFAULT_ORDER_NOTIFY_ENABLED, DEFAULT_ORDER_NOTIFY_TEMPLATE,
} from '../shared/constants.js'

function definition({ name, description, parameters, run }) {
  return {
    name,
    description,
    parameters,
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, data: {} }, required: ['ok'] },
      render: (_args, value) => text(value),
    },
    async execute(args) {
      try {
        return { ok: true, data: await run(args ?? {}) }
      } catch (err) {
        return { ok: false, data: { error: String(err?.message || err) } }
      }
    },
  }
}

export function createVoucherTools({ store, shop, cli, publisher, fulfill, sync, cfg, complianceRules = () => store.listComplianceRules(), syncCompliance = syncComplianceDocs, buildCopyPrompt = buildCopyPromptBase, extraSources = () => [], statusMonitor = null }) {
  // shop 可能是实例，也可能是工厂（index 传 getShop：每次按最新设置重建客户端）。
  const shopOf = () => (typeof shop === 'function' ? shop() : shop)
  const rulesOf = () => (typeof complianceRules === 'function' ? complianceRules() : (complianceRules || []))
  const check = (input) => checkCompliance(input, { rules: rulesOf() })
  const S = { type: 'string' }
  const N = { type: 'number' }
  const PG = { type: 'integer', description: '页码，从 1 开始；默认 1' }
  const PS = { type: 'integer', description: '每页条数，默认 20（面板可选 20/50/100）' }

  return [
    definition({
      name: 'voucher_settings_get',
      description: '读取卡券管理插件设置（商户 ID、加价规则、模板、轮询等）；密钥脱敏显示。',
      parameters: { type: 'object', properties: {} },
      async run() {
        const secret = store.getSetting('appSecret', cfg.appSecret || '')
        return {
          appId: store.getSetting('appId', cfg.appId || ''),
          appSecret: secret ? '****' : '',
          apiBase: store.getSetting('apiBase', cfg.apiBase || ''),
          markupMode: store.getSetting('markupMode', DEFAULT_MARKUP_MODE),
          markupTiers: store.listMarkupTiers(),
          markupRate: Number(store.getSetting('markupRate', cfg.markupRate ?? 20)) || 0,
          markupFixed: Number(store.getSetting('markupFixed', cfg.markupFixed ?? 0)) || 0,
          template: store.getSetting('template', cfg.template || ''),
          pollSeconds: Number(store.getSetting('pollSeconds', cfg.pollSeconds ?? 60)) || 60,
          maxOrdersPerTick: Number(store.getSetting('maxOrdersPerTick', cfg.maxOrdersPerTick ?? 10)) || 10,
          syncSeconds: Number(store.getSetting('syncSeconds', cfg.syncSeconds ?? 0)) || 0,
          adjustSyncSeconds: Number(store.getSetting('adjustSyncSeconds', cfg.adjustSyncSeconds ?? 0)) || 0,
          autoPriceSync: store.getSetting('autoPriceSync', cfg.autoPriceSync ? '1' : '0') === '1',
          autoPriceMinDiff: Number(store.getSetting('autoPriceMinDiff', cfg.autoPriceMinDiff ?? 0)) || 0,
          costChangeMinPct: Number(store.getSetting('costChangeMinPct', cfg.costChangeMinPct ?? 1)),
          minProfit: Number(store.getSetting('minProfit', cfg.minProfit ?? 0)) || 0,
          minMarginPct: Number(store.getSetting('minMarginPct', cfg.minMarginPct ?? 0)) || 0,
          complianceExtraUrls: store.getSetting('complianceExtraUrls', cfg.complianceExtraUrls || ''),
          autoOffline: store.getSetting('autoOffline', cfg.autoOffline ? '1' : '0') === '1',
          statusCheckSeconds: Number(store.getSetting('statusCheckSeconds', cfg.statusCheckSeconds ?? DEFAULT_STATUS_CHECK_SECONDS)) || 0,
          notifyDesktop: store.getSetting('notifyDesktop', (cfg.notifyDesktop ?? DEFAULT_NOTIFY_DESKTOP) ? '1' : '0') === '1',
          deliveryDelayMinutes: Number(store.getSetting('deliveryDelayMinutes', cfg.deliveryDelayMinutes ?? DEFAULT_DELIVERY_DELAY_MINUTES)) || 0,
          orderNotifyEnabled: store.getSetting('orderNotifyEnabled', (cfg.orderNotifyEnabled ?? DEFAULT_ORDER_NOTIFY_ENABLED) ? '1' : '0') === '1',
          orderNotifyTemplate: store.getSetting('orderNotifyTemplate', cfg.orderNotifyTemplate || DEFAULT_ORDER_NOTIFY_TEMPLATE) || DEFAULT_ORDER_NOTIFY_TEMPLATE,
          lastAdjustSyncAt: store.getSetting('lastAdjustSyncAt', ''),
          lastStatusCheckAt: store.getSetting('lastStatusCheckAt', ''),
          lastStatusResult: store.getSetting('lastStatusResult', ''),
          notificationsUnread: store.unreadNotificationCount(),
          recommended: RECOMMENDED_POLICY,
          compliance: store.complianceMeta(),
        }
      },
    }),

    definition({
      name: 'voucher_settings_set',
      description: '修改卡券管理设置。只传要改的字段。markupMode=tiered（按成本分段模板）/flat（统一加价率）；markupTiers=分段模板数组 [{templateId,name,rate,minCost,maxCost}]；syncSeconds=定时同步间隔秒（0 关）；adjustSyncSeconds=上游调价信息拉取间隔秒（0 关，最小 60）；autoPriceSync=是否按定价策略自动改闲鱼价；costChangeMinPct=拿货价变动阈值(%)；minProfit=最低单件利润(元)；minMarginPct=最低毛利率(%)；autoPriceMinDiff=售价最小变动价差(元)；statusCheckSeconds=状态一致性检测间隔秒（0 关，最小 60）；autoOffline=上游异常是否自动下架闲鱼；notifyDesktop=状态异常桌面通知；deliveryDelayMinutes=下单后延迟发货分钟（0=立即，最大 10080）；orderNotifyEnabled=收到订单后是否通过闲鱼 IM 通知买家；orderNotifyTemplate=通知模板（占位符 {order_no}/{goods_name}/{buyer}/{quantity}/{amount}/{delay_minutes}/{delay_text}）。',
      parameters: {
        type: 'object',
        properties: {
          appId: S, appSecret: S, apiBase: S, markupRate: N, markupFixed: N,
          markupMode: { type: 'string', enum: ['tiered', 'flat'] },
          markupTiers: { type: 'array', items: { type: 'object' } },
          template: S, pollSeconds: N, maxOrdersPerTick: N, syncSeconds: N, adjustSyncSeconds: N,
          autoPriceSync: { type: 'boolean' }, autoPriceMinDiff: N,
          costChangeMinPct: N, minProfit: N, minMarginPct: N, complianceExtraUrls: S,
          autoOffline: { type: 'boolean' },
          statusCheckSeconds: N, notifyDesktop: { type: 'boolean' },
          deliveryDelayMinutes: N,
          orderNotifyEnabled: { type: 'boolean' },
          orderNotifyTemplate: S,
        },
      },
      async run(args) {
        const keys = ['appId', 'appSecret', 'apiBase', 'markupRate', 'markupFixed', 'template', 'pollSeconds', 'maxOrdersPerTick', 'syncSeconds', 'autoPriceMinDiff', 'costChangeMinPct', 'minProfit', 'minMarginPct', 'adjustSyncSeconds']
        for (const k of keys) {
          if (args[k] !== undefined) store.setSetting(k, String(args[k]))
        }
        if (args.markupMode !== undefined) store.setSetting('markupMode', args.markupMode === 'flat' ? 'flat' : 'tiered')
        if (Array.isArray(args.markupTiers)) store.saveMarkupTiers(args.markupTiers)
        if (args.complianceExtraUrls !== undefined) store.setSetting('complianceExtraUrls', String(args.complianceExtraUrls || ''))
        if (args.autoOffline !== undefined) store.setSetting('autoOffline', args.autoOffline ? '1' : '0')
        if (args.autoPriceSync !== undefined) store.setSetting('autoPriceSync', args.autoPriceSync ? '1' : '0')
        if (args.notifyDesktop !== undefined) store.setSetting('notifyDesktop', args.notifyDesktop ? '1' : '0')
        if (args.deliveryDelayMinutes !== undefined) {
          const n = Number(args.deliveryDelayMinutes) || 0
          store.setSetting('deliveryDelayMinutes', String(Math.max(0, Math.min(MAX_DELIVERY_DELAY_MINUTES, Math.round(n)))))
        }
        if (args.orderNotifyEnabled !== undefined) store.setSetting('orderNotifyEnabled', args.orderNotifyEnabled ? '1' : '0')
        if (args.orderNotifyTemplate !== undefined) store.setSetting('orderNotifyTemplate', String(args.orderNotifyTemplate || ''))
        if (args.statusCheckSeconds !== undefined) {
          const n = Number(args.statusCheckSeconds) || 0
          store.setSetting('statusCheckSeconds', String(n <= 0 ? 0 : Math.max(60, n)))
        }
        return { ok: true }
      },
    }),

    definition({
      name: 'voucher_account',
      description: '实时查询卡易信商户账户余额（会访问远程并刷新本地缓存）。',
      parameters: { type: 'object', properties: {} },
      async run() {
        const acc = await shopOf().account()
        const bal = Number(acc?.balance)
        if (!Number.isNaN(bal)) {
          store.setSetting('lastBalance', String(bal))
          store.setSetting('lastBalanceAt', new Date().toISOString())
        }
        return acc
      },
    }),

    definition({
      name: 'voucher_categories',
      description: '读取本地分类树（一级分类 → 二级分类）。数据来自卡易信商品分类接口，需先「刷新分类」或「全量同步」。',
      parameters: { type: 'object', properties: {} },
      async run() {
        return store.categoryTree()
      },
    }),

    definition({
      name: 'voucher_goods_refresh',
      description: '从卡券站（卡易信 API 3.0）拉取商品列表快照并落库（只拉指定页，带分类 ID 映射）。全量拉取用 voucher_goods_sync_all。',
      parameters: {
        type: 'object',
        properties: {
          page: { type: 'integer', description: '页码，默认 1' },
          keyword: S, goodsType: S, skuType: S, dirId: S,
          maxPages: { type: 'integer', description: '连续拉取页数，默认 1' },
        },
      },
      async run(args) {
        const r = await sync.refreshGoods({
          page: Number(args.page) || 1, keyword: String(args.keyword || ''),
          goodsType: String(args.goodsType || ''), skuType: String(args.skuType || ''),
          dirId: String(args.dirId || ''), maxPages: Number(args.maxPages) || 1, source: 'manual',
        })
        store.setSetting('lastGoodsSyncAt', new Date().toISOString())
        return { fetched: r.saved, saved: r.saved, allCount: r.allCount, allPage: r.allPage, page: r.page }
      },
    }),

    definition({
      name: 'voucher_goods_sync_all',
      description: '全量同步：刷新两级分类 + 逐页拉取卡易信全部商品（allPage 页 × 100 条）写入本地库，并记录上游调价。耗时约 10–60 秒，会真实访问远程接口。',
      parameters: { type: 'object', properties: {} },
      async run() {
        const before = store.lastGoodsPriceLogId()
        const r = await sync.syncAllGoods({})
        store.setSetting('lastGoodsSyncAt', new Date().toISOString())
        return { ...r, priceChanges: store.lastGoodsPriceLogId() - before }
      },
    }),

    definition({
      name: 'voucher_goods_detail_sync',
      description: '按需从卡易信拉取某个商品的完整详情（描述、买前须知、库存、面值、规格等）写入本地库。平时查询只读本地。',
      parameters: { type: 'object', properties: { gid: S }, required: ['gid'] },
      async run(args) {
        const gid = String(args.gid || '')
        if (!gid) throw new Error('缺少 gid')
        return sync.refreshGoodsDetail(gid, { source: 'manual' })
      },
    }),

    definition({
      name: 'voucher_price_changes',
      description: '查看上游（卡易信）拿货价/状态的变动记录（本地库 voucher_goods_price_log：同步/调价拉取/商品变更通知发现变化时写入）。支持分页（默认每页 20），可按 gid 过滤。',
      parameters: { type: 'object', properties: { gid: S, page: PG, pageSize: PS, limit: { type: 'integer', description: '兼容旧参数，等价于 pageSize' } } },
      async run(args) {
        return store.queryGoodsPriceLog({ gid: String(args.gid || ''), page: Number(args.page) || 1, pageSize: Number(args.pageSize || args.limit) || 20 })
      },
    }),

    definition({
      name: 'voucher_goods_list',
      description: '查询本地站内商品库（不访问远程），支持筛选：关键词、分类（dirId 可为一级或二级分类 ID，category 可为分类名）、在售状态、类型（1 卡券/3 直充）、上架状态（none/draft/bound/listed）、售价区间、拿货价区间、最低销量。支持分页与排序，返回 { items, total, page, pageSize, pages }；默认每页 20，可选 20/50/100。',
      parameters: {
        type: 'object',
        properties: {
          q: S, category: S, dirId: S, state: S, goodsType: S, bind: S,
          priceMin: N, priceMax: N, costMin: N, costMax: N, salesMin: N,
          sort: { type: 'string', description: '排序：空=按名称 / profit 利润高→低 / sales 销量高→低 / price 拿货价高→低' },
          page: PG, pageSize: PS, limit: { type: 'integer', description: '兼容旧参数，等价于 pageSize' },
        },
      },
      async run(args) {
        const res = store.queryGoods({
          q: String(args.q || ''), category: String(args.category || ''), dirId: String(args.dirId || ''),
          state: args.state ?? '', goodsType: args.goodsType ?? '', bind: String(args.bind || ''),
          priceMin: args.priceMin, priceMax: args.priceMax, costMin: args.costMin, costMax: args.costMax,
          salesMin: args.salesMin, sort: String(args.sort || ''),
          page: Number(args.page) || 1, pageSize: Number(args.pageSize || args.limit) || 20, settings: cfg,
        })
        return { ...res, items: res.items.map((g) => ({ ...g, sale_price: suggestedPrice(g.stock_price, cfg) })) }
      },
    }),

    definition({
      name: 'voucher_goods_detail',
      description: '查看某个站内商品的本地完整信息（含分类、销量、已同步的详情 JSON 与原始字段）。',
      parameters: { type: 'object', properties: { gid: S }, required: ['gid'] },
      async run(args) {
        const g = store.getGoods(String(args.gid))
        if (!g) throw new Error(`站内商品不存在：${args.gid}`)
        let detail = null
        try { detail = g.detail_raw ? JSON.parse(g.detail_raw) : null } catch { detail = null }
        return { ...g, detail, sale_price: suggestedPrice(g.stock_price, cfg) }
      },
    }),

    definition({
      name: 'voucher_draft_create',
      description: '为站内商品生成闲鱼上架草稿（不发布）。自动按加价规则算价，并做闲鱼社区规范合规校验；不合规的草稿会被标记 blocked。同一商品已有草稿/绑定则不重复生成。',
      parameters: { type: 'object', properties: { gid: S }, required: ['gid'] },
      async run(args) {
        return publisher.createDraft(String(args.gid))
      },
    }),

    definition({
      name: 'voucher_draft_list',
      description: '列出草稿（可选按状态过滤：draft/blocked/publishing/published/failed），支持分页（默认每页 20），返回 { items, total, page, pageSize, pages }。默认不包含已发布（published）草稿；传 status=published 才查看已归档发布记录。',
      parameters: { type: 'object', properties: { status: S, page: PG, pageSize: PS } },
      async run(args) {
        return store.queryDrafts({ status: String(args.status || ''), page: Number(args.page) || 1, pageSize: Number(args.pageSize) || 20 })
      },
    }),

    definition({
      name: 'voucher_draft_update',
      description: '编辑草稿里的闲鱼商品信息：标题 title、闲鱼商品内容 desc、售价 price、原价 originalPrice、库存 stock（单规格 1–999999）、运费 delivery（无需邮寄/包邮/按距离计费/一口价/运费模板）、运费 postPrice、图片 images（URL 数组）、规格 specs（[{name,values}]）与规格价格库存 skuRows（[{specs:{规格名:值},price,stock}]，与 specs 同时传以启用多规格）、发货模板 deliveryTemplate（卡密占位符 {card}/{card_no}/{card_pwd}，商品详情占位符 {goods_detail}）。原始商品详情只读，不在此修改。会重新做合规预检。',
      parameters: {
        type: 'object',
        properties: {
          draftId: N, title: S, desc: S, price: N, originalPrice: N, stock: N,
          delivery: S, postPrice: N, locationJson: S, deliveryTemplate: S,
          images: { type: 'array', items: S },
          specs: { type: 'array', items: { type: 'object', properties: { name: S, values: { type: 'array', items: S } } } },
          skuRows: { type: 'array', items: { type: 'object' } },
        },
        required: ['draftId'],
      },
      async run(args) {
        const { draftId, ...patch } = args
        return publisher.updateDraft(Number(draftId), patch)
      },
    }),

    definition({
      name: 'voucher_publish',
      description: '把草稿发布到闲鱼（真实写操作，会创建在售商品并自动绑定卡券站商品）。必须传 confirm=true。合规未通过会拒绝。',
      parameters: {
        type: 'object',
        properties: { draftId: N, confirm: { type: 'boolean', description: '必须为 true 才真正发布' } },
        required: ['draftId'],
      },
      async run(args) {
        return publisher.publish(Number(args.draftId), { confirm: args.confirm === true })
      },
    }),

    definition({
      name: 'voucher_draft_drop',
      description: '移除/放弃一个草稿记录（仅删本地草稿，不删除闲鱼已上架商品；已发布草稿可用它移出草稿列表）。',
      parameters: { type: 'object', properties: { draftId: N }, required: ['draftId'] },
      async run(args) {
        store.deleteDraft(Number(args.draftId))
        return { ok: true }
      },
    }),

    definition({
      name: 'voucher_compliance_check',
      description: '按闲鱼社区规范（内置规则 + 数据库中已同步的最新规范规则）预检一段文案（标题+正文）。返回 ok / errors（硬违规）/ warnings / hits（命中规则及出处）。AI 写完标题/文案后用它做二次验证。',
      parameters: { type: 'object', properties: { title: S, desc: S, images: { type: 'array', items: S } }, required: ['title'] },
      async run(args) {
        return check({ title: String(args.title || ''), desc: String(args.desc || ''), images: Array.isArray(args.images) ? args.images : [] })
      },
    }),

    definition({
      name: 'voucher_compliance_rules',
      description: '查看本地数据库里保存的闲鱼社区规范：结构化规则（category/title/content/level/keywords/source）与已拉取的规范文档列表（标题/版本/同步时间）。',
      parameters: { type: 'object', properties: {} },
      async run() {
        return { rules: rulesOf(), docs: store.listComplianceDocs(), meta: store.complianceMeta() }
      },
    }),

    definition({
      name: 'voucher_compliance_rules_sync',
      description: '拉取闲鱼最新官方协议/社区规范原文并保存到本地数据库（voucher_compliance_docs 文档 + voucher_compliance_rules 规则刷新），供合规校验和 AI 文案提示词使用。会访问远程。',
      parameters: { type: 'object', properties: {}, required: [] },
      async run() {
        const r = await syncCompliance({ store, extraSources: typeof extraSources === 'function' ? extraSources() : [] })
        store.setSetting('lastComplianceSyncAt', new Date().toISOString())
        return r
      },
    }),

    definition({
      name: 'voucher_compliance_prompt',
      description: '生成「AI 编写闲鱼商品标题/介绍」的提示词：自动注入数据库中保存的最新闲鱼社区规范（禁止事项、禁用词、发布要求、文档版本）与商品信息；AI 产出后须再调用 voucher_compliance_check 做二次验证。可传 draftId 或 gid（带当前标题/正文）。',
      parameters: { type: 'object', properties: { draftId: N, gid: S, title: S, desc: S, price: N } },
      async run(args) {
        const draft = args.draftId ? store.getDraft(Number(args.draftId)) : null
        const gid = String(args.gid || draft?.gid || '')
        const goods = gid ? store.getGoods(gid) : null
        const d = draft
          ? { ...draft, ...(args.title !== undefined ? { title: args.title } : {}), ...(args.desc !== undefined ? { desc: args.desc } : {}) }
          : (args.title || args.desc ? { title: args.title || '', desc: args.desc || '', price: args.price } : null)
        return buildCopyPrompt({ store, goods, draft: d })
      },
    }),

    definition({
      name: 'voucher_bind',
      description: '把闲鱼商品绑定到站内商品（Gid）。一个闲鱼商品只能绑一个。合规校验不过（含站外引流/绝对化等）会拒绝绑定。',
      parameters: {
        type: 'object',
        properties: {
          xianyuItemId: S, gid: S, title: S, goodsName: S,
          costPrice: N, salePrice: N, category: S, sku: S, template: S,
        },
        required: ['xianyuItemId', 'gid'],
      },
      async run(args) {
        const g = store.getGoods(String(args.gid))
        const title = String(args.title || (g ? g.name : ''))
        const compliance = check({ title, desc: String(args.template || ''), images: [] })
        if (!compliance.ok) {
          throw new Error(`合规校验未通过，不能绑定：${compliance.errors.join('；')}`)
        }
        return store.upsertBinding({
          xianyuItemId: String(args.xianyuItemId), gid: String(args.gid),
          title, goodsName: String(args.goodsName || (g ? g.name : '')),
          costPrice: args.costPrice ?? (g ? g.stock_price : 0), salePrice: args.salePrice ?? (g ? suggestedPrice(g.stock_price, cfg) : 0),
          category: String(args.category || (g ? g.category : '')), sku: String(args.sku || ''), template: String(args.template || ''),
        })
      },
    }),

    definition({
      name: 'voucher_bindings_list',
      description: '列出闲鱼商品↔站内商品绑定（含售价、拿货价、利润、销量、在售状态），支持分页（默认每页 20），返回 { items, total, page, pageSize, pages }。',
      parameters: { type: 'object', properties: { page: PG, pageSize: PS } },
      async run(args) {
        return store.queryBindings({ page: Number(args.page) || 1, pageSize: Number(args.pageSize) || 20 })
      },
    }),

    definition({
      name: 'voucher_unbind',
      description: '解除一个闲鱼商品的绑定。',
      parameters: { type: 'object', properties: { xianyuItemId: S }, required: ['xianyuItemId'] },
      async run(args) {
        store.deleteBinding(String(args.xianyuItemId))
        return { ok: true }
      },
    }),

    definition({
      name: 'voucher_orders_list',
      description: '列出订单（发货状态、卡密、利润、错误），支持分页（默认每页 20），返回 { items, total, page, pageSize, pages }。',
      parameters: { type: 'object', properties: { limit: { type: 'integer', description: '兼容旧参数，等价于 pageSize' }, state: S, page: PG, pageSize: PS } },
      async run(args) {
        return store.queryOrders({ limit: Number(args.limit) || 5000, state: String(args.state || ''), page: Number(args.page) || 1, pageSize: Number(args.pageSize || args.limit) || 20 })
      },
    }),

    definition({
      name: 'voucher_order_retry',
      description: '重试一笔失败/被拦截的订单（重新取卡密→发货→确认）。',
      parameters: { type: 'object', properties: { orderNo: S }, required: ['orderNo'] },
      async run(args) {
        const row = store.getOrder(String(args.orderNo))
        if (!row) throw new Error('订单不存在')
        const detail = await cli.orderDetail(row.order_no).catch(() => null)
        const o = detail?.order || detail || {}
        return fulfill.processOrder({
          order_no: row.order_no, item_id: row.item_id || o.item_id || '', buyer_id: row.buyer_id || o.buyer_id || '',
          buyer_nick: row.buyer_nick || o.buyer_nick || '', quantity: row.quantity || 1, amount: row.amount || 0,
        })
      },
    }),

    definition({
      name: 'voucher_order_refund',
      description: '向卡券站申请退款（真实写操作，需 confirm=true）。优先人工确认，卡密已发时慎用。',
      parameters: {
        type: 'object',
        properties: { orderNo: S, confirm: { type: 'boolean' } },
        required: ['orderNo'],
      },
      async run(args) {
        if (args.confirm !== true) return { needsConfirm: true, message: '退款是真实写操作，请传 confirm=true' }
        const row = store.getOrder(String(args.orderNo))
        if (!row) throw new Error('订单不存在')
        if (row.state === 'refunded') return { already: true, state: 'refunded' }
        const res = await shopOf().orderRefund({ orderNumber: row.cardshop_no || '', outerNumber: row.order_no })
        store.updateOrder(row.order_no, { state: 'refunded', error: '' })
        store.addEvent({ kind: 'refund', orderNo: row.order_no, gid: row.gid,
          message: `订单 ${row.order_no} 已申请退款` })
        return { res, state: 'refunded' }
      },
    }),

    definition({
      name: 'voucher_card_void',
      description: '向卡券站申请作废卡券（真实写操作，需 confirm=true）。cardId 来自订单卡密。',
      parameters: {
        type: 'object',
        properties: { orderNo: S, cardId: S, confirm: { type: 'boolean' } },
        required: ['orderNo', 'cardId'],
      },
      async run(args) {
        if (args.confirm !== true) return { needsConfirm: true, message: '作废是真实写操作，请传 confirm=true' }
        const row = store.getOrder(String(args.orderNo))
        if (!row) throw new Error('订单不存在')
        if (row.state === 'voided') return { already: true }
        const res = await shopOf().cardVoid(String(args.cardId))
        store.addEvent({ kind: 'card_void', orderNo: String(args.orderNo), gid: row.gid,
          message: `卡券 ${args.cardId} 已申请作废` })
        store.updateOrder(row.order_no, { error: '' })
        return { res }
      },
    }),

    definition({
      name: 'voucher_order_complaint',
      description: '向卡券站提交售后申诉（真实写操作，需 confirm=true）。topic 标题、content 内容；base64Image 可传图片数组。',
      parameters: {
        type: 'object',
        properties: {
          orderNo: S, topic: S, content: S,
          base64Image: { type: 'array', items: { type: 'string' } },
          confirm: { type: 'boolean' },
        },
        required: ['orderNo', 'topic', 'content'],
      },
      async run(args) {
        if (args.confirm !== true) return { needsConfirm: true, message: '申诉是真实写操作，请传 confirm=true' }
        const row = store.getOrder(String(args.orderNo))
        if (!row) throw new Error('订单不存在')
        const res = await shopOf().complaintCreate({
          orderNumber: row.cardshop_no || '', topic: String(args.topic),
          content: String(args.content), notifyUrl: String(cfg.notifyUrl || ''),
          base64Image: Array.isArray(args.base64Image) ? args.base64Image : [],
        })
        store.updateOrder(row.order_no, { error: '' })
        store.addEvent({ kind: 'complaint', orderNo: row.order_no, gid: row.gid,
          message: `订单 ${row.order_no} 已提交申诉：${args.topic}` })
        return { res }
      },
    }),

    definition({
      name: 'voucher_price_adjust_sync',
      description: '拉取卡易信「调价信息」页（/inside/getAdjustPrice）的最新上游调价记录并保存到本地库，同时更新本地商品快照的拿货价/状态。接口每页 20 条（按调价时间倒序）：默认最多拉 maxPages 页（默认 10 页=200 条），整页无新记录会提前结束；full=true 拉全部分页（约 90+ 页 / 1800+ 条）。会访问远程。',
      parameters: {
        type: 'object',
        properties: { maxPages: { type: 'integer', description: '最多拉取页数，默认 10（每页 20 条）' }, full: { type: 'boolean', description: 'true=拉全部分页' } },
      },
      async run(args) {
        const r = await sync.refreshAdjustPrices({ maxPages: Number(args.maxPages) || 10, full: args.full === true, everyPage: 20 })
        store.setSetting('lastAdjustSyncAt', new Date().toISOString())
        return { ...r, lastAdjustSyncAt: store.getSetting('lastAdjustSyncAt', '') }
      },
    }),

    definition({
      name: 'voucher_price_adjust_list',
      description: '查看本地保存的上游调价记录（支持分页，默认每页 20），每条附带与本地商品/绑定的对比：本地拿货价、绑定闲鱼售价、定价策略判定（apply=触发改价 / skip=跳过 + 原因）。',
      parameters: { type: 'object', properties: { gid: S, page: PG, pageSize: PS } },
      async run(args) {
        const res = store.listUpstreamPriceChanges({ gid: String(args.gid || ''), page: Number(args.page) || 1, pageSize: Number(args.pageSize) || 20 })
        const byGid = new Map(store.listBindings().map((b) => [b.gid, b]))
        const items = res.items.map((r) => {
          const g = store.getGoods(r.gid)
          const b = byGid.get(r.gid)
          let ev = null
          if (b) {
            const oldCost = Number(b.applied_cost) > 0 ? Number(b.applied_cost) : (Number(b.cost_price) || 0)
            ev = evaluatePriceChange({ oldCost, newCost: r.new_price, oldSale: b.sale_price, settings: cfg })
          }
          return {
            ...r, local_name: g?.name || '', local_cost: g ? Number(g.stock_price) || 0 : null,
            local_state: g ? Number(g.state) : null,
            bound: b ? { itemId: b.xianyu_item_id, title: b.title, salePrice: b.sale_price, enabled: Boolean(b.enabled), onSale: Boolean(b.on_sale) } : null,
            eval: ev ? { action: b.enabled && b.on_sale ? ev.action : 'skip', reason: b.enabled && b.on_sale ? ev.reason : '绑定未启用或已下架', newSale: ev.newSale, saleDiff: ev.saleDiff, profit: ev.profit } : null,
          }
        })
        return { ...res, items, lastSyncAt: store.getSetting('lastAdjustSyncAt', '') }
      },
    }),

    definition({
      name: 'voucher_price_preview',
      description: '改价预览（只算不写）：按定价策略（加价率+固定加价，并以最低利润/最低毛利率保底）重算绑定商品的建议售价，返回 action=apply/skip 与原因（拿货价变动未达阈值、售价差额未达最小价差等）。',
      parameters: { type: 'object', properties: {} },
      async run() {
        return publisher.pricePreview()
      },
    }),

    definition({
      name: 'voucher_price_apply',
      description: '应用改价（真实写操作，需 confirm=true）：默认只应用定价策略判定 action=apply 的项（跳过未达阈值的），force=true 可强制全部改价；写价格历史。',
      parameters: {
        type: 'object',
        properties: { confirm: { type: 'boolean' }, threshold: N, force: { type: 'boolean' } },
      },
      async run(args) {
        return publisher.priceApply({ confirm: args.confirm === true, threshold: args.threshold, force: args.force === true })
      },
    }),

    definition({
      name: 'voucher_sync_offline',
      description: '按站内状态自动下架失效的闲鱼商品（站内下架/无货）。需 confirm=true 才真下架。',
      parameters: { type: 'object', properties: { confirm: { type: 'boolean' } } },
      async run(args) {
        return publisher.syncOffline({ confirm: args.confirm === true })
      },
    }),

    definition({
      name: 'voucher_sync_prices_sales',
      description: '从卡券站刷新商品快照（价格/销量/分类），并重算绑定商品的利润/分类。不自动改闲鱼价格（改价用 voucher_price_apply）。',
      parameters: {
        type: 'object',
        properties: { page: { type: 'integer' }, keyword: S },
      },
      async run(args) {
        return sync.refreshPricesAndSales({ page: Number(args.page) || 1, keyword: String(args.keyword || '') })
      },
    }),

    definition({
      name: 'voucher_status_check',
      description: '商品状态一致性检测：逐个拉取已绑定商品的上游（卡易信）详情状态，对比本地与闲鱼绑定。confirm=false（默认）只预览：返回每个绑定商品的上游状态、是否变化、按当前策略将执行的 action（offline/notify/restored/none）；confirm=true 时写回本地状态，并按策略自动下架（autoOffline=true）或只发通知（autoOffline=false，写 upstream_down 事件）。上游详情拉取失败只记 errors，不误下架。会访问远程。',
      parameters: {
        type: 'object',
        properties: {
          confirm: { type: 'boolean', description: 'true=执行策略（可能真实下架闲鱼商品）；默认 false 仅预览' },
          autoOffline: { type: 'boolean', description: '覆盖设置里的 autoOffline（不传则按当前设置）' },
        },
      },
      async run(args) {
        if (!statusMonitor) throw new Error('状态检测器未装配')
        const r = await statusMonitor.check({ confirm: args.confirm === true, autoOffline: args.autoOffline === undefined ? null : args.autoOffline === true })
        if (r.confirm) {
          if (r.items.length || r.errors.length) store.addEvent({ kind: 'status_check', message: `状态一致性检测：问题 ${r.items.length}，自动下架 ${r.offlined.length}，通知 ${r.notified.length}，错误 ${r.errors.length}` })
        }
        return r
      },
    }),

    definition({
      name: 'voucher_notifications',
      description: '查看商品状态一致性通知（事件 kind 以 upstream_ 开头：upstream_offline 已自动下架 / upstream_down 需手动下架 / upstream_offline_failed 下架失败 / upstream_restored 上游恢复在售）。支持分页（默认 20）和 state 过滤（unread/read）。只读本地库。',
      parameters: {
        type: 'object',
        properties: { state: S, page: PG, pageSize: PS },
      },
      async run(args) {
        const res = store.queryNotifications({ state: String(args.state || ''), page: Number(args.page) || 1, pageSize: Number(args.pageSize) || 20 })
        return { ...res, unread: store.unreadNotificationCount() }
      },
    }),

    definition({
      name: 'voucher_listing_online',
      description: '把已下架的闲鱼绑定商品重新上架（真实写操作，需 confirm=true）。会先校验上游商品仍在售，再通过 worker item-online 提交，成功后本地 on_sale=1；失败会保留 on_sale=0 并写事件。',
      parameters: {
        type: 'object',
        properties: { xianyuItemId: S, confirm: { type: 'boolean', description: '必须 true 才真正上架' } },
        required: ['xianyuItemId'],
      },
      async run(args) {
        return publisher.online(String(args.xianyuItemId), { confirm: args.confirm === true })
      },
    }),

    definition({
      name: 'voucher_listing_offline',
      description: '下架一个闲鱼绑定商品（真实写操作，需 confirm=true）。成功后本地 on_sale=0。',
      parameters: {
        type: 'object',
        properties: { xianyuItemId: S, confirm: { type: 'boolean', description: '必须 true 才真正下架' } },
        required: ['xianyuItemId'],
      },
      async run(args) {
        return publisher.offline(String(args.xianyuItemId), { confirm: args.confirm === true })
      },
    }),

    definition({
      name: 'voucher_listings_batch_status',
      description: '批量上架/下架闲鱼绑定商品（真实写操作，需 confirm=true）。action=online|offline，itemIds 为闲鱼商品 ID 数组；逐个执行并返回 done/failed/skipped。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['online', 'offline'] },
          itemIds: { type: 'array', items: S },
          confirm: { type: 'boolean' },
        },
        required: ['action', 'itemIds'],
      },
      async run(args) {
        return publisher.batchStatus(String(args.action), args.itemIds, { confirm: args.confirm === true })
      },
    }),

    definition({
      name: 'voucher_listing_edit',
      description: '编辑已上架绑定的商品信息（与草稿编辑同字段：title/desc/price/originalPrice/stock/delivery/postPrice/images/specs/skuRows）。默认 saveDraft=true 仅保存本地编辑草稿不写闲鱼；saveDraft=false 且 confirm=true 时保存并同步闲鱼（支持标题/内容/售价/原价/图片；库存/运费/规格仅本地保存）。已下架商品不能同步，请先 voucher_listing_online。',
      parameters: {
        type: 'object',
        properties: {
          xianyuItemId: S, saveDraft: { type: 'boolean' }, confirm: { type: 'boolean' },
          title: S, desc: S, price: N, originalPrice: N, stock: N, delivery: S, postPrice: N,
          images: { type: 'array', items: S },
          specs: { type: 'array', items: { type: 'object' } },
          skuRows: { type: 'array', items: { type: 'object' } },
        },
        required: ['xianyuItemId'],
      },
      async run(args) {
        const { xianyuItemId, saveDraft, confirm, ...patch } = args
        if (saveDraft !== false) return publisher.saveBindingDraft(String(xianyuItemId), patch)
        return publisher.syncBindingEdit(String(xianyuItemId), patch, { confirm: confirm === true })
      },
    }),

    definition({
      name: 'voucher_profit_summary',
      description: '利润汇总：订单数、成交额、总利润；可按 gid 过滤。',
      parameters: { type: 'object', properties: { gid: S } },
      async run(args) {
        const gid = String(args.gid || '')
        return gid ? store.salesSummary({ gid }) : { ...store.salesSummary(), ordersSummary: store.orderSummary() }
      },
    }),

    definition({
      name: 'voucher_data_export',
      description: '导出卡券管理业务数据为同步 JSON（草稿、已上架绑定、订单、改价历史、上游调价、规范规则、销售统计、事件日志、加价模板与设置），用于在另一台设备的设置 → 数据同步里导入。默认不含商户密钥 appSecret、机器专属缓存与上游商品快照；includeSecrets=true 才带密钥。只读本地库。',
      parameters: {
        type: 'object',
        properties: {
          includeSecrets: { type: 'boolean', description: 'true 时把 appSecret 也导出（默认 false，建议不传）' },
          tables: { type: 'array', items: S, description: '只导出指定表（可选）；不传=全部业务表' },
        },
      },
      async run(args) {
        return collectExport({ store, includeSecrets: args.includeSecrets === true, tables: Array.isArray(args.tables) ? args.tables : null })
      },
    }),

    definition({
      name: 'voucher_data_import',
      description: '把另一台设备导出的同步 JSON 导入本机（与设置 → 数据同步同源）。默认只预览（confirm=false）：返回各表行数、本机现有数与可匹配数；confirm=true 才写库，mode=merge（默认，按主键覆盖现有行、保留本机独有）或 replace（先备份当前库再清空业务表重建）。includeSecrets=true 才用文件里的 appSecret 覆盖本机密钥。写库为真实写操作，必须用户确认。',
      parameters: {
        type: 'object',
        properties: {
          bundle: { type: 'object', description: '导出 JSON（format=dsh-vyra-card-voucher.sync）' },
          mode: { type: 'string', enum: ['merge', 'replace'] },
          confirm: { type: 'boolean', description: 'true 才真正写库；默认 false 仅预览' },
          includeSecrets: { type: 'boolean' },
        },
        required: ['bundle'],
      },
      async run(args) {
        const bundle = args.bundle
        if (args.confirm !== true) return previewImport({ store, bundle })
        return applyImport({
          store, bundle, mode: args.mode === 'replace' ? 'replace' : 'merge',
          confirm: true, includeSecrets: args.includeSecrets === true,
          backupFile: `${store.path || ''}.backup-before-import-${Date.now()}.sqlite`,
        })
      },
    }),
  ]
}
