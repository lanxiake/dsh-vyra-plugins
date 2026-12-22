/**
 * 房间家具 prefab：书架、工具墙、小推车、便签板、鱼缸、休息角、拱门，
 * 以及海滩示例场景用的椰子树/遮阳伞。
 */

import * as THREE from 'three';
import { part, rnd } from './kit.js';
import { instantiateIslandModel } from './island/assets.js';
import { islandWind } from './island/wind.js';

/* ------------------------------------------------------------ 书架 */

export function cozyBookshelf(_def, kit) {
  const g = new THREE.Group();
  // palette: 'beach' → 浅色白桦木（晴海小岛）；默认暖棕木色
  const beach = _def?.palette === 'beach';
  const wood = kit.mat(beach ? 0xe6cda6 : 0xa9774f);
  const woodLight = kit.mat(beach ? 0xdcc29a : 0xc99162);
  const dark = kit.mat(beach ? 0xc0a378 : 0x7c5236);
  const W = 2.6;
  const H = 3.0;
  const D = 0.66;

  part(g, new THREE.BoxGeometry(W, H, 0.12), dark, [0, H / 2, -D / 2]);
  for (const x of [-W / 2, W / 2]) part(g, new THREE.BoxGeometry(0.16, H, D), wood, [x, H / 2, 0]);
  for (let i = 0; i < 5; i++) part(g, new THREE.BoxGeometry(W + 0.12, 0.13, D), woodLight, [0, i * 0.75 + 0.06, 0]);

  const colors = [0xe8b04a, 0xd97a5a, 0x8fae7e, 0x6e93b8, 0xf0d7b5, 0xc98f9b, 0xb58ac8, 0xf2c57c];
  for (let row = 0; row < 4; row++) {
    let x = -W / 2 + 0.18;
    while (x < W / 2 - 0.2) {
      const w = 0.1 + rnd() * 0.13;
      const h = 0.42 + rnd() * 0.18;
      const c = colors[Math.floor(rnd() * colors.length)];
      part(g, new THREE.BoxGeometry(w, h, 0.34), kit.mat(c), [x + w / 2, row * 0.75 + 0.13 + h / 2, 0.06]);
      x += w + 0.015;
    }
  }

  // 小梯凳
  const stool = new THREE.Group();
  stool.position.set(1.6, 0, 0.25);
  part(stool, new THREE.BoxGeometry(0.55, 0.07, 0.36), woodLight, [0, 0.32, 0]);
  for (const x of [-0.2, 0.2]) {
    part(stool, new THREE.BoxGeometry(0.07, 0.34, 0.07), wood, [x, 0.17, 0.12]);
    part(stool, new THREE.BoxGeometry(0.07, 0.34, 0.07), wood, [x, 0.17, -0.12]);
  }
  g.add(stool);

  // 顶部小盆栽
  const topPlant = new THREE.Group();
  topPlant.position.set(-0.65, H + 0.06, 0);
  part(topPlant, new THREE.CylinderGeometry(0.14, 0.1, 0.2, 8), kit.mat(0xd97a5a), [0, 0.1, 0]);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    part(topPlant, new THREE.ConeGeometry(0.08, 0.34, 5), kit.mat(0x8fae7e), [Math.cos(a) * 0.11, 0.34, Math.sin(a) * 0.11], [Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5]);
  }
  part(topPlant, new THREE.SphereGeometry(0.1, 6, 5), kit.mat(0x7c9e6c), [0, 0.33, 0]);
  g.add(topPlant);

  g.userData.animate = (t) => {
    topPlant.rotation.z = Math.sin(t * 0.8) * 0.035;
  };
  return g;
}

/* ------------------------------------------------------------ 洞洞板工具墙 */

