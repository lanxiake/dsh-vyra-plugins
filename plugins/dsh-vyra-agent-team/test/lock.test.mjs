/**
 * 单写者锁（`lib/state/lock.js`）与数据目录布局（`lib/state/paths.js`）的行为测试。
 *
 * 「另一个 DSH 窗口是不是还活着」只有产品代码知道怎么判，而进程是否活着这件事在
 * 测试里没法随便捏造进程。所以判活这一步由 `lib/state/lock.js` 导出成接缝
 * `__isAlive(pid, kill?)`，测试只断言它的判定结果，**不在测试里重抄一遍判活逻辑**。
 *
 * 所有锁文件都落在各自的临时目录里，不碰 `~/.dsh/agent-team`。
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, stat, unlink, utimes, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { __isAlive, acquire, isHeld, lockPath, release } from '../lib/state/lock.js'
import { dataRoot, eventsDir, eventsPath, lockPath as pathsLockPath, teamPath } from '../lib/state/paths.js'
import { writeFileAtomic } from '../lib/state/atomic.js'

/** 每个用例一个独立临时目录；全部用例跑完后统一清理。 */
const dirs = []
async function tempDir() {
  const dir = await mkdtemp(join(process.env.TEMP ?? process.env.TMP ?? '/tmp', 'dsh-vyra-agent-team-lock-'))
  dirs.push(dir)
  return dir
}

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

/**
 * 一个当前绝对不存在的 pid。从 `process.pid` 的取值上界往下找一个库查不到的值；
 * 该值仍被占用就继续往下，不会假装它是死的。
 */
function deadPid() {
  for (let pid = 2 ** 30; pid > 2 ** 30 - 1000; pid -= 1) {
    if (!__isAlive(pid)) return pid
  }
  throw new Error('找不到一个确定已经退出的 pid，测试环境异常')
}

/** 伪造一个 `process.kill` 风格函数：对任何 pid 抛出带 `code` 的错误。 */
function killOf(code) {
  return () => {
    throw Object.assign(new Error(`fake ${code}`), { code })
  }
}

/**
 * 起一个真进程并等它退出，返回它用过的 pid。
 *
 * 用它而不是随便挑一个「不存在的号」，是为了让「死进程」这条用例面对真实观测到
 * 的事实。**保留限制**：在 Windows 上 Node 的 `exit` 事件早于系统对这一 pid 的
 * 彻底回收，某些环境里刚退出的进程仍会被判为活着；真遇到时这行注释解释失败原因，
 * 而不是把断言放松掉。
 */
async function finishedPid() {
  const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' })
  await new Promise((resolve, reject) => {
    child.once('exit', resolve)
    child.once('error', reject)
  })
  return child.pid
}

/** 直接写一份别人的锁文件，不经过 acquire 的判活逻辑。 */
async function putLock(root, contents) {
  await writeFile(lockPath(root), JSON.stringify(contents), 'utf8')
}

const readLock = async (root) => JSON.parse(await readFile(lockPath(root), 'utf8'))

