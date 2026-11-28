// 数据库备份页（`backup`）的渲染冒烟：**真的渲染一遍**，不启动 DSH、不读磁盘、不打包。
//
// 跑法：node plugins/vyra-wechat-local/test/live/backup-page.mjs
//
// ⚠️ 先 `npm run build:client`：这里读的是**构建产物** `client.js`，不是 `src/`。
//
// 为什么要它：`build:client` 只证明「打得出来」，`backup.test.js` 只证明 Host 那一半
// （打包、校验、载入），`backup-rpc.test.js` 只证明 op 的形状。**「那句话真的画在页面上」
// 「载入按钮在校验通过之前是灰的」「账号不符时屏幕上真的有那两个号」**只有渲染一遍才看得见。
//
// ⚠️ 桩的能力边界（如实说，别拿它当页面证据）：
//   - 全局 hook 光标、**没有 DOM、没有 ref**：像素有没有真的画上去，这里证不了；
//   - hook 次序错误与「挂载后 setState」在这套桩里**不可表示**：只有真机（React）能说。
//   - 「点了载入之后那一屏」按值渲染（`BACKUP_TEST_HOOKS`）；`useEffect` 里真的会跑的
//     那一段（读任务表、轮询）由 `render-harness.mjs` 的 `settle()` 负责，计时器由它收尾。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  byClass,
  byData,
  createRenderHarness,
  elements,
  textOf,
} from './render-harness.mjs'

const { applyPlugin, liveAppFrom } = await import('./chat-page-loader.mjs')

const harness = createRenderHarness({
  loader: { applyPlugin, liveAppFrom },
  pageLabel: '数据库备份',
  // 缺省页是「用户画像」：每个用例一进面板都会先挂一次它（见 `render-harness.mjs` 文件头）。
  extraAnswers: {
    'distill.list': { dir: '', count: 0, profiles: [] },
  },
})
await harness.load()

const { internals, answers, styleTags } = harness
const opCalls = harness.opCalls

// ---- 夹具 --------------------------------------------------------------------------

const ACCOUNTS = { active: 'wxid_me', accounts: [{ wxid: 'wxid_me', running: true }] }

/** 那句话：**逐字**。页面源码、产物、画出来的树上各钉一次。 */
const WARNING = '这是微信 Live 的数据快照，不是微信数据库的恢复源'

/** 一份清单（`lib/live/backup.js` 的形状）。 */
function manifest(overrides = {}) {
  return {
    format: 'wechat-live-backup',
    schemaVersion: 1,
    account: 'wxid_me',
    createdAt: '2026-11-28T12:45:00.000Z',
    includesMedia: true,
    counts: { files: 12, media: 34, bytes: 5_452_595 },
    ...overrides,
  }
}

/** 一份任务（`lib/live/backup.js` 的 `view()` 形状）。 */
function task(overrides = {}) {
  return {
    id: 'backup-1',
    account: 'wxid_me',
    kind: 'create',
    includeMedia: true,
    archivePath: null,
    state: 'running',
    createdAt: 1_795_878_000_000,
    finishedAt: null,
    progress: { phase: 'pack', done: 3, total: 47, bytes: 2_097_152 },
    archiveBytes: null,
    manifest: null,
    result: null,
    error: null,
    ...overrides,
  }
}

// ---- 渲染 --------------------------------------------------------------------------

/** 一个用例：安排答案 → 点底栏「数据库备份」→ 等加载完。 */
async function showBackup(setup = {}) {
  harness.reset()
  harness.setAnswers({
    accounts: ACCOUNTS,
    'backup.list': { tasks: [] },
    'backup.create': { taskId: 'backup-1', task: task() },
    'backup.inspect': { manifest: manifest(), archive: { path: 'C:\\x\\live-backup-wxid_me-1.tar.gz', bytes: 4096 }, counts: manifest().counts },
    'backup.load': { taskId: 'backup-2', task: task({ id: 'backup-2', kind: 'load' }) },
    'backup.cancel': { task: task({ state: 'cancelled' }) },
    'export.reveal': { path: 'C:\\x', root: 'C:\\x', exists: true, isFile: false, opened: false, note: '' },
    ...(setup.live ?? {}),
  })
  answers['ui.get'] = { page: 'backup' }
  const result = await harness.settle()
  const content = elements(result.shell, (node) => String(node.props?.className ?? '').includes('wl-content'))[0]
  assert.equal(content?.props?.['aria-label'], '数据库备份', '点「数据库备份」之后主面板必须停在这一页')
  assert.ok(result.page, '备份页必须能渲染出树')
  return result
}