export function pegboard(def, kit) {
  const g = new THREE.Group();
  const beach = def?.palette === 'beach';
  const board = kit.mat(beach ? 0xf4e8d2 : 0xd8b98a);
  const frame = kit.mat(beach ? 0xcbb28c : 0x8c5e3c);
  const metal = kit.mat(0x9aa4ad);
  const wood = kit.mat(beach ? 0xe0c8a2 : 0xc99162);

  part(g, new THREE.BoxGeometry(2.4, 1.7, 0.08), board, [0, 0, 0]);
  part(g, new THREE.BoxGeometry(2.5, 0.1, 0.12), frame, [0, 0.86, 0]);
  part(g, new THREE.BoxGeometry(2.5, 0.1, 0.12), frame, [0, -0.86, 0]);
  part(g, new THREE.BoxGeometry(0.1, 1.72, 0.12), frame, [-1.21, 0, 0]);
  part(g, new THREE.BoxGeometry(0.1, 1.72, 0.12), frame, [1.21, 0, 0]);

  const z = 0.07;
  // 扳手
  part(g, new THREE.BoxGeometry(0.07, 0.5, 0.035), metal, [-0.85, 0.18, z]);
  part(g, new THREE.TorusGeometry(0.085, 0.032, 6, 12), metal, [-0.85, 0.48, z], [0, 0, 0.4]);
  part(g, new THREE.TorusGeometry(0.07, 0.03, 6, 12), metal, [-0.85, -0.14, z], [0, 0, -0.4]);
  // 剪刀
  part(g, new THREE.BoxGeometry(0.05, 0.46, 0.03), metal, [-0.42, 0.22, z], [0, 0, 0.22]);
  part(g, new THREE.BoxGeometry(0.05, 0.46, 0.03), metal, [-0.42, 0.22, z], [0, 0, -0.22]);
  part(g, new THREE.TorusGeometry(0.07, 0.025, 6, 12), kit.mat(0xd97a5a), [-0.52, -0.12, z]);
  part(g, new THREE.TorusGeometry(0.07, 0.025, 6, 12), kit.mat(0xd97a5a), [-0.32, -0.12, z]);
  // 胶带
  part(g, new THREE.TorusGeometry(0.15, 0.055, 6, 16), kit.mat(0x6e93b8), [0.05, 0.36, z]);
  // 尺子
  part(g, new THREE.BoxGeometry(0.08, 0.7, 0.025), kit.mat(0xf2b441), [0.45, 0.2, z]);
  for (let i = 0; i < 6; i++) part(g, new THREE.BoxGeometry(0.04, 0.012, 0.028), kit.mat(0x8c5e3c), [0.47, -0.05 + i * 0.1, z]);
  // 画笔
  part(g, new THREE.CylinderGeometry(0.035, 0.045, 0.36, 6), wood, [0.85, 0.16, z]);
  part(g, new THREE.ConeGeometry(0.06, 0.16, 6), kit.mat(0xd97a5a), [0.85, -0.08, z], [Math.PI, 0, 0]);
  // 小锤子
  part(g, new THREE.BoxGeometry(0.06, 0.46, 0.035), wood, [1.02, -0.42, z]);
  part(g, new THREE.BoxGeometry(0.3, 0.12, 0.08), metal, [1.02, -0.19, z]);
  // 小盆栽（板下方挂钩）
  part(g, new THREE.BoxGeometry(0.16, 0.1, 0.16), kit.mat(0xd97a5a), [0, -0.5, z]);

  // 可选：落地木腿（def.legs = 腿高）
  if (def?.legs) {
    const h = def.legs;
    for (const x of [-1.0, 1.0]) {
      part(g, new THREE.BoxGeometry(0.12, h, 0.12), frame, [x, -0.86 - h / 2 + 0.02, 0]);
    }
    part(g, new THREE.BoxGeometry(2.3, 0.09, 0.12), frame, [0, -0.86 - h + 0.06, 0]);
  }

  return g;
}

/* ------------------------------------------------------------ 小推车 */

export function snackCart(_def, kit) {
  // 优先使用 Blender 制作的沙滩小推车 GLB（木板车斗 + 储物罐/毛巾/点心盒/盆栽）；失败回退旧版
  const glb = instantiateIslandModel('cart');
  if (glb) {
    const g = new THREE.Group();
    g.add(glb);
    return g;
  }
  const g = new THREE.Group();
  const beach = _def?.palette === 'beach';
  const wood = kit.mat(beach ? 0xe6cda6 : 0xc68d5c);
  const woodDark = kit.mat(beach ? 0xc4a87e : 0x8c5e3c);
  const metal = kit.mat(0x8f9ba5);

  // 两层隔板
  part(g, new THREE.BoxGeometry(2.0, 0.09, 0.92), wood, [0, 0.9, 0]);
  part(g, new THREE.BoxGeometry(2.0, 0.09, 0.92), wood, [0, 0.36, 0]);
  for (const x of [-0.92, 0.92]) {
    for (const z of [-0.4, 0.4]) part(g, new THREE.CylinderGeometry(0.045, 0.045, 1.15, 6), woodDark, [x, 0.62, z]);
  }
  // 轮子
  for (const x of [-0.78, 0.78]) {
    for (const z of [-0.46, 0.46]) {
      part(g, new THREE.CylinderGeometry(0.17, 0.17, 0.08, 12), kit.mat(0x5c4632), [x, 0.17, z], [Math.PI / 2, 0, 0]);
    }
  }
  // 把手
  part(g, new THREE.CylinderGeometry(0.04, 0.04, 0.9, 6), woodDark, [1.06, 1.22, 0], [Math.PI / 2, 0, 0]);
  for (const z of [-0.42, 0.42]) part(g, new THREE.BoxGeometry(0.05, 0.5, 0.05), woodDark, [1.06, 1.06, z]);

  // 顶层：玻璃罐、零食盒、招牌
  const jarColors = [0xf2b441, 0xe8a0a8, 0x9bc5a0];
  for (let i = 0; i < 3; i++) {
    const x = -0.65 + i * 0.42;
    part(g, new THREE.CylinderGeometry(0.14, 0.14, 0.3, 10), kit.mat(0xe8f2f2, { transparent: true, opacity: 0.55 }), [x, 1.1, 0.16]);
    part(g, new THREE.CylinderGeometry(0.115, 0.115, 0.2, 10), kit.mat(jarColors[i]), [x, 1.08, 0.16]);
    part(g, new THREE.CylinderGeometry(0.15, 0.15, 0.06, 10), woodDark, [x, 1.28, 0.16]);
  }
  for (const [x, c] of [[0.62, 0xd97a5a], [0.98, 0x8fae7e]]) {
    part(g, new THREE.BoxGeometry(0.3, 0.26, 0.3), kit.mat(c), [x, 1.08, -0.08]);
    part(g, new THREE.BoxGeometry(0.32, 0.06, 0.32), kit.mat(0xfffaf0), [x, 1.22, -0.08]);
  }
  // 小招牌
  part(g, new THREE.BoxGeometry(0.75, 0.32, 0.06), kit.mat(0xfffaf0), [0, 1.55, 0.2], [0.1, 0, 0]);
  part(g, new THREE.BoxGeometry(0.6, 0.06, 0.03), kit.mat(0xd97a5a), [0, 1.57, 0.23], [0.1, 0, 0]);
  // 底层：收纳篮
  part(g, new THREE.BoxGeometry(0.7, 0.3, 0.6), kit.mat(0xd9b98c), [-0.45, 0.55, 0]);
  part(g, new THREE.BoxGeometry(0.7, 0.3, 0.6), kit.mat(0xc98f6a), [0.45, 0.55, 0]);

  return g;
}

