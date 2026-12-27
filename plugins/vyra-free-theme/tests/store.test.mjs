import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  applyPackById,
  commitAuto,
  installPackBuffer,
  installedPacks,
  knownPacks,
  patchState,
  readState,
  resolvePackAsset,
  sha256,
  storePaths,
  uninstallPack,
  writeState,
  StoreError,
} from './store-bridge.mjs'
import { BUILTIN_PACKS, OFFICIAL_PACKS, mkTmpDir, makePack, packZip } from './helpers.mjs'
import { currentSlotKey } from '../src/shared/rules.ts'

const petal = () => OFFICIAL_PACKS.find(p => p.id === 'official.petal')

test('state: missing file → default; write → state.json; second write keeps .bak; corrupt file recovers from .bak', () => {
  const dir = mkTmpDir()
  assert.equal(readState(dir).active, 'official.ripple')
  assert.equal(readState(dir).wallpaperId, 'wp.rain-window-video')

  writeState(dir, readState(dir))
  assert.ok(existsSync(join(dir, 'state.json')))

  writeState(dir, { ...readState(dir), active: 'official.amber' })
  assert.ok(existsSync(join(dir, 'state.json.bak')))
  assert.equal(readState(dir).active, 'official.amber')

  writeFileSync(join(dir, 'state.json'), '{ truncated')
  assert.equal(readState(dir).active, 'official.ripple', 'falls back to .bak, which holds the previous version')

  writeFileSync(join(dir, 'state.json.bak'), 'garbage too')
  assert.equal(readState(dir).active, 'official.ripple', 'both broken → defaults')

  const leftovers = readdirSync(dir).filter(f => f.includes('.tmp-'))
  assert.deepEqual(leftovers, [], 'atomic write leaves no tmp files behind')
})

test('installPackBuffer: validates, unpacks into packs/<id>@<ver>/ and records state', () => {
  const dir = mkTmpDir()
  const zip = packZip(petal())
  const { manifest, state } = installPackBuffer(dir, zip, { expectedSha256: sha256(zip) })
  assert.equal(manifest.id, 'official.petal')
  assert.equal(state.installed['official.petal'], petal().version)
  assert.ok(existsSync(join(dir, 'packs', `official.petal@${petal().version}`, 'pack.json')))
  assert.deepEqual(installedPacks(dir).map(p => p.id), ['official.petal'])
  assert.ok(knownPacks(dir).some(p => p.id === 'official.petal'))
  // the default pack was not replaced by installing
  assert.equal(state.active, 'official.ripple')
})

test('installPackBuffer rejects: checksum, non-zip, disallowed entry, missing/invalid manifest, broken wallpaper refs', () => {
  const dir = mkTmpDir()
  const good = packZip(petal())

  assert.throws(() => installPackBuffer(dir, good, { expectedSha256: '0'.repeat(64) }), e => e instanceof StoreError && e.code === 'checksum')
  assert.throws(() => installPackBuffer(dir, Buffer.from('hello')), e => e instanceof StoreError && e.code === 'unsafe-archive')

  // entry outside the whitelist
  assert.throws(
    () => installPackBuffer(dir, packZip(petal(), { 'index.html': '<script>alert(1)</script>' })),
    e => e instanceof StoreError && e.code === 'unsafe-archive',
  )
  // manifest schema violations
  assert.throws(() => installPackBuffer(dir, packZip(makePack({ schemaVersion: 2 }))), e => e.code === 'invalid-manifest')
  assert.throws(() => installPackBuffer(dir, packZip(makePack({ tags: { mood: ['nope'] } }))), e => e.code === 'invalid-manifest')
  assert.throws(() => installPackBuffer(dir, packZip(makePack({ tokens: { accentL: 'red; } body{display:none' } }))), e => e.code === 'invalid-manifest')
  // wallpaper references a file that is not in the archive
  const wpMissing = makePack({ wallpaper: { light: { type: 'image', file: 'wallpapers/light.webp' } } })
  assert.throws(() => installPackBuffer(dir, packZip(wpMissing)), e => e.code === 'invalid-manifest')
  // wrong extension for the declared wallpaper type
  const wpBadExt = makePack({ wallpaper: { light: { type: 'video', file: 'wallpapers/loop.webp' } } })
  assert.throws(() => installPackBuffer(dir, packZip(wpBadExt, { 'wallpapers/loop.webp': 'data' })), e => e.code === 'invalid-manifest')
  // built-in ids ship with the plugin and must not be re-installed / shadowed
  assert.throws(() => installPackBuffer(dir, packZip(BUILTIN_PACKS[0])), e => e.code === 'builtin')

  // nothing was installed by any failing call
  assert.deepEqual(installedPacks(dir), [])
  assert.deepEqual(readState(dir).installed, {})
  const packsDir = join(dir, 'packs')
  const leftovers = existsSync(packsDir) ? readdirSync(packsDir).filter(f => f.startsWith('.staging')) : []
  assert.deepEqual(leftovers, [])
})

