// vendor/worker.py 的薄封装。
//
// worker 借 PyPI 版 goofish-cli 的登录态与 IM 能力，自带 sold-list / confirm
// 两个命令（上游 CLI 还没有）。默认用 `uv run --with goofish-cli`，首次会解析
// 依赖，之后有缓存。
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { rmSync, statSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const execFileP = promisify(execFile)
export const WORKER_PATH = fileURLToPath(new URL('../vendor/worker.py', import.meta.url))
export const defaultPrefix = () => ['run', '--with', 'goofish-cli', 'python', WORKER_PATH]

const DEFAULT_WORKER = WORKER_PATH
const CLI_HOME = join(homedir(), '.goofish-cli')
const COOKIE_DIR = () => join(homedir(), '.goofish-cli')
/** 刷新冷却状态：与 worker.py 的 REFRESH_STATE_COOLDOWN_SECS 共用同一份文件。 */
export const REFRESH_STATE_PATH = join(CLI_HOME, 'refresh-state.json')
/** 冷却时长必须和 worker.py 的 REFRESH_STATE_COOLDOWN_SECS 一致，否则两边各说各话。 */
export const REFRESH_COOLDOWN_MS = 900 * 1000

/** 没登录时没有任何可刷新的东西：此时尝试刷新只会弹出浏览器要扫码。 */
function hasCookies() {
  // 路径要和 goofish-cli 的 resolve_cookie_path 保持一致。
  // 以前写死 ~/.goofish-cli/cookies.json，GOOFISH_COOKIES_PATH 指向别处时会误判。
  const candidates = [
    process.env.GOOFISH_COOKIES_PATH,
    join(COOKIE_DIR(), 'cookies.json'),
  ].filter(Boolean)
  for (const file of candidates) {
    try {
      if (statSync(String(file)).size > 2) return true
    } catch {
      // 换下一个候选
    }
  }
  return false
}

/**
 * 读 worker.py 写在磁盘上的刷新冷却。
 *
 * 以前冷却只存在于本进程内存里：插件一重启就归零，于是重启后第一轮轮询
 * 立刻又拉一次浏览器；而 worker 那边的 15 分钟文件冷却还在，两边判断不一致，
 * 表现为「面板说能刷、实际一直报冷却中」。
 *
 * 而且必须看**全部**冷却文件：worker 已按账号拆成 refresh-state.<unb>.json，
 * 只读全局那份会让两边再次各说各话（扫码登录后第一次续期必踩）。
 */
function refreshStateFiles() {
  try {
    return readdirSync(CLI_HOME)
      .filter((name) => /^refresh-state(\..+)?\.json$/.test(name))
      .map((name) => join(CLI_HOME, name))
  } catch {
    return [REFRESH_STATE_PATH]
  }
}

function refreshCooldownLeft() {
  let left = 0
  for (const file of refreshStateFiles()) {
    try {
      const state = JSON.parse(readFileSync(file, 'utf8'))
      const failedAt = Number(state?.failedAt || 0) * 1000
      if (failedAt) left = Math.max(left, failedAt + REFRESH_COOLDOWN_MS - Date.now())
    } catch {
      // 读不到 / 格式坏：当作没有冷却
    }
  }
  return Math.max(0, left)
}

export function createCli({
  command = 'uv',
  prefix = ['run', '--with', 'goofish-cli', '--with', 'portalocker', 'python', DEFAULT_WORKER],
  cwd,
  timeout = 120000,
} = {}) {
  // 自动刷新失败后进入冷却，避免每轮轮询都重新拉起浏览器。
  // 以磁盘上的 refresh-state.json 为准（worker 也会写同一份），内存值只是
  // 「本轮刚失败」的加速判断。
  let refreshBlockedUntil = 0
  // 上一次刷新的结论，面板/排障要看「为什么没续上」。
  let lastRefresh = { at: 0, ok: false, reason: '' }
  // 扫码登录进行中：这期间绝不能再自动刷新。
  // 刷新会用「旧 cookie」重开浏览器并把 cookie 写回文件——正好把刚扫到的新登录
  // 覆盖回旧态（2026-12-03 现场：扫完码还显示登录已过期）。
  let refreshSuspended = false

  const cooldownLeft = () => Math.max(
    Math.max(0, refreshBlockedUntil - Date.now()),
    refreshCooldownLeft(),
  )

  /**
   * 在已经确认登录态失效之后做一次原地续期：
   * 先清掉 goofish-cli 的 IM token 缓存（它会挡在 mtop 前面先报错），
   * 再走 worker 的无头刷新。
   *
   * 返回 'refreshed' | 'superseded' | 'skipped'，失败直接抛错由调用方决定。
   */
  async function renew(reason) {
    if (!hasCookies()) throw Object.assign(new Error(`未登录，无法续期（${reason}）`), { renewSkipped: true })
    if (refreshSuspended) throw Object.assign(new Error(`扫码登录进行中，跳过续期（${reason}）`), { renewSkipped: true })
    const left = cooldownLeft()
    if (left > 0) {
      throw Object.assign(new Error(`续期冷却中（还剩 ${Math.ceil(left / 60000)} 分钟）：${reason}`), { renewSkipped: true })
    }
    try {
      await run('refresh', { headful: false }, true)
      lastRefresh = { at: Date.now(), ok: true, reason }
      refreshBlockedUntil = 0
      return 'refreshed'
    } catch (refreshErr) {
      const text = String(refreshErr?.message || refreshErr)
      // 「刷新期间有人扫码登录了」不是失败：盘上那份已经比我们手里新。
      // 不记冷却，直接用新 cookie 重试原命令。
      const superseded = /已被新的扫码替换|登录态已被替换|已被新的扫码/.test(text)
      lastRefresh = { at: Date.now(), ok: superseded, reason: text.slice(0, 300) }
      if (superseded) return 'superseded'
      // 失败：冷却（内存 + worker 侧的文件冷却自己会写）。
      refreshBlockedUntil = Date.now() + REFRESH_COOLDOWN_MS
      throw refreshErr
    }
  }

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
          // goofish-cli 把 channel="chrome" 写死在 browser.py 里，没有环境变量开关。
          // 本机没装 Chrome → 扫码和续期都起不来 → _m_h5_tk 一到期登录态就永久失效。
          // worker.py 启动时会把这个值套进 launch_persistent_context。
          // 要换浏览器就改这里（msedge / chrome）。
          GOOFISH_BROWSER_CHANNEL: process.env.GOOFISH_BROWSER_CHANNEL || 'msedge',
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
      // 登录态失效分两层，两层都先原地续一次，续不上才把错误抛给用户：
      //   token 层（_m_h5_tk 十分钟一换）→ FAIL_SYS_TOKEN_EXOIRED
      //   session 层（cookie2 被平台作废）→ FAIL_SYS_SESSION_EXPIRED
      //
      // 注意 `AuthRequiredError` 原样出现在底层异常里：goofish-cli 的 IM token
      // 缓存（im_token.json，默认 30 分钟）过期时不打 mtop，直接抛
      // `accessToken 获取失败`，这条以前完全没被识别，表现就是「明明好好的却报错、
      // 只能人工重扫码」。现在归到 token 层，续期一次即可。
      const tokenLevel = /FAIL_SYS_TOKEN_EXOIRED|FAIL_SYS_TOKEN_EMPTY|令牌过期|FAIL_SYS_ILLEGAL_ACCESS|accessToken 获取失败/i.test(msg)
      const sessionLevel = /FAIL_SYS_SESSION_EXPIRED|AuthRequired|请先登录|未登录/i.test(msg)
      if (!retried && (tokenLevel || sessionLevel)) {
        // 刷新和扫码登录抢同一个 cookies.json：扫码进行中/没 cookie/冷却中都不试。
        if (!hasCookies() || refreshSuspended || cooldownLeft() > 0) throw err
        await renew(tokenLevel ? 'token' : 'session')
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
    recoverExpired: () => renew('session'),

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
    /**
     * 静默保活：只打一次 loginuser.get，让 `_m_h5_tk` 轮换落盘。
     *
     * 这才是「保活」该做的事。以前保活 tick 调的是 renewSession()，那条路会
     * 启动 Playwright（每次一个临时 profile、一次首页 + /bought 访问），
     * 一天约 180 次；而 worker 里真正轻量的 keepalive 命令从来没被包出来。
     *
     * 令牌层过期时这里重试一次：第一次失败顺手把轮换后的 _m_h5_tk 落了盘，
     * 第二次就能成。session 层失效（cookie2 被作废）这里救不了，如实返回。
     */
    async keepalive() {
      const first = await run('keepalive', {})
      if (first?.ok || first?.skipped !== 'token') return first
      return run('keepalive', {})
    },
    /** 上一次续期的结论：{ at, ok, reason }。面板排障要看。 */
    lastRefreshState: () => ({ ...lastRefresh, cooldownMs: cooldownLeft() }),
    publishItem: ({ title, desc, images, price, originalPrice, delivery, postPrice, locationJson, specs, skuRows }) =>
      run('publish', {
        title, desc, images, price,
        originalPrice, delivery, postPrice, locationJson,
        specs, skuRows,
      }),

    // ---- 商品写操作 ----
    // itemUpdate 只改传入的字段，不做快照合并（那是 lib/draft.js 的事）；
    // worker 侧会先查 editDetail，已下架商品直接拒绝——编辑会把它静默重新上架。
    itemEditDetail: (itemId) => run('item-edit-detail', { itemId: String(itemId || '') }),
    // 账号模式：fishshop（鱼小铺）/ personal（个人卖家）。决定写操作走哪条链路。
    accountMode: () => run('account-mode', {}),
    itemUpdate: (itemId, patch = {}) => run('item-update', { itemId: String(itemId || ''), patch }),
    // 多规格商品的价格只认 itemSkuList，普通 itemUpdate 对它是无效的（worker 会拦下来）。
    itemSkuDetail: (itemId) => run('item-sku-detail', { itemId: String(itemId || '') }),
    itemSkuUpdate: (itemId, updates) => run('item-sku-update', { itemId: String(itemId || ''), updates }),
    // 这个商品能不能在网页端改（线索宝贝/服务类目会被平台拒绝）
    itemStatus: (itemId) => run('item-status', { itemId: String(itemId || '') }),
    // 下架 = 平台 batch.offline，商品还在、能重新上架；delete 才是真的删掉。
    itemOffline: (itemId) => run('item-offline', { itemId: String(itemId || '') }),
    itemDelete: (itemId) => run('item-delete', { itemId: String(itemId || '') }),
    itemPolish: (itemId) => run('item-polish', { itemId: String(itemId || '') }),
    mediaUpload: (path) => run('media-upload', { path: String(path || '') }),
    categoryRecommend: (title, imagesJson = '[]') => run('category-recommend', { title, imagesJson }),

    /**
     * 扫码登录期间把自动刷新彻底关掉。
     * 刷新要开 Playwright、用旧 cookie 换 session 再写回 cookies.json；
     * 它和扫码登录抢同一个文件，谁后写谁生效——旧会话后写就是「扫了也白扫」。
     */
    setLoginInFlight(active) {
      refreshSuspended = Boolean(active)
      if (!active) return
      // 刷新失败留下的冷却文件也顺带清掉，否则登录后第一次续期会被判成冷却中。
      // 必须连**按账号**的那些一起清：worker 侧读的是 refresh-state.<unb>.json，
      // 只删全局那份的话，刚扫码完照样回「冷却中」（2026-12-03 的老现场）。
      for (const file of refreshStateFiles()) {
        try {
          rmSync(file, { force: true })
        } catch {
          // 清不掉不影响登录
        }
      }
      refreshBlockedUntil = 0
    },
    /** 面板/测试用：现在是否处于「禁止自动刷新」状态。 */
    isRefreshSuspended: () => refreshSuspended,
  }
}
