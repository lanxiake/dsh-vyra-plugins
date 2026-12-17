// 管家浮窗在「预设没注册上」时要把证据摆出来：当前到底有哪些预设。
// 只显示一句 not found，用户无法判断是插件没加载还是预设名写错。
import { readFileSync, writeFileSync } from 'node:fs'

const p = 'plugins/vyra-xianyu-delivery/client.js'
let s = readFileSync(p, 'utf8')

const A = `        !info.loading && !info.available
          ? h('div', { style: { padding: '18px', fontSize: '13px', lineHeight: 1.75, opacity: 0.8 } },
            '管家现在还开不了：',
            h('br'),
            String(info.reason || '未知原因'))
          : null,`

const B = `        !info.loading && !info.available
          ? h('div', { style: { padding: '18px', fontSize: '13px', lineHeight: 1.75, opacity: 0.8 } },
            '管家现在还开不了：',
            h('br'),
            String(info.reason || '未知原因'),
            // 注册表里实际有哪些预设——排查「插件没加载」还是「id 写错了」的关键证据。
            (Array.isArray(info.availablePresets) && info.availablePresets.length)
              ? h('div', { style: { marginTop: '10px', fontSize: '12px', opacity: 0.7 } },
                '当前注册的预设：' + info.availablePresets.join('、'))
              : null)
          : null,`

if (!s.includes(A)) {
  console.error('BUTLER REASON BLOCK NOT FOUND')
  process.exit(1)
}
writeFileSync(p, s.replace(A, B), 'utf8')
console.log('ok')
