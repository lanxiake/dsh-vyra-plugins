/**
 * 晴海无人小岛（B″ 海滩工位）e2e 验证（鲸屋 3D 原型）
 *
 * 用法：node prototype/test/island.e2e.mjs
 *       node prototype/test/island.e2e.mjs --swiftshader   （无 GPU 时软渲染）
 *
 * 脚本会自己探活 / 启动 prototype/serve.mjs（127.0.0.1:5190），跑完把自己起的服务器关掉。
 *
 * 验证点：
 *   1. 首屏 island：底部 Dock 单排展示 12 个道具入口；8 个工位物件 + 7 个海岛生活道具都在（v0.15 共 15 个物件）
 *   1b. 真实 GLB 角色（大肥鱼 Chibi 骨骼模型，16 段动画 + 烘焙跟随 + 表情）就位、待机姿势正确；悬停/点击角色立即开面板并挥手
 *   1c. 右上角透明浮窗 HUD：时间（HH:MM + 秒 + 日期星期 + 今日进度）实时走动；今日待办列表可勾选联动；默认 35% 透明底；
 *       3 块 3D 状态立牌（clock / calendar / todos）已移除
 *   2. 点「展开 ▴」→ Dock 变成多排卡片（副标题出现）；再点「收起 ▾」回到单排
 *   3. 点「收起工位」→ 沙滩工位整体收起（8 个 office 物件隐藏），海岛生活道具仍在；
 *      「展开工位」→ 工位恢复（缩放回 1）
 *   4. 工位收起时点 Dock 里的办公物件 → 自动展开工位 → 面板立即打开（不等角色走过去）
 *   4b. 居中模态弹窗 + 界面透明度滑块（默认 35%，--ui-alpha / whale.uiAlpha 持久化，弹窗 / Dock / 浮窗同步）
 *   4c. DSH 原生风对话窗（侧栏/消息流/composer）与文件预览（文件侧栏 + 文档页 + 行号）
 *   4d. 时钟 / 日历 / 待办弹窗（日历由右上角浮窗「日历」按钮进入；待办与 state.status.todos 联动）
 *   4e. 统一 DSH 原生界面（无「界面切换」按钮）+ 宿主 postMessage 主题 token 跟随
 *   4f. WASD 移动人物（相机相对方向、行走动画、松手回待机、抢占点击寻路、输入框内不触发）
 *   5. setStatus 联动：Dock 状态文案 / 子 Agent & 任务便签徽标 / 空闲时灯暗鱼歇
 *   6. 全程无控制台错误
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '../../../vyra-free-theme/node_modules/playwright-core/index.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const PROTO = resolve(here, '..');
const SHOTS = process.env.WHALE_SHOTS || resolve(PROTO, 'shots');
const BASE = 'http://127.0.0.1:5190/';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const browserArgs = process.argv.includes('--swiftshader')
  ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  : ['--use-angle=default', '--enable-gpu', '--ignore-gpu-blocklist'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function reachable() {
  try {
    const res = await fetch(BASE, { method: 'HEAD' });
    return res.ok || res.status === 404;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------ 结果记录 */

const results = [];
function check(name, cond, detail = '') {
  results.push({ name, ok: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}

/* ------------------------------------------------------------ 服务器 */

let server = null;
if (!(await reachable())) {
  server = spawn(process.execPath, [resolve(PROTO, 'serve.mjs'), '--port', '5190'], { stdio: 'ignore' });
  for (let i = 0; i < 50 && !(await reachable()); i++) await sleep(100);
}
if (!(await reachable())) {
  console.error('server not reachable:', BASE);
  process.exit(1);
}

mkdirSync(SHOTS, { recursive: true });

/* ------------------------------------------------------------ 浏览器 */

const browser = await chromium.launch({ executablePath: CHROME, args: browserArgs });
const page = await browser.newPage({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push('console: ' + m.text());
});
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

/**
 * 截图落盘：Windows 上编辑器 / git diff / 同步盘可能短暂占用目标文件（open 报 UNKNOWN），
 * 失败后重试几次，不让一次文件占用把整条 e2e 中断。
 */
async function shot(name) {
  const target = resolve(SHOTS, name);
  let lastError = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await page.screenshot({ path: target });
      return;
    } catch (err) {
      lastError = err;
      await sleep(600);
    }
  }
  throw lastError;
}

/** Dock 里每个按钮的顶部位置（去重后的行数） */
const dockRows = () =>
  page.evaluate(() => {
    // 只统计底栏本体按钮（「更多」浮层里的自有项绝对定位在上方，不算底栏行）
    const tops = [...document.querySelectorAll('#dock .dock-item')]
      .filter((el) => !el.closest('.whale-dock-extra'))
      .map((el) => Math.round(el.getBoundingClientRect().top / 8));
    return new Set(tops).size;
  });

/** 物件分组可见性快照 */
const officeSnapshot = () =>
  page.evaluate(() => {
    const out = { office: {}, other: {} };
    for (const [id, e] of window.__whale.world.byId) {
      (e.def.group === 'office' ? out.office : out.other)[id] = {
        visible: e.group.visible,
        scale: +e.group.scale.x.toFixed(3),
      };
    }
    return out;
  });

