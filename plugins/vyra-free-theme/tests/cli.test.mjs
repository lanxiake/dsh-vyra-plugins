import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkTmpDir, OFFICIAL_PACKS } from './helpers.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const cliPath = resolve(here, '..', 'src', 'cli.ts')
const tsxUrl = import.meta.resolve('tsx')
const pkg = JSON.parse(readFileSync(resolve(here, '..', 'package.json'), 'utf8'))

/** Run `vft` against an isolated DSH_HOME (profile: web → <home>/dsh-vyra-free-theme). */
function run(args, { home }) {
  return spawnSync(process.execPath, ['--import', tsxUrl, cliPath, ...args], {
    cwd: home,
    env: { ...process.env, DSH_HOME: home, NO_COLOR: '1' },
    encoding: 'utf8',
    timeout: 60_000,
  })
}

function stateFile(home) {
  return join(home, 'dsh-vyra-free-theme', 'state.json')
}

test('--help and --version', () => {
  const home = mkTmpDir()
  const help = run(['--help'], { home })
  assert.equal(help.status, 0, help.stderr)
  assert.match(help.stdout, /vft .* — Vyra/)
  assert.match(help.stdout, /apply <id\|mood:calm>/)
  const version = run(['--version'], { home })
  assert.equal(version.status, 0)
  assert.equal(version.stdout.trim(), pkg.version)
})

test('list --json shows the 4 curated packs + 2 modes with the default active before any state exists', () => {
  const home = mkTmpDir()
  const r = run(['list', '--json'], { home })
  assert.equal(r.status, 0, r.stderr)
  const data = JSON.parse(r.stdout)
  assert.equal(data.packs.length, 6)
  assert.equal(data.active, 'official.ripple')
  assert.equal(data.packs.filter(p => p.builtin).length, 4)
  assert.deepEqual(data.packs.filter(p => p.special).map(p => p.id).sort(), ['auto.wallpaper', 'official.native'])

  const human = run(['current'], { home })
  assert.equal(human.status, 0)
  assert.match(human.stdout, /当前主题：official\.ripple/)
  assert.match(human.stdout, /雨夜窗台/, 'fresh install defaults to the rain-window video wallpaper')
})

test('apply <id> switches, locks for 60 minutes and writes state under DSH_HOME', () => {
  const home = mkTmpDir()
  const r = run(['apply', 'official.cinnabar', '--json'], { home })
  assert.equal(r.status, 0, r.stderr)
  const data = JSON.parse(r.stdout)
  assert.equal(data.from, 'official.ripple')
  assert.equal(data.to, 'official.cinnabar')
  assert.equal(data.state.active, 'official.cinnabar')
  assert.ok(data.state.lockUntil > Date.now() + 55 * 60_000)
  assert.equal(data.state.history.at(-1).trigger, 'agent')

  assert.ok(existsSync(stateFile(home)))
  const saved = JSON.parse(readFileSync(stateFile(home), 'utf8'))
  assert.equal(saved.active, 'official.cinnabar')
})

test('apply mood:<m> picks a matching pack and persists the mood; invalid input fails cleanly', () => {
  const home = mkTmpDir()
  const r = run(['apply', 'mood:focus', '--json'], { home })
  assert.equal(r.status, 0, r.stderr)
  const data = JSON.parse(r.stdout)
  const picked = OFFICIAL_PACKS.find(p => p.id === data.to)
  assert.ok(picked, data.to)
  assert.ok(picked.tags.mood.includes('focus'), data.to)
  assert.equal(data.state.auto.mood, 'focus')
  assert.equal(data.trigger, 'agent:mood')

  const badMood = run(['apply', 'mood:grumpy'], { home })
  assert.equal(badMood.status, 1)
  assert.match(badMood.stderr, /unknown mood/)

  const unknownPack = run(['apply', 'official.nope'], { home })
  assert.equal(unknownPack.status, 1)
  assert.match(unknownPack.stderr, /not-installed|未安装|not installed/)

  const builtinUninstall = run(['uninstall', 'official.ripple'], { home })
  assert.equal(builtinUninstall.status, 1)
  assert.match(builtinUninstall.stderr, /builtin/)

  // 官方原版 / 跟随壁纸 are valid pseudo targets
  const native = run(['apply', 'official.native', '--json'], { home })
  assert.equal(native.status, 0, native.stderr)
  assert.equal(JSON.parse(native.stdout).state.active, 'official.native')
})

