#!/usr/bin/env node
/**
 * Build the static, self-hosted Vyra Theme Market:
 *
 *   docs/vyra-theme-market/index.json
 *   docs/vyra-theme-market/packs/<id>-<version>.vyratheme   (deterministic zip)
 *
 * The repo publishes `docs/` through GitHub Pages, so the index ends up at
 * https://lanxiake.github.io/dsh-vyra-plugins/vyra-theme-market/index.json
 * (mirrors: jsDelivr, raw.githubusercontent — see src/shared/market.ts).
 *
 * Every archive contains pack.json + LICENSE + CREDITS.md and passes the same
 * validatePackManifest() the host runs before installing; entry URLs are
 * relative so the whole folder can be mirrored to any static host.
 *
 * Usage: node scripts/build-market.mjs [--out <dir>]
 */
import { build } from 'esbuild'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = resolve(root, '..', '..')
const outArg = process.argv.indexOf('--out')
const outDir = outArg > 0 && process.argv[outArg + 1] ? resolve(process.argv[outArg + 1]) : resolve(repoRoot, 'docs', 'vyra-theme-market')

/** Load the TS sources through esbuild (in memory, no temp files, no tsx needed). */
async function loadSources() {
  const entry = `
    export { OFFICIAL_PACKS, BUILTIN_PACK_IDS, DEFAULT_PACK_ID } from './src/shared/packs.ts'
    export { MARKET_WALLPAPERS } from './src/shared/market-wallpapers.ts'
    export { writeZip, readZip } from './src/host/zip.ts'
    export { sha256 } from './src/host/store.ts'
    export { validateMarketIndex, validateMarketWallpaperEntry, validatePackManifest } from './src/shared/schema.ts'
  `
  const result = await build({
    stdin: { contents: entry, resolveDir: root, loader: 'ts', sourcefile: 'market-entry.ts' },
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: ['node20'],
    write: false,
    logLevel: 'warning',
  })
  const code = result.outputFiles[0].text
  return import(`data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`)
}

const { OFFICIAL_PACKS, BUILTIN_PACK_IDS, DEFAULT_PACK_ID, MARKET_WALLPAPERS, writeZip, readZip, sha256, validateMarketIndex, validateMarketWallpaperEntry, validatePackManifest } = await loadSources()

const LICENSE_TEXT = `MIT License

Copyright (c) 2026 Vyra (https://github.com/lanxiake/dsh-vyra-plugins)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`

const CREDITS_TEXT = `# Credits

- Palette (OKLCH light/dark token pairs): migrated from dsh-bloom-theme (MIT, Copyright (c) webkubor).
- Mood / time / season tags: Vyra theme studio.
- Wallpaper pairing: this pack recommends an original AI-painted wallpaper from the Vyra wallpaper market (CC0-1.0, Vyra 画室). No third-party images, no external URLs, nothing to license.
`

function buildZip(pack) {
  const manifest = `${JSON.stringify(pack, null, 2)}\n`
  return writeZip([
    { name: 'pack.json', data: Buffer.from(manifest, 'utf8') },
    { name: 'LICENSE', data: Buffer.from(LICENSE_TEXT, 'utf8') },
    { name: 'CREDITS.md', data: Buffer.from(CREDITS_TEXT, 'utf8') },
  ])
}

function entryFor(pack, zip) {
  const t = pack.tokens
  return {
    id: pack.id,
    name: pack.name,
    nameEn: pack.nameEn,
    glyph: pack.glyph,
    poem: pack.poem,
    description: pack.description,
    version: pack.version,
    kind: 'theme',
    license: pack.license,
    author: pack.author,
    minApp: pack.minApp,
    builtin: BUILTIN_PACK_IDS.includes(pack.id),
    tags: pack.tags,
    size: zip.length,
    sha256: sha256(zip),
    url: `packs/${pack.id}-${pack.version}.vyratheme`,
    preview: {
      light: { bg: t.bgL, accent: t.accentL },
      dark: { bg: t.bgD, accent: t.accentD },
    },
  }
}

// ── build in memory first; nothing is written unless every check passes ─────
const packsDir = join(outDir, 'packs')
const files = new Map() // relative path → Buffer
const entries = []

for (const pack of OFFICIAL_PACKS) {
  const check = validatePackManifest(pack)
  if (!check.ok) {
    console.error(`[market] invalid manifest for ${pack.id}: ${check.errors.join('; ')}`)
    process.exit(1)
  }
  const zip = buildZip(pack)
  // self-check: the archive the host will download must round-trip
  const roundTrip = readZip(zip)
  if (roundTrip.length !== 3 || roundTrip[0].name !== 'pack.json') {
    console.error(`[market] zip self-check failed for ${pack.id}`)
    process.exit(1)
  }
  const entry = entryFor(pack, zip)
  entries.push(entry)
  files.set(entry.url, zip)
}

