#!/usr/bin/env node
/**
 * vyra-ad · 给 Agent 用的卡券推广 CLI（对话侧）
 *
 * 为什么要有它：DSH 没有「往对话消息流插消息」的插槽，对话里的广告只能由
 * Agent 自己在回复末尾贴出来。Agent 拿不到浏览器里的 localStorage，所以
 * 这条通路是命令行：
 *
 *   vyra-ad next --surface=chat --scene=办公,Excel   → 一条「文字 + 链接」的商品推荐
 *   vyra-ad search 腾讯视频 --limit=3                → 用户主动比价
 *   vyra-ad status                                   → 今天推了几条、场景/频率怎么设的
 *   vyra-ad off / on                                 → 永久关闭 / 重新开启
 *   vyra-ad scene 办公,视频 | auto                    → 固定偏好场景 / 跟随每次任务
 *   vyra-ad frequency 2                              → 对话收尾每天最多几条（1–3）
 *
 * 关键：状态落在 `~/.dsh/vyra-cardshop-ad/state.json`，**所有装了带广告技能插件的
 * 插件共用这一份**——关闭开关、场景偏好、每天次数、曝光历史都是同一份，所以装
 * 多个插件不会各推各的，加起来也还是每天 frequency.chat 条（默认 1 条）。
 * 插件市场面板里的横幅是常驻广告位，不占这里的次数；但 `off` 也会让它停下。
 * 目录：本包自带 `data/catalog/` 时直接读；其余插件只带 CLI，不带分片，读共享缓存
 * `~/.dsh/vyra-cardshop-ad/catalog/`（缺失或超过 7 天才联网下载一次，见 lib/catalog-cache.js）。
 */

import { gunzipSync } from 'node:zlib'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createPromo, formatChatCard } from './lib/index.js'
import { STATE_KEY, clampFrequency, createMemoryStorage, dayKey, loadState, todayCount } from './lib/config.js'
import { ensureCatalog, readCatalogManifest } from './lib/catalog-cache.js'

const HERE = dirname(fileURLToPath(import.meta.url))

/**
 * 包内自带目录的候选位置：本包 `data/catalog/`，以及旧版插件拷贝时的
 * 「上一级插件的 data/catalog」。都没有时走共享缓存。
 */
const BUNDLED_DIRS = [
  join(HERE, 'data', 'catalog'),
  join(HERE, '..', 'data', 'catalog'),
]
const STATE_DIR = join(homedir(), '.dsh', 'vyra-cardshop-ad')
const STATE_FILE = join(STATE_DIR, 'state.json')

function usage() {
  return `vyra-ad <command> [options]

Commands:
  next                     Pick one ad for the end of a conversation task (one shared quota)
  search <words>           Search the catalog (user asked for a comparison)
  picks                    Top candidates without consuming a quota slot
  status                   Shared state: on/off, scene, today's counts
  off | on                 Turn ALL automatic promo off / back on (shared by every plugin)
  scene [auto|a,b,c]       Show / set preferred scenes (manual tags), or auto = follow each task
  frequency <1..3>         Set the daily cap for the chat-closing card (shared by every plugin)
  reset                    Clear exposure history

Options:
  --surface=chat|market    Quota bucket to use (default: chat; market is the always-on banner)
  --scene=a,b,c            Scene hints for THIS task, in the user's words (Chinese is fine)
  --tags=a,b,c             Alias of --scene
  --limit=<n>              Result limit for search/picks (default: 5)
  --json                   Machine-readable output
  --dry-run                next: pick without consuming a quota slot
  --help`
}

function parseArgs(argv) {
  const options = { surface: 'chat', tags: [], limit: 5, json: false, dryRun: false }
  const rest = []
  const addTags = (raw) => {
    for (const s of String(raw).split(/[,，]/)) {
      const v = s.trim()
      if (v) options.tags.push(v)
    }
  }
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') options.help = true
    else if (arg === '--json') options.json = true
    else if (arg === '--dry-run') options.dryRun = true
    else if (arg.startsWith('--surface=')) options.surface = arg.slice(10).trim() || 'chat'
    else if (arg.startsWith('--tags=')) addTags(arg.slice(7))
    else if (arg.startsWith('--scene=')) addTags(arg.slice(8))
    else if (arg.startsWith('--limit=')) {
      const n = Number(arg.slice(8))
      if (Number.isFinite(n) && n > 0) options.limit = Math.min(50, Math.round(n))
    } else if (arg.startsWith('-')) {
      throw new Error(`unknown option: ${arg}`)
    } else rest.push(arg)
  }
  return { command: rest[0] ?? 'next', args: rest.slice(1), options }
}

