// 聊天页：**左列会话**（头像 + 名称 + 最后一条 + 未读点）| **右侧消息流**。
//
// ## 结构
//
//   ChatPage
//   ├── AccountBar        多开 / 侧车没就绪时才有的一行（选哪个号在聊）
//   ├── ConversationList  会话列表：读 `sessions.list`（未读点用 `unread.list` 补强）
//   └── MessageStream     一页一页往上翻：读 `history.read`（`beforeTs = 上一页的 cursor`）
//
// ## 几条不能踩的线
//
// 1. **失败必须与空结果分得开**：`sessions.list` / `history.read` 的失败走 `FailureReport`
//    （「微信没运行」或真实报错原文），只有真的 0 条才显示「这个会话没有消息」。
//    绝不把失败渲染成一张空列表——那正是设计文档 §8 要防的形态。
// 2. **滚动到底部加载更早**：消息流的滚动条方向是「往上 = 更早」，容器用
//    `column-reverse` 呈现，顶端（视觉上的最旧一条）滚到顶时按 `cursor` 取下一页，
//    并在取回来后**保住视口**（不再跳回最新）。
// 3. **长消息可能真的缺字**：侧车把正文分两段给（`text` 前 400 字 + `text_more` 后段），
//    `data.js` 已经接好；只有接完仍短于 `text_len` 时才提示「还有 N 字未读到」。
//    只要提示了，就**不能**让用户以为看到的是全文——但也不能反过来，在已经全文时冤枉一条消息。
// 4. **图片/视频走真实媒体路由**（`GET /api/wechat-live/media`，支持 Range）：`<img>` 与
//    `<video controls>` 只拿 URL，字节不经过 RPC。媒体**失败时不许留一张破图**：
//    `<img>` 的 error 不经过 fetch，拿不到服务端的信封，所以 `MediaBox` 会自己再问一次同一
//    个 URL，把 `error_code` 读回来交给 `FailureReport`（「微信没运行」/「图片密钥没就绪」/
//    「本机没有这段视频」各有各的话）。**失败块必须有可见的框**：0×0 的错误等于没有错误。
//    语音显示 `[语音]`，系统消息是一条居中的灰行，其余显示「其他消息」。
// 5. 页面状态（选中的会话、已翻到哪一页）**不落盘**：设计文档 §2.3 只落「上次看的是哪一页」。
// 6. **点会话不能被「账号」这条线打断**：选中的会话只由会话行设置、由换号清掉（见 `Component`）。
import { h, useCallback, useEffect, useMemo, useRef, useState } from '../../react.js'
import * as api from '../../api.js'
import { mediaFailure, mediaUrl } from '../../media-url.js'
import { dayKey } from '../../../../lib/live/stats.js'
import { bytesLabel, clockOf, dayLabel, previewOf, sessionTimeLabel } from '../../format.js'
import { EmptyState, FailureReport } from '../../report.js'

/** 每页条数。侧车会把页补到边界那一秒，所以实际可能略多——这是故意的。 */
const PAGE_SIZE = 40

/** 未读数封顶显示「99+」。 */
const UNREAD_CAP = 99

/** 群会话 id 的后缀（与 `lib/live/data.js`、`stats.js` 一致）。 */
const GROUP_SUFFIX = '@chatroom'

const isGroup = (talker) => String(talker ?? '').endsWith(GROUP_SUFFIX)

/**
 * 侧车的提示语里常有要用户去点的按钮名（「点『重试』」）。没侧车时这句就是误导，
 * 换成「先打开微信」——`env` 时页面已经给了正确的下一步（`describeFailure` 的 hint）。
 */
const isEnvFailure = (err) => err?.code === 'env_not_ready'

// ---------------------------------------------------------------------------
// 账号
// ---------------------------------------------------------------------------

/**
 * 多开 / 侧车没就绪时的一行：现在在聊哪个号。
 *
 * 没有账号清单时**如实说读不到**（`error`），不要假装「只有一个号」；
 * 只有一个号时也照常显示——用户一眼能确认「看的是哪个微信」。
 */
