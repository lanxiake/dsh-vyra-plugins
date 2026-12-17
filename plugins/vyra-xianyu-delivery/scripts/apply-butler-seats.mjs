// 一次性改 client.js 的 apply()：给 main 加 session 子座位、加 shell.overlay 占位。
// 为什么不用内联 node -e：PowerShell 会把带换行/引号的脚本拆坏（见 CLAUDE.md 的规矩）。
// 每步都 assert 命中，命中不到就退出，绝不半改。
import { readFileSync, writeFileSync } from 'node:fs'

const p = 'plugins/vyra-xianyu-delivery/client.js'
let s = readFileSync(p, 'utf8')
const before = s.length

const old = `    return {
      // 只依赖插槽：回复走 llm 直连，不再需要 DSH 的 uiWorkspace / 会话。
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            { name: 'sidebar.panellist', id: 'xianyu-delivery', order: 60, label: () => '闲鱼客服' },
            Icon
          )
        )
        ctx.slots.inject('main', () =>
          // 包装只为给 props 一个默认值：精简宿主/test 替身会无参调用组件，
          // 展开 undefined 会把整个面板打崩。
          ctx.slots.register({ name: 'main', key: 'xianyu-delivery' },
            (props = {}) => h(XianyuDelivery, props)))
      },
    }`

if (!s.includes(old)) {
  console.error('APPLY BLOCK NOT FOUND')
  process.exit(1)
}

const next = `    return {
      // 只依赖插槽：回复走 llm 直连，不再需要 DSH 的 uiWorkspace / 会话。
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            { name: 'sidebar.panellist', id: 'xianyu-delivery', order: 60, label: () => '闲鱼客服' },
            Icon
          )
        )
        // 管家的浮窗要嵌**宿主的**输入框，而输入框要靠 SessionProvider / renderFactorySlot，
        // 这两个只有声明了 session 子座位的 main 才拿得到：ui-renderer 的 standardKit 里是
        // 「children 里有任何一个 scope !== 'root' 就塞 SessionProvider」。
        // 座位本身空着不画东西——我们要的是它换来的 props，不是一进占位。
        ctx.slots.inject('main', () =>
          // 包装只为给 props 一个默认值：精简宿主/test 替身会无参调用组件，
          // 展开 undefined 会把整个面板打崩。
          ctx.slots.register({
            name: 'main',
            key: 'xianyu-delivery',
            children: { 'xianyu-delivery.butler': { kind: 'single', scope: 'session' } },
          }, (props = {}) => h(XianyuDelivery, props)))
        // 和内容决策一样：浮层座位只登记、不渲染。管家面板画在 XianyuDelivery 里，
        // 因为只有那棵树才拿得到 SessionProvider。
        ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register({ name: 'shell.overlay', id: 'xianyu-delivery-butler' }, () => null))
      },
    }`

s = s.replace(old, next)
writeFileSync(p, s, 'utf8')
console.log(`ok ${before} -> ${s.length}`)
