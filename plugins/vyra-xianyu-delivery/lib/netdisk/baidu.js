// 百度网盘：通过官方 bdpan CLI 实现，接口与 quark.js 保持一致。
//
// 与夸克的关键差异：
//   - 命令是 bdpan.exe，路径由官方安装器决定（默认 %LOCALAPPDATA%\bdpan\bdpan.exe）
//   - 没有「按 fid 分享」，share 直接接收**网盘路径**
//   - share 是付费接口：未在开放平台购买服务时会直接报错，这里要如实透出
//   - 认证状态用 `bdpan whoami` 判断
//
// 任何一步失败都抛带 code 的错误，由 dispatch 映射成 blocked + 待人工，
// 绝不返回半截文案。
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { normalizeRelPath, joinRelPath } from './paths.js'

const DEFAULT_CANDIDATES = () => [
  join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'bdpan', 'bdpan.exe'),
  join(process.env.LOCALAPPDATA || '', 'bdpan', 'bdpan.exe'),
  'bdpan',
]

function netdiskError(code, message) {
  const err = new Error(message ? `${code}:${message}` : code)
  err.code = code
  return err
}

function findBdpan(explicit) {
  const candidates = explicit ? [explicit, ...DEFAULT_CANDIDATES()] : DEFAULT_CANDIDATES()
  for (const c of candidates) {
    if (!c) continue
    if (c === 'bdpan') return c // 交给 PATH
    if (existsSync(c)) return c
  }
  return null
}

