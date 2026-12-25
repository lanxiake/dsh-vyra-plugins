/**
 * 生活系统 e2e 验证（动作面板 / 键位 / 头顶情绪气泡 / 浅水涉水）
 *
 * 用法：node prototype/test/life.e2e.mjs --swiftshader
 *
 * 覆盖点：
 *   1. 独立页面左下角动作面板 7 个按钮齐全
 *   2. 空格触发跳跃 + 头顶气泡；点按钮/键位触发吃饭/打字/睡觉/说话/思考/挥手
 *   3. 生活动作播完自动回待机（jump 一次性，其余循环动作到时收尾）
 *   4. 可进入泻湖池塘浅水：inWater/depth/speedScale/涟漪生成；上岸恢复
 *   5. 情绪气泡同时只存在 1 个，替换旧气泡；可切换分类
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
  try { const res = await fetch(BASE, { method: 'HEAD' }); return res.ok || res.status === 404; } catch { return false; }
}

const results = [];
function check(name, cond, detail = '') {
  results.push({ name, ok: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}

let server = null;
if (!(await reachable())) {
  server = spawn(process.execPath, [resolve(PROTO, 'serve.mjs'), '--port', '5190'], { stdio: 'ignore' });
  for (let i = 0; i < 50 && !(await reachable()); i++) await sleep(100);
}
if (!(await reachable())) { console.error('server not reachable:', BASE); process.exit(1); }

mkdirSync(SHOTS, { recursive: true });
const browser = await chromium.launch({ executablePath: CHROME, args: browserArgs });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message || e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

await page.goto(BASE, { waitUntil: 'load', timeout: 90000 });
await page.waitForFunction(() => document.body.dataset.character === 'ready', { timeout: 120000 });
await sleep(1500);

/* 1. 动作面板 */
const barInfo = await page.evaluate(() => ({
  exists: !!document.getElementById('action-bar'),
  buttons: [...document.querySelectorAll('#action-bar button')].map((b) => b.dataset.action),
}));
check('动作面板：7 个生活动作按钮齐全', barInfo.exists && ['jump', 'eat', 'type', 'sleep', 'talk', 'think', 'wave'].every((k) => barInfo.buttons.includes(k)), JSON.stringify(barInfo.buttons));

/* 2. 空格跳跃 + 气泡 */
await page.keyboard.press('Space');
await sleep(150);
const jumpInfo = await page.evaluate(() => {
  const w = window.__whale;
  return { kind: w.character.state.action?.kind, clip: w.character.state.clip, mode: w.character.state.mode, bubble: w.getBubbleState(), dataset: document.body.dataset.action };
});
check('空格触发跳跃（Chibi_Jump）并冒气泡', jumpInfo.kind === 'jump' && jumpInfo.clip === 'Chibi_Jump' && jumpInfo.mode === 'action' && jumpInfo.bubble.visible && jumpInfo.bubble.mood === 'happy', JSON.stringify(jumpInfo));

/* 3. 点按钮触发打字 */
await page.click('#action-bar button[data-action="type"]');
await sleep(120);
const typeInfo = await page.evaluate(() => ({ kind: window.__whale.character.state.action?.kind, clip: window.__whale.character.state.clip }));
check('点击动作面板按钮触发打字（Chibi_Type）', typeInfo.kind === 'type' && typeInfo.clip === 'Chibi_Type', JSON.stringify(typeInfo));

/* 4. 全部动作均绑定到可用 clip，且能按时收尾回待机 */
const actionCheck = await page.evaluate(() => {
  const w = window.__whale; const c = w.character; const b = w.world.bounds; const out = {};
  const expected = { jump: 'Chibi_Jump', eat: 'Chibi_Eat', type: 'Chibi_Type', sleep: 'Chibi_Sleep', talk: 'Chibi_Talk', think: 'Chibi_Think2', wave: 'Chibi_Wave' };
  for (const [kind, clip] of Object.entries(expected)) {
    const ok = w.playAction(kind, { say: false });
    const started = { ok, clip: c.state.clip, mode: c.state.mode };
    let steps = 0;
    for (let i = 0; i < 160 && c.state.action; i++) { c.update(0.05, i * 0.05, b); steps++; }
    out[kind] = { ...started, steps, endClip: c.state.clip, endMode: c.state.mode, match: clip };
  }
  return out;
});
const actionsOk = Object.entries(actionCheck).every(([, v]) => v.ok && v.clip === v.match && v.mode === 'action' && v.steps > 5 && v.endClip === 'Chibi_Idle' && v.endMode === 'idle');
check('7 个生活动作均绑定正确 clip 并自动收尾回待机', actionsOk, JSON.stringify(Object.fromEntries(Object.entries(actionCheck).map(([k, v]) => [k, { clip: v.clip, steps: v.steps, end: v.endClip }]))));

