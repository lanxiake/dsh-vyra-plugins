// 「用户画像」页（`profile`）—— 微信 Live 的**第一页**，也是缺省页。
//
// ## 版式与交互对齐 WeFlow（`app/src/pages/ProfilePage.tsx`）
//
// ```
// ┌ 用户画像                                              [刷新] [预览我的画像] [生成我的画像] ┐
// │ 用本地统计和真实原话整理出「说话习惯、常聊话题」……（一句话说明）                            │
// ├───────────────────────┬──────────────────────────────────────────────────────┤
// │ 画像（N）             │ 预览态： 预览：<名字>        [丢弃] [保存]              │
// │  我的画像 · 今天      │ ┌──────────────────────────────────────────────────┐ │
// │  张三     · 5 天前    │ │ <pre> 预览内容（只读）</pre>                        │ │
// │  （空态）还没有画像   │ └──────────────────────────────────────────────────┘ │
// │ ┌ 批量生成 ─────────┐ │ 编辑态： <名字>      [预览生成] [删除] [保存]          │
// │ │ 🔍 搜索联系人或群 │ │ ┌──────────────────────────────────────────────────┐ │
// │ │ ☐ 张三 / ☐ 某群   │ │ │ <textarea> 可编辑正文</textarea>                   │ │
// │ │ [生成选中(N)] [清空]│ │ └──────────────────────────────────────────────────┘ │
// │ └───────────────────┘ │ 空态：选一份画像                                     │
// └───────────────────────┴──────────────────────────────────────────────────────┘
// ```
//
// ## 两条数据事实决定了「生成」不是一步
//
//   1. **画像是模型写出来的**：`distill.generate` 只负责开一个 DSH 会话、把「读统计 → 写
//      Markdown → 落盘」那段话投进去（`lib/live/distill-prompt.js`）。**它不回正文。**
//   2. 所以「生成」之后页面要做的是**等那份文件出现**：轮询 `distill.list`，直到这个 scope
//      的更新时间比开始时新（或超时如实说没等到）。批量生成就是把这个过程**一个接一个**做
//      下去，进度条上写 `第 i/N`。
//
// 没有 `distill.generateBatch` 这样的后端 op：一次点击生成 N 份，不该为此发明一套后端任务表
// （与「取消」一起会牵出任务中心、并发上限、断点续跑……）。前端的循环 + 一条进度文本就够了，
// 而且用户随时能点「停止」——那只是不再派下一份，已经派出去的会话照常在 DSH 里跑完。
//
// ## 两条不能踩的线（与其它页同一条）
//
//   - **失败不许伪装成空结果**：`distill.list` 读不到时画 `FailureReport`（「读不到」），
//     只有它真的回「0 份」才说「还没有画像」；
//   - **保存是显式的一步**：预览态（`preview`）里那份正文**一个字都没落盘**，只有点了
//     「保存」才调 `distill.save`。编辑态里没改过时「保存」是灰的（`dirty`）。
import { h, useCallback, useEffect, useRef, useState } from '../../react.js'
import * as api from '../../api.js'
import { FailureReport } from '../../report.js'
// 第二轮反馈第 8 条：这一页不画账号行（换号只在面板顶栏右上角），只用 `useAccount()` 取号。
import { useAccount } from '../../components/account-bar.js'
import { Avatar } from '../../components/avatar.js'
import { personName, UNNAMED } from '../../components/person-row.js'
import { settle, useRefState } from '../../state.js'

/** 画像清单的一个空状态（`null` = 还没读到；不是「0 份」）。 */
const INITIAL_LIST = { status: 'idle', profiles: [], dir: '', error: null }
const INITIAL_PICKED = { scope: '', status: 'idle', content: '', updated: '', stale: false, error: null }
/** 批量面板：折叠着、没搜词、一个都没勾、没在跑。 */
const INITIAL_BATCH = { open: false, keyword: '', picked: [], running: false, index: 0, total: 0, line: '', done: null }

/** 本人在画像清单里永远是第一行（`wechat_core.profile_list` 的排序规则同一条）。 */
const SELF_SCOPES = new Set(['self', 'me', '我', '本人'])

/**
 * 「等模型写完」的轮询口径。
 *
 * 一份画像要模型读一遍统计（全量扫描，几百毫秒到几秒），再写一段 Markdown——真机上通常
 * 十几秒到一分钟。`WAIT_TIMEOUT_MS` 是**最多等多久**，不是「多久一定能好」：超时之后页面
 * 如实说「还没等到」，并把会话 id 交出去（用户可以去 DSH 里看它卡在哪）。
 */
const WAIT_POLL_MS = 2_000
const WAIT_TIMEOUT_MS = 180_000

/** 批量面板里最多列多少行（搜索能缩小范围；更多的时候明说「还有 N 个」）。 */
const CANDIDATE_LIMIT = 80

function isSelf(scope) {
  return SELF_SCOPES.has(String(scope ?? ''))
}

/** 一行画像的显示名：本人说「我」，其余就是 scope（好友/群的 wxid 或名字）。 */
export function profileLabel(row) {
  const scope = String(row?.scope ?? '')
  if (isSelf(scope)) return '我'
  // **绝不再把 wxid 当名字显示**（用户第 4 条）。
  // `distill.list` 的每一行里如果有 `name` / `displayName` / `remark`，就用它；
  // 都没有才说「未命名」，wxid 只留在 title 与副标题里。
  // 之前这里直接 `return scope`，于是画像列表显示的全是 `wxid_xxxx`。
  const named = personName({ ...row, scope })
  if (named !== UNNAMED) return named
  return UNNAMED
}

/** 「多久没更新」：有 `age_days` 就说天数，没有就原样给更新时间（不猜）。 */
export function profileAge(row) {
  const age = row?.age_days
  if (typeof age === 'number' && Number.isFinite(age)) {
    if (age < 1) return '今天更新'
    return `${Math.round(age)} 天前更新`
  }
  const updated = String(row?.updated ?? '')
  return updated ? `${updated} 更新` : '不知道什么时候更新的'
}

/**
 * 「多久没更新」的短写法（WeFlow 列表里那一行 `· 5 天前`）。
 * 没有时间就说「时间未知」——**不编一个「刚刚」**。
 */
