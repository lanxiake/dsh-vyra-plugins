// 数据库备份页（`backup`）：**创建一份 / 看一份 / 载回一份**微信 Live 自己的数据快照。
//
// ## 这一页最先要说的那句话
//
// 「这是微信 Live 的数据快照，不是微信数据库的恢复源」——设计文档 §5.11 点名要写，也是这一页
// **唯一真正的失败方式**的反面：一个把它读成「能把微信聊回来」的用户，会在真出事那天才发现
// 手里这份东西救不了他。所以这句话不是小字说明，它是页面顶上的第一块（`SnapshotNotice`），
// 源文件里原文出现、`client.js` 产物里也原文出现（冒烟逐字钉住）。**不许弱化、不许删掉**。
//
// ## 结构（对齐 WeFlow `BackupPage`：顶部三个按钮 + 资源选项 + 状态带 + 摘要 + 备份信息 + 恢复结果）
//
//   BackupPage
//   ├─ AccountBar            看的是哪个微信（共用件）
//   ├─ SnapshotNotice        **那句话 + 它到底备份了什么**
//   ├─ 顶部                  创建备份 / 刷新任务 / 备份目录（宿主给的归档目录）
//   ├─ 备份列表              每次备份一行：时间、大小、含不含媒体、（能校验就校验）里面的东西
//   ├─ 创建                  连不连媒体 → 交一个后台任务（`backup.create`）
//   ├─ 选择一份备份          手填路径 / 从列表里点一行 → `backup.inspect` 只读校验 → 清单摘要
//   ├─ 载入                  把校验过的那一份载回**当前账号**（`backup.load`）→ 新增/已存在/跳过
//   ├─ 任务                  每一份的进度、结论、取消、打开所在文件夹
//   └─ 删除风险提示          归档删掉就没了；而**载入只补缺**，不是「恢复微信」
//
// ## 几条不能踩的线
//
// 1. **页说不算数，Host 说才算**：任务的状态、清单的计数、`added/existed/skipped` 都照抄
//    `lib/live/backup.js` 的 `view()`；页面不自己算「大概还剩多少」。
// 2. **失败不画成空结果**：读任务表、校验归档、载入，任何一步失败都走 `FailureReport`
//    （`describeFailure` 的口径）。「还没有任务」只在真的没有时出现。
// 3. **载入之前必须先看过清单**：`inspect` 成功才解锁「载入」——一个连清单都读不出来的归档，
//    载进去只会往用户的缓存里写一半。
// 4. **账号不对就明说**：`backup_account_mismatch` 的原文里带着两个号，页面把那条任务的
//    `error.detail` 原样显示出来，不改成一句「出错了」。
// 5. **页面不删文件**：这一版**没有** `backup.delete` 这个 op（宿主的 rpc 表里没有），
//    所以「删除」这一栏是**说明 + 目录入口**，不是一个点了会失败或悄悄假装成功的按钮。
//    把「删除」画成能点的，就是在替一个不存在的后端许诺（见 `DELETE_NOTE`）。
// 6. 本页**不 import `lib/live/backup.js`**：那是 Host 那一半（`node:fs` / `node:zlib`），
//    一 import 浏览器产物就打不出来了（`export-page.mjs` 里有前车之鉴）。
import { h, useCallback, useEffect, useState } from '../../react.js'
import * as api from '../../api.js'
import { AccountBar, useAccount } from '../../components/account-bar.js'
import { EmptyState, FailureReport } from '../../report.js'
import { settle } from '../../state.js'

/** 任务表的轮询间隔（毫秒）。Host 那边在后台打包，页面只照镜子。 */
export const POLL_MS = 1200

/**
 * 那句话。**一字不改**：冒烟在源码与 `client.js` 里逐字找它，改一个字就红。
 *
 * 设计文档 §5.11 的原文是「这是微信 Live 的数据快照，不是微信数据库的恢复源」。
 */
export const SNAPSHOT_WARNING = '这是微信 Live 的数据快照，不是微信数据库的恢复源'

/** 它到底备份了什么——紧接着那句话，免得「快照」两个字被想成别的东西。 */
export const SNAPSHOT_DETAIL = '备份的是微信 Live 自己的缓存：会话索引、分析结果，以及（可选的）'
  + '它解密出来的图片与文件。它一次都没读过微信的数据库，所以也还原不了聊天记录——'
  + '微信的数据丢了，要从微信自己的备份里找。'

/**
 * 「删除」这一栏要说的话。**这一版没有删除 op**（宿主 `rpc.js` 里没有 `backup.delete`），
 * 所以这里只给「目录在哪」与「删了会怎样」，不给一个假按钮。
 */
