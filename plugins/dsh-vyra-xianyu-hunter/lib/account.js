// 账号池：多账号的归档、健康度、扫码登录。
//
// 设计取向：
//   · 账号 cookie 归档在 ~/.goofish-cli/accounts/<unb>.json —— 与闲鱼客服插件
//     共用同一份目录，扫码一次两边都能用。不过两边同时采集会抢同一份 cookie，
//     所以这里只读取、不切换全局 cookies.json，采集时用 GOOFISH_COOKIES_PATH
//     指到具体账号，互不干扰。
//   · 健康度（今日用量、成功率、冷却）落在数据目录 accounts-state.json，
//     跟快照同源，换机器能一起带走。collect.py 也读写同一份文件。
//   · 扫码登录复用闲鱼客服插件的 vendor/worker.py（2400 行登录代码，
//     token 轮换/cookie 落盘/风控冷却都在里面），不复制第二份。
//
// shortcut: 依赖 dsh-vyra-xianyu-delivery 插件存在；找不到 worker 时
// 账号页只能列出已有账号，不能新增。那时提示用户去装客服插件。

import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { existsSync } from 'node:fs'
import { readdir, readFile, writeFile, mkdir, copyFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const GOOFISH_HOME = join(homedir(), '.goofish-cli')
const ACCOUNTS_DIR = join(GOOFISH_HOME, 'accounts')
const ACTIVE_COOKIE = join(GOOFISH_HOME, 'cookies.json')

// 客服插件的 worker：同一台机器上通常装在 profiles/<x>/node_modules 下，
// 但源码仓库里是 plugins/vyra-xianyu-delivery/vendor/worker.py。
// 两种位置都探一下，找不到就降级（只读账号列表）。
const WORKER_CANDIDATES = [
  join(HERE, '..', '..', 'vyra-xianyu-delivery', 'vendor', 'worker.py'),
  join(HERE, '..', '..', 'dsh-vyra-xianyu-delivery', 'vendor', 'worker.py'),
  join(homedir(), '.dsh', 'profiles', 'desktop', 'node_modules',
    'dsh-vyra-xianyu-delivery', 'vendor', 'worker.py'),
]

export function findWorker() {
  for (const p of WORKER_CANDIDATES) {
    if (existsSync(p)) return p
  }
  return null
}

/** 账号池：读 accounts/ 目录。没有归档时退回「全局登录态」。 */
export async function listAccounts() {
  const out = []
  try {
    const entries = await readdir(ACCOUNTS_DIR, { withFileTypes: true })
    for (const e of entries) {
      if (!e.isFile() || !e.name.endsWith('.json') || e.name.endsWith('.meta.json')) continue
      const unb = e.name.replace(/\.json$/i, '')
      let nick = ''
      try {
        const meta = JSON.parse(await readFile(join(ACCOUNTS_DIR, `${unb}.meta.json`), 'utf8'))
        nick = String(meta.tracknick || '')
      } catch {
        // 没有 meta 就只显示 unb
      }
      out.push({ unb, nick, source: 'archive', cookiePath: join(ACCOUNTS_DIR, `${unb}.json`) })
    }
  } catch {
    // 目录不存在 = 还没归档过任何账号
  }
  if (!out.length && existsSync(ACTIVE_COOKIE)) {
    // 兜底账号：unb 显示成 default，真实 unb 由面板「探测」按钮补全
    // （probeAccount 会用 GOOFISH_COOKIES_PATH 跑 auth status 拿到 unb/tracknick）。
    // 列表展示不等子进程——这是刻意的取舍。
    out.push({ unb: 'default', nick: '全局登录态', source: 'active', cookiePath: ACTIVE_COOKIE })
  }
  return out.sort((a, b) => a.unb.localeCompare(b.unb))
}

/* ---------------- 健康度（与 collect.py 共用 accounts-state.json） ---------------- */

function statePath(dataDir) {
  return join(dataDir, 'accounts-state.json')
}

export async function readAccountState(dataDir) {
  try {
    return JSON.parse(await readFile(statePath(dataDir), 'utf8'))
  } catch {
    return {}
  }
}

export async function writeAccountState(dataDir, state) {
  await mkdir(dataDir, { recursive: true })
  await writeFile(statePath(dataDir), JSON.stringify(state, null, 2), 'utf8')
}

/** 本地日期 YYYY-MM-DD：与 collect.py 的 datetime.now() 口径一致，避免本地已跨日（东八区 0–8 点）时仍按 UTC 昨天显示额度用尽 */
export function localDayStr(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** 把原始 state 整理成面板能直接渲染的健康度视图。 */
export function decorateAccounts(accounts, state, { dailyLimit = 50 } = {}) {
  const today = localDayStr()
  const now = Date.now()
  return accounts.map((a) => {
    const st = state[a.unb] || {}
    const sameDay = st.day === today
    const used = sameDay ? Number(st.used || 0) : 0
    const ok = sameDay ? Number(st.ok || 0) : 0
    const fail = sameDay ? Number(st.fail || 0) : 0
    const total = ok + fail
    const rate = total ? Math.round((ok / total) * 100) : 100
    const coolMs = Math.max(0, Number(st.coolUntil || 0) * 1000 - now)
    return {
      ...a,
      used,
      limit: dailyLimit,
      ok,
      fail,
      rate,
      cooling: coolMs > 0,
      coolLeftMin: Math.ceil(coolMs / 60000),
      lastOk: st.lastOk || '',
      lastFail: st.lastFail || '',
      available: coolMs === 0 && used < dailyLimit,
    }
  })
}

/* ---------------- 扫码登录（复用客服插件 worker） ---------------- */

/**
 * 起一次扫码登录。worker 是长进程，二维码和结果都以一行 JSON 流式输出。
 * 返回 { proc, kill }，调用方通过 onEvent 拿到 {event:'qr'|'done'|'error'}。
 */
export function startLoginQr({ timeoutSeconds = 180, onEvent, logger } = {}) {
  const worker = findWorker()
  if (!worker) {
    const msg = '找不到 worker.py（需要 dsh-vyra-xianyu-delivery 插件）。装好客服插件后重试。'
    onEvent?.({ event: 'error', message: msg })
    return { ok: false, error: msg, kill() {} }
  }

  let child
  try {
    child = spawn('uv', [
      'run', '--with', 'goofish-cli', '--with', 'portalocker',
      'python', worker, 'login-qr', JSON.stringify({ timeout: timeoutSeconds }),
    ], {
      cwd: dirname(worker),
      windowsHide: true,
      env: {
        ...process.env,
        NO_COLOR: '1',
        PYTHONIOENCODING: 'utf-8',
        // 不让 goofish-cli 在失败时自己拉起浏览器：登录流程由 worker 显式控制
        GOOFISH_NO_CHROME_BOOTSTRAP: '1',
      },
    })
  } catch (err) {
    const msg = `起不了登录进程：${err?.message || err}`
    onEvent?.({ event: 'error', message: msg })
    return { ok: false, error: msg, kill() {} }
  }

  const rl = createInterface({ input: child.stdout })
  // 退出事件要等 readline 读完 + done 的归档完成后再发：
  // worker 输出 done 后马上退出，如果 exit 先到，面板会把它当成「登录取消/超时」
  // 并断开 SSE，随后的 done 就没人收到了。
  let exitedCode = null
  let rlClosed = false
  let pendingDone = null
  const maybeExit = () => {
    if (exitedCode === null || !rlClosed || pendingDone) return
    onEvent?.({ event: 'exit', code: exitedCode })
  }
  rl.on('close', () => {
    rlClosed = true
    maybeExit()
  })
  rl.on('line', (line) => {
    const text = String(line || '').trim()
    if (!text) return
    try {
      const j = JSON.parse(text)
      // 登录成功：先把新 cookie 归档到 accounts/<unb>.json，再通知面板。
      // 面板收到 done 会立刻刷新账号列表，顺序反过来就会看不到刚加的账号。
      if (j.event === 'done' && j.unb) {
        pendingDone = archiveAccount(String(j.unb), String(j.tracknick || ''))
          .then((result) => {
            if (result && result.ok === false) logger?.(`archive failed: ${result.error}`)
          })
          .catch((err) => {
            logger?.(`archive failed: ${err?.message || err}`)
          })
          .then(() => {
            onEvent?.(j)
            pendingDone = null
            maybeExit()
          })
        return
      }
      onEvent?.(j)
    } catch {
      // 非 JSON 行（uv 的进度输出）忽略
    }
  })

  child.stderr?.on('data', (chunk) => {
    const t = String(chunk).trim()
    if (t) logger?.(`login stderr: ${t.slice(0, 300)}`)
  })

  child.on('error', (err) => onEvent?.({ event: 'error', message: String(err?.message || err) }))
  child.on('close', (code) => {
    exitedCode = code
    maybeExit()
  })

  return {
    ok: true,
    kill() {
      try { child.kill() } catch { /* 已退出 */ }
    },
  }
}

/** 把当前全局 cookies.json 归档成 accounts/<unb>.json。 */
export async function archiveAccount(unb, nick = '') {
  if (!unb) return { ok: false, error: '缺少 unb' }
  if (!existsSync(ACTIVE_COOKIE)) return { ok: false, error: '还没有登录态' }
  await mkdir(ACCOUNTS_DIR, { recursive: true })
  await copyFile(ACTIVE_COOKIE, join(ACCOUNTS_DIR, `${unb}.json`))
  await writeFile(
    join(ACCOUNTS_DIR, `${unb}.meta.json`),
    JSON.stringify({ unb, tracknick: nick, savedAt: Date.now() }, null, 2),
    'utf8',
  )
  return { ok: true, unb }
}

/**
 * 删除一个归档账号。
 * 只允许删归档（accounts/ 下的），不碰全局 cookies.json ——
 * 删全局登录态是「退出登录」，那是另一件事，别混在一起。
 */
export async function removeAccount(unb) {
  if (!unb || unb === 'default') {
    return { ok: false, error: '不能删除全局登录态；要退出登录请用客服插件的退出功能' }
  }
  const { rm } = await import('node:fs/promises')
  await rm(join(ACCOUNTS_DIR, `${unb}.json`), { force: true })
  await rm(join(ACCOUNTS_DIR, `${unb}.meta.json`), { force: true })
  return { ok: true }
}

/** 探测账号登录态是否还有效（用该账号的 cookie 跑一次 auth status）。 */
export function probeAccount(cookiePath, { timeoutMs = 60000 } = {}) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn('uv', ['run', '--with', 'goofish-cli', 'goofish', 'auth', 'status', '--format', 'json'], {
        windowsHide: true,
        env: {
          ...process.env,
          NO_COLOR: '1',
          PYTHONIOENCODING: 'utf-8',
          GOOFISH_COOKIES_PATH: String(cookiePath),
          GOOFISH_NO_CHROME_BOOTSTRAP: '1',
        },
      })
    } catch (err) {
      resolve({ ok: false, error: String(err?.message || err) })
      return
    }
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      try { child.kill() } catch { /* 已退出 */ }
    }, timeoutMs)
    child.stdout?.on('data', (c) => { stdout += String(c) })
    child.stderr?.on('data', (c) => { stderr += String(c) })
    child.on('error', (err) => {
      clearTimeout(timer)
      resolve({ ok: false, error: String(err?.message || err) })
    })
    child.on('close', () => {
      clearTimeout(timer)
      const text = stdout.trim()
      const start = text.indexOf('{')
      if (start < 0) {
        resolve({ ok: false, error: (stderr || '无输出').slice(0, 200) })
        return
      }
      try {
        const j = JSON.parse(text.slice(start))
        resolve({
          ok: true,
          valid: Boolean(j.valid),
          unb: String(j.unb || ''),
          tracknick: String(j.tracknick || ''),
        })
      } catch (err) {
        resolve({ ok: false, error: `解析失败：${err?.message || err}` })
      }
    })
  })
}
