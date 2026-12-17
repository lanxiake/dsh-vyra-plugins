// XianyuDelivery 的签名里要解出 sessions。
//
// 它是从 apply 的 props 传进来的（apply 里 ctx.get('sessions')），
// 不解出来就是 ReferenceError——render-smoke 直接抓到了这个。
import { readFileSync, writeFileSync } from 'node:fs'

const p = 'plugins/vyra-xianyu-delivery/client.js'
let s = readFileSync(p, 'utf8')

const A = `    function XianyuDelivery(props = {}) {
      const [tab, setTab] = useState('start')`
const B = `    function XianyuDelivery(props = {}) {
      // sessions：管家浮窗 retain 自己那条会话用的。宿主没这个服务时是 undefined，
      // 浮窗会如实说「没有会话可显示」，不会炸。
      const { sessions } = props
      const [tab, setTab] = useState('start')`

if (!s.includes(A)) {
  console.error('XianyuDelivery HEAD NOT FOUND')
  process.exit(1)
}
s = s.replace(A, B)
writeFileSync(p, s, 'utf8')
console.log('ok')
