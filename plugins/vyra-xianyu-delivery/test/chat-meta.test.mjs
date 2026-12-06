import test from 'node:test'
import assert from 'node:assert/strict'
import {
  chatLabel, derivePeerNick, derivePreview, isPlausibleNick, looksLikeSystemName,
} from '../lib/chat-meta.js'

const text = (uid, name, body) => ({
  send_user_id: uid,
  send_user_name: name,
  message: { contentType: 1, text: { text: body } },
})
const sys = (uid, name, type) => ({ send_user_id: uid, send_user_name: name, message: { contentType: type } })

test('system wordings are not treated as nicknames', () => {
  assert.equal(looksLikeSystemName('快给ta一个评价吧～'), true)
  assert.equal(looksLikeSystemName('买家已拍下，待付款'), true)
  assert.equal(looksLikeSystemName('交易消息'), true)
  assert.equal(looksLikeSystemName('[提示]'), true)
  assert.equal(looksLikeSystemName(''), true)
  assert.equal(looksLikeSystemName('健达卖家'), false)
})

test('peer nick comes from the buyer text message, not the system card', () => {
  // 复现 2026-11-30 的真实数据：系统卡片把昵称污染成「快给ta一个评价吧～」
  const messages = [
    text('2209968973133', '健达卖家', '可以接deepseek吗'),
    text('2221917494599', 'x***7', '可以的'),
    sys('2209968973133', '买家已拍下，待付款', 26),
    sys('2209968973133', '快给ta一个评价吧～', 25),
  ]
  assert.equal(derivePeerNick(messages, '2221917494599'), '健达卖家')
})

test('falls back to the tip message when the session has no text at all', () => {
  // 纯订单卡片会话（只有 26/14），提示类 14 上的名字才是真昵称。
  const messages = [
    sys('1654370219', '买家已拍下，待付款', 26),
    sys('1654370219', '等待你发货', 26),
    sys('1654370219', 'tbNick_f8cxm', 14),
    sys('1654370219', '快给ta一个评价吧～', 25),
  ]
  assert.equal(derivePeerNick(messages, '2221917494599'), 'tbNick_f8cxm')
})

test('order cards never supply a system copy as a nickname', () => {
  // 26 卡片上的 send_user_name 常常是系统文案，那几种必须挡住。
  const messages = [sys('B1', '买家已拍下，待付款', 26), sys('B1', '交易消息', 26)]
  assert.equal(derivePeerNick(messages, 'SELF'), '')
})

test('falls back to empty when there is no usable text message', () => {
  const messages = [sys('1654370219', '等待你发货', 26), sys('1654370219', '快给ta一个评价吧～', 25)]
  assert.equal(derivePeerNick(messages, '2221917494599'), '')
})

test('own messages are never used as the peer name', () => {
  const messages = [text('2221917494599', 'x***7', '你好'), sys('1654370219', '交易消息', 26)]
  assert.equal(derivePeerNick(messages, '2221917494599'), '')
})

test('latest buyer text wins', () => {
  const messages = [text('B1', '旧名字', 'a'), text('B1', '新名字', 'b')]
  assert.equal(derivePeerNick(messages, 'SELF'), '新名字')
})

test('system copy in a type-25 text is not used as the preview', () => {
  // 真实数据：评价邀请挂在 contentType=25 的 text 里，不是 send_user_name。
  const invite = { send_user_id: 'B1', send_user_name: '快给ta一个评价吧～', message: { contentType: 25, text: { text: '快给ta一个评价吧～' } } }
  const normal = text('B1', '买家', '老板在吗')
  // 数组是时间正序，函数从后往前找：最后一条是系统邀请时，要跳过它取上一条正常消息。
  assert.equal(derivePreview([invite, normal], ''), '老板在吗')
  // 只有系统邀请时，显示类型标签而不是那句文案。
  assert.equal(derivePreview([invite], ''), '[交易提醒]')
})

test('preview prefers the newest readable line', () => {
  assert.equal(derivePreview([text('B1', '买家', '在吗  老板')], 'fallback'), '在吗 老板')
  assert.equal(derivePreview([sys('B1', 'x', 25)], 'fallback'), '[交易提醒]')
  assert.equal(derivePreview([sys('B1', 'x', 26)], 'fallback'), '[订单卡片]')
  assert.equal(derivePreview([sys('B1', 'x', 99)], 'fallback'), 'fallback')
})

test('preview reads the card title when the message has one', () => {
  const card = {
    message: {
      contentType: 26,
      dxCard: { item: { main: { exContent: { title: '我已付款，等待你发货' } } } },
    },
  }
  assert.equal(derivePreview([card], ''), '我已付款，等待你发货')
})

