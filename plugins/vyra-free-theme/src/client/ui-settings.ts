/**
 * Settings section ("主题与壁纸"): four Chinese tabs —
 *   主题  ·  壁纸（内置 / 我的上传 / 壁纸市场）  ·  开机动画  ·  自动切换
 * Rendered as plain DOM inside a React host element (no JSX, no state library):
 * every store change re-renders the innerHTML and events are handled by
 * delegation on the root node.
 */
import { AUTO_TRIGGERS, INTERVAL_MINUTES, MOODS, type AutoTrigger, type PackManifest, type VyraState, type WallpaperMeta } from '../shared/types.js'
import { AUTO_THEME_ID, NATIVE_PACK, NATIVE_PACK_ID } from '../shared/packs.js'
import { hueName, packHue } from '../shared/palette.js'
import { periodOf, seasonOf } from '../shared/rules.js'
import type { WallpaperMarketRow } from '../shared/market.js'
import { L } from './lang.js'
import { modeLabel, moodLabel, seasonLabel, timeLabel, triggerLabel } from './labels.js'
import {
  bootAnimationNeedsDownload,
  currentPack,
  currentWallpaper,
  followThemeWallpaper,
  installMarketWallpaper,
  isWallpaperSelected,
  isWallpaperTakeoverOn,
  loadMarket,
  localMarketWallpaper,
  marketAssetUrl,
  orderedPacks,
  patch,
  previewWallpaperOpacity,
  removeWallpaperById,
  snap,
  subscribe,
  switchTo,
  toggleWallpaperSelection,
  updateWallpaperTags,
  uploadWallpaper,
  wallpaperById,
  wallpaperForPack,
  wallpaperThumbUrl,
} from './store.js'
import { previewBootAnimation } from './boot-animation.js'

type SettingsTab = 'theme' | 'wall' | 'boot' | 'auto'
type WallFilter = 'all' | 'builtin' | 'dynamic' | 'user' | 'market'

// Module-level UI state: survives re-renders (settings page is a singleton).
let activeTab: SettingsTab = 'theme'
let wallFilter: WallFilter = 'all'

export function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] as string))
}

function hhmm(ts: number): string {
  const d = new Date(ts)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function shortTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${hhmm(d.getTime())}`
}

function cssUrl(url: string): string {
  return `url(&quot;${esc(url)}&quot;)`
}

function formatSize(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${(bytes / 1024).toFixed(1)} KB`
}

function swatch(light: string, dark: string): string {
  return `<span class="vyra-swatch" aria-hidden="true"><i style="background:${esc(dark)}"></i><i style="background:${esc(light)}"></i></span>`
}

function packSwatch(pack: PackManifest): string {
  return swatch(pack.tokens.bgL, pack.tokens.bgD).replace('<span class="vyra-swatch"', `<span class="vyra-swatch" style="border-color:${esc(pack.tokens.accentL)}55"`)
}

function previewBg(wp: WallpaperMeta | undefined): string {
  if (wp?.preview) return `background:linear-gradient(160deg, ${esc(wp.preview.top)}, ${esc(wp.preview.bottom)})`
  return ''
}

function themeName(id: string | undefined): string {
  if (!id) return ''
  return snap.packs.get(id)?.name ?? id
}

/**
 * Raw market errors carry the three candidate URLs and fetch internals — not
 * something to show in a settings panel. Keep the panel copy human and short.
 */
function marketErrorText(): string {
  if (!snap.marketError) return ''
  if (snap.market && snap.marketFromCache) return '刷新失败，正在使用上次获取的市场索引'
  return '官方市场暂时连不上（网络受限，或市场索引还没发布）。已安装的主题和壁纸不受影响，稍后点「刷新」重试。'
}

// ── 主题 tab ──────────────────────────────────────────────────────────────

function packTile(pack: PackManifest, active: boolean): string {
  const wp = wallpaperForPack(pack)
  const thumb = wallpaperThumbUrl(wp)
  const bg = thumb
    ? `background-image:${cssUrl(thumb)};background-size:cover;background-position:center`
    : `background:linear-gradient(135deg, ${esc(pack.tokens.bgL)} 50%, ${esc(pack.tokens.bgD)} 50%)`
  return `<button type="button" class="vyra-pack-tile${active ? ' is-active' : ''}" data-action="apply" data-id="${esc(pack.id)}" title="${esc(pack.id)} · ${esc(pack.description ?? '')}" style="${bg}">
    <span class="vyra-pack-tile-shade"></span>
    <span class="vyra-pack-tile-body">
      <span class="vyra-pack-tile-head"><span class="vyra-pack-tile-glyph" style="color:${esc(pack.tokens.accentL)}">${esc(pack.glyph ?? '')}</span><span class="vyra-pack-name">${esc(pack.name)}${active ? ' ✓' : ''}</span></span>
      <span class="vyra-pack-tile-poem">${esc(pack.poem ?? '')}</span>
      <span class="vyra-pack-tile-meta">${esc(pack.tags.mood.slice(0, 3).map(moodLabel).join(' · '))}</span>
    </span>
  </button>`
}