try {
  /* 1. 首屏 island */
  await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => document.body.dataset.ready === 'true', null, { timeout: 60000 });
  await page.waitForFunction(() => document.body.dataset.character === 'ready', null, { timeout: 30000 });
  await page.waitForTimeout(1400);
  check('首屏进入 island', (await page.evaluate(() => window.__whale.state.sceneId)) === 'island');

  /* 1b. 真实 3D 角色（GLB 骨骼动画）已加载并接入场景 */
  const charInfo = await page.evaluate(() => {
    const { character } = window.__whale;
    let meshes = 0;
    character.model?.traverse((o) => { if (o.isMesh) meshes++; });
    return {
      state: document.body.dataset.character,
      hasModel: !!character.model,
      meshes,
      animations: character.animations,
      stats: character.stats,
      scale: +character.root.scale.x.toFixed(2),
      clip: character.state.clip,
      mode: character.mode,
      inScene: !!character.root.parent,
    };
  });
  check(
    '真实 GLB 角色就位（Chibi 骨骼模型 + 16 段动画 + 56 骨 + 烘焙跟随/表情）',
    charInfo.state === 'ready' && charInfo.hasModel && charInfo.meshes === 22
      && charInfo.animations.length === 16
      && ['V2_Walk', 'V2_Jump', 'Eat', 'Type', 'Sleep', 'Talk', 'Think'].every((a) => charInfo.animations.includes(a))
      && charInfo.stats?.bones === 56 && charInfo.stats?.springJoints === 0 && charInfo.stats?.faceTargets >= 6 && charInfo.inScene,
    `meshes=${charInfo.meshes} anim=${charInfo.animations.length} spring=${charInfo.stats?.springJoints} face=${charInfo.stats?.faceTargets}`,
  );
  const idleClips = ['V2_Observe', 'V2_Breathe', 'Nod', 'Laugh', 'Bow'];
  check('角色默认待机姿势（V2_Observe / 待机小动作）', charInfo.mode === 'idle' && idleClips.includes(charInfo.clip), `clip=${charInfo.clip}`);

  // 点角色：立即打开「大肥鱼 · 对话」面板，同时切到挥手动画（V2_Greet），不等动作播完
  const charScreen = await page.evaluate(() => {
    const { character, camera, THREE } = window.__whale;
    character.stop();
    const p = character.root.position.clone().add(new THREE.Vector3(0, 1.0, 0));
    p.project(camera);
    return { x: (p.x * 0.5 + 0.5) * innerWidth, y: (-p.y * 0.5 + 0.5) * innerHeight };
  });
  await page.mouse.move(charScreen.x, charScreen.y);
  await page.waitForTimeout(80);
  const cursorHover = await page.evaluate(() => document.getElementById('scene').style.cursor);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForFunction(() => document.body.dataset.panel === 'open', null, { timeout: 2500 });
  const charClick = await page.evaluate(() => ({
    title: document.querySelector('#panel-title').textContent,
    mode: window.__whale.character.mode,
    clip: window.__whale.character.state.clip,
  }));
  check('悬停角色光标变 pointer（拾取代理命中）', cursorHover === 'pointer', cursorHover);
  check('点角色立即打开对话面板并挥手（V2_Greet）', charClick.title.includes('大肥鱼') && (charClick.mode === 'wave' || charClick.clip === 'V2_Greet'), JSON.stringify(charClick));
  await shot('island-character.png');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.body.dataset.panel !== 'open', null, { timeout: 5000 });
  await page.waitForFunction(() => window.__whale.character.mode === 'idle', null, { timeout: process.argv.includes('--swiftshader') ? 20000 : 6000 });
  await page.evaluate(() => window.__whale.character.stop());
  await page.waitForTimeout(250);

  const dockInfo = await page.evaluate(() => ({
    native: [...document.querySelectorAll('#dock .dock-item:not(.dock-own-item):not(.whale-dock-more)')].map((b) => b.dataset.id),
    own: [...document.querySelectorAll('#dock .whale-dock-extra .dock-own-item')].map((b) => b.dataset.id),
    more: document.getElementById('dock-more')?.textContent.trim(),
    expanded: document.getElementById('dock').dataset.expanded,
    extraVisibility: getComputedStyle(document.getElementById('whale-dock-extra')).visibility,
  }));
  check(
    'Dock 底栏 8 个 DSH 原生项（对话 / 新会话 / 历史会话 / 任务便签 / 子 Agent / 已装插件 / 插件市场 / 设置）',
    dockInfo.native.join(',') === 'desk,bottle,bookshelf,memo,fishtank,pegboard,cart,toolbox',
    dockInfo.native.join(','),
  );
  check(
    '鲸屋自有 4 项（房间设置 / 休息角 / 玻璃海 / 隐去界面）收在「更多」浮层里，默认收起',
    dockInfo.own.join(',') === 'lamp,hammock,portal-sea,focus' && dockInfo.more === '更多' && dockInfo.expanded === 'false' && dockInfo.extraVisibility === 'hidden',
    `${dockInfo.own.join(',')} more=${dockInfo.more} expanded=${dockInfo.expanded} vis=${dockInfo.extraVisibility}`,
  );
  const dockIds = [...dockInfo.native, ...dockInfo.own];
  check('Dock 默认单排（全部底栏按钮顶部对齐）', (await dockRows()) === 1);

  const OFFICE_IDS = ['desk', 'lamp', 'bottle', 'fishtank', 'toolbox', 'memo', 'hologram', 'cart'];
  const LIFE_IDS = ['tide', 'beach-kitchen', 'fishing-pier', 'lounge', 'campfire', 'hammock', 'stargazer'];
  const snap0 = await officeSnapshot();
  check(
    '8 个花架工位物件（花架工位 / 台灯 / 漂流瓶 / 鱼缸 / 工具箱 / 便签本 / 全息屏 / 小推车）都在且可见',
    Object.keys(snap0.office).length === 8 && OFFICE_IDS.every((id) => snap0.office[id]?.visible),
    Object.keys(snap0.office).join(','),
  );
  check(
    '7 个海岛生活道具（潮汐站 / 厨房 / 钓鱼码头 / 躺椅 / 篝火 / 吊床 / 观星木阁）可见',
    LIFE_IDS.every((id) => snap0.other[id]?.visible) && Object.keys(snap0.other).length === 7,
    Object.keys(snap0.other).join(','),
  );
  check(
    '3 块 3D 状态立牌已移除（场景里没有 clock / calendar / todos 物件，改由右上角浮窗承担）',
    ['clock', 'calendar', 'todos'].every((id) => !snap0.office[id] && !snap0.other[id]) && !dockIds.includes('clock') && !dockIds.includes('calendar') && !dockIds.includes('todos'),
  );
  check(
    '天空之城已移除：场景只剩 island / glass-water；v6 没有 3D 传送门，玻璃海入口保留在 Dock「更多」里',
    await page.evaluate((ids) => Object.keys(window.__whale.SCENES).sort().join(',') === 'glass-water,island' && !window.__whale.SCENES.sky
      && !window.__whale.world.byId.has('portal') && !window.__whale.world.byId.has('portal-sea') && ids.includes('portal-sea'), dockIds),
  );

  /* 1c. 右上角透明浮窗 HUD：时间 + 今日待办（默认 35% 透明底） */
  const hud0 = await page.evaluate(() => {
    const r = document.getElementById('hud').getBoundingClientRect();
    const cardBg = getComputedStyle(document.getElementById('hud-clock')).backgroundColor;
    const slash = cardBg.match(/\/\s*([\d.]+)\s*\)/);
    const todoBg = getComputedStyle(document.getElementById('hud-todos')).backgroundColor;
    const slash2 = todoBg.match(/\/\s*([\d.]+)\s*\)/);
    return {
      right: Math.round(innerWidth - r.right),
      top: Math.round(r.top),
      inTopRight: r.left > innerWidth * 0.7 && r.top < 80,
      time: document.getElementById('hud-time').textContent,
      sec: document.getElementById('hud-sec').textContent,
      date: document.getElementById('hud-date').textContent,
      clockAlpha: slash ? parseFloat(slash[1]) : NaN,
      todoAlpha: slash2 ? parseFloat(slash2[1]) : NaN,
      todos: [...document.querySelectorAll('#hud-todo-list .hud-todo')].map((b) => b.dataset.state),
      counts: document.getElementById('hud-todo-counts').textContent,
      progress: parseFloat(document.getElementById('hud-progress-bar').style.width) || 0,
    };
  });
  check(
    '右上角透明浮窗：时间（HH:MM + 秒 + 日期星期 + 今日进度）',
    hud0.inTopRight && /^\d{2}:\d{2}$/.test(hud0.time) && /^\d{2}$/.test(hud0.sec) && hud0.date.includes('月') && hud0.date.includes('日') && hud0.progress > 0,
    JSON.stringify({ right: hud0.right, top: hud0.top, time: `${hud0.time}:${hud0.sec}`, date: hud0.date }),
  );
  check(
    '右上角透明浮窗：今日待办（4 条 + 1 进行中 · 2 待办 · 1 完成）',
    hud0.todos.join(',') === 'doing,todo,done,todo' && hud0.counts === '1 进行中 · 2 待办 · 1 完成',
    hud0.counts,
  );
  check(
    '浮窗为透明面板（时间卡 / 待办卡底色不透明度 = 35%）',
    Math.abs(hud0.clockAlpha - 0.35) < 0.02 && Math.abs(hud0.todoAlpha - 0.35) < 0.02,
    JSON.stringify({ clockAlpha: hud0.clockAlpha, todoAlpha: hud0.todoAlpha }),
  );
  const t1 = await page.evaluate(() => `${document.getElementById('hud-time').textContent}:${document.getElementById('hud-sec').textContent}`);
  let t2 = t1;
  try {
    await page.waitForFunction(
      (prev) => `${document.getElementById('hud-time').textContent}:${document.getElementById('hud-sec').textContent}` !== prev,
      t1,
      { timeout: 5000 },
    );
  } catch {}
  t2 = await page.evaluate(() => `${document.getElementById('hud-time').textContent}:${document.getElementById('hud-sec').textContent}`);
  check('浮窗时间实时走动（每秒刷新）', t1 !== t2, `${t1} → ${t2}`);

  // 浮窗待办点击切换状态（完成 ↔ 待办），并与 state.status.todos 联动；随后切回原状态
  await page.click('#hud-todo-list .hud-todo[data-index="1"]');
  await page.waitForTimeout(180);
  const hudToggle1 = await page.evaluate(() => ({
    state: window.__whale.state.status.todos[1].state,
    counts: document.getElementById('hud-todo-counts').textContent,
  }));
  await page.click('#hud-todo-list .hud-todo[data-index="1"]');
  await page.waitForTimeout(180);
  const hudToggle2 = await page.evaluate(() => ({
    state: window.__whale.state.status.todos[1].state,
    counts: document.getElementById('hud-todo-counts').textContent,
  }));
  check(
    '浮窗待办点击可切换完成 / 待办，并与 state.status.todos 联动',
    hudToggle1.state === 'done' && hudToggle1.counts === '1 进行中 · 1 待办 · 2 完成'
      && hudToggle2.state === 'todo' && hudToggle2.counts === '1 进行中 · 2 待办 · 1 完成',
    `${JSON.stringify(hudToggle1)} → ${JSON.stringify(hudToggle2)}`,
  );
  await shot('island-hud.png');
  await shot('island-beach.png');

  /* 2. Dock「更多」原地向上浮出 4 个鲸屋自有项，不改底栏尺寸位置 */
  const moreBefore = await page.evaluate(() => {
    const rectOf = (el) => {
      const r = el.getBoundingClientRect();
      return [r.left, r.top, r.right, r.bottom].map((n) => Math.round(n));
    };
    return { dock: rectOf(document.getElementById('dock')), wrap: rectOf(document.querySelector('.dock-more-wrap')) };
  });
  await page.click('#dock-more');
  await page.waitForTimeout(450);
  const moreOpen = await page.evaluate(() => {
    const r = document.getElementById('dock').getBoundingClientRect();
    const wrap = document.querySelector('.dock-more-wrap').getBoundingClientRect();
    const extra = document.getElementById('whale-dock-extra');
    const ex = extra.getBoundingClientRect();
    const cs = getComputedStyle(extra);
    return {
      expanded: document.getElementById('dock').dataset.expanded,
      aria: document.getElementById('dock-more').getAttribute('aria-expanded'),
      visibility: cs.visibility,
      opacity: +cs.opacity,
      count: extra.querySelectorAll('.dock-own-item').length,
      extraTop: Math.round(ex.top),
      extraBottom: Math.round(ex.bottom),
      dockTop: Math.round(r.top),
      dock: [r.left, r.top, r.right, r.bottom].map((n) => Math.round(n)),
      wrap: [wrap.left, wrap.top, wrap.right, wrap.bottom].map((n) => Math.round(n)),
    };
  });
  check(
    '点「更多」原位向上展开 4 个鲸屋自有项（浮层在底栏上方，底栏位置尺寸不变）',
    moreOpen.expanded === 'true' && moreOpen.aria === 'true' && moreOpen.visibility === 'visible' && moreOpen.opacity > 0.9
      && moreOpen.count === 4 && moreOpen.extraBottom <= moreOpen.dockTop + 1 && moreOpen.extraTop < moreOpen.dockTop
      && JSON.stringify(moreOpen.dock) === JSON.stringify(moreBefore.dock) && JSON.stringify(moreOpen.wrap) === JSON.stringify(moreBefore.wrap),
    JSON.stringify(moreOpen),
  );
  await shot('island-dock-more.png');

  // 点浮层里的自有项 → 打开对应弹窗并自动收起
  await page.click('.whale-dock-extra .dock-own-item[data-id="lamp"]');
  await page.waitForFunction(() => document.body.dataset.panel === 'open', null, { timeout: 3000 });
  const lampPanel = await page.evaluate(() => ({
    title: document.getElementById('panel-title').textContent,
    kind: document.getElementById('panel').dataset.kind,
    expanded: document.getElementById('dock').dataset.expanded,
  }));
  check('「更多」里的房间设置可点击：打开房间设置面板并收起浮层', lampPanel.title.includes('房间设置') && lampPanel.expanded === 'false', JSON.stringify(lampPanel));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.body.dataset.panel !== 'open', null, { timeout: 3000 });

  // Esc / 点外部 收起浮层
  await page.click('#dock-more');
  await page.waitForTimeout(220);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(180);
  check('Esc 收起「更多」浮层', (await page.evaluate(() => document.getElementById('dock').dataset.expanded)) === 'false');
  await page.click('#dock-more');
  await page.waitForTimeout(220);
  await page.evaluate(() => document.body.click());
  await page.waitForTimeout(180);
  check('点浮层外部收起「更多」', (await page.evaluate(() => document.getElementById('dock').dataset.expanded)) === 'false');
  await page.waitForTimeout(420);

  /* 3. 工位整体收起 / 展开 */
  await page.click('#office-btn');
  await page.waitForTimeout(150);
  // 极端负载下偶发点击未生效（按钮动画期间），补一次点击再等待状态生效
  if (await page.evaluate(() => window.__whale.state.officeOpen !== false)) {
    await page.click('#office-btn');
  }
  await page.waitForFunction(
    () => {
      const e = window.__whale.world?.byId.get('desk');
      return e?.fold === 0 && !e.group.visible;
    },
    null,
    { polling: 80, timeout: 12000 },
  );
  await page.waitForTimeout(500);
  const snapFold = await officeSnapshot();
  check('点「收起工位」→ body[data-office=folded]', (await page.evaluate(() => document.body.dataset.office)) === 'folded');
  check('8 个工位物件全部收起隐藏', Object.keys(snapFold.office).length === 8 && Object.values(snapFold.office).every((v) => !v.visible));
  check('海岛生活道具（7 个）不受影响', LIFE_IDS.every((id) => snapFold.other[id]?.visible));
  check('按钮文案变为「展开工位」', (await page.evaluate(() => document.querySelector('#office-btn').textContent)).includes('展开'));
  check('收起后没有残留名牌', await page.evaluate(() => ![...document.querySelectorAll('.label')].some((l) => l.style.display !== 'none' && l.dataset.id === 'desk')));
  await shot('island-office-folded.png');

  /* 4. 工位收起时点 Dock 的办公物件 → 自动展开 + 面板立即打开（不必等角色走过去） */
  const clickAt = Date.now();
  await page.click('.dock-item[data-id="desk"]');
  await page.waitForFunction(() => document.body.dataset.office === 'open', null, { timeout: 5000 });
  check('点 Dock 办公物件会自动把工位展开', true);
  await page.waitForFunction(() => document.body.dataset.panel === 'open', null, { timeout: 4000 });
  const panelDelay = Date.now() - clickAt;
  check('面板无需等角色走到就打开（< 2.5s）', panelDelay < 2500, `delay=${panelDelay}ms`);
  await page.waitForTimeout(600);
  check('打开的是对话面板（标题为「对话」）', (await page.evaluate(() => document.querySelector('#panel-title').textContent)).includes('对话'));
  const deskBack = await page.evaluate(() => {
    const e = window.__whale.world.byId.get('desk');
    return { visible: e.group.visible, scale: +e.group.scale.x.toFixed(3), base: e.def.scale ?? 1 };
  });
  check('「展开工位」→ 工位恢复原尺寸', deskBack.visible && Math.abs(deskBack.scale - deskBack.base) < 0.02, JSON.stringify(deskBack));
  await shot('island-panel.png');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.body.dataset.panel !== 'open', null, { timeout: 5000 });
  check('Esc 关闭面板', true);

  /* 4b. 居中弹窗 + 界面透明度（默认 35%，滑块联动 Dock / 浮窗 / 弹窗并持久化） */
  await page.click('.dock-item[data-id="desk"]');
  await page.waitForFunction(() => document.body.dataset.panel === 'open', null, { timeout: 3000 });
  await page.waitForTimeout(420);
  const modal = await page.evaluate(() => {
    const p = document.getElementById('panel');
    const r = p.getBoundingClientRect();
    const cs = getComputedStyle(p);
    const mask = document.getElementById('panel-mask');
    const alphaOf = (el) => {
      const bg = getComputedStyle(el).backgroundColor;
      const m = bg.match(/\/\s*([\d.]+)\s*\)/);
      return m ? parseFloat(m[1]) : parseFloat(bg.split(',').pop());
    };
    return {
      cx: Math.round(r.left + r.width / 2),
      cy: Math.round(r.top + r.height / 2),
      position: cs.position,
      maskOpen: mask.classList.contains('open') && !mask.hidden,
      kind: p.dataset.kind,
      hasAlphaSlider: !!document.getElementById('panel-alpha') && !!document.getElementById('panel-alpha-val'),
      uiVar: getComputedStyle(document.documentElement).getPropertyValue('--ui-alpha').trim(),
      slider: document.getElementById('panel-alpha').value,
      label: document.getElementById('panel-alpha-val').textContent,
      panelAlpha: alphaOf(p),
      dockAlpha: alphaOf(document.getElementById('dock')),
      hudAlpha: alphaOf(document.getElementById('hud-todos')),
      brandAlpha: alphaOf(document.querySelector('.brand')),
      hasNativeToggle: !!document.getElementById('native-btn'),
    };
  });
  check(
    '菜单在屏幕中央以弹窗打开（居中模态 + 遮罩）',
    modal.position === 'fixed' && Math.abs(modal.cx - 720) <= 2 && Math.abs(modal.cy - 405) <= 2 && modal.maskOpen,
    JSON.stringify({ cx: modal.cx, cy: modal.cy }),
  );
  check('弹窗头部有透明度快速调节滑块', modal.hasAlphaSlider);
  check(
    '界面默认透明底 35%（弹窗 / Dock / 浮窗 / 顶栏 底色不透明度一致 = 0.35）',
    modal.uiVar === '0.35' && modal.slider === '35' && modal.label === '35%'
      && Math.abs(modal.panelAlpha - 0.35) < 0.02 && Math.abs(modal.dockAlpha - 0.35) < 0.02
      && Math.abs(modal.hudAlpha - 0.35) < 0.02 && Math.abs(modal.brandAlpha - 0.35) < 0.02,
    JSON.stringify({ uiVar: modal.uiVar, label: modal.label, panelAlpha: modal.panelAlpha, dockAlpha: modal.dockAlpha, hudAlpha: modal.hudAlpha, brandAlpha: modal.brandAlpha }),
  );

  await page.evaluate(() => {
    const input = document.getElementById('panel-alpha');
    input.value = '55';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForTimeout(320); // 等底色过渡走完
  const alphaInfo = await page.evaluate(() => {
    const alphaOf = (el) => {
      const bg = getComputedStyle(el).backgroundColor;
      const m = bg.match(/\/\s*([\d.]+)\s*\)/);
      return m ? parseFloat(m[1]) : parseFloat(bg.split(',').pop());
    };
    return {
      cssVar: getComputedStyle(document.documentElement).getPropertyValue('--ui-alpha').trim(),
      label: document.getElementById('panel-alpha-val').textContent,
      panelAlpha: alphaOf(document.getElementById('panel')),
      dockAlpha: alphaOf(document.getElementById('dock')),
      hudAlpha: alphaOf(document.getElementById('hud-clock')),
      stored: localStorage.getItem('whale.uiAlpha'),
    };
  });
  check(
    '调透明度：--ui-alpha / 百分比 / 弹窗+Dock+浮窗 底色 / 本地持久化 同步生效',
    alphaInfo.cssVar === '0.55' && alphaInfo.label === '55%' && alphaInfo.stored === '0.55'
      && Math.abs(alphaInfo.panelAlpha - 0.55) < 0.02 && Math.abs(alphaInfo.dockAlpha - 0.55) < 0.02
      && Math.abs(alphaInfo.hudAlpha - 0.55) < 0.02,
    JSON.stringify(alphaInfo),
  );
  await shot('island-panel-alpha.png');
  await page.evaluate(() => {
    localStorage.removeItem('whale.uiAlpha');
    window.__whale.setPanelAlpha(0.35, { persist: false });
  });
  await page.waitForTimeout(260);

  /* 4c. DSH 原生对话窗：侧栏 + 消息流 + 输入框；发消息、点文件卡片进预览 */
  check(
    '对话是 DSH 原生大窗（侧栏会话 + 消息流 + composer + 文件卡片）',
    modal.kind === 'chat' && (await page.evaluate(
      () =>
        !!document.querySelector('#panel .dsh-side') &&
        !!document.querySelector('#panel .dsh-msgs') &&
        !!document.querySelector('#panel .dsh-composer-box textarea') &&
        !!document.querySelector('#panel .dsh-filecard') &&
        !!document.querySelector('#panel .dsh-side-item.file'),
    )),
  );
  await page.fill('.dsh-composer-box textarea', '帮我看看今天的待办');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('#panel .dsh-msg-ai').length >= 2, null, { timeout: 5000 });
  check(
    '对话可发送（用户气泡 + 角色回复）',
    await page.evaluate(() => {
      const me = document.querySelector('#panel .dsh-msg-me');
      return !!me && me.textContent.includes('待办') && document.querySelectorAll('#panel .dsh-msg-ai').length === 2;
    }),
  );
  await page.click('#panel .dsh-filecard');
  await page.waitForTimeout(450);
  const preview = await page.evaluate(() => {
    const p = document.getElementById('panel');
    return {
      kind: p.dataset.kind,
      file: p.dataset.file,
      lines: document.querySelectorAll('#panel .dsh-line').length,
      files: document.querySelectorAll('#panel .dsh-side-item.file').length,
      hasDoc: !!document.querySelector('#panel .dsh-doc-canvas .dsh-doc'),
      title: document.getElementById('panel-title').textContent,
    };
  });
  check(
    '文件卡片 → DSH 风文件预览（文件侧栏 + 文档页 + 行号）',
    preview.kind === 'file.preview' && preview.file === 'scenes' && preview.lines >= 12 && preview.files === 4 && preview.hasDoc && preview.title.includes('scenes.js'),
    JSON.stringify(preview),
  );
  await page.click('#panel .dsh-side-item.file[data-file="theme"]');
  await page.waitForTimeout(300);
  check(
    '预览侧栏可切换文件（theme.js）',
    await page.evaluate(() => document.getElementById('panel').dataset.file === 'theme' && document.querySelector('#panel .dsh-code').textContent.includes('createThemeController')),
  );
  await shot('island-file-preview.png');
  await page.mouse.click(40, 405); // 点遮罩关闭
  await page.waitForFunction(() => document.body.dataset.panel !== 'open', null, { timeout: 3000 });
  check('点遮罩关闭弹窗', true);

  /* 4d. 时钟 / 日历 / 待办弹窗（日历 / 待办由右上角浮窗进入；含联动） */
  // 浮窗「日历」按钮 → 日历弹窗
  await page.click('#hud-calendar-btn');
  await page.waitForFunction(() => document.body.dataset.panel === 'open', null, { timeout: 3000 });
  await page.waitForTimeout(350);
  const calPanel = await page.evaluate(() => ({
    title: document.getElementById('panel-title').textContent,
    cells: document.querySelectorAll('#panel .dsh-cal-cell').length,
    today: document.querySelector('#panel .dsh-cal-cell.today')?.textContent ?? '',
    events: document.querySelectorAll('#panel .dsh-cal-cell.has-event').length,
  }));
  check(
    '浮窗「日历」→ 日历弹窗（当月 42 格，今天高亮，日程圆点）',
    calPanel.cells === 42 && calPanel.today === String(new Date().getDate()) && calPanel.events >= 3 && calPanel.title.includes('日历'),
    JSON.stringify(calPanel),
  );
  await page.keyboard.press('Escape');
  await page.waitForTimeout(320);

  // 浮窗时间 → 时钟弹窗（实时 HH:MM:SS + 世界时钟）
  await page.click('#hud-clock-btn');
  await page.waitForFunction(() => document.body.dataset.panel === 'open', null, { timeout: 3000 });
  await page.waitForTimeout(350);
  const clockPanel = await page.evaluate(() => ({
    title: document.getElementById('panel-title').textContent,
    big: document.querySelector('#panel .dsh-clock-big span')?.textContent ?? '',
    body: document.getElementById('panel-body').textContent,
  }));
  check(
    '浮窗时间 → 时钟弹窗（实时 HH:MM:SS + 世界时钟）',
    /^\d{2}:\d{2}:\d{2}$/.test(clockPanel.big) && clockPanel.body.includes('世界时钟') && clockPanel.title.includes('时钟'),
    JSON.stringify({ title: clockPanel.title, big: clockPanel.big }),
  );
  await page.keyboard.press('Escape');
  await page.waitForTimeout(320);

  // 浮窗「管理」按钮 → 待办弹窗（清单 + 统计）
  await page.click('#hud-todos-btn');
  await page.waitForFunction(() => document.body.dataset.panel === 'open', null, { timeout: 3000 });
  await page.waitForTimeout(350);
  const todoPanel0 = await page.evaluate(() => ({
    title: document.getElementById('panel-title').textContent,
    rows: document.querySelectorAll('#panel .dsh-todo-row').length,
    stats: [...document.querySelectorAll('#panel .dsh-stat-num')].map((n) => n.textContent),
  }));
  check(
    '浮窗「管理」→ 待办弹窗（清单 + 进行中/待办/完成统计）',
    todoPanel0.rows === 4 && todoPanel0.stats.join('/') === '1/2/1' && todoPanel0.title.includes('待办'),
    JSON.stringify(todoPanel0),
  );
  await page.click('#panel .dsh-todo-row[data-index="1"]');
  await page.waitForTimeout(250);
  const todoPanel1 = await page.evaluate(() => ({
    states: window.__whale.state.status.todos.map((t) => t.state).join(','),
    stats: [...document.querySelectorAll('#panel .dsh-stat-num')].map((n) => n.textContent).join('/'),
  }));
  check('待办勾选联动 state.status.todos 与统计', todoPanel1.states === 'doing,done,done,todo' && todoPanel1.stats === '1/1/2', JSON.stringify(todoPanel1));
  await page.fill('#panel .panel-form input', '补充一条测试待办');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(250);
  check('待办可新增', await page.evaluate(() => window.__whale.state.status.todos.length === 5 && document.querySelectorAll('#panel .dsh-todo-row').length === 5));
  await shot('island-todos-panel.png');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(320);

  /* 4e. 统一 DSH 原生界面（无界面切换按钮）+ 宿主主题 token 跟随 */
  const native0 = await page.evaluate(() => ({
    native: document.body.dataset.native,
    hasToggle: !!document.getElementById('native-btn'),
    labelPrimary: getComputedStyle(document.documentElement).getPropertyValue('--dsh-label-primary').trim(),
    btnRadius: getComputedStyle(document.getElementById('mode-btn')).borderRadius,
    dockRadius: getComputedStyle(document.getElementById('dock')).borderRadius,
    dockItemRadius: getComputedStyle(document.querySelector('.dock-item')).borderRadius,
  }));
  check(
    '界面统一 DSH 原生交互（无「原生 / 沉浸玻璃」切换按钮，DSH token 已注入，DSH 圆角）',
    native0.native === 'on' && !native0.hasToggle && native0.labelPrimary.length > 0
      && native0.btnRadius === '8px' && native0.dockRadius === '16px' && native0.dockItemRadius === '11px',
    JSON.stringify(native0),
  );

  const themeDark = await page.evaluate(async () => {
    // 固定本地时间为正午，验证「DSH 深色主题 → 小岛强制夜晚」「浅色 → 回到本地白天」
    const RealDate = Date;
    globalThis.Date = class extends RealDate {
      constructor(...args) {
        super(...(args.length ? args : ['2026-12-21T12:00:00']));
      }
      static now() {
        return new RealDate('2026-12-21T12:00:00').getTime();
      }
    };
    try {
      window.__whale.setTimeOfDay(null);
      window.postMessage({ source: 'whale-host', type: 'theme', theme: { dark: true, tokens: { accent: '#ff5500' } } }, '*');
      await new Promise((r) => setTimeout(r, 1500)); // 确认主题切换不会改变昼夜
      const dark = {
        dark: document.body.dataset.nativeDark,
        native: document.body.dataset.native,
        bgBase: getComputedStyle(document.documentElement).getPropertyValue('--dsh-bg-base').trim(),
        accent: getComputedStyle(document.documentElement).getPropertyValue('--dsh-accent').trim(),
        phase: window.__whale.getTimeState().phase,
        timeDark: window.__whale.getTimeState().dark,
        night: window.__whale.getTimeState().night,
      };
      window.postMessage({ source: 'whale-host', type: 'theme', theme: { dark: false, tokens: { accent: '#ff5500' } } }, '*');
      await new Promise((r) => setTimeout(r, 180));
      const light = { phase: window.__whale.getTimeState().phase, dark: document.body.dataset.nativeDark, timeDark: window.__whale.getTimeState().dark };
      return { ...dark, lightPhase: light.phase, lightDark: light.dark, lightTimeDark: light.timeDark };
    } finally {
      globalThis.Date = RealDate;
    }
  });
  check('宿主 postMessage 下发主题：深色 token + 强调色跟随', themeDark.dark === 'on' && themeDark.bgBase === '#151517' && themeDark.accent === '#ff5500', JSON.stringify(themeDark));
  check(
    '本地正午切换深浅主题，晴海小岛始终保持白天',
    themeDark.timeDark === true && themeDark.phase === 'day' && themeDark.night === 0 && themeDark.lightPhase === 'day' && themeDark.lightDark === 'off' && themeDark.lightTimeDark === false,
    JSON.stringify({ phase: themeDark.phase, night: themeDark.night, lightPhase: themeDark.lightPhase, lightDark: themeDark.lightDark }),
  );
  await page.evaluate(() => window.__whale.setNativeTheme(null));
  await page.waitForTimeout(150);
  check('恢复内置回退主题', await page.evaluate(() => document.body.dataset.nativeDark === 'off'));

  /* 4g. v0.7 时间系统：本地四时段切换 + 夜晚银河/星座/月亮/萤火 + 海面与曝光变化 */
  const timeCheck = await page.evaluate(() => {
    const w = window.__whale;
    const shell = w.world.group.children.find((c) => c.userData?.interactive === false);
    const atmo = shell.children[0];
    const scene = w.world.group.parent;
    const snap = () => ({
      state: w.getTimeState(),
      exposure: +w.renderer.toneMappingExposure.toFixed(3),
      fog: scene.fog.color.getHex(),
      fogDensity: +scene.fog.density.toFixed(6),
      daySky: atmo.children[0].visible,
      skyTint: atmo.children[0].material.color.getHex(),
      nightSky: atmo.children[2].visible && atmo.children[2].material.opacity > 0.9,
      stars: atmo.children[3].visible,
      sun: w.world.sky.parts.sun.visible,
      moon: atmo.children[4].visible,
      fireflies: atmo.children[6].visible,
    });
    const phases = Object.keys(w.timePhases);
    w.setTimeOfDay('day');
    const day = snap();
    w.setTimeOfDay('golden');
    const golden = snap();
    w.setTimeOfDay('night');
    const night = snap();
    w.setTimeOfDay('day');
    return { phases, day, golden, night, labels: w.TIME_PHASE_LABELS, handlers: w.world.timeHandlers.length };
  });
  check(
    '时间系统提供 dawn / day / golden / night 四个时段与中文标签',
    timeCheck.phases.join(',') === 'dawn,day,golden,night' && timeCheck.labels.day === '白天' && timeCheck.labels.night === '夜晚',
    timeCheck.phases.join(','),
  );
  check(
    '白天：日光全景、无银河/月亮/萤火',
    timeCheck.day.state.phase === 'day' && timeCheck.day.state.night === 0 && timeCheck.day.sun && timeCheck.day.daySky && !timeCheck.day.nightSky && !timeCheck.day.stars && !timeCheck.day.moon && !timeCheck.day.fireflies,
    JSON.stringify(timeCheck.day),
  );
  check(
    '夜晚：银河夜空 + 闪烁星 + 月亮 + 萤火，曝光/雾色/海面整体变暗变冷',
    timeCheck.night.state.phase === 'night' && timeCheck.night.state.night >= 0.99 && !timeCheck.night.sun && !timeCheck.night.daySky && timeCheck.night.nightSky && timeCheck.night.stars && timeCheck.night.moon && timeCheck.night.fireflies
      && timeCheck.night.exposure < timeCheck.day.exposure && timeCheck.night.fog !== timeCheck.day.fog && timeCheck.night.fogDensity !== timeCheck.day.fogDensity,
    JSON.stringify({ exposure: [timeCheck.day.exposure, timeCheck.night.exposure], fog: [timeCheck.day.fog, timeCheck.night.fog], lights: timeCheck.night }),
  );
  check(
    '黄昏：暖色天空 + 暖色灯光与雾色（night 系数保持 0，仅白昼层染金）',
    timeCheck.golden.state.phase === 'golden' && timeCheck.golden.state.night === 0 && timeCheck.golden.daySky && !timeCheck.golden.nightSky
      && timeCheck.golden.skyTint !== 0xffffff && timeCheck.golden.skyTint !== timeCheck.day.skyTint
      && timeCheck.golden.fog !== timeCheck.day.fog && timeCheck.golden.exposure !== timeCheck.day.exposure,
    JSON.stringify({ phase: timeCheck.golden.state.phase, skyTint: timeCheck.golden.skyTint.toString(16), daySky: timeCheck.golden.daySky, dayTint: timeCheck.day.skyTint.toString(16) }),
  );
  check('场景时间回调已接入（天空/海洋/生态 + 花架灯串/全息屏/潮汐塔/厨房/码头/休闲区/篝火）', timeCheck.handlers >= 7, `handlers=${timeCheck.handlers}`);

  /* 4h. v0.8 全息投影屏 / 活动锚点 / 绕泻湖寻路 / 海岛生活道具交互 */
  const v07Info = await page.evaluate(() => {
    const w = window.__whale;
    const h = w.world.byId.get('hologram').group.userData.hologram;
    const b = w.world.def.bounds;
    const acts = w.world.objects.map((o) => ({ id: o.def.id, a: o.def.activity })).filter((x) => x.a);
    const inBounds = acts.filter(({ a }) => a.x >= b.minX && a.x <= b.maxX && a.z >= b.minZ && a.z <= b.maxZ);
    const fish = acts.find(({ id }) => id === 'fishing-pier')?.a;
    const spawn = w.SCENES.island.spawn;
    const route = fish && b.route ? b.route({ x: spawn.x, z: spawn.z }, { x: fish.x, z: fish.z }) : undefined;
    return {
      holo: {
        has: !!h,
        screenW: h?.screen?.geometry?.parameters?.width ?? 0,
        screenH: h?.screen?.geometry?.parameters?.height ?? 0,
        canvasW: h?.screenMat?.map?.image?.width ?? 0,
        canvasH: h?.screenMat?.map?.image?.height ?? 0,
        opacity: h?.screenMat?.opacity ?? 0,
      },
      total: w.world.objects.length,
      acts: acts.length,
      inBounds: inBounds.length,
      kinds: [...new Set(acts.map(({ a }) => a.kind))].sort().join(','),
      hoursOk: acts.every(({ a }) => Array.isArray(a.hours) && a.hours.length > 0 && typeof a.kind === 'string' && typeof a.facing === 'number'),
      route: route === undefined ? 'none' : route === null ? 'null' : route.length,
      lagoonPath: b.route ? b.route({ x: spawn.x, z: spawn.z }, { x: 14.6, z: 17.6 }) : null,
    };
  });
  check(
    '全息投影屏：1.7×1.37 悬浮屏 + 496×400 CanvasTexture + 半透明（v6 尺寸，不遮鱼缸/人物）',
    v07Info.holo.has && v07Info.holo.screenW === 1.7 && v07Info.holo.screenH === 1.37 && v07Info.holo.canvasW === 496 && v07Info.holo.canvasH === 400 && v07Info.holo.opacity >= 0.9,
    JSON.stringify(v07Info.holo),
  );
  check(
    '15 个场景物件全部带活动锚点（工种/朝向/时段/容量），且都在人物可达边界内',
    v07Info.total === 15 && v07Info.acts === 15 && v07Info.inBounds === 15 && v07Info.hoursOk && ['browse', 'cook', 'fire', 'fishing', 'read', 'rest', 'stargaze', 'touch', 'watch', 'work'].every((k) => v07Info.kinds.includes(k)),
    `total=${v07Info.total} acts=${v07Info.acts} inBounds=${v07Info.inBounds} kinds=${v07Info.kinds}`,
  );
  check(
    '寻路：去钓鱼可到达；泻湖浅水已放开可涉水（返回可走路径）',
    v07Info.route !== null && Array.isArray(v07Info.lagoonPath),
    `route=${v07Info.route} lagoonPath=${Array.isArray(v07Info.lagoonPath)}`,
  );

  const idleActivity = await page.evaluate(async () => {
    const w = window.__whale;
    const orig = Math.random;
    w.character.stop();
    await new Promise((r) => setTimeout(r, 80));
    Math.random = () => 0; // 强制走「活动锚点」分支并选第一个可达锚点
    let ok = false;
    try {
      ok = w.tryIdleLife();
    } finally {
      Math.random = orig;
    }
    const t = w.character.state.walkTarget;
    const b = w.world.def.bounds;
    const anchor = w.world.objects.some((o) => o.def.activity && Math.abs(o.def.activity.x - t?.x) < 1e-6 && Math.abs(o.def.activity.z - t?.z) < 1e-6);
    const res = { ok, mode: w.character.mode, target: t, anchor, inBounds: !!t && t.x >= b.minX && t.x <= b.maxX && t.z >= b.minZ && t.z <= b.maxZ };
    w.character.stop();
    return res;
  });
  check(
    '空闲自主活动：tryIdleLife 会挑选当前时段可达的活动锚点并走过去',
    idleActivity.ok && idleActivity.mode === 'walk' && idleActivity.anchor && idleActivity.inBounds,
    JSON.stringify(idleActivity),
  );

  /* 4h2. v0.11 物件碰撞（角色不可穿模）+ 摆放编辑碰撞 */
  const collisionInfo = await page.evaluate(() => {
    const w = window.__whale;
    const col = w.world.collision;
    const b = w.world.bounds;
    const desk = w.world.byId.get('desk');
    const table = col.shapesOfEntry(desk)[0];
    const kitchen = w.world.byId.get('beach-kitchen');
    const kx = kitchen.def.position[0];
    const kz = kitchen.def.position[2];
    const free = col.nearestFree(kx, kz, { bounds: b });
    const anchorsBlocked = w.world.objects
      .filter((o) => (o.def.stand && col.blockedAt(o.def.stand.x, o.def.stand.z)) || (o.def.activity && col.blockedAt(o.def.activity.x, o.def.activity.z)))
      .map((o) => o.def.id);
    const route = col.route({ x: 8.84, z: 20.42 }, { x: kx, z: kz }, b) ?? [];
    return {
      deskBlocked: col.blockedAt(table.x, table.z),
      kitchenBlocked: col.blockedAt(kx, kz),
      anchorsBlocked,
      freeOk: !!free && !col.blockedAt(free.x, free.z) && !!b.constrain(free.x, free.z),
      routeLegs: route.length,
      legsClear: route.every((p) => !!b.constrain(p.x, p.z)),
      conflictDesk: w.placeConflict('toolbox', table.x, table.z),
      conflictFree: w.placeConflict('toolbox', 9.3, 25.3),
    };
  });
  check(
    'v0.11 物件碰撞：工作台/厨房柜体挡人、15 个物件锚点不落在碰撞体里、终点落在物件里自动吸附空位',
    collisionInfo.deskBlocked && collisionInfo.kitchenBlocked && collisionInfo.anchorsBlocked.length === 0 && collisionInfo.freeOk && collisionInfo.legsClear && collisionInfo.routeLegs > 0,
    JSON.stringify(collisionInfo),
  );
  check(
    'v0.11 摆放编辑碰撞：拖到别的物件上判定冲突（返回冲突物件 id），空地不冲突',
    collisionInfo.conflictDesk === 'desk' && collisionInfo.conflictFree === null,
    JSON.stringify({ desk: collisionInfo.conflictDesk, free: collisionInfo.conflictFree }),
  );

  const walkAround = await page.evaluate(async () => {
    const w = window.__whale;
    const col = w.world.collision;
    const k = w.world.byId.get('beach-kitchen');
    const tx = k.def.position[0];
    const tz = k.def.position[2];
    w.character.stop();
    w.character.root.position.set(8.84, 0, 20.42);
    await new Promise((r) => setTimeout(r, 100));
    const started = w.navWalk({ x: tx, z: tz });
    let bad = 0;
    const t0 = performance.now();
    while (performance.now() - t0 < 8000) {
      await new Promise((r) => setTimeout(r, 80));
      const p = w.character.root.position;
      if (col.blockedAt(p.x, p.z)) bad++;
      if (w.character.mode === 'idle' && !w.character.state.walkTarget) break;
    }
    const p = w.character.root.position;
    w.character.stop();
    return { started, bad, distToKitchen: +Math.hypot(p.x - tx, p.z - tz).toFixed(2), mode: w.character.mode };
  });
  check(
    'v0.11 碰撞寻路：点厨房柜体中心 → 自动绕到柜前空位，全程不进入碰撞体',
    walkAround.started && walkAround.bad === 0 && walkAround.distToKitchen < 2 && walkAround.mode === 'idle',
    JSON.stringify(walkAround),
  );

  // 海岛生活道具可点击 → 对应能力面板
  const lifePanels = [
    ['tide', '潮汐运行信息站', '风车信息塔'],
    ['beach-kitchen', '海边厨房', '椰子鸡汤'],
    ['fishing-pier', '钓鱼码头', '抛一竿'],
    ['lounge', '躺椅休闲角', '躺椅小憩'],
    ['campfire', '篝火角', '添一根柴'],
    ['stargazer', '沙丘观星木阁', '让望远镜'],
  ];
  for (const [id, titlePart, bodyPart] of lifePanels) {
    await page.evaluate((objId) => document.querySelector(`.label[data-id="${objId}"]`)?.click(), id);
    await page.waitForFunction(() => document.body.dataset.panel === 'open', null, { timeout: 3000 });
    const info = await page.evaluate(() => ({
      title: document.getElementById('panel-title').textContent,
      body: document.getElementById('panel-body').textContent,
      office: document.body.dataset.office,
    }));
    check(
      `点「${titlePart}」可交互：打开对应生活面板`,
      info.title.includes(titlePart) && info.body.includes(bodyPart) && info.office === 'open',
      `${info.title} · ${info.body.slice(0, 40)}`,
    );
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.body.dataset.panel !== 'open', null, { timeout: 3000 });
    await page.waitForTimeout(140);
  }
  await page.evaluate(() => window.__whale.character.stop());

  /* 4f. WASD 移动人物 */
  const readChar = () =>
    page.evaluate(() => {
      const { character } = window.__whale;
      const p = character.root.position;
      return { x: p.x, z: p.z, mode: character.mode, clip: character.state.clip, walking: document.body.dataset.walking, manual: character.state.manual };
    });
  const camDir = () =>
    page.evaluate(() => {
      const { camera, THREE, character } = window.__whale;
      const f = new THREE.Vector3();
      camera.getWorldDirection(f);
      f.y = 0;
      f.normalize();
      const r = new THREE.Vector3().crossVectors(f, camera.up).normalize();
      const p = character.root.position;
      return { x: p.x, z: p.z, fx: f.x, fz: f.z, rx: r.x, rz: r.z };
    });
  await page.evaluate(() => {
    document.activeElement?.blur?.();
    const c = window.__whale.character;
    c.root.position.set(8.5, 0, 17.5); // 挪到沙滩中部，避免贴边被边界 clamp 影响断言
    c.stop();
  });
  await page.waitForTimeout(600);

  const w0 = await camDir();
  await page.keyboard.down('KeyW');
  await page.waitForFunction(({ x, z }) => {
    const p = window.__whale.character.root.position;
    return Math.hypot(p.x - x, p.z - z) > .42;
  }, w0, { timeout: 15000 });
  const wMid = await readChar();
  await page.keyboard.up('KeyW');
  await page.waitForTimeout(320);
  const wEnd = await readChar();
  const wDx = wMid.x - w0.x;
  const wDz = wMid.z - w0.z;
  const wFwd = wDx * w0.fx + wDz * w0.fz;
  const wSide = Math.abs(wDx * w0.rx + wDz * w0.rz);
  check(
    '按住 W：人物朝镜头前方行走（自然走路 V2_Walk + walking=true）',
    Math.hypot(wDx, wDz) > 0.4 && wFwd > 0.3 && wSide < 0.25 && wMid.mode === 'walk' && wMid.clip === 'V2_Walk' && wMid.walking === 'true' && wMid.manual === true,
    `Δ=(${wDx.toFixed(2)}, ${wDz.toFixed(2)}) fwd=${wFwd.toFixed(2)} side=${wSide.toFixed(2)} clip=${wMid.clip}`,
  );
  check('松开 W：人物停下回待机（idle + V2_Observe）', wEnd.mode === 'idle' && wEnd.walking === 'false' && wEnd.clip === 'V2_Observe', JSON.stringify(wEnd));

  // D = 屏幕右侧（相机相对）
  const d0 = await camDir();
  await page.keyboard.down('KeyD');
  await page.waitForTimeout(520);
  const dMid = await readChar();
  await page.keyboard.up('KeyD');
  await page.waitForTimeout(260);
  const dDx = dMid.x - d0.x;
  const dDz = dMid.z - d0.z;
  const dSide = dDx * d0.rx + dDz * d0.rz;
  const dFwd = Math.abs(dDx * d0.fx + dDz * d0.fz);
  const dDist = Math.hypot(dDx, dDz);
  check('按住 D：人物向屏幕右侧移动（相机相对方向；A / S 同理）', dSide > 0.3 && dFwd < 0.25 && dMid.mode === 'walk', `side=${dSide.toFixed(2)} fwd=${dFwd.toFixed(2)}`);

  // S + A 同时按：斜向移动速度归一化（不会比单键快）
  await page.evaluate(() => window.__whale.character.stop());
  const sa0 = await readChar();
  await page.keyboard.down('KeyS');
  await page.keyboard.down('KeyA');
  await page.waitForTimeout(520);
  const saMid = await readChar();
  await page.keyboard.up('KeyS');
  await page.keyboard.up('KeyA');
  await page.waitForTimeout(260);
  const diag = Math.hypot(saMid.x - sa0.x, saMid.z - sa0.z);
  check(
    'S + A 组合键斜向移动（速度归一化：与单键同量级，不会 √2 倍加速）',
    saMid.mode === 'walk' && diag > dDist * 0.75 && diag < dDist * 1.2,
    `dist=${diag.toFixed(2)} single=${dDist.toFixed(2)}`,
  );

  // WASD 抢占点击寻路：先 walkTo，再按键 → 立即转为手动移动
  await page.evaluate(() => window.__whale.character.walkTo({ x: 5, z: 20 }));
  await page.waitForTimeout(120);
  await page.keyboard.down('KeyA');
  await page.waitForTimeout(180);
  const preempt = await page.evaluate(() => ({
    manual: window.__whale.character.state.manual,
    mode: window.__whale.character.mode,
    target: window.__whale.character.state.walkTarget,
  }));
  await page.keyboard.up('KeyA');
  await page.waitForTimeout(220);
  check('WASD 可抢占点击寻路（walkTo → 手动移动，寻路目标被清空）', preempt.manual === true && preempt.mode === 'walk' && preempt.target === null, JSON.stringify(preempt));

  // 输入框里打字不会触发人物移动（聊天窗 textarea 按 W 只输入字符）
  await page.evaluate(() => window.__whale.openCapability('chat', '大肥鱼 · 对话'));
  await page.waitForFunction(() => document.body.dataset.panel === 'open', null, { timeout: 3000 });
  await page.waitForTimeout(320);
  await page.focus('.dsh-composer-box textarea');
  const typing0 = await readChar();
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(420);
  await page.keyboard.up('KeyW');
  const typing1 = await readChar();
  const typed = await page.evaluate(() => document.querySelector('.dsh-composer-box textarea').value);
  check(
    '在输入框里按 W 只输入字符，不移动人物',
    typing1.x === typing0.x && typing1.z === typing0.z && typing1.mode === 'idle' && typed.toLowerCase().includes('w'),
    JSON.stringify({ moved: +Math.hypot(typing1.x - typing0.x, typing1.z - typing0.z).toFixed(3), typed }),
  );
  await page.evaluate(() => document.activeElement?.blur?.());
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.body.dataset.panel !== 'open', null, { timeout: 3000 });
  await page.waitForTimeout(250);
  await page.evaluate(() => {
    const def = window.__whale.SCENES.island;
    window.__whale.character.root.position.set(def.spawn.x, 0, def.spawn.z);
    window.__whale.character.stop();
  });

  /* 5. 运行状态 → 道具具现化（徽标 / 状态文案 / 全息投影屏重绘） */
  await page.waitForTimeout(1600);
  const readStatus = () =>
    page.evaluate(() => ({
      text: document.querySelector('#dock-status-text').textContent,
      dotIdle: document.querySelector('.dock-dot').classList.contains('idle'),
      runningBadge: (() => {
        const b = document.querySelector('.dock-item[data-id="fishtank"] .dock-badge');
        return b && !b.hidden ? b.textContent : '';
      })(),
      memoBadge: (() => {
        const b = document.querySelector('.dock-item[data-id="memo"] .dock-badge');
        return b && !b.hidden ? b.textContent : '';
      })(),
      busy: window.__whale.state.status.busy,
      holo: (() => {
        const h = window.__whale.world.byId.get('hologram').group.userData.hologram;
        const canvas = h.screenMat.map.image;
        const data = canvas.getContext('2d').getImageData(10, 20, 300, 190).data; // 头像卡区域（不含底部脉冲折线）
        let hash = 0;
        for (let i = 0; i < data.length; i += 53) hash = (hash * 33 + data[i]) >>> 0;
        return hash;
      })(),
    }));

  const s0 = await readStatus();
  check('初始状态：运行中 · Agent 2 · 任务 1', s0.text === '运行中 · Agent 2 · 任务 1' && !s0.dotIdle, s0.text);
  check('子 Agent 徽标 = 2，任务便签徽标 = 1', s0.runningBadge === '2' && s0.memoBadge === '1');

  await page.evaluate(() =>
    window.__whale.setStatus({
      agents: [
        { name: '小鲸', task: '写代码', state: 'running' },
        { name: '小泡', task: '查资料', state: 'idle' },
        { name: '小尾', task: '跑测试', state: 'idle' },
      ],
      tasks: { doing: 3, todo: 1 },
    }),
  );
  await page.waitForTimeout(700);
  const s1 = await readStatus();
  check('改状态后文案 / 徽标跟着变', s1.text === '运行中 · Agent 1 · 任务 3' && s1.runningBadge === '1' && s1.memoBadge === '3', `${s1.text} badge=${s1.runningBadge}/${s1.memoBadge}`);

  await page.evaluate(() =>
    window.__whale.setStatus({
      agents: [
        { name: '小鲸', task: '待命中', state: 'idle' },
        { name: '小泡', task: '查资料', state: 'idle' },
      ],
      tasks: { doing: 0 },
    }),
  );
  await page.waitForTimeout(1500);
  const s2 = await readStatus();
  check('全部空闲 → 状态点变空闲、子 Agent 徽标隐藏、busy=false', s2.text === '空闲 · Agent 0 · 任务 0' && s2.dotIdle && s2.runningBadge === '' && s2.busy === false, s2.text);
  check('全息投影屏画布随运行状态实时重绘（卡片状态 / 计数变化）', s1.holo !== s0.holo && s2.holo !== s1.holo, `hash ${s0.holo} → ${s1.holo} → ${s2.holo}`);
  if (process.argv.includes('--shots-idle')) await shot('island-idle.png');

  /* 5b. v0.13：天气模型（雨天 / 雷暴 / 彩虹）+ 真实夜空流星雨 + 访客生态（海豚 / 鱼群 / 彩鸟 / 蝴蝶 / 停栖鸥） */
  const prevTimeOverride = await page.evaluate(() => window.__whale.getTimeState().override);
  await page.evaluate(() => {
    window.__whale.setWeatherAuto(false);
    window.__whale.setTimeOfDay('day');
    window.__whale.setWeather('fair', { snap: true });
  });
  await page.waitForTimeout(650);

  const readWx = () =>
    page.evaluate(() => {
      const w = window.__whale;
      const scene = w.world.group.parent;
      const fx = w.world.shell.userData.weatherFx.parts;
      const v = w.world.shell.userData.scenery.group.userData.visitors;
      return {
        wx: w.getWeatherState(),
        exposure: w.renderer.toneMappingExposure,
        fogDensity: scene.fog.density,
        rainVisible: fx.rain.visible,
        rainOpacity: fx.rain.material.uniforms.uOpacity.value,
        rainLen: fx.rain.material.uniforms.uLen.value,
        rainbowVisible: fx.rainbow.mesh.visible,
        rainbowOpacity: fx.rainbow.mat.uniforms.uOpacity.value,
        counts: {
          dolphin: v.dolphins.length,
          fish: v.fishSchool.length,
          birds: v.songbirds.length,
          bfly: v.butterflies.length,
          gulls: v.perchedGulls.length,
          fishOn: v.fishSchool.filter((f) => f.mesh.visible).length,
          birdsOn: v.songbirds.filter((s) => s.mesh.visible).length,
          bflyOn: v.butterflies.filter((s) => s.mesh.visible).length,
          gullsOn: v.perchedGulls.filter((s) => s.mesh.visible).length,
        },
        fishPos: v.fishSchool[0].mesh.position.toArray(),
        birdPos: v.songbirds[0].mesh.position.toArray(),
        bflyPos: v.butterflies[0].mesh.position.toArray(),
      };
    });

  const wFair = await readWx();
  check(
    '天气模型接入：默认晴好（fair），雨幕/彩虹隐藏，5 类访客生态就位',
    wFair.wx.name === 'fair' && !wFair.rainVisible && !wFair.rainbowVisible &&
      wFair.counts.dolphin === 3 && wFair.counts.fish === 7 && wFair.counts.birds === 4 && wFair.counts.bfly === 7 && wFair.counts.gulls === 3 &&
      wFair.counts.fishOn === 7 && wFair.counts.birdsOn === 4 && wFair.counts.bflyOn === 7 && wFair.counts.gullsOn === 3,
    JSON.stringify({ name: wFair.wx.name, counts: wFair.counts }),
  );
  await page.waitForTimeout(700);
  const wFair2 = await readWx();
  const fishMoved = Math.hypot(wFair2.fishPos[0] - wFair.fishPos[0], wFair2.fishPos[2] - wFair.fishPos[2]);
  const birdMoved = Math.hypot(wFair2.birdPos[0] - wFair.birdPos[0], wFair2.birdPos[1] - wFair.birdPos[1], wFair2.birdPos[2] - wFair.birdPos[2]);
  const bflyMoved = Math.hypot(wFair2.bflyPos[0] - wFair.bflyPos[0], wFair2.bflyPos[1] - wFair.bflyPos[1], wFair2.bflyPos[2] - wFair.bflyPos[2]);
  check(
    '访客生态在动：鱼群巡游 / 彩鸟跳飞 / 蝴蝶翩飞',
    fishMoved > 0.12 && birdMoved > 0.015 && bflyMoved > 0.12,
    `fish=${fishMoved.toFixed(2)} bird=${birdMoved.toFixed(3)} bfly=${bflyMoved.toFixed(2)}`,
  );

  await page.evaluate(() => window.__whale.setWeather('rain', { snap: true }));
  await page.waitForTimeout(700);
  const wRain = await readWx();
  check(
    '切到雨天：世界坐标雨幕出现、曝光变暗、雾更浓',
    wRain.wx.name === 'rain' && wRain.rainVisible && wRain.rainOpacity > 0.2 && wRain.exposure < wFair2.exposure * 0.95 && wRain.fogDensity > wFair2.fogDensity * 1.3,
    JSON.stringify({ rain: wRain.rainVisible, op: +wRain.rainOpacity.toFixed(2), exp: [wFair2.exposure.toFixed(2), wRain.exposure.toFixed(2)], fog: [wFair2.fogDensity.toFixed(4), wRain.fogDensity.toFixed(4)] }),
  );

  await page.evaluate(() => window.__whale.setWeather('storm', { snap: true }));
  await page.waitForTimeout(500);
  const wStorm = await readWx();
  check(
    '切到雷暴：比雨天更暗、雨丝被风吹斜拉长（风场驱动）',
    wStorm.wx.name === 'storm' && wStorm.rainVisible && wStorm.rainLen > wRain.rainLen + 0.1 && wStorm.exposure < wRain.exposure * 0.97 && wStorm.wx.dark >= 0.3,
    JSON.stringify({ len: [wRain.rainLen.toFixed(2), wStorm.rainLen.toFixed(2)], exp: [wRain.exposure.toFixed(2), wStorm.exposure.toFixed(2)], dark: wStorm.wx.dark }),
  );

  await page.evaluate(() => {
    window.__whale.setWeather('fair', { snap: true });
    window.__whale.triggerRainbow(20);
  });
  await page.waitForTimeout(900);
  const wRb = await readWx();
  check(
    '手动触发彩虹：白天海上出现半透明彩虹拱',
    wRb.rainbowVisible && wRb.rainbowOpacity > 0.08 && wRb.wx.rainbow > 0.1,
    `vis=${wRb.rainbowVisible} opacity=${wRb.rainbowOpacity.toFixed(2)} amt=${wRb.wx.rainbow.toFixed(2)}`,
  );

  await page.evaluate(() => {
    window.__whale.setTimeOfDay('night');
    window.__whale.setWeather('clear', { snap: true });
    window.__whale.triggerMeteorShower(8, 22);
  });
  await page.waitForTimeout(1350);
  const nightState = await page.evaluate(() => {
    const atmo = window.__whale.world.shell.userData.sky.group;
    const fx = window.__whale.world.shell.userData.weatherFx.parts;
    return {
      nightSky: atmo.children[2].visible && atmo.children[2].material.opacity > 0.9,
      meteor: window.__whale.getMeteorState(),
      rainbowVisible: fx.rainbow.mesh.visible,
      meteorVisible: atmo.children[9]?.visible,
    };
  });
  check(
    '夜晚真实星空 + 触发流星雨：夜天可见、流星雨激活并已有流星划过、彩虹夜间隐去',
    nightState.nightSky && nightState.meteor.showerActive && nightState.meteor.active >= 1 && nightState.meteor.spawned >= 1 && nightState.meteor.pool >= 20 && !nightState.rainbowVisible && nightState.meteorVisible === true,
    JSON.stringify(nightState),
  );

  // v0.14：球体月亮 + 月面贴图 / 银河贴图分辨率 / 3D 闪星数量 / 夜晚天气自动偏好
  const nightLook = await page.evaluate(() => {
    const atmo = window.__whale.world.sky.group;
    const moon = atmo.children[4];
    const nightSky = atmo.children[2];
    const stars = atmo.children[3];
    const weather = window.__whale.world.weather;
    weather.setNight(1);
    const seq = [];
    for (let i = 0; i < 14; i++) seq.push(weather.nextWeather());
    weather.setWeather('clear', { snap: true });
    return {
      moonType: moon.type,
      moonGeo: moon.geometry?.type,
      moonMap: [moon.material?.map?.image?.width, moon.material?.map?.image?.height],
      skyMap: [nightSky.material?.map?.image?.width, nightSky.material?.map?.image?.height],
      starCount: stars.geometry?.attributes?.position?.count,
      weatherSeq: seq,
      followMin: window.__whale.controls.minDistance,
    };
  });
  check(
    'v0.14 夜空：月亮是球体 Mesh + 1024×512 月面等距贴图，银河是贴图云带 + 3D 闪星（≥900 颗），不再是平面贴片/稀疏短划',
    nightLook.moonType === 'Mesh' && nightLook.moonGeo === 'SphereGeometry' && nightLook.moonMap[0] === 1024 && nightLook.moonMap[1] === 512 && nightLook.skyMap[0] === 3072 && nightLook.skyMap[1] === 1024 && nightLook.starCount >= 900,
    JSON.stringify(nightLook),
  );
  // v0.16：月亮缩小 + 绘本风暖奶油月面 + 银河改为插画式柔和云带（不再是大写实月盘 / 过曝白斑贴图）
  const nightStyle = await page.evaluate(() => {
    const atmo = window.__whale.world.sky.group;
    const moon = atmo.children[4];
    const halo = atmo.children[7];
    const sky = atmo.children[2];
    const cv = document.createElement('canvas');
    cv.width = 64;
    cv.height = 32;
    const cx = cv.getContext('2d');
    cx.drawImage(moon.material.map.image, 0, 0, 64, 32);
    const md = cx.getImageData(32, 16, 1, 1).data;
    const sc = document.createElement('canvas');
    sc.width = 384;
    sc.height = 128;
    const sx = sc.getContext('2d');
    sx.drawImage(sky.material.map.image, 0, 0, 384, 128);
    const d = sx.getImageData(0, 0, 384, 128).data;
    let white = 0;
    let bright = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] > 232 && d[i + 1] > 232 && d[i + 2] > 232) white++;
      if (Math.max(d[i], d[i + 1], d[i + 2]) > 170) bright++;
    }
    const n = d.length / 4;
    return {
      moonRadius: moon.geometry.parameters.radius,
      moonCenter: [md[0], md[1], md[2]],
      haloScale: Math.max(halo.scale.x, halo.scale.y),
      skyWhiteFrac: +(white / n).toFixed(4),
      skyBrightFrac: +(bright / n).toFixed(4),
    };
  });
  check(
    'v0.16 夜空风格化：月亮缩到 3.4（约 0.59 倍）+ 暖奶油月面（中心 R−B ≥ 25）+ 月晕 23，不再是大写实月盘',
    nightStyle.moonRadius === 3.4 && nightStyle.haloScale <= 26 && nightStyle.moonCenter[0] - nightStyle.moonCenter[2] >= 25,
    JSON.stringify(nightStyle),
  );
  check(
    'v0.16 银河改为插画式柔和云带：贴图无大面积过曝白（<1%），亮部占比 0.5%~6% 仍清晰可见',
    nightStyle.skyWhiteFrac < 0.01 && nightStyle.skyBrightFrac > 0.005 && nightStyle.skyBrightFrac < 0.06,
    JSON.stringify({ white: nightStyle.skyWhiteFrac, bright: nightStyle.skyBrightFrac }),
  );
  check(
    'v0.14 夜间自动天气偏向晴/微风（偶尔薄云），不自动切到雨/雾/雷暴/龙卷',
    nightLook.weatherSeq.every((n) => n === 'clear' || n === 'fair' || n === 'overcast') && nightLook.weatherSeq.includes('clear'),
    JSON.stringify(nightLook.weatherSeq),
  );

  // v0.14：宽高比自适应 —— 4:3 屏幕下竖 FOV 自动加大，月亮仍在画面内
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.waitForTimeout(350);
  const aspect43 = await page.evaluate(() => {
    const w = window.__whale;
    w.setTimeOfDay('night');
    const moon = w.world.sky.parts.moon;
    const v = moon.position.clone().project(w.camera);
    return { aspect: +w.camera.aspect.toFixed(3), fov: +w.camera.fov.toFixed(1), moonX: +v.x.toFixed(2), moonVisible: moon.visible && moon.material.opacity > 0.9 };
  });
  check(
    'v0.14 窄屏自适应：4:3 下 FOV 自动增大（约 54°），月亮完整留在画面内',
    aspect43.aspect === 1.333 && aspect43.fov > 50 && aspect43.fov <= 72 && Math.abs(aspect43.moonX) < 0.95 && aspect43.moonVisible,
    JSON.stringify(aspect43),
  );
  await page.setViewportSize({ width: 1440, height: 810 });
  await page.waitForTimeout(300);

  // v0.14：可行走范围扩大到全岛与环岛浅水边，深水 / 泻湖仍不可走
  const walkRange = await page.evaluate(() => {
    const b = window.__whale.world.bounds ?? window.__whale.world.def.bounds;
    const ok = (x, z) => !!b.constrain(x, z);
    return {
      oldEdgeOutside: ok(-1.5, 23.0),
      westShallow: ok(-9.6, 14.9),
      northBeach: ok(10.2, 11.2),
      deepSea: ok(-11, 10),
      lagoon: ok(14.6, 19.6),
    };
  });
  check(
    'v0.14 可行走范围：放开到全岛沙滩与环岛浅水边（旧边界外 / 西岸浅水 / 北岸沙滩可站），深水阻挡，泻湖浅水可涉水',
    walkRange.oldEdgeOutside && walkRange.westShallow && walkRange.northBeach && !walkRange.deepSea && walkRange.lagoon,
    JSON.stringify(walkRange),
  );

  // v0.15 B：沙丘观星木阁（GLB + 星图画布 + 望远镜/风铃/月牙/罗盘动画 + 甲板行走 + 碰撞 + 面板交互）
  await page.evaluate(() => {
    window.__whale.setWeather('fair', { snap: true });
    window.__whale.setTimeOfDay('day');
  });
  await page.waitForTimeout(700);
  const starDay = await page.evaluate(() => {
    const w = window.__whale;
    const e = w.world.byId.get('stargazer');
    const g = e.group;
    const s = g.userData.stargazer;
    const bulb = s?.glows?.find((it) => it.name === 'Stargazer_Bulb');
    return {
      exists: !!e,
      pos: [+e.def.position[0].toFixed(2), +e.def.position[2].toFixed(2)],
      label: e.def.label,
      cap: e.def.cap,
      hasTelescope: !!s?.telescope,
      hasMoon: !!s?.moon,
      hasNeedle: !!s?.needle,
      chimes: s?.chimes?.length ?? 0,
      hasChart: !!s?.chart,
      chartW: s?.chartMat?.map?.image?.width ?? 0,
      glows: s?.glows?.length ?? 0,
      glowDay: +(s?.glowLight?.intensity ?? -1).toFixed(2),
      chartDay: +(s?.chartMat?.emissiveIntensity ?? -1).toFixed(2),
      bulbDay: +(bulb?.mat?.emissiveIntensity ?? -1).toFixed(2),
      activity: e.def.activity?.kind,
      activityHours: e.def.activity?.hours ?? [],
      colliders: w.world.collision.shapesOfEntry(e).length,
    };
  });
  check(
    'v0.15 观星木阁：GLB 就位（望远镜 / 月牙 / 罗盘 / 4 串风铃 / 星图画布 + 碰撞体），锚点工种 stargaze 只在黄昏/夜晚',
    starDay.exists && starDay.pos[0] === 10.2 && Math.abs(starDay.pos[1] - 10.8) < 0.01 && starDay.label.includes('观星木阁') && starDay.cap === 'island.stargazer'
      && starDay.hasTelescope && starDay.hasMoon && starDay.hasNeedle && starDay.chimes === 4 && starDay.hasChart && starDay.chartW === 512
      && starDay.glows >= 4 && starDay.colliders >= 15 && starDay.activity === 'stargaze'
      && starDay.activityHours.includes('night') && starDay.activityHours.includes('golden') && !starDay.activityHours.includes('day'),
    JSON.stringify({ ...starDay, activityHours: starDay.activityHours.join('/') }),
  );

  await page.evaluate(() => window.__whale.setTimeOfDay('night'));
  await page.waitForTimeout(650);
  const starNightA = await page.evaluate(() => {
    const w = window.__whale;
    const s = w.world.byId.get('stargazer').group.userData.stargazer;
    const bulb = s.glows.find((it) => it.name === 'Stargazer_Bulb');
    return {
      glowNight: +s.glowLight.intensity.toFixed(2),
      chartNight: +s.chartMat.emissiveIntensity.toFixed(2),
      bulbNight: +bulb.mat.emissiveIntensity.toFixed(2),
      tele: [s.telescope.rotation.x, s.telescope.rotation.y],
      moonY: s.moon.rotation.y,
      chime0: [s.chimes[0].piece.rotation.z, s.chimes[0].piece.rotation.x],
      needle: s.needle.rotation.y,
      chartRot: s.chartMat.map.rotation,
    };
  });
  await page.waitForTimeout(1050);
  const starNightB = await page.evaluate(() => {
    const w = window.__whale;
    const s = w.world.byId.get('stargazer').group.userData.stargazer;
    return {
      tele: [s.telescope.rotation.x, s.telescope.rotation.y],
      moonY: s.moon.rotation.y,
      chime0: [s.chimes[0].piece.rotation.z, s.chimes[0].piece.rotation.x],
      needle: s.needle.rotation.y,
      chartRot: s.chartMat.map.rotation,
    };
  });
  const dTele = Math.hypot(starNightB.tele[0] - starNightA.tele[0], starNightB.tele[1] - starNightA.tele[1]);
  const dMoon = Math.abs(starNightB.moonY - starNightA.moonY);
  const dChime = Math.hypot(starNightB.chime0[0] - starNightA.chime0[0], starNightB.chime0[1] - starNightA.chime0[1]);
  const dNeedle = Math.abs(starNightB.needle - starNightA.needle);
  const dChart = Math.abs(starNightB.chartRot - starNightA.chartRot);
  check(
    'v0.15 观星木阁夜景：灯串/灯球/月牙/星图夜间点亮（点光源与自发光明显增强），望远镜扫掠、月牙摆动、风铃、罗盘与星图都在动',
    starNightA.glowNight > 1.5 && starNightA.chartNight > starDay.chartDay + 0.5 && starNightA.bulbNight > starDay.bulbDay + 0.2
      && dTele > 0.005 && dMoon > 0.01 && dChime > 0.01 && dNeedle > 0.01 && dChart > 0.002,
    JSON.stringify({ day: { glow: starDay.glowDay, chart: starDay.chartDay, bulb: starDay.bulbDay }, night: { glow: starNightA.glowNight, chart: starNightA.chartNight, bulb: starNightA.bulbNight }, dTele: +dTele.toFixed(3), dMoon: +dMoon.toFixed(3), dChime: +dChime.toFixed(3), dNeedle: +dNeedle.toFixed(3), dChart: +dChart.toFixed(4) }),
  );

  const starWalk = await page.evaluate(() => {
    const w = window.__whale;
    const b = w.world.def.bounds;
    const col = w.world.collision;
    const e = w.world.byId.get('stargazer');
    const a = e.def.activity;
    const stand = e.def.stand;
    const deckY = b.ground(e.def.position[0], e.def.position[2]);
    const sandY = b.ground(10.2, 14.9);
    const stepHighY = b.ground(9.987, 13.461);
    const stepLowY = b.ground(9.96, 13.79);
    const route = col.route({ x: w.SCENES.island.spawn.x, z: w.SCENES.island.spawn.z }, { x: a.x, z: a.z }, b) ?? [];
    const post = col.blockedAt(10.2 + Math.cos(-0.08 + Math.PI / 8) * 2.25, 10.8 + Math.sin(-0.08 + Math.PI / 8) * 2.25);
    return {
      deckY: +deckY.toFixed(2),
      sandY: +sandY.toFixed(2),
      stepLowY: +stepLowY.toFixed(2),
      stepHighY: +stepHighY.toFixed(2),
      standClear: !col.blockedAt(stand.x, stand.z),
      actClear: !col.blockedAt(a.x, a.z),
      actWalkable: !!b.constrain(a.x, a.z),
      routeLegs: route.length,
      routeClear: route.length > 0 && route.every((p) => !!b.constrain(p.x, p.z)),
      postBlocked: !!post,
      doorClear: !col.blockedAt(e.def.position[0] + Math.sin(-0.08) * 2.75, e.def.position[2] + Math.cos(-0.08) * 2.75),
    };
  });
  check(
    'v0.15 观星木阁可行走：圆形甲板抬高 0.36m、正面台阶可上、活动锚点/站立点无碰撞，从出生点能绕障碍走到望远镜前，柱子挡人',
    starWalk.deckY - starWalk.sandY > 0.34 && starWalk.deckY - starWalk.sandY < 0.39
      && starWalk.stepLowY > starWalk.sandY + 0.08 && starWalk.stepHighY > starWalk.stepLowY + 0.08 && starWalk.deckY > starWalk.stepHighY + 0.08
      && starWalk.standClear && starWalk.actClear && starWalk.actWalkable
      && starWalk.routeClear && starWalk.postBlocked && starWalk.doorClear,
    JSON.stringify(starWalk),
  );

  const starClimb = await page.evaluate(async () => {
    const w = window.__whale;
    const e = w.world.byId.get('stargazer');
    const a = e.def.activity;
    const b = w.world.def.bounds;
    const start = { x: e.def.position[0] + Math.sin(e.def.rotation) * 3.6, z: e.def.position[2] + Math.cos(e.def.rotation) * 3.6 };
    const route = w.world.collision.route(start, { x: a.x, z: a.z }, b) ?? [];
    const routeLen = route.length;
    w.character.stop();
    w.character.root.position.set(start.x, b.ground(start.x, start.z), start.z);
    await new Promise((r) => setTimeout(r, 180));
    const started = w.navWalk({ x: a.x, z: a.z });
    // 空闲自主生活每 14–24s 会接管人物，这里轮询到抵达望远镜旁就立刻停住，避免被散步带走
    let dist = 99;
    let y = 0;
    for (let i = 0; i < 100; i++) {
      await new Promise((r) => setTimeout(r, 50));
      const p = w.character.root.position;
      dist = Math.hypot(p.x - a.x, p.z - a.z);
      y = p.y;
      if (dist < 0.4) break;
    }
    w.character.stop();
    const sp = w.SCENES.island.spawn;
    w.character.root.position.set(sp.x, b.ground(sp.x, sp.z), sp.z);
    return { started, routeLen, dist: +dist.toFixed(2), y: +y.toFixed(2), deckY: +b.ground(e.def.position[0], e.def.position[2]).toFixed(2) };
  });
  check(
    'v0.15 观星木阁真实行走：从正面台阶下点木阁，人物沿台阶走上甲板并停在望远镜旁',
    starClimb.started && starClimb.dist < 0.6 && Math.abs(starClimb.y - starClimb.deckY) < 0.06,
    JSON.stringify(starClimb),
  );

  await page.evaluate((prev) => {
    window.__whale.setWeather('fair', { snap: true });
    window.__whale.setWeatherAuto(true);
    window.__whale.setTimeOfDay(prev);
  }, prevTimeOverride);
  await page.waitForTimeout(400);

  /* 6. 控制台错误 */
  check('全程无控制台错误', errors.length === 0, errors.join(' | '));
} catch (err) {
  console.error('E2E aborted:', err, errors.slice(0, 3), await page.evaluate(() => {
    const w = window.__whale, desk = w?.world?.byId.get('desk');
    return { mode:w?.character.mode, action:w?.character.state.action, officeOpen: w?.state.officeOpen, fold: desk?.fold, visible: desk?.group.visible, frame: w?.renderer.info.render.frame };
  }).catch(() => null));
  results.push({ name: 'e2e aborted', ok: false });
} finally {
  await browser.close();
  server?.kill();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);