/** 页面导出的测试钩子（`Component.BACKUP_TEST_HOOKS`）。 */
function hooks() {
  const Component = harness.plugin?.backupPage
  assert.ok(typeof Component === 'function', '产物里要有 `backupPage` 测试钩子（`entry.js`）')
  const found = Component.BACKUP_TEST_HOOKS
  assert.ok(found && typeof found.BackupTaskRow === 'function', '页面没导出 BACKUP_TEST_HOOKS')
  return found
}

/** 按值单独渲染一屏（桩不保存挂载后的写入，见文件头）。 */
function renderHook(name, props) {
  internals.cursor = 0
  return hooks()[name](props)
}

/** 一套「点了会记账」的回调。 */
function actionsOf(log = []) {
  const record = (name) => (...args) => { log.push({ name, args }) }
  return {
    reload: record('reload'),
    refreshTasks: record('refreshTasks'),
    toggleMedia: record('toggleMedia'),
    editPath: record('editPath'),
    create: record('create'),
    inspect: record('inspect'),
    load: record('load'),
    cancel: record('cancel'),
    reveal: record('reveal'),
  }
}

function bodyWith(overrides = {}) {
  const log = []
  const tree = renderHook('BackupBody', {
    stage: overrides.stage ?? 'ready',
    state: {
      createBusy: false,
      inspectBusy: false,
      loadBusy: false,
      busy: false,
      note: '',
      error: null,
      ...(overrides.state ?? {}),
    },
    actions: actionsOf(log),
    includeMedia: overrides.includeMedia === true,
    path: overrides.path ?? '',
    inspect: overrides.inspect ?? { status: 'idle', manifest: null, archive: null, error: null, path: null },
    tasks: overrides.tasks ?? { status: 'ready', tasks: [], error: null },
  })
  return { tree, log }
}

// ---- 用例 --------------------------------------------------------------------------

// 1) 那句话：页面上真的有它，而且是这一页的第一块（不是埋在脚注里）。
{
  const { page } = await showBackup()
  const notice = byData(page, 'data-notice', 'snapshot')[0]
  assert.ok(notice, `页面上必须有「快照」那一块：${textOf(page).slice(0, 200)}`)
  assert.ok(textOf(page).includes(WARNING), `那句话必须一字不差地画在页面上：「${WARNING}」`)
  assert.match(textOf(notice), /不是微信数据库的恢复源/u)
  assert.match(textOf(notice), /一次都没读过微信的数据库/u, '要说明它到底备份了什么、还原不了什么')
  // 它排在创建 / 载入之前：用户先读到这句话，再看到按钮。
  const noticeAt = textOf(page).indexOf(WARNING)
  const createAt = textOf(page).indexOf('创建一份备份')
  const loadAt = textOf(page).indexOf('载入一份备份')
  assert.ok(noticeAt >= 0 && createAt > noticeAt && loadAt > noticeAt, '那句话要排在「创建 / 载入」前面')

  // 三种非 ready 阶段也照样有：没账号、读任务表失败、正在读。
  for (const stage of ['no-account', 'error', 'loading']) {
    const { tree } = bodyWith({ stage, state: { error: new Error('读不到') } })
    const block = byData(tree, 'data-notice', 'snapshot')[0]
    assert.ok(block, `${stage} 时那句话也不能消失`)
    assert.ok(textOf(block).includes(WARNING))
  }
}