// ── wallpapers (schema v2): files are authored under docs/.../wallpapers, the
// index only records their checksums + relative URLs. Nothing is downloaded here.
const wpEntries = []
for (const seed of MARKET_WALLPAPERS) {
  const mediaPath = join(outDir, seed.url)
  const thumbPath = seed.thumbUrl ? join(outDir, seed.thumbUrl) : null
  if (!existsSync(mediaPath)) {
    console.error(`[market] missing wallpaper file: ${mediaPath}`)
    process.exit(1)
  }
  const media = readFileSync(mediaPath)
  const thumb = thumbPath && existsSync(thumbPath) ? readFileSync(thumbPath) : null
  if (thumbPath && !thumb) {
    console.error(`[market] missing wallpaper thumbnail: ${thumbPath}`)
    process.exit(1)
  }
  const entry = {
    id: seed.id,
    name: seed.name,
    ...(seed.poem ? { poem: seed.poem } : {}),
    kind: seed.kind,
    version: seed.version,
    tags: seed.tags,
    ...(seed.theme ? { theme: seed.theme } : {}),
    ...(seed.official ? { official: true } : {}),
    size: media.length,
    sha256: sha256(media),
    url: seed.url,
    ...(seed.thumbUrl ? { thumb: seed.thumbUrl } : {}),
    ...(thumb ? { thumbSha256: sha256(thumb), thumbSize: thumb.length } : {}),
    ...(seed.duration ? { duration: seed.duration } : {}),
    ...(seed.license ? { license: seed.license } : {}),
    ...(seed.credit ? { credit: seed.credit } : {}),
    ...(seed.preview ? { preview: seed.preview } : {}),
  }
  const check = validateMarketWallpaperEntry(entry)
  if (!check.ok) {
    console.error(`[market] invalid wallpaper entry ${seed.id}: ${check.errors.join('; ')}`)
    process.exit(1)
  }
  wpEntries.push(entry)
}

// Keep generatedAt stable when nothing changed, so rebuilds are no-op diffs.
const indexPath = join(outDir, 'index.json')
let previous = null
try { previous = JSON.parse(readFileSync(indexPath, 'utf8')) } catch { /* first build */ }
const packsJson = JSON.stringify(entries)
const wallpapersJson = JSON.stringify(wpEntries)
const unchanged = previous && previous.schemaVersion === 2 && JSON.stringify(previous.packs) === packsJson && JSON.stringify(previous.wallpapers) === wallpapersJson && typeof previous.generatedAt === 'string'
const generatedAt = unchanged ? previous.generatedAt : new Date().toISOString()

const index = { schemaVersion: 2, generatedAt, packs: entries, wallpapers: wpEntries }
const indexCheck = validateMarketIndex(index)
if (!indexCheck.ok) {
  console.error(`[market] index failed validation:\n  - ${indexCheck.errors.join('\n  - ')}`)
  process.exit(1)
}
const indexText = `${JSON.stringify(index, null, 2)}\n`

// Host-side snapshot of the 19 official click-to-download videos. The host
// overlays these entries onto any cached/remote market index so the download
// list stays visible after upgrading from a cache that predates 0.4.8.
const officialEntries = wpEntries.filter(w => w.official)
const officialTsPath = join(root, 'src', 'shared', 'market-official.generated.ts')
const officialTs = `// AUTO-GENERATED by scripts/build-market.mjs — do not edit by hand.
// Snapshot of the official dynamic-video market entries (served from docs/vyra-theme-market).
import type { MarketWallpaperEntry } from './types.js'

export const OFFICIAL_MARKET_WALLPAPERS: MarketWallpaperEntry[] = ${JSON.stringify(officialEntries, null, 2)}
`

// ── write ──────────────────────────────────────────────────────────────────
mkdirSync(packsDir, { recursive: true })
for (const [rel, buf] of files) writeFileSync(join(outDir, rel), buf)
if (!existsSync(officialTsPath) || readFileSync(officialTsPath, 'utf8') !== officialTs) writeFileSync(officialTsPath, officialTs, 'utf8')

// prune archives that are no longer part of the catalog
const wanted = new Set([...files.keys()].map(p => p.split('/').pop()))
for (const name of readdirSync(packsDir)) {
  if (name.endsWith('.vyratheme') && !wanted.has(name)) rmSync(join(packsDir, name), { force: true })
}

const indexChanged = !existsSync(indexPath) || readFileSync(indexPath, 'utf8') !== indexText
if (indexChanged) writeFileSync(indexPath, indexText, 'utf8')

const totalPackBytes = [...files.values()].reduce((n, b) => n + b.length, 0)
const totalWpBytes = wpEntries.reduce((n, w) => n + w.size, 0)
console.log(`[market] ${outDir}`)
console.log(`[market] ${entries.length} packs (${BUILTIN_PACK_IDS.length} built in, default ${DEFAULT_PACK_ID}), ${(totalPackBytes / 1024).toFixed(1)} KB of archives; ${wpEntries.length} wallpapers (${wpEntries.filter(w => w.kind === 'video').length} videos), ${(totalWpBytes / 1024).toFixed(1)} KB of media; ${(statSync(indexPath).size / 1024).toFixed(1)} KB index.json`)
console.log(`[market] index.json ${indexChanged ? 'written' : 'unchanged'}, generatedAt ${generatedAt}`)