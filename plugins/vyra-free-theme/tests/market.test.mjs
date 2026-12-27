import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { MARKET_URL, entryStatus, isRevoked, marketUrlCandidates, mergeMarket, mergeWallpaperMarket, resolveEntryUrl } from '../src/shared/market.ts'
import { compareSemver, validateMarketIndex } from '../src/shared/schema.ts'
import { fetchMarketIndex, installFromMarket, installWallpaperFromMarket, MarketError, readMarketCache } from '../src/host/market.ts'
import { sha256 } from '../src/host/store.ts'
import { MARKET_WALLPAPERS } from '../src/shared/market-wallpapers.ts'
import { OFFICIAL_PACKS, mkTmpDir, packZip } from './helpers.mjs'
import { knownPacks, patchState, readState } from './store-bridge.mjs'

const petal = OFFICIAL_PACKS.find(p => p.id === 'official.petal')
const INDEX_URL = 'https://example.test/market/index.json'

function toArrayBuffer(buf) {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
}

function entryFor(pack, zipBuf, url = `packs/${pack.id}-${pack.version}.vyratheme`) {
  return { id: pack.id, name: pack.name, version: pack.version, kind: 'theme', tags: pack.tags, size: zipBuf.length, sha256: sha256(zipBuf), url, license: 'MIT' }
}

function indexOf(packs, extra = {}) {
  return { schemaVersion: 1, generatedAt: '2026-12-24T00:00:00Z', packs, ...extra }
}

/** Tiny valid-looking JPEG bytes (enough for magic sniffing) + a market index entry. */
function tinyJpeg(padding = 64) {
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(padding, 7)])
}

function wallpaperEntry(overrides = {}) {
  const media = tinyJpeg()
  return {
    id: 'market.petal', name: '桃夭春色', poem: '灼灼其华', kind: 'image', version: '1.0.0',
    tags: { mood: ['warm'], time: ['morning'], season: ['spring'] },
    theme: 'official.petal', size: media.length, sha256: sha256(media),
    url: 'wallpapers/petal.jpg', license: 'CC0-1.0', credit: 'Vyra 画室', preview: { top: '#f6dfe2', bottom: '#fbf0ee' },
    ...overrides,
  }
}

/** Fake fetch: map url → Buffer (zip/json) or a function; unknown urls → 404, { fail: true } → throws. */
function fakeFetch(routes) {
  const calls = []
  const fetchImpl = async url => {
    calls.push(url)
    const route = routes[url]
    if (route === undefined) return { ok: false, status: 404, json: async () => null, arrayBuffer: async () => toArrayBuffer(Buffer.alloc(0)) }
    if (route.fail) throw new Error('ECONNREFUSED')
    if (Buffer.isBuffer(route)) {
      return {
        ok: true,
        status: 200,
        json: async () => JSON.parse(route.toString('utf8')),
        arrayBuffer: async () => toArrayBuffer(route),
      }
    }
    const body = Buffer.from(JSON.stringify(route))
    return { ok: true, status: 200, json: async () => JSON.parse(body.toString('utf8')), arrayBuffer: async () => toArrayBuffer(body) }
  }
  return { fetchImpl, calls }
}

test('compareSemver orders releases and pre-releases', () => {
  assert.equal(compareSemver('1.0.1', '1.0.0') > 0, true)
  assert.equal(compareSemver('2.0.0', '1.9.9') > 0, true)
  assert.equal(compareSemver('1.0.0', '1.0.0'), 0)
  assert.equal(compareSemver('1.0.0', '1.0.0-rc.1') > 0, true)
  assert.equal(compareSemver('1.0.0-rc.2', '1.0.0-rc.1') > 0, true)
})

