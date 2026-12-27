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
 * v0.8：机位与物件坐标按 v6 原型图（docs/island-redesign/prototype-island-life-v6.webp）反解对齐。
 */

import { boardwalkY } from './prefabs/island/boardwalk.js';
import { heightAt, islandDist, POOL, poolDist, poolPoint } from './prefabs/island/terrain.js';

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

/* ------------------------------------------------------------ 沙丘观星木阁（v0.15 B 案，北岸后景沙丘） */
const STARGAZER = { x: 10.2, z: 10.8, rot: -0.08, radius: 2.5 };
const STARGAZER_Y = heightAt(STARGAZER.x, STARGAZER.z) + 0.02;
const STARGAZER_DECK_Y = STARGAZER_Y + 0.36;
const starLocal = (lx, lz) => {
  const c = Math.cos(STARGAZER.rot);
  const s = Math.sin(STARGAZER.rot);
  return { x: STARGAZER.x + lx * c + lz * s, z: STARGAZER.z - lx * s + lz * c };
};
const STAR_POST_ANGLES = Array.from({ length: 8 }, (_, i) => Math.PI / 8 + (i / 8) * Math.PI * 2);
const starColliders = [
  ...STAR_POST_ANGLES.map((a) => ({ type: 'circle', x: +(Math.cos(a) * 2.25).toFixed(3), z: +(Math.sin(a) * 2.25).toFixed(3), r: 0.13 })),
  { type: 'circle', x: -0.58, z: -0.62, r: 0.46 }, // 望远镜三脚架
  { type: 'circle', x: 0.08, z: -0.40, r: 0.24 }, // 观测小木凳
  { type: 'circle', x: 1.34, z: 0.26, r: 0.54 }, // 星图圆桌
  { type: 'circle', x: -1.36, z: 0.92, r: 0.50 }, // 左侧条纹坐垫
  { type: 'circle', x: 1.42, z: 1.12, r: 0.47 }, // 右侧奶白坐垫
  { type: 'circle', x: -0.78, z: 1.40, r: 0.34 }, // 藤编坐墩
  { type: 'circle', x: -1.48, z: -1.42, r: 0.22 }, // 落地灯
  { type: 'circle', x: 2.00, z: -0.42, r: 0.24 }, // 毛毯篮
];
const starStand = starLocal(-0.10, 0.58);
const starActivity = starLocal(-0.10, 0.60);

/* ------------------------------------------------------------ 人物可行走范围 */
const DECKS = [
  { x: PERGOLA.x, z: PERGOLA.z, rot: PERGOLA.rot, hw: PERGOLA_HW, z0: -PERGOLA_HD, z1: PERGOLA_HD, y: DECK_Y },
  { x: PIER.x, z: PIER.z, rot: PIER.rot, hw: 0.62, z0: 0, z1: PIER.len, y: PIER_Y + PIER.deckY },
  { x: STARGAZER.x, z: STARGAZER.z, r: 2.44, y: STARGAZER_DECK_Y },
  // 正面两级短台阶（0.12m / 0.24m）也计入地面高度，人物沿台阶平滑走上甲板
  { ...starLocal(0, 3.00), rot: STARGAZER.rot, hw: 0.80, z0: -0.15, z1: 0.15, y: STARGAZER_Y + 0.12 },
  { ...starLocal(0, 2.67), rot: STARGAZER.rot, hw: 0.80, z0: -0.15, z1: 0.15, y: STARGAZER_Y + 0.24 },
];

function inDeck(x, z, d) {
  const dx = x - d.x;
  const dz = z - d.z;
  if (d.r !== undefined) return Math.hypot(dx, dz) <= d.r;
  const c = Math.cos(d.rot);
  const s = Math.sin(d.rot);
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  return Math.abs(lx) <= d.hw && lz >= d.z0 && lz <= d.z1;
}

/** 人物脚下的地面高度：沙面；站上平台 / 栈桥时是木板面 */
export function groundY(x, z) {
  let y = boardwalkY(x, z, heightAt(x, z));
  for (const d of DECKS) if (inDeck(x, z, d)) y = Math.max(y, d.y);
  // 泻湖浅水可涉水：池底最深只下探到水面以下 0.22m（小腿深），不让人物整个人沉进池底
  if (poolDist(x, z) < 1.26 && !inDeck(x, z, DECKS[1])) y = Math.max(y, POOL.waterY - 0.22);
  return y;
}

/** 可行走判定：全岛沙滩、环岛脚踝浅水，以及泻湖池塘浅水都可走（栈桥桥面照常可上）；仅保留岛外深海边界。 */
const ISLAND_WADE_MAX = 1.062;
function walkable(x, z) {
  if (islandDist(x, z) > ISLAND_WADE_MAX) return null;
  return { x, z };
}