/* ------------------------------------------------------------ 软木板 */

export function memoBoard(def, kit, ctx = {}) {
  const g = new THREE.Group();
  const beach = def?.palette === 'beach';
  part(g, new THREE.BoxGeometry(1.6, 1.3, 0.07), kit.mat(beach ? 0xecd9b8 : 0xc98f5a), [0, 0, 0]);
  const frame = kit.mat(beach ? 0xcbb28c : 0x8c5e3c);
  part(g, new THREE.BoxGeometry(1.7, 0.09, 0.11), frame, [0, 0.66, 0]);
  part(g, new THREE.BoxGeometry(1.7, 0.09, 0.11), frame, [0, -0.66, 0]);
  part(g, new THREE.BoxGeometry(0.09, 1.32, 0.11), frame, [-0.81, 0, 0]);
  part(g, new THREE.BoxGeometry(0.09, 1.32, 0.11), frame, [0.81, 0, 0]);

  // 底衬便签（淡色，表示历史 / 已完成任务）
  const notes = [
    [-0.52, 0.34, 0xf3e6c4, 0.08],
    [-0.16, 0.32, 0xf0dfe1, -0.06],
    [0.22, 0.36, 0xe1ecdf, 0.1],
    [0.56, 0.28, 0xe1eaf3, -0.08],
    [-0.5, -0.12, 0xf0dfe1, -0.04],
    [-0.12, -0.18, 0xf3e6c4, 0.07],
    [0.28, -0.1, 0xe1ecdf, -0.1],
    [0.58, -0.26, 0xfffaf0, 0.05],
  ];
  for (const [x, y, c, r] of notes) {
    part(g, new THREE.BoxGeometry(0.24, 0.24, 0.015), kit.mat(c), [x, y, 0.05], [0, 0, r]);
    part(g, new THREE.SphereGeometry(0.022, 6, 5), kit.mat(0xd9a441), [x, y + 0.09, 0.07]);
  }
  // 一张小长纸条
  part(g, new THREE.BoxGeometry(0.32, 0.4, 0.012), kit.mat(0xfffaf0), [-0.2, -0.42, 0.05], [0, 0, 0.04]);

  // 「进行中」亮色便签：数量 = status.tasks.doing（最多 4 张），运行中任务越多贴得越满
  const doingSpots = [
    [-0.52, 0.34, 0xf2b441, 0.08],
    [-0.16, 0.32, 0xff8fa3, -0.06],
    [0.22, 0.36, 0x8fd4ff, 0.1],
    [0.56, 0.28, 0x9be3a8, -0.08],
  ];
  const activeNotes = doingSpots.map(([x, y, c, r], i) => {
    const n = part(g, new THREE.BoxGeometry(0.29, 0.29, 0.02), kit.mat(c), [x, y, 0.075 + i * 0.002], [0, 0, r]);
    part(n, new THREE.SphereGeometry(0.026, 6, 5), kit.mat(0xd9a441), [x, y + 0.1, 0.095]);
    n.visible = i < 1;
    return n;
  });

  // 可选：落地木腿（def.legs = 腿高）
  if (def?.legs) {
    const h = def.legs;
    for (const x of [-0.68, 0.68]) {
      part(g, new THREE.BoxGeometry(0.1, h, 0.1), frame, [x, -0.68 - h / 2 + 0.02, 0]);
    }
    part(g, new THREE.BoxGeometry(1.56, 0.08, 0.1), frame, [0, -0.68 - h + 0.05, 0]);
  }

  g.userData.animate = () => {
    const doing = Math.max(0, Math.min(4, ctx.status?.tasks?.doing ?? 0));
    for (let i = 0; i < activeNotes.length; i++) activeNotes[i].visible = i < doing;
  };
  g.userData.activeNotes = activeNotes;

  return g;
}

