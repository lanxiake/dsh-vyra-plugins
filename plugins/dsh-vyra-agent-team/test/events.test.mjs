/**
 * 事件账本（`lib/state/events.js`）的行为测试。
 *
 * 账本是「发生了什么事」的唯一真相来源：UI 的历史、重启后的对账都读它。所以这里的
 * 每条断言都指向一个会**静默损坏历史**的失败方式，而不是某个实现细节：
 *
 * | 断言 | 防的是 |
 * |---|---|
 * | 追加后按顺序读回 | 顺序错、字段被改写 |
 * | 尾部半行被丢弃（评审 Review Focus #4） | 进程被杀留下的半截 JSON 让整份历史读不出来 |
 * | 半行之后继续追加，新行不粘连 | 新行接在半行后面 → **两行一起坏掉** |
 * | 中间行坏了只丢它自己 | 一行坏 = 后面全看不见 |
 * | `since` 严格大于 | 用 `>=` 时前端每次轮询都重复收到同一条 |
 * | 20 条并发追加 | 写不串行时 JSON 行交错，整份账本报废 |
 * | 历史字节永不被改写 | 「只追加」被悄悄实现成「重写整份文件」 |
 *
 * 判据都用产品代码暴露的返回值表达，测试里不重抄一遍「怎么切行/怎么判半行」。切行与
 * 半行判定只有一处实现 {@link EVENT_FILE_FORMAT}，读写两条路径共用它；测试断言的是
 * **它的结果**（读回哪些事件、`torn` 计几次），而不是它怎么写出来的。
 *
 * 「必须拒绝」一类的用例用 `rejects` 而不是 `doesNotThrow`：实现坏掉时「没报错」就
 * 是一次失败的断言，不会变成假绿。
 *
 * 并发那条带 `Promise.race` 兜底：写队列坏掉时可能是挂死而不是报错，测试必须变红而不是
 * 卡住整个套件。
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { eventsPath } from '../lib/state/paths.js'
import {
  EVENT_FILE_FORMAT,
  EVENTS_BROKEN,
  __appendOnce,
  appendEvent,
  readEvents,
  readEventsDetailed,
  tailEvents,
} from '../lib/state/events.js'

/** 每个用例一个独立临时目录；全部用例跑完后统一清理。 */
const dirs = []
async function tempDir() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vyra-agent-team-events-'))
  dirs.push(dir)
  return dir
}

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

/** 这些用例的团队 id：`paths.js` 只校验形状，不要求团队文件存在。 */
const TEAM = 't_0000abcd'

/** 造一条事件；`t` 由调用方给，好让 `since` 的边界可见。 */
const ev = (t, extra = {}) => ({ t, type: 'message', text: `m${t}`, ...extra })

/**
 * 给一个可能永不结算的 promise 兜底超时（见文件头：挂死比失败更糟）。
 *
 * 结算后**必须清掉定时器**：`Promise.race` 不会取消输掉的那一边，留着 5s 的定时器会让
 * 整个测试进程白等 5 秒才退出。
 */
async function withDeadline(promise, ms = 5000) {
  let timer
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ outcome: 'HUNG' }), ms)
  })
  try {
    return await Promise.race([
      promise.then(
        (value) => ({ outcome: 'resolved', value }),
        (error) => ({ outcome: 'rejected', value: error }),
      ),
      deadline,
    ])
  } finally {
    clearTimeout(timer)
  }
}

// ---------------------------------------------------------------------------
// 1) 追加 + 顺序读回
// ---------------------------------------------------------------------------

test('appendEvent 后 readEvents 按追加顺序原样读回', async () => {
  const root = await tempDir()

  await appendEvent(root, TEAM, ev(1))
  await appendEvent(root, TEAM, ev(2, { text: '带 em dash 的中文 — 也不该被改写' }))
  await appendEvent(root, TEAM, ev(3))

  assert.deepEqual(await readEvents(root, TEAM), [
    ev(1),
    ev(2, { text: '带 em dash 的中文 — 也不该被改写' }),
    ev(3),
  ])
})

test('账本不存在时读回空数组，而且读不发生任何写入', async () => {
  const root = await tempDir()

  assert.deepEqual(await readEvents(root, TEAM), [])
  // 目录都不会被建出来：只读一次不该有副作用。
  await assert.rejects(readFile(eventsPath(root, TEAM), 'utf8'), { code: 'ENOENT' })
})

