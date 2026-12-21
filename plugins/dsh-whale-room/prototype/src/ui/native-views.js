/**
 * DSH 原生风格视图（对话窗 / 文件预览）
 *
 * 按 DSH 客户端信息架构搭建：
 *   · 对话窗：左侧会话侧栏（侧栏底 + 新对话 + 会话列表 + 文件入口）+ 右侧消息流（用户右对齐灰底气泡、AI 头像 + 正文 + 文件卡片）+ 底部圆角输入框（DSH composer）
 *   · 文件预览：左侧文件列表 + 右侧文档预览（--dsh-bg-document-preview 灰底画布 + 白色文档页 + 行号 + 底部状态栏）
 * 样式全部走 .dsh-* 与 --dsh-* token（见 index.html），主题随 DSH 客户端亮暗/强调色变化。
 */

/* ============================================================ 文件样例（文件预览用） */

export const FILE_SAMPLES = [
  {
    id: 'scenes',
    name: 'scenes.js',
    path: 'prototype/src/scenes.js',
    lang: 'JavaScript',
    note: '场景定义（数据驱动）',
    lines: [
      "// 场景定义（数据）：渲染层只消费这些数据，不认识任何具体场景",
      "export const SCENES = {",
      "  island: {",
      "    id: 'island',",
      "    title: '晴海无人小岛',",
      "    theme: { accent: '#2fa9cf', background: 0xbfe8f7 },",
      "    bounds: { minX: 1.2, maxX: 16.0, minZ: 12.8, maxZ: 22.2 },",
      "    lifeSpots: [",
      "      { x: 7.34, z: 13.67 },",
      "      { x: 4.6, z: 18.0 },",
      "      { x: 10.6, z: 19.2 },",
      "    ],",
      "    objects: [",
      "      // 时间 / 日历 / 待办不再做成 3D 立牌：改为界面右上角透明浮窗（src/ui/hud.js）",
      "      { id: 'desk', prefab: 'desk', label: '工作台 · 对话', capability: 'chat' },",
      "      { id: 'hammock', prefab: 'hammock', label: '吊床 · 休息角', capability: 'room.rest' },",
      "    ],",
      "  },",
      "};",
    ],
  },
  {
    id: 'theme',
    name: 'theme.js',
    path: 'prototype/src/ui/theme.js',
    lang: 'JavaScript',
    note: 'DSH 设计 token 跟随（宿主 postMessage）',
    lines: [
      "// 界面统一 DSH 原生：只负责把宿主下发的主题 token 写进 --dsh-* 变量",
      "export const DSH_TOKEN_VARS = {",
      "  bgBase: '--dsh-bg-base',",
      "  labelPrimary: '--dsh-label-primary',",
      "  accent: '--dsh-accent',",
      "};",
      "",
      "export function createThemeController({ onChange }) {",
      "  const state = { dark: false, tokens: null, source: 'fallback' };",
      "  function apply() {",
      "    const palette = { ...(state.dark ? DARK : LIGHT), ...(state.tokens ?? {}) };",
      "    for (const [key, cssVar] of Object.entries(DSH_TOKEN_VARS)) {",
      "      if (palette[key]) document.documentElement.style.setProperty(cssVar, palette[key]);",
      "    }",
      "    document.body.dataset.nativeDark = state.dark ? 'on' : 'off';",
      "    onChange(state);",
      "  }",
      "  window.addEventListener('message', (e) => {",
      "    if (e.data?.type === 'theme') setHostTheme(e.data.theme);",
      "  });",
      "  return { setHostTheme, dispose() { window.removeEventListener('message', onMessage); } };",
      "}",
    ],
  },
  {
    id: 'manifest',
    name: 'manifest.js',
    path: 'prototype/shared/character/manifest.js',
    lang: 'JavaScript',
    note: '角色模型单一来源（换模型只改这里）',
    lines: [
      "// 鲸鱼女仆 · 单一来源清单：主原型与玻璃海共用同一份模型与动作约定",
      "export const CHARACTER_MANIFEST = {",
      "  modelPath: 'assets/character/whale_chibi_anim.glb',",
      "  height: 2.15,",
      "  clips: { IDLE: 'Chibi_Idle', WALK: 'Chibi_Walk', WAVE: 'Chibi_Wave' },",
      "  clipSpecs: {",
      "    Chibi_Idle: { loop: true },",
      "    Chibi_Twirl: { loop: false },",
      "    Chibi_Bow: { loop: false },",
      "  },",
      "  walk: { baseSpeed: 2.2, clipTimeScale: 2.6 },",
      "};",
      "",
      "export function resolveCharacterModelUrl(baseUrl) {",
      "  return new URL(CHARACTER_MANIFEST.modelPath, baseUrl).href;",
      "}",
    ],
  },
  {
    id: 'hud',
    name: 'hud.js',
    path: 'prototype/src/ui/hud.js',
    lang: 'JavaScript',
    note: '右上角透明浮窗：时间 / 今日待办 / 日历入口',
    lines: [
      "// 右上角透明浮窗：时间 + 今日待办（与 state.status.todos 同步）",
      "export function createHud({ state, actions }) {",
      "  const timeEl = document.getElementById('hud-time');",
      "  function tick() {",
      "    const now = new Date();",
      "    timeEl.textContent = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;",
      "  }",
      "  const timer = setInterval(tick, 500);",
      "  function renderTodos() {",
      "    for (const t of state.status.todos ?? []) {",
      "      // 点击切换 完成 / 待办，并派发 whale:status 联动 Dock 与 3D 道具",
      "      t.state = t.state === 'done' ? 'todo' : 'done';",
      "    }",
      "  }",
      "  window.addEventListener('whale:status', renderTodos);",
      "  return { refresh: renderTodos, dispose() { clearInterval(timer); } };",
      "}",
    ],
  },
];

