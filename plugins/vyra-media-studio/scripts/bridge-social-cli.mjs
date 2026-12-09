#!/usr/bin/env node
/**
 * Bridge: dsh-social-collector's CLIs → the rows this plugin's `cli` source reads.
 *
 * The collector skills speak a task protocol (`submit` → `query` → `export`) and
 * answer with their own field names. A `cli` source in this plugin wants one
 * JSON array of `{ title, url, platform, stats, postedAt }` on stdout. Neither
 * side should learn the other's shape, so the translation lives here.
 *
 * Usage:
 *
 * ```
 * node scripts/bridge-social-cli.mjs --keyword "周报" --count 20 --skill xhs-search
 * ```
 *
 * `--skill` is one of the collector's skill ids (`xhs-search`, `dy-search`,
 * `b-search`, …). `--ai-entry` defaults to `dsh` because the platform rejects
 * calls that do not identify the client from the second call on.
 *
 * Print nothing but JSON on stdout: this script's stdout *is* the data channel,
 * and one stray log line makes the whole run look like a parse failure. All
 * diagnostics go to stderr.
 */

import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))

/** Where the collector skills live when installed through this repo. */
const DEFAULT_ROOT = join(homedir(), '.dsh', 'local-plugins', 'dsh-social-collector', 'skills')

/** Which platform a skill id belongs to, for the row's `platform` field. */
const PLATFORM_OF = {
  xhs: '小红书',
  dy: '抖音',
  ks: '快手',
  b: 'B站',
  wb: '微博',
  zhihu: '知乎',
  tieba: '贴吧',
  wx: '微信',
}

/** Read `--name value` pairs. A flag with no value is `true`. */
function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (!token.startsWith('--')) continue
    const key = token.slice(2)
    const next = argv[i + 1]
    if (next === undefined || next.startsWith('--')) {
      out[key] = true
    } else {
      out[key] = next
      i += 1
    }
  }
  return out
}

/** The first number in a value like "1.2万" or "1,234" → 12000 / 1234. */
export function toCount(value) {
  if (value === undefined || value === null || value === '') return undefined
  const text = String(value).trim().replace(/,/g, '')
  const wan = /^([\d.]+)\s*万$/.exec(text)
  if (wan) return Math.round(Number(wan[1]) * 10_000)
  const yi = /^([\d.]+)\s*亿$/.exec(text)
  if (yi) return Math.round(Number(yi[1]) * 100_000_000)
  const num = Number(text)
  return Number.isFinite(num) ? num : undefined
}

/** The platform label for a skill id such as `xhs-search`. */
export function platformOf(skill) {
  const prefix = String(skill ?? '').split('-')[0]
  return PLATFORM_OF[prefix] ?? ''
}

/**
 * Pick the array of items out of whatever the CLI printed.
 *
 * The collector wraps results in a task envelope (`{ ok, data: { items: [...] } }`
 * in some versions, `{ result: { list: [...] } }` in others). Rather than pin a
 * version, this walks the object looking for the first array of objects — which
 * is the only thing this bridge can use anyway.
 */
export function findItems(payload) {
  if (Array.isArray(payload)) return payload
  if (!payload || typeof payload !== 'object') return []

  const preferred = ['items', 'list', 'notes', 'videos', 'results', 'data', 'result']
  for (const key of preferred) {
    const value = payload[key]
    if (Array.isArray(value)) return value
    if (value && typeof value === 'object') {
      const nested = findItems(value)
      if (nested.length > 0) return nested
    }
  }
  // Last resort: any array of objects anywhere one level down.
  for (const value of Object.values(payload)) {
    if (Array.isArray(value) && value.length > 0 && typeof value[0] === 'object') return value
  }
  return []
}

/** One collector item as one row this plugin understands. */
export function toRow(item, skill) {
  const platform = item.platform || platformOf(skill)
  const url = item.note_url || item.url || item.share_url || item.link || ''
  const title = item.title || item.desc || item.content || item.name || url
  const stats = {
    likes: toCount(item.liked_count ?? item.like_count ?? item.digg_count ?? item.likes),
    comments: toCount(item.comment_count ?? item.comments),
    saves: toCount(item.collected_count ?? item.collect_count ?? item.saves),
    shares: toCount(item.share_count ?? item.shares),
    views: toCount(item.play_count ?? item.view_count ?? item.views),
  }
  const clean = Object.fromEntries(Object.entries(stats).filter(([, value]) => value !== undefined))

  return {
    title: String(title).slice(0, 200),
    url,
    platform,
    excerpt: String(item.desc ?? item.content ?? '').slice(0, 400),
    author: item.nickname || item.author || item.user_name || '',
    postedAt: item.publish_time || item.create_time || null,
    stats: Object.keys(clean).length > 0 ? clean : undefined,
  }
}

function fail(message, code = 1) {
  process.stderr.write(`${message}\n`)
  process.exit(code)
}

/**
 * Run one collection.
 *
 * Wrapped rather than top-level so the mapping helpers above can be imported by
 * a test without the import firing a real network call.
 */
export function main(argvIn = process.argv.slice(2)) {
  const args = parseArgs(argvIn)
  const keyword = String(args.keyword ?? '').trim()
  if (!keyword) fail('缺少 --keyword：这个桥接脚本要一个搜索词', 2)

  const skill = String(args.skill ?? 'xhs-search')
  const count = Math.max(1, Math.min(500, Number(args.count ?? 20) || 20))
  const aiEntry = String(args['ai-entry'] ?? 'dsh')
  const root = String(args.root ?? DEFAULT_ROOT)
  const cliPath = join(root, skill, 'cli.js')

  if (!existsSync(cliPath)) {
    fail(`找不到 ${skill} 的 CLI：${cliPath}\n装好 dsh-social-collector 之后这个路径才存在`, 3)
  }

  // `submit --wait` blocks until the platform's browser node finishes, which the
  // skill documents as 3–5 minutes. The timeout is larger than that on purpose:
  // cutting it off at the documented average would fail every slow run.
  const waitSeconds = Number(args.timeout ?? 600) || 600
  const argv = [
    cliPath,
    'submit',
    '--keyword', keyword,
    '--count', String(count),
    '--wait',
    '--timeout', String(waitSeconds),
    '--skill-name', skill,
    '--ai-entry', aiEntry,
  ]

  let stdout
  try {
    stdout = execFileSync(process.execPath, argv, {
      encoding: 'utf8',
      timeout: (waitSeconds + 60) * 1000,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    })
  } catch (error) {
    const detail = String(error?.stdout ?? '').trim() || String(error?.stderr ?? '').trim() || error?.message
    fail(`采集没跑成：${detail.slice(0, 500)}`, 4)
  }

  let payload
  try {
    payload = JSON.parse(String(stdout).trim())
  } catch {
    fail(`CLI 的输出不是 JSON，前 300 字：${String(stdout).slice(0, 300)}`, 5)
  }

  if (payload && payload.ok === false) {
    fail(`采集被拒绝：${payload.message ?? payload.code ?? '未知原因'}`, 6)
  }

  const rows = findItems(payload).map((item) => toRow(item, skill)).filter((row) => row.url || row.title)
  // The only thing on stdout.
  process.stdout.write(JSON.stringify(rows))
}

// Only when run as a script; an import (a test) must not collect anything.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
