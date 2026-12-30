// 数据库备份页（`backup`）：创建、选择、载入微信 Live 自己的缓存快照。
//
// 布局：页头（标题 + 创建备份 / 选择备份 / 载入）→ 资源勾选 → 信息框 → 状态行
// → 四张统计卡 → 备份信息 → 载入结果。
//
// 几条不能踩的线：
// 1. 备份对象是微信 Live 自己的缓存，信息框「说明」一行在任何阶段都原话写明。
// 2. 进度、统计和载入结论都照抄 Host；页面不估算。
// 3. 失败走 `FailureReport`，不画成空结果。
// 4. `inspect` 成功才解锁「载入」。
// 5. 不 import `lib/live/backup.js`（那是 Host 那一半）。
import { h, useCallback, useEffect, useState } from '../../react.js'
import * as api from '../../api.js'
import { useAccount } from '../../components/account-bar.js'
import { EmptyState, FailureReport } from '../../report.js'
import { settle } from '../../state.js'
import { BackupIcon } from './icons.js'

/** 任务表的轮询间隔（毫秒）。 */
export const POLL_MS = 1200

/** 那句话。**一字不改**：冒烟在源码与 `client.js` 里逐字找它。 */
export const SNAPSHOT_WARNING = '这是微信 Live 的数据快照，不是微信数据库的恢复源'

/** 紧接着那句话，说明备份内容和还原不了的范围。 */
export const SNAPSHOT_DETAIL = '备份的是微信 Live 自己的缓存：会话索引、分析结果，以及按勾选打包的'
  + '已缓存图片、视频与文件。它一次都没读过微信的数据库，所以也还原不了聊天记录——'
  + '微信的数据丢了，要从微信自己的备份里找。'

/** 没有删除 op，只说明归档怎么处理。 */
export const DELETE_NOTE = '这一版没有「删除备份」的开关：归档就是一个普通的 .tar.gz 文件，'
  + '想删就打开它所在的文件夹自己删。删掉就没了，这一页也恢复不了——'
  + '它只是 Live 的缓存快照，删掉不等于微信的聊天记录少了一份（那些在微信自己那边）。'

/** 默认归档位置的说明（与 `paths.js` 的默认值一致）。 */
export const ARCHIVE_HOME = '「文档」里的「微信 Live」文件夹（~/Documents/微信 Live/，改过导出路径则以导出路径为准）'

/** 资源勾选项。 */
export const RESOURCE_OPTIONS = Object.freeze([
  { id: 'images', label: '图片', icon: 'image', hint: '一并打包缓存里已有的图片' },
  { id: 'videos', label: '视频', icon: 'video', hint: '一并打包缓存里已有的视频文件' },
  { id: 'files', label: '文件', icon: 'file', hint: '一并打包媒体缓存里的其他文件' },
])

const NO_RESOURCES = Object.freeze({ images: false, videos: false, files: false })

/** 勾选结果 → `backup.create` 的 `includeMedia`：全选 / 全不选用布尔，部分选择用按类对象。 */
export function mediaParam(resources) {
  const choice = Object.fromEntries(RESOURCE_OPTIONS.map(({ id }) => [id, resources?.[id] === true]))
  const picked = Object.values(choice).filter(Boolean).length
  if (picked === 0) return false
  if (picked === RESOURCE_OPTIONS.length) return true
  return choice
}

/** 任务在界面上的一句话状态（与 Host 的四种状态对应）。 */
export function taskNote(task) {
  const state = task?.state
  const progress = task?.progress ?? {}
  const done = Number(progress.done) || 0
  const total = Number(progress.total) || 0
  if (state === 'running') {
    if (task?.kind === 'load') return '正在载入…'
    if (progress.phase === 'scan') return '正在数缓存里有多少东西…'
    if (progress.phase === 'write') return '正在写归档…'
    if (progress.phase === 'verify') return '正在核对刚写出来的归档…'
    return total > 0 ? `进行中（${done}/${total}）` : '进行中…'
  }
  if (state === 'done') {
    if (task?.kind === 'load') {
      const result = task.result ?? {}
      if (result.outcome === 'unchanged') return '已载入：什么都没变'
      return `已载入：新增 ${Number(result.added) || 0}、已存在 ${Number(result.existed) || 0}`
    }
    return '备份完成'
  }
  if (state === 'cancelled') return '已取消'
  if (state === 'failed') return '没有成功'
  return '排队中'
}

/** 任务语气。 */
export const TASK_TONE = { running: 'busy', done: 'good', cancelled: 'muted', failed: 'bad' }

/** 字节 → 可读大小。 */
export function sizeLabel(bytes) {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n <= 0) return '0 B'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
}

