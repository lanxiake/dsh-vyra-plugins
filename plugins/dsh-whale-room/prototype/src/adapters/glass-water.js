/**
 * 玻璃海场景适配器（外部页面场景）
 *
 * 把《玻璃海 · 胖墩船长》整页封进一个 iframe，挂进鲸屋同一套场景切换流程；
 * 不共享鲸屋的渲染器 / 相机 / 输入（游戏自带一套，见 scenes/glass-water/）。
 *
 * 生命周期（由 main.js 调用）：
 *   enter()  显示 iframe + 返回按钮，通知页面恢复；首次进入等待页面握手就绪
 *   leave()  通知页面暂停 + 静音，隐藏 iframe（不销毁 → 船位/天气/时间保留）
 *   dispose() 卸载：销毁 iframe / 按钮 / 监听
 *
 * 与页面的桥接协议（postMessage，见 scenes/glass-water/src/bridge.js）：
 *   host → 页面   { source: 'whale-room', type: 'glass-water:pause' | 'glass-water:resume' }
 *   页面 → host   { source: 'glass-water', type: 'ready' }
 */

const PAGE_URL = './scenes/glass-water/index.html';
const PAGE_SOURCE = 'glass-water';
const HOST_SOURCE = 'whale-room';
const READY_TIMEOUT = 8000; // 超时也放行：页面自带「正在展开这片海……」加载屏

/**
 * @param {{ exit?: () => void }} hooks exit：点「返回鲸屋」时触发（由 main.js 注入）
 */
export function createGlassWaterAdapter({ exit, background = false } = {}) {
  let frame = null;
  let exitBtn = null;
  let ready = false;
  let active = false;
  let readyWaiters = [];

  function post(type) {
    frame?.contentWindow?.postMessage({ source: HOST_SOURCE, type }, '*');
  }

  function handleMessage(e) {
    if (!frame || e.source !== frame.contentWindow) return;
    const data = e.data;
    if (!data || data.source !== PAGE_SOURCE || data.type !== 'ready') return;
    ready = true;
    for (const resolve of readyWaiters) resolve();
    readyWaiters = [];
  }

  function ensureMounted() {
    if (frame) return;

    frame = document.createElement('iframe');
    frame.className = 'adapter-frame';
    frame.title = '玻璃海 · 胖墩船长';
    frame.src = PAGE_URL;
    frame.setAttribute('allow', 'autoplay');
    frame.hidden = true;
    document.body.appendChild(frame);
    window.addEventListener('message', handleMessage);

    exitBtn = document.createElement('button');
    exitBtn.type = 'button';
    exitBtn.className = 'adapter-exit';
    exitBtn.textContent = '← 返回鲸屋';
    exitBtn.hidden = true;
    exitBtn.addEventListener('click', () => exit?.());
    document.body.appendChild(exitBtn);
  }

  /**
   * 作为 DSH 背景（embed）时：隐藏标题页 / HUD，自动启航并静音，
   * 让玻璃海只作为会呼吸动的动态壁纸，不抢前景交互。
   */
  function startAsBackground() {
    const win = frame?.contentWindow;
    const doc = frame?.contentDocument;
    if (!win || !doc) return;
    try {
      if (!doc.getElementById('whale-embed-style')) {
        const style = doc.createElement('style');
        style.id = 'whale-embed-style';
        style.textContent = '#title,#hud,#loading{display:none!important}';
        doc.head.appendChild(style);
      }
      const gw = win.__gw;
      if (!gw) return;
      if (gw.S?.phase !== 'play') gw.start?.();
      const sound = gw.Sound;
      if (sound?.ctx && sound?.master) sound.master.gain.setTargetAtTime(0, sound.ctx.currentTime, 0.02);
    } catch (error) {
      console.warn('[glass-water] background start failed:', error);
    }
  }

  function waitReady() {
    if (ready) return Promise.resolve();
    return new Promise((resolve) => {
      readyWaiters.push(resolve);
      setTimeout(resolve, READY_TIMEOUT);
    });
  }

  return {
    id: 'glass-water',

    /** 进入场景：首次会创建 iframe；之后只是重新显示并恢复运行 */
    async enter() {
      ensureMounted();
      active = true;
      frame.hidden = false;
      exitBtn.hidden = false;
      post('glass-water:resume');
      await waitReady();
      if (background) startAsBackground();
    },

    /** 离开场景：暂停 + 静音 + 隐藏，保留游戏状态 */
    leave() {
      if (!active) return;
      active = false;
      post('glass-water:pause');
      if (frame) frame.hidden = true;
      if (exitBtn) exitBtn.hidden = true;
    },

    /** 彻底卸载（插件卸载 / 热重载时用） */
    dispose() {
      window.removeEventListener('message', handleMessage);
      frame?.remove();
      exitBtn?.remove();
      frame = null;
      exitBtn = null;
      ready = false;
      active = false;
      readyWaiters = [];
    },

    get state() {
      return { active, ready, mounted: !!frame };
    },
  };
}