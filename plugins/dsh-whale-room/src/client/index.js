/**
 * dsh-whale-room — 鲸屋，client 入口。
 *
 * 注册一个 `shell.overlay` 条目，铺满整个应用，把主界面变成
 * 一间可以走进去的科幻房间。
 *
 * 三条边界（照抄 dsh-boot-duel 的教训）：
 *
 *   ① Bundle client 的 factory 只拿得到 `require`。
 *      `host` / `styles` / `console` 这些座位属于**动态插件 runner**，
 *      在这里碰会抛 ReferenceError，而且会连带把样式表搞挂。
 *      所以：样式自己注入，配置走本包自己的 webServer 路由。
 *
 *   ② 卸载必须干净：断开监听器、停 RAF、暂停视频、销毁 three 对象、移除 DOM。
 *      漏一样，用户关掉插件后页面会残留一个透明的拦截层。
 *
 *   ③ 输入框是真 DOM `<input>`，输入法、复制粘贴、无障碍全部照常。
 *      Esc 任何时候都能回到原生界面。
 */

// 覆盖层、宿主适配、面板内容都在独立模块里，由 build-client.mjs 内联进来。
import { createOverlay } from './overlay.js'
import { createHostBridge } from './host.js'
import { createBindingStorage, safeLocalStorage } from './config/storage.js'
import { createViewMode } from './view-mode.js'

