/**
 * 群聊 Markdown 渲染（2026-12-10 用户要求：「AGENT群聊中也需要支持MD格式数据的友好渲染」）。
 *
 * ## 这个文件钉什么
 *
 * 1. **真实语法的解析结果**：语法清单不是我猜的，是从 `events/<teamId>.jsonl` 里
 *    88 条真实群消息统计出来的（见 `lib/client/markdown.js` 的表）。
 *    所以用例里直接拿那段真实文本当输入。
 * 2. **永不抛异常**：消息可能被截断（服务端截断 / 流式追加中途），
 *    任何半截构造都必须优雅退化成文本。
 * 3. **安全**：`javascript:` 之类的链接不能被渲染成可点的 `<a>`。
 * 4. **快路径**：没有记号的消息必须原样返回字符串 —— 1 Hz 轮询下逐条解析是白烧 CPU。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { looksLikeMarkdown, parseBlocks, parseInline, safeHref } from '../lib/client/markdown.js'
import { renderMarkdown } from '../lib/client/markdown-view.js'

/** 极小的 vnode 工厂：够断言结构，不引 React。 */
const h = (tag, props, ...children) => ({ tag, props: props ?? {}, children: children.flat() })

/** 把 vnode 树压成可断言的标签路径，例如 `div>p>code`。 */
function flatten(node) {
  if (node === null || node === undefined || node === false) return []
  if (typeof node === 'string' || typeof node === 'number') return [{ text: String(node) }]
  if (Array.isArray(node)) return node.flatMap(flatten)
  const out = [{ tag: node.tag, props: node.props ?? {} }]
  for (const child of node.children ?? []) out.push(...flatten(child))
  return out
}

const tagsOf = (tree) => flatten(tree).filter((n) => n.tag).map((n) => n.tag)
const textOf = (tree) => flatten(tree).filter((n) => typeof n.text === 'string').map((n) => n.text).join('')

/**
 * 从**行内 token 数组**取纯文本。
 *
 * ⚠️ 不能拿 `textOf`（那是 vnode 的）：token 的形状是 `{kind:'text'|'strong'|…, text|spans}`，
 * 没有 `tag` / `children`，`flatten` 会把它当空节点 —— 于是所有文本断言都变成"空串等于空串"，
 * 永远绿。第一版就是这么写的，红的是用例，骗的是自己。
 */
function spanText(spans) {
  if (!Array.isArray(spans)) return ''
  return spans.map((span) => {
    if (typeof span?.text === 'string') return span.text
    if (Array.isArray(span?.spans)) return spanText(span.spans)
    return ''
  }).join('')
}

// ---------------------------------------------------------------------------
// 行内
// ---------------------------------------------------------------------------

test('★ 行内代码与粗体是真实消息里的绝对主力（1705 / 572 次）', () => {
  const spans = parseInline('**1. `lib/tools/member.js:679` 终态上报的「结果没交回去」是软错误**')
  assert.equal(spans[0].kind, 'strong', '整体是粗体')
  const inner = spans[0].spans
  assert.ok(inner.some((s) => s.kind === 'code' && s.text === 'lib/tools/member.js:679'),
    '粗体里套行内代码：两层都要成 token，不能只认一层')
})

test('行内代码里的星号不被当强调（代码优先）', () => {
  const spans = parseInline('用 `a**b**c` 举例')
  const code = spans.find((s) => s.kind === 'code')
  assert.ok(code)
  assert.equal(code.text, 'a**b**c', '代码内部原样保留')
  assert.equal(spans.filter((s) => s.kind === 'strong').length, 0, '代码里的 ** 不许变成 strong')
})

test('未闭合的 ** 按字面输出（流式追加时中间帧不能白掉）', () => {
  const spans = parseInline('这是一个**还没闭合的粗体')
  const text = spans.filter((s) => s.kind === 'text').map((s) => s.text).join('')
  assert.ok(text.includes('**'), `未闭合记号要留着（实际 ${JSON.stringify(text)}）`)
  assert.equal(spans.filter((s) => s.kind === 'strong').length, 0, '不闭合就不成 strong')
})

test('snake_case 不被当成斜体', () => {
  const spans = parseInline('调用 team_update 与 clear_block_once 两个函数')
  assert.equal(spans.filter((s) => s.kind === 'em').length, 0,
    '`team_update` 这种下划线是标识符，吃掉会变成 em 并拆碎单词')
  assert.ok(spanText(spans).includes('team_update'), '标识符要原样留下')
})

test('反斜杠转义：\\* 是字面星号', () => {
  const spans = parseInline('\\*不是斜体\\*')
  assert.equal(spans.filter((s) => s.kind === 'em').length, 0)
  assert.equal(spanText(spans), '*不是斜体*')
})

