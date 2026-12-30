/**
 * Palette → CSS variables compiler ("the colour brain").
 *
 * Adapted from dsh-bloom-theme's src/tokens.ts (MIT, Copyright (c) webkubor) and
 * generalised from "one block per hard-coded variant" to "one block per pack":
 * every pack gets a full light block `body[data-vyra-pack="<id>"]` and a full
 * dark block `body[data-ds-dark-theme][data-vyra-pack="<id>"]`, so switching a
 * theme is a single attribute flip (O(1), well under the 100 ms budget).
 *
 * Two-track palette contract (do not collapse it):
 *   accentL / accentD  readable track — text, buttons, borders, WCAG AA on bg
 *   morandi            temperament track — R,G,B triplet for low-alpha washes only
 */
import type { PackManifest, PackPalette } from './types.js'

/** Mix a colour with transparency in OKLCH so hue/chroma do not drift. */
export const mix = (c: string, p: number): string => `color-mix(in oklch, ${c}, transparent ${p}%)`

export const readableAccent = (p: PackPalette, dark: boolean): string =>
  dark ? p.accentD : `color-mix(in oklch, ${p.accentL} 88%, black)`

/** Plane colours (base / layer1 / layer2 / sidebar) derived from the pack's bg — hue AND chroma are kept. */
export function surfacePalette(p: Pick<PackPalette, 'bgL' | 'bgD'>, dark: boolean): Record<'base' | 'layer1' | 'layer2' | 'sidebar', string> {
  const match = /^oklch\(([\d.]+)%\s+([\d.]+)\s+([\d.]+)\)$/.exec(dark ? p.bgD : p.bgL)
  const lightness = match ? Number(match[1]) : dark ? 24 : 97
  const chroma = match ? Number(match[2]) : dark ? 0.02 : 0.02
  const hue = match ? Number(match[3]) : 240
  const base = dark ? Math.max(16, Math.min(22, lightness - 3)) : lightness
  const colour = (l: number, c: number) => `oklch(${l.toFixed(2)}% ${c.toFixed(3)} ${hue})`
  return {
    base: colour(base, chroma),
    layer1: colour(Math.min(99, base + (dark ? 5.5 : 2.2)), chroma * 0.85),
    layer2: colour(base + (dark ? 10 : -3.4), chroma * 1.1),
    sidebar: colour(base - (dark ? 1.5 : 2.4), chroma * 1.2),
  }
}

function baseVars(p: PackPalette, dark: boolean): string {
  const tx = dark ? p.txD : p.txL
  const m = p.morandi
  const motion = dark ? p.motionD : p.motionL
  return `
  --vyra-morandi: ${m};
  --vyra-accent: ${readableAccent(p, dark)};
  --vyra-motion-1: ${motion[0]};
  --vyra-motion-2: ${motion[1]};
  --vyra-motion-3: ${motion[2]};
  --dsw-alias-label-deep-diving: color-mix(in oklch, ${motion[1]}, transparent ${dark ? 8 : 6}%);
  --dsw-alias-label-deep-diving-shimmer: color-mix(in oklch, ${motion[2]}, transparent ${dark ? 45 : 35}%);
  --vyra-shadow-sm: 0 2px 8px ${dark ? 'rgba(0,0,0,0.4)' : mix(tx, 96)};
  --vyra-shadow: 0 10px 30px ${dark ? 'rgba(0,0,0,0.5)' : mix(tx, 94)};
  --vyra-shadow-lg: 0 24px 60px ${dark ? 'rgba(0,0,0,0.6)' : mix(tx, 90)};
  --dsw-alias-state-business-primary: ${readableAccent(p, dark)};
  --vyra-hairline: rgba(${m}, 0.3);
  --vyra-hairline-strong: rgba(${m}, ${dark ? 0.55 : 0.5});
  --vyra-glow: rgba(${m}, ${dark ? 0.34 : 0.2});
  --vyra-code-bg: rgba(${m}, ${dark ? 0.16 : 0.13});
  --vyra-code-fg: ${tx};`
}

/**
 * Border ladder (l1 faint → l4 strong). Dark mode MUST use the morandi track:
 * the dark foreground is near-white, so mixing it into borders renders a loud
 * white frame on a muted ground.
 */