function nativeTile(active: boolean): string {
  return `<button type="button" class="vyra-pack-tile vyra-mode-tile${active ? ' is-active' : ''}" data-action="apply" data-id="${NATIVE_PACK_ID}" title="官方原版 · 回到 DSH 原生界面" style="background:linear-gradient(135deg, #f3f4f6 0%, #dfe3ea 50%, #4d6bfe 100%)">
    <span class="vyra-pack-tile-shade"></span>
    <span class="vyra-pack-tile-body">
      <span class="vyra-pack-tile-head"><span class="vyra-pack-tile-glyph" style="color:#fff">原</span><span class="vyra-pack-name">官方原版${active ? ' ✓' : ''}</span></span>
      <span class="vyra-pack-tile-poem">${esc(NATIVE_PACK.poem ?? '')}</span>
      <span class="vyra-pack-tile-meta">DSH Native · 不染色 · 不叠加壁纸</span>
    </span>
  </button>`
}

function autoTile(active: boolean): string {
  const dyn = snap.dynamicPack
  const hue = packHue(dyn)
  return `<button type="button" class="vyra-pack-tile vyra-mode-tile${active ? ' is-active' : ''}" data-action="apply" data-id="${AUTO_THEME_ID}" title="跟随壁纸 · 按当前壁纸配色自动换主题" style="background:linear-gradient(135deg, ${esc(dyn.tokens.bgL)} 0%, ${esc(dyn.tokens.bgD)} 55%, ${esc(dyn.tokens.accentL)} 100%)">
    <span class="vyra-pack-tile-shade"></span>
    <span class="vyra-pack-tile-body">
      <span class="vyra-pack-tile-head"><span class="vyra-pack-tile-glyph" style="color:${esc(dyn.tokens.accentL)}">随</span><span class="vyra-pack-name">跟随壁纸${active ? ' ✓' : ''}</span></span>
      <span class="vyra-pack-tile-poem">${esc(dyn.poem ?? '取壁纸一隅，染满窗颜色')}</span>
      <span class="vyra-pack-tile-meta">${hue !== null ? `当前取色 · ${esc(hueName(hue))} H${Math.round(hue)}°` : '按当前壁纸配色自动生成'}</span>
    </span>
  </button>`
}

function themeTab(): string {
  const st = snap.state
  const isNative = st.active === NATIVE_PACK_ID
  const isAuto = st.active === AUTO_THEME_ID
  const pack = currentPack()
  const packs = orderedPacks()
  const wpForCard = isAuto ? currentWallpaper() : isNative ? undefined : wallpaperForPack(pack)
  const recThumb = wallpaperThumbUrl(wpForCard)
  const hue = isAuto ? packHue(pack) : null
  const glyphStyle = isNative
    ? 'background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)'
    : `background:${esc(pack?.tokens.bgL ?? 'var(--dsw-alias-bg-layer-2)')};color:${esc(pack?.tokens.txL ?? 'inherit')}`
  const chips = isNative
    ? '<span class="vyra-chip">DSH 原生外观</span><span class="vyra-chip">不染色 · 不叠加壁纸</span>'
    : isAuto
      ? `<span class="vyra-chip">跟随壁纸取色</span>${hue !== null ? `<span class="vyra-chip">${esc(hueName(hue))} · 主色相 ${Math.round(hue)}°</span>` : ''}${wpForCard ? `<span class="vyra-chip">当前壁纸 · ${esc(wpForCard.name)}</span>` : ''}`
      : `${(pack?.tags.mood ?? []).map(m => `<span class="vyra-chip">${esc(moodLabel(m))}</span>`).join('')}${wpForCard ? `<span class="vyra-chip">推荐壁纸 · ${esc(wpForCard.name)}</span>` : ''}`
  const modeNote = isNative
    ? '官方原版 = 不覆盖 DSH 配色、不叠加壁纸；切回任意主题会恢复你的壁纸设置'
    : '换主题会自动带上它推荐的壁纸（若壁纸设为「跟随主题」）'
  return `<div class="vyra-card">
      <div class="vyra-current">
        <div class="vyra-glyph" style="${glyphStyle}">${esc(isNative ? '原' : isAuto ? '随' : pack?.glyph ?? '主')}</div>
        <div class="vyra-grow">
          <div><b>${esc(isAuto ? '跟随壁纸' : isNative ? NATIVE_PACK.name : pack?.name ?? st.active)}</b> <span class="vyra-sub">${esc(isNative ? NATIVE_PACK.nameEn ?? '' : isAuto ? 'Wallpaper Synced' : pack?.nameEn ?? '')} · ${esc(pack?.id ?? st.active)}</span></div>
          <div class="vyra-poem">${esc(pack?.poem ?? '')}</div>
          <div class="vyra-chips">${chips}</div>
        </div>
        ${wpForCard ? `<span class="vyra-mini-thumb" style="${recThumb ? `background-image:${cssUrl(recThumb)}` : previewBg(wpForCard)}" aria-hidden="true"></span>` : ''}
      </div>
      <div class="vyra-row">
        <span class="vyra-lab">外观</span>
        <div class="vyra-seg">${(['system', 'light', 'dark'] as const).map(m => `<button type="button" data-action="mode" data-mode="${m}" class="${st.themeMode === m ? 'is-on' : ''}">${esc(modeLabel(m))}</button>`).join('')}</div>
        <span class="vyra-note">${esc(modeNote)}</span>
      </div>
    </div>

    <div>
      <div class="vyra-h">主题模式 <span class="vyra-sub">想回到 DSH 原样，或让主题自动跟着壁纸颜色走</span></div>
      <div class="vyra-mode-grid">${nativeTile(isNative)}${autoTile(isAuto)}</div>
    </div>

    <div>
      <div class="vyra-h">精选主题 <span class="vyra-sub">4 套 · 每套都有专属的按钮、菜单、标签页与弹窗交互</span></div>
      <div class="vyra-grid-tiles">${packs.map(p => packTile(p, p.id === st.active)).join('')}</div>
    </div>`
}