// 1b) **终审 C9**：归档落在哪，页面说的与代码做的是同一个地方。
//
// 原来那句话是「归档会出现在『PC微信』设置里填的归档目录」——设置页从来没有这一项（`src/settings/`
// 里没有任何归档目录的设置），`backup.js` 也一直用 `paths.js` 的 `liveExportRoot()`。用户照那句话
// 去设置里找，永远找不到。这里钉两件事：①页面上说的是真的那个目录；②那句「去设置里填」不再出现。
{
  const { page } = await showBackup()
  const { liveExportRoot } = await import('../../lib/live/paths.js')
  const root = liveExportRoot()
  assert.equal(root, join(homedir(), 'Documents', '微信 Live'), '归档目录就是 liveExportRoot()')
  const copy = textOf(page)
  assert.match(copy, /微信 Live/u, '要说清落在「微信 Live」文件夹')
  assert.match(copy, /Documents|文档/u, `要说出真实路径的大致样子：${copy.slice(0, 400)}`)
  assert.doesNotMatch(copy, /「PC微信」设置里填的归档目录/u,
    '设置页没有「归档目录」这一项：不许让用户去那里找')
  assert.doesNotMatch(copy, /也可指定目录/u, '代码里没有「指定目录」这条路，文案不许答应')
  // 代码那一侧也是同一个地方：`createBackup` 不给 `outDir` 时落 `liveExportRoot()`。
  const source = readFileSync(new URL('../../lib/live/backup.js', import.meta.url), 'utf8')
  assert.match(source, /liveExportRoot\(\)/u, 'backup.js 得真的用 liveExportRoot()')
}

// 2) 挂在页面上（不是只躺在常量里）：进来就读任务表，一次只读一次。
{
  const { page } = await showBackup()
  assert.equal(page.props['data-stage'], 'ready', `进来应当就是「可以做事」：${textOf(page)}`)
  assert.ok(opCalls('backup.list').length >= 1, '任务表要读一次')
  assert.equal(opCalls('backup.create').length, 0, '没点之前不许自己建备份')
  assert.equal(opCalls('backup.load').length, 0, '没点之前不许自己载入')
  assert.match(textOf(page), /还没有备份任务/u)
  assert.match(textOf(page), /重启过之后这张表会清空/u, '「还没有任务」要顺手说清任务表在内存里')
}

// 3) 「载入」在校验通过之前是灰的；校验之后才解锁，并且点了真的发 `backup.load`。
{
  const cold = bodyWith({ path: 'C:\\x\\a.tar.gz' })
  const loadButton = (tree) => byData(tree, 'data-action', 'load')[0]
  assert.equal(loadButton(cold.tree).props.disabled, true, '还没校验时「载入」必须是灰的（连清单都没读出来）')
  const inspectButton = byData(cold.tree, 'data-action', 'inspect')[0]
  assert.equal(inspectButton.props.disabled, false, '填了路径就能校验')

  const ready = bodyWith({
    path: 'C:\\x\\a.tar.gz',
    inspect: {
      status: 'ready',
      manifest: manifest(),
      archive: { path: 'C:\\x\\a.tar.gz', bytes: 4096 },
      error: null,
      path: 'C:\\x\\a.tar.gz',
    },
  })
  assert.equal(loadButton(ready.tree).props.disabled, false, '校验通过之后「载入」要能点')
  assert.match(textOf(ready.tree), /这份备份属于：wxid_me/u)
  assert.match(textOf(ready.tree), /12 个索引文件/u)
  assert.match(textOf(ready.tree), /34 个媒体文件/u)

  // 真的点：校验 → 看到清单 → 载入，两步请求都对。
  const { page } = await showBackup()
  const field = byData(page, 'data-field', 'archive-path')[0]
  assert.ok(field, '要有填路径的输入框')
  field.props.onChange({ target: { value: 'C:\\x\\a.tar.gz' } })
  await harness.settle()
  const inspectBtn = byData(harness.render().page, 'data-action', 'inspect')[0]
  inspectBtn.props.onClick()
  await harness.settle()
  const inspected = opCalls('backup.inspect')
  assert.equal(inspected.length, 1, `点一次只校验一次（实际 ${inspected.length}）`)
  assert.equal(inspected[0].args.archivePath, 'C:\\x\\a.tar.gz')
  const loadBtn = byData(harness.render().page, 'data-action', 'load')[0]
  assert.equal(loadBtn.props.disabled, false, '校验通过后按钮真的解锁了')
  loadBtn.props.onClick()
  await harness.settle()
  const loaded = opCalls('backup.load')
  assert.equal(loaded.length, 1, `点一次只发一次（实际 ${loaded.length}）`)
  assert.equal(loaded[0].args.account, 'wxid_me')
  assert.equal(loaded[0].args.archivePath, 'C:\\x\\a.tar.gz')
}

