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
    counts: { files: 2, media: 6, bytes: 5_452_595 },
    ...overrides,
  }
}

/** Host 从归档条目算出的内容统计。 */
const CONTENTS = {
  stores: 1,
  tables: 2,
  records: 1301,
  uncounted: 0,
  resources: { images: 4, videos: 1, files: 1, total: 6 },
  tableList: [
    { path: 'contacts.json', label: '通讯录', records: 1300, bytes: 100 },
    { path: 'analytics.json', label: '聊天分析', records: 1, bytes: 50 },
  ],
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

const ARCHIVE = 'C:\\x\\live-backup-wxid_me-1.tar.gz'

/** 一份做完的创建任务。 */
function doneTask(overrides = {}) {
  return task({
    state: 'done',
    progress: { phase: 'done', done: 9, total: 9, bytes: 5_452_595 },
    archivePath: ARCHIVE,
    archiveBytes: 4_194_304,
    manifest: manifest(),
    contents: CONTENTS,
    ...overrides,
  })
}

/** 已校验通过的选中状态。 */
function readyInspect(overrides = {}) {
  return {
    status: 'ready',
    manifest: manifest(),
    contents: CONTENTS,
    archive: { path: ARCHIVE, bytes: 4096 },
    error: null,
    path: ARCHIVE,
    ...overrides,
  }
}

// ---- 渲染 --------------------------------------------------------------------------

/** 一个用例：安排答案 → 打开「数据库备份」→ 等加载完。 */
async function showBackup(setup = {}) {
  harness.reset()
  harness.setAnswers({
    accounts: ACCOUNTS,
    'backup.list': { tasks: [] },
    'backup.catalog': { account: 'wxid_me', sourceDir: 'C:\\cache\\wxid_me', archiveDir: 'C:\\Users\\me\\Documents\\微信 Live', archives: [] },
    'backup.create': { taskId: 'backup-1', task: task() },
    'backup.inspect': { manifest: manifest(), contents: CONTENTS, archive: { path: ARCHIVE, bytes: 4096 }, counts: manifest().counts },
    'backup.load': { taskId: 'backup-2', task: task({ id: 'backup-2', kind: 'load', archivePath: ARCHIVE }) },
    'backup.cancel': { task: task({ state: 'cancelled' }) },
    'export.settings.get': { root: 'C:\\Users\\me\\Documents\\微信 Live', layout: 'type', rootSource: 'default', layouts: [] },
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
  assert.ok(found && typeof found.BackupBody === 'function', '页面没导出 BACKUP_TEST_HOOKS')
  return found
}

/** 按值单独渲染一屏。 */
function renderHook(name, props) {
  internals.cursor = 0
  return hooks()[name](props)
}

/** 一套「点了会记账」的回调。 */
function actionsOf(log = []) {
  const names = ['reload', 'reloadCatalog', 'toggleResource', 'create', 'openPicker', 'closePicker',
    'editPath', 'inspect', 'pickArchive', 'load', 'cancel', 'reveal']
  return Object.fromEntries(names.map((name) => [name, (...args) => { log.push({ name, args }) }]))
}

/** 按值渲染整页内容。 */
function bodyWith(overrides = {}) {
  const log = []
  const tree = renderHook('BackupBody', {
    stage: overrides.stage ?? 'ready',
    state: { sending: '', busy: false, note: '', failed: false, taskId: null, picker: false, error: null, ...(overrides.state ?? {}) },
    actions: actionsOf(log),
    account: overrides.stage === 'no-account' ? null : 'wxid_me',
    resources: overrides.resources ?? { images: false, videos: false, files: false },
    path: overrides.path ?? '',
    inspect: overrides.inspect,
    tasks: { status: 'ready', tasks: overrides.tasks ?? [], error: null },
    catalog: overrides.catalog,
    newestAt: overrides.newestAt,
    confirmLoad: overrides.confirmLoad,
  })
  return { tree, log }
}

/** 找一个操作按钮。 */
function action(tree, name) {
  return byData(tree, 'data-action', name)[0]
}

/** 取统计卡的数字文本。 */
function statOf(tree, id) {
  return textOf(byData(tree, 'data-stat-value', id)[0])
}

/** 在真实页面上点一个按钮并等待。 */
async function press(name) {
  const button = action(harness.render().page, name)
  assert.ok(button, `页面上要有「${name}」`)
  assert.notEqual(button.props.disabled, true, `「${name}」应该能点`)
  button.props.onClick()
  await harness.settle()
  return harness.render().page
}

// ---- 用例 --------------------------------------------------------------------------

// 1) 那句话画在信息框「说明」里，任何阶段都不消失。
{
  const { page } = await showBackup()
  const about = byData(page, 'data-info', 'about')[0]
  const notice = byData(about, 'data-notice', 'snapshot')[0]
  assert.ok(notice, `说明一行必须有快照声明：${textOf(page).slice(0, 200)}`)
  assert.ok(textOf(notice).includes(WARNING), `那句话必须一字不差地画在页面上：「${WARNING}」`)
  assert.match(textOf(notice), /一次都没读过微信的数据库/u, '要说明它到底备份了什么、还原不了什么')
  assert.doesNotMatch(textOf(page), /解密后的数据库快照/u, '不能暗示备份的是微信数据库')

  for (const stage of ['no-account', 'error', 'loading']) {
    const { tree } = bodyWith({ stage, state: { error: new Error('读不到') } })
    const block = byData(tree, 'data-notice', 'snapshot')[0]
    assert.ok(block, `${stage} 时那句话也不能消失`)
    assert.ok(textOf(block).includes(WARNING))
    assert.equal(action(tree, 'create').props.disabled, true, `${stage} 时不能创建`)
  }
}

// 1b) 归档落点与代码一致。
{
  const { liveExportRoot } = await import('../../lib/live/paths.js')
  assert.equal(liveExportRoot(), join(homedir(), 'Documents', '微信 Live'), '归档目录就是 liveExportRoot()')
  const { tree } = bodyWith()
  assert.match(textOf(tree), /Documents\/微信 Live/u, '读不到设置时说默认目录')
  const { page } = await showBackup()
  assert.match(textOf(page), /C:\\Users\\me\\Documents\\微信 Live/u, '读到设置时说真实的导出目录')
  assert.doesNotMatch(textOf(page), /「PC微信」设置里填的归档目录|也可指定目录/u)
  const source = readFileSync(new URL('../../lib/live/backup.js', import.meta.url), 'utf8')
  assert.match(source, /liveExportRoot\(\)/u, 'backup.js 得真的用 liveExportRoot()')
}

// 2) 初始布局与空闲状态。
{
  const { page } = await showBackup()
  assert.equal(page.props['data-stage'], 'ready', `进来应当就是「可以做事」：${textOf(page)}`)
  assert.ok(opCalls('backup.list').length >= 1, '任务表要读一次')
  assert.equal(opCalls('backup.create').length, 0, '没点之前不许自己建备份')
  assert.equal(opCalls('backup.load').length, 0, '没点之前不许自己载入')
  const head = byClass(page, 'wl-bak-head')[0]
  for (const label of ['数据库备份', '创建备份', '选择备份', '载入']) assert.ok(textOf(head).includes(label), `页头要有「${label}」`)
  assert.equal(action(page, 'load').props.disabled, true, '没选中时「载入」是灰的')
  for (const id of ['images', 'videos', 'files']) {
    assert.equal(byData(page, 'data-toggle', id)[0].props.checked, false, `${id} 默认不勾`)
  }
  const info = textOf(byClass(page, 'wl-bak-info')[0])
  for (const label of ['当前数据源', '备份包', '说明', 'wxid_me']) assert.ok(info.includes(label), label)
  assert.match(textOf(page), /等待操作/u)
  assert.match(textOf(page), /未选择备份包/u)
  for (const id of ['stores', 'tables', 'records', 'resources']) assert.equal(statOf(page, id), '0')
  assert.equal(byData(page, 'data-summary', 'ready').length, 0)
  assert.equal(byData(page, 'data-panel', 'picker').length, 0, '选择器默认收起')
}

// 3) 选择备份 → 选择器 → 读取 → 统计 → 载入。
{
  await showBackup({ live: { 'backup.list': { tasks: [doneTask()] } } })
  let page = await press('pick')
  const row = action(page, 'list-pick')
  assert.equal(row.props['data-archive'], ARCHIVE, '选择器列出已完成的备份')
  page = await press('list-pick')
  assert.equal(byData(page, 'data-panel', 'picker').length, 0, '选中后选择器关闭')
  assert.equal(opCalls('backup.inspect').length, 1)
  assert.equal(opCalls('backup.inspect')[0].args.archivePath, ARCHIVE)
  assert.match(textOf(page), /备份包已读取/u)
  assert.match(textOf(byData(page, 'data-info', 'archive')[0]), /live-backup-wxid_me-1/u)
  assert.equal(statOf(page, 'stores'), '1')
  assert.equal(statOf(page, 'tables'), '2')
  assert.equal(statOf(page, 'records'), '1,301')
  assert.equal(statOf(page, 'resources'), '6')
  assert.match(textOf(page), /图片 4 \/ 视频 1 \/ 文件 1/u)
  assert.match(textOf(byData(page, 'data-table', 'contacts.json')[0]), /1,300 条/u)

  page = await press('load')
  const loaded = opCalls('backup.load')
  assert.equal(loaded.length, 1, `点一次只发一次（实际 ${loaded.length}）`)
  assert.equal(loaded[0].args.account, 'wxid_me')
  assert.equal(loaded[0].args.archivePath, ARCHIVE)
  assert.equal(byData(page, 'data-summary', 'ready').length, 1, '载入过程中保留选中的备份包')
}

// 3a) 选择器为空时的说明、手填路径兜底、取消。
{
  await showBackup()
  let page = await press('pick')
  assert.match(textOf(byData(page, 'data-list', 'empty')[0]), /备份目录里还没有这个账号的备份/u)
  assert.equal(action(page, 'inspect').props.disabled, true)
  page = await press('pick-cancel')
  assert.match(textOf(page), /已取消/u)

  page = await press('pick')
  byData(page, 'data-field', 'archive-path')[0].props.onChange({ target: { value: 'C:\\y\\a.tar.gz' } })
  await harness.settle()
  await press('inspect')
  assert.equal(opCalls('backup.inspect')[0].args.archivePath, 'C:\\y\\a.tar.gz')
}

// 3c) 有备份目录清单时列出磁盘上的归档并显示真实数据源；清单失败不当成空。
{
  const catalog = { status: 'ready', sourceDir: 'C:\\dsh\\live-cache\\wxid_me', archiveDir: 'D:\\out', archives: [{ name: 'b.tar.gz', path: 'D:\\out\\b.tar.gz', bytes: 2048, modifiedAt: '2026-11-20T00:00:00.000Z' }] }
  const { tree } = bodyWith({ state: { picker: true }, catalog })
  assert.match(textOf(byData(tree, 'data-info', 'source')[0]), /C:\\dsh\\live-cache\\wxid_me/u)
  assert.equal(action(tree, 'list-pick').props['data-archive'], 'D:\\out\\b.tar.gz')
  const broken = bodyWith({ state: { picker: true }, catalog: { status: 'error', archives: [], error: new Error('读不了') } })
  assert.equal(byData(broken.tree, 'data-list', 'empty').length, 0)
}

// 3d) Host 没给内容统计时，记录数显示未知。
{
  const { tree } = bodyWith({ inspect: readyInspect({ contents: null }) })
  assert.equal(statOf(tree, 'records'), '—')
  assert.equal(statOf(tree, 'resources'), '6')
}

// 3b) 坏归档：屏幕上要有原因，载入锁住。
{
  const broken = bodyWith({
    path: ARCHIVE,
    inspect: {
      status: 'error',
      manifest: null,
      archive: null,
      error: Object.assign(new Error('归档不完整：读到底也没见到 tar 的结束标记（多半是复制 / 下载时被截断了）'), {
        code: 'backup_corrupt',
        suggestion: '重新做一份备份。',
      }),
      path: ARCHIVE,
    },
  })
  assert.match(textOf(broken.tree), /这份备份是坏的/u)
  assert.match(textOf(broken.tree), /重新做一份/u)
  assert.match(textOf(broken.tree), /归档不完整/u, '侧车原话要原样露出来')
  assert.equal(action(broken.tree, 'load').props.disabled, true, '校验失败时「载入」必须锁回去')
  assert.equal(byData(broken.tree, 'data-summary', 'ready')[0], undefined, '校验失败时不许画一份清单')
}

// 4) 任务状态照抄 Host。
{
  const running = bodyWith({ tasks: [task()], state: { taskId: 'backup-1' } })
  assert.ok(action(running.tree, 'cancel'), '跑着的任务要有「取消」')
  assert.equal(action(running.tree, 'create').props.disabled, true, '跑着时主操作禁用')
  assert.match(textOf(running.tree), /进行中（3\/47）/u)
  assert.match(textOf(running.tree), /已经读了 2\.0 MB/u)
  assert.equal(byClass(running.tree, 'wl-bak-progress')[0].props['aria-valuenow'], 3)
  action(running.tree, 'cancel').props.onClick()
  assert.deepEqual(running.log.at(-1), { name: 'cancel', args: ['backup-1'] })

  const done = bodyWith({ tasks: [doneTask()], state: { taskId: 'backup-1' } })
  assert.match(textOf(done.tree), /备份完成/u)
  assert.equal(action(done.tree, 'cancel'), undefined)
  assert.ok(action(done.tree, 'reveal'), '做完可以打开所在文件夹')
  assert.equal(action(done.tree, 'load').props.disabled, false, '刚创建的备份自动成为选中项')
  assert.equal(statOf(done.tree, 'records'), '1,301')

  const other = bodyWith({ tasks: [task({ account: 'wxid_other' })] })
  assert.equal(action(other.tree, 'cancel'), undefined, '别的账号的任务不显示在这里')

  const failed = bodyWith({
    state: { taskId: 'backup-1' },
    tasks: [task({
      state: 'failed',
      error: { code: 'backup_account_mismatch', detail: '这份备份是「wxid_a」的，不是「wxid_b」的', suggestion: '换回那个账号再载入；或者换一份属于当前账号的备份。' },
    })],
  })
  assert.match(textOf(failed.tree), /「wxid_a」/u)
  assert.match(textOf(failed.tree), /「wxid_b」/u)
  assert.match(textOf(failed.tree), /换回那个账号再载入/u)

  const cancelled = bodyWith({ tasks: [task({ state: 'cancelled' })], state: { taskId: 'backup-1' } })
  assert.match(textOf(cancelled.tree), /已取消/u)
  assert.equal(action(cancelled.tree, 'cancel'), undefined)

  const loadDone = bodyWith({
    state: { taskId: 'backup-2' },
    inspect: readyInspect(),
    tasks: [task({
      id: 'backup-2',
      kind: 'load',
      state: 'done',
      result: {
        outcome: 'restored',
        message: '载入了 5 个文件；另外 2 个已经在里面、原样没动。',
        added: 5, existed: 2, newer: 0, leftAlone: 3, skipped: 0,
        leftAloneFiles: ['media/a', 'media/b', 'media/c'],
        leftAloneReasons: { '这份备份不含媒体': 3 },
      },
    })],
  })
  assert.match(textOf(loadDone.tree), /已载入：新增 5、已存在 2/u)
  assert.match(textOf(byData(loadDone.tree, 'data-result', 'added')[0]), /5/u)
  assert.match(textOf(byData(loadDone.tree, 'data-result', 'message')[0]), /载入了 5 个文件/u)
  assert.match(textOf(loadDone.tree), /这次没动 3 个目标里已有的文件/u)

  const unchanged = bodyWith({
    state: { taskId: 'backup-3' },
    tasks: [task({
      id: 'backup-3',
      kind: 'load',
      state: 'done',
      result: { outcome: 'unchanged', message: '什么都没变：这份备份里的 3 个文件已经在里面了。', added: 0, existed: 3, skipped: 0 },
    })],
  })
  assert.match(textOf(unchanged.tree), /已载入：什么都没变/u)
  assert.match(textOf(unchanged.tree), /什么都没变：这份备份里的 3 个文件已经在里面了/u)
  assert.doesNotMatch(textOf(unchanged.tree), /新增 0/u)

  const fresh = bodyWith({ inspect: readyInspect() })
  assert.equal(byData(fresh.tree, 'data-warn', 'older').length, 0, '没有对比信息就别瞎说「比你手上的旧」')
  const stale = bodyWith({ inspect: readyInspect(), newestAt: '2026-12-20T09:00:00.000Z' })
  assert.match(textOf(stale.tree), /比这份备份新/u)
}

// 4a) 比已知更新的备份旧：先确认，确认后才真的载入。
{
  const older = 'C:\\x\\older.tar.gz'
  await showBackup({
    live: {
      'backup.list': { tasks: [doneTask(), doneTask({ id: 'backup-0', archivePath: older, manifest: manifest({ createdAt: '2026-11-01T00:00:00.000Z' }) })] },
      'backup.inspect': { manifest: manifest({ createdAt: '2026-11-01T00:00:00.000Z' }), contents: CONTENTS, archive: { path: older, bytes: 10 } },
    },
  })
  let page = await press('pick')
  byData(page, 'data-archive', older)[0].props.onClick()
  await harness.settle()
  page = await press('load')
  assert.equal(byData(page, 'data-confirm', 'load').length, 1, '要有二次确认')
  assert.equal(opCalls('backup.load').length, 0, '确认之前不载入')
  await press('load-confirm')
  assert.equal(opCalls('backup.load')[0].args.archivePath, older, '确认后载入选中的那份')
}

// 5) 创建备份：资源勾选真实地传给 Host，完成后自动选中。
{
  const { page } = await showBackup({ live: { 'backup.list': () => ({ tasks: opCalls('backup.create').length ? [task()] : [] }) } })
  byData(page, 'data-toggle', 'images')[0].props.onChange({ target: { checked: true } })
  await harness.settle()
  const during = await press('create')
  const created = opCalls('backup.create')
  assert.equal(created.length, 1, `点一次只发一次（实际 ${created.length}）`)
  assert.equal(created[0].args.account, 'wxid_me')
  assert.deepEqual(created[0].args.includeMedia, { images: true, videos: false, files: false })
  assert.equal('dir' in created[0].args, false, '页面不许给目录：备份哪个目录由 Host 算')
  assert.ok(action(during, 'cancel'), '发起后状态行立即显示这个任务')

  const { mediaParam } = hooks()
  assert.equal(mediaParam({}), false)
  assert.equal(mediaParam({ images: true, videos: true, files: true }), true)

  await showBackup({ live: {
    'backup.create': { taskId: 'backup-1', task: doneTask() },
    'backup.list': () => ({ tasks: opCalls('backup.create').length ? [doneTask()] : [] }),
  } })
  const finished = await press('create')
  assert.equal(opCalls('backup.create')[0].args.includeMedia, false)
  assert.equal(statOf(finished, 'resources'), '6')
}

// 6) 没有账号 / 读任务表失败各说各的。
{
  const noAccount = await showBackup({ live: { accounts: { active: null, accounts: [] } } })
  assert.equal(noAccount.page.props['data-stage'], 'no-account')
  assert.match(textOf(noAccount.page), /还没有可以备份的微信账号/u)

  const broken = await showBackup({
    live: {
      'backup.list': () => {
        throw Object.assign(new Error('备份任务表不是 { tasks: [] }'), { code: 'internal_error' })
      },
    },
  })
  assert.equal(broken.page.props['data-stage'], 'error')
  assert.equal(byClass(broken.page, 'wl-bak-stats').length, 0, '失败时不许画成空闲状态')
}

// 7) 交任务失败要说出口。
{
  await showBackup({
    live: {
      'backup.create': () => {
        throw Object.assign(new Error('账号是必填的'), { code: 'bad_args' })
      },
    },
  })
  const page = await press('create')
  assert.match(textOf(page), /没交上：账号是必填的/u, '交任务失败不能静默')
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
  const css = styleTags[styleTags.length - 1].textContent
  const files = ['index.js', 'icons.js'].map((name) => new URL('../../src/live/pages/backup/' + name, import.meta.url))
  const used = new Set(files.flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/wl-[a-z0-9-]+/g)].map((m) => m[0])))
  assert.ok(used.size > 10, `没扫到类名（扫到 ${used.size} 个），这条检查就白做了`)
  const missing = [...used].filter((cls) => !new RegExp(`\\.${cls}(?![a-z0-9-])`).test(css))
  assert.deepEqual(missing, [], `这些类名没有样式：${missing.join(', ')}`)
  const pageCss = css.slice(css.indexOf('.wl-root .wl-bk-page {'))
  assert.deepEqual(pageCss.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [], [], '备份页的样式里不该出现字面色值')

  // 产物里那句话**原文**（不是被转义成 \u 之后再拼的近似物）。
  const bundle = readFileSync(new URL('../../client.js', import.meta.url), 'utf8')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  for (const needle of [WARNING, '创建备份', '选择备份', '等待操作', '未选择备份包']) {
    assert.ok(bundle.includes(needle), `client.js 里缺少「${needle}」`)
  }
  // 浏览器产物里不许出现 Host 那一半的文件名（它一旦被打进去，node 内建模块就会跟进来）。
  assert.doesNotMatch(bundle, /node:zlib/u, '产物里不许有 node:zlib（Host 那一半混进来了）')
}

// ---- 收尾 ---------------------------------------------------------------------------
for (const unmount of internals.unmounts.splice(0)) unmount()
console.log('backup-page ok')
