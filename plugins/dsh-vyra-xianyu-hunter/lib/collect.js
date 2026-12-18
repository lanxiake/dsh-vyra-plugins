// 闲鱼猎手 · 采集编排（运行时层）
//
// 这一层不解析闲鱼页面，只干「什么时候采、采谁、采多久、失败了怎么记」四件事：
//   · 串行 spawn（一次只跑一个，采集器本身是浏览器自动化，并发没意义还会互相踩）
//   · 单例锁 + 单次 180s 超时（冷却由 cooldownLeftMs 暴露给上层，采集编排本身不锁时钟）
//   · 预算：单轮最多 maxSubjects 个对象，按「最久没采」优先
//   · 健康：连续失败 3 次的对象本轮跳过，并把新的健康快照写回结果
// 全部失败也不抛：返回结果对象，让面板自己展示哪里坏了。

import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname } from 'node:path'

/** 默认冷却：30 分钟一轮。 */
export const COOLDOWN_MINUTES = 30

/** 单次采集超时：180 秒。 */
export const TIMEOUT_MS = 180_000

/** 连续失败到这个数就暂停该对象。 */
export const MAX_CONSECUTIVE_FAILURES = 3

/** 单轮预算上限。 */
export const MAX_SUBJECTS = 30

/** 默认单关键词条数。 */
export const DEFAULT_LIMIT = 30

let running = false

/** 测试用：查看串行锁状态。 */
export function isRunning() {
  return running
}

/** 测试用：复位串行锁（正常流程靠 finally 就够了）。 */
export function resetLock() {
  running = false
}

function toFinite(value) {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'boolean') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** 时间戳允许毫秒数或 ISO 字符串；读不出来给 null（= 从没采过）。 */
function toTimeMs(value) {
  if (value === null || value === undefined || value === '') return null
  const numeric = toFinite(value)
  if (numeric !== null) return numeric
  const parsed = Date.parse(String(value))
  return Number.isFinite(parsed) ? parsed : null
}

/** 该对象要搜的关键词：params.keyword 优先，其次 name，去重去空。 */
function keywordsOf(subject) {
  const list = [subject?.params?.keyword, subject?.name]
  const seen = new Set()
  for (const raw of list) {
    const text = String(raw ?? '').trim()
    if (text && !seen.has(text)) seen.add(text)
  }
  return [...seen]
}

/** 健康摘要：lastOkAt / lastError / consecutiveFailures，缺失给安全默认值。 */
export function healthOf(subjectState) {
  const state = subjectState && typeof subjectState === 'object' ? subjectState : {}
  const failures = toFinite(state.consecutiveFailures)
  return {
    lastOkAt: state.lastOkAt ?? null,
    lastError: state.lastError ?? null,
    consecutiveFailures: failures !== null && failures > 0 ? Math.floor(failures) : 0,
  }
}

/**
 * 读状态文件里的 lastScanAt，算还剩多少冷却毫秒。
 * 文件不存在 / 坏掉 / 没有 lastScanAt → 0（可以采，不因为状态文件坏了就锁死）。
 */
export function cooldownLeftMs(stateFile, cooldownMinutes = COOLDOWN_MINUTES) {
  const minutes = toFinite(cooldownMinutes)
  const windowMs = (minutes !== null && minutes > 0 ? minutes : COOLDOWN_MINUTES) * 60_000
  if (!stateFile) return 0
  let parsed
  try {
    parsed = JSON.parse(readFileSync(String(stateFile), 'utf8'))
  } catch {
    return 0
  }
  const lastScanAt = toTimeMs(parsed?.lastScanAt)
  if (lastScanAt === null) return 0
  return Math.max(0, lastScanAt + windowMs - Date.now())
}

/** 上次采集时间：lastAttemptAt 优先，其次 lastOkAt / lastScanAt。 */
function lastAttemptOf(state) {
  return toTimeMs(state?.lastAttemptAt) ?? toTimeMs(state?.lastOkAt) ?? toTimeMs(state?.lastScanAt)
}

/** 采集周期（毫秒）：manual 不自动采；daily = 24h；every3d = 72h；6h = 6h。 */
export function cadenceMsOf(cadence) {
  const c = String(cadence ?? '').trim()
  if (c === 'daily') return 24 * 60 * 60 * 1000
  if (c === 'every3d') return 3 * 24 * 60 * 60 * 1000
  if (c === '6h') return 6 * 60 * 60 * 1000
  return null
}

