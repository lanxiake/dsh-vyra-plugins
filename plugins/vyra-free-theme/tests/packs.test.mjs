import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BUILTIN_BY_ID, BUILTIN_PACKS, DEFAULT_PACK_ID, OFFICIAL_BY_ID, OFFICIAL_PACKS } from '../src/shared/packs.ts'
import { validatePackManifest } from '../src/shared/schema.ts'
import { buildThemeCss, buildThemeTokenOverrides, packBlock } from '../src/shared/tokens.ts'
import { BUILTIN_WALLPAPERS, BUILTIN_WALLPAPER_IDS } from '../src/shared/wallpapers.ts'
import { MARKET_WALLPAPERS } from '../src/shared/market-wallpapers.ts'
import { MOODS, SEASONS, TIMES } from '../src/shared/types.ts'
import { contrast } from './helpers.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('15 official packs, valid manifests, unique ids', () => {
  assert.equal(OFFICIAL_PACKS.length, 15)
  assert.equal(OFFICIAL_BY_ID.size, 15)
  for (const pack of OFFICIAL_PACKS) {
    const v = validatePackManifest(pack)
    assert.equal(v.ok, true, `${pack.id}: ${v.errors.join('; ')}`)
    assert.match(pack.id, /^official\.[a-z]+$/)
    assert.equal(pack.version, '1.1.0')
    assert.equal(pack.kind, 'theme')
    assert.equal(pack.wallpaper, undefined, `${pack.id} should not ship legacy gradient wallpapers`)
  }
})

test('built-in set is a subset of the official catalog and contains the default', () => {
  assert.equal(BUILTIN_PACKS.length, 8)
  for (const id of BUILTIN_BY_ID.keys()) assert.ok(OFFICIAL_BY_ID.has(id), id)
  assert.ok(BUILTIN_BY_ID.has(DEFAULT_PACK_ID))
})

test('WCAG AA: 30 accent-on-bed cases (15 packs × light/dark) all ≥ 4.5:1', () => {
  let cases = 0
  for (const pack of OFFICIAL_PACKS) {
    const light = contrast(pack.tokens.accentL, pack.tokens.bgL)
    const dark = contrast(pack.tokens.accentD, pack.tokens.bgD)
    assert.ok(light >= 4.5, `${pack.id} accentL/bgL = ${light.toFixed(2)}`)
    assert.ok(dark >= 4.5, `${pack.id} accentD/bgD = ${dark.toFixed(2)}`)
    cases += 2
  }
  assert.equal(cases, 30)
})

test('body text on all three planes stays far above AA in both modes', () => {
  for (const pack of OFFICIAL_PACKS) {
    const t = pack.tokens
    for (const [fg, bg, label] of [
      [t.txL, t.bgL, 'txL/bgL'], [t.txD, t.bgD, 'txD/bgD'],
      [t.txL, t.sfL, 'txL/sfL'], [t.txD, t.sfD, 'txD/sfD'],
      [t.txL, t.sf2L, 'txL/sf2L'], [t.txD, t.sf2D, 'txD/sf2D'],
    ]) {
      const ratio = contrast(fg, bg)
      assert.ok(ratio >= 7, `${pack.id} ${label} = ${ratio.toFixed(2)}`)
    }
  }
})

test('every mood / time / season has at least two packs (rules never starve)', () => {
  for (const m of MOODS) assert.ok(OFFICIAL_PACKS.filter(p => p.tags.mood.includes(m)).length >= 2, `mood ${m}`)
  for (const t of TIMES) assert.ok(OFFICIAL_PACKS.filter(p => p.tags.time.includes(t)).length >= 2, `time ${t}`)
  for (const s of SEASONS) assert.ok(OFFICIAL_PACKS.filter(p => p.tags.season.includes(s)).length >= 2, `season ${s}`)
})

test('every official pack names a recommended wallpaper; built-in packs pair with built-in wallpapers', () => {
  for (const pack of OFFICIAL_PACKS) {
    if (BUILTIN_BY_ID.has(pack.id)) {
      const wpId = pack.defaultWallpaper
      assert.ok(wpId, `${pack.id} has no defaultWallpaper`)
      assert.ok(BUILTIN_WALLPAPER_IDS.includes(wpId), `${pack.id} → ${wpId} is not a built-in wallpaper`)
      const wp = BUILTIN_WALLPAPERS.find(w => w.id === wpId)
      assert.equal(wp.theme, pack.id)
    } else {
      // market-only packs pair with a market wallpaper through the wallpaper's `theme` back-reference
      assert.equal(pack.defaultWallpaper, undefined, `${pack.id} keeps its wallpaper in the market catalog`)
      const paired = MARKET_WALLPAPERS.filter(w => w.theme === pack.id)
      assert.ok(paired.length >= 1, `${pack.id} has no market wallpaper`)
    }
  }
  // every market-only pack is covered by at least one market wallpaper
  for (const pack of OFFICIAL_PACKS.filter(p => !BUILTIN_BY_ID.has(p.id))) {
    assert.ok(MARKET_WALLPAPERS.some(w => w.theme === pack.id), pack.id)
  }
  // built-in wallpapers are real files on disk (full asset + thumbnail)
  assert.equal(BUILTIN_WALLPAPERS.length, 14)
  assert.equal(new Set(BUILTIN_WALLPAPER_IDS).size, 14)
  for (const healingId of ['wp.tea', 'wp.lighthouse', 'wp.sakura', 'wp.firefly', 'wp.harvest', 'wp.snowlamp']) {
    const wp = BUILTIN_WALLPAPERS.find(w => w.id === healingId)
    assert.ok(wp, `healing wallpaper missing: ${healingId}`)
    assert.equal(wp.theme, undefined, `${healingId} is a standalone healing wallpaper`)
    assert.ok(wp.tags.mood.length >= 1 && wp.tags.time.length >= 1 && wp.tags.season.length >= 1, `${healingId} needs tags`)
  }
  for (const wp of BUILTIN_WALLPAPERS) {
    assert.equal(wp.source, 'builtin')
    assert.equal(wp.kind, 'image')
    assert.match(wp.file, /^[a-z0-9-]+\.jpg$/)
    const full = join(ROOT, 'assets', 'wallpapers', wp.file)
    const thumb = join(ROOT, 'assets', 'wallpapers', wp.thumb)
    assert.ok(existsSync(full) && statSync(full).size > 10_000, `${wp.id} asset missing: ${full}`)
    assert.ok(existsSync(thumb) && statSync(thumb).size > 1_000, `${wp.id} thumb missing: ${thumb}`)
    if (wp.theme !== undefined) assert.equal(BUILTIN_BY_ID.has(wp.theme), true)
  }
})

