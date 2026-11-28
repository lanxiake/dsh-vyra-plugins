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
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  EXPORT_FORMATS,
  FORMAT_CHOICES,
  MAX_TALKERS,
  assertFormat,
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
 * `behaviour` 让用例改它的脾性（不写、只写一半、报错……）。
 */
function fakeSidecar({ behaviour } = {}) {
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
      mkdirSync(dir, { recursive: true })
      const body = mode === 'empty' ? '' : `# ${name}\n\n你好（${format}）\n`
      const file = join(dir, `chat.${format}`)
      writeFileSync(file, body, 'utf8')
      const assets = join(dir, 'assets')
      mkdirSync(assets, { recursive: true })
      if (args.media === 'images' || args.media === 'all') {
        writeFileSync(join(assets, 'img-1.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
      }
      const files = join(dir, 'files')
      mkdirSync(files, { recursive: true })
      if (args.media === 'files' || args.media === 'all') {
        writeFileSync(join(files, 'a.pdf'), 'pdf')
      }
      return asBlocks({
        dir,
        session: name,
        format,
        messages: 3,
        files_written: [`chat.${format}`],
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

test('导出根定稿为 ~/Documents/微信 Live/', () => {
  // 设计文档 §5.8 的位置。**只调那个函数**，别按字面拼。
  assert.equal(liveExportRoot(), join(homedir(), 'Documents', '微信 Live'))
  // 不再落在 profile 里（那是插件自己的中间状态，用户翻不到）
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = join(tmpdir(), 'some-profile')
  try {
    assert.equal(liveExportRoot(), join(homedir(), 'Documents', '微信 Live'), '导出根不跟 profile 走')
  } finally {
    if (previous === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
  }
})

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
    assert.equal(row.path, join(task.dirs[0], 'chat.md'))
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
    assert.equal(existsSync(join(dir, 'chat.md')), false, '迟到的正文要删掉')
    assert.equal(existsSync(join(dir, 'assets')), false, '迟到的媒体目录也要删掉')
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
    assert.equal(existsSync(join(after.dirs[1], 'chat.md')), false, '取消时正在写的那一个不留下正文')
    assert.equal(existsSync(join(after.dirs[2], 'chat.md')), false, '没轮到的那一个什么都不该留')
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
    assert.ok(existsSync(join(taskA.dirs[0], 'chat.md')))
    assert.ok(existsSync(join(taskB.dirs[0], 'chat.json')))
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
    assert.deepEqual(task.results[0].assets, { bytes: 4 })
    assert.deepEqual(task.results[0].files, { bytes: 3 })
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
  await withRoot(async (root) => {
    for (const format of EXPORT_FORMATS) {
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
      assert.ok(existsSync(join(dir, `chat.${format}`)), `${format} 要落成 chat.${format}`)
      assert.ok(existsSync(join(dir, 'assets')), 'assets/ 要在')
      assert.ok(existsSync(join(dir, 'files')), 'files/ 要在')
    }
  })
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
