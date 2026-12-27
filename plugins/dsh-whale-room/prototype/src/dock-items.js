// 独立原型和群岛导航共用的菜单。
export const DOCK_NATIVE_ITEMS = [
  { id: 'desk', label: '对话', icon: 'chat', capability: 'chat', propId: 'desk' },
  { id: 'bottle', label: '新会话', icon: 'sessions.new', capability: 'sessions.new', propId: 'bottle' },
  { id: 'bookshelf', label: '历史会话', icon: 'sessions.list', capability: 'sessions.list', propId: 'tide' },
  { id: 'memo', label: '任务便签', icon: 'tasks.list', capability: 'tasks.list', propId: 'memo' },
  { id: 'fishtank', label: '子 Agent', icon: 'agents.list', capability: 'agents.list', propId: 'hologram' },
  { id: 'pegboard', label: '已装插件', icon: 'plugins.list', capability: 'plugins.list', propId: 'tide' },
  { id: 'cart', label: '插件市场', icon: 'plugins.market', capability: 'plugins.market', propId: 'cart' },
  { id: 'toolbox', label: '设置', icon: 'settings.open', capability: 'settings.open', propId: 'toolbox' },
];

export const DOCK_OWN_ITEMS = [
  { id: 'lamp', label: '房间设置', icon: 'room.settings', capability: 'room.settings', propId: 'lamp' },
  { id: 'hammock', label: '休息角', icon: 'room.rest', capability: 'room.rest', propId: 'hammock' },
  { id: 'portal-sea', label: '玻璃海', icon: 'scene:glass-water', scene: 'glass-water', propId: 'portal-sea' },
  { id: 'focus', label: '隐去界面', icon: 'room.focus', action: 'focus', propId: null },
];
