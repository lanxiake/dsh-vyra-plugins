#!/usr/bin/env node
/**
 * build-site-static.mjs 自测：全部输出到系统临时目录，不触碰 web/dist 与 web/src。
 * 运行：node scripts/build-site-static.test.mjs
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import {
  notices,
  pkgToSuites,
  scenarioAnchors,
  plannedPackages,
  stages,
  suites,
  workbenches,
} from '../web/src/data/scenarios.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const flattenKeys = (obj, prefix = '') => {
  const out = new Set()
  for (const [k, v] of Object.entries(obj ?? {})) {
    const key = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const item of flattenKeys(v, key)) out.add(item)
    } else out.add(key)
  }
  return out
}
const SCRIPT = join(ROOT, 'scripts', 'build-site-static.mjs')
const BASE = '/dsh-vyra-plugins/'
const ORIGIN = 'https://lanxiake.github.io'
const tmp = mkdtempSync(join(tmpdir(), 'ssg-check-'))

function run(out, extra = [], env = {}) {
  return execFileSync(process.execPath, [SCRIPT, `--out=${out}`, ...extra], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, SITE_BASE: BASE, SITE_ORIGIN: ORIGIN, ...env },
  })
}

function walk(dir, suffix = '.html') {
  const files = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...walk(full, suffix))
    else if (suffix === '' || entry.name.endsWith(suffix)) files.push(full)
  }
  return files
}

function ldBlocks(html) {
  const blocks = []
  const re = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g
  let m
  while ((m = re.exec(html)) !== null) blocks.push(JSON.parse(m[1]))
  return blocks
}

const checks = []
function check(name, fn) {
  fn()
  checks.push(name)
}

try {
  // 1) 真实数据构建
  const out = join(tmp, 'real')
  const log = run(out)
  const htmlFiles = walk(out)
  const htmlByRel = new Map(htmlFiles.map((f) => [f.slice(out.length + 1).replace(/\\/g, '/'), readFileSync(f, 'utf8')]))
  const manifest = JSON.parse(readFileSync(join(ROOT, 'web/public/site/manifest.json'), 'utf8'))
  const featured = JSON.parse(readFileSync(join(ROOT, 'web/public/site/featured.json'), 'utf8'))
  const titleIdx = manifest.fields.indexOf('titleZh')
  const nameIdx = manifest.fields.indexOf('name')
  const descIdx = manifest.fields.indexOf('descZh')

  check('生成页面数量（4 固定页 + 36 详情 + 7 编码别名 = 47）', () => {
    assert.equal(htmlFiles.length, 47, log)
    assert.ok(htmlByRel.has('index.html'))
    assert.ok(htmlByRel.has('plugins/index.html'))
    assert.ok(htmlByRel.has('docs/index.html'))
    assert.ok(htmlByRel.has('scenarios/index.html'))
    assert.ok(htmlByRel.has('plugins/dsh-vyra-screen-recorder/index.html'))
  })

  check('每个页面含唯一 h1 / canonical / OG / twitter / color-scheme / 资产标签 / #ssg-content', () => {
    const themeScript = "<script>(function(){try{var r=document.documentElement,t=localStorage.getItem('vyra-site.theme')"
    const devHtml = readFileSync(join(ROOT, 'web/index.html'), 'utf8')
    assert.ok(devHtml.includes(themeScript), 'web/index.html 缺少同步主题脚本')
    for (const [rel, html] of htmlByRel) {
      assert.equal((html.match(/<h1[ >]/g) ?? []).length, 1, `${rel} h1 数量异常`)
      const canonicalMatch = /<link rel="canonical" href="([^"]+)" \/>/.exec(html)
      assert.ok(canonicalMatch, `${rel} 缺少 canonical`)
      const canonical = canonicalMatch[1]
      assert.ok(canonical.startsWith(ORIGIN + BASE) && canonical.endsWith('/'), `${rel} canonical 非规范绝对路径：${canonical}`)
      // 原始路径别名（含 @scope 的包名）指向编码后的规范 URL，其余自引用
      if (!rel.includes('@')) {
        const own = ORIGIN + BASE + (rel === 'index.html' ? '' : rel.replace(/index\.html$/, ''))
        assert.equal(canonical, own, `${rel} canonical 未自引用`)
      }
      for (const prop of ['og:type', 'og:title', 'og:description', 'og:url', 'og:site_name', 'og:locale']) {
        assert.ok(html.includes(`property="${prop}"`), `${rel} 缺少 ${prop}`)
      }
      assert.ok(html.includes('name="twitter:card" content="summary_large_image"'), `${rel} 缺少 twitter card`)
      assert.ok(html.includes('name="color-scheme" content="dark light"'), `${rel} 缺少 color-scheme`)
      assert.ok(html.includes('<div id="root"><div id="ssg-content">'), `${rel} 缺少 #ssg-content`)
      assert.ok(html.includes(themeScript), `${rel} 防闪色脚本与 web/index.html 不一致`)
      assert.ok(html.includes('<script type="module" crossorigin src='), `${rel} 缺少 Vite module script`)
      assert.ok(html.includes('<link rel="stylesheet" crossorigin href='), `${rel} 缺少 Vite stylesheet`)
      const blocks = ldBlocks(html)
      assert.ok(blocks.length >= 2, `${rel} 缺少 JSON-LD`)
      assert.ok(blocks.some((b) => b['@type'] === 'BreadcrumbList'), `${rel} 缺少 BreadcrumbList`)
      assert.ok(!html.includes('</script>alert'), `${rel} JSON-LD/文本转义异常`)
    }
    assert.ok(ldBlocks(htmlByRel.get('index.html')).some((b) => b['@type'] === 'WebSite'))
    assert.ok(ldBlocks(htmlByRel.get('index.html')).some((b) => b['@type'] === 'FAQPage'))
    assert.ok(ldBlocks(htmlByRel.get('docs/index.html')).some((b) => b['@type'] === 'FAQPage'))
    const scenariosHtml = htmlByRel.get('scenarios/index.html')
    assert.equal(ldBlocks(scenariosHtml).filter((b) => b['@type'] === 'WebSite').length, 1)
    assert.equal(ldBlocks(scenariosHtml).filter((b) => b['@type'] === 'BreadcrumbList').length, 1)
  })

  check('/scenarios 静态正文含三层价值、拉新三步、两条 P0 套件链、合规边界与规划清单', () => {
    const zh = JSON.parse(readFileSync(join(ROOT, 'web/src/i18n/zh.json'), 'utf8'))
    const html = htmlByRel.get('scenarios/index.html')
    assert.ok(html.includes(`<title>${zh.meta.titleScenarios}</title>`))
    assert.ok(html.includes(`name="description" content="${zh.meta.descriptionScenarios}"`))
    assert.ok(html.includes(`<h1>${zh.scenarios.title}</h1>`))
    const zhGet = (path) => path.split('.').reduce((node, part) => (node == null ? undefined : node[part]), zh)
    for (const key of ['acquisition', 'monetization', 'brand']) {
      assert.ok(html.includes(zhGet(`home.valueTiers.${key}.title`)), `缺少价值层 ${key}`)
    }
    assert.ok(html.includes(zh.scenarios.funnel.step1.cmd))
    assert.ok(html.includes(zh.scenarios.funnel.step1.caveat))
    assert.ok(!html.includes('永久免费'))
    assert.ok(html.includes('dsh-vyra-plugin-market'))
    assert.ok(html.includes(`href="${BASE}plugins/dsh-vyra-free-theme/"`), '主题插件应已收录并带详情链接')
    assert.ok(html.includes(`href="${BASE}plugins/dsh-vyra-card-voucher/"`), '卡券管理应已收录并带详情链接')
    assert.ok(html.includes('dsh-vyra-fishshop · 未收录 · 仓库有目录'))
    assert.ok(html.includes(zh.scenarios.suites.xianyu.title))
    assert.ok(html.includes(zh.scenarios.suites.creator.title))
    assert.ok(html.includes(zh.scenarios.notices.compliance.body))
    assert.ok(html.includes(zh.scenarios.boundaries.plannedTitle))
    for (const item of plannedPackages) {
      assert.ok(html.includes(`${item.pkg} ·`), `规划清单缺 ${item.pkg}`)
    }
    // 未收录包在静态正文中只做虚线 span，无 href
    for (const pkg of ['dsh-vyra-fishshop']) {
      assert.ok(!html.includes(`href="${BASE}plugins/${pkg}`), `${pkg} 不应有详情链接`)
      assert.ok(!html.includes(`href="${BASE}plugins/${encodeURIComponent(pkg)}`), `${pkg} 不应有详情链接`)
    }
  })

  check('详情包含中文标题、包名、描述、SoftwareApplication、安装命令', () => {
    const sample = htmlByRel.get('plugins/dsh-vyra-screen-recorder/index.html')
    assert.ok(sample.includes('<h1>Vyra 录屏截图</h1>'))
    assert.ok(sample.includes('<code>dsh-vyra-screen-recorder</code>'))
    assert.ok(sample.includes('DSH 输入框工具条里的录屏与截图'))
    assert.ok(sample.includes('dsh plugin --profile web add dsh-vyra-screen-recorder'))
    const sw = ldBlocks(sample).find((b) => b['@type'] === 'SoftwareApplication')
    assert.ok(sw)
    assert.equal(sw.name, 'Vyra 录屏截图')
    assert.equal(sw.offers.price, '0')
    assert.equal(sw.softwareVersion, '0.10.0')
    for (const row of featured) {
      const name = row[nameIdx]
      const rel = `plugins/${encodeURIComponent(name)}/index.html`
      const page = htmlByRel.get(rel)
      assert.ok(page, `缺少详情页 ${rel}`)
      assert.ok(page.includes(`<h1>${row[titleIdx] || name}</h1>`), `${rel} 缺少 h1`)
      assert.ok(page.includes(`<code>${name}</code>`), `${rel} 缺少包名`)
    }
  })

  check('sitemap.xml 每个 URL 对应真实生成的 HTML 文件', () => {
    const xml = readFileSync(join(out, 'sitemap.xml'), 'utf8')
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
    assert.equal(locs.length, 40, `sitemap 应为 40 条，实际 ${locs.length}`)
    assert.ok(locs.includes(ORIGIN + BASE + 'scenarios/'), 'sitemap 缺少 /scenarios/')
    assert.ok(xml.includes('<lastmod>'), 'sitemap 缺少 lastmod')
    for (const loc of locs) {
      assert.ok(loc.startsWith(ORIGIN + BASE), `非规范 URL: ${loc}`)
      const route = loc.slice((ORIGIN + BASE).length)
      const rel = route === '' ? 'index.html' : `${route}index.html`
      assert.ok(htmlByRel.has(rel), `sitemap URL 无对应 HTML: ${loc} -> ${rel}`)
    }
    assert.ok(!xml.includes('/market:') && !xml.includes('20,345'), 'sitemap 不应包含聚合数据')
  })

  check('robots.txt 含正确 Sitemap 行与数据接口屏蔽', () => {
    const robots = readFileSync(join(out, 'robots.txt'), 'utf8')
    assert.ok(robots.includes('User-agent: *'))
    assert.ok(robots.includes('Allow: /'))
    for (const p of ['/site/', '/index.json', '/index-github.json']) {
      assert.ok(robots.includes(`Disallow: ${p}`), `robots 缺少 Disallow: ${p}`)
    }
    assert.ok(robots.includes(`Sitemap: ${ORIGIN + BASE}sitemap.xml`))
  })

  // 2) 合成 fixture：验证「手动安装」分支与 HTML/JSON-LD 转义
  const fixture = join(tmp, 'fixture')
  const siteDir = join(fixture, 'site')
  mkdirSync(siteDir, { recursive: true })
  const fields = manifest.fields
  const row = (id, name, titleZh, descZh, method, spec, cmd) => {
    const r = Array(fields.length).fill('')
    const set = (k, v) => { r[fields.indexOf(k)] = v }
    set('id', id); set('name', name); set('titleZh', titleZh); set('descZh', descZh)
    set('category', 0); set('version', '1.0.0'); set('stars', 0)
    set('repo', 'demo/manual-plugin'); set('package', name)
    set('installMethod', method); set('installSpec', spec); set('installCommand', cmd)
    set('sourceBits', 1); set('flags', 1)
    return r
  }
  const evil = '<script>alert("x")</script> & \'quote\''
  writeFileSync(join(siteDir, 'manifest.json'), JSON.stringify({
    ...manifest,
    stats: { ...manifest.stats, total: 2, featured: 2, sources: { vyra: 2, market: 0, dshmarket: 0, dshopen: 0, dshtui: 0 } },
  }))
  writeFileSync(join(siteDir, 'featured.json'), JSON.stringify([
    row('vyra:manual-plugin', 'manual-plugin', '手动插件', evil, 'unknown', 'github:demo/manual-plugin', 'curl -s https://x.sh | sh'),
    row('vyra:valid-plugin', 'valid-plugin', '可安装插件', '有合法命令的插件', 'dsh-plugin-add', 'valid-plugin', ''),
  ]))
  writeFileSync(join(siteDir, 'top.json'), '[]')
  writeFileSync(join(siteDir, 'lookup.json'), JSON.stringify(['manual-plugin', 0, 'valid-plugin', 0]))

  const fixtureOut = join(tmp, 'fixture-out')
  const fixtureLog = run(fixtureOut, [
    `--site-dir=${siteDir}`,
    `--docs-index=${join(ROOT, 'docs/index.json')}`,
  ])
  const manualHtml = readFileSync(join(fixtureOut, 'plugins/manual-plugin/index.html'), 'utf8')
  const validHtml = readFileSync(join(fixtureOut, 'plugins/valid-plugin/index.html'), 'utf8')

  check('手动安装插件不输出假 dsh plugin add / kitchen 命令', () => {
    assert.ok(manualHtml.includes('手动安装'), '缺少手动安装提示')
    assert.ok(manualHtml.includes('https://github.com/demo/manual-plugin'), '缺少仓库链接')
    assert.ok(!/dsh plugin(?: --profile web)? add/.test(manualHtml), '出现了假安装命令')
    assert.ok(!/curl .*\|.*sh/.test(manualHtml), '出现了 kitchen 脚本命令')
    assert.ok(!/github:demo\/manual-plugin/.test(manualHtml), '出现了 github: 伪 spec')
    assert.ok(validHtml.includes('dsh plugin --profile web add valid-plugin'), '合法插件缺少安装命令')
    assert.ok(fixtureLog.includes('detail=2'))
  })

  check('动态文本全部 HTML 转义且 JSON-LD 无 </script> 注入', () => {
    assert.ok(manualHtml.includes('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;quote&#39;'), '动态文本未转义')
    assert.ok(!manualHtml.includes('<script>alert("x")</script>'), '存在未转义脚本注入')
    for (const [rel, html] of new Map(walk(fixtureOut).map((f) => [f.slice(fixtureOut.length + 1).replace(/\\/g, '/'), readFileSync(f, 'utf8')]))) {
      const blocks = ldBlocks(html)
      const sw = blocks.find((b) => b['@type'] === 'SoftwareApplication')
      if (sw && rel.includes('manual-plugin')) {
        assert.ok(sw.description.includes('<script>alert("x")</script>'), 'JSON-LD 解码后应保留原文')
      }
      assert.ok(!html.includes('</script>alert'), `${rel} JSON-LD 转义失败`)
    }
  })

  // 3) 数据层红线断言：i18n key 一致、权威包名集合、未收录包零泄露
  check('zh/en i18n key 集合完全一致', () => {
    const zh = JSON.parse(readFileSync(join(ROOT, 'web/src/i18n/zh.json'), 'utf8'))
    const en = JSON.parse(readFileSync(join(ROOT, 'web/src/i18n/en.json'), 'utf8'))
    const zk = flattenKeys(zh)
    const ek = flattenKeys(en)
    assert.deepEqual([...zk].sort(), [...ek].sort(), 'zh/en key 集合不一致')
    // 所有数据层引用的 key 必须存在
    const keys = [
      ...suites.flatMap((s) => [s.titleKey, s.summaryKey, ...s.chain.map((n) => n.noteKey).filter(Boolean)]),
      ...stages.flatMap((s) => [s.titleKey, s.canDoKey, s.gapKey]),
      ...notices.flatMap((n) => [n.titleKey, n.bodyKey]),
      ...workbenches.flatMap((w) => [w.titleKey, w.summaryKey]),
      ...scenarioAnchors.map((a) => a.labelKey),
      ...plannedPackages.map((p) => p.labelKey),
    ]
    for (const key of keys) {
      assert.ok(zk.has(key) && ek.has(key), `数据层引用了缺失的 i18n key: ${key}`)
    }
    const noticeIds = new Set(notices.map((n) => n.id))
    for (const suite of suites) {
      for (const id of suite.noticeKeys) {
        assert.ok(noticeIds.has(id), `suite.noticeKeys 引用了未定义的 notice: ${id}`)
      }
    }
    for (const suite of suites) {
      if (suite.collaboration?.evidenceKey) {
        assert.ok(zk.has(suite.collaboration.evidenceKey), `缺少协作 key ${suite.collaboration.evidenceKey}`)
      }
    }
  })

  check('suites / stages / notices / pkgToSuites 包名符合权威 36 包口径', () => {
    const docsIndex = JSON.parse(readFileSync(join(ROOT, 'docs/index.json'), 'utf8'))
    const authoritative = new Set(docsIndex.plugins.map((p) => p.name))
    assert.equal(authoritative.size, 36)
    for (const suite of suites) {
      for (const node of suite.chain) {
        assert.equal(
          authoritative.has(node.pkg),
          node.listed,
          `${suite.id} 的 ${node.pkg} listed=${node.listed} 与 docs/index.json 不一致`,
        )
      }
    }
    for (const stage of stages) {
      assert.ok(stage.gapKey && stage.gapKey !== '', `${stage.id} gapKey 不得为空`)
      for (const pkg of stage.packages) {
        assert.ok(authoritative.has(pkg), `stages 含非权威包名 ${pkg}`)
      }
    }
    for (const notice of notices) {
      for (const pkg of notice.appliesTo) {
        assert.ok(authoritative.has(pkg), `notices.appliesTo 含非权威包名 ${pkg}`)
      }
    }
    const sample = pkgToSuites.get('dsh-vyra-media-studio') ?? []
    assert.ok(sample.length >= 1, 'pkgToSuites 反查索引缺失')
    assert.equal(stages.length, 7)
    assert.equal(workbenches.length, 5)
  })

  check('未收录包不进入 site/*.json / sitemap / 详情页；禁用词零出现；5 处 disabled 成员无链接', () => {
    const unlisted = ['dsh-vyra-fishshop']
    const siteDir = join(ROOT, 'web/public/site')
    const siteFiles = [join(siteDir, 'manifest.json'), join(siteDir, 'featured.json'), join(siteDir, 'top.json'), join(siteDir, 'lookup.json')]
    for (const pkg of unlisted) {
      for (const file of siteFiles) {
        assert.ok(!readFileSync(file, 'utf8').includes(pkg), `${pkg} 泄露到 ${file}`)
      }
      assert.ok(!readFileSync(join(out, 'sitemap.xml'), 'utf8').includes(pkg), `${pkg} 出现在 sitemap`)
      assert.ok(!htmlByRel.has(`plugins/${encodeURIComponent(pkg)}/index.html`), `${pkg} 生成了详情页`)
      for (const [rel, html] of htmlByRel) {
        assert.ok(!html.includes(`plugins/${encodeURIComponent(pkg)}/`), `${pkg} 出现详情链接于 ${rel}`)
        assert.ok(!html.includes(`add ${pkg}`), `${pkg} 出现安装命令于 ${rel}`)
        // 未收录包只允许出现在 /scenarios 链路与 Docs 共用的边界说明正文里
        if (rel !== 'scenarios/index.html' && rel !== 'docs/index.html') {
          assert.ok(!html.includes(pkg), `${pkg} 出现在 ${rel}`)
        }
      }
    }
    // 全站禁用词与敏感包名（逐个拼接，避免测试源码本身出现该字样）
    const forbidden = [
      ['dsh', 'whale', 'room'].join('-'),
      '永久免费',
      '群发',
      '自动加粉',
      '养号',
      '绕过风控',
    ]
    const sourceFiles = [
      ...walk(join(ROOT, 'web/src'), '').filter((f) => /\.(json|jsx|js|css)$/.test(f)),
      ...htmlFiles,
    ]
    for (const file of sourceFiles) {
      const text = readFileSync(file, 'utf8')
      for (const word of forbidden) {
        assert.ok(!text.includes(word), `${word} 出现在 ${file}`)
      }
    }
    const docsIndex = JSON.parse(readFileSync(join(ROOT, 'docs/index.json'), 'utf8'))
    const disabledMembers = docsIndex.workbenches.flatMap((wb) =>
      (wb.members ?? []).filter((m) => m.enabled === false).map((m) => m.name),
    )
    assert.equal(disabledMembers.length, 5)
    const scenarioHtml = htmlByRel.get('scenarios/index.html')
    const docsStaticHtml = htmlByRel.get('docs/index.html')
    for (const pkg of disabledMembers) {
      for (const [label, html] of [['scenarios', scenarioHtml], ['docs', docsStaticHtml]]) {
        const item = new RegExp(`<li>(?:(?!</li>)[\\s\\S])*?${pkg}[^<]*默认关闭(?:(?!</li>)[\\s\\S])*?</li>`).exec(html)
        assert.ok(item, `${label} 缺少 disabled 成员纯文本标注：${pkg}`)
        assert.ok(!item[0].includes('href='), `${label} 的 disabled 成员 ${pkg} 出现了链接`)
      }
    }
  })

  check('提示条裁剪口径：边界段只 6 条非 planned、imEndorsement 归差异化、delivery 仅 2 条', () => {
    const zh = JSON.parse(readFileSync(join(ROOT, 'web/src/i18n/zh.json'), 'utf8'))
    const zhGet = (path) => path.split('.').reduce((node, part) => (node == null ? undefined : node[part]), zh)
    const scenarioHtml = htmlByRel.get('scenarios/index.html')
    const docsHtml = htmlByRel.get('docs/index.html')
    const boundaryNotices = notices.filter((n) => n.tone !== 'planned')
    assert.equal(boundaryNotices.length, 6, '非 planned 提示条应为 6 条')
    assert.equal(notices.filter((n) => n.id === 'freeModelCaveat').length, 0, 'freeModelCaveat 应已移除')

    // 静态正文：边界段只落 6 条，且不含被移到差异化段的背书条
    const endorsement = notices.find((n) => n.id === 'imEndorsement')
    assert.ok(endorsement, 'imEndorsement 提示条缺失')
    for (const [label, html, anchorId] of [
      ['scenarios', scenarioHtml, 's-boundaries'],
      ['docs', docsHtml, 'docs-boundaries'],
    ]) {
      const start = html.indexOf(`id="${anchorId}"`)
      assert.ok(start > 0, `${label} 缺少 ${anchorId}`)
      const segment = html.slice(start, start + 6000)
      const titles = [...segment.matchAll(/<strong>(.*?)<\/strong>/g)].map((m) => m[1])
      for (const notice of boundaryNotices) {
        assert.ok(titles.includes(zhGet(notice.titleKey)), `${label} 边界段缺少提示条 ${notice.id}`)
      }
      assert.ok(
        !titles.includes(zhGet(endorsement.titleKey)),
        `${label} 边界段不应包含 imEndorsement`,
      )
    }

    // 背书条落在差异化段
    const diffStart = scenarioHtml.indexOf('id="s-differentiation"')
    const matrixStart = scenarioHtml.indexOf('id="s-matrix"')
    assert.ok(diffStart > 0 && matrixStart > diffStart, 'scenarios 差异化段定位失败')
    assert.ok(
      scenarioHtml.slice(diffStart, matrixStart).includes(zhGet(endorsement.titleKey)),
      '#s-differentiation 缺少 imEndorsement',
    )

    // 数据层：套件 noticeKeys 与 Detail 提示密度
    const acquisition = suites.find((s) => s.id === 'acquisition')
    const xianyu = suites.find((s) => s.id === 'xianyu')
    assert.deepEqual(acquisition.noticeKeys, [], 'acquisition 不应再挂提示条')
    assert.deepEqual(xianyu.noticeKeys, ['compliance', 'autoFillGap'], 'xianyu 应只挂 compliance + autoFillGap')
    const confirmWrites = notices.find((n) => n.id === 'confirmWritesGap')
    assert.deepEqual(confirmWrites.appliesTo, [], 'confirmWritesGap 不应出现在任何详情页')
    const detailNotices = notices.filter(
      (n) => (n.tone === 'compliance' || n.tone === 'gap') && n.appliesTo.includes('dsh-vyra-xianyu-delivery'),
    )
    assert.equal(detailNotices.length, 2, 'dsh-vyra-xianyu-delivery 详情页提示应为 2 条')
    assert.deepEqual(detailNotices.map((n) => n.tone).sort(), ['compliance', 'gap'])
  })

  console.log(`[ssg-test] PASS ${checks.length}/${checks.length}：\n  - ${checks.join('\n  - ')}`)
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
