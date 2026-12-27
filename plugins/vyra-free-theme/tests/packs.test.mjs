import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BUILTIN_BY_ID, BUILTIN_PACKS, CURATED_PACK_IDS, DEFAULT_PACK_ID, OFFICIAL_BY_ID, OFFICIAL_PACKS } from '../src/shared/packs.ts'
import { validatePackManifest } from '../src/shared/schema.ts'
import { buildThemeCss, buildThemeTokenOverrides, packBlock } from '../src/shared/tokens.ts'
import { BUILTIN_WALLPAPERS, BUILTIN_WALLPAPER_IDS, DEFAULT_WALLPAPER_ID } from '../src/shared/wallpapers.ts'
import { MARKET_WALLPAPERS } from '../src/shared/market-wallpapers.ts'
import { buildInteractionCss, buildNativeCss } from '../src/shared/interactions.ts'
import { makeWallpaperPack, contrastRatio, samplePreview } from '../src/shared/palette.ts'
import { MOODS, SEASONS, TIMES } from '../src/shared/types.ts'
import { contrast } from './helpers.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPO_ROOT = resolve(ROOT, '..', '..')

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

test('built-in set is the 4 curated themes and contains the default', () => {
  assert.equal(BUILTIN_PACKS.length, 4)
  assert.deepEqual(BUILTIN_PACKS.map(p => p.id), [...CURATED_PACK_IDS])
  for (const id of BUILTIN_BY_ID.keys()) assert.ok(OFFICIAL_BY_ID.has(id), id)
  assert.equal(DEFAULT_PACK_ID, 'official.ripple')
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

test('every curated theme pairs with a built-in wallpaper; bundled wallpapers include the default video', () => {
  const legacyBuiltin = new Set(['official.mist', 'official.sage', 'official.aurora', 'official.mint'])
  for (const pack of BUILTIN_PACKS) {
    const wpId = pack.defaultWallpaper
    assert.ok(wpId, `${pack.id} has no defaultWallpaper`)
    assert.ok(BUILTIN_WALLPAPER_IDS.includes(wpId), `${pack.id} → ${wpId} is not a built-in wallpaper`)
    const wp = BUILTIN_WALLPAPERS.find(w => w.id === wpId)
    assert.equal(wp.theme, pack.id)
  }
  for (const pack of OFFICIAL_PACKS.filter(p => !BUILTIN_BY_ID.has(p.id))) {
    if (legacyBuiltin.has(pack.id)) {
      // Retired built-in themes remain in the legacy catalog and keep recommending a bundled wallpaper.
      assert.ok(pack.defaultWallpaper && BUILTIN_WALLPAPER_IDS.includes(pack.defaultWallpaper), `${pack.id} legacy wallpaper`)
    } else {
      assert.equal(pack.defaultWallpaper, undefined, `${pack.id} keeps its wallpaper in the market catalog`)
    }
  }
  // every wallpaper paired to a theme is paired to one of the 4 curated themes
  assert.equal(BUILTIN_WALLPAPER_IDS.includes(DEFAULT_WALLPAPER_ID), true)
  assert.equal(BUILTIN_WALLPAPERS.length, 21)
  assert.equal(new Set(BUILTIN_WALLPAPER_IDS).size, 21)
  assert.equal(BUILTIN_WALLPAPERS.filter(w => w.kind === 'video').length, 1, 'only the default rain-window-video ships in the package')
  assert.equal(BUILTIN_WALLPAPERS.filter(w => w.kind === 'image').length, 20)
  const pairedIds = BUILTIN_WALLPAPERS.filter(w => w.theme).map(w => w.id).sort()
  assert.deepEqual(pairedIds, ['wp.autumn-glasshouse', 'wp.deepsea-library', 'wp.moonlit-rooftop', 'wp.seaside-train'])
  for (const wp of BUILTIN_WALLPAPERS) {
    assert.ok(wp.tags.mood.length >= 1 && wp.tags.time.length >= 1 && wp.tags.season.length >= 1, `${wp.id} needs tags`)
  }
  const defaultWp = BUILTIN_WALLPAPERS.find(w => w.id === DEFAULT_WALLPAPER_ID)
  assert.equal(defaultWp.kind, 'video')
  assert.equal(defaultWp.duration, 5.1)
  assert.equal(defaultWp.file, 'rain-window-video.mp4')
  for (const wp of BUILTIN_WALLPAPERS) {
    assert.equal(wp.source, 'builtin')
    const full = join(ROOT, 'assets', 'wallpapers', wp.file)
    const thumb = join(ROOT, 'assets', 'wallpapers', wp.thumb)
    assert.ok(existsSync(full), `${wp.id} asset missing: ${full}`)
    assert.ok(existsSync(thumb) && statSync(thumb).size > 1_000, `${wp.id} thumb missing: ${thumb}`)
    if (wp.kind === 'video') {
      assert.match(wp.file, /\.mp4$/)
      assert.ok(statSync(full).size > 200_000, 'video asset too small')
      assert.equal(wp.size, statSync(full).size)
      assert.ok(wp.duration >= 5 && wp.duration <= 7, `${wp.id} duration`)
    } else {
      assert.equal(wp.kind, 'image')
      assert.match(wp.file, /^[a-z0-9-]+\.jpg$/)
      assert.ok(statSync(full).size > 10_000, `${wp.id} image tiny`)
      assert.equal(wp.size, statSync(full).size)
    }
    if (wp.theme !== undefined) assert.equal(BUILTIN_BY_ID.has(wp.theme), true)
  }
})

test('19 official dynamic videos stay in the market (click-to-download), not in the plugin package', () => {
  const official = MARKET_WALLPAPERS.filter(w => w.official)
  assert.equal(official.length, 19)
  assert.equal(new Set(official.map(w => w.id)).size, 19)
  const marketDir = join(REPO_ROOT, 'docs', 'vyra-theme-market')
  for (const wp of official) {
    assert.match(wp.id, /^market\.[a-z0-9-]+-video$/)
    assert.equal(wp.kind, 'video')
    assert.equal(wp.source, 'market')
    assert.equal(wp.official, true)
    assert.equal(wp.theme, undefined, 'official videos are not auto-paired; the 4 curated themes pair bundled stills')
    assert.ok(existsSync(join(marketDir, wp.url)), `market media missing: ${wp.url}`)
    assert.ok(existsSync(join(marketDir, wp.thumbUrl)), `market thumb missing: ${wp.thumbUrl}`)
    assert.ok(statSync(join(marketDir, wp.url)).size > 500_000, `market video too small: ${wp.url}`)
    assert.ok(!existsSync(join(ROOT, 'assets', 'wallpapers', wp.file)), `official video must not ship in package: ${wp.file}`)
  }
  // every bundled still has a downloadable dynamic counterpart (rain-window's dynamic is bundled by default).
  for (const wp of BUILTIN_WALLPAPERS.filter(w => w.kind === 'image')) {
    const key = wp.id.slice(3)
    assert.ok(BUILTIN_WALLPAPER_IDS.includes(`${wp.id}-video`) || official.some(v => v.id === `market.${key}-video`), `missing video counterpart for ${wp.id}`)
  }
})

test('interaction skins exist for all 4 curated themes + auto, and native never overrides host controls', () => {
  const css = buildInteractionCss()
  for (const id of CURATED_PACK_IDS) {
    assert.ok(css.includes(`body[data-vyra-pack="${id}"] button:not([disabled])`), id)
    assert.ok(css.includes(`body[data-vyra-pack="${id}"][role="dialog"]`) || css.includes(`body[data-vyra-pack="${id}"] [role="dialog"]`), id)
  }
  assert.ok(css.includes('body[data-vyra-pack="auto.wallpaper"]'))
  assert.ok(css.includes('--vyra-tile-hover-transform'))
  const native = buildNativeCss()
  assert.ok(native.includes('body[data-vyra-pack="official.native"]'))
  assert.ok(!native.includes('--dsw-alias-bg-base'))
  assert.ok(!native.includes('[role="dialog"]'))
})

test('follow-wallpaper palette stays valid and WCAG AA across the full hue wheel', () => {
  for (let hue = 0; hue < 360; hue += 15) {
    const pack = makeWallpaperPack({ hue, chroma: 0.12, lightness: 0.5 })
    const v = validatePackManifest(pack)
    assert.equal(v.ok, true, `hue ${hue}: ${v.errors.join('; ')}`)
    const parse = (s) => {
      const m = /^oklch\((\d+(?:\.\d+)?)%\s+([\d.]+)\s+([\d.]+)\)$/.exec(s)
      assert.ok(m, s)
      return { l: Number(m[1]) / 100, c: Number(m[2]), h: Number(m[3]) }
    }
    assert.ok(contrastRatio(parse(pack.tokens.accentL), parse(pack.tokens.bgL)) >= 4.5, `light contrast hue ${hue}`)
    assert.ok(contrastRatio(parse(pack.tokens.accentD), parse(pack.tokens.bgD)) >= 4.5, `dark contrast hue ${hue}`)
  }
  const seed = samplePreview({ top: '#3d4a78', bottom: '#9aa8ce' })
  assert.ok(seed.hue > 200 && seed.hue < 320, `night sky hue ${seed.hue}`)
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