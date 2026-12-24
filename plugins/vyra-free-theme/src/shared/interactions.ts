/**
 * Theme interaction skins (v0.4.4).
 *
 * Four curated themes are not just different colours: each one gets its own
 * corner radius, elevation, hover/press feedback, focus ring, menu rhythm and
 * dialog treatment — for both DSH's own controls (buttons, menus, tabs,
 * inputs, dialogs) and the plugin's settings / header switcher UI.
 *
 * Rules are scoped to `body[data-vyra-pack="<id>"]` so switching theme stays a
 * single attribute flip, and `official.native` gets only local `--vyra-*`
 * fallbacks (never host tokens or control overrides) so DSH keeps its exact
 * original look.
 */
import { AUTO_THEME_ID, NATIVE_PACK_ID } from './packs.js'

const sel = (id: string): string => `body[data-vyra-pack="${id}"]`

/** Local `--vyra-*` helper vars for 官方原版 — intentionally no host token overrides. */
export function buildNativeCss(): string {
  const s = sel(NATIVE_PACK_ID)
  return `${s} {
  --vyra-morandi: 128, 132, 142;
  --vyra-accent: var(--dsw-alias-brand-primary, #4d6bfe);
  --vyra-motion-1: var(--dsw-alias-brand-primary, #4d6bfe);
  --vyra-motion-2: var(--dsw-alias-brand-primary, #4d6bfe);
  --vyra-motion-3: var(--dsw-alias-brand-primary, #4d6bfe);
  --vyra-shadow-sm: var(--dsw-shadow-sm, 0 2px 8px rgba(0, 0, 0, .12));
  --vyra-shadow: var(--dsw-shadow, 0 10px 30px rgba(0, 0, 0, .18));
  --vyra-shadow-lg: var(--dsw-shadow-lg, 0 24px 60px rgba(0, 0, 0, .22));
  --vyra-hairline: var(--dsw-alias-border-l2, rgba(128, 132, 142, .25));
  --vyra-hairline-strong: var(--dsw-alias-border-l3, rgba(128, 132, 142, .4));
  --vyra-glow: transparent;
  --vyra-code-bg: var(--dsw-alias-interactive-bg-hover, rgba(128, 132, 142, .12));
  --vyra-code-fg: inherit;
}
`
}