test('validateMarketIndex accepts a clean index and rejects malformed entries', () => {
  const zip = packZip(petal)
  const good = indexOf([entryFor(petal, zip)])
  assert.equal(validateMarketIndex(good).ok, true)
  // v2 without wallpapers is still valid; wallpapers require v2.
  assert.equal(validateMarketIndex({ ...good, schemaVersion: 2 }).ok, true)
  assert.equal(validateMarketIndex({ ...good, wallpapers: [wallpaperEntry()] }).ok, false)
  assert.equal(validateMarketIndex({ ...good, schemaVersion: 2, wallpapers: [wallpaperEntry()] }).ok, true)
  assert.equal(validateMarketIndex({ ...good, schemaVersion: 2, wallpapers: [{ ...wallpaperEntry(), id: 'wp.mist' }] }).ok, false)
  assert.equal(validateMarketIndex({ ...good, schemaVersion: 2, wallpapers: [wallpaperEntry(), wallpaperEntry()] }).ok, false)
  assert.equal(validateMarketIndex({ ...good, schemaVersion: 2, wallpapers: [{ ...wallpaperEntry(), sha256: 'zz' }] }).ok, false)
  assert.equal(validateMarketIndex({ ...good, schemaVersion: 2, wallpapers: [{ ...wallpaperEntry(), official: true }] }).ok, true)
  assert.equal(validateMarketIndex({ ...good, schemaVersion: 2, wallpapers: [{ ...wallpaperEntry(), official: 'yes' }] }).ok, false)
  assert.equal(validateMarketIndex({ ...good, packs: [{ ...good.packs[0], sha256: 'zz' }] }).ok, false)
  assert.equal(validateMarketIndex({ ...good, packs: [{ ...good.packs[0], url: '../evil' }] }).ok, false)
  assert.equal(validateMarketIndex({ ...good, packs: [{ ...good.packs[0], size: -1 }] }).ok, false)
  assert.equal(validateMarketIndex({ ...good, revoked: [42] }).ok, false)
})

test('entryStatus / mergeMarket / isRevoked', () => {
  const zip = packZip(petal)
  const e = entryFor(petal, zip)
  const index = indexOf([e], { revoked: [`official.other@${e.version}`, 'official.bad'] })
  assert.equal(entryStatus(e, undefined, index.revoked), 'not-installed')
  assert.equal(entryStatus(e, e.version, index.revoked), 'installed')
  assert.equal(entryStatus(e, '0.9.0', index.revoked), 'update-available')
  assert.equal(entryStatus({ ...e, id: 'official.bad' }, undefined, index.revoked), 'revoked')
  assert.equal(entryStatus({ ...e, id: 'official.other' }, e.version, index.revoked), 'revoked')
  assert.equal(isRevoked(index.revoked, 'official.fine', e.version), false)

  const rows = mergeMarket(index, { 'official.petal': '0.9.0' })
  assert.equal(rows[0].status, 'update-available')
  assert.equal(rows[0].installedVersion, '0.9.0')
})

test('mergeWallpaperMarket attaches download status to index wallpapers', () => {
  const wp = wallpaperEntry()
  const index = indexOf([], { schemaVersion: 2, wallpapers: [wp] })
  const rows = mergeWallpaperMarket(index, { 'market.petal': '1.0.0' })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].id, 'market.petal')
  assert.equal(rows[0].status, 'installed')
  assert.equal(mergeWallpaperMarket(index, {}).length, 1)
  assert.equal(mergeWallpaperMarket(index, {})[0].status, 'not-installed')
  assert.deepEqual(mergeWallpaperMarket(indexOf([]), {}), [])
})

test('resolveEntryUrl resolves relative urls against baseUrl or the index location', () => {
  assert.equal(resolveEntryUrl({}, { url: 'https://cdn.test/a.vyratheme' }, INDEX_URL), 'https://cdn.test/a.vyratheme')
  assert.equal(resolveEntryUrl({}, { url: 'packs/a.vyratheme' }, INDEX_URL), 'https://example.test/market/packs/a.vyratheme')
  assert.equal(resolveEntryUrl({ baseUrl: 'https://cdn.test/packs' }, { url: 'a.vyratheme' }, INDEX_URL), 'https://cdn.test/packs/a.vyratheme')
  assert.equal(resolveEntryUrl({ baseUrl: 'https://cdn.test/packs/' }, { url: 'a.vyratheme' }, INDEX_URL), 'https://cdn.test/packs/a.vyratheme')
})

test('marketUrlCandidates: default tries the domestic mirror first, then jsDelivr / Pages / raw fallbacks; an override replaces the list', () => {
  const def = marketUrlCandidates({})
  assert.equal(def[0], MARKET_URL)
  assert.ok(MARKET_URL.startsWith('https://ghproxy.net/https://raw.githubusercontent.com/'), MARKET_URL)
  assert.equal(def.length, 6)
  assert.ok(def[1].startsWith('https://fastly.jsdelivr.net/gh/'))
  assert.ok(def[2].startsWith('https://cdn.jsdelivr.net/gh/'))
  assert.ok(def[3].startsWith('https://gcore.jsdelivr.net/gh/'))
  assert.ok(def.some(u => u.startsWith('https://lanxiake.github.io/')))
  assert.ok(def.at(-1).startsWith('https://raw.githubusercontent.com/'))
  assert.equal(new Set(def).size, def.length, 'no duplicate candidates')
  assert.deepEqual(marketUrlCandidates({ marketUrl: 'https://x.test/i.json' }), ['https://x.test/i.json'])
})