test('auto: status / off / on / mood / interval / triggers', () => {
  const home = mkTmpDir()
  const off = run(['auto', 'off', '--json'], { home })
  assert.equal(off.status, 0, off.stderr)
  assert.equal(JSON.parse(off.stdout).auto.enabled, false)

  const on = run(['auto', 'on'], { home })
  assert.equal(on.status, 0)
  assert.match(on.stdout, /自动切换：开/)

  const mood = run(['auto', 'mood', 'calm', '--json'], { home })
  assert.equal(JSON.parse(mood.stdout).auto.mood, 'calm')

  const interval = run(['auto', 'interval', '15', '--json'], { home })
  assert.equal(JSON.parse(interval.stdout).auto.intervalMinutes, 15)

  const triggers = run(['auto', 'triggers', 'mood,time', '--json'], { home })
  assert.deepEqual(JSON.parse(triggers.stdout).auto.triggers, ['mood', 'time'])

  const badInterval = run(['auto', 'interval', '7'], { home })
  assert.equal(badInterval.status, 1)

  const badTrigger = run(['auto', 'triggers', 'telepathy'], { home })
  assert.equal(badTrigger.status, 1)

  const status = run(['auto', 'status', '--json'], { home })
  const auto = JSON.parse(status.stdout).auto
  assert.equal(auto.enabled, true)
  assert.equal(auto.mood, 'calm')
  assert.equal(auto.intervalMinutes, 15)
  assert.deepEqual(auto.triggers, ['mood', 'time'])
})

test('market against an unreachable URL fails with a non-zero exit and a readable error', () => {
  const home = mkTmpDir()
  const seed = run(['auto', 'off'], { home }) // writes state.json
  assert.equal(seed.status, 0, seed.stderr)
  const file = stateFile(home)
  const state = JSON.parse(readFileSync(file, 'utf8'))
  state.marketUrl = 'http://127.0.0.1:9/index.json'
  writeFileSync(file, JSON.stringify(state))
  const r = run(['market'], { home })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /unreachable/)
})

test('unknown command → exit 1 with help hint', () => {
  const home = mkTmpDir()
  const r = run(['frobnicate'], { home })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /未知命令/)
})

test('care: maps emotions to a built-in theme + wallpaper, locks auto switch and prints a comforting line', () => {
  const home = mkTmpDir()
  const list = run(['care', '--list', '--json'], { home })
  assert.equal(list.status, 0, list.stderr)
  assert.equal(JSON.parse(list.stdout).emotions.length, 10)

  // start from a different theme so care:sad is a real switch that lands in history
  const seed = run(['apply', 'official.cinnabar', '--json'], { home })
  assert.equal(seed.status, 0, seed.stderr)

  const sad = run(['care', '今天真的好难过', '--json'], { home })
  assert.equal(sad.status, 0, sad.stderr)
  const s = JSON.parse(sad.stdout)
  assert.equal(s.emotion, 'sad')
  assert.equal(s.theme.id, 'official.ripple')
  assert.equal(s.wallpaper.id, 'wp.rain-window-video')
  assert.equal(s.state.active, 'official.ripple')
  assert.equal(s.state.wallpaperId, 'wp.rain-window-video')
  assert.equal(s.state.wallpaperEnabled, true)
  assert.equal(s.state.history.at(-1).trigger, 'care:sad')
  assert.ok(s.state.lockUntil > Date.now() + 80 * 60_000, 'care locks auto switching for ~90 minutes by default')
  assert.match(s.message, /天青|雨夜窗台/)

  const happy = run(['care', '面试过了好开心', '--json'], { home })
  assert.equal(happy.status, 0, happy.stderr)
  const h = JSON.parse(happy.stdout)
  assert.equal(h.emotion, 'happy')
  assert.equal(h.theme.id, 'official.cinnabar')
  assert.equal(h.wallpaper.id, 'wp.seaside-train')

  const human = run(['care', '焦虑', '--lock', '0'], { home })
  assert.equal(human.status, 0, human.stderr)
  assert.match(human.stdout, /天青/)

  const careState = JSON.parse(readFileSync(stateFile(home), 'utf8'))
  assert.equal(careState.active, 'official.ripple')
  assert.equal(careState.wallpaperId, 'wp.ink-bamboo')
  assert.equal(careState.lockUntil, 0)

  const unknown = run(['care', 'zzz'], { home })
  assert.equal(unknown.status, 1)
  assert.match(unknown.stderr, /没认出/)
})