// 3b) 坏归档：屏幕上要有**原因**（Host 的原话），不是一句「出错了」，也不是一份空清单。
{
  const broken = bodyWith({
    path: 'C:\\x\\a.tar.gz',
    inspect: {
      status: 'error',
      manifest: null,
      archive: null,
      error: Object.assign(new Error('归档不完整：读到底也没见到 tar 的结束标记（多半是复制 / 下载时被截断了）'), {
        code: 'backup_corrupt',
        suggestion: '重新做一份备份。',
      }),
      path: 'C:\\x\\a.tar.gz',
    },
  })
  // 码表给的那句结论是「这份备份是坏的」，紧接着的提示就是「重新做一份」；侧车的原话
  // （「归档不完整：…」）原样画在下面一行，不许被一句笼统话盖掉。
  assert.match(textOf(broken.tree), /这份备份是坏的/u)
  assert.match(textOf(broken.tree), /重新做一份/u)
  assert.match(textOf(broken.tree), /归档不完整/u, '侧车原话要原样露出来')
  assert.equal(byData(broken.tree, 'data-action', 'load')[0].props.disabled, true, '校验失败时「载入」必须锁回去')
  assert.equal(byData(broken.tree, 'data-summary', 'ready')[0], undefined, '校验失败时不许画一份清单')
}

