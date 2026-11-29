// AI 回复的 Markdown 排版：**只认几种最常用的**——标题、段落、列表、代码块、引用、加粗 / 斜体 /
// 行内代码。没有第三方库（不许加依赖），也不做 HTML 透传（模型写出来的 `<script>` 只会被当成
// 文字画出来）。
//
// ## 为什么手写一个小的
//
// 这里是「画给人看」的最低限度：模型回复里真正会出现的排版就这几样。完整 CommonMark 要处理
// HTML 块、链接引用、表格、嵌套列表……每一样都要单独定规则，而**任何一条没定清楚的规则**
// 都会变成「某些回复渲染成一片乱码」。所以：认不出的语法**原样当文字**，宁可少认，不要乱做。
//
// 输出形状（页面直接按它 `h()` 出来，不拼 innerHTML —— 拼字符串就绕过了 React 的转义）：
//
//   [{ type: 'heading', level, text }, { type: 'text', text }, { type: 'code', lang, code },
//    { type: 'list', ordered, items: [{ depth, text }] }, { type: 'quote', text }]
//
// 块里的**行内**（加粗 / 代码 / 斜体）由 `inlineRuns()` 切成 `[{ type: 'text' | 'code' |
// 'strong' | 'em', text }]`，页面按它画。
//
// ## 两条容易踩的线
//
// 1. **没闭合的围栏不要吞掉后面一切**：流式时模型常常先写 ``` 再慢慢补，`parseMarkdown` 遇到
//    没关上的围栏就把它当「最后一块还没写完的代码」交出去（`closed: false`），而不是把后半段
//    回复整个吃掉。
// 2. **硬换行要保住**：一段文字里的单个换行在 Markdown 里是软换行，但中文回复里它常常就是
//    「另起一行」，所以段落内部用 `white-space: pre-wrap` 画（样式里定），解析时原样保留 `\n`。

/** 一段文字里的行内片段（页面按这个顺序画）。 */
export function inlineRuns(text) {
  const source = String(text ?? '')
  const runs = []
  // 一次扫过：行内代码优先（它里面的 * 不该被当成加粗），其余按出现位置排。
  const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\s][^*\n]*\*|_[^_\s][^_\n]*_)/gu
  let last = 0
  for (const match of source.matchAll(pattern)) {
    const at = match.index ?? 0
    if (at > last) runs.push({ type: 'text', text: source.slice(last, at) })
    const token = match[0]
    if (token.startsWith('`')) runs.push({ type: 'code', text: token.slice(1, -1) })
    else if (token.startsWith('**')) runs.push({ type: 'strong', text: token.slice(2, -2) })
    else if (token.startsWith('__')) runs.push({ type: 'strong', text: token.slice(2, -2) })
    else runs.push({ type: 'em', text: token.slice(1, -1) })
    last = at + token.length
  }
  if (last < source.length) runs.push({ type: 'text', text: source.slice(last) })
  return runs.filter((run) => run.text !== '')
}

// 一条列表项的前缀：`- ` / `* ` / `+ ` / `1. ` ⇒ `{ depth, ordered }`；不是列表就是 `null`。
// **非导出**，所以上面留了一个空行（见 `message.js` 里 `summarize` 的说明）。
function listMarker(line) {
  const match = /^([ \t]*)(?:[-*+]|\d+[.)])[ \t]+/u.exec(line)
  if (!match) return null
  const indent = match[1].replace(/\t/gu, '  ').length
  return {
    depth: Math.min(3, Math.floor(indent / 2)),
    ordered: /^\s*\d/u.test(line),
    text: line.slice(match[0].length),
  }
}

/**
 * 把一段 Markdown 切成块。
 *
 * 返回值里可能有**一块** `closed: false` 的代码块（流式时最后那个没关上的围栏）；
 * 页面据此在它后面画一个闪烁的「正在写」。
 */
export function parseMarkdown(markdown) {
  const lines = String(markdown ?? '').replace(/\r\n?/gu, '\n').split('\n')
  const blocks = []
  let paragraph = []
  let list = null

  const flushParagraph = () => {
    if (paragraph.length === 0) return
    const text = paragraph.join('\n').trim()
    if (text) blocks.push({ type: 'text', text })
    paragraph = []
  }
  const flushList = () => {
    if (list === null) return
    if (list.items.length > 0) blocks.push(list)
    list = null
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]

    // —— 围栏代码块 ——（```` ```lang ```` 开头）
    const fence = /^\s{0,3}(`{3,}|~{3,})\s*([\w+#.-]*)\s*$/u.exec(line)
    if (fence) {
      flushParagraph()
      flushList()
      const marker = fence[1]
      const lang = fence[2] ?? ''
      const body = []
      let closed = false
      let cursor = index + 1
      for (; cursor < lines.length; cursor += 1) {
        const candidate = lines[cursor]
        if (new RegExp(`^\\s{0,3}${marker[0] === '`' ? '`' : '~'}{${marker.length},}\\s*$`, 'u').test(candidate)) {
          closed = true
          break
        }
        body.push(candidate)
      }
      blocks.push({ type: 'code', lang, code: body.join('\n'), closed })
      // 没关上：后面已经没有内容了（流式写到一半），循环到末尾自然结束。
      index = cursor
      continue
    }

    // —— 标题 ——
    const heading = /^\s{0,3}(#{1,6})\s+(.*)$/u.exec(line)
    if (heading) {
      flushParagraph()
      flushList()
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2].trim() })
      continue
    }

    // —— 引用 ——
    if (/^\s{0,3}>\s?/u.test(line)) {
      flushParagraph()
      flushList()
      const quoted = [line.replace(/^\s{0,3}>\s?/u, '')]
      while (index + 1 < lines.length && /^\s{0,3}>\s?/u.test(lines[index + 1])) {
        index += 1
        quoted.push(lines[index].replace(/^\s{0,3}>\s?/u, ''))
      }
      blocks.push({ type: 'quote', text: quoted.join('\n').trim() })
      continue
    }

    // —— 列表 ——
    const marker = listMarker(line)
    if (marker) {
      flushParagraph()
      if (list === null || list.ordered !== marker.ordered) {
        flushList()
        list = { type: 'list', ordered: marker.ordered, items: [] }
      }
      list.items.push({ depth: marker.depth, text: marker.text })
      continue
    }

    // —— 空行：结束当前段落 / 列表 ——
    if (line.trim() === '') {
      flushParagraph()
      flushList()
      continue
    }

    // —— 普通文字 ——
    flushList()
    paragraph.push(line)
  }

  flushParagraph()
  flushList()
  return blocks
}

/**
 * 一段回复的**纯文本**（复制 / 判断空回复时用）：去掉标记，不丢字。
 * 与 `parseMarkdown` 同一套认法——两处各写一套，复制出来就会与屏幕上不一样。
 */
export function markdownToPlain(markdown) {
  return parseMarkdown(markdown)
    .map((block) => {
      if (block.type === 'code') return block.code
      if (block.type === 'heading') return block.text
      if (block.type === 'quote') return block.text
      if (block.type === 'list') return block.items.map((item) => item.text).join('\n')
      return block.text
    })
    .join('\n\n')
    .trim()
}