function AccountBar({ accounts, active, error, onPick }) {
  if (error) {
    return h('div', { className: 'wl-account-bar', 'data-tone': 'error' },
      h('span', { className: 'wl-account-label' }, '读不到本机微信账号：'),
      h('span', { className: 'wl-account-error' }, error))
  }
  if (accounts.length === 0) {
    return h('div', { className: 'wl-account-bar' },
      h('span', { className: 'wl-account-label' }, '没有找到本机微信账号数据目录'))
  }
  if (accounts.length === 1 && active) {
    return h('div', { className: 'wl-account-bar' },
      h('span', { className: 'wl-account-label' }, '账号：'),
      h('span', { className: 'wl-account-name' }, accounts[0].wxid),
      accounts[0].running ? null : h('span', { className: 'wl-account-muted' }, '（未运行）'))
  }
  return h('div', { className: 'wl-account-bar' },
    h('label', { className: 'wl-account-label', htmlFor: 'wl-account-select' }, '账号：'),
    h('select', {
      id: 'wl-account-select',
      className: 'wl-select',
      value: active ?? '',
      onChange: (event) => onPick(event.target.value),
    }, accounts.map((account) => h('option', {
      key: account.wxid,
      value: account.wxid,
    }, `${account.wxid}${account.running ? '' : '（未运行）'}`))))
}

// ---------------------------------------------------------------------------
// 会话列表
// ---------------------------------------------------------------------------

/** 头像：一张圆形块里放名字首字。真头像（`wechat_avatar`）留给 Task 6 一起接。 */
function Avatar({ name, talker }) {
  const label = String(name || talker || '?').trim().slice(0, 1) || '?'
  return h('span', {
    className: 'wl-avatar',
    'data-group': isGroup(talker) ? 'true' : undefined,
    'aria-hidden': true,
  }, label)
}

/**
 * 会话的显示名。
 *
 * `data.js` 在侧车没给名字时把 `name` 回落成 `talker`（wxid）。把 id 当名字显示，
 * 用户看到的是「wxid_abc123」——那是**标识**不是人名。这里换成「未命名」，
 * 并把 id 留在 `title` 里（悬停可见），真需要时还找得回来。
 */
const displayName = (row) => (row.name && row.name !== row.talker ? row.name : '未命名')

function ConversationRow({ row, selected, onSelect }) {
  const name = displayName(row)
  return h('button', {
    type: 'button',
    className: 'wl-conv',
    'data-talker': row.talker,
    'aria-current': selected ? 'true' : undefined,
    title: name === '未命名' ? `${name}（${row.talker}）` : row.name,
    onClick: () => onSelect(row),
  },
    h(Avatar, { name: name === '未命名' ? row.talker : name, talker: row.talker }),
    h('span', { className: 'wl-conv-main' },
      h('span', { className: 'wl-conv-head' },
        h('span', { className: 'wl-conv-name' }, name),
        h('span', { className: 'wl-conv-time' }, sessionTimeLabel(row.ts))),
      h('span', { className: 'wl-conv-last' }, previewOf(row.last) || '（没有预览）')),
    row.unread > 0
      ? h('span', { className: 'wl-conv-badge', 'aria-label': `${row.unread} 条未读` },
        row.unread > UNREAD_CAP ? `${UNREAD_CAP}+` : String(row.unread))
      : null)
}

/** 会话列表的数据：列表本体 + 未读补强（未读读失败不影响列表，只是没有未读点）。 */
function useConversations(account) {
  const [state, setState] = useState({ status: 'loading', rows: [], error: null })
  const [reloadAt, setReloadAt] = useState(0)

  useEffect(() => {
    if (!account) {
      setState({ status: 'idle', rows: [], error: null })
      return undefined
    }
    const controller = new AbortController()
    setState({ status: 'loading', rows: [], error: null })
    void (async () => {
      try {
        const [rows, unreadRows] = await Promise.all([
          api.sessions(account, { signal: controller.signal }),
          // 未读只是「补强」：它失败了不能说列表也失败。用 allSettled 的语义靠这里 catch。
          api.unread(account, { signal: controller.signal }).catch(() => null),
        ])
        if (controller.signal.aborted) return
        const unreadOf = new Map((unreadRows ?? []).map((row) => [row.talker, row.unread]))
        const merged = rows.map((row) => ({ ...row, unread: Math.max(row.unread, unreadOf.get(row.talker) ?? 0) }))
        setState({ status: 'ready', rows: merged, error: null })
      } catch (err) {
        if (err?.name === 'AbortError') return
        setState({ status: 'error', rows: [], error: err })
      }
    })()
    return () => controller.abort()
  }, [account, reloadAt])

  const reload = useCallback(() => setReloadAt((at) => at + 1), [])
  return { ...state, reload }
}