/* ------------------------------------------------------------ 绕泻湖寻路（直线被水拦住时沿水线外侧绕行） */
// v0.14：放开到全岛 + 环岛浅水边（实际轮廓仍由 walkable 按 islandDist 收敛）
const BOUNDS = { minX: -11, maxX: 30.2, minZ: -2, maxZ: 49 };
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
      dir: [0xfff3da, 1.75, [-3.5, 16.8, 9.5]],
      dirTarget: [9.0, 0, 19.5],
      shadowSpan: 14,
      shadowFar: 95,
      fill: 0xbfe4ff,
      fillIntensity: 0.5,
      points: [],
    },
    // 角色活动范围（v0.14）：全岛沙滩与环岛浅水边，可踩进脚踝深的环海浅水；泻湖内仍不可走（栈桥桥面除外）
    bounds: { ...BOUNDS, constrain: walkable, ground: groundY, route: routeVia },
    // 场景级静态碰撞（不在物件列表里的树干等）；物件自身的碰撞体写在各物件 colliders（局部坐标）
    staticColliders: [
      { x: 13.97, z: 24.91, r: 0.26 }, // 近景大椰树干（吊床右端也系在这棵树上）
    ],
    spawn: { x: 8.84, z: 20.42 },
    // 机位：南侧、头顶高度正对北俯看（海平线约 23%）；跟随模式的目标点 = spawn
    camera: { position: [9, 4.54, 34.94], target: [9, .93, 20.42] },
    lifeSpots: [
      { x: 8.84, z: 20.42 },
      { x: 9.0, z: 22.9 },
      { x: 6.4, z: 22.6 },
      { x: 11.2, z: 23.3 },
      { x: 9.3, z: 25.3 },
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
        activity: { kind: 'work', ...pw(0.6, 1.05), facing: PERGOLA.rot + Math.PI, hours, capacity: 1 },
        // 花架工位碰撞体（局部坐标）：工作台 / 靠背椅 / 后左角木箱 / 沙地小矮凳 / 四根立柱
        colliders: [
          { type: 'box', x: -0.9, z: 0.74, hw: 1.03, hd: 0.36 },
          { type: 'box', x: -0.38, z: 1.58, hw: 0.34, hd: 0.34, rot: 0.6 },
          { type: 'box', x: -2.05, z: -1.35, hw: 0.34, hd: 0.26 },
          { type: 'box', x: -3.3, z: 0.5, hw: 0.62, hd: 0.24 },
          { type: 'circle', x: -2.39, z: -1.455, r: 0.23 },
          { type: 'circle', x: 2.39, z: -1.455, r: 0.23 },
          { type: 'circle', x: -2.39, z: 1.455, r: 0.23 },
          { type: 'circle', x: 2.39, z: 1.455, r: 0.23 },
        ],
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
        activity: { kind: 'touch', ...pw(-1.15, 1.6), facing: PERGOLA.rot + Math.PI, hours, capacity: 1 },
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
        position: ppos(2.6, 0.56, DECK_Y),
        rotation: 0.15,
        labelOffset: [0, 1.65, 0],
        stand: pw(1.6, 2.7),
        activity: { kind: 'watch', ...pw(1.55, 1.05), facing: -3.04, hours, capacity: 1 },
        colliders: [{ type: 'box', x: 0, z: 0, hw: 0.6, hd: 0.33 }],
      },
      {
        id: 'toolbox',
        prefab: 'toolbox',
        label: '工具箱 · 设置',
        cap: 'settings.open',
        group: 'office',
        palette: 'beach',
        position: ppos(-1.82, 1.78, DECK_Y),
        rotation: PERGOLA.rot + 0.25,
        labelOffset: [0, 0.75, 0],
        stand: pw(-1.75, 2.75),
        activity: { kind: 'touch', ...pw(-1.75, 2.38), facing: PERGOLA.rot + Math.PI, hours, capacity: 1 },
        colliders: [{ type: 'box', x: 0, z: 0, hw: 0.35, hd: 0.18 }],
      },

      /* ---------- 状态与运行信息道具 ---------- */
      {
        id: 'hologram',
        prefab: 'hologram',
        label: '全息投影 · Agent 工作状态',
        cap: 'agents.list',
        group: 'office',
        position: ppos(2.0, -1.2, DECK_Y),
        rotation: 0.2,
        labelOffset: [0, 2.3, 0],
        stand: pw(1.2, 2.7),
        activity: { kind: 'watch', ...pw(1.2, 0.2), facing: -2.81, hours, capacity: 1 },
        colliders: [{ type: 'box', x: 0, z: 0, hw: 0.46, hd: 0.33 }],
      },
      {
        id: 'tide',
        prefab: 'tide-station',
        label: '潮汐运行信息站',
        cap: 'island.tide',
        position: at(2.66, 22.06),
        rotation: 0.2,
        scale: 0.87,
        labelOffset: [0, 3.4, 0],
        stand: { x: 3.05, z: 22.9 },
        activity: { kind: 'read', x: 2.92, z: 22.95, facing: -2.9, hours, capacity: 1 },
        colliders: [{ type: 'circle', x: 0, z: 0, r: 0.58 }],
      },
      {
        id: 'cart',
        prefab: 'snack-cart',
        label: '小推车 · 插件市场',
        cap: 'plugins.market',
        group: 'office',
        palette: 'beach',
        position: at(10.28, 22.14),
        rotation: 0.3,
        scale: 0.74,
        labelOffset: [0, 1.25, 0],
        stand: { x: 9.85, z: 23.0 },
        activity: { kind: 'browse', x: 9.9, z: 22.95, facing: 2.67, hours, capacity: 1 },
        colliders: [{ type: 'box', x: 0.165, z: 0, hw: 1.095, hd: 0.53 }],
      },

      /* ---------- 海岛慢生活场景道具 ---------- */
      {
        id: 'beach-kitchen',
        prefab: 'beach-kitchen',
        label: '海边厨房 · 做饭',
        cap: 'island.kitchen',
        position: at(6.36, 25.5, 0.04),
        rotation: -0.696,
        labelOffset: [0, 1.7, 0],
        stand: { x: 5.5, z: 26.93 },
        activity: { kind: 'cook', x: 5.5, z: 26.93, facing: 2.52, hours: ['dawn', 'day', 'golden', 'night'], capacity: 1 },
        // 柜体台面 + 前方小凳（局部坐标）
        colliders: [
          { type: 'box', x: -0.06, z: 0, hw: 1.31, hd: 0.44 },
          { type: 'circle', x: 0.26, z: 1.1, r: 0.28 },
        ],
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
        position: at(13.53, 24.5),
        rotation: -1.45,
        labelOffset: [0, 1.35, 0],
        stand: { x: 14.7, z: 24.35 },
        activity: { kind: 'rest', x: 14.63, z: 24.4, facing: -1.48, hours: ['day', 'golden'], capacity: 1 },
        // 躺椅 + 小圆几 + 木桩/吉他 + 野餐篮（局部坐标）
        colliders: [
          { type: 'box', x: 0, z: -0.05, hw: 0.42, hd: 0.78 },
          { type: 'circle', x: -0.49, z: 0.76, r: 0.34 },
          { type: 'circle', x: 0.9, z: 0.06, r: 0.24 },
          { type: 'circle', x: 1.3, z: 0.42, r: 0.22 },
          { type: 'circle', x: 0.84, z: 0.5, r: 0.22 },
          { type: 'circle', x: 1.7, z: 0.3, r: 0.28 },
        ],
      },
      {
        id: 'campfire',
        prefab: 'campfire',
        label: '篝火角 · 围炉夜话',
        cap: 'island.campfire',
        position: at(11.87, 25.23),
        rotation: 0.2,
        labelOffset: [0, 1.3, 0],
        stand: { x: 10.98, z: 23.37 },
        activity: { kind: 'fire', x: 11.08, z: 23.45, facing: 0.42, hours: ['golden', 'night'], capacity: 2 },
        // 石圈火塘 + 三根原木坐凳（局部坐标）
        colliders: [
          { type: 'circle', x: 0, z: 0, r: 0.78 },
          { type: 'box', x: -0.25, z: -1.28, hw: 0.73, hd: 0.18, rot: 0.1 },
          { type: 'box', x: -1.13, z: 0.05, hw: 0.68, hd: 0.18, rot: -0.45 },
          { type: 'box', x: 0.3, z: 1.05, hw: 0.89, hd: 0.19, rot: 0.45 },
        ],
      },
      {
        id: 'hammock',
        prefab: 'hammock',
        label: '吊床 · 休息角',
        cap: 'room.rest',
        position: [13.2, 0.03, 23.8],
        rotation: -0.96,
        labelOffset: [0, 2.3, 0],
        stand: { x: 12.05, z: 23.25 },
        activity: { kind: 'rest', x: 12.0, z: 23.2, facing: 1.107, hours: ['day', 'golden', 'night'], capacity: 1 },
        // 吊床布面 + 两端立柱（局部坐标）
        colliders: [{ type: 'box', x: 0, z: 0, hw: 1.42, hd: 0.36 }],
      },
      {
        id: 'stargazer',
        prefab: 'stargazer',
        label: '沙丘观星木阁 · 望远镜观星',
        cap: 'island.stargazer',
        position: [STARGAZER.x, STARGAZER_Y, STARGAZER.z],
        rotation: STARGAZER.rot,
        labelOffset: [0, 4.35, 0],
        stand: starStand,
        activity: {
          kind: 'stargaze',
          ...starActivity,
          facing: STARGAZER.rot + Math.atan2(-0.48, -1.22),
          hours: ['golden', 'night'],
          capacity: 1,
        },
        colliders: starColliders,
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
