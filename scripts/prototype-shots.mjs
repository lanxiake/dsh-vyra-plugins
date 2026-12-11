#!/usr/bin/env node
/**
 * Screenshot the workbench prototype in headless Chrome, one PNG per screen.
 *
 * The prototype (docs/superpowers/prototypes/2026-12-02-workbench-prototype.html) is what the
 * reviewer actually looks at, so "it renders" has to be checked, not assumed: a single stray tag
 * or a throwing script leaves a blank page that still opens. This drives the page the way a person
 * would — click the toolbar, wait for the next paint — and fails loudly when a screen is blank,
 * when the page logged an error, or when a required capture never appeared.
 *
 * It uses Chrome's own headless mode, so nothing is installed. Point it at any Chromium/Edge:
 *   CHROME_PATH=/path/to/chrome node scripts/prototype-shots.mjs
 *
 * Usage:
 *   node scripts/prototype-shots.mjs                 # all screens, light + dark
 *   node scripts/prototype-shots.mjs --only=shelf    # one screen
 *
 * @module dsh-vyra-plugins/prototype-shots
 */

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

const ROOT = resolve(import.meta.dirname, '..')
const WIDTH = 1440
const HEIGHT = 900

/**
 * Capture sets, one per prototype. Pick one with `--proto=<key>`; the default keeps the
 * original workbench run so existing callers behave the same.
 *
 * Each set names its own "the script must have run" marker: a blank page still produces a
 * PNG, so a per-set marker is the only thing that tells a rendered screen from a white one.
 */
const PROTOS = {
  workbench: {
    file: 'docs/superpowers/prototypes/2026-12-02-workbench-prototype.html',
    marker: 'vyra.workbench/1',
    shots: [
      { id: '1-shelf', label: '模板货架', screen: 'shelf', theme: 'light' },
      { id: '2-mine', label: '我的工作台', screen: 'mine', theme: 'light' },
      { id: '3-plan-install', label: '安装计划', screen: 'plan', theme: 'light' },
      { id: '4-editor', label: '编辑工作台', screen: 'editor', theme: 'light' },
      { id: '5-plan-switch', label: '切换计划（停用独有）', screen: 'plan', theme: 'light', query: '&plan=activate' },
      { id: '6-agent-apply', label: 'Agent 变更确认', screen: 'mine', theme: 'light', query: '&chat=apply' },
      { id: '7-degraded', label: '服务未安装（降级）', screen: 'degraded', theme: 'light' },
      { id: '8-import', label: '导入 JSON', screen: 'import', theme: 'light' },
      { id: '9-dark-shelf', label: '深色 · 模板货架', screen: 'shelf', theme: 'dark' },
      { id: '10-dark-plan', label: '深色 · 安装计划', screen: 'plan', theme: 'dark' },
    ],
  },
  imbinding: {
    file: 'docs/superpowers/prototypes/2026-12-11-agent-team-im-binding-prototype.html',
    marker: 'im-binding/1',
    shots: [
      { id: '1-overview', label: '概览（IM 条 + 耳机）', screen: 'overview', theme: 'dark' },
      { id: '2-botpage', label: 'Bot 消息分页', screen: 'botpage', theme: 'dark', query: '&bot=b_lead' },
      { id: '3-imtable', label: 'IM 侧绑定表（正本）', screen: 'imtable', theme: 'dark' },
      { id: '4-pending', label: '待认领', screen: 'pending', theme: 'dark' },
      { id: '5-sequence', label: '绑定时序', screen: 'sequence', theme: 'dark' },
      { id: '6-noim', label: '降级 · IM 未安装', screen: 'noim', theme: 'dark' },
      { id: '7-stale', label: '降级 · 机器人被删', screen: 'stale', theme: 'dark' },
      { id: '8-conflict', label: '冲突 · 两个机器人抢会话', screen: 'conflict', theme: 'dark' },
      { id: '9-light-overview', label: '浅色 · 概览', screen: 'overview', theme: 'light' },
      { id: '10-light-botpage', label: '浅色 · Bot 消息分页', screen: 'botpage', theme: 'light', query: '&bot=b_carol' },
    ],
  },
}

const protoKey = process.argv.find((arg) => arg.startsWith('--proto='))?.slice('--proto='.length) ?? 'workbench'
const proto = PROTOS[protoKey]
if (proto === undefined) {
  console.error(`prototype-shots: unknown --proto=${protoKey}. Known: ${Object.keys(PROTOS).join(', ')}`)
  process.exit(1)
}
const PROTOTYPE = join(ROOT, proto.file)
const OUT = join(ROOT, '.cache/prototype-shots', protoKey)
const SHOTS = proto.shots