/* ------------------------------------------------------------ 便签本（放在书桌上；进行中任务 = 亮色便签） */

export function memoPad(_def, kit, ctx = {}) {
  const g = new THREE.Group();
  // v0.10：本子/铅笔/底衬便签主体来自 memo-pad.glb；「进行中」亮色便签仍是运行时叠加层
  const memoModel = instantiateIslandModel('memo-pad');
  if (memoModel) {
    g.add(memoModel);
  } else {
    part(g, new THREE.BoxGeometry(0.36, 0.014, 0.27), kit.mat(0xe7a35c), [0, 0.007, 0]);
    part(g, new THREE.BoxGeometry(0.34, 0.03, 0.25), kit.mat(0xfff2cf), [0, 0.028, 0]);
    for (let i = 0; i < 6; i++) {
      part(g, new THREE.TorusGeometry(0.014, 0.004, 4, 8), kit.mat(0x8f9ba5), [-0.125 + i * 0.05, 0.045, -0.125], [0, Math.PI / 2, 0]);
    }
    // 铅笔
    part(g, new THREE.CylinderGeometry(0.009, 0.009, 0.2, 6), kit.mat(0xf2b441), [0.21, 0.012, 0.02], [Math.PI / 2, 0, 0.5]);
    // 底衬便签（淡色，表示历史 / 已完成任务）
    for (const [x, z, c, r] of [[-0.09, 0.04, 0xf3e6c4, 0.08], [0.03, 0.05, 0xf0dfe1, -0.06], [0.1, -0.04, 0xe1ecdf, 0.1]]) {
      part(g, new THREE.BoxGeometry(0.085, 0.006, 0.085), kit.mat(c), [x, 0.046, z], [0, r, 0]);
    }
  }
  // 「进行中」亮色便签：数量 = status.tasks.doing（最多 4 张）
  const doingSpots = [
    [-0.09, 0.04, 0xf2b441, 0.08],
    [0.03, 0.05, 0xff8fa3, -0.06],
    [0.1, -0.04, 0x8fd4ff, 0.1],
    [0.1, 0.06, 0x9be3a8, -0.08],
  ];
  const activeNotes = doingSpots.map(([x, z, c, r], i) => {
    const n = part(g, new THREE.BoxGeometry(0.1, 0.008, 0.1), kit.mat(c), [x, 0.052 + i * 0.002, z], [0, r, 0]);
    n.visible = i < 1;
    return n;
  });

  g.userData.animate = () => {
    const doing = Math.max(0, Math.min(4, ctx.status?.tasks?.doing ?? 0));
    for (let i = 0; i < activeNotes.length; i++) activeNotes[i].visible = i < doing;
  };
  g.userData.activeNotes = activeNotes;
  return g;
}

/* ------------------------------------------------------------ 潮池鱼缸（v6：浅木色双格柜 + 藤编收纳筐 + 玻璃缸） */

/* ---------- v0.10 GLB 叠加层：鱼缸本体在 fish-tank.glb，这里补三条游鱼 + 气泡 ---------- */
function addTankCritters(g, kit, H) {
  const fish = [];
  for (let i = 0; i < 3; i++) {
    const f = new THREE.Group();
    const color = [0xff8a2e, 0xff6f4a, 0xffc44a][i];
    const body = part(f, new THREE.SphereGeometry(0.07, 8, 6), kit.mat(color), [0, 0, 0]);
    body.scale.set(1.4, 0.8, 0.7);
    part(f, new THREE.ConeGeometry(0.05, 0.1, 4), kit.mat(color), [-0.11, 0, 0], [0, 0, Math.PI / 2]);
    f.userData.phase = i * 2.1;
    fish.push(f);
    g.add(f);
  }
  const bubbles = [];
  for (let i = 0; i < 4; i++) {
    const b = part(g, new THREE.SphereGeometry(0.018, 5, 4), kit.flat(0xffffff, { transparent: true, opacity: 0.6 }), [0.25, H + 0.2, 0.12]);
    b.userData.noCast = true;
    b.userData.phase = i / 4;
    bubbles.push(b);
  }
  g.userData.animate = (t) => {
    for (const f of fish) {
      const p = t * 0.8 + f.userData.phase;
      f.position.set(Math.sin(p) * 0.3, H + 0.24 + Math.sin(p * 1.7) * 0.07, 0.02 + Math.cos(p * 1.3) * 0.08);
      f.rotation.y = Math.cos(p) >= 0 ? 0 : Math.PI;
    }
    for (const b of bubbles) {
      const q = (t * 0.3 + b.userData.phase) % 1;
      b.position.set(0.25 + Math.sin(t * 2 + b.userData.phase * 8) * 0.03, H + 0.1 + q * 0.36, 0.12);
      b.scale.setScalar(0.6 + q * 0.8);
    }
  };
}