test('写入的是 `<路径>` 下的 JSONL：每行一条、以换行结尾', async () => {
  const root = await tempDir()
  await appendEvent(root, TEAM, ev(1))
  await appendEvent(root, TEAM, ev(2))

  const raw = await readFile(eventsPath(root, TEAM), 'utf8')

  assert.equal(raw, `${JSON.stringify(ev(1))}\n${JSON.stringify(ev(2))}\n`)
})

test('不同团队的账本互不串线', async () => {
  const root = await tempDir()
  await appendEvent(root, 't_0000aaaa', ev(1))
  await appendEvent(root, TEAM, ev(2))

  assert.deepEqual(await readEvents(root, 't_0000aaaa'), [ev(1)])
  assert.deepEqual(await readEvents(root, TEAM), [ev(2)])
})

// ---------------------------------------------------------------------------
// 2) 评审 Review Focus #4：丢半行
//
// 半行 = 进程在「写了半截」时被杀。它必须被**丢弃**，而且不能连累前面的完整行。
// ---------------------------------------------------------------------------

test('尾部半行（无换行、JSON 截断）被丢弃，前面完整的行仍然读得回来', async () => {
  const root = await tempDir()
  await appendEvent(root, TEAM, ev(1))
  await appendEvent(root, TEAM, ev(2))
  // 手工模拟 CPU 死掉：第 3 行只落了一半，没有换行。
  const atlas = eventsPath(root, TEAM)
  const full = await readFile(atlas, 'utf8')
  const half = JSON.stringify(ev(3)).slice(0, 12)
  assert.ok(!half.endsWith('\n'), '半行本身不该带换行')
  await writeFile(atlas, full + half, 'utf8')

  const events = await readEvents(root, TEAM)

  assert.deepEqual(events, [ev(1), ev(2)], '半行必须被丢弃，前面的完整行必须还在')
})

test('尾部半行之后继续 appendEvent：新行不粘连，读回行数 = 完整行数', async () => {
  const root = await tempDir()
  await appendEvent(root, TEAM, ev(1))
  await appendEvent(root, TEAM, ev(2))
  const atlas = eventsPath(root, TEAM)
  await writeFile(atlas, `${await readFile(atlas, 'utf8')}${JSON.stringify(ev(3)).slice(0, 12)}`, 'utf8')

  // 半行残留的情况下再写一条：若实现在半行后面直接接新字节，就会得到
  // `{"t":3,"type` + `{"t":4,...}\n` —— 新行也一起坏掉。
  await appendEvent(root, TEAM, ev(4))

  assert.deepEqual(
    await readEvents(root, TEAM),
    [ev(1), ev(2), ev(4)],
    '半行被丢弃、新写的那条必须能独立解析（不粘连）',
  )

  // 更严一层：`[1, 2, 半行3, 新行4]` 恰好是 `[1, 2, 坏行, 4]` 的形状。若实现丢掉的是
  // 新行```而不是半行，上面那条断言也可能被「凑巧」满足 —— 所以再追加一条，并要求两
  // 条新事件都在。只有「半行被真正丢弃」才满足。
  await appendEvent(root, TEAM, ev(5))
  assert.deepEqual(
    (await readEvents(root, TEAM)).map((event) => event.t),
    [1, 2, 4, 5],
    '半行之后的每条追加都必须读得回来',
  )
  assert.equal((await readEventsDetailed(root, TEAM)).torn, 1, '只有半行那一次计入 torn')
})

test('整个文件只有一行半截时读回空数组，而不是抛错', async () => {
  const root = await tempDir()
  const atlas = eventsPath(root, TEAM)
  // 连目录都还没有。
  await mkdir(join(atlas, '..'), { recursive: true })
  await writeFile(atlas, '{"t":1,"ty', 'utf8')

  assert.deepEqual(await readEvents(root, TEAM), [])
  const detailed = await readEventsDetailed(root, TEAM)
  assert.equal(detailed.events.length, 0)
  assert.equal(detailed.torn, 1, '半行要计入 torn，而不是无声消失')
})

