/**
 * 晴海无人小岛 · 沙滩办公区常驻状态面板（与「A 字状态告示牌」同一套路：canvas 动态贴图 + 木质立牌）
 *
 * · desk-clock     时钟立牌：实时 HH:MM:SS + 日期/星期 + 一天进度条
 * · desk-calendar  台历挂架：当月月历，今天高亮，有日程的日期带圆点
 * · todo-board     待办白板：联动 state.status.todos，显示 进行中 / 待办 / 完成 与完成进度
 *
 * 三个面板只在内容 key 变化时才重绘 canvas（时钟每秒一次，日历/待办状态变化时一次），开销极低。
 */

import * as THREE from 'three';
import { part } from '../kit.js';

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const FONT = '"Microsoft YaHei", "PingFang SC", sans-serif';
const pad2 = (n) => String(n).padStart(2, '0');

/* ------------------------------------------------------------ 公共小工具 */

function makeCanvasTexture(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { ctx, tex };
}

/** 屏幕面片：MeshBasicMaterial（不受光照/色调映射影响，保持文字鲜亮） */
function makeScreen(tex, w, h) {
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
}

/** 截断文字到 maxWidth（超出加省略号） */
function fitText(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > maxWidth) s = s.slice(0, -1);
  return `${s}…`;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/* ============================================================ 时钟立牌 */

const CLOCK_W = 512;
const CLOCK_H = 384;

function drawClock(ctx, now) {
  ctx.fillStyle = '#fffaf0';
  ctx.fillRect(0, 0, CLOCK_W, CLOCK_H);
  ctx.strokeStyle = '#d9b98e';
  ctx.lineWidth = 14;
  ctx.strokeRect(7, 7, CLOCK_W - 14, CLOCK_H - 14);

  // 顶部色带
  ctx.fillStyle = '#2fa9cf';
  ctx.fillRect(14, 14, CLOCK_W - 28, 64);
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 36px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('● 鲸屋时钟 · NOW', CLOCK_W / 2, 47);

  // 主时间 HH:MM:SS
  const hh = pad2(now.getHours());
  const mm = pad2(now.getMinutes());
  const ss = pad2(now.getSeconds());
  ctx.fillStyle = '#22313f';
  ctx.font = '700 96px Consolas, "Courier New", monospace';
  ctx.fillText(`${hh}:${mm}:${ss}`, CLOCK_W / 2, 152);

  // 日期 / 星期
  ctx.fillStyle = '#3e4f5e';
  ctx.font = `700 40px ${FONT}`;
  ctx.fillText(`${now.getMonth() + 1} 月 ${now.getDate()} 日 · ${WEEKDAYS[now.getDay()]}`, CLOCK_W / 2, 228);

  // 时区
  ctx.fillStyle = '#8a94a0';
  ctx.font = `500 28px ${FONT}`;
  ctx.fillText('UTC+8 · 晴海时间', CLOCK_W / 2, 272);

  // 一天进度条
  const dayFrac = (now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds()) / 86400;
  const bx = 40;
  const bw = CLOCK_W - 80;
  roundRect(ctx, bx, 306, bw, 18, 9);
  ctx.fillStyle = '#e3eef3';
  ctx.fill();
  if (dayFrac > 0.005) {
    roundRect(ctx, bx, 306, Math.max(18, bw * dayFrac), 18, 9);
    ctx.fillStyle = '#f2b441';
    ctx.fill();
  }
  ctx.fillStyle = '#9aa4ae';
  ctx.font = `600 22px ${FONT}`;
  ctx.textAlign = 'right';
  ctx.fillText(`今日已过 ${Math.round(dayFrac * 100)}%`, bx + bw, 350);
}