test('installing a newer version replaces the previous one (one live version per id)', () => {
  const dir = mkTmpDir()
  installPackBuffer(dir, packZip(petal()))
  const newer = { ...petal(), version: '1.2.0' }
  installPackBuffer(dir, packZip(newer))
  assert.deepEqual(readdirSync(join(dir, 'packs')), ['official.petal@1.2.0'])
  assert.equal(readState(dir).installed['official.petal'], '1.2.0')
})

test('image wallpapers are installed and resolvable, path traversal is refused', () => {
  const dir = mkTmpDir()
  const withImage = { ...petal(), wallpaper: { light: { type: 'image', file: 'wallpapers/light.webp' } } }
  installPackBuffer(dir, packZip(withImage, { 'wallpapers/light.webp': Buffer.from('RIFF....WEBP') }))
  const asset = resolvePackAsset(dir, 'official.petal', petal().version, 'wallpapers/light.webp')
  assert.ok(asset)
  assert.equal(asset.contentType, 'image/webp')
  assert.equal(resolvePackAsset(dir, 'official.petal', petal().version, '../../state.json'), null)
  assert.equal(resolvePackAsset(dir, '../x', petal().version, 'pack.json'), null)
  assert.equal(resolvePackAsset(dir, 'official.petal', petal().version, 'nope.webp'), null)
})

test('uninstall: removes dirs, falls back to default when active, refuses built-ins', () => {
  const dir = mkTmpDir()
  installPackBuffer(dir, packZip(petal()))
  applyPackById(dir, 'official.petal', { now: 1000 })
  assert.equal(readState(dir).active, 'official.petal')

  const after = uninstallPack(dir, 'official.petal')
  assert.equal(after.active, 'official.ripple')
  assert.equal(after.installed['official.petal'], undefined)
  assert.deepEqual(installedPacks(dir), [])
  assert.equal(after.history.at(-1).trigger, 'uninstall')

  assert.throws(() => uninstallPack(dir, 'official.ripple'), e => e.code === 'builtin')
})

test('applyPackById: applies built-ins, installed packs and special modes, locks and records history', () => {
  const dir = mkTmpDir()
  const now = 1_800_000_000_000
  const r = applyPackById(dir, 'official.cinnabar', { now })
  assert.equal(r.from, 'official.ripple')
  assert.equal(r.to, 'official.cinnabar')
  assert.equal(r.state.active, 'official.cinnabar')
  assert.equal(r.state.lockUntil, now + 60 * 60_000)
  assert.equal(r.state.lastSlotKey, currentSlotKey(r.state, now))
  const h = r.state.history.at(-1)
  assert.equal(h.from, 'official.ripple')
  assert.equal(h.to, 'official.cinnabar')
  assert.equal(h.trigger, 'manual')
  assert.equal(h.ok, true)

  // unknown pack
  assert.throws(() => applyPackById(dir, 'official.unknown'), e => e.code === 'not-installed')
  // lockMinutes 0 → no lock
  assert.equal(applyPackById(dir, 'official.lavender', { now, lockMinutes: 0 }).state.lockUntil, 0)
  // special pseudo modes are accepted by the host store
  assert.equal(applyPackById(dir, 'official.native', { now, lockMinutes: 0 }).state.active, 'official.native')
  assert.equal(applyPackById(dir, 'auto.wallpaper', { now, lockMinutes: 0 }).state.active, 'auto.wallpaper')
})