test('中间行损坏只丢它自己，后面的完整行照样读得回来，并累计 torn', async () => {
  const root = await tempDir()
  await appendEvent(root, TEAM, ev(1))
  await appendEvent(root, TEAM, ev(2))
  await appendEvent(root, TEAM, ev(3))
  const atlas = eventsPath(root, TEAM)
  const lines = (await readFile(atlas, 'utf8')).split('\n')
  // 把第 2 行换成垃圾（但保留换行：它是「坏行」，不是「半行」）。
  lines[1] = 'not json at all'
  await writeFile(atlas, lines.join('\n'), 'utf8')

  const detailed = await readEventsDetailed(root, TEAM)

  assert.deepEqual(detailed.events, [ev(1), ev(3)])
  assert.equal(detailed.torn, 1)
})

test('半行夹在一行坏 JSON 之后：半行仍然被丢弃（哪怕它本身是一段合法 JSON）', async () => {
  const root = await tempDir()
  // 手工铺一份文件：完整事件 → 坏行 → **半行**，且这段半行恰好是一个完整的 JSON 对象。
  // 「写到一半正好停在合法 JSON 上」是真实存在的：`{"t":7}` 的字节前缀就是它本身。
  const atlas = eventsPath(root, TEAM)
  await mkdir(join(atlas, '..'), { recursive: true })
  await writeFile(atlas, `${JSON.stringify(ev(1))}\nnot json at all\n{"t":7}`, 'utf8')

  const detailed = await readEventsDetailed(root, TEAM)

  assert.deepEqual(detailed.events, [ev(1)], '半行后面没有换行 → 它不是一条完整事件')
  assert.equal(detailed.torn, 2, '一条坏行 + 一条半行')
})

// ---------------------------------------------------------------------------
// 3) since 过滤：严格大于
// ---------------------------------------------------------------------------

test('since 只返回 t > since 的事件（边界那条不重复出现）', async () => {
  const root = await tempDir()
  for (const t of [10, 11, 12]) await appendEvent(root, TEAM, ev(t))

  assert.deepEqual((await readEvents(root, TEAM, { since: 11 })).map((e) => e.t), [12],
    'since 是「我已经看到 11 了」；用 >= 会把 11 再发一次，前端就会重复显示')
  assert.deepEqual((await readEvents(root, TEAM, { since: 0 })).map((e) => e.t), [10, 11, 12])
  assert.deepEqual((await readEvents(root, TEAM, { since: 12 })).map((e) => e.t), [])
  // 省略选项与 since: 0 等价。
  assert.deepEqual((await readEvents(root, TEAM)).map((e) => e.t), [10, 11, 12])
})

test('since 过滤不改变顺序，也不改写事件内容', async () => {
  const root = await tempDir()
  const events = [ev(1), ev(5, { type: 'tool' }), ev(9)]
  for (const event of events) await appendEvent(root, TEAM, event)

  assert.deepEqual(await readEvents(root, TEAM, { since: 2 }), [events[1], events[2]])
})

// ---------------------------------------------------------------------------
// 4) tailEvents
// ---------------------------------------------------------------------------

test('tailEvents 取最后 n 条（保持时间顺序）；n 超过总数时返回全部', async () => {
  const root = await tempDir()
  for (const t of [1, 2, 3, 4, 5]) await appendEvent(root, TEAM, ev(t))

  assert.deepEqual((await tailEvents(root, TEAM, 2)).map((e) => e.t), [4, 5])
  assert.deepEqual((await tailEvents(root, TEAM, 9)).map((e) => e.t), [1, 2, 3, 4, 5])
  assert.deepEqual(await tailEvents(root, TEAM, 0), [])
  assert.deepEqual(await tailEvents(root, TEAM, -1), [], '负数不该被当成「全部」')
  assert.deepEqual(await tailEvents(root, TEAM, 2.5), (await tailEvents(root, TEAM, 2)).slice(),
    '非整数按向下取整处理，而不是 slice 的怪行为')
})

test('tailEvents 也丢弃半行后计数', async () => {
  const root = await tempDir()
  for (const t of [1, 2, 3]) await appendEvent(root, TEAM, ev(t))
  const atlas = eventsPath(root, TEAM)
  await writeFile(atlas, `${await readFile(atlas, 'utf8')}{"t":4,`, 'utf8')

  assert.deepEqual((await tailEvents(root, TEAM, 2)).map((e) => e.t), [2, 3])
})

