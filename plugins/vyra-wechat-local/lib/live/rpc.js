// `POST /api/wechat-live/rpc` 的分发与响应落地。
//
// 页面只调这一个入口：请求体 `{ op, args }`，响应 `{ ok: true, data }`。
// op 表一开始就是可扩展的 `handlers` 对象——后续任务往里面加 `ui.get`、`chat.*`
// 之类的条目，不再改这个文件的分发骨架。
//
// **只有一种 handler 形状**：`async (args, ctx) => data`。返回值就是 `data`，
// 由本文件包成 `{ ok: true, data }`。**失败必须 `throw`；handler 自己返回信封是 bug——
// 那会被当成 data 再包一层**（`{ok:true,data:{ok:true,data:…}}`），页面就得两处找 `ok`。
//
// 错误契约（设计文档 §8）：侧车返回的错误信封原样透传，绝不吞成空结果。
// 失败一律**抛出**，由 `lib/live/envelope.js` 还原成顶层信封 `{ ok:false, error_code, detail,
// suggestion, stage }`：`sidecar.js` 把侧车信封塞进了 `SidecarError.message`，还原后
// `error_code` / `suggestion` / `stage` 都还在。其余异常兜底成 `{ ok: false, error_code, detail }`，
// `error_code` 取 `err.code`。
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { normalizeConversation, readConversations, readMemory, writeConversations, writeMemory } from './ai-agent-store.js'
import { createAnalytics } from './analytics-data.js'
import { backupCatalog, backupDirFor, backupTask, inspectBackup } from './backup.js'
import { createCache } from './cache.js'
import { createData } from './data.js'
import { envelopeFromError, isErrorEnvelope } from './envelope.js'
import { createExport, EXPORT_FORMATS, FORMAT_CHOICES } from './export.js'
import { saveExport } from './export-file.js'
import { createFootprint } from './footprint-data.js'
import { isPageId, normalizePage } from './pages.js'
import { liveRoot, liveUiFile } from './paths.js'
import { createReports } from './reports-data.js'
import { MAX_RANGE_DAYS, checkRangeLength } from './time-range.js'
import { readLiveUi } from './ui-state.js'

export const RPC_PATH = '/api/wechat-live/rpc'

/** 请求体上限。页面只发 `{op, args}`，1 MiB 已经比任何真实请求大两个数量级。 */
export const MAX_BODY_BYTES = 1 << 20

/** AI 对话的发送（带图）和整份保存可能远超 1 MiB，只对这两个 op 放宽。 */
const BULK_BODY_BYTES = 48 << 20
const BULK_OPS = new Set(['agent.session.send', 'agent.conversation.save'])

/** 按请求声明的 `live-bulk=1` 参数决定这次读取的上限。 */
function bodyLimitOf(req) {
  return /;\s*live-bulk=1\b/u.test(String(req?.headers?.['content-type'] ?? '')) ? BULK_BODY_BYTES : MAX_BODY_BYTES
}

const JSON_TYPE = 'application/json; charset=utf-8'

/**
 * 请求方的问题（参数缺失、取值不认识）：抛这个，`envelopeFromError` 会取 `err.code`
 * 得到 `bad_args`，页面就能按「改了参数再试」处理，而不是当成插件内部错误。
 */
function badArgs(detail, suggestion) {
  const err = new Error(detail)
  err.code = 'bad_args'
  if (suggestion) err.suggestion = suggestion
  return err
}

/**
 * 画像的 `scope`：本人那一份**永远是 `self`**。
 *
 * `wechat_profile_get(None)` 的语义是「列出已产出的画像文件」，而不是「读本人那一份」。
 * 所以把页面上那几种写法（`self` / `me` / `我` / `本人` / 空）统一成 `self`，**绝不**把空串
 * 原样交给侧车——那会让「保存本人画像」变成一次「列清单」。
 */
function normalizeProfileScope(scope) {
  const text = typeof scope === 'string' ? scope.trim() : ''
  if (!text || text === 'self' || text === 'me' || text === '我' || text === '本人') return 'self'
  return text
}

/**
 * 侧车写画像的答复 → 页面要的形状 `{ scope, path }`。
 *
 * 侧车回错误信封（`{ ok: false, detail }`）或者根本不是对象时**抛**：一次「保存成功」的谎
 * 比一次失败难查得多——用户会以为磁盘上那份已经是他改过的样子了。
 */
function savedProfile(scope, saved, fallback) {
  if (!saved || typeof saved !== 'object' || isErrorEnvelope(saved) || saved.ok === false) {
    const err = new Error(String(saved?.detail ?? saved?.error ?? `${fallback}（侧车没有给出原因）`))
    err.code = typeof saved?.error_code === 'string' && saved.error_code ? saved.error_code : 'tool_error'
    throw err
  }
  return { scope, path: String(saved.path ?? '') }
}

/**
 * 分析类 op 的时间范围 → `{ since, until, range }`，并**在 Host 这边也**挡住超长范围（终审 C6）。
 *
 * 页面那边 `resolveRange('custom', …)` 已经拦了一次；这里是给**绕过页面**的调用留的第二道
 * （脚本、以后的新页面、以及 `range` 与 `since/until` 手填的组合）。判据与页面同一条：
 * `range.startDay` / `range.endDay` 都在就按它算天数，不超 `MAX_RANGE_DAYS`。
 *
 * 只认 `range` 里的两个日期（那是页面上真的选出来的东西）；没带 `range`（老调用方只给秒数）
 * 就放过——那种调用没有「选了多少天」这个说法，猜一个反而会误伤。
 */
function boundedRange(args) {
  const range = args?.range && typeof args.range === 'object' ? args.range : null
  if (range?.startDay && range?.endDay) {
    const parse = (value) => {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value))
      return match ? { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) } : null
    }
    const startDay = parse(range.startDay)
    const endDay = parse(range.endDay)
    if (startDay && endDay) {
      try {
        checkRangeLength({ startDay, endDay })
      } catch (err) {
        throw badArgs(err.message, err.suggestion ?? `自定义范围最多 ${MAX_RANGE_DAYS} 天。`)
      }
    }
  }
  return { since: args?.since, until: args?.until, range: args?.range }
}

/** `Content-Type` 里的媒体类型，去掉参数并转小写。 */
function mediaTypeOf(req) {
  return String(req?.headers?.['content-type'] ?? '')
    .split(';', 1)[0]
    .trim()
    .toLowerCase()
}

function sendJson(res, payload) {
  res.writeHead(200, { 'content-type': JSON_TYPE, 'cache-control': 'no-store' })
  res.end(JSON.stringify(payload))
}

/** 超上限：不再读残余字节，直接断开，免得对端继续灌数据。 */
function tooLarge(res, limit = MAX_BODY_BYTES) {
  sendJson(res, {
    ok: false,
    error_code: 'bad_args',
    detail: `请求体超过 ${limit} 字节上限`,
    suggestion: '减少一次请求的数据量后重试。',
  })
}

/**
 * 读请求体，超过 `maxBytes` 就停下并标记超限（不抛，交给调用方回错误）。
 * 返回 `{ text }`、`{ tooLarge: true }` 或 `{ interrupted: true, error }`。
 *
 * 流读失败**必须**与「JSON 写坏了」分开报：吞成空请求体会被当成「未知的 op」，
 * 页面会拿「插件版本不匹配」这种建议去重试，而真正的原因是传输断了。
 */
async function readBody(req, maxBytes) {
  const declared = Number(req?.headers?.['content-length'])
  if (Number.isFinite(declared) && declared > maxBytes) {
    if (typeof req.destroy === 'function') req.destroy()
    return { tooLarge: true }
  }
  const chunks = []
  let size = 0
  try {
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buf.length
      if (size > maxBytes) {
        if (typeof req.destroy === 'function') req.destroy()
        return { tooLarge: true }
      }
      chunks.push(buf)
    }
  } catch (err) {
    // destroy 之后迭代器会抛；那已经在超限分支返回过了，走到这里就是真的读中断。
    return { interrupted: true, error: err }
  }
  return { text: Buffer.concat(chunks).toString('utf8') }
}

// ---------------------------------------------------------------------------
// 界面状态 `~/.dsh/wechat-local/live-ui.json` —— 这一半只落盘「上次看的是哪一页」。
// 其它页面状态（筛选、滚动位置）留在内存，退出面板即丢弃（设计文档 §2.3）。
// 路径一律取自 `paths.js` 的 `liveUiFile()`，这里不自己拼目录。
//
// ⚠️ **同一份文件还有别人的键**：`sidebar` / `notify` 两个开关属于「PC微信」设置页
// （`lib/live/ui-state.js`）。所以写的时候**只覆盖 `page`，其余键原样带回去**——以前这里整份
// 写成 `{ page }`，切一页就会把设置页刚存下的开关冲掉（而设置页下一次读到的是缺省值，
// 看起来像「开关自己弹回去了」）。
// ---------------------------------------------------------------------------

