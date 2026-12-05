/**
 * 结构化运行日志：把关键链路写成 **NDJSON 文件**，便于事后自查与排障。
 *
 * ## 为什么是文件，而不是 `console.log`
 *
 * 1. **宿主会吞掉控制台**：`ctx.logger` 在 Electron 里走的是 devtools 缓冲，用户看不到、
 *    我也拿不到；而"为什么这条消息没被回复"这种问题恰好要**跨进程、跨时间**看。
 * 2. **要能自己读**：日志是 NDJSON（一行一个 JSON 对象），`grep` / `jq` / 直接读都行，
 *    不需要一个专门的解析器。
 * 3. **要有身份**：每行带 `pid` / `ts` / `lvl` / `ev`（事件名）/ 上下文（`team` / `agent`
 *    / `task` / `work`）。没有上下文的日志等于没有日志。
 *
 * ## 落在哪
 *
 * `<root>/logs/agent-team.log`（`root` = `$DSH_HOME/agent-team`）。
 * 与数据同根，删数据时一起走；同时**不进** `teams/` `bots/` 这类"业务目录"，
 * 不会被扫描当成脏数据（`listTeams` 只认 `.json`，`listBots` 同理）。
 *
 * ## 三条纪律
 *
 * 1. **永不抛**：日志失败绝不能影响业务。整个 `write` 包在 try/catch 里。
 * 2. **不阻塞**：用 `appendFile`（异步、追加）。调用方**不 await** —— 业务不该等磁盘。
 * 3. **有界**：单文件超过 `MAX_BYTES` 就滚成 `.1`（只保留一份旧档），
 *    否则一个跑几个月的团队能把日志写成几百 MB。
 *
 * ## 脱敏
 *
 * 人设 / 任务正文 / 群消息都是**用户数据**。默认只记**长度与摘要**（`textLen` +
 * 前 80 字），完整正文需要 `config.logBodies: true` 才记。日志泄露用户内容比没有日志更糟。
 *
 * ## 开关
 *
 * | 配置 | 默认 | 含义 |
 * |---|---|---|
 * | `config.log` | `true` | `false` = 完全关闭（一个字节都不写） |
 * | `config.logLevel` | `'info'` | `'debug'` 记录更多（含每次派单判定细节） |
 * | `config.logBodies` | `false` | `true` 时记录正文前 1000 字 |
 *
 * @module dsh-vyra-agent-team/log
 */
import { appendFile, mkdir, open, rename, stat } from 'node:fs/promises'
import { join } from 'node:path'

/** 日志子目录名。 */
const LOG_DIR = 'logs'
/** 日志文件名。 */
const LOG_FILE = 'agent-team.log'
/** 单文件上限：超过就滚成 `.1`（只留一份旧档）。4 MB ≈ 三万行，够查一次事故。 */
export const MAX_BYTES = 4 * 1024 * 1024
/** 默认记多少正文（字符）。 */
const BODY_PREVIEW = 80
/** `logBodies: true` 时记多少（字符）。 */
const BODY_FULL = 1000

/**
 * 日志级别 → 数值。数字越大越啰嗦，`level` 小于等于当前阈值才写。
 * @type {Readonly<Record<string, number>>}
 */
export const LEVELS = Object.freeze({ error: 0, warn: 1, info: 2, debug: 3 })

const filled = (value) => typeof value === 'string' && value.trim() !== ''
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * 值 → 可序列化的简短形式。
 *
 * 只做三件事：函数变名字、Error 变 `message`、超长字符串截断。
 * **不**展开对象（调用方给的上下文都是一层扁平值，展开了会让日志变成噪音）。
 *
 * @param {unknown} value
 * @param {number} max
 * @returns {unknown}
 */