test('tokens are CSS-injection safe', () => {
  for (const pack of OFFICIAL_PACKS) {
    const values = Object.values(pack.tokens).flat()
    for (const v of values) {
      assert.ok(typeof v === 'string' && !/[;{}<>]/.test(v), `${pack.id}: ${v}`)
    }
  }
})

test('buildThemeCss emits a light and a dark block per pack, keyed on data-vyra-pack', () => {
  const css = buildThemeCss(OFFICIAL_PACKS)
  for (const pack of OFFICIAL_PACKS) {
    assert.ok(css.includes(`body[data-vyra-pack="${pack.id}"]`), `${pack.id} light selector`)
    assert.ok(css.includes(`body[data-ds-dark-theme][data-vyra-pack="${pack.id}"]`), `${pack.id} dark selector`)
  }
  assert.ok(!css.includes('--bloom-'), 'no legacy --bloom-* variables')
  assert.ok(css.includes('--dsw-alias-bg-base'))
  assert.ok(css.includes('--dsw-specific-sidebar-fill'))
  // dark block comes after light block for the same pack → higher specificity + later wins
  const pack = OFFICIAL_PACKS[0]
  assert.ok(css.indexOf(`body[data-vyra-pack="${pack.id}"]`) < css.indexOf(`body[data-ds-dark-theme][data-vyra-pack="${pack.id}"]`))
})

test('wallpaper mode makes base planes clear / glass; without wallpaper they stay opaque', () => {
  const withWp = packBlock(OFFICIAL_PACKS[1], { translucent: true })
  assert.ok(/--dsw-alias-bg-base:\s*transparent;/.test(withWp))
  assert.ok(/--dsw-specific-sidebar-fill:\s*color-mix\(in oklch, [^;]+ 20%, transparent\)/.test(withWp))
  assert.ok(/--dsw-alias-bg-layer-1:\s*color-mix\(in oklch, [^;]+ 84%, transparent\)/.test(withWp))
  assert.ok(/--dsw-alias-bg-layer-2:\s*oklch\(/.test(withWp))
  const noWp = packBlock(OFFICIAL_PACKS[1])
  assert.ok(!/--dsw-alias-bg-base:\s*transparent/.test(noWp))
  assert.ok(!/--dsw-alias-bg-base:\s*color-mix/.test(noWp))
})

test('host token overrides: 4 surface vars, optional wallpaper translucency', () => {
  const plain = buildThemeTokenOverrides(OFFICIAL_PACKS[0].tokens)
  assert.deepEqual(Object.keys(plain).sort(), ['--dsw-alias-bg-base', '--dsw-alias-bg-layer-1', '--dsw-alias-bg-layer-2', '--dsw-specific-sidebar-fill'])
  for (const v of Object.values(plain)) {
    assert.match(v.light, /^oklch\(/)
    assert.match(v.dark, /^oklch\(/)
  }
  const translucent = buildThemeTokenOverrides(OFFICIAL_PACKS[0].tokens, true)
  // The shell planes must not paint over the wallpaper layer: base goes fully transparent,
  // the sidebar brush keeps a 20% tint and cards/menus a 84% glass tint.
  assert.equal(translucent['--dsw-alias-bg-base'].light, 'transparent')
  assert.equal(translucent['--dsw-alias-bg-base'].dark, 'transparent')
  for (const [key, pct] of [['--dsw-specific-sidebar-fill', 20], ['--dsw-alias-bg-layer-1', 84]]) {
    assert.match(translucent[key].light, new RegExp(`^color-mix\\(in oklch, .* ${pct}%, transparent\\)$`), `${key} goes translucent with a wallpaper`)
    assert.match(translucent[key].dark, new RegExp(`^color-mix\\(in oklch, .* ${pct}%, transparent\\)$`))
  }
  // Dialogs/popovers are painted with layer-2 in DSH: keep it opaque or the page bleeds through.
  assert.match(translucent['--dsw-alias-bg-layer-2'].light, /^oklch\(/)
  assert.match(translucent['--dsw-alias-bg-layer-2'].dark, /^oklch\(/)
})