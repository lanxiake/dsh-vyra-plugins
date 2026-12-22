/**
 * 场景定义（数据）。
 *
 * 加一个场景 = 在这里加一条 SceneDef（或用户在运行时通过配置/注册表添加）。
 * 渲染层只消费这些数据，不认识任何具体场景。
 *
 * 物件字段说明：
 *   id / prefab / position / rotation / scale    物件的身份与摆放
 *   label                                         名牌文字（悬停提示 / 面板标题）
 *   cap                                           底部 Dock / 点击后打开的能力面板 key
 *   action                                        点击后触发的动作（如切换场景）
 *   group: 'office'                               属于「工位」：可随休息角收起
 *   icon                                          可选：Dock 图标 key
 *   stand                                         {x,z} 人物走到这个点再与物件交互
 *   activity                                      {kind, x, z, facing, hours, capacity} 事件锚点（后续人物自主生活）
 *
 * v0.8：机位与物件坐标按 v6 原型图（docs/island-redesign/prototype-island-life-v6.png）反解对齐。
 */

import { heightAt, POOL, poolDist, poolPoint } from './prefabs/island/terrain.js';

const at = (x, z, lift = 0.02) => [x, heightAt(x, z) + lift, z];
const hours = ['dawn', 'day', 'golden', 'night'];

/* ------------------------------------------------------------ 花架工位（v6 四根立柱拟合出的矩形） */
const PERGOLA = { x: 4.56, z: 18.86, rot: 0.706 };
const PERGOLA_HW = 2.75; // 平台半宽（local x）
const PERGOLA_HD = 1.9; // 平台半深（local z）
const PERGOLA_Y = heightAt(PERGOLA.x, PERGOLA.z) + 0.04;
const DECK_Y = PERGOLA_Y + 0.14; // 平台顶面
const TABLE_Y = DECK_Y + 0.91; // 桌面

// three.js rotation.y = θ：local +x → (cos θ, -sin θ)，local +z → (sin θ, cos θ)
const pergolaWorld = (lx, lz) => {
  const c = Math.cos(PERGOLA.rot);
  const s = Math.sin(PERGOLA.rot);
  return { x: PERGOLA.x + lx * c + lz * s, z: PERGOLA.z - lx * s + lz * c };
};
const pw = (lx, lz) => {
  const p = pergolaWorld(lx, lz);
  return { x: p.x, z: p.z };
};
const ppos = (lx, lz, y) => {
  const p = pergolaWorld(lx, lz);
  return [p.x, y, p.z];
};

/* ------------------------------------------------------------ 栈桥（从沙滩伸进泻湖） */
const PIER = { x: 10.26, z: 20.84, rot: 2.322, len: 5.1, deckY: 0.42 };
const PIER_Y = heightAt(PIER.x, PIER.z) + 0.02;
const pierPoint = (t) => ({ x: PIER.x + Math.sin(PIER.rot) * t, z: PIER.z + Math.cos(PIER.rot) * t });

/* ------------------------------------------------------------ 人物可行走范围 */
const DECKS = [
  { x: PERGOLA.x, z: PERGOLA.z, rot: PERGOLA.rot, hw: PERGOLA_HW, z0: -PERGOLA_HD, z1: PERGOLA_HD, y: DECK_Y },
  { x: PIER.x, z: PIER.z, rot: PIER.rot, hw: 0.62, z0: 0, z1: PIER.len, y: PIER_Y + PIER.deckY },
];

function inDeck(x, z, d) {
  const dx = x - d.x;
  const dz = z - d.z;
  const c = Math.cos(d.rot);
  const s = Math.sin(d.rot);
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  return Math.abs(lx) <= d.hw && lz >= d.z0 && lz <= d.z1;
}

/** 人物脚下的地面高度：沙面；站上平台 / 栈桥时是木板面 */
export function groundY(x, z) {
  let y = heightAt(x, z);
  for (const d of DECKS) if (inDeck(x, z, d)) y = Math.max(y, d.y);
  return y;
}