test('applyPackById("mood:<m>"): picks a matching pack, persists the mood, validates the vocabulary', () => {
  const dir = mkTmpDir()
  const now = 1_800_000_000_000
  const r = applyPackById(dir, 'mood:calm', { now, seed: 'test' })
  assert.ok(petal !== undefined)
  const picked = knownPacks(dir).find(p => p.id === r.to)
  assert.ok(picked.tags.mood.includes('calm'), r.to)
  assert.equal(r.state.auto.mood, 'calm')
  assert.equal(r.trigger, 'mood:calm')
  assert.equal(r.state.history.at(-1).trigger, 'mood:calm')

  assert.throws(() => applyPackById(dir, 'mood:grumpy'), e => e.code === 'invalid-argument')
  // deterministic: a fresh store with the same clock and seed makes the same pick
  assert.equal(applyPackById(mkTmpDir(), 'mood:calm', { now, seed: 'test' }).to, r.to)
})

test('commitAuto: records history only when the pack actually changed', () => {
  const dir = mkTmpDir()
  const a = commitAuto(dir, { from: 'official.mist', to: 'official.ripple', slotKey: 'tday', trigger: 'time', reason: 'time=day', now: 5 })
  assert.equal(a.active, 'official.ripple')
  assert.equal(a.lastSlotKey, 'tday')
  assert.equal(a.history.length, 1)
  assert.equal(a.history[0].trigger, 'time:time=day')

  const b = commitAuto(dir, { from: 'official.ripple', to: 'official.ripple', slotKey: 'tnight', trigger: 'time', reason: 'time=night', now: 6 })
  assert.equal(b.lastSlotKey, 'tnight')
  assert.equal(b.history.length, 1, 'same pack → slot only, no history spam')
})

test('patchState: whitelisted edits merge cleanly; marketUrl can be set and cleared', () => {
  const dir = mkTmpDir()
  let s = patchState(dir, { themeMode: 'dark', wallpaperEnabled: false })
  assert.equal(s.themeMode, 'dark')
  assert.equal(s.wallpaperEnabled, false)

  s = patchState(dir, { auto: { enabled: false, mood: 'focus', triggers: ['mood', 'time'], intervalMinutes: 15, avoidRecent: 5 } })
  assert.equal(s.auto.enabled, false)
  assert.equal(s.auto.mood, 'focus')
  assert.deepEqual(s.auto.triggers, ['mood', 'time'])
  assert.equal(s.auto.intervalMinutes, 15)
  assert.equal(s.auto.avoidRecent, 5)

  s = patchState(dir, { marketUrl: 'https://example.com/market/index.json' })
  assert.equal(s.marketUrl, 'https://example.com/market/index.json')
  s = patchState(dir, { marketUrl: null })
  assert.equal(s.marketUrl, undefined)
})

test('patchState: wallpaperTakeover can be switched off/on; applying a wallpaper turns it back on unless explicitly kept off', () => {
  const dir = mkTmpDir()
  let s = patchState(dir, { wallpaperTakeover: false })
  assert.equal(s.wallpaperTakeover, false)
  assert.equal(s.wallpaperEnabled, true, 'taking over off does not change the wallpaper on/off choice')

  // explicit apply turns takeover back on
  s = patchState(dir, { wallpaperId: 'wp.ink-bamboo', wallpaperEnabled: true })
  assert.equal(s.wallpaperTakeover, true)
  assert.equal(s.wallpaperId, 'wp.ink-bamboo')

  // explicit wallpaperTakeover:false in the same patch wins (used by mood care to respect the off choice)
  patchState(dir, { wallpaperTakeover: false })
  s = patchState(dir, { wallpaperId: 'wp.sakura-stream', wallpaperEnabled: true, wallpaperTakeover: false })
  assert.equal(s.wallpaperId, 'wp.sakura-stream')
  assert.equal(s.wallpaperTakeover, false)

  s = patchState(dir, { wallpaperTakeover: true })
  assert.equal(s.wallpaperTakeover, true)
})

test('sha256 + storePaths sanity', () => {
  assert.equal(sha256(Buffer.from('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  const dir = mkTmpDir()
  assert.equal(storePaths.packsRoot(dir), join(dir, 'packs'))
  assert.equal(storePaths.statePath(dir), join(dir, 'state.json'))
  assert.match(readFileSync(join(process.cwd(), 'package.json'), 'utf8'), /"name": "dsh-vyra-free-theme"/)
})