test('fetchMarketIndex: tries the domestic mirror first, falls through to the next mirror, caches to disk, and serves the cache inside the TTL', async () => {
  const dir = mkTmpDir()
  const state = patchState(dir, { marketUrl: null })
  const zip = packZip(petal)
  const idx = indexOf([entryFor(petal, zip)])
  const cands = marketUrlCandidates(state)
  // first candidate (ghproxy.net) is unreachable → the second one (fastly.jsdelivr.net) answers
  const { fetchImpl, calls } = fakeFetch({ [cands[1]]: idx })
  const fresh = await fetchMarketIndex(dir, state, { fetchImpl })
  assert.equal(fresh.fromCache, false)
  assert.equal(fresh.url, cands[1])
  assert.equal(fresh.index.packs.length, 1)
  assert.equal(fresh.index.wallpapers.filter(w => w.official).length, 19, 'official click-to-download videos are merged into the index')
  assert.deepEqual(calls, [cands[0], cands[1]], 'candidate order must be domestic mirror first')
  assert.ok(readMarketCache(dir))
  assert.deepEqual(readdirSync(dir).filter(f => f.includes('.tmp-')), [], 'cache write must not leave a .tmp-* file behind')

  // second call within TTL: no network at all
  const cached = await fetchMarketIndex(dir, state, { fetchImpl })
  assert.equal(cached.fromCache, true)
  assert.equal(cached.index.wallpapers.filter(w => w.official).length, 19)
  assert.equal(calls.length, 2)

  // force bypasses the TTL
  await fetchMarketIndex(dir, state, { fetchImpl, force: true })
  assert.equal(calls.length, 4)
})

test('fetchMarketIndex: invalid index is skipped; all failures → cached copy; no cache → MarketError', async () => {
  const dir = mkTmpDir()
  const state = patchState(dir, { marketUrl: null })

  const bad = fakeFetch({ [MARKET_URL]: { schemaVersion: 99 } })
  await assert.rejects(() => fetchMarketIndex(dir, state, { fetchImpl: bad.fetchImpl }), e => e instanceof MarketError && e.code === 'unreachable')

  // seed the cache with a valid response, then go offline
  const zip = packZip(petal)
  const ok = fakeFetch({ [MARKET_URL]: indexOf([entryFor(petal, zip)]) })
  await fetchMarketIndex(dir, state, { fetchImpl: ok.fetchImpl, force: true })

  const offline = fakeFetch({})
  const fallback = await fetchMarketIndex(dir, state, { fetchImpl: offline.fetchImpl, force: true })
  assert.equal(fallback.fromCache, true)
  assert.equal(fallback.index.packs[0].id, 'official.petal')
  assert.equal(fallback.index.wallpapers.filter(w => w.official).length, 19, 'cached fallback still exposes the official download list')
})

test('fetchMarketIndex: a cache recorded for another marketUrl is bypassed so overrides fetch fresh entries', async () => {
  const dir = mkTmpDir()
  const state = patchState(dir, { marketUrl: null })
  const zip = packZip(petal)
  const first = fakeFetch({ [MARKET_URL]: indexOf([entryFor(petal, zip)]) })
  await fetchMarketIndex(dir, state, { fetchImpl: first.fetchImpl })
  const override = patchState(dir, { marketUrl: INDEX_URL })
  const second = fakeFetch({ [INDEX_URL]: indexOf([entryFor(petal, zip)]) })
  const fresh = await fetchMarketIndex(dir, override, { fetchImpl: second.fetchImpl })
  assert.equal(fresh.fromCache, false)
  assert.equal(fresh.url, INDEX_URL)
  assert.equal(fresh.index.wallpapers.filter(w => w.official).length, 19)
  assert.deepEqual(second.calls, [INDEX_URL])
})

test('installFromMarket: index → download → sha256 → install → pack is usable', async () => {
  const dir = mkTmpDir()
  patchState(dir, { marketUrl: INDEX_URL })
  const zip = packZip(petal)
  const entry = entryFor(petal, zip)
  const routes = {
    [INDEX_URL]: indexOf([entry]),
    [`https://example.test/market/${entry.url}`]: zip,
  }
  const { fetchImpl } = fakeFetch(routes)

  const { result, entry: installedEntry } = await installFromMarket(dir, 'official.petal', { fetchImpl })
  assert.equal(result.manifest.id, 'official.petal')
  assert.equal(installedEntry.sha256, entry.sha256)
  assert.equal(readState(dir).installed['official.petal'], petal.version)
  assert.ok(knownPacks(dir).some(p => p.id === 'official.petal' && p.name === petal.name))
})

