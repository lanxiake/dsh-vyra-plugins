    /* ============================================================
       商机课题（第 1 期）：课题列表 · 阶段导航 · 立题 · 采集 · 筛选 · 商品详情
       ============================================================ */

    const STAGES = [
      { key: 'intake', label: '立题' },
      { key: 'collect', label: '采集' },
      { key: 'filter', label: '筛选' },
      { key: 'analyze', label: '分析' },
      { key: 'decide', label: '决策' },
      { key: 'plan', label: '方案' },
      { key: 'track', label: '跟踪' },
    ]
    const CLASS_META = {
      direct: { label: '直接竞品', tone: 'ok' },
      alternative: { label: '替代品', tone: 'warn' },
      irrelevant: { label: '无关', tone: 'err' },
    }
    const FORM_LABEL = { resource: '资料资源', tool: '工具软件', service: '人工服务', other: '其他' }
    const ROLE_LABEL = { core: '核心词', adjacent: '相邻词' }
    const JUDGE_MODE_LABEL = { ai: 'AI', rule: '规则', manual: '手动' }
    const MAX_TOPIC_KEYWORDS = 5

    /** 顿号/逗号/换行分隔的文本 → 去空数组 */
    function splitList(text) {
      return String(text || '').split(/[、，,\n]+/).map((s) => s.trim()).filter(Boolean)
    }

    /** 数组 → 顿号分隔文本 */
    function joinList(list) {
      return (Array.isArray(list) ? list : []).join('、')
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

    /** 搜索词行右侧的说明：有预检结果显示货量，否则显示理由 */
    function probeText(k) {
      if (!k.probe) return k.reason || ''
      if (!k.probe.ok) return `没货：${k.probe.note || '搜不到'}`
      const supply = k.probe.supply != null ? ` · 供给 ${int(k.probe.supply)}` : ''
      return `有货 ${int(k.probe.count)} 条${supply}${k.exists ? ' · 已在采' : ''}`
    }

    const TOPIC_CSS = `
.xhy-topic{display:flex;flex-direction:column;gap:4px;padding:9px 10px;border-radius:9px;cursor:pointer;border:1px solid transparent}
.xhy-topic:hover{background:${L2}}
.xhy-topic.active{background:${L2};border-color:${B}}
.xhy-topic .tn{font-size:13px;font-weight:600;color:${T1};overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.xhy-topic .tm{display:flex;gap:8px;font-size:11px;color:${T3};flex-wrap:wrap}
.xhy-stages{display:flex;gap:6px;padding:12px 16px 10px;overflow-x:auto;border-bottom:1px solid ${B}}
.xhy-stage{padding:6px 12px;border-radius:7px;border:1px solid ${B};background:transparent;color:${T2};font-size:12.5px;cursor:pointer;white-space:nowrap}
.xhy-stage.on{background:${BRAND};border-color:${BRAND};color:#fff}
.xhy-stage.next:not(.on){border-color:${BRAND};color:${BRAND}}
.xhy-stagebody{padding:14px 16px;display:flex;flex-direction:column;gap:12px;overflow:auto}
.xhy-igrid{display:grid;grid-template-columns:96px 1fr;gap:8px 10px;align-items:center}
.xhy-igrid>label{font-size:12px;color:${T3}}
.xhy-igrid input,.xhy-igrid select,.xhy-kwrow input[type=text],.xhy-kwrow select,.xhy-jrow select{box-sizing:border-box;padding:5px 8px;border-radius:7px;border:1px solid ${B};background:${L1};color:${T1};font-size:12.5px}
.xhy-igrid input,.xhy-igrid select{width:100%}
.xhy-kwrow{display:grid;grid-template-columns:22px 1fr 92px 1fr 26px;gap:8px;align-items:center;font-size:12px}
.xhy-ctabs{display:flex;gap:6px;flex-wrap:wrap}
.xhy-ctab{padding:6px 12px;border-radius:7px;border:1px solid ${B};background:transparent;color:${T2};font-size:12.5px;cursor:pointer}
.xhy-ctab.on{border-color:${BRAND};color:${T1};background:${L2}}
.xhy-jlist{display:flex;flex-direction:column;border:1px solid ${B};border-radius:9px;overflow:hidden}
.xhy-jrow{display:grid;grid-template-columns:minmax(0,1fr) 70px 80px 150px 110px;gap:10px;align-items:center;padding:8px 12px;border-top:1px solid ${B};font-size:12.5px}
.xhy-jrow:first-child{border-top:0}
.xhy-jrow .tt{color:${T1};cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.xhy-jrow .tt:hover{color:${BRAND}}
.xhy-jrow .why,.xhy-jrow .kw{color:${T3};font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.xhy-jbadge{display:inline-block;padding:1px 7px;border-radius:999px;font-size:11px;border:1px solid currentColor}
.xhy-jbadge.ok{color:${OK}}
.xhy-jbadge.warn{color:${WARN}}
.xhy-jbadge.err{color:${ERR}}
.xhy-hist{width:100%;border-collapse:collapse;font-size:12px}
.xhy-hist th,.xhy-hist td{padding:5px 6px;border-top:1px solid ${B};text-align:left}
.xhy-hist th{color:${T3};font-weight:500}
`

    /** 左栏：课题列表（替代旧「研究对象」列表） */
    function TopicRail({ topics, sel, loading, error, onPick, onNew }) {
      const [q, setQ] = useState('')
      const list = useMemo(() => {
        const kw = q.trim().toLowerCase()
        if (!kw) return topics
        return topics.filter((t) => [t.need, ...(t.keywords || []).map((k) => k.word)].join(' ').toLowerCase().includes(kw))
      }, [topics, q])
      return h('aside', { className: 'xhy-rail' },
        h('div', { className: 'xhy-railhead' },
          h('div', { className: 'xhy-railtitle' },
            h('h2', null, `商机课题${topics.length ? ` · ${topics.length}` : ''}`),
            h('button', { type: 'button', className: 'xhy-addbtn', onClick: onNew }, h(IcoPlus, { size: 11 }), '新课题')),
          h('label', { className: 'xhy-search' },
            h(IcoSearch, null),
            h('input', { value: q, placeholder: '筛选课题 / 搜索词', 'aria-label': '筛选课题', onChange: (ev) => setQ(ev.target.value) }))),
        h('div', { className: 'xhy-list' },
          loading && !topics.length ? h('div', { className: 'xhy-empty' }, '读取课题…') : null,
          error ? h('div', { className: 'xhy-err-line', style: { margin: '6px 4px' } }, `课题读取失败：${error}`) : null,
          !loading && !error && !topics.length ? h('div', { className: 'xhy-empty' }, '还没有课题，点「新课题」写一句需求') : null,
          list.map((t) => {
            const c = t.counts || {}
            const stageLabel = (STAGES.find((s) => s.key === t.stage) || STAGES[0]).label
            return h('div', {
              key: t.id,
              role: 'button',
              tabIndex: 0,
              'aria-pressed': t.id === sel,
              className: `xhy-topic${t.id === sel ? ' active' : ''}`,
              onClick: () => onPick(t.id),
              onKeyDown: (ev) => {
                if (ev.key === 'Enter' || ev.key === ' ') {
                  ev.preventDefault()
                  onPick(t.id)
                }
              },
            },
              h('span', { className: 'tn', title: t.need }, t.need),
              h('span', { className: 'tm' },
                h('span', null, stageLabel),
                h('span', null, `${(t.keywords || []).filter((k) => k.enabled !== false).length} 个词`),
                h('span', null, t.latestDay ? `采于 ${dayText(t.latestDay)}` : '未采集'),
                c.direct ? h('span', null, `直接竞品 ${c.direct}`) : null))
          })))
    }

    /** 阶段导航：七个阶段都可点；建议下一步描边高亮 */
    function StageNav({ topic, stage, onStage }) {
      const next = suggestStage(topic)
      return h('nav', { className: 'xhy-stages', role: 'tablist', 'aria-label': '课题阶段' },
        STAGES.map((s) => h('button', {
          key: s.key,
          type: 'button',
          role: 'tab',
          'aria-selected': stage === s.key,
          className: `xhy-stage${stage === s.key ? ' on' : ''}${next === s.key ? ' next' : ''}`,
          title: next === s.key ? '建议下一步' : '',
          onClick: () => onStage(s.key),
        }, s.label)))
    }

    /** 列表输入框：编辑时保留原文，失焦时才拆成数组（否则打不出分隔符） */
    function ListInput({ value, placeholder, onChange }) {
      const joined = joinList(value)
      const [draft, setDraft] = useState(joined)
      useEffect(() => { setDraft(joined) }, [joined])
      return h('input', {
        type: 'text',
        value: draft,
        placeholder,
        onChange: (ev) => setDraft(ev.target.value),
        onBlur: () => onChange(splitList(draft)),
      })
    }

    /** 意图编辑器：新课题确认页与「立题」阶段共用 */
    function IntentEditor({ intent, onChange }) {
      const it = intent || {}
      const set = (patch) => onChange(Object.assign({}, it, patch))
      const text = (key, label, placeholder) => [
        h('label', { key: `${key}-l` }, label),
        h('input', { key: `${key}-i`, type: 'text', value: it[key] || '', placeholder, onChange: (ev) => set({ [key]: ev.target.value }) }),
      ]
      const list = (key, label, placeholder) => [
        h('label', { key: `${key}-l` }, label),
        h(ListInput, { key: `${key}-i`, value: it[key], placeholder, onChange: (v) => set({ [key]: v }) }),
      ]
      return h('div', { className: 'xhy-igrid' },
        ...text('core', '核心服务', '如：代发布'),
        ...list('coreSynonyms', '同义说法', '代上架、代上线（顿号分隔）'),
        ...list('objects', '服务对象', '微信小程序、APP、网站'),
        h('label', { key: 'form-l' }, '形态'),
        h('select', { key: 'form-i', value: it.form || 'other', onChange: (ev) => set({ form: ev.target.value }) },
          Object.keys(FORM_LABEL).map((k) => h('option', { key: k, value: k }, FORM_LABEL[k]))),
        ...text('mustHave', '判定标准', '标题满足什么才算同一门生意'),
        ...list('alternatives', '替代形态', '上架教程、开发+上架一条龙'),
        ...list('exclude', '排除', '小程序源码、APP会员'),
        ...text('buyer', '目标买家', '谁会买'))
    }

    /** 搜索词编辑器：勾选启用、改词、改角色、删除、追加（最多 5 个） */
    function KeywordEditor({ keywords, onChange }) {
      const list = Array.isArray(keywords) ? keywords : []
      const patch = (i, p) => onChange(list.map((k, j) => (j === i ? Object.assign({}, k, p) : k)))
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
        list.map((k, i) => h('div', { key: i, className: 'xhy-kwrow' },
          h('input', { type: 'checkbox', checked: k.enabled !== false, 'aria-label': `启用 ${k.word}`, onChange: (ev) => patch(i, { enabled: ev.target.checked }) }),
          h('input', { type: 'text', value: k.word, onChange: (ev) => patch(i, { word: ev.target.value }) }),
          h('select', { value: k.role || 'core', onChange: (ev) => patch(i, { role: ev.target.value }) },
            h('option', { value: 'core' }, ROLE_LABEL.core),
            h('option', { value: 'adjacent' }, ROLE_LABEL.adjacent)),
          h('span', { className: 'xhy-muted', title: k.reason || '' }, probeText(k)),
          h('button', {
            type: 'button',
            className: 'xhy-iconbtn',
            title: '删除',
            'aria-label': `删除 ${k.word}`,
            onClick: () => onChange(list.filter((_, j) => j !== i)),
          }, h(IcoX, { size: 12 })))),
        list.length < MAX_TOPIC_KEYWORDS
          ? h('button', {
              type: 'button',
              className: 'xhy-btn sm',
              style: { alignSelf: 'flex-start' },
              onClick: () => onChange(list.concat([{ word: '', role: 'adjacent', enabled: true, reason: '手动添加' }])),
            }, '+ 加一个词')
          : h('span', { className: 'xhy-muted', style: { fontSize: '11.5px' } }, `最多 ${MAX_TOPIC_KEYWORDS} 个词`))
    }

    /** 新课题弹窗：写需求 → 理解（意图 + 搜索词 + 预检）→ 确认后建课题 */
    function IntakeModal({ onClose, onCreated }) {
      const [need, setNeed] = useState('')
      const [step, setStep] = useState('input') // input | loading | confirm | saving
      const [draft, setDraft] = useState(null) // { mode, intent, keywords }
      const [error, setError] = useState('')
      const busy = step === 'loading' || step === 'saving'

      /** 调 topics.understand，拿意图与搜索词 */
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

      /** 用确认后的意图与搜索词建课题 */
      async function create() {
        const keywords = draft.keywords.filter((k) => String(k.word || '').trim())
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

      const confirmView = draft && (step === 'confirm' || step === 'saving')
      return h(React.Fragment, null,
        h('div', { className: 'xhy-scrim', onClick: busy ? undefined : onClose }),
        h('div', { className: 'xhy-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': '新课题', style: { width: 'min(720px, 94vw)' } },
          h('div', { className: 'mhd' }, '新课题',
            h('div', { className: 'sub' }, '写一句想研究的生意，例如「微信小程序、APP、网站代发布」。AI 会整理成意图和搜索词，确认后再建。')),
          h('div', { className: 'mbd' },
            h('label', { className: 'xhy-field' },
              h('label', null, '需求原话'),
              h('input', {
                value: need,
                autoFocus: true,
                disabled: step !== 'input',
                placeholder: '微信小程序、APP、网站代发布',
                onChange: (ev) => setNeed(ev.target.value),
                onKeyDown: (ev) => { if (ev.key === 'Enter' && step === 'input') understand() },
              })),
            step === 'loading' ? h('div', { className: 'xhy-muted' }, '正在理解需求并预检搜索词（每个词约 10–30 秒）…') : null,
            confirmView && draft.mode === 'rule'
              ? h('div', { className: 'xhy-note', style: { borderLeftColor: WARN } }, '模型不可用，这是规则解析的结果，建议逐项检查。')
              : null,
            confirmView
              ? h('div', { className: 'xhy-sec' },
                  h('div', { className: 'hd' }, '意图'),
                  h('div', { className: 'bd' }, h(IntentEditor, { intent: draft.intent, onChange: (intent) => setDraft(Object.assign({}, draft, { intent })) })))
              : null,
            confirmView
              ? h('div', { className: 'xhy-sec' },
                  h('div', { className: 'hd' }, '搜索词', h('span', { className: 'hint' }, '核心词直接对应需求；相邻词覆盖同一批买家')),
                  h('div', { className: 'bd' }, h(KeywordEditor, { keywords: draft.keywords, onChange: (keywords) => setDraft(Object.assign({}, draft, { keywords })) })))
              : null,
            error ? h('div', { className: 'xhy-err-line' }, error) : null),
          h('div', { className: 'mft' },
            h('button', { type: 'button', className: 'xhy-btn', disabled: busy, onClick: onClose }, '取消'),
            confirmView
              ? h(React.Fragment, null,
                  h('button', { type: 'button', className: 'xhy-btn', disabled: busy, onClick: () => { setStep('input'); setDraft(null) } }, '改需求'),
                  h('button', { type: 'button', className: 'xhy-btn primary', disabled: busy, onClick: create }, step === 'saving' ? '建立中…' : '建立课题'))
              : h('button', { type: 'button', className: 'xhy-btn primary', disabled: busy, onClick: understand }, step === 'loading' ? '理解中…' : '理解需求'))))
    }

    /** 「立题」阶段：查看与修改意图、搜索词；删除课题 */
    function IntakeStage({ topic, onSaved, onDeleted }) {
      const [intent, setIntent] = useState(topic.intent)
      const [keywords, setKeywords] = useState(topic.keywords)
      const [saving, setSaving] = useState(false)
      const [confirming, setConfirming] = useState(false)
      const [error, setError] = useState('')
      useEffect(() => {
        setIntent(topic.intent)
        setKeywords(topic.keywords)
        setError('')
        setConfirming(false)
      }, [topic.id, topic.updatedAt])

      /** 保存意图与搜索词；意图变了后端会让判定缓存自动失效 */
      async function save() {
        setSaving(true)
        setError('')
        try {
          const data = await rpc('topics.update', {
            id: topic.id,
            intent,
            keywords: keywords.filter((k) => String(k.word || '').trim()),
          })
          onSaved(data.topic)
        } catch (err) {
          setError(errText(err))
        } finally {
          setSaving(false)
        }
      }

      /** 删除课题（快照文件保留） */
      async function remove() {
        try {
          await rpc('topics.delete', { id: topic.id })
          onDeleted()
        } catch (err) {
          setError(errText(err))
        }
      }

      const sourceHint = intent && intent.source === 'rule' ? '规则解析，建议检查' : intent && intent.source === 'manual' ? '手动修改过' : 'AI 整理'
      return h('div', { className: 'xhy-stagebody' },
        h('div', { className: 'xhy-sec' },
          h('div', { className: 'hd' }, '需求原话', h('span', { className: 'hint' }, '原话不改写；改意图后判定会按新意图重做')),
          h('div', { className: 'bd' }, topic.need)),
        h('div', { className: 'xhy-sec' },
          h('div', { className: 'hd' }, '意图', h('span', { className: 'hint' }, sourceHint)),
          h('div', { className: 'bd' }, h(IntentEditor, { intent, onChange: setIntent }))),
        h('div', { className: 'xhy-sec' },
          h('div', { className: 'hd' }, '搜索词'),
          h('div', { className: 'bd' }, h(KeywordEditor, { keywords, onChange: setKeywords }))),
        error ? h('div', { className: 'xhy-err-line' }, error) : null,
        h('div', { className: 'xhy-row' },
          h('button', { type: 'button', className: 'xhy-btn primary', disabled: saving, onClick: save }, saving ? '保存中…' : '保存'),
          h('span', { style: { flex: 1 } }),
          confirming
            ? h(React.Fragment, null,
                h('span', { className: 'xhy-muted', style: { fontSize: '12px' } }, '课题独占的搜索词会停止采集，快照保留'),
                h('button', { type: 'button', className: 'xhy-btn', onClick: () => setConfirming(false) }, '取消'),
                h('button', { type: 'button', className: 'xhy-btn danger', onClick: remove }, '确认删除'))
            : h('button', { type: 'button', className: 'xhy-btn', onClick: () => setConfirming(true) }, '删除课题')))
    }

    /** 「采集」阶段：各词最近采集情况、复采频率、立即采集 */
    function CollectStage({ topic, onChanged }) {
      const [busy, setBusy] = useState(false)
      const [result, setResult] = useState(null)
      const [error, setError] = useState('')

      /** 采集本课题全部启用的词 */
      async function run() {
        setBusy(true)
        setError('')
        setResult(null)
        try {
          setResult(await rpc('topics.collect', { id: topic.id }))
          onChanged()
        } catch (err) {
          setError(errText(err))
        } finally {
          setBusy(false)
        }
      }

      /** 改复采频率（第 1 期只有每天 / 关闭） */
      async function setCadence(cadence) {
        try {
          await rpc('topics.update', { id: topic.id, cadence })
          onChanged()
        } catch (err) {
          setError(errText(err))
        }
      }

      const rows = (topic.keywords || []).filter((k) => k.enabled !== false)
      return h('div', { className: 'xhy-stagebody' },
        h('div', { className: 'xhy-sec' },
          h('div', { className: 'hd' }, '搜索词与最近采集'),
          h('div', { className: 'bd' },
            h('table', { className: 'xhy-hist' },
              h('thead', null, h('tr', null, h('th', null, '搜索词'), h('th', null, '角色'), h('th', null, '最近一天'), h('th', null, '样本'))),
              h('tbody', null, rows.map((k) => h('tr', { key: k.word },
                h('td', null, k.word),
                h('td', null, ROLE_LABEL[k.role] || k.role),
                h('td', null, k.latestDay ? dayText(k.latestDay) : '未采集'),
                h('td', null, k.sampled == null ? '—' : int(k.sampled)))))))),
        h('div', { className: 'xhy-row' },
          h('label', { className: 'xhy-muted', style: { fontSize: '12px' } }, '自动复采 ',
            h('select', { value: topic.cadence === 'off' ? 'off' : 'daily', onChange: (ev) => setCadence(ev.target.value) },
              h('option', { value: 'daily' }, '每天'),
              h('option', { value: 'off' }, '关闭'))),
          h('button', { type: 'button', className: 'xhy-btn primary', disabled: busy, onClick: run },
            busy ? '采集中…（每个词 10–30 秒）' : '立即采集这个课题')),
        result
          ? h('div', { className: 'xhy-note', style: { borderLeftColor: OK } },
              `完成：成功 ${int(result.okCount)} 个词，失败 ${int(result.failCount)} 个。下一步去「筛选」看三分类。`)
          : null,
        error ? h('div', { className: 'xhy-err-line' }, error) : null)
    }

    /** 「筛选」阶段：三分类页签、判定理由与来源、一键改判、点标题看详情 */
    function FilterStage({ topic, version, onOpenItem }) {
      const [cls, setCls] = useState('direct')
      const [state, setState] = useState({ loading: true, error: '', data: null })

      /** 拉三分类结果；refresh=true 忽略缓存重判 */
      const load = useCallback(async (refresh) => {
        setState((s) => Object.assign({}, s, { loading: true, error: '' }))
        try {
          const data = await rpc('topics.items', refresh ? { id: topic.id, refresh: true } : { id: topic.id })
          setState({ loading: false, error: '', data })
        } catch (err) {
          setState({ loading: false, error: errText(err), data: null })
        }
      }, [topic.id])
      useEffect(() => { load(false) }, [load, topic.intentHash, version])

      /** 手动改判后刷新列表 */
      async function rejudge(itemId, next) {
        try {
          await rpc('topics.judge', { id: topic.id, itemId, class: next })
          load(false)
        } catch (err) {
          setState((s) => Object.assign({}, s, { error: errText(err) }))
        }
      }

      const data = state.data
      const counts = (data && data.counts) || {}
      const stats = (data && data.stats) || {}
      const items = data ? data.items.filter((it) => it.class === cls) : []
      return h('div', { className: 'xhy-stagebody' },
        h('div', { className: 'xhy-row', style: { justifyContent: 'space-between' } },
          h('div', { className: 'xhy-ctabs', role: 'tablist' },
            Object.keys(CLASS_META).map((k) => h('button', {
              key: k,
              type: 'button',
              role: 'tab',
              'aria-selected': cls === k,
              className: `xhy-ctab${cls === k ? ' on' : ''}`,
              onClick: () => setCls(k),
            }, `${CLASS_META[k].label} ${int(counts[k] || 0)}`))),
          h('div', { className: 'xhy-row' },
            data ? h('span', { className: 'xhy-muted', style: { fontSize: '11.5px' } },
              `AI ${int(stats.byAi || 0)} · 规则 ${int(stats.byRule || 0)} · 手动 ${int(stats.manual || 0)}`) : null,
            h('button', { type: 'button', className: 'xhy-btn sm', disabled: state.loading, onClick: () => load(true) },
              state.loading ? '判定中…' : '重新判定'))),
        data && data.mode === 'rule'
          ? h('div', { className: 'xhy-note', style: { borderLeftColor: WARN } }, '模型不可用，本次用规则判定；拿不准的放在「替代品」里并写了「存疑」。')
          : null,
        state.error ? h('div', { className: 'xhy-err-line' }, state.error) : null,
        !state.loading && data && !data.items.length ? h('div', { className: 'xhy-empty' }, '还没有样本，先去「采集」跑一轮') : null,
        items.length
          ? h('div', { className: 'xhy-jlist' },
              items.map((it) => h('div', { key: it.itemId, className: 'xhy-jrow' },
                h('div', { style: { minWidth: 0 } },
                  h('div', {
                    className: 'tt',
                    role: 'button',
                    tabIndex: 0,
                    title: it.title,
                    onClick: () => onOpenItem(it),
                    onKeyDown: (ev) => { if (ev.key === 'Enter') onOpenItem(it) },
                  }, it.title),
                  h('div', { className: 'why', title: it.reason }, `${JUDGE_MODE_LABEL[it.judgeMode] || '规则'}：${it.reason || '—'}`)),
                h('span', null, money(it.price)),
                h('span', null, it.want == null ? '—' : `${int(it.want)} 想要`),
                h('span', { className: 'kw', title: (it.keywords || []).join(' / ') }, (it.keywords || []).join(' / ')),
                h('select', { value: it.class, 'aria-label': '改判', onChange: (ev) => rejudge(it.itemId, ev.target.value) },
                  Object.keys(CLASS_META).map((k) => h('option', { key: k, value: k }, CLASS_META[k].label))))))
          : null)
    }

    /** 商品详情抽屉：基础字段、判定与改判、想要数历史（详情字段第 2 期接入） */
    function ItemDrawer({ topicId, itemId, onClose, onChanged }) {
      const [state, setState] = useState({ loading: true, error: '', data: null })

      /** 读单条商品详情 */
      const load = useCallback(async () => {
        setState((s) => Object.assign({}, s, { loading: true, error: '' }))
        try {
          setState({ loading: false, error: '', data: await rpc('topics.item', { id: topicId, itemId }) })
        } catch (err) {
          setState({ loading: false, error: errText(err), data: null })
        }
      }, [topicId, itemId])
      useEffect(() => { load() }, [load])

      /** 改判（空串 = 恢复自动判定） */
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
      const meta = CLASS_META[judge.class] || null
      const autoMeta = judge.auto ? CLASS_META[judge.auto.class] : null
      return h(React.Fragment, null,
        h('div', { className: 'xhy-scrim', onClick: onClose }),
        h('div', { className: 'xhy-drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': '商品详情' },
          h('div', { className: 'dhd' },
            h('h3', { title: it.title || '' }, it.title || '商品详情'),
            h('button', { type: 'button', className: 'xhy-iconbtn x', title: '关闭', 'aria-label': '关闭', onClick: onClose }, h(IcoX, { size: 15 }))),
          h('div', { className: 'dbd' },
            state.loading && !d ? h('div', { className: 'xhy-muted' }, '读取中…') : null,
            state.error ? h('div', { className: 'xhy-err-line' }, state.error) : null,
            d ? h(React.Fragment, null,
              h('div', { className: 'xhy-price-row' },
                h('span', { className: 'xhy-pricebig' }, money(it.price)),
                h('span', { className: 'xhy-pill' }, h('i', null), it.want == null ? '想要 —' : `${int(it.want)} 人想要`),
                meta ? h('span', { className: `xhy-jbadge ${meta.tone}` }, meta.label) : null),
              h('div', { className: 'xhy-kv' },
                h('b', null, '商品 ID'), h('span', null, it.itemId || '—'),
                h('b', null, '卖家'), h('span', null, it.seller || '—'),
                h('b', null, '地区'), h('span', null, it.region || '—'),
                h('b', null, '命中搜索词'), h('span', null, (it.keywords || []).join(' / ') || '—'),
                h('b', null, '首次观测'), h('span', null, it.firstSeen ? dayText(it.firstSeen) : '—'),
                h('b', null, '链接'), h('span', { style: { wordBreak: 'break-all' } },
                  it.url ? h('a', { href: it.url, target: '_blank', rel: 'noreferrer noopener' }, '在闲鱼打开') : '—')),
              h('div', { className: 'xhy-sec' },
                h('div', { className: 'hd' }, '判定', h('span', { className: 'hint' }, `${JUDGE_MODE_LABEL[judge.mode] || '规则'}判定`)),
                h('div', { className: 'bd' },
                  h('div', null, judge.reason || '—'),
                  judge.mode === 'manual' && autoMeta
                    ? h('div', { className: 'xhy-muted', style: { fontSize: '11.5px', marginTop: '4px' } },
                        `自动判定原为：${autoMeta.label}（${judge.auto.reason || ''}）`)
                    : null,
                  h('div', { className: 'xhy-row', style: { marginTop: '8px' } },
                    Object.keys(CLASS_META).map((k) => h('button', {
                      key: k,
                      type: 'button',
                      className: `xhy-btn sm${judge.class === k ? ' primary' : ''}`,
                      onClick: () => rejudge(k),
                    }, CLASS_META[k].label)),
                    judge.mode === 'manual'
                      ? h('button', { type: 'button', className: 'xhy-btn sm', onClick: () => rejudge('') }, '恢复自动判定')
                      : null))),
              h('div', { className: 'xhy-sec' },
                h('div', { className: 'hd' }, '想要数历史', h('span', { className: 'hint' }, '每次采集记一笔；浏览、收藏、上架时间等详情字段第 2 期接入')),
                h('div', { className: 'bd' },
                  d.history && d.history.length > 1
                    ? h('table', { className: 'xhy-hist' },
                        h('thead', null, h('tr', null, h('th', null, '日期'), h('th', null, '搜索词'), h('th', null, '想要'), h('th', null, '价格'), h('th', null, '排名'))),
                        h('tbody', null, d.history.map((r) => h('tr', { key: r.day },
                          h('td', null, dayText(r.day)),
                          h('td', null, r.keyword),
                          h('td', null, r.want == null ? '—' : int(r.want)),
                          h('td', null, money(r.price)),
                          h('td', null, r.rank == null ? '—' : String(r.rank))))))
                    : h('div', { className: 'xhy-muted' }, '只有一次采集记录，多采几天才能看出变化')))) : null)))
    }
