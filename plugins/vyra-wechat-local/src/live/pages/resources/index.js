// 资源浏览页（`resources`）：本机真有字节的媒体，按时间倒序流式展示。
//
//   Component
//   ├── 筛选卡片      分档、刷新 / 批量解密 / 批量删缓存、联系人、时间档与起止日期
//   ├── 摘要行        已加载 / 已选 / 排序说明 / 不完整说明
//   ├── MediaBody     卡片网格或各种空态（状态判定在 `components/resources-grid.js`）
//   ├── ConfirmDialog 批量删缓存确认
//   └── MediaViewer   面板内详情覆盖层
//
// 几条不能踩的线：
// 1. **`total === null` 不许画成 0**，不完整时单独说明。
// 2. **加载失败与各种空态分开说**，判定在 `lib/live/resources.js`。
// 3. **「N 张还没下载到本机」要说**。
// 4. 不提供无法兑现的画质升级入口。
// 5. **删除只删本插件的解密缓存**，微信原文件不动；删完从手上那份里摘掉，不整页重查。
// 6. 批量操作的结局分开数，不合并成一句「完成」。
// 7. 联系人清单读不到只影响那个下拉框。
import { h, useCallback, useEffect, useMemo, useState } from '../../react.js'
import {
  MEDIA_TABS,
  RESOURCE_PRESETS,
  completenessNote,
  customResourceRange,
  decryptResult,
  decryptSummary,
  deleteOutcome,
  filterByTab,
  itemsForAccount,
  resourceRange,
  scannedSummary,
  skippedNote,
  streamHint,
} from '../../../../lib/live/resources.js'
import * as api from '../../api.js'
import { goTo } from '../../navigate.js'
import { FailureReport } from '../../report.js'
import { settle, useRefState } from '../../state.js'
import { useAccount } from '../../components/account-bar.js'
import { useResetOnAccount } from '../../components/conversation-list.js'
import { MediaBody, useMediaStream } from '../../components/resources-grid.js'
import { ResourceCards, urlOf } from './cards.js'
import { ConfirmDialog } from './dialog.js'
import { ContactFilter, KindTabs, RangeFilter } from './filters.js'
import { ResIcon } from './icons.js'
import { MediaViewer } from './viewer.js'

/** 每次往网格里多画多少张卡片。 */
const RENDER_BATCH = 48
/** 距底部多少像素时提前补下一批。 */
const SCROLL_AHEAD = 600
const DECRYPT_CONCURRENCY = 2

const INITIAL_DELETE = { key: null, error: null, notice: '' }
const INITIAL_BATCH = { running: false, total: 0, done: 0, removed: 0, missing: 0, failed: 0, outcomes: {} }
const INITIAL_DECRYPT = { running: false, total: 0, done: 0, ok: 0, missing: 0, failed: 0, active: [], outcomes: {} }
const INITIAL_TALKERS = { status: 'idle', rows: [], error: null }
const CLOSED_VIEWER = { key: null, info: false }
const DECRYPT_LABELS = { ok: '解密完成', missing: '本机没有', failed: '解密失败' }

/**
 * 请求媒体路由，让服务端解出并缓存这张图。只取一个字节，绕过浏览器缓存。
 * @returns {Promise<'ok'|'missing'|'failed'>}
 */
export async function decryptOne(url, signal) {
  if (!url) return 'failed'
  try {
    const response = await fetch(url, {
      credentials: 'same-origin', cache: 'no-store', headers: { Range: 'bytes=0-0' }, signal,
    })
    await response.arrayBuffer?.()
    return decryptResult(response.status)
  } catch {
    return 'failed'
  }
}

/** 会话清单去重并补上显示名。 */
export function talkerRows(rows) {
  const seen = new Set()
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => row && typeof row.talker === 'string' && row.talker && !seen.has(row.talker) && seen.add(row.talker))
    .map((row) => ({ talker: row.talker, name: String(row.name || row.talker) }))
}