function slim(value, max) {
  if (value === undefined) return null
  if (typeof value === 'function') return '[fn]'
  if (value instanceof Error) return value.message
  // 截断后的**总长**不超过 max（含省略号）：调用方拿它当"最多这么多字"来估行宽与体积。
  if (typeof value === 'string') {
    if (value.length <= max) return value
    const mark = '…'
    return `${value.slice(0, Math.max(0, max - mark.length))}${mark}`
  }
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value
  if (Array.isArray(value)) return value.length <= 12 ? value.map((item) => slim(item, max)) : `[${value.length} items]`
  // 一层对象：展平成 `k=v` 串。日志里出现 `[object]` 等于这条上下文白记了
  // （`materialize.commit` 的 `model` 就吃过这个亏）。
  if (isRecord(value)) {
    const entries = Object.entries(value).slice(0, 8).map(([key, item]) => `${key}=${slim(item, max)}`)
    return entries.length === 0 ? '{}' : entries.join(',')
  }
  return '[object]'
}

/**
 * 造一个日志写入器。
 *
 * @param {object} input
 * @param {string} input.root - 数据根目录（日志落在它下面的 `logs/`）。
 * @param {boolean} [input.enabled] - `false` 时所有写入变成空操作。
 * @param {string} [input.level] - `error|warn|info|debug`，缺省 `info`。
 * @param {boolean} [input.bodies] - 是否记录正文。
 * @param {(message: string) => void} [input.onError] - 写日志失败时要不要告警（**只告警一次**）。
 * @param {() => number} [input.now] - 时钟（测试接缝）。
 * @returns {{
 *   path: string,
 *   enabled: boolean,
 *   level: string,
 *   child: (context: object) => object,
 *   log: (level: string, event: string, context?: object) => void,
 *   flush: () => Promise<void>,
 * }}
 */