describe('paths：数据目录布局', () => {
  test('dataRoot：有 DSH_HOME 时是 $DSH_HOME/agent-team', () => {
    assert.equal(dataRoot({ DSH_HOME: join('/opt', 'dsh-home') }), join('/opt', 'dsh-home', 'agent-team'))
  })

  test('dataRoot：没有 DSH_HOME 时用 ~/.dsh/agent-team', () => {
    assert.equal(dataRoot({}), join(homedir(), '.dsh', 'agent-team'))
  })

  test('dataRoot：DSH_HOME 为空串时按未设置处理（空值会把数据写到盘符根目录）', () => {
    assert.equal(dataRoot({ DSH_HOME: '' }), join(homedir(), '.dsh', 'agent-team'))
  })

  test('dataRoot：不传参数时读 process.env', () => {
    const saved = process.env.DSH_HOME
    process.env.DSH_HOME = join('C:', 'custom-dsh')
    try {
      assert.equal(dataRoot(), join('C:', 'custom-dsh', 'agent-team'))
    } finally {
      if (saved === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = saved
    }
  })

  test('teams/<teamId>.json、events/<teamId>.jsonl、state.lock 都排在 root 之下', () => {
    const root = join('/data', 'agent-team')
    assert.equal(teamPath(root, 't_0a1b2c3d'), join(root, 'teams', 't_0a1b2c3d.json'))
    assert.equal(eventsDir(root), join(root, 'events'))
    assert.equal(eventsPath(root, 't_0a1b2c3d'), join(root, 'events', 't_0a1b2c3d.jsonl'))
    assert.equal(pathsLockPath(root), join(root, 'state.lock'))
  })

  test('teamPath / eventsPath 拒绝会逃出目录的团队 id', () => {
    const root = join('/data', 'agent-team')
    for (const bad of ['../../etc/passwd', 'a/b', 'a\\b', '', 't_0:1', 'a\0b']) {
      assert.throws(() => teamPath(root, bad), /团队 id/, `teamPath 应拒绝 ${JSON.stringify(bad)}`)
      assert.throws(() => eventsPath(root, bad), /团队 id/, `eventsPath 应拒绝 ${JSON.stringify(bad)}`)
    }
  })
})

describe('lock：acquire / release 的基本契约', () => {
  test('首次 acquire 拿到写权，并在 root 下留下 { pid, at } 锁文件', async () => {
    const root = await tempDir()
    const before = Date.now()

    assert.deepEqual(await acquire(root), { readOnly: false })

    const raw = await readLock(root)
    assert.equal(raw.pid, process.pid)
    assert.equal(typeof raw.at, 'number')
    assert.equal(raw.at >= before && raw.at <= Date.now(), true, `at 不在本次调用时间内：${raw.at}`)
    assert.deepEqual(await readdir(root), ['state.lock'])
  })

  test('锁文件已经是自己的 pid → 仍拿到写权（重复 acquire 幂等）', async () => {
    const root = await tempDir()
    await putLock(root, { pid: process.pid, at: Date.now() - 60_000 })

    assert.deepEqual(await acquire(root), { readOnly: false })
  })

  test('另一个活着的进程持有 → 只读，reason 是给人看的中文句子，且不改写对方的锁文件', async () => {
    const root = await tempDir()
    const at = Date.now()
    await putLock(root, { pid: process.ppid, at })

    const result = await acquire(root)

    assert.equal(result.readOnly, true)
    assert.match(result.reason, /另一个 DSH 窗口/)
    assert.match(result.reason, /只读/)
    assert.doesNotMatch(result.reason, /\bpid[ =]\d|undefined|null|SyntaxError/, 'reason 不能夹裸数字/undefined/null')
    // 只读的一方绝不能把自己的 pid 写进去，否则它退出时这里就成了一份「死锁」，
    // 下一个窗口会把真实持有者挤掉。
    assert.deepEqual(await readLock(root), { pid: process.ppid, at })
  })

  test('锁文件里的 pid 已经退出 → 接管，锁文件改写成自己的 pid', async () => {
    const root = await tempDir()
    const gone = await finishedPid()
    await putLock(root, { pid: gone, at: Date.now() })

    assert.deepEqual(await acquire(root), { readOnly: false })
    assert.equal((await readLock(root)).pid, process.pid)
  })

  test('pid 号从未被占用 → 同样接管', async () => {
    const root = await tempDir()
    await putLock(root, { pid: deadPid(), at: Date.now() })

    assert.deepEqual(await acquire(root), { readOnly: false })
    assert.equal((await readLock(root)).pid, process.pid)
  })

  test('release 之后可以重新拿回写权', async () => {
    const root = await tempDir()
    assert.deepEqual(await acquire(root), { readOnly: false })

    await release(root)

    await assert.rejects(() => readFile(lockPath(root), 'utf8'), { code: 'ENOENT' })
    assert.deepEqual(await acquire(root), { readOnly: false })
  })

  test('release 不删除别人持有的锁（否则会把写权让给下一个窗口）', async () => {
    const root = await tempDir()
    await putLock(root, { pid: process.ppid, at: Date.now() })

    await release(root)

    assert.equal((await readLock(root)).pid, process.ppid)
    assert.equal((await acquire(root)).readOnly, true)
  })

  test('release 对不存在的锁是安全的 no-op', async () => {
    const root = await tempDir()

    await release(root)

    assert.deepEqual(await readdir(root), [])
  })

  test('isHeld：锁文件写着给定 pid 时为 true，别的 pid 或没有锁文件时为 false', async () => {
    const root = await tempDir()
    assert.equal(await isHeld(root, process.pid), false)

    await putLock(root, { pid: 4242, at: Date.now() })
    assert.equal(await isHeld(root, 4242), true)
    assert.equal(await isHeld(root, 4241), false)
  })

  test('两个窗口同时 acquire 空 root：第一次判无锁后另一个窗口写了锁，也必须让出去', async () => {
    const root = await tempDir()
    const intruder = process.ppid
    // 真正的并发窗口会**同时**看到「没有锁文件」。这里把那个瞬间钉死：
    // 本次 acquire 读锁时还什么都没有，但写之前另一个窗口已经写好了它的锁。
    // 读完就写、写完不复核的实现会在这里盖掉对方。
    let intruded = false
    const result = await acquire(root, {
      jitter: 0,
      locks: () => ({
        async read() {
          if (!intruded) {
            intruded = true
            await putLock(root, { pid: intruder, at: Date.now() })
          }
          // 真读盘：读到自己刚写下的锁才算持有，这正是复核要判的东西。
          return readFile(lockPath(root), 'utf8').catch(() => undefined)
        },
        claim: (path, text) => writeFileAtomic(path, text),
        mtime: async (path) => (await stat(path)).mtimeMs,
      }),
    })

    assert.equal(intruded, true, '前提：读锁时另一个窗口插了进来')
    assert.equal(result.readOnly, true, '锁被对方先写下了，本次必须只读')
    assert.match(result.reason, /另一个 DSH 窗口/)
    // 本次自己的写入只能在后台输掉；操作结束后的锁文件必须是对方的。
    assert.equal((await readLock(root)).pid, intruder)
  })

  test('复核：写完之后锁已被对方换成别人的 pid → 判只读', async () => {
    const root = await tempDir()
    const intruder = process.ppid
    // 只打「复核」这一步：第一轮读到无锁 → 写入自己 → 复核时对方已经把锁换成他的号。
    // 没有复核（写完就返回可写）的实现会在这里给出 { readOnly: false }。
    let reads = 0
    const result = await acquire(root, {
      jitter: 0,
      locks: () => ({
        async read() {
          reads += 1
          // 第一次：无锁；之后的复核都看到对方（本次自己的写入已被盖掉）。
          return reads === 1 ? undefined : JSON.stringify({ pid: intruder, at: Date.now() })
        },
        claim: async () => undefined,
        mtime: async () => Date.now(),
      }),
    })

    assert.equal(result.readOnly, true)
    assert.match(result.reason, /另一个 DSH 窗口/)
  })
})

describe('lock：判活接缝 __isAlive', () => {
  test('自己的 pid → 活着', () => {
    assert.equal(__isAlive(process.pid), true)
  })

  test('绝不存在的 pid（ESRCH）→ 已退出', () => {
    assert.equal(__isAlive(deadPid()), false)
  })

  test('ESRCH → 已退出', () => {
    assert.equal(__isAlive(1, killOf('ESRCH')), false)
  })

  test('EPERM → 进程活着（只是本进程没权限），绝不能当成「已退出」来接管', () => {
    // Windows 上 pid 属于别的用户或受保护进程时 kill(pid, 0) 抛 EPERM 而不是 ESRCH。
    assert.equal(__isAlive(1, killOf('EPERM')), true)
  })

  test('调用成功（不抛）→ 活着', () => {
    assert.equal(__isAlive(4242, () => undefined), true)
  })

  test('除 ESRCH 以外的错误码都按活着处理（fail-closed：宁可只读也不抢别人的锁）', () => {
    for (const code of ['EACCES', 'EINVAL', 'EPROTO', 'UNKNOWN']) {
      assert.equal(__isAlive(4242, killOf(code)), true, `${code} 不该被判为已退出`)
    }
    assert.equal(__isAlive(4242, () => { throw new Error('没有 code') }), true)
  })

  test('acquire 遇 EPERM → 只读，且不接管', async () => {
    const root = await tempDir()
    await putLock(root, { pid: 1, at: Date.now() })

    const result = await acquire(root, { kill: killOf('EPERM') })

    assert.equal(result.readOnly, true)
    assert.match(result.reason, /另一个 DSH 窗口/)
    assert.equal((await readLock(root)).pid, 1)
  })

  test('acquire 遇 ESRCH → 接管', async () => {
    const root = await tempDir()
    // 用一个**确认已退出**的 pid，而不是写死的 4242：4242 在 Windows 上很可能被
    // 某个进程占用，那时锁文件里存的会是一个活着的 pid，断言的前提就不成立了。
    await putLock(root, { pid: deadPid(), at: Date.now() })

    assert.deepEqual(await acquire(root, { kill: killOf('ESRCH') }), { readOnly: false })
    assert.equal((await readLock(root)).pid, process.pid)
  })
})

describe('lock：锁文件本身不可信时的降级', () => {
  test('锁文件是坏 JSON 且还是刚才写的 → 只读（另一个窗口可能正在替换它）', async () => {
    const root = await tempDir()
    await writeFile(lockPath(root), '{ broken', 'utf8')

    const result = await acquire(root)

    assert.equal(result.readOnly, true)
    assert.match(result.reason, /只读/)
    assert.doesNotMatch(result.reason, /broken-json|SyntaxError|E[A-Z]{2,}/, 'reason 不能夹错误码')
    assert.equal(await readFile(lockPath(root), 'utf8'), '{ broken', '只读的一方不改写锁文件')
  })

  test('锁文件里没有可用的 pid → 视为过期的残留，接管', async () => {
    const root = await tempDir()
    for (const contents of [{}, { pid: null }, { pid: 'abc' }, { pid: -1 }, { pid: 1.5 }, null, 42]) {
      await putLock(root, contents)
      assert.deepEqual(await acquire(root), { readOnly: false }, `应接管 ${JSON.stringify(contents)}`)
      assert.equal((await readLock(root)).pid, process.pid)
      await release(root)
    }
  })
})

describe('lock：读不懂锁文件时的取舍由「新旧」决定', () => {
  test('同一份半截 JSON：刚写的判只读，已旧的判接管', async () => {
    const root = await tempDir()

    await writeFile(lockPath(root), '{ broken', 'utf8')
    const fresh = await acquire(root)

    await writeFile(lockPath(root), '{ broken', 'utf8')
    const old = new Date(Date.now() - 10 * 60_000)
    await utimes(lockPath(root), old, old)
    const stale = await acquire(root)

    // 判据只能是「新旧」：同一份字节两次得到相反结论，说明分支确实由时间戳决定。
    assert.deepEqual([fresh.readOnly, stale.readOnly], [true, false])
  })

  test('读不懂锁文件且拿不到它的时间 → 按「刚写的」处理，保守只读而不是接管', async () => {
    const root = await tempDir()
    await writeFile(lockPath(root), '{ broken', 'utf8')

    const result = await acquire(root, {
      locks: () => ({
        read: async () => {
          throw new Error('lock file unreadable')
        },
        claim: (path, text) => writeFileAtomic(path, text),
      }),
    })

    assert.equal(result.readOnly, true)
    assert.match(result.reason, /只读/)
    assert.equal(await readFile(lockPath(root), 'utf8'), '{ broken', '保守路径不碰锁文件')
  })

  test('读锁抛错（不是「没有锁文件」）→ 只读并给出人话原因，不接管', async () => {
    const root = await tempDir()
    await putLock(root, { pid: process.ppid, at: Date.now() })

    const result = await acquire(root, {
      locks: () => ({
        read: async () => { throw killOf('EACCES')() },
        claim: (path, text) => writeFileAtomic(path, text),
      }),
    })

    assert.equal(result.readOnly, true)
    assert.match(result.reason, /只读/)
    assert.doesNotMatch(result.reason, /EACCES/, 'reason 不能夹错误码')
  })
})