/** 摘要行：已加载、已选、排序；总数只在完整且还没全部加载时出现。 */
export function SummaryLine({ stream, count, markedCount, tab }) {
  const view = stream.view
  if (!view) return null
  const total = view.total
  const exact = Number.isSafeInteger(total)
  const note = completenessNote(view, { tab })
  const summary = scannedSummary(view.scanned)
  const unreadable = Number(view.scanned?.unreadable) || 0
  return h('div', { className: 'wl-res-summary' },
    h('p', {
      className: 'wl-res-count',
      'data-count': exact ? String(total) : 'partial',
      title: summary || undefined,
    }, exact ? `已加载 ${count} 条` : `已加载这一批 ${count} 条`,
    exact && total > count ? `（共 ${total} 条）` : ''),
    h('span', { className: 'wl-res-selection', 'data-marked': String(markedCount) }, `已选 ${markedCount} 条`),
    h('span', { className: 'wl-res-muted' }, streamHint(tab)),
    unreadable > 0 ? h('span', { className: 'wl-res-muted' }, `${unreadable} 个文件读不到大小`) : null,
    note.text ? h('span', { className: 'wl-res-incomplete', 'data-incomplete': 'true' }, note.text) : null)
}

/** 「N 张还没下载到本机」（为 0 时不画）。 */
export function SkippedLine({ scanned }) {
  const text = skippedNote(scanned)
  if (!text) return null
  return h('p', { className: 'wl-res-skipped', 'data-skipped': String(Number(scanned?.skipped) || 0) }, text)
}

/** 一行可关闭的操作结论。 */
export function Notice({ text, tone, onDismiss, action = 'dismiss', ...rest }) {
  return h('p', { className: 'wl-res-notice', role: 'status', 'data-tone': tone, ...rest },
    h('span', null, text),
    onDismiss ? h('button', { type: 'button', className: 'wl-link', 'data-action': action, onClick: onDismiss }, '知道了') : null)
}

/** 批量删缓存的进度与结论：三种结局分开数。 */
export function BatchLine({ batch, onDismiss }) {
  if (batch.running) {
    return h(Notice, { 'data-batch': 'running', text: `正在逐条删缓存：${batch.done} / ${batch.total}` })
  }
  const parts = []
  if (batch.removed > 0) parts.push(`删掉 ${batch.removed} 条`)
  if (batch.missing > 0) parts.push(`本来就没有 ${batch.missing} 条`)
  if (batch.failed > 0) parts.push(`没删掉 ${batch.failed} 条`)
  if (parts.length === 0) return null
  return h(Notice, {
    'data-batch': batch.failed > 0 ? 'partial' : 'done',
    tone: batch.failed > 0 ? 'warn' : 'ok',
    text: `批量删缓存：${parts.join('，')}（微信里的原文件没动）。`,
    action: 'dismiss-batch',
    onDismiss,
  })
}

/** 批量解密的进度与结论。 */
export function DecryptLine({ decrypt, onDismiss }) {
  if (decrypt.running) {
    return h(Notice, { 'data-decrypt': 'running', text: `正在解密图片：${decrypt.done} / ${decrypt.total}` })
  }
  if (!decrypt.done) return null
  return h(Notice, {
    'data-decrypt': 'done',
    tone: decrypt.failed + decrypt.missing > 0 ? 'warn' : 'ok',
    text: decryptSummary(decrypt),
    action: 'dismiss-decrypt',
    onDismiss,
  })
}

/** 网格底部：还有没画出来的、正在加载下一页、加载失败或已经到底。 */
export function StreamFooter({ hidden, stream, onMore }) {
  if (stream.moreError) {
    return h('div', { className: 'wl-res-footer', role: 'alert' },
      `下一页没加载出来：${String(stream.moreError.message ?? stream.moreError)}`,
      h('button', { type: 'button', className: 'wl-link', 'data-action': 'retry-more', onClick: onMore }, '重试'))
  }
  if (stream.loadingMore) {
    return h('div', { className: 'wl-res-footer' }, h(ResIcon, { name: 'Loader2', size: 14, spin: true }), '加载更多中...')
  }
  if (hidden > 0 || stream.hasMore) {
    return h('div', { className: 'wl-res-footer' },
      h('button', { type: 'button', className: 'wl-res-btn', 'data-action': 'more', onClick: onMore },
        hidden > 0 ? `再显示一些（还有 ${hidden} 条）` : '加载更多'))
  }
  const exact = Number.isSafeInteger(stream.view?.total)
  return h('div', { className: 'wl-res-footer', 'data-end': 'true' }, exact ? '已加载到底' : '这一批已全部显示')
}

