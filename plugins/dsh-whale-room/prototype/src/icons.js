/**
 * 底部 Dock 的 Apple 风格应用图标（内联 SVG）。
 *
 * 每个图标 = 圆角方形（squircle）渐变底 + 白色线性 glyph + 顶部高光，参考 iOS/macOS 系统图标语言。
 * key 约定：capability id（如 'chat' / 'agents.list'），或 action 场景 key（'scene:sky' / 'scene:glass-water'）。
 *
 * 用法：DOCK_ICONS[key] 是完整的 <svg> 字符串，直接塞进 .dock-ico 容器即可。
 */

/** 生成一枚 48×48 的 squircle 渐变图标砖 */
function tile(key, from, to, glyph) {
  const gid = `dsh-dock-${key.replace(/[^a-z0-9]+/gi, '-')}`;
  return (
    `<svg class="app-svg" viewBox="0 0 48 48" aria-hidden="true">` +
    `<defs>` +
    `<linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/>` +
    `</linearGradient>` +
    `</defs>` +
    `<rect x="2" y="2" width="44" height="44" rx="12.6" fill="url(#${gid})"/>` +
    `<rect x="2.75" y="2.75" width="42.5" height="42.5" rx="11.9" fill="none" stroke="rgba(255,255,255,.4)" stroke-width="1.2"/>` +
    `<path d="M7.5 11.5C9.5 6.8 15.5 4.4 24 4.4s14.5 2.4 16.5 7.1C37 9.2 31.2 8 24 8s-13 1.2-16.5 3.5z" fill="rgba(255,255,255,.26)"/>` +
    `<g fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">${glyph}</g>` +
    `</svg>`
  );
}