// ── 壁纸 tab ──────────────────────────────────────────────────────────────

function wallCard(wp: WallpaperMeta): string {
  const active = isWallpaperSelected(wp.id)
  const thumb = wallpaperThumbUrl(wp)
  return `<button type="button" class="vyra-wall-card${active ? ' is-active' : ''}" data-action="wp-apply" data-id="${esc(wp.id)}" title="${esc(wp.name)}${wp.poem ? ` · ${esc(wp.poem)}` : ''}">
    <span class="vyra-wall-face" style="${thumb ? `background-image:${cssUrl(thumb)}` : previewBg(wp)}">
      ${active ? '<span class="vyra-wall-check">✓</span>' : ''}
      ${wp.kind === 'video' ? '<span class="vyra-wall-badge">▶ 视频</span>' : ''}
      <span class="vyra-wall-caption"><b>${esc(wp.name)}</b><span>${esc(wp.poem ?? '')}</span></span>
    </span>
  </button>`
}

function userCard(wp: WallpaperMeta): string {
  const active = isWallpaperSelected(wp.id)
  const url = wallpaperThumbUrl(wp)
  const face = wp.kind === 'video'
    ? `${previewBg(wp)};display:flex;align-items:center;justify-content:center`
    : url ? `background-image:${cssUrl(url)};background-size:cover;background-position:center` : previewBg(wp)
  const busy = snap.busy === wp.id
  return `<div class="vyra-user-card${active ? ' is-active' : ''}">
    <button type="button" class="vyra-wall-card" data-action="wp-apply" data-id="${esc(wp.id)}" title="${esc(wp.name)}">
      <span class="vyra-wall-face" style="${face}">
        ${wp.kind === 'video' ? '<span class="vyra-wall-play">▶</span>' : ''}
        ${active ? '<span class="vyra-wall-check">✓</span>' : ''}
        <span class="vyra-wall-badge">${wp.kind === 'video' ? `视频${wp.duration ? ` · ${wp.duration}s` : ''}` : '图片'}${wp.size ? ` · ${(wp.size / 1024 / 1024).toFixed(1)} MB` : ''}</span>
        <span class="vyra-wall-caption"><b>${esc(wp.name)}</b><span>我的上传</span></span>
      </span>
    </button>
    <div class="vyra-mood-chips">${MOODS.map(m => `<button type="button" class="vyra-chip-btn${wp.tags.mood.includes(m) ? ' is-on' : ''}" data-action="wp-mood" data-id="${esc(wp.id)}" data-mood="${m}">${esc(moodLabel(m))}</button>`).join('')}</div>
    <button type="button" class="vyra-btn vyra-wall-del" data-action="wp-remove" data-id="${esc(wp.id)}"${busy ? ' disabled' : ''}>删除</button>
  </div>`
}

function marketWallCard(row: WallpaperMarketRow): string {
  const busy = snap.busy === row.id
  const installed = row.status === 'installed'
  const local = installed ? localMarketWallpaper(row.id) : undefined
  const active = installed && isWallpaperSelected(row.id)
  const thumbUrl = installed
    ? wallpaperThumbUrl(local)
    : marketAssetUrl({ url: row.url, thumb: row.thumb })
  const faceStyle = thumbUrl
    ? `background-image:${cssUrl(thumbUrl)};background-size:cover;background-position:center`
    : `background:linear-gradient(160deg, ${esc(row.preview?.top ?? '#888')}, ${esc(row.preview?.bottom ?? '#ccc')})`
  let control: string
  if (row.status === 'revoked') {
    control = `<span class="vyra-note vyra-err">已撤回</span>`
  } else if (installed) {
    control = `<div class="vyra-wall-actions">
      <button type="button" class="vyra-btn${active ? ' is-on' : ''}" data-action="wp-apply" data-id="${esc(row.id)}"${busy ? ' disabled' : ''}>${active ? '✓ 使用中' : '应用'}</button>
      <button type="button" class="vyra-btn" data-action="wp-remove" data-id="${esc(row.id)}"${busy ? ' disabled' : ''}>删除</button>
    </div>`
  } else {
    control = `<button type="button" class="vyra-btn is-on" data-action="wp-install" data-id="${esc(row.id)}"${busy ? ' disabled' : ''}>${busy ? '下载中…' : '下载并应用'}</button>`
  }
  return `<div class="vyra-market-wall${active ? ' is-active' : ''}" data-id="${esc(row.id)}">
    <span class="vyra-market-wall-face" style="${faceStyle}">
      ${row.kind === 'video' ? `<span class="vyra-wall-badge">▶ 视频${row.duration ? ` · ${row.duration}s` : ''}</span>` : ''}
      ${active ? '<span class="vyra-wall-check">✓</span>' : ''}
    </span>
    <span class="vyra-grow">
      <span class="vyra-pack-name" style="display:block">${esc(row.name)} <span class="vyra-sub">${esc(row.poem ?? '')}</span></span>
      <span class="vyra-pack-meta" style="display:block">${row.official ? '官方动态 · 点击下载' : esc(themeName(row.theme))} · ${formatSize(row.size)}${installed ? ` · v${esc(row.installedVersion ?? row.version)}` : ''}</span>
    </span>
    ${control}
  </div>`
}

