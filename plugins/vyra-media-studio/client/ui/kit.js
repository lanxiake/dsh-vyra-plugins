/**
 * The design layer — pastel on a clean surface.
 *
 * The panel should read as a quiet place the work happens, not a control
 * surface. Two rules carry most of that:
 *
 * - **A pastel palette, chosen per theme.** Every surface, accent and tint is a
 *   light, low-saturation colour on the light theme and its muted counterpart
 *   on the dark one. Both halves are plain colour stacks declared on the panel
 *   root and switched by the host's own `body[data-ds-dark-theme]`, so light
 *   and dark never borrow each other's values.
 * - **A filled control takes its label from the same stack as its fill.** The
 *   host's `--dsw-alias-interactive-bg-active` is a light chip in light mode and
 *   a dark chip in dark mode, and `--dsw-alias-label-primary` is its exact
 *   inverse. Pairing those two is what keeps the selected menu row dark-on-light
 *   instead of the black pill on near-white it used to be.
 *
 * Motion is deliberately small: things *float* — a few pixels up on hover — and
 * nothing rotates, scales or slides sideways. A tilt reads as a misalignment
 * rather than as hand placement, and sideways drift reads as the layout
 * twitching.
 *
 * The component contract (`Card`, `Button`, `Field`, …) is unchanged, so pages
 * do not know what they are wearing.
 *
 * @module dsh-vyra-media-studio/client/ui/kit
 */

import { createElement as h, useCallback, useEffect, useId, useRef, useState } from 'react'

import { QUICKSAND_DATA_URL } from './font.js'

/** The stylesheet, rendered once by the app. */
export function Styles() {
  return h('style', null, STYLES)
}

