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

