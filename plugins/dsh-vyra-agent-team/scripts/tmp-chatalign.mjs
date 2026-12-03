import { readFileSync, writeFileSync } from 'node:fs'

const file = 'lib/client/styles.js'
const lines = readFileSync(file, 'utf8').split('\n')

// 原型 §chatRow：
//   .msg  { display:grid; grid-template-columns: var(--avatar-sm) minmax(0,1fr); gap:10px }
//   .who  { font-size:11px; color:tertiary; margin-bottom:2px }
//   .bubble { background:layer-2; border-radius:10px; padding:8px 11px; display:inline-block;
//             max-width:100%; white-space:pre-wrap; font-size:12.5px }
//   .msgs { flex:1; overflow:auto; padding:14px; gap:12px }
//
// 关键：**气泡不分左右**（原型里所有消息都左对齐），inline-block 让它不被撑满。

const setRule = (prefix, replacement) => {
  const i = lines.findIndex((l) => l.includes(prefix))
  if (i < 0) return false
  lines[i] = "  '" + replacement + "',"
  return true
}

const changed = []
const apply = (prefix, rule, tag) => {
  if (setRule(prefix, rule)) changed.push(tag)
}

apply('.at-chatlist{',
  '.at-chatlist{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:12px;padding:14px}', 'chatlist')

apply('.at-msg{',
  '.at-msg{display:grid;grid-template-columns:26px minmax(0,1fr);gap:10px;align-items:start}', 'msg')

apply('.at-msgavatar{',
  '.at-msgavatar{grid-column:1}', 'avatar')

apply('.at-msgbody{',
  '.at-msgbody{grid-column:2;min-width:0;display:flex;flex-direction:column}', 'msgbody')

apply('.at-msgwho{',
  '.at-msgwho{font-size:11px;color:var(--dsw-alias-label-tertiary);margin-bottom:2px}', 'who')

apply('.at-msgbubble{',
  '.at-msgbubble{display:inline-block;max-width:100%;background:var(--dsw-alias-bg-layer-2);border-radius:10px;padding:8px 11px;font-size:12.5px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word}', 'bubble')

// 去掉"自己的消息靠右绿底"——原型没有这个
const drop = [
  '.at-msg--own{',
  '.at-msg--own .at-msgbody{',
  '.at-msg--own .at-msgbubble{',
]
const kept = lines.filter((l) => !drop.some((d) => l.includes(d)))
console.log('changed:', changed.join(', '))
console.log('dropped own-seq rules:', lines.length - kept.length)

writeFileSync(file, kept.join('\n'))