/**
 * 晴海无人小岛 · 沙滩办公区小道具（B″）
 *
 * · status-sign   A 字状态告示牌：板面 canvas 动态文字，直接显示「运行中 / 空闲 · Agent · 任务」
 * · wagon         四轮木推车（浅色白桦木，里面装着沙滩玩具与毛巾，纯装饰）
 */

import * as THREE from 'three';
import { part } from '../kit.js';

/* ------------------------------------------------------------ A 字状态告示牌 */

const SIGN_W = 360;
const SIGN_H = 440;

function drawSign(ctx, status) {
  const busy = status.busy !== false;
  const agents = Array.isArray(status.agents) ? status.agents : [];
  const running = agents.filter((a) => a.state === 'running').length;
  const idle = Math.max(0, agents.length - running);
  const tasks = status.tasks ?? { doing: 0, todo: 0, done: 0 };

  // 奶白板面
  ctx.fillStyle = '#fffaf0';
  ctx.fillRect(0, 0, SIGN_W, SIGN_H);
  // 外框
  ctx.strokeStyle = '#d9b98e';
  ctx.lineWidth = 14;
  ctx.strokeRect(7, 7, SIGN_W - 14, SIGN_H - 14);

  // 顶部色条
  ctx.fillStyle = busy ? '#2fb37a' : '#e8a54b';
  ctx.fillRect(14, 14, SIGN_W - 28, 74);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 46px "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(busy ? '● 运行中' : '○ 空闲休息', SIGN_W / 2, 52);

  // Agent 行
  ctx.fillStyle = '#3e2f22';
  ctx.font = '700 46px "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.fillText(`Agent ${running}/${agents.length}`, SIGN_W / 2, 156);
  ctx.fillStyle = '#6e6e73';
  ctx.font = '500 32px "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.fillText(`运行 ${running} · 空闲 ${idle}`, SIGN_W / 2, 210);

  // 分隔线
  ctx.strokeStyle = '#ead7bd';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(40, 248);
  ctx.lineTo(SIGN_W - 40, 248);
  ctx.stroke();

  // 任务行
  ctx.fillStyle = '#3e2f22';
  ctx.font = '700 40px "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.fillText(`任务 ${tasks.doing ?? 0} 进行中`, SIGN_W / 2, 298);
  ctx.fillStyle = '#6e6e73';
  ctx.font = '500 32px "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.fillText(`待办 ${tasks.todo ?? 0} · 完成 ${tasks.done ?? 0}`, SIGN_W / 2, 352);

  // 底部小字
  ctx.fillStyle = '#b08c62';
  ctx.font = '600 26px "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.fillText('DSH · 鲸屋状态', SIGN_W / 2, 404);
}

export function createStatusSign(kit, status = {}) {
  const g = new THREE.Group();

  const canvas = document.createElement('canvas');
  canvas.width = SIGN_W;
  canvas.height = SIGN_H;
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;

  const wood = kit.mat(0xd9b98e);
  const woodDark = kit.mat(0xb9966b);

  // 前板 + 后板绕顶部铰链（y = 1.3）张开成 A 字：前板朝相机（+z）并后仰
  const front = new THREE.Group();
  front.position.set(0, 1.3, 0.16);
  front.rotation.x = -0.16;
  part(front, new THREE.BoxGeometry(1.02, 1.25, 0.05), woodDark, [0, -0.62, -0.03]);
  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(0.94, 1.16),
    new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }),
  );
  face.position.set(0, -0.62, 0.0);
  front.add(face);
  g.add(front);

  const back = new THREE.Group();
  back.position.set(0, 1.3, 0.16);
  back.rotation.x = 0.28;
  part(back, new THREE.BoxGeometry(1.02, 1.25, 0.05), woodDark, [0, -0.62, -0.03]);
  g.add(back);

  // 顶部铰链横杆
  part(g, new THREE.CylinderGeometry(0.045, 0.045, 1.1, 6), wood, [0, 1.3, 0.16], [0, 0, Math.PI / 2]);

  // 状态变化时重绘
  let lastKey = '';
  const update = (t) => {
    const s = status;
    const agents = Array.isArray(s.agents) ? s.agents : [];
    const running = agents.filter((a) => a.state === 'running').length;
    const tasks = s.tasks ?? {};
    const key = `${s.busy !== false}|${running}/${agents.length}|${tasks.doing}|${tasks.todo}|${tasks.done}`;
    if (key === lastKey) return;
    lastKey = key;
    drawSign(ctx, s);
    tex.needsUpdate = true;
  };
  update(0);

  g.userData.animate = (t) => update(t);
  return g;
}

/* ------------------------------------------------------------ 四轮木推车 */

export function createWagon(kit) {
  const g = new THREE.Group();
  const wood = kit.mat(0xe0c39a);
  const woodDark = kit.mat(0xb9966b);
  const rim = kit.mat(0x5f5147);
  const hub = kit.mat(0xe8dcc4);

  // 车斗（两片长侧板 + 两片短板 + 底板）
  part(g, new THREE.BoxGeometry(1.5, 0.06, 0.78), woodDark, [0, 0.5, 0]);
  for (const sz of [-1, 1]) part(g, new THREE.BoxGeometry(1.56, 0.34, 0.06), wood, [0, 0.68, sz * 0.39]);
  for (const sx of [-1, 1]) part(g, new THREE.BoxGeometry(0.06, 0.34, 0.78), wood, [sx * 0.78, 0.68, 0]);
  // 车斗里：木铲 + 小桶 + 叠好的毛巾
  part(g, new THREE.CylinderGeometry(0.02, 0.02, 0.8, 5), woodDark, [0.28, 0.72, 0.05], [0.3, 0.4, 1.1]);
  part(g, new THREE.BoxGeometry(0.14, 0.18, 0.03), kit.mat(0xf2b441), [0.6, 0.84, 0.12], [0.3, 0.4, 1.1]);
  part(g, new THREE.CylinderGeometry(0.13, 0.1, 0.2, 9), kit.mat(0x5fc0ee), [-0.32, 0.64, 0.08]);
  part(g, new THREE.CylinderGeometry(0.15, 0.15, 0.05, 9), kit.mat(0xfff2dc), [-0.05, 0.56, -0.1], [0, 0, 0], [1.3, 1, 0.7]);
  part(g, new THREE.CylinderGeometry(0.15, 0.15, 0.05, 9), kit.mat(0xffb9c4), [-0.05, 0.61, -0.1], [0, 0, 0], [1.3, 1, 0.7]);

  // 四个轮子
  const wheelGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.08, 12);
  const hubGeo = new THREE.CylinderGeometry(0.07, 0.07, 0.095, 8);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      part(g, wheelGeo, rim, [sx * 0.5, 0.2, sz * 0.44], [Math.PI / 2, 0, 0]);
      part(g, hubGeo, hub, [sx * 0.5, 0.2, sz * 0.44], [Math.PI / 2, 0, 0]);
    }
  }
  // 拉杆（伸向 -x，末端一根横握把）
  for (const sz of [-1, 1]) {
    part(g, new THREE.CylinderGeometry(0.028, 0.028, 0.72, 6), woodDark, [-1.08, 0.72, sz * 0.3], [0, 0, 1.05]);
  }
  part(g, new THREE.CylinderGeometry(0.035, 0.035, 0.74, 6), wood, [-1.36, 0.92, 0], [Math.PI / 2, 0, 0]);

  return g;
}