export function fishTank(_def, kit) {
  const g = new THREE.Group();
  const tankModel = instantiateIslandModel('fish-tank');
  if (tankModel) {
    g.add(tankModel);
    addTankCritters(g, kit, 0.74);
    return g;
  }
  const wood = kit.mat(0xe6cda6);
  const woodLight = kit.mat(0xf0dcb8);
  const woodDark = kit.mat(0xc4a87e);
  const W = 1.16;
  const D = 0.6;
  const H = 0.74;
  // 柜体：底板 / 顶板 / 三块立板 / 背板
  part(g, new THREE.BoxGeometry(W, 0.05, D), wood, [0, 0.025, 0]);
  part(g, new THREE.BoxGeometry(W + 0.04, 0.06, D + 0.04), woodLight, [0, H - 0.03, 0]);
  for (const x of [-W / 2 + 0.03, 0, W / 2 - 0.03]) part(g, new THREE.BoxGeometry(0.06, H - 0.1, D), wood, [x, H / 2, 0]);
  part(g, new THREE.BoxGeometry(W, H - 0.1, 0.04), woodDark, [0, H / 2, -D / 2 + 0.02]);
  // 两个收纳筐
  for (const x of [-0.29, 0.29]) {
    part(g, new THREE.BoxGeometry(0.44, 0.34, 0.42), kit.mat(0xd9b98c, { roughness: 0.95 }), [x, 0.23, 0.03]);
    part(g, new THREE.BoxGeometry(0.46, 0.05, 0.44), kit.mat(0xc9a877, { roughness: 0.95 }), [x, 0.41, 0.03]);
  }
  // 玻璃缸 + 水（v0.9：更亮更通透，内衬浅青发光背板，从远处一眼看到玻璃缸）
  part(g, new THREE.BoxGeometry(0.94, 0.46, 0.03), kit.flat(0xb9ebf5), [0, H + 0.27, -0.2]);
  part(g, new THREE.BoxGeometry(0.98, 0.5, 0.46), kit.mat(0xd9f2f8, { transparent: true, opacity: 0.3, roughness: 0.12, metalness: 0.05 }), [0, H + 0.27, 0]);
  part(g, new THREE.BoxGeometry(0.94, 0.4, 0.42), kit.mat(0x8edcf0, { transparent: true, opacity: 0.5, roughness: 0.15 }), [0, H + 0.23, 0]);
  // 顶部灯带
  part(g, new THREE.BoxGeometry(0.86, 0.025, 0.06), kit.flat(0xffffff), [0, H + 0.5, 0.12]);
  // 缸底石子 + 水草
  for (const [x, c] of [[-0.3, 0xe8b04a], [-0.12, 0xd97a5a], [0.1, 0x8fae7e], [0.3, 0x9ec5e8]]) {
    part(g, new THREE.SphereGeometry(0.05, 6, 5), kit.mat(c), [x, H + 0.07, 0.06]);
  }
  for (const [x, h] of [[-0.36, 0.24], [-0.28, 0.18], [0.34, 0.22]]) {
    part(g, new THREE.ConeGeometry(0.035, h, 4), kit.mat(0x5fae7a), [x, H + 0.04 + h / 2, -0.1]);
  }
  // 三条小鱼（橙色更显眼）
  const fish = [];
  for (let i = 0; i < 3; i++) {
    const f = new THREE.Group();
    const color = [0xff8a2e, 0xff6f4a, 0xffc44a][i];
    const body = part(f, new THREE.SphereGeometry(0.07, 8, 6), kit.mat(color), [0, 0, 0]);
    body.scale.set(1.4, 0.8, 0.7);
    part(f, new THREE.ConeGeometry(0.05, 0.1, 4), kit.mat(color), [-0.11, 0, 0], [0, 0, Math.PI / 2]);
    f.userData.phase = i * 2.1;
    fish.push(f);
    g.add(f);
  }
  // 气泡
  const bubbles = [];
  for (let i = 0; i < 4; i++) {
    const b = part(g, new THREE.SphereGeometry(0.018, 5, 4), kit.flat(0xffffff, { transparent: true, opacity: 0.6 }), [0.25, H + 0.2, 0.12]);
    b.userData.phase = i / 4;
    bubbles.push(b);
  }

  g.userData.animate = (t) => {
    for (const f of fish) {
      const p = t * 0.8 + f.userData.phase;
      f.position.set(Math.sin(p) * 0.3, H + 0.24 + Math.sin(p * 1.7) * 0.07, 0.02 + Math.cos(p * 1.3) * 0.08);
      f.rotation.y = Math.cos(p) >= 0 ? 0 : Math.PI;
    }
    for (const b of bubbles) {
      const q = (t * 0.3 + b.userData.phase) % 1;
      b.position.set(0.25 + Math.sin(t * 2 + b.userData.phase * 8) * 0.03, H + 0.1 + q * 0.36, 0.12);
      b.scale.setScalar(0.6 + q * 0.8);
    }
  };
  return g;
}