const STYLES = [
  /* One rounded sans, inlined so the panel does not depend on what the user has
     installed and does not reach the network. */
  '@font-face {',
  "  font-family: 'Quicksand';",
  '  font-style: normal;',
  '  font-weight: 400 700;',
  '  font-display: swap;',
  '  src: url(' + QUICKSAND_DATA_URL + ') format("woff2");',
  '  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6,',
  '    U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122,',
  '    U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;',
  '}',

  /* The palette.
     Every value below is a light pastel, and the dark block further down
     restates the same names with their muted counterparts. Declaring both sets
     here — rather than leaning on `light-dark()` or on the host's brand tokens
     — is what makes the panel's own character independent of whichever brand
     colour the host happens to ship.

     The host tokens are still used, but only for the two jobs they are genuinely
     good at: a foreground that is the exact inverse of a filled surface
     (`label-on-color`), and the semantic states. */
  '.ms-root {',
  /* Ground and raised surfaces. */
  '  --gh-bg: var(--dsw-alias-bg-base);',
  '  --gh-surface: var(--dsw-alias-bg-layer-2);',
  /* The wash: the one step that genuinely differs between themes. */
  '  --gh-wash: var(--dsw-alias-interactive-bg-hover);',
  '  --gh-hover: var(--gh-sky-soft);',

  /* Ink. Never pure black: `label-primary` is already near-black on light and
     near-white on dark, which is exactly the contrast a pastel page needs. */
  '  --gh-ink: var(--dsw-alias-label-primary);',
  '  --gh-ink-strong: var(--dsw-alias-label-primary);',
  '  --gh-ink-2: var(--dsw-alias-label-secondary);',
  '  --gh-ink-3: var(--dsw-alias-label-tertiary);',
  '  --gh-ink-4: var(--dsw-alias-label-caption);',
  '  --gh-on-accent: var(--dsw-alias-label-on-color);',

  /* Hairlines. Pastel tints rather than neutral grey, so a card edge belongs to
     the same family as the tint behind it. */
  '  --gh-line: var(--gh-lilac-soft);',
  '  --gh-line-soft: var(--gh-sky-soft);',
  '  --gh-line-strong: var(--gh-lilac);',

  /* Accents. The link colour is the one alias that is a real hue in both modes,
     so it stays the primary accent; the pastels below are the tints used for
     surfaces. */
  '  --gh-accent: var(--dsw-alias-link);',

  /* The filled-control pair, used by every "selected" or "current" surface: the
     navigation's active row, the tab strip, a pressed pill. In light mode this
     is a light chip with near-black text; in dark mode a dark chip with
     near-white text. Consume them together — that pairing is the whole point. */
  '  --gh-fill: var(--dsw-alias-interactive-bg-active);',
  '  --gh-on-fill: var(--dsw-alias-label-primary);',

  /* Semantic states. One name per meaning, pointed at the host token that
     carries it. */
  '  --gh-warn: var(--dsw-alias-state-warn-primary);',
  '  --gh-ok: var(--dsw-alias-state-success-primary);',
  '  --gh-bad: var(--dsw-alias-state-error-primary);',

  '  --gh-font: var(--dsw-font-family), "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;',
  '  --gh-slow: 420ms;',
  '  --gh-ease: cubic-bezier(.4, 0, .2, 1);',
  '  --gh-float: -3px;',
  '  --gh-shadow: var(--dsw-elevation-soft);',
  '  --gh-shadow-hover: var(--dsw-elevation-prominent);',
  '  --gh-radius-card: var(--dsw-radius-lg);',
  '  --gh-radius-input: var(--dsw-radius-md);',
  '}',

  /* ── the pastel palette, light ───────────────────────────────── */
  /* Light, low-saturation, warm-neutral. Mint is the brand tint, sky and lilac
     are the supporting pair, sand and blush carry the two sides of 受众/系列. */
  '.ms-root {',
  '  --gh-mint: color-mix(in srgb, var(--dsw-static-teal-500) 22%, var(--gh-surface));',
  '  --gh-mint-soft: color-mix(in srgb, var(--dsw-static-teal-500) 9%, var(--gh-surface));',
  '  --gh-sky: color-mix(in srgb, var(--dsw-static-blue-500) 20%, var(--gh-surface));',
  '  --gh-sky-soft: color-mix(in srgb, var(--dsw-static-blue-500) 8%, var(--gh-surface));',
  '  --gh-lilac: color-mix(in srgb, var(--dsw-static-violet-400) 24%, var(--gh-surface));',
  '  --gh-lilac-soft: color-mix(in srgb, var(--dsw-static-violet-400) 10%, var(--gh-surface));',
  '  --gh-sand: color-mix(in srgb, var(--dsw-static-amber-400) 22%, var(--gh-surface));',
  '  --gh-sand-soft: color-mix(in srgb, var(--dsw-static-amber-400) 10%, var(--gh-surface));',
  '  --gh-blush: color-mix(in srgb, var(--dsw-static-red-400) 16%, var(--gh-surface));',
  '  --gh-blush-soft: color-mix(in srgb, var(--dsw-static-red-400) 7%, var(--gh-surface));',
  '}',
  /* In dark mode the same names become mutes: the tint is mixed INTO the dark
     surface rather than into white, and the mix ratios drop so the panel does
     not turn into coloured mud. */
  'body[data-ds-dark-theme] .ms-root {',
  '  --gh-mint: color-mix(in srgb, var(--dsw-static-teal-500) 26%, var(--gh-surface));',
  '  --gh-mint-soft: color-mix(in srgb, var(--dsw-static-teal-500) 10%, var(--gh-surface));',
  '  --gh-sky: color-mix(in srgb, var(--dsw-static-blue-400) 22%, var(--gh-surface));',
  '  --gh-sky-soft: color-mix(in srgb, var(--dsw-static-blue-400) 9%, var(--gh-surface));',
  '  --gh-lilac: color-mix(in srgb, var(--dsw-static-violet-400) 26%, var(--gh-surface));',
  '  --gh-lilac-soft: color-mix(in srgb, var(--dsw-static-violet-400) 11%, var(--gh-surface));',
  '  --gh-sand: color-mix(in srgb, var(--dsw-static-amber-400) 24%, var(--gh-surface));',
  '  --gh-sand-soft: color-mix(in srgb, var(--dsw-static-amber-400) 10%, var(--gh-surface));',
  '  --gh-blush: color-mix(in srgb, var(--dsw-static-red-400) 22%, var(--gh-surface));',
  '  --gh-blush-soft: color-mix(in srgb, var(--dsw-static-red-400) 9%, var(--gh-surface));',
  '}',

  /* ── shell ─────────────────────────────────────────────────── */
  '.ms-root {',
  '  display: flex; flex-direction: column; height: 100%; min-height: 0; min-width: 0;',
  '  position: relative; overflow: hidden;',
  /* No `color-scheme` override. The host owns it. */
  '  color: var(--gh-ink);',
  '  font-family: var(--gh-font); font-size: 15px; line-height: 1.75;',
  /* The backdrop: three pastel pools, one per corner, graduated into the base
     surface. It is a single large `background-image` so it neither paints a
     box nor captures pointer events. */
  '  background-color: var(--gh-bg);',
  '  background-image:',
  '    radial-gradient(1100px 460px at 8% -8%, var(--gh-mint-soft), transparent 70%),',
  '    radial-gradient(900px 420px at 92% -12%, var(--gh-lilac-soft), transparent 72%),',
  '    radial-gradient(760px 380px at 50% 108%, var(--gh-sky-soft), transparent 76%);',
  '  background-repeat: no-repeat;',
  '}',

  /* Soft pastel blobs behind the header. They drift very slowly and never form
     a slab: four uneven pools, each a wide radial gradient. */
  '.ms-clouds { position: absolute; inset: 0 0 auto 0; height: 300px; pointer-events: none; z-index: 0; overflow: hidden; }',
  '.ms-clouds i {',
  '  position: absolute; display: block; border-radius: 50%;',
  '  background: var(--gh-blob-a, var(--gh-mint-soft));',
  '  filter: blur(18px);',
  '  animation: ms-drift 42s var(--gh-ease) infinite alternate;',
  '}',
  '.ms-clouds i:nth-child(1) { width: 320px; height: 150px; left: 6%; top: 26px; opacity: .9; --gh-blob-a: var(--gh-mint-soft); }',
  '.ms-clouds i:nth-child(2) { width: 230px; height: 110px; left: 46%; top: 12px; opacity: .75; --gh-blob-a: var(--gh-lilac-soft); animation-delay: -14s; }',
  '.ms-clouds i:nth-child(3) { width: 380px; height: 170px; left: 72%; top: 64px; opacity: .7; --gh-blob-a: var(--gh-sky-soft); animation-delay: -8s; }',
  '.ms-clouds i:nth-child(4) { width: 190px; height: 90px; left: 30%; top: 118px; opacity: .6; --gh-blob-a: var(--gh-sand-soft); animation-delay: -22s; }',
  '@keyframes ms-drift { from { transform: translate3d(0, 0, 0) } to { transform: translate3d(18px, -10px, 0) } }',

  '.ms-toolbar {',
  '  display: flex; align-items: center; gap: 24px; flex-wrap: wrap; min-width: 0; flex: 0 0 auto;',
  '  padding: 40px 24px 20px; position: relative; z-index: 1;',
  '}',
  '.ms-toolbar h1 {',
  '  font-size: 30px; font-weight: 650; line-height: 1.25; margin: 0;',
  '  letter-spacing: -.01em; color: var(--gh-ink-strong);',
  '}',
  '.ms-toolbar .ms-sub {',
  '  font-size: 14px; font-weight: 400; line-height: 1.7; color: var(--gh-ink-2); margin-top: 2px;',
  '}',
  '.ms-spacer { flex: 1 1 auto; min-width: 8px; }',

  '.ms-body {',
  '  flex: 1 1 auto; min-height: 0; min-width: 0; overflow: auto;',
  '  padding: 24px 24px 128px; position: relative; z-index: 1;',
  '}',
  '.ms-page {',
  '  display: flex; flex-direction: column; gap: 32px;',
  '  min-width: 0; width: 100%; margin: 0 auto; max-width: 1120px;',
  '}',
  '.ms-page > * { min-width: 0; max-width: 100%; }',
  /* A reading column of 1120px is right for the composition, but this is a
     workspace: on wide screens the frame opens up so the scene is not a strip
     stranded in the middle. */
  '@media (min-width: 1280px) { .ms-page { max-width: 1320px; } }',
  '@media (min-width: 1600px) { .ms-page { max-width: 1520px; } }',
  '@media (min-width: 1900px) { .ms-page { max-width: 1720px; } }',

  /* ── navigation ──────────────────────────────────────────────── */
  '.ms-nav {',
  '  display: flex; flex-direction: column; gap: 4px; padding: 18px 10px;',
  '  min-width: 0; width: 176px; position: sticky; top: 0; align-self: flex-start;',
  '  border-radius: var(--gh-radius-card);',
  '  background: color-mix(in srgb, var(--gh-surface) 72%, transparent);',
  '  border: 1px solid var(--gh-line-soft);',
  '  backdrop-filter: blur(8px);',
  '}',
  '@media (min-width: 1600px) { .ms-nav { width: 208px; } }',
  '.ms-nav .ms-navgroup {',
  '  font-size: 12px; font-weight: 600; line-height: 1.5; letter-spacing: .08em;',
  '  text-transform: uppercase; color: var(--gh-ink-3); padding: 14px 14px 6px;',
  '}',
  '.ms-nav button, .ms-nav .ms-nav-item {',
  /* The user-agent button background is the failure mode here: a button whose
     rules leave `background` unresolved paints the platform's grey box, which
     on a light pastel page reads as a black-tinted block. Declaring the
     transparent state first, then the theme-aware ones, keeps that from ever
     happening. */
  '  appearance: none; border: 0; background-color: transparent; color: var(--gh-ink-2);',
  '  font-family: inherit; font-size: 15px; font-weight: 500; text-align: left;',
  '  padding: 9px 14px; border-radius: 999px; cursor: pointer;',
  '  display: flex; align-items: center; gap: 10px; min-width: 0; width: 100%;',
  '  transition: background-color var(--gh-slow) var(--gh-ease),',
  '    color var(--gh-slow) var(--gh-ease),',
  '    transform var(--gh-slow) var(--gh-ease);',
  '}',
  '.ms-nav button:hover, .ms-nav .ms-nav-item:hover {',
  '  background-color: var(--gh-hover); color: var(--gh-ink);',
  '}',
  /* Selected: the fill/label pair, never a bare fill. Light mode gives a pale
     chip with near-black text; dark mode a dark chip with near-white text. */
  '.ms-nav button[aria-current="true"], .ms-nav .ms-nav-item[aria-current="true"] {',
  '  font-weight: 650;',
  '  background-color: var(--gh-fill);',
  '  color: var(--gh-on-fill);',
  '}',
  '.ms-nav button .ms-navicon { width: 18px; display: inline-flex; justify-content: center; color: inherit; }',
  '.ms-nav button[aria-current="true"] .ms-navicon { color: var(--gh-accent); }',
  '.ms-nav button .ms-navcount {',
  '  margin-left: auto; font-size: 12px; font-weight: 650; line-height: 1.6;',
  '  background-color: var(--gh-sky-soft); color: var(--gh-ink);',
  '  border-radius: 999px; padding: 0 8px; min-width: 20px; text-align: center;',
  '}',
  '.ms-nav button[aria-current="true"] .ms-navcount {',
  '  background-color: var(--gh-surface); color: var(--gh-ink);',
  '}',
  /* The guide entry sits apart from the workflow groups, at the foot. */
  '.ms-nav .ms-navguide {',
  '  margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--gh-line-soft);',
  '}',
  '.ms-nav .ms-navguide button { color: var(--gh-accent); font-weight: 600; }',
  '.ms-nav .ms-navguide button:hover { background-color: var(--gh-sky-soft); color: var(--gh-accent); }',

  /* ── cards ─────────────────────────────────────────────────── */
  /* Layering is done with a tinted surface, a hairline and a very soft shadow.
     Hover is a small float — three pixels up — and nothing else. */
  '.ms-card {',
  '  position: relative;',
  '  background-color: color-mix(in srgb, var(--gh-surface) 94%, transparent);',
  '  border: 1px solid var(--gh-line);',
  '  border-radius: var(--gh-radius-card);',
  '  padding: 28px;',
  /* A flex-column parent gives children `min-width: auto`, so one wide row
     inside a card (a six-column grid, a long table) silently stretches the card
     and drags the whole page past the viewport. This is the rule that keeps the
     layout inside the panel, and it belongs on the card rather than on each
     page because every page can hit it. */
  '  min-width: 0;',
  '  max-width: 100%;',
  '  overflow-wrap: anywhere;',
  '  backdrop-filter: blur(10px);',
  '  box-shadow: var(--gh-shadow);',
  '  transition: transform var(--gh-slow) var(--gh-ease),',
  '    box-shadow var(--gh-slow) var(--gh-ease),',
  '    border-color var(--gh-slow) var(--gh-ease);',
  '}',
  '.ms-card:hover {',
  '  transform: translateY(var(--gh-float));',
  '  box-shadow: var(--gh-shadow-hover);',
  '  border-color: var(--gh-line-strong);',
  '}',
  '.ms-card.ms-flat:hover { transform: translateY(var(--gh-float)); }',
  '.ms-card.ms-flush { padding: 0; overflow: hidden; }',
  /* Three pastel variants, so a page can mark one card as belonging to a
     different part of the loop without inventing a colour. */
  '.ms-card.ms-mint { background-color: color-mix(in srgb, var(--gh-mint) 45%, var(--gh-surface)); border-color: var(--gh-mint); }',
  '.ms-card.ms-sky { background-color: color-mix(in srgb, var(--gh-sky) 40%, var(--gh-surface)); border-color: var(--gh-sky); }',
  '.ms-card.ms-lilac { background-color: color-mix(in srgb, var(--gh-lilac) 40%, var(--gh-surface)); border-color: var(--gh-lilac); }',
  '.ms-card.ms-sand { background-color: color-mix(in srgb, var(--gh-sand) 42%, var(--gh-surface)); border-color: var(--gh-sand); }',
  '.ms-card > h3, .ms-cardhead {',
  '  margin: 0 0 20px; font-size: 21px; font-weight: 650; line-height: 1.35;',
  '  display: flex; align-items: baseline; gap: 8px; min-width: 0;',
  '  color: var(--gh-ink-strong);',
  '}',
  '.ms-cardhead .ms-spacer { flex: 1 1 auto; }',

  '.ms-grid { display: grid; gap: 24px; min-width: 0; }',
  '.ms-grid > * { min-width: 0; }',
  '.ms-grid.two { grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr)); }',
  '.ms-grid.three { grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr)); }',
  '.ms-grid.four { grid-template-columns: repeat(auto-fit, minmax(min(100%, 165px), 1fr)); }',
  '.ms-grid.flow { grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr)); }',

  '.ms-row { display: flex; align-items: center; gap: 16px; min-width: 0; flex-wrap: wrap; }',
  '.ms-stack { display: flex; flex-direction: column; gap: 16px; min-width: 0; }',
  '.ms-muted { color: var(--gh-ink-2); font-size: 13px; }',
  '.ms-truncate { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }',

  /* ── stats ─────────────────────────────────────────────────── */
  '.ms-stat { display: flex; flex-direction: column; gap: 4px; min-width: 0; }',
  '.ms-stat .ms-statlabel {',
  '  font-size: 12px; font-weight: 600; line-height: 1.5; letter-spacing: .06em;',
  '  text-transform: uppercase; color: var(--gh-ink-3);',
  '}',
  '.ms-stat .ms-statvalue { font-size: 42px; font-weight: 700; line-height: 1.15; letter-spacing: -.01em; color: var(--gh-ink-strong); }',
  '.ms-stat .ms-statfoot { font-size: 12px; color: var(--gh-ink-3); }',
  '.ms-stat.ms-accent .ms-statvalue { color: var(--gh-accent); }',
  '.ms-stat.ms-warn .ms-statvalue { color: var(--gh-warn); }',
  '.ms-stat.ms-bad .ms-statvalue { color: var(--gh-bad); }',

  /* ── progress ──────────────────────────────────────────────── */
  '.ms-bar {',
  '  height: 8px; border-radius: 999px; overflow: hidden; min-width: 0;',
  '  background-color: var(--gh-wash);',
  '}',
  '.ms-bar > i {',
  '  display: block; height: 100%; border-radius: 999px;',
  '  background-color: var(--gh-accent);',
  '  transition: width var(--gh-slow) var(--gh-ease);',
  '}',
  '.ms-bar.ms-ok > i { background-color: color-mix(in srgb, var(--gh-ok) 70%, var(--gh-accent)); }',
  '.ms-bar.ms-warn > i { background-color: var(--gh-warn); }',
  '.ms-bar.ms-bad > i { background-color: var(--gh-bad); }',

  /* ── empty ─────────────────────────────────────────────────── */
  '.ms-empty { padding: 40px 24px; text-align: center; font-size: 14px; color: var(--gh-ink-2); }',
  '.ms-empty .ms-emptyicon { font-size: 34px; color: var(--gh-line-strong); margin-bottom: 8px; line-height: 1; }',

  /* ── buttons ───────────────────────────────────────────────── */
  /* Default is a quiet outlined button with a real surface behind it, not a
     filled one and not a transparent one: `background-color` is always set to a
     resolved value so the user-agent grey box can never show through. Only
     `.ms-primary` fills. */
  '.ms-btn {',
  '  appearance: none; cursor: pointer; font-family: inherit;',
  '  font-size: 14px; font-weight: 600; line-height: 1.5;',
  '  padding: 11px 24px; border-radius: 999px;',
  '  border: 1px solid var(--gh-line);',
  '  background-color: color-mix(in srgb, var(--gh-surface) 88%, var(--gh-mint-soft));',
  '  color: var(--gh-ink);',
  '  transition: background-color var(--gh-slow) var(--gh-ease),',
  '    border-color var(--gh-slow) var(--gh-ease),',
  '    color var(--gh-slow) var(--gh-ease),',
  '    transform var(--gh-slow) var(--gh-ease),',
  '    box-shadow var(--gh-slow) var(--gh-ease);',
  '  display: inline-flex; align-items: center; justify-content: center; gap: 8px;',
  '  min-width: 0;',
  '}',
  '.ms-btn:hover {',
  '  background-color: var(--gh-hover);',
  '  border-color: var(--gh-line-strong);',
  '  transform: translateY(-2px);',
  '  box-shadow: var(--gh-shadow);',
  '}',
  /* The one filled variant: the accent as a tint, with the theme ink on top. A
     solid saturated fill was the black capsule this panel used to show in light
     mode; a pastel fill with dark ink is warm and stays legible in both. */
  '.ms-btn.ms-primary {',
  '  background-color: var(--gh-mint);',
  '  border-color: color-mix(in srgb, var(--gh-accent) 30%, transparent);',
  '  color: var(--gh-ink-strong);',
  '}',
  '.ms-btn.ms-primary:hover {',
  '  background-color: var(--gh-sky);',
  '  border-color: color-mix(in srgb, var(--gh-accent) 55%, transparent);',
  '}',
  '.ms-btn:active { transform: translateY(0); box-shadow: none; }',
  '.ms-btn[disabled] {',
  '  opacity: .5; cursor: not-allowed; transform: none; box-shadow: none;',
  '  background-color: var(--gh-wash);',
  '}',
  '.ms-btn:focus-visible { outline: 2px solid var(--gh-accent); outline-offset: 3px; }',
  '.ms-btn.ms-small { font-size: 13px; padding: 7px 16px; }',
  /* A quieter still variant, for inline actions inside a row. */
  '.ms-btn.ms-ghost {',
  '  background-color: transparent; border-color: transparent; color: var(--gh-ink-2);',
  '}',
  '.ms-btn.ms-ghost:hover {',
  '  background-color: var(--gh-hover); border-color: transparent; color: var(--gh-ink);',
  '  transform: none; box-shadow: none;',
  '}',
  '.ms-btn.ms-danger {',
  '  background-color: var(--gh-blush-soft); border-color: var(--gh-blush); color: var(--gh-bad);',
  '}',
  '.ms-btn.ms-danger:hover {',
  '  background-color: var(--gh-blush); border-color: var(--gh-bad); color: var(--gh-bad);',
  '}',
  '.ms-btn.ms-block { width: 100%; }',
  /* The guide button, in the header: a warm pastel chip. */
  '.ms-btn.ms-guide {',
  '  background-color: var(--gh-sand-soft);',
  '  border-color: var(--gh-sand);',
  '  color: var(--gh-ink);',
  '}',
  '.ms-btn.ms-guide:hover { background-color: var(--gh-sand); }',
  '.ms-guideicon {',
  '  display: inline-flex; align-items: center; justify-content: center;',
  '  flex: 0 0 auto; width: 18px; height: 18px; border-radius: 999px;',
  '  background-color: var(--gh-accent); color: var(--gh-on-accent);',
  '  font-size: 12px; font-weight: 700; line-height: 1;',
  '}',

  /* ── forms ─────────────────────────────────────────────────── */
  '.ms-field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 20px; min-width: 0; }',
  '.ms-field > label { font-size: 12px; font-weight: 600; line-height: 1.5; letter-spacing: .06em; color: var(--gh-ink-2); }',
  '.ms-field .ms-hint { font-size: 12px; color: var(--gh-ink-3); line-height: 1.6; }',
  '.ms-field .ms-error { font-size: 12px; color: var(--gh-bad); font-weight: 600; }',
  '.ms-input, .ms-select, .ms-textarea {',
  '  width: 100%; box-sizing: border-box; min-width: 0;',
  '  font-family: inherit; font-size: 15px; line-height: 1.7; color: var(--gh-ink);',
  '  padding: 12px 16px; border-radius: var(--gh-radius-input);',
  /* A real surface behind the field, so the selected row never sits on the UA
     white box in dark mode. */
  '  background-color: color-mix(in srgb, var(--gh-surface) 92%, transparent);',
  '  border: 1px solid var(--gh-line);',
  '  transition: border-color 240ms var(--gh-ease), background-color 240ms var(--gh-ease), box-shadow 240ms var(--gh-ease);',
  '}',
  '.ms-input:focus, .ms-select:focus, .ms-textarea:focus {',
  '  outline: none; border-color: var(--gh-accent);',
  '  background-color: var(--gh-surface);',
  '  box-shadow: 0 0 0 3px color-mix(in srgb, var(--gh-accent) 16%, transparent);',
  '}',
  '.ms-select { cursor: pointer; }',
  '.ms-textarea { min-height: 110px; resize: vertical; }',
  '.ms-input.ms-invalid, .ms-select.ms-invalid, .ms-textarea.ms-invalid {',
  '  border-color: var(--gh-bad);',
  '}',
  '.ms-input::placeholder, .ms-textarea::placeholder { color: var(--gh-ink-4); }',

  /* ── pills and dots ────────────────────────────────────────── */
  '.ms-pill {',
  '  display: inline-flex; align-items: center; gap: 6px;',
  '  font-size: 12px; font-weight: 600; line-height: 1.6;',
  '  padding: 3px 12px; border-radius: 999px; white-space: nowrap;',
  '  max-width: 100%; overflow: hidden; text-overflow: ellipsis;',
  '  background-color: var(--gh-sky-soft); color: var(--gh-ink);',
  '  border: 1px solid var(--gh-line-soft);',
  '}',
  '.ms-pill.ms-ok { background-color: color-mix(in srgb, var(--gh-ok) 14%, var(--gh-surface)); border-color: color-mix(in srgb, var(--gh-ok) 40%, transparent); }',
  '.ms-pill.ms-warn { background-color: var(--gh-sand-soft); border-color: color-mix(in srgb, var(--gh-warn) 40%, transparent); }',
  '.ms-pill.ms-bad { background-color: var(--gh-blush-soft); border-color: color-mix(in srgb, var(--gh-bad) 40%, transparent); }',
  '.ms-pill.ms-info { background-color: var(--gh-lilac-soft); border-color: var(--gh-lilac); }',
  '.ms-dot { width: 9px; height: 9px; border-radius: 999px; flex: 0 0 auto; background-color: var(--gh-line-strong); }',
  '.ms-dot.ms-ok { background-color: var(--gh-ok); }',
  '.ms-dot.ms-warn { background-color: var(--gh-warn); }',
  '.ms-dot.ms-bad { background-color: var(--gh-bad); }',
  '.ms-dot.ms-info { background-color: var(--gh-accent); }',

  /* ── table ─────────────────────────────────────────────────── */
  '.ms-tablewrap { overflow-x: auto; min-width: 0; }',
  '.ms-table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 15px; }',
  '.ms-table th, .ms-table td {',
  '  text-align: left; padding: 13px 16px; vertical-align: top;',
  '  border-bottom: 1px solid var(--gh-line-soft);',
  '}',
  '.ms-table th {',
  '  font-size: 12px; font-weight: 600; line-height: 1.5; letter-spacing: .06em;',
  '  text-transform: uppercase; color: var(--gh-ink-3); white-space: nowrap;',
  '}',
  '.ms-table tbody tr:last-child td { border-bottom: 0; }',
  '.ms-table tbody tr { transition: background-color 240ms var(--gh-ease); }',
  '.ms-table tbody tr:hover { background-color: var(--gh-sky-soft); }',
  '.ms-table td.ms-cellmain { font-weight: 600; max-width: 360px; color: var(--gh-ink-strong); }',
  '.ms-cellnum { font-variant-numeric: tabular-nums; color: var(--gh-ink-2); }',
  '.ms-actions { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }',

  /* ── lead cards ────────────────────────────────────────────── */
  /* A wall of cards rather than a table row per result. A table forces every
     field into a column, so a platform that reports only 播放 and a platform that
     reports nothing look the same, and a title long enough to matter eats the
     row. A card holds the cover, the title on two lines, and the numbers the
     platform actually sent, which is how the platform itself shows it. */
  '.ms-leadgrid {',
  '  display: grid; gap: 14px; min-width: 0;',
  '  grid-template-columns: repeat(auto-fill, minmax(268px, 1fr));',
  '}',
  '.ms-lead {',
  '  display: flex; flex-direction: column; min-width: 0; overflow: hidden;',
  '  border-radius: var(--gh-radius-card); border: 1px solid var(--gh-line);',
  '  background-color: var(--gh-surface);',
  '  transition: transform var(--gh-slow) var(--gh-ease), box-shadow var(--gh-slow) var(--gh-ease),',
  '    border-color var(--gh-slow) var(--gh-ease);',
  '}',
  '.ms-lead:hover {',
  '  transform: translateY(calc(var(--gh-float) * -1));',
  '  box-shadow: var(--gh-shadow-hover); border-color: var(--gh-line-strong);',
  '}',
  '.ms-lead[data-picked="true"] { border-color: var(--gh-accent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--gh-accent) 22%, transparent); }',
  '.ms-leadcover {',
  '  position: relative; display: block; padding: 0; margin: 0; border: 0; width: 100%;',
  '  aspect-ratio: 16 / 9; overflow: hidden; cursor: pointer;',
  '  background-color: var(--gh-wash); color: var(--gh-ink-3);',
  '  font-family: inherit; font-size: 13px;',
  '  display: flex; align-items: center; justify-content: center;',
  '}',
  '.ms-leadcover img { width: 100%; height: 100%; object-fit: cover; display: block; }',
  '.ms-leadcover .ms-leadplay {',
  '  position: absolute; right: 8px; bottom: 8px;',
  '  padding: 2px 9px; border-radius: 999px; font-size: 12px; font-weight: 600;',
  '  background-color: var(--gh-fill); color: var(--gh-on-fill);',
  '}',
  '.ms-leadbody { padding: 10px 12px 0; display: flex; flex-direction: column; gap: 6px; min-width: 0; }',
  '.ms-leadtitle {',
  '  display: block; width: 100%; padding: 0; margin: 0; border: 0; background: none;',
  '  font-family: inherit; font-size: 14px; font-weight: 650; line-height: 1.45;',
  '  color: var(--gh-ink-strong); text-align: left; cursor: pointer;',
  '  overflow: hidden; text-overflow: ellipsis; display: -webkit-box;',
  '  -webkit-line-clamp: 2; -webkit-box-orient: vertical;',
  '}',
  '.ms-leadtitle:hover { color: var(--gh-accent); }',
  '.ms-leadmeta {',
  '  display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0;',
  '  font-size: 12px; color: var(--gh-ink-3);',
  '}',
  '.ms-leadstats { display: flex; flex-wrap: wrap; gap: 10px; min-width: 0; }',
  '.ms-leadstat { display: flex; align-items: baseline; gap: 3px; font-size: 12px; color: var(--gh-ink-3); }',
  '.ms-leadstat b { font-size: 13px; font-weight: 700; color: var(--gh-ink); font-variant-numeric: tabular-nums; }',
  '.ms-leadactions {',
  '  display: flex; gap: 4px; align-items: center; padding: 8px 10px 10px; margin-top: auto;',
  '}',
  '.ms-leadactions .ms-btn { padding: 5px 10px; font-size: 12.5px; font-weight: 600; }',
  '.ms-leadwhy { font-size: 12px; line-height: 1.5; color: var(--gh-ink-2); }',
  /* A collapsible section: the header is the control, so it has to look like a
     button without looking like a 按钮 — no fill, no border, just a chevron that
     turns and a hint on the right that says what a click will do. */
  '.ms-section { min-width: 0; }',
  '.ms-sechead {',
  '  display: flex; align-items: center; gap: 10px; width: 100%;',
  '  margin: 0 0 11px; padding: 0; border: 0; background: none; color: inherit;',
  '  font-family: inherit; text-align: left; cursor: pointer; user-select: none;',
  '}',
  '.ms-sechead:hover h2 { color: var(--gh-accent); }',
  '.ms-sechead h2 { margin: 0; font-size: 15px; font-weight: 650; transition: color var(--gh-slow) var(--gh-ease); }',
  '.ms-chev {',
  '  font-size: 11px; color: var(--gh-ink-3); flex: 0 0 auto;',
  '}',
  '.ms-count { font-size: 12.5px; font-weight: 400; color: var(--gh-ink-3); }',
  '.ms-sechint { margin-left: auto; font-size: 12.5px; color: var(--gh-ink-4); }',
  '.ms-secbody { overflow: hidden; }',
  '.ms-section[data-collapsed="true"] .ms-secbody { display: none; }',
  /* The reader's player. Black behind a letterboxed video is the one place a
     literal colour is right: it stands for the absence of picture, so it is the
     same in both themes, which is what `light-dark` spells. */
  '.ms-readervideo {',
  '  width: 100%; margin-bottom: 12px; border-radius: var(--gh-radius-input);',
  '  background-color: light-dark(#000, #000); display: block;',
  '}',
  '.ms-readeraudio { width: 100%; margin-bottom: 12px; }',
  /* The toolbar above the list: pick-all, count, and the one place batch
     actions live. Sticky so a user scrolling a long wall can still act on what
     they picked without scrolling back up. */
  '.ms-oldtoolbar {',
  '  display: flex; align-items: center; gap: 10px; flex-wrap: wrap; min-width: 0;',
  '  padding: 10px 14px; margin-bottom: 12px;',
  '  border-radius: var(--gh-radius-input); border: 1px solid var(--gh-line-soft);',
  '  background-color: var(--gh-wash);',
  '}',
  '.ms-oldtoolbar .ms-spacer { flex: 1 1 auto; }',
  '.ms-check {',
  '  display: inline-flex; align-items: center; gap: 6px; font-size: 13px;',
  '  color: var(--gh-ink-2); cursor: pointer; user-select: none;',
  '}',
  '.ms-check input { width: 15px; height: 15px; accent-color: var(--gh-accent); cursor: pointer; }',
  '.ms-searchbar { display: flex; gap: 8px; align-items: center; min-width: 0; flex-wrap: nowrap; }',
  '.ms-searchbar .ms-input { padding: 8px 14px; font-size: 14px; }',
  '.ms-chips { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; min-width: 0; }',
  '.ms-chip {',
  '  appearance: none; cursor: pointer; font-family: inherit; font-size: 12.5px; font-weight: 600;',
  '  padding: 5px 12px; border-radius: 999px; white-space: nowrap;',
  '  border: 1px solid var(--gh-line); background-color: var(--gh-surface); color: var(--gh-ink-2);',
  '  transition: background-color var(--gh-slow) var(--gh-ease), color var(--gh-slow) var(--gh-ease);',
  '}',
  '.ms-chip:hover { background-color: var(--gh-hover); color: var(--gh-ink); }',
  '.ms-chip[aria-pressed="true"] { background-color: var(--gh-fill); color: var(--gh-on-fill); border-color: var(--gh-fill); }',
  '.ms-chip[aria-pressed="true"] .ms-chiplogin { color: inherit; }',
  '.ms-chiplogin { color: var(--gh-ink-4); font-weight: 500; }',

  /* ── discovery: two panes, cards, history ───────────────────── */
  /* One screen, two questions side by side. The panes stack on a narrow
     window, because two 300px columns on a laptop would be unreadable. */
  '.ms-split {',
  '  display: grid; gap: 20px; margin-top: 18px; min-width: 0;',
  '  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); align-items: start;',
  '}',
  '@media (max-width: 900px) { .ms-split { grid-template-columns: minmax(0, 1fr); } }',
  '.ms-pane { display: flex; flex-direction: column; gap: 10px; min-width: 0; }',
  '.ms-panehead { display: flex; align-items: center; gap: 10px; min-width: 0; }',
  '.ms-panehead h2 {',
  '  margin: 0; font-size: 15px; font-weight: 700; color: var(--gh-ink);',
  '  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;',
  '}',
  '.ms-panehead > .ms-muted { flex: 1 1 auto; min-width: 0; }',
  '.ms-cardgrid {',
  '  display: grid; gap: 10px; min-width: 0;',
  '  grid-template-columns: minmax(0, 1fr);',
  '}',
  '.ms-oldcard {',
  '  display: flex; flex-direction: column; gap: 6px; min-width: 0; cursor: pointer;',
  '  padding: 11px 13px; border-radius: var(--gh-radius-card);',
  '  border: 1px solid var(--gh-line); background-color: var(--gh-surface);',
  '  transition: border-color var(--gh-slow) var(--gh-ease), box-shadow var(--gh-slow) var(--gh-ease);',
  '}',
  '.ms-oldcard:hover { border-color: var(--gh-line-strong); box-shadow: var(--gh-shadow-hover); }',
  '.ms-oldcard:focus-visible { outline: 2px solid var(--gh-accent); outline-offset: 2px; }',
  '.ms-cardmeta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; }',
  '.ms-cardnum { font-size: 11.5px; color: var(--gh-ink-3); }',
  '.ms-cardtitle {',
  '  font-size: 14px; font-weight: 650; line-height: 1.45; color: var(--gh-ink);',
  '  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;',
  '}',
  '.ms-cardtext {',
  '  font-size: 12.5px; line-height: 1.6; color: var(--gh-ink-2);',
  '  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;',
  '}',
  '.ms-cardtext.ms-empty-text { color: var(--gh-ink-4); font-style: italic; }',
  '.ms-cardfoot { display: flex; align-items: center; gap: 8px; justify-content: space-between; min-width: 0; }',
  '.ms-more {',
  '  padding: 8px; text-align: center; font-size: 12px; color: var(--gh-ink-3); cursor: pointer;',
  '  border-radius: var(--gh-radius-input); border: 1px dashed var(--gh-line);',
  '}',
  '.ms-more:hover { border-color: var(--gh-line-strong); color: var(--gh-ink-2); }',
  '.ms-history {',
  '  position: absolute; top: calc(100% + 6px); left: 0; right: 0; z-index: 30;',
  '  padding: 6px; border-radius: var(--gh-radius-card);',
  '  border: 1px solid var(--gh-line); background-color: var(--gh-surface);',
  '  box-shadow: var(--gh-shadow-hover); max-height: 260px; overflow-y: auto;',
  '}',
  '.ms-historyhead { padding: 6px 10px 4px; font-size: 11.5px; color: var(--gh-ink-4); }',
  '.ms-historyitem {',
  '  display: block; width: 100%; text-align: left; appearance: none; cursor: pointer;',
  '  font-family: inherit; font-size: 13px; color: var(--gh-ink-2);',
  '  padding: 7px 10px; border: 0; border-radius: var(--gh-radius-input); background: transparent;',
  '}',
  '.ms-historyitem:hover { background-color: var(--gh-hover); color: var(--gh-ink); }',
  /* 被 AI 筛掉的条目：收起来，只给想看的人看。 */
  '.ms-filtered { margin-top: 8px; font-size: 12px; color: var(--gh-ink-3); }',
  '.ms-filtered > summary { cursor: pointer; padding: 3px 0; }',
  '.ms-filteredrow {',
  '  display: flex; gap: 8px; align-items: baseline; min-width: 0;',
  '  padding: 3px 0 3px 12px; line-height: 1.6;',
  '}',
  '.ms-filteredtitle {',
  '  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 46%;',
  '  text-decoration: line-through; color: var(--gh-ink-4);',
  '}',
  /* ── 今日热点 ───────────────────────────────────────────────── */
  /* 逐条移植自 lumii 的 `NewsFeed.module.css`，只把 `--mt-*` 换成这边的
     `--gh-*`，并把 `--mt-ritual-cyan-rgb` / `--mt-ritual-amber-rgb` 两处色相
     换成这套调色板里对应的辅色。左右两列；序号 + 摘要两行；入场错落、悬停轻抬。 */
  '.ms-hot {',
  '  display: flex; flex-direction: column; min-height: 0; min-width: 0;',
  '  margin-bottom: 10px; padding: 13px 15px 12px; overflow: hidden;',
  '  border: 1px solid var(--gh-line); border-radius: var(--gh-radius-card);',
  '  background-color: var(--gh-surface);',
  '}',
  '.ms-hothead { display: flex; align-items: center; gap: 8px; flex-shrink: 0; margin-bottom: 10px; }',
  '.ms-hoticon {',
  '  color: var(--gh-accent); font-size: 13px; line-height: 1;',
  '  animation: ms-hot-pulse 2.4s ease-in-out infinite;',
  '}',
  '@keyframes ms-hot-pulse {',
  '  0%, 100% { opacity: 0.55; }',
  '  50% { opacity: 1; }',
  '}',
  '.ms-hottitle { color: var(--gh-ink); font-size: 14px; font-weight: 650; letter-spacing: -0.01em; }',
  '.ms-hottag {',
  '  overflow: hidden; max-width: 240px; padding: 2px 8px; border-radius: 999px;',
  '  background-color: var(--gh-wash); color: var(--gh-ink-3);',
  '  font-size: 11.5px; white-space: nowrap; text-overflow: ellipsis;',
  '}',
  /* 右侧按钮组：右对齐只在容器上做一次，组内按钮自然相邻。 */
  '.ms-hotactions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; margin-left: auto; }',
  '.ms-hotrefresh {',
  '  display: inline-flex; align-items: center; justify-content: center;',
  '  width: 26px; height: 26px; padding: 0; font-family: inherit; font-size: 13px;',
  '  border: 1px solid transparent; border-radius: 7px; background: transparent;',
  '  color: var(--gh-ink-3); cursor: pointer;',
  '  transition: color var(--gh-slow) var(--gh-ease), border-color var(--gh-slow) var(--gh-ease),',
  '    background-color var(--gh-slow) var(--gh-ease), transform var(--gh-slow) var(--gh-ease);',
  '}',
  '.ms-hotrefresh:hover:not(:disabled) {',
  '  border-color: var(--gh-line-strong); background-color: var(--gh-wash);',
  '  color: var(--gh-ink); box-shadow: var(--gh-shadow-hover);',
  '}',
  '.ms-hotrefresh:disabled { opacity: 0.6; cursor: default; }',
  '.ms-hoterror { flex-shrink: 0; margin-bottom: 8px; color: var(--gh-bad); font-size: 11.5px; }',
  /* 抓取进度：一条滚动的条 + 一句说明。一轮要跑几分钟，一个一直在动的条
     是「在干活」和「卡住了」的区别。 */
  '.ms-hotprogress {',
  '  position: relative; flex-shrink: 0; margin-bottom: 9px; overflow: hidden;',
  '  padding: 6px 10px 7px; border-radius: 8px;',
  '  background-color: var(--gh-wash); border: 1px solid var(--gh-line-soft);',
  '  color: var(--gh-ink-3); font-size: 11.5px; line-height: 1.5;',
  '}',
  '.ms-hotprogress > i {',
  '  position: absolute; top: 0; left: 0; height: 2px; width: 34%;',
  '  background-color: var(--gh-accent); border-radius: 2px;',
  '  animation: ms-hot-sweep 1.4s ease-in-out infinite;',
  '}',
  '@keyframes ms-hot-sweep {',
  '  0% { left: -34%; }',
  '  100% { left: 100%; }',
  '}',
  '.ms-hotprogress > span { display: block; padding-top: 2px; }',
  '.ms-hoticon-live { animation-duration: 1.1s; }',
  '.ms-hottag-live { color: var(--gh-accent); }',
  '.ms-hotempty {',
  '  padding: 22px 8px; color: var(--gh-ink-3); font-size: 12.5px; line-height: 1.7; text-align: center;',
  '}',
  '.ms-hotscroll { flex: 1; min-height: 0; overflow-y: auto; padding-right: 2px; }',

  /* 一期：期头（时间 / 来源 / 条数）+ 本期综述 + 展开时的条目网格。
     期是阅读单位，「今天推了几期、每期讲了什么」一眼可见。 */
  '.ms-batch { display: flex; flex-direction: column; gap: 7px; padding-bottom: 4px; }',
  '.ms-batch + .ms-batch { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--gh-line-soft); }',
  '.ms-batchhead {',
  '  display: flex; align-items: center; gap: 8px; width: 100%; padding: 2px 0;',
  '  appearance: none; border: 0; background: transparent; text-align: left;',
  '  cursor: pointer; font-family: inherit;',
  '}',
  '.ms-batchcaret { width: 10px; color: var(--gh-ink-3); font-size: 11.5px; line-height: 1; }',
  '.ms-batchtime { color: var(--gh-ink); font-size: 11.5px; font-weight: 650; }',
  '.ms-batchsource {',
  '  padding: 1px 6px; border-radius: 999px;',
  '  background-color: var(--gh-wash); color: var(--gh-ink-3); font-size: 11.5px;',
  '}',
  '.ms-batchcount { color: var(--gh-ink-3); font-size: 11.5px; }',
  '.ms-batchlatest { margin-left: auto; color: var(--gh-warn); font-size: 11.5px; }',
  '.ms-batchsummary {',
  '  display: flex; gap: 6px; padding: 6px 9px; border-radius: 8px;',
  '  background-color: var(--gh-wash); border: 1px solid var(--gh-line-soft);',
  '  color: var(--gh-ink-2); font-size: 11.5px; line-height: 1.5;',
  '}',
  '.ms-batchspark { flex-shrink: 0; margin-top: 2px; color: var(--gh-accent); font-size: 11px; }',
  '.ms-batchsummary > span:last-child {',
  '  display: -webkit-box; overflow: hidden; -webkit-line-clamp: 3; -webkit-box-orient: vertical;',
  '}',

  /* 卡片 */
  '.ms-hotgrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 9px; }',
  '.ms-hotcard {',
  '  display: flex; flex-direction: column; min-width: 0; min-height: 86px; overflow: hidden;',
  '  border: 1px solid var(--gh-line); border-radius: var(--gh-radius-card);',
  '  background-color: var(--gh-surface);',
  '  animation: ms-hot-in 0.45s var(--gh-ease) both;',
  '  transition: border-color var(--gh-slow) var(--gh-ease), background-color var(--gh-slow) var(--gh-ease),',
  '    box-shadow var(--gh-slow) var(--gh-ease), transform var(--gh-slow) var(--gh-ease);',
  '}',
  '@keyframes ms-hot-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }',
  '.ms-hotcard:hover {',
  '  border-color: var(--gh-line-strong); background-color: var(--gh-wash); box-shadow: var(--gh-shadow-hover);',
  '  transform: translateY(-2px);',
  '}',
  '.ms-hotcardbody {',
  '  display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 10px; flex: 1; min-width: 0;',
  '  padding: 11px 12px 7px; appearance: none; border: 0; background: transparent;',
  '  text-align: left; cursor: pointer; font-family: inherit;',
  '}',
  '.ms-hotidx {',
  '  display: grid; place-items: center; width: 22px; height: 22px; margin-top: 1px;',
  '  border-radius: 7px; background-color: var(--gh-wash); color: var(--gh-accent);',
  '  font-family: var(--gh-font); font-size: 11.5px; font-weight: 650;',
  '  transition: background-color var(--gh-slow) var(--gh-ease), color var(--gh-slow) var(--gh-ease),',
  '    transform var(--gh-slow) var(--gh-ease);',
  '}',
  '.ms-hotcard:hover .ms-hotidx {',
  '  background-color: var(--gh-lilac-soft); color: var(--gh-ink); transform: scale(1.06);',
  '}',
  '.ms-hotmain { display: flex; min-width: 0; flex-direction: column; gap: 5px; }',
  '.ms-hotcardtitle {',
  '  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;',
  '  color: var(--gh-ink); font-size: 11.5px; font-weight: 650; line-height: 1.45; letter-spacing: -0.01em;',
  '}',
  '.ms-hotexcerpt {',
  '  display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden;',
  '  color: var(--gh-ink-3); font-size: 11.5px; line-height: 1.6;',
  '}',
  '.ms-hotexcerpt.ms-open { -webkit-line-clamp: unset; overflow: visible; color: var(--gh-ink-2); }',
  '.ms-hotexcerpt.ms-hotnono { color: var(--gh-ink-4); font-style: italic; }',
  '.ms-hotfoot { display: flex; align-items: center; gap: 6px; padding: 0 12px 11px; min-width: 0; }',
  '.ms-hotsource {',
  '  overflow: hidden; max-width: 120px; padding: 1px 7px; border-radius: 999px;',
  '  background-color: var(--gh-wash); color: var(--gh-ink-3);',
  '  font-size: 11.5px; line-height: 1.5; white-space: nowrap; text-overflow: ellipsis;',
  '}',
  '.ms-hotmini {',
  '  flex-shrink: 0; appearance: none; padding: 2px 8px; border-radius: 999px; cursor: pointer;',
  '  border: 1px solid var(--gh-line); background-color: transparent; color: var(--gh-ink-3);',
  '  font-family: inherit; font-size: 11.5px; line-height: 1.5; white-space: nowrap;',
  '  transition: color var(--gh-slow) var(--gh-ease), border-color var(--gh-slow) var(--gh-ease);',
  '}',
  '.ms-hotmini:hover:not(:disabled) { color: var(--gh-ink); border-color: var(--gh-line-strong); }',
  '.ms-hotmini:disabled { opacity: 0.55; cursor: default; }',
  '.ms-hotopen {',
  '  flex-shrink: 0; margin-left: auto; padding: 3px 10px; border-radius: 999px;',
  '  border: 1px solid var(--gh-line); background-color: var(--gh-wash);',
  '  color: var(--gh-accent); font-size: 11.5px; line-height: 1.5; white-space: nowrap;',
  '  text-decoration: none;',
  '  transition: background-color var(--gh-slow) var(--gh-ease), color var(--gh-slow) var(--gh-ease),',
  '    border-color var(--gh-slow) var(--gh-ease), box-shadow var(--gh-slow) var(--gh-ease);',
  '}',
  '.ms-hotopen:hover {',
  '  border-color: var(--gh-accent); background-color: var(--gh-hover);',
  '  color: var(--gh-ink); box-shadow: var(--gh-shadow-hover);',
  '}',
  '.ms-hotsentinel {',
  '  display: flex; align-items: center; justify-content: center;',
  '  min-height: 28px; padding: 6px 0; color: var(--gh-ink-4); font-size: 11.5px;',
  '}',
  '@media (max-width: 900px) { .ms-hotgrid { grid-template-columns: minmax(0, 1fr); } }',
  '@media (prefers-reduced-motion: reduce) {',
  '  .ms-hoticon, .ms-hotcard, .ms-hotprogress > i { animation: none; }',
  '  .ms-hotprogress > i { width: 100%; }',
  '  .ms-hotcard { opacity: 1; transform: none; }',
  '  .ms-hotcard:hover, .ms-hotcard:hover .ms-hotidx { transform: none; }',
  '}',
  /* ── modal ─────────────────────────────────────────────────── */
  '.ms-mask {',
  '  position: fixed; inset: 0; z-index: 60; background-color: var(--dsw-alias-bg-mask-1);',
  '  backdrop-filter: blur(3px);',
  '  display: flex; align-items: center; justify-content: center; padding: 24px;',
  '}',
  '.ms-modal {',
  '  width: min(720px, 100%); max-height: 86vh; min-width: 0;',
  '  display: flex; flex-direction: column;',
  '  background-color: var(--gh-surface);',
  '  border: 1px solid var(--gh-line); border-radius: var(--gh-radius-card);',
  '  box-shadow: var(--gh-shadow-hover);',
  '  animation: ms-rise 420ms var(--gh-ease);',
  '}',
  '@keyframes ms-rise { from { transform: translateY(10px); opacity: 0 } }',
  '.ms-modal header {',
  '  padding: 24px 30px 12px; font-size: 22px; font-weight: 650; line-height: 1.35;',
  '  display: flex; align-items: center; gap: 12px; color: var(--gh-ink-strong);',
  '}',
  '.ms-modal .ms-modal-sub { padding: 0 30px 8px; color: var(--gh-ink-2); font-size: 14px; }',
  '.ms-modal .ms-modal-body { padding: 8px 30px 24px; overflow: auto; min-width: 0; }',
  '.ms-modal footer {',
  '  padding: 14px 30px 22px; display: flex; gap: 12px; justify-content: flex-end; flex-wrap: wrap;',
  '  border-top: 1px solid var(--gh-line-soft);',
  '}',

  /* ── toast ─────────────────────────────────────────────────── */
  '.ms-toast {',
  '  position: fixed; right: 24px; bottom: 24px; z-index: 80; max-width: 420px;',
  '  padding: 13px 22px; border-radius: 999px;',
  '  background-color: var(--gh-surface); color: var(--gh-ink);',
  '  border: 1px solid var(--gh-line);',
  '  box-shadow: var(--gh-shadow-hover);',
  '  font-size: 14px; animation: ms-rise 420ms var(--gh-ease);',
  '}',
  '.ms-toast.ms-bad { color: var(--gh-bad); border-color: var(--gh-bad); }',

  /* ── tabs ──────────────────────────────────────────────────── */
  '.ms-tabs {',
  '  display: flex; gap: 6px; min-width: 0; flex-wrap: wrap;',
  '  padding: 5px; border-radius: 999px;',
  '  background-color: color-mix(in srgb, var(--gh-surface) 80%, transparent);',
  '  border: 1px solid var(--gh-line-soft);',
  '}',
  '.ms-tabs button, .ms-tabs .ms-tabs-item {',
  '  appearance: none; cursor: pointer; border: 0; background-color: transparent;',
  '  color: var(--gh-ink-2); font-family: inherit; font-size: 14px; font-weight: 600;',
  '  padding: 7px 18px; border-radius: 999px;',
  '  transition: background-color var(--gh-slow) var(--gh-ease), color var(--gh-slow) var(--gh-ease);',
  '}',
  '.ms-tabs button:hover, .ms-tabs .ms-tabs-item:hover {',
  '  background-color: var(--gh-hover); color: var(--gh-ink);',
  '}',
  /* The selected tab uses the fill/label pair, exactly like the navigation. */
  '.ms-tabs button[aria-selected="true"], .ms-tabs .ms-tabs-item[aria-selected="true"] {',
  '  color: var(--gh-on-fill);',
  '  background-color: var(--gh-fill);',
  '}',
  '.ms-tabs button[disabled] { opacity: .5; cursor: not-allowed; }',

  /* ── timeline ──────────────────────────────────────────────── */
  '.ms-timeline { display: flex; flex-direction: column; margin: 0; padding: 0; min-width: 0; }',
  '.ms-timeline li {',
  '  display: flex; gap: 16px; padding: 14px 0; list-style: none; min-width: 0;',
  '  border-bottom: 1px solid var(--gh-line-soft);',
  '}',
  '.ms-timeline li:last-child { border-bottom: 0; }',
  '.ms-timeline .ms-tlmark {',
  '  flex: 0 0 auto; width: 34px; height: 34px; border-radius: 999px;',
  '  display: flex; align-items: center; justify-content: center;',
  '  font-size: 14px; font-weight: 700; color: var(--gh-ink-strong);',
  '  background-color: var(--gh-mint);',
  '}',
  '.ms-timeline .ms-tlmain { flex: 1 1 auto; min-width: 0; }',

  /* ── misc ──────────────────────────────────────────────────── */
  '.ms-divider { height: 0; border: 0; margin: 8px 0; border-top: 1px solid var(--gh-line-soft); }',
  '.ms-kbd {',
  '  font-size: 12px; color: var(--gh-ink-2); padding: 2px 8px; border-radius: 999px;',
  '  border: 1px solid var(--gh-line); background-color: var(--gh-sky-soft);',
  '}',
  '.ms-intro {',
  '  display: flex; align-items: center; gap: 24px; min-width: 0;',
  '  padding: 20px 26px; border-radius: var(--gh-radius-card);',
  '  background-color: var(--gh-mint-soft); border: 1px solid var(--gh-mint);',
  '  transition: transform var(--gh-slow) var(--gh-ease), box-shadow var(--gh-slow) var(--gh-ease);',
  '}',
  '.ms-intro:hover { transform: translateY(calc(var(--gh-float) / 2)); }',

  /* ── the guide ─────────────────────────────────────────────── */
  '.ms-guide { display: flex; flex-direction: column; gap: 14px; }',
  '.ms-guide-step {',
  '  display: flex; gap: 14px; align-items: flex-start; min-width: 0;',
  '  padding: 14px 16px; border-radius: var(--gh-radius-input);',
  '  background-color: var(--gh-surface); border: 1px solid var(--gh-line-soft);',
  '  transition: transform var(--gh-slow) var(--gh-ease), border-color var(--gh-slow) var(--gh-ease);',
  '}',
  '.ms-guide-step:hover { transform: translateY(-2px); border-color: var(--gh-line-strong); }',
  '.ms-guide-step .ms-guide-num {',
  '  flex: 0 0 auto; width: 26px; height: 26px; border-radius: 999px;',
  '  display: flex; align-items: center; justify-content: center;',
  '  font-size: 13px; font-weight: 700; color: var(--gh-ink-strong);',
  '  background-color: var(--gh-mint);',
  '}',
  '.ms-guide-step[data-tone="sky"] .ms-guide-num { background-color: var(--gh-sky); }',
  '.ms-guide-step[data-tone="lilac"] .ms-guide-num { background-color: var(--gh-lilac); }',
  '.ms-guide-step[data-tone="sand"] .ms-guide-num { background-color: var(--gh-sand); }',
  '.ms-guide-step[data-tone="blush"] .ms-guide-num { background-color: var(--gh-blush); }',
  '.ms-guide-step .ms-guide-title { font-size: 15px; font-weight: 650; color: var(--gh-ink-strong); }',
  '.ms-guide-step .ms-guide-text { font-size: 14px; line-height: 1.7; color: var(--gh-ink-2); }',
  '.ms-guide-rule {',
  '  display: flex; gap: 10px; align-items: baseline; min-width: 0;',
  '  font-size: 14px; line-height: 1.7; color: var(--gh-ink-2);',
  '}',
  '.ms-guide-rule b { color: var(--gh-ink-strong); font-weight: 650; }',
  '.ms-guide-rule .ms-guide-bullet { color: var(--gh-accent); flex: 0 0 auto; }',
  '.ms-guide-h {',
  '  font-size: 13px; font-weight: 650; letter-spacing: .06em; text-transform: uppercase;',
  '  color: var(--gh-ink-3); margin: 6px 0 2px;',
  '}',

  /* ── 小卡片、图标与写作氛围 ───────────────────────────────── */
  /* 卡片默认留白收一点，标题更紧凑，列表则使用更小的卡片网格。 */
  '.ms-card { padding: 22px 24px; }',
  '.ms-card > h3, .ms-cardhead { margin-bottom: 14px; font-size: 18px; }',
  '.ms-cardtitle { display: inline-flex; align-items: center; gap: 8px; min-width: 0; }',
  '.ms-cardtitleicon {',
  '  display: inline-flex; align-items: center; justify-content: center;',
  '  width: 27px; height: 27px; border-radius: 9px; flex: 0 0 auto;',
  '  background-color: var(--gh-sky-soft); color: var(--gh-accent);',
  '}',
  '.ms-cardtitleicon[data-tone="mint"] { background-color: var(--gh-mint-soft); color: var(--gh-accent); }',
  '.ms-cardtitleicon[data-tone="lilac"] { background-color: var(--gh-lilac-soft); color: var(--gh-accent); }',
  '.ms-cardtitleicon[data-tone="sand"] { background-color: var(--gh-sand-soft); color: var(--gh-warn); }',
  '.ms-cardtitleicon[data-tone="blush"] { background-color: var(--gh-blush-soft); color: var(--gh-bad); }',

  /* 页头标题：一块带颜色的图标，和页面内容呼应。 */
  '.ms-titleblock { display: flex; align-items: center; gap: 12px; min-width: 0; }',
  '.ms-titleicon {',
  '  display: inline-flex; align-items: center; justify-content: center;',
  '  width: 46px; height: 46px; border-radius: 16px; flex: 0 0 auto;',
  '  background-color: var(--gh-mint); color: var(--gh-ink-strong);',
  '  border: 1px solid var(--gh-line); box-shadow: var(--gh-shadow);',
  '}',
  '.ms-titleicon[data-tone="sky"] { background-color: var(--gh-sky); }',
  '.ms-titleicon[data-tone="lilac"] { background-color: var(--gh-lilac); }',
  '.ms-titleicon[data-tone="sand"] { background-color: var(--gh-sand); }',

  /* 灵感输入区：像一页摊开的稿纸。 */
  '.ms-composehead { display: flex; align-items: center; gap: 12px; min-width: 0; }',
  '.ms-composecopy { min-width: 0; }',
  '.ms-composetitle { font-size: 16px; font-weight: 650; line-height: 1.35; color: var(--gh-ink-strong); }',
  '.ms-compose-icon {',
  '  display: inline-flex; align-items: center; justify-content: center;',
  '  width: 42px; height: 42px; border-radius: 14px; flex: 0 0 auto;',
  '  background-color: var(--gh-surface); border: 1px solid var(--gh-line);',
  '  color: var(--gh-accent); box-shadow: var(--gh-shadow);',
  '}',

  /* 导航图标：每个入口一个小色块。 */
  '.ms-nav button .ms-navicon {',
  '  width: 28px; height: 28px; border-radius: 9px; flex: 0 0 auto;',
  '  background-color: var(--gh-mint-soft); color: var(--gh-ink-2);',
  '  transition: background-color var(--gh-slow) var(--gh-ease), color var(--gh-slow) var(--gh-ease);',
  '}',
  '.ms-nav button .ms-navicon[data-tone="sky"] { background-color: var(--gh-sky-soft); }',
  '.ms-nav button .ms-navicon[data-tone="lilac"] { background-color: var(--gh-lilac-soft); }',
  '.ms-nav button .ms-navicon[data-tone="sand"] { background-color: var(--gh-sand-soft); }',
  '.ms-nav button:hover .ms-navicon { color: var(--gh-ink); }',
  '.ms-nav button[aria-current="true"] .ms-navicon { background-color: var(--gh-surface); color: var(--gh-accent); }',

  /* 小卡片网格：灵感、作品、参考文章、已发布列表都用这一套。 */
  '.ms-cardgrid-sm {',
  '  display: grid; row-gap: 28px; column-gap: 24px; min-width: 0; align-items: stretch; align-content: start;',
  '  grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr));',
  '}',
  '.ms-cardgrid-ref {',
  '  display: grid; row-gap: 24px; column-gap: 22px; min-width: 0; align-items: stretch; align-content: start;',
  '  grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr));',
  '}',
  '.ms-cardgrid-sm > .ms-mini, .ms-cardgrid-ref > .ms-mini { height: 100%; }',
  '.ms-mini {',
  '  position: relative; display: flex; flex-direction: column; gap: 12px; min-width: 0;',
  '  padding: 18px 20px 16px 22px; border-radius: var(--gh-radius-card);',
  '  border: 1px solid var(--gh-line);',
  '  background-color: color-mix(in srgb, var(--gh-surface) 94%, transparent);',
  '  box-shadow: var(--gh-shadow); overflow-wrap: anywhere;',
  '  transition: transform var(--gh-slow) var(--gh-ease),',
  '    box-shadow var(--gh-slow) var(--gh-ease),',
  '    border-color var(--gh-slow) var(--gh-ease),',
  '    background-color var(--gh-slow) var(--gh-ease);',
  '}',
  '.ms-mini::before {',
  '  content: ""; position: absolute; left: 0; top: 14px; bottom: 14px; width: 4px;',
  '  border-radius: 999px; background-color: var(--gh-accent);',
  '}',
  '.ms-mini.ms-tone-mint { background-color: color-mix(in srgb, var(--gh-mint) 24%, var(--gh-surface)); border-color: var(--gh-mint); }',
  '.ms-mini.ms-tone-sky { background-color: color-mix(in srgb, var(--gh-sky) 24%, var(--gh-surface)); border-color: var(--gh-sky); }',
  '.ms-mini.ms-tone-lilac { background-color: color-mix(in srgb, var(--gh-lilac) 24%, var(--gh-surface)); border-color: var(--gh-lilac); }',
  '.ms-mini.ms-tone-sand { background-color: color-mix(in srgb, var(--gh-sand) 24%, var(--gh-surface)); border-color: var(--gh-sand); }',
  '.ms-mini.ms-tone-blush { background-color: color-mix(in srgb, var(--gh-blush) 22%, var(--gh-surface)); border-color: var(--gh-blush); }',
  '.ms-mini.ms-tone-mint::before { background-color: var(--gh-accent); }',
  '.ms-mini.ms-tone-sky::before { background-color: var(--gh-ok); }',
  '.ms-mini.ms-tone-lilac::before { background-color: color-mix(in srgb, var(--gh-accent) 60%, var(--gh-lilac)); }',
  '.ms-mini.ms-tone-sand::before { background-color: var(--gh-warn); }',
  '.ms-mini.ms-tone-blush::before { background-color: var(--gh-bad); }',
  '.ms-mini.ms-clickcard { cursor: pointer; }',
  '.ms-mini.ms-clickcard:hover {',
  '  transform: translateY(-2px); box-shadow: var(--gh-shadow-hover);',
  '  border-color: var(--gh-line-strong);',
  '}',
  '.ms-mini.ms-clickcard:focus-visible { outline: 2px solid var(--gh-accent); outline-offset: 2px; }',
  '.ms-mini[data-picked="true"] {',
  '  border-color: var(--gh-accent);',
  '  box-shadow: 0 0 0 2px color-mix(in srgb, var(--gh-accent) 22%, transparent);',
  '}',
  '.ms-minihead { display: flex; align-items: flex-start; gap: 10px; min-width: 0; }',
  '.ms-miniheadmain { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 3px; }',
  '.ms-mini-icon {',
  '  flex: 0 0 auto; width: 32px; height: 32px; border-radius: 10px;',
  '  display: inline-flex; align-items: center; justify-content: center;',
  '  color: var(--gh-ink-strong); background-color: var(--gh-mint);',
  '  border: 1px solid var(--gh-line-soft);',
  '}',
  '.ms-mini-icon.ms-ic-sky { background-color: var(--gh-sky); }',
  '.ms-mini-icon.ms-ic-lilac { background-color: var(--gh-lilac); }',
  '.ms-mini-icon.ms-ic-sand { background-color: var(--gh-sand); }',
  '.ms-mini-icon.ms-ic-blush { background-color: var(--gh-blush); }',
  '.ms-minititle {',
  '  font-size: 14.5px; font-weight: 650; line-height: 1.5; color: var(--gh-ink-strong);',
  '  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0;',
  '}',
  '.ms-minititle a { color: inherit; text-decoration: none; }',
  '.ms-minititle a:hover { color: var(--gh-accent); text-decoration: underline; }',
  '.ms-minimeta {',
  '  display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0;',
  '  font-size: 12px; color: var(--gh-ink-3);',
  '}',
  '.ms-minibody { display: flex; flex-direction: column; gap: 6px; flex: 1 1 auto; min-width: 0; font-size: 13px; line-height: 1.65; color: var(--gh-ink-2); }',
  '.ms-minibody:empty { display: none; }',
  '.ms-minibody .ms-muted { font-size: 12.5px; }',
  '.ms-minifoot { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; margin-top: auto; padding-top: 10px; border-top: 1px solid var(--gh-line-soft); }',
  '.ms-miniactions { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; min-width: 0; }',
  '.ms-miniactions .ms-btn { padding: 4px 9px; font-size: 11.5px; }',
  '.ms-mini-go { margin-left: auto; font-size: 12px; font-weight: 600; color: var(--gh-accent); white-space: nowrap; }',
  '.ms-mini-text { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }',
  '.ms-relatedbox {',
  '  display: flex; flex-direction: column; gap: 4px; max-height: 104px; overflow: auto;',
  '  padding: 8px 10px; border-radius: 10px;',
  '  background-color: color-mix(in srgb, var(--gh-surface) 65%, transparent);',
  '  border: 1px solid var(--gh-line-soft);',
  '}',
  '.ms-relateditem { font-size: 12.5px; line-height: 1.55; color: var(--gh-ink-2); }',
  '.ms-rank { font-size: 13px; font-weight: 700; line-height: 1; }',

  /* 统计卡：彩色小卡片，上方带图标。 */
  '.ms-stat {',
  '  position: relative; display: flex; flex-direction: column; height: 100%; padding: 14px 16px; border-radius: var(--gh-radius-card);',
  '  border: 1px solid var(--gh-line); background-color: var(--gh-mint-soft);',
  '  box-shadow: var(--gh-shadow); transition: transform var(--gh-slow) var(--gh-ease), box-shadow var(--gh-slow) var(--gh-ease);',
  '}',
  '.ms-stat .ms-statfoot { margin-top: auto; padding-top: 4px; }',
  '.ms-stat:hover { transform: translateY(-2px); box-shadow: var(--gh-shadow-hover); }',
  '.ms-stat.ms-sky { background-color: var(--gh-sky-soft); border-color: var(--gh-sky); }',
  '.ms-stat.ms-lilac { background-color: var(--gh-lilac-soft); border-color: var(--gh-lilac); }',
  '.ms-stat.ms-sand { background-color: var(--gh-sand-soft); border-color: var(--gh-sand); }',
  '.ms-stat.ms-mint { border-color: var(--gh-mint); }',
  '.ms-stat .ms-statlabel { padding-right: 36px; }',
  '.ms-stat .ms-statvalue { font-size: 34px; }',
  '.ms-staticon {',
  '  position: absolute; top: 12px; right: 12px; width: 30px; height: 30px; border-radius: 9px;',
  '  display: inline-flex; align-items: center; justify-content: center;',
  '  background-color: var(--gh-surface); color: var(--gh-accent);',
  '  border: 1px solid var(--gh-line-soft);',
  '}',
  '.ms-stat.ms-sky .ms-staticon { color: var(--gh-ok); }',
  '.ms-stat.ms-lilac .ms-staticon { color: var(--gh-accent); }',
  '.ms-stat.ms-sand .ms-staticon { color: var(--gh-warn); }',

  /* 设置页运行状态：每条也是一张小卡片。 */
  '.ms-statusline {',
  '  display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px; border-radius: 12px;',
  '  border: 1px solid var(--gh-line-soft); background-color: var(--gh-mint-soft);',
  '}',
  '.ms-statusline.ms-tone-sand { background-color: var(--gh-sand-soft); border-color: var(--gh-sand); }',

  /* 使用指引的步骤整行可点。 */
  '.ms-guide-step { cursor: pointer; }',
  '.ms-guide-step:focus-visible { outline: 2px solid var(--gh-accent); outline-offset: 2px; }',
  '.ms-guide-step:hover .ms-guide-title { color: var(--gh-accent); }',

  /* ── motion preference ─────────────────────────────────────── */
  '@media (prefers-reduced-motion: reduce) {',
  '  .ms-card, .ms-btn, .ms-modal, .ms-toast, .ms-nav button, .ms-tabs button,',
  '  .ms-bar > i, .ms-table tbody tr, .ms-intro, .ms-guide-step, .ms-clouds i, .ms-lead, .ms-chev,',
  '  .ms-mini, .ms-stat {',
  '    animation: none !important;',
  '    transition: none !important;',
  '  }',
  '  .ms-card:hover, .ms-btn:hover, .ms-btn:active, .ms-nav button:hover,',
  '  .ms-intro:hover, .ms-guide-step:hover, .ms-card.ms-flat:hover, .ms-lead:hover,',
  '  .ms-mini.ms-clickcard:hover, .ms-stat:hover { transform: none !important; }',
  '}',
].join('\n')

