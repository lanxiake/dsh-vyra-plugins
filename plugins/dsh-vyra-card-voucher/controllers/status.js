// 商品状态一致性检测：定时/手动检查「已绑定闲鱼商品」的上游（卡易信）状态。
//
// 触发方式：
//   - 定时任务（index.js 每 statusCheckSeconds，默认 600s，0=关）自动 confirm 执行策略；
//   - 面板「设置 → 状态一致性」预览/执行；
//   - 工具 voucher_status_check；
//   - 上游商品变更通知（goods-notify）收到状态变化时立刻检查一次绑定商品。
//
// 策略：
//   - 上游状态 != 1（下架/暂停/禁售）且绑定启用且在售：
//       autoOffline=true → 调闲鱼 worker 下架该商品，写事件 upstream_offline（通知）；
//       autoOffline=false → 不下架，只写告警事件 upstream_down（面板通知中心 + 桌面上报），提示人工处理；
//       同一商品同一异常状态只通知一次（settings.statusNotifySeen 去重），恢复后自动清理。
//   - 上游从异常恢复为在售、但闲鱼绑定仍是下架状态：写一次 upstream_restored 提醒可手动重新上架（不自动上架）。
//   - 上游详情拉取失败 / 缺少 status：记录在 errors，不误下架，不写告警。
import { GOODS_STATE_TEXT, isUpstreamMissingError } from '../shared/constants.js'

export function stateTextOf(state) {
  return GOODS_STATE_TEXT[Number(state)] || (Number(state) === 1 ? '在售' : `状态${state}`)
}

