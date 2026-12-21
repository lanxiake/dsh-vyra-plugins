/**
 * 居中模态弹窗控制器
 *
 * 职责：
 *   · 开关弹窗（#panel + 遮罩 #panel-mask）：ESC / 点遮罩 / 点关闭按钮都能关
 *   · 头部透明度快速调节（#panel-alpha 滑块，30%–100%）：写 CSS 变量 --panel-alpha，持久化 localStorage
 *   · 打开新内容前先执行上一个内容的 cleanup（例如时钟面板的 setInterval）
 *
 * 具体内容由 src/main.js 根据物件 capability 构建后传入（见 ui/panel-content.js 与 ui/native-views.js）。
 */

const STORAGE_KEY_ALPHA = 'whale.panelAlpha';
const ALPHA_MIN = 0.3;
const ALPHA_MAX = 1;
const ALPHA_DEFAULT = 0.86;
const HIDE_DELAY = 220; // 与 #panel 的 opacity 过渡时长对齐

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function createPanel({ onOpen, onClose } = {}) {
  const panelEl = document.getElementById('panel');
  const maskEl = document.getElementById('panel-mask');
  const titleEl = document.getElementById('panel-title');
  const icoEl = document.getElementById('panel-ico');
  const bodyEl = document.getElementById('panel-body');
  const closeBtn = document.getElementById('panel-close');
  const alphaInput = document.getElementById('panel-alpha');
  const alphaVal = document.getElementById('panel-alpha-val');

  let open = false;
  let hideTimer = null;
  let cleanup = null;
  let alpha = ALPHA_DEFAULT;

  try {
    const stored = parseFloat(window.localStorage.getItem(STORAGE_KEY_ALPHA));
    if (Number.isFinite(stored)) alpha = clamp(stored, ALPHA_MIN, ALPHA_MAX);
  } catch { /* 忽略隐私模式等存储异常 */ }

  function applyAlpha() {
    const pct = Math.round(alpha * 100);
    document.documentElement.style.setProperty('--panel-alpha', alpha.toFixed(2));
    if (alphaInput) alphaInput.value = String(pct);
    if (alphaVal) alphaVal.textContent = `${pct}%`;
    panelEl.style.setProperty('--panel-alpha', alpha.toFixed(2));
  }

  /** 设置弹窗透明度（0.3–1）；persist=false 时不写 localStorage（测试/临时用） */
  function setAlpha(value, { persist = true } = {}) {
    alpha = clamp(Number(value), ALPHA_MIN, ALPHA_MAX);
    applyAlpha();
    if (persist) {
      try { window.localStorage.setItem(STORAGE_KEY_ALPHA, alpha.toFixed(2)); } catch { /* ignore */ }
    }
    return alpha;
  }

  function runCleanup() {
    if (typeof cleanup === 'function') {
      try { cleanup(); } catch { /* ignore */ }
    }
    cleanup = null;
  }

  /**
   * 打开居中弹窗。
   * @param {{ title: string, iconHtml?: string|null, kind?: 'panel'|'chat'|'file.preview', nodes?: Node[], cleanup?: () => void }} opts
   */
  function show({ title, iconHtml = null, kind = 'panel', nodes = [], cleanup: nextCleanup = null }) {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
    runCleanup();
    cleanup = nextCleanup;

    panelEl.dataset.kind = kind;
    titleEl.textContent = title ?? '面板';
    if (iconHtml) {
      icoEl.innerHTML = iconHtml;
      icoEl.hidden = false;
    } else {
      icoEl.innerHTML = '';
      icoEl.hidden = true;
    }
    bodyEl.classList.toggle('flush', kind === 'chat' || kind === 'file.preview');
    bodyEl.replaceChildren(...nodes);

    panelEl.hidden = false;
    maskEl.hidden = false;
    open = true;
    document.body.dataset.panel = 'open';
    // 下一帧再加 .open，让过渡动画能播出来
    requestAnimationFrame(() => {
      panelEl.classList.add('open');
      maskEl.classList.add('open');
    });
    onOpen?.({ title, kind });
  }

  function close() {
    if (!open && panelEl.hidden) return;
    open = false;
    runCleanup();
    panelEl.classList.remove('open');
    maskEl.classList.remove('open');
    document.body.dataset.panel = 'closed';
    onClose?.();
    hideTimer = setTimeout(() => {
      hideTimer = null;
      if (open) return; // 期间又被打开了
      panelEl.hidden = true;
      maskEl.hidden = true;
    }, HIDE_DELAY);
  }

  closeBtn?.addEventListener('click', close);
  maskEl?.addEventListener('click', close);
  alphaInput?.addEventListener('input', () => setAlpha(parseInt(alphaInput.value, 10) / 100));

  applyAlpha();

  return {
    get isOpen() { return open; },
    get alpha() { return alpha; },
    show,
    close,
    setAlpha,
    el: panelEl,
    maskEl,
  };
}