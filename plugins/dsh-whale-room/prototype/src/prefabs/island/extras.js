/**
 * 晴海无人小岛 · 沙滩办公区小道具（B″）
 *
 * · status-sign   A 字状态告示牌：板面 canvas 动态文字，直接显示「运行中 / 空闲 · Agent · 任务」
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

  // 奶白板面 + 圆角木框
  ctx.fillStyle = '#fffaf0';
  ctx.fillRect(0, 0, SIGN_W, SIGN_H);
  ctx.strokeStyle = '#e0c49c';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.roundRect(8, 8, SIGN_W - 16, SIGN_H - 16, 26);
  ctx.stroke();

  // 顶部圆角色条（鼠尾草绿 / 暖杏色）
  ctx.fillStyle = busy ? '#83bd98' : '#eab25f';
  ctx.beginPath();
  ctx.roundRect(26, 26, SIGN_W - 52, 66, 20);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 40px "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(busy ? '● 运行中' : '○ 空闲休息', SIGN_W / 2, 60);

  // Agent 行
  ctx.fillStyle = '#4a392a';
  ctx.font = '700 42px "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.fillText(`Agent ${running}/${agents.length}`, SIGN_W / 2, 150);
  ctx.fillStyle = '#8c7a66';
  ctx.font = '500 28px "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.fillText(`运行 ${running} · 空闲 ${idle}`, SIGN_W / 2, 200);

  // 分隔线（虚线）
  ctx.strokeStyle = '#e6d2b4';
  ctx.lineWidth = 4;
  ctx.setLineDash([10, 12]);
  ctx.beginPath();
  ctx.moveTo(46, 234);
  ctx.lineTo(SIGN_W - 46, 234);
  ctx.stroke();
  ctx.setLineDash([]);

  // 任务行
  ctx.fillStyle = '#4a392a';
  ctx.font = '700 38px "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.fillText(`任务 ${tasks.doing ?? 0} 进行中`, SIGN_W / 2, 282);
  ctx.fillStyle = '#8c7a66';
  ctx.font = '500 28px "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.fillText(`待办 ${tasks.todo ?? 0} · 完成 ${tasks.done ?? 0}`, SIGN_W / 2, 334);

  // 底部小字
  ctx.fillStyle = '#b99b74';
  ctx.font = '600 24px "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.fillText('DSH · 鲸屋状态', SIGN_W / 2, 392);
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

