/**
 * 居中弹窗的功能内容（普通能力卡片）
 *
 * 对话（chat）与文件预览（file.preview）是 DSH 原生大窗，见 ./native-views.js；
 * 这里只放轻量的能力面板：房间设置、会话、插件、任务、Agent、休息角、时钟、日历、待办。
 *
 * 每个 builder：({ def }) => Node[] | { nodes: Node[], cleanup?: () => void }
 */

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const pad2 = (n) => String(n).padStart(2, '0');

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** 标准列表行：标题 + 副标题（可选右侧开关 / 任意元素） */
function row({ title, sub, clickable = false, onClick, trailing, tag = 'div' }) {
  const node = el(tag, `panel-row${clickable ? ' clickable' : ''}`);
  if (tag === 'button') node.type = 'button';
  const info = el('div');
  info.append(el('div', 'row-title', title), el('div', 'row-sub', sub ?? ''));
  node.appendChild(info);
  if (trailing) node.appendChild(trailing);
  if (onClick) node.addEventListener('click', onClick);
  return node;
}

/** 演示用日程（当前月） */
const DEMO_EVENTS = {
  5: '插件市场巡检',
  12: '版本发布 0.2.0',
  21: '鲸屋 3D 原型评审',
  24: '方案评审',
  29: '月度复盘',
};

/**
 * @param {{ state: object, actions: object, chatMessages: Array }} ctx
 * @returns {Record<string, (def: object) => any>}
 */
