/**
 * 界面右上角透明浮窗（HUD）：时间 + 今日待办 + 日历 / 时钟 / 待办面板入口
 *
 * 设计取舍（对应本轮需求）：
 *   · 时间、待办不再做成沙滩上的 3D 立牌（生硬且占画面），改为贴在界面右上角的透明浮窗；
 *   · 浮窗底色与 Dock / 弹窗共用 --ui-alpha（默认 35% 透明底 + 背景模糊）；
 *   · 待办直接读写 state.status.todos（与待办弹窗同一份数据），点击行切换 完成 / 待办，并派发
 *     whale:status 让 Dock 徽标 / 对话窗胶囊 / 3D 道具同步。
 *
 * DOM 骨架在 index.html（#hud / #hud-clock / #hud-todos），本模块只负责填充与刷新。
 */

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const pad2 = (n) => String(n).padStart(2, '0');
const STATE_TAG = { doing: '进行中', todo: '待办', done: '完成' };

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * @param {{ state: object, actions: { statusChanged?: () => void, openCapability?: (capability: string, title?: string) => void } }} ctx
 */
export function createHud({ state, actions = {} }) {
  const clockBtn = document.getElementById('hud-clock-btn');
  const timeEl = document.getElementById('hud-time');
  const secEl = document.getElementById('hud-sec');
  const dateEl = document.getElementById('hud-date');
  const barEl = document.getElementById('hud-progress-bar');
  const calBtn = document.getElementById('hud-calendar-btn');
  const todosBtn = document.getElementById('hud-todos-btn');
  const countsEl = document.getElementById('hud-todo-counts');
  const listEl = document.getElementById('hud-todo-list');

  /* ---------- 时间（HH:MM + 秒 + 日期星期 + 今日进度条） ---------- */

  function tick() {
    const now = new Date();
    if (timeEl) timeEl.textContent = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
    if (secEl) secEl.textContent = pad2(now.getSeconds());
    if (dateEl) dateEl.textContent = `${now.getMonth() + 1} 月 ${now.getDate()} 日 · ${WEEKDAYS[now.getDay()]}`;
    if (barEl) {
      const secOfDay = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
      barEl.style.width = `${((secOfDay / 86400) * 100).toFixed(2)}%`;
    }
  }
  tick();
  const timer = setInterval(tick, 500);

  /* ---------- 今日待办（与 state.status.todos 同步） ---------- */

  function renderTodos() {
    const todos = state.status.todos ?? [];
    const counts = { doing: 0, todo: 0, done: 0 };
    for (const t of todos) counts[t.state] = (counts[t.state] ?? 0) + 1;
    if (countsEl) countsEl.textContent = `${counts.doing} 进行中 · ${counts.todo} 待办 · ${counts.done} 完成`;
    if (!listEl) return;
    listEl.replaceChildren();
    if (!todos.length) {
      listEl.appendChild(el('p', 'hud-empty', '今天还没有待办，去看海吧～'));
      return;
    }
    todos.forEach((t, idx) => {
      const btn = el('button', `hud-todo ${t.state}`);
      btn.type = 'button';
      btn.dataset.index = String(idx);
      btn.dataset.state = t.state;
      btn.title = '点击标记完成 / 取消完成';
      const check = el('span', 'hud-check', t.state === 'done' ? '✓' : '');
      const text = el('span', 'hud-todo-text', t.text);
      const tag = el('span', 'hud-todo-tag', STATE_TAG[t.state] ?? '待办');
      btn.append(check, text, tag);
      btn.addEventListener('click', () => {
        t.state = t.state === 'done' ? 'todo' : 'done';
        renderTodos();
        actions.statusChanged?.();
      });
      listEl.appendChild(btn);
    });
  }
  renderTodos();
  const onStatus = () => renderTodos();
  window.addEventListener('whale:status', onStatus);

  /* ---------- 面板入口 ---------- */

  const onClock = () => actions.openCapability?.('clock', '时钟 · 时间');
  const onCalendar = () => actions.openCapability?.('calendar', '日历 · 日程');
  const onTodos = () => actions.openCapability?.('todos', '待办 · 今日待办');
  clockBtn?.addEventListener('click', onClock);
  calBtn?.addEventListener('click', onCalendar);
  todosBtn?.addEventListener('click', onTodos);

  return {
    refresh: renderTodos,
    tick,
    dispose() {
      clearInterval(timer);
      window.removeEventListener('whale:status', onStatus);
      clockBtn?.removeEventListener('click', onClock);
      calBtn?.removeEventListener('click', onCalendar);
      todosBtn?.removeEventListener('click', onTodos);
    },
  };
}