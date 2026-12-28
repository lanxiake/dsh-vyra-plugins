/** Stylesheet for the settings panel and the header switcher (all classes prefixed `vyra-`). */

export const UI_CSS = `
.vyra-settings{display:flex;flex-direction:column;gap:16px;padding:2px 0 24px;color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.5}
.vyra-head{display:flex;align-items:center;justify-content:space-between;gap:12px}
.vyra-title{font-size:15px;font-weight:600;margin:0}
.vyra-sub{color:var(--dsw-alias-label-tertiary);font-size:12px}
.vyra-pill{font-size:11px;padding:1px 8px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);white-space:nowrap}
.vyra-card{border:1px solid var(--dsw-alias-border-l1);border-radius:12px;padding:14px;background:var(--dsw-alias-bg-layer-1)}
.vyra-h{font-size:12px;font-weight:600;letter-spacing:.04em;color:var(--dsw-alias-label-secondary);margin:0 0 8px}
.vyra-current{display:flex;gap:14px;align-items:center}
.vyra-glyph{width:46px;height:46px;border-radius:12px;display:flex;align-items:center;justify-content:center;font-size:21px;font-weight:600;flex:none;border:1px solid var(--dsw-alias-border-l2)}
.vyra-poem{font-size:12px;color:var(--dsw-alias-label-secondary)}
.vyra-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}
.vyra-pack{display:flex;gap:9px;align-items:center;text-align:left;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:8px 10px;background:var(--dsw-alias-bg-layer-1);cursor:pointer;color:inherit;font:inherit;transition:border-color .15s}
.vyra-pack:hover{border-color:var(--dsw-alias-border-l3)}
.vyra-pack.is-active{border-color:var(--dsw-alias-brand-primary);box-shadow:inset 0 0 0 1px var(--dsw-alias-brand-primary)}
.vyra-swatch{width:32px;height:32px;border-radius:8px;flex:none;position:relative;overflow:hidden;border:1px solid var(--dsw-alias-border-l2)}
.vyra-swatch i{position:absolute;inset:0}
.vyra-swatch i:last-child{clip-path:polygon(0 0,100% 0,0 100%)}
.vyra-pack-name{font-weight:600;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.vyra-pack-meta{font-size:11px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.vyra-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:8px 0 0}
.vyra-row:first-of-type{margin-top:0}
.vyra-lab{min-width:66px;color:var(--dsw-alias-label-secondary);font-size:12px}
.vyra-btn{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-button-tool-bar-fill);color:inherit;border-radius:8px;padding:3px 11px;font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}
.vyra-btn:hover{background:var(--dsw-alias-button-tool-bar-hover)}
.vyra-btn.is-on{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-button-primary-dimmed);border-color:transparent}
.vyra-btn:disabled{opacity:.45;cursor:default}
.vyra-seg{display:inline-flex;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;overflow:hidden}
.vyra-seg button{border:0;background:transparent;padding:3px 10px;color:inherit;cursor:pointer;font:inherit;font-size:12px}
.vyra-seg button.is-on{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-button-primary-dimmed)}
.vyra-select,.vyra-input{border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-base);color:inherit;padding:2px 8px;font:inherit;font-size:12px}
.vyra-note{font-size:12px;color:var(--dsw-alias-label-tertiary)}
.vyra-err{color:var(--dsw-alias-state-error-primary)}
.vyra-ok{color:var(--dsw-alias-state-success-primary)}
.vyra-chips{display:inline-flex;gap:4px;flex-wrap:wrap}
.vyra-chip{font-size:10px;padding:0 6px;border-radius:999px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);white-space:nowrap}
.vyra-market-row{display:flex;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--dsw-alias-border-l1)}
.vyra-market-row:first-child{border-top:0}
.vyra-grow{flex:1;min-width:0}
.vyra-history{margin:6px 0 0;padding:0;list-style:none;font-size:11px;color:var(--dsw-alias-label-tertiary)}
.vyra-history li{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.vyra-tabs{display:flex;gap:4px;border-bottom:1px solid var(--dsw-alias-border-l1);padding-bottom:0}
.vyra-tab{position:relative;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;padding:6px 12px 8px;cursor:pointer;border-radius:8px 8px 0 0;display:inline-flex;align-items:center;gap:5px}
.vyra-tab:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}
.vyra-tab.is-on{color:var(--dsw-alias-label-primary);font-weight:600}
.vyra-tab.is-on::after{content:"";position:absolute;left:10px;right:10px;bottom:-1px;height:2px;border-radius:2px;background:var(--dsw-alias-brand-primary)}
.vyra-tab-badge{font-size:10px;font-weight:500;padding:0 6px;border-radius:999px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
.vyra-grid-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(176px,1fr));gap:10px}
.vyra-mode-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.vyra-mode-tile{height:104px}
.vyra-pack-tile{position:relative;display:block;height:116px;border-radius:12px;overflow:hidden;border:1px solid var(--dsw-alias-border-l2);background-color:var(--dsw-alias-bg-layer-2);padding:0;cursor:pointer;text-align:left;font:inherit;color:#fff;transition:transform .15s ease, box-shadow .15s ease, border-color .15s ease}
.vyra-pack-tile:hover{transform:translateY(-1px);border-color:var(--dsw-alias-border-l3);box-shadow:0 6px 18px rgba(0,0,0,.18)}
.vyra-pack-tile.is-active{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 2px var(--dsw-alias-brand-primary),0 6px 18px rgba(0,0,0,.18)}
.vyra-pack-tile-shade{position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.02) 0%,rgba(0,0,0,.16) 42%,rgba(0,0,0,.68) 100%)}
.vyra-pack-tile-body{position:absolute;left:10px;right:10px;bottom:8px;display:flex;flex-direction:column;gap:1px;text-shadow:0 1px 3px rgba(0,0,0,.55)}
.vyra-pack-tile-head{display:flex;align-items:center;gap:6px}
.vyra-pack-tile-glyph{font-size:15px;font-weight:700;background:rgba(0,0,0,.32);border-radius:7px;padding:1px 6px}
.vyra-pack-tile-poem{font-size:11px;opacity:.94;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.vyra-pack-tile-meta{font-size:10px;opacity:.82;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.vyra-mini-thumb{width:76px;height:48px;border-radius:9px;flex:none;background-size:cover;background-position:center;border:1px solid var(--dsw-alias-border-l2)}
.vyra-wp-now{width:76px;height:48px;border-radius:9px;flex:none;background-size:cover;background-position:center;background-color:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l2)}
.vyra-range{width:168px;accent-color:var(--dsw-alias-brand-primary);cursor:pointer}
.vyra-upload-btn{display:inline-flex;align-items:center;cursor:pointer}
.vyra-filter-row{display:flex;gap:6px;flex-wrap:wrap}
.vyra-chip-btn{border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);border-radius:999px;padding:3px 12px;font:inherit;font-size:12px;cursor:pointer}
.vyra-chip-btn:hover{border-color:var(--dsw-alias-border-l3);color:var(--dsw-alias-label-primary)}
.vyra-chip-btn.is-on{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-button-primary-dimmed);border-color:transparent}
.vyra-wall-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(156px,1fr));gap:10px}
.vyra-mood-chips{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}
.vyra-mood-chips .vyra-chip-btn{font-size:11px;padding:1px 7px}
.vyra-boot-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(136px,1fr));gap:8px}
.vyra-boot-card{display:block;width:100%;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;overflow:hidden;padding:0;background:var(--dsw-alias-bg-layer-2);cursor:pointer;font:inherit;color:#fff;text-align:left;transition:transform .15s ease, box-shadow .15s ease, border-color .15s ease}
.vyra-boot-card:hover{transform:translateY(-1px);box-shadow:0 6px 18px rgba(0,0,0,.16)}
.vyra-boot-card.is-active{border-color:var(--vyra-accent,var(--dsw-alias-brand-primary))}
.vyra-boot-face{position:relative;display:flex;align-items:center;justify-content:center;aspect-ratio:16/10;background-size:cover;background-position:center;background-color:var(--dsw-alias-bg-layer-2)}
.vyra-wall-card{display:block;width:100%;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;overflow:hidden;padding:0;background:var(--dsw-alias-bg-layer-2);cursor:pointer;font:inherit;color:#fff;text-align:left;transition:transform .15s ease, box-shadow .15s ease, border-color .15s ease}
.vyra-wall-card:hover{transform:translateY(-1px);border-color:var(--dsw-alias-border-l3);box-shadow:0 6px 18px rgba(0,0,0,.18)}
.vyra-wall-card.is-active{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 2px var(--dsw-alias-brand-primary)}
.vyra-wall-face{position:relative;display:flex;align-items:center;justify-content:center;aspect-ratio:16/10;background-size:cover;background-position:center;background-color:var(--dsw-alias-bg-layer-2)}
.vyra-wall-badge{position:absolute;top:6px;left:6px;font-size:10px;line-height:1.6;padding:0 7px;border-radius:999px;background:rgba(0,0,0,.5);color:#fff;backdrop-filter:blur(4px)}
.vyra-wall-check{position:absolute;top:6px;right:6px;width:20px;height:20px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;background:var(--dsw-alias-brand-primary);color:#fff;box-shadow:0 2px 6px rgba(0,0,0,.3)}
.vyra-wall-play{width:34px;height:34px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.45);color:#fff;font-size:13px;border:1px solid rgba(255,255,255,.5)}
.vyra-wall-caption{position:absolute;left:0;right:0;bottom:0;padding:18px 9px 6px;display:flex;flex-direction:column;background:linear-gradient(180deg,transparent,rgba(0,0,0,.66));text-shadow:0 1px 3px rgba(0,0,0,.5)}
.vyra-wall-caption b{font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.vyra-wall-caption span{font-size:10px;opacity:.9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.vyra-user-card{display:flex;flex-direction:column;gap:4px}
.vyra-wall-del{width:100%}
.vyra-market-wall-list{display:flex;flex-direction:column}
.vyra-market-wall{display:flex;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--dsw-alias-border-l1)}
.vyra-market-wall:first-child{border-top:0}
.vyra-market-wall.is-active{background:linear-gradient(90deg,var(--dsw-alias-interactive-bg-hover),transparent);border-radius:10px}
.vyra-market-wall-face{position:relative;width:116px;height:72px;border-radius:10px;flex:none;background-size:cover;background-position:center;background-color:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);overflow:hidden}
.vyra-wall-actions{display:flex;gap:6px;flex:none}
.vyra-empty{border:1px dashed var(--dsw-alias-border-l2);border-radius:12px;padding:18px 16px;text-align:center;font-size:12px;color:var(--dsw-alias-label-tertiary);line-height:1.7}
.vyra-care-card{border-style:dashed}
.vyra-switcher{position:relative;display:inline-flex;align-items:center}
.vyra-switcher-btn{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 8px;border-radius:8px;border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;font:inherit;font-size:12px}
.vyra-switcher-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.vyra-switcher-dot{width:16px;height:16px;border-radius:5px;border:1px solid var(--dsw-alias-border-l2);display:inline-flex;align-items:center;justify-content:center;font-size:10px;font-weight:600;line-height:1}
.vyra-switcher-panel{position:absolute;top:calc(100% + 6px);right:0;z-index:90;width:300px;max-height:min(82vh,580px);overflow-y:auto;padding:10px;border-radius:12px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l2);box-shadow:var(--vyra-shadow,0 10px 30px rgba(0,0,0,.22))}
.vyra-switcher-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:6px}
.vyra-switcher-modes{display:flex;align-items:center;gap:8px;margin-top:8px;padding:7px 2px 0;font-size:11px;color:var(--dsw-alias-label-secondary)}
.vyra-switcher-cell{display:flex;flex-direction:column;align-items:center;gap:3px;padding:6px 0 5px;border-radius:9px;border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;font:inherit;font-size:10px}
.vyra-switcher-cell:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.vyra-switcher-cell.is-active{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary)}
.vyra-switcher-swatch{width:24px;height:24px;border-radius:7px;border:1px solid var(--dsw-alias-border-l2)}
.vyra-switcher-opacity{display:flex;align-items:center;gap:6px;margin-top:8px;padding:7px 2px 0;font-size:11px;color:var(--dsw-alias-label-secondary);cursor:pointer}
.vyra-switcher-opacity span{flex:none;white-space:nowrap}
.vyra-switcher-opacity input{flex:1;min-width:0;accent-color:var(--dsw-alias-brand-primary);cursor:pointer}
.vyra-switcher-opacity input:disabled{opacity:.4;cursor:default}
.vyra-switcher-opacity b{flex:none;width:34px;text-align:right;font-weight:600;color:var(--dsw-alias-label-primary)}
.vyra-switcher-mode{display:flex;align-items:center;gap:8px;margin-top:8px;padding:7px 2px 0;font-size:11px;color:var(--dsw-alias-label-secondary)}
.vyra-switcher-mode-lab{flex:none;white-space:nowrap}
.vyra-switcher-seg{flex:1;display:flex;gap:2px;padding:2px;border-radius:8px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2)}
.vyra-switcher-mode-btn{flex:1;padding:4px 2px;border-radius:6px;border:0;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;font:inherit;font-size:11px;line-height:16px;white-space:nowrap}
.vyra-switcher-mode-btn:hover{color:var(--dsw-alias-label-primary)}
.vyra-switcher-mode-btn.is-active{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-weight:600;box-shadow:0 0 0 1px var(--dsw-alias-border-l2)}
.vyra-switcher-foot{margin-top:8px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l1);font-size:11px;color:var(--dsw-alias-label-tertiary);display:flex;justify-content:space-between;gap:8px;align-items:center}
.vyra-switcher-wps{margin-top:8px;padding-top:7px;border-top:1px solid var(--dsw-alias-border-l1)}
.vyra-switcher-wps-head{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--dsw-alias-label-secondary);margin-bottom:5px}
.vyra-switcher-wps-head .vyra-switcher-mode-lab{font-weight:600;color:var(--dsw-alias-label-primary)}
.vyra-switcher-wps-count{color:var(--dsw-alias-label-tertiary);font-size:10px}
.vyra-switcher-link{margin-left:auto;border:0;background:transparent;color:var(--dsw-alias-brand-primary);font:inherit;font-size:11px;cursor:pointer;padding:0 2px;white-space:nowrap}
.vyra-switcher-link:hover{text-decoration:underline}
.vyra-switcher-wps-strip{display:flex;gap:6px;overflow-x:auto;padding:2px 1px 5px;scrollbar-width:thin}
.vyra-switcher-wp{flex:none;width:64px;display:flex;flex-direction:column;align-items:center;gap:3px;border:1px solid transparent;border-radius:8px;padding:3px 2px 2px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;font:inherit;font-size:10px;line-height:13px}
.vyra-switcher-wp:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.vyra-switcher-wp.is-active{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}
.vyra-switcher-wp-thumb{position:relative;display:block;width:56px;height:35px;border-radius:6px;background-size:cover;background-position:center;background-color:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);overflow:hidden}
.vyra-switcher-wp-play{position:absolute;right:2px;bottom:2px;font-style:normal;font-size:8px;line-height:1.25;padding:0 3px;border-radius:4px;background:rgba(0,0,0,.58);color:#fff}
.vyra-switcher-wp-name{max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:center}
.vyra-care-toast{position:fixed;top:14px;left:50%;transform:translate(-50%,-18px);z-index:2147483000;display:flex;align-items:flex-start;gap:10px;width:max-content;max-width:min(430px,calc(100vw - 32px));padding:12px 14px;border-radius:14px;background:var(--dsw-alias-bg-layer-2,#fff);color:var(--dsw-alias-label-primary,#1f2328);border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));box-shadow:0 14px 38px rgba(0,0,0,.24);font-size:13px;line-height:1.55;opacity:0;pointer-events:none;transition:opacity .25s ease, transform .25s ease}
.vyra-care-toast.is-on{opacity:1;transform:translate(-50%,0);pointer-events:auto}
.vyra-care-toast-ico{flex:none;width:30px;height:30px;border-radius:9px;display:flex;align-items:center;justify-content:center;font-size:16px;background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14))}
.vyra-care-toast-body{min-width:0;flex:1}
.vyra-care-toast-title{font-size:11px;font-weight:600;letter-spacing:.03em;color:var(--dsw-alias-label-secondary,#666);margin-bottom:2px}
.vyra-care-toast-msg{font-size:13px;color:var(--dsw-alias-label-primary,#1f2328)}
.vyra-care-toast-meta{margin-top:4px;font-size:11px;color:var(--dsw-alias-label-tertiary,#888)}
.vyra-care-toast-close{flex:none;border:0;background:transparent;color:var(--dsw-alias-label-tertiary,#888);font-size:16px;line-height:18px;width:20px;height:20px;padding:0;border-radius:6px;cursor:pointer}
.vyra-care-toast-close:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14));color:var(--dsw-alias-label-primary,#1f2328)}
`