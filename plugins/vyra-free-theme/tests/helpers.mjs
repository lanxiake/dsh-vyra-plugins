/** Shared test helpers: temp dirs, pack fixtures, OKLCH → WCAG contrast. */
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BUILTIN_PACKS, OFFICIAL_PACKS } from '../src/shared/packs.ts'
import { writeZip } from '../src/host/zip.ts'

export function mkTmpDir(prefix = 'vyra-theme-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

export function makePack(overrides = {}) {
  const base = JSON.parse(JSON.stringify(BUILTIN_PACKS[0]))
  // Default to a non-built-in id: built-in ids are refused by the installer.
  const pack = { ...base, id: 'official.sample', ...overrides }
  if (overrides.tags) pack.tags = { ...base.tags, ...overrides.tags }
  if (overrides.tokens) pack.tokens = { ...base.tokens, ...overrides.tokens }
  return pack
}

/** Build a `.vyratheme` archive in memory from a manifest + extra entries. */
export function packZip(pack, extra = {}) {
  const entries = [
    { name: 'pack.json', data: Buffer.from(JSON.stringify(pack), 'utf8') },
    { name: 'LICENSE', data: Buffer.from(pack.license === 'MIT' ? 'MIT License\n' : 'License\n', 'utf8') },
    { name: 'CREDITS.md', data: Buffer.from('# Credits\n', 'utf8') },
  ]
  for (const [name, data] of Object.entries(extra)) {
    entries.push({ name, data: Buffer.isBuffer(data) ? data : Buffer.from(data) })
  }
  return writeZip(entries)
}

// ── colour maths ───────────────────────────────────────────────────────────

const clamp01 = v => Math.max(0, Math.min(1, v))

/** OKLCH (L 0..1, C, H degrees) → linear sRGB (may be out of gamut; clamped for luminance). */
export function oklchToLinear(L, C, H) {
  const h = (H * Math.PI) / 180
  const a = C * Math.cos(h)
  const b = C * Math.sin(h)
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b
  const s_ = L - 0.0894841775 * a - 1.291485548 * b
  const l3 = l_ ** 3
  const m3 = m_ ** 3
  const s3 = s_ ** 3
  return [
    clamp01(4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3),
    clamp01(-1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3),
    clamp01(-0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3),
  ]
}

export function parseOklch(value) {
  const m = /^oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)\s*\)$/.exec(String(value).trim())
  if (!m) throw new Error(`not a plain oklch() value: ${value}`)
  return { L: Number(m[1]) / 100, C: Number(m[2]), H: Number(m[3]) }
}

export function luminance(value) {
  const { L, C, H } = parseOklch(value)
  const [r, g, b] = oklchToLinear(L, C, H)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrast(fg, bg) {
  const a = luminance(fg)
  const b = luminance(bg)
  const [hi, lo] = a > b ? [a, b] : [b, a]
  return (hi + 0.05) / (lo + 0.05)
}

export function writePackDir(dir, pack, extra = {}) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'pack.json'), JSON.stringify(pack, null, 2))
  writeFileSync(join(dir, 'LICENSE'), `${pack.license} License\n`)
  writeFileSync(join(dir, 'CREDITS.md'), '# Credits\n')
  for (const [name, data] of Object.entries(extra)) {
    const target = join(dir, name)
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(target, data)
  }
}

export { OFFICIAL_PACKS, BUILTIN_PACKS }