function wallMarketBody(rows: WallpaperMarketRow[], emptyText = '壁纸市场暂无内容。点「刷新」获取。'): string {
  if (!snap.online) return `<div class="vyra-note">离线模式：壁纸市场需要连接宿主后才能下载。</div>`
  if (snap.marketLoading && !snap.marketWallpapers) return `<div class="vyra-note">正在获取壁纸市场…</div>`
  if (snap.marketError && !snap.marketWallpapers) return `<div class="vyra-note vyra-err">${esc(marketErrorText())}</div>`
  if (rows.length === 0) return `<div class="vyra-note">${esc(emptyText)}</div>`
  return `<div class="vyra-market-wall-list">${rows.map(marketWallCard).join('')}</div>${snap.marketError ? `<div class="vyra-note vyra-err" style="margin-top:6px">${esc(marketErrorText())}</div>` : ''}`
}

function wallFilterChip(id: WallFilter, label: string, count?: number): string {
  return `<button type="button" class="vyra-chip-btn${wallFilter === id ? ' is-on' : ''}" data-action="wfilter" data-filter="${id}">${esc(label)}${count !== undefined ? ` ${count}` : ''}</button>`
}

function wallTab(): string {
  const st = snap.state
  const cur = currentWallpaper()
  const curThumb = wallpaperThumbUrl(cur)
  const enabled = st.wallpaperEnabled
  const takeover = isWallpaperTakeoverOn(st)
  const follow = st.wallpaperId === null
  const builtins = snap.wallpapers.filter(w => w.source === 'builtin')
  const users = snap.wallpapers.filter(w => w.source === 'user')
  const allMarketRows = snap.marketWallpapers ?? []
  const officialVideos = allMarketRows.filter(w => w.official)
  const legacyMarket = allMarketRows.filter(w => !w.official)
  const uploadBusy = Boolean(snap.busy && snap.busy.startsWith('upload:'))

  const nativeMode = st.active === NATIVE_PACK_ID
  const statusText = !takeover
    ? '壁纸接管已关闭 · 不显示壁纸、不接管弹窗背景与界面透明底色'
    : !enabled
      ? '壁纸已关闭'
      : nativeMode
        ? '官方原版 · 不叠加壁纸（点任意壁纸即可切回并应用）'
        : follow
          ? (cur ? `跟随主题推荐：${cur.name}` : '跟随主题（当前主题暂无推荐壁纸）')
          : `固定壁纸：${cur?.name ?? st.wallpaperId ?? ''}`

  const showBuiltin = wallFilter === 'all' || wallFilter === 'builtin'
  const showDynamic = wallFilter === 'all' || wallFilter === 'dynamic'
  const showUser = wallFilter === 'all' || wallFilter === 'user'
  const showMarket = wallFilter === 'all' || wallFilter === 'market'
  const refreshBtn = `<div style="display:flex;gap:8px;align-items:center">
          ${snap.marketFromCache ? `<span class="vyra-note">缓存</span>` : ''}
          <button type="button" class="vyra-btn" data-action="market-refresh"${snap.marketLoading ? ' disabled' : ''}>${snap.marketLoading ? '加载中…' : '刷新'}</button>
        </div>`

  return `<div class="vyra-card">
      <div class="vyra-current">
        <span class="vyra-wp-now" style="${curThumb ? `background-image:${cssUrl(curThumb)}` : (cur ? previewBg(cur) : 'background:var(--dsw-alias-bg-layer-2)')}" aria-hidden="true"></span>
        <div class="vyra-grow">
          <div><b>${!takeover ? '壁纸接管已关闭' : enabled ? esc(cur?.name ?? '未选择壁纸') : '壁纸已关闭'}</b> <span class="vyra-sub">${esc(statusText)}</span></div>
          <div class="vyra-poem">${!takeover ? '已把壁纸让给其他插件；已选壁纸和透明度会保留，重新开启接管即可恢复' : enabled && cur?.poem ? esc(cur.poem) : (enabled ? (cur?.kind === 'video' ? '视频壁纸 · 循环播放' : '') : '打开壁纸后，主题的推荐壁纸会作为桌面背景出现')}</div>
          <div class="vyra-chips">${cur?.theme ? `<span class="vyra-chip">推荐主题 · ${esc(themeName(cur.theme))}</span>` : ''}${cur?.kind === 'video' ? '<span class="vyra-chip">动态视频</span>' : ''}${cur?.license ? `<span class="vyra-chip">${esc(cur.license)}</span>` : ''}</div>
        </div>
      </div>
      <div class="vyra-row">
        <span class="vyra-lab">壁纸接管</span>
        <button type="button" class="vyra-btn${takeover ? ' is-on' : ''}" data-action="wallpaper-takeover">${takeover ? '已开启' : '已关闭'}</button>
        <span class="vyra-note">${takeover ? '由本插件接管壁纸层、弹窗背景与界面透明底色；关闭后不接管，把壁纸让给其他插件，避免冲突' : '已关闭接管：不建壁纸层、不接管弹窗背景与界面透明底色；点任意壁纸卡片可重新开启接管'}</span>
      </div>
      <div class="vyra-row">
        <span class="vyra-lab">壁纸</span>
        <button type="button" class="vyra-btn${enabled ? ' is-on' : ''}" data-action="wallpaper-toggle">${enabled ? '已开启' : '已关闭'}</button>
        <button type="button" class="vyra-btn${enabled && follow ? ' is-on' : ''}" data-action="wp-follow" title="换主题时自动换成该主题推荐的壁纸">跟随主题</button>
        <span class="vyra-note">${enabled && follow ? '当前跟随主题推荐' : '点「跟随主题」可恢复联动'}</span>
      </div>
      <div class="vyra-row">
        <span class="vyra-lab">壁纸透明度</span>
        <input type="range" class="vyra-range" min="0" max="100" step="2" value="${st.wallpaperOpacity}" data-action="wp-opacity" aria-label="壁纸透明度"/>
        <span class="vyra-note vyra-opacity-val">${st.wallpaperOpacity}%</span>
        <span class="vyra-note">数值越大壁纸越清晰；0% 只保留当前主题底色</span>
      </div>
      <div class="vyra-row">
        <span class="vyra-lab">上传壁纸</span>
        <label class="vyra-btn is-on vyra-upload-btn">${uploadBusy ? '上传中…' : '选择图片或视频…'}
          <input type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/webm" data-action="wp-upload" hidden${uploadBusy ? ' disabled' : ''}/>
        </label>
        <span class="vyra-note">支持 JPG / PNG / WebP（≤ 24 MB）或 MP4 / WebM（≤ 64 MB），上传后立即应用。系统会按文件名和画面颜色自动打心情标签，也可在卡片上改</span>
      </div>
    </div>

    <div class="vyra-filter-row">
      ${wallFilterChip('all', '全部')}
      ${wallFilterChip('builtin', '内置壁纸', builtins.length)}
      ${wallFilterChip('dynamic', '动态视频', snap.marketWallpapers ? officialVideos.length : undefined)}
      ${wallFilterChip('user', '我的上传', users.length)}
      ${wallFilterChip('market', '壁纸市场', snap.marketWallpapers ? legacyMarket.length : undefined)}
    </div>

    ${showBuiltin ? `<div>
      <div class="vyra-h">内置壁纸 <span class="vyra-sub">${builtins.length} 张 · 随插件离线可用 · Vyra 画室原创 CC0-1.0</span></div>
      <div class="vyra-wall-grid">${builtins.map(wallCard).join('')}</div>
    </div>` : ''}

    ${showDynamic ? `<div class="vyra-card">
      <div class="vyra-head">
        <div class="vyra-h" style="margin:0">官方动态壁纸 <span class="vyra-sub">大体积视频按需点击下载，保存到本机后可随时删除${officialVideos.length ? ` · ${officialVideos.length} 段` : ''}</span></div>
        ${refreshBtn}
      </div>
      <div style="margin-top:10px">${wallMarketBody(officialVideos, '暂无官方动态壁纸。点「刷新」获取。')}</div>
    </div>` : ''}

    ${showUser ? `<div>
      <div class="vyra-h">我的上传 <span class="vyra-sub">${users.length > 0 ? `${users.length} 张 · 保存在本机数据目录` : ''}</span></div>
      ${users.length > 0
        ? `<div class="vyra-wall-grid">${users.map(userCard).join('')}</div>`
        : `<div class="vyra-empty">还没有上传过壁纸。点上面的「选择图片或视频…」，挑一张喜欢的照片或一段视频，立刻变成你的专属桌面。</div>`}
    </div>` : ''}

    ${showMarket ? `<div class="vyra-card">
      <div class="vyra-head">
        <div class="vyra-h" style="margin:0">壁纸市场 <span class="vyra-sub">旧版市场壁纸与主题配套壁纸 · 下载后保存到本机，可随时删除</span></div>
        ${showDynamic ? '' : refreshBtn}
      </div>
      <div style="margin-top:10px">${wallMarketBody(legacyMarket)}</div>
    </div>` : ''}`
}

