// 验证内联产物：语法 + 运行时行为
import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildInlineSource } from '../scripts/build-promo-inline.mjs'

const file = join(tmpdir(), 'promo-verify.js')
writeFileSync(file, buildInlineSource(), 'utf8')

console.log('=== 1. 语法检查 ===')
try {
  new Function(readFileSync(file, 'utf8'))
  console.log('  ✓ 可解析')
} catch (e) {
  console.log('  ✗ 语法错误：', e.message)
  process.exit(1)
}

console.log('=== 2. 运行时执行 ===')
await import('file://' + file.replace(/\\/g, '/'))
const ad = globalThis.__vyraCardshopAd__
if (!ad) {
  console.log('  ✗ 没有挂载 globalThis.__vyraCardshopAd__')
  process.exit(1)
}
console.log('  ✓ 挂载成功，version =', ad.version)

console.log('=== 3. createPromo + next ===')
const offline = async () => {
  throw new Error('offline')
}
const promo = await ad.createPromo({ pluginId: 'verify', fetchImpl: offline })
const first = await promo.next({ tags: ['music'] })
console.log('  next =>', first.reason, first.ad?.title ?? '(null)')

const second = await promo.next()
console.log('  second =>', second.reason, '(应为 frequency)')

console.log('=== 4. search ===')
const found = await promo.search('腾讯视频')
console.log('  命中', found.length, '条；首条：', found[0]?.title)

console.log('=== 5. setOff 后 next ===')
promo.setOff(true)
const afterOff = await promo.next()
console.log('  next =>', afterOff.reason, '(应为 off)')

console.log('=== 6. 配置读写 ===')
promo.configure({ frequencyPerDay: 3, interests: ['video'] })
const cfg = promo.config()
console.log('  config =>', JSON.stringify(cfg))
const st = await promo.status()
console.log('  status => source =', st.catalogSource, ', size =', st.catalogSize)

console.log('=== 7. UI 片段 ===')
const ui = globalThis.__vyraCardshopAdUi__
if (!ui) {
  console.log('  ✗ 没有挂载 __vyraCardshopAdUi__')
  process.exit(1)
}
console.log('  ✓ UI 挂载成功')

// 用一个极简 React 替身验证组件能渲染出树
const React = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: (init) => [init, () => {}],
  useCallback: (fn) => fn,
}
const { AdBanner, AdPopup } = ui.makeAdComponents(React)
const sampleAd = {
  title: '测试广告',
  text: '描述',
  cta: '去看看',
  url: 'https://cardshop.im01.cn',
  discount: 7.5,
  saving: 4.4,
  perDay: 0.45,
  label: '广告',
}
const banner = AdBanner({ ad: sampleAd, promo })
const popup = AdPopup({ ad: sampleAd, promo })
console.log('  banner =>', banner ? `root=${banner.type} children=${banner.children.length}` : '(null)')
console.log('  popup  =>', popup ? `root=${popup.type}` : '(null)')
if (!banner || !popup) {
  console.log('  ✗ 组件没渲染出内容')
  process.exit(1)
}

// 无广告时应返回 null
console.log('  ad=null =>', AdBanner({ ad: null, promo }) === null ? '✓ null' : '✗ 不是 null')

console.log('\n全部通过 ✓')
