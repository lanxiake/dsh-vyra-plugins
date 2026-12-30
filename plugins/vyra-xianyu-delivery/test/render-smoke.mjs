// 渲染冒烟测试：用最小 React 替身真正执行面板组件，捕获运行时异常。
// 面板空白最常见的来源是渲染期抛错，这个脚本不需要 DSH 也能发现。
// 跑法：node plugins/vyra-xianyu-delivery/test/render-smoke.mjs
globalThis.window = { __ModuleLoader__: { load(def) { globalThis.__def = def } } }
await import('../client.js')
const def = globalThis.__def
if (!def) throw new Error('client.js 没有注册模块')

function createElement(type, props, ...children) {
  const merged = { ...(props || {}) }
  if (children.length) merged.children = children.length === 1 ? children[0] : children
  if (typeof type === 'function') return type(merged)
  return { type, props: merged }
}

// 编号只按 useState 递增；useRef/useEffect/useCallback 不占位，场景表的键才稳定。
let stateCalls = 0
let overrides = {}

const React = {
  createElement,
  useState(init) {
    stateCalls += 1
    const forced = overrides[stateCalls]
    if (forced !== undefined) return forced
    return [typeof init === 'function' ? init() : init, () => {}]
  },
  useRef: (init) => ({ current: init }),
  useEffect: () => {},
  useCallback: (fn) => fn,
}

const mod = def.factory((name) => {
  if (name === 'react') return React
  throw new Error(`unexpected require: ${name}`)
})

const registered = []
mod.apply({
  slots: {
    inject: (_name, cb) => cb(),
    register: (config, component) => {
      registered.push({ config, component })
      return { dispose() {} }
    },
  },
})

const main = registered.find((r) => r.config.name === 'main')
if (!main) throw new Error('没有注册主页面')

const shopItem = {
  item_id: '1095', title: '测试实物商品', price: '1.99', image_url: 'http://x/y.png', status: '在售',
  goods_type: 'physical',
}
const virtualItem = {
  item_id: '2095', title: '测试虚拟商品', price: '9.90', image_url: 'http://x/z.png', status: '在售',
  goods_type: 'virtual',
}
const service = { id: 1, name: '客服A', skills: 's1', enabled: 1, auto_deliver: 1 }
const linked = {
  item_id: '2095', title: '测试虚拟商品', service_id: 1, goods_type: 'virtual', ai_enabled: 1,
}
const status = {
  config: { pollSeconds: 60 }, ai: true, autoReply: false, cards: 0, watch: false, watchEnabled: false,
}

