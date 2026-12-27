import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BUILTIN_BY_ID, OFFICIAL_PACKS } from '../src/shared/packs.ts'
import { OFFICIAL_MARKET_WALLPAPERS } from '../src/shared/market-official.generated.ts'
import { validateMarketIndex } from '../src/shared/schema.ts'
import { installPackBuffer, knownPacks, readState, sha256 } from './store-bridge.mjs'
import { mkTmpDir } from './helpers.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const marketDir = resolve(here, '..', '..', '..', 'docs', 'vyra-theme-market')
const indexPath = resolve(marketDir, 'index.json')
const built = existsSync(indexPath)

test('published market artifacts (docs/vyra-theme-market) exist and validate', { skip: !built && 'run `npm run build:market` first' }, () => {
  const index = JSON.parse(readFileSync(indexPath, 'utf8'))
  const check = validateMarketIndex(index)
  assert.equal(check.ok, true, check.errors.join('; '))
  assert.equal(index.schemaVersion, 2)
  assert.equal(index.packs.length, OFFICIAL_PACKS.length, 'every official pack is in the market')
  const ids = new Set(index.packs.map(p => p.id))
  assert.deepEqual([...ids].sort(), OFFICIAL_PACKS.map(p => p.id).sort())

  for (const entry of index.packs) {
    assert.match(entry.url, /^packs\/official\.[a-z]+-1\.\d+\.\d+\.vyratheme$/)
    const file = resolve(marketDir, entry.url)
    assert.ok(existsSync(file), `missing archive ${entry.url}`)
    const buf = readFileSync(file)
    assert.equal(buf.length, entry.size, `size mismatch for ${entry.id}`)
    assert.equal(sha256(buf), entry.sha256, `sha256 mismatch for ${entry.id}`)
    assert.ok(entry.preview && entry.preview.light.bg && entry.preview.dark.accent, `preview missing for ${entry.id}`)
    assert.ok(entry.tags && entry.tags.mood.length > 0)
    assert.equal(entry.builtin, BUILTIN_BY_ID.has(entry.id))
  }
  assert.equal(index.packs.filter(p => p.builtin).length, 4)
  assert.equal(index.packs.filter(p => !p.builtin).length, 11)

  // v2: the wallpaper market ships real, checksummed media + thumbnails
  const wallpapers = index.wallpapers ?? []
  assert.equal(wallpapers.length, 28)
  assert.equal(wallpapers.filter(w => w.kind === 'video').length, 21)
  assert.equal(wallpapers.filter(w => w.kind === 'image').length, 7)
  assert.equal(wallpapers.filter(w => w.official).length, 19, '19 official aurora-dream dynamic videos are click-to-download')
  assert.deepEqual(OFFICIAL_MARKET_WALLPAPERS, wallpapers.filter(w => w.official), 'host overlay snapshot must match docs market index; rerun npm run build:market')
  for (const wp of wallpapers) {
    assert.match(wp.id, /^market\.[a-z0-9-]+$/)
    assert.match(wp.url, /^wallpapers\/[a-z0-9-]+\.(jpg|mp4)$/)
    const media = readFileSync(resolve(marketDir, wp.url))
    assert.equal(media.length, wp.size, `size mismatch for ${wp.id}`)
    assert.equal(sha256(media), wp.sha256, `sha256 mismatch for ${wp.id}`)
    assert.ok(wp.thumb && /^wallpapers\/thumbs\/[a-z0-9-]+\.jpg$/.test(wp.thumb), `thumb missing for ${wp.id}`)
    const thumb = readFileSync(resolve(marketDir, wp.thumb))
    assert.equal(thumb.length, wp.thumbSize, `thumb size mismatch for ${wp.id}`)
    assert.equal(sha256(thumb), wp.thumbSha256, `thumb sha mismatch for ${wp.id}`)
    if (wp.official) {
      assert.equal(wp.kind, 'video')
      assert.equal(wp.theme, undefined, 'official dynamic videos stay standalone; bundled stills are theme-paired')
    } else {
      assert.ok(ids.has(wp.theme), `${wp.id}: unknown theme ${wp.theme}`)
    }
  }
})

test('every non-built-in archive installs through the real host store; built-ins are refused', { skip: !built && 'run `npm run build:market` first' }, () => {
  const index = JSON.parse(readFileSync(indexPath, 'utf8'))
  const dir = mkTmpDir()
  const builtin = index.packs.find(p => p.builtin)
  assert.throws(
    () => installPackBuffer(dir, readFileSync(resolve(marketDir, builtin.url)), { expectedSha256: builtin.sha256 }),
    e => e.code === 'builtin',
  )
  for (const entry of index.packs.filter(p => !p.builtin)) {
    const buf = readFileSync(resolve(marketDir, entry.url))
    const { manifest } = installPackBuffer(dir, buf, { expectedSha256: entry.sha256 })
    assert.equal(manifest.id, entry.id)
    assert.equal(manifest.version, entry.version)
  }
  assert.equal(knownPacks(dir).length, 17, '4 built in + 2 special modes + 11 installed = full catalog known')
  assert.equal(Object.keys(readState(dir).installed).length, 11)
})