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
const SHOTS = process.env.WHALE_SHOTS || resolve(PROTO, 'shots');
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

const nearby = await page.evaluate(() => {
  const w = window.__whale, c = w.character;
  const start = c.root.position.clone(), rotation = c.root.quaternion.clone();
  const kitchen = w.world.byId.get('beach-kitchen').def;
  const st = kitchen.stand;
  c.root.position.set(st.x, 0, st.z + .55);
  window.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyE'}));
  const approach = c.mode;
  for (let i = 0; i < 180 && c.mode === 'walk'; i++) c.update(1/30, i/30, w.world.bounds);
  const result = { approach, action:c.state.action?.kind, facing:!!c.state.action?.facePoint,
    distance:Math.hypot(st.x-c.root.position.x,st.z-c.root.position.z) };
  c.reset();
  c.root.position.copy(start);
  c.root.quaternion.copy(rotation);
  return result;
});
check('E 键走近厨房后才面向厨房用餐', nearby.approach === 'walk' && nearby.action === 'eat' && nearby.facing && nearby.distance < .25, JSON.stringify(nearby));

// A prop facing target has XZ only. A missing Y used to poison the
// head quaternion and every subsequent frame, including the walk cycle.
const performanceInfo = await page.evaluate(() => {
  const w = window.__whale, c = w.character, head = c.model.getObjectByName('Head');
  const pos = c.root.position.clone(), q = c.root.quaternion.clone();
  const valid = () => head.matrixWorld.elements.every(Number.isFinite) &&
    Math.abs(head.quaternion.length()-1)<.001 && c.model.getObjectByName('head').visible;
  c.playAction('wave',{facePoint:{x:pos.x+1,z:pos.z+1}});
  let healthy = true;
  for (let i=0;i<150;i++) {
    if (i===22) c.setMoveInput(1,0);
    c.update(1/30,i/30);
    healthy &&= valid();
  }
  c.reset();
  c.root.position.copy(pos);
  c.root.quaternion.copy(q);
  const keyboard = c.root.getObjectByName('whale-keyboard'), rice = c.root.getObjectByName('rice-meal');
  const index = c.model.getObjectByName('L_Index'), finger = index.quaternion.clone();
  let pressed = 0, flex = 0, hasRice = false;
  const key = keyboard.children.find(o=>o.isInstancedMesh);
  c.playAction('type');
  for (let i=0;i<64;i++) {
    c.update(1/30,i/30);
    flex = Math.max(flex,index.quaternion.angleTo(finger));
    if (keyboard.visible && key.instanceMatrix.array.some((v,j)=>j%16===13 && v<.017)) pressed++;
  }
  c.playAction('eat');
  let bites = 0, wasOpen = false, dipped = false;
  const bowl = rice.getObjectByName('rice-bowl'), a = rice.getObjectByName('chopstick-a'), b = rice.getObjectByName('chopstick-b');
  const load = rice.getObjectByName('mouthful'), lipMesh = c.model.getObjectByName('mouth');
  for (let i=0;i<99;i++) {
    c.update(1/30,i/30);
    const open = lipMesh.morphTargetInfluences[lipMesh.morphTargetDictionary.SoftSmile] < .1;
    if (open && !wasOpen && load.visible && load.scale.x>.65) bites++;
    if (rice.visible && a.position.y < bowl.position.y+.13 && a.position.distanceTo(b.position)>.015) dipped = true;
    wasOpen = open;
  }
  hasRice = rice.visible && !keyboard.visible;
  c.reset();
  const hidden = !rice.visible && !keyboard.visible;
  const mouth = c.model.getObjectByName('mouth'), slot = mouth.morphTargetDictionary.SoftSmile;
  const mouthAt = () => mouth.morphTargetInfluences[slot];
  w.say('grumble','哼，哼！');
  const lips = [];
  for (let i=0;i<36;i++) { c.update(1/60,i/60); lips.push(mouthAt()); }
  const emotion = c.rig.face.state.brow_angry;
  w.hideBubble();
  for(let i=0;i<45;i++) c.update(1/60,i/60);
  return {healthy,bites,dipped,flex,pressed,hasRice,hidden,emotion,open:Math.min(...lips),pause:lips[22],closed:mouthAt()};
});
check('平面物件问候切换到行走，150 帧头部矩阵有效', performanceInfo.healthy, JSON.stringify(performanceInfo));
check('打字有指骨动作与键程，切换进食及复位清理道具',performanceInfo.flex>.12 && performanceInfo.pressed>6 && performanceInfo.hasRice && performanceInfo.hidden);
check('筷尖入碗并完成两次张口送饭',performanceInfo.bites===2 && performanceInfo.dipped);
check('吐槽驱动眉毛、嘴型、标点停顿与收口',performanceInfo.emotion>.45 && performanceInfo.open<.68 && performanceInfo.pause>.87 && performanceInfo.closed>.95);