/** ISO 时间 → 本地可读；读不出来就原样给。 */
export function timeLabel(value) {
  if (typeof value !== 'string' || !value) return '时间未知'
  const at = Date.parse(value)
  if (Number.isNaN(at)) return value
  const date = new Date(at)
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 两份时间谁新：`'older' | 'newer' | null`。 */
export function compareAge(archiveAt, newestAt) {
  const a = Date.parse(String(archiveAt ?? ''))
  const b = Date.parse(String(newestAt ?? ''))
  if (Number.isNaN(a) || Number.isNaN(b)) return null
  return a < b ? 'older' : 'newer'
}

/** 从任务表里取已知最近一次打包时间；没有就是 `null`。 */
export function newestWriteAt(tasks) {
  let newest = null
  for (const task of Array.isArray(tasks) ? tasks : []) {
    if (task?.kind !== 'create' || task.state !== 'done') continue
    const at = String(task.manifest?.createdAt ?? '')
    if (Number.isNaN(Date.parse(at))) continue
    if (newest === null || Date.parse(at) > Date.parse(newest)) newest = at
  }
  return newest
}

/** 清单摘要：账号、时间与一行包含内容。 */
export function manifestSummary(manifest) {
  if (!manifest || typeof manifest !== 'object') return null
  const counts = manifest.counts ?? {}
  const files = Number(counts.files) || 0
  const media = Number(counts.media) || 0
  const parts = [`${files} 个索引文件`]
  parts.push(manifest.includesMedia === true ? `${media} 个媒体文件` : '不含媒体')
  if (Number(counts.bytes) > 0) parts.push(sizeLabel(counts.bytes))
  return {
    account: String(manifest.account ?? ''),
    createdAt: String(manifest.createdAt ?? ''),
    includesMedia: manifest.includesMedia === true,
    counts: { files, media, bytes: Number(counts.bytes) || 0 },
    line: parts.join(' · '),
  }
}

/**
 * 四张统计卡的数字。没选中时全是 0；选中后照抄 Host 从归档条目算出的 `contents`。
 * Host 没给 `contents` 时，记录数未知，返回 `null`。
 */
export function backupStats(selection) {
  if (!selection?.manifest) return { stores: 0, tables: 0, records: 0, resources: 0 }
  const contents = selection.contents
  const counts = selection.manifest.counts ?? {}
  const tables = Number(counts.files) || 0
  const media = Number(counts.media) || 0
  if (!contents || typeof contents !== 'object') {
    return { stores: tables + media > 0 ? 1 : 0, tables, records: null, resources: media }
  }
  return {
    stores: Number(contents.stores) || 0,
    tables: Number(contents.tables) || 0,
    records: Number(contents.records) || 0,
    resources: Number(contents.resources?.total) || 0,
  }
}

/** 数字 → 带千分位的文本；未知显示破折号。 */
export function numberLabel(value) {
  return value === null || value === undefined ? '—' : Number(value).toLocaleString('zh-CN')
}

/** 页面阶段：失败先判。 */
export function backupStage({ account, tasksStatus } = {}) {
  if (!account) return 'no-account'
  if (tasksStatus === 'error') return 'error'
  if (tasksStatus === 'loading') return 'loading'
  if (tasksStatus === 'ready') return 'ready'
  return 'idle'
}

/** 统一外观的按钮。 */
export function BackupButton({ action, label, icon, primary, disabled, onClick, title }) {
  return h('button', {
    type: 'button',
    className: primary ? 'wl-bak-btn wl-bak-btn-primary' : 'wl-bak-btn',
    'data-action': action,
    disabled: disabled === true,
    title,
    onClick: () => onClick?.(),
  }, icon ? h(BackupIcon, { name: icon }) : null, h('span', null, label))
}

/** 页头：标题、副标题和三个主操作。 */
export function BackupHeader({ busy, canLoad, actions }) {
  return h('header', { className: 'wl-bak-head' },
    h('div', { className: 'wl-bak-head-main' },
      h('h1', { className: 'wl-bak-heading' }, '数据库备份'),
      h('p', { className: 'wl-bak-subheading' }, '微信 Live 缓存快照的备份与载入')),
    h('div', { className: 'wl-bak-head-actions' },
      h(BackupButton, { action: 'create', label: '创建备份', icon: 'create', primary: true, disabled: busy, onClick: actions.create }),
      h(BackupButton, { action: 'pick', label: '选择备份', icon: 'archive', disabled: busy, onClick: actions.openPicker }),
      h(BackupButton, { action: 'load', label: '载入', icon: 'load', disabled: busy || !canLoad, onClick: actions.load, title: '把选中的备份包载入到当前账号的缓存' })))
}

/** 图片 / 视频 / 文件 三个勾选。 */
export function ResourceOptions({ resources, busy, onToggle }) {
  const choice = settle(resources, NO_RESOURCES)
  return h('section', { className: 'wl-bak-options', 'aria-label': '资源备份选项' },
    RESOURCE_OPTIONS.map((option) => {
      const checked = choice[option.id] === true
      return h('label', {
        key: option.id,
        className: 'wl-bak-option',
        'data-checked': checked ? 'true' : 'false',
        'data-disabled': busy ? 'true' : 'false',
        title: option.hint,
      },
      h('input', {
        type: 'checkbox',
        className: 'wl-bak-check',
        'data-toggle': option.id,
        checked,
        disabled: busy === true,
        onChange: (event) => onToggle?.(option.id, event.target.checked === true),
      }),
      h(BackupIcon, { name: option.icon }),
      h('span', null, option.label))
    }))
}

/** 信息框里的一行。 */
export function InfoLine({ id, label, children }) {
  return h('div', { className: 'wl-bak-info-line', 'data-info': id },
    h('strong', { className: 'wl-bak-info-label' }, label),
    h('div', { className: 'wl-bak-info-value' }, children))
}

/** 「说明」里的快照声明，永远在场。 */
export function SnapshotNotice() {
  return h('div', { className: 'wl-bak-notice', 'data-notice': 'snapshot', role: 'note' },
    h('b', { className: 'wl-bak-notice-title' }, SNAPSHOT_WARNING),
    h('span', { className: 'wl-bak-notice-detail' }, `。${SNAPSHOT_DETAIL}`))
}

/** 信息框：当前数据源、备份包、说明。 */
export function BackupInfo({ account, sourceDir, archiveDir, selection }) {
  const source = sourceDir
    || (account ? `${account} 的微信 Live 缓存目录（live-cache）` : '尚未连接微信账号')
  const where = archiveDir || ARCHIVE_HOME
  const archive = selection?.path
    || `还没有选择。点「创建备份」生成一份（保存在${where}），或用「选择备份」打开已有的`
  return h('section', { className: 'wl-bak-info' },
    h(InfoLine, { id: 'source', label: '当前数据源' }, source),
    h(InfoLine, { id: 'archive', label: '备份包' }, archive),
    h(InfoLine, { id: 'about', label: '说明' }, h(SnapshotNotice)))
}

/** 状态行：当前动作、进度、错误与取消。 */
export function StatusBand({ task, page, inspect, selection, onCancel }) {
  let title = '等待操作'
  let tone = 'muted'
  let working = false
  if (inspect?.status === 'loading') {
    title = '正在读取备份包…'
    tone = 'busy'
    working = true
  } else if (page.sending) {
    title = page.sending === 'load' ? '正在载入…' : '正在创建备份…'
    tone = 'busy'
    working = true
  } else if (task) {
    title = taskNote(task)
    tone = TASK_TONE[task.state] ?? 'muted'
    working = task.state === 'running'
  } else if (page.note) {
    title = page.note
    tone = page.failed ? 'bad' : 'good'
  }
  const running = task?.state === 'running' ? task : null
  const done = Number(running?.progress?.done) || 0
  const total = Number(running?.progress?.total) || 0
  const read = running?.kind === 'create' ? Number(running.progress?.bytes) || 0 : 0
  const detail = read > 0 ? `已经读了 ${sizeLabel(read)}` : (selection?.path || running?.archivePath || '未选择备份包')

  return h('section', {
    className: 'wl-bak-status',
    'data-status': tone,
    'data-task': task?.id,
    'data-state': task?.state,
    'aria-live': 'polite',
  },
  h('div', { className: 'wl-bak-status-icon' }, h(BackupIcon, { name: 'status', size: 22 })),
  h('div', { className: 'wl-bak-status-body' },
    h('div', { className: 'wl-bak-status-title', 'data-tone': tone }, title),
    h('div', { className: 'wl-bak-status-detail', title: detail }, detail),
    task && page.note ? h('p', { className: 'wl-bak-note', 'data-note': page.failed ? 'bad' : 'true' }, page.note) : null,
    task?.error?.detail ? h('p', { className: 'wl-bak-error' }, task.error.detail) : null,
    task?.error?.suggestion ? h('p', { className: 'wl-bak-note' }, task.error.suggestion) : null,
    working
      ? h('div', {
        className: 'wl-bak-progress',
        role: 'progressbar',
        'aria-valuemin': 0,
        'aria-valuemax': total > 0 ? total : undefined,
        'aria-valuenow': total > 0 ? done : undefined,
        'data-indeterminate': total > 0 ? 'false' : 'true',
      }, h('span', {
        className: 'wl-bak-progress-fill',
        style: total > 0 ? { width: `${Math.min(100, Math.round((done / total) * 100))}%` } : undefined,
      }))
      : null),
  running
    ? h(BackupButton, { action: 'cancel', label: '取消', disabled: page.busy === true, onClick: () => onCancel(running.id) })
    : null)
}

const STAT_CARDS = [
  { id: 'stores', label: '缓存库', icon: 'store', hint: '备份包里的账号缓存库数量' },
  { id: 'tables', label: '缓存表', icon: 'table', hint: '备份包里的缓存文件数量，每个缓存文件算一张表' },
  { id: 'records', label: '记录', icon: 'rows', hint: '各缓存表里实际记录的条数之和' },
  { id: 'resources', label: '资源', icon: 'archive', hint: '备份包里的图片、视频和文件数量' },
]

/** 四张统计卡。 */
export function BackupStats({ selection }) {
  const stats = backupStats(selection)
  return h('section', { className: 'wl-bak-stats', 'aria-label': '备份包统计' },
    STAT_CARDS.map((card) => h('div', { key: card.id, className: 'wl-bak-stat', 'data-stat': card.id, title: card.hint },
      h(BackupIcon, { name: card.icon, size: 18 }),
      h('span', { className: 'wl-bak-stat-label' }, card.label),
      h('strong', { className: 'wl-bak-stat-value', 'data-stat-value': card.id }, numberLabel(stats[card.id])))))
}

/** 资源明细的一句话。 */
export function resourceLine(manifest, contents) {
  const total = Number(manifest?.counts?.media) || 0
  if (manifest?.includesMedia !== true) return '不含媒体'
  const r = contents?.resources
  if (!r) return `${total} 个媒体文件`
  return `图片 ${Number(r.images) || 0} / 视频 ${Number(r.videos) || 0} / 文件 ${Number(r.files) || 0}`
}

/** 选中备份包的详细信息。 */
export function BackupDetail({ selection, newestAt, busy, onReveal }) {
  const { manifest, contents, archive, path } = selection
  const summary = manifestSummary(manifest)
  if (!summary) return null
  const stale = newestAt ? compareAge(summary.createdAt, newestAt) : null
  const version = `${String(manifest.format ?? 'wechat-live-backup')} v${String(manifest.schemaVersion ?? '?')}`
  const bytes = Number(archive?.bytes) || 0
  const items = [
    { id: 'account', label: '来源账号', value: summary.account || '（清单里没写）' },
    { id: 'version', label: '版本', value: version },
    { id: 'resources', label: '资源', value: resourceLine(manifest, contents) },
    { id: 'size', label: '大小', value: [bytes > 0 ? `归档 ${sizeLabel(bytes)}` : '', summary.counts.bytes > 0 ? `原始 ${sizeLabel(summary.counts.bytes)}` : ''].filter(Boolean).join(' · ') || '—' },
  ]
  const tables = Array.isArray(contents?.tableList) ? contents.tableList : []
  const uncounted = Number(contents?.uncounted) || 0
  return h('section', { className: 'wl-bak-detail', 'data-summary': 'ready' },
    h('div', { className: 'wl-bak-detail-head' },
      h('h2', { className: 'wl-bak-detail-title' }, '备份信息'),
      h('div', { className: 'wl-bak-row-actions' },
        h('span', { className: 'wl-bak-muted' }, timeLabel(summary.createdAt)),
        h(BackupButton, { action: 'reveal', label: '打开所在文件夹', disabled: busy === true, onClick: () => onReveal?.(path) }))),
    h('dl', { className: 'wl-bak-detail-grid' },
      items.map((item) => h('div', { key: item.id, className: 'wl-bak-detail-item', 'data-detail-item': item.id },
        h('dt', { className: 'wl-bak-muted' }, item.label),
        h('dd', { className: 'wl-bak-detail-value', title: item.value }, item.value)))),
    tables.length > 0
      ? h('ul', { className: 'wl-bak-tables' },
        tables.map((table) => h('li', { key: table.path, className: 'wl-bak-table-row', 'data-table': table.path },
          h('span', { className: 'wl-bak-table-kind' }, table.label),
          h('strong', { className: 'wl-bak-table-count' },
            table.records === null || table.records === undefined ? '未计数' : `${numberLabel(table.records)} 条`),
          h('span', { className: 'wl-bak-table-path', title: table.path }, table.path))))
      : h('p', { className: 'wl-bak-note' }, summary.line),
    uncounted > 0
      ? h('p', { className: 'wl-bak-note' }, `有 ${uncounted} 个缓存文件无法按 JSON 计数，未计入「记录」。`)
      : null,
    stale === 'older'
      ? h('p', { className: 'wl-bak-warn', 'data-warn': 'older' },
        `注意：当前缓存里最近一次写入是 ${timeLabel(newestAt)}，比这份备份新——`
        + '载入只补缺，那些更新过的文件不会被覆盖，你会停在它们现在的版本上。')
      : null,
    h('p', { className: 'wl-bak-note' }, '载入只补缺：当前缓存里已有的同名文件算「已存在」，原样保留。'))
}

/** 比本地旧时的二次确认。 */
export function LoadConfirm({ confirm }) {
  if (!confirm || confirm.asked !== true) return null
  return h('div', { className: 'wl-bak-confirm', 'data-confirm': 'load', role: 'alertdialog' },
    h('p', { className: 'wl-bak-confirm-title' }, confirm.text ?? '这份备份比你现在手上的旧，仍然载入？'),
    h('div', { className: 'wl-bak-row-actions' },
      h(BackupButton, { action: 'load-confirm', label: '仍然载入', primary: true, onClick: confirm.onConfirm }),
      h(BackupButton, { action: 'load-cancel', label: '先不载入', onClick: confirm.onCancel })))
}

/** 载入结果：新增 / 已存在 / 跳过，结论照抄 Host。 */
export function RestoreResult({ task }) {
  if (task?.kind !== 'load' || task.state !== 'done') return null
  const result = task.result ?? {}
  const leftAlone = Array.isArray(result.leftAloneFiles) ? result.leftAloneFiles : []
  const reason = Object.keys(result.leftAloneReasons ?? {})[0] || '这份备份不含媒体'
  const cells = [
    { id: 'added', label: '新增', value: result.added },
    { id: 'existed', label: '已存在', value: result.existed },
    { id: 'skipped', label: '跳过', value: result.skipped },
  ]
  return h('section', { className: 'wl-bak-restore', 'data-restore': result.outcome || 'done' },
    h('div', { className: 'wl-bak-stats' },
      cells.map((cell) => h('div', { key: cell.id, className: 'wl-bak-stat', 'data-result': cell.id },
        h('span', { className: 'wl-bak-stat-label' }, cell.label),
        h('strong', { className: 'wl-bak-stat-value' }, numberLabel(Number(cell.value) || 0))))),
    result.message ? h('p', { className: 'wl-bak-note', 'data-result': 'message' }, String(result.message)) : null,
    leftAlone.length > 0
      ? h('p', { className: 'wl-bak-note', 'data-result': 'left-alone' },
        `这次没动 ${leftAlone.length} 个目标里已有的文件（${reason}，它们还在）`)
      : null)
}

/** 合并本次会话创建的备份与备份目录里的已有归档。 */
export function pickerRows(tasks, catalog) {
  const rows = new Map()
  for (const task of Array.isArray(tasks) ? tasks : []) {
    if (task?.kind !== 'create' || task.state !== 'done' || !task.archivePath) continue
    const summary = manifestSummary(task.manifest)
    rows.set(task.archivePath, {
      path: task.archivePath,
      at: summary?.createdAt ?? '',
      bytes: task.archiveBytes,
      meta: summary?.line ?? '清单里没有内容摘要',
    })
  }
  for (const archive of Array.isArray(catalog?.archives) ? catalog.archives : []) {
    if (!archive?.path || rows.has(archive.path)) continue
    rows.set(archive.path, { path: archive.path, at: archive.modifiedAt, bytes: archive.bytes, meta: archive.name ?? '' })
  }
  return [...rows.values()].sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))
}