/** The drifting clouds behind every page. */
export function CloudLayer() {
  return h('div', { className: 'ms-clouds', 'aria-hidden': 'true' },
    h('i'), h('i'), h('i'), h('i'),
  )
}

/** A labelled field that renders its own error line. */
export function Field({ label, hint, error, children }) {
  return h('div', { className: 'ms-field' },
    label ? h('label', null, label) : null,
    children,
    error ? h('div', { className: 'ms-error' }, error) : null,
    hint && !error ? h('div', { className: 'ms-hint' }, hint) : null,
  )
}

/** A text input bound to a value. */
export function TextInput({ value, onChange, placeholder, invalid, ...rest }) {
  return h('input', {
    className: `ms-input${invalid ? ' ms-invalid' : ''}`,
    type: 'text',
    value: value ?? '',
    placeholder,
    onChange: (event) => onChange?.(event.target.value),
    ...rest,
  })
}

/** A multi-line input bound to a value. */
export function TextArea({ value, onChange, placeholder, rows }) {
  return h('textarea', {
    className: 'ms-textarea',
    value: value ?? '',
    placeholder,
    rows,
    onChange: (event) => onChange?.(event.target.value),
  })
}

/** A select over `options` of `{ value, label }`. */
export function Select({ value, onChange, options, placeholder }) {
  return h('select', {
    className: 'ms-select',
    value: value ?? '',
    onChange: (event) => onChange?.(event.target.value),
  },
  placeholder !== undefined ? h('option', { value: '' }, placeholder) : null,
  (options ?? []).map((option) => h('option', { key: option.value, value: option.value }, option.label)),
  )
}