// 4) 任务是照抄 Host 的：跑着 / 做完 / 失败 / 取消，四种各画各的。
{
  const running = renderHook('BackupTaskRow', { task: task(), busy: false, onCancel: () => {}, onReveal: () => {} })
  assert.equal(running.props['data-state'], 'running')
  assert.ok(byData(running, 'data-action', 'cancel')[0], '跑着的任务要有「取消」')
  assert.equal(byData(running, 'data-action', 'reveal')[0], undefined, '还没写完就别给「打开文件夹」')
  assert.match(textOf(running), /备份 · wxid_me/u)
  assert.match(textOf(running), /已经读了 2\.0 MB/u, '进度要显示实际读了多大')

  const done = renderHook('BackupTaskRow', {
    task: task({
      state: 'done',
      progress: { phase: 'done', done: 47, total: 47, bytes: 5_452_595 },
      archivePath: 'C:\\x\\live-backup-wxid_me-1.tar.gz',
      archiveBytes: 4_194_304,
      manifest: manifest(),
    }),
    busy: false,
    onCancel: () => {},
    onReveal: () => {},
  })
  assert.equal(done.props['data-state'], 'done')
  assert.equal(byData(done, 'data-action', 'cancel')[0], undefined, '做完了就不该再有「取消」')
  assert.ok(byData(done, 'data-action', 'reveal')[0], '做完要给「打开所在文件夹」')
  assert.match(textOf(done), /备份完成/u)
  assert.ok(textOf(done).includes('live-backup-wxid_me-1.tar.gz'), '要写清归档落在哪')
  assert.match(textOf(done), /12 个索引文件/u)

  const failed = renderHook('BackupTaskRow', {
    task: task({
      state: 'failed',
      error: {
        code: 'backup_account_mismatch',
        detail: '这份备份是「wxid_a」的，不是「wxid_b」的',
        suggestion: '换回那个账号再载入；或者换一份属于当前账号的备份。',
      },
    }),
    busy: false,
    onCancel: () => {},
    onReveal: () => {},
  })
  assert.equal(failed.props['data-state'], 'failed')
  // **两个号都要在屏幕上**：这正是「悄悄弄脏缓存」那一条的下一步。
  assert.match(textOf(failed), /「wxid_a」/u)
  assert.match(textOf(failed), /「wxid_b」/u)
  assert.match(textOf(failed), /换回那个账号再载入/u)

  const cancelled = renderHook('BackupTaskRow', {
    task: task({ state: 'cancelled' }),
    busy: false,
    onCancel: () => {},
    onReveal: () => {},
  })
  assert.equal(cancelled.props['data-state'], 'cancelled')
  assert.match(textOf(cancelled), /已取消/u)
  assert.equal(byData(cancelled, 'data-action', 'cancel')[0], undefined)

  const loadDone = renderHook('BackupTaskRow', {
    task: task({
      id: 'backup-2',
      kind: 'load',
      state: 'done',
      result: {
        outcome: 'restored',
        message: '载入了 5 个文件；另外 2 个已经在里面、原样没动。这份备份不含媒体：目标里现有的 3 个媒体文件这次没动，也还在。',
        added: 5,
        existed: 2,
        newer: 0,
        leftAlone: 3,
        skipped: 0,
        leftAloneFiles: ['media/a', 'media/b', 'media/c'],
        leftAloneReasons: { '这份备份不含媒体': 3 },
        skippedFiles: [],
        skippedReasons: {},
      },
    }),
    busy: false,
    onCancel: () => {},
    onReveal: () => {},
  })
  assert.match(textOf(loadDone), /已载入：新增 5、已存在 2/u)
  // C1：结论那句话**原样照抄 Host**（页面不自己拼），不再把 `skipped`（归档里跳过的条目数）
  // 混进「已载入」那一行。
  assert.match(textOf(loadDone), /载入了 5 个文件/u)
  assert.match(textOf(loadDone), /另外 2 个已经在里面/u)
  // C6：没碰的那些是「目标里已有的媒体」，说它们是**留着**的，不说是「本来就没在里面」。
  assert.match(textOf(loadDone), /这次没动 3 个目标里已有的文件/u)
  assert.doesNotMatch(textOf(loadDone), /本来就没在里面/u)

  // C1：`added: 0` 不许画成「已载入：新增 0」——那句话必须说「什么都没变」。
  const unchanged = renderHook('BackupTaskRow', {
    task: task({
      id: 'backup-3',
      kind: 'load',
      state: 'done',
      result: {
        outcome: 'unchanged',
        message: '什么都没变：这份备份里的 3 个文件已经在里面了（载入不覆盖本地文件，本地可能比备份新）。',
        added: 0,
        existed: 3,
        newer: 0,
        leftAlone: 0,
        skipped: 0,
        leftAloneFiles: [],
        leftAloneReasons: {},
        skippedFiles: [],
        skippedReasons: {},
      },
    }),
    busy: false,
    onCancel: () => {},
    onReveal: () => {},
  })
  assert.match(textOf(unchanged), /已载入：什么都没变/u, 'added: 0 必须单独说「什么都没变」')
  assert.match(textOf(unchanged), /什么都没变：这份备份里的 3 个文件已经在里面了/u, '那一句原样画出来')
  assert.doesNotMatch(textOf(unchanged), /新增 0/u, '「新增 0」看起来像成功，其实什么也没做')

  // C1：载入的**确认**（「这份比你手上的旧」）：确认框里两个按钮都在。
  const confirm = renderHook('InspectPanel', {
    path: 'C:\\x\\live-backup.tar.gz',
    inspect: {
      status: 'ready',
      manifest: {
        account: 'wxid_me',
        createdAt: '2026-11-01T08:00:00.000Z',
        includesMedia: false,
        counts: { files: 3, media: 0, bytes: 120 },
      },
      archive: { path: 'C:\\x\\live-backup.tar.gz' },
      error: null,
      path: 'C:\\x\\live-backup.tar.gz',
    },
    loading: false,
    onEdit: () => {},
    onInspect: () => {},
    onLoad: () => {},
    loadBusy: false,
    newestAt: null,
    confirmLoad: null,
  })
  // 没有「更新」的信息时不吓人：不许冒出那条警告。
  assert.equal(byData(confirm, 'data-warn', 'older').length, 0, '没有对比信息就别瞎说「比你手上的旧」')

  // 有了对比信息：警告与两个按钮都要在。
  let confirmed = 0
  const stale = renderHook('InspectPanel', {
    path: 'C:\\x\\live-backup.tar.gz',
    inspect: {
      status: 'ready',
      manifest: {
        account: 'wxid_me',
        createdAt: '2026-11-01T08:00:00.000Z',
        includesMedia: false,
        counts: { files: 3, media: 0, bytes: 120 },
      },
      archive: { path: 'C:\\x\\live-backup.tar.gz' },
      error: null,
      path: 'C:\\x\\live-backup.tar.gz',
    },
    loading: false,
    onEdit: () => {},
    onInspect: () => {},
    onLoad: () => {},
    loadBusy: false,
    newestAt: '2026-11-20T09:00:00.000Z',
    confirmLoad: { asked: true, text: '这份备份比当前缓存旧，仍然载入？', onConfirm: () => { confirmed += 1 }, onCancel: () => {} },
  })
  assert.match(textOf(stale), /比这份备份新/u, '清单比手上旧时必须当场说')
  assert.equal(byData(stale, 'data-confirm', 'load').length, 1, '要有二次确认')
  const yes = byData(stale, 'data-action', 'load-confirm')[0]
  assert.ok(yes, '确认框里要有「仍然载入」')
  assert.ok(byData(stale, 'data-action', 'load-cancel')[0], '确认框里要有「先不载入」')
  yes.props.onClick()
  assert.equal(confirmed, 1, '点「仍然载入」才真的往下走')
}

