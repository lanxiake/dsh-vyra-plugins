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
      const [modal, setModal] = useState(null)
      const [confirmDel, setConfirmDel] = useState(null)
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
      // AI 拆词预览：{ core, buyer, items:[{word, reason, ok, count, supply, note, source, exists, checked}], busy }
      const [explodePreview, setExplodePreview] = useState(null) // null=关闭；{url,title,price,want,seller,region}
      const [ovInfo, setOvInfo] = useState({ removed: 0, added: 0 })
      const [itemsSort, setItemsSort] = useState({ key: 'want', dir: 'desc' })
      const [watchSheet, setWatchSheet] = useState(false)
      const [toastMsg, setToastMsg] = useState('')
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
        loadWatches()
        loadAccounts()
        rpc('health', {})
          .then((d) => setHealth(d || null))
          .catch(() => setHealth(null))
      }, [loadSubjects, loadWatches])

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
        if (tab !== 'plan') return
        loadPlan(sel)
      }, [tab, sel, loadPlan])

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
          if (confirmDel) setConfirmDel(null)
          else if (modal) setModal(null)
          else if (drawer) setDrawer(null)
          else if (alertOpen) setAlertOpen(false)
          else if (drill) setDrill(null)
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [confirmDel, modal, drawer, alertOpen, drill])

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
              held = sessions.retain(assistantSessionId, { source: 'xianyuHunterAssistant' })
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

      const saveSubject = useCallback(
        async (form) => {
          const name = String(form.name || '').trim()
          if (!name) {
            showToast('名称不能为空')
            return
          }
          const payload = {
            name,
            type: form.type || 'keyword',
            cadence: form.cadence || 'manual',
            note: String(form.note || '').trim(),
          }
          if (form.id) payload.id = form.id
          try {
            const data = await rpc('subjects.upsert', payload)
            // 长句需求：AI 先拆词+预检，这里先给用户看，不直接建
            if (data && data.needsConfirm) {
              setExplodePreview({
                core: (data.understood && data.understood.core) || name,
                buyer: (data.understood && data.understood.buyer) || '',
                items: Array.isArray(data.candidates) ? data.candidates : [],
                busy: false,
              })
              return
            }
            // 长句需求会被 AI 拆成多个词，一次建多个对象
            const created = Array.isArray(data.subjects) ? data.subjects : data.subject ? [data.subject] : []
            const subject = data.subject || created[0] || payload
            if (data.exploded) {
              const names = created.map((s) => s.name + (s.existed ? '(已有)' : '')).join(' / ')
              showToast(`AI 拆出 ${created.length} 个词：${names}`)
            } else {
              showToast(form.id ? '已保存' : '已新增，等第一次采集')
            }
            setModal(null)
            await loadSubjects()
            if (subject && subject.id) {
              setSel(subject.id)
              if (!data.exploded) ensureReport(subject.id, true)
            }
          } catch (err) {
            showToast(`保存失败：${String((err && err.message) || err)}`)
          }
        },
        [ensureReport, loadSubjects, showToast],
      )

      /** 用户在预览里勾好词后真正创建 */
      const confirmExplode = useCallback(async () => {
        const pv = explodePreview
        if (!pv || pv.busy) return
        const words = pv.items.filter((it) => it.checked && String(it.word || '').trim()).map((it) => it.word.trim())
        if (!words.length) {
          showToast('至少勾选一个词')
          return
        }
        setExplodePreview({ ...pv, busy: true })
        try {
          const data = await rpc('subjects.upsert', { name: pv.core, type: 'keyword', confirm: true, words })
          const created = Array.isArray(data.subjects) ? data.subjects : []
          const names = created.map((s) => s.name + (s.existed ? '(已有)' : '')).join(' / ')
          showToast(created.length ? `已建 ${created.length} 个：${names}` : '没有新建（都已在列表里）')
          setExplodePreview(null)
          setModal(null)
          await loadSubjects()
          if (created[0] && created[0].id) {
            setSel(created[0].id)
            ensureReport(created[0].id, true)
          }
        } catch (err) {
          showToast(`创建失败：${String((err && err.message) || err)}`)
          setExplodePreview((cur) => (cur ? { ...cur, busy: false } : cur))
        }
      }, [explodePreview, ensureReport, loadSubjects, showToast])

      const deleteSubject = useCallback(
        async (subject) => {
          if (!subject) return
          try {
            await rpc('subjects.delete', { id: subject.id })
            setConfirmDel(null)
            setDrill(null)
            showToast('已删除')
            await loadSubjects()
          } catch (err) {
            showToast(`删除失败：${String((err && err.message) || err)}`)
          }
        },
        [loadSubjects, showToast],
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

      const handoff = useCallback(async () => {
        if (!plan) return
        if (awaitingAssets) {
          showToast('还缺素材，先补齐再交接')
          return
        }
        try {
          const data = await rpc('plan.handoff', { id: sel, draft })
          showToast((data && data.message) || '已交给发货插件建草稿（发布仍需你确认）')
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
        const healthPill = errs.length
          ? h('span', { className: 'xhy-pill warn', key: 'hp', title: errs.map((e) => `${e.name || e.id}：${e.lastError || ''}`).join('\n') },
              h('i', null), `${errs.length} 个对象采集失败`)
          : h('span', { className: 'xhy-pill ok', key: 'hp' }, h('i', null), '运转正常')
        const lastCollect = health && health.lastCollectAt ? `上次采集 ${whenText(health.lastCollectAt)}` : '还没有采集记录'
        // 冷却中显示剩余分钟，和原型一致
        const cdLeft = Number(health && health.cooldownLeftMs) || 0
        const cooldownPill = cdLeft > 0
          ? h('span', { className: 'xhy-pill warn', key: 'cd', title: '采集冷却中，避免触发风控' },
              h('i', null), `采集冷却 ${Math.ceil(cdLeft / 60000)} 分钟`)
          : h('span', { className: 'xhy-pill ok', key: 'cd' }, h('i', null), '可采集')
        return h(
          'header',
          { className: 'xhy-topbar', key: 'top' },
          h('div', { className: 'xhy-brand', key: 'b' }, h(HunterMark, { size: 20 }), '闲鱼猎手'),
          h('div', { className: 'xhy-crumb', key: 'c' },
            '情报工作台 · ', h('b', null, '只读'), ' · 出方案不发布'),
          h('div', { className: 'xhy-spacer', key: 's' }),
          healthPill,
          cooldownPill,
          h('span', { className: 'xhy-pill', key: 'lc', title: '采集记录' }, h('i', null), lastCollect),
          h('button', {
            key: 'accounts',
            type: 'button',
            className: `xhy-btn sm${tab === 'accounts' ? ' primary' : ''}`,
            'data-account-entry': '1',
            onClick: () => setTab('accounts'),
            title: '扫码添加账号、多账号轮换与防风控冷却',
          }, '账号管理', acct.accounts.length ? ` · ${acct.accounts.length}` : ''),
          h('button', {
            key: 'ask',
            type: 'button',
            className: 'xhy-btn sm',
            onClick: () => setAskOpen((v) => !v),
            title: '在当前对象的上下文里追问',
          }, h(IcoSpark, null), askOpen ? '收起问答' : '问 AI'),
          h('button', {
            key: 'bell',
            type: 'button',
            className: 'xhy-iconbtn',
            'data-bell': '1',
            title: unread.length ? `${unread.length} 条未读告警` : '告警',
            onClick: (ev) => {
              ev.stopPropagation()
              setAlertOpen((v) => !v)
            },
          },
            h(IcoBell, null),
            unread.length ? h('span', { className: 'n' }, unread.length > 99 ? '99+' : String(unread.length)) : null),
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
              ? watch.alerts.map((a) => {
                  const lvl = a.level === 'error' ? 'lv-error' : a.level === 'info' ? 'lv-info' : ''
                  const subj = subjects.find((s) => s.id === a.subjectId)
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
                        : null),
                  )
                })
              : h('div', { className: 'xhy-empty' }, watch.loading ? '读取告警…' : '没有告警'),
          ),
        )
      }

      /* ==========================================================
         渲染：左栏
         ========================================================== */

      function renderRail() {
        return h(
          'aside',
          { className: 'xhy-rail', key: 'rail' },
          h('div', { className: 'xhy-railhead' },
            h('div', { className: 'xhy-railtitle' },
              h('h2', null, `研究对象${subjects.length ? ` · ${subjects.length}` : ''}`),
              h('button', {
                type: 'button',
                className: 'xhy-addbtn',
                onClick: () => setModal({ mode: 'new', form: { name: '', type: 'keyword', cadence: 'manual', note: '' } }),
              }, h(IcoPlus, { size: 11 }), '新建')),
            h('label', { className: 'xhy-search' },
              h(IcoSearch, null),
              h('input', {
                value: filter,
                placeholder: '筛选对象 / 关键词 / 卖家',
                'aria-label': '筛选研究对象',
                onChange: (ev) => setFilter(ev.target.value),
              }))),
          h('div', { className: 'xhy-list' },
            boot.loading && !subjects.length ? h('div', { className: 'xhy-empty' }, '读取对象库…') : null,
            boot.error ? h('div', { className: 'xhy-err-line', style: { margin: '6px 4px' } }, `对象库读取失败：${boot.error}`) : null,
            !boot.loading && !boot.error && !subjects.length
              ? h('div', { className: 'xhy-empty' },
                  '还没有研究对象',
                  h('div', { style: { fontSize: '11.5px', marginTop: '4px' } }, '点右上「新建」加一个关键词、商品或卖家'),
                  h('button', {
                    type: 'button',
                    className: 'xhy-btn sm',
                    style: { marginTop: '9px' },
                    onClick: () => setModal({ mode: 'new', form: { name: '', type: 'keyword', cadence: 'manual', note: '' } }),
                  }, '+ 新建'))
              : null,
            filtered.length
              ? filtered.map((s) => {
                  const rep = reports[s.id] && reports[s.id].report
                  const st = (rep && rep.opportunity) || {}
                  const days = rep ? num(rep.days) : null
                  const alertsN = alertCountOf(s.id)
                  return h(
                    'div',
                    {
                      key: s.id,
                      className: `xhy-subject${s.id === sel ? ' active' : ''}`,
                      role: 'button',
                      tabIndex: 0,
                      'aria-pressed': s.id === sel,
                      onClick: () => pickSubject(s.id),
                      onKeyDown: (ev) => {
                        if (ev.key === 'Enter' || ev.key === ' ') {
                          ev.preventDefault()
                          pickSubject(s.id)
                        }
                      },
                    },
                    h('span', { className: 'xhy-sname', title: s.name },
                      alertsN ? h('span', { className: 'ledot', title: `${alertsN} 条未读告警` }) : null,
                      h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, s.name || s.id)),
                    h('span', { className: 'xhy-smeta' },
                      h(Tag, { type: s.type }),
                      h('span', null, days === null ? '未采集' : `${days} 天`),
                      st && num(st.score) !== null
                        ? h(ScoreMini, { score: st.score, partial: !!st.partial })
                        : h('span', { className: 'xhy-muted' }, '机会分 —')),
                    h('span', { className: 'xhy-rowact' },
                      h('button', {
                        type: 'button',
                        title: '编辑',
                        'aria-label': `编辑 ${s.name}`,
                        onClick: (ev) => {
                          ev.stopPropagation()
                          setModal({
                            mode: 'edit',
                            form: { id: s.id, name: s.name || '', type: s.type || 'keyword', cadence: s.cadence || 'manual', note: s.note || '' },
                          })
                        },
                      }, h(IcoEdit, null)),
                      h('button', {
                        type: 'button',
                        className: 'del',
                        title: '删除',
                        'aria-label': `删除 ${s.name}`,
                        onClick: (ev) => {
                          ev.stopPropagation()
                          setConfirmDel({ subject: s })
                        },
                      }, h(IcoTrash, null))),
                  )
                })
              : !boot.loading && subjects.length
                ? h('div', { className: 'xhy-empty' }, '没有匹配的对象')
                : null),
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
          { key: 'plan', label: '出方案' },
          { key: 'accounts', label: '账号', cnt: acct.accounts.length ? String(acct.accounts.length) : '' },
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

      function renderMain() {
        let body = null
        if (tab === 'research') body = renderResearch()
        else if (tab === 'compare') body = renderCompare()
        else if (tab === 'insight') body = renderInsight()
        else if (tab === 'accounts') body = renderAccounts()
        else body = renderPlanTab()
        return h('main', { className: 'xhy-main', key: 'main' }, renderTabs(), body)
      }

      /* ---- 调研 ---- */
      function renderResearch() {
        if (!subjects.length) {
          return h('div', { className: 'xhy-panel', key: 'p' },
            h('div', { className: 'xhy-shead' },
              h('div', null,
                h('h1', null, '还没有研究对象'),
                h('div', { className: 'sub' }, '点左上「新建」加一个关键词、商品或卖家，再跑第一轮采集'))),
            h('div', { className: 'xhy-box' }, h('div', { className: 'xhy-empty' },
              '对象库是空的。先建一个研究对象——关键词看市场、商品看对手、卖家看铺货节奏。')))
        }
        if (!current) {
          return h('div', { className: 'xhy-panel', key: 'p' },
            h('div', { className: 'xhy-empty' }, '在左边选一个研究对象'))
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
                onClick: () => setModal({
                  mode: 'edit',
                  form: {
                    id: current.id,
                    name: current.name || '',
                    type: current.type || 'keyword',
                    cadence: current.cadence || 'manual',
                    note: current.note || '',
                  },
                }),
              }, '编辑'),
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
          renderExplodePreview(),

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

      /** AI 拆词预览：候选词 + 供给量 + 勾选 */
      function renderExplodePreview() {
        if (!explodePreview) return null
        const pv = explodePreview
        const toggle = (idx) => {
          setExplodePreview((cur) => {
            if (!cur) return cur
            const items = cur.items.map((it, i) => (i === idx ? { ...it, checked: !it.checked } : it))
            return { ...cur, items }
          })
        }
        const setWord = (idx, word) => {
          setExplodePreview((cur) => {
            if (!cur) return cur
            const items = cur.items.map((it, i) => (i === idx ? { ...it, word } : it))
            return { ...cur, items }
          })
        }
        const checkedCount = pv.items.filter((it) => it.checked && String(it.word || '').trim()).length
        return h(React.Fragment, null,
          h('div', { className: 'xhy-scrim', onClick: () => setExplodePreview(null) }),
          h('div', { className: 'xhy-modal', role: 'dialog', 'aria-label': 'AI 拆词确认', style: { width: 'min(560px,94vw)' } },
            h('div', { className: 'mhd' },
              'AI 拆出的搜索词',
              h('div', { className: 'sub' },
                `${pv.core}${pv.buyer ? ' · ' + pv.buyer : ''}`,
                h('div', { style: { marginTop: '4px' } }, '勾选要建的对象；没查到商品的会自动不建议勾。可以直接改词。'))),
            h('div', { className: 'mbd' },
              pv.items.map((it, i) =>
                h('label', { key: i, className: `xhy-cand${it.ok ? '' : ' bad'}` },
                  h('input', {
                    type: 'checkbox',
                    checked: Boolean(it.checked),
                    disabled: pv.busy,
                    onChange: () => toggle(i),
                  }),
                  h('div', { className: 'body' },
                    h('input', {
                      className: 'word',
                      value: it.word,
                      disabled: pv.busy,
                      onChange: (ev) => setWord(i, ev.target.value),
                    }),
                    h('div', { className: 'meta' },
                      it.ok
                        ? h('span', { className: 'ok' }, `有货 · ${it.count} 条${it.supply ? ` · 供给 ${int(it.supply)}` : ''}${it.source === 'history' ? '（历史）' : ''}`)
                        : h('span', { className: 'no' }, it.note || '没查到商品'),
                      it.exists ? h('span', { className: 'have' }, '已在列表') : null),
                    it.reason ? h('div', { className: 'why' }, it.reason) : null)))),
            h('div', { className: 'mft' },
              h('button', { type: 'button', className: 'xhy-btn', disabled: pv.busy, onClick: () => setExplodePreview(null) }, '取消'),
              h('button', {
                type: 'button',
                className: 'xhy-btn primary',
                disabled: pv.busy || checkedCount === 0,
                onClick: () => confirmExplode(),
              }, pv.busy ? '创建中…' : `建立 ${checkedCount} 个对象`))))
      }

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
              h('div', { className: 'va-head-sub', title: current ? current.name : '' },
                current ? `当前：${current.name}` : '未选研究对象')),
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
            h('div', { className: 'va-welcome' },
              h('div', { className: 'va-welcome-title' }, '闲鱼猎手 · AI 助手'),
              h('div', { className: 'va-welcome-text' },
                current
                  ? `当前看的是「${current.name}」。可以问它值不值得上、定多少钱、和相邻赛道比怎么样；回答只引用真实数据。`
                  : '先选一个研究对象，它可以结合真实快照回答值不值得上、定多少钱、和相邻赛道比怎么样。'),
              h('div', { className: 'va-chips' },
                ASK_CHIPS.map((c) => h('button', {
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

      function renderModal() {
        if (!confirmDel) return null
        const s = confirmDel.subject
        return h(
          React.Fragment,
          null,
          h('div', { className: 'xhy-scrim', key: 'sc', onClick: () => setConfirmDel(null) }),
          h('div', { className: 'xhy-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': '确认删除', key: 'md' },
            h('div', { className: 'mhd' },
              '删除研究对象？',
              h('div', { className: 'sub' }, `「${s.name}」会被移出列表；已采集的快照不会删除，只是不再显示。`)),
            h('div', { className: 'mft' },
              h('button', { type: 'button', className: 'xhy-btn', onClick: () => setConfirmDel(null) }, '取消'),
              h('button', { type: 'button', className: 'xhy-btn danger', onClick: () => deleteSubject(s) }, '确认删除'))),
        )
      }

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

      function renderForm() {
        if (!modal) return null
        const form = modal.form
        const set = (patch) => setModal(Object.assign({}, modal, { form: Object.assign({}, form, patch) }))
        return h(
          React.Fragment,
          null,
          h('div', { className: 'xhy-scrim', key: 'sc', onClick: () => setModal(null) }),
          h('div', { className: 'xhy-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': '研究对象', key: 'md' },
            h('div', { className: 'mhd' },
              modal.mode === 'edit' ? '编辑研究对象' : '新建研究对象',
              modal.mode === 'new'
                ? h('div', { className: 'sub' },
                    '可以输入一个短关键词（如「小红书下载」），也可以直接描述需求（如「能自动回复买家的闲鱼工具」）——后者会由 AI 拆成多个词并分别建对象。')
                : null),
            h('div', { className: 'mbd' },
              h('label', { className: 'xhy-field' },
                h('label', null, '名称 / 需求描述'),
                h('input', {
                  value: form.name,
                  autoFocus: true,
                  placeholder: '短词：小红书下载 ｜ 或一句话：能自动回复买家的闲鱼工具',
                  onChange: (ev) => set({ name: ev.target.value }),
                  onKeyDown: (ev) => {
                    if (ev.key === 'Enter') saveSubject(form)
                  },
                })),
              h('label', { className: 'xhy-field' },
                h('label', null, '类型'),
                h('select', { value: form.type, onChange: (ev) => set({ type: ev.target.value }) },
                  h('option', { value: 'keyword' }, '关键词'),
                  h('option', { value: 'item' }, '商品'),
                  h('option', { value: 'seller' }, '卖家'))),
              h('label', { className: 'xhy-field' },
                h('label', null, '采集方式'),
                h('select', { value: form.cadence, onChange: (ev) => set({ cadence: ev.target.value }) },
                  h('option', { value: 'manual' }, '手动（点了才采）'),
                  h('option', { value: 'daily' }, '每天一次'),
                  h('option', { value: '6h' }, '每 6 小时'))),
              h('label', { className: 'xhy-field' },
                h('label', null, '备注（可选）'),
                h('input', {
                  value: form.note,
                  placeholder: '自己看得懂的说明，比如「对标头部 5 元档」',
                  onChange: (ev) => set({ note: ev.target.value }),
                }))),
            h('div', { className: 'mft' },
              h('button', { type: 'button', className: 'xhy-btn', onClick: () => setModal(null) }, '取消'),
              h('button', { type: 'button', className: 'xhy-btn primary', onClick: () => saveSubject(form) }, '保存'))),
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
          h('div', { className: 'xhy-body', key: 'body' }, renderRail(), renderMain(), renderAside()),
          renderModal(),
          renderForm(),
          renderDrawer(),
          renderLoginModal(),
          toastMsg ? h('div', { className: 'xhy-toast', key: 'toast', role: 'status' }, toastMsg) : null,
        ),
        h('style', { key: 'assist-css' }, ASSIST_CSS),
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