// ---------------------------------------------------------------------------
// 5) 并发追加必须串行
//
// 这一节分三层，因为「并发追加」的坏法不是一种，而实测把队列改成直通之后**前两层都是绿的**
// （`appendFile` 用 `O_APPEND`，单次写不会互相覆盖；文件是换行结尾时并发探测也不需要动手）：
//
// a) **行交错**（两条追加的字节互相穿插）。`O_APPEND` 本身就能挡住，所以这一条**实测在
//    队列直通时仍是绿的** —— 它守的是别的坏法（例如有人把 `appendFile` 换成会先截断的
//    写入，或换成一个非 O_APPEND 的句柄），**不是**写队列的证据。
// b) **探测与追加不在同一个临界区**（真正的风险），但**只在文件末尾是半行时才发作**：
//    每条追加同时读到「末尾没有换行」，于是各补一个换行，账本里多出空行。实测（队列
//    直通 + 半行结尾 + 10 条并发）：9 个空行；串行版：0 个空行。文件是换行结尾时，
//    直通版也是 0 空行 —— 这就是为什么 b) 必须把半行造出来。
// c) 把 b) 的工况交给真正的入口 `appendEvent`，要求它守住。
//
// a) 用「行数 + 每行可解析」判据，b) 与 c) 用 torn 计数。都带超时兜底。
// ---------------------------------------------------------------------------

test('并发 20 条 appendEvent → 恰好 20 行且每行都能 JSON.parse', async () => {
  const root = await tempDir()
  // 事件体故意做得大一点：让每次写跨越多次系统调用，交错的机会才真实存在。
  const payload = 'x'.repeat(2000)
  const pending = Array.from({ length: 20 }, (_, index) =>
    appendEvent(root, TEAM, { t: index + 1, type: 'message', text: `${index}-${payload}` }))
  const settled = await withDeadline(Promise.all(pending))
  assert.equal(settled.outcome, 'resolved', `并发追加挂死或失败：${JSON.stringify(settled.outcome)}`)

  const raw = await readFile(eventsPath(root, TEAM), 'utf8')
  const lines = raw.split('\n')
  // 末元素是末尾换行之后的那一截空串。
  assert.equal(lines.at(-1), '', '文件必须以换行结尾（否则最后一条会被当成半行丢掉）')
  const rows = lines.slice(0, -1)
  assert.equal(rows.length, 20, `应当是 20 行，实际 ${rows.length} 行`)
  const parsed = rows.map((line, index) => {
    try {
      return JSON.parse(line)
    } catch (error) {
      throw new assert.AssertionError({
        message: `第 ${index + 1} 行解析失败（写没串行 → 行被截断/交错）：${String(error)}；实际内容前 80 字符：${line.slice(0, 80)}`,
      })
    }
  })
  // 20 条都在（顺序由调度决定，不做断言），且内容各自完整、没有混进来别人的字节。
  const ts = parsed.map((event) => event.t).sort((a, b) => a - b)
  assert.deepEqual(ts, Array.from({ length: 20 }, (_, index) => index + 1))
  for (const event of parsed) {
    assert.equal(event.text, `${event.t - 1}-${payload}`)
  }
  assert.equal((await readEvents(root, TEAM)).length, 20)
})

test('并发追加不制造空行：「探测末尾」与「追加」在同一个临界区里', async () => {
  const root = await tempDir()
  await appendEvent(root, TEAM, ev(1))
  await appendEvent(root, TEAM, ev(2))

  const settled = await withDeadline(Promise.all(
    Array.from({ length: 10 }, (_, index) => appendEvent(root, TEAM, ev(index + 3))),
  ))
  assert.equal(settled.outcome, 'resolved', `并发追加挂死：${JSON.stringify(settled.outcome)}`)

  const detailed = await readEventsDetailed(root, TEAM)
  assert.equal(detailed.events.length, 12)
  assert.equal(detailed.torn, 0, '并发追加不该在账本里留下空行（每条追加只该贡献自己那一行）')
  // 逐行检查：既没有空行，也没有把两条焊在一起的行。
  const rows = (await readFile(eventsPath(root, TEAM), 'utf8')).split('\n').slice(0, -1)
  assert.deepEqual(rows.filter((row) => row === ''), [], '账本里不该出现空行')
  assert.equal(rows.length, 12)
})

