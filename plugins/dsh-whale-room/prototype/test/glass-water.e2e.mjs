/**
 * 玻璃海场景 e2e 验证（鲸屋 3D 原型）
 *
 * 用法：node prototype/test/glass-water.e2e.mjs
 *       node prototype/test/glass-water.e2e.mjs --swiftshader   （无 GPU 时软渲染）
 *
 * 脚本会自己探活 / 启动 prototype/serve.mjs（127.0.0.1:5190），跑完把自己起的服务器关掉。
 *
 * 验证点：
 *   1. 原型首屏正常（island），岛上有「传送门 · 玻璃海」
 *   2. 点名牌 → 大肥鱼走过去 → 招手 → 切进玻璃海（适配器场景）
 *   3. iframe 挂载并就绪；鲸屋顶栏让位；「返回鲸屋」按钮出现；截图
 *   4. 点「启航」进入游戏；船在动；截图
 *   5. 点「返回鲸屋」→ 回 island；iframe 隐藏并已暂停；外层 UI 恢复
 *   6. 再进玻璃海 → 自动恢复运行，船位 / 时间保留（状态不丢）
 *   7. island ↔ sky 普通场景切换不受影响
 *   8. 全程无控制台错误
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

try {
  /* 1. 首屏 island */
  await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => document.body.dataset.ready === 'true', null, { timeout: 60000 });
  await page.waitForTimeout(700);
  check('首屏进入 island', (await page.evaluate(() => window.__whale.state.sceneId)) === 'island');
  check('岛上有玻璃海传送门', await page.evaluate(() => !!window.__whale.world?.byId.get('portal-sea')));
  await page.screenshot({ path: resolve(SHOTS, 'island-sea-portal.png') });

  /* 2. 点传送门名牌 → 走过去 → 招手 → 切换 */
  await page.evaluate(() => document.querySelector('.label[data-id="portal-sea"]').click());
  await page.waitForFunction(
    () => window.__whale.state.sceneId === 'glass-water' && window.__whale.state.switching === false,
    null,
    { timeout: 20000 },
  );
  check('点传送门后切到 glass-water', true);

  /* 3. 适配器场景就位 */
  const adapterState = await page.evaluate(() => window.__whale.adapters['glass-water'].state);
  check('iframe 已挂载、就绪并激活', adapterState.mounted && adapterState.ready && adapterState.active, JSON.stringify(adapterState));
  check('body[data-adapter] 生效', (await page.evaluate(() => document.body.dataset.adapter)) === 'glass-water');
  check('鲸屋顶栏让位', await page.evaluate(() => getComputedStyle(document.querySelector('.topbar')).display === 'none'));
  check(
    '「返回鲸屋」按钮可见',
    await page.evaluate(() => {
      const b = document.querySelector('.adapter-exit');
      return !!b && !b.hidden && getComputedStyle(b).display !== 'none' && b.textContent.includes('返回鲸屋');
    }),
  );
  const frame = page.frames().find((f) => f.url().includes('/scenes/glass-water/index.html'));
  check('iframe 页面已加载', !!frame);
  await page.waitForTimeout(500);
  await page.screenshot({ path: resolve(SHOTS, 'glass-water-title.png') });

  /* 4. 启航进入游戏 */
  await frame.click('#start');
  await frame.waitForFunction(() => window.__gw && window.__gw.S.phase === 'play', null, { timeout: 15000 });
  await page.waitForTimeout(2600);
  await page.screenshot({ path: resolve(SHOTS, 'glass-water-play.png') });
  const snap = await frame.evaluate(() => ({
    x: window.__gw.ship.x, z: window.__gw.ship.z, time: window.__gw.S.time,
    now: window.__gw.S.now, phase: window.__gw.S.phase, speed: window.__gw.ship.speed,
    paused: window.__gw.S.paused,
  }));
  check('游戏进入 play 且船在航行', snap.phase === 'play' && snap.speed > 0.2, `speed=${snap.speed.toFixed(2)}`);

  /* 5. 返回鲸屋 */
  await page.click('.adapter-exit');
  await page.waitForFunction(
    () => window.__whale.state.sceneId === 'island' && window.__whale.state.switching === false,
    null,
    { timeout: 15000 },
  );
  check('「返回鲸屋」回到 island', true);
  await page.waitForTimeout(700);
  const paused = await frame.evaluate(() => window.__gw.S.paused);
  const nowA = await frame.evaluate(() => window.__gw.S.now);
  await page.waitForTimeout(500);
  const nowB = await frame.evaluate(() => window.__gw.S.now);
  check('离开后游戏已暂停（时间冻结）', paused === true && nowA === nowB, `paused=${paused} now=${nowA}→${nowB}`);
  check('iframe 已隐藏', await page.evaluate(() => document.querySelector('.adapter-frame').hidden === true));
  check('鲸屋顶栏恢复', await page.evaluate(() => getComputedStyle(document.querySelector('.topbar')).display !== 'none'));
  await page.screenshot({ path: resolve(SHOTS, 'island-after-return.png') });

  /* 6. 再进玻璃海：恢复运行、状态保留 */
  await page.evaluate(() => window.__whale.switchScene('glass-water'));
  await page.waitForFunction(
    () => window.__whale.state.sceneId === 'glass-water' && window.__whale.state.switching === false,
    null,
    { timeout: 15000 },
  );
  await page.waitForTimeout(300);
  const snap2 = await frame.evaluate(() => ({
    x: window.__gw.ship.x, z: window.__gw.ship.z, time: window.__gw.S.time,
    paused: window.__gw.S.paused, phase: window.__gw.S.phase,
  }));
  const moved = Math.hypot(snap2.x - snap.x, snap2.z - snap.z);
  check('再进入后恢复运行', snap2.paused === false && snap2.phase === 'play');
  check('船位 / 时间保留', moved < 6 && Math.abs(snap2.time - snap.time) < 0.05, `moved=${moved.toFixed(2)} dtime=${(snap2.time - snap.time).toFixed(4)}`);

  /* 7. 普通场景切换不受影响 */
  await page.evaluate(() => window.__whale.switchScene('island'));
  await page.waitForFunction(
    () => window.__whale.state.sceneId === 'island' && window.__whale.state.switching === false,
    null,
    { timeout: 15000 },
  );
  await page.evaluate(() => window.__whale.switchScene('sky'));
  await page.waitForFunction(
    () => window.__whale.state.sceneId === 'sky' && window.__whale.state.switching === false,
    null,
    { timeout: 15000 },
  );
  check('island → sky 普通场景切换正常', await page.evaluate(() => !!window.__whale.world && window.__whale.world.def.id === 'sky'));
  await page.evaluate(() => window.__whale.switchScene('island'));
  await page.waitForFunction(
    () => window.__whale.state.sceneId === 'island' && window.__whale.state.switching === false,
    null,
    { timeout: 15000 },
  );
  check('sky → island 返回正常', await page.evaluate(() => !!window.__whale.world && window.__whale.world.def.id === 'island'));

  /* 8. 控制台错误 */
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