import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_HISTORY,
  defaultState,
  normalizeState,
  pushHistory,
  recordInstalled,
  recordUninstalled,
  resolveActiveId,
} from '../src/shared/state.ts'

test('defaultState: sane defaults (4 curated themes, default video wallpaper)', () => {
  const s = defaultState()
  assert.equal(s.schemaVersion, 3)
  assert.equal(s.active, 'official.ripple')
  assert.equal(s.themeMode, 'system')
  assert.equal(s.wallpaperEnabled, true)
  assert.equal(s.wallpaperTakeover, true)
  assert.equal(s.wallpaperId, 'wp.rain-window-video')
  assert.equal(s.wallpaperOpacity, 80)
  assert.deepEqual(s.auto.triggers, ['time', 'season', 'interval'])
  assert.equal(s.auto.mood, null)
  assert.equal(s.auto.intervalMinutes, 60)
  assert.equal(s.auto.avoidRecent, 3)
  assert.deepEqual(s.installed, {})
  assert.deepEqual(s.installedWallpapers, {})
})

test('normalizeState: garbage in → defaults out (never throws)', () => {
  for (const raw of [undefined, null, 42, 'x', []]) {
    assert.deepEqual(normalizeState(raw), defaultState())
  }
  // a record with no schemaVersion is treated as legacy v0 and migrated (v1→v2 pins wallpaperId to null)
  const legacy = normalizeState({ foo: 1 })
  assert.equal(legacy.schemaVersion, 3)
  assert.equal(legacy.active, 'official.ripple')
  assert.equal(legacy.wallpaperId, null)
})

test('normalizeState: repairs every field instead of trusting it', () => {
  const raw = {
    schemaVersion: 3,
    active: 'Not A Valid Id!!',
    themeMode: 'sepia',
    wallpaperEnabled: 'yes',
    wallpaperTakeover: 'no',
    wallpaperId: '../evil',
    wallpaperOpacity: 999,
    lockUntil: -5,
    lastSlotKey: 123,
    auto: { enabled: 'true', triggers: ['time', 'nope', 'time', 'mood'], mood: 'grumpy', intervalMinutes: 7, avoidRecent: 99 },
    history: [{ at: '2026-01-01T00:00:00Z', from: 'a.b', to: 'c.d', trigger: 'manual', ok: true }, { broken: true }],
    installed: { 'official.ripple': '1.0.0', 'community.foo': 'x.y', '../evil': '1.0.0', 'community.bar': '2.1.0' },
    installedWallpapers: { 'market.petal': '1.0.0', 'upload.abc': '1.0.0', 'bad id': '1.0.0' },
    marketUrl: 'ftp://nope',
  }
  const s = normalizeState(raw)
  assert.equal(s.active, 'official.ripple')
  assert.equal(s.themeMode, 'system')
  assert.equal(s.wallpaperEnabled, true)
  assert.equal(s.wallpaperTakeover, true)
  assert.equal(s.wallpaperId, 'wp.rain-window-video')
  assert.equal(s.wallpaperOpacity, 100) // clamped to MAX_WALLPAPER_OPACITY
  assert.equal(s.lockUntil, 0)
  assert.equal(s.lastSlotKey, '')
  assert.equal(s.auto.enabled, true) // 'true' is not boolean → default kept
  assert.deepEqual(s.auto.triggers, ['time', 'mood'])
  assert.equal(s.auto.mood, null)
  assert.equal(s.auto.intervalMinutes, 60)
  assert.equal(s.auto.avoidRecent, 20)
  assert.equal(s.history.length, 1)
  assert.deepEqual(Object.keys(s.installed).sort(), ['community.bar', 'official.ripple'])
  assert.deepEqual(Object.keys(s.installedWallpapers).sort(), ['market.petal', 'upload.abc'])
  assert.equal(s.marketUrl, undefined)
})

test('normalizeState: an explicit empty trigger list is kept (user turned everything off)', () => {
  const s = normalizeState({ schemaVersion: 3, auto: { triggers: [] } })
  assert.deepEqual(s.auto.triggers, [])
})

test('normalizeState: wallpaperTakeover=false is kept; missing (older state.json) defaults to true', () => {
  assert.equal(normalizeState({ schemaVersion: 3, wallpaperTakeover: false }).wallpaperTakeover, false)
  assert.equal(normalizeState({ schemaVersion: 3, wallpaperEnabled: true }).wallpaperTakeover, true)
})

