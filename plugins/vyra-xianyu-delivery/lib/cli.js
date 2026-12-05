// vendor/worker.py 的薄封装。
//
// worker 借 PyPI 版 goofish-cli 的登录态与 IM 能力，自带 sold-list / confirm
// 两个命令（上游 CLI 还没有）。默认用 `uv run --with goofish-cli`，首次会解析
// 依赖，之后有缓存。
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const execFileP = promisify(execFile)
export const WORKER_PATH = fileURLToPath(new URL('../vendor/worker.py', import.meta.url))
export const defaultPrefix = () => ['run', '--with', 'goofish-cli', 'python', WORKER_PATH]

const DEFAULT_WORKER = WORKER_PATH
const COOKIE_PATH = join(homedir(), '.goofish-cli', 'cookies.json')
const REFRESH_COOLDOWN_MS = 10 * 60 * 1000

/** 没登录时没有任何可刷新的东西：此时尝试刷新只会弹出浏览器要扫码。 */
function hasCookies() {
  try {
    return statSync(COOKIE_PATH).size > 2
  } catch {
    return false
  }
}

export function createCli({
  command = 'uv',
  prefix = ['run', '--with', 'goofish-cli', '--with', 'portalocker', 'python', DEFAULT_WORKER],
  cwd,
  timeout = 120000,
} = {}) {
  // 自动刷新失败后进入冷却，避免每轮轮询都重新拉起浏览器。
  let refreshBlockedUntil = 0
  // 扫码登录进行中：这期间绝不能再自动刷新。
  // 刷新会用「旧 cookie」重开浏览器并把 cookie 写回文件——正好把刚扫到的新登录
  // 覆盖回旧态（2026-12-03 现场：扫完码还显示登录已过期）。
  let refreshSuspended = false

  async function run(op, args, retried = false) {
    const argv = [...prefix, op, JSON.stringify(args ?? {})]
    try {
      const { stdout } = await execFileP(command, argv, {
        cwd,
        timeout,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true,
        env: {
          ...process.env,
          NO_COLOR: '1',
          PYTHONIOENCODING: 'utf-8',
          // 退出登录会删掉 cookies.json；若不禁用，Session.load() 会从本机浏览器
          // 自动导入登录态，退出等于没退出。扫码登录走独立的 login-qr，不受影响。
          GOOFISH_NO_CHROME_BOOTSTRAP: '1',
        },
      })
      const text = String(stdout).trim()
      if (!text) throw new Error(`worker 无输出：${op}`)
      // worker 只打印一行 JSON；前面的日志（如果有）会走 stderr。
      const line = text.split(/\r?\n/).filter(Boolean).pop()
      const json = JSON.parse(line)
      if (!json.ok) throw new Error(json.error || `worker ${op} failed`)
      return json.data
    } catch (err) {
      const msg = String(err?.message || err)
      // _m_h5_tk 只有约十分钟有效期；过期时先免密刷新一次再重试原命令。
      // 但没登录 / 刚刷新失败过 / 正在扫码登录时都不再尝试：否则会弹浏览器，
      // 甚至把刚扫码拿到的登录态写回成旧的。
      if (!retried && /FAIL_SYS_TOKEN_EXOIRED|FAIL_SYS_TOKEN_EMPTY|FAIL_SYS_SESSION_EXPIRED|令牌过期/i.test(msg)) {
        if (!hasCookies()) throw err
        if (refreshSuspended) throw err
        if (Date.now() < refreshBlockedUntil) throw err
        let refreshed = false
        let superseded = false
        try {
          await run('refresh', { headful: false }, true)
          refreshed = true
        } catch (refreshErr) {
          // 「刷新期间有人扫码登录了」不是失败：盘上那份已经比我们手里新。
          // 不记冷却，直接用新 cookie 重试原命令。
          superseded = /已被新的扫码替换|登录态已被替换/.test(String(refreshErr?.message || refreshErr))
          if (!superseded) {
            // 刷新失败：冷却十分钟，期间直接用原始错误返回。
            refreshBlockedUntil = Date.now() + REFRESH_COOLDOWN_MS
          }
        }
        if (superseded) return run(op, args, true)
        if (!refreshed) throw err
        return run(op, args, true)
      }
      // uv 在 Windows 上偶发 "Failed to update Windows PE resources"（杀毒/权限），
      // 稍等重试一次通常就好。
      if (!retried && /Failed to update Windows PE resources/i.test(msg)) {
        await new Promise((resolve) => setTimeout(resolve, 800))
        return run(op, args, true)
      }
      throw err
    }
  }

  return {
    soldList: (pageNumber = 1, queryCode = 'NOT_SHIP') =>
      run('sold-list', { pageNumber, queryCode }),

    confirm: (orderId, tradeText = '') =>
      run('confirm', { orderId, tradeText }),

    send: ({ cid = '0', toid, itemId = '', text }) =>
      run('send', { cid, toid, itemId, text }),

    status: () => run('status', {}),

    history: (cid, limit = 10) => run('history', { cid, limit }),
    items: (limit = 50) => run('items', { limit }),
    chats: (fetchNum = 200) => run('chats', { fetchNum }),
    userInfo: (cid, owner = false) => run('user-info', { cid, owner }),
    // 订单/商品详情：自动发货链路要读订单信息判断该发什么，缺了会直接抛
    // 「cli.orderDetail is not a function」（现场 2026-12-02）。
    orderDetail: (orderId) => run('order-detail', { orderId }),
    itemDetail: (itemId) => run('item-detail', { itemId }),
    // 登录态续期：有 headful 选项，失败时由调用方决定是否回退。
    refresh: (headful = false) => run('refresh', { headful }),
    publishItem: ({ title, desc, images, price, originalPrice, delivery, postPrice, locationJson }) =>
      run('publish', {
        title, desc, images, price,
        originalPrice, delivery, postPrice, locationJson,
      }),

    /**
     * 扫码登录期间把自动刷新彻底关掉。
     * 刷新要开 Playwright、用旧 cookie 换 session 再写回 cookies.json；
     * 它和扫码登录抢同一个文件，谁后写谁生效——旧会话后写就是「扫了也白扫」。
     */
    setLoginInFlight(active) {
      refreshSuspended = Boolean(active)
      if (!active) return
      // 刷新失败留下的冷却文件也顺带清掉，否则登录后第一次续期会被判成冷却中。
      try {
        rmSync(join(homedir(), '.goofish-cli', 'refresh-state.json'), { force: true })
      } catch {
        // 清不掉不影响登录
      }
    },
    /** 面板/测试用：现在是否处于「禁止自动刷新」状态。 */
    isRefreshSuspended: () => refreshSuspended,
  }
}
