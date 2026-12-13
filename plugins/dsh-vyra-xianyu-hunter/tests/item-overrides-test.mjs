/** 样本商品手动增删：核心是「快照只读、改动单独存、读取时合并」。 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  parseItemId,
  normalizeManualItem,
  mergeOverrides,
  markRemoved,
  markAdded,
  clearOverrides,
} from '../lib/item-overrides.js'
import { createState } from '../lib/store.js'

let pass = 0
let fail = 0
const check = (label, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`✓ ${label}${detail ? ' — ' + detail : ''}`) }
  else { fail += 1; console.log(`✗ ${label}${detail ? ' — ' + detail : ''}`) }
}

/* 链接解析 */
check('解析纯 ID', parseItemId('1029631392052') === '1029631392052')
check('解析标准链接', parseItemId('https://www.goofish.com/item?id=1029631392052') === '1029631392052')
check('解析 &id= 形式', parseItemId('https://h5.m.goofish.com/x?a=1&id=888888888') === '888888888')
check('无法解析返回 null', parseItemId('随便一段文字') === null)
check('空输入返回 null', parseItemId('') === null)

/* 手动商品规整 */
const manual = normalizeManualItem('1234567890', { title: '测试商品', price: '¥9.9', want: '120人想要' })
check('价格被解析成数字', manual.price === 9.9, String(manual.price))
check('想要数被解析成数字', manual.want === 120, String(manual.want))
check('标记为 manual', manual.manual === true)
check('自动生成 url', String(manual.url).includes('1234567890'))

/* 合并：删除生效 */
const items = [
  { itemId: 'a', title: 'A' },
  { itemId: 'b', title: 'B' },
  { itemId: 'c', title: 'C' },
]
const afterRemove = mergeOverrides(items, { removed: { b: 'now' }, added: [] })
check('删除后只剩 2 条', afterRemove.length === 2, afterRemove.map((x) => x.itemId).join(','))
check('删掉的是 b', !afterRemove.some((x) => x.itemId === 'b'))

/* 合并：添加生效 */
const afterAdd = mergeOverrides(items, { removed: {}, added: [{ itemId: 'd', title: 'D' }] })
check('添加后 4 条', afterAdd.length === 4, afterAdd.map((x) => x.itemId).join(','))
check('新加的排在后面', afterAdd[3].itemId === 'd')

/* 合并：重复不叠加 */
const dup = mergeOverrides(items, { removed: {}, added: [{ itemId: 'a', title: 'A2' }] })
check('已存在的不重复添加', dup.length === 3, String(dup.length))

/* 存储往返 */
const dir = mkdtempSync(join(tmpdir(), 'xhy-'))
try {
  const store = createState({ dataDir: dir })
  markRemoved(store, 'subj1', 'b')
  let ov = store.itemOverrides()
  check('删除记录已落盘', Boolean(ov.removed.subj1.b))

  markAdded(store, 'subj1', { itemId: 'x', title: 'X' })
  ov = store.itemOverrides()
  check('添加记录已落盘', ov.added.subj1.some((it) => it.itemId === 'x'))

  // 删了再加回来，删除标记应被撤销
  markRemoved(store, 'subj1', 'x')
  ov = store.itemOverrides()
  check('删除时同时从 added 移除', !(ov.added.subj1 || []).some((it) => it.itemId === 'x'))
  markAdded(store, 'subj1', { itemId: 'x', title: 'X again' })
  ov = store.itemOverrides()
  check('重新添加会撤销删除标记', !(ov.removed.subj1 || {}).x)

  // 不同对象互不影响
  markRemoved(store, 'subj2', 'z')
  ov = store.itemOverrides()
  check('对象间互不影响', Boolean(ov.removed.subj2.z) && Boolean(ov.removed.subj1.b), JSON.stringify(Object.keys(ov.removed)))

  clearOverrides(store, 'subj1')
  ov = store.itemOverrides()
  check('清空只影响指定对象', !ov.removed.subj1 && Boolean(ov.removed.subj2.z))
  check('清空后新增列表也空', !ov.added.subj1)
} finally {
  rmSync(dir, { recursive: true, force: true })
}

console.log('\n=== 结果 ===')
console.log(fail ? `失败: ${fail} [${pass} 通过]` : `全部通过（${pass} 项）`)
process.exit(fail ? 1 : 0)