function borderStack(p: PackPalette, dark: boolean): string {
  const m = p.morandi
  const tx = dark ? p.txD : p.txL
  return dark
    ? `  --dsw-alias-border-l1: rgba(${m}, 0.10);
  --dsw-alias-border-l2: rgba(${m}, 0.18);
  --dsw-alias-border-l3: rgba(${m}, 0.28);
  --dsw-alias-border-l4: rgba(${m}, 0.40);`
    : `  --dsw-alias-border-l1: ${mix(tx, 90)};
  --dsw-alias-border-l2: ${mix(tx, 80)};
  --dsw-alias-border-l3: ${mix(tx, 70)};
  --dsw-alias-border-l4: ${mix(tx, 60)};`
}

/** Secondary text ladder, monotonically decreasing, every step ≥ 4.5:1. */
function labelStack(p: PackPalette, dark: boolean): string {
  const tx = dark ? p.txD : p.txL
  return dark
    ? `  --dsw-alias-label-secondary: ${mix(tx, 30)};
  --dsw-alias-label-tertiary: ${mix(tx, 35)};
  --dsw-alias-label-caption: ${mix(tx, 40)};
  --dsw-alias-label-dimmed: ${mix(tx, 43)};`
    : `  --dsw-alias-label-secondary: ${mix(tx, 28)};
  --dsw-alias-label-tertiary: ${mix(tx, 32)};
  --dsw-alias-label-caption: ${mix(tx, 35)};
  --dsw-alias-label-dimmed: ${mix(tx, 37)};`
}

/** State colours / inverse / tooltip / toast — shared by both modes of a pack. */
function sharedDswTokens(p: PackPalette, dark: boolean): string {
  const bg = dark ? p.bgD : p.bgL
  const tx = dark ? p.txD : p.txL
  const ok = dark ? 'oklch(72% 0.12 150)' : 'oklch(45% 0.14 150)'
  const err = dark ? 'oklch(72% 0.16 25)' : 'oklch(45% 0.16 25)'
  const warn = dark ? 'oklch(80% 0.12 75)' : 'oklch(45% 0.11 75)'
  const t = (c: string, pct: number) => `color-mix(in oklch, ${c}, ${bg} ${pct}%)`
  return `
  --dsw-alias-state-success-primary: ${ok};
  --dsw-alias-state-success-secondary: ${ok};
  --dsw-alias-state-success-tertiary: ${t(ok, dark ? 78 : 88)};
  --dsw-alias-state-error-primary: ${err};
  --dsw-alias-state-error-secondary: ${err};
  --dsw-alias-state-warn-primary: ${warn};
  --dsw-alias-state-warn-secondary: ${warn};
  --dsw-alias-state-warn-tertiary: ${t(warn, dark ? 78 : 88)};
  --dsw-alias-state-warn-label: ${dark ? 'oklch(88% 0.1 75)' : 'oklch(40% 0.09 75)'};
  --dsw-alias-interactive-bg-hover-danger: ${mix(err, dark ? 86 : 90)};
  --dsw-alias-state-business-tertiary: ${t(readableAccent(p, dark), dark ? 78 : 88)};
  --dsw-alias-border-inverted: ${mix(bg, 85)};
  --dsw-alias-border-inverted2: ${mix(bg, 70)};
  --dsw-alias-label-primary-inverted: ${bg};
  --dsw-alias-button-contrast-fill: ${tx};
  --dsw-alias-button-elevated-fill: ${bg};
  --dsw-alias-button-tool-bar-fill-invisible: transparent;
  --dsw-alias-markdown-code-block-banner: ${mix(tx, 96)};
  --dsw-alias-tooltip-bg: color-mix(in oklch, ${dark ? bg : tx}, black ${dark ? 22 : 8}%);
  --dsw-alias-toast-bg: color-mix(in oklch, ${dark ? bg : tx}, black ${dark ? 22 : 8}%);
  --dsw-alias-bg-mask-photo: color-mix(in oklch, ${bg}, black ${dark ? 45 : 30}%);`
}