export function createStatusMonitor({ store, shop, cli, cfg = {}, logger = () => {} }) {
  const log = (m) => { try { logger(m) } catch { /* 日志失败不影响 */ } }
  const shopOf = () => (typeof shop === 'function' ? shop() : shop)

  const readSeen = () => {
    try { return JSON.parse(store.getSetting('statusNotifySeen', '{}') || '{}') || {} } catch { return {} }
  }
  const writeSeen = (map) => store.setSetting('statusNotifySeen', JSON.stringify(map || {}))

  return {
    /**
     * 检测绑定商品的上游状态。
     * confirm=false：只读远程详情做预览，不写本地状态、不下架、不发通知；
     * confirm=true ：写回本地商品快照，并按策略自动下架/写通知事件。
     * autoOffline 不传时取设置里的 autoOffline。
     */
    async check({ confirm = false, autoOffline = null, gids = null, preloaded = null } = {}) {
      const s = cfg || {}
      const auto = autoOffline === null || autoOffline === undefined ? Boolean(s.autoOffline) : Boolean(autoOffline)
      const wantGids = Array.isArray(gids) && gids.length ? new Set(gids.map(String)) : null
      const cache = preloaded instanceof Map ? preloaded : (preloaded && typeof preloaded === 'object' ? new Map(Object.entries(preloaded).map(([k, v]) => [String(k), v])) : new Map())
      const bindings = store.listBindings().filter((b) => !wantGids || wantGids.has(String(b.gid || '')))
      const byGid = new Map()
      for (const b of bindings) {
        const gid = String(b.gid || '')
        if (!gid) continue
        if (!byGid.has(gid)) byGid.set(gid, [])
        byGid.get(gid).push(b)
      }

      const seen = readSeen()
      const items = []
      const errors = []
      const offlined = []
      const notified = []
      const nowIso = new Date().toISOString()

      const emitOnce = (key, kind, gid, message) => {
        if (seen[key]) return false
        if (!confirm) return false
        seen[key] = nowIso
        store.addEvent({ kind, gid, message })
        notified.push(kind)
        return true
      }

      for (const [gid, list] of byGid) {
        let detail = null
        let missingReason = ''
        try {
          detail = cache.has(gid) && cache.get(gid) ? cache.get(gid) : await shopOf().goodsDetail(gid)
        } catch (err) {
          const error = String(err?.message || err)
          if (!isUpstreamMissingError(err)) {
            errors.push({ gid, error: `拉取上游商品详情失败：${error}` })
            continue
          }
          missingReason = error
        }
        const rawStatus = detail ? (detail.status ?? detail.state) : 4
        const statusNum = rawStatus === null || rawStatus === undefined || rawStatus === '' ? NaN : Number(rawStatus)
        if (!Number.isFinite(statusNum)) {
          errors.push({ gid, error: '上游商品详情缺少状态字段（status）' })
          continue
        }
        const prev = store.getGoods(gid)
        const prevState = prev ? Number(prev.state) : null
        let goods = prev
        if (confirm) {
          try {
            goods = detail
              ? store.saveGoodsDetail(gid, detail, { source: 'status-check' })
              : store.markGoodsUnavailable(gid, missingReason || '上游商品不存在', { source: 'status-check-missing' })
          } catch (err) {
            errors.push({ gid, error: `写入本地商品状态失败：${String(err?.message || err)}` })
            continue
          }
        }
        const state = Number(statusNum)
        const stateText = stateTextOf(state)
        const changedState = prevState === null ? false : prevState !== state
        if (changedState) log(`gid ${gid} 上游状态 ${prevState} → ${state}（${stateText}）`)

        for (const b of list) {
          const itemId = String(b.xianyu_item_id || '')
          const label = b.title || b.goods_name || gid
          const base = {
            itemId, gid, title: b.title || '', goodsName: b.goods_name || '',
            prevState, state, stateText, changed: changedState,
            enabled: Boolean(b.enabled), onSale: Boolean(b.on_sale),
          }

          if (state !== 1) {
            let action = 'none'
            if (b.enabled && b.on_sale) action = auto ? 'offline' : 'notify'
            const row = { ...base, action, executed: false, notified: false, error: '' }
            if (confirm && action === 'offline') {
              try {
                await cli.itemOffline(itemId)
                store.updateBinding(itemId, { onSale: 0, xianyuStatus: '已下架' })
                row.executed = true
                store.addEvent({ kind: 'upstream_offline', gid, message: `上游${stateText}，已自动下架闲鱼 ${itemId}（${label}）` })
                offlined.push(itemId)
                notified.push('upstream_offline')
                for (const k of Object.keys(seen)) if (k.startsWith(`${itemId}:`)) delete seen[k]
              } catch (err) {
                row.action = 'offline_failed'
                row.error = String(err?.message || err)
                row.notified = emitOnce(`${itemId}:fail`, 'upstream_offline_failed', gid, `上游${stateText}，自动下架闲鱼 ${itemId} 失败：${row.error}（${label}）`)
              }
            } else if (confirm && action === 'notify') {
              row.notified = emitOnce(`${itemId}:down-${state}`, 'upstream_down', gid, `上游${stateText}，闲鱼 ${itemId} 仍在售，请尽快手动下架（${label}）`)
            }
            if (!confirm && action === 'notify') row.notifyPlanned = true
            if (action !== 'none' || changedState) items.push(row)
            continue
          }

          // 上游在售：清理「异常」去重键，便于下次真正异常时还能通知
          if (confirm) {
            for (const k of Object.keys(seen)) if (k.startsWith(`${itemId}:down-`) || k === `${itemId}:fail`) delete seen[k]
          }
          // 曾在异常后恢复、但闲鱼绑定还处于下架：提醒一次可手动上架（不自动上架）
          if (b.enabled && !b.on_sale && prevState !== null && prevState !== 1) {
            const key = `${itemId}:restored`
            const row = { ...base, action: 'restored', executed: false, notified: false, error: '' }
            row.notified = emitOnce(key, 'upstream_restored', gid, `上游已恢复在售，闲鱼 ${itemId} 当前仍下架，可手动重新上架（${label}）`)
            items.push(row)
          }
        }
      }

      if (confirm) writeSeen(seen)
      const checkedAt = new Date().toISOString()
      const result = {
        checkedAt, confirm, autoOffline: auto,
        total: bindings.length,
        checkedGids: byGid.size,
        items, errors, offlined, notified,
        changed: items.filter((x) => x.changed).length,
      }
      if (confirm) {
        store.setSetting('lastStatusCheckAt', checkedAt)
        store.setSetting('lastStatusResult', JSON.stringify({
          checkedAt, checked: result.total, issues: items.length, offlined: offlined.length, notified: notified.length, errors: errors.length,
        }))
        if (items.length || errors.length) log(`状态一致性：问题 ${items.length}，自动下架 ${offlined.length}，通知 ${notified.length}，错误 ${errors.length}`)
      }
      return result
    },
  }
}