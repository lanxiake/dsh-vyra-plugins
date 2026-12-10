// 会话标题：同一个买家为不同商品各开一个会话时，标题必须能区分开。
//
// 现场：东南有菊名溯之 同时有 69360436252 和 69971965440 两个会话，
// 两个标题都叫「【客服】东南有菊名溯之」，侧栏里根本分不清是哪个商品。
// 改成「【客服名】买家昵称 · 商品」。
import { pathToFileURL, fileURLToPath } from 'node:url'
import { join, dirname } from 'node:path'

// 默认指向插件根目录：以前 `base = process.argv[2]` 在 `node --test` 下是
// 套件路径（undefined 或某个文件），整个文件直接崩在 join()，被算成一条失败。
const here = dirname(fileURLToPath(import.meta.url))
const base = process.argv[2] || join(here, '..')
const { sessionTitleFor } = await import(pathToFileURL(join(base, 'lib/ai.js')).href)

let pass = 0
let fail = 0
const failures = []
function check(name, fn) {
  try { fn(); pass += 1; console.log('  ✔ ' + name) } catch (e) { fail += 1; failures.push(name + ' :: ' + (e?.message || e)); console.log('  ✖ ' + name + ' -> ' + (e?.message || e)) }
}
function eq(a, b, m) { if (String(a) !== String(b)) throw new Error(`${m || 'not equal'}: ${a} !== ${b}`) }
function assert(c, m) { if (!c) throw new Error(m || 'assert failed') }

const svc = { name: '大肥鱼表情包' }

console.log('=== 1. 带商品名 ===')
check('格式为【客服】昵称 · 商品', () => {
  eq(sessionTitleFor(svc, '东南有菊名溯之', '69360436252', { itemTitle: 'DeepSeek大肥鱼表情包素材' }),
    '【大肥鱼表情包】东南有菊名溯之 · DeepSeek大肥鱼表情包素材')
})

console.log('=== 2. 同一买家不同商品能区分 ===')
check('两个会话标题不同', () => {
  const a = sessionTitleFor(svc, '东南有菊名溯之', '69360436252', { itemTitle: '大肥鱼表情包素材' })
  const b = sessionTitleFor(svc, '东南有菊名溯之', '69971965440', { itemTitle: 'vx聊天记录导出' })
  assert(a !== b, `两个标题相同，无法区分：${a}`)
})

console.log('=== 3. 没有商品名时退回商品尾号 ===')
check('用商品 id 后六位兜底', () => {
  eq(sessionTitleFor(svc, '张三', '123', { itemTitle: '', itemId: '1103927654788' }),
    '【大肥鱼表情包】张三 · 商品654788')
})
check('连商品 id 都没有就只写昵称', () => {
  eq(sessionTitleFor(svc, '张三', '123', {}), '【大肥鱼表情包】张三')
})
check('不传 extra 时保持旧行为（向后兼容）', () => {
  eq(sessionTitleFor(svc, '张三', '123'), '【大肥鱼表情包】张三')
})

console.log('=== 4. 长商品名截断，不撑爆侧栏 ===')
check('超过 18 字截断加省略号', () => {
  const long = '这是一个非常非常长的商品名称需要被截断处理掉后面部分'
  const t = sessionTitleFor(svc, '张三', '123', { itemTitle: long })
  const seg = t.split(' · ')[1]
  assert(seg.length <= 19, `商品段过长：${seg.length}`)
  assert(seg.endsWith('…'), '没有省略号')
})

console.log('=== 5. 昵称缺失仍用尾号兜底 ===')
check('空昵称用买家尾号', () => {
  eq(sessionTitleFor(svc, '', '2441379382', {}), '【大肥鱼表情包】买家9382')
})

console.log('')
console.log(`结果：pass=${pass} fail=${fail}`)
if (failures.length) { for (const f of failures) console.log('  - ' + f); process.exit(1) }