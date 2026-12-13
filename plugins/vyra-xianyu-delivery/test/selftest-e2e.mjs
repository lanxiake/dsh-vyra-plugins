// 端到端自测：用生产库的**副本**跑，不碰线上数据、不发任何真实消息。
//
// 覆盖这次改动的每一条：
//   1. 老库迁移（card_sources 唯一键加 provider）后数据完整
//   2. 同一商品同时挂夸克 + 百度
//   3. Agent 能看到两家并为指定 provider 取链接（工具层）
//   4. 会话命名【客服名】买家昵称
//   5. 系统会话被忽略、不入库
//   6. 商品绑定校验：无订单不拿历史卡片乱答
//   7. 发货按来源自己的 provider 选网盘
import { copyFileSync, existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const base = process.argv[2] // 插件根目录
const prodDb = process.argv[3] // 生产库路径（只读复制）

let pass = 0
let fail = 0
const failures = []
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { pass += 1; console.log('  ✔ ' + name) })
    .catch((e) => { fail += 1; failures.push(name + ' :: ' + (e?.message || e)); console.log('  ✖ ' + name + ' -> ' + (e?.message || e)) })
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assert failed') }
function eq(a, b, msg) { if (String(a) !== String(b)) throw new Error(`${msg || 'not equal'}: ${a} != ${b}`) }

const imp = (rel) => import(pathToFileURL(join(base, rel)).href)

const { createStore } = await imp('lib/db.js')
const { isNoiseSession } = await imp('lib/chat-sync.js')
const { sessionTitleFor } = await imp('lib/ai.js')
const { createProvider, PROVIDERS } = await imp('lib/netdisk/index.js')

const work = mkdtempSync(join(tmpdir(), 'xy-selftest-'))
const dbPath = join(work, 'data.sqlite')
if (prodDb && existsSync(prodDb)) copyFileSync(prodDb, dbPath)

console.log('=== 1. 老库迁移 ===')
let store
await check('createStore 能在真实库副本上启动（上次就是这里崩的）', () => {
  store = createStore(dbPath)
  assert(store, 'no store')
})
await check('原有网盘来源全部保留', () => {
  const rows = store.listCardSources('2221917494599')
  assert(rows.length >= 2, '来源少于 2 条：' + rows.length)
})
await check('迁移后唯一键已含 provider', () => {
  const { DatabaseSync } = store.__raw ? { DatabaseSync: null } : {}
  // 直接用 store 行为验证：同商品两家都能写进去
  const a = store.upsertCardSource({ accountId: 'accX', itemId: 'IT1', specValue: '', provider: 'quark', path: 'q.zip' })
  const b = store.upsertCardSource({ accountId: 'accX', itemId: 'IT1', specValue: '', provider: 'baidu', path: 'b.zip' })
  assert(a && b, '两条都该写入成功')
})

console.log('=== 2. 同商品双网盘 ===')
await check('夸克与百度并存', () => {
  const rows = store.listCardSourcesForItem('IT1', 'accX')
  const provs = rows.map((r) => r.provider).sort().join(',')
  eq(provs, 'baidu,quark', '应同时有 baidu 与 quark')
})
await check('重复 upsert 同一家是更新而不是新增', () => {
  store.upsertCardSource({ accountId: 'accX', itemId: 'IT1', specValue: '', provider: 'quark', path: 'q2.zip' })
  const rows = store.listCardSourcesForItem('IT1', 'accX')
  eq(rows.length, 2, '仍是两条')
  const q = rows.find((r) => r.provider === 'quark')
  eq(q.path, 'q2.zip', '路径被更新')
})
await check('按 provider 分别取到各自路径', () => {
  eq(store.getCardSourceBySpec('IT1', '', 'accX', 'quark').path, 'q2.zip')
  eq(store.getCardSourceBySpec('IT1', '', 'accX', 'baidu').path, 'b.zip')
})
await check('不存在的 provider 返回 null 而不是取错', () => {
  const r = store.getCardSourceBySpec('IT1', '', 'accX', 'nosuch')
  assert(r == null, '不该返回别的网盘的记录')
})

console.log('=== 3. 网盘 provider 接口 ===')
await check('工厂能造出夸克与百度', () => {
  for (const id of PROVIDERS) {
    const p = createProvider(id)
    eq(p.id, id)
    for (const m of ['probe', 'authState', 'login', 'list', 'resolve', 'share', 'verify', 'info']) {
      eq(typeof p[m], 'function', `${id} 缺 ${m}`)
    }
  }
})
await check('百度路径按 /apps/bdpan 相对解析', async () => {
  const b = createProvider('baidu')
  // 面板里可能填这几种写法，解析结果必须一致（都是相对 /apps/bdpan）。
  const want = '开源项目资源/素材/x.zip'
  for (const input of ['开源项目资源/素材/x.zip', '/开源项目资源/素材/x.zip', '/apps/bdpan/开源项目资源/素材/x.zip']) {
    const t = await b.resolve(input)
    eq(t.path, want, `${input} 解析错误`)
  }
})
await check('百度授权状态能被正确识别（不依赖固定登录态）', async () => {
  const b = createProvider('baidu')
  const a = await b.authState()
  // 这台机器可能已授权也可能没有，两种都合法；关键是状态值必须落在已知集合里，
  // 不能把「未登录」和「已登录」搞混（曾经把 whoami 的 exit 0 当已登录）。
  const allowed = ['authorized', 'unauthorized', 'unknown']
  assert(allowed.includes(a.state), `状态值不合法：${a.state}`)
  // 再独立核一次 bdpan 自己的说法，两者必须一致。
  const probe = await b.probe()
  if (typeof probe?.authenticated === 'boolean') {
    const expect = probe.authenticated ? 'authorized' : 'unauthorized'
    eq(a.state, expect, 'authState 与 whoami.authenticated 不一致')
  }
})