export function createPanelContent({ state, actions, chatMessages }) {
  const { showToast, openCapability, openFile, newChat, sendChat, statusChanged } = actions;

  return {
    /* ------------------------------------------------------ 原有能力项（移植自旧 CAPABILITY_CONTENT） */
    'room.settings': () => {
      const rows = [
        ['跟随大肥鱼', '镜头默认跟着她走'],
        ['低多边形风格', '平面着色 + 描边感'],
        ['自由视角', '按 F 或点右上角切换'],
      ];
      return rows.map(([title, sub]) => {
        const sw = el('span', 'switch on');
        return row({
          title,
          sub,
          trailing: sw,
          onClick: () => {
            sw.classList.toggle('on');
            showToast(`${title}：${sw.classList.contains('on') ? '开' : '关'}（原型）`);
          },
        });
      });
    },

    'sessions.list': () => {
      const items = [
        ['重构鲸屋 3D 场景', '2 分钟前'],
        ['OrbitControls 跟随后端', '18 分钟前'],
        ['低多边形角色建模讨论', '昨天'],
        ['SDK 接入笔记', '昨天'],
        ['周报草稿', '3 天前'],
      ];
      return items.map(([title, time]) =>
        row({ title, sub: time, tag: 'button', clickable: true, onClick: () => showToast(`打开会话：${title}（原型）`) }),
      );
    },

    'sessions.new': () => {
      const wrap = el('div', 'panel-form');
      const ta = el('textarea');
      ta.placeholder = '输入第一句话…';
      const btn = el('button', 'primary', '开始新会话');
      btn.type = 'button';
      btn.addEventListener('click', () => {
        showToast('已创建新会话（原型）');
        ta.value = '';
      });
      wrap.append(ta, btn);
      return [wrap];
    },

    'plugins.list': () => {
      const items = [
        ['dsh-whale-room', '鲸屋 3D 主题 · 0.2.0'],
        ['vyra-plugin-market', '插件市场 · 0.7.7'],
        ['dsh-im', 'IM 渠道 · 6.0.1'],
        ['dsh-remotion', '视频渲染 · 0.13.3'],
      ];
      return items.map(([name, sub]) => row({ title: name, sub }));
    },

    'plugins.market': () => {
      const wrap = el('div', 'panel-form');
      const input = el('input');
      input.placeholder = '搜索插件…';
      const list = el('div', 'panel-list');
      for (const [name, sub] of [
        ['dsh-agent-teams', '多智能体协作'],
        ['vyra-media-desk', '媒体工作台'],
        ['dsh-sync', '多端同步'],
      ]) {
        list.appendChild(
          row({ title: name, sub, tag: 'button', clickable: true, onClick: () => showToast(`查看插件：${name}（原型）`) }),
        );
      }
      wrap.append(input, list);
      return [wrap];
    },

    'room.rest': () => {
      const wrap = el('div', 'panel-form');
      const p = el('p', 'panel-note', '风轻轻吹着，吊床晃晃悠悠，海浪一下一下拍着岸边。');
      const btn = el('button', 'primary', '让她休息一会儿');
      btn.type = 'button';
      btn.addEventListener('click', () => {
        actions.characterStop?.();
        showToast('她靠进吊床里晃呀晃（原型）');
      });
      wrap.append(p, btn);
      return [wrap];
    },

    'settings.open': () => {
      const items = [
        ['通用设置', '主题、语言、快捷操作'],
        ['模型与 API', '已配置 2 个提供商'],
        ['权限与安全', '沙箱：工作区可写'],
        ['开发者工具', '实验特性、日志'],
      ];
      return items.map(([title, sub]) =>
        row({ title, sub, tag: 'button', clickable: true, onClick: () => showToast(`打开设置：${title}（原型）`) }),
      );
    },

    'tasks.list': () => {
      const note = el('p', 'panel-note', '软木板上的便签——正在进行的任务与待办。');
      const t = state.status.tasks ?? {};
      const items = [
        ['🔴 重构鲸屋场景', `进行中 · 进行中 ${t.doing ?? 0}`],
        ['🟡 写 3D 原型需求', '待办'],
        ['🟢 更新 0.2.0 发布说明', '已完成'],
        ['🔵 整理插件市场索引', '待办'],
      ];
      const rows = items.map(([title, sub]) =>
        row({ title, sub, tag: 'button', clickable: true, onClick: () => showToast(`查看任务：${title}（原型）`) }),
      );
      return [note, ...rows];
    },

    'agents.list': () => {
      const note = el('p', 'panel-note', '潮池里的小鱼——每条对应一个子 Agent：运行中的在池里巡游，空闲的靠在池边。');
      const items = (state.status.agents ?? []).map((a) => [
        a.task ? `${a.name} · ${a.task}` : a.name,
        a.state === 'running' ? '运行中' : '空闲',
      ]);
      return [note, ...items.map(([title, sub]) => row({ title, sub }))];
    },

    /* ------------------------------------------------------ 常驻状态道具（新增） */
    clock: () => {
      const wrap = el('div', 'dsh-panel-pad');

      const nowTile = el('div', 'dsh-tile');
      nowTile.appendChild(el('div', 'dsh-tile-title', '现在'));
      const big = el('div', 'dsh-clock-big');
      const bigTime = el('span');
      const bigZone = el('small', '', 'UTC+8');
      big.append(bigTime, bigZone);
      const dateLine = el('div', 'row-sub');
      nowTile.append(big, dateLine);
      wrap.appendChild(nowTile);

      const worldTile = el('div', 'dsh-tile');
      worldTile.appendChild(el('div', 'dsh-tile-title', '世界时钟'));
      const zones = [
        ['成都', 'Asia/Shanghai'],
        ['东京', 'Asia/Tokyo'],
        ['伦敦', 'Europe/London'],
        ['纽约', 'America/New_York'],
      ];
      const zoneVals = zones.map(([name]) => {
        const kv = el('div', 'dsh-kv');
        const val = el('b');
        kv.append(el('span', '', name), val);
        worldTile.appendChild(kv);
        return val;
      });
      wrap.appendChild(worldTile);

      const planTile = el('div', 'dsh-tile');
      planTile.appendChild(el('div', 'dsh-tile-title', '今日日程'));
      for (const [time, text] of [
        ['09:30', '站会 · 同步昨日进展'],
        ['14:00', '鲸屋 3D 原型评审'],
        ['18:00', '下班 · 去海边走走'],
      ]) {
        const kv = el('div', 'dsh-kv');
        kv.append(el('span', '', time), el('b', '', text));
        planTile.appendChild(kv);
      }
      wrap.appendChild(planTile);

      const tick = () => {
        const now = new Date();
        bigTime.textContent = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
        dateLine.textContent = `${now.getFullYear()} 年 ${now.getMonth() + 1} 月 ${now.getDate()} 日 · ${WEEKDAYS[now.getDay()]}`;
        zones.forEach(([, tz], i) => {
          try {
            zoneVals[i].textContent = new Intl.DateTimeFormat('zh-CN', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
          } catch {
            zoneVals[i].textContent = '--:--';
          }
        });
      };
      tick();
      const timer = setInterval(tick, 1000);
      return { nodes: [wrap], cleanup: () => clearInterval(timer) };
    },

    calendar: () => {
      const wrap = el('div', 'dsh-panel-pad');
      const now = new Date();
      let view = new Date(now.getFullYear(), now.getMonth(), 1);

      const tile = el('div', 'dsh-tile');
      const head = el('div', 'dsh-tile-title');
      head.style.display = 'flex';
      head.style.alignItems = 'center';
      head.style.justifyContent = 'space-between';
      const title = el('span');
      const nav = el('span');
      nav.style.display = 'flex';
      nav.style.gap = '4px';
      const prev = el('button', 'dsh-iconbtn', '‹');
      const next = el('button', 'dsh-iconbtn', '›');
      prev.type = 'button';
      next.type = 'button';
      prev.title = '上个月';
      next.title = '下个月';
      nav.append(prev, next);
      head.append(title, nav);

      const grid = el('div', 'dsh-cal-grid');
      const foot = el('p', 'panel-note');
      foot.style.marginTop = '10px';
      tile.append(head, grid, foot);
      wrap.append(tile);

      const render = () => {
        const y = view.getFullYear();
        const m = view.getMonth();
        title.textContent = `${y} 年 ${m + 1} 月`;
        grid.replaceChildren();
        for (const w of ['日', '一', '二', '三', '四', '五', '六']) grid.appendChild(el('b', '', w));
        const firstDow = new Date(y, m, 1).getDay();
        const daysInMonth = new Date(y, m + 1, 0).getDate();
        const prevDays = new Date(y, m, 0).getDate();
        const isThisMonth = y === now.getFullYear() && m === now.getMonth();
        const events = isThisMonth ? DEMO_EVENTS : {};
        for (let i = 0; i < 42; i++) {
          const dayNum = i - firstDow + 1;
          let label;
          let dim = false;
          if (dayNum < 1) {
            label = prevDays + dayNum;
            dim = true;
          } else if (dayNum > daysInMonth) {
            label = dayNum - daysInMonth;
            dim = true;
          } else {
            label = dayNum;
          }
          const cell = el('div', 'dsh-cal-cell');
          if (dim) cell.classList.add('dim');
          if (isThisMonth && !dim && label === now.getDate()) cell.classList.add('today');
          if (!dim && events[label]) cell.classList.add('has-event');
          cell.textContent = String(label);
          cell.title = !dim && events[label] ? `${m + 1} 月 ${label} 日 · ${events[label]}` : `${m + 1} 月 ${label} 日`;
          if (!dim) {
            cell.addEventListener('click', () => {
              showToast(`${m + 1} 月 ${label} 日 · ${events[label] ?? '暂无安排'}（原型）`);
            });
          }
          grid.appendChild(cell);
        }
        const monthsEvents = Object.keys(events).length;
        foot.textContent = monthsEvents
          ? `本月 ${monthsEvents} 场日程 · 蓝底为今天，带圆点的日期有安排`
          : '本月暂无日程 · 适合安心写代码';
      };
      prev.addEventListener('click', () => {
        view = new Date(view.getFullYear(), view.getMonth() - 1, 1);
        render();
      });
      next.addEventListener('click', () => {
        view = new Date(view.getFullYear(), view.getMonth() + 1, 1);
        render();
      });
      render();
      return [wrap];
    },

    todos: () => {
      const wrap = el('div', 'dsh-panel-pad');
      const stats = el('div', 'dsh-stat-row');
      const statVals = {};
      for (const [key, label] of [
        ['doing', '进行中'],
        ['todo', '待办'],
        ['done', '完成'],
      ]) {
        const t = el('div', 'dsh-tile');
        statVals[key] = el('div', 'dsh-stat-num', '0');
        t.append(statVals[key], el('div', 'dsh-tile-title', label));
        stats.appendChild(t);
      }
      wrap.appendChild(stats);

      const listTile = el('div', 'dsh-tile');
      listTile.appendChild(el('div', 'dsh-tile-title', '任务清单 · 点击切换状态'));
      const list = el('div');
      listTile.appendChild(list);
      wrap.appendChild(listTile);

      const form = el('form', 'panel-form');
      form.style.flexDirection = 'row';
      form.style.gap = '8px';
      const input = el('input');
      input.placeholder = '添加一条待办…';
      input.style.flex = '1';
      const add = el('button', 'primary', '添加');
      add.type = 'submit';
      form.append(input, add);
      wrap.appendChild(form);

      const STATE_META = {
        doing: ['进行中', 'doing'],
        todo: ['待办', ''],
        done: ['完成', 'done'],
      };

      const render = () => {
        const todos = state.status.todos ?? [];
        const counts = { doing: 0, todo: 0, done: 0 };
        for (const t of todos) counts[t.state] = (counts[t.state] ?? 0) + 1;
        for (const k of Object.keys(statVals)) statVals[k].textContent = String(counts[k]);

        list.replaceChildren();
        if (!todos.length) {
          list.appendChild(el('p', 'panel-note', '今天还没有待办，去看海吧～'));
          return;
        }
        todos.forEach((t, idx) => {
          const meta = STATE_META[t.state] ?? STATE_META.todo;
          const r = el('div', `dsh-todo-row ${meta[1]}`.trim());
          r.dataset.index = String(idx);
          r.dataset.state = t.state;
          const check = el('span', 'dsh-todo-check', t.state === 'done' ? '✓' : '');
          const text = el('span', 'dsh-todo-text', t.text);
          const tag = el('span', 'dsh-todo-tag', meta[0]);
          r.append(check, text, tag);
          r.addEventListener('click', () => {
            t.state = t.state === 'done' ? 'todo' : 'done';
            render();
            statusChanged?.();
          });
          list.appendChild(r);
        });
      };

      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) return;
        state.status.todos = state.status.todos ?? [];
        state.status.todos.push({ text, state: 'todo' });
        input.value = '';
        render();
        statusChanged?.();
      });

      render();
      return [wrap];
    },
  };
}