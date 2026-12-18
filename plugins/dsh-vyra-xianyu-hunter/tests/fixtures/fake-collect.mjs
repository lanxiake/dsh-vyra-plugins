// 测试用假采集器：参数形状与 collector/collect.py 相同，不联网、不开浏览器。
//
//   node fake-collect.mjs --data-dir D 关键词A 关键词B --limit 30 [账号池参数…]
//     每个关键词写一行快照到 D/snapshots-<今天>.jsonl，商品取 D/fake-search.json 里该词的列表，打印 [OK]
//   node fake-collect.mjs --data-dir D --details 111,222 [账号池参数…]
//     每个 ID 写一行详情到 D/details-<今天>.jsonl，字段取 D/fake-details.json，打印 [DETAIL]；
//     fake-details.json 里没有的 ID 打印 [FAIL]
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const args = process.argv.slice(2)
/** 取出「--名字 值」并从参数里删掉 */
function take(name) {
  const i = args.indexOf(name)
  if (i < 0) return null
  const value = args[i + 1]
  args.splice(i, 2)
  return value
}
const dataDir = take('--data-dir')
const details = take('--details')
take('--limit')
take('--daily-limit')
take('--gap')
take('--cooldown')
const readJson = (name) => {
  const file = join(dataDir, name)
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
}
const today = new Date().toISOString().slice(0, 10)
const ts = new Date().toISOString().slice(0, 19)

if (details !== null) {
  const table = readJson('fake-details.json')
  for (const id of details.split(',').filter(Boolean)) {
    if (!table[id]) {
      console.log(`[FAIL] ${id} @ fake：详情为空`)
      continue
    }
    appendFileSync(join(dataDir, `details-${today}.jsonl`), `${JSON.stringify({ _kind: 'detail', _ts: ts, _account: 'fake', itemId: id, ...table[id] })}\n`)
    console.log(`[DETAIL] ${id} @ fake | 浏览 ${table[id].browse ?? '—'}`)
  }
} else {
  const table = readJson('fake-search.json')
  for (const keyword of args) {
    const items = table[keyword] || []
    appendFileSync(join(dataDir, `snapshots-${today}.jsonl`), `${JSON.stringify({ _kind: 'search', _keyword: keyword, _ts: ts, _account: 'fake', _elapsed_s: 1, reported_match_count: items.length * 10, items })}\n`)
    console.log(`[OK] ${keyword} @ fake 取样 ${items.length}`)
  }
}