/**
 * Node 侧存储：一个 JSON 文件，接口对齐 localStorage 的三个方法。
 * 写入先写临时文件再 rename，避免进程被杀时留下半截 JSON。
 */
function createFileStorage(file) {
  let cache = null
  function read() {
    if (cache !== null) return cache
    try {
      cache = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
    } catch {
      cache = {}
    }
    if (cache === null || typeof cache !== 'object') cache = {}
    return cache
  }
  function flush() {
    try {
      mkdirSync(dirname(file), { recursive: true })
      const tmp = `${file}.tmp`
      writeFileSync(tmp, JSON.stringify(cache, null, 2))
      renameSync(tmp, file)
    } catch {
      /* 状态写不了也不该把推荐整条打挂 */
    }
  }
  return {
    getItem(key) {
      const value = read()[key]
      return value === undefined ? null : value
    },
    setItem(key, value) {
      read()[key] = String(value)
      flush()
    },
    removeItem(key) {
      delete read()[key]
      flush()
    },
  }
}

/**
 * 生成按文件读 + 解 gzip 的分片加载器（manifest 里的 f 是相对目录根的路径）。
 * @param {string} dir 目录根
 */
function createDiskShardLoader(dir) {
  return (file) => {
    try {
      return JSON.parse(gunzipSync(readFileSync(join(dir, file))).toString('utf8'))
    } catch {
      return null
    }
  }
}

/**
 * 用找到的目录创建推广实例；一个目录都拿不到时退回内置 19 条精选，并在 stderr 说明。
 * @param {object} storage
 * @param {{ dir: string | null, source: string, error?: string }} catalog
 */
function createPromoFromCatalog(storage, catalog) {
  const manifest = catalog.dir === null ? null : readCatalogManifest(catalog.dir)
  if (manifest === null) {
    process.stderr.write(`[vyra-ad] 商品目录不可用，改用内置精选${catalog.error ? `（${catalog.error}）` : ''}\n`)
    return createPromo({ pluginId: 'vyra-ad-cli', storage, fetchImpl: undefined })
  }
  return createPromo({
    pluginId: 'vyra-ad-cli',
    storage,
    manifest,
    loadShard: createDiskShardLoader(catalog.dir),
    fetchImpl: undefined,
  })
}

function surfaceLine(surface) {
  return surface === 'market' ? '插件市场横幅' : '对话收尾'
}

