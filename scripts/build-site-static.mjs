#!/usr/bin/env node
/**
 * 构建期静态页生成（P0/P1）：把目录数据预渲染为真实 HTML，解决 GitHub Pages 上
 * 详情页 404 / 无正文 / 无 canonical·OG·Schema 的问题。
 *
 * 用法：
 *   node scripts/build-site-static.mjs                     # 输出到 web/dist（CI）
 *   node scripts/build-site-static.mjs --out=.cache/ssg     # 输出到临时目录自测
 *   node scripts/build-site-static.mjs --site-dir=<dir>     # 使用自定义 site 数据目录
 *   node scripts/build-site-static.mjs --template=<file>    # 使用指定 Vite index.html 模板
 *
 * 环境变量：
 *   SITE_BASE     站点基础路径，默认从 Vite 模板 script src 前缀推断，兜底 /dsh-vyra-plugins/
 *   SITE_ORIGIN   站点 origin，默认 https://lanxiake.github.io
 *
 * 设计约束：
 * - 不修改 web/src，不重新跑 Vite；只复用 web/dist/index.html 里已打好的资产标签与 #root。
 * - 静态正文放在 #root > #ssg-content，React 挂载后由 SPA 接管，避免首屏双份内容。
 * - 只生成 34 个自有插件 + 精选条目详情，绝不为 20,345 条聚合数据批量建页。
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { CATEGORY_ORDER, CATEGORY_LABELS } from '../web/src/logic/categories.js'
import {
  notices,
  plannedPackages,
  scenarioAnchors,
  stages,
  suiteById,
  suites,
} from '../web/src/data/scenarios.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_ORIGIN = 'https://lanxiake.github.io'
const DEFAULT_BASE = '/dsh-vyra-plugins/'
const SITE_NAME = 'Vyra × DSH 插件目录'
const HOME_TITLE = 'Vyra × DSH 插件目录 | DeepSeek Harness 社区插件市场'

/** 与 web/index.html 完全一致的同步主题/语言防闪色脚本（localStorage 契约见 Team 同步）。 */
const THEME_BOOTSTRAP =
  "<script>(function(){try{var r=document.documentElement,t=localStorage.getItem('vyra-site.theme');" +
  "if(t!=='auto'&&t!=='dark'&&t!=='light')t='dark';" +
  "var d=t==='auto'?(!window.matchMedia||window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):t;" +
  "r.dataset.theme=d;r.style.colorScheme=d;" +
  "var l=localStorage.getItem('vyra-site.lang');" +
  "if(l==='zh'||l==='en')r.lang=l==='zh'?'zh-CN':'en';" +
  "}catch(e){}})();</script>"

/** 在 React 挂载前标记静态内容，挂载后隐藏静态正文，避免首屏双份内容闪烁。 */
const SSG_GUARD =
  '<script>(function(){var r=document.documentElement;r.dataset.ssg="static";' +
  'try{var root=document.getElementById("root");if(!root)return;' +
  'var o=new MutationObserver(function(){var hit=false;for(var i=0;i<root.children.length;i++){' +
  'var el=root.children[i];if(el.id!=="ssg-content"&&el.tagName!=="STYLE"&&el.tagName!=="SCRIPT"){hit=true;break;}}' +
  'if(hit){r.dataset.ssg="mounted";o.disconnect();}});' +
  'o.observe(root,{childList:true});}catch(e){}})();</script>'

/** 仅作用于 #ssg-content 的最小可读样式，配色与「精密仪表台」深色一致。 */
const SSG_CSS = `<style id="ssg-style">
#ssg-content{--ssg-bg:#0C1017;--ssg-card:#161E2B;--ssg-fg:#EDF2F8;--ssg-muted:#A9B6C9;--ssg-cyan:#58C4FF;--ssg-amber:#F3B96B;--ssg-line:#273344;
color:var(--ssg-fg);background:var(--ssg-bg);font:15px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
min-height:100vh;padding:28px max(20px,calc((100% - 1120px)/2)) 64px;box-sizing:border-box}
html[data-ssg="mounted"] #ssg-content{display:none}
#root:has(> .app) #ssg-content{display:none}
#ssg-content *{box-sizing:border-box}
#ssg-content a{color:var(--ssg-cyan);text-decoration:none}
#ssg-content a:hover{text-decoration:underline}
#ssg-content h1{font-size:clamp(1.75rem,3.4vw,2.5rem);font-weight:700;line-height:1.25;letter-spacing:-.02em;margin:.4em 0 .5em}
#ssg-content h2{font-size:1.25rem;font-weight:650;line-height:1.4;margin:2.2em 0 .7em;padding-bottom:.4em;border-bottom:1px solid var(--ssg-line)}
#ssg-content h3{font-size:1.05rem;font-weight:600;line-height:1.45;margin:0 0 .35em}
#ssg-content p{margin:.45em 0;color:var(--ssg-fg)}
#ssg-content .ssg-muted,#ssg-content .ssg-sub{color:var(--ssg-muted)}
#ssg-content .ssg-sub{font-size:1.05rem;max-width:68ch}
#ssg-content .ssg-kicker{color:var(--ssg-amber);font-size:.78rem;font-weight:600;letter-spacing:.14em;text-transform:uppercase;margin:0}
#ssg-content .ssg-nav{display:flex;flex-wrap:wrap;gap:18px;padding-bottom:18px;border-bottom:1px solid var(--ssg-line);margin-bottom:28px;font-size:.9rem}
#ssg-content .ssg-brand{font-weight:700;color:var(--ssg-fg)}
#ssg-content .ssg-crumb{font-size:.85rem;color:var(--ssg-muted);margin:0 0 12px}
#ssg-content .ssg-crumb ol{list-style:none;display:flex;flex-wrap:wrap;gap:8px;margin:0;padding:0}
#ssg-content .ssg-crumb li+li::before{content:"/";margin-right:8px;color:var(--ssg-line)}
#ssg-content .ssg-stats{list-style:none;display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;padding:0;margin:24px 0}
#ssg-content .ssg-stats li{background:var(--ssg-card);border:1px solid var(--ssg-line);border-radius:10px;padding:14px 16px}
#ssg-content .ssg-stats strong{display:block;font-size:1.5rem;color:var(--ssg-cyan);line-height:1.3}
#ssg-content .ssg-stats span{color:var(--ssg-muted);font-size:.85rem}
#ssg-content .ssg-grid{list-style:none;display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:14px;padding:0;margin:16px 0}
#ssg-content .ssg-card{background:var(--ssg-card);border:1px solid var(--ssg-line);border-radius:10px;padding:16px 18px}
#ssg-content .ssg-card p{color:var(--ssg-muted);font-size:.9rem;margin:.4em 0 0}
#ssg-content .ssg-meta{color:var(--ssg-amber);font-size:.8rem;margin-top:8px;display:flex;gap:10px;flex-wrap:wrap}
#ssg-content .ssg-plain{list-style:none;padding:0;margin:14px 0;display:grid;gap:8px}
#ssg-content .ssg-plain li{background:var(--ssg-card);border:1px solid var(--ssg-line);border-radius:8px;padding:10px 14px}
#ssg-content code{font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;font-size:.88em;background:#0F1622;color:var(--ssg-amber);border:1px solid var(--ssg-line);border-radius:5px;padding:2px 6px;word-break:break-all}
#ssg-content pre{background:#0F1622;border:1px solid var(--ssg-line);border-radius:8px;padding:14px 16px;overflow-x:auto}
#ssg-content pre code{border:0;background:none;padding:0;color:var(--ssg-fg)}
#ssg-content dl{margin:14px 0}
#ssg-content dt{font-weight:600;margin-top:12px}
#ssg-content dd{margin:4px 0 0;color:var(--ssg-muted)}
#ssg-content .ssg-faq details{background:var(--ssg-card);border:1px solid var(--ssg-line);border-radius:8px;padding:10px 14px;margin:8px 0}
#ssg-content .ssg-faq summary{cursor:pointer;font-weight:600}
#ssg-content .ssg-faq p{color:var(--ssg-muted);font-size:.92rem}
#ssg-content .ssg-unlisted{display:inline-block;border:1px dashed var(--ssg-muted);border-radius:6px;padding:2px 8px;color:var(--ssg-muted);font-size:.86rem}
#ssg-content .ssg-chain{list-style:none;display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:0;margin:12px 0}
</style>`

