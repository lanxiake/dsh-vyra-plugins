/**
 * 晴海无人小岛（B″ 海滩工位）e2e 验证（鲸屋 3D 原型）
 *
 * 用法：node prototype/test/island.e2e.mjs
 *       node prototype/test/island.e2e.mjs --swiftshader   （无 GPU 时软渲染）
 *
 * 脚本会自己探活 / 启动 prototype/serve.mjs（127.0.0.1:5190），跑完把自己起的服务器关掉。
 *
 * 验证点：
 *   1. 首屏 island：底部 Dock 单排展示 12 个道具入口；工位、吊床、传送门都在
 *   1b. 真实 GLB 角色（大肥鱼 Chibi 骨骼模型，11 段动画 + 弹簧骨 + 表情）就位、待机姿势正确；悬停/点击角色立即开面板并挥手
 *   1c. 右上角透明浮窗 HUD：时间（HH:MM + 秒 + 日期星期 + 今日进度）实时走动；今日待办列表可勾选联动；默认 35% 透明底；
 *       3 块 3D 状态立牌（clock / calendar / todos）已移除
 *   2. 点「展开 ▴」→ Dock 变成多排卡片（副标题出现）；再点「收起 ▾」回到单排
 *   3. 点「收起工位」→ 沙滩工位整体收起（10 个 office 物件隐藏），吊床 / 传送门仍在；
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
const SHOTS = resolve(PROTO, 'shots');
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

/** Dock 里每个按钮的顶部位置（去重后的行数） */
const dockRows = () =>
  page.evaluate(() => {
    const tops = [...document.querySelectorAll('#dock .dock-item')].map((el) => Math.round(el.getBoundingClientRect().top / 8));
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
    '真实 GLB 角色就位（Chibi 骨骼模型 + 11 段动画 + 弹簧骨/表情）',
    charInfo.state === 'ready' && charInfo.hasModel && charInfo.meshes === 23 && charInfo.animations.length === 11
      && charInfo.stats?.springJoints > 30 && charInfo.stats?.faceTargets >= 6 && charInfo.inScene,
    `meshes=${charInfo.meshes} anim=${charInfo.animations.length} spring=${charInfo.stats?.springJoints} face=${charInfo.stats?.faceTargets}`,
  );
  const idleClips = ['Chibi_Idle', 'Chibi_Shy', 'Chibi_Clap', 'Chibi_Happy_Bounce', 'Chibi_Twirl', 'Chibi_Bow'];
  check('角色默认待机姿势（Chibi_Idle / 待机小动作）', charInfo.mode === 'idle' && idleClips.includes(charInfo.clip), `clip=${charInfo.clip}`);

  // 点角色：立即打开「大肥鱼 · 对话」面板，同时切到挥手动画（Chibi_Wave），不等动作播完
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
  check('点角色立即打开对话面板并挥手（Chibi_Wave）', charClick.title.includes('大肥鱼') && (charClick.mode === 'wave' || charClick.clip === 'Chibi_Wave'), JSON.stringify(charClick));
  await page.screenshot({ path: resolve(SHOTS, 'island-character.png') });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.body.dataset.panel !== 'open', null, { timeout: 5000 });
  await page.waitForFunction(() => window.__whale.character.mode === 'idle', null, { timeout: 6000 });
  await page.evaluate(() => window.__whale.character.stop());
  await page.waitForTimeout(250);

  const dockIds = await page.evaluate(() => [...document.querySelectorAll('#dock .dock-item')].map((b) => b.dataset.id));
  check(
    'Dock 单排展示 12 个道具入口',
    dockIds.length === 12 && dockIds[0] === 'desk' && dockIds[11] === 'portal-sea',
    dockIds.join(','),
  );
  check('Dock 默认收成一排', (await dockRows()) === 1 && (await page.evaluate(() => document.querySelector('#dock').dataset.expanded)) === 'false');

  const snap0 = await officeSnapshot();
  check('10 个沙滩工位物件（含遮阳伞）都在且可见', Object.keys(snap0.office).length === 10 && Object.values(snap0.office).every((v) => v.visible));
  check(
    '3 块 3D 状态立牌已移除（场景里没有 clock / calendar / todos 物件，改由右上角浮窗承担）',
    ['clock', 'calendar', 'todos'].every((id) => !snap0.office[id]) && !dockIds.includes('clock') && !dockIds.includes('calendar') && !dockIds.includes('todos'),
  );
  check('吊床 / 两个传送门不属于工位且可见', ['hammock', 'portal', 'portal-sea'].every((id) => snap0.other[id]?.visible));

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
  await page.waitForTimeout(1250);
  const t2 = await page.evaluate(() => `${document.getElementById('hud-time').textContent}:${document.getElementById('hud-sec').textContent}`);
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
  await page.screenshot({ path: resolve(SHOTS, 'island-hud.png') });
  await page.screenshot({ path: resolve(SHOTS, 'island-beach.png') });

  /* 2. Dock 展开 / 收起 */
  await page.click('#dock-toggle');
  await page.waitForTimeout(450);
  const rowsExpanded = await dockRows();
  check('点「展开 ▴」后 Dock 变成多排', rowsExpanded > 1, `rows=${rowsExpanded}`);
  check(
    '展开后条目显示副标题，按钮文案变为「收起 ▾」',
    await page.evaluate(() => {
      const sub = document.querySelector('#dock .dock-item .dock-sub');
      return getComputedStyle(sub).display !== 'none' && document.querySelector('#dock-toggle').textContent.includes('收起');
    }),
  );
  await page.screenshot({ path: resolve(SHOTS, 'island-dock-expanded.png') });
  await page.click('#dock-toggle');
  await page.waitForTimeout(450);
  check('再点「收起 ▾」回到单排', (await dockRows()) === 1 && (await page.evaluate(() => document.querySelector('#dock').dataset.expanded)) === 'false');

  /* 3. 工位整体收起 / 展开 */
  await page.click('#office-btn');
  await page.waitForFunction(
    () => {
      const e = window.__whale.world?.byId.get('desk');
      return e && e.group.visible === false;
    },
    null,
    { timeout: 5000 },
  );
  await page.waitForTimeout(500);
  const snapFold = await officeSnapshot();
  check('点「收起工位」→ body[data-office=folded]', (await page.evaluate(() => document.body.dataset.office)) === 'folded');
  check('10 个工位物件全部收起隐藏', Object.values(snapFold.office).every((v) => !v.visible));
  check('吊床 / 传送门不受影响', ['hammock', 'portal', 'portal-sea'].every((id) => snapFold.other[id]?.visible));
  check('按钮文案变为「展开工位」', (await page.evaluate(() => document.querySelector('#office-btn').textContent)).includes('展开'));
  check('收起后没有残留名牌', await page.evaluate(() => ![...document.querySelectorAll('.label')].some((l) => l.style.display !== 'none' && l.dataset.id === 'desk')));
  await page.screenshot({ path: resolve(SHOTS, 'island-office-folded.png') });

  /* 4. 工位收起时点 Dock 的办公物件 → 自动展开 + 面板立即打开（不必等角色走过去） */
  const clickAt = Date.now();
  await page.click('.dock-item[data-id="desk"]');
  await page.waitForFunction(() => document.body.dataset.office === 'open', null, { timeout: 5000 });
  check('点 Dock 办公物件会自动把工位展开', true);
  await page.waitForFunction(() => document.body.dataset.panel === 'open', null, { timeout: 4000 });
  const panelDelay = Date.now() - clickAt;
  check('面板无需等角色走到就打开（< 2.5s）', panelDelay < 2500, `delay=${panelDelay}ms`);
  await page.waitForTimeout(600);
  check('打开的是工作台面板', (await page.evaluate(() => document.querySelector('#panel-title').textContent)).includes('工作台'));
  const deskBack = await page.evaluate(() => {
    const e = window.__whale.world.byId.get('desk');
    return { visible: e.group.visible, scale: +e.group.scale.x.toFixed(3), base: e.def.scale ?? 1 };
  });
  check('「展开工位」→ 工位恢复原尺寸', deskBack.visible && Math.abs(deskBack.scale - deskBack.base) < 0.02, JSON.stringify(deskBack));
  await page.screenshot({ path: resolve(SHOTS, 'island-panel.png') });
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
  await page.screenshot({ path: resolve(SHOTS, 'island-panel-alpha.png') });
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
  await page.screenshot({ path: resolve(SHOTS, 'island-file-preview.png') });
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
  await page.screenshot({ path: resolve(SHOTS, 'island-todos-panel.png') });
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
      && native0.btnRadius === '8px' && native0.dockRadius === '14px' && native0.dockItemRadius === '10px',
    JSON.stringify(native0),
  );

  const themeDark = await page.evaluate(async () => {
    window.postMessage({ source: 'whale-host', type: 'theme', theme: { dark: true, tokens: { accent: '#ff5500' } } }, '*');
    await new Promise((r) => setTimeout(r, 120));
    return {
      dark: document.body.dataset.nativeDark,
      native: document.body.dataset.native,
      bgBase: getComputedStyle(document.documentElement).getPropertyValue('--dsh-bg-base').trim(),
      accent: getComputedStyle(document.documentElement).getPropertyValue('--dsh-accent').trim(),
    };
  });
  check('宿主 postMessage 下发主题：深色 token + 强调色跟随', themeDark.dark === 'on' && themeDark.bgBase === '#151517' && themeDark.accent === '#ff5500', JSON.stringify(themeDark));
  await page.evaluate(() => window.__whale.setNativeTheme(null));
  await page.waitForTimeout(150);
  check('恢复内置回退主题', await page.evaluate(() => document.body.dataset.nativeDark === 'off'));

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
  await page.waitForTimeout(650);
  const wMid = await readChar();
  await page.keyboard.up('KeyW');
  await page.waitForTimeout(320);
  const wEnd = await readChar();
  const wDx = wMid.x - w0.x;
  const wDz = wMid.z - w0.z;
  const wFwd = wDx * w0.fx + wDz * w0.fz;
  const wSide = Math.abs(wDx * w0.rx + wDz * w0.rz);
  check(
    '按住 W：人物朝镜头前方行走（Chibi_Walk + walking=true）',
    Math.hypot(wDx, wDz) > 0.4 && wFwd > 0.3 && wSide < 0.25 && wMid.mode === 'walk' && wMid.clip === 'Chibi_Walk' && wMid.walking === 'true' && wMid.manual === true,
    `Δ=(${wDx.toFixed(2)}, ${wDz.toFixed(2)}) fwd=${wFwd.toFixed(2)} side=${wSide.toFixed(2)} clip=${wMid.clip}`,
  );
  check('松开 W：人物停下回待机（idle + Chibi_Idle）', wEnd.mode === 'idle' && wEnd.walking === 'false' && wEnd.clip === 'Chibi_Idle', JSON.stringify(wEnd));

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

  /* 5. 运行状态 → 道具具现化（徽标 / 状态文案 / 灯与鱼） */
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
      lamp: +window.__whale.world.byId.get('lamp').group.userData.lampBoost.toFixed(3),
      screen: +window.__whale.world.byId.get('desk').group.userData.screenGlow.toFixed(3),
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
  check('空闲时台灯调暗（灯罩收缩）', s2.lamp < s0.lamp - 0.05, `lamp ${s0.lamp} → ${s2.lamp}`);
  check('空闲时笔记本屏幕变暗', s2.screen < s0.screen - 0.15, `screen ${s0.screen} → ${s2.screen}`);
  if (process.argv.includes('--shots-idle')) await page.screenshot({ path: resolve(SHOTS, 'island-idle.png') });

  /* 6. 控制台错误 */
  check('全程无控制台错误', errors.length === 0, errors.join(' | '));
} catch (err) {
  console.error('E2E aborted:', err);
  results.push({ name: 'e2e aborted', ok: false });
} finally {
  await browser.close();
  server?.kill();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);