// ── 自动切换 tab ───────────────────────────────────────────────────────────

function autoTab(): string {
  const st = snap.state
  const now = new Date()
  return `<div class="vyra-card">
      <div class="vyra-row">
        <span class="vyra-lab">自动切换</span>
        <button type="button" class="vyra-btn${st.auto.enabled ? ' is-on' : ''}" data-action="auto-toggle">${st.auto.enabled ? '已开启' : '已关闭'}</button>
        <span class="vyra-note">现在：${esc(timeLabel(periodOf(now)))} · ${esc(seasonLabel(seasonOf(now)))}${st.lockUntil > Date.now() ? ` · 手动锁定至 ${hhmm(st.lockUntil)}` : ''}</span>
      </div>
      <div class="vyra-row">
        <span class="vyra-lab">心情</span>
        <select class="vyra-select" data-action="auto-mood">
          <option value="">不限</option>
          ${MOODS.map(m => `<option value="${m}"${st.auto.mood === m ? ' selected' : ''}>${esc(moodLabel(m))}</option>`).join('')}
        </select>
        <span class="vyra-note">选一个心情会立刻换成匹配的主题 + 壁纸（有动态视频时优先用视频）；上传壁纸按心情标签一起参与匹配</span>
      </div>
      <div class="vyra-row">
        <span class="vyra-lab">情绪关怀</span>
        <button type="button" class="vyra-btn${st.moodCareEnabled ? ' is-on' : ''}" data-action="care-toggle">${st.moodCareEnabled ? '已开启' : '已关闭'}</button>
        <span class="vyra-note">在对话里察觉到你明显难过、疲惫、焦虑、开心等情绪时，自动换成对应的主题 + 壁纸，并在页面顶部弹出关怀提示（同一情绪 30 分钟内不重复切；「官方原版」下不打扰）</span>
      </div>
      <div class="vyra-row">
        <span class="vyra-lab">触发源</span>
        ${AUTO_TRIGGERS.map(t => `<label style="display:inline-flex;gap:4px;align-items:center;cursor:pointer"><input type="checkbox" data-action="auto-trigger" data-trigger="${t}"${st.auto.triggers.includes(t) ? ' checked' : ''}/>${esc(triggerLabel(t))}</label>`).join('')}
      </div>
      <div class="vyra-row">
        <span class="vyra-lab">轮换周期</span>
        <select class="vyra-select" data-action="auto-interval"${st.auto.triggers.includes('interval') ? '' : ' disabled'}>
          ${INTERVAL_MINUTES.map(n => `<option value="${n}"${st.auto.intervalMinutes === n ? ' selected' : ''}>${n} 分钟</option>`).join('')}
        </select>
        <span class="vyra-lab" style="min-width:0">避开最近</span>
        <select class="vyra-select" data-action="auto-avoid">
          ${[0, 1, 2, 3, 5, 8].map(n => `<option value="${n}"${st.auto.avoidRecent === n ? ' selected' : ''}>${n}</option>`).join('')}
        </select>
        <span class="vyra-note">套</span>
      </div>
      ${st.history.length > 0 ? `<ul class="vyra-history">${st.history.slice(-5).reverse().map(h => `<li>${esc(shortTime(h.at))} · ${esc(h.from)} → ${esc(h.to)} · ${esc(h.trigger)}</li>`).join('')}</ul>` : ''}
    </div>

    <div class="vyra-card vyra-care-card">
      <div class="vyra-h">情绪关怀 · 自动觉察 + 内置技能 dsh-vyra-mood-care</div>
      <div class="vyra-note" style="line-height:1.7">在对话里说说今天的心情（比如「今天好累」「有点伤心」「我面试过了！」「换个阳光一点的」），宿主会直接识别情绪并自动切换主题 + 壁纸（同一场景已下载动态视频时优先用视频），页面顶部弹出关怀提示；上传壁纸会按文件名和画面颜色自动打心情标签，也可在壁纸页手动改。对应关系：<br/>难过低落 → 天青 · 雨夜窗台　｜　焦虑压力 → 天青 · 墨竹云门　｜　疲惫 → 琥珀 · 秋日暖房　｜　生气 → 青莲 · 月夜天台　｜　开心 → 朱砂 · 海边列车　｜　平静 → 青莲 · 樱溪春晓　｜　孤独 → 琥珀 · 雨夜咖啡屋　｜　庆祝 → 朱砂 · 东方星门　｜　专注 → 天青 · 深海书房　｜　清晨 → 天青 · 星河鲸梦</div>
    </div>`
}