/** A segmented control: exclusive choices shown at once. */
export function Segmented({ value, options, onChange, disabledBelow }) {
  return h('div', { className: 'ms-tabs', role: 'group' },
    (options ?? []).map((option, index) => h('button', {
      key: option.value,
      type: 'button',
      'aria-pressed': option.value === value,
      'aria-selected': option.value === value,
      disabled: disabledBelow !== undefined && index > disabledBelow,
      onClick: () => onChange?.(option.value),
    }, option.label)))
}

/** Tab strip for panel switching. */
export function Tabs({ value, options, onChange }) {
  return h('div', { className: 'ms-tabs', role: 'tablist' },
    (options ?? []).map((option) => h('button', {
      key: option.id,
      type: 'button',
      role: 'tab',
      'aria-selected': option.id === value,
      onClick: () => onChange?.(option.id),
    }, option.label)))
}

/**
 * A button.
 *
 * `variant` is one of `primary`, `ghost`, `danger`, `guide`. The header's guide
 * button also passes an `icon` glyph, which renders in a small accent disc in
 * front of the label.
 */
export function Button({ children, onClick, variant, small, disabled, type = 'button', block, title, icon }) {
  const classes = ['ms-btn']
  if (variant) classes.push(`ms-${variant}`)
  if (small) classes.push('ms-small')
  if (block) classes.push('ms-block')
  const glyph = icon ? h('span', { className: 'ms-guideicon', 'aria-hidden': 'true' }, icon) : null
  return h('button', { type, className: classes.join(' '), onClick, disabled, title }, glyph, children)
}