test('wallpaper: list / apply / auto / off / dim / upload / remove', () => {
  const home = mkTmpDir()
  const jpg = resolve(here, '..', 'assets', 'wallpapers', 'ink-bamboo.jpg')

  const initial = run(['wallpaper', 'list', '--json'], { home })
  assert.equal(initial.status, 0, initial.stderr)
  const init = JSON.parse(initial.stdout)
  assert.equal(init.enabled, true)
  assert.equal(init.mode, 'pinned')
  assert.equal(init.active, 'wp.rain-window-video', 'fresh install defaults to the bundled rain-window video wallpaper')
  assert.equal(init.wallpapers.length, 21)
  assert.equal(init.wallpapers.some(w => w.id === 'wp.whale-girl-video'), false, 'optional dynamic videos are market downloads, not bundled')
  const defaultWallpaper = init.wallpapers.find(w => w.id === 'wp.rain-window-video')
  assert.equal(defaultWallpaper.kind, 'video')

  const pinned = run(['wallpaper', 'apply', 'wp.ink-bamboo', '--json'], { home })
  assert.equal(pinned.status, 0, pinned.stderr)
  assert.equal(JSON.parse(pinned.stdout).active, 'wp.ink-bamboo')
  assert.equal(JSON.parse(readFileSync(stateFile(home), 'utf8')).wallpaperId, 'wp.ink-bamboo')

  const auto = run(['wallpaper', 'apply', 'auto', '--json'], { home })
  assert.equal(auto.status, 0, auto.stderr)
  assert.equal(JSON.parse(readFileSync(stateFile(home), 'utf8')).wallpaperId, null)

  const off = run(['wallpaper', 'apply', 'off', '--json'], { home })
  assert.equal(off.status, 0, off.stderr)
  assert.equal(JSON.parse(off.stdout).mode, 'off')
  assert.equal(JSON.parse(readFileSync(stateFile(home), 'utf8')).wallpaperEnabled, false)

  const opacity = run(['wallpaper', 'opacity', '40', '--json'], { home })
  assert.equal(opacity.status, 0, opacity.stderr)
  assert.equal(JSON.parse(opacity.stdout).wallpaperOpacity, 40)
  const clamped = run(['wallpaper', 'opacity', '150', '--json'], { home })
  assert.equal(clamped.status, 0, clamped.stderr)
  assert.equal(JSON.parse(clamped.stdout).wallpaperOpacity, 100)
  const opaque = run(['wallpaper', 'opacity', '80', '--json'], { home })
  assert.equal(opaque.status, 0, opaque.stderr)
  assert.equal(JSON.parse(opaque.stdout).wallpaperOpacity, 80)

  const up = run(['wallpaper', 'upload', jpg, '--json'], { home })
  assert.equal(up.status, 0, up.stderr)
  const uploaded = JSON.parse(up.stdout)
  assert.equal(uploaded.uploaded.source, 'user')
  assert.equal(uploaded.uploaded.kind, 'image')
  assert.match(uploaded.state.wallpaperId, /^upload\./)
  assert.equal(uploaded.state.wallpaperEnabled, true)
  assert.ok(existsSync(join(home, 'dsh-vyra-free-theme', 'uploads', uploaded.uploaded.file)))

  const removed = run(['wallpaper', 'remove', uploaded.uploaded.id, '--json'], { home })
  assert.equal(removed.status, 0, removed.stderr)
  assert.equal(JSON.parse(removed.stdout).state.wallpaperId, null)
  assert.equal(removed.status, 0)

  const rmBuiltin = run(['wallpaper', 'remove', 'wp.rain-window', '--json'], { home })
  assert.equal(rmBuiltin.status, 1)
  assert.match(rmBuiltin.stderr, /not-installed/)
})