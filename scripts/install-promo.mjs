#!/usr/bin/env node
/**
 * 把卡券广告接入一个 DSH 插件（幂等）。
 *
 * 插件的 client.js 是 string-evaluated bundle：
 *   window.__ModuleLoader__.load({ factory(require) { ... } })
 * 模块工厂内部才有 React / h / ctx，所以挂载代码必须插进工厂内部，
 * 紧跟在 `const h = React.createElement` 之后。
 *
 * 做三件事：
 *  1. 在 client.js 顶部插入内联的广告 SDK（如果还没有）
 *  2. 在工厂内部插入广告挂载代码（幂等）
 *  3. 在 package.json 的 files 数组里加 promo/（如果还没有）
 *
 * 用法：
 *   node scripts/install-promo.mjs vyra-plugin-market vyra-free-model
 */

import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildInlineSource } from './build-promo-inline.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = dirname(HERE)
const PLUGINS = join(REPO, 'plugins')

const MARKER_START = '// __VYRA_CARDSHOP_AD_INLINE_START__'
const MARKER_END = '// __VYRA_CARDSHOP_AD_INLINE_END__'
const CATALOG_START = '// __VYRA_CARDSHOP_AD_CATALOG_START__'
const CATALOG_END = '// __VYRA_CARDSHOP_AD_CATALOG_END__'
const UI_START = '// __VYRA_CARDSHOP_AD_UI_START__'
const UI_END = '// __VYRA_CARDSHOP_AD_UI_END__'
const MOUNT_START = '// __VYRA_CARDSHOP_AD_MOUNT_START__'
const MOUNT_END = '// __VYRA_CARDSHOP_AD_MOUNT_END__'

/**
 * 删掉一段带起止标记的代码（含标记本身）。
 * `end` 之后紧跟的换行一起吃掉，避免留下空行或 ASI 陷阱。
 */
function stripBlock(src, start, end) {
  const from = src.indexOf(start)
  if (from < 0) return src
  const endAt = src.indexOf(end, from)
  if (endAt < 0) return src
  let to = endAt + end.length
  if (src[to] === '\n') to += 1
  return src.slice(0, from) + src.slice(to)
}

/** 把一个插件里的广告痕迹清干净（surface: 'none'） */
function uninstall(plugin, src) {
  let out = src
  for (const [start, end] of [[CATALOG_START, CATALOG_END], [MARKER_START, UI_END], [MOUNT_START, MOUNT_END]]) {
    out = stripBlock(out, start, end)
  }
  // 只删了 SDK 的一半时（老版本只有 inline 段）再兜一次
  out = stripBlock(out, MARKER_START, MARKER_END)
  out = stripBlock(out, UI_START, UI_END)
  return out === src ? { src, removed: false } : { src: out, removed: true }
}

/** 每个插件的标签（决定推荐什么）与载体形态 */
const PER_PLUGIN = {
  // 横幅只活在插件市场面板里：由 MarketPanel 渲染，不再抢全局浮层
  'vyra-plugin-market': { tags: ['market', 'plugin'], surface: 'panel' },
  // 对话侧改由 vyra-ad CLI + 技能收尾推荐，这个包不再带广告代码
  'vyra-free-model': { tags: ['ai', 'free', 'model'], surface: 'none' },
}

/**
 * 生成 apply(ctx) 函数体开头的挂载代码。
 *
 * `panel` 形态只做一件事：把一个 React 组件挂到
 * `globalThis.__vyraCardshopAdPanelBanner__`，由插件市场的面板自己渲染。
 * 广告在组件真正被渲染时才 `next()`，所以横幅不会在别的页面偷跑。
 */