export const DELETE_NOTE = '这一版没有「删除备份」的开关：归档就是一个普通的 .tar.gz 文件，'
  + '想删就打开它所在的文件夹自己删。删掉就没了，这一页也恢复不了——'
  + '它只是 Live 的缓存快照，删掉不等于微信的聊天记录少了一份（那些在微信自己那边）。'

/** 任务在界面上的一句话状态（**没有第五种**，与 Host 的四种一一对应）。 */
export function taskNote(task) {
  const state = task?.state
  const progress = task?.progress ?? {}
  const done = Number(progress.done) || 0
  const total = Number(progress.total) || 0
  if (state === 'running') {
    if (progress.phase === 'scan') return '正在数缓存里有多少东西…'
    if (progress.phase === 'write') return '正在写归档…'
    if (progress.phase === 'verify') return '正在核对刚写出来的归档…'
    return total > 0 ? `进行中（${done}/${total}）` : '进行中…'
  }
  if (state === 'done') {
    if (task?.kind === 'load') {
      const result = task.result ?? {}
      // **平局（一个都没新增）单独说**：以前这里画成「已载入：新增 0、已存在 3、跳过 0」，
      // 看着像「成功了」，其实什么都没发生（评审 C1）。话由 Host 给，这里照抄。
      if (result.outcome === 'unchanged') return '已载入：什么都没变'
      return `已载入：新增 ${Number(result.added) || 0}、已存在 ${Number(result.existed) || 0}`
    }
    return '备份完成'
  }
  if (state === 'cancelled') return '已取消'
  if (state === 'failed') return '没有成功'
  return '排队中'
}

/** 任务的语气：给样式与测试一个钩子。 */
export const TASK_TONE = { running: 'busy', done: 'good', cancelled: 'muted', failed: 'bad' }

/** 字节 → 「1.2 MB」这种一眼能读的大小。 */
export function sizeLabel(bytes) {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n <= 0) return '0 B'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
}

/** ISO 时间 → 本地可读；读不出来就原样给（不编一个「刚刚」）。 */
export function timeLabel(value) {
  if (typeof value !== 'string' || !value) return '时间未知'
  const at = Date.parse(value)
  if (Number.isNaN(at)) return value
  const date = new Date(at)
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 两份时间谁新：返回 `'older' | 'newer' | null`（读不出来就是 `null`，不猜）。 */
export function compareAge(archiveAt, newestAt) {
  const a = Date.parse(String(archiveAt ?? ''))
  const b = Date.parse(String(newestAt ?? ''))
  if (Number.isNaN(a) || Number.isNaN(b)) return null
  return a < b ? 'older' : 'newer'
}

/**
 * 当前缓存「最近一次写入」是什么时候——**从任务表里推**，不额外读盘。
 *
 * 任务表里只有一份已经做好的备份时，它自己的清单时间就说明「这份缓存最后一次被打包」的时刻；
 * 没有这份信息时返回 `null`（页面就不说「比你手上的旧」——不猜）。
 *
 * 为什么这么绕：载入的目标是 `backupDirFor(account)`（当前账号的缓存），而缓存里文件的 mtime
 * 页面拿不到（Host 没把它交出来）。取「已知最近一次打包时间」是**保守**的：它只会让这句提醒
 * 少说几次，不会让一句**错**的提醒多出来。
 */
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

/** 清单摘要那一行：这是谁的备份、什么时候做的、里面有什么。 */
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
    // 「包含内容」那一段（WeFlow 的 `backup-detail` / `detail-grid`）：索引与媒体分开说，
    // 不含媒体时**明说**「这份不带媒体」，不让人以为库里一个媒体都没有。
    items: [
      { id: 'index', label: '索引', value: `${files} 个文件` },
      { id: 'media', label: '媒体', value: manifest.includesMedia === true ? `${media} 个文件` : '不含（这份没勾「连图片 / 文件」）' },
      { id: 'bytes', label: '原始大小', value: Number(counts.bytes) > 0 ? sizeLabel(counts.bytes) : '清单里没写' },
      { id: 'format', label: '格式', value: `${String(manifest.format ?? 'wechat-live-backup')} v${String(manifest.schemaVersion ?? '?')}` },
    ],
    line: parts.join(' · '),
  }
}

/** 页面阶段：与其它页同一个形状，**失败先判**。 */
export function backupStage({ account, tasksStatus, error } = {}) {
  if (!account) return 'no-account'
  if (tasksStatus === 'error') return 'error'
  if (tasksStatus === 'loading') return 'loading'
  if (tasksStatus === 'ready') return 'ready'
  return 'idle'
}