test('链接：安全协议给 link token，危险协议退化成字面文本', () => {
  const good = parseInline('[文档](https://example.com/a)')
  const link = good.find((s) => s.kind === 'link')
  assert.ok(link, 'https 链接要成 link')
  assert.equal(link.href, 'https://example.com/a')

  const bad = parseInline('[点我](javascript:alert(1))')
  assert.equal(bad.filter((s) => s.kind === 'link').length, 0,
    '★ javascript: 绝不能被渲染成可点链接（消息正文是模型生成的）')
  assert.ok(spanText(bad).includes('javascript:alert(1)'), '危险目标按字面留着，用户看得见')
})

test('safeHref 白名单：只放行 http/https/mailto 与相对路径', () => {
  assert.equal(safeHref('https://a.example/x'), 'https://a.example/x')
  assert.equal(safeHref('http://a.example/x'), 'http://a.example/x')
  assert.equal(safeHref('mailto:me@example.com'), 'mailto:me@example.com')
  assert.ok(safeHref('./docs/a.md') !== null, '相对路径放行（模型常给本地文件路径）')
  assert.ok(safeHref('#section') !== null, '锚点放行')
  // 不省略路径时 `new URL` 会补尾斜杠：这是规范化，不是改写，测试钉住以免误判成 bug。
  assert.equal(safeHref('https://example.com'), 'https://example.com/')
  // 协议相对 `//host/x` 在 https 页面就是 https —— 放行，但**必须**升级成显式 https。
  assert.equal(safeHref('//evil.example/x'), 'https://evil.example/x')
  for (const bad of ['javascript:alert(1)', 'data:text/html,<script>x</script>', 'vbscript:x', 'file:///etc/passwd']) {
    assert.equal(safeHref(bad), null, `${bad} 必须被拒`)
  }
})

// ---------------------------------------------------------------------------
// 块级
// ---------------------------------------------------------------------------

test('★ 真实的一段审查报告：标题 / 粗体 / 代码 / 列表全都成块', () => {
  const sample = [
    '## 失败路径审查：plugins/dsh-vyra-agent-team',
    '',
    '未改任何代码。范围：lib/tools/*.js、lib/client/*.js。',
    '',
    '### 按风险排序',
    '',
    '**1. `lib/tools/member.js:679` 终态上报是软错误**',
    '- 现状：走 settleAndReply',
    '- 风险：Lead 永远收不到',
    '1. 第一条',
    '2. 第二条',
  ].join('\n')

  const blocks = parseBlocks(sample)
  const kinds = blocks.map((b) => b.kind)
  assert.deepEqual(kinds, ['heading', 'paragraph', 'heading', 'paragraph', 'list', 'list'],
    `实际 ${JSON.stringify(kinds)}`)
  assert.equal(blocks[0].level, 2)
  assert.equal(blocks[2].level, 3)
  assert.equal(blocks[4].ordered, false, '`-` 是无序')
  assert.equal(blocks[5].ordered, true, '`1.` 是有序')
  assert.equal(blocks[5].start, 1)
})

test('表格：表头 + 分隔行 + 数据行，且对齐信息被读出来', () => {
  const blocks = parseBlocks([
    '| 语法 | 次数 | 备注 |',
    '|---|--:|:--:|',
    '| 行内代码 | 1705 | 主力 |',
    '| 粗体 | 572 | 次之 |',
  ].join('\n'))
  assert.equal(blocks.length, 1)
  const table = blocks[0]
  assert.equal(table.kind, 'table')
  assert.equal(table.header.length, 3)
  assert.deepEqual(table.align, ['left', 'right', 'center'])
  assert.equal(table.rows.length, 2)
  assert.equal(table.rows[0].length, 3)
})

test('表格单元格里的 \\| 是字面竖线，不是分隔符', () => {
  const blocks = parseBlocks([
    '| a | b |',
    '|---|---|',
    '| x \\| y | z |',
  ].join('\n'))
  const row = blocks[0].rows[0]
  assert.equal(row.length, 2, '转义的竖线不该切出新单元格')
  assert.ok(spanText(row[0]).includes('x | y'))
})

test('代码围栏：内容原样，内部的星号与井号不解析', () => {
  const blocks = parseBlocks(['```js', 'const a = **not bold**', '# not heading', '```'].join('\n'))
  assert.equal(blocks.length, 1)
  assert.equal(blocks[0].kind, 'code')
  assert.equal(blocks[0].lang, 'js')
  assert.equal(blocks[0].text, 'const a = **not bold**\n# not heading')
})

test('未闭合的代码围栏吃到文末（流式截断时不能丢正文）', () => {
  const blocks = parseBlocks(['说明：', '```', 'const a = 1', 'const b = 2'].join('\n'))
  const code = blocks.find((b) => b.kind === 'code')
  assert.ok(code, '未闭合围栏仍要成 code 块')
  assert.equal(code.text, 'const a = 1\nconst b = 2')
})