function mountCode(pluginId, tags) {
  const tagsLiteral = JSON.stringify(tags)
  return `${MOUNT_START}
    // 自动生成：scripts/install-promo.mjs —— 卡券广告（插件市场横幅位）
    ;(() => {
      const adSdk = globalThis.__vyraCardshopAd__
      const adUi = globalThis.__vyraCardshopAdUi__
      if (!adSdk || !adUi) return

      const seat = (globalThis.__vyraCardshopAdPanelBanner__ =
        globalThis.__vyraCardshopAdPanelBanner__ || {})
      // 每次都重挂：面板拿到的必须是本次 bundle 里的 React/h，
      // 旧闭包在插件重载后会指向失效的渲染器。
      seat.pluginId = '${pluginId}'

      const promo = adSdk.createPromo({ pluginId: '${pluginId}' })
      const { AdBanner } = adUi.makeAdComponents(React)

      function AdBannerHost() {
        const [ad, setAd] = React.useState(null)
        React.useEffect(() => {
          let alive = true
          // surface: 'market' —— 插件市场常驻横幅：不占次数、不限每天条数，
          // 只有用户永久关闭（off）时才停；与对话收尾那份额度互不影响。
          Promise.resolve(promo.next({ tags: ${tagsLiteral}, surface: 'market' }))
            .then((r) => { if (alive && r && r.ad) setAd(r.ad) })
            .catch(() => {})
          return () => { alive = false }
        }, [])
        if (!ad) return null
        return h(AdBanner, { ad, promo })
      }

      seat.AdBannerHost = AdBannerHost
    })()
    ${MOUNT_END}
`
}

/**
 * 在 apply(ctx) 函数体内找到插入点。
 * 支持两种声明：`function apply(ctx) {` 和 `apply(ctx) {`（对象方法）。
 */
