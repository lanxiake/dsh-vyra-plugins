// `lib/live/export.js` —— 导出页的任务中心。
//
// 这一层最怕的是**「什么都没写，却报成功」**，所以每一条断言都盯着磁盘：
// 任务说 `done` 之前，那几份文件必须真的在、真的非空；说 `cancelled` 之后，
// 迟到的那一份不能留在目录里装成一份完整的导出。
//
// 侧车用假的：`rawCall('export_chat')` 自己按参数写文件（或者**故意不写**），
// 回包照 `exportcore.export_chat` 的形状。真侧车那一边由真机验收，这里不假装。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import {
  EXPORT_FORMATS,
  FORMAT_CHOICES,
  MAX_TALKERS,
  assertFormat,
  assertInside,
  assertRange,
  assertTalkers,
  exportTask,
  inspectExport,
  mediaMode,
  outputDirFor,
  sessionDirName,
} from '../../lib/live/export.js'
import { liveExportRoot } from '../../lib/live/paths.js'

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------

/** 临时导出根；用完删掉。 */
function withRoot(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'live-export-task-'))
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => rmSync(dir, { recursive: true, force: true }))
}

const tick = () => new Promise((done) => setTimeout(done, 0))

/** 等到任务不再是「跑着」；超时就失败（不静默返回一个还在跑的任务）。 */
async function waitFor(engine, taskId, { steps = 400 } = {}) {
  for (let i = 0; i < steps; i += 1) {
    const task = engine.status(taskId)
    assert.ok(task, `任务 ${taskId} 不该消失`)
    if (task.state !== 'running') return task
    await tick()
  }
  assert.fail(`任务 ${taskId} 一直没结束`)
}

/** 侧车回包的文本块形状（`sidecar.js` 的 `rawCall` 就给这个）。 */
const asBlocks = (value) => [{ type: 'text', text: JSON.stringify(value) }]

/**
 * 一个**会真写文件**的假侧车。`exportcore.export_chat` 的返回形状照抄：
 * `{ dir, session, format, messages, files_written, bytes, media, ... }`。
 *
 * **落点也照抄**：`exportcore._write_session` 先 `session_subdir(out_dir, name)`，再在那个
 * `<out_dir>/<会话名>/` 里写 `chat.<格式>` + `assets/` + `files/`，`files_written` 是
 * `os.path.relpath(path, out_dir)`（所以是 `会话名/chat.md`）。以前这里写在 `out_dir` 根上，
 * 于是「连图片一起导出」在真机布局下量不到媒体体积——假侧车比真侧车宽松，测试就看不见。
 *
 * `layout: 'flat'` 留一个「老形状」（全写在 `out_dir` 根上）：`inspectExport` 两种都得认。
 *
 * `behaviour` 让用例改它的脾性（不写、只写一半、报错……）。
 */