function tokenBody(p: PackPalette, dark: boolean, translucent: boolean): string {
  const { base: bg, layer1: sf, layer2: sf2, sidebar } = surfacePalette(p, dark)
  const tx = dark ? p.txD : p.txL
  const a = readableAccent(p, dark)
  const shift = (c: string) => `color-mix(in oklch, ${c}, ${dark ? 'white' : 'black'} 8%)`
  // Wallpaper mode: the shell planes go clear / glass so the wallpaper layer actually
  // reads through them. DSH stacks several full-viewport planes (body, frame, centerCol,
  // conversation root) on top of the wallpaper; even 64% alpha per plane multiplies to
  // ~0.5% visibility, so base must be fully transparent and only the sidebar brush and
  // cards keep a thin tint. Dialogs (layer-2) stay opaque for readability.
  // Plugin panels get a single veil and floating UI gets the `--vyra-solid-*` colours
  // back (see client/wallpaper.ts).
  const bgSurface = translucent ? 'transparent' : bg
  const sfSurface = translucent ? `color-mix(in oklch, ${sf} 84%, transparent)` : sf
  const sf2Surface = sf2
  const sidebarSurface = translucent ? `color-mix(in oklch, ${sidebar} 20%, transparent)` : sidebar
  const inputSurface = translucent ? `color-mix(in oklch, ${bg} 88%, transparent)` : bg
  return `${baseVars(p, dark)}${sharedDswTokens(p, dark)}
  --vyra-solid-base: ${bg};
  --vyra-solid-layer1: ${sf};
  --vyra-solid-sidebar: ${sidebar};
  --dsw-alias-bg-base: ${bgSurface};
  --dsw-alias-bg-layer-1: ${sfSurface};
  --dsw-alias-bg-layer-2: ${sf2Surface};
  --dsw-alias-bg-layer-3: ${sf2Surface};
  --dsw-alias-bg-overlay: ${sfSurface};
  --dsw-alias-bg-module-platform: ${sfSurface};
  --dsw-alias-bg-multi-select: ${sf2Surface};
  --dsw-alias-bg-skeleton: ${mix(tx, dark ? 94 : 96)};
  --dsw-alias-bg-mask-1: ${mix(tx, dark ? 96 : 97)};
  --dsw-alias-bg-mask-2: ${mix(tx, dark ? 93 : 95)};
  --dsw-alias-bg-mask-3: ${mix(tx, dark ? 90 : 93)};
  --dsw-alias-bg-mask-drop: ${mix(tx, dark ? 84 : 88)};
  --dsw-alias-label-primary: ${tx};
  --dsw-alias-label-primary-bluish: ${tx};
  --dsw-alias-label-primary-dimmed: ${mix(tx, dark ? 30 : 25)};
  --dsw-alias-label-primary-foreground: ${bg};
${labelStack(p, dark)}
  --dsw-alias-brand-primary: ${a};
  --dsw-alias-brand-primary-invert: ${bg};
  --dsw-alias-brand-text: ${bg};
${borderStack(p, dark)}
  --dsw-alias-button-primary-fill: ${a};
  --dsw-alias-button-primary-hover: ${shift(a)};
  --dsw-alias-button-primary-dimmed: ${bg};
  --dsw-alias-button-tool-bar-fill: ${sfSurface};
  --dsw-alias-button-tool-bar-hover: ${mix(tx, dark ? 92 : 95)};
  --dsw-alias-button-floating-fill: ${sfSurface};
  --dsw-alias-button-floating-hover: ${sf2Surface};
  --dsw-alias-button-info-fill: ${a};
  --dsw-alias-button-info-hover: ${shift(a)};
  --dsw-alias-button-ghost-active-fill: ${mix(a, dark ? 88 : 92)};
  --dsw-alias-button-ghost-active-hover: ${mix(a, dark ? 82 : 88)};
  --dsw-alias-button-ghost-active-border: ${mix(a, dark ? 70 : 78)};
  --dsw-alias-interactive-bg-hover: ${mix(a, dark ? 90 : 92)};
  --dsw-alias-interactive-bg-hover-accent: ${mix(a, dark ? 84 : 85)};
  --dsw-alias-interactive-bg-hover-solid: ${mix(a, dark ? 82 : 88)};
  --dsw-alias-interactive-bg-active: ${mix(a, dark ? 86 : 88)};
  --dsw-alias-markdown-inline-code: var(--vyra-code-bg);
  --dsw-alias-markdown-code-block: ${dark ? `color-mix(in oklch, ${bg}, black 12%)` : sf};
  --dsw-alias-markdown-tag: ${mix(a, dark ? 85 : 88)};
  --dsw-alias-markdown-placeholder: ${mix(tx, dark ? 40 : 50)};
  --dsw-alias-markdown-citation: ${mix(tx, dark ? 35 : 55)};
  --dsw-alias-scrollbar-bg-l1: ${mix(tx, dark ? 86 : 90)};
  --dsw-alias-scrollbar-bg-l2: ${mix(tx, dark ? 76 : 80)};
  --dsw-alias-scrollbar-hover-l1: ${mix(tx, dark ? 75 : 82)};
  --dsw-alias-scrollbar-hover-l2: ${mix(tx, dark ? 65 : 72)};
  --dsw-specific-bubble: color-mix(in oklch, ${bg}, ${tx} ${dark ? 4 : 3}%);
  --dsw-specific-bubble-highlight: ${mix(a, dark ? 82 : 88)};
  --dsw-specific-input-major: ${inputSurface};
  --dsw-specific-login-input: ${sfSurface};
  --dsw-specific-menu: ${sf2Surface};
  --dsw-specific-selector: ${sfSurface};
  --dsw-specific-sidebar-fill: ${sidebarSurface};
  --dsw-specific-sidebar-nav-item-active-accent: ${mix(a, dark ? 80 : 86)};
  --dsw-specific-sidebar-nav-item-active: ${mix(a, dark ? 88 : 93)};
  --dsw-specific-sidebar-nav-item-hover: ${mix(tx, 95)};
  --dsw-specific-tip: ${mix(a, dark ? 84 : 90)};`
}

