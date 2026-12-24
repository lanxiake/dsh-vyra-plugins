"use strict";(()=>{var E="dsh-vyra-free-theme",Ke="0.4.1",M="/api/vyra-theme",x={state:`${M}/state`,apply:`${M}/apply`,tick:`${M}/tick`,install:`${M}/install`,uninstall:`${M}/uninstall`,market:`${M}/market`,asset:`${M}/asset`,upload:`${M}/upload`,wpInstall:`${M}/wp-install`,wpRemove:`${M}/wp-remove`};var p=(e,t)=>e;var Be=`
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
.vyra-switcher-panel{position:absolute;top:calc(100% + 6px);right:0;z-index:90;width:264px;padding:10px;border-radius:12px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l2);box-shadow:var(--vyra-shadow,0 10px 30px rgba(0,0,0,.22))}
.vyra-switcher-grid{display:grid;grid-template-columns:repeat(5,1fr);gap:6px}
.vyra-switcher-cell{display:flex;flex-direction:column;align-items:center;gap:3px;padding:6px 0 5px;border-radius:9px;border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;font:inherit;font-size:10px}
.vyra-switcher-cell:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.vyra-switcher-cell.is-active{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary)}
.vyra-switcher-swatch{width:24px;height:24px;border-radius:7px;border:1px solid var(--dsw-alias-border-l2)}
.vyra-switcher-foot{margin-top:8px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l1);font-size:11px;color:var(--dsw-alias-label-tertiary);display:flex;justify-content:space-between;gap:8px;align-items:center}
`;async function P(e,t){try{return await(await fetch(e,{method:t?.method??"GET",headers:t?.body!==void 0?{"content-type":"application/json"}:void 0,body:t?.body!==void 0?JSON.stringify(t.body):void 0,cache:"no-store"})).json().catch(()=>null)}catch{return null}}var y={getState:()=>P(x.state),patchState:e=>P(x.state,{method:"POST",body:e}),apply:(e,t={})=>P(x.apply,{method:"POST",body:{spec:e,...t}}),tick:e=>P(x.tick,{method:"POST",body:e}),install:e=>P(x.install,{method:"POST",body:{id:e}}),uninstall:e=>P(x.uninstall,{method:"POST",body:{id:e}}),market:(e=!1)=>P(e?`${x.market}?refresh=1`:x.market),wpInstall:(e,t=!0)=>P(x.wpInstall,{method:"POST",body:{id:e,apply:t}}),wpRemove:e=>P(x.wpRemove,{method:"POST",body:{id:e}}),upload:async(e,t,a=!0)=>{try{return await(await fetch(`${x.upload}?name=${encodeURIComponent(e)}&apply=${a?"1":"0"}`,{method:"POST",headers:{"content-type":"application/octet-stream"},body:t,cache:"no-store"})).json().catch(()=>null)}catch{return null}},assetUrl:(e,t,a)=>`${x.asset}?id=${encodeURIComponent(e)}&version=${encodeURIComponent(t)}&file=${encodeURIComponent(a)}`};var Kt="vyra-theme-wallpaper",Bt=600,b=null,G=null,q=null,S=null,B="a",se="",K=null;function Gt(){return document.querySelector("[data-shell-overlay]")??document.body}function qt(){if(b&&b.isConnected)return;let e=document.createElement("div");e.id=Kt,e.className="vyra-wallpaper",e.setAttribute("aria-hidden","true");let t=document.createElement("div");t.className="vyra-wp-buf";let a=document.createElement("div");a.className="vyra-wp-buf";let n=document.createElement("div");n.className="vyra-wp-scrim",e.append(t,a,n);let i=Gt();i===document.body?document.body.insertBefore(e,document.body.firstChild):i.insertBefore(e,i.firstChild),b=e,G=t,q=a,B="a"}function Me(){if(S){try{S.pause()}catch{}S.removeAttribute("src"),S.load?.(),S.remove()}S=null}function Yt(){se="",b&&b.classList.remove("is-on"),Me()}function Jt(e){let t=Number(e);return Number.isFinite(t)?Math.max(0,Math.min(100,t))/100:0}function oe(e,t,a=!1){if(typeof document>"u")return;if(!e||!t.wallpaperEnabled){Yt();return}if(qt(),!b||!G||!q)return;b.style.setProperty("--vyra-wp-opacity",String(Jt(t.wallpaperOpacity))),b.classList.toggle("is-scrubbing",a);let n=`${e.id}@${e.version}:${e.kind}:${e.file}`;if(n===se&&b.classList.contains("is-on"))return;let i=B==="a"?q:G,s=B==="a"?G:q;i.replaceChildren(),i.style.backgroundImage="",i.style.backgroundColor="",Me();let l=y.assetUrl(e.id,e.version,e.file);if(e.preview&&(i.style.backgroundColor=e.preview.bottom,i.style.backgroundImage=`linear-gradient(180deg, ${e.preview.top}, ${e.preview.bottom})`),e.kind==="video"){let c=document.createElement("video");c.className="vyra-wp-video",c.muted=!0,c.loop=!0,c.playsInline=!0,c.preload="auto",c.setAttribute("muted",""),c.setAttribute("playsinline",""),c.src=l,i.style.backgroundImage="",i.style.backgroundColor="",i.appendChild(c),S=c,!(typeof matchMedia=="function"&&matchMedia("(prefers-reduced-motion: reduce)").matches)&&document.visibilityState!=="hidden"&&c.play().catch(()=>{})}else{let c=new Image;c.onload=()=>{i.style.backgroundImage=`url("${l}")`},c.src=l,i.style.backgroundImage=`url("${l}")`}i.classList.add("is-active"),s.classList.remove("is-active"),B=B==="a"?"b":"a",se=n,b.classList.add("is-on"),b.dataset.wallpaper=e.id,Ge()}function Ge(){if(!S)return;let e=typeof matchMedia=="function"&&matchMedia("(prefers-reduced-motion: reduce)").matches;if(document.visibilityState==="hidden"||e)try{S.pause()}catch{}else S.play().catch(()=>{})}function qe(){return typeof document>"u"?()=>{}:(K=()=>Ge(),document.addEventListener("visibilitychange",K),()=>{K&&document.removeEventListener("visibilitychange",K),K=null,Me(),b&&b.parentNode&&b.parentNode.removeChild(b),b=null,G=null,q=null,se=""})}var Ye=`
.vyra-wallpaper{position:fixed;inset:0;z-index:0;pointer-events:none;overflow:hidden;opacity:0;transition:opacity .45s ease;background:var(--dsw-alias-bg-layer-2,#fff);--vyra-wp-opacity:.8}
.vyra-wallpaper.is-on{opacity:1}
.vyra-wp-buf{position:absolute;inset:0;background-position:center;background-repeat:no-repeat;background-size:cover;opacity:0;transition:opacity ${Bt}ms ease}
.vyra-wp-buf.is-active{opacity:var(--vyra-wp-opacity,.8)}
.vyra-wallpaper.is-scrubbing .vyra-wp-buf{transition:none}
.vyra-wp-video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.vyra-wp-scrim{position:absolute;inset:0;background:var(--dsw-alias-bg-layer-2,#fff);opacity:.08;transition:opacity .2s ease}
body[data-ds-dark-theme] .vyra-wp-scrim{opacity:.45}
@media (prefers-reduced-motion: reduce){.vyra-wp-buf,.vyra-wallpaper,.vyra-wp-scrim{transition:none}}
`;var D="official.mist",Se=[{schemaVersion:1,id:"official.mist",name:"黛蓝",nameEn:"Mist",glyph:"黛",poem:"山色有无中",version:"1.1.0",kind:"theme",license:"MIT",author:{name:"Vyra",url:"https://github.com/lanxiake/dsh-vyra-plugins"},minApp:"0.3.0",description:"晨雾里的远山蓝灰，安静耐看，适合整日长时间书写。",defaultWallpaper:"wp.mist",tags:{mood:["calm","focus"],time:["morning","night"],season:["winter"]},tokens:{accentL:"oklch(50% 0.130 240)",accentD:"oklch(72% 0.170 240)",morandi:"146, 168, 179",bgL:"oklch(94.80% 0.026 240)",bgD:"oklch(25% 0.032 240)",txL:"oklch(25% 0.024 240)",txD:"oklch(96% 0.014 240)",sfL:"oklch(96.70% 0.022 240)",sfD:"oklch(30.60% 0.027 240)",sf2L:"oklch(92.40% 0.030 240)",sf2D:"oklch(35% 0.037 240)",motionL:["oklch(50% 0.120 240)","oklch(50% 0.140 210)","oklch(50% 0.130 275)"],motionD:["oklch(72% 0.160 240)","oklch(74% 0.170 210)","oklch(74% 0.150 275)"]},changelog:"v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"},{schemaVersion:1,id:"official.cinnabar",name:"朱砂",nameEn:"Cinnabar",glyph:"朱",poem:"日出江花红胜火",version:"1.1.0",kind:"theme",license:"MIT",author:{name:"Vyra",url:"https://github.com/lanxiake/dsh-vyra-plugins"},minApp:"0.3.0",description:"朱砂红，醒目而不刺眼，适合清晨与节庆气氛。",defaultWallpaper:"wp.cinnabar",tags:{mood:["energetic","festive"],time:["morning","dusk"],season:["winter"]},tokens:{accentL:"oklch(55% 0.200 25)",accentD:"oklch(72% 0.170 25)",morandi:"215, 75, 75",bgL:"oklch(95.80% 0.026 25)",bgD:"oklch(25% 0.032 25)",txL:"oklch(25% 0.024 25)",txD:"oklch(96% 0.014 25)",sfL:"oklch(97.50% 0.022 25)",sfD:"oklch(30.60% 0.027 25)",sf2L:"oklch(93.40% 0.030 25)",sf2D:"oklch(35% 0.037 25)",motionL:["oklch(55% 0.200 25)","oklch(55% 0.200 65)","oklch(55% 0.190 350)"],motionD:["oklch(72% 0.160 25)","oklch(74% 0.180 65)","oklch(73% 0.170 350)"]},changelog:"v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"},{schemaVersion:1,id:"official.petal",name:"桃夭",nameEn:"Petal",glyph:"桃",poem:"灼灼其华",version:"1.1.0",kind:"theme",license:"MIT",author:{name:"Vyra",url:"https://github.com/lanxiake/dsh-vyra-plugins"},minApp:"0.3.0",description:"春日桃粉，柔和温暖，适合明亮的早晨。",tags:{mood:["warm","energetic"],time:["morning"],season:["spring"]},tokens:{accentL:"oklch(55% 0.200 350)",accentD:"oklch(75% 0.190 350)",morandi:"232, 133, 155",bgL:"oklch(96% 0.026 350)",bgD:"oklch(25% 0.032 350)",txL:"oklch(25% 0.024 350)",txD:"oklch(98% 0.014 350)",sfL:"oklch(97.50% 0.022 350)",sfD:"oklch(30.60% 0.027 350)",sf2L:"oklch(93.60% 0.030 350)",sf2D:"oklch(35% 0.037 350)",motionL:["oklch(56.70% 0.200 350)","oklch(56.70% 0.200 310)","oklch(56.70% 0.200 20)"],motionD:["oklch(75% 0.200 350)","oklch(75% 0.180 310)","oklch(76% 0.180 20)"]},changelog:"v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"},{schemaVersion:1,id:"official.ripple",name:"天青",nameEn:"Ripple",glyph:"天",poem:"雨过天青云破处",version:"1.1.0",kind:"theme",license:"MIT",author:{name:"Vyra",url:"https://github.com/lanxiake/dsh-vyra-plugins"},minApp:"0.3.0",description:"雨过天青的汝窑色，清透专注，适合白天工作。",defaultWallpaper:"wp.ripple",tags:{mood:["calm","focus"],time:["morning","day"],season:["summer"]},tokens:{accentL:"oklch(48% 0.170 195)",accentD:"oklch(75% 0.170 195)",morandi:"95, 168, 178",bgL:"oklch(94.80% 0.026 195)",bgD:"oklch(19% 0.032 195)",txL:"oklch(25% 0.024 195)",txD:"oklch(96% 0.014 195)",sfL:"oklch(96.70% 0.022 195)",sfD:"oklch(24.60% 0.027 195)",sf2L:"oklch(92.40% 0.030 195)",sf2D:"oklch(29% 0.037 195)",motionL:["oklch(51% 0.160 195)","oklch(51% 0.170 225)","oklch(51% 0.150 165)"],motionD:["oklch(75% 0.160 195)","oklch(76% 0.180 225)","oklch(77% 0.160 165)"]},changelog:"v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"},{schemaVersion:1,id:"official.sage",name:"竹青",nameEn:"Sage",glyph:"竹",poem:"绿竹猗猗",version:"1.1.0",kind:"theme",license:"MIT",author:{name:"Vyra",url:"https://github.com/lanxiake/dsh-vyra-plugins"},minApp:"0.3.0",description:"竹青灰绿，克制护眼，是长时间专注的默认之选。",defaultWallpaper:"wp.sage",tags:{mood:["focus","calm"],time:["day"],season:["spring","summer"]},tokens:{accentL:"oklch(52.10% 0.161 115)",accentD:"oklch(71.90% 0.170 115)",morandi:"138, 154, 91",bgL:"oklch(95.80% 0.026 112)",bgD:"oklch(19% 0.030 112)",txL:"oklch(25% 0.024 112)",txD:"oklch(96% 0.014 112)",sfL:"oklch(97.50% 0.022 112)",sfD:"oklch(24.60% 0.026 112)",sf2L:"oklch(93.40% 0.030 112)",sf2D:"oklch(29% 0.035 112)",motionL:["oklch(54.10% 0.151 115)","oklch(54.10% 0.160 83)","oklch(53.10% 0.140 152)"],motionD:["oklch(71.90% 0.160 115)","oklch(71.90% 0.170 83)","oklch(71.90% 0.150 152)"]},changelog:"v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"},{schemaVersion:1,id:"official.stone",name:"赭石",nameEn:"Stone",glyph:"赭",poem:"秋山敛余照",version:"1.1.0",kind:"theme",license:"MIT",author:{name:"Vyra",url:"https://github.com/lanxiake/dsh-vyra-plugins"},minApp:"0.3.0",description:"赭石暖灰，带一点秋日余晖的沉静。",tags:{mood:["melancholy","warm"],time:["dusk","day"],season:["autumn"]},tokens:{accentL:"oklch(49.90% 0.110 29)",accentD:"oklch(75% 0.170 30)",morandi:"180, 160, 155",bgL:"oklch(94.70% 0.026 25)",bgD:"oklch(19.10% 0.030 25)",txL:"oklch(25% 0.024 25)",txD:"oklch(95.90% 0.014 25)",sfL:"oklch(96.60% 0.022 25)",sfD:"oklch(24.70% 0.026 25)",sf2L:"oklch(92.30% 0.030 25)",sf2D:"oklch(29.10% 0.035 25)",motionL:["oklch(49.90% 0.100 29)","oklch(49.90% 0.115 0)","oklch(49.90% 0.110 60)"],motionD:["oklch(75% 0.160 30)","oklch(75% 0.170 0)","oklch(75% 0.150 62)"]},changelog:"v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"},{schemaVersion:1,id:"official.lapis",name:"青金",nameEn:"Lapis",glyph:"金",poem:"碧海青天夜夜心",version:"1.1.0",kind:"theme",license:"MIT",author:{name:"Vyra",url:"https://github.com/lanxiake/dsh-vyra-plugins"},minApp:"0.3.0",description:"青金石蓝，夜色里最稳的一块深蓝。",tags:{mood:["calm","melancholy"],time:["night"],season:["winter"]},tokens:{accentL:"oklch(50% 0.180 258)",accentD:"oklch(74% 0.150 255)",morandi:"47, 98, 172",bgL:"oklch(96% 0.026 240)",bgD:"oklch(22.10% 0.030 240)",txL:"oklch(23% 0.024 240)",txD:"oklch(96.10% 0.014 240)",sfL:"oklch(97.50% 0.022 240)",sfD:"oklch(27.70% 0.026 240)",sf2L:"oklch(93.60% 0.030 240)",sf2D:"oklch(32.10% 0.035 240)",motionL:["oklch(50% 0.170 258)","oklch(50% 0.160 226)","oklch(50% 0.150 295)"],motionD:["oklch(74% 0.140 255)","oklch(74% 0.150 225)","oklch(74% 0.140 292)"]},changelog:"v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"},{schemaVersion:1,id:"official.amber",name:"琥珀",nameEn:"Amber",glyph:"琥",poem:"玉碗盛来琥珀光",version:"1.1.0",kind:"theme",license:"MIT",author:{name:"Vyra",url:"https://github.com/lanxiake/dsh-vyra-plugins"},minApp:"0.3.0",description:"琥珀暖金，黄昏到夜晚的暖调陪伴。",defaultWallpaper:"wp.amber",tags:{mood:["warm"],time:["dusk","night"],season:["autumn"]},tokens:{accentL:"oklch(53.50% 0.170 70)",accentD:"oklch(78% 0.160 70)",morandi:"159, 100, 1",bgL:"oklch(96% 0.026 74)",bgD:"oklch(25% 0.029 74)",txL:"oklch(24% 0.024 74)",txD:"oklch(95% 0.014 74)",sfL:"oklch(97.50% 0.022 74)",sfD:"oklch(30.60% 0.024 74)",sf2L:"oklch(93.60% 0.030 74)",sf2D:"oklch(35% 0.033 74)",motionL:["oklch(55.50% 0.160 70)","oklch(55.50% 0.150 38)","oklch(54.10% 0.160 100)"],motionD:["oklch(78% 0.150 70)","oklch(78% 0.160 38)","oklch(78% 0.150 100)"]},changelog:"v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"},{schemaVersion:1,id:"official.aurora",name:"落霞",nameEn:"Afterglow",glyph:"霞",poem:"落霞与孤鹜齐飞",version:"1.1.0",kind:"theme",license:"MIT",author:{name:"Vyra",url:"https://github.com/lanxiake/dsh-vyra-plugins"},minApp:"0.3.0",description:"落霞金橙，晚霞停留在屏幕上的颜色。",defaultWallpaper:"wp.afterglow",tags:{mood:["warm","energetic"],time:["dusk"],season:["summer","autumn"]},tokens:{accentL:"oklch(54% 0.195 72)",accentD:"oklch(80% 0.180 72)",morandi:"218, 158, 72",bgL:"oklch(96% 0.026 72)",bgD:"oklch(23.50% 0.024 72)",txL:"oklch(24% 0.024 72)",txD:"oklch(95% 0.014 72)",sfL:"oklch(97.50% 0.022 72)",sfD:"oklch(29.10% 0.020 72)",sf2L:"oklch(93.60% 0.030 72)",sf2D:"oklch(33.50% 0.028 72)",motionL:["oklch(55% 0.185 72)","oklch(56% 0.190 50)","oklch(56% 0.170 32)"],motionD:["oklch(80% 0.170 72)","oklch(80% 0.180 50)","oklch(80% 0.160 32)"]},changelog:"v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"},{schemaVersion:1,id:"official.lavender",name:"青莲",nameEn:"Lavender",glyph:"莲",poem:"清水出芙蓉",version:"1.1.0",kind:"theme",license:"MIT",author:{name:"Vyra",url:"https://github.com/lanxiake/dsh-vyra-plugins"},minApp:"0.3.0",description:"青莲灰紫，安静、带一点创作欲。",defaultWallpaper:"wp.lavender",tags:{mood:["calm","melancholy"],time:["night"],season:["summer"]},tokens:{accentL:"oklch(52% 0.160 295)",accentD:"oklch(75% 0.160 295)",morandi:"164, 148, 190",bgL:"oklch(95.80% 0.029 295)",bgD:"oklch(25% 0.032 295)",txL:"oklch(25% 0.024 295)",txD:"oklch(96% 0.014 295)",sfL:"oklch(97.50% 0.024 295)",sfD:"oklch(30.60% 0.027 295)",sf2L:"oklch(93.40% 0.033 295)",sf2D:"oklch(35% 0.037 295)",motionL:["oklch(52% 0.150 295)","oklch(52% 0.140 265)","oklch(53% 0.160 325)"],motionD:["oklch(75% 0.150 295)","oklch(75% 0.150 265)","oklch(76% 0.160 325)"]},changelog:"v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"},{schemaVersion:1,id:"official.mint",name:"草色",nameEn:"Mint",glyph:"草",poem:"草色遥看近却无",version:"1.1.0",kind:"theme",license:"MIT",author:{name:"Vyra",url:"https://github.com/lanxiake/dsh-vyra-plugins"},minApp:"0.3.0",description:"草色嫩绿，清晨提神、春夏皆宜。",defaultWallpaper:"wp.mint",tags:{mood:["focus","energetic"],time:["morning"],season:["spring","summer"]},tokens:{accentL:"oklch(51% 0.150 160)",accentD:"oklch(82% 0.170 160)",morandi:"128, 196, 166",bgL:"oklch(96% 0.026 160)",bgD:"oklch(23% 0.024 160)",txL:"oklch(24% 0.024 160)",txD:"oklch(96% 0.014 160)",sfL:"oklch(97.50% 0.022 160)",sfD:"oklch(28.60% 0.020 160)",sf2L:"oklch(93.60% 0.030 160)",sf2D:"oklch(33% 0.028 160)",motionL:["oklch(51% 0.140 160)","oklch(52% 0.140 135)","oklch(51% 0.130 185)"],motionD:["oklch(82% 0.160 160)","oklch(84% 0.160 135)","oklch(80% 0.140 185)"]},changelog:"v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"},{schemaVersion:1,id:"official.tangerine",name:"橙黄",nameEn:"Tangerine",glyph:"橙",poem:"最是橙黄橘绿时",version:"1.1.0",kind:"theme",license:"MIT",author:{name:"Vyra",url:"https://github.com/lanxiake/dsh-vyra-plugins"},minApp:"0.3.0",description:"橙黄正橙，明快有活力，适合白天的好心情。",tags:{mood:["energetic","warm"],time:["day"],season:["autumn"]},tokens:{accentL:"oklch(55% 0.200 47)",accentD:"oklch(73% 0.190 50)",morandi:"226, 128, 64",bgL:"oklch(96% 0.026 60)",bgD:"oklch(23% 0.024 60)",txL:"oklch(24% 0.024 60)",txD:"oklch(96% 0.014 60)",sfL:"oklch(97.50% 0.022 60)",sfD:"oklch(28.60% 0.020 60)",sf2L:"oklch(93.60% 0.030 60)",sf2D:"oklch(33% 0.028 60)",motionL:["oklch(55% 0.200 47)","oklch(56% 0.190 30)","oklch(57% 0.170 65)"],motionD:["oklch(73% 0.200 50)","oklch(74% 0.200 32)","oklch(78% 0.180 66)"]},changelog:"v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"},{schemaVersion:1,id:"official.silverrose",name:"银红",nameEn:"Silver Rose",glyph:"银",poem:"银烛秋光冷画屏",version:"1.1.0",kind:"theme",license:"MIT",author:{name:"Vyra",url:"https://github.com/lanxiake/dsh-vyra-plugins"},minApp:"0.3.0",description:"银红玫粉，冬日夜里的一点节日感。",tags:{mood:["melancholy","festive"],time:["night"],season:["winter"]},tokens:{accentL:"oklch(50% 0.150 320)",accentD:"oklch(78% 0.150 320)",morandi:"168, 145, 170",bgL:"oklch(96% 0.026 320)",bgD:"oklch(22% 0.024 320)",txL:"oklch(24% 0.024 320)",txD:"oklch(96% 0.014 320)",sfL:"oklch(97.50% 0.022 320)",sfD:"oklch(27.60% 0.020 320)",sf2L:"oklch(93.60% 0.030 320)",sf2D:"oklch(32% 0.028 320)",motionL:["oklch(50% 0.140 320)","oklch(51% 0.110 340)","oklch(50% 0.110 24)"],motionD:["oklch(78% 0.140 320)","oklch(79% 0.120 340)","oklch(78% 0.120 24)"]},changelog:"v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"},{schemaVersion:1,id:"official.dawn",name:"粉霞",nameEn:"Dawn",glyph:"晓",poem:"晓看红湿处",version:"1.1.0",kind:"theme",license:"MIT",author:{name:"Vyra",url:"https://github.com/lanxiake/dsh-vyra-plugins"},minApp:"0.3.0",description:"粉霞珊瑚，像清晨第一缕光。",tags:{mood:["warm","energetic"],time:["morning"],season:["spring"]},tokens:{accentL:"oklch(51% 0.200 8)",accentD:"oklch(78% 0.180 8)",morandi:"219, 147, 151",bgL:"oklch(96% 0.026 8)",bgD:"oklch(23% 0.024 8)",txL:"oklch(24% 0.024 8)",txD:"oklch(96% 0.014 8)",sfL:"oklch(97.50% 0.022 8)",sfD:"oklch(28.60% 0.020 8)",sf2L:"oklch(93.60% 0.030 8)",sf2D:"oklch(33% 0.028 8)",motionL:["oklch(51% 0.190 8)","oklch(52% 0.160 8)","oklch(52% 0.150 50)"],motionD:["oklch(78% 0.170 8)","oklch(79% 0.160 8)","oklch(79% 0.150 50)"]},changelog:"v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"},{schemaVersion:1,id:"official.osmanthus",name:"轻黄",nameEn:"Osmanthus",glyph:"桂",poem:"暗淡轻黄体性柔",version:"1.1.0",kind:"theme",license:"MIT",author:{name:"Vyra",url:"https://github.com/lanxiake/dsh-vyra-plugins"},minApp:"0.3.0",description:"轻黄桂色，秋日午后的暖意。",tags:{mood:["warm","calm"],time:["day","dusk"],season:["autumn"]},tokens:{accentL:"oklch(50% 0.170 98)",accentD:"oklch(86% 0.190 98)",morandi:"214, 186, 92",bgL:"oklch(96% 0.026 95)",bgD:"oklch(23% 0.024 95)",txL:"oklch(24% 0.024 95)",txD:"oklch(96% 0.014 95)",sfL:"oklch(97.50% 0.022 95)",sfD:"oklch(28.60% 0.020 95)",sf2L:"oklch(93.60% 0.030 95)",sf2D:"oklch(33% 0.028 95)",motionL:["oklch(50% 0.160 98)","oklch(52% 0.150 80)","oklch(51% 0.140 120)"],motionD:["oklch(86% 0.180 98)","oklch(84% 0.170 80)","oklch(84% 0.160 120)"]},changelog:"v1.1.0：v0.4 配色重塑，提高底色与强调色的彩度，壁纸改为独立壁纸库。"}],Zt=new Map(Se.map(e=>[e.id,e])),Xt=["official.mist","official.ripple","official.sage","official.amber","official.aurora","official.lavender","official.mint","official.cinnabar"],U=Xt.map(e=>Zt.get(e)).filter(e=>e!==void 0),Le=new Map(U.map(e=>[e.id,e]));var Qt="Vyra 画室 · 原创 AI 绘作",ea="CC0-1.0",ta=[{id:"wp.mist",key:"mist",name:"远山黛",poem:"山色有无中",theme:"official.mist",tags:{mood:["calm","focus"],time:["morning","night"],season:["winter"]},preview:{top:"#dfe8f0",bottom:"#f4f6f8"}},{id:"wp.cinnabar",key:"cinnabar",name:"江花日出",poem:"日出江花红胜火",theme:"official.cinnabar",tags:{mood:["energetic","festive"],time:["morning","dusk"],season:["winter"]},preview:{top:"#f2c9b6",bottom:"#f9e6d8"}},{id:"wp.ripple",key:"ripple",name:"天青烟雨",poem:"雨过天青云破处",theme:"official.ripple",tags:{mood:["calm","focus"],time:["morning","day"],season:["summer"]},preview:{top:"#cfe4ec",bottom:"#e9f2f4"}},{id:"wp.sage",key:"sage",name:"竹影清风",poem:"绿竹猗猗",theme:"official.sage",tags:{mood:["focus","calm"],time:["day"],season:["spring","summer"]},preview:{top:"#dbe6d2",bottom:"#f0f4ea"}},{id:"wp.amber",key:"amber",name:"琥珀光阴",poem:"玉碗盛来琥珀光",theme:"official.amber",tags:{mood:["warm"],time:["dusk","night"],season:["autumn"]},preview:{top:"#e7bf8f",bottom:"#f6e6cf"}},{id:"wp.afterglow",key:"afterglow",name:"落霞孤鹜",poem:"落霞与孤鹜齐飞",theme:"official.aurora",tags:{mood:["warm","energetic"],time:["dusk"],season:["summer","autumn"]},preview:{top:"#e6a892",bottom:"#f5e0d5"}},{id:"wp.lavender",key:"lavender",name:"青莲月雾",poem:"清水出芙蓉",theme:"official.lavender",tags:{mood:["calm","melancholy"],time:["night"],season:["summer"]},preview:{top:"#d9d0e6",bottom:"#efe9f3"}},{id:"wp.mint",key:"mint",name:"草色烟光",poem:"草色遥看近却无",theme:"official.mint",tags:{mood:["focus","energetic"],time:["morning"],season:["spring","summer"]},preview:{top:"#dbe7d7",bottom:"#f0f5ed"}}],C=ta.map(e=>({id:e.id,name:e.name,poem:e.poem,kind:"image",source:"builtin",version:"1.0.0",file:`${e.key}.jpg`,thumb:`thumbs/${e.key}.jpg`,tags:e.tags,theme:e.theme,credit:Qt,license:ea,preview:e.preview})),qa=C.map(e=>e.id);function Je(e){return C.find(t=>t.id===e)}function Te(e,t){return t.find(a=>a.theme===e)}var _=["calm","focus","energetic","warm","melancholy","festive"];var j=["mood","time","season","interval"],le=[5,15,30,60,120];var Xa={manifestBytes:64*1024,nameLength:40,idLength:64,versionLength:24,gradientLength:2e3,fileLength:120,packsPerIndex:2e3,wallpapersPerIndex:500,wallpaperBytes:80*1024*1024};function Ze(e,t){let a=e.split("-"),n=t.split("-"),i=a[0].split(".").map(Number),s=n[0].split(".").map(Number);for(let l=0;l<Math.max(i.length,s.length);l+=1){let c=(i[l]??0)-(s[l]??0);if(c!==0)return c}return a[1]===void 0&&n[1]!==void 0?1:a[1]!==void 0&&n[1]===void 0?-1:a[1]!==void 0&&n[1]!==void 0?a[1].localeCompare(n[1]):0}function Xe(e){return typeof e=="string"&&j.includes(e)}var Qe="lanxiake/dsh-vyra-plugins/master/docs/vyra-theme-market/index.json",tn=`https://ghproxy.net/https://raw.githubusercontent.com/${Qe}`,an=["https://fastly.jsdelivr.net/gh/lanxiake/dsh-vyra-plugins@master/docs/vyra-theme-market/index.json","https://cdn.jsdelivr.net/gh/lanxiake/dsh-vyra-plugins@master/docs/vyra-theme-market/index.json","https://gcore.jsdelivr.net/gh/lanxiake/dsh-vyra-plugins@master/docs/vyra-theme-market/index.json","https://lanxiake.github.io/dsh-vyra-plugins/vyra-theme-market/index.json",`https://raw.githubusercontent.com/${Qe}`];function Ee(e,t,a){return!e||e.length===0?!1:e.includes(t)?!0:a!==void 0&&e.includes(`${t}@${a}`)}function et(e,t,a){if(/^https?:\/\//i.test(t.url))return t.url;let n=e.baseUrl;if(!n){let i=new URL(a);i.search="",i.hash="",n=i.toString().replace(/[^/]*$/,"")}return new URL(t.url,n.endsWith("/")?n:`${n}/`).toString()}function tt(e,t,a){return Ee(a,e.id,e.version)?"revoked":t===void 0?"not-installed":Ze(e.version,t)>0?"update-available":"installed"}function Pe(e,t){return e.packs.map(a=>({...a,status:tt(a,t[a.id],e.revoked),installedVersion:t[a.id]}))}function Ie(e,t){return(e.wallpapers??[]).map(a=>({...a,status:tt(a,t[a.id],e.revoked),installedVersion:t[a.id]}))}function ce(e){let t=e.getHours();return t>=6&&t<11?"morning":t>=11&&t<17?"day":t>=17&&t<20?"dusk":"night"}function de(e){let t=e.getMonth();return t>=2&&t<=4?"spring":t>=5&&t<=7?"summer":t>=8&&t<=10?"autumn":"winter"}function ra(e,t){let a=Math.max(1,Math.min(1440,Math.round(t)))*6e4;return Math.floor(e/a)}function ia(e){let t=2166136261;for(let a=0;a<e.length;a+=1)t^=e.charCodeAt(a),t=Math.imul(t,16777619);return t>>>0}function sa(e){let t=e>>>0;return()=>{t=t+1831565813>>>0;let a=t;return a=Math.imul(a^a>>>15,a|1),a^=a+Math.imul(a^a>>>7,a|61),((a^a>>>14)>>>0)/4294967296}}function De(e,t){let a=typeof t=="number"?new Date(t):t,n=e.auto.triggers,i=[];return n.includes("mood")&&i.push(`m${e.auto.mood??"-"}`),n.includes("time")&&i.push(`t${ce(a)}`),n.includes("season")&&i.push(`s${de(a)}`),n.includes("interval")&&i.push(`i${ra(a.getTime(),e.auto.intervalMinutes)}`),i.join("|")||"none"}function at(e,t){let a=sa(ia(t))(),n=Math.min(e.length-1,Math.floor(a*e.length));return e[n]}function nt(e,t,a){let n=typeof a=="number"?new Date(a):a,i=e.auto.triggers;if(!i.length)return null;let s=t;if(!s.length)return null;let l=De(e,n);if(l===e.lastSlotKey)return null;let c=[];if(i.includes("mood")&&e.auto.mood){let m=e.auto.mood;c.push({trigger:"mood",ids:new Set(s.filter(g=>g.tags.mood.includes(m)).map(g=>g.id)),label:`mood=${m}`})}if(i.includes("time")){let m=ce(n);c.push({trigger:"time",ids:new Set(s.filter(g=>g.tags.time.includes(m)).map(g=>g.id)),label:`time=${m}`})}if(i.includes("season")){let m=de(n);c.push({trigger:"season",ids:new Set(s.filter(g=>g.tags.season.includes(m)).map(g=>g.id)),label:`season=${m}`})}let d=s;c.length>0&&(d=s.filter(m=>c.every(g=>g.ids.has(m.id))),d.length===0&&(d=s.filter(m=>c.some(g=>g.ids.has(m.id)))),d.length===0&&(d=s));let f=Math.max(0,Math.min(20,Math.trunc(e.auto.avoidRecent)));if(f>0){let m=new Set(e.history.slice(-f).map(H=>H.to)),g=d.filter(H=>!m.has(H.id));g.length>0&&(d=g)}if(d.length>1){let m=d.filter(g=>g.id!==e.active);m.length>0&&(d=m)}let w=at(d,`${l}|${d.map(m=>m.id).join(",")}`),k=c.length>0?c[0].trigger:"interval";return{id:w.id,trigger:k,reason:c.length>0?c.map(m=>m.label).join(","):`interval=${e.auto.intervalMinutes}m`,slotKey:l}}function rt(e,t,a="",n=[]){if(!e.length)return null;let i=e.filter(s=>s.tags.mood.includes(t));if(i.length===0&&(i=e),n.length>0&&i.length>n.length){let s=new Set(n);i=i.filter(l=>!s.has(l.id))}return at(i,`mood|${t}|${a}|${i.map(s=>s.id).join(",")}`)}var ue=3,st=50,oa=60,la=3,ot=80,ca=100,da=["time","season","interval"],pe=/^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/,it=/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/,pa=["system","light","dark"];function Ae(){return{schemaVersion:ue,active:D,themeMode:"system",wallpaperEnabled:!0,wallpaperId:null,wallpaperOpacity:ot,auto:{enabled:!0,triggers:[...da],mood:null,intervalMinutes:oa,avoidRecent:la},lockUntil:0,lastSlotKey:"",history:[],installed:{},installedWallpapers:{}}}var Y=e=>typeof e=="object"&&e!==null&&!Array.isArray(e);function ua(e){return!Y(e)||typeof e.at!="string"||typeof e.from!="string"||typeof e.to!="string"||typeof e.trigger!="string"||typeof e.ok!="boolean"||e.at.length>40||e.from.length>80||e.to.length>80||e.trigger.length>120?null:{at:e.at,from:e.from,to:e.to,trigger:e.trigger,ok:e.ok}}var ma={0:e=>({...e,schemaVersion:1}),1:e=>({...e,schemaVersion:2,wallpaperEnabled:!0,wallpaperId:null,installedWallpapers:{}}),2:e=>{let{wallpaperDim:t,...a}=e;return{...a,schemaVersion:3,wallpaperOpacity:ot}}};function me(e){let t=Ae();if(!Y(e))return t;let a=e,n=typeof a.schemaVersion=="number"?a.schemaVersion:0;if(n!==ue){let s=0;for(;n<ue&&s<8;){let l=ma[n];if(!l)break;a=l(a),n=typeof a.schemaVersion=="number"?a.schemaVersion:n+1,s+=1}if(n!==ue)return t}let i={...t};if(typeof a.active=="string"&&pe.test(a.active)&&a.active.length<=64&&(i.active=a.active),typeof a.themeMode=="string"&&pa.includes(a.themeMode)&&(i.themeMode=a.themeMode),typeof a.wallpaperEnabled=="boolean"&&(i.wallpaperEnabled=a.wallpaperEnabled),a.wallpaperId===null?i.wallpaperId=null:typeof a.wallpaperId=="string"&&pe.test(a.wallpaperId)&&a.wallpaperId.length<=64&&(i.wallpaperId=a.wallpaperId),typeof a.wallpaperOpacity=="number"&&Number.isFinite(a.wallpaperOpacity)&&(i.wallpaperOpacity=Math.max(0,Math.min(ca,Math.round(a.wallpaperOpacity)))),typeof a.lockUntil=="number"&&Number.isFinite(a.lockUntil)&&a.lockUntil>=0&&(i.lockUntil=a.lockUntil),typeof a.lastSlotKey=="string"&&a.lastSlotKey.length<=200&&(i.lastSlotKey=a.lastSlotKey),typeof a.marketUrl=="string"&&/^https?:\/\//.test(a.marketUrl)&&a.marketUrl.length<=300&&(i.marketUrl=a.marketUrl),Y(a.auto)){let s=a.auto;typeof s.enabled=="boolean"&&(i.auto.enabled=s.enabled),Array.isArray(s.triggers)&&(i.auto.triggers=[...new Set(s.triggers.filter(Xe))]),(s.mood===null||typeof s.mood=="string"&&_.includes(s.mood))&&(i.auto.mood=s.mood),typeof s.intervalMinutes=="number"&&le.includes(s.intervalMinutes)&&(i.auto.intervalMinutes=s.intervalMinutes),typeof s.avoidRecent=="number"&&Number.isFinite(s.avoidRecent)&&(i.auto.avoidRecent=Math.max(0,Math.min(20,Math.trunc(s.avoidRecent))))}if(Array.isArray(a.history)&&(i.history=a.history.map(ua).filter(s=>s!==null).slice(-st)),Y(a.installed))for(let[s,l]of Object.entries(a.installed))pe.test(s)&&typeof l=="string"&&it.test(l)&&(i.installed[s]=l);if(Y(a.installedWallpapers))for(let[s,l]of Object.entries(a.installedWallpapers))pe.test(s)&&typeof l=="string"&&it.test(l)&&(i.installedWallpapers[s]=l);return i}function We(e,t){return{...e,history:[...e.history,t].slice(-st)}}function lt(e,t,a=D){return new Set(t).has(e)?e:a}var u=(e,t)=>`color-mix(in oklch, ${e}, transparent ${t}%)`,fe=(e,t)=>t?e.accentD:`color-mix(in oklch, ${e.accentL} 88%, black)`;function Re(e,t){let a=/^oklch\(([\d.]+)%\s+([\d.]+)\s+([\d.]+)\)$/.exec(t?e.bgD:e.bgL),n=a?Number(a[1]):t?24:97,i=a?Number(a[2]):.02,s=a?Number(a[3]):240,l=t?Math.max(16,Math.min(22,n-3)):n,c=(d,f)=>`oklch(${d.toFixed(2)}% ${f.toFixed(3)} ${s})`;return{base:c(l,i),layer1:c(Math.min(99,l+(t?5.5:2.2)),i*.85),layer2:c(l+(t?10:-3.4),i*1.1),sidebar:c(l-(t?1.5:2.4),i*1.2)}}function fa(e,t){let a=t?e.txD:e.txL,n=e.morandi,i=t?e.motionD:e.motionL;return`
  --vyra-morandi: ${n};
  --vyra-accent: ${fe(e,t)};
  --vyra-motion-1: ${i[0]};
  --vyra-motion-2: ${i[1]};
  --vyra-motion-3: ${i[2]};
  --dsw-alias-label-deep-diving: color-mix(in oklch, ${i[1]}, transparent ${t?8:6}%);
  --dsw-alias-label-deep-diving-shimmer: color-mix(in oklch, ${i[2]}, transparent ${t?45:35}%);
  --vyra-shadow-sm: 0 2px 8px ${t?"rgba(0,0,0,0.4)":u(a,96)};
  --vyra-shadow: 0 10px 30px ${t?"rgba(0,0,0,0.5)":u(a,94)};
  --vyra-shadow-lg: 0 24px 60px ${t?"rgba(0,0,0,0.6)":u(a,90)};
  --dsw-alias-state-business-primary: ${fe(e,t)};
  --vyra-hairline: rgba(${n}, 0.3);
  --vyra-hairline-strong: rgba(${n}, ${t?.55:.5});
  --vyra-glow: rgba(${n}, ${t?.34:.2});
  --vyra-code-bg: rgba(${n}, ${t?.16:.13});
  --vyra-code-fg: ${a};`}function ga(e,t){let a=e.morandi,n=t?e.txD:e.txL;return t?`  --dsw-alias-border-l1: rgba(${a}, 0.10);
  --dsw-alias-border-l2: rgba(${a}, 0.18);
  --dsw-alias-border-l3: rgba(${a}, 0.28);
  --dsw-alias-border-l4: rgba(${a}, 0.40);`:`  --dsw-alias-border-l1: ${u(n,90)};
  --dsw-alias-border-l2: ${u(n,80)};
  --dsw-alias-border-l3: ${u(n,70)};
  --dsw-alias-border-l4: ${u(n,60)};`}function ha(e,t){let a=t?e.txD:e.txL;return t?`  --dsw-alias-label-secondary: ${u(a,30)};
  --dsw-alias-label-tertiary: ${u(a,35)};
  --dsw-alias-label-caption: ${u(a,40)};
  --dsw-alias-label-dimmed: ${u(a,43)};`:`  --dsw-alias-label-secondary: ${u(a,28)};
  --dsw-alias-label-tertiary: ${u(a,32)};
  --dsw-alias-label-caption: ${u(a,35)};
  --dsw-alias-label-dimmed: ${u(a,37)};`}function va(e,t){let a=t?e.bgD:e.bgL,n=t?e.txD:e.txL,i=t?"oklch(72% 0.12 150)":"oklch(45% 0.14 150)",s=t?"oklch(72% 0.16 25)":"oklch(45% 0.16 25)",l=t?"oklch(80% 0.12 75)":"oklch(45% 0.11 75)",c=(d,f)=>`color-mix(in oklch, ${d}, ${a} ${f}%)`;return`
  --dsw-alias-state-success-primary: ${i};
  --dsw-alias-state-success-secondary: ${i};
  --dsw-alias-state-success-tertiary: ${c(i,t?78:88)};
  --dsw-alias-state-error-primary: ${s};
  --dsw-alias-state-error-secondary: ${s};
  --dsw-alias-state-warn-primary: ${l};
  --dsw-alias-state-warn-secondary: ${l};
  --dsw-alias-state-warn-tertiary: ${c(l,t?78:88)};
  --dsw-alias-state-warn-label: ${t?"oklch(88% 0.1 75)":"oklch(40% 0.09 75)"};
  --dsw-alias-interactive-bg-hover-danger: ${u(s,t?86:90)};
  --dsw-alias-state-business-tertiary: ${c(fe(e,t),t?78:88)};
  --dsw-alias-border-inverted: ${u(a,85)};
  --dsw-alias-border-inverted2: ${u(a,70)};
  --dsw-alias-label-primary-inverted: ${a};
  --dsw-alias-button-contrast-fill: ${n};
  --dsw-alias-button-elevated-fill: ${a};
  --dsw-alias-button-tool-bar-fill-invisible: transparent;
  --dsw-alias-markdown-code-block-banner: ${u(n,96)};
  --dsw-alias-tooltip-bg: color-mix(in oklch, ${t?a:n}, black ${t?22:8}%);
  --dsw-alias-toast-bg: color-mix(in oklch, ${t?a:n}, black ${t?22:8}%);
  --dsw-alias-bg-mask-photo: color-mix(in oklch, ${a}, black ${t?45:30}%);`}function ct(e,t,a){let{base:n,layer1:i,layer2:s,sidebar:l}=Re(e,t),c=t?e.txD:e.txL,d=fe(e,t),f=Ht=>`color-mix(in oklch, ${Ht}, ${t?"white":"black"} 8%)`,w=a?"transparent":n,k=a?`color-mix(in oklch, ${i} 84%, transparent)`:i,m=s,g=a?`color-mix(in oklch, ${l} 20%, transparent)`:l,H=a?`color-mix(in oklch, ${n} 88%, transparent)`:n;return`${fa(e,t)}${va(e,t)}
  --dsw-alias-bg-base: ${w};
  --dsw-alias-bg-layer-1: ${k};
  --dsw-alias-bg-layer-2: ${m};
  --dsw-alias-bg-layer-3: ${m};
  --dsw-alias-bg-overlay: ${k};
  --dsw-alias-bg-module-platform: ${k};
  --dsw-alias-bg-multi-select: ${m};
  --dsw-alias-bg-skeleton: ${u(c,t?94:96)};
  --dsw-alias-bg-mask-1: ${u(c,t?96:97)};
  --dsw-alias-bg-mask-2: ${u(c,t?93:95)};
  --dsw-alias-bg-mask-3: ${u(c,t?90:93)};
  --dsw-alias-bg-mask-drop: ${u(c,t?84:88)};
  --dsw-alias-label-primary: ${c};
  --dsw-alias-label-primary-bluish: ${c};
  --dsw-alias-label-primary-dimmed: ${u(c,t?30:25)};
  --dsw-alias-label-primary-foreground: ${n};
${ha(e,t)}
  --dsw-alias-brand-primary: ${d};
  --dsw-alias-brand-primary-invert: ${n};
  --dsw-alias-brand-text: ${n};
${ga(e,t)}
  --dsw-alias-button-primary-fill: ${d};
  --dsw-alias-button-primary-hover: ${f(d)};
  --dsw-alias-button-primary-dimmed: ${n};
  --dsw-alias-button-tool-bar-fill: ${k};
  --dsw-alias-button-tool-bar-hover: ${u(c,t?92:95)};
  --dsw-alias-button-floating-fill: ${k};
  --dsw-alias-button-floating-hover: ${m};
  --dsw-alias-button-info-fill: ${d};
  --dsw-alias-button-info-hover: ${f(d)};
  --dsw-alias-button-ghost-active-fill: ${u(d,t?88:92)};
  --dsw-alias-button-ghost-active-hover: ${u(d,t?82:88)};
  --dsw-alias-button-ghost-active-border: ${u(d,t?70:78)};
  --dsw-alias-interactive-bg-hover: ${u(d,t?90:92)};
  --dsw-alias-interactive-bg-hover-accent: ${u(d,t?84:85)};
  --dsw-alias-interactive-bg-hover-solid: ${u(d,t?82:88)};
  --dsw-alias-interactive-bg-active: ${u(d,t?86:88)};
  --dsw-alias-markdown-inline-code: var(--vyra-code-bg);
  --dsw-alias-markdown-code-block: ${t?`color-mix(in oklch, ${n}, black 12%)`:i};
  --dsw-alias-markdown-tag: ${u(d,t?85:88)};
  --dsw-alias-markdown-placeholder: ${u(c,t?40:50)};
  --dsw-alias-markdown-citation: ${u(c,t?35:55)};
  --dsw-alias-scrollbar-bg-l1: ${u(c,t?86:90)};
  --dsw-alias-scrollbar-bg-l2: ${u(c,t?76:80)};
  --dsw-alias-scrollbar-hover-l1: ${u(c,t?75:82)};
  --dsw-alias-scrollbar-hover-l2: ${u(c,t?65:72)};
  --dsw-specific-bubble: color-mix(in oklch, ${n}, ${c} ${t?4:3}%);
  --dsw-specific-bubble-highlight: ${u(d,t?82:88)};
  --dsw-specific-input-major: ${H};
  --dsw-specific-login-input: ${k};
  --dsw-specific-menu: ${m};
  --dsw-specific-selector: ${k};
  --dsw-specific-sidebar-fill: ${g};
  --dsw-specific-sidebar-nav-item-active-accent: ${u(d,t?80:86)};
  --dsw-specific-sidebar-nav-item-active: ${u(d,t?88:93)};
  --dsw-specific-sidebar-nav-item-hover: ${u(c,95)};
  --dsw-specific-tip: ${u(d,t?84:90)};
}`}function dt(e,t){return t?`body[data-ds-dark-theme][data-vyra-pack="${e}"]`:`body[data-vyra-pack="${e}"]`}function ya(e,t={}){let a=t.translucent??!1;return`/* ${e.id} */
${dt(e.id,!1)} {${ct(e.tokens,!1,a)}}
${dt(e.id,!0)} {${ct(e.tokens,!0,a)}}
`}function pt(e,t={}){return e.map(a=>ya(a,t)).join(`
`)}function ut(e,t=!1){let a=Re(e,!1),n=Re(e,!0),i=(s,l)=>t?`color-mix(in oklch, ${s} ${l}%, transparent)`:s;return{"--dsw-specific-sidebar-fill":{light:i(a.sidebar,20),dark:i(n.sidebar,20)},"--dsw-alias-bg-base":{light:t?"transparent":a.base,dark:t?"transparent":n.base},"--dsw-alias-bg-layer-1":{light:i(a.layer1,84),dark:i(n.layer1,84)},"--dsw-alias-bg-layer-2":{light:a.layer2,dark:n.layer2}}}var gt="vyra-theme:v1",Oe="vyra-theme-css",ba=2e3,ka=2e4,r={ready:!1,online:!1,state:Ae(),packs:new Map(U.map(e=>[e.id,e])),wallpapers:[...C],marketIndex:null,marketUrl:null,market:null,marketWallpapers:null,marketError:null,marketFromCache:!1,marketLoading:!1,busy:null,notice:null,appVersion:Ke},Ue=new Set;function ye(e){return Ue.add(e),()=>{Ue.delete(e)}}function v(){for(let e of[...Ue])try{e()}catch(t){console.error("[vyra-theme] listener failed",t)}}function h(e,t){r.notice={kind:e,text:t,at:Date.now()},v()}var mt=new Map(Se.map((e,t)=>[e.id,t]));function W(){return[...r.packs.values()].sort((e,t)=>{let a=mt.get(e.id),n=mt.get(t.id);return a!==void 0||n!==void 0?(a??500)-(n??500):e.id.localeCompare(t.id)})}function O(){return r.packs.get(r.state.active)??r.packs.get(D)??Le.get(D)}function X(e){return r.packs.get(e)?.name??e}function je(e){return Le.has(e)}function ht(){let e={};for(let t of U)e[t.id]=t.version;return{...e,...r.state.installed}}function Q(e){if(e)return r.wallpapers.find(t=>t.id===e)??Je(e)}function L(){if(!r.state.wallpaperEnabled)return;let e=r.state;if(e.wallpaperId)return Q(e.wallpaperId);let t=O();if(t?.defaultWallpaper){let a=Q(t.defaultWallpaper);if(a)return a}return Te(e.active,r.wallpapers)}function te(e){if(e){if(e.defaultWallpaper){let t=Q(e.defaultWallpaper);if(t)return t}return Te(e.id,r.wallpapers)}}function I(e){return e?y.assetUrl(e.id,e.version,e.thumb??e.file):null}function vt(e){let t=r.marketUrl;if(!t)return null;let a=e.thumb??e.url;if(!a)return null;if(/^https?:\/\//i.test(a))return a;try{return et(r.marketIndex??{},{url:a},t)}catch{return null}}function yt(e){return r.wallpapers.find(t=>t.id===e&&t.source==="market")}var J=null,A=null,N="",Ce="";function xa(){let e=document.getElementById(Oe);return e||(e=document.createElement("style"),e.id=Oe,document.head.appendChild(e)),e}function bt(e=!1){let t=W(),a=t.map(n=>`${n.id}@${n.version}`).join("|");!e&&a===Ce||(Ce=a,xa().textContent=pt(t))}function kt(){if(!J||typeof J.overrideTokens!="function")return;let e=O();try{if(!e){A&&A(),A=null,N="";return}let t=r.state.wallpaperEnabled&&!!L(),a=`${e.id}@${e.version}:${t?"wp":"opaque"}`;if(a===N)return;N=a;let n=J.overrideTokens(E,ut(e.tokens,t));A=typeof n=="function"?n:null}catch{}}function xt(e){return J=e,N="",kt(),()=>{try{A?.()}catch{}A=null,N="",J=null}}function Ne(){typeof document>"u"||oe(L(),r.state)}function ae(){if(typeof document>"u")return;let t=O()?.id??D;document.body.dataset.vyraPack!==t&&(document.body.dataset.vyraPack=t),oe(L(),r.state),kt();try{window.dispatchEvent(new CustomEvent("vyra-theme:change",{detail:{id:t}}))}catch{}}function wa(){try{let e=JSON.parse(localStorage.getItem(gt)??"null");return e&&typeof e=="object"?me(e.state):null}catch{return null}}function ee(){try{localStorage.setItem(gt,JSON.stringify({state:r.state,savedAt:new Date().toISOString()}))}catch{}}var V="";function z(e=r.state,t=r.packs,a=r.wallpapers){return JSON.stringify([e.active,e.themeMode,e.wallpaperEnabled,e.wallpaperId,e.wallpaperOpacity,e.auto,e.lockUntil,e.lastSlotKey,e.installed,e.installedWallpapers,[...t.entries()].map(([n,i])=>`${n}@${i.version}`).sort(),a.map(n=>`${n.id}@${n.version}:${n.kind}:${n.file}`).sort()])}function T(e){if(!e.state)return;let t=new Map;for(let n of e.official??U)t.set(n.id,n);for(let n of e.packs??[])t.set(n.id,n);let a=me(e.state);a.active=lt(a.active,t.keys(),D),r.packs=t,r.state=a,r.wallpapers=e.wallpapers&&e.wallpapers.length>0?e.wallpapers:[...C],V=z(r.state,r.packs,r.wallpapers),bt(),ae(),r.marketIndex&&(r.market=Pe(r.marketIndex,ht()),r.marketWallpapers=Ie(r.marketIndex,a.installedWallpapers)),ee(),v()}async function $a(){let e=await y.getState();return!e||e.ok!==!0?(r.online=!1,!1):(r.online=!0,T(e),!0)}async function ne(e,t={}){let a=t.lockMinutes??60;if(r.online){let d=await y.apply(e,{trigger:t.trigger,lockMinutes:a});if(d&&d.ok===!0&&d.state){T(d);return}d&&d.error&&h("err",d.error)}let n=e,i=t.mood;if(e.startsWith("mood:")){i=e.slice(5);let d=rt(W(),i,new Date().toISOString().slice(0,13),[r.state.active]);if(!d)return h("err",p("没有可用的主题","No packs available"));n=d.id}if(!r.packs.has(n))return h("err",p(`主题未安装：${n}`,`Pack is not installed: ${n}`));let s=Date.now(),l=r.state.active,c={...r.state,active:n,auto:i?{...r.state.auto,mood:i}:r.state.auto,lockUntil:a>0?s+a*6e4:0};c.lastSlotKey=De(c,s),n!==l&&(c=We(c,{at:new Date(s).toISOString(),from:l,to:n,trigger:t.trigger??(i?`mood:${i}`:"manual"),ok:!0})),r.state=c,V=z(),ae(),ee(),v()}async function $(e){if(r.online){let a=await y.patchState(e);if(a&&a.ok===!0&&a.state){T(a);return}}let t={...r.state,...e.themeMode!==void 0?{themeMode:e.themeMode}:{},...e.wallpaperEnabled!==void 0?{wallpaperEnabled:e.wallpaperEnabled}:{},...e.wallpaperId!==void 0?{wallpaperId:e.wallpaperId}:{},...e.wallpaperOpacity!==void 0?{wallpaperOpacity:e.wallpaperOpacity}:{},auto:e.auto?{...r.state.auto,...e.auto}:r.state.auto};r.state=me(t),V=z(),ae(),ee(),v()}async function wt(e){let t=Q(e);if(!t){h("err",p(`壁纸不存在：${e}`,`Unknown wallpaper: ${e}`));return}await $({wallpaperId:e,wallpaperEnabled:!0}),h("ok",p(`已切换壁纸：${t.name}`,`Wallpaper applied: ${t.name}`))}async function $t(){await $({wallpaperId:null,wallpaperEnabled:!0});let e=L();h("ok",e?p(`已改为跟随主题：${e.name}`,`Following theme: ${e.name}`):p("已改为跟随主题","Following theme"))}function Mt(e){let t=Math.max(0,Math.min(100,Math.round(Number(e)||0)));return r.state.wallpaperOpacity!==t&&(r.state={...r.state,wallpaperOpacity:t}),oe(L(),r.state,!0),t}async function St(e){if(!r.online)return h("err",p("离线模式：无法上传壁纸","Offline: cannot upload")),!1;if(e.size>64*1024*1024)return h("err",p("文件超过 64 MB 上限","File is larger than 64 MB")),!1;r.busy=`upload:${e.name}`,v();try{let t=await e.arrayBuffer(),a=await y.upload(e.name,t,!0);return a&&a.ok===!0&&a.state?(T(a),h("ok",p(`已上传并应用壁纸：${a.wallpaper?.name??e.name}`,`Uploaded and applied: ${a.wallpaper?.name??e.name}`)),!0):(h("err",a?.error??p("上传失败，请确认文件是 JPG/PNG/WebP 图片或 MP4/WebM 视频","Upload failed")),!1)}catch{return h("err",p("读取文件失败","Failed to read the file")),!1}finally{r.busy=null,v()}}async function Lt(e){if(!r.online)return h("err",p("离线模式：无法访问壁纸市场","Offline: market is unavailable")),!1;r.busy=e,v();let t;try{t=await y.wpInstall(e,!0)}finally{r.busy=null}return t&&t.ok===!0&&t.state?(T(t),h("ok",p(`已下载并应用壁纸：${t.wallpaper?.name??e}`,`Downloaded and applied: ${t.wallpaper?.name??e}`)),!0):(h("err",t?.error??p("壁纸下载失败","Wallpaper download failed")),v(),!1)}async function Tt(e){if(!r.online)return h("err",p("离线模式：无法删除壁纸","Offline: cannot delete")),!1;let t=Q(e)?.name??e;r.busy=e,v();let a;try{a=await y.wpRemove(e)}finally{r.busy=null}return a&&a.ok===!0&&a.state?(T(a),h("ok",p(`已删除壁纸：${t}`,`Deleted: ${t}`)),!0):(h("err",a?.error??p("删除壁纸失败","Delete failed")),v(),!1)}async function Et(e){if(!r.online)return h("err",p("离线模式：无法访问市场","Offline: market is unavailable")),!1;r.busy=e,v();let t=await y.install(e);return r.busy=null,t&&t.ok===!0&&t.state?(T(t),h("ok",p(`已安装：${X(e)}`,`Installed: ${X(e)}`)),!0):(h("err",t?.error??p("安装失败","Install failed")),!1)}async function ze(e){if(!r.online)return h("err",p("离线模式：无法卸载","Offline: cannot uninstall")),!1;r.busy=e,v();let t=await y.uninstall(e);return r.busy=null,t&&t.ok===!0&&t.state?(T(t),h("ok",p(`已卸载：${X(e)}`,`Uninstalled: ${e}`)),!0):(h("err",t?.error??p("卸载失败","Uninstall failed")),!1)}async function be(e=!1){if(!r.online){r.marketError=p("离线模式：无法访问市场","Offline: market is unavailable"),v();return}r.marketLoading=!0,r.marketError=null,v();let t=await y.market(e);r.marketLoading=!1,t&&t.ok===!0&&t.index?(r.marketIndex=t.index,r.marketUrl=t.url??r.marketUrl,r.market=Pe(t.index,ht()),r.marketWallpapers=Ie(t.index,r.state.installedWallpapers),r.marketFromCache=!!t.fromCache,t.error&&(r.marketError=t.error),await Ma()):r.marketError=t?.error??p("市场索引加载失败","Failed to load the market index"),v()}async function Ma(){let e=r.marketIndex?.revoked;if(!e||e.length===0)return;let t=r.state.active;if(je(t))return;let a=r.state.installed[t];if(Ee(e,t,a))try{await ze(t)}catch{}}var he=null,ve=null,Z=null,Ve=!1;async function ft(){if(!(Ve||!r.online)){Ve=!0;try{let e=await y.getState();if(!e||e.ok!==!0||!e.state){r.online&&(r.online=!1,v());return}let t=new Map;for(let n of e.official??U)t.set(n.id,n);for(let n of e.packs??[])t.set(n.id,n);let a=e.wallpapers&&e.wallpapers.length>0?e.wallpapers:[...C];z(e.state,t,a)!==V&&T(e)}finally{Ve=!1}}}async function _e(e=Date.now()){if(!r.ready)return;let t=r.state;if(!t.auto.enabled||t.lockUntil>e)return;let a=W().map(s=>({id:s.id,tags:s.tags})),n=nt(t,a,e);if(!n)return;if(n.id===t.active){r.state={...t,lastSlotKey:n.slotKey},V=z(),ee(),r.online&&y.tick({from:t.active,to:n.id,slotKey:n.slotKey,trigger:n.trigger,reason:n.reason});return}if(r.online){let s=await y.tick({from:t.active,to:n.id,slotKey:n.slotKey,trigger:n.trigger,reason:n.reason});if(s&&s.state){T(s),h("ok",p(`已按时段/规则切换为「${X(n.id)}」`,`Auto-switched to ${X(n.id)}`));return}}let i=We({...t,active:n.id,lastSlotKey:n.slotKey},{at:new Date(e).toISOString(),from:t.active,to:n.id,trigger:`${n.trigger}:${n.reason}`,ok:!0});r.state=i,V=z(),ae(),ee(),v()}function Pt(){he!==null&&clearInterval(he),ve!==null&&clearInterval(ve),he=null,ve=null,Z&&document.removeEventListener("visibilitychange",Z),Z=null}function Sa(){Pt(),he=setInterval(()=>{document.visibilityState==="visible"&&ft()},ba),ve=setInterval(()=>{document.visibilityState==="visible"&&_e()},ka),Z=()=>{document.visibilityState==="visible"&&(ft(),_e())},document.addEventListener("visibilitychange",Z)}var ge=null;function It(){return typeof MutationObserver>"u"?()=>{}:(ge=new MutationObserver(()=>{r.ready&&Ne()}),ge.observe(document.body,{attributes:!0,attributeFilter:["data-ds-dark-theme","class"]}),()=>{ge?.disconnect(),ge=null})}async function Dt(){if(r.ready)return;let e=wa();e&&(r.state=e),r.ready=!0,bt(!0),ae(),v(),await $a(),r.online&&be(!1),Sa(),window.setTimeout(()=>{_e()},1200)}function At(){Pt(),r.ready=!1;try{document.getElementById(Oe)?.remove(),document.body.removeAttribute("data-vyra-pack")}catch{}try{A?.()}catch{}A=null,N="",Ce="",V=""}var ke=e=>({calm:p("平静","Calm"),focus:p("专注","Focus"),energetic:p("有活力","Energetic"),warm:p("温暖","Warm"),melancholy:p("沉静","Melancholy"),festive:p("节庆","Festive")})[e],Wt=e=>({morning:p("清晨","Morning"),day:p("白天","Day"),dusk:p("黄昏","Dusk"),night:p("夜晚","Night")})[e],Rt=e=>({spring:p("春","Spring"),summer:p("夏","Summer"),autumn:p("秋","Autumn"),winter:p("冬","Winter")})[e],Vt=e=>({mood:p("跟随心情","Follow mood"),time:p("跟随时段","Follow time of day"),season:p("跟随季节","Follow season"),interval:p("周期轮换","Rotate on interval")})[e],Ot=e=>({system:p("跟随系统","System"),light:p("浅色","Light"),dark:p("深色","Dark")})[e];var re="theme",R="all";function o(e){return String(e??"").replace(/[&<>"']/g,t=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[t])}function Ct(e){let t=new Date(e);return`${String(t.getHours()).padStart(2,"0")}:${String(t.getMinutes()).padStart(2,"0")}`}function La(e){let t=new Date(e);return Number.isNaN(t.getTime())?e:`${String(t.getMonth()+1).padStart(2,"0")}-${String(t.getDate()).padStart(2,"0")} ${Ct(t.getTime())}`}function F(e){return`url(&quot;${o(e)}&quot;)`}function Ut(e,t){return`<span class="vyra-swatch" aria-hidden="true"><i style="background:${o(t)}"></i><i style="background:${o(e)}"></i></span>`}function Ta(e){let t=e.preview;return t?Ut(t.light.bg,t.dark.bg):Ut("var(--dsw-alias-bg-layer-2)","var(--dsw-alias-bg-base)")}function ie(e){return e?.preview?`background:linear-gradient(160deg, ${o(e.preview.top)}, ${o(e.preview.bottom)})`:""}function _t(e){return e?r.packs.get(e)?.name??e:""}function we(){return r.marketError?r.market&&r.marketFromCache?"刷新失败，正在使用上次获取的市场索引":"官方市场暂时连不上（网络受限，或市场索引还没发布）。已安装的主题和壁纸不受影响，稍后点「刷新」重试。":""}function Ea(e,t){let a=te(e),n=I(a),i=n?`background-image:${F(n)};background-size:cover;background-position:center`:`background:linear-gradient(135deg, ${o(e.tokens.bgL)} 50%, ${o(e.tokens.bgD)} 50%)`;return`<button type="button" class="vyra-pack-tile${t?" is-active":""}" data-action="apply" data-id="${o(e.id)}" title="${o(e.id)} · ${o(e.description??"")}" style="${i}">
    <span class="vyra-pack-tile-shade"></span>
    <span class="vyra-pack-tile-body">
      <span class="vyra-pack-tile-head"><span class="vyra-pack-tile-glyph" style="color:${o(e.tokens.accentL)}">${o(e.glyph??"")}</span><span class="vyra-pack-name">${o(e.name)}${t?" ✓":""}</span></span>
      <span class="vyra-pack-tile-poem">${o(e.poem??"")}</span>
      <span class="vyra-pack-tile-meta">${o(e.tags.mood.slice(0,3).map(ke).join(" · "))}</span>
    </span>
  </button>`}function Pa(){if(r.marketLoading&&!r.market)return'<div class="vyra-note">正在获取官方市场索引…</div>';if(r.marketError&&!r.market)return`<div class="vyra-note vyra-err">${o(we())}</div>`;if(!r.market||r.market.length===0)return'<div class="vyra-note">暂无市场数据。点「刷新」获取。</div>';let e=r.busy;return`<div>${r.market.map(a=>{let n;if(a.status==="revoked")n='<span class="vyra-note vyra-err">已撤回</span>';else if(a.status==="installed")n=je(a.id)?'<span class="vyra-note">内置</span>':`<button type="button" class="vyra-btn" data-action="uninstall" data-id="${o(a.id)}" ${e?"disabled":""}>卸载</button>`;else{let s=a.status==="update-available"&&a.installedVersion?`更新 ${a.installedVersion} → ${a.version}`:"安装";n=`<button type="button" class="vyra-btn is-on" data-action="install" data-id="${o(a.id)}" ${e===a.id?"disabled":""}>${e===a.id?"安装中…":o(s)}</button>`}let i=a.status==="installed"&&a.installedVersion?` v${o(a.installedVersion)}`:` v${o(a.version)}`;return`<div class="vyra-market-row">
      ${Ta(a)}
      <span class="vyra-grow">
        <span class="vyra-pack-name" style="display:block">${o(a.name)} <span class="vyra-sub">${o(a.nameEn??"")}${i}</span></span>
        <span class="vyra-pack-meta" style="display:block">${o(a.poem??"")} · ${(a.size/1024).toFixed(1)} KB · ${o(a.license??"MIT")}</span>
      </span>
      ${n}
    </div>`}).join("")}</div>${r.marketError?`<div class="vyra-note vyra-err" style="margin-top:6px">${o(we())}</div>`:""}`}function Ia(){let e=r.state,t=O(),a=W(),n=te(t),i=I(n);return`<div class="vyra-card">
      <div class="vyra-current">
        <div class="vyra-glyph" style="background:${o(t?.tokens.bgL??"var(--dsw-alias-bg-layer-2)")};color:${o(t?.tokens.txL??"inherit")}">${o(t?.glyph??"主")}</div>
        <div class="vyra-grow">
          <div><b>${o(t?.name??e.active)}</b> <span class="vyra-sub">${o(t?.nameEn??"")} · ${o(t?.id??"")}</span></div>
          <div class="vyra-poem">${o(t?.poem??"")}</div>
          <div class="vyra-chips">${(t?.tags.mood??[]).map(s=>`<span class="vyra-chip">${o(ke(s))}</span>`).join("")}${n?`<span class="vyra-chip">推荐壁纸 · ${o(n.name)}</span>`:""}</div>
        </div>
        ${n?`<span class="vyra-mini-thumb" style="${i?`background-image:${F(i)}`:ie(n)}" aria-hidden="true"></span>`:""}
      </div>
      <div class="vyra-row">
        <span class="vyra-lab">外观</span>
        <div class="vyra-seg">${["system","light","dark"].map(s=>`<button type="button" data-action="mode" data-mode="${s}" class="${e.themeMode===s?"is-on":""}">${o(Ot(s))}</button>`).join("")}</div>
        <span class="vyra-note">换主题会自动带上它推荐的壁纸（若壁纸设为「跟随主题」）</span>
      </div>
    </div>

    <div>
      <div class="vyra-h">主题包 <span class="vyra-sub">点一下立即换肤，壁纸跟随主题联动</span></div>
      <div class="vyra-grid-tiles">${a.map(s=>Ea(s,s.id===e.active)).join("")}</div>
    </div>

    <div class="vyra-card">
      <div class="vyra-head">
        <div class="vyra-h" style="margin:0">官方主题市场</div>
        <div style="display:flex;gap:8px;align-items:center">
          ${r.marketFromCache?'<span class="vyra-note">缓存</span>':""}
          <button type="button" class="vyra-btn" data-action="market-refresh"${r.marketLoading?" disabled":""}>${r.marketLoading?"加载中…":"刷新"}</button>
        </div>
      </div>
      <div style="margin-top:10px">${Pa()}</div>
    </div>`}function Da(e){let t=r.state,a=t.wallpaperEnabled&&(t.wallpaperId===e.id||!t.wallpaperId&&L()?.id===e.id),n=I(e);return`<button type="button" class="vyra-wall-card${a?" is-active":""}" data-action="wp-apply" data-id="${o(e.id)}" title="${o(e.name)}${e.poem?` · ${o(e.poem)}`:""}">
    <span class="vyra-wall-face" style="${n?`background-image:${F(n)}`:ie(e)}">
      ${a?'<span class="vyra-wall-check">✓</span>':""}
      ${e.kind==="video"?'<span class="vyra-wall-badge">▶ 视频</span>':""}
      <span class="vyra-wall-caption"><b>${o(e.name)}</b><span>${o(e.poem??"")}</span></span>
    </span>
  </button>`}function Aa(e){let t=r.state,a=t.wallpaperEnabled&&t.wallpaperId===e.id,n=I(e),i=e.kind==="video"?`${ie(e)};display:flex;align-items:center;justify-content:center`:n?`background-image:${F(n)};background-size:cover;background-position:center`:ie(e),s=r.busy===e.id;return`<div class="vyra-user-card${a?" is-active":""}">
    <button type="button" class="vyra-wall-card" data-action="wp-apply" data-id="${o(e.id)}" title="${o(e.name)}">
      <span class="vyra-wall-face" style="${i}">
        ${e.kind==="video"?'<span class="vyra-wall-play">▶</span>':""}
        ${a?'<span class="vyra-wall-check">✓</span>':""}
        <span class="vyra-wall-badge">${e.kind==="video"?`视频${e.duration?` · ${e.duration}s`:""}`:"图片"}${e.size?` · ${(e.size/1024/1024).toFixed(1)} MB`:""}</span>
        <span class="vyra-wall-caption"><b>${o(e.name)}</b><span>我的上传</span></span>
      </span>
    </button>
    <button type="button" class="vyra-btn vyra-wall-del" data-action="wp-remove" data-id="${o(e.id)}"${s?" disabled":""}>删除</button>
  </div>`}function Wa(e){let t=r.state,a=r.busy===e.id,n=e.status==="installed",i=n?yt(e.id):void 0,s=n&&t.wallpaperEnabled&&t.wallpaperId===e.id,l=n?I(i):vt({url:e.url,thumb:e.thumb}),c=l?`background-image:${F(l)};background-size:cover;background-position:center`:`background:linear-gradient(160deg, ${o(e.preview?.top??"#888")}, ${o(e.preview?.bottom??"#ccc")})`,d;return e.status==="revoked"?d='<span class="vyra-note vyra-err">已撤回</span>':n?d=`<div class="vyra-wall-actions">
      <button type="button" class="vyra-btn${s?" is-on":""}" data-action="wp-apply" data-id="${o(e.id)}"${s?" disabled":""}>${s?"使用中":"应用"}</button>
      <button type="button" class="vyra-btn" data-action="wp-remove" data-id="${o(e.id)}"${a?" disabled":""}>删除</button>
    </div>`:d=`<button type="button" class="vyra-btn is-on" data-action="wp-install" data-id="${o(e.id)}"${a?" disabled":""}>${a?"下载中…":"下载并应用"}</button>`,`<div class="vyra-market-wall${s?" is-active":""}" data-id="${o(e.id)}">
    <span class="vyra-market-wall-face" style="${c}">
      ${e.kind==="video"?`<span class="vyra-wall-badge">▶ 视频${e.duration?` · ${e.duration}s`:""}</span>`:""}
      ${s?'<span class="vyra-wall-check">✓</span>':""}
    </span>
    <span class="vyra-grow">
      <span class="vyra-pack-name" style="display:block">${o(e.name)} <span class="vyra-sub">${o(e.poem??"")}</span></span>
      <span class="vyra-pack-meta" style="display:block">${o(_t(e.theme))} · ${(e.size/1024).toFixed(1)} KB${n?` · v${o(e.installedVersion??e.version)}`:""}</span>
    </span>
    ${d}
  </div>`}function Ra(){if(!r.online)return'<div class="vyra-note">离线模式：壁纸市场需要连接宿主后才能下载。</div>';if(r.marketLoading&&!r.marketWallpapers)return'<div class="vyra-note">正在获取壁纸市场…</div>';if(r.marketError&&!r.marketWallpapers)return`<div class="vyra-note vyra-err">${o(we())}</div>`;let e=r.marketWallpapers??[];return e.length===0?'<div class="vyra-note">壁纸市场暂无内容。点「刷新」获取。</div>':`<div class="vyra-market-wall-list">${e.map(Wa).join("")}</div>${r.marketError?`<div class="vyra-note vyra-err" style="margin-top:6px">${o(we())}</div>`:""}`}function xe(e,t,a){return`<button type="button" class="vyra-chip-btn${R===e?" is-on":""}" data-action="wfilter" data-filter="${e}">${o(t)}${a!==void 0?` ${a}`:""}</button>`}function Va(){let e=r.state,t=L(),a=I(t),n=e.wallpaperEnabled,i=e.wallpaperId===null,s=r.wallpapers.filter(g=>g.source==="builtin"),l=r.wallpapers.filter(g=>g.source==="user"),c=r.marketWallpapers?.length??r.marketIndex?.wallpapers?.length??0,d=!!(r.busy&&r.busy.startsWith("upload:")),f=n?i?t?`跟随主题推荐：${t.name}`:"跟随主题（当前主题暂无推荐壁纸）":`固定壁纸：${t?.name??e.wallpaperId??""}`:"壁纸已关闭",w=R==="all"||R==="builtin",k=R==="all"||R==="user",m=R==="all"||R==="market";return`<div class="vyra-card">
      <div class="vyra-current">
        <span class="vyra-wp-now" style="${a?`background-image:${F(a)}`:t?ie(t):"background:var(--dsw-alias-bg-layer-2)"}" aria-hidden="true"></span>
        <div class="vyra-grow">
          <div><b>${n?o(t?.name??"未选择壁纸"):"壁纸已关闭"}</b> <span class="vyra-sub">${o(f)}</span></div>
          <div class="vyra-poem">${n&&t?.poem?o(t.poem):n?t?.kind==="video"?"视频壁纸 · 循环播放":"":"打开壁纸后，主题的推荐壁纸会作为桌面背景出现"}</div>
          <div class="vyra-chips">${t?.theme?`<span class="vyra-chip">推荐主题 · ${o(_t(t.theme))}</span>`:""}${t?.kind==="video"?'<span class="vyra-chip">动态视频</span>':""}${t?.license?`<span class="vyra-chip">${o(t.license)}</span>`:""}</div>
        </div>
      </div>
      <div class="vyra-row">
        <span class="vyra-lab">壁纸</span>
        <button type="button" class="vyra-btn${n?" is-on":""}" data-action="wallpaper-toggle">${n?"已开启":"已关闭"}</button>
        <button type="button" class="vyra-btn${n&&i?" is-on":""}" data-action="wp-follow" title="换主题时自动换成该主题推荐的壁纸">跟随主题</button>
        <span class="vyra-note">${n&&i?"当前跟随主题推荐":"点「跟随主题」可恢复联动"}</span>
      </div>
      <div class="vyra-row">
        <span class="vyra-lab">壁纸透明度</span>
        <input type="range" class="vyra-range" min="0" max="100" step="2" value="${e.wallpaperOpacity}" data-action="wp-opacity" aria-label="壁纸透明度"/>
        <span class="vyra-note vyra-opacity-val">${e.wallpaperOpacity}%</span>
        <span class="vyra-note">数值越大壁纸越清晰；0% 只保留当前主题底色</span>
      </div>
      <div class="vyra-row">
        <span class="vyra-lab">上传壁纸</span>
        <label class="vyra-btn is-on vyra-upload-btn">${d?"上传中…":"选择图片或视频…"}
          <input type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/webm" data-action="wp-upload" hidden${d?" disabled":""}/>
        </label>
        <span class="vyra-note">支持 JPG / PNG / WebP（≤ 24 MB）或 MP4 / WebM（≤ 64 MB），上传后立即应用，只保存在本机</span>
      </div>
    </div>

    <div class="vyra-filter-row">
      ${xe("all","全部")}
      ${xe("builtin","内置壁纸",s.length)}
      ${xe("user","我的上传",l.length)}
      ${xe("market","壁纸市场",c)}
    </div>

    ${w?`<div>
      <div class="vyra-h">内置壁纸 <span class="vyra-sub">Vyra 画室原创 · CC0-1.0 · 离线可用</span></div>
      <div class="vyra-wall-grid">${s.map(Da).join("")}</div>
    </div>`:""}

    ${k?`<div>
      <div class="vyra-h">我的上传 <span class="vyra-sub">${l.length>0?`${l.length} 张 · 保存在本机数据目录`:""}</span></div>
      ${l.length>0?`<div class="vyra-wall-grid">${l.map(Aa).join("")}</div>`:'<div class="vyra-empty">还没有上传过壁纸。点上面的「选择图片或视频…」，挑一张喜欢的照片或一段视频，立刻变成你的专属桌面。</div>'}
    </div>`:""}

    ${m?`<div class="vyra-card">
      <div class="vyra-head">
        <div class="vyra-h" style="margin:0">壁纸市场 <span class="vyra-sub">下载后保存到本机，可随时删除</span></div>
        <div style="display:flex;gap:8px;align-items:center">
          ${r.marketFromCache?'<span class="vyra-note">缓存</span>':""}
          <button type="button" class="vyra-btn" data-action="market-refresh"${r.marketLoading?" disabled":""}>${r.marketLoading?"加载中…":"刷新"}</button>
        </div>
      </div>
      <div style="margin-top:10px">${Ra()}</div>
    </div>`:""}`}function Oa(){let e=r.state,t=new Date;return`<div class="vyra-card">
      <div class="vyra-row">
        <span class="vyra-lab">自动切换</span>
        <button type="button" class="vyra-btn${e.auto.enabled?" is-on":""}" data-action="auto-toggle">${e.auto.enabled?"已开启":"已关闭"}</button>
        <span class="vyra-note">现在：${o(Wt(ce(t)))} · ${o(Rt(de(t)))}${e.lockUntil>Date.now()?` · 手动锁定至 ${Ct(e.lockUntil)}`:""}</span>
      </div>
      <div class="vyra-row">
        <span class="vyra-lab">心情</span>
        <select class="vyra-select" data-action="auto-mood">
          <option value="">不限</option>
          ${_.map(a=>`<option value="${a}"${e.auto.mood===a?" selected":""}>${o(ke(a))}</option>`).join("")}
        </select>
        <span class="vyra-note">选一个心情会立刻切一套匹配的主题，并持续生效；壁纸若为「跟随主题」会一起换成推荐壁纸</span>
      </div>
      <div class="vyra-row">
        <span class="vyra-lab">触发源</span>
        ${j.map(a=>`<label style="display:inline-flex;gap:4px;align-items:center;cursor:pointer"><input type="checkbox" data-action="auto-trigger" data-trigger="${a}"${e.auto.triggers.includes(a)?" checked":""}/>${o(Vt(a))}</label>`).join("")}
      </div>
      <div class="vyra-row">
        <span class="vyra-lab">轮换周期</span>
        <select class="vyra-select" data-action="auto-interval"${e.auto.triggers.includes("interval")?"":" disabled"}>
          ${le.map(a=>`<option value="${a}"${e.auto.intervalMinutes===a?" selected":""}>${a} 分钟</option>`).join("")}
        </select>
        <span class="vyra-lab" style="min-width:0">避开最近</span>
        <select class="vyra-select" data-action="auto-avoid">
          ${[0,1,2,3,5,8].map(a=>`<option value="${a}"${e.auto.avoidRecent===a?" selected":""}>${a}</option>`).join("")}
        </select>
        <span class="vyra-note">套</span>
      </div>
      ${e.history.length>0?`<ul class="vyra-history">${e.history.slice(-5).reverse().map(a=>`<li>${o(La(a.at))} · ${o(a.from)} → ${o(a.to)} · ${o(a.trigger)}</li>`).join("")}</ul>`:""}
    </div>

    <div class="vyra-card vyra-care-card">
      <div class="vyra-h">情绪关怀 · 内置技能 dsh-vyra-mood-care</div>
      <div class="vyra-note" style="line-height:1.7">在对话里跟 Agent 说说今天的心情（比如「今天好累」「刚被骂了，好委屈」或者「我面试过了！」），Agent 会先接住你的情绪，再自动把主题和壁纸换成对应的那一套：<br/>难过低落 → 竹青 · 竹影清风　｜　焦虑压力 → 天青 · 天青烟雨　｜　疲惫 → 琥珀 · 琥珀光阴　｜　生气 → 黛蓝 · 远山黛　｜　开心 → 落霞 · 落霞孤鹜　｜　平静 → 青莲 · 青莲月雾　｜　庆祝 → 朱砂 · 江花日出　｜　清晨 → 草色 · 草色烟光</div>
    </div>`}function Fe(e,t,a){return`<button type="button" role="tab" class="vyra-tab${re===e?" is-on":""}" aria-selected="${re===e}" data-action="tab" data-tab="${e}">${o(t)}${a?` <span class="vyra-tab-badge">${o(a)}</span>`:""}</button>`}function $e(e){let t=W(),a=r.wallpapers.length,n=r.notice&&Date.now()-r.notice.at<6e3?`<div class="vyra-note ${r.notice.kind==="err"?"vyra-err":"vyra-ok"}">${o(r.notice.text)}</div>`:"",i=re==="theme"?Ia():re==="wall"?Va():Oa();e.innerHTML=`<div class="vyra-settings">
    <div class="vyra-head">
      <div>
        <h3 class="vyra-title">主题与壁纸</h3>
        <div class="vyra-sub">Vyra 主题壁纸商店 · v${o(r.appVersion)} · ${r.online?"已连接宿主":"离线（仅内置主题与壁纸）"}</div>
      </div>
      <span class="vyra-pill">${t.length} 套主题 · ${a} 张壁纸</span>
    </div>
    ${n}
    <div class="vyra-tabs" role="tablist">${Fe("theme","主题",String(t.length))}${Fe("wall","壁纸",String(a))}${Fe("auto","自动切换")}</div>
    ${i}
    <div class="vyra-note">主题包是纯数据（pack.json），15 套官方配色迁移自 dsh-bloom-theme（MIT）；壁纸为 Vyra 画室原创 AI 绘作（CC0-1.0），不含第三方图片。</div>
  </div>`}function Ua(e){e.onclick=t=>{let a=t.target?.closest?.("[data-action]");if(!a||!e.contains(a))return;let n=a.dataset.id;switch(a.dataset.action){case"tab":a.dataset.tab&&(re=a.dataset.tab,$e(e));break;case"wfilter":a.dataset.filter&&(R=a.dataset.filter,$e(e));break;case"apply":n&&ne(n,{trigger:"manual"});break;case"mode":a.dataset.mode&&$({themeMode:a.dataset.mode});break;case"wallpaper-toggle":$({wallpaperEnabled:!r.state.wallpaperEnabled});break;case"wp-follow":$t();break;case"wp-apply":n&&wt(n);break;case"wp-remove":n&&Tt(n);break;case"wp-install":n&&Lt(n);break;case"auto-toggle":$({auto:{enabled:!r.state.auto.enabled}});break;case"market-refresh":be(!0);break;case"install":n&&Et(n);break;case"uninstall":n&&ze(n);break;default:break}},e.oninput=t=>{let a=t.target;if(a?.dataset?.action!=="wp-opacity")return;let n=Mt(Number(a.value)),i=e.querySelector(".vyra-opacity-val");i&&(i.textContent=`${n}%`)},e.onchange=t=>{let a=t.target,n=a?.dataset?.action;if(!(!a||!n))if(n==="wp-opacity")$({wallpaperOpacity:Number(a.value)});else if(n==="wp-upload"){let i=a,s=i.files?.[0];i.value="",s&&St(s)}else if(n==="auto-mood"){let i=a.value;i?ne(`mood:${i}`,{}):$({auto:{mood:null}})}else if(n==="auto-trigger"){let i=a.dataset.trigger,s=new Set(r.state.auto.triggers);a.checked?s.add(i):s.delete(i),$({auto:{triggers:j.filter(l=>s.has(l))}})}else n==="auto-interval"?$({auto:{intervalMinutes:Number(a.value)}}):n==="auto-avoid"&&$({auto:{avoidRecent:Number(a.value)}})}}function jt(e){return function(){let a=e.useRef(null);return e.useEffect(()=>{let n=a.current;if(!n)return;Ua(n),$e(n);let i=ye(()=>$e(n));return r.online&&!r.marketIndex&&!r.marketLoading&&be(!1),i},[]),e.createElement("div",{ref:a,className:"vyra-settings-root"})}}function zt(e){return`background:linear-gradient(135deg, ${o(e.tokens.bgL)} 50%, ${o(e.tokens.bgD)} 50%)`}function Nt(e){let t=te(r.packs.get(e)),a=I(t);if(a)return`background-image:url(&quot;${o(a)}&quot;);background-size:cover;background-position:center`;let n=r.packs.get(e);return n?zt(n):""}function Ca(e,t){let a=O(),n=L(),i=W(),s=n?Nt(a?.id??""):a?zt(a):"";e.innerHTML=`<button type="button" class="vyra-switcher-btn" data-vyra-action="toggle" title="${o(p("切换主题与壁纸（Vyra 主题壁纸商店）"))}">
      <span class="vyra-switcher-dot" style="${s}">${n?"":o(a?.glyph??"")}</span>
      <span>${o(a?.name??"")}</span>
    </button>${t?`<div class="vyra-switcher-panel" role="menu">
      <div class="vyra-switcher-grid">${i.map(l=>`<button type="button" class="vyra-switcher-cell${l.id===r.state.active?" is-active":""}" data-vyra-action="pick" data-id="${o(l.id)}" title="${o(l.name)}${l.poem?` · ${o(l.poem)}`:""}">
          <span class="vyra-switcher-swatch" style="${Nt(l.id)};border-color:${o(l.tokens.accentL)}"></span>
          <span>${o(l.name)}</span>
        </button>`).join("")}</div>
      <div class="vyra-switcher-foot"><span>壁纸、上传与自动切换：设置 › 主题与壁纸</span></div>
    </div>`:""}`}function Ft(e){return function(){let a=e.useRef(null);return e.useEffect(()=>{let n=a.current;if(!n)return;let i=!1,s=()=>Ca(n,i);n.onclick=d=>{let f=d.target?.closest?.("[data-vyra-action]");if(!f||!n.contains(f))return;let w=f.dataset.vyraAction;w==="toggle"?(i=!i,s()):w==="pick"&&f.dataset.id&&(i=!1,ne(f.dataset.id,{trigger:"manual"}),s())};let l=d=>{i&&!n.contains(d.target)&&(i=!1,s())};document.addEventListener("click",l,!0),s();let c=ye(s);return()=>{c(),document.removeEventListener("click",l,!0)}},[]),e.createElement("div",{ref:a,className:"vyra-switcher"})}}var _a=globalThis,He=_a.__ModuleLoader__;He&&typeof He.load=="function"&&He.load({id:E,factory:e=>{let t=e("react"),a=jt(t),n=Ft(t),i={};return Object.defineProperty(i,Symbol.toStringTag,{value:"Module"}),i.inject=["slots"],i.apply=s=>{if(typeof document>"u")return;let l=document.createElement("style");l.id="vyra-theme-ui-css",l.textContent=`${Be}
${Ye}`,document.head.appendChild(l);let c=qe(),d=()=>{Dt();let f=It();return()=>{f(),c(),At(),l.remove()}};if(typeof s.effect=="function"?s.effect(d,`${E}: engine`):d(),s.inject?.(["theme"],f=>{let w=f?.theme;if(!w||typeof w.overrideTokens!="function")return;let k=()=>xt(w);typeof f.effect=="function"?f.effect(k,`${E}: host tokens`):k()}),typeof s.on=="function"){let f=()=>{r.ready&&Ne()};typeof s.effect=="function"?s.effect(()=>s.on?.("theme/change",f),`${E}: theme change`):s.on("theme/change",f)}s.slots?.inject("settings.section",()=>s.slots.register({name:"settings.section",id:`${E}.theme`,order:55,label:()=>p("主题与壁纸","Theme & Wallpaper")},a)),s.slots?.inject("conversation.session.header.utilities",()=>s.slots.register({name:"conversation.session.header.utilities",id:`${E}.switcher`,order:100,label:"Vyra"},n))},i}});})();