/* ------------------------------------------------------------ 窗边休息角 */

export function cozyNook(_def, kit) {
  const g = new THREE.Group();

  // 豆袋沙发
  part(g, new THREE.SphereGeometry(0.78, 12, 8), kit.mat(0xd97a5a), [0, 0.36, 0], [0, 0, 0], [1.1, 0.52, 1.0]);
  part(g, new THREE.SphereGeometry(0.62, 12, 8), kit.mat(0xe08e6f), [0, 0.62, -0.36], [0, 0, 0], [1.05, 0.72, 0.72]);
  const cushion = part(g, new THREE.BoxGeometry(0.52, 0.16, 0.42), kit.mat(0xf5e6d3), [0, 0.6, 0.06], [0, 0.1, 0]);
  part(g, new THREE.BoxGeometry(0.4, 0.1, 0.32), kit.mat(0x8fae7e), [0.02, 0.7, -0.06], [0, 0.25, 0]);
  // 毛毯
  part(g, new THREE.BoxGeometry(0.66, 0.05, 0.36), kit.mat(0xe8b04a), [0.1, 0.52, 0.3], [0, -0.15, 0]);

  // 落地灯
  const floorLamp = new THREE.Group();
  floorLamp.position.set(-1.28, 0, -0.85);
  part(floorLamp, new THREE.CylinderGeometry(0.26, 0.3, 0.06, 10), kit.mat(0x8c5e3c), [0, 0.03, 0]);
  part(floorLamp, new THREE.CylinderGeometry(0.04, 0.045, 1.9, 6), kit.mat(0xc9933f), [0, 0.98, 0]);
  part(floorLamp, new THREE.CylinderGeometry(0.24, 0.42, 0.42, 10), kit.mat(0xf5e6d3), [0, 2.1, 0]);
  part(floorLamp, new THREE.SphereGeometry(0.11, 8, 6), kit.glow(0xffd28a, 1.4), [0, 2.0, 0]);
  const pl = new THREE.PointLight(0xffb35c, 5, 8, 2);
  pl.position.set(0, 2.0, 0);
  floorLamp.add(pl);
  g.add(floorLamp);

  // 小圆几
  const table = new THREE.Group();
  table.position.set(1.35, 0, 0.45);
  part(table, new THREE.CylinderGeometry(0.36, 0.36, 0.06, 12), kit.mat(0xc99162), [0, 0.52, 0]);
  part(table, new THREE.CylinderGeometry(0.06, 0.09, 0.5, 6), kit.mat(0x9c6b43), [0, 0.26, 0]);
  part(table, new THREE.CylinderGeometry(0.22, 0.22, 0.04, 10), kit.mat(0x8c5e3c), [0, 0.02, 0]);
  // 几上：杯子 + 书
  part(table, new THREE.CylinderGeometry(0.07, 0.06, 0.14, 8), kit.mat(0xf7efe0), [0.12, 0.62, 0.05]);
  part(table, new THREE.BoxGeometry(0.24, 0.05, 0.18), kit.mat(0x6e93b8), [-0.14, 0.575, 0]);
  part(table, new THREE.BoxGeometry(0.22, 0.04, 0.16), kit.mat(0xe8a0a8), [-0.14, 0.62, 0.01], [0, 0.2, 0]);
  g.add(table);

  // 毛线篮
  const basket = new THREE.Group();
  basket.position.set(1.15, 0, -0.65);
  part(basket, new THREE.CylinderGeometry(0.24, 0.2, 0.28, 10), kit.mat(0xd9b98c), [0, 0.14, 0]);
  part(basket, new THREE.SphereGeometry(0.1, 8, 6), kit.mat(0xd97a5a), [-0.06, 0.3, 0.04]);
  part(basket, new THREE.SphereGeometry(0.09, 8, 6), kit.mat(0xf2b441), [0.08, 0.29, -0.03]);
  g.add(basket);

  g.userData.animate = (t) => {
    cushion.scale.y = 1 + Math.sin(t * 1.4) * 0.03;
    pl.intensity = 5 + Math.sin(t * 1.8) * 0.3;
  };
  return g;
}