/* 5. 泻湖浅水涉水 */
await page.evaluate(() => { const w = window.__whale; w.character.stop(); const g = w.world.bounds.ground(16.2, 20.6) + 0.02; w.character.root.position.set(16.2, g, 20.6); });
await page.waitForFunction(() => window.__whale.getWadingState().inWater === true, { timeout: 8000 }).catch(() => {});
const wade1 = await page.evaluate(() => ({ ...window.__whale.getWadingState(), scale: window.__whale.character.state.speedScale, kind: document.body.dataset.waterKind }));
check('进入泻湖池塘浅水：涉水状态 + 小腿水位 + 减速', wade1.inWater && wade1.kind === 'pool' && wade1.depth > 0.05 && wade1.depth <= 0.26 && Math.abs(wade1.scale - 0.78) < 0.001, JSON.stringify(wade1));
await page.keyboard.down('KeyD'); await sleep(500); await page.keyboard.up('KeyD');
const wade2 = await page.evaluate(() => ({ ...window.__whale.getWadingState(), scale: window.__whale.character.state.speedScale }));
check('涉水行走生成水面涟漪', wade2.inWater && wade2.ripples >= 1, JSON.stringify(wade2));
await page.evaluate(() => { const w = window.__whale; w.character.stop(); const g = w.world.bounds.ground(10.2, 11.2) + 0.02; w.character.root.position.set(10.2, g, 11.2); });
await page.waitForFunction(() => window.__whale.getWadingState().inWater === false, { timeout: 8000 }).catch(() => {});
const wade3 = await page.evaluate(() => ({ ...window.__whale.getWadingState(), scale: window.__whale.character.state.speedScale }));
check('回到沙滩后退出涉水并恢复速度', !wade3.inWater && Math.abs(wade3.scale - 1) < 0.001, JSON.stringify(wade3));

/* 5.5 吊床卧姿小睡：靠近吊床“睡觉”躺到布面上，走动立即打断回站姿 */
await page.evaluate(() => {
  const w = window.__whale; w.character.stop();
  const g = w.world.bounds.ground(12.05, 23.25) + 0.02; w.character.root.position.set(12.05, g, 23.25);
  w.character.state.nextIdleAt = 1e9;
});
const nap0 = await page.evaluate(() => {
  const w = window.__whale; const ok = w.startHammockNap({ duration: 30 });
  return { ok, nap: w.getNapState(), act: w.character.state.action?.kind, sleeping: document.body.dataset.sleeping };
});
check('吊床小睡：进入卧姿状态并播放睡觉动作', nap0.ok && nap0.nap.active && nap0.act === 'sleep' && nap0.sleeping === 'hammock', JSON.stringify(nap0));
await page.waitForFunction(() => window.__whale.getNapState().blend >= 1, { timeout: 40000 }).catch(() => {});
const nap1 = await page.evaluate(() => window.__whale.getNapState());
const napDist = nap1.hammock ? Math.hypot(nap1.root[0] - nap1.hammock[0], nap1.root[2] - nap1.hammock[2]) : 99;
const napTilt = Math.abs(nap1.quat[0]) + Math.abs(nap1.quat[2]);
check('吊床小睡：角色平滑移到吊床布面并躺平', nap1.active && nap1.blend >= 0.99 && napDist < 0.95 && Math.abs(nap1.root[1] - nap1.hammock[1]) < 0.15 && napTilt > 0.6, JSON.stringify({ ...nap1, napDist: +napDist.toFixed(3), napTilt: +napTilt.toFixed(3) }));
await page.keyboard.down('KeyW');
await page.waitForFunction(() => !window.__whale.getNapState().active, { timeout: 8000 }).catch(() => {});
await page.keyboard.up('KeyW');
await sleep(120);
const nap2 = await page.evaluate(() => ({ nap: window.__whale.getNapState(), act: window.__whale.character.state.action?.kind || null, sleeping: document.body.dataset.sleeping || null }));
check('吊床小睡：按移动键立即打断并回到站姿', !nap2.nap.active && nap2.nap.blend === 0 && nap2.act !== 'sleep' && nap2.sleeping === null, JSON.stringify(nap2));

/* 6. 情绪气泡单例与分类 */
const bubbleInfo = await page.evaluate(() => {
  const w = window.__whale; w.say('grumble'); const a = w.getBubbleState(); w.say('sad', '测试伤心💧'); const b = w.getBubbleState();
  let count = 0; w.scene.traverse?.((o) => { if (o.name === 'emotion-bubble') count++; });
  return { a, b, count };
});
check('情绪气泡同时只保留 1 条且支持分类替换', bubbleInfo.a.mood === 'grumble' && bubbleInfo.b.mood === 'sad' && bubbleInfo.b.text === '测试伤心💧' && (bubbleInfo.count === 0 || bubbleInfo.count === 1), JSON.stringify({ a: bubbleInfo.a.mood, b: bubbleInfo.b, count: bubbleInfo.count }));

/* 7. 无控制台错误 */
check('全程无控制台错误', errors.length === 0, errors.slice(0, 3).join(' | '));

await page.screenshot({ path: resolve(SHOTS, 'life-e2e.png') });
await browser.close();
if (server) server.kill();
const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);