export function createBaidu({ command, timeoutMs = 120000 } = {}) {
  const exe = findBdpan(command)
  const run = (args, { timeout = timeoutMs } = {}) => new Promise((resolve, reject) => {
    if (!exe) return reject(netdiskError('cli_not_installed', '找不到 bdpan'))
    let child
    try {
      child = spawn(exe, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, NO_COLOR: '1', PYTHONIOENCODING: 'utf-8' },
      })
    } catch (err) {
      return reject(netdiskError('spawn_failed', err?.message || String(err)))
    }
    let out = ''
    let errOut = ''
    const timer = setTimeout(() => {
      try { child.kill() } catch { /* ignore */ }
      reject(netdiskError('timeout', `bdpan ${args[0]} 超时`))
    }, timeout)
    child.stdout.on('data', (d) => { out += d.toString('utf8') })
    child.stderr.on('data', (d) => { errOut += d.toString('utf8') })
    child.on('error', (err) => {
      clearTimeout(timer)
      reject(netdiskError('spawn_failed', err?.message || String(err)))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, stdout: out, stderr: errOut })
    })
  })

  /** 尽量从输出里抠出 JSON；抠不到就返回 null。 */
  const parseJson = (text) => {
    const s = String(text || '')
    const start = s.indexOf('{')
    const arr = s.indexOf('[')
    const from = start >= 0 && (arr < 0 || start < arr) ? start : arr
    if (from < 0) return null
    for (let end = s.length; end > from; end -= 1) {
      try { return JSON.parse(s.slice(from, end)) } catch { /* 继续缩 */ }
    }
    return null
  }

  return {
    id: 'baidu',
    label: '百度网盘',

    async probe() {
      if (!exe) return { ok: false, error: 'cli_not_installed', hint: '请先安装 bdpan' }
      try {
        const r = await run(['whoami', '--json'], { timeout: 20000 })
        const parsed = parseJson(r.stdout)
        // 工具装好就算 ok；是否已授权交给 authState 判断。
        if (parsed && typeof parsed.authenticated === 'boolean') {
          return { ok: true, authenticated: parsed.authenticated }
        }
        const text = `${r.stdout}${r.stderr}`
        return { ok: r.code === 0, error: r.code === 0 ? '' : String(text).slice(0, 200) }
      } catch (err) {
        return { ok: false, error: String(err?.message || err) }
      }
    },

    async authState() {
      if (!exe) return { state: 'unauthorized', hint: 'cli_not_installed' }
      try {
        const r = await run(['whoami', '--json'], { timeout: 20000 })
        // whoami 未登录时**退出码仍是 0**，只能看 JSON 里的 authenticated 字段，
        // 不能靠 exit code 或中文提示判断（否则会把未登录当成已登录）。
        const parsed = parseJson(r.stdout)
        if (parsed && parsed.authenticated === true) {
          return {
            // 状态词与夸克保持一致用 'authorized'：面板只认这一套，
            // 两家各说各话就会出现「授权成功却显示未授权」。
            state: 'authorized',
            account: String(parsed.username || parsed.name || ''),
            vip: parsed.vip_type ?? null,
            expiresAt: parsed.expires_at || '',
          }
        }
        if (parsed && parsed.authenticated === false) {
          return { state: 'unauthorized', hint: 'need_login' }
        }
        // 解析不到 JSON 时退回文本判断，宁可报未登录也不要误报已授权。
        const text = `${r.stdout}${r.stderr}`
        if (/未登录|not\s*login/i.test(text)) return { state: 'unauthorized', hint: 'need_login' }
        return { state: 'unknown', hint: String(text).slice(0, 200) }
      } catch (err) {
        return { state: 'unknown', hint: String(err?.message || err) }
      }
    },

    /**
     * 登录：bdpan 自己弹授权页。
     *
     * bdpan 要求在授权前「明确确认安全须知」，否则回
     * code=2 / status=confirmation_required。这个确认必须由用户本人做出，
     * 所以只有面板上真的勾选了安全须知（authConfirmed=true）才加
     * --auth-confirmed；没勾就原样把须知报给面板去展示，绝不代替用户同意。
     */
    async login({ authConfirmed = false } = {}) {
      if (!exe) throw netdiskError('cli_not_installed', '找不到 bdpan')
      const args = ['login', '--json']
      if (authConfirmed) args.push('--auth-confirmed')
      const r = await run(args, { timeout: 180000 })
      const raw = `${r.stdout}${r.stderr}`.trim()
      const parsed = parseJson(raw)

      // 已确认后再调：bdpan 不回 0，而是给出授权链接让用户去浏览器点。
      // 这不是失败，要把 auth_url 和 status 一起交给面板展示。
      const status = String(parsed?.data?.status || '')
      if (status === 'authorization_required') {
        const authUrl = String(parsed?.data?.auth_url || '')
        return {
          ok: false,
          pending: true,
          status,
          authUrl,
          message: String(parsed?.data?.message || '请打开授权链接完成登录'),
        }
      }

      if (r.code !== 0) {
        // 需要先确认安全须知：把原文和标记一起带出去，面板据此展示勾选框。
        if (/confirmation_required/.test(raw)) {
          const hint = parsed?.data?.message
            || raw.match(/"message"\s*:\s*"([\s\S]*?)"\s*,?\s*"error"/)?.[1]
            || raw
          const err = netdiskError('confirmation_required', String(hint))
          err.confirmationRequired = true
          throw err
        }
        throw netdiskError('login_failed', raw.slice(0, 300))
      }
      return { ok: true, output: String(r.stdout || '').slice(0, 500) }
    },

    async list(dirPath = '/') {
      // 授权范围只有 /apps/bdpan，绝对路径一律按相对它来解析。
      const clean = String(dirPath || '/')
        .replace(/^\/?apps\/bdpan\/?/i, '')
        .replace(/^\/+/, '')
      const target = clean || '/'
      const r = await run(['ls', target, '--json'], { timeout: 30000 })
      if (r.code !== 0) {
        const rawAll = `${r.stderr || ''}${r.stdout || ''}`
        if (/超出授权目录范围/.test(rawAll)) {
          throw netdiskError('out_of_scope', `百度网盘只授权了 /apps/bdpan 目录：${target}`)
        }
        throw netdiskError('list_failed', String(r.stderr || r.stdout || '').slice(0, 200))
      }
      const parsed = parseJson(r.stdout)
      const items = Array.isArray(parsed) ? parsed : (parsed?.list || parsed?.items || [])
      return items.map((it) => ({
        name: String(it.name || it.server_filename || ''),
        path: String(it.path || it.server_path || ''),
        size: Number(it.size || 0),
        isDir: Boolean(it.isdir ?? it.isDir ?? false),
      }))
    },

    /** 面板「虚拟商品列表」用：按相对路径列一层目录，返回统一结构。 */
    async browsePath(path = '') {
      const clean = normalizeRelPath(path)
      const rows = await this.list(clean)
      return {
        path: clean,
        entries: rows.map((row) => ({
          name: row.name,
          fid: row.path || '',
          isDir: row.isDir,
          size: row.size,
          path: joinRelPath(clean, row.name),
        })),
      }
    },

    /**
     * 百度拿不到 fid，share 直接吃路径。
     *
     * 两件事必须做对：
     *   1. bdpan 授权只覆盖 /apps/bdpan 这一个目录（cp 的用法说明里写得很清楚：
     *      「路径相对于网盘根目录 /apps/bdpan」）。超出范围的路径会被拒成
     *      「路径超出授权目录范围」。
     *   2. 用户从面板填的往往是相对路径（跟夸克一样写成 开源项目资源/xxx），
     *      这里统一去掉前导斜杠，让 md 内相对 /apps/bdpan 解析。
     */
    async resolve(path) {
      const raw = String(path || '').trim().replace(/\\/g, '/')
      if (!raw) throw netdiskError('path_required')
      // 已经带 /apps/bdpan 前缀的，去掉前缀按相对路径交给 CLI。
      const clean = raw
        .replace(/^\/?apps\/bdpan\/?/i, '')
        .replace(/^\/+/, '')
      if (!clean) throw netdiskError('path_required')
      return { fid: clean, path: clean }
    },

    /**
     * 创建分享链接。官方文档（reference/bdpan-commands.md）里 share 是常规功能，
     * 不在收费范围内；这里失败就按原始报错透出，不臆测原因。
     */
    async share({ fid, path, title = '', expireDays = 7 }) {
      const target = String(path || fid || '')
      if (!target) throw netdiskError('path_required')
      const days = Number(expireDays) >= 0 ? Number(expireDays) : 7
      const r = await run(['share', target, '-d', String(days), '--json'], { timeout: 60000 })
      const text = `${r.stdout}`
      const parsed = parseJson(text)
      const url = parsed?.link || parsed?.url || parsed?.share_url
        || (text.match(/https?:\/\/pan\.baidu\.com\/s\/[A-Za-z0-9_-]+[^\s"']*/) || [])[0]
      if (r.code !== 0 || !url) {
        // bdpan 出错时会把 Usage 帮助整段打到 stderr，直接透出等于给用户看噪音。
        // 先抠出真正的错误行，再翻译成人能看懂的话。
        const rawAll = `${r.stderr || ''}${r.stdout || ''}`
        const errLine = (rawAll.match(/Error:\s*([^\n\r]+)/)?.[1] || rawAll.split(/\r?\n/)[0] || '').trim()
        if (/路径超出授权目录范围|超出授权/.test(rawAll)) {
          throw netdiskError('out_of_scope',
            `百度网盘只授权了 /apps/bdpan 目录，${target} 不在其中。`
            + '请把文件放到 /apps/bdpan 下（或直接用 bdpan upload 上传）。')
        }
        if (/目录不存在|文件不存在|errno=-9/.test(rawAll)) {
          throw netdiskError('path_not_found', `百度网盘里没有这个路径：${target}`)
        }
        if (/confirmation_required/i.test(rawAll)) {
          throw netdiskError('confirmation_required', '需要先完成百度网盘授权')
        }
        throw netdiskError('share_failed', errLine.slice(0, 200) || '未拿到分享链接')
      }
      const pwd = parsed?.pwd || parsed?.passcode || (url.match(/[?&]pwd=([A-Za-z0-9]+)/) || [])[1] || ''
      return { share_url: url, passcode: pwd, url_type: 2 }
    },

    async verify({ shareUrl }) {
      // 百度不做主动抓取校验（会被风控），只做格式检查。
      const ok = /^https?:\/\/pan\.baidu\.com\/s\//.test(String(shareUrl || ''))
      return ok ? { ok: true, status: 200 } : { ok: false, status: 0, error: 'invalid_url' }
    },

    info() {
      return { root: exe || '', cwd: exe || '', credentials: [], searched: DEFAULT_CANDIDATES() }
    },
  }
}