export function createClockPost(kit) {
  const g = new THREE.Group();
  const { ctx, tex } = makeCanvasTexture(CLOCK_W, CLOCK_H);

  const wood = kit.mat(0xe0c39a);
  const woodDark = kit.mat(0xb9966b);
  const cap = kit.mat(0x5f8fa6);

  // 两根立柱 + 底座
  for (const sx of [-1, 1]) {
    part(g, new THREE.BoxGeometry(0.11, 1.2, 0.11), woodDark, [sx * 0.5, 0.6, -0.02]);
    part(g, new THREE.BoxGeometry(0.3, 0.08, 0.46), wood, [sx * 0.5, 0.04, 0.02]);
  }
  // 屏幕外框 + 顶部小檐
  part(g, new THREE.BoxGeometry(1.36, 1.04, 0.08), wood, [0, 1.5, 0]);
  part(g, new THREE.BoxGeometry(1.46, 0.08, 0.18), cap, [0, 2.06, 0.01]);
  // 顶部运行指示小灯（慢闪）
  const lampMat = new THREE.MeshBasicMaterial({ color: 0x3ddc84, toneMapped: false });
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), lampMat);
  lamp.position.set(0.56, 2.17, 0.04);
  g.add(lamp);

  const screen = makeScreen(tex, 1.24, 0.93);
  screen.position.set(0, 1.5, 0.043);
  g.add(screen);

  let lastKey = '';
  const update = (t) => {
    lamp.scale.setScalar(0.85 + 0.25 * (0.5 + 0.5 * Math.sin(t * 4)));
    const now = new Date();
    const key = `${now.getHours()}|${now.getMinutes()}|${now.getSeconds()}|${now.getDate()}`;
    if (key === lastKey) return;
    lastKey = key;
    drawClock(ctx, now);
    tex.needsUpdate = true;
  };
  update(0);
  g.userData.animate = (t) => update(t);
  return g;
}

/* ============================================================ 台历挂架 */

const CAL_W = 480;
const CAL_H = 540;
const CAL_EVENTS = [5, 12, 24, 29]; // 演示日程日（当月）