/** 「选择备份」打开的选择器。 */
export function BackupPicker({ tasks, catalog, picked, path, busy, actions }) {
  const rows = pickerRows(tasks, catalog)
  const listed = catalog?.status === 'ready'
  return h('section', {
    className: 'wl-bak-picker',
    role: 'dialog',
    'aria-label': '选择备份',
    'data-panel': 'picker',
    onKeyDown: (event) => { if (event.key === 'Escape') actions.closePicker() },
  },
  h('div', { className: 'wl-bak-detail-head' },
    h('h2', { className: 'wl-bak-detail-title' }, '选择备份'),
    h('div', { className: 'wl-bak-row-actions' },
      h(BackupButton, { action: 'reveal-root', label: '打开备份目录', disabled: busy, onClick: () => actions.reveal(null) }),
      h(BackupButton, { action: 'pick-cancel', label: '取消', onClick: actions.closePicker }))),
  catalog?.status === 'error' ? h(FailureReport, { error: catalog.error, onRetry: actions.reloadCatalog }) : null,
  rows.length > 0
    ? h('ul', { className: 'wl-bak-picker-list' },
      rows.map((row) => h('li', { key: row.path, className: 'wl-bak-picker-item' },
        h('button', {
          type: 'button',
          className: 'wl-bak-picker-row',
          'data-action': 'list-pick',
          'data-archive': row.path,
          'data-picked': row.path === picked ? 'true' : 'false',
          onClick: () => actions.pickArchive(row.path),
        },
        h('strong', { className: 'wl-bak-picker-title' }, `${timeLabel(row.at)} · ${sizeLabel(row.bytes)}`),
        h('span', { className: 'wl-bak-muted' }, row.meta),
        h('span', { className: 'wl-bak-picker-path' }, String(row.path))))))
    : (catalog?.status === 'error'
      ? null
      : h('p', { className: 'wl-bak-note', 'data-list': 'empty' }, listed
        ? '备份目录里还没有这个账号的备份。先点「创建备份」生成一份。'
        : '本次启动后还没有创建过备份。以前做好的备份仍在备份目录里，可以把完整路径填到下面。')),
  h('div', { className: 'wl-bak-manual' },
    h('input', {
      className: 'wl-bak-input',
      type: 'text',
      'data-field': 'archive-path',
      placeholder: '其他位置的备份：粘贴 .tar.gz 的完整路径',
      value: path ?? '',
      'aria-label': '备份文件的完整路径',
      onChange: (event) => actions.editPath(event.target.value),
      onKeyDown: (event) => { if (event.key === 'Enter' && String(path ?? '').trim()) actions.inspect() },
    }),
    h(BackupButton, { action: 'inspect', label: '读取', primary: true, disabled: !String(path ?? '').trim(), onClick: actions.inspect })),
  h('p', { className: 'wl-bak-note', 'data-delete-note': 'true' }, DELETE_NOTE))
}