// 5) 点「创建备份」：真的发 `backup.create`，`includeMedia` 跟着开关走。
{
  const { page } = await showBackup()
  const toggle = byData(page, 'data-toggle', 'media')[0]
  assert.ok(toggle, '要有「连图片 / 文件一起备份」开关')
  assert.equal(toggle.props.checked, false, '默认不带媒体')
  toggle.props.onChange({ target: { checked: true } })
  await harness.settle()
  const createButton = byData(harness.render().page, 'data-action', 'create')[0]
  assert.equal(createButton.props.disabled, false)
  createButton.props.onClick()
  await harness.settle()
  const created = opCalls('backup.create')
  assert.equal(created.length, 1, `点一次只发一次（实际 ${created.length}）`)
  assert.equal(created[0].args.account, 'wxid_me')
  assert.equal(created[0].args.includeMedia, true, '勾上之后 includeMedia 必须真的是 true')
  assert.equal('dir' in created[0].args, false, '页面不许给目录：备份哪个目录由 Host 算')
}

// 6) 四种「没东西」各说各的：没有账号 / 读任务表失败 / 真的没有任务 / 加载中。
{
  const noAccount = await showBackup({ live: { accounts: { active: null, accounts: [] } } })
  assert.equal(noAccount.page.props['data-stage'], 'no-account')
  assert.match(textOf(noAccount.page), /还没有可以备份的微信账号/u)
  assert.ok(byData(noAccount.page, 'data-notice', 'snapshot')[0], '没有账号时那句话照样在')

  const broken = await showBackup({
    live: {
      'backup.list': () => {
        throw Object.assign(new Error('备份任务表不是 { tasks: [] }'), { code: 'internal_error' })
      },
    },
  })
  assert.equal(broken.page.props['data-stage'], 'error')
  assert.equal(byClass(broken.page, 'wl-bk-task').length, 0, '失败时不许画一个空任务表')
}

// 7) 失败的那一下要**说出口**：交任务失败时页面上有一句「没交上：…」。
{
  const { page } = await showBackup({
    live: {
      'backup.create': () => {
        throw Object.assign(new Error('账号是必填的'), { code: 'bad_args' })
      },
    },
  })
  const createButton = byData(page, 'data-action', 'create')[0]
  createButton.props.onClick()
  await harness.settle()
  assert.match(textOf(harness.render().page), /没交上：账号是必填的/u, '交任务失败不能静默')
}