function fakeSidecar({ behaviour, layout = 'session' } = {}) {
  const calls = []
  const sidecar = {
    calls,
    async rawCall(tool, args) {
      calls.push({ tool, args })
      assert.equal(tool, 'export_chat', '导出只该调 export_chat')
      const dir = args.out_dir
      const format = args.format
      const name = args.talker
      const mode = behaviour?.(args) ?? 'normal'
      if (mode === 'error') {
        return asBlocks({
          ok: false,
          error_code: 'env_not_ready',
          detail: '微信未运行',
          suggestion: '先打开微信并登录',
          stage: 'env',
        })
      }
      if (mode === 'throws') throw new Error('ERROR: OSError: 磁盘满了')
      if (mode === 'nothing') {
        // 什么都不写，却回了一个「成功」——这就是要被抓住的那一种。
        return asBlocks({
          dir,
          session: name,
          format,
          messages: 3,
          files_written: [`chat.${format}`],
          bytes: 12,
          media: 'none',
        })
      }
      // `session` 形状：`<out_dir>/<会话名>/`（真侧车）；`flat` 形状：直接写在 `<out_dir>` 根上。
      const where = layout === 'flat' ? dir : join(dir, name)
      mkdirSync(where, { recursive: true })
      const body = mode === 'empty' ? '' : `# ${name}\n\n你好（${format}）\n`
      const file = join(where, `chat.${format}`)
      writeFileSync(file, body, 'utf8')
      const assets = join(where, 'assets')
      mkdirSync(assets, { recursive: true })
      if (args.media === 'images' || args.media === 'all') {
        writeFileSync(join(assets, 'img-1.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
      }
      const files = join(where, 'files')
      mkdirSync(files, { recursive: true })
      if (args.media === 'files' || args.media === 'all') {
        writeFileSync(join(files, 'a.pdf'), 'pdf')
      }
      return asBlocks({
        dir,
        session: name,
        format,
        messages: 3,
        files_written: [layout === 'flat' ? `chat.${format}` : `${name}/chat.${format}`],
        bytes: Buffer.byteLength(body),
        media: args.media,
        inline: false,
        media_report: {},
        stats: {},
      })
    },
  }
  return sidecar
}

// ---------------------------------------------------------------------------
// 格式白名单（简报 Step 1 的那条）
// ---------------------------------------------------------------------------

test('只接受五格式，其余明确拒绝', () => {
  for (const f of EXPORT_FORMATS) assert.equal(assertFormat(f), f)
  assert.deepEqual(EXPORT_FORMATS, ['md', 'html', 'json', 'csv', 'pdf'])
  assert.throws(() => assertFormat('xlsx'), /暂不支持/)
  assert.throws(() => assertFormat('xlsx'), (err) => err.code === 'bad_args')
  for (const bad of ['MD', 'pdf ', '', null, undefined, 42, ['md'], { format: 'md' }]) {
    assert.throws(() => assertFormat(bad), (err) => err.code === 'bad_args', `${String(bad)} 应当被拒`)
  }
  // 没给 != 不认识：报错要让人知道是「没选」，不是报一个字符串 "null"
  assert.throws(() => assertFormat(null), /没给/)
})

test('格式清单：认的都能点，不认的一律标「暂不支持」，不给一个点了会失败的按钮', () => {
  const supported = FORMAT_CHOICES.filter((row) => row.supported).map((row) => row.id)
  assert.deepEqual(supported, EXPORT_FORMATS, '能点的正好是白名单那五个')
  for (const row of FORMAT_CHOICES) {
    if (row.supported) assert.ok(EXPORT_FORMATS.includes(row.id))
    else assert.throws(() => assertFormat(row.id), /暂不支持/, `${row.id} 不该能被导出`)
  }
  // 设计文档 §5.10 点名的那几个第二期格式，要「列出来 + 暂不支持」，不是藏起来
  for (const id of ['xlsx', 'txt', 'pgsql', 'chatlab', 'weclone']) {
    const row = FORMAT_CHOICES.find((item) => item.id === id)
    assert.ok(row, `${id} 要列在界面上`)
    assert.equal(row.supported, false)
  }
})

test('会话列表：去重、去空；不是数组 / 空的 / 超上限都 bad_args（不猜「全部」）', () => {
  assert.deepEqual(assertTalkers(['b', 'a', 'b', '', '  ', 'c']), ['b', 'a', 'c'])
  for (const bad of [undefined, null, 'a', {}, 0]) {
    assert.throws(() => assertTalkers(bad), (err) => err.code === 'bad_args', `${String(bad)} 应当被拒`)
  }
  assert.throws(() => assertTalkers([]), /一个会话都没有选/)
  assert.throws(() => assertTalkers([1]), (err) => err.code === 'bad_args')
  const many = Array.from({ length: MAX_TALKERS + 1 }, (_, i) => `t${i}`)
  assert.throws(() => assertTalkers(many), /最多/)
})

test('媒体档位：认 media 也认两个开关；认不出就 bad_args（不悄悄降成 none）', () => {
  assert.equal(mediaMode({}), 'none')
  assert.equal(mediaMode({ includeMedia: true }), 'images')
  assert.equal(mediaMode({ includeFiles: true }), 'files')
  assert.equal(mediaMode({ includeMedia: true, includeFiles: true }), 'all')
  assert.equal(mediaMode({ media: 'all', includeMedia: false }), 'all', 'media 优先')
  assert.throws(() => mediaMode({ media: 'image' }), (err) => err.code === 'bad_args')
  assert.throws(() => mediaMode({ includeMedia: 'true' }), (err) => err.code === 'bad_args')
})

// ---------------------------------------------------------------------------
// 路径：会话名不能把文件带出导出目录
// ---------------------------------------------------------------------------

test('会话名中和：../../evil 只留下最后一段，危险字符换掉，中文原样保留', () => {
  assert.equal(sessionDirName('../../evil'), 'evil')
  assert.equal(sessionDirName('..\\..\\evil'), 'evil')
  assert.equal(sessionDirName('..'), '未命名')
  assert.equal(sessionDirName('.'), '未命名')
  assert.equal(sessionDirName(''), '未命名')
  assert.equal(sessionDirName(null), '未命名')
  assert.equal(sessionDirName('a/b/项目群'), '项目群')
  assert.equal(sessionDirName('项目群'), '项目群', '中文名要还是中文（不是一串下划线）')
  assert.equal(sessionDirName('a<b>c:d|e?f*g'), 'a_b_c_d_e_f_g')
  assert.equal(sessionDirName('C:\\Windows\\win.ini'), 'win.ini')
  assert.equal(sessionDirName('  名字  '), '名字', '开头的空白与结尾的空白不留')
  assert.equal(sessionDirName('名字...'), '名字', '结尾的点 Windows 会吃掉')
  assert.equal(sessionDirName('_CON'), '_CON')
  assert.equal(sessionDirName('CON'), '_CON', '保留设备名加前缀，而不是换一个认不出来的名字')
  assert.equal(sessionDirName('nul'), '_nul')
  assert.equal(sessionDirName('a\nb'), 'a_b', '控制字符换成下划线（一行日志不能断成两行）')
  assert.ok(sessionDirName('长'.repeat(200)).length <= 60)
})

test('导出目录：解析后的路径一定在导出根里，且只多一段', () => {
  const root = join(tmpdir(), 'export-root-probe')
  for (const name of ['../../evil', '..\\..\\evil', 'C:\\evil', '/etc/passwd', 'a/b/c', '..', '']) {
    const dir = outputDirFor(name, { root })
    assert.equal(resolve(dir, '..'), resolve(root), `「${name}」必须正好是根里的一段（实际 ${dir}）`)
  }
  assert.equal(outputDirFor('../../evil', { root }), join(resolve(root), 'evil'))
})

// 「导出根定稿为 ~/Documents/微信 Live/」这条搬去了 `paths.test.js`：那是 `paths.js` 的事，
// 而且以前只有 THIS 文件里的那一条会为它变红——改 `paths.js` 的人不看这里。
// （`export.test.js` 不再自己写那个字面量，只调 `liveExportRoot()`。）

// ---------------------------------------------------------------------------
// 任务生命周期
// ---------------------------------------------------------------------------

test('start -> status -> done：说 done 之前，文件必须真的在、真的非空', async () => {
  await withRoot(async (root) => {
    const engine = exportTask({ sidecar: fakeSidecar(), root })
    const id = engine.start('wxid_me', { talkers: ['wxid_a'], format: 'md' })
    assert.match(id, /^export-\d+$/)
    assert.equal(engine.status(id).state, 'running', 'start 立刻返回，活儿在后台做')

    const task = await waitFor(engine, id)
    assert.equal(task.state, 'done', JSON.stringify(task.error))
    assert.equal(task.finished, 1)
    assert.equal(task.results.length, 1)
    const row = task.results[0]
    // 真侧车的布局：`<out_dir>/<会话名>/chat.md`（`exportcore.session_subdir`）
    assert.equal(row.path, join(task.dirs[0], 'wxid_a', 'chat.md'))
    assert.ok(existsSync(row.path), 'done 的任务必须有文件')
    assert.ok(readFileSync(row.path, 'utf8').length > 0, '而且不许是空的')
    assert.equal(row.bytes, readFileSync(row.path).length, '字节数是量出来的，不是侧车说的')
    assert.ok(task.files.some((file) => file.path === row.path), '证据留在 files 里')
    assert.deepEqual(engine.list().map((item) => item.id), [id])
  })
})

test('侧车什么都没写却回「成功」：任务 failed，并说清是哪个文件', async () => {
  await withRoot(async (root) => {
    const engine = exportTask({ sidecar: fakeSidecar({ behaviour: () => 'nothing' }), root })
    const task = await waitFor(engine, engine.start('wxid_me', { talkers: ['wxid_a'], format: 'md' }))
    assert.equal(task.state, 'failed', '不许把「什么都没写」报成 done')
    assert.equal(task.results.filter((row) => row.state === 'failed').length, 1)
    assert.match(task.error.detail, /磁盘上没有这个文件/u)
    assert.equal(task.error.code, 'export_empty')
    assert.ok(task.error.suggestion, '还要有一句「怎么办」')
  })
})

test('侧车写了个 0 字节的文件：任务 failed（空文件不是一份导出的）', async () => {
  await withRoot(async (root) => {
    const engine = exportTask({ sidecar: fakeSidecar({ behaviour: () => 'empty' }), root })
    const task = await waitFor(engine, engine.start('wxid_me', { talkers: ['wxid_a'], format: 'json' }))
    assert.equal(task.state, 'failed')
    assert.match(task.error.detail, /空的|0 字节/u)
  })
})

test('失败的会话带着原因，没轮到的那几个也看得见（不是一句空结果）', async () => {
  await withRoot(async (root) => {
    const engine = exportTask({
      sidecar: fakeSidecar({ behaviour: (args) => (args.talker === 'wxid_b' ? 'error' : 'normal') }),
      root,
    })
    const task = await waitFor(engine, engine.start('wxid_me', {
      talkers: ['wxid_a', 'wxid_b', 'wxid_c'],
      format: 'md',
    }))
    assert.equal(task.state, 'failed')
    assert.equal(task.error.code, 'env_not_ready', '侧车的码原样带上来')
    assert.match(task.error.suggestion, /微信/u)
    const byTalker = Object.fromEntries(task.results.map((row) => [row.talker, row.state]))
    assert.deepEqual(byTalker, { wxid_a: 'done', wxid_b: 'failed', wxid_c: 'skipped' })
    const failed = task.results.find((row) => row.talker === 'wxid_b')
    assert.match(failed.detail, /微信未运行/u)
  })
})

test('侧车抛异常：任务 failed，原因不是空的', async () => {
  await withRoot(async (root) => {
    const engine = exportTask({ sidecar: fakeSidecar({ behaviour: () => 'throws' }), root })
    const task = await waitFor(engine, engine.start('wxid_me', { talkers: ['wxid_a'], format: 'md' }))
    assert.equal(task.state, 'failed')
    assert.match(task.error.detail, /磁盘满了/u)
  })
})

test('取消：停在 cancelled，不会过一会儿悄悄变成 done；迟到的产物量完就删', async () => {
  await withRoot(async (root) => {
    let release = null
    const gate = new Promise((done) => { release = done })
    const sidecar = fakeSidecar()
    const rawCall = sidecar.rawCall
    let first = true
    sidecar.rawCall = async (tool, args) => {
      if (first) {
        first = false
        // 慢一点：让用例真的在「跑着」的时候按取消
        await gate
      }
      return rawCall(tool, args)
    }
    const engine = exportTask({ sidecar, root })
    const id = engine.start('wxid_me', { talkers: ['wxid_a'], format: 'md' })
    assert.equal(engine.status(id).state, 'running')

    const cancelled = engine.cancel(id)
    assert.equal(cancelled.state, 'cancelled')
    // 侧车此刻才把文件写完并回包——迟到的那一份不许留下
    release()
    await tick()
    await tick()
    const after = engine.status(id)
    assert.equal(after.state, 'cancelled', '取消之后不许被晚到的回包改回 done')
    assert.equal(after.results.length, 0, '取消之后不该记下这一份')
    const dir = cancelled.dirs[0]
    assert.equal(existsSync(join(dir, 'wxid_a', 'chat.md')), false, '迟到的正文要删掉（真侧车的会话子目录）')
    assert.equal(existsSync(join(dir, 'wxid_a', 'assets')), false, '迟到的媒体目录也要删掉')
    assert.equal(existsSync(join(dir, 'wxid_a')), false, '那个会话的子目录整个都不该留下')
  })
})

test('取消：已经导完的那几个留着（取消不改已经做完的事）', async () => {
  await withRoot(async (root) => {
    let release = null
    const gate = new Promise((done) => { release = done })
    const sidecar = fakeSidecar()
    const rawCall = sidecar.rawCall
    let count = 0
    sidecar.rawCall = async (tool, args) => {
      count += 1
      if (count === 2) await gate
      return rawCall(tool, args)
    }
    const engine = exportTask({ sidecar, root })
    const id = engine.start('wxid_me', { talkers: ['wxid_a', 'wxid_b', 'wxid_c'], format: 'md' })
    for (let i = 0; i < 50 && engine.status(id).finished < 1; i += 1) await tick()
    const doneBefore = engine.status(id)
    assert.equal(doneBefore.finished, 1, '第一个会话应当已经导完')
    engine.cancel(id)
    release()
    await tick()
    await tick()
    const after = engine.status(id)
    assert.equal(after.state, 'cancelled')
    assert.equal(after.results.length, 1, '取消之前导完的那一份留着（它是真的写下去了）')
    assert.ok(existsSync(after.results[0].path), '而它还在磁盘上')
    assert.equal(existsSync(join(after.dirs[1], 'wxid_b', 'chat.md')), false, '取消时正在写的那一个不留下正文')
    assert.equal(existsSync(join(after.dirs[2], 'wxid_c', 'chat.md')), false, '没轮到的那一个什么都不该留')
  })
})

test('取消一个已经做完的任务：结论不变（done 还是 done）', async () => {
  await withRoot(async (root) => {
    const engine = exportTask({ sidecar: fakeSidecar(), root })
    const id = engine.start('wxid_me', { talkers: ['wxid_a'], format: 'md' })
    await waitFor(engine, id)
    assert.equal(engine.cancel(id).state, 'done')
  })
})

test('取消一个不存在的任务：bad_args，不是静默成功', () => {
  const engine = exportTask({ sidecar: fakeSidecar(), root: tmpdir() })
  assert.throws(() => engine.cancel('export-999'), (err) => err.code === 'bad_args')
  assert.equal(engine.status('export-999'), null)
})

test('两个任务同时跑：各写各的、都能查、list 里两个都在', async () => {
  await withRoot(async (root) => {
    const engine = exportTask({ sidecar: fakeSidecar(), root })
    const a = engine.start('wxid_me', { talkers: ['wxid_a'], format: 'md' })
    const b = engine.start('wxid_me', { talkers: ['wxid_b'], format: 'json' })
    assert.notEqual(a, b)
    const [taskA, taskB] = await Promise.all([waitFor(engine, a), waitFor(engine, b)])
    assert.equal(taskA.state, 'done')
    assert.equal(taskB.state, 'done')
    assert.equal(taskA.format, 'md')
    assert.equal(taskB.format, 'json')
    assert.ok(existsSync(join(taskA.dirs[0], 'wxid_a', 'chat.md')))
    assert.ok(existsSync(join(taskB.dirs[0], 'wxid_b', 'chat.json')))
    assert.deepEqual(engine.list().map((item) => item.id), [b, a], 'list 最新的在最前面')
  })
})

test('改名行为：会话显示名进目录名，名字撞了各自加 -2', async () => {
  await withRoot(async (root) => {
    const engine = exportTask({ sidecar: fakeSidecar(), root })
    const id = engine.start('wxid_me', {
      talkers: ['wxid_a', 'wxid_b'],
      names: { wxid_a: '项目群', wxid_b: '项目群' },
      format: 'md',
    })
    const task = await waitFor(engine, id)
    assert.equal(task.state, 'done')
    assert.deepEqual(task.dirs.map((dir) => resolve(dir)), [
      join(resolve(root), '项目群'),
      join(resolve(root), '项目群-2'),
    ])
  })
})

test('会话名是 ../../evil 时，侧车收到的 out_dir 也在导出根里面', async () => {
  await withRoot(async (root) => {
    const parent = resolve(root, '..')
    const probe = join(parent, 'evil')
    rmSync(probe, { recursive: true, force: true })
    const sidecar = fakeSidecar()
    const engine = exportTask({ sidecar, root })
    const id = engine.start('wxid_me', { talkers: ['wxid_evil'], names: { wxid_evil: '../../evil' }, format: 'md' })
    const task = await waitFor(engine, id)
    assert.equal(task.state, 'done')
    const outDir = sidecar.calls[0].args.out_dir
    assert.equal(resolve(outDir), join(resolve(root), 'evil'), `不许带出导出目录：${outDir}`)
    assert.equal(resolve(outDir, '..'), resolve(root))
    assert.equal(existsSync(probe), false, '导出根的上一级不该出现 evil 目录')
  })
})

test('媒体档位：两个开关折成侧车的 media，导出的 assets/ 与 files/ 跟着变', async () => {
  await withRoot(async (root) => {
    const sidecar = fakeSidecar()
    const engine = exportTask({ sidecar, root })
    const id = engine.start('wxid_me', {
      talkers: ['wxid_a'],
      format: 'md',
      includeMedia: true,
      includeFiles: true,
    })
    const task = await waitFor(engine, id)
    assert.equal(task.state, 'done')
    assert.equal(task.media, 'all')
    assert.equal(sidecar.calls[0].args.media, 'all')
    // 真布局（`<out_dir>/<会话名>/assets`）下也要量得到——否则任务中心里「连图片」看起来没生效。
    assert.deepEqual(task.results[0].assets, { bytes: 4 })
    assert.deepEqual(task.results[0].files, { bytes: 3 })
    // 而老形状（全写在 out_dir 根上）同样要认
    const flat = exportTask({ sidecar: fakeSidecar({ layout: 'flat' }), root })
    const flatTask = await waitFor(flat, flat.start('wxid_me', {
      talkers: ['wxid_a'],
      format: 'md',
      media: 'all',
    }))
    assert.equal(flatTask.state, 'done', JSON.stringify(flatTask.error))
    assert.deepEqual(flatTask.results[0].assets, { bytes: 4 }, 'out_dir 根上的 assets/ 也要量')
    assert.deepEqual(flatTask.results[0].files, { bytes: 3 }, 'out_dir 根上的 files/ 也要量')
  })
})

test('start 的参数不对：一律 bad_args，且一个任务都不建', async () => {
  await withRoot(async (root) => {
    const sidecar = fakeSidecar()
    const engine = exportTask({ sidecar, root })
    for (const [account, options] of [
      ['', { talkers: ['a'], format: 'md' }],
      [null, { talkers: ['a'], format: 'md' }],
      ['wxid_me', { talkers: ['a'], format: 'xlsx' }],
      ['wxid_me', { talkers: [], format: 'md' }],
      ['wxid_me', { format: 'md' }],
      ['wxid_me', { talkers: ['a'], format: 'md', media: 'image' }],
      // 时间范围：只给一半 / 起点晚于终点 / 不是正的整数秒 —— 一律 bad_args，不「当作没给」
      ['wxid_me', { talkers: ['a'], format: 'md', since: 1_700_000_000 }],
      ['wxid_me', { talkers: ['a'], format: 'md', until: 1_700_009_999 }],
      ['wxid_me', { talkers: ['a'], format: 'md', since: 1_700_009_999, until: 1_700_000_000 }],
      ['wxid_me', { talkers: ['a'], format: 'md', since: 1_700_000_000, until: 1_700_000_000 }],
      ['wxid_me', { talkers: ['a'], format: 'md', since: '1700000000', until: 1_700_009_999 }],
      ['wxid_me', { talkers: ['a'], format: 'md', since: 0, until: 1_700_009_999 }],
      ['wxid_me', { talkers: ['a'], format: 'md', since: 1.5, until: 1_700_009_999 }],
    ]) {
      assert.throws(() => engine.start(account, options), (err) => err.code === 'bad_args', JSON.stringify(options))
    }
    assert.deepEqual(engine.list(), [], '参数被拒时不留下半截任务')
    assert.equal(sidecar.calls.length, 0, '也不该真的去调侧车')
  })
})

test('导出根建不出来：start 当场 export_write_failed（不交一个注定失败的任务）', () => {
  const parent = join(tmpdir(), 'live-export-blocked')
  const root = join(parent, 'blocked')
  mkdirSync(parent, { recursive: true })
  try {
    // 让这一层已经是一个文件：mkdir 必然 ENOTDIR
    writeFileSync(root, 'not a directory', 'utf8')
    const engine = exportTask({ sidecar: fakeSidecar(), root })
    assert.throws(() => engine.start('wxid_me', { talkers: ['a'], format: 'md' }), (err) => {
      assert.equal(err.code, 'export_write_failed')
      assert.match(err.message, /导出目录建不出来/u)
      assert.ok(err.suggestion)
      return true
    })
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

test('inspectExport：回包说得再好听，也要磁盘上真有那一份', async () => {
  await withRoot(async (root) => {
    const dir = join(root, '会话')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'chat.md'), '你好', 'utf8')
    const good = { dir, session: '会话', format: 'md', files_written: ['chat.md'], bytes: 6 }
    assert.equal(inspectExport(good, { dir, format: 'md' }).bytes, 6, '字节数按磁盘量')
    // 侧车写的是相对路径（`os.path.relpath(path, out_dir)`），带一层会话目录也算得回来
    assert.equal(
      inspectExport({ ...good, files_written: ['会话/chat.md'] }, { dir, format: 'md' }).bytes,
      6,
      '侧车式的相对路径（多一层会话目录）也要认',
    )
    // 自报大小对不上
    assert.throws(
      () => inspectExport({ ...good, bytes: 99 }, { dir, format: 'md' }),
      /磁盘上是 6 字节/u,
    )
    // 侧车悄悄退回 md（它认不出格式时就是这么干的）：交付的不是 pdf，判失败
    assert.throws(
      () => inspectExport(good, { dir, format: 'pdf' }),
      (err) => err.code === 'export_format' && /PDF|Edge|浏览器/u.test(String(err.message) + String(err.suggestion)),
    )
    // PDF 没生成成：侧车把原因塞在 pdf_error 里，交付的是 chat.html
    writeFileSync(join(dir, 'chat.html'), '<html></html>', 'utf8')
    assert.throws(
      () => inspectExport(
        { dir, files_written: ['chat.html'], bytes: '<html></html>'.length, pdf_error: '本机没找到 Edge / Chrome' },
        { dir, format: 'pdf' },
      ),
      (err) => err.code === 'export_format' && String(err.suggestion).includes('PDF'),
    )
    // 什么都没报：files_written 里一个 chat.<格式> 都没有
    assert.throws(
      () => inspectExport({ dir, files_written: [] }, { dir, format: 'md' }),
      (err) => err.code === 'export_empty',
    )
    // 指向导出目录外面：不接受
    assert.throws(
      () => inspectExport({ dir, files_written: ['../../etc/passwd'] }, { dir, format: 'md' }),
      /导出目录外面/u,
    )
  })
})

test('五格式各导一次：每一份都真的落成 chat.<格式>，目录结构符合 §5.10', async () => {
  for (const format of EXPORT_FORMATS) {
    // 每个格式一个**干净**的根：同一个会话连导五次，目录会按 C2 的规矩排成 项目群 / 项目群-2…
    await withRoot(async (root) => {
      const sidecar = fakeSidecar()
      const engine = exportTask({ sidecar, root })
      const task = await waitFor(engine, engine.start('wxid_me', {
        talkers: ['wxid_a'],
        names: { wxid_a: '项目群' },
        format,
      }))
      assert.equal(task.state, 'done', `${format}：${JSON.stringify(task.error)}`)
      const dir = join(resolve(root), '项目群')
      assert.deepEqual(task.dirs.map((item) => resolve(item)), [dir])
      assert.ok(existsSync(join(dir, 'wxid_a', `chat.${format}`)), `${format} 要落成 <会话名>/chat.${format}`)
      assert.ok(existsSync(join(dir, 'wxid_a', 'assets')), 'assets/ 要在（真侧车放在会话子目录里）')
      assert.ok(existsSync(join(dir, 'wxid_a', 'files')), 'files/ 要在')
      // 任务报的落点就是盘上那一份（不是一句自报的路径）
      assert.equal(task.results[0].path, join(dir, 'wxid_a', `chat.${format}`))
    })
  }
})

test('reveal：导出根与它下面的目录都如实说有没有；根外面一律拒', async () => {
  await withRoot(async (root) => {
    // 根**还不存在**时如实说没有（不先建一个空文件夹再「打开」）
    const missing = join(root, 'not-yet')
    const fresh = exportTask({ sidecar: fakeSidecar(), root: missing })
    assert.equal(fresh.reveal().exists, false)

    const engine = exportTask({ sidecar: fakeSidecar(), root: join(root, 'later') })
    assert.equal(engine.reveal().exists, false, '建任务之前根还不存在（不先建一个空文件夹再「打开」）')
    const task = await waitFor(engine, engine.start('wxid_me', { talkers: ['wxid_a'], format: 'md' }))
    assert.equal(task.state, 'done')
    const atRoot = engine.reveal()
    assert.equal(atRoot.exists, true)
    assert.equal(atRoot.isFile, false)
    assert.equal(resolve(atRoot.path), resolve(root, 'later'))
    const inner = engine.reveal(task.dirs[0])
    assert.equal(inner.exists, true)
    assert.equal(resolve(inner.path), resolve(task.dirs[0]))
    assert.equal(engine.reveal(join(root, 'later', 'nope')).exists, false)
    assert.throws(() => engine.reveal(join(root, '..')), (err) => err.code === 'bad_args')
    assert.throws(() => engine.reveal('C:\\Windows'), (err) => err.code === 'bad_args')
  })
})

test('任务表不落盘：换一个任务中心（=重启）就看不见旧任务', async () => {
  await withRoot(async (root) => {
    const first = exportTask({ sidecar: fakeSidecar(), root })
    const id = first.start('wxid_me', { talkers: ['wxid_a'], format: 'md' })
    await waitFor(first, id)
    assert.equal(first.list().length, 1)
    const second = exportTask({ sidecar: fakeSidecar(), root })
    assert.deepEqual(second.list(), [], '重启后任务表是空的（简报没要求持久化）')
    // 但文件还在——页面会靠这一点告诉用户「导出的东西还在」
    assert.ok(existsSync(first.status(id).results[0].path))
  })
})


// ---------------------------------------------------------------------------
// 时间范围：必须是**真的**交给了侧车（C1）
//
// 以前 `start()` 收下页面给的范围就扔了（`exportOne` 不带 `since`/`until`）。于是页面上选
// 「今天」导出的仍是全部历史：文件真的写了、量磁盘全过、任务报 `done`——**不是空文件，是
// 错的文件**。所以这里直接断假侧车收到的参数。
// ---------------------------------------------------------------------------

test('时间范围一路传到 export_chat：假侧车收到的 since/until 就是页面给的那两个', async () => {
  const SINCE = 1_700_000_000
  const UNTIL = 1_700_863_999
  // 先单独钉一下 `assertRange` 的三种回答（它也是 start 的第一道门）
  assert.deepEqual(assertRange({}), { since: null, until: null }, '一个都没给 = 全部历史')
  assert.deepEqual(assertRange({ since: SINCE, until: UNTIL }), { since: SINCE, until: UNTIL })
  assert.throws(() => assertRange({ since: SINCE }), (err) => err.code === 'bad_args')
  assert.throws(() => assertRange({ until: UNTIL }), (err) => err.code === 'bad_args')
  assert.throws(() => assertRange({ since: UNTIL, until: SINCE }), /起点|晚于/u)

  await withRoot(async (root) => {
    const sidecar = fakeSidecar()
    const engine = exportTask({ sidecar, root })
    const task = await waitFor(engine, engine.start('wxid_me', {
      talkers: ['wxid_a', 'wxid_b'],
      format: 'md',
      since: SINCE,
      until: UNTIL,
    }))
    assert.equal(task.state, 'done', JSON.stringify(task.error))
    assert.equal(sidecar.calls.length, 2)
    for (const call of sidecar.calls) {
      assert.equal(call.args.since, SINCE, `侧车必须收到 since：${JSON.stringify(call.args)}`)
      assert.equal(call.args.until, UNTIL, `侧车必须收到 until：${JSON.stringify(call.args)}`)
    }
    // 任务自己也要记得这次导的是哪一段（任务中心那一行据此说明）
    assert.equal(task.since, SINCE)
    assert.equal(task.until, UNTIL)
    // 列表里同样带着
    assert.equal(engine.list()[0].since, SINCE)

    // 没选时间范围 = 全部历史：**不要**发 `since: 0`（侧车会把它当成「没给」，但别让回包里
    // 出现一个看起来像范围的东西）。键根本不出现。
    const open = fakeSidecar()
    const loose = exportTask({ sidecar: open, root })
    await waitFor(loose, loose.start('wxid_me', { talkers: ['wxid_a'], format: 'md' }))
    assert.equal('since' in open.calls[0].args, false, '没选范围就不要发 since')
    assert.equal('until' in open.calls[0].args, false, '没选范围就不要发 until')
  })
})

// ---------------------------------------------------------------------------
// 撞目录：**导出根这一层**的唯一性（C2）
//
// `taken` 以前只是 `start()` 的局部变量：两个任务各导一个中和后同名的会话（`微信团队` /
// `微信团队.`，或者分两次从「最近会话」「按联系人批量」勾）会落到**同一个目录**，侧车在
// `<out_dir>/<会话名>/chat.md` 上 `os.replace`，前一份**静默消失**，而前一个任务还是 `done`、
// 它的 `path` 指着别人的文件。这是简报点名的数据丢失形状。
// ---------------------------------------------------------------------------

test('两个任务各导一个中和后同名的会话：目录不同，两份 chat.md 都在且内容各自正确', async () => {
  await withRoot(async (root) => {
    const engine = exportTask({ sidecar: fakeSidecar(), root })
    const first = await waitFor(engine, engine.start('wxid_me', {
      talkers: ['wxid_a'],
      names: { wxid_a: '微信团队' },
      format: 'md',
    }))
    assert.equal(first.state, 'done', JSON.stringify(first.error))
    const firstPath = first.results[0].path
    const firstBody = readFileSync(firstPath, 'utf8')

    // 第二个会话的显示名后面多一个点：`sessionDirName('微信团队.')` 也是「微信团队」
    const second = await waitFor(engine, engine.start('wxid_me', {
      talkers: ['wxid_b'],
      names: { wxid_b: '微信团队.' },
      format: 'md',
    }))
    assert.equal(second.state, 'done', JSON.stringify(second.error))

    assert.notEqual(
      resolve(second.dirs[0]).toLowerCase(),
      resolve(first.dirs[0]).toLowerCase(),
      '两个任务的目录必须不同（否则后一个会覆盖前一个）',
    )
    assert.equal(resolve(second.dirs[0]), join(resolve(root), '微信团队-2'), '撞了就往后排一个')
    // 两份都还在，而且各自是各自的会话
    assert.ok(existsSync(firstPath), '前一份不许被后一个任务覆盖掉')
    assert.equal(readFileSync(firstPath, 'utf8'), firstBody, '前一份的内容不许变')
    assert.ok(existsSync(second.results[0].path))
    assert.equal(readFileSync(second.results[0].path, 'utf8'), '# wxid_b\n\n你好（md）\n', '后一份是后一个会话的')
    // 前一个任务此刻再查：还是 done，而且它指向的那个文件还在（不是别人的）
    const again = engine.status(first.id)
    assert.equal(again.state, 'done')
    assert.equal(again.results[0].path, firstPath)
    assert.ok(existsSync(again.results[0].path), 'done 的任务指向的文件必须还在')
  })
})

test('同一个名字导两次（不换会话）：第二份落在 -2，第一份一个字节都不动', async () => {
  await withRoot(async (root) => {
    const engine = exportTask({ sidecar: fakeSidecar(), root })
    const a = await waitFor(engine, engine.start('wxid_me', { talkers: ['wxid_a'], format: 'md' }))
    const b = await waitFor(engine, engine.start('wxid_me', { talkers: ['wxid_a'], format: 'md' }))
    assert.equal(a.state, 'done')
    assert.equal(b.state, 'done')
    assert.deepEqual(
      [resolve(a.dirs[0]), resolve(b.dirs[0])],
      [join(resolve(root), 'wxid_a'), join(resolve(root), 'wxid_a-2')],
    )
    assert.ok(existsSync(a.results[0].path), '第一份还在')
    assert.ok(existsSync(b.results[0].path), '第二份也在')
  })
})

test('上一次导成别的格式（目录里只有 chat.json）：也算占了位置，不覆盖', async () => {
  await withRoot(async (root) => {
    const first = exportTask({ sidecar: fakeSidecar(), root })
    const md = await waitFor(first, first.start('wxid_me', { talkers: ['wxid_a'], format: 'md' }))
    assert.equal(md.state, 'done')
    // 换一个任务中心（= 重启），这次导 json：同一个会话，目录里已经有 chat.md
    const second = exportTask({ sidecar: fakeSidecar(), root })
    const json = await waitFor(second, second.start('wxid_me', { talkers: ['wxid_a'], format: 'json' }))
    assert.equal(json.state, 'done')
    assert.equal(resolve(json.dirs[0]), join(resolve(root), 'wxid_a-2'), '已有的 chat.md 也算占了位置')
    assert.ok(existsSync(md.results[0].path), '上一次的 chat.md 还在')
    assert.ok(existsSync(json.results[0].path), '这一次的 chat.json 在 -2 里')
  })
})

test('目录里已经有别的东西（不是 chat.<格式>）：也当作占了位置，不往里写', async () => {
  await withRoot(async (root) => {
    // 用户自己在导出根里建了一个同名目录、放了他的东西
    const mine = join(root, '项目群')
    mkdirSync(mine, { recursive: true })
    writeFileSync(join(mine, '我的笔记.txt'), '别动我', 'utf8')
    const engine = exportTask({ sidecar: fakeSidecar(), root })
    const task = await waitFor(engine, engine.start('wxid_me', {
      talkers: ['wxid_a'],
      names: { wxid_a: '项目群' },
      format: 'md',
    }))
    assert.equal(task.state, 'done')
    assert.equal(resolve(task.dirs[0]), join(resolve(root), '项目群-2'), '别人占着的目录不往里写')
    assert.equal(readFileSync(join(mine, '我的笔记.txt'), 'utf8'), '别动我', '用户的东西一个字节都不许动')
  })
})

// ---------------------------------------------------------------------------
// `done` 是**现在**还在，不是「收尾那一刻在过」（C3）
// ---------------------------------------------------------------------------

test('done 之后文件被删 / 被截成 0 字节：status() 与 list() 都要降成 failed', async () => {
  await withRoot(async (root) => {
    const engine = exportTask({ sidecar: fakeSidecar(), root })
    const gone = await waitFor(engine, engine.start('wxid_me', { talkers: ['wxid_a'], format: 'md' }))
    const emptied = await waitFor(engine, engine.start('wxid_me', { talkers: ['wxid_b'], format: 'md' }))
    assert.equal(gone.state, 'done')
    assert.equal(emptied.state, 'done')

    // 事后：一个被删，一个被截成 0 字节
    rmSync(gone.results[0].path, { force: true })
    writeFileSync(emptied.results[0].path, '', 'utf8')

    // 两条路径都要降级：页面轮询的是 `list()`，而单查是 `status()`。别只测一条。
    const afterGone = engine.status(gone.id)
    assert.equal(afterGone.state, 'failed', '文件没了就不能再报 done')
    assert.equal(afterGone.error.code, 'export_empty')
    assert.match(afterGone.error.detail, /不见了|空了/u)
    assert.ok(afterGone.error.suggestion, '还要有一句「怎么办」')

    const listed = engine.list()
    const byId = Object.fromEntries(listed.map((task) => [task.id, task]))
    assert.equal(byId[emptied.id].state, 'failed', '0 字节也不能再报 done（list 这条路）')
    assert.equal(byId[emptied.id].error.code, 'export_empty')
    assert.equal(byId[gone.id].state, 'failed')
    // 降级之后的结论要稳（再查不会变回 done，也不会变回别的）
    assert.equal(engine.status(emptied.id).state, 'failed')
    assert.equal(engine.list().find((task) => task.id === emptied.id).state, 'failed')
  })
})

test('文件好端端地在：status() 反复查都还是 done（复核不许把正常任务弄成失败）', async () => {
  await withRoot(async (root) => {
    const engine = exportTask({ sidecar: fakeSidecar(), root })
    const id = engine.start('wxid_me', { talkers: ['wxid_a'], format: 'md' })
    const task = await waitFor(engine, id)
    assert.equal(task.state, 'done')
    for (let i = 0; i < 3; i += 1) {
      assert.equal(engine.status(id).state, 'done')
      assert.equal(engine.list()[0].state, 'done')
    }
  })
})

test('settle() 收尾复核：会话导完到收尾之间文件被删，任务判 failed 而不是 done', async () => {
  await withRoot(async (root) => {
    // `flat` 布局：正文就是 `<out_dir>/chat.<格式>`（没有会话子目录）。
    const sidecar = fakeSidecar({ layout: 'flat' })
    // `collect()` 量完磁盘、把这一行记下之后才 `say('导出完成…')`，而 `settle()` 要等 `drain()`
    // 再让出一轮。借这个同步点把文件删掉——这就是「会话导完、任务收尾之前被同步盘/清理工具
    // 动过」的那一刻。早于 `inspectExport` 会在 `collect` 里就判「磁盘上没有这个文件」，
    // 测到的就是另一条路了。
    let burn = null
    const engine = exportTask({
      sidecar,
      root,
      log: (line) => {
        if (burn === null && String(line).startsWith('导出完成：')) {
          burn = join(root, 'wxid_a', 'chat.md')
          rmSync(burn, { force: true })
        }
      },
    })
    const task = await waitFor(engine, engine.start('wxid_me', { talkers: ['wxid_a'], format: 'md' }))
    assert.ok(burn, '导出完成那一步应当已经发生（否则这条测试什么都没测到）')
    assert.equal(task.state, 'failed', '收尾时文件已经不在了，不许报 done')
    assert.equal(task.error.code, 'export_empty')
    assert.match(task.error.detail, /收尾时/u)
    assert.equal(existsSync(task.results[0].path), false)
  })
})

// ---------------------------------------------------------------------------
// 终审 C1：**同一个会话连点两次「开始导出」**——两个任务都在飞，各自量 done，第二个把第一个
// 的 `chat.md` 覆盖掉，第一个仍然 done、`path` 指向别人的文件。
//
// 根子在 `start()` 的判重：`holdsExport()` 量的是**现在**磁盘上有没有东西，而刚交出去的任务
// 还什么都没写；`taken` 又只是本任务的局部变量。所以占位必须由任务中心在模块这一层记着。
// ---------------------------------------------------------------------------

test('同一个会话背靠背交两个任务：目录不同，第一个任务的 path 不被覆盖（终审 C1）', async () => {
  await withRoot(async (root) => {
    // 两个任务同时在飞：让侧车慢一点，第一条导出还没落盘时第二条就交上去。
    let release = null
    const gate = new Promise((done) => { release = done })
    const sidecar = fakeSidecar()
    const rawCall = sidecar.rawCall
    let count = 0
    sidecar.rawCall = async (tool, args) => {
      count += 1
      if (count === 1) await gate
      return rawCall(tool, args)
    }
    const engine = exportTask({ sidecar, root })
    const a = engine.start('wxid_me', { talkers: ['wxid_a'], format: 'md' })
    const b = engine.start('wxid_me', { talkers: ['wxid_a'], format: 'md' })
    assert.notEqual(a, b)
    release()
    const [first, second] = await Promise.all([waitFor(engine, a), waitFor(engine, b)])

    assert.notEqual(
      resolve(second.dirs[0]).toLowerCase(),
      resolve(first.dirs[0]).toLowerCase(),
      '同一个会话的两个任务不许共用一个目录（否则后一个会 os.replace 掉前一个）',
    )
    assert.equal(resolve(first.dirs[0]), join(resolve(root), 'wxid_a'))
    assert.equal(resolve(second.dirs[0]), join(resolve(root), 'wxid_a-2'), '第二个让到 -2')
    assert.equal(first.state, 'done', JSON.stringify(first.error))
    assert.equal(second.state, 'done', JSON.stringify(second.error))
    // 两个任务的 path 指向各自的文件，而且都还在（第一个的没有被第二个覆盖）
    assert.notEqual(first.results[0].path, second.results[0].path, '两个任务的 path 必须不同')
    assert.ok(existsSync(first.results[0].path), '第一个任务的产物必须还在')
    assert.ok(existsSync(second.results[0].path), '第二个任务的产物也必须在')
    assert.match(first.results[0].path, /wxid_a[\/\\]wxid_a[\/\\]chat\.md$/u)
    assert.match(second.results[0].path, /wxid_a-2[\/\\]wxid_a[\/\\]chat\.md$/u)
    // 再查一遍第一个：还是 done，而且它指向的文件仍然在（不会被降级、也不会变成别人的）
    const again = engine.status(a)
    assert.equal(again.state, 'done')
    assert.equal(again.results[0].path, first.results[0].path)
    assert.ok(existsSync(again.results[0].path))
  })
})

test('占位会还回去：前一个任务做完之后再导同一个会话，仍然让到 -2（不重复占位，也不回退）', async () => {
  await withRoot(async (root) => {
    const engine = exportTask({ sidecar: fakeSidecar(), root })
    const first = await waitFor(engine, engine.start('wxid_me', { talkers: ['wxid_a'], format: 'md' }))
    assert.equal(first.state, 'done')
    // 已经落盘的目录由 `holdsExport` 让到 -2；如果占位没还，会一路让成 -2 也没关系——
    // 但「还回去」的意义在下一条：取消之后立刻重导，不该白让一格。
    const second = await waitFor(engine, engine.start('wxid_me', { talkers: ['wxid_a'], format: 'md' }))
    assert.equal(resolve(second.dirs[0]), join(resolve(root), 'wxid_a-2'))
    assert.ok(existsSync(first.results[0].path), '第一份还在')
  })
})

test('取消之后立刻重导：占位还了，不因为一个已经不写的任务白让一格', async () => {
  await withRoot(async (root) => {
    // 侧车**根本不写**（`nothing`）：取消掉的那个任务没有迟到产物要删，所以这条只测「占位还了」。
    // 写真的文件的那种会被 `discardLate` 按任务连接的（`discardLate` 删目录里侧车写下的东西，
    // 共用目录时会把后来者的文件一起删掉——这是取消与复用目录之间的另一个已知边界，见报告）。
    const engine = exportTask({ sidecar: fakeSidecar({ behaviour: () => 'nothing' }), root })
    const a = engine.start('wxid_me', { talkers: ['wxid_a'], format: 'md' })
    assert.equal(engine.cancel(a).state, 'cancelled')
    // 取消之后马上再交一个：目录应当还是 `wxid_a`（那个任务什么都没写下去），不是 `wxid_a-2`。
    const b = engine.start('wxid_me', { talkers: ['wxid_a'], format: 'md' })
    const task = await waitFor(engine, b)
    assert.equal(resolve(task.dirs[0]), join(resolve(root), 'wxid_a'), '取消掉的任务不该把目录占着')
  })
})

// ---------------------------------------------------------------------------
// 最后一道门：`outputDirFor()` 的 `inside()`（C5a）
//
// 以前没有任何测试**直接**走 `inside()`：「只留最后一段」那一层被中和规则钉住了，
// 但把 `inside()` 整条判定删掉（返回 `resolve(join(base, segment))`），26 条全绿。
// ---------------------------------------------------------------------------

test('inside()：解析后不在根里 / 就是根本身 / 多段回落，一律 bad_args（直接单元测）', () => {
  const root = join(tmpdir(), 'export-inside-probe')
  // 正路：根里的一段
  assert.equal(assertInside(root, '项目群'), join(resolve(root), '项目群'))
  assert.equal(assertInside(root, 'wxid_a'), join(resolve(root), 'wxid_a'))
  // **这一道门本身**要拦的形状。`sessionDirName()` 会把它们全中和掉，所以只能直接喂进来——
  // 这也是唯一能把 `inside()` 钉住的方式（删掉整条判定，下面四条全红）。
  for (const segment of ['..', '../evil', 'a/../..', '.', '']) {
    assert.throws(
      () => assertInside(root, segment),
      (err) => err.code === 'bad_args' && /安全的位置/u.test(err.message),
      `「${segment}」必须被 inside() 拒绝`,
    )
  }
  // 绝对路径落在根外面：`join(base, '/etc/passwd')` 在 win32 上仍会拼进 base，
  // 所以这里用 `resolve` 之后的绝对路径打——与真实攻击面一致（段里带 `..`）。
  assert.throws(() => assertInside(root, resolve(root, '..', 'evil')), (err) => err.code === 'bad_args')
  // 返回的永远是「根 + 恰好一段」
  const good = assertInside(root, 'x')
  assert.equal(dirname(good), resolve(root))
})


test('inspectExport：真侧车把 stats.json 也算进 bytes，照样认', async () => {
  await withRoot(async (root) => {
    const dir = join(root, '会话')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'chat.md'), 'hello', 'utf8')
    writeFileSync(join(dir, 'stats.json'), '{}', 'utf8')
    const reply = { dir, session: '会话', format: 'md', files_written: ['chat.md'], bytes: 7 }
    assert.equal(inspectExport(reply, { dir, format: 'md' }).bytes, 5)
    assert.throws(() => inspectExport({ ...reply, bytes: 8 }, { dir, format: 'md' }), /磁盘上是 5 字节/u)
  })
})

/** 带链接的假侧车，用来验证目录结构搬运后链接仍然有效。 */
function linkedSidecar() {
  return {
    async rawCall(_tool, args) {
      const where = join(args.out_dir, args.talker)
      mkdirSync(join(where, 'assets'), { recursive: true })
      writeFileSync(join(where, 'assets', 'img_001.jpg'), 'img')
      writeFileSync(join(where, 'stats.json'), '{}')
      writeFileSync(join(where, 'chat.md'), '![图片](assets/img_001.jpg)\n')
      return asBlocks({ dir: where, session: args.talker, format: 'md', messages: 1, files_written: [`${args.talker}/chat.md`], bytes: 0 })
    },
  }
}

test('目录结构 A：按类型分目录，重复导出保留副本', async () => {
  await withRoot(async (root) => {
    const engine = exportTask({ sidecar: linkedSidecar(), root, layout: 'type' })
    const task = await waitFor(engine, engine.start('me', { talkers: ['a'], format: 'md', names: { a: '小李' } }))
    assert.equal(task.state, 'done', JSON.stringify(task.error))
    const row = task.results[0]
    assert.equal(row.path, join(root, '聊天文本', '小李.md'))
    assert.equal(task.dirs[0], join(root, '聊天文本'))
    assert.ok(existsSync(join(root, '图片', '小李_img_001.jpg')))
    assert.match(readFileSync(row.path, 'utf8'), /\.\.\/图片\/小李_img_001\.jpg/u)
    assert.equal(existsSync(join(root, '.导出中-小李')), false)
    const again = await waitFor(engine, engine.start('me', { talkers: ['a'], format: 'md', names: { a: '小李' } }))
    assert.equal(again.results[0].path, join(root, '聊天文本', '小李-2.md'))
  })
})

test('目录结构 B：正文在根目录，媒体按会话', async () => {
  await withRoot(async (root) => {
    const engine = exportTask({ sidecar: linkedSidecar(), root, layout: 'session' })
    const task = await waitFor(engine, engine.start('me', { talkers: ['a'], format: 'md' }))
    assert.equal(task.state, 'done', JSON.stringify(task.error))
    assert.equal(task.results[0].path, join(root, 'a.md'))
    assert.ok(existsSync(join(root, '图片', 'a', 'img_001.jpg')))
    assert.ok(existsSync(join(root, '统计', 'a.json')))
  })
})