/** 可行走判定：泻湖水线以内不能走（栈桥桥面除外）；返回 null 表示不可走 */
function walkable(x, z) {
  if (poolDist(x, z) < 1.26 && !inDeck(x, z, DECKS[1])) return null;
  return { x, z };
}

/* ------------------------------------------------------------ 绕泻湖寻路（直线被水拦住时沿水线外侧绕行） */
const BOUNDS = { minX: 0.4, maxX: 17.4, minZ: 8.6, maxZ: 28.6 };
const canStand = (x, z) => x >= BOUNDS.minX && x <= BOUNDS.maxX && z >= BOUNDS.minZ && z <= BOUNDS.maxZ && walkable(x, z) !== null;

const NAV_NODES = (() => {
  const pts = [];
  for (let i = 0; i < 24; i++) {
    const th = (i / 24) * Math.PI * 2;
    const [x, z] = poolPoint(Math.cos(th) * 1.5, Math.sin(th) * 1.5); // 水线 1.26 外侧留余量
    if (canStand(x, z)) pts.push({ x, z });
  }
  const head = pierPoint(0.45); // 桥头：上桥 / 下桥的必经点
  if (canStand(head.x, head.z)) pts.push(head);
  return pts;
})();

function segmentWalkable(a, b) {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const n = Math.max(2, Math.ceil(len / 0.2));
  for (let i = 1; i < n; i++) {
    const t = i / n;
    if (!canStand(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) return false;
  }
  return true;
}

/**
 * 从 from 到 to 的途经点（不含终点）：直线可走时返回 []，走不到时返回 null。
 * 人物寻路用：栈桥桥面、泻湖对岸这类被水隔开的目标，先绕到水线外侧 / 桥头再过去。
 */
export function routeVia(from, to) {
  if (segmentWalkable(from, to)) return [];
  const nodes = [from, ...NAV_NODES, to];
  const n = nodes.length;
  const dist = new Array(n).fill(Infinity);
  const prev = new Array(n).fill(-1);
  const done = new Array(n).fill(false);
  dist[0] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && (u < 0 || dist[i] < dist[u])) u = i;
    if (u < 0 || dist[u] === Infinity || u === n - 1) break;
    done[u] = true;
    for (let v = 0; v < n; v++) {
      if (done[v]) continue;
      const d = Math.hypot(nodes[v].x - nodes[u].x, nodes[v].z - nodes[u].z);
      if (dist[u] + d >= dist[v] || !segmentWalkable(nodes[u], nodes[v])) continue;
      dist[v] = dist[u] + d;
      prev[v] = u;
    }
  }
  if (dist[n - 1] === Infinity) return null;
  const path = [];
  for (let v = prev[n - 1]; v > 0; v = prev[v]) path.unshift(nodes[v]); // 不含起点与终点
  return path;
}