function ConversationList({ account, conversations, selected, onSelect }) {
  if (!account) {
    return h('div', { className: 'wl-pane wl-conv-pane' },
      h(EmptyState, { text: '还没有可以看的微信账号', hint: '先打开微信并登录。' }))
  }
  if (conversations.status === 'error') {
    return h('div', { className: 'wl-pane wl-conv-pane' },
      h(FailureReport, { error: conversations.error, onRetry: conversations.reload }))
  }
  if (conversations.status !== 'ready') {
    return h('div', { className: 'wl-pane wl-conv-pane' },
      h(EmptyState, { text: '正在读取会话…' }))
  }
  if (conversations.rows.length === 0) {
    return h('div', { className: 'wl-pane wl-conv-pane' },
      h(EmptyState, { text: '没有会话', hint: '这个账号里还没有聊过天。' }))
  }
  return h('div', {
    className: 'wl-pane wl-conv-pane',
    role: 'listbox',
    'aria-label': '会话列表',
  }, conversations.rows.map((row) => h(ConversationRow, {
    key: row.talker,
    row,
    selected: row.talker === selected,
    onSelect,
  })))
}

// ---------------------------------------------------------------------------
// 消息
// ---------------------------------------------------------------------------

/** 消息流的状态机：`{ status, messages, cursor, hasMore, error, loadingOlder }`。 */
const INITIAL_STREAM = { status: 'idle', messages: [], cursor: null, hasMore: false, error: null, loadingOlder: false }

/**
 * 一个会话的消息流。
 *
 * `messages` 是**从新到旧还是从旧到新**？一律按「时间正序」保存（与侧车一致），
 * 渲染时靠 `column-reverse` 把它视觉上翻成「最新在底部」——这样「往上翻」= 往数组开头
 * 插数据，React 的 key 不变，滚动的锚点也不会被整块重建打断。
 */
function useStream(account, talker) {
  const [state, setState] = useState(INITIAL_STREAM)
  const [reloadAt, setReloadAt] = useState(0)
  // 每次换会话 / 重试都换一代：老请求回来时对不上代就直接丢掉（切得快时不会串会话）。
  const generation = useRef(0)

  useEffect(() => {
    generation.current += 1
    const mine = generation.current
    if (!account || !talker) {
      setState(INITIAL_STREAM)
      return undefined
    }
    const controller = new AbortController()
    setState({ ...INITIAL_STREAM, status: 'loading' })
    void (async () => {
      try {
        const page = await api.history(account, talker, { limit: PAGE_SIZE }, { signal: controller.signal })
        if (controller.signal.aborted || mine !== generation.current) return
        setState({
          status: 'ready',
          messages: page.messages,
          cursor: page.cursor,
          hasMore: page.hasMore,
          error: null,
          loadingOlder: false,
        })
      } catch (err) {
        if (err?.name === 'AbortError' || mine !== generation.current) return
        setState({ ...INITIAL_STREAM, status: 'error', error: err })
      }
    })()
    return () => controller.abort()
  }, [account, talker, reloadAt])

  /** 往更早翻一页。已经在翻、没有更早的、或当前是错误态时什么都不做。 */
  const loadOlder = useCallback(async () => {
    if (state.status !== 'ready' || state.loadingOlder || !state.hasMore || state.cursor === null) return
    if (!account || !talker) return
    const mine = generation.current
    setState((prev) => (prev.status === 'ready' ? { ...prev, loadingOlder: true } : prev))
    try {
      const page = await api.history(account, talker, { beforeTs: state.cursor, limit: PAGE_SIZE })
      if (mine !== generation.current) return
      setState((prev) => {
        if (prev.status !== 'ready') return prev
        // 翻页不丢同秒消息（侧车把那秒补齐），但两页之间仍可能重叠：按 localId 去重。
        const seen = new Set(prev.messages.map((m) => m.localId))
        const older = page.messages.filter((m) => !seen.has(m.localId))
        return {
          ...prev,
          messages: [...older, ...prev.messages],
          cursor: page.cursor,
          hasMore: page.hasMore,
          loadingOlder: false,
        }
      })
    } catch (err) {
      if (mine !== generation.current) return
      // 翻页失败不能把已经看到的消息抹掉：停在原地，把原因放在「更早」那一行。
      setState((prev) => (prev.status === 'ready' ? { ...prev, loadingOlder: false, error: err } : prev))
    }
  }, [account, talker, state])

  const reload = useCallback(() => setReloadAt((at) => at + 1), [])
  return { ...state, loadOlder, reload }
}

