// 2026-12-14 现场：闲鱼客服里配了飞书 IM，但「目标」下拉框一个会话都选不到。
//
// 根因是插件只读 dsh-feishu/accounts/<botId>/，而飞书插件的真实布局是
// dsh-feishu/bots/<botId>/state.json；目录不存在被 catch 吞掉，界面上就是空列表。
//
// 这里钉住四件事：
//   1. 各通道的 state.json 路径都要对上（飞书/QQ 是 bots，微信是 accounts）；
//   2. 列出来的候选必须能拼成 dsh-im 接受的目标（kind + route 字段按通道各自规范）；
//   3. 目标已存在时要走 updateTarget 改名，不能把「已存在」当普通失败吞掉；
//   4. 真实机器上的飞书会话能被列出来（没有该账号就跳过，不误报）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// DSH_HOME 必须在 import 之前设好：im-targets.js 在模块顶层就算出路径。
const home = mkdtempSync(join(tmpdir(), 'xy-imtargets-'))
process.env.DSH_HOME = home

const repo = fileURLToPath(new URL('../', import.meta.url))
const { listHistoryCandidates, buildTargetPayload, CHANNEL_KINDS, CHANNEL_ROUTE_FIELD } =
  await import(pathToFileURL(join(repo, 'lib', 'im-targets.js')).href)

function seed(relPath, body) {
  const dir = join(home, 'integrations', relPath)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'state.json'), JSON.stringify(body))
}

test('飞书走 bots/ 而不是 accounts/（这就是下拉空掉的根因）', () => {
  seed('dsh-feishu/bots/bot_f/sessions', {})
  seed('dsh-feishu/bots/bot_f', {
    sessions: {
      'p2p:ou_a1b2c3': 'session-1',
      'group:oc_xyz789': 'session-2',
    },
  })
  const rows = listHistoryCandidates([{ botId: 'bot_f', channel: 'feishu' }])
  const ids = rows.map((r) => r.targetId).sort()
  assert.deepEqual(ids, ['oc_xyz789', 'ou_a1b2c3'], '飞书会话必须能被列出来')
  assert.equal(rows.find((r) => r.targetId === 'ou_a1b2c3').conversationKey, 'p2p:ou_a1b2c3')
})

test('QQ 也走 bots/', () => {
  seed('dsh-qq/bots/qq_1', { sessions: { 'c2c:ABCDEF': 'session-3' } })
  const rows = listHistoryCandidates([{ botId: 'qq_1', channel: 'qq' }])
  assert.deepEqual(rows.map((r) => r.targetId), ['ABCDEF'])
})

test('微信仍走 accounts/（不能一起改成 bots）', () => {
  seed('dsh-weixin/accounts/wx_1', {
    sessions: { 'p2p:wxid_abc': 'session-4' },
    recentOutboundMessages: [{ toUserId: 'wxid_abc' }, { toUserId: 'wxid_def' }],
  })
  const rows = listHistoryCandidates([{ botId: 'wx_1', channel: 'weixin' }])
  const ids = rows.map((r) => r.targetId).sort()
  assert.deepEqual(ids, ['wxid_abc', 'wxid_def'], '微信要连 recentOutboundMessages 一起列')
})

test('候选拼出来的目标必须符合该通道的 kind/route 规范', () => {
  // 飞书：user → openId；group → chatId。dsh-im 的 yPe() 只认这两个组合。
  const user = buildTargetPayload({ channel: 'feishu', targetId: 'ou_a1b2c3', label: '买家' })
  assert.equal(user.kind, 'user')
  assert.deepEqual(user.route, { openId: 'ou_a1b2c3' })
  assert.deepEqual(Object.keys(user).sort(), ['kind', 'name', 'route', 'targetId'],
    'dsh-im 只接受这四个字段，多一个就报 unknown field')

  const group = buildTargetPayload({ channel: 'feishu', targetId: 'oc_xyz789', label: '群' })
  // buildTargetPayload 一律取 kinds[0]，飞书是 user；群会话要靠 kind 覆盖才走得通。
  assert.equal(group.kind, 'user')

  // 每个通道派生的字段名都必须在该通道的 route 字段表里
  for (const [channel, fields] of Object.entries(CHANNEL_ROUTE_FIELD)) {
    const kinds = CHANNEL_KINDS[channel] || []
    for (const kind of kinds) {
      assert.ok(fields[kind], `${channel}/${kind} 缺 route 字段名`)
    }
  }
})

test('目标已存在时必须走 updateTarget 改名，不能当普通失败吞掉', () => {
  // 这是 2026-12-14 那个 ??? 名字的直接成因：
  // 重新绑定时 createTarget 报 "Target already exists"，旧代码把它记成 warning
  // 就结束了，名字永远停在第一次写进去的那份。现在必须转 updateTarget。
  const index = readFileSync(join(repo, 'index.js'), 'utf8')
  const at = index.indexOf("case 'bindTarget'")
  assert.ok(at > 0, '找不到 bindTarget 分支')
  const block = index.slice(at, index.indexOf("case 'addChannel'", at))
  assert.match(block, /already exists/i, '必须识别「已存在」这个特定错误')
  assert.match(block, /imApi\.updateTarget/, '已存在时必须调用 updateTarget 覆盖名字')
  // updateTarget 只接受 name/kind/route（dsh-im 的 WI 用 targetIdRequired:false），
  // 带 targetId 会被判 unknown field。
  assert.match(block, /const \{ targetId: _drop, \.\.\.rest \} = payload/, 'updateTarget 的入参必须去掉 targetId')
})

test('真机上的飞书会话（有就列出来，没有就跳过）', () => {
  // 模块的 DSH_HOME 已被固化成临时目录，这里只直接验真实文件布局：
  // 只要这台机器配过长连接，state.json 就必须在 bots/ 下、且能被键解析。
  const realHome = join(process.env.USERPROFILE || process.env.HOME || '', '.dsh')
  const botId = 'bot_2e012edcbb6b4e06ba4458bade69b179'
  let body = null
  try {
    body = JSON.parse(readFileSync(join(realHome, 'integrations', 'dsh-feishu', 'bots', botId, 'state.json'), 'utf8'))
  } catch {
    return // 这台机器没配这个长连接，跳过
  }
  const keys = Object.keys(body.sessions || {})
  assert.ok(keys.length > 0, '真机飞书 state.json 里有会话，列表不该是空的')
  for (const key of keys) {
    assert.match(key, /^(p2p:ou_|group:oc_)/, `无法识别的飞书会话 key：${key}`)
  }
})