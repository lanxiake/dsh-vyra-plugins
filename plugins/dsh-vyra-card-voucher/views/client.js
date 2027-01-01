// 卡券管理面板：侧边栏「卡券管理」+ 选品/草稿/已上架/订单/价格/设置 六个页签。
// 所有读写走 host 的 /api/card-voucher/rpc；查询只读本地库，只有点同步/刷新账户/拉取规范才访问远程。
// 本轮：右滑详情抽屉、全列表分页(20/50/100，默认20)、主题自适应(深/浅色下拉与输入控件)、
//       定价策略与上游调价、AI 文案提示词与合规二次校验、绑定改价真实同步闲鱼。
window.__ModuleLoader__.load({
  id: 'dsh-vyra-card-voucher',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useRef } = React
    const RPC = '/api/card-voucher/rpc'

    async function rpc(body) {
      const res = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) })
      const json = await res.json().catch(() => ({ ok: false, error: '响应不是 JSON' }))
      if (!json.ok) {
        const err = new Error(json.error || '请求失败')
        if (json.code) err.code = String(json.code)
        if (json.retryAfter != null) err.retryAfter = Number(json.retryAfter) || 0
        if (Array.isArray(json.links)) err.links = json.links
        throw err
      }
      return json.data
    }
    const parseRetryAfter = (e) => {
      const n = Number(e?.retryAfter)
      if (Number.isFinite(n) && n > 0) return n
      const m = /再等\s*([\d.]+)\s*s/i.exec(String(e?.message || e || ''))
      return m ? (Number(m[1]) || 0) : 0
    }

    // ---------- 主题（深色/浅色）：跟随 DSH 当前主题实时切换 ----------
    function detectTheme() {
      try {
        const de = document.documentElement
        const src = de.getAttribute('data-ds-theme-source')
        if (src === 'light') return 'light'
        if (src === 'dark') return 'dark'
        if (document.body.hasAttribute('data-ds-dark-theme')) return 'dark'
        return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
      } catch { return 'dark' }
    }
    function useTheme() {
      const [theme, setTheme] = useState(detectTheme)
      useEffect(() => {
        const update = () => setTheme(detectTheme())
        let mo = null
        try {
          mo = new MutationObserver(update)
          mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-ds-theme-source', 'class', 'style'] })
          mo.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme', 'class', 'style'] })
        } catch { /* 忽略 */ }
        let mq = null
        try {
          mq = window.matchMedia('(prefers-color-scheme: dark)')
          mq.addEventListener && mq.addEventListener('change', update)
        } catch { /* 忽略 */ }
        update()
        return () => {
          if (mo) mo.disconnect()
          if (mq && mq.removeEventListener) mq.removeEventListener('change', update)
        }
      }, [])
      return theme
    }
    const PALETTES = {
      dark: {
        theme: 'dark', text: '#f4f4f5', muted: 'rgba(244,244,245,.64)', tiny: 'rgba(244,244,245,.48)',
        cardBg: 'rgba(255,255,255,.035)', cardBorder: 'rgba(255,255,255,.14)', line: 'rgba(255,255,255,.09)',
        inputBg: '#18181b', inputText: '#fafafa', inputBorder: 'rgba(255,255,255,.22)', disabledBg: 'rgba(255,255,255,.07)',
        optionBg: '#1f1f23', optionText: '#fafafa', optionSelBg: '#2563eb', optionSelText: '#ffffff',
        btnBg: 'rgba(255,255,255,.05)', btnText: '#f4f4f5', btnBorder: 'rgba(255,255,255,.22)',
        primaryBg: '#2563eb', primaryText: '#ffffff', hover: 'rgba(255,255,255,.055)',
        drawerBg: '#18181b', modalBg: '#1b1b1f', overlay: 'rgba(0,0,0,.58)', shadow: '0 18px 56px rgba(0,0,0,.65)',
        codeBg: 'rgba(255,255,255,.06)', infoBg: 'rgba(96,165,250,.1)', infoBorder: 'rgba(96,165,250,.32)',
      },
      light: {
        theme: 'light', text: '#111827', muted: 'rgba(17,24,39,.62)', tiny: 'rgba(17,24,39,.48)',
        cardBg: '#ffffff', cardBorder: 'rgba(17,24,39,.14)', line: 'rgba(17,24,39,.08)',
        inputBg: '#ffffff', inputText: '#111827', inputBorder: 'rgba(17,24,39,.22)', disabledBg: 'rgba(17,24,39,.055)',
        optionBg: '#ffffff', optionText: '#111827', optionSelBg: '#2563eb', optionSelText: '#ffffff',
        btnBg: '#ffffff', btnText: '#111827', btnBorder: 'rgba(17,24,39,.22)',
        primaryBg: '#2563eb', primaryText: '#ffffff', hover: 'rgba(17,24,39,.045)',
        drawerBg: '#ffffff', modalBg: '#ffffff', overlay: 'rgba(0,0,0,.36)', shadow: '0 18px 56px rgba(0,0,0,.22)',
        codeBg: 'rgba(17,24,39,.05)', infoBg: 'rgba(37,99,235,.07)', infoBorder: 'rgba(37,99,235,.3)',
      },
    }
    const PILL_COLORS = {
      dark: { ok: '#34d399', err: '#f87171', warn: '#fbbf24', blue: '#60a5fa', muted: '#a1a1aa', purple: '#c084fc' },
      light: { ok: '#059669', err: '#dc2626', warn: '#d97706', blue: '#2563eb', muted: '#6b7280', purple: '#7c3aed' },
    }
    function makeStyles(P) {
      return {
        page: { display: 'flex', flexDirection: 'column', padding: '18px 24px', height: '100%', minHeight: 0, boxSizing: 'border-box', overflow: 'hidden', font: 'inherit', color: P.text },
        body: { flex: 1, minHeight: 0, display: 'grid', gridTemplateRows: 'minmax(0, 1fr)', overflowY: 'auto', overflowX: 'hidden' },
        head: { display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '10px', flexWrap: 'wrap' },
        title: { fontSize: '20px', fontWeight: 700, margin: 0, letterSpacing: '-0.01em', color: P.text },
        tabs: { display: 'flex', gap: '8px', marginBottom: '16px', flexWrap: 'wrap' },
        tab: (active) => ({
          padding: '7px 15px', borderRadius: '999px', cursor: 'pointer', fontSize: '13px',
          border: `1px solid ${active ? P.primaryBg : P.btnBorder}`,
          background: active ? P.primaryBg : 'transparent', color: active ? P.primaryText : P.text,
          fontWeight: active ? 600 : 400, font: 'inherit',
        }),
        btn: { padding: '6px 12px', borderRadius: '8px', cursor: 'pointer', border: `1px solid ${P.btnBorder}`, background: P.btnBg, font: 'inherit', color: P.btnText, fontSize: '13px' },
        primary: { padding: '6px 12px', borderRadius: '8px', cursor: 'pointer', border: `1px solid ${P.primaryBg}`, background: P.primaryBg, color: P.primaryText, font: 'inherit', fontSize: '13px', fontWeight: 600 },
        danger: { padding: '4px 9px', borderRadius: '8px', cursor: 'pointer', border: `1px solid ${P.btnBorder}`, background: P.btnBg, color: PILL_COLORS[P.theme].err, font: 'inherit', fontSize: '12px' },
        small: { padding: '4px 9px', borderRadius: '8px', cursor: 'pointer', border: `1px solid ${P.btnBorder}`, background: P.btnBg, color: P.btnText, font: 'inherit', fontSize: '12px' },
        card: { border: `1px solid ${P.cardBorder}`, background: P.cardBg, borderRadius: '12px', padding: '14px 16px', marginBottom: '14px' },
        muted: { color: P.muted, fontSize: '13px' },
        tiny: { color: P.tiny, fontSize: '11px' },
        label: { fontSize: '12px', color: P.muted, marginBottom: '4px', display: 'block' },
        input: { padding: '6px 10px', borderRadius: '8px', border: `1px solid ${P.inputBorder}`, background: P.inputBg, color: P.inputText, font: 'inherit', width: '100%', boxSizing: 'border-box', colorScheme: P.theme },
        readonly: { padding: '6px 10px', borderRadius: '8px', border: `1px solid ${P.cardBorder}`, background: P.disabledBg, color: P.muted, font: 'inherit', width: '100%', boxSizing: 'border-box' },
        table: { width: '100%', borderCollapse: 'collapse', fontSize: '13px', color: P.text },
        th: { textAlign: 'left', fontWeight: 600, color: P.muted, fontSize: '12px', padding: '8px 10px', borderBottom: `1px solid ${P.cardBorder}`, whiteSpace: 'nowrap' },
        td: { padding: '8px 10px', borderBottom: `1px solid ${P.line}`, verticalAlign: 'middle' },
        row: { cursor: 'pointer' },
        err: { color: PILL_COLORS[P.theme].err, fontSize: '13px', marginBottom: '10px', whiteSpace: 'pre-wrap' },
        ok: { color: PILL_COLORS[P.theme].ok, fontSize: '13px', marginBottom: '8px' },
        grid: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' },
        grid3: { display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: '10px' },
        grid4: { display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: '10px' },
        wrap: { overflowX: 'auto' },
        code: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: '11px', whiteSpace: 'pre-wrap', wordBreak: 'break-all', background: P.codeBg, borderRadius: '8px', padding: '8px 10px', maxHeight: '200px', overflow: 'auto', color: P.text },
        info: { border: `1px solid ${P.infoBorder}`, background: P.infoBg, borderRadius: '10px', padding: '10px 12px', fontSize: '13px', marginBottom: '10px' },
      }
    }
    const optStyle = (P) => ({ backgroundColor: P.optionBg, color: P.optionText })
    const selProps = (P, S, extra = {}) => ({ style: { ...S.input, ...extra } })
    const pill = (P, kind) => {
      const c = PILL_COLORS[P.theme][kind] || PILL_COLORS[P.theme].muted
      return { display: 'inline-block', fontSize: '12px', padding: '2px 8px', borderRadius: '999px', color: c, border: `1px solid ${c}55`, background: `${c}1a`, whiteSpace: 'nowrap' }
    }
    const GOODS_STATE_VIEW = { 1: ['在售', 'ok'], 0: ['已下架', 'muted'], 2: ['暂停', 'warn'], 3: ['禁售', 'err'], 4: ['禁售/已删除', 'err'] }
    const goodsStateInfo = (state) => GOODS_STATE_VIEW[Number(state)] || ['异常', 'warn']
    const goodsStatePill = (P, state, extra = {}) => {
      const [text, tone] = goodsStateInfo(state)
      return h('span', { style: { ...pill(P, tone), ...extra } }, text)
    }
    const XY_STATUS_VIEW = { '在售': ['在售', 'ok'], '审核中': ['审核中', 'warn'], '已下架': ['已下架', 'muted'] }
    const xyStatusOf = (b) => {
      const s = String(b?.xianyu_status || '').trim()
      if (s) return XY_STATUS_VIEW[s] || [s, 'warn']
      return b?.on_sale ? ['在售', 'ok'] : ['已下架', 'muted']
    }

    const money = (n) => `¥${Number(n || 0).toFixed(2)}`
    const fmtTime = (s) => {
      if (!s) return ''
      try {
        const d = new Date(s)
        if (Number.isNaN(d.getTime())) return String(s)
        const p = (x) => String(x).padStart(2, '0')
        return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
      } catch { return String(s) }
    }
    // 与 host 的 shared/constants.js 保持同一口径（浏览器端不能 import Node 模块，故镜像一份）。
    // 如果改公式，两处都要改 —— 测试里断言了这组数值。
    const DEFAULT_MARKUP_RATE = 20
    const DEFAULT_MARKUP_FIXED = 0
    const DEFAULT_MARKUP_MODE = 'tiered'
    const DEFAULT_MARKUP_TIERS = [
      { templateId: 472, name: '分段1·超低价', rate: 50, minCost: 0, maxCost: 1 },
      { templateId: 473, name: '分段2·低价', rate: 15, minCost: 1, maxCost: 5 },
      { templateId: 474, name: '分段3·中低', rate: 10, minCost: 5, maxCost: 20 },
      { templateId: 475, name: '分段4·中', rate: 8, minCost: 20, maxCost: 50 },
      { templateId: 476, name: '分段5·中高', rate: 6, minCost: 50, maxCost: 100 },
      { templateId: 477, name: '分段6·高价', rate: 5, minCost: 100, maxCost: null },
    ]
    const RECOMMENDED_POLICY = {
      markupMode: 'tiered', costChangeMinPct: 3, autoPriceMinDiff: 0.1, minProfit: 0.1, minMarginPct: 3,
      adjustSyncSeconds: 900, xianyuSyncSeconds: 180, syncSeconds: 0, statusCheckSeconds: 600, autoOffline: true, autoPriceSync: false, notifyDesktop: true,
    }
    const DEFAULT_ORDER_NOTIFY_TEMPLATE = '亲，已收到您的订单 {order_no}（{goods_name}），我们会{delay_text}为您发货，请稍候～'
    const CARDSHOP_SITE_URL = 'https://cardshop.im01.cn'
    const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100
    const normalizeMarkupTiers = (tiers) => {
      const list = Array.isArray(tiers) ? tiers : []
      return list.map((t, i) => {
        const rawMax = t?.maxCost ?? t?.max_cost ?? t?.max
        const maxCost = rawMax === null || rawMax === undefined || rawMax === '' ? null : Number(rawMax)
        return {
          templateId: Number(t?.templateId ?? t?.template_id ?? t?.id ?? 0) || 0,
          name: String(t?.name || `分段${i + 1}`),
          rate: Number(t?.rate) || 0,
          minCost: Number(t?.minCost ?? t?.min_cost ?? t?.min) || 0,
          maxCost: maxCost === null || Number.isNaN(maxCost) ? null : maxCost,
        }
      }).filter((t) => t.rate >= 0 && t.minCost >= 0 && (t.maxCost === null || t.maxCost > t.minCost)).sort((a, b) => a.minCost - b.minCost)
    }
    const markupTierFor = (cost, s) => {
      if (s && s.markupMode === 'flat') return null
      const tiers = normalizeMarkupTiers(s && s.markupTiers)
      if (!tiers.length) return null
      const c = Number(cost) || 0
      const hit = tiers.find((t) => c >= t.minCost && (t.maxCost === null || c < t.maxCost))
      return hit || (c < tiers[0].minCost ? tiers[0] : tiers[tiers.length - 1])
    }
    const priceFor = (cost, s) => {
      const c = Number(cost) || 0
      const fixed = Number(s?.markupFixed ?? DEFAULT_MARKUP_FIXED) || 0
      const tier = markupTierFor(c, s)
      const rate = tier ? Number(tier.rate) || 0 : (Number(s?.markupRate) || DEFAULT_MARKUP_RATE)
      return round2(c * (1 + rate / 100) + fixed)
    }
    const floorPrice = (cost, s) => {
      const c = Number(cost) || 0
      return round2(Math.max(c + (Number(s?.minProfit) || 0), c * (1 + (Number(s?.minMarginPct) || 0) / 100)))
    }
    const suggestedPrice = (cost, s) => round2(Math.max(priceFor(cost, s), floorPrice(cost, s)))
    const pricingExplain = (cost, s) => {
      const c = Number(cost) || 0
      const tier = markupTierFor(c, s)
      return {
        cost: c, mode: tier ? 'tiered' : 'flat', tier,
        rate: tier ? tier.rate : (Number(s?.markupRate) || DEFAULT_MARKUP_RATE),
        fixed: Number(s?.markupFixed ?? DEFAULT_MARKUP_FIXED) || 0,
        formulaPrice: priceFor(c, s), floorPrice: floorPrice(c, s), suggestedPrice: suggestedPrice(c, s),
      }
    }
    // 与 shared/constants.js 的 parseSpecText / comboKey 镜像（改一处要改两处）
    function parseSpecText(text) {
      const specs = []
      for (const rawLine of String(text || '').split(/\r?\n/)) {
        const line = rawLine.trim()
        if (!line) continue
        const idx = line.search(/[:：]/)
        if (idx <= 0) throw new Error(`规格格式应为「规格名: 值1, 值2」：${line}`)
        const name = line.slice(0, idx).trim()
        const values = line.slice(idx + 1).split(/[,，、]/).map((x) => x.trim()).filter(Boolean)
        if (!name) throw new Error(`规格名不能为空：${line}`)
        if (!values.length) throw new Error(`规格「${name}」至少要有一个值`)
        if (specs.some((x) => x.name === name)) throw new Error(`规格名重复：${name}`)
        specs.push({ name, values })
      }
      let combos = [{}]
      for (const sp of specs) {
        const next = []
        for (const combo of combos) for (const v of sp.values) next.push({ ...combo, [sp.name]: v })
        combos = next
      }
      if (combos.length > 100) throw new Error(`规格组合过多（${combos.length} 个，上限 100）`)
      return { specs, combos: combos.map((c) => ({ specs: c })) }
    }
    const comboKey = (names, values) => (names || []).map((n) => `${n}=${values?.[n] ?? ''}`).join('|')
    const specsToText = (specs) => (specs || []).map((sp) => `${sp.name}: ${(sp.values || []).join(', ')}`).join('\n')

    const STATE_TEXT = { new: '待处理', waiting: '等待发货', ordering: '下单中', delivering: '发货中', delivered: '已发货', blocked: '已拦截', failed: '失败', refunded: '已退款', cancelled: '已取消' }
    const STATE_PILL = { new: 'muted', waiting: 'blue', ordering: 'blue', delivering: 'blue', delivered: 'ok', blocked: 'warn', failed: 'err', refunded: 'muted', cancelled: 'muted' }
    const BIND_TEXT = { none: ['未上架', 'muted'], draft: ['草稿中', 'warn'], bound: ['已绑定', 'blue'], listed: ['已上架', 'ok'] }
    const ORDER_KIND = { 1: ['卡券', 'ok'], 3: ['直充', 'warn'] }
    const DRAFT_STATUS_TEXT = { draft: '待编辑', blocked: '合规拦截', publishing: '发布中', published: '已发布', failed: '发布失败' }
    const EMPTY_PAGE = { items: [], total: 0, page: 1, pageSize: 20, pages: 1 }
    const PAGE_SIZES = [20, 50, 100]
    const ASSIST_CHIPS = {
      goods: ['推荐几个适合上闲鱼卖的卡券商品', '当前选品页有哪些商品拿货价较低？'],
      drafts: ['帮我按闲鱼规范润色草稿标题和正文', '哪些草稿被合规拦截了，怎么改？'],
      listings: ['已上架商品的利润情况怎么样？', '哪些绑定商品需要改价？先预览不要执行'],
      orders: ['最近订单的发货情况怎么样？', '有没有发货失败或需要人工处理的订单？'],
      prices: ['解释一下当前分段加价模板和改价策略', '预览改价：哪些绑定触发、哪些跳过？'],
      settings: ['做一次商品状态一致性检测预览', '怎么同步最新的闲鱼社区规范？'],
    }
    const NOTIF_KIND = {
      upstream_offline: ['已自动下架', 'ok'], upstream_down: ['待手动下架', 'warn'],
      upstream_offline_failed: ['下架失败', 'err'], upstream_restored: ['上游恢复在售', 'blue'],
    }

    function Pager({ res, onChange, P, S }) {
      if (!res) return null
      const total = Number(res.total) || 0
      const pageSize = Number(res.pageSize) || 20
      const page = Number(res.page) || 1
      const pages = Number(res.pages) || Math.max(1, Math.ceil(total / pageSize))
      const go = (target, size) => onChange(Math.max(1, Math.min(pages, target)), size || pageSize)
      const b = (label, target, disabled, key) => h('button', {
        key, style: { ...S.btn, padding: '4px 10px', opacity: disabled ? 0.4 : 1, cursor: disabled ? 'default' : 'pointer' },
        disabled, onClick: () => { if (!disabled) go(target) },
      }, label)
      return h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginTop: '10px', fontSize: '13px' } },
        h('span', { style: S.muted }, `共 ${total} 条 · 第 ${page}/${pages} 页`),
        h('div', { style: { flex: 1 } }),
        b('首页', 1, page <= 1, 'f'), b('上一页', page - 1, page <= 1, 'p'),
        b('下一页', page + 1, page >= pages, 'n'), b('末页', pages, page >= pages, 'l'),
        h('span', { style: { ...S.muted, marginLeft: '6px' } }, '每页'),
        h('select', {
          ...selProps(P, S, { width: '86px', padding: '4px 8px' }), value: String(pageSize),
          onChange: (e) => onChange(1, Number(e.target.value)), title: '每页条数',
        }, ...PAGE_SIZES.map((n) => h('option', { key: n, value: String(n), style: optStyle(P) }, `${n} 条`))),
      )
    }

    const ASSIST_EDGE = 12
    const ASSIST_MIN_W = 520
    const ASSIST_MIN_H = 460
    const ASSIST_RESIZE_MIN_W = 360
    const ASSIST_RESIZE_MIN_H = 320
    function assistCenterBox() {
      const vw = typeof window === 'undefined' ? 1280 : (window.innerWidth || 1280)
      const vh = typeof window === 'undefined' ? 820 : (window.innerHeight || 820)
      const width = Math.max(ASSIST_MIN_W, Math.min(860, Math.round(vw * 0.64)))
      const height = Math.max(ASSIST_MIN_H, Math.min(740, Math.round(vh * 0.84)))
      return {
        left: Math.max(ASSIST_EDGE, Math.round((vw - width) / 2)),
        top: Math.max(ASSIST_EDGE, Math.round((vh - height) / 2)),
        width,
        height,
      }
    }
    function assistClampBox(box) {
      const vw = typeof window === 'undefined' ? 1280 : (window.innerWidth || 1280)
      const vh = typeof window === 'undefined' ? 820 : (window.innerHeight || 820)
      const width = Math.max(ASSIST_RESIZE_MIN_W, Math.min(box.width, vw - ASSIST_EDGE * 2))
      const height = Math.max(ASSIST_RESIZE_MIN_H, Math.min(box.height, vh - ASSIST_EDGE * 2))
      return {
        left: Math.max(ASSIST_EDGE, Math.min(box.left, vw - width - ASSIST_EDGE)),
        top: Math.max(ASSIST_EDGE, Math.min(box.top, vh - height - ASSIST_EDGE)),
        width,
        height,
      }
    }

    function Panel(props = {}) {
      const { SessionProvider, renderFactorySlot, sessions } = props
      const theme = useTheme()
      const P = PALETTES[theme]
      const S = makeStyles(P)
      const themeRef = useRef(theme)
      themeRef.current = theme

      const [tab, setTab] = useState('goods')
      const [msg, setMsg] = useState('')
      const [err, setErr] = useState('')
      const [busy, setBusy] = useState('')
      const [status, setStatus] = useState(null)
      const [accounts, setAccounts] = useState([])
      const [loginOpen, setLoginOpen] = useState(false)
      const [loginState, setLoginState] = useState({ state: 'idle' })
      const [cooldownUntil, setCooldownUntil] = useState(0)
      const [nowTick, setNowTick] = useState(Date.now())
      const [switchingAccount, setSwitchingAccount] = useState('')
      const [settings, setSettings] = useState(null)
      const [secretInput, setSecretInput] = useState('')
      const [merchantError, setMerchantError] = useState('')
      const [catTree, setCatTree] = useState([])
      const [summary, setSummary] = useState(null)
      const [preview, setPreview] = useState([])
      const [selected, setSelected] = useState(() => new Set())
      const [syncAll, setSyncAll] = useState(null)
      const [complianceData, setComplianceData] = useState({ rules: [], docs: [], meta: {} })
      const [promptModal, setPromptModal] = useState(null)
      // 数据同步（导出/导入）
      const [dataDeliver, setDataDeliver] = useState(null) // { text, count, name }
      const [dataImportPreview, setDataImportPreview] = useState(null) // { bundle, preview, fileName }
      const [dataImportBusy, setDataImportBusy] = useState('')

      // 选品
      const [goodsFilter, setGoodsFilter] = useState({ q: '', category: '', state: '', bind: '', goodsType: '', priceMin: '', priceMax: '', costMin: '', costMax: '', salesMin: '', sort: '' })
      const [goodsPg, setGoodsPg] = useState({ page: 1, pageSize: 20 })
      const [goodsRes, setGoodsRes] = useState(EMPTY_PAGE)
      // 草稿 / 已上架 / 订单 / 价格 / 设置列表（全部分页）
      const [draftStatus, setDraftStatus] = useState('')
      const [draftsPg, setDraftsPg] = useState({ page: 1, pageSize: 20 })
      const [draftsRes, setDraftsRes] = useState(EMPTY_PAGE)
      const [bindingsPg, setBindingsPg] = useState({ page: 1, pageSize: 20 })
      const [bindingsRes, setBindingsRes] = useState(EMPTY_PAGE)
      const [orderState, setOrderState] = useState('')
      const [ordersPg, setOrdersPg] = useState({ page: 1, pageSize: 20 })
      const [ordersRes, setOrdersRes] = useState(EMPTY_PAGE)
      const [orderDetail, setOrderDetail] = useState(null)
      const [pricePg, setPricePg] = useState({ page: 1, pageSize: 20 })
      const [priceRes, setPriceRes] = useState(EMPTY_PAGE)
      const [adjustPg, setAdjustPg] = useState({ page: 1, pageSize: 20 })
      const [adjustRes, setAdjustRes] = useState(EMPTY_PAGE)
      const [historyPg, setHistoryPg] = useState({ page: 1, pageSize: 20 })
      const [historyRes, setHistoryRes] = useState(EMPTY_PAGE)
      const [eventsPg, setEventsPg] = useState({ page: 1, pageSize: 20 })
      const [eventsRes, setEventsRes] = useState(EMPTY_PAGE)
      const [auditPg, setAuditPg] = useState({ page: 1, pageSize: 20 })
      const [auditRes, setAuditRes] = useState(EMPTY_PAGE)
      const [auditFilter, setAuditFilter] = useState('')

      const [editBinding, setEditBinding] = useState(null)
      const [drawer, setDrawer] = useState(null)
      const [drawerBusy, setDrawerBusy] = useState(false) // 保留兼容（抽屉内已不再手动同步详情）
      const [draftEdit, setDraftEdit] = useState(null)
      const [deliveryPreview, setDeliveryPreview] = useState(null)
      const [draftCheck, setDraftCheck] = useState(null)
      const [selBindings, setSelBindings] = useState(() => new Set())
      const [selDrafts, setSelDrafts] = useState(() => new Set())
      const [imgCache, setImgCache] = useState({})
      const imgRequested = useRef(new Set())
      const timerRef = useRef(null)

      // 第四轮：通知中心 / 状态一致性 / 分段模板试算 / AI 助手浮窗
      const [notifOpen, setNotifOpen] = useState(false)
      const [notifRes, setNotifRes] = useState({ items: [], total: 0, unread: 0, page: 1, pageSize: 20, pages: 1 })
      const [notifPg, setNotifPg] = useState({ page: 1, pageSize: 20 })
      const [statusCheckBusy, setStatusCheckBusy] = useState('')
      const [statusPreview, setStatusPreview] = useState(null)
      const [trialCost, setTrialCost] = useState('10')
      const notifyInited = useRef(false)
      const [assistantOpen, setAssistantOpen] = useState(false)
      const [assistantSessionId, setAssistantSessionId] = useState('')
      const [assistantReference, setAssistantReference] = useState(null)
      const [assistantReady, setAssistantReady] = useState(false)
      const [assistantError, setAssistantError] = useState('')
      const [assistantLoading, setAssistantLoading] = useState(false)
      const [assistantStarting, setAssistantStarting] = useState(false)
      const [assistantSending, setAssistantSending] = useState(false)
      const [assistHistory, setAssistHistory] = useState({ open: false, loading: false, error: '', items: [] })
      const [assistBox, setAssistBox] = useState(() => assistCenterBox())
      const [assistQuickOpen, setAssistQuickOpen] = useState(false)
      const [assistNewSession, setAssistNewSession] = useState(false)
      const assistDragRef = useRef(null)
      const assistConvRef = useRef(null)
      const assistantBooted = useRef(false)
      const settingsRef = useRef(null)
      settingsRef.current = settings

      const say = (m) => { setMsg(m); setErr('') }
      const fail = (e) => {
        const sec = parseRetryAfter(e)
        if (sec > 0 && /限流|rate|item\.write|再等/i.test(String(e?.message || e))) {
          setCooldownUntil(Date.now() + Math.ceil(sec * 1000) + 400)
        }
        setErr(String(e?.message || e)); setMsg('')
      }
      const cooldownLeft = Math.max(0, Math.ceil((cooldownUntil - nowTick) / 1000))
      useEffect(() => {
        if (!cooldownUntil || cooldownUntil <= Date.now()) return undefined
        const id = setInterval(() => {
          const now = Date.now()
          setNowTick(now)
          if (now >= cooldownUntil) setCooldownUntil(0)
        }, 500)
        return () => clearInterval(id)
      }, [cooldownUntil])
      const loadXianyuAuth = async (force = false) => {
        try {
          const r = await rpc({ op: 'xianyuAuth', force })
          setAccounts(Array.isArray(r.accounts) ? r.accounts : [])
          setStatus((prev) => (prev ? { ...prev, auth: r.auth, account: r.auth?.unb ? r.auth : null } : prev))
          return r.auth
        } catch { return null }
      }
      const openLogin = async () => {
        setLoginOpen(true)
        setLoginState({ state: 'starting' })
        try {
          const st = await rpc({ op: 'xianyuLoginStart', timeout: 180 })
          setLoginState(st || { state: 'starting' })
        } catch (e) { setLoginState({ state: 'error', message: String(e?.message || e) }) }
      }
      const closeLogin = async () => {
        const st = loginState?.state
        if (st !== 'done' && st !== 'error') {
          try { await rpc({ op: 'xianyuLoginCancel' }) } catch { /* 忽略 */ }
        }
        setLoginOpen(false)
        setLoginState({ state: 'idle' })
      }
      const switchAccount = async (unb) => {
        const cur = status?.auth?.unb || ''
        if (!unb || unb === cur) return
        const target = accounts.find((a) => a.unb === unb)
        if (!window.confirm(`切换到闲鱼账号 ${target?.tracknick || unb}？\n卡券管理与此闲鱼客服共用同一份登录态，切换后两个插件都会使用该账号。`)) return
        setSwitchingAccount(unb)
        try {
          const r = await rpc({ op: 'xianyuSwitchAccount', unb })
          say(`已切换闲鱼账号：${r.auth?.tracknick || r.unb}`)
          await refreshStatus()
          await loadXianyuAuth(true)
        } catch (e) { fail(e) } finally { setSwitchingAccount('') }
      }
      useEffect(() => {
        void loadXianyuAuth(false)
        const id = setInterval(() => { if (!loginOpen) void loadXianyuAuth(false) }, 60000)
        return () => clearInterval(id)
      }, [])
      useEffect(() => {
        if (!loginOpen) return undefined
        let stopped = false
        let settled = false
        const timer = setInterval(async () => {
          if (stopped || settled) return
          try {
            const st = await rpc({ op: 'xianyuLoginStatus' })
            setLoginState(st)
            if (st.state === 'done' || st.state === 'error') {
              settled = true
              await loadXianyuAuth(true)
              await refreshStatus()
              if (st.state === 'done' && st.verified !== false) {
                say(`闲鱼扫码登录成功${st.unb ? `：${st.unb}` : ''}`)
                setTimeout(() => { setLoginOpen(false); setLoginState({ state: 'idle' }) }, 1200)
              } else if (st.state === 'error') {
                fail(new Error(st.message || '扫码登录失败'))
              }
            }
          } catch { /* 轮询失败不打扰 */ }
        }, 1000)
        return () => { stopped = true; clearInterval(timer) }
      }, [loginOpen])
      const refreshStatus = async () => {
        try {
          const st = await rpc({ op: 'status' })
          setStatus(st)
          if (!settings) setSettings(st.settings)
          return st
        } catch { return null }
      }
      const applyStatusToForm = (st, force = false) => {
        if (st?.settings && (force || !settings)) {
          setSettings(st.settings)
        }
      }

      // ---------- 加载（全部读本地库；分页默认 20） ----------
      const loadGoods = async (f = goodsFilter, pg = goodsPg) => {
        try { setGoodsRes(await rpc({ op: 'goodsList', ...f, ...pg })) } catch (e) { fail(e) }
      }
      const loadDrafts = async (st = draftStatus, pg = draftsPg) => {
        try { setDraftsRes(await rpc({ op: 'drafts', status: st, ...pg })) } catch (e) { fail(e) }
      }
      const loadBindings = async (pg = bindingsPg) => {
        try { setBindingsRes(await rpc({ op: 'bindings', ...pg })) } catch (e) { fail(e) }
      }
      const loadOrders = async (st = orderState, pg = ordersPg) => {
        try { setOrdersRes(await rpc({ op: 'orders', state: st, ...pg })) } catch (e) { fail(e) }
      }
      const loadPriceLog = async (pg = pricePg) => {
        try { setPriceRes(await rpc({ op: 'priceChanges', ...pg })) } catch { /* 忽略 */ }
      }
      const loadAdjust = async (pg = adjustPg) => {
        try { setAdjustRes(await rpc({ op: 'adjustPriceList', ...pg })) } catch { /* 忽略 */ }
      }
      const loadHistory = async (pg = historyPg) => {
        try { setHistoryRes(await rpc({ op: 'priceHistory', ...pg })) } catch { /* 忽略 */ }
      }
      const loadEvents = async (pg = eventsPg) => {
        try { setEventsRes(await rpc({ op: 'events', ...pg })) } catch { /* 忽略 */ }
      }
      const loadAudit = async (pg = auditPg) => {
        try { setAuditRes(await rpc({ op: 'audit', ...pg })) } catch { /* 忽略 */ }
      }
      const loadCompliance = async () => {
        try { setComplianceData(await rpc({ op: 'complianceRules' })) } catch { /* 忽略 */ }
      }
      const loadAll = useCallback(async () => {
        try {
          const st = await rpc({ op: 'status' })
          setStatus(st)
          setSyncAll(st.syncAll || null)
          applyStatusToForm(st, true)
          setSettings(st.settings)
        } catch (e) { fail(e); return }
        try { setCatTree(await rpc({ op: 'categories' })) } catch { /* 忽略 */ }
        await Promise.all([
          loadGoods(goodsFilter, goodsPg), loadDrafts(draftStatus, draftsPg), loadBindings(bindingsPg),
          loadOrders(orderState, ordersPg), loadPriceLog(pricePg), loadAdjust(adjustPg), loadHistory(historyPg),
          loadEvents(eventsPg), loadAudit(auditPg), loadCompliance(),
        ])
        try { setSummary(await rpc({ op: 'summary' })) } catch { /* 忽略 */ }
      }, [goodsFilter, goodsPg, draftStatus, draftsPg, bindingsPg, orderState, ordersPg, pricePg, adjustPg, historyPg, eventsPg, auditPg])

      useEffect(() => { loadAll() }, []) // 仅首次加载

      // 订单页停留时每 1–3 分钟随机刷新一次本地订单（降低风控；后台轮询拿到新订单后自动呈现）
      useEffect(() => {
        if (tab !== 'orders') return undefined
        let timer = null
        let stopped = false
        const schedule = () => {
          const ms = (60 + Math.floor(Math.random() * 121)) * 1000
          timer = setTimeout(async () => {
            try {
              setOrdersRes(await rpc({ op: 'orders', state: orderState, ...ordersPg })) } catch { /* 忽略 */ }
            try {
              setSummary(await rpc({ op: 'summary' })) } catch { /* 忽略 */ }
            if (!stopped) schedule()
          }, ms)
        }
        schedule()
        return () => { stopped = true; if (timer) clearTimeout(timer) }
      }, [tab, orderState, ordersPg])

      // 已上架页：后台每 2–4 分钟会从闲鱼回写绑定信息，本页自动刷新以显示手机端修改/下架状态
      useEffect(() => {
        if (tab !== 'listings') return undefined
        let stopped = false
        let timer = null
        const schedule = () => {
          const ms = (120 + Math.floor(Math.random() * 121)) * 1000
          timer = setTimeout(async () => {
            if (stopped) return
            try { setBindingsRes(await rpc({ op: 'bindings', ...bindingsPg })) } catch { /* 忽略 */ }
            if (!stopped) schedule()
          }, ms)
        }
        schedule()
        return () => { stopped = true; if (timer) clearTimeout(timer) }
      }, [tab, bindingsPg.page, bindingsPg.pageSize])

      // 全量同步进行中：每 1.5s 轮询进度，结束后刷新列表与分类
      useEffect(() => {
        if (!syncAll?.running) return undefined
        const id = setInterval(async () => {
          try {
            const st = await rpc({ op: 'syncAllStatus' })
            setSyncAll(st)
            if (!st.running) {
              setCatTree(await rpc({ op: 'categories' }))
              const pg = { ...goodsPg, page: 1 }
              setGoodsPg(pg)
              await loadGoods(goodsFilter, pg)
              await refreshStatus()
              if (st.error) fail(new Error(`全量同步失败：${st.error}`))
              else say(`全量同步完成：${st.saved} 个商品（全站 ${st.allCount}）`)
            }
          } catch { /* 下一轮再试 */ }
        }, 1500)
        timerRef.current = id
        return () => clearInterval(id)
      }, [syncAll?.running])

      // 抽屉/弹窗：Esc 关闭（后打开的编辑器优先）
      useEffect(() => {
        if (!drawer && !draftEdit && !editBinding && !promptModal) return undefined
        const onKey = (e) => {
          if (e.key !== 'Escape') return
          if (draftEdit) { setDraftEdit(null); setDraftCheck(null); return }
          if (editBinding) { setEditBinding(null); return }
          if (promptModal) { setPromptModal(null); return }
          if (drawer) setDrawer(null)
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [drawer, draftEdit, editBinding, promptModal])

      // 本地图片预览：编辑弹窗中的本地路径（已上传图片）按需通过 imagePreview 转 dataURL，远程 URL 直接显示
      useEffect(() => {
        const imgs = [...(draftEdit?.images || []), ...(editBinding?.images || [])]
        for (const p of imgs) {
          if (!p || /^(https?:|data:)/i.test(p) || imgRequested.current.has(p)) continue
          imgRequested.current.add(p)
          rpc({ op: 'imagePreview', path: p }).then((r) => {
            if (r?.dataUrl) setImgCache((prev) => ({ ...prev, [p]: r.dataUrl }))
          }).catch(() => { imgRequested.current.delete(p) })
        }
      }, [draftEdit?.images, editBinding?.images])

      // 打开设置页时刷新一次规范库
      useEffect(() => { if (tab === 'settings') loadCompliance() }, [tab])

      // ---------- 通知中心（面板铃铛 + 可选桌面 Notification） ----------
      const fetchNotifications = async (pg = notifPg) => {
        try {
          const res = await rpc({ op: 'notifications', ...pg })
          setNotifRes(res)
          setStatus((prev) => (prev ? { ...prev, notificationsUnread: res.unread } : prev))
          const items = res.items || []
          let seen = []
          try { seen = JSON.parse(window.localStorage.getItem('cv.notifiedIds') || '[]') } catch { seen = [] }
          const unread = items.filter((x) => x.state !== 'read')
          const unreadIds = unread.map((x) => String(x.id))
          if (!notifyInited.current) {
            notifyInited.current = true
            try { window.localStorage.setItem('cv.notifiedIds', JSON.stringify(unreadIds.slice(0, 200))) } catch { /* 忽略 */ }
          } else {
            const freshIds = unreadIds.filter((id) => !seen.includes(id))
            const fresh = unread.filter((x) => freshIds.includes(String(x.id)))
            if (fresh.length) {
              try {
                if (settingsRef.current?.notifyDesktop && typeof window.Notification !== 'undefined' && window.Notification.permission === 'granted') {
                  const n = new window.Notification('卡券管理 · 商品状态提醒', { body: fresh.map((x) => x.message).join('\n').slice(0, 240) })
                  try { n.onclick = () => { try { window.focus() } catch { /* 忽略 */ } setNotifOpen(true) } } catch { /* 忽略 */ }
                }
              } catch { /* 桌面通知失败不影响面板通知 */ }
              try { window.localStorage.setItem('cv.notifiedIds', JSON.stringify([...freshIds, ...seen].slice(0, 200))) } catch { /* 忽略 */ }
            }
          }
          return res
        } catch { return null }
      }
      useEffect(() => {
        fetchNotifications(notifPg)
        const id = setInterval(() => { fetchNotifications(notifPg) }, 20000)
        return () => clearInterval(id)
      }, [notifPg.page, notifPg.pageSize])
      const openNotif = () => {
        const next = !notifOpen
        setNotifOpen(next)
        if (next) {
          if (settingsRef.current?.notifyDesktop && typeof window.Notification !== 'undefined' && window.Notification.permission === 'default') {
            try { const p = window.Notification.requestPermission(); if (p && typeof p.catch === 'function') p.catch(() => {}) } catch { /* 忽略 */ }
          }
          fetchNotifications(notifPg)
        }
      }
      const markNotificationsRead = async () => {
        try {
          await rpc({ op: 'markNotificationsRead' })
          await fetchNotifications({ ...notifPg, page: 1 })
          if (notifPg.page !== 1) setNotifPg({ ...notifPg, page: 1 })
          say('状态通知已全部标记已读')
        } catch (e) { fail(e) }
      }
      const runStatusCheck = async (confirm) => {
        setStatusCheckBusy(confirm ? 'run' : 'preview')
        try {
          const r = await rpc({ op: 'statusCheck', confirm })
          setStatusPreview(r)
          if (confirm) {
            say(`状态一致性检测完成：检查 ${r.total} 个绑定，问题 ${r.items?.length || 0}，自动下架 ${r.offlined?.length || 0}，通知 ${r.notified?.length || 0}${r.errors?.length ? `，失败 ${r.errors.length}` : ''}`)
            await refreshStatus()
            await fetchNotifications({ ...notifPg, page: 1 })
            await loadBindings(bindingsPg)
            await loadGoods(goodsFilter, goodsPg)
          } else {
            say(`预览完成：检查 ${r.total} 个绑定，异常/变化 ${r.items?.length || 0} 个${r.errors?.length ? `，拉取失败 ${r.errors.length} 个` : ''}（未写库、未下架、未通知）`)
          }
        } catch (e) { fail(e) } finally { setStatusCheckBusy('') }
      }

      // ---------- AI 助手：背后是一条真实 DSH 会话，由宿主建、客户端 retain，正文用宿主 SessionProvider 渲染 ----------
      const assistantHostUi = typeof SessionProvider === 'function' && typeof renderFactorySlot === 'function'
      const loadAssistHistory = async () => {
        setAssistHistory((h) => ({ ...h, loading: true, error: '' }))
        try {
          const res = await rpc({ op: 'assistantSessions' })
          if (res && res.ok === false) throw new Error(res.reason || '读取历史会话失败')
          setAssistHistory((h) => ({ ...h, loading: false, error: '', items: Array.isArray(res?.items) ? res.items : [] }))
        } catch (err) {
          setAssistHistory((h) => ({ ...h, loading: false, error: `读取历史会话失败：${String(err?.message || err)}` }))
        }
      }
      const startAssistantSession = async () => {
        if (assistantStarting) return
        setAssistantStarting(true)
        setAssistantError('')
        try {
          const res = await rpc({ op: 'assistantSession' })
          const id = String(res?.sessionId || '')
          if (!id) throw new Error('宿主没有返回会话 id')
          setAssistantReference(null)
          setAssistantReady(false)
          setAssistantSessionId(id)
          setAssistNewSession(true)
          setAssistQuickOpen(true)
          setAssistHistory((h) => ({ ...h, open: false }))
        } catch (err) {
          setAssistantError(`新建 AI 会话失败：${String(err?.message || err)}`)
        } finally { setAssistantStarting(false) }
      }
      const useAssistSession = async (sessionId) => {
        const id = String(sessionId || '')
        if (!id) return
        try {
          await rpc({ op: 'assistantUse', sessionId: id })
          setAssistantError('')
          setAssistantReady(false)
          setAssistantReference(null)
          setAssistantSessionId(id)
          setAssistNewSession(false)
          setAssistQuickOpen(false)
          setAssistHistory((h) => ({ ...h, open: false, error: '' }))
        } catch (err) {
          setAssistHistory((h) => ({ ...h, error: `打开历史会话失败：${String(err?.message || err)}` }))
        }
      }
      useEffect(() => {
        if (!assistantOpen || assistantBooted.current) return undefined
        assistantBooted.current = true
        ;(async () => {
          setAssistantLoading(true)
          setAssistantError('')
          try {
            const st = await rpc({ op: 'assistantState' })
            const id = String(st?.sessionId || '')
            if (id) {
              setAssistantSessionId(id)
              // 已存在的会话默认视为已有对话：不显示快捷问答，只在点「新会话」后显示
              setAssistNewSession(false)
              setAssistQuickOpen(false)
            } else {
              const res = await rpc({ op: 'assistantSession' })
              const sid = String(res?.sessionId || '')
              if (!sid) throw new Error('宿主没有返回会话 id')
              setAssistantSessionId(sid)
              setAssistNewSession(true)
              setAssistQuickOpen(true)
            }
          } catch (err) {
            assistantBooted.current = false
            setAssistantError(`打开 AI 会话失败：${String(err?.message || err)}`)
          } finally { setAssistantLoading(false) }
        })()
        return undefined
      }, [assistantOpen])
      useEffect(() => {
        if (!assistantOpen) return undefined
        rpc({ op: 'assistantContext', context: { tab, gid: drawer?.gid || '' } }).catch(() => {})
        return undefined
      }, [assistantOpen, tab, drawer?.gid])
      useEffect(() => {
        if (!assistantOpen || !assistantSessionId) {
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
          for (let attempt = 0; attempt < 8 && alive; attempt += 1) {
            if (typeof sessions.refresh === 'function') {
              try { await sessions.refresh() } catch (err) { lastError = lastError || err }
            }
            if (!alive) return
            try {
              // DSH 0.4 起，嵌入的 conversation.content 要求 retain 时声明 conversation 这个 facet，
              // 否则对话装配不跟随数据，浮窗里只有输入框、看不到消息。
              held = sessions.retain(assistantSessionId, { source: 'cardVoucherAssistant', facets: { conversation: true } })
              setAssistantReference(held)
              try { await Promise.resolve(held && held.ready) } catch (err) {
                if (!alive) return
                try { held && held.release && held.release() } catch { /* 忽略 */ }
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
              if (!/unknown session/i.test(String(err?.message || err))) break
              await pause(180)
            }
          }
          if (!alive) return
          setAssistantReference(null)
          setAssistantReady(false)
          const detail = lastError ? String(lastError?.message || lastError) : '会话没有出现在会话列表里'
          setAssistantError(`这条 AI 会话打不开了（${detail}），点「新会话」重开一条。`)
        }
        void acquire()
        return () => {
          alive = false
          setAssistantReady(false)
          setAssistantReference(null)
          try { held && held.release && held.release() } catch { /* 忽略 */ }
        }
      }, [assistantOpen, assistantSessionId, sessions])
      // 新会话的快捷问答：用户一旦在宿主输入框按 Enter 发送或在会话区产生新的消息，就自动收起（新会话变已有对话）
      useEffect(() => {
        if (!assistantOpen || !assistQuickOpen || !assistNewSession || !assistantReady) return undefined
        let mo = null
        const node = assistConvRef.current
        if (node) {
          const countVisible = () => Array.from(node.querySelectorAll('[data-slot="conversation.chat.node"], [data-message-bubble]'))
            .filter((el) => {
              const text = el.textContent || ''
              if (text.includes('[[CARD_VOUCHER_ASSISTANT_SETUP]]') || text.includes('卡券管理」插件的 AI 助手浮窗')) return false
              if (el.closest && el.closest('[data-va-hidden="1"]')) return false
              const cs = window.getComputedStyle(el)
              return cs.display !== 'none' && cs.visibility !== 'hidden'
            }).length
          const baseline = countVisible()
          const observer = new MutationObserver(() => {
            if (countVisible() > baseline) {
              setAssistQuickOpen(false)
              setAssistNewSession(false)
            }
          })
          observer.observe(node, { childList: true, subtree: true })
          mo = observer
        }
        const onKey = (e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return
          const t = e.target
          if (t && t.closest && t.closest('[data-cv-assist-window]') && !t.closest('[data-cv-assist-quick]')) {
            setAssistQuickOpen(false)
            setAssistNewSession(false)
          }
        }
        window.addEventListener('keydown', onKey, true)
        return () => {
          try { mo && mo.disconnect() } catch { /* 忽略 */ }
          window.removeEventListener('keydown', onKey, true)
        }
      }, [assistantOpen, assistantReady, assistantSessionId, assistQuickOpen, assistNewSession])
      const askAssistantText = async (text) => {
        const question = String(text || '').trim()
        if (!question || assistantSending) return
        if (!assistantSessionId) { say('AI 会话还没准备好，请稍等'); return }
        setAssistQuickOpen(false)
        setAssistNewSession(false)
        setAssistantSending(true)
        setAssistantError('')
        try {
          await rpc({ op: 'assistantPrompt', sessionId: assistantSessionId, text: question, context: { tab, gid: drawer?.gid || '' } })
        } catch (err) {
          setAssistantError(`发送失败：${String(err?.message || err)}`)
        } finally { setAssistantSending(false) }
      }

      // ---------- 选品操作 ----------
      const setF = (k, v) => {
        const f = { ...goodsFilter, [k]: v }
        setGoodsFilter(f)
        const pg = { page: 1, pageSize: goodsPg.pageSize }
        setGoodsPg(pg)
        loadGoods(f, pg)
      }
      const gotoGoods = (page, pageSize) => {
        const pg = { page, pageSize: pageSize || goodsPg.pageSize }
        setGoodsPg(pg)
        loadGoods(goodsFilter, pg)
      }
      const refreshGoods = async () => {
        setBusy('goods')
        try {
          const r = await rpc({ op: 'goodsRefresh' })
          say(`已拉取 ${r.fetched} 个商品快照（全站 ${r.allCount}；详情将在生成草稿时自动同步）`)
          await loadGoods(goodsFilter, goodsPg)
          try { setCatTree(await rpc({ op: 'categories' })) } catch { /* 忽略 */ }
          await refreshStatus()
        } catch (e) { fail(e) } finally { setBusy('') }
      }
      const syncAllGoods = async () => {
        setBusy('syncAll')
        try {
          const st = await rpc({ op: 'goodsSyncAll' })
          setSyncAll(st)
          if (st.running) say(`全量同步已开始：第 ${st.page || 0}/${st.allPage || '?'} 页`)
        } catch (e) { fail(e) } finally { setBusy('') }
      }

      const openDetail = async (gid) => {
        setDrawer({ gid, loading: true, goods: null, detail: null, pricing: null, draft: null, binding: null })
        try {
          const r = await rpc({ op: 'goodsDetail', gid })
          setDrawer({ gid, loading: false, ...r })
        } catch (e) { fail(e); setDrawer(null) }
      }
      const toggleSelect = (gid) => {
        const next = new Set(selected)
        if (next.has(gid)) next.delete(gid); else next.add(gid)
        setSelected(next)
      }
      const createDraftFor = async (gid) => {
        setBusy('draft')
        say('正在生成草稿并同步商品详情…')
        try {
          const d = await rpc({ op: 'createDraft', gid })
          if (d.bound && !d.draft) {
            say(d.message || `该商品已绑定闲鱼 ${d.bound.xianyu_item_id}，请到「已上架」编辑`)
            return
          }
          const cur = d.draft
          const warn = d.detailError ? `；商品详情同步失败：${d.detailError}（草稿已生成，可稍后重试）` : ''
          say(`${d.existing ? `已打开该商品已有草稿 #${cur.id}` : `已生成草稿 #${cur.id}（${cur.status === 'blocked' ? '合规被拦' : '待编辑发布'}${d.detailSynced ? '，详情已自动同步' : ''}）`}${warn}`)
          const pg = { ...draftsPg, page: 1 }
          setDraftsPg(pg)
          await loadDrafts(draftStatus, pg)
          await loadGoods(goodsFilter, goodsPg)
          if (drawer && String(drawer.gid) === String(gid)) {
            try { const r = await rpc({ op: 'goodsDetail', gid }); setDrawer({ gid, loading: false, ...r }) } catch { /* 忽略 */ }
          }
          openDraftEdit(cur)
        } catch (e) { fail(e) } finally { setBusy('') }
      }
      const createDrafts = async () => {
        if (!selected.size) return
        const gids = [...selected]
        setBusy('draft')
        try {
          const out = []
          let failedDetail = 0
          for (let i = 0; i < gids.length; i += 1) {
            say(`正在生成草稿并同步商品详情 ${i + 1}/${gids.length}…`)
            const r = await rpc({ op: 'createDraft', gid: gids[i] })
            out.push(r)
            if (r.detailError) failedDetail += 1
          }
          const created = out.filter((r) => r?.draft).length
          const blocked = out.filter((r) => r.draft?.status === 'blocked').length
          setSelected(new Set())
          say(`已生成 ${created} 个草稿${blocked ? `（${blocked} 个合规被拦）` : ''}${failedDetail ? `（${failedDetail} 个详情同步失败，草稿已生成）` : '，详情已自动同步'}`)
          const pg = { ...draftsPg, page: 1 }
          setDraftsPg(pg)
          await loadDrafts(draftStatus, pg)
          await loadGoods(goodsFilter, goodsPg)
        } catch (e) { fail(e) } finally { setBusy('') }
      }
      const syncUpstreamForGids = async (rawGids, scope = 'draft') => {
        const gids = [...new Set((rawGids || []).map(String).filter(Boolean))]
        if (!gids.length) return
        setBusy('upstreamSync')
        try {
          let failed = 0
          let unavailable = 0
          let offlined = 0
          const errors = []
          for (let i = 0; i < gids.length; i += 1) {
            say(`正在同步上游商品信息 ${i + 1}/${gids.length}…`)
            try {
              const r = await rpc({ op: 'goodsDetailSync', gid: gids[i] })
              offlined += r?.statusResult?.offlined?.length || 0
              if (r?.unavailable) { unavailable += 1; errors.push(`${gids[i]}：${r.message || '上游已禁售/删除'}`) }
            } catch (e) {
              failed += 1
              errors.push(`${gids[i]}：${String(e?.message || e)}`)
            }
          }
          if (scope === 'binding') {
            await loadBindings(bindingsPg)
          } else {
            await loadDrafts(draftStatus, draftsPg)
          }
          await loadGoods(goodsFilter, goodsPg)
          try { await refreshStatus() } catch { /* 忽略 */ }
          const bad = unavailable + failed
          say(`已同步 ${gids.length - bad}/${gids.length} 个商品的上游详情${unavailable ? `，检测到上游禁售/已删除 ${unavailable} 个（已标记并提醒）` : ''}${offlined ? `，已自动下架闲鱼 ${offlined} 个` : ''}${failed ? `，失败 ${failed} 个${errors[0] ? `（${errors[0]}）` : ''}` : ''}`)
          if (!bad) setErr('')
        } finally { setBusy('') }
      }
      const syncXianyuItems = async () => {
        setBusy('xianyuSync')
        try {
          const r = await rpc({ op: 'xianyuItemsSync' })
          const fields = (r.changes || []).map((c) => `${c.itemId}：${(c.fields || []).join('、')}`).slice(0, 5)
          say(`闲鱼信息同步完成：检查 ${r.checked || 0} 个绑定，更新 ${r.updated || 0} 个${r.reconciled ? `，回填已发布草稿 ${r.reconciled} 个` : ''}（下架 ${r.offlined || 0} / 在售 ${r.online || 0}）${fields.length ? `；${fields.join('；')}` : ''}${r.errors?.length ? `；失败 ${r.errors.length} 个` : ''}`)
          await loadBindings(bindingsPg)
          await loadDrafts(draftStatus, draftsPg)
          await loadGoods(goodsFilter, goodsPg)
          try { await refreshStatus() } catch { /* 忽略 */ }
        } catch (e) { fail(e) } finally { setBusy('') }
      }

      // ---------- 草稿 / 已上架共用编辑器（弹窗）----------
      const activeEditor = () => draftEdit || editBinding
      const patchEditor = (patch) => {
        const apply = (cur) => ({ ...cur, ...(typeof patch === 'function' ? patch(cur) : patch) })
        if (draftEdit) setDraftEdit(apply)
        else if (editBinding) setEditBinding(apply)
      }
      const imgSrc = (p) => (!p ? '' : (/^(https?:|data:)/i.test(p) ? p : (imgCache[p] || '')))
      const uploadEditorImages = async (files) => {
        const ed = activeEditor()
        if (!ed) return
        const list = Array.from(files || []).filter((f) => /^image\//i.test(f.type || ''))
        if (!list.length) return
        const curCount = (ed.images || []).length
        if (curCount + list.length > 9) { fail(new Error(`闲鱼商品最多 9 张图片，当前已有 ${curCount} 张`)); return }
        setBusy('upload')
        try {
          const added = []
          const cache = {}
          for (const f of list) {
            if (f.size > 12 * 1024 * 1024) throw new Error(`图片 ${f.name} 超过 12MB`)
            const dataUrl = await new Promise((resolve, reject) => {
              const fr = new FileReader()
              fr.onload = () => resolve(String(fr.result || ''))
              fr.onerror = () => reject(new Error(`读取图片失败：${f.name}`))
              fr.readAsDataURL(f)
            })
            const r = await rpc({ op: 'saveImage', dataUrl, name: f.name || '' })
            added.push(r.path)
            cache[r.path] = dataUrl
          }
          setImgCache((prev) => ({ ...prev, ...cache }))
          if (draftEdit) setDraftEdit((cur) => ({ ...cur, images: [...(cur.images || []), ...added] }))
          else setEditBinding((cur) => ({ ...cur, images: [...(cur.images || []), ...added] }))
          say(`已添加 ${added.length} 张图片（保存草稿后写入本地草稿）`)
          setErr('')
        } catch (e) { fail(e) } finally { setBusy('') }
      }
      const removeEditorImage = (idx) => patchEditor((cur) => ({ images: (cur.images || []).filter((_, i) => i !== idx) }))
      const mainEditorImage = (idx) => patchEditor((cur) => {
        const arr = [...(cur.images || [])]
        const [x] = arr.splice(idx, 1)
        arr.unshift(x)
        return { images: arr }
      })

      const publish = async (draft) => {
        const leftNow = Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000))
        if (leftNow > 0) { fail(new Error(`闲鱼写操作限流冷却中（item.write 每 60 秒 1 次），还需 ${leftNow} 秒，请稍候再点「发布」。`)); return }
        if (!window.confirm(`确认发布草稿 #${draft.id} 到闲鱼？会创建在售商品并绑定卡券站商品。`)) return
        setBusy('publish')
        try {
          const r = await rpc({ op: 'publish', draftId: draft.id, confirm: true })
          if (r.needsConfirm) { fail(new Error(r.message || '需要确认')); return }
          say(`已发布：闲鱼 ${r.itemId}（草稿已自动移出草稿列表，可在「已上架」查看）`)
          setDraftEdit(null); setDraftCheck(null)
          await loadDrafts(draftStatus, draftsPg)
          const pg = { ...bindingsPg, page: 1 }
          setBindingsPg(pg)
          await loadBindings(pg)
          await loadGoods(goodsFilter, goodsPg)
          await refreshStatus()
        } catch (e) {
          // 发布只要进过 item.write 就会消耗一次 60s 写预算（即使平台业务报错/认证失败），
          // 所以失败后也进入冷却，避免连续点击直接撞「限流」。
          const sec = parseRetryAfter(e)
          setCooldownUntil(Date.now() + Math.ceil((sec > 0 ? sec : 60) * 1000) + 400)
          setNowTick(Date.now())
          if (e?.code !== 'publish_auth_required') {
            fail(e)
          } else {
            setErr(String(e?.message || e)); setMsg('')
          }
        } finally { setBusy('') }
      }
      const saveXianyuDraft = async (draft, { patch = null } = {}) => {
        if (!window.confirm(`把草稿 #${draft.id} 保存到闲鱼「商品草稿箱」？不会正式上架，之后可到闲鱼 App 草稿箱继续编辑/发布。`)) return
        setBusy('xianyuDraft')
        try {
          let targetId = draft.id
          if (patch) {
            const saved = await rpc({ op: 'updateDraft', draftId: draft.id, patch })
            if (saved?.compliance?.ok === false) {
              fail(new Error(`合规校验未通过，不能保存：${(saved.compliance.errors || []).join('；')}`))
              return
            }
          }
          const r = await rpc({ op: 'saveXianyuDraft', draftId: targetId, confirm: true })
          if (r.needsConfirm) { fail(new Error(r.message || '需要确认')); return }
          say(`${r.updated ? '已更新' : '已保存'}闲鱼草稿箱：草稿 ID ${r.draftId}${r.catName ? ` · 类目 ${r.catName}` : ''}（未正式上架）`)
          setDraftEdit(null); setDraftCheck(null); setErr('')
          await loadDrafts(draftStatus, draftsPg)
        } catch (e) {
          fail(e)
        } finally { setBusy('') }
      }
      const saveEditorToXianyuDraft = async () => {
        const ed = activeEditor()
        if (!ed || !draftEdit) return
        try {
          const patch = buildEditorPatch(ed)
          await saveXianyuDraft(draftEdit, { patch })
        } catch (e) { fail(e) }
      }
      const dropDraft = async (draft) => {
        const d = typeof draft === 'object' ? draft : { id: draft, status: '' }
        const text = d.status === 'published'
          ? `将草稿 #${d.id} 移出草稿列表？只删除本地草稿记录，不会删除/下架闲鱼已上架商品${d.item_id ? `（${d.item_id}）` : ''}。`
          : `放弃草稿 #${d.id}？`
        if (!window.confirm(text)) return
        try {
          await rpc({ op: 'dropDraft', draftId: d.id })
          say(d.status === 'published' ? `草稿 #${d.id} 已移出草稿列表（闲鱼商品不受影响）` : `已放弃草稿 #${d.id}`)
          if (draftEdit && draftEdit.id === d.id) { setDraftEdit(null); setDraftCheck(null) }
          await loadDrafts(draftStatus, draftsPg)
          await loadGoods(goodsFilter, goodsPg)
        } catch (e) { fail(e) }
      }
      const openDraftEdit = (d) => {
        setEditBinding(null)
        setDraftCheck(null)
        setDeliveryPreview(null)
        setDraftEdit({
          ...d,
          price: d.price ?? 0,
          originalPrice: d.original_price ?? 0,
          stock: d.stock ?? 1,
          delivery: d.delivery || '无需邮寄',
          postPrice: d.post_price ?? 0,
          locationJson: d.location_json || '',
          images: [...(d.images || [])],
          specsText: specsToText(d.specs || []),
          skuRows: (d.sku_rows || []).map((r) => ({ specs: r.specs || {}, price: r.price ?? 0, stock: r.stock ?? 0 })),
          rawDetail: d.raw_detail ?? d.rawDetail ?? '',
          upstreamStock: d.upstream_stock ?? 0,
          detailSyncedAt: d.detail_synced_at || '',
          deliveryTemplate: d.delivery_template || '卡号：{card_no}\n卡密：{card_pwd}\n\n{goods_detail}',
        })
      }
      const openPublishedDraft = async (d) => {
        if (!d.item_id) { fail(new Error('草稿没有关联闲鱼商品 ID')); return }
        try {
          let b = bindings.find((x) => String(x.xianyu_item_id) === String(d.item_id))
          if (!b) b = await rpc({ op: 'bindingGet', xianyuItemId: d.item_id })
          if (!b) { fail(new Error(`未找到闲鱼 ${d.item_id} 的绑定`)); return }
          openBindingEdit(b)
        } catch (e) { fail(e) }
      }
      const genSkuRows = () => {
        const ed = activeEditor()
        if (!ed) return
        try {
          const { specs, combos } = parseSpecText(ed.specsText || '')
          const names = specs.map((s) => s.name)
          const old = new Map((ed.skuRows || []).map((r) => [comboKey(names, r.specs), r]))
          const rows = combos.map((c) => {
            const prev = old.get(comboKey(names, c.specs))
            return { specs: c.specs, price: prev ? prev.price : Number(ed.price) || 0, stock: prev ? prev.stock : 1 }
          })
          patchEditor({ skuRows: rows })
          say(`已生成 ${rows.length} 个规格组合`)
          setErr('')
        } catch (e) { fail(e) }
      }
      const updateSkuRow = (idx, k, v) => patchEditor((cur) => ({
        skuRows: (cur.skuRows || []).map((r, i) => (i === idx ? { ...r, [k]: v } : r)),
      }))
      const checkDraftCompliance = async () => {
        const ed = activeEditor()
        if (!ed) return
        setBusy('compliance')
        try {
          const r = await rpc({ op: 'complianceCheck', title: ed.title || '', desc: ed.desc || '', images: ed.images || [] })
          setDraftCheck(r)
          say(r.ok ? `合规校验通过${r.warnings?.length ? `（${r.warnings.length} 条提醒）` : ''}` : `合规校验未通过：${r.errors.join('；')}`)
        } catch (e) { fail(e) } finally { setBusy('') }
      }
      const openDraftPrompt = async () => {
        const ed = activeEditor()
        if (!ed) return
        setBusy('prompt')
        try {
          const req = draftEdit
            ? { op: 'compliancePrompt', draftId: draftEdit.id, title: ed.title || '', desc: ed.desc || '', price: Number(ed.price) || 0 }
            : { op: 'compliancePrompt', gid: editBinding.gid, title: ed.title || '', desc: ed.desc || '', price: Number(ed.price) || 0 }
          const r = await rpc(req)
          setPromptModal({ ...r, copied: false })
        } catch (e) { fail(e) } finally { setBusy('') }
      }
      const buildEditorPatch = (ed) => {
        let specs = [], skuRows = []
        if (String(ed.specsText || '').trim()) {
          const parsed = parseSpecText(ed.specsText)
          specs = parsed.specs
          skuRows = ed.skuRows || []
          if (!skuRows.length) throw new Error('已填写规格，请先点「生成规格组合」')
          const names = specs.map((s) => s.name)
          const want = parsed.combos.map((c) => comboKey(names, c.specs))
          const have = skuRows.map((r) => comboKey(names, r.specs))
          if (want.some((k) => !have.includes(k))) throw new Error('规格已变化，请重新点「生成规格组合」')
        }
        return {
          title: ed.title, desc: ed.desc,
          price: Number(ed.price) || 0, originalPrice: Number(ed.originalPrice) || 0,
          stock: Number(ed.stock) || 1, delivery: ed.delivery || '无需邮寄',
          postPrice: Number(ed.postPrice) || 0, locationJson: ed.locationJson || '',
          images: ed.images || [], specs, skuRows,
          deliveryTemplate: ed.deliveryTemplate ?? '',
        }
      }
      const runDeliveryPreview = async () => {
        const ed = activeEditor()
        if (!ed) return
        setBusy('deliveryPreview')
        try {
          const r = await rpc({
            op: 'deliveryPreview',
            draftId: draftEdit?.id,
            xianyuItemId: editBinding?.xianyu_item_id,
            gid: ed.gid,
            template: ed.deliveryTemplate ?? '',
            goodsDetail: ed.rawDetail ?? ed.raw_detail ?? ed.rawDetail ?? '',
          })
          setDeliveryPreview(r)
          if (!r.hasCardPlaceholder) say('测试已生成，但模板里没有 {card} / {card_no} / {card_pwd} 占位符，买家将收不到卡密')
          else say(`测试发货文案已生成（${r.text.length} 字，含商品详情 ${(r.goodsDetail || '').length} 字）`)
          setErr('')
        } catch (e) { fail(e) } finally { setBusy('') }
      }
      const saveEditorDraft = async () => {
        const ed = activeEditor()
        if (!ed) return
        setBusy('draftEdit')
        try {
          const patch = buildEditorPatch(ed)
          if (draftEdit) {
            const saved = await rpc({ op: 'updateDraft', draftId: draftEdit.id, patch })
            const c = saved.compliance || {}
            await loadDrafts(draftStatus, draftsPg)
            setDraftEdit(null); setDraftCheck(null); setErr('')
            say(c.ok === false ? `草稿已保存，但合规校验未通过：${(c.errors || []).join('；')}` : '草稿已保存（合规二次校验通过；发布前仍会再校验一次）')
          } else {
            const r = await rpc({ op: 'bindingSave', xianyuItemId: editBinding.xianyu_item_id, patch, saveDraft: true })
            const c = r.compliance || {}
            await loadBindings(bindingsPg)
            setEditBinding(null); setDraftCheck(null); setErr('')
            say(c.ok === false ? `已保存为本地编辑草稿，但合规校验未通过：${(c.errors || []).join('；')}` : '已保存草稿（仅本地，未同步闲鱼；重新点编辑可继续同步）')
          }
        } catch (e) { fail(e) } finally { setBusy('') }
      }
      const discardEditorDraft = async () => {
        if (!editBinding) return
        if (!window.confirm(`丢弃闲鱼 ${editBinding.xianyu_item_id} 的本地编辑草稿？不会改动闲鱼商品。`)) return
        try {
          const r = await rpc({ op: 'bindingDiscardDraft', xianyuItemId: editBinding.xianyu_item_id })
          setEditBinding(null); setDraftCheck(null)
          say(r.message || '已丢弃本地编辑草稿')
          await loadBindings(bindingsPg)
        } catch (e) { fail(e) }
      }
      const syncEditorToXianyu = async () => {
        if (!editBinding) return
        if (!window.confirm(`确认把闲鱼商品 ${editBinding.xianyu_item_id} 的编辑内容同步到闲鱼？标题/内容/售价/原价/图片会真实修改闲鱼在售商品。`)) return
        setBusy('bindingSave')
        try {
          const patch = buildEditorPatch(editBinding)
          const r = await rpc({ op: 'bindingSave', xianyuItemId: editBinding.xianyu_item_id, patch, saveDraft: false, confirm: true })
          if (r.needsConfirm) { fail(new Error(r.message || '需要确认')); return }
          setEditBinding(null); setDraftCheck(null); setErr('')
          say(r.message || '已保存并同步闲鱼')
          await loadBindings(bindingsPg)
          await loadGoods(goodsFilter, goodsPg)
          await loadHistory({ ...historyPg, page: 1 })
        } catch (e) { fail(e) } finally { setBusy('') }
      }

      // ---------- 已上架操作 ----------
      const openBindingEdit = (b) => {
        setDraftEdit(null); setDraftCheck(null); setDeliveryPreview(null)
        const pending = b.edit_draft && typeof b.edit_draft === 'object' ? b.edit_draft : {}
        const images = Array.isArray(pending.images) ? pending.images
          : (Array.isArray(b.images) && b.images.length ? b.images : (b.goods_img ? [b.goods_img] : []))
        const desc = pending.desc !== undefined ? pending.desc
          : (b.description || '自动发货，拍下后系统发送卡密。\n虚拟商品，发出后不退不换，请确认后再拍。')
        setEditBinding({
          ...b,
          title: pending.title !== undefined ? pending.title : (b.title || ''),
          desc,
          price: pending.price !== undefined ? pending.price : (b.sale_price ?? 0),
          originalPrice: pending.originalPrice !== undefined ? pending.originalPrice : (b.original_price ?? 0),
          stock: pending.stock !== undefined ? pending.stock : (b.stock ?? 1),
          delivery: pending.delivery || b.delivery || '无需邮寄',
          postPrice: pending.postPrice !== undefined ? pending.postPrice : (b.post_price ?? 0),
          locationJson: pending.locationJson !== undefined ? pending.locationJson : (b.location_json || ''),
          images: [...images],
          specsText: specsToText(pending.specs !== undefined ? pending.specs : (b.specs || [])),
          skuRows: ((pending.skuRows !== undefined ? pending.skuRows : (b.sku_rows || [])) || []).map((r) => ({ specs: r.specs || {}, price: r.price ?? 0, stock: r.stock ?? 0 })),
          rawDetail: b.raw_detail ?? b.rawDetail ?? b.goods_desc ?? '',
          upstreamStock: b.upstream_stock ?? 0,
          detailSyncedAt: b.detail_synced_at || '',
          deliveryTemplate: pending.deliveryTemplate !== undefined ? pending.deliveryTemplate : (b.template || '卡号：{card_no}\n卡密：{card_pwd}\n\n{goods_detail}'),
          hasPending: Boolean(b.edit_draft && Object.keys(pending).length),
          pendingAt: pending.savedAt || '',
          compliance: pending.compliance || b.compliance || null,
          costPrice: b.cost_price, salePrice: b.sale_price,
        })
      }
      const runBindingStatus = async (action, itemId) => {
        const label = action === 'online' ? '上架' : '下架'
        if (!window.confirm(`确认${label}闲鱼商品 ${itemId}？${action === 'online' ? '会真实重新上架该商品。' : '会真实下架该商品。'}`)) return
        setBusy(`${action}:${itemId}`)
        try {
          const r = await rpc({ op: action, xianyuItemId: itemId, confirm: true })
          say(r.message || `已${label}`)
          await loadBindings(bindingsPg)
          await loadGoods(goodsFilter, goodsPg)
        } catch (e) { fail(e) } finally { setBusy('') }
      }
      const batchBindingStatus = async (action) => {
        const ids = [...selBindings]
        if (!ids.length) return
        const label = action === 'online' ? '上架' : '下架'
        if (!window.confirm(`确认批量${label}选中的 ${ids.length} 个闲鱼商品？会真实调用闲鱼接口。`)) return
        setBusy(`batch:${action}`)
        try {
          const r = await rpc({ op: action === 'online' ? 'batchOnline' : 'batchOffline', itemIds: ids, confirm: true })
          if (r.needsConfirm) { fail(new Error(r.message || '需要确认')); return }
          setSelBindings(new Set())
          const failedText = (r.failed || []).map((x) => `${x.itemId}: ${x.error}`).join('；')
          if ((r.failed || []).length) {
            setMsg(''); setErr(`批量${label}：成功 ${r.done?.length || 0}，跳过 ${r.skipped?.length || 0}，失败 ${r.failed.length}（${failedText.slice(0, 240)}）`)
          } else {
            say(`批量${label}完成：成功 ${r.done?.length || 0}${(r.skipped || []).length ? `，跳过 ${r.skipped.length}` : ''}`)
          }
          await loadBindings(bindingsPg)
          await loadGoods(goodsFilter, goodsPg)
        } catch (e) { fail(e) } finally { setBusy('') }
      }
      const toggleSelBinding = (id) => {
        setSelBindings((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next })
      }
      const unbind = async (itemId) => {
        if (!window.confirm(`确认解除绑定 ${itemId}？（不会删除闲鱼商品）`)) return
        try { await rpc({ op: 'unbind', xianyuItemId: itemId }); await loadBindings(bindingsPg); await loadGoods(goodsFilter, goodsPg); say('已解除绑定') } catch (e) { fail(e) }
      }

      // ---------- 订单 ----------
      const syncOrders = async () => {
        setBusy('orders')
        try {
          const r = await rpc({ op: 'tick' })
          await loadOrders(orderState, ordersPg)
          try { setSummary(await rpc({ op: 'summary' })) } catch { /* 忽略 */ }
          if (r?.skipped) say(r.backoff ? '订单轮询退避中，请稍后再试' : '已有订单轮询在进行中，请稍候')
          else {
            const n = (r?.results || []).length
            const ok = (r?.results || []).filter((x) => x.state === 'delivered').length
            say(n ? `已拉取闲鱼待发货 ${n} 单，其中自动发货 ${ok} 单` : '已刷新：暂无待发货订单')
          }
        } catch (e) { fail(e) } finally { setBusy('') }
      }
      const retryOrder = async (orderNo) => {
        setBusy(`retry:${orderNo}`)
        try { await rpc({ op: 'orderRetry', orderNo }); await loadOrders(orderState, ordersPg); say('已重试') } catch (e) { fail(e) } finally { setBusy('') }
      }
      const refundOrder = async (orderNo) => {
        if (!window.confirm(`确认向卡券站申请退款 ${orderNo}？`)) return
        try { await rpc({ op: 'orderRefund', orderNo, confirm: true }); await loadOrders(orderState, ordersPg); say('已申请退款') } catch (e) { fail(e) }
      }
      const resendOrder = async (orderNo) => {
        if (!window.confirm(`确认向买家补发完整发货信息（卡密 + 使用说明）？\n订单：${orderNo}`)) return
        setBusy(`resend:${orderNo}`)
        try {
          const r = await rpc({ op: 'orderResend', orderNo, confirm: true })
          await loadOrders(orderState, ordersPg)
          setOrderDetail((cur) => (cur && cur.order_no === orderNo ? { ...cur, delivery_text: r.text || cur.delivery_text } : cur))
          say('已补发完整发货信息')
        } catch (e) { fail(e) } finally { setBusy('') }
      }

      // ---------- 价格 ----------
      const doPricePreview = async () => {
        try {
          const pv = await rpc({ op: 'pricePreview' })
          setPreview(pv)
          say(`已生成改价预览：${pv.filter((x) => x.action === 'apply').length} 个触发、${pv.filter((x) => x.action !== 'apply').length} 个按策略跳过`)
        } catch (e) { fail(e) }
      }
      const doPriceApply = async () => {
        const applies = preview.filter((p) => p.action === 'apply')
        const skipped = preview.length - applies.length
        if (!preview.length) return
        if (!applies.length) { say(`改价预览里 ${skipped} 个都未达策略阈值（拿货价变动/最小价差），无需改价`); return }
        if (!window.confirm(`确认改价 ${applies.length} 个闲鱼商品？${skipped ? `（另有 ${skipped} 个按策略跳过）` : ''}`)) return
        setBusy('price')
        try {
          const r = await rpc({ op: 'priceApply', confirm: true, threshold: 0 })
          say(`已改价 ${r.applied} 个${r.skipped ? `，按策略跳过 ${r.skipped} 个` : ''}${r.failed?.length ? `，失败 ${r.failed.length}` : ''}`)
          setPreview([])
          await loadBindings(bindingsPg)
          await loadHistory({ ...historyPg, page: 1 })
          await loadOrders(orderState, ordersPg)
        } catch (e) { fail(e) } finally { setBusy('') }
      }
      const syncPrices = async () => {
        setBusy('sync')
        try {
          const r = await rpc({ op: 'syncPrices' })
          let extra = ''
          if (r.auto) extra = r.auto.skipped ? '（自动改价忙，跳过）' : `，自动改价 ${r.auto.applied || 0} 个${r.auto.failed?.length ? `（失败 ${r.auto.failed.length}）` : ''}`
          say(`已刷新拿货价：绑定更新 ${r.bindingsUpdated} 个，详情 ${r.detailsFetched} 个，上游调价 ${r.priceChanges} 条${extra}`)
          await loadPriceLog({ ...pricePg, page: 1 })
          await loadBindings(bindingsPg)
          await loadGoods(goodsFilter, goodsPg)
          await refreshStatus()
        } catch (e) { fail(e) } finally { setBusy('') }
      }
      const syncAdjust = async (full) => {
        setBusy(full ? 'adjustFull' : 'adjust')
        try {
          const r = await rpc({ op: 'adjustPriceSync', full: !!full })
          let extra = ''
          if (r.auto) extra = r.auto.skipped ? '（自动改价忙，跳过）' : `，自动改价 ${r.auto.applied || 0} 个`
          say(`上游调价拉取完成：${r.pages}/${r.allPage} 页，${r.fetched} 条（新增 ${r.inserted}），更新本地商品价 ${r.goodsUpdated} 个${extra}`)
          await loadAdjust({ ...adjustPg, page: 1 })
          await loadPriceLog({ ...pricePg, page: 1 })
          await loadGoods(goodsFilter, goodsPg)
          await loadBindings(bindingsPg)
          await refreshStatus()
        } catch (e) { fail(e) } finally { setBusy('') }
      }
      const syncOffline = async () => {
        if (!window.confirm('检查站内状态并自动下架失效的闲鱼商品？')) return
        try { const r = await rpc({ op: 'syncOffline', confirm: true }); say(`已自动下架 ${r.offlined?.length || 0} 个`); await loadBindings(bindingsPg); await loadGoods(goodsFilter, goodsPg) } catch (e) { fail(e) }
      }

      // ---------- 数据同步（导出 / 导入，跨设备迁移）----------
      const exportDataTo = async () => {
        try {
          const bundle = await rpc({ op: 'dataExport', includeSecrets: false })
          const text = JSON.stringify(bundle, null, 2)
          const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
          const name = `card-voucher-${stamp}.json`
          try {
            const blob = new Blob([text], { type: 'application/json' })
            const url = URL.createObjectURL(blob)
            const a = document.createElement('a')
            a.href = url; a.download = name
            document.body.appendChild(a); a.click(); a.remove()
            setTimeout(() => URL.revokeObjectURL(url), 4000)
          } catch { /* 下载失败仍可复制 */ }
          setDataDeliver({ text, count: bundle?.manifest?.totalRows || 0, name })
          say(`已导出同步数据（${bundle?.manifest?.totalRows || 0} 行）；文件已开始下载，也可点「复制 JSON」`)
          try { await navigator.clipboard.writeText(text) } catch { /* 剪贴板不可用则跳过 */ }
        } catch (e) { fail(e) }
      }
      const copyDataExport = async () => {
        if (!dataDeliver?.text) return
        try { await navigator.clipboard.writeText(dataDeliver.text); say('已复制同步 JSON，可粘贴到另一台设备导入') }
        catch (e) { fail(e) }
      }
      const pickDataFile = async (file) => {
        setDataImportPreview(null)
        if (!file) return
        try {
          const text = await file.text()
          let bundle
          try { bundle = JSON.parse(text) } catch { throw new Error('文件不是合法 JSON') }
          const preview = await rpc({ op: 'dataImportPreview', bundle })
          setDataImportPreview({ bundle, preview, fileName: file.name })
          if (!preview.ok) { fail(new Error(preview.error || '同步文件校验失败')); return }
          say(`已读取 ${file.name}：共 ${preview.totalRows} 行，含设置 ${preview.settingsCount} 项`)
        } catch (e) { fail(e) }
      }
      const doImportData = async (mode) => {
        if (!dataImportPreview?.bundle) return
        const label = mode === 'replace' ? '整体替换（清空现有业务表后写入，导入前会自动备份当前库）' : '合并（按主键覆盖现有行、保留本机独有数据）'
        if (!window.confirm(`确认导入并「${label}」？`)) return
        setDataImportBusy(mode)
        try {
          const res = await rpc({ op: 'dataImport', bundle: dataImportPreview.bundle, mode, confirm: true, includeSecrets: false })
          const ok = res?.ok !== false
          const written = res?.written ?? (res.summary || []).reduce((n, x) => n + (x.written || 0), 0)
          const skipped = res?.skipped ?? (res.summary || []).reduce((n, x) => n + (x.skipped || 0), 0)
          if (!ok) { fail(new Error(res?.error || '导入失败')); return }
          say(`导入完成：写入 ${written} 行，跳过 ${skipped} 行${res.backup ? `；导入前备份已保存到 ${res.backup}` : ''}`)
          setDataImportPreview(null)
          await loadAll()
        } catch (e) { fail(e) }
        finally { setDataImportBusy('') }
      }

      // ---------- 设置 / 连接 / 规范 ----------
      const setS = (k, v) => setSettings({ ...settings, [k]: v })
      const updateTier = (idx, patch) => {
        const tiers = (settings?.markupTiers || []).map((t, i) => (i === idx ? { ...t, ...patch } : t))
        setS('markupTiers', tiers)
      }
      const applyRecommended = () => {
        setSettings({ ...settings, ...RECOMMENDED_POLICY, markupTiers: DEFAULT_MARKUP_TIERS.map((t) => ({ ...t })) })
        say('已填入推荐策略（分段模板 + 阈值 + 状态检测）；点下方「保存设置」后生效')
      }
      const saveSettings = async () => {
        try {
          const payload = { op: 'saveSettings' }
          for (const k of ['appId', 'apiBase', 'template', 'complianceExtraUrls']) payload[k] = settings[k] ?? ''
          for (const k of ['markupRate', 'markupFixed', 'pollSeconds', 'maxOrdersPerTick', 'syncSeconds', 'adjustSyncSeconds', 'xianyuSyncSeconds', 'autoPriceMinDiff', 'costChangeMinPct', 'minProfit', 'minMarginPct', 'statusCheckSeconds', 'deliveryDelayMinutes']) payload[k] = settings[k] ?? 0
          payload.orderNotifyEnabled = !!settings.orderNotifyEnabled
          payload.orderNotifyTemplate = settings.orderNotifyTemplate ?? DEFAULT_ORDER_NOTIFY_TEMPLATE
          payload.autoOffline = !!settings.autoOffline
          payload.autoPriceSync = !!settings.autoPriceSync
          payload.notifyDesktop = !!settings.notifyDesktop
          payload.markupMode = settings.markupMode === 'flat' ? 'flat' : 'tiered'
          payload.markupTiers = normalizeMarkupTiers(settings.markupTiers || [])
          if (secretInput.trim()) payload.appSecret = secretInput.trim()
          await rpc(payload)
          setSecretInput('')
          setMerchantError('')
          const st = await rpc({ op: 'status' })
          setStatus(st); setSettings(st.settings)
          say('设置已保存（即时生效，无需重启）')
        } catch (e) { fail(e) }
      }
      const refreshAccount = async () => {
        setBusy('account')
        try {
          const r = await rpc({ op: 'testAccount' })
          const st = await rpc({ op: 'status' })
          setStatus(st)
          if (r.balanceError && r.accountError) fail(new Error(`连接失败：${r.balanceError}；${r.accountError}`))
          else say(`连接正常：余额 ${r.balance ?? '—'} 元${r.account?.unb ? `，闲鱼 ${r.account.unb}` : ''}`)
          setMerchantError(r.balanceError ? String(r.balanceError) : '')
        } catch (e) { setMerchantError(String(e?.message || e)); fail(e) } finally { setBusy('') }
      }
      const syncCompliance = async () => {
        setBusy('complianceSync')
        try {
          const r = await rpc({ op: 'complianceSync' })
          const okCount = (r.docs || []).filter((d) => d.ok).length
          const bad = (r.docs || []).filter((d) => !d.ok)
          say(`已拉取闲鱼规范：文档 ${okCount}/${(r.docs || []).length} 成功，结构化规则 ${r.rules || 0} 条已保存到本地数据库${bad.length ? `（${bad.length} 个来源失败）` : ''}`)
          await loadCompliance()
          await refreshStatus()
        } catch (e) { fail(e) } finally { setBusy('') }
      }
      const markAllEventsRead = async () => {
        try {
          const unread = (eventsRes.items || []).filter((e) => e.state !== 'read')
          for (const e of unread) await rpc({ op: 'markEventRead', id: e.id })
          await loadEvents(eventsPg)
          say('本页事件已全部标记已读')
        } catch (e) { fail(e) }
      }
      const copyPrompt = async () => {
        if (!promptModal) return
        try {
          await navigator.clipboard.writeText(promptModal.prompt)
          setPromptModal({ ...promptModal, copied: true })
          say('提示词已复制到剪贴板')
        } catch {
          try {
            const ta = document.querySelector('[data-cv-prompt-text]')
            if (ta) { ta.focus(); ta.select(); document.execCommand('copy'); setPromptModal({ ...promptModal, copied: true }); say('提示词已复制') }
          } catch { fail(new Error('复制失败，请手动全选复制')) }
        }
      }

      // ---------- 分页切换 ----------
      const gotoDrafts = (page, pageSize) => { const pg = { page, pageSize: pageSize || draftsPg.pageSize }; setDraftsPg(pg); loadDrafts(draftStatus, pg) }
      const gotoBindings = (page, pageSize) => { const pg = { page, pageSize: pageSize || bindingsPg.pageSize }; setBindingsPg(pg); loadBindings(pg) }
      const gotoOrders = (page, pageSize) => { const pg = { page, pageSize: pageSize || ordersPg.pageSize }; setOrdersPg(pg); loadOrders(orderState, pg) }
      const gotoPriceLog = (page, pageSize) => { const pg = { page, pageSize: pageSize || pricePg.pageSize }; setPricePg(pg); loadPriceLog(pg) }
      const gotoAdjust = (page, pageSize) => { const pg = { page, pageSize: pageSize || adjustPg.pageSize }; setAdjustPg(pg); loadAdjust(pg) }
      const gotoHistory = (page, pageSize) => { const pg = { page, pageSize: pageSize || historyPg.pageSize }; setHistoryPg(pg); loadHistory(pg) }
      const gotoEvents = (page, pageSize) => { const pg = { page, pageSize: pageSize || eventsPg.pageSize }; setEventsPg(pg); loadEvents(pg) }
      const gotoAudit = (page, pageSize) => { const pg = { page, pageSize: pageSize || auditPg.pageSize }; setAuditPg(pg); loadAudit(pg) }

      // 可见列表数据
      const goods = goodsRes.items || []
      const drafts = draftsRes.items || []
      const bindings = bindingsRes.items || []
      const orders = ordersRes.items || []
      const priceChanges = priceRes.items || []
      const adjustRows = adjustRes.items || []
      const history = historyRes.items || []
      const events = eventsRes.items || []
      const audit = auditRes.items || []
      const syncAllRunning = Boolean(syncAll?.running)
      const syncAllText = syncAllRunning
        ? `全量同步中 ${syncAll.phase === 'categories' ? '分类…' : `第 ${syncAll.page}/${syncAll.allPage} 页`}（已存 ${syncAll.saved} 条）`
        : (status?.lastGoodsSyncAt ? `上次同步 ${fmtTime(status.lastGoodsSyncAt)}` : '尚未同步')
      const policy = settings || {}
      const unreadEvents = events.filter((e) => e.state !== 'read').length
      const unreadNotifs = Number(notifRes.unread ?? status?.notificationsUnread ?? 0) || 0
      const gotoNotif = (page, pageSize) => { const pg = { page, pageSize: pageSize || notifPg.pageSize }; setNotifPg(pg); fetchNotifications(pg) }

      // ---------- 商品详情右侧抽屉 ----------
      const renderDrawer = () => {
        if (!drawer) return null
        const g = drawer.goods
        const d = drawer.detail
        const pr = drawer.pricing || {}
        let rawParsed = null
        try { rawParsed = g?.raw ? JSON.parse(g.raw) : null } catch { rawParsed = null }
        const gid = drawer.gid
        const relatedDraft = drawer.draft
        const relatedBind = drawer.binding
        const canDraft = g && Number(g.goods_type) !== 3 && !relatedBind && !['published', 'draft', 'blocked'].includes(relatedDraft?.status)
        const field = (k, v) => h('div', null, h('div', { style: S.label }, k), h('div', { style: { fontSize: '14px', fontWeight: 500 } }, v))
        return h('div', { key: 'drawer' },
          h('div', { style: { position: 'fixed', top: '48px', right: 0, bottom: 0, left: 0, background: P.overlay, zIndex: 9998, animation: 'cvFadeIn .18s ease' }, onClick: () => setDrawer(null) }),
          h('div', {
            style: {
              position: 'fixed', top: '48px', right: 0, bottom: 0, width: 'min(640px, 94vw)', zIndex: 9999,
              background: P.drawerBg, color: P.text, borderLeft: `1px solid ${P.cardBorder}`, boxShadow: P.shadow,
              display: 'flex', flexDirection: 'column', boxSizing: 'border-box', animation: 'cvSlideIn .22s ease',
            },
          },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '16px 20px', borderBottom: `1px solid ${P.cardBorder}`, flexWrap: 'wrap', flexShrink: 0 } },
              h('div', { style: { flex: 1, minWidth: '160px' } },
                h('div', { style: { fontSize: '12px', color: P.muted } }, `商品详情 · Gid ${gid}`),
                h('div', { style: { fontWeight: 700, fontSize: '16px', marginTop: '2px' } }, g?.name || '加载中…')),
              canDraft && h('button', { style: S.primary, onClick: () => createDraftFor(gid), disabled: busy === 'draft' }, busy === 'draft' ? '同步详情中…' : '生成草稿'),
              h('button', { style: S.btn, onClick: () => setDrawer(null), title: '关闭 (Esc)' }, '关闭 ✕')),
            h('div', { style: { flex: 1, overflowY: 'auto', padding: '16px 20px' } },
              drawer.loading && h('div', { style: S.muted }, '加载中…'),
              g && h('div', null,
                h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '12px' } },
                  h('span', { style: { ...pill(P, goodsStateInfo(g.state)[1]), cursor: 'default' } }, goodsStateInfo(g.state)[0]),
                  h('span', { style: pill(P, (ORDER_KIND[g.goods_type] || ['未知', 'muted'])[1]) }, (ORDER_KIND[g.goods_type] || [`类型 ${g.goods_type}`, 'muted'])[0]),
                  h('span', { style: pill(P, (BIND_TEXT[g.bind_status || 'none'] || BIND_TEXT.none)[1]) }, (BIND_TEXT[g.bind_status || 'none'] || BIND_TEXT.none)[0]),
                  g.sku_type === 1 && h('span', { style: pill(P, 'warn') }, '多规格（暂不支持自动发卡）')),
                Number(g.state) !== 1 && h('div', { 'data-cv-upstream-alert': 'goods', style: { ...S.info, borderColor: PILL_COLORS[theme].err + '66' } },
                  h('div', { style: { fontWeight: 600, color: PILL_COLORS[theme].err } }, `上游状态异常：${goodsStateInfo(g.state)[0]}`),
                  h('div', { style: S.tiny }, Number(g.state) === 4 ? '上游列表已不再返回或详情接口返回「商品不存在」（通常对应上游禁售/删除），不等于一定是主动下架。' : '该商品当前不可售，不能生成草稿、发布到闲鱼或重新上架；已上架闲鱼的商品会按状态策略自动下架/提醒。')),
                h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '12px', ...S.card, marginBottom: '12px' } },
                  field('拿货价', money(g.stock_price)),
                  field('建议售价', money(pr.salePrice ?? suggestedPrice(g.stock_price, settings))),
                  field('单件利润', h('span', { style: { color: (pr.profit ?? (suggestedPrice(g.stock_price, settings) - (Number(g.stock_price) || 0))) < 0 ? PILL_COLORS[theme].err : PILL_COLORS[theme].ok } }, money(pr.profit ?? (suggestedPrice(g.stock_price, settings) - (Number(g.stock_price) || 0))))),
                  field('面值', g.face_value ? money(g.face_value) : '—'),
                  field('库存', String(g.stock_count ?? '—')),
                  field('销量', String(g.sales_count ?? 0))),
                h('div', { style: { ...S.card } },
                  h('div', { style: { fontWeight: 600, marginBottom: '8px' } }, '分类与关联'),
                  h('div', { style: { fontSize: '13px', lineHeight: 1.9 } },
                    h('div', null, `分类：${g.parent_category ? `${g.parent_category} › ` : ''}${g.category || '—'}`),
                    h('div', null, `关联草稿：${relatedDraft ? `#${relatedDraft.id}（${DRAFT_STATUS_TEXT[relatedDraft.status] || relatedDraft.status}）` : '无'}`),
                    h('div', null, `关联闲鱼：${relatedBind ? `${relatedBind.xianyu_item_id} · ${xyStatusOf(relatedBind)[0]} · 售价 ${money(relatedBind.sale_price)}` : '未绑定'}`),
                    relatedBind && relatedBind.xianyu_category ? h('div', { style: S.tiny }, `闲鱼分类：${relatedBind.xianyu_category}`) : null)),
                h('div', { style: { ...S.card } },
                  h('div', { style: { fontWeight: 600, marginBottom: '8px' } }, '商品图片'),
                  g.img
                    ? h('img', { src: g.img, alt: '', style: { width: '100%', maxHeight: '260px', objectFit: 'contain', borderRadius: '10px', border: `1px solid ${P.cardBorder}`, background: P.codeBg } })
                    : h('div', { style: S.muted }, '上游没有图片'),
                  g.img && h('div', { style: { ...S.tiny, marginTop: '6px', wordBreak: 'break-all' } }, g.img)),
                h('div', { style: { ...S.card } },
                  h('div', { style: { fontWeight: 600, marginBottom: '8px' } }, '商品描述（本地缓存）'),
                  d
                    ? h('div', { style: { fontSize: '13px', whiteSpace: 'pre-wrap', lineHeight: 1.7, maxHeight: '260px', overflowY: 'auto' } },
                      g.goods_desc || '（上游详情没有文字描述）',
                      d.buyNotice ? `\n\n【买前须知】\n${String(d.buyNotice).replace(/<[^>]+>/g, ' ').trim()}` : '')
                    : h('div', { style: { ...S.muted, border: `1px dashed ${P.cardBorder}`, borderRadius: '8px', padding: '10px' } },
                      '尚未同步详情（描述/买前须知/面值/库存等）。选品页不再批量同步详情；点「生成草稿」时会自动从卡易信拉取这一条商品的详情并缓存。')),
                rawParsed && h('details', { style: { marginBottom: '12px' } },
                  h('summary', { style: { ...S.muted, cursor: 'pointer', marginBottom: '6px' } }, '原始字段（上游 goods/getList 返回）'),
                  h('pre', { style: S.code }, JSON.stringify(rawParsed, null, 2))))))
        )
      }

      // ---------- 商品编辑弹窗（草稿 / 已上架共用同一套字段与样式） ----------
      const renderEditor = () => {
        const isDraft = Boolean(draftEdit)
        const ed = draftEdit || editBinding
        if (!ed) return null
        const setDe = (patch) => patchEditor(patch)
        const live = draftCheck || ed.compliance || null
        const docMeta = complianceData.meta || {}
        const images = Array.isArray(ed.images) ? ed.images : []
        const rawDetail = String(ed.rawDetail ?? ed.raw_detail ?? '')
        const inputId = `cv-img-upload-${isDraft ? `d${ed.id}` : `b${ed.xianyu_item_id}`}`
        return h('div', {
          key: 'editorModal', 'data-cv-editor-modal': isDraft ? 'draft' : 'binding',
          style: { position: 'fixed', inset: 0, zIndex: 10020, background: P.overlay, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px', boxSizing: 'border-box' },
          onClick: () => { if (isDraft) { setDraftEdit(null); setDraftCheck(null) } else setEditBinding(null) },
        },
          h('div', {
            style: { width: 'min(900px, 96vw)', maxHeight: '92vh', background: P.modalBg, color: P.text, border: `1px solid ${P.cardBorder}`, borderRadius: '14px', boxShadow: P.shadow, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
            onClick: (e) => e.stopPropagation(),
          },
            h('div', { style: { padding: '14px 18px', borderBottom: `1px solid ${P.cardBorder}`, display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', flexShrink: 0 } },
              h('div', { style: { flex: 1, minWidth: '200px' } },
                h('div', { style: { fontWeight: 700, fontSize: '16px' } }, isDraft ? `编辑草稿 #${ed.id} · Gid ${ed.gid}` : `编辑已上架商品 · 闲鱼 ${ed.xianyu_item_id}`),
                h('div', { style: { ...S.tiny, marginTop: '2px' } }, isDraft ? '闲鱼商品信息（保存草稿，不发布）' : `Gid ${ed.gid} · 拿货价 ${money(ed.cost_price)} · 站内分类 ${ed.category || '—'} · 闲鱼${xyStatusOf(ed)[0]}${ed.hasPending ? ` · 已有本地编辑草稿${ed.pendingAt ? `（${fmtTime(ed.pendingAt)}）` : ''}` : ''}`)),
              h('button', { style: S.btn, onClick: openDraftPrompt, disabled: busy === 'prompt' }, busy === 'prompt' ? '生成中…' : 'AI 文案提示词'),
              h('button', { style: S.btn, onClick: checkDraftCompliance, disabled: busy === 'compliance' }, busy === 'compliance' ? '校验中…' : '校验合规'),
              h('button', { style: S.btn, onClick: () => { if (isDraft) { setDraftEdit(null); setDraftCheck(null) } else setEditBinding(null) }, title: '关闭 (Esc)' }, '关闭 ✕')),
            h('div', { style: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '14px 18px' } },
              ed.upstream_state !== null && ed.upstream_state !== undefined && Number(ed.upstream_state) !== 1 && h('div', { 'data-cv-upstream-alert': 'editor', style: { ...S.info, borderColor: PILL_COLORS[theme].err + '66' } },
                h('div', { style: { fontWeight: 600, color: PILL_COLORS[theme].err } }, `上游商品状态异常：${goodsStateInfo(ed.upstream_state)[0]}`),
                h('div', { style: S.tiny }, `当前不可发布到闲鱼或保存到闲鱼草稿箱；${isDraft ? '此本地草稿保留用于查看/编辑，可同步上游确认或放弃。' : '若闲鱼仍在售，请到「已上架」同步上游触发自动下架/手动下架。'}`)),
              !isDraft && ed.xianyu_status === '审核中' && h('div', { 'data-cv-xy-alert': 'reviewing', style: { ...S.info, borderColor: PILL_COLORS[theme].warn + '66' } },
                h('div', { style: { fontWeight: 600, color: PILL_COLORS[theme].warn } }, '闲鱼商品审核中'),
                h('div', { style: S.tiny }, '审核通过后「同步闲鱼信息」会自动更新为在售；期间不要重复上架或改价。')),
              h('div', { style: { ...S.tiny, marginBottom: '10px' } }, `规范库 ${docMeta.ruleCount || 0} 条 · ${docMeta.lastSyncAt ? `同步于 ${fmtTime(docMeta.lastSyncAt)}` : '尚未拉取最新规范'}`),
              (ed.xianyu_category || !isDraft) && h('div', { style: { ...S.grid3, marginBottom: '10px' } },
                !isDraft && h('div', null, h('label', { style: S.label }, '闲鱼商品 ID（只读）'), h('div', { style: S.readonly }, ed.xianyu_item_id || '—')),
                h('div', null, h('label', { style: S.label }, '站内分类（只读）'), h('div', { style: S.readonly }, ed.category || '—')),
                h('div', null, h('label', { style: S.label }, '闲鱼分类（回显，只读）'), h('div', { style: S.readonly }, ed.xianyu_category || '—'))),
              h('div', { style: { ...S.grid, marginBottom: '10px' } },
                h('div', null, h('label', { style: S.label }, '标题（≤30 字最佳）'), h('input', { 'data-cv-ed-field': 'title', style: S.input, value: ed.title || '', onChange: (e) => setDe({ title: e.target.value }) })),
                h('div', null, h('label', { style: S.label }, '售价（元）'), h('input', { 'data-cv-ed-field': 'price', style: S.input, type: 'number', value: ed.price ?? '', onChange: (e) => setDe({ price: e.target.value }) }))),
              h('div', { style: { marginBottom: '10px' } },
                h('label', { style: S.label }, '闲鱼商品内容（发布到闲鱼的描述，可编辑）'),
                h('textarea', { 'data-cv-ed-field': 'desc', style: { ...S.input, minHeight: '104px', fontFamily: 'inherit' }, value: ed.desc || '', onChange: (e) => setDe({ desc: e.target.value }) })),
              h('div', { style: { marginBottom: '10px' } },
                h('label', { style: S.label }, '原始商品详情（上游同步，只读；用于参考/发货模板占位符 {goods_detail}）'),
                rawDetail
                  ? h('div', { 'data-cv-ed-raw-detail': '1', style: { ...S.readonly, whiteSpace: 'pre-wrap', maxHeight: '170px', overflowY: 'auto', lineHeight: 1.55 } }, rawDetail)
                  : h('div', { 'data-cv-ed-raw-detail': '1', style: S.readonly }, '尚未同步到原始商品详情。生成草稿时会自动同步；如果失败，可回到选品页重新生成或稍后再试。')),
              h('div', { style: { ...S.grid4, marginBottom: '10px' } },
                h('div', null, h('label', { style: S.label }, '闲鱼库存（单规格 1–999999）'), h('input', { 'data-cv-ed-field': 'stock', style: S.input, type: 'number', value: ed.stock ?? '', onChange: (e) => setDe({ stock: e.target.value }) })),
                h('div', null, h('label', { style: S.label }, '上游库存数量（只读）'),
                  h('div', { 'data-cv-ed-upstream-stock': '1', style: S.readonly },
                    `${Number(ed.upstreamStock) > 0 ? ed.upstreamStock : '—'}${ed.detailSyncedAt ? `（同步于 ${fmtTime(ed.detailSyncedAt)}）` : '（未同步详情）'}`)),
                h('div', null, h('label', { style: S.label }, '原价 / 划线价（元，可空=0）'), h('input', { style: S.input, type: 'number', value: ed.originalPrice ?? '', onChange: (e) => setDe({ originalPrice: e.target.value }) })),
                h('div', null, h('label', { style: S.label }, '运费方式'),
                  h('select', { ...selProps(P, S), value: ed.delivery || '无需邮寄', onChange: (e) => setDe({ delivery: e.target.value }) },
                    ...['无需邮寄', '包邮', '按距离计费', '一口价', '运费模板'].map((x) => h('option', { key: x, value: x, style: optStyle(P) }, x)))),
                h('div', null, h('label', { style: S.label }, '运费（元，仅一口价）'), h('input', { style: S.input, type: 'number', value: ed.postPrice ?? '', onChange: (e) => setDe({ postPrice: e.target.value }) }))),
              h('div', { style: { marginBottom: '10px' } },
                h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px', flexWrap: 'wrap' } },
                  h('label', { style: { ...S.label, marginBottom: 0 } }, `商品图片（${images.length}/9，第 1 张为主图；可多选上传或拖拽图片到下方）`),
                  h('span', { style: S.tiny }, '支持 jpg/png/webp/gif/bmp，单张 ≤12MB')),
                h('div', {
                  style: { display: 'flex', flexWrap: 'wrap', gap: '10px', padding: '10px', borderRadius: '10px', border: `1px dashed ${P.cardBorder}`, background: P.hover },
                  onDragOver: (e) => e.preventDefault(),
                  onDrop: (e) => { e.preventDefault(); if (e.dataTransfer?.files?.length) uploadEditorImages(e.dataTransfer.files) },
                },
                  images.map((url, i) => {
                    const src = imgSrc(url)
                    return h('div', { key: `${url}-${i}`, 'data-cv-ed-img': String(i), style: { position: 'relative', width: '96px', height: '96px', borderRadius: '8px', overflow: 'hidden', border: `1px solid ${i === 0 ? P.primaryBg : P.cardBorder}`, background: P.codeBg, flexShrink: 0 } },
                      src
                        ? h('img', { src, alt: '', style: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' } })
                        : h('div', { style: { width: '100%', height: '100%', display: 'grid', placeItems: 'center', fontSize: '11px', color: P.muted, padding: '4px', boxSizing: 'border-box', textAlign: 'center', wordBreak: 'break-all' } }, /^(https?:|data:)/i.test(url) ? '加载失败' : '加载中…'),
                      i === 0 && h('span', { style: { position: 'absolute', left: '4px', top: '4px', padding: '1px 5px', borderRadius: '5px', background: P.primaryBg, color: P.primaryText, fontSize: '10px' } }, '主图'),
                      h('button', { style: { position: 'absolute', right: '3px', top: '3px', width: '20px', height: '20px', borderRadius: '99px', border: 'none', background: 'rgba(0,0,0,.62)', color: '#fff', cursor: 'pointer', lineHeight: '18px', padding: 0 }, onClick: () => removeEditorImage(i), title: '删除图片' }, '✕'),
                      i > 0 && h('button', { style: { position: 'absolute', left: '3px', right: '3px', bottom: '3px', padding: '2px 0', border: 'none', borderRadius: '5px', background: 'rgba(0,0,0,.62)', color: '#fff', cursor: 'pointer', fontSize: '10px' }, onClick: () => mainEditorImage(i) }, '设为主图'))
                  }),
                  images.length < 9 && h('label', { htmlFor: inputId, style: { width: '96px', height: '96px', borderRadius: '8px', border: `1px dashed ${P.cardBorder}`, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', cursor: busy === 'upload' ? 'default' : 'pointer', color: P.muted, fontSize: '12px', gap: '4px', flexShrink: 0, userSelect: 'none' } },
                    h('span', { style: { fontSize: '22px', lineHeight: 1 } }, busy === 'upload' ? '…' : '＋'),
                    busy === 'upload' ? '上传中…' : '添加图片',
                    h('span', { style: { fontSize: '10px' } }, '可多选')),
                  h('input', { id: inputId, type: 'file', accept: 'image/*', multiple: true, style: { display: 'none' }, onChange: (e) => { const files = Array.from(e.target.files || []); e.target.value = ''; uploadEditorImages(files) } })),
                !images.length && h('div', { style: { ...S.muted, marginTop: '6px' } }, '还没有图片，发布/同步闲鱼前至少需要 1 张')),
              h('div', { style: { marginBottom: '10px', border: `1px solid ${P.cardBorder}`, borderRadius: '10px', padding: '10px 12px' } },
                h('div', { style: { fontWeight: 600, marginBottom: '6px' } }, '规格（可选，留空 = 单规格，用上面的库存/售价）'),
                h('div', { style: { ...S.muted, marginBottom: '6px' } }, '每行一个规格：`规格名: 值1, 值2, …`，例如「版本: 1天, 7天, 30天」；填完点「生成规格组合」再为每个组合填售价/库存。'),
                h('textarea', { style: { ...S.input, minHeight: '54px', fontFamily: 'inherit' }, placeholder: '版本: 1天, 7天', value: ed.specsText || '', onChange: (e) => setDe({ specsText: e.target.value }) }),
                h('div', { style: { marginTop: '8px', marginBottom: (ed.skuRows || []).length ? '8px' : 0 } },
                  h('button', { style: S.btn, onClick: genSkuRows }, '生成规格组合'),
                  (ed.skuRows || []).length ? h('span', { style: { ...S.muted, marginLeft: '8px' } }, `${ed.skuRows.length} 个组合（多规格发布时以上表价格/库存为准）`) : null),
                (ed.skuRows || []).length ? h('table', { style: S.table },
                  h('thead', null, h('tr', null,
                    h('th', { style: S.th }, '规格组合'), h('th', { style: S.th }, '售价（元）'), h('th', { style: S.th }, '库存'))),
                  h('tbody', null, ed.skuRows.map((r, i) => h('tr', { key: i },
                    h('td', { style: S.td }, Object.entries(r.specs || {}).map(([k, v]) => `${k}：${v}`).join(' / ')),
                    h('td', { style: S.td }, h('input', { style: S.input, type: 'number', value: r.price ?? '', onChange: (e) => updateSkuRow(i, 'price', e.target.value) })),
                    h('td', { style: S.td }, h('input', { style: S.input, type: 'number', value: r.stock ?? '', onChange: (e) => updateSkuRow(i, 'stock', e.target.value) })))))) : null),
              h('div', { style: { marginBottom: '10px', border: `1px solid ${P.cardBorder}`, borderRadius: '10px', padding: '10px 12px' } },
                h('div', { style: { fontWeight: 600, marginBottom: '6px' } }, '发货模板（自动发货使用；卡密账号为占位符，其余可写商品详情/激活说明）'),
                h('div', { style: { ...S.muted, marginBottom: '6px' } }, '可用占位符：{card}（卡号/卡密合并）、{card_no} 卡号、{card_pwd} 卡密、{goods_detail} 原始商品详情全文（别名 {detail}）。也可以把兑换地址、操作流程直接写进模板；模板没放 {goods_detail} 时会在末尾自动追加【使用说明】。'),
                h('textarea', { 'data-cv-ed-field': 'deliveryTemplate', style: { ...S.input, minHeight: '96px', fontFamily: 'inherit' }, value: ed.deliveryTemplate ?? '', onChange: (e) => setDe({ deliveryTemplate: e.target.value }) }),
                h('div', { style: { marginTop: '8px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
                  h('button', { style: S.btn, onClick: runDeliveryPreview, disabled: busy === 'deliveryPreview', 'data-cv-delivery-test': '1' }, busy === 'deliveryPreview' ? '生成中…' : '测试发货文案'),
                  h('span', { style: S.tiny }, '用示例卡号/卡密 + 当前原始商品详情渲染预览，不会发消息')),
                deliveryPreview && h('div', { style: { marginTop: '8px' } },
                  h('div', { style: { ...S.tiny, marginBottom: '4px' } }, `测试预览（${deliveryPreview.text.length} 字）${deliveryPreview.hasCardPlaceholder ? '' : ' · 警告：模板没有卡号/卡密占位符'}`),
                  h('pre', { 'data-cv-delivery-preview': '1', style: { margin: 0, padding: '10px', borderRadius: '8px', border: `1px solid ${P.cardBorder}`, background: P.codeBg, color: P.text, whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: 'inherit', fontSize: '13px', lineHeight: 1.55, maxHeight: '180px', overflowY: 'auto' } }, deliveryPreview.text))),
              live && h('div', { style: { ...S.info, borderColor: live.ok ? PILL_COLORS[theme].ok + '66' : PILL_COLORS[theme].err + '66' } },
                h('div', { style: { fontWeight: 600, color: live.ok ? PILL_COLORS[theme].ok : PILL_COLORS[theme].err } },
                  live.ok ? '合规二次校验：通过' : `合规二次校验：未通过（${(live.errors || []).length} 项）`),
                (live.errors || []).length ? h('div', { style: { color: PILL_COLORS[theme].err, marginTop: '4px' } }, live.errors.join('；')) : null,
                (live.warnings || []).length ? h('div', { style: { color: PILL_COLORS[theme].warn, marginTop: '4px' } }, `提醒：${live.warnings.join('；')}`) : null,
                (live.hits || []).filter((x) => x.source && x.source !== '内置规则').slice(0, 5).map((x) => h('div', { key: x.id + x.message, style: { ...S.tiny, marginTop: '2px' } }, `依据 ${x.source}${x.id?.startsWith('db:') ? `（${x.id.slice(3)}）` : ''}`)))),
            h('div', { style: { padding: '12px 18px', borderTop: `1px solid ${P.cardBorder}`, display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', flexShrink: 0 } },
              isDraft
                ? h('button', { style: S.primary, onClick: saveEditorDraft, disabled: busy === 'draftEdit', 'data-cv-editor-save': 'draft' }, busy === 'draftEdit' ? '保存中…' : '保存草稿')
                : h('button', { style: S.btn, onClick: saveEditorDraft, disabled: busy === 'draftEdit', 'data-cv-editor-save': 'binding-draft' }, busy === 'draftEdit' ? '保存中…' : '保存草稿（仅本地）'),
              isDraft && h('button', { style: { ...S.primary, background: 'transparent', border: `1px solid ${P.primaryBg}`, color: P.primaryBg }, onClick: saveEditorToXianyuDraft, disabled: busy === 'xianyuDraft' || busy === 'draftEdit', 'data-cv-editor-xianyu-draft': '1', title: '保存当前编辑内容到闲鱼 App 的商品草稿箱，不正式上架' }, busy === 'xianyuDraft' ? '保存中…' : (draftEdit.xianyu_draft_id ? '更新闲鱼草稿箱' : '存到闲鱼草稿箱')),
              !isDraft && h('button', { style: { ...S.primary, opacity: editBinding.on_sale ? 1 : 0.5 }, onClick: syncEditorToXianyu, disabled: !editBinding.on_sale || busy === 'bindingSave', 'data-cv-editor-sync': '1', title: editBinding.on_sale ? '真实修改闲鱼在售商品（标题/内容/售价/原价/图片）' : '商品已下架，请先上架后再同步' }, busy === 'bindingSave' ? '同步中…' : '保存并同步闲鱼'),
              !isDraft && editBinding.hasPending && h('button', { style: { ...S.btn, color: PILL_COLORS[theme].err }, onClick: discardEditorDraft, 'data-cv-editor-discard': '1' }, '丢弃本地草稿'),
              !isDraft && !editBinding.on_sale && h('span', { style: { ...S.tiny } }, editBinding.xianyu_status === '审核中' ? '闲鱼审核中：可先保存本地草稿，审核通过后再同步闲鱼' : '当前已下架：可先保存本地草稿；上架后才能同步闲鱼'),
              !isDraft && h('span', { style: { ...S.tiny } }, '库存/运费/规格仅本地保存；标题/内容/售价/原价/图片可同步闲鱼'),
              h('div', { style: { flex: 1 } }),
              h('button', { style: S.btn, onClick: () => { if (isDraft) { setDraftEdit(null); setDraftCheck(null) } else setEditBinding(null) } }, '取消')))
        )
      }

      // ---------- 选品视图 ----------
      const categoryOptions = [
        h('option', { key: '__all', value: '', style: optStyle(P) }, '全部分类'),
        ...catTree.flatMap((top) => {
          if (!top.children?.length) return [h('option', { key: top.id, value: top.id, style: optStyle(P) }, top.name)]
          return [h('optgroup', { key: top.id, label: top.name, style: { backgroundColor: P.optionBg, color: P.optionText } },
            h('option', { value: top.id, style: optStyle(P) }, `全部 · ${top.name}`),
            ...top.children.map((c) => h('option', { key: c.id, value: c.id, style: optStyle(P) }, c.name)))]
        }),
      ]
      const opt = (v, label) => h('option', { key: v, value: v, style: optStyle(P) }, label)
      const goodsView = h('div', null,
        h('div', { style: { ...S.card } },
          h('div', { style: { display: 'grid', gridTemplateColumns: '2fr 1.4fr 1fr 1fr 1fr', gap: '8px', marginBottom: '10px' } },
            h('input', { style: S.input, placeholder: '搜索商品名 / Gid', value: goodsFilter.q, onChange: (e) => setF('q', e.target.value) }),
            h('select', { ...selProps(P, S), value: goodsFilter.category, onChange: (e) => setF('category', e.target.value), title: '分类（一级 → 二级）' }, ...categoryOptions),
            h('select', { ...selProps(P, S), value: goodsFilter.state, onChange: (e) => setF('state', e.target.value) },
              opt('', '全部状态'), opt('1', '在售'), opt('0', '下架')),
            h('select', { ...selProps(P, S), value: goodsFilter.bind, onChange: (e) => setF('bind', e.target.value) },
              opt('', '上架状态'), opt('none', '未上架'), opt('draft', '草稿中'), opt('listed', '已上架')),
            h('select', { ...selProps(P, S), value: goodsFilter.goodsType, onChange: (e) => setF('goodsType', e.target.value) },
              opt('', '全部类型'), opt('1', '卡券'), opt('3', '直充'))),
          h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', gap: '8px', marginBottom: '10px' } },
            h('input', { style: S.input, type: 'number', placeholder: '售价 ≥', value: goodsFilter.priceMin, onChange: (e) => setF('priceMin', e.target.value) }),
            h('input', { style: S.input, type: 'number', placeholder: '售价 ≤', value: goodsFilter.priceMax, onChange: (e) => setF('priceMax', e.target.value) }),
            h('input', { style: S.input, type: 'number', placeholder: '拿货价 ≥', value: goodsFilter.costMin, onChange: (e) => setF('costMin', e.target.value) }),
            h('input', { style: S.input, type: 'number', placeholder: '拿货价 ≤', value: goodsFilter.costMax, onChange: (e) => setF('costMax', e.target.value) }),
            h('input', { style: S.input, type: 'number', placeholder: '销量 ≥', value: goodsFilter.salesMin, onChange: (e) => setF('salesMin', e.target.value) })),
          h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap' } },
            h('span', { style: { ...S.muted, flex: 1 } }, `共 ${goodsRes.total || 0} 个商品（本地库）· ${syncAllText}`),
            h('select', { ...selProps(P, S, { width: '130px' }), value: goodsFilter.sort || '', onChange: (e) => setF('sort', e.target.value), title: '排序' },
              opt('', '默认排序'), opt('profit', '利润高→低'), opt('sales', '销量高→低'), opt('price', '拿货价高→低')),
            h('button', { style: S.btn, onClick: refreshGoods, disabled: busy === 'goods' }, busy === 'goods' ? '拉取中…' : '重新拉取'),
            h('button', { style: S.btn, onClick: syncAllGoods, disabled: busy === 'syncAll' || syncAllRunning }, syncAllRunning ? '全量同步中…' : '全量同步'),
            h('button', { style: S.primary, onClick: createDrafts, disabled: !selected.size || busy === 'draft' }, `生成草稿（${selected.size}）`)),
          h('div', { style: S.wrap },
            h('table', { style: S.table },
              h('thead', null, h('tr', null,
                h('th', { style: S.th }, ''),
                h('th', { style: S.th }, '商品'), h('th', { style: S.th }, '分类'),
                h('th', { style: S.th }, '拿货价'), h('th', { style: S.th }, '建议售价'),
                h('th', { style: S.th }, '利润'), h('th', { style: S.th }, '销量'),
                h('th', { style: S.th }, '站内'), h('th', { style: S.th }, '上架状态'))),
              h('tbody', null, goods.map((g) => {
                const sale = g.sale_price ?? suggestedPrice(g.stock_price, settings)
                const profit = g.profit ?? round2(sale - (Number(g.stock_price) || 0))
                const [bt, bp] = BIND_TEXT[g.bind_status || 'none'] || BIND_TEXT.none
                const tk = ORDER_KIND[g.goods_type]
                return h('tr', { key: g.gid, style: S.row, onClick: () => openDetail(g.gid), title: '点击查看详情' },
                  h('td', { style: S.td, onClick: (e) => e.stopPropagation() }, h('input', { type: 'checkbox', style: { accentColor: P.primaryBg }, checked: selected.has(g.gid), onChange: () => toggleSelect(g.gid) })),
                  h('td', { style: S.td }, h('div', null, g.name, tk && Number(g.goods_type) === 3 ? h('span', { style: { ...pill(P, 'warn'), marginLeft: '6px', fontSize: '11px' } }, tk[0]) : null), h('div', { style: { ...S.tiny, fontSize: '11px' } }, `Gid ${g.gid}`)),
                  h('td', { style: S.td }, g.category ? (g.parent_category ? h('div', null, h('div', { style: S.tiny }, g.parent_category), h('div', null, g.category)) : g.category) : '—'),
                  h('td', { style: S.td }, money(g.stock_price)),
                  h('td', { style: S.td }, money(sale)),
                  h('td', { style: { ...S.td, color: profit < 0 ? PILL_COLORS[theme].err : PILL_COLORS[theme].ok, fontWeight: 600 } }, money(profit)),
                  h('td', { style: S.td }, String(g.sales_count || 0)),
                  h('td', { style: S.td }, goodsStatePill(P, g.state)),
                  h('td', { style: S.td }, h('span', { style: pill(P, bp) }, bt)))
              }))),
            !goods.length && h('div', { style: { ...S.muted, padding: '20px', textAlign: 'center' } }, '没有符合条件的商品。首次使用请点「全量同步」拉取上游全部商品（或「重新拉取」只拉第 1 页）')),
          h(Pager, { res: goodsRes, onChange: gotoGoods, P, S }),
        ))

      // ---------- 草稿视图 ----------
      const draftPageIds = drafts.map((d) => String(d.gid))
      const allDraftsSelected = draftPageIds.length > 0 && draftPageIds.every((gid) => selDrafts.has(gid))
      const togglePageDrafts = () => setSelDrafts((prev) => {
        const next = new Set(prev)
        if (allDraftsSelected) draftPageIds.forEach((gid) => next.delete(gid))
        else draftPageIds.forEach((gid) => next.add(gid))
        return next
      })
      const selectedDraftGids = [...new Set(drafts.filter((d) => selDrafts.has(String(d.gid))).map((d) => String(d.gid)))]
      const draftsView = h('div', null,
        h('div', { style: S.card },
          h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap' } },
            h('span', { style: { fontWeight: 600, flex: 1 } }, '商品草稿'),
            h('span', { style: S.tiny }, `已勾选 ${selectedDraftGids.length} 个 Gid · 详情同步移到这里，按需拉上游详情/库存`),
            h('button', { style: S.btn, onClick: () => syncUpstreamForGids(selectedDraftGids, 'draft'), disabled: !selectedDraftGids.length || busy === 'upstreamSync', 'data-cv-draft-sync-batch': '1' }, busy === 'upstreamSync' ? '同步中…' : `批量同步上游（${selectedDraftGids.length}）`),
            h('select', { ...selProps(P, S, { width: '180px' }), value: draftStatus, onChange: (e) => {
              const v = e.target.value
              setDraftStatus(v)
              const pg = { page: 1, pageSize: draftsPg.pageSize }
              setDraftsPg(pg); loadDrafts(v, pg)
            } },
              opt('', '待处理草稿（不含已发布）'),
              opt('draft', '待编辑/待发布'), opt('blocked', '合规被拦'), opt('publishing', '发布中'), opt('failed', '发布失败'), opt('published', '已发布记录（可移出）'))),
          h('div', { style: S.wrap },
            h('table', { style: S.table },
              h('thead', null, h('tr', null,
                h('th', { style: S.th }, h('input', { type: 'checkbox', style: { accentColor: P.primaryBg }, checked: allDraftsSelected, onChange: togglePageDrafts, title: '选择/取消本页' })),
                h('th', { style: S.th }, '闲鱼标题'), h('th', { style: S.th }, '售价'), h('th', { style: S.th }, '库存'),
                h('th', { style: S.th }, '图片'), h('th', { style: S.th }, '合规'), h('th', { style: S.th }, '操作'))),
              h('tbody', null, drafts.map((d) => {
                const c = d.compliance || {}
                const comp = c.ok === false
                  ? h('div', null, h('div', { style: { color: PILL_COLORS[theme].err } }, '拦截'), h('div', { style: { fontSize: '11px', color: PILL_COLORS[theme].err } }, (c.errors || []).join('；')))
                  : h('div', null, h('div', { style: { color: PILL_COLORS[theme].ok } }, '通过'), (c.warnings || []).length ? h('div', { style: { fontSize: '11px', color: PILL_COLORS[theme].warn } }, c.warnings.join('；')) : null)
                const isMulti = (d.specs || []).length > 0
                const isPublished = d.status === 'published'
                const upstreamBad = d.upstream_state !== null && d.upstream_state !== undefined && Number(d.upstream_state) !== 1
                return h('tr', { key: d.id, style: S.row },
                  h('td', { style: S.td, onClick: (e) => e.stopPropagation() }, h('input', { type: 'checkbox', style: { accentColor: P.primaryBg }, checked: selDrafts.has(String(d.gid)), onChange: () => setSelDrafts((prev) => { const n = new Set(prev); const k = String(d.gid); if (n.has(k)) n.delete(k); else n.add(k); return n }) })),
                  h('td', { style: { ...S.td, cursor: 'pointer' }, title: isPublished ? '点击查看已上架商品编辑弹窗' : '点击打开编辑弹窗', onClick: () => (isPublished ? openPublishedDraft(d) : openDraftEdit(d)) },
                    h('button', { style: { background: 'transparent', border: 'none', padding: 0, color: P.text, font: 'inherit', fontWeight: 500, textAlign: 'left', cursor: 'pointer' } }, d.title || '（未填标题）',
                      d.upstream_state !== null && d.upstream_state !== undefined && Number(d.upstream_state) !== 1
                        ? h('span', { style: { ...pill(P, goodsStateInfo(d.upstream_state)[1]), marginLeft: '6px', fontSize: '11px' }, 'data-cv-upstream-alert': `draft-${d.id}` }, `上游${goodsStateInfo(d.upstream_state)[0]}`)
                        : null),
                    h('div', { style: { ...S.tiny, fontSize: '11px' } }, `草稿 #${d.id} · Gid ${d.gid} · ${DRAFT_STATUS_TEXT[d.status] || d.status}${d.item_id ? ` · 闲鱼 ${d.item_id}` : ''}${d.xianyu_category ? ` · ${d.xianyu_category}` : ''}${d.xianyu_draft_id ? ` · 闲鱼草稿箱 ${d.xianyu_draft_id}` : ''}`)),
                  h('td', { style: S.td }, money(d.price)),
                  h('td', { style: S.td }, isMulti ? `${(d.sku_rows || []).length} 规格` : String(d.stock ?? 1)),
                  h('td', { style: S.td }, `${(d.images || []).length} 张`),
                  h('td', { style: S.td }, comp),
                  h('td', { style: { ...S.td, whiteSpace: 'nowrap' }, onClick: (e) => e.stopPropagation() },
                    !isPublished && d.status !== 'blocked' && h('button', {
                      style: { ...S.primary, padding: '4px 9px', fontSize: '12px', ...((cooldownLeft > 0 || upstreamBad) ? { opacity: 0.55, cursor: 'not-allowed' } : {}) },
                      onClick: () => publish(d), disabled: busy === 'publish' || cooldownLeft > 0 || upstreamBad,
                      title: upstreamBad ? `上游商品已${goodsStateInfo(d.upstream_state)[0]}，不能发布到闲鱼` : '',
                      'data-cv-publish': String(d.id),
                    }, busy === 'publish' ? '发布中…' : (cooldownLeft > 0 ? `冷却 ${cooldownLeft}s` : '发布')),
                    !isPublished && d.status !== 'blocked' && h('button', {
                      style: { ...S.small, marginLeft: '6px', borderColor: P.primaryBg, color: P.primaryBg, ...(upstreamBad ? { opacity: 0.55, cursor: 'not-allowed' } : {}) },
                      onClick: () => saveXianyuDraft(d), disabled: busy === 'xianyuDraft' || upstreamBad,
                      'data-cv-save-xianyu-draft': String(d.id),
                      title: upstreamBad ? `上游商品已${goodsStateInfo(d.upstream_state)[0]}，不能保存到闲鱼草稿箱` : '保存到闲鱼 App 商品草稿箱，不正式上架；不需要类目发布认证',
                    }, busy === 'xianyuDraft' ? '保存中…' : (d.xianyu_draft_id ? '更新闲鱼草稿' : '存闲鱼草稿箱')),
                    h('button', { style: { ...S.small, marginLeft: '6px' }, onClick: () => syncUpstreamForGids([String(d.gid)], 'draft'), disabled: busy === 'upstreamSync', 'data-cv-draft-sync': String(d.id), title: '从卡易信同步该商品详情/上游库存（不覆盖已编辑的闲鱼内容）' }, busy === 'upstreamSync' ? '同步中…' : '同步上游'),
                    !isPublished && h('button', { style: { ...S.small, marginLeft: '6px' }, onClick: () => openDraftEdit(d) }, '编辑'),
                    !isPublished && h('button', { style: { ...S.danger, marginLeft: '6px' }, onClick: () => dropDraft(d) }, '放弃'),
                    isPublished && h('button', { style: { ...S.small }, onClick: () => openPublishedDraft(d) }, '查看已上架'),
                    isPublished && h('button', { style: { ...S.small, marginLeft: '6px', color: PILL_COLORS[theme].err }, onClick: () => dropDraft(d) }, '移出草稿')))
              }))),
            !drafts.length && h('div', { style: { ...S.muted, padding: '20px', textAlign: 'center' } }, draftStatus === 'published' ? '没有已发布草稿记录。' : '没有待处理草稿。去「选品」页点击商品或勾选商品生成；已发布商品请到「已上架」查看。')),
          h(Pager, { res: draftsRes, onChange: gotoDrafts, P, S }),
        ))

      // ---------- 已上架视图 ----------
      const pageIds = bindings.map((b) => b.xianyu_item_id)
      const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selBindings.has(id))
      const togglePageBindings = () => {
        setSelBindings((prev) => {
          const next = new Set(prev)
          if (allPageSelected) pageIds.forEach((id) => next.delete(id))
          else pageIds.forEach((id) => next.add(id))
          return next
        })
      }
      const selectedBindings = bindings.filter((b) => selBindings.has(b.xianyu_item_id))
      const listingsView = h('div', null,
        h('div', { style: S.card },
          h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap' } },
            h('span', { style: { fontWeight: 600, flex: 1 } }, `已上架商品（闲鱼）· 共 ${bindingsRes.total || 0} 个`),
            h('span', { style: S.tiny }, `已勾选 ${selectedBindings.length} 个 · 可批量同步上游/上架/下架`),
            h('button', { style: S.primary, onClick: () => batchBindingStatus('online'), disabled: !selectedBindings.length || busy === 'batch:online' }, busy === 'batch:online' ? '批量上架中…' : `批量上架（${selectedBindings.length}）`),
            h('button', { style: S.btn, onClick: () => batchBindingStatus('offline'), disabled: !selectedBindings.length || busy === 'batch:offline' }, busy === 'batch:offline' ? '批量下架中…' : `批量下架（${selectedBindings.length}）`),
            h('button', { style: S.btn, onClick: () => syncUpstreamForGids(selectedBindings.map((b) => String(b.gid)), 'binding'), disabled: !selectedBindings.length || busy === 'upstreamSync', 'data-cv-binding-sync-batch': '1', title: '对已勾选绑定逐个拉取卡易信商品详情/上游库存，并重算成本利润' }, busy === 'upstreamSync' ? '同步中…' : `同步上游（${selectedBindings.length}）`),
            h('button', { style: S.btn, onClick: syncXianyuItems, disabled: busy === 'xianyuSync', 'data-cv-xianyu-sync': '1', title: '从闲鱼回写手机端修改的标题/描述/价格/图片与上下架状态' }, busy === 'xianyuSync' ? '同步闲鱼中…' : '同步闲鱼信息'),
            h('button', { style: S.btn, onClick: async () => {
              setBusy('batchEnable')
              try {
                for (const b of bindings) await rpc({ op: 'bindingUpdate', xianyuItemId: b.xianyu_item_id, patch: { enabled: b.enabled ? 0 : 1 } })
                await loadBindings(bindingsPg); say('已切换本页绑定的启停')
              } catch (e) { fail(e) } finally { setBusy('') }
            }, disabled: busy === 'batchEnable' || !bindings.length }, '切换本页启停')),
          h('div', { style: { ...S.muted, marginBottom: '8px', fontSize: '12px' } }, '上架=真实重新上架闲鱼（需上游仍在售）；下架=真实下架闲鱼；编辑=弹窗（与草稿编辑同字段，支持多图上传、保存草稿、同步闲鱼）。'),
          h('div', { style: S.wrap },
            h('table', { style: S.table },
              h('thead', null, h('tr', null,
                h('th', { style: S.th }, h('input', { type: 'checkbox', style: { accentColor: P.primaryBg }, checked: allPageSelected, onChange: togglePageBindings, title: '选择/取消本页' })),
                h('th', { style: S.th }, '闲鱼商品'), h('th', { style: S.th }, '站内分类'), h('th', { style: S.th }, '拿货价'),
                h('th', { style: S.th }, '售价'), h('th', { style: S.th }, '利润'), h('th', { style: S.th }, '销量'),
                h('th', { style: S.th }, '在售'), h('th', { style: S.th }, '操作'))),
              h('tbody', null, bindings.map((b) => h('tr', { key: b.xianyu_item_id, style: S.row },
                h('td', { style: S.td, onClick: (e) => e.stopPropagation() }, h('input', { type: 'checkbox', style: { accentColor: P.primaryBg }, checked: selBindings.has(b.xianyu_item_id), onChange: () => toggleSelBinding(b.xianyu_item_id) })),
                h('td', { style: { ...S.td, cursor: 'pointer' }, title: '点击打开编辑弹窗', onClick: () => openBindingEdit(b) },
                  h('div', null, b.title, b.edit_draft && h('span', { style: { ...pill(P, 'warn'), marginLeft: '6px', fontSize: '11px' } }, '有草稿待同步'),
                    b.upstream_state !== null && b.upstream_state !== undefined && Number(b.upstream_state) !== 1
                      ? h('span', { style: { ...pill(P, goodsStateInfo(b.upstream_state)[1]), marginLeft: '6px', fontSize: '11px' }, 'data-cv-upstream-alert': `binding-${b.xianyu_item_id}` }, `上游${goodsStateInfo(b.upstream_state)[0]}`)
                      : null),
                  h('div', { style: { ...S.tiny, fontSize: '11px' } }, `${b.xianyu_item_id} · Gid ${b.gid}${b.xianyu_category ? ` · ${b.xianyu_category}` : ''}`)),
                h('td', { style: S.td }, b.category || '—'),
                h('td', { style: S.td }, money(b.cost_price)),
                h('td', { style: S.td }, money(b.sale_price)),
                h('td', { style: { ...S.td, color: Number(b.profit) < 0 ? PILL_COLORS[theme].err : PILL_COLORS[theme].ok, fontWeight: 600 } }, money(b.profit)),
                h('td', { style: S.td }, String(b.sales_count || 0)),
                h('td', { style: S.td }, h('span', { style: pill(P, xyStatusOf(b)[1]), 'data-cv-xy-status': b.xianyu_item_id }, xyStatusOf(b)[0])),
                h('td', { style: { ...S.td, whiteSpace: 'nowrap' }, onClick: (e) => e.stopPropagation() },
                  h('button', { style: S.small, onClick: () => syncUpstreamForGids([String(b.gid)], 'binding'), disabled: busy === 'upstreamSync', 'data-cv-binding-sync': b.xianyu_item_id, title: '从卡易信同步该绑定商品的详情/上游库存并重算成本利润' }, busy === 'upstreamSync' ? '同步中…' : '同步上游'),
                  h('button', { style: { ...S.small, marginLeft: '6px' }, onClick: () => openBindingEdit(b) }, '编辑'),
                  b.on_sale
                    ? h('button', { style: { ...S.small, marginLeft: '6px' }, onClick: () => runBindingStatus('offline', b.xianyu_item_id), disabled: busy === `offline:${b.xianyu_item_id}` }, busy === `offline:${b.xianyu_item_id}` ? '下架中…' : '下架')
                    : b.xianyu_status === '审核中'
                      ? h('button', { style: { ...S.small, marginLeft: '6px', opacity: 0.55, cursor: 'not-allowed' }, disabled: true, title: '闲鱼审核中，不能重复上架' }, '审核中')
                      : h('button', { style: { ...S.primary, marginLeft: '6px', padding: '4px 9px', fontSize: '12px' }, onClick: () => runBindingStatus('online', b.xianyu_item_id), disabled: busy === `online:${b.xianyu_item_id}` }, busy === `online:${b.xianyu_item_id}` ? '上架中…' : '上架'),
                  h('button', { style: { ...S.small, marginLeft: '6px' }, onClick: () => unbind(b.xianyu_item_id) }, '解绑')))))),
            !bindings.length && h('div', { style: { ...S.muted, padding: '20px', textAlign: 'center' } }, '还没有已上架商品。'),
            h(Pager, { res: bindingsRes, onChange: gotoBindings, P, S }))))

      // ---------- 订单视图 ----------
      const ordersView = h('div', null,
        summary && h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: '12px', marginBottom: '12px' } },
          h('div', { style: S.card }, h('div', { style: { fontSize: '18px', fontWeight: 700 } }, String(summary.ordersSummary?.orders ?? 0)), h('div', { style: S.muted }, '订单数')),
          h('div', { style: S.card }, h('div', { style: { fontSize: '18px', fontWeight: 700 } }, money(summary.ordersSummary?.amount)), h('div', { style: S.muted }, '成交额')),
          h('div', { style: S.card }, h('div', { style: { fontSize: '18px', fontWeight: 700 } }, money(summary.ordersSummary?.profit)), h('div', { style: S.muted }, '利润'))),
        h('div', { style: S.card },
          h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '10px' } },
            h('span', { style: { fontWeight: 600, flex: 1 } }, `发货订单 · 共 ${ordersRes.total || 0} 条`),
            h('button', { style: S.primary, onClick: syncOrders, disabled: busy === 'orders', 'data-cv-orders-sync': '1' }, busy === 'orders' ? '拉取中…' : '拉取闲鱼待发货'),
            h('select', { ...selProps(P, S, { width: '140px' }), value: orderState, onChange: (e) => {
              const v = e.target.value
              setOrderState(v)
              const pg = { page: 1, pageSize: ordersPg.pageSize }
              setOrdersPg(pg); loadOrders(v, pg)
            } },
              opt('', '全部状态'), ...Object.keys(STATE_TEXT).map((k) => opt(k, STATE_TEXT[k])))),
          h('div', { style: S.wrap },
            h('table', { style: S.table },
              h('thead', null, h('tr', null,
                h('th', { style: S.th }, '闲鱼单号'), h('th', { style: S.th }, '买家'), h('th', { style: S.th }, '商品'),
                h('th', { style: S.th }, '金额'), h('th', { style: S.th }, '利润'), h('th', { style: S.th }, '状态'), h('th', { style: S.th }, '操作'))),
              h('tbody', null, orders.map((o) => h('tr', { key: o.order_no },
                h('td', { style: { ...S.td, fontSize: '12px' } }, o.order_no),
                h('td', { style: S.td }, o.buyer_nick || '—'),
                h('td', { style: { ...S.td, fontSize: '12px' } }, o.item_id),
                h('td', { style: S.td }, money(o.amount)),
                h('td', { style: { ...S.td, color: Number(o.profit) < 0 ? PILL_COLORS[theme].err : PILL_COLORS[theme].ok } }, money(o.profit)),
                h('td', { style: S.td }, h('span', { style: pill(P, STATE_PILL[o.state] || 'muted') }, STATE_TEXT[o.state] || o.state), o.state === 'waiting' && o.delayed_until && h('div', { style: S.tiny }, `预计 ${fmtTime(o.delayed_until)}`)),
                h('td', { style: { ...S.td, whiteSpace: 'nowrap' } },
                  h('button', { style: S.small, onClick: () => setOrderDetail(o), 'data-cv-order-detail': o.order_no }, '详情'),
                  ['failed', 'blocked'].includes(o.state) && h('button', { style: { ...S.small, marginLeft: '6px' }, onClick: () => retryOrder(o.order_no) }, '重试'),
                  h('button', { style: { ...S.small, marginLeft: '6px', color: PILL_COLORS[theme].err }, onClick: () => refundOrder(o.order_no) }, '退款')))))),
            !orders.length && h('div', { style: { ...S.muted, padding: '20px', textAlign: 'center' } }, '还没有订单。')),
          h(Pager, { res: ordersRes, onChange: gotoOrders, P, S })))

      // ---------- 价格视图 ----------
      const pricesView = h('div', null,
        h('div', { style: S.card },
          h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '8px', flexWrap: 'wrap' } },
            h('span', { style: { fontWeight: 600, flex: 1 } }, '定价策略与改价'),
            h('button', { style: S.btn, onClick: syncAdjust, disabled: busy === 'adjust' || busy === 'adjustFull' }, busy === 'adjust' ? '拉取中…' : '拉取上游调价'),
            h('button', { style: S.btn, onClick: () => syncAdjust(true), disabled: busy === 'adjust' || busy === 'adjustFull', title: '拉取调价页全部分页（约 90+ 页）' }, busy === 'adjustFull' ? '全量拉取中…' : '拉取全部调价'),
            h('button', { style: S.btn, onClick: syncPrices, disabled: busy === 'sync' }, busy === 'sync' ? '同步中…' : '同步站内价格'),
            h('button', { style: S.btn, onClick: doPricePreview }, '生成改价预览'),
            h('button', { style: S.primary, onClick: doPriceApply, disabled: !preview.some((p) => p.action === 'apply') || busy === 'price' }, '应用触发的改价')),
          h('div', { style: { ...S.info } },
            h('div', null, `当前策略：加价 ${policy.markupRate ?? 20}% + 固定 ${money(policy.markupFixed || 0)}；最低利润 ${money(policy.minProfit || 0)}；最低毛利率 ${policy.minMarginPct || 0}%；拿货价变动阈值 ${policy.costChangeMinPct ?? 1}%；售价最小价差 ${money(policy.autoPriceMinDiff || 0)}。`),
            h('div', { style: S.muted },
              `不是上游每次调价都会改闲鱼价：拿货价变动幅度达到阈值、且建议售价与当前售价差额达到最小价差才「触发」；建议售价 = max(拿货价×加价规则, 成本+最低利润, 成本×(1+最低毛利率))。`),
            h('div', { style: S.tiny, marginTop: '4px' },
              `自动改价：${policy.autoPriceSync ? '开（只改触发的）' : '关'} · 上游调价定时拉取：${Number(policy.adjustSyncSeconds) > 0 ? `${policy.adjustSyncSeconds} 秒` : '关'} · 绑定详情定时同步：${Number(policy.syncSeconds) > 0 ? `${policy.syncSeconds} 秒` : '关'}`)),
          preview.length ? h('div', { style: S.wrap }, h('table', { style: S.table },
            h('thead', null, h('tr', null,
              h('th', { style: S.th }, '商品'), h('th', { style: S.th }, '拿货价（上次→新）'), h('th', { style: S.th }, '售价（当前→建议）'),
              h('th', { style: S.th }, '利润变化'), h('th', { style: S.th }, '策略判定'))),
            h('tbody', null, preview.map((p) => h('tr', { key: p.itemId },
              h('td', { style: S.td }, h('div', null, p.name), h('div', { style: S.tiny }, p.itemId)),
              h('td', { style: S.td }, `${money(p.oldCost)} → ${money(p.newCost)}`, h('div', { style: S.tiny }, `${p.deltaPct >= 0 ? '+' : ''}${p.deltaPct ?? 0}%`)),
              h('td', { style: S.td }, `${money(p.oldSale)} → ${money(p.newSale)}`, h('div', { style: S.tiny }, `差额 ${p.saleDiff >= 0 ? '+' : ''}${money(p.saleDiff)}`)),
              h('td', { style: S.td }, `${money(p.oldProfit)} → ${money(p.newProfit)}`),
              h('td', { style: S.td }, h('span', { style: pill(P, p.action === 'apply' ? 'ok' : 'muted') }, p.action === 'apply' ? '触发' : '跳过'), h('div', { style: { ...S.tiny, marginTop: '3px' } }, p.reason || '')))))))
            : h('div', { style: { ...S.muted, padding: '14px', textAlign: 'center' } }, '点「生成改价预览」查看按策略判定的建议售价与跳过原因（只针对启用且在售的绑定）')),
        h('div', { style: S.card },
          h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '4px', flexWrap: 'wrap' } },
            h('span', { style: { fontWeight: 600, flex: 1 } }, `上游调价记录（卡易信调价页 /inside/getAdjustPrice）· 共 ${adjustRes.total || 0} 条`),
            h('span', { style: S.tiny }, adjustRes.lastSyncAt ? `上次拉取 ${fmtTime(adjustRes.lastSyncAt)}` : '尚未拉取')),
          h('div', { style: { ...S.muted, marginBottom: '8px' } }, '卡易信站内「调价信息」页（/inside/adjustPrice）背后的接口，保存上游每次调价（调价前→调价后），并对比本地拿货价与闲鱼绑定给出策略判定。接口每页 20 条。'),
          h('div', { style: S.wrap }, h('table', { style: S.table },
            h('thead', null, h('tr', null,
              h('th', { style: S.th }, '调价时间'), h('th', { style: S.th }, '商品'), h('th', { style: S.th }, '调价前 → 调价后'),
              h('th', { style: S.th }, '本地拿货价'), h('th', { style: S.th }, '绑定与判定'))),
            h('tbody', null, adjustRows.map((r) => {
              const pct = Number(r.old_price) > 0 ? round2((Number(r.new_price) - Number(r.old_price)) / Number(r.old_price) * 100) : null
              return h('tr', { key: r.id },
                h('td', { style: { ...S.td, fontSize: '12px', whiteSpace: 'nowrap' } }, fmtTime(r.changed_at)),
                h('td', { style: S.td }, h('div', null, r.local_name || r.name || `Gid ${r.gid}`), h('div', { style: S.tiny }, `Gid ${r.gid}${r.local_name && r.name && r.local_name !== r.name ? ` · 上游名 ${r.name}` : ''}`)),
                h('td', { style: S.td }, `${money(r.old_price)} → ${money(r.new_price)}`, pct != null ? h('div', { style: { ...S.tiny, color: pct > 0 ? PILL_COLORS[theme].err : PILL_COLORS[theme].ok } }, `${pct >= 0 ? '+' : ''}${pct}%`) : null),
                h('td', { style: S.td }, r.local_cost != null ? money(r.local_cost) : '—'),
                h('td', { style: S.td }, r.bound
                  ? h('div', null,
                    h('div', { style: { fontSize: '12px' } }, `闲鱼 ${r.bound.itemId} · 售价 ${money(r.bound.salePrice)}`),
                    r.eval ? h('div', { style: { marginTop: '3px' } }, h('span', { style: pill(P, r.eval.action === 'apply' ? 'ok' : 'muted') }, r.eval.action === 'apply' ? `触发 · 建议 ${money(r.eval.newSale)}` : '跳过'), h('span', { style: { ...S.tiny, marginLeft: '6px' } }, r.eval.reason || '')) : null)
                  : h('span', { style: S.tiny }, '未绑定')))
            })))),
          !adjustRows.length && h('div', { style: { ...S.muted, padding: '18px', textAlign: 'center' } }, '暂无上游调价记录，点上方「拉取上游调价」从卡易信调价页拉取最新记录'),
          h(Pager, { res: adjustRes, onChange: gotoAdjust, P, S })),
        h('div', { style: S.card },
          h('div', { style: { fontWeight: 600, marginBottom: '4px' } }, `上游价格变动记录（同步 / 通知 / 调价拉取发现）· 共 ${priceRes.total || 0} 条`),
          h('div', { style: { ...S.muted, marginBottom: '8px' } }, '本地库记录的拿货价/状态变化（同步、商品变更通知、调价拉取写入），查询只读本地。'),
          h('div', { style: S.wrap }, h('table', { style: S.table },
            h('thead', null, h('tr', null,
              h('th', { style: S.th }, '时间'), h('th', { style: S.th }, '商品'), h('th', { style: S.th }, '旧拿货价'),
              h('th', { style: S.th }, '新拿货价'), h('th', { style: S.th }, '状态变化'), h('th', { style: S.th }, '来源'))),
            h('tbody', null, priceChanges.map((x) => h('tr', { key: x.id },
              h('td', { style: { ...S.td, fontSize: '12px', whiteSpace: 'nowrap' } }, fmtTime(x.changed_at)),
              h('td', { style: S.td }, h('div', null, x.name || `Gid ${x.gid}`), h('div', { style: S.tiny }, `Gid ${x.gid}`)),
              h('td', { style: S.td }, money(x.old_cost)), h('td', { style: S.td }, money(x.new_cost)),
              h('td', { style: S.td }, `${Number(x.old_state) === 1 ? '在售' : '下架'} → ${Number(x.new_state) === 1 ? '在售' : '下架'}`),
              h('td', { style: S.td }, x.source))))),
            !priceChanges.length && h('div', { style: { ...S.muted, padding: '18px', textAlign: 'center' } }, '暂无价格变动记录')),
          h(Pager, { res: priceRes, onChange: gotoPriceLog, P, S })),
        h('div', { style: S.card },
          h('div', { style: { fontWeight: 600, marginBottom: '8px' } }, `闲鱼改价历史 · 共 ${historyRes.total || 0} 条`),
          h('div', { style: S.wrap }, h('table', { style: S.table },
            h('thead', null, h('tr', null,
              h('th', { style: S.th }, '时间'), h('th', { style: S.th }, '闲鱼商品'), h('th', { style: S.th }, '拿货价'),
              h('th', { style: S.th }, '售价'), h('th', { style: S.th }, '利润'), h('th', { style: S.th }, '原因'))),
            h('tbody', null, history.map((x) => h('tr', { key: x.id },
              h('td', { style: { ...S.td, fontSize: '12px', whiteSpace: 'nowrap' } }, fmtTime(x.created_at)),
              h('td', { style: S.td }, h('div', null, x.item_id), h('div', { style: S.tiny }, `Gid ${x.gid}`)),
              h('td', { style: S.td }, `${money(x.old_cost)} → ${money(x.new_cost)}`),
              h('td', { style: S.td }, `${money(x.old_sale)} → ${money(x.new_sale)}`),
              h('td', { style: S.td }, `${money(x.old_profit)} → ${money(x.new_profit)}`),
              h('td', { style: S.td }, x.reason))))),
            !history.length && h('div', { style: { ...S.muted, padding: '18px', textAlign: 'center' } }, '暂无改价历史')),
          h(Pager, { res: historyRes, onChange: gotoHistory, P, S })))

      // ---------- 设置视图 ----------
      const numField = (label, key, extra = {}) => h('div', null,
        h('label', { style: S.label }, label),
        h('input', { style: S.input, type: 'number', step: extra.step || 'any', value: settings?.[key] ?? '', onChange: (e) => setS(key, e.target.value) }))
      const textField = (label, key, extra = {}) => h('div', null,
        h('label', { style: S.label }, label),
        h('input', { style: S.input, value: settings?.[key] ?? '', onChange: (e) => setS(key, e.target.value), ...extra }))
      const checkField = (label, key, hint) => h('label', { style: { display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '13px', marginBottom: '8px', cursor: 'pointer' } },
        h('input', { type: 'checkbox', style: { accentColor: P.primaryBg, marginTop: '3px' }, checked: !!settings?.[key], onChange: (e) => setS(key, e.target.checked) }),
        h('span', null, label, hint ? h('div', { style: S.tiny }, hint) : null))
      const trial = settings ? pricingExplain(Number(trialCost) || 0, settings) : null
      const merchantConfigured = !!(String(settings?.appId || '').trim() && String(settings?.appSecret || '').trim())
      const merchantCredentialIssue = !!merchantError && /未注册|未开通|不存在|无效|invalid|商户|merchant|appId|appSecret|密钥|签名/i.test(merchantError)
      const showMerchantGuide = !merchantConfigured || merchantCredentialIssue
      const lastStatusRes = (() => { try { return status?.lastStatusResult ? JSON.parse(status.lastStatusResult) : null } catch { return null } })()
      const settingsView = settings ? h('div', null,
        h('div', { style: S.card },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px', flexWrap: 'wrap' } },
            h('span', { style: { fontWeight: 600, flex: 1 } }, '商户与连接'),
            h('button', { style: S.btn, onClick: refreshAccount, disabled: busy === 'account' }, busy === 'account' ? '测试中…' : '测试连接（访问远程）')),
          showMerchantGuide && h('div', {
            'data-cv-merchant-guide': '1',
            style: { ...S.info, borderColor: PILL_COLORS[theme].warn + '66', marginBottom: '10px' },
          },
            h('div', { style: { fontWeight: 600, marginBottom: '4px' } }, merchantConfigured ? '卡券商城连接失败，可能未注册或配置有误' : '还没有注册卡券商城？'),
            h('div', { style: { ...S.muted, marginBottom: '8px' } },
              '卡券管理需要先有卡券商城（卡易信）商户账号。建议先去官网注册，拿到商户 ID（appId）和商户密钥（appSecret）后，再回到这里填写并点「测试连接」。'),
            merchantError && h('div', { style: { ...S.err, marginBottom: '8px', wordBreak: 'break-all' } }, `最近一次连接错误：${merchantError}`),
            h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' } },
              h('a', {
                href: CARDSHOP_SITE_URL, target: '_blank', rel: 'noopener noreferrer',
                'data-cv-open-cardshop': '1',
                style: { ...S.primary, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', boxSizing: 'border-box' },
              }, '去卡券商城注册'),
              h('button', {
                style: S.btn,
                onClick: () => {
                  try {
                    const el = document.querySelector('[data-cv-app-id]')
                    if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.focus() }
                  } catch { /* 忽略 */ }
                },
              }, '已注册，填写配置'),
              h('span', { style: S.tiny }, CARDSHOP_SITE_URL))),
          h('div', { style: { ...S.grid3, marginBottom: '10px' } },
            textField('商户 ID（appId）', 'appId', { 'data-cv-app-id': '1' }),
            h('div', null, h('label', { style: S.label }, '密钥（appSecret，留空不修改）'), h('input', { style: S.input, type: 'password', placeholder: settings.appSecret ? '已保存（如需修改请输入新密钥）' : '未设置', value: secretInput, onChange: (e) => setSecretInput(e.target.value) })),
            textField('API 域名', 'apiBase')),
          h('div', { style: { ...S.muted, marginBottom: '10px' } },
            `本地缓存：余额 ${status?.balance != null ? `${status.balance} 元（${fmtTime(status.balanceAt)}）` : '未缓存'} · 闲鱼 ${status?.account?.unb || '未缓存'} · 上次全量同步 ${fmtTime(status?.lastGoodsSyncAt) || '无'} · 上游调价拉取 ${fmtTime(status?.lastAdjustSyncAt) || '无'}`)),
        h('div', { style: S.card },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px', flexWrap: 'wrap' } },
            h('span', { style: { fontWeight: 600, flex: 1 } }, '定价策略（分段模板 + 按区间/成本利润自动判定是否改价）'),
            h('button', { style: S.btn, onClick: applyRecommended }, '填入推荐值')),
          h('div', { style: { ...S.grid3, marginBottom: '10px' } },
            h('div', null,
              h('label', { style: S.label }, '加价方式'),
              h('select', { ...selProps(P, S), value: settings.markupMode === 'flat' ? 'flat' : 'tiered', onChange: (e) => setS('markupMode', e.target.value) },
                h('option', { value: 'tiered', style: optStyle(P) }, '按成本分段模板（推荐）'),
                h('option', { value: 'flat', style: optStyle(P) }, '统一加价率'))),
            numField('固定加价（元）', 'markupFixed'),
            settings.markupMode === 'flat' ? numField('统一加价率（%）', 'markupRate') : h('div', null, h('div', { style: S.label }, '当前模式'), h('div', { style: { ...S.muted, paddingTop: '6px' } }, '分段模板生效（ID 472–477）'))),
          settings.markupMode !== 'flat' && h('div', { style: { ...S.wrap, marginBottom: '12px' } }, h('table', { style: S.table },
            h('thead', null, h('tr', null,
              h('th', { style: S.th }, '模板 ID'), h('th', { style: S.th }, '模板名'), h('th', { style: S.th }, '费率 %'),
              h('th', { style: S.th }, '成本下限 ¥'), h('th', { style: S.th }, '成本上限 ¥（空=无上限）'), h('th', { style: S.th }, '区间（左闭右开）'))),
            h('tbody', null, (normalizeMarkupTiers(settings.markupTiers && settings.markupTiers.length ? settings.markupTiers : DEFAULT_MARKUP_TIERS)).map((t, i) => h('tr', { key: `${t.templateId}-${i}` },
              h('td', { style: S.td }, h('input', { style: { ...S.input, width: '78px' }, type: 'number', value: t.templateId, onChange: (e) => updateTier(i, { templateId: Number(e.target.value) || 0 }) })),
              h('td', { style: S.td }, h('input', { style: { ...S.input, width: '140px' }, value: t.name, onChange: (e) => updateTier(i, { name: e.target.value }) })),
              h('td', { style: S.td }, h('input', { style: { ...S.input, width: '78px' }, type: 'number', step: 'any', value: t.rate, onChange: (e) => updateTier(i, { rate: Number(e.target.value) || 0 }) })),
              h('td', { style: S.td }, h('input', { style: { ...S.input, width: '90px' }, type: 'number', step: 'any', value: t.minCost, onChange: (e) => updateTier(i, { minCost: Number(e.target.value) || 0 }) })),
              h('td', { style: S.td }, h('input', { style: { ...S.input, width: '110px' }, type: 'number', step: 'any', placeholder: '无上限', value: t.maxCost === null ? '' : t.maxCost, onChange: (e) => updateTier(i, { maxCost: e.target.value === '' ? null : Number(e.target.value) }) })),
              h('td', { style: { ...S.td, fontSize: '12px', whiteSpace: 'nowrap' } }, `[${t.minCost}, ${t.maxCost === null ? '∞' : t.maxCost})`)))))),
          settings.markupMode !== 'flat' && h('div', { style: { ...S.info, display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' } },
            h('span', { style: { fontWeight: 600 } }, '试算拿货价'),
            h('input', { style: { ...S.input, width: '110px' }, type: 'number', step: 'any', value: trialCost, onChange: (e) => setTrialCost(e.target.value), 'data-cv-trial-cost': '1' }),
            trial && h('span', null,
              trial.mode === 'tiered' ? `命中「${trial.tier.name}」(${trial.tier.templateId}) 费率 ${trial.rate}%` : `统一加价率 ${trial.rate}%`,
              ` → 公式价 ${money(trial.formulaPrice)}，保底价 ${money(trial.floorPrice)}，建议售价 `,
              h('b', null, money(trial.suggestedPrice)), `，单件利润 ${money(trial.suggestedPrice - trial.cost)}`)),
          h('div', { style: { ...S.grid4, marginBottom: '10px' } },
            numField('最低单件利润（元）', 'minProfit'),
            numField('最低毛利率（%）', 'minMarginPct'),
            numField('拿货价变动阈值（%）', 'costChangeMinPct'),
            numField('售价最小价差（元）', 'autoPriceMinDiff')),
          h('div', { style: { ...S.grid2 || S.grid, marginBottom: '10px' } },
            numField('上游调价拉取间隔（秒，0=关，≥60）', 'adjustSyncSeconds'),
            numField('绑定详情同步间隔（秒，0=关，≥60）', 'syncSeconds')),
          checkField('自动改价（只改策略判定为「触发」的绑定）', 'autoPriceSync', '推荐先保持关闭：定时同步/拉取上游调价/收到通知时只判定不自动改；确认「改价预览」无误后再打开。'),
          h('div', { style: { ...S.muted, fontSize: '12px' } },
            `推荐值：拿货价变动 ≥ ${RECOMMENDED_POLICY.costChangeMinPct}% 且 售价差额 ≥ ¥${RECOMMENDED_POLICY.autoPriceMinDiff} 才改价；最低利润 ¥${RECOMMENDED_POLICY.minProfit}、最低毛利率 ${RECOMMENDED_POLICY.minMarginPct}% 兜底（低于最低档费率 5%，不会覆盖分段模板）；上游调价 ${RECOMMENDED_POLICY.adjustSyncSeconds}s 拉一次；状态检测 ${RECOMMENDED_POLICY.statusCheckSeconds}s 一次。`),
          settings.markupMode === 'flat' && h('div', { style: { ...S.muted, fontSize: '12px' } }, `建议售价 = max(拿货价 × (1+${settings.markupRate ?? 0}%) + 固定加价, 拿货价 + 最低利润, 拿货价 × (1+最低毛利率%))。`),
          settings.markupMode !== 'flat' && h('div', { style: { ...S.muted, fontSize: '12px' } }, '建议售价 = max(拿货价 × (1+命中分段费率%) + 固定加价, 拿货价 + 最低利润, 拿货价 × (1+最低毛利率%))。区间左闭右开：成本恰好为 1/5/20/50/100 时落入下一段。')),
        h('div', { style: S.card },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px', flexWrap: 'wrap' } },
            h('span', { style: { fontWeight: 600, flex: 1 } }, '商品状态一致性（上游下架/暂停/禁售 → 闲鱼自动下架或通知）'),
            h('span', { style: S.tiny }, status?.lastStatusCheckAt ? `上次检测 ${fmtTime(status.lastStatusCheckAt)}` : '尚未检测')),
          h('div', { style: { ...S.grid3, marginBottom: '8px' } },
            numField('状态检测间隔（秒，0=关，≥60）', 'statusCheckSeconds'),
            numField('闲鱼信息回写本地间隔（秒，0=关，默认 180；手机改描述/下架几分钟内同步）', 'xianyuSyncSeconds'),
            h('div', { style: { ...S.muted, paddingTop: '22px', fontSize: '12px' } }, lastStatusRes ? `上次结果：检查 ${lastStatusRes.checked}，问题 ${lastStatusRes.issues}，自动下架 ${lastStatusRes.offlined}，通知 ${lastStatusRes.notified}，失败 ${lastStatusRes.errors}` : '定时检测只读本地绑定，逐个拉取上游详情对比；上游详情失败不会误下架。'),
            h('div', { style: { ...S.muted, paddingTop: '22px', fontSize: '12px' } }, '同一商品同一异常状态只通知一次；上游恢复在售但闲鱼仍下架时提醒一次手动上架（不自动上架）。')),
          checkField('上游异常时自动下架闲鱼商品（推荐开启）', 'autoOffline', '关闭时只在通知中心/事件日志告警，由人工手动下架；开启后会真实调用闲鱼下架，失败会写告警事件。'),
          checkField('状态异常时弹桌面系统通知（浏览器 Notification）', 'notifyDesktop', '面板铃铛未读与通知中心始终记录；开启且浏览器授权后会额外弹系统通知。'),
          h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '8px' } },
            h('button', { style: S.btn, onClick: () => runStatusCheck(false), disabled: !!statusCheckBusy }, statusCheckBusy === 'preview' ? '预览中…' : '预览状态检测（访问远程，只算不写）'),
            h('button', { style: S.primary, onClick: () => { if (window.confirm(`执行状态一致性检测并按策略处理（自动下架=${settings.autoOffline ? '开' : '关'}）？会访问远程并可能下架闲鱼商品。`)) runStatusCheck(true) }, disabled: !!statusCheckBusy }, statusCheckBusy === 'run' ? '执行中…' : '执行状态检测（可能真实下架）'),
            h('span', { style: S.tiny }, '定时任务每 statusCheckSeconds 自动执行一次（confirm=true）；上游商品变更通知触发时也会立刻检测。')),
          statusPreview && h('div', null,
            h('div', { style: { ...S.tiny, marginBottom: '6px' } }, `${statusPreview.confirm ? '已执行' : '预览'} · 检查 ${statusPreview.total} 个绑定（${statusPreview.checkedGids} 个 Gid）· 自动下架 ${(statusPreview.offlined || []).length} · 通知 ${(statusPreview.notified || []).length} · 失败 ${(statusPreview.errors || []).length}`),
            (statusPreview.items || []).length > 0 && h('div', { style: S.wrap }, h('table', { style: S.table },
              h('thead', null, h('tr', null, h('th', { style: S.th }, '商品/闲鱼'), h('th', { style: S.th }, '上游状态'), h('th', { style: S.th }, '策略'), h('th', { style: S.th }, '执行结果'), h('th', { style: S.th }, '说明'))),
              h('tbody', null, statusPreview.items.map((x, i) => h('tr', { key: `${x.itemId}-${i}` },
                h('td', { style: S.td }, h('div', null, x.title || x.goodsName || '—'), h('div', { style: S.tiny }, `${x.itemId} · Gid ${x.gid}`)),
                h('td', { style: S.td }, h('span', { style: pill(P, x.state === 1 ? 'ok' : 'err') }, x.stateText || (x.state === 1 ? '在售' : `状态${x.state}`)), x.changed ? h('div', { style: S.tiny }, `本地 ${x.prevState} → ${x.state}`) : null),
                h('td', { style: S.td }, x.action === 'offline' ? '自动下架' : x.action === 'offline_failed' ? '自动下架失败' : x.action === 'notify' ? '仅通知（待手动下架）' : x.action === 'restored' ? '提醒可重新上架' : '无操作'),
                h('td', { style: S.td, fontSize: '12px' }, x.executed ? '已下架 ✓' : x.notified ? '已写通知 ✓' : x.notifyPlanned ? '将写通知' : x.error ? `失败：${x.error}` : x.action === 'restored' ? (x.notified ? '已提醒' : '已提醒过（去重）') : '—'),
                h('td', { style: { ...S.td, fontSize: '12px' } }, x.action === 'none' ? '闲鱼绑定未启用或已下架' : '')))))),
            (statusPreview.errors || []).length > 0 && h('div', { style: S.err }, ...statusPreview.errors.map((e, i) => h('div', { key: i }, `Gid ${e.gid}：${e.error}`))),
            !(statusPreview.items || []).length && !(statusPreview.errors || []).length && h('div', { style: { ...S.muted, fontSize: '13px' } }, '所有绑定商品上游均在售且状态一致，无需处理。'))),
        h('div', { style: S.card },
          h('div', { style: { fontWeight: 600, marginBottom: '10px' } }, '发货与轮询'),
          h('div', { style: { ...S.grid3, marginBottom: '6px' } },
            numField('订单轮询间隔（秒）', 'pollSeconds'),
            numField('每轮最多处理订单数', 'maxOrdersPerTick'),
            numField('下单后延迟发货（分钟，0=立即）', 'deliveryDelayMinutes')),
          h('div', { style: { ...S.muted, fontSize: '12px', marginBottom: '10px' } },
            '延迟发货按闲鱼真实下单时间计算，最多 10080 分钟（7 天）；等待期间订单状态为「等待发货」，不会提前采购卡密，到点后下一轮轮询自动发货。'),
          h('div', null, h('label', { style: S.label }, '发货模板'), h('input', { style: S.input, value: settings.template || '', onChange: (e) => setS('template', e.target.value) })),
          h('div', { style: { marginTop: '10px', paddingTop: '10px', borderTop: `1px solid ${P.cardBorder}` } },
            checkField('收到订单后通过闲鱼 IM 通知买家', 'orderNotifyEnabled', '开启后，绑定且启用的订单一进入发货流程就给买家发一条通知（延迟发货时也会先通知）；每个订单只发一次。'),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' } },
              h('label', { style: { ...S.label, flex: 1, margin: 0 } }, '订单已收到通知模板'),
              h('button', { style: S.small, onClick: () => setS('orderNotifyTemplate', DEFAULT_ORDER_NOTIFY_TEMPLATE) }, '恢复默认文案')),
            h('textarea', {
              'data-cv-order-notify-template': '1',
              style: { ...S.input, minHeight: '62px', fontFamily: 'inherit', resize: 'vertical' },
              value: settings.orderNotifyTemplate ?? DEFAULT_ORDER_NOTIFY_TEMPLATE,
              onChange: (e) => setS('orderNotifyTemplate', e.target.value),
            }),
            h('div', { style: { ...S.tiny, marginTop: '4px' } },
              '占位符：{order_no} 订单号 · {goods_name} 商品名称 · {buyer} 买家昵称 · {quantity} 数量 · {amount} 金额 · {delay_minutes} 延迟分钟数 · {delay_text} 延迟文案（如“立即”/“在 5 分钟内”）'))),
        h('div', { style: S.card },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px', flexWrap: 'wrap' } },
            h('span', { style: { fontWeight: 600, flex: 1 } }, '闲鱼社区规范库（保存在本地数据库）'),
            h('button', { style: S.btn, onClick: loadCompliance }, '刷新'),
            h('button', { style: S.primary, onClick: syncCompliance, disabled: busy === 'complianceSync' }, busy === 'complianceSync' ? '拉取中…' : '拉取闲鱼最新规范（访问远程）')),
          h('div', { style: { ...S.muted, marginBottom: '8px' } },
            `规则 ${complianceData.meta?.ruleCount ?? 0} 条 · 文档 ${complianceData.meta?.docCount ?? 0} 份 · 最近同步 ${fmtTime(complianceData.meta?.lastSyncAt) || '从未'}`),
          h('div', { style: { ...S.muted, marginBottom: '8px', fontSize: '12px' } }, '规则在发布、保存草稿、绑定前做硬性拦截；AI 写标题/正文时通过「AI 文案提示词」把这些规范注入提示词，生成后再做二次校验。'),
          (complianceData.docs || []).length ? h('div', { style: S.wrap, marginBottom: '10px' }, h('table', { style: S.table },
            h('thead', null, h('tr', null, h('th', { style: S.th }, '规范文档'), h('th', { style: S.th }, '版本'), h('th', { style: S.th }, '同步状态'), h('th', { style: S.th }, '同步时间'))),
            h('tbody', null, (complianceData.docs || []).map((d) => h('tr', { key: d.key },
              h('td', { style: S.td }, h('div', null, d.title), h('div', { style: S.tiny }, d.url)),
              h('td', { style: S.td, fontSize: '12px' }, d.version || '—'),
              h('td', { style: S.td }, d.ok ? h('span', { style: pill(P, 'ok') }, `成功 · ${d.content_length || 0} 字`) : h('span', { style: pill(P, 'err'), title: d.error }, '失败')),
              h('td', { style: { ...S.td, fontSize: '12px' } }, fmtTime(d.fetched_at)))))))
            : h('div', { style: { ...S.muted, marginBottom: '10px' } }, '尚未拉取规范文档，点右上角「拉取闲鱼最新规范」。'),
          h('div', { style: { marginBottom: '10px' } },
            h('label', { style: S.label }, '额外规范来源（可选，每行一个：标题|URL 或 URL）'),
            h('textarea', { style: { ...S.input, minHeight: '48px', fontFamily: 'inherit' }, value: settings.complianceExtraUrls || '', onChange: (e) => setS('complianceExtraUrls', e.target.value), placeholder: '闲鱼社区信息发布规范|https://...' })),
          h('div', { style: { ...S.wrap, maxHeight: '340px', overflowY: 'auto' } }, h('table', { style: S.table },
            h('thead', null, h('tr', null, h('th', { style: S.th }, '级别'), h('th', { style: S.th }, '分类'), h('th', { style: S.th }, '规则'), h('th', { style: S.th }, '关键词'), h('th', { style: S.th }, '出处'))),
            h('tbody', null, (complianceData.rules || []).map((r) => h('tr', { key: r.code },
              h('td', { style: S.td }, h('span', { style: pill(P, r.level === 'warn' ? 'warn' : 'err') }, r.level === 'warn' ? '提醒' : '禁止')),
              h('td', { style: { ...S.td, whiteSpace: 'nowrap' } }, r.category),
              h('td', { style: S.td }, h('div', null, r.title), h('div', { style: S.tiny }, r.content)),
              h('td', { style: { ...S.td, fontSize: '12px', maxWidth: '220px' } }, (r.keywords || []).join('、') || '—'),
              h('td', { style: { ...S.td, fontSize: '11px', color: P.muted } }, r.source))))))),
        h('div', { style: S.card, 'data-cv-data-sync': '1' },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px', flexWrap: 'wrap' } },
            h('span', { style: { fontWeight: 600, flex: 1 } }, '数据同步（导出 / 导入到其他设备）'),
            h('span', { style: S.tiny }, '与闲鱼猎手同样的 JSON 迁移方式')),
          h('div', { style: { ...S.muted, marginBottom: '8px', fontSize: '12px' } },
            '导出包含草稿、已上架绑定、订单、改价历史、上游调价、规范规则、销售统计、事件日志、加价模板与设置（不含商户密钥 appSecret、机器专属缓存和上游商品快照）。把 JSON 文件带到另一台设备的「设置 → 数据同步」，选文件预览后按「合并」或「整体替换」导入。'),
          h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '8px' } },
            h('button', { style: S.primary, onClick: exportDataTo, 'data-cv-data-export': '1' }, '导出同步数据（下载 JSON）'),
            dataDeliver && h('button', { style: S.btn, onClick: copyDataExport }, '复制 JSON'),
            h('span', { style: S.tiny }, '导入：'),
            h('label', { style: { ...S.btn, display: 'inline-block' } },
              '选择同步文件',
              h('input', {
                type: 'file', accept: '.json,application/json', style: { display: 'none' }, 'data-cv-data-file': '1',
                onChange: (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; pickDataFile(f) },
              })),
          ),
          dataDeliver && h('div', { style: { ...S.muted, fontSize: '12px', marginBottom: '6px' } },
            `已导出 ${dataDeliver.count} 行，文件名 ${dataDeliver.name}；文件已下载，也可点「复制 JSON」粘贴到另一台设备。`),
          dataImportPreview && dataImportPreview.preview?.ok && h('div', { style: { ...S.info, marginBottom: '8px' } },
            h('div', { style: { fontWeight: 600, marginBottom: '4px' } }, `同步文件预览 · ${dataImportPreview.fileName || ''}`),
            h('div', { style: { ...S.muted, fontSize: '12px', marginBottom: '6px' } },
              `共 ${dataImportPreview.preview.totalRows} 行；导入前请选择方式：合并=按主键覆盖现有行并保留本机独有数据；整体替换=先清空现有业务表再写入（会先自动备份当前库）。`),
            h('div', { style: S.wrap, maxHeight: '220px', overflowY: 'auto', marginBottom: '8px' }, h('table', { style: S.table },
              h('thead', null, h('tr', null, h('th', { style: S.th }, '数据表'), h('th', { style: S.th }, '文件行数'), h('th', { style: S.th }, '本机现有'), h('th', { style: S.th }, '可匹配'))),
              h('tbody', null, (dataImportPreview.preview.tables || []).filter((t) => t.rows > 0).map((t) => h('tr', { key: t.table },
                h('td', { style: S.td }, t.label || t.table),
                h('td', { style: S.td }, String(t.rows)),
                h('td', { style: S.td }, String(t.existing)),
                h('td', { style: S.td }, String(t.matches))))))),
            h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
              h('button', { style: S.primary, onClick: () => doImportData('merge'), disabled: !!dataImportBusy, 'data-cv-data-import-merge': '1' }, dataImportBusy === 'merge' ? '导入中…' : '按合并方式导入'),
              h('button', { style: S.btn, onClick: () => doImportData('replace'), disabled: !!dataImportBusy, 'data-cv-data-import-replace': '1' }, dataImportBusy === 'replace' ? '导入中…' : '按「整体替换」导入（先备份，仅用于全新设备）'),
              h('button', { style: S.btn, onClick: () => setDataImportPreview(null) }, '取消'))),
          dataImportPreview && !dataImportPreview.preview?.ok && h('div', { style: S.err },
            `同步文件校验失败：${dataImportPreview.preview?.error || '未知错误'}`)),
        h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '14px' } },
          h('button', { style: S.primary, onClick: saveSettings }, '保存设置'),
          h('span', { style: S.muted }, '保存后即时生效（无需重启）')),
        h('div', { style: S.card },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' } },
            h('span', { style: { fontWeight: 600, flex: 1 } }, `事件日志 · 共 ${eventsRes.total || 0} 条`),
            h('button', { style: S.btn, onClick: markAllEventsRead, disabled: !unreadEvents }, `本页标记已读（${unreadEvents}）`)),
          h('div', { style: S.wrap }, h('table', { style: S.table },
            h('thead', null, h('tr', null, h('th', { style: S.th }, '时间'), h('th', { style: S.th }, '类型'), h('th', { style: S.th }, '内容'))),
            h('tbody', null, events.map((e) => h('tr', { key: e.id },
              h('td', { style: { ...S.td, fontSize: '12px', whiteSpace: 'nowrap' } }, fmtTime(e.created_at)),
              h('td', { style: S.td }, e.kind),
              h('td', { style: S.td }, e.message))))),
            !events.length && h('div', { style: { ...S.muted, padding: '16px', textAlign: 'center' } }, '暂无事件')),
          h(Pager, { res: eventsRes, onChange: gotoEvents, P, S })),
        h('div', { style: S.card },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' } },
            h('span', { style: { fontWeight: 600, flex: 1 } }, `操作审计 · 共 ${auditRes.total || 0} 条`),
            h('input', { style: { ...S.input, width: '180px' }, placeholder: '按操作/目标筛选', value: auditFilter, onChange: (e) => setAuditFilter(e.target.value) })),
          h('div', { style: S.wrap }, h('table', { style: S.table },
            h('thead', null, h('tr', null, h('th', { style: S.th }, '时间'), h('th', { style: S.th }, '操作'), h('th', { style: S.th }, '目标'), h('th', { style: S.th }, '详情'))),
            h('tbody', null, audit.filter((a) => !auditFilter || `${a.action} ${a.target}`.toLowerCase().includes(auditFilter.toLowerCase())).map((a) => h('tr', { key: a.id },
              h('td', { style: { ...S.td, fontSize: '12px', whiteSpace: 'nowrap' } }, fmtTime(a.created_at)),
              h('td', { style: S.td }, a.action),
              h('td', { style: S.td }, a.target),
              h('td', { style: { ...S.td, fontSize: '11px', maxWidth: '360px', wordBreak: 'break-all' } }, a.detail))))),
            !audit.length && h('div', { style: { ...S.muted, padding: '16px', textAlign: 'center' } }, '暂无审计记录')),
          h(Pager, { res: auditRes, onChange: gotoAudit, P, S }))
      ) : h('div', { style: S.muted }, '加载设置中…')

      // ---------- AI 提示词弹窗 ----------
      const renderPromptModal = () => {
        if (!promptModal) return null
        return h('div', { style: { position: 'fixed', inset: 0, zIndex: 10000, background: P.overlay, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px' }, onClick: () => setPromptModal(null) },
          h('div', { style: { width: 'min(820px, 96vw)', maxHeight: '88vh', background: P.modalBg, color: P.text, border: `1px solid ${P.cardBorder}`, borderRadius: '14px', boxShadow: P.shadow, display: 'flex', flexDirection: 'column', overflow: 'hidden' }, onClick: (e) => e.stopPropagation() },
            h('div', { style: { padding: '14px 18px', borderBottom: `1px solid ${P.cardBorder}`, display: 'flex', alignItems: 'center', gap: '8px' } },
              h('div', { style: { fontWeight: 700, flex: 1 } }, 'AI 文案提示词（已注入本地规范库）'),
              h('span', { style: S.tiny }, `规则 ${promptModal.ruleCount ?? 0} 条 · 文档 ${promptModal.docs?.length ?? 0} 份`),
              h('button', { style: S.primary, onClick: copyPrompt }, promptModal.copied ? '已复制 ✓' : '复制提示词'),
              h('button', { style: S.btn, onClick: () => setPromptModal(null) }, '关闭')),
            h('div', { style: { padding: '12px 18px 0', color: P.muted, fontSize: '13px' } }, '把提示词交给 AI 生成标题和正文 → 把结果填回草稿 → 点「校验合规」或「保存草稿」，会按本地数据库里的最新闲鱼规范做二次校验；不通过请让 AI 改写后再次校验。'),
            h('div', { style: { padding: '12px 18px 16px', overflow: 'auto' } },
              h('textarea', { 'data-cv-prompt-text': '1', readOnly: true, value: promptModal.prompt, style: { ...S.input, minHeight: '46vh', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: '12px', lineHeight: 1.55, resize: 'vertical' } }))))
      }

      // ---------- 通知中心弹窗（铃铛） ----------
      const renderNotifications = () => {
        if (!notifOpen) return null
        const rows = notifRes.items || []
        return h('div', { key: 'notifs' },
          h('div', { style: { position: 'fixed', inset: 0, zIndex: 10000 } }),
          h('div', {
            style: {
              position: 'fixed', top: '64px', right: '24px', width: 'min(420px, 94vw)', maxHeight: 'min(560px, 76vh)', zIndex: 10001,
              background: P.modalBg, color: P.text, border: `1px solid ${P.cardBorder}`, borderRadius: '14px', boxShadow: P.shadow,
              display: 'flex', flexDirection: 'column', overflow: 'hidden',
            },
          },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '12px 14px', borderBottom: `1px solid ${P.cardBorder}` } },
              h('span', { style: { fontWeight: 700, flex: 1 } }, `状态通知（未读 ${unreadNotifs}）`),
              h('button', { style: S.small, onClick: markNotificationsRead, disabled: !unreadNotifs }, '全部已读'),
              h('button', { style: S.small, onClick: () => setNotifOpen(false) }, '关闭')),
            h('div', { style: { flex: 1, overflowY: 'auto', padding: '8px 12px' } },
              rows.length ? rows.map((x) => {
                const meta = NOTIF_KIND[x.kind] || [x.kind, 'muted']
                return h('div', { key: x.id, style: { padding: '10px 8px', borderBottom: `1px solid ${P.line}`, background: x.state === 'read' ? 'transparent' : P.hover, borderRadius: '8px' } },
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px', flexWrap: 'wrap' } },
                    x.state !== 'read' && h('span', { style: { width: '7px', height: '7px', borderRadius: '99px', background: PILL_COLORS[theme].blue, display: 'inline-block' } }),
                    h('span', { style: pill(P, meta[1]) }, meta[0]),
                    h('span', { style: S.tiny }, fmtTime(x.created_at)),
                    x.gid && h('span', { style: S.tiny }, `Gid ${x.gid}`)),
                  h('div', { style: { fontSize: '13px', lineHeight: 1.55 } }, x.message))
              }) : h('div', { style: { ...S.muted, padding: '24px 10px', textAlign: 'center' } }, '暂无状态通知'),
              rows.length > 0 && h(Pager, { res: notifRes, onChange: gotoNotif, P, S })))
        )
      }

      // ---------- AI 助手浮窗（与闲鱼猎手 / 闲鱼客服同类：真实 DSH 会话） ----------
      useEffect(() => {
        const onResize = () => setAssistBox((cur) => assistClampBox(cur))
        window.addEventListener('resize', onResize)
        return () => window.removeEventListener('resize', onResize)
      }, [])
      const openAssistant = () => {
        setAssistBox(assistCenterBox())
        setAssistantOpen(true)
        // 重新打开时对齐一次后端当前会话：若会话已被外部切换，则按「已有对话」展示，不再显示新会话快捷问答。
        rpc({ op: 'assistantState' }).then((st) => {
          const sid = String(st?.sessionId || '')
          if (sid && assistantSessionId && sid !== assistantSessionId) {
            setAssistantReference(null)
            setAssistantReady(false)
            setAssistantSessionId(sid)
            setAssistNewSession(false)
            setAssistQuickOpen(false)
          }
        }).catch(() => {})
      }
      const centerAssistant = () => setAssistBox(assistClampBox(assistCenterBox()))
      const beginAssistDrag = (e) => {
        if (e.button !== 0) return
        if (e.target && e.target.closest && e.target.closest('button')) return
        e.preventDefault()
        const start = { ...assistBox, x: e.clientX, y: e.clientY }
        assistDragRef.current = start
        const move = (ev) => {
          if (!assistDragRef.current) return
          ev.preventDefault()
          setAssistBox(assistClampBox({
            left: start.left + (ev.clientX - start.x),
            top: start.top + (ev.clientY - start.y),
            width: start.width,
            height: start.height,
          }))
        }
        const up = () => {
          assistDragRef.current = null
          window.removeEventListener('mousemove', move)
          window.removeEventListener('mouseup', up)
          window.removeEventListener('blur', up)
          document.body.style.userSelect = ''
        }
        window.addEventListener('mousemove', move)
        window.addEventListener('mouseup', up)
        window.addEventListener('blur', up)
        document.body.style.userSelect = 'none'
      }
      const beginAssistResize = (e, dir) => {
        if (e.button !== 0) return
        e.preventDefault()
        e.stopPropagation()
        const start = { ...assistBox, x: e.clientX, y: e.clientY }
        assistDragRef.current = start
        const move = (ev) => {
          if (!assistDragRef.current) return
          ev.preventDefault()
          const vw = typeof window === 'undefined' ? 1280 : (window.innerWidth || 1280)
          const vh = typeof window === 'undefined' ? 820 : (window.innerHeight || 820)
          const maxW = Math.max(ASSIST_RESIZE_MIN_W, vw - ASSIST_EDGE * 2)
          const maxH = Math.max(ASSIST_RESIZE_MIN_H, vh - ASSIST_EDGE * 2)
          const dx = ev.clientX - start.x
          const dy = ev.clientY - start.y
          let left = start.left
          let top = start.top
          let width = start.width
          let height = start.height
          if (dir.includes('e')) width = Math.max(ASSIST_RESIZE_MIN_W, Math.min(start.width + dx, maxW))
          if (dir.includes('w')) {
            const right = start.left + start.width
            width = Math.max(ASSIST_RESIZE_MIN_W, Math.min(start.width - dx, maxW))
            left = right - width
          }
          if (dir.includes('s')) height = Math.max(ASSIST_RESIZE_MIN_H, Math.min(start.height + dy, maxH))
          left = Math.max(ASSIST_EDGE, Math.min(left, vw - width - ASSIST_EDGE))
          top = Math.max(ASSIST_EDGE, Math.min(top, vh - height - ASSIST_EDGE))
          setAssistBox({ left: Math.round(left), top: Math.round(top), width: Math.round(width), height: Math.round(height) })
        }
        const up = () => {
          assistDragRef.current = null
          window.removeEventListener('mousemove', move)
          window.removeEventListener('mouseup', up)
          window.removeEventListener('blur', up)
          document.body.style.userSelect = ''
        }
        window.addEventListener('mousemove', move)
        window.addEventListener('mouseup', up)
        window.addEventListener('blur', up)
        document.body.style.userSelect = 'none'
      }
      const renderAssistant = () => {
        const chips = ASSIST_CHIPS[tab] || ASSIST_CHIPS.goods
        const disabled = !assistantSessionId || assistantSending || (assistantHostUi && !assistantReady)
        const hist = assistHistory
        const box = {
          position: 'fixed', left: `${assistBox.left}px`, top: `${assistBox.top}px`,
          width: `${assistBox.width}px`, height: `${assistBox.height}px`, zIndex: 9997,
          background: P.drawerBg, color: P.text, border: `1px solid ${P.cardBorder}`, borderRadius: '16px', boxShadow: P.shadow,
          display: 'flex', flexDirection: 'column', overflow: 'hidden',
        }
        if (!assistantOpen) {
          return h('button', {
            key: 'assistFab', 'data-cv-assist-fab': '1',
            style: { position: 'fixed', right: '24px', bottom: '22px', zIndex: 9997, padding: '10px 16px', borderRadius: '999px', border: `1px solid ${P.primaryBg}`, background: P.primaryBg, color: P.primaryText, cursor: 'pointer', font: 'inherit', fontSize: '13px', fontWeight: 600, boxShadow: P.shadow },
            onClick: openAssistant, title: '打开 AI 助手（真实 DSH 会话）',
          }, '✦ AI 助手')
        }
        return h('div', { key: 'assistWin', 'data-cv-assist-window': '1', role: 'dialog', 'aria-label': '卡券管理 · AI 助手', style: box },
          h('div', {
            'data-cv-assist-drag': '1',
            onMouseDown: beginAssistDrag,
            onDoubleClick: centerAssistant,
            title: '按住标题栏拖动，双击回到屏幕中间',
            style: { display: 'flex', alignItems: 'center', gap: '6px', padding: '10px 12px', borderBottom: `1px solid ${P.cardBorder}`, flexWrap: 'wrap', cursor: 'move', userSelect: 'none' },
          },
            h('span', { style: { color: P.muted, fontSize: '13px', lineHeight: 1, letterSpacing: '-1px' }, title: '拖动' }, '⠿'),
            h('span', { style: { fontWeight: 700, fontSize: '14px', flex: 1, minWidth: '120px' } }, '卡券管理 · AI 助手'),
            assistNewSession && h('button', { style: S.small, onClick: () => setAssistQuickOpen((v) => !v), 'data-cv-assist-quick-toggle': '1', title: '显示/收起对话区中间的快捷问答' }, assistQuickOpen ? '收起快捷' : '快捷问答'),
            h('button', { style: S.small, onClick: startAssistantSession, disabled: assistantStarting, 'data-cv-assist-new': '1' }, assistantStarting ? '开会话…' : '新会话'),
            h('button', { style: S.small, onClick: () => { const next = !hist.open; setAssistHistory((x) => ({ ...x, open: next })); if (next) loadAssistHistory() } }, `历史${hist.items.length ? `(${hist.items.length})` : ''}`),
            h('button', { style: S.small, onClick: () => setAssistantOpen(false), title: '关闭' }, '✕')),
          hist.open && h('div', { style: { maxHeight: '180px', overflowY: 'auto', borderBottom: `1px solid ${P.cardBorder}`, padding: '6px 10px' } },
            hist.loading && !hist.items.length ? h('div', { style: S.muted }, '正在读取历史会话…')
              : hist.error ? h('div', { style: S.err }, hist.error)
                : hist.items.length ? hist.items.map((it) => h('button', {
                  key: it.sessionId, style: { ...S.btn, display: 'block', width: '100%', textAlign: 'left', marginBottom: '4px', borderColor: it.sessionId === assistantSessionId ? P.primaryBg : P.btnBorder },
                  onClick: () => useAssistSession(it.sessionId),
                }, h('div', { style: { fontSize: '13px' } }, it.title || '未命名会话'), h('div', { style: S.tiny }, `${it.sessionId === assistantSessionId ? '当前 · ' : ''}${fmtTime(it.updatedAt)}`)))
                  : h('div', { style: S.muted }, '还没有历史会话')),
          h('div', { style: { flex: 1, minHeight: 0, position: 'relative', display: 'flex', flexDirection: 'column', padding: '8px 10px', overflow: 'hidden' } },
            h('div', { style: { flex: 1, minHeight: 0, overflow: 'auto', display: 'flex', flexDirection: 'column' } },
              assistantError
                ? h('div', { style: { ...S.info } }, assistantError, h('div', { style: { marginTop: '8px' } }, h('button', { style: S.primary, onClick: startAssistantSession, disabled: assistantStarting }, assistantStarting ? '开会话…' : '新会话')))
                : assistantHostUi
                  ? (!assistantReference || !assistantReady)
                    ? h('div', { style: S.muted }, assistantLoading || assistantStarting || !assistantSessionId ? '正在准备 AI 会话…' : '正在打开 AI 会话…')
                    : h('div', { ref: assistConvRef, style: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' } },
                        h(SessionProvider, { session: assistantReference },
                          renderFactorySlot('conversation.content', { variant: 'embedded', phase: 'active', hero: false })))
                  : h('div', { style: S.info }, '当前宿主没有把会话渲染能力交给插件（SessionProvider / renderFactorySlot 不在），浮窗暂时无法显示对话正文。')),
            assistQuickOpen && assistNewSession && h('div', {
              'data-cv-assist-quick': '1',
              style: {
                position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)', zIndex: 6,
                width: 'min(560px, calc(100% - 28px))', maxHeight: 'calc(100% - 28px)', overflow: 'auto',
                background: P.drawerBg, color: P.text, border: `1px solid ${P.cardBorder}`, borderRadius: '14px', boxShadow: P.shadow,
                padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '9px', alignItems: 'center', textAlign: 'center',
              },
            },
              h('div', { style: { fontWeight: 700, fontSize: '14px' } }, '快捷问答'),
              h('div', { style: { ...S.tiny } }, '点一个问题直接发进当前会话，也可以收起后在下方输入框自由提问'),
              h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'center' } },
                chips.map((c) => h('button', {
                  key: c, 'data-cv-assist-chip': '1',
                  style: { ...S.small, fontSize: '12px', opacity: disabled ? 0.5 : 1, cursor: disabled ? 'default' : 'pointer' },
                  disabled, onClick: () => askAssistantText(c),
                }, c))))),
          h('div', { style: { borderTop: `1px solid ${P.cardBorder}`, padding: '8px 16px 12px 10px' } },
            h('div', { style: S.tiny }, assistantHostUi
              ? '这条助手背后是一条真实 DSH 会话，已读取 card-voucher 技能；可直接在会话输入框追问；新会话可在对话区中间点快捷问答，发问后自动收起（只读本地库，写操作先征得确认）。'
              : '助手会话已建立，但当前宿主未提供内嵌会话渲染。')),
          ...([
            ['e', { right: 0, top: '14px', bottom: '14px', width: '6px', cursor: 'ew-resize' }],
            ['w', { left: 0, top: '14px', bottom: '14px', width: '6px', cursor: 'ew-resize' }],
            ['s', { left: '14px', right: '14px', bottom: 0, height: '6px', cursor: 'ns-resize' }],
            ['se', { right: 0, bottom: 0, width: '14px', height: '14px', cursor: 'nwse-resize' }],
            ['sw', { left: 0, bottom: 0, width: '14px', height: '14px', cursor: 'nesw-resize' }],
          ].map(([dir, css]) => h('div', {
            key: `assist-resize-${dir}`,
            'data-cv-assist-resize': dir,
            title: '拖动边缘缩放窗口',
            onMouseDown: (e) => beginAssistResize(e, dir),
            style: { position: 'absolute', zIndex: 12, ...css },
          }))),
          h('div', { style: { position: 'absolute', right: '2px', bottom: '1px', fontSize: '11px', lineHeight: 1, color: P.muted, pointerEvents: 'none', zIndex: 13 } }, '◢'))
      }

      function renderOrderDetail() {
        const o = orderDetail
        if (!o) return null
        let cards = []
        try { cards = JSON.parse(o.cards_json || '[]') } catch { cards = [] }
        const deliveryText = String(o.delivery_text || '')
        const notifyText = String(o.arrival_notify_text || '')
        const info = [
          ['闲鱼单号', o.order_no],
          ['买家', `${o.buyer_nick || '—'}${o.buyer_id ? `（${o.buyer_id}）` : ''}`],
          ['商品', `${o.item_id || '—'}${o.gid ? ` · Gid ${o.gid}` : ''}`],
          ['金额 / 利润', `${money(o.amount)} / ${money(o.profit)}`],
          ['状态', STATE_TEXT[o.state] || o.state],
          ['卡券站单号', o.cardshop_no || '—'],
          ['创建 / 更新', `${o.created_at || '—'} / ${o.updated_at || '—'}`],
        ]
        if (o.order_created_at) info.push(['闲鱼下单时间', fmtTime(o.order_created_at)])
        if (o.delayed_until) info.push(['预计发货时间', fmtTime(o.delayed_until)])
        if (o.arrival_notified_at) info.push(['已发订单通知', fmtTime(o.arrival_notified_at)])
        const copyText = async () => {
          try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
              await navigator.clipboard.writeText(deliveryText)
              say('已复制发货信息')
            } else { say('当前环境不支持剪贴板复制') }
          } catch { say('复制失败，请手动选择文本复制') }
        }
        return h('div', {
          style: { position: 'fixed', inset: 0, zIndex: 10010, background: P.overlay, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px', boxSizing: 'border-box' },
          onClick: () => setOrderDetail(null), 'data-cv-order-detail-modal': '1',
        },
          h('div', {
            style: { width: 'min(760px, 100%)', maxHeight: '86vh', display: 'flex', flexDirection: 'column', background: P.modalBg, color: P.text, border: `1px solid ${P.cardBorder}`, borderRadius: '14px', boxShadow: P.shadow, overflow: 'hidden' },
            onClick: (e) => e.stopPropagation(),
          },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '14px 16px', borderBottom: `1px solid ${P.cardBorder}` } },
              h('div', { style: { fontWeight: 700, fontSize: '15px', flex: 1 } }, '订单详情'),
              h('span', { style: { ...S.tiny, fontSize: '12px' } }, o.order_no),
              h('button', { style: S.small, onClick: () => setOrderDetail(null), title: '关闭' }, '✕')),
            h('div', { style: { padding: '14px 16px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '12px' } },
              h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px 16px' } },
                info.map(([k, v]) => h('div', { key: k, style: { minWidth: 0 } },
                  h('div', { style: S.tiny }, k),
                  h('div', { style: { fontSize: '13px', wordBreak: 'break-all', marginTop: '2px' } }, String(v ?? '—'))))),
              o.error && h('div', { style: S.err }, `错误：${o.error}`),
              notifyText && h('div', null,
                h('div', { style: { ...S.tiny, marginBottom: '4px' } }, '发给买家的订单已收到 IM 通知'),
                h('pre', {
                  'data-cv-order-notify-text': '1',
                  style: { margin: 0, padding: '10px 12px', borderRadius: '8px', background: P.codeBg, border: `1px solid ${P.cardBorder}`, color: P.text, fontSize: '12px', lineHeight: 1.65, whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: 'inherit' },
                }, notifyText)),
              h('div', null,
                h('div', { style: { ...S.tiny, marginBottom: '4px' } }, `卡密（${cards.length}）`),
                cards.length
                  ? cards.map((c, i) => h('div', { key: i, style: { ...S.tiny, fontSize: '12px', color: P.text, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', wordBreak: 'break-all' } },
                      [c.cardNo, c.cardPwd].filter(Boolean).join(' / ') || '（空）'))
                  : h('div', { style: S.muted }, '—')),
              h('div', null,
                h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' } },
                  h('div', { style: { ...S.tiny, flex: 1 } }, '发给买家的完整发货信息'),
                  deliveryText && h('button', { style: S.small, onClick: copyText }, '复制全文')),
                h('pre', {
                  'data-cv-order-delivery-text': '1',
                  style: { margin: 0, padding: '10px 12px', borderRadius: '8px', background: P.codeBg, border: `1px solid ${P.cardBorder}`, color: P.text, fontSize: '12px', lineHeight: 1.65, whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: 'inherit', maxHeight: '300px', overflowY: 'auto' },
                }, deliveryText || '（该订单没有记录发货文案；历史订单可在补发后回显，或查看上方卡密）'))),
            h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px', padding: '10px 16px', borderTop: `1px solid ${P.cardBorder}` } },
              ['delivered', 'delivering'].includes(o.state) && cards.length > 0 && h('button', {
                style: S.primary, onClick: () => resendOrder(o.order_no), disabled: busy === `resend:${o.order_no}`,
                'data-cv-order-resend': '1',
              }, busy === `resend:${o.order_no}` ? '补发中…' : '补发完整发货信息'),
              h('button', { style: S.btn, onClick: () => setOrderDetail(null) }, '关闭'))))
      }

      const renderLogin = () => {
        if (!loginOpen) return null
        const st = loginState?.state || 'starting'
        let body
        if (st === 'waiting' && loginState.qr) {
          body = h('img', { src: loginState.qr, alt: '闲鱼登录二维码', 'data-cv-login-qr': '1', style: { width: '230px', height: '230px', display: 'block', margin: '12px auto', borderRadius: '8px', background: '#fff', padding: '6px' } })
        } else if (st === 'done') {
          body = loginState.verified === false
            ? h('div', { style: { padding: '16px 0', color: '#b45309', fontSize: '13px', lineHeight: 1.6 } },
                h('div', { style: { fontWeight: 600 } }, '已扫码，但登录态还没生效'),
                h('div', { style: { marginTop: 6, opacity: 0.85 } }, loginState.warning || '平台暂未下发有效登录态，请关闭后再扫一次。'))
            : h('div', { style: { padding: '34px 0', color: '#2ea043', fontSize: '15px', textAlign: 'center', fontWeight: 600 } }, '登录成功')
        } else if (st === 'error') {
          body = h('div', { style: { padding: '18px 4px', color: PILL_COLORS[theme].err, fontSize: '13px', whiteSpace: 'pre-wrap', lineHeight: 1.6 } }, loginState.message || '登录失败')
        } else {
          body = h('div', { style: { padding: '40px 0', ...S.muted, textAlign: 'center' } }, '正在打开闲鱼登录页并生成二维码…')
        }
        return h('div', {
          style: { position: 'fixed', inset: 0, zIndex: 10020, background: P.overlay, display: 'grid', placeItems: 'center' },
          onClick: closeLogin,
        },
          h('div', {
            'data-cv-login-modal': '1', onClick: (e) => e.stopPropagation(),
            style: { width: '380px', maxWidth: 'calc(100vw - 32px)', background: P.modalBg, color: P.text, border: `1px solid ${P.cardBorder}`, borderRadius: '14px', boxShadow: P.shadow, padding: '16px 18px' },
          },
            h('div', { style: { fontWeight: 700, fontSize: '15px' } }, '扫码登录闲鱼'),
            body,
            h('div', { style: { ...S.muted, marginTop: '8px', textAlign: 'center' } }, '用闲鱼 App 扫码并在手机端确认；与闲鱼客服插件共用同一份登录态'),
            h('div', { style: { marginTop: '12px', display: 'flex', justifyContent: 'flex-end', gap: '8px' } },
              st === 'error' && h('button', { style: S.btn, onClick: openLogin }, '重新扫码'),
              h('button', { style: S.btn, onClick: closeLogin, 'data-cv-login-close': '1' }, '关闭'))))
      }

      const views = { goods: goodsView, drafts: draftsView, listings: listingsView, orders: ordersView, prices: pricesView, settings: settingsView }
      const auth = status?.auth || status?.account || null
      const authState = auth?.state || (auth?.valid ? 'ok' : 'never')
      const authLabel = auth?.valid
        ? `闲鱼 ${auth.tracknick || auth.unb}`
        : (authState === 'expired' ? '闲鱼登录已过期' : (authState === 'unknown' ? '闲鱼登录态未知' : '闲鱼未登录'))

      return h('div', { style: S.page },
        h('style', null, '@keyframes cvSlideIn{from{transform:translateX(42px);opacity:.35}to{transform:translateX(0);opacity:1}}@keyframes cvFadeIn{from{opacity:0}to{opacity:1}}'),
        h('div', { style: S.head },
          h('div', { style: { width: '32px', height: '32px', borderRadius: '8px', background: '#2563eb', color: '#fff', display: 'grid', placeItems: 'center', fontWeight: 700 } }, '券'),
          h('div', null, h('h2', { style: S.title }, '卡券管理'), h('div', { style: S.muted }, '卡易信 · 云鲲卡券站 · 闲鱼自动发货')),
          h('div', { style: { flex: 1 } }),
          status && status.balance != null && h('span', { style: pill(P, 'ok'), title: `缓存于 ${fmtTime(status.balanceAt)}` }, `余额 ${status.balance} 元`),
          status && h('span', {
            'data-cv-auth-pill': '1', style: pill(P, auth?.valid ? 'ok' : (authState === 'unknown' ? 'muted' : 'warn')),
            title: auth?.error || `缓存于 ${fmtTime(status.accountAt)}${auth?.tracknick ? ` · 昵称 ${auth.tracknick}` : ''}`,
          }, authLabel),
          (accounts.length > 0 || auth?.unb) && h('select', {
            'data-cv-account-select': '1', title: '切换闲鱼账号', value: auth?.unb || '', disabled: Boolean(switchingAccount),
            onChange: (e) => switchAccount(e.target.value),
            style: { ...selProps(P, S), width: 'auto', maxWidth: '170px', fontSize: '12px' },
          },
            !auth?.valid && h('option', { value: '', style: optStyle(P) }, '选择已保存账号…'),
            auth?.valid && auth?.unb && !accounts.some((a) => a.unb === auth.unb) && h('option', { value: auth.unb, style: optStyle(P) }, `${auth.tracknick || auth.unb}（当前）`),
            accounts.map((a) => h('option', { key: a.unb, value: a.unb, style: optStyle(P) },
              `${a.tracknick || a.unb}${a.unb === auth?.unb ? '（当前）' : ''}`))),
          h('button', { style: S.btn, onClick: openLogin, 'data-cv-login-btn': '1' }, '扫码登录'),
          h('button', { style: S.btn, onClick: openNotif, title: '状态一致性通知', 'data-cv-notif-btn': '1' }, unreadNotifs ? `🔔 通知（${unreadNotifs}）` : '🔔 通知'),
          h('button', { style: S.btn, onClick: loadAll }, '刷新')),
        h('div', { style: S.tabs },
          [['goods', '选品'], ['drafts', '草稿'], ['listings', '已上架'], ['orders', '订单'], ['prices', '价格'], ['settings', '设置']].map(([k, label]) =>
            h('button', { key: k, style: S.tab(tab === k), onClick: () => setTab(k) },
              k === 'settings' && unreadEvents ? `${label}（${unreadEvents}）` : label))),
        status && auth && !auth.valid && ['expired', 'never'].includes(authState) && h('div', {
          'data-cv-login-banner': '1',
          style: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', padding: '9px 12px', marginBottom: '10px', borderRadius: '10px', border: '1px solid rgba(220,38,38,.45)', background: 'rgba(220,38,38,.08)' },
        },
          h('span', { style: { fontSize: '13px', fontWeight: 600, color: PILL_COLORS[theme].err } },
            authState === 'expired' ? '闲鱼登录已过期：无法发布/改价/上下架/发货，请重新扫码。' : '还没有登录闲鱼账号：请先扫码登录再发布或自动发货。'),
          h('span', { style: { flex: 1 } }),
          h('button', { style: { ...S.primary, background: '#dc2626', borderColor: '#dc2626' }, onClick: openLogin }, '重新扫码登录')),
        err && h('div', { style: S.err }, err),
        msg && h('div', { style: S.ok }, msg),
        h('div', { style: S.body }, views[tab] || null),
        renderDrawer(),
        renderEditor(),
        renderOrderDetail(),
        renderPromptModal(),
        renderNotifications(),
        renderAssistant(),
        renderLogin())
    }

    function Icon(props) {
      const size = (props && props.size) || 20
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('rect', { x: 2, y: 6, width: 20, height: 12, rx: 2 }),
        h('path', { d: 'M15 6v12' }),
        h('path', { d: 'M5 10h5M5 14h4' }))
    }

    function hostSessions(ctx) {
      try {
        if (ctx && typeof ctx.get === 'function') {
          const got = ctx.get('sessions')
          if (got) return got
        }
        return (ctx && ctx.sessions) || null
      } catch { return null }
    }

    return {
      inject: ['slots', 'sessions'],
      apply(ctx) {
        const sessions = hostSessions(ctx)
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register({ name: 'sidebar.panellist', id: 'card-voucher', order: 61, label: () => '卡券管理' }, Icon))
        ctx.slots.inject('main', () =>
          ctx.slots.register(
            {
              name: 'main',
              key: 'card-voucher',
              // 声明一个 session 作用域子座位，宿主才会把 SessionProvider / renderFactorySlot 交给面板；
              // 少了它 AI 助手浮窗嵌不了真实会话正文。
              children: { 'card-voucher.assistant': { kind: 'single', scope: 'session' } },
            },
            (props = {}) => h(Panel, { ...props, sessions: sessions || (props && props.sessions) || null })))
      },
    }
  },
})