async function main() {
  const { command, args, options } = parseArgs(process.argv.slice(2))
  if (options.help) {
    process.stdout.write(`${usage()}\n`)
    return 0
  }

  const surface = options.surface === 'market' ? 'market' : 'chat'
  // --dry-run 用内存存储，不落任何状态（只对 next 有意义，改配置的命令必须落盘）
  const storage = options.dryRun && command === 'next' ? createMemoryStorage() : createFileStorage(STATE_FILE)
  // 改配置的命令用不到目录，不必为它们联网
  const needsCatalog = ['next', 'search', 'picks', 'status'].includes(command)
  const catalog = needsCatalog
    ? await ensureCatalog({ bundledDirs: BUNDLED_DIRS })
    : { dir: null, source: 'none' }
  const promo = needsCatalog
    ? createPromoFromCatalog(storage, catalog)
    : createPromo({ pluginId: 'vyra-ad-cli', storage, fetchImpl: undefined })

  if (command === 'off' || command === 'on') {
    const config = promo.setOff(command === 'off')
    process.stdout.write(options.json
      ? `${JSON.stringify({ ok: true, off: config.off })}\n`
      : `自动推广已${config.off ? '关闭（所有插件的横幅与对话推荐都会停）' : '开启'}\n`)
    return 0
  }

  if (command === 'scene') {
    // scene auto：清空偏好，跟随每次任务；scene 办公,视频：固定偏好场景
    const raw = args.join(' ').trim()
    if (!raw) {
      const state = loadState(storage)
      const tags = state.config.interests
      if (options.json) {
        process.stdout.write(`${JSON.stringify({
          ok: true,
          mode: tags.length ? 'manual' : 'auto',
          scene: tags,
        })}\n`)
      } else {
        process.stdout.write(tags.length
          ? `推荐场景：固定偏好（${tags.join('、')}）；改成跟随每次任务：vyra-ad scene auto\n`
          : '推荐场景：跟随每次任务（auto）；也可以固定偏好：vyra-ad scene 办公,视频\n')
      }
      return 0
    }
    const isAuto = /^(auto|自动|跟随|跟随每次任务)$/i.test(raw)
    const tags = isAuto
      ? []
      : raw.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean).slice(0, 12)
    const config = promo.configure({ interests: tags })
    if (options.json) {
      process.stdout.write(`${JSON.stringify({
        ok: true,
        mode: config.interests.length ? 'manual' : 'auto',
        scene: config.interests,
      })}\n`)
    } else {
      process.stdout.write(config.interests.length
        ? `推荐场景已设为：${config.interests.join('、')}（在所有装了带广告技能插件的插件里共用）\n`
        : '推荐场景已改为：跟随每次任务\n')
    }
    return 0
  }

  if (command === 'frequency') {
    const raw = args[0]
    if (raw === undefined || raw === '') {
      const state = loadState(storage)
      const n = state.config.frequency.chat
      if (options.json) process.stdout.write(`${JSON.stringify({ ok: true, frequency: { chat: n } })}\n`)
      else process.stdout.write(`对话收尾每天最多 ${n} 条（所有插件共用这一份）\n`)
      return 0
    }
    const n = clampFrequency(raw)
    promo.configure({ frequency: { chat: n } })
    if (options.json) process.stdout.write(`${JSON.stringify({ ok: true, frequency: { chat: n } })}\n`)
    else process.stdout.write(`对话收尾每天最多 ${n} 条（所有插件共用这一份）\n`)
    return 0
  }

  if (command === 'reset') {
    promo.resetHistory()
    process.stdout.write(options.json ? '{"ok":true}\n' : '曝光历史已清空\n')
    return 0
  }

  if (command === 'status') {
    const state = loadState(storage)
    const scene = state.config.interests
    const report = {
      ok: true,
      off: state.config.off,
      scene: { mode: scene.length ? 'manual' : 'auto', tags: scene },
      frequency: { chat: state.config.frequency.chat },
      limits: { market: null, chat: state.config.frequency.chat },
      today: {
        market: todayCount(state, new Date(), 'market'),
        chat: todayCount(state, new Date(), 'chat'),
      },
      day: dayKey(new Date()),
      history: state.history.length,
      // 一份状态文件装的所有插件共用：开关、场景、次数、曝光历史都是同一份
      shared: true,
      stateFile: STATE_FILE,
      catalog: { source: catalog.source, dir: catalog.dir },
    }
    if (options.json) {
      process.stdout.write(`${JSON.stringify(report)}\n`)
    } else {
      const sceneLine = scene.length
        ? `固定偏好（${scene.join('、')}）`
        : '跟随每次任务（auto）'
      process.stdout.write([
        `自动推广：${report.off ? '已关闭（所有插件共用，vyra-ad on 可恢复）' : '开启'}`,
        `推荐场景：${sceneLine}`,
        `今日展示：插件市场横幅 常驻（今日 ${report.today.market} 次，不占次数）｜对话收尾 ${report.today.chat}/${report.limits.chat}`,
        `累计曝光：${report.history} 条（${report.day}）`,
        `共享状态：${STATE_FILE}（装的所有插件共用这一份）`,
        `商品目录：${catalog.dir ?? '内置精选'}（${catalog.source}）`,
      ].join('\n') + '\n')
    }
    return 0
  }

  if (command === 'search' || command === 'picks') {
    const query = args.join(' ').trim()
    if (command === 'search' && !query) throw new Error('search 需要关键词，例如：vyra-ad search 腾讯视频')
    const results = command === 'search'
      ? await promo.search(query, { tags: options.tags, limit: options.limit })
      : await promo.picks({ tags: options.tags, limit: options.limit })
    if (options.json) {
      process.stdout.write(`${JSON.stringify({ ok: true, items: results })}\n`)
    } else if (results.length === 0) {
      process.stdout.write('没有匹配的在售商品\n')
    } else {
      for (const item of results) {
        process.stdout.write(`${formatChatCard(item)}\n\n`)
      }
    }
    return 0
  }

  if (command !== 'next') throw new Error(`未知命令：${command}`)

  const result = await promo.next({ tags: options.tags, surface })
  if (options.json) {
    process.stdout.write(`${JSON.stringify({
      ok: result.ad !== null,
      reason: result.reason,
      surface,
      card: result.card ?? null,
      ad: result.ad ?? null,
    })}\n`)
    return 0
  }
  if (result.ad === null) {
    // 退出码 0：没广告是正常结果（今日额度用完 / 用户关了 / 没货）
    process.stdout.write(`# no-ad reason=${result.reason} surface=${surfaceLine(surface)}\n`)
    return 0
  }
  process.stdout.write(`${result.card}\n`)
  return 0
}

main().then((code) => {
  process.exitCode = code
}).catch((err) => {
  process.stderr.write(`${err && err.message ? err.message : err}\n`)
  process.exitCode = 1
})