/**
 * 页面顶上那一块：**那句话**。永远在，不随账号 / 任务状态消失。
 *
 * `data-notice="snapshot"` 是给冒烟用的钩子——它证明「这句话真的画在页面上」，
 * 而不是只躺在常量里。
 */
export function SnapshotNotice() {
  return h('section', { className: 'wl-bk-notice', 'data-notice': 'snapshot', role: 'note' },
    h('p', { className: 'wl-bk-notice-title' }, SNAPSHOT_WARNING),
    h('p', { className: 'wl-bk-notice-detail' }, SNAPSHOT_DETAIL))
}

/** 「创建一份备份」：连不连媒体，交任务。 */
export function CreatePanel({ includeMedia, busy, onToggleMedia, onCreate }) {
  return h('section', { className: 'wl-bk-panel', 'data-panel': 'create' },
    h('h3', { className: 'wl-bk-title' }, '创建一份备份'),
    h('label', { className: 'wl-bk-toggle' },
      h('input', {
        type: 'checkbox',
        'data-toggle': 'media',
        checked: includeMedia === true,
        onChange: (event) => onToggleMedia(event.target.checked),
      }),
      '连图片 / 文件一起备份（会大很多：归档里放的是解密后的原文件）'),
    h('div', { className: 'wl-bk-actions' },
      h('button', {
        type: 'button',
        className: 'wl-button wl-button-primary',
        'data-action': 'create',
        disabled: busy === true,
        onClick: () => onCreate(),
      }, busy === true ? '提交中…' : '创建备份')),
    // 归档落在哪：**说真的那个地方**（终审 C9）。原来写的是「『PC微信』设置里填的归档目录」，
    // 但设置页从来没有这一项，`backup.js` 也一直用 `paths.js` 的 `liveExportRoot()`：
    // `~/Documents/微信 Live/`，与导出长图同一处。文案与代码只能有一个说法，改的是文案。
    h('p', { className: 'wl-bk-note' },
      '备份的是当前账号的缓存；归档落在「文档」里的「微信 Live」文件夹（'
      + '~/Documents/微信 Live/，与导出的长图同一处；创建完成之后，在下面那份任务的'
      + '「打开所在文件夹」里能直接看到它）。'))
}

/**
 * 「备份列表」（对齐 WeFlow 的「一次备份一行」）：任务表里**做完的创建任务**就是那份备份。
 *
 * 每一行：时间（清单的 `createdAt`）、大小（Host 量的 `archiveBytes`）、包含内容
 * （`manifestSummary` 那一行）、以及两个动作——「看里面有什么」（`inspect`，只读）与
 * 「打开所在文件夹」。**跑着 / 失败的那些不进这里**（它们不是「一份备份」），
 * 任务中心那一段照常画。
 */
export function BackupList({ tasks, onInspect, onReveal, onPick, picked, busy }) {
  const rows = (Array.isArray(tasks) ? tasks : [])
    .filter((task) => task?.kind === 'create' && task.state === 'done' && task.archivePath)
  if (rows.length === 0) {
    return h('section', { className: 'wl-bk-panel', 'data-panel': 'list' },
      h('h3', { className: 'wl-bk-title' }, '备份列表'),
      h('p', { className: 'wl-bk-note', 'data-list': 'empty' },
        '还没有做完的备份。上面点「创建备份」，做完的那一份会出现在这里。'))
  }
  return h('section', { className: 'wl-bk-panel', 'data-panel': 'list' },
    h('h3', { className: 'wl-bk-title' }, '备份列表'),
    h('ul', { className: 'wl-bk-list', role: 'list' },
      rows.map((task) => {
        const summary = manifestSummary(task.manifest)
        return h('li', {
          key: task.id,
          className: 'wl-bk-list-row',
          'data-archive': task.archivePath,
          'data-picked': task.archivePath === picked ? 'true' : undefined,
        },
          h('div', { className: 'wl-bk-list-main' },
            h('strong', { className: 'wl-bk-list-title' },
              `${summary ? timeLabel(summary.createdAt) : '时间未知'} · ${sizeLabel(task.archiveBytes)}`),
            h('span', { className: 'wl-bk-list-meta' }, summary ? summary.line : '清单里没有内容摘要'),
            h('code', { className: 'wl-bk-list-path' }, String(task.archivePath))),
          h('div', { className: 'wl-bk-list-actions' },
            h('button', {
              type: 'button',
              className: 'wl-button',
              'data-action': 'list-inspect',
              disabled: busy === true,
              onClick: () => onInspect?.(task.archivePath),
            }, '看里面有什么'),
            h('button', {
              type: 'button',
              className: 'wl-button wl-button-primary',
              'data-action': 'list-load',
              disabled: busy === true,
              onClick: () => onPick?.(task.archivePath),
            }, '载入这一份'),
            h('button', {
              type: 'button',
              className: 'wl-button',
              'data-action': 'list-reveal',
              disabled: busy === true,
              onClick: () => onReveal?.(task.archivePath),
            }, '打开所在文件夹')))
      })))
}

