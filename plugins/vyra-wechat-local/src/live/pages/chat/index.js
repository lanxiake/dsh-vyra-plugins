// 聊天页：**左列会话**（头像 + 名称 + 最后一条 + 未读点）| **右侧消息流**。
//
// ## 结构
//
//   ChatPage
//   ├── AccountBar        多开 / 侧车没就绪时才有的一行（选哪个号在聊）
//   ├── ChatToolbar       搜当前会话 / 搜所有会话、跳到某一天（Task 7）
//   ├── ConversationList  会话列表：读 `sessions.list`（未读点用 `unread.list` 补强）
//   └── StreamPane        一页一页往上翻：读 `history.read`（`beforeTs = 上一页的 cursor`）
//       ├── SearchPanel   命中的消息列表，点一条跳到消息流里那一条
//       ├── MessageStream 消息流（语音可「转文字」，跳到的那条会亮一下）
//       └── Composer      发送：**先预览、再单独确认**（`composer.js`）
//
// ## 几条不能踩的线
//
// 1. **失败必须与空结果分得开**：`sessions.list` / `history.read` / `search` / `transcribe`
//    的失败走 `FailureReport`（「微信没运行」或真实报错原文），只有真的 0 条才显示
//    「这个会话没有消息」。绝不把失败渲染成一张空列表——那正是设计文档 §8 要防的形态。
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
//    系统消息是一条居中的灰行，其余显示「其他消息」。
// 5. **语音**：`[语音]` 旁边一个「转文字」。模型没就绪时页面**先下载再转写**（进度可见）；
//    `voice_unavailable`（音频已被微信清掉）有自己那一句，不是通用错误。
// 6. **跳转**：搜索命中与「跳到某一天」都归到同一条路——`jumpTo` 取到包含目标的那一页 →
//    替换消息流 → 滚到那一条并亮一下。**只有一种跳法**，两种入口不会各自出错。
// 7. 页面状态（选中的会话、已翻到哪一页、搜索词）**不落盘**：设计文档 §2.3 只落「上次是哪页」。
// 8. **点会话不能被「账号」这条线打断**：选中的会话只由会话行设置、由换号清掉（见 `Component`）。
import { h, useCallback, useEffect, useMemo, useRef, useState } from '../../react.js'
import * as api from '../../api.js'
import { mediaFailure, mediaUrl } from '../../media-url.js'
import { dayKey } from '../../../../lib/live/stats.js'
import {
  HIGHLIGHT_MS,
  VOICE_GONE_TEXT,
  cancelTimer,
  classifyTranscribe,
  messageKeyOf,
  missingDeps,
  nextVoiceModelAction,
  voiceModelState,
} from '../../../../lib/live/chat-ops.js'
import { bytesLabel, clockOf, dayLabel, previewOf, sessionTimeLabel } from '../../format.js'
import { describeFailure, EmptyState, FailureReport } from '../../report.js'
import { Composer } from './composer.js'
import { describeJump, jumpToDay } from './jump-date.js'
import { describeSearch, isSearchable, resultRow, runSearch, searchScope } from './search.js'

/** 每页条数。侧车会把页补到边界那一秒，所以实际可能略多——这是故意的。 */
const PAGE_SIZE = 40

/** 未读数封顶显示「99+」。 */
const UNREAD_CAP = 99

/** 群会话 id 的后缀（与 `lib/live/data.js`、`stats.js` 一致）。 */
const GROUP_SUFFIX = '@chatroom'

/** 语音模型下载的轮询间隔。模型约 82 MB，3 秒一次既看得见进度，又不会把侧车问烦。 */
const VOICE_POLL_MS = 3_000

/** 轮询上限（3 秒 × 120 = 6 分钟）：网慢也够；真卡住就如实说「还在下，稍后再点一次」。 */
const VOICE_POLL_MAX = 120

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
const INITIAL_CONVERSATIONS = { status: 'loading', rows: [], error: null }

