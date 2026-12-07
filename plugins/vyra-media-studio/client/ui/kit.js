/**
 * The design layer — Ghibli.
 *
 * Scene art rather than UI chrome. The sky gradient, the cream cards, the
 * oversized radii and the slow 500–700ms easing all come from animation
 * background painting: the panel should feel like a place the work happens,
 * not a control surface.
 *
 * The rules that keep it from turning saccharine:
 *
 * - Text is warm brown (#5a4a3a), never black — black punches a hole in the
 *   warmth and makes the whole picture look graded wrong.
 * - Nothing is saturated. Every colour is pulled toward earth except the sky,
 *   which is the one large area allowed to be blue.
 * - Motion is slow and organic: hover rotates and scales rather than sliding
 *   mechanically up and down, because being lifted and *looked at* is the
 *   gesture being imitated.
 * - Layering comes from blur and light, not from drop shadows. A shadow that
 *   looks like a 3D proxy is the fastest way to break the painting illusion.
 *
 * The component contract (`Card`, `Button`, `Field`, …) is unchanged from the
 * previous design languages, so pages do not know what they are wearing.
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

  /* The role layer.
     Every name below exists in the host's live computed style. Two earlier
     attempts failed by referencing plausible tokens that do not exist —
     `accent-primary`, `bg-elevated`, `warning-primary`, `danger`. A `var()`
     naming a missing property drops the whole declaration, so the element
     paints its user-agent default: bright blocks on dark, dark blocks on light.

     Two facts shape the rules below:
     1. `bg-base` and `bg-layer-1/2/3` are ALL `#fff` in light mode, so "one
        layer up" is not a visible step. Depth must come from the
        `interactive-bg-hover` wash and hairline borders, which do differ.
     2. `button-primary-fill` resolves to `brand-primary`, which is BLACK in
        light mode and white in dark, paired with its inverse label. The two
        must be consumed together; taking a fill from one token and a label from
        another is what inverted the panel visually. */
  '.ms-root {',
  '  --gh-sky-top: color-mix(in srgb, var(--dsw-alias-link) 14%, var(--dsw-alias-bg-base));',
  '  --gh-sky-mid: color-mix(in srgb, var(--dsw-alias-link) 6%, var(--dsw-alias-bg-base));',
  '  --gh-sky-low: var(--dsw-alias-bg-base);',

  '  --gh-surface: var(--dsw-alias-bg-layer-2);',
  '  --gh-surface-raised: var(--dsw-alias-bg-layer-2);',

  '  --gh-brown: var(--dsw-alias-label-primary);',
  '  --gh-ink-2: var(--dsw-alias-label-secondary);',
  '  --gh-ink-3: var(--dsw-alias-label-tertiary);',
  '  --gh-ink-4: var(--dsw-alias-label-caption);',
  '  --gh-line: var(--dsw-alias-border-l2);',
  '  --gh-line-soft: var(--dsw-alias-border-l1);',
  '  --gh-line-strong: var(--dsw-alias-border-l4);',

  /* The filled pair.
   NOT `button-primary-fill`. That token resolves to `brand-primary`, which is
   `neutral-bluish-1000` — near-black in light mode, near-white in dark — with
   an inverted label. Using it as "the accent colour" produced a solid black
   button on a light page and a solid white one on a dark page, which is exactly
   the pair of complaints this replaces.

   The accent is a **fixed hue that adapts by lightness**, not a borrowed
   semantic token. Every filled control in this panel needs a colour that is
   dark enough for white text in light mode and light enough for dark text in
   dark mode; `light-dark()` keys off the `color-scheme` the host already sets
   on the root, so it follows the theme with no token indirection to get wrong.

   The two values are the same blue at two lightnesses, which keeps the accent
   recognisably one colour across themes. */
  '  --gh-accent: light-dark(#2f6feb, #4d93f8);',
  '  --gh-accent-hover: light-dark(#1f5bd0, #6aa9fb);',
  /* White on the light accent, near-black on the dark one: both pair to well
     past 4.5:1 against the fills above. */
  '  --gh-on-accent: light-dark(#ffffff, #0f1115);',
  '  --gh-link: light-dark(#1f5bd0, #6aa9fb);',

  /* Semantic states.
     One name per meaning, pointed at the host token that carries it. Earlier
     versions kept a second set (`--gh-warn`, `--gh-bad`) because the palette
     they came from had those names; the pages then used whichever one happened
     to be in front of them, and `--gh-warn`/`--gh-bad` ended up defined but
     unreachable. Keep exactly one vocabulary. */
  '  --gh-warn: var(--dsw-alias-state-warn-primary);',
  '  --gh-ok: var(--dsw-alias-state-success-primary);',
  '  --gh-bad: var(--dsw-alias-state-error-primary);',

  '  --gh-accent-25: color-mix(in srgb, var(--gh-accent) 25%, transparent);',
  '  --gh-brown-06: color-mix(in srgb, var(--gh-brown) 6%, transparent);',
  '  --gh-brown-12: color-mix(in srgb, var(--gh-brown) 12%, transparent);',

  /* The one surface step that genuinely differs between themes. */
  '  --gh-wash: var(--dsw-alias-interactive-bg-hover);',

  '  --gh-font: var(--dsw-font-family), "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;',
  '  --gh-slow: 620ms;',
  '  --gh-ease: cubic-bezier(.4, 0, .2, 1);',
  '  --gh-shadow: var(--dsw-elevation-soft);',
  '  --gh-shadow-hover: var(--dsw-elevation-prominent);',
  '  --gh-radius-card: var(--dsw-radius-lg);',
  '  --gh-radius-input: var(--dsw-radius-md);',
  '}',

  /* ── shell ─────────────────────────────────────────────────── */
  '.ms-root {',
  '  display: flex; flex-direction: column; height: 100%; min-height: 0; min-width: 0;',
  '  position: relative; overflow: hidden;',
  /* `light-dark()` only switches when the used `color-scheme` lists both. The
     host declares a single value on the root, which would pin the function to
     its light branch in either theme. Declaring both here — on the panel root
     only — lets the accent follow the rendered scheme without affecting the
     rest of the app. */
  '  color-scheme: light dark;',
  '  color: var(--gh-brown);',
  '  font-family: var(--gh-font); font-size: 15px; line-height: 1.75;',
  /* The sky: the one large blue area, graduating to cream at the horizon. */
  '  background: linear-gradient(180deg, var(--gh-sky-top) 0%, var(--gh-sky-mid) 38%, var(--gh-sky-low) 78%, var(--gh-sky-low) 100%);',
  '  background-attachment: local;',
  '}',

  /* Clouds: a few soft white masses in the upper third, deliberately uneven and
     never overlapping into one slab. They drift, very slowly. */
  '.ms-clouds { position: absolute; inset: 0 0 auto 0; height: 320px; pointer-events: none; z-index: 0; overflow: hidden; }',
  '.ms-clouds i {',
  '  position: absolute; display: block; border-radius: 50%;',
  '  background: color-mix(in srgb, var(--gh-surface-raised) 62%, transparent); filter: blur(4px);',
  '}',
  '.ms-clouds i:nth-child(1) { width: 260px; height: 130px; left: 12%; top: 40px; opacity: .55; }',
  '.ms-clouds i:nth-child(2) { width: 180px; height: 90px; left: 58%; top: 22px; opacity: .42; }',
  '.ms-clouds i:nth-child(3) { width: 320px; height: 160px; left: 78%; top: 96px; opacity: .34; }',
  '.ms-clouds i:nth-child(4) { width: 150px; height: 75px; left: 34%; top: 128px; opacity: .30; }',

  '.ms-toolbar {',
  '  display: flex; align-items: center; gap: 24px; flex-wrap: wrap; min-width: 0; flex: 0 0 auto;',
  '  padding: 48px 24px 24px; position: relative; z-index: 1;',
  '}',
  '.ms-toolbar h1 {',
  '  font-size: 32px; font-weight: 600; line-height: 1.25; margin: 0;',
  '  letter-spacing: -.01em; color: var(--gh-brown);',
  '}',
  '.ms-toolbar .ms-sub {',
  '  font-size: 15px; font-weight: 400; line-height: 1.75; color: var(--gh-ink-2); margin-top: 2px;',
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
  '  display: flex; flex-direction: column; gap: 4px; padding: 24px 8px;',
  '  min-width: 0; width: 168px; position: sticky; top: 0; align-self: flex-start;',
  '  border-radius: var(--gh-radius-card);',
  '  background: color-mix(in srgb, var(--gh-surface-raised) 45%, transparent);',
  '  backdrop-filter: blur(6px);',
  '}',
  '@media (min-width: 1600px) { .ms-nav { width: 200px; } }',
  '.ms-nav .ms-navgroup {',
  '  font-size: 13px; font-weight: 500; line-height: 1.5; letter-spacing: .08em;',
  '  text-transform: uppercase; color: var(--gh-ink-3); padding: 16px 16px 6px;',
  '}',
  '.ms-nav button, .ms-nav .ms-nav-item {',
  '  appearance: none; border: 0; background: transparent; color: var(--gh-ink-2);',
  '  font-family: inherit; font-size: 15px; text-align: left; padding: 10px 16px;',
  '  border-radius: 999px; cursor: pointer; display: flex; align-items: center;',
  '  gap: 10px; min-width: 0;',
  '  transition: background-color var(--gh-slow) var(--gh-ease),',
  '    color var(--gh-slow) var(--gh-ease),',
  '    transform var(--gh-slow) var(--gh-ease);',
  '}',
  '.ms-tabs button, .ms-tabs .ms-tabs-item {',
  '  appearance: none; cursor: pointer; border: 0; background: transparent;',
  '  color: var(--gh-ink-2); font-family: inherit; font-size: 15px; font-weight: 500;',
  '  padding: 8px 20px; border-radius: 999px;',
  '  transition: background-color var(--gh-slow) var(--gh-ease), color var(--gh-slow) var(--gh-ease);',
  '}',
  '.ms-nav button:hover { opacity: 1; background: color-mix(in srgb, var(--gh-surface-raised) 78%, transparent); transform: translateX(3px); }',
  '.ms-nav button[aria-current="true"] {',
  '  font-weight: 600;',
  '  background-color: color-mix(in srgb, var(--gh-accent) 18%, transparent);',
  '  color: var(--gh-brown);',
  '}',
  '.ms-nav button[aria-current="true"] {',
  '  background: var(--gh-accent);',
  '  color: var(--gh-on-accent);',
  '}',
  '.ms-nav button .ms-navicon { width: 18px; display: inline-flex; justify-content: center; opacity: .8; }',
  '.ms-nav button .ms-navcount {',
  '  margin-left: auto; font-size: 13px; font-weight: 600;',
  '  background: color-mix(in srgb, var(--gh-surface-raised) 80%, transparent); color: var(--gh-brown);',
  '  border-radius: 999px; padding: 0 8px; min-width: 20px; text-align: center; line-height: 1.5;',
  '}',
  '.ms-nav button[aria-current="true"] .ms-navcount { background: color-mix(in srgb, var(--gh-surface-raised) 92%, transparent); }',

  /* ── cards ─────────────────────────────────────────────────── */
  /* Layering is done with blur and light, not with a hard shadow — a 3D-looking
     drop shadow is the fastest way to break the painted illusion. */
  '.ms-card {',
  '  position: relative;',
  '  background: color-mix(in srgb, var(--gh-surface) 92%, var(--gh-surface-raised));',
  '  border: 1px solid var(--gh-line);',
  '  border-radius: var(--gh-radius-card);',
  '  padding: 32px;',
  /* A flex-column parent gives children `min-width: auto`, so one wide row
     inside a card (a six-column grid, a long table) silently stretches the card
     and drags the whole page past the viewport. This is the rule that keeps the
     layout inside the panel, and it belongs on the card rather than on each
     page because every page can hit it. */
  '  min-width: 0;',
  '  max-width: 100%;',
  '  overflow-wrap: anywhere;',
  '  min-width: 0;',
  '  backdrop-filter: blur(10px);',
  '  box-shadow: var(--gh-shadow);',
  '  transition: transform var(--gh-slow) var(--gh-ease),',
  '    box-shadow var(--gh-slow) var(--gh-ease),',
  '    border-color var(--gh-slow) var(--gh-ease);',
  '}',
  '.ms-card:hover {',
  '  transform: translateY(-3px);',
  '  box-shadow: var(--gh-shadow-hover);',
  '  border-color: var(--gh-line-strong);',
  '}',
  '.ms-card.ms-flat:hover { transform: translateY(-3px); }',
  '.ms-card.ms-flush { padding: 0; overflow: hidden; }',
  '.ms-card > h3, .ms-cardhead {',
  '  margin: 0 0 24px; font-size: 24px; font-weight: 600; line-height: 1.35;',
  '  display: flex; align-items: baseline; gap: 8px; min-width: 0;',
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
  '  font-size: 13px; font-weight: 500; line-height: 1.5; letter-spacing: .08em;',
  '  text-transform: uppercase; color: var(--gh-ink-3);',
  '}',
  '.ms-stat .ms-statvalue { font-size: 48px; font-weight: 600; line-height: 1.15; letter-spacing: -.01em; }',
  '.ms-stat .ms-statfoot { font-size: 13px; color: var(--gh-ink-3); }',
  '.ms-stat.ms-accent .ms-statvalue { color: var(--gh-link); }',
  '.ms-stat.ms-warn .ms-statvalue { color: var(--gh-warn); }',
  '.ms-stat.ms-bad .ms-statvalue { color: var(--gh-bad); }',

  /* ── progress ──────────────────────────────────────────────── */
  '.ms-bar {',
  '  height: 10px; border-radius: 999px; overflow: hidden; min-width: 0;',
  '  background: var(--gh-wash);',
  '}',
  '.ms-bar > i {',
  '  display: block; height: 100%; border-radius: 999px;',
  '  background-color: var(--gh-accent);',
  '  transition: width var(--gh-slow) var(--gh-ease);',
  '}',
  '.ms-bar.ms-ok > i { background-color: var(--gh-ok); }',
  '.ms-bar.ms-warn > i { background-color: var(--gh-warn); }',
  '.ms-bar.ms-bad > i { background-color: var(--gh-bad); }',

  /* ── empty ─────────────────────────────────────────────────── */
  '.ms-empty { padding: 48px 24px; text-align: center; font-size: 15px; color: var(--gh-ink-2); }',
  '.ms-empty .ms-emptyicon { font-size: 40px; color: var(--gh-ink-3); margin-bottom: 8px; line-height: 1; }',

  /* ── buttons ───────────────────────────────────────────────── */
  /* Default is a quiet outlined button, not a filled one. A filled default is
     what turned every secondary action — the five layer pickers, "保存这一层"
     — into a solid bright block. Only `.ms-primary` fills.
     The background is declared as `transparent` first so that if the accent
     token is ever missing the button degrades to an outline rather than to the
     browser's white UA default. */
  '.ms-btn {',
  '  appearance: none; cursor: pointer; font-family: inherit;',
  '  font-size: 15px; font-weight: 500; line-height: 1.5;',
  '  padding: 14px 28px; border-radius: 999px;',
  '  border: 1px solid var(--gh-line);',
  '  background-color: transparent;',
  '  color: var(--gh-brown);',
  '  transition: background-color var(--gh-slow) var(--gh-ease),',
  '    border-color var(--gh-slow) var(--gh-ease),',
  '    color var(--gh-slow) var(--gh-ease),',
  '    transform var(--gh-slow) var(--gh-ease);',
  '  display: inline-flex; align-items: center; justify-content: center; gap: 8px;',
  '  min-width: 0;',
  '}',
  '.ms-btn:hover { background-color: var(--gh-wash); border-color: var(--gh-line-strong); }',
  /* The one filled variant. */
  '.ms-btn.ms-primary {',
  '  background-color: var(--gh-accent);',
  '  border-color: transparent;',
  '  color: var(--gh-on-accent);',
  '}',
  '.ms-btn.ms-primary:hover { background-color: var(--gh-accent-hover); }',
  '.ms-btn:hover {',
  '  transform: translateY(-2px);',
  '}',
  '.ms-btn:active { transform: translateY(0); }',
  '.ms-btn[disabled] {',
  '  opacity: .45; cursor: not-allowed; transform: none;',
  '}',
  '.ms-btn:focus-visible { outline: 2px solid var(--gh-link); outline-offset: 3px; }',
  '.ms-btn.ms-small { font-size: 13px; padding: 8px 18px; }',
  /* A quieter still variant, for inline actions inside a row. */
  '.ms-btn.ms-ghost {',
  '  background-color: transparent; border-color: transparent; color: var(--gh-ink-2);',
  '}',
  '.ms-btn.ms-ghost:hover {',
  '  background-color: var(--gh-wash); border-color: transparent; color: var(--gh-brown);',
  '  transform: none;',
  '}',
  '.ms-btn.ms-danger {',
  '  background-color: transparent; border-color: var(--gh-bad); color: var(--gh-bad);',
  '}',
  '.ms-btn.ms-danger:hover { background-color: var(--gh-bad); color: var(--gh-on-accent); }',
  '.ms-btn.ms-block { width: 100%; }',

  /* ── forms ─────────────────────────────────────────────────── */
  '.ms-field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 24px; min-width: 0; }',
  '.ms-field > label { font-size: 13px; font-weight: 500; line-height: 1.5; letter-spacing: .08em; color: var(--gh-ink-2); }',
  '.ms-field .ms-hint { font-size: 13px; color: var(--gh-ink-3); line-height: 1.6; }',
  '.ms-field .ms-error { font-size: 13px; color: var(--gh-bad); font-weight: 500; }',
  '.ms-input, .ms-select, .ms-textarea {',
  '  width: 100%; box-sizing: border-box; min-width: 0;',
  '  font-family: inherit; font-size: 15px; line-height: 1.75; color: var(--gh-brown);',
  '  padding: 14px 18px; border-radius: var(--gh-radius-input);',
  /* No background declaration unless a real token backs it: an invalid one is
     dropped wholesale and the field turns into a white UA box on dark. */
  '  background-color: transparent;',
  '  border: 1px solid var(--gh-line);',
  '  transition: border-color 300ms var(--gh-ease), background-color 300ms var(--gh-ease);',
  '}',
  '.ms-input:focus, .ms-select:focus, .ms-textarea:focus {',
  '  outline: none; border-color: var(--gh-link); background-color: var(--gh-wash);',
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
  '  font-size: 13px; font-weight: 500; line-height: 1.5;',
  '  padding: 4px 14px; border-radius: 999px; white-space: nowrap;',
  '  max-width: 100%; overflow: hidden; text-overflow: ellipsis;',
  '  background-color: var(--gh-wash); color: var(--gh-brown);',
  '  border: 1px solid var(--gh-line);',
  '}',
  '.ms-pill.ms-ok { background: color-mix(in srgb, var(--gh-ok) 16%, transparent); border-color: color-mix(in srgb, var(--gh-ok) 45%, transparent); }',
  '.ms-pill.ms-warn { background: color-mix(in srgb, var(--gh-warn) 16%, transparent); border-color: color-mix(in srgb, var(--gh-warn) 45%, transparent); }',
  '.ms-pill.ms-bad { background: color-mix(in srgb, var(--gh-bad) 16%, transparent); border-color: color-mix(in srgb, var(--gh-bad) 45%, transparent); }',
  '.ms-pill.ms-info { background: color-mix(in srgb, var(--gh-link) 16%, transparent); border-color: color-mix(in srgb, var(--gh-link) 45%, transparent); }',
  '.ms-dot { width: 9px; height: 9px; border-radius: 999px; flex: 0 0 auto; background: var(--gh-line); }',
  '.ms-dot.ms-ok { background: var(--gh-link); }',
  '.ms-dot.ms-warn { background: var(--gh-warn); }',
  '.ms-dot.ms-bad { background: var(--gh-bad); }',
  '.ms-dot.ms-info { background: var(--gh-link); }',

  /* ── table ─────────────────────────────────────────────────── */
  '.ms-tablewrap { overflow-x: auto; min-width: 0; }',
  '.ms-table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 15px; }',
  '.ms-table th, .ms-table td {',
  '  text-align: left; padding: 14px 16px; vertical-align: top;',
  '  border-bottom: 1px solid var(--gh-line-soft);',
  '}',
  '.ms-table th {',
  '  font-size: 13px; font-weight: 500; line-height: 1.5; letter-spacing: .08em;',
  '  text-transform: uppercase; color: var(--gh-ink-3); white-space: nowrap;',
  '}',
  '.ms-table tbody tr:last-child td { border-bottom: 0; }',
  '.ms-table tbody tr { transition: background 300ms var(--gh-ease); }',
  '.ms-table tbody tr:hover { background: var(--gh-brown-06); }',
  '.ms-table td.ms-cellmain { font-weight: 600; max-width: 360px; }',
  '.ms-cellnum { font-variant-numeric: tabular-nums; color: var(--gh-ink-2); }',
  '.ms-actions { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }',

  /* ── modal ─────────────────────────────────────────────────── */
  '.ms-mask {',
  '  position: fixed; inset: 0; z-index: 60; background: var(--dsw-alias-bg-mask-1);',
  '  backdrop-filter: blur(3px);',
  '  display: flex; align-items: center; justify-content: center; padding: 24px;',
  '}',
  '.ms-modal {',
  '  width: min(680px, 100%); max-height: 86vh; min-width: 0;',
  '  display: flex; flex-direction: column;',
  '  background: color-mix(in srgb, var(--gh-surface) 96%, var(--gh-surface-raised));',
  '  border: 1px solid var(--gh-line); border-radius: var(--gh-radius-card);',
  '  box-shadow: var(--gh-shadow-hover);',
  '  animation: ms-rise 620ms var(--gh-ease);',
  '}',
  '@keyframes ms-rise { from { transform: translateY(16px) scale(.98); opacity: 0 } }',
  '.ms-modal header {',
  '  padding: 24px 32px 16px; font-size: 24px; font-weight: 600; line-height: 1.35;',
  '}',
  '.ms-modal .ms-modal-body { padding: 8px 32px 24px; overflow: auto; min-width: 0; }',
  '.ms-modal footer {',
  '  padding: 16px 32px 24px; display: flex; gap: 12px; justify-content: flex-end; flex-wrap: wrap;',
  '}',

  /* ── toast ─────────────────────────────────────────────────── */
  '.ms-toast {',
  '  position: fixed; right: 24px; bottom: 24px; z-index: 80; max-width: 420px;',
  '  padding: 16px 24px; border-radius: 999px;',
  '  background: color-mix(in srgb, var(--gh-surface) 98%, transparent); color: var(--gh-brown);',
  '  border: 1px solid var(--gh-line);',
  '  box-shadow: var(--gh-shadow);',
  '  font-size: 15px; animation: ms-rise 620ms var(--gh-ease);',
  '}',
  '.ms-toast.ms-bad { color: var(--gh-bad); border-color: var(--gh-bad); }',

  /* ── tabs ──────────────────────────────────────────────────── */
  '.ms-tabs {',
  '  display: flex; gap: 8px; min-width: 0; flex-wrap: wrap;',
  '  padding: 6px; border-radius: 999px; background: color-mix(in srgb, var(--gh-surface-raised) 55%, transparent);',
  '}',
  '.ms-tabs button {',
  '  appearance: none; cursor: pointer; border: 0; background: transparent;',
  '  color: var(--gh-ink-2); font-family: inherit; font-size: 15px; font-weight: 500;',
  '  padding: 8px 20px; border-radius: 999px;',
  '  transition: background var(--gh-slow) var(--gh-ease), color var(--gh-slow) var(--gh-ease);',
  '}',
  '.ms-tabs button:hover, .ms-tabs .ms-tabs-item:hover { color: var(--gh-brown); }',
  '.ms-tabs button[aria-selected="true"], .ms-tabs .ms-tabs-item[aria-selected="true"] {',
  '  font-weight: 600; color: var(--gh-brown);',
  '  background: var(--gh-wash);',
  '  box-shadow: var(--gh-shadow);',
  '}',

  /* ── timeline ──────────────────────────────────────────────── */
  '.ms-timeline { display: flex; flex-direction: column; margin: 0; padding: 0; min-width: 0; }',
  '.ms-timeline li {',
  '  display: flex; gap: 16px; padding: 16px 0; list-style: none; min-width: 0;',
  '  border-bottom: 1px solid var(--gh-line-soft);',
  '}',
  '.ms-timeline li:last-child { border-bottom: 0; }',
  '.ms-timeline .ms-tlmark {',
  '  flex: 0 0 auto; width: 36px; height: 36px; border-radius: 999px;',
  '  display: flex; align-items: center; justify-content: center;',
  '  font-size: 15px; font-weight: 600; color: var(--gh-on-accent);',
  '  background: var(--gh-accent);',
  '  box-shadow: 0 4px 12px var(--gh-accent-25);',
  '}',
  '.ms-timeline .ms-tlmain { flex: 1 1 auto; min-width: 0; }',

  /* ── misc ──────────────────────────────────────────────────── */
  '.ms-divider { height: 0; border: 0; margin: 8px 0; border-top: 1px solid var(--gh-line-soft); }',
  '.ms-kbd {',
  '  font-size: 12px; opacity: .6; padding: 2px 8px; border-radius: 999px;',
  '  border: 1px solid var(--gh-line); background: color-mix(in srgb, var(--gh-surface-raised) 60%, transparent);',
  '}',
  '.ms-intro {',
  '  display: flex; align-items: center; gap: 24px; min-width: 0;',
  '  padding: 24px 32px; border-radius: var(--gh-radius-card);',
  '  background: color-mix(in srgb, var(--gh-surface-raised) 40%, transparent); border: 1px solid var(--gh-line-soft);',
  '  backdrop-filter: blur(6px);',
  '}',

  /* ── motion preference ─────────────────────────────────────── */
  '@media (prefers-reduced-motion: reduce) {',
  '  .ms-card, .ms-btn, .ms-modal, .ms-toast, .ms-nav button, .ms-bar > i, .ms-table tbody tr {',
  '    animation: none !important;',
  '    transition: none !important;',
  '  }',
  '  .ms-card:hover, .ms-btn:hover, .ms-btn:active, .ms-nav button:hover { transform: none !important; }',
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