/** A soft status label. */
export function Pill({ children, tone }) {
  return h('span', {
    className: `ms-pill${tone ? ` ms-${tone}` : ''}`,
    title: typeof children === 'string' ? children : undefined,
  }, children)
}

/** A small round dot. */
export function Dot({ tone }) {
  return h('span', { className: `ms-dot${tone ? ` ms-${tone}` : ''}` })
}

/** 轻量线条图标，颜色跟随文字，统一用 currentColor。 */
const GLYPHS = {
  spark: [['path', { d: 'M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4z' }]],
  pen: [
    ['path', { d: 'M4 20l4.2-.9L19 8.3l-3.3-3.3L4.9 15.8z' }],
    ['path', { d: 'M13.8 6.9l3.3 3.3' }],
  ],
  book: [
    ['path', { d: 'M5 5.2A2.2 2.2 0 017.2 3H19v16.5H7.2A2.2 2.2 0 005 21.7z' }],
    ['path', { d: 'M5 19.5a2.2 2.2 0 012.2-2.2H19' }],
  ],
  search: [
    ['circle', { cx: 11, cy: 11, r: 6.5 }],
    ['path', { d: 'M16 16l4 4' }],
  ],
  quote: [
    ['path', { d: 'M5 10.5h4.5V7.8c0-1.6-.9-2.8-2.4-3.3' }],
    ['path', { d: 'M13.5 10.5H18V7.8c0-1.6-.9-2.8-2.4-3.3' }],
    ['path', { d: 'M5 10.5v2.3c0 3 1.5 4.8 4.5 5.5' }],
    ['path', { d: 'M13.5 10.5v2.3c0 3 1.5 4.8 4.5 5.5' }],
  ],
  chart: [
    ['path', { d: 'M4.5 19.5h15' }],
    ['path', { d: 'M7 16v-4' }],
    ['path', { d: 'M12 16V7' }],
    ['path', { d: 'M17 16v-6.5' }],
  ],
  send: [
    ['path', { d: 'M20.5 4.5L9.5 15.5' }],
    ['path', { d: 'M20.5 4.5l-6 15-3.2-5.8-5.8-3.2z' }],
  ],
  check: [
    ['circle', { cx: 12, cy: 12, r: 8.5 }],
    ['path', { d: 'M8.2 12.3l2.6 2.6 5-5.2' }],
  ],
  ban: [
    ['circle', { cx: 12, cy: 12, r: 8.5 }],
    ['path', { d: 'M7.5 16.5l9-9' }],
  ],
  bulb: [
    ['path', { d: 'M9 18h6' }],
    ['path', { d: 'M10 21h4' }],
    ['path', { d: 'M8.2 14.2a6 6 0 118.6-7.8 6 6 0 01-1.8 7.8c-.8.7-1 1.4-1 2.3h-4c0-.9-.2-1.6-1-2.3z' }],
  ],
  link: [
    ['path', { d: 'M10.5 13.5a4 4 0 005.7 0l2.6-2.6a4 4 0 00-5.7-5.7l-1.4 1.4' }],
    ['path', { d: 'M13.5 10.5a4 4 0 00-5.7 0l-2.6 2.6a4 4 0 005.7 5.7l1.4-1.4' }],
  ],
  settings: [
    ['circle', { cx: 12, cy: 12, r: 3 }],
    ['path', { d: 'M12 3.5v2.2M12 18.3v2.2M4.8 7.8l1.9 1.1M17.3 15.1l1.9 1.1M4.8 16.2l1.9-1.1M17.3 8.9l1.9-1.1' }],
  ],
  clock: [
    ['circle', { cx: 12, cy: 12, r: 8.5 }],
    ['path', { d: 'M12 7.5V12l3 2' }],
  ],
}