export function createLog({ root, enabled = true, level = 'info', bodies = false, onError, now = Date.now } = {}) {
  const path = filled(root) ? join(root, LOG_DIR, LOG_FILE) : ''
  const threshold = LEVELS[level] ?? LEVELS.info
  /** 在途写入的计数与最后一条 promise —— `flush()` 用它们判断"写完了没有"。 */
  let inFlight = 0
  let tail = Promise.resolve()
  let warned = false
  /**
   * 已写字节数。
   *
   * **首次写入前必须 `stat` 一次拿到已有文件大小**：否则重启之后 `bytes` 从 0 起算，
   * 一个已经 3 MB 的日志要再写满 4 MB 才会滚 —— 中途可能长到 7 MB。
   */
  let bytes = 0
  let sized = false
  let rolling = false

  const warnOnce = (message) => {
    if (warned) return
    warned = true
    try {
      if (typeof onError === 'function') onError(message)
    } catch {
      // 告警本身失败就算了。
    }
  }

  /**
   * 写一行。**同步返回**，真正的 IO 排队在 `tail` 上。
   *
   * 为什么不用 `await`：调用点在派单 / 投递 / 群聊的热路径上，等一次磁盘会让"1 秒内回话"
   * 变成"1 秒 + 几次 fsync"。日志是观测，不该改变被观测者。
   */
  const write = (line) => {
    inFlight += 1
    tail = tail
      .then(async () => {
        if (path === '') return
        // 惰性建目录：第一次写才建，避免"装上了但没人用"也留下空目录。
        await mkdir(join(root, LOG_DIR), { recursive: true })
        if (!sized) {
          sized = true
          try {
            bytes = (await stat(path)).size
          } catch {
            bytes = 0
          }
        }
        if (bytes >= MAX_BYTES && !rolling) {
          rolling = true
          try {
            await rename(path, `${path}.1`)
          } catch {
            // 没有旧档 / 被占用：继续往原文件写，下次再试。
          }
          bytes = 0
          rolling = false
        }
        await appendFile(path, line, 'utf8')
        bytes += Buffer.byteLength(line, 'utf8')
      })
      .catch((error) => {
        warnOnce(`写运行日志失败（${String(error?.message ?? error)}）：后续不再提示`)
      })
      .finally(() => {
        inFlight -= 1
      })
    return tail
  }

  /**
   * 记一条。`level` 低于阈值时**什么也不做**（连字符串都不拼）。
   *
   * @param {'error'|'warn'|'info'|'debug'} lvl
   * @param {string} event - 稳定的事件名（`dispatch.claim` 这类，便于 grep）
   * @param {object} [context] - 一层扁平上下文
   * @returns {void}
   */
  const log = (lvl, event, context = {}) => {
    if (enabled !== true || path === '') return
    const level = LEVELS[lvl] ?? LEVELS.info
    if (level > threshold) return
    const body = isRecord(context) ? { ...context } : {}
    // 正文统一走同一个截断策略：`text` / `body` / `persona` 三个键名。
    const cap = bodies ? BODY_FULL : BODY_PREVIEW
    for (const key of ['text', 'body', 'persona', 'subject']) {
      if (body[key] === undefined || body[key] === null) continue
      const raw = typeof body[key] === 'string' ? body[key] : ''
      // 不记正文时只给长度 + 前 N 字：长度本身已经是排障的关键信息（空串 vs 长文）。
      body[`${key}Len`] = raw.length
      body[key] = slim(raw, cap)
    }
    const row = {
      ts: now(),
      pid: process.pid,
      lvl,
      ev: String(event),
      ...Object.fromEntries(Object.entries(body).map(([key, value]) => [key, slim(value, 200)])),
    }
    let line
    try {
      line = `${JSON.stringify(row)}\n`
    } catch {
      line = `${JSON.stringify({ ts: now(), pid: process.pid, lvl, ev: String(event), _unserializable: true })}\n`
    }
    void write(line)
  }

  return {
    path,
    enabled: enabled === true && path !== '',
    level,
    /**
     * 带固定上下文的子记录器（`child({ team })` 之后每条都自动带上团队 id）。
     * 不复制 IO：所有子记录器共用同一个队列。
     */
    child(context) {
      const base = isRecord(context) ? context : {}
      return {
        path,
        enabled: enabled === true && path !== '',
        level,
        log: (lvl, event, extra = {}) => log(lvl, event, { ...base, ...(isRecord(extra) ? extra : {}) }),
        child: (more) => createLog({ root, enabled, level, bodies, onError, now }).child({ ...base, ...(isRecord(more) ? more : {}) }),
        flush: () => flush(),
      }
    },
    log,
    /** 等所有在途写入落盘（卸载 / 测试用）。 */
    flush: async () => {
      await tail
    },
  }
}

/**
 * 读日志尾部（自查用：`node -e` 或面板诊断）。
 *
 * 读取失败一律返回空数组 —— 诊断工具本身的失败不该再抛一次。
 *
 * @param {string} root - 数据根目录。
 * @param {{ lines?: number, level?: string, event?: string }} [options]
 * @returns {Promise<object[]>} 解析成功的行（坏行跳过）。
 */
export async function readLogTail(root, options = {}) {
  const wanted = Number.isInteger(options.lines) && options.lines > 0 ? options.lines : 50
  const path = join(root, LOG_DIR, LOG_FILE)
  let text
  try {
    const info = await stat(path)
    // 只读尾部这么多个字节：日志可能有 4 MB，全读进来没必要。
    const handle = await open(path, 'r')
    try {
      const start = Math.max(0, info.size - Math.max(64 * 1024, wanted * 400))
      const buffer = Buffer.alloc(info.size - start)
      await handle.read(buffer, 0, buffer.length, start)
      text = buffer.toString('utf8')
    } finally {
      await handle.close()
    }
  } catch {
    return []
  }
  const minLevel = options.level === undefined ? -1 : (LEVELS[options.level] ?? -1)
  const rows = []
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    try {
      const row = JSON.parse(line)
      if (options.event !== undefined && row.ev !== options.event) continue
      if (minLevel >= 0 && (LEVELS[row.lvl] ?? 2) > minLevel) continue
      rows.push(row)
    } catch {
      // 半行（正在写）或坏行：跳过。
    }
  }
  return rows.slice(-wanted)
}