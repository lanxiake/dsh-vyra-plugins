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