/* ------------------------------------------------------------ 拱门（传送门） */

export function archway(def, kit) {
  const g = new THREE.Group();
  const wood = kit.mat(0xb9855a);
  const woodDark = kit.mat(0x8c5e3c);

  // 门框
  for (const x of [-0.85, 0.85]) part(g, new THREE.BoxGeometry(0.22, 2.35, 0.34), wood, [x, 1.18, 0]);
  part(g, new THREE.TorusGeometry(0.85, 0.14, 6, 18, Math.PI), wood, [0, 2.35, 0]);
  // 门内的暖光
  const glowMat = kit.flat(def.color ?? 0xffd9a0, { transparent: true, opacity: 0.8 });
  const glow = part(g, new THREE.CircleGeometry(0.78, 20), glowMat, [0, 2.2, -0.05]);
  part(g, new THREE.PlaneGeometry(1.5, 2.15), glowMat, [0, 1.12, -0.05]);
  // 帘子
  const curtains = [];
  for (const side of [-1, 1]) {
    const c = new THREE.Group();
    c.position.set(side * 0.55, 2.3, 0.12);
    part(c, new THREE.BoxGeometry(0.42, 2.2, 0.07), kit.mat(0xf5e6d3), [0, -1.1, 0]);
    part(c, new THREE.BoxGeometry(0.14, 2.2, 0.09), kit.mat(0xe8a0a8), [-side * 0.16, -1.1, 0.02]);
    curtains.push(c);
    g.add(c);
  }
  // 门垫
  part(g, new THREE.BoxGeometry(1.7, 0.04, 0.7), kit.mat(0xd97a5a), [0, 0.03, 0.55]);
  // 暖光
  const light = new THREE.PointLight(0xffd9a0, 5, 7, 2);
  light.position.set(0, 1.7, 0.5);
  g.add(light);

  g.userData.animate = (t) => {
    glowMat.opacity = 0.7 + Math.sin(t * 1.5) * 0.1;
    curtains[0].rotation.z = 0.04 + Math.sin(t * 0.6) * 0.03;
    curtains[1].rotation.z = -0.04 - Math.sin(t * 0.6 + 0.8) * 0.03;
    light.intensity = 5 + Math.sin(t * 1.4) * 0.5;
  };
  return g;
}

/* ------------------------------------------------------------ 海滩物件 */