/**
 * 读上次打开的页。**任何读不出来的情况都回到缺省页**：文件不存在、JSON 写坏了、
 * 或存着一个本版本已经没有的页面 id。刷新页面不该因为一个状态文件而白屏。
 *
 * 实现只有一份：`ui-state.js` 的 `readLiveUi`（它连两个开关一起读）。这里不再自己
 * `JSON.parse` 一遍——两份读法迟早会在「坏文件怎么兜底」上分叉。
 */
function readUiPage() {
  return normalizePage(readLiveUi().page)
}

/** 写上次打开的页。**写盘失败要抛**：装作存好了，下次刷新就跳回首页，比报错更难查。 */
function writeUiPage(page) {
  const file = liveUiFile()
  mkdirSync(dirname(file), { recursive: true })
  // 先读、再合并：`page` 以外的键（`sidebar` / `notify`）是设置页的，这里不许抹掉。
  let parsed
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    parsed = null
  }
  const kept = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  // 先写临时文件再改名：中途失败不会留下半截 JSON（与 `cache.js` 同一套做法）。
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmp, JSON.stringify({ ...kept, page }, null, 2), 'utf8')
  try {
    renameSync(tmp, file)
  } catch (err) {
    rmSync(tmp, { force: true })
    throw err
  }
}

/**
 * @param {object} options
 * @param {object} [options.sidecar] `createSidecar()` 的实例（后续任务直接用 `rawCall`）。
 * @param {(tool: string, args?: object) => Promise<any>} [options.callJson] 侧车调用的 JSON 包装。
 * @param {(line: string) => void} [options.log]
 * @param {object} [options.cache] 缺省用 `liveRoot()` 建一个。
 * @param {() => object|null} [options.agentBridge] AI Agent 页的桥（`lib/live/agent.js`）：
 *   **惰性取**——`agents` / `sessionController` 是插件生命周期里的服务，建 rpc 时可能还没注入。
 *   没给就让 `agent.open` 如实抛「DSH 会话服务不可用」，而不是假装开好了。
 * @param {(account: string, scope: string, name?: string) => Promise<object>} [options.distillSession]
 *   用户画像页「生成这一份」的会话工厂（`index.js` 的 `generateProfile`：建会话 + 装蒸馏提示词
 *   + 投首条消息）。没给时 `distill.generate` 退回上面的桥。
 * @param {object} [options.aiStore] AI Agent 页的对话与记忆（`lib/live/ai-agent-store.js`）：
 *   缺省就是那几个函数的真实现；测试塞一份假的，免得单测往用户的
 *   `~/.dsh/wechat-local/ai-agent/` 里写东西。
 */