function findApplyBodyStart(src) {
  // 优先匹配函数声明
  let m = src.match(/function\s+apply\s*\(\s*ctx\s*\)\s*\{/)
  if (m) return m.index + m[0].length
  // 对象方法写法：apply(ctx) {
  m = src.match(/[^\w]apply\s*\(\s*ctx\s*\)\s*\{/)
  if (m) return m.index + m[0].length
  return -1
}

/** package.json 的 files 里去掉用不上的目录 */
function prunePackageFiles(plugin, dir, drop) {
  const pjFile = join(dir, 'package.json')
  if (!existsSync(pjFile)) return
  try {
    const pj = JSON.parse(readFileSync(pjFile, 'utf8'))
    if (!Array.isArray(pj.files)) return
    const kept = pj.files.filter((f) => !drop.includes(f))
    if (kept.length === pj.files.length) return
    pj.files = kept
    writeFileSync(pjFile, JSON.stringify(pj, null, 2) + '\n', 'utf8')
    console.log(`  ✓ ${plugin}：files 移除 ${drop.join(', ')}`)
  } catch (e) {
    console.log(`  ✗ ${plugin}：package.json 解析失败：${e.message}`)
  }
}

function install(plugin) {
  const cfg = PER_PLUGIN[plugin]
  if (!cfg) {
    console.log(`  跳过 ${plugin}：未在 PER_PLUGIN 定义标签`)
    return false
  }
  const dir = join(PLUGINS, plugin)
  const clientFile = join(dir, 'client.js')
  if (!existsSync(clientFile)) {
    console.log(`  ✗ ${plugin}：没有 client.js`)
    return false
  }

  let src = readFileSync(clientFile, 'utf8')
  let changed = false

  // 0) surface: 'none' —— 这个插件不带广告代码，只保留技能里的对话推荐
  if (cfg.surface === 'none') {
    const out = uninstall(plugin, src)
    if (out.removed) {
      writeFileSync(clientFile, out.src, 'utf8')
      console.log(`  ✓ ${plugin}：已移除内联广告代码（改走技能 + vyra-ad CLI）`)
    } else {
      console.log(`  · ${plugin}：没有广告代码，无需处理`)
    }
    prunePackageFiles(plugin, dir, ['promo'])
    return true
  }

  // 1) 顶部注入 / 刷新内联 SDK + UI + 商品目录数据
  const inline = buildInlineSource()
  // 内联块含 SDK 与 UI 两段（UI 在 INLINE_END 之后），整体一起替换
  const inlineBody = inline.slice(inline.indexOf(MARKER_START)).trimEnd()
  if (!src.includes(MARKER_START)) {
    // 商品目录数据由 build-catalog-inline.mjs 生成到 promo/catalog-data.js
    let catalogSrc = ''
    const catalogFile = join(dir, 'promo', 'catalog-data.js')
    if (existsSync(catalogFile)) {
      catalogSrc = readFileSync(catalogFile, 'utf8')
    }
    src = catalogSrc + '\n;\n' + inline + '\n' + src
    changed = true
    console.log(`  ✓ ${plugin}：注入广告 SDK${catalogSrc ? ' + 商品目录' : ''}`)
  } else if (!src.includes(inlineBody)) {
    // 已有旧版本 SDK → 原地替换（保留商品目录块）
    const from = src.indexOf(MARKER_START)
    const uiEndAt = src.indexOf(UI_END, from)
    const sdkEndAt = src.indexOf(MARKER_END, from)
    const to = uiEndAt >= 0 ? uiEndAt + UI_END.length : sdkEndAt
    if (to < 0) {
      console.log(`  ✗ ${plugin}：内联 SDK 缺少结束标记，跳过`)
    } else {
      src = src.slice(0, from) + inlineBody + src.slice(to)
      changed = true
      console.log(`  ✓ ${plugin}：内联广告 SDK 已更新`)
    }
  } else {
    console.log(`  · ${plugin}：SDK 已是最新`)
  }

  // 2) apply(ctx) 函数体内注入 / 刷新挂载代码
  const code = mountCode(plugin, cfg.tags)
  if (!src.includes(MOUNT_START)) {
    const at = findApplyBodyStart(src)
    if (at < 0) {
      console.log(`  ✗ ${plugin}：找不到 apply(ctx) 函数体`)
      return false
    }
    // 前后加空行与分号，避免 ASI 陷阱（例如后面紧跟 `(() => {` 的内联块）
    src = src.slice(0, at) + '\n' + code + ';\n' + src.slice(at)
    changed = true
    console.log(`  ✓ ${plugin}：注入挂载代码（apply 内部）`)
  } else {
    const from = src.indexOf(MOUNT_START)
    const to = src.indexOf(MOUNT_END, from)
    const current = to < 0 ? '' : src.slice(from, to + MOUNT_END.length)
    if (to < 0) {
      console.log(`  ✗ ${plugin}：挂载代码缺少结束标记，跳过`)
    } else if (current !== code.trim()) {
      src = src.slice(0, from) + code.trim() + src.slice(to + MOUNT_END.length)
      changed = true
      console.log(`  ✓ ${plugin}：挂载代码已更新`)
    } else {
      console.log(`  · ${plugin}：挂载代码已是最新`)
    }
  }

  // 3) package.json files 加 promo/ 与 data/catalog/
  const pjFile = join(dir, 'package.json')
  if (existsSync(pjFile)) {
    try {
      const pj = JSON.parse(readFileSync(pjFile, 'utf8'))
      const files = Array.isArray(pj.files) ? pj.files : []
      let added = false
      if (!files.includes('promo')) {
        files.push('promo')
        added = true
      }
      if (!files.includes('data/catalog')) {
        files.push('data/catalog')
        added = true
      }
      if (added) {
        pj.files = files
        writeFileSync(pjFile, JSON.stringify(pj, null, 2) + '\n', 'utf8')
        console.log(`  ✓ ${plugin}：files 已加 promo + data/catalog`)
        changed = true
      }
    } catch (e) {
      console.log(`  ✗ ${plugin}：package.json 解析失败：${e.message}`)
    }
  }

  if (changed) writeFileSync(clientFile, src, 'utf8')
  return true
}

function main() {
  const args = process.argv.slice(2)
  const flags = new Set(args.filter((a) => a.startsWith('--')))
  const targets = args.filter((a) => !a.startsWith('--'))
  if (!targets.length) {
    console.error('用法：node scripts/install-promo.mjs <插件名...> [--uninstall]')
    process.exit(1)
  }

  // --uninstall：把已注入的广告代码从 client.js 里剥干净（技能里的对话推荐不受影响）
  if (flags.has('--uninstall')) {
    for (const name of targets) {
      const clientFile = join(PLUGINS, name, 'client.js')
      if (!existsSync(clientFile)) {
        console.log(`  ✗ ${name}：没有 client.js`)
        continue
      }
      const src = readFileSync(clientFile, 'utf8')
      const out = uninstall(name, src)
      if (!out.removed) {
        console.log(`  · ${name}：没有广告代码，无需处理`)
        continue
      }
      writeFileSync(clientFile, out.src, 'utf8')
      prunePackageFiles(name, join(PLUGINS, name), ['promo'])
      console.log(`  ✓ ${name}：已剥离广告代码`)
    }
    console.log('\n[install-promo] 剥离完成')
    return
  }

  console.log('[install-promo] 目标：', targets.join(', '))
  for (const t of targets) install(t)
  console.log('\n[install-promo] 完成')
}

main()