test('拆开临界区（探测与追加不串行）时账本里会留下空行 —— 下面那条并发用例的判据确实守得住', async () => {
  // 直接调不串行的接缝 `__appendOnce`：把 appendEvent 内部的三步（建目录 → 探测末尾 →
  // 追加）拆开跑，模拟「写队列被绕过」。
  //
  // 必须先造一条**半行**：这是「探测末尾」唯一会改变行为的状态。在「换行结尾」的文件上，
  // 全部并发探测都读到换行、都不补，串行与否结果一样（实测：试过，直通队列也 0 空行）——
  // 所以测试文件末尾不带半行时，这条判据什么也守不住。
  //
  // 绿色状态下（`__appendOnce` 被队列串行调用）这里恰好补一个换行、留下 1 个空行；
  // 不串行时每条追加都补一个，空行数 = 并发数。
  const root = await tempDir()
  const atlas = eventsPath(root, TEAM)
  await appendEvent(root, TEAM, ev(1))
  await appendEvent(root, TEAM, ev(2))
  await writeFile(atlas, `${await readFile(atlas, 'utf8')}{"t":3,"half`, 'utf8')

  const settled = await withDeadline(Promise.all(
    Array.from({ length: 10 }, (_, index) =>
      __appendOnce(atlas, EVENT_FILE_FORMAT.serialize(ev(index + 10)))),
  ))
  assert.equal(settled.outcome, 'resolved', `拆开临界区的并发追加挂死：${JSON.stringify(settled.outcome)}`)

  const detailed = await readEventsDetailed(root, TEAM)
  const blankRows = (await readFile(atlas, 'utf8')).split('\n').filter((row) => row === '').length - 1
  // 一条半行 + 它后面那一个换行 → 1 个空行。多出来的每一个都是「两条追加各自看到了半行」。
  // ⚠️ 这两条断言说的是**本条用例自己造出来的**事实（观测到的 torn 与空行），不是别人的
  // 判据：「不串行会坏」是这里直接测出来的，「入口守得住」是下面那条用例测的。
  assert.ok(
    detailed.torn > 1,
    `拆开临界区应当留下多个空行（torn > 1），实际 torn=${detailed.torn}、空行=${blankRows}；` +
      '若 torn === 1，说明「拆开临界区」在这里没有产生可观测的差别，那条并发用例的判据也就无从成立',
  )
  // torn = 半行 1 条 + 空行若干条：两者都是读侧丢弃的行，所以「每个空行都被看见」的
  // 判据是 `torn === blankRows + 1`（那一被丢掉的半行本身也是一行）。
  assert.equal(detailed.torn, blankRows + 1, '每个空行都应当被读侧看见，而不是被悄悄跳过')
})

test('半行结尾的文件上，并发 appendEvent 仍然只补一个换行（串行覆盖到「探测」这一步）', async () => {
  // 上一条证明了「不串行会怎样」；这一条把同样的工况交给**真正的入口** appendEvent，
  // 要求它守住。两条合起来才说明：临界区确实包含探测，且入口确实走临界区。
  const root = await tempDir()
  const atlas = eventsPath(root, TEAM)
  await appendEvent(root, TEAM, ev(1))
  // 只落一半的第 2 条。
  await writeFile(atlas, `${await readFile(atlas, 'utf8')}{"t":2,"half`, 'utf8')

  const settled = await withDeadline(Promise.all(
    Array.from({ length: 10 }, (_, index) => appendEvent(root, TEAM, ev(index + 10))),
  ))
  assert.equal(settled.outcome, 'resolved', `并发追加挂死：${JSON.stringify(settled.outcome)}`)

  const detailed = await readEventsDetailed(root, TEAM)
  assert.deepEqual(detailed.events.map((event) => event.t), [1, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19])
  // 只有一条半行 → torn 恰好 1。若并发探测各自补换行，这里会是 10。
  assert.equal(detailed.torn, 1, '10 条并发追加共用半行后面的那一个换行，不该各补一个')
  const rows = (await readFile(atlas, 'utf8')).split('\n').slice(0, -1)
  assert.deepEqual(rows.filter((row) => row === ''), [], '账本里不该出现空行')
})

