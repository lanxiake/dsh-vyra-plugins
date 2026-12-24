/**
 * "跟随壁纸" colour brain: derive a full, WCAG-safe Vyra palette from a
 * wallpaper's pixels (or its two-stop preview when pixels are unavailable).
 *
 * Pure TS, no DOM/node built-ins — unit-testable and shared by the client
 * palette engine and tests. The generated pack id is `auto.wallpaper`; the
 * client keeps it out of `snap.packs` and rebuilds its CSS block whenever the
 * sampled hue changes.
 */
import { AUTO_THEME_ID } from './packs.js'
import type { PackManifest, PackPalette } from './types.js'

export interface PaletteSample {
  /** Hue angle in OKLCH degrees, 0–360. */
  hue: number
  /** Average chroma 0–0.37 (OKLCH). */
  chroma: number
  /** Average lightness 0–1 (OKLCH). */
  lightness: number
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))
const normHue = (h: number): number => ((Number.isFinite(h) ? h : 200) % 360 + 360) % 360

function srgbToLinear(c: number): number {
  const v = clamp(c, 0, 255) / 255
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}

function linearToSrgb(v: number): number {
  const c = clamp(v, 0, 1)
  return 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)
}

/** sRGB 0–255 → OKLCH. */
export function rgbToOklch(r: number, g: number, b: number): { l: number; c: number; h: number } {
  const lr = srgbToLinear(r)
  const lg = srgbToLinear(g)
  const lb = srgbToLinear(b)
  const L = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb
  const M = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb
  const S = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb
  const l_ = Math.cbrt(L)
  const m_ = Math.cbrt(M)
  const s_ = Math.cbrt(S)
  const l = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_
  const a = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_
  const bb = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_
  return { l, c: Math.hypot(a, bb), h: normHue((Math.atan2(bb, a) * 180) / Math.PI) }
}

/** OKLCH (l 0–1, c, h degrees) → linear RGB clamped 0–1. */
function oklchToLinear(l: number, c: number, h: number): [number, number, number] {
  const rad = (normHue(h) * Math.PI) / 180
  const a = c * Math.cos(rad)
  const b = c * Math.sin(rad)
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b
  const s_ = l - 0.0894841775 * a - 1.291485548 * b
  const L = l_ ** 3
  const M = m_ ** 3
  const S = s_ ** 3
  return [
    clamp(4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S, 0, 1),
    clamp(-1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S, 0, 1),
    clamp(-0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S, 0, 1),
  ]
}

/** OKLCH → sRGB 0–255. */
export function oklchToRgb(l: number, c: number, h: number): [number, number, number] {
  const [r, g, b] = oklchToLinear(l, c, h)
  return [Math.round(linearToSrgb(r)), Math.round(linearToSrgb(g)), Math.round(linearToSrgb(b))]
}

function luminanceOf(l: number, c: number, h: number): number {
  const [r, g, b] = oklchToLinear(l, c, h)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG contrast ratio between two OKLCH colours. */
export function contrastRatio(a: { l: number; c: number; h: number }, b: { l: number; c: number; h: number }): number {
  const la = luminanceOf(a.l, a.c, a.h)
  const lb = luminanceOf(b.l, b.c, b.h)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/** Parse #rgb / #rrggbb into OKLCH; null when not a hex colour. */
export function hexToOklch(hex: string): { l: number; c: number; h: number } | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex ?? '').trim())
  if (!m) return null
  let raw = m[1]
  if (raw.length === 3) raw = raw.split('').map(ch => ch + ch).join('')
  const r = parseInt(raw.slice(0, 2), 16)
  const g = parseInt(raw.slice(2, 4), 16)
  const b = parseInt(raw.slice(4, 6), 16)
  return rgbToOklch(r, g, b)
}

/**
 * Sample a wallpaper's RGBA pixels (e.g. a 32×20 canvas) into a palette seed.
 * Saturated pixels dominate the hue vote; lightness averages everything so
 * dark night skies and bright misty mornings both stay recognisable.
 */
export function samplePixels(pixels: ArrayLike<number>, width: number, height: number): PaletteSample {
  const count = Math.min(Math.floor(pixels.length / 4), width * height)
  let sinSum = 0
  let cosSum = 0
  let hueWeight = 0
  let chromaWeighted = 0
  let lSum = 0
  let n = 0
  for (let i = 0; i < count; i += 1) {
    const o = i * 4
    if ((pixels[o + 3] ?? 255) < 96) continue
    const { l, c, h } = rgbToOklch(pixels[o], pixels[o + 1], pixels[o + 2])
    const rad = (h * Math.PI) / 180
    // Weight saturation so a small vivid accent colour is not washed out by neutral fog.
    const w = Math.max(0, c - 0.012) ** 1.35 * (0.35 + l)
    sinSum += Math.sin(rad) * w
    cosSum += Math.cos(rad) * w
    hueWeight += w
    chromaWeighted += c * w
    lSum += l
    n += 1
  }
  if (n === 0) return { hue: 195, chroma: 0.12, lightness: 0.7 }
  const hue = hueWeight > 1e-6 ? normHue((Math.atan2(sinSum, cosSum) * 180) / Math.PI) : 195
  const chroma = hueWeight > 1e-6 ? chromaWeighted / hueWeight : 0.08
  return { hue, chroma: clamp(chroma, 0.02, 0.22), lightness: clamp(lSum / n, 0, 1) }
}

