// 本文件由 scripts/build-client.mjs 从 lib/ui/*.js 生成：请改 lib/ui 下的片段，再运行该脚本。
// 闲鱼猎手 · Client 侧（C 组 / UI）
//
// 只做界面：所有数据走 POST /api/xianyu-hunter/rpc（{action, ...} → {ok,data,error}）。
// 不读文件、不碰采集进程、不引任何外部库；颜色只用主题 token。
//
// 注册两个 slot：
//   sidebar.panellist  id=xianyu-hunter  order=62  label='闲鱼猎手'
//   main               key=xianyu-hunter

window.__ModuleLoader__.load({
  id: 'dsh-vyra-xianyu-hunter',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useMemo, useCallback } = React

    /* ============================================================
       0. 常量
       ============================================================ */

    const RPC_PATH = '/api/xianyu-hunter/rpc'
    const DELIVERY_RPC_PATH = '/api/xianyu-delivery/rpc'

    /** 历史会话列表里的时间：短格式，空值不显示。 */
    function assistTimeText(ms) {
      const n = Number(ms)
      if (!Number.isFinite(n) || n <= 0) return ''
      const d = new Date(n)
      const p = (x) => String(x).padStart(2, '0')
      return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
    }

    const TYPE_LABEL = { keyword: '关键词', item: '商品', seller: '卖家' }
    const CADENCE_LABEL = { manual: '手动采集', daily: '每天一采', '6h': '每 6 小时' }

    // 指标卡 → drill 的 metric 键（与 report.latest 的字段名对齐）
    const METRIC_DEF = {
      supply: {
        label: '供给量',
        stat: 'supply',
        formula: '供给量 = 快照里的 SearchResult 匹配总数（payload.reported_match_count）',
        why: '含擦边与重复铺货，只能看相对变化。单日波动 > 30% 而价格、密度没有同步变化时，大概率是索引波动。',
        noSample: true,
      },
      priceMedian: {
        label: '价格中位',
        stat: 'priceMedian',
        formula: '价格中位 = median(样本商品价格)；样本 = 搜索结果前 N 条（默认 30）',
        why: '中位比均值抗异常值：样本里出现 ¥699 这类离群价，中位仍能稳住。',
      },
      priceP25: {
        label: 'P25 – P75',
        stat: 'priceP25',
        formula: 'P25 / P75 = 样本价格的线性插值分位，区间覆盖中间 50% 的商品',
        why: '这个区间才是「大多数人在卖什么价」，比最低价、最高价更有参考意义。',
      },
      wantDensity: {
        label: '想要密度',
        stat: 'wantDensity',
        formula: '想要密度 = Σ 样本「N 人想要」 ÷ 有效样本条数',
        why: '样本条数不同时，密度比合计更可比。',
      },
      wantTotal: {
        label: '想要合计',
        stat: 'wantTotal',
        formula: '想要合计 = Σ 样本商品「N 人想要」的 N',
        why: '想要 ≠ 成交量。闲鱼不公开销量，它只能当需求热度的代理指标。',
      },
      score: {
        label: '机会分',
        stat: 'score',
        formula:
          '机会分 = 需求密度 45 + 供给竞争 30 + 价格走向 15（缺数据项不参与；权重和 < 100 标「样本不足」）',
        why: '分低不等于不能做，只说明按这几个维度看风险更高；判断仍要回到具体数字。',
      },
    }

    // plan.compliance.redlineHits 是权威值；这份镜像只用于输入框实时扫描。
    const RED_WORDS = ['破解', '无水印', '爬虫', '批量搬运', '多开矩阵', '自动私聊']

    const WATCH_OPS = ['>=', '<=', '>', '<', '==']
    const WATCH_METRICS = [
      { key: 'supply', label: '供给量' },
      { key: 'priceMedian', label: '价格中位' },
      { key: 'wantDensity', label: '想要密度' },
      { key: 'wantTotal', label: '想要合计' },
      { key: 'score', label: '机会分' },
    ]
    const MEDIA_SLOT = { main: '主图', cover: '封面', flow: '流程', list: '清单', doc: '文档' }

    const ASK_CHIPS = ['值不值得上？', '定多少钱合适？', '和相邻赛道比呢？', '这个数据可信吗？']
    const TOPIC_ASK_CHIPS = ['为什么这条被判成替代形态？', '头部卖家的标题有什么共同点？', '只做小程序的话机会分会变吗？']

    /* ---------- 三个 Vyra 助手共用的右下角浮窗（与内容决策、闲鱼管家一致） ---------- */
    const ASSIST_MIN_W = 384
    const ASSIST_MIN_H = 432
    const ASSIST_EDGE = 12
    const ASSIST_DOCK = 24
    const ASSIST_BOX_KEY = 'dsh.vyra.assist.hunter.box.v1'
    // 旧版存下来的尺寸（320×360）不丢位置的话重新打开还是小的：
    // 版本号不匹配就当没有，按新的默认尺寸重新落位，之后用户自己拖的尺寸照常记住。
    const ASSIST_BOX_VERSION = 2

    function assistInitialBox() {
      const vw = typeof window === 'undefined' ? 1200 : (window.innerWidth || 1200)
      const vh = typeof window === 'undefined' ? 800 : (window.innerHeight || 800)
      const width = Math.max(ASSIST_MIN_W, Math.min(648, Math.round(vw * 0.48)))
      const height = Math.max(ASSIST_MIN_H, Math.min(744, Math.round(vh * 0.8)))
      return {
        left: Math.max(ASSIST_EDGE, vw - width - ASSIST_DOCK),
        top: Math.max(ASSIST_EDGE, vh - height - ASSIST_DOCK - 56),
        width,
        height,
      }
    }
    function assistClampBox(next) {
      const vw = window.innerWidth
      const vh = window.innerHeight
      const width = Math.max(ASSIST_MIN_W, Math.min(next.width, vw - ASSIST_EDGE * 2))
      const height = Math.max(ASSIST_MIN_H, Math.min(next.height, vh - ASSIST_EDGE * 2))
      return {
        left: Math.max(ASSIST_EDGE, Math.min(next.left, vw - width - ASSIST_EDGE)),
        top: Math.max(ASSIST_EDGE, Math.min(next.top, vh - height - ASSIST_EDGE)),
        width,
        height,
      }
    }
    function AssistIcon({ size = 15 } = {}) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': 'true', focusable: 'false', className: 'va-icon',
      },
      h('path', { d: 'M12 2.5l2.1 6.4 6.4 2.1-6.4 2.1L12 19.5l-2.1-6.4L3.5 11l6.4-2.1z' }),
      h('path', { d: 'M19 16.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z' }))
    }
    function assistHideSetup(container, markers) {
      if (!container) return () => {}
      const hide = () => {
        const nodes = container.querySelectorAll('[data-slot="conversation.chat.node"], [data-message-bubble], [data-context-source]')
        for (const node of nodes) {
          if (!node || node.nodeType !== 1) continue
          let row = null
          if (node.matches && node.matches('[data-slot="conversation.chat.node"]')) row = node
          else if (node.closest) row = node.closest('[data-slot="conversation.chat.node"]') || node.closest('[data-message-bubble]')
          if (!row) continue
          const sourceEl = row.querySelector('[data-context-source]')
          const sourceText = sourceEl
            ? `${sourceEl.getAttribute('data-context-source') || ''} ${sourceEl.textContent || ''}`
            : ''
          const text = (row.textContent || '').slice(0, 4000)
          const hit = markers.some((m) => m.kind && sourceText.includes(m.kind))
            || markers.some((m) => m.text && text.includes(m.text))
          if (hit) {
            row.setAttribute('data-va-hidden', '1')
            row.style.setProperty('display', 'none', 'important')
          }
        }
      }
      hide()
      const observer = new MutationObserver(hide)
      observer.observe(container, { childList: true, subtree: true, characterData: true })
      return () => observer.disconnect()
    }
    const HUNTER_HIDE_MARKERS = [
      { kind: 'xianyu-hunter-panel' },
      { text: '[[xianyu-hunter-panel]]' },
    ]

    const ASSIST_CSS = `
.va-launch, .va-panel {
  --va-bg: var(--dsw-alias-bg-layer-2, #ffffff);
  --va-bg-soft: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.08));
  --va-ink: var(--dsw-alias-label-primary, #1f2328);
  --va-ink-2: var(--dsw-alias-label-secondary, #57606a);
  --va-ink-3: var(--dsw-alias-label-tertiary, #8b949e);
  --va-line: var(--dsw-alias-border-l1, rgba(127,127,127,.26));
  --va-line-soft: var(--dsw-alias-border-l2, rgba(127,127,127,.15));
  --va-accent: var(--dsw-alias-link, #2563eb);
  --va-on-accent: var(--dsw-alias-label-on-color, #ffffff);
  --va-ok: var(--dsw-alias-state-success-primary, #16a34a);
  --va-font: var(--dsw-font-family), "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  --va-radius: var(--dsw-radius-lg, 14px);
  --va-radius-sm: var(--dsw-radius-md, 10px);
}
.va-launch { position: fixed; right: 24px; bottom: 24px; z-index: 905; pointer-events: auto;
  display: inline-flex; align-items: center; gap: 7px; padding: 10px 15px;
  border-radius: 999px; border: 1px solid var(--va-line); background: var(--va-bg); color: var(--va-ink);
  font-family: var(--va-font); font-size: 13px; font-weight: 600; line-height: 1; cursor: pointer;
  box-shadow: 0 6px 20px rgba(0,0,0,.18); transition: transform 120ms ease, box-shadow 120ms ease; }
.va-launch:hover { transform: translateY(-2px); box-shadow: 0 10px 26px rgba(0,0,0,.24); }
.va-launch:focus-visible { outline: 2px solid var(--va-accent); outline-offset: 2px; }
.va-panel { position: fixed; z-index: 905; pointer-events: auto; box-sizing: border-box;
  display: flex; flex-direction: column; min-width: 384px; min-height: 432px;
  background: var(--va-bg); border: 1px solid var(--va-line); border-radius: var(--va-radius);
  box-shadow: 0 18px 56px rgba(0,0,0,.28); font-family: var(--va-font); color: var(--va-ink); overflow: hidden; }
.va-head { display: flex; align-items: center; gap: 8px; padding: 11px 12px;
  border-bottom: 1px solid var(--va-line-soft); flex: none; min-width: 0;
  cursor: move; user-select: none; background: var(--va-bg); }
.va-icon { display: block; flex: none; }
.va-head-title { display: flex; align-items: center; gap: 6px; font-size: 13.5px; font-weight: 700; white-space: nowrap; }
.va-head-sub { font-size: 11px; color: var(--va-ink-3); margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.va-head-fill { flex: 1; min-width: 4px; }
.va-head-btn { border: 1px solid transparent; background: none; color: var(--va-ink-2);
  font-family: inherit; font-size: 12px; line-height: 1.2; padding: 5px 8px;
  border-radius: 999px; cursor: pointer; white-space: nowrap; }
.va-head-btn:hover { background: var(--va-bg-soft); color: var(--va-ink); }
.va-head-btn:disabled { opacity: .5; cursor: default; }
.va-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--va-ink-3); flex: none; }
.va-dot.is-live { background: var(--va-ok); box-shadow: 0 0 0 3px color-mix(in srgb, var(--va-ok) 18%, transparent); }
.va-body { flex: 1; min-height: 0; overflow-y: auto; padding: 10px 12px 12px;
  display: flex; flex-direction: column; gap: 8px; }
.va-welcome { border: 1px solid var(--va-line-soft); background: var(--va-bg-soft);
  border-radius: var(--va-radius-sm); padding: 8px 10px; display: flex; flex-direction: column; gap: 5px; flex: none; }
.va-welcome-title { font-size: 12.5px; font-weight: 700; color: var(--va-ink); }
.va-welcome-text { font-size: 11.5px; line-height: 1.5; color: var(--va-ink-2); }
.va-chips { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.va-ctxrow { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; flex: none; }
.va-ctx { display: inline-flex; align-items: center; gap: 3px; padding: 0 7px; border-radius: 999px;
  font-size: 11px; line-height: 18px; background: var(--va-bg-soft); color: var(--va-ink-2); white-space: nowrap; }
.va-ctx.is-brand { background: color-mix(in srgb, var(--va-accent) 12%, transparent); color: var(--va-accent); }
.va-chip { border: 1px solid var(--va-line-soft); background: var(--va-bg); color: var(--va-ink-2);
  font-family: inherit; font-size: 11.5px; line-height: 1.35; padding: 4px 8px;
  border-radius: 999px; cursor: pointer; text-align: left; }
.va-chip:hover { border-color: var(--va-accent); color: var(--va-accent); }
.va-chip.is-on { border-color: var(--va-accent); color: var(--va-accent); }
.va-chip:disabled { opacity: .5; cursor: default; }
.va-host { flex: 1 1 0; min-height: 140px; display: flex; flex-direction: column; overflow: hidden; }
.va-scroll { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 9px; padding: 2px; }
.va-note { font-size: 12.5px; line-height: 1.7; color: var(--va-ink-2); background: var(--va-bg-soft);
  border-radius: var(--va-radius-sm); padding: 10px 12px; }
.va-row { display: flex; }
.va-row.is-user { justify-content: flex-end; }
.va-bubble { max-width: 88%; padding: 8px 12px; border-radius: 12px; font-size: 13px; line-height: 1.65;
  white-space: pre-wrap; word-break: break-word; background: var(--va-bg-soft); color: var(--va-ink); }
.va-row.is-user .va-bubble { background: color-mix(in srgb, var(--va-accent) 14%, var(--va-bg)); }
.va-tool { align-self: flex-start; display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px;
  color: var(--va-ink-3); background: var(--va-bg-soft); border-radius: 999px; padding: 3px 9px; }
.va-history { position: absolute; top: 56px; right: 10px; left: 10px; z-index: 8;
  max-height: 62%; overflow-y: auto; background: var(--va-bg); border: 1px solid var(--va-line);
  border-radius: var(--va-radius-sm); box-shadow: 0 14px 36px rgba(0,0,0,.24);
  padding: 6px; display: flex; flex-direction: column; gap: 4px; }
.va-history-head { display: flex; align-items: center; gap: 6px; padding: 2px 4px 4px;
  font-size: 11.5px; font-weight: 700; color: var(--va-ink-2); }
.va-history-head span { flex: 1; min-width: 0; }
.va-history-item { display: flex; flex-direction: column; gap: 2px; align-items: stretch;
  text-align: left; width: 100%; border: 1px solid transparent; background: none;
  color: var(--va-ink); font-family: inherit; padding: 6px 8px; border-radius: 8px; cursor: pointer; }
.va-history-item:hover { background: var(--va-bg-soft); }
.va-history-item.is-current { border-color: var(--va-accent); background: var(--va-bg-soft); }
.va-history-title { font-size: 12px; line-height: 1.35; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.va-history-meta { font-size: 10.5px; color: var(--va-ink-3); }
.va-history-empty { font-size: 11.5px; color: var(--va-ink-3); padding: 8px 6px; }
.va-compose { border-top: 1px solid var(--va-line-soft); padding: 10px 12px 12px; flex: none;
  display: flex; flex-direction: column; gap: 8px; }
.va-input { width: 100%; resize: none; padding: 9px 11px; font-family: inherit; font-size: 13px; line-height: 1.55;
  color: var(--va-ink); background: var(--va-bg-soft); border: 1px solid var(--va-line); border-radius: var(--va-radius-sm); }
.va-input:focus { outline: 2px solid var(--va-accent); outline-offset: -1px; }
.va-actions { display: flex; align-items: center; gap: 10px; margin-top: 0; }
.va-actions-row { display: flex; gap: 6px; align-items: flex-end; }
.va-hint { font-size: 11px; color: var(--va-ink-3); line-height: 1.5; }
.va-send { margin-left: auto; border: none; cursor: pointer; padding: 7px 16px; border-radius: var(--va-radius-sm);
  font-family: inherit; font-size: 12.5px; font-weight: 600; background: var(--va-accent); color: var(--va-on-accent); flex: none; }
.va-send:disabled { opacity: .5; cursor: not-allowed; }
.va-resize { position: absolute; right: 0; bottom: 0; width: 16px; height: 16px; cursor: nwse-resize; z-index: 3;
  background: linear-gradient(135deg, transparent 50%, var(--va-line) 50%); opacity: .7; }
.va-resize:hover { opacity: 1; }
`

    const DEGRADED_TEXT = {
      no_llm:
        '这台机器还没有可用的模型服务（llm 未就绪），这个问题暂时回答不了。指标本身都是本地算的，照样能看；也可以把指标复制出去问别的工具。',
      timeout:
        '模型 15 秒内没有返回，这次回答已放弃（不会给你半截结论）。可以重试，或者把问题拆小一点。',
      invalid_evidence:
        '模型给了答案，但引用的数字和本地报告对不上（证据校验没通过），已丢弃——不把不可信的数字给你。换个问法再试一次。',
      error: '请求失败，没能拿到回答。',
    }

    /* ============================================================
       1. 格式化小工具
       ============================================================ */

    const isNil = (v) => v === null || v === undefined || v === ''
    const num = (v) => (isNil(v) || !Number.isFinite(Number(v)) ? null : Number(v))

    function int(v) {
      const n = num(v)
      return n === null ? '—' : Math.round(n).toLocaleString('zh-CN')
    }
    function one(v) {
      const n = num(v)
      return n === null ? '—' : n.toFixed(1)
    }
    function money(v) {
      const n = num(v)
      if (n === null) return '—'
      if (Math.abs(n) >= 100) return `¥${Math.round(n).toLocaleString('zh-CN')}`
      return `¥${n.toFixed(2).replace(/\.?0+$/, '')}`
    }
    function pct(v) {
      const n = num(v)
      if (n === null) return '—'
      return `${n > 0 ? '+' : ''}${n.toFixed(1)}%`
    }
    function clamp01(v) {
      const n = num(v)
      if (n === null) return 0
      return Math.min(1, Math.max(0, n))
    }
    function scoreTone(score) {
      const n = num(score)
      if (n === null) return 'err'
      if (n >= 60) return 'ok'
      if (n >= 35) return 'warn'
      return 'err'
    }
    function whenText(iso) {
      if (!iso) return ''
      const d = new Date(iso)
      if (Number.isNaN(d.getTime())) return String(iso)
      try {
        return d.toLocaleString('zh-CN', {
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        })
      } catch {
        return String(iso)
      }
    }
    function dayText(day) {
      const s = String(day || '')
      return /^\d{4}-\d{2}-\d{2}(T|$)/.test(s) ? s.slice(5, 10) : s || '—'
    }
    const tsvCell = (v) => String(v === null || v === undefined ? '' : v).replace(/[\t\r\n]+/g, ' ')
    const csvCell = (v) => {
      const s = String(v === null || v === undefined ? '' : v)
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    }

    /* ============================================================
       2. 剪贴板（clipboard → execCommand 降级）
       ============================================================ */

    function legacyCopy(value) {
      try {
        const ta = document.createElement('textarea')
        ta.value = value
        ta.setAttribute('readonly', '')
        ta.style.position = 'fixed'
        ta.style.top = '-1000px'
        ta.style.left = '-1000px'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        ta.setSelectionRange(0, ta.value.length)
        const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false
        ta.remove()
        return !!ok
      } catch {
        return false
      }
    }

    async function writeClipboard(text) {
      const value = String(text === null || text === undefined ? '' : text)
      if (!value) return false
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(value)
          return true
        }
      } catch {
        /* 权限被拒 → 走 execCommand 降级 */
      }
      return legacyCopy(value)
    }

    /* ============================================================
       3. RPC
       ============================================================ */

    async function rpc(action, payload) {
      const body = Object.assign({ action }, payload || {})
      const res = await fetch(RPC_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      let json = null
      try {
        json = await res.json()
      } catch {
        throw new Error(`Host 返回了非 JSON（HTTP ${res.status}）`)
      }
      if (!json || json.ok !== true) {
        throw new Error((json && json.error) || `RPC ${action} 失败（HTTP ${res.status}）`)
      }
      return json.data === undefined || json.data === null ? {} : json.data
    }

    /**
     * 调发布插件（vyra-xianyu-delivery）的同源 RPC；它用 op 而不是 action。
     * 插件未安装 / 未登录账号时转换成能照着做的中文提示。
     * @param {string} op 发布插件动作名（如 draftSave）
     * @param {object} [payload] 动作的其他参数
     * @returns {Promise<object>} 发布插件返回的 data
     */
    async function deliveryRpc(op, payload) {
      const body = Object.assign({ op }, payload || {})
      let res
      try {
        res = await fetch(DELIVERY_RPC_PATH, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
      } catch (err) {
        throw new Error(`连不上发布插件（闲鱼自动发货）：${String((err && err.message) || err)}`)
      }
      let json = null
      try {
        json = await res.json()
      } catch {
        json = null
      }
      if (!json || typeof json !== 'object') {
        if (res.status === 404) throw new Error('没有找到发布插件接口：请先安装并启用「闲鱼自动发货」（vyra-xianyu-delivery）')
        throw new Error(`发布插件返回了非 JSON（HTTP ${res.status}）`)
      }
      if (json.ok !== true) {
        const raw = String((json && json.error) || `发布插件 ${op} 失败（HTTP ${res.status}）`)
        if (/缺少账号/.test(raw)) throw new Error('发布插件还没有可用的登录账号：请先在「闲鱼自动发货」里扫码登录')
        throw new Error(raw)
      }
      return json.data === undefined || json.data === null ? {} : json.data
    }

    /* ============================================================
       4. 样式（只有主题 token，没有写死色值）
       ============================================================ */

    const CSS_ID = 'xhy-css-v6'
    const B = 'var(--dsw-alias-border-l1)'
    const T1 = 'var(--dsw-alias-label-primary)'
    const T2 = 'var(--dsw-alias-label-secondary)'
    const T3 = 'var(--dsw-alias-label-tertiary)'
    const BRAND = 'var(--dsw-alias-brand-primary)'
    // 图表第二色：DSH 主题没有 info 蓝 token，图表却需要「两条线可区分」。
    // 这里定义一个只用于图表的固定蓝，深底浅底都够对比（数据色板独立于主题是常规做法）。
    const CHART2 = '#4f8ff7'
    // 替代形态标签色（原型 --alt）
    const ALT = '#7c5cff'
    const OK = 'var(--dsw-alias-state-success-primary)'
    const WARN = 'var(--dsw-alias-state-warn-primary)'
    const ERR = 'var(--dsw-alias-state-error-primary)'
    const L1 = 'var(--dsw-alias-bg-layer-1)'
    const L2 = 'var(--dsw-alias-bg-layer-2)'
    const BG = 'var(--dsw-alias-bg-base)'

    const CSS = `
.xhy-root{position:relative;display:flex;flex-direction:column;height:100%;min-height:520px;min-width:0;
  overflow:hidden;background:${BG};color:${T1};font:14px/1.55 -apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased}
.xhy-root *{box-sizing:border-box}
.xhy-root button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer}
.xhy-root input,.xhy-root select,.xhy-root textarea{font:inherit;color:inherit}
.xhy-root a{color:${BRAND}}
.xhy-num{font-variant-numeric:tabular-nums}

/* 顶栏 */
.xhy-topbar{position:relative;display:flex;align-items:center;gap:12px;height:56px;padding:0 18px;flex:none;border-bottom:1px solid ${B}}
.xhy-brand{display:flex;align-items:center;gap:7px;font-weight:700;letter-spacing:-.01em;white-space:nowrap}
.xhy-brand svg{color:${BRAND}}
.xhy-crumb{font-size:12px;color:${T2};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.xhy-crumb b{color:${T1};font-weight:600}
.xhy-spacer{flex:1;min-width:6px}
.xhy-pill{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:999px;font-size:11px;border:1px solid ${B};color:${T2};white-space:nowrap;max-width:240px;overflow:hidden;text-overflow:ellipsis}
.xhy-pill i{width:6px;height:6px;border-radius:50%;background:${T3};display:block;flex:none}
.xhy-pill.ok{color:${OK};border-color:color-mix(in srgb,${OK} 45%,transparent)}
.xhy-pill.ok i{background:${OK}}
.xhy-pill.warn{color:${WARN};border-color:color-mix(in srgb,${WARN} 45%,transparent)}
.xhy-pill.warn i{background:${WARN}}
.xhy-pill.err{color:${ERR};border-color:color-mix(in srgb,${ERR} 45%,transparent)}
.xhy-pill.err i{background:${ERR}}
.xhy-iconbtn{position:relative;display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;flex:none;
  border-radius:8px;border:1px solid ${B};background:${L1};color:${T2};transition:background .12s,color .12s}
.xhy-iconbtn:hover{background:${L2};color:${T1}}
.xhy-iconbtn .n{position:absolute;top:-5px;right:-5px;min-width:15px;height:15px;padding:0 4px;border-radius:999px;
  background:${ERR};color:${BG};font-size:10px;line-height:15px;text-align:center;font-weight:700}
.xhy-btn{display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:8px;font-size:13px;
  border:1px solid ${B};background:${L1};color:${T1};white-space:nowrap;transition:background .12s}
.xhy-btn:hover:not(:disabled){background:${L2}}
.xhy-btn.primary{background:${BRAND};border-color:${BRAND};color:${BG};font-weight:600}
.xhy-btn.primary:hover:not(:disabled){filter:brightness(1.06)}
.xhy-btn.danger{background:${ERR};border-color:${ERR};color:${BG};font-weight:600}
.xhy-btn.sm{padding:3px 9px;font-size:12px}
.xhy-btn:disabled{opacity:.5;cursor:default}

/* 三栏 */
.xhy-body{display:grid;grid-template-columns:264px minmax(0,1fr) 312px;flex:1;min-height:0;min-width:0}
.xhy-root.compact .xhy-body{grid-template-columns:228px minmax(0,1fr)}
.xhy-root.compact .xhy-aside{display:none}
.xhy-root.compact .xhy-cards{grid-template-columns:repeat(3,minmax(0,1fr))}
.xhy-root.compact .xhy-grid2{grid-template-columns:minmax(0,1fr)}
.xhy-root.compact .xhy-plan{grid-template-columns:minmax(0,1fr)}

/* 左栏 */
.xhy-rail{border-right:1px solid ${B};display:flex;flex-direction:column;min-height:0;min-width:0}
.xhy-railhead{padding:11px 11px 7px;display:flex;flex-direction:column;gap:8px;flex:none}
.xhy-railtitle{display:flex;align-items:center;justify-content:space-between;gap:8px}
.xhy-railtitle h2{margin:0;font-size:11px;font-weight:600;letter-spacing:.05em;color:${T2};white-space:nowrap}
.xhy-addbtn{display:inline-flex;align-items:center;gap:3px;padding:3px 8px;border-radius:6px;font-size:12px;font-weight:600;
  color:${BRAND};border:1px solid color-mix(in srgb,${BRAND} 45%,transparent);background:color-mix(in srgb,${BRAND} 10%,transparent)}
.xhy-addbtn:hover{background:color-mix(in srgb,${BRAND} 18%,transparent)}
.xhy-search{display:flex;align-items:center;gap:7px;padding:6px 9px;border-radius:8px;border:1px solid ${B};background:${L1};color:${T3}}
.xhy-search input{flex:1;min-width:0;border:0;background:none;outline:none;font-size:13px}
.xhy-search input::placeholder{color:${T3}}
.xhy-list{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:2px 8px 14px;display:flex;flex-direction:column;gap:3px}
.xhy-subject{position:relative;display:grid;grid-template-columns:minmax(0,1fr);gap:4px;width:100%;padding:10px 11px;
  border-radius:8px;border:1px solid transparent;text-align:left;transition:background .12s}
.xhy-subject:hover{background:${L1}}
.xhy-subject.active{background:color-mix(in srgb,${BRAND} 10%,transparent);border-color:color-mix(in srgb,${BRAND} 35%,transparent)}
.xhy-sname{font-weight:600;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding-right:44px;
  display:flex;align-items:center;gap:5px;min-width:0}
.xhy-sname .ledot{width:6px;height:6px;border-radius:50%;background:${ERR};flex:none}
.xhy-smeta{display:flex;align-items:center;gap:6px;font-size:10.5px;color:${T2};flex-wrap:wrap;min-width:0;padding-right:2px}
.xhy-rowact{position:absolute;right:6px;top:6px;display:flex;gap:2px;opacity:0;transition:opacity .12s}
.xhy-subject:hover .xhy-rowact,.xhy-subject:focus-within .xhy-rowact{opacity:1}
.xhy-rowact button{width:21px;height:21px;display:inline-flex;align-items:center;justify-content:center;border-radius:5px;
  border:1px solid ${B};background:${BG};color:${T2}}
.xhy-rowact button:hover{background:${L2};color:${T1}}
.xhy-rowact button.del:hover{color:${ERR};border-color:color-mix(in srgb,${ERR} 45%,transparent)}
.xhy-tag{display:inline-flex;align-items:center;flex:none;padding:0 5px;border-radius:4px;font-size:9.5px;
  border:1px solid ${B};color:${T2};white-space:nowrap;line-height:15px}
.xhy-tag.kw{color:${BRAND};border-color:color-mix(in srgb,${BRAND} 40%,transparent)}
.xhy-tag.item{color:${OK};border-color:color-mix(in srgb,${OK} 40%,transparent)}
.xhy-tag.seller{color:${WARN};border-color:color-mix(in srgb,${WARN} 40%,transparent)}
.xhy-mini{display:inline-flex;align-items:center;gap:4px}
.xhy-mini .bar{width:34px;height:4px;border-radius:999px;background:${L2};overflow:hidden;flex:none}
.xhy-mini .bar i{display:block;height:100%;background:${BRAND}}
.xhy-mini .bar i.warn{background:${WARN}}
.xhy-mini .bar i.err{background:${ERR}}
.xhy-mini b{font-size:10.5px;font-weight:600;font-variant-numeric:tabular-nums}

/* 主区 */
.xhy-main{display:flex;flex-direction:column;min-width:0;min-height:0}
.xhy-tabs{display:flex;gap:2px;padding:8px 16px 0;border-bottom:1px solid ${B};flex:none;overflow-x:auto;overflow-y:hidden}
.xhy-tabs .xhy-tab{position:relative;padding:11px 13px 13px;font-size:13px;color:${T2};white-space:nowrap;flex:none}
.xhy-tab:hover{color:${T1}}
.xhy-tab.active{color:${T1};font-weight:600}
.xhy-tab.active:after{content:"";position:absolute;left:7px;right:7px;bottom:-1px;height:2px;border-radius:2px;background:${BRAND}}
.xhy-tab .cnt{margin-left:4px;font-size:10.5px;color:${T3}}
.xhy-panel{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:13px 16px 56px;box-sizing:border-box;scroll-padding-bottom:24px;display:flex;flex-direction:column;gap:11px}
.xhy-shead{display:flex;align-items:flex-start;gap:12px;flex-wrap:wrap;min-width:0}
.xhy-shead h1{margin:0;font-size:18px;letter-spacing:-.01em;line-height:1.35;word-break:break-word;min-width:0}
.xhy-shead .sub{margin-top:3px;font-size:12px;color:${T2};word-break:break-word}
.xhy-actions{margin-left:auto;display:flex;gap:7px;flex-wrap:wrap}

/* 指标卡 */
.xhy-cards{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px}
.xhy-card{position:relative;border:1px solid ${B};border-radius:12px;background:${L1};padding:11px 12px;text-align:left;
  min-width:0;transition:border-color .12s}
.xhy-card:hover{border-color:color-mix(in srgb,${BRAND} 42%,transparent)}
.xhy-card .k{font-size:11px;color:${T2};padding-right:20px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.xhy-card .v{margin-top:5px;font-size:18px;font-weight:650;letter-spacing:-.01em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-variant-numeric:tabular-nums}
.xhy-card .d{margin-top:1px;font-size:10.5px;color:${T3};overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.xhy-card .d.up{color:${OK}}
.xhy-card .d.down{color:${ERR}}
.xhy-card .hint{position:absolute;right:9px;bottom:6px;font-size:10px;color:${T3};opacity:0;transition:opacity .12s}
.xhy-card:hover .hint{opacity:1}
.xhy-card .cp{position:absolute;right:5px;top:5px;opacity:0;transition:opacity .12s}
.xhy-card:hover .cp{opacity:1}
.xhy-cp{display:inline-flex;align-items:center;justify-content:center;width:21px;height:21px;flex:none;border-radius:5px;
  border:1px solid ${B};background:${BG};color:${T3}}
.xhy-cp:hover{color:${BRAND};border-color:color-mix(in srgb,${BRAND} 45%,transparent);background:color-mix(in srgb,${BRAND} 10%,transparent)}
.xhy-cp.is-on{color:#fff;background:#16a34a;border-color:#16a34a;transform:scale(1.12)}
.xhy-copytxt{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:5px;font-size:11px;
  border:1px solid ${B};background:transparent;color:${T2};white-space:nowrap}
.xhy-copytxt:hover{background:${L2};color:${T1}}
.xhy-copytxt.is-on{color:#fff;background:#16a34a;border-color:#16a34a}

/* 下钻 */
.xhy-drill{border:1px solid color-mix(in srgb,${BRAND} 32%,transparent);border-radius:11px;background:${L1};overflow:hidden}
.xhy-drill .dh{display:flex;align-items:center;gap:8px;padding:9px 12px;border-bottom:1px solid ${B};
  background:color-mix(in srgb,${BRAND} 8%,transparent);flex-wrap:wrap}
.xhy-drill .dh h4{margin:0;font-size:13px;font-weight:600}
.xhy-drill .dh .cls{margin-left:auto;display:flex;gap:6px;flex-wrap:wrap}
.xhy-drill .db{padding:12px;display:flex;flex-direction:column;gap:10px;min-width:0}
.xhy-formula{font-family:ui-monospace,Consolas,"Cascadia Mono",monospace;font-size:11.5px;padding:8px 10px;border-radius:7px;
  background:${BG};border:1px solid ${B};color:${T2};line-height:1.7;word-break:break-word;white-space:pre-wrap}
.xhy-kv2{display:grid;grid-template-columns:repeat(auto-fit,minmax(104px,1fr));gap:7px}
.xhy-kv2 div{border:1px solid ${B};border-radius:7px;padding:6px 9px;background:${BG};min-width:0}
.xhy-kv2 b{display:block;font-size:10px;font-weight:500;color:${T2}}
.xhy-kv2 span{font-size:14px;font-weight:650;font-variant-numeric:tabular-nums}

/* 面板块 */
.xhy-grid2{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);gap:11px;min-width:0}
.xhy-box{border:1px solid ${B};border-radius:11px;background:${L1};overflow:clip;overflow-clip-margin:2px;min-width:0}
.xhy-boxh{display:flex;align-items:center;gap:8px;padding:9px 12px;border-bottom:1px solid ${B};flex-wrap:wrap;min-width:0}
.xhy-boxh h3{margin:0;font-size:11.5px;font-weight:600;color:${T2};letter-spacing:.03em;white-space:nowrap}
.xhy-boxh .hint{margin-left:auto;font-size:10.5px;color:${T3};display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}
.xhy-boxb{padding:12px;min-width:0}
.xhy-legend{display:flex;gap:12px;font-size:10.5px;color:${T2};flex-wrap:wrap}
.xhy-legend i{display:inline-block;width:12px;height:2px;margin-right:4px;vertical-align:middle;border-radius:2px}

/* 价格带 */
.xhy-band{position:relative;height:86px;min-width:0;overflow:hidden}
.xhy-band .rail{position:absolute;left:0;right:0;top:44px;height:7px;border-radius:999px;background:${L2}}
.xhy-band .range{position:absolute;top:44px;height:7px;border-radius:999px;background:color-mix(in srgb,${BRAND} 55%,transparent)}
.xhy-band .mark{position:absolute;top:30px;width:2px;height:36px;background:${T3}}
.xhy-band .mark.brand{background:${BRAND};height:48px;top:24px}
.xhy-band .mark span{position:absolute;top:-16px;left:50%;font-size:10px;color:${T2};white-space:nowrap}
.xhy-band .scale{position:absolute;left:0;right:0;bottom:0;display:flex;justify-content:space-between;font-size:10px;color:${T3}}

/* 表格 */
.xhy-tablewrap{overflow-x:auto;overflow-y:visible;min-width:0;max-width:100%}
.xhy-table th.r, .xhy-table td.r{text-align:right}
.xhy-table th.c, .xhy-table td.c{text-align:left;vertical-align:middle}
.xhy-table td.c.xhy-num{text-align:left}
.xhy-table td{vertical-align:middle;white-space:nowrap}
.xhy-table td.ttlcol{white-space:normal}
.xhy-table td.xhy-num, .xhy-table .xhy-num{font-variant-numeric:tabular-nums}
.xhy-table{width:100%;border-collapse:collapse;font-size:13px;table-layout:fixed}
.xhy-table th{text-align:left;font-size:10.5px;font-weight:600;color:${T2};padding:8px 10px;border-bottom:1px solid ${B};white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.xhy-table td{padding:8px 10px;border-bottom:1px solid ${B};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:middle}
.xhy-table tr:last-child td{border-bottom:0}
.xhy-table tbody tr.click{cursor:pointer}
.xhy-table tbody tr.click:hover{background:${L2}}
.xhy-table .r{text-align:right}
.xhy-want{display:inline-flex;align-items:center;gap:6px;justify-content:flex-start;width:100%;min-width:0;line-height:1}
.xhy-want b{flex:none;min-width:34px;text-align:left;font-variant-numeric:tabular-nums;font-weight:600}
.xhy-want .sp{width:30px;height:4px;border-radius:999px;background:${L2};overflow:hidden;flex:none;margin-top:1px}
.xhy-want .sp i{display:block;height:100%;background:${BRAND}}

/* 洞察 */
.xhy-insight{border:1px solid ${B};border-left:3px solid ${B};border-radius:11px;background:${L1};padding:12px 13px;
  display:flex;flex-direction:column;gap:8px;min-width:0}
.xhy-insight.ok{border-left-color:${OK}}
.xhy-insight.warn{border-left-color:${WARN}}
.xhy-insight.err{border-left-color:${ERR}}
.xhy-insight.info{border-left-color:${BRAND}}
.xhy-insight.muted{border-left-color:${T3}}
.xhy-insight h4{margin:0;font-size:13.5px;display:flex;align-items:flex-start;gap:7px;flex-wrap:wrap;min-width:0;line-height:1.5}
.xhy-insight h4 span.t{min-width:0;word-break:break-word}
.xhy-insight h4 .sp{margin-left:auto;display:flex;gap:6px;flex-wrap:wrap}
.xhy-insight p{margin:0;font-size:13px;line-height:1.7;word-break:break-word}
.xhy-hl{color:#f0b429;font-weight:600}
.xhy-planopt .orisk{margin-top:3px;padding:4px 6px;border-radius:5px;font-size:9.5px;line-height:1.45;
  color:#b45309;background:rgba(245,158,11,.12);border-left:2px solid #f59e0b;white-space:normal}
.xhy-planopt .orisk b{display:block;margin-bottom:1px}
.xhy-plans{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:9px;padding:10px 12px}
.xhy-planopt{display:flex;flex-direction:column;gap:5px;text-align:left;padding:9px 10px;border-radius:9px;
  border:1px solid ${B};background:${BG};cursor:pointer;min-width:0}
.xhy-planopt:hover{border-color:color-mix(in srgb,${BRAND} 45%,transparent)}
.xhy-planopt.on{border-color:${BRAND};background:${L1};box-shadow:0 0 0 1px ${BRAND} inset}
.xhy-planopt .oh{display:flex;align-items:center;gap:6px}
.xhy-planopt .oh b{font-size:10.5px;padding:1px 6px;border-radius:4px;background:${L2};color:${T2}}
.xhy-planopt.on .oh b{background:${BRAND};color:#fff}
.xhy-planopt .th{font-size:10.5px;color:${T3}}
.xhy-planopt .ot{font-size:11.5px;line-height:1.5;color:${T1};white-space:normal;word-break:break-word}
.xhy-planopt .od{font-size:10.5px;color:${T3};line-height:1.45;white-space:normal;word-break:break-word}
.xhy-plan2{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(0,1fr);gap:12px;align-items:start}
@media (max-width:1100px){.xhy-planopt .orisk{margin-top:3px;padding:4px 6px;border-radius:5px;font-size:9.5px;line-height:1.45;
  color:#b45309;background:rgba(245,158,11,.12);border-left:2px solid #f59e0b;white-space:normal}
.xhy-planopt .orisk b{display:block;margin-bottom:1px}
.xhy-plans{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:9px;padding:10px 12px}
.xhy-planopt{display:flex;flex-direction:column;gap:5px;text-align:left;padding:9px 10px;border-radius:9px;
  border:1px solid ${B};background:${BG};cursor:pointer;min-width:0}
.xhy-planopt:hover{border-color:color-mix(in srgb,${BRAND} 45%,transparent)}
.xhy-planopt.on{border-color:${BRAND};background:${L1};box-shadow:0 0 0 1px ${BRAND} inset}
.xhy-planopt .oh{display:flex;align-items:center;gap:6px}
.xhy-planopt .oh b{font-size:10.5px;padding:1px 6px;border-radius:4px;background:${L2};color:${T2}}
.xhy-planopt.on .oh b{background:${BRAND};color:#fff}
.xhy-planopt .th{font-size:10.5px;color:${T3}}
.xhy-planopt .ot{font-size:11.5px;line-height:1.5;color:${T1};white-space:normal;word-break:break-word}
.xhy-planopt .od{font-size:10.5px;color:${T3};line-height:1.45;white-space:normal;word-break:break-word}
.xhy-plan2{grid-template-columns:minmax(0,1fr)}}
.xhy-col-main{display:flex;flex-direction:column;gap:12px;min-width:0}
.xhy-fold{border:1px solid ${B};border-radius:10px;overflow:hidden;background:${L1}}
.xhy-fold-h{display:flex;align-items:center;gap:7px;width:100%;padding:9px 12px;font-size:11.5px;
  color:${T2};background:transparent;text-align:left}
.xhy-fold-h:hover{color:${T1}}
.xhy-fold-h .ar{color:${T3};font-size:10px;width:10px}
.xhy-fold-b{border-top:1px solid ${B};padding:10px 12px}
.xhy-more{display:flex;flex-direction:column;gap:8px}
.xhy-pat{padding:8px 10px;border-radius:8px;background:${L1};border-left:3px solid ${BRAND}}
.xhy-pat .pt{font-size:12px;line-height:1.55;color:${T1}}
.xhy-pat .pb{font-size:10.5px;color:${T3};margin-top:3px}
.xhy-pat .px{font-size:10.5px;color:${T2};margin-top:4px;display:inline-block;padding:1px 6px;
  border-radius:4px;background:${BG};border:1px solid ${B}}
.xhy-pat-skel{font-size:11px;color:${T2};line-height:1.6;padding:7px 10px;border-radius:8px;
  border:1px dashed ${B};white-space:normal;word-break:break-word}
.xhy-avoid{padding:8px 10px;border-radius:8px;font-size:11px;line-height:1.6;
  color:#ef4444;background:rgba(239,68,68,.08);border-left:3px solid #ef4444;white-space:normal}
.xhy-avoid ul{margin:4px 0 0;padding-left:16px}
.xhy-cand{display:flex;gap:9px;align-items:flex-start;padding:9px 10px;border-radius:8px;
  border:1px solid ${B};background:${L1};cursor:pointer}
.xhy-cand.bad{opacity:.65}
.xhy-cand .body{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
.xhy-cand .word{font-size:12.5px;font-weight:600;border:1px solid transparent;background:transparent;
  color:${T1};padding:1px 4px;border-radius:4px;width:100%}
.xhy-cand .word:focus{border-color:${BRAND};background:${BG};outline:none}
.xhy-cand .meta{display:flex;gap:8px;font-size:10.5px;flex-wrap:wrap}
.xhy-cand .meta .ok{color:#16a34a}
.xhy-cand .meta .no{color:#ef4444}
.xhy-cand .meta .have{color:${T3}}
.xhy-cand .why{font-size:10.5px;color:${T3};white-space:normal;line-height:1.5}
.xhy-rowacts{display:inline-flex;align-items:center;gap:3px}
.xhy-rowdel{display:inline-flex;align-items:center;justify-content:center;width:21px;height:21px;
  border-radius:5px;border:1px solid ${B};background:${BG};color:${T3}}
.xhy-rowdel:hover{color:#ef4444;border-color:#ef4444}
.xhy-rmode{display:flex;align-items:center;gap:8px;padding:6px 0 2px;flex-wrap:wrap}
.xhy-rmbtn{display:inline-flex;align-items:center;gap:5px;font-size:11px;padding:3px 9px;border-radius:999px;
  border:1px solid ${B};background:transparent;color:${T2}}
.xhy-rmbtn.on{color:${BRAND};border-color:${BRAND};background:${L2}}
.xhy-rmhint{font-size:10.5px;color:${T3}}
.xhy-rbox{border:1px solid ${B};border-radius:9px;padding:9px 10px;margin:6px 0;background:${L1};
  max-height:46vh;overflow-y:auto}
.xhy-rhd{display:flex;align-items:center;font-size:11.5px;margin-bottom:5px}
.xhy-rbar{height:3px;border-radius:2px;background:${B};overflow:hidden;margin-bottom:8px}
.xhy-rbar i{display:block;height:100%;background:${BRAND};transition:width .3s}
.xhy-rsteps{display:flex;flex-direction:column;gap:4px}
.xhy-rstep{display:flex;align-items:baseline;gap:6px;font-size:11px;color:${T2};line-height:1.5}
.xhy-rstep .ic{width:12px;flex:none;text-align:center}
.xhy-rstep.done .ic{color:#16a34a}
.xhy-rstep.running .ic{color:${BRAND}}
.xhy-rstep.fail .ic{color:#ef4444}
.xhy-rstep .lb{flex:none}
.xhy-rstep .dt{color:${T3};font-size:10.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.xhy-rerr{margin:6px 0;padding:7px 9px;border-radius:7px;font-size:11.5px;line-height:1.55;
  color:#ef4444;background:rgba(239,68,68,.1);border-left:3px solid #ef4444;white-space:normal}
.xhy-rres{margin-top:10px;display:flex;flex-direction:column;gap:10px}
.xhy-rsec{font-size:11px;font-weight:600;color:${T2};margin-bottom:4px}
.xhy-rtext{font-size:11.5px;line-height:1.65;white-space:pre-wrap;word-break:break-word;margin:0 0 5px;
  max-height:220px;overflow-y:auto;font-family:inherit;color:${T1}}
.xhy-table th.sortable{cursor:pointer;user-select:none;white-space:nowrap}
.xhy-table th.sortable:hover{color:${T1}}
.xhy-table th.sortable.on{color:${BRAND}}
.xhy-table th .sortar{display:inline-block;margin-left:3px;font-size:10px;opacity:.35}
.xhy-table th.sortable:hover .sortar{opacity:.7}
.xhy-table th.sortable.on .sortar{opacity:1}
.xhy-fbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:7px 11px;border-bottom:1px solid ${B};font-size:11.5px}
.xhy-fbar .sp{margin-left:auto;display:flex;gap:6px;flex-wrap:wrap}
.xhy-fbadge{font-size:10px;padding:1px 7px;border-radius:999px;border:1px solid ${BRAND};color:${BRAND};white-space:nowrap}
.xhy-fbtn{font-size:11px;padding:3px 9px;border-radius:5px;border:1px solid ${B};background:transparent;color:${T2};white-space:nowrap}
.xhy-fbtn.on{color:${BRAND};border-color:${BRAND};background:${L2}}
.xhy-fbtn:disabled{opacity:.5}
.xhy-dropwhy{display:block;font-size:10px;color:#ef4444;margin-top:2px;white-space:normal}
.xhy-table .ttlcol{max-width:0;overflow:hidden}
.xhy-table .ttlcol .ttl{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.xhy-tagline{display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  font-size:10.5px;line-height:16px;padding:1px 6px;border-radius:4px;border:1px solid ${B};color:${T2}}
.xhy-hl-num{color:#4f8ff7;font-weight:650;font-variant-numeric:tabular-nums}
.xhy-hl-good{color:#16a34a;font-weight:600}
.xhy-hl-bad{color:#ef4444;font-weight:600}
.xhy-insight .why{font-size:11.5px;color:${T2};line-height:1.65;word-break:break-word}
.xhy-evi{display:flex;flex-wrap:wrap;gap:5px}
.xhy-evi code{font-family:ui-monospace,Consolas,monospace;font-size:10.5px;padding:1px 6px;border-radius:4px;
  background:${L2};color:${T2};border:1px solid ${B};word-break:break-all}
.xhy-badge{font-size:9.5px;letter-spacing:.05em;padding:0 5px;border-radius:4px;font-weight:600;flex:none;
  background:color-mix(in srgb,${BRAND} 12%,transparent);color:${BRAND};border:1px solid color-mix(in srgb,${BRAND} 35%,transparent)}

/* 方案 */
.xhy-plan{display:grid;grid-template-columns:minmax(0,1fr) 328px;gap:11px;min-width:0}
.xhy-col{display:flex;flex-direction:column;gap:11px;min-width:0}
.xhy-sec{border:1px solid ${B};border-radius:11px;background:${L1};overflow:hidden;min-width:0}
.xhy-sec>.hd{display:flex;align-items:center;gap:8px;padding:9px 12px;border-bottom:1px solid ${B};font-size:11.5px;
  font-weight:600;color:${T2};flex-wrap:wrap}
.xhy-sec>.hd .hint{margin-left:auto;font-weight:400;color:${T3};font-size:10.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:60%}
.xhy-sec>.bd{padding:12px;font-size:13px;line-height:1.7;min-width:0}
.xhy-titlecand{display:flex;gap:8px;align-items:flex-start;padding:6px 0;border-bottom:1px dashed ${B}}
.xhy-titlecand:last-child{border-bottom:0}
.xhy-titlecand .idx{flex:none;width:18px;height:18px;border-radius:50%;background:${L2};display:flex;align-items:center;
  justify-content:center;font-size:10.5px;color:${T2};margin-top:5px}
.xhy-titlecand.on .idx{background:${BRAND};color:${BG};font-weight:700}
.xhy-titlecand .txt{flex:1;min-width:0}
.xhy-titlecand input{width:100%;padding:5px 8px;border-radius:6px;border:1px solid ${B};background:${BG};outline:none;font-size:13px}
.xhy-titlecand input:focus{border-color:${BRAND}}
.xhy-titlecand .len{flex:none;font-size:10.5px;color:${T3};margin-top:6px;font-variant-numeric:tabular-nums;white-space:nowrap}
.xhy-titlecand .len.bad{color:${ERR}}
.xhy-price-row{display:flex;align-items:baseline;gap:9px;flex-wrap:wrap}
.xhy-pricebig{font-size:25px;font-weight:700;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.xhy-strike{text-decoration:line-through;color:${T3};font-variant-numeric:tabular-nums}
.xhy-kv{display:grid;grid-template-columns:84px minmax(0,1fr);gap:4px 10px;font-size:12px}
.xhy-kv b{color:${T2};font-weight:500}
.xhy-kv span{word-break:break-word;min-width:0}
.xhy-desc{width:100%;min-height:172px;resize:vertical;padding:9px 11px;border-radius:7px;border:1px dashed ${B};
  background:${BG};font-size:12.5px;line-height:1.75;outline:none;font-family:inherit;white-space:pre-wrap;display:block}
.xhy-desc:focus{border-color:${BRAND};border-style:solid}
.xhy-media{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px}
.xhy-mediacell{border-radius:7px;border:1px dashed ${B};padding:8px;font-size:10.5px;color:${T2};
  min-height:80px;display:flex;flex-direction:column;gap:3px;min-width:0}
.xhy-mediacell.main{border-style:solid;border-color:color-mix(in srgb,${BRAND} 45%,transparent);background:color-mix(in srgb,${BRAND} 8%,transparent)}
.xhy-mediacell b{font-size:10.5px;color:${BRAND};font-weight:600}
.xhy-mediacell span{color:${T3};font-size:10px;line-height:1.5;word-break:break-word}
.xhy-check{display:flex;flex-direction:column;gap:5px;font-size:11.5px;line-height:1.65}
.xhy-check .ok{color:${OK}}
.xhy-check .bad{color:${ERR}}
.xhy-check .note{color:${T2}}
.xhy-json{margin:0;padding:10px;border-radius:7px;background:${L2};border:1px solid ${B};
  font-family:ui-monospace,Consolas,"Cascadia Mono",monospace;font-size:11px;line-height:1.6;overflow:auto;
  max-height:300px;white-space:pre;color:${T2}}
.xhy-warnbox{border:1px solid color-mix(in srgb,${WARN} 40%,transparent);background:color-mix(in srgb,${WARN} 8%,transparent);
  border-radius:9px;padding:9px 11px;font-size:12px;line-height:1.7;color:${T1};display:flex;flex-direction:column;gap:4px}
.xhy-warnbox b{color:${WARN}}
.xhy-warnbox ul{margin:0;padding-left:16px;color:${T2}}


/* 居中弹窗（下钻 / 监控告警 / 其它明细统一用它） */
.xhy-sheet{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:64;
  width:min(720px,94vw);max-height:86vh;display:flex;flex-direction:column;
  background:${BG};border:1px solid ${B};border-radius:14px;overflow:hidden;
  box-shadow:0 28px 80px rgba(0,0,0,.5)}
.xhy-sheet.narrow{width:min(520px,94vw)}
.xhy-sheet.wide{width:min(920px,96vw)}
.xhy-sheet .sh{display:flex;align-items:center;gap:9px;padding:12px 15px;border-bottom:1px solid ${B};flex:none;min-width:0}
.xhy-sheet .sh h3{margin:0;font-size:14px;font-weight:600;white-space:nowrap}
.xhy-sheet .sh .meta{font-size:11px;color:${T3};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.xhy-sheet .sh .sp{margin-left:auto;display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}
.xhy-sheet .sbd{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:14px 15px 20px;
  display:flex;flex-direction:column;gap:12px}
.xhy-sheet .sft{padding:10px 15px;border-top:1px solid ${B};flex:none;display:flex;gap:7px;align-items:center;flex-wrap:wrap}
.xhy-scrim{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:63}

/* 样本表：分页与排序 */
.xhy-tools{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:7px 11px;border-bottom:1px solid ${B}}
.xhy-tools .sortbtn{font-size:11px;padding:3px 8px;border-radius:5px;border:1px solid ${B};
  background:transparent;color:${T2};display:inline-flex;align-items:center;gap:4px}
.xhy-tools .sortbtn.on{color:${BRAND};border-color:${BRAND};background:${L2}}
.xhy-pager{display:flex;align-items:center;gap:6px;padding:9px 11px;border-top:1px solid ${B};font-size:11.5px;color:${T2};
  position:sticky;bottom:0;background:${L1};z-index:2;flex-wrap:wrap}
.xhy-pager button{font-size:11.5px;padding:3px 9px;border-radius:5px;border:1px solid ${B};background:transparent;color:${T2}}
.xhy-pager button:disabled{opacity:.4;cursor:default}
.xhy-pager .pg{margin-left:auto;display:flex;gap:6px;align-items:center}

/* 监控 */
.xhy-watch{border:1px solid ${B};border-radius:11px;background:${L1};overflow:hidden;min-width:0}
.xhy-watch .wh{display:flex;align-items:center;gap:8px;padding:9px 12px;border-bottom:1px solid ${B};flex-wrap:wrap;min-width:0}
.xhy-watch .wh h3{margin:0;font-size:11.5px;font-weight:600;color:${T2};white-space:nowrap}

.xhy-watch .wb{padding:4px 12px 10px}
.xhy-watch .alerts{display:flex;flex-direction:column;gap:6px;max-height:180px;overflow-y:auto;padding:2px 0 6px;margin-bottom:4px}
.xhy-watch .alert{display:flex;gap:7px;align-items:flex-start;padding:7px 9px;border-radius:8px;
  border:1px solid ${WARN};background:${L1};
  font-size:11.5px;line-height:1.5;min-width:0;white-space:normal;word-break:break-word}
.xhy-watch .alert .t{flex:1 1 auto;min-width:0}
.xhy-watch .alert .tm{flex:none;color:${T3};font-size:10.5px}
.xhy-watch .alert.read{opacity:.55}
.xhy-adv{margin-top:6px;padding:5px 8px;border-radius:6px;font-size:11px;line-height:1.55;white-space:normal}
.xhy-adv.good{color:#16a34a;background:rgba(22,163,74,.1);border-left:3px solid #16a34a}
.xhy-adv.bad{color:#ef4444;background:rgba(239,68,68,.1);border-left:3px solid #ef4444}
.xhy-adv b{font-weight:700}
.xhy-wrow{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:flex-start;padding:8px 0;
  border-bottom:1px dashed ${B};font-size:12px;min-width:0}
.xhy-wrow:last-child{border-bottom:0}
.xhy-wrow .cond{flex:1 1 220px;min-width:0;line-height:1.55;white-space:normal;word-break:break-word}
.xhy-wrow .cond b{color:${T1};font-weight:600}
/* 监控数据配色：越过阈值=红、接近=黄、安全=绿 */
.xhy-mv{font-variant-numeric:tabular-nums;font-weight:600;padding:0 4px;border-radius:3px}
.xhy-mv.hot{color:#ef4444;background:rgba(239,68,68,.13)}
.xhy-mv.warm{color:#f0b429;background:rgba(240,180,41,.13)}
.xhy-mv.safe{color:#16a34a;background:rgba(22,163,74,.13)}
.xhy-thr{color:${T1};font-weight:700;padding:0 4px;border-radius:3px;background:${L2}}
.xhy-op{color:${T2};font-weight:700;margin:0 3px}
.xhy-chan{display:inline-flex;gap:3px;flex:none}
.xhy-chan span{font-size:9.5px;padding:0 5px;border-radius:4px;border:1px solid ${B};color:${T3};line-height:15px}
.xhy-chan span.on{color:${BRAND};border-color:color-mix(in srgb,${BRAND} 40%,transparent);background:color-mix(in srgb,${BRAND} 9%,transparent)}
.xhy-wform{display:grid;grid-template-columns:repeat(auto-fit,minmax(96px,1fr));gap:7px;padding:9px 0 4px;align-items:end}
.xhy-wform .wide{grid-column:1/-1}

/* 弹层 / 抽屉 / 弹窗 */
.xhy-scrim{position:fixed;inset:0;z-index:60;background:color-mix(in srgb,${T1} 26%,transparent);backdrop-filter:blur(1.5px)}
.xhy-drawer{position:fixed;top:0;right:0;bottom:0;width:min(520px,94vw);z-index:62;display:flex;flex-direction:column;
  background:${BG};border-left:1px solid ${B};box-shadow:-16px 0 40px color-mix(in srgb,${T1} 16%,transparent)}
.xhy-drawer .dhd{display:flex;align-items:center;gap:9px;padding:13px 15px;border-bottom:1px solid ${B};flex:none}
.xhy-drawer .dhd h3{margin:0;font-size:14px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.xhy-drawer .dhd .x{margin-left:auto;flex:none}
.xhy-drawer .dbd{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:14px;display:flex;flex-direction:column;gap:12px}
.xhy-thumb{aspect-ratio:4/3;border-radius:9px;border:1px dashed ${B};background:${L1};display:flex;flex-direction:column;
  align-items:center;justify-content:center;gap:5px;color:${T3};font-size:11.5px;text-align:center;padding:10px}
.xhy-modal{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:min(440px,92vw);z-index:62;
  display:flex;flex-direction:column;background:${BG};border:1px solid ${B};border-radius:14px;max-height:88vh;
  box-shadow:0 22px 60px color-mix(in srgb,${T1} 22%,transparent)}
.xhy-modal .mhd{padding:14px 16px 6px;font-size:14.5px;font-weight:600}
.xhy-modal .mhd .sub{margin-top:2px;font-size:11.5px;font-weight:400;color:${T2};line-height:1.6}
.xhy-modal .mbd{padding:4px 16px;display:flex;flex-direction:column;gap:10px;overflow-y:auto}
.xhy-modal .mft{padding:12px 16px 14px;display:flex;gap:7px;justify-content:flex-end;flex-wrap:wrap}
.xhy-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.xhy-field label{font-size:11px;color:${T2}}
.xhy-field input,.xhy-field select,.xhy-field textarea{padding:7px 9px;border-radius:7px;border:1px solid ${B};
  background:${BG};outline:none;font-size:13px;width:100%;min-width:0}
.xhy-field input:focus,.xhy-field select:focus,.xhy-field textarea:focus{border-color:${BRAND}}
.xhy-toast{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:90;padding:9px 16px;border-radius:999px;
  font-size:12.5px;background:#111417;border:1px solid #3a4049;color:#f2f4f7;max-width:86vw;overflow:hidden;
  text-overflow:ellipsis;white-space:nowrap;pointer-events:none;
  box-shadow:0 8px 24px rgba(0,0,0,.45)}

/* 告警弹层 */
.xhy-pop{position:absolute;top:46px;right:12px;width:min(366px,92vw);z-index:58;display:flex;flex-direction:column;
  background:${BG};border:1px solid ${B};border-radius:12px;overflow:hidden;
  box-shadow:0 16px 44px color-mix(in srgb,${T1} 20%,transparent)}
.xhy-pop .hd{padding:9px 12px;border-bottom:1px solid ${B};font-size:11.5px;color:${T2};
  display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.xhy-pop .hd .sp{margin-left:auto;display:flex;gap:6px}
.xhy-pop .bd{padding:8px 12px 10px;display:flex;flex-direction:column;gap:7px;max-height:340px;overflow-y:auto;overflow-x:hidden}
.xhy-alert{border:1px solid color-mix(in srgb,${WARN} 36%,transparent);background:color-mix(in srgb,${WARN} 8%,transparent);
  border-radius:8px;padding:8px 10px;font-size:11.5px;line-height:1.6;min-width:0}
.xhy-alert.lv-error{border-color:color-mix(in srgb,${ERR} 40%,transparent);background:color-mix(in srgb,${ERR} 8%,transparent)}
.xhy-alert.lv-info{border-color:${B};background:${L1}}
.xhy-alert.read{opacity:.55}
.xhy-alert b{display:block;color:${T1};font-weight:600;word-break:break-word}
.xhy-alert .d{color:${T2};margin-top:2px;word-break:break-word}
.xhy-alert .ft{margin-top:5px;display:flex;gap:5px;align-items:center;flex-wrap:wrap}

/* 内嵌问答 */
.xhy-ask{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:min(460px,94vw);height:min(560px,86vh);
  min-width:340px;min-height:320px;max-width:96vw;max-height:92vh;resize:both;overflow:hidden;z-index:56;
  display:flex;flex-direction:column;background:${BG};border:1px solid ${B};border-radius:14px;
  box-shadow:0 28px 72px color-mix(in srgb,${T1} 26%,transparent)}
.xhy-ask .ah{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid ${B};flex:none;min-width:0;
  cursor:move;user-select:none}
.xhy-ask .ah h3{margin:0;font-size:13px;white-space:nowrap}
.xhy-ask .ah .ctx{font-size:10.5px;color:${T3};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.xhy-ask .ah .x{margin-left:auto;flex:none}
.xhy-ask .ab{flex:1;min-height:110px;overflow-y:auto;overflow-x:hidden;padding:11px;display:flex;flex-direction:column;gap:9px}
.xhy-ask .ab.host{overflow:hidden;padding:0}
.xhy-assist-host{flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden}
.xhy-ask .af{padding:9px 11px;border-top:1px solid ${B};display:flex;flex-direction:column;gap:6px;flex:none}
.xhy-ask .af .row{display:flex;gap:6px;align-items:flex-end}
.xhy-ask textarea{flex:1;min-height:38px;max-height:96px;resize:none;padding:8px 10px;border-radius:9px;border:1px solid ${B};
  background:${L1};outline:none;font-size:12.5px;font-family:inherit;line-height:1.5;min-width:0}
.xhy-ask textarea:focus{border-color:${BRAND}}
.xhy-ask .hint{font-size:10px;color:${T3};line-height:1.5}
.xhy-msg{display:flex;flex-direction:column;gap:3px;max-width:94%;min-width:0}
.xhy-msg.me{align-self:flex-end;align-items:flex-end}
.xhy-msg .bub{padding:8px 11px;border-radius:11px;font-size:12.5px;line-height:1.65;background:${L2};
  border:1px solid ${B};word-break:break-word;white-space:pre-wrap;min-width:0}
.xhy-msg.me .bub{background:color-mix(in srgb,${BRAND} 12%,transparent);border-color:color-mix(in srgb,${BRAND} 35%,transparent)}
.xhy-msg.deg .bub{border-style:dashed;border-color:color-mix(in srgb,${WARN} 45%,transparent);background:color-mix(in srgb,${WARN} 7%,transparent)}
.xhy-msg .ctx{font-size:9.5px;color:${T3}}
.xhy-chips{display:flex;flex-wrap:wrap;gap:5px}
.xhy-chips button{font-size:10.5px;padding:3px 8px;border-radius:999px;border:1px solid ${B};background:${L1};color:${T2}}
.xhy-chips button:hover{color:${BRAND};border-color:color-mix(in srgb,${BRAND} 42%,transparent)}

/* 右栏 */
.xhy-aside{border-left:1px solid ${B};display:flex;flex-direction:column;min-height:0;overflow-y:auto;overflow-x:hidden;
  padding:13px 13px 20px;gap:10px}
.xhy-aside h3{margin:0 0 2px;font-size:11px;letter-spacing:.05em;color:${T2}}
.xhy-note{border:1px solid ${B};border-left:3px solid ${WARN};border-radius:7px;padding:8px 10px;background:${L1};
  font-size:11.5px;color:${T2};line-height:1.7;word-break:break-word}
.xhy-note b{color:${T1}}
.xhy-redlines{display:flex;flex-wrap:wrap;gap:5px}
.xhy-redlines span{font-size:10.5px;padding:1px 6px;border-radius:5px;color:${ERR};
  background:color-mix(in srgb,${ERR} 9%,transparent);border:1px solid color-mix(in srgb,${ERR} 30%,transparent)}

.xhy-empty{padding:22px 12px;text-align:center;color:${T3};font-size:12.5px;line-height:1.7}
.xhy-muted{color:${T3}}
.xhy-err-line{border:1px solid color-mix(in srgb,${ERR} 45%,transparent);background:color-mix(in srgb,${ERR} 7%,transparent);
  border-radius:8px;padding:8px 11px;font-size:12px;line-height:1.6;color:${T1};word-break:break-word}
.xhy-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}

/* ==== 商机课题：生命周期原型对齐 ==== */
.xhy-main{flex:1;min-width:0;min-height:0}
.xhy-root .xhy-btn{display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:8px;font-size:13px;
  border:1px solid ${B};background:${L1};color:${T1};white-space:nowrap;cursor:pointer;transition:background .12s}
.xhy-root .xhy-btn:hover:not(:disabled){background:${L2}}
.xhy-root .xhy-btn.primary{background:${BRAND};border-color:${BRAND};color:#fff;font-weight:600}
.xhy-root .xhy-btn.primary:hover:not(:disabled){background:${BRAND};filter:brightness(1.06)}
.xhy-root .xhy-btn.danger{background:${ERR};border-color:${ERR};color:#fff;font-weight:600}
.xhy-root .xhy-btn.on{border-color:${BRAND};color:${BRAND};background:color-mix(in srgb,${BRAND} 10%,transparent);font-weight:600}
.xhy-root .xhy-btn.sm{padding:2px 9px;font-size:11.5px}
.xhy-root .xhy-btn:disabled{opacity:.5;cursor:default}
.xhy-root .xhy-iconbtn{border:1px solid ${B};background:${L1};color:${T2};padding:0}
.xhy-root .xhy-iconbtn:hover{background:${L2};color:${T1}}
.xhy-root .xhy-topic{padding:8px 10px;border:0;background:transparent}
.xhy-root .xhy-topic:hover{background:${L1}}
.xhy-root .xhy-topic.active{background:${L1}}
.xhy-root .xhy-stage{padding:9px 12px 11px;border:0;background:transparent}
.xhy-root .xhy-stage.on{background:transparent}
.xhy-topbar{height:48px;padding:0 16px;gap:10px;background:${L1}}
.xhy-brand{gap:6px;font-size:14px}
.xhy-top-tag{display:inline-flex;align-items:center;padding:0 7px;border-radius:999px;font-size:11px;line-height:18px;background:${L2};color:${T2};white-space:nowrap}
.xhy-st{font-size:12px;color:${T2};display:inline-flex;align-items:center;gap:6px;white-space:nowrap;min-width:0;overflow:hidden;text-overflow:ellipsis}
.xhy-dot{width:7px;height:7px;border-radius:50%;background:${OK};display:inline-block;flex:none}
.xhy-dot.warn{background:${WARN}}
.xhy-dot.err{background:${ERR}}
.xhy-btn.sm{padding:2px 9px;font-size:11.5px}
.xhy-body{grid-template-columns:260px minmax(0,1fr)}
.xhy-root.compact .xhy-body{grid-template-columns:220px minmax(0,1fr)}
.xhy-rail{background:${L2};border-right:1px solid ${B};display:flex;flex-direction:column;min-height:0;min-width:0}
.xhy-flt{display:flex;gap:4px;padding:10px 10px 6px;flex-wrap:wrap;flex:none}
.xhy-flt button{border:1px solid ${B};background:${L1};border-radius:999px;padding:2px 9px;font-size:11.5px;color:${T2};line-height:1.55}
.xhy-flt button.on{background:${BRAND};border-color:${BRAND};color:#fff}
.xhy-tlist{flex:1;min-height:0;overflow:auto;padding:4px 8px 12px;display:flex;flex-direction:column;gap:3px}
.xhy-topic{border:0;background:transparent;text-align:left;border-radius:9px;padding:8px 10px;display:flex;flex-direction:column;gap:3px;width:100%;min-width:0}
.xhy-topic:hover{background:${L1}}
.xhy-topic.active{background:${L1};box-shadow:inset 0 0 0 1px ${B}}
.xhy-topic .tn{font-weight:600;font-size:13px;color:${T1};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left}
.xhy-topic .tm{display:flex;gap:6px;align-items:center;font-size:11px;color:${T3};flex-wrap:wrap;text-align:left}
.xhy-tfoot{padding:10px 14px;border-top:1px solid ${B};font-size:11px;color:${T3};flex:none;line-height:1.6}
.xhy-head{padding:14px 20px 0;background:${L1};border-bottom:1px solid ${B};flex:none;min-width:0}
.xhy-head .need{font-size:16px;font-weight:650;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.xhy-head .sub{margin-top:4px;font-size:12px;color:${T2};display:flex;gap:12px;flex-wrap:wrap}
.xhy-head .sub b{color:${T1};font-weight:600}
.xhy-stages{display:flex;gap:2px;margin-top:2px;padding:12px 0 0;overflow-x:auto;overflow-y:hidden;border-bottom:0}
.xhy-stage{position:relative;border:0;background:transparent;padding:9px 12px 11px;font-size:13px;color:${T2};white-space:nowrap;display:flex;align-items:center;gap:6px;border-radius:0}
.xhy-stage:hover{color:${T1}}
.xhy-stage .n{width:18px;height:18px;border-radius:50%;display:grid;place-items:center;font-size:10.5px;border:1px solid ${B};color:${T3};flex:none}
.xhy-stage.done .n{background:${OK};border-color:${OK};color:#fff}
.xhy-stage.next .n{border-color:${BRAND};color:${BRAND}}
.xhy-stage.next:before{content:"建议下一步";position:absolute;top:-8px;left:50%;transform:translateX(-50%);font-size:9.5px;color:${BRAND};white-space:nowrap}
.xhy-stage.on{color:${T1};font-weight:600;background:transparent}
.xhy-stage.on:after{content:"";position:absolute;left:8px;right:8px;bottom:-1px;height:2px;border-radius:2px;background:${BRAND}}
.xhy-scroll{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:16px 20px 100px}
.xhy-wrap{max-width:1180px;margin:0 auto;display:flex;flex-direction:column;gap:14px;min-width:0}
.xhy-wrap>.xhy-panel{overflow:visible;padding:0;gap:11px;flex:none;min-height:0}
.xhy-wrap .xhy-tabs{padding:0;border-bottom:1px solid ${B}}
.xhy-wrap .xhy-ctabs{padding:0 !important}
.xhy-pcard{background:${L1};border:1px solid ${B};border-radius:12px;box-shadow:0 1px 2px rgba(16,20,32,.06);min-width:0}
.xhy-pcard .ph{display:flex;align-items:center;gap:8px;padding:10px 14px;border-bottom:1px solid ${B};flex-wrap:wrap;min-width:0}
.xhy-pcard .ph h3{margin:0;font-size:13px;font-weight:650;color:${T1}}
.xhy-pcard .pb{padding:12px 14px;min-width:0}
.xhy-pcard .pb.tight{padding:0}
.xhy-pq{font-size:11.5px;color:${T3};font-weight:400}
.xhy-grow{flex:1;min-width:4px}
.xhy-pgrid{display:grid;gap:10px}
.xhy-pgrid.g2{grid-template-columns:repeat(2,minmax(0,1fr))}
.xhy-pgrid.g3{grid-template-columns:repeat(3,minmax(0,1fr))}
.xhy-pgrid.g4{grid-template-columns:repeat(4,minmax(0,1fr))}
@media (max-width:1000px){.xhy-pgrid.g2{grid-template-columns:minmax(0,1fr)}}
.xhy-pnote{font-size:12px;color:${T2};background:${L2};border-radius:8px;padding:8px 10px;line-height:1.7;word-break:break-word}
.xhy-pnote.warn{background:color-mix(in srgb,${WARN} 12%,transparent);color:${WARN}}
.xhy-pnote b{color:${T1}}
.xhy-ptag{display:inline-flex;align-items:center;gap:3px;padding:0 7px;border-radius:999px;font-size:11px;line-height:18px;background:${L2};color:${T2};white-space:nowrap;flex:none}
.xhy-ptag.ok{background:color-mix(in srgb,${OK} 12%,transparent);color:${OK}}
.xhy-ptag.warn{background:color-mix(in srgb,${WARN} 14%,transparent);color:${WARN}}
.xhy-ptag.err{background:color-mix(in srgb,${ERR} 12%,transparent);color:${ERR}}
.xhy-ptag.alt{background:color-mix(in srgb,${ALT} 12%,transparent);color:${ALT}}
.xhy-ptag.brand{background:color-mix(in srgb,${BRAND} 12%,transparent);color:${BRAND}}
.xhy-pfield{display:grid;grid-template-columns:96px minmax(0,1fr);gap:8px;align-items:start;padding:6px 0}
.xhy-pfield>label,.xhy-pfield>.pl{font-size:12px;color:${T2};padding-top:5px}
.xhy-pfield input,.xhy-pfield select{box-sizing:border-box;padding:5px 8px;border-radius:7px;border:1px solid ${B};background:${L1};color:${T1};font-size:12.5px;max-width:100%}
.xhy-pfield .val{font-size:12.5px;color:${T1};padding-top:3px;word-break:break-word}
.xhy-pchips{display:flex;gap:5px;flex-wrap:wrap;align-items:center}
.xhy-pchip{display:inline-flex;align-items:center;gap:4px;border:1px solid ${B};border-radius:999px;padding:1px 4px 1px 9px;font-size:12px;background:${L1};color:${T1};line-height:1.6}
.xhy-pchip b{font-weight:400;color:${T3};cursor:pointer;padding:0 4px}
.xhy-pchip b:hover{color:${ERR}}
.xhy-pchip.add{border-style:dashed;color:${T3};padding:1px 9px;cursor:pointer;background:transparent}
.xhy-pchip.add input{width:84px;border:0;padding:0 2px;font-size:12px;background:transparent;outline:none;color:${T1}}
.xhy-pbar{height:6px;border-radius:3px;background:${L2};overflow:hidden}
.xhy-pbar>i{display:block;height:100%;background:${BRAND};border-radius:3px;transition:width .3s}
.xhy-psteps{display:flex;flex-direction:column;gap:10px}
.xhy-pstep{display:grid;grid-template-columns:22px minmax(0,1fr) auto;gap:10px;align-items:start}
.xhy-pstep .ic{width:22px;height:22px;border-radius:50%;display:grid;place-items:center;font-size:11px;color:#fff;background:${T3};flex:none}
.xhy-pstep.done .ic{background:${OK}}
.xhy-pstep.run .ic{background:${BRAND}}
.xhy-pstep b{font-weight:600;color:${T1}}
.xhy-pstep .sm{font-size:11.5px;color:${T3};line-height:1.6}
.xhy-pstep .rt{font-size:11.5px;color:${T3};white-space:nowrap}
.xhy-pseg{display:inline-flex;border:1px solid ${B};border-radius:8px;overflow:hidden}
.xhy-pseg button{border:0;background:${L1};padding:4px 12px;font-size:12px;color:${T2};border-right:1px solid ${B};border-radius:0}
.xhy-pseg button:last-child{border-right:0}
.xhy-pseg button.on{background:color-mix(in srgb,${BRAND} 10%,transparent);color:${BRAND};font-weight:600}
.xhy-ptable{width:100%;border-collapse:collapse;font-size:12.5px}
.xhy-ptable th{text-align:left;font-weight:600;color:${T2};font-size:11.5px;padding:7px 8px;border-bottom:1px solid ${B};white-space:nowrap}
.xhy-ptable td{padding:7px 8px;border-bottom:1px solid ${B};vertical-align:top}
.xhy-ptable tr:last-child td{border-bottom:0}
.xhy-ptable .rnum{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.xhy-ptable tr.click{cursor:pointer}
.xhy-ptable tr.click:hover td{background:color-mix(in srgb,${BRAND} 8%,transparent)}
.xhy-ptable select,.xhy-ptable input[type=text]{box-sizing:border-box;padding:3px 6px;border-radius:6px;border:1px solid ${B};background:${L1};color:${T1};font-size:12px}
.xhy-ptable input[type=checkbox]{margin:3px 0 0}
.xhy-ptable .muted{color:${T3}}
.xhy-ptable .sm{font-size:11.5px}
.xhy-scrim{position:absolute;inset:0}
.xhy-drawer{position:absolute;top:0;right:0;bottom:0;background:${L1};width:min(520px,96vw)}
.xhy-drawer .dhd h3{flex:1}
.xhy-drawer .dbd{gap:14px}
.xhy-tagrow{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.xhy-h4{margin:0 0 6px;font-size:12px;color:${T2};font-weight:600}
.xhy-kv4{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.xhy-kv4>div{background:${L2};border-radius:8px;padding:6px 8px;min-width:0}
.xhy-kv4 span{display:block;font-size:10.5px;color:${T3}}
.xhy-kv4 b{font-size:14px;font-variant-numeric:tabular-nums;color:${T1}}
.xhy-seller{border:1px solid ${B};border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:5px;min-width:0}
.xhy-seller .h{display:flex;align-items:center;gap:8px;min-width:0}
.xhy-seller.click{cursor:pointer}
.xhy-seller.click:hover{border-color:${BRAND}}
.xhy-seller .sm{font-size:11.5px;color:${T2};line-height:1.6;word-break:break-word}
.xhy-seller .sm>span{color:${T3}}
.xhy-pgrid.g5{grid-template-columns:repeat(5,minmax(0,1fr))}
@media (max-width:1100px){.xhy-pgrid.g5{grid-template-columns:repeat(3,minmax(0,1fr))}.xhy-pgrid.g3{grid-template-columns:minmax(0,1fr)}}
.xhy-pkpi{background:${L1};border:1px solid ${B};border-radius:12px;padding:10px 12px;min-width:0;cursor:pointer;text-align:left;display:flex;flex-direction:column;gap:3px;font:inherit;color:inherit}
.xhy-pkpi:hover{border-color:${BRAND}}
.xhy-pkpi .k{font-size:11.5px;color:${T3}}
.xhy-pkpi .v{font-size:20px;font-weight:700;color:${T1};font-variant-numeric:tabular-nums;line-height:1.3}
.xhy-pkpi .d{font-size:11px;color:${T3};overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.xhy-pkpi .d.up{color:${OK}}
.xhy-pkpi .d.down{color:${ERR}}
.xhy-pkpi.empty .v{color:${T3}}
.xhy-phist{display:flex;align-items:flex-end;gap:6px;height:130px;padding-top:4px}
.xhy-phist .col{flex:1;min-width:0;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:3px;border:0;background:transparent;padding:0;font:inherit;color:inherit}
.xhy-phist .col.click{cursor:pointer}
.xhy-phist .col.click:hover i{opacity:.75}
.xhy-phist .col i{display:block;width:70%;min-height:2px;background:${BRAND};border-radius:4px 4px 0 0}
.xhy-phist .col em{font-style:normal;font-size:11px;color:${T2};font-variant-numeric:tabular-nums}
.xhy-phist .col span{font-size:10.5px;color:${T3};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.xhy-pscore{display:flex;flex-direction:column;gap:10px}
.xhy-pscore .row{display:flex;justify-content:space-between;align-items:baseline;gap:8px;font-size:12.5px}
.xhy-pscore .ev{font-size:11.5px;color:${T3};margin-top:4px}
.xhy-face{width:28px;height:28px;border-radius:50%;display:grid;place-items:center;color:#fff;font-weight:700;font-size:12px;flex:none}
.xhy-pre{margin:0;white-space:pre-wrap;font:12px/1.7 inherit;color:${T2};background:${L2};border-radius:8px;padding:8px 10px;word-break:break-word}
.xhy-why-note{font-size:12px;color:${T2};background:${L2};border-radius:8px;padding:8px 10px;line-height:1.7;word-break:break-word}
.xhy-modal{position:absolute;background:${L1};width:min(760px,94vw);max-height:90vh}
.xhy-mhead{display:flex;align-items:center;gap:8px;padding:12px 16px;border-bottom:1px solid ${B};flex:none}
.xhy-mhead h3{margin:0;font-size:14px;flex:1}
.xhy-mbody{padding:14px 16px;display:flex;flex-direction:column;gap:12px;overflow-y:auto;min-height:0}
.xhy-mfoot{display:flex;justify-content:flex-end;gap:8px;align-items:center;padding:12px 16px;border-top:1px solid ${B};flex:none;flex-wrap:wrap}
.xhy-mfoot .note{margin-right:auto;font-size:11.5px;color:${T3}}
.xhy-verdict{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.xhy-verdict button{border:1.5px solid ${B};background:${L1};border-radius:12px;padding:12px;text-align:left;display:flex;flex-direction:column;gap:3px;font:inherit;color:${T1};cursor:pointer}
.xhy-verdict button b{font-size:15px}
.xhy-verdict button span{font-size:11.5px;color:${T3}}
.xhy-verdict button.on.go{border-color:${OK};background:color-mix(in srgb,${OK} 10%,transparent)}
.xhy-verdict button.on.watch{border-color:${WARN};background:color-mix(in srgb,${WARN} 10%,transparent)}
.xhy-verdict button.on.drop{border-color:${ERR};background:color-mix(in srgb,${ERR} 10%,transparent)}
.xhy-ptextarea{box-sizing:border-box;width:100%;resize:vertical;padding:7px 9px;border-radius:8px;border:1px solid ${B};background:${L1};color:${T1};font:inherit;font-size:12.5px}
.xhy-bubble{background:${L2};border-radius:10px;padding:8px 10px;line-height:1.7;font-size:12.5px;display:flex;flex-direction:column;gap:3px;word-break:break-word}
.xhy-plan{border:1px solid ${B};border-radius:10px;padding:10px 12px;background:${L1};display:flex;flex-direction:column;gap:6px;cursor:pointer;min-width:0}
.xhy-plan.on{border-color:${BRAND};box-shadow:0 0 0 2px color-mix(in srgb,${BRAND} 18%,transparent)}
.xhy-plan pre{margin:0;white-space:pre-wrap;font:12px/1.7 inherit;color:${T2};max-height:210px;overflow:auto;word-break:break-word}
.xhy-diff.better{color:${OK}}
.xhy-diff.worse{color:${ERR}}
.xhy-ruleform{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:8px;border:1px dashed ${B};border-radius:8px}
.xhy-ruleform select,.xhy-ruleform input[type=text]{box-sizing:border-box;padding:4px 6px;border-radius:6px;border:1px solid ${B};background:${L1};color:${T1};font-size:12px;max-width:150px}
`

    /** 注入样式；内容变化时覆盖旧节点（热更新客户端包时不残留旧样式） */
    function ensureCss() {
      if (typeof document === 'undefined') return
      const prev = document.getElementById(CSS_ID)
      if (prev && prev.textContent === CSS) return
      const style = prev || document.createElement('style')
      style.id = CSS_ID
      style.textContent = CSS
      if (!prev) document.head.appendChild(style)
    }

    /* ============================================================
       5. 图标（1.7 描边，随 currentColor）
       ============================================================ */

    function svg(size, children) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.8,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
          focusable: 'false',
          style: { display: 'block', flex: 'none' },
        },
        children,
      )
    }

    const IcoCopy = () =>
      svg(12, [
        h('rect', { key: 'a', x: 9, y: 9, width: 11, height: 11, rx: 2 }),
        h('path', { key: 'b', d: 'M5 15V5a2 2 0 0 1 2-2h10' }),
      ])
    // 图标既可能被当组件用 h(IcoPlus, { size })，也可能被直接调用 IcoPlus(12)，两种都兼容
    const iconSize = (v, d) => (typeof v === 'number' ? v : v && typeof v.size === 'number' ? v.size : d)
    const IcoPlus = (p) => svg(iconSize(p, 12), h('path', { d: 'M12 5v14M5 12h14' }))
    const IcoX = (p) => svg(iconSize(p, 14), h('path', { d: 'M6 6l12 12M18 6 6 18' }))
    const IcoEdit = () =>
      svg(12, [h('path', { key: 'a', d: 'M4 20h4l10-10-4-4L4 16v4z' })])
    const IcoTrash = () =>
      svg(12, [
        h('path', { key: 'a', d: 'M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13' }),
      ])
    const IcoBell = () =>
      svg(15, [
        h('path', { key: 'a', d: 'M18 16v-5a6 6 0 1 0-12 0v5l-2 2h16l-2-2z' }),
        h('path', { key: 'b', d: 'M10 20a2 2 0 0 0 4 0' }),
      ])
    const IcoSearch = () =>
      svg(13, [
        h('circle', { key: 'a', cx: 11, cy: 11, r: 7 }),
        h('path', { key: 'b', d: 'm20 20-3.5-3.5' }),
      ])
    const IcoSpark = () =>
      svg(14, [
        h('path', { key: 'a', d: 'M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6 16.3 7.7M7.7 16.3l-2.1 2.1' }),
      ])
    const IcoImage = () =>
      svg(26, [
        h('rect', { key: 'a', x: 3, y: 4, width: 18, height: 16, rx: 2 }),
        h('circle', { key: 'b', cx: 8.5, cy: 9.5, r: 1.6 }),
        h('path', { key: 'c', d: 'm4 17 5-4 4 3 3-2 4 3' }),
      ])

    /* ============================================================
       6. 叶子组件
       ============================================================ */

    function Tag({ type, children }) {
      return h('span', { className: `xhy-tag ${type === 'keyword' ? 'kw' : type === 'item' ? 'item' : 'seller'}` },
        children || TYPE_LABEL[type] || type || '—')
    }

    function ScoreMini({ score, partial }) {
      const tone = scoreTone(score)
      const n = num(score)
      return h(
        'span',
        { className: 'xhy-mini', title: partial ? '样本不足：权重和 < 100，机会分为部分计算' : '机会分 0–100' },
        h('span', { className: 'bar' },
          h('i', { className: tone === 'ok' ? '' : tone, style: { width: `${clamp01((n === null ? 0 : n) / 100) * 100}%` } })),
        h('b', null, n === null ? '—' : String(Math.round(n))),
        partial ? h('span', { className: 'xhy-tag seller' }, '样本不足') : null,
      )
    }

    function CopyIconBtn({ text, label, title }) {
      if (!text) return null
      return h(
        'button',
        {
          type: 'button',
          className: 'xhy-cp',
          'data-copy': String(text),
          'data-copy-label': label || '已复制',
          title: title || label || '复制',
          'aria-label': title || label || '复制',
          onClick: (ev) => ev.stopPropagation(),
        },
        h(IcoCopy, null),
      )
    }

    function CopyTextBtn({ text, label }) {
      return h(
        'button',
        {
          type: 'button',
          className: 'xhy-copytxt',
          'data-copy': String(text === null || text === undefined ? '' : text),
          'data-copy-label': label || '复制',
          title: label || '复制',
        },
        h(IcoCopy, null),
        label || '复制',
      )
    }

    function Spark({ values, width, height, tone }) {
      const w = width || 132
      const ht = height || 30
      const series = (values || []).map(num)
      const pts = []
      series.forEach((v, i) => {
        if (v !== null) pts.push({ i, v })
      })
      if (pts.length < 2) {
        return h('span', { style: { fontSize: '10.5px', color: T3 } }, pts.length ? '单点' : '无数据')
      }
      const min = Math.min.apply(null, pts.map((p) => p.v))
      const max = Math.max.apply(null, pts.map((p) => p.v))
      const span = max - min || 1
      const step = w / (series.length - 1)
      const points = pts
        .map((p) => {
          const x = p.i * step
          const y = ht - ((p.v - min) / span) * (ht - 5) - 2.5
          return `${x.toFixed(1)},${y.toFixed(1)}`
        })
        .join(' ')
      return h(
        'svg',
        { width: w, height: ht, viewBox: `0 0 ${w} ${ht}`, className: 'xhy-num', style: { display: 'block', overflow: 'visible' } },
        h('polyline', {
          points,
          fill: 'none',
          stroke: tone || BRAND,
          strokeWidth: 1.7,
          strokeLinejoin: 'round',
          strokeLinecap: 'round',
        }),
      )
    }

    /* ============================================================
       7. 趋势 / 价格带
       ============================================================ */

    function TrendChart({ trend, hint }) {
      const rows = Array.isArray(trend) ? trend : []
      const pricePts = rows
        .map((r, i) => ({ i, v: num(r && r.priceMedian) }))
        .filter((p) => p.v !== null)
      const supplyPts = rows
        .map((r, i) => ({ i, v: num(r && r.supply) }))
        .filter((p) => p.v !== null)
      if (pricePts.length < 2 && supplyPts.length < 2) {
        return h(
          'div',
          { className: 'xhy-empty' },
          hint || '只有 1 天快照，趋势线画不出来',
          h('div', { style: { fontSize: '11.5px', marginTop: '4px' } }, '再采一天就有环比；这里不插值、不补 0。'),
        )
      }
      const W = 560
      const H = 158
      const padL = 8
      const padR = 8
      const padT = 24
      const padB = 22
      const n = Math.max(rows.length, 2)
      const x = (i) => padL + (i * (W - padL - padR)) / (n - 1)
      const pVals = pricePts.map((p) => p.v)
      const sVals = supplyPts.map((p) => p.v)
      const pMax = (pVals.length ? Math.max.apply(null, pVals) : 1) * 1.25 || 1
      const sMax = (sVals.length ? Math.max.apply(null, sVals) : 1) * 1.18 || 1
      const yP = (v) => padT + (1 - v / pMax) * (H - padT - padB)
      const yS = (v) => padT + (1 - v / sMax) * (H - padT - padB)
      const line = (pts, f) => pts.map((p) => `${x(p.i).toFixed(1)},${f(p.v).toFixed(1)}`).join(' ')
      const area =
        supplyPts.length >= 2
          ? `M${x(supplyPts[0].i).toFixed(1)},${H - padB} ` +
            supplyPts.map((p) => `L${x(p.i).toFixed(1)},${yS(p.v).toFixed(1)}`).join(' ') +
            ` L${x(supplyPts[supplyPts.length - 1].i).toFixed(1)},${H - padB} Z`
          : ''
      const grid = [0, 0.5, 1].map((r, i) => {
        const y = padT + r * (H - padT - padB)
        return h('line', { key: `g${i}`, x1: padL, x2: W - padR, y1: y, y2: y, stroke: B, strokeWidth: 1 })
      })
      const labels = []
      pricePts.forEach((p, idx) => {
        labels.push(h('circle', { key: `c${idx}`, cx: x(p.i), cy: yP(p.v), r: 3, fill: BRAND }))
        labels.push(
          h(
            'text',
            { key: `t${idx}`, x: x(p.i), y: yP(p.v) - 9, textAnchor: 'middle', fontSize: 10, fill: BRAND },
            money(p.v),
          ),
        )
      })
      supplyPts.forEach((p, idx) => {
        labels.push(
          h(
            'text',
            { key: `s${idx}`, x: x(p.i), y: Math.min(H - 4, yS(p.v) + 14), textAnchor: 'middle', fontSize: 10, fill: CHART2 },
            int(p.v),
          ),
        )
      })
      const firstDay = rows[0] && rows[0].day
      const lastDay = rows[rows.length - 1] && rows[rows.length - 1].day
      return h(
        'svg',
        {
          viewBox: `0 0 ${W} ${H}`,
          style: { width: '100%', height: '168px', display: 'block', overflow: 'visible' },
          role: 'img',
          'aria-label': '价格中位与供给量走势',
        },
        h(
          'defs',
          { key: 'defs' },
          h(
            'linearGradient',
            { id: 'xhyTrendFill', x1: '0', y1: '0', x2: '0', y2: '1' },
            h('stop', { offset: '0', stopColor: CHART2, stopOpacity: 0.26 }),
            h('stop', { offset: '1', stopColor: CHART2, stopOpacity: 0 }),
          ),
        ),
        grid,
        area ? h('path', { key: 'area', d: area, fill: 'url(#xhyTrendFill)' }) : null,
        supplyPts.length >= 2
          ? h('polyline', {
              key: 'sp',
              points: line(supplyPts, yS),
              fill: 'none',
              stroke: CHART2,
              strokeWidth: 2,
              strokeLinejoin: 'round',
            })
          : null,
        pricePts.length >= 2
          ? h('polyline', {
              key: 'pp',
              points: line(pricePts, yP),
              fill: 'none',
              stroke: BRAND,
              strokeWidth: 2.3,
              strokeLinejoin: 'round',
              strokeLinecap: 'round',
            })
          : null,
        labels,
        h('text', { key: 'd0', x: padL, y: H - 5, fontSize: 10, fill: T3 }, dayText(firstDay)),
        h('text', { key: 'd1', x: W - padR, y: H - 5, fontSize: 10, fill: T3, textAnchor: 'end' }, dayText(lastDay)),
      )
    }

    function PriceBand({ latest }) {
      const median = num(latest && latest.priceMedian)
      const p25 = num(latest && latest.priceP25)
      const p75 = num(latest && latest.priceP75)
      const min = num(latest && latest.priceMin)
      const max = num(latest && latest.priceMax)
      if (median === null && p25 === null && p75 === null) {
        return h('div', { className: 'xhy-empty' }, '没有价格分位数据')
      }
      const domainMax = Math.max((p75 || 0) * 2, (p25 || 0) * 4, 10)
      const pos = (v) => (num(v) === null ? 0 : Math.min(1, Math.max(0, Number(v) / domainMax)))
      const outlier = max !== null && max > domainMax * 1.2
      const mark = (v, text, brand, key) => {
        const r = pos(v)
        const align = r < 0.12 ? 'translateX(0)' : r > 0.88 ? 'translateX(-100%)' : 'translateX(-50%)'
        return h(
          'div',
          { key, className: brand ? 'xhy-band mark brand' : 'xhy-band mark', style: { left: `${(r * 100).toFixed(2)}%` } },
          h('span', { style: { transform: align } }, text),
        )
      }
      const lo = pos(p25)
      const hi = pos(p75)
      return h(
        'div',
        null,
        h(
          'div',
          { className: 'xhy-band' },
          h('div', { className: 'rail' }),
          h('div', { className: 'range', style: { left: `${lo * 100}%`, width: `${Math.max(0, hi - lo) * 100}%` } }),
          p25 !== null ? h('div', { key: 'p25', className: 'xhy-band mark', style: { left: `${lo * 100}%` } }, h('span', null, `P25 ${money(p25)}`)) : null,
          median !== null
            ? h('div', { key: 'md', className: 'xhy-band mark brand', style: { left: `${pos(median) * 100}%` } },
                h('span', { style: { transform: pos(median) < 0.12 ? 'translateX(0)' : pos(median) > 0.88 ? 'translateX(-100%)' : 'translateX(-50%)' } },
                  `中位 ${money(median)}`))
            : null,
          p75 !== null ? h('div', { key: 'p75', className: 'xhy-band mark', style: { left: `${hi * 100}%` } }, h('span', null, `P75 ${money(p75)}`)) : null,
          h('div', { className: 'scale' }, h('span', null, '¥0'), h('span', null, `¥${Math.round(domainMax)}`)),
        ),
        h(
          'div',
          { className: 'xhy-row', style: { marginTop: '6px', fontSize: '11px', color: T2 } },
          h('span', null, `最低 ${money(min)} / 中位 ${money(median)} / 最高 ${money(max)}`),
          outlier ? h('span', { style: { color: WARN } }, '· 最高值离群，标尺按 P75 缩放') : null,
          h(CopyTextBtn, {
            key: 'cp',
            label: '复制分位',
            text: `P25 ${money(p25)}｜中位 ${money(median)}｜P75 ${money(p75)}｜最低 ${money(min)}｜最高 ${money(max)}`,
          }),
        ),
      )
    }

    /* ============================================================
       8. 洞察（本地规则推导：每条都必须带可核对的数字）
       ============================================================ */

    function buildInsights(report, allReports) {
      const out = []
      if (!report) return out
      const subject = report.subject || {}
      const name = subject.name || report.keyword || '这个对象'
      const latest = report.latest || {}
      const prev = report.previous || {}
      const changes = report.changes || {}
      const days = num(report.days) || 0
      const q = report.dataQuality || {}
      const opp = report.opportunity || { score: null, partial: false, breakdown: [] }
      const dD = num(changes.wantDensity)
      const dP = num(changes.priceMedian)
      const dS = num(changes.supply)

      const evi = (arr) => arr.filter(Boolean)

      // 1) 需求 / 价格 / 供给 的三角关系
      if (dD !== null && dP !== null) {
        let tone = 'info'
        let title = ''
        let body = ''
        if (dD > 0 && dP < 0) {
          tone = 'ok'
          title = `${name}：需求在涨、价格在跌，还在抢量阶段`
          body = `想要密度 ${one(latest.wantDensity)}（环比 ${pct(dD)}），价格中位 ${money(latest.priceMedian)}（环比 ${pct(dP)}）${
            dS === null ? '' : `，供给 ${pct(dS)}`
          }。需求跑在价格前面，说明买家还在涌进来、卖家还没反应过来——这个窗口适合低价切入。`
        } else if (dD > 0 && dP > 0) {
          tone = 'warn'
          title = `${name}：价格在涨、需求也在涨，是真供不应求`
          body = `想要密度 ${one(latest.wantDensity)}（${pct(dD)}），价格中位 ${money(latest.priceMedian)}（${pct(dP)}）${
            dS === null ? '' : `，供给 ${pct(dS)}`
          }。卖家已经敢涨价、需求没掉——比「价格跌 + 密度涨」更健康，但也意味着低价位对手在变少。`
        } else if (dD <= 0) {
          tone = 'warn'
          title = `${name}：需求密度在回落，别在旺季尾巴上压库存`
          body = `想要密度 ${one(latest.wantDensity)}（${pct(dD)}），价格中位 ${money(latest.priceMedian)}（${pct(dP)}）。密度掉的时候提价会直接把转化打没；先看是不是季节性。`
        } else {
          tone = 'info'
          title = `${name}：需求与价格同向，看供给在哪一侧`
          body = `想要密度 ${one(latest.wantDensity)}（${pct(dD)}），价格中位 ${money(latest.priceMedian)}（${pct(dP)}）。单看这两个指标会误判，必须同时看供给。`
        }
        out.push({
          id: 'triangle',
          tone,
          title,
          body,
          why: '判据：密度↑ + 价格↓ + 供给平 = 抢量期；密度↑ + 价格↑ = 真供不应求；密度↓ 时任何提价都会先打掉转化。',
          evi: evi([
            `wantDensity=${one(latest.wantDensity)} (${pct(dD)})`,
            `priceMedian=${money(latest.priceMedian)} (${pct(dP)})`,
            dS === null ? null : `supply=${int(latest.supply)} (${pct(dS)})`,
          ]),
        })
      }

      // 2) 供给单日剧烈波动 = 索引噪声
      if (dS !== null && Math.abs(dS) >= 30) {
        const stable = dP !== null && Math.abs(dP) < 3
        out.push({
          id: 'supply-noise',
          tone: 'warn',
          title: `${name}：供给 ${pct(dS)} 的波动，先当成索引噪声`,
          body: `供给从 ${int(prev.supply)} 变成 ${int(latest.supply)}，但价格中位 ${
            dP === null ? '没有对比日' : `只动了 ${pct(dP)}`
          }。单看一天会得出「市场腰斩」的错误结论——判断供给要看连续 7 天的移动中位，不看单日。`,
          why: '判据：供给量单日波动 ≥ 30% 且价格/密度无同步变化 → 索引波动，不可作为决策依据。',
          evi: evi([
            `supply=${int(latest.supply)} (${pct(dS)})`,
            `priceMedian=${money(latest.priceMedian)}`,
            stable ? 'priceChange≈0' : null,
          ]),
        })
      }

      // 3) 价格带结构
      const p25 = num(latest.priceP25)
      const p50 = num(latest.priceMedian)
      const p75 = num(latest.priceP75)
      const pMax = num(latest.priceMax)
      if (p25 !== null && p50 !== null && p75 !== null && p50 > 0) {
        const width = (p75 - p25) / p50
        const outlier = pMax !== null && pMax > p75 * 3
        out.push({
          id: 'band',
          tone: width < 0.6 ? 'warn' : 'info',
          title:
            width < 0.6
              ? `${name}：价格挤在 ${money(p25)}–${money(p75)} 的窄带里，只能靠标题和主图差异化`
              : `${name}：价格带很宽（${money(p25)}–${money(p75)}），可以按档位选位`,
          body:
            `中间 50% 的商品卖 ${money(p25)}–${money(p75)}，中位 ${money(p50)}，区间宽度约为中位的 ${(width * 100).toFixed(0)}%。` +
            (width < 0.6
              ? '价格没有腾挪空间，谁的主图/标题更像「能交付的那个」谁拿单。'
              : '档位分层清楚：低价档抢流量，高价档卖交付，别卡在中间既没流量也没溢价。') +
            (outlier ? ` 另有 ${money(pMax)} 的离群样本，中位不受影响，但别拿它当定价锚。` : ''),
          why: '判据：(P75 − P25) ÷ 中位 < 0.6 = 同质化竞争；> 1.5 = 档位分层明显；最大值 > 3×P75 视为离群。',
          evi: evi([
            `priceP25=${money(p25)}`,
            `priceMedian=${money(p50)}`,
            `priceP75=${money(p75)}`,
            outlier ? `priceMax=${money(pMax)}` : null,
          ]),
        })
      }

      // 4) 机会分拆解
      const bd = Array.isArray(opp.breakdown) ? opp.breakdown.filter((x) => x && num(x.score) !== null) : []
      if (num(opp.score) !== null && bd.length) {
        const sorted = bd.slice().sort((a, b) => num(b.score) - num(a.score))
        const best = sorted[0]
        const worst = sorted[sorted.length - 1]
        const weightSum = bd.reduce((s, x) => s + (num(x.weight) || 0), 0)
        out.push({
          id: 'score',
          tone: opp.partial ? 'warn' : num(opp.score) >= 60 ? 'ok' : num(opp.score) >= 40 ? 'info' : 'err',
          title: `机会分 ${Math.round(num(opp.score))}：${
            opp.partial ? '样本不足下的部分分' : '三项加权'
          }，最强项是「${best.label || best.key}」`,
          body:
            `「${best.label || best.key}」得分 ${Math.round(num(best.score))}（权重 ${best.weight}），` +
            `「${worst.label || worst.key}」只有 ${Math.round(num(worst.score))}（权重 ${worst.weight}）。` +
            (weightSum < 100
              ? `当前只参与了 ${weightSum} 的权重，缺的项不补 0——所以这个分只能横向看趋势，不能当绝对门槛。`
              : '三项权重都参与了，结论可以横向比。'),
          why: '判据：权重和 < 100 → 部分分；缺的指标一律 null，不补 0、不插值。',
          evi: evi([
            `score=${Math.round(num(opp.score))}`,
            ...bd.map((x) => `${x.key}=${Math.round(num(x.score))}/w${x.weight}`),
          ]),
        })
      }

      // 5) 数据质量
      if (q.trendOk === false || q.minSampleOk === false || (Array.isArray(q.notes) && q.notes.length)) {
        out.push({
          id: 'quality',
          tone: 'muted',
          title: `${name}：数据质量有缺口，别把结论当铁律`,
          body: [
            `有效快照 ${days} 天。`,
            q.trendOk === false ? '趋势不足 2 天或单日样本过少，趋势线不给画。' : '',
            q.minSampleOk === false ? '样本商品数偏少，机会分标「样本不足」，排序时置底。' : '',
            Array.isArray(q.notes) && q.notes.length ? `备注：${q.notes.join('；')}` : '',
          ]
            .filter(Boolean)
            .join(' '),
          why: '判据：天 < 2 或单日样本不足 → 不出趋势；样本不足 → 机会分 partial；缺指标显示「—」不补 0。',
          evi: evi([
            `days=${days}`,
            `trendOk=${q.trendOk === false ? 'false' : 'true'}`,
            `minSampleOk=${q.minSampleOk === false ? 'false' : 'true'}`,
            `sampled=${int(latest.sampled)}`,
          ]),
        })
      }

      // 6) 跨对象：同功能的两个词，密度/供给比谁更划算
      const peers = (allReports || [])
        .filter((r) => r && r.subject && r.subject.type === 'keyword' && num(r.latest && r.latest.supply) !== null)
        .map((r) => {
          const l = r.latest || {}
          const d = num(l.wantDensity)
          const s = num(l.supply)
          return {
            name: (r.subject && r.subject.name) || r.keyword || '—',
            density: d,
            supply: s,
            median: num(l.priceMedian),
            ratio: d !== null && s ? (d / s) * 1000 : null,
            self: r.subjectId === report.subjectId,
          }
        })
        .filter((x) => x.ratio !== null)
        .sort((a, b) => b.ratio - a.ratio)
      if (peers.length >= 2) {
        const best = peers[0]
        const selfRow = peers.find((x) => x.self)
        out.push({
          id: 'cross',
          tone: best.self ? 'ok' : 'info',
          title: best.self
            ? `${name}：密度/供给比在同批对象里最高，值得优先做标题主词`
            : `标题主词建议：${best.name} 的「密度/供给比」更高`,
          body:
            `密度 ÷ 供给 × 1000 = ${best.ratio.toFixed(2)}（${best.name}：密度 ${one(best.density)}、供给 ${int(best.supply)}）。` +
            (selfRow
              ? `当前对象是 ${selfRow.ratio.toFixed(2)}（密度 ${one(selfRow.density)}、供给 ${int(selfRow.supply)}）。`
              : '') +
            '同一个东西换个词描述，竞争和需求可能差好几倍——比值高的那个更适合做标题主词。',
          why: '判据：同一功能的多个搜索词，用「想要密度 ÷ 供给量」比较，比值高的竞争更小、需求更强。',
          evi: peers.slice(0, 3).map((x) => `${x.name}: density=${one(x.density)} / supply=${int(x.supply)}`),
        })
      }

      return out
    }

    /** 富文本：数字蓝、结论绿、风险红、样本提示黄。返回元素数组，调用方直接摊平 */
    /** 标题截断：超长补省略号，完整标题仍放在 title 属性里 */
    function shorten(text, n) {
      const s = String(text || '')
      return s.length > n ? s.slice(0, n) + '…' : s
    }

    function richText(text) {
      if (!text) return [String(text || '')]
      const out = []
      const push = (s, cls) => {
        if (!s) return
        out.push(cls ? h('span', { className: cls, key: 'r' + out.length }, s) : s)
      }
      const re = /([¥]?\d[\d,.]*(?:%|条|人|元)?)|(涨量阶段|抢量|值得试|可安心卖|偏低|低位|蓝海)|(红海|过热|腰斩|风险|红线|下滑|偏高|高位|不建议|禁商用)|(样本不足|索引波动|异常|缺数据|无法)/g
      let last = 0
      let m = re.exec(text)
      while (m !== null) {
        if (m.index > last) push(text.slice(last, m.index), '')
        if (m[1]) push(m[1], 'xhy-hl-num')
        else if (m[2]) push(m[2], 'xhy-hl-good')
        else if (m[3]) push(m[3], 'xhy-hl-bad')
        else if (m[4]) push(m[4], 'xhy-hl')
        last = m.index + m[0].length
        m = re.exec(text)
      }
      if (last < text.length) push(text.slice(last), '')
      return out.length ? out : [text]
    }

    function insightsToText(list) {
      return (list || [])
        .map((x) => `${x.title}\n${x.body}\n判据：${x.why}\n证据：${(x.evi || []).join(' / ')}`)
        .join('\n\n')
    }

    /* ============================================================
       9. 主面板
       ============================================================ */

    /* ============================================================
       商机课题（第 1 期）：课题列表 · 阶段导航 · 立题 · 采集 · 筛选 · 商品详情
       界面与操作对齐 docs/superpowers/prototypes/2026-12-18-xianyu-hunter-lifecycle-prototype.html
       ============================================================ */

    const T_STAGES = [
      { key: 'intake', label: '立题' },
      { key: 'collect', label: '采集' },
      { key: 'filter', label: '筛选' },
      { key: 'analyze', label: '分析' },
      { key: 'decide', label: '决策' },
      { key: 'plan', label: '方案' },
      { key: 'track', label: '跟踪' },
    ]
    const T_CLASS_META = {
      direct: { label: '直接竞品', tone: 'ok' },
      alternative: { label: '替代形态', tone: 'alt' },
      irrelevant: { label: '无关', tone: 'err' },
    }
    const T_FORM_LABEL = { resource: '虚拟资料', tool: '工具软件', service: '代办服务', other: '其他' }
    const T_CADENCE_LABEL = { daily: '每天复采', every3d: '每 3 天复采', off: '已停采' }
    const T_VERDICT_META = { go: { label: '做', tone: 'ok' }, watch: { label: '观望', tone: 'warn' }, drop: { label: '放弃', tone: 'err' } }
    const T_ROLE_META = { core: { label: '核心', tone: 'brand' }, adjacent: { label: '相邻', tone: 'alt' } }
    const T_JUDGE_LABEL = { ai: 'AI', rule: '规则', manual: '手动' }
    const T_MAX_KEYWORDS = 5
    const TOPIC_CSS = ''

    /** 顿号/逗号/换行分隔的文本 → 去空数组 */
    function splitList(text) {
      return String(text || '').split(/[、，,\n]+/).map((s) => s.trim()).filter(Boolean)
    }

    /** 错误对象 → 文案 */
    function errText(err) {
      return String((err && err.message) || err)
    }

    /** 软引导的「建议下一步」：只高亮，不拦截 */
    function suggestStage(topic) {
      if (!topic) return 'intake'
      if (!topic.latestDay) return 'collect'
      if (topic.counts && topic.counts.unjudged > 0) return 'filter'
      return 'analyze'
    }

    /** 阶段完成情况（软引导用）：从课题数据推导，不落盘 */
    function stageProgress(topic, stage) {
      const t = topic || {}
      const counts = t.counts || {}
      const total = (Number(counts.direct) || 0) + (Number(counts.alternative) || 0) + (Number(counts.irrelevant) || 0) + (Number(counts.unjudged) || 0)
      const days = Number(t.days) || 0
      const collected = Boolean(t.latestDay) || days > 0 || total > 0
      const judged = total > 0 && (Number(counts.unjudged) || 0) === 0
      const idx = T_STAGES.findIndex((s) => s.key === stage)
      const verdict = t.decision && t.decision.verdict
      return {
        intake: true,
        collect: collected,
        filter: collected && judged,
        analyze: idx > 3,
        decide: Boolean(verdict) || idx > 4,
        plan: idx > 5,
        track: false,
      }
    }

    /** 统一的小标签 */
    function PTag({ tone, children, title }) {
      return h('span', { className: `xhy-ptag${tone ? ` ${tone}` : ''}`, title }, children)
    }

    /** 关键字预检信息：优先用保存的 probe；老数据（迁移课题）按已采/已存在兜底 */
    function probeView(k) {
      if (k && k.probe && typeof k.probe === 'object') {
        return {
          ok: k.probe.ok === true,
          count: Number(k.probe.count) || 0,
          supply: k.probe.supply == null ? null : k.probe.supply,
          note: k.probe.note || '',
        }
      }
      if (k && (k.exists || k.latestDay)) {
        return { ok: true, count: Number(k.sampled) || 0, supply: null, note: '', exists: true }
      }
      return { ok: false, count: 0, supply: null, note: '待预检', pending: true }
    }

    function elapsedText(sec) {
      const n = Number(sec)
      if (!Number.isFinite(n) || n < 0) return ''
      if (n < 60) return `${Math.round(n)} 秒`
      const m = Math.floor(n / 60)
      const s = Math.round(n % 60)
      return `${m} 分 ${String(s).padStart(2, '0')} 秒`
    }

    function faceColorOf(name) {
      const text = String(name || '?')
      const hue = [...text].reduce((a, c) => a + c.charCodeAt(0), 0) % 360
      return `hsl(${hue} 60% 50%)`
    }

    /* ---------------- 左栏：课题列表 ---------------- */

    function TopicRail({ topics, sel, loading, error, onPick }) {
      const [flt, setFlt] = useState('all')
      const filters = [['all', '全部'], ['none', '未决策'], ['go', '做'], ['watch', '观望'], ['drop', '放弃']]
      const list = topics.filter((t) => {
        const verdict = t.decision && t.decision.verdict
        if (flt === 'all') return true
        if (flt === 'none') return !verdict
        return verdict === flt
      })
      return h('aside', { className: 'xhy-rail' },
        h('div', { className: 'xhy-flt', role: 'tablist', 'aria-label': '按决策筛选课题' },
          filters.map(([key, label]) => h('button', {
            key,
            type: 'button',
            role: 'tab',
            'aria-selected': flt === key,
            className: flt === key ? 'on' : '',
            onClick: () => setFlt(key),
          }, label))),
        h('div', { className: 'xhy-tlist' },
          loading && !topics.length ? h('div', { className: 'xhy-empty' }, '读取课题…') : null,
          error ? h('div', { className: 'xhy-err-line', style: { margin: '6px 4px' } }, `课题读取失败：${error}`) : null,
          !loading && !error && !topics.length ? h('div', { className: 'xhy-empty' }, '还没有课题，点右上「+ 新课题」写一句需求') : null,
          !loading && !error && topics.length && !list.length ? h('div', { className: 'xhy-empty' }, '这个筛选下没有课题') : null,
          list.map((t) => {
            const verdictKey = t.decision && t.decision.verdict
            const verdict = verdictKey && T_VERDICT_META[verdictKey]
            const stg = (T_STAGES.find((s) => s.key === t.stage) || T_STAGES[0]).label
            const form = T_FORM_LABEL[(t.intent && t.intent.form) || 'other'] || T_FORM_LABEL.other
            const cadence = T_CADENCE_LABEL[t.cadence] || T_CADENCE_LABEL.daily
            return h('button', {
              key: t.id,
              type: 'button',
              'aria-pressed': t.id === sel,
              className: `xhy-topic${t.id === sel ? ' active' : ''}`,
              onClick: () => onPick(t.id),
            },
              h('span', { className: 'tn', title: t.need }, t.need),
              h('span', { className: 'tm' },
                verdict ? PTag({ tone: verdict.tone, children: verdict.label }) : PTag({ children: '未决策' }),
                h('span', null, `阶段：${stg}`),
                h('span', null, `机会分 ${t.score == null ? '—' : int(t.score)}`)),
              h('span', { className: 'tm' },
                h('span', null, form),
                h('span', null, `· ${cadence}`),
                t.migratedFrom ? h('span', null, '· 由旧关键词迁移') : null))
          })),
        h('div', { className: 'xhy-tfoot' }, '旧的关键词对象已自动迁移为单词课题，历史快照保留。'))
    }

    /* ---------------- 阶段导航 ---------------- */

    function StageNav({ topic, stage, onStage }) {
      const done = stageProgress(topic, stage)
      const nextKey = (T_STAGES.find((s) => !done[s.key]) || {}).key || ''
      return h('nav', { className: 'xhy-stages', role: 'tablist', 'aria-label': '课题阶段' },
        T_STAGES.map((s, i) => {
          const cls = [done[s.key] ? 'done' : '', s.key === nextKey ? 'next' : '', stage === s.key ? 'on' : ''].filter(Boolean).join(' ')
          return h('button', {
            key: s.key,
            type: 'button',
            role: 'tab',
            'aria-selected': stage === s.key,
            className: `xhy-stage${cls ? ` ${cls}` : ''}`,
            title: s.key === nextKey ? '建议下一步' : '',
            onClick: () => onStage(s.key),
          }, h('span', { className: 'n' }, done[s.key] ? '✓' : String(i + 1)), s.label)
        }))
    }

    /* ---------------- 意图卡（立题页与新建弹窗共用） ---------------- */

    /** 标签列表编辑器：可编辑时有 × 和「+ 添加」内联输入；展示时只读 */
    function ChipEditor({ value, editable, addLabel, onChange }) {
      const list = Array.isArray(value) ? value : []
      const [adding, setAdding] = useState(false)
      const [draft, setDraft] = useState('')
      if (!editable) {
        return h('div', { className: 'xhy-pchips' },
          list.length
            ? list.map((x, i) => h('span', { key: `${x}-${i}`, className: 'xhy-pchip' }, x))
            : h('span', { className: 'xhy-muted', style: { fontSize: '12px' } }, '—'))
      }
      const commit = () => {
        const parts = splitList(draft)
        const next = list.slice()
        for (const part of parts) {
          if (!next.some((x) => x === part)) next.push(part)
        }
        if (parts.length) onChange(next)
        setDraft('')
        setAdding(false)
      }
      return h('div', { className: 'xhy-pchips' },
        list.map((x, i) => h('span', { key: `${x}-${i}`, className: 'xhy-pchip' }, x,
          h('b', {
            role: 'button',
            tabIndex: 0,
            title: `移除 ${x}`,
            onClick: () => onChange(list.filter((_, j) => j !== i)),
            onKeyDown: (ev) => {
              if (ev.key === 'Enter' || ev.key === ' ') {
                ev.preventDefault()
                onChange(list.filter((_, j) => j !== i))
              }
            },
          }, '×'))),
        adding
          ? h('span', { className: 'xhy-pchip add' },
              h('input', {
                autoFocus: true,
                value: draft,
                placeholder: '输入后回车',
                onChange: (ev) => setDraft(ev.target.value),
                onBlur: commit,
                onKeyDown: (ev) => {
                  if (ev.key === 'Enter') {
                    ev.preventDefault()
                    commit()
                  } else if (ev.key === 'Escape') {
                    setDraft('')
                    setAdding(false)
                  }
                },
              }))
          : h('span', {
              className: 'xhy-pchip add',
              role: 'button',
              tabIndex: 0,
              onClick: () => setAdding(true),
              onKeyDown: (ev) => {
                if (ev.key === 'Enter' || ev.key === ' ') {
                  ev.preventDefault()
                  setAdding(true)
                }
              },
            }, `+ ${addLabel}`))
    }

    function IntentEditor({ intent, onChange, editable }) {
      const it = intent || {}
      const on = editable !== false
      const set = (patch) => onChange(Object.assign({}, it, patch))
      const field = (label, node) => h('div', { key: label, className: 'xhy-pfield' },
        h('label', null, label), node)
      const textVal = (key, placeholder) => on
        ? h('input', { type: 'text', value: it[key] || '', placeholder, onChange: (ev) => set({ [key]: ev.target.value }) })
        : h('div', { className: 'val' }, it[key] || '—')
      const objectsHint = (it.core && Array.isArray(it.objects) && it.objects.length >= 2)
        ? h('div', { className: 'xhy-muted', style: { fontSize: '11.5px', marginTop: '4px' } },
            `识别到 ${it.objects.length} 个对象共用后缀「${it.core}」，已分配给每个对象`)
        : null
      return h('div', { className: 'xhy-intent' },
        field('核心服务', textVal('core', '如：代发布')),
        field('同义说法', h(ChipEditor, {
          value: it.coreSynonyms || [],
          editable: on,
          addLabel: '同义词',
          onChange: (v) => set({ coreSynonyms: v }),
        })),
        field('服务对象', h('div', null,
          h(ChipEditor, {
            value: it.objects || [],
            editable: on,
            addLabel: '对象',
            onChange: (v) => set({ objects: v }),
          }),
          objectsHint)),
        field('商品形态', on
          ? h('div', null,
              h('select', { value: it.form || 'other', onChange: (ev) => set({ form: ev.target.value }) },
                Object.keys(T_FORM_LABEL).map((k) => h('option', { key: k, value: k }, T_FORM_LABEL[k])),
                T_FORM_LABEL[it.form] ? null : h('option', { value: it.form || 'other' }, T_FORM_LABEL.other)),
              h('span', { className: 'xhy-muted', style: { fontSize: '11.5px', marginLeft: '6px' } }, '决定方案模板与合规检查'))
          : h('div', { className: 'val' },
              h('span', null, T_FORM_LABEL[it.form] || T_FORM_LABEL.other),
              h('span', { className: 'xhy-muted', style: { fontSize: '11.5px', marginLeft: '6px' } }, '决定方案模板与合规检查'))),
        field('直接竞品标准', textVal('mustHave', '标题满足什么才算同一门生意')),
        field('替代形态', h(ChipEditor, {
          value: it.alternatives || [],
          editable: on,
          addLabel: '替代形态',
          onChange: (v) => set({ alternatives: v }),
        })),
        field('排除项', h(ChipEditor, {
          value: it.exclude || [],
          editable: on,
          addLabel: '排除词',
          onChange: (v) => set({ exclude: v }),
        })),
        field('目标买家', textVal('buyer', '谁会买')))
    }

    /* ---------------- 搜索词矩阵表 ---------------- */

    function KeywordTable({ keywords, editable, onChange }) {
      const list = Array.isArray(keywords) ? keywords : []
      const on = editable === true
      const patch = (i, p) => onChange(list.map((k, j) => (j === i ? Object.assign({}, k, p) : k)))
      return h('div', { style: { overflowX: 'auto', minWidth: 0 } },
        h('table', { className: 'xhy-ptable' },
          h('thead', null, h('tr', null,
            h('th', { style: { width: 28 } }),
            h('th', null, '搜索词'),
            h('th', null, '角色'),
            h('th', null, '理由'),
            h('th', null, '预检'),
            h('th', { className: 'rnum' }, '供给量'))),
          h('tbody', null, list.length
            ? list.map((k, i) => {
                const pv = probeView(k)
                const role = T_ROLE_META[k.role === 'adjacent' ? 'adjacent' : 'core']
                return h('tr', { key: `${k.word || ''}-${i}` },
                  h('td', null, h('input', {
                    type: 'checkbox',
                    checked: k.enabled !== false && (pv.ok || (pv.pending && on)),
                    disabled: !on || (!pv.ok && !pv.pending),
                    'aria-label': `启用 ${k.word || ''}`,
                    onChange: (ev) => patch(i, { enabled: ev.target.checked }),
                  })),
                  h('td', null, on
                    ? h('input', {
                        type: 'text',
                        value: k.word || '',
                        style: { width: 150 },
                        'aria-label': '搜索词',
                        onChange: (ev) => patch(i, { word: ev.target.value, probe: undefined, exists: undefined }),
                      })
                    : h('b', null, k.word || '—')),
                  h('td', null, PTag({ tone: role.tone, children: role.label })),
                  h('td', { className: 'sm muted' }, k.reason || '—'),
                  h('td', null,
                    pv.pending
                      ? PTag({ children: '待预检' })
                      : pv.ok
                        ? PTag({ tone: 'ok', children: `有货 · ${int(pv.count)} 条` })
                        : PTag({ tone: 'err', children: pv.note || '无货' })),
                  h('td', { className: 'rnum' }, pv.supply == null ? '—' : int(pv.supply)))
              })
            : h('tr', null, h('td', { colSpan: 6, className: 'muted sm', style: { textAlign: 'center', padding: '14px 8px' } }, '还没有搜索词')))))
    }

    /* ---------------- 新课题弹窗 ---------------- */

    function IntakeModal({ onClose, onCreated }) {
      const [need, setNeed] = useState('')
      const [step, setStep] = useState('input') // input | loading | confirm | saving
      const [draft, setDraft] = useState(null) // { mode, intent, keywords }
      const [error, setError] = useState('')
      const busy = step === 'loading' || step === 'saving'

      async function understand() {
        if (need.trim().length < 2) {
          setError('先写一句需求，至少 2 个字')
          return
        }
        setStep('loading')
        setError('')
        try {
          const data = await rpc('topics.understand', { need: need.trim() })
          setDraft({ mode: data.mode, intent: data.intent, keywords: data.keywords || [] })
          setStep('confirm')
        } catch (err) {
          setError(errText(err))
          setStep('input')
        }
      }

      async function create() {
        const keywords = (draft.keywords || []).filter((k) => String(k.word || '').trim())
        if (!keywords.some((k) => k.enabled !== false)) {
          setError('至少勾选一个搜索词')
          return
        }
        setStep('saving')
        setError('')
        try {
          const data = await rpc('topics.create', { need: need.trim(), intent: draft.intent, keywords })
          onCreated(data.topic)
        } catch (err) {
          setError(errText(err))
          setStep('confirm')
        }
      }

      let body = null
      let foot = null
      if (step === 'input') {
        body = h('div', { className: 'xhy-mbody' },
          h('div', { className: 'xhy-muted', style: { fontSize: '11.5px', lineHeight: 1.6 } },
            '输入一句需求或一个短词。长句会先由 AI 理解成结构化意图，再生成最多 5 个搜索词。'),
          h('textarea', {
            rows: 3,
            value: need,
            autoFocus: true,
            placeholder: '微信小程序、APP、网站代发布',
            style: { width: '100%', boxSizing: 'border-box', resize: 'vertical', padding: '7px 9px', borderRadius: 7, border: `1px solid ${B}`, background: L1, color: T1, font: 'inherit', fontSize: 13 },
            onChange: (ev) => setNeed(ev.target.value),
            onKeyDown: (ev) => {
              if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
                ev.preventDefault()
                understand()
              }
            },
          }),
          h('div', { className: 'xhy-muted', style: { fontSize: '11.5px' } },
            '示例：能自动回复买家的闲鱼工具 / 小红书下载 / 简历代写'),
          error ? h('div', { className: 'xhy-err-line' }, error) : null)
        foot = h('div', { className: 'xhy-mfoot' },
          h('button', { type: 'button', className: 'xhy-btn', onClick: onClose }, '取消'),
          h('button', { type: 'button', className: 'xhy-btn primary', onClick: understand }, '理解需求'))
      } else if (step === 'loading') {
        body = h('div', { className: 'xhy-mbody' },
          h('div', { className: 'xhy-psteps' },
            h('div', { className: 'xhy-pstep done' },
              h('span', { className: 'ic' }, '✓'),
              h('div', null, 'AI 理解需求：识别共享后缀、同义说法、形态'),
              h('span', null)),
            h('div', { className: 'xhy-pstep run' },
              h('span', { className: 'ic' }, '2'),
              h('div', null,
                '预检搜索词（每个词搜一次，约 10–30 秒）',
                h('div', { className: 'xhy-pbar', style: { marginTop: 6 } }, h('i', { style: { width: '60%' } }))),
              h('span', null))))
        foot = h('div', { className: 'xhy-mfoot' },
          h('button', { type: 'button', className: 'xhy-btn primary', disabled: true }, '预检中…'))
      } else if (draft) {
        body = h('div', { className: 'xhy-mbody' },
          draft.mode === 'rule'
            ? h('div', { className: 'xhy-pnote warn' },
                '模型不可用，以下由规则解析。请检查意图与搜索词，无货的词默认不勾选，可手动修改后再建立。')
            : null,
          h('div', { className: 'xhy-pcard' },
            h('div', { className: 'ph' },
              h('h3', null, '意图'),
              h('span', { className: 'xhy-pq' }, '都可以改')),
            h('div', { className: 'pb' }, h(IntentEditor, {
              intent: draft.intent,
              editable: true,
              onChange: (intent) => setDraft(Object.assign({}, draft, { intent })),
            }))),
          h('div', { className: 'xhy-pcard' },
            h('div', { className: 'ph' },
              h('h3', null, '搜索词'),
              h('span', { className: 'xhy-pq' }, '最多 5 个 · 默认只勾有货的')),
            h('div', { className: 'pb', style: { padding: '4px 8px' } }, h(KeywordTable, {
              keywords: draft.keywords,
              editable: true,
              onChange: (keywords) => setDraft(Object.assign({}, draft, { keywords })),
            }))),
          error ? h('div', { className: 'xhy-err-line' }, error) : null)
        foot = h('div', { className: 'xhy-mfoot' },
          h('span', { className: 'note' }, '建立后立即开始首轮采集（搜索 → 判定 → 详情，约 5 分钟）'),
          h('button', { type: 'button', className: 'xhy-btn', disabled: busy, onClick: onClose }, '取消'),
          h('button', { type: 'button', className: 'xhy-btn primary', disabled: busy, onClick: create },
            step === 'saving' ? '建立中…' : '建立课题并开始采集'))
      }
      return h(React.Fragment, null,
        h('div', { className: 'xhy-scrim', onClick: busy ? undefined : onClose }),
        h('div', { className: 'xhy-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': '新课题', style: { width: 'min(760px,94vw)' } },
          h('div', { className: 'xhy-mhead' },
            h('h3', null, '新课题'),
            h('button', { type: 'button', className: 'xhy-btn sm', disabled: busy, 'aria-label': '关闭', onClick: onClose }, '×')),
          body,
          foot))
    }

    /* ---------------- 1 立题 ---------------- */

    function IntakeStage({ topic, onSaved, onDeleted }) {
      const [intent, setIntent] = useState(topic.intent)
      const [keywords, setKeywords] = useState(topic.keywords)
      const [editing, setEditing] = useState(false)
      const [saving, setSaving] = useState(false)
      const [confirming, setConfirming] = useState(false)
      const [error, setError] = useState('')
      useEffect(() => {
        setIntent(topic.intent)
        setKeywords(topic.keywords || [])
        setError('')
        setConfirming(false)
      }, [topic.id, topic.updatedAt, topic.intentHash])

      async function save() {
        const list = (keywords || []).filter((k) => String(k.word || '').trim())
        if (!list.some((k) => k.enabled !== false)) {
          setError('至少勾选一个有货的搜索词')
          return
        }
        setSaving(true)
        setError('')
        try {
          const data = await rpc('topics.update', { id: topic.id, intent, keywords: list, probe: true })
          onSaved(data.topic)
          setEditing(false)
        } catch (err) {
          setError(errText(err))
        } finally {
          setSaving(false)
        }
      }

      async function remove() {
        try {
          await rpc('topics.delete', { id: topic.id })
          onDeleted()
        } catch (err) {
          setError(errText(err))
        }
      }

      const ruleNote = topic.intent && topic.intent.source === 'rule'
        ? h('div', { className: 'xhy-pnote warn' },
            `模型不可用：本课题意图由规则解析（按顿号拆段，末段的服务后缀「${(topic.intent && topic.intent.core) || topic.need}」补给前段）。同义说法、排除项为空，建议手动补充后重新判定。`)
        : null
      return h(React.Fragment, null,
        h('div', { className: 'xhy-pcard' },
          h('div', { className: 'ph' },
            h('h3', null, '需求原话'),
            h('span', { className: 'xhy-pq' }, '永不改写，作为整个课题的判断依据')),
          h('div', { className: 'pb' }, h('b', { style: { fontSize: 15 } }, topic.need))),
        ruleNote,
        h('div', { className: 'xhy-pgrid g2' },
          h('div', { className: 'xhy-pcard' },
            h('div', { className: 'ph' },
              h('h3', null, '结构化意图'),
              h('span', { className: 'xhy-pq' }, 'AI 理解 → 你可以改'),
              h('span', { className: 'xhy-grow' }),
              h('button', {
                type: 'button',
                className: 'xhy-btn sm',
                disabled: saving,
                onClick: editing ? save : () => setEditing(true),
              }, saving ? '保存中…' : editing ? '保存（判定缓存将失效并重判）' : '编辑')),
            h('div', { className: 'pb' }, h(IntentEditor, { intent, editable: editing, onChange: setIntent }))),
          h('div', { className: 'xhy-pcard' },
            h('div', { className: 'ph' },
              h('h3', null, '搜索词矩阵'),
              h('span', { className: 'xhy-pq' }, '最多 5 个 · 相邻需求单独统计')),
            h('div', { className: 'pb' },
              h(KeywordTable, { keywords, editable: editing, onChange: setKeywords }),
              h('div', { className: 'xhy-pnote', style: { marginTop: 10 } },
                '改词或改意图后点「保存」，会对新词重新预检，并按新意图重判全部样本。')))),
        error ? h('div', { className: 'xhy-err-line' }, error) : null,
        h('div', { className: 'xhy-row' },
          h('span', { style: { flex: 1 } }),
          confirming
            ? h(React.Fragment, null,
                h('span', { className: 'xhy-muted', style: { fontSize: 12 } }, '课题独占的搜索词会停止采集，快照保留'),
                h('button', { type: 'button', className: 'xhy-btn sm', onClick: () => setConfirming(false) }, '取消'),
                h('button', { type: 'button', className: 'xhy-btn sm danger', onClick: remove }, '确认删除'))
            : h('button', { type: 'button', className: 'xhy-btn sm', onClick: () => setConfirming(true) }, '删除课题')))
    }

    /* ---------------- 2 采集 ---------------- */

    /**
     * 课题采集任务：进入页面先恢复该课题最近一个任务；运行中每 1.5 秒轮询 topics.collectStatus，
     * 结束时回调 onFinished（刷新课题摘要）。
     * @returns {{ job: object|null, error: string, start: Function }}
     */
    function useTopicJob(topicId, onFinished) {
      const [job, setJob] = useState(null)
      const [error, setError] = useState('')
      const finishedRef = useRef(onFinished)
      finishedRef.current = onFinished
      // 每次切课题 / 发起新采集都递增；晚到的旧请求响应直接丢弃，避免覆盖当前任务
      const tokenRef = useRef(0)
      const startingRef = useRef(false)

      useEffect(() => {
        const token = ++tokenRef.current
        setJob(null)
        setError('')
        rpc('topics.collectStatus', { id: topicId })
          .then((res) => {
            if (tokenRef.current === token && res && res.job) setJob(res.job)
          })
          .catch(() => {})
        return () => { tokenRef.current += 1 }
      }, [topicId])

      const running = Boolean(job && job.status === 'running')
      const jobId = job && job.id
      useEffect(() => {
        if (!running) return undefined
        let alive = true
        let timer = 0
        let notified = false
        // 上一次请求结束再排下一次，避免慢请求叠在一起重复回调结束事件
        const tick = async () => {
          try {
            const res = await rpc('topics.collectStatus', { jobId })
            if (!alive) return
            if (res && res.job) {
              setJob(res.job)
              if (res.job.status !== 'running') {
                alive = false
                if (!notified && finishedRef.current) {
                  notified = true
                  finishedRef.current(res.job)
                }
                return
              }
            }
          } catch (err) {
            if (alive) setError(errText(err))
          }
          if (alive) timer = setTimeout(tick, 1500)
        }
        timer = setTimeout(tick, 1500)
        return () => { alive = false; clearTimeout(timer) }
      }, [running, jobId])

      async function start() {
        if (running || startingRef.current) return
        startingRef.current = true
        setError('')
        const token = ++tokenRef.current
        try {
          const res = await rpc('topics.collect', { id: topicId })
          if (tokenRef.current === token) setJob(res && res.job ? res.job : null)
        } catch (err) {
          if (tokenRef.current === token) setError(errText(err))
        } finally {
          startingRef.current = false
        }
      }
      return { job, error, start }
    }

    /** 详情步骤的说明文字：有任务时按本轮计划，否则按累计覆盖 */
    function detailStepText(job, detailCount, total) {
      const d = job && job.detail
      if (!d) return `首轮抓 Top 20 直接竞品详情（不足用替代形态补位），之后只抓新增 + Top5 复抓：已抓 ${int(detailCount)} / ${int(total)} 条`
      const round = d.round === 'first' ? '首轮' : `增量（新增 ${int(d.fresh)} 条 + 复抓 ${int(d.recheck)} 条）`
      return `${round}计划 ${int(d.planned)} 条：已抓 ${int(d.fetched)}，失败 ${int(d.failed)}`
    }

    /** 任务结束后的结果条：成功绿、部分失败黄、整轮失败红 */
    function collectResultNote(job) {
      const tone = job.status === 'ok' ? OK : job.status === 'partial' ? WARN : ERR
      const s = job.search || {}
      const d = job.detail
      const text = job.status === 'error'
        ? `采集失败：${job.error || '未知错误'}`
        : `完成：成功 ${int(s.okCount)} 个词，失败 ${int(s.failCount)} 个${d ? `；详情抓到 ${int(d.fetched)} / ${int(d.planned)} 条${d.error ? `（${d.error}）` : ''}` : ''}。下一步去「筛选」看三分类。`
      return h('div', { className: 'xhy-pnote', style: { background: `color-mix(in srgb,${tone} 10%,transparent)`, color: tone } }, text)
    }

    function CollectStage({ topic, onChanged, autoStart, onAutoStartDone }) {
      const { job, error: jobError, start } = useTopicJob(topic.id, () => onChanged())
      const [cadenceError, setError] = useState('')
      const error = jobError || cadenceError
      const autoRef = useRef(false)
      const busy = Boolean(job && job.status === 'running')
      const phase = busy ? job.phase : ''
      const result = job && job.status !== 'running' ? job : null
      const run = start

      useEffect(() => {
        if (!autoStart || autoRef.current) return
        autoRef.current = true
        if (onAutoStartDone) onAutoStartDone()
        run()
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [autoStart])

      async function setCadence(cadence) {
        try {
          await rpc('topics.update', { id: topic.id, cadence })
          onChanged()
        } catch (err) {
          setError(errText(err))
        }
      }

      const kws = (topic.keywords || []).filter((k) => k.enabled !== false)
      const counts = topic.counts || {}
      const stats = topic.stats || {}
      const total = (Number(counts.direct) || 0) + (Number(counts.alternative) || 0) + (Number(counts.irrelevant) || 0) + (Number(counts.unjudged) || 0)
      const judgedTotal = (Number(counts.direct) || 0) + (Number(counts.alternative) || 0) + (Number(counts.irrelevant) || 0)
      const allJudged = total > 0 && (Number(counts.unjudged) || 0) === 0
      const detailCount = Number(topic.detailCount) || 0
      const hasElapsed = kws.some((k) => Number.isFinite(Number(k.elapsedS)))
      const elapsedSum = kws.reduce((a, k) => a + (Number.isFinite(Number(k.elapsedS)) ? Number(k.elapsedS) : 0), 0)
      const detailPct = total > 0 ? Math.min(100, Math.round((detailCount / total) * 100)) : 0

      const searchDone = Boolean(topic.latestDay)
      const searchClass = busy && phase === 'search' ? 'run' : searchDone ? 'done' : ''
      const judgeClass = busy && phase === 'judge' ? 'run' : allJudged ? 'done' : ''
      const detailClass = busy && phase === 'detail' ? 'run' : detailCount > 0 ? 'done' : ''
      const jd = job && job.detail
      const detailBarPct = jd && jd.planned ? Math.min(100, Math.round(((jd.fetched + jd.failed) / jd.planned) * 100)) : detailPct

      return h(React.Fragment, null,
        h('div', { className: 'xhy-pcard' },
          h('div', { className: 'ph' },
            h('h3', null, '本轮采集'),
            h('span', { className: 'xhy-pq' }, '搜索 → 判定 → 详情，三步分开跑'),
            h('span', { className: 'xhy-grow' }),
            h('button', { type: 'button', className: 'xhy-btn sm', disabled: busy, onClick: run },
              busy ? '采集中…' : '立即复采')),
          h('div', { className: 'pb', style: { display: 'flex', flexDirection: 'column', gap: 10 } },
            h('div', { className: 'xhy-psteps' },
              h('div', { className: `xhy-pstep ${searchClass}` },
                h('span', { className: 'ic' }, searchDone && searchClass !== 'run' ? '✓' : '1'),
                h('div', null,
                  h('b', null, '搜索'), ` · ${int(kws.length)} 个词 × 30 条，多账号轮换${total ? `，跨词去重后 ${int(total)} 条` : ''}`,
                  h('div', { className: 'sm' }, '同账号两次请求随机间隔 8–15 秒')),
                h('span', { className: 'rt' }, hasElapsed ? elapsedText(elapsedSum) : (topic.latestDay ? dayText(topic.latestDay) : '—'))),
              h('div', { className: `xhy-pstep ${judgeClass}` },
                h('span', { className: 'ic' }, allJudged && judgeClass !== 'run' ? '✓' : '2'),
                h('div', null,
                  h('b', null, '判定'), ` · 按课题意图三分类：直接竞品 ${int(counts.direct || 0)} / 替代形态 ${int(counts.alternative || 0)} / 无关 ${int(counts.irrelevant || 0)}`,
                  h('div', { className: 'sm' },
                    `AI 判 ${int(stats.byAi || 0)} 条，规则兜底 ${int(stats.byRule || 0)} 条${stats.manual ? `，手动 ${int(stats.manual)} 条` : ''}${counts.unjudged ? `，待判定 ${int(counts.unjudged)} 条` : ''}`)),
                h('span', { className: 'rt' }, allJudged ? `${int(judgedTotal)} 条` : '')),
              h('div', { className: `xhy-pstep ${detailClass}` },
                h('span', { className: 'ic' }, detailClass === 'done' ? '✓' : '3'),
                h('div', null,
                  h('b', null, '详情'), ` · ${detailStepText(job, detailCount, total)}`,
                  h('div', { className: 'xhy-pbar', style: { marginTop: 6 } }, h('i', { style: { width: `${detailBarPct}%` } })),
                  h('div', { className: 'sm', style: { marginTop: 4 } },
                    '拿到：浏览量、想要、收藏、发布时间、服务已售与好评、卖家在售数 / 累计卖出 / 注册时间 / 好差评、正文、分类')),
                h('span', { className: 'rt' }, `覆盖 ${int(detailCount)} / ${int(total)}`))),
            result ? collectResultNote(result) : null,
            error ? h('div', { className: 'xhy-err-line' }, error) : null)),
        h('div', { className: 'xhy-pgrid g2' },
          h('div', { className: 'xhy-pcard' },
            h('div', { className: 'ph' }, h('h3', null, '各搜索词')),
            h('div', { className: 'pb', style: { overflowX: 'auto' } },
              h('table', { className: 'xhy-ptable' },
                h('thead', null, h('tr', null,
                  h('th', null, '搜索词'), h('th', null, '使用账号'),
                  h('th', { className: 'rnum' }, '搜到'), h('th', { className: 'rnum' }, '直接竞品'), h('th', null, '状态'))),
                h('tbody', null, kws.length
                  ? kws.map((k) => {
                      const kc = k.counts || {}
                      const done = Boolean(k.latestDay)
                      const elapsed = elapsedText(k.elapsedS)
                      return h('tr', { key: k.word },
                        h('td', null, k.word),
                        h('td', { className: 'sm muted' }, k.account ? `账号 ${k.account}` : '—'),
                        h('td', { className: 'rnum' }, done ? int(k.sampled == null ? 0 : k.sampled) : '—'),
                        h('td', { className: 'rnum' }, done ? int(kc.direct == null ? 0 : kc.direct) : '—'),
                        h('td', null, done
                          ? PTag({ tone: 'ok', children: `完成${elapsed ? ` · ${elapsed}` : ''}` })
                          : PTag({ tone: 'warn', children: '待采集' }))
                      )
                    })
                  : h('tr', null, h('td', { colSpan: 5, className: 'muted sm', style: { textAlign: 'center', padding: '14px 8px' } }, '没有启用的搜索词')))))),
          h('div', { className: 'xhy-pcard' },
            h('div', { className: 'ph' }, h('h3', null, '详情抓取策略')),
            h('div', { className: 'pb', style: { display: 'flex', flexDirection: 'column', gap: 8 } },
              h('div', { className: 'xhy-pnote' },
                h('b', null, '首轮'), '：按想要数抓 Top 20 直接竞品的详情，不足 20 条用替代形态补位。',
                h('br'),
                h('b', null, '之后每次复采'), '：只抓新出现的直接竞品（最多 20 条），再复抓想要数 Top 5 中今天还没抓过的；单品想要增量来自每次的搜索快照。',
                h('br'),
                h('b', null, '单条补抓'), '：商品详情里点「抓取详情」。'),
              h('div', { className: 'xhy-row' },
                PTag({ children: `详情覆盖率 ${int(detailCount)} / ${int(total)}` }),
                PTag({ children: '依赖详情的指标会标注覆盖率' })),
              h('div', { className: 'xhy-pnote' },
                '命中风控（滑块、验证）的账号自动冷却 30 分钟，换下一个账号重试；全部账号冷却时本轮暂停，已拿到的数据照常入库。')))))
    }

    /* ---------------- 3 筛选 ---------------- */

    function FilterStage({ topic, version, onOpenItem }) {
      const [cls, setCls] = useState('direct')
      const [state, setState] = useState({ loading: true, error: '', data: null })

      const load = useCallback(async () => {
        setState((s) => Object.assign({}, s, { loading: true, error: '' }))
        try {
          const data = await rpc('topics.items', { id: topic.id })
          setState({ loading: false, error: '', data })
        } catch (err) {
          setState({ loading: false, error: errText(err), data: null })
        }
      }, [topic.id])
      useEffect(() => { load() }, [load, topic.intentHash, version])

      async function rejudge(itemId, next) {
        try {
          await rpc('topics.judge', { id: topic.id, itemId, class: next })
          load()
        } catch (err) {
          setState((s) => Object.assign({}, s, { error: errText(err) }))
        }
      }

      const data = state.data
      const counts = (data && data.counts) || {}
      const items = data ? (data.items || []).filter((it) => it.class === cls) : []
      const intent = topic.intent || {}
      const bits = []
      if (intent.core) bits.push(`核心服务「${intent.core}」`)
      if (Array.isArray(intent.objects) && intent.objects.length) bits.push(`${intent.objects.length} 个服务对象`)
      bits.push('直接竞品标准', '排除项')
      const fromFormControl = (ev) => {
        const target = ev && ev.target
        return Boolean(target && typeof target.closest === 'function' && target.closest('select,input,textarea'))
      }
      const openRow = (ev, it) => {
        if (fromFormControl(ev)) return
        onOpenItem(it)
      }
      return h(React.Fragment, null,
        h('div', { className: 'xhy-pnote' },
          `判定依据是整个课题的意图（${bits.join(' + ')}），不是单个搜索词。替代形态单独统计，不混进核心指标。`),
        data && data.mode === 'rule'
          ? h('div', { className: 'xhy-pnote warn' }, '模型不可用，本次用规则判定；拿不准的放在「替代形态」里并写了「存疑」，配置模型后重新进入会升级为 AI 判定。')
          : null,
        state.error ? h('div', { className: 'xhy-err-line' }, state.error) : null,
        h('div', { className: 'xhy-pcard' },
          h('div', { className: 'ph' },
            h('div', { className: 'xhy-pseg', role: 'tablist', 'aria-label': '三分类' },
              Object.keys(T_CLASS_META).map((k) => h('button', {
                key: k,
                type: 'button',
                role: 'tab',
                'aria-selected': cls === k,
                className: cls === k ? 'on' : '',
                onClick: () => setCls(k),
              }, `${T_CLASS_META[k].label} ${int(counts[k] || 0)}`))),
            h('span', { className: 'xhy-grow' }),
            h('span', { className: 'xhy-pq' },
              `显示 ${int(items.length)} 条 · 点「改判」写入手工修正，重新采集不会冲掉`)),
          h('div', { className: 'pb tight' },
            state.loading && !data
              ? h('div', { className: 'xhy-empty' }, '判定中…')
              : data && !(data.items || []).length
                ? h('div', { className: 'xhy-empty' }, '还没有样本，先去「采集」跑一轮')
                : data && !items.length
                  ? h('div', { className: 'xhy-empty' }, '这个分类下暂无商品')
                  : data
                    ? h('div', { style: { overflowX: 'auto' } },
                        h('table', { className: 'xhy-ptable' },
                          h('thead', null, h('tr', null,
                            h('th', null, '标题'), h('th', { className: 'rnum' }, '价格'), h('th', { className: 'rnum' }, '想要'),
                            h('th', null, '卖家'), h('th', null, '命中词'), h('th', null, '判定理由'), h('th', null, ''))),
                          h('tbody', null, items.map((it) => {
                            const modeLabel = T_JUDGE_LABEL[it.judgeMode] || '规则'
                            return h('tr', {
                              key: it.itemId,
                              className: 'click',
                              tabIndex: 0,
                              onClick: (ev) => openRow(ev, it),
                              onKeyDown: (ev) => {
                                if (fromFormControl(ev)) return
                                if (ev.key === 'Enter' || ev.key === ' ') {
                                  ev.preventDefault()
                                  openRow(ev, it)
                                }
                              },
                            },
                              h('td', { style: { maxWidth: 360 } }, it.title || '—'),
                              h('td', { className: 'rnum' }, money(it.price)),
                              h('td', { className: 'rnum' }, it.want == null ? '—' : int(it.want)),
                              h('td', { className: 'sm' }, it.seller || '—'),
                              h('td', { className: 'sm muted' }, (it.keywords || []).join(' / ') || '—'),
                              h('td', { className: 'sm' },
                                `${it.reason || '—'} `,
                                PTag({ tone: it.judgeMode === 'ai' ? 'brand' : it.judgeMode === 'manual' ? 'alt' : '', children: modeLabel })),
                              h('td', null, h('select', {
                                value: it.class || 'direct',
                                'aria-label': '改判',
                                onClick: (ev) => ev.stopPropagation(),
                                onChange: (ev) => rejudge(it.itemId, ev.target.value),
                              }, Object.keys(T_CLASS_META).map((k) => h('option', { key: k, value: k }, T_CLASS_META[k].label)))))
                          }))))
                    : null)))
    }

    /* ---------------- 商品详情抽屉 ---------------- */

    /** 千分比/小数转化率 → 百分比文本 */
    function convText(v) {
      return v == null || !Number.isFinite(Number(v)) ? '—' : `${(Number(v) * 100).toFixed(1)}%`
    }
    /** 可空数字 → 千分位文本 */
    function intOr(v) {
      return v == null || !Number.isFinite(Number(v)) ? '—' : int(v)
    }

    /**
     * 商品详情抽屉。onBack 有值时显示「← 返回」（从分析抽屉点进来）；onOpenSeller 有值时卖家卡可点开同卖家列表。
     */
    function ItemDrawer({ topicId, itemId, onClose, onChanged, onBack, onOpenSeller }) {
      const [state, setState] = useState({ loading: true, error: '', data: null })
      const [fetching, setFetching] = useState(false)

      /** 单条补抓详情：后端同步跑采集器，返回刷新后的抽屉数据 */
      async function fetchDetail() {
        if (fetching) return
        setFetching(true)
        setState((s) => Object.assign({}, s, { error: '' }))
        try {
          const data = await rpc('topics.fetchDetail', { id: topicId, itemId })
          setState({ loading: false, error: '', data })
          if (onChanged) onChanged()
        } catch (err) {
          setState((s) => Object.assign({}, s, { error: `抓取详情失败：${errText(err)}` }))
        } finally {
          setFetching(false)
        }
      }

      const load = useCallback(async () => {
        setState((s) => Object.assign({}, s, { loading: true, error: '' }))
        try {
          setState({ loading: false, error: '', data: await rpc('topics.item', { id: topicId, itemId }) })
        } catch (err) {
          setState({ loading: false, error: errText(err), data: null })
        }
      }, [topicId, itemId])
      useEffect(() => { load() }, [load])

      async function rejudge(next) {
        try {
          await rpc('topics.judge', { id: topicId, itemId, class: next })
          await load()
          onChanged()
        } catch (err) {
          setState((s) => Object.assign({}, s, { error: errText(err) }))
        }
      }

      const d = state.data
      const it = (d && d.item) || {}
      const judge = (d && d.judge) || {}
      const cls = judge.class || it.class
      const meta = T_CLASS_META[cls] || null
      const mode = judge.mode || it.judgeMode || 'rule'
      const autoMeta = judge.auto ? T_CLASS_META[judge.auto.class] : null
      const okMode = mode === 'ai' ? ['brand', 'AI 判定'] : mode === 'manual' ? ['alt', '手动判定'] : ['', '规则判定']
      const seller = it.seller || '—'
      const dt = it.detail || null
      // 旧版快照只存过正文与分类：detail 为 null 但 detailFetched 为 true
      const legacyDetail = !dt && it.detailFetched === true
      const openSeller = onOpenSeller ? () => onOpenSeller(seller) : null
      const cell = (label, value) => h('div', null, h('span', null, label), h('b', null, value == null || value === '' ? '—' : value))
      const sellerBits = dt
        ? [
            dt.sellerItemCount != null ? `在售 ${int(dt.sellerItemCount)}` : '',
            dt.sellerSoldTotal != null ? `累计卖出 ${int(dt.sellerSoldTotal)}` : '',
            dt.sellerRegisterAt ? `${dayText(dt.sellerRegisterAt)} 注册` : '',
            dt.sellerGood != null ? `好评 ${int(dt.sellerGood)} / 差评 ${int(dt.sellerBad || 0)}` : '',
          ].filter(Boolean)
        : []
      return h(React.Fragment, null,
        h('div', { className: 'xhy-scrim', onClick: onClose }),
        h('div', { className: 'xhy-drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': '商品详情' },
          h('div', { className: 'dhd' },
            onBack ? h('button', { type: 'button', className: 'xhy-btn sm', onClick: onBack }, '← 返回') : null,
            h('h3', { title: it.title || '' }, it.title || '商品详情'),
            h('button', { type: 'button', className: 'xhy-iconbtn x', title: '关闭', 'aria-label': '关闭', onClick: onClose }, h(IcoX, { size: 15 }))),
          h('div', { className: 'dbd' },
            state.loading && !d ? h('div', { className: 'xhy-muted' }, '读取中…') : null,
            state.error ? h('div', { className: 'xhy-err-line' }, state.error) : null,
            d ? h(React.Fragment, null,
              h('div', { className: 'xhy-tagrow' },
                meta ? PTag({ tone: meta.tone, children: meta.label }) : PTag({ children: '未判定' }),
                PTag({ tone: okMode[0], children: okMode[1] }),
                dt
                  ? PTag({ tone: 'ok', children: `已抓详情${dt.fetchedAt ? ` · ${whenText(dt.fetchedAt)}` : ''}` })
                  : legacyDetail
                    ? PTag({ children: '旧详情（仅正文）' })
                    : PTag({ tone: 'warn', children: '未抓详情' }),
                h('span', { style: { flex: 1 } }),
                h('button', { type: 'button', className: 'xhy-btn sm', disabled: fetching, onClick: fetchDetail },
                  fetching ? '抓取中…' : dt ? '重新抓取' : legacyDetail ? '补齐详情' : '抓取详情'),
                it.url
                  ? h('a', { className: 'xhy-btn sm', href: it.url, target: '_blank', rel: 'noreferrer noopener', style: { textDecoration: 'none' } }, '在闲鱼打开 ↗')
                  : h('button', { type: 'button', className: 'xhy-btn sm', disabled: true }, '在闲鱼打开 ↗')),
              h('div', null,
                h('h4', { className: 'xhy-h4' }, '核心数据'),
                h('div', { className: 'xhy-kv4' },
                  cell('价格', money(it.price)),
                  cell('想要', intOr(dt && dt.want != null ? dt.want : it.want)),
                  cell('浏览量', intOr(dt && dt.browse)),
                  cell('收藏', intOr(dt && dt.collect)),
                  cell('转化率', convText(it.conv)),
                  cell('上架天数', it.ageDays == null ? '—' : `${int(it.ageDays)} 天`),
                  cell('日均想要', it.dailyWant == null ? '—' : one(it.dailyWant)),
                  cell('服务已售', dt && dt.sold ? `${dt.sold}${dt.rating ? ` · 好评 ${dt.rating}` : ''}` : '—')),
                h('div', { className: 'xhy-pnote', style: { marginTop: 8 } },
                  dt
                    ? `转化率 = 想要 ÷ 浏览；日均想要 = 想要 ÷ 上架天数。${dt.publishedAt ? `发布于 ${dayText(dt.publishedAt)}。` : ''}`
                    : legacyDetail
                      ? '旧版详情只有正文与分类，没有浏览量、发布时间与卖家档案。点右上「补齐详情」补齐。'
                      : '未抓详情：只有搜索页的价格、想要数与标题。点右上「抓取详情」拿浏览量、发布时间、收藏、服务已售与卖家档案。')),
              h('div', null,
                h('h4', { className: 'xhy-h4' }, '想要数变化'),
                d.history && d.history.length > 1
                  ? h('table', { className: 'xhy-ptable' },
                      h('thead', null, h('tr', null,
                        h('th', null, '日期'), h('th', null, '搜索词'), h('th', { className: 'rnum' }, '想要'),
                        h('th', { className: 'rnum' }, '价格'), h('th', { className: 'rnum' }, '排名'))),
                      h('tbody', null, d.history.map((r) => h('tr', { key: r.day },
                        h('td', null, dayText(r.day)),
                        h('td', null, r.keyword || '—'),
                        h('td', { className: 'rnum' }, r.want == null ? '—' : int(r.want)),
                        h('td', { className: 'rnum' }, money(r.price)),
                        h('td', { className: 'rnum' }, r.rank == null ? '—' : String(r.rank))))))
                  : h('div', { className: 'xhy-pnote' },
                      `首轮采集：${it.want == null ? '—' : int(it.want)}。第 2 次采集后这里显示每次的想要数和增量。`)),
              h('div', null,
                h('h4', { className: 'xhy-h4' }, '为什么这样判'),
                h('div', { className: 'xhy-why-note' },
                  h('div', null, judge.reason || it.reason || '—'),
                  h('div', { className: 'xhy-muted' }, `命中搜索词：${(it.keywords || []).join(' / ') || '—'}`),
                  mode === 'manual' && autoMeta
                    ? h('div', { className: 'xhy-muted' }, `自动判定原为：${autoMeta.label}（${judge.auto.reason || ''}）`)
                    : null),
                h('div', { className: 'xhy-row', style: { marginTop: 6 } },
                  h('span', { className: 'xhy-muted', style: { fontSize: '11.5px' } }, '改判为'),
                  Object.keys(T_CLASS_META).map((k) => h('button', {
                    key: k,
                    type: 'button',
                    className: `xhy-btn sm${cls === k ? ' on' : ''}`,
                    onClick: () => rejudge(k),
                  }, T_CLASS_META[k].label)),
                  mode === 'manual'
                    ? h('button', { type: 'button', className: 'xhy-btn sm', onClick: () => rejudge('') }, '恢复自动判定')
                    : null)),
              h('div', null,
                h('h4', { className: 'xhy-h4' }, '卖家'),
                h('div', Object.assign({
                  className: `xhy-seller${openSeller ? ' click' : ''}`,
                  onClick: openSeller || undefined,
                  title: openSeller ? '查看这个卖家在课题里的全部商品' : undefined,
                }, openSeller ? {
                  role: 'button',
                  tabIndex: 0,
                  onKeyDown: (ev) => {
                    if (ev.key === 'Enter' || ev.key === ' ') {
                      ev.preventDefault()
                      openSeller()
                    }
                  },
                } : {}),
                  h('div', { className: 'h' },
                    h('span', { className: 'xhy-face', style: { background: faceColorOf(seller) } }, seller.slice(0, 1) || '?'),
                    h('div', { style: { minWidth: 0 } },
                      h('b', null, seller),
                      h('div', { className: 'xhy-muted', style: { fontSize: '11.5px' } },
                        sellerBits.length
                          ? sellerBits.join(' · ')
                          : legacyDetail
                            ? `旧版详情没有卖家档案，只有昵称${it.region ? `与地区（${it.region}）` : ''}`
                            : `未抓详情，只有昵称${it.region ? `与地区（${it.region}）` : ''}`)),
                    openSeller ? h('span', { className: 'xhy-muted', style: { marginLeft: 'auto' } }, '›') : null))),
              h('div', null,
                h('h4', { className: 'xhy-h4' }, '商品正文'),
                it.description
                  ? h(React.Fragment, null,
                      legacyDetail
                        ? h('div', { className: 'xhy-pnote' }, '旧版采集的详情正文（只有正文与分类）；点右上「补齐详情」拿浏览量、发布时间与卖家档案。')
                        : null,
                      h('pre', { className: 'xhy-pre' }, it.description))
                  : it.summary
                    ? h(React.Fragment, null,
                        h('div', { className: 'xhy-pnote' }, '未抓详情：以下是搜索页的简介摘要，不含标题。'),
                        h('pre', { className: 'xhy-pre' }, it.summary))
                    : h('div', { className: 'xhy-pnote' }, it.detailFetched ? '详情页正文为空。' : '未抓详情，只有搜索页的标题与摘要。'),
                it.category ? h('div', { className: 'xhy-muted', style: { fontSize: '11.5px', marginTop: 4 } }, `分类：${it.category}`) : null)) : null)))
    }
/* ============================================================
   商机课题（第 2 期）：分析页 · 分析抽屉（指标口径 / 卖家 / 商品列表）
   指标口径见 lib/analysis.js；所有卡片、表格行、柱子、卖家卡都能点开看背后的商品
   ============================================================ */

const A_PRICE_LABEL = { '<30': '¥<30', '30-80': '¥30–80', '80-150': '¥80–150', '150-300': '¥150–300', '300-600': '¥300–600', '>600': '¥>600' }

/** 可点击行 / 卡片补上键盘可达：Tab 聚焦，Enter / 空格触发；表格行传 null 保留 tr 语义 */
function keyboardActivate(activate, role = 'button') {
  const props = {
    tabIndex: 0,
    onKeyDown: (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault()
        activate(ev)
      }
    },
  }
  if (role) props.role = role
  return props
}

/** 指标卡数值按 unit 格式化：int / money / pct（0–1 小数）/ num（一位小数） */
function kpiText(k) {
  if (!k || k.value == null) return '—'
  if (k.unit === 'money') return money(k.value)
  if (k.unit === 'pct') return `${(Number(k.value) * 100).toFixed(1)}%`
  if (k.unit === 'num') return one(k.value)
  return int(k.value)
}

/** 0–1 占比 → 整数百分比文本 */
function shareText(v) {
  return v == null ? '—' : `${Math.round(Number(v) * 100)}%`
}

/** analysis.items 建索引，按 itemIds 取商品（保持 itemIds 顺序，找不到的跳过） */
function itemsByIds(analysis, itemIds) {
  const map = new Map(((analysis && analysis.items) || []).map((it) => [it.itemId, it]))
  return (itemIds || []).map((id) => map.get(id)).filter(Boolean)
}

/** 柱状图：每根柱可点开（count 为 0 的不可点） */
function Histogram({ bars, onPick }) {
  const max = Math.max(1, ...bars.map((b) => b.count))
  return h('div', { className: 'xhy-phist' },
    bars.map((b) => h('button', {
      key: b.key,
      type: 'button',
      className: `col${b.count ? ' click' : ''}`,
      disabled: !b.count,
      title: b.count ? `点开看 ${b.count} 条商品` : '',
      onClick: () => onPick(b),
    },
      h('em', null, b.count),
      h('i', { style: { height: `${(b.count / max) * 80}%` } }),
      h('span', null, b.label))))
}

/** 抽屉里的商品列表：点行进商品详情 */
function AnalysisItemTable({ items, onOpenItem }) {
  if (!items.length) return h('div', { className: 'xhy-pnote' }, '没有对应的商品')
  return h('table', { className: 'xhy-ptable' },
    h('thead', null, h('tr', null,
      h('th', null, '标题'), h('th', { className: 'rnum' }, '价格'), h('th', { className: 'rnum' }, '想要'),
      h('th', { className: 'rnum' }, '上架'), h('th', null, '卖家'))),
    h('tbody', null, items.map((it) => {
      const open = () => onOpenItem(it.itemId)
      return h('tr', Object.assign({ key: it.itemId, className: 'click', onClick: open }, keyboardActivate(open, null)),
        h('td', { style: { maxWidth: 220 } },
          it.title || '—', ' ',
          it.class === 'alternative' ? PTag({ tone: 'alt', children: '替代' }) : null,
          it.detail ? null : PTag({ tone: 'warn', children: '未抓详情' })),
        h('td', { className: 'rnum' }, money(it.price)),
        h('td', { className: 'rnum' }, it.want == null ? '—' : int(it.want)),
        h('td', { className: 'rnum' }, it.ageDays == null ? '—' : `${int(it.ageDays)} 天`),
        h('td', { className: 'sm' }, it.seller || '—'))
    })))
}

/** 卖家卡（分析页 Top3 与卖家抽屉共用） */
function SellerCard({ s, onClick }) {
  const profile = [
    s.type ? `${s.type}型` : '',
    s.stock != null ? `在售 ${int(s.stock)} 件` : '',
    `本课题 ${int(s.count)} 条`,
  ].filter(Boolean).join(' · ')
  return h('div', Object.assign({
    className: `xhy-seller${onClick ? ' click' : ''}`,
    onClick,
    title: onClick ? '点开看卖家档案与全部商品' : undefined,
  }, onClick ? keyboardActivate(onClick) : {}),
    h('div', { className: 'h' },
      h('span', { className: 'xhy-face', style: { background: faceColorOf(s.name) } }, s.name.slice(0, 1)),
      h('div', { style: { minWidth: 0 } },
        h('b', null, s.name),
        h('div', { className: 'xhy-muted', style: { fontSize: '11.5px' } }, profile)),
      h('span', { className: 'xhy-grow' }),
      PTag({ tone: 'brand', children: `想要占 ${shareText(s.share)}` })),
    h('div', { className: 'sm' }, h('span', null, '交付方式：'), s.delivery || '—', h('span', null, s.deliverySource === 'ai' ? '（AI 归类）' : '（规则归类）')),
    h('div', { className: 'sm' }, h('span', null, '想要最高的标题：'), s.topTitle || '—'),
    h('div', { className: 'sm' }, h('span', null, '卖点原句：'), s.pitch && s.pitch.length ? s.pitch.map((p) => `「${p}」`).join('') : '—'),
    h('div', { className: 'xhy-tagrow' },
      s.sold ? PTag({ tone: 'ok', children: `已售 ${s.sold}` }) : PTag({ children: '已售 —' }),
      s.rating ? PTag({ children: `好评 ${s.rating}` }) : null,
      s.isNew ? PTag({ tone: 'warn', children: '近 30 天新进场' }) : null))
}

/** 5 维机会分卡（分析页与决策页共用） */
function ScoreCard({ score }) {
  const s = score || {}
  return h('div', { className: 'xhy-pcard' },
    h('div', { className: 'ph' },
      h('h3', null, `机会分 ${s.score == null ? '—' : int(s.score)}`),
      s.partial ? PTag({ tone: 'warn', children: '部分维度数据不足' }) : null,
      PTag({ children: '待校准' }),
      h('span', { className: 'xhy-grow' }),
      h('span', { className: 'xhy-pq' }, '归一化公式待用真实课题校准')),
    h('div', { className: 'pb xhy-pscore' },
      s.breakdown && s.breakdown.length
        ? s.breakdown.map((d) => h('div', { key: d.key },
            h('div', { className: 'row' },
              h('span', null, h('b', null, d.label), h('span', { className: 'xhy-muted', style: { fontSize: '11.5px' } }, ` 权重 ${d.weight}`)),
              h('b', null, d.score)),
            h('div', { className: 'xhy-pbar', style: { marginTop: 4 } }, h('i', { style: { width: `${d.score}%` } })),
            h('div', { className: 'ev' }, d.evidence)))
        : h('div', { className: 'xhy-pnote' }, '数据不足，暂时算不出机会分。')))
}

/**
 * 分析页：10 张指标卡 + 上架时间分组 + 发布月份 + 头部卖家 + 价格带 + 搜索词贡献 + 环比 + 5 维机会分。
 * onOpen(view) 打开分析抽屉；view 自带 analysis，抽屉不用再请求。
 */
function AnalyzeStage({ topic, version, onOpen }) {
  const [state, setState] = useState({ loading: true, error: '', data: null })
  // 交付方式 AI 归类：跑完重新拉一次分析
  const [reload, setReload] = useState(0)
  const [cls, setCls] = useState({ busy: false, note: '' })

  useEffect(() => {
    let alive = true
    setState((s) => Object.assign({}, s, { loading: true, error: '' }))
    rpc('topics.analysis', { id: topic.id })
      .then((data) => { if (alive) setState({ loading: false, error: '', data }) })
      .catch((err) => { if (alive) setState({ loading: false, error: errText(err), data: null }) })
    return () => { alive = false }
  }, [topic.id, topic.intentHash, version, reload])

  /** 头部卖家的交付方式 / 卖点交给模型归类 */
  const classify = async () => {
    setCls({ busy: true, note: '' })
    try {
      const res = await rpc('topics.classifyDelivery', { id: topic.id })
      setCls({ busy: false, note: res.mode === 'ai' ? `已归类 ${res.classified} 个卖家` : res.note })
      if (res.mode === 'ai') setReload((n) => n + 1)
    } catch (err) {
      setCls({ busy: false, note: errText(err) })
    }
  }

  const a = state.data && state.data.counts ? state.data : null
  if (!a) {
    return state.error
      ? h('div', { className: 'xhy-err-line' }, state.error)
      : h('div', { className: 'xhy-empty' }, state.loading ? '计算中…' : '还没有样本，先去「采集」跑一轮')
  }
  if (!a.counts.direct && !a.counts.alternative) {
    return h('div', { className: 'xhy-empty' }, a.unjudged ? '样本还没判定，先去「筛选」看一眼（会自动判定）' : '还没有样本，先去「采集」跑一轮')
  }
  const open = (view) => onOpen(Object.assign({ analysis: a }, view))
  const openList = (title, itemIds, note) => open({ type: 'list', title, itemIds, note })
  const kpiCard = (key, tone) => {
    const k = a.kpis[key]
    return h('button', {
      key,
      type: 'button',
      className: `xhy-pkpi${k.value == null ? ' empty' : ''}`,
      title: '点开看口径和样本',
      onClick: () => open({ type: 'kpi', key }),
    },
      h('span', { className: 'k' }, k.label),
      h('span', { className: 'v' }, kpiText(k)),
      h('span', { className: `d${tone ? ` ${tone}` : ''}` }, k.sub || k.cover))
  }
  const trend = a.trend || {}
  const ch = trend.changes
  const score = a.score || {}

  return h(React.Fragment, null,
    a.unjudged ? h('div', { className: 'xhy-pnote warn' }, `还有 ${int(a.unjudged)} 条样本没判定，不计入下面的指标；去「筛选」页会自动判定。`) : null,
    a.quality.notes.length
      ? h('div', { className: 'xhy-pnote warn' }, a.quality.notes.map((n, i) => h('div', { key: i }, n)))
      : null,
    h('div', { className: 'xhy-pgrid g5' }, ['wantTotal', 'dailyWant', 'conv', 'sellers', 'top3'].map((k) => kpiCard(k))),
    h('div', { className: 'xhy-pgrid g5' },
      kpiCard('price'), kpiCard('newSellers', 'up'), kpiCard('newItems', 'up'),
      kpiCard('wantDelta', a.kpis.wantDelta.value > 0 ? 'up' : a.kpis.wantDelta.value < 0 ? 'down' : ''), kpiCard('alt')),
    h('div', { className: 'xhy-muted', style: { fontSize: '11.5px' } },
      `数字卡片、表格行、柱子、卖家卡片都可以点开，看口径、覆盖率和背后的商品。详情覆盖 ${int(a.counts.detail)} / ${int(a.counts.direct)} 条直接竞品。`),
    h('div', { className: 'xhy-pgrid g2' },
      h('div', { className: 'xhy-pcard' },
        h('div', { className: 'ph' }, h('h3', null, '多少人想要 · 按上架时间分组'), h('span', { className: 'xhy-pq' }, '同样 45 个想要，一周内和一年内含义完全不同')),
        h('div', { className: 'pb' },
          h('table', { className: 'xhy-ptable' },
            h('thead', null, h('tr', null,
              h('th', null, '上架时长'), h('th', { className: 'rnum' }, '商品'), h('th', { className: 'rnum' }, '想要中位'), h('th', { className: 'rnum' }, '日均想要中位'))),
            h('tbody', null, a.ageGroups.map((g) => {
              const open = g.count ? () => openList(`上架 ${g.label} 的直接竞品`, g.itemIds, '按详情里的发布时间分组') : null
              return h('tr', Object.assign({
                key: g.key,
                className: g.count ? 'click' : '',
                onClick: open || undefined,
              }, open ? keyboardActivate(open, null) : {}),
                h('td', null, g.label),
                h('td', { className: 'rnum' }, int(g.count)),
                h('td', { className: 'rnum' }, g.wantMedian == null ? '—' : one(g.wantMedian)),
                h('td', { className: 'rnum' }, g.dailyWantMedian == null ? '—' : one(g.dailyWantMedian)))
            }))),
          h('div', { className: 'xhy-pnote', style: { marginTop: 8 } }, `仅基于 ${int(a.counts.detail)} 条抓过详情的直接竞品。`))),
      h('div', { className: 'xhy-pcard' },
        h('div', { className: 'ph' }, h('h3', null, '涨还是跌 · 上架时间分布'), h('span', { className: 'xhy-pq' }, '近期上新越多 = 越多人进场')),
        h('div', { className: 'pb' },
          h(Histogram, {
            bars: a.publishMonths.map((m) => ({ key: m.label, label: m.label === '更早' ? '更早' : m.label.slice(2), count: m.count, itemIds: m.itemIds })),
            onPick: (b) => openList(`${b.key} 上架的直接竞品`, b.itemIds),
          })))),
    a.sellers.length
      ? h('div', { className: 'xhy-pcard' },
          h('div', { className: 'ph' },
            h('h3', null, '他们怎么做 · 头部卖家'),
            h('span', { className: 'xhy-pq' }, `按想要合计排序 · 共 ${int(a.sellers.length)} 个卖家`),
            h('span', { className: 'xhy-grow' }),
            cls.note ? h('span', { className: 'xhy-pq' }, cls.note) : null,
            h('button', { type: 'button', className: 'xhy-btn sm', disabled: cls.busy, title: '把头部卖家的标题和详情交给模型归类交付方式、摘卖点原句', onClick: classify },
              cls.busy ? '归类中…' : 'AI 归类交付方式'),
            h('button', { type: 'button', className: 'xhy-btn sm', onClick: () => open({ type: 'kpi', key: 'sellers' }) }, '全部卖家')),
          h('div', { className: 'pb xhy-pgrid g3' },
            a.sellers.slice(0, 3).map((s) => h(SellerCard, { key: s.name, s, onClick: () => open({ type: 'seller', name: s.name }) }))))
      : null,
    h('div', { className: 'xhy-pgrid g2' },
      h('div', { className: 'xhy-pcard' },
        h('div', { className: 'ph' }, h('h3', null, '价格带'), h('span', { className: 'xhy-pq' }, `直接竞品 ${int(a.counts.direct)} 条`)),
        h('div', { className: 'pb' },
          h(Histogram, {
            bars: a.priceBands.map((b) => ({ key: b.key, label: A_PRICE_LABEL[b.key] || b.key, count: b.count, itemIds: b.itemIds })),
            onPick: (b) => openList(`价格 ${A_PRICE_LABEL[b.key] || b.key} 的直接竞品`, b.itemIds),
          }))),
      h('div', { className: 'xhy-pcard' },
        h('div', { className: 'ph' }, h('h3', null, '用什么词 · 各搜索词贡献'), h('span', { className: 'xhy-pq' }, '独有 = 只有这个词搜得到')),
        h('div', { className: 'pb' },
          h('table', { className: 'xhy-ptable' },
            h('thead', null, h('tr', null,
              h('th', null, '搜索词'), h('th', { className: 'rnum' }, '直接竞品'), h('th', { className: 'rnum' }, '独有商品'), h('th', { className: 'rnum' }, '想要合计'))),
            h('tbody', null, a.keywords.map((k) => {
              const open = k.direct ? () => openList(`「${k.word}」搜到的直接竞品`, k.itemIds) : null
              return h('tr', Object.assign({
                key: k.word,
                className: k.direct ? 'click' : '',
                onClick: open || undefined,
              }, open ? keyboardActivate(open, null) : {}),
                h('td', null, k.word, ' ', k.role === 'adjacent' ? PTag({ tone: 'alt', children: '相邻' }) : null),
                h('td', { className: 'rnum' }, int(k.direct)),
                h('td', { className: 'rnum' }, int(k.unique)),
                h('td', { className: 'rnum' }, int(k.wantTotal)))
            })))))),
    h('div', { className: 'xhy-pgrid g2' },
      h('div', { className: 'xhy-pcard' },
        h('div', { className: 'ph' }, h('h3', null, '课题环比'), h('span', { className: 'xhy-pq' }, '最近两次采集的直接竞品对比')),
        h('div', { className: 'pb' },
          trend.previous
            ? h('table', { className: 'xhy-ptable' },
                h('thead', null, h('tr', null,
                  h('th', null, ''), h('th', { className: 'rnum' }, dayText(trend.previous.day)), h('th', { className: 'rnum' }, dayText(trend.latest.day)), h('th', { className: 'rnum' }, '变化'))),
                h('tbody', null, [
                  ['direct', '直接竞品', int],
                  ['sellers', '卖家数', int],
                  ['priceMedian', '价格中位', money],
                  ['wantTotal', '想要合计', int],
                ].map(([key, label, fmt]) => h('tr', { key },
                  h('td', null, label),
                  h('td', { className: 'rnum' }, fmt(trend.previous[key])),
                  h('td', { className: 'rnum' }, fmt(trend.latest[key])),
                  h('td', { className: 'rnum' }, ch && ch[key] != null ? pct(ch[key]) : '—')))))
            : h('div', { className: 'xhy-pnote' }, `已采 ${int(trend.days || 0)} 天；第 2 次采集后这里显示卖家数、价格中位、想要合计的环比。`))),
      h(ScoreCard, { score }))
  )
}

/**
 * 分析抽屉：kpi（口径 + 覆盖率 + 样本）/ seller（卖家档案 + 全部商品）/ list（任意商品集合）。
 * onOpen(view) 往抽屉栈里压下一层：{ type:'item', itemId } 或 { type:'seller', name }。
 */
function AnalysisDrawer({ view, onClose, onBack, onOpen, onWatchSeller }) {
  const a = view.analysis
  const onOpenItem = (itemId) => onOpen({ type: 'item', itemId })
  const [watching, setWatching] = useState({ busy: false, note: '', error: '' })
  useEffect(() => { setWatching({ busy: false, note: '', error: '' }) }, [view.type, view.name])
  /** 把当前卖家加入课题盯梢；由上层注入 RPC，按钮只负责忙碌态和结果提示 */
  const watchSeller = async () => {
    if (!onWatchSeller || !view.name) return
    setWatching({ busy: true, note: '', error: '' })
    try {
      await onWatchSeller(view.name)
      setWatching({ busy: false, note: '已加入盯梢（在「跟踪」里看）', error: '' })
    } catch (err) {
      setWatching({ busy: false, note: '', error: errText(err) })
    }
  }
  let title = view.title || ''
  let body = null
  if (view.type === 'kpi') {
    const k = a.kpis[view.key] || {}
    title = k.label || '指标'
    body = h(React.Fragment, null,
      h('div', { className: 'xhy-kv4' },
        h('div', null, h('span', null, '数值'), h('b', null, kpiText(k))),
        h('div', { style: { gridColumn: 'span 3' } }, h('span', null, '覆盖'), h('b', { style: { fontSize: '12.5px' } }, k.cover || '—'))),
      h('div', null, h('h4', { className: 'xhy-h4' }, '口径'), h('div', { className: 'xhy-pnote' }, k.formula || '—')),
      view.key === 'sellers'
        ? h('div', null,
            h('h4', { className: 'xhy-h4' }, `全部卖家（${int(a.sellers.length)}）`),
            h('table', { className: 'xhy-ptable' },
              h('thead', null, h('tr', null,
                h('th', null, '卖家'), h('th', { className: 'rnum' }, '商品'), h('th', { className: 'rnum' }, '想要合计'), h('th', { className: 'rnum' }, '占比'), h('th', null, '类型'))),
              h('tbody', null, a.sellers.map((s) => {
                const open = () => onOpen({ type: 'seller', name: s.name })
                return h('tr', Object.assign({ key: s.name, className: 'click', onClick: open }, keyboardActivate(open, null)),
                  h('td', null, s.name, s.isNew ? ' ' : '', s.isNew ? PTag({ tone: 'warn', children: '新' }) : null),
                  h('td', { className: 'rnum' }, int(s.count)),
                  h('td', { className: 'rnum' }, int(s.wantSum)),
                  h('td', { className: 'rnum' }, shareText(s.share)),
                  h('td', { className: 'sm' }, s.type || '—'))
              }))))
        : h('div', null,
            h('h4', { className: 'xhy-h4' }, `参与计算的商品（${int((k.itemIds || []).length)}）`),
            h(AnalysisItemTable, { items: itemsByIds(a, k.itemIds), onOpenItem })))
  } else if (view.type === 'seller') {
    const s = a.sellers.find((x) => x.name === view.name)
    title = view.name
    const own = s ? itemsByIds(a, s.itemIds) : (a.items || []).filter((it) => it.seller === view.name)
    body = h(React.Fragment, null,
      s ? h(SellerCard, { s }) : h('div', { className: 'xhy-pnote' }, '这个卖家没有直接竞品，只列出课题里它的商品。'),
      onWatchSeller
        ? h('div', { className: 'xhy-row', style: { marginTop: 8 } },
            h('button', { type: 'button', className: 'xhy-btn sm', disabled: watching.busy, onClick: watchSeller },
              watching.busy ? '加入中…' : '加入盯梢'),
            h('span', { className: 'xhy-muted', style: { fontSize: '11.5px' } }, '把卖家全部在售加入当前课题跟踪'),
            watching.note ? h('span', { className: 'xhy-muted' }, watching.note) : null,
            watching.error ? h('span', { className: 'xhy-err-line' }, watching.error) : null)
        : null,
      s
        ? h('div', { className: 'xhy-kv4' },
            h('div', null, h('span', null, '累计卖出'), h('b', null, s.soldTotal == null ? '—' : int(s.soldTotal))),
            h('div', null, h('span', null, '好评 / 差评'), h('b', null, s.good == null ? '—' : `${int(s.good)} / ${int(s.bad || 0)}`)),
            h('div', null, h('span', null, '注册'), h('b', null, s.registerAt ? s.registerAt.slice(0, 7) : '—')),
            h('div', null, h('span', null, '价格中位'), h('b', null, money(s.priceMedian))))
        : null,
      h('div', null,
        h('h4', { className: 'xhy-h4' }, `本课题里的商品（${int(own.length)}）`),
        h(AnalysisItemTable, { items: own, onOpenItem })))
  } else {
    body = h(React.Fragment, null,
      view.note ? h('div', { className: 'xhy-pnote' }, view.note) : null,
      h(AnalysisItemTable, { items: itemsByIds(a, view.itemIds), onOpenItem }))
  }
  return h(React.Fragment, null,
    h('div', { className: 'xhy-scrim', onClick: onClose }),
    h('div', { className: 'xhy-drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { className: 'dhd' },
        onBack ? h('button', { type: 'button', className: 'xhy-btn sm', onClick: onBack }, '← 返回') : null,
        h('h3', { title }, title),
        h('button', { type: 'button', className: 'xhy-iconbtn x', title: '关闭', 'aria-label': '关闭', onClick: onClose }, h(IcoX, { size: 15 }))),
      h('div', { className: 'dbd' }, body)))
}
/* ============================================================
   商机课题（第 3 期）：决策 · 方案 · 跟踪
   决策留档带指标快照，跟踪页拿它和现在比；方案按商品形态出；复盘表每行都能点开指标口径
   ============================================================ */

const L_VERDICT_DESC = { go: '每天复采，进入方案', watch: '每 3 天复采，等趋势', drop: '停采，保留档案' }
const L_LEVEL_META = { info: { label: '提示', tone: 'ok' }, warn: { label: '注意', tone: 'warn' }, error: { label: '严重', tone: 'err' } }
const L_OPS = ['>=', '<=', '>', '<']
const L_CADENCES = [['daily', '每天'], ['every3d', '每 3 天'], ['off', '停采']]
/** 课题级指标里是百分数（环比）或 0–1 比例的，用于格式化当前值 */
const L_PCT_METRICS = ['sellersChange', 'priceMedianChange', 'wantTotalChange']
const L_RATIO_METRICS = ['conv', 'top3']

/** 复盘表与告警当前值的数值格式：int / num / money / pct（0–1） */
function unitText(unit, v) {
  if (v == null) return '—'
  if (unit === 'money') return money(v)
  if (unit === 'pct') return `${(Number(v) * 100).toFixed(1)}%`
  if (unit === 'num') return one(v)
  return int(v)
}

/** 复盘行的变化：比例类给百分点，其余给差值 + 相对变化 */
function deltaText(row) {
  if (row.delta == null) return '—'
  const sign = row.delta > 0 ? '+' : row.delta < 0 ? '−' : ''
  const abs = Math.abs(row.delta)
  if (row.unit === 'pct') return `${sign}${(abs * 100).toFixed(1)}pt`
  const base = row.unit === 'money' ? money(abs) : row.unit === 'num' ? one(abs) : int(abs)
  return row.ratio == null ? `${sign}${base}` : `${sign}${base}（${pct(row.ratio * 100)}）`
}

/** 告警规则 / 指标的当前值 */
function metricValueText(key, v) {
  if (v == null) return '—'
  if (L_PCT_METRICS.includes(key)) return pct(v)
  if (L_RATIO_METRICS.includes(key)) return `${(Number(v) * 100).toFixed(1)}%`
  if (key === 'priceMedian') return money(v)
  return Number.isInteger(Number(v)) ? int(v) : one(v)
}

/** 结论草稿 → 留档文本（与后端 draftText 一致） */
function draftToText(d) {
  return d ? [d.summary].concat(d.bullets.map((b) => `- ${b}`)).join('\n') : ''
}

/**
 * 决策页：机会分 + AI 结论草稿 + 做 / 观望 / 放弃 + 理由 + 决策历史。
 * onSaved(topic) 在保存成功后回调（课题的频率、阶段已由后端改好）。
 */
function DecideStage({ topic, onSaved }) {
  const [ana, setAna] = useState({ loading: true, error: '', data: null })
  const [history, setHistory] = useState([])
  const [draft, setDraft] = useState({ loading: false, mode: '', note: '', draft: null, unverified: [] })
  const [verdict, setVerdict] = useState('')
  const [reason, setReason] = useState('')
  const [save, setSave] = useState({ busy: false, error: '' })

  useEffect(() => {
    let alive = true
    setAna({ loading: true, error: '', data: null })
    Promise.all([rpc('topics.analysis', { id: topic.id }), rpc('topics.decisions', { id: topic.id })])
      .then(([data, d]) => {
        if (!alive) return
        setAna({ loading: false, error: '', data })
        setHistory(d.items || [])
      })
      .catch((err) => { if (alive) setAna({ loading: false, error: errText(err), data: null }) })
    return () => { alive = false }
  }, [topic.id])

  /** 生成 AI 结论草稿；没有模型时只提示 */
  const genDraft = async () => {
    setDraft((s) => Object.assign({}, s, { loading: true, note: '' }))
    try {
      const res = await rpc('topics.draft', { id: topic.id })
      setDraft({ loading: false, mode: res.mode, note: res.note || '', draft: res.draft || null, unverified: res.unverified || [] })
      if (res.draft && !verdict) setVerdict(res.draft.suggest)
    } catch (err) {
      setDraft({ loading: false, mode: 'none', note: errText(err), draft: null, unverified: [] })
    }
  }

  /** 保存决策：留档 + 改频率 + 进下一阶段 */
  const doSave = async () => {
    setSave({ busy: true, error: '' })
    try {
      const res = await rpc('topics.decide', { id: topic.id, verdict, reason, draft: draftToText(draft.draft) })
      setHistory((list) => [res.decision].concat(list))
      setSave({ busy: false, error: '' })
      setReason('')
      onSaved(res.topic)
    } catch (err) {
      setSave({ busy: false, error: errText(err) })
    }
  }

  const a = ana.data
  if (!a) return ana.error ? h('div', { className: 'xhy-err-line' }, ana.error) : h('div', { className: 'xhy-empty' }, '读取分析…')
  const d = draft.draft
  return h(React.Fragment, null,
    a.quality && a.quality.partial ? h('div', { className: 'xhy-pnote warn' }, '样本不足：直接竞品或详情偏少，机会分和草稿都只能参考。') : null,
    h('div', { className: 'xhy-pgrid g2' },
      h(ScoreCard, { score: a.score }),
      h('div', { className: 'xhy-pcard' },
        h('div', { className: 'ph' },
          h('h3', null, 'AI 结论草稿'),
          h('span', { className: 'xhy-pq' }, '只引用分析页里的数字，数据不足就直说'),
          h('span', { className: 'xhy-grow' }),
          h('button', { type: 'button', className: 'xhy-btn sm', disabled: draft.loading, onClick: genDraft },
            draft.loading ? '生成中…' : d ? '重新生成' : '生成草稿')),
        h('div', { className: 'pb', style: { display: 'flex', flexDirection: 'column', gap: 8 } },
          !draft.mode ? h('div', { className: 'xhy-pnote' }, '点「生成草稿」，让模型按分析数字写一段建议；没配模型就看左边的机会分自己判断。') : null,
          draft.mode === 'none' ? h('div', { className: 'xhy-pnote warn' }, `${draft.note}：不出草稿，只看机会分与分析页指标。`) : null,
          d ? h('div', { className: 'xhy-bubble' },
            h('div', { className: 'xhy-tagrow' },
              PTag({ tone: T_VERDICT_META[d.suggest].tone, children: `AI 建议：${T_VERDICT_META[d.suggest].label}` })),
            h('b', null, d.summary),
            d.bullets.map((b, i) => h('div', { key: i }, `· ${b}`)),
            d.gaps.length ? h('div', { className: 'xhy-muted' }, `数据缺口：${d.gaps.join('；')}`) : null) : null,
          d && draft.unverified.length
            ? h('div', { className: 'xhy-pnote warn' }, `这些数字不在分析数据里，可能是模型编的，留档前核对：${draft.unverified.join('、')}`)
            : null))),
    h('div', { className: 'xhy-pcard' },
      h('div', { className: 'ph' }, h('h3', null, '你的决定'), h('span', { className: 'xhy-pq' }, '留档时一并保存当前全部指标，跟踪阶段拿来对比')),
      h('div', { className: 'pb', style: { display: 'flex', flexDirection: 'column', gap: 10 } },
        h('div', { className: 'xhy-verdict', role: 'radiogroup', 'aria-label': '决策' },
          ['go', 'watch', 'drop'].map((k) => h('button', {
            key: k,
            type: 'button',
            role: 'radio',
            'aria-checked': verdict === k,
            className: `${k}${verdict === k ? ' on' : ''}`,
            onClick: () => setVerdict(k),
          }, h('b', null, T_VERDICT_META[k].label), h('span', null, L_VERDICT_DESC[k])))),
        h('textarea', {
          className: 'xhy-ptextarea',
          rows: 2,
          maxLength: 200,
          value: reason,
          placeholder: '一句话理由，例如：需求集中在小程序，新卖家还能拿到想要，先做低价小程序代上架',
          onChange: (ev) => setReason(ev.target.value),
        }),
        h('div', { className: 'xhy-row' },
          h('button', { type: 'button', className: 'xhy-btn primary', disabled: save.busy || !verdict || !reason.trim(), onClick: doSave },
            save.busy ? '保存中…' : '保存决策'),
          save.error ? h('span', { className: 'xhy-err-line' }, save.error) : null,
          !verdict ? h('span', { className: 'xhy-muted' }, '先选做 / 观望 / 放弃') : null))),
    h('div', { className: 'xhy-pcard' },
      h('div', { className: 'ph' }, h('h3', null, '决策历史'), h('span', { className: 'xhy-pq' }, `${history.length} 条 · 只追加不改写`)),
      h('div', { className: 'pb' },
        history.length
          ? h('table', { className: 'xhy-ptable' },
              h('thead', null, h('tr', null, h('th', null, '时间'), h('th', null, '决策'), h('th', { className: 'rnum' }, '机会分'), h('th', null, '理由'))),
              h('tbody', null, history.map((r, i) => h('tr', { key: r.id },
                h('td', { className: 'sm' }, whenText(r.at), i === 0 ? ' ' : '', i === 0 ? PTag({ tone: 'brand', children: '当前' }) : null),
                h('td', null, PTag({ tone: T_VERDICT_META[r.verdict].tone, children: T_VERDICT_META[r.verdict].label })),
                h('td', { className: 'rnum' }, r.score == null ? '—' : int(r.score)),
                h('td', { className: 'sm' }, r.reason)))))
          : h('div', { className: 'xhy-pnote' }, '还没有决策记录。'))))
}

/**
 * 方案页：按商品形态出三套（AI 仿写或模板），逐套查必答项与风险，给分位定价与素材槽位。
 * onOpenItem(itemId) 打开参考样本的商品详情。
 */
function PlanStage({ topic, onOpenItem }) {
  const [state, setState] = useState({ loading: true, error: '', data: null })
  const [pick, setPick] = useState('A')
  const [copied, setCopied] = useState('')
  const [handing, setHanding] = useState({ busy: false, note: '', error: '' })

  /** 读方案；refresh=true 重新生成 */
  const load = useCallback(async (refresh) => {
    setState((s) => Object.assign({}, s, { loading: true, error: '' }))
    try {
      const data = await rpc('topics.plan', { id: topic.id, refresh: refresh === true })
      setState({ loading: false, error: '', data })
    } catch (err) {
      setState((s) => ({ loading: false, error: errText(err), data: s.data }))
    }
  }, [topic.id])
  useEffect(() => { load(false) }, [load])

  /** 当前方案导出 Markdown 并复制 */
  const copyMd = async () => {
    try {
      const res = await rpc('topics.planExport', { id: topic.id, key: pick })
      setCopied((await writeClipboard(res.content)) ? '已复制 Markdown' : '复制失败，浏览器不允许写剪贴板')
    } catch (err) {
      setCopied(errText(err))
    }
  }

  const p = state.data
  if (!p) return state.error ? h('div', { className: 'xhy-err-line' }, state.error) : h('div', { className: 'xhy-empty' }, '生成方案中…（有模型时约 10–30 秒）')
  const cur = p.plans.find((x) => x.key === pick) || p.plans[0]

  /** 选一套方案（清掉上一套的交接结果） */
  const choosePlan = (key) => {
    setPick(key)
    setHanding({ busy: false, note: '', error: '' })
  }

  /** 把当前方案交给发布插件建商品草稿；不自动发布，图片与分类需在发布插件里补齐确认 */
  const handoffPlan = async () => {
    const main = Number(p.price && p.price.main)
    const p75 = Number(p.price && p.price.p75)
    if (!cur.title || !cur.desc) {
      setHanding({ busy: false, note: '', error: '当前方案缺少标题或商品介绍，不能建草稿' })
      return
    }
    if (!Number.isFinite(main) || main <= 0) {
      setHanding({ busy: false, note: '', error: '当前方案还没有可用的主推价，先等采集到直接竞品价格' })
      return
    }
    const fields = {
      title: cur.title,
      desc: cur.desc,
      images: [],
      price: main,
      original_price: Number.isFinite(p75) && p75 > main ? p75 : null,
      delivery: '无需邮寄',
      post_price: 0,
    }
    setHanding({ busy: true, note: '', error: '' })
    try {
      const saved = await deliveryRpc('draftSave', { fields })
      const id = saved && saved.id ? ` #${saved.id}` : ''
      setHanding({
        busy: false,
        note: `方案 ${cur.key} 已建成发布插件草稿${id}：去「闲鱼自动发货」的「商品」→「草稿」里补图片、确认分类后再发布（这里不会自动发布）。`,
        error: '',
      })
    } catch (err) {
      setHanding({ busy: false, note: '', error: errText(err) })
    }
  }
  return h(React.Fragment, null,
    h('div', { className: 'xhy-pnote' },
      '商品形态：', h('b', null, p.formLabel), `。必答项：${p.must.join(' / ')}。`,
      p.form === 'service' ? '不会出现「拍下发网盘」「许可证」这类资料话术，并额外检查「包过」「100% 过审」。' : '',
      `参考样本来自本课题直接竞品（详情优先）${p.samples.length} 条。`),
    p.mode !== 'ai' ? h('div', { className: 'xhy-pnote warn' }, p.note) : null,
    h('div', { className: 'xhy-row' },
      h('button', { type: 'button', className: 'xhy-btn sm', disabled: state.loading, onClick: () => load(true) }, state.loading ? '生成中…' : '重新生成'),
      h('button', { type: 'button', className: 'xhy-btn sm', onClick: copyMd }, `复制方案 ${cur.key}（Markdown）`),
      h('button', { type: 'button', className: 'xhy-btn sm primary', disabled: handing.busy, onClick: handoffPlan }, handing.busy ? '建草稿中…' : '交给发布插件建草稿'),
      copied ? h('span', { className: 'xhy-muted' }, copied) : null,
      h('span', { className: 'xhy-grow' }),
      h('span', { className: 'xhy-muted' }, `${p.mode === 'ai' ? 'AI 仿写' : '模板生成'} · ${whenText(p.generatedAt)}`)),
    handing.note ? h('div', { className: 'xhy-pnote' }, handing.note) : null,
    handing.error
      ? h('div', { className: 'xhy-err-line' }, `${handing.error}（可以先把方案 Markdown 复制出来，或到「闲鱼自动发货」里手动新建草稿）`)
      : null,
    ((cur.check.missing && cur.check.missing.length) || (cur.check.risks && cur.check.risks.length))
      ? h('div', { className: 'xhy-muted' }, '当前方案有必答项缺项或风险用语：仍可建草稿，但发布前请在发布插件里补齐核对。')
      : null,
    state.error ? h('div', { className: 'xhy-err-line' }, state.error) : null,
    h('div', { className: 'xhy-pgrid g3' }, p.plans.map((x) => {
      const choose = () => choosePlan(x.key)
      const ok = x.check.answers.filter((a) => a.ok).length
      return h('div', Object.assign({ key: x.key, className: `xhy-plan${x.key === cur.key ? ' on' : ''}`, onClick: choose, 'aria-pressed': x.key === cur.key }, keyboardActivate(choose)),
        h('div', { className: 'xhy-tagrow' },
          h('b', null, `方案 ${x.key}`),
          x.theme ? PTag({ children: x.theme }) : null,
          PTag({ tone: ok === x.check.answers.length ? 'ok' : 'warn', children: `必答 ${ok}/${x.check.answers.length}` }),
          x.check.risks.length ? PTag({ tone: 'err', children: `风险 ${x.check.risks.length}` }) : null),
        h('b', null, x.title),
        h('pre', null, x.desc))
    })),
    h('div', { className: 'xhy-pgrid g3' },
      h('div', { className: 'xhy-pcard' },
        h('div', { className: 'ph' }, h('h3', null, `必答项检查 · 方案 ${cur.key}`)),
        h('div', { className: 'pb xhy-tagrow' }, cur.check.answers.map((a) => h(React.Fragment, { key: a.key }, PTag({ tone: a.ok ? 'ok' : 'err', children: `${a.ok ? '✓' : '✗'} ${a.label}` }))))),
      h('div', { className: 'xhy-pcard' },
        h('div', { className: 'ph' }, h('h3', null, `合规检查 · 方案 ${cur.key}`)),
        h('div', { className: 'pb', style: { display: 'flex', flexDirection: 'column', gap: 6 } },
          cur.check.risks.length
            ? cur.check.risks.map((r) => h('div', { key: r }, PTag({ tone: 'warn', children: `⚠ ${r}` })))
            : PTag({ tone: 'ok', children: '没发现竞品名、可退承诺、绝对化用语' }),
          p.form === 'service' ? h('div', { className: 'xhy-muted' }, '代办服务额外检查「包过」「100% 过审」这类结果承诺') : null)),
      h('div', { className: 'xhy-pcard' },
        h('div', { className: 'ph' }, h('h3', null, '定价与素材')),
        h('div', { className: 'pb', style: { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5 } },
          h('div', null, '引流价 ', h('b', null, money(p.price.entry)), ' · 主推价 ', h('b', null, money(p.price.main)),
            h('span', { className: 'xhy-muted' }, `（P25 ${money(p.price.p25)} / 中位 ${money(p.price.p50)} / P75 ${money(p.price.p75)}）`)),
          h('div', { className: 'xhy-muted' }, p.price.reason),
          h('div', null, h('b', null, '素材槽位：')),
          p.slots.map((s) => h('div', { key: s.title, className: 'xhy-muted' }, `· ${s.title}：${s.note}`))))),
    h('div', { className: 'xhy-pcard' },
      h('div', { className: 'ph' }, h('h3', null, '参考样本'), h('span', { className: 'xhy-pq' }, '点行看商品详情')),
      h('div', { className: 'pb' },
        p.samples.length
          ? h('table', { className: 'xhy-ptable' },
              h('thead', null, h('tr', null, h('th', null, '标题'), h('th', { className: 'rnum' }, '价格'), h('th', { className: 'rnum' }, '想要'), h('th', null, '正文'))),
              h('tbody', null, p.samples.map((s) => {
                const open = () => onOpenItem(s.itemId)
                return h('tr', Object.assign({ key: s.itemId, className: 'click', onClick: open }, keyboardActivate(open, null)),
                  h('td', { style: { maxWidth: 360 } }, s.title),
                  h('td', { className: 'rnum' }, money(s.price)),
                  h('td', { className: 'rnum' }, int(s.want)),
                  h('td', { className: 'sm' }, s.hasDetail ? `详情 ${int(s.len)} 字` : '只有标题'))
              })))
          : h('div', { className: 'xhy-pnote' }, '还没有直接竞品样本，先去「采集」「筛选」。'))),
    h('div', { className: 'xhy-muted', style: { fontSize: '11.5px' } }, '交给发布插件会按当前方案建一条商品草稿（不含图片与分类）；补图、确认分类并发布由你在「闲鱼自动发货」里完成。'))
}

/**
 * 跟踪页：复采频率 · 课题告警规则 · 盯梢对象 · 复盘（决策时 vs 现在）。
 * onChanged() 频率改了以后刷新课题；onOpen(view) 打开指标抽屉（view 自带 analysis）。
 */
function TrackStage({ topic, onChanged, onOpen }) {
  const [data, setData] = useState({ loading: true, error: '', watches: null, review: null, analysis: null })
  const [form, setForm] = useState(null)
  const [targetForm, setTargetForm] = useState(null)
  const [migrating, setMigrating] = useState({ busy: false, note: '', error: '' })
  const [busy, setBusy] = useState('')

  /** 规则、复盘、分析三份数据一起拉 */
  const load = useCallback(async () => {
    try {
      const [watches, review, analysis] = await Promise.all([
        rpc('topics.watches', { id: topic.id }),
        rpc('topics.review', { id: topic.id }),
        rpc('topics.analysis', { id: topic.id }),
      ])
      setData({ loading: false, error: '', watches, review, analysis })
    } catch (err) {
      setData((s) => Object.assign({}, s, { loading: false, error: errText(err) }))
    }
  }, [topic.id])
  useEffect(() => { load() }, [load])

  /** 改复采频率（决策会自动设置，这里可手动改） */
  const setCadence = async (cadence) => {
    setBusy('cadence')
    try {
      await rpc('topics.update', { id: topic.id, cadence })
      await load()
      onChanged()
    } catch (err) {
      setData((s) => Object.assign({}, s, { error: errText(err) }))
    } finally {
      setBusy('')
    }
  }

  /** 保存一条课题告警规则 */
  const saveRule = async () => {
    setBusy('rule')
    try {
      await rpc('watch.upsert', {
        watch: {
          topicId: topic.id,
          metric: form.metric,
          op: form.op,
          threshold: form.threshold,
          level: form.level,
          channels: form.im ? ['panel', 'im'] : ['panel'],
        },
      })
      setForm(null)
      await load()
    } catch (err) {
      setForm((f) => Object.assign({}, f, { error: errText(err) }))
    } finally {
      setBusy('')
    }
  }

  /** 删除规则 */
  const removeRule = async (id) => {
    await rpc('watch.delete', { id }).catch(() => {})
    await load()
  }

  /** 打开 / 收起盯梢对象表单；卖家默认从分析页卖家列表里选 */
  const toggleTargetForm = () => {
    if (targetForm) {
      setTargetForm(null)
      return
    }
    const sellers = (data.analysis && data.analysis.sellers) || []
    setTargetForm({ type: sellers.length ? 'seller' : 'item', value: '', error: '' })
  }

  /** 把商品链接 / 卖家昵称加入当前课题盯梢 */
  const addTarget = async () => {
    if (!targetForm || !String(targetForm.value || '').trim()) return
    setBusy('target')
    try {
      await rpc('topics.watchAdd', { id: topic.id, type: targetForm.type, value: targetForm.value })
      setTargetForm(null)
      await load()
      onChanged()
    } catch (err) {
      setTargetForm((f) => Object.assign({}, f, { error: errText(err) }))
    } finally {
      setBusy('')
    }
  }

  /** 把盯梢对象移出当前课题，并刷新它的最近一次采样 */
  const removeTarget = async (subjectId) => {
    setBusy(`target:${subjectId}`)
    try {
      await rpc('topics.watchRemove', { id: topic.id, subjectId })
      await load()
      onChanged()
    } catch (err) {
      setData((s) => Object.assign({}, s, { error: errText(err) }))
    } finally {
      setBusy('')
    }
  }

  /** 把当前课题关键词上的旧逐词规则迁成课题规则；口径没有对应指标的跳过并说明 */
  const migrateLegacy = async () => {
    setMigrating({ busy: true, note: '', error: '' })
    try {
      const res = await rpc('topics.migrateWatches', { id: topic.id })
      const removed = Number(res.removed) || 0
      const added = Number(res.added) || 0
      const skipped = Array.isArray(res.skipped) ? res.skipped : []
      let note = ''
      if (removed > 0 || added > 0) note = `已迁移 ${removed} 条逐词规则（新建 ${added} 条课题规则）`
      else if (!skipped.length) note = '没有可迁移的逐词规则。'
      if (skipped.length) {
        const labels = [...new Set(skipped.map((s) => `${s.label || s.metric}${s.reason ? `：${s.reason}` : ''}`))].join('、')
        note = `${note ? `${note}；` : ''}跳过 ${skipped.length} 条（${labels}）`
      }
      setMigrating({ busy: false, note, error: '' })
      await load()
    } catch (err) {
      setMigrating({ busy: false, note: '', error: errText(err) })
    }
  }

  const { watches: w, review: r, analysis: a } = data
  if (!w || !r) return data.error ? h('div', { className: 'xhy-err-line' }, data.error) : h('div', { className: 'xhy-empty' }, '读取跟踪数据…')
  const valueOfMetric = (key) => (w.metrics.find((m) => m.key === key) || {}).value
  const labelOfMetric = (key) => (w.metrics.find((m) => m.key === key) || {}).label || key
  const dec = r.decision
  return h(React.Fragment, null,
    data.error ? h('div', { className: 'xhy-err-line' }, data.error) : null,
    h('div', { className: 'xhy-pgrid g3' },
      h('div', { className: 'xhy-pcard' },
        h('div', { className: 'ph' }, h('h3', null, '复采频率')),
        h('div', { className: 'pb', style: { display: 'flex', flexDirection: 'column', gap: 8 } },
          h('div', { className: 'xhy-pseg', role: 'tablist', 'aria-label': '复采频率' },
            L_CADENCES.map(([key, label]) => h('button', {
              key,
              type: 'button',
              role: 'tab',
              'aria-selected': r.cadence === key,
              className: r.cadence === key ? 'on' : '',
              disabled: busy === 'cadence',
              onClick: () => setCadence(key),
            }, label))),
          h('div', { className: 'xhy-muted', style: { fontSize: '11.5px' } },
            '决策时自动设置：做 = 每天，观望 = 每 3 天，放弃 = 停采；可以手动改。',
            r.cadence === 'off' ? '已停采。' : `下次复采：${r.nextDueAt ? whenText(new Date(r.nextDueAt).toISOString()) : '—'}（含详情增量）`))),
      h('div', { className: 'xhy-pcard' },
        h('div', { className: 'ph' },
          h('h3', null, '课题告警'),
          h('span', { className: 'xhy-grow' }),
          h('button', { type: 'button', className: 'xhy-btn sm', onClick: () => setForm(form ? null : { metric: w.metrics[0].key, op: '>=', threshold: '', level: 'warn', im: true, error: '' }) },
            form ? '取消' : '+ 规则')),
        h('div', { className: 'pb', style: { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5 } },
          form ? h('div', { className: 'xhy-ruleform' },
            h('select', { 'aria-label': '指标', value: form.metric, onChange: (ev) => setForm(Object.assign({}, form, { metric: ev.target.value })) },
              w.metrics.map((m) => h('option', { key: m.key, value: m.key }, m.label))),
            h('select', { 'aria-label': '比较', value: form.op, onChange: (ev) => setForm(Object.assign({}, form, { op: ev.target.value })) },
              L_OPS.map((op) => h('option', { key: op, value: op }, op))),
            h('input', { 'aria-label': '阈值', type: 'text', inputMode: 'decimal', placeholder: '阈值', value: form.threshold, onChange: (ev) => setForm(Object.assign({}, form, { threshold: ev.target.value })) }),
            h('select', { 'aria-label': '级别', value: form.level, onChange: (ev) => setForm(Object.assign({}, form, { level: ev.target.value })) },
              Object.keys(L_LEVEL_META).map((k) => h('option', { key: k, value: k }, L_LEVEL_META[k].label))),
            h('label', null, h('input', { type: 'checkbox', checked: form.im, onChange: (ev) => setForm(Object.assign({}, form, { im: ev.target.checked })) }), ' 推 IM'),
            h('button', { type: 'button', className: 'xhy-btn sm primary', disabled: busy === 'rule', onClick: saveRule }, '保存规则'),
            form.error ? h('span', { className: 'xhy-err-line' }, form.error) : null,
            h('span', { className: 'xhy-muted' }, `当前值：${metricValueText(form.metric, valueOfMetric(form.metric))}`)) : null,
          w.rules.length
            ? w.rules.map((rule) => {
                const lv = L_LEVEL_META[rule.level] || L_LEVEL_META.warn
                return h('div', { key: rule.id, className: 'xhy-row' },
                  PTag({ tone: lv.tone, children: lv.label }),
                  h('span', null, `${labelOfMetric(rule.metric)} ${rule.op} ${rule.threshold}`),
                  h('span', { className: 'xhy-muted' }, `当前 ${metricValueText(rule.metric, valueOfMetric(rule.metric))}`),
                  h('span', { className: 'xhy-grow' }),
                  h('button', { type: 'button', className: 'xhy-btn sm', onClick: () => removeRule(rule.id) }, '删除'))
              })
            : h('div', { className: 'xhy-muted' }, '还没有课题告警规则。'),
          w.alerts.length
            ? h('div', null, h('div', { className: 'xhy-h4' }, `最近告警（${w.alerts.length}）`),
                w.alerts.slice(0, 3).map((al) => h('div', { key: al.id, className: 'xhy-muted' }, `${whenText(al.firedAt)} ${al.title}`)))
            : null,
          h('div', { className: 'xhy-muted' }, '推送：面板红点 + IM（规则勾选时）'),
          w.legacyRules ? h('div', { className: 'xhy-row' },
            h('span', { className: 'xhy-muted' }, `另有 ${w.legacyRules} 条逐词规则，在「逐词监控（旧）」里管理。`),
            h('span', { className: 'xhy-grow' }),
            h('button', { type: 'button', className: 'xhy-btn sm', disabled: migrating.busy, onClick: migrateLegacy }, migrating.busy ? '迁移中…' : '迁成课题规则')) : null,
          migrating.note ? h('div', { className: 'xhy-muted' }, migrating.note) : null,
          migrating.error ? h('div', { className: 'xhy-err-line' }, migrating.error) : null)),
      h('div', { className: 'xhy-pcard' },
        h('div', { className: 'ph' },
          h('h3', null, '盯梢对象'),
          h('span', { className: 'xhy-grow' }),
          h('button', { type: 'button', className: 'xhy-btn sm', onClick: toggleTargetForm }, targetForm ? '取消' : '+ 盯梢')),
        h('div', { className: 'pb', style: { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5 } },
          targetForm ? h('div', { className: 'xhy-ruleform' },
            h('select', {
              'aria-label': '盯梢类型',
              value: targetForm.type,
              onChange: (ev) => setTargetForm(Object.assign({}, targetForm, { type: ev.target.value, value: '', error: '' })),
            },
              h('option', { value: 'seller' }, '卖家'),
              h('option', { value: 'item' }, '商品')),
            targetForm.type === 'seller' && a && a.sellers && a.sellers.length
              ? h('select', {
                  'aria-label': '盯梢卖家',
                  value: targetForm.value,
                  onChange: (ev) => setTargetForm(Object.assign({}, targetForm, { value: ev.target.value, error: '' })),
                },
                  h('option', { value: '' }, '选择卖家'),
                  a.sellers.map((s) => h('option', { key: s.name, value: s.name }, `${s.name}（${int(s.count)} 件）`)))
              : h('input', {
                  'aria-label': targetForm.type === 'seller' ? '卖家昵称' : '商品链接或 ID',
                  type: 'text',
                  placeholder: targetForm.type === 'seller' ? '卖家昵称' : '粘贴商品链接或数字 ID',
                  value: targetForm.value,
                  onChange: (ev) => setTargetForm(Object.assign({}, targetForm, { value: ev.target.value, error: '' })),
                }),
            h('button', { type: 'button', className: 'xhy-btn sm primary', disabled: busy === 'target' || !String(targetForm.value || '').trim(), onClick: addTarget }, '加入'),
            targetForm.error ? h('span', { className: 'xhy-err-line' }, targetForm.error) : null,
            h('span', { className: 'xhy-muted' }, targetForm.type === 'seller' ? '盯卖家全部在售' : '盯单个商品')) : null,
          r.watchTargets.length
            ? r.watchTargets.map((t) => h('div', { key: t.subjectId, className: 'xhy-row' },
                PTag({ children: t.type === 'seller' ? '卖家' : '商品' }),
                h('span', null, t.name),
                h('span', { className: 'xhy-muted' }, `想要 ${int(t.wantTotal)} · 价格中位 ${money(t.priceMedian)} · ${dayText(t.day)}`),
                h('span', { className: 'xhy-grow' }),
                h('button', {
                  type: 'button',
                  className: 'xhy-btn sm',
                  disabled: busy === `target:${t.subjectId}`,
                  onClick: () => removeTarget(t.subjectId),
                }, '删除')))
            : h('div', { className: 'xhy-muted' }, '这个课题没有盯梢对象（旧版商品 / 卖家对象迁移后挂在「盯梢对象」课题下）。')))),
    h('div', { className: 'xhy-pcard' },
      h('div', { className: 'ph' },
        h('h3', null, '复盘：决策当时 vs 现在'),
        dec ? h('span', { className: 'xhy-pq' }, `决策于 ${dayText(dec.at)}（${T_VERDICT_META[dec.verdict].label}）· 现在 ${dayText(r.now.day)}`) : null),
      dec
        ? h(React.Fragment, null,
            h('div', { className: 'pb tight' },
              h('table', { className: 'xhy-ptable' },
                h('thead', null, h('tr', null,
                  h('th', null, '指标'), h('th', { className: 'rnum' }, '决策时'), h('th', { className: 'rnum' }, '现在'), h('th', { className: 'rnum' }, '变化'), h('th', null, '解读'))),
                h('tbody', null, r.rows.map((row) => {
                  const canOpen = a && a.kpis && a.kpis[row.key]
                  const open = canOpen ? () => onOpen({ type: 'kpi', key: row.key, analysis: a }) : null
                  return h('tr', Object.assign({ key: row.key, className: open ? 'click' : '', onClick: open || undefined }, open ? keyboardActivate(open, null) : {}),
                    h('td', null, row.label),
                    h('td', { className: 'rnum' }, unitText(row.unit, row.then)),
                    h('td', { className: 'rnum' }, unitText(row.unit, row.now)),
                    h('td', { className: `rnum xhy-diff ${row.tone || ''}` }, deltaText(row)),
                    h('td', { className: 'sm' }, row.note))
                })))),
            h('div', { className: 'pb' },
              h('div', { className: r.summary.holds === false ? 'xhy-pnote warn' : 'xhy-pnote' },
                h('b', null, '当时的理由：'), `「${dec.reason}」`, h('br'), r.summary.text)))
        : h('div', { className: 'pb' }, h('div', { className: 'xhy-pnote' }, '还没有决策。先去「决策」阶段留档，之后这里对比决策时和现在的指标。'))))
}
    function Panel(props) {
      const p = props || {}
      const { SessionProvider, renderFactorySlot, sessions } = p

      const rootRef = useRef(null)
      const [width, setWidth] = useState(1280)
      const [boot, setBoot] = useState({ loading: true, error: '', subjects: [], counts: {} })
      const [health, setHealth] = useState(null)
      const [sel, setSel] = useState('')
      const [tab, setTab] = useState('research')
      const [filter, setFilter] = useState('')
      const [reports, setReports] = useState({})
      const [drill, setDrill] = useState(null)
      const [drawer, setDrawer] = useState(null)
      const [watch, setWatch] = useState({ loading: false, error: '', rules: [], alerts: [] })
      const [watchForm, setWatchForm] = useState(null)
      const [planState, setPlanState] = useState({ loading: false, error: '', plan: null })
      const [planEdit, setPlanEdit] = useState({ titles: [], title: '', desc: '', pick: 0, dirty: false })
      const [cmpPick, setCmpPick] = useState([])
      const [alertOpen, setAlertOpen] = useState(false)
      const [askOpen, setAskOpen] = useState(false)
      const askBoxRef = useRef(null)
      const [assistBox, setAssistBox] = useState(() => {
        try {
          const raw = window.localStorage.getItem(ASSIST_BOX_KEY)
          if (raw) {
            const parsed = JSON.parse(raw)
            if (parsed && parsed.v === ASSIST_BOX_VERSION) return assistClampBox(parsed)
          }
        } catch { /* 读写失败不影响浮窗 */ }
        return assistInitialBox()
      })
      const assistDragRef = useRef(null)
      const assistHostRef = useRef(null)
      // 问 AI 浮窗背后是一条真实的 DSH 会话：宿主建、客户端 retain，
      // 正文由 SessionProvider 渲染（和闲鱼管家、内容决策同一套做法）。
      const [assistantSessionId, setAssistantSessionId] = useState('')
      const [assistantReference, setAssistantReference] = useState(null)
      const [assistantReady, setAssistantReady] = useState(false)
      const [assistantError, setAssistantError] = useState('')
      const [assistantLoading, setAssistantLoading] = useState(false)
      const [assistantStarting, setAssistantStarting] = useState(false)
      const [assistantSending, setAssistantSending] = useState(false)
      const [assistHistory, setAssistHistory] = useState({ open: false, loading: false, error: '', items: [] })
      const assistantBooted = useRef(false)
      const [dismissedInsights, setDismissedInsights] = useState(() => {
        try {
          return JSON.parse(localStorage.getItem('xhy.dismissedInsights') || '[]')
        } catch {
          return []
        }
      })
      const [msgs, setMsgs] = useState([])
      const [draftQ, setDraftQ] = useState('')
      const [asking, setAsking] = useState(false)
      const [collecting, setCollecting] = useState(false)
      const [itemsPage, setItemsPage] = useState(0)
      const [itemsShown, setItemsShown] = useState(10)
      const [filterState, setFilterState] = useState({ mode: '', loading: false, error: '', stats: null, items: [] })
      const [showDropped, setShowDropped] = useState(false)
      const [addItemForm, setAddItemForm] = useState(null)
      // AI 从高想要商品里总结的写法规律
      // 三套 AI 方案 + 当前选中的那套
      const [planGen, setPlanGen] = useState({ loading: false, error: '', mode: '', note: '', plans: [] })
      const [planPick, setPlanPick] = useState(0)
      const [planMore, setPlanMore] = useState({ evidence: false, json: false })
      const [patterns, setPatterns] = useState({ loading: false, error: '', mode: '', note: '', data: null })
      const [ovInfo, setOvInfo] = useState({ removed: 0, added: 0 })
      const [itemsSort, setItemsSort] = useState({ key: 'want', dir: 'desc' })
      const [watchSheet, setWatchSheet] = useState(false)
      const [toastMsg, setToastMsg] = useState('')
      // 商机课题：左栏是课题列表，主区按阶段切换
      const [topicBoot, setTopicBoot] = useState({ loading: true, error: '', topics: [] })
      const [selTopic, setSelTopic] = useState('')
      const [stage, setStage] = useState('')
      // 从告警跳课题时要直接落到跟踪阶段，覆盖课题自己记住的阶段
      const topicStageRef = useRef('')
      const [intakeOpen, setIntakeOpen] = useState(false)
      // 抽屉栈：商品 / 指标 / 卖家 / 列表可以层层点进去，「← 返回」出栈；view 里的 analysis 沿栈向上继承
      const [drawers, setDrawers] = useState([])
      const pushDrawer = useCallback((view) => {
        setDrawers((stack) => {
          const parent = stack[stack.length - 1]
          return [...stack, Object.assign({ analysis: parent && parent.analysis }, view)]
        })
      }, [])
      const popDrawer = useCallback(() => setDrawers((stack) => stack.slice(0, -1)), [])
      // 分析 / 方案 / 跟踪默认看课题级页面；旧的逐词页面保留在开关后面：{ 阶段: true }
      const [legacyView, setLegacyView] = useState({})
      const [filterVersion, setFilterVersion] = useState(0)
      const [autoCollect, setAutoCollect] = useState('')
// 账号池（多账号轮换采集）+ 扫码登录弹窗
const [acct, setAcct] = useState({ loading: false, error: '', worker: false, dailyLimit: 50, accounts: [] })
const [login, setLogin] = useState({ open: false, qr: '', status: 'starting', error: '', nick: '' })
const loginEsRef = useRef(null) // EventSource，弹窗关闭时断开

      const PAGE_SIZE = 10
      const toastTimer = useRef(0)
      const inflight = useRef({})
      const reportsRef = useRef({})
      const selRef = useRef('')
      const drillToken = useRef(0)
      reportsRef.current = reports
      selRef.current = sel

      useEffect(() => {
        ensureCss()
        return () => {
          if (toastTimer.current) clearTimeout(toastTimer.current)
        }
      }, [])

      const showToast = useCallback((msg) => {
        setToastMsg(String(msg || ''))
        if (toastTimer.current) clearTimeout(toastTimer.current)
        toastTimer.current = setTimeout(() => setToastMsg(''), 1900)
      }, [])

      const doCopy = useCallback(
        async (text, label) => {
          const value = String(text === null || text === undefined ? '' : text)
          if (!value) {
            showToast('没有可复制的内容')
            return false
          }
          const ok = await writeClipboard(value)
          showToast(ok ? `${label || '已复制'} · ${value.length} 字` : '复制失败：浏览器拒绝了剪贴板写入（已试过 execCommand）')
          return ok
        },
        [showToast],
      )

      /* --- 复制事件委托：任何 [data-copy] 点一下就复制 --- */
      useEffect(() => {
        const onClick = (ev) => {
          const target = ev.target
          if (!target || typeof target.closest !== 'function') return
          const hit = target.closest('[data-copy]')
          if (!hit) return
          ev.preventDefault()
          ev.stopPropagation()
          const btn = target.closest('.xhy-cp,.xhy-copytxt')
          const text = hit.getAttribute('data-copy') || ''
          const label = hit.getAttribute('data-copy-label') || '已复制'
          doCopy(text, label).then((ok) => {
            if (ok && btn) {
              btn.classList.add('is-on')
              setTimeout(() => btn.classList.remove('is-on'), 1200)
            }
          })
        }
        document.addEventListener('click', onClick, true)
        return () => document.removeEventListener('click', onClick, true)
      }, [doCopy])

      /* --- 宽度：1180 以下收起右栏 / 指标卡 3 列 --- */
      useEffect(() => {
        const node = rootRef.current
        if (!node) return
        const apply = (w) => {
          if (w > 0) setWidth(w)
        }
        if (node.clientWidth) apply(node.clientWidth)
        if (typeof ResizeObserver === 'undefined') {
          const onResize = () => apply(node.clientWidth)
          window.addEventListener('resize', onResize)
          return () => window.removeEventListener('resize', onResize)
        }
        const ro = new ResizeObserver((entries) => {
          const r = entries && entries[0]
          apply((r && r.contentRect && r.contentRect.width) || node.clientWidth || 0)
        })
        ro.observe(node)
        return () => ro.disconnect()
      }, [])

      const compact = width > 0 && width < 1180

      /* --- 数据加载 --- */
      /* --- AI 相关性筛选：对象变化时拉一次（后端有缓存，命中时不调模型） --- */
      const runFilter = useCallback(async (id, refresh) => {
        if (!id) return
        setFilterState((s) => ({ ...s, loading: true, error: '' }))
        try {
          const data = await rpc('items.filter', refresh ? { id, refresh: true } : { id })
          setFilterState({
            mode: String(data.mode || ''),
            loading: false,
            error: '',
            stats: data.stats || null,
            items: Array.isArray(data.items) ? data.items : [],
          })
        } catch (err) {
          setFilterState({ mode: '', loading: false, error: String((err && err.message) || err), stats: null, items: [] })
        }
      }, [])

      useEffect(() => {
        setShowDropped(false)
        if (sel) { runFilter(sel, false); loadPatterns(sel); loadPlanGen(sel) }
      }, [sel, runFilter])

      const loadSubjects = useCallback(async () => {
        setBoot((b) => Object.assign({}, b, { loading: true, error: '' }))
        try {
          const data = await rpc('subjects.list', {})
          const subjects = Array.isArray(data.subjects) ? data.subjects : []
          setBoot({ loading: false, error: '', subjects, counts: data.counts || {} })
          setSel((prev) => (prev && subjects.some((s) => s.id === prev) ? prev : (subjects[0] && subjects[0].id) || ''))
          setCmpPick((prev) => {
            const kept = (prev || []).filter((id) => subjects.some((s) => s.id === id))
            if (kept.length >= 2) return kept.slice(0, 5)
            return subjects.slice(0, Math.min(3, subjects.length)).map((s) => s.id)
          })
        } catch (err) {
          setBoot({ loading: false, error: String((err && err.message) || err), subjects: [], counts: {} })
        }
      }, [])

      /** 读课题列表；保留当前选中，没有就选第一个 */
      const loadTopics = useCallback(async () => {
        setTopicBoot((b) => Object.assign({}, b, { loading: true, error: '' }))
        try {
          const data = await rpc('topics.list', {})
          const topics = Array.isArray(data.topics) ? data.topics : []
          setTopicBoot({ loading: false, error: '', topics })
          setSelTopic((prev) => (prev && topics.some((t) => t.id === prev) ? prev : (topics[0] && topics[0].id) || ''))
        } catch (err) {
          setTopicBoot({ loading: false, error: String((err && err.message) || err), topics: [] })
        }
      }, [])

      const loadWatches = useCallback(async () => {
        setWatch((w) => Object.assign({}, w, { loading: true }))
        try {
          const data = await rpc('watch.list', {})
          setWatch({
            loading: false,
            error: '',
            rules: Array.isArray(data.rules) ? data.rules : [],
            alerts: Array.isArray(data.alerts) ? data.alerts : [],
          })
        } catch (err) {
          setWatch({ loading: false, error: String((err && err.message) || err), rules: [], alerts: [] })
        }
      }, [])

      const ensureReport = useCallback((id, force) => {
        if (!id) return
        const cached = reportsRef.current[id]
        if (!force && cached && cached.report) return
        if (inflight.current[id]) return
        inflight.current[id] = true
        setReports((prev) =>
          Object.assign({}, prev, { [id]: Object.assign({}, prev[id] || {}, { loading: true, error: '' }) }),
        )
        rpc('report', { id })
          .then((report) => {
            setReports((prev) =>
              Object.assign({}, prev, { [id]: { loading: false, error: '', report: report || null } }),
            )
          })
          .catch((err) => {
            setReports((prev) =>
              Object.assign({}, prev, {
                [id]: { loading: false, error: String((err && err.message) || err), report: null, at: Date.now() },
              }),
            )
          })
          .then(() => {
            delete inflight.current[id]
          })
      }, [])

      const loadPatterns = useCallback(async (id) => {
        if (!id) return
        setPatterns((p) => ({ ...p, loading: true, error: '' }))
        try {
          const data = await rpc('plan.patterns', { id })
          setPatterns({ loading: false, error: '', mode: data.mode || '', note: data.note || '', data })
        } catch (err) {
          setPatterns({ loading: false, error: String((err && err.message) || err), mode: '', note: '', data: null })
        }
      }, [])

      const loadPlanGen = useCallback(async (id) => {
        if (!id) return
        setPlanGen({ loading: true, error: '', mode: '', note: '', plans: [] })
        try {
          const d = await rpc('plan.gen', { id })
          setPlanGen({
            loading: false,
            error: '',
            mode: String(d.mode || ''),
            note: String(d.note || ''),
            plans: Array.isArray(d.plans) ? d.plans : [],
            flagged: Array.isArray(d.flagged) ? d.flagged : [],
          })
          setPlanPick(0)
        } catch (err) {
          setPlanGen({ loading: false, error: String((err && err.message) || err), mode: '', note: '', plans: [] })
        }
      }, [])

      const loadPlan = useCallback(async (id) => {
        if (!id) {
          setPlanState({ loading: false, error: '', plan: null })
          return
        }
        setPlanState({ loading: true, error: '', plan: null })
        try {
          const plan = await rpc('plan', { id })
          setPlanState({ loading: false, error: '', plan: plan || null })
        } catch (err) {
          setPlanState({ loading: false, error: String((err && err.message) || err), plan: null })
        }
      }, [])

      useEffect(() => {
        loadSubjects()
        loadTopics()
        loadWatches()
        loadAccounts()
        rpc('health', {})
          .then((d) => setHealth(d || null))
          .catch(() => setHealth(null))
      }, [loadSubjects, loadTopics, loadWatches])

      // 账号列表：进账号页时加载一次；登录流程结束后 startLogin 里会再刷
      useEffect(() => {
        if (tab === 'accounts') loadAccounts()
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [tab])

      useEffect(() => () => {
        if (loginEsRef.current) { loginEsRef.current.close(); loginEsRef.current = null }
      }, [])

      useEffect(() => {
        boot.subjects.forEach((s) => ensureReport(s.id))
      }, [boot.subjects, ensureReport])

      useEffect(() => {
        if (!sel) return
        ensureReport(sel)
      }, [sel, ensureReport])

      useEffect(() => {
        // 逐词方案页挂在课题「方案」阶段后面时不会走旧页签，legacyView.plan 打开才拉 plan
        if (tab !== 'plan' && !(stage === 'plan' && legacyView.plan)) return
        loadPlan(sel)
      }, [tab, stage, legacyView.plan, sel, loadPlan])

      useEffect(() => {
        if (tab !== 'compare') return
        cmpPick.forEach((id) => ensureReport(id))
      }, [tab, cmpPick, ensureReport])

      useEffect(() => {
        const plan = planState.plan
        if (!plan) return
        const titles =
          Array.isArray(plan.titles) && plan.titles.length
            ? plan.titles.slice(0, 5).map((t) => String(t || ''))
            : [String((plan.draft && plan.draft.title) || '')]
        const chosen = String((plan.draft && plan.draft.title) || titles[0] || '')
        setPlanEdit({
          titles,
          title: chosen,
          desc: String(plan.desc || (plan.draft && plan.draft.desc) || ''),
          pick: Math.max(0, titles.indexOf(chosen)),
          dirty: false,
        })
      }, [planState.plan])

      useEffect(() => {
        if (!alertOpen) return
        const onDown = (ev) => {
          const t = ev.target
          if (!t || typeof t.closest !== 'function') return
          if (t.closest('.xhy-pop') || t.closest('[data-bell]')) return
          setAlertOpen(false)
        }
        document.addEventListener('mousedown', onDown)
        return () => document.removeEventListener('mousedown', onDown)
      }, [alertOpen])

      useEffect(() => {
        const onKey = (ev) => {
          if (ev.key !== 'Escape') return
          if (drawers.length) popDrawer()
          else if (intakeOpen) setIntakeOpen(false)
          else if (drawer) setDrawer(null)
          else if (alertOpen) setAlertOpen(false)
          else if (drill) setDrill(null)
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [drawers.length, popDrawer, intakeOpen, drawer, alertOpen, drill])

      /* --- 派生数据 --- */
      const subjects = boot.subjects
      const current = useMemo(() => subjects.find((s) => s.id === sel) || null, [subjects, sel])
      const currentReport = current ? (reports[sel] && reports[sel].report) || null : null
      const currentReportErr = current ? (reports[sel] && reports[sel].error) || '' : ''
      const currentLoading = current ? !!(reports[sel] && reports[sel].loading) : false

      /* --- 问 AI 浮窗：绑定一条真实的 DSH 会话 --- */
      const startAssistantSession = useCallback(async () => {
        if (assistantStarting) return
        setAssistantStarting(true)
        setAssistantError('')
        try {
          const res = await rpc('assistant.session', {})
          const id = String((res && res.sessionId) || '')
          if (!id) throw new Error('宿主没有返回会话 id')
          setAssistantReference(null)
          setAssistantReady(false)
          setAssistantSessionId(id)
          setAssistHistory((h) => ({ ...h, open: false }))
        } catch (err) {
          setAssistantError(`新建 AI 会话失败：${String((err && err.message) || err)}`)
        } finally {
          setAssistantStarting(false)
        }
      }, [assistantStarting])

      const loadAssistHistory = useCallback(async () => {
        setAssistHistory((h) => ({ ...h, loading: true, error: '' }))
        try {
          const res = await rpc('assistant.sessions', {})
          if (res && res.ok === false) throw new Error(res.reason || res.error || '读取历史会话失败')
          const items = Array.isArray(res && res.items) ? res.items : []
          setAssistHistory((h) => ({ ...h, loading: false, error: '', items }))
        } catch (err) {
          setAssistHistory((h) => ({
            ...h,
            loading: false,
            error: `读取历史会话失败：${String((err && err.message) || err)}`,
          }))
        }
      }, [])

      const useAssistSession = useCallback(async (sessionId) => {
        const id = String(sessionId || '')
        if (!id) return
        try {
          const res = await rpc('assistant.use', { sessionId: id })
          if (res && res.ok === false) throw new Error(res.reason || res.error || '切换会话失败')
          setAssistantError('')
          setAssistantReady(false)
          setAssistantReference(null)
          setAssistantSessionId(id)
          setAssistHistory((h) => ({ ...h, open: false, error: '' }))
        } catch (err) {
          setAssistHistory((h) => ({ ...h, error: `打开历史会话失败：${String((err && err.message) || err)}` }))
        }
      }, [])

      useEffect(() => {
        if (!askOpen || assistantBooted.current) return undefined
        assistantBooted.current = true
        ;(async () => {
          setAssistantLoading(true)
          setAssistantError('')
          try {
            const st = await rpc('assistant.state', {})
            const id = String((st && st.sessionId) || '')
            if (id) {
              setAssistantSessionId(id)
            } else {
              const res = await rpc('assistant.session', {})
              const sid = String((res && res.sessionId) || '')
              if (!sid) throw new Error('宿主没有返回会话 id')
              setAssistantSessionId(sid)
            }
          } catch (err) {
            assistantBooted.current = false
            setAssistantError(`打开 AI 会话失败：${String((err && err.message) || err)}`)
          } finally {
            setAssistantLoading(false)
          }
        })()
        return undefined
      }, [askOpen])

      useEffect(() => {
        if (!askOpen || !current) return
        rpc('assistant.select', { id: current.id, name: current.name }).catch(() => {})
      }, [askOpen, current])

      useEffect(() => {
        if (!askOpen || !assistantSessionId) {
          setAssistantReference(null)
          setAssistantReady(false)
          return undefined
        }
        if (!sessions || typeof sessions.retain !== 'function') {
          setAssistantReference(null)
          setAssistantReady(false)
          setAssistantError('这个宿主没有把会话服务交给插件（sessions 不在），浮窗打不开 AI 会话。')
          return undefined
        }
        let held = null
        let alive = true
        setAssistantReference(null)
        setAssistantReady(false)
        setAssistantError('')
        const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
        const acquire = async () => {
          let lastError = null
          // 当宿主新建的会话还没同步到客户端列表时，unknown session 是可恢复的；
          // refresh 列表、给目录一点时间，再 retain。别的错误直接报出来。
          for (let attempt = 0; attempt < 8 && alive; attempt += 1) {
            if (typeof sessions.refresh === 'function') {
              try { await sessions.refresh() } catch (err) { lastError = lastError || err }
            }
            if (!alive) return
            try {
              // DSH 0.4 起，嵌入的 conversation.content 要求 retain 时声明 conversation 这个 facet，
              // 否则对话装配不跟随数据，浮窗里只有输入框、看不到消息。
              held = sessions.retain(assistantSessionId, { source: 'xianyuHunterAssistant', facets: { conversation: true } })
              setAssistantReference(held)
              try {
                await Promise.resolve(held && held.ready)
              } catch (err) {
                if (!alive) return
                try { held && held.release && held.release() } catch { /* 释放失败不阻塞报错 */ }
                held = null
                setAssistantReference(null)
                setAssistantReady(false)
                setAssistantError('这条 AI 会话打不开了（可能已被删除），点「新会话」重开一条。')
                return
              }
              if (alive) setAssistantReady(true)
              return
            } catch (err) {
              lastError = err
              if (!/unknown session/i.test(String((err && err.message) || err))) break
              await pause(180)
            }
          }
          if (!alive) return
          setAssistantReference(null)
          setAssistantReady(false)
          const detail = lastError ? String((lastError && lastError.message) || lastError) : '会话没有出现在会话列表里'
          setAssistantError(`这条 AI 会话打不开了（${detail}），点「新会话」重开一条。`)
        }
        void acquire()
        return () => {
          alive = false
          setAssistantReady(false)
          setAssistantReference(null)
          try { held && held.release && held.release() } catch { /* 关窗失败不影响关闭 */ }
        }
      }, [askOpen, assistantSessionId, sessions])

      const promptAssistant = useCallback(async (text) => {
        const question = String(text || '').trim()
        if (!question || assistantSending) return
        if (!assistantSessionId) {
          showToast('AI 会话还没准备好，请稍等')
          return
        }
        setAssistantSending(true)
        try {
          await rpc('assistant.prompt', {
            sessionId: assistantSessionId,
            text: question,
            id: sel,
            name: current ? current.name : '',
          })
        } catch (err) {
          showToast(`发送失败：${String((err && err.message) || err)}`)
        } finally {
          setAssistantSending(false)
        }
      }, [assistantSending, assistantSessionId, sel, current, showToast])

      const assistantHostUi = typeof SessionProvider === 'function' && typeof renderFactorySlot === 'function'

      useEffect(() => {
        if (!askOpen || !assistantHostUi || !assistantReady) return undefined
        return assistHideSetup(assistHostRef.current, HUNTER_HIDE_MARKERS)
      }, [askOpen, assistantHostUi, assistantReady, assistantSessionId, assistantError])

      const followAssist = useCallback((compute) => {
        const onMove = (event) => {
          if (!assistDragRef.current) return
          event.preventDefault()
          setAssistBox(assistClampBox(compute(assistDragRef.current.start, event)))
        }
        const onUp = () => {
          assistDragRef.current = null
          window.removeEventListener('mousemove', onMove)
          window.removeEventListener('mouseup', onUp)
          window.removeEventListener('blur', onUp)
          document.body.style.userSelect = ''
        }
        window.addEventListener('mousemove', onMove)
        window.addEventListener('mouseup', onUp)
        window.addEventListener('blur', onUp)
        document.body.style.userSelect = 'none'
      }, [])

      const beginAssistDrag = useCallback((event) => {
        if (event.button !== 0) return
        if (event.target && event.target.closest && event.target.closest('button')) return
        event.preventDefault()
        assistDragRef.current = { start: { ...assistBox, x: event.clientX, y: event.clientY } }
        followAssist((start, now) => ({
          ...start,
          left: start.left + (now.clientX - start.x),
          top: start.top + (now.clientY - start.y),
        }))
      }, [assistBox, followAssist])

      const beginAssistResize = useCallback((event) => {
        if (event.button !== 0) return
        event.preventDefault()
        assistDragRef.current = { start: { ...assistBox, x: event.clientX, y: event.clientY } }
        followAssist((start, now) => ({
          ...start,
          width: start.width + (now.clientX - start.x),
          height: start.height + (now.clientY - start.y),
        }))
      }, [assistBox, followAssist])

      const dockAssist = useCallback(() => setAssistBox(assistInitialBox()), [])

      useEffect(() => {
        const onResize = () => setAssistBox((current) => assistClampBox(current))
        window.addEventListener('resize', onResize)
        try { window.localStorage.setItem(ASSIST_BOX_KEY, JSON.stringify({ ...assistBox, v: ASSIST_BOX_VERSION })) } catch { /* ignore */ }
        return () => window.removeEventListener('resize', onResize)
      }, [assistBox])

      const pickAssistChip = useCallback((text) => {
        const q = String(text || '')
        if (assistantHostUi) {
          promptAssistant(q).catch(() => {})
          return
        }
        setDraftQ(q)
        setTimeout(() => {
          const box = document.querySelector('.va-panel textarea')
          if (box && box.focus) box.focus()
        }, 0)
      }, [assistantHostUi, promptAssistant])

      const unread = useMemo(() => (watch.alerts || []).filter((a) => !a.readAt), [watch.alerts])
      const alertCountOf = useCallback(
        (id) => (watch.alerts || []).filter((a) => a.subjectId === id && !a.readAt).length,
        [watch.alerts],
      )
      const rulesOf = useCallback((id) => (watch.rules || []).filter((w) => w.subjectId === id), [watch.rules])

      const filtered = useMemo(() => {
        const kw = filter.trim().toLowerCase()
        if (!kw) return subjects
        return subjects.filter((s) => {
          const name = String(s.name || '').toLowerCase()
          const type = String(TYPE_LABEL[s.type] || s.type || '').toLowerCase()
          const note = String(s.note || '').toLowerCase()
          return name.indexOf(kw) >= 0 || type.indexOf(kw) >= 0 || note.indexOf(kw) >= 0
        })
      }, [subjects, filter])

      const insights = useMemo(() => {
        if (!currentReport) return []
        const all = Object.keys(reports)
          .map((id) => reports[id] && reports[id].report)
          .filter(Boolean)
        const list = buildInsights(currentReport, all)
        // 用户删掉的洞察按「对象 + 标题」记住，重新推导时不再出现
        return list.filter((x) => !dismissedInsights.includes(`${currentReport.subjectId || sel}::${x.title}`))
      }, [currentReport, reports, sel, dismissedInsights])

      const dismissInsight = useCallback((title) => {
        const key = `${sel}::${title}`
        setDismissedInsights((prev) => {
          const next = prev.includes(key) ? prev : prev.concat([key])
          try {
            localStorage.setItem('xhy.dismissedInsights', JSON.stringify(next))
          } catch {
            /* 存储不可用就只在内存里生效 */
          }
          return next
        })
        showToast('已删除这条洞察')
      }, [sel, showToast])

      const restoreInsights = useCallback(() => {
        setDismissedInsights([])
        try {
          localStorage.removeItem('xhy.dismissedInsights')
        } catch {
          /* ignore */
        }
        showToast('已恢复全部洞察')
      }, [showToast])

      /* --- 行为 --- */
      const pickSubject = useCallback(
        (id) => {
          setSel(id)
          setDrill(null)
          setDrawer(null)
          setDrill(null)
        },
        [],
      )

      const topic = useMemo(() => topicBoot.topics.find((t) => t.id === selTopic) || null, [topicBoot.topics, selTopic])

      /** 课题内可切换的研究对象：启用的搜索词 + 盯梢对象（分析 / 方案 / 跟踪沿用旧页面，按对象工作） */
      const topicSubjectIds = useMemo(() => {
        if (!topic) return []
        return [
          ...(topic.keywords || []).filter((k) => k.enabled !== false && k.subjectId).map((k) => k.subjectId),
          ...(topic.watchTargets || []).map((w) => w.subjectId),
        ].filter(Boolean)
      }, [topic])

      // 换课题：回到它记住的阶段，旧页面切到该课题的第一个对象
      useEffect(() => {
        if (!topic) return
        setStage(topicStageRef.current || topic.stage || suggestStage(topic))
        topicStageRef.current = ''
        setDrawers([])
        setLegacyView({})
        if (topicSubjectIds.length && !topicSubjectIds.includes(selRef.current)) pickSubject(topicSubjectIds[0])
      }, [topic && topic.id, topicSubjectIds.join('|')])

      /** 切阶段：本地立即切（同时更新本地课题，切走再切回来不会退回旧阶段），后台记住（软引导，不拦） */
      const changeStage = useCallback((key) => {
        setStage(key)
        if (tab === 'accounts') setTab('research')
        if (selTopic) {
          setTopicBoot((b) => Object.assign({}, b, {
            topics: b.topics.map((t) => (t.id === selTopic ? Object.assign({}, t, { stage: key }) : t)),
          }))
          rpc('topics.update', { id: selTopic, stage: key }).catch(() => {})
        }
      }, [selTopic, tab])

      /** 课题建立 / 修改 / 删除 / 采集后：刷新课题、对象、账号用量与告警，筛选重新拉取 */
      const afterTopicChanged = useCallback(async (nextTopic) => {
        await Promise.all([loadTopics(), loadSubjects(), loadAccounts(), loadWatches()])
        if (nextTopic && nextTopic.id) setSelTopic(nextTopic.id)
        setFilterVersion((v) => v + 1)
      }, [loadTopics, loadSubjects, loadAccounts, loadWatches])

      /** 点课题告警：切到该课题并直接看「跟踪」阶段 */
      const openTopicAlert = useCallback((topicId) => {
        if (!topicId) return
        // 只在换课题时记下目标阶段；同课题直接 setStage，避免 ref 残留影响下次切课题
        if (topicId !== selTopic) topicStageRef.current = 'track'
        setSelTopic(topicId)
        setStage('track')
        setTab('research')
        setAlertOpen(false)
      }, [selTopic])

      const openDrill = useCallback(
        async (metric) => {
          if (!sel) return
          if (drill && drill.metric === metric) {
            setDrill(null)
            return
          }
          const token = ++drillToken.current
          setDrill({ metric, loading: true, error: '', data: null })
          try {
            const data = await rpc('drill', { id: sel, metric })
            if (drillToken.current !== token) return
            setDrill({ metric, loading: false, error: '', data: data || {} })
          } catch (err) {
            if (drillToken.current !== token) return
            setDrill({ metric, loading: false, error: String((err && err.message) || err), data: null })
          }
        },
        [sel, drill],
      )

      const saveWatch = useCallback(
        async (rule) => {
          try {
            await rpc('watch.upsert', rule)
            setWatchForm(null)
            showToast('已保存监控规则')
            await loadWatches()
          } catch (err) {
            showToast(`保存规则失败：${String((err && err.message) || err)}`)
          }
        },
        [loadWatches, showToast],
      )

      const dropWatch = useCallback(
        async (rule) => {
          try {
            await rpc('watch.delete', { id: rule.id })
            showToast('已删除规则')
            await loadWatches()
          } catch (err) {
            showToast(`删除规则失败：${String((err && err.message) || err)}`)
          }
        },
        [loadWatches, showToast],
      )

      const markAllRead = useCallback(async () => {
        try {
          await rpc('alerts.readAll', { ids: (unread || []).map((a) => a.id) })
          showToast('已全部标为已读')
          await loadWatches()
        } catch (err) {
          showToast(`标记失败：${String((err && err.message) || err)}`)
        }
      }, [loadWatches, showToast, unread])

      const runCollect = useCallback(async () => {
        if (!sel || collecting) return
        setCollecting(true)
        showToast('采集中：会打开浏览器搜索闲鱼，约 30–60 秒…')
        try {
          const data = await rpc('collect.run', { ids: [sel], reason: 'panel' })
          const ok = num(data && data.okCount)
          const fail = num(data && data.failCount)
          showToast(`采集完成：成功 ${ok === null ? '—' : ok} 条，失败 ${fail === null ? '—' : fail} 条`)
          ensureReport(sel, true)
          loadWatches()
        } catch (err) {
          showToast(`采集失败：${String((err && err.message) || err)}`)
        } finally {
          setCollecting(false)
        }
      }, [collecting, ensureReport, loadWatches, sel, showToast])

      /* --- 样本商品：手动删除 / 添加 --- */
      const reloadReport = useCallback(async (id) => {
        try {
          const rep = await rpc('report', { id })
          setReports((prev) => ({ ...prev, [id]: { report: rep, error: '', loading: false } }))
        } catch {
          /* 读失败保持原样，不打断操作 */
        }
      }, [])

      const removeItem = useCallback(async (itemId) => {
        if (!sel) return
        try {
          const res = await rpc('items.remove', { id: sel, itemId })
          showToast('已从样本移除')
          await reloadReport(sel)
          setOvInfo((o) => ({ ...o, removed: (o.removed || 0) + 1 }))
          if (res && typeof res.items === 'number') setItemsShown((n) => Math.min(n, res.items))
        } catch (err) {
          showToast(`移除失败：${String((err && err.message) || err)}`)
        }
      }, [sel, reloadReport, showToast])

      const submitAddItem = useCallback(async () => {
        const form = addItemForm
        if (!sel || !form) return
        const url = String(form.url || '').trim()
        if (!url) {
          showToast('请粘贴商品链接或 ID')
          return
        }
        try {
          await rpc('items.add', {
            id: sel,
            url,
            info: {
              title: String(form.title || '').trim(),
              price: String(form.price || '').trim(),
              want: String(form.want || '').trim(),
              seller: String(form.seller || '').trim(),
              region: String(form.region || '').trim(),
            },
          })
          showToast('已添加，会出现在样本表里')
          setAddItemForm(null)
          await reloadReport(sel)
          setOvInfo((o) => ({ ...o, added: (o.added || 0) + 1 }))
        } catch (err) {
          showToast(`添加失败：${String((err && err.message) || err)}`)
        }
      }, [addItemForm, sel, reloadReport, showToast])

      const sendAsk = useCallback(async () => {
        const question = draftQ.trim()
        if (!question || asking) return
        if (!sel) {
          showToast('先选一个研究对象')
          return
        }
        const history = msgs
          .filter((m) => m.role === 'user' || m.role === 'ai')
          .slice(-4)
          .map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.text }))
        setMsgs((list) => list.concat([{ id: `u${Date.now()}`, role: 'user', text: question }]))
        setDraftQ('')
        setAsking(true)
        try {
          const res = await rpc('ai.ask', { id: sel, question, history })
          const degraded = res && res.degraded
          if (degraded) {
            setMsgs((list) =>
              list.concat([
                {
                  id: `a${Date.now()}`,
                  role: 'ai',
                  degrad: degraded,
                  text: DEGRADED_TEXT[degraded] || DEGRADED_TEXT.error,
                  evidence: [],
                },
              ]),
            )
          } else if (res && res.ok === false) {
            setMsgs((list) =>
              list.concat([
                { id: `a${Date.now()}`, role: 'ai', degrad: 'error', text: `没拿到回答：${res.error || '未知原因'}`, evidence: [] },
              ]),
            )
          } else {
            setMsgs((list) =>
              list.concat([
                {
                  id: `a${Date.now()}`,
                  role: 'ai',
                  text: String((res && res.answer) || '（模型没有返回正文）'),
                  evidence: Array.isArray(res && res.evidence) ? res.evidence : [],
                },
              ]),
            )
          }
        } catch (err) {
          setMsgs((list) =>
            list.concat([
              {
                id: `a${Date.now()}`,
                role: 'ai',
                degrad: 'error',
                text: `请求失败：${String((err && err.message) || err)}`,
                evidence: [],
              },
            ]),
          )
        } finally {
          setAsking(false)
        }
      }, [asking, draftQ, msgs, sel, showToast])

      /* --- 方案派生：编辑态 → draft --- */
      const plan = planState.plan
      const draft = useMemo(() => {
        const base = (plan && plan.draft) || {}
        return Object.assign({}, base, {
          title: planEdit.title || base.title || '',
          desc: planEdit.desc || base.desc || '',
        })
      }, [plan, planEdit])
      const liveHits = useMemo(() => {
        const text = `${planEdit.title || ''}\n${planEdit.desc || ''}`
        return RED_WORDS.filter((w) => text.indexOf(w) >= 0)
      }, [planEdit])
      const awaitingAssets =
        !!plan &&
        (plan.status === 'awaiting_assets' ||
          (Array.isArray(plan.missingAssets) && plan.missingAssets.length > 0))
      const canHandoff = !!plan && !awaitingAssets && plan.status !== 'handed_off'

      const copyPlanJson = useCallback(() => doCopy(JSON.stringify(draft, null, 2), '已复制方案 JSON'), [doCopy, draft])

      const copyPlanMarkdown = useCallback(async () => {
        const id = sel
        let content = ''
        try {
          const data = await rpc('plan.export', { id, format: 'md' })
          content = String((data && data.content) || '')
        } catch {
          content = ''
        }
        if (!content) {
          const s = (plan && plan.subject) || current || {}
          const price = (plan && plan.price) || {}
          const lines = [
            `# ${planEdit.title || '(未命名方案)'}`,
            '',
            '## 数据依据',
            `- 研究对象：${s.name || '—'}（${TYPE_LABEL[s.type] || '—'}）`,
            ...(((plan && plan.evidence) || []).map((e) => `- ${e.label || e.metric}：${e.value}`)),
            '',
            '## 定价',
            `- 售价：${money(price.entry)}`,
            `- 划线原价：${price.main === undefined ? '—' : money(price.main)}`,
            `- 依据：${price.reason || '—'}`,
            '',
            '## 候选标题',
            ...(planEdit.titles || []).map((t, i) => `- ${i + 1}. ${t}（${String(t).length} 字）`),
            '',
            '## 商品介绍',
            planEdit.desc || '—',
            '',
            '## 图片 / 视频建议',
            ...(((plan && plan.media) || []).map((m) => `- [${MEDIA_SLOT[m.slot] || m.slot}] ${m.title || ''}${m.note ? `（${m.note}）` : ''}`)),
          ]
          content = lines.join('\n')
        }
        doCopy(content, '已复制整份方案')
      }, [current, doCopy, plan, planEdit, sel])

      /* 旧逐词方案的交接：直接调发布插件的 draftSave，草稿字段名对齐 item_drafts */
      const handoff = useCallback(async () => {
        if (!plan) return
        if (awaitingAssets) {
          showToast('还缺素材，先补齐再交接')
          return
        }
        try {
          const data = await deliveryRpc('draftSave', { fields: draft })
          const id = data && data.id ? ` #${data.id}` : ''
          showToast(`已建成发布插件草稿${id}（补图并确认后由你在发布插件里发布）`)
          loadPlan(sel)
        } catch (err) {
          showToast(`交接失败：${String((err && err.message) || err)}（可先「复制 JSON」手工建草稿）`)
        }
      }, [awaitingAssets, draft, loadPlan, plan, sel, showToast])

      /* ==========================================================
         渲染：顶栏
         ========================================================== */

      function renderTop() {
        const errs = (health && Array.isArray(health.subjectsWithErrors)) ? health.subjectsWithErrors : []
        const accounts = Array.isArray(acct.accounts) ? acct.accounts : []
        const avail = accounts.filter((a) => a && a.available !== false && !a.cooling).length
        const used = accounts.reduce((sum, a) => sum + (Number(a && a.used) || 0), 0)
        const limit = accounts.reduce((sum, a) => sum + (Number(a && a.limit) || Number(acct.dailyLimit) || 50), 0)
        const dotCls = errs.length ? 'warn' : (accounts.length && !avail) ? 'warn' : 'ok'
        const statusTitle = [
          errs.length ? `${errs.length} 个对象采集失败` : '',
          acct.error ? `账号读取失败：${acct.error}` : '',
          health && health.lastCollectAt ? `上次采集 ${whenText(health.lastCollectAt)}` : '还没有采集记录',
        ].filter(Boolean).join(' · ')
        return h(
          'header',
          { className: 'xhy-topbar', key: 'top' },
          h('div', { className: 'xhy-brand', key: 'b' }, h(HunterMark, { size: 20 }), '闲鱼猎手'),
          h('span', { className: 'xhy-top-tag', key: 'tag' }, '商机研究'),
          h('div', { className: 'xhy-spacer', key: 's' }),
          h('span', { className: 'xhy-st', key: 'st', title: statusTitle },
            h('span', { className: `xhy-dot${dotCls === 'ok' ? '' : ` ${dotCls}`}` }),
            `${avail} 个采集账号可用 · 今日已用 ${used}/${limit}`),
          h('button', {
            key: 'bell',
            type: 'button',
            className: 'xhy-iconbtn',
            'data-bell': '1',
            title: unread.length ? `${unread.length} 条未读告警` : '告警',
            'aria-label': unread.length ? `告警，${unread.length} 条未读` : '告警',
            onClick: (ev) => {
              ev.stopPropagation()
              setAlertOpen((v) => !v)
            },
          },
            h(IcoBell),
            unread.length ? h('span', { className: 'n' }, unread.length > 99 ? '99+' : String(unread.length)) : null),
          h('button', {
            key: 'accounts',
            type: 'button',
            className: `xhy-btn sm${tab === 'accounts' ? ' primary' : ''}`,
            'data-account-entry': '1',
            onClick: () => setTab('accounts'),
            title: '扫码添加账号、多账号轮换与防风控冷却',
          }, '账号管理'),
          h('button', {
            key: 'new-topic',
            type: 'button',
            className: 'xhy-btn primary sm',
            'data-new-topic': '1',
            onClick: () => setIntakeOpen(true),
            title: '写一句需求，生成意图与搜索词',
          }, '+ 新课题'),
          alertOpen ? renderAlertsPop() : null,
        )
      }

      function renderAlertsPop() {
        return h(
          'div',
          { className: 'xhy-pop', key: 'pop', role: 'dialog', 'aria-label': '告警' },
          h('div', { className: 'hd' },
            `告警 · ${unread.length} 条未读 / 共 ${(watch.alerts || []).length} 条`,
            h('span', { className: 'sp' },
              h('button', { type: 'button', className: 'xhy-copytxt', onClick: markAllRead, disabled: !unread.length }, '全部已读'))),
          h('div', { className: 'bd' },
            watch.error
              ? h('div', { className: 'xhy-err-line' }, `告警读取失败：${watch.error}`)
              : null,
            (watch.alerts || []).length
              ? [...watch.alerts]
                  .sort((a, b) => String(b.firedAt || '').localeCompare(String(a.firedAt || '')))
                  .map((a) => {
                  const lvl = a.level === 'error' ? 'lv-error' : a.level === 'info' ? 'lv-info' : ''
                  const subj = subjects.find((s) => s.id === a.subjectId)
                  const alertTopic = a.topicId ? topicBoot.topics.find((t) => t.id === a.topicId) : null
                  return h(
                    'div',
                    { key: a.id, className: `xhy-alert ${lvl}${a.readAt ? ' read' : ''}` },
                    h('b', null, a.title || '告警'),
                    a.detail ? h('div', { className: 'd' }, a.detail) : null,
                    h('div', { className: 'ft' },
                      (Array.isArray(a.channels) ? a.channels : []).map((c) =>
                        h('span', { key: c, className: 'xhy-tag' }, c === 'im' ? 'IM 已推送' : c === 'panel' ? '面板' : c)),
                      h('span', { className: 'xhy-muted', style: { fontSize: '10px' } }, whenText(a.firedAt)),
                      subj
                        ? h('button', {
                            type: 'button',
                            className: 'xhy-copytxt',
                            onClick: () => {
                              pickSubject(subj.id)
                              setTab('research')
                              setAlertOpen(false)
                            },
                          }, '跳到对象')
                        : alertTopic
                          ? h('button', {
                              type: 'button',
                              className: 'xhy-copytxt',
                              onClick: () => openTopicAlert(alertTopic.id),
                            }, '看课题')
                          : null),
                  )
                })
              : h('div', { className: 'xhy-empty' }, watch.loading ? '读取告警…' : '没有告警'),
          ),
        )
      }

      /* ==========================================================
         渲染：主区
         ========================================================== */

      function renderTabs() {
        const list = [
          { key: 'research', label: '调研' },
          { key: 'compare', label: '对比', cnt: cmpPick.length ? String(cmpPick.length) : '' },
          { key: 'insight', label: '洞察', cnt: insights.length ? String(insights.length) : '' },
        ]
        return h(
          'nav',
          { className: 'xhy-tabs', key: 'tabs', role: 'tablist' },
          list.map((t) =>
            h('button', {
              key: t.key,
              type: 'button',
              role: 'tab',
              'aria-selected': tab === t.key,
              className: `xhy-tab${tab === t.key ? ' active' : ''}`,
              onClick: () => setTab(t.key),
            }, t.label, t.cnt ? h('span', { className: 'cnt' }, t.cnt) : null)),
        )
      }

      /** 分析 / 决策 / 方案 / 跟踪沿用旧页面：顶部一排词，切换旧页面看的是哪个对象 */
      function renderKeywordSwitch() {
        if (topicSubjectIds.length < 2) return null
        return h('div', { className: 'xhy-ctabs', key: 'kwswitch', style: { padding: '10px 16px 0' } },
          topicSubjectIds.map((id) => {
            const s = subjects.find((x) => x.id === id)
            return h('button', {
              key: id,
              type: 'button',
              className: `xhy-ctab${sel === id ? ' on' : ''}`,
              onClick: () => pickSubject(id),
            }, (s && s.name) || id)
          }))
      }

      /** 课题头：需求原话 + 形态 / 决策标签 + 机会分摘要 + 编号阶段导航 */
      function renderTopicHead() {
        const counts = topic.counts || {}
        const enabled = (topic.keywords || []).filter((k) => k.enabled !== false).length
        const days = Number(topic.days) || 0
        const verdictKey = topic.decision && topic.decision.verdict
        const verdict = verdictKey && T_VERDICT_META[verdictKey]
        const formLabel = T_FORM_LABEL[(topic.intent && topic.intent.form) || 'other'] || T_FORM_LABEL.other
        const cadenceLabel = T_CADENCE_LABEL[topic.cadence] || T_CADENCE_LABEL.daily
        return h('div', { className: 'xhy-head', key: 'head' },
          h('div', { className: 'need' },
            topic.need,
            PTag({ tone: 'brand', children: formLabel }),
            verdict
              ? PTag({ tone: verdict.tone, children: `决策：${verdict.label}` })
              : PTag({ children: '未决策' })),
          h('div', { className: 'sub' },
            h('span', null,
              '机会分 ',
              h('b', null, topic.score == null ? '—' : int(topic.score)),
              days < 2 ? '（首轮，趋势待积累）' : ''),
            h('span', null, `已采 ${days} 天`),
            h('span', null, cadenceLabel),
            h('span', null, `搜索词 ${enabled} 个 · 直接竞品 ${int(counts.direct || 0)} 条`)),
          h(StageNav, { key: 'stages', topic, stage, onStage: changeStage }))
      }

      /** 抽屉栈只渲染栈顶：商品走 ItemDrawer，其余走 AnalysisDrawer；栈深 > 1 时显示「← 返回」 */
      function renderDrawerStack() {
        const top = drawers[drawers.length - 1]
        if (!top || !topic) return null
        const common = {
          key: `drawer-${drawers.length}`,
          onClose: () => setDrawers([]),
          onBack: drawers.length > 1 ? popDrawer : undefined,
        }
        if (top.type === 'item') {
          return h(ItemDrawer, Object.assign({}, common, {
            topicId: topic.id,
            itemId: top.itemId,
            onChanged: () => afterTopicChanged(topic),
            onOpenSeller: top.analysis ? (name) => pushDrawer({ type: 'seller', name }) : undefined,
          }))
        }
        return h(AnalysisDrawer, Object.assign({}, common, {
          view: top,
          onOpen: pushDrawer,
          onWatchSeller: async (name) => {
            await rpc('topics.watchAdd', { id: topic.id, type: 'seller', value: name })
            await afterTopicChanged(topic)
          },
        }))
      }

      /** 课题级页面 / 旧逐词页面的切换开关（分析、方案、跟踪三个阶段共用） */
      function renderLegacySwitch(stageKey, newLabel, oldLabel) {
        const legacy = Boolean(legacyView[stageKey])
        const pick = (on) => setLegacyView((v) => Object.assign({}, v, { [stageKey]: on }))
        return h('div', { className: 'xhy-row', key: `${stageKey}-switch` },
          h('div', { className: 'xhy-pseg', role: 'tablist', 'aria-label': `${newLabel}视图` },
            h('button', { type: 'button', role: 'tab', 'aria-selected': !legacy, className: legacy ? '' : 'on', onClick: () => pick(false) }, newLabel),
            h('button', { type: 'button', role: 'tab', 'aria-selected': legacy, className: legacy ? 'on' : '', onClick: () => pick(true) }, oldLabel)))
      }

      /** 主区：账号管理优先；否则课题头 + 阶段内容（滚动区统一 1180 宽） */
      function renderMain() {
        if (tab === 'accounts') {
          return h('main', { className: 'xhy-main', key: 'main' },
            h('div', { className: 'xhy-scroll' },
              h('div', { className: 'xhy-wrap' },
                h('div', { className: 'xhy-row' },
                  h('button', { type: 'button', className: 'xhy-btn sm', onClick: () => setTab('research') }, '← 返回课题')),
                renderAccounts())))
        }
        if (!topic) {
          return h('main', { className: 'xhy-main', key: 'main' },
            h('div', { className: 'xhy-scroll' },
              h('div', { className: 'xhy-wrap' },
                h('div', { className: 'xhy-empty', style: { margin: '40px auto' } },
                  topicBoot.loading ? '读取课题…' : '还没有课题，点右上「+ 新课题」写一句需求'))))
        }
        let body = null
        if (stage === 'intake') {
          body = h(IntakeStage, {
            key: `intake-${topic.id}`,
            topic,
            onSaved: (t) => afterTopicChanged(t),
            onDeleted: () => { setSelTopic(''); afterTopicChanged(null) },
          })
        } else if (stage === 'collect') {
          body = h(CollectStage, {
            key: `collect-${topic.id}`,
            topic,
            onChanged: () => afterTopicChanged(topic),
            autoStart: autoCollect === topic.id,
            onAutoStartDone: () => setAutoCollect(''),
          })
        } else if (stage === 'filter') {
          body = h(FilterStage, { key: `filter-${topic.id}`, topic, version: filterVersion, onOpenItem: (it) => setDrawers([{ type: 'item', itemId: it.itemId }]) })
        } else if (stage === 'analyze') {
          const legacy = Boolean(legacyView.analyze)
          body = h(React.Fragment, null,
            renderLegacySwitch('analyze', '课题分析', '逐词报告（旧）'),
            legacy
              ? h(React.Fragment, { key: 'legacy' }, renderKeywordSwitch(), renderTabs(),
                  tab === 'compare' ? renderCompare() : tab === 'insight' ? renderInsight() : renderResearch())
              : h(AnalyzeStage, { key: `analyze-${topic.id}`, topic, version: filterVersion, onOpen: (view) => setDrawers([view]) }))
        } else if (stage === 'decide') {
          body = h(DecideStage, {
            key: `decide-${topic.id}`,
            topic,
            // 后端已按决策改好频率与阶段：刷新课题后跳到建议的下一阶段
            onSaved: (t) => { afterTopicChanged(t); setStage(t.stage) },
          })
        } else if (stage === 'plan') {
          body = h(React.Fragment, null,
            renderLegacySwitch('plan', '课题方案', '逐词方案（旧）'),
            legacyView.plan
              ? h(React.Fragment, { key: 'legacy' }, renderKeywordSwitch(), renderPlanTab())
              : h(PlanStage, { key: `plan-${topic.id}`, topic, onOpenItem: (itemId) => setDrawers([{ type: 'item', itemId }]) }))
        } else {
          body = h(React.Fragment, null,
            renderLegacySwitch('track', '课题跟踪', '逐词监控（旧）'),
            legacyView.track
              ? h(React.Fragment, { key: 'legacy' }, renderKeywordSwitch(), renderWatchBlock())
              : h(TrackStage, { key: `track-${topic.id}`, topic, onChanged: () => afterTopicChanged(topic), onOpen: (view) => setDrawers([view]) }))
        }
        return h('main', { className: 'xhy-main', key: 'main' },
          renderTopicHead(),
          h('div', { className: 'xhy-scroll' },
            h('div', { className: 'xhy-wrap' }, body)))
      }

      /* ---- 调研 ---- */
      function renderResearch() {
        if (!subjects.length) {
          return h('div', { className: 'xhy-panel', key: 'p' },
            h('div', { className: 'xhy-shead' },
              h('div', null,
                h('h1', null, '还没有研究对象'),
                h('div', { className: 'sub' }, '点左上「新课题」写一句需求，确认搜索词后再跑第一轮采集'))),
            h('div', { className: 'xhy-box' }, h('div', { className: 'xhy-empty' },
              '对象库是空的。先建一个课题——关键词看市场、商品看对手、卖家看铺货节奏。',
              h('div', { style: { marginTop: '9px' } },
                h('button', { type: 'button', className: 'xhy-btn sm', onClick: () => setIntakeOpen(true) }, '+ 新课题')))))
        }
        if (!current) {
          return h('div', { className: 'xhy-panel', key: 'p' },
            h('div', { className: 'xhy-empty' }, '在左边选一个课题，或在上方切换搜索词'))
        }
        const rep = currentReport
        const latest = (rep && rep.latest) || {}
        const prev = (rep && rep.previous) || {}
        const changes = (rep && rep.changes) || {}
        const opp = (rep && rep.opportunity) || {}
        const days = rep ? num(rep.days) : null
        const cadence = CADENCE_LABEL[current.cadence] || '手动采集'
        const dSupply = num(changes.supply)
        const dPrice = num(changes.priceMedian)
        const dDensity = num(changes.wantDensity)

        // 上一期的想要合计（用于「想要增量」卡）；没有更早的数据就返回 null，不补 0
        const prevDayTotal = () => (prev && prev.wantTotal !== undefined ? prev.wantTotal : null)
        const cards = [
          {
            key: 'supply',
            k: '供给量',
            v: int(latest.supply),
            d: dSupply === null ? '无对比日' : `环比 ${pct(dSupply)}`,
            tone: dSupply === null ? '' : dSupply < 0 ? 'down' : 'up',
            copy: `供给量：${int(latest.supply)}${dSupply === null ? '' : `（环比 ${pct(dSupply)}）`}｜${current.name}`,
          },
          {
            key: 'priceMedian',
            k: '价格中位',
            v: money(latest.priceMedian),
            d: dPrice === null ? '无对比日' : `环比 ${pct(dPrice)}`,
            tone: dPrice === null ? '' : dPrice < 0 ? 'down' : 'up',
            copy: `价格中位：${money(latest.priceMedian)}${dPrice === null ? '' : `（环比 ${pct(dPrice)}）`}｜${current.name}`,
          },
          {
            key: 'priceP25',
            k: 'P25 – P75',
            v: `${money(latest.priceP25)}–${money(latest.priceP75)}`,
            d: '样本分位',
            tone: '',
            copy: `P25–P75：${money(latest.priceP25)} – ${money(latest.priceP75)}｜${current.name}`,
          },
          {
            key: 'wantDensity',
            k: '想要密度',
            v: one(latest.wantDensity),
            d: dDensity === null ? '无对比日' : `环比 ${pct(dDensity)}`,
            tone: dDensity === null ? '' : dDensity >= 0 ? 'up' : 'down',
            copy: `想要密度：${one(latest.wantDensity)}${dDensity === null ? '' : `（环比 ${pct(dDensity)}）`}｜${current.name}`,
          },
          {
            key: 'wantTotal',
            k: '想要合计',
            v: int(latest.wantTotal),
            d: `样本 ${int(latest.sampled)} 条`,
            tone: '',
            copy: `想要合计：${int(latest.wantTotal)}（样本 ${int(latest.sampled)} 条）｜${current.name}`,
          },
          {
            // 闲鱼不公开浏览量，用「想要数日增量」当热度趋势的替代指标
            key: 'wantDelta',
            k: '想要增量',
            v: (() => {
              const cur = num(latest.wantTotal)
              const prevWant = num(prevDayTotal())
              if (cur === null || prev === null) return '—'
              const d = cur - prev
              return (d > 0 ? '+' : '') + int(d)
            })(),
            d: (() => {
              const cur = num(latest.wantTotal)
              const prevWant = num(prevDayTotal())
              if (cur === null || prev === null) return '无对比日'
              const rate = prev === 0 ? null : ((cur - prev) / prev) * 100
              return rate === null ? '较昨日 +—' : `较昨日 ${rate > 0 ? '+' : ''}${rate.toFixed(1)}%`
            })(),
            tone: (() => {
              const cur = num(latest.wantTotal)
              const prevWant = num(prevDayTotal())
              if (cur === null || prev === null) return ''
              return cur - prev > 0 ? 'up' : cur - prev < 0 ? 'down' : ''
            })(),
            copy: (() => {
              const cur = num(latest.wantTotal)
              const prevWant = num(prevDayTotal())
              if (cur === null || prev === null) return `想要增量：样本不足｜${current.name}`
              return `想要增量：${cur - prev > 0 ? '+' : ''}${cur - prev}（${int(prev)} → ${int(cur)}）｜${current.name}`
            })(),
          },
          {
            key: 'score',
            k: '机会分',
            v: num(opp.score) === null ? '—' : String(Math.round(num(opp.score))),
            d: num(opp.score) === null ? '样本不足' : opp.partial ? '部分分（权重 < 100）' : '三项加权',
            tone: '',
            copy: `机会分：${num(opp.score) === null ? '样本不足' : Math.round(num(opp.score))}｜${current.name}`,
          },
        ]

        return h(
          'section',
          { className: 'xhy-panel', key: 'p' },
          h('div', { className: 'xhy-shead' },
            h('div', { style: { minWidth: 0 } },
              h('h1', null, current.name || current.id),
              h('div', { className: 'sub' },
                `${TYPE_LABEL[current.type] || current.type || '—'} · ${days === null ? '未采集' : `${days} 天快照`} · ${cadence}`,
                current.note ? ` · ${current.note}` : '')),
            h('div', { className: 'xhy-actions' },
              h('button', {
                type: 'button',
                className: 'xhy-btn',
                disabled: collecting,
                title: '真跑一轮采集（会打开浏览器搜索闲鱼，受冷却限制）',
                onClick: runCollect,
              }, collecting ? '采集中…' : '采集一轮'),
              h('button', {
                type: 'button',
                className: 'xhy-btn primary',
                onClick: () => setTab('plan'),
              }, '出方案'))),

          currentReportErr
            ? h('div', { className: 'xhy-err-line', key: 'err' }, `报告读取失败：${currentReportErr}`)
            : null,

          currentLoading && !rep
            ? h('div', { className: 'xhy-empty' }, '读取报告…')
            : null,

          !rep && !currentLoading && !currentReportErr
            ? h('div', { className: 'xhy-card', key: 'nodata', style: { cursor: 'default', gridColumn: '1 / -1' } },
                h('div', { className: 'k' }, '还没有数据'),
                h('div', { className: 'v', style: { fontSize: '14px', fontWeight: 500 } }, '这个对象刚建好，等第一轮采集'),
                h('div', { className: 'd', style: { marginTop: '4px', whiteSpace: 'normal' } },
                  '采集需要平台登录态；走采集服务，不会动账号设置。'),
                h('div', { className: 'xhy-row', style: { marginTop: '10px' } },
                  h('button', {
                    type: 'button',
                    className: 'xhy-btn primary',
                    disabled: collecting,
                    onClick: runCollect,
                  }, collecting ? '采集中…' : '开始采集这一轮'),
                  h('span', { className: 'xhy-muted', style: { fontSize: '11.5px' } },
                    '点一下就会打开浏览器搜这个词；30 分钟冷却中不能重复触发')))
            : null,

          rep
            ? h('div', { className: 'xhy-cards', key: 'cards' },
                cards.map((c) =>
                  h('div', {
                    key: c.key,
                    className: 'xhy-card',
                    role: 'button',
                    tabIndex: 0,
                    title: '点开看这项的算法与明细',
                    onClick: () => openDrill(c.key),
                    onKeyDown: (ev) => {
                      if (ev.key === 'Enter' || ev.key === ' ') {
                        ev.preventDefault()
                        openDrill(c.key)
                      }
                    },
                  },
                    h(CopyIconBtn, { text: c.copy, label: '已复制指标', title: `复制 ${c.k}` }),
                    h('div', { className: 'k' }, c.k),
                    h('div', { className: 'v' }, c.v),
                    h('div', { className: `d ${c.tone}` }, c.d),
                    h('div', { className: 'hint' }, '点开明细 ↓')))
              )
            : null,

          drill ? h(React.Fragment, null, h('div', { className: 'xhy-scrim', onClick: () => setDrill(null) }), renderDrill()) : null,
          renderWatchSheet(),
          renderAddItem(),

          rep
            ? h('div', { className: 'xhy-grid2', key: 'charts' },
                h('div', { className: 'xhy-box' },
                  h('div', { className: 'xhy-boxh' },
                    h('h3', null, '趋势'),
                    h('span', { className: 'hint' },
                      h('span', { className: 'xhy-legend' },
                        h('span', null, h('i', { style: { background: BRAND } }), '价格中位'),
                        h('span', null, h('i', { style: { background: CHART2 } }), '供给量')),
                      h(CopyTextBtn, {
                        label: '复制趋势',
                        text: ['day\t供给量\t价格中位\t想要密度', ...((rep.trend || []).map((r) =>
                          `${r.day}\t${tsvCell(int(r.supply))}\t${tsvCell(money(r.priceMedian))}\t${tsvCell(one(r.wantDensity))}`))].join('\n'),
                      }))),
                  h('div', { className: 'xhy-boxb' },
                    h(TrendChart, {
                      trend: rep.trend || [],
                      hint: (rep.dataQuality && rep.dataQuality.trendOk === false)
                        ? '样本/天数不足，不出趋势线'
                        : '只有 1 天快照，趋势线画不出来',
                    })))
                ,
                h('div', { className: 'xhy-box' },
                  h('div', { className: 'xhy-boxh' }, h('h3', null, '价格带')),
                  h('div', { className: 'xhy-boxb' }, h(PriceBand, {
                    latest,
                    key: `band-${sel}-${latest.day || ''}`,
                  }))))
            : null,

          rep ? renderWatchBlock() : null,

          rep
            ? h('div', { className: 'xhy-box', key: 'items' }, renderItemsBox(rep, latest))
            : null,

          h('div', { style: { fontSize: '11.5px', color: T3, lineHeight: 1.7 }, key: 'foot' },
            '口径提醒：想要数不是成交量（闲鱼不公开销量）；供给量是搜索匹配数，含擦边与重复铺货，只看相对变化；价格取样本分位，不是全量。'),
        )
      }

      /* ---- 指标下钻 ---- */
      function renderDrill() {
        const metric = drill.metric
        const def = METRIC_DEF[metric] || { label: metric, stat: metric, formula: '', why: '' }
        const data = drill.data || {}
        const rep = currentReport
        const localSeries = ((rep && rep.trend) || []).map((r) => ({
          day: r.day,
          value: r ? r[def.stat] : null,
        })).filter((r) => num(r.value) !== null)
        const series = Array.isArray(data.series) && data.series.length
          ? data.series.map((r) => ({ day: (r && (r.day || r.date)) || '—', value: r ? r.value : null }))
          : localSeries
        const formula = data.formula || def.formula
        const why = data.why || def.why
        const sample = Array.isArray(data.sample) ? data.sample : []
        const rawSeries = series.map((r) => `${r.day}\t${r.value === null || r.value === undefined ? '' : r.value}`).join('\n')
        const isSupply = metric === 'supply' || def.noSample

        return h(
          'div',
          { className: 'xhy-sheet', key: 'drill', role: 'dialog', 'aria-label': '指标下钻' },
          h('div', { className: 'sh' },
            h('h3', null, `${def.label} · 下钻明细`),
            h('span', { className: 'xhy-muted', style: { fontSize: '11px' } }, current ? current.name : ''),
            drill.loading ? h('span', { className: 'xhy-muted', style: { fontSize: '11px' } }, '读取中…') : null,
            h('span', { className: 'cls' },
              h(CopyTextBtn, { label: '复制序列', text: rawSeries || '（无数据）' }),
              h(CopyTextBtn, { label: '复制口径', text: `${current ? current.name : ''} · ${def.label}\n${formula}` }),
              h('button', { type: 'button', className: 'xhy-cp', title: '收起', 'aria-label': '收起下钻', onClick: () => setDrill(null) }, h(IcoX, { size: 13 })))),
          h('div', { className: 'sbd' },
            drill.error
              ? h('div', { className: 'xhy-err-line' }, `drill 接口失败，下面是本地报告的口径与序列：${drill.error}`)
              : null,
            h('div', null,
              h('div', { style: { fontSize: '11px', color: T2, marginBottom: '4px' } }, '口径'),
              h('div', { className: 'xhy-formula' }, formula)),
            why ? h('div', { style: { fontSize: '11.5px', color: T2, lineHeight: 1.7 } }, why) : null,
            h('div', { className: 'xhy-kv2' },
              series.length
                ? series.map((r, i) => h('div', { key: `k${i}` },
                    h('b', null, dayText(r.day)),
                    h('span', null, metric === 'score' ? (num(r.value) === null ? '—' : String(Math.round(num(r.value)))) :
                      metric.indexOf('price') === 0 ? money(r.value) :
                      metric === 'supply' || metric === 'wantTotal' ? int(r.value) : one(r.value))))
                : h('div', null, h('b', null, '—'), h('span', null, '无数据'))),
            isSupply
              ? h('div', { style: { fontSize: '12px', color: T2, lineHeight: 1.7 } },
                  h('b', { style: { color: T1 } }, '匹配总数无明细。'),
                  '供给量来自搜索结果的 reported_match_count，是一个总数，没有逐条商品可以下钻——给它编明细就是造假。要看具体商品，点下面的样本商品表。')
              : renderDrillSample(sample, metric),
            h('div', { className: 'xhy-row' },
              h(CopyTextBtn, { label: '复制序列（TSV）', text: rawSeries || '（无数据）' }),
              h(CopyTextBtn, { label: '复制公式', text: formula }),
              h('span', { className: 'xhy-muted', style: { fontSize: '10.5px' } }, '序列按天升序；缺的值为空，不补 0')),
          ),
        )
      }

      function renderDrillSample(sample, metric) {
        if (!sample.length) {
          const rep = currentReport
          const items = (rep && Array.isArray(rep.items)) ? rep.items : []
          if (!items.length) {
            return h('div', { className: 'xhy-empty', style: { padding: '10px' } }, '这次没有返回相关样本明细')
          }
          const sorted = items.slice()
          if (metric === 'wantDensity' || metric === 'wantTotal') {
            sorted.sort((a, b) => (num(b.want) || 0) - (num(a.want) || 0))
          } else if (metric.indexOf('price') === 0) {
            sorted.sort((a, b) => (num(a.price) || 0) - (num(b.price) || 0))
          }
          return h('div', { className: 'xhy-tablewrap' },
            h('table', { className: 'xhy-table' },
              h('thead', null, h('tr', null,
                h('th', { style: { width: '64px' } }, metric.indexOf('price') === 0 ? '价格' : '想要'),
                h('th', null, '商品标题'))),
              h('tbody', null, sorted.slice(0, 10).map((it, i) =>
                h('tr', { key: it.itemId || i },
                  h('td', { className: 'xhy-num', style: { color: T2 } },
                    metric.indexOf('price') === 0 ? money(it.price) : int(it.want)),
                  h('td', { className: 'xhy-muted', style: { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }, title: it.title },
                    it.title || '—'))))),
            h('div', { className: 'xhy-muted', style: { fontSize: '10.5px', marginTop: '6px' } }, '样本排序示意，用于核对口径；完整样本见下方表格'))
        }
        const first = sample[0]
        if (first && typeof first === 'object') {
          const keys = Object.keys(first).slice(0, 4)
          return h('div', { className: 'xhy-tablewrap' },
            h('table', { className: 'xhy-table' },
              h('thead', null, h('tr', null, keys.map((k) => h('th', { key: k }, k)))),
              h('tbody', null, sample.slice(0, 12).map((row, i) =>
                h('tr', { key: i }, keys.map((k) =>
                  h('td', { key: k, style: { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } },
                    row && row[k] !== null && row[k] !== undefined ? String(row[k]) : '—')))))))
        }
        return h('div', { className: 'xhy-formula' }, sample.slice(0, 12).map((x) => String(x)).join('\n'))
      }

      /* ---- 样本商品表 ---- */
      /** 相关性筛选条：显示 AI 判定统计，可切换「相关 / 被剔除」 */
      function renderFilterBar() {
        const st = filterState.stats
        if (!st) {
          return filterState.loading
            ? h('div', { className: 'xhy-fbar' }, h('span', { className: 'xhy-muted' }, 'AI 正在判定相关性…'))
            : filterState.error
              ? h('div', { className: 'xhy-fbar' }, h('span', { className: 'xhy-muted' }, `相关性判定失败：${filterState.error}`))
              : null
        }
        const label = filterState.mode === 'ai' ? 'AI 判定' : filterState.mode === 'cache' ? 'AI 判定（缓存）' : '规则判定'
        return h('div', { className: 'xhy-fbar' },
          h('span', { className: 'xhy-fbadge' }, label),
          h('span', { className: 'xhy-muted' },
            `相关 ${st.relevant} 条 · 剔除 ${st.dropped} 条 / 共 ${st.total} 条`),
          h('span', { className: 'sp' },
            h('button', {
              type: 'button',
              className: `xhy-fbtn${showDropped ? '' : ' on'}`,
              onClick: () => { setShowDropped(false); setItemsShown(PAGE_SIZE) },
            }, `只看相关（${st.relevant}）`),
            h('button', {
              type: 'button',
              className: `xhy-fbtn${showDropped ? ' on' : ''}`,
              onClick: () => { setShowDropped(true); setItemsShown(PAGE_SIZE) },
            }, `被剔除（${st.dropped}）`),
            h('button', {
              type: 'button',
              className: 'xhy-fbtn',
              title: '重新调用模型判定',
              onClick: () => runFilter(sel, true),
            }, filterState.loading ? '判定中…' : '重新判定')))
      }

      function renderItemsBox(rep, latest) {
        const allItems = Array.isArray(rep.items) ? rep.items : []
        // 相关性判定按「标题前 60 字」对齐（与后端缓存 key 一致）
        const judgeOf = new Map()
        for (const j of filterState.items) judgeOf.set(String(j.title || '').slice(0, 60), j)
        const related = []
        const droppedList = []
        for (const it of allItems) {
          const j = judgeOf.get(String(it.title || '').slice(0, 60))
          if (!j || j.relevant) related.push(it)
          else droppedList.push({ ...it, _reason: j.reason || '判定为无关' })
        }
        const items = showDropped ? droppedList : related
        if (!items.length) {
          const noData = allItems.length === 0
          return h(React.Fragment, null,
            // 空态也要给「手动添加」入口：样本为空时恰恰最需要手工补一条
            h('div', { className: 'xhy-boxh' },
              h('h3', null, '样本商品'),
              h('span', { className: 'hint' },
                h('button', {
                  type: 'button',
                  className: 'xhy-btn sm',
                  title: '粘贴闲鱼商品链接，手动加进样本',
                  onClick: () => setAddItemForm({ url: '', title: '', price: '', want: '', seller: '', region: '' }),
                }, '+ 手动添加'))),
            h('div', { className: 'xhy-empty' },
              noData
                ? '这次 report 没有返回样本商品（items）。可以直接点上面「+ 手动添加」补一条。'
                : showDropped
                  ? '没有被剔除的商品'
                  : `${allItems.length} 条样本都被判定为不相关——点上面的「被剔除」可以看理由`),
            noData ? null : renderFilterBar(),
            h('div', { className: 'xhy-pager' }, h('span', null, '')))
        }

        // 字段规整：价格转数字、想要只取纯数字、时间标准化（采集端字段形态不统一）
        const norm = items.map((it, i) => {
          const price = num(it.price)
          const want = num(it.want)
          return {
            raw: it,
            idx: i + 1,
            itemId: it.itemId || '',
            title: it.title || '—',
            price,
            want,
            views: num(it.views) !== null ? num(it.views) : num(it.view) ,
            seller: it.seller || '—',
            region: it.region || '—',
            time: it.time || it.publishTime || it.publish_at || it.createdAt || '',
            rank: num(it.rank),
            originalPrice: num(it.original_price || it.originalPrice),
            badge: String(it.badge || ''),
            labels: Array.isArray(it.labels) ? it.labels.map((l) => l && l.text).filter(Boolean) : [],
            firstSeen: it.firstSeen || '',
            url: it.url || (it.itemId ? `https://www.goofish.com/item?id=${encodeURIComponent(it.itemId)}` : ''),
          }
        })

        const sortKey = itemsSort.key
        const dir = itemsSort.dir === 'asc' ? 1 : -1
        const sorted = [...norm].sort((a, b) => {
          if (sortKey === 'time') {
            const av = a.time ? String(a.time) : ''
            const bv = b.time ? String(b.time) : ''
            if (!av && !bv) return 0
            if (!av) return 1
            if (!bv) return -1
            return av.localeCompare(bv) * dir
          }
          const av = a[sortKey]
          const bv = b[sortKey]
          const an = typeof av === 'number'
          const bn = typeof bv === 'number'
          if (!an && !bn) return 0
          if (!an) return 1
          if (!bn) return -1
          return (av - bv) * dir
        })

        const total = sorted.length
        const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))
        const shown = Math.max(PAGE_SIZE, Math.min(itemsShown, total))
        const view = sorted.slice(0, shown)

        const maxWant = sorted.reduce((m, it) => Math.max(m, it.want || 0), 0) || 1
        // 浏览量：闲鱼搜索接口与详情接口都不返回该字段，
        // 所以只有采集端确实带回了 views 才显示这一列，否则不摆一列永远的空格。
        const hasViews = sorted.some((it) => it.views !== null && it.views !== undefined)
        const tsv = [
          '#\t标题\t价格\t想要\t浏览量\t卖家\t地区\t时间\t链接',
          ...sorted.map((it, i) =>
            `${i + 1}\t${tsvCell(it.title)}\t${it.price === null ? '' : it.price}\t${it.want === null ? '' : it.want}\t${it.views === null || it.views === undefined ? '' : it.views}\t${tsvCell(it.seller)}\t${tsvCell(it.region)}\t${tsvCell(it.time)}\t${tsvCell(it.url)}`),
        ].join('\n')

        const toggleSort = (key) => {
          if (sortKey === key) setItemsSort({ key, dir: dir === 1 ? 'desc' : 'asc' })
          else setItemsSort({ key, dir: 'desc' })
          setItemsPage(0)
          setItemsShown(PAGE_SIZE)
        }
        // 表头排序按钮：点击列头即排序，当前排序列显示箭头
        const th = (key, label, extra) => {
          const on = key && sortKey === key
          return h('th', {
            className: `${key ? 'sortable' : ''}${on ? ' on' : ''}${extra ? ' ' + extra : ''}`,
            role: key ? 'button' : null,
            tabIndex: key ? 0 : null,
            title: key ? (on ? '再点一次切换升降序' : `按${label}排序`) : undefined,
            onClick: key ? () => toggleSort(key) : undefined,
            onKeyDown: key
              ? (ev) => {
                  if (ev.key === 'Enter' || ev.key === ' ') {
                    ev.preventDefault()
                    toggleSort(key)
                  }
                }
              : undefined,
          },
            label,
            key
              ? h('span', { className: 'sortar' }, on ? (itemsSort.dir === 'asc' ? '↑' : '↓') : '⇅')
              : null)
        }

        return h(React.Fragment, null,
          h('div', { className: 'xhy-boxh' },
            h('h3', null, '样本商品'),
            h('span', { className: 'hint' },
              h('button', {
                type: 'button',
                className: 'xhy-btn sm',
                title: '粘贴闲鱼商品链接，手动加进样本',
                onClick: () => setAddItemForm({ url: '', title: '', price: '', want: '', seller: '', region: '' }),
              }, '+ 手动添加'),
              h(CopyTextBtn, { label: '复制全表', text: tsv }),
              h('span', null, hasViews ? '点行看详情 · 想要数 ≠ 成交量' : '点行看详情 · 想要数 ≠ 成交量（闲鱼不公开浏览量）'))),
          renderFilterBar(),
          h('div', {
            className: 'xhy-tablewrap',
            onScroll: (ev) => {
              const el = ev.currentTarget
              if (!el) return
              if (el.scrollTop + el.clientHeight >= el.scrollHeight - 24) {
                if (shown < total) setItemsShown(Math.min(total, shown + PAGE_SIZE))
              }
            },
          },
            h('table', { className: 'xhy-table' },
              h('colgroup', null,
                h('col', { style: { width: '36px' } }),
                h('col', null),
                h('col', { style: { width: '72px' } }),
                h('col', { style: { width: '64px' } }),
                h('col', { style: { width: '82px' } }),
                hasViews ? h('col', { style: { width: '74px' } }) : null,
                h('col', { style: { width: '96px' } }),
                h('col', { style: { width: '72px' } }),
                h('col', { style: { width: '112px' } }),
                h('col', { style: { width: '64px' } }),
                h('col', { style: { width: '62px' } })),
              h('thead', null, h('tr', null,
                h('th', { className: 'c' }, '#'),
                th(null, '标题'),
                th('price', '价格', 'c'),
                th('originalPrice', '划线价', 'c'),
                th('want', '想要', 'c'),
                hasViews ? th('views', '浏览量', 'c') : null,
                th('seller', '卖家', 'c'),
                h('th', { className: 'c' }, '标签'),
                th('time', '首次观测', 'c'),
                h('th', { className: 'c' }, '地区'),
                h('th', { className: 'c' }, '操作'))),
              h('tbody', null, view.map((it) =>
                h('tr', {
                  key: it.itemId || it.idx,
                  className: 'click',
                  onClick: () => setDrawer({ item: it.raw, url: it.url, subject: current }),
                },
                  h('td', { style: { color: T3 } }, String(it.idx)),
                  h('td', { title: it.title, className: 'ttlcol' },
                    h('span', { className: 'ttl' }, shorten(it.title, 30)),
                    it._reason ? h('span', { className: 'xhy-dropwhy' }, it._reason) : null),
                  h('td', { className: 'c xhy-num' }, it.price === null ? '—' : money(it.price)),
                  h('td', { className: 'c xhy-num', style: { color: T3, textDecoration: it.originalPrice && it.price && it.originalPrice > it.price ? 'line-through' : 'none' } },
                    it.originalPrice === null ? '—' : money(it.originalPrice)),
                  h('td', { className: 'c xhy-num' },
                    h('span', { className: 'xhy-want' },
                      h('b', null, it.want === null ? '—' : String(it.want)),
                      h('span', { className: 'sp' },
                        h('i', { style: { width: `${clamp01((it.want || 0) / maxWant) * 100}%` } })))),
                  hasViews
                    ? h('td', { className: 'c xhy-num', style: { color: T2 } },
                        it.views === null || it.views === undefined ? '—' : int(it.views))
                    : null,
                  h('td', { className: 'c', style: { color: T2 } }, it.seller),
                  h('td', { className: 'c' }, h('span', { className: 'xhy-tagline', title: it.labels.join(' · ') },
                    it.badge || (it.labels[0] || '—'))),
                  h('td', { className: 'c xhy-num', style: { color: T3, fontSize: '10.5px' }, title: '至少从这一天起就在售（观测下界，不是真实上架日）' },
                    it.firstSeen ? it.firstSeen.slice(5) : '—'),
                  h('td', { className: 'c', style: { color: T2 } }, it.region),
                  h('td', { className: 'c' },
                    h('span', { className: 'xhy-rowacts' },
                      h(CopyIconBtn, {
                        label: '已复制商品',
                        title: '复制商品',
                        text: `${it.title}\n价格 ${it.price === null ? '—' : money(it.price)}｜${it.want === null ? '—' : it.want} 人想要｜${it.seller}｜${it.region}\n${it.url}`,
                      }),
                      h('button', {
                        type: 'button',
                        className: 'xhy-rowdel',
                        title: '从样本里移除（不改采集数据，可撤销）',
                        'aria-label': `移除 ${it.title}`,
                        onClick: (ev) => {
                          ev.stopPropagation()
                          removeItem(it.itemId)
                        },
                      }, h(IcoX, { size: 11 })))))))
            )),
          h('div', { className: 'xhy-pager' },
            h('span', null, shown < total
              ? `已显示 ${shown}/${total} 条 · 继续下滑自动加载`
              : `已全部加载（${total} 条）`)),
        )
      }

      /* ---- 监控规则 ---- */
      /** 把告警翻译成可执行动作：不是复述数字，而是「所以该做什么」 */
      function adviseOf(alert) {
        const t = String(((alert && alert.title) || '') + ' ' + ((alert && alert.detail) || ''))
        if (/想要密度|需求密度|想要/.test(t)) return { tone: 'good', text: '需求在聚集 → 可以试水，先上小批量低价款探市场' }
        if (/价格/.test(t)) return { tone: 'bad', text: '价格在下探 → 定价空间被压缩，先跟到中位附近再挂' }
        if (/供给/.test(t)) return { tone: 'bad', text: '卖家在涌入 → 窗口正在关闭，要做尽快，或换细分词' }
        if (/机会分/.test(t)) return { tone: 'good', text: '综合机会过线 → 可以进入选品清单，准备素材与文案' }
        return null
      }

      function renderWatchSheet() {
        if (!watchSheet) return null
        const rules = rulesOf(sel)
        const alerts = (watch.alerts || []).filter((a) => a.subjectId === sel)
        const rep = currentReport
        const v = (w) => {
          const cur = rep && rep.latest ? rep.latest[w.metric] : null
          const label = (WATCH_METRICS.find((m) => m.key === w.metric) || {}).label || w.metric
          if (num(cur) === null) return label + ' —'
          return label + ' ' + (label.indexOf('价格') >= 0 ? money(cur) : label === '想要密度' ? one(cur) : label === '机会分' ? String(Math.round(num(cur))) : int(cur))
        }
        return h(React.Fragment, null,
          h('div', { className: 'xhy-scrim', onClick: () => setWatchSheet(false) }),
          h('div', { className: 'xhy-sheet', role: 'dialog', 'aria-label': '监控与告警' },
            h('div', { className: 'sh' },
              h('h3', null, '监控与告警'),
              h('span', { className: 'meta' }, current ? current.name : ''),
              h('span', { className: 'sp' },
                h(CopyTextBtn, {
                  label: '复制告警',
                  text: alerts.length
                    ? alerts.map((a) => `${a.title || '告警'}\t${a.detail || ''}\t${a.firedAt || ''}`).join('\n')
                    : '（无告警）',
                }),
                h('button', { type: 'button', className: 'xhy-cp', 'aria-label': '关闭', onClick: () => setWatchSheet(false) },
                  h(IcoX, { size: 13 })))),
            h('div', { className: 'sbd' },
              h('div', { style: { fontSize: '11.5px', color: T2 } },
                `${alerts.filter((a) => !a.readAt).length} 条未读 / 共 ${alerts.length} 条告警 · ${rules.length} 条规则`),
              alerts.length
                ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
                    alerts.map((a) =>
                      h('div', { key: a.id, className: `alert${a.readAt ? ' read' : ''}` },
                        h('span', { className: 't' },
                          h('b', null, a.title || '告警'),
                          a.detail ? h('div', { className: 'xhy-muted', style: { marginTop: '3px', whiteSpace: 'normal' } }, a.detail) : null,
                          (() => {
                            const adv = adviseOf(a)
                            return adv ? h('div', { className: 'xhy-adv ' + adv.tone }, h('b', null, '建议动作：'), adv.text) : null
                          })()),
                        h('span', { className: 'tm' }, (a.firedAt || '').slice(0, 16).replace('T', ' ')))))
                : h('div', { className: 'xhy-empty' }, '还没有触发过告警'),
              h('div', { style: { borderTop: `1px solid ${B}`, paddingTop: '10px' } },
                h('div', { style: { fontSize: '11.5px', color: T2, marginBottom: '6px' } }, '规则'),
                rules.length
                  ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
                      rules.map((w) =>
                        h('div', { key: w.id, className: 'xhy-wrow', style: { borderBottom: 'none', padding: '4px 0' } },
                          h('span', { className: 'cond' },
                            `${(WATCH_METRICS.find((m) => m.key === w.metric) || {}).label || w.metric} `,
                            h('b', null, `${w.op} ${w.threshold === undefined ? w.value : w.threshold}`),
                            h('span', { className: 'xhy-muted' }, ` · 当前 ${v(w).replace(/^\S+\s/, '')}`)),
                          h('span', { className: 'xhy-chan' },
                            h('span', { className: (w.channels || []).indexOf('panel') >= 0 ? 'on' : '' }, '面板'),
                            h('span', { className: (w.channels || []).indexOf('im') >= 0 ? 'on' : '' }, 'IM')))))
                  : h('div', { className: 'xhy-empty' }, '这个对象还没有监控规则'))),
            h('div', { className: 'sft' },
              h('button', { type: 'button', className: 'xhy-btn primary', onClick: () => setWatchSheet(false) }, '关闭'))))
      }

      /** 当前值相对阈值的状态：已越过=hot(红)、接近=warm(黄)、安全=safe(绿) */
      function toneOf(rule, current) {
        const cur = num(current)
        const thr = num(rule.threshold === undefined ? rule.value : rule.threshold)
        if (cur === null || thr === null) return ''
        const op = rule.op
        const hit =
          op === '>=' ? cur >= thr :
          op === '>' ? cur > thr :
          op === '<=' ? cur <= thr :
          op === '<' ? cur < thr : false
        if (hit) return 'hot'
        const gap = Math.abs(cur - thr)
        const span = Math.max(Math.abs(thr), 1)
        return gap / span <= 0.1 ? 'warm' : 'safe'
      }

      function renderWatchBlock() {
        const rules = rulesOf(sel)
        const alerts = (watch.alerts || []).filter((a) => a.subjectId === sel)
        const rep = currentReport
        const ruleText = rules.length
          ? rules.map((w) => {
              const label = (WATCH_METRICS.find((m) => m.key === w.metric) || {}).label || w.metric
              return `${current ? current.name : ''}\t${label} ${w.op} ${w.threshold ?? w.value ?? ''}\t通道 ${(w.channels || []).join('+')}\t${w.note || ''}`
            }).join('\n')
          : '（无规则）'
        return h(
          'div',
          { className: 'xhy-watch', key: 'watch' },
          h('div', { className: 'wh' },
            h('h3', null, '监控与告警'),
            h('button', {
              type: 'button',
              className: 'xhy-btn sm',
              title: '在弹窗里看完整内容',
              onClick: () => setWatchSheet(true),
            }, '展开'),
            h('span', { className: 'xhy-tag seller', style: { color: alerts.length ? ERR : T3 } },
              alerts.length ? `${alerts.filter((a) => !a.readAt).length} 条待看` : '无告警'),
            h('span', { className: 'sp', style: { marginLeft: 'auto', display: 'flex', gap: '6px' } },
              h(CopyTextBtn, { label: '复制规则', text: ruleText }))),
          h('div', { className: 'wb' },
            watch.error ? h('div', { className: 'xhy-err-line' }, `监控读取失败：${watch.error}`) : null,
            // 告警条目：原来只渲染规则不渲染告警，等于看不到谁触发了
            alerts.length
              ? h('div', { className: 'alerts' }, alerts.slice(0, 8).map((a) =>
                  h('div', { key: a.id, className: `alert${a.readAt ? ' read' : ''}` },
                    h('span', { className: 't' },
                      h('b', null, a.title || '告警'),
                      a.detail ? h('div', { className: 'xhy-muted', style: { marginTop: '2px' } }, a.detail) : null),
                    h('span', { className: 'tm' }, (a.firedAt || '').slice(11, 16) || '—'))))
              : null,
            rules.length
              ? rules.map((w) => {
                  const label = (WATCH_METRICS.find((m) => m.key === w.metric) || {}).label || w.metric
                  const cur = rep && rep.latest ? rep.latest[w.metric] : null
                  return h('div', { key: w.id, className: 'xhy-wrow' },
                    h('span', { className: 'cond' },
                      `${label} `,
                      h('span', { className: 'xhy-op' }, w.op),
                      h('span', { className: 'xhy-thr' }, String(w.threshold === undefined ? w.value : w.threshold)),
                      h('span', { className: 'xhy-muted' }, ' · 当前 '),
                      h('span', { className: `xhy-mv ${toneOf(w, cur)}` },
                        label.indexOf('价格') >= 0 ? money(cur) : label === '想要密度' ? one(cur) : label === '机会分' ? (num(cur) === null ? '—' : String(Math.round(num(cur)))) : int(cur)),
                      w.note ? h('span', { className: 'xhy-muted' }, ` · ${w.note}`) : null),
                    h('span', { className: 'xhy-chan' },
                      h('span', { className: (w.channels || []).indexOf('panel') >= 0 ? 'on' : '' }, '面板'),
                      h('span', { className: (w.channels || []).indexOf('im') >= 0 ? 'on' : '' }, 'IM')),
                    h('button', {
                      type: 'button',
                      className: 'xhy-cp',
                      title: '删除规则',
                      'aria-label': '删除规则',
                      onClick: () => dropWatch(w),
                    }, h(IcoX, { size: 12 })))
                })
              : h('div', { style: { fontSize: '11.5px', color: T3, padding: '7px 0' } },
                  '这个对象还没有监控规则'),
            watchForm
              ? h('div', { className: 'xhy-wform' },
                  h('label', { className: 'xhy-field' },
                    h('label', null, '指标'),
                    h('select', {
                      value: watchForm.metric,
                      onChange: (ev) => setWatchForm(Object.assign({}, watchForm, { metric: ev.target.value })),
                    }, WATCH_METRICS.map((m) => h('option', { key: m.key, value: m.key }, m.label)))),
                  h('label', { className: 'xhy-field' },
                    h('label', null, '比较符'),
                    h('select', {
                      value: watchForm.op,
                      onChange: (ev) => setWatchForm(Object.assign({}, watchForm, { op: ev.target.value })),
                    }, WATCH_OPS.map((op) => h('option', { key: op, value: op }, op)))),
                  h('label', { className: 'xhy-field' },
                    h('label', null, '阈值'),
                    h('input', {
                      type: 'number',
                      value: watchForm.threshold,
                      onChange: (ev) => setWatchForm(Object.assign({}, watchForm, { threshold: ev.target.value })),
                    })),
                  h('label', { className: 'xhy-field' },
                    h('label', null, '通道'),
                    h('span', { className: 'xhy-chips' },
                      ['panel', 'im'].map((c) =>
                        h('button', {
                          key: c,
                          type: 'button',
                          className: (watchForm.channels || []).indexOf(c) >= 0 ? 'xhy-tag kw' : 'xhy-tag',
                          onClick: () => {
                            const cur = watchForm.channels || []
                            const next = cur.indexOf(c) >= 0 ? cur.filter((x) => x !== c) : cur.concat([c])
                            setWatchForm(Object.assign({}, watchForm, { channels: next }))
                          },
                        }, c === 'panel' ? '面板' : 'IM')))),
                  h('label', { className: 'xhy-field wide' },
                    h('label', null, '备注（可选）'),
                    h('input', {
                      value: watchForm.note,
                      placeholder: '例：密度破 90 就提醒',
                      onChange: (ev) => setWatchForm(Object.assign({}, watchForm, { note: ev.target.value })),
                    })),
                  h('div', { className: 'xhy-row wide' },
                    h('button', {
                      type: 'button',
                      className: 'xhy-btn primary sm',
                      onClick: () => saveWatch({
                        subjectId: sel,
                        metric: watchForm.metric,
                        op: watchForm.op,
                        threshold: Number(watchForm.threshold) || 0,
                        channels: (watchForm.channels || []).length ? watchForm.channels : ['panel'],
                        note: String(watchForm.note || '').trim(),
                        enabled: true,
                      }),
                    }, '保存这条监控'),
                    h('button', { type: 'button', className: 'xhy-btn sm', onClick: () => setWatchForm(null) }, '取消')))
              : h('div', { className: 'xhy-row', style: { paddingTop: '9px' } },
                  h('button', {
                    type: 'button',
                    className: 'xhy-btn sm',
                    onClick: () => {
                      const cur = rep && rep.latest ? rep.latest : {}
                      const base = num(cur.wantDensity) === null ? 50 : cur.wantDensity
                      setWatchForm({
                        metric: 'wantDensity',
                        op: '>=',
                        threshold: String(Math.ceil(base * 1.2)),
                        channels: ['panel', 'im'],
                        note: '',
                      })
                    },
                  }, '+ 加一条监控'),
                  h('span', { className: 'xhy-muted', style: { fontSize: '10.5px' } },
                    '阈值默认取当前值的 1.2 倍，可改；6 小时内同一规则不重复推送'))),
        )
      }

      /* ---- 对比 ---- */
      function renderCompare() {
        const picked = cmpPick
          .map((id) => {
            const s = subjects.find((x) => x.id === id)
            const rep = reports[id] && reports[id].report
            return s ? { subject: s, report: rep || null, loading: !!(reports[id] && reports[id].loading) } : null
          })
          .filter(Boolean)

        const rows = picked.map((row) => {
          const rep = row.report || {}
          const latest = rep.latest || {}
          const ch = rep.changes || {}
          const opp = rep.opportunity || {}
          const trend = (rep.trend || []).map((r) => (r ? r.wantDensity : null))
          return {
            id: row.subject.id,
            name: row.subject.name,
            type: row.subject.type,
            supply: latest.supply,
            median: latest.priceMedian,
            dPrice: ch.priceMedian,
            density: latest.wantDensity,
            wantTotal: latest.wantTotal,
            score: opp.score,
            partial: !!opp.partial,
            trend,
            days: rep.days,
            loading: row.loading,
          }
        })

        const csv = [
          '对象,类型,供给量,价格中位,价格环比,想要密度,想要合计,机会分,天数',
          ...rows.map((r) => [
            csvCell(r.name),
            csvCell(TYPE_LABEL[r.type] || r.type || ''),
            csvCell(num(r.supply) === null ? '' : Math.round(num(r.supply))),
            csvCell(num(r.median) === null ? '' : num(r.median)),
            csvCell(num(r.dPrice) === null ? '' : `${num(r.dPrice).toFixed(1)}%`),
            csvCell(num(r.density) === null ? '' : num(r.density).toFixed(2)),
            csvCell(num(r.wantTotal) === null ? '' : Math.round(num(r.wantTotal))),
            csvCell(num(r.score) === null ? '' : Math.round(num(r.score))),
            csvCell(r.days === null || r.days === undefined ? '' : r.days),
          ].join(',')),
        ].join('\n')

        return h(
          'section',
          { className: 'xhy-panel', key: 'p' },
          h('div', { className: 'xhy-shead' },
            h('div', { style: { minWidth: 0 } },
              h('h1', null, '对象并排'),
              h('div', { className: 'sub' }, '单看一个指标一定会误判——价格、供给、需求必须同时看；勾选 2–5 个对象')),
            h('div', { className: 'xhy-actions' },
              h('button', {
                type: 'button',
                className: 'xhy-btn',
                disabled: rows.length < 2,
                onClick: () => doCopy(csv, '已复制对比表（CSV）'),
              }, '整表复制 CSV'),
              h('button', { type: 'button', className: 'xhy-btn', onClick: () => setTab('research') }, '回调研'))),

          h('div', { className: 'xhy-box', key: 'pick' },
            h('div', { className: 'xhy-boxh' },
              h('h3', null, '选择对象'),
              h('span', { className: 'hint' }, `${cmpPick.length} / 5 已选`)),
            h('div', { className: 'xhy-boxb' },
              h('div', { className: 'xhy-chips' },
                subjects.map((s) => {
                  const on = cmpPick.indexOf(s.id) >= 0
                  return h('button', {
                    key: s.id,
                    type: 'button',
                    className: on ? 'xhy-tag kw' : 'xhy-tag',
                    style: { padding: '3px 9px', fontSize: '11.5px', borderRadius: '999px' },
                    disabled: !on && cmpPick.length >= 5,
                    title: !on && cmpPick.length >= 5 ? '最多对比 5 个' : s.name,
                    onClick: () => {
                      setCmpPick((prev) => {
                        if (prev.indexOf(s.id) >= 0) return prev.filter((x) => x !== s.id)
                        if (prev.length >= 5) return prev
                        return prev.concat([s.id])
                      })
                    },
                  }, `${on ? '✓ ' : ''}${s.name}`)
                })))),

          rows.length < 2
            ? h('div', { className: 'xhy-empty' }, '至少勾选 2 个对象才能并排对比')
            : h('div', { className: 'xhy-box', key: 'tbl' },
                h('div', { className: 'xhy-tablewrap' },
                  h('table', { className: 'xhy-table' },
                    h('colgroup', null,
                      h('col', { key: 'a', style: { width: '18%' } }),
                      h('col', { key: 'b', style: { width: '11%' } }),
                      h('col', { key: 'c', style: { width: '11%' } }),
                      h('col', { key: 'd', style: { width: '11%' } }),
                      h('col', { key: 'e', style: { width: '11%' } }),
                      h('col', { key: 'f', style: { width: '11%' } }),
                      h('col', { key: 'g', style: { width: '9%' } }),
                      h('col', { key: 'h', style: { width: '14%' } })),
                    h('thead', null, h('tr', null,
                      ['对象', '供给量', '价格中位', '价格环比', '想要密度', '想要合计', '机会分', '走势'].map((t, i) =>
                        h('th', { key: t, className: i >= 1 && i <= 6 ? 'r' : '' }, t)))),
                    h('tbody', null, rows.map((r) => {
                      const dP = num(r.dPrice)
                      return h('tr', { key: r.id },
                        h('td', { title: r.name }, r.name || '—'),
                        h('td', { className: 'r xhy-num' }, num(r.supply) === null ? '—' : int(r.supply)),
                        h('td', { className: 'r xhy-num' }, money(r.median)),
                        h('td', { className: 'r xhy-num', style: { color: dP === null ? T3 : dP < 0 ? OK : ERR } },
                          dP === null ? '—' : pct(dP)),
                        h('td', { className: 'r xhy-num' }, one(r.density)),
                        h('td', { className: 'r xhy-num' }, int(r.wantTotal)),
                        h('td', { className: 'r' },
                          num(r.score) === null
                            ? h('span', { className: 'xhy-muted' }, '—')
                            : h('b', { className: 'xhy-num', style: { color: scoreTone(r.score) === 'ok' ? OK : scoreTone(r.score) === 'warn' ? WARN : ERR } },
                                String(Math.round(num(r.score)))),
                          r.partial ? h('span', { className: 'xhy-tag seller', style: { marginLeft: '4px' } }, '样本不足') : null),
                        h('td', null, h(Spark, { values: r.trend, width: 84, height: 20 })))
                    }))))),

          h('div', { className: 'xhy-note', key: 'note', style: { borderLeftColor: BRAND } },
            h('b', null, '怎么读：'),
            '「想要密度」高 + 「供给量」低 = 供不应求；「价格环比」为负而密度在涨 = 还在抢量阶段，适合低价切入；机会分标「样本不足」的对象排序置底。'),
        )
      }

      /* ---- 洞察 ---- */
      function renderInsight() {
        const list = insights
        return h(
          'section',
          { className: 'xhy-panel', key: 'p' },
          h('div', { className: 'xhy-shead' },
            h('div', { style: { minWidth: 0 } },
              h('h1', null, 'AI 洞察'),
              h('div', { className: 'sub' }, '每条结论都必须带可核对的数字——没有证据的话不说；证据对不上就丢弃')),
            h('div', { className: 'xhy-actions' },
              h('button', {
                type: 'button',
                className: 'xhy-btn',
                disabled: !list.length,
                onClick: () => doCopy(insightsToText(list), '已复制全部洞察'),
              }, '复制全部洞察'),
              dismissedInsights.length
                ? h('button', {
                    type: 'button',
                    className: 'xhy-btn',
                    title: `已隐藏 ${dismissedInsights.length} 条`,
                    onClick: restoreInsights,
                  }, `恢复已删除（${dismissedInsights.length}）`)
                : null)),

          !current
            ? h('div', { className: 'xhy-empty', key: 'noselect' }, '先在左边选一个研究对象')
            : !currentReport
              ? h('div', { className: 'xhy-empty', key: 'noreport' }, currentLoading ? '读取报告…' : '这个对象还没有报告，先跑一轮采集')
              : null,

          list.map((x) =>
            h('div', { key: x.id, className: `xhy-insight ${x.tone || 'info'}` },
              h('h4', null,
                h('span', { className: 't' }, ...richText(x.title)),
                h('span', { className: 'xhy-badge' }, '规则'),
                h('span', { className: 'sp' },
                  h(CopyTextBtn, {
                    label: '复制这条',
                    text: `${x.title}\n${x.body}\n判据：${x.why}\n证据：${(x.evi || []).join(' / ')}`,
                  }),
                  h('button', {
                    type: 'button',
                    className: 'xhy-btn',
                    title: '删除这条洞察（只影响本机显示，可恢复）',
                    'aria-label': `删除洞察 ${x.title}`,
                    style: { padding: '3px 8px', fontSize: '11px', marginLeft: '6px' },
                    onClick: () => dismissInsight(x.title),
                  }, h(IcoX, { size: 11 }), '删除'))),
              h('p', null, ...richText(x.body)),
              h('div', { className: 'why' }, ...richText(`判据：${x.why}`)),
              x.evi && x.evi.length
                ? h('div', { className: 'xhy-evi' }, x.evi.map((e, i) => h('code', { key: i }, e)))
                : null,
              x.evi && x.evi.length
                ? h('div', { className: 'xhy-row', style: { justifyContent: 'flex-end' } },
                    h(CopyTextBtn, { label: '复制证据', text: x.evi.join('\n') }))
                : null)),

          list.length
            ? h('div', { className: 'xhy-row', key: 'allcp', style: { justifyContent: 'flex-end' } },
                h(CopyTextBtn, { label: '复制全部洞察', text: insightsToText(list) }))
            : null,

          h('div', { className: 'xhy-note', key: 'src', style: { borderLeftColor: T3 } },
            h('b', null, '这些结论怎么来的：'),
            '按固定判据从当前报告的数字推导（不调用模型，也不会编数）；需要更长推理时用右下角问答，它会引用指标，并在证据对不上时降级说明。'),
        )
      }

      /* ---- 出方案 ---- */
      /** AI 从真实高想要商品里总结的写法规律 */
      function renderPatternsBox() {
        const st = patterns
        const d = st.data
        if (st.loading) {
          return h('div', { className: 'xhy-box' },
            h('div', { className: 'xhy-boxh' }, h('h3', null, '怎么写才卖得动')),
            h('div', { className: 'xhy-empty' }, '正在分析样本标题…'))
        }
        if (st.error) {
          return h('div', { className: 'xhy-box' },
            h('div', { className: 'xhy-boxh' }, h('h3', null, '怎么写才卖得动')),
            h('div', { className: 'xhy-empty' }, `分析失败：${st.error}`))
        }
        if (!d) return null
        if (d.mode !== 'ai' || !d.patterns) {
          return h('div', { className: 'xhy-box' },
            h('div', { className: 'xhy-boxh' },
              h('h3', null, '怎么写才卖得动'),
              h('span', { className: 'hint' },
                h('button', { type: 'button', className: 'xhy-btn sm', onClick: () => loadPatterns(sel) }, '重试'))),
            h('div', { className: 'xhy-empty' }, st.note || '暂时拿不到写法分析'),
            d.samples && d.samples.length
              ? h('div', { className: 'xhy-tablewrap', style: { padding: '0 12px 10px' } },
                  h('div', { className: 'xhy-muted', style: { fontSize: '10.5px', marginBottom: '4px' } },
                    `参考样本（${d.relatedCount}/${d.totalCount} 条同关键词，按想要数排序）`),
                  h('table', { className: 'xhy-table' },
                    h('thead', null, h('tr', null, h('th', { style: { width: '64px' } }, '想要'), h('th', null, '标题'))),
                    h('tbody', null, d.samples.map((s2) => h('tr', { key: s2.itemId },
                      h('td', { className: 'c xhy-num' }, String(s2.want || 0)),
                      h('td', { title: s2.title }, s2.title.slice(0, 50)))))))
              : null)
        }

        const p = d.patterns
        return h('div', { className: 'xhy-box' },
          h('div', { className: 'xhy-boxh' },
            h('h3', null, '怎么写才卖得动'),
            h('span', { className: 'hint' },
              h('span', null, `AI 从 ${d.samples.length} 条高想要商品总结`),
              h('button', { type: 'button', className: 'xhy-btn sm', onClick: () => loadPatterns(sel) }, '重新分析'))),
          h('div', { style: { padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '9px' } },
            p.rules.map((r, i) =>
              h('div', { key: i, className: 'xhy-pat' },
                h('div', { className: 'pt' }, r.point),
                r.basis ? h('div', { className: 'pb' }, r.basis) : null,
                r.example ? h('code', { className: 'px' }, r.example) : null)),
            p.skeleton
              ? h('div', { className: 'xhy-pat-skel' },
                  h('b', null, '标题骨架：'), p.skeleton)
              : null,
            p.words && p.words.length
              ? h('div', { className: 'xhy-evi' }, p.words.map((w, i) => h('code', { key: i }, w)))
              : null,
            p.avoid && p.avoid.length
              ? h('div', { className: 'xhy-avoid' },
                  h('b', null, '不建议照抄：'),
                  h('ul', null, p.avoid.map((a, i) => h('li', { key: i }, a))))
              : null,
            h('div', { className: 'xhy-muted', style: { fontSize: '10.5px' } },
              `样本来源：本对象最近的 ${d.samples.length} 条商品（同关键词 ${d.relatedCount}/${d.totalCount} 条），按想要数排序。配图信息采集端不返回，这里只能总结标题写法。`)))
      }

      /** 三套方案的选择卡片 */
      function renderPlanPicker() {
        const g = planGen
        if (g.loading) {
          return h('div', { className: 'xhy-box' },
            h('div', { className: 'xhy-boxh' }, h('h3', null, '三套方案')),
            h('div', { className: 'xhy-empty' }, '正在参考高想要商品写方案…'))
        }
        if (g.error) {
          return h('div', { className: 'xhy-box' },
            h('div', { className: 'xhy-boxh' }, h('h3', null, '三套方案')),
            h('div', { className: 'xhy-empty' }, `生成失败：${g.error}`))
        }
        if (!g.plans.length) {
          return h('div', { className: 'xhy-box' },
            h('div', { className: 'xhy-boxh' },
              h('h3', null, '三套方案'),
              h('span', { className: 'hint' },
                h('button', { type: 'button', className: 'xhy-btn sm', onClick: () => loadPlanGen(sel) }, '生成'))),
            h('div', { className: 'xhy-empty' }, g.note || '点「生成」让 AI 参考高想要商品写三套方案'))
        }
        return h('div', { className: 'xhy-box' },
          h('div', { className: 'xhy-boxh' },
            h('h3', null, '三套方案'),
            h('span', { className: 'hint' },
              h('span', null, '点一套，标题和介绍会填到下面'),
              h('button', { type: 'button', className: 'xhy-btn sm', onClick: () => loadPlanGen(sel) }, '重新生成'))),
          h('div', { className: 'xhy-plans' },
            g.plans.map((p, i) =>
              h('button', {
                key: p.key || i,
                type: 'button',
                className: `xhy-planopt${planPick === i ? ' on' : ''}`,
                onClick: () => {
                  setPlanPick(i)
                  // 选中即把该套的标题/介绍填进可编辑区
                  setPlanEdit((cur) => ({
                    ...cur,
                    titles: [p.title, ...(cur.titles || []).filter((t) => t !== p.title)].slice(0, 3),
                    title: p.title,
                    desc: p.desc,
                    dirty: true,
                  }))
                },
              },
                h('div', { className: 'oh' },
                  h('b', null, p.key || String.fromCharCode(65 + i)),
                  h('span', { className: 'th' }, p.theme || '')),
                h('div', { className: 'ot' }, p.title),
                h('div', { className: 'od' }, p.desc.slice(0, 60) + (p.desc.length > 60 ? '…' : '')),
                (() => {
                  const f = (g.flagged || []).find((x) => x.key === p.key)
                  if (!f || !f.risks || !f.risks.length) return null
                  return h('div', { className: 'orisk' },
                    h('b', null, '⚠ 发布前核对'),
                    h('span', null, f.risks.join('；')))
                })()))))
      }

      /* ---- 账号（多账号轮换采集） ---- */

      async function loadAccounts() {
        setAcct((s) => ({ ...s, loading: true, error: '' }))
        try {
          const data = await rpc('account.list', {})
          setAcct({
            loading: false,
            error: '',
            worker: Boolean(data.worker),
            dailyLimit: Number(data.dailyLimit) || 50,
            accounts: Array.isArray(data.accounts) ? data.accounts : [],
          })
        } catch (err) {
          setAcct((s) => ({ ...s, loading: false, error: String(err?.message || err) }))
        }
      }


      async function startLogin() {
        if (!acct.worker) {
          showToast('需要先安装「闲鱼客服」插件（复用它的扫码登录）')
          return
        }
        // 打开弹窗（等待二维码状态），然后起登录流程 + 开 SSE 收二维码
        setLogin({ open: true, qr: '', status: 'starting', error: '', nick: '' })
        let es = null
        const cleanup = () => {
          if (es) { es.close(); es = null }
          loginEsRef.current = null
        }
        try {
          const r = await rpc('account.loginStart', { timeout: 180 })
          if (!r.ok) {
            cleanup()
            setLogin((s) => ({ ...s, open: false }))
            showToast(r.error || '起不了登录流程')
            return
          }
          es = new EventSource('/api/xianyu-hunter/login-events')
          loginEsRef.current = es
          es.onmessage = (ev) => {
            let d = {}
            try { d = JSON.parse(ev.data) } catch { return }
            if (d.event === 'qr') {
              setLogin((s) => ({ ...s, qr: String(d.image || ''), status: 'waiting' }))
            } else if (d.event === 'done') {
              cleanup()
              setLogin((s) => ({
                ...s,
                open: false,
                status: 'done',
                nick: String(d.tracknick || d.unb || ''),
                qr: '',
              }))
              showToast(`✓ ${d.tracknick || d.unb || '账号'} 登录成功，已加入账号池`)
              loadAccounts()
            } else if (d.event === 'error') {
              cleanup()
              setLogin((s) => ({ ...s, status: 'error', error: String(d.message || '登录失败'), qr: '' }))
            } else if (d.event === 'exit') {
              // 进程退出但没给 done/error：超时或被取消
              setLogin((s) => {
                if (s.status === 'starting' || s.status === 'waiting') {
                  cleanup()
                  return { ...s, status: 'error', error: '登录超时或已取消', qr: '' }
                }
                return s
              })
            }
          }
          es.onerror = () => {
            // SSE 断了不自动重连——EventSource 会自己重连，等 onmessage 即可
          }
        } catch (err) {
          cleanup()
          setLogin((s) => ({ ...s, open: false }))
          showToast(String(err?.message || err))
        }
      }

      function cancelLogin() {
        rpc('account.loginCancel', {}).catch(() => {})
        if (loginEsRef.current) { loginEsRef.current.close(); loginEsRef.current = null }
        setLogin((s) => ({ ...s, open: false, qr: '' }))
        showToast('已取消')
      }

      async function probeAccount(unb) {
        showToast('探测中…')
        try {
          const r = await rpc('account.probe', { unb })
          if (r.ok && r.valid) showToast(`✓ ${r.tracknick || unb} 登录态有效`)
          else showToast(`✗ ${r.ok ? '登录态已失效' : (r.error || '探测失败')}`)
        } catch (err) {
          showToast(String(err?.message || err))
        }
      }

      async function removeAccountAcct(unb) {
        try {
          const r = await rpc('account.remove', { unb })
          if (r.ok) {
            showToast('已移除账号')
            loadAccounts()
          } else showToast(r.error || '移除失败')
        } catch (err) {
          showToast(String(err?.message || err))
        }
      }

      function renderAccounts() {
        const head = (title, sub, actions) =>
          h('div', { className: 'xhy-shead' },
            h('div', { style: { minWidth: 0 } },
              h('h1', null, title),
              h('div', { className: 'sub' }, sub)),
            h('div', { className: 'xhy-actions' }, actions))

        if (acct.loading && !acct.accounts.length) {
          return h('div', { className: 'xhy-panel', key: 'p' },
            head('采集账号', '多账号轮换，降低单账号触发风控的概率'),
            h('div', { className: 'xhy-empty' }, '加载中…'))
        }
        if (acct.error) {
          return h('div', { className: 'xhy-panel', key: 'p' },
            head('采集账号', '多账号轮换，降低单账号触发风控的概率',
              h('button', { type: 'button', className: 'xhy-btn', onClick: loadAccounts }, '重试')),
            h('div', { className: 'xhy-err-line' }, acct.error))
        }

        const rows = acct.accounts.map((a) => {
          const rateColor = a.rate >= 80 ? 'var(--xhy-ok,#12b76a)' : a.rate >= 50 ? '#f79009' : '#f04438'
          return h('div', { className: 'xhy-card', key: a.unb, style: { marginBottom: 10 } },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' } },
              h('div', { style: { minWidth: 0, flex: 1 } },
                h('div', { style: { fontWeight: 600, fontSize: 13.5 } },
                  a.nick || a.unb,
                  a.unb !== a.nick && a.unb !== 'default'
                    ? h('span', { style: { fontWeight: 400, color: 'var(--xhy-t3,#98a2b3)', marginLeft: 6, fontSize: 11.5 } }, a.unb)
                    : null),
                h('div', { style: { fontSize: 11.5, color: 'var(--xhy-t2,#667085)', marginTop: 3 } },
                  `今日 ${a.used}/${a.limit} 次 · 成功率 ${a.rate}%`,
                  a.cooling ? h('span', { style: { color: '#f04438', marginLeft: 8 } }, `冷却中（还剩 ${a.coolLeftMin} 分钟）`) : null,
                  !a.available && !a.cooling ? h('span', { style: { color: '#f79009', marginLeft: 8 } }, '今日额度已用完') : null)),
              h('div', { style: { display: 'flex', gap: 6, flexShrink: 0 } },
                h('button', { type: 'button', className: 'xhy-btn', onClick: () => probeAccount(a.unb) }, '探测'),
                a.source === 'archive'
                  ? h('button', {
                      type: 'button', className: 'xhy-btn',
                      onClick: () => { if (confirm(`移除账号 ${a.nick || a.unb}？（不退出登录，只从采集池移除）`)) removeAccountAcct(a.unb) },
                    }, '移除')
                  : null)))
        })

        return h('div', { className: 'xhy-panel', key: 'p' },
          head('采集账号',
            `多账号轮换：每个关键词换一个账号，同账号间隔 8~15 秒。单账号日限额 ${acct.dailyLimit} 次。`,
            h('button', { type: 'button', className: 'xhy-btn', onClick: loadAccounts }, '刷新')),
          !acct.worker
            ? h('div', { className: 'xhy-card', style: { marginBottom: 12, borderLeft: '3px solid #f79009' } },
                h('div', { style: { padding: '10px 14px', fontSize: 12.5, lineHeight: 1.6 } },
                  '扫码登录依赖「闲鱼客服」插件的登录组件。装好它之后这里就能扫码添加账号。'))
            : null,
          h('div', { className: 'xhy-card', style: { marginBottom: 12 } },
            h('div', { style: { padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
              h('div', { style: { flex: 1, minWidth: 0, fontSize: 12, lineHeight: 1.6, color: 'var(--xhy-t2,#667085)' } },
                '轮换采集的账号来自这里。扫码新增的账号会归档在 ~/.goofish-cli/accounts/，和闲鱼客服插件共用，不会互相覆盖。'),
              h('button', { type: 'button', className: 'xhy-btn xhy-btn-pri', onClick: startLogin }, '扫码添加账号'))),
          rows.length ? rows : h('div', { className: 'xhy-empty' }, '还没有账号。点「扫码添加账号」用闲鱼 App 扫一次码。'),
          h('div', { className: 'xhy-card', style: { marginTop: 12 } },
            h('div', { style: { padding: '10px 14px', fontSize: 11.5, lineHeight: 1.7, color: 'var(--xhy-t2,#667085)' } },
              h('b', null, '轮换规则'),
              h('div', null, '· 每个关键词换一个账号：按健康度和今日用量轮换，请求尽量均摊'),
              h('div', null, '· 同一账号两次请求之间随机等 8~15 秒（固定间隔是机器特征）'),
              h('div', null, '· 命中风控的账号自动冷却 30 分钟，并换下一个账号重试该关键词'),
              h('div', null, '· 单账号每天最多 ', acct.dailyLimit, ' 次搜索'),
              h('div', { style: { marginTop: 4, color: '#f79009' } },
                '注意：多账号只是分散风险，同一台电脑同一 IP 下并不消除风控。要更安全得换 IP。'))))
      }

      function renderPlanTab() {
        const head = (title, sub, actions) =>
          h('div', { className: 'xhy-shead' },
            h('div', { style: { minWidth: 0 } },
              h('h1', null, title),
              h('div', { className: 'sub' }, sub)),
            h('div', { className: 'xhy-actions' }, actions))

        if (!current) {
          return h('div', { className: 'xhy-panel', key: 'p' },
            h('div', { className: 'xhy-empty' }, '先在左边选一个研究对象'))
        }

        if (planState.loading) {
          return h('div', { className: 'xhy-panel', key: 'p' },
            head('商品方案', current.name, null),
            h('div', { className: 'xhy-empty' }, '生成方案中…'))
        }

        if (planState.error || !plan) {
          return h('div', { className: 'xhy-panel', key: 'p' },
            head('商品方案', current.name,
              h('button', { type: 'button', className: 'xhy-btn', onClick: () => { loadPlan(sel); loadPlanGen(sel) } }, '重新生成')),
            h('div', { className: 'xhy-err-line' },
              planState.error ? `方案生成失败：${planState.error}` : '没有拿到方案'))
        }

        const price = plan.price || {}
        const entry = num(price.entry)
        const main = num(price.main)
        const compliance = plan.compliance || {}
        const serverHits = Array.isArray(compliance.redlineHits) ? compliance.redlineHits : []
        const hits = serverHits.concat(RED_WORDS.filter((w) => liveHits.indexOf(w) >= 0 && serverHits.indexOf(w) < 0))
        const media = Array.isArray(plan.media) ? plan.media : []
        const evidence = Array.isArray(plan.evidence) ? plan.evidence : []
        const subjectName = (plan.subject && plan.subject.name) || current.name
        const planSubjectType = (plan.subject && plan.subject.type) || current.type
        const oppScore = num(((currentReport || {}).opportunity || {}).score)
        const jsonText = JSON.stringify(draft, null, 2)
        const titleList = planEdit.titles || []

        /* ---- 数据依据 ---- */
        const eviChips = evidence.length
          ? h('div', { className: 'xhy-evi', style: { marginTop: '9px' } },
              evidence.map((e, i) =>
                h('code', { key: i }, `${e.metric || e.label || 'evi'}=${e.value === null || e.value === undefined ? '—' : e.value}`)))
          : h('div', { className: 'xhy-muted', style: { fontSize: '11.5px' } }, 'Host 没有返回 evidence 明细')
        const eviCopy = evidence.length
          ? h('div', { className: 'xhy-row', style: { marginTop: '8px', justifyContent: 'flex-end' } },
              h(CopyTextBtn, {
                label: '复制依据',
                text: evidence.map((e) => `${e.label || e.metric}\t${e.value}`).join('\n'),
              }))
          : null
        const secEvidence = h('div', { className: 'xhy-sec', key: 'evi' },
          h('div', { className: 'hd' }, '数据依据', h('span', { className: 'hint' }, '方案的可信度全靠这一段')),
          h('div', { className: 'bd' },
            h('div', { className: 'xhy-kv' },
              h('b', null, '研究对象'), h('span', null, `${subjectName}（${TYPE_LABEL[planSubjectType] || '—'}）`),
              h('b', null, '关键词'), h('span', null, plan.keyword || subjectName),
              h('b', null, '机会分'), h('span', null, oppScore === null ? '样本不足' : String(Math.round(oppScore))),
              h('b', null, '状态'), h('span', null, plan.status || '—')),
            eviChips,
            eviCopy))

        /* ---- 标题 ---- */
        const titleRows = titleList.map((t, i) => {
          const on = planEdit.pick === i
          return h('div', { key: i, className: `xhy-titlecand${on ? ' on' : ''}` },
            h('button', {
              type: 'button',
              className: 'idx',
              title: '用这个作为当前标题',
              onClick: () => setPlanEdit((prev) => Object.assign({}, prev, { pick: i, title: prev.titles[i] || '' })),
            }, String(i + 1)),
            h('span', { className: 'txt' },
              h('input', {
                value: t,
                'aria-label': `候选标题 ${i + 1}`,
                onChange: (ev) => {
                  const v = ev.target.value
                  setPlanEdit((prev) => {
                    const titles = prev.titles.slice()
                    titles[i] = v
                    return Object.assign({}, prev, { titles, title: prev.pick === i ? v : prev.title })
                  })
                },
              })),
            h('span', { className: `len${String(t).length > 30 ? ' bad' : ''}` }, `${String(t).length} 字`))
        })
        const secTitles = h('div', { className: 'xhy-sec', key: 'titles' },
          h('div', { className: 'hd' }, '商品标题',
            h('span', { className: 'hint' }, '首图决定点击，标题决定被搜到；三个都能改')),
          h('div', { className: 'bd' }, titleRows))

        /* ---- 定价 ---- */
        const secPrice = h('div', { className: 'xhy-sec', key: 'price' },
          h('div', { className: 'hd' }, '定价', h('span', { className: 'hint' }, '锚定市场分位，不是拍脑袋')),
          h('div', { className: 'bd' },
            h('div', { className: 'xhy-price-row' },
              h('span', { className: 'xhy-pricebig' }, entry === null ? '—' : money(entry)),
              main === null ? null : h('span', { className: 'xhy-strike' }, money(main)),
              h('span', { className: 'xhy-tag' }, '划线原价'),
              price.anomaly ? h('span', { className: 'xhy-tag seller' }, '价格分布异常 · 定价仅供参考') : null),
            h('div', { className: 'xhy-kv', style: { marginTop: '9px' } },
              h('b', null, '为什么这个价'), h('span', null, price.reason || '（Host 没有返回理由）'),
              h('b', null, '现价'), h('span', null, entry === null ? '—' : money(entry)),
              h('b', null, '划线价'), h('span', null, main === null ? '—' : money(main))),
            h('div', { className: 'xhy-row', style: { marginTop: '9px', justifyContent: 'flex-end' } },
              h(CopyTextBtn, {
                label: '复制定价',
                text: `售价 ${entry === null ? '—' : money(entry)}｜划线 ${main === null ? '—' : money(main)}\n${price.reason || ''}`,
              }))))

        /* ---- 正文 ---- */
        const secDesc = h('div', { className: 'xhy-sec', key: 'desc' },
          h('div', { className: 'hd' }, '商品介绍',
            h('span', { className: 'hint' }, '四段式：能做什么 / 适合谁 / 交付什么 / 售后边界')),
          h('div', { className: 'bd' },
            h('textarea', {
              className: 'xhy-desc',
              value: planEdit.desc,
              'aria-label': '商品介绍（可编辑）',
              onChange: (ev) => setPlanEdit((prev) => Object.assign({}, prev, { desc: ev.target.value })),
            }),
            h('div', { className: 'xhy-row', style: { marginTop: '8px' } },
              h(CopyTextBtn, { label: '复制正文', text: planEdit.desc || '' }),
              h('span', { className: 'xhy-muted', style: { fontSize: '10.5px' } },
                `${String(planEdit.desc || '').length} 字 · 改动会实时重扫红线词`))))

        /* ---- 图片 / 视频 ---- */
        const mediaCells = media.map((m, i) =>
          h('div', { key: i, className: `xhy-mediacell${m.slot === 'main' ? ' main' : ''}` },
            h('b', null, MEDIA_SLOT[m.slot] || m.slot || '素材'),
            h('div', null, m.title || '—'),
            m.note ? h('span', null, m.note) : null))
        const mediaBody = media.length
          ? h('div', { className: 'xhy-media' }, mediaCells)
          : h('div', { className: 'xhy-empty', style: { padding: '8px' } }, 'Host 没有返回素材建议')
        const mediaCopy = media.length
          ? h('div', { className: 'xhy-row', style: { marginTop: '8px', justifyContent: 'flex-end' } },
              h(CopyTextBtn, {
                label: '复制素材文案',
                text: media.map((m) => `[${MEDIA_SLOT[m.slot] || m.slot}] ${m.title || ''}${m.note ? `（${m.note}）` : ''}`).join('\n'),
              }))
          : null
        const secMedia = h('div', { className: 'xhy-sec', key: 'media' },
          h('div', { className: 'hd' }, '图片 / 视频建议',
            h('span', { className: 'hint' }, '闲鱼要求 1–9 张，第一张是主图')),
          h('div', { className: 'bd' }, mediaBody, mediaCopy))

        /* ---- 合规 ---- */
        const hitRows = hits.length
          ? hits.map((w) => h('div', { key: w, className: 'bad' }, `✕ 命中红线词「${w}」——必须改掉`))
          : h('div', { className: 'ok' }, '✓ 标题与正文无红线词（破解 / 无水印 / 爬虫 / 搬运 / 多开 / 私聊）')
        const secCompliance = h('div', { className: 'xhy-sec', key: 'compliance' },
          h('div', { className: 'hd' }, '合规检查'),
          h('div', { className: 'bd' },
            h('div', { className: 'xhy-check' },
              hitRows,
              compliance.licenseWarning
                ? h('div', { className: 'bad' }, `✕ ${compliance.licenseWarning}`)
                : h('div', { className: 'ok' }, '✓ 未发现授权/许可风险提示'),
              h('div', { className: 'ok' }, '✓ 不承诺平台效果、不代运营'),
              h('div', { className: 'note' }, '注：合规检查是规则匹配，最终以平台规则为准；这里实时扫的是上面两个输入框。'))),
          h('div', { className: 'bd', style: { borderTop: `1px solid ${B}`, paddingTop: '8px' } },
            h('div', { className: 'xhy-redlines' }, RED_WORDS.map((w) => h('span', { key: w }, w)))))

        /* ---- 字段映射 ---- */
        const secJson = h('div', { className: 'xhy-sec', key: 'json' },
          h('div', { className: 'hd' }, '字段映射', h('span', { className: 'hint' }, '→ item_drafts')),
          h('div', { className: 'bd' },
            h('pre', { className: 'xhy-json' }, jsonText),
            h('div', { className: 'xhy-row', style: { marginTop: '8px', justifyContent: 'flex-end' } },
              h(CopyTextBtn, { label: '复制 JSON', text: jsonText }))))

        const noteWhy = h('div', { className: 'xhy-note', key: 'why', style: { margin: 0 } },
          h('b', null, '为什么只给方案不发布：'),
          '发商品由发货插件做。这份映射就是两边接口——字段名对齐 ',
          h('code', null, 'item_drafts'),
          '，拿到即可建草稿。')

        /* ---- 缺素材提示 ---- */
        const assetsBox = awaitingAssets
          ? h('div', { className: 'xhy-warnbox', key: 'assets' },
              h('div', null,
                h('b', null, '还缺素材，交接已禁用。'),
                '方案状态是 ',
                h('code', null, plan.status || 'awaiting_assets'),
                '，要补的是下面这些：'),
              h('ul', null, (plan.missingAssets && plan.missingAssets.length
                ? plan.missingAssets
                : ['（Host 没有返回 missingAssets 明细）']).map((x, i) => h('li', { key: i }, String(x)))),
              h('div', { style: { color: T2, fontSize: '11.5px' } },
                '补齐素材（主图 / 流程 / 清单等）并写入 draft.images 之后，这个按钮才会解锁——不会让你拿半成品去建草稿。'))
          : null

        const headActions = [
          h('button', { type: 'button', key: 'a1', className: 'xhy-btn', onClick: copyPlanJson }, '复制 JSON'),
          h('button', { type: 'button', key: 'a2', className: 'xhy-btn', onClick: copyPlanMarkdown }, '复制整份方案'),
          h('button', {
            type: 'button',
            key: 'a3',
            className: 'xhy-btn primary',
            disabled: !canHandoff,
            title: awaitingAssets
              ? `还缺素材：${(plan.missingAssets || []).join('、')}`
              : plan.status === 'handed_off'
                ? '已经交接过了'
                : '把 draft 交给发货插件建草稿',
            onClick: handoff,
          }, plan.status === 'handed_off' ? '已交接' : '交给发货插件建草稿'),
          h('button', {
            type: 'button',
            key: 'a4',
            className: 'xhy-btn',
            onClick: () => { loadPlan(sel); loadPlanGen(sel); loadPatterns(sel) },
          }, '重新生成'),
        ]

        // 主内容：写商品页真正要用的三样，占满宽度
        // 次要内容：写法参考 + 素材建议，两列并排
        // 调试信息：数据依据、合规检查、字段映射，默认折叠
        const mainCol = h('div', { className: 'xhy-col xhy-col-main' }, renderPlanPicker(), secTitles, secPrice, secDesc)
        const sideCol = h('div', { className: 'xhy-col' }, renderPatternsBox(), secMedia)
        const grid = h('div', { className: 'xhy-plan2', key: 'plan' }, mainCol, sideCol)

        const fold = (key, title, body) => {
          const open = planMore[key]
          return h('div', { className: 'xhy-fold' },
            h('button', {
              type: 'button',
              className: 'xhy-fold-h',
              onClick: () => setPlanMore((m) => ({ ...m, [key]: !m[key] })),
            }, h('span', { className: 'ar' }, open ? '▾' : '▸'), title),
            open ? h('div', { className: 'xhy-fold-b' }, body) : null)
        }
        const more = h('div', { className: 'xhy-more', key: 'more' },
          fold('evidence', '数据依据', secEvidence),
          fold('compliance', '合规检查', secCompliance),
          fold('json', '字段映射（交开发货插件用）', secJson),
          noteWhy)

        return h(
          'section',
          { className: 'xhy-panel', key: 'p' },
          head('商品方案',
            `${subjectName} · 字段名对齐发货插件 item_drafts，拿到即可建草稿；发布仍需你确认`,
            headActions),
          assetsBox,
          grid,
          more,
        )
      }

      function renderAside() {
        return h(
          'aside',
          { className: 'xhy-aside', key: 'aside' },
          h('h3', null, '口径与风险'),
          h('div', { className: 'xhy-note' },
            h('b', null, '想要数不是成交量。'), '闲鱼不公开销量；成交量只能靠「次日消失率」反推。'),
          h('div', { className: 'xhy-note' },
            h('b', null, '供给量是搜索匹配数，'), '含擦边与重复铺货；单日大幅波动大概率是索引变化，别当供给腰斩。'),
          h('div', null,
            h('h3', { style: { marginBottom: '6px' } }, '标题红线词'),
            h('div', { className: 'xhy-redlines' }, RED_WORDS.map((w) => h('span', { key: w }, w)))),
          h('div', { className: 'xhy-note', style: { borderLeftColor: BRAND } },
            h('b', null, current ? `当前：${current.name}` : '还没选对象'),
            h('div', { style: { marginTop: '4px' } },
              current
                ? '想知道「值不值得上 / 定多少钱」，点右上角「问 AI」；回答会引用这个对象的指标，证据对不上会明确降级。'
                : '先在左边选一个研究对象。')),
        )
      }

      /* ==========================================================
         渲染：内嵌问答
         ========================================================== */

      /** 手动添加样本商品的弹窗 */
      function renderAddItem() {
        if (!addItemForm) return null
        const f = addItemForm
        const set = (patch) => setAddItemForm({ ...f, ...patch })
        const field = (key, label, placeholder, wide) =>
          h('label', { className: `xhy-field${wide ? ' wide' : ''}` },
            h('label', null, label),
            h('input', {
              value: f[key] || '',
              placeholder,
              onChange: (ev) => set({ [key]: ev.target.value }),
            }))
        return h(React.Fragment, null,
          h('div', { className: 'xhy-scrim', onClick: () => setAddItemForm(null) }),
          h('div', { className: 'xhy-modal', role: 'dialog', 'aria-label': '手动添加样本商品' },
            h('div', { className: 'mhd' },
              '手动添加样本商品',
              h('div', { className: 'sub' }, '粘贴闲鱼商品链接或数字 ID；标题/价格可留空，之后还能补。')),
            h('div', { className: 'mbd' },
              field('url', '商品链接 / ID', 'https://www.goofish.com/item?id=123456789', true),
              field('title', '标题（可选）', '不知道就留空'),
              field('price', '价格（可选）', '例如 9.9'),
              field('want', '想要数（可选）', '例如 120'),
              field('seller', '卖家（可选）', ''),
              field('region', '地区（可选）', '')),
            h('div', { className: 'mft' },
              h('button', { type: 'button', className: 'xhy-btn', onClick: () => setAddItemForm(null) }, '取消'),
              h('button', { type: 'button', className: 'xhy-btn primary', onClick: () => submitAddItem() }, '添加'))))
      }

      function renderAsk() {
        if (!askOpen) return null
        const hostBusy = assistantSending || assistantStarting
        const ctxTopic = topic
        const ctxStageLabel = (T_STAGES.find((s) => s.key === stage) || T_STAGES[0]).label
        const ctxTitle = ctxTopic ? ctxTopic.need : (current ? current.name : '')
        const ctxChips = ctxTopic ? TOPIC_ASK_CHIPS : ASK_CHIPS
        return h(
          'div',
          {
            className: 'va-panel', key: 'assist', role: 'dialog', 'aria-label': '闲鱼猎手 AI 助手', 'aria-modal': 'false',
            style: { left: assistBox.left, top: assistBox.top, width: assistBox.width, height: assistBox.height, boxSizing: 'border-box' },
          },
          h('header', {
            className: 'va-head',
            title: '拖动标题栏移动，双击回到右下角',
            onMouseDown: beginAssistDrag,
            onDoubleClick: dockAssist,
          },
            h(AssistIcon, { size: 15 }),
            h('div', { style: { minWidth: 0 } },
              h('div', { className: 'va-head-title' },
                '闲鱼猎手 · AI 助手',
                hostBusy ? h('span', { className: 'va-dot is-live', title: '正在处理' }) : null),
              h('div', { className: 'va-head-sub', title: ctxTitle },
                ctxTopic ? `当前：${ctxTopic.need}` : (current ? `当前：${current.name}` : '未选研究对象'))),
            h('span', { className: 'va-head-fill' }),
            h('button', {
              type: 'button', className: 'va-head-btn',
              title: '查看并继续历史会话',
              'data-assist-history': '1',
              onClick: () => {
                setAssistHistory((h) => {
                  const open = !h.open
                  if (open) void loadAssistHistory()
                  return { ...h, open }
                })
              },
            }, '历史'),
            h('button', {
              type: 'button', className: 'va-head-btn', disabled: assistantStarting,
              title: '新建一条 DSH 会话',
              onClick: () => { startAssistantSession().catch(() => {}) },
            }, assistantStarting ? '开会话…' : '新会话'),
            h('button', {
              type: 'button', className: 'va-head-btn',
              'aria-label': '关闭助手',
              onClick: () => setAskOpen(false),
            }, '关闭')),
          assistHistory.open ? h('div', { className: 'va-history', role: 'list', 'aria-label': '历史会话' },
            h('div', { className: 'va-history-head' },
              h('span', null, '历史会话'),
              h('button', {
                type: 'button', className: 'va-head-btn',
                disabled: assistHistory.loading,
                onClick: () => { void loadAssistHistory() },
              }, assistHistory.loading ? '刷新中…' : '刷新')),
            assistHistory.error ? h('div', { className: 'va-history-empty' }, assistHistory.error) : null,
            assistHistory.loading && !assistHistory.items.length
              ? h('div', { className: 'va-history-empty' }, '正在读取历史会话…')
              : assistHistory.items.length
                ? assistHistory.items.map((it) => h('button', {
                    key: it.sessionId,
                    type: 'button',
                    role: 'listitem',
                    'data-session-id': it.sessionId,
                    className: `va-history-item${it.sessionId === assistantSessionId ? ' is-current' : ''}`,
                    onClick: () => { void useAssistSession(it.sessionId) },
                  },
                    h('span', { className: 'va-history-title' }, it.title || '未命名会话'),
                    h('span', { className: 'va-history-meta' },
                      [
                        it.sessionId === assistantSessionId ? '当前' : '',
                        it.running ? '运行中' : '',
                        assistTimeText(it.updatedAt),
                      ].filter(Boolean).join(' · '))))
                : (assistHistory.error ? null : h('div', { className: 'va-history-empty' }, '还没有历史会话')),
          ) : null,
          h('div', { className: 'va-body' },
            ctxTopic
              ? h('div', { className: 'va-ctxrow' },
                  h('span', { className: 'va-ctx is-brand' }, `课题：${ctxTopic.need}`),
                  h('span', { className: 'va-ctx' }, `阶段：${ctxStageLabel}`))
              : null,
            h('div', { className: 'va-welcome' },
              h('div', { className: 'va-welcome-title' }, '闲鱼猎手 · AI 助手'),
              h('div', { className: 'va-welcome-text' },
                ctxTopic
                  ? `我能看到这个课题的意图、搜索词和「${ctxStageLabel}」阶段的数据。可以点下面的问题，或直接输入。`
                  : current
                    ? `当前看的是「${current.name}」。可以问它值不值得上、定多少钱、和相邻赛道比怎么样；回答只引用真实数据。`
                    : '先选一个研究对象，它可以结合真实快照回答值不值得上、定多少钱、和相邻赛道比怎么样。'),
              h('div', { className: 'va-chips' },
                ctxChips.map((c) => h('button', {
                  key: c, type: 'button', className: 'va-chip',
                  disabled: assistantHostUi && (hostBusy || !assistantReady || !assistantSessionId),
                  onClick: () => pickAssistChip(c),
                }, c)))),
            assistantHostUi
              ? (assistantError
                  ? h('div', { className: 'va-note' },
                      assistantError,
                      h('div', { style: { marginTop: '8px' } },
                        h('button', {
                          type: 'button', className: 'va-chip', disabled: assistantStarting,
                          onClick: () => { startAssistantSession().catch(() => {}) },
                        }, assistantStarting ? '开会话…' : '新会话')))
                  : (!assistantReference || !assistantReady)
                    ? h('div', { className: 'va-note' },
                        assistantLoading || assistantStarting || !assistantSessionId
                          ? '正在准备 AI 会话…'
                          : '正在打开 AI 会话…')
                    : h('div', { className: 'va-host', ref: assistHostRef },
                        h(SessionProvider, { session: assistantReference },
                          renderFactorySlot('conversation.content', { variant: 'embedded', phase: 'active', hero: false }))))
              : h('div', { className: 'va-scroll', ref: (node) => { if (node) node.scrollTop = node.scrollHeight } },
                  msgs.length
                    ? msgs.map((m) =>
                        h('div', { key: m.id, className: `va-row ${m.role === 'user' ? 'is-user' : 'is-bot'}` },
                          h('div', { className: 'va-bubble' },
                            m.text,
                            m.evidence && m.evidence.length
                              ? h('div', { className: 'va-hint', style: { marginTop: '4px' } },
                                  m.evidence.map((e, i) =>
                                    h('code', { key: i }, `${(e && e.metric) || 'evi'}=${e && e.value !== undefined ? e.value : ''}`)))
                              : null)))
                    : h('div', { className: 'va-note' },
                        current
                          ? `当前看的是「${current.name}」。可以点上面的开场问题，或直接输入。`
                          : '先选一个研究对象，我才能引用它的数据。'),
                  asking
                    ? h('div', { className: 'va-row is-bot' }, h('div', { className: 'va-bubble' }, '思考中…'))
                    : null)),
          h('div', { className: 'va-compose' },
            assistantHostUi
              ? h('div', { className: 'va-hint' },
                  assistantSending
                    ? '正在发送…'
                    : '这条问 AI 背后是一条真实的 DSH 会话，可以直接在上面的输入框里追问；点开场问题也会发进这条会话。')
              : h(React.Fragment, null,
                  h('div', { className: 'va-actions-row' },
                    h('textarea', {
                      className: 'va-input',
                      value: draftQ,
                      rows: 3,
                      placeholder: '问点具体的：这个价带用现价切入合适吗？',
                      'aria-label': '向 AI 提问',
                      onChange: (ev) => setDraftQ(ev.target.value),
                      onKeyDown: (ev) => {
                        if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
                          ev.preventDefault()
                          sendAsk()
                        }
                      },
                    }),
                    h('button', {
                      type: 'button',
                      className: 'va-send',
                      disabled: asking || !draftQ.trim(),
                      onClick: () => {
                        sendAsk().catch((err) => {
                          setAsking(false)
                          setMsgs((list) =>
                            list.concat([
                              {
                                id: `a${Date.now()}`,
                                role: 'ai',
                                degrad: 'error',
                                text: `发送失败：${String((err && err.message) || err)}`,
                                evidence: [],
                              },
                            ]),
                          )
                        })
                      },
                    }, asking ? '…' : '发送')),
                  h('div', { className: 'va-hint' },
                    'Ctrl / ⌘ + Enter 发送 · 回答只引用当前对象的指标；没有数据支撑会说样本不足，不会编'))),
          h('div', {
            className: 'va-resize',
            'aria-hidden': 'true',
            onMouseDown: beginAssistResize,
            title: '拖动右下角调整大小',
          }),
        )
      }

      /* ==========================================================
         渲染：弹窗 / 抽屉 / toast
         ========================================================== */

      /* 扫码登录弹窗：二维码 + 状态 + 取消 */
      function renderLoginModal() {
        if (!login.open) return null
        const st = login.status
        const tip = st === 'starting' ? '正在唤起登录流程…'
          : st === 'waiting' ? '用闲鱼 App 扫一扫下面的二维码'
          : st === 'error' ? login.error || '登录失败'
          : st === 'done' ? `${login.nick || '账号'} 登录成功`
          : ''
        return h(
          React.Fragment,
          null,
          h('div', { className: 'xhy-scrim', key: 'lsc' }),
          h('div', { className: 'xhy-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': '扫码登录', key: 'lmd' },
            h('div', { className: 'mhd' },
              '扫码登录闲鱼',
              h('div', { className: 'sub' },
                st === 'error' ? null : '登录成功后账号会自动加入采集池，与闲鱼客服插件共用。')),
            h('div', { style: { padding: '18px 22px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 } },
              login.qr
                ? h('img', {
                    src: login.qr,
                    alt: '登录二维码',
                    style: { width: 200, height: 200, borderRadius: 8, background: '#fff', padding: 8 },
                  })
                : st !== 'error'
                  ? h('div', {
                      style: {
                        width: 200, height: 200, borderRadius: 8,
                        background: 'var(--xhy-l2,#f2f4f7)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        color: 'var(--xhy-t3,#98a2b3)', fontSize: 12.5,
                      },
                    }, '正在获取二维码…')
                  : null,
              h('div', { style: { fontSize: 12.5, color: st === 'error' ? '#f04438' : 'var(--xhy-t2,#667085)', textAlign: 'center', lineHeight: 1.6 } }, tip)),
            h('div', { className: 'mft' },
              h('button', { type: 'button', className: 'xhy-btn', onClick: cancelLogin },
                st === 'error' ? '关闭' : '取消')),
          ),
        )
      }

      function renderDrawer() {
        if (!drawer) return null
        const it = drawer.item || {}
        const url = drawer.url || ''
        const desc = it.desc || it.description || it.intro || ''
        const image = it.image || it.pic || it.imageUrl || ''
        return h(
          React.Fragment,
          null,
          h('div', { className: 'xhy-scrim', key: 'sc', onClick: () => setDrawer(null) }),
          h('div', { className: 'xhy-drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': '商品详情', key: 'dr' },
            h('div', { className: 'dhd' },
              h('h3', { title: it.title || '' }, it.title || '商品详情'),
              h('button', {
                type: 'button',
                className: 'xhy-iconbtn x',
                title: '关闭',
                'aria-label': '关闭',
                onClick: () => setDrawer(null),
              }, h(IcoX, { size: 15 }))),
            h('div', { className: 'dbd' },
              image
                ? h('img', {
                    src: image,
                    alt: it.title || '商品主图',
                    style: { width: '100%', borderRadius: '9px', display: 'block', border: `1px solid ${B}` },
                    onError: (ev) => {
                      ev.target.style.display = 'none'
                    },
                  })
                : h('div', { className: 'xhy-thumb' },
                    h(IcoImage, null),
                    h('div', null, '商品主图位'),
                    h('div', { style: { fontSize: '10.5px' } }, '快照里没有图片字段，这里只占位')),
              h('div', null,
                h('div', { style: { fontSize: '14.5px', fontWeight: 600, lineHeight: 1.55, wordBreak: 'break-word' } },
                  it.title || '—'),
                h('div', { className: 'xhy-price-row', style: { marginTop: '8px' } },
                  h('span', { className: 'xhy-pricebig' }, money(it.price)),
                  h('span', { className: 'xhy-pill' }, h('i', null), `${int(it.want)} 人想要`),
                  it.region ? h('span', { className: 'xhy-pill' }, h('i', null), it.region) : null)),
              h('div', { className: 'xhy-kv' },
                h('b', null, '商品 ID'), h('span', null, it.itemId || '—'),
                h('b', null, '卖家'), h('span', null, it.seller || '—'),
                h('b', null, '地区'), h('span', null, it.region || '—'),
                h('b', null, '链接'), h('span', { style: { wordBreak: 'break-all' } },
                  url ? h('a', { href: url, target: '_blank', rel: 'noreferrer noopener' }, url) : '—')),
              h('div', { className: 'xhy-sec' },
                h('div', { className: 'hd' }, '商品介绍', h('span', { className: 'hint' }, '详情页正文')),
                h('div', { className: 'bd' },
                  desc
                    ? h('div', { style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, desc)
                    : h('div', { className: 'xhy-muted', style: { fontSize: '12px' } },
                        '快照没有采集详情页正文——契约里 item 只有 title / price / want / seller / region / url。'))),
              h('div', { className: 'xhy-note', style: { borderLeftColor: BRAND, margin: 0 } },
                h('b', null, '这张卡为什么有用：'),
                '看到对手的标题结构、价格、想要数，再决定自己的标题和定价怎么写。文案和图片不要照搬——那是侵权，也会被判重复铺货。'),
              h('div', { className: 'xhy-row', style: { marginTop: 'auto' } },
                h(CopyTextBtn, {
                  label: '复制商品',
                  text: `${it.title || ''}\n价格 ${money(it.price)}｜${int(it.want)} 人想要｜${it.seller || '—'}｜${it.region || '—'}\n${url}`,
                }),
                h('button', { type: 'button', className: 'xhy-btn', onClick: () => { setDrawer(null); setTab('plan') } }, '用它的价位出方案'))),
        ))
      }

      /* ==========================================================
         组装
         ========================================================== */

      return h(
        React.Fragment,
        null,
        h(
          'div',
          { ref: rootRef, className: `xhy-root${compact ? ' compact' : ''}`, 'data-plugin': 'dsh-vyra-xianyu-hunter' },
          renderTop(),
          h('div', { className: 'xhy-body', key: 'body' },
            h(TopicRail, {
              key: 'rail',
              topics: topicBoot.topics,
              sel: selTopic,
              loading: topicBoot.loading,
              error: topicBoot.error,
              onPick: setSelTopic,
              onNew: () => setIntakeOpen(true),
            }),
            renderMain()),
          renderDrawer(),
          intakeOpen
            ? h(IntakeModal, {
                key: 'intake',
                onClose: () => setIntakeOpen(false),
                onCreated: (t) => {
                  setIntakeOpen(false)
                  setStage('collect')
                  if (t && t.id) setAutoCollect(t.id)
                  afterTopicChanged(t)
                },
              })
            : null,
          renderDrawerStack(),
          renderLoginModal(),
          toastMsg ? h('div', { className: 'xhy-toast', key: 'toast', role: 'status' }, toastMsg) : null,
        ),
        h('style', { key: 'assist-css' }, ASSIST_CSS),
        h('style', { key: 'topic-css' }, TOPIC_CSS),
        askOpen
          ? renderAsk()
          : h('button', {
              key: 'assist-launch',
              type: 'button',
              className: 'va-launch',
              title: '打开闲鱼猎手 AI 助手（真实的 DSH 会话）',
              onClick: () => setAskOpen(true),
            },
              h(AssistIcon, { size: 15 }),
              h('span', null, '助手')),
      )
    }
    /* ============================================================
       10. 侧栏图标 + 注册
       ============================================================ */

    function HunterMark(props) {
      const size = (props && props.size) || 20
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.7,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
          focusable: 'false',
          style: { display: 'block', flex: 'none' },
        },
        h('path', { key: 'a', d: 'M3 12c2.5-3.6 5.8-5.2 9-5.2 2.6 0 4.8 1.1 6.2 2.6L16 12l2.2 2.6c-1.4 1.5-3.6 2.6-6.2 2.6-3.2 0-6.5-1.6-9-5.2z' }),
        h('circle', { key: 'b', cx: 13.6, cy: 10.8, r: 1, fill: 'currentColor', stroke: 'none' }),
        h('path', { key: 'c', d: 'M18.5 5.5 21 3M19.8 9.6h2.7' }),
      )
    }

    /** 侧栏图标：会收到 {size, active} */
    function HunterIcon(props) {
      const size = (props && props.size) || 20
      const active = !!(props && props.active)
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: active ? 2 : 1.7,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
          focusable: 'false',
          style: { display: 'block', flex: 'none' },
        },
        h('path', { key: 'a', d: 'M3 12c2.5-3.6 5.8-5.2 9-5.2 2.6 0 4.8 1.1 6.2 2.6L16 12l2.2 2.6c-1.4 1.5-3.6 2.6-6.2 2.6-3.2 0-6.5-1.6-9-5.2z' }),
        h('circle', { key: 'b', cx: 13.6, cy: 10.8, r: 1, fill: 'currentColor', stroke: 'none' }),
        h('path', { key: 'c', d: 'M18.5 5.5 21 3M19.8 9.6h2.7' }),
      )
    }

    function hostSessions(ctx) {
      try {
        if (ctx && typeof ctx.get === 'function') {
          const got = ctx.get('sessions')
          if (got) return got
        }
        return (ctx && ctx.sessions) || null
      } catch {
        return null
      }
    }

    return {
      inject: ['slots', 'sessions'],
      apply(ctx) {
        const sessions = hostSessions(ctx)
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            { name: 'sidebar.panellist', id: 'xianyu-hunter', order: 62, label: () => '闲鱼猎手' },
            HunterIcon,
          ))
        ctx.slots.inject('main', () =>
          ctx.slots.register(
            {
              name: 'main',
              key: 'xianyu-hunter',
              // 声明一个 session 作用域子座位，宿主才会把 SessionProvider /
              // renderFactorySlot 交给面板；少了它问 AI 浮窗嵌不了会话正文。
              children: { 'xianyu-hunter.assistant': { kind: 'single', scope: 'session' } },
            },
            (props = {}) => h(Panel, { ...props, sessions: sessions || (props && props.sessions) || null }),
          ))
      },
    }
  },
})