console.log('=== 4. 会话命名 ===')
await check('格式为【客服】昵称', () => {
  eq(sessionTitleFor({ name: '大肥鱼表情包' }, '东南有菊名溯之'), '【大肥鱼表情包】东南有菊名溯之')
})
await check('昵称不截断', () => {
  const long = '这是一个非常非常长的买家昵称用来验证不截断'
  eq(sessionTitleFor({ name: '客服' }, long), `【客服】${long}`)
})
await check('无昵称时用买家+后四位，不用长 ID', () => {
  const t = sessionTitleFor({ name: '客服' }, '', '2441379382')
  eq(t, '【客服】买家9382')
  assert(!/2441379382/.test(t), '不该出现完整 ID')
})
await check('没有客服名时只写买家', () => {
  eq(sessionTitleFor({ name: '' }, '张三'), '张三')
})

console.log('=== 5. 系统会话过滤 ===')
await check('平台推广号被判为噪音', () => {
  for (const n of ['闲鱼无忧卖', '闲鱼小助手', '客服小蜜', '通知消息', '系统消息']) {
    assert(isNoiseSession({ peer_nick: n, session_type: 0 }), n + ' 应被忽略')
  }
})
await check('真实买家不被误判', () => {
  for (const n of ['东南有菊名溯之', '画***仙', '健达卖家', '展GG~']) {
    assert(!isNoiseSession({ peer_nick: n, session_type: 0 }), n + ' 不该被忽略')
  }
})
await check('昵称为空不算系统会话（真实买家首登无昵称）', () => {
  assert(!isNoiseSession({ peer_nick: '', session_type: 0 }), '空昵称不该直接判噪音')
})
await check('系统会话类型仍被拦截', () => {
  assert(isNoiseSession({ peer_nick: '某人', session_type: 6 }), 'type 6 应拦')
  assert(isNoiseSession(null), 'null 应拦')
})

console.log('=== 6. 商品绑定校验 ===')
const indexSrc = await (await import('node:fs/promises')).readFile(join(base, 'index.js'), 'utf8')
await check('pickVerifiedItemId 存在且在 replyToBuyer 中使用', () => {
  assert(/function pickVerifiedItemId/.test(indexSrc), '缺函数')
  assert(/pickVerifiedItemId\(cid, itemId, meta\.send_user_id, history\)/.test(indexSrc), '未在校验点使用')
})
await check('无订单且无绑定商品时不猜（返回空）', () => {
  assert(/return \{ itemId: '', source: 'none' \}/.test(indexSrc), '应返回空而不是历史卡片')
})
await check('会话有 item_id 时直接采信', () => {
  assert(/return \{ itemId: declared, source: 'declared' \}/.test(indexSrc), '缺 declared 分支')
})

console.log('=== 7. 发货按来源自己的 provider ===')
const dispatchSrc = await (await import('node:fs/promises')).readFile(join(base, 'lib', 'dispatch.js'), 'utf8')
await check('dispatch 把 provider 传给 links.obtain', () => {
  assert(/const provider = String\(card\.source_provider \|\| fallbackSource\?\.provider/.test(dispatchSrc), '未取来源 provider')
  assert(/provider,\n\s+strategy/.test(dispatchSrc) || /provider,/.test(dispatchSrc), '未传入 obtain')
})
await check('generateContent 先判 mode 再判 path', () => {
  // 只认代码行，注释里也出现 path_required 字样，不能拿第一个匹配当准。
  const codeOnly = dispatchSrc
    .split('\n')
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join('\n')
  const iMode = codeOnly.indexOf("if (card.mode !== 'generate')")
  const iPath = codeOnly.indexOf("throw Object.assign(new Error('path_required')")
  assert(iMode >= 0, '找不到 mode 判断')
  assert(iPath >= 0, '找不到 path_required 抛错')
  assert(iMode < iPath, '顺序不对：非 generate 卡券不该被网盘路径拦住')
})

console.log('=== 8. 回复不会串会话 ===')
await check('sendRich 调用带 cid', () => {
  assert(/im\.sendRich\(\{ cid: String\(cid\),/.test(indexSrc), 'sendRich 没带 cid')
})
await check('worker.py 有 cid 时不重建会话', async () => {
  const { readFile } = await import('node:fs/promises')
  const py = await readFile(join(base, 'vendor', 'worker.py'), 'utf8')
  assert(/has_cid = cid not in \("", "0"\)/.test(py), '缺 has_cid 判断')
  assert(/if item_id and not has_cid:/.test(py), '仍会无条件 create_chat')
})

console.log('=== 9. 试运行不发消息 ===')
await check('replySuspended 闸门存在且 pollChats 受控', () => {
  assert(/let replySuspended = false/.test(indexSrc), '缺闸门变量')
  assert(/reply: !replySuspended/.test(indexSrc), 'pollChats 未受控')
  assert(/reply: false/.test(indexSrc), '手动刷新未强制不回复')
})

console.log('')
console.log(`结果：pass=${pass} fail=${fail}`)
if (failures.length) {
  console.log('失败项：')
  for (const f of failures) console.log('  - ' + f)
  process.exit(1)
}