/**
 * 消息的长度与完整性。
 *
 * 侧车把长消息分两段给：`text` 前 400 字、`text_more` 后面最多再 3600 字，`text_len` 是
 * **侧车声称的全文字数**。`data.js` 已经把两段接好，并给出两个长度：
 *   - `textLen`：我们手上这段正文的实际长度；
 *   - `fullLength`：侧车声称的全文长度（只在比前段大时才给，否则 `null`）。
 *
 * 所以提示只在**确实知道还差多少**时说：
 *   - 拿全了（`textLen >= fullLength`）或没有可信的全文长度 → **一个字都不提**；
 *   - 知道还差多少 →「还有 N 字未读到」。
 *
 * 以前这里写死成「侧车只给了前 400 字」并永远提示——在 `text_more` 已经补齐、或刚好
 * 只拿到 400 字全文的情况下，那都是在说假话。拿不准时宁可不提，也不猜。
 */
function textLengthNote(message) {
  const shown = typeof message.textLen === 'number' && message.textLen > 0
    ? message.textLen
    : (message.text ?? '').length
  const full = typeof message.fullLength === 'number' && message.fullLength > shown ? message.fullLength : 0
  if (full > shown) return `还有 ${full - shown} 字未读到（全文 ${full} 字）`
  return ''
}

/** 正文 + 「还有 N 字未读到」（真缺字时才出现）。 */
function MessageText({ message }) {
  const note = textLengthNote(message)
  return h('div', { className: 'wl-msg-text' },
    message.text ? h('span', null, message.text) : null,
    note ? h('span', { className: 'wl-msg-truncated', title: '侧车一次只能带出全文的一部分' }, `（${note}）`) : null)
}

/**
 * 一条图片/视频。**URL 由 `mediaUrl` 统一拼**（见 `src/live/media-url.js`），字节走媒体路由。
 *
 * 为什么失败要**自己再问一次**：`<img>` / `<video>` 加载失败只会给一个 `error` 事件，
 * 页面拿不到服务端的 `{ ok:false, error_code, suggestion }`——不追这一次请求，
 * 用户看到的就只有一张破图，而真正的原因（图片密钥没抓 / 视频没下载到本机）无从说起，
 * 那正是设计文档 §6.1 明确禁止的形态。成功时 `src` 与这一次探测共用 HTTP 缓存
 * （路由带 `ETag` 与 `private, max-age=86400`），代价可以忽略。
 *
 * `md5` 放在 `title` 里：出问题时用户截图，开发者一眼能对上号。
 */