// ---- 2026-12-03：面板里一半会话叫「买家 1500」「买家 9」，要显示真名 ----

test('item category names are never taken as nicknames', () => {
  // 平台把商品类目塞进会话扩展：不同买家全叫「软件/网站开发」「其他闲置」。
  assert.equal(isPlausibleNick('软件/网站开发'), false)
  assert.equal(isPlausibleNick('其他闲置'), false)
  assert.equal(isPlausibleNick('数码/手机'), false)
  // 商品标题也不能当昵称
  assert.equal(isPlausibleNick('vx聊天记录通讯录导出wx文件导出分析', 'vx聊天记录通讯录导出wx文件导出分析'), false)
  // 真名照旧放行
  assert.equal(isPlausibleNick('飞跃彼得堡'), true)
  assert.equal(isPlausibleNick('Kk'), true)
  assert.equal(isPlausibleNick('x***3'), true) // 平台脱敏名也比类目有用
  assert.equal(isPlausibleNick('1500'), false)
})

test('more system copy is filtered out of nicknames', () => {
  for (const name of ['你有一条新消息', 'AI搜索', '闲鱼无忧卖', '鱼卖卖', '买家已确认收货，交易成功', 'AGENT回复了一条新消息', '我完成了评价']) {
    assert.equal(looksLikeSystemName(name), true, `${name} 不该被当昵称`)
  }
})

test('a real name carried by an order card is still found', () => {
  // 真实数据（会话 68928125858）：这个买家一句话都没说过，
  // 昵称只在 contentType=26 的卡片上——旧规则「26 一律不看」于是只剩 userId 兜底。
  const messages = [
    sys('2216590098030', '交易消息', 14),
    sys('2216590098030', '飞跃彼得堡', 26),
    sys('2221917494599', 'x***7', 26),
  ]
  assert.equal(derivePeerNick(messages, '2221917494599'), '飞跃彼得堡')
})

test('a tip message (14) supplies the nickname when the session has no text', () => {
  // 真实数据（会话 69874882789）
  const messages = [
    sys('2838175574', '买家已拍下，待付款', 26),
    sys('2838175574', '等待你发货', 26),
    sys('2838175574', '菜市场生猛的柿子', 14),
  ]
  assert.equal(derivePeerNick(messages, '2221917494599'), '菜市场生猛的柿子')
})

test('a text message still wins over a card nickname', () => {
  const messages = [
    text('B1', '健达卖家', '可以接deepseek吗'),
    sys('B1', '飞跃彼得堡', 26),
  ]
  assert.equal(derivePeerNick(messages, 'SELF'), '健达卖家')
})

test('chat label never falls back to "买家 <id>"', () => {
  // 系统会话：显示类型名，而不是「买家 1500」「买家 9」「买家 69」。
  assert.equal(chatLabel({ peer_nick: '', peer_user_id: '1500', session_type: 25 }), '评价消息')
  assert.equal(chatLabel({ peer_nick: '', peer_user_id: '9', session_type: 23 }), '热门活动')
  assert.equal(chatLabel({ peer_nick: '', peer_user_id: '69', session_type: 23 }), '热门活动')
  assert.equal(chatLabel({ peer_nick: '', peer_user_id: '2000', session_type: 62 }), '交易消息')
  assert.equal(chatLabel({ peer_nick: '', peer_user_id: '7', session_type: 99 }), '系统通知')
  // 真买家但名字未知：中性名字，不甩 ID。
  assert.equal(chatLabel({ peer_nick: '', peer_user_id: '2216590098030', session_type: 0 }), '闲鱼买家')
  // 有真名就用真名；脏名字（类目）不算。
  assert.equal(chatLabel({ peer_nick: '飞跃彼得堡', peer_user_id: '1', session_type: 0 }), '飞跃彼得堡')
  assert.equal(chatLabel({ peer_nick: '软件/网站开发', peer_user_id: '1', session_type: 0 }), '闲鱼买家')
  // 官方号自己的名字照常显示（闲鱼 App 里也叫这个）
  assert.equal(chatLabel({ peer_nick: '闲鱼无忧卖', peer_user_id: '1', session_type: 0 }), '闲鱼无忧卖')
  // 动作文案一个都不显示
  assert.equal(chatLabel({ peer_nick: '你有一条新消息', peer_user_id: '1', session_type: 0 }), '闲鱼买家')
  assert.equal(chatLabel({ peer_nick: '快给ta一个评价吧～', peer_user_id: '1', session_type: 0 }), '闲鱼买家')
})