function drawCalendar(ctx, now) {
  const year = now.getFullYear();
  const month = now.getMonth();
  const today = now.getDate();

  ctx.fillStyle = '#fffaf0';
  ctx.fillRect(0, 0, CAL_W, CAL_H);
  ctx.strokeStyle = '#d9b98e';
  ctx.lineWidth = 14;
  ctx.strokeRect(7, 7, CAL_W - 14, CAL_H - 14);

  // 顶部色带
  ctx.fillStyle = '#f06a7e';
  ctx.fillRect(14, 14, CAL_W - 28, 78);
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 46px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${year} 年 ${month + 1} 月`, CAL_W / 2, 54);

  // 星期表头
  const x0 = 38;
  const cellW = (CAL_W - x0 * 2) / 7;
  ctx.font = `700 27px ${FONT}`;
  for (let i = 0; i < 7; i++) {
    ctx.fillStyle = i === 0 || i === 6 ? '#e0566a' : '#6e6e73';
    ctx.fillText('日一二三四五六'[i], x0 + cellW * (i + 0.5), 128);
  }

  // 日期格
  const firstDow = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const prevDays = new Date(year, month, 0).getDate();
  const rowH = 54;
  const gridTop = 152;
  for (let row = 0; row < 6; row++) {
    for (let col = 0; col < 7; col++) {
      const idx = row * 7 + col;
      const dayNum = idx - firstDow + 1;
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
      const cx = x0 + cellW * (col + 0.5);
      const cy = gridTop + row * rowH + rowH / 2;
      const isToday = !dim && label === today;
      if (isToday) {
        ctx.fillStyle = '#2fa9cf';
        ctx.beginPath();
        ctx.arc(cx, cy, 21, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = isToday ? '#ffffff' : dim ? '#c3c9cf' : col === 0 || col === 6 ? '#d0566a' : '#3e4f5e';
      ctx.font = `${isToday ? 700 : 600} 26px ${FONT}`;
      ctx.fillText(String(label), cx, cy + 1);
      if (!dim && !isToday && CAL_EVENTS.includes(label)) {
        ctx.fillStyle = '#f2b441';
        ctx.beginPath();
        ctx.arc(cx, cy + 19, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // 底部说明
  ctx.fillStyle = '#8a94a0';
  ctx.font = `600 24px ${FONT}`;
  ctx.fillText(`今天 · ${month + 1} 月 ${today} 日 ${WEEKDAYS[now.getDay()]} · 本月 ${CAL_EVENTS.length} 场日程`, CAL_W / 2, 512);
}

export function createCalendarBoard(kit) {
  const g = new THREE.Group();
  const { ctx, tex } = makeCanvasTexture(CAL_W, CAL_H);

  const wood = kit.mat(0xe0c39a);
  const woodDark = kit.mat(0xb9966b);
  const cap = kit.mat(0xd66a7c);

  // 画架式支腿（两根斜撑 + 底座）
  for (const sx of [-1, 1]) {
    part(g, new THREE.BoxGeometry(0.1, 1.42, 0.1), woodDark, [sx * 0.42, 0.7, -0.08], [-0.16, 0, 0]);
    part(g, new THREE.BoxGeometry(0.28, 0.08, 0.48), wood, [sx * 0.42, 0.04, 0]);
  }
  // 板面外框 + 顶部横檐 + 底部托条
  part(g, new THREE.BoxGeometry(1.14, 1.24, 0.08), wood, [0, 1.62, 0], [-0.05, 0, 0]);
  part(g, new THREE.BoxGeometry(1.24, 0.07, 0.18), cap, [0, 2.27, -0.03]);
  part(g, new THREE.BoxGeometry(1.2, 0.07, 0.2), woodDark, [0, 0.99, 0.06]);

  const screen = makeScreen(tex, 1.02, 1.12);
  screen.position.set(0, 1.62, 0.052);
  screen.rotation.x = -0.05;
  g.add(screen);

  let lastKey = '';
  const update = () => {
    const now = new Date();
    const key = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
    if (key === lastKey) return;
    lastKey = key;
    drawCalendar(ctx, now);
    tex.needsUpdate = true;
  };
  update();
  g.userData.animate = () => update();
  return g;
}

/* ============================================================ 待办白板 */

const TODO_W = 480;
const TODO_H = 440;

const TODO_STATE_META = {
  doing: { label: '进行中', color: '#2f7fd8', tagBg: '#dcebff' },
  todo: { label: '待办', color: '#e8a54b', tagBg: '#fdeed3' },
  done: { label: '完成', color: '#2fb37a', tagBg: '#daf3e6' },
};

function drawTodos(ctx, status) {
  const todos = Array.isArray(status.todos) ? status.todos : [];
  const doing = todos.filter((t) => t.state === 'doing').length;
  const done = todos.filter((t) => t.state === 'done').length;

  ctx.fillStyle = '#fffaf0';
  ctx.fillRect(0, 0, TODO_W, TODO_H);
  ctx.strokeStyle = '#d9b98e';
  ctx.lineWidth = 14;
  ctx.strokeRect(7, 7, TODO_W - 14, TODO_H - 14);

  // 顶部色带（有进行中 → 蓝绿，全部完成 / 空闲 → 暖橙）
  ctx.fillStyle = doing > 0 ? '#2fb37a' : '#e8a54b';
  ctx.fillRect(14, 14, TODO_W - 28, 70);
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 38px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(doing > 0 ? '● 今日待办 · 进行中' : '○ 今日待办 · 待安排', 34, 50);
  ctx.textAlign = 'right';
  ctx.font = `700 34px ${FONT}`;
  ctx.fillText(`${todos.length}`, TODO_W - 34, 50);

  // 待办行（最多 4 行）
  const rows = todos.slice(0, 4);
  rows.forEach((item, i) => {
    const st = TODO_STATE_META[item.state] ? item.state : item.done ? 'done' : 'todo';
    const meta = TODO_STATE_META[st];
    const y = 128 + i * 66;
    // 复选框
    ctx.strokeStyle = meta.color;
    ctx.lineWidth = 4;
    if (st === 'done') {
      ctx.fillStyle = meta.color;
      roundRect(ctx, 34, y - 15, 30, 30, 7);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(40, y + 1);
      ctx.lineTo(47, y + 8);
      ctx.lineTo(58, y - 7);
      ctx.stroke();
    } else if (st === 'doing') {
      roundRect(ctx, 34, y - 15, 30, 30, 7);
      ctx.stroke();
      ctx.fillStyle = meta.color;
      ctx.beginPath();
      ctx.arc(49, y, 7, 0, Math.PI * 2);
      ctx.fill();
    } else {
      roundRect(ctx, 34, y - 15, 30, 30, 7);
      ctx.stroke();
    }
    // 文本
    ctx.fillStyle = st === 'done' ? '#9aa4ae' : '#3e2f22';
    ctx.font = `${st === 'done' ? 500 : 700} 30px ${FONT}`;
    ctx.textAlign = 'left';
    const text = fitText(ctx, String(item.text ?? ''), 272);
    ctx.fillText(text, 80, y + 1);

    // 状态标签
    const tagW = 78;
    const tagX = TODO_W - 34 - tagW;
    ctx.fillStyle = meta.tagBg;
    roundRect(ctx, tagX, y - 17, tagW, 34, 17);
    ctx.fill();
    ctx.fillStyle = meta.color;
    ctx.font = `700 21px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText(meta.label, tagX + tagW / 2, y + 1);

    // 分隔线
    if (i < rows.length - 1) {
      ctx.strokeStyle = '#efe2cf';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(34, y + 33);
      ctx.lineTo(TODO_W - 34, y + 33);
      ctx.stroke();
    }
  });
  if (!rows.length) {
    ctx.fillStyle = '#9aa4ae';
    ctx.font = `600 30px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('今天还没有待办，去看海吧～', TODO_W / 2, 220);
  }

  // 底部进度条
  const bx = 34;
  const bw = TODO_W - 68;
  const by = 374;
  roundRect(ctx, bx, by, bw, 16, 8);
  ctx.fillStyle = '#ead7bd';
  ctx.fill();
  if (done > 0) {
    roundRect(ctx, bx, by, Math.max(16, (bw * done) / Math.max(1, todos.length)), 16, 8);
    ctx.fillStyle = '#34c759';
    ctx.fill();
  }
  ctx.fillStyle = '#6e6e73';
  ctx.font = `600 25px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.fillText(`完成 ${done} / ${todos.length}`, bx, 416);
  ctx.textAlign = 'right';
  ctx.fillText(`进行中 ${doing}`, bx + bw, 416);
}

