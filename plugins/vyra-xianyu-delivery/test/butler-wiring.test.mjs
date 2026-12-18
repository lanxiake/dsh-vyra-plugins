// 管家浮窗的宿主契约。
//
// 这几条防的是「静默降级」——改坏了不报错，只在界面上表现为：
//   · 浮窗空白（没有 SessionProvider）
//   · 发出去的话进了空气（没有 session 引用）
//   · 模式选择器里显示「加载失败」（预设里有一行起不来）
// 三种都不会让任何测试变红，除非专门盯。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8')

const results = []
const check = (name, fn) => {
  try { fn(); results.push([true, name]) } catch (err) { results.push([false, name, err?.message || err]) }
}

check('main 声明了 session 子座位', () => {
  // ui-renderer 的 standardKit：children 里有任何一个 scope !== 'root' 才塞 SessionProvider。
  // 少了 scope，props 里就没有 SessionProvider，浮窗只能退化成一句「嵌不了输入框」。
  assert.match(client, /children:\s*\{\s*'xianyu-delivery\.butler':\s*\{\s*kind:\s*'single',\s*scope:\s*'session'\s*\}\s*\}/)
})

check('shell.overlay 座位只登记不渲染', () => {
  assert.match(client, /name:\s*'shell\.overlay'/)
  assert.match(client, /name: 'shell\.overlay', id: 'xianyu-delivery-butler' \}, \(\) => null\)/)
})

check('会话引用走 retain，不是 id 字符串', () => {
  // SessionProvider 的 session prop 要的是 SessionReference；
  // 传 id 字符串会当成 `props.session` 存在但类型不对，静默渲染空。
  assert.match(client, /sessions\.retain\(/)
  assert.match(client, /session:\s*reference/)
})

check('没就绪时根本不渲染 SessionProvider（省略 session 会继承外层会话）', () => {
  // 这条是「打开浮窗显示的是我最近打开的会话」的根因，别改回「省略就对了」。
  //
  // SessionProvider 的源码是 `const explicit = Object.hasOwn(props, 'session')`：
  //   · 传 session: null → explicit 为真，bindingSource(null) → absent，渲染空会话
  //   · **省略**这个键  → explicit 为假，它**继承外层作用域**，就是当前打开的那条会话
  //
  // 所以「先渲染一帧、等 retain 好了再传」是错的：那一帧显示的是别人的对话。
  // 正确做法：没拿到 reference / 没 ready，就**根本不渲染** SessionProvider。
  assert.match(client, /if \(!reference \|\| !ready\)/, '缺 ready 闸门')
  assert.ok(
    !/const props = reference \? \{ session: reference \} : \{\}/.test(client),
    '又回到「省略 session 键」的老写法了——那会让浮窗继承外层会话',
  )
  // ready 必须是 reference.ready 等出来的，不是「retain 返回了对象」就算数。
  assert.match(client, /Promise\.resolve\(held && held\.ready\)/)
})

check('没有会话时自动建，不让用户先点「新建会话」', () => {
  assert.match(client, /void startSession\(\)/)
  // 只能试一次：建失败后每帧重试会刷出一串空会话。
  assert.match(client, /autoTried\.current/)
})

check('能力说明是静态卡片，不写进会话', () => {
  // 写进会话就变成「用户说过的话」，每次开新会多一条噪音，模型还会复述一遍。
  assert.match(client, /function ButlerWelcome\(/)
  assert.match(client, /h\(ButlerWelcome, \{/)
})

check('建会话走 RPC，不在客户端 create', () => {
  // 浏览器的 ISessions.create 只序列化 {workspaceId, cwd, sessionId}，
  // agentPreset 被静默丢掉——客户端建不出「按管家预设跑」的会话。
  assert.match(client, /op:\s*'butlerSession'/)
  assert.ok(!/sessions\.create\(/.test(client), '客户端不该自己 create 会话')
})

check('插件根 provide 出工具清单给预设行', () => {
  // 预设作用域拿不到插件私有的 cli/store，工具要借过去。
  assert.match(index, /ctx\.provide\('xianyuButler',\s*\{\s*tools:\s*xianyuTools\s*\}\)/)
})

check('预设注册保留了注销函数（否则热重载撞 Duplicate）', () => {
  // register() 返回的是 unregister；丢掉它，ctx.effect 卸载时只置标志位，
  // 旧定义仍留在注册表里，新实例立刻 `Duplicate agent preset`。
  assert.match(index, /let unregister = null/)
  assert.match(index, /unregister = typeof dispose === 'function' \? dispose : null/)
  assert.match(index, /Promise\.resolve\(unregister\?\.\(\)\)/, '卸载分支必须真的调注销')
  // 注册晚于卸载时也要补注销，否则同样漏一条定义。
  assert.match(index, /return unregister\?\.\(\)/)
})

check('预设注册失败不拖垮插件', () => {
  // 宿主没有 agentPresets / 注册抛错时，面板和客服都要照常。
  // register 是 async，effect 拿到 Promise 不会等——必须自己 catch，
  // 否则 activate() 抛的错会被吞掉，界面上只剩一句「找不到预设」。
  assert.match(index, /agentPresets\.register\(butlerTools\)/)
  assert.match(index, /\.catch\(\(err\)\s*=>\s*\{[\s\S]{0,120}butlerRegisterError/)
  assert.match(index, /闲鱼管家预设注册失败/)
})

check('技能目录在启动时解析成绝对路径', () => {
  // 会话 cwd 是任意的，相对路径解析不出来。
  assert.match(index, /readFileSync\(join\(dir, 'SKILL\.md'\)/)
  assert.match(index, /butlerPreset\(\{\s*skillDirs: butlerSkillDirs\s*\}\)/)
})

check('新建会话标题带时间，两条不会撞名', () => {
  assert.match(index, /butlerTitle\(\{\s*withTime:\s*true\s*\}\)/)
})

check('agentPresets 声明在 inject 里', () => {
  // cordis 只保证**声明过**的服务在 ctx 上。漏了它，ctx.agentPresets 是 undefined，
  // 预设注册那条分支永远不执行——但 ctx.get('agentPresets') 又取得到，
  // 于是表现成「宿主说找不到预设」，而插件自己毫无报错。这条就是那次事故。
  const m = /export const inject = \[([^\]]*)\]/.exec(index)
  assert.ok(m, '找不到 inject 声明')
  const names = m[1].split(',').map((s) => s.trim().replace(/['"]/g, '')).filter(Boolean)
  assert.ok(names.includes('agentPresets'), `inject 里没有 agentPresets：${names.join(', ')}`)
})

let fail = 0
for (const [ok, name, msg] of results) {
  if (ok) console.log(`  ✔ ${name}`)
  else { fail += 1; console.log(`  ✖ ${name} -> ${msg}`) }
}
console.log(`\n结果：pass=${results.length - fail} fail=${fail}`)
if (fail) process.exit(1)