/**
 * 一个线条图标。
 * @param {{ name?: string, size?: number }} props
 */
export function Glyph({ name = 'spark', size = 18 }) {
  const shapes = GLYPHS[name] ?? GLYPHS.spark
  return h('svg', {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.7,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
    className: 'ms-glyph',
  }, shapes.map(([tag, props], index) => h(tag, { key: index, ...props })))
}

/** 卡片标题前的图标小方块。 */
export function CardTitle({ icon, tone, children }) {
  return h('span', { className: 'ms-cardtitle' },
    icon ? h('span', { className: 'ms-cardtitleicon', 'data-tone': tone, 'aria-hidden': 'true' }, icon) : null,
    children,
  )
}

/** 点击侦测：卡片里的按钮和链接自己处理，不触发整卡动作。 */
function isNestedControl(target, root) {
  if (!target || target === root) return false
  if (typeof Element === 'undefined' || !(target instanceof Element)) return false
  const control = target.closest('button, a, input, textarea, select, label, [role="button"]')
  return Boolean(control) && control !== root
}

/**
 * 列表里的小卡片。整张卡可以点击，也可以按住键盘回车或空格。
 * 内部按钮、链接会自己响应，不会误触整卡动作。
 */
export function MiniCard({ tone = 'mint', icon, title, meta, children, footer, onClick, className, style, titleAttr, ...rest }) {
  const interactive = typeof onClick === 'function'
  const handleClick = interactive
    ? (event) => {
      if (isNestedControl(event.target, event.currentTarget)) return
      onClick(event)
    }
    : undefined
  const handleKeyDown = interactive
    ? (event) => {
      if (event.target !== event.currentTarget) return
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      onClick(event)
    }
    : undefined
  const classes = ['ms-mini', `ms-tone-${tone}`]
  if (interactive) classes.push('ms-clickcard')
  if (className) classes.push(className)
  return h('div', {
    className: classes.join(' '),
    role: interactive ? 'button' : undefined,
    tabIndex: interactive ? 0 : undefined,
    onClick: handleClick,
    onKeyDown: handleKeyDown,
    style,
    title: titleAttr,
    ...rest,
  },
  icon || title
    ? h('div', { className: 'ms-minihead' },
      icon ? h('span', { className: `ms-mini-icon ms-ic-${tone}`, 'aria-hidden': 'true' }, icon) : null,
      h('div', { className: 'ms-miniheadmain' },
        title ? h('div', {
          className: 'ms-minititle',
          title: typeof title === 'string' ? title : undefined,
        }, title) : null,
        meta ? h('div', { className: 'ms-minimeta' }, meta) : null,
      ),
    )
    : null,
  children ? h('div', { className: 'ms-minibody' }, children) : null,
  footer ? h('div', { className: 'ms-minifoot' }, footer) : null,
  )
}

