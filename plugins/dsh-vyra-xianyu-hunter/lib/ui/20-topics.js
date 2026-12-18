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
