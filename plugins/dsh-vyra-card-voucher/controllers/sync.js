// 上游（卡易信）→ 本地库的同步：分类树 / 商品快照（增量、全量）/ 商品详情 / 价格与销量。
//
// 原则：**面板与工具查询一律读本地库**；只有「点击同步」「定时同步」「全量同步」「商品变更通知」
// 才会访问远程。改闲鱼价格是真实写操作，统一走 publisher.pricePreview/priceApply。
import { round2, isUpstreamMissingError } from '../shared/constants.js'

export function createSync({ store, shop, publisher, cfg = {}, logger = () => {} }) {
  const log = (m) => { try { logger(m) } catch { /* 日志失败不影响 */ } }
  // shop 可能是实例，也可能是工厂（index 传 getShop：每次按最新设置重建客户端）。
  const shopOf = () => (typeof shop === 'function' ? shop() : shop)
  let fullSyncing = false

  /** 商品详情是否还新鲜（未强制刷新时跳过 TTL 内已拉过的商品，避免每次全量同步都打 3000+ 次详情接口）。 */
  const detailFresh = (g, ttlMinutes) => {
    const ttl = Math.max(0, Number(ttlMinutes) || 0)
    if (!ttl) return false
    const ts = Date.parse(String(g?.detail_synced_at || ''))
    return Number.isFinite(ts) && (Date.now() - ts) < ttl * 60 * 1000
  }

  /** 并发拉取一批商品的详情（描述/买前须知/上游库存 stockCount 等）写本地库。 */
  async function syncDetailsForItems(items, { force = false, ttlMinutes = 720, concurrency = 4, source = 'list-detail', onEach = null } = {}) {
    const shop = shopOf()
    if (!shop || typeof shop.goodsDetail !== 'function') return { synced: 0, skipped: 0, failed: 0, errors: [] }
    const gids = []
    const seen = new Set()
    let skipped = 0
    for (const it of items || []) {
      const gid = String(it?.Gid ?? it?.goodsId ?? it?.goods_id ?? '')
      if (!gid || seen.has(gid)) continue
      seen.add(gid)
      const g = store.getGoods(gid)
      if (!g) continue
      if (!force && detailFresh(g, ttlMinutes)) { skipped += 1; continue }
      gids.push(gid)
    }
    let synced = 0, failed = 0, missing = 0
    const errors = []
    let cursor = 0
    const workers = Math.max(1, Math.min(Math.trunc(Number(concurrency) || 4), 8))
    const run = async () => {
      while (cursor < gids.length) {
        const gid = gids[cursor++]
        try {
          const detail = await shop.goodsDetail(Number(gid) || gid)
          store.saveGoodsDetail(gid, detail, { source })
          synced += 1
          if (typeof onEach === 'function') { try { onEach({ gid, synced, failed, total: gids.length }) } catch { /* 进度回调失败不影响 */ } }
        } catch (err) {
          failed += 1
          const msg = String(err?.message || err)
          if (isUpstreamMissingError(err)) {
            missing += 1
            store.markGoodsUnavailable(gid, msg, { source: `${source}-missing` })
          }
          if (errors.length < 20) errors.push({ gid, error: msg })
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(workers, Math.max(gids.length, 1)) }, () => run()))
    return { synced, skipped, failed, missing, errors }
  }

  return {
    /** 拉上游分类树（一级→二级）并落库。返回写入条数。 */
    async refreshCategories() {
      const dirs = await shopOf().goodsDirs()
      const list = Array.isArray(dirs) ? dirs : []
      const count = store.saveCategories(list)
      const top = list.length
      const second = list.reduce((n, d) => n + (Array.isArray(d.children) ? d.children.length : 0), 0)
      return { count, top, second }
    },

    /**
     * 拉一页（或连续 maxPages 页）商品快照并落库。
     * 带 showDirId=1：上游会返回每个商品的 dirIds（二级分类 ID），据此写本地 category / parent_category。
     */
    async refreshGoods({ page = 1, keyword = '', goodsType = '', skuType = '', dirId = '', maxPages = 1, source = 'sync', syncDetails = false, forceDetails = false, detailTtlMinutes = 720, concurrency = 4 } = {}) {
      let total = 0
      let allCount = 0
      let allPage = 0
      let lastPage = Number(page) || 1
      let detailsSynced = 0
      let detailsSkipped = 0
      let detailsFailed = 0
      const detailErrors = []
      for (let i = 0; i < Math.max(1, Number(maxPages) || 1); i += 1) {
        const data = await shopOf().goodsList({
          page: lastPage, keyWord: String(keyword || ''), goodsType: String(goodsType || ''),
          skuType: String(skuType || ''), dirId: String(dirId || ''), showDirId: 1,
        })
        const items = Array.isArray(data?.items) ? data.items : []
        total += store.upsertGoods(items, { source, defaultDirId: String(dirId || '') })
        if (syncDetails && items.length) {
          const d = await syncDetailsForItems(items, { force: forceDetails, ttlMinutes: detailTtlMinutes, concurrency, source: `${source}-detail` })
          detailsSynced += d.synced; detailsSkipped += d.skipped; detailsFailed += d.failed
          detailErrors.push(...d.errors)
        }
        allCount = Number(data?.allCount) || allCount
        allPage = Number(data?.allPage) || allPage
        if (items.length === 0 || lastPage >= allPage) break
        lastPage += 1
      }
      return { saved: total, allCount, allPage, page: lastPage, detailsSynced, detailsSkipped, detailsFailed, detailErrors }
    },

    /**
     * 全量同步：刷新分类树 + 逐页拉完上游全部商品（allPage 页，每页 100 条）。
     * 供「全量同步」按钮 / 定时任务 / 工具调用；同一时刻只允许一个全量任务。
     */
    async syncAllGoods({ onProgress = null, refreshCats = true, source = 'full', syncDetails = false, forceDetails = false, detailTtlMinutes = 720, concurrency = 4 } = {}) {
      if (fullSyncing) throw new Error('全量同步正在进行中，请稍候')
      fullSyncing = true
      const beforeLog = store.lastGoodsPriceLogId()
      try {
        let categories = 0
        if (refreshCats) {
          const c = await this.refreshCategories()
          categories = c.count
        }
        let page = 1
        let allPage = 1
        let allCount = 0
        let saved = 0
        let detailsSynced = 0
        let detailsSkipped = 0
        let detailsFailed = 0
        let missingMarked = 0
        const seenGids = new Set()
        let allPagesCompleted = true
        const progress = (extra = {}) => {
          if (typeof onProgress === 'function') {
            try { onProgress({ page, allPage, saved, allCount, detailsSynced, detailsSkipped, detailsFailed, phase: 'goods', ...extra }) } catch { /* 进度回调失败不影响 */ }
          }
        }
        progress()
        while (page <= allPage) {
          const data = await shopOf().goodsList({ page, showDirId: 1 })
          const items = Array.isArray(data?.items) ? data.items : []
          for (const it of items) {
            const gid = String(it?.Gid ?? it?.goodsId ?? it?.goods_id ?? '')
            if (gid) seenGids.add(gid)
          }
          saved += store.upsertGoods(items, { source })
          allCount = Number(data?.allCount) || allCount
          allPage = Number(data?.allPage) || allPage
          progress()
          if (items.length === 0) { allPagesCompleted = false; break }
          if (syncDetails) {
            const d = await syncDetailsForItems(items, {
              force: forceDetails, ttlMinutes: detailTtlMinutes, concurrency, source: `${source}-detail`,
              onEach: ({ synced, failed, total }) => progress({ detailsSynced: detailsSynced + synced, detailsFailed: detailsFailed + failed, detailTotal: total }),
            })
            detailsSynced += d.synced; detailsSkipped += d.skipped; detailsFailed += d.failed
            progress()
          }
          page += 1
        }
        if (allPagesCompleted && allCount > 0 && seenGids.size > 0) {
          missingMarked = store.markMissingGoods(seenGids, { source: `${source}-missing` })
        }
        const priceChanges = store.lastGoodsPriceLogId() - beforeLog
        return { saved, allCount, allPage, pages: Math.min(page, allPage), categories, priceChanges, missingMarked, detailsSynced, detailsSkipped, detailsFailed }
      } finally {
        fullSyncing = false
      }
    },

    /** 按需同步单个商品详情（含库存/描述/买前须知/多规格字段），写本地库。 */
    async refreshGoodsDetail(gid, { source = 'detail' } = {}) {
      try {
        const detail = await shopOf().goodsDetail(gid)
        const goods = store.saveGoodsDetail(String(gid), detail, { source })
        return { goods, detail: detail || {} }
      } catch (err) {
        const msg = String(err?.message || err)
        if (isUpstreamMissingError(err)) {
          store.markGoodsUnavailable(String(gid), msg, { source: `${source}-missing` })
          const e = new Error(`上游商品不存在或已禁售（${msg}），本地状态已标记为「禁售/已删除」`)
          e.goodsMissing = true
          throw e
        }
        throw err
      }
    },

    /**
     * 拉取卡易信「调价信息」（/inside/getAdjustPrice，按调价时间倒序）→ 写本地 voucher_upstream_price_changes，
     * 并把本地商品快照的拿货价/状态更新到最新；返回对比摘要。
     * - full=false（默认）：最多拉 maxPages 页（每页 100 条），遇到整页都是已存在记录就提前停（最新在前）。
     * - full=true：拉完上游全部分页（当前约 92 页 / 1830 条）。
     */
    async refreshAdjustPrices({ maxPages = 10, everyPage = 20, full = false, source = 'adjust-price', onProgress = null } = {}) {
      const beforeLog = store.lastGoodsPriceLogId()
      const limitPages = full ? 100000 : Math.max(1, Math.trunc(Number(maxPages)) || 10)
      let page = 1
      let allPage = 1
      let allCount = 0
      let fetched = 0
      let inserted = 0
      let goodsUpdated = 0
      let latestAt = ''
      const progress = (extra = {}) => {
        if (typeof onProgress === 'function') {
          try { onProgress({ page, allPage, fetched, inserted, goodsUpdated, ...extra }) } catch { /* 进度回调失败不影响 */ }
        }
      }
      while (page <= allPage && page <= limitPages) {
        const r = await shopOf().adjustPricePage({ nowPage: page, everyPage })
        const items = Array.isArray(r?.items) ? r.items : []
        allCount = Number(r?.allCount) || allCount
        allPage = Number(r?.allPage) || allPage
        fetched += items.length
        const saved = store.saveUpstreamPriceChanges(items, { source })
        inserted += saved.inserted
        goodsUpdated += saved.goodsUpdated
        if (saved.latestAt > latestAt) latestAt = saved.latestAt
        progress()
        if (items.length === 0) break
        // 已按调价时间倒序：整页没有新记录 → 后面的更旧，提前结束（除非 full）
        if (!full && page > 1 && saved.inserted === 0) break
        page += 1
      }
      return {
        pages: Math.min(page, allPage), allPage, allCount, fetched, inserted, goodsUpdated, latestAt,
        priceChanges: store.lastGoodsPriceLogId() - beforeLog,
      }
    },

    /**
     * 价格/销量/分类刷新（定时同步与面板「同步站内价格」用）：
     * 对每个已绑定商品按其 gid 拉一次商品详情（比全量翻页便宜得多，且拿到的是最新拿货价/状态/库存），
     * 落库后重算绑定商品的拿货价/利润/分类/销量。不改闲鱼价格（改价由 publisher.priceApply 负责）。
     */
    async refreshPricesAndSales({ page = 1, keyword = '', maxPages = 1 } = {}) {
      const beforeLog = store.lastGoodsPriceLogId()
      const bindings = store.listBindings()
      let detailsFetched = 0
      const errors = []
      if (bindings.length) {
        const seen = new Set()
        for (const b of bindings) {
          if (!b.gid || seen.has(b.gid)) continue
          seen.add(b.gid)
          try {
            await this.refreshGoodsDetail(b.gid, { source: 'binding-sync' })
            detailsFetched += 1
          } catch (err) {
            errors.push({ gid: b.gid, error: String(err?.message || err) })
          }
        }
      } else {
        await this.refreshGoods({ page, keyword, maxPages, source: 'sync' })
      }
      let updated = 0
      for (const b of store.listBindings()) {
        const g = store.getGoods(b.gid)
        if (!g) continue
        const cost = Number(g.stock_price) || 0
        const profit = round2((Number(b.sale_price) || 0) - cost)
        const patch = {}
        if (Math.abs(cost - (Number(b.cost_price) || 0)) > 0.0001) patch.costPrice = cost
        if (g.category && g.category !== b.category) patch.category = g.category
        if (Number(g.sales_count || 0) !== Number(b.sales_count || 0)) patch.salesCount = Number(g.sales_count) || 0
        if (Math.abs(profit - (Number(b.profit) || 0)) > 0.0001) patch.profit = profit
        if (Object.keys(patch).length) {
          store.updateBinding(b.xianyu_item_id, patch)
          updated += 1
        }
        log(`sync binding ${b.xianyu_item_id}: cost ${b.cost_price} -> ${cost}, profit ${b.profit} -> ${profit}`)
      }
      return {
        bindingsUpdated: updated,
        detailsFetched,
        errors,
        priceChanges: store.lastGoodsPriceLogId() - beforeLog,
      }
    },
  }
}