/** 「选择一份备份」：手填路径 → 校验 → 清单摘要 → 载入。 */
export function InspectPanel({ path, inspect, loading, onEdit, onInspect, onLoad, loadBusy, newestAt, confirmLoad }) {
  const view = settle(inspect, { status: 'idle', manifest: null, error: null, archive: null })
  const summary = view.status === 'ready' ? manifestSummary(view.manifest) : null
  // 「这份比你现在手上的旧吗」：清单时间与**当前缓存**最近的一次写入比。
  // 生产路径上载入的目标就是当前账号的缓存，所以这句话说的正是「你将要拿到的会不会比现在更旧」。
  const stale = summary && newestAt ? compareAge(summary.createdAt, newestAt) : null
  return h('section', { className: 'wl-bk-panel', 'data-panel': 'inspect' },
    h('h3', { className: 'wl-bk-title' }, '载入一份备份'),
    h('label', { className: 'wl-bk-field' },
      h('span', { className: 'wl-bk-field-label' }, '备份文件的完整路径'),
      h('input', {
        className: 'wl-select',
        type: 'text',
        'data-field': 'archive-path',
        placeholder: '例如 C:\\Users\\你\\Documents\\微信 Live\\live-backup-wxid_xxx-20261128-204500.tar.gz',
        value: path ?? '',
        'aria-label': '备份文件的完整路径',
        onChange: (event) => onEdit(event.target.value),
      })),
    h('div', { className: 'wl-bk-actions' },
      h('button', {
        type: 'button',
        className: 'wl-button',
        'data-action': 'inspect',
        disabled: loading === true || !String(path ?? '').trim(),
        onClick: () => onInspect(),
      }, loading === true ? '正在校验…' : '校验这一份'),
      h('button', {
        type: 'button',
        className: 'wl-button wl-button-primary',
        'data-action': 'load',
        // **先校验才解锁载入**：连清单都读不出来的归档，载进去只会写一半。
        disabled: view.status !== 'ready' || loadBusy === true,
        onClick: () => onLoad(),
      }, loadBusy === true ? '载入中…' : '载入到当前账号')),
    view.status === 'error'
      ? h(FailureReport, { error: view.error, onRetry: () => onInspect() })
      : null,
    summary
      ? h('div', { className: 'wl-bk-summary', 'data-summary': 'ready' },
        h('p', { className: 'wl-bk-summary-account' }, `这份备份属于：${summary.account || '（清单里没写）'}`),
        h('p', { className: 'wl-bk-summary-line' }, `${timeLabel(summary.createdAt)} 做的 · ${summary.line}`),
        // 「备份信息」（WeFlow 的 `detail-grid`）：逐项说出来，不只一行拼接。
        h('dl', { className: 'wl-bk-detail-grid', 'data-detail': 'manifest' },
          summary.items.map((item) => h('div', { key: item.id, className: 'wl-bk-detail-item', 'data-detail-item': item.id },
            h('dt', { className: 'wl-bk-detail-label' }, item.label),
            h('dd', { className: 'wl-bk-detail-value' }, item.value)))),
        view.archive?.path
          ? h('p', { className: 'wl-bk-summary-path', 'data-archive': view.archive.path }, String(view.archive.path))
          : null,
        // **「比你手上的旧」必须当场说**（评审 C1）：本地缓存最近一次写入比这份备份晚，
        // 载入之后那些更新的文件**不会被覆盖**——用户会以为回到了备份那一刻，其实停在后来。
        stale === 'older'
          ? h('p', { className: 'wl-bk-summary-warn', 'data-warn': 'older' },
            `注意：当前缓存里最近一次写入是 ${timeLabel(newestAt)}，比这份备份新——`
            + '载入只补缺，那些更新过的文件不会被覆盖，你会停在它们现在的版本上。')
          : null,
        h('p', { className: 'wl-bk-note' },
          '载入**只补缺**：目标里已经有的文件算「已存在」，原样不动——本地缓存可能比备份更新。'))
      : null,
    // 二次确认：**只有真的可能弄丢东西时才要**。
    //   - 「比手上的旧」：confirmLoad 会真问一次（用户点了「确定」才交出任务）；
    //   - 「一个都不会新增」在点下去**之前**是算不出来的（要读目标目录），所以不在这一层拦：
    //     载入完成之后由任务行把那句话原样画出来（`taskNote` 的「什么都没变」）。
    confirmLoad && confirmLoad.asked === true
      ? h('div', { className: 'wl-bk-confirm', 'data-confirm': 'load' },
        h('p', { className: 'wl-bk-confirm-title' }, confirmLoad.text ?? '这份备份比你现在手上的旧，仍然载入？'),
        h('div', { className: 'wl-bk-actions' },
          h('button', {
            type: 'button',
            className: 'wl-button wl-button-primary',
            'data-action': 'load-confirm',
            onClick: () => confirmLoad.onConfirm(),
          }, '仍然载入'),
          h('button', {
            type: 'button',
            className: 'wl-button',
            'data-action': 'load-cancel',
            onClick: () => confirmLoad.onCancel(),
          }, '先不载入')))
      : null)
}