// ---------------------------------------------------------------------------
// 6) 「只追加」的**结果**语义：跑完之后，盘上是什么
//
// 这一节断言的是**落盘结果**（旧内容原样在前、新的一条接在后面），**不**断言写入方式。
// 把 `appendFile` 换成「读全文 + `writeFile` 回去」也能让这一节全绿 —— 两者字节完全相同，
// 实测（评审也实测过）连「持有句柄的读者」都分不出差别。`appendFile` 由代码审查保证；
// 见本节末尾那段说明。
// ---------------------------------------------------------------------------

test('appendEvent 只往后追加：已有前缀逐字节不变', async () => {
  const root = await tempDir()
  await appendEvent(root, TEAM, ev(1))
  await appendEvent(root, TEAM, ev(2))
  const atlas = eventsPath(root, TEAM)
  const before = await readFile(atlas, 'utf8')

  await appendEvent(root, TEAM, ev(3))

  const after = await readFile(atlas, 'utf8')
  assert.ok(after.startsWith(before), '旧内容必须原封不动地是前缀（不是重写整份文件）')
  assert.equal(after, `${before}${JSON.stringify(ev(3))}\n`)
})

test('只追加的语义：已有内容作为前缀原样保留（写方式由代码审查保证，见上一节的说明）', async () => {
  // 「只追加」与「读全文 + 整份重写」在**内容**上完全等价，只有观察者能分出差别：
  // 一个已经打开的读者（这里是 `FileHandle`，持有的是文件句柄而不是路径）在追加之后
  // 重读自己那段偏移，字节必须一模一样。
  //
  // 整份重写会换掉内容（`writeFile` 截断后重写），已打开的句柄读到的就是新写入的字节；
  // 而在 Windows 上它甚至可能读到被截断的中间态。这条断言不属于「实现细节」：账本存在的
  // 意义就是「已经落盘的历史不会再变」，取证与崩溃恢复都靠它。
  const root = await tempDir()
  await appendEvent(root, TEAM, ev(1))
  await appendEvent(root, TEAM, ev(2))
  const atlas = eventsPath(root, TEAM)
  const snapshotLength = (await readFile(atlas)).length

  const reader = await open(atlas, 'r')
  try {
    await appendEvent(root, TEAM, ev(3))
    const reread = Buffer.alloc(snapshotLength)
    const { bytesRead } = await reader.read(reread, 0, snapshotLength, 0)

    assert.equal(bytesRead, snapshotLength)
    assert.equal(
      reread.toString('utf8'),
      `${JSON.stringify(ev(1))}\n${JSON.stringify(ev(2))}\n`,
      '已有历史字节在下一次追加后必须保持原样',
    )
  } finally {
    await reader.close()
  }
})

// ---------------------------------------------------------------------------
// 注意（变异验证的已知盲区，写在测试里好让后来者别误信）
//
// 本文件**没有**用例能区分「`appendFile`」与「读全文再 `writeFile` 回去」：两者落盘后的
// 字节完全相同，而已打开的句柄在 Windows 上也读不回「历史字节被替换过」（实测：截断式
// 覆写后，持有句柄的读者读到的仍是旧字节）。两个等价写法里哪一个被用上是**代码审查**的
// 判据，不是单元测试的判据。这里能守住的是「落盘结果必须是旧内容 + 新行」。
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// 7) 形状校验：写进去的东西必须是一条能读回来的事件
// ---------------------------------------------------------------------------

test('appendEvent 拒绝读不回来的事件（非对象 / 序列化不了）', async () => {
  const root = await tempDir()

  await assert.rejects(appendEvent(root, TEAM, null), { code: EVENTS_BROKEN })
  await assert.rejects(appendEvent(root, TEAM, 'x'), { code: EVENTS_BROKEN })
  await assert.rejects(appendEvent(root, TEAM, 42), { code: EVENTS_BROKEN })
  await assert.rejects(appendEvent(root, TEAM, [1, 2]), { code: EVENTS_BROKEN })
  // 循环引用：`JSON.stringify` 抛 TypeError。若不在写入口拦下，整个 append 会以
  // TypeError 抛出而不带 `events-broken`，调用方没法把它当成「这条事件写不进去」。
  const cyclic = { t: 1 }
  cyclic.self = cyclic
  await assert.rejects(appendEvent(root, TEAM, cyclic), { code: EVENTS_BROKEN })

  // 拒绝的写不留下任何字节。
  await assert.rejects(readFile(eventsPath(root, TEAM), 'utf8'), { code: 'ENOENT' })
})