/** Fallback palette from a wallpaper's two preview hex colours. */
export function samplePreview(preview: { top?: string; bottom?: string } | undefined): PaletteSample {
  const top = hexToOklch(preview?.top ?? '')
  const bottom = hexToOklch(preview?.bottom ?? '')
  const colors = [top, bottom].filter((c): c is { l: number; c: number; h: number } => c !== null)
  if (colors.length === 0) return { hue: 195, chroma: 0.12, lightness: 0.7 }
  let sinSum = 0
  let cosSum = 0
  let weight = 0
  let chroma = 0
  let lightness = 0
  for (const c of colors) {
    const w = 0.25 + c.c * 3
    const rad = (c.h * Math.PI) / 180
    sinSum += Math.sin(rad) * w
    cosSum += Math.cos(rad) * w
    weight += w
    chroma += c.c * w
    lightness += c.l * w
  }
  return {
    hue: normHue((Math.atan2(sinSum, cosSum) * 180) / Math.PI),
    chroma: clamp(chroma / weight, 0.03, 0.2),
    lightness: clamp(lightness / weight, 0, 1),
  }
}

/** Chinese colour family name for a hue angle (used in the follow-wallpaper chip). */
export function hueName(hue: number): string {
  const h = normHue(hue)
  if (h < 18) return '绯红'
  if (h < 48) return '暖橙'
  if (h < 85) return '琥珀'
  if (h < 150) return '青绿'
  if (h < 205) return '天青'
  if (h < 255) return '黛蓝'
  if (h < 315) return '青莲'
  return '玫紫'
}

/** Extract the hue angle from a generated accent token (for display only). */
export function packHue(pack: Pick<PackManifest, 'tokens'> | undefined): number | null {
  const m = /oklch\([^)]*\s([\d.]+)\)$/.exec(pack?.tokens.accentL ?? '')
  if (!m) return null
  const n = Number(m[1])
  return Number.isFinite(n) ? normHue(n) : null
}

/**
 * Turn a palette sample into a complete dynamic `auto.wallpaper` manifest.
 * Light/dark accents are solved against their own grounds so every generated
 * theme still clears WCAG AA (≥ 4.5:1), whatever hue the wallpaper has.
 */
export function makeWallpaperPack(sample: PaletteSample): PackManifest {
  const hue = Math.round(normHue(sample.hue) * 10) / 10
  const h = hue
  const chroma = clamp(sample.chroma, 0.04, 0.2)
  const bgC = Math.round((0.026 + chroma * 0.09) * 1000) / 1000
  const accentC = Math.round(clamp(0.13 + chroma * 0.35, 0.14, 0.19) * 1000) / 1000
  const bgL = { l: 0.948, c: bgC, h }
  const bgD = { l: 0.225, c: Math.round(bgC * 1.15 * 1000) / 1000, h }
  const txL = { l: 0.25, c: 0.024, h }
  const txD = { l: 0.96, c: 0.014, h }

  let accentL = { l: 0.55, c: accentC, h }
  while (contrastRatio(accentL, bgL) < 4.65 && accentL.l > 0.34) accentL = { ...accentL, l: Math.round((accentL.l - 0.015) * 1000) / 1000 }
  let accentD = { l: 0.78, c: accentC, h }
  while (contrastRatio(accentD, bgD) < 4.65 && accentD.l < 0.92) accentD = { ...accentD, l: Math.round((accentD.l + 0.015) * 1000) / 1000 }

  const fmt = (l: number, c: number, hueDeg: number, pct = false): string =>
    `oklch(${(pct ? l : l * 100).toFixed(pct ? 0 : 2)}% ${c.toFixed(3)} ${Math.round(normHue(hueDeg) * 10) / 10})`
  const lAcc = fmt(accentL.l, accentL.c, h)
  const dAcc = fmt(accentD.l, accentD.c, h)
  const [mr, mg, mb] = oklchToRgb(0.66, clamp(chroma * 0.62, 0.06, 0.095), h)

  const tokens: PackPalette = {
    accentL: lAcc,
    accentD: dAcc,
    morandi: `${mr}, ${mg}, ${mb}`,
    bgL: fmt(bgL.l, bgL.c, h),
    bgD: fmt(bgD.l, bgD.c, h),
    txL: fmt(txL.l, txL.c, h),
    txD: fmt(txD.l, txD.c, h),
    sfL: fmt(0.967, Math.round(bgC * 0.85 * 1000) / 1000, h),
    sfD: fmt(0.28, Math.round(bgC * 0.9 * 1000) / 1000, h),
    sf2L: fmt(0.922, Math.round(bgC * 1.18 * 1000) / 1000, h),
    sf2D: fmt(0.33, Math.round(bgC * 1.18 * 1000) / 1000, h),
    motionL: [lAcc, fmt(accentL.l, accentL.c, h + 28), fmt(accentL.l, accentL.c, h - 32)],
    motionD: [dAcc, fmt(accentD.l, accentD.c, h + 28), fmt(accentD.l, accentD.c, h - 32)],
  }

  return {
    schemaVersion: 1,
    id: AUTO_THEME_ID,
    name: '跟随壁纸',
    nameEn: 'Wallpaper Synced',
    glyph: '随',
    poem: `取壁纸一隅，染成${hueName(h)}`,
    version: '1.0.0',
    kind: 'theme',
    license: 'MIT',
    author: { name: 'Vyra', url: 'https://github.com/lanxiake/dsh-vyra-plugins' },
    description: `跟随当前壁纸自动取色 · ${hueName(h)}色系 · 主色相 ${Math.round(h)}°`,
    tags: { mood: ['calm', 'warm'], time: ['morning', 'day', 'dusk', 'night'], season: ['spring', 'summer', 'autumn', 'winter'] },
    tokens,
    changelog: 'v0.4.4：按当前壁纸主色动态生成主题配色。',
  }
}