function MediaBox({ message, account, kind, md5, length }) {
  // 媒体地址只要几个不变字段——依赖按**值**给，不按 `message` 这个对象：真实 React 里
  // 消息对象常常每次渲染都是新的（流式 / 原地更新），按对象做依赖会让组件反复重建、失败提示一闪就没。
  const talker = message?.talker
  const localId = message?.localId
  const time = message?.time
  const url = useMemo(
    () => mediaUrl({ account, talker, localId, time }, kind),
    [account, kind, talker, localId, time],
  )
  const [failure, setFailure] = useState(null)
  const attempt = useRef(0)

  const retry = useCallback(() => {
    attempt.current += 1
    setFailure(null)
  }, [])

  const investigate = useCallback(() => {
    if (!url) {
      setFailure({
        message: '这条消息缺少账号或 local_id，拼不出媒体地址',
        code: 'bad_args',
        suggestion: '刷新会话列表后重新点开这个会话。',
      })
      return
    }
    const mine = attempt.current
    void (async () => {
      const report = await mediaFailure(url)
      // 成功（媒体其实拿得到）就不改状态：多半只是一次渲染抖动。
      if (report && attempt.current === mine) setFailure(report)
    })()
  }, [url])

  const title = md5 ? `md5 ${md5}` : kind === 'video' ? '视频' : '图片'
  const meta = kind === 'video' && length > 0 ? bytesLabel(length) : ''

  // 还没有 URL（缺账号 / local_id）：当作失败说清楚，不渲染一个必定破掉的标签。
  useEffect(() => {
    if (!url && failure === null) investigate()
  }, [url, failure, investigate])

  const body = failure
    ? h(FailureReport, {
      error: failure,
      onRetry: retry,
      retryLabel: '重新加载',
      className: 'wl-media-failed',
    })
    : url === ''
      ? null
      : kind === 'video'
        ? h('video', {
          className: 'wl-media-video',
          src: url,
          controls: true,
          // 只取元数据：视频可能有几十兆，不该在翻开历史时就把它们都拉下来。
          preload: 'metadata',
          title,
          onError: investigate,
        })
        : h('img', {
          className: 'wl-media-image',
          src: url,
          alt: '图片',
          title,
          loading: 'lazy',
          onError: investigate,
        })

  return h('div', {
    className: 'wl-media',
    'data-kind': kind,
    'data-state': failure ? 'failed' : 'ready',
    title,
  },
    body,
    meta ? h('span', { className: 'wl-media-meta' }, meta) : null)
}

/**
 * 一条消息的正文渲染。**按归一后的 `type` 分发**（不是按侧车给的中文摘要猜）：
 * `text` 正文 / `image`、`video` 媒体 / `voice` `[语音]` / `link` 正文（侧车已渲染成
 * `[链接] 标题` 这样的一行）/ `other` 其他消息。`system` 由调用方单独成行。
 *
 * `account` 由页面一路传下来：媒体路由**必须**知道是哪个号的库（多开时同一 talker 也在两个号里有）。
 * 归一后的消息里没有账号（`data.js` 不往外带），页面自己知道当前看的是哪个账号。
 */
function MessageBody({ message, account }) {
  switch (message.type) {
    case 'image':
      return h(MediaBox, { message, account, kind: 'image', md5: message.imageMd5 })
    case 'video':
      return h(MediaBox, { message, account, kind: 'video', md5: message.videoMd5, length: message.videoLen })
    case 'voice':
      return h('div', { className: 'wl-msg-text wl-msg-voice' }, '[语音]')
    case 'text':
    case 'link':
      return h(MessageText, { message })
    default:
      return h('div', { className: 'wl-msg-text wl-msg-other' }, message.text || '其他消息')
  }
}

/** 一条普通消息：左边的气泡（对方）或右边的气泡（我）。 */
function MessageRow({ message, account, showSender, showDay, now }) {
  const mine = message.fromMe === true
  return h('div', { className: 'wl-msg-row', 'data-mine': mine ? 'true' : 'false' },
    showDay
      ? h('div', { className: 'wl-day' }, h('span', null, dayLabel(message.time, now)))
      : null,
    h('div', { className: 'wl-msg' },
      h('span', { className: 'wl-msg-clock', title: dayLabel(message.time, now) }, clockOf(message.time)),
      h('div', { className: 'wl-msg-bubble' },
        showSender && !mine
          ? h('span', { className: 'wl-msg-sender' }, message.sender || '未知成员')
          : null,
        h(MessageBody, { message, account }))))
}

/** 系统消息（撤回 / 入群 / 拍一拍）：居中的一行灰字。 */
function SystemRow({ message, showDay, now }) {
  return h('div', { className: 'wl-msg-row', 'data-kind': 'system' },
    showDay
      ? h('div', { className: 'wl-day' }, h('span', null, dayLabel(message.time, now)))
      : null,
    h('div', { className: 'wl-system' },
      h('span', { className: 'wl-system-clock' }, clockOf(message.time)),
      h('span', { className: 'wl-system-text' }, message.text || '系统消息')))
}

/**
 * 消息流列表：按天分组——每天第一条前面插一条日期线。
 *
 * `showSender` 只在群里有意义：单聊的对方就是会话本身，每条都标名字是噪音。
 */