export const SCENES = {
  /* ------------------------------------------------------ 晴海小岛 · 海岛慢生活（默认） */
  island: {
    id: 'island',
    title: '晴海小岛',
    theme: {
      background: 0xbfe8f7,
      fogColor: 0xdff2f6,
      fogDensity: 0.0011,
      accent: '#2fa9cf',
      hemi: [0xeaf7ff, 0xf3e2c6, 1.2],
      // 光从左后方（太阳方向）打来，影子落向画面右下
      dir: [0xfff3da, 1.75, [-4.5, 13.5, 5.0]],
      dirTarget: [9.0, 0, 19.5],
      shadowSpan: 20,
      shadowFar: 95,
      fill: 0xbfe4ff,
      fillIntensity: 0.5,
      points: [],
    },
    // 角色活动范围：前景沙滩（花架工位 ↔ 厨房 ↔ 中央步道 ↔ 篝火休闲区）↔ 远岸沙滩，不下海、不进泻湖
    bounds: { ...BOUNDS, constrain: walkable, ground: groundY, route: routeVia },
    spawn: { x: 8.84, z: 20.42 },
    // 机位：南侧、头顶高度正对北俯看（海平线约 23%）；跟随模式的目标点 = spawn
    camera: { position: [9, 3.4, 33], target: [9, -0.66, 13.4] },
    lifeSpots: [
      { x: 8.84, z: 20.42 },
      { x: 9.0, z: 22.9 },
      { x: 6.4, z: 22.6 },
      { x: 11.2, z: 23.3 },
      { x: 12.6, z: 24.2 },
    ],
    shell: { prefab: 'island-shell' },
    objects: [
      /* ---------- 花架工位集群（全部挂在 office 组，休息角可收起） ---------- */
      {
        id: 'desk',
        prefab: 'pergola',
        label: '花架工位 · 对话',
        cap: 'chat',
        group: 'office',
        position: [PERGOLA.x, PERGOLA_Y, PERGOLA.z],
        rotation: PERGOLA.rot,
        labelOffset: [0, 3.5, 0],
        stand: pw(0.9, 2.7),
        activity: { kind: 'work', ...pw(0.3, 1.0), facing: PERGOLA.rot + Math.PI, hours, capacity: 1 },
      },
      {
        id: 'lamp',
        prefab: 'lamp',
        label: '台灯 · 房间设置',
        cap: 'room.settings',
        group: 'office',
        position: ppos(-1.68, 0.56, TABLE_Y),
        rotation: PERGOLA.rot,
        scale: 0.72,
        labelOffset: [0, 1.0, 0],
        stand: pw(-1.0, 2.7),
        activity: { kind: 'touch', ...pw(-1.25, 1.6), facing: PERGOLA.rot + Math.PI, hours, capacity: 1 },
      },
      {
        id: 'bottle',
        prefab: 'bottle',
        label: '漂流瓶 · 新会话',
        cap: 'sessions.new',
        group: 'office',
        position: ppos(-0.68, 0.62, TABLE_Y),
        scale: 0.7,
        labelOffset: [0.05, 0.7, 0],
        stand: pw(-0.2, 2.7),
        activity: { kind: 'touch', ...pw(-0.95, 1.6), facing: PERGOLA.rot + Math.PI, hours, capacity: 1 },
      },
      {
        id: 'memo',
        prefab: 'memo-pad',
        label: '便签本 · 任务便签',
        cap: 'tasks.list',
        group: 'office',
        position: ppos(-0.7, 0.94, TABLE_Y),
        rotation: PERGOLA.rot + 0.2,
        labelOffset: [0, 0.45, 0],
        stand: pw(0.3, 2.7),
        activity: { kind: 'read', ...pw(0.25, 1.45), facing: PERGOLA.rot + Math.PI, hours, capacity: 1 },
      },
      {
        id: 'fishtank',
        prefab: 'fish-tank',
        label: '潮池鱼缸 · 子 Agent',
        cap: 'agents.list',
        group: 'office',
        position: ppos(2.1, 0.25, DECK_Y),
        rotation: 0.15,
        labelOffset: [0, 1.65, 0],
        stand: pw(1.6, 2.7),
        activity: { kind: 'watch', ...pw(1.55, 1.05), facing: -3.04, hours, capacity: 1 },
      },
      {
        id: 'toolbox',
        prefab: 'toolbox',
        label: '工具箱 · 设置',
        cap: 'settings.open',
        group: 'office',
        palette: 'beach',
        position: ppos(-1.75, 1.45, DECK_Y),
        rotation: PERGOLA.rot + 0.25,
        labelOffset: [0, 0.75, 0],
        stand: pw(-1.75, 2.75),
        activity: { kind: 'touch', ...pw(-1.75, 2.2), facing: PERGOLA.rot + Math.PI, hours, capacity: 1 },
      },

      /* ---------- 状态与运行信息道具 ---------- */
      {
        id: 'hologram',
        prefab: 'hologram',
        label: '全息投影 · Agent 工作状态',
        cap: 'agents.list',
        group: 'office',
        position: ppos(1.75, -1.2, DECK_Y),
        rotation: 0.2,
        labelOffset: [0, 2.3, 0],
        stand: pw(1.2, 2.7),
        activity: { kind: 'watch', ...pw(1.2, 0.2), facing: -2.81, hours, capacity: 1 },
      },
      {
        id: 'tide',
        prefab: 'tide-station',
        label: '潮汐运行信息站',
        cap: 'island.tide',
        position: at(2.41, 22.08),
        rotation: 0.2,
        scale: 0.87,
        labelOffset: [0, 3.4, 0],
        stand: { x: 2.9, z: 22.95 },
        activity: { kind: 'read', x: 2.65, z: 23.05, facing: -2.9, hours, capacity: 1 },
      },
      {
        id: 'cart',
        prefab: 'snack-cart',
        label: '小推车 · 插件市场',
        cap: 'plugins.market',
        group: 'office',
        palette: 'beach',
        position: at(10.37, 21.77),
        rotation: 0.3,
        scale: 0.74,
        labelOffset: [0, 1.25, 0],
        stand: { x: 9.9, z: 22.7 },
        activity: { kind: 'browse', x: 9.95, z: 22.6, facing: 2.67, hours, capacity: 1 },
      },

      /* ---------- 海岛慢生活场景道具 ---------- */
      {
        id: 'beach-kitchen',
        prefab: 'beach-kitchen',
        label: '海边厨房 · 做饭',
        cap: 'island.kitchen',
        position: at(6.61, 25.82, 0.04),
        rotation: -0.696,
        labelOffset: [0, 1.7, 0],
        stand: { x: 6.0, z: 26.9 },
        activity: { kind: 'cook', x: 6.04, z: 26.85, facing: 2.44, hours: ['dawn', 'day', 'golden', 'night'], capacity: 1 },
      },
      {
        id: 'fishing-pier',
        prefab: 'fishing-pier',
        label: '钓鱼码头 · 泻湖垂钓',
        cap: 'island.fishing',
        position: [PIER.x, PIER_Y, PIER.z],
        rotation: PIER.rot,
        labelOffset: [0, 1.7, 0],
        stand: { x: 10.0, z: 21.3 },
        activity: { kind: 'fishing', ...pierPoint(4.2), facing: PIER.rot, hours: ['dawn', 'day', 'golden'], capacity: 1 },
      },
      {
        id: 'lounge',
        prefab: 'lounge-set',
        label: '躺椅休闲角 · 晒太阳',
        cap: 'island.lounge',
        position: at(14.0, 23.7),
        rotation: -1.07,
        labelOffset: [0, 1.5, 0],
        stand: { x: 13.2, z: 24.3 },
        activity: { kind: 'rest', x: 14.0, z: 23.7, facing: -1.07, hours: ['day', 'golden'], capacity: 1 },
      },
      {
        id: 'campfire',
        prefab: 'campfire',
        label: '篝火角 · 围炉夜话',
        cap: 'island.campfire',
        position: at(11.86, 24.88),
        rotation: 0.2,
        labelOffset: [0, 1.3, 0],
        stand: { x: 11.2, z: 24.0 },
        activity: { kind: 'fire', x: 11.15, z: 24.2, facing: 0.81, hours: ['golden', 'night'], capacity: 2 },
      },
      {
        id: 'hammock',
        prefab: 'hammock',
        label: '吊床 · 休息角',
        cap: 'room.rest',
        position: at(13.93, 22.8, 0.05),
        rotation: -0.166,
        labelOffset: [0, 2.5, 0],
        stand: { x: 12.7, z: 23.5 },
        activity: { kind: 'rest', x: 13.93, z: 22.8, facing: Math.PI / 2, hours: ['day', 'golden', 'night'], capacity: 1 },
      },
    ],
  },

  /* ------------------------------------------------------ 玻璃海（独立页面场景） */
  // 不是程序化 3D 世界：由适配器用 iframe 挂载《玻璃海 · 胖墩船长》
  // 见 scenes/glass-water/ 与 src/adapters/glass-water.js
  'glass-water': {
    id: 'glass-water',
    title: '玻璃海 · 胖墩船长',
    adapter: 'glass-water',
    theme: { accent: '#1a8d9e' },
  },
};