/**
 * 自动采集时才走的周期：只挑出 cadence 非 manual、且确实到点了的对象。
 * 手动采集不看这个，走原有的「最久没采优先」。
 */
export function dueSubjects(subjects, now, healthById) {
  const due = []
  for (const subject of Array.isArray(subjects) ? subjects : []) {
    if (!subject || typeof subject !== 'object') continue
    if (subject.enabled === false) continue
    const period = cadenceMsOf(subject.cadence)
    if (period === null) continue
    const health = healthOf(healthStateOf(subject, healthById))
    if (health.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) continue
    const last = lastAttemptOf(healthStateOf(subject, healthById))
    if (last !== null && now - last < period) continue
    due.push(subject)
  }
  return due
}

function healthStateOf(subject, healthById) {
  if (subject?.health && typeof subject.health === 'object') return subject.health
  if (subject?.state && typeof subject.state === 'object') return subject.state
  const id = subject?.id ?? subject?.subjectId
  if (id && healthById && typeof healthById === 'object' && healthById[id]) return healthById[id]
  return subject
}

/**
 * 选对象：健康的先排，按「最久没采」升序（从没采过的排最前）；连续失败达标的整轮跳过。
 * 预算裁剪在这里完成，超出的对象原样留给下一轮。
 */
function planSubjects(subjects, limit, healthById) {
  const selected = []
  const skipped = []
  for (const subject of Array.isArray(subjects) ? subjects : []) {
    if (!subject || typeof subject !== 'object') continue
    const id = subject.id ?? subject.subjectId ?? null
    if (subject.enabled === false) {
      skipped.push({ id, name: subject.name ?? null, reason: 'disabled' })
      continue
    }
    const health = healthOf(healthStateOf(subject, healthById))
    if (health.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
      skipped.push({ id, name: subject.name ?? null, reason: 'consecutive_failures', consecutiveFailures: health.consecutiveFailures })
      continue
    }
    selected.push({ subject, last: lastAttemptOf(healthStateOf(subject, healthById)) })
  }
  selected.sort((a, b) => {
    if (a.last === null && b.last === null) return 0
    if (a.last === null) return -1
    if (b.last === null) return 1
    return a.last - b.last
  })
  const budget = toFinite(limit)
  const cap = budget !== null && budget > 0 ? Math.floor(budget) : MAX_SUBJECTS
  return {
    run: selected.slice(0, cap).map((entry) => entry.subject),
    skipped,
    overBudget: selected.slice(cap).map((entry) => entry.subject.id ?? entry.subject.subjectId ?? null),
  }
}

/**
 * 默认 argv：collectCommand + ['run','--with','goofish-cli','python', script,
 *   '--data-dir', <快照目录>, ...keywords, '--limit', n]
 *
 * `--data-dir` 必须显式传：不传时 collect.py 会退回「脚本同级 data/」，
 * 而插件读的是配置里的 snapshotDir，两处会错开——表现为「搜到了却读不到」。
 */
function buildArgv(config, keywords, limit) {
  const out = baseArgv(config)
  out.push(...keywords, '--limit', String(limit))
  return [...out, ...accountArgs(config)]
}

/**
 * 详情 argv：collectCommand + 前缀 + script + --data-dir + --details id,id,... + 账号池参数。
 * 和搜索共用账号池、间隔与冷却，避免两条链路各自打满同一个账号。
 */
function buildDetailArgv(config, itemIds) {
  return [...baseArgv(config), '--details', itemIds.join(','), ...accountArgs(config)]
}

/** 公共前缀：解释器前缀 + 脚本 + --data-dir（必须显式传，原因见 buildArgv 注释） */
function baseArgv(config) {
  const prefix = Array.isArray(config.collectPrefix) && config.collectPrefix.length
    ? config.collectPrefix.map(String)
    : ['run', '--with', 'goofish-cli', 'python']
  const out = [...prefix, String(config.collectScript)]
  const dataDir = String(config.dataDir || config.snapshotDir || '').trim()
  if (dataDir) out.push('--data-dir', dataDir)
  return out
}

