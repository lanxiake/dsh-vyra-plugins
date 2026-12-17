/**
 * Panel regression checks for the aggregated market UI.
 *
 * The panel is a `window.__ModuleLoader__` bundle that renders through React, so a
 * faithful render test would need a DOM and a React runtime that this package does
 * not depend on. These checks instead pin the four behaviours the rollout changed at
 * the string level: which RPC the market calls, that the category sidebar is built
 * from the Chinese labels on every tab, that the card button reads 目录, and that a
 * failing source surfaces as 不可达 rather than as an empty market.
 *
 * They are deliberately narrow: they fail if the contract drifts, and they are not a
 * substitute for opening the panel in a running DSH, which Task 8 does.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(resolve(here, '..', 'client.js'), 'utf8')

test('技能市场默认调用聚合通道，不再要求先选源', () => {
  assert.match(source, /call\('skills\.aggregate'/)
  assert.ok(!/call\('skills\.search', \{\s*\n\s*query[\s\S]{0,200}?source: opts\.source \|\| source/.test(source))
})

test('MCP 市场默认走 all，单源只是过滤条件', () => {
  assert.match(source, /call\('mcp\.search', \{[\s\S]{0,200}?source: opts\.source \|\| 'all'/)
})

test('分类侧栏在任何标签页都显示，不是只有市场页', () => {
  assert.match(source, /const showSidebar = !customItems && categoryList\.length >= 2/)
})

test('分类用中文标签，而不是上游原始值', () => {
  assert.match(source, /item\.categoryLabel \|\| item\.category/)
})

test('有源失败时显示不可达提示', () => {
  assert.match(source, /个源不可达/)
})

test('技能卡片按钮文案是「目录」', () => {
  assert.match(source, /\}, '目录'\)/)
  assert.ok(!source.includes("'打开目录'"))
})

test('搜索用中英混合分词，不再只做整串 includes', () => {
  assert.match(source, /function searchTerms\(/, '有分词函数')
  assert.match(source, /function matchesAllTerms\(/, '有逐词项匹配函数')
  assert.match(source, /matchesAllTerms\(/, 'displayItems 用新匹配')
})

test('一键翻译：按钮 + 缓存 + 免费接口', () => {
  assert.match(source, /一键翻译/, '工具栏有一键翻译按钮')
  assert.match(source, /vyra-skill-mcp\.translations/, '翻译结果本地缓存')
  assert.match(source, /translate\.googleapis\.com|api\.mymemory\.translated\.net/, '使用免费公共翻译接口')
  assert.match(source, /translations\[descriptionSource\(item\)\]/, '描述渲染优先用译文')
})

// BUG-5 (2026-12-17, user report: "一键翻译点了半天没有响应"): Google gtx is
// unreachable on this network and hangs to timeout. With Google tried FIRST, a
// 12 s timeout and a serial loop, the first translated row took minutes to appear
// while the button claimed "翻译中…" with no progress. Pins: reachable engine
// first, short timeout, parallel, visible progress.
test('一键翻译：先走可达的接口、并发、有进度', () => {
  const fn = source.slice(source.indexOf('async function translateText'), source.indexOf('const CheckIcon'))
  const myMemoryAt = fn.indexOf('api.mymemory.translated.net')
  const googleAt = fn.indexOf('translate.googleapis.com')
  assert.ok(myMemoryAt > 0 && googleAt > 0, '两个接口都保留')
  assert.ok(myMemoryAt < googleAt, 'MyMemory 必须先试：Google 在部分网络下直接超时')
  assert.match(fn, /googleBlocked/, 'Google 超时后本次运行不再重试')
  assert.match(fn, /translateViaHost/, '先走宿主 translator（不受浏览器跨域限制）')

  const timeout = /TRANSLATE_TIMEOUT_MS = (\d+)/.exec(source)
  assert.ok(timeout && Number(timeout[1]) <= 8000, `超时必须够短（当前 ${timeout && timeout[1]}ms，原先 12000）`)

  assert.match(source, /await translateViaHost\(pending\)/, '整批一次请求交给宿主')
  assert.match(source, /next\[row\.from\] = row\.text/, '译文按 from 回填，不依赖顺序')
  assert.match(source, /翻译中 \$\{done\}\/\$\{pending\.length\}/, '按钮显示翻译进度')
  assert.match(source, /}, translating \? \(translateProgress \|\| '翻译中…'\) : '一键翻译'\)/, '进行中展示进度文案')
  assert.match(source, /翻译失败：\$\{translateViaHost\.lastReason \|\| '翻译引擎当前不可用'\}/, '一条都没译出来时必须明说，并带上具体原因')
  // 失败判定不能拿「缓存条数」比：next 是 cache 的加法视图，长度比永远相等
  assert.ok(!/Object\.keys\(next\)\.length === Object\.keys\(cache\)\.length/.test(source), '不能用缓存长度差判定失败')
  assert.ok(!/for \(const original of pending\) \{\s*const translated = await/.test(source), '不能残留串行 for-await 循环')
})

test('预览正文可翻译：按行翻、保结构、代码块不动', () => {
  assert.match(source, /function extractTranslatableLines/, '有逐行抽取')
  assert.match(source, /function applyTranslatedLines/, '有按行回填')
  assert.match(source, /inFence = !inFence/, '代码块要跳过')
  assert.match(source, /翻译正文/, '工具栏有「翻译正文」按钮')
  assert.match(source, /applyTranslatedLines\(parsed\.body, bodyRows, bodyTranslation\.map\)/, '渲染用译文替换原文')
  assert.match(source, /看原文/, '可切回原文')
  // 前缀（#、-、>、1.）必须保留，否则翻译完 markdown 结构就塌了
  assert.match(source, /const prefix = m\[1\] \|\| ''/, '保留 markdown 前缀')
  assert.match(source, /`\$\{row\.prefix\}\$\{translated\}`/, '译文按原前缀拼回')
})

test('技能/MCP 列表可按调用次数筛选与排序', () => {
  assert.match(source, /const usageCountOf = useCallback/, '统一的调用次数口径')
  assert.match(source, /usage\.skills && usage\.skills\[item\.slug\]/, '技能按 slug 计')
  assert.match(source, /usage\.mcp\[key\]/, 'MCP 按 serverName 计')
  assert.match(source, /\['all', '全部次数'\], \['used', '用过'\], \['never', '从未调用'\], \['hot', '高频\(≥5\)'\]/, '四种筛选档位')
  assert.match(source, /\['default', '默认排序'\], \['usage-desc', '调用最多'\], \['usage-asc', '调用最少'\]/, '三种排序档位')
  assert.match(source, /items = \[\.\.\.items\]\.sort/, '排序不复用原数组（避免改到宿主返回的顺序）')
  // 卡片展示与筛选排序必须同一口径，否则会出现"筛了但数字对不上"
  assert.match(source, /String\(usageCountOf\(item\)\)/, '卡片用同一口径展示次数')
})

// BUG-1 (2026-12-17, found by driving the real UI): reopening the panel showed// 我的技能 (0) / 我的 MCP (0) and the "还没有安装任何技能" empty state for about a
// second on every open, because the empty state was painted from the initial []
// before the first loadInstalled() resolved. On a 349-skill profile that reads as
// "all my skills are gone".
test('「我的」页在首次加载完成前显示加载中，不闪空状态', () => {
  assert.match(source, /const \[installedLoaded, setInstalledLoaded\] = useState\(false\)/, '有首载标记')
  assert.match(source, /setInstalledLoaded\(true\)/, '标记在 finally 里置位，失败也解除')
  assert.match(
    source,
    /!installedLoaded && \(isMySkills \|\| isMyMcp\) \? h\('div', \{ style: S\.loading \}/,
    '两个「我的」页的首载都走加载中分支',
  )
  const emptyIdx = source.indexOf("h('div', { style: S.empty },")
  const guardIdx = source.indexOf("!installedLoaded && (isMySkills || isMyMcp) ? h('div', { style: S.loading }")
  assert.ok(guardIdx > 0 && emptyIdx > 0 && guardIdx < emptyIdx, '首载守卫必须排在空状态渲染之前')
})