test('installFromMarket: tampered archive → checksum; unknown id → not-found; revoked → revoked', async () => {
  const dir = mkTmpDir()
  patchState(dir, { marketUrl: INDEX_URL })
  const zip = packZip(petal)
  const entry = entryFor(petal, zip)
  const url = `https://example.test/market/${entry.url}`

  const tampered = fakeFetch({ [INDEX_URL]: indexOf([entry]), [url]: Buffer.concat([zip, Buffer.from('x')]) })
  await assert.rejects(() => installFromMarket(dir, 'official.petal', { fetchImpl: tampered.fetchImpl, force: true }), e => e instanceof MarketError && e.code === 'checksum')

  const missing = fakeFetch({ [INDEX_URL]: indexOf([entry]), [url]: zip })
  await assert.rejects(() => installFromMarket(dir, 'official.nope', { fetchImpl: missing.fetchImpl, force: true }), e => e instanceof MarketError && e.code === 'not-found')

  const revoked = fakeFetch({ [INDEX_URL]: indexOf([entry], { revoked: [`official.petal@${entry.version}`] }), [url]: zip })
  await assert.rejects(() => installFromMarket(dir, 'official.petal', { fetchImpl: revoked.fetchImpl, force: true }), e => e instanceof MarketError && e.code === 'revoked')

  assert.deepEqual(readState(dir).installed, {})
})

test('installFromMarket: a built-in pack id is refused (built-ins ship with the plugin)', async () => {
  const dir = mkTmpDir()
  patchState(dir, { marketUrl: INDEX_URL })
  const ripple = OFFICIAL_PACKS.find(p => p.id === 'official.ripple')
  const zip = packZip(ripple)
  const entry = entryFor(ripple, zip)
  const url = `https://example.test/market/${entry.url}`
  const { fetchImpl } = fakeFetch({ [INDEX_URL]: indexOf([entry]), [url]: zip })
  await assert.rejects(() => installFromMarket(dir, 'official.ripple', { fetchImpl, force: true }), e => e instanceof MarketError && e.code === 'builtin')
  assert.deepEqual(readState(dir).installed, {})
})

test('installWallpaperFromMarket: v2 index → download → sha256 → install → downloadable again', async () => {
  const dir = mkTmpDir()
  patchState(dir, { marketUrl: INDEX_URL })
  const media = tinyJpeg(128)
  const thumb = tinyJpeg(32)
  const entry = wallpaperEntry({ size: media.length, sha256: sha256(media), thumb: 'wallpapers/thumbs/petal.jpg', thumbSha256: sha256(thumb), thumbSize: thumb.length })
  const routes = {
    [INDEX_URL]: indexOf([], { schemaVersion: 2, wallpapers: [entry] }),
    'https://example.test/market/wallpapers/petal.jpg': media,
    'https://example.test/market/wallpapers/thumbs/petal.jpg': thumb,
  }
  const { fetchImpl } = fakeFetch(routes)

  const { wallpaper } = await installWallpaperFromMarket(dir, 'market.petal', { fetchImpl })
  assert.equal(wallpaper.id, 'market.petal')
  assert.equal(wallpaper.source, 'market')
  assert.equal(wallpaper.kind, 'image')
  assert.equal(wallpaper.theme, 'official.petal')
  assert.equal(readState(dir).installedWallpapers['market.petal'], entry.version)

  // checksum mismatch → rejected, nothing registered
  const bad = wallpaperEntry({ sha256: '0'.repeat(64) })
  const badFetch = fakeFetch({ [INDEX_URL]: indexOf([], { schemaVersion: 2, wallpapers: [bad] }), 'https://example.test/market/wallpapers/petal.jpg': media })
  await assert.rejects(() => installWallpaperFromMarket(dir, 'market.petal', { fetchImpl: badFetch.fetchImpl, force: true }), e => e instanceof MarketError && e.code === 'checksum')

  const missing = fakeFetch({ [INDEX_URL]: indexOf([], { schemaVersion: 2, wallpapers: [entry] }) })
  await assert.rejects(() => installWallpaperFromMarket(dir, 'market.nope', { fetchImpl: missing.fetchImpl, force: true }), e => e instanceof MarketError && e.code === 'not-found')
})

test('market wallpaper seeds agree with the v2 schema', () => {
  for (const seed of MARKET_WALLPAPERS) {
    assert.match(seed.id, /^market\.[a-z0-9-]+$/)
    assert.ok(seed.kind === 'image' || seed.kind === 'video')
    assert.equal(seed.source, 'market')
    assert.match(seed.url, /^wallpapers\/[a-z0-9-]+\.(jpg|mp4)$/)
    assert.match(seed.thumbUrl, /^wallpapers\/thumbs\/[a-z0-9-]+\.jpg$/)
  }
})