/** 资源浏览页。 */
export function Component() {
  const account = useAccount()
  // 「现在」整页只取一次，避免每次渲染都生成新的范围。
  const mountNow = useRefState(0)
  if (!mountNow.current) mountNow.current = Date.now()
  const now = mountNow.current

  const [applied, setApplied] = useState()
  const current = settle(applied, null)
  const preset = current?.preset ?? 'today'
  const range = current?.range ?? resourceRange('today', now)
  const [rawDraft, setDraft] = useState()
  const draft = settle(rawDraft, null)
  const custom = draft ?? { start: range.startDay, end: range.endDay, error: null, active: false }

  const [tab, setTab] = useState('image')
  const kindTab = MEDIA_TABS.includes(tab) ? tab : 'image'
  const [rawTalker, setTalker] = useState('')
  const talker = settle(rawTalker, null)
  const talkerId = talker?.account === account.active ? String(talker.id ?? '') : ''
  const [rawTalkers, setTalkers] = useState()
  const talkers = settle(rawTalkers, INITIAL_TALKERS)
  const [talkersAt, setTalkersAt] = useState(0)

  const [rawMarked, setMarked] = useState()
  const marked = Array.isArray(rawMarked) ? rawMarked : []
  const [rawBatch, setBatch] = useState()
  const batch = settle(rawBatch, INITIAL_BATCH)
  const [rawDecrypt, setDecrypt] = useState()
  const decrypt = settle(rawDecrypt, INITIAL_DECRYPT)
  const [rawRetries, setRetries] = useState()
  const retries = settle(rawRetries, null)
  const [confirming, setConfirming] = useState(false)
  const [rawViewer, setViewer] = useState()
  const viewer = settle(rawViewer, CLOSED_VIEWER)
  const viewerKey = viewer.key ?? null
  const [rawDelete, setDelete] = useState()
  const deleteState = settle(rawDelete, INITIAL_DELETE)
  const [rawShown, setShown] = useState()
  const shown = settle(rawShown, null)

  const stream = useMediaStream(account.active, {
    range,
    kind: kindTab === 'all' ? '' : kindTab,
    talker: talkerId,
  })
  const items = useMemo(
    () => filterByTab(itemsForAccount(stream.items, stream.account, account.active), kindTab),
    [stream.items, stream.account, account.active, kindTab],
  )
  const markedSet = useMemo(() => new Set(marked), [marked])
  const scope = `${account.active}|${kindTab}|${talkerId}|${range.start}|${range.end}`
  const visible = shown?.scope === scope ? shown.count : RENDER_BATCH

  useResetOnAccount(account.active, viewerKey, () => setViewer(CLOSED_VIEWER))
  useResetOnAccount(account.active, deleteState.key || deleteState.notice || deleteState.error || null, () => setDelete(INITIAL_DELETE))
  useResetOnAccount(account.active, marked.length > 0 ? marked.length : null, () => setMarked([]))
  useResetOnAccount(account.active, batch.done || batch.running ? 'batch' : null, () => setBatch(INITIAL_BATCH))
  useResetOnAccount(account.active, decrypt.done || decrypt.running ? 'decrypt' : null, () => setDecrypt(INITIAL_DECRYPT))

  const decryptJob = useRefState(null)
  // 缩略图加载失败过的条目，批量解密成功后让它们重新加载。
  const broken = useRefState(null)
  if (!(broken.current instanceof Set)) broken.current = new Set()
  useEffect(() => () => decryptJob.current?.abort(), [account.active])

  useEffect(() => {
    const active = account.active
    if (!active) {
      setTalkers(INITIAL_TALKERS)
      return undefined
    }
    const controller = new AbortController()
    setTalkers({ status: 'loading', rows: [], error: null })
    void (async () => {
      try {
        const rows = await api.sessions(active, { signal: controller.signal })
        if (controller.signal.aborted) return
        setTalkers({ status: 'ready', rows: talkerRows(rows), error: null })
      } catch (err) {
        if (err?.name === 'AbortError' || controller.signal.aborted) return
        setTalkers({ status: 'error', rows: [], error: err })
      }
    })()
    return () => controller.abort()
  }, [account.active, talkersAt])

  /** 换筛选条件时清掉勾选与已打开的详情。 */
  const resetSelection = useCallback(() => {
    setMarked([])
    setViewer(CLOSED_VIEWER)
    setConfirming(false)
  }, [])

  /** 选时间档。「自定义」只切换状态，不改已生效的范围。 */
  const pickPreset = useCallback((next) => {
    if (!RESOURCE_PRESETS.some((entry) => entry.key === next)) return
    if (next === 'custom') {
      setDraft({ start: custom.start, end: custom.end, error: custom.error, active: true })
      return
    }
    setDraft(null)
    setApplied({ preset: next, range: resourceRange(next, now) })
    resetSelection()
  }, [now, custom.start, custom.end, custom.error, resetSelection])

  /** 改起止日期：两头都合法才生效，不合法就在控件旁说明。 */
  const editCustom = useCallback(({ start = '', end = '' } = {}) => {
    const result = customResourceRange(start, end, now)
    setDraft({ start, end, error: result.error, active: true })
    if (!result.range) return
    if (result.range.start === range.start && result.range.end === range.end) return
    setApplied({ preset: 'custom', range: result.range })
    resetSelection()
  }, [now, range.start, range.end, resetSelection])

  /** 切换分档。 */
  const pickTab = useCallback((next) => {
    if (next === kindTab) return
    setTab(next)
    resetSelection()
  }, [kindTab, resetSelection])

  /** 只看某个联系人；选择绑定当前账号。 */
  const pickTalker = useCallback((id) => {
    setTalker({ account: account.active, id })
    resetSelection()
  }, [account.active, resetSelection])

  /** 打开详情。 */
  const openViewer = useCallback((item) => setViewer({ key: item.key, info: false }), [])
  /** 打开详情并展开信息面板。 */
  const openInfo = useCallback((item) => setViewer({ key: item.key, info: true }), [])
  /** 关闭详情。 */
  const closeViewer = useCallback(() => setViewer(CLOSED_VIEWER), [])

  /** 切换一条的勾选。 */
  const toggleMark = useCallback((item) => {
    if (!item?.key) return
    setMarked((previous) => {
      const list = Array.isArray(previous) ? previous : []
      return list.includes(item.key) ? list.filter((key) => key !== item.key) : [...list, item.key]
    })
  }, [])

  /** 跳到原会话；跳不过去时只给提示，不借用删除失败的样式。 */
  const jumpToChat = useCallback((item) => {
    setViewer(CLOSED_VIEWER)
    if (!goTo('chat', { talker: item.talker, name: item.name })) {
      setDelete({ key: null, error: null, notice: '主面板还没准备好，切不过去；稍等一下再点。' })
      return
    }
    setDelete(INITIAL_DELETE)
  }, [])

  const { remove, reload, loadMore } = stream

  /** 删掉一条的解密缓存，并如实显示结局。 */
  const removeItem = useCallback(async (item) => {
    setDelete({ key: item.key, error: null, notice: '' })
    const outcome = await remove(item)
    if (outcome.error) {
      setDelete({ key: null, error: { item, error: outcome.error }, notice: '' })
      return
    }
    setDelete({ key: null, error: null, notice: outcome.notice })
    setViewer((previous) => (settle(previous, CLOSED_VIEWER).key === item.key ? CLOSED_VIEWER : previous))
    setMarked((previous) => (Array.isArray(previous) ? previous.filter((key) => key !== item.key) : []))
  }, [remove])

  /** 卡片共用的一组稳定回调，避免每次渲染都重画全部卡片。 */
  const cardActions = useMemo(() => ({
    open: openViewer,
    info: openInfo,
    toggle: toggleMark,
    jump: jumpToChat,
    remove: (item) => void removeItem(item),
    failed: (key) => {
      if (broken.current instanceof Set) broken.current.add(key)
    },
  }), [openViewer, openInfo, toggleMark, jumpToChat, removeItem])

  const targets = items.filter((item) => markedSet.has(item.key))
  const markedCount = targets.length
  const imageTargets = targets.filter((item) => item.kind === 'image')
  const busy = batch.running === true || decrypt.running === true

  /** 批量删缓存：逐条调用 `media.delete`，按三种结局分别计数。 */
  const runBatch = useCallback(async () => {
    setConfirming(false)
    if (targets.length === 0 || busy) return
    const progress = { ...INITIAL_BATCH, running: true, total: targets.length, outcomes: {} }
    setBatch({ ...progress })
    for (const item of targets) {
      const outcome = await remove(item)
      progress.done += 1
      if (outcome.error) {
        progress.failed += 1
        progress.outcomes[item.key] = { tone: 'failed', text: '没删掉' }
      } else if (outcome.removed === true) progress.removed += 1
      else progress.missing += 1
      setBatch({ ...progress })
    }
    setBatch({ ...progress, running: false, outcomes: { ...progress.outcomes } })
    // 失败的留着勾选，方便再试。
    setMarked(Object.keys(progress.outcomes))
    setDelete(INITIAL_DELETE)
  }, [targets, busy, remove])

  /** 批量解密选中的图片：有限并发地请求媒体路由，让服务端预先解出缓存。 */
  const runDecrypt = useCallback(async () => {
    if (imageTargets.length === 0 || busy) return
    const owner = account.active
    const controller = new AbortController()
    decryptJob.current = controller
    const progress = { ...INITIAL_DECRYPT, running: true, total: imageTargets.length }
    const active = new Set()
    const outcomes = {}
    const done = []
    /** 发布当前进度。 */
    const publish = (running) => setDecrypt({ ...progress, running, active: [...active], outcomes: { ...outcomes } })
    let cursor = 0
    /** 一个工作循环，依次领取下一张。 */
    const worker = async () => {
      while (cursor < imageTargets.length && !controller.signal.aborted) {
        const item = imageTargets[cursor]
        cursor += 1
        active.add(item.key)
        publish(true)
        const result = await decryptOne(urlOf(owner, item), controller.signal)
        if (controller.signal.aborted) return
        active.delete(item.key)
        progress.done += 1
        progress[result] += 1
        outcomes[item.key] = { tone: result === 'ok' ? 'ok' : 'failed', text: DECRYPT_LABELS[result] }
        if (result === 'ok') done.push(item.key)
        publish(true)
      }
    }
    publish(true)
    await Promise.all(Array.from({ length: Math.min(DECRYPT_CONCURRENCY, imageTargets.length) }, worker))
    if (controller.signal.aborted) return
    decryptJob.current = null
    publish(false)
    const again = done.filter((key) => broken.current.delete(key))
    if (again.length > 0) {
      setRetries((previous) => {
        const next = { ...settle(previous, {}) }
        for (const key of again) next[key] = (next[key] ?? 0) + 1
        return next
      })
    }
    setBatch(INITIAL_BATCH)
  }, [imageTargets, busy, account.active])

  /** 多画一批；已经全画出来就取下一页。 */
  const showMore = useCallback(() => {
    if (visible < items.length) setShown({ scope, count: visible + RENDER_BATCH })
    else if (stream.hasMore) {
      setShown({ scope, count: items.length + RENDER_BATCH })
      void loadMore()
    }
  }, [visible, items.length, scope, stream.hasMore, loadMore])

  /** 滚动接近底部时自动续上。 */
  const onScroll = (event) => {
    const node = event.currentTarget
    if (!node || stream.loadingMore || stream.moreError) return
    if (node.scrollHeight - node.scrollTop - node.clientHeight > SCROLL_AHEAD) return
    if (visible < items.length || stream.hasMore) showMore()
  }

  const index = viewerKey === null ? -1 : items.findIndex((item) => item.key === viewerKey)
  const currentItem = index >= 0 ? items[index] : null
  const count = items.length

  /** 在详情里前后切换，保留信息面板的开合状态。 */
  const step = useCallback((delta) => {
    const target = items[index + delta]
    if (target) {
      setViewer({ key: target.key, info: viewer.info === true })
      if (delta > 0 && index + delta >= items.length - 3 && stream.hasMore && !stream.moreError) void loadMore()
    } else if (delta > 0 && stream.hasMore) void loadMore()
  }, [items, index, viewer.info, stream.hasMore, stream.moreError, loadMore])
  /** 上一条。 */
  const prev = useCallback(() => {
    if (index > 0) step(-1)
  }, [index, step])
  /** 下一条。 */
  const next = useCallback(() => step(1), [step])
  /** 开合详情信息面板。 */
  const toggleInfo = useCallback(() => {
    setViewer((previous) => {
      const open = settle(previous, CLOSED_VIEWER)
      return { ...open, info: open.info !== true }
    })
  }, [])
  /** 取消批量删缓存确认。 */
  const cancelConfirm = useCallback(() => setConfirming(false), [])

  /** 刷新当前条件并重新从第一批开始画。 */
  const refresh = () => {
    setShown(null)
    setBatch(INITIAL_BATCH)
    setDecrypt(INITIAL_DECRYPT)
    resetSelection()
    reload()
  }

  const outcomes = { ...decrypt.outcomes, ...batch.outcomes }
  const visibleItems = items.slice(0, visible)
  const loading = stream.status === 'loading'
  const ready = stream.status === 'ready' && count > 0

  return h('div', { className: 'wl-resources', 'data-view': 'grid', 'data-viewer': currentItem ? 'open' : undefined },
    h('header', { className: 'wl-res-card', 'aria-label': '资源浏览' },
      h('div', { className: 'wl-res-card-top' },
        h(KindTabs, { active: kindTab, onPick: pickTab }),
        h('div', { className: 'wl-res-card-actions' },
          h('button', {
            type: 'button', className: 'wl-res-btn', 'data-action': 'refresh',
            disabled: !account.active || loading || stream.loadingMore === true || busy, onClick: refresh,
          }, h(ResIcon, { name: loading ? 'Loader2' : 'RefreshCw', size: 14, spin: loading }), '刷新'),
          kindTab !== 'video' ? h('button', {
            type: 'button', className: 'wl-res-btn', 'data-action': 'batch-decrypt',
            disabled: imageTargets.length === 0 || busy,
            title: '预先解密选中的图片，生成本插件的解密缓存',
            onClick: () => void runDecrypt(),
          }, decrypt.running ? `解密中 ${decrypt.done}/${decrypt.total}` : '批量解密') : null,
          h('button', {
            type: 'button', className: 'wl-res-btn wl-res-danger', 'data-action': 'batch-delete',
            disabled: markedCount === 0 || busy,
            title: '逐条删掉这些媒体的本机解密缓存（微信的原图不动）',
            onClick: () => setConfirming(true),
          }, batch.running ? `删除中 ${batch.done}/${batch.total}` : `批量删缓存${markedCount > 0 ? `（${markedCount}）` : ''}`))),
      h('div', { className: 'wl-res-filters' },
        h(ContactFilter, {
          status: talkers.status,
          rows: talkers.rows,
          value: talkerId,
          error: talkers.error,
          onPick: pickTalker,
          onRetry: () => setTalkersAt((at) => (Number(at) || 0) + 1),
        }),
        h(RangeFilter, { preset, custom, onPreset: pickPreset, onCustom: editCustom }))),
    h(SummaryLine, { stream, count, markedCount, tab: kindTab }),
    h(SkippedLine, { scanned: stream.view?.scanned }),
    h(BatchLine, { batch, onDismiss: () => setBatch(INITIAL_BATCH) }),
    h(DecryptLine, { decrypt, onDismiss: () => setDecrypt(INITIAL_DECRYPT) }),
    deleteState.error && !currentItem
      ? h(FailureReport, {
        error: deleteState.error.error,
        title: '没能删掉这条缓存',
        retryLabel: '再试一次',
        onRetry: () => void removeItem(deleteState.error.item),
        className: 'wl-report-inline',
      })
      : null,
    deleteState.notice ? h(Notice, { text: deleteState.notice, onDismiss: () => setDelete(INITIAL_DELETE) }) : null,
    h('div', {
      key: scope, className: 'wl-res-body', 'data-status': stream.status, 'data-filled': ready ? 'true' : 'false', onScroll,
    },
      h(MediaBody, {
        account: account.active,
        accountStatus: account.status,
        accountError: account.error,
        stream,
        items,
        tab: kindTab,
        count,
        onRetry: reload,
        content: ready ? h(ResourceCards, {
          items: visibleItems,
          account: account.active,
          selectedKey: viewerKey,
          marked: markedSet,
          deletingKey: deleteState.key,
          decrypting: new Set(Array.isArray(decrypt.active) ? decrypt.active : []),
          outcomes,
          retries,
          actions: cardActions,
        }) : null,
      }),
      ready ? h(StreamFooter, { hidden: count - visibleItems.length, stream, onMore: showMore }) : null),
    confirming === true && markedCount > 0 ? h(ConfirmDialog, {
      title: '批量删缓存',
      message: `将删除选中 ${markedCount} 条在本插件里的解密缓存，并把它们移出当前列表。微信里的原文件不会改动，刷新后可以重新看到。`,
      confirmLabel: '删除缓存',
      onConfirm: () => void runBatch(),
      onCancel: cancelConfirm,
    }) : null,
    // 详情查看器是页面根节点的直接子元素，只覆盖插件面板。
    currentItem ? h(MediaViewer, {
      item: currentItem,
      index,
      count,
      account: account.active,
      deleting: deleteState.key === viewerKey,
      deleteError: deleteState.error?.item?.key === viewerKey ? deleteState.error.error : null,
      info: viewer.info === true,
      hasMore: stream.hasMore === true,
      onToggleInfo: toggleInfo,
      onPrev: prev,
      onNext: next,
      onClose: closeViewer,
      onJump: jumpToChat,
      onDelete: cardActions.remove,
    }) : null)
}

/** 冒烟钩子：交给测试直接验证的纯函数。 */
export const RESOURCES_TEST_HOOKS = Object.freeze({
  deleteOutcome,
  decryptOne,
})
Component.RESOURCES_TEST_HOOKS = RESOURCES_TEST_HOOKS
