// sessions 服务的接线：apply(ctx) 里取一次，通过 props 传给 XianyuDelivery。
//
// 为什么在 apply 里取而不是组件里取：组件可能挂在别处，那时 ctx 已经拿不到了；
// apply 是唯一确定能拿到服务的地方。取不到不是错误——浮窗会退化成「没有会话可显示」，
// 而不是整页炸掉。
import { readFileSync, writeFileSync } from 'node:fs'

const p = 'plugins/vyra-xianyu-delivery/client.js'
let s = readFileSync(p, 'utf8')
const before = s.length

const A = `      apply(ctx) {
        ctx.slots.inject('sidebar.panellist', () =>`
const B = `      apply(ctx) {
        // 管家的浮窗要 retain 一条自己建的会话，那是 sessions 服务的活。
        // 宿主没有这个服务时不假装：浮窗会显示「没有会话可显示」。
        const sessions = (() => {
          try {
            if (typeof ctx.get === 'function') {
              const got = ctx.get('sessions')
              if (got) return got
            }
            return ctx.sessions || null
          } catch {
            return null
          }
        })()
        ctx.slots.inject('sidebar.panellist', () =>`

if (!s.includes(A)) {
  console.error('APPLY HEAD NOT FOUND')
  process.exit(1)
}
s = s.replace(A, B)

const C = `          }, (props = {}) => h(XianyuDelivery, props)))`
const D = `          }, (props = {}) => h(XianyuDelivery, { ...props, sessions })))`

if (!s.includes(C)) {
  console.error('MAIN REGISTRATION NOT FOUND')
  process.exit(1)
}
s = s.replace(C, D)

writeFileSync(p, s, 'utf8')
console.log(`ok ${before} -> ${s.length}`)