export function profileAgeShort(row) {
  const age = row?.age_days
  if (typeof age === 'number' && Number.isFinite(age)) {
    if (age < 1) return '今天'
    return `${Math.round(age)} 天前`
  }
  const updated = String(row?.updated ?? '').trim()
  return updated ? updated.slice(0, 10) : '时间未知'
}

/** 画像清单 → 本页要用的形状（`profiles` 永远只看数组，别的形状一律当成「读到了但为空」）。 */
export function profilesOf(answer) {
  const rows = Array.isArray(answer?.profiles) ? answer.profiles : []
  const profiles = rows
    .filter((row) => row && typeof row === 'object')
    .map((row) => ({
      scope: String(row.scope ?? ''),
      rel: String(row.rel ?? ''),
      updated: String(row.updated ?? ''),
      age_days: typeof row.age_days === 'number' ? row.age_days : null,
      stale: row.stale === true,
      bytes: Number.isFinite(row.bytes) ? row.bytes : null,
      // **名字必须带出来**（用户第 1 条：画像列表显示「未命名」而不是人名）。
      // Host 侧的 `distill.list` 已经用通讯录把 `name` 补上了；以前这里逐字段重建对象时
      // 把它丢掉了，于是 `profileLabel` 拿不到名字、只能报「未命名」——数据一直都在，
      // 是这一层把它吃了。同时留上备注/昵称两个别名，`personName` 会依次尝试。
      name: typeof row.name === 'string' ? row.name : '',
      remark: typeof row.remark === 'string' ? row.remark : '',
      nickname: typeof row.nickname === 'string' ? row.nickname : '',
      displayName: typeof row.displayName === 'string' ? row.displayName : '',
    }))
    .filter((row) => row.scope !== '' || row.rel !== '')
  // 本人置顶，其余按更新时间新→旧（`updated` 是 `YYYY-MM-DD HH:MM:SS`，字符串比较就是时间比较）。
  profiles.sort((a, b) => {
    const left = isSelf(a.scope) ? 0 : 1
    const right = isSelf(b.scope) ? 0 : 1
    if (left !== right) return left - right
    if (a.updated === b.updated) return 0
    return a.updated < b.updated ? 1 : -1
  })
  return { profiles, dir: String(answer?.dir ?? '') }
}

/**
 * 画像正文去掉第一行时间戳注释（`<!-- wechat-distill scope=… updated=… -->`）再显示：
 * 那一行已经由右边那块「更新时间」说了，留在正文里只是噪音。**只去这一行**，其余原文不动。
 */
export function profileBody(content) {
  return String(content ?? '').replace(/^<!--[\s\S]*?-->\s*/u, '')
}

/**
 * 编辑用的正文：**只去末尾换行**。
 *
 * 为什么编辑态不用 `profileBody`：保存时侧车会覆盖整个文件并重新写文件头，而编辑框里看不到
 * 那一行。如果这里把注释也去掉，用户打开一份没改过的画像就会看到「保存」亮着（`dirty`），
 * 点一下等于把文件头删掉重写一遍。注释留在框里、用户想改也能改——白盒就是这个意思。
 */
export function editableBody(content) {
  return String(content ?? '').replace(/\s+$/u, '')
}

/** 点一行（或填进预览）之后，右边显示的名字：「我的画像」或那个会话。 */
export function paneTitle(scope) {
  if (isSelf(scope)) return '我的画像'
  const text = String(scope ?? '')
  return text || '（未命名）'
}

/** 批量面板的候选行：`scope` + 显示名 + 是不是群。勾选状态只认 `scope`。 */
export function batchCandidates(sessions, keyword, limit = CANDIDATE_LIMIT) {
  const query = String(keyword ?? '').trim().toLowerCase()
  const rows = (Array.isArray(sessions) ? sessions : [])
    .filter((row) => row && typeof row.talker === 'string' && row.talker)
    // 系统会话（公众号的「xxx 会话」占位）不该出现在「给谁做画像」里。
    .filter((row) => !row.talker.toLowerCase().includes('placeholder'))
    .map((row) => ({
      scope: row.talker,
      name: String(row.name || row.talker),
      group: row.talker.endsWith('@chatroom'),
    }))
    .filter((row) => query === '' || row.name.toLowerCase().includes(query) || row.scope.toLowerCase().includes(query))
  return { rows: rows.slice(0, limit), total: rows.length }
}

/** 勾选 → 要发给 `distill.generate` 的目标。本人那一份用 `self`（与画像清单同一个 scope）。 */
export function batchTarget(scope) {
  return isSelf(scope) ? 'self' : String(scope)
}

/**
 * 生成之后「等它写出来」要用到的两份清单：开始那一刻的更新时间、以及与生成目标对应的 scope。
 *
 * 对应不上的时候（侧车回的是文件名归一过的 scope，比如 wxid 大小写）就退一步按**更新时间**
 * 判断：只要这一份在开始时不存在、而现在出现了，就算写完。
 */
export function profileStamp(profiles, scope) {
  const rows = Array.isArray(profiles) ? profiles : []
  const wanted = String(scope ?? '').toLowerCase()
  const hit = rows.find((row) => String(row.scope ?? '').toLowerCase() === wanted)
  return hit ? String(hit.updated ?? '') : ''
}

/**
 * 这一份是不是「比开始时新」（= 模型已经把它写完了）。
 *
 * `before` 是开始时的更新时间（空串 = 开始时没有这一份）。两份都要看：`updated` 变新说明
 * 重写了；`bytes` 变化说明内容变了（同一秒内写完时时间戳可能一样）。
 */
export function becameFresh(profiles, scope, before) {
  const rows = Array.isArray(profiles) ? profiles : []
  const wanted = String(scope ?? '').toLowerCase()
  const row = rows.find((item) => String(item.scope ?? '').toLowerCase() === wanted)
  if (!row) return false
  const stamp = String(row.updated ?? '')
  if (!stamp) return false
  if (!before) return true
  return stamp > String(before)
}

// ---------------------------------------------------------------------------
// 页面
// ---------------------------------------------------------------------------