export function createTodoBoard(kit, status = {}) {
  const g = new THREE.Group();
  const { ctx, tex } = makeCanvasTexture(TODO_W, TODO_H);

  const wood = kit.mat(0xe0c39a);
  const woodDark = kit.mat(0xb9966b);
  const cap = kit.mat(0x7aa07f);

  // A 字支架
  for (const sx of [-1, 1]) {
    part(g, new THREE.BoxGeometry(0.1, 1.08, 0.1), woodDark, [sx * 0.5, 0.54, -0.02]);
    part(g, new THREE.BoxGeometry(0.28, 0.08, 0.46), wood, [sx * 0.5, 0.04, 0.02]);
  }
  // 板面 + 顶檐
  part(g, new THREE.BoxGeometry(1.34, 1.2, 0.08), wood, [0, 1.42, 0]);
  part(g, new THREE.BoxGeometry(1.42, 0.07, 0.17), cap, [0, 2.07, 0.01]);

  const screen = makeScreen(tex, 1.2, 1.06);
  screen.position.set(0, 1.42, 0.043);
  g.add(screen);

  let lastKey = '';
  const update = () => {
    const todos = Array.isArray(status.todos) ? status.todos : [];
    const key = todos.map((t) => `${t.text}:${t.state ?? (t.done ? 'done' : 'todo')}`).join('|');
    if (key === lastKey) return;
    lastKey = key;
    drawTodos(ctx, status);
    tex.needsUpdate = true;
  };
  update();
  g.userData.animate = () => update();
  return g;
}