export function palm(_def, kit) {
  // 优先使用 Blender 制作的真实 GLB 棕榈树；未加载时回退到旧程序化版本
  const glb = instantiateIslandModel('palm');
  if (glb) {
    const g = new THREE.Group();
    g.add(glb);
    // v0.12：把各层羽状叶（材质名 PalmLeaf*）绕树冠轴包一层 pivot，海风拂过时错开摆动
    const pivot = new THREE.Vector3(1.28, 5.82, 0);
    const leaves = [];
    const leafMeshes = [];
    glb.traverse((o) => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      if (mats.some((m) => /^PalmLeaf/.test(m?.name ?? ''))) leafMeshes.push(o);
    });
    for (const mesh of leafMeshes) {
      const parent = mesh.parent;
      if (!parent) continue;
      const pg = new THREE.Group();
      pg.position.copy(pivot);
      parent.add(pg);
      pg.add(mesh);
      mesh.position.set(-pivot.x, -pivot.y, -pivot.z);
      leaves.push({
        pivot: pg,
        phase: leaves.length * 1.37,
        speed: 0.95 + (leaves.length % 4) * 0.16,
        amp: 0.028 + (leaves.length % 3) * 0.011,
      });
    }
    if (leaves.length) {
      g.userData.animate = (t) => {
        // v0.13：椰叶摆动接入共享风场 —— 风越大摆得越厉害，并顺风微微压弯
        const w = islandWind.sample(t);
        const windK = 0.35 + w.speed * 1.45;
        const gust = (1 + Math.sin(t * 0.23) * 0.35 + Math.sin(t * 0.61 + 1.2) * 0.18) * windK;
        for (const l of leaves) {
          const s = Math.sin(t * l.speed + l.phase);
          const s2 = Math.sin(t * l.speed * 2.2 + l.phase * 1.6);
          l.pivot.rotation.x = (s * 0.75 + s2 * 0.25) * l.amp * gust + w.x * 0.034;
          l.pivot.rotation.z = (Math.cos(t * l.speed * 0.83 + l.phase) * 0.8 + s2 * 0.2) * l.amp * 0.9 * gust - w.z * 0.034;
        }
      };
    }
    return g;
  }
  const g = new THREE.Group();
  const trunk = kit.mat(0x9a7248);
  const trunkLight = kit.mat(0xb68c5c);
  // 细长、逐节弯曲的树干（6 节，越往上越细、越斜）
  let x = 0;
  let y = 0;
  let tilt = 0.08;
  for (let i = 0; i < 7; i++) {
    const r0 = 0.15 - i * 0.013;
    const r1 = 0.14 - i * 0.013;
    const h = 0.46 - i * 0.012;
    part(g, new THREE.CylinderGeometry(Math.max(0.055, r1), r0, h, 7), i % 2 ? trunkLight : trunk, [x, y + h / 2, 0], [0, 0, -tilt]);
    x += Math.sin(tilt) * h;
    y += Math.cos(tilt) * h;
    tilt += 0.07;
  }
  const crown = new THREE.Group();
  crown.position.set(x, y + 0.02, 0);
  // 羽状棕榈叶：每片由略下垂的叶轴 + 两侧斜垂的小叶组成
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2 + 0.15;
    const len = 1.12 + (i % 3) * 0.16;
    const droop = 0.6 + (i % 2) * 0.18;
    const frond = new THREE.Group();
    frond.rotation.y = a;
    const green = kit.mat(i % 2 ? 0x4f9e5a : 0x66b96e, { roughness: 0.85 });
    const greenTip = kit.mat(i % 2 ? 0x62b56b : 0x7fc77f, { roughness: 0.85 });
    let fx = 0.1;
    let fy = 0.05;
    let drop = -0.22;
    for (let k = 0; k < 3; k++) {
      const seg = len / 3;
      part(frond, new THREE.BoxGeometry(seg, 0.045, 0.07), green, [fx + Math.cos(-drop) * seg / 2, fy + Math.sin(drop) * seg / 2, 0], [0, 0, drop]);
      fx += Math.cos(-drop) * seg;
      fy += Math.sin(drop) * seg;
      drop -= droop * 0.55;
    }
    for (let k = 0; k < 5; k++) {
      const t = (k + 0.5) / 5;
      const bx = 0.12 + t * len * 0.84;
      const by = 0.04 - t * t * 0.82;
      const leafLen = 0.4 * (1 - Math.abs(t - 0.45) * 0.85);
      for (const side of [-1, 1]) {
        part(
          frond,
          new THREE.BoxGeometry(leafLen, 0.03, 0.13),
          k % 2 ? greenTip : green,
          [bx + leafLen * 0.25, by - 0.07, side * (leafLen * 0.4 + 0.04)],
          [side * 0.55, side * 0.45, -0.6],
        );
      }
    }
    crown.add(frond);
  }
  part(crown, new THREE.SphereGeometry(0.18, 6, 5), kit.mat(0x6b4a33), [0, -0.02, 0]);
  for (const [dx, dz] of [[0.17, 0.1], [-0.15, 0.12], [0.03, -0.18]]) {
    part(crown, new THREE.SphereGeometry(0.12, 6, 5), kit.mat(0x7a5236), [dx, -0.2, dz]);
  }
  g.add(crown);
  g.userData.animate = (t) => {
    // 回退程序化椰树：整簇树冠随共享风场轻摆
    const w = islandWind.sample(t);
    const windK = 0.4 + w.speed * 1.3;
    crown.rotation.z = Math.sin(t * 0.85) * 0.045 * windK + w.x * 0.03;
    crown.rotation.x = Math.cos(t * 0.65) * 0.035 * windK - w.z * 0.03;
  };
  return g;
}

export function umbrella(_def, kit) {
  // 优先使用 Blender 制作的扇贝边遮阳伞 GLB（带 ComfyUI 帆布贴图）；未加载时回退旧版
  const glb = instantiateIslandModel('umbrella');
  if (glb) {
    const g = new THREE.Group();
    g.add(glb);
    return g;
  }
  const g = new THREE.Group();
  // 沙滩遮阳伞：奶油色伞面 + 珊瑚橙边，底座压在沙里
  part(g, new THREE.CylinderGeometry(0.3, 0.36, 0.1, 8), kit.mat(0xe9e2d2), [0, 0.05, 0]);
  part(g, new THREE.CylinderGeometry(0.045, 0.055, 2.55, 6), kit.mat(0xf6f1e6), [0, 1.32, 0]);
  part(g, new THREE.ConeGeometry(1.68, 0.64, 8), kit.mat(0xfff3df), [0, 2.66, 0]);
  part(g, new THREE.ConeGeometry(1.7, 0.16, 8), kit.mat(0xff9a86), [0, 2.36, 0]);
  part(g, new THREE.SphereGeometry(0.075, 6, 5), kit.mat(0xff9a86), [0, 3.0, 0]);
  return g;
}