test('normalizeState: bootAnimation defaults (enabled, bundled rain-window video, 1 play, skippable) and validates input', () => {
  const base = defaultState().bootAnimation
  assert.deepEqual(base, { enabled: true, id: 'wp.rain-window-video', plays: 1, skippable: true })
  // missing (older state.json) keeps the defaults
  assert.deepEqual(normalizeState({ schemaVersion: 3 }).bootAnimation, base)
  // valid fields are kept, junk is dropped
  const s = normalizeState({ schemaVersion: 3, bootAnimation: { enabled: false, id: 'market.whale-girl-video', plays: 3, skippable: false } })
  assert.deepEqual(s.bootAnimation, { enabled: false, id: 'market.whale-girl-video', plays: 3, skippable: false })
  // plays clamps to 1–5, id/junk must be a dotted id
  assert.equal(normalizeState({ schemaVersion: 3, bootAnimation: { plays: 99 } }).bootAnimation.plays, 5)
  assert.equal(normalizeState({ schemaVersion: 3, bootAnimation: { plays: 0 } }).bootAnimation.plays, 1)
  const junk = normalizeState({ schemaVersion: 3, bootAnimation: { id: '../evil', enabled: 'yes', plays: 'many', skippable: 1 } })
  assert.deepEqual(junk.bootAnimation, base)
})

test('normalizeState: wallpaperOpacity clamps low values, rounds fractions and ignores non-numbers', () => {
  assert.equal(normalizeState({ schemaVersion: 3, wallpaperOpacity: -5 }).wallpaperOpacity, 0)
  assert.equal(normalizeState({ schemaVersion: 3, wallpaperOpacity: 42.6 }).wallpaperOpacity, 43)
  assert.equal(normalizeState({ schemaVersion: 3, wallpaperOpacity: '65' }).wallpaperOpacity, 80)
})

test('normalizeState: v1 → v3 migration turns the wallpaper layer on and sets the default opacity', () => {
  const migrated = normalizeState({ schemaVersion: 1, active: 'official.cinnabar', wallpaperEnabled: false, auto: { enabled: true } })
  assert.equal(migrated.schemaVersion, 3)
  assert.equal(migrated.active, 'official.cinnabar')
  assert.equal(migrated.wallpaperEnabled, true)
  assert.equal(migrated.wallpaperId, null)
  assert.equal(migrated.wallpaperOpacity, 80)
  assert.deepEqual(migrated.installedWallpapers, {})
})

test('normalizeState: v2 → v3 migration drops the legacy scrim knob and keeps wallpapers/install state', () => {
  const migrated = normalizeState({
    schemaVersion: 2,
    active: 'official.ripple',
    wallpaperEnabled: true,
    wallpaperId: 'wp.ink-bamboo',
    wallpaperDim: 48,
    wallpaperOpacity: 12,
    installedWallpapers: { 'market.petal': '1.0.0' },
  })
  assert.equal(migrated.schemaVersion, 3)
  assert.equal(migrated.active, 'official.ripple')
  assert.equal(migrated.wallpaperId, 'wp.ink-bamboo')
  assert.equal(migrated.wallpaperOpacity, 80)
  assert.equal('wallpaperDim' in migrated, false)
  assert.deepEqual(migrated.installedWallpapers, { 'market.petal': '1.0.0' })
})

test('normalizeState: legacy schemaVersion 0 is migrated; future versions fall back to defaults', () => {
  const old = normalizeState({ active: 'official.ripple', auto: { enabled: false } })
  assert.equal(old.schemaVersion, 3)
  assert.equal(old.active, 'official.ripple')
  assert.equal(old.auto.enabled, false)

  const future = normalizeState({ schemaVersion: 99, active: 'official.ripple' })
  assert.deepEqual(future, defaultState())
})

test('history is capped at MAX_HISTORY and pushHistory never mutates the input', () => {
  let s = defaultState()
  for (let i = 0; i < MAX_HISTORY + 12; i += 1) {
    s = pushHistory(s, { at: `t${i}`, from: 'a.b', to: 'c.d', trigger: 'manual', ok: true })
  }
  assert.equal(s.history.length, MAX_HISTORY)
  assert.equal(s.history[0].at, 't12')
  assert.equal(s.history.at(-1).at, `t${MAX_HISTORY + 11}`)
  const frozen = Object.freeze(s)
  assert.doesNotThrow(() => pushHistory(frozen, { at: 'x', from: 'a.b', to: 'c.d', trigger: 'manual', ok: true }))
})

test('recordInstalled / recordUninstalled: uninstalling the active pack falls back to default', () => {
  let s = recordInstalled(defaultState(), 'official.petal', '1.0.0')
  assert.equal(s.installed['official.petal'], '1.0.0')
  s = { ...s, active: 'official.petal' }
  const after = recordUninstalled(s, 'official.petal')
  assert.equal(after.installed['official.petal'], undefined)
  assert.equal(after.active, 'official.ripple')
  // uninstalling an inactive pack leaves the active one alone
  const other = recordUninstalled({ ...s, active: 'official.ripple' }, 'official.petal')
  assert.equal(other.active, 'official.ripple')
})

test('resolveActiveId falls back when the active id is not known', () => {
  assert.equal(resolveActiveId('official.petal', ['official.lavender', 'official.ripple']), 'official.ripple')
  assert.equal(resolveActiveId('official.ripple', ['official.lavender', 'official.ripple']), 'official.ripple')
  assert.equal(resolveActiveId('official.native', ['official.ripple', 'official.native', 'auto.wallpaper']), 'official.native')
})