test('事件正文里的换行照常落盘：JSON 转义成两个字符，读回来还是同一条', async () => {
  const root = await tempDir()
  const event = { t: 1, text: '第一行\n第二行\r\n第三行' }

  await appendEvent(root, TEAM, event)

  // 落盘的一行里没有裸换行（否则会被切成两条残缺事件）。
  const raw = await readFile(eventsPath(root, TEAM), 'utf8')
  assert.equal(raw.split('\n').length, 2, `应当只有一行 + 末尾换行，实际：${JSON.stringify(raw)}`)
  assert.deepEqual(await readEvents(root, TEAM), [event])
  assert.equal((await readEventsDetailed(root, TEAM)).torn, 0)
})

test('appendEvent 拒绝会把路径带出数据目录的团队 id', async () => {
  const root = await tempDir()
  await assert.rejects(appendEvent(root, '../escape', ev(1)), { name: 'TypeError' })
  await assert.rejects(appendEvent(root, 'a:b', ev(1)), { name: 'TypeError' })
})

// ---------------------------------------------------------------------------
// 开放接缝
// ---------------------------------------------------------------------------

test('EVENT_FILE_FORMAT 是切行与半行判定的唯一来源', () => {
  // 账本格式的对外契约：行分隔符与「尾行必须以它结尾才算完整」。
  assert.equal(EVENT_FILE_FORMAT.lineSeparator, '\n')
  assert.equal(EVENT_FILE_FORMAT.serialize({ a: 1 }), '{"a":1}\n')
  assert.deepEqual(EVENT_FILE_FORMAT.splitLines('{"a":1}\n{"b":2}'), {
    complete: ['{"a":1}'],
    partial: '{"b":2}',
  })
  assert.deepEqual(EVENT_FILE_FORMAT.splitLines('{"a":1}\n'), { complete: ['{"a":1}'], partial: null })
  assert.deepEqual(EVENT_FILE_FORMAT.splitLines(''), { complete: [], partial: null })
})

test('切行判据只有一处实现：scan 是唯一来源，splitLines 由它转发', () => {
  // 判据是「两份实现迟早会漂开」。这里钉住：
  // 1) `scan` 逐行给出 `complete`，且对每种形状都自洽；
  // 2) `splitLines` 的结果与 `scan` 的分段**完全一致**（不是各算各的）；
  // 3) `EVENT_FILE_FORMAT` 不多挂「同一算式的第二份实现」——曾经有个 `lastLineStart`
  //    从 `text.lastIndexOf` 重算一遍，零消费者、零独立测试，正是要防的那种重复。
  const shapes = ['', '{"a":1}\n', '{"a":1}\n{"b":2}', '{"a":1}\n\n{"b":2}', '\n', 'no-newline']
  for (const text of shapes) {
    const { rows } = EVENT_FILE_FORMAT.scan(text)
    // `splitLines` 必须能由 `scan` 的输出逐字重建出来。
    const rebuilt = {
      complete: rows.filter((row) => row.complete).map((row) => row.line),
      partial: rows.find((row) => !row.complete)?.line ?? null,
    }
    assert.deepEqual(EVENT_FILE_FORMAT.splitLines(text), rebuilt, `形状 ${JSON.stringify(text)} 下 splitLines 与 scan 不一致`)
  }
  assert.deepEqual(Object.keys(EVENT_FILE_FORMAT).sort(), ['lineSeparator', 'scan', 'serialize', 'splitLines'],
    'EVENT_FILE_FORMAT 里不该有 scan 之外的第二个切行入口')
})

test('serialize 保证「一条事件 = 恰好一行」：正文里的换行被转义', () => {
  const line = EVENT_FILE_FORMAT.serialize({ t: 1, text: 'a\nb\r\nc' })

  assert.equal(line.split('\n').length, 2, '只有一个末尾换行')
  assert.deepEqual(EVENT_FILE_FORMAT.splitLines(line), { complete: ['{"t":1,"text":"a\\nb\\r\\nc"}'], partial: null })
})
