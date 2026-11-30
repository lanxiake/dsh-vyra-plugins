/**
 * 房间锚点：对着新房间图（assets/room/room.png，1470×630）量出来的可交互区。
 *
 * 坐标是**图像归一化坐标**（0~1）：左上 (0,0)，右下 (1,1)。
 * 换背景图 → 只改这个文件，其它一行都不用动。
 *
 * 用 `tools/calibrate.html`（预览服务器下访问 /calibrate）可以可视化重标。
 *
 * **这一版按「分区」而不是「单件家具」划**：
 *   设计图上有 20+ 个可交互物，逐个标名牌会淹没画面。
 *   按 8 个功能区划，常驻名牌只有 8 个，正好铺满一屏。
 *   点进某个区再展开该区的能力列表。
 *
 * 字段：
 *   id        唯一标识
 *   zone      分区（P2 两级名牌用，这里 id 和 zone 一一对应）
 *   title/sub 名牌上的两行字
 *   accent    强调色（光圈、名牌描边）
 *   rect      热区矩形 —— 点击命中依据
 *   anchor    名牌落点 —— 家具的视觉重心（图像归一化坐标）
 *   stand     角色站位 —— **世界坐标 { x, z }**
 *
 * 为什么 stand 必须写死、不能反解：
 *   新房间图是广角俯视，8 个分区铺满整个画面。上半部分区的 rect 底边
 *   投影到屏幕时在地平线**以上**，反解不出地面点（实测全落在二分下界 z=-11.4，
 *   角色会跑到地毯外面）。
 *
 *   写死站位点虽然不完美，但**可控**：这些点围成地毯上的一个椭圆，
 *   正好对应房间图的透视布局。调整时只改这几个数字，跑一次截图就能看效果。
 */

export const ANCHORS = [
  {
    id: 'rest',
    zone: 'rest',
    title: '休息区',
    sub: '沙发 · 暖灯',
    accent: '#f0a8c0',
    rect: { x0: 0.005, y0: 0.225, x1: 0.2, y1: 0.42 },
    anchor: { x: 0.095, y: 0.375 },
    stand: { x: -5.6, z: -1.6 },
    approach: 'auto',
  },
  {
    id: 'learn',
    zone: 'learn',
    title: '学习区',
    sub: '书卷 · 知识图谱',
    accent: '#ffc98a',
    rect: { x0: 0.2, y0: 0.1, x1: 0.385, y1: 0.31 },
    anchor: { x: 0.295, y: 0.265 },
    stand: { x: -3.2, z: -4.2 },
    approach: 'auto',
  },
  {
    id: 'work',
    zone: 'workspace',
    title: '工作区',
    sub: 'Agent · 任务队列',
    accent: '#7fd4ff',
    rect: { x0: 0.36, y0: 0.275, x1: 0.625, y1: 0.585 },
    anchor: { x: 0.49, y: 0.5 },
    stand: { x: 0, z: -2.4 },
    approach: 'auto',
  },
  {
    id: 'works',
    zone: 'works',
    title: '作品区',
    sub: '展墙 · 陈列架',
    accent: '#9be7ff',
    rect: { x0: 0.6, y0: 0.115, x1: 0.785, y1: 0.33 },
    anchor: { x: 0.69, y: 0.285 },
    stand: { x: 3.0, z: -4.2 },
    approach: 'auto',
  },
  {
    id: 'play',
    zone: 'play',
    title: '娱乐区',
    sub: '游戏舱 · 大屏',
    accent: '#c9a6ff',
    rect: { x0: 0.765, y0: 0.155, x1: 0.995, y1: 0.43 },
    anchor: { x: 0.875, y: 0.375 },
    stand: { x: 5.6, z: -1.6 },
    approach: 'auto',
  },
  {
    id: 'comm',
    zone: 'comm',
    title: '通讯区',
    sub: '会话 · 信筒',
    accent: '#ffb35c',
    rect: { x0: 0.015, y0: 0.445, x1: 0.205, y1: 0.72 },
    anchor: { x: 0.1, y: 0.645 },
    stand: { x: -5.4, z: 1.2 },
    approach: 'auto',
  },
  {
    id: 'create',
    zone: 'create',
    title: '创作区',
    sub: '画布 · 素材架',
    accent: '#8fd6a8',
    rect: { x0: 0.695, y0: 0.415, x1: 0.965, y1: 0.685 },
    anchor: { x: 0.83, y: 0.615 },
    stand: { x: 5.2, z: 1.4 },
    approach: 'auto',
  },
  {
    id: 'settings',
    zone: 'settings',
    title: '设置区',
    sub: '旋钮 · 权限',
    accent: '#a8b8d0',
    rect: { x0: 0.28, y0: 0.595, x1: 0.525, y1: 0.855 },
    anchor: { x: 0.4, y: 0.79 },
    stand: { x: 0, z: 3.4 },
    approach: 'auto',
  },
]