// ---------------------------------------------------------------------------
// 基础工具
// ---------------------------------------------------------------------------

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function jsonLd(data) {
  const json = JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
  return `<script type="application/ld+json">${json}</script>`
}

function parseArgs(argv) {
  const opts = { out: null, template: null, siteDir: null, docsIndex: null }
  for (const arg of argv) {
    if (arg.startsWith('--out=')) opts.out = arg.slice(6)
    else if (arg.startsWith('--template=')) opts.template = arg.slice(11)
    else if (arg.startsWith('--site-dir=')) opts.siteDir = arg.slice(11)
    else if (arg.startsWith('--docs-index=')) opts.docsIndex = arg.slice(13)
  }
  return opts
}

function normalizeBase(raw) {
  if (!raw || raw === '/') return '/'
  let base = String(raw).trim()
  if (!base.startsWith('/')) base = '/' + base
  if (!base.endsWith('/')) base += '/'
  return base
}

function inferBase(templateHtml) {
  const srcMatch = templateHtml.match(/<script\b[^>]*\btype=["']module["'][^>]*\bsrc=["']([^"']+)["']/i)
    ?? templateHtml.match(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*\btype=["']module["']/i)
  if (!srcMatch) return DEFAULT_BASE
  const src = srcMatch[1]
  const assetIdx = src.indexOf('/assets/')
  if (assetIdx <= 0) return DEFAULT_BASE
  return normalizeBase(src.slice(0, assetIdx))
}

function attr(tag, name) {
  const m = new RegExp(`\\b${name}=["']([^"']*)["']`, 'i').exec(tag)
  return m ? m[1] : ''
}

/** 提取 Vite 已打好的 module script / stylesheet / icon 等资产标签，原样复用。 */
function extractAssetTags(templateHtml, base) {
  const tags = []
  const re = /<(script|link)\b([^>]*)>/gi
  let m
  while ((m = re.exec(templateHtml)) !== null) {
    const [openTag, rawName] = m
    const name = rawName.toLowerCase()
    const type = attr(openTag, 'type').toLowerCase()
    const rel = attr(openTag, 'rel').toLowerCase()
    if (name === 'script' && type === 'module' && attr(openTag, 'src')) {
      const closeIdx = templateHtml.indexOf('</script>', re.lastIndex)
      tags.push(closeIdx === -1 ? openTag : templateHtml.slice(m.index, closeIdx + '</script>'.length))
      if (closeIdx !== -1) re.lastIndex = closeIdx + '</script>'.length
    } else if (name === 'link' && (rel === 'stylesheet' || rel === 'icon') && attr(openTag, 'href')) {
      tags.push(openTag)
    }
  }
  if (!tags.some((t) => /rel=["']icon["']/i.test(t))) {
    tags.push(`<link rel="icon" href="${esc(base)}favicon.svg" type="image/svg+xml" />`)
  }
  return tags
}

function safeExternalUrl(value) {
  const s = String(value ?? '').trim()
  if (!/^https?:\/\/\S+$/i.test(s)) return ''
  return s
}

function formatNumber(n) {
  const num = Number(n)
  return Number.isFinite(num) ? num.toLocaleString('en-US') : '0'
}

/** meta description 截断到自然句读，避免把中文描述截在半句话。 */
function summarize(text, max = 155) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (s.length <= max) return s
  const head = s.slice(0, max - 1)
  const cut = Math.max(head.lastIndexOf('。'), head.lastIndexOf('！'), head.lastIndexOf('；'), head.lastIndexOf('，'))
  return (cut >= 60 ? head.slice(0, cut + 1) : head) + '…'
}

function lastmod() {
  try {
    return execFileSync('git', ['log', '-1', '--format=%cI'], { cwd: ROOT, encoding: 'utf8' }).trim()
  } catch {
    return new Date().toISOString().slice(0, 10)
  }
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

// ---------------------------------------------------------------------------
// 安装命令判定：与 web/src/logic/install-info.mjs 口径一致，绝不输出假命令
// ---------------------------------------------------------------------------

const PLUGIN_ADD = 'dsh plugin --profile web add '

/** 与 web/src/logic/install-info.mjs 的 isKitchenCommand 完全一致。 */
function isKitchenCommand(text) {
  const s = String(text || '')
  if (!s) return false
  if (/curl\b[\s\S]*\|\s*(?:sudo\s+)?(?:ba)?sh\b/i.test(s)) return true
  if (/\birm\b[\s\S]*\|\s*iex\b/i.test(s)) return true
  if (/\bnpm\s+(?:install|i)\s+(?:-g|--global)\b/i.test(s)) return true
  if (/\bgit\s+clone\b/i.test(s)) return true
  return /仓库到/.test(s)
}

function isGithubSpec(value) {
  return /^(github:|git\+)/i.test(String(value || '').trim())
}

function isTgzUrl(value) {
  return /^https:\/\/\S+\.(?:tgz|tar\.gz)(?:[?#]\S*)?$/i.test(String(value || '').trim())
}

function isNpmName(value) {
  const s = String(value || '').trim()
  if (!s || /\s/.test(s)) return false
  if (isGithubSpec(s) || /^https?:/i.test(s) || isKitchenCommand(s)) return false
  if (s.startsWith('@')) return /^@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/i.test(s)
  if (s.includes('/')) return false
  return /^[a-z0-9][a-z0-9._-]*$/i.test(s)
}

function asPluginAddSpec(value) {
  const s = String(value || '').trim()
  if (!s || isKitchenCommand(s) || isGithubSpec(s)) return null
  return isTgzUrl(s) || isNpmName(s) ? s : null
}

/** 与 web/src/logic/install.js 的 installCommandOf 完全同口径。 */
function executableInstall(row) {
  const method = String(row.installMethod || '').trim()
  if (!['dsh-plugin-add', 'npm-global', 'git-clone'].includes(method)) return null
  const command = String(row.installCommand || '').trim()
  if (command !== '' && !isKitchenCommand(command)) return command
  if (method === 'dsh-plugin-add') {
    const safe = asPluginAddSpec(String(row.installSpec || '').trim())
    return safe ? PLUGIN_ADD + safe : null
  }
  return null
}

// ---------------------------------------------------------------------------
// 页面渲染
// ---------------------------------------------------------------------------

function renderDocument({ base, origin, title, description, canonicalPath, assetTags, jsonLdBlocks, bodyHtml }) {
  const canonical = origin + base + canonicalPath.replace(/^\/+/, '')
  const ogTags = [
    '<meta property="og:type" content="website" />',
    `<meta property="og:site_name" content="${esc(SITE_NAME)}" />`,
    '<meta property="og:locale" content="zh_CN" />',
    `<meta property="og:title" content="${esc(title)}" />`,
    `<meta property="og:description" content="${esc(description)}" />`,
    `<meta property="og:url" content="${esc(canonical)}" />`,
    '<meta name="twitter:card" content="summary_large_image" />',
  ].join('\n    ')

  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="dark light" />
    <meta name="theme-color" content="#0C1017" />
    <title>${esc(title)}</title>
    <meta name="description" content="${esc(description)}" />
    <link rel="canonical" href="${esc(canonical)}" />
    ${ogTags}
    ${assetTags.join('\n    ')}
    ${SSG_CSS}
    ${THEME_BOOTSTRAP}
    ${SSG_GUARD}
    ${jsonLdBlocks.map(jsonLd).join('\n    ')}
  </head>
  <body>
    <div id="root"><div id="ssg-content">${bodyHtml}</div></div>
  </body>
</html>
`
}

function linkHref(base, route) {
  const clean = route.replace(/^\/+/, '')
  return esc(base + clean)
}

function navHtml(base) {
  return `<nav class="ssg-nav" aria-label="主导航">` +
    `<a class="ssg-brand" href="${linkHref(base, '')}">${esc(SITE_NAME)}</a>` +
    `<a href="${linkHref(base, 'plugins/')}">插件市场</a>` +
    `<a href="${linkHref(base, 'scenarios/')}">场景</a>` +
    `<a href="${linkHref(base, 'docs/')}">使用说明</a>` +
    `</nav>`
}

function breadcrumbHtml(base, items) {
  const lis = items.map((item, i) => {
    const isLast = i === items.length - 1
    const content = item.href && !isLast
      ? `<a href="${linkHref(base, item.href)}">${esc(item.name)}</a>`
      : esc(item.name)
    return `<li${isLast ? ' aria-current="page"' : ''}>${content}</li>`
  }).join('')
  return `<nav class="ssg-crumb" aria-label="面包屑"><ol>${lis}</ol></nav>`
}

function breadcrumbJsonLd(base, origin, items) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: item.name,
      item: origin + base + item.href.replace(/^\/+/, ''),
    })),
  }
}

function websiteJsonLd(base, origin, description) {
  return {
    '@type': 'WebSite',
    name: SITE_NAME,
    url: origin + base,
    description,
    inLanguage: 'zh-CN',
    potentialAction: {
      '@type': 'SearchAction',
      target: `${origin + base}plugins/?q={search_term_string}`,
      'query-input': 'required name=search_term_string',
    },
  }
}

function faqJsonLd(faqs) {
  return {
    '@type': 'FAQPage',
    mainEntity: faqs.map(([q, a]) => ({
      '@type': 'Question',
      name: q,
      acceptedAnswer: { '@type': 'Answer', text: a },
    })),
  }
}

function faqHtml(faqs) {
  return faqs.map(([q, a]) =>
    `<details class="ssg-faq"><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`,
  ).join('')
}

function detailRoute(name) {
  return `plugins/${encodeURIComponent(name)}/`
}

/** 为带 / 或 @ 的包名同时产出原始路径副本，兼容 GitHub Pages 是否解码 %2F 的差异。 */
function detailPaths(name) {
  const encoded = detailRoute(name)
  const raw = `plugins/${name}/`
  return raw === encoded ? [encoded] : [encoded, raw]
}

function cardHtml(base, p) {
  const title = p.titleZh || p.titleEn || p.name
  const url = linkHref(base, detailRoute(p.name))
  const meta = []
  if (p.version) meta.push(`<span>v${esc(String(p.version).replace(/^v/i, ''))}</span>`)
  if (Number(p.stars) > 0) meta.push(`<span>★ ${formatNumber(p.stars)}</span>`)
  meta.push(`<span>${esc(CATEGORY_LABELS[p.category]?.zh ?? p.category ?? '其他')}</span>`)
  return `<li class="ssg-card"><article>` +
    `<h3><a href="${url}">${esc(title)}</a></h3>` +
    `<p><code>${esc(p.name)}</code></p>` +
    (p.descZh ? `<p>${esc(p.descZh)}</p>` : '') +
    `<div class="ssg-meta">${meta.join('')}</div>` +
    `</article></li>`
}

function formatSources(manifest) {
  const names = manifest.sources ?? []
  return Object.entries(manifest.stats?.sources ?? {})
    .filter(([, count]) => Number(count) > 0)
    .map(([id, count]) => ({
      id,
      label: names[id] ?? id,
      count: Number(count),
    }))
}

const HOME_FAQS = [
  ['这个站是什么？',
    'Vyra × DSH 插件目录。这里汇总了多个公开索引源里的 DeepSeek Harness（DSH）插件，按包名和仓库所有者去重，每个都带中文介绍、安装方式和 GitHub Star。'],
  ['插件怎么装？',
    '在 DSH 客户端里打开「设置 → 插件」，搜包名就能装；也可以在终端里跑详情页给出的安装命令。没有现成命令的会标「手动安装」，点开作者仓库照说明来。'],
  ['收录的插件要付费吗？',
    '不用。这个站只整理插件的资料和安装方式，不托管代码；插件由各自的作者维护，绝大多数开源免费。'],
]

function renderHome({ base, origin, assetTags, manifest, featured, top }) {
  const sources = formatSources(manifest)
  const total = Number(manifest.stats?.total ?? 0)
  const vyraCount = Number(manifest.stats?.featured ?? featured.length)
  const description =
    `DeepSeek Harness（DSH）插件目录：汇总 ${sources.length} 个公开索引源、收录 ${formatNumber(total)} 个插件，` +
    `其中 ${vyraCount} 个 Vyra 出品插件带中文说明、版本和安装命令。`

  const body = [
    navHtml(base),
    '<p class="ssg-kicker">DEEPSEEK HARNESS · 插件市场</p>',
    '<h1>Vyra × DSH 插件目录</h1>',
    `<p class="ssg-sub">Everything is a Plugin. ${esc(tz('home.subtitle', { sources: sources.length, total: formatNumber(total) }))}</p>`,
    '<ul class="ssg-stats">' +
      `<li><strong>${formatNumber(total)}</strong><span>${esc(tz('home.statTotal'))}</span></li>` +
      `<li><strong>${vyraCount}</strong><span>${esc(tz('home.statVyra'))}</span></li>` +
      `<li><strong>${sources.length}</strong><span>${esc(tz('home.statSources'))}</span></li>` +
      `<li><strong>${esc(tz('home.upkeep'))}</strong><span>${esc(tz('home.statUpkeep'))}</span></li>` +
      '</ul>',
    `<h2>Vyra 出品 · Star 最高的几个</h2>`,
    `<ul class="ssg-grid">${featured.map((p) => cardHtml(base, p)).join('')}</ul>`,
    '<h2>编辑精选 · 各来源高星插件</h2>',
    '<ul class="ssg-plain">' + top.map((p) => {
      const name = p.titleZh || p.titleEn || p.name
      const repo = safeExternalUrl(p.repo ? `https://github.com/${p.repo}` : p.homepage)
      const ext = repo ? ` · <a href="${esc(repo)}" rel="noopener noreferrer">仓库主页</a>` : ''
      return `<li><strong>${esc(name)}</strong> <code>${esc(p.name)}</code>` +
        (p.descZh || p.descEn ? `<p class="ssg-muted">${esc(p.descZh || p.descEn)}</p>` : '') +
        `<div class="ssg-meta"><span>★ ${formatNumber(p.stars)}</span>${ext}</div></li>`
    }).join('') + '</ul>',
    `<p><a href="${linkHref(base, 'plugins/')}">浏览全部插件 →</a></p>`,
    `<h2>${esc(tz('home.sources'))}</h2>`,
    '<ul class="ssg-plain">' + sources.map((s) =>
      `<li><code>${esc(s.id)}</code> · ${esc(s.label)} · 收录 ${formatNumber(s.count)} 条</li>`,
    ).join('') + '</ul>',
    '<h2>常见问题</h2>',
    `<div class="ssg-faq">${faqHtml(HOME_FAQS)}</div>`,
  ].join('\n')

  return renderDocument({
    base, origin, assetTags,
    title: HOME_TITLE,
    description,
    canonicalPath: '',
    jsonLdBlocks: [
      websiteJsonLd(base, origin, description),
      breadcrumbJsonLd(base, origin, [{ name: '首页', href: '' }]),
      faqJsonLd(HOME_FAQS),
    ],
    bodyHtml: body,
  })
}

function renderCatalog({ base, origin, assetTags, manifest, featured, top }) {
  const title = `插件市场 | ${SITE_NAME}`
  const description =
    `DeepSeek Harness 插件市场：${manifest.categories?.length ?? 0} 个分类、` +
    `${featured.length} 个 Vyra 出品插件带中文说明和安装命令，还有各来源的高星插件。`

  const categories = (manifest.categories ?? []).map((c) => {
    const label = CATEGORY_LABELS[c.key]?.zh ?? c.key
    return `<li><a href="${linkHref(base, `plugins/?category=${encodeURIComponent(c.key)}`)}">${esc(label)}</a>` +
      ` <span class="ssg-muted">(${esc(c.key)}) · ${formatNumber(c.count)} 个插件</span></li>`
  }).join('')

  const body = [
    navHtml(base),
    breadcrumbHtml(base, [{ name: '首页', href: '' }, { name: '插件市场', href: 'plugins/' }]),
    '<h1>DeepSeek Harness 插件市场</h1>',
    `<p class="ssg-sub">共收录 ${formatNumber(manifest.stats?.total)} 个插件。下面这 ${featured.length} 个是 Vyra 出品的，带完整中文说明和安装命令。</p>`,
    '<h2>按分类浏览</h2>',
    `<ul class="ssg-plain">${categories}</ul>`,
    `<h2>Vyra 出品</h2>`,
    `<ul class="ssg-grid">${featured.map((p) => cardHtml(base, p)).join('')}</ul>`,
    '<h2>编辑精选 · 各来源高星插件</h2>',
    '<ul class="ssg-plain">' + top.map((p) => {
      const repo = safeExternalUrl(p.repo ? `https://github.com/${p.repo}` : p.homepage)
      return `<li><strong>${esc(p.titleZh || p.titleEn || p.name)}</strong> <code>${esc(p.name)}</code>` +
        `<div class="ssg-meta"><span>★ ${formatNumber(p.stars)}</span>` +
        (repo ? `<a href="${esc(repo)}" rel="noopener noreferrer">仓库主页</a>` : '') + `</div></li>`
    }).join('') + '</ul>',
  ].join('\n')

  return renderDocument({
    base, origin, assetTags,
    title, description,
    canonicalPath: 'plugins/',
    jsonLdBlocks: [
      websiteJsonLd(base, origin, description),
      breadcrumbJsonLd(base, origin, [
        { name: '首页', href: '' },
        { name: '插件市场', href: 'plugins/' },
      ]),
    ],
    bodyHtml: body,
  })
}

const DOCS_FAQS = [
  ['DeepSeek Harness 是什么？',
    'DeepSeek Harness（DSH）是一个开源智能体运行时，主张「Everything is a Plugin」。这个站收录面向 DSH 的插件与技能，配上中文说明和索引源。'],
  ['怎么装插件？',
    '在 DSH 客户端打开「设置 → 插件」，搜包名就能装；也可以在终端执行 dsh plugin --profile web add <包名>。只有安装方式确实能跑时，详情页才会给出命令。'],
  ['标了「手动安装」的插件怎么办？',
    '有些条目是独立软件、扩展包，或者没写清怎么挂载的仓库，没有可靠的一键命令。点详情页里的仓库链接，照作者的说明装。'],
  ['怎么添加索引源？',
    '在「设置 → 插件 → 索引源」里加入国内 GitCode 或海外 GitHub 地址（docs/index.json 里对应两条），客户端就能浏览全部插件。'],
]

function renderDocs({ base, origin, assetTags, docsIndex, manifest }) {
  const title = `使用说明 | ${SITE_NAME}`
  const description =
    'Vyra × DSH 插件目录的使用说明：插件怎么装、索引源怎么加（国内 GitCode / 海外 GitHub），以及多个来源的数据怎么去重。'

  const domestic = 'https://ghproxy.net/https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/docs/index.json'
  const overseas = 'https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/docs/index-github.json'
  const sources = formatSources(manifest)
  const pluginCount = Array.isArray(docsIndex?.plugins) ? docsIndex.plugins.length : 0

  const body = [
    navHtml(base),
    breadcrumbHtml(base, [{ name: '首页', href: '' }, { name: '使用说明', href: 'docs/' }]),
    '<h1>使用说明</h1>',
    `<p class="ssg-sub">${esc(docsIndex?.description?.zh ?? '面向 DeepSeek Harness 的插件与技能，随 dsh-Veyra fork 维护。')}</p>`,
    '<h2>安装插件</h2>',
    '<p>在 DSH 客户端里打开「设置 → 插件」，搜插件名就能装；也可以在终端里跑详情页给出的命令：</p>',
    '<pre><code>dsh plugin --profile web add &lt;package-name&gt;</code></pre>',
    '<p class="ssg-muted">只有安装方式确实能跑的条目才会给命令；其余的标「手动安装」，附作者仓库的链接。</p>',
    '<h2>添加索引源</h2>',
    '<p>在「设置 → 插件 → 索引源」里加入下面任意一个地址。国内选 GitCode 源，海外选 GitHub 源。</p>',
    '<dl>' +
      `<dt>国内（GitCode / 加速代理）</dt><dd><code>${esc(domestic)}</code></dd>` +
      `<dt>海外（GitHub Raw）</dt><dd><code>${esc(overseas)}</code></dd>` +
      '</dl>',
    '<h2>数据来源</h2>',
    `<p>这里汇总了 ${sources.length} 个索引源、去重后共 ${formatNumber(manifest.stats?.total)} 条记录，` +
      `其中 Vyra 自己的源有 ${pluginCount} 个插件带中文说明。去重看「包名 + 仓库所有者」：同一个包只算一条，换了所有者的同名 fork 分开算。</p>`,
    '<ul class="ssg-plain">' + sources.map((s) =>
      `<li><code>${esc(s.id)}</code> · ${esc(s.label)} · ${formatNumber(s.count)} 条</li>`,
    ).join('') + '</ul>',
    `<h2 id="docs-workbenches">${esc(tz('docs.workbenchesTitle'))}</h2>`,
    `<p class="ssg-muted">${esc(tz('docs.workbenchesIntro'))}</p>`,
    '<ul class="ssg-grid">' + (Array.isArray(docsIndex?.workbenches) ? docsIndex.workbenches : []).map((wb) => {
      const members = (wb.members ?? []).map((m) => {
        const label = m.enabled === false
          ? `<span class="ssg-unlisted" aria-disabled="true">${esc(m.name)} · ${esc(tz('scenarios.common.defaultOff'))}</span>`
          : `<a href="${linkHref(base, detailRoute(m.name))}">${esc(m.name)}</a>`
        return `<li>${label}${m.required ? ` <span class="ssg-muted">${esc(tz('scenarios.common.required'))}</span>` : ''}</li>`
      }).join('')
      return `<li class="ssg-card"><article>` +
        `<h3><code>${esc(wb.id)}</code> ${esc(wb.title?.zh ?? wb.id)}</h3>` +
        `<p>${esc(wb.description?.zh ?? '')}</p>` +
        `<ul class="ssg-chain">${members}</ul>` +
        `</article></li>`
    }).join('') + '</ul>',
    `<h2 id="docs-boundaries">${esc(tz('docs.boundariesTitle'))}</h2>`,
    `<p class="ssg-muted">${esc(tz('docs.boundariesIntro'))}</p>`,
    '<ul class="ssg-plain">' + boundaryNotices.map((notice) =>
      `<li><strong>${esc(tz(notice.titleKey))}</strong><p>${esc(tz(notice.bodyKey))}</p></li>`,
    ).join('') + '</ul>',
    '<ul class="ssg-plain">' + stages.map((stage) =>
      `<li><strong>${esc(tz(stage.titleKey))}</strong> · ${esc(tz(stage.canDoKey))}` +
      ` · <span class="ssg-unlisted">${esc(tz(stage.gapKey))}</span></li>`,
    ).join('') + '</ul>',
    '<h2>常见问题</h2>',
    `<div class="ssg-faq">${faqHtml(DOCS_FAQS)}</div>`,
    `<p><a href="${linkHref(base, 'plugins/')}">去插件市场看看 →</a></p>`,
  ].join('\n')

  return renderDocument({
    base, origin, assetTags,
    title, description,
    canonicalPath: 'docs/',
    jsonLdBlocks: [
      breadcrumbJsonLd(base, origin, [
        { name: '首页', href: '' },
        { name: '使用说明', href: 'docs/' },
      ]),
      faqJsonLd(DOCS_FAQS),
    ],
    bodyHtml: body,
  })
}

function renderDetail({ base, origin, assetTags, plugin, related, docsIndex }) {
  const title = `${plugin.titleZh || plugin.titleEn || plugin.name} | ${SITE_NAME}`
  const desc = plugin.descZh || plugin.descEn || `${plugin.name} 的插件介绍、版本与安装方式。`
  const description = summarize(desc)
  const route = detailRoute(plugin.name)
  const category = CATEGORY_LABELS[plugin.category]?.zh ?? plugin.category ?? '其他'
  const installCmd = executableInstall(plugin)
  const repoUrl = safeExternalUrl(plugin.repo ? `https://github.com/${plugin.repo}` : '')
  const homeUrl = safeExternalUrl(plugin.homepage)
  const docsEntry = Array.isArray(docsIndex?.plugins)
    ? docsIndex.plugins.find((p) => p.name === plugin.name)
    : null
  const sourceLabel = (plugin.sources ?? []).join(' / ') || 'vyra'

  const installBlock = installCmd
    ? `<pre><code>${esc(installCmd)}</code></pre>` +
      '<p class="ssg-muted">在终端跑；也可以在 DSH 客户端「设置 → 插件」里搜包名安装。</p>'
    : '<p>这个插件没有现成的安装命令，照作者说明<strong>手动安装</strong>。</p>' +
      (repoUrl
        ? `<p><a href="${esc(repoUrl)}" rel="noopener noreferrer">打开 GitHub 仓库，看作者怎么装 →</a></p>`
        : homeUrl
          ? `<p><a href="${esc(homeUrl)}" rel="noopener noreferrer">打开项目主页，看作者怎么装 →</a></p>`
          : '')

  const relatedHtml = related.length > 0
    ? `<ul class="ssg-grid">${related.map((p) => cardHtml(base, p)).join('')}</ul>`
    : `<p class="ssg-muted"><a href="${linkHref(base, 'plugins/')}">浏览更多插件 →</a></p>`

  const body = [
    navHtml(base),
    breadcrumbHtml(base, [
      { name: '首页', href: '' },
      { name: '插件市场', href: 'plugins/' },
      { name: plugin.titleZh || plugin.name, href: route },
    ]),
    '<h1>' + esc(plugin.titleZh || plugin.titleEn || plugin.name) + '</h1>',
    `<p><code>${esc(plugin.name)}</code></p>`,
    `<p class="ssg-sub">${esc(desc)}</p>`,
    '<ul class="ssg-stats">' +
      (plugin.version ? `<li><strong>${esc(plugin.version)}</strong><span>当前版本</span></li>` : '') +
      `<li><strong>${esc(category)}</strong><span>分类</span></li>` +
      (Number(plugin.stars) > 0 ? `<li><strong>★ ${formatNumber(plugin.stars)}</strong><span>GitHub Star</span></li>` : '') +
      `<li><strong>${esc(sourceLabel)}</strong><span>来源</span></li>` +
      '</ul>',
    '<h2>安装</h2>',
    installBlock,
    '<h2>插件信息</h2>',
    '<dl>' +
      `<dt>包名</dt><dd><code>${esc(plugin.name)}</code></dd>` +
      (plugin.version ? `<dt>版本</dt><dd>${esc(plugin.version)}</dd>` : '') +
      `<dt>来源</dt><dd><code>${esc(sourceLabel)}</code></dd>` +
      `<dt>分类</dt><dd>${esc(category)}</dd>` +
      (plugin.license ? `<dt>许可证</dt><dd>${esc(plugin.license)}</dd>` : '') +
      (plugin.repo ? `<dt>仓库</dt><dd>${esc(plugin.repo)}</dd>` : '') +
      (repoUrl ? `<dt>仓库链接</dt><dd><a href="${esc(repoUrl)}" rel="noopener noreferrer">${esc(repoUrl)}</a></dd>` : '') +
      (homeUrl ? `<dt>主页</dt><dd><a href="${esc(homeUrl)}" rel="noopener noreferrer">${esc(homeUrl)}</a></dd>` : '') +
      (docsEntry?.author ? `<dt>作者</dt><dd>${esc(docsEntry.author)}</dd>` : '') +
      '</dl>',
    `<h2>同分类的其他插件</h2>`,
    relatedHtml,
    `<p><a href="${linkHref(base, 'plugins/')}">← 返回插件市场</a></p>`,
  ].join('\n')

  const software = {
    '@type': 'SoftwareApplication',
    name: plugin.titleZh || plugin.titleEn || plugin.name,
    description: String(desc),
    applicationCategory: 'DeveloperApplication',
    operatingSystem: 'Cross-platform',
    isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'CNY' },
    url: origin + base + route,
  }
  if (plugin.version) software.softwareVersion = String(plugin.version).replace(/^v/i, '')
  if (homeUrl) software.sameAs = homeUrl

  return renderDocument({
    base, origin, assetTags,
    title, description,
    canonicalPath: route,
    jsonLdBlocks: [
      software,
      breadcrumbJsonLd(base, origin, [
        { name: '首页', href: '' },
        { name: '插件市场', href: 'plugins/' },
        { name: plugin.titleZh || plugin.name, href: route },
      ]),
    ],
    bodyHtml: body,
  })
}

// ---------------------------------------------------------------------------
// /scenarios 静态正文：与前端共用 web/src/data/scenarios.js 与 i18n/zh.json，
// 工作台模板读 docs/index.json.workbenches，不复制第二份文案。
// ---------------------------------------------------------------------------

const ZH_DICT = readJson(join(ROOT, 'web/src/i18n/zh.json'))
/** 边界段只收合规 + 缺口（tone !== 'planned'），与前端 Scenarios/Docs 同口径。 */
const boundaryNotices = notices.filter((n) => n.tone !== 'planned')
const endorsementNotice = notices.find((n) => n.id === 'imEndorsement')
function tz(key, vars) {
  const hit = String(key ?? '').split('.').reduce((node, part) => (node == null ? undefined : node[part]), ZH_DICT)
  const text = typeof hit === 'string' ? hit : String(key ?? '')
  if (!vars) return text
  return text.replace(/\{(\w+)\}/g, (m, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : m,
  )
}

function scenarioChainHtml(base, chain) {
  return '<ul class="ssg-chain">' + chain.map((node, i) => {
    const arrow = i < chain.length - 1 ? ' <span aria-hidden="true">→</span>' : ''
    const inner = node.listed
      ? `<a href="${linkHref(base, detailRoute(node.pkg))}">${esc(node.pkg)}</a>`
      : `<span class="ssg-unlisted" aria-disabled="true">${esc(node.pkg)} · ${esc(tz(
          node.unlistedReason === 'directory-exists'
            ? 'scenarios.common.unlistedDirectory'
            : 'scenarios.common.unlisted',
        ))}</span>`
    return `<li>${inner}${arrow}</li>`
  }).join('') + '</ul>'
}

function renderScenarios({ base, origin, assetTags, docsIndex }) {
  const title = tz('meta.titleScenarios')
  const description = tz('meta.descriptionScenarios')
  const funnel = suiteById.get('acquisition')
  const p0Suites = [suiteById.get('xianyu'), suiteById.get('creator')]
  const compliance = notices.find((n) => n.id === 'compliance')
  const tiers = [
    { num: '01', key: 'acquisition', href: '#s-funnel' },
    { num: '02', key: 'monetization', href: '#s-suites' },
    { num: '03', key: 'brand', href: '#s-differentiation' },
  ]
  const workbenchList = Array.isArray(docsIndex?.workbenches) ? docsIndex.workbenches : []

  const body = [
    navHtml(base),
    breadcrumbHtml(base, [{ name: '首页', href: '' }, { name: '场景地图', href: 'scenarios/' }]),
    `<h1>${esc(tz('scenarios.title'))}</h1>`,
    `<p class="ssg-sub">${esc(tz('scenarios.intro'))}</p>`,
    '<p class="ssg-muted">' + scenarioAnchors.map((a) =>
      `<a href="#${esc(a.id)}">${esc(tz(a.labelKey))}</a>`,
    ).join(' · ') + '</p>',

    `<h2>先看三条线</h2>`,
    '<ul class="ssg-plain">' + tiers.map((tier) =>
      `<li><strong>${esc(tier.num)} ${esc(tz(`home.valueTiers.${tier.key}.title`))}</strong>` +
      ` <span class="ssg-muted">${esc(tz(`home.valueTiers.${tier.key}.desc`))}</span>` +
      ` · <a href="${tier.href}">${esc(tz('scenarios.common.enterScenario'))}</a></li>`,
    ).join('') + '</ul>',

    `<h2 id="s-funnel">${esc(tz('scenarios.funnel.title'))}</h2>`,
    `<p class="ssg-muted">${esc(tz('scenarios.funnel.intro'))} · ${esc(tz('scenarios.common.chainHint'))}</p>`,
    `<h3>${esc(tz('scenarios.funnel.step1.title'))}</h3>`,
    `<p>${esc(tz('scenarios.funnel.step1.body'))}</p>`,
    `<pre><code>${esc(tz('scenarios.funnel.step1.cmd'))}</code></pre>`,
    `<p class="ssg-muted">${esc(tz('scenarios.funnel.step1.caveat'))}</p>`,
    `<h3>${esc(tz('scenarios.funnel.step2.title'))}</h3>`,
    `<p>${esc(tz('scenarios.funnel.step2.body'))} <a href="${linkHref(base, detailRoute('dsh-vyra-plugin-market'))}">${esc(tz('scenarios.funnel.step2.link'))}</a></p>`,
    `<h3>${esc(tz('scenarios.funnel.step3.title'))}</h3>`,
    `<p><span class="ssg-unlisted" aria-disabled="true">${esc(funnel.chain[2].pkg)} · ${esc(tz('scenarios.common.unlisted'))}</span>` +
    ` ${esc(tz('scenarios.funnel.step3.plannedTag'))}</p>`,

    `<h2 id="s-suites">${esc(tz('scenarios.suites.title'))}</h2>`,
    `<p class="ssg-muted">${esc(tz('scenarios.suites.intro'))} · ${esc(tz('scenarios.common.chainHint'))}</p>`,
    ...p0Suites.map((suite) => [
      `<h3 id="${esc(suite.anchor.slice(1))}">${esc(tz(suite.titleKey))}</h3>`,
      `<p>${esc(tz(suite.summaryKey))}</p>`,
      scenarioChainHtml(base, suite.chain),
      suite.collaboration?.verified ? `<p class="ssg-muted">${esc(tz(suite.collaboration.evidenceKey))}</p>` : '',
      suite.id === 'xianyu' && compliance
        ? `<p><strong>${esc(tz(compliance.titleKey))}</strong>：${esc(tz(compliance.bodyKey))}</p>`
        : '',
    ].join('\n')),

    `<h2 id="s-differentiation">${esc(tz('scenarios.differentiation.title'))}</h2>`,
    `<p>${esc(tz('scenarios.differentiation.intro'))}</p>`,
    scenarioChainHtml(base, suiteById.get('differentiation').chain),
    endorsementNotice
      ? `<p><strong>${esc(tz(endorsementNotice.titleKey))}</strong>：${esc(tz(endorsementNotice.bodyKey))}</p>`
      : '',

    `<h2 id="s-matrix">${esc(tz('scenarios.matrix.title'))}</h2>`,
    '<ul class="ssg-plain">' + stages.map((stage) =>
      `<li><strong>${esc(tz(stage.titleKey))}</strong> · ${esc(tz(stage.canDoKey))}` +
      ` · <span class="ssg-unlisted">${esc(tz(stage.gapKey))}</span></li>`,
    ).join('') + '</ul>',

    `<h2 id="s-workbenches">${esc(tz('scenarios.workbenches.title'))}</h2>`,
    '<ul class="ssg-grid">' + workbenchList.map((wb) => {
      const members = (wb.members ?? []).map((m) => {
        const label = m.enabled === false
          ? `<span class="ssg-unlisted" aria-disabled="true">${esc(m.name)} · ${esc(tz('scenarios.common.defaultOff'))}</span>`
          : `<a href="${linkHref(base, detailRoute(m.name))}">${esc(m.name)}</a>`
        return `<li>${label}${m.required ? ` <span class="ssg-muted">${esc(tz('scenarios.common.required'))}</span>` : ''}</li>`
      }).join('')
      return `<li class="ssg-card"><article>` +
        `<h3><code>${esc(wb.id)}</code> ${esc(wb.title?.zh ?? wb.id)}</h3>` +
        `<p>${esc(wb.description?.zh ?? '')}</p>` +
        `<ul class="ssg-chain">${members}</ul>` +
        `</article></li>`
    }).join('') + '</ul>',

    `<h2 id="s-boundaries">${esc(tz('scenarios.boundaries.title'))}</h2>`,
    '<ul class="ssg-plain">' + boundaryNotices.map((notice) =>
      `<li><strong>${esc(tz(notice.titleKey))}</strong><p>${esc(tz(notice.bodyKey))}</p></li>`,
    ).join('') + '</ul>',
    `<h3>${esc(tz('scenarios.boundaries.plannedTitle'))}</h3>`,
    `<p class="ssg-muted">${esc(tz('scenarios.boundaries.plannedIntro'))}</p>`,
    '<ul class="ssg-plain">' + plannedPackages.map((item) =>
      `<li><span class="ssg-unlisted" aria-disabled="true">${esc(item.pkg)} · ${esc(tz(item.labelKey))}</span></li>`,
    ).join('') + '</ul>',
    `<p class="ssg-muted">${esc(tz('scenarios.boundaries.plannedConfirm'))}</p>`,
  ].join('\n')

  return renderDocument({
    base, origin, assetTags,
    title, description,
    canonicalPath: 'scenarios/',
    jsonLdBlocks: [
      websiteJsonLd(base, origin, description),
      breadcrumbJsonLd(base, origin, [
        { name: '首页', href: '' },
        { name: '场景地图', href: 'scenarios/' },
      ]),
    ],
    bodyHtml: body,
  })
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

function main() {
  const opts = parseArgs(process.argv.slice(2))
  const outDir = resolve(ROOT, opts.out ?? 'web/dist')
  const templatePath = resolve(ROOT, opts.template ?? 'web/dist/index.html')
  const siteDir = resolve(ROOT, opts.siteDir ?? 'web/public/site')
  const docsIndexPath = resolve(ROOT, opts.docsIndex ?? 'docs/index.json')

  for (const required of [templatePath, join(siteDir, 'manifest.json'), docsIndexPath]) {
    if (!existsSync(required)) {
      throw new Error(`缺少输入文件：${required}（请先运行 Vite build 与 build-site-data）`)
    }
  }

  const templateHtml = readFileSync(templatePath, 'utf8')
  const base = normalizeBase(process.env.SITE_BASE || inferBase(templateHtml))
  const origin = (process.env.SITE_ORIGIN || DEFAULT_ORIGIN).replace(/\/+$/, '')
  const assetTags = extractAssetTags(templateHtml, base)

  const manifest = readJson(join(siteDir, 'manifest.json'))
  const fields = manifest.fields ?? []
  const decode = (rows) => (Array.isArray(rows) ? rows : []).map((row) => {
    const obj = {}
    fields.forEach((key, i) => { obj[key] = row[i] })
    obj.sources = (manifest.sources ?? []).filter((_, i) => ((Number(obj.sourceBits) || 0) & (1 << i)) !== 0)
    obj.category = CATEGORY_ORDER[Number(obj.category)] ?? 'other'
    obj.featured = ((Number(obj.flags) || 0) & 1) !== 0
    obj.verified = ((Number(obj.flags) || 0) & 2) !== 0
    return obj
  })

  const featured = decode(readJson(join(siteDir, 'featured.json')))
  const top = decode(readJson(join(siteDir, 'top.json')))
  const docsIndex = readJson(docsIndexPath)

  // 详情页集合：manifest.sources.vyra 的 34 个自有插件 + featured 中不在 vyra 的条目
  const vyraNames = new Set()
  const detailPlugins = []
  const seen = new Set()
  for (const p of featured) {
    const isVyra = p.sources.includes('vyra') || String(p.id).startsWith('vyra:')
    if (isVyra) vyraNames.add(p.name)
    if ((isVyra || p.featured) && !seen.has(p.name)) {
      seen.add(p.name)
      detailPlugins.push(p)
    }
  }
  // 若自有源中有未进 featured.json 的条目，仍按 manifest 口径补齐
  const lookup = readJson(join(siteDir, 'lookup.json'))
  if (Array.isArray(lookup) && Array.isArray(manifest.categories)) {
    const catByIndex = new Map(manifest.categories.map((c, i) => [i, c.key]))
    for (let i = 0; i + 1 < lookup.length; i += 2) {
      const name = lookup[i]
      const catIdx = lookup[i + 1]
      const catKey = catByIndex.get(catIdx) ?? CATEGORY_ORDER[catIdx] ?? 'other'
      if (!vyraNames.has(name) && !seen.has(name)) {
        // 仅当该名称确属自有源索引（docs/index.json）时补齐，避免为聚合数据建页
        if (Array.isArray(docsIndex?.plugins) && docsIndex.plugins.some((p) => p.name === name)) {
          seen.add(name)
          detailPlugins.push({
            id: `vyra:${name}`, name, titleZh: name, titleEn: name,
            descZh: '', descEn: '', category: catKey,
            version: '', stars: 0, repo: '', package: name,
            installMethod: 'dsh-plugin-add', installSpec: name, installCommand: '',
            sources: ['vyra'], icon: '', license: '',
          })
        }
      }
    }
  }

  const write = (rel, content) => {
    const file = join(outDir, rel)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, content, 'utf8')
    return file
  }

  const generatedHtml = []
  const canonicalRoutes = ['', 'plugins/', 'docs/', 'scenarios/']

  write('index.html', renderHome({ base, origin, assetTags, manifest, featured, top }))
  generatedHtml.push('index.html')

  write('plugins/index.html', renderCatalog({ base, origin, assetTags, manifest, featured, top }))
  generatedHtml.push('plugins/index.html')

  write('docs/index.html', renderDocs({ base, origin, assetTags, docsIndex, manifest }))
  generatedHtml.push('docs/index.html')

  write('scenarios/index.html', renderScenarios({ base, origin, assetTags, docsIndex }))
  generatedHtml.push('scenarios/index.html')

  for (const plugin of detailPlugins) {
    const related = featured
      .filter((p) => p.category === plugin.category && p.name !== plugin.name)
      .slice(0, 6)
    const html = renderDetail({ base, origin, assetTags, plugin, related, docsIndex })
    for (const route of detailPaths(plugin.name)) {
      const file = join(route, 'index.html')
      write(file, html)
      generatedHtml.push(file)
    }
    canonicalRoutes.push(detailRoute(plugin.name))
  }

  const modDate = lastmod()
  const sitemap = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...canonicalRoutes.map((route) =>
      `  <url><loc>${esc(origin + base + route.replace(/^\/+/, ''))}</loc><lastmod>${esc(modDate)}</lastmod></url>`,
    ),
    '</urlset>',
    '',
  ].join('\n')
  write('sitemap.xml', sitemap)

  const robots = [
    'User-agent: *',
    'Allow: /',
    'Disallow: /site/',
    'Disallow: /index.json',
    'Disallow: /index-github.json',
    '',
    `Sitemap: ${origin + base}sitemap.xml`,
    '',
  ].join('\n')
  write('robots.txt', robots)

  console.log(
    `[ssg] base=${base} detail=${detailPlugins.length} html=${generatedHtml.length} ` +
    `sitemap=${canonicalRoutes.length} out=${outDir}`,
  )
}

try {
  main()
} catch (error) {
  console.error('[ssg] 失败：', error instanceof Error ? error.stack : error)
  process.exitCode = 1
}
