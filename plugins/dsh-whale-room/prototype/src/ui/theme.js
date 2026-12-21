/**
 * 界面主题控制器：DSH 原生模式 + DSH 设计 token 跟随
 *
 * 两条来源：
 *   1. 宿主（DSH 客户端里的插件 iframe）：src/client/index.js 通过 postMessage
 *      `{ source: 'whale-host', type: 'theme', theme: { dark, tokens } }` 下发实时主题
 *      （读取宿主 body[data-ds-dark-theme] 与 --dsw-alias-* 计算值）；
 *   2. 独立运行（直接打开 prototype/index.html）：按系统 prefers-color-scheme 选内置回退调色板。
 *
 * 所有 --dsh-* 变量最终都写到 document.documentElement 的行内样式上，
 * 这样 CSS 里 `body[data-native="on"]` 与 DSH 组件（对话窗/文件预览/状态面板）能直接用同一套 token。
 */

/** token 字段名 → CSS 变量 */
export const DSH_TOKEN_VARS = {
  bgBase: '--dsh-bg-base',
  bgLayer1: '--dsh-bg-layer-1',
  bgLayer2: '--dsh-bg-layer-2',
  bgLayer3: '--dsh-bg-layer-3',
  bgModulePlatform: '--dsh-bg-module-platform',
  bgDocumentPreview: '--dsh-bg-document-preview',
  overlay: '--dsh-bg-overlay',
  sidebarFill: '--dsh-sidebar-fill',
  borderL2: '--dsh-border-l2',
  borderL3: '--dsh-border-l3',
  labelPrimary: '--dsh-label-primary',
  labelSecondary: '--dsh-label-secondary',
  labelTertiary: '--dsh-label-tertiary',
  accent: '--dsh-accent',
  accentHover: '--dsh-accent-hover',
  onAccent: '--dsh-on-accent',
  hover: '--dsh-hover',
  success: '--dsh-success',
  error: '--dsh-error',
  bubble: '--dsh-bubble',
  mask: '--dsh-mask',
};

/** 内置回退调色板：取自 DSH 客户端主题模块（dsh-client-ui-theme）的亮/暗 token 值 */
export const DSH_THEME_FALLBACK = {
  light: {
    bgBase: '#ffffff',
    bgLayer1: '#ffffff',
    bgLayer2: '#f5f5f5',
    bgLayer3: '#ededed',
    bgModulePlatform: '#f5f6f7',
    bgDocumentPreview: '#ebeef2',
    overlay: '#e9ecf2',
    sidebarFill: '#f9fafb',
    borderL2: 'rgba(0, 0, 0, 0.1)',
    borderL3: 'rgba(0, 0, 0, 0.06)',
    labelPrimary: '#0f1115',
    labelSecondary: '#61666b',
    labelTertiary: '#81858c',
    accent: '#4176e6',
    accentHover: '#5686fe',
    onAccent: '#ffffff',
    hover: 'rgba(38, 49, 72, 0.059)',
    success: '#2f9e6b',
    error: '#e5484d',
    bubble: '#eef4ff',
    mask: 'rgba(0, 0, 0, 0.24)',
  },
  dark: {
    bgBase: '#151517',
    bgLayer1: '#1b1b1c',
    bgLayer2: '#232325',
    bgLayer3: '#2c2c2e',
    bgModulePlatform: '#222224',
    bgDocumentPreview: '#101012',
    overlay: '#2c2c2e',
    sidebarFill: '#1b1b1c',
    borderL2: 'rgba(255, 255, 255, 0.12)',
    borderL3: 'rgba(255, 255, 255, 0.07)',
    labelPrimary: '#f5f5f6',
    labelSecondary: '#a3a5aa',
    labelTertiary: '#7e8085',
    accent: '#5686fe',
    accentHover: '#6f98ff',
    onAccent: '#ffffff',
    hover: 'rgba(255, 255, 255, 0.06)',
    success: '#3bb27a',
    error: '#ef5f63',
    bubble: '#222224',
    mask: 'rgba(0, 0, 0, 0.5)',
  },
};

const STORAGE_KEY_NATIVE = 'whale.nativeMode';

function safeStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * @param {{ onChange?: (state: object) => void, storage?: Storage|null }} [opts]
 */
export function createThemeController({ onChange = () => {}, storage = safeStorage() } = {}) {
  const state = {
    native: true, // DSH 原生模式：界面壳层换成 DSH 客户端语言，游戏画面继续当桌面背景
    dark: false,
    tokens: null, // 宿主下发的原始 token（部分字段可选）
    source: 'fallback', // 'fallback' | 'host'
  };

  const media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function readStoredNative() {
    try {
      const v = storage?.getItem(STORAGE_KEY_NATIVE);
      return v === null || v === undefined ? true : v !== 'off';
    } catch {
      return true;
    }
  }

  function apply() {
    const palette = { ...(state.dark ? DSH_THEME_FALLBACK.dark : DSH_THEME_FALLBACK.light), ...(state.tokens ?? {}) };
    const style = document.documentElement.style;
    for (const [key, cssVar] of Object.entries(DSH_TOKEN_VARS)) {
      if (palette[key]) style.setProperty(cssVar, palette[key]);
    }
    document.body.dataset.native = state.native ? 'on' : 'off';
    document.body.dataset.nativeDark = state.dark ? 'on' : 'off';
    onChange({ ...state });
  }

  function setNativeMode(on, { persist = true } = {}) {
    state.native = !!on;
    if (persist) {
      try { storage?.setItem(STORAGE_KEY_NATIVE, state.native ? 'on' : 'off'); } catch { /* ignore */ }
    }
    apply();
    return state.native;
  }

  function toggleNativeMode() {
    return setNativeMode(!state.native);
  }

  /** 宿主 / 测试注入主题：{ dark?: boolean, tokens?: Record<string,string> }；传 null 恢复内置回退 */
  function setHostTheme(theme) {
    if (theme && typeof theme === 'object') {
      state.source = 'host';
      state.dark = !!theme.dark;
      state.tokens = theme.tokens && typeof theme.tokens === 'object' ? { ...theme.tokens } : null;
    } else {
      state.source = 'fallback';
      state.dark = !!media?.matches;
      state.tokens = null;
    }
    apply();
  }

  function onMessage(e) {
    const data = e.data;
    if (!data || data.source !== 'whale-host' || data.type !== 'theme') return;
    setHostTheme(data.theme);
  }
  window.addEventListener('message', onMessage);
  // 告诉宿主「iframe 侧主题监听已就绪」，宿主收到后会立即回发一次主题
  try { window.parent?.postMessage({ source: 'whale-frame', type: 'ready' }, '*'); } catch { /* ignore */ }

  function onSchemeChange() {
    if (state.source !== 'fallback') return;
    state.dark = !!media?.matches;
    apply();
  }
  media?.addEventListener?.('change', onSchemeChange);

  state.native = readStoredNative();
  state.dark = !!media?.matches;
  apply();

  return {
    get state() { return { ...state }; },
    setNativeMode,
    toggleNativeMode,
    setHostTheme,
    dispose() {
      window.removeEventListener('message', onMessage);
      media?.removeEventListener?.('change', onSchemeChange);
    },
  };
}