window.__ModuleLoader__.load({
  id: 'dsh-whale-room',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    const React = require('react')

    /* ------------------------------------------------------------ 常量 */

    const PKG_ID = 'dsh-whale-room'
    const SLOT = 'shell.overlay'
    const ENTRY_ID = 'whale-room'
    const ENTRY_ORDER = 900
    const STYLE_ID = 'dsh-whale-room-style'
    const CONFIG_URL = '/plugins/dsh-whale-room/config'
    const ASSET_PREFIX = '/plugins/dsh-whale-room/assets'
    const VENDOR = `${ASSET_PREFIX}/vendor`

    const DEFAULT_CONFIG = { enabled: true, characterHeight: 2.05, animations: true }

/**
 * 背景资源。
 *
 * 默认是静态图。想换成视频只要改这里（或者从 `/config` 下发）：
 *   { kind: 'video', path: 'room/room.mp4' }
 *
 * 两种走同一条渲染路径（THREE.Texture），场景层不需要知道区别。
 * 视频循环播放时，房间里的光尘、角色照样独立动，不会互相干扰。
 */
const BACKDROPS = {
  still: { kind: 'image', path: 'room/room.png' },
  video: { kind: 'video', path: 'room/room.mp4' },
}

    /* ------------------------------------------------------------ 文案 */

    const DICTS = {
      zh: {
        spring: '正在进入鲸屋…',
        greeting: '欢迎回来。这里就是鲸屋。',
        'hint.comm': '通讯区翻旧会话',
        'hint.learn': '学习区开新会话',
        'hint.settings': '设置区调绑定',
        'hint.works': '作品区看插件',
        'hint.tip': '点地面让我走过去，点我说说话，Esc 回原生界面',
        'input.placeholder': '和大肥鱼说点什么…',
        'input.send': '发送',
        'chat.status': '在房间里发呆',
        'status.connected': '已连接',
        'status.local': '本地',
        'panel.close': '关闭',
        exit: '回到原生界面',
        'station.rest': '休息区',
        'station.rest.sub': '沙发 · 暖灯',
        'station.learn': '学习区',
        'station.learn.sub': '书卷 · 知识图谱',
        'station.work': '工作区',
        'station.work.sub': 'Agent · 任务队列',
        'station.works': '作品区',
        'station.works.sub': '展墙 · 陈列架',
        'station.play': '娱乐区',
        'station.play.sub': '游戏舱 · 大屏',
        'station.comm': '通讯区',
        'station.comm.sub': '会话 · 信筒',
        'station.create': '创作区',
        'station.create.sub': '画布 · 素材架',
        'station.settings': '设置区',
        'station.settings.sub': '旋钮 · 权限',
        'station.unbound': '还没接上',
        'panel.unbound': '这个位置还没接上功能',
        'fallback.title': '房间没能画出来',
        'fallback.body': '这个浏览器没有可用的 WebGL，或者显卡驱动被禁用了。功能不受影响——按 Esc 回到原生界面就好。',
      },
      en: {
        spring: 'Entering the room…',
        greeting: 'Welcome back. This is the whale room.',
        'hint.comm': 'comms for old threads',
        'hint.learn': 'study to start a new one',
        'hint.settings': 'controls for bindings',
        'hint.works': 'showcase for plugins',
        'hint.tip': 'Click the floor and I walk there. Click me to talk. Esc to leave.',
        'input.placeholder': 'Say something to Big Fat Fish…',
        'input.send': 'Send',
        'chat.status': 'idling in the room',
        'status.connected': 'Connected',
        'status.local': 'local',
        'panel.close': 'Close',
        exit: 'Back to the app',
        'station.rest': 'Lounge',
        'station.rest.sub': 'sofa · warm light',
        'station.learn': 'Study',
        'station.learn.sub': 'books · knowledge map',
        'station.work': 'Workspace',
        'station.work.sub': 'agent · task queue',
        'station.works': 'Showcase',
        'station.works.sub': 'wall · shelves',
        'station.play': 'Arcade',
        'station.play.sub': 'pods · big screen',
        'station.comm': 'Comms',
        'station.comm.sub': 'sessions · mail tube',
        'station.create': 'Studio',
        'station.create.sub': 'canvas · assets',
        'station.settings': 'Controls',
        'station.settings.sub': 'knobs · permissions',
        'station.unbound': 'not wired yet',
        'panel.unbound': 'Nothing is wired to this spot yet',
        'fallback.title': 'The room could not be drawn',
        'fallback.body': 'This browser has no usable WebGL, or the GPU is disabled. Everything still works — press Esc to go back.',
      },
    }

    let LOCALE = 'zh'
    /**
     * 取一条文案。
     *
     * **找不到时返回 key 本身**，不是 undefined——这样界面至少能显示点东西，
     * 而不是一片空白（开发时也一眼能看出漏了哪条）。
     *
     * 代价：调用方写 `t('x') || '默认值'` 是**无效的**（key 是 truthy）。
     * 要兜底请写成 `const v = t('x'); v === 'x' ? '默认值' : v`。
     */
    function t(key) {
      return DICTS[LOCALE]?.[key] ?? DICTS.en[key] ?? key
    }
    function pickLocale(raw) {
      return String(raw ?? '').toLowerCase().startsWith('zh') ? 'zh' : 'en'
    }

    /* ------------------------------------------------------------ 样式 */

    const CSS = `
.dsh-whale-room-root {
  position: fixed; inset: 0; z-index: 20;
  pointer-events: none;
  background: #050b16;
  opacity: 0;
  transition: opacity 420ms ease;
  font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
}
.dsh-whale-room-root[data-ready="true"] { opacity: 1; }

/* ---------------- 视图模式 ----------------
 *
 * scene   全屏场景，全部交互
 * native  原生 DSH 在上面，房间当半透明背景
 * hidden  完全不渲染
 *
 * native 模式的两个变量由 view-mode.js 写入。
 * 模糊和透明度反向联动 —— 透明度越低越糊，否则视频里的鱼和灯笼会干扰读字。
 */
.dsh-whale-room-root[data-view="native"] {
  opacity: var(--native-opacity, 0.35);
  filter: blur(var(--native-blur, 2px));
  /* 半透明层不能挡事件，原生界面要能操作 */
  pointer-events: none;
}
/* native 模式下所有子元素都不接收事件（canvas、名牌、聊天、面板） */
.dsh-whale-room-root[data-view="native"] * {
  pointer-events: none !important;
}
/* 缩放到背后时稍微放大，避免边缘露黑边 */
.dsh-whale-room-root[data-view="native"] {
  transform: scale(1.04);
  transition: opacity 320ms ease, filter 320ms ease, transform 320ms ease;
}
/* native 下名牌一律不显示——用户是在干活，不是在逛房间。
   即使用户把鼠标移到顶部也不该冒出来。 */
.dsh-whale-room-root[data-view="native"] .dsh-whale-room-labels {
  opacity: 0 !important;
}
.dsh-whale-room-root[data-view="native"] .dsh-whale-room-label {
  pointer-events: none !important;
}
/* native 下菜单按钮也没意义（房间不接收交互了） */
.dsh-whale-room-root[data-view="native"] .dsh-whale-room-menu-btn {
  opacity: 0;
}

.dsh-whale-room-root[data-view="hidden"] {
  opacity: 0;
  pointer-events: none;
  visibility: hidden;
}

.dsh-whale-room-canvas {
  position: absolute; inset: 0;
  width: 100%; height: 100%;
  display: block;
  pointer-events: auto;
  touch-action: manipulation;
}

/* ---------------- 家具名牌 ---------------- */
/*
 * **默认隐藏**。
 *
 * 8 个牌子一直挂在屏幕上，传递的信息是「这是个菜单」——直接杀掉沉浸感。
 * 只有鼠标移到画面上半部（或按 Tab）时才淡入。
 *
 * 用 root 上的 data-labels 控制：
 *   data-labels="shown"   显示
 *   其它（或缺失）        隐藏
 */
.dsh-whale-room-labels {
  position: absolute; inset: 0;
  pointer-events: none;
  opacity: 0;
  transition: opacity 250ms ease;
}
.dsh-whale-room-root[data-labels="shown"] .dsh-whale-room-labels {
  opacity: 1;
}
/* 隐藏时不能吃事件，否则会挡住画布的点击 */
.dsh-whale-room-root:not([data-labels="shown"]) .dsh-whale-room-label {
  pointer-events: none;
}

.dsh-whale-room-label {
  position: absolute;
  transform: translate(-50%, -50%);
  display: inline-flex; align-items: center; gap: 8px;
  padding: 7px 14px 7px 12px;
  border: 1px solid color-mix(in srgb, var(--accent) 42%, transparent);
  border-radius: 999px;
  background: color-mix(in srgb, #0a1524 82%, transparent);
  backdrop-filter: blur(10px);
  color: #eaf3ff;
  font-size: 13px; line-height: 1.2; font-weight: 500;
  letter-spacing: 0.2px;
  cursor: pointer; pointer-events: auto;
  white-space: nowrap;
  transition: border-color 180ms ease, box-shadow 180ms ease, transform 180ms ease, background 180ms ease;
  box-shadow: 0 4px 18px -8px #000a;
}
.dsh-whale-room-label::before {
  content: ""; width: 6px; height: 6px; border-radius: 50%;
  background: var(--accent); box-shadow: 0 0 8px var(--accent);
  transition: transform 180ms ease, box-shadow 180ms ease;
}
.dsh-whale-room-label strong { font-weight: 600; }
.dsh-whale-room-label span { opacity: 0.62; font-weight: 400; font-size: 12px; }
.dsh-whale-room-label:hover,
.dsh-whale-room-label[data-active="true"] {
  border-color: var(--accent);
  background: color-mix(in srgb, #0d1a2c 92%, transparent);
  box-shadow: 0 6px 24px -6px color-mix(in srgb, var(--accent) 55%, transparent),
              0 0 0 1px color-mix(in srgb, var(--accent) 40%, transparent);
  transform: translate(-50%, -50%) translateY(-2px);
}
.dsh-whale-room-label:hover::before,
.dsh-whale-room-label[data-active="true"]::before {
  transform: scale(1.4); box-shadow: 0 0 14px var(--accent);
}
.dsh-whale-room-label:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

/* ---------------- 聊天面板 ---------------- */
.dsh-whale-room-chat {
  position: absolute; right: 24px; bottom: 24px;
  width: min(400px, calc(100vw - 48px));
  max-height: min(560px, calc(100vh - 120px));
  display: flex; flex-direction: column;
  border: 1px solid #ffffff14; border-radius: 18px;
  background: color-mix(in srgb, #060d19 88%, transparent);
  backdrop-filter: blur(18px) saturate(1.2);
  box-shadow: 0 24px 60px -24px #000, 0 0 0 1px #ffffff08 inset;
  pointer-events: auto; overflow: hidden;
  transition: opacity 300ms ease, transform 300ms ease;
}
.dsh-whale-room-root[data-panel="true"] .dsh-whale-room-chat {
  opacity: 0; transform: translateX(12px); pointer-events: none;
}
.dsh-whale-room-chat-head {
  display: flex; align-items: center; gap: 10px;
  padding: 14px 16px 12px; border-bottom: 1px solid #ffffff0d;
}
.dsh-whale-room-avatar {
  width: 32px; height: 32px; border-radius: 50%; flex: none; position: relative;
  background: radial-gradient(circle at 35% 30%, #7fd4ff, #1b4f9e 70%);
  box-shadow: 0 0 16px -2px #2fa8d880, 0 0 0 1px #ffffff20 inset;
}
.dsh-whale-room-avatar::after {
  content: ""; position: absolute; right: 0; bottom: 0;
  width: 8px; height: 8px; border-radius: 50%;
  background: #4ade80; box-shadow: 0 0 8px #4ade80;
  border: 1.5px solid #060d19;
}
.dsh-whale-room-chat-name { font-size: 14px; line-height: 1.3; font-weight: 600; color: #eaf3ff; }
.dsh-whale-room-chat-status { font-size: 11.5px; color: #8aa8c8; margin-top: 1px; }

.dsh-whale-room-messages {
  flex: 1; min-height: 0;
  overflow-y: auto; padding: 14px 16px;
  display: flex; flex-direction: column; gap: 10px;
  scrollbar-width: thin; scrollbar-color: #ffffff20 transparent;
}
.dsh-whale-room-messages::-webkit-scrollbar { width: 6px; }
.dsh-whale-room-messages::-webkit-scrollbar-thumb { background: #ffffff20; border-radius: 3px; }

.dsh-whale-room-msg {
  max-width: 92%; padding: 9px 13px;
  border-radius: 14px 14px 14px 4px;
  background: #ffffff0a; border: 1px solid #ffffff0f;
  color: #dce8f5; font-size: 13.5px; line-height: 1.6;
  word-break: break-word; align-self: flex-start;
  animation: dsh-whale-room-msg-in 260ms ease both;
}
.dsh-whale-room-msg[data-self="true"] {
  align-self: flex-end;
  background: #1d4ed81f; border-color: #3b82f633;
  border-radius: 14px 14px 4px 14px;
}
@keyframes dsh-whale-room-msg-in {
  from { opacity: 0; transform: translateY(6px); }
  to   { opacity: 1; transform: none; }
}

.dsh-whale-room-composer { display: flex; gap: 8px; padding: 12px; border-top: 1px solid #ffffff0d; }
.dsh-whale-room-input {
  flex: 1; min-width: 0; padding: 10px 13px;
  border: 1px solid #ffffff14; border-radius: 12px;
  background: #ffffff08; color: #eaf3ff;
  font-size: 13.5px; line-height: 1.5; font-family: inherit;
  outline: none;
  transition: border-color 160ms ease, background 160ms ease, box-shadow 160ms ease;
}
.dsh-whale-room-input::placeholder { color: #7d94ad; }
.dsh-whale-room-input:focus {
  border-color: #3b82f680; background: #ffffff0e;
  box-shadow: 0 0 0 3px #3b82f61a;
}
.dsh-whale-room-send {
  flex: none; width: 40px; height: 40px;
  display: grid; place-items: center;
  border: 1px solid #3b82f640; border-radius: 12px;
  background: #1d4ed8; color: #fff; cursor: pointer;
  transition: background 160ms ease, transform 120ms ease;
}
.dsh-whale-room-send:hover { background: #2563eb; }
.dsh-whale-room-send:active { transform: scale(0.94); }
.dsh-whale-room-send:disabled { opacity: 0.4; cursor: default; }

/* ---------------- 功能面板 ---------------- */
/*
 * 四种呈现形态共用一个 DOM，靠 data-presentation 切换布局。
 * 为什么不建四套 DOM：面板内容（会话列表、设置表单）是同一份，
 * 分裂成四份会让每个能力都要写四遍。CSS 变形就够了。
 *
 *   side-panel    右侧抽屉（默认）
 *   center-modal  居中浮层，带遮罩
 *   bottom-sheet  底部抽屉
 *   inline        贴在物体旁的小浮窗
 */
.dsh-whale-room-panel {
  position: absolute; top: 0; right: 0; bottom: 0;
  width: min(440px, 92vw);
  display: flex; flex-direction: column;
  background: color-mix(in srgb, #060d19 94%, transparent);
  backdrop-filter: blur(20px);
  border-left: 1px solid #ffffff12;
  box-shadow: -24px 0 60px -20px #000;
  pointer-events: auto;
  transform: translateX(100%);
  transition: transform 320ms cubic-bezier(0.22, 1, 0.36, 1),
              opacity 220ms ease;
}
.dsh-whale-room-root[data-panel="true"] .dsh-whale-room-panel { transform: none; }

/* ---- 居中浮层 ---- */
.dsh-whale-room-panel[data-presentation="center-modal"] {
  inset: 50% auto auto 50%;
  width: min(680px, calc(100vw - 64px));
  /* 最小高度：内容只有一两行时（比如「逛逛插件市场」那种单按钮面板），
     纯按内容撑开会缩成一条 400×120 的小块，飘在屏幕中间显得单薄。
     320px 让空面板也有「一个面板」的体量。 */
  min-height: 320px;
  max-height: min(700px, calc(100vh - 120px));
  border: 1px solid #ffffff18;
  border-radius: 20px;
  border-left: 1px solid #ffffff18;
  box-shadow: 0 40px 100px -30px #000, 0 0 0 1px #ffffff0a inset;
  transform: translate(-50%, -50%) scale(0.94);
  opacity: 0;
  /* 居中形态不受侧栏的 transform: none 影响，自己定义显隐 */
}
/* 内容区在有 min-height 时居中排布，不在顶上堆着留一大片空白 */
.dsh-whale-room-panel[data-presentation="center-modal"] .dsh-whale-room-panel-body {
  justify-content: flex-start;
}
.dsh-whale-room-root[data-panel="true"] .dsh-whale-room-panel[data-presentation="center-modal"] {
  transform: translate(-50%, -50%) scale(1);
  opacity: 1;
}
/* 遮罩：只有居中浮层需要。它挡住画布，让人专注在内容上 */
.dsh-whale-room-scrim {
  position: absolute; inset: 0;
  background: #04070ccc;
  backdrop-filter: blur(3px);
  opacity: 0; pointer-events: none;
  transition: opacity 260ms ease;
}
.dsh-whale-room-root[data-panel="true"] .dsh-whale-room-scrim[data-for="center-modal"] {
  opacity: 1; pointer-events: auto;
}

/* ---- 底部抽屉 ---- */
.dsh-whale-room-panel[data-presentation="bottom-sheet"] {
  top: auto; right: 0; left: 0; bottom: 0;
  width: auto;
  /* 最小高度：内容少时（一条空状态）纯按内容撑开会缩成一条，
     既不像抽屉也没有拖拽的余地。38vh 是个够放几行也留得住画面的量。 */
  min-height: 38vh;
  max-height: min(72vh, 640px);
  border-left: none;
  border-top: 1px solid #ffffff18;
  border-radius: 20px 20px 0 0;
  box-shadow: 0 -24px 60px -20px #000;
  transform: translateY(100%);
}
.dsh-whale-room-root[data-panel="true"] .dsh-whale-room-panel[data-presentation="bottom-sheet"] {
  transform: none;
}
/* 抽屉顶部的抓手 */
.dsh-whale-room-panel[data-presentation="bottom-sheet"] .dsh-whale-room-panel-head::before {
  content: "";
  position: absolute; top: 8px; left: 50%;
  width: 38px; height: 4px; margin-left: -19px;
  border-radius: 2px; background: #ffffff26;
}
.dsh-whale-room-panel[data-presentation="bottom-sheet"] .dsh-whale-room-panel-head {
  position: relative;
  padding-top: 26px;
  /* 抓手可拖：光标提示，并且禁止选中文字（拖拽时会选中标题） */
  cursor: grab;
  user-select: none;
  touch-action: none;
}
.dsh-whale-room-panel[data-presentation="bottom-sheet"][data-dragging="true"] .dsh-whale-room-panel-head {
  cursor: grabbing;
}
/* 拖拽时内容跟着变高度，不能有过渡——否则手指和面板不同步 */
.dsh-whale-room-panel[data-presentation="bottom-sheet"][data-dragging="true"] {
  transition: none;
}

/* ---- 贴在物体上 ---- */
/*
 * 位置由 JS 每帧算（物体的屏幕投影），所以这里只定外观。
 * 宽度窄，内容单列——它不该抢走整个画面。
 */
.dsh-whale-room-panel[data-presentation="inline"] {
  top: 0; right: auto; bottom: auto; left: 0;
  width: min(320px, calc(100vw - 32px));
  /* 高度上限由 JS 按「物体上方/下方还剩多少空间」算，见 placeInlinePanel()。
     这里不给 max-height —— CSS 会覆盖 JS 写的内联样式（除非用 !important），
     而 JS 算的那个才是对的。 */
  border: 1px solid #ffffff1c;
  border-radius: 16px;
  border-left: 1px solid #ffffff1c;
  box-shadow: 0 24px 60px -24px #000, 0 0 0 1px #ffffff0a inset;
  transform: translateY(8px) scale(0.96);
  opacity: 0;
  transition: transform 200ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease;
}
.dsh-whale-room-root[data-panel="true"] .dsh-whale-room-panel[data-presentation="inline"] {
  transform: none;
  opacity: 1;
}
/* 高度被压过之后，内容区要能滚动——否则下面的条目被硬切掉 */
.dsh-whale-room-panel[data-presentation="inline"] .dsh-whale-room-panel-body {
  overflow-y: auto;
  min-height: 0;
}
/* 指向物体的尾巴。
 *
 * 面板在物体**下方**时（默认），尾巴朝上戳向物体；
 * 面板翻到物体**上方**时（data-side="above"），尾巴朝下。
 * 方向由 JS 在 placeInlinePanel() 里设 data-side。 */
.dsh-whale-room-panel[data-presentation="inline"]::after {
  content: "";
  position: absolute; left: var(--tail-x, 24px);
  width: 12px; height: 12px;
  background: color-mix(in srgb, #060d19 94%, transparent);
  transform: rotate(45deg);
  /* 默认：面板在物体下方 → 尾巴在上边 */
  top: -6px;
  border-left: 1px solid #ffffff1c;
  border-top: 1px solid #ffffff1c;
}
.dsh-whale-room-panel[data-presentation="inline"][data-side="above"]::after {
  /* 面板在物体上方 → 尾巴在下边 */
  top: auto; bottom: -6px;
  border-left: none; border-top: none;
  border-right: 1px solid #ffffff1c;
  border-bottom: 1px solid #ffffff1c;
}

.dsh-whale-room-panel-head {
  display: flex; align-items: flex-start; justify-content: space-between;
  gap: 12px; padding: 22px 22px 16px;
  border-bottom: 1px solid #ffffff0d;
}
.dsh-whale-room-panel-kicker {
  font-size: 11px; letter-spacing: 0.12em; text-transform: uppercase;
  color: #6f8cab; margin-bottom: 6px;
}
.dsh-whale-room-panel-title {
  font-size: 22px; line-height: 1.25; font-weight: 600;
  color: #f2f7ff; letter-spacing: -0.01em;
}
.dsh-whale-room-close {
  flex: none; width: 32px; height: 32px;
  display: grid; place-items: center;
  border: 1px solid #ffffff14; border-radius: 10px;
  background: #ffffff08; color: #b8cde4; cursor: pointer;
  transition: background 150ms ease, color 150ms ease;
}
.dsh-whale-room-close:hover { background: #ffffff14; color: #fff; }

.dsh-whale-room-panel-body {
  flex: 1; overflow-y: auto; padding: 16px 22px 28px;
  display: flex; flex-direction: column; gap: 10px;
  scrollbar-width: thin; scrollbar-color: #ffffff20 transparent;
}
.dsh-whale-room-panel-body::-webkit-scrollbar { width: 6px; }
.dsh-whale-room-panel-body::-webkit-scrollbar-thumb { background: #ffffff20; border-radius: 3px; }

.dsh-whale-room-card {
  display: block; width: 100%;
  padding: 14px 16px;
  border: 1px solid #ffffff0f; border-radius: 13px;
  background: #ffffff07; color: #dce8f5;
  font-size: 13.5px; line-height: 1.55; font-family: inherit;
  text-align: left; cursor: pointer;
  transition: background 160ms ease, border-color 160ms ease, transform 120ms ease;
}
.dsh-whale-room-card:hover {
  background: #ffffff0e; border-color: #ffffff1f;
  transform: translateX(-2px);
}
.dsh-whale-room-card-title { font-weight: 600; color: #f2f7ff; margin-bottom: 3px; }
.dsh-whale-room-card-sub { font-size: 12.5px; color: #8aa8c8; }
.dsh-whale-room-card[data-static="true"] { cursor: default; }
.dsh-whale-room-card[data-static="true"]:hover {
  background: #ffffff07; border-color: #ffffff0f; transform: none;
}

.dsh-whale-room-note {
  margin-top: 4px; padding: 11px 14px;
  border: 1px dashed #ffffff14; border-radius: 12px;
  color: #7d94ad; font-size: 12.5px; line-height: 1.6;
}

/* ---------------- 房间设置面板 ---------------- */
.dsh-whale-room-setting-row {
  padding: 14px 16px;
  border: 1px solid #ffffff0f; border-radius: 13px;
  background: #ffffff06;
  display: flex; flex-direction: column; gap: 9px;
}
.dsh-whale-room-setting-head {
  display: flex; align-items: center; gap: 8px;
  font-size: 14px; color: #f2f7ff;
}
.dsh-whale-room-setting-dot {
  width: 8px; height: 8px; border-radius: 50%; flex: none;
  box-shadow: 0 0 10px currentColor;
}
.dsh-whale-room-setting-zone {
  margin-left: auto;
  font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase;
  color: #5f7893;
}
.dsh-whale-room-setting-field {
  display: grid; grid-template-columns: 88px 1fr;
  align-items: center; gap: 10px;
  font-size: 12.5px; color: #8aa8c8;
}
.dsh-whale-room-select {
  width: 100%; padding: 7px 10px;
  border: 1px solid #ffffff16; border-radius: 9px;
  background: #0d1826; color: #dce8f5;
  font-size: 12.5px; font-family: inherit;
  cursor: pointer; outline: none;
  transition: border-color 150ms ease, background 150ms ease;
}
.dsh-whale-room-select:hover { border-color: #ffffff28; background: #111e2f; }
.dsh-whale-room-select:focus {
  border-color: #3b82f680;
  box-shadow: 0 0 0 3px #3b82f61a;
}
.dsh-whale-room-setting-actions {
  display: flex; flex-direction: column; gap: 8px;
  margin-top: 6px;
}
.dsh-whale-room-warn {
  border-color: #f59e0b3d;
  background: #f59e0b0d;
  color: #fbbf24;
}
.dsh-whale-room-note[data-error="true"] { color: #f87171; }

/* 没接功能的家具：磨砂玻璃态 */
.dsh-whale-room-label[data-unbound="true"] {
  opacity: 0.55;
  border-style: dashed;
  filter: saturate(0.35);
}
.dsh-whale-room-label[data-unbound="true"]:hover {
  opacity: 0.9;
  filter: saturate(0.7);
}

/* ---------------- 菜单按钮 ---------------- */
/*
 * 常驻左上角。名牌藏起来之后，这是唯一的可发现入口。
 * 三条横线，点了展开名牌。
 */
.dsh-whale-room-menu-btn {
  position: absolute; top: 20px; left: 24px;
  width: 40px; height: 40px;
  display: flex; flex-direction: column;
  align-items: center; justify-content: center; gap: 4px;
  padding: 0;
  border: 1px solid #ffffff16; border-radius: 12px;
  background: color-mix(in srgb, #060d19 78%, transparent);
  backdrop-filter: blur(10px);
  cursor: pointer; pointer-events: auto;
  transition: background 160ms ease, border-color 160ms ease;
}
.dsh-whale-room-menu-btn:hover { background: #ffffff12; border-color: #ffffff28; }
.dsh-whale-room-menu-btn span {
  display: block; width: 16px; height: 1.5px; border-radius: 1px;
  background: #c5d8ec;
  transition: transform 200ms ease, opacity 200ms ease;
}
.dsh-whale-room-menu-btn[aria-expanded="true"] span:nth-child(1) {
  transform: translateY(5.5px) rotate(45deg);
}
.dsh-whale-room-menu-btn[aria-expanded="true"] span:nth-child(2) { opacity: 0; }
.dsh-whale-room-menu-btn[aria-expanded="true"] span:nth-child(3) {
  transform: translateY(-5.5px) rotate(-45deg);
}

/* ---------------- 退出按钮 ---------------- */
.dsh-whale-room-exit {
  position: absolute; top: 20px; right: 24px;
  display: inline-flex; align-items: center; gap: 7px;
  padding: 8px 14px;
  border: 1px solid #ffffff16; border-radius: 999px;
  background: color-mix(in srgb, #060d19 80%, transparent);
  backdrop-filter: blur(10px);
  color: #c5d8ec; font-size: 12.5px; line-height: 1; font-weight: 500;
  font-family: inherit; cursor: pointer; pointer-events: auto;
  transition: background 160ms ease, color 160ms ease, border-color 160ms ease;
}
.dsh-whale-room-exit:hover { background: #ffffff12; color: #fff; border-color: #ffffff28; }
.dsh-whale-room-exit kbd {
  padding: 2px 6px; border: 1px solid #ffffff22; border-radius: 5px;
  background: #ffffff0a; font-size: 10.5px; line-height: 1;
  font-family: ui-monospace, monospace; color: #8aa8c8;
}

/* ---------------- 底部提示条 ---------------- */
.dsh-whale-room-hints {
  position: absolute; left: 24px; bottom: 22px;
  display: flex; gap: 16px;
  padding: 9px 16px;
  border: 1px solid #ffffff10; border-radius: 12px;
  background: color-mix(in srgb, #060d19 72%, transparent);
  backdrop-filter: blur(8px);
  color: #7d94ad; font-size: 11.5px; line-height: 1;
  letter-spacing: 0.1px; pointer-events: none;
}
.dsh-whale-room-hints b { color: #b8cde4; font-weight: 600; }

/* ---------------- 加载幕 / 降级 ---------------- */
.dsh-whale-room-veil {
  position: absolute; inset: 0; z-index: 50;
  display: grid; place-items: center; gap: 18px;
  grid-auto-rows: min-content;
  background: radial-gradient(ellipse at 50% 42%, #0b1c31, #04080f 72%);
  transition: opacity 520ms ease, visibility 520ms;
}
.dsh-whale-room-veil[data-done="true"] {
  opacity: 0; visibility: hidden; pointer-events: none;
}
.dsh-whale-room-veil-ring {
  width: 46px; height: 46px;
  border: 2px solid #ffffff14; border-top-color: #4d9fe0;
  border-radius: 50%;
  animation: dsh-whale-room-spin 900ms linear infinite;
}
@keyframes dsh-whale-room-spin { to { transform: rotate(360deg); } }
.dsh-whale-room-veil-text {
  color: #7d94ad; font-size: 12.5px; letter-spacing: 0.16em;
  text-transform: uppercase; text-align: center;
}
.dsh-whale-room-veil-text em { display: block; margin-top: 10px; font-style: normal;
  letter-spacing: 0.02em; text-transform: none; line-height: 1.6;
  max-width: 34ch; color: #6f8cab; }

/* ---------------- 窄屏 ---------------- */
/*
 * 900px 以下，侧栏和"贴物体"都放不下了——
 * 侧栏会占掉大半屏，贴物体的浮窗会没有立足之地。
 * 全部退化成底部抽屉：内容仍然完整，画面只让出下半部分。
 *
 * 注意 panelWidth()（scene.js）在 <900px 时返回 0：
 * 底部抽屉不遮挡角色，落点不需要避让。
 */
@media (max-width: 900px) {
  /* 侧栏 → 底部抽屉 */
  .dsh-whale-room-panel[data-presentation="side-panel"],
  .dsh-whale-room-panel[data-presentation="inline"] {
    top: auto; right: 0; bottom: 0; left: 0;
    width: auto;
    max-height: 74vh;
    border: none;
    border-top: 1px solid #ffffff18;
    border-radius: 20px 20px 0 0;
    box-shadow: 0 -24px 60px -20px #000;
  }
  /* 侧栏原本从右侧滑入，窄屏改成从下往上 */
  .dsh-whale-room-panel[data-presentation="side-panel"] { transform: translateY(100%); }
  .dsh-whale-room-root[data-panel="true"] .dsh-whale-room-panel[data-presentation="side-panel"] {
    transform: none;
  }
  /* inline 也一样：位置由 JS 写死成 left/top，窄屏要清掉 */
  .dsh-whale-room-panel[data-presentation="inline"] {
    transform: translateY(100%);
    opacity: 0;
  }
  .dsh-whale-room-root[data-panel="true"] .dsh-whale-room-panel[data-presentation="inline"] {
    transform: none;
    opacity: 1;
  }
  /* 窄屏下的小尾巴没有意义（面板不在物体旁边了） */
  .dsh-whale-room-panel[data-presentation="inline"]::after { display: none; }

  /* 居中浮层：全宽，接近全高 */
  .dsh-whale-room-panel[data-presentation="center-modal"] {
    width: calc(100vw - 24px);
    max-height: calc(100dvh - 80px);
    border-radius: 16px;
  }

  /* 对话框内容在窄屏上要更紧凑 */
  .dsh-whale-room-panel-head { padding: 18px 16px 13px; }
  .dsh-whale-room-panel-body { padding: 13px 16px 22px; }
  .dsh-whale-room-setting-field { grid-template-columns: 76px 1fr; }
}

@media (prefers-reduced-motion: reduce) {
  .dsh-whale-room-root, .dsh-whale-room-chat, .dsh-whale-room-panel,
  .dsh-whale-room-veil { transition-duration: 1ms; }
  .dsh-whale-room-msg { animation: none; }
  .dsh-whale-room-veil-ring { animation: none; }
}
`

    /* ------------------------------------------------------------ 工具 */

    function ensureStyles() {
      if (document.getElementById(STYLE_ID)) return
      const style = document.createElement('style')
      style.id = STYLE_ID
      style.dataset.plugin = PKG_ID
      style.textContent = CSS
      document.head.appendChild(style)
    }
    function removeStyles() {
      document.getElementById(STYLE_ID)?.remove()
    }
    function asset(path) {
      return `${ASSET_PREFIX}/${String(path).replace(/^\/+/, '')}`
    }
    /** 输入框 / 可编辑区域里的键盘事件不能劫持，否则用户打不了字。 */
    function isTypingTarget(target) {
      if (!target || typeof target !== 'object') return false
      const tag = String(target.tagName || '').toUpperCase()
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
      if (target.isContentEditable) return true
      return target.getAttribute?.('role') === 'textbox'
    }

    /* ------------------------------------------------------------ 上下文 */

    let CURRENT_CTX = null
    let resolvedConfig = { ...DEFAULT_CONFIG }
    let LOCALE_UNSUB = null
    /** 当前用哪个背景。可以在 /config 里下发 `backdrop: 'video'` 切换。 */
    let RESOLVED_BACKDROP = BACKDROPS.video

    function ctxGet(name) {
      try {
        return CURRENT_CTX?.get?.(name) ?? CURRENT_CTX?.[name] ?? null
      } catch {
        return null
      }
    }

    function logError(message, error) {
      console.warn(`[${PKG_ID}] ${message}:`, String((error && error.message) || error))
    }

    async function fetchConfig() {
      try {
        const res = await fetch(CONFIG_URL, { credentials: 'same-origin' })
        if (!res.ok) return { ...DEFAULT_CONFIG }
        const json = await res.json()

        // 背景可以是 'still' | 'video'，也可以直接给 { kind, path }
        if (json.backdrop) {
          if (typeof json.backdrop === 'string' && BACKDROPS[json.backdrop]) {
            RESOLVED_BACKDROP = BACKDROPS[json.backdrop]
          } else if (typeof json.backdrop === 'object' && json.backdrop.path) {
            RESOLVED_BACKDROP = {
              kind: json.backdrop.kind === 'video' ? 'video' : 'image',
              path: String(json.backdrop.path),
            }
          } else {
            console.warn(`[${PKG_ID}] 无法识别的 backdrop 配置，用默认背景`)
          }
        }

        return {
          enabled: typeof json.enabled === 'boolean' ? json.enabled : DEFAULT_CONFIG.enabled,
          characterHeight: Number.isFinite(json.characterHeight)
            ? json.characterHeight
            : DEFAULT_CONFIG.characterHeight,
          animations: typeof json.animations === 'boolean' ? json.animations : DEFAULT_CONFIG.animations,
          bindings: json.bindings && typeof json.bindings === 'object' ? json.bindings : {},
        }
      } catch {
        return { ...DEFAULT_CONFIG }
      }
    }

    /* ------------------------------------------------------------ 场景装配 */

    /** three 从插件自己的 assets 里加载，不走宿主打包。 */
    async function loadThree() {
      const [threeMod, composerMod, renderMod, bloomMod, outputMod] = await Promise.all([
        import(/* @vite-ignore */ `${VENDOR}/three.module.js`),
        import(/* @vite-ignore */ `${VENDOR}/addons/postprocessing/EffectComposer.js`),
        import(/* @vite-ignore */ `${VENDOR}/addons/postprocessing/RenderPass.js`),
        import(/* @vite-ignore */ `${VENDOR}/addons/postprocessing/UnrealBloomPass.js`),
        import(/* @vite-ignore */ `${VENDOR}/addons/postprocessing/OutputPass.js`),
      ])
      return {
        THREE: threeMod,
        EffectComposer: composerMod.EffectComposer,
        RenderPass: renderMod.RenderPass,
        UnrealBloomPass: bloomMod.UnrealBloomPass,
        OutputPass: outputMod.OutputPass,
      }
    }

    /**
     * 挂载整个房间。
     *
     * 返回的 handle 里 `dispose()` 必须把一切清干净——
     * 这是 M1 就定下的验收项。
     */
    async function mountRoom({ mountHost, ctx, config }) {
      ensureStyles()

      const root = document.createElement('div')
      root.className = 'dsh-whale-room-root'
      root.dataset.plugin = PKG_ID

      const canvas = document.createElement('canvas')
      canvas.className = 'dsh-whale-room-canvas'
      root.appendChild(canvas)

      const veil = document.createElement('div')
      veil.className = 'dsh-whale-room-veil'
      veil.innerHTML =
        '<div class="dsh-whale-room-veil-ring"></div>' +
        `<div class="dsh-whale-room-veil-text">${t('spring')}</div>`
      root.appendChild(veil)

      mountHost.appendChild(root)

      const cleanup = []

      // ---- WebGL 可用性检查（失败就降级，不白屏） ----
      let THREE, composerClasses
      let world = null
      try {
        const probe = document.createElement('canvas').getContext('webgl2') ||
          document.createElement('canvas').getContext('webgl')
        if (!probe) throw new Error('no webgl context')
        composerClasses = await loadThree()
        THREE = composerClasses.THREE
      } catch (error) {
        logError('WebGL / three 不可用，降级到静态提示', error)
        showFallback(veil)
        root.dataset.ready = 'true'
        return {
          root,
          world: null,
          dispose() {
            root.remove()
            removeStyles()
          },
        }
      }

      // ---- 贴图 ----
      const loader = new THREE.TextureLoader()
      const loadTexture = (path) =>
        loader.loadAsync(asset(path)).then((tex) => {
          tex.colorSpace = THREE.SRGBColorSpace
          tex.anisotropy = 4
          return tex
        })

      /**
       * 加载房间背景。
       *
       * 静态图和视频走同一条出口——一个 THREE.Texture。
       * 上层（scene.js）只需要 `texture.image` 能读出宽高，不关心是哪种。
       *
       * 视频用 VideoTexture：每帧自动更新，不需要我们手动 needsUpdate。
       * 静音 + loop + playsInline 是自动播放的最低要求。
       */
      async function loadBackdrop() {
        const kind = RESOLVED_BACKDROP.kind
        const src = asset(RESOLVED_BACKDROP.path)

        if (kind === 'video') {
          const video = document.createElement('video')
          video.src = src
          video.loop = true
          video.muted = true
          video.playsInline = true
          video.preload = 'auto'
          video.crossOrigin = 'anonymous'
          video.setAttribute('aria-hidden', 'true')
          video.style.cssText = 'position:absolute;width:0;height:0;opacity:0;pointer-events:none'
          document.body.appendChild(video)

          // 等到 metadata 就绪再建纹理，这样 fitBackdrop 第一次就有宽高
          await new Promise((resolve, reject) => {
            if (video.readyState >= 1) return resolve()
            video.addEventListener('loadedmetadata', () => resolve(), { once: true })
            video.addEventListener('error', () => reject(new Error(`视频背景加载失败: ${src}`)), { once: true })
          })
          video.play().catch(() => {
            console.warn(`[${PKG_ID}] 背景视频自动播放被拦下，停在首帧`)
          })

          const tex = new THREE.VideoTexture(video)
          tex.colorSpace = THREE.SRGBColorSpace
          tex.minFilter = THREE.LinearFilter
          tex.magFilter = THREE.LinearFilter
          tex.generateMipmaps = false
          return tex
        }

        return loadTexture(RESOLVED_BACKDROP.path)
      }

      const [roomTexture, front, side, back, threeQuarter] = await Promise.all([
        loadBackdrop().catch((error) => {
          logError('背景加载失败', error)
          return null
        }),
        loadTexture('character/cut/front-alpha.png').catch(() => null),
        loadTexture('character/cut/side-alpha.png').catch(() => null),
        loadTexture('character/cut/back-alpha.png').catch(() => null),
        loadTexture('character/cut/three-quarter-alpha.png').catch(() => null),
      ])

      if (!roomTexture) {
        logError('房间贴图加载失败', new Error(RESOLVED_BACKDROP.path))
        showFallback(veil)
        root.dataset.ready = 'true'
        return {
          root,
          world: null,
          dispose() { root.remove(); removeStyles() },
        }
      }
      roomTexture.anisotropy = 8

      // ---- 角色 ----
      const { createVideoCharacter } = await import(/* @vite-ignore */ './video-character.js')
      const character = createVideoCharacter(THREE, new THREE.Scene(), {
        textures: { front, side, back, threeQuarter },
        height: config.characterHeight,
        assetUrl: asset,
        animations: config.animations,
      })

      // ---- 场景 ----
      const { createWorld } = await import(/* @vite-ignore */ './scene.js')
      const { ANCHORS } = await import(/* @vite-ignore */ './layout/anchors.js')
      const { DEFAULT_BINDINGS } = await import(/* @vite-ignore */ './layout/defaults.js')
      const { createCapabilities } = await import(/* @vite-ignore */ './layout/capabilities.js')
      const {
        defineAnchors, createCapabilityRegistry, resolveLayout,
      } = await import(/* @vite-ignore */ './model.js')

      // 宿主适配层：所有对 DSH 的调用都走它，失败不会影响场景
      const host = createHostBridge(ctx)

      // 后处理：只在能建起来时才用
      let bloomPass = null
      const makeComposer = (renderer, scene, camera) => {
        const composer = new composerClasses.EffectComposer(renderer)
        composer.addPass(new composerClasses.RenderPass(scene, camera))
        // threshold 不能低于 0.8，否则整张图会洗白
        bloomPass = new composerClasses.UnrealBloomPass(
          new THREE.Vector2(1, 1), 0.3, 0.38, 0.88,
        )
        composer.addPass(bloomPass)
        composer.addPass(new composerClasses.OutputPass())
        return composer
      }

      world = createWorld(canvas, THREE, {
        roomTexture,
        character,
        characterHeight: config.characterHeight,
        makeComposer,
        bloom: bloomPass,
        anchors: ANCHORS,
        // 先给 null，layout 算完后下面立刻 setLayout 一次
        layout: null,
      })

      // ---- 三层模型：锚点 × 能力 × 绑定 ----
      const anchorTable = defineAnchors(ANCHORS)
      const capabilityRegistry = createCapabilityRegistry()

      // 用户绑定：localStorage 里的覆盖出厂默认。
      // 读失败返回 {}，房间照样能开——配置坏了不该让人进不去。
      const bindingStorage = createBindingStorage(
        safeLocalStorage(),
        (msg) => console.warn(`[${PKG_ID}] ${msg}`),
      )
      let userBindings = { ...(config.bindings ?? {}), ...bindingStorage.load() }

      // overlay 在下面才创建；用 let + 可选链让闭包安全地晚绑定
      let overlay = null
      const lazy = (fn) => { const g = () => fn(); g.__lazy = true; return g }

      /** 用当前 userBindings 重算 layout。改配置后调用它。 */
      const buildLayout = () => resolveLayout({
        anchors: anchorTable,
        capabilities: capabilityRegistry,
        defaults: DEFAULT_BINDINGS,
        user: userBindings,
        warn: (msg) => console.warn(`[${PKG_ID}] ${msg}`),
      })

      let layout = buildLayout()

      for (const cap of createCapabilities({
        host,
        world,
        chat: lazy(() => (text) => overlay?.addMessage(text)),
        close: lazy(() => () => overlay?.interactions?.closePanel()),
        // 「房间设置」能力要用的四样东西
        layout: lazy(() => layout),
        capabilityList: lazy(() => capabilityRegistry.list()),
        bindings: lazy(() => userBindings),
        onBindingsChange: (next) => applyBindings(next),
        onReset: () => {
          bindingStorage.clear()
          applyBindings({})
          return true
        },
        onOpenSettings: lazy(() => () => host.openSettings()),
      })) {
        capabilityRegistry.register(cap)
      }

      // 注册完重新算一次：能力表从空变成有，之前的 layout 可能标记了一堆 missing
      layout = buildLayout()
      world.setLayout?.(layout)

      /**
       * 应用一组新绑定。
       *
       * 三件事必须按顺序：存盘 → 重算 layout → 刷新场景里的绑定。
       * 顺序错了会出现「界面变了但走位没变」这种半截状态。
       *
       * @returns {boolean} 存盘是否成功。失败时界面会提示，但内存里的改动仍然生效
       *                    ——本次会话能用，只是刷新后回滚。
       */
      function applyBindings(next) {
        userBindings = next ?? {}
        const saved = bindingStorage.save(userBindings)
        layout = buildLayout()
        world.setLayout?.(layout)
        overlay?.setLayout?.(layout)
        return saved
      }

      // ---- 视图模式：场景 / 原生 / 隐藏 ----
      const viewStorage = {
        load: () => {
          try {
            const raw = localStorage.getItem('dsh-whale-room:view:v1')
            return raw ? JSON.parse(raw) : null
          } catch { return null }
        },
        save: (v) => {
          try { localStorage.setItem('dsh-whale-room:view:v1', JSON.stringify(v)) } catch {}
        },
      }

      const viewMode = createViewMode({
        root,
        canvas,
        storage: viewStorage,
        onChange: (mode) => {
          // 切到 native 时如果面板还开着，先关掉——不然面板会挂在原生界面上面
          if (mode !== 'scene') overlay?.interactions?.closePanel?.()
          // native 下名牌也该收起来。用户是在干活，不是在逛房间。
          if (mode !== 'scene') overlay?.closeLabels?.()
        },
      })
      cleanup.push(() => viewMode.dispose())

      // 快捷键：Ctrl+Shift+R 在场景和原生之间切
      const onViewKey = (e) => {
        if (e.ctrlKey && e.shiftKey && (e.key === 'R' || e.key === 'r')) {
          e.preventDefault()
          viewMode.toggleNative()
        }
      }
      document.addEventListener('keydown', onViewKey)
      cleanup.push(() => document.removeEventListener('keydown', onViewKey))

      // ---- 陪伴系统：她自己找事做 ----
      // 四个纯逻辑模块（state / scheduler / activities / time）在这里接成门面。
      // 不接具体素材——素材名由 activities.js 决定，缺的靠 CLIP_FALLBACK 兜。
      const { createCompanion } = await import(/* @vite-ignore */ './companion/companion.js')

      const companion = createCompanion({
        world,
        character,
        // 宿主适配层：agent watcher 用它探测 listSubagents。
        // 拿不到服务时会安静地停在 idle，不影响其它功能。
        host,
        // 初值。watcher 探测到真实状态后会覆盖它。
        getAgentStatus: () => 'idle',
        // 时间感知：现在就能用，不需要任何宿主接口
        getHour: () => new Date().getHours(),
        onActivity: (a) => {
          if (window.__WHALE_ROOM__) window.__WHALE_ROOM__.activity = a.id
        },
      })
      cleanup.push(() => companion.dispose())
      companion.start()
      // 每帧把状态推给角色和灯光（渲染前调用，保证这一帧就生效）
      world.setFrameHook(() => companion.update())

      // ---- 覆盖层 ----
      overlay = createOverlay(root, {
        world,
        anchors: ANCHORS,
        layout,
        host,
        t,
        onExit: () => exitImmersive(root),
        viewMode,
        // 用户跟她互动时上报，调度器靠它「不抢戏」
        onCharacterInteraction: () => companion.onUserInteraction(),
        onCharacterPoke: () => companion.onPoke(),
        // 用户发消息：抽记忆 + 播说话动作
        onUserMessage: (text) => companion.onUserMessage(text),

        // 「房间设置」面板要用的东西。overlay 不直接调存储，
        // 只负责把这些转发给能力的 render —— 单一职责。
        capabilities: capabilityRegistry.list(),
        getBindings: () => userBindings,
        onBindingsChange: (next) => applyBindings(next),
        onReset: () => {
          bindingStorage.clear()
          applyBindings({})
          return true
        },
        onOpenSettings: () => host.openSettings(),
      })
      cleanup.push(() => overlay.dispose())

      // 诊断句柄：e2e 靠它读角色位置、动作状态。
      // 不改任何行为，卸载时一起清掉。
      try {
        window.__WHALE_ROOM__ = {
          __world: world,
          __overlay: overlay,
          __companion: companion,
          version: '0.1.0',
        }
      } catch { /* 宿主可能冻结了 window，不影响主流程 */ }

      // 揭开加载幕
      requestAnimationFrame(() => {
        veil.dataset.done = 'true'
        root.dataset.ready = 'true'
      })

      return {
        root,
        world,
        dispose() {
          for (const fn of cleanup) {
            try { fn() } catch { /* 已经在拆了 */ }
          }
          world?.dispose()
          root.remove()
          removeStyles()
          // 清掉诊断句柄，避免卸载后还留着指向已销毁对象的引用
          try {
            if (window.__WHALE_ROOM__?.__world === world) delete window.__WHALE_ROOM__
          } catch { /* ignore */ }
        },
      }
    }

    /** WebGL 不可用时的静态提示页——不能让用户对着黑屏猜。 */
    /**
     * 退出沉浸模式，回到原生界面。
     *
     * 不是"卸载插件"——只是把这一层淡出。用户随时可以从设置里再回来。
     * 用一个 data 属性控制淡出，真正的卸载交给 React 的 effect 清理。
     */
    function exitImmersive(root) {
      try {
        root.dataset.ready = 'false'
        root.dataset.leaving = 'true'
        // 等淡出动画结束再移除，避免"啪"一下消失
        const el = root
        setTimeout(() => {
          try { el.remove() } catch { /* 已经没了 */ }
        }, 460)
      } catch { /* ignore */ }
    }

    function showFallback(veil) {
      veil.innerHTML =
        '<div class="dsh-whale-room-veil-text">' +
        `${t('fallback.title')}<em>${t('fallback.body')}</em>` +
        '</div>'
      veil.dataset.done = 'false'
    }

    /* ------------------------------------------------------------ 覆盖层 */

    /**
     * HTML 覆盖层：名牌、聊天、功能面板。
     *
     * 全部用原生 DOM 写，不用 React——理由见文件头的注释。
     */

    /* ------------------------------------------------------------ 入口组件 */

    function OverlayEntry() {
      const hostRef = React.useRef(null)
      const mountedRef = React.useRef({ cancelled: false, handle: null })

      React.useEffect(() => {
        const host = hostRef.current
        if (!host) return undefined

        const state = { cancelled: false, handle: null }
        mountedRef.current = state

        mountRoom({ mountHost: host, ctx: CURRENT_CTX, config: resolvedConfig })
          .then((handle) => {
            if (state.cancelled) {
              handle.dispose()
              return
            }
            state.handle = handle
          })
          .catch((error) => logError('房间挂载失败', error))

        return () => {
          state.cancelled = true
          try { state.handle?.dispose() } catch { /* 已经在拆了 */ }
        }
      }, [])

      return React.createElement('div', { ref: hostRef, style: { display: 'contents' } })
    }

    /* ------------------------------------------------------------ apply */

    function apply(ctx) {
      CURRENT_CTX = ctx

      // 语言跟随宿主
      try {
        const locale = ctxGet('locale')
        const raw = typeof locale?.current === 'string' ? locale.current : locale?.get?.()
        if (raw) LOCALE = pickLocale(raw)
        if (typeof locale?.subscribe === 'function') {
          const off = locale.subscribe((next) => {
            const v = typeof next === 'string' ? next : next?.current
            if (v) LOCALE = pickLocale(v)
          })
          if (typeof off === 'function') LOCALE_UNSUB = off
        }
      } catch { /* 取不到就用默认语言 */ }

      ensureStyles()

      ctx.effect(() => ctx.slots.inject(SLOT, () => ctx.slots.register({
        name: SLOT,
        id: ENTRY_ID,
        order: ENTRY_ORDER,
      }, () => React.createElement(OverlayEntry))), 'whale-room: overlay')

      fetchConfig()
        .then((cfg) => { resolvedConfig = cfg })
        .catch(() => {})

      // 卸载兜底
      ctx.effect(() => () => {
        try { LOCALE_UNSUB?.() } catch { /* ignore */ }
        removeStyles()
      }, 'whale-room: cleanup')
    }

    exports.apply = apply
    exports.inject = ['slots', 'locale']
    exports.__test = {
      DICTS, CSS, SLOT, ENTRY_ID, ENTRY_ORDER, DEFAULT_CONFIG,
      CONFIG_URL, ASSET_PREFIX, STYLE_ID,
      pickLocale, isTypingTarget, t, asset,
      setLocaleForTest: (v) => { LOCALE = pickLocale(v) },
      getConfig: () => ({ ...resolvedConfig }),
    }
    return module.exports
  },
})