// ── 开机动画 tab ───────────────────────────────────────────────────────────

/** One selectable video clip in the boot animation list. */
function bootTile(row: { id: string; name: string; kind: 'image' | 'video'; thumbUrl: string | null; preview?: { top: string; bottom: string }; installed: boolean }): string {
  const active = snap.state.bootAnimation.id === row.id
  const face = row.thumbUrl
    ? `background-image:${cssUrl(row.thumbUrl)};background-size:cover;background-position:center`
    : row.preview
      ? `background:linear-gradient(160deg, ${esc(row.preview.top)}, ${esc(row.preview.bottom)})`
      : 'background:var(--dsw-alias-bg-layer-2)'
  return `<button type="button" class="vyra-boot-card${active ? ' is-active' : ''}" data-action="boot-pick" data-id="${esc(row.id)}" title="${esc(row.name)}" aria-pressed="${active}">
    <span class="vyra-boot-face" style="${face}">
      ${active ? '<span class="vyra-wall-check">✓</span>' : ''}
      <span class="vyra-wall-badge">▶ 视频</span>
      ${row.installed ? '' : '<span class="vyra-wall-badge" style="left:6px;right:auto;top:6px">需下载</span>'}
      <span class="vyra-wall-caption"><b>${esc(row.name)}</b></span>
    </span>
  </button>`
}

/** 选中开机视频后写入状态，并立刻全屏预览播放一次。 */
async function applyBootClip(id: string): Promise<void> {
  if (id.startsWith('market.') && !wallpaperById(id)) {
    const ok = await installMarketWallpaper(id)
    if (!ok) return
  }
  await patch({ bootAnimation: { id, enabled: true } })
  previewBootAnimation()
}