export const DOCK_ICONS = {
  /* ---------- 功能组 ---------- */
  chat: tile(
    'chat',
    '#64d2ff',
    '#0a84ff',
    '<path d="M14 16.2h20a2.8 2.8 0 0 1 2.8 2.8v8.6a2.8 2.8 0 0 1-2.8 2.8H22.4l-6.2 4.4v-4.4h-2.2A2.8 2.8 0 0 1 11.2 27.6V19a2.8 2.8 0 0 1 2.8-2.8z"/>' +
      '<circle cx="18.2" cy="23.3" r="1.35" fill="#fff" stroke="none"/><circle cx="24" cy="23.3" r="1.35" fill="#fff" stroke="none"/><circle cx="29.8" cy="23.3" r="1.35" fill="#fff" stroke="none"/>',
  ),
  'sessions.new': tile(
    'sessions.new',
    '#5be584',
    '#248a3d',
    '<circle cx="24" cy="24" r="11.6"/><path d="M24 17.2v13.6M17.2 24h13.6"/>',
  ),
  'sessions.list': tile(
    'sessions.list',
    '#7d7aff',
    '#3634a3',
    '<circle cx="15.2" cy="17.4" r="1.2" fill="#fff" stroke="none"/><circle cx="15.2" cy="24" r="1.2" fill="#fff" stroke="none"/><circle cx="15.2" cy="30.6" r="1.2" fill="#fff" stroke="none"/>' +
      '<path d="M19.6 17.4h13.2M19.6 24h13.2M19.6 30.6H28"/>',
  ),
  'tasks.list': tile(
    'tasks.list',
    '#ffb340',
    '#d97706',
    '<rect x="13.4" y="14.6" width="7.4" height="7.4" rx="2"/><path d="M15.2 18.3l1.7 1.7 3-3.4"/>' +
      '<path d="M24.6 18.3h10"/><rect x="13.4" y="26" width="7.4" height="7.4" rx="2"/><path d="M24.6 29.7h10"/>',
  ),
  'agents.list': tile(
    'agents.list',
    '#cf7bff',
    '#7b2fbe',
    '<circle cx="16.6" cy="17.6" r="3.4"/><circle cx="31.4" cy="17.6" r="3.4"/><circle cx="24" cy="31" r="3.4"/>' +
      '<path d="M19.4 19.6l2.8 8M28.6 19.6l-2.8 8M20 17.6h8"/>',
  ),
  'plugins.list': tile(
    'plugins.list',
    '#5ac8fa',
    '#0071a4',
    '<rect x="13.6" y="13.6" width="8.6" height="8.6" rx="2.2"/><rect x="25.8" y="13.6" width="8.6" height="8.6" rx="2.2"/>' +
      '<rect x="13.6" y="25.8" width="8.6" height="8.6" rx="2.2"/><rect x="25.8" y="25.8" width="8.6" height="8.6" rx="2.2"/>',
  ),
  'plugins.market': tile(
    'plugins.market',
    '#ff6482',
    '#c9153f',
    '<path d="M15.6 17.4h16.8l1.5 13.8a2.4 2.4 0 0 1-2.4 2.6H16.5a2.4 2.4 0 0 1-2.4-2.6l1.5-13.8z"/>' +
      '<path d="M19 19.8v-2.2a5 5 0 0 1 10 0v2.2"/>',
  ),
  'room.settings': tile(
    'room.settings',
    '#ffd60a',
    '#d19a00',
    '<path d="M17 22.4l5-9.2h4l5 9.2z"/><path d="M24 22.4v8.4M19.4 34.4h9.2"/>',
  ),
  'settings.open': tile(
    'settings.open',
    '#a1a1a6',
    '#48484a',
    '<circle cx="24" cy="24" r="4.2"/>' +
      '<path d="M24 12.8v3.6M24 31.6v3.6M12.8 24h3.6M31.6 24h3.6M16.1 16.1l2.5 2.5M29.4 29.4l2.5 2.5M31.9 16.1l-2.5 2.5M18.6 29.4l-2.5 2.5"/>',
  ),
  'room.rest': tile(
    'room.rest',
    '#ff8fa8',
    '#d6405c',
    '<path d="M29.6 14.6a10.6 10.6 0 1 0 4.4 15.8 9 9 0 0 1-4.4-15.8z"/>',
  ),
  'room.focus': tile(
    'room.focus',
    '#bf8cff',
    '#6e3bd1',
    '<path d="M12.8 24c3.4-5.6 7.2-8.4 11.2-8.4S31.8 18.4 35.2 24c-3.4 5.6-7.2 8.4-11.2 8.4S16.2 29.6 12.8 24z"/>' +
      '<circle cx="24" cy="24" r="3.4"/>',
  ),

  /* ---------- 常驻状态道具（时钟 / 日历 / 待办）与 DSH 原生视图 ---------- */
  clock: tile(
    'clock',
    '#64d2ff',
    '#0b6bcb',
    '<circle cx="24" cy="24" r="11.4"/><path d="M24 16.8v7.4l5 3"/>',
  ),
  calendar: tile(
    'calendar',
    '#ff6482',
    '#c9153f',
    '<rect x="12.8" y="15" width="22.4" height="19" rx="3.4"/><path d="M12.8 21.2h22.4M18.4 12.2v4.8M29.6 12.2v4.8"/>' +
      '<circle cx="19.2" cy="26" r="1.3" fill="#fff" stroke="none"/><circle cx="24" cy="26" r="1.3" fill="#fff" stroke="none"/><circle cx="28.8" cy="26" r="1.3" fill="#fff" stroke="none"/>',
  ),
  todos: tile(
    'todos',
    '#5be584',
    '#248a3d',
    '<rect x="12.8" y="14.2" width="22.4" height="19.6" rx="3.2"/><path d="M17.6 20.4l2 2 3.4-3.8M25.4 20.6h6M17.6 27.6l2 2 3.4-3.8M25.4 27.8h6"/>',
  ),
  'file.preview': tile(
    'file.preview',
    '#8e8e93',
    '#48484a',
    '<path d="M18.2 12.6h8.8l5 5v13.8a2 2 0 0 1-2 2H18.2a2 2 0 0 1-2-2V14.6a2 2 0 0 1 2-2z"/><path d="M27 12.6v5h5M20.4 24h7.2M20.4 29h5"/>',
  ),

  /* ---------- 场景传送门 ---------- */
  'scene:sky': tile(
    'scene:sky',
    '#7ddcff',
    '#0091d5',
    '<circle cx="18.6" cy="18.8" r="4"/><path d="M21.6 31.2h9.6a4.6 4.6 0 0 0 .4-9.2 6 6 0 0 0-11.4 1.7 3.9 3.9 0 0 0 1.4 7.5z"/>',
  ),
  'scene:glass-water': tile(
    'scene:glass-water',
    '#4de0d0',
    '#0e88a8',
    '<path d="M12.6 20.4c3.6-3.2 7.2-3.2 11.4 0s7.8 3.2 11.4 0M12.6 28c3.6-3.2 7.2-3.2 11.4 0s7.8 3.2 11.4 0"/>',
  ),
  more: tile(
    'more',
    '#b4b4bb',
    '#6c6c73',
    '<circle cx="16" cy="24" r="2.9"/><circle cx="24" cy="24" r="2.9"/><circle cx="32" cy="24" r="2.9"/>',
  ),
  scene: tile(
    'scene',
    '#7ddcff',
    '#0091d5',
    '<path d="M24 11.5l2.6 7.4 7.4 2.6-7.4 2.6-2.6 7.4-2.6-7.4-7.4-2.6 7.4-2.6z"/>',
  ),
  default: tile('default', '#a1a1a6', '#636366', '<circle cx="24" cy="24" r="10.4"/>'),
};

/** 设计辅助（面板头部等处复用）：取某图标 key 对应的 HTML */
export function dockIconHtml(key) {
  return DOCK_ICONS[key] ?? DOCK_ICONS.default;
}