/** 一份任务：进度、结论、取消 / 打开所在文件夹。 */
export function BackupTaskRow({ task, busy, onCancel, onReveal }) {
  const state = task?.state ?? 'idle'
  const tone = TASK_TONE[state] ?? 'muted'
  const kind = task?.kind === 'load' ? '载入' : '备份'
  const summary = task?.kind === 'create' && state === 'done' ? manifestSummary(task.manifest) : null
  const leftAlone = Array.isArray(task?.result?.leftAloneFiles) ? task.result.leftAloneFiles : []
  return h('div', { className: 'wl-bk-task', 'data-task': task?.id, 'data-state': state, 'data-kind': task?.kind ?? '' },
    h('div', { className: 'wl-bk-task-head' },
      h('span', { className: 'wl-bk-task-title' }, `${kind} · ${task?.account ?? ''}`),
      h('span', { className: 'wl-bk-task-state', 'data-tone': tone }, taskNote(task))),
    state === 'running' && Number(task?.progress?.total) > 0
      ? h('div', { className: 'wl-bk-task-bar', 'data-tone': tone, 'aria-hidden': true },
        h('span', {
          className: 'wl-bk-task-fill',
          style: { width: `${Math.round((Number(task.progress.done) / Number(task.progress.total)) * 100)}%` },
        }))
      : null,
    task?.kind === 'create' && state === 'running' && Number(task?.progress?.bytes) > 0
      ? h('p', { className: 'wl-bk-task-line' }, `已经读了 ${sizeLabel(task.progress.bytes)}`)
      : null,
    task?.error?.detail ? h('p', { className: 'wl-bk-task-error' }, task.error.detail) : null,
    task?.error?.suggestion ? h('p', { className: 'wl-bk-task-hint' }, task.error.suggestion) : null,
    summary
      ? h('p', { className: 'wl-bk-task-line', 'data-archive': task.archivePath ?? '' },
        `${task.archivePath}（${sizeLabel(task.archiveBytes)}）· ${summary.line}`)
      : null,
    // 载入的结论**原样照抄 Host 那句话**（评审 C1）：`added: 0` 时说「什么都没变」，
    // 目标里有比备份新的文件时说「没有覆盖」。页面不自己拼——两处各说一种，迟早对不上。
    task?.kind === 'load' && state === 'done' && task?.result?.message
      ? h('p', { className: 'wl-bk-task-line', 'data-result': 'message' }, String(task.result.message))
      : null,
    // **没碰的**东西单独说：以前这里借 `skippedFiles` 说「它们本来就没在里面」，
    // 而它数的是**目标里已有的媒体**——那些文件明明就在，只是这份备份不含它们（评审 C6）。
    task?.kind === 'load' && state === 'done' && leftAlone.length > 0
      ? h('p', { className: 'wl-bk-task-line', 'data-result': 'left-alone' },
        `这次没动 ${leftAlone.length} 个目标里已有的文件（这份备份不含媒体，它们还在）`)
      : null,
    h('div', { className: 'wl-bk-task-actions' },
      state === 'running'
        ? h('button', {
          type: 'button',
          className: 'wl-button',
          'data-action': 'cancel',
          disabled: busy === true,
          onClick: () => onCancel(task.id),
        }, '取消')
        : null,
      state === 'done' && task?.kind === 'create' && task?.archivePath
        ? h('button', {
          type: 'button',
          className: 'wl-button',
          'data-action': 'reveal',
          disabled: busy === true,
          onClick: () => onReveal(task.archivePath),
        }, '打开所在文件夹')
        : null))
}