// 根组件 useState 编号（XianyuDelivery，按出现顺序）：
//  1 tab  2 status  3 orders  4 deliveries  5 cards  6 items  7 itemDraft  8 auth  9 settings
// 10 skillList 11 agentList 12 models 13 shopItems 14 chats 15 activeChat 16 chatMessages
// 17 chatReplyLog 18 manual 19 replyText 20 remoteOrders 21 remoteOrdersLoading 22 accounts
// 23 services 24 editingCard 25 events 26 serviceDialog 27 chatsOfService 28 testOfService
// 29 bindItem 30 avatars 31 selfAvatar 32 orderDetailId 33 itemDetailItem 34 productOpen
// 35 agentConfig 36 busy 37 error 38 notice 39 draft 40 loginOpen 41 login 42 chatDegraded
// 43 steps 44 handoffTasks
// ChatTab 内部：45 onlyAwaiting，46 showHandoff，47 knowledge，48 showKnowledge。
const scenarios = {
  home: {},
  'home-authenticated': {
    2: [status, () => {}],
    8: [{
      valid: true, state: 'ok', unb: '1654370219', tracknick: '%E9%81%AE%E5%A4%A9%E4%B9%8B%E7%97%95',
    }, () => {}],
    22: [[{ unb: '1654370219', tracknick: '%E9%81%AE%E5%A4%A9%E4%B9%8B%E7%97%95' }], () => {}],
    38: ['已切换到百度网盘', () => {}],
  },
  'home-logged-out': {
    8: [{ valid: false, state: 'logged_out', unb: '', tracknick: '', loading: false }, () => {}],
  },
  orders: { 1: ['orders', () => {}], 2: [status, () => {}] },
  chat: {
    1: ['chat', () => {}],
    2: [status, () => {}],
    14: [[
      { session_id: 'c1', label: '飞跃彼得堡', peer_nick: '飞跃彼得堡', peer_user_id: '2216', last_msg: '你好', ts: Date.now() },
      { session_id: 'c2', peer_nick: '', peer_user_id: '1500', session_type: 25, last_msg: '评价', ts: Date.now() - 1000, system: 1 },
    ], () => {}],
  },
  'chat-handoff': {
    1: ['chat', () => {}],
    2: [status, () => {}],
    14: [[
      { session_id: 'c1', label: '买家A', peer_nick: '买家A', peer_user_id: '2216', item_id: '2095', last_msg: '可以便宜点吗', ts: Date.now() },
      { session_id: 'c2', label: '买家B', peer_nick: '买家B', peer_user_id: '2217', item_id: '1095', item_title: '测试实物商品', last_msg: '还在吗', ts: Date.now() - 1000, awaiting: true, ownItem: true, ignored: false, system: 0 },
    ], () => {}],
    15: [{ session_id: 'c1', label: '买家A', peer_nick: '买家A', peer_user_id: '2216', item_id: '2095' }, () => {}],
    44: [[{
      id: 1, cid: 'c1', created_at: '2026-12-30 14:00:00', kind: 'ask_owner', item_id: '2095',
      buyer_nick: '买家A', buyer_text: '可以便宜点吗', detail: '议价需卖家确认',
    }], () => {}],
    46: [true, () => {}],
  },
  'chat-knowledge': {
    1: ['chat', () => {}],
    2: [status, () => {}],
    14: [[{ session_id: 'c1', label: '买家A', peer_nick: '买家A', peer_user_id: '2216', item_id: '1095', last_msg: '有瑕疵吗', ts: Date.now() }], () => {}],
    15: [{ session_id: 'c1', label: '买家A', peer_nick: '买家A', peer_user_id: '2216', item_id: '1095', item_title: '测试实物商品' }, () => {}],
    47: [{ loading: false, itemId: '1095', title: '测试实物商品', goodsType: 'physical', knowledge: '九成新，袖口有轻微磨损。', description: '平台商品描述' }, () => {}],
    48: [true, () => {}],
  },
  cards: { 1: ['cards', () => {}], 2: [status, () => {}], 5: [[{
    id: 1, item_id: '2095', spec_name: '', spec_value: '', name: '测试虚拟商品', type: 'data', mode: 'generate',
    content: '', enabled: 1, source_id: 0, strategy: 'reuse', expire_days: 7, remaining: 0, total: 0,
  }], () => {}], 13: [[virtualItem, shopItem], () => {}], 9: [{ showCards: true, tools: [] }, () => {}] },
  items: {
    1: ['items', () => {}],
    6: [[linked], () => {}],
    10: [[{ name: 's1', description: '技能一' }, { name: 's2', description: '技能二' }], () => {}],
    11: [[{ id: 'customer-service', name: '客服 Agent' }], () => {}],
    13: [[virtualItem, shopItem], () => {}],
    23: [[service], () => {}],
  },
  services: {
    1: ['services', () => {}],
    2: [status, () => {}],
    6: [[linked], () => {}],
    13: [[virtualItem], () => {}],
    23: [[service], () => {}],
    26: [{ service: null }, () => {}],
    9: [{ tools: [{ name: 'xianyu_list_chats', description: '列出会话' }] }, () => {}],
    12: [[{ provider: 'ydy-ds', id: 'deepseek-v4.1-flash', name: 'deepseek-v4.1-flash' }], () => {}],
  },
  'bind-dialog': {
    1: ['items', () => {}],
    6: [[linked], () => {}],
    13: [[virtualItem, shopItem], () => {}],
    23: [[service], () => {}],
    29: [virtualItem, () => {}],
  },
  'items+agent-dialog': {
    1: ['items', () => {}],
    6: [[linked], () => {}],
    10: [[{ name: 's1', description: '技能一' }], () => {}],
    11: [[{ id: 'customer-service', name: '客服 Agent' }], () => {}],
    13: [[virtualItem], () => {}],
    34: [null, () => {}],
    35: [{ item: virtualItem, current: linked, agentPreset: 'builtin' }, () => {}],
  },
  'order-detail': { 1: ['orders', () => {}], 32: ['5127944941190007915', () => {}] },
  'item-detail': { 1: ['items', () => {}], 33: [shopItem, () => {}] },
  'product-dialog': {
    1: ['items', () => {}],
    6: [[linked], () => {}],
    13: [[virtualItem, shopItem], () => {}],
    23: [[service], () => {}],
    34: [{ kind: 'item', itemId: virtualItem.item_id, title: virtualItem.title }, () => {}],
  },
  'publish-dialog': { 1: ['items', () => {}], 34: [{ kind: 'new' }, () => {}] },
  login: { 1: ['chat', () => {}], 40: [true, () => {}], 41: [{ state: 'waiting', qr: '' }, () => {}] },
  // 网盘页初始未授权状态；以及已授权且有一条网盘条目的映射表。
  netdisk: { 1: ['netdisk', () => {}] },
  'netdisk-authorized': {
    1: ['netdisk', () => {}],
    45: [{
      provider: 'quark', label: '夸克网盘',
      auth: { state: 'authorized', account: 'tester' },
      probe: { ok: true, version: '1.0' },
      providers: [{ id: 'quark', label: '夸克网盘', ok: true }],
      credentials: [],
    }, () => {}],
    52: ['quark', () => {}],
    55: [[
      { name: '资料包', path: '虚拟商品/资料包', isDir: true, size: 0, mapped: null },
      { name: '压缩包.zip', path: '虚拟商品/压缩包.zip', isDir: false, size: 1024, mapped: { itemId: '2095', itemTitle: '测试虚拟商品', provider: 'quark', path: '虚拟商品/压缩包.zip' } },
    ], () => {}],
  },
  settings: {
    1: ['settings', () => {}],
    9: [{ showCards: false, tools: [] }, () => {}],
    44: [[{
      id: 1, cid: 'c1', created_at: '2026-12-30 14:00:00', kind: 'ask_owner',
      buyer_nick: '买家A', buyer_text: '可以便宜点吗', detail: '议价需卖家确认',
    }], () => {}],
  },
  migrate: { 1: ['migrate', () => {}] },
}

