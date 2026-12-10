/**
 * 把 {@link module:dsh-vyra-agent-team/client/markdown} 的解析结果画成 vnode。
 *
 * ## 为什么解析与渲染分成两个文件
 *
 * 解析是**纯数据**（`node --test` 直接断言 token 树），渲染要 React。
 * 混在一起就得在测试里造假 React，那类测试很快会变成"只要不抛就算过"。
 *
 * ## 一个刻意的决定：不用 `innerHTML`
 *
 * 消息正文是**模型生成的**，而模型的上下文里可能有网页摘要、用户粘贴的日志、
 * 别人转发的内容。走 `innerHTML` 等于把那段文本当 HTML 执行 —— 一条 `"<img onerror=…>"`
 * 就能在宿主页面里跑脚本。这里每个 token 都用 `h()` 手造元素，
 * 链接另走协议白名单（`safeHref`）。**唯一能生成标签的地方是这些 token 分支。**
 *
 * ## 表格：为什么不追求完美对齐
 *
 * 群聊气泡的宽度本来就不固定（左右分边、长代码块会撑开）。表格用
 * `display:grid` + `overflow-x:auto`：列宽自适应，太宽就横向滚，不在气泡里换行。
 * 换行会把"第 1 列第 3 行"这种对应关系彻底打乱，比溢出难读得多。
 *
 * @module dsh-vyra-agent-team/client/markdown-view
 */
import { looksLikeMarkdown, parseBlocks } from './markdown.js'

/** 行内 token → vnode。 */
function inlineNodes(h, spans, keyPrefix) {
  const out = []
  spans.forEach((span, index) => {
    const key = `${keyPrefix}-${index}`
    switch (span.kind) {
      case 'text':
        out.push(span.text)
        break
      case 'break':
        out.push(h('br', { key }))
        break
      case 'code':
        out.push(h('code', { key, className: 'at-mdcode' }, span.text))
        break
      case 'strong':
        out.push(h('strong', { key }, inlineNodes(h, span.spans, key)))
        break
      case 'em':
        out.push(h('em', { key }, inlineNodes(h, span.spans, key)))
        break
      case 'del':
        out.push(h('del', { key }, inlineNodes(h, span.spans, key)))
        break
      case 'link':
        out.push(h('a', {
          key,
          className: 'at-mdlink',
          href: span.href,
          // 外部链接一律新窗口 + noreferrer：别让目标页拿到宿主地址，
          // 也别让它通过 window.opener 反向操作本页。
          target: '_blank',
          rel: 'noopener noreferrer',
          onClick: (event) => event.stopPropagation(),
        }, inlineNodes(h, span.spans, key)))
        break
      default:
        out.push(String(span?.text ?? ''))
        break
    }
  })
  return out
}

/**
 * 一个块 → vnode。
 * @returns {object}
 */
function blockNode(h, block, key) {
  switch (block.kind) {
    case 'heading': {
      // 气泡里的小标题不需要真实的 h1-h6 语义（会把面板的文档大纲搅乱），
      // 用带类名的 div + 按级别的字号。
      return h('div', { key, className: 'at-mdh at-mdh--' + block.level }, inlineNodes(h, block.spans, key))
    }
    case 'rule':
      return h('div', { key, className: 'at-mdrule' })
    case 'quote':
      return h('div', { key, className: 'at-mdquote' }, inlineNodes(h, block.spans, key))
    case 'code':
      return h('pre', { key, className: 'at-mdpre' }, h('code', null, block.text))
    case 'list': {
      const tag = block.ordered ? 'ol' : 'ul'
      const startAt = block.ordered && block.start !== 1 ? { start: block.start } : null
      return h(tag, { key, className: 'at-mdlist', ...(startAt ?? {}) },
        block.items.map((spans, index) => h('li', { key: `${key}-${index}` }, inlineNodes(h, spans, `${key}-${index}`))))
    }
    case 'table': {
      const columns = Math.max(
        block.header.length,
        ...block.rows.map((row) => row.length),
        1,
      )
      const gridStyle = { gridTemplateColumns: `repeat(${columns}, minmax(0, auto))` }
      const cell = (spans, rowIndex, colIndex, tag) => {
        const align = block.align[colIndex]
        const style = align === 'center'
          ? { textAlign: 'center' }
          : align === 'right' ? { textAlign: 'right' } : null
        return h(tag === 'th' ? 'div' : 'div', {
          key: `c-${rowIndex}-${colIndex}`,
          className: 'at-mdcell' + (tag === 'th' ? ' at-mdcell--head' : ''),
          ...(style === null ? {} : { style }),
        }, inlineNodes(h, spans, `c-${rowIndex}-${colIndex}`))
      }
      return h('div', { key, className: 'at-mdtable', style: gridStyle }, [
        // ★ 表头也必须补齐到 `columns`：模型经常给出"表头 2 列、某行 3 列"的表
        //   （多打一个竖线就会这样）。表头少一格，grid 会把第一行数据的第一格
        //   挤到表头那一行的最后一列 —— 整张表错位，比缺一格难查得多。
        ...Array.from({ length: columns }, (unused, colIndex) =>
          cell(block.header[colIndex] ?? [], -1, colIndex, 'th')),
        ...block.rows.flatMap((row, rowIndex) => Array.from({ length: columns }, (unused, colIndex) =>
          cell(row[colIndex] ?? [], rowIndex, colIndex, 'td'))),
      ])
    }
    case 'paragraph':
    default:
      return h('div', { key, className: 'at-mdp' }, inlineNodes(h, block.spans ?? [], key))
  }
}

/**
 * 一条消息正文 → vnode 数组。
 *
 * ## 快路径
 *
 * 没有 Markdown 记号的消息**原样作为一个文本节点**返回。绝大多数群消息是
 * 一句中文，逐条跑解析器是白花的 CPU（而这些气泡在 1 Hz 轮询里会反复重画）。
 *
 * @param {Function} h - `React.createElement`
 * @param {unknown} text - 消息正文。
 * @returns {Array|string} 没有记号时返回原字符串（渲染层直接当文本用）。
 */
export function renderMarkdown(h, text) {
  const source = typeof text === 'string' ? text : (text === null || text === undefined ? '' : String(text))
  if (!looksLikeMarkdown(source)) return source
  const blocks = parseBlocks(source)
  if (blocks.length === 0) return source
  // 只有一段普通段落时也不必包一层 div：直接给行内节点，气泡自身的样式就够了。
  if (blocks.length === 1 && blocks[0].kind === 'paragraph') {
    return inlineNodes(h, blocks[0].spans, 'p')
  }
  return blocks.map((block, index) => blockNode(h, block, `b-${index}`))
}