function bootTab(): string {
  const st = snap.state
  const cfg = st.bootAnimation
  const picked = wallpaperById(cfg.id)
  const pickedLabel = picked ? picked.name : cfg.id ? `${cfg.id}（未安装）` : '未选择'
  const pickedThumb = picked ? wallpaperThumbUrl(picked) : null
  const needsDownload = bootAnimationNeedsDownload()
  // Same source pool as the quick switcher: every wallpaper the host can serve
  // right now (bundled 霓虹开机系列 + downloaded market + uploads).
  const items = snap.wallpapers.filter(w => w.kind === 'video').map(w => ({
    id: w.id,
    name: w.name,
    kind: w.kind,
    thumbUrl: wallpaperThumbUrl(w),
    preview: w.preview,
    installed: true,
  }))
  // Offer the official market videos the user has not downloaded yet, so they
  // can be picked here; choosing one downloads it first and applies it.
  const marketRows = (snap.marketWallpapers ?? []).filter(r => r.kind === 'video' && r.status === 'not-installed')
  const marketTiles = marketRows.map(r => ({
    id: r.id,
    name: r.name,
    kind: r.kind,
    thumbUrl: marketAssetUrl({ url: r.url, thumb: r.thumb }),
    preview: r.preview,
    installed: false,
  }))
  return `<div class="vyra-card">
      <div class="vyra-current">
        <span class="vyra-wp-now" style="${pickedThumb ? `background-image:${cssUrl(pickedThumb)}` : (picked?.preview ? `background:linear-gradient(160deg, ${esc(picked.preview.top)}, ${esc(picked.preview.bottom)})` : 'background:var(--dsw-alias-bg-layer-2)')}" aria-hidden="true"></span>
        <div class="vyra-grow">
          <div><b>${esc(pickedLabel)}</b> <span class="vyra-sub">${picked?.kind === 'video' ? '视频 · 启动时全屏播放' : '开机动画只支持视频'}</span></div>
          <div class="vyra-poem">${esc(picked?.poem ?? (!cfg.id ? '先选一段视频作为开机画面' : '所选素材尚未下载或已被移除，请重新选择'))}</div>
        </div>
      </div>
      <div class="vyra-row">
        <span class="vyra-lab">开机动画</span>
        <button type="button" class="vyra-btn${cfg.enabled ? ' is-on' : ''}" data-action="boot-toggle">${cfg.enabled ? '已开启' : '已关闭'}</button>
        <span class="vyra-note">每次启动 DSH 时，先全屏播放一次所选视频，结束后进入界面；在这里点选视频会马上预览一次</span>
      </div>
      <div class="vyra-row">
        <span class="vyra-lab">播放次数</span>
        <select class="vyra-select" data-action="boot-plays">
          ${[1, 2, 3, 4, 5].map(n => `<option value="${n}"${cfg.plays === n ? ' selected' : ''}>${n} 次</option>`).join('')}
        </select>
        <span class="vyra-note">单次启动内循环播放的次数，播完自动收起</span>
      </div>
      <div class="vyra-row">
        <span class="vyra-lab">可跳过</span>
        <button type="button" class="vyra-btn${cfg.skippable ? ' is-on' : ''}" data-action="boot-skip-toggle">${cfg.skippable ? '可跳过' : '不可跳过'}</button>
        <span class="vyra-note">开启后，动画期间点击画面或「跳过开场动画」按钮即可立即进入</span>
      </div>
      ${needsDownload ? `<div class="vyra-row">
        <span class="vyra-lab">素材</span>
        <button type="button" class="vyra-btn is-on" data-action="boot-download" data-id="${esc(cfg.id)}"${snap.busy ? ' disabled' : ''}>${snap.busy === cfg.id ? '下载中…' : '下载并应用'}</button>
        <span class="vyra-note">所选动画来自官方动态壁纸市场，尚未下载到本机</span>
      </div>` : ''}
    </div>

    <div>
      <div class="vyra-h">可选动画 <span class="vyra-sub">${items.length} 段视频 · 随包默认动态、已下载的官方动态壁纸与上传视频；图片不能作为开机动画</span></div>
      <div class="vyra-boot-grid">${items.map(bootTile).join('') || '<div class="vyra-empty">暂无可用素材。</div>'}</div>
    </div>

    ${marketTiles.length > 0 ? `<div class="vyra-card">
      <div class="vyra-h" style="margin:0">官方动态壁纸 · 点击下载选择 <span class="vyra-sub">大体积视频按需下载，下载完成后才能作为开机动画</span></div>
      <div class="vyra-boot-grid" style="margin-top:10px">${marketTiles.map(bootTile).join('')}</div>
    </div>` : ''}`
}

// ── shell ─────────────────────────────────────────────────────────────────

function tabButton(id: SettingsTab, label: string, badge?: string): string {
  return `<button type="button" role="tab" class="vyra-tab${activeTab === id ? ' is-on' : ''}" aria-selected="${activeTab === id}" data-action="tab" data-tab="${id}">${esc(label)}${badge ? ` <span class="vyra-tab-badge">${esc(badge)}</span>` : ''}</button>`
}

export function renderSettings(el: HTMLElement): void {
  const packs = orderedPacks()
  const wpCount = snap.wallpapers.length
  const notice = snap.notice && Date.now() - snap.notice.at < 6000
    ? `<div class="vyra-note ${snap.notice.kind === 'err' ? 'vyra-err' : 'vyra-ok'}">${esc(snap.notice.text)}</div>`
    : ''

  const body = activeTab === 'theme' ? themeTab() : activeTab === 'wall' ? wallTab() : activeTab === 'boot' ? bootTab() : autoTab()

  el.innerHTML = `<div class="vyra-settings">
    <div class="vyra-head">
      <div>
        <h3 class="vyra-title">主题与壁纸</h3>
        <div class="vyra-sub">Vyra 主题壁纸商店 · v${esc(snap.appVersion)} · ${snap.online ? '已连接宿主' : '离线（仅内置主题与壁纸）'}</div>
      </div>
      <span class="vyra-pill">4 套精选主题 · ${wpCount} 张壁纸</span>
    </div>
    ${notice}
    <div class="vyra-tabs" role="tablist">${tabButton('theme', '主题', String(packs.length))}${tabButton('wall', '壁纸', String(wpCount))}${tabButton('boot', '开机动画')}${tabButton('auto', '自动切换')}</div>
    ${body}
    <div class="vyra-note">4 套精选主题各有专属配色与按钮 / 菜单 / 弹窗交互，另有「官方原版」和「跟随壁纸」两种模式；壁纸为 Vyra 画室原创 AI 绘作（CC0-1.0），20 张静态图与默认动态随包离线可用，另 19 段官方动态视频可在壁纸页点击下载；不含第三方图片。</div>
  </div>`
}