const INITIAL_TASKS = { status: 'idle', tasks: [], error: null, account: null }
const INITIAL_INSPECT = { status: 'idle', manifest: null, contents: null, archive: null, error: null, path: null }
const INITIAL_PAGE = { sending: '', busy: false, note: '', failed: false, taskId: null, picker: false }
const INITIAL_CATALOG = { status: 'idle', sourceDir: '', archiveDir: '', archives: [], error: null }

/** 只留当前账号的任务。 */
export function accountTasks(tasks, account) {
  return (Array.isArray(tasks) ? tasks : []).filter((task) => task && (!account || task.account === account))
}

/** 当前要在状态行展示的任务：本次发起的那个，或仍在运行的那个。 */
export function currentTask(tasks, taskId) {
  return tasks.find((task) => task.id === taskId) ?? tasks.find((task) => task.state === 'running') ?? null
}

/**
 * 当前选中且已校验的备份包。刚创建完的那份由 Host 在收尾时校验过，直接作为选中项。
 */
export function selectionOf(inspect, task) {
  if (task?.kind === 'create' && task.state === 'done' && task.manifest && task.archivePath) {
    return {
      status: 'ready',
      manifest: task.manifest,
      contents: task.contents ?? null,
      archive: { path: task.archivePath, bytes: task.archiveBytes },
      error: null,
      path: task.archivePath,
    }
  }
  if (inspect?.status === 'ready' && inspect.manifest) {
    const path = inspect.path || inspect.archive?.path
    return path ? { ...inspect, path } : null
  }
  return null
}