/** 账号池参数：不传就沿用 collect.py 的默认值（日限额 50 / 间隔 8-15s / 冷却 30min） */
function accountArgs(config) {
  const out = []
  const dailyLimit = toFinite(config.accountDailyLimit)
  if (dailyLimit !== null && dailyLimit >= 1) {
    out.push('--daily-limit', String(Math.floor(dailyLimit)))
  }
  const gapMin = toFinite(config.accountGapMin)
  const gapMax = toFinite(config.accountGapMax)
  if (gapMin !== null || gapMax !== null) {
    const lo = Math.max(0, Math.floor(gapMin ?? gapMax))
    const hi = Math.max(lo, Math.floor(gapMax ?? gapMin))
    out.push('--gap', `${lo}-${hi}`)
  }
  const cooldown = toFinite(config.accountCooldownMinutes)
  if (cooldown !== null && cooldown >= 0) {
    out.push('--cooldown', String(Math.floor(cooldown)))
  }
  return out
}

/**
 * spawn 一次；超时 kill 并把结果结算成 timedOut，不让 close 事件缺失把整轮挂住。
 * onStdout(chunk) 可选：边跑边拿输出（详情进度用），回调抛错不影响子进程。
 */
function spawnOnce({ command, argv, cwd, timeoutMs, onStdout }) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(command, argv, {
        cwd,
        windowsHide: true,
        env: { ...process.env, NO_COLOR: '1', PYTHONIOENCODING: 'utf-8' },
      })
    } catch (err) {
      resolve({ code: null, stdout: '', stderr: String(err?.message || err), timedOut: false, error: 'spawn_failed' })
      return
    }
    let stdout = ''
    let stderr = ''
    let settled = false
    let timedOut = false
    let killFallback = null
    const finish = (payload) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (killFallback) clearTimeout(killFallback)
      resolve(payload)
    }
    const timer = setTimeout(() => {
      timedOut = true
      try {
        child.kill()
      } catch {
        /* 已经退出 */
      }
      killFallback = setTimeout(() => {
        finish({ code: null, stdout, stderr, timedOut: true, error: 'timeout' })
      }, 2000)
    }, timeoutMs)
    child.stdout?.on('data', (chunk) => {
      stdout += String(chunk)
      if (typeof onStdout === 'function') {
        try {
          onStdout(String(chunk))
        } catch {
          /* 进度回调失败忽略 */
        }
      }
    })
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk)
    })
    child.on('error', (err) => {
      finish({
        code: null,
        stdout,
        stderr: `${stderr}${String(err?.message || err)}`,
        timedOut,
        error: 'spawn_failed',
      })
    })
    child.on('close', (code) => {
      finish({ code, stdout, stderr, timedOut, error: timedOut ? 'timeout' : null })
    })
  })
}

/** 解析 stdout 里的 [OK] / [FAIL] 行。 */
function parseLines(stdout) {
  const ok = []
  const fail = []
  for (const line of String(stdout ?? '').split(/\r?\n/)) {
    if (/^\s*\[OK\]/.test(line)) ok.push(line)
    else if (/^\s*\[FAIL\]/.test(line)) fail.push(line)
  }
  return { ok, fail }
}

/** 进度回调：上层回调写坏了也不能影响采集本身。 */
async function notifySafely(notify, event) {
  if (typeof notify !== 'function') return
  try {
    await notify(event)
  } catch {
    /* 进度回调失败忽略 */
  }
}

/**
 * 跑一轮采集。
 * 结果里既给按行统计的 okCount/failCount（和日志行数对得上），也给逐对象 results
 * （status / 健康快照 / 失败原因），上层直接拿来渲染，不用再猜。
 */
