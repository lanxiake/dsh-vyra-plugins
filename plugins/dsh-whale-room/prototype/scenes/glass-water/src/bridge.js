/**
 * 宿主桥接 —— 玻璃海 ⇄ 鲸屋（iframe 场景适配器）
 *
 * 本页既可以直接打开（file:// 或静态服务器），也可以被鲸屋原型的玻璃海场景
 * 用 iframe 挂载。被挂载时只通过 postMessage 通信：
 *
 *   host → 页面   { source: 'whale-room', type: 'glass-water:pause' }   暂停 + 静音
 *   host → 页面   { source: 'whale-room', type: 'glass-water:resume' }  恢复
 *   页面 → host   { source: 'glass-water', type: 'ready' }              游戏已 boot
 *
 * 暂停复用游戏自带的 S.paused（与 P 键同款：dt 归零，画面冻结）；
 * 静音把 Sound.master 的增益推到 0，恢复时还原成 0.9。
 * 不改 game.js —— 它暴露的 window.__gw 就是唯一接口。
 */
(function () {
  'use strict';

  const SOURCE = 'glass-water';
  const HOST = 'whale-room';
  const MASTER_GAIN = 0.9; // 与 game.js Sound.init() 里的目标增益一致

  let pausedByHost = false;
  let wasPausedBefore = false;

  const gw = () => window.__gw || null;

  function setMuted(muted) {
    const g = gw();
    const ctx = g && g.Sound && g.Sound.ctx;
    const master = g && g.Sound && g.Sound.master;
    if (!ctx || !master) return; // 还没点过「启航」，音频尚未初始化
    master.gain.setTargetAtTime(muted ? 0 : MASTER_GAIN, ctx.currentTime, 0.05);
  }

  function pause() {
    const g = gw();
    if (!g || pausedByHost) return;
    pausedByHost = true;
    wasPausedBefore = !!g.S.paused;
    g.S.paused = true;
    setMuted(true);
  }

  function resume() {
    const g = gw();
    if (!g || !pausedByHost) return;
    pausedByHost = false;
    if (!wasPausedBefore) g.S.paused = false;
    setMuted(false);
  }

  window.addEventListener('message', (e) => {
    const data = e.data;
    if (!data || data.source !== HOST) return;
    if (data.type === 'glass-water:pause') pause();
    else if (data.type === 'glass-water:resume') resume();
  });

  // 本脚本在 game.js 之后同步执行：此时 boot() 已经跑过，window.__gw 已就绪
  if (window.parent && window.parent !== window) {
    window.parent.postMessage({ source: SOURCE, type: 'ready' }, '*');
  }
})();