export function createLiveRpc({ sidecar, callJson, log, cache, agentBridge, aiStore, distillSession } = {}) {
  const say = typeof log === 'function' ? log : () => {}
  const store = cache ?? createCache(liveRoot())

  /**
   * AI Agent 页的对话与记忆（`lib/live/ai-agent-store.js`）。
   *
   * 与其它门面一样**惰性取**；测试塞一份假的（见上面 `aiStore`）就不碰用户目录。
   */
  function aiStoreApi() {
    if (aiStore && typeof aiStore === 'object') return aiStore
    return {
      readConversations: () => readConversations(),
      writeConversations: (table) => writeConversations(table),
      normalizeConversation,
      readMemory: (account) => readMemory(account),
      writeMemory: (account, entries) => writeMemory(account, entries),
    }
  }

  /**
   * 会话桥：每条「要一个真的 DSH 会话」的 op 共用同一个出口。
   * 没接上就**如实抛**（`not_available`），不假装开了 / 发了。
   */
  function agentBridgeFor(action) {
    const bridge = typeof agentBridge === 'function' ? agentBridge() : null
    if (!bridge) {
      const err = new Error(`DSH 会话服务不可用：${action}需要一个真的会话`)
      err.code = 'not_available'
      throw err
    }
    return bridge
  }

  /**
   * 数据门面（`data.js`）：会话列表 / 历史 / 检索 / 未读都在它后面，页面只认识 op。
   *
   * **惰性建**：分发与 `ui.get` / `ui.set` 不依赖侧车，分发层的单元测试也不给 sidecar
   * （它们只验信封形状）。真用到一个读 op 时才建；没侧车就在这里如实报错。
   */
  let facade = null
  function data() {
    if (facade === null) {
      if (!sidecar || typeof sidecar.rawCall !== 'function') {
        throw new Error('微信侧车还没就绪：读会话 / 历史需要侧车')
      }
      facade = createData({ sidecar, cache: store, log: say })
    }
    return facade
  }

  /**
   * 分析页的数据门面（`analytics-data.js`）：**惰性建**，与 `data()` 同一个理由——
   * 分发层与界面状态的测试不给侧车，只有真用到 `analytics.*` 时才需要它。
   *
   * 注意它**不经过 `data()`**：分析页有自己的缓存策略（缓存是「上次分析」而不是「最新」），
   * 混进门面会让两种策略长在一起。
   */
  let analysis = null
  function analytics(ctx) {
    if (analysis === null) {
      if (!sidecar || typeof sidecar.rawCall !== 'function') {
        throw new Error('微信侧车还没就绪：聊天分析需要侧车')
      }
      analysis = createAnalytics({ sidecar, cache: ctx?.cache ?? store, log: say })
    }
    return analysis
  }

  /**
   * 年度报告页的数据门面（`reports-data.js`）：**惰性建**，与 `data()` / `analytics()`
   * 同一个理由——分发层与界面状态的测试不给侧车，只有真用到 `reports.*` 时才需要它。
   *
   * 它有自己的缓存（<账号>/reports-years.json，只存年份表）：报告本身随时能重算，
   * 而「有哪些年份」每次进页面都扫一遍全库不值得（见 `lib/live/reports.js` 的 `yearList`）。
   */
  let reporting = null
  function reports(ctx) {
    if (reporting === null) {
      if (!sidecar || typeof sidecar.rawCall !== 'function') {
        throw new Error('微信侧车还没就绪：年度报告需要侧车')
      }
      reporting = createReports({ sidecar, cache: ctx?.cache ?? store, log: say })
    }
    return reporting
  }

  /**
   * 我的足迹页的数据门面（`footprint-data.js`）：**惰性建**，与 `data()` / `analytics()` /
   * `reports()` 同一个理由——分发层的测试不给侧车，只有真用到 `footprint.*` 时才需要它。
   *
   * 它**不缓存**：足迹是一次按范围的扫描，扫出来的是一屏数字（几十 KB），而「上次足迹」在这里
   * 没有意义——用户进这一页就是要看**现在选的那段时间**。缓存与「上次分析于」那套属于分析页。
   */
  let foot = null
  function footprint(ctx) {
    if (foot === null) {
      if (!sidecar || typeof sidecar.rawCall !== 'function') {
        throw new Error('微信侧车还没就绪：我的足迹需要侧车')
      }
      foot = createFootprint({ sidecar })
    }
    return foot
  }

  /**
   * 导出页的任务中心（`lib/live/export.js`）：**惰性建**，与 `data()` 同一个理由——
   * 分发层与界面状态的测试不给侧车，只有真用到 `export.*` 时才需要它。
   */
  let exporting = null
  function exporter() {
    if (exporting === null) {
      if (!sidecar || typeof sidecar.rawCall !== 'function') {
        throw new Error('微信侧车还没就绪：导出需要侧车')
      }
      exporting = createExport({ sidecar, cache: store, log: say })
    }
    return exporting
  }

  /**
   * 数据库备份页的**任务中心**（`lib/live/backup.js` 的 `backupTask`）：**惰性建**。
   *
   * 它**不需要侧车**——备份的是 `live-cache/` 里我们自己的数据，不读微信库。所以与上面几个
   * 门面不同，这里没有「侧车没就绪」那一道。
   */
  let backing = null
  function backups() {
    if (backing === null) backing = backupTask({ log: say })
    return backing
  }

  /**
   * 备份任务的当前样子，取不到就**抛**（`backup_task_missing`）。
   *
   * 为什么不回 `{ task: null }`：页面拿 `null` 只会画成「还没有任务」，而真正的原因是
   * 「插件重启过，任务表没了」（任务表在内存里）——两件事对用户下一步完全不同。
   */
  function backupView(taskId, ctx) {
    const task = (ctx?.backup ?? backups()).status(taskId)
    if (task === null) {
      const err = new Error(`找不到这个备份任务：「${typeof taskId === 'string' ? taskId : String(taskId ?? '')}」`)
      err.code = 'backup_task_missing'
      err.suggestion = '插件可能重启过，任务表在内存里会清空。刷新页面，看看备份目录里那份归档还在不在。'
      throw err
    }
    return { task }
  }

  /**
   * op 表：`op 名 -> async (args, ctx) => data`。
   * `ping` / 界面状态 `ui.get`、`ui.set`，以及聊天页的读 op（`sessions.list` / `history.read` /
   * `search` / `unread.list`）与聊天页的四件事（`transcribe.voice` / `voice.model` /
   * `send.preview` / `send.confirm`）；通讯录页的 `contacts.list`；资源浏览页的
   * `media.index` / `media.delete`；朋友圈页的 `sns.timeline` / `sns.usernames`。
   */
  const handlers = {
    ping: async () => ({ pong: true }),

    /**
     * 上次打开的是哪一页。文件不存在、写坏了、或存着一个已经下线的页面 id，
     * 都回到 `PAGES` 里的第一个顶页面——**不抛错**：刷新页面不该因为一个状态文件读不出来而白屏。
     *
     * 只回 `page` 一个键：同一份文件里的两个开关有自己的一条 op（`ui.settings`），
     * 把两件事混进一条答复里，读的人迟早会以为开关也是「上次那一页」的一部分。
     */
    'ui.get': async () => ({ page: readUiPage() }),

    /**
     * 两个开关（侧栏 / 系统通知）：读，**不写**。
     *
     * 写它们的是「PC微信」设置页（`index.js` 的 `live.settings.save`，走另一条通道）——两侧写
     * 同一份文件，规则的唯一一份在 `lib/live/ui-state.js`。
     *
     * 面板这一侧只**读**：侧栏那一行装不装（`src/live/settings-wiring.js`）必须在座位登记
     * 那一刻就知道，而它唯一能问的 RPC 就是这条。
     */
    'ui.settings': async () => {
      const state = readLiveUi()
      return { sidebar: state.sidebar, notify: state.notify }
    },

    /**
     * **重启侧车**（`lib/sidecar.js` 的 `restart`）。
     *
     * 为什么需要它：侧车是宿主用 stdio 管道持有的子进程，`vendor/` 里的 Python
     * 改了之后**必须重启它**才生效——以前只能重启整个 DSH。
     * 2026-12-02 我为了验证一个改动直接 `Stop-Process` 杀掉侧车，
     * 结果**它不会自愈**（管道断了，外部也接不回来），整个插件的微信数据功能全挂，
     * 只能请用户重启 DSH。有了这条 op，以后不用再那样。
     *
     * → `{ restarted: true, status }`
     */
    'sidecar.restart': async () => {
      if (!sidecar || typeof sidecar.restart !== 'function') {
        throw new Error('侧车模块不支持重启')
      }
      const status = await sidecar.restart()
      return { restarted: true, status }
    },

    /**
     * 记住这一页。未知 id 是调用方的问题，抛 `bad_args`，且不碰磁盘。
     *
     * 写的时候只覆盖 `page`（`writeUiPage` 合并写）：`sidebar` / `notify` 是设置页的键，
     * 切一页不许把用户刚存的开关冲掉。
     */
    'ui.set': async (args) => {
      const page = args?.page
      if (!isPageId(page)) {
        throw badArgs(
          `不是已知的页面：「${typeof page === 'string' ? page : String(page ?? '（空）')}」`,
          '从顶/底导航里选一页；页面 id 可能随插件版本变化。',
        )
      }
      writeUiPage(page)
      return { page }
    },

    // —— 聊天页的读 op。返回值就是 `data.js` 的结果（已是页面要的形状），错误原样抛。 ——

    /**
     * 本机账号清单。`data: { active, accounts: [{ wxid, dir, root, running, pid, hwnd, source }], instances }`
     * （侧车 `list_accounts` 原样）。
     *
     * **页面每一次读数据之前都要先问这一条**（`src/live/api.js` 的 `accounts()` →
     * `components/account-bar.js` 的 `useAccount()`），它决定了后面每条 op 的 `account`。
     * 没有这一条时页面拿到的永远是 `bad_args`「未知的 op：accounts」——**装好了、菜单也在，
     * 点进去却没数据**。
     *
     * 不经过 `data()`：账号清单不是「某个号的数据」，是「本机有哪些号」，`data()` 那一层
     * 的 `requireAccount()` 恰好会把它挡回去。侧车没起来时如实抛，与 `profileStore()` 同一条规矩。
     */
    accounts: async () => {
      if (typeof callJson !== 'function') {
        const err = new Error('微信侧车还没就绪：读账号清单需要侧车')
        err.code = 'not_running'
        throw err
      }
      const answer = await callJson('list_accounts')
      if (!answer || typeof answer !== 'object' || !Array.isArray(answer.accounts)) {
        // 「答复认不出来」不是「一个号都没有」：后者会让页面把「读失败」画成空清单。
        const err = new Error('账号清单的答复认不出来（不是 { accounts: [...] }）')
        err.code = 'bad_response'
        throw err
      }
      return answer
    },

    /** 会话列表。`args: { account }`。 */
    'sessions.list': async (args) => data().sessions(args?.account),

    /** 一页历史。`args: { account, talker, beforeTs?, limit? }`。 */
    'history.read': async (args) => data().history(args?.account, args?.talker, {
      beforeTs: args?.beforeTs,
      limit: args?.limit,
    }),

    /**
     * 检索。`args: { account, query, talker?, since?, until?, limit?, offset? }`。
     *
     * `talker` 给了就是「只在这个会话里搜」，不给就是「所有会话」——两种都走这一条 op：
     * 侧车 `search_messages` 本来就认这两档，多开一条 op 只会让两处规则慢慢跑偏。
     */
    search: async (args) => data().search(args?.account, args?.query, {
      talker: args?.talker,
      since: args?.since,
      until: args?.until,
      limit: args?.limit,
      offset: args?.offset,
    }),

    /** 未读会话。`args: { account }`。 */
    'unread.list': async (args) => data().unread(args?.account),

    /**
     * 通讯录（五类 + 全库条数）。`args: { account, refresh? }`。
     *
     * `refresh: false` = 先只给缓存（侧车没起来时也能翻阅上次读到的通讯录）；
     * 缺省（不带 / `true`）就照常打侧车并刷新缓存。返回值见 `data.js` 的 `contacts()`。
     * 失败**抛**（`env_not_ready` / `db_error` …），页面走 `FailureReport`，
     * 绝不显示成「没有联系人」——那是设计文档 §8 禁止的「失败伪装成空结果」。
     */
    'contacts.list': async (args) => data().contacts(args?.account, { refresh: args?.refresh !== false }),

    // —— 资源浏览页（Task 9）：本机真的有的媒体 + 删掉我们自己的那份缓存。 ——

    /**
     * 媒体索引。`args: { account, kind?, since?, until?, limit?, offset?, talker? }`。
     *
     * `since` / `until` 是 Unix 秒、**闭区间**（页面用 `lib/live/time-range.js` 算）。
     * 返回值见 `data.js` 的 `mediaIndex()`：`total` 可能是 `null`（本次结果不完整），
     * 页面据此说「还有更多」，**不补成 0**。失败**抛**（`env_not_ready` / `db_error` …）。
     */
    'media.index': async (args) => data().mediaIndex(args?.account, {
      kind: args?.kind,
      since: args?.since,
      until: args?.until,
      limit: args?.limit,
      offset: args?.offset,
      talker: args?.talker,
    }),

    /**
     * 删掉一条媒体的**本机缓存**。`args: { account, talker, localId, ts?, kind? }`。
     *
     * **只接受定位参数、不接受路径**：文件位置由 `data.js` → `media.js` 自己拼，
     * 删的一定在媒体缓存根里面。微信的原图不动。
     * `kind` 要顺着条目带上来（缓存键里有它，视频那份叫 `…-video.*`）；不传按 `image`。
     * → `{ removed, bytes, file }`；没删到是 `removed: false`（不是错误）。
     */
    'media.delete': async (args) => data().deleteMedia(args?.account, {
      talker: args?.talker,
      localId: args?.localId,
      ts: args?.ts,
      kind: args?.kind,
    }),

    /**
     * 抓一次图片 AES 密钥。`args: { account }` → `{ cached, account, detail }`。
     *
     * 用户第 2 条：朋友圈 / 聊天的图片显示「未缓存」，真机查到的原因是媒体路由回
     * `409 env_not_ready`——微信图片是 AES 加密的，密钥要从**微信进程内存**里扫一次。
     * 侧车有这条命令（`wechat-mcp.exe --image-key`）但只在命令行里；这里把它包成 op，
     * 由页面上那个按钮调。
     */
    'media.imageKey': async (args) => data().imageKey(args?.account),

    // —— 朋友圈页（Task 10）：时间线 + 发布者清单。——

    /**
     * 朋友圈时间线。`args: { account, usernames?, keyword?, since?, until?, limit?, offset? }`。
     *
     * 侧车已经筛好、排好、切好页；返回值见 `data.js` 的 `snsTimeline()`：
     * `{ posts, total, offset, limit, hasMore, skipped }`。`skipped > 0` 页面要说
     * 「N 条无法解析」——**不许**把它并进「没有朋友圈」。失败**抛**（`env_not_ready` /
     * `db_error` …）。
     */
    /**
     * 导出页表格用的**每个会话的分类型计数**（`live_stats` 的 `allTalkers`）。
     *
     * 表格里那几列（表情包 / 语音 / 图片 / 视频 / 文件）需要「这个会话里各类各多少条」。
     * `analytics.get` 给的是全库汇总，`exclusions` 只给被点名的几家——
     * 这里要的是**全部会话**，所以走 `allTalkers`。
     *
     * `args: { account, since, until }` → `{ talkerTypes, scanned }`，
     *   `talkerTypes` = `{ talker: { count, mine, theirs, system, byType } }`。
     */
    /**
     * 导出设置：**导出根目录 + 目录结构**（用户 2026-12-02 要求可改）。
     *
     * `args: {}` → `{ root, layout, rootSource, layouts }`
     *   `layouts` 是三种目录结构的 `[{ id, label, hint }]`，让页面不必自己写死一份。
     */
    'export.settings.get': async () => {
      const { readExportSettings, LAYOUTS } = await import('./export-settings.js')
      const settings = readExportSettings()
      return { ...settings, layouts: LAYOUTS }
    },

    /**
     * 存导出设置。`args: { root?, layout? }`——只改传了的字段。
     *
     * 校验失败**抛** `bad_args`（不是静默回默认值）：用户刚输入了一个错的路径，
     * 必须当场告诉他哪里不对。
     */
    'export.settings.set': async (args) => {
      const mod = await import('./export-settings.js')
      const current = mod.readExportSettings()
      const next = {
        root: typeof args?.root === 'string' ? args.root : current.root,
        layout: typeof args?.layout === 'string' ? args.layout : current.layout,
      }
      const written = mod.writeExportSettings(next)
      if (!written.ok) throw new Error(written.why)
      return { ...written.settings, layouts: mod.LAYOUTS }
    },

    'export.typeCounts': async (args) => {
      if (typeof callJson !== 'function') {
        throw new Error('微信侧车还没就绪：导出页的类型计数需要侧车')
      }
      const account = typeof args?.account === 'string' ? args.account.trim() : ''
      const answer = await callJson('live_stats', {
        ...(account ? { account } : {}),
        allTalkers: true,
        since: args?.since,
        until: args?.until,
      })
      return {
        talkerTypes: answer?.talkerTypes ?? {},
        total: answer?.total ?? null,
        scanned: answer?.scanned ?? {},
      }
    },

    'sns.timeline': async (args) => data().snsTimeline(args?.account, {
      usernames: args?.usernames,
      keyword: args?.keyword,
      since: args?.since,
      until: args?.until,
      limit: args?.limit,
      offset: args?.offset,
    }),

    /** 发过朋友圈的人（好友筛选条的候选）。`args: { account }` → `{ usernames: [...] }`。 */
    'sns.usernames': async (args) => data().snsUsernames(args?.account),

    // —— 聊天分析页（Task 11）：一次扫表 + 缓存 + 排除。 ——
    //
    // 三条 op 的分工是**刻意的**（见 `lib/live/analytics-data.js` 文件头）：
    //   get     只读缓存（「上次分析于 X」），不打侧车——否则那句话永远等于「刚才」；
    //   refresh 真扫一遍并落盘；
    //   exclude 换一份排除表、**按同一个范围重扫**（一个会话贡献多少条，只有扫的那遍知道）。
    //
    // 失败**抛**（`env_not_ready` / `db_error` …），页面走 `FailureReport`——绝不显示成
    // 「这段时间没有消息」。

    /** 上次的分析（缓存）。`args: { account }` → `{ cached: null | {savedAt, range, excluded, stats} }`。 */
    'analytics.get': async (args, ctx) => analytics(ctx).get(args?.account),

    /**
     * **只看一个群**的统计（`live_stats` 的 `only` 参数，2026-12-02 新增）。
     *
     * 为什么单开一条：`analytics.get` 是全库口径（所有会话加总），
     * 而「群聊分析」要的是"这一个群里的成员发言、活跃时段、媒体类型"。
     * 两者数字差几个数量级，混用会让用户以为分析错了。
     *
     * `args: { account, talker, since, until }` → 与 `analytics.get` 同形状，
     * 另带 `only` 说明这是单会话口径。
     */
    'analytics.group': async (args) => {
      // ⚠️ 用 `callJson` 而**不是** `sidecar.rawCall`。
      //
      // 2026-12-02 踩过：`rawCall` 返回的是 MCP 信封——`[{type:'text', text:'{…}'}]`，
      // 不是解包后的对象。我上位直接用 `rawCall`，于是页面拿到的是那个数组，
      // `data.total` 是 `undefined`、"发言者 0"，六张卡片全是空的。
      // 症状看起来像"后端没数据"，其实数据全在信封里（`profile` 先例见 1079 行）。
      if (typeof callJson !== 'function') {
        throw new Error('微信侧车还没就绪：群聊分析需要侧车')
      }
      const account = typeof args?.account === 'string' ? args.account.trim() : ''
      const only = typeof args?.talker === 'string' ? args.talker.trim() : ''
      if (!only) throw new Error('群聊分析必须给 talker（要看哪个群）')
      return callJson('live_stats', {
        ...(account ? { account } : {}),
        only,
        since: args?.since,
        until: args?.until,
      })
    },

    /** 新的分析。`args: { account, since?, until?, excluded?, range? }` → 与 `get` 的 `cached` 同形。 */
    'analytics.refresh': async (args, ctx) => analytics(ctx).refresh(args?.account, {
      ...boundedRange(args),
      excluded: args?.excluded,
    }),

    /**
     * 改排除表并按同一范围重算。`args: { account, since?, until?, excluded: string[], range? }`。
     * `excluded` **必须给**（空数组 = 什么都不排除）；不给是 `bad_args`，不猜成「清空」。
     */
    'analytics.exclude': async (args, ctx) => analytics(ctx).exclude(args?.account, {
      ...boundedRange(args),
      excluded: args?.excluded,
    }),

    // —— 年度报告页（Task 12）：可用年份 / 某一年的一屏数字 / 双人对比。 ——
    //
    // 三条 op 的分工是**刻意的**：
    //   years  只给年份表（缓存里有就**直接给**，`refresh: false` 时连侧车都不打）——
    //          年份选择器不该为一次全库扫描让页面卡住（渐进见 `reports.js` 的 `yearList`）；
    //   annual 某一年的一屏数字，年界由 `reports.js` 的 `yearRange()` 算（页面只传年份）；
    //   dual   我和某个人这一年的一屏对比。
    //
    // 失败**抛**（`env_not_ready` / `db_error` / `bad_args` …），页面走 `FailureReport`——
    // 绝不显示成「这一年没有消息」。

    /**
     * 年份表。`args: { account, refresh? }` → `{ rows: [{year, count}], account, degraded,
     * cached, savedAt, cacheError }`。`refresh: false` = 只给缓存。
     */
    'reports.years': async (args, ctx) => reports(ctx).years(args?.account, {
      refresh: args?.refresh !== false,
    }),

    /** 某一年的报告。`args: { account, year }` → 见 `reports-data.js` 的 `annual()`。 */
    'reports.annual': async (args, ctx) => reports(ctx).annual(args?.account, {
      year: args?.year,
    }),

    /**
     * 双人报告。`args: { account, year, talker }`。`talker` **必须给**
     * （空串 / 不传都是 `bad_args`）——不猜「和谁比」。
     */
    'reports.dual': async (args, ctx) => reports(ctx).dual(args?.account, {
      year: args?.year,
      talker: args?.talker,
    }),

    // —— 我的足迹页（Task 13）：一段时间里「我」发了什么、发在哪、被 @ 了几次。 ——
    //
    // 一条 op。**不落盘、不缓存**（见 `footprint()` 上那段说明：这一页要看的就是现在选的那段）。
    //
    // 失败**抛**（`env_not_ready` / `db_error` / `bad_args` …），页面走 `FailureReport`——绝不
    // 显示成「这段时间你一条也没发」。

    /**
     * 我的足迹。`args: { account, since?, until?, range? }`（闭区间；`range` 只回显）。
     * → `footprint-data.js` 的 `get()`：`{ total, totalExact, counted, byDay, byTalker,
     * mentions, atAll, completeness, … }`。`total` 在不完整时是 `null`，**不补成 0**。
     */
    'footprint.get': async (args, ctx) => footprint(ctx).get(args?.account, {
      since: args?.since,
      until: args?.until,
      range: args?.range,
    }),

    /**
     * 足迹页的**时间轴明细**（侧车 `live_timeline`）：把区间内的往来按"连续对话段"切开。
     *
     * 为什么单独一个 op：`footprint.get` 只统计**我发的**消息、产出的是聚合数
     * （按天 / 按人 / 按小时）；而时间轴要**双向**（收到 + 发送）与**逐段起止时间**。
     * 两者语义不同，混进一个 op 会让"我发了多少"这个数字变得含糊。
     *
     * 侧车那一侧见 `vendor/wechat/vyra_live.py` 的 `tool_timeline`；
     * 切段规则：同一会话相邻两条间隔 ≤ 30 分钟算同一段。
     *
     * `args: { account, since, until }` → `{ segments, talkers, scanned }`
     */
    'footprint.timeline': async (args) => {
      // 与 `analytics.group` 同一条纪律：**必须用 `callJson`**。
      // `rawCall` 给的是 MCP 信封 `[{type:'text',text:'{…}'}]`，
      // 直接用会让页面拿到那个数组、字段全 `undefined`（足迹时间轴曾经 0 段就是这个）。
      if (typeof callJson !== 'function') {
        throw new Error('微信侧车还没就绪：足迹时间轴需要侧车')
      }
      const account = typeof args?.account === 'string' ? args.account.trim() : ''
      return callJson('live_timeline', {
        ...(account ? { account } : {}),
        since: args?.since,
        until: args?.until,
      })
    },

    /**
     * 长图导出**落盘**那一半。`args: { account, name, data }`，`data` 是 PNG 字节的 base64。
     * 页面那一半只负责画；**落哪、叫什么由这里定**：目录永远来自 `paths.js` 的
     * `liveExportRoot()`（定稿为 `~/Documents/微信 Live/`），名字按
     * `export-file.js` 的规则中和。→ `{ path, bytes, fileName }`。
     * 写不进去抛 `export_write_failed`（盘满 / 没权限），页面按码说「没导出成 + 怎么办」。
     *
     * 账号是**必填**的（与其它 op 同一条），虽然落盘路径现在与账号无关：导出的是「某个
     * 微信的报告」，少一个账号就意味着页面与 Host 对「导出的是谁的」不一致。
     */
    'export.save': async (args) => {
      const account = args?.account
      if (typeof account !== 'string' || !account.trim()) {
        throw badArgs(
          `缺少账号：收到 ${typeof account === 'string' ? (account || '（空）') : String(account)}`,
          '先选一个微信账号，再导出。',
        )
      }
      return saveExport(args?.data, args?.name)
    },

    // —— 导出页（Task 14）：预览 → 交任务 → 任务中心 → 取消 → 打开目录。 ——
    //
    // 五个 op 的分工是**刻意的**：
    //   preview  幂等、一个字不写：`preview_export` 量一下这次要导多少条 / 多少字节；
    //   start    交任务，**立刻**返回 `{ taskId }`，真写盘在后台（任务中心去看进度）；
    //   list     任务表（内存，重启即空——见 `export.js` 文件头）；
    //   cancel   让一个正在跑的任务停在 `cancelled`，迟到的那份产物量完就删；
    //   reveal   打开导出目录（`<导出根>` 或某个任务的目录）。
    //
    // 失败**抛**（`bad_args` / 侧车的码），页面走 `FailureReport`——绝不显示成「导出了 0 条」。

    /**
     * 规模预览。`args: { account, talker, keyword?, since?, until?, limit? }`
     * → `preview_export` 原样（`messages` / `bytes` / `truncated` …）。
     */
    'export.preview': async (args) => data().exportPreview(args?.account, {
      talker: args?.talker,
      keyword: args?.keyword,
      since: args?.since,
      until: args?.until,
      limit: args?.limit,
    }),

    /**
     * 交一个导出任务。`args: { account, talkers, format, media? / includeMedia? / includeFiles?,
     * since?, until?, names? }` → `{ taskId, formats, formatsUnsupported }`。
     *
     * `since` / `until` 是 Unix 秒（闭区间），与 `export.preview` 同一套——**必须原样交下去**：
     * 页面上选「今天」但这里丢掉了，导出的就是全部历史，而任务照样量磁盘通过、报 `done`。
     *
     * `formats` / `formatsUnsupported` 是**界面要列的那两份清单**：不认的格式标「暂不支持」，
     * 而不是给一个点了会失败的按钮（设计文档 §5.10）。
     */
    'export.start': async (args, ctx) => {
      const taskId = (ctx?.export ?? exporter()).start(args?.account, {
        talkers: args?.talkers,
        format: args?.format,
        media: args?.media,
        includeMedia: args?.includeMedia,
        includeFiles: args?.includeFiles,
        since: args?.since,
        until: args?.until,
        names: args?.names,
      })
      return {
        taskId,
        formats: FORMAT_CHOICES.filter((row) => EXPORT_FORMATS.includes(row.id)),
        formatsUnsupported: FORMAT_CHOICES.filter((row) => row.supported === false).map((row) => row.id),
      }
    },

    /** 任务表（最新的在最前面）。`args: {}` → `{ tasks }`。 */
    'export.list': async (_args, ctx) => ({ tasks: (ctx?.export ?? exporter()).list() }),

    /**
     * 取消。`args: { taskId }` → 那一份任务（已经做完的结论不变）。
     * 不认识的 id 是 `bad_args`——别让「取消」看起来成功了。
     */
    'export.cancel': async (args, ctx) => ({
      task: (ctx?.export ?? exporter()).cancel(args?.taskId),
    }),

    /**
     * 打开导出目录。`args: { path? }` → `{ path, root, exists, isFile }`。
     * `path` 只能是导出根里面（`~/Documents/微信 Live/`）的位置。
     * **只列不打开**：真的 `explorer.exe` 那一步在 `index.js`，这里回的是「那儿有什么」。
     */
    'export.reveal': async (args, ctx) => (ctx?.export ?? exporter()).reveal(args?.path),

    // —— 聊天页的四件事：转写、语音模型、发送（预览 / 真发）。 ——

    /**
     * 转写一条语音。`args: { account, talker, localId, ts }` → `{ text, empty }`。
     * 失败**抛**，码是侧车原话（`voice_unavailable` / `asr_unavailable` / `asr_failed`）。
     */
    'transcribe.voice': async (args) => data().transcribe(args?.account, {
      talker: args?.talker,
      localId: args?.localId,
      ts: args?.ts,
    }),

    /**
     * 语音模型状态 / 下载。`args: { account, action: 'status' | 'download' }`。
     * `download` 是后台线程，立刻返回；页面轮询 `status` 看 `display.downloading` / `error`。
     */
    'voice.model': async (args) => data().voiceModel(args?.account, { action: args?.action }),

    /**
     * 发送**第一步**：预览（`dry_run: true`，一个字都不发）→ `{ ok, confirmed:false, result, outcome }`。
     * 侧车说这次预览不过时**抛**（码保留），页面把它显示在确认按钮旁边。
     */
    'send.preview': async (args) => data().sendPreview(args?.account, {
      talker: args?.talker,
      text: args?.text,
    }),

    /**
     * 发送**第二步**：真发（`dry_run: false`，**不可撤回**，那几秒会抢前台）。
     * 只有用户**单独**点了确认才会走到这里——`send.preview` 与它是两条 op、两次点击。
     */
    'send.confirm': async (args) => data().sendConfirm(args?.account, {
      talker: args?.talker,
      text: args?.text,
    }),

    // —— 数据库备份页（Task 15）：创建 / 校验 / 载入。 ——
    //
    // 对象是**微信 Live 自己的数据**（`live-cache/<账号>/` 里的索引与媒体），**不是**微信数据库：
    // 这一页的文案与页面都必须把这句话说清（设计文档 §5.11），否则用户会以为它能「把微信聊回来」。
    //
    // 三条 op 的分工：
    //   create  交一个后台任务（含媒体时可能是几百 MB），**立刻**返回 `{ taskId, task }`；
    //   inspect 只读、幂等地校验一份归档（页面「选一份备份看看里面有什么」走它）；
    //   load    交一个后台任务，报告 `added` / `existed` / `skipped`。
    //
    // 进度与结论都从任务上看（`backup.task` / `backup.list`）——页面轮询，不自己估。
    // 失败**抛**（`bad_args` / `backup_*`），页面走 `FailureReport`。

    /**
     * 创建一份备份。`args: { account, includeMedia }` → `{ taskId, task }`。
     * 备份哪个目录由**这里**决定（`backupDirFor(account)`），页面不能指定路径。
     */
    'backup.create': async (args, ctx) => {
      const engine = ctx?.backup ?? backups()
      const account = args?.account
      if (typeof account !== 'string' || !account.trim()) {
        throw badArgs(
          `缺少账号：收到 ${typeof account === 'string' ? (account || '（空）') : String(account)}`,
          '先在页面上选一个微信账号，再做备份。',
        )
      }
      // `includeMedia` **原样**交下去：它是不是布尔由 `backup.js` 判（那边才有权威规则与文案）。
      const taskId = engine.startCreate(account, { dir: backupDirFor(account), includeMedia: args?.includeMedia })
      return { taskId, task: engine.status(taskId) }
    },

    /**
     * 校验一份归档（只读）。`args: { archivePath }` → `{ manifest, archive, counts }`。
     * **不在这里抛成别的码**：`backup.js` 的 `backup_corrupt` / `backup_path_escape` /
     * `backup_version` / `bad_args` 原样还原到信封上，页面按码说原因。
     */
    'backup.inspect': async (args) => inspectBackup(args?.archivePath),

    /**
     * 载入一份归档。`args: { account, archivePath }` → `{ taskId, task }`。
     * 载入到哪由**这里**决定（`backupDirFor(account)`）；账号与清单对不上时任务记 `failed`
     * （`backup_account_mismatch`，目标目录一个字都不写）。
     */
    'backup.load': async (args, ctx) => {
      const engine = ctx?.backup ?? backups()
      const account = args?.account
      if (typeof account !== 'string' || !account.trim()) {
        throw badArgs(
          `缺少账号：收到 ${typeof account === 'string' ? (account || '（空）') : String(account)}`,
          '先在页面上选一个微信账号，再载入。',
        )
      }
      const taskId = engine.startLoad(account, {
        archivePath: args?.archivePath,
        dir: backupDirFor(account),
      })
      return { taskId, task: engine.status(taskId) }
    },

    /** 一个备份任务。`args: { taskId }` → `{ task }`；不认识就是 `backup_task_missing`（抛）。 */
    'backup.task': async (args, ctx) => backupView(args?.taskId, ctx),

    /** 备份任务表（最新在前）。`args: {}` → `{ tasks }`。 */
    'backup.list': async (_args, ctx) => ({ tasks: (ctx?.backup ?? backups()).list() }),

    /** 该账号的数据源和已有归档。`args: { account }` → `{ account, sourceDir, archiveDir, archives }`。 */
    'backup.catalog': async (args) => backupCatalog(args?.account),

    /**
     * 取消。`args: { taskId }` → `{ task }`；已经做完的结论不变。
     * 取消之后才写完的那份归档由 `backupTask` 删掉（不留一份「看着完整」的）。 */
    'backup.cancel': async (args, ctx) => ({ task: (ctx?.backup ?? backups()).cancel(args?.taskId) }),

    // —— AI Agent 页（Task 16）：把一段范围投递给一个**真的** DSH 会话。 ——
    //
    // 这一页不渲染消息：它只决定「让哪条会话去读哪一段」，之后的对话在 DSH 里进行。
    // 失败**抛**（`not_available` / `bad_args` / `session_failed` / `prompt_failed` / `timeout`），
    // 每条错误都带着「会话建了没有」——页面据此说「没开成」还是「开了但没投进去」。

    /**
     * 开一个会话、并把「读哪一段」作为第一条消息投递进去。
     * `args: { account, scope: { kind: 'session'|'all', talker?, name?, start?, end?, includeSns? } }`
     * → `{ sessionId, title, prompt }`。
     *
     * **失败必须抛**（终审 C2）：`bridge.openScope` 那边已经是「建会话成功、投递失败也照样抛」
     * （错误带 `sessionId`），但万一桥回了一个 `{ ok: false, … }` 的**信封**，这里不能把它当
     * 数据交出去——`liveRpc` 只查信封最外层的 `ok`（那是 `true`），页面会拿到一个对象，
     * `OpenReport` 把它当字符串画出来就是 `[object Object]`，用户永远看不到
     * 「会话建了，但第一条消息没投进去」。还原成异常，走 `envelopeFromError` 的同一条路。
     */
    'agent.open': async (args) => {
      const bridge = typeof agentBridge === 'function' ? agentBridge() : null
      if (!bridge || typeof bridge.openScope !== 'function') {
        const err = new Error('DSH 会话服务不可用')
        err.code = 'not_available'
        throw err
      }
      const result = await bridge.openScope(args?.account, args?.scope)
      if (isErrorEnvelope(result)) {
        // 码 / 建议 / 会话 id 原样挂在异常上：`envelopeFromError` 按 `err.code` 还原，
        // `pickEnvelope` 带走 `sessionId`（页面靠它说「会话可能已经建好了」）。
        //
        // 为什么要 `error_code` 这个**别名**：`envelope.js` 的 `envelopeFromCode` 只在
        // 「`err.code` 是码表里的码 / 客户端可读码」时才认 `err.suggestion`，`prompt_failed`
        // 这类新码会掉到最后一档（只带码与 detail）——建议就丢了。把码也挂到 `error_code`
        // 上，走 `envelopeFromCode` 的第 ① 条分支，`suggestion` 才原样出来。
        const code = typeof result.error_code === 'string' && result.error_code ? result.error_code : 'session_failed'
        const err = new Error(String(result.detail ?? code))
        err.code = code
        err.error_code = code
        if (typeof result.suggestion === 'string' && result.suggestion) err.suggestion = result.suggestion
        if (typeof result.sessionId === 'string' && result.sessionId) err.sessionId = result.sessionId
        throw err
      }
      return result
    },

    /** 本插件开过的会话（`agents.list` 没有时 `available: false`——「读不到」不等于「一个都没有」）。 */
    'agent.sessions': async () => {
      const bridge = typeof agentBridge === 'function' ? agentBridge() : null
      if (!bridge || typeof bridge.listSessions !== 'function') return { sessions: [], available: false }
      return bridge.listSessions()
    },

    // —— AI Agent 页的「多轮对话」那一半（Task 4）。 ——
    //
    // 与 `agent.open` 的分工：那条是「开一个新会话、投一段范围」；下面这几条是「**同一个**
    // 会话接着聊」，消息、工具调用、推理都从 DSH 的事件流里读回来——AI **始终**是 DSH
    // 自己的 AI，这里没有任何模型客户端。
    //
    // 存的是 `~/.dsh/wechat-local/ai-agent/` 下的两个 JSON（`ai-agent-store.js`）：对话与记忆。
    // 坏文件**抛**（`bad_response`），只有「文件不存在 / 真的是空表」才回空。

    /** 对话表 → `{ conversations: [{ id, title, updatedAt, messages: [...] }], activeId }`。 */
    'agent.conversations': async () => aiStoreApi().readConversations(),

    /** 一整份对话的存回（页面在每一轮之后调）。`args: { conversation }` → 存完的那张表。 */
    'agent.conversation.save': async (args) => {
      const conversation = aiStoreApi().normalizeConversation(args?.conversation)
      if (!conversation) {
        throw badArgs('这份对话认不出来（缺 id，或不是对象）', '刷新页面重试；若仍不行，说明插件版本与页面不匹配。')
      }
      const table = aiStoreApi().readConversations()
      const rest = table.conversations.filter((row) => row.id !== conversation.id)
      return aiStoreApi().writeConversations({
        conversations: [...rest, { ...conversation, updatedAt: Date.now() }],
        activeId: conversation.id,
      })
    },

    /**
     * 删一份对话。`args: { id }` → 存完的那张表。
     *
     * **只删我们自己的记录**：DSH 里那条会话不动（它在 DSH 的会话列表里，用户还能打开）。
     */
    'agent.conversation.delete': async (args) => {
      const id = typeof args?.id === 'string' ? args.id : ''
      if (!id) throw badArgs('缺少对话 id', '刷新页面后重试。')
      const table = aiStoreApi().readConversations()
      const remaining = table.conversations.filter((row) => row.id !== id)
      // 删的就是当前那份：让**存的那一层**自己挑新的当前（表里第一条，也就是最新的那份）。
      // 以前这里给 `activeId: ''`——那是一个明确的「没有当前」，「存的那一层」就不会去挑，
      // 删完一次之后再删别的就会「明明还有对话，当前却是空的」。
      const activeId = table.activeId === id ? null : table.activeId
      return aiStoreApi().writeConversations({ conversations: remaining, activeId })
    },

    /** 换当前那一份。`args: { id }` → 和上面一样的表（`activeId` 是给了的那一份）。 */
    'agent.conversation.select': async (args) => {
      const table = aiStoreApi().readConversations()
      const id = table.conversations.some((row) => row.id === args?.id) ? String(args.id) : table.activeId
      return aiStoreApi().writeConversations({ conversations: table.conversations, activeId: id })
    },

    /**
     * 记忆：读 / 写。`args: { account, action?: 'get' | 'set', entries?: [{ title, body }] }`。
     * 读 → `{ entries, updatedAt }`；写 → 写完之后的那一份。账号必填（记忆按号分）。
     */
    'agent.memory': async (args) => {
      const account = typeof args?.account === 'string' ? args.account.trim() : ''
      if (!account) throw badArgs('缺少账号：记忆是按微信账号分的', '先在页面上选一个微信账号。')
      if (args?.action === 'set') return aiStoreApi().writeMemory(account, args?.entries)
      return aiStoreApi().readMemory(account)
    },

    /**
     * 建一份**属于某个对话**的 DSH 会话。`args: { title?, system? }` → `{ sessionId }`。
     * 页面在第一次发送之前调它，把「建会话」与「投递」两段等待分开显示。
     *
     * `system` 是这个会话的系统提示词——0.4 里由 Agent 的 `setup` 注册为系统提示词
     * section，所以它**不计入用户消息**（用户第 2 条：以前那段被当成用户消息发出去了）。
     */
    'agent.conversation.create': async (args) => {
      const bridge = agentBridgeFor('创建对话')
      if (typeof bridge.createConversation !== 'function') {
        const err = new Error('DSH 会话服务不可用：创建对话需要一个真的会话')
        err.code = 'not_available'
        throw err
      }
      return bridge.createConversation({
        title: args?.title,
        system: typeof args?.system === 'string' ? args.system : '',
      })
    },

    /**
     * 发一句话。`args: { sessionId, message: { text, attachments? }, title?, system? }`
     * → `{ requestId, sessionId }`（**不等回复**：回复由页面轮询 `agent.session.read`）。
     */
    'agent.session.send': async (args) => {
      const bridge = agentBridgeFor('发送消息')
      if (typeof bridge.sendToSession !== 'function') {
        const err = new Error('DSH 会话服务不可用：发送消息需要一个真的会话')
        err.code = 'not_available'
        throw err
      }
      const sessionId = typeof args?.sessionId === 'string' ? args.sessionId : ''
      if (!sessionId) throw badArgs('这份对话还没有分配会话', '刷新页面重试；若仍不行，新建一份对话。')
      return bridge.sendToSession(sessionId, args?.message, {
        resume: true,
        title: args?.title,
        system: typeof args?.system === 'string' ? args.system : '',
      })
    },

    /**
     * 读一份对话的消息（从 DSH 的事件流翻译）。`args: { sessionId }`
     * → `{ sessionId, status, attached, messages, cursor, turnEndedAt }`（见 `agent.js` 的 `readSession`）。
     */
    'agent.session.read': async (args) => {
      const bridge = typeof agentBridge === 'function' ? agentBridge() : null
      if (!bridge || typeof bridge.readSession !== 'function') {
        const err = new Error('DSH 会话服务不可用')
        err.code = 'not_available'
        throw err
      }
      return bridge.readSession(typeof args?.sessionId === 'string' ? args.sessionId : '')
    },

    /** 停止这一轮。`args: { sessionId }` → `{ supported, stopped, attached }`。 */
    'agent.session.cancel': async (args) => {
      const bridge = agentBridgeFor('停止生成')
      if (typeof bridge.cancelSession !== 'function') {
        const err = new Error('DSH 会话服务不可用：停止生成需要一个真的会话')
        err.code = 'not_available'
        throw err
      }
      return bridge.cancelSession(typeof args?.sessionId === 'string' ? args.sessionId : '')
    },

    // —— 用户画像页（`profile`，缺省页）：**只读**地看已蒸馏的画像。 ——
    //
    // 蒸馏/编辑/删除仍在设置页的「画像蒸馏」（`index.js` 的 `distill.*`，走另一条通道）。
    // 这一页只需要两条读 op，走同一个信封：侧车没起来时页面画「读不到画像清单」，
    // 而不是把一次失败说成「还没有画像」（终审 C7 的诚实范围；`not_running` 之类的码
    // 由 `failure.js` 的 `BY_CODE` 翻成人话）。
    //
    // 不经过 `data()`：画像不读微信库，走 `index.js` 交进来的 `callJson`（与设置页同一份实现）。

    /** 画像清单 → `{ dir, count, profiles: [{ scope, rel, updated, age_days, stale, bytes }] }`。 */
    'distill.list': async () => profileStore().list(),

    /** 一份画像。`args: { scope }`（`self` = 本人）→ `profile_get` 原样（含正文与 `stale`）。 */
    'distill.get': async (args) => profileStore().get(args?.scope),

    // —— 用户画像页的**写**那一半：生成、编辑保存、删除。 ——
    //
    // 与设置页的「画像蒸馏」是**同一批侧车工具**（`wechat_profile_save` / `wechat_distill_clear`），
    // 只是换了一条通道、外加一个信封：面板这一侧同样要能「失败说失败」。
    //
    // **生成为什么不在这里拼**：画像正文要由模型读 `wechat_digest` 的结果再写出来，那是一个
    // 真的 DSH 会话。首条消息的统一出处是 `lib/live/distill-prompt.js`（页面拿同一份做逐字预览）。
    //
    // 批量：**没有** `distill.batch`。页面按顺序逐个调 `distill.generate`，自己显示 `第 i/N`。

    /**
     * 编辑保存。`args: { scope, content }` → `{ scope, path }`。
     *
     * `content` 必须是**整篇**正文（白盒 Markdown）：侧车会覆盖整个文件、并把上一版留成
     * `.prev`。空正文是 `bad_args`——那不是「写成空画像」，是「这次什么都没给」。
     */
    'distill.save': async (args) => {
      const { callJson: call } = profileTools('读写画像')
      const scope = normalizeProfileScope(args?.scope)
      const content = typeof args?.content === 'string' ? args.content : ''
      if (!content.trim()) {
        throw badArgs(
          '画像正文是空的',
          '删掉一份画像用「删除」；「保存」只在有正文时可用（空正文会把这一份覆盖成空文件）。',
        )
      }
      return savedProfile(scope, await call('wechat_profile_save', { scope, content }), '画像没保存上')
    },

    /**
     * 删掉一份画像。`args: { scope }` → `{ scope, removed }`。
     *
     * 侧车连**上一版**（`.prev`）与这个 scope 的水位一起删，删了不可恢复——所以页面上要有
     * 二次确认。`removed` 是侧车报的清单：本来就没有时是空数组（那**不是**失败）。
     */
    'distill.clear': async (args) => {
      const { callJson: call } = profileTools('读写画像')
      const scope = normalizeProfileScope(args?.scope)
      const cleared = await call('wechat_distill_clear', { scope })
      if (!cleared || typeof cleared !== 'object' || isErrorEnvelope(cleared) || cleared.ok === false) {
        const err = new Error(String(cleared?.detail ?? cleared?.error ?? '画像没删掉（侧车没有给出原因）'))
        err.code = typeof cleared?.error_code === 'string' && cleared.error_code ? cleared.error_code : 'tool_error'
        throw err
      }
      return { scope, removed: Array.isArray(cleared.removed) ? cleared.removed.map(String) : [] }
    },

    /**
     * 生成**一份**画像。`args: { account, scope, name? }` → `{ scope, sessionId, title, prompt }`。
     *
     * 名字里的 `scope` 是**这一次交给模型的目标**，不是生成结果——正文要等那个 DSH 会话跑完、
     * 由它自己调 `wechat_profile_save` 才落盘。所以页面的流程是「生成 → 等它写完 → 刷新清单」，
     * 不是「生成 → 拿回正文」。`prompt` 原样回给页面做逐字预览。
     *
     * 会话工厂优先（`index.js` 的 `generateProfile`：建的会话带着 `vyra-wechat-distill` 那段
     * 提示词）；没有工厂才退回 AI Agent 页的桥；两条都没有就是 `not_available`——不假装派出去了。
     */
    'distill.generate': async (args, ctx) => {
      profileTools('读写画像')
      const factory = typeof ctx?.distillSession === 'function' ? ctx.distillSession : null
      // 桥只在**真的要退回**它时才建：有工厂时建一个桥既白花钱，又会让「谁派的活」变得不清楚。
      const bridge = factory ? null : (typeof agentBridge === 'function' ? agentBridge() : null)
      if (!factory && (!bridge || typeof bridge.openScope !== 'function')) {
        const err = new Error('DSH 会话服务不可用：生成画像要一个真的会话去读统计并写正文')
        err.code = 'not_available'
        throw err
      }
      const scope = normalizeProfileScope(args?.scope)
      const name = typeof args?.name === 'string' ? args.name.trim() : ''
      const label = name || (scope === 'self' ? '' : scope)
      const result = factory
        ? await factory(args?.account, scope, label)
        : await bridge.openScope(args?.account, { kind: 'distill', scope, name: label })
      return {
        scope,
        sessionId: String(result?.sessionId ?? ''),
        title: String(result?.title ?? ''),
        prompt: String(result?.prompt ?? ''),
      }
    },
  }

  /**
   * 画像的读取口：`index.js` 交进来的 `callJson`（侧车工具的 JSON 包装）走两条只读工具。
   *
   * **侧车没就绪时如实抛**（与 `data()` 同一句话）：读不到画像与「还没有画像」是两件事。
   */
  function profileStore() {
    profileTools('读画像')
    return {
      async list() {
        const answer = await callJson('wechat_profile_list')
        // 读回来不是 `{ profiles: [...] }` 就是「读不到」，不是「0 份」。
        if (!answer || typeof answer !== 'object' || !Array.isArray(answer.profiles)) {
          const err = new Error('画像清单的答复认不出来（不是 { profiles: [...] }）')
          err.code = 'bad_response'
          throw err
        }
        // **补名字**：侧车的清单只有 `scope`（= wxid），页面把它当名字显示，用户看到的
        // 就是 `wxid_xxxx`（用户第 4 条）。这里用通讯录把 wxid 映射成真实名字。
        // 读通讯录失败不影响清单本身：名字缺了就是缺了，页面回落到「未命名」。
        try {
          const contacts = await callJson('live_contacts', {})
          const rows = Array.isArray(contacts?.contacts) ? contacts.contacts : []
          const nameOf = new Map()
          for (const row of rows) {
            const who = typeof row?.talker === 'string' ? row.talker : ''
            const label = [row?.name, row?.remark, row?.alias].find((v) => typeof v === 'string' && v.trim())
            if (who && label) nameOf.set(who, label.trim())
          }
          answer.profiles = answer.profiles.map((profile) => {
            const scope = typeof profile?.scope === 'string' ? profile.scope : ''
            if (profile?.name) return profile
            if (scope === 'self') return { ...profile, name: '我' }
            const found = nameOf.get(scope)
            return found ? { ...profile, name: found } : profile
          })
        } catch {
          // 通讯录读不到：保持原样（页面会显示「未命名」，wxid 留在 title 里）。
        }
        return answer
      },
      async get(scope) {
        const wanted = typeof scope === 'string' ? scope.trim() : ''
        if (!wanted) {
          throw badArgs(
            `缺少画像 scope：收到 ${typeof scope === 'string' ? (scope || '（空）') : String(scope)}`,
            '从画像清单里点一份（本人那一份的 scope 是 self）。',
          )
        }
        const answer = await callJson('wechat_profile_get', { scope: wanted })
        if (!answer || typeof answer !== 'object' || typeof answer.content !== 'string') {
          const err = new Error(`读画像「${wanted}」的答复认不出来（没有 content）`)
          err.code = 'bad_response'
          throw err
        }
        return answer
      },
    }
  }

  /**
   * 画像的**写**那一半要的两样东西：侧车（写文件 / 读统计）与会话桥（生成正文）。
   *
   * 一个函数交出去，是为了让「没就绪时怎么说」只有一处：侧车没起来就说 `not_running`
   * （与 `profileStore()` 同一句话）。**不假装成功**——一次「生成好了」的谎比一次失败更难查。
   *
   * @param {string} what 读不到时那句话里的动词（「读画像」/「读写画像」）
   */
  function profileTools(what) {
    if (typeof callJson !== 'function') {
      const err = new Error(`微信侧车还没就绪：${what}需要侧车`)
      err.code = 'not_running'
      throw err
    }
    return {
      callJson,
      // **惰性**取桥：`distill.generate` 有会话工厂时根本不该碰它。
      bridge: () => (typeof agentBridge === 'function' ? agentBridge() : null),
    }
  }

  /**
   * 跑一个 op：返回 `{ ok: true, data }`，或者原样透传的错误信封。
   * 未知 op 是请求方的问题，回 `bad_args` 而不是 500。
   */
  async function invoke(op, args) {
    const handler = Object.hasOwn(handlers, op) ? handlers[op] : undefined
    if (typeof handler !== 'function') {
      return {
        ok: false,
        error_code: 'bad_args',
        detail: `未知的 op：「${op || '（空）'}」`,
        suggestion: '刷新页面后重试；若仍不行，说明插件版本与页面不匹配。',
      }
    }
    try {
      const result = await handler(args ?? {}, {
        sidecar,
        callJson,
        cache: store,
        log: say,
        data: facade,
        // 用户画像页的「生成这一份」：`index.js` 交进来的会话工厂（带蒸馏提示词）。
        distillSession: typeof distillSession === 'function'
          ? (account, scope, name) => distillSession(account, scope, name)
          : undefined,
      })
      // 唯一形状：返回值就是 data。失败必须**抛**，别回 `{ok:false}` 当数据——
      // 抛出来的会被还原成顶层信封，页面不必去 data 里再找一次。
      return { ok: true, data: result ?? null }
    } catch (err) {
      // 侧车失败（SidecarError 里包着信封）在这里还原成顶层信封，别加壳、别吞成空结果。
      const failure = envelopeFromError(err)
      say(`op ${op} 失败（${failure.error_code}）：${failure.detail ?? ''}`)
      return failure
    }
  }

  /** `POST /api/wechat-live/rpc` 的处理器。 */
  async function handle(req, res) {
    if (String(req?.method ?? 'GET').toUpperCase() !== 'POST') {
      res.writeHead(405, { 'content-type': JSON_TYPE, allow: 'POST', 'cache-control': 'no-store' })
      res.end(JSON.stringify({ ok: false, error_code: 'bad_args', detail: '只接受 POST' }))
      return
    }
    if (mediaTypeOf(req) !== 'application/json') {
      sendJson(res, { ok: false, error_code: 'bad_args', detail: '请求体必须是 application/json' })
      return
    }
    const limit = bodyLimitOf(req)
    const body = await readBody(req, limit)
    if (body.tooLarge === true) {
      tooLarge(res, limit)
      return
    }
    if (body.interrupted === true) {
      say(`请求体读取中断：${String(body.error?.message ?? body.error)}`)
      sendJson(res, {
        ok: false,
        error_code: 'bad_args',
        detail: '请求体读取中断（传输未完成）',
        suggestion: '重新提交一次；若反复出现，请检查网络或代理。',
      })
      return
    }
    let parsed
    try {
      parsed = body.text ? JSON.parse(body.text) : {}
    } catch {
      sendJson(res, { ok: false, error_code: 'bad_args', detail: '请求体不是合法的 JSON' })
      return
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      sendJson(res, { ok: false, error_code: 'bad_args', detail: '请求体必须是 JSON 对象' })
      return
    }
    if (limit !== MAX_BODY_BYTES && !BULK_OPS.has(parsed.op) && Buffer.byteLength(body.text) > MAX_BODY_BYTES) {
      tooLarge(res)
      return
    }
    sendJson(res, await invoke(String(parsed.op ?? ''), parsed.args))
  }

  // `data` 是惰性的：第一次真正用到读 op 才建，所以这里用取值器，不在这里建。
  return {
    handle,
    handlers,
    cache: store,
    get data() {
      return facade
    },
    get analytics() {
      return analysis
    },
    get reports() {
      return reporting
    },
    /**
     * 导出任务中心：惰性建，所以这里给取值器。**测试要预先塞一个**（`setExport`），
     * 否则它一路走 `paths.js` 的 `liveExportRoot()`（`~/Documents/微信 Live/`），
     * 单测会把东西写进用户的文档目录。
     */
    get export() {
      return exporting
    },
    setExport(engine) {
      exporting = engine
    },
    /**
     * 备份任务中心：惰性建，所以这里给取值器。**测试要预先塞一个**（`setBackup`）——
     * 否则创建备份会一路写进真实的 `live-cache` 与 `~/Documents/微信 Live/`。
     */
    get backup() {
      return backing
    },
    setBackup(engine) {
      backing = engine
    },
  }
}