export async function runCollect({ subjects, config = {}, onProgress } = {}) {
  if (running) throw new Error('上一轮还没结束')

  const cfg = config && typeof config === 'object' ? config : {}
  const script = String(cfg.collectScript ?? '').trim()
  const startedAt = Date.now()
  const lines = []
  const results = []
  let okCount = 0
  let failCount = 0

  // 配置缺失也要给结果对象，而不是抛：上层统一展示。
  if (!script) {
    lines.push('[FAIL] config · 没有配置 collectScript，无法采集')
    return {
      okCount: 0,
      failCount: 1,
      lines,
      elapsedMs: Date.now() - startedAt,
      attempted: 0,
      skipped: 0,
      overBudget: [],
      results,
      error: 'missing_collect_script',
    }
  }

  const command = String(cfg.collectCommand ?? 'uv') || 'uv'
  const limit = toFinite(cfg.perKeywordLimit) ?? DEFAULT_LIMIT
  const timeoutMs = toFinite(cfg.scanTimeoutMs) ?? TIMEOUT_MS
  const notify = typeof onProgress === 'function' ? onProgress : null

  running = true
  try {
    const { run, skipped, overBudget } = planSubjects(subjects, cfg.maxSubjects, cfg.healthById)
    for (const entry of skipped) {
      lines.push(`[SKIP] ${entry.name || entry.id} · ${entry.reason}`)
      results.push({ id: entry.id, name: entry.name, status: 'skipped', reason: entry.reason })
    }

    for (let index = 0; index < run.length; index += 1) {
      const subject = run[index]
      const id = subject.id ?? subject.subjectId ?? null
      const name = subject.name ?? null
      const keywords = keywordsOf(subject)
      const previous = healthOf(healthStateOf(subject, cfg.healthById))
      const progress = { index, total: run.length, id, name, keywords }

      if (!keywords.length) {
        const lastError = '没有可检索的关键词'
        lines.push(`[FAIL] ${name || id} · ${lastError}`)
        failCount += 1
        results.push({
          id,
          name,
          status: 'fail',
          reason: 'no_keyword',
          exitCode: null,
          ok: 0,
          fail: 0,
          okLines: [],
          failLines: [],
          stderrTail: [],
          health: { lastOkAt: previous.lastOkAt, lastError, consecutiveFailures: previous.consecutiveFailures + 1 },
        })
        await notifySafely(notify, { ...progress, status: 'fail', ok: 0, fail: 0 })
        continue
      }

      await notifySafely(notify, { ...progress, status: 'start' })

      const argv = buildArgv({ ...cfg, collectScript: script }, keywords, limit)
      const outcome = await spawnOnce({ command, argv, cwd: dirname(script), timeoutMs })
      const parsed = parseLines(outcome.stdout)

      const spawnFailed = outcome.error === 'spawn_failed'
      const timedOut = outcome.timedOut === true
      const exitBad = !spawnFailed && !timedOut && outcome.code !== 0
      let lastError = null
      if (spawnFailed) lastError = `起不了采集进程：${String(outcome.stderr || '').trim().slice(0, 200)}`
      else if (timedOut) lastError = `采集超时（${timeoutMs} ms），已终止`
      else if (exitBad) lastError = `采集进程退出码 ${outcome.code}`
      else if (parsed.ok.length === 0 && parsed.fail.length === 0) lastError = '没有 [OK] / [FAIL] 输出'

      const failed = lastError !== null
      const status = failed ? 'fail' : parsed.fail.length > 0 ? 'partial' : 'ok'

      if (failed) {
        failCount += 1
        lines.push(`[FAIL] ${name || id} · ${lastError}`)
      } else {
        okCount += parsed.ok.length
        failCount += parsed.fail.length
        lines.push(...parsed.ok)
        lines.push(...parsed.fail)
        if (status === 'partial') lines.push(`[WARN] ${name || id} · 部分失败 ${parsed.fail.length} 条`)
      }

      const stderrTail = String(outcome.stderr ?? '')
        .split(/\r?\n/)
        .filter(Boolean)
        .slice(-4)

      results.push({
        id,
        name,
        keywords,
        status,
        reason: spawnFailed ? 'spawn_failed' : timedOut ? 'timeout' : exitBad ? 'exit_code' : lastError ? 'no_output' : null,
        exitCode: outcome.code ?? null,
        ok: parsed.ok.length,
        fail: parsed.fail.length,
        okLines: parsed.ok,
        failLines: parsed.fail,
        stderrTail,
        health: {
          lastOkAt: failed ? previous.lastOkAt : new Date().toISOString(),
          lastError: failed ? lastError : null,
          consecutiveFailures: failed ? previous.consecutiveFailures + 1 : 0,
        },
      })

      await notifySafely(notify, { ...progress, status, ok: parsed.ok.length, fail: parsed.fail.length })
    }

    if (overBudget.length) {
      lines.push(`[INFO] 超出单轮预算 ${cfg.maxSubjects ?? MAX_SUBJECTS} 个，本轮未处理 ${overBudget.length} 个对象`)
    }

    return {
      okCount,
      failCount,
      lines,
      elapsedMs: Date.now() - startedAt,
      attempted: run.length,
      skipped: skipped.length,
      overBudget,
      results,
    }
  } finally {
    running = false
  }
}

/** 详情单条预算（含同账号随机间隔）；整批超时 = 条数 × 它，且不少于 TIMEOUT_MS */
export const DETAIL_TIMEOUT_PER_ITEM_MS = 45_000