function MessageList({ messages, account, group, now }) {
  const rows = []
  let lastDay = ''
  let lastSender = ''
  messages.forEach((message) => {
    const day = dayKey(message.time)
    const showDay = day !== lastDay
    lastDay = day
    if (message.type === 'system') {
      rows.push(h(SystemRow, { key: `s${message.localId}-${message.time}`, message, showDay, now }))
      lastSender = ''
      return
    }
    // 群里连续同一个人说话只标一次名字（与微信一致，也免得一屏都是名字）。
    const showSender = group && !message.fromMe && message.sender !== lastSender
    lastSender = message.fromMe ? '' : message.sender
    rows.push(h(MessageRow, {
      key: `m${message.localId}-${message.time}`,
      message,
      account,
      showSender,
      showDay,
      now,
    }))
  })
  return h('div', { className: 'wl-msg-list' }, rows)
}

function StreamHeader({ stream, conversation }) {
  if (stream.status === 'ready' && stream.messages.length === 0) {
    return h(EmptyState, { text: '这个会话没有消息' })
  }
  if (!stream.hasMore && stream.status === 'ready' && stream.messages.length > 0) {
    return h('div', { className: 'wl-stream-head' }, '没有更早的消息了')
  }
  if (stream.loadingOlder) {
    return h('div', { className: 'wl-stream-head' }, '正在读取更早的消息…')
  }
  if (stream.error) {
    return h(FailureReport, {
      error: stream.error,
      onRetry: stream.loadOlder,
      retryLabel: '重试读取更早的消息',
      className: 'wl-report-inline',
    })
  }
  if (conversation) return h('div', { className: 'wl-stream-head' }, '滚到顶部加载更早的消息')
  return null
}

/**
 * 消息流。**视觉上「最新在底部」靠 `column-reverse`**（见文件头第 2 条），
 * 所以 DOM 里第一项是「顶部那一块」（更早 / 加载中 / 错误），其次是消息列表。
 */
function MessageStream({ account, conversation, stream, now }) {
  const scroller = useRef(null)
  const nearTop = useRef(false)
  const title = conversation ? displayName(conversation) : ''

  // 滚到视觉上的顶端（= 数组开头，`scrollTop === 0` 在 column-reverse 下就是最旧的）
  // 附近时自动翻上一页。用 scroll 事件而不是 IntersectionObserver：容器本身就是滚动体，
  // 阈值也好调（`nearTop` 让一次滚动只触发一次，避免连续触发把页翻穿）。
  const onScroll = useCallback(() => {
    const node = scroller.current
    if (!node) return
    // column-reverse: 0 = 最旧的一端。允许 48px 的余量，滚到头就取下一页。
    if (node.scrollTop > 48) {
      nearTop.current = false
      return
    }
    if (nearTop.current) return
    nearTop.current = true
    void stream.loadOlder()
  }, [stream])

  // 换会话后把视口放到底（最新一条）。`column-reverse` 下 `scrollTop = 0` 就是底部。
  useEffect(() => {
    const node = scroller.current
    if (node) node.scrollTop = 0
  }, [conversation?.talker])

  if (!conversation) {
    return h('div', { className: 'wl-pane wl-stream-pane' },
      h(EmptyState, { text: '选一个会话', hint: '左边随便点一个人，这里是你们的聊天记录。' }))
  }
  if (stream.status === 'loading' || stream.status === 'idle') {
    return h('div', { className: 'wl-pane wl-stream-pane' },
      h('div', { className: 'wl-stream-title' }, title),
      h(EmptyState, { text: '正在读取聊天记录…' }))
  }
  if (stream.status === 'error') {
    return h('div', { className: 'wl-pane wl-stream-pane' },
      h('div', { className: 'wl-stream-title' }, title),
      h(FailureReport, { error: stream.error, onRetry: stream.reload }))
  }
  return h('div', { className: 'wl-pane wl-stream-pane' },
    h('div', { className: 'wl-stream-title' }, title),
    stream.messages.length === 0
      ? h(EmptyState, { text: '这个会话没有消息' })
      : h('div', {
        className: 'wl-stream',
        ref: scroller,
        onScroll,
        role: 'log',
        'aria-label': `${title} 的聊天记录`,
      },
        h(StreamHeader, { stream, conversation }),
        h(MessageList, { messages: stream.messages, account, group: isGroup(conversation.talker), now })))
}