/* ============================================================ 小工具 */

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** 极简 JS 语法着色（够用即可：注释 / 字符串 / 关键字 / 数字） */
function highlightLine(line) {
  let h = escapeHtml(line);
  h = h.replace(/('[^']*'|`[^`]*`)/g, '<span class="s">$1</span>');
  h = h.replace(/(\/\/.*$)/g, '<span class="c">$1</span>');
  h = h.replace(/\b(const|let|function|return|import|export|from|if|else|for|new|async|await|true|false|null)\b/g, '<span class="k">$1</span>');
  return h;
}

/* ============================================================ 对话窗（DSH 聊天界面） */

const CHAT_SESSIONS = [
  { title: '与大肥鱼聊天', time: '现在', active: true },
  { title: '重构鲸屋 3D 场景', time: '2 分钟前' },
  { title: '晴海小岛海滩工位', time: '18 分钟前' },
  { title: '低多边形角色建模讨论', time: '昨天' },
  { title: '插件市场索引', time: '3 天前' },
];

const DEFAULT_REPLY = '好呀，交给我吧～（原型回复）';
const REPLY_FILE = { id: 'scenes', name: 'scenes.js', meta: '场景定义 · 21 行 · JavaScript' };

/**
 * 构造 DSH 风格对话窗。
 * @param {{ messages: Array<{from:'her'|'me', text:string, file?:{id,name,meta}}>, actions: object }} opts
 */
export function buildChatView({ state, messages, actions }) {
  const win = el('div', 'dsh-window dsh-chat');

  /* ---------- 左侧会话侧栏 ---------- */
  const side = el('aside', 'dsh-side');
  const sideTitle = el('div', 'dsh-side-title');
  sideTitle.append(el('i', '', 'DS'), el('span', '', 'DSH · 鲸屋会话'));
  side.appendChild(sideTitle);

  const newBtn = el('button', 'dsh-newbtn', '＋ 新对话');
  newBtn.type = 'button';
  newBtn.addEventListener('click', () => actions.newChat?.());
  side.appendChild(newBtn);
  side.appendChild(el('div', 'dsh-side-label', '最近会话'));

  const sideList = el('div', 'dsh-side-list');
  for (const s of CHAT_SESSIONS) {
    const item = el('button', `dsh-side-item${s.active ? ' active' : ''}`);
    item.type = 'button';
    item.append(el('span', '', s.title), el('small', '', s.time));
    item.addEventListener('click', () => {
      if (s.active) return;
      actions.showToast?.(`打开会话：${s.title}（原型）`);
    });
    sideList.appendChild(item);
  }
  side.appendChild(sideList);

  const sideFoot = el('div', 'dsh-side-foot');
  const fileShortcut = el('button', 'dsh-side-item file');
  fileShortcut.type = 'button';
  fileShortcut.dataset.action = 'open-files';
  fileShortcut.append(el('span', '', '文件预览'), el('small', '', String(FILE_SAMPLES.length)));
  fileShortcut.addEventListener('click', () => actions.openFile?.());
  const todoShortcut = el('button', 'dsh-side-item');
  todoShortcut.type = 'button';
  todoShortcut.append(el('span', '', '任务清单'), el('small', '', String(state.status?.tasks?.doing ?? 0)));
  todoShortcut.addEventListener('click', () => actions.openCapability?.('todos', '待办板 · 今日待办'));
  sideFoot.append(fileShortcut, todoShortcut);
  side.appendChild(sideFoot);
  win.appendChild(side);

  /* ---------- 右侧主区 ---------- */
  const main = el('div', 'dsh-main');
  const head = el('div', 'dsh-main-head');
  head.appendChild(el('b', '', '与大肥鱼聊天'));
  const pill = el('span', 'dsh-pill', state.status?.busy === false ? '空闲休息' : '运行中');
  if (state.status?.busy === false) pill.classList.add('idle');
  head.appendChild(pill);
  main.appendChild(head);

  const msgs = el('div', 'dsh-msgs');
  const render = () => {
    msgs.replaceChildren();
    for (const m of messages) {
      if (m.from === 'me') {
        msgs.appendChild(el('div', 'dsh-msg-me', m.text));
        continue;
      }
      const row = el('div', 'dsh-msg-ai');
      row.appendChild(el('div', 'dsh-avatar', '鲸'));
      const body = el('div', 'dsh-msg-body');
      const name = el('div', 'dsh-msg-name');
      name.append(el('span', '', '大肥鱼'), el('small', '', 'DSH Agent · 刚刚'));
      body.appendChild(name);
      body.appendChild(el('div', 'dsh-msg-text', m.text));
      if (m.file) {
        const card = el('button', 'dsh-filecard');
        card.type = 'button';
        card.dataset.file = m.file.id;
        card.appendChild(el('i', '', 'JS'));
        const info = el('span');
        info.append(el('b', '', m.file.name), el('small', '', m.file.meta));
        card.appendChild(info);
        card.addEventListener('click', () => actions.openFile?.(m.file.id));
        body.appendChild(card);
      }
      row.appendChild(body);
      msgs.appendChild(row);
    }
    msgs.scrollTop = msgs.scrollHeight;
  };
  render();
  main.appendChild(msgs);

  const composer = el('form', 'dsh-composer');
  const box = el('div', 'dsh-composer-box');
  const input = el('textarea');
  input.rows = 1;
  input.placeholder = '给大肥鱼发消息…（Enter 发送，Shift+Enter 换行）';
  input.setAttribute('aria-label', '消息输入框');
  const attach = el('button', 'dsh-iconbtn', '＋');
  attach.type = 'button';
  attach.title = '打开文件预览';
  attach.addEventListener('click', () => actions.openFile?.());
  const send = el('button', 'dsh-iconbtn primary', '↑');
  send.type = 'submit';
  send.title = '发送';
  box.append(input, attach, send);
  const hint = el('div', 'dsh-composer-hint', '内容由 AI 生成，请仔细甄别 · 原型演示数据');
  composer.append(box, hint);
  composer.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    messages.push({ from: 'me', text });
    render();
    actions.sendChat?.(text, () => {
      messages.push({ from: 'her', text: DEFAULT_REPLY, file: REPLY_FILE });
      render();
    });
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      composer.requestSubmit();
    }
  });
  input.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = `${Math.min(96, input.scrollHeight)}px`;
  });
  main.appendChild(composer);
  win.appendChild(main);

  // 状态变化时同步右上角胶囊
  const onStatus = () => {
    const busy = state.status?.busy !== false;
    pill.textContent = busy ? '运行中' : '空闲休息';
    pill.classList.toggle('idle', !busy);
  };
  window.addEventListener('whale:status', onStatus);

  return { nodes: [win], cleanup: () => window.removeEventListener('whale:status', onStatus) };
}