/* 2. 空格跳跃 + 气泡 */
await page.keyboard.press('Space');
await sleep(150);
const jumpInfo = await page.evaluate(() => {
  const w = window.__whale;
  return { kind: w.character.state.action?.kind, clip: w.character.state.clip, mode: w.character.state.mode, bubble: w.getBubbleState(), dataset: document.body.dataset.action };
});
check('空格触发跳跃（V2_Jump）并冒气泡', jumpInfo.kind === 'jump' && jumpInfo.clip === 'V2_Jump' && jumpInfo.mode === 'action' && jumpInfo.bubble.visible && jumpInfo.bubble.mood === 'happy', JSON.stringify(jumpInfo));

/* 3. 点按钮触发打字 */
await page.click('#action-bar button[data-action="type"]');
await sleep(120);
const typeInfo = await page.evaluate(() => ({ kind: window.__whale.character.state.action?.kind, clip: window.__whale.character.state.clip }));
check('点击动作面板按钮触发打字（Type）', typeInfo.kind === 'type' && typeInfo.clip === 'Type', JSON.stringify(typeInfo));

/* 4. 全部动作均绑定到可用 clip，且能按时收尾回待机 */
const actionCheck = await page.evaluate(() => {
  const w = window.__whale; const c = w.character; const b = w.world.bounds; const out = {};
  const expected = { jump: 'V2_Jump', eat: 'Eat', type: 'Type', sleep: 'Sleep', talk: 'Talk', think: 'Think', wave: 'V2_Greet' };
  for (const [kind, clip] of Object.entries(expected)) {
    const ok = w.playAction(kind, { say: false });
    const started = { ok, clip: c.state.clip, mode: c.state.mode };
    let steps = 0;
    for (let i = 0; i < 160 && c.state.action; i++) { c.update(0.05, i * 0.05, b); steps++; }
    out[kind] = { ...started, steps, endClip: c.state.clip, endMode: c.state.mode, match: clip };
  }
  return out;
});
const actionsOk = Object.entries(actionCheck).every(([, v]) => v.ok && v.clip === v.match && v.mode === 'action' && v.steps > 5 && v.endClip === 'V2_Observe' && v.endMode === 'idle');
check('7 个生活动作均绑定正确 clip 并自动收尾回待机', actionsOk, JSON.stringify(Object.fromEntries(Object.entries(actionCheck).map(([k, v]) => [k, { clip: v.clip, steps: v.steps, end: v.endClip }]))));

const motion = await page.evaluate(() => {
  const { character: c, THREE: T } = window.__whale;
  const q = new T.Quaternion(), l = new T.Vector3(), r = new T.Vector3();
  const left = c.model.getObjectByName('L_Hand'), right = c.model.getObjectByName('R_Hand');
  const head = c.model.getObjectByName('head');
  const p = c.root.position.clone(), initial = c.root.quaternion.clone();
  let maxTurn = 0, minGap = Infinity, lookClosed = 0;
  c.stop();
  c.root.rotation.y = 0;
  let early = 0;
  c.setMoveInput(0, -1);
  for (let i = 0; i < 22; i++) {
    q.copy(c.root.quaternion);
    c.update(.05, i * .05);
    maxTurn = Math.max(maxTurn, q.angleTo(c.root.quaternion));
    if (i === 3) early = p.z - c.root.position.z;
  }
  const late = p.z - c.root.position.z;
  const speed = c.state.walkSpeed * c.state.speedScale;
  c.setMoveInput(0, 0);
  c.stop();
  c.root.position.copy(p);
  c.root.quaternion.copy(initial);
  for (const name of ['Type', 'Sleep', 'Bow', 'Eat', 'Laugh', 'Talk', 'Nod']) {
    c.rig.play(name, { fade: .18 });
    for (let i = 0; i < 96; i++) {
      c.rig.update(1 / 24);
      if (i < 5) continue;
      c.root.worldToLocal(left.getWorldPosition(l));
      c.root.worldToLocal(right.getWorldPosition(r));
      minGap = Math.min(minGap, l.x - r.x);
      const m = head.morphTargetInfluences, d = head.morphTargetDictionary;
      if (m[d.Blink] > .99) lookClosed = Math.max(lookClosed, Math.abs(m[d.LookX]), Math.abs(m[d.LookY]));
    }
  }
  c.reset();
  return { maxTurn, minGap, lookClosed, early, late, speed };
});
check('掉头先收步再恢复正常步速', motion.early < motion.speed * .08 && motion.late > motion.speed * .5, JSON.stringify(motion));
check('反向行走单帧转角受限，生活动作双腕分离，闭眼时视线归中',
  motion.maxTurn > 0 && motion.maxTurn <= .191 && motion.minGap > .16 && motion.lookClosed < .011, JSON.stringify(motion));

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
const faceUp = await page.evaluate(() => new window.__whale.THREE.Vector3(0, 0, 1).applyQuaternion(window.__whale.character.root.quaternion).y);
check("吊床卧姿面朝上", faceUp > .999, String(faceUp));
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