// ---------------------------------------------------------------------------
// 页面
// ---------------------------------------------------------------------------

/**
 * 账号：默认侧车里「当前选中的」那个（`active`），切号后页面自己记。
 * 账号清单读不到时 `active` 仍可能来自侧车——一并如实显示。
 *
 * `pick` **只在换号时真的动状态**：传进来的就是当前账号（比如某个回调把当前值原样回传）
 * 就直接忽略。`useConversations` / `useStream` 的 effect 依赖 `account`，一次「设成同一个值」
 * 的 setState 被 React 弹掉不会重跑 effect，但会让页面在「以为换号了」与「其实没换」之间
 * 出现两次来源不同的状态——会话被点开时右侧停在「正在读取聊天记录…」就是这么来的。
 */
function useAccount() {
  const [state, setState] = useState({ status: 'loading', accounts: [], active: null, error: null })
  const [picked, setPicked] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      try {
        const answer = await api.accounts({ signal: controller.signal })
        if (controller.signal.aborted) return
        const accounts = Array.isArray(answer?.accounts) ? answer.accounts : []
        const active = typeof answer?.active === 'string' && answer.active ? answer.active : accounts[0]?.wxid ?? null
        setState({ status: 'ready', accounts, active, error: null })
      } catch (err) {
        if (err?.name === 'AbortError') return
        setState({ status: 'error', accounts: [], active: null, error: err })
      }
    })()
    return () => controller.abort()
  }, [])

  const active = picked ?? state.active
  /** 换号；和当前一样就什么都不做（见上面的注释）。 */
  const pick = useCallback((wxid) => {
    if (typeof wxid !== 'string' || !wxid) return
    setPicked((previous) => (previous === wxid ? previous : wxid))
  }, [])
  return { ...state, active, pick }
}

export function Component() {
  const account = useAccount()
  const [selected, setSelected] = useState(null)
  // **换号才清掉选中的会话**：会话属于某个账号的库，换号后旧的 talker 不再有意义。
  // 判断放在渲染期（与本轮 `active` 比较）而不是回调里：回调只知道自己的入参，不知道
  // 会话行点击也会走到它——那正是「点开会话又被清掉、右侧一直转圈」的来源。
  const previousAccount = useRef(account.active)
  if (previousAccount.current !== account.active) {
    previousAccount.current = account.active
    if (selected !== null) setSelected(null)
  }
  const conversations = useConversations(account.active)
  const stream = useStream(account.active, selected?.talker ?? null)
  // 日期线（「今天 / 昨天」）与 `sessionTimeLabel` 都要一个「现在」。**每次渲染重新读**：
  // 页面本来就活不了几十秒，冻结一次反而会让「今天」在跨零点后继续显示错的那天。
  // 不抽成 state / 定时器：那是 Task 2 的「活跃时段」之类才需要的精度。
  const now = Date.now() / 1000
  // 「环境没就绪」时页面顶上说明一次：列表与消息流各自的失败也各有提示，不互相顶替。
  const conversation = selected
  const envFailure = [conversations.error, stream.error].find((err) => isEnvFailure(err)) ?? null

  return h('div', { className: 'wl-chat' },
    account.status === 'error'
      ? h('div', { className: 'wl-chat-banner' },
        h(FailureReport, { error: account.error, className: 'wl-report-inline' }))
      : h(AccountBar, {
        accounts: account.accounts,
        active: account.active,
        error: null,
        // 只负责换号：**绝不**碰选中的会话（清会话看上面那个 `previousAccount` 判断）。
        onPick: account.pick,
      }),
    envFailure && conversations.status !== 'error'
      ? h('div', { className: 'wl-chat-banner' },
        h(FailureReport, {
          error: envFailure,
          onRetry: conversations.reload,
          className: 'wl-report-inline',
        }))
      : null,
    h('div', { className: 'wl-chat-body' },
      h(ConversationList, {
        account: account.active,
        conversations,
        selected: conversation?.talker ?? null,
        onSelect: setSelected,
      }),
      h(MessageStream, { account: account.active, conversation, stream, now })))
}