/** CSS attribute selector fragment for a pack id (ids are validated lowercase dotted). */
export function packSelector(id: string, dark: boolean): string {
  return dark
    ? `body[data-ds-dark-theme][data-vyra-pack="${id}"]`
    : `body[data-vyra-pack="${id}"]`
}

/** One pack → its light + dark CSS blocks. `translucent` = a wallpaper is showing behind the app. */
export function packBlock(pack: Pick<PackManifest, 'id' | 'tokens'>, opts: { translucent?: boolean } = {}): string {
  const translucent = opts.translucent ?? false
  return `/* ${pack.id} */
${packSelector(pack.id, false)} {${tokenBody(pack.tokens, false, translucent)}}
${packSelector(pack.id, true)} {${tokenBody(pack.tokens, true, translucent)}}
`
}

/** All known packs → one stylesheet. */
export function buildThemeCss(packs: Array<Pick<PackManifest, 'id' | 'tokens'>>, opts: { translucent?: boolean } = {}): string {
  return packs.map(p => packBlock(p, opts)).join('\n')
}

/**
 * Token overrides handed to DSH's official `ctx.theme.overrideTokens` layer.
 * When a wallpaper is showing, the shell planes must not paint over the wallpaper layer:
 *   · `--dsw-alias-bg-base` → transparent (body / frame / centerCol / conversation root)
 *   · `--dsw-specific-sidebar-fill` → 20% tint (frame on Windows + sidebar column, brushed)
 *   · `--dsw-alias-bg-layer-1` → 84% glass (cards, menus, composer)
 *   · `--dsw-alias-bg-layer-2` stays opaque on purpose: DSH paints dialogs and popovers
 *     with it, and a translucent dialog lets the page underneath bleed through.
 */
export function buildThemeTokenOverrides(p: PackPalette, translucent = false): Record<string, { light: string; dark: string }> {
  const light = surfacePalette(p, false)
  const dark = surfacePalette(p, true)
  const t = (c: string, pct: number) => (translucent ? `color-mix(in oklch, ${c} ${pct}%, transparent)` : c)
  return {
    '--dsw-specific-sidebar-fill': { light: t(light.sidebar, 20), dark: t(dark.sidebar, 20) },
    '--dsw-alias-bg-base': { light: translucent ? 'transparent' : light.base, dark: translucent ? 'transparent' : dark.base },
    '--dsw-alias-bg-layer-1': { light: t(light.layer1, 84), dark: t(dark.layer1, 84) },
    '--dsw-alias-bg-layer-2': { light: light.layer2, dark: dark.layer2 },
  }
}