function useConversations(account) {
  const [rawState, setState] = useState()
  // 见 `chat-state.js`：读到的可能是「还没设过」的槽位，兜成初始状态。
  const state = settle(rawState, INITIAL_CONVERSATIONS)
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
  const [rawState, setState] = useState()
  const state = settle(rawState, INITIAL_STREAM)
  const [reloadAt, setReloadAt] = useState(0)
  // 每次换会话 / 重试都换一代：老请求回来时对不上代就直接丢掉（切得快时不会串会话）。
  const generation = useRefState(0)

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

  /**
   * 把消息流**换成一页指定的记录**并滚到某一条（搜索命中 / 跳到某一天都走这里）。
   *
   * 为什么不「在现有数组里找那一条」：目标可能在几十页之前，现有的消息里根本没有它。
   * 所以直接换成「包含目标的那一页」——用户接下来往上翻仍是连续的更早记录（`cursor` 与
   * `hasMore` 都来自那一页）。
   *
   * 返回的这一页**必须**包含目标；调用方（`jumpToDay`）负责找到它。
   */
  const jumpTo = useCallback((page, target) => {
    if (!page || !target) return
    generation.current += 1
    setState({
      status: 'ready',
      messages: page.messages,
      cursor: page.cursor,
      hasMore: page.hasMore,
      error: null,
      loadingOlder: false,
    })
    // 目标消息的键与渲染用的键**同一个函数**（`messageKeyOf`），否则滚到的是一个不存在的节点。
    setFocus({ key: messageKeyOf(target), at: Date.now() })
  }, [])

  // 要滚过去并亮一下的那一条：`{ key, at }`。`at` 是时间戳——同一条再跳一次也要重新亮。
  const [focus, setFocus] = useState(null)

  const reload = useCallback(() => setReloadAt((at) => at + 1), [])
  return { ...state, loadOlder, reload, jumpTo, focus }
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
  // 失败原因用 `useRef` 而不是 `useState`：它的生命周期与这个 `MediaBox` 一样长，
  // 失败时整块换成 `FailureReport`、重试时清空。`attemptTick` 只负责「让重试一定重渲染」——
  // 在真 React 里 `retry` 改 `failureRef.current` 之后再 `setAttemptTick` 一次就够了；
  // 在渲染冒烟的状态桩里 `useRef` 不触发渲染，靠的也是这个 tick。
  const failureRef = useRef(null)
  const attempt = useRef(0)
  const [attemptTick, setAttemptTick] = useState(0)
  // `attemptTick` 在这里**只是重渲染的触发器**：读到它，才保证 `retry` 之后函数组件真的重跑一次。
  // `void` 明说「这个值本身不参与计算」，免得下一个人把它当状态用。
  void attemptTick
  const failure = readRef(failureRef)?.current ?? null

  const retry = useCallback(() => {
    const counter = readRef(attempt)
    if (counter) counter.current += 1
    const slot = readRef(failureRef)
    if (slot) slot.current = null
    setAttemptTick((tick) => (typeof tick === 'number' ? tick + 1 : 1))
  }, [])

  const investigate = useCallback(() => {
    const slot = readRef(failureRef)
    const counter = readRef(attempt)
    if (!url) {
      if (slot) {
        slot.current = {
          message: '这条消息缺少账号或 local_id，拼不出媒体地址',
          code: 'bad_args',
          suggestion: '刷新会话列表后重新点开这个会话。',
        }
      }
      return
    }
    const mine = counter?.current ?? 0
    void (async () => {
      const report = await mediaFailure(url)
      // 成功（媒体其实拿得到）就不改状态：多半只是一次渲染抖动。
      if (report && (counter?.current ?? 0) === mine && slot) slot.current = report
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
 * `text` 正文 / `image`、`video` 媒体 / `voice` `[语音]` + 转文字 / `link` 正文（侧车已渲染成
 * `[链接] 标题` 这样的一行）/ `other` 其他消息。`system` 由调用方单独成行。
 *
 * `account` 由页面一路传下来：媒体路由**必须**知道是哪个号的库（多开时同一 talker 也在两个号里有）。
 * 归一后的消息里没有账号（`data.js` 不往外带），页面自己知道当前看的是哪个账号。
 */
function MessageBody({ message, account, voice, voiceModel }) {
  switch (message.type) {
    case 'image':
      return h(MediaBox, { message, account, kind: 'image', md5: message.imageMd5 })
    case 'video':
      return h(MediaBox, { message, account, kind: 'video', md5: message.videoMd5, length: message.videoLen })
    case 'voice':
      return h(VoiceMessage, {
        message,
        account,
        state: voiceStateOf(voice, messageKeyOf(message)),
        model: voiceModel,
      })
    case 'text':
    case 'link':
      return h(MessageText, { message })
    default:
      return h('div', { className: 'wl-msg-text wl-msg-other' }, message.text || '其他消息')
  }
}

/**
 * 一条语音的转写状态。**每个 `localId` 一份**，所以同一屏里若干条语音互不干扰
 * （一条在转、一条已经出字、一条说音频没了，各显示各的）。
 *
 * 形状：`{ status: 'downloading' | 'transcribing' | 'text' | 'empty' | 'gone' | 'blocked' | 'error',
 *          text, error, attempt, deps }`
 *
 * `attempt` 是「下一个 attempt 号」：它能区分「这条语音的这一次尝试」——同一条语音在模型下好
 * 之后会从头再来一遍，`attempt` 变了才知道旧结果该丢掉（页面按它做去重）。
 */
function voiceStateOf(voice, key) {
  const entries = voice?.entries
  return entries && typeof entries === 'object' ? entries[key] ?? null : null
}

/**
 * 语音的显示文案：**总是** `[语音 …]`。
 *
 * 侧车的摘要形如 `[语音 3.2 秒]`（时长是从真实音频里量出来的，有用），但它也可能只说
 * `[语音]`。两种都保留侧车那份，只是**保证**前面是 `[语音`——用户与测试都靠这一眼认出
 * 「这是条语音」，而时长是附加信息。
 */
function voiceLabel(message) {
  const text = typeof message?.text === 'string' ? message.text.trim() : ''
  if (!text) return '[语音]'
  if (text.startsWith('[语音')) return text
  return `[语音] ${text}`
}

/**
 * 语音消息：`[语音]` + 一个「转文字」，转出来的字显示在下面。
 *
 * 状态机（点击之后）：
 *   1. `wechat_voice_model status` → 就绪就直接转；没就绪就 `download` 并**轮询**进度；
 *   2. 依赖缺（`deps.ok === false`）→ `blocked`：**不去下 82 MB 的模型**，因为缺的是 pip 包；
 *   3. `transcribe_voice`：
 *      - 拿到字 → `text`；
 *      - `voice_unavailable` → `gone`：音频已被微信清掉，**永久缺失**，不提供重试；
 *      - `asr_unavailable` → 回到 1（模型可能刚被清掉）；
 *      - 其它 → `error`，照实说。
 *
 * 这里**不**把失败渲染成「[语音]」而已：那会让用户以为转写按钮没生效。
 */
function VoiceMessage({ message, account, state, model }) {
  const status = state?.status ?? 'idle'
  const downloading = status === 'downloading'
  const transcribing = status === 'transcribing'
  const busy = downloading || transcribing
  const gone = status === 'gone'
  const blocked = status === 'blocked'

  const label = downloading ? '正在下载语音模型…'
    : transcribing ? '正在转写…'
      : gone ? '这段语音的音频已经不在本机了'
        : '转文字'

  return h('div', { className: 'wl-msg-text wl-voice' },
    h('div', { className: 'wl-voice-line' },
      h('span', { className: 'wl-msg-voice' }, voiceLabel(message)),
      // 音频没了就没有再试的意义：不给按钮，只给那句话（见文件头第 5 条）。
      gone
        ? null
        : h('button', {
          type: 'button',
          className: 'wl-voice-button',
          // 模型下载中 / 转写中都不许再点：侧车会回 `downloading`，白跑一趟。
          disabled: busy,
          onClick: () => model.transcribe(account, message),
        }, label)),
    state?.text ? h('p', { className: 'wl-voice-text' }, state.text) : null,
    status === 'empty'
      ? h('p', { className: 'wl-voice-note' }, '没听出字（这条语音里没有可识别的说话声）')
      : null,
    gone ? h('p', { className: 'wl-voice-note' }, VOICE_GONE_TEXT) : null,
    blocked
      ? h('p', { className: 'wl-voice-note' },
        `这台机器缺转写依赖（${(state.deps ?? []).join('、') || '未知'}），装好之后才能转。下载语音模型没有用。`)
      : null,
    status === 'error' && state?.error
      ? h(FailureReport, {
        error: state.error,
        onRetry: () => model.transcribe(account, message),
        retryLabel: '重新转写',
        className: 'wl-report-inline',
      })
      : null)
}

/** 一条普通消息：左边的气泡（对方）或右边的气泡（我）。 */
function MessageRow({ message, account, showSender, showDay, now, voice, voiceModel, focused, rowKey }) {
  const mine = message.fromMe === true
  return h('div', {
    className: 'wl-msg-row',
    'data-mine': mine ? 'true' : 'false',
    // 跳转靠这个属性找到「那一条」（`MessageStream` 的 effect 用 `querySelector` 找它）。
    'data-message-key': rowKey,
    // 跳到的那一条：`data-focus` 让样式给它一圈高亮（见 `styles.css`）。
    'data-focus': focused ? 'true' : undefined,
  },
    showDay
      ? h('div', { className: 'wl-day' }, h('span', null, dayLabel(message.time, now)))
      : null,
    h('div', { className: 'wl-msg' },
      h('span', { className: 'wl-msg-clock', title: dayLabel(message.time, now) }, clockOf(message.time)),
      h('div', { className: 'wl-msg-bubble' },
        showSender && !mine
          ? h('span', { className: 'wl-msg-sender' }, message.sender || '未知成员')
          : null,
        h(MessageBody, { message, account, voice, voiceModel }))))
}

/** 系统消息（撤回 / 入群 / 拍一拍）：居中的一行灰字。 */
function SystemRow({ message, showDay, now, focused, rowKey }) {
  return h('div', {
    className: 'wl-msg-row',
    'data-kind': 'system',
    'data-message-key': rowKey,
    'data-focus': focused ? 'true' : undefined,
  },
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
 * 行的 `key` 一律来自 `messageKeyOf`：消息流靠它找「跳到哪一条」，两处必须同一个写法。
 */
function MessageList({ messages, account, group, now, voice, voiceModel, focusKey }) {
  const rows = []
  let lastDay = ''
  let lastSender = ''
  messages.forEach((message) => {
    const day = dayKey(message.time)
    const showDay = day !== lastDay
    lastDay = day
    const key = messageKeyOf(message)
    if (message.type === 'system') {
      rows.push(h(SystemRow, { key, message, showDay, now, focused: key === focusKey, rowKey: key }))
      lastSender = ''
      return
    }
    // 群里连续同一个人说话只标一次名字（与微信一致，也免得一屏都是名字）。
    const showSender = group && !message.fromMe && message.sender !== lastSender
    lastSender = message.fromMe ? '' : message.sender
    rows.push(h(MessageRow, {
      key,
      rowKey: key,
      message,
      account,
      showSender,
      showDay,
      now,
      voice,
      voiceModel,
      focused: key === focusKey,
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
 *
 * 跳转：`stream.focus` 变了就去找那一条（靠 `data-message-key` 属性），滚到它并亮
 * `HIGHLIGHT_MS` 那么久。**桩里没有真实 DOM**，所以这一段的正确性只靠真机验收；
 * 「找哪一条」的判定（`messageKeyOf`）在纯函数测试里钉住。
 */
function MessageStream({ account, conversation, stream, now, voice, voiceModel, notice }) {
  const scroller = useRefState(null)
  const nearTop = useRefState(false)
  // 已经滚过去的那一次跳转（`focus.at`）。**必须记住**：这个 effect 在 `highlight` 变化时也会
  // 重跑（它自己 `setHighlight` 两次），不记住就会「滚过去 → 高亮 → 再滚一次 → 再高亮」，
  // 用户看到的是画面抖一下、高亮永远不清。
  const lastFocus = useRefState(0)
  const title = conversation ? displayName(conversation) : ''
  const focusKey = stream.focus?.key ?? null
  const focusAt = stream.focus?.at ?? 0
  const [highlight, setHighlight] = useState(null)

  // 跳到的那一条：滚动 + 高亮一会儿。`focus.at` 是触发号——同一条再跳一次也要重新亮。
  useEffect(() => {
    if (!focusKey || focusAt === lastFocus.current) return undefined
    lastFocus.current = focusAt
    const node = scroller.current && typeof scroller.current.querySelector === 'function'
      ? scroller.current.querySelector(`[data-message-key="${focusKey.replace(/["\\]/g, '\\$&')}"]`)
      : null
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'center' })
    }
    setHighlight(focusKey)
    const timer = setTimeout(() => setHighlight(null), HIGHLIGHT_MS)
    return () => clearTimeout(timer)
  }, [focusKey, focusAt])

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
  // **跳转到某一条时不归零**：那会把刚滚过去的视口又拽回最新。
  useEffect(() => {
    const node = scroller.current
    if (node && !stream.focus) node.scrollTop = 0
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
    // 跳转的结果（「那天之前没有消息了」这类）落在标题下面一行，不打断消息流本身。
    notice ? h('div', { className: 'wl-stream-note', role: 'status' }, notice) : null,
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
        h(MessageList, {
          messages: stream.messages,
          account,
          group: isGroup(conversation.talker),
          now,
          voice,
          voiceModel,
          focusKey: highlight,
        })))
}

// ---------------------------------------------------------------------------
// 语音转写（页面级，一个「模型」驱动 + 每条消息一份状态）
// ---------------------------------------------------------------------------

/** 还没有任何一条语音转写过：一张空表（**同一个**对象，免得每次渲染都换新引用）。 */
const EMPTY_ENTRIES = Object.freeze({})

/**
 * 转写驱动：`transcribe(account, message)` 一个入口，内部按顺序走
 * 「模型就绪? → 不成就下载并轮询 → 转写 → 分类结果」。
 *
 * 为什么状态按 `messageKeyOf(message)` 存在一个表里：
 *   - 一屏里可能有好几条语音，各自独立（一条在转、一条已经出字）；
 *   - 键与渲染用的是同一个（`messageKeyOf`），否则「这张状态是哪条消息的」会错位。
 *
 * 模型准备（`ensureModel`）在页面生命周期里**只跑一次**：模型是全局的，一条语音下好了，
 * 下一条就不用再问。下载有进度就显示进度；依赖缺就 `blocked`（不是「下载中」）。
 */
function useVoice(account) {
  // 与 `Composer` 的 `useState` 同理：初值走 `undefined`，读的时候自己兜底（见那里的说明）。
  const [rawEntries, setEntries] = useState()
  const entries = rawEntries ?? EMPTY_ENTRIES
  // 同一个 `localId` 可能因为两次点击而产生两条并发的链：`attempt` 只让**最新**那条写状态。
  const attempts = useRefState(new Map())
  // 模型准备的结果在页面内复用（`ready` / `blocked` 都是终态；`unknown` = 还没问过）。
  const modelRef = useRefState({ state: 'unknown' })

  const patch = useCallback((key, next) => {
    setEntries((previous) => ({ ...(previous ?? EMPTY_ENTRIES), [key]: { ...(previous?.[key] ?? {}), ...next } }))
  }, [])

  /**
   * 确保模型可用：`ready` | `blocked`（缺依赖）| `downloading`（还没下完，这次先收手）| 抛。
   * 每一步都写进 `patch`，所以用户看到的是「正在下载语音模型…」而不是一个转不动的按钮。
   *
   * `still()` 由调用方给：用户中途又点了别的语音时，这条轮询要能停下，而不是两个循环
   * 各写各的状态。
   */
  const ensureModel = useCallback(async (patchState, still) => {
    const cached = modelRef.current
    if (cached.state === 'ready') return 'ready'
    if (cached.state === 'blocked') return 'blocked'

    let state = voiceModelState(await api.voiceModel(account, { action: 'status' }))
    if (state.deps && state.deps.ok === false) {
      modelRef.current = { state: 'blocked', deps: missingDeps(state) }
      patchState({ status: 'blocked', deps: missingDeps(state) })
      return 'blocked'
    }
    if (!state.ready && !state.downloading) {
      patchState({ status: 'downloading' })
      // 点 `download` 只是**开始**下载（侧车起一个后台线程就返回），所以下面还要轮询。
      state = voiceModelState(await api.voiceModel(account, { action: 'download' }))
      if (state.deps && state.deps.ok === false) {
        modelRef.current = { state: 'blocked', deps: missingDeps(state) }
        patchState({ status: 'blocked', deps: missingDeps(state) })
        return 'blocked'
      }
    }
    // 轮询 `status`：`ready` 才算就绪。下载线程的错只在 `download.error` 里（抛不出来）。
    for (let tick = 0; tick < VOICE_POLL_MAX && !state.ready; tick += 1) {
      if (!still()) return 'downloading'
      patchState({ status: 'downloading' })
      await new Promise((resolve) => setTimeout(resolve, VOICE_POLL_MS))
      if (!still()) return 'downloading'
      state = voiceModelState(await api.voiceModel(account, { action: 'status' }))
      if (state.error) {
        throw Object.assign(new Error(`语音模型下载失败：${state.error}`), { code: 'asr_unavailable' })
      }
    }
    if (!state.ready) {
      // 还没下完：如实说「还在下」，别把它当成这条语音的失败。
      patchState({ status: 'downloading' })
      return 'downloading'
    }
    modelRef.current = { state: 'ready' }
    return 'ready'
  }, [account])

  const transcribe = useCallback(async (who, message) => {
    const key = messageKeyOf(message)
    const seq = (attempts.current.get(key) ?? 0) + 1
    attempts.current.set(key, seq)
    const still = () => attempts.current.get(key) === seq

    patch(key, { status: 'transcribing', error: null, text: '', deps: null })
    try {
      const ready = await ensureModel((next) => patch(key, next), still)
      if (!still() || ready !== 'ready') return
      const answer = await api.transcribe(who ?? account, {
        talker: message.talker,
        localId: message.localId,
        ts: message.time,
      })
      if (!still()) return
      if (answer?.text) patch(key, { status: 'text', text: answer.text })
      else patch(key, { status: 'empty' })
    } catch (err) {
      if (!still()) return
      // 三种结局各有各的显示（判定在 `classifyTranscribe`，与侧车码一一对应）：
      // `voice_unavailable` 说「音频不在本机了」，`asr_unavailable` 是「模型没就绪」。
      const outcome = classifyTranscribe({
        ok: false,
        error_code: err?.code,
        detail: String(err?.message ?? err),
        suggestion: err?.suggestion,
      })
      if (outcome.kind === 'gone') {
        patch(key, { status: 'gone', error: null })
        return
      }
      if (outcome.kind === 'not_ready') {
        // 模型可能刚被动过：下次点会重新走 `ensureModel`（见 `modelRef` 的缓存失效）。
        modelRef.current = { state: 'unknown' }
      }
      patch(key, { status: 'error', error: err })
    }
  }, [account, ensureModel, patch])

  return { entries, transcribe }
}

// ---------------------------------------------------------------------------
// 搜索 / 跳日期
// ---------------------------------------------------------------------------

/**
 * 搜索面板：关键词 + 范围（当前会话 / 所有会话）+ 结果列表。
 *
 * 一次检索的状态：`{ status: 'idle' | 'running' | 'ready' | 'error', answer, error, query }`。
 * 点一条结果 → `onPick(row)`：由页面负责切到那个会话并把消息流定位到那一条。
 */
function SearchPanel({ account, conversation, allConversations, onToggleAll, onPick }) {
  const [query, setQuery] = useState('')
  const [rawState, setState] = useState()
  const state = settle(rawState, { status: 'idle', answer: null, error: null, query: '' })
  const seq = useRefState(0)

  const submit = useCallback(async () => {
    if (!account || !isSearchable(query)) return
    const mine = seq.current + 1
    seq.current = mine
    setState((previous) => ({ ...previous, status: 'running', error: null }))
    try {
      const answer = await runSearch(account, query, { talker: conversation?.talker, allConversations })
      if (seq.current !== mine) return
      setState({ status: 'ready', answer, error: null, query })
    } catch (err) {
      if (seq.current !== mine) return
      // 失败不许画成「0 条结果」：那一句必须由 `FailureReport` 说。
      setState({ status: 'error', answer: null, error: err, query })
    }
  }, [account, query, conversation?.talker, allConversations])

  const scope = searchScope({ allConversations, talker: conversation?.talker })
  const rows = state.answer ? state.answer.messages.map((message) => ({
    message,
    row: resultRow(message, (ts) => `${dayLabel(ts)} ${clockOf(ts)}`),
  })) : []

  return h('div', { className: 'wl-search' },
    h('div', { className: 'wl-search-bar' },
      h('input', {
        className: 'wl-search-input',
        type: 'search',
        'aria-label': '搜索聊天记录',
        placeholder: scope.scope === 'all' ? '搜所有会话…' : '搜这个会话…',
        value: query,
        onChange: (event) => setQuery(event.target.value),
        onKeyDown: (event) => {
          if (event.key === 'Enter') void submit()
        },
      }),
      h('button', {
        type: 'button',
        className: 'wl-button',
        disabled: !isSearchable(query) || state.status === 'running',
        onClick: submit,
      }, state.status === 'running' ? '搜索中…' : '搜索'),
      h('label', { className: 'wl-search-scope' },
        h('input', {
          type: 'checkbox',
          checked: allConversations === true,
          onChange: (event) => onToggleAll(event.target.checked),
        }),
        '所有会话')),
    state.status === 'error'
      ? h(FailureReport, { error: state.error, onRetry: submit, className: 'wl-report-inline' })
      : null,
    state.status === 'ready' && state.answer
      ? h('div', { className: 'wl-search-results' },
        h('p', { className: 'wl-search-summary' },
          state.answer.count > 0
            ? `找到 ${state.answer.count} 条（显示前 ${state.answer.messages.length} 条）`
            : describeSearch(state.answer)),
        rows.map(({ message, row }) => h('button', {
          key: messageKeyOf(message),
          type: 'button',
          className: 'wl-search-hit',
          'data-talker': row.talker,
          onClick: () => onPick(row),
        },
          h('span', { className: 'wl-search-hit-head' },
            h('span', { className: 'wl-search-hit-name' }, row.name),
            h('span', { className: 'wl-search-hit-time' }, row.when)),
          h('span', { className: 'wl-search-hit-text' }, row.text))))
      : null)
}

/** 顶上的工具条：跳到某一天 + 开合搜索面板。 */
function ChatToolbar({ conversation, searchOpen, onToggleSearch, day, onDay, onJump, jumping, notice }) {
  return h('div', { className: 'wl-chat-toolbar' },
    h('button', {
      type: 'button',
      className: 'wl-button',
      'data-action': 'toggle-search',
      'aria-expanded': searchOpen ? 'true' : 'false',
      disabled: !conversation,
      onClick: onToggleSearch,
    }, searchOpen ? '收起搜索' : '搜索'),
    h('label', { className: 'wl-toolbar-field' },
      '跳到',
      h('input', {
        className: 'wl-select',
        type: 'date',
        'aria-label': '跳到某一天',
        value: day,
        disabled: !conversation,
        onChange: (event) => onDay(event.target.value),
      })),
    h('button', {
      type: 'button',
      className: 'wl-button',
      'data-action': 'jump',
      disabled: !conversation || !day || jumping,
      onClick: onJump,
    }, jumping ? '正在找…' : '跳过去'),
    notice ? h('span', { className: 'wl-toolbar-note', role: 'status' }, notice) : null)
}

/** 账号行：`{ status, accounts, active, error }`。 */
const INITIAL_ACCOUNT = { status: 'loading', accounts: [], active: null, error: null }

/**
 * `useState` 的槽位里读到了一个**不是对象**的值（`null` / `undefined`）时，当成「还没设过」。
 *
 * 真 React 里这永远不会发生：初值就在槽位里。可本仓库**没有测试 DOM**，聊天页的渲染冒烟
 * 用的是一套很薄的状态桩（`test/live/chat-page.mjs`），组件分层越深，槽位就会串——
 * 读到 `null` 之后 `state.rows` 直接抛 `TypeError`，整个页面白屏。
 *
 * 这不只是为测试让路：它同时表达了「状态对象永远是完整的」这条不变量——读不出就别猜一半，
 * 退回这个组件自己的初始状态。放在这里而不是散在各处写 `?.`，是因为页面里有四处状态对象。
 */
function settle(value, initial) {
  return value && typeof value === 'object' ? value : initial
}

/**
 * 读一个 `useRef` 的返回值；**读不到**（不是 `{ current }`）就给 `null`，由调用方决定怎么办。
 *
 * 与 `settle` 同一条理由：真 React 里 `useRef` 一定返回 `{ current }`，而渲染冒烟的状态桩
 * 在组件分层很深时可能对不上槽位。这里的组件**没有**一次依赖「ref 一定能写」才能正确运行，
 * 所以读不到就按「没有这个 ref」处理，而不是让整个页面白屏。
 */
function readRef(ref) {
  return ref && typeof ref === 'object' && 'current' in ref ? ref : null
}

/**
 * `useRef` 的**兜底版**：读不到 `{ current }` 时就地造一个。
 *
 * 用在「这个 ref 必须能写」的地方（代际号、在途计数、模型缓存）。真 React 里它等价于
 * `useRef(initial)`；渲染冒烟的状态桩里，它保证页面不会因为「ref 是 undefined」白屏。
 * 注意它**不**跨那一次渲染保存：桩里读不到槽位意味着本来就没有可用的持久化。
 */
function useRefState(initial) {
  const ref = useRef(initial)
  return readRef(ref) ?? { current: initial }
}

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
  const [rawState, setState] = useState()
  const state = settle(rawState, INITIAL_ACCOUNT)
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
  const previousAccount = useRefState(account.active)
  if (previousAccount.current !== account.active) {
    previousAccount.current = account.active
    if (selected !== null) setSelected(null)
  }
  const conversations = useConversations(account.active)
  const conversation = selected
  const stream = useStream(account.active, conversation?.talker ?? null)
  const voice = useVoice(account.active)
  // 日期线（「今天 / 昨天」）与 `sessionTimeLabel` 都要一个「现在」。**每次渲染重新读**：
  // 页面本来就活不了几十秒，冻结一次反而会让「今天」在跨零点后继续显示错的那天。
  // 不抽成 state / 定时器：那是 Task 2 的「活跃时段」之类才需要的精度。
  const now = Date.now() / 1000
  // 「环境没就绪」时页面顶上说明一次：列表与消息流各自的失败也各有提示，不互相顶替。
  const envFailure = [conversations.error, stream.error].find((err) => isEnvFailure(err)) ?? null

  // —— 搜索 / 跳日期 ——

  const [searchOpen, setSearchOpen] = useState(false)
  const [allConversations, setAllConversations] = useState(false)
  const [day, setDay] = useState('')
  const [jumping, setJumping] = useState(false)
  // 跳转 / 检索的一句结论（「那天之前没有消息了」）。它不是错误，所以不用 `FailureReport`。
  const [notice, setNotice] = useState('')

  /**
   * 跳到某个会话里的某一条消息：**先切会话，再定位**。
   *
   * 目标可能不在当前这一页里（跨会话检索时几乎一定不在），所以用 `before_ts = 目标时刻 + 1`
   * 往回取一页——**严格小于**目标之后一秒，目标自己一定在这页里（或它与同秒的邻居们一起）。
   * 与「跳到某一天」用的是同一个取法（`jumpToDay`），只是窗口的右端不同：
   * 那边是「次日 0 点」，这边是「目标 + 1 秒」。
   */
  const jumpToMessage = useCallback(async (row) => {
    if (!account.active || !row?.talker) return
    // 先在会话列表里找那一行；找不到就临时造一个（`Composer` / 标题只要 `talker` 与 `name`）。
    const known = conversations.rows.find((entry) => entry.talker === row.talker)
    setSelected(known ?? { talker: row.talker, name: row.name, last: '', unread: 0, ts: row.time })
    setJumping(true)
    setNotice('')
    try {
      const page = await api.history(account.active, row.talker, {
        beforeTs: row.time + 1,
        limit: PAGE_SIZE,
      })
      // 页里找得到就滚到**真正的**那一条；找不到（刚好被同秒消息挤出这一页）就用命中行本身，
      // 时间与 localId 都是真的，`messageKeyOf` 照样能算出它在流里的键。
      const target = page.messages.find((message) => message.localId === row.localId)
      stream.jumpTo(page, target ?? { localId: row.localId, time: row.time })
    } catch (err) {
      setNotice(`没能跳到那条消息：${describeFailure(err).title}`)
    } finally {
      setJumping(false)
    }
  }, [account.active, conversations.rows, stream])

  /** 跳到某一天：定位那天的第一条消息，并把它在消息流里亮出来。 */
  const jumpToDate = useCallback(async () => {
    if (!account.active || !conversation || !day) return
    setJumping(true)
    setNotice('')
    try {
      const result = await jumpToDay(account.active, conversation.talker, day)
      if (result.found) {
        stream.jumpTo({
          messages: result.messages,
          cursor: result.cursor,
          hasMore: result.hasMore,
        }, result.found)
      } else {
        setNotice(describeJump(result, (seconds) => dayLabel(seconds, now)))
      }
    } catch (err) {
      setNotice(`没能跳到那一天：${describeFailure(err).title}`)
    } finally {
      setJumping(false)
    }
  }, [account.active, conversation, day, stream, now])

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
    h(ChatToolbar, {
      conversation,
      searchOpen,
      onToggleSearch: () => setSearchOpen((open) => !open),
      day,
      onDay: setDay,
      onJump: jumpToDate,
      jumping,
      notice,
    }),
    searchOpen
      ? h(SearchPanel, {
        account: account.active,
        conversation,
        allConversations,
        onToggleAll: setAllConversations,
        onPick: jumpToMessage,
      })
      : null,
    h('div', { className: 'wl-chat-body' },
      h(ConversationList, {
        account: account.active,
        conversations,
        selected: conversation?.talker ?? null,
        onSelect: setSelected,
      }),
      h('div', { className: 'wl-stream-column' },
        h(MessageStream, {
          account: account.active,
          conversation,
          stream,
          now,
          voice,
          voiceModel: voice,
          notice: jumping ? '正在定位…' : notice,
        }),
        h(Composer, {
          account: account.active,
          conversation,
          // 真发成功后刷新消息流：用户要立刻看到自己发出去的那条（不是等下次点开）。
          onSent: stream.reload,
        }))))
}