/** A button. */
export function Button({ children, onClick, variant, small, disabled, type = 'button', block, title }) {
  const classes = ['ms-btn']
  if (variant) classes.push(`ms-${variant}`)
  if (small) classes.push('ms-small')
  if (block) classes.push('ms-block')
  return h('button', { type, className: classes.join(' '), onClick, disabled, title }, children)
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

/**
 * A card.
 *
 * `tilt` is accepted and ignored: it dates from a sketch-style palette where
 * neighbours leaned at slightly different angles. Cards now sit flat and move
 * only on hover, because a tilted card in a grid reads as a misalignment rather
 * than as hand placement. The prop is kept so pages need not change.
 */
export function Card({ title, actions, children, flush, className, style }) {
  const classes = ['ms-card']
  if (flush) classes.push('ms-flush')
  if (className) classes.push(className)
  const head = title || actions
    ? h('div', { className: 'ms-cardhead' }, title ?? null, h('span', { className: 'ms-spacer' }), actions ?? null)
    : null
  return h('section', { className: classes.join(' '), style }, head, children)
}

/** A big number with a label, for the top of a page. */
export function Stat({ label, value, foot, tone }) {
  return h('div', { className: `ms-stat${tone ? ` ms-${tone}` : ''}` },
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
 * it leads next. The workflow is six steps long and one page is visible at a
 * time, so without this the order has to be remembered.
 */
export function PageIntro({ purpose, next, extra }) {
  return h('div', { className: 'ms-intro' },
    h('div', { style: { flex: 1, minWidth: 0 } },
      h('div', { style: { fontSize: 15, lineHeight: 1.75 } }, purpose),
      extra ?? null,
    ),
    next ? h(Button, { variant: 'primary', onClick: next.onClick }, next.label) : null,
  )
}

/** An empty-state block. */
export function Empty({ children, icon }) {
  return h('div', { className: 'ms-empty' },
    icon ? h('div', { className: 'ms-emptyicon' }, icon) : null,
    children,
  )
}

/** A modal, rising slowly into place rather than snapping open. */
export function Dialog({ title, children, onClose, footer }) {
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
  h('div', { className: 'ms-modal', role: 'dialog', 'aria-modal': true },
    h('header', null, title),
    h('div', { className: 'ms-modal-body', ref: bodyRef }, children),
    footer ? h('footer', null, footer) : null,
  ),
  )
}

/** A toast shown for a moment. */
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
  return { show, node }
}

/** A stable id for a form field, so a label can point at it. */
export function useFieldId(prefix) {
  const id = useId()
  return `${prefix}-${id}`
}