/** 页面全部内容，状态由外部传入。 */
export function BackupBody({ stage, state, actions, account, resources, path, inspect, tasks, catalog, newestAt, confirmLoad }) {
  const page = settle(state, INITIAL_PAGE)
  const view = settle(inspect, INITIAL_INSPECT)
  const shelf = settle(catalog, INITIAL_CATALOG)
  const ready = stage === 'ready' || stage === 'idle'
  const list = ready ? accountTasks(tasks?.tasks, account) : []
  const task = ready ? currentTask(list, page.taskId) : null
  const selection = ready ? selectionOf(view, task?.id === page.taskId ? task : null) : null
  const busy = !ready || Boolean(page.sending) || view.status === 'loading' || list.some((item) => item.state === 'running')
  const sourceDir = shelf.sourceDir || list.find((item) => item.sourceDir)?.sourceDir || ''

  return h('div', { className: 'wl-bak', 'data-stage': stage },
    h(BackupHeader, { busy, canLoad: Boolean(selection), actions }),
    h('div', { className: 'wl-bak-body' },
      h(ResourceOptions, { resources, busy, onToggle: actions.toggleResource }),
      ready && page.picker
        ? h(BackupPicker, { tasks: list, catalog: shelf, picked: selection?.path, path, busy: page.busy === true, actions })
        : null,
      h(BackupInfo, { account, sourceDir, archiveDir: shelf.archiveDir, selection }),
      stage === 'no-account'
        ? h(EmptyState, { text: '还没有可以备份的微信账号', hint: '先在这台电脑上登录微信，再回来点「重试」。' })
        : null,
      stage === 'error' ? h(FailureReport, { error: page.error, onRetry: actions.reload }) : null,
      stage === 'loading' ? h(EmptyState, { text: '正在读备份任务…', hint: '这一步只读状态，不碰任何文件。' }) : null,
      ready
        ? h('div', { className: 'wl-bak-stack' },
          h(StatusBand, { task, page, inspect: view, selection, onCancel: actions.cancel }),
          view.status === 'error' ? h(FailureReport, { error: view.error, onRetry: () => actions.pickArchive(view.path) }) : null,
          h(LoadConfirm, { confirm: confirmLoad }),
          h(BackupStats, { selection }),
          selection
            ? h(BackupDetail, { selection, newestAt: newestAt ?? newestWriteAt(list), busy: page.busy === true, onReveal: actions.reveal })
            : null,
          h(RestoreResult, { task }))
        : null))
}

