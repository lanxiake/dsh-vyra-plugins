// 界面规范回归：登录态入口、账号昵称、侧栏布局、一次性提示和可访问性。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const CLIENT = readFileSync(`${ROOT}client.js`, 'utf8')
const PKG = JSON.parse(readFileSync(`${ROOT}package.json`, 'utf8'))

test('已登录不再显示扫码登录按钮；未登录 / 过期时才显示', () => {
  assert.match(CLIENT, /const showScanLogin = Boolean\(auth\) && !auth\.loading && auth\.valid !== true/)
  const i = CLIENT.indexOf("? h('button', { type: 'button', style: S.btn, onClick: openLogin }, '扫码登录')")
  assert.ok(i > 0, '找不到顶部扫码登录按钮')
  assert.match(CLIENT.slice(i - 240, i), /showScanLogin\s*$/, '扫码登录按钮没有按登录态条件渲染')
  assert.doesNotMatch(CLIENT, /^\s*h\('button', \{ style: S\.btn, onClick: openLogin \}, '扫码登录'\)/m,
    '仍存在无条件的扫码登录按钮')
})

test('账号昵称统一解码，不把 URL 编码直接显示给用户', () => {
  assert.match(CLIENT, /function decodeDisplayName\(value\)/)
  assert.match(CLIENT, /const authNick = decodeDisplayName\(auth && auth\.tracknick\)/)
  assert.match(CLIENT, /const label = decodeDisplayName\(a\.tracknick\) \|\| a\.unb/)
  assert.match(CLIENT, /\$\{authLabel\}（当前）/)
  assert.match(CLIENT, /setNotice\(`已切换到 \$\{decodeDisplayName\(target && target\.tracknick\) \|\| unb\}`\)/)
})

test('聊天侧栏头部改为两行布局，操作按钮等宽且不换行', () => {
  assert.match(CLIENT, /'data-testid': 'chat-sidebar-header',[\s\S]{0,120}flexDirection: 'column'/)
  assert.match(CLIENT, /'data-testid': 'chat-sidebar-actions', style: \{ display: 'flex', gap: '6px', minWidth: 0 \}/)
  assert.match(CLIENT, /gridTemplateColumns: 'minmax\(280px, 300px\) minmax\(0, 1fr\)'/)
  assert.match(CLIENT, /btn: \{[^}]*whiteSpace: 'nowrap'/)
  const chat = CLIENT.slice(CLIENT.indexOf('function ChatTab'), CLIENT.indexOf('// 左侧会话列表'))
  assert.ok(chat.length > 0)
  assert.match(chat, /flex: 1, padding: '4px 10px', fontSize: '12px', textAlign: 'center'/)
})

test('提示与错误横幅可关闭；切页清掉上一页的提示', () => {
  assert.match(CLIENT, /'data-testid': 'notice-banner', role: 'status'/)
  assert.match(CLIENT, /'data-testid': 'error-banner', role: 'alert'/)
  assert.match(CLIENT, /const navigate = \(next\) => \{[\s\S]*?setNotice\(''\)[\s\S]*?setError\(''\)[\s\S]*?setTab\(next\)/)
  assert.match(CLIENT, /onClick: \(\) => setNotice\(''\)/)
  assert.match(CLIENT, /onClick: \(\) => setError\(''\)/)
  assert.match(CLIENT, /onGo: navigate/)
})

test('主导航与实时开关使用原生可交互元素，当前页有 aria-current', () => {
  assert.match(CLIENT, /h\('nav', \{ 'data-testid': 'main-nav', style: \{ \.\.\.S\.tabs, flex: 'none' \}, 'aria-label': '功能导航' \}/)
  assert.match(CLIENT, /'aria-current': active \? 'page' : undefined/)
  assert.match(CLIENT, /appearance: 'none', font: 'inherit', whiteSpace: 'nowrap'/)
  assert.match(CLIENT, /h\('button', \{\s*\n\s*type: 'button',\s*\n\s*'aria-pressed': Boolean\(status\.watch\)/)
  assert.doesNotMatch(CLIENT, /role: 'button',\s*\n\s*title: status\.watchEnabled/)
})

test('bundle manifest 提供 main 入口，满足 dsh-dev 组合包规范', () => {
  assert.equal(PKG.type, 'module')
  assert.equal(PKG.main, 'index.js')
  assert.equal(PKG.dsh?.bundle?.patch, './cordis.patch.yml')
  assert.ok(PKG.files.includes('index.js'))
  assert.ok(PKG.files.includes('cordis.patch.yml'))
})