/**
 * A card.
 *
 * Cards sit flat and *float* on hover — a few pixels straight up, nothing else.
 * `tone` optionally gives the card a pastel family (`mint`, `sky`, `lilac`,
 * `sand`) so a page can mark which part of the loop a block belongs to without
 * inventing a colour.
 */
export function Card({ title, actions, children, flush, className, style, tone }) {
  const classes = ['ms-card']
  if (flush) classes.push('ms-flush')
  if (tone) classes.push(`ms-${tone}`)
  if (className) classes.push(className)
  const head = title || actions
    ? h('div', { className: 'ms-cardhead' }, title ?? null, h('span', { className: 'ms-spacer' }), actions ?? null)
    : null
  return h('section', { className: classes.join(' '), style }, head, children)
}

/** A big number with a label, for the top of a page. */
export function Stat({ label, value, foot, tone, icon }) {
  return h('div', { className: `ms-stat${tone ? ` ms-${tone}` : ''}` },
    icon ? h('span', { className: 'ms-staticon', 'aria-hidden': 'true' }, icon) : null,
    h('div', { className: 'ms-statlabel' }, label),
    h('div', { className: 'ms-statvalue' }, value),
    foot ? h('div', { className: 'ms-statfoot' }, foot) : null,
  )
}

/** A 0..1 progress bar. */
export function Bar({ value, tone }) {
  const pct = Math.max(0, Math.min(1, Number(value) || 0)) * 100
  return h('div', { className: `ms-bar${tone ? ` ms-${tone}` : ''}` },
    h('i', { style: { width: `${pct}%` } }),
  )
}

