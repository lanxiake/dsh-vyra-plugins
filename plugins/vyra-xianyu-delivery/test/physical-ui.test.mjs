// 实物优先改版的界面契约：防止后续改动把首页、导航、通知/待处理入口改回旧结构。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const CLIENT = readFileSync(`${ROOT}client.js`, 'utf8')
const INDEX = readFileSync(`${ROOT}index.js`, 'utf8')

test('商品是默认首页，且不再自动跳去聊天或开始使用', () => {
  assert.match(CLIENT, /const \[tab, setTab\] = useState\('items'\)/)
  assert.doesNotMatch(CLIENT, /const autoJumped = useRef/)
  assert.doesNotMatch(CLIENT, /ck\.cardCount > 0/)
})

test('一级导航补齐商品 / 聊天 / 订单查询 / 客服 / 网盘 / 卡券(可显隐) / 通知 / 待人工 / 发货记录 / 设置', () => {
  assert.match(CLIENT, /\['items', 'chat', 'orders', 'services', 'netdisk',\s*\n\s*\.\.\.\(settings && settings\.showCards \? \['cards'\] : \[\]\),\s*\n\s*'notify', 'pending', 'deliveries', 'settings'\]\.map/)
  const navAt = CLIENT.indexOf("['items', 'chat', 'orders'")
  const nav = CLIENT.slice(navAt, navAt + 800)
  assert.match(nav, /items: '商品'/)
  assert.match(nav, /orders: '订单查询'/)
  assert.match(nav, /notify: '通知'/)
  assert.match(nav, /pending: '待人工'/)
  assert.match(nav, /deliveries: '发货记录'/)
})

test('通知 / 待人工 / 发货记录 恢复一级入口并渲染对应组件', () => {
  assert.match(CLIENT, /function SettingsTab/)
  assert.match(CLIENT, /显示卡券管理/)
  assert.match(CLIENT, /h\(NotifyTab, \{ onNotice \}\)/)
  assert.match(CLIENT, /待处理 \/ 转人工/)
  assert.match(CLIENT, /打开会话/)
  assert.match(CLIENT, /标记已处理/)
  assert.match(CLIENT, /tab === 'notify' \? h\(NotifyTab, \{ onNotice: setNotice \}\) : null/)
  assert.match(CLIENT, /tab === 'pending' \? h\(PendingTab, \{ onNotice: setNotice \}\) : null/)
  assert.match(CLIENT, /tab === 'deliveries' \? h\(DeliveriesTab, \{/)
})

test('订单页只保留平台状态，说明需要去闲鱼 App 发货', () => {
  const seg = CLIENT.slice(CLIENT.indexOf('function OrdersTab'), CLIENT.indexOf('// 卡券页'))
  assert.match(seg, /renderPlatformStatus/)
  assert.match(seg, /这里只查询订单和平台状态，不发货、不改订单/)
  assert.doesNotMatch(seg, /h\('span', null, '发货状态'\)/)
})

test('商品详情区分实物/虚拟，实物不显示 AI 绑定；健康项按类型重做', () => {
  assert.match(CLIENT, /'商品类型'/)
  assert.match(CLIENT, /实物商品（人工聊天 \/ 闲鱼 App 发货）/)
  assert.match(CLIENT, /虚拟商品（可用网盘 \/ 卡券 \/ AI）/)
  assert.match(CLIENT, /cfg\.goodsType === 'virtual' \? h\('div'/)
  assert.match(CLIENT, /商品资料已填写（人工回复时可直接查用）/)
  assert.doesNotMatch(CLIENT, /有可用卡券（下单能自动发货）/)
})

test('商品卡片不显示完成标签，只有缺项才出现提示', () => {
  assert.doesNotMatch(CLIENT, /资料齐全|发货就绪/)
  assert.doesNotMatch(CLIENT, /'发货已配置'|'资料已填写'/)
  assert.doesNotMatch(CLIENT, /'本地还有配置，平台上没了'/)
  assert.match(CLIENT, /r\.health && r\.health\.level !== 'g'[\s\S]{0,1200}`缺 \$\{/)
  assert.match(CLIENT, /r\.health && r\.health\.level !== 'g'[\s\S]{0,1200}style: S\.tag\('warn'\)/)
})

test('界面接入新的后端能力', () => {
  for (const op of ['setAutoReply', 'handoffTasks', 'netdiskVirtualList', 'mapVirtualAsset', 'unmapVirtualAsset']) {
    assert.ok(INDEX.includes(`case '${op}'`), `缺少 op: ${op}`)
  }
  assert.match(CLIENT, /op: 'netdiskVirtualList'/)
  assert.match(CLIENT, /op: 'mapVirtualAsset'/)
  assert.match(CLIENT, /op: 'setAutoReply'/)
  assert.match(CLIENT, /op: 'handoffTasks'/)
})