test('引用与分隔线', () => {
  const blocks = parseBlocks(['> 一句引用', '> 第二行', '', '---', '', '正文'].join('\n'))
  const kinds = blocks.map((b) => b.kind)
  assert.deepEqual(kinds, ['quote', 'rule', 'paragraph'])
  assert.ok(spanText(blocks[0].spans).includes('第二行'), '多行引用要合成一块')
})

test('★ 任何畸形输入都不抛（渲染路径上抛一次就是整块面板白掉）', () => {
  const inputs = [
    '', '   ', null, undefined, 0, false, {}, [],
    '**', '```', '|', '|---', '[', '](', '>', '#', '```js\n',
    '\u0000\uFFFD', '*'.repeat(200), '|'.repeat(100), '`'.repeat(50),
  ]
  for (const input of inputs) {
    assert.doesNotThrow(() => parseBlocks(input), `parseBlocks(${JSON.stringify(input)}) 不该抛`)
    assert.doesNotThrow(() => parseInline(input), `parseInline(${JSON.stringify(input)}) 不该抛`)
    assert.doesNotThrow(() => looksLikeMarkdown(input), `looksLikeMarkdown(${JSON.stringify(input)}) 不该抛`)
  }
})

// ---------------------------------------------------------------------------
// 快路径
// ---------------------------------------------------------------------------

test('★ 没有 Markdown 记号的消息原样返回字符串（1 Hz 轮询下不白烧 CPU）', () => {
  for (const plain of ['你好', '已按要求回复「重启验证通过」', '自愈成功', '收到']) {
    assert.equal(looksLikeMarkdown(plain), false, `${plain} 不该被判成 Markdown`)
    const tree = renderMarkdown(h, plain)
    assert.equal(typeof tree, 'string', '纯文本必须原样回来，不包 vnode')
    assert.equal(tree, plain)
  }
})

test('带换行但无记号的纯文本仍走快路径（气泡靠 white-space 保换行）', () => {
  const text = '第一行\n第二行'
  assert.equal(looksLikeMarkdown(text), false, '换行本身不是 Markdown 记号')
  assert.equal(typeof renderMarkdown(h, text), 'string')
})

test('有记号才进解析器，并且真的产出元素', () => {
  assert.equal(looksLikeMarkdown('**粗**'), true)
  assert.equal(looksLikeMarkdown('`代码`'), true)
  assert.equal(looksLikeMarkdown('- 列表'), true)
  assert.equal(looksLikeMarkdown('## 标题'), true)
  const tree = renderMarkdown(h, '**粗** 和 `码`')
  assert.ok(tagsOf(tree).includes('strong'))
  assert.ok(tagsOf(tree).includes('code'))
})

// ---------------------------------------------------------------------------
// 渲染结构
// ---------------------------------------------------------------------------

test('渲染：链接带 noopener、事件不冒泡（点链接不能触发卡片/气泡的点击）', () => {
  const tree = renderMarkdown(h, '[文档](https://example.com)')
  const anchor = flatten(tree).find((n) => n.tag === 'a')
  assert.ok(anchor, '应当产出 <a>')
  // `new URL` 会补尾斜杠：钉住规范化后的值，别把规范化当成改写。
  assert.equal(anchor.props.href, 'https://example.com/')
  assert.equal(anchor.props.target, '_blank')
  assert.match(String(anchor.props.rel), /noopener/u)
  assert.match(String(anchor.props.rel), /noreferrer/u)
  assert.equal(typeof anchor.props.onClick, 'function')
  let stopped = false
  anchor.props.onClick({ stopPropagation: () => { stopped = true } })
  assert.equal(stopped, true, 'onClick 要 stopPropagation')
})