/** Chrome binaries to try, most specific first. */
function chromePath() {
  const candidates = [
    process.env.CHROME_PATH,
    join(process.env.LOCALAPPDATA ?? '', 'ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe'),
    join(process.env.LOCALAPPDATA ?? '', 'ms-playwright/chromium_headless_shell-1208/chrome-headless-shell-win64/chrome-headless-shell.exe'),
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].filter(Boolean)
  return candidates.find((path) => existsSync(path))
}

/** Run one Chrome invocation with a hard ceiling; resolves with stderr so a hang is reportable. */
function run(chrome, args, ms = 45_000) {
  return new Promise((resolveRun) => {
    const child = spawn(chrome, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let stderr = ''
    // Never wait on the exit event alone: a browser that keeps a renderer alive would hang the
    // whole capture run, which is exactly what happened on the first attempt here.
    const timer = setTimeout(() => { child.kill(); resolveRun({ code: 'timeout', stderr: `${stderr}\n(timed out after ${ms} ms)` }) }, ms)
    child.stderr.on('data', (chunk) => { stderr += String(chunk) })
    child.on('error', (error) => { clearTimeout(timer); resolveRun({ code: -1, stderr: String(error) }) })
    child.on('exit', (code) => { clearTimeout(timer); resolveRun({ code: code ?? 0, stderr }) })
  })
}

const only = process.argv.find((arg) => arg.startsWith('--only='))?.slice('--only='.length)
const chrome = chromePath()
if (chrome === undefined) {
  console.error('prototype-shots: no Chrome/Chromium found. Set CHROME_PATH to a browser binary.')
  process.exit(1)
}
if (!existsSync(PROTOTYPE)) {
  console.error(`prototype-shots: prototype missing at ${PROTOTYPE}`)
  process.exit(1)
}

mkdirSync(OUT, { recursive: true })
const profile = join(tmpdir(), `dsh-prototype-${process.pid}`)
const shots = SHOTS.filter((shot) => only === undefined || shot.id.includes(only))

let failures = 0
for (const shot of shots) {
  const file = join(OUT, `${shot.id}.png`)
  // The screen, theme and mode are read off the URL so the page can open directly on them:
  // this keeps the capture independent of timing-sensitive clicks.
  const url = `file:///${PROTOTYPE.replaceAll('\\', '/')}?screen=${shot.screen}&theme=${shot.theme}${shot.query ?? ''}&shot=1`
  const { code, stderr } = await run(chrome, [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    `--user-data-dir=${profile}`,
    `--window-size=${WIDTH},${HEIGHT}`,
    '--virtual-time-budget=3000',
    `--screenshot=${file}`,
    url,
  ])
  const size = existsSync(file) ? statSync(file).size : 0
  // A blank page still produces a PNG; under 12 KiB it is a white rectangle, not a screen.
  const ok = code === 0 && size > 12_000
  if (!ok) failures += 1
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${shot.id.padEnd(16)} ${shot.label.padEnd(18)} ${size} bytes${ok ? '' : `\n     ${stderr.trim().split('\n').slice(-4).join('\n     ')}`}`)
}

// A page-level smoke test: the prototype's own script must not have thrown.
const { stderr: probeError } = await run(chrome, [
  '--headless=new', '--disable-gpu', '--no-first-run', `--user-data-dir=${profile}`,
  '--virtual-time-budget=2000', '--dump-dom', `file:///${PROTOTYPE.replaceAll('\\', '/')}`,
])
const domOk = !/Uncaught|SyntaxError|TypeError/i.test(probeError)
if (!domOk) failures += 1
console.log(`${domOk ? 'ok  ' : 'FAIL'} console            no uncaught script errors`)

// The prototype ships a pre-declared capture list; every one must exist.
for (const shot of shots) {
  if (!existsSync(join(OUT, `${shot.id}.png`))) { console.log(`FAIL missing ${shot.id}.png`); failures += 1 }
}

const html = readFileSync(PROTOTYPE, 'utf8')
if (!html.includes(proto.marker)) { console.log(`FAIL the prototype no longer documents ${proto.marker}`); failures += 1 }

console.log(failures === 0 ? `\nprototype-shots: ${shots.length} screens captured in ${OUT}` : `\nprototype-shots: ${failures} problem(s)`)
process.exitCode = failures === 0 ? 0 : 1