function bind(el: HTMLElement): void {
  el.onclick = ev => {
    const target = (ev.target as HTMLElement | null)?.closest?.('[data-action]') as HTMLElement | null
    if (!target || !el.contains(target)) return
    const id = target.dataset.id
    switch (target.dataset.action) {
      case 'tab':
        if (target.dataset.tab) {
          activeTab = target.dataset.tab as SettingsTab
          renderSettings(el)
        }
        break
      case 'wfilter':
        if (target.dataset.filter) {
          wallFilter = target.dataset.filter as WallFilter
          renderSettings(el)
        }
        break
      case 'apply':
        if (id) void switchTo(id, { trigger: 'manual' })
        break
      case 'mode':
        if (target.dataset.mode) void patch({ themeMode: target.dataset.mode as VyraState['themeMode'] })
        break
      case 'wallpaper-takeover':
        void patch({ wallpaperTakeover: !isWallpaperTakeoverOn() })
        break
      case 'wallpaper-toggle':
        void patch({ wallpaperEnabled: !snap.state.wallpaperEnabled })
        break
      case 'wp-follow':
        void followThemeWallpaper()
        break
      case 'wp-apply':
        if (id) void toggleWallpaperSelection(id)
        break
      case 'wp-remove':
        if (id) void removeWallpaperById(id)
        break
      case 'wp-install':
        if (id) void installMarketWallpaper(id)
        break
      case 'auto-toggle':
        void patch({ auto: { enabled: !snap.state.auto.enabled } })
        break
      case 'care-toggle':
        void patch({ moodCareEnabled: !snap.state.moodCareEnabled })
        break
      case 'boot-toggle':
        void patch({ bootAnimation: { enabled: !snap.state.bootAnimation.enabled } })
        break
      case 'boot-skip-toggle':
        void patch({ bootAnimation: { skippable: !snap.state.bootAnimation.skippable } })
        break
      case 'boot-pick':
        if (id) void applyBootClip(id)
        break
      case 'boot-download':
        if (id) void applyBootClip(id)
        break
      case 'wp-mood': {
        const mood = target.dataset.mood
        const wp = id ? wallpaperById(id) : undefined
        if (!id || !mood || !wp || wp.source !== 'user') break
        const set = new Set(wp.tags.mood)
        if (set.has(mood as typeof MOODS[number])) set.delete(mood as typeof MOODS[number])
        else set.add(mood as typeof MOODS[number])
        void updateWallpaperTags(id, { ...wp.tags, mood: MOODS.filter(m => set.has(m)) })
        break
      }
      case 'market-refresh':
        void loadMarket(true)
        break
      default:
        break
    }
  }
  el.oninput = ev => {
    const t = ev.target as HTMLInputElement | null
    if (t?.dataset?.action !== 'wp-opacity') return
    const opacity = previewWallpaperOpacity(Number(t.value))
    const label = el.querySelector<HTMLElement>('.vyra-opacity-val')
    if (label) label.textContent = `${opacity}%`
  }
  el.onchange = ev => {
    const t = ev.target as HTMLInputElement | HTMLSelectElement | null
    const action = t?.dataset?.action
    if (!t || !action) return
    if (action === 'wp-opacity') {
      void patch({ wallpaperOpacity: Number(t.value) })
    } else if (action === 'wp-upload') {
      const input = t as HTMLInputElement
      const file = input.files?.[0]
      input.value = ''
      if (file) void uploadWallpaper(file)
    } else if (action === 'auto-mood') {
      const mood = t.value
      // Let the host derive the history trigger (`mood:<m>`).
      if (mood) void switchTo(`mood:${mood}`, {})
      else void patch({ auto: { mood: null } })
    } else if (action === 'auto-trigger') {
      const trigger = t.dataset.trigger as AutoTrigger
      const set = new Set(snap.state.auto.triggers)
      if ((t as HTMLInputElement).checked) set.add(trigger)
      else set.delete(trigger)
      void patch({ auto: { triggers: AUTO_TRIGGERS.filter(x => set.has(x)) } })
    } else if (action === 'auto-interval') {
      void patch({ auto: { intervalMinutes: Number(t.value) } })
    } else if (action === 'auto-avoid') {
      void patch({ auto: { avoidRecent: Number(t.value) } })
    } else if (action === 'boot-plays') {
      void patch({ bootAnimation: { plays: Number(t.value) } })
    }
  }
}

type ReactLike = {
  createElement(type: string, props: Record<string, unknown>): unknown
  useRef<T>(initial: T): { current: T }
  useEffect(fn: () => void | (() => void), deps: unknown[]): void
}

/** React component factory for the `settings.section` slot. */
export function createSettingsComponent(React: ReactLike) {
  return function VyraThemeSettings() {
    const ref = React.useRef<HTMLElement | null>(null)
    React.useEffect(() => {
      const el = ref.current
      if (!el) return
      bind(el)
      renderSettings(el)
      const unsubscribe = subscribe(() => renderSettings(el))
      if (snap.online && !snap.marketIndex && !snap.marketLoading) void loadMarket(false)
      return unsubscribe
    }, [])
    return React.createElement('div', { ref, className: 'vyra-settings-root' })
  }
}