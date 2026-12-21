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
 */

import { heightAt } from './prefabs/island/terrain.js';

const at = (x, z, lift = 0.02) => [x, heightAt(x, z) + lift, z];
const hours = ['dawn', 'day', 'golden', 'night'];

// 花架工位（平台顶面比地面高 0.14，桌面再高 0.74；用来对齐台灯 / 漂流瓶）
const PERGOLA = { x: 6.35, z: 19.7, rot: 0.68 };
const PERGOLA_Y = heightAt(PERGOLA.x, PERGOLA.z) + 0.04;
const TABLE_Y = PERGOLA_Y + 0.14 + 0.74;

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
      hemi: [0xeaf7ff, 0xf3e2c6, 0.9],
      // 光从左后方（太阳方向）打来，影子落向画面右下
      dir: [0xfff3da, 2.05, [-5.5, 13.5, 4.0]],
      dirTarget: [8.0, 0, 18.5],
      shadowSpan: 15,
      shadowFar: 85,
      fill: 0xbfe4ff,
      fillIntensity: 0.5,
      points: [],
    },
    // 角色活动范围：前景沙滩（花架工位 ↔ 厨房 ↔ 中央步道 ↔ 篝火休闲区），不下海
    bounds: { minX: 1.2, maxX: 16.0, minZ: 15.6, maxZ: 22.8 },
    spawn: { x: 9.35, z: 19.25 },
    // 机位：南侧高处朝西北俯看（海平线约 35%）；跟随模式的目标点 = spawn
    camera: { position: [16.45, 3.0, 26.09], target: [7.34, 1.15, 13.67] },
    lifeSpots: [
      { x: 9.35, z: 19.25 },
      { x: 10.4, z: 21.4 },
      { x: 4.9, z: 21.0 },
      { x: 10.5, z: 18.4 },
      { x: 12.2, z: 19.1 },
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
        labelOffset: [0, 3.2, 0],
        stand: { x: 7.2, z: 21.15 },
        activity: { kind: 'work', x: 6.32, z: 20.22, facing: PERGOLA.rot, hours, capacity: 1 },
      },
      {
        id: 'lamp',
        prefab: 'lamp',
        label: '台灯 · 房间设置',
        cap: 'room.settings',
        group: 'office',
        position: [5.28, TABLE_Y, 19.86],
        rotation: PERGOLA.rot,
        scale: 0.72,
        labelOffset: [0, 1.05, 0],
        stand: { x: 5.75, z: 20.9 },
        activity: { kind: 'touch', x: 5.6, z: 20.75, facing: 0.6, hours, capacity: 1 },
      },
      {
        id: 'bottle',
        prefab: 'bottle',
        label: '漂流瓶 · 新会话',
        cap: 'sessions.new',
        group: 'office',
        position: [6.08, TABLE_Y, 19.14],
        scale: 0.7,
        labelOffset: [0.05, 0.75, 0],
        stand: { x: 6.55, z: 20.85 },
        activity: { kind: 'touch', x: 6.55, z: 20.75, facing: 0.7, hours, capacity: 1 },
      },
      {
        id: 'fishtank',
        prefab: 'fish-tank',
        label: '潮池鱼缸 · 子 Agent',
        cap: 'agents.list',
        group: 'office',
        position: at(6.88, 18.05, 0.03),
        rotation: -0.2,
        scale: 0.78,
        labelOffset: [0, 0.95, 0],
        stand: { x: 6.9, z: 19.45 },
        activity: { kind: 'watch', x: 6.65, z: 19.35, facing: Math.PI, hours, capacity: 1 },
      },
      {
        id: 'toolbox',
        prefab: 'toolbox',
        label: '工具箱 · 设置',
        cap: 'settings.open',
        group: 'office',
        palette: 'beach',
        position: at(5.77, 21.45),
        rotation: 0.68,
        scale: 0.72,
        labelOffset: [0, 1.1, 0],
        stand: { x: 6.3, z: 21.7 },
        activity: { kind: 'touch', x: 6.25, z: 21.8, facing: -2.4, hours, capacity: 1 },
      },
      {
        id: 'memo',
        prefab: 'memo-board',
        label: '告示牌 · 任务便签',
        cap: 'tasks.list',
        group: 'office',
        palette: 'beach',
        position: at(8.9, 18.55),
        rotation: 0.25,
        scale: 0.46,
        legs: 0.75,
        labelOffset: [0, 1.1, 0],
        stand: { x: 8.95, z: 19.35 },
        activity: { kind: 'read', x: 8.95, z: 19.2, facing: Math.PI, hours, capacity: 1 },
      },

      /* ---------- 状态与运行信息道具 ---------- */
      {
        id: 'hologram',
        prefab: 'hologram',
        label: '全息投影 · Agent 工作状态',
        cap: 'agents.list',
        group: 'office',
        position: at(7.08, 19.52, 0.05),
        rotation: PERGOLA.rot,
        labelOffset: [0, 2.75, 0],
        stand: { x: 7.35, z: 20.65 },
        activity: { kind: 'watch', x: 7.35, z: 20.5, facing: PERGOLA.rot, hours, capacity: 1 },
      },
      {
        id: 'tide',
        prefab: 'tide-station',
        label: '潮汐运行信息站',
        cap: 'island.tide',
        position: at(2.45, 21.55),
        rotation: 0.35,
        labelOffset: [0, 3.2, 0],
        stand: { x: 3.3, z: 21.3 },
        activity: { kind: 'read', x: 3.35, z: 21.15, facing: -2.35, hours, capacity: 1 },
      },
      {
        id: 'cart',
        prefab: 'snack-cart',
        label: '小推车 · 插件市场',
        cap: 'plugins.market',
        group: 'office',
        palette: 'beach',
        position: at(11.95, 19.85),
        rotation: 0.42,
        scale: 0.74,
        labelOffset: [0, 1.25, 0],
        stand: { x: 11.35, z: 20.85 },
        activity: { kind: 'browse', x: 11.3, z: 20.7, facing: 0.4, hours, capacity: 1 },
      },

      /* ---------- 海岛慢生活场景道具 ---------- */
      {
        id: 'beach-kitchen',
        prefab: 'beach-kitchen',
        label: '海边厨房 · 做饭',
        cap: 'island.kitchen',
        position: at(7.05, 22.55, 0.04),
        rotation: 0.16,
        labelOffset: [0, 1.75, 0],
        stand: { x: 7.3, z: 21.45 },
        activity: { kind: 'cook', x: 7.15, z: 21.4, facing: Math.PI, hours: ['dawn', 'day', 'golden', 'night'], capacity: 1 },
      },
      {
        id: 'fishing-pier',
        prefab: 'fishing-pier',
        label: '钓鱼码头 · 泻湖垂钓',
        cap: 'island.fishing',
        position: [10.6, heightAt(10.6, 17.3) + 0.02, 17.3],
        rotation: 2.43,
        labelOffset: [0, 2.0, 0],
        stand: { x: 9.85, z: 17.95 },
        activity: { kind: 'fishing', x: 13.35, z: 14.13, facing: 2.43, hours: ['dawn', 'day', 'golden'], capacity: 1 },
      },
      {
        id: 'lounge',
        prefab: 'lounge-set',
        label: '躺椅休闲角 · 晒太阳',
        cap: 'island.lounge',
        position: at(14.9, 19.75),
        rotation: -0.5,
        labelOffset: [0, 1.55, 0],
        stand: { x: 13.75, z: 19.25 },
        activity: { kind: 'rest', x: 14.9, z: 19.5, facing: -0.5, hours: ['day', 'golden'], capacity: 1 },
      },
      {
        id: 'campfire',
        prefab: 'campfire',
        label: '篝火角 · 围炉夜话',
        cap: 'island.campfire',
        position: at(13.05, 21.05),
        rotation: 0.2,
        labelOffset: [0, 1.35, 0],
        stand: { x: 12.05, z: 20.55 },
        activity: { kind: 'fire', x: 11.95, z: 20.9, facing: 1.4, hours: ['golden', 'night'], capacity: 2 },
      },
      {
        id: 'hammock',
        prefab: 'hammock',
        label: '吊床 · 休息角',
        cap: 'room.rest',
        position: at(15.35, 17.25, 0.05),
        rotation: -0.18,
        labelOffset: [0, 2.4, 0],
        stand: { x: 14.25, z: 18.1 },
        activity: { kind: 'rest', x: 15.35, z: 17.25, facing: Math.PI / 2, hours: ['day', 'golden', 'night'], capacity: 1 },
      },

      /* ---------- 场景传送门：只保留玻璃海 ---------- */
      {
        id: 'portal-sea',
        prefab: 'portal',
        label: '传送门 · 玻璃海',
        position: at(10.05, 15.95, 0.02),
        rotation: 0.45,
        scale: 0.68,
        color: 0x0fa5c4,
        labelOffset: [0, 2.3, 0],
        stand: { x: 9.85, z: 16.8 },
        action: { type: 'switchScene', scene: 'glass-water' },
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