// 8) 源码门禁（两个真的咬过人的坑，与导出页 / 足迹页同一套）：
//   a. 块注释紧贴一个**非导出** `function` 会让组件被求值成一整个函数调用（静默）；
//   b. 页面自有名字与 import 撞了会**静默遮住 import**。
{
  const file = new URL('../../src/live/pages/backup/index.js', import.meta.url)
  const text = readFileSync(file, 'utf8')
  const glued = [...text.matchAll(/\*\/\s*\n\s*(?!export\b)(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gu)]
    .map((match) => match[1])
  assert.deepEqual(glued, [], `块注释紧贴非导出函数：${glued.join(' / ')}`)
  const imported = new Set()
  for (const match of text.matchAll(/import\s*\{([^}]*)\}\s*from/gu)) {
    for (const part of match[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop()?.trim()
      if (name) imported.add(name)
    }
  }
  const declared = new Set()
  for (const match of text.matchAll(/^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gmu)) declared.add(match[1])
  for (const match of text.matchAll(/^\s*const\s+([A-Za-z_$][\w$]*)\s*=/gmu)) declared.add(match[1])
  const clash = [...declared].filter((name) => imported.has(name)).sort()
  assert.deepEqual(clash, [], `这些名字与 import 撞了（会静默遮住 import）：${clash.join(', ')}`)
  // 组件本身必须叫 Component（注册表按这个名字取，改名 = 整页变占位）。
  assert.match(text, /^export function Component\(\) \{/mu, '页面必须导出叫 Component 的函数')
  // **不许**从 Host 那一半借词：`lib/live/backup.js` 要 node:fs / node:zlib，进不了浏览器。
  assert.doesNotMatch(text, /from '.*lib\/live\/backup\.js'/u, '页面不许 import Host 那一半（backup.js）')
}

// 9) 这一页的依赖树**浏览器自己**就要打得出来（不经过 `scripts/build-client.mjs`）。
{
  const { build } = await import('esbuild')
  let text
  try {
    const result = await build({
      entryPoints: [fileURLToPath(new URL('../../src/live/pages/backup/index.js', import.meta.url))],
      bundle: true,
      write: false,
      format: 'cjs',
      platform: 'browser',
      external: ['react'],
      logLevel: 'silent',
    })
    text = result.outputFiles[0].text
  } catch (err) {
    const why = Array.isArray(err?.errors) && err.errors.length > 0
      ? err.errors.map((e) => `${e.text} @ ${e.location?.file}:${e.location?.line}`).join('；')
      : String(err?.message ?? err)
    throw new Error(`备份页的依赖树浏览器打不出来：${why}`)
  }
  assert.ok(!/require\("node:/.test(text), '产物里不许有 node 内建模块')
}

// 10) 样式与产物：这一页画到的类名都有样式；没有字面色值；那句话真的进了 client.js。
{
  void (await showBackup())
  void bodyWith({ path: 'C:\\x\\a.tar.gz', inspect: { status: 'ready', manifest: manifest(), archive: { path: 'C:\\x\\a.tar.gz', bytes: 1 }, error: null, path: 'x' } })
  void renderHook('BackupTaskRow', { task: task({ state: 'done', manifest: manifest(), archivePath: 'a', archiveBytes: 1 }), busy: false, onCancel: () => {}, onReveal: () => {} })
  const css = styleTags[styleTags.length - 1].textContent
  const files = [new URL('../../src/live/pages/backup/index.js', import.meta.url)]
  const used = new Set(
    files.flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/className:\s*'([^']+)'|className:\s*`([^`]+)`/g)])
      .flatMap((match) => (match[1] ?? match[2]).split(/\s+/))
      .filter((cls) => /^wl-[a-z0-9-]+$/.test(cls)),
  )
  assert.ok(used.size > 10, `没扫到类名（扫到 ${used.size} 个），这条检查就白做了`)
  const missing = [...used].filter((cls) => !new RegExp(`\\.${cls}(?![a-z0-9-])`).test(css))
  assert.deepEqual(missing, [], `这些类名没有样式：${missing.join(', ')}`)
  for (const wanted of ['wl-bk-page', 'wl-bk-notice', 'wl-bk-panel', 'wl-bk-task', 'wl-bk-task-fill', 'wl-bk-summary']) {
    assert.match(css, new RegExp(`\\.${wanted}(?![a-z0-9-])`), `${wanted} 要有样式`)
  }
  const pageCss = css.slice(css.indexOf('.wl-bk-page {'))
  assert.deepEqual(pageCss.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [], [], '备份页的样式里不该出现字面色值')

  // 产物里那句话**原文**（不是被转义成 \u 之后再拼的近似物）。
  const bundle = readFileSync(new URL('../../client.js', import.meta.url), 'utf8')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  for (const needle of [WARNING, '创建备份', '载入到当前账号', '校验这一份', '还没有备份任务']) {
    assert.ok(bundle.includes(needle), `client.js 里缺少「${needle}」`)
  }
  // 浏览器产物里不许出现 Host 那一半的文件名（它一旦被打进去，node 内建模块就会跟进来）。
  assert.doesNotMatch(bundle, /node:zlib/u, '产物里不许有 node:zlib（Host 那一半混进来了）')
}

// ---- 收尾 ---------------------------------------------------------------------------
for (const unmount of internals.unmounts.splice(0)) unmount()
console.log('backup-page ok')
