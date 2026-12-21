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
 *   2. 点「展开 ▴」→ Dock 变成多排卡片（副标题出现）；再点「收起 ▾」回到单排
 *   3. 点「收起工位」→ 沙滩工位整体收起（10 个 office 物件隐藏），吊床 / 传送门仍在；
 *      「展开工位」→ 工位恢复（缩放回 1）
 *   4. 工位收起时点 Dock 里的办公物件 → 自动展开工位 → 角色走过去 → 打开面板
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
  check('吊床 / 两个传送门不属于工位且可见', ['hammock', 'portal', 'portal-sea'].every((id) => snap0.other[id]?.visible));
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