function collectNodes(node, out = []) {
  if (node == null || typeof node === 'boolean') return out
  if (Array.isArray(node)) {
    for (const item of node) collectNodes(item, out)
    return out
  }
  if (typeof node === 'object') {
    out.push(node)
    if (node.props) collectNodes(node.props.children, out)
  }
  return out
}

function textOf(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node === 'object') return textOf(node.props && node.props.children)
  return ''
}

function findTestId(tree, id) {
  return collectNodes(tree).find((n) => n.props && n.props['data-testid'] === id)
}

function expect(cond, message) {
  if (!cond) throw new Error(message)
}

for (const [name, forced] of Object.entries(scenarios)) {
  stateCalls = 0
  overrides = forced
  try {
    const tree = main.component()
    const text = textOf(tree)

    if (name === 'home-authenticated') {
      expect(text.includes('遮天之痕'), '账号昵称没有解码成中文')
      expect(!text.includes('%E9%81%AE'), '界面上仍出现 URL 编码的昵称')
      const headerButtons = collectNodes(tree).filter((n) => n.type === 'button' && textOf(n))
      expect(!headerButtons.some((b) => textOf(b) === '扫码登录'), '已登录仍显示顶部「扫码登录」按钮')
      const select = collectNodes(tree).find((n) => n.type === 'select')
      expect(select && textOf(select).includes('遮天之痕（当前）'), '账号下拉没有显示解码后的当前账号')
      const nav = findTestId(tree, 'main-nav')
      expect(nav && nav.type === 'nav', '主导航不是可访问的 nav 元素')
      const navButtons = collectNodes(nav).filter((n) => n.type === 'button')
      expect(navButtons.length >= 6, '主导航按钮不全')
      expect(navButtons.every((b) => b.props.type === 'button'), '导航按钮缺少 type=button')
      expect(navButtons.filter((b) => b.props['aria-current'] === 'page').length === 1, '当前页面没有唯一 aria-current')
      const notice = findTestId(tree, 'notice-banner')
      expect(notice && notice.props.role === 'status', '提示条缺少 role=status')
      expect(collectNodes(notice).some((n) => n.type === 'button' && textOf(n) === '关闭'), '提示条没有关闭按钮')
    }

    if (name === 'home-logged-out') {
      expect(collectNodes(tree).some((n) => n.type === 'button' && textOf(n) === '扫码登录'),
        '未登录时缺少顶部「扫码登录」入口')
    }

    if (name === 'chat') {
      const header = findTestId(tree, 'chat-sidebar-header')
      expect(header, '找不到聊天侧栏头部')
      expect(header.props.style.flexDirection === 'column', '会话头部仍是单行挤压布局')
      expect(Array.isArray(header.props.children) && header.props.children.length === 2, '会话头部应为标题行 + 操作行')
      const actions = findTestId(tree, 'chat-sidebar-actions')
      expect(actions, '找不到聊天侧栏操作行')
      const actionButtons = collectNodes(actions).filter((n) => n.type === 'button')
      expect(actionButtons.length === 2, '待处理 / 只看待回复按钮不齐')
      expect(actionButtons.every((b) => b.props.style.whiteSpace === 'nowrap'), '操作按钮允许换行')
      expect(actionButtons.every((b) => b.props.style.flex === 1), '操作按钮没有等宽')
    }

    if (name === 'chat-handoff') {
      const actionTexts = collectNodes(tree).filter((n) => n.type === 'button' && textOf(n)).map(textOf)
      expect(actionTexts.includes('待处理(2)'), '待处理计数没有合并转人工与待回复会话')
      expect(actionTexts.includes('只看待回复(1)'), '待回复计数不对')
    }

    console.log(`ok  ${name}`)
  } catch (err) {
    console.log(`FAIL ${name}: ${err && err.stack ? err.stack.split('\n').slice(0, 4).join('\n') : err}`)
    process.exitCode = 1
  }
}
