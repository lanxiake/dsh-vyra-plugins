// 闲鱼登录态 + 多账号（与闲鱼客服插件共用 ~/.goofish-cli/cookies.json 与 accounts/）。
// 扫码直接复用 vyra-xianyu-delivery/vendor/worker.py 的 login-qr 流式事件。
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { copyFile, mkdir, readdir, readFile, rm, writeFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { WORKER_ARGV_PREFIX } from './worker.js'

const emptyAuth = () => ({
  loading: false, valid: false, state: 'never', unb: '', tracknick: '',
  checkedAt: 0, error: '',
})

export function createXianyuSession({ cfg = {}, cli, log = () => {}, onAuthChanged = null } = {}) {
  const cliHome = cfg.cliHome || join(homedir(), '.goofish-cli')
  const accountsDir = join(cliHome, 'accounts')
  const activeCookie = join(cliHome, 'cookies.json')
  let authCache = emptyAuth()
  let loginProc = null
  let loginState = { state: 'idle' }

  async function listAccounts() {
    let entries = []
    try { entries = await readdir(accountsDir, { withFileTypes: true }) } catch { return [] }
    const out = []
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json') || entry.name.endsWith('.meta.json')) continue
      const unb = entry.name.replace(/\.json$/i, '')
      let tracknick = ''
      try {
        const meta = JSON.parse(await readFile(join(accountsDir, `${unb}.meta.json`), 'utf8'))
        tracknick = String(meta.tracknick || '')
      } catch { /* 没有 meta 只显示 unb */ }
      out.push({ unb, tracknick })
    }
    return out.sort((a, b) => a.unb.localeCompare(b.unb))
  }

  async function archiveCurrent(unb, tracknick, { onlyIfMissing = false } = {}) {
    if (!unb) return false
    await mkdir(accountsDir, { recursive: true })
    const target = join(accountsDir, `${unb}.json`)
    if (onlyIfMissing) {
      try { await stat(target); return false } catch { /* 不存在才归档 */ }
    }
    try {
      await copyFile(activeCookie, target)
      await writeFile(
        join(accountsDir, `${unb}.meta.json`),
        JSON.stringify({ unb, tracknick: tracknick || '', savedAt: Date.now() }, null, 2),
        'utf8',
      )
      return true
    } catch (err) {
      log(`归档闲鱼账号失败：${err?.message || err}`)
      return false
    }
  }

  async function ensureArchived(auth) {
    if (!auth?.valid || !auth?.unb) return
    await archiveCurrent(auth.unb, auth.tracknick, { onlyIfMissing: true })
  }

  async function authSnapshot({ force = false } = {}) {
    if (!force && !authCache.loading && authCache.checkedAt && Date.now() - authCache.checkedAt < 30000) return authCache
    authCache = { ...authCache, loading: true }
    try {
      let s = await cli.status()
      // token 层过期可原地续，再读一次；仍不行归 unknown，避免误报「登录已过期」。
      if (s?.token_expired && String(s?.state || '') !== 'ok') {
        try { const again = await cli.status(); if (again?.valid) s = again } catch { /* 按第一次结论 */ }
      }
      const state = String(s?.state || (s?.valid ? 'ok' : 'never'))
      authCache = {
        loading: false,
        valid: state === 'ok',
        state,
        unb: String(s?.unb || ''),
        tracknick: String(s?.tracknick || ''),
        checkedAt: Date.now(),
        error: state === 'expired'
          ? '登录已过期，请重新扫码登录'
          : (state === 'never'
            ? '未登录闲鱼账号'
            : (state === 'unknown' ? String(s?.reason || '登录态无法确认').slice(0, 200) : '')),
      }
      await ensureArchived(authCache)
    } catch (err) {
      authCache = {
        loading: false, valid: false, state: 'unknown', unb: '', tracknick: '',
        checkedAt: Date.now(), error: String(err?.message || err),
      }
    }
    if (typeof onAuthChanged === 'function') {
      try { onAuthChanged(authCache) } catch (err) { log(`auth callback failed: ${err?.message || err}`) }
    }
    return authCache
  }

  async function switchAccount(unb) {
    const target = String(unb || '').trim()
    if (!target) throw new Error('缺少账号 unb')
    let exists = false
    try { await stat(join(accountsDir, `${target}.json`)); exists = true } catch { exists = false }
    if (!exists) throw new Error(`账号 ${target} 的登录文件不存在，请重新扫码登录`)
    await copyFile(join(accountsDir, `${target}.json`), activeCookie)
    await rm(join(cliHome, 'im_token.json'), { force: true })
    const auth = await authSnapshot({ force: true })
    log(`已切换闲鱼账号：${auth.tracknick || auth.unb || target}`)
    return { ok: true, unb: auth.unb || target, auth }
  }

  function startLogin(timeoutSeconds = 180) {
    if (loginProc) return loginState
    loginState = { state: 'starting' }
    let child
    try {
      child = spawn(cfg.workerCommand || 'uv', [...WORKER_ARGV_PREFIX, 'login-qr', JSON.stringify({ timeout: timeoutSeconds })], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          NO_COLOR: '1',
          PYTHONIOENCODING: 'utf-8',
          GOOFISH_NO_CHROME_BOOTSTRAP: '1',
        },
      })
    } catch (err) {
      loginState = { state: 'error', message: String(err?.message || err) }
      return loginState
    }
    loginProc = child
    let stderr = ''
    createInterface({ input: child.stdout }).on('line', (line) => {
      try {
        const msg = JSON.parse(line)
        if (msg.event === 'qr') loginState = { state: 'waiting', qr: msg.image }
        else if (msg.event === 'done') {
          loginState = {
            state: 'done',
            unb: msg.unb,
            verified: msg.verified !== false,
            warning: msg.verified === false
              ? `扫码成功，但登录态还没生效：${String(msg.reason || '平台未下发有效 session').slice(0, 120)}`
              : '',
          }
          void (async () => {
            const auth = await authSnapshot({ force: true })
            await archiveCurrent(msg.unb, auth.tracknick || msg.tracknick)
          })()
        } else if (msg.event === 'error') {
          loginState = { state: 'error', message: msg.message }
        }
      } catch { /* uv 提示行忽略 */ }
    })
    child.stderr.on('data', (chunk) => { stderr = (stderr + String(chunk)).slice(-2000) })
    child.on('error', (err) => {
      loginState = { state: 'error', message: String(err?.message || err) }
      loginProc = null
    })
    child.on('exit', () => {
      if (!['done', 'error'].includes(loginState.state)) {
        loginState = { state: 'error', message: stderr.trim() || '登录进程意外退出' }
      }
      loginProc = null
    })
    return loginState
  }

  function cancelLogin() {
    if (loginProc) {
      try { loginProc.kill() } catch { /* 忽略 */ }
      loginProc = null
    }
    loginState = { state: 'idle' }
    return loginState
  }

  function dispose() { cancelLogin() }

  return {
    authSnapshot,
    listAccounts,
    switchAccount,
    archiveCurrent,
    startLogin,
    loginStatus: () => loginState,
    cancelLogin,
    dispose,
  }
}