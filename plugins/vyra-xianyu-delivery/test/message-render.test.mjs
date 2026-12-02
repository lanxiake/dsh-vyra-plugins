// 消息渲染回归：用真实库里出现过的 raw 结构，断言「该显示的正文没有变成[暂不支持]」。
// 跑法：node test/message-render.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

globalThis.window = { __ModuleLoader__: { load(def) { globalThis.__def = def } } }
await import(new URL('../client.js', import.meta.url))

const def = globalThis.__def
const renders = []

function createElement(type, props, ...children) {
  const merged = { ...(props || {}) }
  if (children.length) merged.children = children.length === 1 ? children[0] : children
  // 记录文本节点，方便断言「到底渲染出了什么字」
  if (typeof type === 'string' && merged.children !== undefined) {
    const flat = Array.isArray(merged.children) ? merged.children : [merged.children]
    for (const c of flat) if (typeof c === 'string') renders.push(c)
  }
  if (typeof type === 'function') return type(merged)
  return { type, props: merged }
}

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

let main
mod.apply({
  slots: {
    inject: (_n, cb) => cb(),
    register: (config, component) => {
      if (config.name === 'main') main = { config, component }
      return { dispose() {} }
    },
  },
})

const CHAT = { session_id: 'c1', peer_nick: '买家', peer_user_id: '1', last_msg: '', ts: Date.now() }

/** 把一条消息过一遍聊天页渲染，返回渲染出来的全部文本。 */
function renderMessage(rawMessage) {
  renders.length = 0
  stateCalls = 0
  overrides = {
    1: ['chat', () => {}],
    14: [[CHAT], () => {}],
    15: [CHAT, () => {}],
    16: [[rawMessage], () => {}],
  }
  main.component()
  return renders.join(' ')
}

/** 构造一条「IM 直出」的消息（history 走 IM 时是这个形状：message 内嵌）。 */
function imMessage(raw) {
  return { message_id: 'X', created_at: Date.now(), send_user_id: 'B1', send_user_name: '买家', message: raw }
}

/** 构造一条「数据库行」（history 走 db 时是这个形状：raw 是 JSON 字符串，没有 message）。 */
function dbMessage(raw, extra = {}) {
  return {
    message_id: 'X', cid: 'c1', created_at: Date.now(),
    send_user_id: 'B1', send_user_name: '买家',
    content_type: Number(raw.contentType) || 0,
    text: String(raw?.text?.text || ''),
    raw: JSON.stringify(raw),
    fromDb: true,
    ...extra,
  }
}

test('普通文字消息渲染出正文', () => {
  const out = renderMessage(imMessage({ contentType: 1, text: { text: '之前的手机坏了，可以恢复吗？' } }))
  assert.match(out, /之前的手机坏了/, '文字消息必须显示正文')
  assert.doesNotMatch(out, /暂不支持/)
})

test('数据库行也能渲染出文字正文', () => {
  // history 默认走本地库，返回的是「行」而不是内嵌 message。
  // 只认 m.message 会让库里回来的每条消息都变成 [暂不支持]——这正是现场症状。
  const out = renderMessage(dbMessage({ contentType: 1, text: { text: '库里的买家消息' } }))
  assert.match(out, /库里的买家消息/, '数据库行必须能渲染出正文')
  assert.doesNotMatch(out, /暂不支持/)
})

test('图片消息渲染出图片而不是[暂不支持]', () => {
  const out = renderMessage(imMessage({
    contentType: 2,
    image: { pics: [{ height: 600, type: 0, url: 'https://img.alicdn.com/bao/uploaded/i4/x.jpg', width: 600 }] },
  }))
  // 真实的图片结构是 image.pics[]，旧代码只认 image.picUrl / image.url，于是判成不支持。
  assert.doesNotMatch(out, /暂不支持/, '图片消息不该显示[暂不支持]')
})

test('数据库行里的图片也能渲染', () => {
  const out = renderMessage(dbMessage({
    contentType: 2,
    image: { pics: [{ url: 'https://img.alicdn.com/bao/uploaded/i4/y.jpg' }] },
  }))
  assert.doesNotMatch(out, /暂不支持/, '库里的图片消息不该显示[暂不支持]')
})

test('正文为空的文字消息给出可读说明，而不是类型号', () => {
  const out = renderMessage(imMessage({ text: { extension: {}, content: '' }, contentType: 1 }))
  assert.doesNotMatch(out, /暂不支持的消息类型 1/, '不该把类型号甩给用户')
  assert.match(out, /\[|撤|空|图片|表情|消息/, '应给出人能看懂的说明')
})

test('文本卡片（contentType=6）渲染出卡片文字', () => {
  const out = renderMessage(imMessage({
    contentType: 6,
    textCard: { content: '<strong>等待买家48小时内查看并确认报告</strong>', title: '系统通知' },
  }))
  assert.doesNotMatch(out, /暂不支持/)
  assert.match(out, /等待买家48小时内查看并确认报告|系统通知/)
})