test('渲染：代码块用 pre>code，表格用 grid 且列数取各行最大值', () => {
  const codeTree = renderMarkdown(h, '```js\nconst a = 1\n```')
  const tags = tagsOf(codeTree)
  assert.ok(tags.includes('pre'))
  assert.ok(tags.includes('code'))

  const tableTree = renderMarkdown(h, ['| a | b |', '|---|---|', '| 1 |'].join('\n'))
  const table = flatten(tableTree).find((n) => n.tag === 'div' && n.props.className === 'at-mdtable')
  assert.ok(table, '应当产出表格容器')
  assert.match(String(table.props.style.gridTemplateColumns), /repeat\(2,/u,
    '列数取 max(表头, 各行)：短行不能把列挤没')
})

test('渲染：表格单元格数与列数对齐（缺的补空，多的也能放下）', () => {
  const tree = renderMarkdown(h, ['| a | b |', '|---|---|', '| 1 |', '| 1 | 2 | 3 |'].join('\n'))
  const cells = flatten(tree).filter((n) => n.tag === 'div' && String(n.props.className).includes('at-mdcell'))
  // 列数取各行最大值 = 3：表头 2 格 + 补 1 空 = 3，两行数据各 3 = 6，合计 9。
  assert.equal(cells.length, 9, `实际 ${cells.length}`)
})

test('渲染：单段落不额外包一层 div（气泡自身间距就够）', () => {
  const tree = renderMarkdown(h, '**只有一行粗体**')
  assert.equal(Array.isArray(tree), true)
  assert.equal(tagsOf(tree).filter((tag) => tag === 'div').length, 0, '单段落不该有外层 div')
})

test('渲染：标题用 div + 级别类名（不产出 h1-h6，免得搅乱面板大纲）', () => {
  const tree = renderMarkdown(h, '## 标题\n\n正文')
  const tags = tagsOf(tree)
  assert.ok(!tags.some((tag) => /^h[1-6]$/u.test(tag)), '不要真实 heading 标签')
  const head = flatten(tree).find((n) => n.tag === 'div' && String(n.props.className).includes('at-mdh--2'))
  assert.ok(head, '要有级别 2 的类名')
})

test('★ 渲染器的正文里不出现 raw HTML 字符串（没有 innerHTML 这条路）', () => {
  const tree = renderMarkdown(h, '普通段落含 <img src=x onerror=alert(1)> 这样的文本')
  const joined = textOf(tree)
  assert.ok(joined.includes('<img'), '默认当纯文本：标签作为字面字符留在文本节点里')
  const tags = tagsOf(tree)
  assert.ok(!tags.includes('img'), '不能被当成真的 img 元素')
})

// ---------------------------------------------------------------------------
// 真实语料回归
// ---------------------------------------------------------------------------

/**
 * 拿真实群消息整段过一遍。
 *
 * 手写样本只能覆盖"我想到了的语法"；真实语料会带来我想不到的拼接
 * （中文标点紧贴星号、`**` 出现在句尾、表格里塞代码……）。
 * 这一段是 2026-12-10 从 `events/t_f1db549e.jsonl` 里摘的真实消息片段。
 */
const CORPUS = [
  '## 失败路径审查：plugins/dsh-vyra-agent-team\n\n未改任何代码。范围：lib/tools/*.js。',
  '**1. `lib/tools/member.js:679` 终态上报的「结果没交回去」是软错误**\n现状：走 settleAndReply → replyToLead；抛错时返回 `{delivered:false}`。',
  '| 语法 | 出现次数 |\n|---|---|\n| 行内代码 | 1705 |\n| 粗体 | 572 |',
  '按风险排序：\n1. `stopLiveTask` 谎称已中断\n2. 日志说成功、实际没生效\n- 补充一条无序项',
  '> 第一版写的是 `isParked(teamId, t.id, t.attemptId)` —— 只有三个参数。',
  '结论文本里同时出现 **粗体**、`代码`、_斜体_ 和 [链接](https://example.com)，全在同一行。',
  '---\n\n下面是分隔线之后的内容。',
  '```js\nconst a = 1\nif (a) { console.log(`x`) }\n```',
]

test('★ 真实语料：一段一段都解析得出来，且没有一条抛错', () => {
  for (const text of CORPUS) {
    assert.doesNotThrow(() => parseBlocks(text), text.slice(0, 40))
    assert.doesNotThrow(() => renderMarkdown(h, text), text.slice(0, 40))
    assert.equal(looksLikeMarkdown(text), true, `应当被认成 Markdown：${text.slice(0, 40)}`)
  }
})

test('★ 真实语料的块类型分布合理（标题/列表/表格/引用都真的出现了）', () => {
  const seen = new Set()
  for (const text of CORPUS) for (const block of parseBlocks(text)) seen.add(block.kind)
  for (const kind of ['heading', 'paragraph', 'list', 'table', 'quote', 'rule', 'code']) {
    assert.equal(seen.has(kind), true, `真实语料里应当出现 ${kind} 块`)
  }
})

test('★ 纯中文回复不触发解析（这类消息占大多数，别为它们付解析成本）', () => {
  for (const plain of [
    '令牌可用',
    '自愈成功',
    '已按严格验证1要求在群里回复「S1」。',
    '已回复「S3」并完成严格验证3的收尾。',
    // 这一条是从真实事件里摘的：它有引号、有编号、有省略号，但**没有**任何 Markdown 记号。
    // 第一版我把它错放进 CORPUS，红了一次 —— 红是对的，它本来就该走快路径。
    '已按要求忽略内容，任务 k_d25bba51 直接标记完成（超长 subject 边界用例，无实际开发动作）。',
  ]) {
    assert.equal(looksLikeMarkdown(plain), false, `${plain} 应当走快路径`)
  }
})