/* ============================================================ 文件预览（DSH 文档预览） */

/**
 * 构造 DSH 风格文件预览。
 * @param {{ fileId?: string, actions: object }} opts
 */
export function buildFilePreviewView({ fileId, actions }) {
  let current = FILE_SAMPLES.find((f) => f.id === fileId) ?? FILE_SAMPLES[0];
  const win = el('div', 'dsh-window dsh-preview');

  /* ---------- 左侧文件列表 ---------- */
  const side = el('aside', 'dsh-side');
  const sideTitle = el('div', 'dsh-side-title');
  sideTitle.append(el('i', '', 'DS'), el('span', '', '工作区 · prototype'));
  side.appendChild(sideTitle);
  side.appendChild(el('div', 'dsh-side-label', '文件'));

  const list = el('div', 'dsh-side-list');
  const items = new Map();
  for (const f of FILE_SAMPLES) {
    const item = el('button', 'dsh-side-item file');
    item.type = 'button';
    item.dataset.file = f.id;
    item.append(el('span', '', f.name));
    item.addEventListener('click', () => {
      current = f;
      render();
    });
    list.appendChild(item);
    items.set(f.id, item);
  }
  side.appendChild(list);
  win.appendChild(side);

  /* ---------- 右侧文档预览 ---------- */
  const main = el('div', 'dsh-preview-main');
  const canvas = el('div', 'dsh-doc-canvas');
  main.appendChild(canvas);
  win.appendChild(main);

  const render = () => {
    for (const [id, item] of items) item.classList.toggle('active', id === current.id);
    win.dataset.file = current.id;

    canvas.replaceChildren();
    const doc = el('div', 'dsh-doc');
    const head = el('div', 'dsh-doc-head');
    head.appendChild(el('b', '', current.name));
    head.appendChild(el('span', 'dsh-pill', current.lang));
    head.appendChild(el('small', '', current.path));
    doc.appendChild(head);

    const code = el('pre', 'dsh-code');
    current.lines.forEach((line, i) => {
      const row = el('span', 'dsh-line');
      row.appendChild(el('i', '', String(i + 1)));
      const c = el('code');
      c.innerHTML = highlightLine(line); // 已转义 + 受控着色
      row.appendChild(c);
      code.appendChild(row);
    });
    doc.appendChild(code);

    const foot = el('div', 'dsh-doc-foot');
    foot.append(
      el('span', '', `${current.name} · ${current.note}`),
      el('span', '', 'UTF-8'),
      el('span', '', current.lang),
      el('span', '', `${current.lines.length} 行`),
    );
    doc.appendChild(foot);
    canvas.appendChild(doc);

    actions.onFileChange?.(current.id);
  };

  render();
  return { nodes: [win], cleanup: () => {} };
}