/** 任务表。**重启后是空的**（任务表在内存里），所以「还没有任务」要顺手说清这一点。 */
export function BackupTaskList({ tasks, busy, onCancel, onReveal }) {
  if (!tasks || tasks.length === 0) {
    return h('div', { className: 'wl-bk-tasks wl-bk-tasks-empty' },
      h(EmptyState, {
        text: '还没有备份任务',
        hint: '上面点「创建备份」；插件重启过之后这张表会清空，但已经做好的归档还在目录里。',
      }))
  }
  return h('div', { className: 'wl-bk-tasks', role: 'list' },
    tasks.map((task) => h(BackupTaskRow, { key: task.id, task, busy, onCancel, onReveal })))
}

/** 页面主体：那句话 + 创建 + 列表 + 载入 + 任务 + 删除那一栏。 */
export function BackupBody({ stage, state, actions, includeMedia, path, inspect, tasks, newestAt, confirmLoad }) {
  return h('div', { className: 'wl-bk', 'data-stage': stage },
    h(SnapshotNotice),
    stage === 'no-account'
      ? h(EmptyState, { text: '还没有可以备份的微信账号', hint: '先在这台电脑上登录微信，再回来点「重试」。' })
      : null,
    stage === 'error'
      ? h(FailureReport, { error: state.error, onRetry: actions.reload })
      : null,
    stage === 'loading'
      ? h(EmptyState, { text: '正在读备份任务…', hint: '这一步只读状态，不碰任何文件。' })
      : null,
    stage === 'ready' || stage === 'idle'
      ? h('div', { className: 'wl-bk-body' },
        h(CreatePanel, {
          includeMedia,
          busy: state.createBusy === true,
          onToggleMedia: actions.toggleMedia,
          onCreate: actions.create,
        }),
        h(BackupList, {
          tasks: tasks?.tasks,
          picked: path,
          busy: state.busy === true || state.inspectBusy === true,
          onInspect: actions.inspectPath,
          onPick: actions.pickArchive,
          onReveal: actions.reveal,
        }),
        h(InspectPanel, {
          path,
          inspect,
          loading: state.inspectBusy === true,
          onEdit: actions.editPath,
          onInspect: actions.inspect,
          onLoad: actions.load,
          loadBusy: state.loadBusy === true,
          newestAt: newestAt ?? null,
          confirmLoad: confirmLoad ?? null,
        }),
        // 「删掉一份备份 / 恢复」那一栏：说明 + 目录入口（这一版没有删除 op，见 DELETE_NOTE）。
        h('section', { className: 'wl-bk-panel', 'data-panel': 'delete' },
          h('h3', { className: 'wl-bk-title' }, '删掉一份备份 / 恢复'),
          h('p', { className: 'wl-bk-note', 'data-delete-note': 'true' }, DELETE_NOTE),
          h('div', { className: 'wl-bk-actions' },
            h('button', {
              type: 'button',
              className: 'wl-button',
              'data-action': 'reveal-root',
              disabled: state.busy === true,
              onClick: () => actions.reveal(null),
            }, '打开备份目录'))),
        h('section', { className: 'wl-bk-panel wl-bk-panel-tasks', 'data-panel': 'tasks' },
          h('h3', { className: 'wl-bk-title' }, '任务'),
          tasks.error
            ? h(FailureReport, { error: tasks.error, onRetry: actions.refreshTasks })
            : h(BackupTaskList, {
              tasks: tasks.tasks,
              busy: state.busy === true,
              onCancel: actions.cancel,
              onReveal: actions.reveal,
            })))
      : null,
    state.note
      ? h('p', { className: 'wl-bk-note', 'data-note': 'true' }, state.note)
      : null)
}

// ---------------------------------------------------------------------------
// 页面
// ---------------------------------------------------------------------------

const INITIAL_TASKS = { status: 'idle', tasks: [], error: null, account: null }

const INITIAL_INSPECT = { status: 'idle', manifest: null, archive: null, error: null, path: null }

const INITIAL_PAGE = {
  createBusy: false,
  inspectBusy: false,
  loadBusy: false,
  busy: false,
  note: '',
}

