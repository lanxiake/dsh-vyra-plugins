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

test('defaultState: sane defaults (8 built-ins includes the default pack)', () => {
  const s = defaultState()
  assert.equal(s.schemaVersion, 2)
  assert.equal(s.active, 'official.mist')
  assert.equal(s.themeMode, 'system')
  assert.equal(s.wallpaperEnabled, true)
  assert.equal(s.wallpaperId, null)
  assert.equal(s.wallpaperDim, 24)
  assert.deepEqual(s.auto.triggers, ['time', 'season', 'interval'])
  assert.equal(s.auto.mood, null)
  assert.equal(s.auto.intervalMinutes, 60)
  assert.equal(s.auto.avoidRecent, 3)
  assert.deepEqual(s.installed, {})
  assert.deepEqual(s.installedWallpapers, {})
})

test('normalizeState: garbage in → defaults out (never throws)', () => {
  for (const raw of [undefined, null, 42, 'x', [], { foo: 1 }]) {
    assert.deepEqual(normalizeState(raw), defaultState())
  }
})

test('normalizeState: repairs every field instead of trusting it', () => {
  const raw = {
    schemaVersion: 2,
    active: 'Not A Valid Id!!',
    themeMode: 'sepia',
    wallpaperEnabled: 'yes',
    wallpaperId: '../evil',
    wallpaperDim: 999,
    lockUntil: -5,
    lastSlotKey: 123,
    auto: { enabled: 'true', triggers: ['time', 'nope', 'time', 'mood'], mood: 'grumpy', intervalMinutes: 7, avoidRecent: 99 },
    history: [{ at: '2026-01-01T00:00:00Z', from: 'a.b', to: 'c.d', trigger: 'manual', ok: true }, { broken: true }],
    installed: { 'official.ripple': '1.0.0', 'community.foo': 'x.y', '../evil': '1.0.0', 'community.bar': '2.1.0' },
    installedWallpapers: { 'market.petal': '1.0.0', 'upload.abc': '1.0.0', 'bad id': '1.0.0' },
    marketUrl: 'ftp://nope',
  }
  const s = normalizeState(raw)
  assert.equal(s.active, 'official.mist')
  assert.equal(s.themeMode, 'system')
  assert.equal(s.wallpaperEnabled, true)
  assert.equal(s.wallpaperId, null)
  assert.equal(s.wallpaperDim, 60) // clamped to MAX_WALLPAPER_DIM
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
  const s = normalizeState({ schemaVersion: 2, auto: { triggers: [] } })
  assert.deepEqual(s.auto.triggers, [])
})

test('normalizeState: v1 → v2 migration turns the wallpaper layer on and resets wallpaper fields', () => {
  const migrated = normalizeState({ schemaVersion: 1, active: 'official.cinnabar', wallpaperEnabled: false, auto: { enabled: true } })
  assert.equal(migrated.schemaVersion, 2)
  assert.equal(migrated.active, 'official.cinnabar')
  assert.equal(migrated.wallpaperEnabled, true)
  assert.equal(migrated.wallpaperId, null)
  assert.equal(migrated.wallpaperDim, 24)
  assert.deepEqual(migrated.installedWallpapers, {})
})

test('normalizeState: legacy schemaVersion 0 is migrated; future versions fall back to defaults', () => {
  const old = normalizeState({ active: 'official.ripple', auto: { enabled: false } })
  assert.equal(old.schemaVersion, 2)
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
  assert.equal(after.active, 'official.mist')
  // uninstalling an inactive pack leaves the active one alone
  const other = recordUninstalled({ ...s, active: 'official.ripple' }, 'official.petal')
  assert.equal(other.active, 'official.ripple')
})

test('resolveActiveId falls back when the active id is not known', () => {
  assert.equal(resolveActiveId('official.petal', ['official.mist', 'official.ripple']), 'official.mist')
  assert.equal(resolveActiveId('official.ripple', ['official.mist', 'official.ripple']), 'official.ripple')
})