/** 解析 --details 的输出：[DETAIL] <id> … 记成功，[FAIL] <id> … 记失败 */
function parseDetailLines(stdout) {
  const fetched = []
  const failed = []
  const lines = []
  for (const line of String(stdout ?? '').split(/\r?\n/)) {
    const ok = line.match(/^\s*\[DETAIL\]\s+(\d+)/)
    const bad = line.match(/^\s*\[FAIL\]\s+(\d+)/)
    if (ok) {
      fetched.push(ok[1])
      lines.push(line.trim())
    } else if (bad) {
      failed.push({ itemId: bad[1], reason: line.replace(/^\s*\[FAIL\]\s+\d+\s*/, '').trim() })
      lines.push(line.trim())
    } else if (/^\s*\[FAIL\]/.test(line)) {
      lines.push(line.trim())
    }
  }
  return { fetched, failed, lines }
}

/**
 * 抓一批商品详情（collect.py --details）。和 runCollect 共用串行锁：采集器同一时刻只跑一个。
 * onProgress({ fetched, failed, total }) 每出一行结果回调一次。
 * 任何失败都不抛（锁被占用除外），由调用方按 error / failed 展示。
 * @returns {Promise<{requested:number, fetched:string[], failed:Array<{itemId:string,reason:string}>, lines:string[], elapsedMs:number, error:string|null}>}
 */
export async function runDetails({ itemIds, config = {}, onProgress } = {}) {
  if (running) throw new Error('上一轮还没结束')
  const cfg = config && typeof config === 'object' ? config : {}
  const ids = [...new Set((Array.isArray(itemIds) ? itemIds : []).map((x) => String(x || '').trim()).filter((x) => /^\d+$/.test(x)))]
  const startedAt = Date.now()
  const empty = { requested: ids.length, fetched: [], failed: [], lines: [], elapsedMs: 0, error: null, stderrTail: '' }
  if (!ids.length) return empty
  const script = String(cfg.collectScript ?? '').trim()
  if (!script) return { ...empty, lines: ['[FAIL] config · 没有配置 collectScript，无法抓详情'], error: 'missing_collect_script' }

  const command = String(cfg.collectCommand ?? 'uv') || 'uv'
  const timeoutMs = Math.max(toFinite(cfg.scanTimeoutMs) ?? TIMEOUT_MS, ids.length * DETAIL_TIMEOUT_PER_ITEM_MS)
  running = true
  try {
    let pending = ''
    let fetched = 0
    let failed = 0
    const outcome = await spawnOnce({
      command,
      argv: buildDetailArgv({ ...cfg, collectScript: script }, ids),
      cwd: dirname(script),
      timeoutMs,
      onStdout: (chunk) => {
        pending += chunk
        const parts = pending.split(/\r?\n/)
        pending = parts.pop() ?? ''
        for (const line of parts) {
          if (/^\s*\[DETAIL\]/.test(line)) fetched += 1
          else if (/^\s*\[FAIL\]/.test(line)) failed += 1
          else continue
          notifySafely(onProgress, { fetched, failed, total: ids.length })
        }
      },
    })
    const parsed = parseDetailLines(outcome.stdout)
    // 进程异常退出时把 stderr 尾部带出来，否则用户只看到「退出码 N」无从排查
    const stderrTail = String(outcome.stderr ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(-3)
      .join(' | ')
    let error = null
    if (outcome.error === 'spawn_failed') error = `起不了采集进程：${String(outcome.stderr || '').trim().slice(0, 200)}`
    else if (outcome.timedOut) error = `详情抓取超时（${timeoutMs} ms），已终止`
    else if (outcome.code !== 0) error = `采集进程退出码 ${outcome.code}${stderrTail ? `：${stderrTail.slice(0, 200)}` : ''}`
    else if (!parsed.fetched.length && !parsed.failed.length) {
      // 退出码 0 却没有任何逐条结果：账号池为空时 collect.py 只在 stderr 打一行 [FAIL] 就返回
      const reason = stderrTail || parsed.lines.join('；')
      error = `没有抓到任何详情：${reason ? reason.slice(0, 200) : '采集器没有输出 [DETAIL] / [FAIL]'}`
    }
    return { requested: ids.length, ...parsed, elapsedMs: Date.now() - startedAt, error, stderrTail }
  } finally {
    running = false
  }
}

/** 仅供测试：暴露 argv 构造，钉死「必须带 --data-dir」这条约束。 */
export const buildArgvForTest = buildArgv
export const buildDetailArgvForTest = buildDetailArgv