export function Component() {
  const account = useAccount()

  const [rawList, setList] = useState(undefined)
  const list = settle(rawList, INITIAL_LIST)

  const [rawPicked, setPicked] = useState(undefined)
  const picked = settle(rawPicked, INITIAL_PICKED)

  // 编辑框里的这一份（**与 `picked.content` 分开**：前者是用户还没存下的字，后者是磁盘上的）。
  const [draft, setDraft] = useState({ scope: '', text: '', saved: '' })
  // 预览态：`{ scope, title, content, note }`——**一个字都没落盘**，要用户确认才保存。
  const [preview, setPreview] = useState(null)
  // 所有在途的动作用一个字符串表示（`loading` / `saving` / `deleting` / `generating:<scope>`）。
  const [busy, setBusy] = useState('')
  // 一句结论（成功 / 失败各一种颜色），不是失败块——失败块留给「读不到这一整页」。
  const [notice, setNotice] = useState(null)
  // 删除的二次确认：先问，再删（删了连 `.prev` 一起没，不可恢复）。
  const [confirm, setConfirm] = useState(null)
  const [batch, setBatch] = useState(INITIAL_BATCH)
  // 会话清单（批量生成的候选）。与「生成本身」无关，失败了只说这一块读不到。
  const [sessions, setSessions] = useState({ status: 'idle', rows: [], error: null })

  // 卸载之后到的答复一律丢掉：面板换页会把这一页卸掉，迟到的答复不该再写状态。
  const alive = useRefState(true)
  useEffect(() => () => {
    alive.current = false
  }, [])

  /**
   * 「这一份的读取」的代际号：连点两份时，后点的赢。
   *
   * 没有它就会出现「点了 B、右边显示 A 的正文」——两边的答复都可能晚到，而状态只有一个槽位。
   */
  const openSeq = useRefState(0)

  const mounted = () => alive.current !== false

  const loadList = useCallback(async ({ quiet } = {}) => {
    if (!quiet) setList({ status: 'loading', profiles: list.profiles, dir: list.dir, error: null })
    try {
      const answer = await api.distillList()
      if (!mounted()) return null
      const { profiles, dir } = profilesOf(answer)
      setList({ status: 'ready', profiles, dir, error: null })
      return profiles
    } catch (err) {
      if (!mounted()) return null
      // 读不到 ≠ 没有：`status: 'error'` 让下面画失败块，而不是「还没有画像」。
      setList({ status: 'error', profiles: [], dir: '', error: err })
      return null
    }
  }, [list.dir, list.profiles])

  const loadSessions = useCallback(async () => {
    if (!account.active) {
      setSessions({ status: 'idle', rows: [], error: null })
      return
    }
    setSessions({ status: 'loading', rows: [], error: null })
    try {
      // `unread.list` 与聊天页同一条补强：会话表自己也可能带未读数，谁大用谁。
      const rows = await api.sessions(account.active)
      if (!mounted()) return
      setSessions({ status: 'ready', rows: Array.isArray(rows) ? rows : [], error: null })
    } catch (err) {
      if (!mounted()) return
      setSessions({ status: 'error', rows: [], error: err })
    }
  }, [account.active])

  const openProfile = useCallback(async (scope) => {
    const wanted = String(scope ?? '')
    if (!wanted) return
    const seq = (openSeq.current ?? 0) + 1
    openSeq.current = seq
    setPicked({ scope: wanted, status: 'loading', content: '', updated: '', stale: false, error: null })
    setPreview(null)
    setConfirm(null)
    try {
      const answer = await api.distillGet(wanted)
      if (!mounted() || openSeq.current !== seq) return
      const content = String(answer?.content ?? '')
      setPicked({
        scope: wanted,
        status: 'ready',
        content,
        updated: String(answer?.updated ?? ''),
        stale: answer?.stale === true,
        error: null,
      })
      setDraft({ scope: wanted, text: editableBody(content), saved: editableBody(content) })
    } catch (err) {
      if (!mounted() || openSeq.current !== seq) return
      setPicked({ scope: wanted, status: 'error', content: '', updated: '', stale: false, error: err })
      setDraft({ scope: wanted, text: '', saved: '' })
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    let live = true
    void (async () => {
      try {
        const answer = await api.distillList({ signal: controller.signal })
        // **卸载之后到的答复一律丢掉**（`live`，不只是 `aborted`）：面板换页会把这一页卸掉，
        // 而一次迟到的答复仍然会落进槽位。渲染冒烟里所有页面共用同一套槽位，一次迟到的
        // `distill.list` 失败就会把别的页面判成「读不到」——那是测试的放大器，但它指向的
        // 也是真事：卸载之后不该再写状态。
        if (!live || controller.signal.aborted) return
        const { profiles, dir } = profilesOf(answer)
        setList({ status: 'ready', profiles, dir, error: null })
      } catch (err) {
        if (!live || err?.name === 'AbortError') return
        setList({ status: 'error', profiles: [], dir: '', error: err })
      }
    })()
    return () => {
      live = false
      controller.abort()
    }
  }, [])

  // 批量面板第一次展开时读一次会话清单（不展开就不打这条请求：能看画像的人不一定在看会话）。
  useEffect(() => {
    if (!batch.open || sessions.status !== 'idle') return
    void loadSessions()
  }, [batch.open, sessions.status, loadSessions])

  const accountError = account.status === 'error' ? (account.error?.message ?? String(account.error)) : null
  // 批量生成的基线：点「生成选中」那一刻的清单（`list.profiles` 每次都可能是新数组，
  // 直接进依赖数组会让这两个回调每一轮都换身份——渲染冒烟的桩经不起这个）。
  const profiles = list?.profiles ?? []

  const notify = (text, tone = 'ok') => setNotice({ text, tone })

  /** 保存整篇正文 → 写盘成功之后重新读清单（「几天前」和排序都跟着变）。 */
  const save = useCallback(async (scope, content) => {
    setBusy('saving')
    setConfirm(null)
    try {
      const saved = await api.distillSave({ scope, content })
      if (!mounted()) return false
      notify(`已保存${saved?.path ? `：${saved.path}` : ''}`)
      await loadList({ quiet: true })
      return true
    } catch (err) {
      if (mounted()) notify(String(err?.message ?? err), 'error')
      return false
    } finally {
      if (mounted()) setBusy('')
    }
  }, [loadList])

  const savePreview = useCallback(async () => {
    if (!preview) return
    const ok = await save(preview.scope, preview.content)
    if (!ok || !mounted()) return
    setPreview(null)
    await openProfile(preview.scope)
  }, [preview, save, openProfile])

  const saveDraft = useCallback(async () => {
    if (!draft.scope) return
    const ok = await save(draft.scope, draft.text)
    if (!ok) return
    setDraft((current) => (current.scope === draft.scope ? { ...current, saved: current.text } : current))
    setPicked((current) => (current.scope === draft.scope ? { ...current, content: draft.text } : current))
  }, [draft, save])

  const remove = useCallback(async (scope) => {
    setBusy('deleting')
    setConfirm(null)
    try {
      const answer = await api.distillClear(scope)
      if (!mounted()) return
      const removed = Array.isArray(answer?.removed) ? answer.removed : []
      // `removed: []` = 本来就没有：那不是「已删除」，说清楚是哪一种。
      notify(removed.length > 0 ? '已删除（上一版备份一起删掉了）' : '本来就没有这一份，什么都没删')
      if (picked.scope === scope || draft.scope === scope) {
        setPicked(INITIAL_PICKED)
        setDraft({ scope: '', text: '', saved: '' })
      }
      if (preview && preview.scope === scope) setPreview(null)
      await loadList({ quiet: true })
    } catch (err) {
      if (mounted()) notify(String(err?.message ?? err), 'error')
    } finally {
      if (mounted()) setBusy('')
    }
  }, [draft.scope, loadList, picked.scope, preview])

  /**
   * 生成**一份**，并等它写出来。
   *
   * `before` 是开始时这一份的更新时间：轮询到更新时间变新（或从「没有」变成「有」）就算写完。
   * `signal.aborted` 只影响「还等不等」——派出去的会话照常在 DSH 里跑完。
   *
   * 返回值是这一份的结论，批量生成拿它去填进度条：
   *   `{ scope, ok: true }` / `{ scope, ok: false, error }`。
   */
  const generateOne = useCallback(async (scope, { before, signal } = {}) => {
    const label = paneTitle(scope)
    try {
      const answer = await api.distillGenerate(account.active, { scope })
      if (!mounted()) return { scope, ok: false, cancelled: true }
      if (signal?.aborted) return { scope, ok: false, cancelled: true }
      const started = Date.now()
      for (;;) {
        if (signal?.aborted) return { scope, ok: false, cancelled: true }
        if (Date.now() - started > WAIT_TIMEOUT_MS) {
          return {
            scope,
            ok: false,
            error: `「${label}」还没写完（等了 ${Math.round(WAIT_TIMEOUT_MS / 1000)} 秒）：会话 ${answer?.sessionId || '（未知）'} 还在 DSH 里跑，可以过一会儿点「刷新」看看`,
          }
        }
        await new Promise((resolve) => setTimeout(resolve, WAIT_POLL_MS))
        if (signal?.aborted) return { scope, ok: false, cancelled: true }
        let rows = []
        try {
          const listed = await api.distillList()
          if (!mounted()) return { scope, ok: false, cancelled: true }
          const shape = profilesOf(listed)
          rows = shape.profiles
          setList({ status: 'ready', profiles: rows, dir: shape.dir, error: null })
        } catch {
          // 轮询失败不算这一份失败：下一轮再试（真的等不到会走上面的超时）。
          continue
        }
        if (becameFresh(rows, scope, before)) return { scope, ok: true }
      }
    } catch (err) {
      return { scope, ok: false, error: String(err?.message ?? err) }
    }
  }, [account.active])

  /** 页头「生成我的画像」：派一份本人的，然后等它写出来（写出来就打开它）。 */
  const generateSelf = useCallback(async () => {
    setBusy('generating:self')
    setNotice(null)
    const before = profileStamp(list.profiles, 'self')
    const result = await generateOne('self', { before })
    if (!mounted()) return
    setBusy('')
    if (result.ok) {
      notify('「我的画像」写好了')
      await openProfile('self')
    } else if (!result.cancelled) {
      notify(result.error, 'error')
    }
  }, [list.profiles, generateOne, openProfile])

  /** 批量生成：**按顺序**一份一份派、一份一份等；`batch.index` 就是进度 `第 i/N`。 */
  const runBatch = useCallback(async (targets, profiles) => {
    const total = targets.length
    if (total === 0) return
    setNotice(null)
    setBatch((current) => ({ ...current, running: true, index: 0, total, line: '', done: null }))
    const results = []
    // `before` 每轮现取（`profiles` 是这一轮渲染拿到的清单）：上一份写完时清单已经刷新过，
    // 拿一开始那份会把「开始时不存在」错判成「现在出现了」——还没写完的一份就被当成完成。
    for (let index = 0; index < total; index += 1) {
      const scope = targets[index]
      setBatch((current) => ({
        ...current,
        running: true,
        index: index + 1,
        total,
        line: `第 ${index + 1}/${total}：正在生成「${paneTitle(scope)}」…`,
      }))
      const result = await generateOne(scope, { before: profileStamp(profiles, scope) })
      if (!mounted()) return
      results.push(result)
      const failed = results.filter((row) => !row.ok && !row.cancelled).length
      setBatch((state) => ({
        ...state,
        index: index + 1,
        line: result.ok
          ? `第 ${index + 1}/${total}：已生成「${paneTitle(scope)}」`
          : result.cancelled
            ? `第 ${index + 1}/${total}：停在「${paneTitle(scope)}」`
            : `第 ${index + 1}/${total}：「${paneTitle(scope)}」没成 —— ${result.error}`,
        done: failed,
      }))
      if (result.cancelled) break
    }
    const finished = results.length
    const ok = results.filter((row) => row.ok).length
    const bad = results.length - ok
    setBatch((state) => ({
      ...state,
      running: false,
      line: finished === 0 ? '什么都没派出去' : `完成 ${finished} 份：成功 ${ok}，没成 ${bad}`,
    }))
    setBusy('')
    await loadList({ quiet: true })
  }, [generateOne, loadList])

  /** 「生成选中(N)」：先把勾选的目标点出来，有一个都没勾就不发请求。 */
  const generatePicked = useCallback(async () => {
    const targets = batch.picked.map(batchTarget)
    if (targets.length === 0) {
      notify('先勾选要生成的人', 'error')
      return
    }
    setBusy('generating:batch')
    // 基线清单在**点下去那一刻**取：`profiles` 是这一次渲染的，循环里不再变。
    await runBatch(targets, profiles)
  }, [batch.picked, notify, runBatch, profiles])

  return h('div', {
    className: 'wl-profile',
    'data-stage': list.status,
  },
    h(ProfileHeader, {
      list,
      busy,
      onRefresh: () => { void loadList() },
      onPreviewSelf: () => {
        // 「预览我的画像」= 把**磁盘上那一份**放进预览态（不生成、不写盘）。
        // 为什么要它：预览态是「确认之后才写」的那一半；看现有的一份时它就是纯只读的
        // 大字视图，而「生成我的画像」才是去派一个会话（见文件头）。
        setPreview(null)
        void (async () => {
          setBusy('loading')
          try {
            const answer = await api.distillGet('self')
            if (!mounted()) return
            const content = String(answer?.content ?? '')
            if (!content.trim()) {
              notify('还没有「我的画像」：点右边的「生成我的画像」派一份', 'warn')
              return
            }
            setPreview({
              scope: 'self',
              title: '我的画像',
              content,
              note: answer?.updated ? `磁盘上的版本 · ${answer.updated} 更新` : '磁盘上的版本',
            })
          } catch (err) {
            if (mounted()) notify(String(err?.message ?? err), 'error')
          } finally {
            if (mounted()) setBusy('')
          }
        })()
      },
      onGenerateSelf: () => { void generateSelf() },
    }),
    // 第二轮反馈第 8 条：**不画账号行**（换号只在顶栏右上角）；账号读不到的说明仍由
    // 空态里的 `accountError` 说。
    notice ? h(Notice, notice) : null,
    h(ProfileBody, {
      list,
      picked,
      draft,
      preview,
      busy,
      confirm,
      batch,
      sessions,
      accountError,
      accountActive: account.active,
      onPick: openProfile,
      onReload: () => { void loadList() },
      onDraft: setDraft,
      onSaveDraft: () => { void saveDraft() },
      onPreview: () => {
        // 编辑态 → 预览态：把**当前草稿**放进去（还没写盘）。用户确认之后才落盘。
        if (draft.scope) {
          setPreview({
            scope: draft.scope,
            title: paneTitle(draft.scope),
            content: draft.text,
            note: '这一份来自编辑框，**还没保存**',
          })
        } else if (picked.status === 'ready') {
          setPreview({ scope: picked.scope, title: paneTitle(picked.scope), content: picked.content, note: '还没保存' })
        }
      },
      onSavePreview: () => { void savePreview() },
      onDiscardPreview: () => setPreview(null),
      onAskDelete: () => setConfirm(draft.scope || picked.scope || ''),
      onCancelDelete: () => setConfirm(null),
      onConfirmDelete: (scope) => { void remove(scope) },
      onBatchOpen: (open) => setBatch((current) => ({ ...current, open })),
      onBatchKeyword: (keyword) => setBatch((current) => ({ ...current, keyword })),
      onBatchToggle: (scope) => setBatch((current) => {
        const has = current.picked.includes(scope)
        return { ...current, picked: has ? current.picked.filter((row) => row !== scope) : [...current.picked, scope] }
      }),
      onBatchClear: () => setBatch((current) => ({ ...current, picked: [] })),
      onBatchGenerate: () => { void generatePicked() },
      onSessionsRetry: () => { void loadSessions() },
    }))
}

// ---------------------------------------------------------------------------
// 页头：标题 + 一句话说明 + 三颗按钮
// ---------------------------------------------------------------------------

/**
 * 页头。**三颗按钮**与 WeFlow 一致：刷新 / 预览我的画像 / 生成我的画像。
 *
 * 生成中（`busy` 以 `generating:` 开头）按钮文案变「生成中…」并 disabled——与 WeFlow 同一条：
 * 一个正在跑的生成不该被第二次点击再派一份。
 */
export function ProfileHeader({ list, busy, onRefresh, onPreviewSelf, onGenerateSelf }) {
  const generating = String(busy ?? '').startsWith('generating:')
  const refreshing = busy === 'loading'
  const count = list.status === 'ready' ? list.profiles.length : null
  return h('header', { className: 'wl-profile-header' },
    h('div', { className: 'wl-profile-heading' },
      h('h2', { className: 'wl-profile-title' }, '用户画像'),
      h('p', { className: 'wl-profile-subtitle' },
        '用本地统计和真实原话整理出「说话习惯、常聊话题」，Agent 起草回复时会参考。画像是压缩摘要，不是聊天原文。')),
    h('div', { className: 'wl-profile-head-actions' },
      h('button', {
        type: 'button',
        className: 'wl-button',
        disabled: busy !== '',
        title: '重新读一遍画像清单',
        onClick: onRefresh,
      }, refreshing ? '读取中…' : count === null ? '刷新' : `刷新（${count}）`),
      h('button', {
        type: 'button',
        className: 'wl-button',
        disabled: busy !== '',
        title: '把磁盘上的「我的画像」放大看一遍（不生成、不写盘）',
        onClick: onPreviewSelf,
      }, '预览我的画像'),
      h('button', {
        type: 'button',
        className: 'wl-button wl-button-primary',
        disabled: busy !== '',
        title: '派一个 DSH 会话去读统计、写一份新的「我的画像」',
        onClick: onGenerateSelf,
      }, generating ? '生成中…' : '生成我的画像')))
}

/** 一句结论：成功 / 提示 / 失败三种颜色。**不是失败块**（失败块留给「读不到这一整页」）。 */
export function Notice({ text, tone }) {
  return h('div', {
    className: 'wl-profile-notice',
    'data-tone': tone ?? 'ok',
    role: tone === 'error' ? 'alert' : 'status',
  }, h('span', { className: 'wl-profile-notice-text' }, text))
}

// ---------------------------------------------------------------------------
// 正文那一块（左列表 + 右内容）
// ---------------------------------------------------------------------------

/**
 * 正文那一块（与 AI Agent 页的 `ActionsSeat` 同一个做法）：页面用到的回调都是 `useCallback`
 * 的稳定函数，而渲染冒烟的桩从 `page.type` **只展开一层**——不把正文做成本文件产出的组件元素，
 * 冒烟就看不到左列与右边那段原文。冒烟拿到的 `onPick` / `onReload` 与页面上那颗按钮是同一个函数。
 */
export function ProfileBody({
  list,
  picked,
  draft,
  preview,
  busy,
  confirm,
  batch,
  sessions,
  accountError,
  accountActive,
  onPick,
  onReload,
  onDraft,
  onSaveDraft,
  onPreview,
  onDiscardPreview,
  onSavePreview,
  onAskDelete,
  onCancelDelete,
  onConfirmDelete,
  onBatchOpen,
  onBatchKeyword,
  onBatchToggle,
  onBatchClear,
  onBatchGenerate,
  onSessionsRetry,
}) {
  const state = {
    list,
    picked,
    draft: draft ?? { scope: '', text: '', saved: '' },
    preview: preview ?? null,
    busy: busy ?? '',
    confirm: confirm ?? null,
    batch: batch ?? INITIAL_BATCH,
  }
  return h('div', { className: 'wl-profile-body' },
    h('div', { className: 'wl-pane wl-profile-list' },
      h('div', { className: 'wl-profile-list-head' },
        h('span', { className: 'wl-profile-list-count' },
          state.list.status === 'ready' ? `画像（${state.list.profiles.length}）` : '画像')),
      // 「正在读」要说出来（`loading`）。别写成 `loading && profiles.length === 0`：重读时清单里
      // 还留着上一份，那句话会被吞掉，看上去像一块卡住的空面板。
      state.list.status === 'loading'
        ? h('p', { className: 'wl-foot-block-caption' }, '正在读画像清单…')
        : null,
      state.list.status === 'error'
        ? h(FailureReport, {
          error: state.list.error,
          onRetry: onReload,
          retryLabel: '重新读',
          className: 'wl-profile-report',
          title: '读不到画像清单',
        })
        : null,
      state.list.status === 'ready'
        ? (state.list.profiles.length === 0
          ? h(ProfileEmpty, { accountError })
          : h('div', { className: 'wl-rows wl-profile-rows', role: 'list' }, state.list.profiles.map((row) => h(ProfileRow, {
            key: row.scope || row.rel,
            row,
            selected: state.picked.scope === row.scope || state.draft.scope === row.scope,
            onSelect: onPick,
            // 头像要按当前号取（多开时同一个 talker 在两个号里是不同头像）。
            account: accountActive,
          }))))
        : null,
      state.list.status === 'ready' && state.list.profiles.length > 0
        ? h('p', { className: 'wl-foot-block-caption' }, `画像存在「${state.list.dir || '~/.lumii/wechat-distill/'}」，是白盒 Markdown，可以手动改。`)
        : null,
      h(BatchPanel, {
        batch: state.batch,
        sessions,
        // 头像要按号取（多开时同一个人在两个号里是两张图）。
        // 这一层里「当前账号字符串」的名字就是 `accountActive`（见上面 `ProfileRow` 的
        // `account: accountActive`），没有别的 `account` 变量可用。
        account: accountActive,
        accountActive,
        busy: state.busy,
        onOpen: onBatchOpen,
        onKeyword: onBatchKeyword,
        onToggle: onBatchToggle,
        onClear: onBatchClear,
        onGenerate: onBatchGenerate,
        onRetry: onSessionsRetry,
      })),
    h('div', { className: 'wl-pane wl-profile-view' },
      h(ProfileView, {
        ...state,
        onDraft,
        onSaveDraft,
        onPreview,
        onDiscardPreview,
        onSavePreview,
        onAskDelete,
        onCancelDelete,
        onConfirmDelete,
        onPick,
      })))
}

/** 左列一行。 */
export function ProfileRow({ row, selected, onSelect, account }) {
  return h('div', {
    className: `wl-row wl-profile-row${selected ? ' wl-profile-row-on' : ''}`,
    role: 'listitem',
    'data-scope': row.scope,
    'data-selected': selected ? 'true' : undefined,
    'data-stale': row.stale ? 'true' : undefined,
    tabIndex: 0,
    title: row.scope,
    onClick: () => onSelect(row.scope),
    onKeyDown: (event) => {
      if (event?.key === 'Enter' || event?.key === ' ') onSelect(row.scope)
    },
  },
    // 头像（用户第 4 条）：画像列表每行都要有微信头像，不是只有名字。
    // `self` 那份用**本机账号**的头像（tooler 就是当前 wxid），其它用会话 talker。
    // 取不到图时 `Avatar` 自己退化成名字首字，不会留白。
    h(Avatar, {
      talker: row.scope === 'self' ? (account ?? null) : row.scope,
      account: account ?? undefined,
      name: profileLabel(row),
      size: 32,
      shape: 'rounded',
      className: 'wl-profile-avatar',
    }),
    h('span', { className: 'wl-conv-main' },
      h('span', { className: 'wl-conv-head' },
        h('span', { className: 'wl-conv-name' }, profileLabel(row)),
        row.stale ? h('span', { className: 'wl-profile-stale' }, '该更新了') : null),
      h('span', { className: 'wl-foot-block-caption' }, profileAge(row))))
}

/** 一份都没有：说清「怎么生成」（这一页现在自己就能生成，不再把人赶去设置页）。 */
export function ProfileEmpty({ accountError }) {
  return h('div', { className: 'wl-empty wl-profile-empty' },
    h('p', { className: 'wl-empty-text' }, '还没有生成过画像'),
    h('p', { className: 'wl-empty-hint' },
      '左上角「生成我的画像」先生成你本人的；下面的「批量生成」可以挑几个好友或群一次做出来。'),
    // 账号清单读不到时说清是哪一步出了错——别让「还没有画像」看起来像「微信里没人」。
    accountError ? h('p', { className: 'wl-empty-hint' }, '另外：现在读不到本机微信账号，上面的账号行写了原因。') : null)
}

// ---------------------------------------------------------------------------
// 左列下半：批量生成
// ---------------------------------------------------------------------------

/**
 * 批量生成（WeFlow 的「批量生成」折叠面板）。
 *
 * 三块：搜索框 → 候选多选（checkbox，勾中的行高亮）→ 底部「生成选中(N)」+「清空」。
 * 生成中面板锁住（不能再改勾选，也不能再点一次生成），进度写在按钮下面一行：`第 i/N`。
 *
 * **不画「取消」按钮**：派出去的会话照常在 DSH 里跑完，一个「取消」按下去什么也停不住，
 * 只会让人以为画像没写。要停的时候用户自己切走这一页就行——循环读到卸载就不再派下一份。
 */
export function BatchPanel({ batch, sessions, account, accountActive, busy, onOpen, onKeyword, onToggle, onClear, onGenerate, onRetry }) {
  const state = batch ?? INITIAL_BATCH
  const running = state.running === true
  const picked = Array.isArray(state.picked) ? state.picked : []
  const { rows, total } = batchCandidates(sessions?.rows, state.keyword)
  const generating = String(busy ?? '').startsWith('generating:')
  const locked = running || generating
  return h('div', { className: 'wl-profile-batch', 'data-open': state.open ? 'true' : 'false' },
    h('button', {
      type: 'button',
      className: 'wl-profile-batch-toggle',
      'aria-expanded': state.open ? 'true' : 'false',
      onClick: () => onOpen(!state.open),
    },
      h('span', { className: 'wl-profile-batch-toggle-label' },
        state.open ? '▾ 批量生成' : '▸ 批量生成'),
      picked.length > 0 ? h('span', { className: 'wl-profile-batch-count' }, `已选 ${picked.length}`) : null),
    state.open
      ? h('div', { className: 'wl-profile-batch-body' },
        h('input', {
          className: 'wl-search-input',
          type: 'search',
          value: state.keyword ?? '',
          placeholder: '搜索联系人或群',
          disabled: locked,
          'aria-label': '搜索联系人或群',
          onChange: (event) => onKeyword(event.target.value),
        }),
        h('div', { className: 'wl-profile-batch-list', role: 'group', 'aria-label': '选择要生成画像的人' },
          !accountActive
            ? h('p', { className: 'wl-foot-block-caption' }, '先去「聊天」页加载一次会话。')
            : sessions?.status === 'loading' || sessions?.status === 'idle'
              ? h('p', { className: 'wl-foot-block-caption' }, '正在读会话清单…')
              : sessions?.status === 'error'
                ? h('div', { className: 'wl-profile-batch-fail' },
                  h('p', { className: 'wl-foot-block-caption' }, `读不到会话清单：${String(sessions.error?.message ?? sessions.error)}`),
                  h('button', { type: 'button', className: 'wl-button', onClick: onRetry }, '重新读'))
                : rows.length === 0
                  ? h('p', { className: 'wl-foot-block-caption' }, (state.keyword ?? '').trim()
                    ? `没有叫「${state.keyword}」的会话`
                    : '先去「聊天」页加载一次会话。')
                  : h('div', { className: 'wl-profile-batch-items' }, rows.map((row) => {
                    const on = picked.includes(row.scope)
                    return h('label', {
                      key: row.scope,
                      className: 'wl-profile-batch-item',
                      'data-checked': on ? 'true' : undefined,
                      title: row.scope,
                    },
                      h('input', {
                        type: 'checkbox',
                        checked: on,
                        disabled: locked,
                        onChange: () => onToggle(row.scope),
                      }),
                      // 头像（用户第 1 条：「下方批量生成的好友列表也需要展示其头像」）。
                      // 与通讯录、会话列表用同一个共用件：给 `talker` 就出真图，
                      // 取不到时组件自己退化成名字首字——这里不另写一套降级逻辑。
                      h(Avatar, {
                        talker: row.scope,
                        account: account,
                        name: row.name,
                        size: 24,
                        shape: row.group ? 'square' : 'rounded',
                        className: 'wl-profile-batch-avatar',
                      }),
                      h('span', { className: 'wl-profile-batch-item-name' }, row.name),
                      row.group ? h('span', { className: 'wl-profile-batch-item-tag' }, '群') : null)
                  })),
          total > rows.length
            ? h('p', { className: 'wl-foot-block-caption' }, `还有 ${total - rows.length} 个匹配项，输入关键词缩小范围`)
            : null),
        h('div', { className: 'wl-profile-batch-actions' },
          h('button', {
            type: 'button',
            className: 'wl-button wl-button-primary',
            disabled: locked || picked.length === 0,
            onClick: onGenerate,
          }, running ? `生成中（${state.index}/${state.total}）` : `生成选中（${picked.length}）`),
          h('button', {
            type: 'button',
            className: 'wl-button',
            disabled: locked || picked.length === 0,
            onClick: onClear,
          }, '清空')),
        state.line
          ? h('p', {
            className: 'wl-profile-batch-progress',
            role: 'status',
            'data-tone': state.running ? 'busy' : (state.done > 0 ? 'error' : 'ok'),
          }, state.line)
          : null)
      : null)
}

// ---------------------------------------------------------------------------
// 右列：三种态（预览 / 编辑 / 空）+ 删除确认
// ---------------------------------------------------------------------------

/**
 * 右列那三块。顺序即优先级：**预览态压过编辑态**（正在确认一份新内容时，底下的旧正文不该
 * 抢眼）；编辑态压过空态。
 */
export function ProfileView({
  picked,
  draft,
  preview,
  busy,
  confirm,
  onDraft,
  onSaveDraft,
  onPreview,
  onDiscardPreview,
  onSavePreview,
  onAskDelete,
  onCancelDelete,
  onConfirmDelete,
  onPick,
}) {
  const view = preview
    ? h(ProfilePreview, { preview, busy, onDiscard: onDiscardPreview, onSave: onSavePreview })
    : (draft.scope
      ? h(ProfileEditor, {
        picked,
        draft,
        busy,
        confirm: confirm === draft.scope ? draft.scope : null,
        onDraft,
        onSave: onSaveDraft,
        onPreview,
        onAskDelete,
        onCancelDelete,
        onConfirmDelete,
      })
      : h(ProfileIdle, { picked, onPick }))
  return view
}

/** 预览态：标题「预览：<名字>」+ 丢弃 / 保存 + 只读的 `<pre>`。**这里的内容一个字都没落盘。** */
export function ProfilePreview({ preview, busy, onDiscard, onSave }) {
  return h('section', { className: 'wl-profile-pane', 'data-mode': 'preview' },
    h('div', { className: 'wl-profile-pane-head' },
      h('div', { className: 'wl-profile-pane-heading' },
        h('h3', { className: 'wl-profile-pane-title' }, `预览：${preview?.title || paneTitle(preview?.scope)}`),
        h('p', { className: 'wl-profile-pane-meta' }, preview?.note || '还没保存')),
      h('div', { className: 'wl-profile-pane-actions' },
        h('button', {
          type: 'button',
          className: 'wl-button',
          disabled: busy !== '',
          onClick: onDiscard,
        }, '丢弃'),
        h('button', {
          type: 'button',
          className: 'wl-button wl-button-primary',
          disabled: busy !== '',
          onClick: onSave,
        }, busy === 'saving' ? '保存中…' : '保存'))),
    h('pre', { className: 'wl-profile-text' },
      profileBody(preview?.content) || '（这份画像是空的）'))
}

/** 编辑态：标题 + 预览 / 删除 / 保存 + `<textarea>`。「保存」在没改过时是灰的。 */
export function ProfileEditor({ picked, draft, busy, confirm, onDraft, onSave, onPreview, onAskDelete, onCancelDelete, onConfirmDelete }) {
  const dirty = draft.text !== draft.saved
  const meta = picked?.status === 'ready'
    ? [picked.updated ? `${picked.updated} 更新` : '不知道什么时候更新的', picked.stale ? '已 30 天没更新，可能和最近聊天对不上' : '']
      .filter(Boolean)
      .join(' · ')
    : ''
  return h('section', { className: 'wl-profile-pane', 'data-mode': 'edit', 'data-scope': draft.scope },
    h('div', { className: 'wl-profile-pane-head' },
      h('div', { className: 'wl-profile-pane-heading' },
        h('h3', { className: 'wl-profile-pane-title' }, paneTitle(draft.scope)),
        meta ? h('p', { className: 'wl-profile-pane-meta' }, meta) : null),
      h('div', { className: 'wl-profile-pane-actions' },
        h('button', {
          type: 'button',
          className: 'wl-button',
          disabled: busy !== '',
          title: '把编辑框里的这一份放进预览态（还不保存）',
          onClick: onPreview,
        }, '预览生成'),
        h('button', {
          type: 'button',
          className: 'wl-button',
          disabled: busy !== '',
          onClick: onAskDelete,
        }, '删除'),
        h('button', {
          type: 'button',
          className: 'wl-button wl-button-primary',
          disabled: busy !== '' || !dirty,
          onClick: onSave,
        }, busy === 'saving' ? '保存中…' : dirty ? '保存' : '已保存'))),
    // 删除的二次确认：删了连上一版（`.prev`）一起没，不能恢复。
    confirm
      ? h('div', { className: 'wl-profile-confirm', role: 'alert' },
        h('p', { className: 'wl-profile-confirm-text' },
          `删除「${paneTitle(draft.scope)}」？上一版备份（.prev）会一起删掉，不能恢复。`),
        h('div', { className: 'wl-profile-confirm-actions' },
          h('button', { type: 'button', className: 'wl-button', onClick: onCancelDelete }, '先不删'),
          h('button', {
            type: 'button',
            className: 'wl-button wl-profile-danger',
            disabled: busy !== '',
            onClick: () => onConfirmDelete(draft.scope),
          }, busy === 'deleting' ? '删除中…' : '确认删除')))
      : null,
    h('textarea', {
      className: 'wl-profile-editor',
      value: draft.text,
      spellCheck: false,
      'aria-label': `${paneTitle(draft.scope)} 的正文`,
      placeholder: '还没有内容。可以在页头点「生成我的画像」，或者直接在这里写。',
      onChange: (event) => onDraft({ ...draft, text: String(event?.target?.value ?? '') }),
    }))
}

/** 空态：什么都没选。 */
export function ProfileIdle({ picked, onPick }) {
  if (picked?.status === 'loading') {
    return h('div', { className: 'wl-empty' },
      h('p', { className: 'wl-empty-text' }, `正在读「${paneTitle(picked.scope)}」…`))
  }
  if (picked?.status === 'error') {
    return h(FailureReport, {
      error: picked.error,
      retryLabel: '重新读',
      onRetry: () => onPick(picked.scope),
      className: 'wl-profile-report',
      title: '读不到这一份画像',
    })
  }
  return h('div', { className: 'wl-empty' },
    h('p', { className: 'wl-empty-text' }, '选一份画像'),
    h('p', { className: 'wl-empty-hint' }, '左边点一份就能在这里读和改；没有的话，用「生成我的画像」或下面的「批量生成」。'))
}

// ---------------------------------------------------------------------------
// 测试钩子（与 AI Agent 页 / 足迹页同一个做法：冒烟从产物里拿到组件本身）
// ---------------------------------------------------------------------------
export const PROFILE_TEST_HOOKS = Object.freeze({
  ProfileBody,
  ProfileRow,
  ProfileEmpty,
  ProfileHeader,
  ProfileView,
  ProfilePreview,
  ProfileEditor,
  ProfileIdle,
  BatchPanel,
  Notice,
  profilesOf,
  profileLabel,
  profileAge,
  profileAgeShort,
  profileBody,
  editableBody,
  paneTitle,
  batchCandidates,
  batchTarget,
  profileStamp,
  becameFresh,
  WAIT_POLL_MS,
  WAIT_TIMEOUT_MS,
})
Component.PROFILE_TEST_HOOKS = PROFILE_TEST_HOOKS