export function Component() {
  const account = useAccount()
  const active = account.active

  const [rawTasks, setTasks] = useState()
  const tasks = settle(rawTasks, INITIAL_TASKS)
  const [rawPage, setPage] = useState()
  const page = settle(rawPage, INITIAL_PAGE)
  const [rawInspect, setInspect] = useState()
  const inspect = settle(rawInspect, INITIAL_INSPECT)
  const [rawPath, setPath] = useState()
  const [includeMedia, setIncludeMedia] = useState(false)
  const [reloadAt, setReloadAt] = useState(0)
  // 「这份比手上的旧，仍然载入？」——点了「仍然载入」才置 true，交完任务就清回去。
  const [confirmedLoad, setConfirmedLoad] = useState()
  const [confirmLoad, setConfirmLoad] = useState()

  // 换号：任务表里的东西是**上一个号**的，清单也是——全部清掉（别让人以为能载到新号里）。
  const taskAccount = tasks.account
  useEffect(() => {
    if (!active) return
    if (taskAccount && taskAccount !== active) {
      setTasks(INITIAL_TASKS)
      setInspect(INITIAL_INSPECT)
      setPath('')
      setConfirmLoad(null)
      setConfirmedLoad(false)
    }
  }, [active, taskAccount])

  // —— 任务表：进来读一次，然后一直轮询（Host 在后台打包） ——
  useEffect(() => {
    if (!active) return undefined
    let stopped = false
    let timer = null
    const read = async () => {
      try {
        const list = await api.backupList()
        if (stopped) return
        setTasks({ status: 'ready', tasks: list, error: null, account: active })
      } catch (err) {
        if (stopped) return
        setTasks((previous) => ({
          ...settle(previous, INITIAL_TASKS),
          status: 'error',
          error: err,
          account: active,
        }))
      }
    }
    void read()
    timer = setInterval(() => { void read() }, POLL_MS)
    return () => {
      stopped = true
      if (timer) clearInterval(timer)
    }
  }, [active, reloadAt])

  const refreshTasks = useCallback(() => {
    void api.backupList()
      .then((list) => setTasks({ status: 'ready', tasks: list, error: null, account: active }))
      .catch((err) => setTasks((previous) => ({ ...settle(previous, INITIAL_TASKS), status: 'error', error: err })))
  }, [active])

  const create = useCallback(() => {
    if (!active) return
    setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), createBusy: true, note: '' }))
    void (async () => {
      try {
        await api.backupCreate(active, { includeMedia })
        setPage((previous) => ({
          ...settle(previous, INITIAL_PAGE),
          createBusy: false,
          note: '已经交出去了，进度在下面「任务」里。',
        }))
        refreshTasks()
      } catch (err) {
        setPage((previous) => ({
          ...settle(previous, INITIAL_PAGE),
          createBusy: false,
          note: `没交上：${String(err?.message ?? err)}`,
        }))
      }
    })()
  }, [active, includeMedia, refreshTasks])

  /** 校验一段路径（输入框里的、或者列表里点的那一行）。 */
  const inspectPath = useCallback((archivePath) => {
    const wanted = String(archivePath ?? rawPath ?? '').trim()
    if (!wanted) return
    setPath(wanted)
    setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), inspectBusy: true, note: '' }))
    setInspect({ ...INITIAL_INSPECT, status: 'loading', path: wanted })
    void (async () => {
      try {
        const view = await api.backupInspect(wanted)
        setInspect({
          status: 'ready',
          manifest: view?.manifest ?? null,
          archive: view?.archive ?? null,
          error: null,
          path: wanted,
        })
        setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), inspectBusy: false }))
      } catch (err) {
        setInspect({ ...INITIAL_INSPECT, status: 'error', error: err, path: wanted })
        setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), inspectBusy: false }))
      }
    })()
  }, [rawPath])

  const inspectNow = useCallback(() => inspectPath(rawPath), [inspectPath, rawPath])

  /** 列表上的「载入这一份」：先校验（解锁载入），再让用户自己点「载入到当前账号」。 */
  const pickArchive = useCallback((archivePath) => {
    setConfirmLoad(null)
    setConfirmedLoad(false)
    inspectPath(archivePath)
  }, [inspectPath])

  const load = useCallback(() => {
    if (!active) return
    // 载入**看过的**那一份：校验成功时记下的 `inspect.path` 才是清单对应的归档。
    // 用输入框里当下的值会在「校验完又改了一次路径」时载错文件。
    const archivePath = inspect.path || inspect.archive?.path
    if (!archivePath) return
    // **比手上的旧 → 先问一句**（评审 C1）：载入只补缺，那些更新过的文件不会被覆盖，
    // 用户却以为回到了备份那一刻。这句话不弹就问下去，就是「静默降级」。
    const newest = newestWriteAt(tasks.tasks)
    if (compareAge(inspect.manifest?.createdAt, newest) === 'older' && !confirmedLoad) {
      setConfirmLoad({
        asked: true,
        text: `这份备份是 ${timeLabel(inspect.manifest.createdAt)} 做的，比当前缓存最近一次写入`
          + `（${timeLabel(newest)}）旧。载入之后，更新过的那些文件不会被覆盖——仍然载入？`,
      })
      return
    }
    setConfirmLoad(null)
    setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), loadBusy: true, note: '' }))
    void (async () => {
      try {
        await api.backupLoad(active, archivePath)
        setPage((previous) => ({
          ...settle(previous, INITIAL_PAGE),
          loadBusy: false,
          note: '已经交出去了，载入的结论在下面「任务」里。',
        }))
        refreshTasks()
      } catch (err) {
        setPage((previous) => ({
          ...settle(previous, INITIAL_PAGE),
          loadBusy: false,
          note: `没交上：${String(err?.message ?? err)}`,
        }))
      }
    })()
  }, [active, inspect, refreshTasks, tasks.tasks, confirmedLoad])

  const cancel = useCallback((taskId) => {
    setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), busy: true }))
    void (async () => {
      try {
        const task = await api.backupCancel(taskId)
        setTasks((previous) => {
          const base = settle(previous, INITIAL_TASKS)
          return { ...base, tasks: base.tasks.map((item) => (item.id === task?.id ? task : item)) }
        })
        setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), busy: false }))
      } catch (err) {
        setPage((previous) => ({
          ...settle(previous, INITIAL_PAGE),
          busy: false,
          note: `没取消成：${String(err?.message ?? err)}`,
        }))
      }
    })()
  }, [])

  const reveal = useCallback((archivePath) => {
    setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), busy: true }))
    void (async () => {
      try {
        const view = await api.exportReveal({ path: archivePath })
        setPage((previous) => ({
          ...settle(previous, INITIAL_PAGE),
          busy: false,
          // `opened: false` + `note` 表示「没开成，你自己去这个路径」——照实说，不写「已打开」。
          note: view?.note || (view?.opened === true ? '已在资源管理器里打开。' : ''),
        }))
      } catch (err) {
        setPage((previous) => ({
          ...settle(previous, INITIAL_PAGE),
          busy: false,
          note: `打不开：${String(err?.message ?? err)}`,
        }))
      }
    })()
  }, [])

  const actions = {
    reload: () => setReloadAt((value) => value + 1),
    refreshTasks,
    toggleMedia: (on) => setIncludeMedia(on === true),
    editPath: (value) => {
      setPath(String(value ?? ''))
      // 路径一改，上一份的清单就作废——载入按钮跟着锁回去。
      setInspect(INITIAL_INSPECT)
      setConfirmLoad(null)
      setConfirmedLoad(false)
    },
    create,
    inspect: inspectNow,
    inspectPath,
    pickArchive,
    load,
    // 二次确认上的两个按钮：确认之后**再走一次** load（这一回 `confirmedLoad` 已置 true）。
    confirmLoad: confirmedLoad ? {
      asked: true,
      text: confirmLoad?.text,
      onConfirm: () => {
        setConfirmedLoad(true)
        setConfirmLoad(null)
      },
      onCancel: () => {
        setConfirmLoad(null)
        setPage((previous) => ({ ...settle(previous, INITIAL_PAGE), note: '没有载入。' }))
      },
    } : (confirmLoad ?? null),
    cancel,
    reveal,
  }

  const stage = backupStage({ account: active, tasksStatus: tasks.status, error: tasks.error })

  return h('div', { className: 'wl-bk-page', 'data-page': 'backup', 'data-stage': stage },
    h(AccountBar, {
      // `useAccount().accounts` 在渲染冒烟的桩里可能读成 `undefined`（槽位错位一格），
      // 而 `AccountBar` 自己会 `accounts.length`——兜一个空数组，别整页白屏。
      accounts: Array.isArray(account.accounts) ? account.accounts : [],
      active,
      error: account.status === 'error' ? (account.error?.message ?? String(account.error)) : null,
      onPick: account.pick,
    }),
    h(BackupBody, {
      stage,
      state: { ...page, error: tasks.error },
      actions,
      includeMedia,
      path: String(rawPath ?? ''),
      inspect,
      tasks,
      newestAt: newestWriteAt(tasks.tasks),
      confirmLoad: actions.confirmLoad,
    }))
}

// ---------------------------------------------------------------------------
// 测试钩子：渲染冒烟不保存挂载之后的 `setState`（见 `src/live/state.js` 文件头），
// 所以「任务长什么样」「清单摘要长什么样」只能按值单独渲染。冻结对象，不改运行时行为。
// ---------------------------------------------------------------------------
export const BACKUP_TEST_HOOKS = Object.freeze({
  BackupBody,
  BackupTaskList,
  BackupTaskRow,
  BackupList,
  CreatePanel,
  InspectPanel,
  SnapshotNotice,
  manifestSummary,
})

Component.BACKUP_TEST_HOOKS = BACKUP_TEST_HOOKS