/** 把新任务并进任务表，避免等下一轮轮询。 */
export function withTask(tasks, task) {
  if (!task?.id) return tasks
  const rest = tasks.filter((item) => item.id !== task.id)
  return [task, ...rest]
}

/** 读取数据源、备份目录和其中已有的归档。 */
export async function readCatalog(account) {
  const view = await api.backupCatalog(account)
  if (!view || !Array.isArray(view.archives)) throw new Error('备份目录清单的格式不对')
  return {
    status: 'ready',
    sourceDir: String(view.sourceDir ?? ''),
    archiveDir: String(view.archiveDir ?? ''),
    archives: view.archives,
    error: null,
  }
}

/** 数据库备份页：持有状态并调用 Host。 */
export function Component() {
  const account = useAccount()
  const active = account.active

  const [rawTasks, setTasks] = useState()
  const tasks = settle(rawTasks, INITIAL_TASKS)
  const [rawPage, setPage] = useState()
  const page = settle(rawPage, INITIAL_PAGE)
  const [rawInspect, setInspect] = useState()
  const inspect = settle(rawInspect, INITIAL_INSPECT)
  const [rawResources, setResources] = useState()
  const resources = settle(rawResources, NO_RESOURCES)
  const [rawCatalog, setCatalog] = useState()
  const catalog = settle(rawCatalog, INITIAL_CATALOG)
  const [rawPath, setPath] = useState()
  const path = typeof rawPath === 'string' ? rawPath : ''
  const [reloadAt, setReloadAt] = useState(0)
  const [rawConfirm, setConfirm] = useState()
  const confirm = settle(rawConfirm, null)

  /** 局部更新页面状态。 */
  const patch = useCallback((fields) => {
    setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), ...fields }))
  }, [])

  const taskAccount = tasks.account
  useEffect(() => {
    if (!active || !taskAccount || taskAccount === active) return
    setTasks(INITIAL_TASKS)
    setInspect(INITIAL_INSPECT)
    setPage(INITIAL_PAGE)
    setCatalog(INITIAL_CATALOG)
    setPath('')
    setConfirm(null)
  }, [active, taskAccount])

  useEffect(() => {
    if (!active) return undefined
    let stopped = false
    const read = async () => {
      try {
        const list = await api.backupList()
        if (stopped) return
        setTasks({ status: 'ready', tasks: list, error: null, account: active })
        // 离开页面再回来时，接上仍在运行的任务。
        const running = accountTasks(list, active).find((task) => task.state === 'running')
        if (running) {
          setPage((previous) => {
            const base = settle(previous, INITIAL_PAGE)
            return base.taskId || base.sending ? base : { ...base, taskId: running.id }
          })
        }
      } catch (err) {
        if (stopped) return
        setTasks((previous) => ({ ...settle(previous, INITIAL_TASKS), status: 'error', error: err, account: active }))
      }
    }
    void read()
    const timer = setInterval(() => { void read() }, POLL_MS)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [active, reloadAt])

  const reloadCatalog = useCallback(() => {
    if (!active) return
    readCatalog(active)
      .then((view) => setCatalog({ ...view, account: active }))
      .catch((err) => setCatalog({ ...INITIAL_CATALOG, status: 'error', error: err, account: active }))
  }, [active])

  useEffect(() => { reloadCatalog() }, [reloadCatalog])

  const mine = accountTasks(tasks.tasks, active)
  const tracked = mine.find((task) => task.id === page.taskId) ?? null
  const selection = selectionOf(inspect, tracked)
  const newestAt = newestWriteAt(mine)

  /** 发起一个后台任务，并把返回的任务立即放进状态行。 */
  const start = useCallback(async (kind, request, keep) => {
    setConfirm(null)
    patch({ sending: kind, note: '', failed: false, picker: false, taskId: null })
    setInspect(keep ?? INITIAL_INSPECT)
    try {
      const result = await request()
      const taskId = result?.taskId ?? result?.task?.id ?? null
      if (result?.task) {
        setTasks((previous) => {
          const base = settle(previous, INITIAL_TASKS)
          return { ...base, tasks: withTask(base.tasks, result.task) }
        })
      }
      patch({ sending: '', taskId })
    } catch (err) {
      patch({ sending: '', failed: true, note: `没交上：${String(err?.message ?? err)}` })
    }
  }, [patch])

  const create = () => {
    if (!active) return
    void start('create', () => api.backupCreate(active, { includeMedia: mediaParam(resources) }), selection)
  }

  /** 选中一份归档并只读校验。 */
  const pickArchive = (archivePath) => {
    const wanted = String(archivePath ?? '').trim()
    if (!wanted) return
    setPath(wanted)
    setConfirm(null)
    patch({ picker: false, note: '', failed: false, taskId: null })
    setInspect({ ...INITIAL_INSPECT, status: 'loading', path: wanted })
    api.backupInspect(wanted).then((view) => {
      setInspect({
        status: 'ready',
        manifest: view?.manifest ?? null,
        contents: view?.contents ?? null,
        archive: view?.archive ?? null,
        error: null,
        path: wanted,
      })
      patch({ note: '备份包已读取' })
    }).catch((err) => {
      setInspect({ ...INITIAL_INSPECT, status: 'error', error: err, path: wanted })
      patch({ failed: true, note: '读取备份失败' })
    })
  }

  /** 真正交出载入任务。 */
  const submitLoad = (chosen) => start('load', () => api.backupLoad(active, chosen.path), chosen)

  /** 载入选中的备份；比本地旧时先确认。 */
  const load = () => {
    if (!active || !selection) return
    if (compareAge(selection.manifest.createdAt, newestAt) === 'older') {
      setConfirm({ asked: true, chosen: selection })
      return
    }
    void submitLoad(selection)
  }

  const cancel = (taskId) => {
    patch({ busy: true })
    api.backupCancel(taskId).then((task) => {
      setTasks((previous) => {
        const base = settle(previous, INITIAL_TASKS)
        return { ...base, tasks: base.tasks.map((item) => (item.id === task?.id ? task : item)) }
      })
      patch({ busy: false, taskId })
    }).catch((err) => patch({ busy: false, failed: true, note: `没取消成：${String(err?.message ?? err)}` }))
  }

  const reveal = (archivePath) => {
    patch({ busy: true })
    api.exportReveal({ path: archivePath }).then((view) => {
      // `opened: false` + `note` 表示没开成，照实显示。
      patch({ busy: false, failed: view?.opened !== true, note: view?.note || (view?.opened === true ? '已在资源管理器里打开。' : '没有打开文件夹。') })
    }).catch((err) => patch({ busy: false, failed: true, note: `打不开：${String(err?.message ?? err)}` }))
  }

  const actions = {
    reload: () => setReloadAt((value) => value + 1),
    reloadCatalog,
    toggleResource: (id, on) => setResources((previous) => ({ ...settle(previous, NO_RESOURCES), [id]: on === true })),
    create,
    openPicker: () => {
      patch({ picker: true })
      reloadCatalog()
    },
    closePicker: () => {
      // 保留已选中的备份包，只更新状态说明。
      if (selection) setInspect(selection)
      patch({ picker: false, taskId: null, failed: false, note: '已取消' })
    },
    editPath: (value) => setPath(String(value ?? '')),
    inspect: () => pickArchive(path),
    pickArchive,
    load,
    cancel,
    reveal,
  }

  const stage = backupStage({ account: active, tasksStatus: tasks.status })
  const confirmLoad = confirm?.asked === true
    ? {
      asked: true,
      text: `这份备份是 ${timeLabel(confirm.chosen.manifest.createdAt)} 做的，比当前缓存最近一次写入`
        + `（${timeLabel(newestAt)}）旧。载入之后，更新过的那些文件不会被覆盖——仍然载入？`,
      onConfirm: () => { void submitLoad(confirm.chosen) },
      onCancel: () => {
        setConfirm(null)
        patch({ failed: false, note: '没有载入。' })
      },
    }
    : null

  return h('div', { className: 'wl-bk-page', 'data-page': 'backup', 'data-stage': stage },
    h(BackupBody, {
      stage,
      state: { ...page, error: tasks.error },
      actions,
      account: active,
      resources,
      path,
      inspect,
      tasks,
      catalog: catalog.account && catalog.account !== active ? INITIAL_CATALOG : catalog,
      newestAt,
      confirmLoad,
    }))
}

// 测试钩子：按值单独渲染各个状态。
export const BACKUP_TEST_HOOKS = Object.freeze({
  BackupBody,
  BackupPicker,
  BackupDetail,
  StatusBand,
  RestoreResult,
  SnapshotNotice,
  manifestSummary,
  backupStats,
  mediaParam,
  selectionOf,
  pickerRows,
})

Component.BACKUP_TEST_HOOKS = BACKUP_TEST_HOOKS
