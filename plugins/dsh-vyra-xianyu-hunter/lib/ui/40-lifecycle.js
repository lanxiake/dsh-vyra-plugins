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