/**
 * The line at the top of every page that says what this page is for and where
 * it leads next. The workflow is eight steps long and one page is visible at a
 * time, so without this the order has to be remembered.
 */
export function PageIntro({ purpose, next, extra }) {
  return h('div', { className: 'ms-intro' },
    h('div', { style: { flex: 1, minWidth: 0, color: 'var(--gh-ink-2)' } },
      h('div', { style: { fontSize: 14, lineHeight: 1.75 } }, purpose),
      extra ?? null,
    ),
    next ? h(Button, { onClick: next.onClick }, next.label) : null,
  )
}

/** An empty-state block. */
export function Empty({ children, icon }) {
  return h('div', { className: 'ms-empty' },
    icon ? h('div', { className: 'ms-emptyicon' }, icon) : null,
    children,
  )
}

/**
 * A modal, rising a short distance into place rather than snapping open.
 *
 * `subtitle` is an optional second line under the title; `wide` widens the
 * dialog for content that is a page rather than a form — the guide uses it.
 */
export function Dialog({ title, subtitle, children, onClose, footer, wide }) {
  const bodyRef = useRef(null)

  useEffect(() => {
    const onKeyDown = (event) => { if (event.key === 'Escape') onClose?.() }
    document.addEventListener('keydown', onKeyDown)
    const first = bodyRef.current?.querySelector('input, textarea, select')
    if (first instanceof HTMLElement) first.focus()
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return h('div', {
    className: 'ms-mask',
    onMouseDown: (event) => { if (event.target === event.currentTarget) onClose?.() },
  },
  h('div', {
    className: 'ms-modal',
    role: 'dialog',
    'aria-modal': true,
    style: wide ? { width: 'min(760px, 100%)' } : undefined,
  },
  h('header', null, title),
  subtitle ? h('div', { className: 'ms-modal-sub' }, subtitle) : null,
  h('div', { className: 'ms-modal-body', ref: bodyRef }, children),
  footer ? h('footer', null, footer) : null,
  ),
  )
}

/**
 * A toast shown for a moment.
 *
 * The returned object is **stable across renders** — the same object identity
 * for as long as the component lives, with `node` updated in place. That is not
 * a micro-optimisation: every page lists `toast` in a `useCallback` dependency
 * array (47 of them), so an object that is new on each render makes each of
 * those callbacks new on each render. Where such a callback also feeds a
 * `useEffect`, the effect re-runs, sets state, re-renders, and the page settles
 * into an endless fetch loop — which reads as "the buttons do nothing" while the
 * network tab shows thousands of requests.
 *
 * `show` is already stable; returning a fixed object keeps it that way for
 * everything downstream.
 */
export function useToast() {
  const [message, setMessage] = useState(null)
  const timer = useRef(null)
  const show = useCallback((text, bad = false) => {
    setMessage({ text, bad })
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setMessage(null), 3200)
  }, [])
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])

  const node = message
    ? h('div', { className: `ms-toast${message.bad ? ' ms-bad' : ''}`, role: 'status' }, message.text)
    : null

  // One object for the component's whole life. `node` is read through a getter
  // so it is always the current element without the object identity changing.
  const latest = useRef(node)
  latest.current = node
  const stable = useRef(null)
  if (stable.current === null) {
    stable.current = { show }
    Object.defineProperty(stable.current, 'node', {
      enumerable: true,
      get: () => latest.current,
    })
  }
  return stable.current
}

/** A stable id for a form field, so a label can point at it. */
export function useFieldId(prefix) {
  const id = useId()
  return `${prefix}-${id}`
}