/** Shared plugin-UI defaults + per-theme variables + host control skins. */
export function buildInteractionCss(): string {
  return `${sel('official.ripple')}{--vyra-r-btn:10px;--vyra-r-card:16px;--vyra-r-tile:16px;--vyra-r-panel:18px;--vyra-r-dialog:20px;--vyra-hover-transform:translateY(-2px);--vyra-tile-hover-transform:translateY(-2px);--vyra-btn-hover-shadow:0 4px 12px color-mix(in oklch, var(--vyra-accent) 24%, transparent);--vyra-btn-hover-transform:translateY(-1px);--vyra-btn-active-transform:translateY(1px) scale(.98);--vyra-active-ring:0 0 0 2px var(--vyra-accent), 0 8px 22px color-mix(in oklch, var(--vyra-accent) 30%, transparent);--vyra-tab-bar:2px;--vyra-tab-glow:0 0 8px color-mix(in oklch, var(--vyra-accent) 45%, transparent);--vyra-panel-shadow:0 16px 40px color-mix(in oklch, var(--vyra-accent) 20%, rgba(0, 0, 0, .2));--vyra-panel-border:1px solid color-mix(in oklch, var(--vyra-accent) 24%, var(--dsw-alias-border-l2));--vyra-chip-radius:999px;--vyra-glyph-radius:8px}
${sel('official.lavender')}{--vyra-r-btn:14px;--vyra-r-card:20px;--vyra-r-tile:20px;--vyra-r-panel:22px;--vyra-r-dialog:24px;--vyra-hover-transform:translateY(-2px);--vyra-tile-hover-transform:translateY(-2px) scale(1.015);--vyra-btn-hover-shadow:0 6px 18px color-mix(in oklch, var(--vyra-accent) 22%, transparent);--vyra-btn-hover-transform:none;--vyra-btn-active-transform:scale(.97);--vyra-active-ring:0 0 0 2px var(--vyra-accent), 0 10px 28px color-mix(in oklch, var(--vyra-accent) 28%, transparent);--vyra-tab-bar:2px;--vyra-tab-glow:0 0 10px color-mix(in oklch, var(--vyra-accent) 55%, transparent);--vyra-panel-shadow:0 22px 54px color-mix(in oklch, var(--vyra-accent) 26%, rgba(0, 0, 0, .22));--vyra-panel-border:1px solid color-mix(in oklch, var(--vyra-accent) 26%, transparent);--vyra-chip-radius:999px;--vyra-glyph-radius:14px}
${sel('official.amber')}{--vyra-r-btn:8px;--vyra-r-card:14px;--vyra-r-tile:14px;--vyra-r-panel:14px;--vyra-r-dialog:16px;--vyra-hover-transform:translateY(-1px);--vyra-tile-hover-transform:translateY(-1px);--vyra-btn-hover-shadow:inset 0 0 0 1px color-mix(in oklch, var(--vyra-accent) 34%, transparent), 0 2px 0 color-mix(in oklch, var(--vyra-accent) 22%, transparent);--vyra-btn-hover-transform:none;--vyra-btn-active-transform:translateY(1px);--vyra-active-ring:0 0 0 2px var(--vyra-accent), 0 3px 0 color-mix(in oklch, var(--vyra-accent) 40%, transparent);--vyra-tab-bar:3px;--vyra-tab-glow:none;--vyra-panel-shadow:0 12px 30px rgba(60, 40, 20, .24);--vyra-panel-border:1px solid color-mix(in oklch, var(--vyra-accent) 34%, var(--dsw-alias-border-l2));--vyra-chip-radius:6px;--vyra-glyph-radius:5px}
${sel('official.cinnabar')}{--vyra-r-btn:6px;--vyra-r-card:10px;--vyra-r-tile:10px;--vyra-r-panel:12px;--vyra-r-dialog:12px;--vyra-hover-transform:none;--vyra-tile-hover-transform:translateY(-1px);--vyra-btn-hover-shadow:inset 0 0 0 1.5px var(--vyra-accent);--vyra-btn-hover-transform:translateY(-1px);--vyra-btn-active-transform:translateY(1px) scale(.97);--vyra-active-ring:0 0 0 2px var(--vyra-accent), 0 3px 0 color-mix(in oklch, var(--vyra-accent) 45%, transparent);--vyra-tab-bar:3px;--vyra-tab-glow:none;--vyra-panel-shadow:0 14px 30px rgba(0, 0, 0, .3);--vyra-panel-border:1px solid color-mix(in oklch, var(--vyra-accent) 46%, var(--dsw-alias-border-l2));--vyra-chip-radius:4px;--vyra-glyph-radius:4px}
${sel(AUTO_THEME_ID)}{--vyra-r-btn:12px;--vyra-r-card:16px;--vyra-r-tile:16px;--vyra-r-panel:16px;--vyra-r-dialog:18px;--vyra-hover-transform:translateY(-2px);--vyra-tile-hover-transform:translateY(-2px);--vyra-btn-hover-shadow:0 4px 14px color-mix(in oklch, var(--vyra-accent) 24%, transparent);--vyra-btn-hover-transform:translateY(-1px);--vyra-btn-active-transform:translateY(1px) scale(.985);--vyra-active-ring:0 0 0 2px var(--vyra-accent), 0 8px 22px color-mix(in oklch, var(--vyra-accent) 28%, transparent);--vyra-tab-bar:2px;--vyra-tab-glow:0 0 8px color-mix(in oklch, var(--vyra-accent) 40%, transparent);--vyra-panel-shadow:0 16px 40px color-mix(in oklch, var(--vyra-accent) 22%, rgba(0, 0, 0, .2));--vyra-panel-border:1px solid color-mix(in oklch, var(--vyra-accent) 28%, var(--dsw-alias-border-l2));--vyra-chip-radius:999px;--vyra-glyph-radius:10px}

/* ── plugin UI consumes the per-theme variables ─────────────────────────── */
.vyra-settings .vyra-btn,.vyra-switcher .vyra-switcher-btn,.vyra-settings .vyra-seg,.vyra-settings .vyra-select,.vyra-settings .vyra-chip-btn,.vyra-settings .vyra-tab,.vyra-switcher .vyra-switcher-cell,.vyra-switcher .vyra-switcher-mode-btn,.vyra-switcher .vyra-switcher-seg{border-radius:var(--vyra-r-btn,8px);transition:background-color .18s ease,color .18s ease,border-color .18s ease,box-shadow .18s ease,transform .14s ease}
.vyra-settings .vyra-btn{box-shadow:var(--vyra-btn-hover-shadow,none);transform:none}
.vyra-settings .vyra-btn:hover{transform:var(--vyra-btn-hover-transform,none);box-shadow:var(--vyra-btn-hover-shadow,none)}
.vyra-settings .vyra-btn:active{transform:var(--vyra-btn-active-transform,translateY(1px) scale(.98))}
.vyra-settings .vyra-card{border-radius:var(--vyra-r-card,12px);transition:border-color .18s ease,box-shadow .18s ease}
.vyra-settings .vyra-glyph{border-radius:var(--vyra-glyph-radius,8px)}
.vyra-settings .vyra-chip,.vyra-settings .vyra-pill,.vyra-settings .vyra-tab-badge{border-radius:var(--vyra-chip-radius,999px)}
.vyra-settings .vyra-pack-tile,.vyra-settings .vyra-wall-card,.vyra-settings .vyra-market-wall-face,.vyra-settings .vyra-mini-thumb,.vyra-settings .vyra-wp-now{border-radius:var(--vyra-r-tile,12px);transition:transform .18s ease,box-shadow .18s ease,border-color .18s ease}
.vyra-settings .vyra-pack-tile:hover,.vyra-settings .vyra-wall-card:hover{transform:var(--vyra-tile-hover-transform,translateY(-1px));box-shadow:0 8px 22px color-mix(in oklch, var(--vyra-accent) 18%, rgba(0, 0, 0, .18))}
.vyra-settings .vyra-pack-tile.is-active,.vyra-settings .vyra-wall-card.is-active,.vyra-settings .vyra-pack.is-active{box-shadow:var(--vyra-active-ring,0 0 0 2px var(--vyra-accent))}
.vyra-settings .vyra-pack-tile-glyph{border-radius:var(--vyra-glyph-radius,8px)}
.vyra-settings .vyra-tab{border-radius:var(--vyra-r-btn,8px) var(--vyra-r-btn,8px) 0 0}
.vyra-settings .vyra-tab.is-on::after{height:var(--vyra-tab-bar,2px);background:var(--vyra-accent);box-shadow:var(--vyra-tab-glow,none)}
.vyra-settings .vyra-tab:hover{color:var(--vyra-accent)}
.vyra-settings .vyra-chip-btn{border-color:var(--vyra-hairline-strong,var(--dsw-alias-border-l2))}
.vyra-settings .vyra-chip-btn.is-on{box-shadow:0 2px 8px color-mix(in oklch, var(--vyra-accent) 30%, transparent)}
.vyra-switcher .vyra-switcher-panel,.vyra-switcher-panel{border-radius:var(--vyra-r-panel,12px);border:var(--vyra-panel-border,1px solid var(--dsw-alias-border-l2));box-shadow:var(--vyra-panel-shadow,none)}
.vyra-switcher .vyra-switcher-cell.is-active{border-color:var(--vyra-accent);box-shadow:inset 0 0 0 1px var(--vyra-accent)}
.vyra-switcher .vyra-switcher-cell:hover,.vyra-switcher .vyra-switcher-mode-btn:hover{background:color-mix(in oklch, var(--vyra-accent) 14%, transparent);color:var(--dsw-alias-label-primary)}
.vyra-switcher .vyra-switcher-mode-btn.is-active{color:var(--vyra-accent)}
.vyra-switcher .vyra-switcher-dot{border-radius:var(--vyra-glyph-radius,6px)}
.vyra-switcher .vyra-switcher-swatch{border-radius:var(--vyra-glyph-radius,7px)}

/* ── 天青 · 清透流动：轻抬、青色光晕、左缘指示条 ─────────────────────────── */
${sel('official.ripple')} button:not([disabled]){border-radius:10px;transition:background-color .18s ease,color .18s ease,box-shadow .18s ease,transform .12s ease}
${sel('official.ripple')} button:not([disabled]):hover{box-shadow:inset 0 0 0 1px color-mix(in oklch, var(--vyra-accent) 32%, transparent), 0 4px 12px color-mix(in oklch, var(--vyra-accent) 14%, transparent)}
${sel('official.ripple')} button:not([disabled]):active{transform:translateY(1px) scale(.985)}
${sel('official.ripple')} [role="menuitem"],${sel('official.ripple')} [role="option"]{border-radius:10px !important;transition:background-color .15s ease,box-shadow .15s ease}
${sel('official.ripple')} [role="menuitem"]:hover,${sel('official.ripple')} [role="menuitem"]:focus-visible,${sel('official.ripple')} [role="option"]:hover,${sel('official.ripple')} [role="option"][aria-selected="true"]{background:color-mix(in oklch, var(--vyra-accent) 12%, transparent) !important;box-shadow:inset 3px 0 0 var(--vyra-accent)}
${sel('official.ripple')} [role="dialog"]{border-radius:20px !important;box-shadow:0 24px 64px color-mix(in oklch, var(--vyra-accent) 20%, rgba(0, 0, 0, .26)) !important}
${sel('official.ripple')} textarea,${sel('official.ripple')} input[type="text"],${sel('official.ripple')} [contenteditable="true"]{caret-color:var(--vyra-accent);border-radius:12px}
${sel('official.ripple')} :focus-visible{outline:2px solid color-mix(in oklch, var(--vyra-accent) 72%, transparent) !important;outline-offset:2px;border-radius:8px}
${sel('official.ripple')} ::selection{background:color-mix(in oklch, var(--vyra-accent) 30%, transparent)}

/* ── 青莲 · 月雾柔光：大圆角、无硬边、柔和上浮 ───────────────────────────── */
${sel('official.lavender')} button:not([disabled]){border-radius:14px;transition:background-color .2s ease,color .2s ease,box-shadow .2s ease,transform .16s ease}
${sel('official.lavender')} button:not([disabled]):hover{box-shadow:0 6px 18px color-mix(in oklch, var(--vyra-accent) 22%, transparent)}
${sel('official.lavender')} button:not([disabled]):active{transform:scale(.97)}
${sel('official.lavender')} [role="menuitem"],${sel('official.lavender')} [role="option"]{border-radius:12px !important;transition:background-color .18s ease,box-shadow .18s ease,transform .16s ease}
${sel('official.lavender')} [role="menuitem"]:hover,${sel('official.lavender')} [role="menuitem"]:focus-visible,${sel('official.lavender')} [role="option"]:hover,${sel('official.lavender')} [role="option"][aria-selected="true"]{background:color-mix(in oklch, var(--vyra-accent) 11%, transparent) !important;box-shadow:0 4px 14px color-mix(in oklch, var(--vyra-accent) 22%, transparent)}
${sel('official.lavender')} [role="dialog"]{border-radius:24px !important;box-shadow:0 28px 72px color-mix(in oklch, var(--vyra-accent) 24%, rgba(0, 0, 0, .28)) !important}
${sel('official.lavender')} textarea,${sel('official.lavender')} input[type="text"],${sel('official.lavender')} [contenteditable="true"]{caret-color:var(--vyra-accent);border-radius:16px}
${sel('official.lavender')} :focus-visible{outline:2px solid color-mix(in oklch, var(--vyra-accent) 60%, transparent) !important;outline-offset:3px;border-radius:10px;box-shadow:0 0 0 5px color-mix(in oklch, var(--vyra-accent) 16%, transparent)}
${sel('official.lavender')} ::selection{background:color-mix(in oklch, var(--vyra-accent) 28%, transparent)}

/* ── 琥珀 · 温润纸感：小圆角、下划线、暖色描边 ───────────────────────────── */
${sel('official.amber')} button:not([disabled]){border-radius:8px;transition:background-color .18s ease,color .18s ease,box-shadow .18s ease,transform .12s ease}
${sel('official.amber')} button:not([disabled]):hover{box-shadow:inset 0 0 0 1px color-mix(in oklch, var(--vyra-accent) 34%, transparent), 0 2px 0 color-mix(in oklch, var(--vyra-accent) 22%, transparent)}
${sel('official.amber')} button:not([disabled]):active{transform:translateY(1px)}
${sel('official.amber')} [role="menuitem"],${sel('official.amber')} [role="option"]{border-radius:8px !important;transition:background-color .15s ease,box-shadow .15s ease}
${sel('official.amber')} [role="menuitem"]:hover,${sel('official.amber')} [role="menuitem"]:focus-visible,${sel('official.amber')} [role="option"]:hover,${sel('official.amber')} [role="option"][aria-selected="true"]{background:linear-gradient(90deg, color-mix(in oklch, var(--vyra-accent) 16%, transparent), transparent) !important;box-shadow:inset 2px 0 0 var(--vyra-accent)}
${sel('official.amber')} [role="tab"]{position:relative}
${sel('official.amber')} [role="tab"][aria-selected="true"]{box-shadow:inset 0 -2px 0 var(--vyra-accent)}
${sel('official.amber')} [role="dialog"]{border-radius:16px !important;box-shadow:0 0 0 1px color-mix(in oklch, var(--vyra-accent) 28%, transparent), 0 22px 52px rgba(60, 40, 20, .28) !important}
${sel('official.amber')} textarea,${sel('official.amber')} input[type="text"],${sel('official.amber')} [contenteditable="true"]{caret-color:var(--vyra-accent);border-radius:8px}
${sel('official.amber')} :focus-visible{outline:2px solid color-mix(in oklch, var(--vyra-accent) 78%, transparent) !important;outline-offset:1px;border-radius:6px}
${sel('official.amber')} ::selection{background:color-mix(in oklch, var(--vyra-accent) 32%, transparent)}

/* ── 朱砂 · 朱印利落：硬朗直角、粗强调条、按压回弹 ───────────────────────── */
${sel('official.cinnabar')} button:not([disabled]){border-radius:6px;transition:background-color .15s ease,color .15s ease,box-shadow .15s ease,transform .1s ease}
${sel('official.cinnabar')} button:not([disabled]):hover{box-shadow:inset 0 0 0 1.5px var(--vyra-accent)}
${sel('official.cinnabar')} button:not([disabled]):active{transform:translateY(1px) scale(.97)}
${sel('official.cinnabar')} [role="menuitem"],${sel('official.cinnabar')} [role="option"]{border-radius:6px !important;transition:background-color .12s ease,box-shadow .12s ease}
${sel('official.cinnabar')} [role="menuitem"]:hover,${sel('official.cinnabar')} [role="menuitem"]:focus-visible,${sel('official.cinnabar')} [role="option"]:hover,${sel('official.cinnabar')} [role="option"][aria-selected="true"]{background:color-mix(in oklch, var(--vyra-accent) 14%, transparent) !important;box-shadow:inset 3px 0 0 var(--vyra-accent)}
${sel('official.cinnabar')} [role="dialog"]{border-radius:12px !important;box-shadow:inset 0 3px 0 var(--vyra-accent), 0 20px 46px rgba(0, 0, 0, .34) !important}
${sel('official.cinnabar')} textarea,${sel('official.cinnabar')} input[type="text"],${sel('official.cinnabar')} [contenteditable="true"]{caret-color:var(--vyra-accent);border-radius:6px}
${sel('official.cinnabar')} :focus-visible{outline:2px solid var(--vyra-accent) !important;outline-offset:1px;border-radius:4px}
${sel('official.cinnabar')} ::selection{background:color-mix(in oklch, var(--vyra-accent) 28%, transparent)}

/* ── 跟随壁纸 · 随色流动：中性轻量交互，颜色完全交给壁纸 ─────────────────── */
${sel(AUTO_THEME_ID)} button:not([disabled]){border-radius:12px;transition:background-color .18s ease,box-shadow .18s ease,transform .12s ease}
${sel(AUTO_THEME_ID)} button:not([disabled]):hover{box-shadow:inset 0 0 0 1px color-mix(in oklch, var(--vyra-accent) 34%, transparent), 0 4px 14px color-mix(in oklch, var(--vyra-accent) 16%, transparent)}
${sel(AUTO_THEME_ID)} button:not([disabled]):active{transform:translateY(1px) scale(.985)}
${sel(AUTO_THEME_ID)} [role="menuitem"],${sel(AUTO_THEME_ID)} [role="option"]{border-radius:10px !important;transition:background-color .15s ease,box-shadow .15s ease}
${sel(AUTO_THEME_ID)} [role="menuitem"]:hover,${sel(AUTO_THEME_ID)} [role="menuitem"]:focus-visible,${sel(AUTO_THEME_ID)} [role="option"]:hover,${sel(AUTO_THEME_ID)} [role="option"][aria-selected="true"]{background:color-mix(in oklch, var(--vyra-accent) 12%, transparent) !important;box-shadow:inset 3px 0 0 var(--vyra-accent)}
${sel(AUTO_THEME_ID)} [role="dialog"]{border-radius:18px !important;box-shadow:0 24px 60px color-mix(in oklch, var(--vyra-accent) 20%, rgba(0, 0, 0, .26)) !important}
${sel(AUTO_THEME_ID)} textarea,${sel(AUTO_THEME_ID)} input[type="text"],${sel(AUTO_THEME_ID)} [contenteditable="true"]{caret-color:var(--vyra-accent);border-radius:12px}
${sel(AUTO_THEME_ID)} :focus-visible{outline:2px solid color-mix(in oklch, var(--vyra-accent) 70%, transparent) !important;outline-offset:2px;border-radius:8px}
${sel(AUTO_THEME_ID)} ::selection{background:color-mix(in oklch, var(--vyra-accent) 30%, transparent)}
`
}